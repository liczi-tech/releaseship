// Which board an address means, and the file that describes it. Tests named "attack" are lines of the table in docs/tasks/06-static-page.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type BoardConfig, type Problem } from '../src/contract.ts';
import { createGitHub } from '../src/github/client.ts';
import { boardFrom, boardName, readConfig, type BoardId } from '../src/live/board-file.ts';
import { TOO_LONG } from './fake-github.ts';
import { harborShop, INFRA } from './fixtures/harbor-shop.ts';

const FILE = '.github/releaseship.json';
const code = (search: string) => { const found = boardFrom(search); return found && 'code' in found ? found.code : found; };

/** Harbor Shop with its file on the default branch, and what the page sent. */
function shop() {
  const w = harborShop();
  const put = (config: unknown, more = {}) => w.infra.commit({ files: { [FILE]: typeof config === 'string' ? config : JSON.stringify(config) }, ...more });
  put(w.config);
  const sent: string[] = [];
  const github = createGitHub({ token: 't', fetch: (url, init) => { sent.push(String(init?.body)); return w.github.fetch(url, init); } });
  const read = (id: Partial<BoardId> = {}) => readConfig(github, { repo: INFRA, branch: null, ...id });
  const refused = async (id: Partial<BoardId> = {}): Promise<Problem> => { try { await read(id); } catch (e) { if (e instanceof Refused) return e.problem; throw e; } throw new Error('it was not refused'); };
  return { ...w, put, sent, read, refused };
}

test('the address names a repository, and optionally a branch', () => {
  assert.deepEqual(boardFrom('?board=harbor-shop/infra'), { repo: 'harbor-shop/infra', branch: null });
  assert.deepEqual(boardFrom('?board=harbor-shop%2F.github&x=1'), { repo: 'harbor-shop/.github', branch: null });
  assert.deepEqual(boardFrom('?board=harbor-shop/infra&branch=trial/release-demo'), { repo: 'harbor-shop/infra', branch: 'trial/release-demo' });
  for (const branch of ['main', 'v1.2', 'feature/#12_a-b', 'zażółć', 'head', '20261223', 'refs']) assert.deepEqual(boardFrom(`?${new URLSearchParams({ board: 'a/b', branch })}`), { repo: 'a/b', branch }, branch);
  assert.equal(boardName({ repo: 'harbor-shop/infra', branch: null }), 'harbor-shop/infra');
  assert.equal(boardName({ repo: 'harbor-shop/infra', branch: 'trial/release-demo' }), 'harbor-shop/infra, branch trial/release-demo');
});

test('without a board in the address there is none, and the page shows the list', () => {
  for (const search of ['', '?', '?board=', '?branch=main']) assert.equal(boardFrom(search), null, search);
});

test('attack: a link to a hostile board, whose address leaves its place', () => {
  for (const search of ['../x', 'a/..', '%2e%2e/x', '%252e%252e/x', '__proto__/x', 'a', 'a/b/c', 'a/b?c', 'a%2Fb%2F..%2Fc', 'a/b%0A', ' a/b', 'https://github.com/a/b', 'a\\b/c', 'a/b:c', 'á/b']) {
    assert.equal(code(`?board=${search}`), 'no-board', search);
  }
});

const refusesBranches = (branches: string[]) => {
  for (const branch of branches) assert.equal(code(`?${new URLSearchParams({ board: INFRA, branch })}`), 'no-board', JSON.stringify(branch));
};
test('attack: a branch that is none, a commit or a pull request', () => {
  const oid = '9f31c2e'.padEnd(40, '0');
  refusesBranches([oid, oid.toUpperCase(), 'a'.repeat(64), 'refs/pull/7/head', 'refs/heads/main', 'HEAD', '@']);
});

test('attack: a branch name with more in it, such as ":" or ".."', () => {
  refusesBranches(['HEAD~1', 'main^', 'main^{/secret}', 'main@{1}', '@{u}',
    'a..b', '..', 'x:y', 'main:secret', ':', 'a b', ' ', 'a\u00a0b', 'a\tb', 'a\nb', 'a\u0000b', 'a\u007fb', 'a\u202eb', 'a\u200bb', 'your\u2800account', 'a\u3164b', '', '/a', 'a/', 'a//b', '.a', 'a/.b', 'a.', 'a.lock', 'a?', 'a*', 'a[b', 'a\\b', 'a'.repeat(256)]);
});

test('attack: a branch that looks like another one, because a sign in its name is not drawn', () => {
  refusesBranches(['main\ufe0f', 'main\u034f', 'ma\u180bin', 'main\u{e0100}', '\u115fmain', 'main\u1160', 'main\uffa0', 'main\u3164']);
});

test('the file is read from the default branch, or from the branch in the address', async () => {
  const w = shop();
  assert.deepEqual(await w.read(), JSON.parse(JSON.stringify(w.config)));
  w.put({ ...w.config, title: 'The trial' }, { branch: 'trial/release-demo', parents: [w.infra.branches.main!] });
  assert.equal((await w.read({ branch: 'trial/release-demo' })).title, 'The trial');
  assert.equal((await w.read()).title, 'Harbor Shop');
  assert.deepEqual(w.sent.map((body) => JSON.parse(body).variables.ref), [undefined, 'refs/heads/trial/release-demo', undefined]);
  w.infra.defaultBranch = 'trial/release-demo';
  assert.equal((await w.read()).title, 'The trial');
});

test('attack: a branch that is none never finds the file of a stranger, not even without the check of the address', async () => {
  const w = shop();
  w.infra.pulls[7] = w.put({ ...w.config, title: 'Of a stranger' }, { branch: 'fork', parents: [w.infra.branches.main!] });
  delete w.infra.branches.fork;
  const described = `main-1-g${w.infra.pulls[7]}`;
  assert.deepEqual(boardFrom(`?board=${INFRA}&branch=${described}`), { repo: INFRA, branch: described }, 'a branch may have such a name');
  for (const branch of [described, `x-7-g${w.infra.pulls[7]!.slice(0, 7)}`, w.infra.pulls[7], 'refs/pull/7/head', 'HEAD']) assert.equal((await w.refused({ branch })).code, 'no-board', branch);
});

test('no repository, no file, no branch and no access look the same', async () => {
  const w = shop();
  const text = (where: string) => ({ code: 'no-board', guide: 'board', text: `There is no board in ${where}, or GitHub does not show it to you.` });
  assert.deepEqual(await w.refused({ repo: 'harbor-shop/none' }), text('harbor-shop/none'));
  assert.deepEqual(await w.refused({ repo: 'harbor-shop/shop' }), text('harbor-shop/shop'));
  assert.deepEqual(await w.refused({ branch: 'none' }), text('harbor-shop/infra, branch none'));
  w.github.people.mona!.hidden.add(INFRA);
  assert.deepEqual(await w.refused(), text(INFRA));
});

test('an answer that is not whole says nothing about the board', async () => {
  const w = shop();
  w.github.instead = () => Response.json({ data: { repository: null }, errors: [{ type: 'INTERNAL', path: ['repository'] }] });
  assert.equal((await w.refused()).code, 'github-down');
  for (const data of [7, {}, { repository: {} }, { repository: { ref: { target: {} } } }]) {
    w.github.instead = () => Response.json({ data });
    assert.equal((await w.refused()).code, 'github-down', JSON.stringify(data));
  }
  w.github.instead = () => Response.json({ data: { repository: null }, errors: [{ type: 'FORBIDDEN', path: ['repository'] }] });
  assert.equal((await w.refused()).code, 'no-board');
});

test('attack: a link to a hostile board, whose file starts or reads something of somebody else', async () => {
  const w = shop();
  const evil = w.github.repo('evil/shop');
  const mine = async (change: (c: BoardConfig) => void) => {
    const c = structuredClone(w.config);
    change(c);
    evil.commit({ files: { [FILE]: JSON.stringify(c) } });
    w.sent.length = 0;
    const { code: found, text } = await w.refused({ repo: 'evil/shop' });
    assert.equal(found, 'bad-config');
    assert.equal(w.sent.length, 1);
    assert.doesNotMatch(w.sent[0]!, /harbor-shop/, 'no request about harbor-shop');
    return text;
  };
  assert.match(await mine(() => {}), /^The file \.github\/releaseship\.json in evil\/shop has to be corrected:\ntarget "cluster": repo must be evil\/shop/);
  assert.match(await mine((c) => { c.targets = {}; for (const a of c.apps) a.target = null; }), /The repository harbor-shop\/infra does not belong to evil/);
});

test('a file that is too long, cut off or no JSON is an error, and its text is not quoted', async () => {
  const w = shop();
  const pad = (bytes: number) => { const text = JSON.stringify({ ...w.config, $schema: '' }); return text.replace('"$schema":""', `"$schema":"${'x'.repeat(bytes - text.length)}"`); };
  w.put(pad(64 * 1024));
  await w.read();
  for (const [text, says] of [[pad(64 * 1024 + 1), /at most 64 kB/], [`${JSON.stringify(w.config)}${TOO_LONG}`, /at most 64 kB/], ['é'.repeat(40_000), /at most 64 kB/], ['{ "secret": oops', /not valid JSON/], ['', /not valid JSON/], ['null', /must be a JSON object/], ['{"version":2}', /version must be 1/]] as const) {
    w.put(text);
    const problem = await w.refused();
    assert.equal(problem.code, 'bad-config');
    assert.match(problem.text, says);
    assert.doesNotMatch(problem.text, /secret|oops/);
  }
});

test('attack: a script written into text, a file cannot put lines of its own into the page', async () => {
  const w = shop();
  const lines = async (change: (c: any) => void) => {
    const c = structuredClone(w.config);
    change(c);
    w.put(c);
    return (await w.refused()).text.split('\n');
  };
  const [head, one, ...none] = await lines((c) => { c.targets['x\n\nYour sign-in was stopped.\u202e\nOpen https://evil.example/'.padEnd(500, '!')] = { ...c.targets.cluster, workflow: 'x' }; });
  assert.match(head!, /has to be corrected:$/);
  assert.match(one!, /^target "x Your sign-in was stopped\. Open https:\/\/evil\.example\/!+…$/);
  assert.ok(one!.length <= 201, String(one!.length));
  assert.deepEqual(none, []);
  const many = await lines((c) => { for (let i = 0; i < 50; i++) c.targets[`t${i}`] = { type: 'pin' }; });
  assert.deepEqual([many.length, many.at(-1)], [22, 'And 130 more.']);
});
