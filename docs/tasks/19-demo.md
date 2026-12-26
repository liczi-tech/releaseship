# 19 A demo that people can play with

Depends on: part 1 of [22](22-released-versions.md). Asked for by the owner on 25 December 2026. Can run beside part 2 of 22 and beside [20](20-live-environments.md).

## Goal

Somebody opens the link in the README, and without a manual takes a commit from Dev to Production in under two minutes, sees it get its number on the way,
breaks something on Stage, and gets it back. It is the same board and the same source seam as before
([decisions 3 and 4](../decisions.md)): no `if (demo)` in a component.

## The shop

Dev, Test, Stage, Production. Dev deploys by itself, and from Stage on a version needs a number (`"release": { "workflow": "release.yml", "before": "stage" }`). A commit in the table is a version without one.

| App | Group | Dev | Test | Stage | Production | Shows |
| --- | --- | --- | --- | --- | --- | --- |
| Storefront | Web | e61a0c4 | e61a0c4 | v6.3.1 | v6.2.0 | something waits everywhere. Proposed: v6.4.0 |
| Website | Web | | v2.8.0 | | v2.7.0 | released by tag, shown only |
| Catalog | Services | v1.14.1 | v1.14.1 | v1.14.1 | v1.14.1, out of sync | "Sync again" |
| Checkout | Services | e61a0c4 | v2.8.1 | v2.8.1 | v2.6.0 | e61a0c4 needs the new topic of Kafka |
| Payments | Services | v5.1.1 | v5.1.1 | v5.1.1 | v5.0.1 | an ordinary promotion |
| Search | Services | 4c1e8b7, not healthy | v1.6.0 | v1.6.0 | v1.6.0 | cannot go on |
| Reports | Workers | | | | v0.7.0 | no environment before production, 2 releases wait and get their number there |
| Outlet | Web | e61a0c4 | e61a0c4 | v6.3.1 | v6.1.0 | the code of Storefront in a second place |
| Kafka | Platform | e09d13b | b7e41d0 | b7e41d0 | b7e41d0 | goes before Checkout, and to Production without a number |
| Postgres | Platform | v1.5.0 | v1.5.0 | v1.5.0 | v1.4.0 | v1.5.0 has a migration |
| Proxy | Platform | b41c7e2 | b41c7e2 | v3.1.0 | v3.1.0 | only configuration, and breaks on Stage. Proposed: v3.2.0 |
| Playground | Platform | b6c0a13 | | | | never shipped |

Changed while building: Outlet stays, because it shows one code in two places (22). Kafka has `"release": null`, because the owner asked for a way to production with the commit alone; before, "Event bus" showed that.

The apps are called Kafka and Postgres, as the owner asked. What a team releases there are topics and the schema, and the titles of the releases say so ("Add topic order-refunds", "Table for refunds").

Each app has at least three older releases, and for each environment that can be released to a history of deployments that fits. The configuration is a real file,
`examples/harbor-shop/.github/releaseship.json`, and the demo reads it. So the example and the demo cannot differ. The rest of that
folder comes with [08](08-template.md).

## What a person can cause

- **A new commit:** in the side bar, where the switch "Make the next deployment fail" is, choose an app and press "New commit". After a
  moment its version is on Dev, first "Deploying", then healthy. Each app has two invented commits, and after them small fixes. The new version of
  Search is healthy again.
- **The next deployment fails:** the switch of today, for any environment that a person releases to.
- **What the shop does by its nature:** Proxy b41c7e2 fails on Stage, whatever number it gets. Checkout e61a0c4 fails where Kafka does not have e09d13b yet
  when its turn comes. The run says why, in `notes`: "checkout FAILED: the topic order-refunds does not exist".

Nothing happens by itself apart from the pipeline after a commit: a board that moves while somebody reads it is hard to follow.

## The stories

A card "Try it" above the matrix has five stories. One is open at a time, each has 2 to 6 steps, and a step gets its tick **from what is
on the board**, however the person got there. A step has a link to the right page and environment, or a button that makes the commit. On the page of an app stands only the next step of the open story, so nobody loses the way there. The
approval is always done on the board itself.

| Story | Steps |
| --- | --- |
| From a commit to production | commit in Payments; Test; release it to Stage, where it gets its number; promote the same version to Production |
| A configuration change that breaks | release Proxy as v3.2.0 to Stage, which fails; roll back and tick "Block", a step of its own, so that Production does not take it either; commit the fix; Test; release it to Stage. v3.2.0 stays used, and the fix is v3.2.1 |
| First the topic, then the service | Kafka and Checkout to Test, in this order. Who sends them side by side sees Checkout fail, and why |
| A migration that stays | Postgres to Production; roll back, and the dialog says what is not undone |
| Stopped before it spreads | Search is not healthy on Dev and cannot go to Test; commit the fix; release it |

Only the first two know about numbers, and the step says what the release did ("The version from Test is v5.2.0 now. Nothing is built again."). The other
three keep their steps.

"Hide" folds the card until the page is loaded again. "Start again" loads the page.

## A configuration change

It has a version like everything else, because that is what Git asks for and what a rollback goes back to. The tag **"Configuration only"**
stands beside it, where "Database migration" stands: in the releases that wait, in the list, on the page of the app and in the dialog. The title says what
changed: "Send /pay to payments-v2".

- Contract: `Release.configuration?: boolean | null`. true: every change in it is configuration and nothing else. null or missing: nothing is
  said, because only a proven "only" may be written.
- In the list and the dialog the tag stands only when all releases in between have it.
- On the live board it comes from folders, as migrations do ([20](20-live-environments.md#a-configuration-change)). The field and the tag were built there; the demo still needs the data.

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

1. The data, checked by a test: every version in the table exists, the versions and numbers fit the history, `validateConfig` finds nothing.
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
