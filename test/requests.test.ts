// What a read costs, for 30 apps that each had 30 versions, all in one repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGitHub } from '../src/github/client.ts';
import { readBoard } from '../src/github/read.ts';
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
    assert.deepEqual(now, before);
    assert.ok(now.releases.app0!.length === 30 && now.releases.app0!.slice(0, -1).every((r) => r.changes!.length > 0));
    assert.equal(first.REST, undefined);
    assert.ok(sum(first) <= most, `${sum(first)}`);
    assert.equal(sum(next), 8);
  });
}
