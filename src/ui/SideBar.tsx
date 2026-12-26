// The side bar: pages, apps, the switch of the demo, the theme.
import { useState } from 'react';
import type { AppId, EnvId, Snapshot, Viewer } from '../contract.ts';
import { appStatus } from '../model.ts';
import type { Page } from './context.ts';
import { Logo } from './marks.tsx';
import { Maker, Select } from './parts.tsx';

const THEMES = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']] as const;

function Themes() {
  const root = document.documentElement;
  const [now, setNow] = useState(root.dataset.theme ?? 'auto');
  const choose = (to: string) => {
    if (to === 'auto') delete root.dataset.theme; else root.dataset.theme = to;
    try { localStorage.setItem('theme', to); } catch { /* storage is off: the choice lasts until the page closes */ }
    setNow(to);
  };
  return <div className="themes" role="group" aria-label="Theme">{THEMES.map(([id, name]) => <button key={id} type="button" aria-pressed={now === id} onClick={() => choose(id)}>{name}</button>)}</div>;
}

/** Something new for the pipeline. */
function Commit({ apps, commit }: { apps: Snapshot['config']['apps']; commit: (app: AppId) => void }) {
  const [app, setApp] = useState(apps[0]!.id);
  return <div className="commit"><Select aria-label="Where the new commit goes" value={app} onChange={(e) => setApp(e.target.value)}>{apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
    <button className="btn quiet" onClick={() => commit(app)}>New commit</button></div>;
}

/** The colour of the dot, and what it says to a screen reader. */
function dot(snapshot: Snapshot, app: Snapshot['config']['apps'][number], env: EnvId): [string, string] {
  const st = appStatus(snapshot.config, app, snapshot, env);
  switch (st.kind) {
    case 'unread': return ['', st.unread === 'loading' ? 'still loading' : 'not everything could be read'];
    case 'ready': return ['new', 'has releases waiting'];
    case 'same': case 'not-shipped': case 'by-hand': case 'pipeline': case 'newest-unknown': return ['', ''];
    case 'unconfirmed': return ['odd', 'waits for a result'];
    case 'drift': return ['odd', 'needs attention'];
    default: return ['bad', 'needs attention'];
  }
}

interface Props { snapshot: Snapshot | null; /** Of which environment the dots tell. Null while there is no board. */ goal: EnvId | null; link: (path: string) => string; app: AppId | null; page: Page; failing: boolean; setFailing?: ((on: boolean) => void) | undefined; commit?: ((app: AppId) => void) | undefined; /** Null: nobody is signed in, or there is no sign-in. */ viewer: Viewer | null; signOut?: (() => void) | undefined; /** From the demo: the page with the sign-in. */ home?: string | undefined }

export function SideBar({ snapshot, goal, link: address, app, page, failing, setFailing, commit, viewer, signOut, home }: Props) {
  const apps = snapshot?.config.apps ?? [];
  const link = (path: string, key: string, name: string, here: boolean) => <a href={address(path)} data-key={key} aria-current={here ? 'page' : undefined}>{name}</a>;
  return (
    <header className="side">
      <a className="home" href={address('/')}><Logo /><span>releaseship</span></a>
      {snapshot ? <nav aria-label="Pages">
        <div className="views">{link('/', 'nav-dashboard', 'Dashboard', !app && page === 'dashboard')}{link('/deployments', 'nav-deployments', 'Deployments', !app && page === 'deployments')}</div>
        {[...Map.groupBy(apps, (a) => a.group ?? 'Apps')].map(([group, mine]) => (
          <div key={group} className="nav-apps"><h2>{group}</h2>{mine.map((a) => {
            const [tone, text] = dot(snapshot!, a, goal!);
            return <a key={a.id} href={address(`/apps/${encodeURIComponent(a.id)}`)} data-key={`nav-${a.id}`} aria-current={app === a.id ? 'page' : undefined}><span className={`dot ${tone}`} />{a.name}{text ? <span className="sr">, {text}</span> : null}</a>;
          })}</div>
        ))}
      </nav> : null}
      <div className="side-foot">
        {snapshot?.kind === 'demo' ? (
          <div className="demo"><p><strong>Demo.</strong> Invented shop, nothing is deployed.</p>
            {setFailing ? <label><input type="checkbox" checked={failing} onChange={(e) => setFailing(e.target.checked)} /> Make the next deployment fail</label> : null}
            {commit ? <Commit apps={apps.filter((a) => snapshot.config.environments[0]!.id in a.versions)} commit={commit} /> : null}
            {home ? <a href={home}>Back to the sign-in</a> : null}</div>
        ) : null}
        {viewer ? <p className="who"><span title={viewer.name ?? undefined}>Signed in as <strong>{viewer.login}</strong></span><button className="link" onClick={signOut}>Sign out</button></p> : null}
        <Themes />
        <Maker />
      </div>
    </header>
  );
}
