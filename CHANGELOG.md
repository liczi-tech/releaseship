# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/).

## Unreleased

- The license is now AGPL-3.0-only instead of Apache-2.0. Earlier versions stay under Apache-2.0.
- A code of conduct, code owners, and templates for issues and pull requests.
- Clickable demo on invented data: dashboard, a page per app, deployments, failure.
- A matrix of apps by environments, and a list of apps that is approved in one go.
- Every app has its own release cycle: approved apps deploy side by side, and one failure does not stop the others.
- Optional order: drag apps in the list, and each waits for the one before it.
- Sync status next to health.
- Light and dark theme.
- Rollback of one app to a version that ran on production, with a block on the bad release.
- How to set up the two GitHub Apps, one for results and one for signing in, mostly from a terminal: `docs/github-app.md`.
- The plan, the decisions behind it and a brief per task: `docs/plan.md`. Now with the sign-in and a public board.
- The plan changed: the board becomes a static page on Cloudflare Pages that talks to GitHub itself, with one small
  function for the sign-in. How to host it: `docs/hosting.md`.
- Under every list, how to do the same by hand in GitHub.
- What a pipeline needs, from building and trying one: `docs/requirements.md`.
- Configuration format, JSON Schema and two examples.
- Configuration: branches, a file with blocked versions, folders with migrations, and `"target": null` for an app that
  is only shown.
- Rules: a version without a good result on test cannot be released, and one that only ever failed on production is not
  offered for a rollback.
- Built with Vite and TypeScript, with browser tests around the demo.
- The board is drawn by React from a source, and the demo is one such source. It says so when something is not known: a
  version, a result, changes, migrations, how a run ended.
- The board shows apps that are released another way, a list that the workflow refused, and a trial run.
- The live page reads versions, releases, results and blocked versions from GitHub. It changes nothing, and names
  everything it could not find out.
- Sign in with GitHub. The page reads GitHub by itself with your own token, and one small function keeps the App's client
  secret. The local server and the login of the GitHub CLI are gone.
- A board is the file `.github/releaseship.json` in your repository, opened with `/?board=owner/name`, and with
  `&branch=name` from another branch.
- `npm start` serves the built page and the function for development.
- A start whose answer was lost holds its apps. They are not sent again until a later read shows what became of it, or
  until you allow another try. A rollback stays possible, with a confirmation.
- A version that production has left is still offered after a failed rollback to it, with a warning.
- The same gap begins with the same words everywhere.
- Start releases: the page reads everything again, checks, and starts your workflow once, for a list, a rollback or a
  rollback with a block. It shows how the run goes, and what the workflow says when it refuses, fails or breaks.
- A blocked version is not offered as a way back any more.
- A trial: `"dryRun": true` in the file of the board. When it ends, the list is emptied. An unknown field at the top of that file is now an error.
- Opening or reloading a board costs far fewer requests: 23 instead of 1,076 for 30 apps of 30 versions, or 198 when there
  are merge commits between them. When few are left for the hour, the board reads every 5 minutes and says so.
- An entry in the file of blocked versions that blocks nothing because of a typing mistake is named on the board.
- When a trial ends, the page says so also when it refuses an approval at the same moment.
- When the workflow does run an app in a trial, the page says that instead of "nothing was deployed".
- A list that somebody cancels in GitHub reads "The run ended before every app had started", with what is back in the list.
- "No result. Look in GitHub before you try again." now reads "Not known how it went. Look in GitHub before you start it
  again.", and the first read says how long it can take.
- A checklist for the first trial, from a dry run to one app for real: `docs/trial.md`.
- One press does one thing. Holding Enter on "Roll back…" also answered the dialog that it opened, and could start the
  rollback twice. The second click of a double click could do the same, or allow or remove the next app. Neither counts now.
- The address of a board refuses a branch name with signs that nobody sees, so `main` with one of them does not
  pass for `main`.
- On Cloudflare a failed sign-in says why again. A wrong client secret and a busy GitHub only said "The sign-in did not
  work".
- In the dialog of a rollback or another sync, only the button confirms. Enter in the choice of a version, or in another
  field, started it.
- After the sign-in the page lists the accounts and repositories you can reach, and which have a board. One click opens it.
  Every board has a link "All boards". The last 10 boards you opened are on top, also those on another branch.
- That list is kept in your browser, so it is there at once the next time: names, titles and times, until you sign out or
  for 7 days (`SECURITY.md`).
- A version that test confirmed can be released also when the next one failed there, Git went back, and Argo CD had nothing to report.
- The board shows first what runs now, then what waits for production. It reads what older releases brought when you open an
  app, and shows 10 at a time. What is still loading, or could not be read, says so and cannot be released.
- While there is nothing to show, the logo moves and a sentence says what the page waits for. After 10 seconds it says that
  GitHub is slow.
- After a click on deploy a bar shows how far the release is: requested, checked, written to Git, deployed by Argo CD, healthy. Beside
  it are what happens now, the time, and one link to GitHub. It is the same for a rollback, for somebody else's release and after a
  reload. No part is full before something proved it.
- A run that ended without an error, but for which Argo CD reported nothing, does not say "Runs on Production" any more.
- While the workflow prepares a version, the page says "The workflow is working on it. Nothing new in Git yet" and not "Writing to Git".
  After two minutes it adds that tests and builds can take a while.
- While an app deploys, the matrix shows only its bar. The words, the time and the link are in the list and on the page of the app.
- Release to more than one environment, in the demo: a choice "Deploy to" above the matrix, with a list and an order of its own for each
  environment. Button, dialog, runs and results name the environment. A target says in `environments` where its workflow releases to. A real
  board refuses that field for now, and works as before.
- Why a version cannot go out is said with the names from your file, such as "is not healthy on Stage".
- A board with more than two environments has narrow columns that fit, and says that builds before the last two are not visible.
- Choose the environment in the head of its column, or on its card on the page of an app. The table keeps the place and the size of everything when you choose
  another one, and the environments get most of its room.
- The dashboard sorts the apps by name. "Group by status" brings the groups back, and your device remembers it.
- What waits stands apart from the environments. Open a row to read all of it, also the reason why an app cannot be released.
- While an app deploys, its page shows the bar, and the list at the right has the words.
- "Open demo" on the sign-in page, and a way back from the demo.
- The arrow of a list no longer stands at its border.
- The list to approve moves to the lower edge below 1260 px, and not only below 1180, so that the environments have room.
- A sign-in that ended by itself is still explained on the next page of the tab, also when it ended while you were leaving the page before.
- With a scrollbar that takes room, as on Windows and Linux, "Deploy here" stays inside its column, and the cards of an app keep their height.
  The check mark has room on both sides, and "No test environment" is whole.
- A tour of the board behind the button "App tour". The demo offers it once. It only shows, and never picks or starts anything.
- A button to ReleaseShip on GitHub, beside the tour and on the sign-in page.
- When something is not set up, the page leads to the part of the new setup guide about exactly that (`docs/setup.md`), and has "Check again".
- How far back the board reads is no longer said above it, but at the end of "Deployments" and of the releases of an app, and only when it matters there.
- Releases, in the demo: a small tile between Test and Stage starts the release workflow of an app, which gives the version a number such as v1.5.0. The board shows the number beside the commit. A deployment to Stage starts the release on the way and
  waits for it, and when it fails, nothing is deployed. The file says in `release` which workflow it is and where it stands. Without it, or with `"release": null` for one app, the commit goes to production
  without a number.
- The same on a real board: it reads the numbers from the Git tags of each app, and starts the release workflow in the repository of the app, alone or on the way to a deployment. It sees a release that somebody else started and does not start a second one.
  Tags or runs that cannot be read are "not known", and then only a rollback can start. What the workflows have to do: `docs/requirements.md`.
- A real board can release to more than one environment, such as Test, Stage and Production, with a choice, a list and a rollback for each. The file says it with `environments` in the target, and the workflow gets the environment as an input.
  A board without that field sends the same start as before. When the chosen environment is gone from the file, the page says so and names where a click goes now.
- `configuration` in an app: folders with nothing but configuration. A release with nothing else says "Configuration only".
- The button that chooses an environment says "Deploy here" now, because "Release" is the step that gives a number.
- In the demo one app runs in two places. One release counts for both, each place is released apart, and a rollback can block the version for the other one too.
- Going back does not block the version any more unless you tick "Block". The dialog says what it takes to undo a block.
- The demo is there to play with. A card "Try it" has five stories, and ticks each step from what is on the board. "New commit" sends something new to Dev, and some things break by their nature and say why. New in the shop: Kafka, Postgres and Proxy.
- The shop of the demo is a board file that can be copied: `examples/harbor-shop/.github/releaseship.json`.
- A release script that every project can use as an action, `release/`: it checks the list, waits for the number of a version, writes it into Git and waits for Argo CD. A project adds a rule of its own as a program that can only refuse.
- `examples/harbor-shop/` is a whole repository to copy, with the workflow, the folders and the settings of Argo CD. It is not yet proven on a real cluster. `examples/monorepo.json` is gone.
- The board file of Harbor Shop can really be copied now. Before, a real board refused it because of the target of the website.
