// The simulated source: invented data, and deployments that take three phases and can be made to fail.
import { Refused, type AppId, type Place, type Problem, type ProblemCode, type ReleaseRequest, type Run, type RunItem, type Snapshot, type Source, type Version } from '../contract.ts';
import { deployMode, releaseAction, type Why } from '../model.ts';
import { config, state } from './data.ts';

const LAST = config.environments.at(-1)!.id;
const PHASES = 3;
const iso = (time: number) => new Date(time).toISOString();

/** The invented state, with dates counted back from `time` instead of ages. */
function firstSnapshot(time: number): Snapshot {
  const at = (ago: number) => iso(time - ago * 60_000);
  const each = <A, B>(of: Record<string, A>, change: (a: A) => B) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, change(v)]));
  return {
    kind: 'demo', config, readAt: iso(time), dryRun: false,
    can: { targets: ['pin', 'tag'], unblock: true, orderAcrossTargets: true, rollbackWhileRunning: false },
    releases: each(state.releases, (list) => list.map(({ sha, ago, migration = false, ...r }) => ({ ...r, label: r.version, commit: sha, at: at(ago), migration }))),
    apps: each(state.apps, (places) => each(places, ({ ago, ...p }): Place => ({ ...p, at: at(ago) }))),
    deployments: state.deployments.map(({ id, ago, ...d }) => ({ ...d, id: String(id), at: at(ago), url: null })),
    blocked: { ...state.blocked }, runs: [], gaps: [],
  };
}

const onProduction = (s: Snapshot, app: AppId) => s.apps[app]?.[LAST];

/** Writes down how a deployment ended. A failed one leaves the old version running while Git asks for the new one. */
export function finishDeployment(s: Snapshot, { app, to, by, at }: { app: AppId; to: Version; by: string; at: string }, ok: boolean): Snapshot {
  const here = onProduction(s, app)!;
  const from = here.wanted ?? here.version;
  const { wanted: _, sync: __, ...settled } = here;
  const after: Place = !ok ? (to === here.version ? here : { ...here, wanted: to }) : to === here.version ? settled : { version: to, at, health: 'healthy' };
  return {
    ...s,
    apps: { ...s.apps, [app]: { ...s.apps[app], [LAST]: after } },
    deployments: [{ id: String(s.deployments.length + 1000), app, from, to, by, at, mode: deployMode(s.releases[app], from, to), status: ok ? 'done' : 'failed', url: null }, ...s.deployments],
  };
}

const CODE: Record<Why, ProblemCode> = { unknown: 'unknown-version', 'never-ran': 'never-ran', blocked: 'blocked', current: 'current', 'not-tested': 'not-tested', unhealthy: 'unhealthy', unconfirmed: 'unconfirmed', 'by-hand': 'not-releasable' };
const TEXT: Record<Why, string> = {
  unknown: 'is not a version the board knows. Pick another one.',
  'never-ran': 'never ran on production, so there is nothing to go back to. Pick a version that did.',
  blocked: 'is blocked. Unblock it first, or pick another version.',
  current: 'is what Git already asks for. There is nothing to do.',
  'not-tested': 'was not on test yet. Wait until it is healthy there.',
  unhealthy: 'is not healthy on test. Fix it there, or pick another version.',
  unconfirmed: 'has no result on test yet. Wait for it.',
  'by-hand': 'goes to production another way.',
};

const isOpen = (i: RunItem) => i.state === 'waiting' || i.state === 'running';

/** Why one item cannot start now, or null. A run does not stand in its own way. */
function objection(s: Snapshot, item: Pick<RunItem, 'app' | 'from' | 'to'>, ownRun?: string): Problem | null {
  const app = s.config.apps.find((a) => a.id === item.app);
  if (!app) return { code: 'unknown-app', text: `This board has no app "${item.app}".`, app: item.app };
  const no = (code: ProblemCode, text: string): Problem => ({ code, text, app: app.id });
  if (s.runs.some((r) => r.id !== ownRun && r.items.some((i) => i.app === app.id && isOpen(i)))) return no('busy', `${app.name} is still deploying. Wait until it is done.`);
  const here = onProduction(s, app.id);
  if (!here) return no('not-releasable', `${app.name} does not go to production.`);
  const asked = here.wanted ?? here.version;
  if (asked !== item.from) return no('moved', `Git now asks for ${app.name} ${asked}. Look at the board again before you release.`);
  const { action, why = 'unknown' } = releaseAction(s.config, app, s, item.to ?? '');
  return action ? null : no(CODE[why], `${app.name} ${item.to} ${TEXT[why]}`);
}

export function createDemoSource({ now = Date.now, phaseMs = 1300 }: { now?: () => number; phaseMs?: number } = {}): Source {
  let snapshot = firstSnapshot(now());
  let failing = false;
  let count = 0;
  const listeners = new Set<() => void>();
  const write = (next: Snapshot) => { snapshot = { ...next, readAt: iso(now()) }; for (const tell of listeners) tell(); };

  const withRun = (s: Snapshot, id: string, change: (run: Run) => Run): Snapshot => ({ ...s, runs: s.runs.map((r) => (r.id === id ? change(r) : r)) });
  const withItems = (s: Snapshot, id: string, which: (i: RunItem) => boolean, patch: Partial<RunItem>) =>
    withRun(s, id, (run) => ({ ...run, items: run.items.map((i) => (which(i) ? { ...i, ...patch } : i)) }));

  /** One app through its phases. When it is done, the next one that waits for it gets its turn. */
  function play(id: string, { app, from, to }: RunItem, block: string | null) {
    const fail = failing;
    failing = false;
    const me = (i: RunItem) => i.app === app;
    const later = (phase: number) => setTimeout(() => {
      if (phase < PHASES) { write(withItems(snapshot, id, me, { phase: phase as 1 | 2 })); later(phase + 1); return; }
      let next = finishDeployment(snapshot, { app, to: to!, by: 'You', at: iso(now()) }, !fail);
      if (block && !fail) next = { ...next, blocked: { ...next.blocked, [`${app}@${from}`]: block } };
      next = withItems(next, id, me, { state: fail ? 'failed' : 'done', phase: null });
      // Checked again right before its turn: the world may have changed while it waited.
      const turn = next.runs.find((r) => r.id === id)!.items.find((i) => i.state === 'waiting');
      const goes = turn && !fail && !objection(next, turn, id);
      next = goes ? withItems(next, id, (i) => i === turn, { state: 'running', phase: 0 }) : withItems(next, id, (i) => i.state === 'waiting', { state: 'not-started' });
      write(withRun(next, id, (run) => (run.items.some(isOpen) ? run : { ...run, status: run.items.every((i) => i.state === 'done') ? 'done' : 'failed' })));
      if (goes) play(id, turn, null);
    }, phaseMs);
    later(1);
  }

  async function release({ items, inOrder, block }: ReleaseRequest) {
    const refuse = (problem: Problem) => { throw new Refused(problem); };
    if (items.length === 0) refuse({ code: 'bad-request', text: 'The list is empty. Add an app first.' });
    for (const [i, item] of items.entries()) {
      const problem = objection(snapshot, item);
      if (problem) refuse(problem);
      if (items.findIndex((x) => x.app === item.app) !== i) refuse({ code: 'twice', text: `The list has two versions of "${item.app}". Keep one of them.`, app: item.app });
    }
    const mode = (i: ReleaseRequest['items'][number]) => deployMode(snapshot.releases[i.app], i.from, i.to);
    if (block !== null && (items.length > 1 || mode(items[0]!) !== 'rollback')) refuse({ code: 'bad-request', text: 'Only the rollback of one app can block a version.' });
    const id = `demo-${count += 1}`;
    const run: Run = {
      id, url: null, startedBy: 'board', at: iso(now()), inOrder, dryRun: false, status: 'running', refusal: [],
      items: items.map((i, n) => (inOrder && n > 0 ? { ...i, mode: mode(i), state: 'waiting', phase: null, url: null } : { ...i, mode: mode(i), state: 'running', phase: 0, url: null })),
    };
    write({ ...snapshot, runs: [run, ...snapshot.runs] });
    for (const item of run.items) if (item.state === 'running') play(id, item, block);
    return { runId: id, url: null };
  }

  return {
    getSnapshot: () => snapshot,
    getProblem: () => null,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh: () => {},
    release,
    unblock: (app, version) => {
      const { [`${app}@${version}`]: _, ...blocked } = snapshot.blocked;
      write({ ...snapshot, blocked });
    },
    failNext: (on) => { failing = on; },
  };
}
