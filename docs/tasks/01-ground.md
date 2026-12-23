# 01 Ground: Vite, TypeScript, the contract, safer rules

Depends on: nothing. Blocks: 02 and 03, which then run at the same time.

## Goal

The demo looks and behaves as before, but it is built with Vite, the rules are typed, browser tests hold its
behaviour in place, and `src/contract.ts` says what a data source is. The drawing code is not rewritten here: it
moves to `src/legacy/` and task 02 replaces it.

## Read first

Line numbers in all task files are from commit `39a2adb`: `git show 39a2adb:public/app/main.js`.

- `AGENTS.md`, `docs/decisions.md`
- `public/app/model.js:84-103` (what may be released), `:106-118` (status of an app), `:12-61` (configuration),
  `:150-159` (steps by hand)
- `test/model.test.js:62-104` (gate, rollback, failure), `scripts/bundle.mjs:7-20`, `scripts/serve.mjs:9-23`
- `public/app/main.js:97-137` (dragging), `:496-530` (focus and addresses): the browser tests cover these
- `schema/releaseship.schema.json:47-53`, `:63-116`, `:180-184`

## Contract

### Files

```text
index.html               live entry, loads src/main-live.tsx (here: an empty page that says "Not built yet")
demo.html                demo entry, from public/index.html, loads src/main-demo.ts
public/                  _headers, favicon.svg, liczi.svg, theme.js   (copied as they are)
src/contract.ts          below, word for word
src/model.ts             from public/app/model.js
src/demo/data.ts         from public/app/demo.js
src/live/source.ts       a stub of `Source`: no snapshot, problem `not-built`, `release` rejects with it
src/legacy/main.js       from public/app/main.js, only its imports change
src/ui/style.css         from public/app/style.css;   src/fonts/   from public/fonts/
server/static.ts         serves a folder with the headers of its `_headers` file (from scripts/serve.mjs)
scripts/preview.ts       serves dist/app on 127.0.0.1 through server/static.ts
scripts/bundle.mjs       writes dist/releaseship-demo.html from a Vite build
test/*.test.ts           Node's test runner;   test/browser/*.spec.ts   Playwright
```

### Packages, exact versions

`react@19.3.1 react-dom@19.3.1`; for development `vite@8.4.5 @vitejs/plugin-react@6.3.1 typescript@7.1.2
@playwright/test@1.66.1 @types/react@19.3.4 @types/react-dom@19.3.0 @types/node@26.6.12`. Commit the lock file.
`"engines": { "node": ">=22.18" }`.

### Scripts

| Name | Runs |
| --- | --- |
| `dev` | `vite --host 127.0.0.1 --port 8791 --open /demo.html` |
| `build` | `tsc --noEmit && vite build` |
| `test` | `node --test 'test/*.test.ts'` |
| `test:browser` | `npm run build && npm run bundle && playwright test` |
| `bundle` | `node scripts/bundle.mjs` |
| `check` | `npm test && npm run test:browser` |

### `src/contract.ts`

This file is the agreement between 02 and 03. It type-checks as it stands. Change it only if something here cannot
work, and say so in the pull request.

```ts
// What crosses the seam between the board and its data. Types only, plus one error class: no DOM, no network, no Node.
// Two sources implement `Source`: src/demo/source.ts (simulated) and src/live/source.ts (the local server).

export type AppId = string;
export type EnvId = string;
/** The key of a version. Demo: "2.8.1". Live: 40 hex characters, or the raw image tag when it names no commit ("0.4.0"). */
export type Version = string;
export type Mode = 'deploy' | 'rollback' | 'redeploy';

// ---- configuration (schema/releaseship.schema.json)
export type Target =
  | { type: 'pin'; repo: string; workflow: string; branch?: string; blocked?: string }
  | { type: 'tag'; repo: string; prefix: string };
export interface VersionFile { repo: string; file: string; image: string; branch?: string }
export interface App {
  id: AppId; name: string; group?: string; repo: string; paths?: string[]; migrations?: string[];
  /** A key in `targets`. null: goes to production another way. Missing: an error, unless the app never goes there. */
  target?: string | null;
  gate?: 'healthy' | 'none';
  versions: Record<EnvId, VersionFile>;
}
export interface BoardConfig {
  version: 1; title: string; environments: { id: EnvId; name: string }[]; targets: Record<string, Target>; apps: App[];
}

// ---- what the board shows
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
}
export interface Change { commit: string; title: string; by: string; migration: boolean | null }
export interface Release {
  version: Version;
  /** What people read: "2.8.1", or the first 7 characters of a commit. */
  label: string;
  commit: string | null;
  title: string;
  by: string;
  /** When it reached the first environment. */
  at: string | null;
  /** null: cannot be told. Never show it as "no migration". */
  migration: boolean | null;
  /** Its last result on the environment before production. Missing: the source does not say (demo). */
  tested?: 'healthy' | 'failed' | 'unknown';
  /** Commits it adds to the release before it. null: cannot be told. Missing: `title` says it all (demo). */
  changes?: Change[] | null;
}
export interface Deployment {
  id: string; app: AppId; from: Version | null; to: Version; by: string | null; at: string;
  mode: Mode | null; status: 'done' | 'failed' | 'running' | 'unknown'; url: string | null;
}
export interface RunItem {
  app: AppId; from: Version | null; to: Version | null; mode: Mode | null;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'not-started' | 'unknown';
  /** Which of the three steps, when the source knows it (demo). */
  phase: 0 | 1 | 2 | null;
  url: string | null;
}
export interface Run {
  id: string; url: string | null; startedBy: 'board' | 'elsewhere'; at: string; inOrder: boolean; dryRun: boolean;
  status: 'running' | 'done' | 'failed' | 'refused' | 'unknown';
  /** Why the workflow refused, in its own words. Empty: the reason is only in GitHub, so link to `url`. */
  refusal: string[];
  items: RunItem[];
}
/** Something the source could not find out. The board shows the text; the rules treat it as unknown. */
export interface Gap {
  app: AppId | null; env: EnvId | null;
  what: 'version' | 'newest' | 'history' | 'result' | 'changes' | 'migrations' | 'blocks' | 'runs';
  text: string;
}
export interface Abilities {
  /** Kinds of target this source can start. Everything else is shown with the manual step. */
  targets: Target['type'][];
  unblock: boolean;
  orderAcrossTargets: boolean;
  /** A rollback may start while the app is still deploying. */
  rollbackWhileRunning: boolean;
}
/** Immutable: a source replaces it and never changes it in place (React compares by reference). */
export interface Snapshot {
  kind: 'demo' | 'live'; config: BoardConfig; readAt: string; dryRun: boolean; can: Abilities;
  /** Newest first. */
  releases: Record<AppId, Release[]>;
  apps: Record<AppId, Record<EnvId, Place>>;
  /** Production only, newest first. */
  deployments: Deployment[];
  /** Reason by "app@version". */
  blocked: Record<string, string>;
  /** Newest first. */
  runs: Run[];
  gaps: Gap[];
}

// ---- what the board asks for
export interface ReleaseRequest {
  /** `from` is what Git asked for when the person looked, so a change since then is noticed. */
  items: { app: AppId; from: Version; to: Version }[];
  inOrder: boolean;
  /** Blocks the version production leaves. Only with one item. */
  block: string | null;
}
export interface Started { runId: string | null; url: string | null }
export type ProblemCode =
  | 'wrong-host' | 'wrong-origin' | 'not-found' | 'not-allowed' | 'not-json' | 'too-big' | 'bad-request'
  | 'unknown-app' | 'twice' | 'bad-version' | 'unknown-version' | 'not-releasable' | 'several-targets'
  | 'moved' | 'blocked' | 'not-tested' | 'unhealthy' | 'unconfirmed' | 'never-ran' | 'current' | 'busy'
  | 'github-login' | 'github-refused' | 'github-limit' | 'github-down' | 'maybe-started' | 'offline' | 'not-built';
export interface Problem { code: ProblemCode; text: string; app?: AppId }
/** What `release` rejects with. `text` is a sentence a person can act on. */
export class Refused extends Error {
  problem: Problem;
  constructor(problem: Problem) { super(problem.text); this.name = 'Refused'; this.problem = problem; }
}

export interface Source {
  /** null until the first read. The same reference until something changed. */
  getSnapshot(): Snapshot | null;
  /** Why the last read failed. The old snapshot stays, and `readAt` says how old it is. */
  getProblem(): Problem | null;
  subscribe(listener: () => void): () => void;
  refresh(): void;
  release(request: ReleaseRequest): Promise<Started>;
  /** Only when `can.unblock`. */
  unblock?(app: AppId, version: Version): void;
  /** Demo only: the next deployment fails. */
  failNext?(on: boolean): void;
}
```

A source's functions are passed around on their own (`useSyncExternalStore(s.subscribe, s.getSnapshot)`), so they
must not use `this`.

### Changes to the rules

The rules take the narrow type they need, so the demo data still fits: `releases`, `apps`, `deployments`,
`blocked`, and optionally `gaps` and `can`. Without `can`, every kind of target is allowed.

| Rule | Today | From now on |
| --- | --- | --- |
| Gate, unknown test | `releaseAction` answers `deploy` when the version on test is not known or not in the list | compare with what Git asks for on test (`wanted ?? version`). Not known or not in the list: `{ action: null, why: 'unknown' }` |
| Gate, failed on test | only `health` counts | `wanted` set on test and equal to this version: `unhealthy` |
| Gate, no result | cannot happen | health `unknown` or `syncing`: `why: 'unconfirmed'` |
| Gate, older version | always allowed | `tested: 'failed'` gives `unhealthy`, `'unknown'` gives `unconfirmed`, missing stays allowed (demo) |
| "Ran on production" | a version counts when a later deployment left it, **even if it only ever failed there** | a recorded deployment to it decides: `done` yes, only `failed` no, only `unknown` or `running` yes with `unsure: true`. Without any recorded deployment to it, having been left counts as yes |
| Not releasable here | cannot happen | `target` is null or its type is not in `can.targets`: `{ action: null, why: 'by-hand' }` for every deploy and rollback. Decided once both versions are known, before blocks and the gate, which do not matter then. `appStatus` gives the kind `by-hand` with `to` and `waiting` |
| No test environment | the newest release in the list is "up to date" | with a gap `newest` for the app: kind `newest-unknown` |

New functions, pure and tested:

- `splitByTarget(config, items)`: groups the items by target, in list order.
- `returnedItems(run)`: `[app, to]` of the items that are `not-started`, in order.
- `versionLabel(snapshot, app, version)`: the `label` from the list; else 7 characters of 40 hex; else the version.
- `githubSteps` gets `branch` for a `pin` step. For a `tag` step whose version is a commit it must not invent a tag
  (today: `v` plus 40 hex characters). It returns `{ repo, prefix, commit }` for that case.

### Changes to the configuration (code, schema and `docs/configuration.md` together)

- `target: null`: shown, not releasable. A missing target on an app with a production file stays an error, and the
  message names both ways out. `targets` may be `{}` when no app needs one.
- `targets.<id>.branch` and `versions.<env>.branch`: optional, `main` when missing. Error when a `pin` target and
  the production file it writes are in the same repository on different branches.
- `targets.<id>.blocked`: optional path of the file with blocked versions.
- `apps[].migrations`: optional list of folders.
- An `id` of an app with a `pin` target must match `^[A-Za-z0-9][A-Za-z0-9._-]*$`. Today `cat@log, x` is accepted,
  and it would change the meaning of the `several` input.

## Steps, test first

1. **Hold the behaviour.** Install Playwright and write `test/browser/demo.spec.ts` against today's demo (served by
   `scripts/serve.mjs`). Find things by role and name, or by `data-app`; never by class or `data-key`, because task
   02 must pass the same file. Cover:
   - the four groups of the dashboard, search, opening the releases of an app;
   - add one, add all, remove; the count on the button;
   - order: drag with the mouse, arrow keys on the grip (focus stays on it), the "up" button, Escape while
     dragging puts the row back;
   - approve side by side; approve in an order with a failure: the rest does not start and is back in the list;
   - rollback with and without a block, with a reason; "Unblock"; another version in the dialog's select;
   - "Put back" after a failure; "Sync again" on the app that is out of sync;
   - "Do it in GitHub instead" shows `checkout@2.8.1` and the tag;
   - Back in the browser returns the focus to the link that was used; Escape closes the dialog;
   - at 360 px no page is wider than the window, and the sheet opens and closes;
   - each theme sets its colours and survives a reload;
   - no message in the browser's console, which is also how a broken Content-Security-Policy shows.
2. **Move to Vite.** Move the files, make the tests run on `dist/app`, and run the main path once more on
   `file://…/dist/releaseship-demo.html`.
3. **Type the rules.** Rename the test to `.test.ts` and change only its imports: all 18 must pass before you
   change a rule.
4. **Change the rules**, one row of the table at a time, each with a failing test first. Two are bugs today:
   - 2.8.0 fails, back to 2.6.0, then 2.8.1 goes out: `earlierVersions` must not offer 2.8.0.
   - Test has `{ version: null, wanted: '2.8.1', health: 'unknown' }`: 2.8.1 must not be `deploy`.
5. **Configuration**, same way. Extend the test that compares the schema with the code (`test/model.test.js:19`)
   to the new fields.
6. Update CI: `npm ci`, a matrix of Node 22 and 24, `npx playwright install --with-deps chromium`,
   `npm run check`, a longer time limit. Add `npm` to `.github/dependabot.yml`. Add `test-results/` and
   `playwright-report/` to `.gitignore`.
7. The examples: `examples/*.json` get invented Harbor Shop names (`README.md` and the tests that name them too).
8. Update `CONTRIBUTING.md` (paths, commands, the dependency rule), "Try the demo" in `README.md`, and remove the
   "until task 01" line in `AGENTS.md`.

### Traps that were hit while planning

- `node --test` without a pattern also runs the Playwright files and fails. Keep the pattern.
- Vite puts small images into the page as `data:` addresses, which the security headers refuse. Set
  `build.assetsInlineLimit: 0`. For the single file it is the other way round: inline everything.
- With two entries Vite splits shared code, so the single file needs its own build with one input:
  `configFile: false`, `input: 'demo.html'`, `output.codeSplitting: false`, `cssCodeSplit: false`, `write: false`.
  Loading `vite.config.ts` and overriding `input` does not work, because the two lists are merged.
- Escape `</script` in the inlined code. `theme.js` stays a plain script in `<head>`, so the theme does not flash.
  Vite prints a note that it cannot be bundled; that is fine.
- `base: './'`, or the built pages only work at the root of a host.
- Imports need the `.ts` ending. In `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `noEmit`,
  `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `jsx: react-jsx`.
- `vite dev` cannot run under the strict headers. That is why the browser tests use the built files.

## Acceptance criteria

- `npm ci && npm run check` passes on Node 22.18 or newer, and on the newest Node.
- `git diff 39a2adb -M --stat -- public/app/main.js src/legacy/main.js` shows a move with only import lines changed.
- `git show <commit of step 1> --stat` shows the browser tests before the move, and they passed there.
- `npm test` lists the 18 old tests and the new ones, with the two bugs above by name.
- `curl -sI http://127.0.0.1:<port>/demo.html` on the preview shows the same Content-Security-Policy as
  `public/_headers`.
- `grep -c 'src="\./\|href="\./' dist/releaseship-demo.html` prints 0.

## Not in this task

React components, anything that talks to GitHub, a new look, `npm start`.
