// The question before a rollback or another sync.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AppId, Problem, ReleaseRequest } from '../contract.ts';
import { deployMode, earlierVersions, releaseAction, releasesBetween, sameCode } from '../model.ts';
import { useBoard, type Question } from './context.ts';
import { Arrow } from './marks.tsx';
import { blockedFile, Commit, LookInGitHub, Outside, plural, Progress, Select, SetupGuide, uncheckedMigrations, Ver, What } from './parts.tsx';

interface Props {
  question: Question;
  /** Null when it started, otherwise why not. */
  send: (request: ReleaseRequest, anyway: boolean) => Promise<Problem | null>;
  close: () => void;
  /** The app is not any more what it was when this was opened, so nothing is added here. */
  changed: boolean;
  /** For a refusal that arrives after the dialog was closed. */
  refuse: (problem: Problem) => void;
}

export function AskDialog({ question: { app, from, to, pick }, changed, send, close, refuse }: Props) {
  const { config, snapshot, goal, goals, named, label, held, unreadTo, open, current } = useBoard();
  const [version, setVersion] = useState(to);
  const [block, setBlock] = useState(false);
  const [why, setWhy] = useState('');
  /** Other places of the same code where the version is blocked too. */
  const [also, setAlso] = useState<AppId[]>([]);
  /** For an app whose last start got no answer. */
  const [sure, setSure] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const answer = useRef<HTMLDivElement>(null);

  const releases = snapshot.releases[app.id] ?? [];
  const mode = deployMode(releases, from, version);
  const back = mode === 'rollback';
  const failed = Boolean(snapshot.apps[app.id]?.[goal.id]?.wanted);
  const sync = !back && !failed;
  const moved = releasesBetween(releases, from, version) ?? [];
  const risky = moved.filter((r) => r.migration).map((r) => r.label);
  const unchecked = uncheckedMigrations(moved);
  // Only what a person can judge: the versions of which it was read, or tried, what they take back. More are read while the dialog is open.
  const all = back ? earlierVersions(config, app, snapshot, goal.id) : [];
  const options = all.filter((v) => unreadTo(app, v) !== 'loading');
  const more = options.length < all.length;
  const reached = releases.findIndex((r) => r.unread === 'loading');
  useEffect(() => { if (more && !changed) open(app.id, reached + 10); }, [more, reached, changed]);
  const [choice] = useState(all.length > 1);
  const [old, next] = [label(app.id, from), label(app.id, version)];
  const target = app.target ? config.targets[app.target] : undefined;
  const places = config.apps.filter((a) => a !== app && sameCode(config, a, app));
  // Without a file for blocked versions the workflow has nowhere to write a block.
  const mayBlock = back && (snapshot.kind === 'demo' || (target?.type === 'pin' && Boolean(target.blocked)));

  useLayoutEffect(() => {
    dialog.current!.showModal();
    dialog.current!.querySelector<HTMLElement>(pick && choice ? 'select' : '.buttons :last-child')!.focus();
  }, []);
  useLayoutEffect(() => { answer.current?.focus(); }, [problem]);

  async function submit() {
    if (sending) return;
    setSending(true);
    setProblem(null);
    const no = await send({ env: goal.id, items: [{ app: app.id, from, to: version }], inOrder: false, block: mayBlock && block ? why.trim() || 'Rolled back' : null, ...(mayBlock && block && also.length ? { blockAlso: also } : {}) }, sure);
    setSure(false); // a confirmation is for one start
    if (no && !dialog.current?.open) refuse(no);
    setSending(false);
    if (no) setProblem(no); else dialog.current?.close();
  }

  // A run that shows up while the dialog is open does not make the same click safe.
  const now = sending ? current(app) : null;
  const unanswered = held(app) || problem?.code === 'maybe-started';

  return (
    <dialog ref={dialog} aria-labelledby="ask-title" onClose={close} onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
      {/* Only the button confirms. With a submit button, the browser would press it for Enter in any field. */}
      <form noValidate onSubmit={(e) => e.preventDefault()}>
        <h2 id="ask-title">{back ? `Roll back ${app.name}` : `${sync ? 'Sync' : 'Deploy'} ${app.name} again`}{named(goal.id)}</h2>
        <div className="change-box">
          <div><span className="sub">{failed ? 'Git asks for' : `${goal.name} now`}</span><strong><Ver app={app.id} v={from} /></strong> <Commit app={app.id} v={from} /></div><Arrow />
          <div><span className="sub">{back ? 'Back to' : 'After'}</span>{choice
            ? <Select aria-label="Version to go back to" value={version} onChange={(e) => setVersion(e.target.value)}>{options.map((v) => <option key={v} value={v}>{label(app.id, v)}</option>)}</Select>
            : <strong><Ver app={app.id} v={version} /></strong>} <Commit app={app.id} v={version} /></div>
        </div>
        {choice ? <p className="sub">{more ? changed ? `${app.name} has changed since you opened this. Open it again for older versions.` : 'Loading older versions…' : `${plural(options.length, 'version')} to choose from`}</p> : null}
        {releaseAction(config, app, snapshot, version, goal.id).unsure ? <p className="advice warn">{snapshot.deployments.some((d) => d.app === app.id && d.env === goal.id && d.to === version && d.status === 'failed') ? 'A deployment of this version failed, and no other result shows that it ran well.' : snapshot.deployments.some((d) => d.app === app.id && d.env === goal.id && d.to === version && d.unread) ? 'The result of this version was not read, so nobody knows whether it ran.' : 'No result was recorded for this version, so nobody knows whether it ran.'}</p> : null}
        {back ? (
          <>
            <h3>Takes back {plural(moved.length, 'release')}</h3>
            <ul className="releases">{moved.map((r) => <li key={r.version}><strong><Ver app={app.id} v={r.version} /></strong><span><What r={r} /></span></li>)}</ul>
            {risky.length ? <p className="advice warn">The database stays as it is. The migration from {risky.join(' and ')} is not undone, so check that {next} works with it.</p> : null}
            {unchecked ? <p className="advice warn">{unchecked}. Look for them before you go back, because they are not undone.</p>
              : risky.length ? null : <p className="advice">No database migration in between.</p>}
          </>
        ) : null}
        {mayBlock ? (
          <div className="block"><label><input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />Block {old}{goals.length > 1 ? ' for every environment' : ''}, so nobody can deploy it again</label>
            {/* Its place is kept, so that a tick moves no button. */}
            <div className={`block ${block ? '' : 'kept'}`}>
              {places.map((p) => <label key={p.id}><input type="checkbox" checked={also.includes(p.id)} onChange={(e) => setAlso((now) => (e.target.checked ? [...now, p.id] : now.filter((id) => id !== p.id)))} />Block it for {p.name} too, which is the same code</label>)}
              <input type="text" placeholder="Reason (optional)" aria-label="Reason for blocking" maxLength={80} value={why} onChange={(e) => setWhy(e.target.value)} />
              {snapshot.can.unblock ? null : <p className="sub">To take it back, somebody has to change <Outside href={blockedFile(config, app)}>the file with the blocked versions</Outside>.</p>}
            </div></div>
        ) : null}
        {sync ? <p className="advice warn">Changes made by hand in the cluster will be lost.</p> : null}
        <p className="sub">{goals.length > 1 ? `Only ${app.name}${named(goal.id)} changes. Other environments and apps stay on their versions.` : <>Only {app.name} changes. Other apps stay on their versions.</>}</p>
        {unanswered ? (
          <div className="block advice warn"><p><LookInGitHub app={app} />.</p>
            <label><input type="checkbox" required checked={sure} onChange={(e) => setSure(e.target.checked)} />Start this anyway. An earlier start of {app.name} got no answer: both may run, and the one that writes last decides what runs on {goal.name}.</label></div>
        ) : null}
        {problem ? <div className="advice warn" ref={answer} tabIndex={-1}>{problem.text}{problem.guide ? <p><SetupGuide to={problem.guide} /></p> : null}</div> : null}
        {now?.item.part === 0 ? <div className="sub"><Progress {...now} /></div> : null}
        <p className="sr" role="status">{now?.item.part === 0 ? 'Checking and requesting…' : null}</p>{/* nobody hears what stands behind a dialog */}
        <div className="buttons"><button type="button" className="btn quiet" onClick={() => dialog.current!.close()}>{sending ? 'Close' : 'Cancel'}</button>
          <button type="button" disabled={sending} className={`btn ${back ? 'danger' : 'primary'}`} onClick={(e) => { if (e.currentTarget.form!.reportValidity()) void submit(); }}>{back ? `Roll back to ${next}` : sync ? `Sync ${next} again` : `Deploy ${next} again`}</button></div>
      </form>
    </dialog>
  );
}
