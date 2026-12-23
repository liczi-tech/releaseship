# 03 Read GitHub: the local server and the live source

Depends on: 01. Runs at the same time as 02. Do not touch `src/ui/` or `src/demo/`.

## Goal

`npm start -- --config <file>` serves the board on 127.0.0.1 with real versions, releases and results from GitHub,
read only. Everything it could not find out is named as a gap.

## Read first

- `AGENTS.md`, `src/contract.ts` (`Snapshot`, `Place`, `Gap`, `Source`), `src/model.ts`
- `docs/requirements.md:92-112` (where results sit), `:22-27` (versions)
- `docs/design.md`, "Versions and changelogs"
- `docs/configuration.md`, `server/static.ts`, `public/_headers`, `SECURITY.md:14-27`

## Contract

### Files

| File | Does | `node:` imports |
| --- | --- | --- |
| `server/main.ts` | arguments, configuration, token, start | yes |
| `server/local.ts` | HTTP on 127.0.0.1, `Host`, static files, passes `Request` to the API | yes |
| `server/api.ts` | `createApi({ config, github, origin, dryRun, now }): (r: Request) => Promise<Response>` | no |
| `server/github.ts` | `createGitHub({ token, fetch }): GitHub` with `graphql(query, variables)` and `rest(method, path, body?)` | no |
| `server/read.ts` | GitHub's answers to a `Snapshot`: pure functions, plus the function that asks | no |
| `src/live/source.ts` | `createLiveSource(options?: { fetch?, now? }): Source` in the page | no |

The files with "no" will run in the hosted version. A test reads them and fails on `node:`, `process.` and `Buffer`.
Caches in memory only save requests: the board must be right without them.

New dependency: `yaml@2.9.1`. New script: `"start": "vite build && node server/main.ts"`.

### Command line

`npm start -- --config <file> [--port 8791]`. Every mistake ends with exit code 1 and one sentence: no `--config`,
file missing, not JSON, each line of `validateConfig`, port in use, `gh` missing or not signed in ("Run: gh auth
login"). The token comes from `gh auth token --hostname github.com`, run with `execFile`, once at the start.

### Routes

| Request | Answer |
| --- | --- |
| `GET /api/board` | 200 and a `Snapshot`. `?fresh=1` skips the cache, at most once in 5 s |
| `GET` or `HEAD` of a file in `dist/app` | the file, with the headers of `_headers` |
| anything else | 404, or 405 for another method |

Errors are `{ "error": Problem }`. The order of the checks: `Host`, route, method.

- `Host` must be exactly `127.0.0.1:<port>`, on every request, files too. Otherwise 403 `wrong-host`, with the right
  address in the text. `localhost` is refused as well.
- No CORS headers. API answers have `Cache-Control: no-store`, `Cross-Origin-Resource-Policy: same-origin` and the
  headers of `_headers`.
- If only a part cannot be read, the answer is 200 with gaps. 502 only when nothing could be read.

### GitHub client

- `https://api.github.com` only, not configurable. Header `X-GitHub-Api-Version: 2026-03-10`. A time limit of 20 s.
- GraphQL answers HTTP 200 with **partial data and `errors`**. Keep the data and turn each error into a gap by its
  `path`. Checked shapes: a missing file at a commit is `file: null` plus an error of type `NOT_FOUND`; a missing
  branch is `ref: null` **without** any error; a missing or invisible repository is `repository: null` plus
  `NOT_FOUND`.
- 401 is `github-login`; 403 and 404 `github-refused`; 403 or 429 with `retry-after` or `x-ratelimit-remaining: 0`
  is `github-limit` with the time it ends; anything else `github-down`.
- Error texts are written by us. Never put a request, its headers or GitHub's raw answer into one.

### Queries

One request per repository and branch, at most 10 files each, at most 4 requests at a time. Values that GraphQL
takes as variables are variables; paths and aliases are written with `JSON.stringify`.

```graphql
query Versions($owner: String!, $name: String!, $ref: String!) {
  rateLimit { cost remaining resetAt }
  repository(owner: $owner, name: $name) { ref(qualifiedName: $ref) { target { ... on Commit {
    oid
    f0: history(first: 30, path: "k8s/prod/checkout/kustomization.yaml") { nodes {
      ...V messageBody
      file(path: "k8s/prod/checkout/kustomization.yaml") { object { ... on Blob { text isTruncated } } } } }
  } } } }
}
fragment V on Commit { oid committedDate messageHeadline author { name user { login } } }
```

`messageBody` only for production files: `Released-by:` stands there. Take the last such line, throw the rest away.

```graphql
history(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor }
  nodes { oid status { contexts { context state description createdAt targetUrl } } } }
```

Results, for the whole branch without a path. Read pages until every app has passed its current version's commit, at
most 5. `status` is null for a commit without any. Blocked versions: `object(expression: "<branch>:<path>")`.

Changes, in the repository of the code: `object(oid:)` for the commit of each version, `history(first: 100, path:)`
from the newest one for each entry of `paths` and `migrations`, and REST
`GET /repos/{repo}/compare/{older}...{newer}?per_page=100` for the range. These answers never change for a pair of
commits, so keep them.

### From answers to a snapshot

1. **Version of a file:** parse the YAML with `{ schema: 'failsafe' }`, so that every value stays text. The default
   turns `newTag: 1.10` into `1.1` and a blocked `123456e7` into a number. Take `newTag` of the entry in `images`
   whose `name` is the configured image. `sha-` plus 40 hex becomes the 40 hex; anything else stays as it is and
   names no commit (`commit: null`, `changes: null`, `migration: null`).
2. **Changes of a version:** walk the commits of a file from old to new and keep those where the version differs
   from the one before. Commits that touch other lines are not releases.
3. **Result of a version** in an environment: the status `argocd/<environment>/<app>` on the commit that set the
   version or on a later one, but before the next commit that changes this app's version there. Newest `createdAt`
   wins. `SUCCESS` is healthy, `FAILURE` and `ERROR` failed, `PENDING` and `EXPECTED` syncing, none is unknown.
4. **Place:** healthy, syncing and unknown: `{ version, health }`. Failed: `{ version: null, wanted, health:
   'unknown' }`. Never claim that the old version still runs. A missing or unreadable file: no `Place`, and a gap.
5. **Releases:** the versions that were on the environment before production, plus those of production. Newest
   first by the date of their commit; if one of them names no commit, by the time each first appeared. `tested` is
   the last result there. An app without such an environment gets only production's versions and a gap `newest`.
6. **Changes of a release:** the commits in the range between it and the release before it that also touch `paths`
   (all of them without `paths`). A range that is not `ahead`, or longer than was read, gives `changes: null` and a
   gap. `title` and `by` come from its newest change, else from its own commit.
7. **Migration:** true if a commit in that range touches a folder in `migrations`. False only if the whole range was
   read. Otherwise, or without `migrations`, null.
8. **Deployments:** the changes of the production file. `from` is the version before, null at the edge of what was
   read. `by` is `Released-by`, else the author. The status comes from rule 3, the mode from `deployMode`.
9. **Blocked:** entries of the file, matched to releases by the first 7 to 40 characters, with or without `sha-`. An
   entry that matches nothing is ignored. `blocked` missing in the target, or the file not readable: a gap
   `blocks`, never "nothing is blocked".

In this task `can` is `{ targets: [], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true }`, so
the board shows every app as released by hand. `runs` is empty.

### Cache and polling

The server keeps a snapshot for 60 s, and requests at the same time share one read. The page asks every 60 s, not
while it is hidden, at once when it is visible again, and on `refresh()`. A failed read keeps the old snapshot and
sets `getProblem()`. If only `readAt` changed, the page still gets a new snapshot object, but not more often than
it asked.

## Steps, test first

1. `test/fixtures/`: answers in the real shape with Harbor Shop names. Cover: two apps in one file history, a commit
   that touches the file but not the version, a tag `0.4.0`, a tag `1.10`, a result on a later commit, a result after
   the next change (must be ignored), a failure, a pending one, none, a missing file, a missing branch, an invisible
   repository, a commit with no `status`, a code commit that does not exist, a range of more than 100.
2. `test/read.test.ts`: one test per rule above, then the whole snapshot of the fixture. Then run the model on it:
   no app with an unknown result on test may be `ready`.
3. `test/github.test.ts`: errors, limits, partial data.
4. `test/server.test.ts`: starts the real server on port 0 with a fake GitHub. Every refusal: a wrong `Host`, a
   missing one, `localhost`, `..` in a path, `POST /api/board`, an unknown route. The listener's address is
   127.0.0.1. Node's `fetch` does not let you set `Host`: use `node:http`.
5. **The token test:** start with the token `ghp_test_must_not_leak`, make every request and every error above, and
   search all bodies, headers, stdout and stderr for it.
6. `test/live-source.test.ts` with a fake clock and `fetch`: same reference in between, problem and recovery.
7. `src/live/source.ts` replaces the stub. `release()` still rejects with `not-built`.

`test/fake-github.ts` answers `fetch` calls from the fixtures. Tasks 04 and 05 build on it.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- `node server/main.ts` without arguments prints one sentence and exits with 1.
- `npm test` lists every refusal and the token test by name.
- With a server running: `curl -s -o /dev/null -w '%{http_code}' -H 'Host: example.com' http://127.0.0.1:8791/`
  prints 403, and `lsof -nP -iTCP:8791 -sTCP:LISTEN` shows 127.0.0.1 only.
- `grep -nE "node:|process\.|Buffer" server/api.ts server/github.ts server/read.ts src/live/source.ts` finds nothing.
- `curl -s http://127.0.0.1:8791/api/board | node scripts/summary.ts` prints one line per app with versions, results
  and gaps. Write that small script: the owner compares it with GitHub in step A.

## Not in this task

Starting anything, runs of the workflow, showing the new data in the page (02 and 05), signing in, other hosts than
github.com.
