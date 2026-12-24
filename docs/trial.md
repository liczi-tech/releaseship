# The first trial

A checklist for whoever starts the release workflow from the board for the first time: a dry run, the switch, then one
small app for real. **If a line does not come true, do not go on:** note what you saw, and [stop](#stop). Names of
customers, repositories and hosts stay out of the page, of pull requests here and of every screenshot. Never share a
recording of the browser's network: your token is in it.

## Before you start

- [ ] The page is online ([hosting](hosting.md)). An owner of the organization [installed](github-app.md#3-install-it) its
  App, `releaseship` or your own, on the chosen repositories only.
- [ ] The workflow does what [requirements.md](requirements.md) says, and its file is on the **default branch** too, or
  GitHub does not start it.
- [ ] `.github/releaseship.json` ([fields](configuration.md)) is beside the workflow and has the line `"dryRun": true`.
- [ ] You may write to that repository, and two apps wait for production.

## 1. The dry run: nothing is deployed

1. Open `https://<address>/?board=owner/name`, with `&branch=trial/release-demo` when the file is on a trial branch, and
   sign in. With single sign-on, open `https://github.com/orgs/<organization>/sso` first.
   - [ ] Your name, the right repository and branch, and "Trial: nothing is deployed" are on every page.
   - [ ] Five apps, also from private repositories, say the same as Git and Argo CD: version, result, blocked versions.
2. Tick two apps, choose **In this order**, and click **Approve and deploy 2 apps** once.
   - [ ] Within some minutes: "Trial: the workflow accepted the list, and nothing was deployed."
   - [ ] **Open the run in GitHub** leads to the run: the address ends with `/actions/runs/` and a number.
   - [ ] GitHub has one run and not two. Its name starts with "Show" and has both apps in your order, and GitHub names
     **you** as the one who started it. The job `plan` is green, and no job of an app ran.
   - [ ] No production file and no file with blocked versions has a new commit.
3. On the page of an app click **Roll back…**, keep the block, write a reason, and send it.
   - [ ] The same is true again, for this one app.
4. Order a list in Safari, by touch, and with a screen reader. Do not approve it.

## 2. The switch: from now on it is real

- [ ] Every box above is ticked. A person decides to go on, and it is a step of its own, never part of another change.
- [ ] Production follows the branch that the file names, and syncs by itself. Somebody with access to Argo CD is there.
- [ ] That person takes `"dryRun": true` out of the file, in one commit on the branch from the address.
- [ ] Within a minute "Trial: nothing is deployed" is gone from the page, and the list is empty.

## 3. One small app, for real

Take an app that nobody misses for an hour, and a version without a database migration.

1. **Forward:** tick only this app and approve.
   - [ ] The name of the run starts with "Release". The app's production file has one new commit.
   - [ ] Argo CD syncs only this app. Then the page says "Runs on Production", without a reload.
2. **A broken version is refused:** let a version fail on test.
   - [ ] The page says that it is not healthy on Test, and offers no box to tick.
   - [ ] **Run workflow** in GitHub, on the branch from the file, with `several` set to `app@version` and `dry_run` ticked:
     the job `plan` fails, with a line that starts with "Refused:".
3. **Back, with a block:** roll the app back to the version from before, with a reason.
   - [ ] The old version runs. The other one shows "Blocked" and your reason, on the page and in the file.

## Stop

- **No answer, or "Not known how it went":** do not click again. Look under Actions in GitHub whether there is a run.
- **A run:** open it in GitHub and press **Cancel workflow**. What is already in Git still goes out, so roll it back.
- **A sync that hangs:** press **Terminate** in Argo CD. A rollback waits behind it.
- **The board:** put `"dryRun": true` back. To shut it out at once, an owner suspends the App in the settings of the
  organization, under GitHub Apps. You can still release with **Run workflow** in GitHub.

## What is new here

On 24 December 2026 the page's code read a real board and the runs of a real workflow, with its refusals in its own words.
**Nobody has seen yet:** the sign-in at the real GitHub, the answer to a start, and a job that really releases. Note for
each part the date, and the exact words on the page where a box stayed empty. A run that ended before you opened the page
is not mentioned there: look under **Deployments**, or in GitHub.
