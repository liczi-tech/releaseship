# Plan

Last updated: 23 December 2026. Whoever finishes a task updates its row here in the same pull request.

## Goal

The owner runs one command on his Mac, opens `http://127.0.0.1:8791` and sees what runs on test and production of
his real applications. He picks, orders and approves a list and watches the result. He can roll back, and block
the version he rolls back from. The board starts the same GitHub workflow a person can start by hand.

Later the same code also runs as one hosted board: anybody signs in with GitHub and sees their own projects.

## Where it stands

- **Works:** a clickable demo on invented data, the rules behind it with 18 tests, the configuration format.
- **Tried, outside this repository:** the workflow that releases, and Argo CD reporting results to GitHub.
- **Missing:** anything that reads GitHub or starts the workflow.
- **Next:** 02 and 03, then 06, then 04.

## Milestones

| | Milestone | You can | Needs |
| --- | --- | --- | --- |
| M1 | Ground | see the same demo, now built with Vite and typed, with browser tests around it | 01 |
| M2 | See | open the board on your real applications, read only | 02, 03, A |
| M3 | Release | approve a list, roll back and block, first as a trial run | 06, 04, 05, E, B |
| M4 | Trust | use it for production | C, D |
| M5 | Hosted | sign in on one public address and see your own projects | 07, 08, D, F, G |

## Tasks

Status is one of: ready, waiting, in progress, in review, done.

| Id | Task | Depends on | Status | Who |
| --- | --- | --- | --- | --- |
| 01 | [Ground: Vite, TypeScript, the contract, safer rules](tasks/01-ground.md) | | done | agent |
| 02 | [The board in React, on the demo source](tasks/02-react-board.md) | 01 | in progress | agent |
| 03 | [Read GitHub: the local server and the live source](tasks/03-read-github.md) | 01 | in progress | agent |
| 04 | [Start releases: checks, dispatch, runs](tasks/04-start-releases.md) | 06 | waiting | agent |
| 05 | [Live end to end, and the documents](tasks/05-live-end-to-end.md) | 02, 04 | waiting | agent |
| 06 | [Sign in with GitHub](tasks/06-sign-in.md), built before 04 | 02, 03 | waiting | agent |
| 07 | [One hosted board for everybody](tasks/07-hosted.md), three pull requests | C | waiting | agent |
| 08 | The release workflow and the Argo CD settings as a template for customers | C | waiting | agent |
| A | Write the real configuration, outside the repository. Open the board and compare five apps with GitHub | 02, 03 | waiting | owner |
| E | Sign in with the App `releaseship-dev` ([how](github-app.md#the-app-people-sign-in-with)), and compare the same five apps again. An owner of their organization installs it first | 06, A | waiting | owner |
| B | Trial run: `npm start -- --config <file> --dry-run`, approve two apps in an order, read the run in GitHub | 05, E | waiting | owner |
| C | Proof on real clusters, at one real customer who is never named here, from a trial branch of the infrastructure repository and with one small app: a version goes from test to production, a broken one is refused, a rollback with a block. Everything started from the board | B | waiting | owner |
| D | Decide whether the board may be used for production | C | waiting | owner |
| F | [Security test](tasks/07-hosted.md#the-security-test) of the hosted board, by somebody who did not build it | 07 | waiting | owner |
| G | Open the hosted board to strangers, after [everything it needs](tasks/07-hosted.md#before-it-opens) | D, F | waiting | owner |

02 and 03 can run at the same time: they share only `src/contract.ts` and `src/model.ts`, which 01 finishes.
06 needs both, because it changes the server and the page. It comes before 04, so that releases are tested with the
token that stays. Its number is higher only because it was planned later.

08 has no brief yet. It is written after C, from what the trial showed ([decision 32](decisions.md)).

```mermaid
flowchart LR
  T01[01 Ground] --> T02[02 React board]
  T01 --> T03[03 Read GitHub]
  T02 --> T06[06 Sign in]
  T03 --> T06
  T06 --> T04[04 Start releases]
  T04 --> T05[05 Live end to end]
  T02 --> A[A Real configuration]
  T03 --> A
  T06 --> E[E Sign in for real]
  A --> E
  T05 --> B[B Trial run]
  E --> B --> C[C Real clusters] --> D[D Production]
  C --> T08[08 Template] --> G
  C --> T07[07 Hosted] --> F[F Security test] --> G[G Open to strangers]
  D --> G
```

## Done means

`npm run check` passes on Node 22 and on the newest Node, the acceptance criteria of the task are shown in the
pull request with the output that proves them, and this page is up to date.

## Not now

Releases by tag, drift between the cluster and Git.
Why: [decisions.md](decisions.md).
