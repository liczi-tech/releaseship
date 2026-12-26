// What crosses the seam between the board and its data. Types only, plus one error class: no DOM, no network, no Node.
// Two sources implement `Source`: src/demo/source.ts (simulated) and src/live/source.ts (GitHub).

export type AppId = string;
export type EnvId = string;
/** The key of a version. Demo: a short commit, or "2.8.1" for an app without numbers. Live: 40 hex characters, or the raw image tag when it names no commit ("0.4.0"). */
export type Version = string;
export type Mode = 'deploy' | 'rollback' | 'redeploy';

// ---- configuration (schema/releaseship.schema.json)
export type Target =
  | { type: 'pin'; repo: string; workflow: string; branch?: string; blocked?: string; /** Where its workflow releases to. Missing: only to the last environment. */ environments?: EnvId[] }
  | { type: 'tag'; repo: string; prefix: string };
export interface VersionFile { repo: string; file: string; image: string; branch?: string }
export interface App {
  id: AppId; name: string; group?: string; repo: string; paths?: string[]; migrations?: string[];
  /** Folders with nothing but configuration, beside `paths`. */
  configuration?: string[];
  /** A key in `targets`. null: goes to production another way. Missing: an error, unless the app never goes there. */
  target?: string | null;
  gate?: 'healthy' | 'none';
  /** What stands before the number in the name of its Git tag. "v" when missing. */
  tagPrefix?: string;
  /** null: this app has no release workflow, so it goes on without a number. */
  release?: null;
  versions: Record<EnvId, VersionFile>;
}
export interface BoardConfig {
  version: 1; title: string; environments: { id: EnvId; name: string }[]; targets: Record<string, Target>; apps: App[];
  /** A trial: the workflow only shows its plan, and nothing is deployed. */
  dryRun?: boolean;
  /** The workflow in the repository of each app that gives a version its number, and the first environment that takes only versions with one. */
  release?: { workflow: string; before: EnvId };
}

// ---- what the board shows
/**
 * What is not there yet. `loading`: it is being read, or will be when somebody opens it. `failed`: GitHub did not give it, and the
 * next read tries again. The value beside it is null, "unknown" or missing, so it can never be taken for a good one.
 */
export type Unread = 'loading' | 'failed';
/** One app on one environment. No entry at all means the version could not be read. */
export interface Place {
  /** What Git asks for, unless `wanted` is set; then what still runs, or null when nobody can tell. */
  version: Version | null;
  /** Set only after a failure: what Git asks for. */
  wanted?: Version;
  /** unknown: no result was reported. It must never look healthy. */
  health: 'healthy' | 'degraded' | 'syncing' | 'unknown';
  /** Demo only. The live board cannot see drift, so it leaves this out and must not say "in sync". */
  sync?: 'out';
  at: string | null;
  /**
   * On an environment that is a gate, and only while `health` is unknown: this version was there before, and its newest result was good.
   * When that was reported. The gate counts it (decision 16), and it must not be shown as the health of now.
   */
  confirmedAt?: string;
  /** Its result, or since when it is there, is not settled. A `health` other than unknown, and an `at`, are. */
  unread?: Unread;
}
export interface Change { commit: string; title: string; by: string; migration: boolean | null }
export interface Release {
  version: Version;
  /** What people read: its number as "v1.5.0", or the first 7 characters of a commit. */
  label: string;
  /** Its numbers, highest first, such as ["1.5.0"]. []: none. null: they could not be read. Missing: this app has no numbers. */
  numbers?: string[] | null;
  commit: string | null;
  title: string;
  by: string;
  /** When it reached the first environment. */
  at: string | null;
  /** null: cannot be told. Never show it as "no migration". */
  migration: boolean | null;
  /** true: every change in it is configuration and nothing else. null or missing: nothing is said, because only a proven "only" may be written. */
  configuration?: boolean | null;
  /** Its last result on each environment that is a gate. Missing: the source does not say. */
  tested?: Partial<Record<EnvId, 'healthy' | 'failed' | 'unknown'>>;
  /** Commits it adds to the release before it. null: cannot be told. Missing: `title` says it all (demo). */
  changes?: Change[] | null;
  /** `changes` and `migration` were not read, which is not the same as "cannot be told". */
  unread?: Unread;
  /** Its result in `tested` is not known because only so many commits were read. */
  limit?: number;
}
export interface Deployment {
  id: string; app: AppId; env: EnvId; from: Version | null; to: Version; by: string | null; at: string;
  mode: Mode | null; status: 'done' | 'failed' | 'running' | 'unknown';
  /** The commit. Null when nobody can tell which one it was (then `at` is not when it went out), and in the demo. */
  url: string | null;
  /** When its newest result was reported. */
  reportedAt?: string;
  /** With the status "unknown": its result was not read, which is not the same as none. */
  unread?: Unread;
  /** With `unread`: because only so many commits were read, and not because something failed. */
  limit?: number;
}
export type Part = 0 | 1 | 2 | 3 | 4;
export interface RunItem {
  app: AppId; from: Version | null; to: Version | null; mode: Mode | null;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'not-started' | 'unknown';
  /**
   * The part it is in, or where it stopped: Requested, Pipeline checks, Written to Git, Argo CD deploys, Healthy. A trial
   * has the first two and "Nothing was deployed". Something proved every part before it, and it never gets smaller.
   */
  part: Part;
  /** The newest result that Argo CD reported for this version since this try of the run began. Missing: none, or nobody can tell. */
  result?: 'running' | 'done' | 'failed';
  /** With the result `done`: milliseconds from the start of the run to it. */
  took?: number;
  url: string | null;
  /** What the workflow said when it went wrong here, in its own words, and that it ran an app in a trial. */
  notes?: string[];
}
export interface Run {
  /** One run releases to one environment. null: nobody can tell which. */
  env: EnvId | null;
  /** `target`: a key in `targets`. Missing: the source does not say (demo). */
  id: string; target?: string; url: string | null; startedBy: 'board' | 'elsewhere'; at: string; inOrder: boolean; dryRun: boolean;
  status: 'running' | 'done' | 'failed' | 'refused' | 'unknown';
  /** Since when a person waits for it, when that is not `at`: the click in this page, or the begin of another try. */
  since?: string;
  /** Of a run that somebody started again: which try it is. */
  attempt?: number;
  /** GitHub has not shown it for more than a minute, so nobody knows whether it began or ended. */
  missing?: true;
  /** Why the workflow refused, in its own words. Empty: the reason is only in GitHub, so link to `url`. */
  refusal: string[];
  /** Empty while nobody knows which apps it has. */
  items: RunItem[];
}
/** What is not set up, so that the page can lead to the section of the setup guide for it (src/ui/guide.ts). Never for a failure of GitHub or of the network. */
export type Guide = 'app' | 'repositories' | 'paused' | 'permission' | 'sso' | 'access' | 'file' | 'board' | 'mistakes' | 'version' | 'changes' | 'result' | 'blocked' | 'workflow' | 'start' | 'inputs';
/** Something the source could not find out. The board shows the text, which begins with the same words for the same `what`; the rules treat it as unknown. */
export interface Gap {
  app: AppId | null; env: EnvId | null;
  /** `numbers`: the tags of an app. `releasing`: the runs of the release workflow. `access`: what the App or the person cannot reach. `limit`: the board reads less often. Their text is a whole sentence, and they have no app. */
  what: 'version' | 'newest' | 'history' | 'result' | 'changes' | 'migrations' | 'blocks' | 'runs' | 'numbers' | 'releasing' | 'access' | 'limit';
  text: string;
  /** Of `runs`: the key in `targets` whose workflow it is. */
  target?: string;
  /** GitHub did not answer, so nobody knows whether there is something. */
  unread?: true;
  guide?: Guide | undefined;
  /** Only so many commits were read, because we chose so. Nothing is wrong, so the page says it at the end of a history and nowhere else. */
  limit?: number;
}
export interface Abilities {
  /** Kinds of target this source can start. Everything else is shown with the manual step. */
  targets: Target['type'][];
  unblock: boolean;
  orderAcrossTargets: boolean;
  /** A rollback may start while the app is still deploying. */
  rollbackWhileRunning: boolean;
}
/** The release workflow of an app at work on one version. It deploys nothing. */
export interface Releasing { app: AppId; version: Version; state: 'running' | 'failed'; url: string | null }
/** Immutable: a source replaces it and never changes it in place (React compares by reference). */
export interface Snapshot {
  kind: 'demo' | 'live'; config: BoardConfig; readAt: string; dryRun: boolean; can: Abilities;
  /** Newest first. */
  releases: Record<AppId, Release[]>;
  apps: Record<AppId, Record<EnvId, Place>>;
  /** Of every environment that can be released to, newest first. */
  deployments: Deployment[];
  /** Reason by "app@version". */
  blocked: Record<string, string>;
  /** Newest first. */
  runs: Run[];
  gaps: Gap[];
  /** Release workflows that run, or that failed and were not tried again. One that is done is a number of its version. */
  releasing?: Releasing[];
  /** Apps of which only `apps` counts by now. Their releases, deployments and blocks are not known, and the rules allow nothing. */
  unread?: Record<AppId, Unread>;
  /** Versions whose commit GitHub did not give, so nobody knows what is newer than they are. Nothing new of these apps goes out, and a rollback between two others can. */
  unordered?: Record<AppId, Version[]>;
}

// ---- what the board asks for
export interface ReleaseRequest {
  env: EnvId;
  /** `from` is what Git asked for when the person looked, so a change since then is noticed. */
  items: { app: AppId; from: Version; to: Version }[];
  inOrder: boolean;
  /** Blocks the version that the environment leaves, and for all of them. Only with one item. */
  block: string | null;
  /** Other places of the same code where the block counts too. */
  blockAlso?: AppId[];
}
export interface Started { runId: string | null; url: string | null }
export type ProblemCode =
  | 'signed-out' | 'no-board' | 'bad-config' | 'not-allowed' | 'bad-request'
  | 'unknown-app' | 'twice' | 'bad-version' | 'unknown-version' | 'not-releasable' | 'several-targets'
  | 'moved' | 'blocked' | 'not-tested' | 'unhealthy' | 'unconfirmed' | 'never-ran' | 'current' | 'busy' | 'unread'
  | 'github-refused' | 'github-limit' | 'github-down' | 'maybe-started' | 'offline' | 'not-built';
export interface Problem { code: ProblemCode; text: string; app?: AppId; guide?: Guide }
/** What `release` rejects with. `text` is a sentence a person can act on. */
export class Refused extends Error {
  problem: Problem;
  constructor(problem: Problem) { super(problem.text); this.name = 'Refused'; this.problem = problem; }
}

/** Who is signed in. */
export interface Viewer { id: number; login: string; name: string | null }

// ---- the boards a person can choose from
/** `mistakes`: the file is there and cannot be used. `unknown`: it could not be read, and must never look like `none`. */
export interface FoundRepo { repo: string; file: 'board' | 'mistakes' | 'none' | 'unknown'; /** Only of a board, and only what its file claims. */ title?: string }
/** `part`: GitHub named only some of its repositories. `paused`: the installation is, so it named none. */
export interface Account { name: string; state: 'whole' | 'part' | 'paused'; repos: FoundRepo[] }
/** A board this person opened. `branch` null: the default one. */
export interface RecentBoard { repo: string; branch: string | null; title: string }
/** Where the App is installed and the person has access. Links and nothing else: opening a board reads its file and the rights again. */
export interface BoardList {
  /** null: nothing is known yet. */
  accounts: Account[] | null;
  readAt: string | null;
  /** GitHub is being asked, or will be as soon as somebody looks. */
  reading: boolean;
  /** Newest first. */
  recent: RecentBoard[];
  /** Where to install the App. */
  install: string | null;
}

/** One thing to do in a story. `go`: where on the board, `app` null for the dashboard. `commit`: the app that needs a new commit for it. */
export interface Step { text: string; done: boolean; go?: { app: AppId | null; env: EnvId }; commit?: AppId }
export interface Story { id: string; title: string; about: string; steps: Step[] }

export interface Source {
  /** null until the first read. The same reference until something changed. */
  getSnapshot(): Snapshot | null;
  /** Why the last read failed. The old snapshot stays, and `readAt` says how old it is. */
  getProblem(): Problem | null;
  /** Only while no board is open. null: nobody is signed in. `getProblem` says why the last search failed, and an older list stays. */
  getBoards?(): BoardList | null;
  subscribe(listener: () => void): () => void;
  refresh(): void;
  /** Somebody looks at so many of the newest releases of an app, so what they bring is read. Missing: everything is there. */
  open?(app: AppId, rows: number): void;
  /** `seen`: what was on the screen when the person approved. What changed since then is refused. A version that needs a number and has none gets its release workflow started too, and its deployment waits for it. */
  release(request: ReleaseRequest, seen: Snapshot): Promise<Started>;
  /** Starts only the release workflow of the app for this version. Missing: this source cannot. */
  makeRelease?(app: AppId, version: Version): Promise<void>;
  /** Which board this is, in words: "harbor-shop/infra, branch trial/x". The title is only what its file claims. Missing: there is only one (demo). */
  board?: string;
  /** Null: nobody is signed in. After 8 hours it still says who was, because the old data stays. Missing: there is no sign-in (demo). */
  getViewer?(): Viewer | null;
  /** Leaves the page for GitHub. When that does not work, `getProblem` says why. */
  signIn?(): Promise<void>;
  signOut?(): Promise<void>;
  /** Only when `can.unblock`. */
  unblock?(app: AppId, version: Version): void;
  /** Demo only: the next deployment fails. */
  failNext?(on: boolean): void;
  /** Demo only: a new commit in an app, which the pipeline deploys to the first environment. */
  commit?(app: AppId): void;
  /** Demo only: ways to try the board. The same reference until something changed. */
  getStories?(): Story[];
}
