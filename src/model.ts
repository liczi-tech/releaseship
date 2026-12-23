// Pure rules of the board: no DOM, no network, no clock. Covered by test/model.test.ts, rules.test.ts and config.test.ts.
// Every app has a release cycle of its own: its versions, its deployments and its rollbacks touch no other app.
import type { Abilities, App, AppId, BoardConfig, Deployment, EnvId, Gap, Mode, Place, Release, Run, Snapshot, Target, Version } from './contract.ts';

/** What the rules need to know. A `Snapshot` has it, and so has the data of the demo. */
export interface Facts {
  releases: Record<AppId, Pick<Release, 'version' | 'tested'>[]>;
  apps: Record<AppId, Record<EnvId, Pick<Place, 'version' | 'wanted' | 'health' | 'sync'>>>;
  deployments: Pick<Deployment, 'app' | 'from' | 'to' | 'status'>[];
  blocked: Record<string, string>;
  /** Missing: every kind of target can be started. */
  can?: Pick<Abilities, 'targets'>;
  gaps?: Pick<Gap, 'app' | 'what'>[];
}
export type Why = 'unknown' | 'never-ran' | 'blocked' | 'current' | 'not-tested' | 'unhealthy' | 'unconfirmed' | 'by-hand';
export interface Verdict { action: Mode | null; why?: Why; /** Nothing proves that this version ran well. */ unsure?: true }
export interface Status { kind: 'not-shipped' | 'failed' | 'drift' | 'same' | 'newest-unknown' | 'ready' | Why; to?: Version; waiting?: number; direct?: boolean }

export const TARGET_TYPES: Target['type'][] = ['pin', 'tag'];
export const GATES: NonNullable<App['gate']>[] = ['healthy', 'none'];

export const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isList = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(isText);
/** An id ends up in "app@version, app@version", which the workflow takes apart again. */
const APP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const COMMIT = /^[0-9a-f]{40}$/;
// These become parts of addresses at GitHub. `fetch` resolves "..", so a name with it could call another repository.
const REPO = /^[A-Za-z0-9][\w.-]*\/(?!\.{1,2}$)[\w.-]+$/;
const WORKFLOW = /^[A-Za-z0-9._-]+\.ya?ml$/;
const FIELDS = ['$schema', 'version', 'title', 'environments', 'targets', 'apps', 'dryRun'];
const BRANCH = /^(?!.*\.\.)[^:\s\x00-\x1f\x7f]+$/;

export const isRepo = (v: unknown): v is string => typeof v === 'string' && REPO.test(v);
export const isBranch = (v: unknown): v is string => typeof v === 'string' && BRANCH.test(v);

/** Every problem in a configuration, as readable sentences. An empty list means it is valid. */
export function validateConfig(config: unknown): string[] {
  if (!isObject(config)) return ['The configuration must be a JSON object.'];
  const errors: string[] = [];
  if (config.version !== 1) errors.push('version must be 1.');
  if (!isText(config.title)) errors.push('title is missing.');
  // "dryrun" must not turn a trial into a release.
  for (const field of Object.keys(config)) if (!FIELDS.includes(field)) errors.push(`"${field}" is not a field of this file.`);
  if (config.dryRun !== undefined && typeof config.dryRun !== 'boolean') errors.push('dryRun must be true or false.');

  const envs: any[] = Array.isArray(config.environments) ? config.environments : [];
  if (envs.length < 2) errors.push('environments needs at least two entries, in promotion order.');
  const envIds = envs.map((e) => e?.id);
  envIds.forEach((id, i) => {
    if (!isText(id)) errors.push(`environments[${i}] has no id.`);
    else if (envIds.indexOf(id) !== i) errors.push(`environment "${id}" is listed twice.`);
  });

  const targets = isObject(config.targets) ? config.targets : {};
  if (!isObject(config.targets)) errors.push('targets is missing. It may be {} when no app needs one.');
  for (const [id, t] of Object.entries(targets)) {
    if (!TARGET_TYPES.includes(t?.type)) errors.push(`target "${id}": type must be ${TARGET_TYPES.join(' or ')}.`);
    if (!isRepo(t?.repo)) errors.push(`target "${id}": repo must look like owner/name.`);
    if (t?.type === 'pin' && !isText(t.workflow)) errors.push(`target "${id}": workflow is missing.`);
    else if (t?.type === 'pin' && !WORKFLOW.test(t.workflow)) errors.push(`target "${id}": workflow must be only the name of a file, such as release.yml.`);
    if (t?.branch !== undefined && !isBranch(t.branch)) errors.push(`target "${id}": branch must be a name.`);
    if (t?.blocked !== undefined && !isText(t.blocked)) errors.push(`target "${id}": blocked must be the path of a file.`);
    if (t?.type === 'tag' && !isText(t.prefix)) errors.push(`target "${id}": prefix is missing.`);
  }

  const apps: any[] = Array.isArray(config.apps) ? config.apps : [];
  if (apps.length === 0) errors.push('apps is empty.');
  const last: string = envIds.at(-1);
  apps.forEach((app, i) => {
    const name = isText(app?.id) ? `app "${app.id}"` : `apps[${i}]`;
    if (!isText(app?.id)) errors.push(`${name} has no id.`);
    else if (apps.findIndex((a) => a?.id === app.id) !== i) errors.push(`${name} is listed twice.`);
    if (!isRepo(app?.repo)) errors.push(`${name}: repo must look like owner/name.`);
    const versions = isObject(app?.versions) ? app.versions : {};
    if (Object.keys(versions).length === 0) errors.push(`${name}: versions is empty.`);
    for (const [env, from] of Object.entries<any>(versions)) {
      if (!envIds.includes(env)) errors.push(`${name}: unknown environment "${env}".`);
      if (!isRepo(from?.repo) || !isText(from.file) || !isText(from.image)) errors.push(`${name}: the version file for "${env}" needs repo (owner/name), file and image.`);
      if (from?.branch !== undefined && !isBranch(from.branch)) errors.push(`${name}: branch for "${env}" must be a name.`);
    }
    if (app?.gate !== undefined && !GATES.includes(app.gate)) errors.push(`${name}: gate must be ${GATES.join(' or ')}.`);
    if (app?.paths !== undefined && !isList(app.paths)) errors.push(`${name}: paths must be a list of folders or files.`);
    if (app?.migrations !== undefined && !isList(app.migrations)) errors.push(`${name}: migrations must be a list of folders.`);
    if (app?.group !== undefined && !isText(app.group)) errors.push(`${name}: group must be a name.`);
    if (app?.target != null && typeof app.target !== 'string') errors.push(`${name}: target must be a key of targets, or null.`);
    const target = typeof app?.target === 'string' && Object.hasOwn(targets, app.target) ? targets[app.target] : undefined;
    if (target?.type === 'pin' && isText(app.id) && !APP_ID.test(app.id)) {
      errors.push(`${name}: the workflow reads the id, so it may only have letters, digits, ".", "_" and "-", and starts with a letter or a digit.`);
    }
    if (!Object.hasOwn(versions, last)) return; // never shipped, so it needs no target
    if (app.target === undefined) errors.push(`${name} goes to "${last}" but has no target: name a key of targets, or say "target": null if it goes there another way.`);
    else if (typeof app.target === 'string' && !target) errors.push(`${name}: target "${app.target}" is not defined.`);
    const { repo, branch = 'main' } = versions[last] ?? {};
    if (target?.type === 'pin' && isText(repo) && repo.toLowerCase() === String(target.repo).toLowerCase() && branch !== (target.branch ?? 'main')) {
      errors.push(`${name}: target "${app.target}" writes to branch "${target.branch ?? 'main'}" of ${target.repo}, but the file for "${last}" is read from "${branch}".`);
    }
    if (Object.keys(versions).length === 1 && app.gate !== 'none') {
      errors.push(`${name} goes straight to "${last}". Say so on purpose with "gate": "none".`);
    }
  });
  return errors;
}

/** Each path of an app is asked for from each of its versions, so many of them would use up what GitHub allows a person in an hour. */
const MOST = { apps: 50, environments: 5, pathsOfApp: 20, paths: 200 };
/**
 * The same for a file that was found in a repository. Anybody can send somebody a link to a board, so its file is not
 * trusted: it starts only workflows of its own repository, and reads only repositories of the same owner.
 */
export function validateFoundConfig(config: unknown, repo: string): string[] {
  if (!isObject(config)) return validateConfig(config);
  const entries = (v: unknown): any[] => (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []);
  const [environments, targets, apps] = [entries(config.environments), Object.entries<any>(isObject(config.targets) ? config.targets : {}), entries(config.apps)];
  if (apps.length > MOST.apps) return [`apps has ${apps.length} entries. At most ${MOST.apps} are allowed.`];
  if (environments.length > MOST.environments) return [`environments has ${environments.length} entries. At most ${MOST.environments} are allowed.`];
  const errors = validateConfig(config);
  const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : ''); // GitHub does not tell Harbor-Shop from harbor-shop
  const owner = (v: unknown) => lower(v).split('/')[0];
  for (const [id, target] of targets) if (lower(target?.repo) !== lower(repo)) errors.push(`target "${id}": repo must be ${repo}, the repository of this file.`);
  const foreign = apps.flatMap((app) => [app?.repo, ...entries(app?.versions).map((v) => v?.repo)]).filter((other) => typeof other === 'string' && owner(other) !== owner(repo)); // anything else is already an error
  for (const other of new Set(foreign)) errors.push(`The repository ${other} does not belong to ${repo.split('/')[0]}, the owner of this file.`);
  for (const [i, env] of environments.entries()) if (!isText(env?.name)) errors.push(`environments[${i}] has no name.`);
  let paths = 0;
  for (const [i, app] of apps.entries()) {
    if (!isText(app?.name)) errors.push(`apps[${i}] has no name.`);
    if (app?.target == null && isText(app?.id) && !APP_ID.test(app.id)) errors.push(`apps[${i}]: the id may only have letters, digits, ".", "_" and "-", and starts with a letter or a digit.`); // it is in the address of its page
    const mine = entries(app?.paths).length + entries(app?.migrations).length;
    if (mine > MOST.pathsOfApp) errors.push(`apps[${i}] has ${mine} paths and migrations. At most ${MOST.pathsOfApp} are allowed.`);
    paths += mine;
  }
  if (paths > MOST.paths) errors.push(`The apps have ${paths} paths and migrations together. At most ${MOST.paths} are allowed.`);
  return errors;
}

type Versioned = Pick<Release, 'version'>;
const place = (releases: Versioned[] | undefined, version: Version | null) => (releases ?? []).findIndex((r) => r.version === version);
/** What Git asks for. It differs from what runs after a deployment that failed. */
const wanted = (here: Pick<Place, 'version' | 'wanted'>) => here.wanted ?? here.version;
const lastEnv = (config: BoardConfig) => config.environments.at(-1)!.id;
/** The environment an app has to pass before production, or null. */
export const gateEnv = (config: BoardConfig, app: App) => config.environments.map((e) => e.id).filter((id) => id in app.versions).at(-2) ?? null;

/** Decided by the order of releases, not by the look of the number. Null when a version is not in the list. */
export function deployMode(releases: Versioned[] | undefined, current: Version | null, target: Version | null): Mode | null {
  const [a, b] = [place(releases, current), place(releases, target)];
  if (a === -1 || b === -1) return null;
  if (a === b) return 'redeploy';
  return b < a ? 'deploy' : 'rollback';
}

/** The releases a deployment adds, or takes back. Skipped ones are included: their changes travel along. */
export function releasesBetween<R extends Versioned>(releases: R[], from: Version | null, to: Version | null): R[] | null {
  const [a, b] = [place(releases, from), place(releases, to)];
  return a === -1 || b === -1 ? null : releases.slice(Math.min(a, b), Math.max(a, b));
}

/** Whether a version ran on production. Its own deployments decide. That production left it counts only if it was there before the first of them. */
function ranThere(state: Facts, appId: AppId, version: Version): 'yes' | 'no' | 'unsure' {
  const mine = state.deployments.filter((d) => d.app === appId);
  const results = mine.filter((d) => d.to === version).map((d) => d.status);
  if (results.length === 0) return mine.some((d) => d.from === version) ? 'yes' : 'no';
  if (results.includes('done')) return 'yes';
  // The list is newest first, so the last index is the oldest.
  const wasThere = mine.findLastIndex((d) => d.from === version) > mine.findLastIndex((d) => d.to === version);
  return results.every((r) => r === 'failed') && !wasThere ? 'no' : 'unsure';
}

/** Whether the board can start a release of this app at all. */
function startable(config: BoardConfig, app: App, state: Facts): boolean {
  const target = app.target ? config.targets[app.target] : undefined;
  return target !== undefined && (state.can?.targets.includes(target.type) ?? true);
}

/** What can be done with one release on production, and if nothing, why. */
export function releaseAction(config: BoardConfig, app: App, state: Facts, version: Version): Verdict {
  const here = state.apps[app.id]?.[lastEnv(config)];
  if (!here) return { action: null, why: 'unknown' };
  const mode = deployMode(state.releases[app.id], wanted(here), version);
  if (mode === null) return { action: null, why: 'unknown' };
  const able = startable(config, app, state);
  if (!able && mode !== 'redeploy') return { action: null, why: 'by-hand' };
  if (here.wanted && version === here.version) return { action: mode }; // back to what still runs is always allowed
  if (mode === 'rollback') {
    const ran = ranThere(state, app.id, version);
    if (ran === 'no') return { action: null, why: 'never-ran' };
    return ran === 'unsure' ? { action: mode, unsure: true } : { action: mode };
  }
  if (state.blocked[`${app.id}@${version}`]) return { action: null, why: 'blocked' };
  if (mode === 'redeploy') return { action: able && (here.wanted || here.sync === 'out') ? mode : null, why: 'current' };
  const gate = gateEnv(config, app);
  const there = gate && state.apps[app.id]?.[gate];
  if (gate && app.gate !== 'none') {
    const ahead = there ? deployMode(state.releases[app.id], wanted(there), version) : null;
    if (!there || ahead === null) return { action: null, why: 'unknown' };
    if (ahead === 'deploy') return { action: null, why: 'not-tested' };
    if (ahead === 'redeploy') {
      if (there.wanted || there.health === 'degraded') return { action: null, why: 'unhealthy' };
      if (there.health !== 'healthy') return { action: null, why: 'unconfirmed' };
    } else {
      const tested = state.releases[app.id]?.find((r) => r.version === version)?.tested;
      if (tested === 'failed') return { action: null, why: 'unhealthy' };
      if (tested === 'unknown') return { action: null, why: 'unconfirmed' };
    }
  }
  return { action: 'deploy' };
}

/** What the dashboard says about one app: the newest release it could get, and what stands in the way. */
export function appStatus(config: BoardConfig, app: App, state: Facts): Status {
  if (!(lastEnv(config) in app.versions)) return { kind: 'not-shipped' };
  const here = state.apps[app.id]?.[lastEnv(config)];
  const gate = gateEnv(config, app);
  const there = gate ? state.apps[app.id]?.[gate] : null;
  const next = there ? wanted(there) : gate ? null : state.releases[app.id]?.[0]?.version;
  if (here?.wanted) return { kind: 'failed', to: here.wanted };
  if (!here || !next) return { kind: 'unknown' };
  const mode = deployMode(state.releases[app.id], here.version, next);
  if (mode === null) return { kind: 'unknown' };
  if (mode !== 'deploy') {
    if (here.sync === 'out') return { kind: 'drift' };
    return { kind: !gate && state.gaps?.some((g) => g.app === app.id && g.what === 'newest') ? 'newest-unknown' : 'same' };
  }
  const { action, why } = releaseAction(config, app, state, next);
  return { kind: action ? 'ready' : why ?? 'unknown', to: next, waiting: releasesBetween(state.releases[app.id] ?? [], here.version, next)?.length, direct: gate === null };
}

/** The versions an app can go back to, newest first. After a failure the first one is what still runs. */
export function earlierVersions(config: BoardConfig, app: App, state: Facts): Version[] {
  return (state.releases[app.id] ?? []).map((r) => r.version).filter((v) => releaseAction(config, app, state, v).action === 'rollback');
}

/** The release that says most about a waiting version: one with a migration, else the newest that is more than a patch. */
export const headline = <R extends Pick<Release, 'version'> & { migration?: boolean | null }>(releases: R[]): R | null => releases.find((r) => r.migration) ?? releases.find((r) => r.version.endsWith('.0')) ?? releases[0] ?? null;

/** One line of the list to approve. */
export interface PlanItem<R extends Versioned = Versioned> { app: App; from: Version; to: Version; releases: R[] }

/** What the list of chosen versions would do now. A choice that is no longer allowed drops out instead of being deployed. */
export function planList<R extends Versioned>(config: BoardConfig, state: Facts & { releases: Record<AppId, R[]> }, list: Map<AppId, Version>): PlanItem<R>[] {
  return [...list].flatMap(([id, to]) => {
    const app = config.apps.find((a) => a.id === id);
    if (!app || releaseAction(config, app, state, to).action !== 'deploy') return [];
    const from = wanted(state.apps[id]![lastEnv(config)]!)!; // known, or nothing could be deployed
    return [{ app, from, to, releases: releasesBetween(state.releases[id]!, from, to)! }];
  });
}

export type GithubStep =
  | { repo: string; workflow: string; branch: string; several: string; inOrder: boolean }
  | { repo: string; tag: string }
  | { repo: string; prefix: string; /** No tag is known for it, so a person has to choose the number. */ commit: string };

/** The same approval done by hand in GitHub: one workflow run per `pin` target, one tag per `tag` app. The board adds nothing to it. */
export function githubSteps(config: BoardConfig, items: Pick<PlanItem, 'app' | 'to'>[], inOrder: boolean): GithubStep[] {
  const runs = new Map<string, { repo: string; workflow: string; branch: string; list: string[] }>();
  const tags: GithubStep[] = [];
  for (const { app, to } of items) {
    const target = app.target ? config.targets[app.target] : undefined;
    if (target?.type === 'tag') tags.push(COMMIT.test(to) ? { repo: target.repo, prefix: target.prefix, commit: to } : { repo: target.repo, tag: `${target.prefix}${to}` });
    if (target?.type !== 'pin') continue;
    const { repo, workflow, branch = 'main' } = target;
    const run = runs.get(app.target!) ?? { repo, workflow, branch, list: [] };
    runs.set(app.target!, run);
    run.list.push(`${app.id}@${to}`);
  }
  return [...[...runs.values()].map(({ list, ...where }) => ({ ...where, several: list.join(', '), inOrder: inOrder && list.length > 1 })), ...tags];
}

/** The items of a list by target, in list order. Only apps of one target can wait for each other. */
export const splitByTarget = <I extends { app: AppId }>(config: BoardConfig, items: I[]): I[][] =>
  [...Map.groupBy(items, (i) => config.apps.find((a) => a.id === i.app)?.target).values()];

/** What a run did not start, to put it back into the list. */
export const returnedItems = (run: Pick<Run, 'items'>): [AppId, Version][] =>
  run.items.flatMap(({ app, to, state }) => (state === 'not-started' && to !== null ? [[app, to]] : []));

/** So long a new run may stay invisible in GitHub. */
export const SHOWS_UP_MS = 120_000;
/** One app of a start whose answer was lost. */
export interface LostStart {
  app: AppId; to: Version;
  /** All apps of the same call. Their run can name one before the other. */
  call: AppId[];
  /** How many starts of this app are without an answer, when the person allowed another one. */
  starts: number;
  /** The ids of the runs and deployments from before the first of them. */
  known: Set<string>;
  at: number;
}
/** Whether a run came after the start and has its app. */
export const isRunFor = ({ app, known }: Pick<LostStart, 'app' | 'known'>, run: Run) => !known.has(run.id) && run.items.some((i) => i.app === app);
/** What a read says about a start without an answer. `held`: it settles nothing, so the app must not be sent again by itself. */
export function fateOf({ readAt, runs, deployments, gaps }: Pick<Snapshot, 'readAt' | 'runs' | 'deployments' | 'gaps'>, start: LostStart): 'held' | 'ran' | 'none' {
  // A run that ended may be gone from the list, but its deployment is in Git. One start can show up as both.
  const seen = Math.max(runs.filter((r) => isRunFor(start, r)).length, deployments.filter((d) => d.app === start.app && d.to === start.to && !start.known.has(d.id)).length);
  if (seen >= start.starts) return 'ran';
  if (!(Date.parse(readAt) >= start.at + SHOWS_UP_MS) || gaps.some((g) => g.what === 'runs')) return 'held';
  const mayStillBeIt = (r: Run) => !start.known.has(r.id) && (r.status === 'running' || r.status === 'unknown') && (r.items.length === 0 || r.items.some((i) => start.call.includes(i.app)));
  return runs.some(mayStillBeIt) ? 'held' : seen ? 'ran' : 'none';
}

/** What people read for a version: its label, else the short form of a commit, else the version itself. */
export const versionLabel = (snapshot: { releases: Record<AppId, Pick<Release, 'version' | 'label'>[]> }, app: AppId, version: Version): string =>
  snapshot.releases[app]?.find((r) => r.version === version)?.label ?? (COMMIT.test(version) ? version.slice(0, 7) : version);

/** Moves one app in the list to just before another one, or to the end when `before` is null. */
export function moveBefore(list: Map<AppId, Version>, id: AppId, before: AppId | null): Map<AppId, Version> {
  if (!list.has(id) || id === before) return list;
  const rows = [...list].filter(([x]) => x !== id);
  const at = rows.findIndex(([x]) => x === before);
  rows.splice(at < 0 ? rows.length : at, 0, [id, list.get(id)!]);
  return new Map(rows);
}
