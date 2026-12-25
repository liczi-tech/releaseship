// The live source shows a board part by part. GitHub holds its answers back, and a test lets them go one by one, in any order.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type Problem, type ReleaseRequest, type Snapshot } from '../src/contract.ts';
import { appStatus, earlierVersions, releaseAction, wayBack } from '../src/model.ts';
import { holdBack } from './fake-github.ts';
import { board, file, INFRA, kustomization, readyShop, service } from './fixtures/harbor-shop.ts';
import { FILE, HOUR, settled, tabs } from './live-page.ts';

/** Three apps that wait, with an older history, and a page whose answers are held back from the first one on. */
async function slow(t: TestContext, hold = /./, change: (shop: ReturnType<typeof readyShop>) => void = () => {}) {
  const shop = readyShop();
  change(shop);
  const w = tabs(t, shop)();
  assert.equal(await w.tab.arrive('mona'), null);
  const held = holdBack(shop.github, hold);
  await w.load();
  const snapshot = () => w.source.getSnapshot();
  const app = (id = 'checkout') => snapshot()!.config.apps.find((a) => a.id === id)!;
  return {
    ...w, held, snapshot, app, get source() { return w.source; },
    status: (id = 'checkout') => appStatus(snapshot()!.config, app(id), snapshot()!),
    /** Answers all of these kinds, and what is asked because of them. */
    answer: async (kinds: RegExp) => { for (let left = 200; left && held.waiting().some((x) => kinds.test(x)); left--) { held.go(kinds); await settled(); } },
    deploy: (): ReleaseRequest => ({ env: 'prod', items: [{ app: 'checkout', from: shop.commits.now, to: shop.commits.next }], inOrder: false, block: null }),
    back: (): ReleaseRequest => ({ env: 'prod', items: [{ app: 'checkout', from: shop.commits.now, to: shop.commits.before }], inOrder: false, block: null }),
    starts: () => shop.github.seen.filter((x) => x.endsWith('/dispatches')).length,
  };
}
const problemOf = async (job: Promise<unknown>): Promise<Problem> => { try { await job; } catch (e) { assert.ok(e instanceof Refused, String(e)); return e.problem; } throw new Error('it was not refused'); };
/** Up to the newest versions and results. */
const FIRST = /BoardFile|\/runs|installations|Blocked/;
const loading = (s: Snapshot) => JSON.stringify(s).includes('"loading"');

test('parts: the page goes from nothing over what runs now to what waits, in this order', async (t) => {
  const w = await slow(t);
  assert.deepEqual([w.snapshot(), w.held.waiting()], [null, ['POST /graphql BoardFile']]);
  await w.answer(FIRST);
  assert.deepEqual([w.snapshot(), w.held.waiting().map((x) => x.split(' ').at(-1)).sort()], [null, ['Results', 'Versions']], 'both at once, and after the runs');
  w.held.go(/Results/);
  await settled();
  assert.equal(w.snapshot(), null, 'a version without its result');
  w.held.go(/Versions/);
  await settled();
  const first = w.snapshot()!;
  assert.deepEqual([first.apps.checkout!.test!.health, first.apps.checkout!.prod!.version, w.status()], ['healthy', w.commits.now, { kind: 'unread', guess: 'ready', unread: 'loading' }]);
  assert.deepEqual(first.can.targets, ['pin']);

  await w.answer(/Versions|Results|History|Code/);
  assert.deepEqual([w.snapshot()!.unread, w.status()], [undefined, { kind: 'unread', guess: 'ready', to: w.commits.next, waiting: 1, direct: false, unread: 'loading' }]);
  assert.equal(wayBack(w.config, w.app(), w.snapshot()!), w.commits.before, 'the way back is known without the history');
  await w.answer(/./);
  assert.deepEqual([w.status().kind, w.held.waiting()], ['ready', []]);
  assert.equal(new Set([first.readAt, w.snapshot()!.readAt]).size, 1, 'one read');
});

test('attack: a click on release while a part is missing starts nothing, whichever part it is', async (t) => {
  const w = await slow(t);
  await w.answer(FIRST);
  await w.answer(/Results/);
  let clicks = 0;
  // Each step lets one answer through, and somebody clicks at once.
  for (let left = 60; left && w.held.waiting().length; left--) {
    const seen = w.snapshot();
    if (seen && w.status().kind !== 'ready') {
      for (const request of [w.deploy(), w.back()]) {
        const asked = w.tab.asked.length;
        if (request.items[0]!.to === w.commits.before && !seen.releases.checkout!.slice(0, 2).some((r) => r.unread)) continue; // what a rollback takes back is known
        const problem = await problemOf(w.source.release(request, seen));
        assert.deepEqual([problem.code, problem.app, w.tab.asked.length], ['unread', 'checkout', asked], 'nothing is even asked');
        assert.match(problem.text, /Nothing was started\./);
        clicks++;
      }
      assert.equal(releaseAction(seen.config, w.app(), seen, w.commits.next).action, null);
    }
    w.held.go(/./);
    await settled();
  }
  assert.ok(clicks >= 4, `${clicks}`);
  assert.equal(w.starts(), 0);
  w.held.hold(/never/);
  await w.release(w.deploy());
  assert.equal(w.starts(), 1);
});

test('parts: a start reads afresh what its checks need, and does not wait for what the releases bring', async (t) => {
  const w = await slow(t, /never/);
  assert.equal(w.status().kind, 'ready');
  // Meanwhile a newer version is on test, and nobody answers what it brings.
  w.set('test', w.shop.commit({ message: 'Later', files: { 'services/checkout/a.ts': 'x' } }));
  w.held.hold(/Paths|compare/);
  const seen = w.snapshot()!;
  await w.source.release(w.deploy(), seen);
  assert.deepEqual([w.starts(), w.github.dispatched[0].inputs.several], [1, `checkout@${w.commits.next}`]);
});

test('parts: a start does not depend on what somebody opened: the verdict comes from the whole history', async (t) => {
  // Production ran `before`, and only an edit far behind the first three says so.
  const w = await slow(t, /never/, (shop) => { for (let i = 0; i < 5; i++) shop.infra.commit({ files: { [file('prod', 'checkout')]: kustomization({ checkout: `sha-${shop.commits.now}`, sidecar: `${i}` }) } }); });
  await w.source.release(w.back(), w.snapshot()!);
  assert.deepEqual([w.starts(), w.github.dispatched[0].inputs.several], [1, `checkout@${w.commits.before}`]);
});

test('parts: each one can fail, the others stay, and the next read brings it', async (t) => {
  for (const [part, kind, unread] of [[/Code/, 'unread', 'failed'], [/Paths/, 'unread', 'failed']] as const) await t.test(String(part), async (t) => {
    // The versions lie further back than the newest page of the code, so they are asked for by name.
    const x = await slow(t, part, (shop) => { shop.shop.page = 1; });
    for (let left = 20; left && x.held.waiting().length; left--) { x.held.fail(/./); await settled(); }
    assert.deepEqual([x.status().kind, x.status().unread, x.snapshot()!.apps.checkout!.prod!.version, x.source.getProblem()], [kind, unread, x.commits.now, null]);
    x.source.open!('checkout', 9);
    await settled();
    for (let left = 20; left && x.held.waiting().length; left--) { x.held.fail(/./); await settled(); }
    assert.equal(loading(x.snapshot()!.releases.checkout!.slice(0, 2) as unknown as Snapshot), false, 'it does not say loading for ever');
    assert.match(x.snapshot()!.gaps.map((g) => g.text).join(), /GitHub did not answer/);
    x.held.hold(/never/);
    x.source.refresh();
    await x.pass(5_000);
    assert.deepEqual([x.status().kind, x.source.getProblem()], ['ready', null]);
  });
});

test('parts: a part that arrives after a sign-out, or on another board, is thrown away', async (t) => {
  await t.test('sign-out', async (t) => {
    const w = await slow(t, /Paths|History/);
    assert.ok(w.snapshot());
    void w.source.signOut!();
    await settled();
    await w.answer(/./);
    assert.deepEqual([w.snapshot(), w.source.getViewer!()], [null, null]);
  });
  await t.test('another board', async (t) => {
    const w = await slow(t, /Paths|History/);
    const asked = w.tab.asked.length;
    w.source.close();
    let drawn = 0;
    w.source.subscribe(() => { drawn++; });
    await w.answer(/./);
    assert.deepEqual([drawn, w.tab.asked.length, loading(w.snapshot()!)], [0, asked, false]);
  });
});

test('parts: the end of the sign-in in the middle leaves what is known, and nothing says that it is loading', async (t) => {
  const w = await slow(t, /History/);
  assert.equal(w.status().unread, 'loading');
  w.github.tokens.clear();
  await w.answer(/./);
  assert.deepEqual([w.source.getProblem()?.code, w.status().unread, loading(w.snapshot()!)], ['signed-out', 'failed', false]);
});

test('parts: an older read that is slower does not come back over a newer one', async (t) => {
  const w = await slow(t, /never/, (shop) => { const v = shop.shop.commit({ message: 'Later', files: { 'services/catalog/a.ts': 'x' } }); shop.set('test', v, ['catalog']); });
  w.held.hold(/Paths/);
  const later = w.shop.commit({ message: 'Even later', files: { 'services/mailer/a.ts': 'x' } });
  w.set('test', later, ['mailer']);
  await w.pass(60_000);
  assert.deepEqual([w.held.waiting().length, w.snapshot()!.apps.mailer!.test!.version], [1, w.commits.next], 'a later read shows itself only when it is whole');
  await w.source.release(w.deploy(), w.snapshot()!);
  w.held.hold(/never/);
  w.held.go(/Paths/);
  await settled();
  assert.deepEqual([w.snapshot()!.apps.mailer!.test!.version, w.snapshot()!.runs.length], [later, 1]);
});

test('parts: a later read never takes back what was loaded, also of an app that was opened', async (t) => {
  const w = await slow(t, /never/, (shop) => { for (let i = 0; i < 12; i++) { const v = shop.shop.commit({ message: `More ${i}`, files: { 'services/checkout/a.ts': `${i}` } }); for (const env of ['test', 'prod']) shop.set(env, v, ['checkout']); } });
  const read = () => w.snapshot()!.releases.checkout!.filter((r) => !r.unread).length;
  assert.equal(read(), 1, 'what a rollback to the version before takes back');
  assert.equal(earlierVersions(w.config, w.app(), w.snapshot()!).length, 13, 'all of them can be gone back to');
  w.source.open!('checkout', 10);
  await settled();
  assert.equal(read(), 10);
  const { length } = w.tab.asked;
  w.source.open!('checkout', 10);
  w.source.open!('checkout', 4);
  await settled();
  assert.equal(w.tab.asked.length, length);
  const states = new Set<number>();
  w.source.subscribe(() => { states.add(read()); });
  await w.pass(60_000);
  await w.pass(60_000);
  assert.deepEqual([...states], [10]);
  w.source.open!('checkout', 99);
  await settled();
  assert.equal(read(), w.snapshot()!.releases.checkout!.length);
});

/** Merges between the older releases, so that their paths are asked for one by one. */
const merged = (shop: ReturnType<typeof readyShop>) => {
  for (let i = 0; i < 4; i++) {
    const main = shop.shop.branches.main!;
    const side = shop.shop.commit({ branch: `side${i}`, parents: [main], files: { 'services/checkout/b.ts': `${i}` } });
    const v = shop.shop.commit({ message: `Merge ${i}`, parents: [main, side], files: { 'services/checkout/b.ts': `${i}` } });
    for (const env of ['test', 'prod']) shop.set(env, v, ['checkout']);
  }
};
test('parts: an app that is opened while the board is still being read', async (t) => {
  const w = await slow(t, /Paths/, merged);
  w.source.open!('checkout', 99);
  await settled();
  await w.answer(/./);
  assert.ok(w.snapshot()!.releases.checkout!.every((r) => !r.unread));
});

test('parts: what an app that was opened needs and does not get fails for these releases alone', async (t) => {
  const x = await slow(t, /never/, merged);
  x.held.hold(/Paths|compare/);
  x.source.open!('checkout', 99);
  await settled();
  assert.ok(x.held.waiting().length);
  for (let left = 20; left && x.held.waiting().length; left--) { x.held.fail(/./); await settled(); }
  const releases = x.snapshot()!.releases.checkout!;
  assert.deepEqual([releases[0]!.unread, releases.some((r) => r.unread === 'failed'), x.status('catalog').kind], [undefined, true, 'ready']);
  x.held.hold(/never/);
  await x.pass(60_000);
  assert.ok(x.snapshot()!.releases.checkout!.every((r) => !r.unread), 'the next read has it');
});

test('parts: nothing of what was read is kept in the browser', async (t) => {
  const w = await slow(t, /never/);
  w.source.open!('checkout', 99);
  await settled();
  const stored = JSON.stringify([...w.tab.stored, ...w.shared]);
  assert.doesNotMatch(stored, new RegExp(`${w.commits.next.slice(0, 7)}|Next|ghcr`));
});

test('parts: a page that was loaded hours ago shows its board again when the first read had failed in the middle', async (t) => {
  const w = await slow(t, /History/);
  await w.show(false);
  w.clock.now += HOUR;
  await w.answer(/./);
  assert.equal(w.status().kind, 'ready');
  await w.show(true);
  assert.ok(w.snapshot());
});

test('parts: another file of the board in the middle does not mix two boards', async (t) => {
  const w = await slow(t, /Paths/);
  const seen = w.snapshot()!;
  const c = structuredClone(w.config);
  c.title = 'Another title';
  w.infra.commit({ files: { [FILE]: JSON.stringify({ ...c, apps: board([service('checkout')]).apps }) } });
  await w.answer(/./);
  assert.deepEqual([w.snapshot()!.config === seen.config, Object.keys(w.snapshot()!.apps).length], [true, 3]);
  await w.pass(60_000);
  await w.answer(/./);
  assert.deepEqual([w.snapshot()!.config.title, Object.keys(w.snapshot()!.apps)], ['Another title', ['checkout']]);
  assert.equal((await problemOf(w.source.release(w.deploy(), seen))).code, 'unread', INFRA);
});

test('parts: an app that is opened after a later read failed is read all the same, and the problem stays on the page', async (t) => {
  const w = await slow(t, /never/, merged);
  w.held.hold(/BoardFile/);
  await w.pass(60_000);
  w.held.fail(/./);
  await settled();
  assert.equal(w.source.getProblem()?.code, 'github-down');
  w.source.open!('checkout', 99);
  await settled();
  assert.ok(w.snapshot()!.releases.checkout!.every((r) => !r.unread));
  assert.equal(w.source.getProblem()?.code, 'github-down');
});

test('parts: a rollback goes out when the commit of a new build cannot be read, and that build does not', async (t) => {
  const w = await slow(t, /never/);
  w.set('test', w.shop.commit({ message: 'Newest', files: { 'services/checkout/a.ts': 'n' } }), ['checkout']);
  w.github.instead = (what) => (/History|Code/.test(what) ? new Response('', { status: 502 }) : undefined);
  await w.pass(60_000);
  const seen = w.snapshot()!;
  const { version } = seen.apps.checkout!.test!;
  assert.equal((await problemOf(w.source.release({ env: 'prod', items: [{ app: 'checkout', from: w.commits.now, to: version! }], inOrder: false, block: null }, seen))).code, 'unread');
  await w.source.release(w.back(), seen);
  assert.deepEqual(w.github.dispatched.map((d) => d.inputs.several), [`checkout@${w.commits.before}`]);
});
