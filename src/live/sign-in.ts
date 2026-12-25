// Signing in with GitHub, in the page. Why each step is as it is: docs/tasks/06-static-page.md.
// The token is in `sessionStorage`: one tab, at most 8 hours (decision 33). Nothing else ever keeps it.
import type { Viewer } from '../contract.ts';
import { createGitHub } from '../github/client.ts';
import { isObject } from '../model.ts';
import type { KeptBoards } from './kept.ts';

const MINUTE = 60_000;
const LONGEST_S = 8 * 3600;

/** What a person reads when a sign-in did not work. Never a text of GitHub. */
export const TROUBLE = {
  'start-again': 'This sign-in was not started in this tab, or it took longer than 10 minutes. Sign in again.',
  cancelled: 'You cancelled the sign-in at GitHub. Sign in when you are ready.',
  callback: 'GitHub does not know the address of this page. Whoever runs the page has to add it to the App as the callback URL.',
  app: 'GitHub does not accept the App of this page. Whoever runs the page has to check its client id and its client secret.',
  busy: 'GitHub takes no more sign-ins for now. Try again in a few minutes.',
  failed: 'The sign-in did not work. Try again. If it fails again, check that your browser may keep data for this page.',
  back: 'You are signed out here, because the browser brought back an old page. A sign-in from before ends by itself after 8 hours at most.',
  'not-set-up': 'Nobody can sign in here yet. Whoever runs the page has to add the settings of its GitHub App.',
};
export type Trouble = keyof typeof TROUBLE;

export interface Session { token: string; /** A minute before GitHub ends the token. */ until: number; viewer: Viewer }
interface Attempt { state: string; verifier: string; at: number; /** Where the person was. */ back: string }
interface Tab {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  location: Pick<Location, 'origin' | 'search' | 'hash'> & { assign(url: string): void };
  history: Pick<History, 'replaceState'>;
  fetch: typeof globalThis.fetch;
  now: () => number;
  /** The list of boards that this browser keeps for one person. */
  kept: Pick<KeptBoards, 'begin' | 'clear'>;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const isViewer = (v: unknown): v is Viewer => isObject(v) && typeof v.id === 'number' && typeof v.login === 'string';

export function createSignIn({ storage, location, history, fetch, now, kept }: Tab) {
  function stored(key: 'sign-in' | 'session' | 'came-back' | 'ended'): unknown {
    try { return JSON.parse(storage.getItem(key) ?? 'null'); } catch { return null; }
  }
  /** Asks our own function. Whatever goes wrong is an empty answer. */
  async function ask(path: string, body?: object): Promise<Record<string, unknown>> {
    try {
      const post = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: path === '/api/end' }; // the end also when the page closes
      const found: unknown = await (await fetch(path, { ...post, cache: 'no-store', signal: AbortSignal.timeout(30_000) })).json();
      return isObject(found) ? found : {};
    } catch { return {}; }
  }
  const troubleOf = ({ error }: Record<string, unknown>): Trouble => (typeof error === 'string' && Object.hasOwn(TROUBLE, error) ? error as Trouble : 'failed');
  /** Whether GitHub confirmed it. */
  const endToken = async (token: string) => (await ask('/api/end', { token })).ended === true;

  /** It ended by itself. The page can be on its way out in that moment, so the next one of this tab has to know it too. */
  function drop() {
    storage.removeItem('session');
    try { storage.setItem('ended', 'true'); } catch { /* then without the reason */ }
  }

  function session(): Session | null {
    const found = stored('session');
    if (isObject(found) && typeof found.token === 'string' && typeof found.until === 'number' && isViewer(found.viewer) && found.until > now()) return found as Session;
    if (found === null) storage.removeItem('session'); else drop();
    return null;
  }

  /** Signs out here at once, then ends the token. Whether nothing is left alive at GitHub. */
  async function end(): Promise<boolean> {
    const mine = session();
    kept.clear();
    // After `cameBack` the storage can be an old copy. Removing what is not in it would not reach the real one, so it is written first.
    try { storage.setItem('session', ''); } catch { /* nothing can be kept here, so nothing is */ }
    storage.removeItem('session');
    storage.removeItem('sign-in');
    storage.removeItem('ended');
    return mine ? endToken(mine.token) : true;
  }

  return {
    /** Null when nobody is signed in, or not any more. */
    session,

    /** Why nobody is signed in: the last sign-in of this tab ended by itself, and nobody signed out. */
    ended: () => stored('ended') === true,

    /** The name of the App in addresses at GitHub. Null: our function does not say. */
    async slug(): Promise<string | null> {
      const { slug } = await ask('/api/app');
      return typeof slug === 'string' && /^[A-Za-z0-9-]+$/.test(slug) ? slug : null;
    },

    /** Only after a click. Leaves for GitHub and resolves to null, or says why not. `forget` clears the page: the browser may bring it back for the next person. */
    async start(forget: () => void): Promise<Trouble | null> {
      const app = await ask('/api/app');
      if (typeof app.clientId !== 'string') return troubleOf(app);
      const [state, verifier] = [random(), random()];
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      const attempt: Attempt = { state, verifier, at: now(), back: location.search + location.hash };
      try { storage.setItem('sign-in', JSON.stringify(attempt)); } catch { return 'failed'; }
      forget();
      location.assign(`https://github.com/login/oauth/authorize?${new URLSearchParams({
        client_id: app.clientId, redirect_uri: `${location.origin}/`, state, code_challenge: challenge, code_challenge_method: 'S256',
        scope: 'offline_access', // no permission: it makes the token end even if the App's settings say otherwise
        prompt: 'select_account', // shows who is about to sign in
      })}`);
      return null;
    },

    /** Before anything is drawn or asked. Finishes a sign-in when the browser comes back from GitHub. Null: nothing went wrong. */
    async finish(): Promise<Trouble | null> {
      const cameBack = stored('came-back') === true;
      storage.removeItem('came-back');
      const asked = new URLSearchParams(location.search);
      if (!['code', 'state', 'error'].some((name) => asked.has(name))) return cameBack ? 'back' : null;
      const attempt = stored('sign-in') as Attempt | null;
      storage.removeItem('sign-in'); // it works once
      history.replaceState(null, '', `/${attempt?.back ?? ''}`); // before everything else, so that the code is nowhere to be seen

      const start = now();
      if (!attempt || start - attempt.at > 10 * MINUTE || asked.get('state') !== attempt.state) return 'start-again';
      const [error, code] = [asked.get('error'), asked.get('code')];
      if (error === 'access_denied') return 'cancelled';
      if (error === 'redirect_uri_mismatch') return 'callback';
      if (error !== null || !code) return 'failed';
      const found = await ask('/api/token', { code, verifier: attempt.verifier });
      const { token, seconds } = found;
      if (typeof token !== 'string' || typeof seconds !== 'number') return troubleOf(found);
      const until = start + Math.min(seconds, LONGEST_S) * 1000 - MINUTE;
      const viewer: unknown = await createGitHub({ token, fetch }).rest('GET', ['user']).catch(() => null);
      const before = session();
      try {
        if (!isViewer(viewer) || until <= now()) throw new Error('not usable');
        const { id, login, name } = viewer;
        storage.setItem('session', JSON.stringify({ token, until, viewer: { id, login, name } } satisfies Session));
        kept.begin(id);
      } catch {
        void endToken(token);
        return 'failed';
      }
      if (before) void endToken(before.token);
      return null;
    },

    end,

    /**
     * The browser brought this page back from its memory, with the storage of that time. The token of somebody who signed
     * out since can be in it, and one from after that time is missing. So nobody stays signed in, and the next load says why.
     */
    cameBack() {
      void end();
      try { storage.setItem('came-back', 'true'); } catch { /* then without the reason */ }
    },

    /** GitHub does not accept the token any more. */
    drop,
  };
}
export type SignIn = ReturnType<typeof createSignIn>;
