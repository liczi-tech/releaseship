// The board's data. The page reads GitHub by itself, every minute while somebody looks at it, and less often when few requests are left.
// What was read is in memory only, for one person and one board: signing out drops it, and so does every page load. Only the list of boards
// is also kept in the browser (kept.ts).
import { Refused, type AppId, type BoardConfig, type BoardList, type Gap, type Problem, type ReleaseRequest, type Snapshot, type Source, type Started, type Unread } from '../contract.ts';
import { createGitHub, signedOut, type GitHub } from '../github/client.ts';
import { openBoard, readAccess, type Access, type Cache, type Reading } from '../github/read.ts';
import { createRuns, type Runs } from '../github/runs.ts';
import { needNetwork, startWorkflow } from '../github/start.ts';
import { checkFresh, checkRequest, checkSeen, envName, lastEnv, neededRows, type Pin } from '../model.ts';
import { boardName, readConfig, type BoardId } from './board-file.ts';
import { findBoards } from './boards.ts';
import type { KeptBoards } from './kept.ts';
import { TROUBLE, type SignIn, type Trouble } from './sign-in.ts';

const EVERY = 60_000;
/** The runs that have not ended. */
const OFTEN = 10_000;
/** Also with few requests left, because somebody waits for the result. */
const OFTEN_WITH_FEW = 30_000;
/** With fewer requests left than this, the board reads only every 5 minutes: a release needs some too. */
const FEW = 1_000;
const EVERY_WITH_FEW = 5 * EVERY;
/** A person who asks for fresh data waits this long since the last read. */
const PAUSE = 5_000;

interface Options {
  login: SignIn;
  /** What went wrong with the sign-in that this page load finished. */
  trouble: Trouble | null;
  /** From the address, or why it names none. null: the person chooses one from the list. */
  board: BoardId | Problem | null;
  kept: KeptBoards;
  fetch: typeof globalThis.fetch;
  now: () => number;
}

interface Mine {
  github: GitHub; cache: Cache; files: Map<string, BoardConfig>; access: Promise<Access> | null; runs: Runs;
  /** The read that the page shows, for whoever opens an app. */
  reading: { board: Reading; show: () => void; fail: (e: unknown) => void } | null;
  /** How many of the newest releases of an app somebody looked at. */
  opened: Map<AppId, number>;
}

const problemOf = (e: unknown): Problem => (e instanceof Refused ? e.problem : { code: 'github-down', text: 'The board could not make sense of what GitHub answered. Try again in a minute.' });

/** Nobody reads on, so nothing is loading any more. */
function stopped(s: Snapshot): Snapshot {
  const end = <T extends { unread?: Unread }>(x: T): T => (x.unread === 'loading' ? { ...x, unread: 'failed' } : x);
  const each = <A, B>(of: Record<string, A>, change: (a: A) => B) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, change(v)]));
  return { ...s, releases: each(s.releases, (all) => all.map(end)), apps: each(s.apps, (places) => each(places, end)), ...(s.unread ? { unread: each(s.unread, () => 'failed' as const) } : {}) };
}

/** `close`: the page goes on with another board. What still waits for an answer here shows, keeps and starts nothing any more. */
export function createLiveSource({ login, trouble, board, kept, fetch, now }: Options): Source & { close(): void } {
  const out = (text: string): Problem => ({ code: 'signed-out', text });
  let viewer = login.session()?.viewer ?? null;
  let snapshot: Snapshot | null = null;
  let problem: Problem | null = !viewer ? trouble ? out(TROUBLE[trouble]) : login.ended() ? signedOut().problem : out('See what runs on test and production, and what is still waiting to go out.') : board && 'code' in board ? board : null;
  /** What belongs to this sign-in. An answer that arrives when it is another one, or none, is thrown away. */
  let mine: Mine | null = null;
  const mineKept = viewer && kept.of(viewer.id);
  let boards: BoardList | null = board || !viewer ? null
    : { accounts: mineKept?.list?.accounts ?? null, readAt: mineKept?.list ? new Date(mineKept.list.at).toISOString() : null, reading: true, recent: mineKept?.recent ?? [], install: null };
  /** Whether `boards` is from a search in which nothing failed. A worse one does not replace it. */
  let good = boards?.accounts != null;
  let remembered = false;
  let closed = false;
  /** Reads can overtake each other. An older one never replaces a newer one. */
  let [begun, shown] = [0, 0];
  /** Apps whose start is on its way. */
  const starting = new Set<AppId>();
  let last = -Infinity;
  /** When the runs were asked for. */
  let watched = -Infinity;
  let reading = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watching: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const tell = () => { for (const listener of listeners) listener(); };

  const few = () => mine !== null && mine.github.left() < FEW;
  /** Less often only when the page says so: not after a failed read, and not when a start or a run used up the last ones since. */
  const next = () => (again ? PAUSE : few() && !problem && snapshot?.gaps[0]?.what === 'limit' ? EVERY_WITH_FEW : EVERY);

  function drop() {
    mine?.github.close();
    mine = boards = null;
    if (snapshot) snapshot = stopped(snapshot);
  }
  function forget(text: string) {
    drop();
    snapshot = viewer = null;
    problem = out(text);
    clearTimeout(timer);
    clearTimeout(watching);
    tell();
  }
  /** The next read, so long after the start of the last one. A hidden page reads when it is shown again. */
  function plan(wait: number) {
    clearTimeout(timer);
    if (reading || listeners.size === 0 || document.hidden) return;
    const left = Math.min(wait, last + wait - now());
    if (left > 0) timer = setTimeout(read, left); else void read();
  }
  /** Asks for the active runs while somebody looks. When an app or a run ended, Git has something new too. */
  function watch() {
    clearTimeout(watching);
    if (!mine || listeners.size === 0 || document.hidden || !snapshot?.runs.some((r) => r.status === 'running')) return;
    const my = mine;
    const often = few() ? OFTEN_WITH_FEW : OFTEN;
    watching = setTimeout(async () => {
      if (!login.session()) return void read();
      watched = now();
      const ended = await my.runs.watch(snapshot!.config).catch(() => true); // the read says what went wrong
      if (my !== mine || !snapshot) return;
      if (ended) { again = true; return plan(0); }
      const runs = my.runs.shown(snapshot.config, snapshot);
      if (JSON.stringify(runs) !== JSON.stringify(snapshot.runs)) { snapshot = { ...snapshot, runs }; tell(); }
      watch();
    }, Math.max(0, Math.min(often, watched + often - now()))); // neither a slow read in between nor a clock that is set back makes it later
  }
  /** The end of the sign-in, when it is one. The snapshot stays, with its age. */
  function isSignedOut(): boolean {
    if (closed) return true; // the page that asks is gone, and it may still have a list to send
    if (login.session()) return false;
    if (viewer && problem?.code !== 'signed-out') {
      drop();
      problem = signedOut().problem;
      tell();
    }
    return true;
  }
  function begin(): Mine {
    const { token, viewer: { id: person } } = login.session()!;
    const github = createGitHub({ token, fetch, now });
    return mine ??= { github, cache: new Map(), files: new Map(), access: null, runs: createRuns({ github, person, now }), reading: null, opened: new Map() };
  }
  /**
   * One read. `facts` is all that the rules need, or what went wrong. `done` when the page shows everything it needs, which
   * never rejects. While the page has nothing to show, each part is shown as soon as it is there. A later read replaces the
   * board only as a whole, so that nothing on it goes back to "loading".
   */
  function load(my: Mine, id: BoardId): { facts: Promise<Snapshot | Problem>; done: Promise<void> } {
    const turn = ++begun;
    const start = last = now();
    const first = snapshot === null;
    const fail = (e: unknown): Problem => {
      const found = problemOf(e);
      if (my !== mine) return signedOut().problem;
      if (turn < shown) return found;
      shown = turn;
      failed(found, my);
      tell();
      watch();
      return found;
    };
    function show(found: Snapshot) {
      if (my !== mine || turn < shown) return;
      shown = turn;
      [snapshot, problem] = [found, null];
      if (!remembered) kept.opened(viewer!.id, { ...id, title: found.config.title });
      remembered = true;
      tell();
      watch();
    }
    const opening = (async () => {
      const config = await readConfig(my.github, id, my.files);
      my.access ??= readAccess(id.repo.split('/')[0]!, my.github);
      watched = now();
      const [gaps, access] = await Promise.all([my.runs.read(config), my.access]); // before Git, so what a run wrote until it ended is in there
      const complete = (part: Snapshot): Snapshot => {
        const limit: Gap[] = few() ? [{ app: null, env: null, what: 'limit', text: 'Few requests to GitHub are left for your account this hour, so the board reads every 5 minutes instead of every minute. Other tabs and tools that use GitHub count too.' }] : [];
        return { ...part, can: { ...part.can, targets: access.start ? ['pin'] : [] }, runs: my.runs.shown(config, part), gaps: [...limit, ...access.gaps, ...gaps, ...part.gaps] };
      };
      const board = await openBoard({ config, github: my.github, now: start, dryRun: config.dryRun === true, cache: my.cache, early: first ? (part) => show(complete(part)) : undefined });
      return { board, now: () => complete(board.snapshot()) };
    })();
    const facts = opening.then((read) => (my === mine ? read.now() : signedOut().problem)).catch(fail);
    const done = facts.then(async (found) => {
      if (!('kind' in found)) return;
      const { board, now } = await opening;
      const all = () => show(now());
      const part = first ? all : undefined;
      /** What somebody opens later comes from here, until a newer read is there. One that failed is none, and its problem stays. */
      const reading: NonNullable<Mine['reading']> = { board, fail, show: () => { if (my !== mine || my.reading !== reading) return; snapshot = now(); tell(); } };
      const goOn = () => { if (my === mine && turn >= shown) my.reading = reading; };
      if (first) { goOn(); all(); }
      const rows = (what: 'waiting' | 'back') => { const s = now(); return new Map(s.config.apps.map((a) => [a.id, neededRows(s.config, a, s)[what]])); };
      await board.changes(rows('waiting'), part); // these first
      await board.changes(rows('back'));
      part?.();
      while (await board.changes(my.opened, part)); // somebody can open one more meanwhile
      goOn();
      all();
    }).catch((e) => {
      if (first && my === mine && snapshot) [snapshot, my.reading] = [stopped(snapshot), null];
      fail(e);
    });
    return { facts, done };
  }
  function failed(found: Problem, my: Mine) {
    problem = found;
    if (found.code === 'no-board') { snapshot = my.reading = null; my.cache.clear(); }
    if (found.code === 'signed-out') { login.drop(); drop(); }
  }
  /** One search for boards. */
  async function look() {
    if (reading || isSignedOut()) return;
    reading = true;
    const start = last = now();
    const my = begin();
    const show = (change: Partial<BoardList>) => { boards = { ...boards!, ...change }; tell(); };
    show({ reading: true });
    if (!boards!.install) void login.slug().then((slug) => { if (slug && my === mine) show({ install: `https://github.com/apps/${slug}/installations/new` }); });
    const found = await findBoards(my.github).catch((e) => ({ accounts: null, problem: problemOf(e) }));
    reading = false;
    if (my !== mine) return;
    if (found.problem?.code === 'signed-out') { failed(found.problem, my); return tell(); }
    problem = found.problem;
    const { accounts } = found;
    if (accounts && !problem) { good = true; kept.found(viewer!.id, start, accounts); }
    show({ reading: false, ...(accounts && !(problem && good) ? { accounts, readAt: new Date(start).toISOString() } : {}) });
  }
  async function read() {
    if (isSignedOut() || !board || 'code' in board) return;
    [reading, again] = [true, false];
    const my = begin();
    await load(my, board).done;
    reading = false;
    if (my === mine) plan(next());
  }
  const looked = () => {
    if (board) { plan(next()); return watch(); }
    if (document.hidden || isSignedOut()) return;
    clearTimeout(timer);
    timer = setTimeout(isSignedOut, login.session()!.until - now()); // names do not stay on the screen for the next person
    if (last === -Infinity) void look(); // once, and then when somebody asks
  };

  /** Reads everything again, checks, and starts at once. Nothing here is ever tried a second time. */
  async function start(request: ReleaseRequest, seen: Snapshot): Promise<Started> {
    if (!board || 'code' in board) throw new Refused(board ?? { code: 'no-board', text: 'No board is open.' });
    const nothing = ({ text, ...rest }: Problem) => new Refused({ ...rest, text: `${text} Nothing was started.` });
    needNetwork();
    const at = now();
    const my = begin();
    const { facts, done } = load(my, board);
    void done.then(() => { if (my === mine) plan(next()); });
    const fresh = await facts;
    if (!('kind' in fresh)) { await done; throw nothing(fresh); }
    const approved = checkFresh(request, seen, fresh);
    if ('code' in approved) { await done; throw new Refused(approved); } // the page shows what changed, and then why
    const target = fresh.config.targets[approved.target] as Pin; // check 4
    const how = { inOrder: request.inOrder && request.items.length > 1, block: request.block, dryRun: fresh.dryRun };
    const before = my.runs.ids();
    const remember = (id: string | null) => {
      my.runs.started({ ...approved, ...how, id, before, at }, target.repo);
      if (my !== mine || !snapshot) return;
      snapshot = { ...snapshot, runs: my.runs.shown(snapshot.config, snapshot) };
      tell();
      watch();
      if (id === null) { again = true; plan(PAUSE); } // its run has to be found
    };
    try {
      const started = await startWorkflow(my.github, target, approved.items, how);
      remember(started.runId);
      return started;
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      if (e.problem.code === 'maybe-started') remember(null);
      if (e.problem.code === 'signed-out' && my === mine) { failed(e.problem, my); tell(); }
      throw e.problem.code === 'github-limit' || e.problem.code === 'signed-out' ? nothing(e.problem) : e;
    }
  }

  return {
    getSnapshot: () => snapshot,
    getProblem: () => problem,
    getViewer: () => viewer,
    ...(!board ? { getBoards: () => boards } : 'code' in board ? {} : { board: boardName(board) }),
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) { document.addEventListener('visibilitychange', looked); looked(); }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) { document.removeEventListener('visibilitychange', looked); clearTimeout(timer); clearTimeout(watching); }
      };
    },
    open(app, rows) {
      if (!mine || (mine.opened.get(app) ?? 0) >= rows) return;
      mine.opened.set(app, rows);
      const { reading } = mine; // without one, the read that goes on looks at `opened` itself
      reading?.board.changes(mine.opened).then((more) => { if (more) reading.show(); }, reading.fail);
    },
    refresh: () => { if (!board) return void look(); if (mine) mine.access = null; again = true; plan(PAUSE); }, // somebody may have granted what was missing
    close() { closed = true; drop(); },
    async release(request, seen) {
      if (isSignedOut()) throw signedOut();
      // The workflow is not told the environment, so it would release to the last one.
      if (request.env !== lastEnv(seen.config)) throw new Refused({ code: 'not-releasable', text: `This page cannot release to ${envName(seen.config, request.env)} yet. Nothing was started.` });
      const wrong = checkRequest(seen.config, request) ?? checkSeen(request, seen);
      if (wrong) throw new Refused(wrong);
      const apps = request.items.map((i) => i.app);
      const twice = apps.find((id) => starting.has(id));
      if (twice) throw new Refused({ code: 'busy', text: `${seen.config.apps.find((a) => a.id === twice)!.name} is being sent right now. Wait until its run shows up.`, app: twice });
      for (const id of apps) starting.add(id);
      try { return await start(request, seen); } finally { for (const id of apps) starting.delete(id); }
    },
    async signIn() {
      const no = await login.start(() => forget('Going to GitHub…'));
      if (no) { problem = out(TROUBLE[no]); tell(); }
    },
    async signOut() {
      const until = login.session()?.until ?? now();
      forget('You are signed out.');
      const here = problem;
      if (await login.end() || problem !== here) return;
      problem = out(`Signed out here. The token ends by itself at ${new Date(until + 60_000).toTimeString().slice(0, 5)}.`);
      tell();
    },
  };
}
