// The boards a person can open. Each is a link and nothing more, and its address is made only from the names that stand on it.
import { useEffect, useRef, useState } from 'react';
import type { Account, BoardList, FoundRepo, Problem, RecentBoard } from '../contract.ts';
import { Waiting } from './marks.tsx';
import { ago, Outside, plural, SetupGuide } from './parts.tsx';
import { addressOf, OpenBoard } from './Welcome.tsx';

/** A search field pays off above this many repositories. */
const MANY = 10;
/** The search stops there (src/live/boards.ts). */
const MOST = 1_000;

const BoardLink = ({ repo, branch, title, sub }: { repo: string; branch: string | null; title: string; sub: string }) => (
  <li><a href={addressOf(repo, branch)}>{title ? <span className="top">{title}</span> : null}<span className="sub">{sub}</span></a></li>
);
const recentName = ({ repo, branch }: RecentBoard) => `${repo}, ${branch === null ? 'default branch' : `branch ${branch}`}`;

function AccountCard({ account: { name, state }, repos, open }: { account: Account; repos: FoundRepo[]; open: boolean }) {
  const of = (file: FoundRepo['file']) => repos.filter((r) => r.file === file);
  const none = of('none');
  return (
    <section className="card pad" aria-label={name}>
      <h2>{name}</h2>
      {state === 'paused' ? <p>The App is paused for this account. An owner can switch it on again. <SetupGuide to="paused" /></p> : null}
      {state === 'part' ? <p>Not all of its repositories are listed here, so a board can be missing.</p> : null}
      {state === 'whole' && repos.length === 0 ? <p>The App reaches no repository here that you have access to. <SetupGuide to="repositories" /></p> : null}
      <ul className="links">
        {of('board').map((r) => <BoardLink key={r.repo} repo={r.repo} branch={null} title={r.title ?? ''} sub={r.repo} />)}
        {of('mistakes').map((r) => <BoardLink key={r.repo} repo={r.repo} branch={null} title={r.repo} sub="Its board file has mistakes. Open it to read them" />)}
        {of('unknown').map((r) => <BoardLink key={r.repo} repo={r.repo} branch={null} title={r.repo} sub="Not known whether it has a board. Open it to try" />)}
      </ul>
      {none.length ? <details open={open}><summary>{none.length === 1 ? '1 repository' : `${none.length} repositories`}, no board file</summary><ul>{none.map((r) => <li key={r.repo}>{r.repo}</li>)}</ul></details> : null}
    </section>
  );
}

const NO_BOARD = 'No repository here has a board yet. A board is the file .github/releaseship.json on the default branch.';
/** What has to be said about the whole list. Null: its boards say enough. */
function summary(accounts: Account[]): string | null {
  const repos = accounts.flatMap((a) => a.repos);
  if (accounts.length === 0) return 'The App is not installed anywhere that you have access to. It reads code, results and checks, and starts workflows with your own rights, only in the repositories that are chosen when it is installed. An owner of the account can install it, and usually also the admin of a repository. Already asked? GitHub has sent the owner an email. Look again when it is approved.';
  if (repos.length >= MOST) return `The search stops at ${MOST.toLocaleString('en')} repositories, and there may be more. Any other board opens by its address, below.`;
  if (repos.some((r) => r.file === 'board')) return null;
  if (accounts.some((a) => a.state !== 'whole') || repos.some((r) => r.file === 'unknown')) return 'No board was found, but not everything could be read.';
  return NO_BOARD;
}

export function Boards({ boards: { accounts, readAt, reading, recent, install }, problem, look, say }: { boards: BoardList; problem: Problem | null; look: () => void; say: (text: string) => void }) {
  const [find, setFind] = useState('');
  const was = useRef(reading);
  const all = (accounts ?? []).flatMap((a) => a.repos);
  useEffect(() => {
    if (was.current && !reading && !problem) say(`${plural(all.filter((r) => r.file === 'board').length, 'board')} found`);
    was.current = reading;
  }, [reading]);

  const many = all.length > MANY;
  const needle = many ? find.trim().toLowerCase() : '';
  const shown = (accounts ?? []).map((account) => ({ account, repos: account.repos.filter((r) => `${r.repo}\n${r.title ?? ''}`.toLowerCase().includes(needle)) })).filter(({ repos }) => !needle || repos.length);
  const text = accounts && summary(accounts);
  const empty = reading && !accounts && !recent.length && !problem;
  return (
    <div className="content boards">
      <div className="title">
        <div><h1 id="page-title" tabIndex={-1}>Your boards</h1>
          <p className="sub">{readAt ? `Read ${ago(readAt)}. ` : ''}{empty ? '\u00a0' : !reading ? '' : accounts ? 'Asking GitHub again…' : 'Looking for your boards…'}</p></div>
        <button className="btn quiet" aria-disabled={reading} onClick={look}>Look again</button>
      </div>
      {problem ? <div className="alert"><div className="grow"><p className="top">{problem.text}</p>{readAt ? <p>What you see was read {ago(readAt)}.</p> : null}</div></div> : null}
      <p>Only accounts where the App is installed, and there only the repositories you have access to.</p>
      {empty ? <Waiting text="Looking for your boards…" /> : null}
      {recent.length ? <section className="card pad" aria-label="Recent"><h2>Recent</h2><ul className="links">{recent.map((r) => <BoardLink key={recentName(r)} repo={r.repo} branch={r.branch} title={r.title} sub={recentName(r)} />)}</ul></section> : null}
      {text ? <div className="alert plain"><p className="grow">{text}</p><SetupGuide to={accounts.length === 0 ? 'app' : text === NO_BOARD ? 'file' : undefined} /></div> : null}
      {many ? <input type="search" aria-label="Find a repository or a board" placeholder="Find a repository or a board" value={find} onChange={(e) => setFind(e.target.value)} /> : null}
      {shown.map(({ account, repos }) => <AccountCard key={account.name} account={account} repos={repos} open={needle !== ''} />)}
      {needle && !shown.length ? <p>No repository or board has “{find.trim()}” in its name.</p> : null}
      <section className="card pad" aria-label="Something is missing?">
        <h2>Something is missing?</h2>
        <p>Install the App where the board is, or add the repository to its installation. {install ? <Outside href={install}>Install on GitHub</Outside> : null} <SetupGuide to="repositories" /></p>
        <p>If the organization uses single sign-on, open <code>https://github.com/orgs/&lt;organization&gt;/sso</code>, then sign out and in again. <SetupGuide to="sso" /></p>
        <details><summary>Open a board by its address</summary><OpenBoard /></details>
      </section>
    </div>
  );
}
