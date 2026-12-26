// The live board with four environments, of which three are released to (docs/tasks/20-live-environments.md).
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type BoardConfig, type EnvId, type Problem, type ReleaseRequest, type Snapshot } from '../src/contract.ts';
import { createGitHub } from '../src/github/client.ts';
import { readBoard } from '../src/github/read.ts';
import { earlierVersions, neededRows, releaseAction, validateFoundConfig, wayBack } from '../src/model.ts';
import { file, image, INFRA, longShop } from './fixtures/harbor-shop.ts';
import { FILE, settled, tabs } from './live-page.ts';
import { dice, world } from './random-shop.ts';

type Shop = ReturnType<typeof longShop>;
async function open(t: TestContext, change: (shop: Shop) => void = () => {}) {
  const shop = longShop();
  change(shop);
  shop.github.serve(shop.config);
  const another = tabs(t, shop);
  const w = another();
  await w.signedIn();
  assert.ok(w.source.getSnapshot(), JSON.stringify(w.source.getProblem()));
  const snapshot = () => w.source.getSnapshot()!;
  return {
    ...w, another, snapshot,
    get source() { return w.source; },
    approve: (env: EnvId, to: string, more: Partial<ReleaseRequest> = {}) => w.source.release({ env, items: [{ app: 'checkout', from: snapshot().apps.checkout![env]!.wanted ?? snapshot().apps.checkout![env]!.version!, to }], inOrder: false, block: null, ...more }, snapshot()),
    where: (app = 'checkout') => ['dev', 'test', 'stage', 'prod'].map((env) => shop.versions.indexOf(snapshot().apps[app]![env]?.version ?? '')),
    runs: () => snapshot().runs.map((r) => [r.env, r.status, ...r.items.map((i) => `${i.app} ${i.state} ${i.result}`)]),
    done: async () => { shop.github.finish(); await w.pass(10_000); await settled(); },
  };
}
const problemOf = async (job: Promise<unknown>): Promise<Problem> => {
  try { await job; } catch (e) { assert.ok(e instanceof Refused, String(e)); return e.problem; }
  throw new Error('it was not refused');
};
const can = { targets: ['pin'] } as unknown as Snapshot['can'];

// ---- reading
test('every environment: all versions, the results of each gate, and the deployments of each that is released to', async (t) => {
  const w = await open(t);
  const s = w.snapshot();
  assert.deepEqual(w.where(), [4, 3, 2, 1]);
  assert.deepEqual(s.releases.checkout!.map((r) => [w.versions.indexOf(r.version), r.title, r.changes?.length, Object.keys(r.tested!)]), [4, 3, 2, 1, 0].map((n) => [n, ['Zero', 'One', 'Two', 'Three', 'Four'][n], n ? 1 : undefined, ['dev', 'test', 'stage']]));
  assert.deepEqual([...new Set(s.deployments.map((d) => d.env))].sort(), ['prod', 'stage', 'test'], 'not of Dev, which the pipeline deploys');
  assert.deepEqual(s.gaps, []);
  assert.equal(new Set(s.deployments.map((d) => d.id)).size, s.deployments.length);
  for (const [env, next] of [['test', 4], ['stage', 3], ['prod', 2]] as const) assert.deepEqual(releaseAction(s.config, s.config.apps[1]!, s, w.versions[next]!, env), { action: 'deploy' }, env);
  assert.deepEqual(releaseAction(s.config, s.config.apps[1]!, s, w.versions[4], 'prod'), { action: null, why: 'not-tested' });
});

test('one commit that changes Test and Stage is two deployments, each with its own result', async (t) => {
  const w = await open(t, ({ infra, set, versions }) => { const oid = set(['test', 'stage'], versions[4], ['checkout'], 'PENDING'); infra.status(oid, 'argocd/test/checkout', 'SUCCESS'); infra.status(oid, 'argocd/stage/checkout', 'FAILURE'); });
  const mine = w.snapshot().deployments.filter((d) => d.app === 'checkout' && d.to === w.versions[4]);
  assert.deepEqual(mine.map((d) => [d.env, d.status]).sort(), [['stage', 'failed'], ['test', 'done']]);
  assert.notEqual(mine[0]!.id, mine[1]!.id);
  assert.deepEqual(w.snapshot().releases.checkout![0]!.tested, { dev: 'healthy', test: 'healthy', stage: 'failed' });
});

const ENVS = ['dev', 'test', 'stage', 'prod'];
test('random histories with four environments: each neighbouring pair is judged as on a board that has only these two', async () => {
  const seen: Record<string, number> = {};
  for (let seed = 0; seed < 300; seed++) {
    const { github, infra, config } = world(seed, false, ENVS);
    const roll = dice(seed + 7_000);
    for (const oid of infra.commits.keys()) for (const env of ENVS) for (const app of ['checkout', 'catalog']) if (roll(3) === 0) infra.status(oid, `argocd/${env}/${app}`, ['SUCCESS', 'SUCCESS', 'FAILURE', 'PENDING'][roll(4)]!);
    const versions = (id: string) => Object.fromEntries(ENVS.map((env) => [env, { repo: INFRA, file: file(env, id), image: image(id) }]));
    const four: BoardConfig = { ...config, environments: ENVS.map((id) => ({ id, name: id })), targets: { cluster: { ...config.targets.cluster!, environments: ['test', 'stage', 'prod'] } as never }, apps: config.apps.map((a) => ({ ...a, versions: versions(a.id) })) };
    const read = async (config: BoardConfig) => ({ ...await readBoard({ config, github: createGitHub({ token: 't', fetch: github.fetch }), now: 0, dryRun: false, cache: new Map() }), can });
    const all = await read(four);
    // Without a commit there is only the order in which they came, and every environment has a word in it.
    const odd = (app: string) => all.releases[app]!.some((r) => r.commit === null);
    for (const i of [0, 1, 2]) {
      const pair = ENVS.slice(i, i + 2);
      const env = pair[1]!;
      const two: BoardConfig = { ...config, environments: pair.map((id) => ({ id, name: id })), apps: config.apps.map((a) => ({ ...a, versions: Object.fromEntries(pair.map((id) => [id, versions(a.id)[id]!])) })) };
      const only = await read(two);
      for (const [n, app] of two.apps.entries()) {
        if (odd(app.id)) continue;
        for (const { version } of only.releases[app.id]!) {
          const [a, b] = [releaseAction(four, four.apps[n]!, all, version, env), releaseAction(two, app, only, version, env)];
          assert.deepEqual(a, b, `seed ${seed}, ${app.id} ${version.slice(0, 7)} to ${env}`);
          const what = b.action ?? b.why!;
          seen[what] = (seen[what] ?? 0) + 1;
        }
        assert.deepEqual([earlierVersions(four, four.apps[n]!, all, env), wayBack(four, four.apps[n]!, all, env)], [earlierVersions(two, app, only, env), wayBack(two, app, only, env)]);
        assert.ok(neededRows(four, four.apps[n]!, all, env).back >= neededRows(two, app, only, env).back);
        const places = (s: Snapshot) => pair.map((e) => s.apps[app.id]![e]);
        assert.deepEqual(places(all), places(only), `seed ${seed}`);
      }
    }
  }
  for (const what of ['deploy', 'rollback', 'not-tested', 'unhealthy', 'unconfirmed', 'never-ran']) assert.ok(seen[what]! > 10, `${what} ${JSON.stringify(seen)}`);
});

// ---- the start
test('one version goes from Dev to Production: each start names its environment, and only that one changes', async (t) => {
  const w = await open(t);
  const [, , two, , four] = w.versions;
  for (const [env, to, after] of [['test', four, [4, 4, 2, 1]], ['stage', four, [4, 4, 4, 1]], ['prod', four, [4, 4, 4, 4]], ['stage', two, [4, 4, 2, 4]]] as const) {
    await w.approve(env, to);
    assert.equal(w.github.dispatched.at(-1).inputs.environment, env);
    assert.equal(w.github.runs.at(-1)!.title, `Release checkout@${to}: ${env}`);
    assert.deepEqual(w.runs()[0], [env, 'running', 'checkout waiting undefined']);
    await w.done();
    assert.deepEqual([w.where(), w.runs()[0]], [after, [env, 'done', 'checkout done done']]);
  }
  assert.deepEqual(w.where('catalog'), [4, 3, 2, 1]);
});

test('the environment is never sent to a workflow that did not ask for it', async (t) => {
  const w = await open(t, ({ config }) => { delete (config.targets.cluster as { environments?: unknown }).environments; });
  await w.approve('prod', w.versions[2]);
  assert.deepEqual(Object.keys(w.github.dispatched[0].inputs), ['app', 'several', 'in_order', 'seen', 'block', 'dry_run']);
  assert.equal((await problemOf(w.approve('stage', w.versions[3]))).code, 'not-releasable');
  assert.equal(w.github.dispatched.length, 1);
});

test('Stage changed since the person looked: refused, and a change of Test does not matter', async (t) => {
  const w = await open(t);
  w.set(['test'], w.versions[4], ['checkout']);
  w.set(['stage'], w.versions[1], ['checkout']);
  assert.equal((await problemOf(w.approve('stage', w.versions[3]))).code, 'moved');
  assert.deepEqual(w.github.dispatched, []);
  await w.approve('stage', w.versions[3]);
  assert.equal(w.github.dispatched.length, 1);
});

test('attack: Stage changes after the check, and the workflow looks at Stage', async (t) => {
  const w = await open(t);
  await w.approve('stage', w.versions[3]);
  w.set(['stage'], w.versions[1], ['checkout']);
  await w.done();
  assert.deepEqual([w.runs()[0]!.slice(0, 2), w.where()], [['stage', 'refused'], [4, 3, 1, 1]]);
  assert.match(w.snapshot().runs[0]!.refusal.join(), /changed on stage since this run started/);
});

test('a rollback on Stage with a block: Production refuses that version', async (t) => {
  const w = await open(t);
  await w.approve('stage', w.versions[1], { block: 'Refunds fail' });
  await w.done();
  assert.deepEqual(w.where(), [4, 3, 1, 1]);
  assert.deepEqual(releaseAction(w.snapshot().config, w.snapshot().config.apps[1]!, w.snapshot(), w.versions[2], 'prod'), { action: null, why: 'blocked' });
});

// ---- runs
test('two runs of one app to two environments: each has its own result, and only its own environment is busy', async (t) => {
  const w = await open(t);
  await w.approve('stage', w.versions[3]);
  await w.approve('prod', w.versions[2]);
  assert.equal((await problemOf(w.approve('stage', w.versions[3]))).code, 'busy');
  w.github.failing.add('checkout'); // the older one goes first
  await w.done();
  assert.deepEqual(w.runs(), [['prod', 'done', 'checkout done done'], ['stage', 'failed', 'checkout failed failed']]);
});

test('while the start for Stage is on its way, Production can go back', async (t) => {
  const w = await open(t);
  const first = w.approve('stage', w.versions[3]);
  await w.approve('prod', w.versions[0]);
  await first;
  assert.deepEqual(w.github.dispatched.map((d) => d.inputs.environment).sort(), ['prod', 'stage']);
});

test('the run of somebody else: its environment is the end of its name. Without one, or with a strange one, nobody knows', async (t) => {
  for (const [title, env] of [['Release checkout@V: stage', 'stage'], ['Release checkout@V', null], ['Release checkout@V: ', null], ['Release checkout@V: production', null], ['Release checkout@V: dev', null]] as const) await t.test(title, async (t) => {
    const w = await open(t);
    w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.versions[3]}`, environment: 'stage' } }, w.github.people.hubert!);
    w.github.runs[0]!.title = title.replace('V', w.versions[3]);
    await w.pass(60_000);
    assert.deepEqual(w.snapshot().runs.map((r) => [r.env, r.items.map((i) => i.app)]), [[env, ['checkout']]]);
    const other = w.approve('prod', w.versions[2]);
    if (env === null) {
      assert.equal((await problemOf(other)).code, 'busy');
      await w.approve('prod', w.versions[0]); // a rollback can always start
    } else await other;
    assert.equal(w.github.runs.length, 2);
  });
});

test('a start to Stage without an answer, beside a run of the same list to Test: only the one to Stage is ours', async (t) => {
  const w = await open(t, ({ set, versions }) => { set(['test'], versions[4], ['checkout']); });
  w.github.losesAnswers = true;
  assert.equal((await problemOf(w.approve('stage', w.versions[4]))).code, 'maybe-started');
  w.github.losesAnswers = false;
  const [ours] = w.github.runs;
  w.github.runs = [];
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.versions[4]}`, environment: 'test' } }, w.github.people.mona!);
  await w.pass(10_000);
  assert.deepEqual(w.snapshot().runs.map((r) => [r.env, r.startedBy]), [['test', 'elsewhere']]);
  w.github.runs.push({ ...ours!, id: 1009 });
  await w.pass(60_000);
  assert.deepEqual(w.snapshot().runs.map((r) => [r.env, r.startedBy]), [['stage', 'board'], ['test', 'elsewhere']]);
});

test('how far a release to Stage is comes from the file and the status of Stage', async (t) => {
  const w = await open(t, ({ github }) => { github.slow = true; });
  await w.approve('stage', w.versions[3]);
  const part = () => w.snapshot().runs[0]!.items.map((i) => [i.state, i.part, i.result])[0];
  const parts = [part()];
  for (let i = 0; i < 9; i++) { w.github.step(); await w.pass(10_000); const now = part(); if (JSON.stringify(now) !== JSON.stringify(parts.at(-1))) parts.push(now); }
  assert.deepEqual(parts, [['waiting', 1, undefined], ['waiting', 2, undefined], ['running', 2, undefined], ['running', 3, undefined], ['running', 3, 'running'], ['running', 4, 'done'], ['done', 4, 'done']]);
});

// ---- with a release
test('with a release before Stage: to Test one start, to Stage two, to Production one', async (t) => {
  const w = await open(t, ({ config, shop, versions }) => { config.release = { workflow: 'release.yml', before: 'stage' }; for (const a of config.apps) { a.tagPrefix = `${a.id}-v`; shop.tags[`${a.id}-v1.0.0`] = { oid: versions[1] }; } });
  const sent = () => w.github.seen.splice(0).filter((x) => x.endsWith('/dispatches')).map((x) => x.split('/').at(-2));
  const [, , , , four] = w.versions;
  for (const [env, files] of [['test', ['promote.yml']], ['stage', ['release.yml', 'promote.yml']], ['prod', ['promote.yml']]] as const) {
    await w.approve(env, four);
    assert.deepEqual(sent(), files, env);
    await w.done();
    await w.pass(60_000);
  }
  assert.deepEqual([w.where(), w.snapshot().releases.checkout![0]!.label], [[4, 4, 4, 4], 'v1.0.1']);
});

// ---- the file
test('the live page takes a file that names environments', () => {
  assert.deepEqual(validateFoundConfig(longShop().config, INFRA), []);
});

test('the file stops naming Stage while a run goes there: the run stays one to Stage', async (t) => {
  const w = await open(t);
  await w.approve('stage', w.versions[3]);
  const config = structuredClone(w.config);
  delete (config.targets.cluster as { environments?: unknown }).environments;
  w.infra.commit({ files: { [FILE]: JSON.stringify(config) } });
  await w.pass(60_000);
  assert.deepEqual(w.snapshot().runs.map((r) => r.env), ['stage']);
});
