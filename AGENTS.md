# Working in this repository

ReleaseShip is a release board for GitHub Actions and Argo CD. It can put code on production, so a wrong
"healthy" or a second click that deploys twice is worse than a missing feature.

## Where things are

| Look for | In |
| --- | --- |
| What is being built, and what is next | [docs/plan.md](docs/plan.md) |
| Why it is built this way | [docs/decisions.md](docs/decisions.md) |
| Your task | `docs/tasks/NN-*.md`, one file per task |
| How it works | [docs/design.md](docs/design.md) |
| What the workflow and Argo CD must do | [docs/requirements.md](docs/requirements.md) |
| The types between the board and its data | `src/contract.ts` |

A decision is changed by the owner, not by a task. If the code or GitHub proves one wrong, stop at that point,
write down what you saw, and say so in the pull request.

## Commands

Node 22.18 or newer. `npm ci` once (from task 06 on packages run no scripts of their own, see `.npmrc`), and `npx playwright install chromium` once for the browser tests.

| Command | Does |
| --- | --- |
| `npm run dev` | the demo with hot reload, without the strict security headers |
| `npm test` | rules, reading, sign-in and the function, no browser |
| `npm run test:browser` | builds, then clicks through the board in Chromium with the strict headers |
| `npm run bundle` | the demo as one file: `dist/releaseship-demo.html` |
| `npm run check` | everything above except `dev`. Run it before you say a task is done |
| `npm start` | from task 06 on: the built page with its real headers and the sign-in function, on http://127.0.0.1:8791. For tests and development only |

## Rules

- **Test first.** Write the test, see it fail for the right reason, then write the code. Bug fixes too.
- **Unknown stays unknown.** A missing status, an unreadable file or a version that names no commit is never
  shown or treated as healthy, unchanged or free of migrations.
- **Rules live in `src/model.ts`**: no DOM, no network, no clock.
- **The page talks only to a `Source`.** No `fetch` and no demo data in `src/ui/`. Only `src/github/client.ts` puts the
  token into a request, and only for `https://api.github.com`.
- **The token lives in the page, in `sessionStorage`, and nowhere else.** Not in an address, a log, an error text, the
  drawn page, `localStorage` or test output. It goes to `https://api.github.com`, and to the sign-in function to end
  it. A refresh token never reaches the page.
- **The client secret is only in the settings at Cloudflare,** and only `server/exchange.ts` uses it. That function
  exchanges a code and ends a token. Nothing else moves into it, and it stores and logs nothing.
- **What was read stays in memory,** for one person, one board and one tab. Nothing from GitHub is written to the
  browser's storage, with one exception (decision 35): the list of boards, one entry in `localStorage` for the person who
  is signed in, written only by `src/live/kept.ts`. In it are names of accounts and repositories, whether there is a
  board, its title, the recent boards and times, and nothing else. It is a list of links: nothing is decided from it, and
  no start uses it. Signing out and another person's sign-in delete it, and what is older than 7 days is deleted when the
  page opens.
- **Never send a start twice.** A request that starts a workflow is not repeated automatically, whatever failed.
- **`server/`, `functions/`, `src/github/` and `src/live/` import nothing from `node:`.** A test checks it.
- **Text goes into the page as text.** No `dangerouslySetInnerHTML`, no `innerHTML`. The security headers in
  `public/_headers` are not loosened to make something work. Task 06 adds `https://api.github.com` once, and that
  is all.
- **Few dependencies.** Exact versions, lock file committed, and the reason in the pull request. A package in the
  page can take the token of everybody who opens it.
- **Keyboard, focus, screen reader names, 360 px, light and dark** are part of done.
- Text for people is plain English, short, and says what to do next.
- One task, one pull request, [Conventional Commits](https://www.conventionalcommits.org/). Update the task's row
  in `docs/plan.md` and add a line to `CHANGELOG.md` in the same pull request.

## Tests never touch the real thing

Tests use recorded shapes with invented names and a fake `fetch`. No test calls GitHub, runs `gh` or starts a
workflow. Starting a real workflow, even as a dry run, is the owner's step.

## Never commit

- Names of clients, their applications, repositories, hosts or people. Examples use "Harbor Shop".
- A real configuration. It lives in the repository with the release workflow, as `.github/releaseship.json`.
- The client secret of an App. For development it comes from an environment variable.
- Tokens, keys, `.env` files, recorded GitHub answers that were not rewritten, screenshots of a real board.
- `dist/`, `node_modules/`, test reports.

Before you commit, read `git diff --staged` once with only this list in mind.
