// The rules while a part of the board is still being read, or could not be read. Nothing starts, and nothing is claimed.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { App, Place, Release, Snapshot, Unread } from '../src/contract.ts';
import { appStatus, checkFresh, checkSeen, earlierVersions, neededRows, planList, releaseAction, releasedSince, sameFacts, wayBack } from '../src/model.ts';
import { board, service } from './fixtures/harbor-shop.ts';

const V = [4, 3, 2, 1].map((n) => String(n).repeat(40)) as [string, string, string, string]; // newest first
const release = (version: string, unread?: Unread): Release => ({ version, label: version.slice(0, 7), commit: version, title: 'Work', by: 'ida', at: null, tested: { test: 'healthy' }, ...(unread ? { migration: null, changes: null, unread } : { migration: false, changes: [] }) });
const place = (version: string, more: Partial<Place> = {}): Place => ({ version, health: 'healthy', at: '2026-12-20T00:00:00Z', ...more });
/** Test runs the newest, production the second oldest, and before that the oldest. */
function shop(more: Partial<Snapshot> = {}, app: App = service('checkout')): Snapshot {
  const deployed = (to: string, from: string | null, id: string) => ({ id, app: 'checkout', env: 'prod', from, to, by: 'ida', at: '2026-12-20T00:00:00Z', mode: 'deploy' as const, status: 'done' as const, url: null });
  return {
    kind: 'live', config: board([app]), readAt: '2026-12-23T10:00:00Z', dryRun: false, can: { targets: ['pin'], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true },
    releases: { checkout: V.map((v) => release(v)) }, apps: { checkout: { test: place(V[0]), prod: place(V[2]) } },
    deployments: [deployed(V[2], V[3], 'b'), deployed(V[3], null, 'a')], blocked: {}, runs: [], gaps: [], ...more,
  };
}
const app = (s: Snapshot) => s.config.apps[0]!;
const status = (s: Snapshot) => appStatus(s.config, app(s), s);
const action = (s: Snapshot, version: string) => releaseAction(s.config, app(s), s, version);
const plan = (s: Snapshot, version = V[0]) => planList(s.config, s, new Map([['checkout', version]]));
const request = (to: string, from = V[2]) => ({ env: 'prod', items: [{ app: 'checkout', from, to }], inOrder: false, block: null });
const UNREAD = { action: null, why: 'unread' };

test('unread: everything known, as a measure for the rest', () => {
  const s = shop();
  assert.deepEqual(status(s), { kind: 'ready', to: V[0], waiting: 2, direct: false });
  assert.deepEqual([action(s, V[0]), action(s, V[3]), plan(s).length, checkSeen(request(V[0]), s)], [{ action: 'deploy' }, { action: 'rollback' }, 1, null]);
  assert.deepEqual([wayBack(s.config, app(s), s), neededRows(s.config, app(s), s)], [V[3], { waiting: 2, back: 3 }]);
});

test('unread: an app whose releases are not read has no verdict at all, not even "never ran"', () => {
  for (const unread of ['loading', 'failed'] as const) {
    const s = shop({ unread: { checkout: unread }, releases: { checkout: [release(V[0], 'loading'), release(V[2], 'loading')] }, deployments: [] });
    for (const version of V) assert.deepEqual(action(s, version), UNREAD, version[0]);
    assert.deepEqual([earlierVersions(s.config, app(s), s), wayBack(s.config, app(s), s), plan(s)], [[], undefined, []]);
    assert.deepEqual(status(s), { kind: 'unread', guess: 'ready', unread });
    for (const version of [V[0], V[3], V[2]]) assert.equal(checkSeen(request(version), s)?.code, 'unread');
  }
});

test('unread: what the first part already proves is not called loading', () => {
  const loading = { unread: { checkout: 'loading' as const }, releases: { checkout: [release(V[0], 'loading')] }, deployments: [] };
  const at = (test: Place | undefined, prod: Place | undefined) => status(shop({ ...loading, apps: { checkout: { ...(test ? { test } : {}), ...(prod ? { prod } : {}) } } }));
  assert.equal(at(place(V[0]), place(V[0])).kind, 'same');
  assert.deepEqual([at(place(V[0]), place(V[0], { health: 'unknown', unread: 'loading' })).kind, at(place(V[0], { health: 'unknown', unread: 'loading' }), place(V[0])).kind], ['unread', 'same'], 'it may have failed on production');
  assert.equal(at(place(V[0]), { version: null, wanted: V[0], health: 'unknown', at: null }).kind, 'failed');
  assert.deepEqual([at(undefined, place(V[0])).kind, at(place(V[0]), undefined).kind], ['unknown', 'unknown'], 'the version cannot be read');
  assert.equal(at(undefined, place(V[0], { health: 'unknown', unread: 'loading' })).kind, 'unread');
  assert.equal(status(shop(loading, service('checkout', { target: undefined, versions: { test: service('x').versions.test! } }))).kind, 'not-shipped');
  // Production alone: an older read can bring a newer version, so "up to date" would be a guess.
  const alone = service('checkout', { gate: 'none', versions: { prod: service('x').versions.prod! } });
  assert.equal(status(shop({ ...loading, apps: { checkout: { prod: place(V[0]) } } }, alone)).kind, 'unread');
});

test('unread: the guess, which only says where the row stands', () => {
  const guess = (more: Partial<Snapshot>, a?: App) => status(shop({ unread: { checkout: 'loading' }, releases: { checkout: [release(V[0], 'loading'), release(V[2], 'loading')] }, deployments: [], ...more }, a)).guess;
  assert.equal(guess({}), 'ready');
  assert.equal(guess({ apps: { checkout: { test: place(V[0], { health: 'unknown', unread: 'loading' }), prod: place(V[2]) } }, releases: { checkout: [{ ...release(V[0], 'loading'), tested: { test: 'unknown' } }, release(V[2], 'loading')] } }), 'ready', 'its result is probably on the next page');
  assert.equal(guess({ blocked: { [`checkout@${V[0]}`]: 'Broken' } }), 'blocked');
  assert.equal(guess({}, service('checkout', { target: null })), 'by-hand');
});

test('unread: a release waits for the changes and migrations of everything that goes out with it', () => {
  for (const [n, unread] of [[0, 'loading'], [1, 'loading'], [1, 'failed']] as const) {
    const releases = { checkout: V.map((v, i) => release(v, i === n ? unread : undefined)) };
    const s = shop({ releases });
    assert.deepEqual([action(s, V[0]), plan(s), checkSeen(request(V[0]), s)?.code], [UNREAD, [], 'unread']);
    assert.deepEqual(status(s), { kind: 'unread', guess: 'ready', to: V[0], waiting: 2, direct: false, unread });
    assert.deepEqual(action(s, V[3]), { action: 'rollback' }, 'and the way back does not');
    assert.equal(checkSeen(request(V[3]), s), null);
  }
  const below = shop({ releases: { checkout: V.map((v, i) => release(v, i > 1 ? 'loading' : undefined)) } });
  assert.deepEqual([action(below, V[0]), status(below).kind], [{ action: 'deploy' }, 'ready'], 'what is older does not matter');
  const sick = shop({ releases: { checkout: V.map((v) => release(v, 'loading')) }, apps: { checkout: { test: place(V[0], { health: 'degraded' }), prod: place(V[2]) } } });
  assert.deepEqual(status(sick), { kind: 'unhealthy', to: V[0], waiting: 2, direct: false, unread: 'loading' }, 'the reason is known already');
});

test('unread: a rollback is sent only when what it takes back was read, or could not be read', () => {
  const back = (unread?: Unread) => checkSeen(request(V[3]), shop({ releases: { checkout: V.map((v, i) => release(v, i === 2 ? unread : undefined)) } }))?.code;
  assert.deepEqual([back('loading'), back('failed'), back()], ['unread', undefined, undefined]);
});

test('unread: the read after the click needs no changes, but all the facts', () => {
  const seen = shop();
  const fresh = (more: Partial<Snapshot>) => checkFresh(request(V[0]), seen, { ...shop(more), config: seen.config });
  assert.deepEqual(fresh({ releases: { checkout: V.map((v) => release(v, 'loading')) } }), { target: 'cluster', env: 'prod', items: [{ app: 'checkout', from: V[2], to: V[0], mode: 'deploy' }] });
  for (const unread of ['loading', 'failed'] as const) assert.equal((fresh({ unread: { checkout: unread } }) as { code: string }).code, 'unread');
});

test('unread: older deployments that arrive with a later part were not made since', () => {
  const [now, before] = shop().deployments;
  const early = { deployments: [now!], unread: { checkout: 'loading' as const } };
  assert.equal(releasedSince(early, { deployments: [now!, before!] }, 'checkout', V[3], 'prod'), false);
  assert.equal(releasedSince({ deployments: [now!] }, { deployments: [now!, before!] }, 'checkout', V[3], 'prod'), true);
});

test('unread: a dialog goes on with a newer snapshot only when that says the same about the app', () => {
  const seen = shop({ releases: { checkout: V.map((v) => release(v, 'loading')) } });
  const next = (more: Partial<Snapshot>): Snapshot => ({ ...shop(), config: seen.config, readAt: '2026-12-23T10:01:00Z', ...more });
  assert.equal(sameFacts(seen, next({}), 'checkout'), true);
  for (const more of [{ config: structuredClone(seen.config) }, { dryRun: true }, { blocked: { [`checkout@${V[3]}`]: 'x' } }, { apps: { checkout: { test: place(V[0]), prod: place(V[1]) } } }, { deployments: [] }, { releases: { checkout: [release(V[0])] } }, { unread: { checkout: 'failed' as const } }]) {
    assert.equal(sameFacts(seen, next(more), 'checkout'), false, Object.keys(more)[0]);
  }
});

test('unread: what could not be read keeps a deploy back, whatever else stands in its way on the screen', () => {
  const releases = { checkout: V.map((v, i) => release(v, i === 0 ? 'failed' : undefined)) };
  const s = shop({ releases, apps: { checkout: { test: place(V[0], { health: 'unknown' }), prod: place(V[2]) } } });
  s.releases.checkout![0]!.tested = { test: 'unknown' };
  assert.deepEqual([action(s, V[0]).why, checkSeen(request(V[0]), s)?.code], ['unconfirmed', 'unread'], 'its result can arrive before the click');
});

test('unread: when nobody can put the versions in order, nothing new goes out, and a rollback does', () => {
  const s = shop({ unordered: { checkout: [V[0]] } });
  assert.deepEqual([action(s, V[0]), plan(s), checkSeen(request(V[0]), s)?.code], [UNREAD, [], 'unread']);
  assert.deepEqual(status(s), { kind: 'unread', guess: 'ready', to: V[0], direct: false, unread: 'failed' }, 'and how many wait is not known either');
  assert.deepEqual([action(s, V[3]), checkSeen(request(V[3]), s)], [{ action: 'rollback' }, null]);
  for (const lost of [V[2], V[3]]) assert.deepEqual(action(shop({ unordered: { checkout: [lost] } }), V[3]), UNREAD, 'one of the two could be newer');
  const seen = shop();
  assert.equal((checkFresh(request(V[0]), seen, { ...s, config: seen.config }) as { code: string }).code, 'unread', 'also after the click');
  const back = shop({ unordered: { checkout: [V[3]] }, apps: { checkout: { test: place(V[3]), prod: place(V[2]) } } });
  assert.equal(status(back).kind, 'unread', 'not up to date: the one on test may be newer');
});

test('unread: a result that GitHub did not give is not a missing one, on test and on production', () => {
  const lost = { health: 'unknown' as const, unread: 'failed' as const };
  const onTest = shop({ apps: { checkout: { test: place(V[0], lost), prod: place(V[2]) } } });
  onTest.releases.checkout![0]!.tested = { test: 'unknown' };
  assert.deepEqual([action(onTest, V[0]), status(onTest).kind, status(onTest).unread], [UNREAD, 'unread', 'failed']);
  assert.deepEqual(action(shop({ apps: { checkout: { test: place(V[0]), prod: place(V[2], lost) } } }), V[0]), UNREAD, 'what runs now belongs to it');
  const onProduction = shop({ apps: { checkout: { test: place(V[2]), prod: place(V[2], lost) } } });
  assert.deepEqual([status(onProduction).kind, status(onProduction).guess], ['unread', 'same'], 'it may have failed');
});

test('unread: a version that never ran does not become one that nobody knows about, because the read after the click lost its result', () => {
  const past = (status: 'failed' | 'unknown') => shop({ deployments: [{ id: 'x', app: 'checkout', env: 'prod', from: V[2]!, to: V[3]!, by: 'Sam', at: '2026-12-20T10:00:00Z', mode: 'deploy', status, url: null, ...(status === 'unknown' ? { unread: 'failed' as const } : {}) }] });
  const [seen, fresh] = [past('failed'), past('unknown')];
  assert.deepEqual([action(seen, V[3]).why, action(fresh, V[3])], ['never-ran', { action: 'rollback', unsure: true }]);
  assert.equal((checkFresh(request(V[3]), seen, { ...fresh, config: seen.config }) as { code: string }).code, 'never-ran');
  assert.ok('items' in checkFresh(request(V[3]), fresh, { ...fresh, config: fresh.config }), 'who was told that nobody knows can go on');
});
