# 19 A demo that people can play with

Depends on: 18. Asked for by the owner on 25 December 2026. Can run beside [20](20-live-environments.md).

## Goal

Somebody opens the link in the README, and without a manual takes a commit from Dev to Production in under two minutes,
breaks something on Stage, and gets it back. It is the same board and the same source seam as before
([decisions 3 and 4](../decisions.md)): no `if (demo)` in a component.

## The shop

Dev, Test, Stage, Production. Dev deploys by itself.

| App | Group | Dev | Test | Stage | Production | Shows |
| --- | --- | --- | --- | --- | --- | --- |
| Storefront | Web | 6.4.0 | 6.4.0 | 6.3.1 | 6.2.0 | something waits everywhere |
| Website | Web | | 2.8.0 | | 2.7.0 | released by tag, shown only |
| Catalog | Services | 1.14.1 | 1.14.1 | 1.14.1 | 1.14.1, out of sync | "Sync again" |
| Checkout | Services | 2.9.0 | 2.8.1 | 2.8.1 | 2.6.0 | 2.9.0 needs the topic of Kafka 4.2.0 |
| Payments | Services | 5.1.1 | 5.1.1 | 5.1.1 | 5.0.1 | an ordinary release |
| Search | Services | 1.7.0, not healthy | 1.6.0 | 1.6.0 | 1.6.0 | cannot go on |
| Reports | Workers | | | | 0.7.0 | no environment before production, 2 releases wait |
| Kafka | Platform | 4.2.0 | 4.1.0 | 4.1.0 | 4.1.0 | goes before Checkout |
| Postgres | Platform | 1.5.0 | 1.5.0 | 1.5.0 | 1.4.0 | 1.5.0 has a migration |
| Proxy | Platform | 3.2.0 | 3.2.0 | 3.1.0 | 3.1.0 | 3.2.0 is only configuration, and breaks on Stage |
| Playground | Platform | 0.3.0 | | | | never shipped |

The apps are called Kafka and Postgres, as the owner asked. What a team releases there are topics and the schema, and the titles of the releases say so ("Add topic order-refunds", "Table for refunds").

Each app has at least three older releases, and for each environment that can be released to a history of deployments that fits. The configuration is a real file,
`examples/harbor-shop/.github/releaseship.json`, and the demo reads it. So the example and the demo cannot differ. The rest of that
folder comes with [08](08-template.md).

## What a person can cause

- **A new commit:** in the side bar, where the switch "Make the next deployment fail" is, choose an app and press "New commit". After a
  moment its version is on Dev, first "Deploying", then healthy. Each app has two invented commits, and after them small fixes. The new version of
  Search is healthy again.
- **The next deployment fails:** the switch of today, for any environment that a person releases to.
- **What the shop does by its nature:** Proxy 3.2.0 fails on Stage. Checkout 2.9.0 fails where Kafka is older than 4.2.0
  when its turn comes. The run says why, in `notes`: "checkout FAILED: the topic order-refunds does not exist".

Nothing happens by itself apart from the pipeline after a commit: a board that moves while somebody reads it is hard to follow.

## The stories

A card "Try it" above the matrix has five stories. One is open at a time, each has 2 to 6 steps, and a step gets its tick **from what is
on the board**, however the person got there. A step has a link to the right page and environment, or a button that makes the commit. The
approval is always done on the board itself.

| Story | Steps |
| --- | --- |
| From a commit to production | commit in Payments; Test; Stage; Production |
| A configuration change that breaks | Proxy 3.2.0 to Stage, which fails; roll back with a block, so that Production does not take it either; commit the fix; Test; Stage |
| First the topic, then the service | Kafka and Checkout to Test, in this order. Who sends them side by side sees Checkout fail, and why |
| A migration that stays | Postgres to Production; roll back, and the dialog says what is not undone |
| Stopped before it spreads | Search is not healthy on Dev and cannot go to Test; commit the fix; release it |

"Hide" folds the card until the page is loaded again. "Start again" loads the page.

## A configuration change

It has a version like everything else, because that is what Git asks for and what a rollback goes back to. The tag **"Configuration only"**
stands beside it, where "Database migration" stands: in the releases that wait, in the list, on the page of the app and in the dialog. The title says what
changed: "Send /pay to payments-v2".

- Contract: `Release.configuration?: boolean | null`. true: every change in it is configuration and nothing else. null or missing: nothing is
  said, because only a proven "only" may be written.
- In the list and the dialog the tag stands only when all releases in between have it.
- On the live board it comes from folders, as migrations do ([20](20-live-environments.md#a-configuration-change)).

## Contract

```ts
export interface Step { text: string; done: boolean; go?: { app: AppId | null; env: EnvId }; commit?: AppId }
export interface Story { id: string; title: string; about: string; steps: Step[] }
// in Source, both missing on the live board
getStories?(): Story[];   // the same reference until something changed
commit?(app: AppId): void;
```

The page draws what a source offers, as it does with `failNext` today. The stories, and when a step is done, are in `src/demo/`.

## Also in this task

- `README.md`: the link to the live demo, `https://releaseship.dev/demo`, stands at the top above the pictures. "Early work", "Next" in the roadmap and the
  sentence that the page takes no sign-in yet are outdated: say what [the plan](../plan.md#where-it-stands) says. New `docs/board.png` and `docs/app.png` from the new demo.
- `docs/comparison.md`: its last sentence says that nobody has used the board for a real release. Correct it too.

## Steps, test first

1. The data, checked by a test: every version in the table exists, the versions fit the history, `validateConfig` finds nothing.
2. The source with a played clock: a commit; each failure and its reason; an order; when each step of each story is done.
3. The card, the tag, the side bar. Then `demo.spec.ts` for the new shop: each behaviour that it tests today is still tested.

## Acceptance criteria

- `npm run check` passes, also with the page as one file (`@main`).
- A browser test plays each story with the links of the card and the buttons of the board, at the normal speed of the demo. Each ends with all
  steps ticked and prints how long it took. The first is under 60 seconds for the test, which leaves a person another minute.
- A story also gets its ticks when it is played without the card.
- `grep -rnE "kind === 'demo'" src/ui` finds no more lines than before this task.
- At 1280 × 800 the head of the matrix is visible with the card open. 360 px, light, dark, keyboard, and a screen reader hears that a step is done.
- **To look at:** somebody who does not know the project gets the link and nothing else, and finishes the first story. Write down where they stopped.
- After the merge: `curl -s https://releaseship.dev/demo` has the new page, and the link in the README opens it.
