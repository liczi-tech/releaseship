import test from 'node:test';
import assert from 'node:assert/strict';
import type { App, Snapshot } from '../src/contract.ts';
import { config, state, type DemoState } from '../src/demo/data.ts';
import { appStatus, earlierVersions, finishDeployment, planList, releaseAction, type Facts } from '../src/model.ts';

// Checkout: 2.8.1 on test, 2.6.0 on production, and 2.4.0 was there before it.
const app = (id: string): App => config.apps.find((a) => a.id === id)!;
const facts = (change: (s: Facts) => void): Facts => { const s: Facts = structuredClone(state); change(s); return s; };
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
