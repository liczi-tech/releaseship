// What became of the versions that runs are writing now: one request, however many apps. A whole read costs several, so it
// comes only every minute and when something ended.
import type { App, BoardConfig, Deployment, VersionFile } from '../contract.ts';
import type { GitHub } from './client.ts';
import { descendants, outcomeOf, resultsOf, versionChanges, type BranchCommit } from './read.ts';

/** What Git asked for since when, and what Argo CD reported about it. Newest first, as in the snapshot. Of `url` counts only whether there is one: then the commit is known. */
export type Fact = Pick<Deployment, 'app' | 'to' | 'at' | 'status' | 'url' | 'reportedAt'>;

// shortcut: a result on a commit that is older than these is found by the read of every minute. Raise it when a repository gets more commits during a release.
const COMMITS = 50;
const EDITS = 5;

export async function readFacts(github: GitHub, config: BoardConfig, apps: App[]): Promise<Fact[]> {
  const env = config.environments.at(-1)!.id;
  const files = apps.flatMap((app) => { const source = app.versions[env]; return source ? [{ app: app.id, source, context: `argocd/${env}/${app.id}` }] : []; });
  const places = [...Map.groupBy(files, ({ source: { repo, branch = 'main' } }) => JSON.stringify([repo, branch])).entries()].map(([key, mine]) => ({ where: JSON.parse(key) as [string, string], mine }));
  if (places.length === 0) return [];
  const history = ({ file }: VersionFile, i: number) => `f${i}: history(first: ${EDITS}, path: ${JSON.stringify(file)}) { pageInfo { hasNextPage endCursor } nodes { oid committedDate file(path: ${JSON.stringify(file)}) { object { ... on Blob { text isTruncated } } } } }`;
  const { data, errors } = await github.graphql(`query Progress(${places.map((_, i) => `$owner${i}: String!, $name${i}: String!, $ref${i}: String!`).join(', ')}) {
    ${places.map(({ mine }, i) => `r${i}: repository(owner: $owner${i}, name: $name${i}) { ref(qualifiedName: $ref${i}) { target { ... on Commit {
      history(first: ${COMMITS}) { nodes { oid committedDate parents(first: 10) { nodes { oid } } status { contexts { context state createdAt } } } }
      ${mine.map(({ source }, n) => history(source, n)).join('\n')} } } } }`).join('\n')} }`,
  Object.fromEntries(places.flatMap(({ where: [repo, branch] }, i) => { const [owner, name] = repo.split('/'); return [[`owner${i}`, owner], [`name${i}`, name], [`ref${i}`, `refs/heads/${branch}`]]; })));
  if (errors.some((e) => e.type !== 'NOT_FOUND')) return []; // with a part of an answer, an older version could look like the one of now
  return places.flatMap(({ mine }, i) => {
    const tip = data[`r${i}`]?.ref?.target;
    if (!tip?.history) return [];
    const commits: BranchCommit[] = tip.history.nodes;
    const after = descendants(commits);
    /** Where branches were merged, only the file at the commit with a result says whose it is. The read of every minute looks there. */
    const merged = commits.some((c) => c.parents.nodes.length > 1);
    return mine.flatMap(({ app, source, context }, n): Fact[] => {
      const { nodes, pageInfo } = tip[`f${n}`];
      const changes = versionChanges({ nodes, next: pageInfo.hasNextPage ? pageInfo.endCursor : null }, source.image);
      const results = resultsOf(changes, context, commits, after);
      return changes.flatMap(({ version, oid, at, edge }, nth) => {
        const found = results.get(oid);
        const result = found && (!merged || found.on === oid) ? found : undefined;
        return version === null ? [] : [{ app, to: version, at, status: outcomeOf(result?.state, nth === 0), url: edge ? null : oid, ...(result ? { reportedAt: result.at } : {}) }];
      });
    });
  });
}
