# The first trial

For the person who starts the release workflow from the board for the first time. It has three parts: a dry run, the
switch to real releases, and one small app for real. **Do not go on when a line does not come true.** Write down what
you saw instead, and [stop](#stop).

**Names of customers, repositories and hosts stay out of the page, of pull requests here and of every screenshot.** Do
not share a recording of the browser's network either: your token is in it.

## Before you start

- [ ] The page is online ([hosting](hosting.md)), and its App is [installed](github-app.md#3-install-it) on the chosen
  repositories only. At a customer, an owner there installs `releaseship`.
- [ ] The workflow does what [requirements.md](requirements.md) says. Its file is also on the **default branch**, or
  GitHub does not start it.
- [ ] `.github/releaseship.json` is in the repository with the workflow ([fields](configuration.md)) and has the line
  `"dryRun": true`. If it is on a trial branch, the address names it: `/?board=owner/name&branch=trial/release-demo`.
- [ ] You may write to that repository, and at least two apps wait for production.

## 1. The dry run: nothing is deployed

1. Open the address and press **Sign in with GitHub**. With single sign-on, open
   `https://github.com/orgs/<organization>/sso` first.
   - [ ] The page shows **your** name, the right repository and branch, and "Trial: nothing is deployed" on every page.
   - [ ] Private repositories are there. Compare five apps with Git and with Argo CD: version, result, blocked versions.
2. Tick two apps, choose **In this order**, and press **Approve and deploy 2 apps**. Click once.
   - [ ] The page says "Trial: the workflow accepted the list, and nothing was deployed." This can take a minute.
   - [ ] **Open the run in GitHub** leads to this run: its address ends with `/actions/runs/` and a number.
   - [ ] In GitHub: one run, not two. Its name starts with "Show" and has both apps in your order. GitHub names **you**
     as the person who started it. The job `plan` is green, and no job of an app ran.
   - [ ] The production files and the file with blocked versions have no new commit.
3. On the page of one app press **Roll back…**, keep the block, write a reason, and send it.
   - [ ] The same is true again, for this one app.
4. Once in Safari, once by touch (drag the order), once with a screen reader: choose two apps, order them, stop before
   you approve.

## 2. The switch: from now on it is real

- [ ] Every box above is ticked, and a person decides to go on. This is never done by a script or together with other changes.
- [ ] Production of the chosen app follows the branch in the file, syncs by itself, and somebody can reach Argo CD.
- [ ] That person takes `"dryRun": true` out of the file, on the branch that the address names, in a commit of its own.
- [ ] Within a minute "Trial: nothing is deployed" is gone. An open list was emptied.

## 3. One small app, for real

Take an app that nobody misses for an hour, without a waiting database migration.

1. **Forward.** Tick only this app and approve.
   - [ ] The run in GitHub is called "Release …". There is one new commit in the app's production file.
   - [ ] Argo CD syncs only this app and reports to GitHub. Then the page says "Runs on Production", without a reload.
2. **A broken version is refused.** Let a version fail on test.
   - [ ] The page does not offer it, and says that it is not healthy on test.
   - [ ] In GitHub press **Run workflow** with `several` = `app@version` of it and `dry_run` ticked. The job `plan` fails
     and says why in a line that starts with "Refused:".
3. **Back, with a block.** Roll the app back to the version from before step 1, with a reason.
   - [ ] The old version runs. The one from step 1 shows "Blocked" with your reason, and cannot be chosen.
   - [ ] The file with blocked versions has the entry, with your reason.

## Stop

- **No answer, or "Not known how it went":** do not click again. Look in GitHub, under Actions, whether there is a run.
- **Stop a run:** open it in GitHub, **Cancel workflow**. A version that is already in Git still goes out: roll it back.
- **A sync that hangs:** press **Terminate** in Argo CD. A rollback waits behind it.
- **The page does not work:** the same workflow has a **Run workflow** button in GitHub.
- **Stop releasing from the board:** put `"dryRun": true` back. To shut it out at once, an owner suspends the App under the
  organization's settings, GitHub Apps.

## What is known, and what is new here

On 24 December 2026 the page's own code read a real board: GitHub accepted every query, and it read the runs of a real
workflow with its refusals in the workflow's own words. **Nobody has seen yet:** the sign-in at the real GitHub, GitHub's
answer to a start, and a job that really releases. The page does not mention runs that ended before you opened it: look
under **Deployments**, or in GitHub.

Write down for each part: the date, which boxes came true, and the exact words on the page where one did not. If you know
the developer tools of your browser: was the request `dispatches` answered with 200 and a `workflow_run_id`?
