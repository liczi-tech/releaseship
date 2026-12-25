// The small drawn parts: status marks, icons, and the logo, which moves while there is nothing to show.
import { useEffect, useState } from 'react';

export type MarkKind = 'ok' | 'bad' | 'run' | 'back' | 'none' | 'drift' | 'build' | 'load';

const GLYPH: Record<MarkKind, string> = {
  ok: 'M8 12.4l2.8 2.8L16 9.6',
  bad: 'M9 9l6 6M15 9l-6 6',
  run: 'M12 16V8.4M8.8 11.4L12 8.2l3.2 3.2',
  back: 'M15.6 15.4a4 4 0 0 0-3.8-5.6H8.6M10.8 7.4L8.4 9.8l2.4 2.4',
  none: 'M9 12h6',
  load: 'M8.2 12h.01M12 12h.01M15.8 12h.01',
  drift: 'M8 10.2h7.6l-1.8-1.8M16 13.8H8.4l1.8 1.8',
  build: 'M9.4 9.9a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M14.6 9.9a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M9.4 16.7a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M9.4 9.9v4.2M14.6 9.9c0 2.6-5.2 1.6-5.2 4.2',
};

/** The status mark: a hexagon, like the scales of the family logo. The sign inside carries the meaning, colour only helps. */
export const Mark = ({ kind, tone = kind, name }: { kind: MarkKind; tone?: string; name?: string }) => (
  <svg className={`mark ${tone}`} viewBox="0 0 24 24" {...(name ? { role: 'img', 'aria-label': name } : { 'aria-hidden': true })}>
    <path className="shape" d="M7.5 4h9L21 12l-4.5 8h-9L3 12z" />
    <path className="glyph" d={GLYPH[kind]} />
  </svg>
);

const Icon = ({ name, d }: { name: string; d: string }) => <svg className={`icon ${name}`} viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;
export const Chevron = () => <Icon name="chevron" d="M4 6l4 4 4-4" />;
export const Arrow = () => <Icon name="arrow" d="M2.5 8h10M9 4.5L12.5 8 9 11.5" />;
export const Check = () => <Icon name="check" d="M3 8.5l3.2 3.2L13 4.8" />;
export const Up = () => <Icon name="up" d="M8 13V3.5M4 7l4-4 4 4" />;
export const Cross = () => <Icon name="cross" d="M4 4l8 8M12 4l-8 8" />;
export const Question = () => <Icon name="question" d="M8 14.3A6.3 6.3 0 1 0 8 1.7a6.3 6.3 0 0 0 0 12.6M6.2 6.3a1.85 1.85 0 1 1 2.7 1.6c-.6.4-.9.7-.9 1.3M8 11.4h.01" />;
/** GitHub's own mark, for a link to GitHub. */
export const GitHubMark = () => <svg className="github" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" /></svg>;
export const Dots = () => (
  <svg className="dots" viewBox="0 0 10 16" aria-hidden="true">
    {[3, 8, 13].flatMap((y) => [2.5, 7.5].map((x) => <circle key={`${x} ${y}`} cx={x} cy={y} r={1.3} />))}
  </svg>
);

export const Logo = () => <svg className="logo" viewBox="30 64 188 128" aria-hidden="true"><path className="one" d="M45 72h30.4a8 8 0 0 1 6.9 4l27.7 48a8 8 0 0 1 0 8l-27.7 48a8 8 0 0 1-6.9 4H45a8 8 0 0 1-6.9-12l23.1-40a8 8 0 0 0 0-8L38.1 84A8 8 0 0 1 45 72Z" /><path className="two" d="M103 72h70.4a8 8 0 0 1 6.9 4l27.7 48a8 8 0 0 1 0 8l-27.7 48a8 8 0 0 1-6.9 4H103a8 8 0 0 1-6.9-12l23.1-40a8 8 0 0 0 0-8L96.1 84a8 8 0 0 1 6.9-12Z" /></svg>;

/** Milliseconds until it is there. The stylesheet has the same for the eye, so that it also counts before this code runs. */
const SOON = 200;
const LONG = 10_000;
/** Only where nothing else is on the screen. `text` says what the page waits for. index.html has the same one for the first paint. */
export function Waiting({ text, small = false }: { text: string; small?: boolean }) {
  const [after, setAfter] = useState(0);
  /** When the wait before this one still shows its logo, this one goes on without a gap. */
  const [on] = useState(() => [...document.querySelectorAll('.waiting')].some((el) => getComputedStyle(el).visibility === 'visible'));
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    // The page does not ask GitHub while nobody looks at it, so that time does not count.
    const count = () => { timers.forEach(clearTimeout); timers = document.hidden ? [] : [SOON, LONG].map((ms) => setTimeout(() => setAfter((n) => Math.max(n, ms)), ms)); };
    count();
    document.addEventListener('visibilitychange', count);
    return () => { timers.forEach(clearTimeout); document.removeEventListener('visibilitychange', count); };
  }, []);
  const now = after === LONG ? 'GitHub is slow to answer. Still reading…' : text;
  return (
    <div className={`waiting${small ? ' small' : ''}${on ? ' on' : ''}`}>
      <Logo />
      <p aria-hidden="true">{now}</p>
      {/* It is empty first, because a screen reader reads out what changes in it. */}
      <p className="sr" role="status">{after ? now : ''}</p>
    </div>
  );
}
