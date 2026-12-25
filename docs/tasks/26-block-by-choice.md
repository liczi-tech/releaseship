# 26 Going back blocks a version only when somebody asks for it

Depends on: 18. Asked for by the owner on 25 December 2026, after his first real rollback: "Block" was ticked beforehand, he did not notice it, and the version he only wanted to try could not be released again.

## Goal

A rollback changes what runs and nothing else. Blocking a version is a second decision, and a person makes it by a click.

## Why

Taking a block back costs more than setting it. On a live board nobody can do it on the page (`can.unblock` is false there): it needs a change of the file with the blocked versions, often a pull request.
A version that is released again by accident is asked for once more anyway, by the list and "Approve and deploy".

## Rules

- **"Block" is not ticked** when the dialog opens, on every board, in the demo, and for every environment. It is not remembered from the last time either.
- **The line says what a tick does,** before somebody sets it: "Block 2.6.0, so nobody can release it again". With several environments: "Block 2.6.0 for every environment, …", as today.
- **With the tick set,** the field for the reason appears below it, and where `can.unblock` is false one sentence more: "To take it back, somebody has to change the file with the blocked versions." With a link to that file, when the board knows it.
- **Without the tick** no reason is asked for and none is sent: `block` is `null`. A reason that was typed before the tick was taken away is not sent.
- The field appears without moving the buttons under the pointer: its place is kept, or it opens below them.
- After a rollback without a block the version can be released again like any other. The page of the app shows that it was taken back, as the history does today.
- The rules, the workflow and its inputs do not change. An empty `block` already means "no block".

## Where

- `src/ui/AskDialog.tsx`: `useState(true)` for `block`, the line with the checkbox, and the field for the reason.
- `docs/trial.md`: step 4 says "keep the block". It has to say "tick Block".
- `docs/tasks/19-demo.md`: the story "A configuration change that breaks" goes back **with** a block, so it needs the click on "Block" as a step of its own.
- `docs/design.md` and `docs/decisions.md`: the decision in one line. `CHANGELOG.md`: a line, because people see the difference.

## Tests

- Today's tests expect the tick: `demo.spec.ts` ("with a block and a reason", "without a block"), `environments.spec.ts` (a rollback on Stage) and `states.spec.ts` ("a refused rollback", which expects `block: 'Rolled back'`). They change to the new rule, and the ones with a block click it.
- The dialog opens without the tick, also the second time after it was set and cancelled.
- A rollback without a touch of the checkbox sends `block: null`, and the version can be added to the list again.
- Tick, reason, untick, send: `block: null`.
- Tick without a reason: "Rolled back", as today.
- `can.unblock` false and true: the sentence about the file is there, and is not.
- By keyboard and at 360 px.
