import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advance, appHistory, appStatus, canRollBack, candidates, changesBetween, GATES, headline, planRelease, rollbackItems, runItems, runStatus, TARGET_TYPES, validateConfig } from '../public/app/model.js';
import { config, state } from '../public/app/demo.js';

const app = (id) => config.apps.find((a) => a.id === id);
const version = (id, on = true) => ({ key: `ver:${id}`, app: id, kind: 'version', from: 'old', to: 'new', on });
const broken = (change) => { const c = structuredClone(config); change(c); return validateConfig(c).join('\n'); };
const statuses = (lanes) => Object.fromEntries(runItems(lanes).map((i) => [i.app, i.status]));
const finish = (lanes, failing) => { let run = lanes; while (runStatus(run) === 'running') run = advance(run, failing); return run; };

test('the demo and the examples are valid configurations', () => {
  assert.deepEqual(validateConfig(config), []);
  for (const file of ['ordered-release.json', 'tag-per-app.json']) {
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
  assert.match(broken((c) => { c.apps[1].target = 'nope'; }), /"catalog": target "nope" is not defined/);
  assert.match(broken((c) => { c.apps[1].id = 'checkout'; }), /"checkout" is listed twice/);
  assert.match(broken((c) => { c.apps[1].versions.stage = {}; }), /unknown environment "stage"/);
  assert.match(broken((c) => { delete c.apps[1].step; }), /step must be a whole number/);
  assert.match(broken((c) => { c.apps.find((a) => a.id === 'website').step = 1; }), /step has no effect/);
  assert.match(broken((c) => { c.apps[1].paths = []; }), /"catalog": paths must be a list/);
  assert.deepEqual(validateConfig(null), ['The configuration must be a JSON object.']);
});

test('skipping the test environment has to be said on purpose', () => {
  assert.match(broken((c) => { delete c.apps.find((a) => a.id === 'reports').gate; }), /"reports" goes straight to "prod"/);
});

test('the board: ready, blocked, straight to production, up to date, never shipped', () => {
  const kind = (id) => appStatus(config, app(id), state).kind;
  assert.equal(kind('checkout'), 'ready');
  assert.equal(kind('payments'), 'blocked');
  assert.equal(kind('reports'), 'direct');
  assert.equal(kind('search'), 'same');
  assert.equal(kind('playground'), 'not-shipped');
  assert.equal(appStatus(config, app('payments'), state).canAdd, false);
  assert.equal(appStatus(config, app('checkout'), { apps: {} }).kind, 'unknown');
});

test('a release runs in step order, whatever order it was put together in', () => {
  const [lane] = planRelease(config, [version('storefront'), version('checkout'), version('event-bus'), version('catalog')]);
  assert.deepEqual(lane.steps.map((s) => [s.step, s.items.map((i) => i.app)]), [[1, ['event-bus']], [2, ['checkout', 'catalog']], [3, ['storefront']]]);
});

test('what is switched off stays out of the plan', () => {
  assert.deepEqual(planRelease(config, [version('checkout', false)]), []);
});

test('an app on a tag target gets a lane of its own', () => {
  assert.deepEqual(planRelease(config, [version('website'), version('catalog')]).map((l) => l.type), ['tag', 'release-file']);
});

test('a later step waits for the one before it', () => {
  let run = advance(planRelease(config, [version('catalog'), version('storefront')]));
  assert.deepEqual(statuses(run), { catalog: 'running', storefront: 'waiting' });
  run = advance(run);
  assert.deepEqual(statuses(run), { catalog: 'done', storefront: 'running' });
  assert.equal(runStatus(advance(run)), 'done');
});

test('a failure stops later steps, keeps its neighbours, and leaves other lanes alone', () => {
  const plan = planRelease(config, ['event-bus', 'catalog', 'checkout', 'storefront', 'website'].map((id) => version(id)));
  const run = finish(advance(plan), new Set(['checkout']));
  assert.deepEqual(statuses(run), { 'event-bus': 'done', catalog: 'done', checkout: 'failed', storefront: 'not-started', website: 'done' });
  assert.equal(runStatus(run), 'failed');
});

test('a rollback covers only the versions that shipped', () => {
  const run = finish(advance(planRelease(config, [version('catalog'), version('checkout'), version('storefront'), { ...version('event-bus'), kind: 'config' }])), new Set(['checkout']));
  assert.deepEqual(rollbackItems(runItems(run)).map(({ app: id, from, to }) => [id, from, to]), [['catalog', 'new', 'old']]);
});

test('a changelog holds only the commits that touched the app, without the version it starts from', () => {
  const commits = state.commits['harbor-shop/shop'];
  const shas = (id, from, to) => changesBetween(commits, id, from, to).commits.map((c) => c.sha);
  assert.deepEqual(shas('checkout', 'c08e5f7', '9f31c2e'), ['9f31c2e', 'f3c61d9', 'd15b3c8', 'a41d7f3']);
  assert.deepEqual(shas('search', '71b0d4a', '9f31c2e'), []);
});

test('going back lists what is taken away', () => {
  const change = changesBetween(state.commits['harbor-shop/shop'], 'catalog', '9f31c2e', '71b0d4a');
  assert.equal(change.back, true);
  assert.deepEqual(change.commits.map((c) => c.sha), ['9f31c2e', '2a77e10']);
});

test('a version can be a tag, and an unknown version is not "no changes"', () => {
  const commits = state.commits['harbor-shop/website'];
  assert.deepEqual(changesBetween(commits, 'website', 'v2.7.0', '5d2a914').commits.map((c) => c.sha), ['5d2a914']);
  assert.equal(changesBetween(commits, 'website', 'v1.0.0', '5d2a914'), null);
});

test('the history of an app: newest first, failures included, not-started left out', () => {
  assert.deepEqual(appHistory(state.history, 'search').map((e) => [e.release, e.item.to, e.item.status]), [[42, '71b0d4a', 'done'], [41, 'c08e5f7', 'failed'], [37, '3be19c4', 'done']]);
  const skipped = [{ id: 1, by: 'x', ago: 0, items: [{ app: 'search', kind: 'version', status: 'not-started' }] }];
  assert.deepEqual(appHistory(skipped, 'search'), []);
});

test('the demo tells one story: each app runs what its last release shipped, from the version before it', () => {
  for (const { id } of config.apps) {
    const done = appHistory(state.history, id).filter((e) => e.item.status === 'done');
    if (done.length === 0) continue;
    assert.equal(done[0].item.to, state.apps[id].prod.version, id);
    assert.equal(done[0].ago, state.apps[id].prod.ago, id);
    done.slice(1).forEach((e, i) => assert.equal(done[i].item.from, e.item.to, id));
  }
});

test('only healthy, newer versions and open configuration can be picked', () => {
  assert.deepEqual(candidates(config, state).map((i) => i.key), ['cfg:214', 'cfg:221', 'ver:catalog', 'ver:checkout', 'ver:reports', 'ver:storefront', 'ver:website']);
});

test('the headline is the change most specific to the app, not one that touched them all', () => {
  const { commits } = changesBetween(state.commits['harbor-shop/shop'], 'checkout', 'c08e5f7', '9f31c2e');
  assert.equal(headline(commits).sha, 'd15b3c8');
  assert.equal(headline([]), null);
});

test('a release can be rolled back once, and only while production still runs it', () => {
  const release = state.history.find((r) => r.id === 42);
  assert.equal(canRollBack(release, state, 'prod'), true);
  assert.equal(canRollBack(state.history.find((r) => r.id === 39), state, 'prod'), false);
  const undone = structuredClone(state);
  for (const i of release.items) undone.apps[i.app].prod.version = i.from;
  assert.equal(canRollBack(release, undone, 'prod'), false);
});
