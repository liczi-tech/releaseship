import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { boardFrom } from './live/board-file.ts';
import { createSignIn } from './live/sign-in.ts';
import { createLiveSource } from './live/source.ts';
import { Board } from './ui/Board.tsx';

// The browser can bring a page back from its memory, with what the person before could see.
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

/** A browser that keeps nothing for this page throws already when it is asked for the storage. Then nobody can sign in, and the page says so. */
function storage() {
  try { return sessionStorage; } catch { return { getItem: () => null, setItem: () => { throw new Error('no storage'); }, removeItem: () => {} }; }
}

const now = () => Date.now();
const login = createSignIn({ storage: storage(), location, history, fetch, now });
// Before anything is drawn, and before React starts: this takes the code of a sign-in out of the address.
const trouble = await login.finish();
createRoot(document.getElementById('root')!).render(<Board source={createLiveSource({ login, trouble, board: boardFrom(location.search), fetch, now })} />);
