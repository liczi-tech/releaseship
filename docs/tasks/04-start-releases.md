# 04 Start releases: checks, dispatch, runs

Depends on: 03. Can run while 02 is open. Do not touch `src/ui/` or `src/demo/`.

## Goal

The server starts the release workflow for an approved list, a rollback or a rollback with a block, and reports how
the run goes. It refuses early what the workflow would refuse, and it never starts anything twice.

## Read first

- `AGENTS.md`, `src/contract.ts` (`ReleaseRequest`, `Started`, `Run`, `RunItem`, `ProblemCode`)
- `docs/requirements.md:29-57` (the workflow and its inputs), `:126-132` (what GitHub cannot do)
- `docs/decisions.md`, 7, 15 and 20 to 23
- `server/api.ts`, `server/read.ts`, `src/live/source.ts`, `test/fake-github.ts`, `SECURITY.md:14-27`

## Contract

### Route

`POST /api/releases` with a `ReleaseRequest`. Answer: 202 and `Started`, or `{ "error": Problem }`. The server handles
one such request at a time, the next one waits.

The checks run in this order, and the first one that fails answers. Nothing is sent to GitHub before number 8.

| | Check | Status, code |
| --- | --- | --- |
| 1 | `Host` as in 03 | 403 `wrong-host` |
| 2 | `Origin` is exactly `http://127.0.0.1:<port>`. Missing or `null` is wrong | 403 `wrong-origin` |
| 3 | `Content-Type` is `application/json`, with or without a charset | 415 `not-json` |
| 4 | at most 16 kB, counted while reading, not taken from `Content-Length` | 413 `too-big` |
| 5 | the exact shape, no unknown fields, 1 to 50 items, `block` null or 1 to 200 characters on one line without control characters, `block` only with one item | 400 `bad-request` |
| 6 | app in the configuration, no app twice; `to` is 7 to 40 lower-case hex characters, with or without `sha-`; `from` is a possible image tag (`[A-Za-z0-9_][A-Za-z0-9._-]{0,127}`), because production may still run one that names no commit | 422 `unknown-app`, `twice`, `bad-version` |
| 7 | target is `pin`, and the same for all items | 422 `not-releasable`, `several-targets` |
| 8 | after a **fresh** read, past the cache: Git still asks for `from` | 409 `moved` |
| 9 | `to` names exactly one known version | 422 `unknown-version` |
| 10 | `releaseAction` gives an action. Its `why` becomes the code, `unknown` becomes `unknown-version` | 409 `blocked`, `not-tested`, `unhealthy`, `unconfirmed`, `never-ran`, `current` |
| 11 | `block` only with a rollback | 400 `bad-request` |
| 12 | no active run holds this app. Only for `deploy` and `redeploy`: a rollback may always start | 409 `busy` |

`Problem.app` names the app from check 6 on. If blocks could not be read, that is not a reason to refuse: the workflow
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
- 4xx: nothing started. 422 usually means that the workflow does not have such an input or branch; say so.
- A time limit, a lost connection or a 5xx: 504 `maybe-started`, "GitHub did not answer. The release may have
  started. Look in GitHub before you try again.", with the address of the workflow. **No second attempt**, not in the
  client, the server or the page.

### Runs

The server remembers the runs it started: id, items with `from`, `to` and mode, order, dry run. It also asks for the
active ones of each `pin` target, so that a release started by hand is visible:
`GET /repos/{repo}/actions/workflows/{file}/runs?event=workflow_dispatch&branch={branch}&per_page=10`. Those have
`startedBy: 'elsewhere'`, `to: null`, and items only from the names of their jobs.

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

**Why it refused:** `GET {check_run_url}/annotations` of the job `plan` (the job names that address). Take the messages of
level `failure`, without "Process completed with exit code …", at most 10. That works when the workflow writes each
refusal as `::error::…`. With none, or if the token may not read them, `refusal` is empty and the board links to the
job. Do not read the log.

### Polling

While a run is active the server keeps runs for 5 s and the rest for 15 s, and the page asks every 5 s. When a run ends,
the next answer reads Git again. `can` becomes `{ targets: ['pin'], unblock: false, orderAcrossTargets: false,
rollbackWhileRunning: true }`.

### Command line

`--dry-run` sends `"dry_run": "true"` with everything, sets `dryRun` in the snapshot and in each run, and prints "Trial:
nothing is deployed". Without it the server prints which workflow it will start, in which repository and branch.

## Steps, test first

1. `test/release.test.ts`: one test per row of the checks. Each also asserts that the fake GitHub saw **no** dispatch.
   Include `Origin: http://localhost:<port>`, `Origin: null`, `text/plain` with a JSON body, a version with a comma
   (`6a31a3d, checkout@1111111`), an app `__proto__`, a reason with a line break, a body over the limit without
   `Content-Length`.
2. The dispatch: the exact body for one app, two in an order, a rollback, a rollback with a block, a dry run.
3. No answer, 500, 403, 422, 204. After "no answer" the fake has seen exactly one dispatch.
4. Two equal requests at the same moment: one 202, one 409 `busy`, one dispatch.
5. `test/runs.test.ts`: both tables, from fixtures; a failure in the middle of an order; a refusal with two
   sentences; a refusal without annotations; a run started elsewhere; a run with a second attempt.
6. `test/fake-github.ts` learns the dispatch: it plays the workflow step by step, changes the version file, adds the
   statuses. Then one test through the server: approve three in an order, the second fails, the third is `not-started`.
7. `release()` in `src/live/source.ts`: it passes `Problem` on as `Refused`; no connection to the local server before
   the request was sent is `offline`, a connection lost after that is `maybe-started`.
8. Repeat the token test of 03 with the new route.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- `npm test` lists every check of the table by its code.
- With a server running on the fake: `curl -s -X POST -H 'Content-Type: application/json' -d '{}'
  http://127.0.0.1:<port>/api/releases` answers 403 `wrong-origin`.
- `grep -rn "dispatches" server` finds one place that sends it, and no loop or retry around it.
- `grep -nE "node:|process\.|Buffer"` finds nothing in the new files under `server/` that the API uses.
- No real workflow was started: the pull request says so.

## Not in this task

The page (05), unblocking, tags, ending a run, running failed jobs again, a real call to a workflow.
