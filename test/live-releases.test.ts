// The release workflow of an app on the live board: its tags, its runs, and a deployment that waits for it (docs/tasks/22-released-versions.md, part 2).
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type BoardConfig, type Problem, type ReleaseRequest } from '../src/contract.ts';
import { releaseAction, toRelease, validateFoundConfig } from '../src/model.ts';
import { file, readyShop, SHOP } from './fixtures/harbor-shop.ts';
import { settled, tabs } from './live-page.ts';

type Ready = ReturnType<typeof readyShop>;
/** Three apps that wait on Test without a number. What Production runs is v1.4.2, and what it ran before has none. */
async function open(t: TestContext, change: (shop: Ready) => void = () => {}) {
  const shop = readyShop();
  const { config, commits: { before, now, next } } = shop;
  config.release = { workflow: 'release.yml', before: 'prod' };
  for (const app of config.apps) { app.tagPrefix = `${app.id}-v`; shop.shop.tags[`${app.id}-v1.4.2`] = { oid: now }; }
  change(shop);
  shop.github.serve(config);
  const another = tabs(t, shop);
  const w = another();
  await w.signedIn();
  assert.ok(w.source.getSnapshot(), JSON.stringify(w.source.getProblem()));
  const snapshot = () => w.source.getSnapshot()!;
  const release = (app: string, version: string) => snapshot().releases[app]!.find((r) => r.version === version)!;
  return {
    ...w, another, snapshot, release, before, now, next, tags: shop.shop.tags,
    get source() { return w.source; },
    approve: (request: ReleaseRequest) => w.source.release(request, snapshot()),
    deploy: (...apps: string[]): ReleaseRequest => ({ env: 'prod', items: (apps.length ? apps : ['checkout']).map((app) => ({ app, from: now, to: next })), inOrder: false, block: null }),
    releasing: () => (snapshot().releasing ?? []).map((r) => `${r.app} ${r.state}`),
    gaps: () => snapshot().gaps.filter((g) => g.what === 'numbers').map((g) => `${g.app}: ${g.text}`),
    prod: (app = 'checkout') => shop.infra.commits.get(shop.infra.branches.main!)!.files[file('prod', app)]!,
  };
}
type World = Awaited<ReturnType<typeof open>>;
/** Catalog and Checkout are one code in two places. */
const sameCode = ({ config: { apps: [catalog, checkout] } }: Ready) => Object.assign(checkout!, { tagPrefix: catalog!.tagPrefix, paths: catalog!.paths, versions: catalog!.versions });
const problemOf = async (job: Promise<unknown>): Promise<Problem> => {
  try { await job; } catch (e) { assert.ok(e instanceof Refused, String(e)); return e.problem; }
  throw new Error('it was not refused');
};
const RELEASE = `${SHOP.split('/')[1]} release.yml`;
const PROMOTE = 'infra promote.yml';
/** The starts that reached GitHub, in their order. */
const starts = (w: World) => w.github.seen.filter((x) => x.endsWith('/dispatches')).map((x) => `${x.split('/')[3]} ${x.split('/').at(-2)}`);

// ---- reading
test('tags: a version is shown by its number, and one without stays its commit', async (t) => {
  const w = await open(t);
  assert.deepEqual([w.release('checkout', w.now).label, w.release('checkout', w.now).numbers, w.release('checkout', w.now).commit], ['v1.4.2', ['1.4.2'], w.now]);
  assert.deepEqual([w.release('checkout', w.next).label, w.release('checkout', w.next).numbers], [w.next.slice(0, 7), []]);
  assert.deepEqual(w.gaps(), []);
  assert.deepEqual(toRelease(w.config, w.config.apps[1]!, w.snapshot()), { env: 'prod', version: w.next, may: true });
});

test('tags: which of them is a number', async (t) => {
  const w = await open(t, ({ shop, commits: { before, next }, config }) => {
    Object.assign(shop.tags, {
      'checkout-v1.10.0': { oid: before }, 'checkout-v1.9.0': { oid: before }, // two on one commit, and 10 is more than 9
      'checkout-v2.0.0-rc1': { oid: next }, 'checkout-v2': { oid: next }, 'checkout-v01.5.0': { oid: next }, 'old-checkout-v3.0.0': { oid: next }, 'Checkout-v3.0.0': { oid: next },
      'catalog-v1.5.0': { oid: next, message: true }, // made by hand, with a message
    });
    assert.equal(config.apps[0]!.id, 'catalog');
  });
  assert.deepEqual([w.release('checkout', w.before).label, w.release('checkout', w.before).numbers], ['v1.10.0', ['1.10.0', '1.9.0']]);
  assert.deepEqual(w.release('checkout', w.next).numbers, [], 'other tags, another form, and the end of another prefix');
  assert.equal(w.release('catalog', w.next).label, 'v1.5.0');
});

const queries = (w: World) => w.github.seen.filter((x) => x.endsWith(' Numbers')).length;
test('tags: more than 100 are read only as far as the versions of the board go', async (t) => {
  await t.test('many older ones cost nothing', async (t) => {
    const w = await open(t, ({ shop }) => { const old = shop.commit({ at: '2026-01-01T00:00:00Z', branch: 'old', parents: [] }); for (let i = 0; i < 300; i++) shop.tags[`checkout-v0.1.${i}`] = { oid: old }; });
    assert.deepEqual([queries(w), w.release('checkout', w.next).numbers], [1, []]);
  });
  await t.test('the number is the 101st', async (t) => {
    const w = await open(t, ({ shop }) => { for (let i = 0; i < 100; i++) shop.tags[`checkout-v2.0.${i}`] = { oid: shop.commit({ message: `Later ${i}` }) }; });
    assert.deepEqual([queries(w), w.release('checkout', w.now).label, w.release('checkout', w.next).numbers], [2, 'v1.4.2', []]);
  });
  await t.test('after 1000 nobody knows, and that is not "none"', async (t) => {
    const w = await open(t, ({ shop }) => { const late = shop.commit({ message: 'Later' }); for (let i = 0; i < 1001; i++) shop.tags[`checkout-v2.0.${i}`] = { oid: late }; });
    assert.deepEqual([queries(w), w.release('checkout', w.now).numbers, w.release('catalog', w.next).numbers], [10, null, []]);
    assert.match(w.gaps().join(), /^checkout: Numbers are not known: only the last 1000 tags/);
  });
});

test('tags that cannot be read are not "no number": only a rollback can start', async (t) => {
  const w = await open(t, ({ github }) => { github.instead = (what) => (what.endsWith(' Numbers') ? new Response('', { status: 502 }) : undefined); });
  const checkout = w.config.apps[1]!;
  assert.deepEqual([w.release('checkout', w.now).numbers, w.release('checkout', w.now).label], [null, w.now.slice(0, 7)]);
  assert.deepEqual(releaseAction(w.config, checkout, w.snapshot(), w.next), { action: null, why: 'unread' });
  assert.deepEqual(releaseAction(w.config, checkout, w.snapshot(), w.before), { action: 'rollback' });
  assert.match(w.gaps()[0]!, /Numbers are not known/);
  assert.equal((await problemOf(w.approve(w.deploy()))).code, 'unread');
  assert.deepEqual(starts(w), []);
});

test('a board without a release asks for no tags and no other workflow, and has no new field', async (t) => {
  const w = await open(t, ({ config }) => { delete config.release; });
  assert.equal(queries(w), 0);
  assert.ok(!w.github.seen.some((x) => x.includes('release.yml')));
  assert.ok(!('releasing' in w.snapshot()) && w.snapshot().releases.checkout!.every((r) => !('numbers' in r)));
  await w.approve(w.deploy());
  assert.deepEqual(starts(w), [PROMOTE]);
});

// ---- the start
test('a deployment without a number: the release first, then the deployment, each with its inputs', async (t) => {
  const w = await open(t, ({ shop }) => { shop.defaultBranch = 'develop'; shop.branches.develop = shop.branches.main!; });
  await w.approve(w.deploy());
  assert.deepEqual(starts(w), [RELEASE, PROMOTE]);
  assert.deepEqual(w.github.dispatched[0], { ref: 'develop', inputs: { app: 'checkout', sha: w.next } });
  assert.deepEqual(w.github.dispatched[1], { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.next}`, in_order: 'false', seen: `checkout@${w.now}`, block: '', dry_run: 'false' } });
  assert.deepEqual(w.releasing(), ['checkout running'], 'at once');
  assert.equal(w.snapshot().releasing![0]!.url, 'https://github.com/harbor-shop/shop/actions/runs/1001');
  w.github.finish();
  await w.pass(10_000);
  await w.pass(60_000);
  assert.deepEqual([w.releasing(), w.release('checkout', w.next).label, w.snapshot().apps.checkout!.prod!.version], [[], 'v1.4.3', w.next]);
});

test('only one start: a version with a number, and a rollback', async (t) => {
  const w = await open(t, ({ shop, commits: { next } }) => { shop.tags['checkout-v1.5.0'] = { oid: next }; });
  await w.approve(w.deploy());
  assert.deepEqual(starts(w), [PROMOTE]);
  await t.test('rollback', async (t) => {
    const w = await open(t);
    await w.approve({ env: 'prod', items: [{ app: 'checkout', from: w.now, to: w.before }], inOrder: false, block: null });
    assert.deepEqual(starts(w), [PROMOTE]);
  });
});

test('several apps: a release for each, and only one for the same code in two places', async (t) => {
  const w = await open(t);
  await w.approve(w.deploy('checkout', 'catalog'));
  assert.deepEqual([starts(w), w.github.dispatched.slice(0, 2).map((d) => d.inputs.app)], [[RELEASE, RELEASE, PROMOTE], ['checkout', 'catalog']]);
  await t.test('the same code', async (t) => {
    const w = await open(t, sameCode);
    const first = w.source.makeRelease!('checkout', w.next);
    assert.equal((await problemOf(w.source.makeRelease!('catalog', w.next))).code, 'busy', 'at the same moment');
    await first;
    assert.deepEqual([starts(w), w.releasing()], [[RELEASE], ['catalog running', 'checkout running']]);
    w.github.finish();
    await w.pass(10_000);
    assert.deepEqual(['catalog', 'checkout'].map((app) => w.release(app, w.next).label), ['v1.4.3', 'v1.4.3']);
  });
  await t.test('the same code, both deployed', async (t) => {
    const w = await open(t, sameCode);
    await w.approve(w.deploy('checkout', 'catalog'));
    assert.deepEqual([starts(w), w.releasing()], [[RELEASE, PROMOTE], ['catalog running', 'checkout running']]);
  });
});

test('runs of the release workflow that cannot be read: nobody knows whether one is running, so none is started', async (t) => {
  for (const [status, guide] of [[502, undefined], [404, 'workflow']] as const) await t.test(String(status), async (t) => {
    const w = await open(t, ({ github }) => { github.instead = (what) => (what.endsWith('/release.yml/runs') ? new Response('{}', { status }) : undefined); });
    const [gap] = w.snapshot().gaps.filter((g) => g.what === 'releasing');
    assert.match(gap!.text, /^Runs of release\.yml in harbor-shop\/shop are not visible: /);
    assert.equal(gap!.guide, guide);
    for (const job of [() => w.approve(w.deploy()), () => w.source.makeRelease!('checkout', w.next)]) {
      const problem = await problemOf(job());
      assert.deepEqual([problem.code, problem.app], ['busy', 'checkout']);
      assert.match(problem.text, /Nothing was started\.$/);
    }
    assert.deepEqual(starts(w), []);
    await w.approve({ env: 'prod', items: [{ app: 'checkout', from: w.now, to: w.before }], inOrder: false, block: null });
    assert.deepEqual(starts(w), [PROMOTE], 'a rollback needs none');
  });
});

test('a run that says it was good and made no tag: a minute later that is a release that failed', async (t) => {
  const w = await open(t);
  await w.source.makeRelease!('checkout', w.next);
  w.github.finish();
  delete w.tags['checkout-v1.4.3'];
  await w.pass(10_000);
  assert.deepEqual(w.releasing(), ['checkout running'], 'the tag can need a moment');
  await w.pass(60_000);
  assert.deepEqual(w.releasing(), ['checkout failed']);
  await w.source.makeRelease!('checkout', w.next);
  assert.deepEqual(starts(w), [RELEASE, RELEASE]);
});

test('GitHub takes the release and does not name its run: it is found, also when somebody wrote the commit short', async (t) => {
  const w = await open(t, ({ github }) => {
    const { dispatch } = github;
    github.dispatch = function (...all) { const answer = dispatch.apply(this, all); return answer.ok && all[1] === 'release.yml' ? new Response(null, { status: 204 }) : answer; };
  });
  await w.source.makeRelease!('checkout', w.next);
  assert.equal(w.snapshot().releasing![0]!.url, 'https://github.com/harbor-shop/shop/actions/workflows/release.yml');
  w.github.runs[0]!.title = `Release checkout@sha-${w.next.slice(0, 10)}`;
  await w.pass(10_000);
  assert.equal(w.snapshot().releasing![0]!.url, 'https://github.com/harbor-shop/shop/actions/runs/1001');
});

test('a run that no list has any more is asked for by its number', async (t) => {
  const w = await open(t);
  await w.source.makeRelease!('checkout', w.next);
  w.github.instead = (what) => (what.endsWith('/release.yml/runs') ? Response.json({ total_count: 0, workflow_runs: [] }) : undefined);
  await w.pass(60_000);
  assert.deepEqual(w.releasing(), ['checkout running']);
  w.github.finish();
  await w.pass(10_000);
  assert.deepEqual([w.releasing(), w.release('checkout', w.next).label], [[], 'v1.4.3']);
});

test('attack: signed out between the release and the deployment: the deployment is not sent', async (t) => {
  const w = await open(t);
  w.github.instead = async (what) => { if (/release\.yml\/dispatches$/.test(what)) await w.source.signOut!(); return undefined; };
  assert.equal((await problemOf(w.approve(w.deploy()))).code, 'signed-out');
  assert.deepEqual([starts(w), w.source.getSnapshot()], [[RELEASE], null]);
});

test('GitHub refuses the release: nothing is deployed, and the page says why', async (t) => {
  const w = await open(t, ({ github }) => { github.instead = (what) => (/release\.yml\/dispatches$/.test(what) ? Response.json({ message: 'no' }, { status: 422 }) : undefined); });
  const problem = await problemOf(w.approve(w.deploy()));
  assert.deepEqual([problem.code, problem.app, starts(w), w.releasing()], ['github-refused', 'checkout', [RELEASE], []]);
  assert.match(problem.text, /release\.yml.*harbor-shop\/shop.*Nothing was started\.$/s);
});

test('the second release is refused: the first one goes on, and nothing is deployed', async (t) => {
  let n = 0;
  const w = await open(t, ({ github }) => { github.instead = (what) => (/release\.yml\/dispatches$/.test(what) && ++n === 2 ? Response.json({ message: 'no' }, { status: 403 }) : undefined); });
  const problem = await problemOf(w.approve(w.deploy('checkout', 'catalog')));
  assert.match(problem.text, /Nothing was deployed\.$/);
  assert.deepEqual([problem.app, starts(w), w.releasing()], ['catalog', [RELEASE, RELEASE], ['checkout running']]);
});

test('no answer for the release: nothing is deployed, nothing is sent again, and it counts as running until GitHub shows it or not', async (t) => {
  const w = await open(t);
  w.github.losesAnswers = true;
  const problem = await problemOf(w.approve(w.deploy()));
  assert.deepEqual([problem.code, problem.app, starts(w), w.releasing()], ['maybe-started', 'checkout', [RELEASE], ['checkout running']]);
  assert.match(problem.text, /nothing was deployed/i);
  w.github.losesAnswers = false;
  await w.pass(10_000);
  assert.deepEqual([w.releasing(), starts(w).length], [['checkout running'], 1], 'found by its name');
  w.github.finish();
  await w.pass(10_000);
  await w.pass(60_000);
  assert.deepEqual([w.releasing(), w.release('checkout', w.next).label, w.snapshot().apps.checkout!.prod!.version], [[], 'v1.4.3', w.now]);
});

test('no answer, and the release never began: after a minute it can be started again', async (t) => {
  const w = await open(t, ({ github }) => { github.instead = (what) => { if (/release\.yml\/dispatches$/.test(what)) throw new TypeError('fetch failed'); return undefined; }; });
  await problemOf(w.source.makeRelease!('checkout', w.next));
  assert.deepEqual(w.releasing(), ['checkout running']);
  await w.pass(60_000);
  await w.pass(60_000);
  assert.deepEqual(w.releasing(), []);
});

test('the release is taken and the deployment is refused: the version gets its number, and the page says that nothing is deployed', async (t) => {
  const w = await open(t, ({ github }) => { github.instead = (what) => (/promote\.yml\/dispatches$/.test(what) ? Response.json({ message: 'no' }, { status: 422 }) : undefined); });
  const problem = await problemOf(w.approve(w.deploy()));
  assert.equal(problem.code, 'github-refused');
  assert.match(problem.text, /Nothing was deployed, but the release goes on\.$/);
  assert.deepEqual([starts(w), w.releasing()], [[RELEASE, PROMOTE], ['checkout running']]);
});

test('a release that somebody else started is seen, and not started a second time', async (t) => {
  const w = await open(t);
  w.github.dispatch(SHOP, 'release.yml', { ref: 'main', inputs: { app: 'checkout', sha: w.next } }, w.github.people.hubert!);
  await w.approve(w.deploy()); // the board did not know of it at the click
  assert.deepEqual([starts(w), w.releasing()], [[PROMOTE], ['checkout running']]);
});

test('the release fails: the deployment writes nothing, and both can be tried again', async (t) => {
  const w = await open(t);
  w.github.failing.add('release checkout');
  await w.approve(w.deploy());
  w.github.finish();
  await w.pass(10_000);
  await w.pass(60_000);
  assert.deepEqual([w.releasing(), w.snapshot().apps.checkout!.prod!.version], [['checkout failed'], w.now]);
  assert.ok(!w.prod().includes(w.next));
  assert.match(w.snapshot().runs[0]!.items[0]!.notes!.join(), /has no number, and no release of it is running\. Nothing was deployed/);
  await w.approve(w.deploy());
  assert.deepEqual(starts(w), [RELEASE, PROMOTE, RELEASE, PROMOTE]);
  w.github.finish();
  await w.pass(10_000);
  await w.pass(60_000);
  assert.deepEqual([w.releasing(), w.snapshot().apps.checkout!.prod!.version, w.release('checkout', w.next).label], [[], w.next, 'v1.4.3']);
});

// ---- the tile
test('the tile starts only the release, once', async (t) => {
  const w = await open(t);
  const first = w.source.makeRelease!('checkout', w.next);
  assert.equal((await problemOf(w.source.makeRelease!('checkout', w.next))).code, 'busy', 'a second click before the first has an answer');
  await first;
  assert.deepEqual([starts(w), w.releasing(), w.snapshot().runs], [[RELEASE], ['checkout running'], []]);
  assert.equal((await problemOf(w.source.makeRelease!('checkout', w.next))).code, 'busy');
  w.github.finish();
  await w.pass(10_000);
  await settled();
  assert.deepEqual([starts(w), w.releasing(), w.release('checkout', w.next).label, w.snapshot().apps.checkout!.prod!.version], [[RELEASE], [], 'v1.4.3', w.now]);
  assert.equal((await problemOf(w.source.makeRelease!('checkout', w.next))).code, 'moved', 'it has its number');
});

test('the tile is checked against what GitHub says now', async (t) => {
  const w = await open(t);
  w.tags['checkout-v1.5.0'] = { oid: w.next }; // somebody made it by hand meanwhile
  assert.equal((await problemOf(w.source.makeRelease!('checkout', w.next))).code, 'moved');
  assert.equal((await problemOf(w.source.makeRelease!('catalog', w.before))).code, 'moved', 'not what is on Test');
  assert.deepEqual([starts(w), w.release('checkout', w.next).label], [[], 'v1.5.0']);
});

test('a trial makes no tag: only the workflow that shows its plan is started', async (t) => {
  const w = await open(t, ({ config }) => { config.dryRun = true; });
  await w.approve(w.deploy());
  assert.deepEqual(starts(w), [PROMOTE]);
  assert.equal((await problemOf(w.source.makeRelease!('checkout', w.next))).code, 'not-releasable');
  assert.deepEqual(starts(w), [PROMOTE]);
});

test('without the right to start workflows there is no release', async (t) => {
  const w = await open(t, ({ github }) => { (github.installations as any[])[0].permissions.actions = 'read'; });
  assert.equal(toRelease(w.config, w.config.apps[1]!, w.snapshot())!.may, false);
  await problemOf(w.source.makeRelease!('checkout', w.next));
  assert.deepEqual(starts(w), []);
});

test('after a sign-out nothing is started', async (t) => {
  const w = await open(t);
  await w.source.signOut!();
  assert.equal((await problemOf(w.source.makeRelease!('checkout', w.next))).code, 'signed-out');
  assert.deepEqual(starts(w), []);
});

// ---- the file
test('attack: a file starts no release workflow of another owner, and names only a file', () => {
  const { config } = readyShop();
  const mistakes = (change: (c: BoardConfig) => void) => { const c = structuredClone(config); c.release = { workflow: 'release.yml', before: 'prod' }; for (const a of c.apps) a.tagPrefix = `${a.id}-v`; change(c); return validateFoundConfig(c, 'harbor-shop/infra').join('\n'); };
  assert.equal(mistakes(() => {}), '');
  assert.match(mistakes((c) => { c.apps[0]!.repo = 'somebody/else'; }), /somebody\/else does not belong to harbor-shop/);
  assert.match(mistakes((c) => { c.release!.workflow = '../../other/release.yml'; }), /release: workflow must be the name of a file/);
});

test('attack: the repository of an app was renamed, so its release does not go to the new name', async (t) => {
  const w = await open(t);
  w.github.repos['somebody/shop'] = w.github.repos[SHOP]!;
  delete w.github.repos[SHOP];
  w.github.renamed[SHOP] = 'somebody/shop';
  const problem = await problemOf(w.source.makeRelease!('checkout', w.next));
  assert.match(problem.text, /Nothing was started\.$/);
  assert.deepEqual(w.github.dispatched, []);
  await settled();
});
