# 04 Start releases: checks, dispatch, runs

Depends on: 06.

## Goal

The page starts the release workflow for an approved list, a rollback or a rollback with a block, and shows how the
run goes. It refuses early what the workflow would refuse, and it never starts anything twice.

## Read first

- `AGENTS.md`, `src/contract.ts` (`ReleaseRequest`, `Started`, `Run`, `RunItem`, `ProblemCode`)
- `docs/requirements.md`, "The workflow" and "What GitHub cannot do"; `docs/design.md`, "Two people at the same
  moment"
- `docs/decisions.md`, 7, 15, 20 to 23 and 34; `docs/tasks/06-static-page.md`
- `src/github/client.ts`, `src/github/read.ts`, `src/live/source.ts`, `src/live/board-file.ts`,
  `test/fake-github.ts`, `src/ui/Board.tsx` (how it recognizes a run and holds a lost start), `SECURITY.md`

## Contract

`release()` in `src/live/source.ts` resolves with `Started` or rejects with `Refused`. The checks are a pure
function in `src/model.ts`, the dispatch is in `src/github/start.ts`, the runs are in `src/github/runs.ts`.

**These checks protect against mistakes, not against the person.** They run in the person's browser, who may start
the same workflow in GitHub. What must hold is checked by the workflow (decision 7).

### Checks

The first one that fails answers. Nothing goes to GitHub before number 5.

| | Check | Code |
| --- | --- | --- |
| 1 | signed in, and the sign-in has not ended | `signed-out` |
| 2 | 1 to 50 items; `block` is null or 1 to 200 characters on one line without control characters, and only with one item | `bad-request` |
| 3 | app in the configuration, no app twice; `to` is 7 to 40 lower-case hex characters, with or without `sha-`; `from` is a possible image tag (`[A-Za-z0-9_][A-Za-z0-9._-]{0,127}`), because production may still run one that names no commit | `unknown-app`, `twice`, `bad-version` |
| 4 | target is `pin`, and the same for all items | `not-releasable`, `several-targets` |
| 5 | after a **fresh** read: the App may start workflows there | `not-allowed` |
| 6 | the text of the board's file is exactly the one the person saw, and Git still asks for `from` | `moved` |
| 7 | `to` names exactly one known version | `unknown-version` |
| 8 | `releaseAction` gives an action. Its `why` becomes the code, `unknown` becomes `unknown-version` | `blocked`, `not-tested`, `unhealthy`, `unconfirmed`, `never-ran`, `current` |
| 9 | `block` only with a rollback | `bad-request` |
| 10 | no active run holds this app. Only for `deploy` and `redeploy`: a rollback may always start | `busy` |

**The fresh read** is a new read that starts after the click, never one that was already running: the file of the
board, the versions, the results, the blocked versions, and the last runs of the workflow. That is about 10
requests, because the answers that never change are in memory. If the file, the versions or the results cannot be
read, nothing starts. The dispatch follows at once.

**Why the whole file:** if somebody took `dryRun` out a moment ago, the person still sees "Trial" and would start a
real release. The same goes for `gate` and the version files. The page then shows the new file, and the person
approves again.

`Problem.app` names the app from check 3 on. If blocks could not be read, that is not a reason to refuse: the
workflow checks them, and the board already says that it cannot see them.

**A run whose apps are not known yet** holds every app of its target for check 10: "Somebody started a release a
moment ago. Wait until its list is known." If the runs cannot be read, report a gap `runs` (otherwise "no run" would
count as proof), and refuse all but a rollback with `busy`.

### Dispatch

```http
POST /repos/{target.repo}/actions/workflows/{target.workflow}/dispatches
X-GitHub-Api-Version: 2026-03-10

{ "ref": "<target.branch or main>",
  "inputs": { "app": "<first app of the list>", "several": "checkout@<40 hex>, catalog@<40 hex>",
              "in_order": "true", "seen": "checkout@<40 hex>, catalog@<40 hex>", "block": "", "dry_run": "false" } }
```

- Always the full version from the fresh read, never the text of the request. All inputs are strings.
- `app` is a required choice in the workflow, so a listed one must be sent. It is ignored when `several` is set.
- `in_order` is `"true"` only with more than one item.
- `seen` is `from` of every item, in the order of the list: what the person saw, never what the fresh read found. If
  the two differ, check 6 has refused already.
- The answer is **200 with `workflow_run_id`, `run_url`, `html_url`**
  ([documentation](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)). In API
  version `2022-11-28` that needs `"return_run_details": true` in the body, and without it the answer is an empty
  204. In `2026-03-10` the parameter is gone and the answer is always 200
  ([breaking changes](https://docs.github.com/en/rest/about-the-rest-api/breaking-changes?apiVersion=2026-03-10)).
  This is from the documentation; the owner's step B is the first real call. Accept a 204 too: `runId` is null, and
  `url` is the page of the workflow.
- **`rest()` does not tell enough today:** a 422 and every other 4xx become `github-down`, the same as a 5xx or no
  answer at all. Here that is the difference between "nothing started" and "may have started", so the client has to
  say which.
- 4xx: nothing started. 422 usually means that the workflow does not have such an input or branch; say so. 401 is
  handled as in 06. 403: either the person has no write access, or the App lacks *Actions: write* or is not
  installed there; say both.
- `navigator.onLine` is false before the request: `offline`, nothing was sent.
- 20 s without an answer, a lost connection or a 5xx: `maybe-started`, "GitHub did not answer. The release may have
  started. Look in GitHub before you try again.", with the address of the workflow. In a browser a request that
  never left and an answer that got lost look the same, so both count as this. **No second attempt.** The page then
  holds these apps ([design](../design.md#in-an-order)).

### Runs

`GET /repos/{repo}/actions/workflows/{file}/runs?event=workflow_dispatch&branch={branch}&per_page=30` for each `pin`
target finds them, also those that somebody else started or that this page started before a reload.

- **What this tab started** it remembers in memory: id, items with `from`, `to` and mode, order, trial. These have
  `startedBy: 'board'`.
- **All others** have `startedBy: 'elsewhere'`, `from: null` and `mode: null`. Their apps and versions come from the
  run's `display_title`, if the workflow puts the list there ([requirements](../requirements.md#2-the-workflow)):
  every `app@version` in it whose app is in the configuration. Otherwise the apps come from the names of the jobs,
  with `to: null`.

What the page from task 02 relies on:

- A run is its own if the id came back from `release()`. Without an id it is the first new run with that app.
- **Every item this tab started needs its `mode`.** Without `rollback`, a refused rollback would go into the list of
  deployments.
- A dry run that is `done` with items `not-started` shows "Trial: the workflow accepted the list, and nothing was
  deployed".
- `getSnapshot()` and `getProblem()` return the same object until something changed, and are called without `this`.

For each run that is active, or just ended: `GET …/actions/runs/{id}` and
`GET …/actions/runs/{id}/jobs?per_page=100`. The job `plan` checks the list. Every other job whose name is an app of
the run is that app; ignore the rest.

| GitHub says | Item |
| --- | --- |
| no job yet, or `queued`, `waiting`, `pending` | `waiting` |
| `in_progress` | `running` |
| `success` | `done` |
| `failure`, `timed_out` | `failed` if the commit status of this version is a failure, else `unknown` |
| `skipped`, or `cancelled` before a step ran | `not-started` |
| `cancelled` later, or anything new | `unknown` |

| Run | Status |
| --- | --- |
| not completed | `running` |
| `plan` failed | `refused`, all items `not-started` |
| every item `done`, or a dry run whose `plan` succeeded (items `not-started`) | `done` |
| an item `failed` | `failed` |
| otherwise | `unknown` |

An app job that says `success` while the commit status says failure is `unknown`: two sources disagree.

**Why it refused:** `GET /repos/{repo}/check-runs/{id}/annotations` for the job `plan`. The job names its
`check_run_url`: use only the number at its end, never the address. Take the messages of level `failure`, without
"Process completed with exit code …", at most 10. That works when the workflow writes each refusal as `::error::…`.
With none, or if the token may not read them, `refusal` is empty and the board links to the job. Do not read the
log.

### Polling

While a run is active the page asks for it every 10 s, and for the rest every 60 s. When a run ends, it reads Git
again. That is about 1,000 REST requests in an hour of releasing without a pause. `can` becomes
`{ targets: ['pin'], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true }`. `targets` stays empty
when the App has only *Actions: read* for the owner of the target.

### A trial

`"dryRun": true` at the top of `.github/releaseship.json` sends `"dry_run": "true"` with everything, sets `dryRun`
in the snapshot and in each run, and every page says "Trial: nothing is deployed" (decision 23). Add it to the
schema, `validateConfig` and `docs/configuration.md`. Anything but `true`, `false` or missing is an error, and so is
an unknown field at the top: a typing mistake must not turn a trial into a release.

## Steps, test first

1. `test/release.test.ts`: one test per row of the checks. Each also asserts that the fake GitHub saw **no**
   dispatch. Include a version with a comma (`6a31a3d, checkout@1111111`), an app `__proto__`, a reason with a line
   break, an ended sign-in, an App that may only read, a read that was already running when the person clicked, a
   file whose workflow, `dryRun` or `gate` changed since, `"dryrun": true`.
2. The dispatch: the exact body for one app, two in an order, a rollback, a rollback with a block, a dry run.
3. No answer, 500, 403, 422, 204, offline. After "no answer" the fake has seen exactly one dispatch.
4. **Two people:** two pages on one fake GitHub approve the same app, (a) one after the other: the second gets
   `busy` or `moved`; (b) at the same moment, so that both pass their checks: the fake workflow refuses the second,
   and its page says why.
5. `test/runs.test.ts`: both tables, from fixtures; a failure in the middle of an order; a refusal with two
   sentences; a refusal without annotations; a run started elsewhere, with and without the list in its name; a run
   without jobs; a run with a second attempt; a title with markup or an unknown app.
6. `test/fake-github.ts` learns the dispatch. It already runs our GraphQL on repositories in memory; `commit()` and
   `status()` change them, `instead` replaces an answer, `seen` lists the requests. Now it plays the workflow step
   by step, with the rules of `docs/requirements.md`, changes the version file and adds the statuses. Then one test:
   approve three in an order, the second fails, the third is `not-started`.
7. Repeat "the token goes elsewhere" from 06 with a release.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- `npm test` lists every check of the table by its code.
- `grep -rn "dispatches" src` finds one place that sends it, and no loop or retry around it.
- `git diff <merge of 06> --stat -- server functions public/_headers` is empty: the function learns nothing about
  releases.
- No real workflow was started: the pull request says so.

## Not in this task

Unblocking, tags, ending a run, running failed jobs again, keeping a held start across a reload, a real call to a
workflow. `src/ui/` changes only for the sentences named here; the rest is 05.
