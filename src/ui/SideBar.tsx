// The side bar: pages, apps, the switch of the demo, the theme.
import { useState } from 'react';
import type { AppId, Snapshot } from '../contract.ts';
import { appStatus } from '../model.ts';
import type { Page } from './context.ts';
import liczi from './liczi.svg';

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

/** The colour of the dot, and what it says to a screen reader. */
function dot(snapshot: Snapshot, app: Snapshot['config']['apps'][number]): [string, string] {
  switch (appStatus(snapshot.config, app, snapshot).kind) {
    case 'ready': return ['new', 'has releases waiting'];
    case 'same': case 'not-shipped': case 'by-hand': case 'newest-unknown': return ['', ''];
    case 'unconfirmed': return ['odd', 'waits for a result'];
    case 'drift': return ['odd', 'needs attention'];
    default: return ['bad', 'needs attention'];
  }
}

interface Props { snapshot: Snapshot | null; app: AppId | null; page: Page; failing: boolean; setFailing?: ((on: boolean) => void) | undefined }

export function SideBar({ snapshot, app, page, failing, setFailing }: Props) {
  const apps = snapshot?.config.apps ?? [];
  const link = (href: string, key: string, name: string, here: boolean) => <a href={href} data-key={key} aria-current={here ? 'page' : undefined}>{name}</a>;
  return (
    <header className="side">
      <a className="home" href="#/"><svg viewBox="30 64 188 128" aria-hidden="true"><path className="one" d="M45 72h30.4a8 8 0 0 1 6.9 4l27.7 48a8 8 0 0 1 0 8l-27.7 48a8 8 0 0 1-6.9 4H45a8 8 0 0 1-6.9-12l23.1-40a8 8 0 0 0 0-8L38.1 84A8 8 0 0 1 45 72Z" /><path className="two" d="M103 72h70.4a8 8 0 0 1 6.9 4l27.7 48a8 8 0 0 1 0 8l-27.7 48a8 8 0 0 1-6.9 4H103a8 8 0 0 1-6.9-12l23.1-40a8 8 0 0 0 0-8L96.1 84a8 8 0 0 1 6.9-12Z" /></svg>releaseship</a>
      <nav aria-label="Pages">
        <div className="views">{link('#/', 'nav-dashboard', 'Dashboard', !app && page === 'dashboard')}{link('#/deployments', 'nav-deployments', 'Deployments', !app && page === 'deployments')}</div>
        {[...Map.groupBy(apps, (a) => a.group ?? 'Apps')].map(([group, mine]) => (
          <div key={group} className="nav-apps"><h2>{group}</h2>{mine.map((a) => {
            const [tone, text] = dot(snapshot!, a);
            return <a key={a.id} href={`#/apps/${encodeURIComponent(a.id)}`} data-key={`nav-${a.id}`} aria-current={app === a.id ? 'page' : undefined}><span className={`dot ${tone}`} />{a.name}{text ? <span className="sr">, {text}</span> : null}</a>;
          })}</div>
        ))}
      </nav>
      <div className="side-foot">
        {snapshot?.kind === 'demo' ? (
          <div className="demo"><p><strong>Demo.</strong> Invented shop, nothing is deployed.</p>
            {setFailing ? <label><input type="checkbox" checked={failing} onChange={(e) => setFailing(e.target.checked)} /> Make the next deployment fail</label> : null}</div>
        ) : null}
        <Themes />
        <p className="maker"><img src={liczi} alt="" width="18" height="18" /> Made by <a href="https://liczi.tech">Liczi Tech</a></p>
      </div>
    </header>
  );
}
