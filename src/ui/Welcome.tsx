// What stands in place of the board: the sign-in, and the question which board to open.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GitHubMark, Logo } from './marks.tsx';
import { Maker, ProjectLink } from './parts.tsx';

/** Going to GitHub takes a moment, and a second click would start a second sign-in. */
export function SignInButton({ signIn }: { signIn: () => Promise<void> }) {
  const [going, setGoing] = useState(false);
  return <button className="btn primary" disabled={going} onClick={() => { setGoing(true); void signIn().finally(() => setGoing(false)); }}>Sign in with GitHub</button>;
}

/** For somebody who is signed out. `where`: the board that the address names, so a person sees what a link opens. */
export function Welcome({ text, where, signIn }: { text: string; where: ReactNode; signIn: () => Promise<void> }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current!.focus(), []); // after a sign-out the button that had the focus is gone
  return (
    <main className="welcome">
      <Logo />
      <h1 id="page-title" ref={title} tabIndex={-1}>ReleaseShip</h1>
      {where}
      <p>{text}</p>
      {/* The demo is a page of its own, so it works whatever is wrong with the sign-in. */}
      <div className="ways"><SignInButton signIn={signIn} /><p className="or">or</p><a className="btn line" href="/demo">Open demo</a></div>
      <Maker />
      <p className="maker"><ProjectLink className=""><GitHubMark />ReleaseShip on GitHub</ProjectLink></p>
    </main>
  );
}

export const addressOf = (repo: string, branch: string | null = null) =>
  `/?board=${encodeURIComponent(repo).replaceAll('%2F', '/')}${branch === null ? '' : `&branch=${encodeURIComponent(branch)}`}`;

export function OpenBoard() {
  const [repo, setRepo] = useState('');
  return (
    <form className="open-board" onSubmit={(e) => { e.preventDefault(); location.assign(addressOf(repo.trim())); }}>
      <label htmlFor="board">Repository with the board</label>
      <input id="board" type="text" required placeholder="harbor-shop/infra" autoComplete="off" autoCapitalize="none" spellCheck={false} value={repo} onChange={(e) => setRepo(e.target.value)} />
      <button className="btn primary">Open</button>
    </form>
  );
}
