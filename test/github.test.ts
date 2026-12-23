import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGitHub } from '../src/github/client.ts';
import { Refused, type Problem } from '../src/contract.ts';

const TOKEN = 'ghp_test_must_not_leak';
/** A client whose every request gets this answer, and what it sent. */
function client(answer: () => Response | Promise<Response>) {
  const sent: { url: string; init: RequestInit }[] = [];
  const github = createGitHub({ token: TOKEN, fetch: async (url, init) => { sent.push({ url: String(url), init: init! }); return answer(); } });
  return { github, sent };
}
async function problem(answer: () => Response | Promise<Response>): Promise<Problem> {
  try { await client(answer).github.rest('GET', ['x']); } catch (e) {
    assert.ok(e instanceof Refused, String(e));
    assert.doesNotMatch(JSON.stringify(e.problem) + e.stack, /must_not_leak|raw answer/);
    return e.problem;
  }
  throw new Error('it was not refused');
}
const says = (status: number, headers = {}) => () => new Response('{"message":"raw answer"}', { status, headers });

test('a request goes to api.github.com, with the login, the version and a time limit', async (t) => {
  const limit = t.mock.method(AbortSignal, 'timeout');
  const { github, sent } = client(() => Response.json({ ok: 1 }));
  assert.deepEqual(await github.rest('POST', ['repos', 'a', 'b'], undefined, { ref: 'main' }), { ok: 1 });
  const { url, init } = sent[0]!;
  const headers = new Headers(init.headers);
  assert.equal(url, 'https://api.github.com/repos/a/b');
  assert.deepEqual([init.method, init.body, headers.get('authorization'), headers.get('x-github-api-version')], ['POST', '{"ref":"main"}', `Bearer ${TOKEN}`, '2026-03-10']);
  assert.deepEqual(limit.mock.calls[0]!.arguments, [20_000]);
  assert.equal(init.signal, limit.mock.calls[0]!.result);
  assert.equal(await client(() => new Response(null, { status: 204 })).github.rest('POST', ['x']), null);
});

test('errors: 401 is the login, 403 and 404 are refused, anything else is down', async () => {
  assert.equal((await problem(says(401))).code, 'github-login');
  assert.equal((await problem(says(401))).text, 'GitHub does not accept the login. Sign in again.');
  const local = createGitHub({ token: TOKEN, fetch: async () => says(401)(), signIn: 'Run: gh auth login.' });
  await assert.rejects(local.rest('GET', ['x']), { message: 'GitHub does not accept the login. Run: gh auth login.' }); // only who uses gh says so
  assert.equal((await problem(says(403))).code, 'github-refused');
  assert.equal((await problem(says(404))).code, 'github-refused');
  assert.equal((await problem(says(500))).code, 'github-down');
  assert.equal((await problem(() => new Response('<html>raw answer'))).code, 'github-down');
  assert.equal((await problem(() => { throw new TypeError(`Bearer ${TOKEN}`); })).code, 'github-down');
});

test('limits: the text says when they end', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T10:00:00Z') });
  const reset = String(Date.parse('2026-12-23T10:42:00Z') / 1000);
  assert.deepEqual(await problem(says(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset })), { code: 'github-limit', text: 'GitHub answers no more requests for now. Try again after 10:42 UTC.' });
  assert.match((await problem(says(429, { 'retry-after': '120' }))).text, /after 10:02 UTC/);
  assert.equal((await problem(says(403, { 'x-ratelimit-remaining': '12' }))).code, 'github-refused');
  assert.deepEqual(await problem(says(429, { 'retry-after': 'soon' })), { code: 'github-limit', text: 'GitHub answers no more requests for now. Try again later.' });
});

test('GraphQL: partial data is kept, with the type and the path of each error and nothing else', async () => {
  const recorded = readFileSync(new URL('./fixtures/partial.json', import.meta.url), 'utf8');
  const { github, sent } = client(() => new Response(recorded));
  const { data, errors } = await github.graphql('query { x }', { a: 1 });
  assert.deepEqual([sent[0]!.url, sent[0]!.init.body], ['https://api.github.com/graphql', '{"query":"query { x }","variables":{"a":1}}']);
  assert.equal(data.repository.ref.target.f0.nodes.length, 1);
  assert.deepEqual(errors, [{ type: 'NOT_FOUND', path: ['repository', 'ref', 'target', 'f0', 'nodes', 0, 'file'] }]);
});

test('GraphQL: an answer with errors and no data is a problem, and a limit is one too', async () => {
  const asked = (body: object, headers = {}) => assert.rejects(client(() => Response.json(body, { headers })).github.graphql('q', {}), (e) => { found = (e as Refused).problem; return e instanceof Refused; });
  let found: Problem | undefined;
  await asked({ errors: [{ message: 'raw answer' }] });
  assert.equal(found?.code, 'github-down');
  for (const type of ['RATE_LIMITED', 'RATE_LIMIT']) {
    await asked({ data: null, errors: [{ type, message: 'raw answer' }] }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798020000' });
    assert.equal(found?.code, 'github-limit', type);
  }
});

test('an address is made of parts, and each of them stays one part', async () => {
  const { github, sent } = client(() => Response.json({}));
  await github.rest('GET', ['repos', 'a', 'b', 'compare', '1...2'], { per_page: '100', ref: 'a&b=c' });
  await github.rest('GET', ['x', 'ä b?c#d']);
  assert.deepEqual(sent.map((s) => s.url), ['https://api.github.com/repos/a/b/compare/1...2?per_page=100&ref=a%26b%3Dc', 'https://api.github.com/x/%C3%A4%20b%3Fc%23d']);
});

test('attack: a name that leaves its repository is refused by the client too, and nothing is sent', async () => {
  const { github, sent } = client(() => Response.json({}));
  for (const name of ['..', '.', '', '../..', '../../../../../other/repo/actions/workflows/x.yml', '%2e%2e', '%2E%2e', 'a\\b', 'a/b']) {
    await assert.rejects(github.rest('POST', ['repos', 'a', 'b', 'actions', 'workflows', name, 'dispatches'], undefined, {}), (e) => e instanceof Refused && e.problem.code === 'github-refused', name);
  }
  assert.deepEqual(sent, []);
});
