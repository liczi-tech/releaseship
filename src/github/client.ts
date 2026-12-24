// The only code that puts the token into a request, and it knows only one address. Every failure leaves here in our own words: never a request, a header or GitHub's raw answer.
import { Refused, type ProblemCode } from '../contract.ts';

const API = 'https://api.github.com';

export interface GraphqlError { type?: string; path?: (string | number)[] }
export interface GitHub {
  /** GitHub can answer a part. What it could not is null in `data` and named in `errors`. */
  graphql(query: string, variables: Record<string, unknown>): Promise<{ data: any; errors: GraphqlError[] }>;
  /** The address comes in parts, so that a name cannot lead to another repository. */
  rest(method: string, segments: string[], query?: Record<string, string>, body?: unknown): Promise<any>;
  /** How many requests GitHub still allows this person, of the counter that is lower: REST or GraphQL. Each is as old as the last answer that used it. Infinity: nothing is known, or its hour is over. */
  left(): number;
  /** After a sign-out: what still waits for its turn is not sent any more. */
  close(): void;
}

/** Without the marks that turn the direction of a line: with one in the title of a commit, its id and its author would be shown backwards. */
export const readJson = (text: string): any => JSON.parse(text, (_, v) => (typeof v === 'string' ? v.replace(/[\u202a-\u202e\u2066-\u2069]/g, '') : v));

const refused = (code: ProblemCode, text: string) => new Refused({ code, text });
export const signedOut = () => refused('signed-out', 'Your sign-in has ended. Sign in again.');
const down = () => refused('github-down', 'GitHub did not answer as expected. Try again in a minute.');

function addressOf(segments: string[], query?: Record<string, string>): string {
  if (segments.some((s) => /^\.{0,2}$|[/\\%]/.test(s))) throw refused('github-refused', 'A name in the configuration cannot be part of an address at GitHub.');
  return `/${segments.map(encodeURIComponent).join('/')}${query ? `?${new URLSearchParams(query)}` : ''}`;
}

const isLimit = ({ status, headers }: Response) => (status === 403 || status === 429) && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0');

function failure({ status }: Response): Refused {
  if (status === 401 || status === 403 || status === 404) return refused('github-refused', 'GitHub does not show this to your account, or it does not exist. Check the names in the configuration.');
  return down();
}

export function createGitHub({ token, fetch, now = Date.now }: { token: string; fetch: typeof globalThis.fetch; now?: () => number }): GitHub {
  let over = false;
  /** Asking on while GitHub says stop makes it longer. */
  let limit: { until: number; error: Refused } | null = null;
  function limited(headers: Headers): Refused {
    const wait = headers.get('retry-after');
    const end = new Date(wait === null ? Number(headers.get('x-ratelimit-reset') ?? NaN) * 1000 : now() + Number(wait) * 1000);
    const known = !Number.isNaN(end.getTime());
    const when = known ? `after ${end.toISOString().slice(11, 16)} UTC` : 'later';
    limit = { until: known ? end.getTime() : now() + 60_000, error: refused('github-limit', `GitHub answers no more requests for now. Try again ${when}.`) };
    return limit.error;
  }
  const counters = new Map<string, { left: number; until: number }>();
  function count(headers: Headers) {
    const left = headers.get('x-ratelimit-remaining');
    if (left !== null) counters.set(headers.get('x-ratelimit-resource') ?? '', { left: Number(left), until: Number(headers.get('x-ratelimit-reset') ?? NaN) * 1000 });
  }
  let checking: Promise<boolean> | null = null;
  const send = (method: string, path: string, body?: unknown) => fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' },
    body: body === undefined ? null : JSON.stringify(body),
    cache: 'no-store', // GitHub allows a browser to use an answer again for a minute, and to write it to the disk
    credentials: 'omit',
    signal: AbortSignal.timeout(20_000),
  });
  /** GitHub also says 401 when the App lacks a permission. So ask for what every sign-in may see. */
  const isOver = () => checking ??= send('GET', '/user').then((answer) => (over ||= answer.status === 401), () => false).finally(() => { checking = null; });
  async function ask(method: string, path: string, body?: unknown): Promise<{ content: any; headers: Headers }> {
    if (over) throw signedOut();
    if (limit && now() < limit.until) throw limit.error;
    try {
      const answer = await send(method, path, body);
      count(answer.headers);
      if (answer.status === 401 && await isOver()) throw signedOut();
      if (isLimit(answer)) throw limited(answer.headers);
      if (!answer.ok) throw failure(answer);
      return { content: answer.status === 204 ? null : readJson(await answer.text()), headers: answer.headers };
    } catch (e) {
      throw e instanceof Refused ? e : down(); // the message of any other error could quote the request
    }
  }
  return {
    left: () => Math.min(...[...counters.values()].filter(({ until }) => !(until <= now())).map(({ left }) => left)),
    close: () => { over = true; },
    rest: async (method, segments, query, body) => (await ask(method, addressOf(segments, query), body)).content,
    async graphql(query, variables) {
      const { content, headers } = await ask('POST', '/graphql', { query, variables });
      const errors: GraphqlError[] = content?.errors ?? [];
      if (errors.some((e) => e.type?.startsWith('RATE_LIMIT'))) throw limited(headers); // seen with and without -ED
      if (!content?.data) throw down();
      return { data: content.data, errors: errors.map(({ type, path }) => ({ type, path })) };
    },
  };
}
