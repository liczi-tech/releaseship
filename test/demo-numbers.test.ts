// The demo plays the release workflow of an app and the deployment that waits for it.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type BoardConfig, type ReleaseRequest } from '../src/contract.ts';
import { config, state } from '../src/demo/data.ts';
import { createDemoSource } from '../src/demo/source.ts';
import { validateConfig } from '../src/model.ts';

const PHASE = 1300;
function demo(t: TestContext, data?: { config: BoardConfig; state: typeof state }) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = createDemoSource({ ...(data ? { data } : {}), now: () => Date.parse('2026-12-23T12:00:00Z') });
  const now = () => source.getSnapshot()!;
  const next = (app: string, env: string) => ({ app, from: now().apps[app]![env]!.version!, to: now().apps[app]![env === 'stage' ? 'test' : 'stage']!.version! });
  return {
    source, now, next, wait: (phases = 4) => { for (let i = 0; i < phases; i++) t.mock.timers.tick(PHASE); },
    send: (env: string, items: ReleaseRequest['items'], more: Partial<ReleaseRequest> = {}) => source.release({ env, items, inOrder: false, block: null, ...more }, now()),
    label: (app: string, version: string) => now().releases[app]!.find((r) => r.version === version)!.label,
    states: () => now().runs[0]!.items.map((i) => `${i.app} ${i.state}`),
    releasing: () => (now().releasing ?? []).map((r) => `${r.app} ${r.state}`),
  };
}
const refused = (code: string) => (e: unknown) => e instanceof Refused && e.problem.code === code;

test('the file is valid, and what never went to Stage or Production has no number', (t) => {
  assert.deepEqual(validateConfig(config), []);
  const { now } = demo(t);
  const labels = (app: string) => now().releases[app]!.map((r) => r.label);
  assert.deepEqual(labels('checkout').slice(0, 3), ['e61a0c4', 'v2.8.1', 'v2.8.0']);
  assert.deepEqual(labels('reports'), ['9f31c2e', '88f0a5d', 'v0.7.0', 'v0.6.0']);
  assert.deepEqual(labels('website').slice(0, 2), ['2.8.0', '2.7.0'], 'its tag is the version, as before');
  for (const { id } of config.apps) for (const place of Object.values(state.apps[id]!)) assert.ok(now().releases[id]!.some((r) => r.version === place.version), `${id} ${place.version}`);
});

test('the tile: a release gives the number and deploys nothing', async (t) => {
  const { source, now, wait, label, releasing } = demo(t);
  const { version } = now().apps.checkout!.test!;
  const before = now().apps;
  await source.makeRelease!('checkout', version!);
  assert.deepEqual([releasing(), label('checkout', version!)], [['checkout running'], 'e61a0c4']);
  await assert.rejects(source.makeRelease!('checkout', version!), refused('busy'));
  wait(1);
  assert.deepEqual([releasing(), label('checkout', version!), now().apps, now().runs], [[], 'v2.9.0', before, []]);
  await assert.rejects(source.makeRelease!('checkout', version!), refused('moved'), 'a version never gets another one');
  await assert.rejects(source.makeRelease!('catalog', now().releases.catalog![0]!.version), refused('moved'), 'it is only on Dev');
});

test('a deployment without a number starts both, and nothing is written before the number is there', async (t) => {
  const { now, next, send, wait, label, releasing } = demo(t);
  const item = next('checkout', 'stage');
  await send('stage', [item]);
  assert.deepEqual([releasing(), now().runs[0]!.items[0]!.part], [['checkout running'], 1]);
  wait(1);
  assert.deepEqual([releasing(), label('checkout', item.to), now().runs[0]!.items[0]!.part, now().apps.checkout!.stage!.version], [[], 'v2.9.0', 1, item.from]);
  wait(3);
  assert.equal(now().apps.checkout!.stage!.version, item.to);
  await send('prod', [next('checkout', 'prod')]);
  assert.deepEqual(releasing(), [], 'it has its number');
  wait(3);
  assert.equal(now().apps.checkout!.prod!.version, item.to);
});

test('to Test nothing is released', async (t) => {
  const { now, send, wait, label, releasing } = demo(t);
  const { from, to } = { from: now().apps.catalog!.test!.version!, to: now().apps.catalog!.dev!.version! };
  await send('test', [{ app: 'catalog', from, to }]);
  assert.deepEqual(releasing(), []);
  wait(3);
  assert.deepEqual([label('catalog', to), now().apps.catalog!.test!.version], ['4c1e8b7', to]);
});

test('the release fails: the deployment that waits for it writes nothing, and both can be tried again', async (t) => {
  const { source, now, next, send, wait, states, releasing, label } = demo(t);
  const item = next('checkout', 'stage');
  const before = now().apps;
  source.failNext!(true);
  await source.makeRelease!('checkout', item.to);
  await send('stage', [item]); // it finds the release that runs, and starts no second one
  wait();
  assert.deepEqual([releasing(), states(), now().apps, label('checkout', item.to)], [['checkout failed'], ['checkout failed'], before, 'e61a0c4']);
  assert.deepEqual(now().runs[0]!.items[0]!.notes, ['Its release failed, so nothing was deployed.']);
  assert.equal(now().runs[0]!.items[0]!.result, undefined, 'Argo CD had nothing to report');
  await send('stage', [item]);
  assert.deepEqual(releasing(), ['checkout running']);
  wait();
  assert.equal(now().apps.checkout!.stage!.version, item.to);
});

test('the deployment fails after the release: the version keeps its number', async (t) => {
  const { source, now, next, send, wait, label } = demo(t);
  const item = next('checkout', 'stage');
  source.failNext!(true);
  await send('stage', [item]);
  wait();
  assert.deepEqual([now().apps.checkout!.stage!.wanted, label('checkout', item.to)], [item.to, 'v2.9.0']);
});

test('in an order all releases begin at the click, and only the deployments wait for each other', async (t) => {
  const { source, next, send, wait, states, label, releasing } = demo(t);
  const [checkout, storefront] = [next('checkout', 'stage'), next('storefront', 'stage')];
  source.failNext!(true);
  await send('stage', [checkout, storefront], { inOrder: true });
  assert.deepEqual(releasing(), ['checkout running', 'storefront running', 'outlet running']);
  wait();
  assert.deepEqual([states(), label('storefront', storefront.to)], [['checkout failed', 'storefront not-started'], 'v6.4.0']);
});

test('one code in two places: one release for both', async (t) => {
  const { now, next, send, wait, label, releasing } = demo(t);
  const [storefront, outlet] = [next('storefront', 'stage'), next('outlet', 'stage')];
  assert.equal(storefront.to, outlet.to);
  await send('stage', [storefront, outlet]);
  assert.deepEqual(releasing(), ['storefront running', 'outlet running']);
  wait();
  assert.deepEqual([label('storefront', outlet.to), label('outlet', outlet.to), now().apps.storefront!.stage!.version, now().apps.outlet!.stage!.version], ['v6.4.0', 'v6.4.0', outlet.to, outlet.to]);
});

test('a rollback touches one place, and blocks the other only when somebody asks for it', async (t) => {
  const { now, send, wait, releasing } = demo(t);
  const from = now().apps.storefront!.stage!.version!;
  const to = now().releases.storefront!.find((r) => r.numbers?.[0] === '6.3.0')!.version;
  await send('stage', [{ app: 'storefront', from, to }], { block: 'Wrong prices' });
  assert.deepEqual(releasing(), []);
  wait();
  assert.deepEqual([now().blocked, now().apps.outlet!.stage!.version], [{ [`storefront@${from}`]: 'Wrong prices' }, from]);
  await send('stage', [{ app: 'outlet', from, to }], { block: 'Wrong prices', blockAlso: ['storefront'] });
  wait();
  assert.deepEqual(Object.keys(now().blocked).sort(), [`outlet@${from}`, `storefront@${from}`]);
  await assert.rejects(send('stage', [{ app: 'checkout', from: now().apps.checkout!.stage!.version!, to: now().releases.checkout![2]!.version }], { block: 'x', blockAlso: ['catalog'] }), refused('bad-request'));
});

test('without a release the commit goes to Production: one app by itself, and a whole board', async (t) => {
  const one = config.apps.find((a) => a.id === 'event-bus')!;
  assert.equal(one.release, null);
  const { release: _, ...none } = config;
  for (const [data, app] of [[{ config, state }, 'event-bus'], [{ config: none, state }, 'checkout']] as const) await t.test(app, async (t) => {
    const { now, next, send, wait, releasing } = demo(t, data);
    for (const env of now().apps[app]!.stage!.version === now().apps[app]!.test!.version ? ['prod'] : ['stage', 'prod']) {
      const item = next(app, env);
      await send(env, [item]);
      assert.deepEqual(releasing(), [], env);
      wait(3);
      assert.equal(now().apps[app]![env]!.version, item.to);
    }
    assert.equal(now().releases[app]!.find((r) => r.version === now().apps[app]!.prod!.version)!.label, now().apps[app]!.prod!.version, 'people see the commit');
  });
});
