// The list of boards after the sign-in, and what the browser keeps of it. Each line of docs/tasks/11-find-boards.md is a test here or
// in test/browser/boards.spec.ts.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { FoundRepo } from '../src/contract.ts';
import { createKept } from '../src/live/kept.ts';
import { TOO_LONG } from './fake-github.ts';
import { harborShop, INFRA, readyShop } from './fixtures/harbor-shop.ts';
import { FILE, HOUR, page as open, settled, tabs } from './live-page.ts';

const DAY = 24 * HOUR;
const installation = (id: number, login: string, more = {}) => ({ id, account: { login }, suspended_at: null, permissions: {}, ...more });
const page = (t: TestContext, address = '/') => open(t, address);
type Tab = ReturnType<typeof page>;
const boards = (w: Tab) => w.source.getBoards!();
const problem = (w: Tab) => w.source.getProblem();
const repos = (w: Tab) => Object.fromEntries((boards(w)?.accounts ?? []).flatMap((a) => a.repos).map(({ repo, file, title }) => [repo, title === undefined ? file : `${file}: ${title}`]));
const accounts = (w: Tab) => boards(w)?.accounts?.map((a) => `${a.name} ${a.state} ${a.repos.length}`);
const entry = (w: Tab) => JSON.parse(w.shared.get('boards') ?? 'null');
/** Everything asked at GitHub since the last call, without the sign-in. */
const asked = (w: Pick<Tab, 'github'>) => w.github.seen.splice(0).filter((x) => !/^(POST \/login|GET \/user$|DELETE)/.test(x));
const put = (w: Tab, repo: string, text: unknown) => w.github.repo(repo).commit({ files: { [FILE]: typeof text === 'string' ? text : JSON.stringify(text) } });
/** A file for a repository, with a title of its own. */
const fileOf = (w: Tab, repo: string, title: string) => {
  const other = JSON.parse(JSON.stringify(w.config).replaceAll(INFRA, repo).replaceAll('harbor-shop/', `${repo.split('/')[0]}/`));
  return { ...other, title };
};
const hold = () => { let go = () => {}; const wait = new Promise<undefined>((done) => { go = () => done(undefined); }); return { wait, go: async () => { go(); await settled(); } }; };
const again = async (w: Tab) => { w.source.refresh(); await settled(); };

test('boards: under each account its repositories, and which have a board', async (t) => {
  const w = page(t);
  w.github.installations.push(installation(8, 'mona'));
  put(w, 'mona/tools', fileOf(w, 'mona/tools', 'Tools of Mona'));
  w.github.repo('mona/empty');
  await w.signedIn();
  assert.deepEqual(accounts(w), ['harbor-shop whole 2', 'mona whole 2']);
  assert.deepEqual(repos(w), { [INFRA]: 'board: Harbor Shop', 'harbor-shop/shop': 'none', 'mona/empty': 'none', 'mona/tools': 'board: Tools of Mona' });
  assert.deepEqual([problem(w), boards(w)!.reading, boards(w)!.readAt, boards(w)!.install], [null, false, '2026-12-23T10:00:00.000Z', 'https://github.com/apps/harbor-shop-releases/installations/new']);
  assert.deepEqual(asked(w), ['GET /user/installations', 'GET /user/installations/7/repositories', 'GET /user/installations/8/repositories', 'POST /graphql BoardFiles']);
});

test('boards: a single board is not opened by itself', async (t) => {
  const w = page(t);
  await w.signedIn();
  assert.equal(Object.values(repos(w)).filter((x) => x.startsWith('board')).length, 1);
  assert.deepEqual([w.source.getSnapshot(), w.source.board, w.reads()], [null, undefined, 0]);
});

test('boards: 100 repositories of one account cost at most 4 requests plus the installations, and nothing more until somebody asks', async (t) => {
  const w = page(t);
  for (let i = 0; i < 98; i++) w.github.repo(`harbor-shop/r${i}`);
  await w.signedIn();
  assert.deepEqual(accounts(w), ['harbor-shop whole 100']);
  assert.deepEqual(asked(w), ['GET /user/installations', 'GET /user/installations/7/repositories', 'POST /graphql BoardFiles', 'POST /graphql BoardFiles']);
  await w.pass(10 * 60_000);
  await w.show(false);
  await w.show(true);
  assert.deepEqual(asked(w), []);
  await again(w);
  assert.equal(asked(w).length, 4, 'at once');
});

test('boards: all pages of the installations and of their repositories, and two requests for files at a time', async (t) => {
  const w = page(t);
  w.github.installations = Array.from({ length: 103 }, (_, i) => installation(i, `account-${i}`, i === 102 ? {} : { suspended_at: '2026-12-01T00:00:00Z' }));
  for (let i = 0; i < 230; i++) w.github.repo(`account-102/r${i}`);
  w.github.busiest = 0;
  await w.signedIn();
  assert.equal(boards(w)!.accounts!.length, 103);
  assert.ok(accounts(w)!.includes('account-102 whole 230'));
  assert.deepEqual(Object.entries(Object.groupBy(asked(w), (x) => x)).map(([x, all]) => [x, all!.length]), [['GET /user/installations', 2], ['GET /user/installations/102/repositories', 3], ['POST /graphql BoardFiles', 5]]);
  assert.equal(w.github.busiest, 2);
});

test('boards: more than 1,000 repositories, the search stops and the accounts say that they are not whole', async (t) => {
  const w = page(t);
  w.github.installations.push(installation(8, 'other'), installation(9, 'third'));
  for (let i = 0; i < 700; i++) { w.github.repo(`harbor-shop/r${i}`); w.github.repo(`other/r${i}`); }
  await w.signedIn();
  assert.deepEqual(accounts(w), ['harbor-shop whole 702', 'other part 298', 'third part 0']);
  assert.equal(problem(w), null);
});

test('boards: no installation', async (t) => {
  const w = page(t);
  w.github.installations = [];
  await w.signedIn();
  assert.deepEqual([boards(w)!.accounts, problem(w), asked(w)], [[], null, ['GET /user/installations']]);
});

test('boards: a paused installation says so, and nothing is asked about it', async (t) => {
  const w = page(t);
  w.github.installations = [installation(7, 'harbor-shop', { suspended_at: '2026-12-01T00:00:00Z' })];
  await w.signedIn();
  assert.deepEqual([accounts(w), asked(w)], [['harbor-shop paused 0'], ['GET /user/installations']]);
});

test('boards: a file with mistakes, too long, cut off or a folder is not a board, and not "no board file"', async (t) => {
  const w = page(t);
  for (const [name, text] of Object.entries({ json: '{ oops', long: `"${'x'.repeat(70_000)}"`, cut: `{}${TOO_LONG}`, foreign: w.config, empty: '' })) put(w, `harbor-shop/${name}`, text);
  await w.signedIn();
  assert.deepEqual(repos(w), { 'harbor-shop/cut': 'mistakes', 'harbor-shop/empty': 'mistakes', 'harbor-shop/foreign': 'mistakes', [INFRA]: 'board: Harbor Shop', 'harbor-shop/json': 'mistakes', 'harbor-shop/long': 'mistakes', 'harbor-shop/shop': 'none' });
});

test('boards: a repository whose file could not be read is never "no board file", and does not spoil the others', async (t) => {
  const w = page(t);
  const answer = (data: unknown, errors?: unknown) => { w.github.instead = (what) => (what.endsWith('BoardFiles') ? Response.json({ data, errors }) : undefined); };
  const none = { object: null };
  for (const [nodes, errors, expected] of [
    [[null, none], [{ type: 'NOT_FOUND', path: ['nodes', 0] }], ['unknown', 'none']],
    [[none, none], [{ type: 'FORBIDDEN', path: ['nodes', 1, 'object'] }], ['none', 'unknown']],
    [[null, none], undefined, ['unknown', 'none']],
    [[{}, none], undefined, ['unknown', 'none']],
    [[none], undefined, ['none', 'unknown']],
    [[none, none], [{ type: 'INTERNAL' }], ['unknown', 'unknown']],
    [[none, none], [{ path: ['nodes'] }], ['unknown', 'unknown']],
    [null, [{ path: ['nodes', 0] }], ['unknown', 'unknown']],
  ] as const) {
    answer({ nodes }, errors);
    await w.signedIn();
    // The fake names the repositories in the order in which they were made.
    assert.deepEqual([repos(w)[INFRA], repos(w)['harbor-shop/shop']], expected, JSON.stringify([nodes, errors]));
    await w.source.signOut!(); // so that no older list is kept
  }
});

test('boards: a repository that is deleted while the page reads stays unknown', async (t) => {
  const w = page(t);
  w.github.instead = (what) => { if (what.endsWith('BoardFiles')) delete w.github.repos['harbor-shop/shop']; return undefined; };
  await w.signedIn();
  assert.deepEqual([repos(w), problem(w)], [{ [INFRA]: 'board: Harbor Shop', 'harbor-shop/shop': 'unknown' }, null]);
});

test('boards: a partial first read shows what was read, says what is missing and is not kept', async (t) => {
  const w = page(t);
  w.github.installations.push(installation(8, 'other'), installation(9, 'gone'));
  w.github.repo('other/x');
  w.github.instead = (what) => (what.includes('/8/') ? new Response('', { status: 502 }) : what.includes('/9/') ? Response.json({}, { status: 404 }) : undefined);
  await w.signedIn();
  assert.deepEqual([accounts(w), problem(w)?.code, entry(w).list], [['gone part 0', 'harbor-shop whole 2', 'other part 0'], 'github-down', null]);
  // A clear no for one account is an answer, and that list is kept.
  w.github.instead = (what) => (what.includes('/9/') ? Response.json({}, { status: 404 }) : undefined);
  await again(w);
  assert.deepEqual([accounts(w), problem(w), entry(w).list.accounts.length], [['gone part 0', 'harbor-shop whole 2', 'other whole 1'], null, 3]);
});

test('boards: a first read that fails says why, and knows nothing', async (t) => {
  for (const [answer, code] of [[() => new Response('', { status: 502 }), 'github-down'], [() => new Response('', { status: 429, headers: { 'retry-after': '60' } }), 'github-limit'], [() => Response.json({}), 'github-down'], [() => Response.json({ total_count: 1, installations: [] }), 'github-down']] as const) {
    await t.test(code, async (t) => {
      const w = page(t);
      w.github.instead = (what) => (what.endsWith('installations') ? answer() : undefined);
      await w.signedIn();
      assert.deepEqual([problem(w)?.code, boards(w)!.accounts, boards(w)!.readAt, boards(w)!.reading, entry(w).list], [code, null, null, false, null]);
    });
  }
});

test('boards: a hostile title becomes one short line without signs that nobody sees, and it can be kept', async (t) => {
  const w = page(t);
  const evil = `<img src=x onerror=alert(1)>\u202e\u2066\n\u0000 ${'😀'.repeat(5000)}`;
  put(w, INFRA, { ...w.config, title: evil });
  await w.signedIn();
  const [{ title } = {}] = boards(w)!.accounts![0]!.repos as FoundRepo[];
  assert.match(title!, /^<img src=x onerror=alert\(1\)> 😀+…$/u);
  assert.equal([...title!].length, 201);
  const shown = boards(w)!.accounts;
  await w.load();
  assert.deepEqual(boards(w)!.accounts, shown, 'from the storage too');
});

// ---- what the browser keeps

test('kept: exactly names, whether there is a board, its title, the recent boards and times', async (t) => {
  const w = page(t);
  w.github.installations.push(installation(8, 'asleep', { suspended_at: '2026-12-01T00:00:00Z' }));
  await w.signedIn();
  await w.tab.open(`/?board=${INFRA}`);
  await w.load();
  const at = w.clock.now;
  assert.deepEqual([...w.shared.keys()], ['boards']);
  assert.deepEqual(entry(w), {
    person: 1, at,
    list: { at, accounts: [{ name: 'asleep', state: 'part', repos: [] }, { name: 'harbor-shop', state: 'whole', repos: [{ repo: INFRA, file: 'board', title: 'Harbor Shop' }, { repo: 'harbor-shop/shop', file: 'none' }] }] },
    recent: [{ repo: INFRA, branch: null, title: 'Harbor Shop', at }],
  });
  assert.doesNotMatch(w.shared.get('boards')!, /ghu_|must|mona|Mona|[0-9a-f]{40}/);
});

test('kept: the list is there at once with its age, the fresh answer replaces it', async (t) => {
  const w = page(t);
  await w.signedIn();
  w.clock.now += 3 * HOUR;
  const { wait, go } = hold();
  w.github.instead = (what) => (what === 'GET /user/installations' ? wait : undefined);
  w.github.repo('harbor-shop/new');
  await w.load();
  assert.deepEqual([accounts(w), boards(w)!.readAt, boards(w)!.reading], [['harbor-shop whole 2'], '2026-12-23T10:00:00.000Z', true]);
  await go();
  assert.deepEqual([accounts(w), boards(w)!.readAt, boards(w)!.reading], [['harbor-shop whole 3'], '2026-12-23T13:00:00.000Z', false]);
  assert.equal(entry(w).list.accounts[0].repos.length, 3);
});

test('kept: when the fresh read fails, also in a part, the old list stays and says so', async (t) => {
  const w = page(t);
  await w.signedIn();
  const old = [boards(w)!.accounts, w.shared.get('boards')];
  w.clock.now += HOUR;
  for (const part of ['/user/installations', '/repositories', 'BoardFiles']) {
    w.github.instead = (what) => (what.endsWith(part) ? new Response('', { status: 502 }) : undefined);
    await w.load();
    assert.deepEqual([boards(w)!.accounts, boards(w)!.readAt, boards(w)!.reading, problem(w)?.code, w.shared.get('boards')], [old[0], '2026-12-23T10:00:00.000Z', false, 'github-down', old[1]], part);
  }
  w.github.instead = () => undefined;
  await again(w);
  assert.deepEqual([boards(w)!.readAt, problem(w)], ['2026-12-23T11:00:00.000Z', null]);
});

test('kept: signing out deletes it, and Back after that finds nothing', async (t) => {
  const w = page(t);
  await w.signedIn();
  assert.ok(entry(w).list);
  await w.source.signOut!();
  assert.deepEqual([w.shared.size, boards(w)], [0, null]);
  await w.load(); // as Back does
  assert.deepEqual([w.shared.size, boards(w), problem(w)!.code], [0, null, 'signed-out']);
});

test('kept: a page that the browser brought back signs out and deletes it too', async (t) => {
  const w = page(t);
  await w.signedIn();
  w.tab.signIn.cameBack();
  assert.equal(w.shared.size, 0);
});

test('kept: another person never sees it, also not for a moment, and their sign-in deletes it', async (t) => {
  const w = page(t);
  await w.signedIn();
  w.github.tokens.clear(); // 401, so nobody signed out
  await again(w);
  assert.deepEqual([problem(w)!.code, boards(w)], ['signed-out', null]);
  assert.ok(entry(w).list, 'it may stay for the same person');
  await w.load();
  assert.deepEqual([boards(w), problem(w)!.code], [null, 'signed-out'], 'and is not shown to nobody');
  w.github.people.hubert!.hidden.add('harbor-shop');
  w.github.instead = (what) => (what === 'GET /user/installations' ? hold().wait : undefined);
  await w.signedIn('hubert');
  assert.deepEqual([boards(w)!.accounts, boards(w)!.recent, entry(w)], [null, [], { person: 2, at: w.clock.now, list: null, recent: [] }]);
});

test('kept: after a 401 the same person has it at once', async (t) => {
  const w = page(t);
  await w.signedIn();
  w.github.tokens.clear();
  await again(w);
  w.github.instead = (what) => (what === 'GET /user/installations' ? hold().wait : undefined);
  await w.signedIn();
  assert.deepEqual(accounts(w), ['harbor-shop whole 2']);
});

test('kept: two tabs, one signs out while the other is still reading, and its late answer does not write the entry again', async (t) => {
  const tab = tabs(t, harborShop());
  const [a, b] = [tab('/'), tab('/')];
  await a.signedIn();
  await b.signedIn();
  const { wait, go } = hold();
  a.github.instead = (what) => (what.endsWith('BoardFiles') ? wait : undefined);
  await again(a);
  assert.equal(boards(a)!.reading, true);
  await b.source.signOut!();
  assert.equal(a.shared.size, 0);
  await go();
  assert.deepEqual([boards(a)!.reading, problem(a), a.shared.size], [false, null, 0], 'it still shows its answer, and keeps nothing');
  await again(a);
  await a.tab.open(`/?board=${INFRA}`);
  await a.load();
  assert.deepEqual([a.source.getSnapshot()?.config.title, a.shared.size], ['Harbor Shop', 0], 'nor a recent board');
  // The next person begins an entry of their own, and the first tab does not touch it.
  await b.signedIn('hubert');
  await a.tab.open('/');
  await a.load();
  assert.deepEqual([entry(a).person, accounts(a)], [2, ['harbor-shop whole 2']]);
});

test('kept: a late answer after a sign-out in the same tab is thrown away', async (t) => {
  const w = page(t);
  const { wait, go } = hold();
  w.github.instead = (what) => (what.endsWith('BoardFiles') ? wait : undefined);
  await w.signedIn();
  await w.source.signOut!();
  await go();
  assert.deepEqual([boards(w), w.shared.size, problem(w)!.text], [null, 0, 'You are signed out.']);
});

test('kept: 7 days, for the list and for each recent board', async (t) => {
  const w = page(t);
  await w.signedIn();
  await w.tab.open(`/?board=${INFRA}`);
  await w.load();
  const kept = (after: number) => { const shared = new Map(w.shared); const k = createKept({ storage: { getItem: (x) => shared.get(x) ?? null, setItem: (x, v) => { shared.set(x, v); }, removeItem: (x) => { shared.delete(x); } }, now: () => w.clock.now + after }); return { of: k.of(1), left: shared.size }; };
  assert.ok(kept(7 * DAY - 1).of?.list);
  assert.deepEqual(kept(7 * DAY), { of: null, left: 0 }, 'gone from the storage, also when nobody is signed in');
  w.clock.now += 6 * DAY;
  await w.signedIn(); // only the recent board is opened again
  const { recent, list } = entry(w);
  assert.ok(list.at < w.clock.now && recent.length === 1);
  w.clock.now += 2 * DAY;
  await w.tab.open('/?error=x');
  assert.deepEqual([entry(w).list, entry(w).recent.length], [null, 1]);
});

test('kept: what is wrong in the storage is deleted and ignored', async (t) => {
  const w = page(t);
  await w.signedIn();
  await w.tab.open(`/?board=${INFRA}`);
  await w.load();
  const good = w.shared.get('boards')!;
  const kept = (raw: string) => { w.shared.set('boards', raw); return createKept({ storage: { getItem: (k) => w.shared.get(k) ?? null, setItem: (k, v) => { w.shared.set(k, v); }, removeItem: (k) => { w.shared.delete(k); } }, now: () => w.clock.now }).of(1); };
  assert.ok(kept(good));
  const change = (how: (e: any) => void) => { const e = JSON.parse(good); how(e); return JSON.stringify(e); };
  const bad: Record<string, string> = {
    'no JSON': '{', null: 'null', list: '[]', text: '"x"',
    'too long': change((e) => { e.more = 'x'.repeat(1_000_001); }),
    'no person': change((e) => { delete e.person; }), 'a person in words': change((e) => { e.person = '1'; }),
    'no time': change((e) => { delete e.at; }), 'a time to come': change((e) => { e.list.at = w.clock.now + 1; }), 'a time to come, recent': change((e) => { e.recent[0].at = 1e300; }),
    'no recent': change((e) => { delete e.recent; }), '11 recent': change((e) => { e.recent = Array(11).fill(e.recent[0]); }),
    'list missing': change((e) => { delete e.list; }), 'accounts missing': change((e) => { delete e.list.accounts; }),
    'too many repositories': change((e) => { e.list.accounts[0].repos = Array(1001).fill(e.list.accounts[0].repos[0]); }),
    'too many accounts': change((e) => { e.list.accounts = Array(1001).fill({ name: 'x', state: 'whole', repos: [] }); }),
    'an unknown state': change((e) => { e.list.accounts[0].state = 'paused'; }), 'an unknown file': change((e) => { e.list.accounts[0].repos[0].file = 'healthy'; }),
    'a repository that leaves its place': change((e) => { e.list.accounts[0].repos[0].repo = '../x'; }), 'a recent one too': change((e) => { e.recent[0].repo = 'https://evil.example/'; }),
    'a long repository': change((e) => { e.recent[0].repo = `a/${'x'.repeat(300)}`; }),
    'a branch that is none': change((e) => { e.recent[0].branch = 'HEAD~1'; }), 'a branch in numbers': change((e) => { e.recent[0].branch = 7; }),
    'a hidden sign in a branch': change((e) => { e.recent[0].branch = 'ma\u200bin'; }),
    'a direction sign in a title': change((e) => { e.list.accounts[0].repos[0].title = 'x\u202ey'; }), 'a long title': change((e) => { e.recent[0].title = 'x'.repeat(202); }),
    'a board without a title': change((e) => { delete e.list.accounts[0].repos[0].title; }), 'a title without a board': change((e) => { e.list.accounts[0].repos[1].title = 'x'; }),
    'a long name': change((e) => { e.list.accounts[0].name = 'x'.repeat(1000); }),
  };
  for (const [name, raw] of Object.entries(bad)) {
    assert.notEqual(raw, good, name);
    assert.deepEqual([kept(raw), w.shared.size], [null, 0], name);
  }
  // What this code does not know is not taken over, and does not stay on the disk.
  assert.doesNotMatch(JSON.stringify(kept(change((e) => { e.token = 'ghu_x'; e.list.accounts[0].repos[0].commit = 'ghu_y'; }))), /ghu/);
  assert.doesNotMatch(w.shared.get('boards')!, /ghu/);
});

test('kept: a storage that is off or full means no cache and nothing else', async (t) => {
  for (const [name, broken] of Object.entries({
    off: { getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('off'); }, removeItem: () => { throw new Error('off'); } },
    full: { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {} },
  })) await t.test(name, () => {
    const kept = createKept({ storage: broken, now: Date.now });
    kept.begin(1);
    kept.found(1, 0, []);
    kept.opened(1, { repo: INFRA, branch: null, title: 'x' });
    assert.equal(kept.of(1), null);
    kept.clear();
  });
  // A full one keeps nothing of the person before either.
  const left = new Map<string, string>();
  let full = false;
  const kept = createKept({ storage: { getItem: (k) => left.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('full'); left.set(k, v); }, removeItem: (k) => { left.delete(k); } }, now: Date.now });
  kept.begin(1);
  full = true;
  kept.begin(2);
  assert.equal(left.size, 0);
});

test('recent: a board that was opened, with its branch, only after its file was read and is valid', async (t) => {
  const w = page(t);
  const visit = async (address: string) => { await w.tab.open(address); await w.load(); };
  w.infra.commit({ branch: 'trial/x', files: { [FILE]: JSON.stringify({ ...w.config, title: 'The trial' }) } });
  w.infra.commit({ branch: 'broken', files: { [FILE]: '{}' } });
  await w.signedIn();
  for (const to of [INFRA, `${INFRA}&branch=trial/x`, `${INFRA}&branch=broken`, `${INFRA}&branch=none`, 'harbor-shop/shop', '../x', 'Harbor-Shop/infra']) await visit(`/?board=${to}`);
  w.github.instead = (what) => (what.endsWith('BoardFile') ? new Response('', { status: 502 }) : undefined);
  await visit(`/?board=${INFRA}&branch=main`);
  await visit('/');
  assert.deepEqual(boards(w)!.recent.map(({ repo, branch, title }) => [repo, branch, title]), [[INFRA, 'trial/x', 'The trial'], [INFRA, null, 'Harbor Shop']]);
});

test('recent: the last 10, newest first, each once', () => {
  let now = 1;
  const left = new Map<string, string>();
  const kept = createKept({ storage: { getItem: (k) => left.get(k) ?? null, setItem: (k, v) => { left.set(k, v); }, removeItem: (k) => { left.delete(k); } }, now: () => now++ });
  kept.begin(1);
  for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 5]) kept.opened(1, { repo: n === 5 ? 'A/r5' : `a/r${n}`, branch: null, title: `${n}` });
  assert.deepEqual(kept.of(1)!.recent.map((r) => r.title), ['5', '11', '10', '9', '8', '7', '6', '4', '3', '2']);
});

test('opening a board reads its file and the rights again, and a start never uses the list', async (t) => {
  const w = tabs(t, readyShop())('/');
  await w.signedIn();
  asked(w);
  w.shared.set('boards', w.shared.get('boards')!.replaceAll('Harbor Shop', 'Old title'));
  await w.tab.open(`/?board=${INFRA}`);
  await w.load();
  assert.equal(w.source.getSnapshot()!.config.title, 'Harbor Shop');
  const seen = asked(w);
  for (const what of ['POST /graphql BoardFile', 'GET /user/installations']) assert.ok(seen.includes(what), what);
  assert.ok(!seen.includes('POST /graphql BoardFiles'), 'and the list is not read');
  w.shared.clear();
  await w.release({ env: 'prod', items: [{ app: 'catalog', from: w.commits.now, to: w.commits.next }], inOrder: false, block: null });
  assert.equal(w.github.dispatched.length, 1);
});

test('a board that the page has left starts nothing any more, also when the approval was on its way', async (t) => {
  const w = tabs(t, readyShop())(`/?board=${INFRA}`);
  await w.signedIn();
  const { wait, go } = hold();
  w.github.instead = (what) => (what.endsWith('BoardFile') ? wait : undefined);
  const request = { env: 'prod', items: [{ app: 'catalog', from: w.commits.now, to: w.commits.next }], inOrder: false, block: null };
  const first = assert.rejects(w.release(request), /Nothing was started/);
  await settled();
  const seen = w.source.getSnapshot()!;
  w.source.close();
  await go();
  await first;
  await assert.rejects(w.source.release(request, seen), /Sign in again/); // the next call of a list with several targets
  assert.deepEqual(w.github.dispatched, []);
});

test('boards: when the sign-in ends the names leave the page, at that moment and when a sleeping tab is shown again', async (t) => {
  const w = page(t);
  await w.signedIn();
  await w.pass(8 * HOUR - 60_001);
  assert.ok(boards(w)!.accounts);
  await w.pass(1);
  assert.deepEqual([boards(w), problem(w)], [null, { code: 'signed-out', text: 'Your sign-in has ended. Sign in again.' }]);
  await w.signedIn();
  await w.show(false);
  w.clock.now += 9 * DAY; // no timer runs while a computer sleeps
  await w.show(true);
  assert.deepEqual([boards(w), problem(w)?.code], [null, 'signed-out']);
});

test('kept: what a tab wrote in the same moment in which another one signed out, or in which another person signed in, goes too', () => {
  const left = new Map<string, string>();
  const kept = createKept({ storage: { getItem: (k) => left.get(k) ?? null, setItem: (k, v) => { left.set(k, v); }, removeItem: (k) => { left.delete(k); } }, now: () => 1 });
  const of = (person: number) => { left.clear(); kept.begin(person); return left.get('boards')!; };
  const [first, second] = [of(1), of(2)];
  const heard = (newValue: string | null, key = 'boards') => { left.set('boards', first); kept.heard({ key, newValue }); return left.has('boards'); };
  assert.equal(heard(null), false);
  assert.equal(heard(second), false);
  kept.begin(1);
  kept.opened(1, { repo: INFRA, branch: null, title: 'x' });
  assert.equal(heard(left.get('boards')!), true, 'another tab of the same person');
  assert.equal(heard(null, 'theme'), true);
});

test('a page that was left asks nothing and keeps nothing any more, whatever still calls it', async (t) => {
  const w = page(t);
  await w.signedIn();
  for (const address of ['/', `/?board=${INFRA}`]) {
    await w.tab.open(address);
    await w.load();
    const before = w.shared.get('boards');
    w.source.close();
    asked(w);
    w.source.refresh();
    await w.pass(120_000);
    assert.deepEqual([asked(w), w.shared.get('boards')], [[], before], address);
  }
});
