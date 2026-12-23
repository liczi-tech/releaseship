# Decisions

One entry per decision: what, why, and what was rejected. A number is never reused. A changed decision keeps its
number and says what it replaced. How things work is in [design.md](design.md); this page only says why.

## Decided by the owner

1. **React with TypeScript, built with Vite.** Results that arrive by themselves redraw the page all the time, and
   focus, dragging and an open dialog have to survive that. Replaces "no React for now".
   *Rejected:* keep redrawing the whole page by hand.
2. **Keep what is proven:** the rules and their tests, the look, every behaviour of the demo, "Do it in GitHub
   instead". They were tried and tested; the rewrite is about how the page is drawn. Own components.
   *Rejected:* a UI kit, which brings its own look and size.
3. **The demo stays**, with the same board, invented data, and as one HTML file that opens without a server. It is
   how people meet the project, and how the board is tested. *Rejected:* a separate, simpler demo.
4. **One seam between the board and its data.** The board talks to a source: simulated or live
   (`src/contract.ts`). So both sides can be built and tested apart. *Rejected:* `if (demo)` in the components.
5. **The live source is a small local Node server with the login of the GitHub CLI.** Nothing to register and
   nothing to host. The token stays in the server process. *Rejected:* a token pasted into the page.
6. **The server is locked down**, because it can start production deployments: 127.0.0.1 only, the right `Host`,
   writes only with the right `Origin` and a JSON body, a strict Content-Security-Policy, a short list of routes.
   *Rejected:* a general proxy to GitHub.
7. **The workflow decides, the board only asks.** The server checks early to give a quick answer, but nothing is
   safe only because the board refused it. State lives in Git and GitHub. *Rejected:* a database, or rules that
   exist only in the board.
8. **Unknown is shown as unknown.** On production a wrong "healthy" costs more than an honest gap.
   *Rejected:* filling gaps with the likely answer.
9. **An app can be shown without being releasable**, with `"target": null`. Most real apps still go out another
   way. Written on purpose, so a forgotten target stays an error. *Rejected:* reading a missing target as "not
   releasable".
10. **Tags as a target stay planned.** The live board says so and shows the manual step. *Rejected:* building two
    ways to release before one is used every day.
11. **A block is an entry in a file in Git**, written by the workflow together with the rollback. Unblocking is a
    pull request, so it has an author and a reason. *Rejected:* a block kept by the board.
12. **Results are commit statuses, not GitHub deployments.** They need a smaller permission and sit on the commit
    that was synced. *Rejected:* the deployments API.

## Taken while planning

These stand unless the owner changes them. Each names the task that builds it.

13. **The server runs as TypeScript without a build step** (01). Node 22.18 and newer strips types by itself, so
    page, server and tests share `src/model.ts`. *Rejected:* a second build for the server.
14. **Three runtime dependencies: `react`, `react-dom`, `yaml`** (01, 03). The list of blocked versions is written
    by a YAML library that folds and quotes text, so a home-made reader would miss a block. Tests use Node's own
    runner, and Playwright for the browser. *Rejected:* a web framework, a GitHub client library, a second test
    runner.
15. **Refusals come from the annotations of the `plan` job** (04). They are short, ordered, and readable through
    the API. Without any, the board says the workflow refused and links to the job. *Rejected:* searching the job
    log, whose text has no fixed form.
16. **No result on test means not releasable** for an app with the gate `healthy` (01). *Rejected:* a warning only.
    An app whose test reports nothing yet can say `"gate": "none"`.
17. **A version whose result is unknown can still be rolled back to**, and the board says that nobody recorded
    whether it ran (01). A version that only ever failed is not offered. In an incident a labelled choice is
    better than none. *Rejected:* only confirmed versions.
18. **Branches are written in the configuration** and are `main` when missing (01). A target and the production
    files it writes must name the same branch. *Rejected:* asking GitHub for the default branch, which hides the
    choice.
19. **Migrations are found by folder** (01, 03): `migrations` lists folders, and a commit that touches one has a
    migration. Without it the board says that migrations are not checked. *Rejected:* patterns such as
    `**/db/migration/**`, because GitHub's history takes a path and not a pattern.
20. **The request says what the person saw** (04): each item carries the version Git asked for. If that changed
    since, the server refuses. *Rejected:* checking only the new version.
21. **A start is never repeated automatically** (04). If the answer is lost, the board says that it may have
    started and links to the workflow. *Rejected:* a retry, which could deploy twice.
22. **A rollback may start while a deployment is running** (04), because a hanging release is when it is needed.
    The demo keeps its simpler behaviour. *Rejected:* waiting for the first run to end.
23. **`--dry-run` for the whole server** (04). The first contact with a real workflow changes nothing, and the
    board says so on every page. *Rejected:* a switch in the page, which can be in the wrong position.
