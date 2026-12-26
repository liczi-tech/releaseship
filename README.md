<p><img src="docs/logo.svg" alt="" height="48"></p>

# ReleaseShip

**A release board for GitHub Actions and Argo CD.** See what runs on test, what is still missing on
production, pick what should go out, approve the list, and take any app back with one click.

**[Play with the demo](https://releaseship.dev/demo).** It needs no account, and nothing in it is real. Take a commit from Dev to
production, break something on Stage, and get it back.

> [!IMPORTANT]
> The live page signs you in with GitHub, shows your own applications and starts your release workflow. It has released and
> rolled back on real clusters. Releases to several environments and version numbers are built, and not yet proven on a real board.
> The page at `releaseship.dev` is in a trial until its
> [security test](docs/tasks/07-hosted.md#the-security-test): read [SECURITY.md](SECURITY.md) before you use it.

![The dashboard: a row per app with its version on Dev, Test, Stage and Production, and the list of apps to approve beside it](docs/board.png)

![One app during a rollback, in the dark theme: the way from the build to Production in a line, then a row per release with its state on Stage and Production](docs/app.png)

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

There are two kinds of target, because repositories differ:

| Target | What the button does | Fits |
| --- | --- | --- |
| `pin` | starts a workflow that writes the version into the app's production file; Argo CD syncs that app | a repository with one Kustomize folder per app |
| `tag`, planned | pushes a version tag on the tested commit. Until then the board shows the tag to push by hand | an app that already deploys from `v*` tags |

## Run the demo yourself

Node 22.18 or newer:

```bash
npm ci
npm run dev      # http://127.0.0.1:8791/demo.html
npm run bundle   # or one HTML file: dist/releaseship-demo.html
```

The card **Try it** has five stories, from a commit to production to a migration that stays. The shop in it is the one of
[examples/harbor-shop](examples/harbor-shop/README.md).

## Use it on your repositories

**Follow [docs/setup.md](docs/setup.md):** from nothing to the first release, step by step, and what to do when the page says
that something is missing. In short:

1. **Your pipeline.** The board starts a workflow that you own, and shows the results that Argo CD reports to GitHub.
   What both have to do: [docs/requirements.md](docs/requirements.md). This is most of the work, and it is useful
   without the board. [examples/harbor-shop](examples/harbor-shop/README.md) is a repository with all of it to copy, and its script is an
   action that you use. Not yet proven on a real cluster as a whole.
2. **One file.** `.github/releaseship.json` in the repository with that workflow lists environments, targets and apps.
   Start from the one of [Harbor Shop](examples/harbor-shop/.github/releaseship.json) or [examples/tag-per-app.json](examples/tag-per-app.json).
   Every field: [docs/configuration.md](docs/configuration.md).
3. **The page and its GitHub App.** Liczi Tech runs one at `https://releaseship.dev/`, still in a trial. You can also run
   the same page [yourself](docs/hosting.md), with [an App of your own](docs/github-app.md#the-app-people-sign-in-with).
   Either App is installed only on the repositories you choose.
4. **A trial.** With `"dryRun": true` in the file the workflow only shows its plan. The way from there to the first real
   release: [docs/trial.md](docs/trial.md).

Then open the page and sign in. It lists the boards you can open. Each also has an address of its own, such as
`https://<address>/?board=harbor-shop/infra`. What the page can do with your token, and what could go wrong:
[SECURITY.md](SECURITY.md). To develop it, see [CONTRIBUTING.md](CONTRIBUTING.md#the-live-page-on-your-computer).

## How it works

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
state, so there is no database. CI never gets access to the cluster. More in [docs/design.md](docs/design.md).

## Is it for you?

It is meant for a small team with a handful of apps, on GitHub Actions and Argo CD, that wants one
page instead of a platform. If you need promotion policies across many clusters, look at Kargo. See
the [comparison](docs/comparison.md).

## Roadmap

- **Built:** the demo, the board on real repositories with the results from Argo CD, releases and rollbacks by
  version file, and a number for every released version if you want one.
- **Built, and not yet proven on a real board:** releases to more than one environment.
- **Then:** the release workflow and the Argo CD settings as a template, and the public page for everybody.
- **Later:** releases by tag, and drift between the cluster and Git.

The tasks, and where each one stands: [docs/plan.md](docs/plan.md).

## License

[GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`), © 2026 Liczi Tech sp. z o.o.

- You may use, run and change ReleaseShip, also at work and for money.
- If you pass a changed version on, or let people use it over a network, you must offer them its source under the
  same license. Changes that only you use do not have to be published.
- Versions published before this license were under Apache-2.0 and stay available under it.
- The ReleaseShip and Liczi Tech names and logos are not covered by the license.

This is a summary; [LICENSE](LICENSE) is what counts.

## Contributing

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md), [code of conduct](CODE_OF_CONDUCT.md).
Report a vulnerability [privately](SECURITY.md#reporting-a-vulnerability).

Made by [Liczi Tech](https://liczi.tech). Not affiliated with GitHub or the
Argo project. Argo is a registered trademark of The Linux Foundation.
