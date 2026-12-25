// What runs where, one row per app.
import { useRef } from 'react';
import type { App, AppId, Release, Snapshot } from '../contract.ts';
import { appStatus, gateEnv, goesTo, headline, releasesBetween, type Status } from '../model.ts';
import { useBoard, type Environment } from './context.ts';
import { Arrow, Chevron, Mark } from './marks.tsx';
import { byName, type Order } from './order.ts';
import { AfterFailure, ago, AppLink, Cell, Count, healthOf, ManualSteps, Nothing, plural, Progress, ReleaseHere, RunCell, Select, Ver, What } from './parts.tsx';

export const NOT_VISIBLE = 'New builds are not visible: this app has no test environment';
/** Whether an app that the board cannot release goes out by tag. */
const byTag = (app: App, targets: Record<string, { type: string }>) => Boolean(app.target && targets[app.target]?.type === 'tag');

const NEEDS_A_LOOK = (st: Status) => !['ready', 'same', 'not-shipped', 'by-hand', 'pipeline', 'newest-unknown'].includes(st.kind);
/** The look of a reason: red for what is wrong, amber for drift, quiet for what is only not known or not here. */
const toneOf = (st: Status) => (st.kind === 'drift' ? 'caution' : NEEDS_A_LOOK(st) && st.kind !== 'unconfirmed' ? 'alarm' : '');

/** Why an app cannot simply be ticked. */
export function Reason({ app, st }: { app: App; st: Status }) {
  const { config, snapshot, goal, goals, gap } = useBoard();
  const gate = gateEnv(config, app, goal.id);
  const there = config.environments.find((e) => e.id === gate)?.name;
  const to = st.to === undefined ? null : <Ver app={app.id} v={st.to} />;
  const here = snapshot.apps[app.id]?.[goal.id];
  switch (st.kind) {
    case 'unhealthy': return <>{to} is not healthy on {there}</>;
    case 'unconfirmed': return <>{to} has no result on {there} yet</>;
    case 'not-tested': return <>{to} was not tested</>;
    case 'blocked': return <>{to} is blocked</>;
    case 'failed': return here?.version === null ? <AfterFailure app={app.id} here={here} /> : <>{to} did not start</>;
    case 'drift': return <>The cluster differs from Git</>;
    case 'newest-unknown': return <>{NOT_VISIBLE}</>;
    case 'by-hand': return <>{!app.target || !goesTo(config, config.targets[app.target], goal.id) ? `Goes to ${goal === goals.at(-1) ? 'production' : goal.name} another way` : byTag(app, config.targets) ? 'Releases by tag are not built yet' : 'The App may not start this release'}</>;
    case 'pipeline': return <>Deployed to {goal.name} by the pipeline</>;
    case 'unread': return <>{st.unread === 'loading' ? 'Still loading' : 'Not everything could be read'}</>;
    case 'same': case 'not-shipped': return null;
    default: {
      const missing = [goal.id, gate].filter((id) => id && !snapshot.apps[app.id]?.[id]).map((id) => gap(app, id!) ?? 'Version not readable');
      return <>{missing.length ? [...new Set(missing)].join(' ') : 'No version found'}</>;
    }
  }
}

function EnvCell({ app, env, st }: { app: App; env: Environment; st: Status }) {
  const { snapshot, goal, at } = useBoard();
  if (!(env.id in app.versions)) return <Nothing>Not used</Nothing>;
  const here = snapshot.apps[app.id]?.[env.id];
  const now = at(env.id).current(app); // whichever is chosen
  if (now && now.item.state !== 'waiting') return <RunCell {...now} />;
  const { kind, name, tone } = healthOf(here);
  // The page of the app says why, and so does the last column when it is what stands in the way.
  if (!here) return <Cell tone="words" mark={<Mark kind={kind} name={name} />} top={name} />;
  const version = here.version === null ? 'Not known' : <Ver app={app.id} v={here.version} />;
  if (now) return <Cell tone="going" mark={<Mark kind="none" name="Waiting" />} top={version} sub={<Progress {...now} barOnly />} />;
  const mark = <Mark kind={kind} tone={kind === 'ok' && env.id === goal.id && st.waiting ? 'before' : kind} name={name} />;
  if (here.wanted) return <Cell tone={tone} mark={mark} top={version} sub={<><Ver app={app.id} v={here.wanted} /> failed</>} />;
  // Git asks for it, but it does not run yet, so the version alone would say too much.
  if (here.health === 'syncing') return <Cell mark={mark} top={<>To {version}</>} sub={name} />;
  return <Cell tone={tone} mark={mark} top={version} sub={kind === 'ok' ? ago(here.at) : name} />;
}

const Tick = ({ label, text, on, some = false, change, off = false, at }: { /** Finds it again when its row moves. */ at?: string; label: string; /** Beside it, where no column says what it is for. */ text?: string; on: boolean; some?: boolean; change: (on: boolean) => void; off?: boolean }) => (
  <label className="tick"><input type="checkbox" data-key={at} aria-label={label} checked={on} disabled={off} onChange={(e) => change(e.target.checked)}
    ref={(box) => { if (box) box.indeterminate = some && !on; }} />{text ? <span>{text}</span> : null}</label>
);

interface Row { app: App; st: Status }
const anyLoading = ({ apps }: Snapshot, app: App) => Object.values(apps[app.id] ?? {}).some((p) => p.unread === 'loading');

/** Why an app cannot simply be ticked, or what can be said about that by now. Null when there is nothing to explain. */
function useWhy({ app, st }: Row, waits: boolean): Status | null {
  const { config, snapshot, goal } = useBoard();
  if (st.kind !== 'unread') return ['ready', 'same', 'not-shipped'].includes(st.kind) ? null : st;
  if (st.guess === 'newest-unknown') return { kind: st.guess };
  // The versions of now tell already why it could not go out.
  const there = snapshot.apps[app.id]?.[gateEnv(config, app, goal.id) ?? goal.id];
  const to = there?.wanted ?? there?.version;
  return !waits && to && st.guess && !['ready', 'same', 'not-shipped', 'unknown'].includes(st.guess) ? { kind: st.guess, to } : null;
}

/** What stands in the last column: two lines, whatever waits. What is cut there is whole when the row is open. */
function Waiting({ app, st, waiting, why, shown, toggle }: Row & { waiting: Release[]; why: Status | null; shown: boolean; toggle: () => void }) {
  const { goal } = useBoard();
  // The names of the groups say this too, but there are none when the apps are sorted by name.
  if (st.kind === 'same' || st.kind === 'not-shipped') return <span className="sub none"><span aria-hidden="true">–</span><span className="sr">{st.kind === 'same' ? `Nothing waits for ${goal.name}` : `Not shipped to ${goal.name}`}</span></span>;
  const [loading, unread] = [st.unread === 'loading', st.kind === 'unread'];
  const top = waiting.length ? plural(waiting.length, 'release') : unread && why?.kind !== 'newest-unknown' ? loading ? 'Loading…' : 'Not known' : null;
  const words = (
    <span className="grow">{top ? <span className="top">{top} </span> : null}
      <span className={`sub ${top ? '' : 'both-lines'} ${why ? `why ${toneOf(why)}` : ''}`}>{why ? <Reason app={app} st={why} />
        : !unread ? headline(waiting)?.title : !loading ? 'Could not be read' : waiting.length ? 'Loading the changes…' : `What waits for ${goal.name}`}</span></span>
  );
  return waiting.length || why ? <button className="news" data-key={`news-${app.id}`} aria-expanded={shown} aria-controls={`news-${app.id}`} onClick={toggle}>{words}<Chevron /></button> : <div className="news">{words}</div>;
}

function AppRow({ app, st, open, toggle }: Row & { open: boolean; toggle: () => void }) {
  const { config, snapshot, goal, goals, list, busy, choose, label, unplaced } = useBoard();
  const ready = st.kind === 'ready';
  const picked = list.has(app.id) ? 'picked' : '';
  const waiting: Release[] = st.waiting ? releasesBetween(snapshot.releases[app.id] ?? [], snapshot.apps[app.id]![goal.id]!.version, st.to!) ?? [] : [];
  const why = useWhy({ app, st }, waiting.length > 0);
  const shown = open && (waiting.length > 0 || why !== null);
  return (
    <>
      <tr className={picked}>
        <td className="pick">{ready && !busy(app) ? <Tick at={`tick-${app.id}`} label={`Add ${app.name} ${label(app.id, st.to!)} to the list`} on={picked !== ''} change={(on) => choose(app, on ? st.to! : null)} />
          : st.guess === 'ready' && st.unread === 'loading' && !busy(app) ? <Tick label={`${app.name} is still loading`} on={false} change={() => {}} off /> : null}</td>
        <th scope="row"><div className="app"><AppLink app={app} at={`app-${app.id}`} />{unplaced(app) ? <span className="sub long">In a run, environment not known</span> : st.direct || (st.guess ?? st.kind) === 'newest-unknown' ? <span className="sub">No test environment</span> : null}</div></th>
        {config.environments.map((env) => <td key={env.id} data-label={env.name} className={goals.length > 1 && env.id === goal.id ? 'goal' : undefined}><EnvCell app={app} env={env} st={st} /></td>)}
        <td className="what"><Waiting app={app} st={st} waiting={waiting} why={why} shown={shown} toggle={toggle} /></td>
      </tr>
      {shown ? (
        <tr className={`more ${picked}`} id={`news-${app.id}`}><td className="pick" />
          <td colSpan={config.environments.length + 2}>
            {why ? <p className={`sub why ${toneOf(why)}`}><Reason app={app} st={why} /></p> : null}
            {waiting.length ? <ul className="releases">{waiting.map((r) => (
              <li key={r.version}><strong><Ver app={app.id} v={r.version} /></strong><span><What r={r} /></span><span className="sub">{[r.by, ago(r.at)].filter(Boolean).join(', ')}</span></li>))}
            </ul> : null}
            {st.kind === 'by-hand' && byTag(app, config.targets) ? <ManualSteps items={[{ app, to: st.to! }]} /> : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function EnvHead({ env }: { env: Environment }) {
  const { config, snapshot, goal, goals } = useBoard();
  const choice = goals.length > 1;
  const leads = choice && config.environments[config.environments.indexOf(goal) - 1] === env; // versions go from here to the chosen one
  const here = config.apps.filter((app) => env.id in app.versions).map((app) => healthOf(snapshot.apps[app.id]?.[env.id]).kind);
  const n = (...kinds: string[]) => here.filter((k) => kinds.includes(k)).length;
  const [sick, unknown, moving, loading] = [n('bad'), n('none'), n('run'), n('load')];
  return (
    <th scope="col" aria-label={choice ? env.name : undefined} className={!choice || !goals.includes(env) ? undefined : env === goal ? 'goal' : 'free'}><span className="top">{env.name}{leads ? <Arrow /> : null}</span>
      {!choice ? null : goals.includes(env) ? <ReleaseHere env={env} /> : <span className="goes">{env === config.environments[0] ? 'Automatic' : 'Another way'}</span>}
      <span className={`sub ${sick && !loading ? 'alarm' : ''}`}>
        {loading ? 'Loading…' : [sick ? `${sick} of ${here.length} need${sick === 1 ? 's' : ''} help` : `${n('ok', 'drift')} healthy`, unknown && `${unknown} not known`, moving && `${moving} deploying`].filter(Boolean).join(', ')}
      </span>
    </th>
  );
}

export function Dashboard({ find, setFind, order, setOrder, open, toggle }: { find: string; setFind: (text: string) => void; order: Order; setOrder: (order: Order) => void; open: Set<string>; toggle: (app: string) => void }) {
  const { config, snapshot, goal, goals, list, setList, busy } = useBoard();
  const all: Row[] = config.apps.map((app) => ({ app, st: appStatus(config, app, snapshot, goal.id) }));
  const shown = all.filter(({ app }) => app.name.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => byName(a.app, b.app));
  const groups: { id: string; name: string; has: (st: Status) => boolean }[] = [
    { id: 'ready', name: `Ready for ${goal.name}`, has: (st) => st.kind === 'ready' },
    { id: 'attention', name: 'Needs attention', has: NEEDS_A_LOOK },
    { id: 'by-hand', name: 'Not released from this board', has: (st) => st.kind === 'by-hand' || st.kind === 'pipeline' },
    { id: 'unseen', name: 'New builds not visible', has: (st) => st.kind === 'newest-unknown' },
    { id: 'same', name: 'Up to date', has: (st) => st.kind === 'same' },
    { id: 'other', name: `Not shipped to ${goal.name}`, has: (st) => st.kind === 'not-shipped' },
  ];
  const groupOf = (st: Status) => groups.find(({ has }) => has(st.guess ? { ...st, kind: st.guess } : st))!.id;
  /** What nobody can tell from the versions of now stands with what is checked. */
  const placeOf = ({ app, st }: Row) => (st.kind === 'unread' && anyLoading(snapshot, app) ? 'ready' : groupOf(st));
  /** An app stays in its group while one read goes on. The next read sorts again, and so does another environment. */
  const places = useRef({ readAt: '', goal: '', of: new Map<AppId, string>() });
  if (places.current.readAt !== snapshot.readAt || places.current.goal !== goal.id) places.current = { readAt: snapshot.readAt, goal: goal.id, of: new Map() };
  const { of } = places.current;
  for (const { app, st } of all) if (!of.has(app.id) && (st.unread || anyLoading(snapshot, app))) of.set(app.id, placeOf({ app, st }));
  const loading = all.some(({ app, st }) => st.unread === 'loading' || anyLoading(snapshot, app));
  /** Whether every app is known, and stands where it belongs. Only then a number is right. */
  const sorted = !loading && all.every(({ app, st }) => st.kind !== 'unread' && (of.get(app.id) ?? groupOf(st)) === groupOf(st));
  /** Ticks what is ready in these rows. */
  const tickAll = (rows: Row[]) => {
    const free = rows.filter(({ app, st }) => st.kind === 'ready' && !busy(app));
    // On a narrow page it has a line of its own, which is there from the beginning, so nothing moves when it comes or goes.
    if (free.length === 0 || loading) return order === 'name' ? <span className="no-tick">{loading ? 'Loading…' : 'Nothing can be added now'}</span> : null;
    const on = free.filter(({ app }) => list.has(app.id)).length;
    return <Tick label="Add everything that is ready to the list" text="Everything that is ready" on={on === free.length} some={on > 0} change={(yes) => setList((before) => {
      const next = new Map(before);
      for (const { app, st } of free) if (yes) next.set(app.id, before.get(app.id) ?? st.to!); else next.delete(app.id);
      return next;
    })} />;
  };
  const draw = (rows: Row[]) => rows.map((row) => <AppRow key={row.app.id} {...row} open={open.has(row.app.id)} toggle={() => toggle(row.app.id)} />);
  return (
    <>
      <div className="title"><h1 id="page-title" tabIndex={-1}>{config.title}</h1>
        <div className="tools"><input type="search" placeholder="Find an app" aria-label="Find an app" value={find} onChange={(e) => setFind(e.target.value)} />
          <Select aria-label="Order of the apps" value={order} onChange={(e) => setOrder(e.target.value as Order)}><option value="name">Sort by name</option><option value="status">Group by status</option></Select></div>
      </div>
      <div className="card" {...(goals.length > 1 ? { role: 'group', 'aria-label': 'Release to' } : {})}>{shown.length === 0 ? <p className="pad sub">No app matches.</p> : (
        <table className={`matrix${config.environments.length > 2 ? ' many' : ''}${goals.length > 1 ? ' choice' : ''}`}>
          <colgroup><col className="col-pick" /><col className="col-app" />{config.environments.map((env) => <col key={env.id} />)}<col className="col-waits" /></colgroup>
          <thead><tr><td className="pick">{order === 'name' ? tickAll(shown) : null}</td><th scope="col"><span className="top">App</span></th>{config.environments.map((env) => <EnvHead key={env.id} env={env} />)}<th scope="col"><span className="top">Waiting for {goal.name}</span></th></tr></thead>
          {order === 'name' ? <tbody>{draw(shown)}</tbody> : groups.map(({ id, name }) => {
            const mine = shown.filter(({ app, st }) => (of.get(app.id) ?? groupOf(st)) === id);
            if (mine.length === 0) return null;
            // Where an app stands before everything is read is a guess, and the title must not say more.
            const title = id !== 'ready' ? name : mine.some(({ st }) => st.unread === 'loading') ? `Checking what is ready for ${goal.name}`
              : mine.every(({ st }) => st.kind === 'ready') ? name : mine.every(({ st }) => st.kind === 'unread') ? `Could not check what is ready for ${goal.name}` : 'Look at each app';
            return (
              <tbody key={id}>
                <tr className="group">
                  <td className="pick">{id === 'ready' ? tickAll(mine) : null}</td>
                  <th scope="rowgroup" colSpan={config.environments.length + 2}>{title}{loading ? <span className="sr">, still loading</span> : sorted ? <Count n={mine.length} /> : null}</th>
                </tr>
                {draw(mine)}
              </tbody>
            );
          })}
        </table>)}
      </div>
    </>
  );
}
