# The first trial

A checklist for whoever starts the release workflow from the board for the first time: a dry run, the switch, then one
small app for real. **If a box stays empty, do not go on:** note what you saw, and [stop](#stop). In another organization
begin at the top again. Names of customers, repositories and hosts stay out of this page, of pull requests here and of
every screenshot. Never share a recording of the browser's network: your token is in it.

## Before you start

- [ ] The page is online ([hosting](hosting.md)). An owner of the organization [installed](github-app.md#3-install-it) the
  App for signing in, `releaseship` or your own, on the chosen repositories only.
- [ ] The workflow passes the [checklist](requirements.md#checklist). Its file is also on the **default branch**, or GitHub
  does not start it. If it releases in a GitHub environment, that one allows the branch of the trial.
- [ ] `.github/releaseship.json` ([fields](configuration.md)) is in the repository of the workflow. It has
  `"dryRun": true`, and its target names a file for `blocked` versions.
- [ ] You may write to that repository. Somebody who can use Argo CD is there, from the dry run on.

## 1. The dry run: nothing is deployed

The board only **asks** for a dry run, and the workflow has to obey. So try the workflow alone first.

1. In GitHub: **Actions**, the workflow, **Run workflow**, on the branch that the file names, `dry_run` **ticked**. `app` is
   any app. `several` is `app@version` with a version that is good on test, then with one that failed there or never was
   there.
   - [ ] Both times only the job `plan` ran. The good version is accepted, the other one fails with "Refused: …".
   - [ ] No file with versions, and not the one with blocked versions, has a new commit.
2. Open `https://<address>/?board=owner/name`, with `&branch=…` if the file is on a trial branch, and sign in. With single
   sign-on, open `https://github.com/orgs/<organization>/sso` first.
   - [ ] Your name, the repository and "Trial: nothing is deployed" are on every page.
   - [ ] Five apps, also from private repositories, say the same as Git and Argo CD: version, result, blocked versions.
3. Tick two apps under "Ready for Production", choose **In this order**, and click **Approve and deploy 2 apps** once.
   Do not reload.
   - [ ] Soon: "Trial: the workflow accepted the list, and nothing was deployed." Again there is no new commit.
   - [ ] **Open the run in GitHub** leads to one new run, not two. Its name starts with "Show" and has both apps in your
     order. GitHub names **you** as the one who started it.
4. On the page of an app that had an earlier version, click **Roll back…**, keep the block, write a reason, and send it.
   - [ ] The same is true again, for this one app.
5. Order a list once in Safari, once by touch, once with a screen reader. Do not approve it.
   - [ ] You could do it each time, and knew what was in the list.

## 2. The switch: from now on it is real

- [ ] Every box above is ticked, and a person decides to go on. This is a step of its own, never part of another change.
- [ ] Choose one app that nobody misses for an hour, and a version whose code has no database migration. Every other app in
  the file gets `"target": null`, because the switch counts for all of them and for everybody who may write.
- [ ] The person who decided takes `"dryRun": true` out, in one commit on the branch from the address.
- [ ] After a minute or two "Trial: nothing is deployed" is gone from the page.

## 3. One small app, for real

1. **Forward:** tick the app and approve, once.
   - [ ] The name of the run starts with "Release", and the app's production file has one new commit.
   - [ ] Argo CD syncs only this app. Then the page says "Runs on Production", without a reload.
2. **Back, with a block:** roll the app back to the version from before, with a reason.
   - [ ] The old version runs. The other one shows "Blocked" and your reason, on the page and in the file.
3. **The end:** put `"dryRun": true` back until somebody decides that the board may be used for production. Take the
   block out of its file with a pull request.

## Stop

- **No answer, or "Not known how it went":** do not click again. Look under Actions in GitHub whether there is a run.
- **A run:** open it under Actions and press **Cancel workflow**. What is already in Git still goes out, so roll it back.
  What did not start is in the list of the page again: take it out.
- **Back without the page:** **Run workflow** in GitHub, with `action` set to "the previous version".
- **A sync that hangs:** press **Terminate** in Argo CD. A rollback waits behind it.
- **The board:** put `"dryRun": true` back. To shut it out at once, an owner suspends the App for signing in, in the
  settings of the organization under GitHub Apps. Not the other App: it reports the results.

## What is new here

By 24 December 2026 the page's code had read a real board and the runs of a real workflow. **Nobody has seen yet:** the
sign-in at the real GitHub, the answer to a start, and a job that really releases. Note the date of each part, and the
exact words where a box stayed empty.
