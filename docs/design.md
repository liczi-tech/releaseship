# Design

How it works, what has been tried, and what is still open. The page signs people in, reads GitHub and starts releases.
Its code has read a real board. Signing in and starting ran only against a GitHub that the tests play; the
[first trial](trial.md) changes that.

## Parts

- **A static page** draws the board. In the browser it reads GitHub and starts the workflow, with the token of the
  person.
- **One very small function** beside it does what needs the App's client secret: exchange a code for a token, and
  end the token. It stores nothing and never sees a repository.
- **GitHub** keeps versions, releases and results, and the file that describes the board: on the default branch, or on
  the branch that the address names ([configuration](configuration.md)). The page asks for that branch itself and never
  for an expression, because Git reads `x-1-g9f31c2e` in one as a commit, also of a stranger's fork.
- **Argo CD** deploys. It pulls from Git, so neither the page nor CI needs cluster access.

Page and function are one project on Cloudflare Pages ([hosting](hosting.md)). Everybody runs the same build: Liczi
Tech for the public, and whoever wants to with an App of their own.

## Versions and changelogs

Both come from GitHub, with no database:

- **Earlier versions** are the commits that changed the app's version file, and the image tag in each.
- **A changelog** is every commit that the newer version has and the older one has not. The page reads the history of
  the code once, at most the last 1,000 commits of the default branch, and tells it from there
  ([how that is proven](#a-changelog-without-a-comparison)). What it cannot prove, GitHub compares.
  In a monorepo the changelog is cut down to the commits that touch the app's `paths`: the history does not say which
  commit changed which file, so the page also lists the commits per path and keeps those in both. It asks for that list
  from the newest release, and again below each merge commit: after a merge, Git can leave out of a path's history a
  commit that an older release has. It also asks again where the first 100 commits of the list end.
- **When a change reached test** comes from the same place: the commits that changed the version file of the
  test environment.
- **Failed releases** never show up in the version file as such. They need the results that Argo CD
  reports back ([task 03](tasks/03-read-github.md)).

We checked the first two by hand on a private repository that deploys from tags: they gave its
production versions and the commits waiting on test. An image tag must name a commit or a Git tag;
otherwise the page says the changes are unknown instead of showing none.

### A changelog without a comparison

A wrong list is worse than a slow page, so a list counts only when nothing can be missing and nothing can be too much
(`src/github/history.ts`):

- **Nothing is missing.** The page walks from the newer version to its parents, and stops at what the older version
  also has. If it meets a commit that was not read, it gives up and GitHub compares the two. The same happens when one
  of the two versions is not in what was read, for example because it is on another branch.
- **Nothing is too much.** Without a merge commit every commit is built on the older version, so the older one cannot
  have it. With one, a merged commit can be in the older version through a commit that was not read: when two have the
  same time, or a clock was wrong. So GitHub is asked how many commits the first and the last version of a row of
  releases have. If the lists together are exactly as long as the difference, all of them are right. If not, GitHub
  compares.

## Signing in

People sign in with a GitHub App, and the board works with **their** token ([user access token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user)):

- The token can do only what both the person and the App may do. Someone without write access to the infrastructure
  repository cannot ship, and the board needs no user list of its own.
- GitHub shows the person, not a bot, as the one who started the workflow.
- On a private repository without the App the token sees nothing. Public ones it can always read.

```mermaid
sequenceDiagram
    autonumber
    participant P as Page
    participant F as Function
    participant G as GitHub
    P->>P: make state and verifier, keep them in this tab
    P->>G: go there with state and the hash of the verifier
    G->>P: back to the page, with a code and the state
    P->>P: clean the address, compare the state
    P->>F: code and verifier
    F->>G: code, verifier and client secret
    G->>F: token and refresh token
    F->>P: only the token, and how long it lives
    P->>G: read, and start workflows
```

- **The page makes the verifier,** and it never leaves the page except to our function. A code that is stolen from
  this sign-in is worth nothing without it. A link that somebody else made is
  [another matter](../SECURITY.md#the-function).
- **The code is in the address for a moment.** The page removes it before it does anything else. It works once, for
  10 minutes at most.
- **The function is needed** because GitHub asks for the client secret also with PKCE, and its address for tokens
  does not answer a page from another site. For reading and starting, GitHub
  [allows every site](https://docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests).
- After 8 hours the person signs in again. The refresh token, which lives for 6 months, is dropped in the function.
- **One tab, one sign-in.** The token is in `sessionStorage`. A reload keeps it, a new tab asks again.
- **Back can sign you out.** A browser can keep a whole page in its memory and bring it back, together with the storage
  it had then, and so with the token of somebody who signed out since (seen in Chromium 161). So a page that comes back
  signs out, says so, and loads again. The list of boards and a board are one page to the browser, so Back between them
  signs nobody out. In a browser without the
  [Navigation API](https://developer.mozilla.org/en-US/docs/Web/API/Navigation_API) they are two, and there it can.

What this costs, compared with a server that keeps the token, is in
[SECURITY.md](../SECURITY.md#the-token-is-in-the-page). The IETF describes the pattern as a
[token-mediating backend](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-browser-based-apps#section-6.2),
and says as we do that it protects less than a server in between. The exact steps are in
[task 06](tasks/06-static-page.md#the-sign-in).

## The list of boards

Without a board in the address the page asks GitHub where the App is installed, which repositories there the person has
access to, and for the file of a board on their default branches. For 100 repositories of one account that is one request
for the accounts and 3 more. It stops at 1,000 repositories. What could not be read is "not known", never "no board file".

The page keeps this list in the browser (decision 35), together with the last 10 boards that were opened, because the
search does not find a board on another branch. The next time it is there at once, with its age, while the page asks again.
If that fails, also in a part, the old list stays and says so. **It is only a list of links.** Opening a board reads its file
and the rights again.

One rule keeps it from coming back after a sign-out: only a sign-in begins an entry, and a page writes only into the entry
of its own person. Without one, for example because another tab signed out, it keeps nothing until the next sign-in. When the
sign-in ends after 8 hours, the names leave the screen.

Leaving a board forgets its list and a start without an answer, as a reload does, so the link "All boards" asks first.

## Requests, reloads and several tabs

GitHub counts [REST requests](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) and
[GraphQL points](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api)
apart, 5,000 an hour each, **per person** and together with `gh` and every other App they use. For 30 apps of 30
versions in one repository, measured on a fake GitHub (`test/requests.test.ts`):

| | Before [09](tasks/09-fewer-requests.md) | Now |
| --- | --- | --- |
| First read, and every reload | 870 REST and 206 GraphQL | 16 GraphQL, or 17 with merge commits between all releases |
| All releases of all 30 apps opened, one app after another | the same | 46 GraphQL together, or 236 with those merge commits |
| So in one hour | 5 reloads | 100 or more |
| Looking at it, per visible tab | 8 a minute, about 500 an hour | the same, and 1 REST a minute for the runs of each workflow |
| While a release runs, per tab | 2 to 3 REST every 10 seconds, about 1,000 an hour | 2 REST and 1 GraphQL every 10 seconds, about 770 and 500 an hour; every 30 seconds with few left |

**On the real GitHub,** with a board of 13 apps and 278 versions (December 2026): the first read took 54 requests and 19
seconds, and 220 and 40 before 09. GitHub accepted every query. This was before the board was read in parts, and has not been
measured again. A fake board of that size (13 apps, 279 releases) needs:

| | Requests | KB |
| --- | --- | --- |
| Before [13](tasks/13-first-things-first.md), until anything showed | 75 | 1,337 |
| Until the first table | 3 | 56 |
| Until a release or a rollback can be picked | 18 | 532 |
| And one app with all its releases | 31 | 1,042 |
| Everything opened | 74 | 1,473 |
| The next read | 5, as before | |

- **Several tabs** each read for themselves, and a hidden one reads nothing. Five visible ones are fine while nobody
  releases. During a release each of them also uses about 770 REST requests an hour, so six would come close to
  the limit.
- **What is kept in the browser:** the sign-in until the tab is closed, the choice of light or dark,
  [the list of boards](#the-list-of-boards), and nothing else. What was read of a board is in memory only. An answer that
  never changes is asked for once per tab.
- **More requests than that** are needed for a release that the history cannot prove: one comparison each, as before.
  That is one older than the last 1,000 commits of the code, a version that is not on its default branch, or a merge
  whose branch was not read completely. If the history cannot be read at all, a read costs as much as before 09.
- Below 1,000 left of either counter the board says so and reads every 5 minutes. After a read that failed it tries again
  after a minute. A person who asks for a read gets it, and a start is still possible: it needs about 10, and its read is
  never shortened. A release that runs is asked for every 30 seconds instead of every 10, because somebody waits for it.
  The page knows each counter from the last answer that used it, and every read uses both.

### In parts

The first read of a tab shows the board step by step, and everything in it is read at one commit of the branch:

1. **What runs now**, once, when all of it is there: the newest 3 edits of each version file, the newest 100 commits
   with their results, the blocked versions and the runs.
2. **All facts that the rules need**: the other edits, older results that the gate still needs, and the commit behind
   every version. Then what the releases bring that wait for production, and what a rollback to the version before
   takes back.
3. **What older releases brought**, 10 at a time, when the page of an app or the dialog of a rollback is open. It stays for
   this tab.

- **Loading, not read and none are three things.** `unread` says `loading` or `failed` beside a value that is empty or
  unknown. The rules allow no release on it, and the page shows no count until everything is sorted.
- **A start does not depend on what was opened.** It reads the facts again, and refuses when something was
  missing on the screen of the person who clicked. A rollback may go when what it takes back *could not* be read, because
  in an incident nothing may stand in its way, and the dialog says so.
- **A part that fails** leaves the others. The board names the apps and offers to read again.
- **Nothing jumps.** An app keeps its place until the next read. Sorted by name it has only one; in a group it stays there also when a later part
  shows that it belongs elsewhere, and until then the title says "Look at each app".
- **Later reads show no parts.** They replace the board when they have everything that was there before.

### While there is nothing to show

The logo moves, one part after the other, and one sentence says what the page waits for: before the code of the page runs,
while a sign-in is finished, until the first part of a board is there, in the list of boards when none is kept, and in
the place of an app's releases. Nowhere else: what is on the screen stays there while the page reads again.

- It comes after 200 ms, so a fast answer does not flash, and no answer waits for it. After 10 seconds the sentence says that
  GitHub is slow.
- It always ends: with the answer, or with the problem and a way to try again. No answer from GitHub in 20 seconds is
  a problem too. The first paint is plain HTML and CSS (`index.html`), so there it stops by itself after 10 seconds and says
  to load the page again.
- With "less motion" the logo stands still. A screen reader hears each sentence once.

## Approved together, deployed apart

Every app has its own versions and its own deployments. We first planned one release for several apps, in
steps, and dropped it: services of a monorepo ship when they are ready, not together.

The list on the board only collects choices, one version per app. Approving it starts one deployment per
app, side by side. An app that fails does not stop or undo the others.

### Which environment

A target says where its workflow releases to ([configuration](configuration.md#more-than-one-environment)). When that is more than one
environment, a person chooses one in the head of its column ([decisions 39 and 47](decisions.md)). Only the demo has that until
[task 20](tasks/20-live-environments.md): the live page refuses the field, and releases to the last environment as before.

- **Every head says "Deploy here",** and the chosen one is filled and has a check mark. It is a group of radio buttons, so the arrow keys choose. The cards on
  the page of an app are the same choice. Deployments has no columns, so there it is a bar.
- **Nothing moves with the choice.** The columns are fixed, and every closed row has the same height, whatever waits. What is cut in the last column is whole when
  the row is open. `test/browser/still.spec.ts` measures that.
- **The choice is in the address** (`#/?to=stage`), so every link keeps it and Back undoes it. Without it, or with one that cannot be released
  to, it is the last environment.
- **Each environment has a list and an order of its own.** One start is for one environment, and what its run did not start goes back to the
  list of that environment, whichever is on the screen.
- **Every rule takes the environment.** The gate is the environment of the app before it. "Ran there" and "changed since you looked" count only
  deployments to it. A block belongs to the version and counts for all.
- **The first environment of an app belongs to the pipeline,** so nobody releases there. An app that has only the last one is released there.
- **An app in a run is busy on the environment of that run.** When nobody can tell which it is, the app is busy on all of them, no column
  shows the run, and only a rollback can start.
- **What a click changes is bound to one environment in the code** (`at` in `src/ui/context.ts`): a button beside a run, and an open dialog,
  keep theirs while another one is chosen.

### In an order

Sometimes a topic or a backend has to be there before the app that uses it. Dragging an app in the list
switches it to "In this order": an app starts when the one before it is healthy. After a failure the rest
does not start and goes back to the list; what already went out stays. The order belongs to one approval and
is not saved as a rule.

The demo keeps the order in the page. The real board must not, because closing the tab would stop the rest:
the approval starts **one** workflow run with the ordered list. We built that workflow and tried it on GitHub.
Each app is a job that writes the version and waits for the result Argo CD reports; the next job starts after
it. So an order needs those results, production that syncs by itself, and one workflow for all apps in it.
What that takes is in [requirements.md](requirements.md).

The list lives in the page. It is not shared with other people, and the demo loses it on reload. When the file of the
board stops being a trial, the page empties the list and says so: what was chosen while nothing could happen must not go
out with the same click.
Every version is checked again on approval; one that is no longer allowed drops out. So does one that somebody released
and took back since the page last read: whoever still wants it has to choose it again. A rollback is never refused for that.

If no answer comes back, the start may have gone through. Its apps are then held: the board does not send them again
until a later read shows the run or its deployment. A read that shows neither counts when it is at least two minutes
younger than the start, because GitHub may show a run late. A person can end the hold earlier, or roll back at once,
by confirming that both starts may run. The hold lives in the page, so a reload forgets it.

GitHub can also take a start, name its run, and then not show that run. For a minute the page says that it runs. After
that it says that nobody knows, keeps asking, and holds the apps in the same way, until this run shows up, Git has the
deployment, or a person allows another try.

Deploying starts a workflow that writes one version into one file, the app's production Kustomization.
Argo CD syncs that app. The mode follows from the order of releases, as in
[Octopus Deploy](https://octopus.com/docs/deployments/patterns/rollbacks): newer is a deployment, older a
rollback, the same version a redeployment.

### Two people at the same moment

There is no server that both have in common. What they share is Git, and only the workflow writes there. So the page
makes a clash unlikely, and the workflow refuses it.

**Right before a start the page reads again:** the file of the board, the versions and results, the blocked
versions, and the last runs of the workflow. It refuses if the file or production changed since the person looked, if
the app is in a run, or if a run just started whose list is not known yet. "Looked" means what was on the screen at the
click, also when newer data has arrived since, for example behind an open dialog. Between that read and the start is usually about a
second, and more when GitHub is slow to answer: the page waits up to 20.

**The workflow** remembers which commit was the newest at the start (`GITHUB_SHA`) and refuses when production's
file is another one by the time it writes, at every attempt to push
([requirements](requirements.md#2-the-workflow)).

| Two starts | What happens |
| --- | --- |
| both before the first one wrote | one writes. For the other, production changed since its start: refused, whatever version it had |
| the same version, the second after the first one wrote | the version is already there. The run reports the result and writes nothing |
| another version, the second after the first one wrote | production no longer runs what the second person saw (`seen`): refused |
| a rollback while a release runs | allowed on purpose (decision 22) |

A `concurrency` group does not help (decision 34). The third line needs the input `seen`: the
board sends which version of each app the person saw on production, and the workflow refuses the list if production
runs another one at the start. Without it both would go out, and the later one would stay. That is still so for two
people who start the workflow by hand in GitHub and leave `seen` empty.

## What we took from Octopus Deploy

From its [documentation](https://octopus.com/docs) and screenshots, December 2026.

| In Octopus | Here |
| --- | --- |
| Dashboard of projects by environments | The same grid, with checkboxes and what waits for production; by name, or grouped by what needs doing |
| Pipeline Explorer: "Automatic" and "Manual" on the lines between environments | The same words on the line of one app |
| A card per environment with a badge when a newer release exists | Build, Test and Production cards; the line says how many releases wait |
| A row per release, the deploy button in the cell | The same, but the button adds the release to the list |
| Rollback is deploying an older release again | The same, plus the migrations that stay |
| Preventing a release from progressing, with a reason | Blocking a release |
| Argo CD live status: health and sync as two separate things | "Healthy, out of sync" on the card, and an app that differs from Git needs a look |
| Comparing the applied manifest with the live one | Not here: Argo CD already shows it, a link is enough |
| Channels, tenants, feature flags, runbooks | Left out: too much for a small team |

Sync status matters most where production is synced by hand: a merged version is then not yet a running one.

We also tried a dark map with light running from each waiting app to a gate, and dropped it: it looked good
and read badly. The matrix answers "what runs where" faster.

### Runs that ended

GitHub does not say in the list of runs how each app went. That takes one more request per run, so the page asks only for
runs that are active, that it saw active, or that ended in the last 10 minutes. How an older one ended stays unknown, and
the page does not mention it. In the morning the dashboard and **Deployments** say what became of a release of last
evening, because that comes from Git and Argo CD. Only a list that the workflow refused leaves no trace there: look in
GitHub. When this tab sent the start itself and lost the answer, the page shows the old run too and says "Not known how it
went", because that is not a failure.

## How far a release is

A bar of five parts stands wherever the app is shown while its run goes on: Requested, Pipeline checks, Written to Git, Argo CD
deploys, Healthy. Beside it are the present part in words, the time since the click, and one link, "Open in GitHub"
([decision 37](decisions.md)). What fills each part is in the [brief](tasks/14-progress.md#the-five-parts).

In the matrix and on the page of the app the bar stands alone, with the mark and the version that is on its way. The words are in the list on the right, which on
a narrow page opens with "Show". The card of an app takes its mark, version and bar from the same code as the cell of
the matrix, so until the job of the app begins both show what runs now. Beside the bar there are words too where it would hide that something is wrong or not known, such as "Failing"
([which](tasks/17-quiet-matrix.md#rules)).

- **A part is full when something proved it,** never because time passed or because the run ended. "Healthy" needs a
  result that Argo CD reported for this version since this try of the run began.
- **What nobody can tell is not known.** When Argo CD never reports, the bar stops at "Argo CD deploys" and says so.
- **It never goes back.** Answers can come late or in another order, so what is known of one try only grows. A second try begins
  again and says "Try 2".
- **Between Git and Argo CD** there can be minutes without news. The page says that this is normal.
- **Before Git has the version** the page only says that the workflow is working on it, because it cannot see whether the job tests or builds. Such a
  job of 15 minutes costs 478 requests, and two open tabs use 1,680 REST and 1,200 GraphQL requests an hour, of 5,000 each.
- **Requests:** every 10 seconds the run, its jobs, and one GraphQL request for the version files and the newest 50 commits with
  their results, however many apps there are. A job that failed is asked for its reason in place of that request. In addition the
  whole board is read every minute, and when an app or the run ended. A release of 6 minutes costs **127 requests: 77 REST and
  50 GraphQL** (`test/progress.test.ts`, on the fake GitHub).

What it cannot tell:

- **The order in the run of somebody else, or after a reload.** GitHub does not say it, so a later app "Waits for its turn"
  and not "Waits for Catalog".
- **A version that only a side branch had.** When a merge decides against it, "Written to Git" can be full although the branch
  never asked for it. "Healthy" still needs a result.
- **How long it took,** when the page was loaded after a later sync of the same version. Then it says "Healthy" without a time.

## Rollback

- **What you can go back to:** versions that ran on production. A release that was skipped there never
  proved itself, so it is not offered. One that production has left stays on offer after a failed rollback to it; if
  no result shows that it ran well, the board says so. The version before is offered without the older releases; the choice
  of versions says when it is still loading more. A blocked version is not offered: after a rollback the previous
  version is the broken one, and the workflow refuses it anyway.
- **It is the same write:** the older version goes into the file, so Git keeps saying what runs.
- **After a failure** the old version usually still runs while Git asks for the new one. Going back means
  correcting Git. The live board cannot know which version still runs, and says so.
- **Only a hanging sync blocks it.** With one plain Application per app on Argo CD 3.5.2, going back from a
  failed migration and from a pod that never gets ready works from GitHub alone. A migration that hangs does
  not: Argo CD runs one sync per app, so somebody has to terminate it there. (With an ApplicationSet and
  `RollingSync` the pod case got stuck too, in 3 of 3 runs.)
- **What stays:** database migrations are not undone, and configuration is reverted in Git. The board
  names the migrations in between.
- **Blocking a release**, only when somebody ticks it, keeps a bad version from being shipped again, because after a rollback it is
  still the newest one on test.

## Open questions

- **Drift.** Git alone cannot tell that a cluster differs from it, so the live board never says "in sync" or "out of sync".
- **A version that is a release number** and not a commit. The board shows it, but cannot release it
  (task 10 in the [plan](plan.md)).
- **What only the real GitHub can show:** the sign-in, the answer to a start, and a job that releases ([trial](trial.md)). Also which
  jobs it lists right after somebody starts a run again.

Answered since:

- **Version numbers.** The live board shows the first 7 characters of the commit. With `release` in the file it reads the Git tags of each app and shows the number beside the commit (22).
- **"Healthy on test" in the workflow** needs test to report commit statuses too, like production
  ([requirements](requirements.md#4-results-in-github)). For an app whose test reports nothing, `"gate": "none"` switches
  the check of the board off (decision 16).

Decisions and their reasons: [decisions.md](decisions.md).
