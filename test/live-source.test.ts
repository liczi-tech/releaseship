import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type Snapshot, type Source } from '../src/contract.ts';
import { createLiveSource } from '../src/live/source.ts';

const board = (readAt: string) => ({ kind: 'live', readAt }) as Snapshot;
const settled = () => new Promise((done) => setImmediate(done));

/** The source with a page, a clock and a server that the test plays. */
function page(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { document: doc });
  t.after(() => { delete (globalThis as { document?: unknown }).document; });
  const asked: string[] = [];
  const w = {
    asked, drawn: 0,
    answer: (): Response | Promise<Response> => Response.json(board(`read ${asked.length}`)),
    source: createLiveSource({ fetch: async (url): Promise<Response> => { asked.push(String(url)); return w.answer(); } }) as Source,
    show: (visible: boolean) => { doc.hidden = !visible; doc.dispatchEvent(new Event('visibilitychange')); return settled(); },
    pass: (ms: number) => { t.mock.timers.tick(ms); return settled(); },
    open: async () => { const close = w.source.subscribe(() => { w.drawn++; }); await settled(); return close; },
  };
  return w;
}

test('live source: it reads when somebody looks, and the snapshot stays the same object until the next read', async (t) => {
  const w = page(t);
  assert.deepEqual([w.source.getSnapshot(), w.source.getProblem(), w.asked], [null, null, []]);
  await w.open();
  const first = w.source.getSnapshot();
  assert.deepEqual([first?.readAt, w.drawn, w.asked], ['read 1', 1, ['/api/board']]);
  await w.pass(59_999);
  assert.equal(w.source.getSnapshot(), first);
  await w.pass(1);
  assert.deepEqual([w.source.getSnapshot()?.readAt, w.drawn], ['read 2', 2]);
  assert.notEqual(w.source.getSnapshot(), first);
});

test('live source: a hidden page does not ask, and a visible one asks at once', async (t) => {
  const w = page(t);
  await w.open();
  await w.show(false);
  await w.pass(600_000);
  assert.equal(w.asked.length, 1);
  await w.show(true);
  assert.equal(w.asked.length, 2);
  await w.pass(60_000);
  assert.equal(w.asked.length, 3, 'and goes on every minute, once');
});

test('live source: refresh asks for fresh data, also when an older question is still open', async (t) => {
  const w = page(t);
  await w.open();
  w.source.refresh();
  await settled();
  assert.deepEqual(w.asked, ['/api/board', '/api/board?fresh=1']);
  let go = (_: Response) => {};
  w.answer = () => new Promise((done) => { go = done; });
  await w.pass(60_000);
  w.source.refresh();
  w.source.refresh();
  await settled();
  assert.equal(w.asked.length, 3, 'one question at a time');
  w.answer = () => Response.json(board('fresh'));
  go(Response.json(board('old')));
  await settled();
  assert.deepEqual([w.asked.slice(2), w.source.getSnapshot()?.readAt], [['/api/board', '/api/board?fresh=1'], 'fresh']);
});

test('live source: a failed read keeps the old snapshot and says why, until one works again', async (t) => {
  const w = page(t);
  await w.open();
  const old = w.source.getSnapshot();
  const limit = { code: 'github-limit', text: 'Later.' };
  w.answer = () => Response.json({ error: limit }, { status: 502 });
  await w.pass(60_000);
  assert.deepEqual([w.source.getSnapshot() === old, w.source.getProblem(), w.drawn], [true, limit, 2]);
  for (const broken of [() => { throw new TypeError('fetch failed'); }, () => new Response('Not found', { status: 404 }), () => Response.json({}, { status: 500 })]) {
    w.answer = broken;
    await w.pass(60_000);
    assert.deepEqual([w.source.getSnapshot() === old, w.source.getProblem()?.code], [true, 'offline']);
  }
  w.answer = () => Response.json(board('back'));
  await w.pass(60_000);
  assert.deepEqual([w.source.getSnapshot()?.readAt, w.source.getProblem()], ['back', null]);
});

test('live source: it stops when nobody looks any more, and two who look do not ask twice', async (t) => {
  const w = page(t);
  const close = [await w.open(), await w.open()];
  assert.equal(w.asked.length, 1);
  close[0]!();
  await w.pass(60_000);
  assert.equal(w.asked.length, 2);
  close[1]!();
  await w.pass(600_000);
  await w.show(true);
  assert.equal(w.asked.length, 2);
  // React subscribes, leaves and subscribes again while it starts in development.
  w.source.subscribe(() => {})();
  await w.open();
  assert.equal(w.asked.length, 3);
  await w.pass(60_000);
  assert.equal(w.asked.length, 4);
});

test('live source: nothing can be released yet', async (t) => {
  const w = page(t);
  await assert.rejects(w.source.release({ items: [], inOrder: false, block: null }), (e) => e instanceof Refused && e.problem.code === 'not-built');
  assert.deepEqual(w.asked, []);
});
