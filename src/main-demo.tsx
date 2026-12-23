import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { createDemoSource } from './demo/source.ts';
import { Board } from './ui/Board.tsx';

createRoot(document.getElementById('root')!).render(<Board source={createDemoSource()} />);
