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
5. **The live board is a static page, and the browser talks to GitHub itself**, with the token of the person who
   signed in with a GitHub App. So the board can do only what both the person and the App may do, GitHub names the
   person, and the data of customers never passes through a server of ours. There are no sessions, no sealed
   cookies, no caches between people and nothing to store. After 8 hours people sign in again. **The price:** the
   token is in the page, where a bad script could take it (33). Replaces "one small server that keeps the token",
   decided on 23 December 2026 and stopped the same day. *Rejected:* a token pasted into the page; an OAuth App,
   whose `repo` scope can write to every repository the person can write to; the device flow, which can be used for
   phishing; refresh tokens, which live for 6 months.
6. **One very small function, only for what needs the client secret:** exchange the code for a token, end the token,
   and name the public id of the App. GitHub asks for the secret also with PKCE, and does not answer a page from
   another site there. It stores nothing, logs nothing and never sees a repository. **Nothing else may move into
   it.** Replaces "the server is locked down". *Rejected:* a general proxy to GitHub; the secret inside the page;
   ending a token through GitHub's [address for leaked ones](https://docs.github.com/en/rest/credentials/revoke),
   which needs no secret but sends the person a warning and does not say whether it worked.
7. **The workflow decides, the board only asks.** The page checks early to give a quick answer, but nothing is safe
   only because the board refused it: the checks run in the browser of the person. State lives in Git and GitHub.
   *Rejected:* a database, or rules that exist only in the board.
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

13. **One command for a developer, and one way to run a board** (06). `npm start` serves the built page with its
    real headers and the same function, for tests and development. A board that people use runs on Cloudflare Pages.
    Replaces "the server runs as TypeScript without a build step"; the scripts and tests still do. *Rejected:*
    keeping the local server as a second product.
14. **Three runtime dependencies: `react`, `react-dom`, `yaml`** (01, 03). The list of blocked versions is written
    by a YAML library that folds and quotes text, so a home-made reader would miss a block. Tests use Node's own
    runner, and Playwright for the browser. *Rejected:* a web framework, a GitHub client library, a second test
    runner.
15. **Refusals come from the annotations of the `plan` job** (04). They are short, ordered, and readable through
    the API. Without any, the board says the workflow refused and links to the job. *Rejected:* searching the job
    log, whose text has no fixed form.
16. **No result on test means not releasable** for an app with the gate `healthy` (01). *Rejected:* a warning only.
    An app whose test reports nothing yet can say `"gate": "none"`. Which result counts when a version was on test more
    than once: [requirements](requirements.md#4-results-in-github).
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
    since, the board refuses. *Rejected:* checking only the new version.
21. **A start is never repeated automatically** (04). If the answer is lost, the board says that it may have
    started and links to the workflow. *Rejected:* a retry, which could deploy twice.
22. **A rollback may start while a deployment is running** (04), because a hanging release is when it is needed.
    The demo keeps its simpler behaviour. *Rejected:* waiting for the first run to end.
23. **A trial is written in the file of the board** (04): `"dryRun": true`. The first contact with a real workflow
    changes nothing, everybody sees the same, and the board says so on every page. Replaces `--dry-run` for the
    server, which is gone. *Rejected:* a switch in the page, which can be in the wrong position.

## Decided with the sign-in and the static page

Decided by the owner on 23 December 2026: the static page on Cloudflare Pages (5, 28), 29, 30, 31 and 32. The rest
follows from them and stands unless the owner changes it.

24. **No login of the GitHub CLI** (06). It needs a program on the person's computer, and a static page has none.
    Replaces "`--login gh` stays, for reading only". *Rejected:* keeping a server only for it.
25. **Withdrawn:** "each sign-in has its own session and its own data" on the server. There is no server that two
    people share. What a browser may keep is decision 35.
26. **A board is a file in the customer's repository** (06): `.github/releaseship.json` on the default branch,
    opened with `/?board=owner/name`. **The address may name another branch,** `&branch=trial/release-demo`, because
    the first trial has to run before anything is merged. Only a branch of the repository itself: GitHub also finds
    commits of forks and pull requests there, and a stranger can write those. The page always says which repository
    and branch it shows, and another branch is another board. The file may start only a workflow of that same
    repository, and read only repositories of the same owner, because anybody can send somebody a link to a board. So
    whoever can change the file can usually change the workflow too. Now also in the first version: there is no other
    place for a configuration. *Rejected:* a commit or any other expression in the address; keeping configurations ourselves, which needs a database; a file on the person's
    computer; a file that may point anywhere, which could start somebody else's workflow with your rights.
27. **Nobody keeps the private key of the App people sign in with** (06, 07). It would open every installation
    without any person signing in, and the board does not need it. The price: we cannot see requests that wait for
    an owner, and cannot suspend one customer. *Rejected:* a key in a vault "just in case".
28. **Hosted on Cloudflare Pages, the same build for everybody** (06). The owner chose Pages. Cloudflare recommends
    Workers for new projects, and the function would run there too, so moving stays possible. Somebody else runs the
    same build with an App of their own and three settings ([hosting](hosting.md)). Replaces "a Cloudflare Worker
    with sealed cookies and one stored object per repository". *Rejected:* a build per customer.
29. **The public board is announced only after it passed a security test** (07). Until then its address is not
    published, but it is not blocked either: the owner left Cloudflare Access out on 23 December 2026. The page holds
    no data and no secret, a person sees only what GitHub shows them, and Access would not protect the token of
    somebody who is already behind it. **The price:** a stranger who finds the address before the test can sign in,
    and risks their own token if the page has a hole.
    Because the test comes before the launch, the App may start with releasing. Nobody who built the board may do
    the test, and after a failed one the board stays closed until the same person has tried again. What it covers:
    [07](tasks/07-hosted.md#the-security-test). *Rejected:* opening early with reading only, because a page that
    only reads still holds a token for the private code of every customer.
30. **The public App belongs to `liczi-tech`** (07), and the board, the App and the sign-in page name Liczi Tech and
    link to it, never in the way of a release. ReleaseShip is meant to show what Liczi Tech can do. **The price:**
    the organization also has other people, repositories and Apps. Whoever takes over one owner's account there can
    make a new private key and reach every customer, and can change the page and the App at once. **What reduces
    it:** few owners, passkeys or security keys, nobody else as App manager, no private key kept. *Rejected:* an
    organization only for the App, which is easier to guard but hides who is behind it.
31. **One App, `releaseship`, for the trials and for the public board** (06, 07). It is the App that was registered
    as `releaseship-dev`; the owner renames it. It is public, because it is installed in organizations that do not
    own it. **Its client secret is replaced, and the callback for 127.0.0.1 removed, when the page goes to
    Cloudflare (step E),** because the secret of today was on a laptop, and a customer uses the App from the trial
    on. Replaces "trials use an App of their own". The price: a customer of the trial and the public share one App,
    so a mistake in its settings meets both. *Rejected:* two Apps, where the customer of the trial would have to
    install a second one on the day the board opens.
32. **The release workflow and the Argo CD settings are published as a template** (08), after step C and before the
    hosted board opens, with every real name removed. Without it each customer builds the hardest part alone, and
    most will probably stop there. The price is one more thing to keep working for strangers. *Rejected:* only
    describing them in [requirements.md](requirements.md).
33. **The token is kept in `sessionStorage`** (06): one tab, until it is closed, at most 8 hours. A bad script in
    the page gets the token in either place, so memory would not stop it. But with memory every reload means a new
    sign-in, just when somebody is in a hurry, and leaves one more token alive that nobody can end. **The price:**
    the browser may write it to the disk. What holds against a bad script is not where the token lies but that none
    gets in: [SECURITY.md](../SECURITY.md#the-token-is-in-the-page). The policy of the page therefore allows
    `https://api.github.com` and nothing else, and refuses HTML made from text. *Rejected:* `localStorage`, which
    every tab shares and which stays; a cookie, which GitHub would never see.
34. **Two people at the same moment are the workflow's job** (04). Nobody else has a common memory: only Git knows
    what production should run. The page reads everything again right before a start, which usually leaves about a
    second. The workflow refuses when production changed since the start, and, with the input `seen`, when it
    changed since the person looked ([design](design.md#two-people-at-the-same-moment)). The owner chose the extra
    input on 23 December 2026, while only one workflow had to change. No `concurrency` group: GitHub
    [cancels a waiting run](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
    when the next one comes, and with a longer queue a rollback would wait behind the release it should undo.
    *Rejected:* a lock of our own, which needs a server.
35. **What was read stays in memory** (06, 09), for one person, one board and one tab. A reload reads again, so the
    first read has to be cheap: a goal of 40 to 250 requests instead of 1,076 (09). *Rejected:* keeping the answers
    in the browser's storage, which would leave the commits of customers on the disk of every computer.
    **One exception, decided by the owner on 24 December 2026** (11): the list of boards, so that a person sees at once what
    they can open. It is one entry in `localStorage`, for the person who is signed in. In it are only names of accounts and
    repositories, whether there is a board, or that this is not known, its title, the last 10 boards that were opened, with
    their branch, and times. It is a list of links: nothing is decided from it, and no start uses it. Signing out deletes it,
    and so does the sign-in of another person. What is older than 7 days is not used and is deleted. **The price:** who
    closes the tab without signing out leaves these names on that computer. *Rejected:* a list only in memory, which every
    tab would have to wait for.
36. **What matters first, the rest when somebody opens it** (13), decided by the owner on 25 December 2026. The first read
    shows what runs now, then what waits for production. What older releases brought is read when an app is opened
    ([design](design.md#in-parts)). What is not read yet is marked `unread`, and no rule allows a release on it. *Rejected:*
    showing each answer as it comes, because half of the facts can say something false; working out "ran there" or
    the order of versions from the part that is there.
    **The price:** apps that are opened one by one cannot share requests. Who opens every release of every app needs
    about as many requests as before with 13 apps, and more with 30 in one repository.
37. **One link to GitHub, and no jobs, steps or logs in the page** (14), decided by the owner on 25 December 2026. The page
    shows [five parts](design.md#how-far-a-release-is) and the link "Open in GitHub". The log of a job that still runs cannot be
    read at all: GitHub answers with an address that says 404 until the job ends. Finished logs lie on other addresses, which
    the security headers would have to allow, and every address there is one more place where a bad script could send the token.
    The steps would not help either: the job of an app has one long step for almost the whole time.
    **A part is full only when something proved it.** *Rejected:* moving on after a usual time, because then the bar says something
    that nobody knows, just when a release hangs.

## Several environments, the demo, and setting up

38. **The demo page comes first, and examples live in this repository** (18, 19, 08), decided by the owner on 25 December 2026. The template of decision 32 is
    the folder `examples/harbor-shop/`, with the shop of the demo, and this repository gets a skill that sets a project up (21). *Rejected:* a repository of its own for examples,
    which would be one more thing to keep; a demo with a played Argo CD.

**Proposed, not confirmed by the owner.** The tasks are written for these. Each stands unless the owner changes it.

39. **One choice "Deploy to" for the whole board** (18), kept in the address, with the last environment as the default. Each environment has a list of its own, so one
    list never mixes them, and the button names where it goes. One workflow run then has one environment, and an order has one meaning.
    **The price:** a person can overlook the choice. So the place of a click is named at the column, the list, the button and the dialog.
    *Rejected:* a button in each cell. It says best what it changes, but at 1280 px a cell has 84 px, which the version fills; and the first tick would silently decide
    the environment of the list, or the list would need parts. Also rejected: one list that is emptied by a change, because what a stopped run gives back would have no place.
40. **The target says which environments its workflow releases to** (18, 20): `"environments": ["test", "stage", "prod"]`. Missing means the last one, and the start is the same as
    before. So a board that only *shows* more environments never sends an input its workflow does not declare. *Rejected:* releasing to every environment that is in the file, which
    would break such a board with a 422; a workflow for each environment, until somebody needs it.
41. **A block counts for every environment** (18). It says that a version is bad, and the file of blocked versions stays as it is. **The price:** a version that is bad only on Stage has to
    be unblocked before it goes to Production. *Rejected:* an environment in each entry, which every workflow of today would ignore.
42. **The history of every environment is read, not only of the chosen one** (20). It is read already, because the files and results come together; four environments instead of two cost
    2 to 6 requests more per read, and changing the choice costs none. *Rejected:* reading at the change, which would show "Loading" just when somebody compares.
43. **A configuration change is a version with the tag "Configuration only"** (tasks 19 and 20), found by folder as migrations are (decision 19). The tag is written only when it is proven that nothing else changed.
    *Rejected:* a second kind of version beside the image, because Git, the gate, the rollback and the block all work with one; showing changes that leave the version as it is, which
    nobody could release or roll back.
44. **The stories of the demo come from its source** (19), as an optional part of the seam, and their ticks from what is on the board. Nothing happens in the demo without a click. *Rejected:* a tour that
    points at buttons, which breaks with every change of the screen; commits that arrive by themselves.
45. **One release script for all projects, used and not copied** (08, 27), decided by the owner on 25 December 2026. Two projects with a script each do mostly the same, and every repair is made twice. It reads the board file, so apps, files and
    gates stand in one place. *Proposed for how:* it is an action in this repository, pinned to a full commit, in Python without packages, and a rule that only one project has is a program of its own that the script asks and that can only refuse.
    **The price:** a mistake in it can reach every project, though only when somebody changes the commit; it can write to their production branch, so they have to trust it; `npm run check` needs Python 3 from then on.
    *Rejected:* a script that is copied, which nobody repairs later; a reusable workflow, which cannot use the self-hosted runners of another organization; switches for single projects in the script.
46. **The skill fetches this repository instead of carrying copies** (21): documents, template and the check come from one commit, which its plan names. **The price:** it needs the network, and access to this
    repository. *Rejected:* copies in `references/`, which get old; an npm package, which is one more thing to publish and to trust.

## Released versions

47. **The release workflow of the project gives a version its number, and the same image goes on** (22), decided by the owner on 25 December 2026. The board starts the workflow and shows the number beside the commit. How a project counts and what else its release does is up to the project. Two things are
    fixed: the workflow takes the commit, and ends with a Git tag on exactly this commit. A project chooses it; all others stay as they are. *Rejected:* the board proposes the number and a person types it, which was built first and puts the rules of each project into the board; a build for each environment, because then
    production runs what nobody tried.
48. **A deployment to an environment that needs a number starts the release and the deployment together, and the gate of the deployment waits for the tag** (22), decided by the owner on 25 December 2026. So one click is enough, the page can be closed, and no workflow needs the right to start another one.
    **The price:** the job that deploys waits while the release runs, and has to read the tags of the app.
49. **Argo CD gets the commit and the digest, never the number** (22), decided by the owner on 25 December 2026. A digest is always the same image, and the commit says which code it is. The release adds the number as a tag in Git and as a second tag at the same image, so both say the same. *Rejected:* `v1.5.0` as the
    tag that Argo CD follows, which can be overwritten and would need a change of the image after the test.
50. **The release is a small tile between two environments, and the file says where** (22), decided by the owner on 25 December 2026.

**Proposed, not confirmed by the owner:**

51. **One `release` for the board, and `null` for an app that has none** (22). *Rejected:* another workflow name for each app, until somebody needs it.
52. **A file may start the release workflow in the repositories of its apps, when they belong to the same owner** (22). Until now it can only start workflows of its own repository. **The price:** a link to a board of a stranger can lead to one more workflow of that stranger, and never to one of somebody else. Built in 22b: the page names the repository before the click, and a repository that was renamed is not followed.

## Following configuration

**Proposed, not confirmed by the owner:**

53. **What Argo CD deploys by itself is followed in a list of its own, `follow`,** and is not an app with a special version (23). It has no release, gate, block or environment, and every rule of the board begins with those. *Rejected:* a commit as the version of an app, which would send each of those rules
    through a case where nothing can be released; one environment for a normal board.
54. **`success` on a commit means that it and all before it are there, and no news is amber, not "not deployed"** (23). Argo CD has to report every commit, also one that changes nothing. **The price:** as many statuses for each merge as there are apps. *Rejected:* guessing from the last commit that was synced.
55. **What nobody reports stands in the table too, without a state, and the page never says that all is deployed** (23). One merge can change something that Argo CD deploys and something that it does not. *Rejected:* only naming commits that belong to no app, which would not show such a merge.

## How the board looks

56. **The head of a column is the choice, and nothing moves with it** (18), decided by the owner on 25 December 2026. Every head says "Deploy here" ("Release here" until a release became the step that gives a number, 50), and only the look says which one is
    chosen. The environments share the room of the table, and what waits gets the width of two of them at most. **The price:** beside the list, at 1280 px, the title of what waits is cut
    early, and whole only when the row is open. *Rejected:* a bar above the table; "Releasing" in the chosen head, which reads as if a release were running; rows as high as their text.
57. **The apps are sorted by name** (18), decided by the owner on 25 December 2026, and grouped by status when somebody chooses that. The device remembers it, as it does the theme.
58. **The page of an app says each thing once** (18), decided by the owner on 25 December 2026: the words about a run are in the list beside it, and the tile has the bar. A failure is said in both.
59. **The tour is a modal dialog over the real board** (25). So a click beside a step can reach nothing, and the browser itself keeps the focus inside. It shows the page of an app without going to its address, so at the end everything is where
    it was. **The price:** nobody can try something out while the tour is open. *Rejected:* a library, which would be a package more in the page that holds the token; pictures of the board, which grow old; a tour that opens by itself on a real board.
60. **The source says which part of the setup is missing, and the page only links to it** (25). `guide` stands in the gap or in the problem, and only when it is known that nothing failed. The guide is `docs/setup.md` on GitHub, and a test holds its headings
    and the links together. *Rejected:* recognising the case by its sentence; going to the guide by itself, which would take the reason away; a copy of the documents on our own address.
61. **How far back the board reads is told at the end of a history, and only when a line there is behind it** (24), decided by the owner on 25 December 2026. The source marks each such line and the gap with `limit`. When GitHub did not answer for the older
    part, it is no limit, and the board says so at the top as before. *Rejected:* a sentence above every page, for something that is not wrong.
62. **Going back blocks nothing unless somebody ticks it** (26), decided by the owner on 25 December 2026 after his first real rollback. A rollback changes what runs; that nobody may deploy the version again is a second decision, and on a live board only a change of a file takes it back.
    *Rejected:* the tick set beforehand, as it was, which is easy to miss.
