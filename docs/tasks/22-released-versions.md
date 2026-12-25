# 22 Released versions: a number for the image that goes out

Two pull requests. **Part 1**, the rules, the screen and the demo, depends on 18 and comes before [19](19-demo.md). **Part 2**, the live board,
depends on part 1 and can run beside 19. It comes before [20](20-live-environments.md).

## Goal

```text
dev, test   6a31a3d    every merge, by itself or by a click, without a number
               |  "Release as v1.5.0 to Stage": this exact image gets a number
stage       v1.5.0     only versions with a number
               |  "Promote v1.5.0 to Production": the same image, no new build
prod        v1.5.0     only when it is healthy on stage
```

Decided by the owner on 25 December 2026 ([decision 47](../decisions.md)). It is a choice for each project: a board that does not ask for it keeps its file, its workflow
and its texts.

## The file

```json
"targets": { "cluster": { "type": "pin", "repo": "harbor-shop/infra", "workflow": "release.yml", "environments": ["test", "stage", "prod"], "numbersFrom": "stage" } },
"apps": [ { "id": "checkout", "repo": "harbor-shop/shop", "tagPrefix": "checkout-v", "target": "cluster" } ]
```

- **`numbersFrom`**, in a `pin` target: the first environment that takes only versions with a number. All after it do too. It has to be one that the target releases to. With two
  environments it is `"prod"`, and `environments` is not needed. Missing: no numbers, and nothing changes.
- **`tagPrefix`**, in an app: what stands before the number in the name of the tag. `v` when missing. Letters, digits, `.`, `_`, `-` and `/`, at most 60, and it makes a valid tag.
- Two apps with numbers and the same `repo` need different prefixes. Otherwise `v1.5.0` would be the number of both, so it is a mistake in the file.
  The exception is one code in several places, which shares its numbers: build it with part 1 of [10](10-shared-versions.md#part-1-rules-with-22a), because it changes the check of the file, the list and `numbers`.
- **The tag stands in the `repo` of the app,** on the commit that its version names. For an app without code of its own (Proxy, Kafka) that is the repository with its files, as today.
- `validateFoundConfig` refuses `numbersFrom` until part 2, as it does with `environments` in 18. A page that does not know it would start releases without a number.

## What a number is

- **Git tags are the only source.** A tag counts when it is the prefix and then exactly `1.5.0`: three whole numbers without leading zeros. `v2`, `v2.0.0-rc1` and other tags are ignored.
- The board writes `v1.5.0` for every app, whatever the prefix. The whole tag is in the title and in the workflow.
- **A commit with several numbers** shows the highest. The page of the app names the others.
- **A tag made by hand is a number like any other.** It deploys nothing. The board shows it and the next release uses it.
- "Released" and "runs there, healthy" stay two facts: the tag says the first, Argo CD the second. A tag has no date that can be trusted, so the board shows none.

## The rules (`src/model.ts`)

- **A version without a number gets one with its next release to an environment that needs one,** whichever that is. So there is no dead end for an app that has no Stage, or for what
  was on Stage before the project chose numbers.
- A version with a number never gets another one. It goes on without a question.
- **Going back makes no number.** A version from the time before that ran there can come back without one, shown by its commit.
- Gate, blocks, order, "seen" and rollback stay as they are, and work with the commit.
- **Tags that could not be read are not "no number":** then only a rollback can start.

**The proposal.** One function, `nextNumber`:

1. Take the highest number of the app, also when that version failed or never went out. No number yet: `1.0.0`.
2. Look at the commits of this app that the version has and the highest number has not. One `feat` or breaking change (`!:` or `BREAKING CHANGE:`): the middle number goes up. Otherwise the last one.
   The first number goes up only when a person types it.
3. When these commits are not all known, the field is empty and a person types the number. The board does not guess.

**The page and the workflow cannot disagree,** because only one of them decides: the page always sends the number that the person saw, and the workflow takes exactly that or refuses. The workflow
proposes only for a person who starts it in GitHub and leaves the field empty. Both follow the cases in `test/fixtures/numbers.json`, which is also used by the script of [08](08-template.md).

## Contract

| Type | Change |
| --- | --- |
| `Target` (`pin`) / `App` | `numbersFrom?: EnvId` / `tagPrefix?: string` |
| `Release` | `numbers?: string[] \| null`, highest first, such as `["1.5.0"]`. `[]`: none. null: could not be read. Missing: this app has no numbers |
| `Release` | `step?: 'minor' \| 'patch' \| null`: what its changes ask for. null: not known |
| `Snapshot` | `highest?: Record<AppId, string \| null>`: also when its release is not in the list |
| `ReleaseRequest` item | `number?: string`: only for a version that has none and needs one |
| `Gap.what`, `ProblemCode` | `'numbers'`; `'number-taken'`, `'bad-number'` |

`label` of a release becomes its number when it has one, so every place that shows a version is right by itself. `headline` in the model looks for a version that ends with `.0`; for an app with numbers it takes the newest release
whose `step` is `minor`, because the key of a version is a commit.

## The screen

- **The button says the step.** The list for one app: "Release as v1.5.0 to Stage" when it needs a number, "Promote v1.5.0 to Production" when it has one. For several: "Release 3 apps to Stage" when at least one
  gets a number, else "Promote 3 apps to Production". For an environment before `numbersFrom` the text of 18 stays.
- **Each row of the list that needs a number has a field with the proposal.** Under it, in words, why: "after v1.4.2, with 1 new feature". The field says at once when the form is wrong or the number is taken. A number that is
  lower than the highest is allowed, and the row says so. What a person typed stays when the board reads again, and is forgotten when the version in the row changes.
- **A version** is `v1.5.0`, with the commit beside it on the page of the app and in the dialog. Without a number it is the commit.
- **On the page of the app** a row says "Released as v1.5.0" and then its state on each environment. A number that never got there says so: "Released, not on Stage yet".
- After a failure the version keeps its number, and the next proposal is higher.

## Part 1: rules, screen, demo

- In `src/demo/data.ts` the key of a version becomes its commit, and the number stands beside it. The file of the demo gets `"numbersFrom": "stage"` and a prefix for each app of the monorepo.
  Versions that wait on Dev and Test have no number. The apps of 18 stay; the new shop is 19.
- The demo source gives the number when the turn of the app comes, and refuses one that is taken.
- `githubSteps` shows the input `numbers` for the same start by hand.

## Part 2: the live board

**Reading.** One GraphQL request for all apps with numbers, each with its own part:

```graphql
refs(refPrefix: "refs/tags/", query: "checkout-v", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
  pageInfo { hasNextPage endCursor } nodes { name target { oid ... on Tag { target { oid } } } } }
```

- Tried on two real repositories: it costs 1 point with 100 tags. A prefix cannot stand in `refPrefix`, which has to end with `/`. `query` finds it anywhere in the name, so the page filters again.
  Tags with a message (`Tag`) point to the commit one step further.
- **Price: one request more per read,** and one more for each further 100 tags of an app. All pages are read, because the highest number may be old. After 10 pages it is "not known".
- "Contents: read" is enough, which the App has. `step` comes from whole commit messages, which are read already.

**The start.** One new input, only for a target with `numbersFrom`, because GitHub answers 422 to one that a workflow does not declare:

| Input | Meaning |
| --- | --- |
| `numbers` | `checkout@checkout-v1.5.0, kafka@kafka-v4.2.0`: the whole tag for each app that gets one now, in any order. Empty when none does |

**Before the start** the fresh read looks again: a number that is now taken is refused with who has it, and the row gets a new proposal. Nothing is replaced without the person seeing it.

**What the workflow has to do** goes into `docs/requirements.md`:

1. Check in `plan`, for the whole list: the form; the number is free or already on this commit; the version has no other number; each app of the board that needs a number got one. A number for an
   environment before `numbersFrom`, or for a rollback, is refused.
2. **Make the tag last, right before writing the version,** when the turn of the app has come and every check and test has passed. So an app whose turn never comes uses up no number.
3. Make it with `POST /repos/{repo}/git/refs`. GitHub makes a name only once. Never move, replace or delete a tag.
4. **The tag was made and then something failed:** a new try finds the tag on the same commit and goes on. Nothing is made twice.
5. The version file gets the commit **and the digest** of the environment before. Never build again. The tag of the image stays the commit; the number is not written there.
6. The workflow needs "Contents: write" in the repository of the app. `GITHUB_TOKEN` can only write in its own repository, so with the code somewhere else an App is needed. GitHub may refuse it a tag on a commit whose
   workflow files differ from those on the branches; then a person pushes the tag and starts again.

| What happens | Result |
| --- | --- |
| Two people release the same version at once, same number | one tag. The second start finds it, then the check of `seen` decides as today |
| Two versions, same number | the first gets it. The other is refused: "v1.5.0 is the number of 9f31c2e. Look at the board again" |
| An order: the second app fails | the third gets no number and comes back into the list |
| The tag is there, the version was never written | the board shows "Released, not on Stage yet", and the button says "Promote" |
| Somebody moved or deleted a tag | the board shows what Git says now. A rule for tags in the settings of the repository prevents it; private repositories on GitHub's free plan have no such rules |

## Steps, test first

1. The file, `nextNumber` with `numbers.json`, then the rules. For a board without `numbersFrom` the recorded answers of the rules are equal.
2. The demo source, then the screen. **First pull request.**
3. The fake GitHub gets tags: light, with a message, more than 100, other prefixes. Then reading, the start, the requirements. **Second pull request.** Last, the refusal of part 1 goes away.

## Acceptance criteria

- `npm run check` passes, with the network switched off for part 2.
- **A board without `numbersFrom`:** `two-environments.ts` and `live.spec.ts` keep their expectations, the start is equal byte for byte, and no request for tags is sent.
- Part 1, in a browser: a version goes from Dev to Test without a number, gets v1.5.0 with the release to Stage, and the button for Production says "Promote v1.5.0". A version that fails on Stage keeps its number, and its fix is proposed higher.
- Part 2, on the fake GitHub with **two** environments: "Release as v1.12.0 to Production" sends `numbers`, and a rollback sends it empty.
- Tests by name: each line of the table above; two numbers on one commit; `v2.0.0-rc1`; a tag by hand; 101 tags; tags that cannot be read; no number yet; changes that are not known; a version from the time before; `crm-v` beside `old-crm-v`.
- With the keyboard alone: change the number, make a mistake, hear it, correct it, approve. 360 px, light and dark.
- **To look at:** the list with one, with several and with mixed apps, and the page of an app after a failure on Stage.

## Not in this task

Release notes, numbers for a whole list, pre-releases, and releases by tag (`"type": "tag"`), where the tag itself deploys.
