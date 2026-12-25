# 25 An app tour, and a way on when something is not set up

Depends on: 18. Asked for by the owner on 25 December 2026: a tour of the board behind a button at the top right, a button to this project on GitHub, and a way to the documents when a repository is not set up.

## Goal

Somebody who sees the board for the first time learns in a minute what it shows and how a release goes out. Somebody whose setup is not complete learns what is missing, and gets to the part of the guide about exactly that.

## Rules

- **The tour never does anything.** It does not start, pick, approve or choose, and a click beside a step reaches nothing. At the end the person is where he was.
- **It points at the real board.** A step that has nothing to show on this board is left out, and the count is right.
- **Only the demo offers it by itself,** as one quiet line, once on each device. On a real board only the button opens it. On the list of boards the button leads to the tour in the demo.
- **The button to the project** is a plain link. No star count, no request, no new origin.
- **Each message about something that is not set up has one button "Open setup guide"** to its own section of [setup.md](../setup.md), in a new tab, and the page has "Check again". Nobody is sent there by himself, because the reason would be gone.
- **A failure of GitHub or of the network is not a missing setup** and leads nowhere.
- **The page never says that a repository exists which GitHub does not show.**

## Where

- `src/ui/Tour.tsx`: the tour, and the corner with the two buttons.
- `src/ui/guide.ts`: the address of the project, and which heading belongs to which case.
- `src/contract.ts`: `guide` in `Gap` and in `Problem`. The source knows the case, so the page does not have to recognise a sentence.
- `docs/setup.md`: the guide. Its headings are addresses: whoever changes one changes `src/ui/guide.ts` too.

## Tests

- `test/browser/tour.spec.ts`: every step finds its target, in the demo, on a board with two environments and on one that only shows; nothing is started; keyboard, 360 to 1920 px, forced colours.
- `test/browser/setup.spec.ts`: each case leads to its section, "Check again" sees that it was corrected, and a failure of GitHub leads nowhere.
- `test/guide.test.ts`: every section is there, under the anchor that GitHub makes of its heading.

## Not here

The stories of the demo ([19](19-demo.md)). The last step of the tour is the place for a link to them.
