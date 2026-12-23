# 09 Fewer requests for the first read

Depends on: 06. Can run beside 04: this task changes `src/github/read.ts`, 04 adds new files next to it.

## Goal

Opening or reloading a large board costs a small part of the person's hourly allowance. What the board shows stays
the same, letter by letter.

## Why

The page forgets what it read when it is reloaded, and there is no server that remembers. GitHub allows
[5,000 REST requests](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) and
[5,000 GraphQL points](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api)
an hour **per person**, shared with `gh` and every other App they use. Measured on the fake GitHub with 30 apps of
30 versions in one repository:

| Asks for | Today | After this task |
| --- | --- | --- |
| versions and results | 8 | 8 |
| the commits behind the versions | 18 | 0 |
| comparing two versions, REST | 870 | 0 |
| the paths of the apps | 180 | 6 without merge commits, 180 with |
| the history of the code | 0 | 9 |
| **first read** | **1,076** | **about 25, or 200 with merge commits** |
| every later read | 8 | 8 |

Today the sixth reload within an hour is refused, also for the release that somebody wants to roll back.

## Contract

### A range from the history

Ask for the history of the code repository once: `HEAD`, 100 commits per request, with `oid`, `committedDate`,
`messageHeadline`, the author and `parents(first: 10)`. Stop when every version of that repository was seen, at the
latest after 10 requests. One request costs 1 point.

What a release adds is then a question to the graph in memory: every commit that can be reached from the newer
version and not from the older one.

- The newer version is built on the older one only if the older one can be reached from it. Otherwise `changes` is
  `null`, as today.
- **Only a whole answer counts.** If the walk reaches a parent that was not read, or a version is not in the
  history, ask GitHub to compare those two, as today. Never show a range that may be missing a commit.
- More than 100 commits between two versions stay "cannot be told", as today.

### Paths

Today every release asks for the history of its paths from its own commit, because a later merge can hide a commit.
Without a merge commit between two releases nothing can be hidden. So ask from the newest release, and ask again
from an older one only if a merge commit lies in between.

### Staying below the limit

- The client reports `x-ratelimit-remaining` of both counters. GitHub lets a page read these headers.
- Below 1,000 left of either, the board reads every 5 minutes instead of every minute and says so. A person who asks
  for a read, and a start, still get it.
- A hidden tab reads nothing, as today.

## Steps, test first

1. `test/read.test.ts`: count the requests by kind for 30 apps of 30 versions, without and with merge commits. See
   the numbers of today.
2. A test that builds random histories with merges, side branches and equal times, reads each board in the old and
   the new way, and compares the two snapshots. Keep the old way in the test only.
3. The graph, then the paths, then the limit.
4. Cases of their own: a version that is not on the default branch; a history longer than 10 requests; a commit
   whose parent was not read; two roots; GitHub answers a part of a request.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- `npm test` prints the counts: at most 40 requests for the first read without merge commits, 250 with, no REST
  request in either, 8 for the next one.
- The comparison of step 2 runs over at least 500 histories with a fixed seed.
- `git diff <merge of 06> --stat -- src/ui src/contract.ts` is empty, except for the sentence about the limit.

## Not in this task

Keeping answers in the browser across a reload. It would leave the commits of customers on the disk, and with these
numbers it is not needed.
