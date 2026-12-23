# 04 Start releases: checks, dispatch, runs

Depends on: 06. Do not touch `src/ui/` or `src/demo/`.

## Goal

The server starts the release workflow for an approved list, a rollback or a rollback with a block, and reports how
the run goes. It refuses early what the workflow would refuse, and it never starts anything twice.

## Read first

- `AGENTS.md`, `src/contract.ts` (`ReleaseRequest`, `Started`, `Run`, `RunItem`, `ProblemCode`)
- `docs/requirements.md:29-57` (the workflow and its inputs), `:126-132` (what GitHub cannot do)
- `docs/decisions.md`, 7, 15, 20 to 25; `docs/tasks/06-sign-in.md`, "Routes" and "What belongs to one session"
- `server/api.ts`, `server/read.ts`, `server/github.ts`, `server/login.ts`, `src/live/source.ts`,
  `test/fake-github.ts`, `src/ui/Board.tsx` (how it recognizes a run), `SECURITY.md`

## Contract

### Route

`POST /api/releases` with a `ReleaseRequest`. Answer: 202 and `Started`, or `{ "error": Problem }`.

`server/desk.ts`, without `node:`, makes sure that two starts do not overlap. It is an argument `desk` of
`createApi`, so that 07 can replace it:

```ts
interface StartedRun { id: string | null; url: string | null; at: string; items: Omit<RunItem, 'state' | 'phase' | 'url'>[]; inOrder: boolean; dryRun: boolean }
interface Desk {
  /** The right to start something in this repository. null: somebody else has it, and waiting took too long. */
  enter(repo: string): Promise<{ until: number; leave(): Promise<void> } | null>;
  remember(repo: string, run: StartedRun): Promise<void>;   // no person and no token in it
  recent(repo: string): Promise<StartedRun[]>;
}
```

`enter` comes before check 9 and `leave` after the dispatch, **for all sessions together**. It waits at most 10 s,
then the answer is 409 `busy`. The memory desk lends for 2 minutes. Look at `until` right before the dispatch: with
less than 30 s left the answer is `busy`, not a start.

The checks run in this order, and the first one that fails answers. Nothing is sent to GitHub before number 9.
Checks 1 to 5 are the function from 06, with its check of `Sec-Fetch-Site`. Do not write them a second time.

| | Check | Status, code |
| --- | --- | --- |
| 1 | `Host` as in 03 | 403 `wrong-host` |
| 2 | `Origin` is exactly the address of the server. Missing or `null` is wrong | 403 `wrong-origin` |
| 3 | `Content-Type` is `application/json`, with or without a charset | 415 `not-json` |
| 4 | a session, and not one through `gh` | 401 `signed-out`; 403 `not-allowed`, "Reading only. Start without --login gh to release" |
| 5 | at most 16 kB, counted while reading, not taken from `Content-Length` | 413 `too-big` |
| 6 | the exact shape, no unknown fields, 1 to 50 items, `block` null or 1 to 200 characters on one line without control characters, `block` only with one item | 400 `bad-request` |
| 7 | app in the configuration, no app twice; `to` is 7 to 40 lower-case hex characters, with or without `sha-`; `from` is a possible image tag (`[A-Za-z0-9_][A-Za-z0-9._-]{0,127}`), because production may still run one that names no commit | 422 `unknown-app`, `twice`, `bad-version` |
| 8 | target is `pin`, and the same for all items | 422 `not-releasable`, `several-targets` |
| 9 | after a **fresh** read with the token of this person: the App may start workflows there, and Git still asks for `from` | 403 `not-allowed`, 409 `moved` |
| 10 | `to` names exactly one known version | 422 `unknown-version` |
| 11 | `releaseAction` gives an action. Its `why` becomes the code, `unknown` becomes `unknown-version` | 409 `blocked`, `not-tested`, `unhealthy`, `unconfirmed`, `never-ran`, `current` |
| 12 | `block` only with a rollback | 400 `bad-request` |
| 13 | no active run holds this app. Only for `deploy` and `redeploy`: a rollback may always start | 409 `busy` |

`?fresh=1` can give an answer that is 5 s old, or join a read that already started. So check 9 calls `readBoard`
itself.

`Problem.app` names the app from check 7 on. If blocks could not be read, that is not a reason to refuse: the workflow
checks them, and the board already says that it cannot see them.

### Dispatch

```http
POST /repos/{target.repo}/actions/workflows/{target.workflow}/dispatches
X-GitHub-Api-Version: 2026-03-10

{ "ref": "<target.branch or main>",
  "inputs": { "app": "<first app of the list>", "several": "checkout@<40 hex>, catalog@<40 hex>",
              "in_order": "true", "block": "", "dry_run": "false" } }
```

- Always the full version from the fresh read, never the text of the request. All inputs are strings.
- `app` is a required choice in the workflow, so a listed one must be sent. It is ignored when `several` is set.
- `in_order` is `"true"` only with more than one item.
- The answer is **200 with `workflow_run_id`, `run_url`, `html_url`**
  ([documentation](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)). In API
  version `2022-11-28` that needs `"return_run_details": true` in the body, and without it the answer is an empty 204.
  In `2026-03-10` the parameter is gone and the answer is always 200
  ([breaking changes](https://docs.github.com/en/rest/about-the-rest-api/breaking-changes?apiVersion=2026-03-10)).
  This is from the documentation; the owner's step B is the first real call. Accept a 204 too: `runId` is null, and
  `url` is the page of the workflow.
- The path goes through `rest` as segments, see 06.
- **`rest()` does not tell enough today:** a 422 and every other 4xx become `github-down`, the same as a 5xx or no
  answer at all. Here that is the difference between "nothing started" and "may have started", so the client has to
  say which.
- 4xx: nothing started. 422 usually means that the workflow does not have such an input or branch; say so. 401: the
  session is handled as in 06. 403: either the person has no write access, or the App lacks *Actions: write* or is not
  installed there; say both.
- A time limit, a lost connection or a 5xx: 504 `maybe-started`, "GitHub did not answer. The release may have
  started. Look in GitHub before you try again.", with the address of the workflow. **No second attempt**, not in the
  client, the server or the page. The page holds these apps until a read shows the run or the person confirms. That
  confirmation has to get through, so the server adds no hold of its own; check 13 finds the run once GitHub lists it.

### Runs

The desk remembers the runs that were started: id, items with `from`, `to` and mode, order, dry run. It does so for
all sessions, because check 13 must see a release that somebody else just started. **A run is in a person's snapshot
only after GitHub answered that person's own request for it.** The server also asks for the active ones of each
`pin` target, so that a release started by hand is visible:
`GET /repos/{repo}/actions/workflows/{file}/runs?event=workflow_dispatch&branch={branch}&per_page=10`. Those have
`startedBy: 'elsewhere'`, `to: null`, and items only from the names of their jobs.

What the page from task 02 relies on:

- A run is its own if the id came back from `release()`. Without an id it is the first new run with that app.
- **Every item needs its `mode`.** Without `rollback`, a refused rollback would go into the list of deployments.
- A dry run that is `done` with items `not-started` shows "Trial: the workflow accepted the list, and nothing was
  deployed".
- `getSnapshot()` and `getProblem()` return the same object until something changed, and are called without `this`.

For each run that is active, or just ended: `GET …/actions/runs/{id}` and `GET …/actions/runs/{id}/jobs?per_page=100`.
The job `plan` checks the list. Every other job whose name is an app of the run is that app; ignore the rest.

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

While a run is active the server keeps runs for 5 s and the rest for 15 s, and the page asks every 5 s. When a run
ends, the next answer reads Git again. The rest is expensive only the first time (task 03: 1,166 requests for 30
apps with 30 versions, then 8), so never throw the memory of a session away because of a run. `can` becomes
`{ targets: ['pin'], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true }`. `targets` stays empty
with `--login gh`, and when the App has only *Actions: read* for the owner of the target.

### Command line

`--dry-run` sends `"dry_run": "true"` with everything, sets `dryRun` in the snapshot and in each run, and prints
"Trial: nothing is deployed". Without it the server prints which workflow it will start, in which repository and
branch.

## Steps, test first

1. `test/release.test.ts`: one test per row of the checks. Each also asserts that the fake GitHub saw **no** dispatch.
   Include `Origin: http://localhost:<port>`, `Origin: null`, `text/plain` with a JSON body, a version with a comma
   (`6a31a3d, checkout@1111111`), an app `__proto__`, a reason with a line break, a body over the limit without
   `Content-Length`, no session, an ended session, a session through `gh`, an App that may only read.
2. The dispatch: the exact body for one app, two in an order, a rollback, a rollback with a block, a dry run.
3. No answer, 500, 403, 422, 204. After "no answer" the fake has seen exactly one dispatch.
4. Two equal requests at the same moment: one 202, one 409 `busy`, one dispatch. The same with two people.
5. `test/runs.test.ts`: both tables, from fixtures; a failure in the middle of an order; a refusal with two
   sentences; a refusal without annotations; a run started elsewhere; a run with a second attempt; a person
   who cannot read the repository of a run does not see that run.
6. `test/fake-github.ts` learns the dispatch. It already runs the GraphQL of the server on repositories in memory;
   `commit()` and `status()` change them, `instead` replaces an answer, `seen` lists the requests. Now it plays the
   workflow step by step, changes the version file, adds the statuses. Then one test through the server: approve
   three in an order, the second fails, the third is `not-started`.
7. `release()` in `src/live/source.ts`: it passes `Problem` on as `Refused`; no connection to the local server before
   the request was sent is `offline`, a connection lost after that is `maybe-started`.
8. Repeat the leak test of 06 with the new route.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- `npm test` lists every check of the table by its code.
- With a server running on the fake, signed in through the fake:
  `curl -s -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:<port>/api/releases` answers 403
  `wrong-origin`.
- `grep -rn "dispatches" server` finds one place that sends it, and no loop or retry around it.
- `grep -nE "node:|process\.|Buffer"` finds nothing in the new files under `server/` that the API uses.
- No real workflow was started: the pull request says so.

## Not in this task

The page (05), unblocking, tags, ending a run, running failed jobs again, a real call to a workflow.
