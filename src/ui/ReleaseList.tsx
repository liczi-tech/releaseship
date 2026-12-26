// The list to approve, its order, and what became of the approved runs.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Pressed } from 'react';
import type { App, AppId, EnvId, Problem, Release, Run, RunItem, Version } from '../contract.ts';
import { moveBefore, releaseAction, releaseFirst, splitByTarget, type PlanItem } from '../model.ts';
import { useBoard } from './context.ts';
import { Cross, Dots, Mark, Up, type MarkKind } from './marks.tsx';
import { AppLink, Bar, ConfigurationOnly, Count, CountsFromBefore, lasting, LookInGitHub, ManualSteps, Migration, Move, NO_ANSWER, Outside, plural, Progress, RunMark, SetupGuide, uncheckedMigrations, Unready, Ver, Way } from './parts.tsx';

/** What a start said, and which environment it was for. Without one it is about the whole board. */
export type Refusal = Problem & { env?: EnvId };

interface Props {
  /** The runs to tell about, newest first. */
  runs: Run[];
  /** Starts that GitHub accepted, but whose run is not visible yet. */
  sent: { url: string | null; apps: AppId[]; run: Run }[];
  /** Apps whose last start got no answer, or whose run never showed up. */
  held: { app: AppId; env: EnvId; to: Version; run?: string }[];
  /** The person allows another start of a held app. */
  allow: (app: AppId, env: EnvId) => void;
  refusals: Refusal[];
  inOrder: boolean;
  setInOrder: (on: boolean) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  sending: boolean;
  approve: () => void;
  /** Null while a start is so new that forgetting it could send it twice. */
  clear: (() => void) | null;
  say: (text: string) => void;
}
type Item = PlanItem<Release>;

const Refused = ({ problem: { code, text, env, guide } }: { problem: Refusal }) => {
  const { goal, goals, at } = useBoard();
  return <div className="advice warn" data-refusal={code} data-env={goals.length > 1 ? env : undefined} tabIndex={-1}>{env === undefined || env === goal.id ? '' : `${at(env).goal.name}: `}{text}{guide ? <p><SetupGuide to={guide} /></p> : null}</div>;
};
/** A start without an answer. It has the focus like a refusal, and says what another try can do. */
function Held({ app, env, to, accepted, allow }: { app: App; env: EnvId; to: Version; /** GitHub named its run. */ accepted: boolean; allow: () => void }) {
  const { goals, named } = useBoard();
  const on = named(env);
  const what = <>{app.name} <Ver app={app.id} v={to} />{on}</>;
  return (
    <div className="advice warn" data-refusal="maybe-started" data-env={goals.length > 1 ? env : undefined} tabIndex={-1}>
      <p>{accepted ? <>GitHub took the start of {what}, but shows no run of it</> : <>No answer came back for {what}</>}, so it may have started. <LookInGitHub app={app} />. If it did start and you allow another try, it can be deployed twice.</p>
      <p><button className="btn quiet" aria-label={`Allow another try: ${app.name}${on}`} onClick={allow}>Allow another try</button></p>
    </div>
  );
}
export const TRIAL = 'Trial: the workflow accepted the list, and nothing was deployed.';

/** Drags a row with pointer events, because HTML drag and drop does not work on touch screens. The rows stay as they
    are while new data arrives: only their `transform` changes, and the new order is taken over on the drop. */
function useDrag(drop: (id: AppId, before: AppId | null) => void) {
  const [held, setHeld] = useState<{ id: AppId; rows: Item[] } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function start(e: Pressed<HTMLButtonElement>, id: AppId, items: Item[]) {
    if (e.button !== 0 || stop.current) return;
    const grip = e.currentTarget;
    const row = grip.closest('li')!;
    const scroller = row.closest('.list-body')!;
    const rows = [...row.parentElement!.children] as HTMLElement[];
    const boxes = rows.map((el) => el.getBoundingClientRect());
    const from = rows.indexOf(row);
    const own = boxes[from]!;
    const [startY, startScroll] = [e.clientY, scroller.scrollTop];
    let to = from;
    const onMove = (ev: PointerEvent) => {
      const edge = scroller.getBoundingClientRect();
      if (ev.clientY < edge.top + 30) scroller.scrollTop -= 10; else if (ev.clientY > edge.bottom - 30) scroller.scrollTop += 10;
      const shift = Math.max(boxes[0]!.top - own.top, Math.min(boxes.at(-1)!.bottom - own.bottom, ev.clientY - startY + scroller.scrollTop - startScroll));
      const middle = (i: number) => boxes[i]!.top + boxes[i]!.height / 2;
      to = from;
      while (to > 0 && own.top + shift < middle(to - 1)) to -= 1;
      while (to >= from && to + 1 < rows.length && own.bottom + shift > middle(to + 1)) to += 1;
      rows.forEach((el, i) => {
        const y = i === from ? shift : i >= to && i < from ? own.height : i > from && i <= to ? -own.height : 0;
        el.style.transform = y ? `translateY(${y}px)` : '';
      });
    };
    const end = (keep: boolean) => {
      stop.current?.();
      setHeld(null);
      if (keep && to !== from) drop(id, items.filter((i) => i.app.id !== id)[to]?.app.id ?? null);
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); end(false); } };
    stop.current = () => {
      stop.current = null;
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onCancel);
      removeEventListener('keydown', onKey, true);
      for (const el of rows) el.style.transform = '';
    };
    grip.setPointerCapture(e.pointerId);
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onCancel);
    addEventListener('keydown', onKey, true);
    setHeld({ id, rows: items });
  }
  return { held, start };
}

/** How one app of a run went. */
function RunLine({ run, item, app }: { run: Run; item: RunItem; app: App }) {
  const board = useBoard();
  /** Of the run, whichever is chosen. */
  const { snapshot, goal, named, ask, mayAsk, unreadTo } = run.env === null ? board : board.at(run.env);
  const here = run.env === null ? undefined : snapshot.apps[app.id]?.[goal.id];
  const open = item.state === 'waiting' || item.state === 'running';
  // Nobody knows how an unknown run ended, so its open steps are not known either.
  const state = run.status === 'unknown' && open ? 'unknown' : item.state;
  /** Only a reported result, and never the end of the run. */
  const healthy = state === 'done' && !run.dryRun && item.result === 'done';
  const failedNow = state === 'failed' && here?.wanted !== undefined && here.wanted === item.to;
  const [kind, name]: [MarkKind, string] = state === 'failed' ? ['bad', 'Failed'] : healthy ? ['ok', 'Done'] : ['none', state === 'done' && run.dryRun ? 'Trial' : 'No result'];
  return (
    <li>
      {state === 'running' || state === 'waiting' ? <RunMark item={item} /> : <Mark kind={kind} name={name} />}
      <div className="grow"><AppLink app={app} at={`run-${app.id}`} /><div className="sub"><Move app={app.id} from={item.from} to={item.to} />{named(run.env)}</div>
        <div className={`sub ${state === 'failed' ? 'alarm' : ''}`}>
          {state === 'running' || state === 'waiting' ? <Progress run={run} item={item} /> : (
            <>
              {state === 'failed' ? <>Failed.{failedNow && here ? here.version === null ? ' What runs now is not known.' : <> <Ver app={app.id} v={here.version} /> still runs.</> : null}</>
                : healthy ? `Healthy${item.took === undefined || !lasting(item.took) ? '' : ` after ${lasting(item.took)}`}. ${run.env === null ? 'Nobody knows on which environment' : `Runs on ${goal.name}`}`
                  : state === 'done' ? run.dryRun ? 'Nothing was deployed' : item.result === 'running' ? 'The run ended, and Argo CD still deploys this version.' : 'The run ended without an error, but Argo CD reported nothing for this version since it began.'
                    : NO_ANSWER}
              <Way run={run} item={item} {...(healthy ? { at: 5 as const, look: 'now' as const } : { look: state === 'failed' ? 'bad' as const : state === 'done' && item.result === 'running' ? 'still' as const : 'lost' as const })} />
            </>
          )}
        </div>
        {item.notes?.map((text) => <p key={text} className="sub lines">{text}</p>)}
      </div>
      {!failedNow || !here || here.version === null || !mayAsk(app) ? null : unreadTo(app, here.version) === 'loading' ? <Unready app={app} unread="loading" look="quiet" />
        : releaseAction(snapshot.config, app, snapshot, here.version, goal.id).action ? <button className="btn quiet" aria-label={`Put back… ${app.name}${named(run.env)}`} onClick={() => ask(app, here.version!)}>Put back…</button> : null}
    </li>
  );
}

/** What there is to say about a run as a whole. */
function RunNote({ run, back }: { run: Run; back: number }) {
  const { named } = useBoard();
  const link = run.url ? <p><Outside href={run.url} aria-label="Open in GitHub: the whole run">Open in GitHub</Outside></p> : null;
  const trial = run.dryRun && run.status === 'done';
  const returned = back ? `${plural(back, 'app')} ${run.status === 'refused' || trial ? '' : 'after it did not start and '}${back === 1 ? 'is' : 'are'} back in the list${named(run.env, 'for')}.` : null;
  if (trial) return <div className="advice"><p>{TRIAL}</p><Bar trial at={3} look="now" />{link}{returned ? <p>{returned}</p> : null}</div>;
  if (run.status === 'refused') return <div className="advice warn"><p className="top">The workflow refused the list{named(run.env, 'for')}</p><Bar trial={run.dryRun} at={1} look="bad" />{run.refusal.map((text) => <p key={text}>{text}</p>)}{link}{returned ? <p>{returned}</p> : null}</div>;
  const told = (...states: RunItem['state'][]) => run.items.some((i) => states.includes(i.state));
  const stopped = run.items.find((i) => i.state === 'not-started');
  if (run.status === 'unknown' && !told('waiting', 'running', 'unknown')) return <div className="advice warn"><p>{stopped ? 'The run ended before every app had started.' : NO_ANSWER}</p>{stopped ? <Bar trial={run.dryRun} at={stopped.part} look="still" /> : null}{link}{returned ? <p>{returned}</p> : null}</div>;
  if (run.status === 'failed' && !told('failed', 'unknown', 'not-started')) return <div className="advice warn"><p>The run failed, but not at one of the apps.</p>{link}</div>;
  return returned ? <p className="advice warn">{returned}</p> : null;
}

export function ReleaseList({ inOrder, setInOrder, open, setOpen, sending, approve, allow, clear, say, ...news }: Props) {
  const { config, snapshot, goal, goals, at, named, list, plan, setList, choose, unreadTo, again, current } = useBoard();
  /** The bar of an app while its start has no answer yet. */
  const askedFor = (app: App) => { const now = current(app); return now?.item.part === 0 && !now.run.url ? <div className="sub"><Progress {...now} /></div> : null; };
  /** Chosen before, and since then something about it could not be read. */
  const unread = config.apps.filter((a) => list.has(a.id) && !plan.some((i) => i.app.id === a.id) && unreadTo(a, list.get(a.id)!));
  const apart = !snapshot.can.orderAcrossTargets && splitByTarget(config, plan.map((i) => ({ app: i.app.id }))).length > 1;
  const ordered = inOrder && !apart;
  const answers = useRef<HTMLDivElement>(null);
  const read = useRef<Refusal[]>([]);
  useLayoutEffect(() => {
    const fresh = news.refusals.find((p) => !read.current.includes(p));
    read.current = news.refusals;
    if (fresh) answers.current!.querySelector<HTMLElement>(`[data-refusal="${fresh.code}"]${goals.length > 1 && fresh.env ? `[data-env="${CSS.escape(fresh.env)}"]` : ''}`)?.focus();
  }, [news.refusals]);

  function moveItem(id: AppId, before: AppId | null) {
    const next = moveBefore(list, id, before);
    if ([...next.keys()].join() !== [...list.keys()].join()) {
      setList((now) => moveBefore(now, id, before));
      setInOrder(true);
      const ids = [...next.keys()].filter((x) => plan.some((i) => i.app.id === x));
      say(`${config.apps.find((a) => a.id === id)!.name} is now ${ids.indexOf(id) + 1} of ${ids.length}.${apart ? '' : ' Apps deploy in this order.'}`);
    }
    // React keeps the focus on a row that it moves, so it can be set before the rows change places.
    document.getElementById(`grip-${id}`)?.focus({ preventScroll: true });
  }
  const { held, start } = useDrag(moveItem);
  const rows = held?.rows ?? plan;
  // What stands above the rows waits too, or it would push them away under the pointer.
  const still = useRef(news);
  if (!held) still.current = news;
  const { runs, sent, held: unanswered } = still.current;
  const refusals = still.current.refusals.filter((p) => p.code !== 'maybe-started'); // told per app, by Held
  function moveBy(id: AppId, step: 1 | -1) {
    const ids = plan.map((i) => i.app.id);
    const to = ids.indexOf(id) + step;
    if (!held && to >= 0 && to < ids.length) moveItem(id, step < 0 ? ids[to]! : ids[to + 1] ?? null);
  }

  // An app is told about once for each environment, by its newest run.
  const told = new Set<string>();
  const story = runs.map((run) => ({
    run,
    back: run.items.filter((i) => i.state === 'not-started' && run.env !== null && at(run.env).plan.some((p) => p.app.id === i.app && p.to === i.to)).length,
    lines: run.status === 'refused' ? [] : run.items.filter((i) => i.state !== 'not-started' && !told.has(JSON.stringify([run.env, i.app])) && told.add(JSON.stringify([run.env, i.app]))),
  }));
  const going = runs.some((r) => r.status === 'running');
  const plain = sent.length === 0 && unanswered.length === 0 && runs.length > 0 && runs.every((r) => (r.status === 'done' || r.status === 'failed') && r.items.every((i) => i.state !== 'unknown'));
  const inRow = (p: Refusal) => p.env === goal.id && rows.some((i) => i.app.id === p.app);
  const general = refusals.filter((p) => !inRow(p));
  const over = runs.length > 0 || sent.length > 0 || general.length > 0;
  const busy = over || unanswered.length > 0;
  const orderButton = (on: boolean, text: string) => <button aria-pressed={ordered === on} disabled={on && apart} onClick={() => setInOrder(on)}>{text}</button>;

  return (
    <aside className={`list card${open ? ' open' : ''}${rows.length || busy || unread.length ? '' : ' empty'}`} aria-labelledby="list-title">
      <div className="list-head"><h2 id="list-title" tabIndex={-1}>To deploy{named(goal.id, 'to')}<Count n={plan.length} /></h2>
        <button className="btn line review" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : plan.length ? 'Review' : 'Show'}</button></div>
      <div className="list-body" ref={answers}>
        {busy ? (
          <section>
            <div className="list-sub"><h3>{going ? 'Deploying' : plain ? 'Finished' : 'Last runs'}</h3>{going || !clear || !over ? null : <button className="link" onClick={clear}>Clear</button>}</div>
            {general.map((p, i) => <Refused key={i} problem={p} />)}
            {unanswered.map(({ app: id, env, to, run }) => { const app = config.apps.find((a) => a.id === id); return app ? <Held key={`${env} ${id}`} app={app} env={env} to={to} accepted={run !== undefined} allow={() => allow(id, env)} /> : null; })}
            {sent.map((s) => <p key={`${s.run.env} ${s.apps.join()}`} className="advice">Sent: {s.apps.map((id) => config.apps.find((a) => a.id === id)?.name).join(', ')}{named(s.run.env)}. <Outside href={s.url}>Waiting for GitHub to show the run.</Outside> <Bar at={0} look={s.run.items.some((i) => i.state === 'unknown') ? 'lost' : 'now'} trial={s.run.dryRun} /></p>)}
            {story.map(({ run, lines, back }) => (
              <div key={run.id}>
                {lines.length ? <ul>{lines.map((item) => {
                  const app = config.apps.find((a) => a.id === item.app);
                  return app ? <RunLine key={item.app} run={run} item={item} app={app} /> : null;
                })}</ul> : null}
                <RunNote run={run} back={back} />
              </div>
            ))}
          </section>
        ) : null}
        {rows.length ? (
          <ol className={`chosen${held ? ' sorting' : ''}`}>
            {rows.map(({ app, from, to, releases }, i) => (
              <li key={app.id} data-app={app.id} className={held?.id === app.id ? 'dragged' : undefined}>
                {rows.length > 1 ? (
                  <button className="grip" id={`grip-${app.id}`} aria-label={`Move ${app.name}, ${i + 1} of ${rows.length}. Drag, or use the up and down arrow keys.`}
                    onPointerDown={(e) => start(e, app.id, rows)}
                    onKeyDown={(e) => { const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : null; if (step) { e.preventDefault(); moveBy(app.id, step); } }}>
                    <Dots />{ordered ? <span className="place">{i + 1}</span> : null}
                  </button>) : null}
                <div className="grow"><AppLink app={app} at={`list-${app.id}`} /><div className="sub"><Move app={app.id} from={from} to={to} /></div>
                  <div className="sub">{plural(releases.length, 'release')} {releases.some((r) => r.migration) ? <Migration /> : releases.length && releases.every((r) => r.configuration) ? <ConfigurationOnly /> : null}</div>
                  <div className="sub">{uncheckedMigrations(releases)}</div>
                  <CountsFromBefore app={app} v={to} />
                  {releaseFirst(config, app, snapshot, to, goal.id) ? <div className="sub">Its release runs first in {app.repo} and gives it a number</div> : null}
                  {askedFor(app)}
                  {refusals.filter((p) => inRow(p) && p.app === app.id).map((p, n) => <Refused key={n} problem={p} />)}
                </div>
                {rows.length > 1 && i > 0 ? <button className="remove" aria-label={`Move ${app.name} up`} title="Move up" onClick={() => moveBy(app.id, -1)}><Up /></button> : null}
                <button className="remove" aria-label={`Remove ${app.name}`} title="Remove" onClick={() => choose(app, null)}><Cross /></button>
              </li>
            ))}
          </ol>
        ) : busy || unread.length ? null : <p className="sub">Nothing chosen yet. Add apps here, then approve them together. Nothing goes to {goal.name} before that.</p>}
        {unread.length ? <div className="advice warn"><p>Not everything about {unread.map((a) => a.name).join(', ')} could be read, so it does not go out with this list.</p><button className="btn quiet" onClick={again}>Read again</button></div> : null}
      </div>
      {plan.length ? (
        <div className="list-foot">
          {plan.length > 1 ? <div className="themes two" role="group" aria-label="How to deploy">{orderButton(false, 'All at once')}{orderButton(true, 'In this order')}</div> : null}
          <button className="btn primary" disabled={sending || held !== null} onClick={approve}>Approve and deploy {plural(plan.length, 'app')}{named(goal.id, 'to')}</button>
          {plan.length > 1 ? <p className="sub">{apart ? 'Different workflows release these apps, so they cannot wait for each other. If one fails, the others carry on.'
            : inOrder ? 'Each app starts when the one above it is healthy. If one fails, the rest does not start.' : 'All start together. If one fails, the others carry on. Drag to set an order.'}</p> : null}
          <details><summary>Do it in GitHub instead</summary><ManualSteps items={plan} inOrder={ordered} /></details>
        </div>
      ) : null}
    </aside>
  );
}
