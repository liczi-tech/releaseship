# 02 The board in React, on the demo source

Depends on: 01. Runs at the same time as 03. Do not touch `server/` or `src/live/`.

## Goal

The whole board is drawn by React from a `Source`. The demo is one such source. The board can also show everything
a live source may report: unknown results, apps released by hand, a refused run. `src/legacy/` is gone.

## Read first

Line numbers are from commit `39a2adb`: `git show 39a2adb:public/app/main.js`.

- `AGENTS.md`, `src/contract.ts`, `src/model.ts`, `test/browser/demo.spec.ts`
- `public/app/main.js:97-137` dragging, `:139-179` the list, `:188-213` approval and order, `:231-289` dashboard,
  `:304-384` one app, `:387-405` deployments, `:410-439` the dialog, `:442-473` the simulation, `:496-530` focus
  and addresses
- `public/app/model.js:126-134` (`finishDeployment`)
- `public/app/style.css:40` (the layout expects the side bar and `main` directly in `body`), `:268-339` (narrow)

## Contract

```text
src/main-demo.tsx    <Board source={createDemoSource()} />      src/main-live.tsx    <Board source={createLiveSource()} />
src/demo/source.ts   export function createDemoSource(options?: { now?: () => number; phaseMs?: number }): Source
src/ui/Board.tsx     export function Board(props: { source: Source })
src/ui/…             one file per part: Dashboard, AppPage, Deployments, ReleaseList, AskDialog, marks, …
```

`createLiveSource` exists as a stub from 01 and is replaced by 03. Import it, do not change it.

### Who owns what

| Owned by | What |
| --- | --- |
| Source | the snapshot: versions, results, blocks, runs. Also the queue of an ordered approval |
| Page | the list and its order, search, open rows, the dialog, the sheet, the theme, the address |

`view.batch`, `view.running`, `startNext()` and `stopQueue()` become `snapshot.runs` and the demo source. The
panel shows the runs seen as running since the page was opened, until "Clear". When such a run ends, the page puts
`returnedItems(run)` back into the list, once per run.

### The demo source

- It turns `ago` into dates once, when it is created, and gives every release a `label` equal to its version.
- `can`: `{ targets: ['pin', 'tag'], unblock: true, orderAcrossTargets: true, rollbackWhileRunning: false }`,
  `kind: 'demo'`, `dryRun: false`, no gaps.
- `release()` checks every item with the model, then runs the three phases of 1.3 s, side by side or in order. In an
  order each item is checked again before its turn (`main.js:203`). A failure stops the rest: `not-started`.
- A block is written only after the rollback succeeded (`main.js:458`). `failNext` fails the next app that starts.
- It replaces the snapshot at every change. `finishDeployment` moves here from the model, with its tests.

### Approving

`can.orderAcrossTargets` true: one `release()` with the whole list. False: one call per group of `splitByTarget`,
one after another; "In this order" is off when there is more than one group, and the panel says that apps released
by different workflows cannot wait for each other. If a call is refused, its items stay in the list with the text of
the refusal next to the app it names, and focus goes to that text. While a call is open the button is disabled.

### What the board says when something is not known

| Snapshot | Shows | Never |
| --- | --- | --- |
| no `Place` for an app and environment | "Version not readable" and the text of the gap | an empty cell |
| health `unknown` | neutral mark, the version, "No result reported" | a green mark, "Healthy" |
| health `syncing` | blue mark, "Deploying" | the new version as running |
| `wanted` set, `version` null | "X failed. What runs now is not known." | "… still runs" |
| `wanted` set, `version` set | as in the demo: "X failed. Y still runs." | |
| `sync` missing, `kind: 'live'` | nothing about sync | "in sync" |
| `migration: null` in what moves | "Migrations are not checked for this app" | "No database migration in between" |
| `changes: null` | "Changes unknown" | "No changes" |
| rollback with `unsure` | the button, and "No result was recorded for this version" | "Ran before" |
| status `by-hand`, target null | what waits, and "Goes to production another way" | a checkbox |
| status `by-hand`, target `tag` | what waits, "Releases by tag are not built yet", and the manual step | a checkbox |
| status `unconfirmed` | "X has no result on Test yet" (the name of the environment) | "not healthy", a checkbox |
| status `newest-unknown` | "New builds are not visible: this app has no test environment" | "Up to date" |
| run item without `phase` | "Running in GitHub" with a link | made-up steps |
| run `refused` | "The workflow refused the list", each sentence of `refusal`, link to the run | "Failed" |
| run or item `unknown` | "Not known how it went. Look in GitHub before you start it again." | "Runs on Production" |
| `getProblem()` set | its text above the page, and how old the data is; the old data stays visible | an empty page |
| `dryRun` | "Trial: nothing is deployed" on every page | |

The number in the head of an environment counts only `healthy` as healthy, and names the unknown ones.
With `can.unblock` false, "Unblock" is a link to the file in GitHub.
In the dialog the first version that surely ran is chosen, even if an unsure one is newer.
Everywhere a version is shown, it is its label. The full version goes into `title` and into "Do it in GitHub".

The demo card with "Make the next deployment fail" shows only for `kind: 'demo'`. The page title ends in "ReleaseShip
demo" or "ReleaseShip".

## Steps, test first

1. `test/demo-source.test.ts` with a fake clock: side by side, order, failure in the middle, block after success
   only, a new snapshot object at each change and the same one in between.
2. `Board` with the pages, until the unchanged `test/browser/demo.spec.ts` passes. Work through it from the
   dashboard to the dialog. If a test is wrong, fix it in a commit of its own and say why.
3. The table above: `test/browser/states.html` with a scripted source that shows one row at a time, served by a Vite
   dev server that Playwright starts. It is not part of the build. One test per row, on the text and on the name of
   the mark or button.
4. Delete `src/legacy/`. Update `docs/app.png` and `docs/board.png` only if they look different.

### Traps

- React needs a root element, and `style.css:40` lays out the children of `body`. Give the root
  `display: contents` rather than changing the layout.
- `useSyncExternalStore` compares by reference. A source that changes its snapshot in place draws nothing; one that
  builds a new object in `getSnapshot()` loops forever. Subscribe to `getProblem` as well.
- While a row is dragged, new data must not reorder the rows. Keep positions in a ref, set `transform` directly,
  and take over the new list on drop. Pointer capture is lost if the grip is mounted again.
- After a move the grip keeps the focus. After the focused element disappears (approve, clear, remove), focus goes
  to the heading of the list, not to `body`.
- `indeterminate` has no attribute: set it through a ref.
- `style={{…}}` works under the strict headers, because React sets it by script. A `<style>` element does not.
- The status text for screen readers (`#live`) changes only when something happened, not on every poll.

## Acceptance criteria

- `npm run check` passes, and `git diff <merge of 01> -- test/browser/demo.spec.ts` is empty or explained.
- `test ! -d src/legacy` succeeds, and `grep -rnE "fetch\(|demo/" src/ui` finds nothing.
- `grep -rnE "innerHTML|dangerouslySet" src` finds nothing.
- The tests for the table name all its rows: `npx playwright test states --list`.
- `git diff <merge of 01> --stat -- public/_headers` is empty.
- At 360, 900 and 1280 px, light and dark, screenshots of the three pages before and after are in the pull request.

## Not in this task

Reading GitHub, the server, a new look, sharing or saving the list, a router or state library.
