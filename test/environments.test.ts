import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Refused, type App, type BoardConfig, type EnvId, type ReleaseRequest, type Run, type RunItem, type Snapshot, type Target } from '../src/contract.ts';
import * as shop from '../src/demo/data.ts';
import { createDemoSource, finishDeployment } from '../src/demo/source.ts';
import { appStatus, checkFresh, checkRequest, checkSeen, earlierVersions, fateOf, gateEnv, githubSteps, neededRows, planList, releaseAction, releaseEnvs, unreadTo, validateConfig, validateFoundConfig, wayBack, type Facts, type LostStart } from '../src/model.ts';
import * as two from './fixtures/two-environments.ts';

const ENVS = ['dev', 'test', 'stage', 'prod'] as const;
const NAMES = { dev: 'Dev', test: 'Test', stage: 'Stage', prod: 'Production' };
type Pin = Extract<Target, { type: 'pin' }>;
const each = <A, B>(of: Record<string, A>, change: (a: A, key: string) => B) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, change(v, k)]));

/** The board with two environments as neighbours in one with four. Whatever the other two say is noise, and most of it is bad news. */
function among(place: 0 | 1 | 2, state: Facts): { config: BoardConfig; state: Facts; env: EnvId } {
  const [gate, env] = [ENVS[place]!, ENVS[place + 1]!];
  const moved = (id: EnvId) => (id === 'test' ? gate : env);
  const others = ENVS.filter((e) => e !== gate && e !== env);
  const config = structuredClone(two.config);
  config.environments = ENVS.map((id) => ({ id, name: NAMES[id] }));
  Object.assign(config.targets.cluster!, { environments: ['stage', 'prod', 'test'] }); // the order in the file means nothing
  for (const app of config.apps) {
    const both = Object.keys(app.versions).length === 2;
    app.versions = { ...Object.fromEntries(Object.entries(app.versions).map(([id, file]) => [moved(id), file])), ...(both ? Object.fromEntries(others.map((id) => [id, app.versions.prod!])) : {}) };
  }
  const noise = (id: string) => ['failed', 'unknown', 'done', 'running'].flatMap((status, i) => state.releases[id]!.map((r, n) => ({ app: id, env: others[(i + n) % 2]!, from: state.releases[id]![0]!.version, to: r.version, status: status as 'done' })));
  return {
    config, env,
    state: {
      ...state,
      releases: each(state.releases, (all) => all.map(({ tested, ...r }) => ({ ...r, tested: { ...Object.fromEntries(others.map((id) => [id, 'failed' as const])), ...(tested ? { [gate]: tested.test! } : {}) } }))),
      apps: each(state.apps, (places, id) => ({
        ...Object.fromEntries(others.map((other, i) => [other, { version: (state.releases[id]!.at(-1 - i) ?? state.releases[id]![0]!).version, health: 'degraded' as const, wanted: state.releases[id]![0]!.version, unread: 'failed' as const }])),
        ...Object.fromEntries(Object.entries(places).map(([e, p]) => [moved(e), p])),
      })),
      deployments: [...Object.keys(state.releases).flatMap(noise), ...state.deployments.map((d) => ({ ...d, env }))],
    },
  };
}

/** The fixture, with its versions, results, blocks and gaps thrown about. */
function shuffled(seed: number): Facts {
  let n = seed;
  const below = (max: number) => { n = (n * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((n / 2_147_483_648) * max); };
  const one = <T>(...of: T[]): T => of[below(of.length)]!;
  const s: Facts = structuredClone(two.state);
  for (const [id, releases] of Object.entries(s.releases)) {
    const some = () => one(...releases.map((r) => r.version));
    for (const [env, place] of Object.entries(s.apps[id]!)) {
      if (one(0, 1)) Object.assign(place, { version: one(some(), some(), some(), null, 'nobody knows it'), health: one('healthy', 'healthy', 'degraded', 'syncing', 'unknown') });
      if (one(0, 0, 0, 1)) place.wanted = some();
      if (one(0, 0, 1)) place.confirmedAt = '2026-12-24T08:00:00Z';
      if (one(0, 0, 0, 0, 1)) place.unread = one('loading', 'failed');
      if (one(0, 0, 0, 0, 0, 0, 0, 1)) delete s.apps[id]![env];
    }
    for (const r of releases) {
      if (one(0, 1)) r.tested = { test: one('healthy', 'healthy', 'failed', 'unknown') };
      if (one(0, 0, 0, 0, 0, 1)) r.unread = one('loading', 'failed');
      if (one(0, 0, 0, 0, 1)) s.blocked[`${id}@${r.version}`] = 'Refunds fail';
    }
    for (let i = below(4); i > 0; i -= 1) s.deployments.unshift({ app: id, env: 'prod', from: some(), to: some(), status: one('done', 'failed', 'unknown', 'running') });
    if (one(0, 0, 0, 0, 0, 1)) (s.unread ??= {})[id] = one('loading', 'failed');
    if (one(0, 0, 0, 0, 0, 1)) (s.unordered ??= {})[id] = [some()];
    if (one(0, 0, 0, 1)) (s.gaps ??= []).push({ app: id, what: 'newest' });
  }
  if (one(0, 0, 1)) s.can = { targets: one(['pin'], ['tag'], []) };
  return s;
}

test('two environments as neighbours among four: every rule answers as on the board that has only these two', () => {
  const said = new Set<string>();
  for (let seed = 0; seed < 400; seed += 1) {
    const state = seed ? shuffled(seed) : two.state;
    for (const place of [0, 1, 2] as const) {
      const four = among(place, state);
      const list = new Map(Object.entries(state.releases).map(([id, all]) => [id, all[seed % all.length]!.version]));
      const same = (app: App) => place === 2 || (app.target === 'cluster' && Object.keys(app.versions).length === 2);
      for (const [i, app] of two.config.apps.entries()) {
        const there = four.config.apps[i]!;
        if (!same(app)) continue;
        const all = <A extends unknown[], B>(rule: (config: BoardConfig, app: App, state: Facts, ...rest: A) => B, ...rest: A): [B, B] => [rule(two.config, app, state, ...rest), rule(four.config, there, four.state, ...[...rest, ...(four.env === 'prod' && seed % 2 ? [] : [four.env])] as unknown as A)];
        const at = `seed ${seed}, ${app.id} on ${four.env}`;
        for (const version of [...state.releases[app.id]!.map((r) => r.version), '9.9.9']) {
          const [old, now] = all(releaseAction, version);
          assert.deepEqual(now, old, `${at}, ${version}`);
          said.add(old.action ?? old.why!);
          const [before, after] = all(unreadTo, version);
          assert.equal(after, before, at);
        }
        for (const [old, now] of [all(appStatus), all(earlierVersions), all(wayBack), all(neededRows)]) assert.deepEqual(now, old, at);
        said.add(`is ${appStatus(two.config, app, state).kind}`);
      }
      const plan = (config: BoardConfig, s: Facts, env?: EnvId) => planList(config, s, list, env).filter(({ app }) => same(two.config.apps.find((a) => a.id === app.id)!)).map(({ app, from, to, releases }) => [app.id, from, to, releases.map((r) => r.version)]);
      assert.deepEqual(plan(four.config, four.state, four.env), plan(two.config, state), `seed ${seed}, the list for ${four.env}`);
    }
  }
  // The histories have to reach every answer, or this proves little.
  assert.deepEqual([...said].sort(), ['blocked', 'by-hand', 'current', 'deploy', 'is by-hand', 'is blocked', 'is drift', 'is failed', 'is newest-unknown', 'is not-shipped', 'is ready', 'is same', 'is unconfirmed', 'is unhealthy', 'is unknown', 'is unread', 'never-ran', 'not-tested', 'redeploy', 'rollback', 'unconfirmed', 'unhealthy', 'unknown', 'unread'].sort());
});

test('before the last environment: the first one of an app is the pipeline\'s, and a target that does not name one does not go there', () => {
  const { config, state } = among(1, two.state);
  const at = (id: string, env: EnvId, c = config) => { const app = c.apps.find((a) => a.id === id)!; return [appStatus(c, app, state, env).kind, releaseAction(c, app, state, state.releases[id]![0]!.version, env).why]; };
  assert.deepEqual(at('checkout', 'dev'), ['pipeline', 'pipeline'], 'nobody releases to the first environment of the board');
  assert.deepEqual(at('playground', 'test'), ['pipeline', 'pipeline'], 'it has no other one');
  assert.deepEqual(at('playground', 'stage')[0], 'not-shipped');
  assert.deepEqual(at('website', 'stage')[0], 'by-hand', 'a tag releases to production');
  const silent = structuredClone(config);
  delete (silent.targets.cluster as Pin).environments;
  assert.deepEqual(at('checkout', 'stage', silent), ['by-hand', 'by-hand'], 'more environments on the board do not decide');
  const later = structuredClone(config);
  delete later.apps.find((a) => a.id === 'checkout')!.versions.dev;
  assert.deepEqual(at('checkout', 'test', later)[0], 'pipeline', 'the first of this app, not of the board');
  assert.equal(gateEnv(later, later.apps.find((a) => a.id === 'checkout')!, 'stage'), 'test');
});

test('what can be chosen: what a target names, and always the last one', () => {
  const ids = (change: (c: BoardConfig) => void) => { const { config } = among(0, two.state); change(config); return releaseEnvs(config).map((e) => e.id); };
  assert.deepEqual(ids(() => {}), ['test', 'stage', 'prod']);
  assert.deepEqual(ids((c) => { delete (c.targets.cluster as Pin).environments; }), ['prod']);
  assert.deepEqual(ids((c) => { c.targets = {}; }), ['prod']);
  assert.deepEqual(releaseEnvs(two.config).map((e) => e.id), ['prod']);
});

// ---- the file
const four = among(2, two.state).config;
const mistakes = (environments: unknown, change: (c: BoardConfig) => void = () => {}) => { const c = structuredClone(four); Object.assign(c.targets.cluster!, { environments }); change(c); return validateConfig(c); };

test('the file: at least two of the board, each once, with the last and without the first', () => {
  for (const right of [undefined, ['test', 'prod'], ['prod', 'stage'], ['test', 'stage', 'prod']]) assert.deepEqual(mistakes(right), [], JSON.stringify(right));
  const wrong = ['target "cluster": environments must name at least two of this board, each once: the last one, and not the first, which the pipeline deploys.'];
  for (const [i, list] of [[], ['prod'], ['test', 'stage'], ['dev', 'prod'], ['prod', 'prod'], ['stage', 'stage', 'prod'], ['nope', 'prod'], [null, 'prod'], [{ toString: 1 }, 'prod'], 'prod', null, {}].entries()) assert.deepEqual(mistakes(list), wrong, String(i));
  assert.deepEqual(mistakes(undefined, (c) => { Object.assign(c.targets.website!, { environments: ['test', 'prod'] }); }), ['target "website": only a target of the type pin can name environments.']);
});

test('attack: an environment goes into an input, the name of a run and a status, so its id cannot say more', () => {
  const named = (id: string) => mistakes(['test', id, 'prod'], (c) => { c.environments[2]!.id = id; for (const a of c.apps) if (a.versions.stage) { a.versions[id] = a.versions.stage; delete a.versions.stage; } });
  for (const id of ['stage: prod', 'a b', 'a/b', '-a', 'a,b', 'a\nb', 'é']) assert.match(named(id).join(), /^target "cluster": the workflow reads the ids/, JSON.stringify(id));
  for (const id of ['stage-2', 'A.b_c', '7']) assert.deepEqual(named(id), [], id);
  const schema = JSON.parse(readFileSync(new URL('../schema/releaseship.schema.json', import.meta.url), 'utf8'));
  const field = schema.$defs.target.oneOf.find((t: any) => t.properties.type.const === 'pin').properties.environments;
  for (const [id, right] of [['stage', true], ['a b', false], ['a/b', false], ['-a', false]] as const) assert.equal(new RegExp(field.items.pattern, 'u').test(id), right, id);
  assert.deepEqual([field.minItems, field.uniqueItems], [2, true]);
});

test('the file: the target writes the branch that is read, on each environment that it releases to', () => {
  const read = (env: EnvId, environments?: EnvId[]) => mistakes(environments, (c) => { const { versions } = c.apps.find((a) => a.id === 'checkout')!; versions[env] = { ...versions[env]!, branch: 'release' }; });
  const wrong = (env: string) => [`app "checkout": target "cluster" writes to branch "main" of harbor-shop/infra, but the file for "${env}" is read from "release".`];
  assert.deepEqual(read('stage', ['stage', 'prod']), wrong('stage'));
  assert.deepEqual(read('prod', ['stage', 'prod']), wrong('prod'));
  assert.deepEqual(read('prod'), wrong('prod'));
  assert.deepEqual([read('stage'), read('test', ['stage', 'prod'])], [[], []], 'the target does not write it');
  const onlyStage = mistakes(['stage', 'prod'], (c) => { const app = c.apps.find((a) => a.id === 'checkout')!; delete app.versions.prod; app.versions.stage!.branch = 'release'; });
  assert.deepEqual(onlyStage, wrong('stage'), 'also for an app that never goes to production');
});

test('the live page refuses the field, because its start would release to production', () => {
  const found = (environments?: unknown) => {
    const c = structuredClone(four);
    c.targets = { cluster: { ...c.targets.cluster as Pin } };
    if (environments === undefined) delete (c.targets.cluster as Pin).environments; else Object.assign(c.targets.cluster!, { environments });
    for (const a of c.apps) if (a.target !== 'cluster') a.target = null;
    return validateFoundConfig(c, 'harbor-shop/infra');
  };
  assert.deepEqual(found(), []);
  assert.deepEqual(found(['test', 'stage', 'prod']), ['target "cluster": this page can only release to Production yet. Leave "environments" out.']);
  for (const wrong of [null, [], ['prod'], 'stage']) assert.ok(found(wrong).includes('target "cluster": this page can only release to Production yet. Leave "environments" out.'), JSON.stringify(wrong));
});

// ---- a start
const app = (id: string) => four.apps.find((a) => a.id === id)!;
const board = (change: (s: Snapshot) => void = () => {}): Snapshot => {
  const sha = (version: string) => version.replaceAll('.', '').padStart(40, '0');
  const all = structuredClone(two.state);
  const at = '2026-12-23T10:00:00Z';
  const s: Snapshot = {
    kind: 'live', config: four, readAt: at, dryRun: false, can: { targets: ['pin'], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true },
    releases: each(all.releases, (list) => list.map((r) => ({ version: sha(r.version), label: r.version, commit: sha(r.version), title: r.title, by: r.by, at, migration: false, changes: [] }))),
    // Stage and Production as in the fixture. Test has what Stage has.
    apps: each(all.apps, ({ test: gate, prod }) => ({ ...(gate ? { dev: { version: sha(gate.version!), health: gate.health, at }, test: { version: sha(gate.version!), health: gate.health, at }, stage: { version: sha(gate.version!), health: gate.health, at } } : {}), ...(prod ? { prod: { version: sha(prod.version!), health: prod.health, at } } : {}) })),
    deployments: all.deployments.map(({ ago: _, id, ...d }) => ({ ...d, id: String(id), from: d.from && sha(d.from), to: sha(d.to), at, url: null })),
    blocked: {}, runs: [], gaps: [],
  };
  change(s);
  return s;
};
const V = { old: '260'.padStart(40, '0'), mid: '280'.padStart(40, '0'), new: '281'.padStart(40, '0') };
const ask = (env: EnvId, from: string, to: string): ReleaseRequest => ({ env, items: [{ app: 'checkout', from, to }], inOrder: false, block: null });
/** Checkout has 2.8.0 on Stage and waits there for 2.8.1. */
const behind = (s: Snapshot) => { s.apps.checkout!.stage!.version = V.mid; };
const run = (env: EnvId | null, more: Partial<Run> = {}, item: Partial<RunItem> = {}): Run => ({ id: 'r', env, target: 'cluster', url: null, startedBy: 'elsewhere', at: '', inOrder: false, dryRun: false, status: 'running', refusal: [], items: [{ app: 'checkout', from: null, to: V.new, mode: null, state: 'running', part: 2, url: null, ...item }], ...more });
const fresh = (request: ReleaseRequest, change: (s: Snapshot) => void) => { const s = board(change); const found = checkFresh(request, s, s); return 'code' in found ? [found.code, found.text] : found.items.map((i) => i.mode); };

test('a start is checked against the environment that it names, and says its name', () => {
  assert.deepEqual(fresh(ask('stage', V.mid, V.new), behind), ['deploy']);
  assert.deepEqual(fresh(ask('prod', V.mid, V.new), behind), ['moved', 'Git now asks for Checkout 2.6.0. Look at the board again before you release.'], 'the version of Stage is not the one of Production');
  assert.deepEqual(fresh(ask('prod', V.old, V.new), behind), ['not-tested', 'Checkout 2.8.1 was not on Stage yet. Wait until it is healthy there.']);
  assert.deepEqual(fresh(ask('prod', V.old, V.new), (s) => { s.apps.checkout!.stage!.health = 'degraded'; }), ['unhealthy', 'Checkout 2.8.1 is not healthy on Stage. Fix it there, or pick another version.']);
  assert.deepEqual(fresh(ask('stage', V.mid, V.new), (s) => { behind(s); s.apps.checkout!.test!.health = 'unknown'; }), ['unconfirmed', 'Checkout 2.8.1 has no result on Test yet. Wait for it.']);
  assert.deepEqual(fresh(ask('stage', V.new, V.old), () => {}), ['never-ran', 'Checkout 2.6.0 never ran on Stage, so there is nothing to go back to. Pick a version that did.'], 'that it ran on Production does not count');
  assert.deepEqual(fresh(ask('stage', V.mid, V.new), (s) => { behind(s); s.blocked[`checkout@${V.new}`] = 'Broken'; }), ['blocked', 'Checkout 2.8.1 is blocked. Unblock it first, or pick another version.'], 'a block has no environment');
  const ahead = (x: Snapshot) => { x.apps.checkout!.stage!.version = V.old; x.apps.checkout!.prod!.version = V.new; x.deployments.unshift({ ...x.deployments[0]!, id: 'x', app: 'checkout', to: V.mid }); };
  assert.deepEqual([fresh(ask('stage', V.old, V.mid), ahead), fresh(ask('prod', V.new, V.mid), ahead)], [['deploy'], ['rollback']], 'the same version, forward on Stage and back on Production');
  assert.deepEqual(fresh(ask('dev', V.new, V.new), () => {}), ['not-releasable', 'Checkout 2.8.1 is deployed to Dev by the pipeline.']);
});

test('a start for an environment that the target does not name is refused before anything is asked', () => {
  const text = 'Checkout goes to Stage another way.';
  const silent = structuredClone(four);
  delete (silent.targets.cluster as Pin).environments;
  assert.equal(checkRequest(silent, ask('stage', V.mid, V.new))?.text, text);
  assert.equal(checkRequest(silent, ask('prod', V.old, V.new)), null);
  assert.equal(checkRequest(four, ask('stage', V.mid, V.new)), null);
  assert.equal(checkRequest(four, ask('nowhere', V.mid, V.new))?.code, 'not-releasable');
});

test('what was not on the screen counts for the environment of the start', () => {
  const s = board((x) => { behind(x); x.releases.checkout![1]!.unread = 'failed'; }); // 2.8.0: Production would get it too, Stage has it
  assert.equal(checkSeen(ask('stage', V.mid, V.new), s), null);
  assert.equal(checkSeen(ask('prod', V.old, V.new), s)?.code, 'unread');
});

test('an app in a run is busy for its environment only, and everywhere when nobody can tell which it is', () => {
  const with_ = (r: Run) => fresh(ask('stage', V.mid, V.new), (s) => { behind(s); s.runs = [r]; })[0];
  assert.deepEqual([with_(run('stage')), with_(run('prod')), with_(run('test')), with_(run(null))], ['busy', 'deploy', 'deploy', 'busy']);
  assert.deepEqual([with_(run('stage', { items: [] })), with_(run('prod', { items: [] })), with_(run(null, { items: [] }))], ['busy', 'deploy', 'busy'], 'a run whose list is not known yet');
  assert.deepEqual(fresh(ask('prod', V.old, '240'.padStart(40, '0')), (s) => { s.runs = [run(null)]; }), ['rollback'], 'nothing stands in the way of a rollback');
});

test('changed since the person looked: only a deployment to the same environment counts', () => {
  // Stage had a deployment before, or nobody could tell what is new there.
  const seen = board((s) => { behind(s); s.deployments.push({ ...s.deployments.find((d) => d.app === 'checkout')!, id: 'before', env: 'stage' }); });
  const since = (env: EnvId) => { const found = checkFresh(ask('stage', V.mid, V.new), seen, { ...seen, deployments: [{ id: 'new', app: 'checkout', env, from: V.mid, to: V.new, by: null, at: '', mode: null, status: 'done', url: null }, ...seen.deployments] }); return 'code' in found ? found.code : 'goes'; };
  assert.deepEqual([since('stage'), since('prod')], ['moved', 'goes']);
});

test('a start without an answer: a run or a deployment of another environment settles nothing', () => {
  const start: LostStart = { app: 'checkout', env: 'stage', to: V.new, call: ['checkout'], starts: 1, known: new Set(), at: Date.parse('2026-12-23T10:00:00Z') };
  const fate = (readAt: string, more: Partial<Snapshot>, of = start) => fateOf({ config: four, readAt, runs: [], deployments: [], gaps: [], ...more }, of);
  const [soon, late] = ['2026-12-23T10:01:00Z', '2026-12-23T10:03:00Z'];
  const mine = (env: EnvId | null, status: Run['status'] = 'running') => ({ runs: [run(env, { startedBy: 'board', status })] });
  assert.deepEqual([fate(soon, mine('stage')), fate(soon, mine('prod')), fate(soon, mine(null))], ['ran', 'held', 'held']);
  assert.deepEqual([fate(late, mine('prod')), fate(late, mine(null))], ['none', 'held'], 'the unknown one can still be it');
  for (const over of ['done', 'failed', 'refused'] as const) assert.deepEqual([fate(late, mine(null, over)), fate(late, mine('prod', over))], ['held', 'none'], 'nobody can tell that it was not this one, so a person decides');
  assert.equal(fate(late, { runs: [run(null, { id: '7', startedBy: 'board', status: 'done' })] }, { ...start, run: '7' }), 'ran', 'GitHub named this one');
  const deployed = (env: EnvId) => ({ deployments: [{ id: 'x', app: 'checkout', env, from: null, to: V.new, by: null, at: '', mode: null, status: 'unknown', url: null } as const] });
  assert.deepEqual([fate(soon, deployed('stage')), fate(late, deployed('prod'))], ['ran', 'none']);
});

test('by hand in GitHub: a workflow that knows several environments is told which, and no other step releases to the wrong one', () => {
  const items = [{ app: app('checkout'), to: '2.8.1' }, { app: app('website'), to: '2.8.0' }];
  const promote = { repo: 'harbor-shop/infra', workflow: 'promote.yml', branch: 'main', several: 'checkout@2.8.1', inOrder: false };
  assert.deepEqual(githubSteps(four, items, false, 'stage'), [{ ...promote, environment: 'stage' }], 'the tag would release to production');
  assert.deepEqual(githubSteps(four, items, false), [{ ...promote, environment: 'prod' }, { repo: 'harbor-shop/website', tag: 'v2.8.0' }]);
  const silent = structuredClone(four);
  delete (silent.targets.cluster as Pin).environments;
  assert.deepEqual(githubSteps(silent, items, false, 'stage'), []);
  assert.deepEqual(githubSteps(silent, items.slice(0, 1), false), [promote]);
});

// ---- the demo, which plays all of them
const START = Date.parse('2026-12-23T12:00:00Z');
/** The demo knows a version by its commit. Here it has the name from the fixture, which is the same release, or the one that it would get. */
const newest: Record<string, { version: string; sha: string }> = { catalog: { version: '1.15.0', sha: '4c1e8b7' }, checkout: { version: '2.9.0', sha: 'e61a0c4' }, storefront: { version: '6.4.0', sha: 'e61a0c4' } };
const named = (id: string) => (shop.config.apps.find((a) => a.id === id)?.target === 'cluster' ? [...(newest[id] ? [newest[id]] : []), ...(two.state.releases[id] ?? [])] : []);
const key = (id: string, name: string) => named(id).find((r) => r.version === name)?.sha ?? name;
const nameOf = (id: string, version: string | null | undefined) => named(id).find((r) => r.sha === version)?.version ?? version;
function demo(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = START;
  const source = createDemoSource({ now: () => time });
  const now = () => source.getSnapshot()!;
  const versionOf = (id: string) => Object.fromEntries(Object.entries(now().apps[id]!).map(([env, p]) => [env, p.wanted ? `${nameOf(id, p.version)}, not ${nameOf(id, p.wanted)}` : nameOf(id, p.version)]));
  return {
    source, now, versionOf,
    wait: (phases = 4) => { for (let i = 0; i < phases; i += 1) { time += 1300; t.mock.timers.tick(1300); } },
    send: (env: EnvId, items: ReleaseRequest['items'], more: Partial<ReleaseRequest> = {}) => source.release({ env, items: items.map((i) => ({ ...i, from: key(i.app, i.from!), to: key(i.app, i.to) })), inOrder: false, block: null, ...more }, now()),
    can: (id: string, version: string, env: EnvId) => releaseAction(now().config, now().config.apps.find((a) => a.id === id)!, now(), key(id, version), env),
  };
}
const says = (text: string) => (e: unknown) => { assert.ok(e instanceof Refused); assert.equal(e.message, text); return true; };

test('the demo: a valid file, something waits for each environment, and Production shows what it showed with two', () => {
  assert.deepEqual(validateConfig(shop.config), []);
  assert.deepEqual(releaseEnvs(shop.config).map((e) => e.name), ['Test', 'Stage', 'Production']);
  const [s, before] = [createDemoSource().getSnapshot()!, createDemoSource({ data: two }).getSnapshot()!];
  const kinds = (env: EnvId) => Object.fromEntries(shop.config.apps.map((a) => [a.id, appStatus(shop.config, a, s, env)]));
  for (const env of ['test', 'stage', 'prod']) assert.ok(Object.values(kinds(env)).filter((st) => st.kind === 'ready').length >= 2, env);
  for (const old of two.config.apps) {
    const here = s.config.apps.find((a) => a.id === old.id)!;
    const status = appStatus(s.config, here, s);
    assert.deepEqual('to' in status ? { ...status, to: nameOf(old.id, status.to) } : status, appStatus(before.config, old, before), old.id);
    for (const { version } of before.releases[old.id]!) assert.deepEqual(releaseAction(s.config, here, s, key(old.id, version)), releaseAction(before.config, old, before, version), `${old.id} ${version}`);
  }
});

test('the demo tells one story on each environment: what runs there is what its last deployment brought', () => {
  const { config, state } = shop;
  for (const env of ['test', 'stage', 'prod']) for (const a of config.apps) {
    if (!(env in a.versions) || gateEnv(config, a, env) === null && env !== 'prod') continue;
    const mine = state.deployments.filter((d) => d.app === a.id && d.env === env && d.status === 'done');
    assert.deepEqual([mine[0]!.to, mine[0]!.ago], [state.apps[a.id]![env]!.version, state.apps[a.id]![env]!.ago], `${a.id} on ${env}`);
    mine.slice(1).forEach((d, i) => assert.equal(mine[i]!.from, d.to, `${a.id} on ${env}`));
  }
  assert.deepEqual(state.deployments.map((d) => d.ago), state.deployments.map((d) => d.ago).sort((a, b) => a - b), 'newest first');
  assert.equal(new Set(state.deployments.map((d) => d.id)).size, state.deployments.length);
});

test('the demo: one app goes to Test, Stage and Production, and each time only that environment changes', async (t) => {
  const { send, wait, versionOf, now, can } = demo(t);
  assert.deepEqual(versionOf('catalog'), { dev: '1.15.0', test: '1.14.1', stage: '1.14.1', prod: '1.13.0' });
  assert.deepEqual([can('catalog', '1.15.0', 'stage').why, can('catalog', '1.15.0', 'prod').why], ['not-tested', 'not-tested']);
  await send('test', [{ app: 'catalog', from: '1.14.1', to: '1.15.0' }]);
  assert.equal(now().runs[0]!.env, 'test');
  wait();
  assert.deepEqual(versionOf('catalog'), { dev: '1.15.0', test: '1.15.0', stage: '1.14.1', prod: '1.13.0' });
  await send('stage', [{ app: 'catalog', from: '1.14.1', to: '1.15.0' }]);
  wait();
  assert.deepEqual(versionOf('catalog'), { dev: '1.15.0', test: '1.15.0', stage: '1.15.0', prod: '1.13.0' });
  await send('prod', [{ app: 'catalog', from: '1.13.0', to: '1.15.0' }]);
  wait();
  assert.deepEqual(versionOf('catalog'), { dev: '1.15.0', test: '1.15.0', stage: '1.15.0', prod: '1.15.0' });
  assert.deepEqual(now().deployments.slice(0, 3).map((d) => [d.env, nameOf(d.app, d.from), nameOf(d.app, d.to)]), [['prod', '1.13.0', '1.15.0'], ['stage', '1.14.1', '1.15.0'], ['test', '1.14.1', '1.15.0']]);
});

test('the demo: one app in two runs to two environments, and a second one to the same is refused', async (t) => {
  const { send, wait, versionOf } = demo(t);
  await send('stage', [{ app: 'checkout', from: '2.8.1', to: '2.9.0' }]);
  await send('prod', [{ app: 'checkout', from: '2.6.0', to: '2.8.1' }]);
  await assert.rejects(send('stage', [{ app: 'checkout', from: '2.8.1', to: '2.9.0' }]), says('Checkout is still deploying. Wait until it is done.'));
  wait();
  assert.deepEqual(versionOf('checkout'), { dev: '2.9.0', test: '2.9.0', stage: '2.9.0', prod: '2.8.1' });
});

test('the demo: a rollback on Stage with a block stops Production, and a failure there does too', async (t) => {
  const { send, wait, versionOf, source, now, can } = demo(t);
  await send('stage', [{ app: 'checkout', from: '2.8.1', to: '2.8.0' }], { block: 'Refunds fail' });
  wait();
  assert.deepEqual(now().blocked, { [`checkout@${key('checkout', '2.8.1')}`]: 'Refunds fail' });
  await assert.rejects(send('prod', [{ app: 'checkout', from: '2.6.0', to: '2.8.1' }]), says('Checkout v2.8.1 is blocked. Unblock it first, or pick another version.'));
  source.failNext!(true);
  await send('stage', [{ app: 'storefront', from: '6.3.1', to: '6.4.0' }]);
  wait();
  assert.equal(versionOf('storefront').stage, '6.3.1, not 6.4.0');
  await send('stage', [{ app: 'storefront', from: '6.4.0', to: '6.3.1' }]);
  wait();
  source.unblock!('storefront', key('storefront', '6.4.0'));
  assert.deepEqual([can('storefront', '6.4.0', 'prod').action, can('storefront', '6.3.1', 'prod').action], [null, 'deploy']);
});

test('the demo: a version that skipped Stage does not go to Production, although Stage has a newer one', () => {
  const s = createDemoSource().getSnapshot()!;
  const skipped = { ...s, deployments: s.deployments.filter((d) => !(d.app === 'checkout' && d.env === 'stage' && d.to === key('checkout', '2.8.0'))) };
  const after = finishDeployment(skipped, { app: 'checkout', env: 'stage', to: key('checkout', '2.9.0'), by: 'You', at: s.readAt }, true);
  assert.equal(releaseAction(after.config, after.config.apps.find((a) => a.id === 'checkout')!, after, key('checkout', '2.8.0')).why, 'unconfirmed');
});

test('the demo refuses what is not released from the board', async (t) => {
  const { send, now } = demo(t);
  const before = now();
  await assert.rejects(send('dev', [{ app: 'checkout', from: '2.9.0', to: '2.8.1' }]), says('Checkout v2.8.1 is deployed to Dev by the pipeline.'));
  await assert.rejects(send('stage', [{ app: 'website', from: '2.8.0', to: '2.7.0' }]), says('Website 2.7.0 is deployed to Stage by the pipeline.'));
  await assert.rejects(send('stage', [{ app: 'reports', from: '0.7.0', to: '0.8.1' }]), says('Reports does not go to Stage.'));
  await assert.rejects(send('stage', [{ app: 'checkout', from: '2.6.0', to: '2.9.0' }]), says('Git now asks for Checkout v2.8.1. Look at the board again before you release.'));
  assert.equal(now(), before);
});
