// The one function that knows the client secret. Tests named "attack" are lines of the table in docs/tasks/06-static-page.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createExchange } from '../server/exchange.ts';
import { CLIENT, FakeGitHub } from './fake-github.ts';

const ORIGIN = 'https://board.example';
const VERIFIER = 'v'.repeat(43);
const SETTINGS = { clientId: CLIENT.id, clientSecret: CLIENT.secret, slug: 'harbor-shop-releases' };
const FROM_US = { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

function func(settings: Partial<typeof SETTINGS> = SETTINGS) {
  const github = new FakeGitHub();
  github.callbacks = [`${ORIGIN}/`];
  const sent: { url: string; init: RequestInit }[] = [];
  const answer = createExchange({ ...settings, fetch: (url, init) => { sent.push({ url: String(url), init: init! }); return github.fetch(url, init); } });
  const ask = async (path: string, init: RequestInit = {}) => {
    const response = await answer(new Request(ORIGIN + path, init));
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const post = (path: string, body: unknown, headers: Record<string, string> = FROM_US) => ask(path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  /** The code that GitHub sends to a person who signs in with this verifier. */
  const code = (verifier = VERIFIER) => new URL(github.authorize(`https://github.com/login/oauth/authorize?${new URLSearchParams({
    client_id: CLIENT.id, redirect_uri: `${ORIGIN}/`, state: 's', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })}`, 'mona')).searchParams.get('code')!;
  return { github, sent, ask, post, code };
}

test('the App: its two public names, or that it is not set up', async () => {
  const { ask, sent } = func();
  const { status, body } = await ask('/api/app');
  assert.deepEqual([status, body], [200, { clientId: CLIENT.id, slug: 'harbor-shop-releases' }]);
  for (const missing of ['clientId', 'clientSecret', 'slug']) {
    const w = func({ ...SETTINGS, [missing]: missing === 'slug' ? '' : undefined });
    for (const answer of [await w.ask('/api/app'), await w.post('/api/token', { code: 'c', verifier: VERIFIER }), await w.post('/api/end', { token: 'ghu_1' })]) {
      assert.deepEqual([answer.status, answer.body], [503, { error: 'not-set-up' }], missing);
    }
    assert.deepEqual(w.sent, []);
  }
  assert.deepEqual(sent, []);
});

test('a code becomes a token, with its verifier, the address of this page and a time limit', async (t) => {
  const limit = t.mock.method(AbortSignal, 'timeout');
  const { post, code, sent } = func();
  const used = code();
  const { status, body } = await post('/api/token', { code: used, verifier: VERIFIER });
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body), ['token', 'seconds']);
  assert.match(body.token, /^ghu_/);
  assert.equal(body.seconds, 28_800);
  const [{ url, init }] = sent as [typeof sent[0]];
  assert.equal(sent.length, 1);
  assert.equal(url, 'https://github.com/login/oauth/access_token');
  assert.deepEqual([init.method, init.redirect, init.signal], ['POST', 'error', limit.mock.calls[0]!.result]);
  assert.deepEqual(limit.mock.calls[0]!.arguments, [20_000]);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(init.body))), { client_id: CLIENT.id, client_secret: CLIENT.secret, code: used, redirect_uri: `${ORIGIN}/`, code_verifier: VERIFIER });
});

test('a token is ended with the client secret, and the answer says whether GitHub confirmed it', async () => {
  const { github, post, code, sent } = func();
  const { token } = (await post('/api/token', { code: code(), verifier: VERIFIER })).body;
  assert.equal(github.tokens.size, 1);
  assert.deepEqual((await post('/api/end', { token })).body, { ended: true });
  assert.equal(github.tokens.size, 0);
  assert.deepEqual([sent[1]!.url, sent[1]!.init.method, sent[1]!.init.redirect], [`https://api.github.com/applications/${CLIENT.id}/token`, 'DELETE', 'error']);
  const again = await post('/api/end', { token });
  assert.deepEqual([again.status, again.body], [200, { ended: false }]);
  github.instead = () => { throw new TypeError('fetch failed'); };
  assert.deepEqual((await post('/api/end', { token })).body, { ended: false });
});

test('a sign-in that GitHub refuses is one word of ours', async () => {
  const { github, post, code } = func();
  const word = async (instead: () => Response) => {
    github.instead = instead;
    const { status, body } = await post('/api/token', { code: code(), verifier: VERIFIER });
    assert.equal(status, 503);
    return body.error;
  };
  assert.equal(await word(() => Response.json({ error: 'incorrect_client_credentials' })), 'app');
  assert.equal(await word(() => new Response('', { status: 404 })), 'app');
  assert.equal(await word(() => new Response('', { status: 403 })), 'busy');
  assert.equal(await word(() => new Response('', { status: 429 })), 'busy');
  assert.equal(await word(() => Response.json({ error: 'bad_verification_code' })), 'failed');
  for (const strange of [null, 7, [], 'text', {}, { access_token: 7, expires_in: 28_800 }]) assert.equal(await word(() => Response.json(strange)), 'failed', JSON.stringify(strange));
});

test('a token without an end, or of another kind, is ended at once and not passed on', async () => {
  for (const [token, more] of [['ghu_1', {}], ['ghu_1', { expires_in: 0 }], ['ghu_1', { expires_in: -1 }], ['ghu_1', { expires_in: 'soon' }], ['ghu_1', { expires_in: null }], ['gho_1', { expires_in: 28_800 }]] as const) {
    const { github, post, sent } = func();
    github.instead = (what) => (what.startsWith('POST') ? Response.json({ access_token: token, ...more }) : undefined);
    const { status, body } = await post('/api/token', { code: 'c', verifier: VERIFIER });
    assert.deepEqual([status, body], [503, { error: 'failed' }], JSON.stringify([token, more]));
    assert.deepEqual([sent.length, sent[1]?.init.method, JSON.parse(String(sent[1]?.init.body))], [2, 'DELETE', { access_token: token }]);
  }
});

test('no answer has status 502 or 504, whatever GitHub does: Cloudflare replaces the body of those', async () => {
  const ways: Record<string, () => Response> = {
    'a refusal': () => Response.json({ error: 'bad_verification_code' }),
    'a wrong secret': () => Response.json({ error: 'incorrect_client_credentials' }),
    'a token without an end': () => Response.json({ access_token: 'ghu_1' }),
    'no answer': () => { throw new TypeError('fetch failed'); },
    'not JSON': () => new Response('<html>'),
    ...Object.fromEntries([403, 404, 429, 500, 502, 503, 504].map((status) => [status, () => new Response('', { status })])),
  };
  for (const [name, way] of Object.entries(ways)) {
    const { github, post } = func();
    github.instead = way;
    for (const [path, body] of [['/api/token', { code: 'c', verifier: VERIFIER }], ['/api/end', { token: 'ghu_1' }]] as const) {
      const { status } = await post(path, body);
      assert.ok(status !== 502 && status !== 504, `${path}, ${name}: ${status}`);
    }
  }
});

test('unknown addresses and wrong methods', async () => {
  const { ask, sent } = func();
  for (const path of ['/api', '/api/', '/api/app/', '/api/token/x', '/api/board', '/', '/api/constructor']) {
    for (const method of ['GET', 'POST']) assert.deepEqual([(await ask(path, { method })).status, (await ask(path, { method })).body], [404, { error: 'not-found' }], `${method} ${path}`);
  }
  for (const [path, method] of [['/api/app', 'POST'], ['/api/token', 'GET'], ['/api/token', 'OPTIONS'], ['/api/token', 'PUT'], ['/api/end', 'DELETE'], ['/api/end', 'OPTIONS'], ['/api/app', 'OPTIONS']] as const) {
    const { status, body, headers } = await ask(path, { method, headers: FROM_US });
    assert.deepEqual([status, body, headers.get('allow')], [405, { error: 'not-allowed' }, path === '/api/app' ? 'GET' : 'POST'], `${method} ${path}`);
  }
  assert.deepEqual(sent, []);
});

/** One refusal, with nothing sent to GitHub and nothing that lets another site read it. */
async function refuses(status: number, error: string, body: unknown, headers?: Record<string, string>, path = '/api/token') {
  const { post, sent } = func();
  const answer = await post(path, body, headers);
  assert.deepEqual([answer.status, answer.body], [status, { error }], JSON.stringify([body, headers]).slice(0, 200));
  assert.deepEqual(sent, []);
  assert.deepEqual([...answer.headers.keys()].filter((h) => h.startsWith('access-control')), []);
}
const GOOD = { code: 'c', verifier: VERIFIER };

test('attack: another website uses the function', async () => {
  const { Origin: _, ...noOrigin } = FROM_US;
  for (const [path, body] of [['/api/token', GOOD], ['/api/end', { token: 'ghu_1' }]] as const) {
    for (const origin of ['https://evil.example', 'null', 'http://board.example', 'https://board.example.evil.example', 'https://board.example:8443', `${ORIGIN}/`]) await refuses(403, 'wrong-origin', body, { ...FROM_US, Origin: origin }, path);
    await refuses(403, 'wrong-origin', body, noOrigin, path);
    for (const site of ['same-site', 'cross-site', 'none']) await refuses(403, 'wrong-origin', body, { ...FROM_US, 'Sec-Fetch-Site': site }, path);
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'text/plain; application/json', 'application/jsonp']) await refuses(415, 'not-json', body, { ...FROM_US, 'Content-Type': type }, path);
  }
  const { ask, sent } = func();
  const preflight = await ask('/api/token', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(preflight.status, 405);
  assert.deepEqual([...preflight.headers.keys()].filter((h) => h.startsWith('access-control')), []);
  assert.deepEqual(sent, []);
  // An older browser sends no Sec-Fetch-Site. Its Origin still has to be right.
  const old = func();
  const { 'Sec-Fetch-Site': __, ...older } = FROM_US;
  assert.equal((await old.post('/api/token', { code: old.code(), verifier: VERIFIER }, { ...older, 'Content-Type': 'application/json; charset=utf-8' })).status, 200);
});

test("attack: a stranger's program uses the function", async () => {
  const { github, post, code } = func();
  const stolen = code();
  assert.deepEqual((await post('/api/token', { code: stolen, verifier: 'w'.repeat(43) })).body, { error: 'failed' }, 'a code is worth nothing without its verifier');
  assert.equal(github.tokens.size, 0);
  for (const extra of [{ redirect_uri: 'https://evil.example/' }, { client_id: 'other' }, { client_secret: 'x' }, { token: 'ghu_1' }, { x: 1 }]) await refuses(400, 'bad-request', { ...GOOD, ...extra });
  await refuses(400, 'bad-request', { token: 'ghu_1', client_id: 'other' }, undefined, '/api/end');
  for (const body of ['', '{', 'null', '[]', '7', '"text"', {}, { code: 'c' }, { verifier: VERIFIER }, { code: ['c'], verifier: VERIFIER }, '{"__proto__":{"code":"c"},"verifier":"x"}']) await refuses(400, 'bad-request', body);
  for (const code of ['', 'a b', 'a\n', 'c'.repeat(501), 7, null]) await refuses(400, 'bad-request', { ...GOOD, code });
  for (const verifier of ['v'.repeat(42), 'v'.repeat(129), `${VERIFIER}+`, `${VERIFIER}\n`, '', null]) await refuses(400, 'bad-request', { ...GOOD, verifier });
  for (const token of ['', 'gho_1', 'ghr_1', 'xghu_1', 'ghu_', 'ghu_1 2', 7, null]) await refuses(400, 'bad-request', { token }, undefined, '/api/end');
});

test('a body is read up to 4 kB, whatever its length claims', async () => {
  await refuses(413, 'too-big', `{"code":"c","verifier":"${VERIFIER}","x":"${'x'.repeat(4096)}"}`);
  await refuses(413, 'too-big', JSON.stringify({ token: `ghu_${'é'.repeat(2050)}` }), undefined, '/api/end'); // counted in bytes
  let read = 0;
  const { ask, sent } = func();
  const endless = new ReadableStream({ pull(c) { read++; c.enqueue(new TextEncoder().encode('x'.repeat(1000))); } });
  const { status } = await ask('/api/token', { method: 'POST', headers: { ...FROM_US, 'Content-Length': '2' }, body: endless, duplex: 'half' } as RequestInit);
  assert.equal(status, 413);
  assert.ok(read < 10, `${read} parts were read`);
  const broken = new ReadableStream({ pull(c) { c.error(new Error('gone')); } });
  assert.equal((await ask('/api/token', { method: 'POST', headers: FROM_US, body: broken, duplex: 'half' } as RequestInit)).status, 400);
  assert.deepEqual(sent, []);
});

test('attack: the refresh token gets out of the function', async () => {
  const { github, post, code } = func();
  let raw = '';
  const real = github.fetch;
  github.fetch = async (url, init) => { const answer = await real(url, init); raw += await answer.clone().text(); return answer; };
  const { body, headers } = await post('/api/token', { code: code(), verifier: VERIFIER });
  assert.match(raw, /ghr_must_not_leak/, 'GitHub did send one');
  assert.doesNotMatch(JSON.stringify([body, ...headers]), /ghr_|refresh/);
  assert.deepEqual(Object.keys(body), ['token', 'seconds']);
});

test('attack: a secret in an error', async () => {
  const quote = (init?: RequestInit) => `${String(init?.body)} ${JSON.stringify(init?.headers)} ${CLIENT.secret}`;
  const ways: Record<string, (init?: RequestInit) => Response> = {
    '500 with the request in it': (init) => new Response(quote(init), { status: 500 }),
    'HTML': (init) => new Response(`<html>${quote(init)}</html>`, { headers: { 'x-echo': CLIENT.secret } }),
    'broken JSON': (init) => new Response(`{"access_token": ${quote(init)}`),
    'an error with a description': (init) => Response.json({ error: quote(init), error_description: quote(init) }),
    'fetch throws and quotes the request': (init) => { throw new TypeError(quote(init)); },
    'a body that breaks off': (init) => new Response(new ReadableStream({ pull(c) { c.error(new Error(quote(init))); } })),
  };
  for (const [name, way] of Object.entries(ways)) {
    const answer = createExchange({ ...SETTINGS, fetch: async (_, init) => way(init) });
    for (const [path, body] of [['/api/token', { code: 'code_must_not_leak', verifier: `must_not_leak${VERIFIER}` }], ['/api/end', { token: 'ghu_must_not_leak' }]] as const) {
      const response = await answer(new Request(ORIGIN + path, { method: 'POST', headers: FROM_US, body: JSON.stringify(body) }));
      const all = JSON.stringify([...response.headers]) + await response.text();
      assert.match(all, /"error":"failed"|"ended":false/, name);
      assert.doesNotMatch(all, /must_not_leak|client_secret|Basic/, `${name}, ${path}`);
    }
  }
});

test('every answer says no-store and lets nobody else read or frame it', async () => {
  const { ask, post } = func();
  const answers = [await ask('/api/app'), await ask('/api/nothing'), await ask('/api/token'), await post('/api/token', GOOD), await post('/api/token', '{'), await post('/api/end', { token: 'ghu_1' }), await post('/api/token', GOOD, { Origin: 'null' }), await func({}).ask('/api/app')];
  assert.deepEqual(answers.map((a) => a.status), [200, 404, 405, 503, 400, 200, 403, 503]);
  for (const { headers } of answers) {
    assert.deepEqual(['cache-control', 'x-content-type-options', 'cross-origin-resource-policy', 'content-security-policy', 'content-type'].map((h) => headers.get(h)), ['no-store', 'nosniff', 'same-origin', "default-src 'none'", 'application/json']);
  }
});

test('the function has at most 150 lines, and Cloudflare gets at most 10', async () => {
  const lines = async (path: string) => (await readFile(new URL(`../${path}`, import.meta.url), 'utf8')).trimEnd().split('\n').length;
  assert.ok(await lines('server/exchange.ts') <= 150);
  assert.ok(await lines('functions/api/[[route]].ts') <= 10);
  const { onRequest } = await import('../functions/api/[[route]].ts');
  const env = { GITHUB_CLIENT_ID: CLIENT.id, GITHUB_CLIENT_SECRET: CLIENT.secret, GITHUB_APP_SLUG: 'x' };
  assert.deepEqual(await (await onRequest({ request: new Request(`${ORIGIN}/api/app`), env })).json(), { clientId: CLIENT.id, slug: 'x' });
  assert.equal((await onRequest({ request: new Request(`${ORIGIN}/api/app`), env: {} })).status, 503);
});
