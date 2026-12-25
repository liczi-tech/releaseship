# 17 A quiet matrix

Depends on: 14. Asked for by the owner on 25 December 2026, after watching a real release: "not repeat text info on main matrix when
deploy is ongoing, just show progress bar, on right pane write details as it is".

## Goal

While an app deploys, its cell in the matrix shows the mark, the version and the bar. The words are in the list on the right and on
the page of the app.

## Rules

- **Only the bar** while the run goes on, also while the app waits for its turn: no sentence, no time, no hint, no "Try 2", no link.
- **The words stay in the matrix** where a bar alone would hide that something is wrong or not known: nobody knows how the run ended,
  a failure after the run ended, a trial whose workflow runs the app anyway, and what was seen last before the sign-in ended.
- **A failure that Argo CD reports while the run goes on** is the thick part of the bar, and "failed" in its name. It can be told without
  colour, and also where the system replaces the colours of the page.
- **The list, "Deployments" and the dialog** did not change. The page of an app followed with 18: there too only the bar, because the list beside it has the words.
- **The row keeps its height** from one part to the next.

## Acceptance criteria

- `npm run check` passes.
- For each part, for waiting, for a trial and for a failure: the cell has the version and the bar, and the list has all its words.

## Not in this task

Any change to what the list tells.
