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

Node 22.18 or newer. `npm ci` once, and `npx playwright install chromium` once for the browser tests.

| Command | Does |
| --- | --- |
| `npm run dev` | the demo with hot reload, without the strict security headers |
| `npm test` | rules and server, no browser |
| `npm run test:browser` | builds, then clicks through the board in Chromium with the strict headers |
| `npm run bundle` | the demo as one file: `dist/releaseship-demo.html` |
| `npm run check` | everything above except `dev`. Run it before you say a task is done |
| `npm start -- --config <file>` | the live board on 127.0.0.1 (from task 03 on). From task 06 on it needs an App, or `--login gh` |

## Rules

- **Test first.** Write the test, see it fail for the right reason, then write the code. Bug fixes too.
- **Unknown stays unknown.** A missing status, an unreadable file or a version that names no commit is never
  shown or treated as healthy, unchanged or free of migrations.
- **Rules live in `src/model.ts`**: no DOM, no network, no clock. The page and the server use the same functions.
- **The page talks only to a `Source`.** No `fetch` and no demo data in `src/ui/`.
- **The App's client secret stays in the sign-in function. The token stays in the browser of the person who signed in.**
  Neither goes into a file, a log, an error text or test output. The token goes only to `https://api.github.com`, and
  to the sign-in function to end it. A read-only preview with `gh` keeps its token in the server process.
- **A cache belongs to one session and one board** (from task 06 on). Never keep an answer of GitHub by repository or
  commit alone.
- **Never send a start twice.** A request that starts a workflow is not repeated automatically, whatever failed.
- **Server files that the hosted version will reuse import nothing from `node:`.** A test checks the list.
- **Text goes into the page as text.** No `dangerouslySetInnerHTML`, no `innerHTML`. The security headers in
  `public/_headers` are not loosened to make something work.
- **Few dependencies.** Exact versions, lock file committed, and the reason in the pull request.
- **Keyboard, focus, screen reader names, 360 px, light and dark** are part of done.
- Text for people is plain English, short, and says what to do next.
- One task, one pull request, [Conventional Commits](https://www.conventionalcommits.org/). Update the task's row
  in `docs/plan.md` and add a line to `CHANGELOG.md` in the same pull request.

## Tests never touch the real thing

Tests use recorded shapes with invented names and a fake `fetch`. No test calls GitHub, runs `gh` or starts a
workflow. Starting a real workflow, even as a dry run, is the owner's step.

## Never commit

- Names of clients, their applications, repositories, hosts or people. Examples use "Harbor Shop".
- A real configuration. It lives outside the repository, and the server gets its path.
- The App file with the client secret. It lives in `~/.config/releaseship/`.
- Tokens, keys, `.env` files, recorded GitHub answers that were not rewritten, screenshots of a real board.
- `dist/`, `node_modules/`, test reports.

Before you commit, read `git diff --staged` once with only this list in mind.
