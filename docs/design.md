# Design

What is planned, what has been tried, and what is still open. Nothing here is implemented beyond the
demo.

## Parts

- **A static page** draws the board.
- **One function** beside it signs people in with GitHub, keeps their token out of the page, and
  allows a short list of reads and one write.
- **GitHub** keeps versions, releases and results.
- **Argo CD** deploys. It pulls from Git, so neither the page nor CI needs cluster access.

The first host will be Cloudflare Pages. The function should stay small enough to move elsewhere.

## Versions and changelogs

Both come from GitHub, with no database:

- **Earlier versions** are the commits that changed the app's version file, and the image tag in each.
- **A changelog** is the comparison of two versions. In a monorepo it is cut down to the commits that
  touch the app's `paths`: the comparison itself does not say which commit changed which file, so the
  function also lists the commits per path and keeps those in both.
- **When a change reached test** comes from the same place: the commits that changed the version file of the
  test environment.
- **Failed releases** never show up in the version file as such. They need the results that Argo CD
  reports back (see the open questions).

We checked the first two by hand on a private repository that deploys from tags: they gave its
production versions and the commits waiting on test. An image tag must name a commit or a Git tag;
otherwise the page says the changes are unknown instead of showing none.

## Signing in

People sign in with a GitHub App, and the board works with **their** token
([user access token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user)):

- The token can do only what both the person and the App may do. Someone without write access to the
  infrastructure repository cannot ship, and the board needs no user list of its own.
- GitHub shows the person, not a bot, as the one who started the workflow.
- The function needs the App's client secret, for the sign-in only. No App private key is deployed.
- The token lives in an encrypted, `HttpOnly` cookie, so there is still no database. It expires after
  8 hours; then the person signs in again. Refresh tokens are left out at first: each works once, so
  two requests at the same time could sign the person out.

A page alone cannot do this: GitHub's token endpoint needs the client secret and does not answer
browsers from other sites.

An access proxy such as Cloudflare Access can stand in front as a second lock. It does not replace
this sign-in: it says who the visitor is, but gives no token that can start a workflow.

## Ordered releases

Preparing a release changes nothing on production. The release workflow writes a file such as:

```json
{ "revision": "9f31c2e..." }
```

An Argo CD ApplicationSet reads it with a Git generator, and its `RollingSync` strategy syncs apps
step by step.

We tried this on a throwaway k3s cluster with Argo CD 3.5.2 and five dummy apps, each with a
migration in a `PreSync` hook:

| Tried | Result |
| --- | --- |
| Moving a `prod` branch instead of a file | the step order was lost in 2 of 3 runs |
| Release file with a commit SHA | the step order held in 4 of 4 runs |
| A migration fails in step 2 | that app keeps the old version, step 3 does not start, step 1 and the rest of step 2 are already new |
| Going back while a pod never becomes ready | stuck in 3 of 3 runs, until the running sync operation was terminated |

So a release is **not** a transaction, and a rollback has to terminate running operations first.
`RollingSync` is a beta feature of Argo CD.

## Open questions

- **Holding back one change** needs a revision per app in the release file. Not tried yet.
- **Why going back gets stuck** is not explained, only worked around.
- **Results on the board:** Argo CD Notifications can create GitHub deployments. Not tried yet.
- **Rollback and configuration:** versions go back. Configuration has to be reverted in Git, and
  database migrations are not undone.
