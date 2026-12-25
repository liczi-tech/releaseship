# 13 First things first

Depends on: 05, 09. Asked for by the owner on 25 December 2026.

## Goal

The board shows what runs now as soon as it is known, then what waits for production, and reads the changes of older
releases only when somebody opens an app. It says less for a moment, and never anything that is not true.

## Why

Measured on the real GitHub with 13 apps and 279 releases: the first read took 55 requests, 23 MB and 19.5 seconds, and
nothing showed until the end. 90 % of that was comparisons between old releases, which hardly anybody opens.

## The parts of one read

| Part | What | Shown |
| --- | --- | --- |
| 1 | The newest 3 edits of each version file, the newest 100 commits with their results, the blocked versions, the runs | once, when all of it is there |
| 2, facts | The other edits, the results that the gate still needs, and the commit behind every version. All that the rules need | when it is there |
| 2, changes | What the releases bring that wait for production, then those that a rollback to the version before would take back | per repository of code |
| 3 | What the older releases bring | when the page of the app or the dialog of a rollback is open, 10 at a time |

- **The rules never see half of the facts.** The order of the releases, "never ran", "unsure" and the gate come from the
  same facts as before this task. Until they are there, every rule answers `unread`.
- **One read is one commit.** Every part is asked at the commit that the first request found.
- **Only the first read of a tab shows its parts.** A later read replaces the board when it has everything, so nothing goes
  back to "loading".

## Contract

`unread` is `loading` or `failed`. It stands beside a value that is `null`, `unknown` or missing, so code that does not know it
refuses and never releases.

- `Snapshot.unread[app]`: only `apps[app]` counts. The rules answer `unread` for everything else.
- `Place.unread`: its result, or since when, is not settled.
- `Release.unread`: `changes` and `migration` are not read.
- `Deployment.unread`: its result was not read, which is not the same as none.
- `Snapshot.unordered[app]`: the versions whose commit GitHub did not give, so nobody knows what is newer. Nothing new of this app
  goes out. A rollback between two other versions can.
- `Source.open(app, rows)`: somebody looks at so many of the newest releases of this app.

## What the page does

- A release can be picked, approved and sent only when everything between production and it was read. After a failure too,
  until a new read brings it. The source checks that again on what was on the screen.
- A rollback opens when what it takes back was read, or could not be read, which it then says. The choice of versions has
  only those, and says that it is loading more.
- An app stays in its group and its place for the whole read. What is known of it in part 1 decides which group that is. If a
  later part proves it wrong, the row says so, and the next read moves it.
- No count while anything is loading.
- What arrives late is written below the table, not above it.
- Where nothing is on the screen yet, the logo moves ([when and how](../design.md#while-there-is-nothing-to-show)). The owner asked for
  it on 25 December 2026.

## Steps, test first

1. The rules (`test/unread.test.ts`), the reader part by part and against the old one (`test/parts.test.ts`), the source with
   answers that are held back one by one.
2. The page in a browser: each part, in any order, each one failing, a click while one is missing, and what moves.
3. Requests and KB, old against new, on a board as large as the one that was measured (`test/requests.test.ts`).

## Acceptance criteria

- `npm run check` passes with the network switched off.
- `npm test` prints requests and KB before the first table, before a release can be picked, and in total.
- With everything opened, the board is the same as the old reader's over at least 500 random histories.
- Never more requests in total than before for somebody who opens everything on the large board, and at most 10 a minute. It does
  not hold for 30 apps in one repository ([numbers](../design.md#requests-reloads-and-several-tabs)).
- No new entry in the browser's storage.
