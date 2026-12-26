// Parts that several pages share.
import { useEffect, useReducer, useRef, type ComponentProps, type ReactNode } from 'react';
import type { App, AppId, BoardConfig, EnvId, Gap, Guide, Part, Place, Release, Run, RunItem, Snapshot, Unread, Version } from '../contract.ts';
import { gateEnv, githubSteps, releaseFirst, type PlanItem } from '../model.ts';
import { useBoard, type Environment } from './context.ts';
import { guideTo, HEADINGS, PROJECT } from './guide.ts';
import liczi from './liczi.svg';
import { Arrow, Check, Chevron, Mark, type MarkKind } from './marks.tsx';

export const NO_ANSWER = 'Not known how it went. Look in GitHub before you start it again.';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Null when the time is not known, so it can be left out of a sentence. */
export function ago(at: string | null): string | null {
  if (at === null) return null;
  const min = Math.floor((Date.now() - Date.parse(at)) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), 'hour')} ago`;
  return `${plural(Math.floor(min / 1440), 'day')} ago`;
}
export const sentence = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(', ');

export const Cell = ({ mark, top, sub, tone = '' }: { mark: ReactNode; top: ReactNode; sub?: ReactNode; tone?: string }) => (
  <div className={`cell ${tone}`}>{mark}<div className="grow"><div className="top">{top}</div>{sub ? <div className="sub">{sub}</div> : null}</div></div>
);
export const Nothing = ({ children }: { children: ReactNode }) => <span className="sub">{children}</span>;
/** The browser puts its own arrow at the border, whatever the padding is. This one is a drawing, so it has the colour of the text, also where the system chooses it. */
export const Select = (props: ComponentProps<'select'>) => <span className="select"><select {...props} /><Chevron /></span>;
export const Count = ({ n }: { n: number }) => <span className="n">{n}</span>;
export const WithAction = ({ what, children }: { what: ReactNode; children: ReactNode }) => <div className="with-action">{what}{children}</div>;
export const Migration = () => <span className="tag warn">Database migration</span>;
export const ConfigurationOnly = () => <span className="tag">Configuration only</span>;
/** Opens beside the board, because leaving the board would lose the list. */
export const Outside = ({ href, children, ...rest }: { href: string | null | undefined; children: ReactNode; className?: string; 'aria-label'?: string }) =>
  (href ? <a href={href} target="_blank" rel="noreferrer" {...rest}>{children}</a> : <>{children}</>);

/** The way on when something is not set up. It opens beside the page, so the reason stays on the screen. */
export const SetupGuide = ({ to }: { to: Guide | undefined }) => (to ? <Outside href={guideTo(to)} className="btn quiet guide" aria-label={`Open setup guide: ${HEADINGS[to]}`}>Open setup guide</Outside> : null);
export const GapText = ({ gap: { text, guide } }: { gap: Gap }) => <li>{guide ? <><span className="grow">{text}</span><SetupGuide to={guide} /></> : text}</li>;

/** At the end of a history: how far back it was read. Each list says how many commits that were, for what is shown. */
export function ReadSoFar({ results, changes }: { results: (number | undefined)[]; changes: (number | undefined)[] }) {
  const last = (all: (number | undefined)[]) => [...new Set(all.filter((n) => n !== undefined))].join(' or ');
  const text = [last(results) && `Results are read for the last ${last(results)} commits. Older deployments are listed without one.`, last(changes) && `The last ${last(changes)} changes of a version file are read. Older ones are not listed.`].filter(Boolean).join(' ');
  return text ? <p className="sub">{text}</p> : null;
}

/** Who made this. In the side bar, at the end of a narrow page and under the sign-in, and nowhere else (decision 30). */
export const Maker = () => <p className="maker"><img src={liczi} alt="" width="18" height="18" /> Made by <Outside href="https://liczi.tech">Liczi Tech</Outside></p>;

const ON_GITHUB = 'ReleaseShip on GitHub';
export const ProjectLink = ({ className, children }: { className: string; children: ReactNode }) => <a className={className} href={PROJECT} target="_blank" rel="noopener noreferrer" aria-label={ON_GITHUB} title={ON_GITHUB}>{children}</a>;

/** Where a person sees whether a start arrived. */
export const LookInGitHub = ({ app }: { app: App }) => {
  const { targets } = useBoard().config;
  const target = app.target ? targets[app.target] : undefined;
  return <Outside href={target && `https://github.com/${target.repo}/actions${target.type === 'pin' ? `/workflows/${encodeURIComponent(target.workflow)}` : ''}`}>Look in GitHub first</Outside>;
};

/** `data-key` tells the page which link was used, so Back can return the focus to it. */
export const AppLink = ({ app, at }: { app: App; at: string }) => <a className="app-link" href={useBoard().link(`/apps/${encodeURIComponent(app.id)}`)} data-key={at}>{app.name}</a>;

/** One of the environments to choose from. The browser moves between those of one name with the arrow keys, and says which one is chosen. */
const Goal = ({ env }: { env: Environment }) => {
  const { goal, pickGoal } = useBoard();
  return <input type="radio" name="release-to" className="sr" aria-label={env.name} checked={env === goal} onChange={() => pickGoal(env.id)} />;
};
/** In the head of a column and on a card. The whole head or card is its label. The place of the check mark is kept free, so nothing moves with the choice. */
export const ReleaseHere = ({ env }: { env: Environment }) => {
  const chosen = useBoard().goal === env;
  return <label className={`goes${chosen ? ' on' : ''}`}><Goal env={env} /><Check />Deploy here</label>;
};
/** The same choice where no column and no card stands for an environment. Only when there is more than one. */
export function ReleaseTo() {
  const { goals } = useBoard();
  if (goals.length < 2) return null;
  return (
    <div className="release-to" role="group" aria-labelledby="release-to"><span id="release-to">Deploy to</span>
      <div className="themes">{goals.map((env) => <label key={env.id}><Goal env={env} />{env.name}</label>)}</div>
    </div>
  );
}

/** A version as people read it. The full one is in the title. */
export function Ver({ app, v }: { app: AppId; v: Version }) {
  const label = useBoard().label(app, v);
  return label === v ? <>{v}</> : <span title={v}>{label}</span>;
}
/** The commit beside a version that is shown by its number. */
export function Commit({ app, v }: { app: AppId; v: Version }) {
  const release = useBoard().snapshot.releases[app]?.find((r) => r.version === v);
  return release?.numbers?.length && release.commit ? <code title={release.commit}>{release.commit.slice(0, 7)}</code> : null;
}
export const Move = ({ app, from, to }: { app: AppId; from: Version | null; to: Version | null }) => (
  <span className="move">{from === null ? 'Not known' : <Ver app={app} v={from} />}<Arrow /><strong>{to === null ? 'not known' : <Ver app={app} v={to} />}</strong></span>
);

/** The mark and the words for one app on one environment. Only a reported result may look healthy. */
export function healthOf(here: Place | undefined): { kind: MarkKind; name: string; tone: string } {
  if (!here) return { kind: 'none', name: 'Version not readable', tone: '' };
  if (here.unread) return here.unread === 'loading' ? { kind: 'load', name: 'Loading…', tone: '' } : { kind: 'none', name: 'Could not be read', tone: '' };
  if (here.wanted) return { kind: 'bad', name: 'Failed', tone: 'alarm' };
  if (here.health === 'degraded') return { kind: 'bad', name: 'Not healthy', tone: 'alarm' };
  if (here.health === 'syncing') return { kind: 'run', name: 'Deploying', tone: '' };
  if (here.health !== 'healthy') return { kind: 'none', name: 'No result reported', tone: '' };
  return here.sync === 'out' ? { kind: 'drift', name: 'Out of sync', tone: 'caution' } : { kind: 'ok', name: 'Healthy', tone: '' };
}

/** Why this version can be released although nothing is known about it now. */
export function CountsFromBefore({ app, v, className = 'sub' }: { app: App; v: Version; className?: string }) {
  const { config, snapshot, goal } = useBoard();
  const gate = config.environments.find((e) => e.id === gateEnv(config, app, goal.id));
  const there = gate && snapshot.apps[app.id]?.[gate.id];
  if (app.gate === 'none' || !there?.confirmedAt || there.version !== v) return null;
  return <p className={className}><Ver app={app.id} v={v} /> was healthy on {gate!.name} before, as reported {ago(there.confirmedAt)}, and that result counts for the release.</p>;
}

/** What a failure left behind. */
export const AfterFailure = ({ app, here }: { app: AppId; here: Place }) => (
  <><Ver app={app} v={here.wanted!} /> failed. {here.version === null ? 'What runs now is not known.' : <><Ver app={app} v={here.version} /> still runs.</>}</>
);

const PARTS = ['Requested', 'Pipeline checks', 'Written to Git', 'Argo CD deploys', 'Healthy'];
const TRIAL_PARTS = ['Requested', 'Pipeline checks', 'Nothing was deployed'];
/** "3 min 10 s". Null for a time below zero, which only a wrong clock gives. */
export function lasting(ms: number): string | null {
  if (!(ms >= 0)) return null;
  const [s, min] = [Math.floor(ms / 1000), Math.floor(ms / 60_000)];
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : min ? `${min} min ${s % 60} s` : `${s} s`;
}
/** Milliseconds until now. It runs in the page, and nothing is asked for it. */
function usePassed(since: string): number {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { const timer = setInterval(tick, 1000); return () => clearInterval(timer); }, []);
  return Date.now() - Date.parse(since);
}
function Elapsed({ since, after }: { since: string; after: string }) {
  const text = lasting(usePassed(since));
  return text && <>{after}<span className="time">{text}</span></>;
}
/** With `late` it waits for that many milliseconds of the time that stands above it. */
const Hint = ({ since, late, children }: { since: string; late: number; children: string }) => (usePassed(since) < late ? null : <span className="hint">{children}</span>);

/** Whether the release workflow of this app still works on the version of a run. */
export const isReleasing = (snapshot: Pick<Snapshot, 'releasing'>, item: Pick<RunItem, 'app' | 'to'>) => snapshot.releasing?.some((r) => r.app === item.app && r.version === item.to && r.state === 'running') ?? false;
/** What goes on in the present part, in words. */
export function partNow(run: Run, item: RunItem, nameOf: (app: AppId) => string, releasing = false): { text: string; hint?: string; late?: number } {
  const { part, state, result } = item;
  if (part === 0) return { text: run.url ? 'Requested, but GitHub has not shown the run yet' : 'Checking and requesting…' };
  if (part < 3 && releasing) return { text: 'Waits for its release' };
  if (part === 1) return { text: 'Pipeline checks' };
  if (run.dryRun) return { text: state === 'running' ? 'The workflow runs this app' : 'The checks are done, and the run is ending' };
  if (part === 2 && state === 'waiting') {
    const first = run.inOrder && run.items[run.items.indexOf(item) - 1];
    return { text: first && first.state !== 'done' ? `Waits for ${nameOf(first.app)}` : 'Waits for its turn' };
  }
  // Nobody can see what the job does before it writes. "New", because Git can have this version already when it is synced again.
  if (part === 2) return { text: 'The workflow is working on it. Nothing new in Git yet', hint: 'Tests and builds can take a while.', late: 120_000 };
  if (result === 'failed') return { text: 'Argo CD reports a failure' };
  if (part === 4) return { text: result === 'done' ? 'Healthy, and the workflow is ending' : 'Argo CD deploys once more' };
  return { text: 'Argo CD deploys', ...(result ? {} : { hint: 'No news yet. A few minutes are normal.' }) };
}

/** `now` moves. `still`: it waits, or nobody looks any more. `lost`: nobody knows how it went on. */
type Look = 'now' | 'still' | 'bad' | 'lost';
/** One segment per part, each with its shape: in the matrix no words stand beside it. `at` is the number of full ones. */
export const Bar = ({ at, look, trial = false }: { at: number; look: Look; trial?: boolean }) => {
  const parts = trial ? TRIAL_PARTS : PARTS;
  const left = parts.length - at;
  // The last part is named only when it is true: until then its name would say that the app is healthy, or that nothing was deployed.
  const name = left === 0 ? `All ${parts.length} parts are done` : left === 1 ? `${at} of ${parts.length} parts are done` : `Part ${at + 1} of ${parts.length}: ${parts[at]}`;
  return (
    <span className="progress" role="img" aria-label={`${name}${look === 'bad' ? ', failed' : look === 'lost' ? ', not known' : ''}`}>
      {parts.map((part, i) => <span key={part} className={i < at ? 'done' : i === at ? look : ''} />)}
    </span>
  );
};
/** The bar, and the one way to the logs: to the job of the app once there is one, and to the run before that. */
export const Way = ({ run, item, at = item.part, look }: { run: Run; item: RunItem; at?: Part | 5; look: Look }) => {
  const name = useBoard().config.apps.find((a) => a.id === item.app)?.name;
  return <span className="way"><Bar at={at} look={look} trial={run.dryRun} />{item.url ?? run.url ? <Outside href={item.url ?? run.url} data-key={`github-${item.app}`} aria-label={`Open in GitHub: ${name}`}>Open in GitHub</Outside> : null}</span>;
};

/** How far an app is, while its run goes on. `barOnly` is for where the list at the right has the words already, and keeps the words where the bar would hide that something is wrong or not known. For a failure one word is enough, and it fits into every column. */
export function Progress({ run, item, barOnly = false }: { run: Run; item: RunItem; barOnly?: boolean }) {
  const { config, snapshot, over } = useBoard();
  if (item.state === 'unknown') return <>{NO_ANSWER}<Way run={run} item={item} look="lost" /></>;
  const since = run.since ?? run.at;
  const { text, hint, late = -Infinity } = partNow(run, item, (id) => config.apps.find((a) => a.id === id)?.name ?? id, isReleasing(snapshot, item));
  const waits = item.state === 'waiting' && item.part === 2 && !run.dryRun;
  const look = item.result === 'failed' ? 'bad' : over || waits ? 'still' : 'now';
  const disobeys = run.dryRun && item.state === 'running'; // a trial runs no app
  if (barOnly && !over && !disobeys) return <>{look === 'bad' ? <span className="said">Failing</span> : null}<Bar at={item.part} look={look} trial={run.dryRun} /></>;
  return (
    <>
      {over ? `Last seen: ${text}` : item.took !== undefined ? <>{text}, <span className="time">{lasting(item.took)}</span></> : <>{text}<Elapsed since={since} after={text.endsWith('…') ? ' ' : ', '} /></>}{run.attempt ? `. Try ${run.attempt}` : null}
      <Way run={run} item={item} look={look} />
      {hint && !over ? <Hint since={since} late={late}>{hint}</Hint> : null}
    </>
  );
}
export const RunMark = ({ item }: { item: RunItem }) => (item.state === 'unknown' ? <Mark kind="none" name="No result" />
  : item.state === 'waiting' ? <Mark kind="none" name="Waiting" />
  : item.mode === 'rollback' ? <Mark kind="back" tone="run" name="Rolling back" /> : <Mark kind="run" name="Deploying" />);
/** What an environment shows of an app, in the matrix and on the card of its page. Both take it from here, so they never say two things. Until its job begins, that is what runs now. */
export function useShown(app: App, env: EnvId, pale = false) {
  const { snapshot, at } = useBoard();
  const here = snapshot.apps[app.id]?.[env];
  const now = at(env).current(app); // whichever is chosen
  const runs = now && now.item.state !== 'waiting' ? now.item : null;
  const { kind, name, tone } = healthOf(here);
  const v = runs ? runs.to : here?.version ?? null;
  const version = v === null ? 'Not known' : <Ver app={app.id} v={v} />;
  return {
    here, now, runs, kind, name, tone: runs ? '' : tone,
    mark: now ? <RunMark item={now.item} /> : <Mark kind={kind} tone={kind === 'ok' && pale ? 'before' : kind} name={name} />,
    // Git asks for it, but it does not run yet, so the version alone would say too much.
    version: !runs && kind === 'run' ? <>To {version}</> : version,
    bar: now ? <Progress {...now} barOnly /> : null,
  };
}

/** What a release brings. Changes that cannot be told are never shown as none. The title can become another one with them, so it has one line, and the list of changes has all of a long one. */
export function What({ r }: { r: Release }) {
  const { changes } = r;
  const migration = r.migration ? <> <Migration /></> : r.configuration ? <> <ConfigurationOnly /></> : null;
  if (changes === undefined) return <>{r.title}{migration}</>;
  const more = changes && (changes.length > 1 || (changes.length === 1 && (changes[0]!.title !== r.title || r.title.length > 40)));
  const text = r.unread ? r.unread === 'loading' ? 'Loading the changes…' : 'The changes could not be read' : changes === null ? 'Changes unknown' : changes.length ? '1 change' : 'No changes';
  return (
    <>
      <span className="name" title={r.title}>{r.title}</span>
      {!more ? <span className="sub changes">{text}{migration}</span> : (
        <details className="sub changes"><summary>{plural(changes.length, 'change')}{migration}</summary>
          <ul>{changes.map((c) => <li key={c.commit}>{c.title} <code title={c.commit}>{c.commit.slice(0, 7)}</code> {c.by}{c.migration ? <Migration /> : null}</li>)}</ul>
        </details>
      )}
    </>
  );
}
/** Why nobody knows whether there is a migration. */
export const uncheckedMigrations = (releases: Release[]) => (releases.some((r) => r.unread) ? 'Migrations could not be read' : releases.some((r) => r.migration === null) ? 'Migrations are not checked for this app' : null);

/** Shows more lines of a long list. When there is nothing older it goes, and the focus goes on to the first line that it brought. */
export function Older({ rows, total, lines, show, children }: { rows: number; total: number; /** Selects the lines. */ lines: string; show: () => void; children?: ReactNode }) {
  const next = useRef<number | null>(null);
  useEffect(() => {
    const line = next.current === null || rows < total ? null : document.querySelectorAll<HTMLElement>(lines)[next.current];
    next.current = null;
    if (!line) return;
    line.tabIndex = -1;
    line.focus({ preventScroll: true });
  }, [rows]);
  return total > rows ? <div className="older"><button className="btn quiet" onClick={() => { next.current = rows; show(); }}>Show older</button>{children}</div> : null;
}

/** In the place of a button that needs what is not read yet. */
export const Unready = ({ app, unread, look = 'line' }: { app: App; unread: Unread; look?: string }) => {
  const [text, name] = unread === 'loading' ? ['Loading…', 'still loading'] : ['Could not be read', 'could not be read'];
  return <button className={`btn ${look}`} disabled aria-label={`${app.name}: ${name}`}>{text}</button>;
};

/** The file with the blocked versions, in GitHub. */
export const blockedFile = ({ targets }: BoardConfig, app: App) => {
  const target = app.target ? targets[app.target] : undefined;
  return target?.type === 'pin' && target.blocked ? `https://github.com/${target.repo}/blob/${encodeURIComponent(target.branch ?? 'main')}/${encodeURI(target.blocked)}` : null;
};

/** Adds a version to the list, or takes it out again. */
export function PickButton({ app, version, primary = false }: { app: App; version: Version; primary?: boolean }) {
  const { list, busy, choose, label } = useBoard();
  const on = list.get(app.id) === version;
  const text = label(app.id, version);
  return (
    <button className={`btn ${on ? 'on' : primary ? 'primary' : 'line'}`} aria-pressed={on} disabled={busy(app)} onClick={() => choose(app, on ? null : version)}
      aria-label={`${on ? 'Remove from the list:' : 'Add to the list:'} ${app.name} ${text}`}>{on ? 'In the list' : primary ? `Add ${text} to the list` : 'Add to the list'}</button>
  );
}
export function BackButton({ app, version, pick = false }: { app: App; version: Version; pick?: boolean }) {
  const { mayGoBack, ask, label, unreadTo } = useBoard();
  if (unreadTo(app, version) === 'loading') return <Unready app={app} unread="loading" look="quiet" />;
  return <button className="btn quiet" disabled={!mayGoBack(app)} aria-label={`Roll back ${app.name}${pick ? '' : ` to ${label(app.id, version)}`}`} onClick={() => ask(app, version, pick)}>Roll back…</button>;
}

/** The same thing by hand. The board is only a second way in, so it can always show the first one. */
export function ManualSteps({ items, inOrder = false }: { items: Pick<PlanItem, 'app' | 'to'>[]; inOrder?: boolean }) {
  const { config, snapshot, goal } = useBoard();
  const steps = githubSteps(config, items.map((i) => ({ ...i, release: releaseFirst(config, i.app, snapshot, i.to, goal.id) })), inOrder, goal.id);
  const releases = steps.filter((s) => 'release' in s).length;
  return (
    <>
      {steps.map((step) => {
        const [where, what] = 'tag' in step ? [`Push this tag to ${step.repo}`, step.tag]
          : 'commit' in step ? [`Push a new tag that starts with ${step.prefix} to ${step.repo}, on this commit`, step.commit]
            : 'release' in step ? [`${step.repo}, Actions, ${step.release}, Run workflow`, step.sha]
            : [`${step.repo}, Actions, ${step.workflow}, Run workflow${step.branch === 'main' ? '' : ` on ${step.branch}`}`, step.several];
        return <div key={where + what} className="by-hand"><div className="sub">{where}</div><code>{what}</code>{'environment' in step ? <div className="sub">with the environment <strong>{step.environment}</strong></div> : null}{'release' in step ? <div className="sub">as the commit, for the app <strong>{step.app}</strong>. This is the release</div> : null}{'inOrder' in step && step.inOrder ? <div className="sub">and tick “One after another”</div> : null}</div>;
      })}
      {inOrder && steps.length - releases > 1 ? <p className="sub">These do not wait for each other. Start each one when the one before it is done.</p> : null}
    </>
  );
}
