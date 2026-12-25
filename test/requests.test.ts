// What a read costs, for 30 apps that each had 30 versions, all in one repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGitHub } from '../src/github/client.ts';
import { openBoard, readBoard } from '../src/github/read.ts';
import { neededRows } from '../src/model.ts';
import type { Snapshot } from '../src/contract.ts';
import { FakeGitHub } from './fake-github.ts';
import { board, file, INFRA, kustomization, service, SHOP } from './fixtures/harbor-shop.ts';
import { readBoard as readAsBefore } from './old-read.ts';

const NOW = Date.parse('2026-12-23T10:00:00Z');

/** Everything goes out in 30 rounds, one commit per app in each. The code is older than what the board shows. */
function thirtyApps(merges: boolean) {
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  const apps = Array.from({ length: 30 }, (_, i) => service(`app${i}`, { paths: [`services/app${i}`], migrations: [`services/app${i}/db`] }));
  for (let i = 0; i < 150; i++) shop.commit({ files: { [`services/app${i % 30}/db/1.sql`]: `${i}` } });
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' } });
  for (let round = 0; round < 30; round++) {
    const tags = apps.map(({ id }, i) => {
      if (merges && i === 0) {
        const main = shop.branches.main!;
        shop.commit({ branch: 'topic', parents: [main], message: 'On a branch', files: { [`services/app${round}/b.ts`]: `${round}` } });
        shop.commit({ message: 'Meanwhile', files: { [`services/${id}/c.ts`]: `${round}` } });
        shop.commit({ message: 'Merge', parents: [shop.branches.main!, shop.branches.topic!], files: { [`services/app${round}/b.ts`]: `${round}` } });
      }
      return [id, `sha-${shop.commit({ message: `${id}, round ${round}`, files: { [`services/${id}/a.ts`]: `${round}` } })}`] as const;
    });
    infra.commit({ files: Object.fromEntries(tags.flatMap(([id, tag]) => ['test', 'prod'].map((env) => [file(env, id), kustomization({ [id]: tag })]))) });
  }
  return { github, config: board(apps) };
}

/** How many requests of each kind. */
function count(github: FakeGitHub) {
  const kinds: Record<string, number> = {};
  for (const what of github.seen.splice(0)) { const kind = what.startsWith('POST /graphql') ? what.split(' ')[2]! : 'REST'; kinds[kind] = (kinds[kind] ?? 0) + 1; }
  return kinds;
}
const sum = (kinds: Record<string, number>) => Object.values(kinds).reduce((a, b) => a + b, 0);

for (const [merges, most] of [[false, 40], [true, 250]] as const) {
  test(`requests: the first read ${merges ? 'with' : 'without'} merge commits`, async (t) => {
    const { github, config } = thirtyApps(merges);
    const read = async (reader: typeof readBoard, cache = new Map()) => reader({ config, github: createGitHub({ token: 't', fetch: github.fetch }), now: NOW, dryRun: false, cache });
    const before = await read(readAsBefore);
    const old = count(github);
    assert.deepEqual([sum(old), old.REST], [1076, 870], 'the numbers of the plan');
    const cache = new Map();
    const start = performance.now();
    const now = await read(readBoard, cache);
    const took = performance.now() - start;
    const first = count(github);
    assert.deepEqual(await read(readBoard, cache), now);
    const next = count(github);
    t.diagnostic(`before ${sum(old)} ${JSON.stringify(old)}, now ${sum(first)} ${JSON.stringify(first)} in ${Math.round(took)} ms, the next one ${sum(next)} ${JSON.stringify(next)}`);
    // The reader of before knew no way to the setup guide.
    assert.deepEqual({ ...now, gaps: now.gaps.map(({ guide: _, ...g }) => g) }, before);
    assert.ok(now.releases.app0!.length === 30 && now.releases.app0!.slice(0, -1).every((r) => r.changes!.length > 0));
    assert.equal(first.REST, undefined);
    assert.ok(sum(first) <= most, `${sum(first)}`);
    assert.equal(sum(next), 8);
  });
}

/** As large as the board that was measured on the real GitHub: 13 apps in three repositories, 279 releases, and merges. */
function thirteenApps() {
  const github = new FakeGitHub();
  const infra = github.repo(INFRA);
  const repos = [SHOP, 'harbor-shop/stock', 'harbor-shop/mail'].map((name) => github.repo(name));
  const apps = Array.from({ length: 13 }, (_, i) => {
    const repo = i < 9 ? 0 : i < 11 ? 1 : 2;
    return { repo, app: service(`app${i}`, { repo: [SHOP, 'harbor-shop/stock', 'harbor-shop/mail'][repo]!, paths: [`services/app${i}`], migrations: [`services/app${i}/db`] }) };
  });
  for (const [r, repo] of repos.entries()) repo.commit({ files: Object.fromEntries(apps.filter((a) => a.repo === r).flatMap(({ app: { id } }) => [[`services/${id}/db/1.sql`, '1'], [`services/${id}/a.ts`, '0']])) });
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' } });
  const words = 'What changed and why, as people write it in the body of a commit. '.repeat(4);
  for (let round = 0; round < 22; round++) for (const [i, { repo: r, app: { id } }] of apps.entries()) {
    if (round === 0 && i >= 6) continue; // 6 apps with 22 releases, 7 with 21
    const repo = repos[r]!;
    const main = repo.branches.main!;
    for (let n = 0; n < 3; n++) repo.commit({ message: `Work on the shop\n\n${words}`, files: { [`libs/${n}.ts`]: `${round}` } });
    const side = repo.commit({ branch: 'topic', parents: [main], message: `${id}, round ${round}\n\n${words}`, files: { [`services/${id}/a.ts`]: `${round}` } });
    const oid = repo.commit({ message: `Merge ${id}\n\n${words}`, parents: [repo.branches.main!, side], files: { [`services/${id}/a.ts`]: `${round}` } });
    for (const env of round === 21 && i % 3 === 0 ? ['test'] : ['test', 'prod']) infra.status(infra.commit({ files: { [file(env, id)]: kustomization({ [id]: `sha-${oid}` }) } }), `argocd/${env}/${id}`, 'SUCCESS');
  }
  return { github, config: board(apps.map((a) => a.app)) };
}
/** What the reader before task 13 needed for this board: until the first table, which was also the end, and for the next read. */
const BEFORE_13 = { requests: 75, kb: 1337, next: 5 };

test('requests: what runs now comes first, then what waits, and older releases only when somebody opens them', async (t) => {
  const { github, config } = thirteenApps();
  let bytes = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => { const answer = await github.fetch(input, init); bytes += (await answer.clone().arrayBuffer()).byteLength; return answer; };
  const cache = new Map();
  const options = { config, github: createGitHub({ token: 't', fetch }), now: NOW, dryRun: false, cache };
  let [requests, kb] = [0, 0];
  const told: string[] = [];
  const mark = (what: string) => { const kinds = count(github); requests += sum(kinds); kb = Math.round(bytes / 1024); told.push(`${what}: ${requests} requests, ${kb} KB ${JSON.stringify(kinds)}`); return [requests, kb] as const; };
  let first: readonly [number, number] | undefined;
  const reading = await openBoard({ ...options, early: () => { first = mark('first table'); } });
  const rows = (what: 'waiting' | 'back') => { const s: Snapshot = reading.snapshot(); return new Map(config.apps.map((a) => [a.id, neededRows(config, a, s)[what]])); };
  await reading.changes(rows('waiting'));
  const ready = mark('a release can be picked');
  await reading.changes(rows('back'));
  mark('and a rollback');
  // Somebody goes through all apps, and through all releases of each. That costs the most.
  for (const { id } of config.apps) {
    for (const rows of [10, 20, 30]) await reading.changes(new Map([[id, rows]]));
    if (id === 'app0') mark('one app opened');
  }
  const all = mark('everything opened');
  assert.equal(Object.values(reading.snapshot().releases).flat().length, 279);

  const next = await openBoard(options);
  await next.changes(new Map(config.apps.map((a) => [a.id, Infinity])));
  const minute = count(github);
  t.diagnostic(`before task 13: ${BEFORE_13.requests} requests, ${BEFORE_13.kb} KB, the next read ${BEFORE_13.next}`);
  for (const line of [...told, `the next read: ${sum(minute)} ${JSON.stringify(minute)}`]) t.diagnostic(line);
  assert.ok(first![0] <= 3 && first![1] < BEFORE_13.kb / 5, 'little before the first table');
  assert.ok(ready[0] < BEFORE_13.requests && ready[1] < BEFORE_13.kb, 'and before a release');
  assert.ok(all[0] <= BEFORE_13.requests, 'never more than before');
  assert.ok(sum(minute) <= 10, `${sum(minute)}`);
});
