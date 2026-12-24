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
  assert.deepEqual([init.cache, init.credentials, headers.has('user-agent')], ['no-store', 'omit', false]);
  assert.equal(await client(() => new Response(null, { status: 204 })).github.rest('POST', ['x']), null);
});

test('errors: 403 and 404 are refused, anything else is down', async () => {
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

test('limits: nothing more is sent until the limit is over', async () => {
  let now = 0;
  let answer = says(429, { 'retry-after': '120' });
  let sent = 0;
  const github = createGitHub({ token: TOKEN, fetch: async () => { sent++; return answer(); }, now: () => now });
  const code = () => github.rest('GET', ['x']).then(() => 'fine', (e: Refused) => e.problem.code);
  assert.deepEqual([await code(), await code(), sent], ['github-limit', 'github-limit', 1]);
  now = 119_999;
  assert.deepEqual([await code(), sent], ['github-limit', 1]);
  now = 120_000;
  answer = () => Response.json({});
  assert.deepEqual([await code(), sent], ['fine', 2]);
  for (const [n, wait] of ['soon', '1e20'].entries()) {
    answer = says(429, { 'retry-after': wait });
    assert.deepEqual([await code(), await code(), sent], ['github-limit', 'github-limit', 3 + n], `also when it says ${wait}`);
    now += 60_000;
  }
});

test('limits: the answer to a start is counted like every other, also one that refuses or makes no sense', async () => {
  for (const status of [200, 204, 302, 401, 403, 404, 422, 500, 503]) {
    const headers = { 'x-ratelimit-resource': 'core', 'x-ratelimit-remaining': '700' };
    const github = createGitHub({ token: TOKEN, fetch: async (url) => (String(url).endsWith('/user') ? Response.json({}) : new Response(null, { status, headers })) });
    await github.start(['x'], {});
    assert.equal(github.left(), 700, String(status));
  }
});

test('limits: with a computer clock that is hours behind, GitHub is asked again after an hour at the latest', async () => {
  let [now, sent] = [0, 0];
  const github = createGitHub({ token: TOKEN, fetch: async () => { sent++; return new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(4 * 3600) } }); }, now: () => now });
  const ask = () => github.rest('GET', ['x']).catch(() => {});
  await ask();
  now = 3_599_999;
  await ask();
  assert.equal(sent, 1);
  now = 3_600_000;
  await ask();
  assert.equal(sent, 2);
});

test('limits: what is left is the smaller of the two counters, until that one starts again', async () => {
  let now = 0;
  let headers: Record<string, string> = {};
  const github = createGitHub({ token: TOKEN, fetch: async () => Response.json({}, { headers }), now: () => now });
  const told = async (resource: string, remaining: string, reset?: string) => {
    headers = { 'x-ratelimit-resource': resource, 'x-ratelimit-remaining': remaining, ...(reset ? { 'x-ratelimit-reset': reset } : {}) };
    await github.rest('GET', ['x']);
    return github.left();
  };
  assert.equal(github.left(), Infinity, 'nobody said anything yet');
  assert.deepEqual([await told('core', '900', '60'), await told('graphql', '4000', '120'), await told('graphql', '700', '120')], [900, 900, 700]);
  headers = {};
  await github.rest('GET', ['x']);
  assert.equal(github.left(), 700, 'an answer that does not say it changes nothing');
  now = 119_999;
  assert.equal(github.left(), 700);
  now = 120_000;
  assert.equal(github.left(), Infinity, 'both hours are over, also for the counter that is not asked any more');
  assert.equal(await told('core', '5'), 5, 'without an end it counts until the next answer');
});

test('a client that is closed sends nothing any more', async () => {
  const { github, sent } = client(() => Response.json({}));
  await github.rest('GET', ['x']);
  github.close();
  await assert.rejects(github.rest('GET', ['x']), (e) => e instanceof Refused && e.problem.code === 'signed-out');
  assert.equal(sent.length, 1);

  // A question that was still open does not open it again.
  let go = (_: Response) => {};
  const asked: string[] = [];
  const late = createGitHub({ token: TOKEN, fetch: (url) => { asked.push(String(url)); return String(url).endsWith('/user') ? new Promise((done) => { go = done; }) : Promise.resolve(says(401)()); } });
  const open = late.rest('GET', ['x']).catch(() => {});
  while (asked.length < 2) await new Promise((done) => setImmediate(done));
  late.close();
  go(Response.json({ id: 1 }));
  await open;
  await assert.rejects(late.rest('GET', ['x']), (e) => e instanceof Refused && e.problem.code === 'signed-out');
  assert.equal(asked.length, 2);
});

test('attack: a script written into text, a mark that turns the direction of a line does not get into the page', async () => {
  const { github } = client(() => new Response('{"title":"Fix a typo \u202e","by":"\\u2066ida","n":[1,null]}'));
  assert.deepEqual(await github.rest('GET', ['x']), { title: 'Fix a typo ', by: 'ida', n: [1, null] });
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

test('errors: a 401 is the end of the sign-in only when GitHub does not know the person either', async () => {
  let person: () => Response | Promise<Response> = says(401);
  const asked: string[] = [];
  const github = createGitHub({ token: TOKEN, fetch: async (url) => { const { pathname } = new URL(String(url)); asked.push(pathname); return pathname === '/user' ? person() : says(401)(); } });
  const code = async (path = 'x') => { try { await github.rest('GET', [path]); } catch (e) { return (e as Refused).problem.code; } return null; };
  for (const [answer, expected] of [[() => Response.json({ id: 1 }), 'github-refused'], [says(500), 'github-refused'], [() => { throw new TypeError(TOKEN); }, 'github-refused']] as const) {
    person = answer;
    asked.length = 0;
    assert.equal(await code(), expected);
    assert.deepEqual(asked, ['/x', '/user']);
  }
  person = says(401);
  asked.length = 0;
  assert.deepEqual(await Promise.all([code(), code(), code()]), ['signed-out', 'signed-out', 'signed-out']);
  assert.deepEqual(asked, ['/x', '/x', '/x', '/user'], 'asked once for all of them');
  assert.equal(await code(), 'signed-out');
  assert.equal(asked.length, 4, 'and a token that is over is not sent again');
});
