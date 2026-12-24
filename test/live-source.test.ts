// The live source: it reads GitHub (test/fake-github.ts) through the real client and the real sign-in.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused } from '../src/contract.ts';
import { boardFrom } from '../src/live/board-file.ts';
import { createLiveSource } from '../src/live/source.ts';
import { harborShop, INFRA } from './fixtures/harbor-shop.ts';
import { world } from './tab.ts';

const FILE = '.github/releaseship.json';
const HOUR = 3_600_000;
const settled = async () => { for (let i = 0; i < 400; i++) await new Promise((done) => setImmediate(done)); };

/** Harbor Shop with its file, one tab, and a page that is visible. Nobody is signed in yet. */
function page(t: TestContext, address = `/?board=${INFRA}`) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { document: doc });
  t.after(() => { delete (globalThis as { document?: unknown }).document; });
  const shop = harborShop();
  shop.infra.commit({ files: { [FILE]: JSON.stringify(shop.config) } });
  const { github, clock, tab } = world(shop.github);
  const here = tab(address);
  const w = {
    ...shop, clock, tab: here, drawn: 0,
    /** How often the file of the board was read. */
    reads: () => github.seen.filter((x) => x.endsWith('BoardFile')).length,
    source: undefined as unknown as ReturnType<typeof createLiveSource>,
    /** A page load. Somebody looks at it at once. */
    load: async () => {
      const trouble = await here.open();
      w.source = createLiveSource({ login: here.signIn, trouble, board: boardFrom(here.location.search), fetch: here.fetch, now: () => clock.now });
      const close = w.source.subscribe(() => { w.drawn++; });
      await settled();
      return close;
    },
    signedIn: async (login = 'mona') => { assert.equal(await here.arrive(login), null); return w.load(); },
    show: (visible: boolean) => { doc.hidden = !visible; doc.dispatchEvent(new Event('visibilitychange')); return settled(); },
    pass: async (ms: number) => { clock.now += ms; t.mock.timers.tick(ms); await settled(); },
  };
  return w;
}
const code = (w: ReturnType<typeof page>) => w.source.getProblem()?.code;

test('live source: signed out it asks nothing and says what this is', async (t) => {
  const w = page(t);
  await w.load();
  assert.deepEqual([w.source.getSnapshot(), w.source.getViewer!(), code(w), w.source.board], [null, null, 'signed-out', INFRA]);
  await w.pass(600_000);
  w.source.refresh();
  await settled();
  assert.deepEqual(w.tab.asked, []);
});

test('live source: it reads when somebody looks, and the snapshot stays the same object until the next read', async (t) => {
  const w = page(t);
  await w.signedIn();
  const first = w.source.getSnapshot()!;
  assert.deepEqual([first.kind, first.readAt, Object.keys(first.apps).length, w.drawn, w.reads()], ['live', '2026-12-23T10:00:00.000Z', 7, 1, 1]);
  assert.deepEqual(w.source.getViewer!(), { id: 1, login: 'mona', name: 'Mona Lisa' });
  await w.pass(59_999);
  assert.equal(w.source.getSnapshot(), first);
  await w.pass(1);
  assert.deepEqual([w.source.getSnapshot()!.readAt, w.drawn, w.reads()], ['2026-12-23T10:01:00.000Z', 2, 2]);
});

test('live source: a hidden page does not read, and one that is shown again reads only when a minute is over', async (t) => {
  const w = page(t);
  await w.signedIn();
  await w.pass(30_000);
  await w.show(false);
  await w.show(true);
  assert.equal(w.reads(), 1);
  await w.pass(30_000);
  assert.equal(w.reads(), 2);
  await w.show(false);
  await w.pass(600_000);
  assert.equal(w.reads(), 2);
  await w.show(true);
  assert.equal(w.reads(), 3);
  await w.pass(60_000);
  assert.equal(w.reads(), 4, 'and goes on every minute, once');
});

test('live source: a person who asks gets a read at most every 5 seconds, and there is one at a time', async (t) => {
  const w = page(t);
  await w.signedIn();
  w.source.refresh();
  w.source.refresh();
  await w.pass(4_999);
  assert.equal(w.reads(), 1);
  await w.pass(1);
  assert.equal(w.reads(), 2);
  await w.pass(5_000);
  w.source.refresh();
  await settled();
  assert.equal(w.reads(), 3);

  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  w.github.instead = (what) => (what.endsWith('BoardFile') ? wait : undefined);
  await w.pass(60_000);
  assert.equal(w.reads(), 4);
  w.source.refresh();
  await w.pass(90_000);
  w.source.refresh();
  assert.equal(w.reads(), 4, 'one read at a time');
  go();
  await settled();
  assert.equal(w.reads(), 5, 'who asked in between gets a fresh one');
});

test('live source: below 1,000 requests it reads every 5 minutes and says so, but a person who asks gets a read', async (t) => {
  for (const counter of ['core', 'graphql'] as const) await t.test(counter, async (t) => {
    const w = page(t);
    const said = () => w.source.getSnapshot()!.gaps.filter((g) => g.what === 'limit').map((g) => g.text);
    w.github.resets = w.clock.now + 20 * 60_000;
    w.github.left[counter] = 900;
    await w.signedIn();
    assert.deepEqual(said(), ['Few requests to GitHub are left for your account this hour, so the board reads every 5 minutes instead of every minute. Other tabs and tools that use GitHub count too.']);
    await w.pass(299_999);
    assert.equal(w.reads(), 1);
    await w.pass(1);
    assert.equal(w.reads(), 2);
    await w.show(false);
    await w.pass(60_000);
    await w.show(true);
    assert.equal(w.reads(), 2, 'also when it is shown again');
    w.source.refresh();
    await settled();
    assert.equal(w.reads(), 3);
    // Somebody asks while a read is open: the next one begins 5 seconds after that one did.
    let go = () => {};
    const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
    w.github.instead = (what) => (what.endsWith('BoardFile') ? wait : undefined);
    await w.pass(5_000);
    w.source.refresh();
    await settled();
    w.source.refresh();
    go();
    await settled();
    assert.equal(w.reads(), 4);
    await w.pass(5_000);
    assert.equal(w.reads(), 5);
    w.github.left[counter] = 5000;
    await w.pass(20 * 60_000);
    assert.deepEqual([w.reads(), said()], [6, []]);
    await w.pass(60_000);
    assert.equal(w.reads(), 7, 'every minute again');
  });
});

test('live source: with few requests left a person who asked is not forgotten, and a failed read is tried again after a minute', async (t) => {
  const w = page(t);
  w.github.left.graphql = 900;
  await w.signedIn();
  await w.pass(1_000);
  w.source.refresh();
  await w.show(false);
  await w.show(true);
  await w.pass(4_000);
  assert.equal(w.reads(), 2, 'looking away does not take the question back');
  w.github.instead = (what) => (what.endsWith('BoardFile') ? new Response('', { status: 502 }) : undefined);
  await w.pass(300_000);
  assert.deepEqual([w.reads(), code(w)], [3, 'github-down']);
  w.github.instead = () => undefined;
  await w.pass(60_000);
  assert.deepEqual([w.reads(), code(w)], [4, undefined]);
  await w.pass(60_000);
  assert.equal(w.reads(), 4);
});

test('live source: a failed read keeps the old snapshot and says why, until one works again', async (t) => {
  const w = page(t);
  await w.signedIn();
  const old = w.source.getSnapshot();
  for (const [answer, expected] of [[() => new Response('', { status: 429, headers: { 'retry-after': '60' } }), 'github-limit'], [() => { throw new TypeError('ghu_must_not_leak'); }, 'github-down'], [() => Response.json({ data: 7 }), 'github-down'], [() => Response.json({ data: { repository: { ref: { target: { file: { object: { text: '{}' } } } } } } }), 'bad-config']] as const) {
    w.github.instead = answer;
    await w.pass(60_000);
    assert.deepEqual([w.source.getSnapshot() === old, code(w)], [true, expected]);
    assert.doesNotMatch(JSON.stringify(w.source.getProblem()), /must_not_leak/);
  }
  w.github.instead = () => undefined;
  await w.pass(60_000);
  assert.deepEqual([w.source.getSnapshot()!.readAt, w.source.getProblem()], ['2026-12-23T10:05:00.000Z', null]);
});

test('live source: a mistake of ours in a read is a problem in our words', async (t) => {
  const w = page(t);
  w.github.instead = (what) => (what.endsWith('Versions') ? Response.json({ data: { repository: { ref: { target: { oid: 'x', f0: 7 } } } } }) : undefined);
  await w.signedIn();
  assert.deepEqual([code(w), w.source.getSnapshot()], ['github-down', null]);
});

test('live source: it stops when nobody looks any more, and two who look do not read twice', async (t) => {
  const w = page(t);
  const first = await w.signedIn();
  const second = w.source.subscribe(() => {});
  await settled();
  assert.equal(w.reads(), 1);
  first();
  await w.pass(60_000);
  assert.equal(w.reads(), 2);
  second();
  await w.pass(600_000);
  await w.show(true);
  assert.equal(w.reads(), 2);
  // React subscribes, leaves and subscribes again while it starts in development.
  w.source.subscribe(() => {})();
  w.source.subscribe(() => {});
  await settled();
  assert.equal(w.reads(), 3);
});

test('live source: a board that is gone or hidden takes the old data with it', async (t) => {
  const w = page(t);
  await w.signedIn();
  w.github.people.mona!.hidden.add(INFRA);
  await w.pass(60_000);
  assert.deepEqual([w.source.getSnapshot(), code(w), w.source.getViewer!()?.login], [null, 'no-board', 'mona']);
  w.github.people.mona!.hidden.clear();
  await w.pass(60_000);
  assert.ok(w.source.getSnapshot());
});

test('attack: a link to a hostile board, an address that is refused sends nothing', async (t) => {
  for (const address of ['/?board=../x', '/?board=__proto__/x', `/?board=${INFRA}&branch=refs/pull/7/head`, `/?board=${INFRA}&branch=${'a'.repeat(40)}`, `/?board=${INFRA}&branch=main:x`, `/?board=${INFRA}&branch=a..b`, '/']) {
    await t.test(address, async (t) => {
      const w = page(t, address);
      await w.signedIn();
      w.source.refresh();
      await w.pass(60_000);
      assert.deepEqual([code(w), w.source.getSnapshot(), w.source.board, w.reads()], ['no-board', null, undefined, 0]);
      assert.deepEqual(w.tab.asked, ['GET /api/app', 'POST /api/token', 'GET https://api.github.com/user'], 'only the sign-in');
    });
  }
});

test('live source: the board of a branch says so', async (t) => {
  const w = page(t, `/?board=${INFRA}&branch=trial/release-demo`);
  w.infra.commit({ branch: 'trial/release-demo', files: { [FILE]: JSON.stringify({ ...w.config, title: 'The trial' }) } });
  await w.signedIn();
  assert.deepEqual([w.source.board, w.source.getSnapshot()?.config.title], ['harbor-shop/infra, branch trial/release-demo', 'The trial']);
});

test('live source: what the App cannot reach is asked once and stands before the other gaps', async (t) => {
  const w = page(t);
  w.github.installations = [];
  await w.signedIn();
  await w.pass(60_000);
  await w.pass(60_000);
  assert.equal(w.github.seen.filter((x) => x === 'GET /user/installations').length, 1);
  const { gaps } = w.source.getSnapshot()!;
  assert.deepEqual([gaps[0]!.what, gaps.filter((g) => g.what === 'access').length], ['access', 1]);
});

test('live source: after 8 hours the old data stays, without a token, and nothing is asked any more', async (t) => {
  const w = page(t);
  await w.signedIn();
  await w.pass(4 * HOUR);
  const old = w.source.getSnapshot();
  await w.show(false);
  w.clock.now += 4 * HOUR;
  const asked = w.tab.asked.length;
  await w.show(true);
  assert.deepEqual([w.source.getSnapshot() === old, w.source.getProblem(), w.source.getViewer!()?.login], [true, { code: 'signed-out', text: 'Your sign-in has ended. Sign in again.' }, 'mona']);
  assert.deepEqual([[...w.tab.stored], w.tab.asked.length], [[], asked]);
  const { drawn } = w;
  await w.pass(600_000);
  w.source.refresh();
  await settled();
  assert.deepEqual([w.tab.asked.length, w.drawn], [asked, drawn]);
});

test('live source: a token that GitHub does not accept any more is the end of the sign-in', async (t) => {
  const w = page(t);
  await w.signedIn();
  const old = w.source.getSnapshot();
  w.github.tokens.clear();
  await w.pass(60_000);
  assert.deepEqual([w.source.getSnapshot() === old, code(w), [...w.tab.stored]], [true, 'signed-out', []]);
  const asked = w.tab.asked.length;
  await w.pass(600_000);
  assert.equal(w.tab.asked.length, asked);
});

test('attack: the next person in the same tab, after a sign-out nothing is left, also when an answer is late', async (t) => {
  const w = page(t);
  await w.signedIn();
  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  w.github.instead = (what) => (what.endsWith('BoardFile') ? wait : undefined);
  await w.pass(60_000);
  let atOnce: unknown;
  const real = w.tab.instead;
  w.tab.instead = (what) => { if (what.endsWith('/api/end')) atOnce = [w.source.getSnapshot(), w.source.getViewer!(), [...w.tab.stored]]; return real(what); };
  const leaving = w.source.signOut!();
  assert.deepEqual(atOnce, [null, null, []], 'storage, memory and page before the request');
  await settled();
  await leaving;
  w.github.instead = () => undefined;
  go();
  await settled();
  await w.pass(600_000);
  assert.deepEqual([w.source.getSnapshot(), w.source.getViewer!(), w.source.getProblem(), w.github.tokens.size], [null, null, { code: 'signed-out', text: 'You are signed out.' }, 0]);
});

test('attack: the next person in the same tab, a read that was going on ends with the sign-out', async (t) => {
  const w = page(t);
  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  w.github.instead = (what) => (what.endsWith('Versions') ? wait : undefined);
  await w.signedIn();
  w.tab.instead = (what) => { if (what.endsWith('/api/end')) throw new TypeError('fetch failed'); return undefined; };
  await w.source.signOut!();
  const asked = w.tab.asked.length;
  go();
  await settled();
  assert.equal(w.tab.asked.length, asked, 'the token still works, and nobody uses it');
});

test('live source: a sign-out that GitHub did not confirm says when the token ends', async (t) => {
  const w = page(t);
  await w.signedIn();
  w.tab.instead = (what) => { if (what.endsWith('/api/end')) throw new TypeError('fetch failed'); return undefined; };
  await w.source.signOut!();
  const end = new Date(w.clock.now + 8 * HOUR).toTimeString().slice(0, 5);
  assert.deepEqual(w.source.getProblem(), { code: 'signed-out', text: `Signed out here. The token ends by itself at ${end}.` });
  assert.deepEqual([...w.tab.stored], []);
});

test('attack: the next person in the same tab, the page is empty before the browser leaves for GitHub', async (t) => {
  const w = page(t);
  await w.signedIn();
  await w.show(false);
  w.clock.now += 8 * HOUR;
  await w.show(true);
  assert.ok(w.source.getSnapshot(), 'the old data is still there');
  const { assign } = w.tab.location;
  let left: unknown;
  w.tab.location.assign = (to) => { left = [w.source.getSnapshot(), w.source.getViewer!()]; assign(to); };
  await w.source.signIn!();
  assert.deepEqual(left, [null, null]);
  assert.match(w.tab.went.at(-1)!, /^https:\/\/github\.com\/login\/oauth\/authorize\?/);
});

test('live source: a sign-in that cannot start says why and keeps the old data', async (t) => {
  const w = page(t);
  await w.load();
  w.tab.instead = () => Response.json({ error: 'not-set-up' }, { status: 503 });
  await w.source.signIn!();
  assert.deepEqual([code(w), w.source.getProblem()!.text, w.tab.went], ['signed-out', 'Nobody can sign in here yet. Whoever runs the page has to add the settings of its GitHub App.', []]);
});

test('live source: a sign-in that failed is told', async (t) => {
  const w = page(t, '/?error=access_denied&state=x');
  await w.load();
  assert.match(w.source.getProblem()!.text, /^This sign-in was not started in this tab/);
});

test('live source: a refused sign-in says nothing to somebody who is still signed in', async (t) => {
  const w = page(t);
  await w.signedIn();
  assert.equal(await w.tab.open('/?code=his&state=his'), 'start-again');
  await w.load();
  assert.deepEqual([w.source.getViewer!()?.login, w.source.getProblem()!.text], ['mona', 'Which board do you want to open? Name the repository that has its file.']);
});

test('live source: nothing can be released yet', async (t) => {
  const w = page(t);
  await w.signedIn();
  await assert.rejects(w.source.release({ items: [], inOrder: false, block: null }), (e) => e instanceof Refused && e.problem.code === 'not-built');
});
