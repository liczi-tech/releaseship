<p><img src="docs/logo.svg" alt="" height="48"></p>

# ReleaseShip

**A release board for GitHub Actions and Argo CD.** See what runs on test, what is still missing on
production, pick the versions, and ship them together.

> [!IMPORTANT]
> **Early work.** This repository holds a clickable demo on invented data, the rules behind it and
> the configuration format. It does not connect to GitHub or deploy anything yet. See the
> [roadmap](#roadmap).

![The dashboard: test and production at the top, apps grouped by what they need, and the next release in three steps](docs/board.png)

![One app: each change with its state on test and on production, grouped by release](docs/app.png)

## The problem

With GitOps, "is it on production yet?" means comparing image tags across folders. Shipping five
services of one monorepo means five pull requests, or one that nobody can read. GitHub shows
workflow runs and Argo CD shows clusters; neither shows a release.

## What it does

- **One row per app:** the version on every environment, its health, and the commits in between.
- **One page per app:** every change, whether it is on test, and which release took it to production.
- **One release, many apps:** add versions and configuration changes, hold back what has to wait.
- **One button:** steps run in order, for example topics, then backends, then the frontend. A failed
  step stops the ones after it, and the board says exactly what is already on production.
- **Rollback** of the versions a release changed.

Two ways to ship are planned, because repositories differ:

| Target | What the button does | Fits |
| --- | --- | --- |
| `release-file` | starts one workflow that commits a release file; Argo CD syncs it in steps | a monorepo, or services that depend on each other |
| `tag` | pushes a version tag on the tested commit | an app that already deploys from `v*` tags |

## Try the demo

Node 22 or newer, no dependencies to install:

```bash
npm run dev      # http://127.0.0.1:8791
npm run bundle   # or one HTML file: dist/releaseship-demo.html
```

Tick **Make Checkout fail** and ship, to see a release that stops halfway.

## How it will work

```mermaid
sequenceDiagram
    autonumber
    participant P as You
    participant B as Board (static page + one function)
    participant G as GitHub
    participant A as Argo CD
    P->>B: Ship 4 changes
    B->>B: check versions again
    B->>G: start the release workflow, as you
    G->>G: commit the release file
    A->>G: read the release file
    A->>A: sync step 1, then 2, then 3
    A-->>G: report each app as a GitHub deployment
    B->>G: read the result
```

You sign in with GitHub and the board acts with your own permissions. Git and GitHub hold all the
state, so there is no database. CI never gets access to the cluster.
Details and open questions: [docs/design.md](docs/design.md).

## Configuration

One JSON file lists environments, targets and apps. Start from
[examples/ordered-release.json](examples/ordered-release.json) or
[examples/tag-per-app.json](examples/tag-per-app.json); every field is in
[docs/configuration.md](docs/configuration.md).

## Is it for you?

It is meant for a small team with a handful of apps, on GitHub Actions and Argo CD, that wants one
page instead of a platform. If you need promotion policies across many clusters, look at Kargo. See
the [comparison](docs/comparison.md).

## Roadmap

1. Demo, rules and configuration format (this).
2. Read-only board on real repositories.
3. Shipping by tag.
4. Shipping by release file, in steps, with rollback.
5. Health from Argo CD on the board.

## License

[Apache-2.0](LICENSE). Made by [Liczi Tech](https://liczi.tech). Not affiliated with GitHub or the
Argo project. Argo is a registered trademark of The Linux Foundation.
