// The board's API: a request in, an answer out. It runs in the local server and later in the hosted version.
import { Refused, type BoardConfig, type Problem, type Snapshot } from '../src/contract.ts';
import type { GitHub } from './github.ts';
import { readBoard, type Cache } from './read.ts';

const KEEP = 60_000;
/** A person who asks for fresh data, and an error, wait this long. */
const PAUSE = 5_000;

export interface ApiOptions {
  config: BoardConfig; github: GitHub; dryRun: boolean; now: () => number;
  /** The address of the page. Requests that start something are checked against it (docs/tasks/04-start-releases.md). */
  origin: string;
}

const answer = (status: number, body: Snapshot | { error: Problem }, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', ...headers } });

export function createApi({ config, github, dryRun, now }: ApiOptions): (request: Request) => Promise<Response> {
  const cache: Cache = new Map();
  let last: { at: number; state: 'reading' | 'read' | 'failed'; board: Promise<Snapshot> } | null = null;

  function board(fresh: boolean): Promise<Snapshot> {
    if (last && (last.state === 'reading' || now() - last.at < (fresh || last.state === 'failed' ? PAUSE : KEEP))) return last.board;
    const at = now();
    const mine: typeof last = { at, state: 'reading', board: readBoard({ config, github, now: at, dryRun, cache }) };
    mine.board.then(() => { mine.state = 'read'; }, () => { mine.state = 'failed'; });
    last = mine;
    return mine.board;
  }

  return async (request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname !== '/api/board') return answer(404, { error: { code: 'not-found', text: 'There is nothing at this address.' } });
    if (request.method !== 'GET') return answer(405, { error: { code: 'not-allowed', text: 'The board can only be read here.' } }, { Allow: 'GET' });
    try {
      return answer(200, await board(searchParams.get('fresh') === '1'));
    } catch (e) {
      return answer(502, { error: e instanceof Refused ? e.problem : { code: 'github-down', text: 'The board could not make sense of what GitHub answered. Try again in a minute.' } });
    }
  };
}
