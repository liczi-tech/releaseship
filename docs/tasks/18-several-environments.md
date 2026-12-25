# 18 Release to more than one environment: the rules, the screen, the demo

Depends on: 17 (the quiet matrix changes the same cells, so start from its result). One pull request.
The live board does the same in [20](20-live-environments.md), the new shop of the demo comes in [19](19-demo.md).

## Goal

On the demo a person chooses "Release to: Test, Stage or Production", approves a list for it, and rolls back there, with the
rules that production has today. A board that can release only to its last environment looks and works as before.

## What is true today

- The last environment is built in: `lastEnv()` in `src/model.ts`, `last` in `src/ui/`, `production` in `src/github/read.ts`,
  `env` in `src/github/progress.ts`, `LAST` in `src/demo/source.ts`. `Deployment`, `Run` and `ReleaseRequest` name no environment.
- "on test" and "on production" are fixed words in `WHY_NOT`, whatever the environments are called.
- **Four environments do not fit.** At 1280 px a column gets 64 px and every version runs into the next cell. The way on the page of
  an app breaks into two rows. With a mark of 20 px, the time under it, 8 px at the sides, and 17 % and 25 % for the outer columns, each gets 84 px and all fit.
- The page of an app writes "Automatic" on every line before production. The board does not know that.
- The live page ignores a field in `targets` that it does not know. A file with the new field would release to production with a
  workflow that expects to be told the environment.

## The file

A `pin` target can say which environments its workflow releases to:

```json
"cluster": { "type": "pin", "repo": "harbor-shop/infra", "workflow": "release.yml", "environments": ["test", "stage", "prod"] }
```

- **Missing: only the last one,** and nothing changes. This field alone decides; more columns in `environments` do not.
- At least two different ids of the board, with the last one and without the first. The first is deployed by the pipeline.
- Each of these ids has the form of an app id (letters, digits, `.`, `_`, `-`): it goes into an input, the name of a run and a status.
- The rule "target and version file name the same branch" holds for each of them.
- Contract, schema, `validateConfig` and `docs/configuration.md` get the field. **`validateFoundConfig` refuses it until 20:**
  `target "cluster": this page can only release to Production yet. Leave "environments" out.`

## Contract

| Type | Change |
| --- | --- |
| `Target` (`pin`) | `environments?: EnvId[]` |
| `ReleaseRequest` | `env: EnvId`. One request, one environment |
| `Run` | `env: EnvId \| null`. null: nobody can tell |
| `Deployment` | `env: EnvId`. The list has every environment that can be released to |
| `Release.tested` | `Partial<Record<EnvId, 'healthy' \| 'failed' \| 'unknown'>>`, by environment. Missing: the source does not say |

The live source fills these for the last environment and the one before it, and refuses a request for any other.

## Rules (`src/model.ts`)

- Every rule about production takes the environment as an argument: `gateEnv`, `releaseAction`, `unreadTo`, `appStatus`,
  `earlierVersions`, `wayBack`, `neededRows`, `planList`, `githubSteps`, `releasedSince`, `fateOf`, `isRunFor`; `checkSeen` and `checkFresh`
  take it from the request. `lastEnv` stays only as the default.
- **An app can be released to an environment** when the app has it, its target names it (or it is the last one), and it is not the
  first one of this app. An app that has only the last one stays as today (`"gate": "none"`).
- The gate is the environment **of this app** before it: healthy there, as production asks today. `"gate": "none"` counts for all.
- "Ran there", "current", "back to what still runs" and "changed since you looked" look only at deployments to that environment.
- **A block belongs to the version** and counts for every environment. The file of blocked versions stays as it is.
- An app in a run is busy only for the environment of that run. A run whose environment is not known makes it busy everywhere.
  A rollback is treated as today.
- New reason `pipeline`: "is deployed to Dev by the pipeline", with the name of the environment. It is not something that needs attention.
- Sentences use the names from the file: "is not healthy on Stage".

## The screen

**One choice, "Release here", in the head of each column of the matrix** and on the cards of the page of an app. Deployments has no columns, so there it is a bar
([decision 39](../decisions.md)). It is there only when the board has more than one environment to release to.

- **Address:** `#/?to=stage`, `#/apps/checkout?to=stage`, `#/deployments?to=stage`. Without `to`, or with one that cannot be released
  to: the last one. Every link in the page keeps it. Back undoes a choice. Choosing keeps the focus on the choice.
- **Each environment has a list of its own,** with its order. Choosing another one shows its list, and nothing is lost. What a run did not start goes
  back to the list of *its* environment, not to the one on the screen.
- **Where a click goes is said in words,** at each of these places:

| Place | Says |
| --- | --- |
| head of the chosen column | the name and "Release here", filled and with a check mark; the column has a tint and a frame. The others say the same without them |
| groups and last column | "Ready for Stage", "Waiting for Stage" |
| the list | "To deploy to Stage", "Approve and deploy 2 apps to Stage" |
| dialog | "Roll back Checkout on Stage" |
| a run, its result, toast, screen reader | the environment **of the run**: "Runs on Stage" |

- The matrix shows runs in the column of their environment, whichever is chosen.
- **More than two environments:** narrow cells as measured above. Five stations of the way stand in one row at 1280 px, and below each other at 360 px.
- **The lines of the way:** "Automatic" before the first environment, "Manual, 2 waiting" before one that can be released to, "Another way" before the others.
- **The table of an app:** the release, the environment before the chosen one, and the chosen one.
- **A live board with more than two environments** says once: "New builds are not visible: this page lists only what reached Stage, and
  releases only to Production." Until 20 that is so.
- Without a choice every text stays as it is today, except the names in the sentences of `WHY_NOT`.

## The demo

- `src/demo/source.ts` plays a deployment to the environment of the request.
- `src/demo/data.ts`: Dev and Test come before what is called Test today, which becomes Stage. The apps and what they show stay.
  On Dev and Test some versions are newer, so that something waits for each environment. The target `cluster` names test, stage and prod.

## Steps, test first

1. Copy today's `src/demo/data.ts` to `test/fixtures/two-environments.ts`. `model`, `rules`, `config` and `demo-source` tests use the copy from
   now on (`createDemoSource` takes the data). **What they expect does not change.** This shows that boards of today stay as they are.
2. The contract and the file. Then the rules, with this test: put the two environments of the copy as neighbours into a board with
   four, at each of the three places. For every app and version, `releaseAction` and `appStatus` answer the same as for two.
   Apps with one environment or a target by tag are compared only at the last place; before it they are `pipeline` or go another way.
3. The demo source, then the screen.
4. Tests for: a list per environment; a run to Stage that stops while Production is on the screen; one app in two runs to two
   environments; the block on Stage that stops Production; a run without a known environment; the address with a wrong `to`; the dialog
   that stays with its environment while the choice changes behind it.

## Acceptance criteria

- `npm run check` passes.
- Step 1: `git diff` of the four test files shows changed imports and added fields, and no changed expectation except the names in
  `WHY_NOT`. The same for `live.spec.ts` and `states.spec.ts`. The pull request lists each changed line of text.
- `grep -n "environments.at(-1)" -r src` finds only the default in the model, `src/github/` and `validateConfig`.
- A browser test measures at 1280, 1100 and 360 px that no version on a board with four environments is wider than its cell, and that the page does not scroll sideways.
- A browser test releases one app to Test, then Stage, then Production, and after each step only that environment has changed.
- With the keyboard alone: choose Stage, tick an app, approve. The screen reader text names Stage.
- **To look at:** `npm run bundle`, then open `dist/releaseship-demo.html`. Screenshots of the matrix with each choice, one page of an app and the
  dialog; light, dark, 360 px. Somebody who has not seen it says for each which environment a click changes.

## Not in this task

Starting a live workflow for another environment, new apps, commits and stories in the demo.
