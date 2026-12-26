# Set up a board

From nothing to the first release, in the order somebody does it. When the page finds that something is missing, its button "Open setup guide" leads to
the part below that is about exactly this.

ReleaseShip starts a workflow that you own and shows the results that Argo CD reports to GitHub. **Most of the work is in your pipeline, and it is useful
without the board.** So begin with [what your CI/CD needs](requirements.md), and come back when its checklist is done. If you have no such workflow, copy
[Harbor Shop](../examples/harbor-shop/README.md): the workflow, the folders and the settings of Argo CD. To see where this leads, open the
[demo](https://releaseship.dev/demo): it needs no account.

You need an owner of the GitHub organization for the App, and somebody who may write to the repository with the release workflow.

## Which page and which App

- **The page of Liczi Tech** is `https://releaseship.dev/`, and its App is [`releaseship`](https://github.com/apps/releaseship). It is in a trial: it is
  announced only after a [security test](tasks/07-hosted.md#the-security-test). Read [what it may do and what could go wrong](../SECURITY.md) first.
- **Your own page** is the same code on your Cloudflare account ([hosting](hosting.md)), with [an App of your own](github-app.md#the-app-people-sign-in-with).

Everything below is the same for both.

## Install the App

The page reads GitHub with your own token, and only where its App is installed. Without it the list of boards is empty.

1. On the page: **Install on GitHub**. Or open `https://github.com/apps/<name of the App>/installations/new`.
2. Choose the organization with your repositories. An owner can install the App there. Anybody else sends the owner a request, and GitHub writes to them.
3. Go on with the repositories.

What the App may do: read code, commit statuses and checks, and read and start workflows. The page acts as you, so it can never do more than you can.

## Choose the repositories

The App sees only the repositories that were chosen when it was installed. Choose **Only select repositories**, and then all of these:

- the one with the release workflow, which also has the file of the board;
- the one that Argo CD deploys from, if it is another one;
- those with the code of your apps, for the changes in each release.

To add one later: in the organization under **Settings → GitHub Apps → Configure**, then **Repository access**. On the page press **Look again**.

If the page names no repository of an account, the App was given none, or none that you have access to.

### The App is paused

An owner suspended the App, and until that ends the page sees nothing there. In the organization, under **Settings → GitHub Apps → Configure**, an
owner finds the button to unsuspend it at the end of the page. Ask why it was paused before you do.

### The App lacks a permission

The page names the permission. Two things can be the reason:

- **The App asks for more than before,** and an owner has not accepted it yet. GitHub sent them an email. They find the request in the organization under
  **Settings → GitHub Apps**, next to the App.
- **It is an App of your own** that was registered without it. Add the [permissions](github-app.md#1-register-it) in the settings of the App, then accept
  them for the installation.

Without `actions: write` the board shows everything and starts nothing.

### Single sign-on

Your organization may ask for its own sign-in before GitHub shows anything of it.

1. Open `https://github.com/orgs/<organization>/sso` and sign in there.
2. Sign out on the page, and in again. A token from before does not count.

Do this again each time your single sign-on has run out.

### GitHub does not show a repository

GitHub gives the same answer for a repository that does not exist and for one that you may not see, so the page cannot tell which it is. Look at these in
order:

1. Is the name in the [board file](#write-the-board-file) right? After a rename it has to be the new one.
2. Can you open the repository on GitHub yourself?
3. Is the App [installed](#install-the-app) there, and was this repository [chosen](#choose-the-repositories)?
4. Does the organization use [single sign-on](#single-sign-on)?

## Write the board file

A board is one file: `.github/releaseship.json` on the default branch of the repository with the release workflow. It names your environments, the
workflow and the apps.

1. Copy an example: [several apps, four environments and version numbers](../examples/harbor-shop/.github/releaseship.json), which is the shop of the demo,
   or [an app that goes out by tag](../examples/tag-per-app.json).
2. Put your names into it. Every field is in [configuration.md](configuration.md).
3. **Begin with `"dryRun": true`.** Then the workflow only shows its plan, and nothing is deployed.
4. Commit it, and open `https://<address>/?board=owner/name`.

Not sure yet about an app? With `"target": null` the board shows it and has no button for it.

To try a file before it is merged, name its branch: `/?board=owner/name&branch=trial/release-demo`.

### There is no board here

The page found no `.github/releaseship.json`, or GitHub does not show it to you. It cannot tell which. Look at these in order:

1. Is the address right? It names the repository with the file: `/?board=owner/name`.
2. Is the file on the **default branch**, with exactly this name and folder? One on another branch needs `&branch=…` in the address.
3. If the file is there, it is the access: [GitHub does not show a repository](#github-does-not-show-a-repository).

### Correct the board file

The file is there, and something in it is not allowed. The page lists each mistake and reads nothing else until they are gone.

- **It is not valid JSON:** usually a comma too many or too few. Add `"$schema"` as in the examples, and your editor marks such places while you type.
- **A field that does not exist** is a mistake too, because `"dryrun"` instead of `"dryRun"` would turn a trial into a release.
- **Another repository or owner:** the file starts only the workflow of its own repository and the `release` workflow in the repositories of its apps, and reads only repositories of the same owner.
  [Why](configuration.md#configuration).

Commit the correction and press **Check again**.

### A version cannot be read

For each app and environment the file names a `repo`, a `file`, an `image` and, unless it is `main`, a `branch`. The page says what it did not find:

- **The branch or the file:** compare the path with the repository, letter by letter.
- **"has no readable tag":** the file is there, but its Kustomize `images` have no entry with this `name`, or more than one, or no `newTag`.

```yaml
images:
- name: ghcr.io/harbor-shop/checkout
  newTag: sha-9f31c2e0a41d7f3c08e5f717ac9d26d0f7aa3be1
```

### Changes and migrations

The board works without these, but it cannot say what a release brings.

- **"the image tag names no commit":** tag images with the commit they were built from, such as `sha-<40 characters>` ([images](requirements.md#1-images-and-versions)).
- **"The commit is not in …":** `repo` of the app is not the one its image was built from.
- **"no commit touches …":** a path in `paths` or `migrations` is probably misspelled.
- **"names no folders":** list the folders with database migrations in `migrations`. Without them the board cannot warn before a rollback.

## No result from Argo CD

GitHub knows which version Git asks for. Whether it is healthy, only Argo CD can tell. Until it reports that, the board says "No result reported", and a
version does not go further.

1. Argo CD has to write the commit status `argocd/<environment>/<id of the app>` for each sync ([results](requirements.md#4-results-in-github)). The
   environment and the id are those of the board file.
2. It uses [a GitHub App of its own](github-app.md#the-app-that-reports-results) that can write statuses and nothing else.
3. Look at the last commit in the repository that Argo CD deploys from: its statuses are behind the sign beside the message.

If the status is there and the board does not see it, compare its name first. A result from before the setup does not come by itself: sync the app once.

An app without an environment before production needs `"gate": "none"`, which means that nothing is checked before a release.

## Blocked versions

After a rollback the bad version can be blocked, so that nobody releases it again by accident. The workflow writes that into a file in Git.

1. Make the file in the repository of the workflow, for example `k8s/blocked.yaml`, with `blocked: []` in it.
2. Name it in the target: `"blocked": "k8s/blocked.yaml"`.

If the page names an entry that it cannot use, correct that entry ([the form](configuration.md#blocked-versions)). Until then it blocks nothing on the
board. The workflow reads the file itself and decides.

## The release workflow

The board starts it with `workflow_dispatch`, with your rights. What it has to do: [requirements](requirements.md#2-the-workflow).

### The workflow is not found

- **The name:** `workflow` in the board file is only the name of the file, such as `release.yml`, in `.github/workflows/` of the same repository.
- **The branch:** GitHub knows a workflow once its file is on the **default branch**.
- **The access:** the App has to be installed on this repository, and you need access to it.
- **With `release` in the board file** there is a second workflow, which gives versions their number. It is in the repository of each app: the same three things hold there. An app without one needs `"release": null`.

### You may not start the workflow

GitHub asks for the same rights as its own **Run workflow** button. One of these is missing:

- **You** need write access to the repository. Whoever manages it can give you that.
- **The App** needs `actions: write` there ([permission](#the-app-lacks-a-permission)), and has to be installed on this repository.

Try **Run workflow** on GitHub. If it is not there for you either, it is your access.

### The workflow does not take the start

GitHub refuses a start with an input that the workflow does not declare, or on a branch that does not exist.

- Compare the inputs of the workflow with [the list](requirements.md#2-the-workflow): `several`, `in_order`, `seen`, `block`, `app` and `dry_run`.
- With `environments` in the target there is one more: `environment`.
- `app` is a choice in most workflows, and each app of the board has to be one of its options.
- `branch` of the target is the branch it runs on, `main` when missing.
- The `release` workflow of an app takes `app` and `sha`, and runs on the default branch ([what it has to do](requirements.md#when-versions-get-a-number)).

## The first release

1. With `"dryRun": true` still in the file: pick an app, approve, and look at the run in GitHub. Nothing is deployed.
2. Then follow [the first trial](trial.md). It has a box to tick for each step, one small app first, and what to do when something is wrong.
