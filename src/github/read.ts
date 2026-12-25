// Turns GitHub's answers into what the board shows. What it cannot find out becomes a gap, never a good guess.
import { parse } from 'yaml';
import { Refused, type App, type BoardConfig, type Change, type Deployment, type EnvId, type Gap, type Guide, type Place, type Release, type Snapshot, type Unread, type VersionFile } from '../contract.ts';
import { deployMode, gateEnv, goalsOf, isObject, SHORT } from '../model.ts';
import type { GitHub, GraphqlError } from './client.ts';
import { createNumbers } from './numbers.ts';
import { between, MOST, type CodeCommit, type CodeNode, type Graph, type Oid, type Range } from './history.ts';

const COMMIT = /^(?:sha-)?([0-9a-f]{40})$/;
const PERSON = 'author { name user { login } }';
const NODE = `oid committedDate messageHeadline message ${PERSON} parents(first: 10) { totalCount nodes { oid } }`;
const FILES = 10; // in one request
const EDITS = 30; // commits read per file
const NEWEST = 3; // of them in the first part, which has to be quick
const FILES_QUICK = 30; // in one request of the first part
const FILES_OLDER = 20; // in one request for the older changes, so that both parts together are not more requests than one
const COMMITS = 100; // in one request, by name
const PATHS_OLDER = 20; // in one request for releases that somebody opened. What a release waits for keeps to FILES, which GitHub answers in time
const PAGES = 5; // of 100 commits, for the results of a branch
const CODE_PAGES = 10; // of 100 commits, for the history of the code

/** How a gap begins, by what is missing and never by the reason: the reason depends on who asks. The page uses the same words. */
const FIRST_WORDS: Record<Exclude<Gap['what'], 'access' | 'limit' | 'releasing'>, string> = {
  version: 'Version not readable', newest: 'New builds are not visible', history: 'Older versions are missing', result: 'No result',
  changes: 'Changes unknown', migrations: 'Migrations are not checked', blocks: 'Blocked versions are not known', runs: 'Runs are not visible', numbers: 'Numbers are not known',
};

type Answer = Awaited<ReturnType<GitHub['graphql']>>;
interface Author { name: string | null; user: { login: string } | null }
interface FileCommit { oid: Oid; committedDate: string; author: Author | null; messageBody?: string; file: { object: { text?: string | null; isTruncated?: boolean } | null } | null }
interface FileHistory { nodes: FileCommit[]; pageInfo: { hasNextPage: boolean; endCursor: string } }
/** One version file, the apps in it, and what was read of its history. */
interface VersionHistory { file: string; users: Spot[]; nodes: FileCommit[]; /** Where it goes on. */ next: string | null }
export interface BranchCommit { oid: Oid; committedDate: string; parents: { nodes: { oid: Oid }[] }; status: { contexts: { context: string; state: string; createdAt: string }[] } | null }
type Result = 'healthy' | 'failed' | 'syncing' | 'unknown';
/** A commit that gave an app another version in one environment. */
interface VersionChange { /** null: the file cannot be read there. */ version: string | null; from: string | null; oid: Oid; at: string; by: string | null; /** The oldest commit read, so it may have been so before. */ edge: boolean }
/** One app in one environment, and what is known about it. */
interface Spot { app: App; env: EnvId; source: VersionFile; /** A person can release to it. */ goal: boolean; /** Its result lets a version go on. */ gate: boolean; /** The image that Git asks for now. */ pin?: string; /** Newest first. */ changes: VersionChange[]; results: Map<Oid, { state: Result; at: string; /** The commit it was reported for. */ on: Oid }>; /** As in `Place`. */ confirmedAt?: string; unread?: Unread; /** GitHub did not give its changes, or not the older ones. */ cut?: true; /** The commits whose results were read. */ read?: Set<Oid>; /** So many they are, when nothing failed. */ limit?: number }
/** The commits that touch a path, back from one commit. */
interface Touches { oids: Set<Oid>; oldest: string; complete: boolean }
/** One app, and what is found out about its releases on the way. */
interface Draft { app: App; mine: Spot[]; /** Versions, newest first. */ order: string[]; /** What each adds to the next one. */ ranges: (Range | Refused | null)[]; /** By version and path. */ touches: Map<string, Touches | Refused>; /** Of so many of the newest releases it is known what they bring. */ read: number; /** Of the app as a whole. */ unread?: Unread; /** See `Snapshot`. */ unordered: string[] }
/** The history of a repository, as far as it was read in this tab. */
interface Walk {
  graph: Graph; /** In a page of the default branch. */ seen: Set<Oid>; /** Asked for, and on no page. */ tried: Set<Oid>;
  at: Position | null; /** Where the older pages go on, while newer ones are read. */ below: Position | null; /** One at a time. */ turn: Promise<unknown>;
}
interface Position { tip: Oid; cursor: string | null; /** The date of its last commit. */ oldest: string; pages: number }

const who = (author: Author | null) => author?.user?.login ?? author?.name ?? '';
const short = (version: string) => (COMMIT.test(version) ? version.slice(0, 7) : version);
/** The oldest change to this version. */
const began = (changes: VersionChange[], version: string) => changes.filter((c) => c.version === version).sort(newestFirst).at(-1);
const newestFirst = (a: { at: string }, b: { at: string }) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

/** Every value stays text: 1.10 is not 1.1, and 123456e7 is not a number. */
function readYaml(text: string | null | undefined): Record<string, unknown> {
  try {
    const content: unknown = parse(text ?? '', { schema: 'failsafe', logLevel: 'error' });
    return isObject(content) ? content : {};
  } catch { return {}; }
}

/** The version of an image in a Kustomization: the commit its tag names, else the tag. Null when the file does not say one clearly. The pin tells the same tag with another digest apart. */
function pinOf(text: string | null | undefined, image: string): { version: string | null; pin: string } {
  const { images } = readYaml(text);
  const mine = Array.isArray(images) ? images.filter((i) => isObject(i) && i.name === image) : [];
  const { newTag: tag, newName, digest } = mine.length === 1 ? mine[0] : {};
  return { version: typeof tag === 'string' && tag !== '' ? COMMIT.exec(tag)?.[1] ?? tag : null, pin: JSON.stringify([tag, newName, digest]) };
}
export const versionOf = (text: string | null | undefined, image: string) => pinOf(text, image).version;

/** Whether an entry in the list of blocked versions means this one. Both can be a commit cut to 7 characters or more. */
function sameVersion(entry: string, version: string): boolean {
  const [a, b] = [entry, version].map((v) => v.replace(/^sha-/, '')) as [string, string];
  return entry === version || ([a, b].every((v) => /^[0-9a-f]{7,40}$/.test(v)) && (a.startsWith(b) || b.startsWith(a)));
}

const isOutage = (e: unknown) => e instanceof Refused && (e.problem.code === 'github-down' || e.problem.code === 'github-limit');
const textAt = (commit: Pick<FileCommit, 'file'> | null | undefined) => (commit?.file?.object?.isTruncated ? null : commit?.file?.object?.text);

/** The commits that changed the version of an image. One that only touches other lines is left out. */
export function versionChanges({ nodes, next }: Pick<VersionHistory, 'nodes' | 'next'>, image: string): VersionChange[] {
  const changes: VersionChange[] = [];
  let before: string | null | undefined;
  for (const [i, node] of [...nodes].reverse().entries()) {
    const version = versionOf(textAt(node), image);
    if (version === before) continue;
    const released = [...(node.messageBody ?? '').matchAll(/^Released-by:(.*)$/gim)].at(-1)?.[1]?.trim();
    changes.unshift({ version, from: before ?? null, oid: node.oid, at: node.committedDate, by: released || who(node.author) || null, edge: i === 0 && next !== null });
    before = version;
  }
  return changes;
}

const RESULTS: Record<string, Result> = { SUCCESS: 'healthy', FAILURE: 'failed', ERROR: 'failed', PENDING: 'syncing', EXPECTED: 'syncing' };

/** The last result of each change: on its commit or one built on it, but not on one that has the next change too. */
export function resultsOf(changes: VersionChange[], context: string, commits: BranchCommit[], after: (oid: Oid) => Set<Oid>): Spot['results'] {
  const results: Spot['results'] = new Map();
  for (const { oid, status } of commits) {
    const found = status?.contexts.find((c) => c.context === context);
    const change = found && changes.find((c) => after(c.oid).has(oid));
    if (!change || (results.get(change.oid)?.at ?? '') >= found.createdAt) continue;
    results.set(change.oid, { state: RESULTS[found.state] ?? 'unknown', at: found.createdAt, on: oid });
  }
  return results;
}

/** How a deployment went. One that was replaced while it was running does not run any more. */
export const outcomeOf = (state: Result | undefined, newest: boolean): Deployment['status'] => (state === 'healthy' ? 'done' : state === 'failed' ? 'failed' : state === 'syncing' && newest ? 'running' : 'unknown');

/** For each commit: itself and every commit that was read and is built on it. */
export function descendants(commits: BranchCommit[]): (oid: Oid) => Set<Oid> {
  const children = new Map<Oid, Oid[]>();
  for (const { oid, parents } of commits) for (const parent of parents.nodes) children.set(parent.oid, [...children.get(parent.oid) ?? [], oid]);
  const known = new Map<Oid, Set<Oid>>();
  return (start) => {
    let found = known.get(start);
    if (!found) {
      known.set(start, found = new Set([start]));
      for (const oid of found) for (const child of children.get(oid) ?? []) found.add(child); // a Set also visits what is added on the way
    }
    return found;
  };
}

/**
 * Whether the first 100 commits that touch a path go down below all of these. Git takes the newest commit whose child it
 * saw. So one that is still missing has a child here that is not younger than the last one of the 100, or that last one
 * is its child.
 */
function tells({ oids, oldest }: Touches, commits: CodeCommit[]): boolean {
  const last = [...oids].at(-1);
  return commits.every((c) => c.oid !== last && (oids.has(c.oid) || c.at > oldest));
}

export const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
/** Whether an error of a partial answer spoils this field. One without a path, or above the fields, spoils all of them. Something that does not exist is an answer. */
export const spoils = (errors: GraphqlError[], field: string) => errors.some(({ type, path = [] }) => type !== 'NOT_FOUND' && (path.includes(field) || !path.some((p) => /^[a-z]\d+$/.test(String(p)))));
/** At most this many jobs at the same time. */
export function atMost(limit: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (running < limit) running++;
    else await new Promise<void>((go) => waiting.push(go)); // takes over the place of the one that ends
    try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
  };
}
/** What GitHub refused, as a value. The end of the sign-in ends the whole read, and anything else is a mistake of ours. */
export const orRefused = <T>(job: Promise<T>): Promise<T | Refused> => job.catch((e) => { if (e instanceof Refused && e.problem.code !== 'signed-out') return e; throw e; });

/** Answers that never change, and the history of the code as far as it was read, for one person and one board. Losing it costs requests and nothing else. */
export type Cache = Map<string, Promise<unknown>>;

/** A board that is being read. What is known of it can be shown at any time. */
export interface Reading {
  snapshot(): Snapshot;
  /** Reads what so many of the newest releases of some apps bring. `tell`: some of it is there. Whether there was anything to read. */
  changes(rows: Map<string, number>, tell?: () => void): Promise<boolean>;
}
interface Options { config: BoardConfig; github: GitHub; now: number; dryRun: boolean; cache: Cache }

/** Everything at once. */
export async function readBoard(options: Options): Promise<Snapshot> {
  const board = await openBoard(options);
  await board.changes(new Map(options.config.apps.map((a) => [a.id, Infinity])));
  return board.snapshot();
}

/** Reads all that the rules need. With `early`, what runs now is read first and handed over. */
export async function openBoard({ config, github, now, dryRun, cache, early }: Options & { early?: ((part: Snapshot) => void) | undefined }): Promise<Reading> {
  const production = config.environments.at(-1)!.id;
  const envName = (id: EnvId) => config.environments.find((e) => e.id === id)!.name;
  const gaps: Gap[] = [];
  const gap = (app: App | null, env: EnvId | null, what: keyof typeof FIRST_WORDS, why: string, about?: string, more: Partial<Gap> = {}) => gaps.push({ app: app?.id ?? null, env, what, text: `${FIRST_WORDS[what]}${about ? ` for ${about}` : ''}: ${why}`, ...more });
  const inTurn = atMost(4);
  const inRepo = (repo: string) => { const [owner, name] = repo.split('/'); return { owner, name }; };
  const query = (text: string, variables: Record<string, unknown>) => inTurn(() => github.graphql(text, variables));
  // shortcut: grows by a few entries per release, clear it when a tab stays open for months
  function once<T>(key: unknown[], load: () => Promise<T>): Promise<T> {
    const id = JSON.stringify(key);
    if (!cache.has(id)) { const answer = load(); cache.set(id, answer); answer.catch(() => cache.delete(id)); }
    return cache.get(id) as Promise<T>;
  }
  const numbers = createNumbers(config, (text) => query(text, {}));
  const notShown = (repo: string) => `GitHub does not show ${repo} to your account, or it does not exist.`;
  /** Asks a repository for many small things that never change, several in a request, and for each only once. */
  function each<I, T>(kind: string, repo: string, items: I[], size: number, field: (item: I) => string, read: (value: any, item: I) => T): Promise<(T | Refused)[]> {
    const key = (item: I) => [kind, repo, item];
    const missing = new Map(items.map((item) => [JSON.stringify(key(item)), item] as const).filter(([id]) => !cache.has(id)));
    for (const some of chunks([...missing.values()], size)) {
      const answer = query(`query ${kind}($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {\n${some.map((item, i) => `x${i}: ${field(item)}`).join('\n')} } }`, inRepo(repo));
      for (const [i, item] of some.entries()) once(key(item), async () => {
        const { data: { repository }, errors } = await answer;
        if (!repository) throw new Refused({ code: 'github-refused', text: notShown(repo), guide: 'access' });
        if (spoils(errors, `x${i}`)) throw new Refused({ code: 'github-down', text: `GitHub gave only a part of the answer for ${repo}.` });
        return read(repository[`x${i}`], item);
      });
    }
    return Promise.all(items.map((item) => orRefused(cache.get(JSON.stringify(key(item))) as Promise<T>)));
  }

  // ---- versions and results: everything on a branch is read as it was at one commit
  const spots: Spot[] = config.apps.flatMap((app) => {
    const goals = goalsOf(config, app);
    const gates = goals.map((env) => gateEnv(config, app, env));
    return config.environments.filter((e) => Object.hasOwn(app.versions, e.id)).map((e) => ({ app, env: e.id, source: app.versions[e.id]!, goal: goals.includes(e.id), gate: gates.includes(e.id), changes: [], results: new Map() }));
  });
  const refusals: Refused[] = [];
  let answered = false;

  /** Reads what is newest on a branch. What it returns reads the rest, at the same commit. */
  async function readBranch(repo: string, branch: string, mine: Spot[]): Promise<() => Promise<void>> {
    const files = [...Map.groupBy(mine, (s) => s.source.file)].map(([file, users]): VersionHistory => ({ file, users, nodes: [], next: null }));
    const lost = (some: Spot[], text: string, outage: boolean, guide?: Guide) => { for (const s of some) { if (outage) s.cut = true; gap(s.app, s.env, 'version', text, undefined, outage ? { unread: true } : guide ? { guide } : {}); } };
    /** The version of now is known, and nothing older. */
    const cut = (some: Spot[], text: string) => { for (const s of some) { s.cut = true; gap(s.app, s.env, 'history', text, undefined, { unread: true }); } };

    /** Few files come whole with one request, so they are not asked for twice. */
    const quick = early !== undefined && files.length > FILES;
    /** The first request finds the tip of the branch, the others start there too: no file may be ahead of the results. `older`: it goes on with files that were read. */
    async function readFiles(group: VersionHistory[], tip: Oid | null, older = false): Promise<Oid | null> {
      const here = tip ? group.flatMap(({ users }) => users) : mine; // without a tip nothing on this branch can be read
      const fail = older ? cut : lost;
      const answer = await orRefused(query(`query Versions($owner: String!, $name: String!, ${tip ? '$tip: GitObjectID!' : '$ref: String!'}) {
        repository(owner: $owner, name: $name) { ${tip ? 'object(oid: $tip)' : 'ref(qualifiedName: $ref) { target'} { ... on Commit { oid
          ${group.map(({ file, users, nodes, next }, i) => `f${i}: history(first: ${older || !quick ? EDITS - nodes.length : NEWEST}, ${next ? `after: ${JSON.stringify(next)}, ` : ''}path: ${JSON.stringify(file)}) { pageInfo { hasNextPage endCursor } nodes {
            oid committedDate ${PERSON} ${users.some((u) => u.goal) ? 'messageBody' : ''}
            file(path: ${JSON.stringify(file)}) { object { ... on Blob { text isTruncated } } } } }`).join('\n')}
        } } ${tip ? '' : '}'} } }`, { ...inRepo(repo), ...(tip ? { tip } : { ref: `refs/heads/${branch}` }) }));
      if (answer instanceof Refused) { refusals.push(answer); fail(here, answer.problem.text, isOutage(answer), answer.problem.guide); return null; }
      answered = true;
      const { data: { repository }, errors } = answer;
      const commit = tip ? repository?.object : repository?.ref?.target;
      if (!commit) {
        const outage = Boolean(repository) && spoils(errors, '');
        fail(here, !repository ? notShown(repo) : outage ? `GitHub did not answer for ${repo}.` : `There is no branch ${branch} in ${repo}.`, outage, repository ? 'version' : 'access');
        return null;
      }
      for (const [i, part] of group.entries()) {
        const { file, users } = part;
        const history: FileHistory | null = commit[`f${i}`];
        if (!history || spoils(errors, `f${i}`)) { fail(users, `GitHub did not give the history of ${file}.`, true); continue; }
        part.nodes.push(...history.nodes);
        part.next = history.pageInfo.hasNextPage ? history.pageInfo.endCursor : null;
        for (const spot of users) {
          spot.changes = versionChanges(part, spot.source.image);
          spot.pin = pinOf(textAt(part.nodes[0]), spot.source.image).pin;
          if (!older && spot.changes[0]?.version == null) {
            lost([spot], part.nodes[0]?.file ? `${file} on branch ${branch} of ${repo} has no readable tag for ${spot.source.image}.` : `There is no ${file} on branch ${branch} of ${repo}.`, false, 'version');
          }
          if (part.next && part.nodes.length >= EDITS) gap(spot.app, spot.env, 'history', `only the last ${EDITS} changes of the version file for ${envName(spot.env)} were read.`, undefined, { limit: EDITS });
        }
      }
      return commit.oid;
    }

    const commits: BranchCommit[] = [];
    const read = new Set<Oid>();
    for (const spot of mine) spot.read = read;
    /** The gate counts results from an earlier time of the version too. */
    const counts = ({ app, gate }: Spot) => app.gate !== 'none' && gate;
    /** Whether a commit was not read that can have a result which counts: the one of now, and without a result of now those of every earlier time. */
    const open = (spot: Spot) => {
      const [now, ...older] = spot.changes;
      return now?.version != null && (!read.has(now.oid) || (counts(spot) && !spot.results.has(now.oid) && older.some((c) => c.version === now.version && !read.has(c.oid))));
    };
    const context = ({ app, env }: Spot) => `argocd/${env}/${app.id}`;
    let problem = '';
    let [pages, cursor]: [number, string | null] = [0, null];
    /** The next commits with their results. Without a tip from the newest of the branch. */
    async function askResults(tip: Oid | null): Promise<{ oid: Oid; history: { nodes: BranchCommit[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } | null> {
      const answer = await orRefused(query(`query Results($owner: String!, $name: String!, ${tip ? '$tip: GitObjectID!' : '$ref: String!'}, $cursor: String) {
        repository(owner: $owner, name: $name) { ${tip ? 'object(oid: $tip)' : 'ref(qualifiedName: $ref) { target'} { ... on Commit { oid history(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor }
          nodes { oid committedDate parents(first: 10) { nodes { oid } } status { contexts { context state createdAt } } } } } } ${tip ? '' : '}'} } }`, { ...inRepo(repo), cursor, ...(tip ? { tip } : { ref: `refs/heads/${branch}` }) }));
      const commit = answer instanceof Refused || answer.errors.length ? undefined : tip ? answer.data.repository?.object : answer.data.repository?.ref?.target;
      if (commit?.history) return commit;
      problem = answer instanceof Refused ? answer.problem.text : 'GitHub gave only a part of them.';
      return null;
    }
    const attribute = () => { const after = descendants(commits); for (const spot of mine) spot.results = resultsOf(spot.changes, context(spot), commits, after); };
    function take({ history }: NonNullable<Awaited<ReturnType<typeof askResults>>>) {
      pages++;
      commits.push(...history.nodes);
      for (const { oid } of history.nodes) read.add(oid);
      cursor = history.pageInfo.hasNextPage ? history.pageInfo.endCursor : null;
      attribute();
    }
    async function moreResults(tip: Oid) {
      while (cursor && !problem && pages < PAGES && mine.some(open)) { const found = await askResults(tip); if (found) take(found); }
    }

    // Where branches were merged, Git can leave a change out of the history of a file. So look what the file said at the commit with the result.
    const filesAt = (looks: { on: Oid; file: string }[]) => each('Files', repo, looks, FILES, ({ on, file }) => `object(oid: ${JSON.stringify(on)}) { ... on Commit { file(path: ${JSON.stringify(file)}) { object { ... on Blob { text isTruncated } } } } }`, textAt);
    async function verify(some: (spot: Spot) => VersionChange[]) {
      const doubtful = commits.some((c) => c.parents.nodes.length > 1) ? mine.flatMap((spot) => some(spot).flatMap(({ oid, version }) => {
        const on = spot.results.get(oid)?.on ?? oid;
        return on === oid ? [] : [{ spot, oid, version, look: { on, file: spot.source.file } }];
      })) : [];
      const texts = await filesAt(doubtful.map((d) => d.look));
      for (const [i, { spot, oid, version }] of doubtful.entries()) {
        const text = texts[i];
        if (text instanceof Refused) spot.results.get(oid)!.state = 'unknown'; // it stays, or an older success would count instead
        else if (versionOf(text, spot.source.image) !== version) spot.results.delete(oid);
      }
    }
    /**
     * When the image that Git asks for now was reported healthy, if that is the newest result of it. What the file said at the
     * commit with a result decides, because its history can lack changes. Where nobody can tell, nothing older counts.
     */
    async function confirmed(spot: Spot): Promise<string | undefined> {
      const { file, image } = spot.source;
      const results = commits.flatMap(({ oid, status }) => (status?.contexts ?? []).filter((c) => c.context === context(spot)).map((c) => ({ oid, at: c.createdAt, good: RESULTS[c.state] === 'healthy' })))
        .sort((a, b) => newestFirst(a, b) || Number(a.good) - Number(b.good));
      // shortcut: 100 results are 10 requests for an app, once per tab. Look further when a version is refused because more were reported after it.
      for (const some of chunks(results.slice(0, 100), FILES)) {
        const texts = await filesAt(some.map(({ oid }) => ({ on: oid, file })));
        for (const [i, { at, good }] of some.entries()) {
          const text = texts[i];
          const there = text instanceof Refused ? null : pinOf(text, image);
          if (there?.version == null) return undefined;
          if (there.pin === spot.pin) return good ? at : undefined;
        }
      }
      return undefined;
    }
    /** Whether nothing that is read later can change the result of now, or since when it is there. A commit of the same second can still come, and have another result. */
    const settled = ({ changes: [now], results }: Spot) => now !== undefined && !now.edge && read.has(now.oid) && (!cursor || commits.at(-1)!.committedDate < now.at) && (results.get(now.oid)?.state ?? 'unknown') !== 'unknown';

    // Both at once. They nearly always see the same commit, and if not, the results are asked for again at the one of the files.
    const [tip, newest] = await Promise.all([readFiles(files.slice(0, quick ? FILES_QUICK : FILES), null), askResults(null)]);
    if (!tip) return async () => {};
    const [first] = await Promise.all([newest && newest.oid !== tip ? askResults(tip) : newest, ...chunks(files.slice(quick ? FILES_QUICK : FILES), quick ? FILES_QUICK : FILES).map((group) => readFiles(group, tip))]);
    if (first) take(first);
    if (early) {
      await verify((spot) => (!quick || spot.goal ? spot.changes : spot.changes.slice(0, 1))); // how a run ended is told from the deployments
      for (const spot of mine) if (!settled(spot)) spot.unread = 'loading';
    }
    return async () => {
      attribute(); // as it was before the first check, which would look for more
      await Promise.all([moreResults(tip), ...chunks(files.filter((f) => f.next && f.nodes.length < EDITS), FILES_OLDER).map((group) => readFiles(group, tip, true))]);
      attribute();
      await moreResults(tip); // what the older changes need
      await verify((spot) => spot.changes);
      for (const spot of mine) {
        delete spot.unread;
        if (!problem) spot.limit = commits.length;
        if (spot.cut && !settled(spot)) spot.unread = 'failed';
        const [now] = spot.changes;
        if (now?.version == null || (spot.results.get(now.oid)?.state ?? 'unknown') !== 'unknown') continue;
        const missed = spot.results.has(now.oid); // there is one, but not the file that says whose it is
        const unread = missed || open(spot);
        if (counts(spot) && !unread && lastResult(spot, now.version) === 'healthy') spot.confirmedAt = await confirmed(spot);
        gap(spot.app, spot.env, 'result', spot.confirmedAt ? 'none was found since it came back.'
          : read.has(now.oid) && !missed && !(problem && unread) ? `none was found${now.edge ? ' in what was read' : ''}. Argo CD has to report it to GitHub.`
          : missed ? 'GitHub did not give the file that it belongs to.'
          : problem || `it went there before the last ${commits.length} commits of ${repo}, so nobody looked it up.`, `${short(now.version)} on ${envName(spot.env)}`);
        if (!spot.confirmedAt && read.has(now.oid) && !missed && !(problem && unread)) gaps.at(-1)!.guide = 'result';
        if (missed || (problem && unread)) { gaps.at(-1)!.unread = true; spot.unread = 'failed'; }
      }
      if (commits.length && mine.some((s) => s.changes.slice(1).some((c) => !read.has(c.oid)))) {
        gap(null, null, 'result', `only the last ${commits.length} commits of ${repo}, branch ${branch}, were read.`, 'older deployments', problem ? {} : { limit: commits.length });
      }
    };
  }
  const branches = Map.groupBy(spots, ({ source: { repo, branch = 'main' } }) => JSON.stringify([repo, branch]));
  const reading = Promise.all([...branches].map(([key, mine]) => { const [repo, branch] = JSON.parse(key); return readBranch(repo, branch, mine); }));

  // ---- blocked versions
  async function readBlocked(id: string): Promise<{ app: string; version: string; reason: string; /** Where it stands. */ place: string }[]> {
    const target = config.targets[id]!;
    const lost = (why: string, guide?: Guide) => { gap(null, null, 'blocks', why, `"${id}"`, guide ? { guide } : {}); return []; };
    if (target.type !== 'pin') return lost('releases by tag have no list of them.');
    if (!target.blocked) return lost('the configuration names no file for them.', 'blocked');
    const { repo, branch = 'main', blocked: file } = target;
    const answer = await orRefused(query('query Blocked($owner: String!, $name: String!, $file: String!) { repository(owner: $owner, name: $name) { object(expression: $file) { ... on Blob { text isTruncated } } } }', { ...inRepo(repo), file: `refs/heads/${branch}:${file}` }));
    if (answer instanceof Refused) return lost(answer.problem.text, answer.problem.guide);
    const blob = answer.data.repository?.object;
    if (typeof blob?.text !== 'string' || blob.isTruncated) return lost(`${file} on branch ${branch} of ${repo} cannot be read.`, answer.errors.some((e) => e.type !== 'NOT_FOUND' && e.type !== 'FORBIDDEN') ? undefined : 'blocked');
    const { blocked } = readYaml(blob.text);
    if (!Array.isArray(blocked)) return lost(`${file} has no list "blocked".`, 'blocked');
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    return blocked.map((e, i) => ({ app: text(e?.app), version: text(e?.version), reason: text(e?.reason).trim() || 'No reason was given.', place: `entry ${i + 1} of ${file}` }));
  }
  const targets = [...new Set(config.apps.flatMap((a) => a.target ?? []))];
  const [blocks, rests] = await Promise.all([Promise.all(targets.map(async (id) => [id, await readBlocked(id)] as const)), reading]);
  if (!answered && refusals[0]) throw refusals[0];

  // ---- the code behind the versions
  const known = new Map<string, CodeCommit | Refused>(); // by repository and commit
  const codeKey = (repo: string, oid: Oid) => `${repo}@${oid}`;
  /** The versions that name a commit, by the repository of their code. */
  const wanted = () => new Map([...Map.groupBy(spots.flatMap((s) => s.changes.flatMap((c) => (c.version && COMMIT.test(c.version) ? [{ repo: s.app.repo, oid: c.version }] : []))), (c) => c.repo)].map(([repo, uses]) => [repo, [...new Set(uses.map((u) => u.oid))]] as const));
  /** One after another for each repository, so that no page is asked for twice. */
  async function walking<T>(repo: string, job: (walk: Walk) => Promise<T>): Promise<T> {
    const walk = await once(['Walk', repo], async (): Promise<Walk> => ({ graph: new Map(), seen: new Set(), tried: new Set(), at: null, below: null, turn: Promise.resolve() }));
    const mine = walk.turn.then(() => job(walk));
    walk.turn = mine.catch(() => {});
    return mine;
  }
  function nodeOf({ oid, committedDate, messageHeadline, message, author, parents }: any): CodeNode {
    return { oid, at: committedDate, headline: messageHeadline, title: message.split('\n')[0], by: who(author), parents: parents.nodes.map((p: { oid: Oid }) => p.oid) };
  }
  /** Repositories whose newest page was read here, and those whose history GitHub did not give. */
  const [topped, silent] = [new Set<string>(), new Set<string>()];
  /** One more page of the default branch: the newest, or the next older one. What is missing costs requests later, and is never guessed. */
  async function readPage(repo: string, walk: Walk, newest: boolean): Promise<void> {
    if (silent.has(repo)) return;
    const from = newest ? null : walk.at;
    const ask = async (): Promise<{ oid: Oid; history: any } | null | undefined> => {
      const found = await orRefused(query(`query History($owner: String!, $name: String!, $cursor: String${from ? ', $tip: GitObjectID!' : ''}) {
        repository(owner: $owner, name: $name) { ${from ? 'object(oid: $tip)' : 'defaultBranchRef { target'} { ... on Commit { oid history(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor }
          nodes { ${NODE} } } } } ${from ? '' : '}'} } }`, { ...inRepo(repo), cursor: from?.cursor ?? null, ...(from ? { tip: from.tip } : {}) }));
      if (found instanceof Refused || found.errors.length) return null;
      return from ? found.data.repository?.object : found.data.repository?.defaultBranchRef?.target;
    };
    if (newest) topped.add(repo);
    const commit = await ask() ?? await ask(); // once more, because without it every release costs a comparison
    if (!commit?.history) { silent.add(repo); return; } // the next read tries again
    const { nodes, pageInfo } = commit.history;
    if (newest && walk.at) walk.below ??= walk.at;
    const joined = nodes.some((n: { oid: Oid }) => walk.seen.has(n.oid));
    for (const raw of nodes) {
      walk.seen.add(raw.oid);
      if (raw.parents.totalCount === raw.parents.nodes.length) walk.graph.set(raw.oid, nodeOf(raw)); // of a merge of more than 10 not all parents are known
    }
    walk.at = joined && walk.below ? walk.below : { tip: commit.oid, cursor: pageInfo.hasNextPage ? pageInfo.endCursor : null, oldest: nodes.at(-1)?.committedDate ?? '', pages: (from?.pages ?? 0) + 1 };
    if (joined) walk.below = null;
  }
  /** Which commit every version is. */
  const readCode = () => Promise.all([...wanted()].map(([repo, oids]) => walking(repo, async (walk) => {
    const missing = () => oids.filter((oid) => !walk.graph.has(oid));
    if (!topped.has(repo) && missing().some((oid) => !walk.tried.has(oid))) await readPage(repo, walk, true);
    const others = missing();
    const commits = await each('Code', repo, others, COMMITS, (oid) => `object(oid: ${JSON.stringify(oid)}) { ... on Commit { ${NODE} } }`, (c): CodeNode & { whole: boolean } => {
      if (!c?.oid) throw new Refused({ code: 'github-refused', text: `The commit is not in ${repo}.`, guide: 'changes' });
      return { ...nodeOf(c), whole: c.parents.totalCount === c.parents.nodes.length };
    });
    for (const [i, oid] of others.entries()) {
      const found = commits[i]!;
      if (!isOutage(found)) walk.tried.add(oid); // not looked for again every minute
      if (!(found instanceof Refused) && found.whole) walk.graph.set(oid, found);
      known.set(codeKey(repo, oid), found instanceof Refused ? found : { ...found, title: found.headline });
    }
    for (const oid of oids) { const node = walk.graph.get(oid); if (node) known.set(codeKey(repo, oid), { ...node, title: node.headline }); }
  })));
  const codeOf = (app: App, version: string) => { const commit = known.get(codeKey(app.repo, version)); return commit instanceof Refused ? undefined : commit; };

  // ---- the releases of each app, and what each adds to the one before it
  const lostOf = (app: App, versions: string[]) => versions.filter((version) => isOutage(known.get(codeKey(app.repo, version))));
  function orderOf(app: App, mine: Spot[]): string[] {
    const seen = mine.flatMap((s) => s.changes);
    /** A version can have left an environment before the oldest change that was read there. It is older than all of those. So many environments it left like that. */
    const past = (version: string) => mine.slice(0, mine.findLastIndex((s) => began(s.changes, version))).filter((s) => s.changes.at(-1)?.edge && !began(s.changes, version)).length;
    const order = [...new Set(seen.flatMap((c) => c.version ?? []))].map((version) => ({ version, at: began(seen, version)!.at }))
      .sort((a, b) => past(a.version) - past(b.version) || newestFirst(a, b)) // on the first environment first, when both began at once
      .map(({ version }) => version);
    // The others keep their order when a commit did not come.
    const lost = lostOf(app, order);
    const dated = order.filter((version) => codeOf(app, version));
    return dated.length + lost.length === order.length ? [...lost, ...dated.sort((a, b) => newestFirst(codeOf(app, a)!, codeOf(app, b)!))] : order;
  }
  /** `whole`: the older changes and the code were read. Until then only the versions of now, and their order is a guess. */
  const draftsOf = (whole: boolean) => config.apps.map((app): Draft => {
    const mine = spots.filter((s) => s.app === app);
    const order = whole ? orderOf(app, mine) : [...new Set(mine.flatMap((s) => s.changes[0]?.version ?? []))];
    const unordered = whole ? lostOf(app, order) : [];
    return { app, mine, order, ranges: [], touches: new Map(), read: 0, unordered, ...(!whole ? { unread: 'loading' } : mine.some((s) => s.cut) ? { unread: 'failed' } : {}) };
  });
  /** What the newer commit adds to the older one. */
  const rangeOf = (repo: string, older: Oid, newer: Oid) => once([repo, older, newer], async (): Promise<Range> => {
    const found = await inTurn(() => github.rest('GET', ['repos', ...repo.split('/'), 'compare', `${older}...${newer}`], { per_page: String(MOST) }));
    const commits: CodeCommit[] = found.commits.map((c: any) => ({ oid: c.sha, title: c.commit.message.split('\n')[0], by: c.author?.login ?? c.commit.author?.name ?? '', at: c.commit.committer.date }));
    const whole = found.total_commits === commits.length;
    return { ahead: found.status === 'ahead', whole, straight: whole && found.commits.every((c: any) => c.parents.length < 2), commits: commits.reverse() };
  });
  /** Answers from the history that was read what it can prove, so that `rangeOf` asks GitHub only for the rest. */
  async function prove(repo: string, walk: Walk, orders: Oid[][]) {
    const { graph, seen } = walk;
    const dateOf = (oid: Oid) => { const commit = known.get(codeKey(repo, oid)); return commit && !(commit instanceof Refused) ? commit.at : null; };
    /** Whether an older page can still have it. */
    const comes = (oid: Oid) => { const at = dateOf(oid); return !seen.has(oid) && at !== null && at <= walk.at!.oldest; };
    let pairs = orders.flatMap((order) => order.slice(1).map((older, i) => ({ older, newer: order[i]! }))).filter(({ older, newer }) => dateOf(older) !== null && dateOf(newer) !== null && !cache.has(JSON.stringify([repo, older, newer])));
    /** Only as far as the versions of the board go, because GitHub compares the rest. */
    for (const all = wanted().get(repo) ?? []; walk.at?.cursor && walk.at.pages < CODE_PAGES && !silent.has(repo) && all.some(comes); await readPage(repo, walk, false)) {
      pairs = pairs.filter(({ older, newer }) => (seen.has(newer) || comes(newer)) && !between(graph, older, newer));
      if (pairs.length === 0) break;
    }
    /** Releases that follow each other, each built on the one before. */
    const runs = orders.flatMap((order) => {
      const runs: (NonNullable<ReturnType<typeof between>> & { older: Oid; newer: Oid })[][] = [[]];
      for (const [i, older] of order.slice(1).entries()) {
        const newer = order[i]!;
        const range = cache.has(JSON.stringify([repo, older, newer])) ? null : between(graph, older, newer);
        if (range?.sure) void once([repo, older, newer], async () => range);
        if (range?.ahead) runs.at(-1)!.push({ ...range, older, newer }); else runs.push([]);
      }
      return runs.filter((run) => run.some((r) => !r.sure));
    });
    // None of these can lack a commit. So when together they are as many as GitHub counts, none has one too many either.
    const sizes = await each('Sizes', repo, runs.flatMap((run) => [run[0]!.newer, run.at(-1)!.older]), FILES, (oid) => `object(oid: ${JSON.stringify(oid)}) { ... on Commit { history { totalCount } } }`, (c): number => c?.history?.totalCount);
    for (const [i, run] of runs.entries()) {
      const [all, old] = [sizes[2 * i], sizes[2 * i + 1]];
      if (typeof all !== 'number' || typeof old !== 'number' || all - old !== run.reduce((sum, { size }) => sum + size, 0)) continue;
      for (const range of run) void once([repo, range.older, range.newer], async () => range);
    }
  }
  const byRepo = <T>(list: T[], repo: (item: T) => string, job: (repo: string, mine: T[]) => Promise<unknown>) => Promise.all([...Map.groupBy(list, repo)].map(([name, mine]) => job(name, mine)));
  async function changes(rows: Map<string, number>, tell?: () => void): Promise<boolean> {
    const asked = drafts.map((d) => ({ ...d, order: d.order.slice(0, (rows.get(d.app.id) ?? 0) + 1), read: Math.min(rows.get(d.app.id) ?? 0, d.order.length), touches: new Map() as Draft['touches'], draft: d })).filter((d) => d.read > d.draft.read);
    await byRepo(asked, (d) => d.app.repo, async (repo, some) => {
      await walking(repo, (walk) => prove(repo, walk, some.map((d) => d.order)));
      await Promise.all(some.map(async (d) => {
        d.ranges = await Promise.all(d.order.slice(0, d.read).map((version, i) => { const older = d.order[i + 1]; return older && codeOf(d.app, version) && codeOf(d.app, older) ? orRefused(rangeOf(d.app.repo, older, version)) : null; }));
      }));
      await readPaths(repo, some, some.every((d) => d.draft.read > 0) ? PATHS_OLDER : FILES);
      for (const { draft, read, ranges, touches } of some) if (read > draft.read) Object.assign(draft, { read, ranges, touches });
      tell?.();
    });
    return asked.length > 0;
  }

  // ---- the paths. A later merge can hide a commit that an older release has, so the history of a path is asked again below each merge.
  /** Releases without a merge commit between them, newest first. */
  interface Stretch { draft: Draft; path: string; some: { version: Oid; range: Range }[] }
  const stretchesOf = (draft: Draft): Stretch[] => {
    const lists: Stretch['some'][] = [];
    let below = false;
    for (const [i, range] of draft.ranges.entries()) {
      const told = range && !(range instanceof Refused) && range.ahead ? { version: draft.order[i]!, range } : null;
      if (told) { if (below) lists.at(-1)!.push(told); else lists.push([told]); }
      below = told?.range.straight ?? false;
    }
    return [...new Set([...draft.app.paths ?? [], ...draft.app.migrations ?? [], ...draft.app.configuration ?? []])].flatMap((path) => lists.map((some) => ({ draft, path, some })));
  };
  const touchKey = (version: string, path: string) => JSON.stringify([version, path]);
  async function readPaths(repo: string, some: Draft[], size: number) {
    for (let open = some.flatMap(stretchesOf); open.length > 0;) {
      const histories = await each('Paths', repo, open.map(({ path, some }) => ({ start: some[0]!.version, path })), size, ({ start, path }) => `object(oid: ${JSON.stringify(start)}) { ... on Commit { history(first: 100, path: ${JSON.stringify(path.replace(/\/+$/, ''))}) { pageInfo { hasNextPage } nodes { oid committedDate } } } }`, (commit): Touches => {
        const { nodes, pageInfo } = commit.history;
        return { oids: new Set(nodes.map((n: { oid: Oid }) => n.oid)), oldest: nodes.at(-1)?.committedDate ?? '', complete: !pageInfo.hasNextPage };
      });
      open = open.flatMap(({ draft, path, some }, i) => {
        const history = histories[i]!;
        const above: CodeCommit[] = [];
        const from = some.findIndex(({ range }, n) => {
          above.push(...range.commits);
          return n > 0 && !(history instanceof Refused) && !(history.complete || (range.whole && tells(history, above)));
        });
        const rest = from < 0 ? [] : some.slice(from); // not read that far down: once more, from there
        for (const { version } of some.slice(0, some.length - rest.length)) draft.touches.set(touchKey(version, path), history);
        return rest.length ? [{ draft, path, some: rest }] : [];
      });
    }
  }

  function releasesOf({ app, mine, order, ranges: found, touches, read, unread }: Draft): Release[] {
    const [first, gates] = [mine[0]!, mine.filter((s) => s.gate)];
    const code = (version: string) => codeOf(app, version);
    // Why something is not known, with the versions it is true for: one gap instead of one per release.
    const reasons = { changes: new Map<string, string[]>(), migrations: new Map<string, string[]>() };
    const guides = new Map<string, Guide | undefined>();
    const because = (version: string, reason: string, what: keyof typeof reasons = 'changes', guide?: Guide) => { guides.set(reason, guide); reasons[what].set(reason, [...reasons[what].get(reason) ?? [], short(version)]); return null; };
    const ranges = order.slice(0, read).map((version, i): Range | null => {
      const older = order[i + 1];
      if (!COMMIT.test(version)) return because(version, 'the image tag names no commit.', 'changes', 'changes');
      const own = known.get(codeKey(app.repo, version));
      if (own instanceof Refused) return because(version, own.problem.text, 'changes', own.problem.guide);
      if (!older) return null; // the oldest release that is known has nothing to be compared with
      const range = found[i];
      const last = known.get(codeKey(app.repo, older));
      if (!range) return because(version, last instanceof Refused && isOutage(last) ? last.problem.text : 'the commit of the release before is not known.');
      if (range instanceof Refused) return because(version, range.problem.text);
      if (!range.ahead) return because(version, 'not built on the release before.');
      if (!range.whole) because(version, `there are more than ${MOST} commits since the release before.`);
      return range;
    });

    const { migrations = [], configuration = [] } = app;
    const paths = [...app.paths ?? [], ...configuration];
    const all = [...paths, ...migrations];
    const historyOf = (version: string, path: string) => touches.get(touchKey(version, path))!;
    const compared = order.filter((_, i) => ranges[i]);
    const missing = (version: string, i: number) => isOutage(known.get(codeKey(app.repo, version))) || isOutage(found[i]) || (ranges[i] && all.some((path) => isOutage(historyOf(version, path))));
    /** A path that no commit touches is more likely a typing mistake than a folder without changes. */
    const mistaken = new Set(all.filter((path) => {
      const read = compared.map((version) => historyOf(version, path)).filter((h): h is Touches => !(h instanceof Refused));
      return read.length > 0 && read.every((h) => h.oids.size === 0);
    }));
    for (const path of mistaken) if (!compared.some((version) => historyOf(version, path) instanceof Refused)) gap(app, null, paths.includes(path) ? 'changes' : 'migrations', `no commit touches ${path} in ${app.repo}. Check it in the configuration.`, undefined, { guide: 'changes' });
    /** Whether a commit of a release touches one of the paths. Null when nobody can tell. */
    const touched = (version: string, some: string[], commit: CodeCommit): boolean | null => {
      const mine = some.map((path) => ({ path, history: historyOf(version, path) }));
      if (mine.some(({ history }) => !(history instanceof Refused) && history.oids.has(commit.oid))) return true;
      return mine.every(({ path, history }) => !(history instanceof Refused) && !mistaken.has(path) && (history.complete || commit.at > history.oldest)) ? false : null;
    };

    const numbered = order.map((version) => numbers.of(app, version, code(version)?.at));
    const releases = order.map((version, i): Release => {
      const tested = Object.fromEntries(gates.map((s) => [s.env, lastResult(s, version)]));
      const cut = gates.find((s) => tested[s.env] === 'unknown' && s.changes.some((c) => c.version === version && behind(s, c.oid)));
      const commit = code(version);
      const range = ranges[i];
      const reached = began(first.changes, version);
      const release: Release = {
        version, label: numbered[i]?.[0] ? `v${numbered[i][0]}` : short(version), ...(numbered[i] === undefined ? {} : { numbers: numbered[i] }), commit: commit?.oid ?? null, title: commit?.title ?? '', by: commit?.by ?? '', at: !reached || reached.edge ? null : reached.at,
        migration: null, ...(app.configuration ? { configuration: null } : {}), tested, changes: null, ...(cut ? { limit: cut.limit } : {}), ...(i >= read ? { unread: unread ?? 'loading' } : missing(version, i) ? { unread: 'failed' } : {}),
      };
      if (!range) return release;
      const refused = all.map((path) => historyOf(version, path)).find((h) => h instanceof Refused);
      const hasMigration = (c: CodeCommit) => (migrations.length ? touched(version, migrations, c) : null);
      const found = range.commits.map(hasMigration);
      release.migration = found.includes(true) ? true : range.whole && !found.includes(null) ? false : null;
      const mine = range.commits.map((c) => (paths.length ? touched(version, paths, c) : true));
      const why = refused instanceof Refused ? refused.problem.text : 'the history of its paths was not read that far.';
      if (mine.includes(null) && !paths.some((p) => mistaken.has(p))) because(version, why);
      if (migrations.length && range.whole && release.migration === null && !migrations.some((p) => mistaken.has(p))) because(version, why, 'migrations');
      if (!range.whole || mine.includes(null)) return release;
      const changes: Change[] = range.commits.filter((_, n) => mine[n]).map((c) => ({ commit: c.oid, title: c.title, by: c.by, migration: hasMigration(c) }));
      if (app.configuration && changes.length) {
        /** Of one commit that is a change of the app. */
        const only = (c: CodeCommit): boolean | null => {
          const [inside, code, migration] = [touched(version, configuration, c), touched(version, app.paths!, c), migrations.length ? hasMigration(c) : false];
          return code || migration ? false : inside && code === false && migration === false ? true : null;
        };
        const each = range.commits.filter((_, n) => mine[n]).map(only);
        release.configuration = each.includes(false) ? false : each.includes(null) ? null : true;
      }
      return { ...release, changes, title: changes[0]?.title ?? release.title, by: changes[0]?.by ?? release.by };
    });
    for (const [reason, labels] of reasons.changes) gap(app, null, 'changes', reason, labels.join(', '), { guide: guides.get(reason) });
    for (const [reason, labels] of reasons.migrations) gap(app, null, 'migrations', reason, labels.join(', '));
    if (!app.migrations && order.length) gap(app, null, 'migrations', 'the configuration names no folders for them.', undefined, { guide: 'changes' });
    if (mine.length === 1 && first.env === production) gap(app, null, 'newest', 'this app has no environment before production.');
    if (unread !== 'loading' && numbered.includes(null)) { const { text, guide } = numbers.why(app); gap(app, null, 'numbers', text, undefined, { guide }); }
    return releases;
  }
  /** Of all the times this version was there. */
  function lastResult(spot: Spot, version: string): 'healthy' | 'failed' | 'unknown' {
    const last = spot.changes.flatMap((c) => (c.version === version ? spot.results.get(c.oid) ?? [] : [])).sort(newestFirst)[0];
    return last?.state === 'healthy' || last?.state === 'failed' ? last.state : 'unknown';
  }
  function placeOf({ changes: [now], results, confirmedAt, unread }: Spot): Place | null {
    if (now?.version == null) return null;
    const state = results.get(now.oid)?.state ?? 'unknown';
    const at = now.edge ? null : now.at;
    if (unread) return { version: now.version, health: 'unknown', at, unread };
    // Which version runs after a failure is not in Git.
    return state === 'failed' ? { version: null, wanted: now.version, health: 'unknown', at } : { version: now.version, health: state, at, ...(confirmedAt ? { confirmedAt } : {}) };
  }
  /** Whether the result of a commit is behind what was read. */
  const behind = ({ limit, read }: Spot, oid: Oid) => limit !== undefined && !read?.has(oid);
  const deploymentsOf = (spot: Spot, releases: Release[]): Deployment[] => spot.changes.flatMap(({ version, from, oid, at, by, edge }, i) => {
    const { app, env, source, results, read, limit } = spot;
    if (version === null) return [];
    const { state, at: reportedAt } = results.get(oid) ?? {};
    const status = outcomeOf(state, i === 0);
    // The oldest commit that was read may not be the one that released it, so nobody is named for it.
    return [{ id: `${app.id}@${oid}${env === production ? '' : `:${env}`}`, // one commit can change two environments
      app: app.id, env, from, to: version, by: edge ? null : by, at, mode: deployMode(releases, from, version), status, ...(status === 'unknown' && (!read?.has(oid) || state === 'unknown') ? { unread: 'failed' } : {}), ...(status === 'unknown' && behind(spot, oid) ? { limit } : {}), url: edge ? null : `https://github.com/${source.repo}/commit/${oid}`, ...(reportedAt ? { reportedAt } : {}) }];
  });

  function snapshot(): Snapshot {
    const own = gaps.length; // the releases add theirs, and only for this one
    const apps = drafts.map((draft) => {
      const { app, mine, unread } = draft;
      const releases = releasesOf(draft);
      const entries = blocks.find(([id]) => id === app.target)?.[1].filter((e) => e.app === app.id) ?? [];
      return {
        id: app.id, releases, unread, deployments: mine.filter((s) => s.goal).flatMap((s) => deploymentsOf(s, unread || draft.unordered.length ? [] : releases)),
        places: Object.fromEntries(mine.flatMap((s) => { const place = placeOf(s); return place ? [[s.env, place]] : []; })),
        blocked: releases.flatMap(({ version }) => {
          const entry = entries.find((e) => sameVersion(e.version, version));
          return entry ? [[`${app.id}@${version}`, entry.reason] as const] : [];
        }),
      };
    });
    const all = [...gaps];
    gaps.length = own;
    const unread = apps.flatMap((a) => (a.unread ? [[a.id, a.unread] as const] : []));
    const unordered = drafts.flatMap((d) => (d.unordered.length ? [[d.app.id, d.unordered] as const] : []));
    return {
      kind: 'live', config, readAt: new Date(now).toISOString(), dryRun,
      can: { targets: [], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true },
      releases: Object.fromEntries(apps.map((a) => [a.id, a.releases])),
      apps: Object.fromEntries(apps.map((a) => [a.id, a.places])),
      deployments: apps.flatMap((a) => a.deployments).sort(newestFirst),
      blocked: Object.fromEntries(apps.flatMap((a) => a.blocked)),
      runs: [],
      gaps: all.filter((g, i) => all.findIndex((o) => o.app === g.app && o.env === g.env && o.text === g.text) === i),
      ...(unread.length ? { unread: Object.fromEntries(unread) } : {}), ...(unordered.length ? { unordered: Object.fromEntries(unordered) } : {}),
    };
  }
  // ---- the parts, one after the other
  let drafts = draftsOf(false);
  early?.(snapshot());
  // The newest page of the code is needed in any case, so it does not wait for the older changes.
  await Promise.all([...rests.map((rest) => rest()), ...[...wanted().keys()].map((repo) => walking(repo, async (walk) => { if (!walk.at) await readPage(repo, walk, true); }))]);
  await readCode();
  drafts = draftsOf(true);
  await numbers.reach((app) => drafts.find((d) => d.app === app)!.order.flatMap((version) => codeOf(app, version)?.at ?? []));

  // Whoever wrote an entry thinks that it blocks. So one that can never match is named. Where versions can be other tags, such as 1.10, nobody can tell.
  const onlyCommits = (draft: Draft | undefined) => Boolean(draft?.order.length && draft.order.every((v) => SHORT.test(v)));
  for (const [id, entries] of blocks) for (const { app, version, place } of entries) {
    const mine = drafts.find((d) => d.app.id === app) ?? drafts.find((d) => d.app.id.toLowerCase() === app.toLowerCase());
    const why = !app || !version ? 'It needs an app and a version.'
      : mine && mine.app.id !== app ? `This board writes the app as ${mine.app.id}.`
        : SHORT.test(version) || mine?.order.includes(version) || !(/^sha-/i.test(version) || onlyCommits(mine)) ? null : 'A version is 7 to 40 characters of a commit, only 0 to 9 and a to f, with or without sha- in front.';
    const cut = (value: string, name: string) => (value.length > 60 ? `${value.slice(0, 60)}…` : value || `no ${name}`);
    if (why) gap(null, null, 'blocks', `the board cannot use ${place} (${cut(app, 'app')}, ${cut(version, 'version')}). ${why}`, `"${id}"`, { guide: 'blocked' });
  }
  return { snapshot, changes };
}

const NEEDS = { contents: 'read', statuses: 'read', checks: 'read', actions: 'write' };
interface Installation { account: { login: string } | null; suspended_at: string | null; permissions: Record<string, string> }

/** `start`: whether the App may start workflows there. True when GitHub does not say, because then it decides at the start. */
export interface Access { gaps: Gap[]; start: boolean }
/** What the App cannot reach at the owner of the board. A question that fails adds nothing: what cannot be read has a gap of its own. */
export async function readAccess(owner: string, github: GitHub): Promise<Access> {
  const say = (guide: Guide, text: string, start = false): Access => ({ gaps: [{ app: null, env: null, what: 'access', text, guide }], start });
  const nothing: Access = { gaps: [], start: true };
  try {
    const found = await github.rest('GET', ['user', 'installations'], { per_page: '100' });
    const installations: Installation[] = found.installations;
    const mine = installations.find((i) => i.account?.login.toLowerCase() === owner.toLowerCase());
    if (!mine) {
      return found.total_count > installations.length ? nothing // it may be among those that were not listed
        : say('access', `GitHub shows nothing private of ${owner}. Either the App is not installed there, or you have no access, or your organization uses single sign-on: open https://github.com/orgs/${owner}/sso, then sign out and in again.`);
    }
    if (mine.suspended_at) return say('paused', `The App is paused for ${owner}. An owner can switch it on again.`);
    const missing = Object.entries(NEEDS).filter(([name, need]) => !mine.permissions[name] || (need === 'write' && mine.permissions[name] === 'read')).map(([name, need]) => `${name}: ${need}`);
    return missing.length ? say('permission', `The App lacks a permission for ${owner}: ${missing.join(', ')}. An owner can grant it in the settings of the App.`, !missing.includes('actions: write')) : nothing;
  } catch { return nothing; }
}
