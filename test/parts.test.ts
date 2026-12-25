// A read in parts: what is known after each one, that all of them belong to the same commit, and that together they are the
// board of before.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { BoardConfig, Snapshot } from '../src/contract.ts';
import { createGitHub } from '../src/github/client.ts';
import { openBoard, readBoard, type Cache } from '../src/github/read.ts';
import { appStatus, earlierVersions, neededRows, releaseAction } from '../src/model.ts';
import type { FakeGitHub } from './fake-github.ts';
import { board, checkoutOnly, file, INFRA, kustomization, service, versions } from './fixtures/harbor-shop.ts';
import { asBefore, readBoard as readAsBefore } from './old-read.ts';
import { world } from './random-shop.ts';

interface World { github: FakeGitHub; config: BoardConfig }
const NOW = Date.parse('2026-12-23T10:00:00Z');
const can = (s: Snapshot): Snapshot => ({ ...s, can: { ...s.can, targets: ['pin'] } });
/** With more than ten version files a board asks for a few edits first. These apps make it large, and nobody looks at them. */
const large = ({ github, config }: World): World => ({ github, config: { ...config, apps: [...config.apps, ...Array.from({ length: 5 }, (_, i) => service(`filler${i}`))] } });
const seen = (s: Snapshot): Snapshot => {
  const without = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).filter(([id]) => !id.startsWith('filler')));
  const { unread, ...rest } = s;
  const left = without(unread ?? {});
  return { ...rest, apps: without(s.apps), releases: without(s.releases), gaps: s.gaps.filter((g) => !g.app?.startsWith('filler')), ...(Object.keys(left).length ? { unread: left } : {}) };
};
/** Opens a board and keeps what it showed first. */
async function open({ github, config }: World, cache: Cache = new Map()) {
  let first: Snapshot | undefined;
  const reading = await openBoard({ config, github: createGitHub({ token: 't', fetch: github.fetch }), now: NOW, dryRun: false, cache, early: (s) => { assert.equal(first, undefined, 'once'); first = seen(can(s)); } });
  return { first: first!, reading, now: () => seen(can(reading.snapshot())), rows: (n: number, ...apps: string[]) => new Map((apps.length ? apps : config.apps.map((a) => a.id)).map((id) => [id, n])) };
}
const status = ({ config }: World, s: Snapshot, n = 0) => appStatus(config, config.apps[n]!, s);
const kinds = (github: FakeGitHub) => { const found: Record<string, number> = {}; for (const what of github.seen.splice(0)) { const kind = what.includes('compare') ? 'compare' : what.split(' ').at(-1)!; found[kind] = (found[kind] ?? 0) + 1; } return found; };

/** Checkout with many releases. Test runs the newest, production the one before it, both with a result. */
function busy(releases = 12) {
  const w = checkoutOnly();
  const all = Array.from({ length: releases }, (_, i) => w.build(`Release ${i}`));
  for (const [i, v] of all.entries()) { w.result(w.set('test', v), 'test', 'SUCCESS'); if (i < releases - 1) w.result(w.set('prod', v), 'prod', 'SUCCESS'); }
  return { ...w, all };
}

test('parts: first what runs now, with its health and since when, from little', async () => {
  const w = busy();
  const queries: string[] = [];
  w.github.instead = (what, body) => { if (body?.query) queries.push(`${what.split(' ').at(-1)} ${body.query}`); return undefined; };
  const { first } = await open(large(w));
  const [next, now] = [w.all.at(-1)!, w.all.at(-2)!];
  const at = (oid: string) => w.infra.commits.get(oid)!.at;
  const last = w.infra.log(w.infra.branches.main!, file('prod', 'checkout'))[0]!;
  assert.deepEqual(first.apps.checkout, { test: { version: next, health: 'healthy', at: at(w.infra.branches.main!) }, prod: { version: now, health: 'healthy', at: last.at } });
  assert.deepEqual([first.unread, status(w, first)], [{ checkout: 'loading' }, { kind: 'unread', guess: 'ready', unread: 'loading' }]);
  assert.ok(first.releases.checkout!.every((r) => r.unread === 'loading' && r.changes === null && r.migration === null));
  assert.deepEqual(queries.slice(0, 3).map((q) => q.split(' ')[0]).sort(), ['Blocked', 'Results', 'Versions']);
  assert.match(queries.find((q) => q.startsWith('Versions'))!, /history\(first: 3, path/);
});

test('parts: then all that the rules need, and only then what the releases bring', async () => {
  const w = busy();
  const whole = can(await readBoard({ config: w.config, github: createGitHub({ token: 't', fetch: w.github.fetch }), now: NOW, dryRun: false, cache: new Map() }));
  const { now, reading, rows } = await open(w);
  const facts = now();
  const app = w.config.apps[0]!;
  assert.equal(facts.unread, undefined);
  assert.deepEqual(facts.apps, whole.apps);
  assert.deepEqual(facts.deployments, whole.deployments);
  assert.deepEqual(earlierVersions(w.config, app, facts), earlierVersions(w.config, app, whole));
  assert.deepEqual(facts.releases.checkout!.map((r) => [r.version, r.tested, r.at, r.unread]), whole.releases.checkout!.map((r) => [r.version, r.tested, r.at, 'loading']));
  assert.deepEqual([status(w, facts).kind, releaseAction(w.config, app, facts, w.all.at(-1)!)], ['unread', { action: null, why: 'unread' }]);

  assert.deepEqual(neededRows(w.config, app, facts), { waiting: 1, back: 2 });
  assert.equal(await reading.changes(rows(1)), true);
  assert.deepEqual([status(w, now()).kind, now().releases.checkout!.map((r) => r.unread ?? null).slice(0, 3)], ['ready', [null, 'loading', 'loading']]);
  w.github.seen = [];
  assert.equal(await reading.changes(rows(1)), false, 'nothing twice');
  assert.deepEqual(w.github.seen, []);
  await reading.changes(rows(Infinity));
  assert.deepEqual(now(), whole);
});

test('parts: every part is asked at the same commit, also when the branch moves in between', async () => {
  const w = busy(8);
  const [now, newer] = [w.all.at(-2)!, w.build('Newer')];
  let moves = 0;
  // Before each answer somebody deploys.
  w.github.instead = (what) => { if (/Versions|Results/.test(what)) { moves++; w.result(w.set(moves % 2 ? 'prod' : 'test', newer), moves % 2 ? 'prod' : 'test', 'FAILURE'); } return undefined; };
  const { first, now: read } = await open(large(w));
  assert.ok(moves > 3);
  // The first two were asked at once and can see two commits. Then the results are asked for again.
  const [seen, facts] = [first.apps.checkout!, read().apps.checkout!];
  assert.deepEqual(facts, seen);
  for (const env of ['test', 'prod']) assert.ok(seen[env]!.wanted === newer || seen[env]!.version !== newer, 'a version never stands beside the health of another one');
  assert.ok([now, newer].includes((seen.prod!.wanted ?? seen.prod!.version)!));
});

test('parts: a health or a time that later parts could change is loading, not unknown', async () => {
  // Three edits of the file that leave the version alone, and a result far behind the newest hundred commits.
  const w = busy(3);
  for (let i = 0; i < 3; i++) w.infra.commit({ files: { [file('prod', 'checkout')]: kustomization({ checkout: `sha-${w.all[1]}`, sidecar: `${i}` }) } });
  const same = await open(large(w));
  assert.deepEqual([same.first.apps.checkout!.prod, same.now().apps.checkout!.prod!.health], [{ version: w.all[1], health: 'unknown', at: null, unread: 'loading' }, 'healthy']);
  assert.ok(same.now().apps.checkout!.prod!.at);
  for (let i = 0; i < 110; i++) w.infra.commit();
  const far = await open(large(w));
  assert.deepEqual([far.first.apps.checkout!.test!.unread, far.now().apps.checkout!.test!.health, far.now().apps.checkout!.test!.unread], ['loading', 'healthy', undefined]);
});

test('parts: a result on a merged commit is shown only after the board looked what the file said there', async () => {
  const w = busy(3);
  const side = w.infra.commit({ branch: 'side', parents: [w.infra.branches.main!] });
  const bad = w.infra.commit({ files: { [file('prod', 'checkout')]: kustomization({ checkout: `sha-${w.all[1]}` }) }, message: 'Merge', parents: [w.infra.branches.main!, side] });
  w.result(bad, 'prod', 'FAILURE');
  w.github.instead = (what) => (what.endsWith('Files') ? new Response('', { status: 502 }) : undefined);
  const { first } = await open(w);
  assert.deepEqual([first.apps.checkout!.prod!.health, first.apps.checkout!.prod!.unread], ['unknown', 'loading']);
});

test('parts: a commit of the same second can still have another result, so the page of the results has to go below it', async () => {
  const w = busy(3);
  const at = '2026-12-22T00:00:00Z';
  const next = w.build();
  w.result(w.set('test', next, { at }), 'test', 'SUCCESS');
  for (let i = 0; i < 99; i++) w.infra.commit({ at });
  const { first, now } = await open(w);
  assert.deepEqual([first.apps.checkout!.test!.unread, now().apps.checkout!.test!.health], ['loading', 'healthy']);
});

test('parts: the gate reads on until it can answer, when the result is older than the first part', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build(), w.build(), w.build()];
  w.set('prod', one);
  w.result(w.set('test', two), 'test', 'SUCCESS');
  for (let i = 0; i < 150; i++) w.infra.commit();
  w.result(w.set('test', three), 'test', 'FAILURE');
  w.set('test', two);
  const { first, now, reading, rows } = await open(w);
  assert.deepEqual([status(w, first).kind, first.apps.checkout!.test!.confirmedAt], ['unread', undefined]);
  await reading.changes(rows(9));
  assert.deepEqual([status(w, now()).kind, now().apps.checkout!.test!.health], ['ready', 'unknown']);
  assert.ok(now().apps.checkout!.test!.confirmedAt);
});

test('parts: when the older edits or the older results do not come, what is known stays and nothing is claimed about the rest', async () => {
  const w = busy();
  let asked = 0;
  w.github.instead = (what) => (what.endsWith('Versions') && ++asked > 1 ? new Response('', { status: 502 }) : undefined);
  const { first, now, reading, rows } = await open(large(w));
  await reading.changes(rows(9));
  const s = now();
  assert.deepEqual([s.unread, s.apps], [{ checkout: 'failed' }, first.apps]);
  assert.deepEqual(status(w, s), { kind: 'unread', guess: 'ready', unread: 'failed' });
  for (const version of w.all) assert.deepEqual(releaseAction(w.config, w.config.apps[0]!, s, version), { action: null, why: 'unread' });
  assert.ok(s.gaps.some((g) => g.what === 'history' && g.unread && /^Older versions are missing: GitHub did not answer/.test(g.text)));
});

test('parts: one repository of code that fails leaves the others, and the next read tries again', async () => {
  const w = busy(4);
  const other = w.github.repo('harbor-shop/other');
  const [a, b] = [other.commit({ files: { a: '1' } }), other.commit({ files: { a: '2' } })];
  for (const [env, v] of [['prod', a], ['test', b]] as const) w.infra.status(w.infra.commit({ files: { [file(env, 'catalog')]: kustomization({ catalog: `sha-${v}` }) } }), `argocd/${env}/catalog`, 'SUCCESS');
  const both = { github: w.github, config: board([service('checkout'), service('catalog', { repo: 'harbor-shop/other', paths: ['a'], migrations: ['a'] })]) };
  const cache: Cache = new Map();
  w.github.instead = (what, body) => (what.endsWith('Paths') && body.variables.name === 'other' ? new Response('', { status: 502 }) : undefined);
  const one = await open(both, cache);
  const told: (string | undefined)[][] = [];
  await one.reading.changes(one.rows(3), () => told.push([0, 1].map((n) => status(both, one.now(), n).unread)));
  assert.deepEqual([told.length, status(both, one.now(), 0).kind, status(both, one.now(), 1)], [2, 'ready', { kind: 'unread', guess: 'ready', to: b, waiting: 1, direct: false, unread: 'failed' }]);
  assert.match(one.now().gaps.filter((g) => g.app === 'catalog').map((g) => g.text).join(), /GitHub did not answer/);
  w.github.instead = () => undefined;
  const two = await open(both, cache);
  await two.reading.changes(two.rows(3));
  assert.deepEqual([0, 1].map((n) => status(both, two.now(), n).kind), ['ready', 'ready']);
});

test('parts: an app that only shows production is not up to date before its older versions are read', async () => {
  const w = checkoutOnly({ gate: 'none', versions: { prod: versions('checkout').prod! } });
  const all = [w.build(), w.build(), w.build(), w.build(), w.build()];
  for (const v of [all[4]!, all[0]!, all[1]!, all[2]!, all[3]!]) w.result(w.set('prod', v), 'prod', 'SUCCESS'); // the newest one was there first
  const { first, now } = await open(w);
  assert.deepEqual([status(w, first).kind, now().releases.checkout![0]!.version], ['unread', all[4]]);
});

test('parts: opening app by app costs what it needs, and one that is opened again nothing', async () => {
  const w = busy();
  const config = board([service('checkout'), service('catalog', { versions: versions('checkout') })]);
  const { reading, rows } = await open({ github: w.github, config });
  await reading.changes(rows(2));
  kinds(w.github);
  await reading.changes(rows(30, 'checkout'));
  assert.deepEqual(kinds(w.github), {}, 'without a merge the newest release told for all');
});

test('parts: a page that lies between two reads is read once, and the older ones go on where they were', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: undefined });
  w.shop.page = 4;
  const all = Array.from({ length: 20 }, () => w.build());
  for (const n of [3, 15, 19]) w.set('test', all[n]!);
  const cache: Cache = new Map();
  const { reading, rows } = await open(w, cache);
  await reading.changes(rows(1));
  assert.equal(kinds(w.github).History, 1, 'down to 16, which is built on 15');
  const more = Array.from({ length: 6 }, () => w.build());
  w.set('test', more[5]!);
  const next = await open(w, cache);
  await next.reading.changes(rows(1));
  assert.equal(kinds(w.github).History, 2, 'the new ones, until it meets the old ones');
  await next.reading.changes(rows(9));
  assert.deepEqual(kinds(w.github), { History: 3 }, 'and the oldest from there');
  assert.deepEqual(next.now().releases.checkout!.map((r) => r.changes?.length), [6, 4, 12, undefined]);
});

test('parts: results that GitHub did not give are not missing ones, and a failure is not offered as "nobody knows"', async () => {
  const w = checkoutOnly();
  const [one, two, three] = [w.build('One'), w.build('Two'), w.build('Three')];
  w.result(w.set('prod', one), 'prod', 'SUCCESS');
  w.result(w.set('prod', two), 'prod', 'FAILURE');
  for (const env of ['prod', 'test']) w.result(w.set(env, three), env, 'SUCCESS');
  w.github.instead = (what) => (what.endsWith('Results') ? new Response('', { status: 502 }) : undefined);
  const { now } = await open(w);
  const s = now();
  assert.deepEqual([s.apps.checkout!.test!.unread, s.apps.checkout!.prod!.unread, status(w, s).kind], ['failed', 'failed', 'unread']);
  assert.deepEqual(s.deployments.map((d) => [d.status, d.unread]), Array(3).fill(['unknown', 'failed']), 'so the page can say why');
});

test('parts: an old deployment behind the results that are read has one that was not read, and not none', async () => {
  const w = checkoutOnly();
  const [one, two] = [w.build('One'), w.build('Two')];
  w.result(w.set('prod', one), 'prod', 'SUCCESS');
  for (let i = 0; i < 110; i++) w.infra.commit();
  for (const env of ['prod', 'test']) w.result(w.set(env, two), env, 'SUCCESS');
  assert.deepEqual((await open(w)).now().deployments.map((d) => [d.status, d.unread]), [['done', undefined], ['unknown', 'failed']]);
});

test('parts: a result whose file GitHub did not give is not "no result", and nothing goes out on it', async () => {
  const w = checkoutOnly();
  const [one, two] = [w.build('One'), w.build('Two')];
  w.result(w.set('prod', one), 'prod', 'SUCCESS');
  w.result(w.set('test', two), 'test', 'SUCCESS');
  const now = w.set('prod', two); // and reported on a merge built on it
  const main = w.infra.branches.main!;
  w.result(w.infra.commit({ parents: [main, w.infra.commit({ branch: 'side', parents: [main] })] }), 'prod', 'FAILURE');
  w.github.instead = (what) => (what.endsWith('Files') ? new Response('', { status: 502 }) : undefined);
  const s = (await open(w)).now();
  assert.ok(now);
  assert.equal(s.apps.checkout!.prod!.unread, 'failed');
  assert.deepEqual([s.deployments[0]!.status, s.deployments[0]!.unread], ['unknown', 'failed']);
  assert.equal(status(w, s).unread, 'failed');
});

test('parts: a folder that no commit touches stays "not checked" when a part of the paths did not come', async () => {
  const w = checkoutOnly({ paths: undefined, migrations: ['services/chekout/db'] }); // a typing mistake
  for (let i = 0; i < 3; i++) {
    const main = w.shop.branches.main!;
    const side = w.shop.commit({ branch: 's', parents: [main], files: { 'services/checkout/db/x.sql': `${i}` } });
    w.set('test', w.shop.commit({ message: `Merge ${i}`, parents: [main, side], files: { 'services/checkout/db/x.sql': `${i}` } }));
  }
  let asked = 0;
  w.github.instead = async (what, body) => {
    if (!what.endsWith('Paths') || asked++) return undefined;
    const answer = await (await w.github.fetch('https://api.github.com/graphql', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify(body) })).json();
    answer.data.repository.x1 = null;
    return Response.json({ ...answer, errors: [{ type: 'SERVICE_UNAVAILABLE', path: ['repository', 'x1'] }] });
  };
  const { reading, now, rows } = await open(w);
  await reading.changes(rows(99));
  assert.deepEqual([now().releases.checkout![0]!.migration, now().releases.checkout![1]!.unread], [null, 'failed']);
});

const HISTORIES = 600;
test(`parts: opened in any order and piece by piece, it is the board of before, over ${HISTORIES} random histories`, async () => {
  const calm = (s: Snapshot) => ({ ...s, gaps: s.gaps.map((g) => ({ ...g, text: g.text.replace(/ for ([^:]+):/, (_, names: string) => ` for ${names.split(', ').sort().join(', ')}:`) })).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) });
  let claimed = 0;
  for (let seed = 0; seed < HISTORIES; seed++) {
    const w = world(seed, false);
    const before = calm(can(await readAsBefore({ config: w.config, github: createGitHub({ token: 't', fetch: w.github.fetch }), now: NOW, dryRun: false, cache: new Map() })));
    const { first: early, now: read, reading, rows } = await open(w);
    const [first, now] = [asBefore(early), () => asBefore(read())];
    /** What a part says without "loading" is what the whole board says. */
    const agrees = (s: Snapshot, part: string) => {
      for (const app of w.config.apps) {
        for (const [env, place] of Object.entries(s.apps[app.id]!)) if (!place.unread) { claimed++; assert.deepEqual(place, before.apps[app.id]![env], `seed ${seed}, ${part}, ${app.id} ${env}`); }
        if (s.unread?.[app.id]) { const st = appStatus(w.config, app, s); if (st.kind !== 'unread') assert.equal(st.kind, appStatus(w.config, app, before).kind, `seed ${seed}, ${part}, ${app.id}`); continue; }
        // A path that no commit touches counts as a typing mistake, until an older release shows one that does. So a part may
        // know less than the whole board, and never something else.
        const careful = s.gaps.some((g) => g.app === app.id && g.text.includes('no commit touches'));
        for (const [i, r] of s.releases[app.id]!.entries()) if (!r.unread) {
          const whole = before.releases[app.id]![i]!;
          if (careful && r.changes === null) { assert.ok(r.version === whole.version && [null, whole.migration].includes(r.migration), `seed ${seed}`); continue; }
          const known = <T extends { migration: boolean | null }>(mine: T, his: T) => (careful && mine.migration === null ? { ...mine, migration: his.migration } : mine);
          assert.deepEqual(known({ ...r, changes: r.changes?.map((c, n) => known(c, whole.changes![n]!)) ?? null }, whole), whole, `seed ${seed}, ${part}, ${app.id} ${r.label}`);
        }
        for (const { version } of before.releases[app.id]!) { const { action, why } = releaseAction(w.config, app, s, version); if (why !== 'unread') assert.equal(action, releaseAction(w.config, app, before, version).action, `seed ${seed}, ${part}`); }
      }
    };
    agrees(first, 'first');
    agrees(now(), 'facts');
    for (const [n, app] of [[1, 'catalog'], [2 + (seed % 3), 'checkout'], [99, 'checkout'], [99, 'catalog']] as const) { await reading.changes(rows(n, app)); agrees(now(), `${app} ${n}`); }
    assert.deepEqual(calm(now()), before, `seed ${seed}`);
  }
  assert.ok(claimed > HISTORIES, 'the first part says something');
});
