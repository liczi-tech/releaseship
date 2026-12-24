# 05 Live end to end, and the documents

Depends on: 02, 04 and 09.

## Goal

The live page works in a real browser from the sign-in to a rollback, against a GitHub that plays along. The
documents say what exists now, and the owner has a short guide for his first trial run.

## Read first

- `AGENTS.md`, `docs/plan.md` (steps A to E), `docs/decisions.md`, `docs/tasks/06-static-page.md`
- `src/main-live.tsx`, `src/live/`, `src/github/`, `scripts/preview.ts`, `test/fake-github.ts`,
  `test/browser/states.html`, `test/browser/states.tsx`, `test/browser/live.spec.ts`, `test/browser/login.spec.ts`
- `README.md:8-11`, `:44-101`, `SECURITY.md`, `docs/design.md`, `docs/comparison.md:13`

## Contract

`scripts/preview.ts` serves the built page and the function, with `test/fake-github.ts` as the `fetch` of the
function. In the browser, Playwright answers `https://github.com/**` and `https://api.github.com/**` from the same
fake, with GitHub's headers for other sites. The tests sign in as in `test/browser/login.spec.ts`. Extend what the
earlier tasks left for `live.spec.ts` instead of starting a second one. Nothing in `src/` or `server/` gets a switch
or a variable for tests: the fake comes in through the arguments that exist.

The fake can be told, per test: which app fails, that `plan` refuses, that the answer to the dispatch is lost, that
GitHub is down, that a person changes a version in Git, and that it goes to the next step now. Tests do not wait for
real minutes: polling times are arguments of `createLiveSource`.

`test/browser/states.tsx` can play any state or answer without GitHub. Use it for what the fake GitHub cannot reach.

### What real data looks like

Task 03 found these. The page has to survive all of them, and none may look like good news:

- A version that names no commit has an empty `title` and `by`.
- The oldest deployment that was read can have `by` and `url` null. Its `at` is then only the latest possible time.
- Gaps about blocked versions, and about results that were not read, have `app: null`.
- Results are read only back to the current versions. Older deployments are often `unknown`, so a rollback to them is
  offered as `unsure`.
- The first read of a large board takes a while, but no longer a minute. Measured on a real board of 13 apps and 278
  versions: 54 requests and 19 seconds. Before task 09 it was 220 and 40.

## Steps, test first

1. `test/browser/live.spec.ts`, on roles and names as in `demo.spec.ts`:
   - an app with no result on test cannot be added, and the page says why;
   - an app with `target: null` and one with a tag show what waits and the manual step, and no checkbox;
   - add two, order them, approve; both go through; the dashboard shows the new versions without a reload;
   - three in an order, the second fails: the third is back in the list, and nothing claims what runs for the second;
   - rollback with a block and a reason: the workflow got both, and the version then shows as blocked, with a link
     instead of "Unblock";
   - a rollback starts while the same app is still deploying;
   - `plan` refuses with two sentences: both are on the page, and the list is back;
   - somebody changed production in between: the page says so and shows the new version;
   - the answer is lost: the page tells the person to look in GitHub, holds these apps, and the fake saw one
     dispatch. A rollback of a held app goes out only after the person confirms;
   - GitHub is down, then back: old data with its age, then new data;
   - a row is being dragged and the focus is in the search field while new data arrives: neither is lost;
   - `"dryRun": true` says so on every page, and the workflow got `dry_run`. Somebody removes it while the list is
     open: the approval is refused, and nothing started;
   - the first read takes long: the page says that it is still reading, and that a large board can take half a minute;
   - the 8 hours end while a release is running: the page says so, and after a new sign-in the run is still there;
   - a reload during a release: still signed in, and the run is there again with its apps;
   - two people approve the same app at the same moment: one goes out, the other page says why not;
   - signing in as a second person: nothing of the first person's data or list is left on the page;
   - somebody without write access approves: the page says that GitHub refused and that nothing started;
   - keyboard only: the whole way from the dashboard to an approved list;
   - 360 px, light and dark; no message in the console; "Made by Liczi Tech" is there and covers nothing; the token
     is only in requests to GitHub and in the one that ends it.
2. Fix what these find, where it belongs: rules in the model, reading in `src/github`, drawing in `src/ui`.
3. **Documents.** Say it once, link to the rest.
   - `README.md`: status, a section "Use it on your repositories" (requirements, configuration, the App, the
     public page or [your own](../hosting.md), the trial run), the roadmap. Nothing may still say that the board
     does not connect to GitHub.
   - `SECURITY.md`: "Today" describes the page, and the table of risks says what is built.
   - `docs/design.md`: the open questions that are answered, and the requests as they were measured.
   - `docs/requirements.md`: the workflow writes each refusal as `::error::`, at most 10 per step; `app` has to be
     sent even with a list; `block` belongs to the whole call.
   - `docs/configuration.md`: an example with one app that is only shown.
   - `docs/trial.md`: steps B and C of the plan as a checklist of one page: what to run, what to look at in GitHub,
     what proves it, how to stop. Include the first real dispatch: does the page show the run's address, and does
     GitHub name the owner as the one who started it? Include what no test has seen: a private repository, single
     sign-on, a real result from Argo CD, the real file with blocked versions, Safari, dragging by touch, a screen
     reader. Step C runs at a real customer: an owner there installs `releaseship` on the chosen repositories. **The
     customer's name, repositories and hosts stay out of the page, the pull request and every screenshot.**
   - `docs/comparison.md:13`, `CHANGELOG.md`, `docs/plan.md`.
4. Read every changed document once for names of clients, repositories, hosts and people.

## Acceptance criteria

- `npm run check` passes with the network switched off, on Node 22 and on the newest Node.
- `npx playwright test live --list` shows every line of step 1.
- `grep -rnE "does not connect|nothing here is implemented|not deploy anything yet" -i README.md docs SECURITY.md`
  finds nothing.
- Every relative link in the changed documents leads to a file that exists. Show the command you used.
- In a browser test the fake shows none of the repositories of `examples/monorepo.json`: the board names what it
  cannot read instead of showing an empty or a healthy one.
- `git diff <merge of 06> --stat -- public/_headers server functions` is empty.

## Not in this task

A real dispatch, which is the owner's step B. Finding boards (07), tags, drift, saving the list.
