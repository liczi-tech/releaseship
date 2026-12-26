// The stories of a source: what to try, and what is done. The ticks are the source's, so they follow the board and not the clicks here.
import type { AppId, EnvId, Step, Story } from '../contract.ts';
import { useBoard } from './context.ts';
import { Mark } from './marks.tsx';

interface Props { stories: Story[]; /** The one that is open. */ open: string | null; setOpen: (id: string | null) => void; commit: (app: AppId) => void; hide: () => void; /** The page of this app is shown, and not the dashboard. */ on: AppId | null }

const doneOf = ({ steps }: Story) => steps.filter((s) => s.done).length;

/** The way to a step. `next`: it is the one to do now, and looks like it. Every one of a story has the same key, so when a step is done, the focus goes on to the next. */
function Way({ step: { go, commit: app }, story, next, commit }: { step: Step; story: Story; next: boolean } & Pick<Props, 'commit'>) {
  const { config, goals, at } = useBoard();
  const nameOf = (id: AppId) => config.apps.find((a) => a.id === id)?.name ?? id;
  const key = `try-${story.id}`;
  const look = next ? 'btn line' : 'link';
  if (app) return <button className={look} data-key={key} aria-label={`New commit in ${nameOf(app)}`} onClick={() => commit(app)}>New commit</button>;
  if (!go) return null;
  const href = `#${go.app ? `/apps/${encodeURIComponent(go.app)}` : '/'}${go.env === goals.at(-1)!.id ? '' : `?to=${encodeURIComponent(go.env)}`}`;
  // It stays a link when that is on the screen already, or the board would move with each choice. The title is above what it leads to.
  return <a className={look} data-key={key} href={href} onClick={() => document.getElementById('page-title')?.focus()}>{go.app ? `${nameOf(go.app)} on ` : 'Go to '}{at(go.env as EnvId).goal.name}</a>;
}

export function Stories({ stories, open, setOpen, commit, hide, on }: Props) {
  const { link } = useBoard();
  const story = stories.find((s) => s.id === open);
  const away = <button className="link" onClick={hide}>Hide</button>;
  if (on !== null) {
    if (!story) return null;
    const n = story.steps.findIndex((s) => !s.done);
    const step = story.steps[n];
    return (
      <section className="card try next" aria-label="Try it">
        <p className="grow"><span className="sub">{story.title}{step ? `, step ${n + 1} of ${story.steps.length}` : ''}</span><br />{step ? step.text : 'You finished this one.'}</p>
        {step ? <Way step={step} story={story} next commit={commit} /> : <a className="btn line" data-key={`try-${story.id}`} href={link('/')}>Try another one</a>}{away}
      </section>
    );
  }
  return (
    <section className="card try" aria-labelledby="try-title">
      <div className="try-head"><h2 id="try-title">Try it</h2><button className="link" onClick={() => location.reload()}>Start again</button>{away}</div>
      {stories.map((s) => (
        <details key={s.id} open={s.id === open}>
          <summary onClick={(e) => { e.preventDefault(); setOpen(s.id === open ? null : s.id); }}><span className="grow">{s.title}</span><span className="sub">{doneOf(s) === s.steps.length ? 'Finished' : `${doneOf(s)} of ${s.steps.length} done`}</span></summary>
          <p className="sub">{s.about}</p>
          <ol>{s.steps.map((step, i) => (
            <li key={i}>{step.done ? <Mark kind="ok" name="Done" /> : <span className="n">{i + 1}</span>}<span className={`grow ${step.done ? 'sub' : ''}`}>{step.text}</span>{step.done ? null : <Way step={step} story={s} next={i === s.steps.findIndex((x) => !x.done)} commit={commit} />}</li>
          ))}</ol>
        </details>
      ))}
    </section>
  );
}
