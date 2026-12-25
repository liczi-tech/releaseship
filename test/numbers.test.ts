// A version gets its number from the release workflow of its app: docs/tasks/22-released-versions.md, and part 1 of 10-shared-versions.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { App, BoardConfig, Release } from '../src/contract.ts';
import { appStatus, githubSteps, headline, needsRelease, planList, releaseAction, releaseFirst, toRelease, validateConfig, validateFoundConfig, type Facts } from '../src/model.ts';

// ---- a shop with one app, or the same code in two places
const ENVS = ['dev', 'test', 'stage', 'prod'];
const NAMES = ['Dev', 'Test', 'Stage', 'Production'];
const service = (id: string, more: Partial<App> = {}): App => ({
  id, name: id[0]!.toUpperCase() + id.slice(1), repo: 'harbor-shop/shop', paths: ['shop'], tagPrefix: `${id}-v`, target: 'cluster',
  versions: Object.fromEntries(ENVS.map((env) => [env, { repo: 'harbor-shop/infra', file: `k8s/${env}/${id}/kustomization.yaml`, image: 'ghcr.io/harbor-shop/shop' }])), ...more,
});
const board = (apps: App[], more: object = {}): BoardConfig => ({
  version: 1, title: 'Harbor Shop', environments: ENVS.map((id, i) => ({ id, name: NAMES[i]! })), apps,
  targets: { cluster: { type: 'pin', repo: 'harbor-shop/infra', workflow: 'promote.yml', environments: ['test', 'stage', 'prod'] } }, release: { workflow: 'release.yml', before: 'stage' }, ...more,
});
const [D, C, B, A] = ['d', 'c', 'b', 'a'].map((x) => x.repeat(40)) as [string, string, string, string];
type Known = Pick<Release, 'version' | 'label' | 'numbers' | 'tested'>;
const release = (version: string, numbers: string[] | null): Known => ({ version, label: numbers?.[0] ? `v${numbers[0]}` : version.slice(0, 7), numbers, tested: { dev: 'healthy', test: 'healthy', stage: 'healthy' } });
/** Newest first. D waits on Test, Stage has C, Production has B. */
function facts(apps: App[], releases = [release(D, []), release(C, ['1.4.2']), release(B, ['1.4.1']), release(A, [])]) {
  const each = <T>(value: () => T) => Object.fromEntries(apps.map((a) => [a.id, value()]));
  const at = (version: string) => ({ version, health: 'healthy' as const });
  return {
    releases: each(() => structuredClone(releases)), apps: each(() => ({ dev: at(D), test: at(D), stage: at(C), prod: at(B) })), blocked: {},
    deployments: apps.flatMap(({ id: app }) => [{ app, env: 'stage', from: B, to: C, status: 'done' as const }, { app, env: 'prod', from: A, to: B, status: 'done' as const }, { app, env: 'prod', from: null, to: A, status: 'done' as const }]),
  } satisfies Facts;
}
const [shop, one] = [service('shop'), board([service('shop')])];

test('which environment takes only versions with a number', () => {
  const asks = (config: BoardConfig, app = shop) => ENVS.map((env) => needsRelease(config, app, env));
  assert.deepEqual(asks(one), [false, false, true, true]);
  assert.deepEqual(asks(board([shop], { release: undefined })), [false, false, false, false]);
  assert.deepEqual(asks(one, { ...shop, target: null }), [false, false, false, false]);
  assert.deepEqual(asks(one, { ...shop, release: null }), [false, false, false, false], 'an app without a release of its own');
});

test('the file says the way: where the release stands, or that there is none', () => {
  const way = (release: BoardConfig['release'], app = shop) => {
    const config = board([app], { release });
    assert.deepEqual(validateConfig(config), []);
    return ENVS.map((env) => releaseFirst(config, app, facts([app]), D, env));
  };
  assert.deepEqual(way({ workflow: 'release.yml', before: 'test' }), [false, true, true, true]);
  assert.deepEqual(way({ workflow: 'release.yml', before: 'stage' }), [false, false, true, true]);
  assert.deepEqual(way({ workflow: 'release.yml', before: 'prod' }), [false, false, false, true]);
  assert.deepEqual(way(undefined), [false, false, false, false], 'the commit goes to Production');
  assert.deepEqual(way({ workflow: 'release.yml', before: 'stage' }, { ...shop, release: null }), [false, false, false, false], 'of this app');
});

test('the release comes first for a version without a number, and only where one is needed', () => {
  const s = facts([shop]);
  const first = (version: string, env: string) => releaseFirst(one, shop, s, version, env);
  assert.deepEqual([first(D, 'test'), first(D, 'stage'), first(D, 'prod'), first(C, 'prod')], [false, true, true, false]);
  s.releases.shop![0]!.numbers = null;
  assert.equal(first(D, 'stage'), false, 'not known is not "none"');
});

test('what the tile releases: the version on the environment before, when it may go on', () => {
  const s = facts([shop]);
  const tile = (config = one, app = shop) => toRelease(config, app, s);
  assert.deepEqual(tile(), { env: 'stage', version: D, may: true });
  s.apps.shop!.test = { version: D, health: 'degraded' as 'healthy' };
  assert.deepEqual(tile(), { env: 'stage', version: D, may: false }, 'not healthy');
  s.apps.shop!.test = { version: D, health: 'healthy' };
  (s.blocked as Record<string, string>)[`shop@${D}`] = 'Broken';
  assert.equal(tile()!.may, false, 'blocked');
  s.blocked = {};
  s.releases.shop![0]!.numbers = ['1.5.0'];
  assert.deepEqual(tile(), { env: 'stage', version: D, may: false }, 'it has one');
  s.releases.shop![0]!.numbers = [];
  s.apps.shop!.stage = { version: D, health: 'healthy' };
  assert.equal(tile()!.may, true, 'it was on Stage before the project had releases');
  assert.equal(tile(board([shop], { release: undefined })), null);
});

test('an app without the environment before: the tile stands before its first one', () => {
  const direct = service('shop', { gate: 'none', versions: { prod: shop.versions.prod! } });
  assert.deepEqual(toRelease(board([direct]), direct, facts([direct])), { env: 'prod', version: D, may: true });
});

const places = () => { const same = { tagPrefix: 'shop-v' }; return board([service('north', same), service('south', same)]); };

// ---- the rules
test('numbers that could not be read are not "none": only a rollback can start', () => {
  const s = facts([shop]);
  for (const r of s.releases.shop!) r.numbers = null;
  const act = (version: string, env: string) => releaseAction(one, shop, s, version, env);
  assert.deepEqual(act(D, 'stage'), { action: null, why: 'unread' });
  assert.deepEqual(act(A, 'prod'), { action: 'rollback' });
  assert.equal(appStatus(one, shop, s, 'stage').kind, 'unread');
  assert.deepEqual(planList(one, s as any, new Map([['shop', D]]), 'stage'), []);
  s.apps.shop!.test = { version: C, health: 'healthy' };
  s.apps.shop!.dev = { version: D, health: 'healthy' };
  assert.deepEqual(act(D, 'test'), { action: 'deploy' }, 'no number is needed there');
});

test('a version from before goes back without a number', () => {
  const s = facts([shop]);
  assert.deepEqual(releaseAction(one, shop, s, A, 'prod'), { action: 'rollback' });
  assert.deepEqual(planList(one, s as any, new Map([['shop', A]]), 'prod'), [], 'it is never in the list');
});

test('by hand in GitHub: the release first, once for the same code, and then the deployment', () => {
  const steps = (config: BoardConfig, list: [string, string, boolean][]) => githubSteps(config, list.map(([id, to, release]) => ({ app: config.apps.find((a) => a.id === id)!, to, release })), false, 'stage');
  const deploy = { repo: 'harbor-shop/infra', workflow: 'promote.yml', branch: 'main', environment: 'stage', inOrder: false };
  assert.deepEqual(steps(one, [['shop', D, true]]), [{ repo: 'harbor-shop/shop', release: 'release.yml', app: 'shop', sha: D }, { ...deploy, several: `shop@${D}` }]);
  assert.deepEqual(steps(one, [['shop', D, false]]), [{ ...deploy, several: `shop@${D}` }]);
  assert.deepEqual(steps(places(), [['north', D, true], ['south', D, true]]).map((s) => ('release' in s ? s.app : s.repo)), ['north', 'harbor-shop/infra']);
});

test('the headline of an app with numbers is its newest feature', () => {
  assert.equal(headline([release(D, []), release(C, ['1.5.0']), release(B, ['1.4.0'])])!.version, C);
});

// ---- the file
test('the file: the release', () => {
  const mistakes = (release: unknown) => validateConfig(board([service('shop')], { release })).join('\n');
  assert.equal(mistakes({ workflow: 'release.yml', before: 'stage' }), '');
  assert.equal(mistakes({ workflow: 'release.yml', before: 'prod' }), '');
  for (const before of ['dev', 'nowhere', '', 7, null, undefined]) assert.match(mistakes({ workflow: 'release.yml', before }), /release: before must be an environment that the board releases to/, String(before));
  for (const workflow of ['', 'release', '../release.yml', 'a/b.yml', 7, undefined]) assert.match(mistakes({ workflow, before: 'stage' }), /release: workflow must be the name of a file/, String(workflow));
  for (const release of [null, 'release.yml', []]) assert.match(mistakes(release), /release must/, String(release));
  const app = (release: unknown) => validateConfig(board([{ ...service('shop'), release } as App])).join('\n');
  assert.equal(app(null), '');
  assert.match(app('other.yml'), /app "shop": release can only be null/);
});

test('the file: what stands before the number', () => {
  const mistakes = (tagPrefix: unknown) => validateConfig(board([{ ...service('shop'), tagPrefix } as App])).join('\n');
  for (const good of ['v', 'shop-v', 'apps/shop/v', 'release_', undefined, 'x'.repeat(60)]) assert.equal(mistakes(good), '', good);
  for (const bad of ['', ' v', 'a b', '-v', '/v', '.v', 'a..v', 'a//v', 'a/.v', 'a.lock/v', 'v~', 'x'.repeat(61), 7, null, 'v1']) assert.match(mistakes(bad), /app "shop": tagPrefix must/, String(bad));
});

test('the file: two apps with the same tags must be the same code', () => {
  const mistakes = (change: (south: App) => void, more = {}) => { const config = board(places().apps, more); change(config.apps[1]!); return validateConfig(config).join('\n'); };
  assert.equal(mistakes(() => {}), '');
  assert.equal(mistakes((south) => { delete south.versions.dev; delete south.versions.test; south.gate = 'none'; }), '', 'only the environments that both have count');
  assert.match(mistakes((south) => { south.paths = ['other']; }), /app "south" and app "north" have the same tags in harbor-shop\/shop, but not the same paths/);
  assert.match(mistakes((south) => { south.versions.prod!.image = 'other'; }), /but not the same image for "prod"/);
  assert.equal(mistakes((south) => { south.paths = ['other']; south.tagPrefix = 'south-v'; }), '');
  assert.equal(mistakes((south) => { south.paths = ['other']; }, { release: undefined }), '', 'without numbers there are no tags');
  assert.match(mistakes((south) => { south.repo = 'Harbor-Shop/Shop'; south.paths = ['other']; }), /not the same paths/);
});

test('the live page refuses a file with a release until it can start one', () => {
  assert.match(validateFoundConfig(board([service('shop')]), 'harbor-shop/infra').join('\n'), /release: this page cannot start one yet\. Leave it out\./);
});
