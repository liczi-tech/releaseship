# Plan

Last updated: 25 December 2026. Whoever finishes a task updates its row here in the same pull request.

## Goal

The owner opens one address, signs in with GitHub and sees what runs on test and production of his real
applications. He picks, orders and approves a list and watches the result. He can roll back, and block the version
he rolls back from. The board starts the same GitHub workflow a person can start by hand.

It is a static page on Cloudflare Pages. The browser talks to GitHub itself. Later anybody can sign in there and
sees their own projects, or runs the same page with an App of their own.

## Where it stands

- **Works:** the board as a demo on invented data at `https://releaseship.dev/demo`, and as a live page. It signs people in with GitHub, lists the
  boards a person can open, reads GitHub by itself, starts releases and shows how far they are. Two real boards with two environments use it.
- **Proven on real clusters** (C, December 2026): a release, a repeated click, a refusal, a rollback with a block, and a broken version.
- **Only the last environment can be released to.** A board can show up to 5.
- **Next:** 18, then part 1 of 22 (versions get a number when they are released), then 19, the demo to show. Beside 19 the live board gets the numbers (part 2 of 22), then several environments (20), the template (08) and
  the skill (21). Until 20 is done the live board releases only to the last environment, and says so when a file has more than two.

## Milestones

| | Milestone | You can | Needs |
| --- | --- | --- | --- |
| M1 | Ground | see the same demo, now built with Vite and typed, with browser tests around it | 01 |
| M2 | See | open the board on your real applications, read only | 02, 03, A |
| M3 | Release | approve a list, roll back and block, first as a trial run | 06, 09, 04, 05, E, B |
| M4 | Trust | use it for production | C, D |
| M5 | Public | anybody signs in on one address and sees their own projects | 07, 08, D, F, G |
| M6 | Show | send somebody a link, and they take a commit from Dev to Production without help | 18, 22a, 19 |
| M7 | Set up | an agent prepares any fitting project for the board, with several environments and numbers | 22b, 20, 08, 21, H |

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
| 08 | [The release workflow and the Argo CD settings](tasks/08-template.md) as a complete example in `examples/harbor-shop/`, and the release script as an action that every project uses | C, 19, 20, 22b | waiting | agent |
| 09 | [Fewer requests for the first read](tasks/09-fewer-requests.md) | 06 | done | agent |
| 10 | [One version in several places, and several images in one place](tasks/10-shared-versions.md): the same number for each place, results under another name, older versions with a number. Part 1, the rules, comes with 22a | 22b | waiting | agent |
| 11 | [The page finds your boards](tasks/11-find-boards.md), taken out of 07 on 24 December 2026 | 05, 06 | in review | agent |
| 13 | [First things first](tasks/13-first-things-first.md): what runs now shows at once, older releases when somebody opens them | 05, 09 | in review | agent |
| 14 | [How far a release is](tasks/14-progress.md): a bar from the click to the result, and one link to GitHub | 05, 13 | in review | agent |
| 17 | [A quiet matrix](tasks/17-quiet-matrix.md): while an app deploys, its cell shows only the bar | 14 | done | agent |
| 18 | [Release to more than one environment](tasks/18-several-environments.md): the rules, the screen, the demo. Also the choice by column, the apps by name, and the demo from the sign-in | 17 | done | agent |
| 19 | [A demo that people can play with](tasks/19-demo.md): commits, stories, a configuration change. Also the link in the README | 22a | waiting | agent |
| 20 | [The live board releases to more than one environment](tasks/20-live-environments.md) | 22b | waiting | agent |
| 21 | [A skill that sets a project up](tasks/21-setup-skill.md) and fits it to what the project needs, the check of a board file, and the prompt in the README | 08 | waiting | agent |
| 22a | [Released versions, part 1](tasks/22-released-versions.md): the rules, the screen, the demo. The release workflow of the app gives a version its number, and only versions with one go further | 18 | in review | agent |
| 22b | [Released versions, part 2](tasks/22-released-versions.md#part-2-the-live-board): the live board starts the release workflow and reads the tags. Enough for a board with two environments | 22a | waiting | agent |
| 23a | [Follow configuration, part 1](tasks/23-follow-configuration.md): is a sync missing, and which version is it? For the platform, such as Grafana or the database, on one or more clusters. View only | 18 | ready | agent |
| 23b | [Follow configuration, part 2](tasks/23-follow-configuration.md): Argo CD confirms the version that runs, and says what is out of sync | 23a | waiting | agent |
| 24 | [The reading limit is told where somebody meets it](tasks/24-quiet-limits.md): at the end of the history, not above the board | 18 | done | agent |
| 25 | [An app tour, and a way on when something is not set up](tasks/25-app-tour.md): the tour, the button to the project, the [setup guide](setup.md) | 18 | done | agent |
| 26 | [Going back blocks a version only when somebody asks for it](tasks/26-block-by-choice.md): "Block" is not ticked beforehand | 18 | in review | agent |
| 27 | [The projects we have move to the one script](tasks/27-one-script.md): compare their scripts, move one after the other, delete the old ones | 08, H, one good release in each | waiting | agent, owner |
| A | Write the real configuration, outside this repository. Opening the board and comparing five apps with GitHub is done together with E, because the local server is gone | 02, 03 | done | owner |
| E | [Put the page on Cloudflare Pages](hosting.md). Rename the App to `releaseship`, replace the callback for 127.0.0.1 by `https://releaseship.dev/`, and make a new client secret that goes straight into Cloudflare; delete the old one ([how](github-app.md#the-app-people-sign-in-with)). An owner of the organization installs it and puts the configuration, with `"dryRun": true` once 04 is there, into the repository with the workflow, on the default branch or on a trial branch that the address names. Sign in and compare the same five apps | 06, A | done | owner |
| B | [Trial run](trial.md#1-the-dry-run-nothing-is-deployed) with `"dryRun": true`: approve two apps in an order, read the run in GitHub | 05, E | done | owner |
| C | [Proof on real clusters](trial.md#2-the-switch-from-now-on-it-is-real), at one real customer who is never named here, from a trial branch of the infrastructure repository and with one small app: a version goes from test to production, a broken one is refused, a rollback with a block. Everything started from the board, after a dry run there | B | done | owner |
| D | Decide whether the board may be used for production | C | waiting | owner |
| F | [Security test](tasks/07-hosted.md#the-security-test) of the public board, by somebody who did not build it | 07 | waiting | owner |
| G | Open the board to strangers, after [everything it needs](tasks/07-hosted.md#before-it-opens) | 08, D, F | waiting | owner |
| H | Try the template once for real: a copy of `examples/harbor-shop/` in a private repository that is thrown away afterwards, with a throwaway cluster. A dry run, a release to Stage and to Production, a broken version, a rollback with a block | 20, 08 | waiting | owner |

02 and 03 can run at the same time: they share only `src/contract.ts` and `src/model.ts`, which 01 finishes.
06 needs both, because it moves the reading into the page. It comes before 04, so that releases are tested with the
token that stays. 09 and 04 can run at the same time. Numbers follow the order of planning, not of building.

18 comes first and alone, then 22a, because everything else uses their contract. 22a stands before 19, so that the shop, its stories and their tests are made once. Then 19 (`src/demo/` and a card) can run beside
22b and then 20 (both `src/github/` and `src/live/`, so one after the other). 22b comes before 20, because a real board with two environments is waiting for it. All of them add to `src/contract.ts`, so
the later one to be merged takes over the earlier. 08 can be written beside 20 and is merged after it. 21 can be drafted beside 08, and its test needs the finished 08.
23 needs only 18 and has files of its own, so it can run beside 22b or 20. It is merged after 19, because the demo to show comes first, and nothing waits for it.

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
  T17[17 Quiet matrix] --> T18[18 Several environments] --> T22a[22a Numbers: rules, demo] --> T19[19 Demo to play with] --> T08
  T18 --> T23[23 Follow configuration]
  T22a --> T22b[22b Numbers: live] --> T20[20 Live board] --> T08
  C --> T08[08 Template] --> G
  T08 --> T21[21 Setup skill]
  T08 --> H[H Template for real] --> T27[27 One script]
  C --> T07[07 Public board] --> F[F Security test] --> G[G Open to strangers]
  D --> G
```

## Done means

`npm run check` passes on Node 22 and on the newest Node, the acceptance criteria of the task are shown in the
pull request with the output that proves them, and this page is up to date.

## Not now

Releases by tag, drift between the cluster and Git.
Why: [decisions.md](decisions.md).
