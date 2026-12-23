import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { createLiveSource } from './live/source.ts';
import { Board } from './ui/Board.tsx';

createRoot(document.getElementById('root')!).render(<Board source={createLiveSource()} />);
