import test from 'node:test';
import assert from 'node:assert/strict';
import type { App, BoardConfig, Run, RunItem, Snapshot } from '../src/contract.ts';
import { config, state } from './fixtures/two-environments.ts';
import { appStatus, earlierVersions, fateOf, githubSteps, planList, releaseAction, releasedSince, returnedItems, splitByTarget, versionLabel, type Facts, type LostStart } from '../src/model.ts';

// Checkout: 2.8.1 on test, 2.6.0 on production, and 2.4.0 was there before it.
const app = (id: string): App => config.apps.find((a) => a.id === id)!;
const facts = (change: (s: Facts) => void): Facts => { const s: Facts = structuredClone(state); change(s); return s; };
/** Compiles only while what a source reports has everything the rules need. */
export const fits = (snapshot: Snapshot): Facts => snapshot;
const onTest = (place: Facts['apps'][string][string]) => facts((s) => { s.apps.checkout!.test = place; });
const act = (version: string, s: Facts, a = app('checkout')) => releaseAction(config, a, s, version);
const status = (s: Facts, a = app('checkout')) => appStatus(config, a, s);

test('gate: when the version on test is not known, nothing can be released', () => {
  const unknown = { action: null, why: 'unknown' };
  assert.deepEqual(act('2.8.1', facts((s) => { delete s.apps.checkout!.test; })), unknown);
  assert.deepEqual(act('2.8.1', onTest({ version: null, health: 'unknown' })), unknown);
  assert.deepEqual(act('2.8.1', onTest({ version: '9.9.9', health: 'healthy' })), unknown);
  assert.equal(status(onTest({ version: '9.9.9', health: 'healthy' })).kind, 'unknown');
});

test('gate: a release is compared with what Git asks for on test, not with what still runs there', () => {
  const back = onTest({ version: '2.8.1', wanted: '2.7.0', health: 'healthy' });
  assert.deepEqual(act('2.8.1', back), { action: null, why: 'not-tested' });
  assert.deepEqual(act('2.6.1', back), { action: 'deploy' });
});

test('gate: an app with "gate": "none" does not look at test', () => {
  const free: App = { ...app('checkout'), gate: 'none' };
  assert.deepEqual(act('2.8.1', onTest({ version: null, health: 'unknown' }), free), { action: 'deploy' });
});

test('bug: test has { version: null, wanted: 2.8.1, health: unknown }, so 2.8.1 must not be released', () => {
  const s = onTest({ version: null, wanted: '2.8.1', health: 'unknown' });
  assert.deepEqual(act('2.8.1', s), { action: null, why: 'unhealthy' });
  assert.deepEqual(status(s), { kind: 'unhealthy', to: '2.8.1', waiting: 4, direct: false });
  assert.deepEqual(planList(config, s, new Map([['checkout', '2.8.1']])), []);
});

test('gate: a version that failed on test is refused, whatever still runs there is healthy', () => {
  assert.deepEqual(act('2.8.1', onTest({ version: '2.8.0', wanted: '2.8.1', health: 'healthy' })), { action: null, why: 'unhealthy' });
});

test('gate: no result on test yet is not the same as unhealthy, and not releasable', () => {
  for (const health of ['unknown', 'syncing'] as const) {
    const s = onTest({ version: '2.8.1', health });
    assert.deepEqual(act('2.8.1', s), { action: null, why: 'unconfirmed' }, health);
    assert.deepEqual(status(s), { kind: 'unconfirmed', to: '2.8.1', waiting: 4, direct: false }, health);
  }
  assert.deepEqual(act('2.8.1', onTest({ version: '2.8.1', health: 'degraded' })), { action: null, why: 'unhealthy' });
});

test('gate: an older version needs a good last result on test, when the source tells one', () => {
  const tested = (result?: 'healthy' | 'failed' | 'unknown') => facts((s) => { s.releases.checkout![1]!.tested = result && { test: result }; });
  assert.deepEqual(act('2.8.0', tested('failed')), { action: null, why: 'unhealthy' });
  assert.deepEqual(act('2.8.0', tested('unknown')), { action: null, why: 'unconfirmed' });
  assert.deepEqual(act('2.8.0', tested('healthy')), { action: 'deploy' });
  assert.deepEqual(act('2.8.0', tested()), { action: 'deploy' });
});

test('gate: a good result from before counts only while nothing is known about now', () => {
  const confirmedAt = '2026-12-24T08:00:00Z';
  const tested = (place: Facts['apps'][string][string], result: 'healthy' | 'failed' | 'unknown' = 'healthy') => facts((s) => { s.apps.checkout!.test = place; s.releases.checkout![0]!.tested = { test: result }; });
  assert.deepEqual(act('2.8.1', tested({ version: '2.8.1', health: 'unknown', confirmedAt })), { action: 'deploy' });
  assert.deepEqual(act('2.8.1', tested({ version: '2.8.1', health: 'unknown' })), { action: null, why: 'unconfirmed' });
  assert.deepEqual(act('2.8.1', tested({ version: '2.8.1', health: 'syncing', confirmedAt })), { action: null, why: 'unconfirmed' });
  assert.deepEqual(act('2.8.1', tested({ version: '2.8.1', health: 'degraded', confirmedAt })), { action: null, why: 'unhealthy' });
  for (const version of ['2.8.0', null]) assert.deepEqual(act('2.8.1', tested({ version, wanted: '2.8.1', health: 'unknown', confirmedAt })), { action: null, why: 'unhealthy' }, 'something else runs there');
  // The newest result of all decides, also against what is reported now.
  for (const health of ['healthy', 'unknown'] as const) {
    assert.deepEqual(act('2.8.1', tested({ version: '2.8.1', health, confirmedAt }, 'failed')), { action: null, why: 'unhealthy' });
    assert.deepEqual(act('2.8.1', tested({ version: '2.8.1', health, confirmedAt }, 'unknown')), { action: null, why: 'unconfirmed' });
  }
});

test('what was recorded about a version decides whether it ran on production', () => {
  type Status = Facts['deployments'][number]['status'];
  const recorded = (...results: Status[]) => act('2.5.0', facts((s) => {
    s.deployments.unshift({ app: 'checkout', env: 'prod', from: '2.5.0', to: '2.6.0', status: 'done' }, ...results.map((status) => ({ app: 'checkout', env: 'prod', from: '2.4.0', to: '2.5.0', status }))); // newest first: it was left after them
  }));
  const no = { action: null, why: 'never-ran' };
  const unsure = { action: 'rollback', unsure: true };
  assert.deepEqual(recorded('done'), { action: 'rollback' });
  assert.deepEqual(recorded('failed', 'done'), { action: 'rollback' });
  assert.deepEqual(recorded('failed', 'failed'), no);
  assert.deepEqual(recorded('unknown'), unsure);
  assert.deepEqual(recorded('running'), unsure);
  assert.deepEqual(recorded('failed', 'unknown'), unsure); // it did not only fail
  assert.deepEqual(recorded(), { action: 'rollback' }); // nothing recorded, but it was left
  assert.deepEqual(act('2.5.0', facts((s) => { s.deployments.unshift({ app: 'catalog', env: 'prod', from: '2.5.0', to: '2.5.0', status: 'done' }); })), no);
});

test('a version that production has left stays on offer after a failed rollback to it, and one that only ever failed does not', () => {
  const recorded = (...newestFirst: [string | null, string, Facts['deployments'][number]['status']][]) =>
    act('2.5.0', facts((s) => { s.deployments = newestFirst.map(([from, to, status]) => ({ app: 'checkout', env: 'prod', from, to, status })); }));
  const unsure = { action: 'rollback', unsure: true };
  const no = { action: null, why: 'never-ran' };
  // Its own first deployment is older than what was read.
  assert.deepEqual(recorded(['2.6.0', '2.5.0', 'failed'], ['2.5.0', '2.6.0', 'done']), unsure);
  assert.deepEqual(recorded(['2.6.0', '2.5.0', 'failed'], ['2.6.0', '2.5.0', 'failed'], ['2.5.0', '2.6.0', 'done']), unsure);
  assert.deepEqual(recorded(['2.5.0', '2.6.0', 'done'], ['2.6.0', '2.5.0', 'failed'], ['2.5.0', '2.6.0', 'done']), unsure);
  // It came with a failure, so leaving it proves nothing.
  assert.deepEqual(recorded(['2.5.0', '2.6.0', 'done'], ['2.4.0', '2.5.0', 'failed']), no);
  assert.deepEqual(recorded(['2.6.0', '2.5.0', 'failed'], ['2.5.0', '2.6.0', 'done'], ['2.4.0', '2.5.0', 'failed']), no);
  assert.deepEqual(recorded(['2.6.0', '2.5.0', 'failed']), no);
  // Something proves it.
  assert.deepEqual(recorded(['2.6.0', '2.5.0', 'failed'], ['2.5.0', '2.6.0', 'done'], ['2.4.0', '2.5.0', 'done']), { action: 'rollback' });
});

test('by hand: nothing is offered for an app without a target, or with one the source cannot start', () => {
  const byHand = { action: null, why: 'by-hand' };
  const shown: App = { ...app('checkout'), target: null };
  const can = (...targets: ('pin' | 'tag')[]) => facts((s) => { s.can = { targets }; });
  for (const [s, a] of [[facts(() => {}), shown], [can(), app('checkout')], [can('tag'), app('checkout')]] as const) {
    assert.deepEqual(act('2.8.1', s, a), byHand);
    assert.deepEqual(act('2.4.0', s, a), byHand);
    assert.deepEqual(act('2.5.0', s, a), byHand); // never ran there, which does not matter
    assert.deepEqual(status(s, a), { kind: 'by-hand', to: '2.8.1', waiting: 4, direct: false });
    assert.deepEqual(earlierVersions(config, a, s), []);
  }
  assert.deepEqual(act('2.8.1', can('pin')), { action: 'deploy' });
  assert.deepEqual(act('2.8.0', can('pin', 'tag'), app('website')), { action: 'deploy' });
  assert.deepEqual(act('2.8.0', can('pin'), app('website')), byHand);
});

test('by hand: comes before blocks and the gate, but after "unknown" and "up to date"', () => {
  const shown: App = { ...app('checkout'), target: null };
  assert.equal(act('2.8.1', facts((s) => { s.blocked['checkout@2.8.1'] = 'Refunds fail'; }), shown).why, 'by-hand');
  assert.equal(act('2.8.1', onTest({ version: '2.8.1', health: 'degraded' }), shown).why, 'by-hand');
  assert.equal(act('9.9.9', facts(() => {}), shown).why, 'unknown');
  assert.equal(status(facts((s) => { s.apps.checkout!.prod!.version = '2.8.1'; }), shown).kind, 'same');
});

test('by hand: after a failure neither the way back nor another try is offered', () => {
  const s = facts((x) => { Object.assign(x.apps.checkout!.prod!, { wanted: '2.8.1' }); });
  const shown: App = { ...app('checkout'), target: null };
  assert.deepEqual(act('2.6.0', s, shown), { action: null, why: 'by-hand' });
  assert.deepEqual(act('2.8.1', s, shown), { action: null, why: 'current' });
  assert.deepEqual(status(s, shown), { kind: 'failed', to: '2.8.1' });
});

test('no test environment: "up to date" only when the source can see new builds', () => {
  const newest = (id: string) => facts((s) => { s.apps.reports!.prod!.version = '0.8.1'; s.gaps = [{ app: id, what: 'newest' }, { app: 'reports', what: 'history' }]; });
  assert.equal(status(newest('reports'), app('reports')).kind, 'newest-unknown');
  assert.equal(status(newest('checkout'), app('reports')).kind, 'same');
  assert.equal(status(facts((s) => { s.gaps = [{ app: 'reports', what: 'newest' }]; }), app('reports')).kind, 'ready');
  assert.equal(status(facts((s) => { s.gaps = [{ app: 'search', what: 'newest' }]; }), app('search')).kind, 'same'); // test says what is new
});

test('a failure on production is named even when the version on test is not known', () => {
  const s = facts((x) => { Object.assign(x.apps.checkout!.prod!, { version: null, wanted: '2.8.1', health: 'unknown' }); delete x.apps.checkout!.test; });
  assert.deepEqual(status(s), { kind: 'failed', to: '2.8.1' });
});

test('released since the last read: only a new deployment of this app to this version counts', () => {
  const d = (id: string, app: string, to: string) => ({ id, app, env: 'prod', to }) as Snapshot['deployments'][number];
  const before = { deployments: [d('1', 'checkout', '2.6.0'), d('0', 'checkout', '2.8.1')] };
  const since = (...more: Snapshot['deployments']) => releasedSince(before, { deployments: [...more, ...before.deployments] }, 'checkout', '2.8.1', 'prod');
  assert.deepEqual([since(), since(d('2', 'checkout', '2.8.1')), since(d('2', 'catalog', '2.8.1')), since(d('2', 'checkout', '2.8.0'))], [false, true, false, false]);
  assert.equal(releasedSince({ deployments: [d('9', 'catalog', '1')] }, before, 'checkout', '2.8.1', 'prod'), false, 'nothing could be read before, so nobody knows what is new');
});

test('a start without an answer: a read settles it only when it shows the run, or proves that there is none', () => {
  const at = Date.parse('2026-12-23T10:00:00Z');
  const run = (id: string, apps: string[], status: Run['status'] = 'running'): Run => ({ id, env: 'prod', url: null, startedBy: 'elsewhere', at: '', inOrder: false, dryRun: false, status, refusal: [], items: apps.map((app) => ({ app, from: null, to: null, mode: null, state: 'running', part: 2, url: null })) });
  const deployed = (id: string, app: string, to: string): Snapshot['deployments'][number] => ({ id, app, env: 'prod', from: null, to, by: null, at: '', mode: null, status: 'unknown', url: null });
  const start: LostStart = { app: 'checkout', env: 'prod', to: '2.8.1', call: ['checkout', 'catalog'], starts: 1, known: new Set(['old', 'old-deployment']), at };
  const [soon, late] = ['2026-12-23T10:01:59Z', '2026-12-23T10:02:00Z'];
  const targets = { cluster: { type: 'pin', repo: 'a/b', workflow: 'x.yml' }, other: { type: 'pin', repo: 'a/b', workflow: 'y.yml' } } as const;
  const config = { targets, apps: [{ id: 'checkout', target: 'cluster' }] } as unknown as Snapshot['config'];
  const fate = (readAt: string, more: Partial<Snapshot> = {}, of = start) => fateOf({ config, readAt, runs: [], deployments: [], gaps: [], ...more }, of);
  assert.equal(fate(late, { gaps: [{ app: null, env: null, what: 'runs', text: '', target: 'cluster' }] }), 'held');
  assert.equal(fate(late, { gaps: [{ app: null, env: null, what: 'runs', text: '', target: 'other' }] }), 'none', 'the runs of another workflow');
  // GitHub named the run, so no other one is it, and it is held while that one does not show.
  const named = { ...start, run: '7' };
  const missing: Run = { ...run('7', ['checkout'], 'unknown'), startedBy: 'board', missing: true };
  assert.equal(fate(late, { runs: [missing] }, named), 'held');
  assert.equal(fate(late, { runs: [run('8', ['checkout'], 'failed'), missing] }, named), 'held', 'somebody started it by hand');
  assert.equal(fate(late, { runs: [run('7', ['checkout'])] }, named), 'ran');
  assert.equal(fate(late, { runs: [missing], deployments: [deployed('new-deployment', 'checkout', '2.8.1')] }, named), 'ran');
  assert.equal(fate(late), 'none');
  assert.equal(fate('2026-12-23T09:59:00Z'), 'held', 'read before the start');
  assert.equal(fate(soon), 'held', 'GitHub may need a moment to show a run');
  assert.equal(fate('not a time'), 'held');
  assert.equal(fate(late, { gaps: [{ app: null, env: null, what: 'runs', text: '' }] }), 'held', 'the runs could not be read');
  assert.equal(fate(late, { gaps: [{ app: null, env: null, what: 'blocks', text: '' }] }), 'none');
  for (const status of ['running', 'unknown'] as const) {
    assert.equal(fate(late, { runs: [run('new', [], status)] }), 'held', 'a run that does not name its apps yet can be this one');
    assert.equal(fate(late, { runs: [run('new', ['catalog'], status)] }), 'held', 'the run of this call, which does not name Checkout yet');
  }
  assert.equal(fate(late, { runs: [run('new', ['search'])] }), 'none', 'the run of another call');
  assert.equal(fate(late, { runs: [run('new', ['catalog'], 'failed')] }), 'none', 'it is over and never reached Checkout');
  assert.equal(fate(late, { runs: [run('new', [], 'refused')] }), 'none', 'it started nothing');
  assert.equal(fate(late, { runs: [run('old', ['checkout'])] }), 'none', 'it was there before the start');
  assert.equal(fate(soon, { runs: [run('new', ['checkout'])] }), 'ran');
  const at281 = (to: string, startedBy: Run['startedBy'] = 'board'): Run => { const r = run('new', ['checkout'], 'done'); return { ...r, startedBy, items: r.items.map((i) => ({ ...i, to })) }; };
  assert.equal(fate(soon, { runs: [at281('2.8.1')] }), 'ran');
  assert.equal(fate(soon, { runs: [at281('2.8.0')] }), 'held', 'another version');
  assert.equal(fate(soon, { runs: [at281('2.8.1', 'elsewhere')] }), 'held', 'the source knows that somebody else started it');
  // The run is over and gone from the list, but Git has what it did.
  assert.equal(fate(late, { deployments: [deployed('new-deployment', 'checkout', '2.8.1')] }), 'ran');
  for (const other of [deployed('old-deployment', 'checkout', '2.8.1'), deployed('x', 'checkout', '2.8.0'), deployed('x', 'catalog', '2.8.1')]) assert.equal(fate(late, { deployments: [other] }), 'none');
  // Two starts without an answer: one run does not settle both.
  const two = { ...start, starts: 2 };
  assert.equal(fate(late, { runs: [run('new', ['checkout'])] }, two), 'held');
  assert.equal(fate(soon, { runs: [run('new', ['checkout'])], deployments: [deployed('new-deployment', 'checkout', '2.8.1')] }, two), 'held', 'the same start, seen twice');
  assert.equal(fate(soon, { runs: [run('new', ['checkout']), run('newer', ['checkout'])] }, two), 'ran');
  assert.equal(fate(late, { runs: [run('new', ['checkout'], 'done')] }, two), 'ran', 'over, and no other one came');
});

test('a list is split by target, in the order of the list', () => {
  const items = ['checkout', 'website', 'catalog'].map((id) => ({ app: id, from: '1', to: '2' }));
  assert.deepEqual(splitByTarget(config, items).map((group) => group.map((i) => i.app)), [['checkout', 'catalog'], ['website']]);
  assert.deepEqual(splitByTarget(config, items.slice(2)), [[{ app: 'catalog', from: '1', to: '2' }]]);
  assert.deepEqual(splitByTarget(config, []), []);
});

test('what a run did not start goes back to the list, in order', () => {
  const item = (app: string, to: string | null, state: RunItem['state']): RunItem => ({ app, from: '1', to, mode: 'deploy', state, part: 2, url: null });
  const items = [item('catalog', '1.14.1', 'done'), item('checkout', '2.8.1', 'failed'), item('website', '2.8.0', 'not-started'), item('reports', null, 'not-started'), item('storefront', '6.3.1', 'not-started'), item('search', '1.6.0', 'unknown')];
  assert.deepEqual(returnedItems({ items }), [['website', '2.8.0'], ['storefront', '6.3.1']]); // nobody knows which version of Reports
});

test('a version is shown by its label, a commit without one by 7 characters', () => {
  const commit = '9f31c2e0a41d7f3c08e5f717ac9d26d0f7aa3be1';
  const releases = { releases: { checkout: [{ version: commit, label: '2.8.1' }] } };
  assert.equal(versionLabel(releases, 'checkout', commit), '2.8.1');
  assert.equal(versionLabel(releases, 'catalog', commit), '9f31c2e');
  assert.equal(versionLabel(releases, 'checkout', '0.4.0'), '0.4.0');
});

test('steps by hand name the branch of the workflow', () => {
  const other: BoardConfig = structuredClone(config);
  Object.assign(other.targets.cluster!, { branch: 'release' });
  assert.deepEqual(githubSteps(other, [{ app: app('checkout'), to: '2.8.1' }], false), [{ repo: 'harbor-shop/infra', workflow: 'promote.yml', branch: 'release', several: 'checkout@2.8.1', inOrder: false }]);
});

test('steps by hand: a run of its own for every target', () => {
  const two: BoardConfig = structuredClone(config);
  two.targets.other = { type: 'pin', repo: 'harbor-shop/other', workflow: 'ship.yml' };
  const items = [{ app: app('checkout'), to: '2.8.1' }, { app: { ...app('storefront'), target: 'other' }, to: '6.3.1' }, { app: app('catalog'), to: '1.14.1' }];
  assert.deepEqual(githubSteps(two, items, true), [
    { repo: 'harbor-shop/infra', workflow: 'promote.yml', branch: 'main', several: 'checkout@2.8.1, catalog@1.14.1', inOrder: true },
    { repo: 'harbor-shop/other', workflow: 'ship.yml', branch: 'main', several: 'storefront@6.3.1', inOrder: false }]);
});

test('steps by hand never invent a tag for a commit, and leave out an app that goes out another way', () => {
  const commit = '9f31c2e0a41d7f3c08e5f717ac9d26d0f7aa3be1';
  assert.deepEqual(githubSteps(config, [{ app: app('website'), to: commit }], false), [{ repo: 'harbor-shop/website', prefix: 'v', commit }]);
  assert.deepEqual(githubSteps(config, [{ app: { ...app('checkout'), target: null }, to: '2.8.1' }], false), []);
});
