// The only code that puts the token into a request, and it knows only one address. Every failure leaves here in our own words: never a request, a header or GitHub's raw answer.
import { Refused, type ProblemCode } from '../contract.ts';

const API = 'https://api.github.com';

export interface GraphqlError { type?: string; path?: (string | number)[] }
export interface GitHub {
  /** GitHub can answer a part. What it could not is null in `data` and named in `errors`. */
  graphql(query: string, variables: Record<string, unknown>): Promise<{ data: any; errors: GraphqlError[] }>;
  /** The address comes in parts, so that a name cannot lead to another repository. */
  rest(method: string, segments: string[], query?: Record<string, string>, body?: unknown): Promise<any>;
}

const refused = (code: ProblemCode, text: string) => new Refused({ code, text });
export const signedOut = () => refused('signed-out', 'Your sign-in has ended. Sign in again.');
const down = () => refused('github-down', 'GitHub did not answer as expected. Try again in a minute.');

function addressOf(segments: string[], query?: Record<string, string>): string {
  if (segments.some((s) => /^\.{0,2}$|[/\\%]/.test(s))) throw refused('github-refused', 'A name in the configuration cannot be part of an address at GitHub.');
  return `/${segments.map(encodeURIComponent).join('/')}${query ? `?${new URLSearchParams(query)}` : ''}`;
}

function limited(headers: Headers): Refused {
  const wait = headers.get('retry-after');
  const end = new Date(wait === null ? Number(headers.get('x-ratelimit-reset') ?? NaN) * 1000 : Date.now() + Number(wait) * 1000);
  const when = Number.isNaN(end.getTime()) ? 'later' : `after ${end.toISOString().slice(11, 16)} UTC`;
  return refused('github-limit', `GitHub answers no more requests for now. Try again ${when}.`);
}

function failure({ status, headers }: Response): Refused {
  if ((status === 403 || status === 429) && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0')) return limited(headers);
  if (status === 401 || status === 403 || status === 404) return refused('github-refused', 'GitHub does not show this to your account, or it does not exist. Check the names in the configuration.');
  return down();
}

export function createGitHub({ token, fetch }: { token: string; fetch: typeof globalThis.fetch }): GitHub {
  let over = false;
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
  const isOver = () => checking ??= send('GET', '/user').then((answer) => (over = answer.status === 401), () => false).finally(() => { checking = null; });
  async function ask(method: string, path: string, body?: unknown): Promise<{ content: any; headers: Headers }> {
    if (over) throw signedOut();
    try {
      const answer = await send(method, path, body);
      if (answer.status === 401 && await isOver()) throw signedOut();
      if (!answer.ok) throw failure(answer);
      return { content: answer.status === 204 ? null : await answer.json(), headers: answer.headers };
    } catch (e) {
      throw e instanceof Refused ? e : down(); // the message of any other error could quote the request
    }
  }
  return {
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
