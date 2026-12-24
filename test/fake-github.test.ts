// The tests of the sign-in prove something only if this GitHub refuses what the real one refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CLIENT, FakeGitHub } from './fake-github.ts';
import { file, harborShop, INFRA, readyShop, SHOP } from './fixtures/harbor-shop.ts';

const CALLBACK = 'http://127.0.0.1:8791/';
const VERIFIER = 'v'.repeat(43);
const challenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

function signIn(github = new FakeGitHub()) {
  const clock = { now: Date.parse('2026-12-23T10:00:00Z') };
  github.now = () => clock.now;
  github.callbacks = [CALLBACK];
  const address = (more = {}) => `https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: CLIENT.id, redirect_uri: CALLBACK, state: 's', code_challenge: challenge(VERIFIER), code_challenge_method: 'S256', scope: 'offline_access', prompt: 'select_account', ...more })}`;
  const back = (login = 'mona', more = {}) => new URL(github.authorize(address(more), login)).searchParams;
  const exchange = async (code: string, more = {}) => {
    const body = new URLSearchParams({ client_id: CLIENT.id, client_secret: CLIENT.secret, code, redirect_uri: CALLBACK, code_verifier: VERIFIER, ...more });
    const answer = await github.fetch('https://github.com/login/oauth/access_token', { method: 'POST', body, headers: { Accept: 'application/json', 'User-Agent': 'test' } });
    return { status: answer.status, ...await answer.json() } as Record<string, any>;
  };
  const api = (method: string, path: string, authorization: string, body?: object) =>
    github.fetch(`https://api.github.com${path}`, { method, headers: { Authorization: authorization }, body: body ? JSON.stringify(body) : null });
  return { github, clock, back, exchange, api };
}

test('fake GitHub: a code gives a token of the person who allowed it, for 8 hours', async () => {
  const { clock, back, exchange, api } = signIn();
  const found = back('hubert');
  assert.equal(found.get('state'), 's');
  const { status, access_token, refresh_token, expires_in } = await exchange(found.get('code')!);
  assert.deepEqual([status, access_token.slice(0, 4), refresh_token.slice(0, 4), expires_in], [200, 'ghu_', 'ghr_', 28_800]);
  assert.equal((await (await api('GET', '/user', `Bearer ${access_token}`)).json()).login, 'hubert');
  clock.now += 28_800_000;
  assert.equal((await api('GET', '/user', `Bearer ${access_token}`)).status, 401);
  assert.equal((await api('GET', '/user', 'Bearer ghu_invented')).status, 401);
});

test('fake GitHub: a refusal is a 200 with an error: wrong verifier, secret or address, a used code, an old one', async () => {
  const { clock, back, exchange } = signIn();
  const code = () => back().get('code')!;
  const refused = async (used: string, more: object, error: string) => assert.deepEqual([(await exchange(used, more)).status, (await exchange(used, more)).error], [200, error]);
  await refused(code(), { code_verifier: 'w'.repeat(43) }, 'bad_verification_code');
  await refused(code(), { code_verifier: '' }, 'bad_verification_code');
  await refused(code(), { client_secret: 'wrong' }, 'incorrect_client_credentials');
  await refused(code(), { client_id: 'other' }, 'incorrect_client_credentials');
  await refused(code(), { redirect_uri: `${CALLBACK}x` }, 'redirect_uri_mismatch');
  await refused('invented', {}, 'bad_verification_code');
  const once = code();
  assert.ok((await exchange(once)).access_token);
  await refused(once, {}, 'bad_verification_code');
  const old = code();
  clock.now += 600_000;
  await refused(old, {}, 'bad_verification_code');
});

test('fake GitHub: where the documentation promises nothing it is the weaker one: no challenge, no verifier, and any address of the App', async () => {
  const { github, back, exchange } = signIn();
  github.callbacks.push('http://127.0.0.1:9999/');
  const { access_token } = await exchange(back('mona', { code_challenge: '', code_challenge_method: '' }).get('code')!, { code_verifier: '', redirect_uri: 'http://127.0.0.1:9999/' });
  assert.ok(access_token);
  assert.equal((await exchange(back().get('code')!, { code_verifier: 'w'.repeat(43), redirect_uri: 'http://127.0.0.1:9999/' })).error, 'bad_verification_code', 'with a challenge it is strict');
});

test('fake GitHub: an expression finds more than branches, also what a stranger wrote in a pull request', async () => {
  const github = new FakeGitHub();
  const repo = github.repo('harbor-shop/infra');
  repo.commit({ files: { a: 'first' } });
  const main = repo.commit({ files: { a: 'main' } });
  repo.commit({ files: { a: 'trial' }, branch: 'trial/x' });
  repo.pulls[7] = repo.commit({ files: { a: 'stranger' }, branch: 'fork', parents: [main] });
  delete repo.branches.fork;
  const text = async (expression: string) => {
    const query = 'query Q($e: String!) { repository(owner: "harbor-shop", name: "infra") { object(expression: $e) { ... on Blob { text } } } }';
    const answer = await github.fetch('https://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ query, variables: { e: expression } }) });
    return (await answer.json()).data.repository.object?.text;
  };
  for (const [ref, expected] of [['HEAD', 'main'], ['HEAD~1', 'first'], ['refs/heads/trial/x', 'trial'], ['trial/x', 'trial'], [main, 'main'], ['refs/pull/7/head', 'stranger'], [repo.pulls[7]!, 'stranger'], [`refs/heads/any-1-g${repo.pulls[7]!.slice(0, 7)}`, 'stranger'], ['refs/heads/fork', undefined], [`refs/heads/${main}`, undefined]] as const) {
    assert.equal(await text(`${ref}:a`), expected, ref);
  }
});

test('fake GitHub: an address that the App does not have, and a person who says no, come back with an error', () => {
  const { github, back } = signIn();
  assert.equal(back('mona', { redirect_uri: 'http://127.0.0.1:9999/' }).get('error'), 'redirect_uri_mismatch');
  assert.equal(new URL(github.authorize(`https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: CLIENT.id, redirect_uri: CALLBACK, state: 's' })}`, null)).searchParams.get('error'), 'access_denied');
});

test('fake GitHub: a token ends only with the client secret', async () => {
  const { back, exchange, api } = signIn();
  const { access_token } = await exchange(back().get('code')!);
  const path = `/applications/${CLIENT.id}/token`;
  const basic = (secret: string) => `Basic ${btoa(`${CLIENT.id}:${secret}`)}`;
  assert.equal((await api('DELETE', path, basic('wrong'), { access_token })).status, 401);
  assert.equal((await api('GET', '/user', `Bearer ${access_token}`)).status, 200);
  assert.equal((await api('DELETE', path, basic(CLIENT.secret), { access_token })).status, 204);
  assert.equal((await api('GET', '/user', `Bearer ${access_token}`)).status, 401);
  assert.equal((await api('DELETE', path, basic(CLIENT.secret), { access_token })).status, 404);
});

test('fake GitHub: a repository that is hidden from one person is there for the other', async () => {
  const { github, commits: { one, two } } = harborShop();
  const { back, exchange, api } = signIn(github);
  github.people.hubert!.hidden.add(SHOP);
  const see = async (login: string) => {
    const authorization = `Bearer ${(await exchange(back(login).get('code')!)).access_token}`;
    const asked = await api('POST', '/graphql', authorization, { query: 'query Q { repository(owner: "harbor-shop", name: "shop") { __typename } }', variables: {} });
    return [(await asked.json()).data.repository, (await api('GET', `/repos/${SHOP}/compare/${one}...${two}`, authorization)).status];
  };
  assert.deepEqual(await see('mona'), [{ __typename: 'Repository' }, 200]);
  assert.deepEqual(await see('hubert'), [null, 404]);
});

// ---- the release workflow
const recorded = JSON.parse(readFileSync(new URL('./fixtures/runs.json', import.meta.url), 'utf8'));
/** The ready shop and somebody who starts its workflow by hand. */
function workflow() {
  const w = readyShop();
  const { github, infra, commits: { now, next } } = w;
  const ask = async (path: string) => (await github.fetch(`https://api.github.com/repos/${INFRA}/${path}`, { method: 'GET', headers: { Authorization: 'Bearer gh' } })).json() as Promise<any>;
  return {
    ...w, ask,
    start: (inputs: Record<string, string>, ref = 'main') => github.dispatch(INFRA, 'promote.yml', { ref, inputs: { app: 'checkout', several: `checkout@${next}`, in_order: 'false', seen: `checkout@${now}`, block: '', dry_run: 'false', ...inputs } }, github.people.mona!),
    on: (app: string) => /newTag: (.*)/.exec(infra.commits.get(infra.branches.main!)!.files[file('prod', app)]!)![1],
    why: () => github.runs.at(-1)!.jobs.flatMap((j) => j.annotations.map((a) => a.message)),
  };
}

test('fake workflow: it tells about a run in the shape that GitHub was seen to use', async () => {
  const { github, start, ask, set, commits: { before } } = workflow();
  start({ dry_run: 'true' });
  github.finish();
  set('prod', before);
  start({ dry_run: 'true' });
  github.finish();
  for (const [name, id] of [['dry run, accepted', 1001], ['dry run, refused by the plan', 1002]] as const) {
    const real = recorded[name];
    const run = await ask(`actions/runs/${id}`);
    const { jobs } = await ask(`actions/runs/${id}/jobs`);
    assert.deepEqual(Object.keys(real.run).filter((k) => !(k in run)), [], name);
    const plain = (j: any) => [j.name, j.status, j.conclusion, j.steps.length > 0];
    assert.deepEqual(jobs.map(plain), real.jobs.map(plain), name);
    for (const key of ['id', 'html_url', 'check_run_url', 'run_attempt']) assert.ok(key in jobs[0], key);
    const notes = await ask(`check-runs/${jobs[0].id}/annotations`);
    assert.deepEqual(notes.map((a: any) => Object.keys(a).sort()), real['annotations of plan'].map((a: any) => Object.keys(a).sort()), name);
  }
});

test('fake workflow: it writes one version after the other, reports each, and stops an order at a failure', () => {
  const { github, start, on, commits: { now, next } } = workflow();
  const all = (v: string) => ['checkout', 'catalog', 'mailer'].map((id) => `${id}@${v}`).join(', ');
  github.failing.add('catalog');
  start({ several: all(next), seen: all(now), in_order: 'true' });
  github.finish();
  assert.deepEqual(github.runs[0]!.jobs.map((j) => [j.name, j.conclusion, j.steps.length > 0]), [['plan', 'success', true], ['checkout', 'success', true], ['catalog', 'failure', true], ['mailer', 'cancelled', false]]);
  assert.deepEqual([on('checkout'), on('catalog'), on('mailer')], [`sha-${next}`, `sha-${next}`, `sha-${now}`]);
});

test('fake workflow: it refuses what production does not run any more, and a list that does not fit', () => {
  const { github, start, why, set, on, commits: { before, now, next } } = workflow();
  const refused = (inputs: Record<string, string>, reason: RegExp) => { start(inputs); github.finish(); assert.match(why().join('\n'), reason); assert.equal(github.runs.at(-1)!.jobs.length, 2, 'only the plan ran'); };
  refused({ seen: `checkout@${before}` }, new RegExp(`Refused: checkout changed on prod since you looked: you saw ${before}, prod now runs sha-${now}\\. Look again`));
  refused({ seen: `checkout@${now}, catalog@${now}` }, /Refused: seen: /);
  refused({ seen: `catalog@${now}` }, /Refused: seen: /);
  refused({ seen: `checkout@"${now}"` }, /Refused: seen: /);
  refused({ several: `checkout@${next}, checkout@${now}` }, /twice/);
  refused({ several: 'checkout@6a31a3d, checkout@1111111' }, /no image of 6a31a3d/);
  set('prod', '1.5.0', ['checkout']);
  refused({ seen: 'checkout@1.5.1' }, /you saw 1\.5\.1, prod now runs 1\.5\.0/);
  start({ seen: 'checkout@1.5.0', several: `checkout@sha-${next.slice(0, 7)}` });
  github.finish();
  assert.equal(on('checkout'), `sha-${next}`);
});

test('fake workflow: two at the same moment, one writes. A version that is already there is green and writes nothing', () => {
  const { github, infra, start, why, commits: { before, now } } = workflow();
  start({});
  start({ several: `checkout@${before}` });
  github.finish();
  assert.deepEqual(github.runs.map((r) => r.conclusion), ['success', 'failure']);
  assert.match(why().join(), /changed on prod since this run started/);
  const tip = infra.branches.main;
  start({ seen: `checkout@${now}` }); // whatever was seen
  github.finish();
  assert.deepEqual([github.runs[2]!.conclusion, infra.branches.main], ['success', tip]);
});

test('fake workflow: a start that GitHub does not take', () => {
  const { github, start } = workflow();
  assert.equal(start({}, 'gone').status, 422);
  assert.equal(start({ wrong: 'x' }).status, 422);
  assert.equal(start({ app: 'other' }).status, 422);
  assert.equal(github.dispatch(INFRA, 'other.yml', { ref: 'main' }, github.people.mona!).status, 404);
  assert.equal(github.dispatch(INFRA, 'promote.yml', { ref: 'main' }, { ...github.people.mona!, readOnly: true }).status, 403);
  assert.equal(github.runs.length, 0);
});
