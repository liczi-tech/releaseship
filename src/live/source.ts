// The board's data. The page reads GitHub by itself, every minute while somebody looks at it, and less often when few requests are left.
// What was read is in memory only, for one person and one board: signing out drops it, and so does every page load.
import { Refused, type Gap, type Problem, type Snapshot, type Source } from '../contract.ts';
import { createGitHub, signedOut, type GitHub } from '../github/client.ts';
import { readAccess, readBoard, type Cache } from '../github/read.ts';
import { boardName, readConfig, type BoardId } from './board-file.ts';
import { TROUBLE, type SignIn, type Trouble } from './sign-in.ts';

const EVERY = 60_000;
/** With fewer requests left than this, the board reads only every 5 minutes: a release needs some too. */
const FEW = 1_000;
const EVERY_WITH_FEW = 5 * EVERY;
/** A person who asks for fresh data waits this long since the last read. */
const PAUSE = 5_000;

interface Options {
  login: SignIn;
  /** What went wrong with the sign-in that this page load finished. */
  trouble: Trouble | null;
  /** From the address, or why it names none. */
  board: BoardId | Problem;
  fetch: typeof globalThis.fetch;
  now: () => number;
}

export function createLiveSource({ login, trouble, board, fetch, now }: Options): Source {
  const out = (text: string): Problem => ({ code: 'signed-out', text });
  let viewer = login.session()?.viewer ?? null;
  let snapshot: Snapshot | null = null;
  let problem: Problem | null = !viewer ? out(trouble ? TROUBLE[trouble] : 'See what runs on test and production, and what is still waiting to go out.') : 'code' in board ? board : null;
  /** What belongs to this sign-in. An answer that arrives when it is another one, or none, is thrown away. */
  let mine: { github: GitHub; cache: Cache; access: Promise<Gap[]> | null } | null = null;
  let last = -Infinity;
  let reading = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const tell = () => { for (const listener of listeners) listener(); };

  const few = () => mine !== null && mine.github.left() < FEW;
  /** Less often only when the page says so, which it cannot after a failed read. */
  const next = () => (again ? PAUSE : few() && !problem ? EVERY_WITH_FEW : EVERY);

  function drop() {
    mine?.github.close();
    mine = null;
  }
  function forget(text: string) {
    drop();
    snapshot = viewer = null;
    problem = out(text);
    clearTimeout(timer);
    tell();
  }
  /** The next read, so long after the start of the last one. A hidden page reads when it is shown again. */
  function plan(wait: number) {
    clearTimeout(timer);
    if (reading || listeners.size === 0 || document.hidden) return;
    const left = Math.min(wait, last + wait - now());
    if (left > 0) timer = setTimeout(read, left); else void read();
  }
  async function read() {
    const session = login.session();
    if (!session) {
      if (!viewer || problem?.code === 'signed-out') return;
      drop(); // the snapshot stays, with its age
      problem = signedOut().problem;
      return tell();
    }
    if ('code' in board) return;
    const my = mine ??= { github: createGitHub({ token: session.token, fetch, now }), cache: new Map(), access: null };
    [reading, again, last] = [true, false, now()];
    let found: Snapshot | Problem;
    try {
      const config = await readConfig(my.github, board);
      my.access ??= readAccess(board.repo.split('/')[0]!, my.github);
      const [read, access] = await Promise.all([readBoard({ config, github: my.github, now: last, dryRun: false, cache: my.cache }), my.access]);
      const limit: Gap[] = few() ? [{ app: null, env: null, what: 'limit', text: 'Few requests to GitHub are left for your account this hour, so the board reads every 5 minutes instead of every minute. Other tabs and tools that use GitHub count too.' }] : [];
      found = { ...read, gaps: [...limit, ...access, ...read.gaps] };
    } catch (e) {
      found = e instanceof Refused ? e.problem : { code: 'github-down', text: 'The board could not make sense of what GitHub answered. Try again in a minute.' };
    }
    reading = false;
    if (my !== mine) return;
    if ('kind' in found) [snapshot, problem] = [found, null];
    else {
      problem = found;
      if (found.code === 'no-board') { snapshot = null; my.cache.clear(); }
      if (found.code === 'signed-out') { login.drop(); drop(); }
    }
    tell();
    if (mine) plan(next());
  }
  const looked = () => plan(next());

  return {
    getSnapshot: () => snapshot,
    getProblem: () => problem,
    getViewer: () => viewer,
    ...('code' in board ? {} : { board: boardName(board) }),
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) { document.addEventListener('visibilitychange', looked); looked(); }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) { document.removeEventListener('visibilitychange', looked); clearTimeout(timer); }
      };
    },
    refresh: () => { again = true; plan(PAUSE); },
    release: () => Promise.reject(new Refused({ code: 'not-built', text: 'The board cannot start releases yet.' })),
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
