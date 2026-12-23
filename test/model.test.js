import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advance, appStatus, GATES, planRelease, rollbackItems, runItems, runStatus, TARGET_TYPES, validateConfig } from '../public/app/model.js';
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
