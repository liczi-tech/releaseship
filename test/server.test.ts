import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Snapshot } from '../src/contract.ts';
import { createApi } from '../server/api.ts';
import { createGitHub } from '../src/github/client.ts';
import { startServer } from '../server/local.ts';
import { harborShop } from './fixtures/harbor-shop.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const HEADERS = await readFile(join(ROOT, 'public/_headers'), 'utf8');

interface Answer { status: number | undefined; headers: IncomingHttpHeaders; body: string }
/** `fetch` tidies the path and does not let a test set `Host`, so the requests are made by hand. Null leaves it out. */
const ask = (port: number, path: string, { method = 'GET', host = `127.0.0.1:${port}` as string | null } = {}) => new Promise<Answer>((done, fail) => {
  request({ host: '127.0.0.1', port, path, method, agent: false, setHost: false, headers: host === null ? {} : { Host: host } }, (res) => {
    let body = '';
    res.on('data', (part) => { body += part; }).on('end', () => done({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', fail).end();
});
const problem = ({ status, body }: Answer) => [status, JSON.parse(body).error.code];

async function folder(t: TestContext) {
  const top = await mkdtemp(join(tmpdir(), 'releaseship-'));
  t.after(() => rm(top, { recursive: true }));
  return top;
}
/** A built page: one file, and the real security headers. */
async function page(top: string) {
  const site = join(top, 'dist/app');
  await mkdir(site, { recursive: true });
  await writeFile(join(site, '_headers'), HEADERS);
  await writeFile(join(site, 'index.html'), '<main></main>');
  await writeFile(join(top, 'secret'), 'secret');
  return site;
}
/** The real server on a free port, with Harbor Shop behind it. */
async function started(t: TestContext) {
  const { github, config } = harborShop();
  const clock = { now: Date.parse('2026-12-23T10:00:00Z') };
  const server = await startServer({ config, github: createGitHub({ token: 't', fetch: github.fetch }), folder: await page(await folder(t)), port: 0, dryRun: false, now: () => clock.now });
  t.after(() => server.close());
  const { port, address } = server.address() as AddressInfo;
  return { github, clock, port, address, get: (path: string, options = {}) => ask(port, path, options) };
}

test('the server listens on 127.0.0.1 and serves the page and the board with the security headers', async (t) => {
  const { get, address } = await started(t);
  assert.equal(address, '127.0.0.1');
  const [home, board] = [await get('/'), await get('/api/board')];
  assert.deepEqual([home.status, home.body, home.headers['content-type']], [200, '<main></main>', 'text/html; charset=utf-8']);
  assert.equal(board.status, 200);
  const snapshot: Snapshot = JSON.parse(board.body);
  assert.deepEqual([snapshot.kind, snapshot.readAt, Object.keys(snapshot.apps).length], ['live', '2026-12-23T10:00:00.000Z', 7]);
  assert.deepEqual([board.headers['cache-control'], board.headers['cross-origin-resource-policy'], board.headers['content-type']], ['no-store', 'same-origin', 'application/json']);
  for (const { headers } of [home, board, await get('/api/nothing'), await get('/', { host: 'example.com' })]) {
    assert.match(headers['content-security-policy'] as string, /default-src 'none'/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['access-control-allow-origin'], undefined);
  }
  const head = await get('/', { method: 'HEAD' });
  assert.deepEqual([head.status, head.body], [200, '']);
});

for (const [name, host] of [['a wrong Host', 'example.com'], ['a missing Host', null], ['localhost', 'localhost:PORT'], ['the right address without the port', '127.0.0.1'], ['another port', '127.0.0.1:1']] as const) {
  test(`refused: ${name} is 403 wrong-host, for files and for the API`, async (t) => {
    const { get, port, github } = await started(t);
    for (const [path, method] of [['/', 'GET'], ['/api/board', 'GET'], ['/nothing', 'GET'], ['/api/board', 'POST']] as const) {
      const answer = await get(path, { method, host: host?.replace('PORT', String(port)) ?? null });
      assert.deepEqual(problem(answer), [403, 'wrong-host'], path);
      assert.match(answer.body, new RegExp(`http://127\\.0\\.0\\.1:${port}/`));
    }
    assert.deepEqual(github.seen, []);
  });
}

test('refused: ".." in a path does not leave the folder', async (t) => {
  const { get } = await started(t);
  for (const path of ['/../../secret', '/%2e%2e/%2e%2e/secret', '/..%2f..%2fsecret', '/%', '/%00']) assert.deepEqual(problem(await get(path)), [404, 'not-found'], path);
});

test('refused: POST /api/board, and any other method, is 405 not-allowed', async (t) => {
  const { get, github } = await started(t);
  for (const [path, method, allow] of [['/api/board', 'POST', 'GET'], ['/api/board', 'DELETE', 'GET'], ['/', 'POST', 'GET, HEAD'], ['/index.html', 'PUT', 'GET, HEAD']] as const) {
    const answer = await get(path, { method });
    assert.deepEqual([...problem(answer), answer.headers.allow], [405, 'not-allowed', allow], `${method} ${path}`);
  }
  assert.ok((await get('/api/board', { method: 'TRACE' })).status! >= 400);
  assert.deepEqual(github.seen, []);
});

test('refused: an unknown route is 404 not-found, also with another method', async (t) => {
  const { get } = await started(t);
  for (const path of ['/api', '/api/', '/api/board/', '/api/releases', '/nothing']) {
    for (const method of ['GET', 'POST']) assert.deepEqual(problem(await get(path, { method })), [404, 'not-found'], `${method} ${path}`);
  }
  assert.deepEqual(problem(await get('//')), [400, 'bad-request'], 'not an address at all');
});

test('the board is read once a minute, once for requests at the same time, and with ?fresh=1 at most every 5 seconds', async (t) => {
  const { get, github, clock } = await started(t);
  const reads = () => github.seen.filter((x) => x.endsWith('Blocked')).length;
  await Promise.all([get('/api/board'), get('/api/board'), get('/api/board?fresh=1')]);
  assert.equal(reads(), 1);
  clock.now += 4_999;
  await get('/api/board?fresh=1');
  assert.equal(reads(), 1);
  clock.now += 1;
  await get('/api/board');
  assert.equal(reads(), 1);
  await get('/api/board?fresh=1');
  assert.equal(reads(), 2);
  clock.now += 59_999;
  await get('/api/board');
  assert.equal(reads(), 2);
  clock.now += 1;
  await get('/api/board');
  assert.equal(reads(), 3);
});

test('a read that takes longer than a minute is still shared', async (t) => {
  const { get, github, clock } = await started(t);
  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  t.after(() => go());
  github.instead = () => wait;
  const first = get('/api/board');
  while (!github.seen.length) await new Promise((done) => setTimeout(done, 5));
  const asked = github.seen.length;
  clock.now += 90_000;
  const second = get('/api/board?fresh=1');
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(github.seen.length, asked);
  go();
  assert.equal((await first).body, (await second).body);
});

test('when nothing can be read the answer is 502 with the problem, and the next one is right again', async (t) => {
  const { get, github, clock } = await started(t);
  github.instead = () => new Response('', { status: 401 });
  assert.deepEqual(problem(await get('/api/board')), [502, 'github-login']);
  const asked = github.seen.length;
  github.instead = () => undefined;
  assert.equal((await get('/api/board')).status, 502, 'GitHub is not asked again at once');
  assert.equal(github.seen.length, asked);
  clock.now += 5_000;
  assert.equal((await get('/api/board')).status, 200);
});

test('an answer that makes no sense is a problem in our words, and the server goes on', async () => {
  const { config } = harborShop();
  const api = createApi({ config, github: { graphql: async () => ({ data: { repository: 7 }, errors: [] }), rest: async () => ({}) }, origin: 'http://127.0.0.1:1', dryRun: false, now: Date.now });
  config.apps.length = 1;
  const broken = createApi({ config, github: { graphql: () => { throw new TypeError('ghp_test_must_not_leak'); }, rest: async () => ({}) }, origin: 'http://127.0.0.1:1', dryRun: false, now: Date.now });
  assert.equal((await api(new Request('http://127.0.0.1:1/api/board'))).status, 200);
  const answer = await broken(new Request('http://127.0.0.1:1/api/board'));
  const text = await answer.text();
  assert.deepEqual([answer.status, JSON.parse(text).error.code], [502, 'github-down']);
  assert.doesNotMatch(text, /must_not_leak/);
});

test('the files that the hosted version reuses import nothing from Node, and do not send anybody to gh', async () => {
  for (const file of ['server/api.ts', 'src/github/client.ts', 'src/github/read.ts', 'src/live/source.ts']) {
    assert.doesNotMatch(await readFile(join(ROOT, file), 'utf8'), /node:|process\.|Buffer|\bgh\b/, file);
  }
});

// ---- the command. It runs from a copy, so that the test needs no build and has a `gh` of its own.
const TOKEN = 'ghp_test_must_not_leak';
async function installed(t: TestContext, { gh = `echo ${TOKEN}` as string | null, built = true } = {}) {
  const top = await folder(t);
  await Promise.all(['server', 'scripts', 'src', 'test/fake-github.ts', 'test/fixtures', 'package.json'].map((x) => cp(join(ROOT, x), join(top, x), { recursive: true })));
  await symlink(join(ROOT, 'node_modules'), join(top, 'node_modules'));
  if (built) await page(top);
  await mkdir(join(top, 'bin'));
  if (gh) { await writeFile(join(top, 'bin/gh'), `#!/bin/sh\n${gh}\n`); await chmod(join(top, 'bin/gh'), 0o755); }
  await writeFile(join(top, 'good.json'), JSON.stringify(harborShop().config));
  await writeFile(join(top, 'fake.ts'), FAKE);
  return { top, env: { PATH: join(top, 'bin') } };
}
/** Loaded before the server: GitHub fails in the way that FAKE names, and quotes the token wherever it can. */
const FAKE = `
import { harborShop } from './test/fixtures/harbor-shop.ts';
const { github } = harborShop();
const echo = 'Bearer ${TOKEN}';
const raw = (status, headers = {}) => () => new Response(JSON.stringify({ message: echo }), { status, headers: { 'x-echo': echo, ...headers } });
const ways = {
  fine: () => undefined, login: raw(401), refused: raw(403), missing: raw(404), limit: raw(429, { 'retry-after': '60' }), down: raw(500),
  lost: () => { throw new Error(echo); }, 'not-json': () => new Response(echo), partial: () => Response.json({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: echo }] }),
  errors: () => Response.json({ errors: [{ message: echo }] }),
};
github.instead = ways[process.env.FAKE];
globalThis.fetch = (url, init) => {
  if (new Headers(init.headers).get('authorization') !== echo) throw new Error('the token is not used');
  return github.fetch(url, init);
};
`;
const run = (top: string, env: object, ...args: string[]) => new Promise<{ code: unknown; out: string }>((done) => {
  execFile(process.execPath, [join(top, 'server/main.ts'), ...args], { env: env as NodeJS.ProcessEnv, timeout: 20_000 }, (e, stdout, stderr) => done({ code: e ? e.code : 0, out: stdout + stderr }));
});

test('command line: every mistake ends with exit code 1 and one sentence', async (t) => {
  const { top, env } = await installed(t);
  await writeFile(join(top, 'text.json'), `{ "secret": oops`);
  await writeFile(join(top, 'wrong.json'), '{"version":2,"title":"x","environments":[],"targets":{},"apps":[]}');
  const good = ['--config', join(top, 'good.json')];
  const busy = createServer().listen(0, '127.0.0.1');
  await new Promise((done) => busy.once('listening', done));
  t.after(() => busy.close());
  const port = String((busy.address() as AddressInfo).port);
  const cases: [string[], RegExp][] = [
    [[], /^Name the configuration: npm start -- --config <file>\n$/],
    [['--config'], /^Name the configuration/],
    [['--what'], /^Name the configuration/],
    [['--config', join(top, 'none.json')], /^There is no file .*none\.json that can be read\.\n$/],
    [['--config', join(top, 'text.json')], /^.*text\.json is not valid JSON\.\n$/],
    [['--config', join(top, 'wrong.json')], /^version must be 1\.\nenvironments needs at least two entries, in promotion order\.\napps is empty\.\n$/],
    [[...good, '--port', 'x'], /^The port must be a number from 0 to 65535\.\n$/],
    [[...good, '--port', port], new RegExp(`^Port ${port} is in use\\. .*--port.*\\n$`)],
  ];
  for (const [args, text] of cases) {
    const { code, out } = await run(top, env, ...args);
    assert.equal(code, 1, args.join(' '));
    assert.match(out, text);
  }
});

test('command line: gh is missing or not signed in, or the page is not built', async (t) => {
  for (const [options, text] of [[{ gh: null }, /^The GitHub CLI is missing\. .*Run: gh auth login\n$/], [{ gh: `echo ${TOKEN} >&2; exit 1` }, /^You are not signed in to GitHub\. Run: gh auth login\n$/], [{ gh: 'echo' }, /^You are not signed in/], [{ built: false }, /^The page is not built\. Run: npm run build\n$/]] as const) {
    const { top, env } = await installed(t, options);
    const { code, out } = await run(top, env, '--config', join(top, 'good.json'), '--port', '0');
    assert.equal(code, 1, out);
    assert.match(out, text);
  }
});

test('the token is in no answer, header or output, whatever goes wrong', async (t) => {
  const { top, env } = await installed(t, { gh: `[ "$*" = "auth token --hostname github.com" ] && echo ${TOKEN}` });
  const expected = { fine: [200], login: [502, 'github-login'], refused: [502, 'github-refused'], missing: [502, 'github-refused'], limit: [502, 'github-limit'], down: [502, 'github-down'], lost: [502, 'github-down'], 'not-json': [502, 'github-down'], partial: [200], errors: [502, 'github-down'] };
  await Promise.all(Object.entries(expected).map(async ([way, [status, code]]) => {
    const child = spawn(process.execPath, ['--import', join(top, 'fake.ts'), join(top, 'server/main.ts'), '--config', join(top, 'good.json'), '--port', '0'], { env: { ...env, FAKE: way } });
    t.after(() => child.kill()); // also when a check below fails
    let all = '';
    const ready = new Promise<number>((done, fail) => {
      child.stdout.on('data', (part) => { all += part; const port = /127\.0\.0\.1:(\d+)/.exec(all)?.[1]; if (port) done(Number(port)); });
      child.stderr.on('data', (part) => { all += part; });
      child.on('exit', () => fail(new Error(`${way}: ${all}`)));
    });
    const port = await ready;
    const board = await ask(port, '/api/board');
    assert.equal(board.status, status, way);
    if (code) assert.equal(JSON.parse(board.body).error.code, code, way);
    if (way === 'login') assert.match(board.body, /Run: gh auth login\. Then start the server again\./); // this server does use gh
    const answers = [board];
    for (const [path, options] of [['/api/board?fresh=1'], ['/'], ['/nothing'], ['/../secret'], ['/%'], ['/api/nothing'], ['/api/board', { method: 'POST' }], ['/', { method: 'POST' }], ['/', { host: 'example.com' }], ['/api/board', { host: null }]] as [string, object?][]) answers.push(await ask(port, path, options));
    const gone = new Promise((done) => child.removeAllListeners('exit').on('close', done));
    child.kill();
    await gone;
    all += JSON.stringify(answers);
    assert.match(all, /wrong-host/); // the text that is searched does hold the answers
    assert.doesNotMatch(all, /must_not_leak|Bearer/, way);
  }));
});

test('the summary prints one line per app with versions, results and gaps', async (t) => {
  const { get } = await started(t);
  const child = spawn(process.execPath, [join(ROOT, 'scripts/summary.ts')]);
  let out = '';
  child.stdout.on('data', (part) => { out += part; });
  child.stdin.end((await get('/api/board')).body);
  await new Promise((done) => child.on('close', done));
  const lines = out.trimEnd().split('\n');
  assert.equal(lines.length, 7);
  assert.match(lines[1]!, /^checkout +test [0-9a-f]{7} healthy +prod [0-9a-f]{7} failed/);
  assert.match(lines[2]!, /^mailer +test 0\.4\.0 no result +prod 1\.10 no result .*names no commit/);
  assert.match(lines[4]!, /^search +test \? +prod \? .*There is no k8s\/test\/search/);
});
