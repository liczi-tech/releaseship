# Harbor Shop: a repository to copy

The infrastructure repository of an invented shop, with a release workflow that does everything in
[what your CI/CD needs](../../docs/requirements.md). It is the shop of the [demo](https://releaseship.dev/demo).

> [!WARNING]
> **Not proven as a whole yet.** The script is tested on real Git repositories against a small GitHub of our own, and the Argo CD settings
> against the code of Argo CD 3.5.3. Nobody has run this folder on the real GitHub with a real cluster. That is step H of the
> [plan](../../docs/plan.md). Begin with `"dryRun": true` in the board file, and with an app that nobody misses for an hour.

## What is here

| Path | What |
| --- | --- |
| `.github/releaseship.json` | the board: apps, files, environments and gates. The workflow reads the same file |
| `.github/workflows/promote.yml` | who may release, and where that runs. The rules are in the [action](../../release/action.yml) |
| `k8s/<environment>/<app>/` | which version runs there: one image with tag and digest |
| `k8s/base/<app>/` | the rest of the app, the same everywhere |
| `k8s/blocked.yaml` | versions that must not go out |
| `argocd/applications/` | one Application for each app and environment |
| `argocd/notifications.yaml` | what Argo CD reports to GitHub |
| `for-the-code-repository/` | two workflows for the repository with the code: one builds, one gives a version its number |

The versions are invented commits, and the images do not exist.

## The way of a version

```text
commit -> build.yml -> Dev -> promote.yml -> Test -> release.yml -> promote.yml -> Stage -> promote.yml -> Production
          one image           a person               v1.5.0          the same image         the same image
```

`promote.yml` waits before Stage until the Git tag of `release.yml` is on the commit. The board starts both at the same moment.

## What to change, in this order

1. **The board file.** Your apps, repositories and folders. Take out what you do not have. Set `"dryRun": true` for the beginning.
2. **The folders** in `k8s/` and the Applications in `argocd/applications/`, with the same names. In `promote.yml` the lists under `environment` and `app`,
   and `repositories` with those of your code.
3. **The action.** In `promote.yml`, put the full commit of a version of ReleaseShip in both places that say `liczi-tech/releaseship/release@`. The zeros
   there run nothing. Never use a branch or a tag: this action may write to the branch that production follows. Dependabot can propose the next commit.
4. **Argo CD.** Its address in `argocd/notifications.yaml`. Then apply that file and the Applications. If a parent Application creates them, write
   `retry: {}` in place of `limit: 0`. It means the same, and the parent does not stay `OutOfSync`.
5. **The code repository.** Copy the two workflows there and change the list of apps.

## What only a person can do

| What | Why |
| --- | --- |
| The App for results, as in [github-app.md](../../docs/github-app.md#the-app-that-reports-results). Its three values go into the Secret `argocd-notifications-secret` as `github-appID`, `github-installationID` and `github-privateKey` | Argo CD writes commit statuses with it, and can do nothing else |
| An App with **Contents: write**, only on this repository. Let it past the rules of `main` | `promote.yml` writes versions with it: `RELEASE_APP_CLIENT_ID`, `RELEASE_APP_PRIVATE_KEY` |
| An App with **Contents: read** and **Actions: read** on the repositories with the code | `promote.yml` looks for the tag and for a release that failed: `CODE_APP_CLIENT_ID`, `CODE_APP_PRIVATE_KEY`. Without `release` in the board file, take this step out of the workflow |
| An App with **Contents: write** on this repository, for the code repository | `build.yml` writes the version for Dev: `DEV_APP_CLIENT_ID`, `DEV_APP_PRIVATE_KEY`. GitHub cannot limit it to `k8s/dev`, so whoever may change workflows there can also write a version for production |
| The GitHub environments `release-test`, `release-stage` and `release-prod`, **before the first run**, each only for the branch `main`. The variables and secrets of the first two Apps go in there | GitHub creates a missing environment by itself, and without any protection. Reviewers for `release-prod` are set here too |

## Good to know

- **Nobody pushes to `main` by hand.** Let it take only pull requests, and ask for a linear history. After a `git pull` that was pushed as a merge, the workflow can miss
  what ran before: "the previous version" and the results of Test would come from the wrong line of the history.
- **Only two environments, or no numbers?** Take the others out of the board file and out of `promote.yml`. Without `environments` in the target the
  workflow releases to the last one only. Then take the input `environment` out too, both lines that pass it on, and `: ${{ inputs.environment }}` in the name of the run, and write
  the name of the GitHub environment out. Without `release` nobody waits for a tag, and the commit goes to production.
- **Kafka and Postgres** are Jobs that apply what is in their image. Going back applies the older image, and undoes nothing by itself.
- **Reports runs only on production.** The workflow takes an image from the environment before, so it can take Reports back and cannot bring
  a new version. That one comes by a pull request to its file.
- **A change in `k8s/base/`** reaches every environment at once, because it has no version. Put into the image what has to be tried on Test first.
- **The name in `promote.yml` is the one in the board file.** Rename both together.

## A rule of your own

Is there something that only your project has to check, such as a step in the database that a person does first? Write a program, commit it, and
name it in both places of `promote.yml`: `own-check: scripts/our-check`.

- It is asked for each app in `plan`, and again right before the version is written.
- It reads JSON: `{"app": "checkout", "environment": "stage", "now": {"version": …, "image": …}, "to": {"version": …, "image": …}, "back": false, "trial": false}`.
- It ends with 0 to let the version out, or with 1 and lines `Refused: …` that the board shows. Anything else stops the release as `BROKEN`, also no answer in 5 minutes.
- It can only refuse. No token is given to it, but it runs on the same machine as the release, so name only a program that you trust.

## Where actions of others are not allowed

Copy the folder `release/` of ReleaseShip unchanged into this repository, for example as `.github/actions/release/`, and write
`uses: ./.github/actions/release`. Then you bring every update yourself. The licence is the
[AGPL](../../LICENSE).
