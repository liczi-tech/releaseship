// The numbers of versions: the Git tags that the release workflow of an app makes, such as checkout-v1.5.0.
// A version has none only when every tag that could be on its commit was read. Until then nobody knows.
import { Refused, type App, type BoardConfig, type Problem, type Version } from '../contract.ts';
import { hasRelease, sameCode } from '../model.ts';
import type { GitHub } from './client.ts';
import { chunks, orRefused, spoils } from './read.ts';

const AT_ONCE = 10; // lists of tags in one request
const PAGES = 10; // of 100 tags
const NUMBER = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/;

/** The tags with one prefix in one repository, newest commit first. */
interface Tags {
  app: App; prefix: string;
  /** By commit. */
  numbers: Map<string, string[]>;
  /** No tag that is missing is on a commit after this time. NaN: nobody can tell. */
  until: number;
  /** Where it goes on. undefined: nothing was read yet. null: that is all. */
  next: string | null | undefined;
  pages: number; problem?: Problem;
}
interface Target { oid: string; committedDate?: string; tagger?: { date: string } | null; target?: { oid: string; committedDate?: string } }

export function createNumbers(config: BoardConfig, query: (text: string) => ReturnType<GitHub['graphql']>) {
  const all: Tags[] = [];
  for (const app of config.apps) if (hasRelease(config, app) && !all.some((t) => sameCode(config, t.app, app))) all.push({ app, prefix: app.tagPrefix ?? 'v', numbers: new Map(), until: NaN, next: undefined, pages: 0 });
  const tagsOf = (app: App) => all.find((t) => sameCode(config, t.app, app));

  /** One more page of each. */
  const read = (some: Tags[]) => Promise.all(chunks(some, AT_ONCE).map(async (group) => {
    const answer = await orRefused(query(`query Numbers {\n${group.map(({ app, prefix, next }, i) => {
      const [owner, name] = app.repo.split('/');
      // `query` finds the prefix anywhere in a name, and `refPrefix` has to end with a slash.
      return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { refs(refPrefix: "refs/tags/", query: ${JSON.stringify(prefix)}, first: 100, ${next ? `after: ${JSON.stringify(next)}, ` : ''}orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
        pageInfo { hasNextPage endCursor } nodes { name target { oid ... on Commit { committedDate } ... on Tag { tagger { date } target { oid ... on Commit { committedDate } } } } } } }`;
    }).join('\n')} }`));
    for (const [i, tags] of group.entries()) {
      if (answer instanceof Refused) { tags.problem = answer.problem; continue; }
      const refs = answer.data[`r${i}`]?.refs;
      if (!refs || spoils(answer.errors, `r${i}`)) {
        tags.problem = answer.data[`r${i}`] === null && !spoils(answer.errors, `r${i}`) ? { code: 'github-refused', text: `GitHub does not show ${tags.app.repo} to your account, or it does not exist.`, guide: 'access' } : { code: 'github-down', text: `GitHub did not give the tags of ${tags.app.repo}.` };
        continue;
      }
      for (const { name, target } of refs.nodes as { name: string; target: Target }[]) {
        const commit = target.target ?? target;
        // GitHub may sort a tag with a message by its own date. The later of the two is never too early.
        tags.until = Math.max(Date.parse(commit.committedDate ?? ''), target.tagger ? Date.parse(target.tagger.date) : -Infinity);
        const number = name.startsWith(tags.prefix) ? name.slice(tags.prefix.length) : '';
        if (NUMBER.test(number)) tags.numbers.set(commit.oid, [...tags.numbers.get(commit.oid) ?? [], number].sort((a, b) => b.localeCompare(a, 'en', { numeric: true })));
      }
      tags.pages++;
      tags.next = refs.pageInfo.hasNextPage ? refs.pageInfo.endCursor : null;
    }
  }));
  const first = read(all);
  first.catch(() => {}); // whoever waits for `reach` hears of it

  /** Whether every tag was read that can be on a commit of this time. */
  const covers = ({ next, until }: Tags, at: string | undefined) => next === null || (next !== undefined && until < Date.parse(at ?? ''));
  return {
    /** Reads on until the commits of these versions are covered. `dates`: when they were made. */
    async reach(dates: (app: App) => string[]) {
      await first;
      for (let open = all; open.length > 0;) {
        open = open.filter((t) => !t.problem && t.pages < PAGES && config.apps.some((app) => tagsOf(app) === t && dates(app).some((at) => !covers(t, at))));
        await read(open);
      }
    },
    /** Highest first. null: not known. undefined: this app has no release. */
    of(app: App, version: Version, at: string | undefined): string[] | null | undefined {
      const tags = tagsOf(app);
      if (!tags || !/^[0-9a-f]{40}$/.test(version)) return tags && null;
      return tags.numbers.get(version) ?? (covers(tags, at) ? [] : null);
    },
    /** Why some are not known, once `reach` is done. */
    why(app: App): Problem {
      const { problem, pages } = tagsOf(app)!;
      return problem ?? { code: 'unread', text: pages < PAGES ? 'the commit was not found.' : `only the last ${PAGES * 100} tags of ${app.repo} were read.` };
    },
  };
}
