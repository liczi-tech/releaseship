// The board's data from the local server (server/api.ts), read again every minute while somebody looks at it.
import { Refused, type Problem, type Snapshot, type Source } from '../contract.ts';

const EVERY = 60_000;
const offline: Problem = { code: 'offline', text: 'The local server does not answer. Check that it is still running.' };

export function createLiveSource({ fetch = (...request) => globalThis.fetch(...request) }: { fetch?: typeof globalThis.fetch } = {}): Source {
  let snapshot: Snapshot | null = null;
  let problem: Problem | null = null;
  let asking = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  async function ask(fresh = false) {
    if (asking) { again ||= fresh; return; } // the open question may be answered from the server's cache
    asking = true;
    clearTimeout(timer);
    try {
      const answer = await fetch(fresh ? '/api/board?fresh=1' : '/api/board');
      const body = await answer.json();
      if (answer.ok) { snapshot = body; problem = null; } else problem = body.error ?? offline;
    } catch { problem = offline; }
    asking = false;
    for (const listener of listeners) listener();
    if (again) { again = false; return ask(true); }
    if (listeners.size) timer = setTimeout(() => { if (!document.hidden) ask(); }, EVERY); // a hidden page asks when it is shown again
  }
  const shown = () => { if (!document.hidden) ask(); };

  return {
    getSnapshot: () => snapshot,
    getProblem: () => problem,
    subscribe(listener) {
      if (listeners.size === 0) { document.addEventListener('visibilitychange', shown); ask(); }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) { document.removeEventListener('visibilitychange', shown); clearTimeout(timer); }
      };
    },
    refresh: () => { ask(true); },
    release: () => Promise.reject(new Refused({ code: 'not-built', text: 'The board cannot start releases yet.' })),
  };
}
