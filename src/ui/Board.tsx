// The board. It draws a `Source` and owns what belongs to the page: the list, the search, open rows, the dialog, the address.
import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { Refused, type App, type AppId, type EnvId, type Guide, type Problem, type ReleaseRequest, type Run, type Snapshot, type Source, type Version, type Viewer } from '../contract.ts';
import { appStatus, deployMode, envName, fateOf, isRunFor, planList, releasedSince, releaseEnvs, returnedItems, sameFacts, SHOWS_UP_MS, splitByTarget, unreadTo, versionLabel, type LostStart } from '../model.ts';
import { AppPage } from './AppPage.tsx';
import { AskDialog } from './AskDialog.tsx';
import { Boards } from './Boards.tsx';
import { address, BoardContext, type BoardView, type Page, type Question } from './context.ts';
import { Dashboard } from './Dashboard.tsx';
import { Deployments } from './Deployments.tsx';
import { Mark, Waiting } from './marks.tsx';
import { keepOrder, readOrder } from './order.ts';
import { ago, GapText, Maker, isReleasing, partNow, SetupGuide } from './parts.tsx';
import { ReleaseList, TRIAL, type Refusal } from './ReleaseList.tsx';
import { SideBar } from './SideBar.tsx';
import { Stories } from './Stories.tsx';
import { Corner, keepOffered, Tour, TOUR_START, wasOffered, type TourAt } from './Tour.tsx';
import { OpenBoard, SignInButton, Welcome } from './Welcome.tsx';

interface Route { app: AppId | null; page: Page; /** What the address says, which can be wrong. */ to: string | null }
/** #/deployments and #/apps/checkout?to=stage are addresses, so Back works and a link to an app can be shared. */
function readRoute(before: Page): Route {
  const [path = '', query] = location.hash.split('?');
  const to = new URLSearchParams(query).get('to');
  const id = /^#\/apps\/(.+)$/.exec(path)?.[1];
  if (id) try { return { app: decodeURIComponent(id), page: before, to }; } catch { /* a broken address: the dashboard */ }
  return { app: null, page: path === '#/deployments' ? 'deployments' : 'dashboard', to };
}

/** The address, and the focus that follows it: to the title, or back to the link that opened the page of an app. */
function useRoute(onLeave: () => void): Route {
  const [route, setRoute] = useState(() => readRoute('dashboard'));
  const last = useRef<Route>({ app: null, page: 'dashboard', to: null });
  const opener = useRef<string | null>(null);
  useEffect(() => {
    const onChange = () => {
      const next = readRoute(last.current.page);
      if (!last.current.app && next.app) opener.current = document.activeElement?.getAttribute('data-key') ?? null;
      if (next.app !== last.current.app || next.page !== last.current.page || next.to === last.current.to) onLeave(); // only another environment is still the same page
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
    // An element that is still there keeps its place: a person may have left it on purpose.
    if (!last.current || last.current.isConnected || document.activeElement !== document.body) return;
    // Its row can have moved to another group, where it is a new element.
    const key = last.current.getAttribute('data-key');
    if (key) { // the same one can be in the table and in the list
      const same = [...document.querySelectorAll<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)];
      (same.find((el) => (el.closest('.list') !== null) === inList.current) ?? same[0])?.focus({ preventScroll: true });
    }
    if (document.activeElement !== document.body) return;
    for (const id of inList.current ? ['list-title', 'page-title'] : ['page-title']) {
      document.getElementById(id)?.focus({ preventScroll: true });
      if (document.activeElement !== document.body) return;
    }
  });
}

/** One press does one thing. The repeats of a held Enter and the second click of a double click would press whatever the
    first one opened, moved or brought back, and that can start something nobody has read. Space presses when it is let go. */
function useOnePress() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); };
    // Safari counts clicks only for a mouse, so taps are counted here.
    let last: PointerEvent | null = null;
    let tappedAgain = false;
    const onDown = (e: PointerEvent) => {
      tappedAgain = e.pointerType === 'touch' && last !== null && e.timeStamp - last.timeStamp < 500 && Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY) < 30;
      last = e;
    };
    const onClick = (e: MouseEvent) => { if (e.detail > 1 || (tappedAgain && e.detail === 1)) { e.preventDefault(); e.stopPropagation(); } }; // 0: from the keyboard
    addEventListener('keydown', onKey, true);
    addEventListener('pointerdown', onDown, true);
    addEventListener('click', onClick, true);
    return () => { removeEventListener('keydown', onKey, true); removeEventListener('pointerdown', onDown, true); removeEventListener('click', onClick, true); };
  }, []);
}

/** A start that was accepted. Its run may show up later, and sometimes without an id to know it by. */
interface Started { id: string | null; url: string | null; apps: AppId[]; known: Set<string>; at: number; /** See `asking`. */ run: Run }
const isRunOf = (s: Started, run: Run) => (s.id ? run.id === s.id : run.env === s.run.env && !s.known.has(run.id) && run.items.some((i) => s.apps.includes(i.app) && (i.to === null || run.startedBy === 'board')));
const isVisible = (s: Started, { runs }: Snapshot) => runs.some((r) => isRunOf(s, r));

/** Whether GitHub did not give something that the dashboard shows of an app. */
const isMissing = (s: Snapshot, a: App, env: EnvId) => appStatus(s.config, a, s, env).unread === 'failed' || Object.values(s.apps[a.id] ?? {}).some((p) => p.unread === 'failed');

const NOTHING: Map<AppId, Version> = new Map();
const TRIAL_OVER: Problem = { code: 'moved', text: 'The trial is over: what you approve from now on is deployed. The list was emptied, so choose again.' };

/** A board of its own for each person: the list, the search and what was said belong to who is signed in. */
interface FromDemo { /** The page with the sign-in. */ home?: string | undefined; /** Offers the tour once on each device, or begins it at once. */ tour?: 'offer' | 'start' }
export function Board({ source, ...demo }: { source: Source } & FromDemo) {
  useOnePress();
  const viewer = useSyncExternalStore(source.subscribe, () => source.getViewer?.() ?? null);
  return <BoardOf key={viewer?.id} source={source} viewer={viewer} {...demo} />;
}

function BoardOf({ source, viewer, home, tour: how }: { source: Source; viewer: Viewer | null } & FromDemo) {
  const snapshot = useSyncExternalStore(source.subscribe, source.getSnapshot);
  const problem = useSyncExternalStore(source.subscribe, source.getProblem);
  const boards = useSyncExternalStore(source.subscribe, () => source.getBoards?.() ?? null);
  /** By environment, so a list never mixes two, and choosing another one loses nothing. */
  const [lists, setLists] = useState(new Map<EnvId, Map<AppId, Version>>());
  const setListOf = (env: EnvId, change: (list: Map<AppId, Version>) => Map<AppId, Version>) => setLists((all) => { const now = all.get(env) ?? NOTHING; const next = change(now); return next === now ? all : new Map(all).set(env, next); });
  /** The environments whose list goes out in its order. */
  const [ordered, setOrdered] = useState(new Set<EnvId>());
  const [find, setFind] = useState('');
  const [order, setOrder] = useState(() => readOrder(() => localStorage));
  const [about, setAbout] = useState('');
  const [open, setOpen] = useState(new Set<AppId>());
  const [sheet, setSheet] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [failing, setFailing] = useState(false);
  const [refusals, setRefusals] = useState<Refusal[]>([]);
  const [sending, setSending] = useState(false);
  const [seen, setSeen] = useState(new Set<string>());
  const [started, setStarted] = useState<Started[]>([]);
  /** Calls without an answer, newest first, each as a run in its first part: the bar begins at the click. Nothing is decided from it. */
  const [asking, setAsking] = useState<Run[]>([]);
  const [lost, setLost] = useState<LostStart[]>([]);
  const [said, say] = useState('');
  const [toast, setToast] = useState({ text: '', bad: false, on: false });
  const [arrived, setArrived] = useState<{ app: AppId; env: EnvId | null } | null>(null);
  const [, tick] = useReducer((n: number) => n + 1, 0);

  const [tour, setTour] = useState<TourAt | null>(() => (how === 'start' ? TOUR_START : null));
  const [offered, setOffered] = useState(() => how !== undefined && !wasOffered(() => localStorage));
  /** How far down the page was when the tour began. Null: the person went on to another page, so nothing goes back. */
  const scrolled = useRef<number | null>(null);
  const there = useRoute(() => { setQuestion(null); setSheet(false); setTour(null); scrolled.current = null; });
  /** The tour shows its pages without going there, so at the end everything is where it was. */
  const route: Route = tour ? { ...there, app: tour.app, page: 'dashboard' } : there;
  const startTour = () => { scrolled.current = scrollY; setTour(TOUR_START); };
  const noOffer = () => { if (how) keepOffered(() => localStorage); setOffered(false); };
  const app = snapshot?.config.apps.find((a) => a.id === route.app) ?? null;
  const stories = source.getStories?.() ?? [];
  const [story, setStory] = useState<string | null>(() => stories[0]?.id ?? null);
  const [noStories, setNoStories] = useState(false);
  /** The steps that were done with the last snapshot. */
  const ticked = useRef(new Set<string>());
  const page = route.app && !app ? 'dashboard' : route.page;
  const goals = snapshot ? releaseEnvs(snapshot.config) : [];
  const chosen = goals.find((e) => e.id === route.to) ?? goals.at(-1);
  /** What this tab could release to before, by id. */
  const were = useRef(new Map<EnvId, string>());
  /** The address asks for another environment than the page shows. Its own words are not repeated: anybody can write an address. */
  const astray = !snapshot || !route.to || chosen!.id === route.to ? null
    : `${were.current.has(route.to) ? `This board does not release to ${were.current.get(route.to)} any more.` : snapshot.config.environments.some((e) => e.id === route.to) ? `This board does not release to ${envName(snapshot.config, route.to)}.` : 'This board has no such environment as the address names.'} You see ${chosen!.name} now.`;
  useEffect(() => { for (const { id, name } of goals) were.current.set(id, name); }, [snapshot?.config]);
  useEffect(() => { if (astray) say(astray); }, [astray]);
  const named: BoardView['named'] = (env, word = 'on') => (env === null ? ', environment not known' : snapshot && (goals.length > 1 || astray || env !== goals.at(-1)!.id) ? ` ${word} ${envName(snapshot.config, env)}` : '');
  const link = (path: string) => address(path, chosen && chosen !== goals.at(-1) ? chosen.id : null);

  // "5 min ago" gets older even when nothing arrives.
  useEffect(() => { const timer = setInterval(tick, 30_000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!toast.on) return; const timer = setTimeout(() => setToast((t) => ({ ...t, on: false })), 4000); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { if (!arrived) return; const timer = setTimeout(() => setArrived(null), 1000); return () => clearTimeout(timer); }, [arrived]);
  useEffect(() => {
    if (!problem) return;
    say(problem.text);
    return () => say((now) => (now === problem.text ? '' : now)); // solved, so the same problem is news again later
  }, [problem?.text]);
  useEffect(() => {
    const where = app?.name ?? (page === 'deployments' ? 'Deployments' : boards ? 'Your boards' : snapshot?.config.title);
    document.title = [where, snapshot?.kind === 'demo' ? 'ReleaseShip demo' : 'ReleaseShip'].filter(Boolean).join(', ');
  }, [app?.name, page, boards === null, snapshot?.config.title, snapshot?.kind]);

  const before = useRef<Snapshot | null>(null);
  /** For each app the last snapshot that had everything about it. Only two of these show what was released in between. */
  const whole = useRef(new Map<AppId, Snapshot>());
  const returned = useRef(new Set<string>());
  const missed = useRef(new Set<string>());
  /** The runs and deployments from before each start, by the run that GitHub named. */
  const beforeRun = useRef(new Map<string, Set<string>>());
  /** Apps in a call that has no answer yet, each with its environment, and the lists as they are now, for code that waited for an answer. */
  const calling = useRef(new Set<string>());
  const callOf = (env: EnvId, id: AppId) => JSON.stringify([env, id]);
  const latest = useRef(lists);
  latest.current = lists;
  /** Whether an app was just sent, or is held, as it is now. */
  const pending = useRef<Record<'sent' | 'held', (id: AppId, env: EnvId) => boolean>>({ sent: () => false, held: () => false });
  /** What happened since the last snapshot. A poll that brings nothing new says nothing. */
  useLayoutEffect(() => {
    if (!snapshot) return;
    const old = before.current;
    before.current = snapshot;
    const fresh = snapshot.runs.filter((r) => !seen.has(r.id) && (r.status === 'running' || started.some((s) => isRunOf(s, r)) || lost.some((s) => isRunFor(s, r))));
    if (fresh.length) setSeen(new Set([...seen, ...fresh.map((r) => r.id)]));
    const hidden = started.filter((s) => !isVisible(s, snapshot));
    if (hidden.length < started.length) setStarted(hidden);
    const unsettled = lost.filter((s) => fateOf(snapshot, s) === 'held');
    if (unsettled.length < lost.length) setLost(unsettled);
    for (const { app, env } of lost.filter((s) => fateOf(snapshot, s) === 'ran')) setListOf(env, (now) => new Map([...now].filter(([id]) => id !== app))); // it went out after all
    for (const id of missed.current) if (!snapshot.runs.some((r) => r.id === id && r.missing)) missed.current.delete(id); // it showed up, and can go missing again
    // GitHub took a start and never showed its run. That is as open as a start without an answer.
    for (const run of snapshot.runs.filter((r) => r.missing && r.startedBy === 'board' && !r.dryRun && !missed.current.has(r.id))) {
      missed.current.add(run.id);
      const known = beforeRun.current.get(run.id) ?? new Set([...snapshot.runs, ...snapshot.deployments].map((x) => x.id).filter((id) => id !== run.id));
      const starts = run.items.map((i): LostStart => ({ app: i.app, env: run.env!, to: i.to!, call: run.items.map((x) => x.app), starts: 1, known, at: Date.now(), run: run.id })); // the page sent them, so it knows the versions and the environment
      setLost((all) => [...all, ...starts.filter((s) => !all.some((x) => x.app === s.app && x.env === s.env))]);
    }
    const complete = whole.current;
    whole.current = new Map([...complete, ...snapshot.config.apps.filter((a) => !snapshot.unread?.[a.id]).map((a) => [a.id, snapshot] as const)]);
    // What an environment has now, or has left behind, was chosen for another moment. It must not come back by itself later.
    for (const env of latest.current.keys()) setListOf(env, (now) => {
      const left = [...now].filter(([id, to]) => {
        const here = snapshot.apps[id]?.[env];
        if (snapshot.unread?.[id]) return true; // nothing is known against it, and it does not go out meanwhile
        const old = complete.get(id);
        if (old && releasedSince(old, snapshot, id, to, env)) return false;
        return ['deploy', null].includes(deployMode(snapshot.releases[id], here?.wanted ?? here?.version ?? null, to));
      });
      return left.length === now.size ? now : new Map(left);
    });
    const ours = snapshot.runs.filter((r) => seen.has(r.id) || fresh.includes(r));
    // What was chosen while nothing could happen must not go out for real with the same click.
    if (old?.dryRun && !snapshot.dryRun && [...latest.current.values()].some((l) => l.size)) {
      setLists(new Map());
      setRefusals([TRIAL_OVER]);
      setSheet(true);
    }
    if (old && !old.dryRun && snapshot.dryRun) setRefusals((now) => now.filter((p) => p !== TRIAL_OVER)); // it is back

    // Only what this page started: the list of somebody else must not come into the one that is about to be approved.
    for (const run of ours.filter((r) => r.startedBy === 'board' && r.status !== 'running' && !r.missing && !returned.current.has(r.id))) {
      returned.current.add(run.id);
      if ((run.dryRun && !snapshot.dryRun) || run.env === null) continue;
      const newer = snapshot.runs.slice(0, snapshot.runs.indexOf(run)).filter((r) => r.env === run.env || r.env === null).flatMap((r) => r.items.map((i) => i.app));
      // A rollback was never in the list, so it does not go back there. Nor does an app that another run has overtaken.
      const back = returnedItems({ items: run.items.filter((i) => i.mode !== 'rollback' && i.mode !== 'redeploy' && !newer.includes(i.app)) });
      setListOf(run.env, (now) => (back.length ? new Map([...back, ...now]) : now)); // also when another one is on the screen
    }
    if (!old || old === snapshot) return;
    const news: string[] = [];
    for (const { app, version, state } of snapshot.releasing ?? []) if (!old.releasing?.some((r) => r.app === app && r.version === version && r.state === state)) news.push(`The release of ${snapshot.config.apps.find((a) => a.id === app)?.name} ${versionLabel(snapshot, app, version)} ${state === 'failed' ? 'failed' : 'is running'}`);
    for (const { app, version } of old.releasing ?? []) if (snapshot.releases[app]?.find((r) => r.version === version)?.numbers?.length) news.push(`${snapshot.config.apps.find((a) => a.id === app)?.name} ${versionLabel(old, app, version)} is now ${versionLabel(snapshot, app, version)}`);
    for (const run of [...ours].reverse()) {
      const was = old.runs.find((r) => r.id === run.id);
      if (run.status === 'refused' && was?.status !== 'refused') {
        news.push(`The workflow refused the list${named(run.env, 'for')}`);
        setSheet(true); // on a narrow page the reason would stay hidden
      }
      if (run.status === 'done' && run.dryRun && was?.status !== 'done') news.push(TRIAL);
      for (const item of run.items) {
        const { state, part, result } = was?.items.find((i) => i.app === item.app) ?? {};
        const nameOf = (id: AppId) => snapshot.config.apps.find((a) => a.id === id)?.name;
        const name = nameOf(item.app);
        /** Bad news, or a good result that does not hold any more. */
        const turned = result !== item.result && (item.result === 'failed' || part === 4);
        if ((state === item.state && part === item.part && was?.attempt === run.attempt && !turned) || !name) continue;
        const version = `${name}${item.to === null ? '' : ` ${versionLabel(snapshot, item.app, item.to)}`}`;
        const what = `${version}${named(run.env)}`;
        // Each new part once, and never the time.
        if (['waiting', 'running'].includes(item.state)) {
          const begins = item.state === 'running' && state !== 'running';
          news.push(`${begins ? item.mode === 'rollback' ? 'Rolling back ' : 'Deploying ' : ''}${what}: ${partNow(run, item, (id) => nameOf(id) ?? id, isReleasing(snapshot, item)).text}${run.attempt && was?.attempt !== run.attempt ? `. Try ${run.attempt}` : ''}`);
          if (begins) setFailing(false); // the switch counts for one deployment
        }
        if (state === item.state) continue;
        if (item.state === 'unknown') news.push(`${what}: no result`);
        if (item.state !== 'failed' && (item.state !== 'done' || run.dryRun)) continue;
        const bad = item.state === 'failed';
        if (!bad && item.result !== 'done') { news.push(`${what}: the run ended, and ${item.result === 'running' ? 'Argo CD still deploys' : 'no result was reported'}`); continue; }
        const text = bad ? `${version} failed${named(run.env)}` : run.env === null ? `${version} runs${named(null)}` : `${version} runs on ${envName(snapshot.config, run.env)}`;
        news.push(text);
        if (item.mode !== 'deploy') setToast({ text, bad, on: true });
        if (!bad) setArrived({ app: item.app, env: run.env });
      }
    }
    const done = new Map(stories.flatMap((s) => s.steps.flatMap((step, i) => (step.done ? [[`${s.id} ${i}`, step.text] as const] : []))));
    if (!noStories) for (const [key, text] of done) if (!ticked.current.has(key)) news.push(`Step done: ${text}`);
    ticked.current = new Set(done.keys());
    if (news.length) say(news.join('. '));
  }, [snapshot, seen, started, lost]);
  useEffect(() => { if (!snapshot) setTour(null); }, [snapshot === null]);
  useLayoutEffect(() => {
    if (tour) return noOffer; // however it ends
    if (scrolled.current === null) return;
    scrollTo(0, scrolled.current);
    document.getElementById('tour')?.focus({ preventScroll: true });
  }, [tour === null]);
  useFocusKept();

  /** Apps that cannot be released before the rest of the board is there. */
  const reading = snapshot ? snapshot.config.apps.filter((a) => appStatus(snapshot.config, a, snapshot, chosen!.id).unread === 'loading').length > 0 : false;
  const wasReading = useRef(false);
  /** Where each general gap stands. */
  const told = useRef({ readAt: '', texts: new Map<string, 'above' | 'below'>() });
  useEffect(() => {
    if (reading) say('What runs now is there. What waits is still loading.');
    else if (wasReading.current && snapshot && !problem) {
      const names = snapshot.config.apps.filter((a) => isMissing(snapshot, a, chosen!.id)).map((a) => a.name).join(', ');
      say(names ? `GitHub did not give everything about ${names}.` : 'What waits is there.');
    }
    wasReading.current = reading;
  }, [reading]);
  /** More versions can come into an open dialog, as long as nothing that it says becomes another thing. */
  useLayoutEffect(() => {
    if (question && snapshot && question.seen !== snapshot && sameFacts(question.seen, snapshot, question.app.id)) setQuestion({ ...question, seen: snapshot });
  }, [snapshot, question]);

  /** Nobody is signed in. After 8 hours the old data is still there. */
  const over = problem?.code === 'signed-out';
  const name = source.board ? <p className="sub where">{source.board}</p> : null;
  const chose = [...lists.values()].some((l) => l.size > 0);
  /** The page forgets the lists, and a start without an answer, when it leaves the board. */
  function leave(e: React.MouseEvent) {
    const warning = calling.current.size || started.length || lost.length ? 'It is not known yet what became of your last start. If you leave, the page forgets it and cannot warn you before a second one. Leave anyway?'
      : chose ? 'If you leave this board, your list is lost. Leave anyway?' : null;
    if (warning && !confirm(warning)) e.preventDefault();
  }
  const where = <>{viewer && !over && !source.getBoards ? <p className="all"><a href="/" onClick={leave}>All boards</a></p> : null}{name}</>;
  const live = <p id="live" className="sr" role="status">{said}</p>;
  if (!snapshot && over) return <><Welcome text={problem.text} where={name} signIn={source.signIn!} />{live}</>;
  const commit = source.commit && ((id: AppId) => {
    say(`New commit in ${snapshot!.config.apps.find((a) => a.id === id)!.name}. It goes to ${snapshot!.config.environments[0]!.name} by itself`);
    source.commit!(id);
  });
  const main = (inside: React.ReactNode) => (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')!.focus(); }}>Skip to the content</a>
      <SideBar snapshot={snapshot} goal={chosen?.id ?? null} link={link} app={app?.id ?? null} page={page} failing={failing} setFailing={source.failNext && ((on) => { setFailing(on); source.failNext!(on); })} commit={commit} viewer={over ? null : viewer} home={home} signOut={source.signOut && (() => void source.signOut!())} />
      <Corner start={snapshot && startTour} decline={offered && !tour ? noOffer : null} />
      <main id="main" tabIndex={-1}>{inside}</main>
      <div id="toast" className={toast.on ? 'on' : ''} aria-hidden="true">{toast.text ? <><Mark kind={toast.bad ? 'bad' : 'ok'} />{toast.text}</> : null}</div>
      <footer><Maker /></footer>
      {live}
    </>
  );
  /** What a person can do about a problem: set up what is missing, or wait for GitHub. */
  const again = (guide: Guide | undefined) => <><SetupGuide to={guide} /><button className="btn quiet" onClick={() => source.refresh()}>{guide ? 'Check again' : 'Read again'}</button></>;
  if (boards) return main(<Boards boards={boards} problem={problem} look={source.refresh} say={say} />);
  if (!snapshot) {
    if (!problem) return main(<div className="content wide">{where}<Waiting text="Reading what runs now…" /></div>);
    return main(<div className="content">{where}<h1 id="page-title" tabIndex={-1}>ReleaseShip</h1><p className="lines">{problem.text}</p>
      {problem.code !== 'no-board' || source.board ? <p className="ways-on">{again(problem.guide)}</p> : null}
      {problem.code === 'no-board' ? <OpenBoard /> : null}</div>);
  }

  const { config } = snapshot;
  const nameOf = (id: AppId) => config.apps.find((a) => a.id === id)?.name ?? id;
  const itemIn = (runs: Run[], id: AppId, env: EnvId | null) => {
    for (const run of runs.filter((r) => r.env === env)) {
      const item = run.status === 'running' ? run.items.find((i) => i.app === id && ['waiting', 'running', 'unknown'].includes(i.state)) : undefined;
      if (item) return { run, item };
    }
    return null;
  };
  /** Nobody can tell where that run writes, so the app is busy everywhere. */
  const unplaced = (a: App) => itemIn(snapshot.runs, a.id, null)?.run ?? null;
  const isLate = (s: Started) => Date.now() - s.at > SHOWS_UP_MS;
  const sent = started.filter((s) => !isVisible(s, snapshot)).map((s) => (isLate(s) ? { ...s, run: { ...s.run, items: s.run.items.map((i) => ({ ...i, state: 'unknown' as const })) } } : s));
  const isSent = (id: AppId, env: EnvId) => sent.some((s) => s.run.env === env && s.apps.includes(id));
  const held = lost.filter((s) => fateOf(snapshot, s) === 'held');
  const isHeld = (id: AppId, env: EnvId) => held.some((s) => s.app === id && s.env === env);
  pending.current = { sent: isSent, held: isHeld };

  /** What a call asks for, as a run in its first part. */
  const askedRun = ({ env, items, inOrder }: ReleaseRequest, seen: Snapshot, at: string): Run => ({
    id: `asked-${env}-${items.map((i) => i.app).join()}`, env, url: null, startedBy: 'board', at, inOrder, dryRun: seen.dryRun, status: 'running', refusal: [],
    items: items.map((i) => ({ ...i, mode: deployMode(seen.releases[i.app], i.from, i.to), state: 'waiting', part: 0, url: null })),
  });
  /** One call to the source. Never repeated: when no answer came back, it may have started, and its apps are held.
      `anyway`: the person confirmed that a held app may run twice. `seen`: what was on the screen, which can be older than what the source has now. */
  async function send(request: ReleaseRequest, anyway = false, seen: Snapshot = snapshot!): Promise<Problem | null> {
    const ended = source.getProblem();
    if (ended?.code === 'signed-out') return ended;
    const { env } = request;
    const apps = request.items.map((i) => i.app);
    const names = `${apps.map(nameOf).join(', ')}${named(env)}`;
    const twice = apps.find((id) => calling.current.has(callOf(env, id)) || pending.current.sent(id, env));
    if (twice) return { code: 'busy', text: `${nameOf(twice)} was sent a moment ago. Wait until its run shows up.`, app: twice };
    const unsure = anyway ? undefined : apps.find((id) => pending.current.held(id, env));
    if (unsure) return { code: 'maybe-started', text: `An earlier start of ${nameOf(unsure)} got no answer. Confirm first that it may run twice.`, app: unsure };
    for (const id of apps) calling.current.add(callOf(env, id));
    const asked = askedRun(request, seen, new Date().toISOString());
    setAsking((all) => [asked, ...all]);
    say(`Checking and requesting: ${names}`);
    const { runs, deployments } = source.getSnapshot() ?? seen; // the board can be gone since
    const known = new Set([...runs, ...deployments].map((x) => x.id));
    try {
      const { runId, url } = await source.release(request, seen);
      if (runId) beforeRun.current.set(runId, known);
      const start: Started = { id: runId, url, apps, known, at: Date.now(), run: { ...asked, url } };
      setStarted((all) => [...all, start]);
      setLost((all) => all.filter((s) => s.env !== env || !apps.includes(s.app)));
      setListOf(env, (now) => new Map([...now].filter(([id]) => !apps.includes(id)))); // also what a rollback has overtaken
      if (!source.getSnapshot()?.runs.some((r) => isRunOf(start, r))) say(`Sent: ${names}`);
      return null;
    } catch (e) {
      const problem: Problem = e instanceof Refused ? e.problem : { code: 'maybe-started', text: `No answer came back, so the release of ${names} may have started. Look in GitHub before you try again.` };
      if (problem.code === 'maybe-started') {
        const at = Date.now();
        setLost((all) => [...all.filter((s) => s.env !== env || !apps.includes(s.app)), ...request.items.map(({ app: id, to }) => {
          const earlier = all.find((s) => s.app === id && s.env === env);
          return { app: id, env, to, call: apps, starts: (earlier?.starts ?? 0) + 1, known: earlier?.known ?? known, at };
        })]);
      }
      say(''); // so that the same words are heard again with the next try
      return problem;
    } finally {
      for (const id of apps) calling.current.delete(callOf(env, id));
      setAsking((all) => all.filter((r) => r !== asked));
    }
  }
  function refuse(problems: Problem[], env: EnvId) {
    if (problems.length === 0) return;
    setRefusals((now) => [...now.filter((p) => p.env !== env), ...problems.map((p) => ({ ...p, env }))]); // the read before this start can have ended the trial
    setSheet(true); // on a narrow page the text would stay hidden
  }
  async function approve() {
    if (sending) return;
    const { goal: { id: env }, plan } = view; // somebody can choose another one while this goes on
    const inOrder = ordered.has(env);
    setSending(true);
    setRefusals((now) => now.filter((p) => p.env !== undefined && p.env !== env));
    const items = plan.map(({ app: { id }, from, to }) => ({ app: id, from, to }));
    const groups = snapshot!.can.orderAcrossTargets ? [items] : splitByTarget(config, items);
    const no: Problem[] = [];
    setListOf(env, (now) => new Map([...now].filter(([id]) => items.some((i) => i.app === id) || isHeld(id, env)))); // what else could not go out now is not kept for later
    // The bars of all begin at the click. Those that wait for the call before have no time yet.
    const next = groups.map((items) => askedRun({ env, items, inOrder: false, block: null }, snapshot!, ''));
    setAsking((all) => [...next, ...all]);
    for (const [n, group] of groups.entries()) {
      setAsking((all) => all.filter((r) => r !== next[n]));
      // While an earlier call was open, a person may have taken an app out again, or started it another way.
      const still = n === 0 ? group : group.filter((i) => latest.current.get(env)?.get(i.app) === i.to && !pending.current.held(i.app, env) && !pending.current.sent(i.app, env));
      if (still.length === 0) continue;
      const problem = await send({ env, items: still, inOrder: inOrder && groups.length === 1 && still.length > 1, block: null });
      if (problem) no.push(problem.app || groups.length === 1 ? problem : { ...problem, text: `${still.map((i) => nameOf(i.app)).join(', ')}: ${problem.text}` });
    }
    refuse(no, env);
    setSending(false);
  }

  const allRuns = [...asking, ...sent.map((s) => s.run), ...snapshot.runs];
  /** Everything that a part of the page needs, bound to one environment. So a button cannot name one and change another. */
  const viewOf = (goal: BoardView['goal']): BoardView => {
    const env = goal.id;
    const list = lists.get(env) ?? NOTHING;
    const mayAsk = (a: App) => !isSent(a.id, env) && !unplaced(a) && itemIn(snapshot.runs, a.id, env) === null;
    const busy = (a: App) => !mayAsk(a) || isHeld(a.id, env);
    const setList: BoardView['setList'] = (change) => setListOf(env, change);
    return {
      snapshot, config, goal, goals, at, named, link, pickGoal, list, plan: planList(config, snapshot, list, env).filter((i) => !busy(i.app)), setList, over, busy, unplaced,
      current: (a) => itemIn(allRuns, a.id, env), mayAsk, held: (a) => isHeld(a.id, env),
      mayGoBack: (a) => mayAsk(a) || (snapshot.can.rollbackWhileRunning && !isSent(a.id, env)),
      label: (id, version) => versionLabel(snapshot, id, version),
      gap: (a, env) => snapshot.gaps.find((g) => g.app === a.id && g.env === env && g.what === 'version'),
      choose: (a, version) => {
        setList((now) => { const next = new Map(now); if (version === null) next.delete(a.id); else next.set(a.id, version); return next; });
        setRefusals((all) => all.filter((p) => p.app !== a.id || p.env !== env));
        say(version === null ? `${a.name} removed from the list${named(env, 'for')}` : `${a.name} ${versionLabel(snapshot, a.id, version)} added to the list${named(env, 'for')}`);
      },
      ask: (a, to, pick = false) => {
        const here = snapshot.apps[a.id]?.[env];
        const from = here?.wanted ?? here?.version;
        if (from) setQuestion({ app: a, env, from, to, pick, seen: snapshot });
      },
      unreadTo: (a, version) => unreadTo(config, a, snapshot, version, env),
      open: (id, rows) => source.open?.(id, rows),
      again: () => source.refresh(),
      makeRelease: source.makeRelease && ((a, version) => {
        const call = callOf('release', a.id);
        if (calling.current.has(call)) return; // a second click while the first has no answer
        calling.current.add(call);
        setRefusals((all) => all.filter((p) => p.app !== a.id || p.env !== env));
        source.makeRelease!(a.id, version).then(() => setFailing(false), (e: unknown) => refuse([e instanceof Refused ? e.problem : { code: 'maybe-started', text: `No answer came back, so the release of ${a.name} may have started. Look in GitHub before you try again.`, app: a.id }], env)).finally(() => calling.current.delete(call));
      }),
      unblock: (a, version) => { source.unblock?.(a.id, version); say(`${a.name} ${versionLabel(snapshot, a.id, version)} is no longer blocked`); },
    };
  };
  const views = new Map<EnvId, BoardView>();
  const at = (env: EnvId): BoardView => { const view = views.get(env) ?? viewOf(config.environments.find((e) => e.id === env) ?? { id: env, name: env }); views.set(env, view); return view; };
  const pickGoal = (env: EnvId) => { location.hash = address(app ? `/apps/${encodeURIComponent(app.id)}` : page === 'deployments' ? '/deployments' : '/', env === goals.at(-1)!.id ? null : env); };
  const view = at(chosen!.id);
  // What comes out only while a read goes on is told below, where it moves nothing.
  const all = snapshot.gaps.filter((g) => g.app === null && !g.limit);
  const { readAt, texts } = told.current;
  if (readAt === snapshot.readAt) for (const g of all) if (!texts.has(g.text)) texts.set(g.text, 'below');
  if (readAt !== snapshot.readAt) told.current = { readAt: snapshot.readAt, texts: new Map(all.map((g) => [g.text, texts.get(g.text) ?? 'above'])) };
  const [late, general] = (['below', 'above'] as const).map((where) => all.filter((g) => told.current.texts.get(g.text) === where)) as [typeof all, typeof all];
  const missing = (app ? [app] : config.apps).filter((a) => isMissing(snapshot, a, view.goal.id) || (app && snapshot.releases[a.id]?.some((r) => r.unread === 'failed')));
  return (
    <BoardContext value={view}>
      {main(
        <>
          <div className="content">
            {snapshot.dryRun ? <p className="alert soft top">Trial: nothing is deployed</p> : null}
            {astray ? <p className="alert soft top">{astray}</p> : null}
            {problem ? <div className="alert"><div className="grow"><p className="top lines">{problem.text}</p><p>What you see was read {ago(snapshot.readAt)}.{over && chose ? ' The way to GitHub leaves this page, so your list is lost.' : ''}</p></div>
              {over ? <SignInButton signIn={source.signIn!} /> : <div className="ways-on">{again(problem.guide)}</div>}</div> : null}
            {general.length ? <ul className="alert soft">{general.map((g) => <GapText key={g.what + g.text} gap={g} />)}{general.some((g) => g.guide) ? <li><button className="btn quiet" onClick={() => source.refresh()}>Check again</button></li> : null}</ul> : null}
            {where}
            {stories.length && !noStories && (app || page === 'dashboard') ? <Stories stories={stories} open={story} setOpen={setStory} commit={commit!} hide={() => setNoStories(true)} on={app?.id ?? null} /> : null}
            {app ? <AppPage key={app.id} app={app} from={route.page} arrived={arrived?.app === app.id ? arrived.env : null} />
              : page === 'deployments' ? <Deployments about={about} setAbout={setAbout} />
                : <Dashboard find={tour ? '' : find} setFind={setFind} order={order} setOrder={(to) => { keepOrder(() => localStorage, to); setOrder(to); }} open={open} toggle={(id) => setOpen((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; })} />}
            {missing.length && !problem ? <div className="alert soft"><div className="grow"><p className="top">GitHub did not give everything about {missing.map((a) => a.name).join(', ')}</p><p>The rest of the board is right. The board tries again with the next read.</p></div>
              <button className="btn quiet" onClick={() => source.refresh()}>Read again</button></div> : null}
            {late.length ? <ul className="alert soft">{late.map((g) => <GapText key={g.text} gap={g} />)}</ul> : null}
          </div>
          <ReleaseList runs={snapshot.runs.filter((r) => seen.has(r.id) || started.some((s) => isRunOf(s, r)))} sent={sent} held={held} refusals={refusals} inOrder={ordered.has(view.goal.id)} setInOrder={(on) => setOrdered((now) => { const next = new Set(now); if (on) next.add(view.goal.id); else next.delete(view.goal.id); return next; })}
            open={sheet && !tour} setOpen={setSheet} sending={sending || over} approve={() => void approve()} say={say}
            allow={(id, env) => { setLost((all) => all.filter((s) => s.app !== id || s.env !== env)); say(`${nameOf(id)} can be released again${named(env, 'to')}`); }}
            clear={sent.some((s) => !isLate(s)) ? null : () => { setSeen(new Set()); setStarted([]); setRefusals([]); setSheet(false); }} />
        </>,
      )}
      {/* The dialog keeps showing the board and the environment from when it was opened, because that is what the person approves. */}
      {question ? <BoardContext value={{ ...at(question.env), snapshot: question.seen, config: question.seen.config, goal: question.seen.config.environments.find((e) => e.id === question.env)!, label: (id, version) => versionLabel(question.seen, id, version), unreadTo: (a, version) => unreadTo(question.seen.config, a, question.seen, version, question.env) }}>
        <AskDialog question={question} changed={!sameFacts(question.seen, snapshot, question.app.id)} send={(request, anyway) => send(request, anyway, question.seen)} close={() => setQuestion(null)} refuse={(p) => refuse([p], question.env)} />
      </BoardContext> : null}
      {tour ? <Tour at={tour} go={setTour} end={() => setTour(null)} /> : null}
    </BoardContext>
  );
}
