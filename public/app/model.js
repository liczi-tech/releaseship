// Pure rules of the board: no DOM, no network. Everything here is covered by test/model.test.js.

export const TARGET_TYPES = ['release-file', 'tag'];
export const GATES = ['healthy', 'none'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const REPO = /^[\w.-]+\/[\w.-]+$/;

/** Every problem in a configuration, as readable sentences. An empty list means it is valid. */
export function validateConfig(config) {
  if (!isObject(config)) return ['The configuration must be a JSON object.'];
  const errors = [];
  if (config.version !== 1) errors.push('version must be 1.');
  if (!isText(config.title)) errors.push('title is missing.');

  const envs = Array.isArray(config.environments) ? config.environments : [];
  if (envs.length < 2) errors.push('environments needs at least two entries, in promotion order.');
  const envIds = envs.map((e) => e?.id);
  envIds.forEach((id, i) => {
    if (!isText(id)) errors.push(`environments[${i}] has no id.`);
    else if (envIds.indexOf(id) !== i) errors.push(`environment "${id}" is listed twice.`);
  });

  const targets = isObject(config.targets) ? config.targets : {};
  if (Object.keys(targets).length === 0) errors.push('targets is empty: nothing can be shipped.');
  for (const [id, t] of Object.entries(targets)) {
    if (!TARGET_TYPES.includes(t?.type)) errors.push(`target "${id}": type must be ${TARGET_TYPES.join(' or ')}.`);
    if (!REPO.test(t?.repo ?? '')) errors.push(`target "${id}": repo must look like owner/name.`);
    if (t?.type === 'release-file' && !isText(t.workflow)) errors.push(`target "${id}": workflow is missing.`);
    if (t?.type === 'release-file' && !isText(t.file)) errors.push(`target "${id}": file is missing.`);
    if (t?.type === 'tag' && !isText(t.prefix)) errors.push(`target "${id}": prefix is missing.`);
  }

  const apps = Array.isArray(config.apps) ? config.apps : [];
  if (apps.length === 0) errors.push('apps is empty.');
  const last = envIds.at(-1);
  apps.forEach((app, i) => {
    const name = isText(app?.id) ? `app "${app.id}"` : `apps[${i}]`;
    if (!isText(app?.id)) errors.push(`${name} has no id.`);
    else if (apps.findIndex((a) => a?.id === app.id) !== i) errors.push(`${name} is listed twice.`);
    if (!REPO.test(app?.repo ?? '')) errors.push(`${name}: repo must look like owner/name.`);
    const versions = isObject(app?.versions) ? app.versions : {};
    if (Object.keys(versions).length === 0) errors.push(`${name}: versions is empty.`);
    for (const env of Object.keys(versions)) {
      if (!envIds.includes(env)) errors.push(`${name}: unknown environment "${env}".`);
    }
    if (app?.gate !== undefined && !GATES.includes(app.gate)) errors.push(`${name}: gate must be ${GATES.join(' or ')}.`);
    if (app?.paths !== undefined && !(Array.isArray(app.paths) && app.paths.length > 0 && app.paths.every(isText))) {
      errors.push(`${name}: paths must be a list of folders or files.`);
    }
    if (!(last in versions)) return; // never shipped, so it needs no target
    const target = targets[app.target];
    if (!target) errors.push(`${name}: target "${app.target}" is not defined.`);
    if (Object.keys(versions).length === 1 && app.gate !== 'none') {
      errors.push(`${name} goes straight to "${last}". Say so on purpose with "gate": "none".`);
    }
    if (target?.type === 'release-file' && !(Number.isInteger(app.step) && app.step > 0)) {
      errors.push(`${name}: step must be a whole number from 1.`);
    }
    if (target?.type === 'tag' && app.step !== undefined) {
      errors.push(`${name}: step has no effect on a tag target, remove it.`);
    }
  });
  return errors;
}

/** What the board says about one app, and whether its version can go into the next release. */
export function appStatus(config, app, state) {
  const ids = config.environments.map((e) => e.id).filter((id) => id in app.versions);
  const last = config.environments.at(-1).id;
  const here = state.apps[app.id] ?? {};
  if (!ids.includes(last)) return { kind: 'not-shipped', canAdd: false };
  const source = ids.length > 1 ? ids.at(-2) : null;
  const next = source ? here[source] : here.built;
  if (!next || !here[last]) return { kind: 'unknown', canAdd: false };
  if (next.version === here[last].version) return { kind: 'same', canAdd: false };
  if (source && app.gate !== 'none' && next.health !== 'healthy') return { kind: 'blocked', source, canAdd: false };
  return { kind: source ? 'ready' : 'direct', source, canAdd: true, from: here[last].version, to: next.version };
}

/** Groups what is switched on by target, then by step. Tag targets have one step: they ship on their own. */
export function planRelease(config, items) {
  const lanes = new Map();
  for (const item of items.filter((i) => i.on)) {
    const app = config.apps.find((a) => a.id === item.app);
    const target = config.targets[app.target];
    const key = target.type === 'tag' ? `${app.target}/${app.id}` : app.target;
    if (!lanes.has(key)) lanes.set(key, { target: app.target, type: target.type, steps: new Map() });
    const { steps } = lanes.get(key);
    const step = target.type === 'tag' ? 1 : app.step;
    if (!steps.has(step)) steps.set(step, []);
    steps.get(step).push({ ...item, status: 'waiting' });
  }
  return [...lanes.values()].map((lane) => ({
    ...lane,
    steps: [...lane.steps].sort(([a], [b]) => a - b).map(([step, list]) => ({ step, items: list })),
  }));
}

const all = (step, status) => step.items.every((i) => i.status === status);
const failed = (step) => step.items.some((i) => i.status === 'failed');

/** One move forward: finish the running step of every lane, then start the next. A failure stops its lane. */
export function advance(lanes, failing = new Set()) {
  return lanes.map((lane) => {
    if (lane.steps.some(failed)) return lane;
    const running = lane.steps.findIndex((s) => all(s, 'running'));
    let stop = false;
    const steps = lane.steps.map((s, i) => {
      if (i !== running) return s;
      const items = s.items.map((item) => ({ ...item, status: failing.has(item.app) ? 'failed' : 'done' }));
      stop = items.some((item) => item.status === 'failed');
      return { ...s, items };
    });
    const next = steps.findIndex((s) => all(s, 'waiting'));
    if (next === -1) return { ...lane, steps };
    const status = stop ? 'not-started' : 'running';
    return {
      ...lane,
      steps: steps.map((s, i) => (i === next || (stop && i > next) ? { ...s, items: s.items.map((x) => ({ ...x, status })) } : s)),
    };
  });
}

export const runItems = (lanes) => lanes.flatMap((lane) => lane.steps.flatMap((s) => s.items));

export function runStatus(lanes) {
  const statuses = runItems(lanes).map((i) => i.status);
  if (statuses.some((s) => s === 'waiting' || s === 'running')) return 'running';
  return statuses.includes('failed') ? 'failed' : 'done';
}

/** The items that put back what a release changed. Configuration comes back with a revert in Git, not from here. */
export function rollbackItems(items) {
  return items
    .filter((i) => i.kind === 'version' && i.status === 'done')
    .map((i) => ({ key: `back:${i.app}`, app: i.app, kind: 'version', from: i.to, to: i.from, on: true }));
}

/**
 * The commits of one app between two versions, newest first. `commits` is the repository's history, newest first;
 * each says which apps it touched. `back` means `to` is older than `from`, so the list is what gets taken away.
 * Null when either version is not in the history: "unknown" must not look like "no changes".
 */
export function changesBetween(commits, appId, from, to) {
  const find = (version) => commits.findIndex((c) => c.sha === version || c.version === version);
  const [a, b] = [find(from), find(to)];
  if (a === -1 || b === -1) return null;
  return { back: b > a, commits: commits.slice(Math.min(a, b), Math.max(a, b)).filter((c) => c.apps.includes(appId)) };
}

/** Everything that reached, or tried to reach, production for one app, newest first. */
export function appHistory(history, appId) {
  return history.flatMap((release) => release.items
    .filter((i) => i.app === appId && (i.status === 'done' || i.status === 'failed'))
    .map((item) => ({ item, release: release.id, rollbackOf: release.rollbackOf ?? null, by: release.by, ago: release.ago })));
}

/** Everything that could go into the next release: configuration first, then the apps whose version is ready. */
export function candidates(config, state) {
  const versions = config.apps.map((app) => ({ app, s: appStatus(config, app, state) })).filter(({ s }) => s.canAdd)
    .map(({ app, s }) => ({ key: `ver:${app.id}`, app: app.id, kind: 'version', from: s.from, to: s.to, on: true }));
  return [...state.config.map((c) => ({ ...c, kind: 'config', on: true })), ...versions];
}

/** The change that says most about one app: the one that touched the fewest apps, the newest of those. */
export const headline = (commits) => [...commits].sort((a, b) => a.apps.length - b.apps.length)[0] ?? null;

/** Only when production still runs what the release shipped: otherwise a rollback would undo later releases too, or run twice. */
export function canRollBack(release, state, envId) {
  const back = rollbackItems(release.items);
  return back.length > 0 && !release.rollbackOf && back.every((i) => state.apps[i.app][envId].version === i.from);
}
