# 14 How far a release is

Depends on: 05, 13. Asked for by the owner on 25 December 2026: "Great will be to see that something is running and
progressing."

## Goal

After a click on deploy a person sees a bar, what happens now, how long it has taken, and one link to GitHub. No part of
the bar is full before something proved it.

## Measured on a real release, 25 December 2026

| Time | What | Where it can be read |
| --- | --- | --- |
| 00:14:11 | the run exists | run `queued` |
| about 1 minute | job `plan`, then the job of the app | the jobs of the run |
| 00:15:50 | the version is written to Git | a commit that changes the version file on the branch |
| 00:18:21 | Argo CD syncs | commit status `argocd/<env>/<app>` `pending` on that commit |
| 00:19:16 | healthy | the same status, `success` |
| 00:19:36 | the run ended | run `completed` |

- The job of the app has one long step for almost the whole time, so its steps show no progress. Git and the commit status do.
- 2.5 minutes pass between Git and Argo CD without any news. That is normal, and the page says so.
- The log of a job that still runs cannot be read: GitHub answers with an address that says 404 until the job ends.

## The five parts

| Part | Words while it is the present one | It is full when |
| --- | --- | --- |
| Requested | "Checking and requesting…" | GitHub gave the number of the run |
| Pipeline checks | "Pipeline checks" | the job `plan` ended well, or the job of the app began |
| Written to Git | "The workflow is working on it. Nothing new in Git yet", or "Waits for Catalog" | the job of the app began, and Git asks for this version since this try of the run began |
| Argo CD deploys | "Argo CD deploys", and "No news yet. A few minutes are normal." until the first status | Argo CD reported `success` for this version since then |
| Healthy | "Healthy, and the workflow is ending" | the run ended too: "Healthy after 5 min 5 s" |

A trial has three: Requested, Pipeline checks, "Nothing was deployed". The last one is full when the run ended, `plan` was good
and no job of an app ran.

## Rules

- **Time proves nothing.** The end of the job proves nothing either: a job that ends well without a reported result reads "Argo CD
  reported nothing for this version since it began".
- **A result belongs to one try of one run.** It counts when Argo CD reported it after the try began, for a version that Git asked for
  before the job ended. What Git gets later is another release.
- **The bar never goes back** within one try, whatever order the answers come in. When Argo CD syncs again after a good result, the bar stays
  and the words change.
- **A second try begins again** and says "Try 2". An app that was good in the first try keeps its result. While GitHub still lists the
  jobs of the try before, they are not counted.
- **The time** runs in the page from the click, or from the start of the run when somebody else started it. A clock that is behind shows no
  time. How long it took is told by the clocks of GitHub alone.
- **The link** goes to the job of the app once there is one, before that to the run.
- **At most 3 requests every 10 seconds** for one run, every 30 seconds with few left, none when nobody looks
  ([numbers](../design.md#how-far-a-release-is)).
- **A screen reader** hears each new part once, a failure, and a good result that is taken back. Never the time.
- **Nothing is decided from the bar.** What may start comes from the same facts as before.

## Contract

- `RunItem.part` (0 to 4) takes the place of `phase`: the present part, or the one where it stopped.
- `RunItem.result`: the newest result that Argo CD reported for this version in this try. Only `done` may be called healthy.
- `RunItem.took`: from the start of the run to the good result, when somebody can tell.
- `Run.since` and `Run.attempt`: from when the time counts, and which try it is.
- `Deployment.reportedAt`: when its newest result was reported.

## Steps, test first

1. The fake GitHub plays each step of Argo CD apart (`slow`), and never reports (`silent`).
2. The reader with a played clock (`test/progress.test.ts`): the measured table, answers late and out of order, each way to end.
3. The page in a browser at 1280 and 360 px, light and dark, from the click to the end.
4. A fresh reviewer who tries to make the bar say "Healthy" when it is not.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- The measured release, played step by step, shows each part when it is proved and not before.
- `npm test` prints what a release of 6 minutes costs.
- No new address in the security headers, and no new right of the App.

## Not in this task

Jobs, steps and logs in the page ([decision 37](../decisions.md)).
