// Every app in one list, each line on its own: what went to the chosen environment, and who sent it.
import { useState } from 'react';
import type { App, AppId, Deployment } from '../contract.ts';
import { wayBack } from '../model.ts';
import { useBoard } from './context.ts';
import { Mark, type MarkKind } from './marks.tsx';
import { ago, AppLink, BackButton, Cell, Progress, Older, ReadSoFar, ReleaseTo, RunMark, Select, sentence, Ver } from './parts.tsx';

const VERB = { deploy: 'Deployed', rollback: 'Rolled back', redeploy: 'Synced again' };

const FEW = 30;

function look(d: Deployment): { kind: MarkKind; text: string } {
  if (d.status === 'failed') return { kind: 'bad', text: 'Failed' };
  if (d.status === 'running') return { kind: 'run', text: 'Deploying' };
  if (d.status === 'unknown') return { kind: 'none', text: d.unread ? 'Its result was not read' : 'No result reported' };
  return { kind: d.mode === 'rollback' ? 'back' : 'ok', text: d.mode ? VERB[d.mode] : 'Went out' }; // back or forth, nobody knows
}

function Line({ d, app }: { d: Deployment; app: App }) {
  const { config, snapshot, goal, mayGoBack, label } = useBoard();
  const here = snapshot.apps[app.id]?.[goal.id];
  const live = d.status === 'done' && here?.version === d.to && !here.wanted && here.health !== 'syncing' && here.health !== 'unknown' && snapshot.deployments.find((x) => x.app === d.app && x.env === d.env) === d;
  const back = live && mayGoBack(app) ? wayBack(config, app, snapshot, goal.id) : undefined;
  const { kind, text } = look(d);
  return (
    <li>
      <Cell tone={kind === 'bad' ? 'alarm' : ''} mark={<Mark kind={kind} tone={kind === 'ok' && !live ? 'before' : kind} name={text} />}
        top={<><AppLink app={app} at={`log-${d.id}`} /> <Ver app={app.id} v={d.to} />{live ? <span className="tag live">Running now</span> : null}</>}
        sub={<>{text}{d.from === null ? '' : `, was ${label(app.id, d.from)}`}. {sentence([d.by, ago(d.at)])}</>} />
      {back ? <BackButton app={app} version={back} /> : null}
    </li>
  );
}

export function Deployments({ about: asked, setAbout }: { about: AppId; setAbout: (app: AppId) => void }) {
  const { config, snapshot, goal, current } = useBoard();
  const [rows, setRows] = useState(FEW);
  const apps = config.apps.filter((a) => goal.id in a.versions);
  const about = apps.some((a) => a.id === asked) ? asked : ''; // not every app is on each environment
  const shown = apps.filter((a) => !about || a.id === about);
  const missing = shown.filter((a) => snapshot.gaps.some((g) => g.app === a.id && g.env === goal.id && g.what === 'history' && g.unread));
  // An older one of another app can still belong in between, so there is no list before all of them are there.
  const loading = shown.some((a) => snapshot.unread?.[a.id] === 'loading');
  const went = loading ? [] : snapshot.deployments.filter((d) => d.env === goal.id && shown.some((a) => a.id === d.app));
  const written = (app: AppId) => snapshot.deployments.some((d) => d.app === app && d.env === goal.id && d.status === 'running');
  return (
    <>
      <div className="title"><div><h1 id="page-title" tabIndex={-1}>Deployments</h1><p className="sub">What went to {goal.name}, and who sent it</p></div>
        <Select aria-label="App" value={about} onChange={(e) => setAbout(e.target.value)}>
          <option value="">All apps</option>{apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </div>
      <ReleaseTo />
      <ol className="card log">
        {shown.map((app) => {
          const now = current(app);
          return now && now.item.state !== 'waiting' && !written(app.id)
            ? <li key={app.id}><Cell mark={<RunMark item={now.item} />} top={<>{app.name} {now.item.to === null ? null : <Ver app={app.id} v={now.item.to} />}</>} sub={<Progress {...now} />} /></li> : null;
        })}
        {loading ? <li className="sub">Loading the deployments…</li> : went.slice(0, rows).map((d) => <Line key={d.id} d={d} app={shown.find((a) => a.id === d.app)!} />)}
      </ol>
      <Older rows={rows} total={went.length} lines=".log > li" show={() => setRows(rows + FEW)} />
      {!loading && went.length <= rows ? <ReadSoFar results={went.map((d) => d.limit)} changes={snapshot.gaps.filter((g) => g.what === 'history' && g.env === goal.id && shown.some((a) => a.id === g.app)).map((g) => g.limit)} /> : null}
      {missing.length ? <p className="advice warn">Older deployments could not be read: {missing.map((a) => a.name).join(', ')}.</p> : null}
    </>
  );
}
