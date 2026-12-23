import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { boardFrom } from './live/board-file.ts';
import { createSignIn } from './live/sign-in.ts';
import { createLiveSource } from './live/source.ts';
import { Board } from './ui/Board.tsx';

/** A browser that keeps nothing for this page throws already when it is asked for the storage. Then nobody can sign in, and the page says so. */
function storage() {
  try { return sessionStorage; } catch { return { getItem: () => null, setItem: () => { throw new Error('no storage'); }, removeItem: () => {} }; }
}

const now = () => Date.now();
const login = createSignIn({ storage: storage(), location, history, fetch, now });
const root = createRoot(document.getElementById('root')!);

// Before anything is drawn: this takes the code of a sign-in out of the address.
const finishing = login.finish();

// Back can bring this page out of the browser's memory, for the next person at this computer. So it is empty when it goes
// there, and when it returns nobody stays signed in, not even by a sign-in that was still finishing.
let left = false;
addEventListener('pagehide', () => { left = true; root.unmount(); });
addEventListener('pageshow', (e) => { if (e.persisted) void finishing.finally(() => { login.cameBack(); location.reload(); }); });

const trouble = await finishing;
if (!left) root.render(<Board source={createLiveSource({ login, trouble, board: boardFrom(location.search), fetch, now })} />);
