// A small GitHub in memory: repositories with commits, branches and statuses, behind the `fetch` that the page and the function use.
// It runs the page's own GraphQL. A field that does not exist, or a value that is not sent, is an answer that never comes.
// It also plays the workflow that deploys, step by step, with the rules of docs/requirements.md, and the release workflow of an app.
import { createHash } from 'node:crypto';
import type { App, BoardConfig } from '../src/contract.ts';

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
  /** By name. One with a message is an object of its own that leads to the commit. */
  tags: Record<string, { oid: string; message?: true }> = {};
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
  const value = (t: string): unknown => {
    if (t === '{') { const found: Record<string, unknown> = {}; while (tokens[i] !== '}') { const key = take(); take(':'); found[key] = value(take()); } take(); return found; }
    if (/^[A-Z][A-Z_]+$/.test(t)) return t; // a word of an enum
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
    return Array.isArray(value) ? value.map((v, i) => {
      if (v instanceof NotFound) { errors.push({ type: 'NOT_FOUND', path: [...path, i], message: v.message }); return null; } // one that is gone does not spoil the others
      return shape(v, fields, [...path, i]);
    }) : pick(value as Node, fields, path);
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
    refs: ({ refPrefix, query = '', first, after, orderBy }: { refPrefix: string; query?: string; first: number; after?: string | null; orderBy: { field: string; direction: string } }) => {
      if (first > 100 || refPrefix !== 'refs/tags/' || orderBy.field !== 'TAG_COMMIT_DATE' || orderBy.direction !== 'DESC') throw new Error('GraphQL: not played');
      const at = (name: string) => repo.commits.get(repo.tags[name]!.oid)!.at;
      const all = Object.keys(repo.tags).filter((name) => name.includes(query)).sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
      const from = Number(after ?? 0);
      const commit = (name: string) => commitNode(repo, repo.commits.get(repo.tags[name]!.oid)!);
      return {
        __typename: 'RefConnection', pageInfo: { __typename: 'PageInfo', hasNextPage: all.length > from + first, endCursor: String(from + first) },
        nodes: all.slice(from, from + first).map((name) => ({ __typename: 'Ref', name, target: repo.tags[name]!.message ? { __typename: 'Tag', oid: 'f'.repeat(40), tagger: { __typename: 'GitActor', date: at(name) }, target: commit(name) } : commit(name) })),
      };
    },
    object: ({ oid, expression }: { oid?: string; expression?: string }) => {
      if (oid) { const c = repo.commits.get(oid); return c ? commitNode(repo, c) : null; }
      const colon = expression!.indexOf(':');
      const text = revision(expression!.slice(0, colon))?.files[expression!.slice(colon + 1)];
      return text === undefined ? null : blob(text);
    },
  };
}

export interface Person { id: number; login: string; name: string | null; /** Repositories that GitHub does not show them, and accounts whose installation it does not show. */ hidden: Set<string>; /** May read, and start nothing. */ readOnly?: true }

// ---- the release workflow
export interface FakeJob {
  id: number; name: string; status: 'queued' | 'in_progress' | 'completed'; conclusion: string | null; started_at: string | null; completed_at: string | null; steps: { name: string; status: string; conclusion: string | null; number: number }[];
  annotations: { annotation_level: string; title: string; message: string; path: string }[];
  /** What it wrote to production. */
  wrote?: string;
  /** With `slow`: what Argo CD reported by now. */
  told?: 'PENDING' | 'SUCCESS' | 'FAILURE';
}
export interface FakeRun {
  id: number; workflow: Workflow; branch: string; /** GITHUB_SHA */ sha: string; actor: Person; at: string; /** When its last try began. */ began: string; /** Its last change. */ updated: string; title: string; inputs: Record<string, string>;
  status: 'queued' | 'in_progress' | 'completed'; conclusion: string | null; attempt: number; jobs: FakeJob[]; list: { app: App; to: string }[]; /** Where it releases to. */ env: string;
}
interface Workflow { repo: string; file: string; blocked: string | undefined; apps: App[]; /** The ids of the board, in order. */ order: string[]; /** Where it releases to, when it has to be told. */ environments?: string[] | undefined; /** What it takes. A test can take one away. */ inputs: string[]; /** What stands before a number, for each app that needs one, and from where on. */ prefixes: Record<string, string>; before?: string | undefined; /** It is the release workflow of these apps, and deploys nothing. */ releases?: true }
/** The tag of an image, without quotes and without `sha-` before a commit. */
const tagIn = (text: string | undefined, image: string) => new RegExp(`- name: ${image}\\n  newTag: ["']?([^"'\\n]+)`).exec(text ?? '')?.[1]?.replace(/^sha-(?=[0-9a-f]{40}$)/, '');
const writeTag = (text: string, image: string, tag: string) => text.replace(new RegExp(`(- name: ${image}\\n  newTag: ).*`), `$1${tag}`);
/** Two ways to write a version: a commit can be cut to 7 characters, with or without `sha-`. Any other tag has to be the same. */
const same = (a: string, b: string) => {
  const [x, y] = [a.replace(/^sha-/, ''), b.replace(/^sha-/, '')];
  return a === b || (/^[0-9a-f]{7,40}$/.test(x) && /^[0-9a-f]{7,40}$/.test(y) && (x.startsWith(y) || y.startsWith(x)));
};
const written = (version: string) => (/^[0-9a-f]{40}$/.test(version) ? `sha-${version}` : version);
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
  workflows: Workflow[] = [];
  /** Oldest first. */
  runs: FakeRun[] = [];
  /** The body of every start that arrived, also of one that was refused. */
  dispatched: any[] = [];
  /** Apps whose next deployment fails, as Argo CD reports it. */
  failing = new Set<string>();
  /** Jobs whose script breaks: `plan`, or an app after it was written. */
  breaking = new Set<string>();
  /** What Argo CD does is a step of its own each time, as on a real release: written, syncing, the result, and then the job ends. */
  slow = false;
  /** Argo CD says nothing, and the workflow gives up. */
  silent = false;
  /** The start arrives, and its answer does not. */
  losesAnswers = false;
  /** Old names of repositories. GitHub leads from there to the new one. */
  renamed: Record<string, string> = {};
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

  /** The workflows that a board names, for the apps it releases with them. */
  serve({ targets, apps, environments, release }: BoardConfig) {
    const order = environments.map((e) => e.id);
    const released = release ? apps.filter((a) => a.release !== null && a.target && targets[a.target]?.type === 'pin') : [];
    const prefixes = Object.fromEntries(released.map((a) => [a.id, a.tagPrefix ?? 'v']));
    this.workflows = Object.entries(targets).flatMap(([id, t]): Workflow[] => (t.type === 'pin' ? [{ prefixes, before: release?.before, environments: t.environments,
      repo: t.repo, file: t.workflow, blocked: t.blocked, order, apps: apps.filter((a) => a.target === id), inputs: ['several', 'in_order', 'seen', 'block', 'app', 'action', 'version', 'dry_run', ...(t.environments ? ['environment'] : [])],
    }] : []));
    for (const [repo, mine] of Map.groupBy(released, (a) => a.repo)) this.workflows.push({ repo, file: release!.workflow, blocked: undefined, order, apps: mine, inputs: ['app', 'sha'], prefixes, releases: true });
  }
  /** Starts it as the page or a person in GitHub does. */
  dispatch(name: string, file: string, body: any, actor: Person): Response {
    const no = (status: number, message: string) => Response.json({ message, documentation_url: 'https://docs.github.com/rest', status: String(status) }, { status });
    this.dispatched.push(body);
    if ((this.installations as any[])[0]?.permissions.actions !== 'write') return no(403, 'Resource not accessible by integration');
    if (actor.readOnly) return no(403, 'Must have admin rights to Repository.');
    const workflow = this.workflows.find((w) => w.repo === name && w.file === file);
    if (!workflow) return no(404, 'Not Found');
    const { ref, inputs = {}, ...rest } = body;
    const sha = this.repo(name).branches[ref];
    if (!sha) return no(422, `No ref found for: ${ref}`);
    if (Object.keys(rest).length) return no(422, 'Invalid request.');
    const strange = Object.keys(inputs).filter((i) => !workflow.inputs.includes(i));
    if (strange.length) return no(422, `Unexpected inputs provided: ${JSON.stringify(strange)}`);
    if (!workflow.apps.some((a) => a.id === inputs.app)) return no(422, "Provided value for input 'app' not in the list of allowed values");
    if (Object.values(inputs).some((v) => typeof v !== 'string')) return no(422, 'Invalid request.');
    const title = workflow.releases ? `Release ${inputs.app}@${inputs.sha}` : `${inputs.dry_run === 'true' ? 'Show' : 'Release'} ${inputs.several || `${inputs.app}: ${inputs.action || 'what test runs'}`}${workflow.environments ? `: ${inputs.environment ?? ''}` : ''}`;
    const id = 1001 + this.runs.length;
    this.runs.push({ id, workflow, branch: ref, sha, actor, at: iso(this.now()), began: iso(this.now()), updated: iso(this.now()), title, inputs, status: 'queued', conclusion: null, attempt: 1, jobs: [], list: [], env: workflow.environments ? inputs.environment ?? '' : workflow.order.at(-1)! });
    return Response.json({ workflow_run_id: id, run_url: `https://api.github.com/repos/${name}/actions/runs/${id}`, html_url: `https://github.com/${name}/actions/runs/${id}` });
  }
  #file(run: FakeRun, app: App, env: 'test' | 'prod', at = this.repo(run.workflow.repo).branches[run.branch]!) {
    const source = app.versions[(env === 'prod' ? run.env : this.#gate(run, app)) ?? ''];
    return source && { ...source, text: this.repo(run.workflow.repo).commits.get(at)?.files[source.file], tag: tagIn(this.repo(run.workflow.repo).commits.get(at)?.files[source.file], source.image) };
  }
  /** The environment of this app before the one of the run. */
  #gate(run: FakeRun, app: App) { const mine = run.workflow.order.filter((env) => app.versions[env]); return mine[mine.indexOf(run.env) - 1]; }
  /** The job `plan`: why the whole list is refused, or what goes out. */
  #plan(run: FakeRun): string[] {
    const { inputs, workflow } = run;
    const infra = this.repo(workflow.repo);
    const no: string[] = [];
    if (workflow.environments && !workflow.environments.includes(run.env)) return [`Refused: environment: "${run.env}" is not one that this workflow releases to`];
    const list = (text: string, input: string) => text.split(', ').flatMap((entry) => {
      const [, id, version] = /^([A-Za-z0-9][A-Za-z0-9._-]*)@([A-Za-z0-9_][A-Za-z0-9._-]{0,127})$/.exec(entry) ?? [];
      if (!id) no.push(`Refused: ${input}: "${entry}" is not app@version`);
      return id ? [{ id, version: version! }] : [];
    });
    const wanted = inputs.several ? list(inputs.several, 'several') : [{ id: inputs.app!, version: this.#file(run, workflow.apps.find((a) => a.id === inputs.app)!, 'test', run.sha)!.tag! }];
    if (new Set(wanted.map((w) => w.id)).size < wanted.length) no.push('Refused: several: an app is there twice');
    if (inputs.block && wanted.length > 1) no.push('Refused: block: only with one app');
    const seen = inputs.seen ? list(inputs.seen, 'seen') : null;
    if (seen && [...seen.map((s) => s.id)].sort().join() !== wanted.map((w) => w.id).sort().join()) no.push('Refused: seen: it needs every app of the list exactly once, and no other');
    run.list = [];
    for (const { id, version } of wanted) {
      const app = workflow.apps.find((a) => a.id === id);
      if (!app) { no.push(`Refused: ${id} is not an app of this workflow`); continue; }
      const found = [...this.repo(app.repo).commits.keys()].filter((oid) => same(oid, version));
      if (found.length !== 1) { no.push(`Refused: ${id}: there is no image of ${version}`); continue; }
      const to = found[0]!;
      run.list.push({ app, to });
      const [then, now] = [this.#file(run, app, 'prod', run.sha)!.tag!, this.#file(run, app, 'prod')!.tag!];
      if (now === to) continue; // it only reports the result
      const saw = seen?.find((s) => s.id === id)?.version;
      if (saw && !same(saw, then)) no.push(`Refused: ${id} changed on ${run.env} since you looked: you saw ${saw}, ${run.env} now runs ${written(then)}. Look again`);
      else if (then !== now) no.push(`Refused: ${id} changed on ${run.env} since this run started: it runs ${written(now)}. Look again`);
      const gate = this.#gate(run, app);
      const good = (env = '') => { const at = app.versions[env]; return at && [...infra.commits.values()].some((c) => tagIn(c.files[at.file], at.image) === to && c.statuses.some((s) => s.context === `argocd/${env}/${id}` && s.state === 'SUCCESS')); };
      if (app.gate !== 'none' && !good(gate) && !good(run.env)) no.push(`Refused: ${id}: ${written(to)} did not run on ${gate}`);
      const entry = workflow.blocked && new RegExp(`app: ${id}\\n  version: (\\S+)`).exec(infra.commits.get(infra.branches[run.branch]!)!.files[workflow.blocked] ?? '')?.[1];
      if (entry && same(entry, to)) no.push(`Refused: ${id}: ${written(to)} is blocked`);
    }
    return no;
  }
  /** Every run that has not ended goes one step on, the oldest first. */
  step(times = 1, some = this.runs) {
    for (; times > 0; times--) for (const run of some) if (run.status !== 'completed') this.#step(run);
  }
  /** Until nothing runs any more. */
  finish(some = this.runs) { while (some.some((r) => r.status !== 'completed')) this.step(1, some); }
  /** Somebody presses "Re-run failed jobs". */
  rerun(run: FakeRun) {
    run.attempt++;
    run.began = run.updated = iso(this.now());
    [run.status, run.conclusion] = ['in_progress', null];
    run.jobs = run.jobs.map((j) => (j.conclusion === 'success' ? j : { ...this.#job(j.name) }));
  }
  /** Somebody presses "Cancel workflow". */
  cancel(run: FakeRun) {
    for (const job of run.jobs) if (job.status !== 'completed') this.#end(job, 'cancelled');
    [run.status, run.conclusion, run.updated] = ['completed', 'cancelled', iso(this.now())];
  }
  #job(name: string): FakeJob { return { id: ++this.#jobs + 5000, name, status: 'queued', conclusion: null, started_at: null, completed_at: null, steps: [], annotations: [] }; }
  #jobs = 0;
  #begin(job: FakeJob) { job.status = 'in_progress'; job.started_at = iso(this.now()); job.steps = [{ name: 'Set up job', status: 'completed', conclusion: 'success', number: 1 }, { name: job.name, status: 'in_progress', conclusion: null, number: 2 }]; }
  #end(job: FakeJob, conclusion: string, messages: string[] = []) {
    [job.status, job.conclusion, job.completed_at] = ['completed', conclusion, iso(this.now())];
    for (const s of job.steps) if (s.status !== 'completed') [s.status, s.conclusion] = ['completed', conclusion];
    // The order is not promised, so the empty one comes first.
    if (conclusion === 'failure') job.annotations = ['Process completed with exit code 1.', ...messages].map((message) => ({ annotation_level: 'failure', title: '', message, path: '.github' }));
  }
  /** The number on a commit, for this app. */
  numberOf(app: App, prefix: string, oid: string) { return Object.entries(this.repo(app.repo).tags).find(([name, tag]) => tag.oid === oid && name.startsWith(prefix) && /^\d+\.\d+\.\d+$/.test(name.slice(prefix.length)))?.[0]; }
  /** The release workflow counts the last number up, and makes the tag last. */
  #release(run: FakeRun) {
    const app = run.workflow.apps.find((a) => a.id === run.inputs.app)!;
    const [repo, prefix, sha] = [this.repo(app.repo), run.workflow.prefixes[app.id]!, run.inputs.sha!];
    const good = !this.failing.delete(`release ${app.id}`) && repo.commits.has(sha);
    if (good && !this.numberOf(app, prefix, sha)) {
      const last = Object.keys(repo.tags).filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length).split('.').map(Number)).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!).at(-1) ?? [1, 0, -1];
      repo.tags[`${prefix}${last[0]}.${last[1]}.${last[2]! + 1}`] = { oid: sha };
    }
    [run.status, run.conclusion, run.updated] = ['completed', good ? 'success' : 'failure', iso(this.now())];
  }
  #step(run: FakeRun) {
    const infra = this.repo(run.workflow.repo);
    if (run.workflow.releases && run.status === 'in_progress') return this.#release(run);
    [run.status, run.updated] = ['in_progress', iso(this.now())];
    if (run.workflow.releases) return;
    const plan = run.jobs[0] ?? (run.jobs = [this.#job('plan')])[0]!;
    if (plan.status === 'queued') return this.#begin(plan);
    if (plan.status === 'in_progress') {
      const no = this.breaking.delete('plan') ? ['BROKEN: TypeError in plan, line 877 of release-prod.py. Nothing was released. The log says more'] : this.#plan(run);
      this.#end(plan, no.length ? 'failure' : 'success', no);
      if (no.length || run.inputs.dry_run === 'true') {
        const skipped = this.#job('matrix.release.app'); // the raw name: the matrix was never made
        this.#end(skipped, 'skipped');
        run.jobs.push(skipped);
        [run.status, run.conclusion] = ['completed', no.length ? 'failure' : 'success'];
      } else run.jobs.push(...run.list.map(({ app }) => this.#job(app.id)));
      return;
    }
    const open = () => run.jobs.filter((j) => j.status !== 'completed');
    for (const job of run.inputs.in_order === 'true' ? open().slice(0, 1) : open()) {
      if (job.status === 'queued') { this.#begin(job); continue; }
      const { app, to } = run.list.find((i) => i.app.id === job.name)!;
      const context = `argocd/${run.env}/${app.id}`;
      const at = iso(this.now());
      const { order, before = '' } = run.workflow;
      const prefix = order.indexOf(run.env) >= order.indexOf(before) ? run.workflow.prefixes[app.id] : undefined;
      if (!job.wrote && prefix && !this.numberOf(app, prefix, to) && this.#file(run, app, 'prod')!.tag !== to && !run.workflow.apps.some((a) => a.id === app.id && [...infra.commits.values()].some((c) => tagIn(c.files[a.versions[run.env]!.file], a.versions[run.env]!.image) === to))) {
        // The gate: it waits for the tag while the release runs, and writes nothing without it.
        if (this.runs.some((r) => r.workflow.releases && r.status !== 'completed' && r.inputs.sha === to && r.workflow.prefixes[r.inputs.app!] === prefix)) continue;
        this.#end(job, 'failure', [`Refused: ${app.id}: ${written(to)} has no number, and no release of it is running. Nothing was deployed`]);
        continue;
      }
      if (!job.wrote) {
        const [then, now] = [this.#file(run, app, 'prod', run.sha)!, this.#file(run, app, 'prod')!];
        if (now.tag === to) { this.#end(job, 'success'); continue; } // already there: it writes nothing
        if (now.tag !== then.tag) { this.#end(job, 'failure', [`Refused: ${app.id} changed on ${run.env} since this run started: it runs ${written(now.tag!)}. Look again`]); continue; }
        const { blocked } = run.workflow;
        const block = run.inputs.block && blocked ? { [blocked]: `blocked:\n- app: ${app.id}\n  version: ${written(now.tag!)}\n  reason: ${JSON.stringify(run.inputs.block)}\n  by: ${run.actor.login}\n` } : {};
        job.wrote = infra.commit({ branch: run.branch, at, message: `Release ${app.id}\n\nReleased-by: ${run.actor.login}`, by: 'releaseship[bot]', files: { [now.file]: writeTag(now.text!, now.image, written(to)), ...block } });
        if (!this.slow) infra.status(job.wrote, context, 'PENDING', at);
        continue;
      }
      if (this.silent) { this.#end(job, 'failure', [`${app.id} is UNKNOWN: Argo CD reported nothing in 20 minutes`]); continue; }
      if (this.slow && job.told !== 'SUCCESS' && job.told !== 'FAILURE') {
        job.told = !job.told ? 'PENDING' : this.failing.has(app.id) ? 'FAILURE' : 'SUCCESS';
        infra.status(job.wrote, context, job.told, at);
        continue;
      }
      if (this.breaking.delete(app.id)) {
        this.#end(job, 'failure', ['BROKEN: KeyError in release, line 912 of release-prod.py. Look at Argo CD: it may be released. The log says more']);
        if (run.inputs.in_order === 'true') for (const rest of open()) this.#end(rest, 'cancelled');
        continue;
      }
      const bad = this.failing.delete(app.id);
      if (!this.slow) infra.status(job.wrote, context, bad ? 'FAILURE' : 'SUCCESS', at);
      this.#end(job, bad ? 'failure' : 'success', bad ? [`${app.id} FAILED: Argo CD reports a failure for ${written(to)}`] : []);
      if (bad && run.inputs.in_order === 'true') for (const rest of open()) this.#end(rest, 'cancelled'); // fail-fast
    }
    if (open().length === 0) [run.status, run.conclusion] = ['completed', run.jobs.every((j) => j.conclusion === 'success') ? 'success' : 'failure'];
  }
  /** What GitHub tells about runs. The shape is the one of test/fixtures/runs.json. */
  #aboutRuns(name: string, rest: string, asked: URLSearchParams): Response | undefined {
    const here = `https://github.com/${name}/actions/runs`;
    const tell = (r: FakeRun) => ({
      id: r.id, name: r.title, display_title: r.title, event: 'workflow_dispatch', status: r.status, conclusion: r.conclusion, head_branch: r.branch, head_sha: r.sha, run_number: r.id - 1000, run_attempt: r.attempt,
      created_at: r.at, updated_at: r.updated, run_started_at: r.began, html_url: `${here}/${r.id}`, path: `.github/workflows/${r.workflow.file}`, workflow_id: 1, actor: { id: r.actor.id, login: r.actor.login },
    });
    const mine = this.runs.filter((r) => r.workflow.repo === name);
    const [, file] = /^actions\/workflows\/([^/]+)\/runs$/.exec(rest) ?? [];
    if (file) {
      if (!this.workflows.some((w) => w.repo === name && w.file === file)) return undefined;
      const found = mine.filter((r) => r.workflow.file === file && (!asked.has('branch') || r.branch === asked.get('branch')) && asked.get('event') === 'workflow_dispatch').reverse();
      return Response.json({ total_count: found.length, workflow_runs: found.slice(0, Number(asked.get('per_page') ?? 30)).map(tell) });
    }
    const [, id, jobs] = /^actions\/runs\/(\d+)(\/jobs)?$/.exec(rest) ?? [];
    const run = mine.find((r) => String(r.id) === id);
    if (run && !jobs) return Response.json(tell(run));
    if (run) return Response.json({ total_count: run.jobs.length, jobs: run.jobs.map(({ annotations: _, wrote: __, told: ___, ...j }) => ({ ...j, html_url: `${here}/${run.id}/job/${j.id}`, check_run_url: `https://api.github.com/repos/${name}/check-runs/${j.id}`, run_attempt: run.attempt, head_sha: run.sha })) });
    const job = mine.flatMap((r) => r.jobs).find((j) => rest === `check-runs/${j.id}/annotations`);
    if (!job) return undefined;
    return (this.installations as any[])[0]?.permissions.checks ? Response.json(job.annotations) : Response.json({ message: 'Resource not accessible by integration' }, { status: 403 });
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
      const answer = this.#answer(url, init, body);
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

  #answer(url: URL, init: RequestInit | undefined, body: any): Response {
    const method = init?.method;
    const authorization = new Headers(init?.headers).get('authorization') ?? '';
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
    const { page: number = '1', per_page: size = '30' } = Object.fromEntries(url.searchParams);
    const page = <T>(all: T[]) => all.slice((Number(number) - 1) * Math.min(Number(size), 100), Number(number) * Math.min(Number(size), 100));
    const installed = (this.installations as any[]).filter((i) => !person.hidden.has(i.account.login));
    if (url.pathname === '/user/installations') return app ? Response.json({ total_count: installed.length, installations: page(installed) }) : Response.json({ message: 'You must authenticate with an access token authorized to a GitHub App' }, { status: 403 });
    const [, installation] = /^\/user\/installations\/(\d+)\/repositories$/.exec(url.pathname) ?? [];
    if (installation) {
      const mine = installed.find((i) => String(i.id) === installation);
      if (!mine || mine.suspended_at) return Response.json({ message: 'Not Found' }, { status: 404 });
      const all = Object.keys(this.repos).filter((name) => name.split('/')[0] === mine.account.login && !person.hidden.has(name));
      return Response.json({ total_count: all.length, repositories: page(all).map((name) => ({ id: 1, node_id: `R_${name}`, name: name.split('/')[1], full_name: name, private: true, description: 'must not be kept', owner: mine.account })) });
    }
    if (url.pathname === '/graphql') {
      const repository = ({ owner, name, followRenames = true }: Record<string, any>) => {
        const repo = repoOf(followRenames && this.renamed[`${owner}/${name}`] || `${owner}/${name}`);
        if (!repo) throw new NotFound(`Could not resolve to a Repository with the name '${owner}/${name}'.`);
        return repositoryNode(repo);
      };
      const nodes = ({ ids }: Record<string, any>) => {
        if (ids.length > 100) throw new Error('GraphQL: at most 100');
        return ids.map((id: string) => { const repo = repoOf(id.slice(2)); return repo ? repositoryNode(repo) : new NotFound(`Could not resolve to a node with the global id of '${id}'`); });
      };
      return Response.json(run({ __typename: 'Query', repository, nodes }, parse(body.query, body.variables)));
    }
    const about = /^\/repos\/([^/]+\/[^/]+)$/.exec(url.pathname)?.[1];
    if (about && repoOf(this.renamed[about] ?? about)) return Response.json({ id: 1, full_name: this.renamed[about] ?? about, default_branch: this.repos[this.renamed[about] ?? about]!.defaultBranch });
    const [, asked = '', rest = ''] = /^\/repos\/([^/]+\/[^/]+)\/(.*)$/.exec(url.pathname) ?? [];
    if (this.renamed[asked] && init?.redirect === 'manual') return new Response(null, { status: 307, headers: { location: `https://api.github.com/repositories/1/${rest}` } });
    const actual = this.renamed[asked] ?? asked;
    if (repoOf(actual)) {
      const [, file] = /^actions\/workflows\/([^/]+)\/dispatches$/.exec(rest) ?? [];
      if (file && method === 'POST') {
        const answer = this.dispatch(actual, file, body, person);
        if (this.losesAnswers) throw new TypeError('fetch failed');
        return answer;
      }
      const found = this.#aboutRuns(actual, rest, url.searchParams);
      if (found) return found;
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

/** Holds the answers of these kinds back. A test lets them go, or fail, one by one, the oldest of a kind first. */
export function holdBack(github: FakeGitHub, which: RegExp) {
  let hold = which;
  const held: { what: string; end: (answer: Response | undefined) => void }[] = [];
  const { instead } = github;
  github.instead = async (what, body) => (hold.test(what) ? await new Promise<Response | undefined>((end) => { held.push({ what, end }); }) : undefined) ?? instead(what, body);
  const end = (kind: RegExp, answer?: Response) => { const n = held.findIndex((h) => kind.test(h.what)); if (n >= 0) held.splice(n, 1)[0]!.end(answer); };
  return {
    waiting: () => held.map((h) => h.what),
    /** Other kinds from now on. What is held already stays. */
    hold: (kinds: RegExp) => { hold = kinds; },
    go: (kind: RegExp) => end(kind),
    fail: (kind: RegExp) => end(kind, new Response('', { status: 502 })),
  };
}
