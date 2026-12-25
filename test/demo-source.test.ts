import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type ReleaseRequest, type Snapshot, type Source } from '../src/contract.ts';
import { createDemoSource, finishDeployment } from '../src/demo/source.ts';
import { appStatus, earlierVersions, planList, releaseAction, returnedItems } from '../src/model.ts';
import * as data from './fixtures/two-environments.ts';

const START = Date.parse('2026-12-23T12:00:00Z');
const PHASE = 1300;

/** A source whose clock stands still until `wait`. */
function demo(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = START;
  const source = createDemoSource({ data, now: () => time });
  const now = () => source.getSnapshot()!;
  return {
    source, now,
    wait: (phases = 1) => { for (let i = 0; i < phases; i += 1) { time += PHASE; t.mock.timers.tick(PHASE); } },
    states: () => now().runs[0]!.items.map((i) => `${i.app} ${i.state}${i.state === 'running' ? ` ${i.part}` : ''}`),
    runs: (app: string) => now().apps[app]!.prod!.version,
  };
}
const item = { catalog: { app: 'catalog', from: '1.13.0', to: '1.14.1' }, checkout: { app: 'checkout', from: '2.6.0', to: '2.8.1' }, storefront: { app: 'storefront', from: '6.2.0', to: '6.3.1' } };
const back = { app: 'checkout', from: '2.6.0', to: '2.4.0' };
const send = (source: Source, items: ReleaseRequest['items'], more?: Partial<ReleaseRequest>) => source.release({ env: 'prod', items, inOrder: false, block: null, ...more }, source.getSnapshot()!);
const refused = (code: string, app?: string) => (e: unknown) => {
  assert.ok(e instanceof Refused);
  assert.deepEqual([e.problem.code, e.problem.app], [code, app]);
  assert.match(e.message, /^[A-Z].+\.$/);
  return true;
};

test('the snapshot: dates instead of ages, a label for every release, and what the demo can do', (t) => {
  const { now } = demo(t);
  const s = now();
  assert.deepEqual([s.kind, s.dryRun, s.gaps, s.runs, s.readAt], ['demo', false, [], [], '2026-12-23T12:00:00.000Z']);
  assert.deepEqual(s.can, { targets: ['pin', 'tag'], unblock: true, orderAcrossTargets: true, rollbackWhileRunning: false });
  assert.deepEqual(s.apps.catalog!.test, { version: '1.14.1', health: 'healthy', at: '2026-12-23T10:00:00.000Z' });
  assert.equal(s.apps.inventory!.prod!.sync, 'out');
  assert.deepEqual(s.releases.checkout![2], { version: '2.7.0', label: '2.7.0', commit: 'd15b3c8', title: 'Refunds by order line', by: 'Tom', at: '2026-12-21T12:00:00.000Z', migration: true });
  assert.ok(Object.values(s.releases).flat().every((r) => r.label === r.version && typeof r.migration === 'boolean'));
  assert.deepEqual(s.deployments[0], { id: '21', app: 'payments', env: 'prod', from: '5.0.0', to: '5.0.1', by: 'Lena', at: '2026-12-21T12:00:00.000Z', mode: 'deploy', status: 'done', url: null });
});

test('side by side: all start at once, and each takes three phases', async (t) => {
  const { source, now, wait, states, runs } = demo(t);
  const started = await send(source, [item.catalog, item.checkout]);
  assert.equal(started.runId, now().runs[0]!.id);
  assert.deepEqual(states(), ['catalog running 1', 'checkout running 1']);
  wait();
  assert.deepEqual(states(), ['catalog running 2', 'checkout running 2']);
  wait();
  assert.deepEqual(states(), ['catalog running 3', 'checkout running 3']);
  assert.deepEqual([runs('catalog'), now().runs[0]!.status], ['1.13.0', 'running']);
  wait();
  assert.deepEqual(states(), ['catalog done', 'checkout done']);
  assert.deepEqual([runs('catalog'), runs('checkout'), now().runs[0]!.status], ['1.14.1', '2.8.1', 'done']);
  assert.deepEqual(now().runs[0]!.items.map((i) => [i.part, i.result, i.took]), [[4, 'done', 3 * PHASE], [4, 'done', 3 * PHASE]]);
  assert.deepEqual(now().deployments.slice(0, 2).map((d) => [d.app, d.from, d.to, d.by, d.status]), [['checkout', '2.6.0', '2.8.1', 'You', 'done'], ['catalog', '1.13.0', '1.14.1', 'You', 'done']]);
});

test('side by side: one failure does not stop the others', async (t) => {
  const { source, now, wait, states, runs } = demo(t);
  source.failNext!(true);
  await send(source, [item.catalog, item.checkout]);
  wait(3);
  assert.deepEqual(states(), ['catalog failed', 'checkout done']);
  assert.deepEqual([now().runs[0]!.status, runs('checkout'), now().apps.catalog!.prod!.wanted], ['failed', '2.8.1', '1.14.1']);
});

test('in an order: each waits for the one before it', async (t) => {
  const { source, now, wait, states } = demo(t);
  await send(source, [item.catalog, item.checkout], { inOrder: true });
  assert.deepEqual(states(), ['catalog running 1', 'checkout waiting']);
  wait(2);
  assert.deepEqual(states(), ['catalog running 3', 'checkout waiting']);
  assert.equal(now().runs[0]!.items[1]!.part, 2, 'the checks were for the whole list');
  wait();
  assert.deepEqual(states(), ['catalog done', 'checkout running 2']);
  assert.equal(now().runs[0]!.status, 'running');
  wait(3);
  assert.deepEqual([states(), now().runs[0]!.status], [['catalog done', 'checkout done'], 'done']);
});

test('in an order: a failure in the middle stops the rest', async (t) => {
  const { source, now, wait, states, runs } = demo(t);
  await send(source, [item.catalog, item.checkout, item.storefront], { inOrder: true });
  source.failNext!(true); // Catalog has started, so the next one is Checkout
  wait(6);
  assert.deepEqual(states(), ['catalog done', 'checkout failed', 'storefront not-started']);
  assert.deepEqual([now().runs[0]!.status, runs('storefront')], ['failed', '6.2.0']);
  assert.deepEqual(returnedItems(now().runs[0]!), [['storefront', '6.3.1']]);
  await send(source, [item.storefront]);
  wait(3);
  assert.equal(runs('storefront'), '6.3.1'); // only one deployment failed
});

test('in an order: what is no longer allowed when its turn comes does not start', async (t) => {
  const { source, now, wait, states } = demo(t);
  await send(source, [{ ...back }], { block: 'Stock is wrong' });
  wait(3);
  source.unblock!('checkout', '2.6.0');
  await send(source, [item.catalog, { app: 'checkout', from: '2.4.0', to: '2.6.0' }, item.storefront], { inOrder: true });
  now().blocked['checkout@2.6.0'] = 'Blocked meanwhile'; // nothing in the demo can do this, so it is forced here
  wait(3);
  assert.deepEqual(states(), ['catalog done', 'checkout not-started', 'storefront not-started']);
  assert.equal(now().runs[0]!.status, 'failed');
});

test('a block is written only after the rollback succeeded, and can be taken away', async (t) => {
  const { source, now, wait, runs } = demo(t);
  source.failNext!(true);
  await send(source, [{ app: 'catalog', from: '1.13.0', to: '1.12.0' }], { block: 'Prices are wrong' });
  wait(3);
  assert.deepEqual([now().blocked, runs('catalog'), now().apps.catalog!.prod!.wanted], [{}, '1.13.0', '1.12.0']);
  await send(source, [back], { block: 'Stock is wrong' });
  wait(2);
  assert.deepEqual(now().blocked, {});
  wait();
  assert.deepEqual([now().blocked, runs('checkout')], [{ 'checkout@2.6.0': 'Stock is wrong' }, '2.4.0']);
  source.unblock!('checkout', '2.6.0');
  assert.deepEqual(now().blocked, {});
});

test('a new snapshot object at each change, and the same one in between', async (t) => {
  const { source, now, wait } = demo(t);
  const seen: Snapshot[] = [now()];
  const stop = source.subscribe(() => seen.push(now()));
  assert.equal(now(), now());
  const before = structuredClone(seen[0]);
  await send(source, [item.checkout]);
  assert.equal(now(), now());
  wait(3);
  source.failNext!(true); // nothing the board shows
  assert.equal(seen.length, 5); // start, two more phases, the end
  assert.equal(new Set(seen).size, 5);
  assert.deepEqual(seen[0], before); // an old one is never changed
  assert.equal(now().readAt, new Date(START + 3 * PHASE).toISOString());
  stop();
  source.unblock!('checkout', '2.8.1');
  assert.equal(seen.length, 5);
});

test('what the model does not allow is refused, with a sentence and the app', async (t) => {
  const { source, now, wait } = demo(t);
  const before = now();
  const no = (items: ReleaseRequest['items'], code: string, app?: string, more?: Partial<ReleaseRequest>) => assert.rejects(send(source, items, more), refused(code, app));
  await no([], 'bad-request');
  await no([{ app: 'nope', from: '1', to: '2' }], 'unknown-app', 'nope');
  await no([item.checkout, item.checkout], 'twice', 'checkout');
  await no([item.checkout, { ...item.catalog, from: '1.12.0' }], 'moved', 'catalog');
  await no([{ ...item.checkout, to: '9.9.9' }], 'unknown-version', 'checkout');
  await no([{ app: 'payments', from: '5.0.1', to: '5.1.1' }], 'unhealthy', 'payments');
  await no([{ ...back, to: '2.5.0' }], 'never-ran', 'checkout');
  await no([{ app: 'search', from: '1.6.0', to: '1.6.0' }], 'current', 'search');
  await no([{ app: 'playground', from: '0.3.0', to: '0.3.0' }], 'not-releasable', 'playground');
  await no([back, item.catalog], 'bad-request', undefined, { block: 'Stock is wrong' });
  await no([item.checkout], 'bad-request', undefined, { block: 'Stock is wrong' }); // blocks belong to a rollback
  assert.equal(now(), before);
  await send(source, [item.catalog, item.checkout], { inOrder: true });
  await no([item.checkout], 'busy', 'checkout'); // it still waits
  wait(6);
});

// ---- how a deployment is written down
const first = () => createDemoSource({ data }).getSnapshot()!;
const finish = (s: Snapshot, app: string, to: string, ok: boolean) => finishDeployment(s, { app, env: 'prod', to, by: 'You', at: new Date().toISOString() }, ok);
const appOf = (s: Snapshot, id: string) => s.config.apps.find((a) => a.id === id)!;
const act = (s: Snapshot, id: string, version: string) => releaseAction(s.config, appOf(s, id), s, version);

test('a rollback touches one app only, and is written down as a rollback', () => {
  const before = first();
  const s = finish(before, 'checkout', '2.4.0', true);
  const d = s.deployments[0]!;
  assert.deepEqual([d.mode, d.from, d.to, d.status], ['rollback', '2.6.0', '2.4.0', 'done']);
  assert.equal(s.apps.checkout!.prod!.version, '2.4.0');
  for (const id of Object.keys(before.apps).filter((x) => x !== 'checkout')) assert.deepEqual(s.apps[id], before.apps[id], id);
  assert.deepEqual(act(s, 'checkout', '2.6.0'), { action: 'deploy' });
});

test('after a failure the old version runs, and going back to it is the first choice', () => {
  const before = first();
  let s = finish(before, 'checkout', '2.8.1', false);
  assert.deepEqual([s.apps.checkout!.prod!.version, s.apps.checkout!.prod!.wanted], ['2.6.0', '2.8.1']);
  assert.equal(appStatus(s.config, appOf(s, 'checkout'), s).kind, 'failed');
  assert.deepEqual(earlierVersions(s.config, appOf(s, 'checkout'), s), ['2.6.0', '2.4.0']);
  assert.deepEqual(act(s, 'checkout', '2.8.1'), { action: 'redeploy', why: 'current' });
  s = finish(s, 'checkout', '2.6.0', true);
  assert.equal(s.apps.checkout!.prod!.wanted, undefined);
  assert.equal(s.apps.checkout!.prod!.at, before.apps.checkout!.prod!.at); // it never stopped
});

test('deploying the same version again puts a cluster right that differs from Git', () => {
  const s = finish(first(), 'inventory', '3.3.0', true);
  assert.equal(s.deployments[0]!.mode, 'redeploy');
  assert.equal(appStatus(s.config, appOf(s, 'inventory'), s).kind, 'same');
});

test('a failure of one app leaves the others in the list as they were', () => {
  const s = finish(first(), 'checkout', '2.8.1', false);
  assert.deepEqual(planList(s.config, s, new Map([['catalog', '1.14.1']])).length, 1);
});

test('bug: 2.8.0 fails, back to 2.6.0, then 2.8.1 goes out: 2.8.0 is not a version to go back to', () => {
  let s = finish(first(), 'checkout', '2.8.0', false);
  s = finish(s, 'checkout', '2.6.0', true);
  s = finish(s, 'checkout', '2.8.1', true);
  assert.deepEqual(earlierVersions(s.config, appOf(s, 'checkout'), s), ['2.6.0', '2.4.0']);
  assert.deepEqual(act(s, 'checkout', '2.8.0'), { action: null, why: 'never-ran' });
});
