// One app: the way of a version from the build to the last environment, then a row per release for the chosen one.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { App, BoardConfig, Deployment, EnvId, Release, Run, RunItem, Version } from '../contract.ts';
import { appStatus, earlierVersions, gateEnv, goesTo, neededRows, needsRelease, releaseAction, toRelease, wayBack, type Status } from '../model.ts';
import { useBoard, type Environment, type Page } from './context.ts';
import { NOT_VISIBLE, Reason } from './Dashboard.tsx';
import { Mark, Waiting } from './marks.tsx';
import { ago, AfterFailure, BackButton, Cell, Commit, CountsFromBefore, GapText, healthOf, ManualSteps, Nothing, Older, Outside, PickButton, plural, Progress, ReadSoFar, ReleaseHere, RunMark, sentence, SetupGuide, Unready, useShown, Ver, What, WithAction } from './parts.tsx';

const noRecord = (d: Deployment | undefined) => (d?.unread ? 'The result of this version was not read' : 'No result was recorded for this version');

const FEW = 10;

/** Before an environment that a person releases to. */
function WireTo({ app, env, st }: { app: App; env: Environment; st: Status }) {
  const now = useBoard().at(env.id).current(app);
  const [kind, text] = now && now.item.state !== 'waiting' ? (now.item.state === 'unknown' ? ['wait', 'No result'] : now.item.mode === 'rollback' ? ['run back', 'Going back'] : ['run', 'Deploying'])
    : st.kind === 'unread' ? (st.unread === 'loading' ? ['wait', 'Loading…'] : ['stop', 'Not known'])
    : st.kind === 'ready' ? ['wait', `Manual, ${st.waiting} waiting`]
      : st.kind === 'by-hand' ? ['wait', `By hand, ${st.waiting} waiting`]
        : st.kind === 'unconfirmed' ? ['wait', 'No result yet']
          : ['same', 'drift', 'newest-unknown'].includes(st.kind) ? ['ok', 'Manual'] : ['stop', 'Manual, stopped'];
  return <Wire kind={kind!}>{text}</Wire>;
}
const Wire = ({ kind, children }: { kind: string; children: ReactNode }) => (
  <li className={`wire ${kind}`}><span className="line">{kind.startsWith('run') ? <><i /><i /></> : null}</span><span className="label">{children}</span></li>
);

function Stage({ app, env, manual, arrived }: { app: App; env: Environment; /** A person releases there. */ manual: boolean; arrived: boolean }) {
  const { config, snapshot, goal, goals, gap } = useBoard();
  const back = wayBack(config, app, snapshot, env.id);
  const { here, now, runs, kind, name, tone, mark, version, bar } = useShown(app, env.id);
  /** Only here are buttons. */
  const chosen = env.id === goal.id;
  const roomy = useRef(false); // a failure needs more lines than a good result
  roomy.current ||= here?.unread === 'loading';
  const sync = here?.sync === 'out' ? 'out of sync' : snapshot.kind === 'demo' && 'in sync';
  return (
    <li className={`stage card${arrived ? ' arrived' : ''}${chosen && goals.length > 1 ? ' goal' : ''}${roomy.current ? ' roomy' : ''}`}>
      {mark}
      <div className="grow"><h2>{env.name}</h2><p className="version">{version}</p>{toRelease(config, app, snapshot) ? <div className="commit">{here?.version && !runs ? <Commit app={app.id} v={here.version} /> : null}</div> : null}
        <div className={`sub ${tone}`}>{runs ? null : !here ? <>{gap(app, env.id)?.text ?? name} <SetupGuide to={gap(app, env.id)?.guide} /></>
          : here.wanted ? <><Ver app={app.id} v={here.wanted} /> failed</>
            : now || kind === 'run' ? name // the bar needs the room
              : sentence([kind === 'drift' ? 'Healthy' : name, sync, ago(here.at)])}{bar}</div>
      </div>
      {chosen && here && !now && snapshot.unread?.[app.id] === 'loading' ? <Unready app={app} unread="loading" look="quiet" /> : null}
      {chosen && back ? <BackButton app={app} version={back} pick /> : null}
      {manual && goals.length > 1 ? <ReleaseHere env={env} /> : null}
    </li>
  );
}

/** Small, between two environments: the release workflow of the app gives the version its number, and deploys nothing. */
function ReleaseTile({ app, next: { version, may } }: { app: App; next: NonNullable<ReturnType<typeof toRelease>> }) {
  const { snapshot, label, makeRelease } = useBoard();
  const numbers = snapshot.releases[app.id]?.find((r) => r.version === version)?.numbers;
  const run = snapshot.releasing?.find((r) => r.app === app.id && r.version === version);
  const text = numbers?.length ? 'Released' : run?.state === 'running' ? 'Running…' : run ? 'Failed' : numbers ? 'No number yet' : 'Not known';
  return (
    <li className="stage card tile">
      <Mark kind={numbers?.length ? 'ok' : run?.state === 'running' ? 'run' : run ? 'bad' : 'none'} name={text} />
      <div className="grow"><h2>Release</h2><p className="version">{version === null ? 'Not known' : <Ver app={app.id} v={version} />}</p>
        <div className={`sub ${run?.state === 'failed' ? 'alarm' : ''}`}>{text}</div></div>
      {version !== null && may && makeRelease && run?.state !== 'running' ? <button className="btn quiet" aria-label={`Release ${app.name} ${label(app.id, version)}`} onClick={() => makeRelease(app, version)}>Release</button> : null}
    </li>
  );
}

function Flow({ app, st, arrived }: { app: App; st: Status; arrived: EnvId | null }) {
  const { config, snapshot, goals, makeRelease } = useBoard();
  const last = goals.at(-1)!;
  const unseen = (st.guess ?? st.kind) === 'newest-unknown';
  const unread = unseen ? undefined : snapshot.unread?.[app.id] ?? (snapshot.unordered?.[app.id] ? 'failed' : undefined);
  const newest = unseen || unread ? undefined : snapshot.releases[app.id]?.[0];
  const envs = config.environments.filter((e) => e.id in app.versions);
  const next = toRelease(config, app, snapshot);
  return (<>
    <ul className={`flow stages-${envs.length + 1}${envs.length > 2 || next ? ' many' : ''}${goals.length > 1 ? ' choice' : ''}`} aria-label={`The way to ${last.name}`}>
      <li className="stage card"><Mark kind="build" /><div className="grow"><h2>Build</h2><p className="version">{newest ? <Ver app={app.id} v={newest.version} /> : unread === 'loading' ? <span aria-hidden="true">…</span> : 'Not known'}</p>
        <p className="sub">{newest ? newest.numbers?.length === 0 ? 'No number yet' : newest.commit ? <code title={newest.commit}>{newest.commit.slice(0, 7)}</code> : 'No commit' : unseen ? NOT_VISIBLE : unread ? unread === 'loading' ? 'Loading…' : 'Could not be read' : 'No version found'}</p></div></li>
      {envs.map((env, i) => {
        const manual = env.id === last.id || Boolean(i > 0 && app.target && goesTo(config, config.targets[app.target], env.id));
        return <Fragment key={env.id}>
          {next?.env === env.id ? <><li className="wire ok" aria-hidden="true"><span className="line" /></li><ReleaseTile app={app} next={next} /></> : null}
          {manual ? <WireTo app={app} env={env} st={appStatus(config, app, snapshot, env.id)} />
            : <Wire kind={newest && snapshot.apps[app.id]?.[env.id]?.version === newest.version ? 'ok' : 'wait'}>{i === 0 ? 'Automatic' : 'Another way'}</Wire>}
          <Stage app={app} env={env} manual={manual} arrived={arrived === env.id} />
        </Fragment>;
      })}
    </ul>
    {next?.may && makeRelease ? <p className="sub">“Release” starts {config.release!.workflow} in {app.repo}. It gives the version a number and deploys nothing.</p> : null}
  </>);
}

/** Its number, or its commit until it has one. A number can be there before the version is anywhere. */
function Named({ app, r }: { app: App; r: Release }) {
  const { config, snapshot } = useBoard();
  if (!r.numbers) return <><span className="top"><Ver app={app.id} v={r.version} /></span><span className="change"><What r={r} /></span><span className="sub">{r.commit ? <code title={r.commit}>{r.commit.slice(0, 7)}</code> : null} {r.by}</span></>;
  const envs = config.environments.filter((e) => e.id in app.versions && needsRelease(config, app, e.id));
  const arrived = snapshot.deployments.some((d) => d.app === app.id && d.to === r.version && envs.some((e) => e.id === d.env)) || envs.some((e) => { const here = snapshot.apps[app.id]?.[e.id]; return here && (here.wanted ?? here.version) === r.version; });
  const [first, ...others] = r.numbers;
  return (
    <>
      <span className="top">{first ? <span className="as">Released as </span> : null}<Ver app={app.id} v={r.version} /></span>
      <span className="change"><What r={r} /></span>
      <span className="sub"><Commit app={app.id} v={r.version} /> {r.by}</span>
      {others.length ? <span className="sub">Also {others.map((n) => `v${n}`).join(', ')}</span> : null}
      {first && !arrived && envs[0] ? <span className="sub">Released, not on {envs[0].name} yet</span> : null}
    </>
  );
}

/** How strong the green is: what runs now, the one before it, everything older. */
const strength = (n: number) => (n === 0 ? 'ok' : n === 1 ? 'before' : 'old');

/** An environment that this page does not release to now. A release that is no longer there shows its last result, and only the demo may assume a good one. */
function TestCell({ app, r, i, env }: { app: App; r: Release; i: number; env: Environment }) {
  const { config, snapshot, goal, goals } = useBoard();
  const now = snapshot.apps[app.id]?.[env.id];
  const isNow = now !== undefined && (now.wanted ?? now.version) === r.version;
  const isFirst = config.environments.find((e) => e.id in app.versions) === env;
  const went = snapshot.deployments.find((d) => d.app === app.id && d.env === env.id && d.to === r.version);
  // When a release was built is when it reached the first environment, and no other one.
  const reached = ago(isFirst ? r.at : went?.at ?? (isNow ? now.at : null));
  if (!isFirst && !isNow && !went && goals.includes(env)) return <Nothing>Not shipped</Nothing>;
  if (isNow) {
    const { kind, name, tone } = healthOf(now);
    if (kind !== 'ok' && kind !== 'drift') return <Cell tone={tone} mark={<Mark kind={kind} name={name} />} top={reached ?? name} sub={reached && name} />;
  } else {
    const result = (gateEnv(config, app, goal.id) === env.id ? r.tested?.[env.id] : undefined) ?? (snapshot.kind === 'demo' ? 'healthy' : 'unknown');
    if (result === 'failed') return <Cell tone="alarm" mark={<Mark kind="bad" name="Failed" />} top={reached ?? 'Failed'} sub={reached && 'Failed'} />;
    if (result === 'unknown' && snapshot.unread?.[app.id]) return <Cell mark={<Mark kind="none" name="Result could not be read" />} top={reached ?? 'Not known'} sub="Could not be read" />;
    if (result === 'unknown') return <Cell mark={<Mark kind="none" name="No result reported" />} top={reached ?? 'Not known'} sub="No result reported" />;
  }
  return <Cell mark={<Mark kind="ok" tone={strength(i)} name="Healthy" />} top={reached ?? 'Healthy'} />;
}

const blockedFile = ({ targets }: BoardConfig, app: App) => {
  const target = app.target ? targets[app.target] : undefined;
  return target?.type === 'pin' && target.blocked ? `https://github.com/${target.repo}/blob/${encodeURIComponent(target.branch ?? 'main')}/${encodeURI(target.blocked)}` : null;
};

/** The version is the name of the row, and the words are in the list at the right. */
const RunHere = (now: { run: Run; item: RunItem }) => <div className="cell words"><RunMark item={now.item} /><div className="grow sub"><Progress {...now} barOnly /></div></div>;
/** Until the job of the app begins, what can be done with the release stays under the bar. */
function GoalCell(props: { app: App; r: Release; earlier: Version[] }) {
  const now = useBoard().current(props.app);
  if (now?.item.to !== props.r.version || now.item.state !== 'waiting') return <OnGoal {...props} />;
  return <div className="both"><RunHere {...now} /><OnGoal {...props} /></div>;
}
function OnGoal({ app, r, earlier }: { app: App; r: Release; earlier: Version[] }) {
  const { config, snapshot, goal, current, mayAsk, ask, unblock, label, unreadTo } = useBoard();
  const now = current(app);
  const here = snapshot.apps[app.id]?.[goal.id];
  if (now?.item.to === r.version && now.item.state !== 'waiting') return <RunHere {...now} />;
  if (here?.version === r.version) {
    const { kind, name, tone } = healthOf({ ...here, wanted: undefined });
    if (kind === 'ok' || kind === 'drift') return <Cell tone={tone} mark={<Mark kind={kind} name={name} />} top="Running now" sub={kind === 'drift' ? name : ago(here.at)} />;
    return <Cell tone={tone} mark={<Mark kind={kind} name={name} />} top={name} sub={ago(here.at)} />;
  }
  const releases = snapshot.releases[app.id] ?? [];
  const lastTo = (version: Version) => snapshot.deployments.find((d) => d.app === app.id && d.env === goal.id && d.to === version);
  const { action, why, unsure } = releaseAction(config, app, snapshot, r.version, goal.id);
  const past = lastTo(r.version);
  const reason = snapshot.blocked[`${app.id}@${r.version}`];
  if (reason !== undefined) {
    const text = `Unblock ${label(app.id, r.version)}`;
    const file = blockedFile(config, app);
    return (
      <WithAction what={<Cell mark={<Mark kind="none" name="Blocked" />} top="Blocked" sub={reason} />}>
        {snapshot.can.unblock ? <button className="btn quiet" aria-label={text} onClick={() => unblock(app, r.version)}>Unblock</button>
          : file ? <Outside href={file} className="btn quiet" aria-label={`${text} in GitHub`}>Unblock</Outside> : null}
      </WithAction>
    );
  }
  const button = why === 'unread' ? <Unready app={app} unread={unreadTo(app, r.version) ?? 'failed'} /> : action === 'deploy' ? <PickButton app={app} version={r.version} /> : action === 'rollback' ? <BackButton app={app} version={r.version} />
    : action === 'redeploy' ? <button className="btn quiet" disabled={!mayAsk(app)} aria-label={`Try again… ${app.name} ${label(app.id, r.version)}`} onClick={() => ask(app, r.version)}>Try again…</button> : null;
  const when = ago(past?.at ?? null);
  if (past?.status === 'failed' || here?.wanted === r.version) return <WithAction what={<Cell tone="alarm" mark={<Mark kind="bad" name="Failed" />} top="Failed" sub={when} />}>{button}</WithAction>;
  if (why === 'unread') return button;
  if (unsure) return <WithAction what={<Cell tone="words" mark={<Mark kind="none" name="No result" />} top={noRecord(past)} sub={when} />}>{button}</WithAction>;
  if (action === 'rollback' || (why === 'by-hand' && past?.status === 'done')) {
    const order = earlier.indexOf(r.version);
    return <WithAction what={<Cell mark={<Mark kind="ok" tone={strength(order < 0 ? 2 : 1 + order)} name="Ran before" />} top={when ?? 'Ran before'} sub={past?.by ? `by ${past.by}` : null} />}>{button}</WithAction>;
  }
  if (action) return button;
  if (past?.status === 'unknown') return <Cell tone="words" mark={<Mark kind="none" name="No result" />} top={noRecord(past)} sub={when} />;
  const gate = config.environments.find((e) => e.id === gateEnv(config, app, goal.id))?.name;
  if (why === 'unhealthy') return <Nothing>Has to be healthy on {gate} first</Nothing>;
  if (why === 'unconfirmed') return <Nothing>No result on {gate} yet</Nothing>;
  if (why === 'unknown') return <Nothing>Not known</Nothing>;
  if (why === 'never-ran') {
    const later = releases.slice(0, releases.indexOf(r)).reverse().find((x) => x.version === here?.version || lastTo(x.version)?.status === 'done');
    return <Nothing>{later ? <>Went out with <Ver app={app.id} v={later.version} /></> : 'Never shipped'}</Nothing>;
  }
  return <Nothing>Not shipped</Nothing>;
}

function Notice({ tone = '', title, text, children }: { tone?: string; title: ReactNode; text: ReactNode; children?: ReactNode }) {
  return <div className={`alert ${tone}`}><div className="grow"><p className="top">{title}</p><div>{text}</div></div>{children}</div>;
}

/** What a person has to know or do before the table: a failure, a difference, or another way to the environment. */
function Notices({ app, st }: { app: App; st: Status }) {
  const { config, snapshot, goal, mayAsk, ask, label, unreadTo, unplaced } = useBoard();
  const back = wayBack(config, app, snapshot, goal.id);
  const byHand = app.target && goesTo(config, config.targets[app.target], goal.id);
  const loading = snapshot.unread?.[app.id] === 'loading';
  const here = snapshot.apps[app.id]?.[goal.id];
  if (unplaced(app)) return <Notice tone="soft" title="Environment not known" text={`${app.name} is in a run, and nobody can tell on which environment. Until it ends, only a rollback can start.`} />;
  if (st.guess === 'by-hand') {
    const there = snapshot.apps[app.id]?.[gateEnv(config, app, goal.id) ?? goal.id];
    const to = there?.wanted ?? there?.version;
    return <Notice tone="plain" title={<Reason app={app} st={{ kind: 'by-hand' }} />}
      text={<>{loading ? 'Loading what waits' : 'What waits could not be read'}.{byHand ? to && <div className="later"><ManualSteps items={[{ app, to }]} /></div> : ' The board only shows this app.'}</>} />;
  }
  if (st.kind === 'by-hand') {
    return <Notice tone="plain" title={<Reason app={app} st={st} />}
      text={<>{plural(st.waiting ?? 0, 'release')} {st.waiting === 1 ? 'waits' : 'wait'} for {goal.name}.{byHand ? <ManualSteps items={[{ app, to: st.to! }]} /> : ' The board only shows this app.'}</>} />;
  }
  if (!here || !mayAsk(app)) return null;
  if (here.wanted && here.version !== null) {
    const [old, asked] = [<Ver app={app.id} v={here.version} />, <Ver app={app.id} v={here.wanted} />];
    return (
      <Notice title={<>{asked} did not start on {goal.name}</>} text={<>{old} still runs, but Git asks for {asked}. Put {old} back, or fix it and deploy a new release.</>}>
        {unreadTo(app, here.version) === 'loading' ? <Unready app={app} unread="loading" look="danger" /> : releaseAction(config, app, snapshot, here.version, goal.id).action ? <button className="btn danger" onClick={() => ask(app, here.version!)}>Back to {label(app.id, here.version)}…</button> : null}
      </Notice>
    );
  }
  if (here.wanted) {
    return (
      <Notice title={<AfterFailure app={app.id} here={here} />} text="Look in Argo CD first. Then go back to a version that ran, or fix it and deploy a new release.">
        {loading || (back && unreadTo(app, back) === 'loading') ? <Unready app={app} unread="loading" look="danger" /> : back ? <button className="btn danger" onClick={() => ask(app, back, true)}>Back to {label(app.id, back)}…</button> : null}
      </Notice>
    );
  }
  if (st.kind !== 'drift' || here.version === null) return null;
  return (
    <Notice tone="soft" title={`${goal.name} differs from Git`} text={<>Git says <Ver app={app.id} v={here.version} />, but Argo CD found something else in the cluster. Syncing again puts back what Git says.</>}>
      <button className="btn quiet" onClick={() => ask(app, here.version!)}>Sync again…</button>
    </Notice>
  );
}

export function AppPage({ app, from, arrived }: { app: App; from: Page; arrived: EnvId | null }) {
  const { config, snapshot, goal, goals, list, busy, open, link } = useBoard();
  const st = appStatus(config, app, snapshot, goal.id);
  const loading = snapshot.unread?.[app.id] === 'loading';
  const [few, setFew] = useState(FEW);
  const rows = Math.max(few, neededRows(config, app, snapshot, goal.id).back + 1); // down to the version to go back to
  useEffect(() => open(app.id, rows), [app.id, rows, snapshot.readAt]);
  /** A failure of now, and the button, can come and go while the page is open. They get a place that moves nothing. */
  const [late] = useState(() => snapshot.apps[app.id]?.[goal.id]?.unread === 'loading');
  const button = useRef(false);
  button.current ||= st.unread === 'loading' && st.guess === 'ready';
  const flow = <Flow app={app} st={st} arrived={arrived} />;
  const notices = <Notices app={app} st={st} />;
  /** Where the versions for the chosen environment come from. */
  const before = config.environments.slice(0, config.environments.findIndex((e) => e.id === goal.id)).findLast((e) => e.id in app.versions);
  const ships = goal.id in app.versions;
  const earlier = ships ? earlierVersions(config, app, snapshot, goal.id) : [];
  const releases = snapshot.releases[app.id] ?? [];
  const here = snapshot.apps[app.id]?.[goal.id];
  const running = here && here.health !== 'syncing' && here.health !== 'unknown' ? here.version : null;
  // Gaps about a version or the newest build are told where that version would stand.
  const gaps = snapshot.gaps.filter((g) => g.app === app.id && g.what !== 'version' && g.what !== 'newest' && !g.limit);
  return (
    <>
      <div className="title">
        <div><a className="back" href={link(from === 'deployments' ? '/deployments' : '/')}>{from === 'deployments' ? 'Deployments' : 'Dashboard'}</a>
          <h1 id="page-title" tabIndex={-1}>{app.name}</h1><p className="sub">{app.paths ? `${app.repo}: ${app.paths.join(', ')}` : app.repo}</p></div>
        {st.kind === 'ready' && !busy(app) ? <PickButton app={app} version={st.to!} primary /> : st.guess === 'ready' && !busy(app) ? <Unready app={app} unread={st.unread!} look="primary" />
          : button.current && !busy(app) ? <button className="btn primary" disabled>{st.kind === 'same' ? 'Nothing waits' : 'Not ready'}</button>
            // On a phone it has a line of its own, which stays, so the cards below stand still when another environment is chosen.
            : goals.length > 1 ? <button className="btn primary phone" disabled>{st.kind === 'same' && !busy(app) ? 'Nothing waits' : 'Not ready'}</button> : null}
      </div>
      {late ? null : notices}
      {goals.length > 1 ? <div role="group" aria-label={`Deploy to, now ${goal.name}`}>{flow}</div> : flow}
      {loading ? <div className="card"><Waiting small text="Loading the releases…" /></div> : releases.length ? <div className="card">
        <table className="versions">
          <thead><tr><th scope="col"><span className="top">Release</span></th>{before ? <th scope="col"><span className="top">{before.name}</span></th> : null}<th scope="col"><span className="top">{goal.name}</span></th></tr></thead>
          <tbody>{releases.slice(0, rows).map((r, i) => (
            <tr key={r.version} className={list.get(app.id) === r.version ? 'picked' : running === r.version ? 'now' : ''}>
              <th scope="row"><Named app={app} r={r} /></th>
              {before ? <td data-label={before.name}><TestCell app={app} r={r} i={i} env={before} /></td> : null}
              <td data-label={goal.name}>{st.kind === 'pipeline' ? <TestCell app={app} r={r} i={i} env={goal} /> : ships ? <GoalCell app={app} r={r} earlier={earlier} /> : <Nothing>Not shipped here</Nothing>}</td>
            </tr>))}
          </tbody>
        </table>
        <Older rows={rows} total={releases.length} lines=".versions tbody th" show={() => setFew(rows + FEW)}><span className="sub">{rows} of {plural(releases.length, 'release')}</span></Older>
      </div> : null}
      {!loading && releases.length <= rows ? <ReadSoFar changes={snapshot.gaps.filter((g) => g.app === app.id && g.what === 'history').map((g) => g.limit)}
        results={releases.flatMap((r) => [before && r.limit, snapshot.deployments.find((d) => d.app === app.id && d.env === goal.id && d.to === r.version)?.limit])} /> : null}
      {/* These arrive late, so they stand where they move nothing. */}
      {late ? notices : null}
      {st.kind === 'ready' ? <CountsFromBefore app={app} v={st.to!} className="advice" /> : null}
      {gaps.length ? <ul className="advice">{gaps.map((g) => <GapText key={g.what + g.env + g.text} gap={g} />)}</ul> : null}
    </>
  );
}
