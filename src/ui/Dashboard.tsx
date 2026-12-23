// What runs where, one row per app.
import { Fragment } from 'react';
import type { App, Release } from '../contract.ts';
import { appStatus, gateEnv, headline, releasesBetween, type Status } from '../model.ts';
import { useBoard, type Environment } from './context.ts';
import { Chevron, Mark } from './marks.tsx';
import { AfterFailure, ago, AppLink, Cell, Count, healthOf, ManualSteps, Nothing, plural, RunCell, Ver, What } from './parts.tsx';

export const BY_TAG = 'Releases by tag are not built yet';
export const NOT_VISIBLE = 'New builds are not visible: this app has no test environment';
/** Whether an app that the board cannot release goes out by tag. */
export const byTag = (app: App, targets: Record<string, { type: string }>) => Boolean(app.target && targets[app.target]?.type === 'tag');

const NEEDS_A_LOOK = (st: Status) => !['ready', 'same', 'not-shipped', 'by-hand', 'newest-unknown'].includes(st.kind);
/** The look of a reason: red for what is wrong, amber for drift, quiet for what is only not known or not here. */
const toneOf = (st: Status) => (st.kind === 'drift' ? 'caution' : NEEDS_A_LOOK(st) && st.kind !== 'unconfirmed' ? 'alarm' : '');

/** Why an app cannot simply be ticked. */
function Reason({ app, st }: { app: App; st: Status }) {
  const { config, snapshot, last, gap } = useBoard();
  const gate = gateEnv(config, app);
  const there = config.environments.find((e) => e.id === gate)?.name;
  const to = st.to === undefined ? null : <Ver app={app.id} v={st.to} />;
  const here = snapshot.apps[app.id]?.[last.id];
  switch (st.kind) {
    case 'unhealthy': return <>{to} is not healthy on {there}</>;
    case 'unconfirmed': return <>{to} has no result on {there} yet</>;
    case 'not-tested': return <>{to} was not tested</>;
    case 'blocked': return <>{to} is blocked</>;
    case 'failed': return here?.version === null ? <AfterFailure app={app.id} here={here} /> : <>{to} did not start</>;
    case 'drift': return <>The cluster differs from Git</>;
    case 'newest-unknown': return <>{NOT_VISIBLE}</>;
    case 'by-hand': return <>{app.target === null ? 'Goes to production another way' : byTag(app, config.targets) ? BY_TAG : 'The board cannot start this release yet'}</>;
    case 'same': case 'not-shipped': return null;
    default: {
      const missing = [last.id, gate].filter((id) => id && !snapshot.apps[app.id]?.[id]).map((id) => gap(app, id!) ?? 'Version not readable');
      return <>{missing.length ? [...new Set(missing)].join(' ') : 'No version found'}</>;
    }
  }
}

function EnvCell({ app, env, st }: { app: App; env: Environment; st: Status }) {
  const { snapshot, last, current, gap } = useBoard();
  if (!(env.id in app.versions)) return <Nothing>Not used</Nothing>;
  const here = snapshot.apps[app.id]?.[env.id];
  const now = env.id === last.id ? current(app) : null;
  if (now && now.item.state !== 'waiting') return <RunCell {...now} />;
  const { kind, name, tone } = healthOf(here);
  // The last column has more room, and names the gap when it is what stands in the way.
  if (!here) return <Cell tone="words" mark={<Mark kind={kind} name={name} />} top={name} sub={st.kind === 'unknown' ? null : gap(app, env.id)} />;
  const version = here.version === null ? 'Not known' : <Ver app={app.id} v={here.version} />;
  if (now) return <Cell mark={<Mark kind="none" name="Waiting" />} top={version} sub="Waits for its turn" />;
  const mark = <Mark kind={kind} tone={kind === 'ok' && env.id === last.id && st.waiting ? 'before' : kind} name={name} />;
  if (here.wanted) return <Cell tone={tone} mark={mark} top={version} sub={<><Ver app={app.id} v={here.wanted} /> failed</>} />;
  // Git asks for it, but it does not run yet, so the version alone would say too much.
  if (here.health === 'syncing') return <Cell mark={mark} top={<>To {version}</>} sub={name} />;
  return <Cell tone={tone} mark={mark} top={version} sub={kind === 'ok' ? ago(here.at) : name} />;
}

const Tick = ({ label, on, some = false, change }: { label: string; on: boolean; some?: boolean; change: (on: boolean) => void }) => (
  <label className="tick"><input type="checkbox" aria-label={label} checked={on} onChange={(e) => change(e.target.checked)}
    ref={(box) => { if (box) box.indeterminate = some && !on; }} /></label>
);

interface Row { app: App; st: Status }

function AppRow({ app, st, open, toggle }: Row & { open: boolean; toggle: () => void }) {
  const { config, snapshot, last, list, busy, choose, label } = useBoard();
  const ready = st.kind === 'ready';
  const picked = list.has(app.id) ? 'picked' : '';
  const waiting: Release[] = st.waiting ? releasesBetween(snapshot.releases[app.id] ?? [], snapshot.apps[app.id]![last.id]!.version, st.to!) ?? [] : [];
  const reason = <Reason app={app} st={st} />;
  const shown = open && waiting.length > 0;
  return (
    <>
      <tr className={picked}>
        <td className="pick">{ready && !busy(app) ? <Tick label={`Add ${app.name} ${label(app.id, st.to!)} to the list`} on={picked !== ''} change={(on) => choose(app, on ? st.to! : null)} /> : null}</td>
        <th scope="row"><AppLink app={app} at={`app-${app.id}`} />{st.direct || st.kind === 'newest-unknown' ? <span className="sub">No test environment</span> : null}</th>
        {config.environments.map((env) => <td key={env.id} data-label={env.name}><EnvCell app={app} env={env} st={st} /></td>)}
        <td className="what">{waiting.length === 0 ? <span className={`sub ${toneOf(st)}`}>{reason}</span> : (
          <button className="news" aria-expanded={shown} aria-controls={`news-${app.id}`} onClick={toggle}>
            <span className="grow"><span className="top">{plural(waiting.length, 'release')}</span><span className={`sub ${ready ? '' : `why ${toneOf(st)}`}`}>{ready ? headline(waiting)!.title : reason}</span></span><Chevron />
          </button>)}
        </td>
      </tr>
      {shown ? (
        <tr className={`more ${picked}`} id={`news-${app.id}`}><td className="pick" />
          <td colSpan={config.environments.length + 2}>
            <ul className="releases">{waiting.map((r) => (
              <li key={r.version}><strong><Ver app={app.id} v={r.version} /></strong><span><What r={r} /></span><span className="sub">{[r.by, ago(r.at)].filter(Boolean).join(', ')}</span></li>))}
            </ul>
            {st.kind === 'by-hand' && byTag(app, config.targets) ? <ManualSteps items={[{ app, to: st.to! }]} /> : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function EnvHead({ env }: { env: Environment }) {
  const { config, snapshot } = useBoard();
  const here = config.apps.filter((app) => env.id in app.versions).map((app) => healthOf(snapshot.apps[app.id]?.[env.id]).kind);
  const n = (...kinds: string[]) => here.filter((k) => kinds.includes(k)).length;
  const [sick, unknown, moving] = [n('bad'), n('none'), n('run')];
  return (
    <th scope="col"><span className="top">{env.name}</span>
      <span className={`sub ${sick ? 'alarm' : ''}`}>
        {[sick ? `${sick} of ${here.length} need${sick === 1 ? 's' : ''} help` : `${n('ok', 'drift')} healthy`, unknown && `${unknown} not known`, moving && `${moving} deploying`].filter(Boolean).join(', ')}
      </span>
    </th>
  );
}

export function Dashboard({ find, setFind, open, toggle }: { find: string; setFind: (text: string) => void; open: Set<string>; toggle: (app: string) => void }) {
  const { config, snapshot, last, list, setList, busy } = useBoard();
  const all: Row[] = config.apps.map((app) => ({ app, st: appStatus(config, app, snapshot) }));
  const shown = all.filter(({ app }) => app.name.toLowerCase().includes(find.trim().toLowerCase()));
  const groups: { id: string; name: string; has: (st: Status) => boolean }[] = [
    { id: 'ready', name: `Ready for ${last.name}`, has: (st) => st.kind === 'ready' },
    { id: 'attention', name: 'Needs attention', has: NEEDS_A_LOOK },
    { id: 'by-hand', name: 'Not released from this board', has: (st) => st.kind === 'by-hand' },
    { id: 'unseen', name: 'New builds not visible', has: (st) => st.kind === 'newest-unknown' },
    { id: 'same', name: 'Up to date', has: (st) => st.kind === 'same' },
    { id: 'other', name: `Not shipped to ${last.name}`, has: (st) => st.kind === 'not-shipped' },
  ];
  return (
    <>
      <div className="title"><h1 id="page-title" tabIndex={-1}>{config.title}</h1>
        <input type="search" placeholder="Find an app" aria-label="Find an app" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      <div className="card">{shown.length === 0 ? <p className="pad sub">No app matches.</p> : (
        <table className="matrix">
          <thead><tr><td className="pick" /><th scope="col"><span className="top">App</span></th>{config.environments.map((env) => <EnvHead key={env.id} env={env} />)}<th scope="col"><span className="top">Waiting for {last.name}</span></th></tr></thead>
          {groups.map(({ id, name, has }) => {
            const mine = shown.filter(({ st }) => has(st));
            if (mine.length === 0) return null;
            const free = id === 'ready' ? mine.filter(({ app }) => !busy(app)) : [];
            const on = free.filter(({ app }) => list.has(app.id)).length;
            const pickAll = (yes: boolean) => setList((before) => {
              const next = new Map(before);
              for (const { app, st } of free) if (yes) next.set(app.id, before.get(app.id) ?? st.to!); else next.delete(app.id);
              return next;
            });
            return (
              <tbody key={id}>
                <tr className="group">
                  <td className="pick">{free.length ? <Tick label="Add everything that is ready to the list" on={on === free.length} some={on > 0} change={pickAll} /> : null}</td>
                  <th scope="rowgroup" colSpan={config.environments.length + 2}>{name}<Count n={mine.length} /></th>
                </tr>
                {mine.map((row) => <Fragment key={row.app.id}><AppRow {...row} open={open.has(row.app.id)} toggle={() => toggle(row.app.id)} /></Fragment>)}
              </tbody>
            );
          })}
        </table>)}
      </div>
    </>
  );
}
