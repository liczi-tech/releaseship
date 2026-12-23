import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appStatus, deployMode, earlierVersions, finishDeployment, GATES, headline, moveBefore, planList, releaseAction, releasesBetween, TARGET_TYPES, validateConfig, githubSteps } from '../src/model.ts';
import { config, state } from '../src/demo/data.ts';

const app = (id) => config.apps.find((a) => a.id === id);
const broken = (change) => { const c = structuredClone(config); change(c); return validateConfig(c).join('\n'); };
const act = (id, version, s = state) => releaseAction(config, app(id), s, version);
const copy = () => structuredClone(state);

test('the demo and the examples are valid configurations', () => {
  assert.deepEqual(validateConfig(config), []);
  for (const file of ['monorepo.json', 'tag-per-app.json']) {
    assert.deepEqual(validateConfig(JSON.parse(readFileSync(new URL(`../examples/${file}`, import.meta.url)))), [], file);
  }
});

test('the schema allows the same target types and gates as the code', () => {
  const schema = JSON.parse(readFileSync(new URL('../schema/releaseship.schema.json', import.meta.url)));
  assert.deepEqual(schema.$defs.target.oneOf.map((t) => t.properties.type.const).sort(), [...TARGET_TYPES].sort());
  assert.deepEqual(schema.$defs.app.properties.gate.enum, GATES);
});

test('configuration mistakes are named', () => {
  assert.match(broken((c) => { c.version = 2; }), /version must be 1/);
  assert.match(broken((c) => { c.apps[0].target = 'nope'; }), /"catalog": target "nope" is not defined/);
  assert.match(broken((c) => { c.apps[0].id = 'checkout'; }), /"checkout" is listed twice/);
  assert.match(broken((c) => { c.apps[0].versions.stage = {}; }), /unknown environment "stage"/);
  assert.match(broken((c) => { delete c.targets.cluster.workflow; }), /"cluster": workflow is missing/);
  assert.match(broken((c) => { c.apps[0].paths = []; }), /"catalog": paths must be a list/);
  assert.match(broken((c) => { c.apps[0].group = ''; }), /"catalog": group must be a name/);
  assert.match(broken((c) => { delete c.apps.find((a) => a.id === 'reports').gate; }), /"reports" goes straight to "prod"/);
  assert.deepEqual(validateConfig(null), ['The configuration must be a JSON object.']);
});

test('the dashboard: ready, unhealthy, straight to production, up to date, never shipped, unknown', () => {
  const st = (id, s = state) => appStatus(config, app(id), s);
  assert.deepEqual(st('checkout'), { kind: 'ready', to: '2.8.1', waiting: 4, direct: false });
  assert.equal(st('payments').kind, 'unhealthy');
  assert.equal(st('reports').direct, true);
  assert.equal(st('search').kind, 'same');
  assert.equal(st('playground').kind, 'not-shipped');
  assert.equal(st('checkout', { ...state, apps: {} }).kind, 'unknown');
});

test('the order of releases decides between deploy and rollback, not the number', () => {
  const releases = [{ version: '1.10.0' }, { version: '1.9.0' }];
  assert.equal(deployMode(releases, '1.9.0', '1.10.0'), 'deploy');
  assert.equal(deployMode(releases, '1.10.0', '1.9.0'), 'rollback');
  assert.equal(deployMode(releases, '1.9.0', '1.9.0'), 'redeploy');
  assert.equal(deployMode(releases, '1.9.0', '2.0.0'), null);
});

test('skipped releases travel along, and an unknown version is not "no changes"', () => {
  const versions = (from, to) => releasesBetween(state.releases.checkout, from, to)?.map((r) => r.version);
  assert.deepEqual(versions('2.6.0', '2.8.1'), ['2.8.1', '2.8.0', '2.7.0', '2.6.1']);
  assert.deepEqual(versions('2.6.0', '2.4.0'), ['2.6.0', '2.5.0']);
  assert.equal(versions('2.6.0', '9.9.9'), undefined);
});

test('a release has to be healthy on test; an older one that was there can still go', () => {
  assert.deepEqual(act('payments', '5.1.1'), { action: null, why: 'unhealthy' });
  assert.deepEqual(act('payments', '5.1.0'), { action: 'deploy' });
  const behind = copy();
  behind.apps.checkout.test.version = '2.8.0';
  assert.deepEqual(act('checkout', '2.8.1', behind), { action: null, why: 'not-tested' });
});

test('only a version that ran on production can be rolled back to', () => {
  assert.deepEqual(act('checkout', '2.4.0'), { action: 'rollback' });
  assert.deepEqual(act('checkout', '2.5.0'), { action: null, why: 'never-ran' });
  assert.deepEqual(earlierVersions(config, app('search'), state), ['1.4.0', '1.3.0']); // 1.5.0 failed there
});

test('a rollback touches one app only, and is written down as a rollback', () => {
  const s = copy();
  const d = finishDeployment(s, 'prod', { app: 'checkout', to: '2.4.0', by: 'You' }, true);
  assert.deepEqual([d.mode, d.from, d.to, d.status], ['rollback', '2.6.0', '2.4.0', 'done']);
  assert.equal(s.apps.checkout.prod.version, '2.4.0');
  for (const id of Object.keys(state.apps).filter((x) => x !== 'checkout')) assert.deepEqual(s.apps[id], state.apps[id], id);
  assert.deepEqual(act('checkout', '2.6.0', s), { action: 'deploy' });
});

test('a blocked release is not offered again, an older or a newer one is', () => {
  const s = copy();
  s.blocked['checkout@2.8.1'] = 'Refunds fail';
  assert.deepEqual(act('checkout', '2.8.1', s), { action: null, why: 'blocked' });
  assert.equal(appStatus(config, app('checkout'), s).kind, 'blocked');
  assert.deepEqual(act('checkout', '2.8.0', s), { action: 'deploy' });
  assert.deepEqual(act('catalog', '1.14.1', s), { action: 'deploy' });
});

test('after a failure the old version runs, and going back to it is the first choice', () => {
  const s = copy();
  finishDeployment(s, 'prod', { app: 'checkout', to: '2.8.1', by: 'You' }, false);
  assert.deepEqual([s.apps.checkout.prod.version, s.apps.checkout.prod.wanted], ['2.6.0', '2.8.1']);
  assert.equal(appStatus(config, app('checkout'), s).kind, 'failed');
  assert.deepEqual(earlierVersions(config, app('checkout'), s), ['2.6.0', '2.4.0']);
  assert.deepEqual(act('checkout', '2.8.1', s), { action: 'redeploy', why: 'current' });
  finishDeployment(s, 'prod', { app: 'checkout', to: '2.6.0', by: 'You' }, true);
  assert.equal(s.apps.checkout.prod.wanted, undefined);
  assert.equal(s.apps.checkout.prod.ago, state.apps.checkout.prod.ago); // it never stopped
});

test('the demo tells one story: each app runs what its last deployment shipped, from the version before it', () => {
  for (const { id } of config.apps) {
    const done = state.deployments.filter((d) => d.app === id && d.status === 'done');
    if (done.length === 0) continue;
    assert.equal(done[0].to, state.apps[id].prod.version, id);
    assert.equal(done[0].ago, state.apps[id].prod.ago, id);
    done.slice(1).forEach((d, i) => assert.equal(done[i].from, d.to, id));
    for (const d of done) assert.ok(d.ago <= state.releases[id].find((r) => r.version === d.to).ago, `${id} ${d.to} shipped before it was on test`);
  }
});

test('a cluster that differs from Git needs a look, and deploying the same version again puts it right', () => {
  assert.equal(appStatus(config, app('inventory'), state).kind, 'drift');
  assert.equal(act('inventory', '3.3.0').action, 'redeploy');
  assert.equal(act('search', '1.6.0').action, null);
  const s = copy();
  assert.equal(finishDeployment(s, 'prod', { app: 'inventory', to: '3.3.0', by: 'You' }, true).mode, 'redeploy');
  assert.equal(appStatus(config, app('inventory'), s).kind, 'same');
});

test('the list keeps each app on its own, and drops a choice that is no longer allowed', () => {
  const list = new Map([['checkout', '2.8.1'], ['catalog', '1.14.0'], ['payments', '5.1.1'], ['search', '1.4.0']]);
  const plan = (s) => planList(config, s, list).map((i) => [i.app.id, i.from, i.to, i.releases.length]);
  assert.deepEqual(plan(state), [['checkout', '2.6.0', '2.8.1', 4], ['catalog', '1.13.0', '1.14.0', 1]]);
  const s = copy();
  s.blocked['checkout@2.8.1'] = 'Refunds fail';
  assert.deepEqual(plan(s).map(([id]) => id), ['catalog']);
});

test('a failure of one app leaves the others in the list as they were', () => {
  const s = copy();
  finishDeployment(s, 'prod', { app: 'checkout', to: '2.8.1', by: 'You' }, false);
  assert.deepEqual(planList(config, s, new Map([['catalog', '1.14.1']])).length, 1);
});

test('the headline is the migration, else the newest release that is more than a patch', () => {
  assert.equal(headline(releasesBetween(state.releases.checkout, '2.6.0', '2.8.1')).version, '2.7.0');
  assert.equal(headline(releasesBetween(state.releases.catalog, '1.13.0', '1.14.1')).version, '1.14.0');
  assert.equal(headline([]), null);
});

test('the plan follows the order of the list, and moving an app keeps the versions', () => {
  const list = new Map([['catalog', '1.14.1'], ['checkout', '2.8.1'], ['website', '2.8.0']]);
  const ids = (l) => planList(config, state, l).map((i) => i.app.id);
  assert.deepEqual(ids(moveBefore(list, 'website', 'catalog')), ['website', 'catalog', 'checkout']);
  assert.deepEqual(ids(moveBefore(list, 'catalog', null)), ['checkout', 'website', 'catalog']);
  assert.deepEqual(ids(moveBefore(list, 'catalog', 'website')), ['checkout', 'catalog', 'website']);
  assert.equal(moveBefore(list, 'catalog', null).get('catalog'), '1.14.1');
  assert.equal(moveBefore(list, 'search', 'catalog'), list);
  assert.deepEqual(ids(list), ['catalog', 'checkout', 'website']);
});

test('whatever the board approves can also be done in GitHub: one run per target, or one tag', () => {
  const steps = (list, inOrder) => githubSteps(config, planList(config, state, new Map(list)), inOrder);
  const promote = { repo: 'harbor-shop/infra', workflow: 'promote.yml', branch: 'main' };
  assert.deepEqual(steps([['catalog', '1.14.1'], ['checkout', '2.8.1']], true), [{ ...promote, several: 'catalog@1.14.1, checkout@2.8.1', inOrder: true }]);
  assert.deepEqual(steps([['checkout', '2.8.1']], true), [{ ...promote, several: 'checkout@2.8.1', inOrder: false }]);
  assert.deepEqual(steps([['checkout', '2.8.1'], ['website', '2.8.0']], false), [{ ...promote, several: 'checkout@2.8.1', inOrder: false }, { repo: 'harbor-shop/website', tag: 'v2.8.0' }]);
});
