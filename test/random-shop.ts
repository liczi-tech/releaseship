// Random histories of code and versions, the same for the same seed.
import { FakeGitHub } from './fake-github.ts';
import { board, file, INFRA, kustomization, service, SHOP } from './fixtures/harbor-shop.ts';

const HOUR = 3_600_000;

/** mulberry32: the same numbers for the same seed. */
export function dice(seed: number) {
  return (sides: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % sides;
  };
}

/** Two apps in one repository with a history of its own kind. With `backward` a commit can be older than its parent, as when a clock was wrong. With `envs` the versions go to any of these, and no two commits have the same time: then their order would be the one in which they came. */
export function world(seed: number, backward: boolean, envs?: string[]) {
  const roll = dice(seed);
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  const [size, merges, roots, spread] = [5 + roll(56), roll(4), roll(3) ? 0 : 20, 1 + roll(12)];
  shop.page = [2, 4, 7, 15, 100][roll(5)]!;
  const commits: string[] = [];
  let time = Date.parse('2026-11-01T00:00:00Z');
  for (let i = 0; i < size; i++) {
    time += (backward ? roll(9) - 3 : envs ? 1 + roll(3) : Math.max(0, roll(4) - 1)) * HOUR;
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
      infra.commit({ files: { [file(envs ? envs[roll(envs.length)]! : roll(4) ? 'test' : 'prod', id)]: kustomization({ [id]: version }) } });
      at = roll(4) ? Math.min(size - 1, at + roll(1 + Math.ceil(size / 4))) : roll(size);
    }
  }
  return { github, infra, shop, config: board(apps) };
}
