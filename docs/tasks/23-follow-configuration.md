# 23 Follow configuration: has what was merged reached the cluster?

Depends on: 18. Merged after [19](19-demo.md); can run beside [20](20-live-environments.md) and 22b, because its rules, its reading and its table are files of their own.

## Goal

A team merges a change of configuration, Argo CD deploys it by itself, and the board says whether it arrived: **arrived, on its way, failed, or never confirmed**, since when, and which changes wait.
There is nothing to release. A board without the new field, its file, requests and texts stay as they are.

## What is true today

- A version is the tag of an image in one file. Configuration has none: its version is the last commit that touched its folders.
- **A board with one environment is refused** ("needs at least two entries"), and the rules, the reading and the matrix all begin with the last environment. So this does not become an app with a special version.
- Argo CD Notifications, as [requirements.md](../requirements.md#4-results-in-github) describes it, reports only commits that Argo CD synced. A comment in a folder syncs nothing, so it would wait for ever.
- A page that does not know a field at the top of the file refuses the file. So nobody can see half of this by accident.

## The file

```json
{
  "version": 1,
  "title": "Harbor Shop platform",
  "follow": [
    { "id": "postgres", "name": "Postgres", "repo": "harbor-shop/platform", "paths": ["k8s/postgres"], "status": "argocd/platform/postgres" },
    { "id": "runners", "name": "CI runners", "repo": "harbor-shop/platform", "paths": ["compose"], "by": "by hand" }
  ]
}
```

- `paths`: folders or files. `branch`: optional, `main` when missing. `status`: the name of the commit status that says how it went.
- **Without `status` nobody reports.** The row shows the newest change and that this page cannot tell whether it is deployed. `by` says in a few words who brings it there. This is for what stands in the same repository and is not deployed by Argo CD.
- With `follow`, a file may leave out `environments`, `targets` and `apps`, all three or none. With them, the board has both tables.
- Limits: 50 entries, 20 paths each and 200 in the file together with those of the apps, the same owner, ids unlike each other and those of the apps. Schema, `validateConfig` and `docs/configuration.md` get it.

## What Argo CD has to report

**`Synced` at a commit means that this commit and all before it are there.** So the notifier sends `success` for `status.sync.revision` whenever the app is `Synced` and `Healthy`, once for every commit, also when it changed nothing. `docs/requirements.md` gets a part "Configuration that Argo CD deploys by itself" with this, and:

- an Application with several sources has `revisions`, in the order of its sources, and the one of this repository has to be picked;
- `failure` goes to the commit of the sync that failed, or to `status.sync.revision` when the app is `Synced` and `Degraded`;
- manifests that do not render have no commit in the status of the app, so **nothing can be reported**. The board shows them as not confirmed;
- a result that GitHub did not take is not sent again before the next commit. So "no news" is never written as "not deployed".

These statuses need names of their own. The ones for releases stay as they are.

## The rule (`src/model.ts`)

Words: **newest** is the last commit that touches the paths. **Confirmed** is the newest commit of the branch with `success`. A change **waits** when the history of the paths at the confirmed commit does not have it. **Last word** is the newest result by time.
The time of now is `readAt` of the snapshot: the model has no clock.

| First that fits | State | Mark | Words |
| --- | --- | --- | --- |
| no `status` in the file | not followed | grey | "Nobody reports this here" and `by` |
| GitHub did not give it, or no result in the last 100 commits | unknown | grey | "Could not be read", "No result reported" |
| last word is `failure` or `error` | failed | red | "Failed", and what Argo CD said |
| last word is `pending`, for less than 2 hours | on its way | moving | "Argo CD deploys it, for 3 min" |
| nothing waits, and the last word is `success` | arrived | green | "Arrived" |
| something waits, all of it for less than 15 minutes | on its way | moving | "Merged 4 min ago" |
| otherwise | not confirmed | amber | "Not confirmed for 3 hours. Look in Argo CD" |

- 15 minutes: Argo CD looks every 2 to 3 minutes, and a result comes up to 75 seconds after the app is ready. 2 hours: with ten retries a sync can take more than one.
- **Amber and not red**, because nobody knows why there is no news, and the old configuration most likely still runs.
- **Since when:** the date of the first commit on the main line of the branch that has the change. With a merge commit that is the merge and not the older commit in it. Not known: no time is shown.
- Results are never put together from several apps: a repository has no state of its own.

## Reading (`src/github/follow.ts`)

One request for each repository and branch: the last 100 commits with their statuses (`context state description createdAt`) and parents, and for each path its last 30 commits. A second one asks for the same paths at the confirmed commits, and is kept, because it never changes.
Tried on a real repository with 14 paths and 87 commits: each costs 1 point, and `git log` agreed on what waits.

- **A board with only `follow` never calls `openBoard`** and needs no environment. A board with both reads both side by side, and a failure of one does not empty the other.
- When 30 commits of a path all wait: "30 or more".
- `description` is a text from outside: shown as text, one line, at most 140 characters.

```ts
export interface Commit { oid: string; title: string; by: string; at: string }
export interface Followed {
  state: 'arrived' | 'on-its-way' | 'failed' | 'not-confirmed' | 'unknown' | 'not-followed';
  newest: Commit | null; /** Newest first. null: cannot be told. */ waiting: Commit[] | null; since: string | null; says: string | null; unread?: Unread;
}
// Snapshot, missing without `follow`:
follow?: { of: Record<string, Followed>; /** Of the commits read, those that touch no path of the file. */ loose: Commit[] };
```

## The screen (`src/ui/Follow.tsx`)

A table "Follows Git": app, state, newest change (its first line, who, when), what waits. What needs a look stands first, then the order of the file. A row opens and lists the changes that wait, each with its link to GitHub; when none waits, the newest one.

- **Where a button would be there is a sentence:** "Argo CD deploys these by itself. There is nothing to start here." A board with only this table has no list, no "Release to" and no Deployments.
- **Nothing on the page says that all is well.** No "everything deployed", no green total. Above the table: "3 need a look", or nothing.
- **What the board does not see** stands under the table, always: "This page knows only the folders in its file. 2 of the last 100 commits touch none of them", which opens the list. A commit that touches several rows stands in each of them. So a merge that changes both a manifest and a script for the runners
  is "Arrived" in one row and "Nobody reports this here" in the other.

## Steps, test first

1. The file: `follow` alone, with apps, half of the three fields, the limits. Files of today give the same answers.
2. The rule, a test for each line of the table and each limit of time.
3. Reading on the fake GitHub. Then the table, then the documents.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- For a board without `follow`: no new request, and `same-board.test.ts` and the browser tests keep their expectations.
- Tests by name: a comment in a folder that syncs nothing; a change and its revert; a merge commit with an older change in it; `success` on a later commit; a failure after a success on the same commit; a failure, then a commit that touches nothing here; `pending` that never ends; no result at all; a commit that is in two
  rows; a commit in none; a file moved out of the folder; 31 changes that wait; two branches; GitHub gives only a part.
- **Nothing unknown is green:** a test puts every other state and every gap into the table and finds no green mark and no "Arrived".
- In a browser: a merge goes from "Merged just now" to "Arrived", and one that Argo CD never mentions becomes amber after 15 minutes of played time. Keyboard, screen reader, 360 px, light and dark.
- **To look at:** the table with all six states.

## Not in this task

Starting a sync, a place in the demo, several environments in one row, results of other tools such as Terraform (they would need only a commit status of their own), and changes that somebody made in the cluster by hand.
