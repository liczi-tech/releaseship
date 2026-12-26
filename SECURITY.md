# Security

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:
[Security → Report a vulnerability](https://github.com/liczi-tech/releaseship/security/advisories/new).
We aim to answer within 5 working days.

## Today

- **The demo** has invented data and sends no requests to other hosts.
- **The live page** is a static page. It signs you in with GitHub, reads your repositories and starts your release
  workflow, all from your browser and with your own token. It talks to `https://api.github.com` and to its function.
- **The function** beside it exchanges the code of a sign-in for a token, ends a token, and names the public id of the App.

All of this is built, and tested against a GitHub that our tests play. The code that reads was also tried on a real board.
The page is not on the internet yet, and nobody has signed in to the real GitHub or started a real workflow with it. The
[first trial](docs/trial.md) begins with a dry run.

## Threat model for the live board

A release board can put code on production. The right column says who holds each rule. What the page and the function
hold is built, and has tests. **What your workflow holds is only there if [your workflow](docs/requirements.md) does it.**

| Risk | Rule | Held by |
| --- | --- | --- |
| Someone uses the board without the right to ship | it works with the person's own GitHub token, so GitHub refuses what they may not do | GitHub |
| A person's token leaks | see [below](#the-token-is-in-the-page). It ends after 8 hours, and no refresh token reaches the page | page, function |
| A token can do too much | the App has four permissions and is installed only where it is needed. *Actions: write* is still a lot, see below | who installs the App |
| Someone is signed in to another person's account | `state` and PKCE; an attempt belongs to one tab, works once and ends after 10 minutes | page, function |
| Another website uses our function | the right `Origin` and `Sec-Fetch-Site`, a JSON body, and no header that lets another site read the answer | function |
| Our server leaks a customer's data | it never has any: the browser talks to GitHub itself | page, function |
| A link opens a board made by a stranger | its file can only name workflows of its own repository, one release workflow in the repositories of its apps, and repositories of the same owner. The page names the repository of a release before the click. It comes from a branch of that repository, never from a commit or a pull request. The page shows whose it is, and refuses a branch name with signs that nobody sees. It does not notice a letter of another alphabet that looks the same, such as a Cyrillic "а" in "main" | page |
| The next person at the same computer | signing out clears the page, the memory and the storage, and ends the token. A page that the browser brings back with Back signs out too. Without signing out, [the list of boards](#the-list-of-boards-stays-in-the-browser) stays | page, function |
| The board shows one version and ships another | the request carries exact versions; the page and the workflow check them again | page, your workflow |
| A start goes to somebody else's repository, because the old name of a renamed one leads there | the board's file is read without following a rename, and a start is not redirected | page |
| A lost answer leads to a second start | a start is sent once. Without an answer its apps are held until a read shows the run, or the person allows another try | page |
| Two people start the same app | the workflow refuses what changed since the person looked ([design](docs/design.md#two-people-at-the-same-moment)) | your workflow |
| Nobody knows who shipped | the workflow run belongs to the person, and the release commit names them | GitHub, your workflow |
| Text from commits runs as code in the page | everything is inserted as text, and the browser refuses anything else | page |

### The token is in the page

This is the price of a page without a server, and we say it plainly. **A script that runs in our page, for example
from a bad npm package, can take the token.** With it, until it ends, somebody can do in the repositories where you
installed the App what
[these permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps#repository-permissions-for-actions)
and your own role allow: read the code, logs and artifacts; start, cancel and approve runs of **any** workflow;
switch a workflow off, which also stops releasing by hand; delete runs and logs, and with them the traces. While the
script is there, it can also get a new token when you are signed in to GitHub. A server that keeps the token would
not have stopped such a script from starting releases you did not want, but it would have kept the token itself and
everything beyond the board out of its reach.

No setting closes this. The headers stop a script from sending the token to most places, but not from leaving the
page with the token in the address, or from using GitHub itself to carry it. So the work goes into not letting such
a script in:

- **No script but ours.** `script-src 'self'`, no analytics, no fonts or pictures from elsewhere. Trusted Types make
  the browser refuse HTML that was made from text.
- **Three packages in the page:** `react`, `react-dom`, `yaml`. Exact versions, with the checksums of the lock file,
  installed without their own scripts. A new version waits 7 days unless it closes a hole, and somebody reads why it
  is needed. The tools that build the page can change it too, so the same rules hold for them.
- **Few people can deploy** ([who](docs/hosting.md#who-can-deploy)).
- **The least a token can do:** install the App only on the repositories the board needs, and protect the production
  environment on GitHub with a required reviewer if your plan has that.

The token is kept in `sessionStorage`: one tab, gone when it is closed. In memory it would not be safer from such a
script
([OAuth for browser-based apps](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-browser-based-apps#section-8.5)),
and every reload would need a new sign-in and leave one more token alive. The price: a program on your computer that
reads the files of your browser may find it there, for up to 8 hours, and a tab that you duplicate gets a copy.
Browser extensions that may read the page can take it as well. If you close the tab in the second in which a sign-in
finishes, its token was never stored, so nothing can end it before its 8 hours are over.

### The list of boards stays in the browser

So that the list is there at once the next time, the page keeps one entry in `localStorage`, for the person who signed in
last. In it are names of accounts and repositories, whether there is a board, its title, the last 10 boards that were opened,
with their branch, the number of the person at GitHub, and times. Never the token, a file, a commit, a version or a person's
name. The name of an account can be the login of a person, also yours.

**The price: who closes the tab without signing out leaves names of private repositories on that computer for up to 7
days.** The page shows them only to the same person, but somebody who can use that browser profile or read its files finds
them. After 7 days the page does not use them any more. It can delete them only when somebody opens it again, so on a computer
where nobody does they stay on the disk. **On a computer that is not yours, sign out.** That deletes the entry at once.

Nothing is decided from this list, and no start uses it. Another person's sign-in deletes it. When GitHub ends the
sign-in, it stays for the same person.

### The function

It exchanges a code for a token and ends a token. It stores nothing and logs nothing. A stranger can call it from a
program, but a code that was stolen from a normal sign-in is worth nothing without the verifier in your tab.

**This does not protect a code from a link that somebody else made.** Such a link leads to the real GitHub and asks
you to sign in to ReleaseShip, but the verifier is his. Your code then arrives at our page, which refuses it and
removes it from the address. He gets a token only if he can also see that address, for example with a browser
extension or as somebody who may read the traffic at Cloudflare. So start the sign-in only on the board itself.

The refresh token that GitHub sends along is dropped in the function.

### The client secret

**Alone it opens nothing. Together with a script in the page it is worse than either:** the script brings fresh
codes, the secret turns them into refresh tokens, and each of those is good for 6 months and brings the next one,
also after the script is gone. A bad package can get both, because the build can read the secret. So taking the bad
package out is not enough: [delete the secret as well](docs/hosting.md#the-brake).

Why nothing alone: GitHub gives a token only for a fresh code, which it sends to the browser of the person who
signs in, to an address registered in the App. With a token that was stolen as well, the secret can check, replace
or end that token, and renew it if it is a refresh token. It cannot sign in as the App; that takes the private key,
which nobody has. If it leaks, [replace it](docs/hosting.md#replace-the-client-secret).

**Keep the device flow off** in the App. With it, the public client id is enough to ask somebody for a sign-in by
message, without the secret and without an address.

## The public board, later

**It opens only after a security test** by somebody who did not build it
([what it covers](docs/tasks/07-hosted.md#the-security-test)).

**Your code never passes through our servers, but you trust the page we deliver.** Whoever can change that page can
take the tokens of the people who open it, and then read the code and start **any** workflow in the repositories you
chose. So install the App on as few repositories as possible, or [run the page yourself](docs/hosting.md) with an
App of your own.

The App belongs to the organization `liczi-tech`. Whoever takes over an owner's account there could make a new
private key and reach every installation. So before the board opens, that organization must have few owners, all
with passkeys or security keys, no other App managers, and no private key that anybody keeps.
