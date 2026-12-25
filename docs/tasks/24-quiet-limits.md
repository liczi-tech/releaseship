# 24 The reading limit is told where somebody meets it

Depends on: 18. Asked for by the owner on 25 December 2026, on a live board: the sentence "No result for older deployments: only the last 100 commits of …, branch main, were read." is not needed above the board. Show it when
somebody really reaches the limit, on the page with the history.

## Goal

A board that works says nothing about how far back it reads. Who looks through the history to its end learns there why the older lines have no result.

## Rules

- **Not on the dashboard, and not above or below any page.** Today `src/ui/Board.tsx` shows every gap without an app there. This one is a limit that we chose, and nothing is wrong.
- **On "Deployments", at the end of the list,** and only when both are true: "Show older" has nothing more to show, and at least one line of the list as it is filtered now has no result because of the limit. The sentence
  is quiet, without the colour of a warning: "Results are read for the last 100 commits. Older deployments are listed without one."
- **On the page of an app, under its releases,** by the same two rules. The limit of the version file ("only the last 30 changes … were read") is the same kind of thing and follows the same rules.
- **A line without a result says so itself,** in words, as today. It must never look healthy or failed.
- **All other gaps stay where they are:** GitHub did not answer, few requests are left, a version that cannot be read, and no result for the version that runs now. Those need somebody to look.
- What may be released does not change. The gap stays in the snapshot, because the rules read it. Only the place where it is shown is another one.

## Where

- `src/github/read.ts`: the two gaps get a mark of their own, so that the page does not have to recognise a sentence.
- `src/contract.ts`: the mark in `Gap`.
- `src/ui/Board.tsx`, `src/ui/Deployments.tsx`, `src/ui/AppPage.tsx`.

## Tests

- A board that reaches the limit: nothing on the dashboard, nothing on "Deployments" before the end of the list, the sentence at its end.
- A filter on an app whose lines all have results: no sentence.
- A real gap at the same time is still shown at the top.
- Loading the older part does not move what somebody reads.
