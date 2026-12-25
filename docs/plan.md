# Plan

Last updated: 25 December 2026. Whoever finishes a task updates its row here in the same pull request.

## Goal

The owner opens one address, signs in with GitHub and sees what runs on test and production of his real
applications. He picks, orders and approves a list and watches the result. He can roll back, and block the version
he rolls back from. The board starts the same GitHub workflow a person can start by hand.

It is a static page on Cloudflare Pages. The browser talks to GitHub itself. Later anybody can sign in there and
sees their own projects, or runs the same page with an App of their own.

## Where it stands

- **Works:** the board in React, as a demo on invented data and as a live page. It signs people in with GitHub, reads
  GitHub by itself, lists the boards a person can open, and starts releases. The whole way, from the sign-in to a rollback, is tested in a browser against a
  fake GitHub. Reading was also tried on the real one, with a real board and the runs of a real workflow.
- **Tried, outside this repository:** the workflow that releases, and Argo CD reporting results to GitHub.
- **Missing:** the first sign-in at the real GitHub (E), and the first start of a real workflow (B).
- **Next:** E, then B with the [checklist of the first trial](trial.md). The local server is gone ([decision 5](decisions.md)); a first version of
  06 with sessions on a server was stopped.

## Milestones

| | Milestone | You can | Needs |
| --- | --- | --- | --- |
| M1 | Ground | see the same demo, now built with Vite and typed, with browser tests around it | 01 |
| M2 | See | open the board on your real applications, read only | 02, 03, A |
| M3 | Release | approve a list, roll back and block, first as a trial run | 06, 09, 04, 05, E, B |
| M4 | Trust | use it for production | C, D |
| M5 | Public | anybody signs in on one address and sees their own projects | 07, 08, D, F, G |

## Tasks

Status is one of: ready, waiting, in progress, in review, done.

| Id | Task | Depends on | Status | Who |
| --- | --- | --- | --- | --- |
| 01 | [Ground: Vite, TypeScript, the contract, safer rules](tasks/01-ground.md) | | done | agent |
| 02 | [The board in React, on the demo source](tasks/02-react-board.md) | 01 | done | agent |
| 03 | [Read GitHub: the local server and the live source](tasks/03-read-github.md) | 01 | done | agent |
| 04 | [Start releases: checks, dispatch, runs](tasks/04-start-releases.md) | 06 | done | agent |
| 05 | [Live end to end, and the documents](tasks/05-live-end-to-end.md) | 02, 04, 09 | done | agent |
| 06 | [The static page, and signing in](tasks/06-static-page.md), built before 04 | 02, 03 | done | agent |
| 07 | [One public board for everybody](tasks/07-hosted.md), two pull requests | C | waiting | agent |
| 08 | The release workflow and the Argo CD settings as a template for customers | C | waiting | agent |
| 09 | [Fewer requests for the first read](tasks/09-fewer-requests.md) | 06 | done | agent |
| 10 | Release apps whose production version is a release number and not a commit, with several images in one app, and one app that runs for two customers and goes out to each apart. Has no brief yet | C | waiting | agent |
| 11 | [The page finds your boards](tasks/11-find-boards.md), taken out of 07 on 24 December 2026 | 05, 06 | in review | agent |
| 13 | [First things first](tasks/13-first-things-first.md): what runs now shows at once, older releases when somebody opens them | 05, 09 | in review | agent |
| 14 | [How far a release is](tasks/14-progress.md): a bar from the click to the result, and one link to GitHub | 05, 13 | in review | agent |
| 17 | [A quiet matrix](tasks/17-quiet-matrix.md): while an app deploys, its cell shows only the bar | 14 | in review | agent |
| A | Write the real configuration, outside this repository. Opening the board and comparing five apps with GitHub is done together with E, because the local server is gone | 02, 03 | waiting | owner |
| E | [Put the page on Cloudflare Pages](hosting.md). Rename the App to `releaseship`, replace the callback for 127.0.0.1 by `https://releaseship.dev/`, and make a new client secret that goes straight into Cloudflare; delete the old one ([how](github-app.md#the-app-people-sign-in-with)). An owner of the organization installs it and puts the configuration, with `"dryRun": true` once 04 is there, into the repository with the workflow, on the default branch or on a trial branch that the address names. Sign in and compare the same five apps | 06, A | waiting | owner |
| B | [Trial run](trial.md#1-the-dry-run-nothing-is-deployed) with `"dryRun": true`: approve two apps in an order, read the run in GitHub | 05, E | waiting | owner |
| C | [Proof on real clusters](trial.md#2-the-switch-from-now-on-it-is-real), at one real customer who is never named here, from a trial branch of the infrastructure repository and with one small app: a version goes from test to production, a broken one is refused, a rollback with a block. Everything started from the board, after a dry run there | B | waiting | owner |
| D | Decide whether the board may be used for production | C | waiting | owner |
| F | [Security test](tasks/07-hosted.md#the-security-test) of the public board, by somebody who did not build it | 07 | waiting | owner |
| G | Open the board to strangers, after [everything it needs](tasks/07-hosted.md#before-it-opens) | 08, D, F | waiting | owner |

02 and 03 can run at the same time: they share only `src/contract.ts` and `src/model.ts`, which 01 finishes.
06 needs both, because it moves the reading into the page. It comes before 04, so that releases are tested with the
token that stays. 09 and 04 can run at the same time. Numbers follow the order of planning, not of building.

08 has no brief yet. It is written after C, from what the trial showed ([decision 32](decisions.md)).

```mermaid
flowchart LR
  T01[01 Ground] --> T02[02 React board]
  T01 --> T03[03 Read GitHub]
  T02 --> T06[06 Sign in]
  T03 --> T06
  T06 --> T04[04 Start releases]
  T06 --> T09[09 Fewer requests] --> T05
  T05 --> T11[11 Find boards] --> T07
  T05 --> T13[13 First things first] --> T14[14 How far a release is]
  T04 --> T05[05 Live end to end]
  T02 --> A[A Real configuration]
  T03 --> A
  T06 --> E[E On Pages, for real]
  A --> E
  T05 --> B[B Trial run]
  E --> B --> C[C Real clusters] --> D[D Production]
  C --> T08[08 Template] --> G
  C --> T07[07 Public board] --> F[F Security test] --> G[G Open to strangers]
  D --> G
```

## Done means

`npm run check` passes on Node 22 and on the newest Node, the acceptance criteria of the task are shown in the
pull request with the output that proves them, and this page is up to date.

## Not now

Releases by tag, drift between the cluster and Git.
Why: [decisions.md](decisions.md).
