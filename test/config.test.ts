import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { App, BoardConfig, Target, VersionFile } from '../src/contract.ts';
import { config } from '../src/demo/data.ts';
import { validateConfig, validateFoundConfig } from '../src/model.ts';

type Pin = Extract<Target, { type: 'pin' }>;
type Tag = Extract<Target, { type: 'tag' }>;
/** The errors of the demo configuration after a change, or none. */
const errors = (change: (c: BoardConfig, checkout: App, cluster: Pin) => void) => {
  const c = structuredClone(config);
  change(c, c.apps.find((a) => a.id === 'checkout')!, c.targets.cluster as Pin);
  return validateConfig(c);
};

test('the schema and the contract name the same fields, and the same ones are required', () => {
  const schema = JSON.parse(readFileSync(new URL('../schema/releaseship.schema.json', import.meta.url), 'utf8'));
  /** The compiler checks this list against the contract: every field, and whether it is required. */
  const fields = <T>(list: { [K in keyof T]-?: undefined extends T[K] ? 'optional' : 'required' }) => Object.entries(list);
  const same = (name: string, list: [string, unknown][], part: { properties: object; required: string[] }) => {
    assert.deepEqual(list.map(([f]) => f).sort(), Object.keys(part.properties).filter((f) => f !== '$schema').sort(), name);
    assert.deepEqual(list.filter(([, need]) => need === 'required').map(([f]) => f).sort(), [...part.required].sort(), `${name}, required`);
  };
  const [pin, tag] = ['pin', 'tag'].map((type) => schema.$defs.target.oneOf.find((t: any) => t.properties.type.const === type));
  same('board', fields<BoardConfig>({ version: 'required', title: 'required', environments: 'required', targets: 'required', apps: 'required' }), schema);
  same('pin', fields<Pin>({ type: 'required', repo: 'required', workflow: 'required', branch: 'optional', blocked: 'optional' }), pin);
  same('tag', fields<Tag>({ type: 'required', repo: 'required', prefix: 'required' }), tag);
  same('version file', fields<VersionFile>({ repo: 'required', file: 'required', image: 'required', branch: 'optional' }), schema.$defs.source);
  same('app', fields<App>({ id: 'required', name: 'required', group: 'optional', repo: 'required', paths: 'optional', migrations: 'optional', target: 'optional', gate: 'optional', versions: 'required' }), schema.$defs.app);
  assert.deepEqual(schema.$defs.app.properties.target.type, ['string', 'null']);
  assert.equal(schema.properties.targets.minProperties, undefined);
});

test('an app with "target": null is valid, and a board where no app needs a target too', () => {
  assert.deepEqual(errors((_, checkout) => { checkout.target = null; }), []);
  assert.deepEqual(errors((c) => { c.targets = {}; for (const a of c.apps) a.target = null; }), []);
  assert.match(errors((c) => { Object.assign(c, { targets: undefined }); }).join(), /targets is missing/);
});

test('a forgotten target stays an error, and the message names both ways out', () => {
  const found = errors((_, checkout) => { delete checkout.target; });
  assert.equal(found.length, 1);
  assert.match(found[0]!, /^app "checkout" .*name a key of targets.*"target": null/);
});

test('branches: optional, and the same for a target and the production file it writes', () => {
  const infra = (app: App) => app.versions.prod!;
  assert.deepEqual(errors((_, checkout) => { infra(checkout).branch = 'main'; }), []);
  assert.deepEqual(errors((c, _, cluster) => { cluster.branch = 'release'; for (const a of c.apps) if (a.target === 'cluster') infra(a).branch = 'release'; }), []);
  assert.deepEqual(errors((_, checkout) => { checkout.versions.test!.branch = 'test'; }), []); // the target does not write it
  assert.deepEqual(errors((_, checkout) => { Object.assign(infra(checkout), { repo: 'harbor-shop/other', branch: 'release' }); }), []);
  const wrong = ['app "checkout": target "cluster" writes to branch "main" of harbor-shop/infra, but the file for "prod" is read from "release".'];
  assert.deepEqual(errors((_, checkout) => { infra(checkout).branch = 'release'; }), wrong);
  assert.deepEqual(errors((_, checkout) => { Object.assign(infra(checkout), { repo: 'Harbor-Shop/Infra', branch: 'release' }); }), wrong); // the same one to GitHub
  assert.deepEqual(errors((_, __, cluster) => { cluster.branch = ''; })[0], 'target "cluster": branch must be a name.');
  assert.deepEqual(errors((_, checkout) => { checkout.versions.test!.branch = ' '; }), ['app "checkout": branch for "test" must be a name.']);
});

test('the file with blocked versions and the folders with migrations are optional, but not empty', () => {
  assert.deepEqual(errors((_, checkout, cluster) => { cluster.blocked = 'releases/blocked.yaml'; checkout.migrations = ['services/checkout/migrations']; }), []);
  assert.deepEqual(errors((_, __, cluster) => { cluster.blocked = ''; }), ['target "cluster": blocked must be the path of a file.']);
  for (const wrong of [[], [''], 'migrations']) {
    assert.deepEqual(errors((_, checkout) => { Object.assign(checkout, { migrations: wrong }); }), ['app "checkout": migrations must be a list of folders.']);
  }
});

test('an id that would change the meaning of the list for the workflow is refused', () => {
  const named = (id: string, target: string | null) => errors((_, checkout) => { Object.assign(checkout, { id, target }); });
  for (const id of ['cat@log, x', '-x', '.x', 'a b', 'a\n', 'é']) {
    assert.equal(named(id, 'cluster').length, 1, id);
    assert.match(named(id, 'cluster')[0]!, /letters, digits/, id);
    assert.deepEqual(named(id, null), [], id); // no workflow reads it
  }
  for (const id of ['check-out', 'A.b_c-1', '7']) assert.deepEqual(named(id, 'cluster'), [], id);
});

test('every version file needs a repository, a file and an image', () => {
  const change = (from: unknown) => errors((_, checkout) => { Object.assign(checkout.versions, { prod: from }); });
  const file = { repo: 'harbor-shop/infra', file: 'k8s/prod/checkout/kustomization.yaml', image: 'checkout' };
  assert.deepEqual(change(file), []);
  for (const wrong of [null, {}, { ...file, repo: 'infra' }, { ...file, file: '' }, { ...file, image: undefined }]) {
    assert.deepEqual(change(wrong), ['app "checkout": the version file for "prod" needs repo (owner/name), file and image.']);
  }
});

test('a target is one that the configuration defines, not something every object has', () => {
  assert.deepEqual(errors((_, checkout) => { checkout.target = 'constructor'; }), ['app "checkout": target "constructor" is not defined.']);
});

test('attack: a configuration that leaves its repository is refused, by the board and by the schema', () => {
  const schema = JSON.parse(readFileSync(new URL('../schema/releaseship.schema.json', import.meta.url), 'utf8'));
  const [pin, tag] = ['pin', 'tag'].map((type) => schema.$defs.target.oneOf.find((t: any) => t.properties.type.const === type).properties);
  const { app, source } = schema.$defs;
  const check = (places: { pattern: string }[], change: (value: string) => string[], wrong: string[], right: string[]) => {
    for (const [values, valid] of [[wrong, false], [right, true]] as const) for (const value of values) {
      assert.equal(change(value).length === 0, valid, JSON.stringify(value));
      for (const { pattern } of places) assert.equal(new RegExp(pattern, 'u').test(value), valid, `schema: ${JSON.stringify(value)}`);
    }
  };
  const repos = [['../..', 'a/..', '../b', './b', 'a/.', '%2e%2e/b', 'a/%2e%2e', '__proto__/b', '-a/b', 'a/b/c', 'a/b?c', 'a/b#c', 'a/b\n'], ['a/b', 'harbor-shop/.github', 'a/..b', 'a/b.c_d-e']] as const;
  check([pin.repo, tag.repo, app.properties.repo, source.properties.repo], (repo) => errors((_, checkout) => { checkout.repo = repo; }), [...repos[0]], [...repos[1]]);
  check([], (repo) => errors((_, checkout) => { checkout.versions.test!.repo = repo; }), [...repos[0]], [...repos[1]]);
  check([], (repo) => errors((_, __, cluster) => { cluster.repo = repo; }), [...repos[0]], [...repos[1]]);
  check([pin.workflow], (workflow) => errors((_, __, cluster) => { cluster.workflow = workflow; }),
    ['../../../../../other/repo/actions/workflows/x.yml', '.github/workflows/x.yml', '..', '.', '%2e%2e', '%2e%2e%2fx.yml', 'x', 'x.yml?a', 'x.yml\n', 'x y.yml', '.yml/..'], ['promote.yml', 'Promote_2-a.b.yaml']);
  check([pin.branch, source.properties.branch], (branch) => errors((_, __, cluster) => { cluster.branch = branch; }).filter((e) => !e.includes('writes to branch')),
    ['a..b', '..', 'main:secret', 'a b', 'a\tb', 'a\nb', 'a\u0000b', 'a\u007fb', ''], ['main', 'release/2.x', 'trial']);
  check([], (branch) => errors((_, checkout) => { checkout.versions.test!.branch = branch; }), ['a..b', 'main:secret', 'a b'], ['release/2.x']);
});

test('attack: a link to a hostile board, whose file names workflows and repositories of somebody else', () => {
  const found = (change: (c: BoardConfig, checkout: App, cluster: Pin) => void, repo = 'harbor-shop/infra') => {
    const c = structuredClone(config);
    // The demo also releases by tag from other repositories, which a found file may not.
    c.targets = { cluster: c.targets.cluster! };
    for (const a of c.apps) if (a.target !== 'cluster') a.target = null;
    change(c, c.apps.find((a) => a.id === 'checkout')!, c.targets.cluster as Pin);
    return validateFoundConfig(c, repo);
  };
  assert.deepEqual(found(() => {}), []);
  assert.deepEqual(found(() => {}, 'Harbor-Shop/Infra'), [], 'the same one to GitHub');
  assert.ok(found(() => {}, 'evil/shop').includes('target "cluster": repo must be evil/shop, the repository of this file.'));
  assert.ok(found(() => {}, 'evil/shop').some((e) => /^The repository harbor-shop\/\S+ does not belong to evil/.test(e)));
  assert.deepEqual(found((_, __, cluster) => { cluster.repo = 'harbor-shop/other'; }), ['target "cluster": repo must be harbor-shop/infra, the repository of this file.'], 'also of the same owner');
  assert.deepEqual(found((c) => { c.targets.unused = { type: 'tag', repo: 'evil/shop', prefix: 'v' }; }), ['target "unused": repo must be harbor-shop/infra, the repository of this file.']);
  assert.deepEqual(found((_, checkout) => { checkout.repo = 'evil/shop'; }), ['The repository evil/shop does not belong to harbor-shop, the owner of this file.']);
  assert.deepEqual(found((_, checkout) => { checkout.versions.test!.repo = 'harbor-shop.evil/infra'; }), ['The repository harbor-shop.evil/infra does not belong to harbor-shop, the owner of this file.']);
  assert.deepEqual(found((c) => { c.apps = Array.from({ length: 51 }, (_, i) => ({ ...c.apps[0]!, id: `a${i}` })); }), ['apps has 51 entries. At most 50 are allowed.']);
  assert.deepEqual(found((c) => { c.apps = Array.from({ length: 50 }, (_, i) => ({ ...c.apps[0]!, id: `a${i}` })); }), []);
  assert.deepEqual(found((c) => { while (c.environments.length < 6) c.environments.unshift({ id: `e${c.environments.length}`, name: 'E' }); }), ['environments has 6 entries. At most 5 are allowed.']);
});

test('a found file cannot break the page: names are text, and anything else is an error', () => {
  const c = structuredClone(config) as any;
  c.apps[0].name = { toString: 'x' };
  c.environments[0].name = ['Test'];
  assert.deepEqual(validateFoundConfig(c, 'harbor-shop/infra').filter((e) => e.includes('name.')), ['environments[0] has no name.', 'apps[0] has no name.']);
  for (const wrong of [null, 7, 'text', [], {}, { apps: 7, targets: [], environments: 'x' }, { apps: [null], targets: { a: null }, environments: [null] }, { version: 1, title: 'x', apps: [{ versions: { a: null } }], targets: {}, environments: {} }]) {
    assert.ok(validateFoundConfig(wrong, 'a/b').length > 0, JSON.stringify(wrong));
  }
});
