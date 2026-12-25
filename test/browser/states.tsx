// A source that does what a test says. `states.html?row=unknown` shows one state that a live source may report.
// To look at the sign-in: `?row=nothing&problem=signed-out`, `?row=nothing&problem=no-board&viewer=mona`, `?row=old&problem=signed-out&viewer=mona`.
import { createRoot } from 'react-dom/client';
import { Refused, type App, type BoardConfig, type Problem, type Release, type ReleaseRequest, type Run, type RunItem, type Snapshot, type Source, type Viewer } from '../../src/contract.ts';
import { Board } from '../../src/ui/Board.tsx';
import '../../src/ui/style.css';

const MINUTE = 60_000;
const before = (min: number) => new Date(Date.now() - min * MINUTE).toISOString();
/** 40 characters, like a commit. */
const sha = (n: number) => String(n).padStart(4, '0').repeat(10);
export const V = { '2.8.1': sha(281), '2.8.0': sha(280), '2.6.0': sha(260), '2.5.0': sha(250), '2.4.0': sha(240) };

const infra = (env: string, app: string) => ({ repo: 'harbor-shop/infra', file: `k8s/${env}/${app}/kustomization.yaml`, image: app });
const app = (id: string, name: string, more?: Partial<App>): App => ({ id, name, repo: 'harbor-shop/shop', target: 'cluster', versions: { test: infra('test', id), prod: infra('prod', id) }, ...more });
const config: BoardConfig = {
  version: 1, title: 'Harbor Shop', environments: [{ id: 'test', name: 'Test' }, { id: 'prod', name: 'Production' }],
  targets: {
    cluster: { type: 'pin', repo: 'harbor-shop/infra', workflow: 'promote.yml', blocked: 'k8s/blocked.yaml' },
    other: { type: 'pin', repo: 'harbor-shop/other', workflow: 'ship.yml' },
    website: { type: 'tag', repo: 'harbor-shop/website', prefix: 'v' },
  },
  apps: [app('checkout', 'Checkout'), app('catalog', 'Catalog'), app('search', 'Search', { target: 'other' })],
};

const release = (version: string, label: string, age: number, title: string): Release => ({ version, label, commit: version, title, by: 'Tom', at: before(age), migration: false, tested: { test: 'healthy' }, changes: [{ commit: version, title, by: 'Tom', migration: false }] });
const small = (app: string) => [release(`${app}-3`, '1.3.0', 60, 'Newest'), release(`${app}-2`, '1.2.0', 600, 'Second'), release(`${app}-1`, '1.1.0', 6000, 'First')];
const item = (more: Partial<RunItem>): RunItem => ({ app: 'checkout', from: V['2.6.0'], to: V['2.8.1'], mode: 'deploy', state: 'running', part: 2, url: null, ...more });
const run = (more: Partial<Run>): Run => ({ id: 'run-1', env: 'prod', url: 'https://github.com/harbor-shop/infra/actions/runs/1', startedBy: 'board', at: before(1), inOrder: false, dryRun: false, status: 'running', refusal: [], items: [item({})], ...more });

/** Live, everything known: Checkout waits with two releases, Catalog and Search with one each. */
const live = (): Snapshot => ({
  kind: 'live', config: structuredClone(config), readAt: before(0), dryRun: false,
  can: { targets: ['pin'], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true },
  releases: {
    checkout: [release(V['2.8.1'], '2.8.1', 120, 'Update the base image'), release(V['2.8.0'], '2.8.0', 1500, 'Refund button'), release(V['2.6.0'], '2.6.0', 15_000, 'Stock level'), release(V['2.5.0'], '2.5.0', 16_000, 'Bank transfer'), release(V['2.4.0'], '2.4.0', 30_000, 'Prices')],
    catalog: small('catalog'), search: small('search'),
  },
  apps: {
    checkout: { test: { version: V['2.8.1'], health: 'healthy', at: before(120) }, prod: { version: V['2.6.0'], health: 'healthy', at: before(13_000) } },
    catalog: { test: { version: 'catalog-3', health: 'healthy', at: before(60) }, prod: { version: 'catalog-2', health: 'healthy', at: before(500) } },
    search: { test: { version: 'search-3', health: 'healthy', at: before(60) }, prod: { version: 'search-2', health: 'healthy', at: before(500) } },
  },
  deployments: [
    { id: 'c', app: 'checkout', env: 'prod', from: V['2.5.0'], to: V['2.6.0'], by: 'Tom', at: before(13_000), mode: 'deploy', status: 'done', url: null },
    { id: 'b', app: 'checkout', env: 'prod', from: V['2.4.0'], to: V['2.5.0'], by: 'Ida', at: before(14_000), mode: 'deploy', status: 'done', url: null },
    { id: 'a', app: 'checkout', env: 'prod', from: null, to: V['2.4.0'], by: 'Lena', at: before(20_000), mode: 'deploy', status: 'done', url: null },
  ],
  blocked: {}, runs: [], gaps: [],
});

export const LONG = `Refused: checkout: ${'sha-9f31c2e0a41d7f3c08e5f717ac9d26d0f7aa3be1 is not healthy on test, '.repeat(23)}${'k8s/test/checkout/'.repeat(4)}. Look again`;
const checkout = (s: Snapshot) => s.config.apps[0]!;
/** Four environments, and the workflow of Checkout and Catalog releases to three. Checkout waits for Stage with 2.8.1 and for Production with 2.8.0. */
function four(s: Snapshot) {
  const { config, apps } = s;
  config.environments = [{ id: 'dev', name: 'Dev' }, { id: 'test', name: 'Test' }, { id: 'stage', name: 'Stage' }, { id: 'prod', name: 'Production' }];
  Object.assign(config.targets.cluster!, { environments: ['test', 'stage', 'prod'] });
  for (const a of config.apps) {
    a.versions = { ...a.versions, dev: infra('dev', a.id), stage: infra('stage', a.id) };
    const { test, prod } = apps[a.id]!;
    apps[a.id] = { dev: test!, test: test!, stage: { ...test!, version: a.id === 'checkout' ? V['2.8.0'] : prod!.version }, prod: prod! };
  }
  s.deployments.unshift({ id: 'f', app: 'checkout', env: 'stage', from: V['2.6.0'], to: V['2.8.0'], by: 'Tom', at: before(1400), mode: 'deploy', status: 'done', url: null });
}
const ROWS: Record<string, (s: Snapshot) => void> = {
  live: () => {},
  four,
  // More environments, and nobody said that the workflow releases to them.
  'four-last': (s) => { four(s); delete (s.config.targets.cluster as { environments?: string[] }).environments; s.deployments.shift(); for (const r of s.releases.checkout!) r.tested = { stage: r.label === '2.8.0' ? 'healthy' : 'unknown' }; },
  'four-trial': (s) => { four(s); s.dryRun = true; },
  // Checkout waits for Production, and nobody could read its result on Test.
  'four-gap': (s) => { four(s); Object.assign(s.apps.checkout!.test!, { health: 'unknown', unread: 'failed' }); s.apps.checkout!.dev = { version: V['2.8.1'], health: 'healthy', at: before(120) }; },
  'four-stage-running': (s) => { four(s); s.runs = [run({ env: 'stage', items: [item({ from: V['2.8.0'] })] })]; },
  'four-stage-part-3': (s) => { four(s); s.runs = [run({ env: 'stage', items: [item({ from: V['2.8.0'], part: 3 })] })]; },
  'four-stage-failing': (s) => { four(s); s.runs = [run({ env: 'stage', items: [item({ from: V['2.8.0'], part: 3, result: 'failed' })] })]; },
  // The same run failed, and meanwhile the file stopped naming more than one environment.
  'four-stage-failed-last': (s) => { four(s); delete (s.config.targets.cluster as { environments?: string[] }).environments; s.runs = [run({ env: 'stage', status: 'failed', items: [item({ from: V['2.8.0'], state: 'failed' })] })]; },
  // Somebody else started a run whose name does not say where it goes.
  'four-unplaced': (s) => { four(s); s.runs = [run({ env: null, startedBy: 'elsewhere', items: [item({ from: null, mode: null })] })]; },
  'no-place': (s) => { delete s.apps.checkout!.prod; s.gaps.push({ app: 'checkout', env: 'prod', what: 'version', text: 'Version not readable: GitHub has no file k8s/prod/checkout/kustomization.yaml.' }); },
  unknown: (s) => { s.apps.checkout!.prod!.health = 'unknown'; },
  syncing: (s) => { s.apps.checkout!.prod = { version: V['2.8.1'], health: 'syncing', at: before(1) }; },
  'failed-unknown': (s) => { s.apps.checkout!.prod = { version: null, wanted: V['2.8.1'], health: 'unknown', at: before(5) }; },
  'failed-known': (s) => { s.apps.checkout!.prod!.wanted = V['2.8.1']; },
  'migration-null': (s) => { for (const r of s.releases.checkout!) r.migration = null; },
  'changes-null': (s) => { for (const r of s.releases.checkout!) r.changes = null; },
  'changes-many': (s) => { s.releases.checkout![0]!.changes = [{ commit: sha(1), title: 'Add an index', by: 'Ida', migration: true }, { commit: sha(2), title: 'Use the index', by: 'Tom', migration: false }]; s.releases.checkout![1]!.changes = []; },
  unsure: (s) => { s.deployments[1]!.status = 'unknown'; },
  // What was read begins when production left 2.5.0. Later a rollback to it failed.
  'rollback-failed': (s) => {
    const [now] = s.deployments;
    s.deployments = [{ ...now!, id: 'e', at: before(20) }, { ...now!, id: 'd', from: V['2.6.0'], to: V['2.5.0'], mode: 'rollback', status: 'failed', at: before(30) }, now!];
  },
  'by-hand': (s) => { checkout(s).target = null; },
  'by-hand-tag': (s) => { checkout(s).target = 'website'; },
  unconfirmed: (s) => { s.apps.checkout!.test!.health = 'unknown'; },
  // Test had it before, and nothing was reported since it came back.
  'confirmed-before': (s) => { Object.assign(s.apps.checkout!.test!, { health: 'unknown', at: before(20), confirmedAt: before(180) }); },
  'newest-unknown': (s) => {
    delete checkout(s).versions.test; checkout(s).gate = 'none'; delete s.apps.checkout!.test;
    s.releases.checkout!.splice(0, 2); s.gaps.push({ app: 'checkout', env: null, what: 'newest', text: 'New builds are not visible: this app has no environment before production.' });
  },
  running: (s) => { s.runs = [run({})]; },
  // Each part, as a live source reports it.
  'part-1': (s) => { s.runs = [run({ items: [item({ state: 'waiting', part: 1 })] })]; },
  // What runs now is not well, and the next version waits for its checks.
  'waits-unhealthy': (s) => { s.apps.checkout!.prod!.health = 'degraded'; s.runs = [run({ items: [item({ state: 'waiting', part: 1 })] })]; },
  'waits-failed': (s) => { s.apps.checkout!.prod!.wanted = V['2.8.0']; s.runs = [run({ items: [item({ state: 'waiting', part: 1 })] })]; },
  'waits-syncing': (s) => { s.apps.checkout!.prod!.health = 'syncing'; s.runs = [run({ items: [item({ state: 'waiting', part: 1 })] })]; },
  'part-3': (s) => { s.runs = [run({ items: [item({ part: 3 })] })]; },
  'part-3-syncing': (s) => { s.runs = [run({ items: [item({ part: 3, result: 'running' })] })]; },
  'part-3-failed': (s) => { s.runs = [run({ items: [item({ part: 3, result: 'failed' })] })]; },
  'part-4': (s) => { s.runs = [run({ items: [item({ part: 4, result: 'done', took: 305_000 })] })]; },
  'part-done': (s) => { s.runs = [run({ status: 'done', items: [item({ state: 'done', part: 4, result: 'done', took: 305_000 })] })]; },
  'part-no-result': (s) => { s.runs = [run({ status: 'done', items: [item({ state: 'done', part: 3 })] })]; },
  'part-4-again': (s) => { s.runs = [run({ items: [item({ part: 4, result: 'running' })] })]; },
  'part-4-failed': (s) => { s.runs = [run({ items: [item({ part: 4, result: 'failed' })] })]; },
  'part-done-again': (s) => { s.runs = [run({ status: 'done', items: [item({ state: 'done', part: 4, result: 'running' })] })]; },
  'part-cancelled': (s) => { s.runs = [run({ status: 'unknown', items: [item({ state: 'not-started', part: 1 })] })]; },
  'second-try': (s) => { s.runs = [run({ attempt: 2, since: before(0), items: [item({ state: 'waiting', part: 1 })] })]; },
  'clock-behind': (s) => { s.runs = [run({ at: before(-5) })]; },
  'trial-checks': (s) => { s.dryRun = true; s.runs = [run({ dryRun: true, items: [item({ state: 'waiting', part: 1 })] })]; },
  'trial-disobeyed': (s) => { s.dryRun = true; s.runs = [run({ dryRun: true, items: [item({ part: 2 })] })]; },
  // The run is over and forgotten, and somebody went back to 2.6.0 meanwhile.
  'ran-unseen': (s) => { s.deployments.unshift({ ...s.deployments[0]!, id: 'd', from: V['2.6.0'], to: V['2.8.1'], at: before(1) }); },
  'catalog-done': (s) => { s.runs = [run({ id: 'run-7', status: 'done', items: [item({ app: 'catalog', from: 'catalog-2', to: 'catalog-3', state: 'done', part: 4, result: 'done', took: 305_000 })] })]; },
  refused: (s) => { s.runs = [run({ status: 'refused', refusal: ['checkout: 2.8.1 is blocked.', 'Nothing was deployed.'], items: [item({ state: 'not-started' })] })]; },
  'run-unknown': (s) => { s.runs = [run({ status: 'unknown' })]; },
  'item-unknown': (s) => { s.runs = [run({ status: 'done', items: [item({ state: 'unknown', url: 'https://github.com/harbor-shop/infra/actions/runs/1/job/7' })] })]; },
  'item-lost': (s) => { s.runs = [run({ items: [item({ state: 'unknown' }), item({ app: 'catalog', from: 'catalog-2', to: 'catalog-3' })] })]; },
  'running-syncing': (s) => { s.runs = [run({})]; s.apps.checkout!.prod = { version: V['2.8.1'], health: 'syncing', at: before(1) }; },
  'rollback-refused': (s) => { s.runs = [run({ status: 'refused', refusal: ['2.4.0 is not in the registry.'], items: [item({ to: V['2.4.0'], mode: 'rollback', state: 'not-started' })] })]; },
  'run-failed': (s) => { s.runs = [run({ status: 'failed', items: [item({ state: 'failed' }), item({ app: 'catalog', from: 'catalog-2', to: 'catalog-3', state: 'not-started' })] })]; s.apps.checkout!.prod = { version: null, wanted: V['2.8.1'], health: 'unknown', at: before(1) }; },
  'elsewhere-running': (s) => { s.runs = [run({ startedBy: 'elsewhere', items: [item({ app: 'catalog', from: null, to: 'catalog-3', mode: null })] })]; },
  'elsewhere-refused': (s) => { s.runs = [run({ startedBy: 'elsewhere', status: 'refused', items: [item({ app: 'catalog', from: null, to: 'catalog-3', mode: null, state: 'not-started' })] })]; },
  // Two were sent in an order. The second one was rolled back while it waited, and then the first one failed.
  'order-running': (s) => { s.runs = [run({ inOrder: true, items: [item({}), item({ app: 'catalog', from: 'catalog-2', to: 'catalog-3', state: 'waiting' })] })]; },
  'order-overtaken': (s) => { s.runs = [run({ id: 'run-2', status: 'done', items: [item({ app: 'catalog', from: 'catalog-2', to: 'catalog-1', mode: 'rollback', state: 'done', part: 4, result: 'done' })] }), run({ inOrder: true, status: 'failed', items: [item({ state: 'failed' }), item({ app: 'catalog', from: 'catalog-2', to: 'catalog-3', state: 'not-started' })] })]; },
  'no-history': (s) => { s.releases.checkout = s.releases.checkout!.slice(0, 1); },
  // One line of 1,600 characters with commits in it, as the promotion check writes it.
  'refused-long': (s) => { s.runs = [run({ status: 'refused', refusal: [LONG], items: [item({ state: 'not-started' })] })]; },
  'plan-broken': (s) => { s.runs = [run({ status: 'refused', refusal: ['BROKEN: TypeError in plan, line 877 of release-prod.py. Nothing was released. The log says more'], items: [item({ state: 'not-started' })] })]; },
  'app-broken': (s) => { s.runs = [run({ status: 'unknown', items: [item({ state: 'unknown', url: 'https://github.com/harbor-shop/infra/actions/runs/1/job/7', notes: [`BROKEN: KeyError in release, line 912 of release-prod.py. Look at Argo CD: it may be released. The log says more ${'x'.repeat(200)}`] }), item({ app: 'catalog', from: 'catalog-2', to: 'catalog-3', state: 'failed', notes: ['catalog FAILED: the pods do not start'] })] })]; },
  // GitHub took the start, and has not shown its run for a minute.
  'run-missing': (s) => { s.runs = [run({ status: 'unknown', missing: true, items: [item({ state: 'unknown' })] })]; },
  // As before, and somebody else started the same app by hand and ended it.
  'run-missing-and-other': (s) => { s.runs = [run({ id: 'run-2', startedBy: 'elsewhere', status: 'unknown', items: [item({ from: null, to: null, mode: null, state: 'not-started' })] }), run({ status: 'unknown', missing: true, items: [item({ state: 'unknown' })] })]; },
  // The run does not show, but Git has what it did, and there is a newer version.
  'run-missing-deployed': (s) => {
    s.runs = [run({ status: 'unknown', missing: true, items: [item({ state: 'unknown' })] })];
    s.apps.checkout!.prod = { version: V['2.8.1'], health: 'healthy', at: before(1) };
    s.deployments.unshift({ id: 'd', app: 'checkout', env: 'prod', from: V['2.6.0'], to: V['2.8.1'], by: 'Mona', at: before(1), mode: 'deploy', status: 'done', url: null });
    s.releases.checkout!.unshift(release(sha(290), '2.9.0', 1, 'Newer'));
    s.apps.checkout!.test = { version: sha(290), health: 'healthy', at: before(1) };
  },
  // Between two reads somebody released 2.8.1 and went back.
  'there-and-back': (s) => { s.deployments.unshift({ id: 'e', app: 'checkout', env: 'prod', from: V['2.8.1'], to: V['2.6.0'], by: 'Tom', at: before(1), mode: 'rollback', status: 'done', url: null }, { id: 'd', app: 'checkout', env: 'prod', from: V['2.6.0'], to: V['2.8.1'], by: 'Tom', at: before(2), mode: 'deploy', status: 'done', url: null }); },
  old: (s) => { s.readAt = before(12); },
  trial: (s) => { s.dryRun = true; },
  'trial-done': (s) => { s.dryRun = true; s.runs = [run({ status: 'done', dryRun: true, items: [item({ state: 'not-started' })] })]; },
  blocked: (s) => { s.blocked[`checkout@${V['2.8.0']}`] = 'Refunds fail'; },
  // Four environments in one: a healthy one, one without a result, one that is not readable, one that deploys.
  mixed: (s) => { s.apps.checkout!.prod!.health = 'unknown'; delete s.apps.catalog!.prod; s.apps.search!.test!.health = 'syncing'; },
};

type Answer = { refuse: Problem } | { break: string } | { runId: string | null };
export interface Script {
  /** What was asked, in order. */
  asked: ReleaseRequest[];
  /** Whether the board that came with each call was a trial. */
  trials: boolean[];
  /** How the next calls end. Without one, a call stays open until `answer`. */
  answers: Answer[];
  answer(a: Answer): void;
  show(row: string): void;
  problem(p: Problem | null): void;
  refreshed: number;
  viewer(v: Viewer | null): void;
  /** Clicks on "Sign in" and "Sign out". A sign-in stays open until `arrived`. */
  clicked: string[];
  arrived(): void;
}
declare global { interface Window { script: Script } }

const make = (row: string) => { if (row === 'nothing') return null; const s = live(); ROWS[row]!(s); return s; };
let snapshot = make(new URLSearchParams(location.search).get('row') ?? 'live');
const params = new URLSearchParams(location.search);
const TEXT: Partial<Record<Problem['code'], string>> = {
  'signed-out': params.get('row') === 'nothing' ? 'See what runs on test and production, and what is still waiting to go out.' : 'Your sign-in has ended. Sign in again.',
  'no-board': 'The address names no repository. Write it as owner/name, for example harbor-shop/infra.',
  'bad-config': 'The file .github/releaseship.json in harbor-shop/infra has to be corrected:\napp "checkout": repo must look like owner/name.\napps[1] has no name.',
};
const code = params.get('problem') as Problem['code'] | null;
let problem: Problem | null = code && { code, text: TEXT[code]! };
let viewer: Viewer | null = params.has('viewer') ? { id: 1, login: params.get('viewer')!, name: 'Mona Lisa' } : null;
const listeners = new Set<() => void>();
const tell = () => { for (const l of listeners) l(); };
const open: ((a: Answer) => void)[] = [];

window.script = {
  asked: [], trials: [], answers: [], refreshed: 0, clicked: [],
  viewer: (v) => { viewer = v; tell(); },
  arrived: () => {},
  answer: (a) => open.shift()!(a),
  show: (row) => { snapshot = make(row); tell(); },
  problem: (p) => { problem = p; tell(); },
};
const source: Source = {
  getSnapshot: () => snapshot, getProblem: () => problem,
  subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
  refresh: () => { window.script.refreshed += 1; },
  ...(params.has('board') ? { board: params.get('board')! } : {}),
  getViewer: () => viewer,
  signIn: () => { window.script.clicked.push('in'); return new Promise((done) => { window.script.arrived = done; }); },
  signOut: async () => { window.script.clicked.push('out'); snapshot = viewer = null; problem = { code: 'signed-out', text: 'You are signed out.' }; tell(); },
  release: async (request, seen) => {
    window.script.asked.push(request);
    window.script.trials.push(seen.dryRun);
    const a = window.script.answers.shift() ?? await new Promise<Answer>((done) => { open.push(done); });
    if ('refuse' in a) throw new Refused(a.refuse);
    if ('break' in a) throw new TypeError(a.break);
    return { runId: a.runId, url: 'https://github.com/harbor-shop/infra/actions' };
  },
};
createRoot(document.getElementById('root')!).render(<Board source={source} />);
