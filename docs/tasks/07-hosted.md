# 07 One public board for everybody

Depends on: C, the proof on real clusters. **Two pull requests.** Neither of them opens the board to strangers: that
takes [the security test](#the-security-test).

| | Delivers |
| --- | --- |
| P1 | the page finds your boards, and is ready for text and files from strangers |
| P2 | the way in for a new customer |

There is nothing to build for hosting: since 06 the board is a static page with one small function, the same for
everybody ([hosting](../hosting.md)). It stores nothing about anybody.

## Goal

Anybody opens one address, signs in with GitHub, and sees the boards of the repositories where the App is installed
and that they may read. What they may release follows their rights on GitHub.

Liczi Tech runs this page, and it shows what Liczi Tech can do. A wrong release would show that too.

## Read first

- `AGENTS.md`, `docs/decisions.md` 5 to 7 and 26 to 35, `docs/tasks/06-static-page.md`, `docs/hosting.md`,
  `SECURITY.md`
- `src/live/`, `src/github/`, `server/exchange.ts`, `test/fake-github.ts`
- `docs/requirements.md`, `docs/trial.md`: what a customer has to do, and what went wrong in the trial

## P1 Finding boards

Without `?board=`, after the sign-in, `src/live/boards.ts` asks:

1. `GET /user/installations?per_page=100`
2. for each installation that is not suspended, `GET /user/installations/{id}/repositories?per_page=100`, all pages
   up to 1,000 repositories
3. GraphQL `nodes(ids: …)`, 50 repositories per request, two requests at a time:
   `object(expression: "HEAD:.github/releaseship.json") { ... on Blob { text byteSize isTruncated } }`

100 repositories of one organization cost 4 requests. Keep the list in memory, with a "Look again" button. Above
1,000 repositories say so, and let people open a board by its address. A deleted or hidden repository is a `null`
node and an error, next to good ones.

| Situation | The page shows |
| --- | --- |
| exactly one board | that board |
| several | a list, grouped by account |
| no installation | what the App may do, "Install on GitHub" (`https://github.com/apps/<slug>/installations/new`), and who can: an owner, and usually also the admin of a repository |
| waiting for an owner | the same page. We cannot tell, so it says: "Already asked? GitHub has sent the owner an email. Look again when it is approved" |
| installed, no file | the repositories, each with "Set up" (P2) |
| the file has errors | the errors, and a link to the file |
| an account is missing | the hint about single sign-on from 06 |

A board opened by its address also needs the App: a public repository with a file but without an installation is
`no-board`. A board is only what somebody installed on purpose. If the board changes, the list of picked releases is
emptied.

### Text and links from strangers

- `title`, names, commit titles, reasons, run titles and status texts go through one function in the model that
  removes control characters and the invisible ones that turn the direction of text (U+202A to U+202E, U+2066 to
  U+2069).
- Before an approval the board says, in its own words and with GitHub's names: "Starts `release.yml` in
  `harbor-shop/infra` on `main`, as mona."
- A link is shown only if it starts with `https://`. If it leads anywhere but github.com, its host is part of its
  text.
- More limits in `validateFoundConfig`: 20 `paths` and 20 `migrations` per app, 200 characters per name, ids match
  `[A-Za-z0-9][A-Za-z0-9._-]*`.
- YAML is read with `maxAliasCount: 0`. An answer from GitHub is cut off at 8 MB while reading, and becomes a gap.
  This protects the person's browser; nobody else is affected.

## P2 The way in

The page "Set up" of a repository. Three steps, and **each one is useful without the next:**

| Step | You get | Needs | The board checks by itself |
| --- | --- | --- | --- |
| 1 See | versions, changes, what waits | the App and the file. Nothing in the cluster | the files exist, the image is in them, the tag names a commit |
| 2 Trust | healthy or failed | Argo CD reports commit statuses | a status `argocd/<environment>/<app>` on recent commits, and which app has none |
| 3 Release | approve, roll back, block | the workflow, and production that syncs by itself | the workflow exists and has the five inputs; the App and you may start it |

- Every line is "found", "missing" or "cannot be seen from here", with a link into `docs/requirements.md`. The sync
  settings of Argo CD are always the third: never guess them.
- **A draft of the file:** one `GET …/git/trees/HEAD?recursive=1`, find the Kustomize files with `images`, guess
  apps and environments from the folders, mark each guess, and put `"dryRun": true` in it. The person copies it,
  opens GitHub's "new file" page and commits it. **The board never writes to a repository.**
- Step 3 offers the finished workflow and Argo CD settings of task 08 to copy ([decision 32](../decisions.md)).

**Who is behind it:** the sign-in page says "ReleaseShip is made and run by Liczi Tech", with links to
https://liczi.tech, to the source code and to `docs/hosting.md`, which says what is stored. The board keeps the one
line from 06. "Run by" shows only when the App is `releaseship`: with an App of your own, you run it.

Also change `docs/comparison.md` and the roadmap in `README.md`.

## Attacks it must refuse

| Attack | Test |
| --- | --- |
| A board by its address | a public repository with a file but without the App; one the person cannot see; one that lost the App: the same `no-board` |
| A file that points elsewhere | as in 06, now from the list too |
| Hostile text | markup, `javascript:` links, direction characters and 1 MB titles in every field that people or commits can fill: shown as text, no link, the page keeps its width |
| Hostile YAML and size | nested aliases, a 10 MB file: a gap, the other apps stay |

## Leaving

| What happens | What the board does |
| --- | --- |
| Sign out | forgets everything, ends the token at GitHub |
| App uninstalled or paused | the board is gone with the next read, within 60 s |
| Person revokes the App | the next request gets 401: signed out |
| Person loses a repository | gaps, or `no-board`. The page clears what it showed, within 60 s |
| A release is running | it goes on in GitHub, in all of these cases |

One test each, with the fake changing its mind while somebody is signed in. What is in memory may be shown only
while GitHub still shows the repository: the query `Visible` in `85a0fbd` (`wip/server-sessions`, `server/read.ts`)
asks that with one request per read.

## Acceptance criteria

- `npm run check` passes with the network switched off, and `npm test` lists every line of both tables above by name.
- `git diff <merge of 05> --stat -- server functions public/_headers` is empty.
- A list of 100 repositories costs the fake at most 4 requests. Opening a board after that does not read the list
  again.
- P2: a person who never saw the project gets from the sign-in to step 1 with a repository of their own, without
  help. The owner watches and writes down where they stopped.

## The public App

It is the App of the trials, `releaseship`, owned by `liczi-tech` (decisions 30 and 31). Before the security test
the owner brings it into this state:

| Field | Value |
| --- | --- |
| `url`, description | `https://liczi.tech`, "A release board for GitHub Actions and Argo CD, by Liczi Tech" |
| visibility | public |
| callback | exactly one, `https://<address>/`, wildcard matching off. None for 127.0.0.1 since step E |
| setup URL, redirect on update | `https://<address>/`, on. Ignore the `installation_id` it brings: anybody can invent one |
| permissions | contents, statuses, checks: read; actions: write |
| webhook, device flow | off |
| tokens of users | expire |
| **client secret** | exactly one, made in step E and put straight into Cloudflare. **If it was ever anywhere else, make a new one and delete it** |
| private keys | exactly one, the one nobody has. Look again every month: a second one is an incident |

**The organization** `liczi-tech` has other people, repositories and Apps in it, so also:

- few owners, each with a passkey or a security key. Two are enough, and GitHub
  [advises against only one](https://docs.github.com/en/organizations/managing-peoples-access-to-your-organization-with-roles/maintaining-ownership-continuity-for-your-organization).
  It can
  [require secure methods](https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-two-factor-authentication-for-your-organization/requiring-two-factor-authentication-in-your-organization#requiring-secure-methods-of-two-factor-authentication-in-your-organization)
  from everybody, which rules out SMS but not authenticator apps. The rest is a rule we keep ourselves;
- nobody has the role of [App manager](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/adding-and-removing-github-app-managers-in-your-organization), neither for all Apps nor for this one;
- everybody [who can deploy](../hosting.md#who-can-deploy) is known by name. They can take the token of every person
  who opens the page.

## The security test

Decision 29. **Until it is passed, no stranger can reach the page:** Cloudflare Access stands in front of every
address of it. It is the owner's step F, after P2.

**Who may not do it:** whoever built the board. That means everybody who wrote or reviewed its code or these briefs,
and every agent, because the agents built it. The owner chooses somebody else and gives them this page.

**Where:** on the real address with the real App, in the state above. Two GitHub organizations made for the test,
with invented apps and at least three people with different rights. No customer's repository.

| Part | At least |
| --- | --- |
| Attacks | every line of the tables in [06](06-static-page.md#attacks-it-must-refuse) and [above](#attacks-it-must-refuse), and every check in [04](04-start-releases.md#checks), by hand against the running page. Our own tests use a fake GitHub, so they do not count here |
| The page | the headers as they really arrive; that Cloudflare adds no script; a way to run a script of one's own through a title, a file, a run or an address; what is in the browser's storage and on disk afterwards |
| The packages | that the published files are what the commit builds; what each package in the page does with `fetch`, storage and the address |
| The function | answers to wrong requests; that no refresh token comes out; what a flood of requests does to the sign-in of others; what Cloudflare shows and keeps of a sign-in and an error |
| Cloudflare | that no preview, old deployment or second address answers with the secret; who can deploy, and who can change the secret |
| The App | every line of the table above |
| Two people | the same app at the same moment, and different versions of it, with the real workflow |
| The brake | [used once for real](../hosting.md#the-brake), with the time it took. Afterwards the test organizations approve the permission again |
| Leaving | uninstall, revoke, lose a repository, each while signed in |

**What a failed test means.** It is failed when somebody saw data, a token or a secret that is not theirs, started
something they may not start, or started something twice (the one case that
[design.md](../design.md#two-people-at-the-same-moment) names does not count), and also when a part above was not
tested. Then:

1. The board stays closed. There is no date that opens it anyway.
2. Each finding gets a test that fails first, then the fix.
3. The person who found it tries again, and also what the fix touched. The builder's word is not enough.

Smaller findings are the owner's decision, each written down with its reason. Open findings go into a private
security advisory, never into an issue or a pull request, because this repository is meant to be public.

**The result counts for one commit and these settings.** After that, a new permission, a new package in the page,
anything new in the function, or a change to the sign-in, the headers or where the token is kept needs that part of
the test again, before it goes out.

## Before it opens

The owner's step G:

- the test is passed, on the App in its final state;
- the trial at the first customer has run for some weeks without a wrong "healthy";
- the template of task 08 is published;
- a lawyer has seen [what the operator takes on](../hosting.md#what-the-operator-takes-on);
- this repository is public, because the sign-in page links to it and `SECURITY.md` takes reports there.

Then the owner takes Cloudflare Access away.

## Not in this task

Payment, teams or roles of our own, notifications, webhooks, writing the file for the customer, GitHub Enterprise
Server, configuration in several files, limiting a token to one repository (`repository_id`), releases by tag.
