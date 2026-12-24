// A small GitHub in memory: repositories with commits, branches and statuses, behind the `fetch` that the page and the function use.
// It runs the page's own GraphQL. A field that does not exist, or a value that is not sent, is an answer that never comes.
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
  defaultBranch = 'main';
  /** The newest commit of each pull request. Anybody can open one from a fork, and GitHub finds its commits in this repository too. */
  pulls: Record<number, string> = {};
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
  /** At most this many commits in one answer, so that a test reaches the end of one with a short history. */
  page = 100;
  #contents = new Map<string, string>();
  /** What a commit has below a path. */
  #content(oid: string, path: string): string {
    const key = `${oid} ${path}`;
    if (!this.#contents.has(key)) this.#contents.set(key, JSON.stringify(Object.entries(this.commits.get(oid)?.files ?? {}).filter(([file]) => inside(path, file)).sort()));
    return this.#contents.get(key)!;
  }
  /**
   * A commit and everything before it, in the order of `git log`: always the newest of those whose child was shown, and of
   * equal ones the first that was found. With a path only what changed it, and as Git does it: where a parent has the
   * same content, only that parent is followed. So a commit can be missing although it is in the history.
   */
  log(oid: string, path?: string): FakeCommit[] {
    const found: FakeCommit[] = [];
    const seen = new Set([oid]);
    const todo = [this.commits.get(oid)!];
    for (let commit; (commit = todo.shift());) {
      const mine = commit.oid;
      const same = path === undefined ? undefined : commit.parents.find((parent) => this.#content(parent, path) === this.#content(mine, path));
      if (!same && (path === undefined || commit.parents.length || this.#content(mine, path) !== '[]')) found.push(commit);
      for (const parent of same ? [same] : commit.parents) {
        const next = this.commits.get(parent);
        if (!next || seen.has(parent)) continue;
        seen.add(parent);
        const older = todo.findIndex((c) => c.at < next.at);
        todo.splice(older < 0 ? todo.length : older, 0, next);
      }
    }
    return found;
  }
}
const iso = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');

// ---- GraphQL: just enough of the language, and the fields the page may use
type Field = { alias: string; name: string; args: Record<string, unknown>; fields: Selection[] | null };
type Selection = Field | { on: string; fields: Selection[] };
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
        take('on');
        list.push({ on: take(), fields: selections() });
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
  take('query');
  take();
  if (tokens[i] === '(') while (take() !== ')') {
    if (!tokens[i]!.startsWith('$')) continue;
    declared.add(tokens[i]!);
    if (tokens[i + 3] === '!' && variables[tokens[i]!.slice(1)] == null) throw new Error(`GraphQL: ${tokens[i]} is missing`);
  }
  return selections();
}

type Node = Record<string, unknown> & { __typename: string };
function run(root: Node, main: Selection[]) {
  const errors: Problem[] = [];
  const pick = (node: Node, fields: Selection[], path: (string | number)[]): Record<string, unknown> => Object.assign({}, ...fields.map((f) => {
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

/** At the end of a file: GitHub says that it gave only a part. */
export const TOO_LONG = '# and so on\n';
const blob = (text: string): Node => ({ __typename: 'Blob', text, isTruncated: text.endsWith(TOO_LONG) });
/** GitHub cuts a long first line, and the rest of it begins the body. */
function split(message: string): { messageHeadline: string; messageBody: string } {
  const [first = '', ...rest] = message.split('\n');
  const body = rest.join('\n').trim();
  return first.length > 72 ? { messageHeadline: `${first.slice(0, 69)}…`, messageBody: `…${first.slice(69)}\n\n${body}`.trim() } : { messageHeadline: first, messageBody: body };
}
function commitNode(repo: FakeRepo, c: FakeCommit): Node {
  return {
    __typename: 'Commit', oid: c.oid, committedDate: c.at, message: c.message, ...split(c.message),
    author: { __typename: 'GitActor', name: c.by, user: c.login && { __typename: 'User', login: c.login } },
    parents: ({ first }: { first: number }) => ({ __typename: 'Commits', totalCount: c.parents.length, nodes: c.parents.slice(0, first).map((oid) => ({ __typename: 'Commit', oid })) }),
    status: c.statuses.length === 0 ? null : { __typename: 'Status', contexts: [...Map.groupBy(c.statuses, (s) => s.context).values()].map((s) => ({ __typename: 'StatusContext', ...s.at(-1)! })) },
    file: ({ path }: { path: string }) => {
      if (!(path in c.files)) throw new NotFound(`Could not resolve file for path '${path}'.`);
      return { __typename: 'TreeEntry', object: blob(c.files[path]!) };
    },
    history: ({ first, after, path }: { first?: number; after?: string; path?: string }) => {
      if (first! > 100) throw new Error('GraphQL: at most 100');
      const all = repo.log(c.oid, path);
      const from = after ? Number(after) : 0;
      const to = from + Math.min(first ?? 0, repo.page);
      return { __typename: 'History', totalCount: all.length, nodes: all.slice(from, to).map((x) => commitNode(repo, x)), pageInfo: { __typename: 'PageInfo', hasNextPage: all.length > to, endCursor: String(to) } };
    },
  };
}
function repositoryNode(repo: FakeRepo): Node {
  const tip = (ref: string) => (ref.startsWith('refs/heads/') ? repo.commits.get(repo.branches[ref.slice(11)] ?? '') : undefined);
  /** Like `git rev-parse`: more than a branch. */
  const revision = (text: string): FakeCommit | undefined => {
    const [, ref = '', back = '0'] = /^(.*?)(?:~(\d+))?$/s.exec(text)!;
    const described = /-\d+-g([0-9a-f]{4,40})$/.exec(ref)?.[1]; // as `git describe` writes a commit, whatever stands before it
    let commit = ref === 'HEAD' ? tip(`refs/heads/${repo.defaultBranch}`)
      : tip(ref) ?? tip(`refs/heads/${ref}`) ?? repo.commits.get(ref) ?? repo.commits.get(repo.pulls[Number(/^refs\/pull\/(\d+)\/head$/.exec(ref)?.[1])] ?? '')
        ?? (described ? [...repo.commits.values()].find((c) => c.oid.startsWith(described)) : undefined);
    for (let n = Number(back); n > 0; n--) commit = repo.commits.get(commit?.parents[0] ?? '');
    return commit;
  };
  return {
    __typename: 'Repository',
    ref: ({ qualifiedName }: { qualifiedName: string }) => { const c = tip(qualifiedName); return c ? { __typename: 'Ref', target: commitNode(repo, c) } : null; },
    defaultBranchRef: () => { const c = tip(`refs/heads/${repo.defaultBranch}`); return c ? { __typename: 'Ref', target: commitNode(repo, c) } : null; },
    object: ({ oid, expression }: { oid?: string; expression?: string }) => {
      if (oid) { const c = repo.commits.get(oid); return c ? commitNode(repo, c) : null; }
      const colon = expression!.indexOf(':');
      const text = revision(expression!.slice(0, colon))?.files[expression!.slice(colon + 1)];
      return text === undefined ? null : blob(text);
    },
  };
}

export interface Person { id: number; login: string; name: string | null; /** Repositories that GitHub does not show them. */ hidden: Set<string> }
/** The invented App. Everything secret here contains "must_not_leak", so that a test can search for it. */
export const CLIENT = { id: 'Iv23harborshop', secret: 'secret_must_not_leak' };
const HOURS_8 = 28_800;

export class FakeGitHub {
  repos: Record<string, FakeRepo> = {};
  /** Mona is also who `gh` is signed in as. */
  people: Record<string, Person> = { mona: { id: 1, login: 'mona', name: 'Mona Lisa', hidden: new Set() }, hubert: { id: 2, login: 'hubert', name: null, hidden: new Set() } };
  installations: unknown[] = [{ id: 7, account: { login: 'harbor-shop' }, suspended_at: null, permissions: { contents: 'read', statuses: 'read', checks: 'read', actions: 'write', metadata: 'read' } }];
  /** The callback addresses of the App. */
  callbacks: string[] = [];
  now: () => number = Date.now;
  /** Tokens that work, by their text. */
  tokens = new Map<string, { person: Person; until: number }>();
  /** What a person may still ask, for each of the two counters, and when both start again. */
  left = { core: 5000, graphql: 5000 };
  resets = Infinity;
  /** Every request, in order: "POST /graphql Versions", "GET /repos/…". */
  seen: string[] = [];
  busiest = 0;
  #open = 0;
  #codes = new Map<string, { person: Person; challenge: string | null; until: number }>();
  #made = 0;
  /** Answers instead of GitHub when it returns something. */
  instead: (what: string, body: any) => Response | undefined | Promise<Response | undefined> = () => undefined;

  repo(name: string): FakeRepo { return this.repos[name] ??= new FakeRepo(); }

  /** Somebody opens the address of a sign-in and allows it, or cancels when it is nobody. The address their browser is sent to. */
  authorize(address: string, login: string | null): string {
    const { origin, pathname, searchParams: asked } = new URL(address);
    if (`${origin}${pathname}` !== 'https://github.com/login/oauth/authorize' || asked.get('client_id') !== CLIENT.id) throw new Error('GitHub shows a 404');
    const redirect = asked.get('redirect_uri')!;
    const back = (to: string, answer: Record<string, string>) => `${to}?${new URLSearchParams({ ...answer, state: asked.get('state') ?? '' })}`;
    if (!this.callbacks.includes(redirect)) return back(this.callbacks[0]!, { error: 'redirect_uri_mismatch', error_description: 'The redirect_uri is not associated with this application.' });
    if (login === null) return back(redirect, { error: 'access_denied', error_description: 'The user has denied your application access.' });
    const code = `code_must_not_leak_${++this.#made}`;
    this.#codes.set(code, { person: this.people[login]!, challenge: asked.get('code_challenge_method') === 'S256' ? asked.get('code_challenge') : null, until: this.now() + 600_000 });
    return back(redirect, { code });
  }

  fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const signIn = `${url.origin}${url.pathname}` === 'https://github.com/login/oauth/access_token';
    if (url.origin !== 'https://api.github.com' && !signIn) throw new Error(`somebody asked ${url.origin}`);
    const body = signIn ? Object.fromEntries(new URLSearchParams(String(init?.body))) : init?.body ? JSON.parse(String(init.body)) : undefined;
    const what = `${init?.method} ${url.pathname}${body?.query ? ` ${/query (\w+)/.exec(body.query)?.[1]}` : ''}`;
    this.seen.push(what);
    this.busiest = Math.max(this.busiest, ++this.#open);
    try {
      await new Promise((done) => setImmediate(done));
      const other = await this.instead(what, body);
      if (other || signIn) return other ?? this.#exchange(body, new Headers(init?.headers));
      const answer = this.#answer(url, init?.method, body, new Headers(init?.headers).get('authorization') ?? '');
      const resource = url.pathname === '/graphql' ? 'graphql' : 'core';
      for (const [name, value] of Object.entries({ resource, remaining: --this.left[resource], reset: this.resets / 1000 })) answer.headers.set(`x-ratelimit-${name}`, String(value));
      return answer;
    } finally { this.#open--; }
  };

  #exchange(body: Record<string, string>, headers: Headers): Response {
    if (headers.get('accept') !== 'application/json') return new Response('error=not_json');
    if (!headers.has('user-agent')) return new Response('Request forbidden by administrative rules.', { status: 403 });
    const refuse = (error: string) => Response.json({ error, error_description: `about ${JSON.stringify(body)}` }); // with status 200, as GitHub does
    if (body.client_id !== CLIENT.id || body.client_secret !== CLIENT.secret) return refuse('incorrect_client_credentials');
    const found = this.#codes.get(body.code!);
    // Any address of the App will do: GitHub does not promise that it has to be the one of this sign-in.
    if (!this.callbacks.includes(body.redirect_uri!)) return refuse('redirect_uri_mismatch');
    const proof = createHash('sha256').update(body.code_verifier ?? '').digest('base64url');
    if (!found || found.until <= this.now() || (found.challenge !== null && found.challenge !== proof)) return refuse('bad_verification_code');
    this.#codes.delete(body.code!);
    const token = `ghu_must_not_leak_${++this.#made}`;
    this.tokens.set(token, { person: found.person, until: this.now() + HOURS_8 * 1000 });
    return Response.json({ access_token: token, expires_in: HOURS_8, refresh_token: `ghr_must_not_leak_${this.#made}`, refresh_token_expires_in: 15_897_600, scope: '', token_type: 'bearer' });
  }

  #answer(url: URL, method: string | undefined, body: any, authorization: string): Response {
    if (method === 'DELETE' && url.pathname === `/applications/${CLIENT.id}/token`) {
      if (authorization !== `Basic ${btoa(`${CLIENT.id}:${CLIENT.secret}`)}`) return Response.json({ message: 'Bad credentials' }, { status: 401 });
      return this.tokens.delete(body.access_token) ? new Response(null, { status: 204 }) : Response.json({ message: 'Not Found' }, { status: 404 });
    }
    const token = authorization.replace('Bearer ', '');
    const mine = this.tokens.get(token);
    const app = token.startsWith('ghu_'); // any other token is the one of `gh`
    if (app && (!mine || mine.until <= this.now())) return Response.json({ message: 'Bad credentials' }, { status: 401 });
    const person = mine?.person ?? this.people.mona!;
    const repoOf = (name: string) => (person.hidden.has(name) ? undefined : this.repos[name]);
    if (url.pathname === '/user') return Response.json({ id: person.id, login: person.login, name: person.name });
    if (url.pathname === '/user/installations') return app ? Response.json({ total_count: this.installations.length, installations: this.installations }) : Response.json({ message: 'You must authenticate with an access token authorized to a GitHub App' }, { status: 403 });
    if (url.pathname === '/graphql') {
      const repository = ({ owner, name }: Record<string, string>) => {
        const repo = repoOf(`${owner}/${name}`);
        if (!repo) throw new NotFound(`Could not resolve to a Repository with the name '${owner}/${name}'.`);
        return repositoryNode(repo);
      };
      return Response.json(run({ __typename: 'Query', repository }, parse(body.query, body.variables)));
    }
    const [, name, older, newer] = /^\/repos\/([^/]+\/[^/]+)\/compare\/(\w+)\.\.\.(\w+)$/.exec(url.pathname) ?? [];
    const repo = repoOf(name ?? '');
    if (!repo?.commits.has(older!) || !repo.commits.has(newer!)) return Response.json({ message: 'Not Found' }, { status: 404 });
    const [a, b] = [repo.log(older!), repo.log(newer!)];
    const [inA, inB] = [new Set(a), new Set(b)];
    const ahead = b.filter((c) => !inA.has(c)).reverse();
    const behind = a.filter((c) => !inB.has(c)).length;
    return Response.json({
      status: ahead.length ? (behind ? 'diverged' : 'ahead') : behind ? 'behind' : 'identical', ahead_by: ahead.length, behind_by: behind, total_commits: ahead.length,
      commits: ahead.slice(0, Number(url.searchParams.get('per_page') ?? 30)).map((c) => ({ sha: c.oid, parents: c.parents.map((sha) => ({ sha })), author: c.login && { login: c.login }, commit: { message: c.message, author: { name: c.by, date: c.at }, committer: { name: 'GitHub', date: c.at } } })),
    });
  }
}
