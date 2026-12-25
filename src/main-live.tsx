import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { boardFrom } from './live/board-file.ts';
import { createKept } from './live/kept.ts';
import { createSignIn, type Trouble } from './live/sign-in.ts';
import { createLiveSource } from './live/source.ts';
import { Board } from './ui/Board.tsx';
import { Waiting } from './ui/marks.tsx';

/** A browser that keeps nothing for this page throws already when it is asked for the storage. Then nobody can sign in, and the page says so. */
function storage(name: 'sessionStorage' | 'localStorage') {
  try { return globalThis[name]; } catch { return { getItem: () => null, setItem: () => { throw new Error('no storage'); }, removeItem: () => {} }; }
}

const now = () => Date.now();
const kept = createKept({ storage: storage('localStorage'), now });
addEventListener('storage', (e) => kept.heard(e));
const login = createSignIn({ storage: storage('sessionStorage'), location, history, fetch, now, kept });
const root = createRoot(document.getElementById('root')!);

const returning = new URLSearchParams(location.search).has('state'); // from GitHub
// Before anything is drawn: this takes the code of a sign-in out of the address.
const finishing = login.finish();
if (returning) root.render(<main className="alone"><Waiting text="Finishing the sign-in…" /></main>);

// Back can bring this page out of the browser's memory, for the next person at this computer. So it is empty when it goes
// there, and when it returns nobody stays signed in, not even by a sign-in that was still finishing.
let left = false;
addEventListener('pagehide', () => { left = true; root.unmount(); });
addEventListener('pageshow', (e) => { if (e.persisted) void finishing.finally(() => { login.cameBack(); location.reload(); }); });

let shown: ReturnType<typeof createLiveSource> | undefined;
let pages = 0;
/** What the address names. Nothing of the board before is left: this one gets a source and a page of its own. */
function show(trouble: Trouble | null) {
  shown?.close();
  shown = createLiveSource({ login, trouble, board: boardFrom(location.search), kept, fetch, now });
  root.render(<Board key={pages++} source={shown} />);
}
const trouble = await finishing;
if (!left) show(trouble);

// The way between the list and a board stays in this document, where the browser can do that. With two documents, Back would
// bring the list out of the browser's memory, and that signs the person out.
if ('navigation' in globalThis) navigation.addEventListener('navigate', (e) => {
  const { pathname, search } = new URL(e.destination.url);
  if (!e.canIntercept || e.hashChange || e.navigationType === 'reload' || left || pathname !== '/' || !/^(\?board=.*)?$/.test(search)) return;
  e.intercept({ handler: async () => show(null) });
});
