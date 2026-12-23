import { createRoot } from 'react-dom/client';
import './ui/style.css';
import { createLiveSource } from './live/source.ts';

const source = createLiveSource();
createRoot(document.getElementById('root')!).render(<p>{source.getProblem()?.text}</p>);
