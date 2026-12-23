# 07 One hosted board for everybody

Depends on: C, the proof on real clusters. **Three pull requests, in this order.** The first is useful without the
others, also with an App of your own. None of them opens the board to strangers: that takes
[the security test](#the-security-test).

| | Delivers |
| --- | --- |
| H1 | the board finds its configuration in your repositories, several boards in one place, and a cheaper first read |
| H2 | the same server as a Cloudflare Worker, without a database |
| H3 | the way in for a new customer, and what the operator needs |

## Goal

Anybody opens one address, signs in with GitHub, and sees the boards of the repositories where the App is installed
and that they may read. What they may release follows their rights on GitHub. An organization that wants no third
party near its production runs the same code with its own App.

Liczi Tech runs the hosted board, and it shows what Liczi Tech can do. A wrong release would show that too.

## Read first

- `AGENTS.md`, `docs/decisions.md` 5 to 7 and 24 to 32, `docs/tasks/06-sign-in.md`, `SECURITY.md`
- `server/login.ts`, `server/store.ts`, `server/boards.ts`, `server/desk.ts`, `server/api.ts`, `test/login.test.ts`
- `docs/requirements.md`, `docs/trial.md`: what a customer has to do, and what went wrong in the trial

## The ways to run it

| | App | Entry | Configuration | Sessions |
| --- | --- | --- | --- | --- |
| Your computer | your own | `server/main.ts` | `--config <file>`, or found | memory |
| Your server | your own | `server/main.ts --origin https://…` | found, or `--config` | memory |
| Hosted | one, public, of `liczi-tech` | `server/worker.ts` | found | sealed cookie |

`--origin` only accepts `https`, never together with `--login gh`. The server still listens on 127.0.0.1, behind
your own proxy; `--listen <address>` changes that for a container, and only with `--origin`.

With `--origin` more people can reach the sign-in, and with a public App anybody can pass it. So a board from
`--config` then opens only for somebody who can see, through the App, every repository in `targets`, and without
targets every one in `versions`. For all others it is 404 `no-board`: the names in the file are not for them.

## H1 Finding boards

### The file

`.github/releaseship.json` on the default branch, in the format of `docs/configuration.md`. It lives in **the
repository whose workflow it starts**, usually the one Argo CD deploys from. One file, one board. Its id is
`owner/name`.

`foundBoards({ fetch, now })` implements `Boards`, and gets a second function, `list(session)`:

1. `GET /user/installations?per_page=100`
2. for each installation that is not suspended, `GET /user/installations/{id}/repositories?per_page=100`, all pages up
   to 1,000 repositories
3. GraphQL `nodes(ids: …)`, 50 repositories per request, two requests at a time:
   `object(expression: "HEAD:.github/releaseship.json") { ... on Blob { text byteSize isTruncated } }`

Keep the list for 5 minutes per session, with a "Look again" button. Above 1,000 repositories say so, and let people
open a board by its address. A deleted or hidden repository is a `null` node and an error, next to good ones.

`open(session, id)` needs the repository in that list, then reads the file again with every read of the board. Being
public is not enough: a board is only what somebody installed on purpose.

### Rules for a configuration from a repository

These come on top of `validateConfig`, in `src/model.ts`, as `validateFoundConfig(config, repository)`. A file that
breaks one is shown with its errors and is not opened. A configuration given with `--config` was written by whoever
runs the server, so they do not apply to it.

| Rule | Because |
| --- | --- |
| every `target.repo` is the repository of the file | else a file in one repository could make people start a workflow in another, with their rights |
| every other repository has the same owner | else a board could mix in somebody else's |
| at most 64 kB, 50 apps, 5 environments, 20 `paths` and 20 `migrations` per app, 200 characters per name | the server's work is limited |
| all ids match `[A-Za-z0-9][A-Za-z0-9._-]*` | `__proto__` and friends |

### A cheaper first read

Task 03 needs 1,166 requests for the first read of 30 apps with 30 versions, 870 of them comparisons. A Worker
forgets its memory at any time, and four such reads in an hour use up the person's 5,000 requests. So this comes
**before H2**:

- At first compare only the releases that are newer than what production runs. Read the older ones when somebody
  opens the page of the app: `GET /api/history?board=…&app=…`, with the same checks as `/api/board`.
- "Not read yet" is not "cannot be told". Give it a value of its own in `src/contract.ts`. A rollback cannot be
  confirmed before the migrations in between were read, or the board says that it could not read them.
- **Goal: at most 300 requests** for that board on an empty memory. The number is an estimate. If it cannot be
  reached, write down what can, and ask the owner before you start H2.

### Text and links from strangers

- `title`, names, commit titles, reasons and status texts go through one function in the model that removes control
  characters and the invisible ones that turn the direction of text (U+202A to U+202E, U+2066 to U+2069).
- The header shows `owner/name` from GitHub beside the `title`. The title is only what the file claims.
- Before an approval the board says, in its own words and with GitHub's names: "Starts `release.yml` in
  `harbor-shop/infra` on `main`, as mona."
- A link is shown only if it starts with `https://`. If it leads anywhere but github.com, its host is part of its
  text.
- YAML is read with `maxAliasCount: 0`. An answer from GitHub is cut off at 8 MB while reading, and becomes a gap.

### Routes and page

| Request | Answer |
| --- | --- |
| `GET /api/boards` | the accounts with the App, the boards (`id`, `title`, errors of the file), and the repositories without a file |
| `GET /api/board?board=owner/name` | as in 06. 404 `no-board` for all of: not there, not installed, no access |
| `POST /api/releases?board=owner/name` | as in 04. The board is opened after check 6, which reads the file from GitHub |

| Situation | The page shows |
| --- | --- |
| exactly one board | that board |
| several | a list, grouped by account |
| no installation | what the App may do, "Install on GitHub", and who can: an owner, and usually also the admin of a repository |
| waiting for an owner | the same page. We cannot tell, so it says: "Already asked? GitHub has sent the owner an email. Look again when it is approved" |
| installed, no file | the repositories, each with "Set up" (H3) |
| the file has errors | the errors, and a link to the file |
| an account is missing | the hint about single sign-on from 06 |

The address is `/?board=owner/name#/…`. If the board changes, the list of picked releases is emptied.

## H2 The Worker

`server/worker.ts` puts these parts together. The static page comes from the same build.

### Sessions without a database

`createSealedStore({ keys, purpose, now })` implements `Store`: AES-256-GCM through `crypto.subtle`, a new random
12-byte value each time, `purpose` (`login` or `session`) and the origin as additional data, so that one cannot pass
as the other. `keys` holds the current and the previous key, so that a change signs nobody out.

- **It cannot forget.** Signing out ends the token at GitHub, and with it every copy of the cookie. If GitHub does not
  confirm that, a stolen copy works until its 8 hours are over. Say so in `SECURITY.md`.
- Another copy of the Worker may still answer from its memory for up to 60 s after somebody signed out.
- A used login attempt is refused by GitHub, not by us. So the test for the replayed code expects two token requests
  here, and still one session.
- If the cookie would be longer than 4,000 characters, end the token and answer `failed`. With today's tokens it is
  about 700; GitHub has announced changes to the format.

### Caches

Memory of the running Worker only, and only as an accelerator. The key is as in 06: `Session.id`, board, question.
**No Cache API, no KV, no map by repository or commit.** Cloudflare may start a second copy at any time, and then
the board reads again, at the cost of the person's own allowance. GraphQL and the other requests are counted apart,
5,000 an hour each. So the server sends `nextReadAt` with the snapshot: 60 s, but 5 minutes once GitHub reports less
than 1,000 left of either. The page obeys it.

### The desk

Two people must not start the same app at the same moment, and a Worker has no common memory. `Desk` from 04 gets a
second implementation: one Durable Object per target repository.

- It lends the right to start for 2 minutes. Give up with `busy` after 10 s of waiting. Right before the dispatch
  check that at least 30 s are left.
- It remembers started runs for 24 h: run id, app ids, versions, order, dry run. **No token, no person, no commit
  text.**
- A run is shown only after GitHub gave it to this person, as in 04.

This is the only thing the hosted board stores.

### Limits

Cloudflare's rate limiting: 10 sign-ins a minute per address, 120 requests a minute per `viewer.id`. It is
approximate, which is enough here. Everything that costs GitHub requests is paid from the person's own allowance.

### Settings that matter

| Setting | Because |
| --- | --- |
| `invocation_logs: false`, `redact_query_string: true` | Cloudflare otherwise logs addresses and headers: the login code and the cookies |
| our own log line: time, route, status, duration, problem code | nothing about persons, repositories or addresses |
| no `workers.dev` address, no preview addresses | they would run with the real secrets under another name |
| compatibility date 2026-12-22 or later | before that, `redirect: 'error'` throws |
| no `nodejs_compat` | proves that nothing needs `node:` |
| paid plan | the free one allows 50 requests to GitHub and 10 ms of computing per request |
| a second Worker for trying things out, with `releaseship-dev` and its own keys | the real secrets stay in one place |

### Closed until the test is passed

Cloudflare Access stands in front of **every** path of both Workers, the callback and the static page too, and lets
in only people the owner named. For the public one the owner takes it away on the day it opens. Nothing in our code
knows about it.

## H3 The way in, and the operator

### The way in

The page "Set up" of a repository. Three steps, and **each one is useful without the next:**

| Step | You get | Needs | The board checks by itself |
| --- | --- | --- | --- |
| 1 See | versions, changes, what waits | the App and the file. Nothing in the cluster | the files exist, the image is in them, the tag names a commit |
| 2 Trust | healthy or failed | Argo CD reports commit statuses | a status `argocd/<environment>/<app>` on recent commits, and which app has none |
| 3 Release | approve, roll back, block | the workflow, and production that syncs by itself | the workflow exists and has the five inputs; the App and you may start it |

- Every line is "found", "missing" or "cannot be seen from here", with a link into `docs/requirements.md`. The sync
  settings of Argo CD are always the third: never guess them.
- **A draft of the file:** one `GET …/git/trees/HEAD?recursive=1`, find the Kustomize files with `images`, guess
  apps and environments from the folders, mark each guess. The person copies it, opens GitHub's "new file" page and
  commits it. **The board never writes to a repository.**
- `GET /api/setup?repo=owner/name`. It only reads, and only in the list from H1.
- There is no `--dry-run` here (decision 23). Step 3 links to the workflow in GitHub, where a person starts the
  trial run by hand with `dry_run`.
- Step 3 offers the finished workflow and Argo CD settings of task 08 to copy ([decision 32](../decisions.md)).

### Who is behind it

The sign-in page says "ReleaseShip is made and run by Liczi Tech", with links to https://liczi.tech, to the source
code and to the page that says what is stored. The board keeps the one line from 06. "Run by" belongs only to the
hosted board: with an App of your own, you run it.

### The public App

Register a new one in `liczi-tech`, as in `docs/github-app.md`, with these differences. `releaseship-dev` never
becomes this App: its secret lies on a developer's computer (decision 31).

| Field | Value |
| --- | --- |
| owner | `liczi-tech` (decision 30) |
| `name`, `url`, description | ReleaseShip, `https://liczi.tech`, "A release board for GitHub Actions and Argo CD, by Liczi Tech" |
| `public` | `true` |
| `callback_urls` | only `https://<domain>/api/login/callback` |
| `setup_url`, `setup_on_update` | `https://<domain>/`, `true`. Ignore the `installation_id` it brings: anybody can invent one |
| `default_permissions` | `contents`, `statuses`, `checks`: `read`; `actions`: `write` |
| webhook | none |

The private key is thrown away in the same step, as in the guide. Nobody can then act as the App without a person.
The client secret goes from GitHub's answer straight into the secrets of the Worker, never into a file.

**The organization** `liczi-tech` has other people, repositories and Apps in it, so before the test:

- few owners, each with a passkey or a security key. Two are enough, and GitHub
  [advises against only one](https://docs.github.com/en/organizations/managing-peoples-access-to-your-organization-with-roles/maintaining-ownership-continuity-for-your-organization). It can
  [require secure methods](https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-two-factor-authentication-for-your-organization/requiring-two-factor-authentication-in-your-organization#requiring-secure-methods-of-two-factor-authentication-in-your-organization)
  from everybody, which rules out SMS but not authenticator apps. The rest is a rule we keep ourselves;
- nobody has the role of [App manager](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/adding-and-removing-github-app-managers-in-your-organization),
  neither for all Apps nor for this one;
- the App's page shows exactly one private key, the one nobody has. Look again every month: a second one is an
  incident.

### `docs/operating.md`, two pages at most

- **What the operator takes on**, as facts and without legal conclusions: which personal data passes through (GitHub
  id, login and name; names in commits; IP addresses, which Cloudflare sees); that private code changes and
  repository names of customers pass through too; what the logs do not tell afterwards; how a customer is told about
  an incident although we have no email addresses; the deadlines in
  [GDPR, article 33](https://gdprinfo.eu/en-article-33), and the
  [Cyber Resilience Act](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting), 72 and 24 hours.
- What is stored, where, how long; who can deploy; how to change the client secret and the sealing key.
- **The brake:** take *Actions: write* out of the App's settings. GitHub applies it at once, for everybody.
  Afterwards every customer has to approve it again. Then replace the client secret, **delete the old one**, and
  change the sealing key. Until then somebody who was on the server can renew the refresh tokens he caught, although
  we never keep any. After that, tokens that got out still read until their 8 hours end.
- Suspending one customer's installation needs the private key, so we cannot. The customer can.
- Deployment only from `main`, through a protected environment with a second person.

Also change `docs/comparison.md`, which calls ReleaseShip self-hosted, and the roadmap in `README.md`.

## Attacks it must refuse

All tests of 06 run again with the sealed store and an `https` origin. New ones:

| Attack | Test |
| --- | --- |
| **Another customer's data** | the test "another person's data" from 06, now with two customers, `foundBoards`, and every request on a new copy of the server as well as on the same one |
| A file that starts somebody else's workflow | `target.repo` in another repository, of the same and of another owner: errors, no board, no dispatch |
| A file that reads elsewhere | another owner in `versions` or `repo`: errors, nothing read there |
| A board by its address | a public repository with a file but without the App; one the person cannot see; one that lost the App: the same 404 |
| Hostile text | markup, `javascript:` links, direction characters and 1 MB titles in every field that people or commits can fill: shown as text, no link, the page keeps its width |
| Hostile YAML and size | nested aliases, a 10 MB file: a gap, the other apps stay |
| A cookie of the wrong kind | an attempt used as a session, a session of another origin, one changed byte, an old key: 401 |
| Two starts at once | two copies of the server, the same app: one dispatch |
| Secrets in the log | everything the Worker logs in the leak test, plus the settings above, read from the configuration file |

## Leaving

| What happens | What the board does |
| --- | --- |
| Sign out | ends the token at GitHub, deletes the cookie |
| App uninstalled or paused | the board is gone with the next read, within 60 s. The desk forgets within 24 h |
| Person revokes the App | the next request gets 401: signed out |
| Person loses a repository | gaps, or `no-board`. The page clears what it showed, within 60 s |
| A release is running | it goes on in GitHub, in all of these cases |

One test each, with the fake changing its mind in the middle of a session.

## Acceptance criteria

- `npm run check` passes with the network switched off. The Worker runs in it locally, without an account.
- `npm test` lists every line of both tables above by name.
- `git diff <merge of 05> --stat -- server/login.ts` shows no change, or the pull request explains each one.
- `grep -rnE "caches\.|KVNamespace|console\." server/worker.ts server/api.ts server/login.ts server/store.ts server/boards.ts server/desk.ts server/read.ts server/github.ts`
  finds only the one place that writes the log line.
- The first read of 30 apps with 30 versions stays within the goal above, on the fake, and `npm test` checks the
  number.
- A list of 100 repositories costs the fake at most 4 requests. Opening a board after that does not read the list
  again.
- H3: a person who never saw the project gets from the sign-in to step 1 with a repository of their own, without help.
  The owner watches and writes down where they stopped.

## The security test

Decision 29. **Until it is passed, no stranger can reach the hosted board.** It is the owner's step F, after H3.

**Who may not do it:** whoever built the board. That means everybody who wrote or reviewed its code or these briefs,
and every agent, because the agents built it. The owner chooses somebody else and gives them this page.

**Where:** on the real Worker with the real App, behind Cloudflare Access. Two GitHub organizations made for the
test, with invented apps and at least three people with different rights. No customer's repository.

**What it has to cover:**

| Part | At least |
| --- | --- |
| Attacks | every line of the tables in [06](06-sign-in.md#attacks-it-must-refuse) and [above](#attacks-it-must-refuse), and every check in [04](04-start-releases.md#route), by hand against the running board. Our own tests use a fake GitHub, so they do not count here |
| H2 | the sealed cookie and a change of its key; two people at the same moment, on several copies of the Worker; the desk with two starts at once; what Cloudflare's logs really hold after a sign-in and an error; that there is no second address; who can deploy, and who can read the secrets |
| The App | the owner's list above; permissions exactly as in the table; one callback address and no wildcard; device flow off; tokens expire; no webhook; one private key |
| The brake | used once for real, with the time it took. Afterwards the test organizations approve the permission again |
| Leaving | uninstall, revoke, lose a repository, each in the middle of a session |

**What a failed test means.** It is failed when somebody saw data, a token or a secret that is not theirs, started
something they may not start, or started something twice, and also when a part above was not tested. Then:

1. The board stays closed. There is no date that opens it anyway.
2. Each finding gets a test that fails first, then the fix.
3. The person who found it tries again, and also what the fix touched. The builder's word is not enough.

Smaller findings are the owner's decision, each written down with its reason. Open findings go into a private
security advisory, never into an issue or a pull request, because this repository is meant to be public.

**The result counts for one commit and these settings of the App.** After that, a new permission, a new thing that
is stored, or a change to the sign-in, the sealed cookie, the caches or the desk needs that part of the test again,
before it goes out.

## Before it opens

The owner's step G: the test is passed; a lawyer has seen what the operator takes on; the trial on real clusters has
run for some weeks without a wrong "healthy"; the template of task 08 is published; this
repository is public, because the sign-in page links to it and `SECURITY.md` takes reports there. Then the owner takes Cloudflare
Access away.

## Not in this task

Payment, teams or roles of our own, notifications, webhooks, writing the file for the customer, GitHub Enterprise
Server, configuration in several files, limiting a token to one repository (`repository_id`), releases by tag.
