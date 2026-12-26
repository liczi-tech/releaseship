// What a person can cause in the demo: a commit, what breaks by its nature, and the stories. With a clock that the test moves (docs/tasks/19-demo.md).
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type AppId, type EnvId, type ReleaseRequest, type Snapshot } from '../src/contract.ts';
import { config, state } from '../src/demo/data.ts';
import { commits } from '../src/demo/plot.ts';
import { createDemoSource } from '../src/demo/source.ts';
import { appStatus, gateEnv, releaseAction, validateConfig } from '../src/model.ts';
import * as two from './fixtures/two-environments.ts';

function demo(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = Date.parse('2026-12-23T12:00:00Z');
  const source = createDemoSource({ now: () => time });
  const now = () => source.getSnapshot()!;
  const asked = (app: AppId, env: EnvId) => { const here = now().apps[app]![env]!; return here.wanted ?? here.version!; };
  const wait = (phases = 5) => { for (let i = 0; i < phases; i++) { time += 1300; t.mock.timers.tick(1300); } };
  const label = (app: AppId, version: string | null | undefined) => now().releases[app]!.find((r) => r.version === version)?.label;
  /** What stands before the environment goes there, or the version that is given. */
  const send = (env: EnvId, apps: AppId[], more: Partial<ReleaseRequest> & { to?: string } = {}) => {
    const { to, ...rest } = more;
    return source.release({ env, items: apps.map((app) => ({ app, from: asked(app, env), to: to ?? now().apps[app]![gateEnv(config, config.apps.find((a) => a.id === app)!, env)!]!.version! })), inOrder: false, block: null, ...rest }, now());
  };
  return {
    source, now, wait, label, send,
    go: async (...how: Parameters<typeof send>) => { await send(...how); wait(); return now().runs[0]!.items.map((i) => i.state).join(); },
    on: (app: AppId) => Object.fromEntries(Object.entries(now().apps[app]!).map(([env, p]) => [env, label(app, p.version)])),
    ticks: (id: string) => source.getStories!().find((s) => s.id === id)!.steps.map((s) => (s.done ? 'x' : '-')).join(''),
    can: (app: AppId, version: string, env: EnvId) => releaseAction(config, config.apps.find((a) => a.id === app)!, now(), version, env),
  };
}
const all = (s: Snapshot) => Object.fromEntries(config.apps.map((a) => [a.name, Object.values(s.apps[a.id]!).map((p) => s.releases[a.id]!.find((r) => r.version === p.version)!.label).join(' ')]));

test('the shop: what runs where, three older releases, and a history that leads to it', () => {
  assert.deepEqual(validateConfig(config), []);
  const s = createDemoSource().getSnapshot()!;
  assert.deepEqual(all(s), {
    Storefront: 'e61a0c4 e61a0c4 v6.3.1 v6.2.0', Outlet: 'e61a0c4 e61a0c4 v6.3.1 v6.1.0', Website: '2.8.0 2.7.0',
    Catalog: 'v1.14.1 v1.14.1 v1.14.1 v1.14.1', Checkout: 'e61a0c4 v2.8.1 v2.8.1 v2.6.0', Payments: 'v5.1.1 v5.1.1 v5.1.1 v5.0.1', Search: '4c1e8b7 v1.6.0 v1.6.0 v1.6.0',
    Reports: 'v0.7.0', Kafka: 'e09d13b b7e41d0 b7e41d0 b7e41d0', Postgres: 'v1.5.0 v1.5.0 v1.5.0 v1.4.0', Proxy: 'b41c7e2 b41c7e2 v3.1.0 v3.1.0', Playground: 'b6c0a13',
  });
  for (const [app, releases] of Object.entries(state.releases)) {
    assert.ok(releases.length >= 4, app);
    assert.deepEqual(releases.map((r) => r.ago), releases.map((r) => r.ago).sort((a, b) => a - b), `${app}: newest first`);
    assert.equal(new Set(releases.map((r) => r.version)).size, releases.length);
  }
  assert.deepEqual(Object.keys(commits).sort(), config.apps.filter((a) => 'dev' in a.versions && a.id !== 'outlet').map((a) => a.id).sort(), 'Outlet has the code of Storefront');
});

test('a commit: Dev gets it by itself, first deploying and then healthy, and nothing else changes', (t) => {
  const { source, now, wait, on, label } = demo(t);
  const before = now();
  source.commit!('payments');
  const { version, health } = now().apps.payments!.dev!;
  assert.deepEqual([label('payments', version), health], ['2d9e7b4', 'syncing']);
  assert.equal(appStatus(config, config.apps.find((a) => a.id === 'payments')!, now(), 'test').kind, 'unconfirmed', 'it cannot go on before it is healthy');
  wait(1);
  assert.equal(now().apps.payments!.dev!.health, 'healthy');
  assert.deepEqual(on('payments'), { dev: '2d9e7b4', test: 'v5.1.1', stage: 'v5.1.1', prod: 'v5.0.1' });
  const { payments: _, ...others } = now().apps;
  const { payments: __, ...were } = before.apps;
  assert.deepEqual([others, now().deployments, now().runs], [were, before.deployments, []]);
  assert.deepEqual(before.releases.payments!.length, 5, 'an old snapshot never changes');
});

test('five commits in a row: two that were invented, then small fixes, each with a commit and a number of its own', async (t) => {
  const { source, now, wait, go, label } = demo(t);
  for (let i = 0; i < 5; i++) source.commit!('payments');
  wait();
  const mine = now().releases.payments!.slice(0, 5);
  assert.deepEqual(mine.map((r) => r.title), ['Small fix', 'Small fix', 'Small fix', 'Say which part is due', 'Pay in three parts']);
  assert.ok(mine.every((r) => /^[0-9a-f]{7}$/.test(r.version) && r.label === r.version));
  assert.equal(new Set(now().releases.payments!.map((r) => r.version)).size, 10);
  assert.deepEqual([now().apps.payments!.dev!.version, now().apps.payments!.dev!.health], [mine[0]!.version, 'healthy']);
  assert.equal(await go('test', ['payments']), 'done');
  assert.equal(await go('stage', ['payments']), 'done');
  assert.equal(label('payments', mine[0]!.version), 'v5.2.4');
});

test('a commit of the same code is in both places, and an app that the pipeline does not deploy takes none', (t) => {
  const { source, now, wait } = demo(t);
  source.commit!('outlet');
  wait(1);
  for (const app of ['storefront', 'outlet']) assert.deepEqual([now().apps[app]!.dev!.version, now().apps[app]!.dev!.health, now().releases[app]![0]!.title], ['5ac07d3', 'healthy', 'Show the delivery days in the basket']);
  const before = now();
  for (const app of ['reports', 'website', 'nope']) source.commit!(app);
  assert.equal(now(), before);
});

test('Proxy breaks on Stage with its reason, under every way to get there, and the fix does not', async (t) => {
  const { source, now, go, label } = demo(t);
  assert.equal(await go('stage', ['proxy']), 'failed');
  assert.deepEqual([now().runs[0]!.items[0]!.notes, label('proxy', 'b41c7e2')], [['proxy FAILED: /pay leads to payments-v2, which does not exist'], 'v3.2.0']);
  assert.equal(await go('stage', ['proxy'], { to: 'e93a5b8' }), 'done');
  assert.equal(await go('stage', ['proxy'], { to: 'b41c7e2' }), 'failed', 'again');
  source.commit!('proxy');
  await go('stage', ['proxy'], { to: 'e93a5b8' });
  assert.equal(await go('test', ['proxy']), 'done');
  assert.equal(await go('stage', ['proxy']), 'done');
  assert.equal(label('proxy', now().apps.proxy!.stage!.version), 'v3.2.1');
});

test('Checkout needs the topic of Kafka where it goes: side by side it fails, after Kafka it does not', async (t) => {
  const side = demo(t);
  assert.equal(await side.go('test', ['kafka', 'checkout']), 'done,failed');
  assert.deepEqual(side.now().runs[0]!.items[1]!.notes, ['checkout FAILED: the topic order-refunds does not exist']);
  assert.equal(await side.go('test', ['checkout'], { to: 'e61a0c4' }), 'done', 'now the topic is there');
  assert.equal(await side.go('stage', ['checkout']), 'failed', 'but not on Stage');
  t.mock.timers.reset();
  const order = demo(t);
  await order.send('test', ['kafka', 'checkout'], { inOrder: true });
  order.wait(10);
  assert.deepEqual(order.now().runs[0]!.items.map((i) => i.state), ['done', 'done']);
});

test('the first story: a commit goes to Production, and gets its number on the way', async (t) => {
  const { source, go, ticks, on, wait } = demo(t);
  assert.equal(ticks('promote'), '----');
  source.commit!('payments');
  wait(1);
  assert.equal(ticks('promote'), 'x---');
  for (const [env, now] of [['test', 'xx--'], ['stage', 'xxx-'], ['prod', 'xxxx']] as const) { assert.equal(await go(env, ['payments']), 'done'); assert.equal(ticks('promote'), now); }
  assert.deepEqual(on('payments'), { dev: 'v5.2.0', test: 'v5.2.0', stage: 'v5.2.0', prod: 'v5.2.0' });
  assert.match(source.getStories!()[0]!.steps[2]!.text, /is v5\.2\.0 now, and nothing was built again/);
});

test('what was there before the commit gives no tick, and neither does a deployment that failed', async (t) => {
  const { source, go, ticks, wait } = demo(t);
  await go('prod', ['payments']); // v5.1.1
  assert.equal(ticks('promote'), '----');
  source.commit!('payments');
  wait(1);
  source.failNext!(true);
  assert.equal(await go('test', ['payments']), 'failed');
  assert.equal(ticks('promote'), 'x---');
});

test('the other stories, each to its end', async (t) => {
  const { source, go, ticks, wait, can, send } = demo(t);
  await go('stage', ['proxy']);
  assert.equal(ticks('configuration'), 'x-----');
  await go('stage', ['proxy'], { to: 'e93a5b8', block: 'The route is wrong' });
  assert.equal(ticks('configuration'), 'xxx---');
  assert.equal(can('proxy', 'b41c7e2', 'prod').why, 'blocked');
  source.commit!('proxy'); wait(1);
  await go('test', ['proxy']);
  await go('stage', ['proxy']);
  assert.equal(ticks('configuration'), 'xxxxxx');
  assert.match(source.getStories!()[1]!.steps[5]!.text, /as v3\.2\.1/);

  await send('test', ['kafka', 'checkout'], { inOrder: true });
  wait(10);
  assert.equal(ticks('order'), 'xx');

  await go('prod', ['postgres']);
  assert.equal(ticks('migration'), 'x-');
  await go('prod', ['postgres'], { to: 'b02f9a1' });
  assert.equal(ticks('migration'), 'xx');

  await assert.rejects(send('test', ['search']), (e) => e instanceof Refused && e.problem.code === 'unhealthy');
  source.commit!('search'); wait(1);
  await go('test', ['search']);
  assert.equal(ticks('stopped'), 'xx');
});

test('the stories: the same reference until something changed, 2 to 6 steps, and every link leads somewhere', (t) => {
  const { source } = demo(t);
  const first = source.getStories!();
  assert.equal(source.getStories!(), first);
  source.commit!('search');
  assert.notEqual(source.getStories!(), first);
  assert.equal(first.length, 5);
  for (const { id, steps } of first) {
    assert.ok(steps.length >= 2 && steps.length <= 6, id);
    for (const s of steps) {
      assert.ok(s.go ? !s.commit && (s.go.app === null || s.go.env in config.apps.find((a) => a.id === s.go!.app)!.versions) : commits[s.commit!], s.text);
      assert.equal(s.done, false, s.text);
    }
  }
  const other = createDemoSource({ data: two });
  assert.deepEqual([other.getStories, other.commit], [undefined, undefined], 'they belong to this shop');
});
