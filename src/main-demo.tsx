import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { createDemoSource } from './demo/source.ts';
import { Board } from './ui/Board.tsx';

const root = document.getElementById('root')!;
// The list of boards leads here with "?tour". A reload does not begin it again.
const asked = new URLSearchParams(location.search).has('tour');
if (asked) history.replaceState(null, '', location.pathname + location.hash);
// The single file has no page to go back to: scripts/bundle.mjs takes the address out.
createRoot(root).render(<Board source={createDemoSource()} home={root.dataset.home} tour={asked ? 'start' : 'offer'} />);
