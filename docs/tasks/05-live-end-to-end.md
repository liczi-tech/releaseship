# 05 Live end to end, and the documents

Depends on: 02 and 04.

## Goal

The board and the live server work together in a real browser, against a GitHub that plays along. The documents say
what exists now, and the owner has a short guide for his first trial run.

## Read first

- `AGENTS.md`, `docs/plan.md` (steps A to D), `docs/decisions.md`
- `src/main-live.tsx`, `src/live/source.ts`, `server/local.ts`, `test/fake-github.ts`, `test/browser/states.html`
- `README.md:8-11`, `:44-101`, `SECURITY.md:9-27`, `docs/design.md`, `docs/comparison.md:13`

## Contract

`test/browser/live-server.ts` starts the real `server/local.ts` and `server/api.ts` on the built page, with
`test/fake-github.ts` as `fetch` and an invented token. Nothing in `server/` gets a switch or a variable for tests: the
fake comes in through the arguments that exist.

The fake can be told, per test: which app fails, that `plan` refuses, that the answer to the dispatch is lost, that
GitHub is down, that a person changes a version in Git, and that it goes to the next step now. Tests do not wait for
real minutes: polling times are arguments of `createLiveSource` and `createApi`.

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
   - the answer is lost: the page tells the person to look in GitHub, and the fake saw one dispatch;
   - GitHub is down, then back: old data with its age, then new data;
   - a row is being dragged and the focus is in the search field while new data arrives: neither is lost;
   - the dry run says so on every page;
   - keyboard only: the whole way from the dashboard to an approved list;
   - 360 px, light and dark; no message in the console; the token is nowhere in the page or its requests.
2. Fix what these find, where it belongs: rules in the model, reading in the server, drawing in `src/ui`.
3. **Documents.** Say it once, link to the rest.
   - `README.md`: status, a section "Use it on your repositories" (requirements, configuration, `npm start`, the
     trial run), the roadmap. Nothing may still say that the board does not connect to GitHub.
   - `SECURITY.md`: "Today" describes the local server, with a table of risks and rules like the one for the planned
     function. Name the limit: another program or account on the same Mac can reach the port, and a program can send
     any `Origin`. The checks stop other websites, not local software.
   - `docs/design.md`: "Parts" with both ways to host, the open questions that are answered, and what the board reads.
   - `docs/requirements.md`: the workflow writes each refusal as `::error::`, at most 10 per step; `app` has to be sent
     even with a list; `block` belongs to the whole call; inputs reach a script through `env`, never inside `${{ }}`;
     the token of the hosted version also needs "Checks: read".
   - `docs/configuration.md`: an example with one app that is only shown.
   - `docs/trial.md`: steps B and C of the plan as a checklist of one page: what to run, what to look at in GitHub,
     what proves it, how to stop. Include the first real dispatch: does the page show the run's address?
   - `docs/comparison.md:13`, `CHANGELOG.md`, `docs/plan.md`.
4. Read every changed document once for names of clients, repositories, hosts and people.

## Acceptance criteria

- `npm run check` passes with the network switched off, on Node 22 and on the newest Node.
- `npx playwright test live --list` shows every line of step 1.
- `grep -rnE "does not connect|nothing here is implemented|not deploy anything yet" -i README.md docs SECURITY.md` finds
  nothing.
- Every relative link in the changed documents leads to a file that exists. Show the command you used.
- By hand, with the network on: `npm start -- --config examples/monorepo.json` starts, and the board names what it
  cannot read (those repositories are invented) instead of showing an empty or a healthy one. It only reads.
- `git diff <merge of 01> --stat -- public/_headers` is empty.

## Not in this task

A real dispatch, which is the owner's step B. Hosting, sign-in, tags, drift, saving the list.
