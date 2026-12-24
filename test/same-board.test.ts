// The board says the same whether a release is told from the history that was read or compared by GitHub. Random
// histories with merges, branches that are never merged, several roots and equal times, and short answers, so that the
// end of what was read is everywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Snapshot } from '../src/contract.ts';
import { createGitHub } from '../src/github/client.ts';
import { readBoard } from '../src/github/read.ts';
import { FakeGitHub } from './fake-github.ts';
import { board, file, INFRA, kustomization, service, SHOP } from './fixtures/harbor-shop.ts';
import { readBoard as readAsBefore } from './old-read.ts';

const HISTORIES = 600;
const HOUR = 3_600_000;

/** mulberry32: the same numbers for the same seed. */
function dice(seed: number) {
  return (sides: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % sides;
  };
}

/** Two apps in one repository with a history of its own kind. With `backward` a commit can be older than its parent, as when a clock was wrong. */
function world(seed: number, backward: boolean) {
  const roll = dice(seed);
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  const [size, merges, roots, spread] = [5 + roll(56), roll(4), roll(3) ? 0 : 20, 1 + roll(12)];
  shop.page = [2, 4, 7, 15, 100][roll(5)]!;
  const commits: string[] = [];
  let time = Date.parse('2026-11-01T00:00:00Z');
  for (let i = 0; i < size; i++) {
    time += (backward ? roll(9) - 3 : Math.max(0, roll(4) - 1)) * HOUR;
    const near = () => commits[Math.max(0, i - 1 - roll(spread))]!;
    const parents = i === 0 || (roots && roll(roots) === 0) ? [] : [...new Set([roll(3) ? commits[i - 1]! : near(), ...(merges && roll(5) < merges ? [near()] : []), ...(merges && roll(12) === 0 ? [near()] : [])])];
    const path = ['services/checkout/a.ts', 'services/checkout/db/1.sql', 'services/catalog/a.ts', 'libs/a.ts', 'README.md'][roll(5)]!;
    commits.push(shop.commit({ message: `Commit ${i}${roll(8) ? '' : ` ${'long '.repeat(20)}`}\n\nMore`, parents, at: new Date(time).toISOString(), files: roll(9) ? { [path]: `${roll(3)}` } : {}, branch: roll(6) ? 'main' : 'side' }));
  }
  shop.branches.main = commits.at(-1 - roll(Math.min(3, size)))!;
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' } });
  const apps = [service('checkout'), service('catalog', roll(2) ? {} : { migrations: undefined })];
  for (const { id } of apps) {
    let at = roll(size);
    for (let n = 2 + roll(8); n > 0; n--) {
      const version = roll(40) ? `sha-${commits[at]}` : roll(2) ? '0.4.0' : `sha-${'1'.repeat(40)}`;
      infra.commit({ files: { [file(roll(4) ? 'test' : 'prod', id)]: kustomization({ [id]: version }) } });
      at = roll(4) ? Math.min(size - 1, at + roll(1 + Math.ceil(size / 4))) : roll(size);
    }
  }
  return { github, shop, config: board(apps) };
}
type World = ReturnType<typeof world>;

async function read(reader: typeof readBoard, { github, config }: World): Promise<Snapshot> {
  const s = await reader({ config, github: createGitHub({ token: 't', fetch: github.fetch }), now: 0, dryRun: false, cache: new Map() });
  // Before, reasons and versions stood in a gap in the order in which GitHub answered. Now it is the one of the releases.
  const calm = (text: string) => text.replace(/ for ([^:]+):/, (_, names: string) => ` for ${names.split(', ').sort().join(', ')}:`);
  return { ...s, gaps: s.gaps.map((g) => ({ ...g, text: calm(g.text) })).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) };
}
const asked = (github: FakeGitHub, what: RegExp) => github.seen.filter((x) => what.test(x)).length;

test(`the same board as before, over ${HISTORIES} random histories`, async (t) => {
  const sum = { releases: 0, 'with changes': 0, 'compared before': 0, 'compared now': 0, 'counted by GitHub': 0, 'paths before': 0, 'paths now': 0 };
  for (let seed = 0; seed < HISTORIES; seed++) {
    const w = world(seed, false);
    const before = await read(readAsBefore, w);
    sum['compared before'] += asked(w.github, /compare/);
    sum['paths before'] += asked(w.github, /Paths/);
    w.github.seen = [];
    assert.deepEqual(await read(readBoard, w), before, `seed ${seed}`);
    sum['compared now'] += asked(w.github, /compare/);
    sum['counted by GitHub'] += asked(w.github, /Sizes/);
    sum['paths now'] += asked(w.github, /Paths/);
    const releases = Object.values(before.releases).flat();
    sum.releases += releases.length;
    sum['with changes'] += releases.filter((r) => r.changes?.length).length;
  }
  t.diagnostic(JSON.stringify(sum));
  assert.ok(sum['compared now'] > 0 && sum['compared now'] < sum['compared before'] && sum['counted by GitHub'] > 0, 'both ways were used');
});

test(`with clocks that go backward no list is wrong that was right before, over ${HISTORIES} random histories`, async (t) => {
  const sum = { right: 0, unknown: 0, 'wrong, as before': 0 };
  for (let seed = 0; seed < HISTORIES; seed++) {
    const w = world(seed, true);
    const before = await read(readAsBefore, w);
    const now = await read(readBoard, w);
    w.shop.page = 100; // more than there are commits: everything is read, so this is the truth
    const truth = await read(readAsBefore, w);
    for (const app of ['checkout', 'catalog']) for (const [i, release] of now.releases[app]!.entries()) {
      const [real, old] = [truth.releases[app]![i]!, before.releases[app]![i]!];
      for (const what of ['changes', 'migration'] as const) {
        const [mine, right, earlier] = [release[what], real[what], old[what]].map((x) => JSON.stringify(x));
        if (mine === right) sum.right++;
        else if (mine === 'null') { assert.equal(earlier, 'null', `seed ${seed}: it was known before`); sum.unknown++; }
        else { assert.equal(mine, earlier, `seed ${seed}, ${app} ${release.label}, ${what}`); sum['wrong, as before']++; }
      }
    }
  }
  t.diagnostic(JSON.stringify(sum));
});
