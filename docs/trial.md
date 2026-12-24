# The first trial

For whoever starts the release workflow from the board for the first time. **If a box stays empty, do not go on:** note
what you saw, and [stop](#stop). In another organization, begin at the top again. Names of customers, repositories and
hosts stay out of this page, of pull requests here and of every screenshot. Never share a recording of the browser's
network: your token is in it.

## Before you start

- [ ] The page is online ([hosting](hosting.md)). An owner of the organization [installed](github-app.md#3-install-it) the
  App for signing in, `releaseship` or your own, on the chosen repositories only.
- [ ] The workflow passes the [checklist](requirements.md#checklist). GitHub has to know it: its file is on the
  **default branch**, or it ran once on the trial branch, for example through a `push` trigger whose jobs are skipped. A GitHub environment that it uses allows the branch of the trial.
- [ ] `.github/releaseship.json` ([fields](configuration.md)) is in the same repository, with `"dryRun": true` and a file
  for `blocked` versions.
- [ ] You may write to that repository. Somebody who can use Argo CD is there.

## 1. The dry run: nothing is deployed

The board only **asks** for a dry run, and the workflow has to obey. So try the workflow alone first.

1. In GitHub, under **Actions**: **Run workflow** on the branch from the file, with `dry_run` **ticked**, any `app`, and
   `several` as `app@version`. Once with a version that is good on test, once with one that failed or never was there.
   - [ ] Only the job `plan` ran. It accepts the first, and refuses the second with "Refused: …".
   - [ ] No file with versions or blocked versions has a new commit.
2. Open `https://<address>/?board=owner/name`, with `&branch=…` if the file is on a trial branch, and sign in. With single
   sign-on, open `https://github.com/orgs/<organization>/sso` first.
   - [ ] Your name, the repository and "Trial: nothing is deployed" are on every page.
   - [ ] Five apps, also from private repositories, say the same as Git and Argo CD: version, result, blocked versions.
3. Tick two apps under "Ready for Production", choose **In this order**, and click **Approve and deploy 2 apps** once.
   Do not reload.
   - [ ] Soon: "Trial: the workflow accepted the list, and nothing was deployed." There is no new commit.
   - [ ] **Open the run in GitHub** leads to one new run, not two. Its name starts with "Show" and has both apps in your
     order. GitHub names **you** as the one who started it.
4. On the page of an app that had an earlier version: **Roll back…**, keep the block, write a reason, and send it.
   - [ ] The same is true again, for this one app.
5. Put a list in order in Safari, by touch, and with a screen reader. Do not approve it.
   - [ ] It worked each time.

## 2. The switch: from now on it is real

- [ ] Every box above is ticked, and a person decides to go on. This is a step of its own, never part of another change.
- [ ] One app is chosen that nobody misses for an hour, with a new version that has no database migration. Every other app
  in the file has `"target": null`, because the switch counts for all of them and for everybody who may write.
- [ ] The person who decided takes `"dryRun": true` out, in one commit on the branch from the address.
- [ ] After a minute or two "Trial: nothing is deployed" is gone from the page.

## 3. One small app, for real

1. **Forward:** tick the app and approve, once.
   - [ ] The name of the run starts with "Release", and the app's production file has one new commit.
   - [ ] Argo CD syncs only this app. Then the page says "Runs on Production", without a reload.
2. **Back, with a block:** roll the app back to the version from before, with a reason.
   - [ ] The old version runs. The other one shows "Blocked" and your reason, on the page and in the file.
3. **The end:** put `"dryRun": true` back until somebody decides that the board may be used for production.

## Stop

- **No answer, or "Not known how it went":** do not click again. Look under Actions in GitHub whether there is a run.
- **A run:** open it there and press **Cancel workflow**. What is already in Git still goes out, so roll it back. What did
  not start is in your list again: take it out.
- **Back without the page:** **Run workflow** in GitHub, with `action` set to "the previous version".
- **A sync that hangs:** press **Terminate** in Argo CD. A rollback waits behind it.
- **The board:** put `"dryRun": true` back. To shut it out at once, an owner suspends the App for signing in, in the
  settings of the organization under GitHub Apps. Not the other App: it reports the results.

## What is new here

The page's code has read a real board and the runs of a real workflow. **Nobody has seen yet:** the sign-in at the real
GitHub, the answer to a start, and a job that really releases. Note the date of each part, and the exact words where a box
stayed empty.
