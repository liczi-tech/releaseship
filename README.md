<p><img src="docs/logo.svg" alt="" height="48"></p>

# ReleaseShip

**A release board for GitHub Actions and Argo CD.** See what runs on test, what is still missing on
production, pick what should go out, approve the list, and take any app back with one click.

> [!IMPORTANT]
> **Early work.** This repository holds a clickable demo on invented data, and a live page that signs you in with
> GitHub, shows your own applications and starts your release workflow. So far it has started one only at a GitHub
> that our tests play, and it is not online yet. See the [roadmap](#roadmap).

![The dashboard: a row per app with its version on test and on production, and the list of apps to approve beside it](docs/board.png)

![One app during a rollback, in the dark theme: build, test and production in a line, then a row per release with its state on both](docs/app.png)

## The problem

With GitOps, "is it on production yet?" means comparing image tags across folders. In a monorepo with
ten services, each on its own version, nobody keeps that in their head. GitHub shows workflow runs and
Argo CD shows clusters; neither shows releases.

## What it does

- **Dashboard:** one row per app, one column per environment, and what waits for production.
- **A list to approve:** tick the apps that should go out, check their changes, then approve them together.
- **Every app has its own release cycle.** Approved apps deploy side by side; if one fails, the others carry on.
- **An order when it matters:** drag the apps in the list, and each one waits until the one before it is
  healthy. If one fails, the rest does not start.
- **One page per app:** the way from build to production, then a row per release, whether it is on test, and whether it reached production.
- **Before you approve,** every waiting release can be read in the table, the skipped ones too.
- **Rollback** to any version that ran on production. It names the database migrations that stay, and
  can block the bad release so nobody ships it again by accident.
- **Only an overlay.** It starts a workflow you own. Under every list it shows how to do the same in GitHub.
- **Light and dark theme,** following the system unless you choose.

Two ways to ship are planned, because repositories differ:

| Target | What the button does | Fits |
| --- | --- | --- |
| `pin` | starts a workflow that writes the version into the app's production file; Argo CD syncs that app | a repository with one Kustomize folder per app |
| `tag` | pushes a version tag on the tested commit | an app that already deploys from `v*` tags |

## Try the demo

Node 22.18 or newer:

```bash
npm ci
npm run dev      # http://127.0.0.1:8791/demo.html
npm run bundle   # or one HTML file: dist/releaseship-demo.html
```

Tick **Make the next deployment fail** and approve a list, to see how an app gets back to a working version.

## The live page

It is a static page with one small function for the sign-in. Put it on Cloudflare Pages with a GitHub App of your own:
[docs/hosting.md](docs/hosting.md). It opens the board that a repository describes in
[one file](docs/configuration.md): `https://<address>/?board=harbor-shop/infra`.

`npm start` serves the same page and function on http://127.0.0.1:8791, for development. Without an App, nobody can sign
in there. [How to use one](CONTRIBUTING.md#the-live-page-on-your-computer).

## How it will work

```mermaid
sequenceDiagram
    autonumber
    participant P as You
    participant B as Board (static page + one function)
    participant G as GitHub
    participant A as Argo CD
    P->>B: Approve the list
    B->>G: start one workflow run with the list, as you
    G->>G: check every version in the list
    loop every app, side by side or in order
    G->>G: write 2.8.1 into Checkout's production file
    A->>G: read the file
    A->>A: sync Checkout, only Checkout
    A-->>G: report the result as a commit status
    end
    B->>G: read the results
```

You sign in with GitHub and the board acts with your own permissions. Git and GitHub hold all the
state, so there is no database. CI never gets access to the cluster.
**What your pipeline needs for this: [docs/requirements.md](docs/requirements.md).** The workflow half of the
picture was built and tried on GitHub. The board starts it, so far only in tests.
What is being built now: [docs/plan.md](docs/plan.md). Details and open questions: [docs/design.md](docs/design.md).
How to host the page yourself: [docs/hosting.md](docs/hosting.md).

## Configuration

One JSON file lists environments, targets and apps. Start from
[examples/monorepo.json](examples/monorepo.json) or
[examples/tag-per-app.json](examples/tag-per-app.json); every field is in
[docs/configuration.md](docs/configuration.md).

## Is it for you?

It is meant for a small team with a handful of apps, on GitHub Actions and Argo CD, that wants one
page instead of a platform. If you need promotion policies across many clusters, look at Kargo. See
the [comparison](docs/comparison.md).

## Roadmap

1. Demo, rules and configuration format.
2. Read-only board on real repositories (this: built, and next tried with a real App).
3. Deploy and rollback by tag.
4. Deploy and rollback by version file.
5. Health from Argo CD on the board.

## License

[Apache-2.0](LICENSE). Made by [Liczi Tech](https://liczi.tech). Not affiliated with GitHub or the
Argo project. Argo is a registered trademark of The Linux Foundation.
