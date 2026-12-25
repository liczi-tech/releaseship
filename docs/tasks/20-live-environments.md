# 20 The live board releases to more than one environment

Depends on: part 2 of [22](22-released-versions.md), which changes the same files and is needed first. Can run beside [19](19-demo.md).

## Goal

A board whose file says so releases to Test, Stage and Production on GitHub, with the choice from 18. A board without the new field sends the
same start as today, byte for byte.

## What the workflow gets

Only for a target with `environments` ([the field](18-several-environments.md#the-file)):

| What | How |
| --- | --- |
| Input `environment` | the id, such as `stage`. **Never sent otherwise:** GitHub answers 422 to an input that a workflow does not declare |
| Name of the run | the id at the end: `Release checkout@…, catalog@…: stage` |
| `seen` | what that environment ran when the person looked |
| Jobs | as today, with the id of the app. One run releases to one environment |
| Result | the status `argocd/<environment>/<app>`, as today |

```yaml
run-name: "${{ inputs.dry_run && 'Show' || 'Release' }} ${{ inputs.several || inputs.app }}: ${{ inputs.environment }}"
```

`listIn` in `src/github/runs.ts` already accepts text after a colon, so older names stay readable. The workflow must refuse an environment that is not in its
list, and one that is missing: it never falls back to production.

`docs/requirements.md` gets the input, the name, and "the environment before" where it says "test" today. The settings of
Argo CD for production count for every environment that is released to. `docs/configuration.md` loses the note that the page refuses the field.

With `numbersFrom` ([22](22-released-versions.md)) the input `numbers` goes along as it does for two environments: filled for a version that needs its number now, empty for Test and for a promotion.

## Reading

**The history of every environment is read already,** and only production's is shown. So the board keeps all of it, and choosing another
environment asks GitHub for nothing. Measured on the fake GitHub with 30 versions per app, on the code of today, until a release or a rollback can be picked:

| Requests | 2 environments | 4 environments |
| --- | --- | --- |
| 11 apps, first read / each later one | 12 / 5 | 14 / 7 |
| 30 apps, first read / each later one | 23 / 8 | 29 / 14 |

The tags of 22 are one request more, only for a board with numbers.

- **The releases of an app are the versions of all its environments.** Today they come from the last two only, so a version that is
  only on Dev is missing, and its place on the matrix has no title or changes. The order still comes from the commits.
- `tested` for each environment that is a gate, `deployments` for each that can be released to. For those the author (`Released-by`) and merged
  branches are looked at as for production today.
- **The id of a deployment gets the environment:** one commit can change two of them.
- With more environments the newest 100 commits reach less far back. The rule of today holds for each gate: look further while a result that counts is missing, up to the
  same number of pages, and then say "not known".
- `src/github/progress.ts` reads the file and the status of the environment of each run, still in one request.

## Runs

- The environment of a run is the text after the colon when the target names it, or what this tab sent. For a target without `environments` it is always the last one.
- Anything else is null: the page says that the environment is not known, and only a rollback of its apps can start meanwhile.
- A start whose answer was lost is recognised by its list **and** its environment.
- **When the chosen environment vanishes from the file,** the page must not change silently to the last one. Today it would: with ticks for Stage and for Production,
  the next read turns "Approve and deploy 1 app to Stage" into "Approve and deploy 1 app", with the list of Production. This cannot happen while the page refuses the
  field. So before the refusal goes: the button names the environment whenever the address asks for another one than the page shows (`named` in `src/ui/Board.tsx`), and the
  page says that the chosen one is gone, also to a screen reader. A test by name for it.

## A configuration change

`App.configuration`, optional: folders with nothing but configuration, for example `["proxy/routes"]`. Beside `paths`, not inside one, or it is a mistake in the file.
Their commits belong to the changes of the app. `Release.configuration` is true only when every change of the release touches such a folder and none touches
`paths`; null when that cannot be told. It counts towards the 20 paths of an app. Contract, schema and `docs/configuration.md` get it.

## Steps, test first

1. A start for a board of today, recorded before the change, and compared after it: the same address and the same body.
2. Reading: today's boards against the reader of before (`same-board.test.ts`), then random histories with four environments: for each neighbouring pair the
   verdicts are those of a board that has only these two.
3. Runs, progress, start. The fake GitHub answers 422 to an input that its workflow does not declare.
4. Configuration folders. Last, take the refusal and the sentence of 18 away, and correct `docs/`.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- For a board without the field, the recorded start is equal, and `same-board.test.ts` passes unchanged.
- In a browser on the fake GitHub: release to Stage, roll back there with a block, then see that Production refuses that version.
- The same with `"numbersFrom": "stage"`: to Test without a number, to Stage with one, to Production with the same one and an empty `numbers`.
- Tests by name: the environment is missing in the name of a run; it names an unknown one; two runs of one app to two environments; Stage changed since the
  person looked; one commit that changes Test and Stage; a lost start to Stage beside a run to Test.
- `npm test` prints the table above for the new code. At most 40 requests for the first read of 30 apps with 4 environments and 16 for a later one.
- `public/_headers`, `server/` and `functions/` do not change, and the App needs no new right.

## Not in this task

Different workflows for different environments of one app. The proof on the real GitHub is step H in the [plan](../plan.md).
