# 22 Released versions: the release workflow of an app gives a version its number

Two pull requests. **Part 1**, the rules, the screen and the demo, depends on 18 and comes before [19](19-demo.md). **Part 2**, the live board,
depends on part 1 and can run beside 19. It comes before [20](20-live-environments.md).

## Goal

```text
dev, test   abc1234             every merge, by itself or by a click, without a number
               |  [ Release ]   the release workflow of the app: what it does is up to the project
test        abc1234, v1.5.0     the same version has a number now, wherever it is
               |  deploy
stage       abc1234, v1.5.0     only versions with a number
               |  deploy
prod        abc1234, v1.5.0     the same image, no new build
```

Decided by the owner on 25 December 2026 ([decisions 47 to 50](../decisions.md)), in place of a first plan in which the board proposed the number. **The board gives out no numbers.** It starts a workflow and shows what came out.
It is a choice for each project: a board that does not ask for it keeps its file, its workflow and its texts.

## The file

```json
"release": { "workflow": "release.yml", "before": "stage" },
"apps": [ { "id": "checkout", "repo": "harbor-shop/shop", "tagPrefix": "checkout-v", "target": "cluster" } ]
```

- **`release.workflow`:** the file name of the workflow. It is in the `repo` of each app.
- **`release.before`:** the first environment that takes only versions with a number. All after it do too. It has to be one that the board releases to. Missing `release`: no numbers, and nothing changes.
- **`tagPrefix`**, in an app: what stands before the number in the name of the Git tag. `v` when missing. Letters, digits, `.`, `_`, `-` and `/`, at most 60, no digit at the end, and it makes a valid tag.
- **`"release": null`**, in an app: it has no release workflow, such as a Kafka from outside, and goes on without a number. An app that is released by a tag (`"type": "tag"`) has none either: there the tag itself deploys.
- Two apps with the same `repo` need different prefixes. The exception is one code in several places ([10](10-shared-versions.md#part-1-rules-with-22a)).
- `validateFoundConfig` refuses `release` until part 2.

## What the release workflow has to do

Everything else is up to the project: how it counts, release notes, a scan, a changelog.

1. **Take the input `sha`,** the full commit, and `app`, the id on the board, for a repository with several apps.
2. **End with a Git tag** `<tagPrefix>1.5.0` **on exactly this commit.** A tool that first makes a commit with a changelog and puts the tag on that one does not fit: nobody could tell which version has the number.
3. **Build nothing again.** It adds `v1.5.0` as a second tag to the image that is there (the same digest), so that the registry and Git say the same.
4. **The Git tag comes last,** because the deployment waits for it. The tag at the image comes before.
5. Run again for the same commit it finds what is there and succeeds. A tag is never moved.

**What Argo CD gets stays the commit and the digest:** `newTag: sha-<40 characters>` and `digest: sha256:…`. The number is for people and is not written there, because a tag of an image can be overwritten.

## The rules (`src/model.ts`)

- **The tile "Release" stands before the first environment of an app that needs a number.** It releases what is on the environment before it, under the same rules as a deployment there: healthy, not blocked, everything read.
- **A deployment of a version without a number starts both at the click:** the release workflow, and the workflow that deploys. **The gate is in the one that deploys:** it writes nothing until the tag is there. So the page can be closed.
- The release fails, or no tag comes in time: nothing is deployed, and the run says why. A new try starts both again.
- A version with a number starts only the deployment. Before `release.before` nothing is released.
- **The release was fine and the deployment fails:** the version keeps its number.
- **Going back starts no release.** A version from before that ran there can come back without a number.
- In an order all releases begin at the click, and only the deployments wait for each other. So a number can exist for a version that did not go out. The board says "Released, not on Stage yet".
- One code in two places has one release for both.
- **Tags that could not be read are not "no number":** then only a rollback can start.

## What a number is

- **Git tags are the only source.** A tag counts when it is the prefix and then exactly three whole numbers without leading zeros. `v2`, `v2.0.0-rc1` and other tags are ignored.
- The board writes `v1.5.0` for every app, whatever the prefix, and the commit beside it.
- A commit with several numbers shows the highest. The page of the app names the others.
- A tag made by hand is a number like any other. It deploys nothing.

## Contract

| Type | Change |
| --- | --- |
| `BoardConfig` / `App` | `release?: { workflow, before }` / `tagPrefix?: string`, `release?: null` |
| `Release` | `numbers?: string[] \| null`, highest first. `[]`: none. null: could not be read. Missing: this app has no numbers |
| `Snapshot` | `releasing?: { app, version, state: 'running' \| 'failed', url }[]` |
| `Source` | `makeRelease?(app, version)`: only the release workflow |

## The screen

- **On the page of an app** a small tile "Release" stands between the environments, with its state and the button. Each card shows the number and the commit.
- A row of the table says "Released as v1.5.0", with its commit.
- **In the list** a version without a number says that its release runs first. While it runs, the deployment says "Waits for its release".
- "Do it in GitHub instead" names the release workflow first, with its two inputs.

## Part 1: rules, screen, demo

In `src/demo/data.ts` the key of a version is its commit, and the number stands beside it. The demo source plays both workflows. "Make the next deployment fail" also counts for a release that somebody starts with the tile.

## Part 2: the live board

**Reading.** One GraphQL request for all apps with a release, each with its own part:

```graphql
refs(refPrefix: "refs/tags/", query: "checkout-v", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
  pageInfo { hasNextPage endCursor } nodes { name target { oid ... on Tag { target { oid } } } } }
```

- Tried on two real repositories: it costs 1 point with 100 tags. A prefix cannot stand in `refPrefix`, which has to end with `/`. `query` finds it anywhere in the name, so the page filters again.
  Tags with a message (`Tag`) point to the commit one step further.
- **Price: one request more per read for the tags,** and one more for each further 100 tags of an app, until every version on the screen has its answer. After 10 pages it is "not known".
- **And one for each repository with a release workflow, for its last runs** (changed while building): only so the board sees the release that somebody else started, or this person before a reload, and does not start a second one. The name of the run has to say what it releases: `run-name: "Release ${{ inputs.app }}@${{ inputs.sha }}"`.

**The start.** The release first, then the deployment:

- GitHub refuses the release: the deployment is not started, and the page says why.
- No answer for the release: it may run. The deployment is not started, nothing is sent again, and the app is held as after every start without an answer.
- The release was taken and the deployment refused: the version gets its number, and the page says that nothing is deployed.

**A change for security.** Until now a file can only start workflows of its own repository. With this it can also start `release.workflow` in the `repo` of an app, which has to belong to the same owner. The page names that repository before the
click. `validateFoundConfig`, [SECURITY.md](../../SECURITY.md) and the threat table say so, and the App has to be installed there with "Actions: write".

**What the workflow that deploys has to do** goes into [requirements.md](../requirements.md):

1. Read `release` and `tagPrefix` from the board file. For an environment that needs a number, wait in the job of the app until a tag of the right form is on this commit. At most as long as the project says.
2. The release run for this commit ended without a tag, or the time is up: `Refused: …`, and nothing is written.
3. It needs to read the repository of the app. It does not start the release and makes no tag.
4. It takes the commit **and the digest** from the environment before.

## Steps, test first

1. The file, then the rules. For a board without `release` the recorded answers of the rules are equal.
2. The demo source, then the screen. **First pull request.**
3. The fake GitHub gets tags and a release workflow: light tags, tags with a message, more than 100, other prefixes. Then reading, the two starts, the requirements. **Second pull request.** Last, the refusal of part 1 goes away.

## Acceptance criteria

- `npm run check` passes, with the network switched off for part 2.
- **A board without `release`:** `two-environments.ts` and `live.spec.ts` keep their expectations, the start is equal byte for byte, and no request for tags is sent.
- Part 1, in a browser: the tile gives the version on Test its number and deploys nothing; a deployment to Stage starts the release on the way; one to Production does not; a release that fails deploys nothing and can be tried again; a version that
  fails on Stage keeps its number.
- Part 2, on the fake GitHub: the two starts in this order and with the right inputs; each of the three cases under "The start"; a rollback starts one workflow.
- Tests by name: two numbers on one commit; `v2.0.0-rc1`; a tag by hand; 101 tags; tags that cannot be read; a version from before; `crm-v` beside `old-crm-v`; a release workflow of another owner is refused.
- With the keyboard alone. 360 px, light and dark.

## Not in this task

Proposing or checking a number, release notes, pre-releases, and releases by tag (`"type": "tag"`), where the tag itself deploys.
