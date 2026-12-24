// Finds the boards a person can open: where the App is installed, in which repositories, and what the board file there says.
import { Refused, type Account, type FoundRepo, type Problem } from '../contract.ts';
import type { GitHub } from '../github/client.ts';
import { atMost, chunks } from '../github/read.ts';
import { isRepo } from '../model.ts';
import { configOf, FILE, oneLine } from './board-file.ts';

/** Repositories in one search. */
export const MOST_REPOS = 1_000;
const down = (what: string): Problem => ({ code: 'github-down', text: `${what} Try again in a minute.` });

/** All pages of a list, at most `most` entries. What was read stays in `into` when a page fails. Whether that is everything. */
async function readAll(github: GitHub, path: string[], name: string, into: any[], most = Infinity): Promise<boolean> {
  for (let page = 1; into.length < most; page++) {
    const { total_count: total, [name]: some } = await github.rest('GET', path, { per_page: '100', page: String(page) });
    into.push(...some.slice(0, most - into.length));
    if (into.length >= total) return true;
    if (some.length === 0) return false;
  }
  return false;
}

/** `problem`: a request failed, so something is missing that another try may find. Rejects when nothing can be said at all. */
export async function findBoards(github: GitHub): Promise<{ accounts: Account[]; problem: Problem | null }> {
  let problem: Problem | null = null;
  const failed = (e: unknown) => {
    if (!(e instanceof Refused) || e.problem.code === 'signed-out') throw e;
    if (e.problem.code !== 'github-refused') problem ??= e.problem; // a clear no is an answer
  };
  const installations: any[] = [];
  if (!await readAll(github, ['user', 'installations'], 'installations', installations)) throw new Refused(down('GitHub did not name all accounts.'));

  const accounts: Account[] = [];
  const files: { id: string; found: FoundRepo }[] = [];
  for (const { id, account, suspended_at: paused } of installations) {
    const here: Account = { name: oneLine(account?.login ?? account?.slug ?? 'An account without a name'), state: paused ? 'paused' : 'part', repos: [] };
    accounts.push(here);
    if (paused) continue;
    const listed: any[] = [];
    const whole = await readAll(github, ['user', 'installations', String(id), 'repositories'], 'repositories', listed, MOST_REPOS - files.length).catch((e) => { failed(e); return false; });
    const repos = new Map<string, string>(listed.filter((r) => isRepo(r.full_name) && r.full_name === oneLine(r.full_name)).map((r) => [r.full_name, r.node_id])); // one can be on two pages
    if (whole && repos.size === listed.length) here.state = 'whole';
    for (const [repo, node] of repos) {
      const found: FoundRepo = { repo, file: 'unknown' };
      here.repos.push(found);
      files.push({ id: node, found });
    }
    here.repos.sort((a, b) => a.repo.localeCompare(b.repo));
  }

  const inTurn = atMost(2);
  await Promise.all(chunks(files, 50).map((some) => inTurn(async () => {
    const { data, errors } = await github.graphql(`query BoardFiles($ids: [ID!]!) { nodes(ids: $ids) { ... on Repository { object(expression: "HEAD:${FILE}") { ... on Blob { text isTruncated } } } } }`, { ids: some.map((f) => f.id) });
    // An error names the repository that it spoils. One that names none spoils all of them.
    if (!Array.isArray(data.nodes) || errors.some(({ path }) => typeof path?.[1] !== 'number')) throw new Refused(down('GitHub did not answer for all repositories.'));
    for (const [i, { found }] of some.entries()) {
      const file = data.nodes[i]?.object;
      if (file === undefined || errors.some(({ path }) => path![1] === i)) continue; // stays unknown
      const config = file && configOf(file, found.repo);
      found.file = !config ? 'none' : Array.isArray(config) ? 'mistakes' : 'board';
      if (config && !Array.isArray(config)) found.title = oneLine(config.title);
    }
  }).catch(failed)));
  return { accounts: accounts.sort((a, b) => a.name.localeCompare(b.name)), problem };
}
