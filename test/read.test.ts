import test from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type BoardConfig, type Snapshot } from '../src/contract.ts';
import { appStatus, earlierVersions, releaseAction } from '../src/model.ts';
import { createGitHub } from '../src/github/client.ts';
import { readAccess, readBoard, versionOf } from '../src/github/read.ts';
import { TOO_LONG, type FakeGitHub } from './fake-github.ts';
import { board, checkoutOnly, file, harborShop, image, INFRA, kustomization, service, SHOP, versions } from './fixtures/harbor-shop.ts';

const NOW = Date.parse('2026-12-23T10:00:00Z');
const read = ({ github, config }: { github: FakeGitHub; config: BoardConfig }, cache = new Map()): Promise<Snapshot> =>
  readBoard({ config, github: createGitHub({ token: 't', fetch: github.fetch }), now: NOW, dryRun: false, cache });
const place = (s: Snapshot, env = 'test', app = 'checkout') => s.apps[app]![env];
const gaps = (s: Snapshot, what: string, app: string | null = 'checkout') => s.gaps.filter((g) => g.what === what && g.app === app).map((g) => g.text);
const list = (s: Snapshot, app = 'checkout') => s.releases[app]!.map((r) => r.version);
/** The real answer to one request, to change a part of it. */
const answerOf = async (github: FakeGitHub, body: unknown) => {
  github.instead = () => undefined;
  return (await github.fetch('https://api.github.com/graphql', { method: 'POST', body: JSON.stringify(body) })).json() as Promise<any>;
};

// ---- rule 1: the version of a file
test('version: the tag stays text, and only 40 hex characters name a commit', () => {
  const tag = (text: string) => versionOf(kustomization({ catalog: '7.0.0', checkout: text }), image('checkout'));
  const oid = 'a'.repeat(40);
  assert.deepEqual([tag(`sha-${oid}`), tag(oid), tag('1.10'), tag('"0.4.0"'), tag('123456e7'), tag('sha-9f31c2e')], [oid, oid, '1.10', '0.4.0', '123456e7', 'sha-9f31c2e']);
});

test('version: a file that does not say one version clearly has none', () => {
  const name = `- name: ${image('checkout')}\n`;
  for (const text of [null, undefined, '', 'text', 'images: x', 'images: [', `images:\n${name}`, `images:\n${name}  newTag:\n`, `images:\n${name}  digest: sha256:1\n`, `images:\n${name}  newTag: a\n${name}  newTag: b\n`, kustomization({ catalog: '1' })]) {
    assert.equal(versionOf(text, image('checkout')), null, String(text));
  }
});

// ---- rule 2: changes of a version
test('versions: a commit that touches the file but not the version is not a release', async () => {
  const w = checkoutOnly();
  const [a, b] = [w.build(), w.build()];
  const first = w.set('prod', a);
  w.infra.commit({ files: { [file('prod', 'checkout')]: kustomization({ checkout: `sha-${a}`, sidecar: '2' }) } });
  const second = w.set('prod', b);
  const s = await read(w);
  assert.deepEqual(s.deployments.map((d) => [d.from, d.to, d.at]), [[a, b, w.infra.commits.get(second)!.at], [null, a, w.infra.commits.get(first)!.at]]);
});

test('versions: only the last 30 commits of a file are read, and the board says so', async () => {
  const w = checkoutOnly();
  for (let i = 0; i < 31; i++) w.set('prod', `0.${i}.0`);
  const s = await read(w);
  assert.equal(s.deployments.length, 30);
  assert.deepEqual([s.deployments.at(-1)!.to, s.deployments.at(-1)!.from], ['0.1.0', null]);
  assert.deepEqual([s.deployments.at(-1)!.by, s.deployments.at(-1)!.url, s.deployments[0]!.by], [null, null, 'ida'], 'the oldest commit that was read may not be the one that released it');
  assert.match(gaps(s, 'history').join(), /last 30 changes/);
  assert.equal(s.gaps.find((g) => g.what === 'history')!.limit, 30);
  const same = checkoutOnly();
  for (let i = 0; i < 31; i++) same.infra.commit({ files: { [file('prod', 'checkout')]: kustomization({ checkout: '1.0.0', sidecar: `${i}` }) } });
  assert.equal(place(await read(same), 'prod')!.at, null, 'since when is not known');
});

test('limits: what is behind the last 100 commits is marked, in the lines and in the gap, and a failure is no limit', async () => {
  const w = checkoutOnly();
  for (const version of ['1', '2']) for (const env of ['test', 'prod'] as const) w.result(w.set(env, version), env, 'SUCCESS');
  for (let i = 0; i < 101; i++) w.infra.commit();
  for (const env of ['test', 'prod'] as const) w.result(w.set(env, '3'), env, 'SUCCESS');
  const told = async () => {
    const s = await read(w);
    return { lines: s.deployments.map((d) => [d.to, d.status, d.limit]), releases: s.releases.checkout!.map((r) => [r.version, r.tested!.test, r.limit]), gaps: s.gaps.filter((g) => g.app === null && g.what === 'result').map((g) => g.limit) };
  };
  assert.deepEqual(await told(), {
    lines: [['3', 'done', undefined], ['2', 'unknown', 100], ['1', 'unknown', 100]],
    releases: [['3', 'healthy', undefined], ['2', 'unknown', 100], ['1', 'unknown', 100]], gaps: [100],
  });
  // Nothing says how production is now, so the board looks further, and GitHub does not answer.
  w.set('prod', '4');
  for (let i = 0; i < 101; i++) w.infra.commit();
  w.github.instead = (what, body) => (what.endsWith('Results') && body.variables.cursor ? new Response('', { status: 502 }) : undefined);
  const failed = await told();
  assert.deepEqual([failed.lines.map(([, status, limit]) => [status, limit]), failed.gaps], [Array(4).fill(['unknown', undefined]), [undefined]]);
});

// ---- rules 3 and 4: the result of a version, and the place
test('result: success, failure, pending and none', async () => {
  for (const [state, expected] of Object.entries({
    SUCCESS: { version: '1', health: 'healthy' }, PENDING: { version: '1', health: 'syncing' }, EXPECTED: { version: '1', health: 'syncing' },
    FAILURE: { version: null, wanted: '1', health: 'unknown' }, ERROR: { version: null, wanted: '1', health: 'unknown' }, none: { version: '1', health: 'unknown' },
  })) {
    const w = checkoutOnly();
    const oid = w.set('test', '1');
    if (state !== 'none') w.result(oid, 'test', state);
    w.infra.status(oid, 'argocd/prod/checkout', 'SUCCESS'); // another environment
    w.infra.status(oid, 'argocd/test/catalog', 'SUCCESS'); // another app
    const s = await read(w);
    assert.deepEqual(place(s), { ...expected, at: w.infra.commits.get(oid)!.at }, state);
    assert.equal(gaps(s, 'result').some((g) => /No result/.test(g) && /Test/.test(g)), state === 'none', state);
  }
});

test('result: the newest one on the commit or on a later one counts', async () => {
  const w = checkoutOnly();
  w.result(w.set('test', '1'), 'test', 'FAILURE');
  w.result(w.infra.commit({ message: 'Something else' }), 'test', 'SUCCESS');
  assert.equal(place(await read(w))!.health, 'healthy');
  w.result(w.infra.commit({ message: 'Again' }), 'test', 'FAILURE');
  assert.equal(place(await read(w))!.wanted, '1');
  const x = checkoutOnly();
  x.result(x.set('test', '1'), 'test', 'FAILURE', '2026-12-20T10:00:00Z');
  x.result(x.infra.commit(), 'test', 'SUCCESS', '2026-12-20T09:00:00Z');
  assert.equal(place(await read(x))!.wanted, '1', 'the time of the result decides, not the order of the commits');
});

test('result: one after the next change of this version is not a result of this version', async () => {
  const w = checkoutOnly();
  w.set('test', '1');
  w.result(w.set('test', '2'), 'test', 'SUCCESS');
  const s = await read(w);
  assert.deepEqual(s.releases.checkout!.map((r) => [r.version, r.tested?.test]), [['2', 'healthy'], ['1', 'unknown']]);
});

test('result: a change that cannot be read ends the time of the version before it', async () => {
  const w = checkoutOnly();
  w.set('test', '1');
  w.result(w.infra.commit({ files: { [file('test', 'checkout')]: 'images: [' } }), 'test', 'SUCCESS');
  const back = w.set('test', '1');
  assert.deepEqual(place(await read(w)), { version: '1', health: 'unknown', at: w.infra.commits.get(back)!.at });
});

test('result: a commit that does not contain the version yet does not count, although it is newer', async () => {
  const w = checkoutOnly();
  const base = w.infra.branches.main!;
  w.set('test', '2', { branch: 'pull', parents: [base] });
  w.result(w.infra.commit({ message: 'On main, still without version 2' }), 'test', 'SUCCESS');
  const merge = w.infra.commit({ message: 'Merge', parents: [w.infra.branches.pull!, w.infra.branches.main!] });
  assert.equal(place(await read(w))!.health, 'unknown');
  w.result(merge, 'test', 'SUCCESS');
  assert.equal(place(await read(w))!.health, 'healthy');
});

test('result: a merge brings an older version back, and the success of the one in between does not count for it', async () => {
  // main says 1 all the time. The trial branch ran 2, then took over what main says. Git leaves 2 out of the history of the file.
  const w = checkoutOnly();
  w.set('test', '1');
  const main = w.infra.commit({ message: 'Something else', files: { 'README.md': '' } });
  const trial = w.set('test', '2', { branch: 'trial', parents: [main] });
  w.result(trial, 'test', 'SUCCESS');
  const merge = w.infra.commit({ branch: 'trial', message: 'Take what main has', parents: [w.infra.commit({ message: 'More' }), trial] });
  const at = { github: w.github, config: board([service('checkout', { versions: versions('checkout', { branch: 'trial' }) })], { branch: 'trial' }) };
  const s = await read(at);
  assert.deepEqual([place(s)!.version, place(s)!.health, gaps(s, 'result').length], ['1', 'unknown', 1]);
  w.result(merge, 'test', 'SUCCESS');
  assert.equal(place(await read(at))!.health, 'healthy');
});

test('result: pages are read until the current version, at most five, and what was not reached is a gap', async () => {
  const w = checkoutOnly();
  w.result(w.set('test', '1'), 'test', 'SUCCESS');
  for (let i = 0; i < 150; i++) w.infra.commit();
  assert.equal(place(await read(w))!.health, 'healthy');
  assert.equal(w.github.seen.filter((x) => x.endsWith('Results')).length, 2);
  for (let i = 0; i < 400; i++) w.infra.commit();
  w.github.seen = [];
  const s = await read(w);
  assert.deepEqual([place(s)!.version, place(s)!.health], ['1', 'unknown']);
  assert.equal(w.github.seen.filter((x) => x.endsWith('Results')).length, 5);
  assert.match(gaps(s, 'result').join(), /last 500 commits/);
});

test('result: older versions whose results were not read are named as a gap', async () => {
  const w = checkoutOnly();
  w.result(w.set('prod', '1'), 'prod', 'SUCCESS');
  for (let i = 0; i < 100; i++) w.infra.commit();
  w.result(w.set('prod', '2'), 'prod', 'SUCCESS');
  const s = await read(w);
  assert.deepEqual(s.deployments.map((d) => d.status), ['done', 'unknown']);
  assert.match(gaps(s, 'result', null).join(), /last 100 commits/);
});

test('result: when the results cannot be read, nothing is healthy and the board says why', async () => {
  const w = checkoutOnly();
  w.result(w.set('test', '1'), 'test', 'SUCCESS');
  w.github.instead = (what) => (what.endsWith('Results') ? new Response('', { status: 502 }) : undefined);
  const s = await read(w);
  assert.deepEqual([place(s)!.version, place(s)!.health], ['1', 'unknown']);
  assert.match(gaps(s, 'result').join(), /GitHub did not answer/);
  // One status is missing: an older "healthy" could hide a newer failure.
  w.github.instead = async (what, body) => what.endsWith('Results')
    ? Response.json({ ...await answerOf(w.github, body), errors: [{ path: ['repository', 'object', 'history', 'nodes', 0, 'status'] }] }) : undefined;
  assert.equal(place(await read(w))!.health, 'unknown');
});

test('place: a missing or unreadable file has no place, and the gap says what to look at', async () => {
  const w = checkoutOnly();
  w.set('test', '1');
  const missing = await read(w);
  assert.equal('prod' in missing.apps.checkout!, false);
  assert.match(gaps(missing, 'version').join(), /no k8s\/prod\/checkout\/kustomization\.yaml on branch main of harbor-shop\/infra/);
  w.infra.commit({ files: { [file('test', 'checkout')]: kustomization({ catalog: '1' }) } });
  assert.match(gaps(await read(w), 'version').join(), /ghcr\.io\/harbor-shop\/checkout/);
  w.infra.commit({ files: { [file('test', 'checkout')]: `${kustomization({ checkout: '2' })}${TOO_LONG}` } });
  assert.deepEqual((await read(w)).apps.checkout, {}, 'only a part of the file was given');
  w.infra.commit({ files: { [file('test', 'checkout')]: null } });
  const deleted = await read(w);
  assert.deepEqual(deleted.apps.checkout, {});
  assert.equal(list(deleted).length, 1, 'the history is still known');
});

// ---- rule 5: releases
test('releases: what test and production had, newest first by the date of their commits', async () => {
  const w = checkoutOnly();
  const [a, b, c, d] = [w.build(), w.build(), w.build(), w.build()];
  w.set('prod', a);
  const up = w.set('test', c);
  w.set('test', b); // back on test: b is still the older one
  const s = await read(w);
  assert.deepEqual(list(s), [c, b, a]);
  assert.ok(!list(s).includes(d), 'it never reached an environment');
  assert.deepEqual([s.releases.checkout![0]!.at, s.releases.checkout![2]!.at], [w.infra.commits.get(up)!.at, null]);
  assert.deepEqual([s.releases.checkout![0]!.label, s.releases.checkout![0]!.commit], [c.slice(0, 7), c]);
});

test('releases: with a version that names no commit, the order is when each first appeared', async () => {
  const w = checkoutOnly();
  const [a, b] = [w.build(), w.build()];
  w.set('test', b);
  w.set('test', '0.4.0');
  w.set('test', a);
  const s = await read(w);
  assert.deepEqual(list(s), [a, '0.4.0', b]);
  w.set('test', b); // back again: it is still the oldest
  assert.deepEqual(list(await read(w)), [a, '0.4.0', b]);
  assert.deepEqual(s.releases.checkout![1], { version: '0.4.0', label: '0.4.0', commit: null, title: '', by: '', at: s.releases.checkout![1]!.at, migration: null, tested: { test: 'unknown' }, changes: null });
});

test('releases: when test and production begin in one commit, the one on test counts as newer', async () => {
  const w = checkoutOnly();
  w.infra.commit({ files: { [file('prod', 'checkout')]: kustomization({ checkout: '0.4.0' }), [file('test', 'checkout')]: kustomization({ checkout: '0.5.0' }) } });
  assert.deepEqual(list(await read(w)), ['0.5.0', '0.4.0']);
});

test('releases: a version on production that left test before what was read is older than all that were read there', async () => {
  const w = checkoutOnly();
  w.set('test', '1.0');
  for (let i = 0; i < 30; i++) w.infra.commit({ files: { [file('test', 'checkout')]: kustomization({ checkout: '1.1', sidecar: `${i}` }) } });
  w.set('prod', '1.0'); // after 1.1 reached test
  const s = await read(w);
  assert.deepEqual(list(s), ['1.1', '1.0']);
  assert.equal(appStatus(w.config, w.config.apps[0]!, { ...s, can: { targets: ['pin'] } }).kind, 'unconfirmed', '1.1 waits, and it is not "same"');
});

test('releases: tested is the last result on test, also from an earlier time there', async () => {
  const w = checkoutOnly();
  w.result(w.set('test', '1'), 'test', 'SUCCESS');
  w.result(w.set('test', '2'), 'test', 'FAILURE');
  w.set('test', '1');
  w.result(w.set('test', '3'), 'test', 'PENDING');
  const tested = async () => (await read(w)).releases.checkout!.map((r) => [r.version, r.tested?.test]);
  assert.deepEqual(await tested(), [['3', 'unknown'], ['2', 'failed'], ['1', 'healthy']]);
  w.result(w.set('test', '1'), 'test', 'FAILURE');
  assert.deepEqual((await tested()).at(-1), ['1', 'failed']);
});

// ---- the gate: over all the times when test asked for exactly this version, the newest result counts, as in the workflow
/** Production runs 1. Test had 2 with these results, one per time there, and 3 failed after each of them. Now Git asks for 2 again. */
function backOnTest(...results: (string | null)[]) {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  w.result(w.set('test', one), 'test', 'SUCCESS');
  w.result(w.set('prod', one), 'prod', 'SUCCESS');
  const times = results.map((state) => {
    const oid = w.set('test', two);
    if (state) w.result(oid, 'test', state);
    w.result(w.set('test', three), 'test', 'FAILURE');
    return oid;
  });
  return { ...w, one, two, three, times, back: w.set('test', two) };
}
const gate = (w: { config: BoardConfig }, s: Snapshot, version: string) => releaseAction(w.config, w.config.apps[0]!, { ...s, can: { targets: ['pin'] } }, version);
const DEPLOY = { action: 'deploy' };
const UNCONFIRMED = { action: null, why: 'unconfirmed' };
const UNHEALTHY = { action: null, why: 'unhealthy' };

test('gate: test confirmed 2, the migration of 3 failed, Git went back to 2, and nothing is ever reported again: 2 can be released', async () => {
  const w = backOnTest('SUCCESS');
  w.infra.commit({ message: 'Something else' }); // no result on a later commit either
  const s = await read(w);
  assert.deepEqual(gate(w, s, w.two), DEPLOY);
  assert.deepEqual(gate(w, s, w.three), { action: null, why: 'not-tested' });
  assert.deepEqual(place(s), { version: w.two, health: 'unknown', at: w.infra.commits.get(w.back)!.at, confirmedAt: w.infra.commits.get(w.times[0]!)!.statuses[0]!.createdAt }, 'nobody reported a health for now');
  assert.deepEqual(gaps(s, 'result'), [`No result for ${w.two.slice(0, 7)} on Test: none was found since it came back.`]);
});

test('gate: 2 is refused when it never had a result, whatever 1 and 3 had', async () => {
  for (const w of [backOnTest(), backOnTest(null), backOnTest(null, null)]) {
    const s = await read(w);
    assert.deepEqual([gate(w, s, w.two), place(s)!.confirmedAt], [UNCONFIRMED, undefined]);
  }
  const w = backOnTest(null);
  w.result(w.set('test', w.three), 'test', 'SUCCESS'); // of 3, and not of 2
  w.set('test', w.two);
  assert.deepEqual(gate(w, await read(w), w.two), UNCONFIRMED);
});

test('gate: a success of 2 is not one of 3', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  w.set('prod', one);
  w.result(w.set('test', two), 'test', 'SUCCESS');
  w.set('test', three);
  const s = await read(w);
  assert.deepEqual([gate(w, s, three), gate(w, s, two)], [UNCONFIRMED, DEPLOY]);
});

test('gate: the newest result of 2 counts, also when an older one is a success', async () => {
  for (const [results, expected] of [[['SUCCESS', 'FAILURE'], UNHEALTHY], [['SUCCESS', 'ERROR'], UNHEALTHY], [['SUCCESS', 'PENDING'], UNCONFIRMED], [['SUCCESS', 'EXPECTED'], UNCONFIRMED],
    [['SUCCESS', 'FAILURE', null], UNHEALTHY], [['FAILURE', 'SUCCESS'], DEPLOY], [['PENDING', 'SUCCESS', null], DEPLOY]] as const) {
    const w = backOnTest(...results);
    const s = await read(w);
    assert.deepEqual([gate(w, s, w.two), place(s)!.health, place(s)!.confirmedAt !== undefined], [expected, 'unknown', expected === DEPLOY], results.join());
  }
  for (const [state, expected] of [['FAILURE', UNHEALTHY], ['PENDING', UNCONFIRMED], ['SUCCESS', DEPLOY]] as const) {
    const w = backOnTest('SUCCESS');
    w.result(w.back, 'test', state); // of now
    const s = await read(w);
    assert.deepEqual([gate(w, s, w.two), place(s)!.confirmedAt], [expected, undefined], state);
  }
  const w = backOnTest('SUCCESS');
  w.result(w.times[0]!, 'test', 'FAILURE', '2026-12-23T09:59:00Z');
  w.infra.commits.get(w.times[0]!)!.statuses.shift(); // GitHub gives the newest one per name
  w.result(w.back, 'test', 'SUCCESS');
  assert.deepEqual(gate(w, await read(w), w.two), UNHEALTHY, 'the time of the result decides, not the order of the commits');
});

test('gate: the same tag with another digest is another image, so the result from before does not count for it', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  const pin = (digest: string) => `sha-${two}\n  digest: sha256:${digest}`;
  w.set('prod', one);
  w.result(w.set('test', pin('a')), 'test', 'SUCCESS');
  w.result(w.set('test', three), 'test', 'FAILURE');
  w.set('test', pin('a'));
  assert.deepEqual(gate(w, await read(w), two), DEPLOY);
  w.set('test', pin('b'));
  assert.deepEqual(gate(w, await read(w), two), UNCONFIRMED, 'the digest changed while it was there');
  w.result(w.set('test', three), 'test', 'FAILURE');
  w.set('test', pin('b'));
  assert.deepEqual(gate(w, await read(w), two), UNCONFIRMED);
  w.set('test', three);
  w.infra.commit({ files: { [file('test', 'checkout')]: kustomization({ checkout: 'x' }).replace('newTag: x', `digest: sha256:a\n  newTag: sha-${two}`) } });
  assert.deepEqual(gate(w, await read(w), two), DEPLOY, 'the first image again, written in another order');
});

test('gate: the success of another digest does not count either when a merge hides that it was another', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  const pin = (digest: string) => `sha-${two}\n  digest: sha256:${digest}`;
  w.set('prod', one);
  const first = w.set('test', pin('a')); // never a result
  const side = w.infra.commit({ branch: 'side', parents: [first] });
  w.set('test', three);
  w.result(w.set('test', pin('b')), 'test', 'SUCCESS');
  w.infra.commit({ message: 'Merge', parents: [side, w.set('test', pin('a'))] });
  w.result(w.set('test', three), 'test', 'FAILURE');
  w.set('test', pin('a'));
  assert.deepEqual(gate(w, await read(w), two), UNCONFIRMED);
});

test('gate: a failure that was reported late for an older time counts, also from an older page', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  w.result(w.set('test', two), 'test', 'FAILURE', '2026-12-23T09:59:00Z');
  w.set('test', three);
  for (let i = 0; i < 110; i++) w.infra.commit();
  w.set('prod', one);
  w.result(w.set('test', two), 'test', 'SUCCESS');
  w.set('test', three);
  w.set('test', two);
  assert.deepEqual(gate(w, await read(w), two), UNHEALTHY);
});

test('gate: the result from before is looked for on older pages, and what cannot be read does not count', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  w.set('prod', one);
  w.result(w.set('test', two), 'test', 'SUCCESS');
  for (let i = 0; i < 150; i++) w.infra.commit();
  w.result(w.set('test', three), 'test', 'FAILURE');
  w.set('test', two);
  assert.deepEqual(gate(w, await read(w), two), DEPLOY);
  assert.equal(w.github.seen.filter((x) => x.endsWith('Results')).length, 2);
  for (const readable of [1, 0]) {
    let page = 0;
    w.github.instead = (what) => (what.endsWith('Results') && ++page > readable ? new Response('', { status: 502 }) : undefined);
    const s = await read(w);
    assert.deepEqual(gate(w, s, two), { action: null, why: 'unread' }); // not "no result": GitHub did not give it
    assert.match(gaps(s, 'result').join(), /GitHub did not answer/);
    assert.ok(s.gaps.some((g) => g.env === 'test' && g.unread));
  }
});

test('gate: an older success does not count while the commit of a newer time was not read', async () => {
  // GitHub lists commits by their date. The one that brought 2 back has a date from long ago, so it stands behind everything else.
  for (const later of [false, true]) {
    const w = backOnTest('SUCCESS');
    const late = w.infra.commits.get(w.back)!;
    late.at = '2026-12-01T00:00:01Z';
    w.result(w.back, 'test', 'FAILURE', '2026-12-20T00:00:00Z');
    if (later) { w.result(w.set('test', w.three), 'test', 'FAILURE'); w.set('test', w.two); } // now it is one in between
    for (let i = 0; i < 3; i++) w.infra.commit();
    assert.deepEqual(gate(w, await read(w), w.two), UNHEALTHY);
    w.github.instead = async (what, body) => {
      if (!what.endsWith('Results')) return undefined;
      const answer = await answerOf(w.github, body);
      w.github.instead = again;
      const { history } = answer.data.repository.object;
      const from = history.nodes.findIndex((n: { oid: string }) => n.oid === w.back);
      history.nodes.splice(from, 1);
      history.pageInfo = { hasNextPage: true, endCursor: '1' };
      return Response.json(answer);
    };
    const again = (what: string) => (what.endsWith('Results') ? new Response('', { status: 502 }) : undefined);
    const s = await read(w);
    assert.deepEqual([gate(w, s, w.two), place(s)!.confirmedAt], [{ action: null, why: 'unread' }, undefined], String(later));
  }
});

test('gate: a merge hides a time of 2 from the history of the file, and its newest result still counts', async () => {
  // 2 was confirmed, then 3, and 2 again with this result, and 3 again. A pull request from the first 3 sets 2, so Git follows only that branch.
  for (const [hidden, ofThree] of [['FAILURE', null], ['FAILURE', 'SUCCESS'], ['PENDING', null]] as const) {
    const w = checkoutOnly();
    const [one, two, three] = [w.build(), w.build(), w.build()];
    w.set('prod', one);
    w.result(w.set('test', two), 'test', 'SUCCESS');
    const first = w.set('test', three);
    const side = w.set('test', two, { branch: 'side', parents: [first] });
    w.result(w.set('test', two), 'test', hidden);
    const last = w.set('test', three);
    if (ofThree) w.result(last, 'test', ofThree);
    w.set('test', two, { parents: [last, side] });
    const s = await read(w);
    assert.deepEqual([gate(w, s, two), place(s)!.health], [UNCONFIRMED, 'unknown'], `${hidden} ${ofThree}`);
  }
});

test('gate: two branches set the same version, and the failure on one of them counts', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  const text = (more: string) => ({ [file('test', 'checkout')]: kustomization({ checkout: `sha-${two}` }, more) });
  w.set('prod', one);
  w.result(w.set('test', two), 'test', 'SUCCESS');
  const between = w.set('test', three);
  const side = w.infra.commit({ branch: 'side', parents: [between], files: text('namePrefix: a-\n') });
  const main = w.infra.commit({ files: text('nameSuffix: -b\n') });
  w.result(main, 'test', 'FAILURE');
  w.infra.commit({ message: 'Merge', parents: [main, side], files: text('namePrefix: a-\nnameSuffix: -b\n') });
  assert.deepEqual(gate(w, await read(w), two), UNCONFIRMED);
});

test('gate: a failure while nobody can tell what the file asked for is not passed over', async () => {
  for (const [bad, more] of [['images: [', ''], [kustomization({ checkout: '2' }), TOO_LONG]] as const) {
    const w = checkoutOnly();
    for (const version of ['1', '2']) w.result(w.set('test', version), 'test', 'SUCCESS');
    w.set('prod', '1');
    w.result(w.infra.commit({ files: { [file('test', 'checkout')]: bad + more } }), 'test', 'FAILURE');
    w.set('test', '2');
    assert.deepEqual(gate(w, await read(w), '2'), UNCONFIRMED);
  }
});

test('gate: no more pages are read than the answer needs', async () => {
  const pages = async (more: Partial<BoardConfig['apps'][number]>, result: string | null) => {
    const w = checkoutOnly(more);
    w.set('test', '1');
    for (let i = 0; i < 150; i++) w.infra.commit();
    w.set('prod', '0');
    w.set('test', '2');
    const back = w.set('test', '1');
    if (result) w.result(back, 'test', result);
    await read(w);
    return w.github.seen.filter((x) => x.endsWith('Results')).length;
  };
  assert.deepEqual([await pages({}, null), await pages({}, 'SUCCESS'), await pages({ gate: 'none' }, null)], [2, 1, 1]);
});

test('gate: the files at the newest 100 results are looked at, once, and not more', async () => {
  for (const [after, expected, asked] of [[99, DEPLOY, 10], [100, UNCONFIRMED, 10]] as const) {
    const w = backOnTest('SUCCESS'); // one failure of 3 is newer
    w.set('test', w.three);
    for (let i = 1; i < after; i++) w.result(w.infra.commit(), 'test', 'FAILURE');
    w.set('test', w.two);
    const cache = new Map();
    assert.deepEqual(gate(w, await read(w, cache), w.two), expected, String(after));
    const files = () => w.github.seen.filter((x) => x.endsWith('Files')).length;
    assert.equal(files(), asked);
    await read(w, cache);
    assert.equal(files(), asked, 'they are kept in memory');
  }
});

test('gate: of two results at the same second the bad one counts', async () => {
  for (const results of [['SUCCESS', 'FAILURE'], ['FAILURE', 'SUCCESS']]) {
    const w = backOnTest(null, null);
    for (const [i, state] of results.entries()) w.result(w.times[i]!, 'test', state, '2026-12-20T00:00:00Z');
    const s = await read(w);
    assert.deepEqual([gate(w, s, w.two).action, place(s)!.confirmedAt], [null, undefined], results.join());
  }
});

test('place: production does not say that an earlier result counts', async () => {
  const w = checkoutOnly();
  w.result(w.set('prod', '1'), 'prod', 'SUCCESS');
  w.result(w.set('prod', '2'), 'prod', 'FAILURE');
  const back = w.set('prod', '1');
  assert.deepEqual(place(await read(w), 'prod'), { version: '1', health: 'unknown', at: w.infra.commits.get(back)!.at });
});

test('gate: a newer result that cannot be checked does not let an older success through', async () => {
  // The failure of now sits on a later commit. There are merges, so the board looks what the file said there, and GitHub does not answer.
  const w = backOnTest('SUCCESS');
  w.infra.commit({ message: 'Merge', parents: [w.infra.commit({ branch: 'side', parents: [w.back] }), w.back] });
  w.result(w.infra.branches.main!, 'test', 'FAILURE');
  assert.deepEqual(gate(w, await read(w), w.two), UNHEALTHY);
  w.github.instead = (what) => (what.endsWith('Files') ? new Response('', { status: 502 }) : undefined);
  const s = await read(w);
  assert.deepEqual([gate(w, s, w.two), place(s)!.health, place(s)!.confirmedAt], [{ action: null, why: 'unread' }, 'unknown', undefined]);
});

test('releases: an app without a test environment has only those of production, and a gap', async () => {
  const w = checkoutOnly({ gate: 'none', versions: { prod: versions('checkout').prod! } });
  w.result(w.set('prod', w.build()), 'prod', 'SUCCESS');
  const s = await read(w);
  assert.equal(list(s).length, 1);
  assert.equal(gaps(s, 'newest').length, 1);
  assert.equal(appStatus(w.config, w.config.apps[0]!, s).kind, 'newest-unknown');
});

test('releases: an app that never goes to production has those of its environment', async () => {
  const w = checkoutOnly({ target: undefined, versions: { test: versions('checkout').test! } });
  w.set('test', '1');
  const s = await read(w);
  assert.deepEqual([list(s), gaps(s, 'newest'), s.deployments], [['1'], [], []]);
});

// ---- rules 6 and 7: changes and migrations
test('changes: the commits in between that touch the paths, newest first, and the newest names the release', async () => {
  const w = checkoutOnly();
  const a = w.build('First');
  const mine = w.build('Refund button\n\nLong text');
  const lib = w.shop.commit({ message: 'Faster lib', by: 'Tom', login: null, files: { 'libs/a.ts': '2' } });
  const b = w.shop.commit({ message: 'Catalog only', by: 'Lena', files: { 'services/catalog/a.ts': '1', 'services/checkout-old/a.ts': '1' } });
  w.set('test', a);
  w.set('test', b);
  const [newest, oldest] = (await read(w)).releases.checkout!;
  assert.deepEqual(newest!.changes, [{ commit: lib, title: 'Faster lib', by: 'Tom', migration: false }, { commit: mine, title: 'Refund button', by: 'ida', migration: false }]);
  assert.deepEqual([newest!.title, newest!.by, newest!.migration], ['Faster lib', 'Tom', false]);
  assert.deepEqual([oldest!.changes, oldest!.migration, oldest!.title], [null, null, 'First'], 'nothing before it is known');
  const all = await read({ github: w.github, config: board([service('checkout', { paths: undefined })]) });
  assert.deepEqual(all.releases.checkout![0]!.changes!.map((c) => c.commit), [b, lib, mine]);
});

test('changes: a release where nothing touches the paths has none, and is named by its own commit', async () => {
  const w = checkoutOnly();
  w.set('test', w.build());
  w.set('test', w.shop.commit({ message: 'Catalog only', files: { 'services/catalog/a.ts': '1' } }));
  const [newest] = (await read(w)).releases.checkout!;
  assert.deepEqual([newest!.changes, newest!.title, newest!.migration], [[], 'Catalog only', false]);
});

test('changes: a range that is not ahead cannot be told', async () => {
  const w = checkoutOnly();
  const base = w.build();
  const side = w.shop.commit({ branch: 'side', parents: [base], message: 'Hotfix', files: { 'services/checkout/db/9.sql': '' } });
  const main = w.build();
  for (const v of [base, side, main]) w.set('test', v);
  const s = await read(w);
  assert.deepEqual(list(s), [main, side, base]);
  assert.deepEqual(s.releases.checkout!.map((r) => [r.changes?.length, r.migration]), [[undefined, null], [1, true], [undefined, null]], 'the side branch has its own history');
  assert.match(gaps(s, 'changes').join(), new RegExp(`${main.slice(0, 7)}.*not built on the release before`));
});

test('changes: a commit that a later merge hides from the history of its folder is still in its release', async () => {
  // The same migration is written on main and on a branch. After the merge, Git follows only the branch for this folder.
  const w = checkoutOnly();
  const base = w.build();
  const sql = { 'services/checkout/db/2.sql': 'new table' };
  const onMain = w.shop.commit({ message: 'New table', files: sql });
  const twin = w.shop.commit({ branch: 'side', parents: [base], message: 'New table', files: sql });
  const merge = w.shop.commit({ message: 'Merge', parents: [twin, onMain] });
  for (const v of [base, onMain, merge]) w.set('test', v);
  const s = await read(w);
  assert.deepEqual(list(s), [merge, onMain, base]);
  assert.deepEqual([s.releases.checkout![1]!.migration, s.releases.checkout![1]!.changes?.map((c) => c.commit)], [true, [onMain]]);
});

test('migration: a release from before the folder existed has none', async () => {
  const w = checkoutOnly({ migrations: ['services/checkout/later'] });
  for (const v of [w.build(), w.build(), w.build('New table', 'services/checkout/later/1.sql')]) w.set('test', v);
  const s = await read(w);
  assert.deepEqual([s.releases.checkout!.map((r) => r.migration), gaps(s, 'migrations')], [[true, false, null], []]);
});

test('changes: a range of more than 100 commits cannot be told, but a migration in what was read is one', async () => {
  const w = checkoutOnly();
  w.set('test', w.build());
  w.build('New table', 'services/checkout/db/2.sql');
  for (let i = 0; i < 100; i++) w.shop.commit({ files: { 'services/catalog/a.ts': `${i}` } });
  w.set('test', w.shop.branches.main!);
  for (let i = 0; i < 101; i++) w.shop.commit({ files: { 'services/catalog/a.ts': `x${i}` } });
  w.set('test', w.shop.branches.main!);
  const s = await read(w);
  assert.deepEqual(s.releases.checkout!.map((r) => [r.changes, r.migration]), [[null, null], [null, true], [null, null]]);
  assert.match(gaps(s, 'changes').join(), /more than 100 commits/);
});

test('changes: an old branch that is merged late can lie behind what was read of a path, and is then unknown and not empty', async () => {
  const w = checkoutOnly();
  const side = w.shop.commit({ branch: 'side', parents: [w.build()], message: 'New table', files: { 'services/checkout/db/9.sql': '' } });
  for (let i = 0; i < 100; i++) w.build('Work', 'services/checkout/db/3.sql');
  const before = w.shop.branches.main!;
  const merge = w.shop.commit({ message: 'Merge', parents: [before, side], files: { 'services/checkout/db/9.sql': '' } });
  for (const v of [before, merge]) w.set('test', v);
  const s = await read(w);
  assert.deepEqual([s.releases.checkout![0]!.version, s.releases.checkout![0]!.changes, s.releases.checkout![0]!.title], [merge, null, 'Merge']);
  assert.match(gaps(s, 'changes').join(), /not read that far/);
});

test('migration: when only the history of its folder is not known, the changes are still shown and the gap is about migrations', async () => {
  const w = checkoutOnly({ paths: undefined });
  w.set('test', w.build());
  w.set('test', w.build());
  w.github.instead = (what) => (what.includes('Paths') ? new Response('', { status: 500 }) : undefined);
  const s = await read(w);
  assert.deepEqual([s.releases.checkout![0]!.changes!.length, s.releases.checkout![0]!.migration, gaps(s, 'changes')], [1, null, []]);
  assert.match(gaps(s, 'migrations').join(), /GitHub did not answer/);
});

test('migration: without folders, and with a folder that no commit touches, nobody can tell', async () => {
  for (const [migrations, text] of [[undefined, /not checked/], [['services/checkout/typo'], /services\/checkout\/typo/]] as const) {
    const w = checkoutOnly({ migrations: migrations && [...migrations] });
    w.set('test', w.build());
    w.set('test', w.build());
    const s = await read(w);
    assert.deepEqual(s.releases.checkout!.map((r) => r.migration), [null, null]);
    assert.equal(s.releases.checkout![0]!.changes!.length, 1);
    assert.match(gaps(s, 'migrations').join(), text);
  }
});

test('migration: a commit in between that touches a folder, with or without a slash at its end', async () => {
  const w = checkoutOnly({ migrations: ['services/checkout/db/'] });
  w.set('test', w.build());
  const oid = w.build('New table', 'services/checkout/db/2.sql');
  w.set('test', w.build());
  const [newest] = (await read(w)).releases.checkout!;
  assert.equal(newest!.migration, true);
  assert.deepEqual(newest!.changes!.filter((c) => c.migration).map((c) => c.commit), [oid]);
});

test('changes: a commit that does not exist, or a repository nobody may see, is a gap and not an error', async () => {
  const w = checkoutOnly();
  const [a, gone] = [w.build(), '1'.repeat(40)];
  w.set('test', a);
  w.set('test', gone);
  const s = await read(w);
  assert.deepEqual(s.releases.checkout!.map((r) => [r.version, r.commit, r.changes, r.migration]), [[gone, null, null, null], [a, a, null, null]]);
  assert.match(gaps(s, 'changes').join(), /1111111/);
  delete w.github.repos[SHOP];
  const hidden = await read(w);
  assert.equal(place(hidden)!.version, gone);
  assert.match(gaps(hidden, 'changes').join(), /harbor-shop\/shop/);
});

test('an app without a code repository of its own, whose tags are only labels, is shown with gaps', async () => {
  const w = checkoutOnly({ repo: INFRA, paths: undefined, migrations: undefined });
  w.result(w.set('test', '0.4.0'), 'test', 'SUCCESS');
  w.set('prod', '0.4.0');
  w.result(w.set('test', '0.5.0'), 'test', 'SUCCESS');
  const s = await read(w);
  assert.deepEqual([place(s)!.version, place(s)!.health, place(s, 'prod')!.version], ['0.5.0', 'healthy', '0.4.0']);
  assert.match(gaps(s, 'changes').join(), /0\.5\.0, 0\.4\.0.*names no commit/);
  assert.ok(!w.github.seen.some((x) => x.includes('compare') || x.endsWith('Code')), 'there is nothing to ask');
});

// ---- rule 8: deployments
test('deployments: production only, with who, from, mode and result', async () => {
  const w = checkoutOnly();
  const [a, b] = [w.build(), w.build()];
  w.set('test', a);
  w.result(w.set('prod', a, { message: 'Release\n\nReleased-by: tom\r\nReleased-by:  oskar \r\n\r\nSecret notes' }), 'prod', 'SUCCESS');
  w.result(w.set('prod', b, { by: 'Lena', login: null }), 'prod', 'PENDING');
  const last = w.set('prod', a, { by: 'Tom' });
  const s = await read(w);
  assert.deepEqual(s.deployments.map((d) => [d.from, d.to, d.by, d.mode, d.status]), [[b, a, 'tom', 'rollback', 'unknown'], [a, b, 'Lena', 'deploy', 'unknown'], [null, a, 'oskar', null, 'done']]);
  assert.equal(s.deployments[0]!.url, `https://github.com/harbor-shop/infra/commit/${last}`);
  assert.equal(new Set(s.deployments.map((d) => d.id)).size, 3);
  assert.doesNotMatch(JSON.stringify(s), /Secret notes/);
  w.result(last, 'prod', 'PENDING');
  assert.equal((await read(w)).deployments[0]!.status, 'running');
  w.result(last, 'prod', 'ERROR');
  assert.equal((await read(w)).deployments[0]!.status, 'failed');
});

// ---- rule 9: blocked versions
test('blocked: entries match by 7 to 40 characters, with or without sha-, and folded text is read whole', async () => {
  const w = checkoutOnly();
  const [a, b, d] = [w.build(), w.build(), w.build()];
  for (const v of [a, b, d]) w.set('test', v);
  w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: ${a.slice(0, 7)}\n  reason: 'Refunds: paid\n    twice'\n  by: tom\n- app: checkout\n  version: sha-${b}\n  reason: B\n- app: catalog\n  version: ${d}\n  reason: another app\n- app: checkout\n  version: '9999999'\n  reason: nothing\n` } });
  const s = await read(w);
  assert.deepEqual(s.blocked, { [`checkout@${a}`]: 'Refunds: paid twice', [`checkout@${b}`]: 'B' });
  assert.deepEqual(gaps(s, 'blocks', null), []);
});

test('blocked: digits that look like a number are still text', async () => {
  const w = checkoutOnly();
  const oid = `123456e7${'0'.repeat(32)}`;
  w.set('test', oid);
  w.infra.commit({ files: { 'k8s/blocked.yaml': 'blocked:\n- app: checkout\n  version: 123456e7\n  reason: Broken\n' } });
  assert.deepEqual((await read(w)).blocked, { [`checkout@${oid}`]: 'Broken' });
});

test('blocked: no file in the target, no such file, or one that cannot be understood is a gap', async () => {
  const w = checkoutOnly();
  const v = w.build();
  w.set('test', v);
  const none = await read({ github: w.github, config: board(w.config.apps, { blocked: undefined }) });
  assert.match(gaps(none, 'blocks', null).join(), /cluster/);
  for (const text of [null, '', `blocked: []\n${TOO_LONG}`, 'blocked:\n', 'blocked: [', 'checkout: x\n', `blocked:\n- ${v}\n`]) {
    w.infra.commit({ files: { 'k8s/blocked.yaml': text } });
    assert.match(gaps(await read(w), 'blocks', null).join(), /k8s\/blocked\.yaml/, String(text));
  }
  w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: checkout\n- app: checkout\n  version: ${v}\n` } });
  const half = await read(w);
  assert.deepEqual(gaps(half, 'blocks', null), ['Blocked versions are not known for "cluster": the board cannot use entry 1 of k8s/blocked.yaml (checkout, no version). It needs an app and a version.']);
  assert.deepEqual(Object.keys(half.blocked), [`checkout@${v}`], 'what can be read still counts');
});

test('blocked: an entry with a typing mistake blocks nothing, so it is named and the rest still counts', async () => {
  const w = checkoutOnly();
  const [a, b] = [w.build(), w.build()];
  for (const v of [a, b]) w.set('test', v);
  const version = 'A version is 7 to 40 characters of a commit, only 0 to 9 and a to f, with or without sha- in front.';
  const entry = (app: string, version: string) => `- app: ${app}\n  version: ${version}\n  reason: x\n`;
  for (const [text, named] of [
    [entry('checkout', a.slice(0, 6)), `(checkout, ${a.slice(0, 6)}). ${version}`],
    [entry('checkout', `sha-${a.slice(0, 12).toUpperCase()}`), `(checkout, sha-${a.slice(0, 12).toUpperCase()}). ${version}`],
    [entry('checkout', `${a}0`), `(checkout, ${a}0). ${version}`],
    [entry('checkout', "''"), '(checkout, no version). It needs an app and a version.'],
    [entry('checkout', '[1]'), '(checkout, no version). It needs an app and a version.'],
    [entry("''", a), `(no app, ${a}). It needs an app and a version.`],
    [`- version: ${a}\n`, `(no app, ${a}). It needs an app and a version.`],
    ['- checkout\n', '(no app, no version). It needs an app and a version.'],
    [entry('Checkout', a), `(Checkout, ${a}). This board writes the app as checkout.`],
    [entry('checkout', 'x'.repeat(500)), `(checkout, ${'x'.repeat(60)}…). ${version}`],
  ] as const) {
    w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n${entry('checkout', b)}${text}` } });
    const s = await read(w);
    assert.deepEqual(gaps(s, 'blocks', null), [`Blocked versions are not known for "cluster": the board cannot use entry 2 of k8s/blocked.yaml ${named}`]);
    assert.deepEqual(Object.keys(s.blocked), [`checkout@${b}`]);
  }
  w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n${entry('checkout', 'abc')}${entry('checkout', 'abd')}` } });
  assert.equal(gaps(await read(w), 'blocks', null).length, 2, 'each on its own');
  // An old version is not on the board any more, and the file can have apps that this board does not show, with tags of their own.
  w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n${entry('checkout', '1234567')}${entry('payments', a)}${entry('payments', '1.10')}` } });
  assert.deepEqual(gaps(await read(w), 'blocks', null), []);
  w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n${entry('payments', 'sha-abc')}` } });
  assert.match(gaps(await read(w), 'blocks', null).join(), /entry 1 of .* \(payments, sha-abc\)/, 'a commit for sure');
  // Nor is a tag wrong that the board has not read: older than what it read, or not on test yet.
  w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n${entry('checkout', '1.9')}` } });
  w.set('test', '1.10');
  assert.deepEqual(gaps(await read(w), 'blocks', null), []);
});

test('blocked: an entry without a reason still blocks', async () => {
  for (const reason of ['', "  reason: ''\n", "  reason: ' '\n", '  reason: [a]\n']) {
    const w = checkoutOnly();
    w.set('prod', w.build());
    const v = w.build();
    w.result(w.set('test', v), 'test', 'SUCCESS');
    w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: ${v}\n${reason}` } });
    const s = await read(w);
    assert.equal(releaseAction(w.config, w.config.apps[0]!, { ...s, can: { targets: ['pin'] } }, v).why, 'blocked', reason);
  }
});

test('blocked: an image tag with a short commit matches too, in both directions', async () => {
  for (const [tag, entry] of [['sha-abc1234', 'abc1234'], ['sha-abc1234', `abc1234${'0'.repeat(33)}`], ['abc1234f', 'sha-abc1234'], ['1.10', '1.10']] as const) {
    const w = checkoutOnly();
    w.set('test', tag);
    w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: ${entry}\n  reason: Broken\n` } });
    const s = await read(w);
    assert.deepEqual([s.blocked, gaps(s, 'blocks', null)], [{ [`checkout@${tag}`]: 'Broken' }, []], `${tag} ${entry}`);
  }
});

test('blocked: a target that releases by tag has no such list, and the board says so', async () => {
  const w = checkoutOnly();
  w.set('test', '1');
  const s = await read({ github: w.github, config: { ...w.config, targets: { cluster: { type: 'tag', repo: SHOP, prefix: 'v' } } } });
  assert.match(gaps(s, 'blocks', null).join(), /by tag/);
});

// ---- asking
test('versions, results and blocks come from the configured branch, never from main', async () => {
  const w = harborShop();
  const { one, two, three } = w.commits;
  const s = await read(w);
  assert.deepEqual([place(s, 'test', 'catalog')!.version, place(s, 'prod', 'catalog')!.version], [three, one]);
  assert.deepEqual([place(s, 'test', 'catalog')!.health, place(s, 'prod', 'catalog')!.health], ['healthy', 'healthy']);
  assert.deepEqual(Object.keys(s.blocked), [`checkout@${two}`]);
  assert.doesNotMatch(JSON.stringify(s), /9\.9\.9|Only on main/);
  // The same board without a branch reads main.
  const onMain = structuredClone(w.config);
  for (const target of Object.values(onMain.targets)) if (target.type === 'pin') delete target.branch;
  for (const app of onMain.apps) for (const from of Object.values(app.versions)) delete from.branch;
  const m = await read({ github: w.github, config: onMain });
  assert.deepEqual([place(m, 'test', 'catalog')!.wanted, place(m, 'prod', 'catalog')!.wanted, Object.keys(m.blocked)], ['9.9.9', '9.9.9', [`checkout@${one}`]]);
});

test('asking: 10 files in a request, 4 requests at a time, and all of them see the same commit', async () => {
  const w = harborShop();
  const apps = Array.from({ length: 35 }, (_, i) => service(`app${i}`, { paths: undefined, migrations: undefined }));
  w.infra.commit({ files: Object.fromEntries(apps.flatMap((a) => ['test', 'prod'].map((env) => [file(env, a.id), kustomization({ [a.id]: '1' })]))) });
  let moved = false;
  w.github.instead = () => {
    if (!moved && w.github.seen.filter((x) => x.endsWith('Versions')).length >= 2) {
      moved = true;
      w.infra.commit({ files: Object.fromEntries(apps.map((a) => [file('test', a.id), kustomization({ [a.id]: '2' })])) });
    }
    return undefined;
  };
  const s = await read({ github: w.github, config: board(apps, { blocked: undefined }) });
  assert.ok(moved);
  assert.equal(w.github.seen.filter((x) => x.endsWith('Versions')).length, 7);
  assert.equal(w.github.busiest, 4);
  assert.deepEqual([...new Set(apps.map((a) => s.apps[a.id]!.test!.version))], ['1'], 'no app is ahead of the others');
});

test('asking: what never changes is not asked twice, and an answer without a cache is the same', async () => {
  const w = checkoutOnly();
  w.set('test', w.build());
  w.set('test', w.build());
  const cache = new Map();
  const first = await read(w, cache);
  const asked = w.github.seen.length;
  assert.deepEqual(await read(w, cache), first);
  assert.deepEqual(w.github.seen.slice(asked).map((x) => x.split(' ').at(-1)).sort(), ['Blocked', 'Results', 'Versions']);
  assert.deepEqual(await read(w), first);
});

test('asking: a sign-in that ends in the middle of a read is no gap', async () => {
  for (const part of [/Versions/, /Results/, /Blocked/, /History/, /Code/, /compare/, /Paths/]) {
    const w = harborShop();
    const [far] = [w.shop.commit(), w.shop.commit()].reverse(); // a commit lies in between, so GitHub is asked to compare
    w.infra.commit({ branch: 'trial', files: { 'k8s/test/kustomization.yaml': kustomization({ catalog: `sha-${far}`, checkout: `sha-${w.commits.two}` }) } });
    let over = false;
    // Without the history of the code everything else is asked too.
    w.github.instead = (what) => ((over ||= part.test(what)) ? new Response('', { status: 401 }) : /History/.test(what) ? new Response('', { status: 500 }) : undefined);
    await assert.rejects(read(w), (e) => e instanceof Refused && e.problem.code === 'signed-out', String(part));
  }
});

test('access: what the App cannot reach is said once, in a sentence that names a way out', async () => {
  const { github } = checkoutOnly();
  github.tokens.set('ghu_1', { person: github.people.mona!, until: Infinity });
  const asked = (owner = 'Harbor-Shop') => readAccess(owner, createGitHub({ token: 'ghu_1', fetch: github.fetch }));
  const access = async (owner?: string) => (await asked(owner)).gaps;
  const [full] = github.installations as any[];
  assert.deepEqual(await access(), []);
  const [none, ...more] = await access('evil');
  assert.deepEqual([none!.app, none!.env, none!.what, more], [null, null, 'access', []]);
  assert.match(none!.text, /^GitHub shows nothing private of evil\. .*https:\/\/github\.com\/orgs\/evil\/sso, then sign out and in again\.$/);
  github.installations = [{ ...full, suspended_at: '2026-12-01T00:00:00Z' }];
  assert.match((await access())[0]!.text, /is paused for Harbor-Shop/);
  github.installations = [{ ...full, permissions: { contents: 'read', metadata: 'read' } }];
  assert.match((await access())[0]!.text, /lacks a permission for Harbor-Shop: statuses: read, checks: read, actions: write\./);
  assert.equal((await asked()).start, false);
  github.installations = [{ ...full, permissions: { ...full.permissions, actions: 'read' } }];
  assert.deepEqual([(await asked()).start, (await access())[0]!.text], [false, 'The App lacks a permission for Harbor-Shop: actions: write. An owner can grant it in the settings of the App.']);
  github.installations = [{ ...full, permissions: { ...full.permissions, checks: undefined } }];
  assert.deepEqual([(await asked()).start, (await access()).length], [true, 1], 'without the reasons of a refusal, but it can start');
  github.instead = () => Response.json({ total_count: 101, installations: [] });
  assert.deepEqual(await access(), [], 'it may be among those that were not listed');
  for (const strange of [() => new Response('', { status: 500 }), () => Response.json({}), () => Response.json({ total_count: 1, installations: [{ account: null }] })]) {
    github.instead = strange;
    assert.doesNotMatch(JSON.stringify(await access()), /undefined/);
  }
});

test('asking: a failed answer is not kept', async () => {
  const w = checkoutOnly();
  w.set('test', w.build());
  w.build();
  w.set('test', w.build());
  const cache = new Map();
  for (const failing of [/Code/, /compare/, /Paths/]) {
    w.github.instead = (what) => (failing.test(what) || /History/.test(what) ? new Response('', { status: 500 }) : undefined);
    const s = await read(w, cache);
    assert.deepEqual([s.releases.checkout![0]!.changes, s.releases.checkout![0]!.migration, s.releases.checkout![0]!.unread], [null, null, 'failed'], String(failing));
    assert.equal(s.unread, undefined);
    assert.equal((s.unordered?.checkout?.length ?? 0) > 0, failing.test('Code'), 'without their commits nobody knows the order of the versions');
    assert.match(gaps(s, 'changes').join(), /GitHub did not answer/, String(failing));
  }
  w.github.instead = () => undefined;
  const [newest] = (await read(w, cache)).releases.checkout!;
  assert.deepEqual([newest!.changes!.length, newest!.unread], [2, undefined]);
});

test('asking: one unreadable repository is a gap, nothing readable at all is a problem', async () => {
  const w = checkoutOnly();
  w.set('test', '1');
  const both = { github: w.github, config: board([service('checkout'), service('catalog', { versions: versions('catalog', { repo: 'harbor-shop/other' }) })]) };
  w.github.instead = (_, body) => (body?.variables?.name === 'other' ? new Response('', { status: 403 }) : undefined);
  const s = await read(both);
  assert.equal(place(s)!.version, '1');
  assert.equal(gaps(s, 'version', 'catalog').length, 2);
  w.github.instead = () => new Response('', { status: 401 });
  await assert.rejects(read(both), { name: 'Refused', message: 'Your sign-in has ended. Sign in again.' });
});

test('asking: a part of the versions that GitHub could not give is a gap', async () => {
  const w = checkoutOnly();
  w.set('test', '1');
  w.set('prod', '1');
  w.github.instead = async (what, body) => {
    if (!what.endsWith('Versions')) return undefined;
    const whole = await answerOf(w.github, body);
    whole.data.repository.ref.target.f1 = null;
    return Response.json({ ...whole, errors: [{ type: 'SERVICE_UNAVAILABLE', path: ['repository', 'ref', 'target', 'f1'] }] });
  };
  const s = await read(w);
  assert.deepEqual(Object.keys(s.apps.checkout!), ['test']);
  assert.match(gaps(s, 'version').join(), /GitHub did not/);
  // Only an older file is missing: since when the version is there would be wrong.
  w.set('prod', '2');
  w.github.instead = async (what, body) => {
    if (!what.endsWith('Versions')) return undefined;
    const whole = await answerOf(w.github, body);
    whole.data.repository.ref.target.f1.nodes[1].file = null;
    return Response.json({ ...whole, errors: [{ path: ['repository', 'ref', 'target', 'f1', 'nodes', 1, 'file'] }] });
  };
  const older = await read(w);
  assert.deepEqual([Object.keys(older.apps.checkout!), older.deployments], [['test'], []]);
});

// ---- the history of the code, and what it cannot prove
/** How often each kind of question was asked since the last time. */
const asked = (w: { github: FakeGitHub }) => {
  const kinds: Record<string, number> = {};
  for (const what of w.github.seen.splice(0)) { const kind = what.includes('compare') ? 'compare' : what.split(' ').at(-1)!; if (!/Versions|Results|Blocked/.test(kind)) kinds[kind] = (kinds[kind] ?? 0) + 1; }
  return kinds;
};
const commitsOf = (s: Snapshot) => s.releases.checkout!.map((r) => r.changes?.map((c) => c.commit) ?? null);

test('history: what the versions add is told from it, and a new version needs only its newest part', async () => {
  const w = checkoutOnly({ paths: undefined });
  const [a, b, c, d] = [w.build(), w.build('Long '.repeat(20).trim()), w.build(), w.build()];
  for (const v of [a, c]) w.set('test', v);
  const cache = new Map();
  const s = await read(w, cache);
  assert.deepEqual([commitsOf(s), asked(w)], [[[c, b], null], { History: 1, Paths: 1 }]);
  assert.equal(s.releases.checkout![0]!.changes![1]!.title, 'Long '.repeat(20).trim(), 'GitHub cuts its own headline');
  w.set('test', d);
  assert.deepEqual([commitsOf(await read(w, cache)), asked(w)], [[[d], [c, b], null], { Paths: 1 }], 'it was already read');
  const e = w.build();
  w.set('test', e);
  assert.deepEqual([commitsOf(await read(w, cache)), asked(w)], [[[e], [d], [c, b], null], { History: 1, Paths: 1 }]);
});

test('history: a version that is not on the default branch is asked for and compared, and not looked for again', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  const base = w.build();
  const first = w.shop.commit({ branch: 'side', parents: [base], message: 'Hotfix' });
  const side = w.shop.commit({ branch: 'side', message: 'Hotfix of the hotfix' });
  w.build();
  for (const v of [base, side]) w.set('test', v);
  const cache = new Map();
  assert.deepEqual([commitsOf(await read(w, cache)), asked(w)], [[[side, first], null], { History: 1, Code: 1, compare: 1 }]);
  await read(w, cache);
  assert.deepEqual(asked(w), {});
  w.set('test', '1'.repeat(40)); // in no branch at all
  await read(w, cache);
  assert.deepEqual(asked(w), { History: 1, Code: 1 });
  await read(w, cache);
  assert.deepEqual(asked(w), { Code: 1 });
});

test('history: at most 10 requests, and what is older is compared by GitHub', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  w.shop.page = 2;
  const all = Array.from({ length: 30 }, () => w.build());
  for (const n of [2, 5, 20, 29]) w.set('test', all[n]!);
  const between = (older: number, newer: number) => all.slice(older + 1, newer + 1).reverse();
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [[between(20, 29), between(5, 20), between(2, 5), null], { History: 10, Code: 1, compare: 2 }]);
});

test('history: a branch that began before what was read is not cut off', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  const base = w.build();
  const side = w.shop.commit({ branch: 'side', parents: [base], message: 'Old work' });
  const [older, next] = [w.build(), w.build()];
  const newer = w.shop.commit({ message: 'Merge', parents: [next, side] });
  for (const v of [older, next, newer]) w.set('test', v);
  w.shop.page = 3; // the three versions, and not the branch
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [[[newer, side], [next], null], { History: 1, compare: 1 }]);
});

test('history: a commit that the older version already has is not added, also when a wrong clock hides that', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  const at = (hour: number) => `2026-12-02T${hour}:00:00Z`;
  const shared = w.shop.commit({ message: 'Shared', at: at(13) });
  w.shop.commit({ message: 'A clock that is wrong', at: '2026-10-01T00:00:00Z' }); // built on the one above
  const older = w.shop.commit({ message: 'Older', at: at(15) });
  const side = w.shop.commit({ branch: 'side', parents: [shared], message: 'Side', at: at(14) });
  const newer = w.shop.commit({ message: 'Merge', parents: [older, side], at: at(16) });
  for (const v of [older, newer]) w.set('test', v);
  w.shop.page = 5; // everything but the wrong one, which alone shows that the older version has the shared one
  assert.deepEqual(w.shop.log(newer).map((c) => c.message), ['Merge', 'Older', 'Side', 'Shared', 'Start', 'A clock that is wrong']);
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [[[newer, side], null], { History: 1, Sizes: 1, compare: 1 }]);
  w.github.instead = (what) => (/Sizes/.test(what) ? new Response('', { status: 500 }) : undefined);
  assert.deepEqual(commitsOf(await read(w)), [[newer, side], null], 'without the count nothing is proven');
});

test('history: GitHub counts once for releases that follow each other, and one from a branch in between does not spoil it', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  for (let i = 0; i < 9; i++) w.build();
  const base = w.build();
  const a = w.build();
  const side = w.shop.commit({ branch: 'side', parents: [base], message: 'Hotfix' });
  const b = w.shop.commit({ message: 'Merge', parents: [a, side] });
  const topic = w.shop.commit({ branch: 'topic', parents: [a], message: 'Topic' });
  const c = w.shop.commit({ message: 'Merge', parents: [b, topic] });
  for (const v of [a, side, b, c]) w.set('test', v);
  w.shop.page = 7;
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [[[c, topic], [b, a], null, null], { History: 1, Sizes: 1 }]);
});

test('history: two reads at the same time share what they find, and one that fails does not harm the other', async () => {
  const w = checkoutOnly();
  for (const v of [w.build(), w.build(), w.build()]) w.set('test', v);
  w.shop.page = 2;
  const expected = await read(w);
  const cache = new Map();
  assert.deepEqual(await Promise.all([read(w, cache), read(w, cache)]), [expected, expected]);
  let failures = 2;
  w.github.instead = (what) => (/History/.test(what) && failures-- > 0 ? new Response('', { status: 502 }) : undefined);
  const again = new Map();
  assert.deepEqual(await Promise.all([read(w, again), read(w, again)]), [expected, expected]);
});

test('history: two beginnings that were joined, and a version from before that', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  const a = w.build();
  const other = w.shop.commit({ branch: 'import', parents: [], message: 'Another beginning' });
  const more = w.shop.commit({ branch: 'import', message: 'More of it' });
  const joined = w.shop.commit({ message: 'Join', parents: [a, more] });
  for (const v of [a, more, joined]) w.set('test', v);
  const s = await read(w);
  assert.deepEqual([list(s), commitsOf(s), asked(w)], [[joined, more, a], [[joined, a, w.shop.commits.get(a)!.parents[0]], null, null], { History: 1 }]);
  assert.match(gaps(s, 'changes').join(), new RegExp(`${more.slice(0, 7)}: not built on the release before`));
});

test('history: a merge of more branches than were asked for is compared by GitHub', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  const base = w.build();
  const sides = Array.from({ length: 11 }, (_, i) => w.shop.commit({ branch: `side${i}`, parents: [base], message: `Side ${i}` }));
  const merge = w.shop.commit({ message: 'Merge', parents: [base, ...sides] });
  const next = w.build();
  for (const v of [base, next]) w.set('test', v);
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [[[next, merge, ...sides.reverse()], null], { History: 1, compare: 1 }]);
});

test('history: a request that fails once is repeated, because without it every release is compared', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  const all = Array.from({ length: 5 }, () => w.build());
  for (const n of [0, 2, 4]) w.set('test', all[n]!);
  let failures = 1;
  w.github.instead = (what) => (/History/.test(what) && failures-- > 0 ? new Response('', { status: 502 }) : undefined);
  await read(w);
  assert.deepEqual(asked(w), { History: 2 });
  failures = 2;
  await read(w);
  assert.deepEqual(asked(w), { History: 2, Code: 1, compare: 2 });
});

test('history: from an answer with a part missing nothing is taken, and it is asked for again', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  const all = Array.from({ length: 5 }, () => w.build());
  for (const n of [0, 2, 4]) w.set('test', all[n]!);
  w.shop.page = 2;
  for (const spoil of [(nodes: any[]) => { nodes[0].parents = null; }, (nodes: any[]) => { nodes[0] = null; }, (nodes: any[]) => { nodes[0].parents.nodes = []; nodes[0].parents.totalCount = 0; }]) {
    let compares = true;
    const spoiled = async (what: string, body: any): Promise<Response | undefined> => {
      if (what.includes('compare') && !compares) return new Response('', { status: 500 });
      if (!what.endsWith('History') || !body.variables.cursor) return undefined;
      const { instead } = w.github;
      const whole = await answerOf(w.github, body);
      w.github.instead = instead;
      spoil(whole.data.repository.object.history.nodes);
      return Response.json({ ...whole, errors: [{ type: 'SERVICE_UNAVAILABLE', path: ['repository', 'object', 'history', 'nodes', 0] }] });
    };
    w.github.instead = spoiled;
    w.github.seen = [];
    const expected = [[all[4], all[3]], [all[2], all[1]], null];
    assert.deepEqual(commitsOf(await read(w)), expected);
    assert.equal(asked(w).compare, 1);
    compares = false;
    const cache = new Map();
    assert.deepEqual(commitsOf(await read(w, cache)), [expected[0], null, null]);
    asked(w);
    w.github.instead = () => undefined;
    assert.deepEqual([commitsOf(await read(w, cache)), asked(w)], [expected, { History: 1 }], 'the second read has all of it');
  }
});

test('paths: without a merge the newest release tells for all, as far down as its history goes', async () => {
  const w = checkoutOnly({ migrations: undefined, paths: ['services/checkout'] });
  const all = Array.from({ length: 12 }, (_, i) => w.build('Work', i % 4 === 3 ? 'README.md' : 'services/checkout/a.ts'));
  for (const n of [0, 2, 5, 8, 11]) w.set('test', all[n]!);
  const mine = (older: number, newer: number) => all.slice(older + 1, newer + 1).filter((oid) => all.indexOf(oid) % 4 !== 3).reverse();
  const expected = [mine(8, 11), mine(5, 8), mine(2, 5), mine(0, 2), null];
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [expected, { History: 1, Paths: 1 }]);
  w.shop.page = 5; // of the path: 10, 9, 8, 6, 5. So nobody knows yet whether 4 belongs to 5.
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [expected, { History: 3, Code: 1, Paths: 2 }]);
});

test('paths: a commit with a clock that is ahead is not lost behind a long release', async () => {
  const w = checkoutOnly({ migrations: undefined, paths: ['services/checkout'] });
  const first = w.build();
  const ahead = w.shop.commit({ message: 'A clock that is ahead', at: '2027-01-01T00:00:00Z', files: { 'services/checkout/b.ts': '' } });
  const second = w.shop.commit({ message: 'Docs', at: '2026-12-03T00:00:00Z', files: { 'README.md': '' } });
  for (let i = 0; i < 101; i++) w.build();
  for (const v of [first, second, w.shop.branches.main!]) w.set('test', v);
  assert.deepEqual([commitsOf(await read(w)), asked(w)], [[null, [ahead], null], { History: 2, Code: 1, Paths: 1 }]);
});

test('paths: in a release of more than 100 commits a migration is not lost behind a clock that is behind', async () => {
  const w = checkoutOnly({ paths: undefined });
  const docs = (at?: string) => w.shop.commit({ message: 'Docs', files: { 'README.md': `${w.shop.commits.size}` }, ...(at ? { at } : {}) });
  const first = docs();
  w.build('New table', 'services/checkout/db/2.sql');
  for (let i = 0; i < 110; i++) docs();
  w.shop.commit({ message: 'New table', at: '2026-10-01T00:00:00Z', files: { 'services/checkout/db/3.sql': '' } });
  const second = docs('2026-12-10T00:00:00Z');
  for (let i = 0; i < 99; i++) w.build('New table', `services/checkout/db/x${i}.sql`);
  for (const v of [first, second, w.shop.branches.main!]) w.set('test', v);
  assert.deepEqual((await read(w)).releases.checkout!.map((r) => r.migration), [true, true, null]);
});

test('paths: after a comparison by GitHub the newest release tells for all too, unless there can be a merge', async () => {
  const w = checkoutOnly({ paths: undefined });
  w.github.instead = (what) => (/History/.test(what) ? new Response('', { status: 500 }) : undefined);
  let query = '';
  const starts = async () => {
    query = '';
    const { instead } = w.github;
    w.github.instead = (what, body) => { if (what.endsWith('Paths')) query += body.query; return instead(what, body); };
    await read(w);
    w.github.instead = instead;
    return [...query.matchAll(/object\(oid: "(\w+)"/g)].map((m) => m[1]);
  };
  const all = [w.build(), w.build(), w.build()];
  for (const v of all) w.set('test', v);
  assert.deepEqual(await starts(), [all[2]]);
  // The merge is newer than the 100 commits that GitHub shows.
  for (let i = 0; i < 101; i++) w.build();
  const merge = w.shop.commit({ message: 'Merge', parents: [w.build(), w.shop.commit({ branch: 'side', parents: [all[2]!] })] });
  w.set('test', merge);
  assert.deepEqual(await starts(), [merge, all[2]]);
});

test('paths: a merged commit that a wrong clock hides behind older ones is not lost', async () => {
  const w = checkoutOnly({ migrations: undefined, paths: ['services/checkout'] });
  const older = w.build();
  const mine = w.shop.commit({ branch: 'side', parents: [older], message: 'Mine', files: { 'services/checkout/b.ts': '' } });
  w.shop.commit({ branch: 'side', message: 'A clock that is behind', at: '2026-10-01T00:00:00Z' });
  const main = w.shop.commit({ message: 'Work', at: '2026-12-04T00:00:00Z', files: { 'services/checkout/a.ts': 'x' } });
  const merge = w.shop.commit({ message: 'Merge', parents: [main, w.shop.branches.side!], files: { 'services/checkout/b.ts': '' } });
  const newest = w.build();
  for (const v of [older, merge, newest]) w.set('test', v);
  w.shop.page = 5; // from the newest: everything but the hidden one
  assert.deepEqual(commitsOf(await read(w)), [[newest], [merge, main, mine], null]);
});

test('paths: two apps on the same versions ask for a shared path once', async () => {
  const w = checkoutOnly();
  const config = board([service('checkout'), service('catalog', { versions: versions('checkout') })]);
  for (const v of [w.build(), w.build()]) w.set('test', v);
  let query = '';
  w.github.instead = (what, body) => { if (what.endsWith('Paths')) query += body.query; return undefined; };
  await read({ github: w.github, config });
  assert.equal(query.match(/path: "libs"/g)?.length, 1);
});

// ---- the words of a gap
test('gaps: the same gap begins with the same words for everybody, whatever the reason is', async () => {
  const first = {
    version: /^Version not readable: /, newest: /^New builds are not visible: /, history: /^Older versions are missing: /, result: /^No result for /,
    changes: /^Changes unknown( for .+)?: /, migrations: /^Migrations are not checked( for .+)?: /, blocks: /^Blocked versions are not known for ".+": /, runs: /^$/, numbers: /^$/, releasing: /^$/, access: /^$/, limit: /^$/,
  };
  const told = new Set<string>();
  const check = (s: Snapshot) => { for (const { what, text } of s.gaps) { told.add(what); assert.match(text, first[what]); assert.doesNotMatch(text, /gh auth|: .*: .*: /); } };
  check(await read(harborShop()));
  // One person may not see the repository, for the next one GitHub refuses, is busy, or is down.
  const reasons = new Set<string>();
  for (const answer of [undefined, new Response('', { status: 401 }), new Response('', { status: 403 }), new Response('', { status: 429, headers: { 'retry-after': '60' } }), new Response('', { status: 500 })]) {
    for (const part of [/Versions/, /Results/, /Blocked/, /Code/, /compare/, /Paths/]) {
      const w = harborShop();
      w.github.instead = (what, body) => ((part.test(what) || what.endsWith('History')) && !(what.endsWith('Versions') && body.variables.ref === 'refs/heads/main') ? answer?.clone() : undefined);
      // GitHub can say already to the first requests that it answers no more. Then there is no board, and the reason is the problem.
      const s = await read(w).catch((e) => { assert.ok(e instanceof Refused && e.problem.code === 'github-limit'); return null; });
      if (!s) continue;
      check(s);
      for (const text of gaps(s, 'version', 'website')) reasons.add(text);
      for (const text of gaps(s, 'version', 'search')) reasons.add(text);
    }
  }
  assert.ok(reasons.size > 4, 'the reasons differ');
  const long = checkoutOnly({ paths: ['typo'], migrations: ['typo'] });
  for (let i = 0; i < 31; i++) long.set('prod', long.build());
  for (let i = 0; i < 501; i++) long.infra.commit();
  check(await read(long));
  assert.deepEqual([...told].sort(), ['blocks', 'changes', 'history', 'migrations', 'newest', 'result', 'version']);
});

// ---- the whole shop
test('the whole snapshot of Harbor Shop', async () => {
  const w = harborShop();
  const { one, two, three, gone, start, checkoutUp, catalogUp, shipped } = w.commits;
  const s = await read(w);
  const at = (oid: string) => w.infra.commits.get(oid)!.at;
  const release = (oid: string, more: object) => ({ version: oid, label: oid.slice(0, 7), commit: oid, migration: null, changes: null, ...more });
  const label = (version: string, more: object) => ({ version, label: version, commit: null, title: '', by: '', migration: null, tested: { test: 'unknown' }, changes: null, ...more });
  const deployed = (app: string, oid: string, more: object) => ({ id: `${app}@${oid}`, app, env: 'prod', from: null, at: at(oid), by: 'ida', mode: null, status: 'done', url: `https://github.com/${INFRA}/commit/${oid}`, ...more });
  const reported = (oid: string) => ({ reportedAt: new Date(Date.parse(at(oid)) + 300_000).toISOString().replace('.000Z', 'Z') });
  const { gaps: found, ...rest } = s;
  assert.deepEqual(rest, {
    kind: 'live', config: w.config, readAt: '2026-12-23T10:00:00.000Z', dryRun: false,
    can: { targets: [], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true }, runs: [],
    releases: {
      catalog: [
        release(three, { title: 'Show delivery time', by: 'ida', at: at(catalogUp), tested: { test: 'healthy' }, changes: [{ commit: three, title: 'Show delivery time', by: 'ida', migration: null }] }),
        release(one, { title: 'Start the shop', by: 'lena', at: at(start), tested: { test: 'healthy' } })],
      checkout: [
        release(two, { title: 'Refunds by order line', by: 'tom', at: at(checkoutUp), tested: { test: 'healthy' }, migration: true, changes: [{ commit: two, title: 'Refunds by order line', by: 'tom', migration: true }] }),
        release(one, { title: 'Start the shop', by: 'lena', at: at(start), tested: { test: 'healthy' } })],
      mailer: [label('0.4.0', { at: at(start) }), label('1.10', { at: null })],
      reports: [release(gone, { commit: null, title: '', by: '', at: at(start), tested: {} })],
      search: [], payments: [], website: [],
    },
    apps: {
      catalog: { test: { version: three, health: 'healthy', at: at(catalogUp) }, prod: { version: one, health: 'healthy', at: at(start) } },
      checkout: { test: { version: two, health: 'healthy', at: at(checkoutUp) }, prod: { version: null, wanted: two, health: 'unknown', at: at(shipped) } },
      mailer: { test: { version: '0.4.0', health: 'unknown', at: at(start) }, prod: { version: '1.10', health: 'unknown', at: at(start) } },
      reports: { prod: { version: gone, health: 'unknown', at: at(start) } },
      search: {}, payments: {}, website: {},
    },
    deployments: [
      deployed('checkout', shipped, { from: one, to: two, by: 'oskar', mode: 'deploy', status: 'failed', ...reported(shipped) }),
      deployed('catalog', start, { to: one, ...reported(start) }), deployed('checkout', start, { to: one, ...reported(start) }),
      deployed('mailer', start, { to: '1.10', status: 'unknown' }), deployed('reports', start, { to: gone, status: 'unknown' }),
    ],
    blocked: { [`checkout@${two}`]: 'Refunds are paid twice' },
  });
  assert.deepEqual(found.map((g) => `${g.app} ${g.env} ${g.what}`).sort(), [
    'catalog null migrations', 'mailer null changes', 'mailer null migrations', 'mailer prod result', 'mailer test result',
    'payments prod version', 'payments test version', 'reports null changes', 'reports null newest', 'reports prod result',
    'search prod version', 'search test version', 'website prod version', 'website test version',
  ]);
  const text = (app: string) => found.find((g) => g.app === app && g.what === 'version')!.text;
  assert.match(text('payments'), /no branch gone in harbor-shop\/infra/);
  assert.match(text('website'), /harbor-shop\/secret/);
});

test('more than two environments, and only the last one is released to: results of the one before it, deployments to it, and versions of all', async () => {
  const w = checkoutOnly();
  w.config.environments = [{ id: 'dev', name: 'Dev' }, { id: 'test', name: 'Stage' }, { id: 'prod', name: 'Production' }];
  w.config.apps[0]!.versions.dev = { ...w.config.apps[0]!.versions.test!, file: 'k8s/dev/checkout/kustomization.yaml' };
  const a = w.build();
  for (const env of ['test', 'prod']) w.result(w.set(env, a), env, 'SUCCESS');
  const b = w.build('Only on Dev');
  w.set('dev', b);
  const s = await read(w);
  assert.deepEqual(s.gaps.filter((g) => g.app === null && g.what === 'newest'), []);
  assert.deepEqual(s.releases.checkout!.map((r) => [r.version, r.title, r.tested]), [[b, 'Only on Dev', { test: 'unknown' }], [a, 'Work', { test: 'healthy' }]]);
  assert.deepEqual(s.deployments.map((d) => d.env), ['prod']);
});

test('configuration only: when every change is in such a folder and none in the code of the app, and it is never a guess', async () => {
  const w = checkoutOnly({ paths: ['services/checkout'], configuration: ['proxy/routes'] });
  const start = w.build('Start');
  const release = async (...paths: string[]) => { for (const path of paths) w.build(path, path); const oid = w.shop.branches.main!; w.set('test', oid); return oid; };
  w.set('test', start);
  w.build('Routes before', 'proxy/routes/a.yaml');
  const versions = [
    [await release('proxy/routes/a.yaml'), true, 2],
    [await release('proxy/routes/a.yaml', 'README.md'), true, 1], // what belongs to no app is no change of it
    [await release('proxy/routes/a.yaml', 'services/checkout/a.ts'), false, 2],
    [await release('services/checkout/a.ts'), false, 1],
    [await release('README.md'), null, 0],
    [w.shop.commit({ message: 'Both', files: { 'proxy/routes/a.yaml': 'x', 'services/checkout/a.ts': 'x' } }), false, 1],
    [w.shop.commit({ message: 'And a migration', files: { 'proxy/routes/a.yaml': 'y', 'services/checkout/db/2.sql': 'y' } }), false, 1],
  ] as const;
  for (const [oid] of versions.slice(5)) w.set('test', oid);
  const s = await read(w);
  const of = (all: Snapshot) => versions.map(([oid]) => { const r = all.releases.checkout!.find((x) => x.version === oid)!; return [oid, r.configuration, r.changes?.length]; });
  assert.deepEqual(of(s), versions);
  assert.equal(s.releases.checkout!.at(-1)!.configuration, null, 'the oldest one has nothing to be compared with');
  w.github.instead = (what) => (what.endsWith('Paths') ? new Response('', { status: 502 }) : undefined);
  assert.ok((await read(w)).releases.checkout!.every((r) => r.configuration === null), 'nobody could look');
  delete w.config.apps[0]!.configuration;
  w.github.instead = () => undefined;
  assert.ok((await read(w)).releases.checkout!.every((r) => !('configuration' in r)));
});

test('the rules on this snapshot: without a result on test nothing is ready, and nothing can be started yet', async () => {
  const w = harborShop();
  const s = await read(w);
  const kinds = (can: Snapshot['can']) => Object.fromEntries(w.config.apps.map((a) => [a.id, appStatus(w.config, a, { ...s, can }).kind]));
  const rest = { checkout: 'failed', reports: 'newest-unknown', search: 'unknown', payments: 'unknown', website: 'unknown' };
  assert.deepEqual(kinds(s.can), { ...rest, catalog: 'by-hand', mailer: 'by-hand' });
  assert.deepEqual(kinds({ ...s.can, targets: ['pin'] }), { ...rest, catalog: 'ready', mailer: 'unconfirmed' });
  const checkout = w.config.apps[1]!;
  const able = { ...s, can: { targets: ['pin' as const] } };
  assert.deepEqual(earlierVersions(w.config, checkout, able), [w.commits.one]);
  assert.equal(releaseAction(w.config, checkout, able, w.commits.two).why, 'blocked');
});
