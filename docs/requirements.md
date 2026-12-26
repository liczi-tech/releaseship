# What your CI/CD needs

ReleaseShip is an overlay. It starts a workflow you already have and shows what GitHub already knows. If
the page is down, the same people release with the same workflow and its **Run workflow** button. So most of
the work is in your pipeline, and it is useful without the board.

This list comes from building such a workflow and trying it on GitHub with Argo CD 3.5.2 on a throwaway
cluster, with failing and hanging migrations and pods that never get ready. "Seen" marks what went wrong
without the setting. It covers the `pin` target; a `tag` app needs only parts 1 and 4.

**You do not have to write it.** [examples/harbor-shop](../examples/harbor-shop/README.md) is a repository to copy, and the script in it is an
[action](../release/action.yml) that does everything in part 2. A rule that only your project has is a program of its own that the action asks. This page says what a
workflow of your own has to do.

## Checklist

- [ ] An image is built once per commit and pinned by tag **and** digest.
- [ ] Every app has its own version file per environment and its own Argo CD Application.
- [ ] Test deploys by itself after a merge.
- [ ] Production Applications sync by themselves, without `prune`, `selfHeal` and retries.
- [ ] One workflow releases, rolls back, blocks and keeps the order. A person can start it by hand.
- [ ] The workflow, not the board, refuses a version that did not run on test.
- [ ] Argo CD reports every result to GitHub as a commit status.
- [ ] The key that writes to Git and the key that writes statuses are two different ones.

## 1. Images and versions

- **The tag names a commit**, for example `sha-<40 characters>`. Without it the board cannot show changes.
- **Tag and digest move together.** A tag can be overwritten, a digest cannot. When you add a second tag with `docker buildx imagetools create`, give it
  `--prefer-index=false`. Seen: without it an image that has no index gets another digest.
- **The version is a line in Git**, one file per app and environment. The history of that file is the release
  history, so there is no database.

## 2. The workflow

The board starts it with `workflow_dispatch` and these inputs. The names are the contract.

| Input | Meaning |
| --- | --- |
| `several` | `app@version, app@version`, in order. The board always sends it, also for one app, so what was approved goes out even if test moved on |
| `in_order` | each app waits until the one before runs |
| `seen` | `app@version` for every app of the list, in any order: what production ran when the person looked. A tag that names no commit comes whole and without quotes. If it runs another version at the click, refuse the whole list, unless it already runs the version asked for. Empty when a person starts it in GitHub |
| `block` | a reason; the version production leaves is refused from then on. It belongs to the whole call and not to an app in the list, so refuse it together with more than one app |
| `app`, `action`, `version` | for a person in GitHub: one app from a list, "what test runs" / "the previous version" / "this version". Ignore them when `several` is set. GitHub refuses a start without a required input, so the board sends `app` with the first app of its list, and that app has to be one of the choices |
| `environment` | only when the target in the file of the board names [`environments`](configuration.md#more-than-one-environment): the id of the one to release to, such as `stage`. The board never sends it otherwise, because GitHub refuses an input that a workflow does not declare |
| `dry_run` | show the plan and stop: no job of an app may run. The board only asks for it. If such a job ran anyway, the page says so |

How it should behave:

- **Choose versions once, at the click** (the commit in `GITHUB_SHA`). A slow queue or a re-run must not pick a
  newer one. If production changed since the click, refuse. Look again at every attempt to push: this is the only
  thing that stops two people who start at the same moment.
- **Put the list into the name of the run:**
  `run-name: "${{ inputs.dry_run && 'Show' || 'Release' }} ${{ inputs.several || inputs.app }}"`. Then the board knows at
  once what a release contains that somebody else started, and that a run named "Show" deploys nothing. Without it, it
  waits for the names of the jobs, and one more start of any app has to wait too.
- **Name the jobs so that the board can read them:** `plan` checks the list, and each other job has the id of its app as
  its name. Any other job is ignored, so an app cannot be called `plan`.
- **Say why you refuse:** each reason as its own line `::error::Refused: …` in the job `plan`. GitHub keeps at most 10
  such lines per step, so write no more. The board shows them as they are. Without them it only links to the job. The same
  works in the job of an app, for example `::error::checkout FAILED: …` or `::error::checkout is UNKNOWN: …`.
- **Say when the script itself broke:** `::error::BROKEN: …`. In the job `plan` nothing was released. In the job of an app
  nobody knows, so the board shows that app as unknown, whatever else is reported.
- **Treat every input as hostile.** Whoever may start the workflow can put anything into it, also without the board.
  Pass inputs to a script through `env:`, never as `${{ }}` inside `run:`, because GitHub pastes the text into the
  script
  ([why](https://docs.github.com/en/actions/reference/security/secure-use#good-practices-for-mitigating-script-injection-attacks)).
  Then check the form of each. This job may push to the branch that production follows.
- **Check the whole list before writing anything.** A typo in the third app must not appear after two went out.
- **One job per app.** Each has its own line and result, an order is `max-parallel: 1` with `fail-fast`, and
  "Re-run failed jobs" goes on where the list stopped. A GitHub App token lives one hour, which a long list in
  one job can outlast.
- **No `concurrency` group.** By default GitHub
  [cancels a waiting run](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
  when the next one comes, so an approved release would vanish. With `queue: max` a rollback would queue behind the
  release it should undo.
- **What was taken back since the click does not go out.** The version of now is not enough to see it: after A, B and back to A it looks unchanged. Look at every commit since the
  click, or "Re-run failed jobs" brings B back after a rollback.
- **Push again when `main` has moved.** Every test deployment is a commit, so it moves all day.
- **"Already there" is not success.** Look up the result of the commit that asked for this version. If it
  failed, write a new commit into the app's folder: Argo CD tries a failed revision only once.
- **"The previous version" works like undo.** After A, B, back to A, then C, it is A. "The newest other version"
  would bring back B, the broken one.
- **No answer is not success either.** End as unknown and say so.
- **Poll with one GraphQL query** for the last commits and their statuses. `GITHUB_TOKEN` has 1,000 requests an
  hour for the whole repository.

### When versions get a number

Only for a board with [`release`](configuration.md#versions-with-a-number). Two workflows share the work: the release workflow of the app makes the number, and the workflow above lets only versions with one through.

**The release workflow** is a file in the repository of the app, on its default branch. The board starts it with two inputs, `app` and `sha`, the whole commit. What else it does is up to you.

```yaml
name: Release
run-name: "Release ${{ inputs.app }}@${{ inputs.sha }}"
on:
  workflow_dispatch:
    inputs:
      app: { type: choice, options: [checkout, catalog], required: true }
      sha: { type: string, required: true }
```

- **The name of the run is part of the contract.** From it the board knows that somebody else is releasing this version, and does not start a second release.
  The deployment finds a release that failed by it too.
- **The tag goes on exactly `sha`,** with the `tagPrefix` of the app: `checkout-v1.5.0`. A release that first makes a commit of its own, for example with a changelog, and tags that one, gives no number to the version that ran on test.
- **The tag in Git comes last,** after the number was added to the image. The deployment waits for it.
- **Build nothing.** The image of this commit gets the number as a second tag, so its digest stays the same.
- **Started twice for one commit, it makes one number:** look for a tag on `sha` first, and end well when there is one.
- **One run must not cancel another one.** A `concurrency` group needs the app and the commit in its name.
- `sha` is text from outside: pass it through `env:`, and check that it has 40 characters, 0 to 9 and a to f, and is on the default branch.

**The workflow that deploys** gets one more check, in the job of the app and before it writes. The board starts both workflows at the same moment.

- Read `release` and `tagPrefix` from the file of the board. An environment before `release.before`, an app with `"release": null` and a version that ran in this environment before need no number.
- Wait until a tag of the right form is on this commit, only as long as your release takes.
- When the time is up, or the release run of this commit ended without a tag: `::error::Refused: …`, and write nothing.
- It needs to read the repository of the app. It does not start the release, and it makes no tag.
- It writes the commit **and the digest** into Git, never the number.

### More than one environment

Only for a target with [`environments`](configuration.md#more-than-one-environment). One run releases to one environment.

```yaml
run-name: "${{ inputs.dry_run && 'Show' || 'Release' }} ${{ inputs.several || inputs.app }}: ${{ inputs.environment }}"
```

- **The name of the run ends with the environment.** From it the board knows where the run of somebody else goes. Without it nobody can tell, and until the run ends the board starts only rollbacks of its apps.
- **Refuse an environment that is missing or not in your list.** Never fall back to production.
- Where this page says "production", it is the environment of the run: `seen` is what that one ran, and the version is written into its file. Where it says "test", it is the environment **of this app** before it.
- The result is the status `argocd/<environment>/<app>`. What [Argo CD](#3-argo-cd) needs on production, it needs on every environment that is released to.
- A blocked version is refused for every environment.

**An order needs one target.** Apps released by different workflows cannot wait for each other.

## 3. Argo CD

On every production Application the workflow releases:

```yaml
metadata:
  annotations:
    argocd.argoproj.io/manifest-generate-paths: .
    notifications.argoproj.io/subscribe.release-running.github: ""
    notifications.argoproj.io/subscribe.release-done.github: ""
    notifications.argoproj.io/subscribe.release-failed.github: ""
spec:
  syncPolicy:
    automated: {}
    retry:
      limit: 0
```

| Setting | Without it |
| --- | --- |
| `automated` | a person has to sync, and the run waits for them |
| `manifest-generate-paths` | seen: every later commit in the repository ran a failed migration again |
| `retry.limit: 0` | Argo CD repeats a failed sync, and the migration in it, up to five times |
| no `prune`, no `selfHeal` | a mistaken commit deletes production, or undoes a manual fix in an incident |

If Kustomize generates ConfigMaps, old ones stay behind. Seen: they keep the app `OutOfSync` for good, and then
case 3 in the next part never reports. Annotate them with `argocd.argoproj.io/compare-options: IgnoreExtraneous`
(`generatorOptions`), and remove those from before that change once by hand.

Before you switch an app to automatic sync, make sure it is `Synced`. Whatever was waiting goes out at once.

## 4. Results in GitHub

The board and the workflow both read the commit status `argocd/<environment>/<app>`. Argo CD Notifications
writes it. The runner then needs no access to the cluster.

Use a **separate GitHub App** with "Commit statuses: read and write" and nothing else. Its key lives in the
cluster; the key that can push to `main` must not. How to set it up, mostly from a terminal:
[github-app.md](github-app.md).

Four cases a simple "on sync succeeded" misses:

1. **While a sync starts, its revision is not known yet.** Seen: the status went to `/statuses/<no value>`. Use
   `{{with .app.status.operationState.syncResult}}{{.revision}}{{else}}{{.app.status.operationState.operation.sync.revision}}{{end}}`.
2. **Right after a sync, health still describes the old pods.** Seen: success 0.12 s after "syncing". Wait 15
   seconds after `finishedAt`.
3. **Going back after a failed migration syncs nothing**, because the cluster never left the old version. Seen:
   the run waited until its time was up. Report success for `status.sync.revision` when the last operation failed
   but the app is `Synced` and `Healthy` at another revision.
4. **A broken app released again has nothing to sync.** Report `Degraded` for `status.sync.revision` too.

Argo CD syncs whatever `main` is at that moment, so a result can sit on a later commit than the release. Count it
if the app's version file did not change in between.

**Which result of test lets a version out:** of all the times when test asked for exactly this version, tag and digest, the
newest result counts. Only `success` lets it through; anything else does not, and neither does no result at all. A result
belongs to a version only while test asked for it. So a version that test confirmed does not need a second result when the next
one failed before it touched the cluster and Git went back: case 3 may never report there. The board follows the same rule. It
still shows the state of test as not known, and says when the result that counts was reported. The board looks less
closely in two places, and there only the workflow refuses: it does not notice when the digest changes while the tag stays and no
other version comes in between, and for a version that test has left it compares the tag and not the digest.

## 5. Access

| Who | Needs |
| --- | --- |
| The workflow | an identity that may push to `main` past the branch rules, in an environment only `main` can use |
| Argo CD | read access to the repository, and the App for statuses |
| A person | write access to the repository, which is also what "Run workflow" asks for |
| The board | the person's own token: read contents, statuses, checks and Actions, start workflows. With `release` also in the repositories of the apps, so the App has to be installed there |

GitHub creates an environment that a workflow names, without any protection, if it does not exist. Create it
first. Required reviewers on private repositories depend on your GitHub plan.

## What GitHub cannot do

**End a sync that hangs.** Argo CD runs one sync per app, so a rollback waits behind a migration that never ends.
Somebody has to press Terminate in Argo CD. The run should say exactly that. Give migration jobs a deadline you can
live with (`activeDeadlineSeconds`).

**Undo a migration.** The old version has to work with the new schema.

## How long it takes

Argo CD looks at Git every 2 to 3 minutes by default. One release took 2 minutes from commit to result, plus the
wait for a runner. An ordered list adds that up per app. A webhook to Argo CD removes most of it, if GitHub can
reach it.
