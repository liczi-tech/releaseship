import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { createDemoSource } from './demo/source.ts';
import { Board } from './ui/Board.tsx';

const root = document.getElementById('root')!;
// The single file has no page to go back to: scripts/bundle.mjs takes the address out.
createRoot(root).render(<Board source={createDemoSource()} home={root.dataset.home} />);
