# Design

What is planned, what has been tried, and what is still open. Nothing here is implemented beyond the
demo.

## Parts

- **A static page** draws the board.
- **One function** beside it signs people in with GitHub, keeps their token out of the page, and
  allows a short list of reads and one write.
- **GitHub** keeps versions, releases and results.
- **Argo CD** deploys. It pulls from Git, so neither the page nor CI needs cluster access.

It runs first on your own computer. The hosted board will be a Cloudflare Worker with the static page beside it
([task 07](tasks/07-hosted.md)). The function stays small enough to move elsewhere.

## Versions and changelogs

Both come from GitHub, with no database:

- **Earlier versions** are the commits that changed the app's version file, and the image tag in each.
- **A changelog** is the comparison of two versions. In a monorepo it is cut down to the commits that
  touch the app's `paths`: the comparison itself does not say which commit changed which file, so the
  function also lists the commits per path and keeps those in both. It does that from each release's own commit:
  after a merge, Git can leave out of a path's history a commit that an older release has.
- **When a change reached test** comes from the same place: the commits that changed the version file of the
  test environment.
- **Failed releases** never show up in the version file as such. They need the results that Argo CD
  reports back ([task 03](tasks/03-read-github.md)).

We checked the first two by hand on a private repository that deploys from tags: they gave its
production versions and the commits waiting on test. An image tag must name a commit or a Git tag;
otherwise the page says the changes are unknown instead of showing none.

## Signing in

People sign in with a GitHub App, and the board works with **their** token
([user access token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user)):

- The token can do only what both the person and the App may do. Someone without write access to the
  infrastructure repository cannot ship, and the board needs no user list of its own.
- GitHub shows the person, not a bot, as the one who started the workflow.
- On a private repository without the App the token sees nothing. Public ones it can always read.
- The browser goes to GitHub and comes back with a code. The server exchanges it, with PKCE, `state` and the App's
  client secret. The board uses no private key.
- After 8 hours the person signs in again. Refresh tokens are left out: they live for 6 months, and each works once,
  so two requests at the same time could sign the person out.

| | With your own App | Hosted, later |
| --- | --- | --- |
| Token | in the memory of the server; a restart signs everybody out | sealed in the cookie, so there is no database |
| Cookie | a random key, `HttpOnly` | the sealed session, `HttpOnly` and `Secure` |
| Client secret | a file only you can read | the secret store of the host |
| App | yours, usually private | one, public, of Liczi Tech. An owner chooses the repositories |
| Configuration | a file you give to the server | `.github/releaseship.json` in the repository with the workflow |

A page alone cannot do this: GitHub's token endpoint needs the client secret and does not answer browsers from other
sites.

`--login gh` reads with the login of the GitHub CLI instead. It cannot start anything.

An access proxy such as Cloudflare Access can stand in front as a second lock. It does not replace this sign-in: it
says who the visitor is, but gives no token that can start a workflow.

## Approved together, deployed apart

Every app has its own versions and its own deployments. We first planned one release for several apps, in
steps, and dropped it: services of a monorepo ship when they are ready, not together.

The list on the board only collects choices, one version per app. Approving it starts one deployment per
app, side by side. An app that fails does not stop or undo the others.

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

The list lives in the page. It is not shared with other people, and the demo loses it on reload.
Every version is checked again on approval; one that is no longer allowed drops out.

If no answer comes back, the start may have gone through. Its apps are then held: the board does not send them again
until a later read shows the run or its deployment. A read that shows neither counts when it is at least two minutes
younger than the start, because GitHub may show a run late. A person can end the hold earlier, or roll back at once,
by confirming that both starts may run. The hold lives in the page, so a reload forgets it.

Deploying starts a workflow that writes one version into one file, the app's production Kustomization.
Argo CD syncs that app. The mode follows from the order of releases, as in
[Octopus Deploy](https://octopus.com/docs/deployments/patterns/rollbacks): newer is a deployment, older a
rollback, the same version a redeployment.

## What we took from Octopus Deploy

From its [documentation](https://octopus.com/docs) and screenshots, December 2026.

| In Octopus | Here |
| --- | --- |
| Dashboard of projects by environments | The same grid, with checkboxes and what waits for production; grouped by what needs doing |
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

## Rollback

- **What you can go back to:** versions that ran on production. A release that was skipped there never
  proved itself, so it is not offered. One that production has left stays on offer after a failed rollback to it; if
  no result shows that it ran well, the board says so.
- **It is the same write:** the older version goes into the file, so Git keeps saying what runs.
- **After a failure** the old version usually still runs while Git asks for the new one. Going back means
  correcting Git. The live board cannot know which version still runs, and says so.
- **Only a hanging sync blocks it.** With one plain Application per app on Argo CD 3.5.2, going back from a
  failed migration and from a pod that never gets ready works from GitHub alone. A migration that hangs does
  not: Argo CD runs one sync per app, so somebody has to terminate it there. (With an ApplicationSet and
  `RollingSync` the pod case got stuck too, in 3 of 3 runs.)
- **What stays:** database migrations are not undone, and configuration is reverted in Git. The board
  names the migrations in between.
- **Blocking a release** keeps a bad version from being shipped again, because after a rollback it is
  still the newest one on test.

## Open questions

- **Version numbers.** The board needs a Git tag per release for "2.8.1". Without one it shows the commit.
- **Sync status on the board.** Results arrive as commit statuses. Drift does not yet, because Git alone cannot
  tell that a cluster differs from it.
- **"Healthy on test" in the workflow** needs test to report commit statuses too. Until it does, the rule is missing
  when the board is down.

Decisions and their reasons: [decisions.md](decisions.md).
