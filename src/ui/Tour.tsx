// The tour of a board, and what stands at the top right: the way to it, and to the project. The tour shows and explains. It never picks, chooses or starts anything.
import { useLayoutEffect, useRef } from 'react';
import type { App, AppId } from '../contract.ts';
import { appStatus, wayBack } from '../model.ts';
import { useBoard } from './context.ts';
import { GitHubMark, Question } from './marks.tsx';
import { byName } from './order.ts';
import { ProjectLink } from './parts.tsx';

/** Where the tour is. `app`: the page it shows for that, null for the dashboard. The address stays as it is. */
export interface TourAt { step: string; app: AppId | null }
export const TOUR_START: TourAt = { step: 'row', app: null };

/** Whether this device was offered the tour already. Without storage it is offered again, which harms nobody. */
export function wasOffered(storage: () => Pick<Storage, 'getItem'>): boolean {
  try { return storage().getItem('tour') !== null; } catch { return false; }
}
export function keepOffered(storage: () => Pick<Storage, 'setItem'>): void {
  try { storage().setItem('tour', 'seen'); } catch { /* storage is off */ }
}

/** `start` null: no board is open, so the way leads to the tour of the demo. In a tab of its own, because Back would sign the person out. */
export function Corner({ start, decline }: { start: (() => void) | null; /** Only while the tour is offered. */ decline: (() => void) | null }) {
  const name = <><Question /><span>App tour</span></>;
  return (
    <section className="corner" aria-label="Help">
      {/* When it goes, the focus goes on to the button with the same key. */}
      {start && decline ? <p className="invite sub">New here? The tour shows how it works.<button className="link" onClick={start}>Take the tour</button><button className="link" data-key="tour" onClick={decline}>Not now</button></p> : null}
      <div className="ways-out">
        {start ? <button className="btn quiet" id="tour" data-key="tour" title="App tour" onClick={start}>{name}</button>
          : <a className="btn quiet" data-key="tour" title="App tour" href="/demo?tour" target="_blank" rel="noopener noreferrer">{name}</a>}
        <ProjectLink className="btn quiet"><GitHubMark /></ProjectLink>
      </div>
    </section>
  );
}

interface Step { id: string; title: string; text: string; /** What it points at: the first of these that is on the page. */ at: string[]; app?: AppId }

/** What this board has something to show for. A board that still loads can get more steps, and never loses one. */
function useSteps(): Step[] {
  const { config, snapshot, goal, goals, busy } = useBoard();
  const apps = [...config.apps].sort(byName);
  const status = (a: App) => appStatus(config, a, snapshot, goal.id);
  /** Once found, the same app until the end, so that no step jumps to another row. */
  const kept = useRef<{ ready?: App | undefined; waits?: App | undefined; back?: App | undefined }>({});
  const { current: k } = kept;
  k.ready ??= apps.find((a) => status(a).kind === 'ready' && !busy(a));
  k.waits ??= k.ready ?? apps.find((a) => status(a).waiting);
  k.back ??= [k.ready, ...apps].find((a) => a && wayBack(config, a, snapshot, goal.id));
  const key = (what: string, app: App) => `[data-key="${CSS.escape(`${what}-${app.id}`)}"]`;
  const row = (app: App) => `tr:has(${key('app', app)})`;
  return [
    { id: 'row', title: 'What runs where', text: 'Each row is an app, and each column an environment. A cell says which version is there, and whether it is healthy.', at: [row(k.waits ?? apps[0]!)] },
    goals.length > 1 && { id: 'where', title: 'Choose where to deploy', text: `“Deploy here” makes a column the place that you deploy to. Now it is ${goal.name}.`, at: ['.matrix thead tr'] },
    k.waits && { id: 'waits', title: 'What waits', text: `This is what ${goal.name} does not have yet. Open it to read every change before you decide.`, at: [`${row(k.waits)} .what`] },
    k.ready && { id: 'list', title: 'Pick and approve', text: 'Tick an app, and it goes into the list “To deploy”. Nothing goes out before you approve that list.', at: ['.list', `.tick:has(${key('tick', k.ready)})`] },
    { id: 'follow', title: 'Follow a release', text: '“Deployments” shows how far each release is, and what went out before. On a real board, “Open in GitHub” leads to the workflow run.', at: ['[data-key="nav-deployments"]'] },
    k.back && { id: 'app', title: 'The page of an app', text: 'Each app has a page with all its releases. “Roll back…” goes back to a version that ran before, and asks you first.', at: ['.stage:not(.tile):has(> .btn)', '.flow'], app: k.back.id },
  ].filter((s) => Boolean(s)) as Step[];
}

const GAP = 12;
/** Keeps the frame on what the step is about, and the step beside it, also when the page moves or draws it again. */
function follow(frame: HTMLElement, card: HTMLElement, at: string[]): () => void {
  let next = 0;
  let side: string | undefined;
  let size = '';
  const draw = () => {
    next = requestAnimationFrame(draw);
    const [width, height] = [document.documentElement.clientWidth, innerHeight];
    const target = at.map((s) => document.querySelector(s)).find((el) => el?.getClientRects().length);
    frame.hidden = !target;
    if (target && size !== `${width} ${height}`) { // for the first time, or the window has another size
      [size, side] = [`${width} ${height}`, undefined];
      const { top, bottom } = target.getBoundingClientRect();
      if (top < 0 || bottom > height) target.scrollIntoView({ block: 'center' });
    }
    const { offsetWidth: w, offsetHeight: h } = card;
    let [x, y] = [(width - w) / 2, (height - h) / 2];
    if (target) {
      const box = target.getBoundingClientRect();
      const room = { below: height - box.bottom - h, above: box.top - h, left: box.left - w, right: width - box.right - w };
      side ??= Object.entries(room).find(([, left]) => left >= 2 * GAP)?.[0] ?? 'below';
      x = side === 'left' ? box.left - w - GAP : side === 'right' ? box.right + GAP : box.left;
      y = side === 'above' ? box.top - h - GAP : side === 'below' ? box.bottom + GAP : box.top;
      Object.assign(frame.style, { left: `${box.left - 4}px`, top: `${box.top - 4}px`, width: `${box.width + 8}px`, height: `${box.height + 8}px` });
    }
    const within = (n: number, most: number) => Math.max(GAP, Math.min(n, most - GAP));
    Object.assign(card.style, { left: `${within(x, width - w)}px`, top: `${within(y, height - h)}px` });
  };
  draw();
  return () => cancelAnimationFrame(next);
}

/** A modal dialog over the whole window, so nothing beside the step can be pressed. The browser keeps the focus in it, and Escape closes it. `close` comes only after the focus is back on the button, and would end a tour that was just begun again, so `cancel` ends it. */
export function Tour({ at, go, end }: { at: TourAt; go: (at: TourAt) => void; end: () => void }) {
  const steps = useSteps();
  const n = Math.max(0, steps.findIndex((s) => s.id === at.step));
  const { id, title, text, at: targets } = steps[n]!;
  const [dialog, frame, card, on] = [useRef<HTMLDialogElement>(null), useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null), useRef<HTMLButtonElement>(null)];
  const last = n === steps.length - 1;
  const to = (s: Step) => go({ step: s.id, app: s.app ?? null });
  useLayoutEffect(() => { dialog.current!.showModal(); on.current!.focus(); }, []);
  useLayoutEffect(() => {
    if (!dialog.current!.contains(document.activeElement)) on.current!.focus(); // the first step has no "Back"
    return follow(frame.current!, card.current!, targets);
  }, [id]);
  return (
    <dialog ref={dialog} className="tour" aria-labelledby="tour-title" aria-describedby="tour-text" onCancel={end} onClose={end}>
      <div className="spot" ref={frame} />
      <div className="step" ref={card}>
        <div aria-live="polite"><h2 id="tour-title">{title}</h2><p id="tour-text">{text}</p></div>
        <div className="buttons"><span className="sub grow">{n + 1} of {steps.length}</span>
          {last ? null : <button className="link" onClick={end}>Skip</button>}
          {n ? <button className="btn quiet" onClick={() => to(steps[n - 1]!)}>Back</button> : null}
          <button ref={on} className="btn primary" onClick={() => (last ? end() : to(steps[n + 1]!))}>{last ? 'Done' : 'Next'}</button></div>
      </div>
    </dialog>
  );
}
