// The board says the same whether a release is told from the history that was read or compared by GitHub. Random
// histories with merges, branches that are never merged, several roots and equal times, and short answers, so that the
// end of what was read is everywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Snapshot } from '../src/contract.ts';
import { createGitHub } from '../src/github/client.ts';
import { readBoard } from '../src/github/read.ts';
import type { FakeGitHub } from './fake-github.ts';
import { readBoard as readAsBefore } from './old-read.ts';
import { world } from './random-shop.ts';

const HISTORIES = 600;

type World = ReturnType<typeof world>;

async function read(reader: typeof readBoard, { github, config }: World): Promise<Snapshot> {
  const s = await reader({ config, github: createGitHub({ token: 't', fetch: github.fetch }), now: 0, dryRun: false, cache: new Map() });
  // Before, reasons and versions stood in a gap in the order in which GitHub answered. Now it is the one of the releases.
  const calm = (text: string) => text.replace(/ for ([^:]+):/, (_, names: string) => ` for ${names.split(', ').sort().join(', ')}:`);
  // The reader of before knew no way to the setup guide.
  return { ...s, gaps: s.gaps.map(({ guide: _, ...g }) => ({ ...g, text: calm(g.text) })).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) };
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
