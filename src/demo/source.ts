// The simulated source: invented data, and deployments that take three phases and can be made to fail.
import { Refused, type AppId, type EnvId, type Part, type Place, type Problem, type ProblemCode, type Release, type ReleaseRequest, type Releasing, type Run, type RunItem, type Snapshot, type Source, type Version } from '../contract.ts';
import { deployMode, envName, lastEnv, releaseAction, releaseFirst, sameCode, toRelease, versionLabel, whyNot } from '../model.ts';
import * as shop from './data.ts';

type DemoData = Pick<typeof shop, 'config' | 'state'>;
const PHASES = 3;
const iso = (time: number) => new Date(time).toISOString();

/** The releases of an app with their newest result on each environment before the last one that a person releases to. The deployments tell it. */
function withResults({ config, deployments, releases }: Pick<Snapshot, 'config' | 'deployments' | 'releases'>, app: AppId): Release[] {
  const mine = deployments.filter((d) => d.app === app && d.env !== lastEnv(config));
  const envs = [...new Set(mine.map((d) => d.env))];
  if (envs.length === 0) return releases[app]!;
  const result = (env: EnvId, version: Version) => { const last = mine.find((d) => d.env === env && d.to === version); return !last ? 'unknown' : last.status === 'done' ? 'healthy' : 'failed'; };
  return releases[app]!.map((r) => ({ ...r, tested: Object.fromEntries(envs.map((env) => [env, result(env, r.version)])) }));
}

/** The invented state, with dates counted back from `time` instead of ages. */
function firstSnapshot({ config, state }: DemoData, time: number): Snapshot {
  const at = (ago: number) => iso(time - ago * 60_000);
  const each = <A, B>(of: Record<string, A>, change: (a: A) => B) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, change(v)]));
  const first: Snapshot = {
    kind: 'demo', config, readAt: iso(time), dryRun: false,
    can: { targets: ['pin', 'tag'], unblock: true, orderAcrossTargets: true, rollbackWhileRunning: false },
    releases: each(state.releases, (list) => list.map(({ sha, ago, migration = false, number, released, ...r }) => ({ ...r, label: released ? `v${number}` : r.version, commit: sha, at: at(ago), migration, ...(number === undefined ? {} : { numbers: released ? [number] : [] }) }))),
    apps: each(state.apps, (places) => each(places, ({ ago, ...p }): Place => ({ ...p, at: at(ago) }))),
    deployments: state.deployments.map(({ id, ago, ...d }) => ({ ...d, id: String(id), at: at(ago), url: null })),
    blocked: { ...state.blocked }, runs: [], gaps: [],
  };
  return { ...first, releases: Object.fromEntries(Object.keys(first.releases).map((app) => [app, withResults(first, app)])) };
}

/** Writes down how a deployment ended. A failed one leaves the old version running while Git asks for the new one. */
export function finishDeployment(s: Snapshot, { app, env, to, by, at }: { app: AppId; env: EnvId; to: Version; by: string; at: string }, ok: boolean): Snapshot {
  const here = s.apps[app]![env]!;
  const from = here.wanted ?? here.version;
  const { wanted: _, sync: __, ...settled } = here;
  const after: Place = !ok ? (to === here.version ? here : { ...here, wanted: to }) : to === here.version ? settled : { version: to, at, health: 'healthy' };
  const next: Snapshot = {
    ...s,
    apps: { ...s.apps, [app]: { ...s.apps[app], [env]: after } },
    deployments: [{ id: String(s.deployments.length + 1000), app, env, from, to, by, at, mode: deployMode(s.releases[app], from, to), status: ok ? 'done' : 'failed', url: null }, ...s.deployments],
  };
  return { ...next, releases: { ...s.releases, [app]: withResults(next, app) } };
}

const isOpen = (i: RunItem) => i.state === 'waiting' || i.state === 'running';

/** Why one item cannot start now, or null. A run does not stand in its own way. */
function objection(s: Snapshot, env: EnvId, item: Pick<RunItem, 'app' | 'from' | 'to'>, ownRun?: string): Problem | null {
  const app = s.config.apps.find((a) => a.id === item.app);
  if (!app) return { code: 'unknown-app', text: `This board has no app "${item.app}".`, app: item.app };
  const no = (code: ProblemCode, text: string): Problem => ({ code, text, app: app.id });
  if (s.runs.some((r) => r.id !== ownRun && r.env === env && r.items.some((i) => i.app === app.id && isOpen(i)))) return no('busy', `${app.name} is still deploying. Wait until it is done.`);
  const here = s.apps[app.id]?.[env];
  if (!here) return no('not-releasable', `${app.name} does not go to ${envName(s.config, env)}.`);
  const asked = here.wanted ?? here.version;
  if (asked !== item.from) return no('moved', `Git now asks for ${app.name} ${versionLabel(s, app.id, asked!)}. Look at the board again before you release.`);
  const { action, why = 'unknown' } = releaseAction(s.config, app, s, item.to ?? '', env);
  const { code, text } = whyNot(s.config, app, why, env);
  return action ? null : no(code, `${app.name} ${versionLabel(s, app.id, item.to ?? '')} ${text}`);
}

export function createDemoSource({ data = shop, now = Date.now, phaseMs = 1300 }: { data?: DemoData; now?: () => number; phaseMs?: number } = {}): Source {
  let snapshot = firstSnapshot(data, now());
  let failing = false;
  let count = 0;
  const listeners = new Set<() => void>();
  const write = (next: Snapshot) => { snapshot = { ...next, readAt: iso(now()) }; for (const tell of listeners) tell(); };

  const withRun = (s: Snapshot, id: string, change: (run: Run) => Run): Snapshot => ({ ...s, runs: s.runs.map((r) => (r.id === id ? change(r) : r)) });
  const withItems = (s: Snapshot, id: string, which: (i: RunItem) => boolean, patch: Partial<RunItem>) =>
    withRun(s, id, (run) => ({ ...run, items: run.items.map((i) => (which(i) ? { ...i, ...patch } : i)) }));

  const appOf = (id: AppId) => snapshot.config.apps.find((a) => a.id === id)!;
  /** Deployments that wait for a release, by one of the places of its code and the version. */
  const waiting = new Map<string, ((ok: boolean) => void)[]>();
  /** The release workflow of an app. In the end the version has its number in all places of the same code. */
  function runRelease(id: AppId, version: Version, fail: boolean) {
    const places = snapshot.config.apps.filter((a) => sameCode(snapshot.config, a, appOf(id))).map((a) => a.id);
    const others = () => (snapshot.releasing ?? []).filter((r) => r.version !== version || !places.includes(r.app));
    const told = (state: Releasing['state']) => [...others(), ...places.map((app) => ({ app, version, state, url: null }))];
    write({ ...snapshot, releasing: told('running') });
    setTimeout(() => {
      const number = data.state.releases[id]!.find((r) => r.version === version)!.number!;
      write(fail ? { ...snapshot, releasing: told('failed') } : {
        ...snapshot, releasing: others(),
        releases: { ...snapshot.releases, ...Object.fromEntries(places.map((p) => [p, snapshot.releases[p]!.map((r) => (r.version === version ? { ...r, numbers: [number], label: `v${number}` } : r))])) },
      });
      for (const app of places) { const key = `${app}@${version}`; const then = waiting.get(key) ?? []; waiting.delete(key); for (const go of then) go(!fail); }
    }, phaseMs);
  }
  const isReleasing = (app: AppId, version: Version) => snapshot.releasing?.some((r) => r.app === app && r.version === version && r.state === 'running') ?? false;
  /** Before a deployment writes anything: the number has to be there. It never starts a release, it only waits for the one that runs. */
  function gate(env: EnvId, { app, to, mode }: RunItem, then: (ok: boolean) => void) {
    if (mode !== 'deploy' || !releaseFirst(snapshot.config, appOf(app), snapshot, to!, env)) then(true);
    else if (isReleasing(app, to!)) waiting.set(`${app}@${to}`, [...waiting.get(`${app}@${to}`) ?? [], then]);
    else then(false);
  }

  /** One app through its phases. When it is done, the next one that waits for it gets its turn. */
  function play(id: string, request: ReleaseRequest, item: RunItem) {
    const { env, block, blockAlso = [] } = request;
    const { app, from, to, part } = item;
    const fail = failing;
    failing = false;
    const me = (i: RunItem) => i.app === app;
    const later = (phase: number) => setTimeout(() => {
      if (phase < PHASES) { write(withItems(snapshot, id, me, { part: Math.max(part, phase + 1) as Part })); later(phase + 1); return; }
      const time = now() - Date.parse(snapshot.runs.find((r) => r.id === id)!.at);
      let next = finishDeployment(snapshot, { app, env, to: to!, by: 'You', at: iso(now()) }, !fail);
      if (block && !fail) next = { ...next, blocked: { ...next.blocked, ...Object.fromEntries([app, ...blockAlso].map((a) => [`${a}@${from}`, block])) } };
      over(withItems(next, id, me, fail ? { state: 'failed', result: 'failed' } : { state: 'done', part: 4, result: 'done', took: time }), !fail);
    }, phaseMs);
    function over(next: Snapshot, ok: boolean) {
      // Checked again right before its turn: the world may have changed while it waited.
      const turn = next.runs.find((r) => r.id === id)!.items.find((i) => i.state === 'waiting');
      const goes = turn && ok && !objection(next, env, turn, id);
      next = goes ? withItems(next, id, (i) => i === turn, { state: 'running' }) : withItems(next, id, (i) => i.state === 'waiting', { state: 'not-started' });
      write(withRun(next, id, (run) => (run.items.some(isOpen) ? run : { ...run, status: run.items.every((i) => i.state === 'done') ? 'done' : 'failed' })));
      if (goes) play(id, { ...request, block: null }, turn);
    }
    gate(env, item, (ok) => { if (ok) later(1); else over(withItems(snapshot, id, me, { state: 'failed', notes: ['Its release failed, so nothing was deployed.'] }), false); });
  }

  async function release(request: ReleaseRequest) {
    const { env, items, inOrder, block, blockAlso = [] } = request;
    const refuse = (problem: Problem) => { throw new Refused(problem); };
    if (items.length === 0) refuse({ code: 'bad-request', text: 'The list is empty. Add an app first.' });
    for (const [i, item] of items.entries()) {
      const problem = objection(snapshot, env, item);
      if (problem) refuse(problem);
      if (items.findIndex((x) => x.app === item.app) !== i) refuse({ code: 'twice', text: `The list has two versions of "${item.app}". Keep one of them.`, app: item.app });
    }
    if (blockAlso.some((id) => !appOf(id) || !sameCode(snapshot.config, appOf(id), appOf(items[0]!.app)))) refuse({ code: 'bad-request', text: 'A block counts only for places of the same code.' });
    const mode = (i: ReleaseRequest['items'][number]) => deployMode(snapshot.releases[i.app], i.from, i.to);
    if (block !== null && (items.length > 1 || mode(items[0]!) !== 'rollback')) refuse({ code: 'bad-request', text: 'Only the rollback of one app can block a version.' });
    const id = `demo-${count += 1}`;
    const run: Run = {
      id, env, url: null, startedBy: 'board', at: iso(now()), inOrder, dryRun: false, status: 'running', refusal: [],
      items: items.map((i, n) => ({ ...i, mode: mode(i), url: null, ...(inOrder && n > 0 ? { state: 'waiting', part: 2 } : { state: 'running', part: 1 }) })), // the checks are for the whole list
    };
    write({ ...snapshot, runs: [run, ...snapshot.runs] });
    // Both begin at the click, and the deployment waits for the release.
    for (const { app, to, mode } of run.items) if (mode === 'deploy' && releaseFirst(snapshot.config, appOf(app), snapshot, to!, env) && !isReleasing(app, to!)) runRelease(app, to!, false);
    for (const item of run.items) if (item.state === 'running') play(id, request, item);
    return { runId: id, url: null };
  }

  return {
    getSnapshot: () => snapshot,
    getProblem: () => null,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh: () => {},
    release,
    async makeRelease(id, version) {
      const app = appOf(id);
      const label = `${app.name} ${versionLabel(snapshot, id, version)}`;
      if (isReleasing(id, version)) throw new Refused({ code: 'busy', text: `The release of ${label} is already running.`, app: id });
      const next = toRelease(snapshot.config, app, snapshot);
      if (!next?.may || next.version !== version) throw new Refused({ code: 'moved', text: `${label} cannot be released now. Look at the board again.`, app: id });
      runRelease(id, version, failing);
      failing = false;
    },
    unblock: (app, version) => {
      const { [`${app}@${version}`]: _, ...blocked } = snapshot.blocked;
      write({ ...snapshot, blocked });
    },
    failNext: (on) => { failing = on; },
  };
}
