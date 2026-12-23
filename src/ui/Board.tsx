// The board. It draws a `Source` and owns what belongs to the page: the list, the search, open rows, the dialog, the address.
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { Refused, type App, type AppId, type Problem, type ReleaseRequest, type Run, type Snapshot, type Source, type Version } from '../contract.ts';
import { planList, returnedItems, splitByTarget, versionLabel } from '../model.ts';
import { AppPage } from './AppPage.tsx';
import { AskDialog } from './AskDialog.tsx';
import { BoardContext, type BoardView, type Page, type Question } from './context.ts';
import { Dashboard } from './Dashboard.tsx';
import { Deployments } from './Deployments.tsx';
import { Mark } from './marks.tsx';
import { ago } from './parts.tsx';
import { ReleaseList } from './ReleaseList.tsx';
import { SideBar } from './SideBar.tsx';

interface Route { app: AppId | null; page: Page }
/** #/deployments and #/apps/checkout are addresses, so Back works and a link to an app can be shared. */
function readRoute(before: Page): Route {
  const id = /^#\/apps\/(.+)$/.exec(location.hash)?.[1];
  if (id) try { return { app: decodeURIComponent(id), page: before }; } catch { /* a broken address: the dashboard */ }
  return { app: null, page: location.hash === '#/deployments' ? 'deployments' : 'dashboard' };
}

/** The address, and the focus that follows it: to the title, or back to the link that opened the page of an app. */
function useRoute(onLeave: () => void): Route {
  const [route, setRoute] = useState(() => readRoute('dashboard'));
  const last = useRef<Route>({ app: null, page: 'dashboard' });
  const opener = useRef<string | null>(null);
  useEffect(() => {
    const onChange = () => {
      const next = readRoute(last.current.page);
      if (!last.current.app && next.app) opener.current = document.activeElement?.getAttribute('data-key') ?? null;
      onLeave();
      setRoute(next);
    };
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);
  useLayoutEffect(() => {
    const from = last.current;
    last.current = route;
    if (route.app === from.app && route.page === from.page) return;
    scrollTo(0, 0);
    const link = from.app && !route.app && opener.current ? document.querySelector<HTMLElement>(`[data-key="${CSS.escape(opener.current)}"]`) : null;
    (link ?? document.getElementById('page-title'))?.focus();
  }, [route]);
  return route;
}

/** When the focused element disappears, the focus goes to the heading beside it instead of to the top of the page. */
function useFocusKept() {
  const last = useRef<HTMLElement | null>(null);
  const inList = useRef(false);
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      last.current = e.target as HTMLElement;
      if (!last.current.closest('dialog')) inList.current = last.current.closest('.list') !== null;
    };
    const onPress = () => { last.current = null; }; // a click beside everything takes the focus away on purpose
    addEventListener('focusin', onFocus);
    addEventListener('pointerdown', onPress, true);
    return () => { removeEventListener('focusin', onFocus); removeEventListener('pointerdown', onPress, true); };
  }, []);
  useLayoutEffect(() => {
    if (!last.current || document.activeElement !== document.body) return;
    if (last.current.isConnected) { last.current.focus({ preventScroll: true }); return; } // it was disabled for a moment
    for (const id of inList.current ? ['list-title', 'page-title'] : ['page-title']) {
      document.getElementById(id)?.focus({ preventScroll: true });
      if (document.activeElement !== document.body) return;
    }
  });
}

/** A start that was accepted. Its run may show up later, and sometimes without an id to know it by. */
interface Started { id: string | null; url: string | null; apps: AppId[]; known: Set<string> }
const isRunOf = (s: Started, run: Run) => (s.id ? run.id === s.id : !s.known.has(run.id) && run.items.some((i) => s.apps.includes(i.app)));

export function Board({ source }: { source: Source }) {
  const snapshot = useSyncExternalStore(source.subscribe, source.getSnapshot);
  const problem = useSyncExternalStore(source.subscribe, source.getProblem);
  const [list, setList] = useState(new Map<AppId, Version>());
  const [inOrder, setInOrder] = useState(false);
  const [find, setFind] = useState('');
  const [about, setAbout] = useState('');
  const [open, setOpen] = useState(new Set<AppId>());
  const [sheet, setSheet] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [failing, setFailing] = useState(false);
  const [refusals, setRefusals] = useState<Problem[]>([]);
  const [sending, setSending] = useState(false);
  const [seen, setSeen] = useState(new Set<string>());
  const [started, setStarted] = useState<Started[]>([]);
  const [said, say] = useState('');
  const [toast, setToast] = useState({ text: '', bad: false, on: false });
  const [arrived, setArrived] = useState<AppId | null>(null);
  const [, tick] = useReducer((n: number) => n + 1, 0);

  const route = useRoute(() => { setQuestion(null); setSheet(false); });
  const app = snapshot?.config.apps.find((a) => a.id === route.app) ?? null;
  const page = route.app && !app ? 'dashboard' : route.page;

  // "5 min ago" gets older even when nothing arrives.
  useEffect(() => { const timer = setInterval(tick, 30_000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!toast.on) return; const timer = setTimeout(() => setToast((t) => ({ ...t, on: false })), 4000); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { if (!arrived) return; const timer = setTimeout(() => setArrived(null), 1000); return () => clearTimeout(timer); }, [arrived]);
  useEffect(() => { if (problem) say(problem.text); }, [problem?.text]);
  useEffect(() => {
    const where = app?.name ?? (page === 'deployments' ? 'Deployments' : snapshot?.config.title);
    document.title = [where, snapshot?.kind === 'demo' ? 'ReleaseShip demo' : 'ReleaseShip'].filter(Boolean).join(', ');
  }, [app?.name, page, snapshot?.config.title, snapshot?.kind]);

  const before = useRef<Snapshot | null>(null);
  const returned = useRef(new Set<string>());
  /** What happened since the last snapshot. A poll that brings nothing new says nothing. */
  useLayoutEffect(() => {
    if (!snapshot) return;
    const old = before.current;
    before.current = snapshot;
    const running = snapshot.runs.filter((r) => r.status === 'running' && !seen.has(r.id));
    if (running.length) setSeen(new Set([...seen, ...running.map((r) => r.id)]));
    const ours = snapshot.runs.filter((r) => seen.has(r.id) || started.some((s) => isRunOf(s, r)));

    const ended = ours.filter((r) => r.status !== 'running' && !returned.current.has(r.id));
    for (const run of ended) {
      returned.current.add(run.id);
      setList((now) => new Map([...returnedItems(run), ...now]));
    }
    if (!old || old === snapshot) return;
    const news: string[] = [];
    for (const run of [...ours, ...running].reverse()) {
      const was = old.runs.find((r) => r.id === run.id);
      if (run.status === 'refused' && was?.status !== 'refused') news.push('The workflow refused the list');
      for (const item of run.items) {
        const state = was?.items.find((i) => i.app === item.app)?.state;
        const name = snapshot.config.apps.find((a) => a.id === item.app)?.name;
        if (state === item.state || !name) continue;
        const what = `${name}${item.to === null ? '' : ` ${versionLabel(snapshot, item.app, item.to)}`}`;
        if (item.state === 'running') {
          news.push(`${item.mode === 'rollback' ? 'Rolling back' : 'Deploying'} ${what}`);
          setFailing(false); // the switch counts for one deployment
        }
        if (item.state === 'unknown') news.push(`${what}: no result`);
        if (item.state !== 'done' && item.state !== 'failed') continue;
        const bad = item.state === 'failed';
        const text = bad ? `${what} failed` : run.dryRun ? `${what}: trial only, nothing was deployed` : `${what} runs on ${snapshot.config.environments.at(-1)!.name}`;
        news.push(text);
        if (item.mode !== 'deploy') setToast({ text, bad, on: true });
        if (!bad && !run.dryRun) setArrived(item.app);
      }
    }
    if (news.length) say(news.join('. '));
  }, [snapshot, seen, started]);
  useFocusKept();

  const main = (inside: React.ReactNode) => (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')!.focus(); }}>Skip to the content</a>
      <SideBar snapshot={snapshot} app={app?.id ?? null} page={page} failing={failing} setFailing={source.failNext && ((on) => { setFailing(on); source.failNext!(on); })} />
      <main id="main" tabIndex={-1}>{inside}</main>
      <div id="toast" className={toast.on ? 'on' : ''} aria-hidden="true">{toast.text ? <><Mark kind={toast.bad ? 'bad' : 'ok'} />{toast.text}</> : null}</div>
      <p id="live" className="sr" role="status">{said}</p>
    </>
  );
  if (!snapshot) return main(<p>{problem?.text ?? 'Reading the versions…'}</p>);

  const { config } = snapshot;
  const current: BoardView['current'] = ({ id }) => {
    for (const run of snapshot.runs) {
      const item = run.status === 'running' ? run.items.find((i) => i.app === id && ['waiting', 'running', 'unknown'].includes(i.state)) : undefined;
      if (item) return { run, item };
    }
    return null;
  };
  const sent = started.filter((s) => !snapshot.runs.some((r) => isRunOf(s, r)));
  const isSent = (a: App) => sent.some((s) => s.apps.includes(a.id));
  const busy = (a: App) => isSent(a) || current(a) !== null;
  const plan = planList(config, snapshot, list).filter((i) => !busy(i.app));

  /** One call to the source. Never repeated: when no answer came back, it may have started. */
  async function send(request: ReleaseRequest): Promise<Problem | null> {
    const known = new Set(snapshot!.runs.map((r) => r.id));
    try {
      const { runId, url } = await source.release(request);
      setStarted((all) => [...all, { id: runId, url, apps: request.items.map((i) => i.app), known }]);
      return null;
    } catch (e) {
      return e instanceof Refused ? e.problem : { code: 'maybe-started', text: 'No answer came back, so the release may have started. Look in GitHub before you try again.' };
    }
  }
  async function approve() {
    if (sending) return;
    setSending(true);
    setRefusals([]);
    const items = plan.map(({ app: { id }, from, to }) => ({ app: id, from, to }));
    const groups = snapshot!.can.orderAcrossTargets ? [items] : splitByTarget(config, items);
    const no: Problem[] = [];
    setList((now) => new Map([...now].filter(([id]) => items.some((i) => i.app === id)))); // what could not go out now is not kept for later
    for (const group of groups) {
      const problem = await send({ items: group, inOrder: inOrder && groups.length === 1 && group.length > 1, block: null });
      if (problem) no.push(problem);
      else setList((now) => new Map([...now].filter(([id, to]) => !group.some((i) => i.app === id && i.to === to))));
    }
    setRefusals(no);
    setSending(false);
  }

  const view: BoardView = {
    snapshot, config, last: config.environments.at(-1)!, list, plan, setList, current, busy,
    mayGoBack: (a) => !busy(a) || (snapshot.can.rollbackWhileRunning && !isSent(a)),
    label: (id, version) => versionLabel(snapshot, id, version),
    gap: (a, env) => snapshot.gaps.find((g) => g.app === a.id && g.env === env && g.what === 'version')?.text,
    choose: (a, version) => {
      setList((now) => { const next = new Map(now); if (version === null) next.delete(a.id); else next.set(a.id, version); return next; });
      setRefusals((all) => all.filter((p) => p.app !== a.id));
      say(version === null ? `${a.name} removed from the list` : `${a.name} ${versionLabel(snapshot, a.id, version)} added to the list`);
    },
    ask: (a, to, pick = false) => {
      const here = snapshot.apps[a.id]?.[config.environments.at(-1)!.id];
      const from = here?.wanted ?? here?.version;
      if (from) setQuestion({ app: a, from, to, pick });
    },
    unblock: (a, version) => { source.unblock?.(a.id, version); say(`${a.name} ${versionLabel(snapshot, a.id, version)} is no longer blocked`); },
  };
  const general = snapshot.gaps.filter((g) => g.app === null);
  return (
    <BoardContext value={view}>
      {main(
        <>
          <div className="content">
            {snapshot.dryRun ? <p className="alert soft top">Trial: nothing is deployed</p> : null}
            {problem ? <div className="alert"><div className="grow"><p className="top">{problem.text}</p><p>What you see was read {ago(snapshot.readAt)}.</p></div><button className="btn quiet" onClick={() => source.refresh()}>Read again</button></div> : null}
            {general.length ? <ul className="alert soft">{general.map((g) => <li key={g.what + g.text}>{g.text}</li>)}</ul> : null}
            {app ? <AppPage key={app.id} app={app} from={route.page} arrived={arrived === app.id} />
              : page === 'deployments' ? <Deployments about={about} setAbout={setAbout} />
                : <Dashboard find={find} setFind={setFind} open={open} toggle={(id) => setOpen((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; })} />}
          </div>
          <ReleaseList runs={snapshot.runs.filter((r) => seen.has(r.id) || started.some((s) => isRunOf(s, r)))} sent={sent} refusals={refusals} inOrder={inOrder} setInOrder={setInOrder}
            open={sheet} setOpen={setSheet} sending={sending} approve={() => void approve()} say={say}
            clear={() => { setSeen(new Set()); setStarted([]); setSheet(false); }} />
        </>,
      )}
      {question ? <AskDialog question={question} send={send} close={() => setQuestion(null)} refuse={(p) => setRefusals([p])} /> : null}
    </BoardContext>
  );
}
