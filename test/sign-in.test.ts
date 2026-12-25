// Signing in, in the page. Tests named "attack" are lines of the table in docs/tasks/06-static-page.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { TROUBLE } from '../src/live/sign-in.ts';
import { CLIENT } from './fake-github.ts';
import { ORIGIN, world } from './tab.ts';

const HOUR = 3_600_000;
const WHERE = '/?board=harbor-shop/infra#/apps/checkout';

test('start: it asks which App, keeps one attempt in this tab, forgets what was read and goes to GitHub', async () => {
  const { tab, github, clock } = world();
  const t = tab(WHERE);
  const order: string[] = [];
  assert.equal(await t.signIn.start(() => { order.push(`forget, gone ${t.went.length} times`); }), null);
  assert.deepEqual([t.asked, order, github.seen], [['GET /api/app'], ['forget, gone 0 times'], []]);
  const [address] = t.went as [string];
  const { origin, pathname, searchParams } = new URL(address);
  assert.equal(origin + pathname, 'https://github.com/login/oauth/authorize');
  assert.deepEqual([...t.stored.keys()], ['sign-in']);
  const { state, verifier, ...rest } = JSON.parse(t.stored.get('sign-in')!);
  assert.deepEqual(rest, { at: clock.now, back: '?board=harbor-shop/infra#/apps/checkout' });
  for (const text of [state, verifier]) assert.match(text, /^[A-Za-z0-9_-]{43}$/); // 32 bytes
  assert.notEqual(state, verifier);
  assert.deepEqual(Object.fromEntries(searchParams), {
    client_id: CLIENT.id, redirect_uri: `${ORIGIN}/`, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', scope: 'offline_access', prompt: 'select_account',
  });
  assert.doesNotMatch(address, new RegExp(verifier));
  await t.signIn.start(() => {});
  assert.notEqual(JSON.parse(t.stored.get('sign-in')!).state, state, 'new for every start');
});

test('return: the person is signed in, where they were before, until a minute before the token ends', async () => {
  const { tab, clock, github } = world();
  const t = tab(WHERE);
  assert.equal(await t.arrive(), null);
  assert.equal(t.address(), WHERE);
  assert.deepEqual(t.asked, ['GET /api/app', 'POST /api/token', 'GET https://api.github.com/user']);
  assert.deepEqual([...t.stored.keys()], ['session']);
  const session = t.signIn.session()!;
  assert.deepEqual([session.viewer, session.until], [{ id: 1, login: 'mona', name: 'Mona Lisa' }, clock.now + 8 * HOUR - 60_000]);
  assert.ok(github.tokens.has(session.token));
  assert.equal(await t.open(), null, 'a reload keeps it');
  assert.deepEqual([t.signIn.session(), t.asked.length], [session, 3]);
});

test('return: the time counts from before the code was sent, and never for more than 8 hours', async () => {
  const { tab, clock } = world();
  const t = tab();
  const begin = clock.now;
  t.instead = (what) => { if (what.endsWith('/api/token')) { clock.now += 15_000; return Response.json({ token: 'ghu_long', seconds: 10 * 3600 }); } return what.endsWith('/user') ? Response.json({ id: 1, login: 'mona', name: null }) : undefined; };
  assert.equal(await t.arrive(), null);
  assert.equal(t.signIn.session()!.until, begin + 8 * HOUR - 60_000);
});

test('attack: login CSRF, a link signs you in to the account of the attacker', async () => {
  const { tab, github, clock } = world();
  const his = async () => github.authorize(await tab().leave(), 'hubert').slice(ORIGIN.length); // his own code and state
  const nothing = async (t: ReturnType<typeof tab>, link: string) => {
    const [before, asked, seen] = [t.stored.get('session'), t.asked.length, github.seen.length];
    assert.equal(await t.open(link), 'start-again');
    assert.deepEqual([t.stored.get('session'), t.asked.length, github.seen.length], [before, asked, seen], 'no session, nothing sent');
    assert.doesNotMatch(t.address(), /code|state/);
  };
  await nothing(tab(), await his()); // (a) without an attempt
  const open = tab();
  await open.leave();
  await nothing(open, await his()); // (b) while an attempt is open
  const late = tab();
  const own = github.authorize(await late.leave(), 'mona');
  clock.now += 600_001;
  await nothing(late, own.slice(ORIGIN.length)); // (c) after 10 minutes, also with the right state

  const signedIn = tab();
  await signedIn.arrive();
  const session = signedIn.signIn.session();
  await nothing(signedIn, await his()); // a session that exists stays
  await signedIn.leave();
  await nothing(signedIn, await his());
  assert.deepEqual(signedIn.signIn.session(), session);
  assert.equal(session!.viewer.login, 'mona');
});

test("attack: a stolen code in the attacker's own attempt, with his valid state", async () => {
  const { tab, github } = world();
  const yours = new URL(github.authorize(await tab().leave(), 'mona')).searchParams.get('code')!;
  const attacker = tab();
  const link = new URL(github.authorize(await attacker.leave(), 'hubert'));
  link.searchParams.set('code', yours);
  assert.equal(await attacker.open(link.href), 'failed');
  assert.deepEqual([attacker.signIn.session(), github.tokens.size], [null, 0]);
  assert.deepEqual(attacker.asked, ['GET /api/app', 'POST /api/token'], 'it was sent, and GitHub refused the verifier');
});

test('attack: a replayed code, the same address opened twice and loaded again', async () => {
  const { tab, github } = world();
  const t = tab();
  const link = github.authorize(await t.leave(), 'mona');
  assert.equal(await t.open(link), null);
  assert.equal(await t.open(), null); // a reload, of the clean address
  assert.equal(await t.open(link), 'start-again');
  assert.equal(await tab().open(link), 'start-again');
  assert.equal(github.seen.filter((x) => x === 'POST /login/oauth/access_token').length, 1);
  assert.equal(t.signIn.session()!.viewer.login, 'mona');
});

test('attack: a lure, a link to GitHub that somebody else made. The code is refused and leaves the address', async () => {
  const { tab, github } = world();
  const lure = github.authorize(await tab().leave(), 'mona'); // your code, his verifier
  const t = tab();
  let cleaned = '';
  const real = t.history.replaceState;
  t.history.replaceState = (data, _, to) => { assert.equal(data, null); cleaned = String(to); real(data, _, to); };
  const opening = t.open(lure);
  assert.equal(cleaned, '/', 'before the page does anything else');
  assert.equal(await opening, 'start-again');
  assert.deepEqual([t.address(), t.asked, [...t.stored]], ['/', [], []]);
});

test('the address is clean before the first request, also when the sign-in is good', async () => {
  const { tab, github } = world();
  const t = tab(WHERE);
  const link = github.authorize(await t.leave(), 'mona');
  t.instead = () => { assert.equal(t.address(), WHERE); return undefined; };
  assert.equal(await t.open(link), null);
});

test('return: what GitHub says instead of a code', async () => {
  const { tab, github } = world();
  for (const [error, trouble] of [['access_denied', 'cancelled'], ['redirect_uri_mismatch', 'callback'], ['application_suspended', 'failed'], ['', 'failed'], [null, 'failed']] as const) {
    const t = tab(WHERE);
    const link = new URL(github.authorize(await t.leave(), null));
    if (error === null) link.searchParams.delete('error'); else link.searchParams.set('error', error);
    link.searchParams.set('error_description', 'raw');
    assert.equal(await t.open(link.href), trouble, String(error));
    assert.deepEqual([t.address(), t.asked, [...t.stored]], [WHERE, ['GET /api/app'], []], 'nothing sent');
  }
  // Any of these on its own is no address of ours either.
  for (const part of ['code=x', 'state=x', 'error=x']) assert.equal(await tab().open(`/?${part}`), 'start-again', part);
});

test('return: the word of the function, and anything else is failed', async () => {
  const { tab } = world();
  for (const [answer, trouble] of [
    [() => Response.json({ error: 'app' }, { status: 503 }), 'app'], [() => Response.json({ error: 'busy' }, { status: 503 }), 'busy'], [() => Response.json({ error: 'not-set-up' }, { status: 503 }), 'not-set-up'],
    [() => Response.json({ error: 'constructor' }), 'failed'], [() => new Response('<html>'), 'failed'], [() => Response.json(null), 'failed'], [() => Response.json({ token: 'ghu_1' }), 'failed'],
    [() => { throw new TypeError('fetch failed'); }, 'failed'],
  ] as const) {
    const t = tab();
    t.instead = (what) => (what.endsWith('/api/token') ? answer() : undefined);
    assert.equal(await t.arrive(), trouble);
    assert.equal(t.signIn.session(), null);
    assert.equal(t.asked.filter((x) => x.endsWith('/api/token')).length, 1, 'never again with the same code');
  }
});

test('return: a token without a person, or one that is over at once, is ended', async () => {
  for (const [part, answer] of [['/user', () => new Response('', { status: 500 })], ['/user', () => Response.json({ login: 7 })], ['/api/token', () => Response.json({ token: 'ghu_short', seconds: 60 })]] as const) {
    const { tab } = world();
    const t = tab();
    t.instead = (what) => (what.endsWith(part) ? answer() : undefined);
    assert.equal(await t.arrive(), 'failed');
    assert.equal(t.asked.at(-1), 'POST /api/end');
    assert.deepEqual([...t.stored], []);
  }
});

test('a tab that cannot keep anything does not sign in, and no token stays alive', async () => {
  const { tab, github } = world();
  const t = tab();
  const real = t.storage.setItem;
  t.storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  assert.equal(await t.signIn.start(() => assert.fail('nothing to forget')), 'failed');
  assert.deepEqual(t.went, []);
  t.storage.setItem = real;
  const link = github.authorize(await t.leave(), 'mona');
  t.storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  assert.equal(await t.open(link), 'failed');
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(github.tokens.size, 0);
});

test('start: it is not set up, or our function does not answer', async () => {
  const { tab } = world();
  for (const [answer, trouble] of [[() => Response.json({ error: 'not-set-up' }, { status: 503 }), 'not-set-up'], [() => new Response('<html>', { status: 500 }), 'failed'], [() => { throw new TypeError('fetch failed'); }, 'failed']] as const) {
    const t = tab();
    t.instead = answer;
    assert.equal(await t.signIn.start(() => assert.fail('what was read stays')), trouble);
    assert.deepEqual([t.went, [...t.stored]], [[], []]);
  }
});

test('attack: the next person in the same tab, the sign-in as somebody else ends the first token', async () => {
  const { tab, github } = world();
  const t = tab();
  await t.arrive('mona');
  const first = t.signIn.session()!.token;
  assert.equal(await t.arrive('hubert'), null);
  await new Promise((done) => setTimeout(done, 20));
  const { token, viewer } = t.signIn.session()!;
  assert.equal(viewer.login, 'hubert');
  assert.deepEqual([...github.tokens.keys()], [token]);
  assert.doesNotMatch(JSON.stringify([...t.stored]), new RegExp(`${first}"|mona`, 'i'));
});

test('sign out: the storage is empty before the token is ended, and the answer says whether GitHub confirmed it', async () => {
  const { tab, github } = world();
  const t = tab();
  await t.arrive();
  await t.leave(); // an attempt that nobody finished
  t.instead = (what) => { if (what.endsWith('/api/end')) assert.deepEqual([...t.stored], []); return undefined; };
  const ending = t.signIn.end();
  assert.deepEqual([...t.stored], []);
  assert.equal(await ending, true);
  assert.equal(github.tokens.size, 0);
  assert.equal(await t.signIn.end(), true, 'nobody was there, so nothing is left alive');

  await t.arrive();
  t.instead = (what) => { if (what.endsWith('/api/end')) throw new TypeError('fetch failed'); return undefined; };
  assert.equal(await t.signIn.end(), false);
  assert.deepEqual([...t.stored], []);
});

test('sign out: the request survives the end of the page', async () => {
  const { tab } = world();
  const t = tab();
  await t.arrive();
  const real = t.fetch;
  let init: RequestInit | undefined;
  t.fetch = (url, more) => { init = more; return real(url, more); };
  await t.open();
  await t.signIn.end();
  assert.equal(init?.keepalive, true);
});

test('attack: the next person in the same tab, a page that came back from the memory of the browser signs out and says why', async () => {
  const { tab, github } = world();
  const t = tab(WHERE);
  await t.arrive();
  const written: string[] = [];
  const { setItem, removeItem } = t.storage;
  t.storage.setItem = (key, value) => { written.push(`${key}=${value}`); setItem(key, value); };
  t.storage.removeItem = (key) => { written.push(`-${key}`); removeItem(key); };
  t.signIn.cameBack();
  // Its storage can be an old copy without the session. Removing what is not there would not reach the real one, so it is written first.
  assert.deepEqual(written.slice(0, 2), ['session=', '-session']);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(github.tokens.size, 0);
  assert.equal(await t.open(), 'back');
  assert.deepEqual([t.address(), [...t.stored]], [WHERE, []]);
  assert.equal(await t.open(), null, 'said once');
});

test('after 8 hours nobody is signed in, the token leaves the storage, and the next page of this tab still knows why until somebody signs out', async () => {
  const { tab, clock } = world();
  const t = tab();
  await t.arrive();
  clock.now += 8 * HOUR - 60_001;
  assert.ok(t.signIn.session());
  clock.now += 1;
  assert.equal(t.signIn.session(), null);
  assert.deepEqual([...t.stored], [['ended', 'true']]);
  assert.equal(await t.open(), null);
  assert.equal(t.signIn.ended(), true);
  await t.arrive();
  assert.equal(await t.signIn.end(), true);
  assert.deepEqual([[...t.stored], t.signIn.ended()], [[], false]);
});

test('what is in the storage and makes no sense is no session', async () => {
  const { tab, clock } = world();
  for (const text of ['{', 'null', '7', '{}', '{"token":"ghu_1"}', JSON.stringify({ token: 7, until: clock.now + HOUR, viewer: { id: 1, login: 'mona', name: null } })]) {
    const t = tab();
    t.stored.set('session', text);
    assert.equal(t.signIn.session(), null, text);
  }
});

test('attack: the refresh token gets into the page', async () => {
  const { tab } = world();
  const t = tab();
  const got: string[] = [];
  const real = t.fetch;
  t.fetch = async (url, init) => { const answer = await real(url, init); got.push(await answer.clone().text()); return answer; };
  await t.open();
  await t.arrive();
  assert.match(got.join(), /ghu_must_not_leak/);
  assert.doesNotMatch(got.join() + JSON.stringify([...t.stored]) + JSON.stringify(t.signIn.session()), /ghr_|refresh/);
});

test('every trouble has a sentence of ours that says what to do', () => {
  assert.deepEqual(Object.keys(TROUBLE).sort(), ['app', 'back', 'busy', 'callback', 'cancelled', 'failed', 'not-set-up', 'start-again']);
  for (const text of Object.values(TROUBLE)) assert.match(text, /^[A-Z].*\.$/);
});
