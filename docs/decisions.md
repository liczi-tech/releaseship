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
5. **The live board is one small server, and people sign in to it with a GitHub App.** The board can then do only
   what both the person and the App may do, and GitHub names the person. The same code runs in two ways: hosted for
   everybody with one public App, or on your own computer or server with an App of your own. The page never gets the
   token, and after 8 hours people sign in again. Replaces "a small local Node server with the login of the GitHub
   CLI", which can do everything the person can. *Rejected:* a token pasted into the page; an OAuth App, whose
   `repo` scope can write to every repository the person can write to; the device flow, which can be used for
   phishing; refresh tokens, which live for 6 months; only one of the two ways, because a team without an
   administrator will not register an App, and a careful one will not let a third party near its production.
6. **The server is locked down**, because it can start production deployments: only its own address (127.0.0.1 on
   your computer, one `https` name when hosted), writes only with the right `Origin` and a JSON body, a strict
   Content-Security-Policy, a short list of routes. *Rejected:* a general proxy to GitHub.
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

## Decided with the sign-in

Accepted by the owner on 23 December 2026.

24. **`--login gh` stays, for reading only** (06). It costs one small function, because task 03 built it, and it shows
    real data before an App exists. It has no sign-in of its own, so any program on the computer could use it to
    release. *Rejected:* removing it; falling back to it without being asked.
25. **Each sign-in has its own session and its own data** (06). The browser holds a cookie that the page cannot
    read. Every cache belongs to one session and one board. *Rejected:* one cache for all, even for answers that are
    the same for everybody: who may see them is not.
26. **A hosted board finds its configuration in the customer's repository** (07): `.github/releaseship.json` on the
    default branch. It may start only a workflow of that same repository, and read only repositories of the same
    owner. So whoever can change the file can usually change the workflow too. *Rejected:* keeping configurations
    ourselves, which needs a database; a file that may point anywhere, which could start somebody else's workflow
    with your rights.
27. **Nobody keeps the private key of the App people sign in with** (06, 07). It would open every installation
    without any person signing in, and the board does not need it. The price: we cannot see requests that wait for
    an owner, and cannot suspend one customer. *Rejected:* a key in a vault "just in case".
28. **The hosted board is a Cloudflare Worker without a database** (07). Sessions are sealed in the person's cookie.
    Only a lock and the runs of the last 24 hours are stored, one small object per target repository, without
    persons. *Rejected:* one Node server for everybody, which needs less code, but is a machine to patch that holds
    all tokens, and every restart signs everybody out. It stays possible, and it is how you run your own.
29. **The hosted board opens only after it passed a security test** (07). Until then strangers cannot reach it.
    Because the test comes before the launch, the App may start with releasing. Nobody who built the board may do
    the test, and after a failed one the board stays closed until the same person has tried again. What it covers:
    [07](tasks/07-hosted.md#the-security-test). *Rejected:* opening early with reading only, because a board that
    only reads still passes on the private code of every customer.
30. **The public App belongs to `liczi-tech`** (07), and the board, the App and the sign-in page name Liczi Tech and
    link to it, never in the way of a release. ReleaseShip is meant to show what Liczi Tech can do. **The price:**
    the organization also has other people, repositories and Apps. Whoever takes over one owner's account there can
    make a new private key and reach every customer, and can change the code and the App at once. **What reduces
    it:** few owners, passkeys or security keys, nobody else as App manager, no private key kept. *Rejected:* an
    organization only for the App, which is easier to guard but hides who is behind it.
31. **Trials use an App of their own, `releaseship-dev`** (06, 07). It is public, because it is installed in
    organizations that do not own it. Its secret lies on a developer's computer, so it never becomes the App of the
    hosted board. *Rejected:* one App for both, whose secret would have been in too many places on the day it opens.

## Open

32. **Is the release workflow published as a template, with the Argo CD settings?** The owner has not decided.
    *Recommended:* yes, as a task of its own after step C and before the hosted board opens, with every real name
    removed. Without it each customer builds the hardest part alone, and most will probably stop there. The price is
    one more thing to keep working for strangers.
