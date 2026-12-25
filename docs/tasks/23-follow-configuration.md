# 23 Follow configuration: has what was merged reached the cluster?

Depends on: 18. Merged after [19](19-demo.md); can run beside [20](20-live-environments.md) and 22b, because its rules, its reading and its table are files of their own.

## Goal

A team merges a change of configuration, Argo CD deploys it by itself, and the board says whether it arrived: **arrived, on its way, failed, or never confirmed**, since when, and which changes wait.
There is nothing to release. A board without the new field, its file, requests and texts stay as they are.

## Added by the owner on 25 December 2026

One row for each app, with **Test and Production side by side**. Each of them says which version runs, and whether it was synced or a sync is missing:

| App | Test | Production |
| --- | --- | --- |
| Grafana | 12.4.1, synced 2 days ago | 12.3.0, **sync missing** for 3 hours: 2 changes, gets 12.4.1 |
| Homepage | 2.5.0, synced today | 2.5.0, synced today |
| Postgres | 18.7, synced 5 days ago | 18.7, **sync failed** 10 min ago |

The versions are invented. This part stands above what was written before: where the two differ, this one counts.

**Two parts, each a pull request.** The owner wants to see first whether a sync is needed, also on a small platform with one cluster:

- **23a, is a sync missing, and which version:** the table, the rules and the reading below, with `places`, `"sync": "by hand"` and the version from Git (point 2). It works with what a notifier reports today: `success`, `failure`, `pending`.
- **23b, what runs by the word of Argo CD, and `OutOfSync`:** the second half of point 2, point 4, and the first line of the table in point 3. It needs a change in the notifier first.

Until 23b, "sync missing" is what follows from Git: a change waits and nobody confirmed it. With `"sync": "by hand"` it says "Sync missing" at once, without one "Not confirmed" after 15 minutes.

**What 23a has to be good at.** The first real board has one place, "Homelab", with eight apps, and nothing else: no `environments`, `targets` or `apps`. All eight sync by themselves, so a missing sync is the exception that has to stand out.

- **The answer first:** one sentence above the table, "2 need a sync" or "Nothing waits for a sync in the 8 apps that report", never "all is deployed". Then the table by name, each state with a mark and a word.
- **Nothing unknown is green:** an app without `status`, a repository that did not answer, a result that never came.
- **The time of a result is not the time of a sync.** The notifier reports every commit, also one that changed nothing for the app. So 23a says "In the cluster" with the newest change of this app and its date. The time of the last sync comes with 23b.
- **The link of a row** is the `targetURL` of the status. It comes from outside: only `https:`, shown with its host, `rel="noreferrer"`. An address in a private network is normal, and the page does not call it.
- The list of boards on the first page finds such a file and does not call it broken.
- A board without `follow` stays as it is, also in the number of requests.
- **Order:** rules and reading, then the screen on two fixture boards that open by an address without GitHub, one place and two places. The owner looks at it, and only then the long browser tests.

**1. Places.** An entry may have `places` instead of `paths`, `branch`, `status` and `by`. Each place has these fields for itself, and a `name`. Two entries with the same names of places share the columns, at most 5. Without `places` an entry is as below, with one column "State".

```json
{ "id": "grafana", "name": "Grafana", "repo": "harbor-shop/platform", "image": "grafana/grafana",
  "places": [
    { "name": "Test", "paths": ["k8s/test/monitoring"], "version": { "file": "k8s/test/monitoring/versions.yaml", "key": "grafana" },
      "status": "argocd/follow/test/monitoring" },
    { "name": "Production", "paths": ["k8s/prod/monitoring"], "version": { "file": "k8s/prod/monitoring/versions.yaml", "key": "grafana" },
      "status": "argocd/follow/prod/monitoring", "sync": "by hand" } ] }
```

**2. Every version is written in Git, and Argo CD confirms it.** Decided by the owner on 25 December 2026: "everything has to be described explicitly". A version that only follows from the version of a chart does not count as written.

- `version` names a file and a key in each place: `"version": { "file": "k8s/prod/monitoring/versions.yaml", "key": "grafana" }`. An entry that shows a version needs it. Without it the page says "version not written in Git", as something to repair, and never guesses.
- **What runs** is this key at the newest commit that Argo CD confirmed. **What a sync brings** is the key on the branch. Both come from Git, so 23a can show them: "12.3.0, sync missing, gets 12.4.1".
- **From 23b Argo CD also reports the tag of the running image** (`status.summary.images` of the Application). `image` says which one this row means. If it differs from Git, the row says both: "Git says 12.4.1, 12.3.0 runs", amber. During a rollout two tags are normal.
- A tag is shown without `v` in front and without a suffix of the build: `18.7-standard-trixie` is 18.7, and the whole tag is in the title. No tag, only a digest: its first 7 characters.
- Test and Production with different versions are normal. The page says "behind Test" in quiet words and never as a fault.
- **The file must not become a second truth.** The check of the platform repository renders each app and refuses a version that differs from the render or is missing. The example of task 08 gets such a file and such a check. ReleaseShip only reads it.

**3. Sync by hand.** The rules below take for granted that Argo CD syncs by itself. With `"sync": "by hand"` a merged change waits for a person, and that is not "not confirmed":

| First that fits, after "failed" | State | Mark | Words |
| --- | --- | --- | --- |
| Argo CD reported `OutOfSync` | sync missing | amber | "Sync missing for 3 hours, 2 changes" and the link to Argo CD, when the file has one |
| something waits, and Argo CD said nothing yet, for less than 15 minutes | on its way | moving | "Merged 4 min ago" |
| something waits, and still no word | not confirmed | amber | as below |

`OutOfSync` without a change that waits means that the cluster differs from Git: "Differs from Git", also amber. For an app that syncs by itself `OutOfSync` for more than 15 minutes is shown in the same way.

**4. What Argo CD has to report in addition,** in the description of the commit status, which takes 140 characters:

```text
state=OutOfSync health=Healthy synced=2026-12-23T09:14Z images=grafana:12.3.0,prometheus:v3.8.0
```

- `pending` for `OutOfSync`, `success` for `Synced` and `Healthy`, `failure` as below. `synced` is the end of the last sync that worked, so "synced 2 days ago" is not the time of the last commit.
- **Once for each commit is not enough.** Differs, is synced by hand, and is well again: all on one commit. So the notifier's `oncePer` needs the commit, the state and the end of the last sync. Not tried yet: prove it on a cluster before anything is built on it.
- Images do not fit in 140 characters: only those that the file asks for, named in an annotation of the Application.
- Text that has not this form is shown as it is, as before.
- Every report is a status on a commit. GitHub takes at most 1000 for one commit and name, and each costs a request of the App. Count it for 30 Applications before it is switched on for all.

**5. The page starts no sync.** It links to Argo CD. Not in this task: a button for it.

**More tests by name:** test synced and production waits; a sync by hand on the same commit; differs from Git without a change; two versions during a rollout; an image that is not in the report; no `version` in the file; a key that the file does not have; Git and Argo CD name different versions; two rows on one status; a description that somebody else wrote; one place without `status`; more than 5 names of places.

**To look at:** the table above with three apps and both places, at 1280, 640 and 360 px. Rows are sorted by name like the apps, and "needs a look" is a filter.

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

A table "Follows Git": app, state, newest change (its first line, who, when), what waits. Sorted by name (decided by the owner for all lists). A row opens and lists the changes that wait, each with its link to GitHub; when none waits, the newest one.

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

Starting a sync, a place in the demo, metrics such as disk space or the lag of a queue, results of other tools such as Terraform (they would need only a commit status of their own), and changes that somebody made in the cluster by hand.
