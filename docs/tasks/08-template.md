# 08 The release workflow and the Argo CD settings, as a complete example

Depends on: 19 (the board file of the shop), [20](20-live-environments.md) and [22](22-released-versions.md) (what the workflow gets). It can be written beside 20 and is
merged after it, because the page refuses the field `environments` until then. The proof on real clusters (C) is done.

## Goal

`examples/harbor-shop/` is a repository that somebody can copy: they change the board file and the folders and have a
release workflow that does everything in [requirements.md](../requirements.md). It is the shop of the demo ([decision 38](../decisions.md)).

**The script is not copied.** It is an action in this repository that every project uses, so nobody has to keep a release script of their own ([decision 45](../decisions.md)).
What is special about a project is its configuration, its workflow or an [own check](#own-checks).

## The folder

It is the infrastructure repository, with the paths it has there:

| Path | What |
| --- | --- |
| `.github/releaseship.json` | the board, from 19. The one place that lists apps, files, environments and gates |
| `.github/workflows/promote.yml` | the inputs, the name of the run, the job `plan`, one job per app. No logic: each job checks the repository out and uses the action |
| `k8s/<environment>/<app>/kustomization.yaml` | one image entry with tag and digest, `../../base/<app>` for the rest |
| `k8s/blocked.yaml` | `blocked: []` |
| `argocd/applications/` | one plain Application per app and environment, with the annotations and sync settings of the requirements |
| `argocd/notifications.yaml` | the four cases of part 4 of the requirements. Placeholders where a key belongs |
| `for-the-code-repository/release.yml` | gives a version its number, for a board with `release` |
| `for-the-code-repository/build.yml` | builds once per commit and writes the version with its digest for the first environment. An image that exists is never built again, and no address of an environment is built in |
| `README.md` | what to change, in which order, what only a person can do, and the way with two environments |

GitHub runs workflows only from the `.github/workflows` at the top of a repository, so none of these runs here. The versions are invented
commits. "Proxy" is an image with its routes inside, "Kafka" and "Postgres" are jobs that apply what is in the folder: each
has a version that names a commit, as the board needs.

## The action

`release/` at the top of this repository, not in the example:

| Path | What |
| --- | --- |
| `release/action.yml` | a composite action: passes its inputs to the script through `env:` |
| `release/release.py`, `release/release_test.py` | all logic and its tests, Python 3 without packages |

A project uses it as `liczi-tech/releaseship/release@<full commit>`, with the version as a comment behind it. Dependabot can propose the next one.

- **An action and not a reusable workflow.** A reusable workflow of another organization [cannot use the self-hosted runners](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations#self-hosted-runners)
  of the project, and it would change the names of the jobs, which the board reads. With an action the runner, the GitHub environment with its approval, the permissions and the time limit stay in the workflow of the project.
- **It may write to the branch that production follows,** so everybody pins the full commit, never a branch or a tag. The example, the README and the skill (21) show nothing else.
- **Where outside actions are not allowed,** the folder `release/` works as an unchanged copy in the repository of the project. The README says how, and that updates are then theirs.

## Own checks

A project can have rules that no other has, such as a step in the database that a person does first. It names a program of its own in the workflow, `own-check: scripts/our-check`, and the script asks it.

- **When:** for each app in `plan`, and once more right before the version is written.
- **What it gets,** as JSON on its standard input: the app, the environment, the version and image that run and the ones asked for, whether it goes back, and whether it is only a trial. Never a token: it is not in its
  environment, and the workflow checks out with `persist-credentials: false`.
- **What it answers:** 0 lets the version out. 1 with lines `Refused: …` refuses it, and the board shows the lines. Everything else, also no answer in time, is `BROKEN: …` and releases nothing.
- **It can only refuse.** It cannot choose another version, skip one of our checks or write a file.
- It is read at the commit of the click, like the board file. Named and not there: refused.

## The script

`plan` checks the whole list and shows it. `release` does one app and waits for the result. It reads `.github/releaseship.json` at the
commit of the click for everything about apps and environments.

Changed while building: the workflow is called `promote.yml`, because the board file of 19 says so and `release.yml` is the one that gives numbers. The target by tag of the website is
only in the demo, because a real board refuses a target in another repository. An app that has only production, such as Reports, can go back and cannot get a new version: there is no
environment before it whose image could be taken. A release that ended without a tag counts only after a minute, because the board starts both workflows at the same moment.

Everything under "How it should behave" in the [requirements](../requirements.md#2-the-workflow) holds. What is new or easy to get wrong:

- **The environment** has to be one that the target names. Missing or another one: refused. Without `environments` in the file it is the last one, and the workflow has no such input.
- **The gate** is the environment of this app before it, with "which result lets a version out" of the requirements. A rollback asks for a version that ran there.
- **Tag and digest move together:** the image entry is copied from the commit in which the environment before asked for this version, or, going back, this
  environment itself. An entry in another form than the example is refused and never guessed.
- **The number**, as part 2 of [22](22-released-versions.md#part-2-the-live-board) says: before it writes, the job of an app waits for the Git tag of its release. It makes no tag and starts no release. Without `release` in the file it waits for nothing.
- **The code is in another repository than this folder,** so reading its tags needs an App with "Contents: read" there, when it is private. The README says how to make it.
- **An example of a release workflow** stands beside it, for the repository of the code: it counts, adds the number to the image, and makes the Git tag last.
- **Only the file of this app** in this environment, and the blocked versions, are written.
- `plan` hands the list to the jobs as a matrix with `name: ${{ matrix.app }}`, `max-parallel: 1` and `fail-fast` only with an order.
- Every message has the form that the board reads: `Refused: …`, `checkout FAILED: …`, `checkout is UNKNOWN: …`, `BROKEN: …`.

We have a script of our own that does this for one app and was proven on a real cluster. Whoever has it may start from it.
No name, host or number of it may come along.

## Keeping it true

- `npm test` also runs: the board file passes `validateFoundConfig` for `harbor-shop/infra`; every file and image that it names in its own repository exists in the folder; the choices of `app` and
  `environment` in the workflow are those of the board file; the input names are those that `src/github/start.ts` sends; the name of a run is understood by `listIn`.
- A test compares the inputs of `release/action.yml` with those that the workflow of the example passes, and finds no `uses:` of it without a full commit.
- `npm run check` runs `python3 -m unittest` in `release/`. `CONTRIBUTING.md` says that Python 3 is needed.
- CI also runs `actionlint` on the two workflows and `kubectl kustomize` on every folder.
- `examples/monorepo.json` is deleted, and the tests and links go to the new file. `examples/tag-per-app.json` stays: nothing else shows a target by tag.
- Links in `README.md` and `docs/`, and the line in [07](07-hosted.md) about step 3, lead to the folder.

## Steps, test first

1. The tests of the script run it as the workflow does: a real Git repository in a temporary folder and a small fake of GitHub that plays Argo CD.
2. `plan`, then `release`, then two starts at the same moment.
3. Own checks.
4. The action, the workflow, the folders, Argo CD, the README.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- Tests of the script by name: each environment; the wrong one and none; a version that is not healthy before; blocked; `seen` is old; a typo in the third app writes nothing;
  an order that stops; `main` moves during the push; two starts at once; the same version after a failure; the previous version after A, B, A, C; no answer from Argo CD;
  a dry run writes nothing; the tag comes while it waits, never comes, and stands on another commit; hostile text in every input; a board with two environments and without the input `environment`.
- Tests of the own check by name: lets out, refuses with two reasons, ends with another code, never answers, is named and not there, lets out in `plan` and refuses before the write, and finds no token.
- Break each check of the script once: a test notices it. The list is in the pull request.
- `grep -rni liczi examples/` finds only links to this project. The staged diff was read with the list "Never commit" of `AGENTS.md` in mind, and the owner compares it with
  the names in the script that it started from.
- **To look at:** `python3 release/release.py plan` for two apps to Stage, with the output in the pull request.
- Not proven here, and the README of the folder says so until step H of the [plan](../plan.md) is done: a run on the real GitHub with a real Argo CD.
