// The runs of the release workflow, as the board shows them: those this tab started, and those of everybody else.
// What GitHub does not say stays unknown. A run is asked for only while it is active or has just ended.
import { Refused, type AppId, type BoardConfig, type EnvId, type Gap, type Part, type Run, type RunItem, type Snapshot, type Version } from '../contract.ts';
import { fullVersion, isPin, lastEnv, releaseEnvs, samePlace, type Approved } from '../model.ts';
import type { GitHub } from './client.ts';
import { readFacts, type Fact } from './progress.ts';

/** So long after its end a run that this tab never saw active is still looked up. */
const JUST_ENDED = 600_000;
/** GitHub names a run in the answer to a start, and can still say 404 to its number for a few seconds. */
const APPEARS = 60_000;

interface Job { id: number; name: string; status: string; conclusion: string | null; completed_at?: string | null; steps: { status: string; conclusion: string | null }[]; check_run_url: string }
/** What GitHub said last about a run. */
interface Known {
  id: string; target: string; repo: string; title: string; at: string; /** When this try of it began. */ began: string; updated: string; status: string; attempt: number; actor: number | null;
  /** The newest job of each name. Null: nobody looked. */
  jobs: Job[] | null;
  /** Since when GitHub says that there is no such run. */
  missing?: number;
  /** That for more than a minute. It is still asked for. */
  gone?: true;
}
/** A start of this tab. */
interface Start extends Approved { /** The click, by the clock of this computer. */ at?: number; /** Null while its run is not known. */ id: string | null; inOrder: boolean; dryRun: boolean; /** The runs from before it. */ before: Set<string> }

/** What was reported about the version of one app since one try of a run began. */
interface Proof {
  since: number;
  /** Git got this version. */
  written: boolean;
  /** The newest result. `first`: since when it is this one, when somebody can tell. */
  result: { is: 'running' | 'done' | 'failed'; at: number; first?: number } | null;
  /** When it was good, for the time that the release took. */
  good?: number;
  part: Part;
}
/** Of two results of the same second the one that says less good. */
const WORSE = { running: 0, done: 1, failed: 2 };

const RAN_IN_TRIAL = 'This was a trial, but the workflow ran the job of this app. Look whether it was deployed.';
const ENTRY = /^([A-Za-z0-9][\w.-]*)(?:@([\w.-]+))?$/;
/** The apps and versions in the name of a run, "Release checkout@…, catalog@…". `whole`: it is such a list and nothing else. */
export function listIn(title: string): { whole: boolean; apps: { app: AppId; to: string | null }[] } {
  const list = /^(?:Release|Show) (.+?)(?:: .*)?$/s.exec(title)?.[1]?.split(/, */).map((e) => ENTRY.exec(e));
  // A name with other words in it still counts where it says "app@version".
  const whole = list?.every((e) => e !== null) ?? false;
  const found = whole ? list as RegExpExecArray[] : [...title.matchAll(/(?<![\w.-])([A-Za-z0-9][\w.-]*)@([\w.-]+)/g)];
  return { whole, apps: found.map(([, app, to]) => ({ app: app!, to: to ?? null })) };
}

const isDone = (job: Job) => job.status === 'completed';
const far = ({ status }: Job) => (status === 'completed' ? 2 : status === 'in_progress' ? 1 : 0);
/** Answers can overtake each other, so what is known of one try of a run only grows. Another try begins again. */
function grown(old: Known | undefined, run: Known): Known {
  if (!old || run.attempt > old.attempt) return run;
  if (run.attempt < old.attempt) return old;
  // One that never began can also go: GitHub may show a place for jobs whose names it does not know yet.
  const jobs = [...Map.groupBy([...(old.jobs ?? []).filter((j) => far(j) > 0 || !run.jobs), ...run.jobs ?? []], (j) => j.name).values()].map((same) => same.reduce((a, b) => (b.id > a.id || (b.id === a.id && far(b) >= far(a)) ? b : a)));
  return { ...run, status: old.status === 'completed' ? old.status : run.status, jobs: old.jobs || run.jobs ? jobs : null };
}
const progress = (run: Known) => (run.jobs ?? []).filter((j) => isDone(j) && j.name !== 'plan').length;

export function createRuns({ github, person, now }: { github: GitHub; /** Who is signed in. */ person: number; now: () => number }) {
  const known = new Map<string, Known>();
  /** GitHub can say that a run ended before it says so of its last job. */
  const isOver = (run: Known) => run.status === 'completed' && run.jobs !== null && (run.jobs.every(isDone) || !justEnded(run));
  /** What the workflow said about a job that failed, by the number of the job. */
  const said = new Map<number, string[]>();
  /** How often each was asked for, and all of them. */
  const asked = new Map<number, number>();
  let askedInAll = 0;
  const unheard = (jobs: Job[]) => jobs.filter((j) => ['failure', 'timed_out'].includes(j.conclusion ?? '') && !said.has(j.id));
  const justEnded = (run: Known) => Date.parse(run.updated) > now() - JUST_ENDED;
  const starts: Start[] = [];
  /** By run, try, app and version. */
  const proofs = new Map<string, Proof>();
  /** Versions that the name of a run cuts, once they were found. A read that lost the releases does not take them back. */
  const wholes = new Map<string, Version>();
  /** What the last look at the versions that are being written brought. */
  let facts: Fact[] = [];

  const path = (repo: string, ...rest: string[]) => ['repos', ...repo.split('/'), ...rest];
  /** Rejects at the end of the sign-in. Anything else that goes wrong is null. */
  const orNull = <T>(job: Promise<T>): Promise<T | null> => job.catch((e) => { if (e instanceof Refused && e.problem.code === 'signed-out') throw e; return null; });

  /** Reads the jobs of a run that GitHub has just told about. All of it is taken over at once, or nothing. */
  async function look(target: string, repo: string, told: any) {
    if (!Number.isSafeInteger(told?.id)) throw new TypeError('no run');
    const id = String(told.id);
    const old = known.get(id);
    const run: Known = {
      id, target, repo, title: String(told.display_title ?? ''), at: String(told.created_at), began: String(told.run_attempt > 1 ? told.run_started_at : told.created_at), updated: String(told.updated_at), status: String(told.status),
      attempt: Number(told.run_attempt ?? 1), actor: told.actor?.id ?? null, jobs: null,
    };
    if (old) { delete old.missing; delete old.gone; } // here it is
    if (old && isOver(old) && old.attempt >= run.attempt && !(unheard(old.jobs!).length && justEnded(run))) return;
    if (run.status === 'completed' && !old?.jobs && !justEnded(run)) { known.set(id, run); return; }
    const found = await orNull((async () => {
      const { jobs } = await github.rest('GET', path(repo, 'actions', 'runs', id, 'jobs'), { per_page: '100' });
      // At least one job runs in each try. When all of them ended before it began, GitHub still tells about the try before.
      if (run.attempt > 1 && jobs.length && (jobs as Job[]).every((j) => Date.parse(j.completed_at ?? '') < Date.parse(run.began))) return null;
      return [...Map.groupBy(jobs as Job[], (j) => j.name).values()].map((same) => same.reduce((a, b) => (b.id > a.id ? b : a)));
    })());
    if (found) {
      run.jobs = found;
      // While the run goes on one at a time, so that it never costs more than three requests every ten seconds.
      const open = unheard(found).sort((a, b) => (asked.get(a.id) ?? 0) - (asked.get(b.id) ?? 0));
      await Promise.all((run.status === 'completed' ? open : open.slice(0, 1)).map(async (j) => { askedInAll++; asked.set(j.id, (asked.get(j.id) ?? 0) + 1); const texts = await orNull(reasons(repo, j)); if (texts) said.set(j.id, texts); }));
    } else if (old?.jobs && old.attempt === run.attempt) return; // the next read tries again
    known.set(id, grown(known.get(id), run)); // another read may have been faster
  }
  /** Why a job failed, in the words of the workflow. Null: GitHub has no word about it yet. The address in the answer is not used, only its number. */
  async function reasons(repo: string, job: Job): Promise<string[] | null> {
    const number = /\/(\d+)$/.exec(job.check_run_url)?.[1];
    if (!number) return [];
    const notes: { annotation_level: string; message: string }[] = await github.rest('GET', path(repo, 'check-runs', number, 'annotations'), { per_page: '100' });
    if (notes.length === 0) return null; // each failure has at least its exit code
    return [...new Set(notes.filter((n) => n.annotation_level === 'failure' && !/^Process completed with exit code/.test(n.message)).map((n) => n.message))].slice(0, 10);
  }
  /** One run by its number, for those that no list has any more, or not yet. */
  async function again(run: Known) {
    try {
      await look(run.target, run.repo, await github.rest('GET', path(run.repo, 'actions', 'runs', run.id)));
    } catch (e) {
      if (!(e instanceof Refused)) return;
      if (e.problem.code === 'signed-out') throw e;
      if (e.problem.code !== 'github-refused') return;
      // GitHub can need a moment to show a run, and one bad answer ends none. A run can also be deleted once it has ended.
      run.missing ??= now();
      if (now() > run.missing + APPEARS) run.gone = true;
    }
  }
  const active = () => [...known.values()].filter((r) => !isOver(r) && (r.status !== 'completed' || r.jobs !== null));

  /** Where a run releases to: what this tab sent, or the end of its name when the workflow has to be told. null: nobody can tell. */
  function envOf(run: Known, config: BoardConfig): EnvId | null {
    const start = starts.find((s) => s.id === run.id);
    if (start) return start.env;
    const targets = Object.values(config.targets).filter((t) => samePlace(t, config.targets[run.target]));
    const named = targets.flatMap((t) => (isPin(t) && t.environments) || []);
    if (named.length === 0) return targets.length || releaseEnvs(config).length < 2 ? lastEnv(config) : null; // of a workflow that is not in the file any more nobody can tell
    const env = /: ([\w.-]+)$/.exec(run.title)?.[1];
    return env !== undefined && named.includes(env) ? env : null;
  }
  /** Finds the run of a start that got no id: the first new one of this person with exactly its list and its environment. */
  function recognize(config: BoardConfig, releases: Snapshot['releases']) {
    const text = (items: { app: AppId; to: Version | null }[]) => items.map((i) => `${i.app}@${i.to && (fullVersion(releases[i.app], i.to) ?? i.to)}`).join();
    for (const start of starts) {
      if (start.id !== null) continue;
      const mine = [...known.values()].filter((r) => r.actor === person && !start.before.has(r.id) && !starts.some((s) => s.id === r.id) && samePlace(config.targets[r.target], config.targets[start.target])
        && isShow(r.title) === start.dryRun && envOf(r, config) === start.env && text(listIn(r.title).apps) === text(start.items));
      start.id = mine.sort((a, b) => Number(a.id) - Number(b.id))[0]?.id ?? null;
    }
  }
  const isShow = (title: string) => /^Show /.test(title);
  const isTrial = (run: Known) => starts.find((s) => s.id === run.id)?.dryRun ?? isShow(run.title);

  /** Adds what these say about a version while a job ran. `end` is not a number until it ended: what Git got later came from another run. */
  function prove(proof: Proof, app: AppId, env: EnvId | null, to: Version | null, all: Fact[], end: number) {
    const { since } = proof;
    // Newest first, so the first one is what Git asked for last.
    const mine = all.filter((f) => f.app === app && f.env === env && !(Date.parse(f.at) > end));
    const found = mine.find((f) => f.to === to);
    if (!found) return;
    const written = found.url !== null && Date.parse(found.at) >= since;
    proof.written ||= written;
    const at = Date.parse(found.reportedAt ?? '');
    if (found.status === 'unknown' || !(at >= since) || !(written || found === mine[0])) return;
    const { status: is } = found;
    const old = proof.result;
    if (old && !(at > old.at || (at === old.at && WORSE[is] > WORSE[old.is]))) return;
    // The job waits for the result, so a good one after it belongs to a later sync.
    const first = old?.is === is ? old.first : at > end ? proof.good : at;
    proof.result = { is, at, first };
    if (is === 'done') proof.good = first;
  }

  /** One run as the board shows it, or null when it has only apps of somebody else. */
  function shape(run: Known, config: BoardConfig, { releases, deployments }: Pick<Snapshot, 'releases' | 'deployments'>): Run | null {
    const start = starts.find((s) => s.id === run.id);
    const env = envOf(run, config);
    const isApp = (id: AppId) => config.apps.some((a) => a.id === id);
    const { whole, apps } = listIn(run.title);
    const jobs = run.jobs ?? [];
    const plan = jobs.find((j) => j.name === 'plan');
    // The name can be cut, or say something else. Until the apps have jobs, such a name may hide one of them.
    const settled = run.status === 'completed' || (jobs.some((j) => j.name !== 'plan') && (!plan || isDone(plan)));
    const listed = settled || (whole && apps.every((e) => isApp(e.app))) ? apps.filter((e, i, all) => isApp(e.app) && all.findIndex((x) => x.app === e.app) === i) : [];
    // An app with a job is in the run.
    for (const { name } of jobs) if (name !== 'plan' && isApp(name) && !listed.some((e) => e.app === name)) listed.push({ app: name, to: null });
    if (!start && listed.length === 0 && whole && apps.every((e) => e.to !== null) && settled) return null;
    const page = `https://github.com/${run.repo}/actions/runs/${run.id}`;
    const wholeOf = (app: AppId, to: string) => {
      const key = `${app}@${to}`;
      const found = fullVersion(releases[app], to) ?? wholes.get(key);
      if (found) wholes.set(key, found);
      return found;
    };
    const items: Pick<RunItem, 'app' | 'from' | 'to' | 'mode'>[] = start?.items
      ?? listed.map(({ app, to }) => ({ app, from: null, to: to && (wholeOf(app, to) ?? to.replace(/^sha-(?=[0-9a-f]{40}$)/, '')), mode: null }));
    /** What Argo CD reported for this version: by a deployment since the run began, or by the one Git asks for now. */
    const reported = (app: AppId, to: Version | null) => {
      const mine = deployments.filter((d) => d.app === app && d.env === env);
      const found = mine.find((d) => d.to === to);
      return found && (found === mine[0] || Date.parse(found.at) >= Date.parse(run.at)) ? found.status : null;
    };
    const ended = run.gone || isOver(run) || (run.status === 'completed' && run.jobs === null);
    const jobOf = (app: AppId) => jobs.find((j) => j !== plan && j.name === app);
    const dryRun = isTrial(run);
    /** How far an app is. Git and Argo CD count only once its job has begun: before that somebody else did it. */
    const proofOf = ({ app, to }: Pick<RunItem, 'app' | 'to'>): Proof => {
      const job = jobOf(app);
      const began = job !== undefined && (job.status === 'in_progress' || (isDone(job) && !neverRan(job)));
      // A job that was good keeps its result when only the others are tried again.
      const since = Date.parse(job?.completed_at && Date.parse(job.completed_at) < Date.parse(run.began) ? run.at : run.began);
      const key = JSON.stringify([run.id, run.attempt, app, to, since]);
      const proof = proofs.get(key) ?? { since, written: false, result: null, part: 1 };
      proofs.set(key, proof);
      if (began && !dryRun) for (const all of [deployments, facts]) prove(proof, app, env, to, all, Date.parse(job.completed_at ?? ''));
      const { result, written } = proof;
      proof.part = Math.max(proof.part, !began ? (plan?.conclusion === 'success' ? 2 : 1) : result?.is === 'done' ? 4 : result || written ? 3 : 2) as Part;
      return proof;
    };
    // Only when no app has begun. A second try has only its own jobs, so nobody knows what the first one did.
    const refused = ended && run.attempt <= 1 && plan?.conclusion === 'failure' && items.every((i) => { const job = jobOf(i.app); return !job || neverRan(job); });
    const stateOf = ({ app, to }: Pick<RunItem, 'app' | 'to'>): RunItem['state'] => {
      const job = jobOf(app);
      if (!job) return !ended ? 'waiting' : refused || (dryRun && plan?.conclusion === 'success') ? 'not-started' : 'unknown';
      if (['queued', 'waiting', 'pending'].includes(job.status)) return 'waiting';
      if (job.status === 'in_progress') return 'running';
      if (job.status !== 'completed') return 'unknown';
      if (neverRan(job)) return run.attempt > 1 ? 'unknown' : 'not-started'; // an earlier try may have written
      if (said.get(job.id)?.some((text) => text.startsWith('BROKEN: '))) return 'unknown'; // the script stopped, maybe after it had written
      if (dryRun) return 'unknown'; // a workflow that does not obey `dry_run`: what this job did is not what its name says
      const { result } = proofOf({ app, to });
      const failed = (result ? result.is : reported(app, to)) === 'failed';
      if (job.conclusion === 'success') return failed ? 'unknown' : 'done'; // two sources disagree
      return failed && ['failure', 'timed_out'].includes(job.conclusion ?? '') ? 'failed' : 'unknown';
    };
    const told = items.map((item): RunItem => {
      const job = jobOf(item.app);
      const notes = [...(job && said.get(job.id)) ?? [], ...(dryRun && job && ['in_progress', 'completed'].includes(job.status) && !neverRan(job) ? [RAN_IN_TRIAL] : [])];
      const { part, result, since } = proofOf(item);
      const took = result?.is === 'done' && result.first !== undefined ? result.first - since : undefined;
      return { app: item.app, from: item.from, to: item.to, mode: item.mode, state: stateOf(item), part, ...(result ? { result: result.is } : {}), ...(took === undefined ? {} : { took }), url: job ? `${page}/job/${job.id}` : null, ...(notes.length ? { notes } : {}) };
    });
    const refusal = (refused && said.get(plan!.id)) || [];
    /** Also of an app that nobody asked for. */
    const noneRan = jobs.every((j) => !isApp(j.name) || neverRan(j));
    const all = (state: RunItem['state']) => told.length > 0 && told.every((i) => i.state === state);
    return {
      id: run.id, env, target: run.target, startedBy: start ? 'board' : 'elsewhere', at: run.at, inOrder: start?.inOrder ?? false, dryRun,
      status: !ended ? 'running' : refused ? 'refused' : all('done') || (dryRun && plan?.conclusion === 'success' && noneRan && all('not-started')) ? 'done' : told.some((i) => i.state === 'failed') ? 'failed' : 'unknown',
      ...(run.attempt > 1 ? { attempt: run.attempt, since: run.began } : start?.at ? { since: new Date(start.at).toISOString() } : {}),
      ...(run.gone ? { missing: true as const } : {}),
      // Without a reason the board links to the job, where a person can read it.
      url: refused && refusal.length === 0 ? `${page}/job/${plan!.id}` : page,
      refusal, items: told,
    };
  }
  /** Skipped, or cancelled before a step ran. */
  const neverRan = (job: Job) => job.conclusion === 'skipped' || (job.conclusion === 'cancelled' && (job.steps ?? []).every((s) => s.conclusion === 'skipped' || (s.conclusion === null && s.status !== 'in_progress')));

  return {
    /** The last runs of every workflow of the board. What cannot be read is a gap, because "no run" would count as proof. */
    async read(config: BoardConfig): Promise<Gap[]> {
      const gaps: Gap[] = [];
      const places = Object.entries(config.targets).filter(([, t]) => isPin(t)).filter(([, t], i, all) => all.findIndex(([, o]) => samePlace(o, t)) === i);
      const listed = new Set<string>();
      await Promise.all(places.map(async ([id, target]) => {
        if (!isPin(target)) return;
        try {
          const { workflow_runs } = await github.rest('GET', path(target.repo, 'actions', 'workflows', target.workflow, 'runs'), { event: 'workflow_dispatch', branch: target.branch ?? 'main', per_page: '30' });
          for (const run of workflow_runs) listed.add(String(run.id));
          await Promise.all(workflow_runs.map((run: unknown) => look(id, target.repo, run)));
        } catch (e) {
          if (e instanceof Refused && e.problem.code === 'signed-out') throw e;
          gaps.push({ app: null, env: null, what: 'runs', target: id, text: `Runs are not visible for ${target.workflow}: ${e instanceof Refused ? e.problem.text : 'GitHub did not answer as expected.'}`, ...(e instanceof Refused && e.problem.code === 'github-refused' ? { guide: 'workflow' as const } : {}) });
        }
      }));
      await Promise.all(active().filter((r) => !listed.has(r.id)).map(again));
      return gaps;
    },
    /**
     * Asks only for the runs that have not ended, and what became of the versions that they are writing. Whether an app or a
     * run ended since, so that a whole read has something new.
     */
    async watch(config: BoardConfig): Promise<boolean> {
      const before = new Map(active().map((r) => [r.id, r]));
      const askedBefore = askedInAll;
      await Promise.all([...before.values()].map(again));
      if ([...before].some(([id, old]) => { const run = known.get(id)!; return isOver(run) || progress(run) > progress(old); })) return true;
      const writing = active().filter((r) => !isTrial(r)).flatMap((r) => { const env = envOf(r, config); return env === null ? [] : (r.jobs ?? []).filter((j) => j.status === 'in_progress').map((j) => JSON.stringify([j.name, env])); });
      const wanted = [...new Set(writing)].flatMap((key) => { const [id, env] = JSON.parse(key); const app = config.apps.find((a) => a.id === id); return app ? [{ app, env }] : []; });
      if (wanted.length && askedInAll === askedBefore) facts = await orNull(readFacts(github, wanted)) ?? facts;
      return false;
    },
    /** Newest first. */
    shown(config: BoardConfig, board: Pick<Snapshot, 'releases' | 'deployments'>): Run[] {
      recognize(config, board.releases);
      return [...known.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || Number(b.id) - Number(a.id)).flatMap((run) => shape(run, config, board) ?? []);
    },
    /** Every run that this tab has seen until now. */
    ids: () => new Set(known.keys()),
    /** Remembers a start. With an id its run is there at once, before GitHub lists it. */
    started(start: Start, repo: string) {
      starts.push(start);
      if (start.id === null || known.has(start.id)) return;
      const at = new Date(now()).toISOString();
      known.set(start.id, { id: start.id, target: start.target, repo, title: '', at, began: at, updated: at, status: 'queued', attempt: 0, actor: person, jobs: [], missing: now() });
    },
  };
}
export type Runs = ReturnType<typeof createRuns>;
