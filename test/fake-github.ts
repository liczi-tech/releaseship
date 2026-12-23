// A small GitHub in memory: repositories with commits, branches and statuses, behind the `fetch` that the server uses.
// It runs the server's own GraphQL, so a field that does not exist or a value that is not sent fails the test.
import { createHash } from 'node:crypto';

export interface FakeCommit {
  oid: string; at: string; message: string; by: string; login: string | null; parents: string[];
  /** The whole tree after this commit. */
  files: Record<string, string>;
  statuses: { context: string; state: string; createdAt: string }[];
}
interface NewCommit { message?: string; by?: string; login?: string | null; at?: string; files?: Record<string, string | null>; branch?: string; parents?: string[] }

const inside = (path: string, file: string) => file === path || file.startsWith(`${path}/`);

export class FakeRepo {
  commits = new Map<string, FakeCommit>();
  branches: Record<string, string> = {};
  #clock = Date.parse('2026-12-01T08:00:00Z');

  /** Every commit is an hour after the one before, unless it says when. A file that is null is deleted. */
  commit({ message = 'Change', by = 'Ida', login = by.toLowerCase(), at, files = {}, branch = 'main', parents = this.branches[branch] ? [this.branches[branch]!] : [] }: NewCommit = {}): string {
    this.#clock = at ? Date.parse(at) : this.#clock + 3_600_000;
    const tree = { ...this.commits.get(parents[0]!)?.files };
    for (const [path, text] of Object.entries(files)) { if (text === null) delete tree[path]; else tree[path] = text; }
    const oid = createHash('sha1').update(JSON.stringify([this.commits.size, message, parents, files])).digest('hex');
    this.commits.set(oid, { oid, at: iso(this.#clock), message, by, login, parents, files: tree, statuses: [] });
    return this.branches[branch] = oid;
  }
  /** Reported five minutes after the commit, unless it says when. */
  status(oid: string, context: string, state: string, createdAt?: string) {
    const commit = this.commits.get(oid)!;
    commit.statuses.push({ context, state, createdAt: createdAt ?? iso(Date.parse(commit.at) + 300_000) });
  }
  /**
   * A commit and everything before it, newest first. With a path only what changed it, and as Git does it: where a parent
   * has the same content, only that parent is followed. So a commit can be missing although it is in the history.
   */
  log(oid: string, path?: string): FakeCommit[] {
    const content = (c: FakeCommit | undefined) => JSON.stringify(Object.entries(c?.files ?? {}).filter(([file]) => inside(path!, file)).sort());
    const seen = new Set<string>();
    const found: FakeCommit[] = [];
    const todo = [oid];
    for (let next; (next = todo.pop());) {
      const commit = this.commits.get(next);
      if (!commit || seen.has(next)) continue;
      seen.add(next);
      const same = path === undefined ? undefined : commit.parents.find((parent) => content(this.commits.get(parent)) === content(commit));
      if (same) { todo.push(same); continue; }
      todo.push(...commit.parents);
      if (path === undefined || commit.parents.length || content(commit) !== '[]') found.push(commit);
    }
    return found.sort((a, b) => b.at.localeCompare(a.at));
  }
}
const iso = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');

// ---- GraphQL: just enough of the language, and the fields the server may use
type Field = { alias: string; name: string; args: Record<string, unknown>; fields: Selection[] | null };
type Selection = Field | { on: string; fields: Selection[] } | { spread: string };
type Problem = { type: string; path: (string | number)[]; message: string };
class NotFound extends Error {}

function parse(query: string, variables: Record<string, unknown>) {
  const tokens = query.match(/"(?:\\.|[^"\\])*"|\.\.\.|\$?\w+|-?\d+|[^\s,]/g)!;
  let i = 0;
  const take = (wanted?: string) => { const t = tokens[i++]; if (t === undefined || (wanted && t !== wanted)) throw new Error(`GraphQL: expected ${wanted}, got ${t}`); return t; };
  const value = (t: string) => {
    if (!t.startsWith('$')) return JSON.parse(t);
    if (!declared.has(t)) throw new Error(`GraphQL: ${t} is not declared`);
    return variables[t.slice(1)];
  };
  const selections = (): Selection[] => {
    const list: Selection[] = [];
    for (take('{'); tokens[i] !== '}';) {
      if (tokens[i] === '...') {
        take();
        if (tokens[i] === 'on') { take(); list.push({ on: take(), fields: selections() }); } else list.push({ spread: take() });
        continue;
      }
      let name = take();
      const alias = name;
      if (tokens[i] === ':') { take(); name = take(); }
      const args: Record<string, unknown> = {};
      if (tokens[i] === '(') for (take(); tokens[i] !== ')' || !take();) { const key = take(); take(':'); args[key] = value(take()); }
      list.push({ alias, name, args, fields: tokens[i] === '{' ? selections() : null });
    }
    take('}');
    return list;
  };
  const declared = new Set<string>();
  const fragments = new Map<string, Selection[]>();
  let main: Selection[] = [];
  while (i < tokens.length) {
    if (take() === 'fragment') { const name = take(); take('on'); take(); fragments.set(name, selections()); continue; }
    take();
    if (tokens[i] === '(') while (take() !== ')') {
      if (!tokens[i]!.startsWith('$')) continue;
      declared.add(tokens[i]!);
      if (tokens[i + 3] === '!' && variables[tokens[i]!.slice(1)] == null) throw new Error(`GraphQL: ${tokens[i]} is missing`);
    }
    main = selections();
  }
  return { main, fragments };
}

type Node = Record<string, unknown> & { __typename: string };
function run(root: Node, { main, fragments }: ReturnType<typeof parse>) {
  const errors: Problem[] = [];
  const pick = (node: Node, fields: Selection[], path: (string | number)[]): Record<string, unknown> => Object.assign({}, ...fields.map((f) => {
    if ('spread' in f) return pick(node, fragments.get(f.spread)!, path);
    if ('on' in f) return f.on === node.__typename ? pick(node, f.fields, path) : {};
    if (!(f.name in node)) throw new Error(`GraphQL: ${node.__typename} has no field ${f.name}`);
    const here = [...path, f.alias];
    try {
      const found = node[f.name];
      return { [f.alias]: shape(typeof found === 'function' ? found(f.args) : found, f.fields, here) };
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      errors.push({ type: 'NOT_FOUND', path: here, message: e.message });
      return { [f.alias]: null };
    }
  }));
  const shape = (value: unknown, fields: Selection[] | null, path: (string | number)[]): unknown => {
    if (value === null || !fields) return value;
    return Array.isArray(value) ? value.map((v, i) => shape(v, fields, [...path, i])) : pick(value as Node, fields, path);
  };
  const data = pick(root, main, []);
  return errors.length ? { data, errors } : { data };
}

const blob = (text: string): Node => ({ __typename: 'Blob', text, isTruncated: false });
function commitNode(repo: FakeRepo, c: FakeCommit): Node {
  return {
    __typename: 'Commit', oid: c.oid, committedDate: c.at, messageHeadline: c.message.split('\n')[0], messageBody: c.message.split('\n').slice(1).join('\n').trim(),
    author: { __typename: 'GitActor', name: c.by, user: c.login && { __typename: 'User', login: c.login } },
    parents: ({ first }: { first: number }) => ({ __typename: 'Commits', nodes: c.parents.slice(0, first).map((oid) => ({ __typename: 'Commit', oid })) }),
    status: c.statuses.length === 0 ? null : { __typename: 'Status', contexts: [...Map.groupBy(c.statuses, (s) => s.context).values()].map((s) => ({ __typename: 'StatusContext', ...s.at(-1)! })) },
    file: ({ path }: { path: string }) => {
      if (!(path in c.files)) throw new NotFound(`Could not resolve file for path '${path}'.`);
      return { __typename: 'TreeEntry', object: blob(c.files[path]!) };
    },
    history: ({ first, after, path }: { first: number; after?: string; path?: string }) => {
      if (first > 100) throw new Error('GraphQL: at most 100');
      const all = repo.log(c.oid, path);
      const from = after ? Number(after) : 0;
      return { __typename: 'History', nodes: all.slice(from, from + first).map((x) => commitNode(repo, x)), pageInfo: { __typename: 'PageInfo', hasNextPage: all.length > from + first, endCursor: String(from + first) } };
    },
  };
}
function repositoryNode(repo: FakeRepo): Node {
  const tip = (ref: string) => (ref.startsWith('refs/heads/') ? repo.commits.get(repo.branches[ref.slice(11)] ?? '') : undefined);
  return {
    __typename: 'Repository',
    ref: ({ qualifiedName }: { qualifiedName: string }) => { const c = tip(qualifiedName); return c ? { __typename: 'Ref', target: commitNode(repo, c) } : null; },
    object: ({ oid, expression }: { oid?: string; expression?: string }) => {
      if (oid) { const c = repo.commits.get(oid); return c ? commitNode(repo, c) : null; }
      const [ref, path] = expression!.split(':') as [string, string];
      const text = tip(ref)?.files[path];
      return text === undefined ? null : blob(text);
    },
  };
}

export class FakeGitHub {
  repos: Record<string, FakeRepo> = {};
  /** Every request, in order: "POST /graphql Versions", "GET /repos/…". */
  seen: string[] = [];
  busiest = 0;
  #open = 0;
  /** Answers instead of GitHub when it returns something. */
  instead: (what: string, body: any) => Response | undefined | Promise<Response | undefined> = () => undefined;

  repo(name: string): FakeRepo { return this.repos[name] ??= new FakeRepo(); }

  fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://api.github.com') throw new Error(`the server asked ${url.origin}`);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const what = `${init?.method} ${url.pathname}${body?.query ? ` ${/query (\w+)/.exec(body.query)?.[1]}` : ''}`;
    this.seen.push(what);
    this.busiest = Math.max(this.busiest, ++this.#open);
    try {
      await new Promise((done) => setImmediate(done));
      return await this.instead(what, body) ?? this.#answer(url, body);
    } finally { this.#open--; }
  };

  #answer(url: URL, body: any): Response {
    if (url.pathname === '/graphql') {
      const repository = ({ owner, name }: Record<string, string>) => {
        const repo = this.repos[`${owner}/${name}`];
        if (!repo) throw new NotFound(`Could not resolve to a Repository with the name '${owner}/${name}'.`);
        return repositoryNode(repo);
      };
      return Response.json(run({ __typename: 'Query', repository }, parse(body.query, body.variables)));
    }
    const [, name, older, newer] = /^\/repos\/([^/]+\/[^/]+)\/compare\/(\w+)\.\.\.(\w+)$/.exec(url.pathname) ?? [];
    const repo = this.repos[name ?? ''];
    if (!repo?.commits.has(older!) || !repo.commits.has(newer!)) return Response.json({ message: 'Not Found' }, { status: 404 });
    const [a, b] = [repo.log(older!), repo.log(newer!)];
    const ahead = b.filter((c) => !a.includes(c)).reverse();
    const behind = a.filter((c) => !b.includes(c)).length;
    return Response.json({
      status: ahead.length ? (behind ? 'diverged' : 'ahead') : behind ? 'behind' : 'identical', ahead_by: ahead.length, behind_by: behind, total_commits: ahead.length,
      commits: ahead.slice(0, Number(url.searchParams.get('per_page') ?? 30)).map((c) => ({ sha: c.oid, parents: c.parents.map((sha) => ({ sha })), author: c.login && { login: c.login }, commit: { message: c.message, author: { name: c.by, date: c.at }, committer: { name: 'GitHub', date: c.at } } })),
    });
  }
}
