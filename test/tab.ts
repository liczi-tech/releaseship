// A browser tab for tests without a browser: its storage, its address, and requests that go to the real function
// (server/exchange.ts) or to the fake GitHub, with the headers a browser adds.
import { createExchange } from '../server/exchange.ts';
import { createKept } from '../src/live/kept.ts';
import { createSignIn, type SignIn, type Trouble } from '../src/live/sign-in.ts';
import { CLIENT, FakeGitHub } from './fake-github.ts';

export const ORIGIN = 'https://board.example';

export function world(github = new FakeGitHub()) {
  const clock = { now: Date.parse('2026-12-23T10:00:00Z') };
  github.now = () => clock.now;
  github.callbacks = [`${ORIGIN}/`];
  const exchange = createExchange({ clientId: CLIENT.id, clientSecret: CLIENT.secret, slug: 'harbor-shop-releases', fetch: github.fetch });

  /** What all tabs of this browser share. */
  const shared = new Map<string, string>();
  const storageOf = (stored: Map<string, string>) => ({
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
  const now = () => clock.now;

  function tab(address = '/') {
    let url = new URL(address, ORIGIN);
    const stored = new Map<string, string>();
    const w = {
      stored,
      /** Every request of this tab: "POST /api/token", "GET https://api.github.com/user". */
      asked: [] as string[],
      /** Where the page sent the browser. */
      went: [] as string[],
      /** Answers instead of our function and GitHub when it returns something. */
      instead: (_: string): Response | undefined | Promise<Response | undefined> => undefined,
      address: () => url.href.slice(ORIGIN.length),
      storage: storageOf(stored),
      kept: createKept({ storage: storageOf(shared), now }),
      location: { get origin() { return url.origin; }, get search() { return url.search; }, get hash() { return url.hash; }, assign: (to: string | URL) => { w.went.push(String(to)); } },
      history: { replaceState: (_: unknown, __: string, to?: string | URL | null) => { url = new URL(to ?? '', url); } },
      now,
      fetch: (async (input, init) => {
        const own = String(input).startsWith('/');
        const what = `${init?.method ?? 'GET'} ${input}`;
        w.asked.push(what);
        return await w.instead(what) ?? (own ? exchange(new Request(ORIGIN + input, { ...init, headers: { ...init?.headers, Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' } })) : github.fetch(input, init));
      }) as typeof globalThis.fetch,
      /** A page load: new code, the same storage. Resolves to what went wrong with a sign-in, or null. */
      open: async (to: string = url.href.slice(ORIGIN.length)): Promise<Trouble | null> => {
        url = new URL(to, ORIGIN);
        w.kept = createKept({ storage: storageOf(shared), now });
        w.signIn = createSignIn(w);
        return w.signIn.finish();
      },
      signIn: undefined as unknown as SignIn,
      /** Presses the button. The address at GitHub that the browser is sent to. */
      leave: async (): Promise<string> => {
        const trouble = await w.signIn.start(() => {});
        if (trouble) throw new Error(trouble);
        return w.went.at(-1)!;
      },
      /** The whole way: the button, GitHub, and back. */
      arrive: async (login = 'mona'): Promise<Trouble | null> => w.open(github.authorize(await w.leave(), login)),
    };
    w.signIn = createSignIn(w);
    return w;
  }
  return { github, clock, tab, shared };
}
