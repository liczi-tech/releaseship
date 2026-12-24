# 06 The static page, and signing in

Depends on: 02 and 03. Built **before 04**, so that releases are tested with the token that stays.

## Goal

The board is a static page. The browser reads GitHub by itself, with the token of the person who signed in. One
small function does only what needs the App's client secret: exchange the code for a token, and end the token at
sign-out. The page opens the board of a repository: `/?board=harbor-shop/infra`. The local server and the login of
the GitHub CLI go away.

This is one pull request. The cheaper first read is a task of its own ([09](09-fewer-requests.md)), because it
changes how changes are computed and not where the code runs.

**Before you start:** if `AGENTS.md` still says that the token stays in the server process, stop and ask the owner.
Its rules were written for the design that this task replaces, and only the owner changes them.

## Read first

- `AGENTS.md`, `docs/decisions.md` 5, 6, 26, 28, 30 and 33, `docs/design.md` "Signing in", `SECURITY.md`
- `server/read.ts`, `server/github.ts`, `server/api.ts`, `src/live/source.ts`, `src/main-live.tsx`,
  `src/contract.ts`, `src/ui/Board.tsx`, `src/ui/SideBar.tsx`, `test/fake-github.ts`, `test/browser/live.spec.ts`
- GitHub:
  [the browser flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app#using-the-web-application-flow-to-generate-a-user-access-token),
  [ending a token](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token). Cloudflare:
  [Pages Functions](https://developers.cloudflare.com/pages/functions/),
  [`_headers`](https://developers.cloudflare.com/pages/configuration/headers/)

## What moves, and what goes

| Today | Then |
| --- | --- |
| `server/read.ts` | `src/github/read.ts`, unchanged except for imports |
| `server/github.ts` | `src/github/client.ts`, see [Reading](#reading) |
| `server/api.ts` | gone. Its sharing of one read and its pause of 5 s go into `src/live/source.ts` |
| `server/local.ts`, `server/main.ts`, `scripts/summary.ts`, `test/server.test.ts` | gone, with `--config`, `--port` and the `gh` login |
| `server/static.ts` | `scripts/static.ts`, only for `scripts/preview.ts` |
| | `server/exchange.ts`: the function, and nothing else in `server/` |
| | `functions/api/[[route]].ts`: gives Cloudflare's request and settings to it, at most 10 lines |
| | `src/live/sign-in.ts`, `src/live/board-file.ts` |

An earlier attempt with sessions on a server was stopped (`wip/server-sessions`). Two of its commits fit as they
are, take them first: `e241532` (a name in the configuration cannot lead out of its repository) and `391cd49` (the
fake GitHub signs people in).

## Contract

### The function

`createExchange({ clientId, clientSecret, slug, fetch })` returns `(request: Request) => Promise<Response>`. It has
no storage, no `node:`, no `console`, and it talks to two addresses at GitHub.

| Request | Answer |
| --- | --- |
| `GET /api/app` | 200 `{ "clientId", "slug" }`, both public. 503 `not-set-up` when a setting is missing |
| `POST /api/token` with `{ "code", "verifier" }` | 200 `{ "token", "seconds" }`, or 503 with one word |
| `POST /api/end` with `{ "token" }` | 200 `{ "ended": true or false }`: whether GitHub confirmed it |

Checks for a `POST`, in this order. The first that fails answers, and nothing goes to GitHub:

1. A known address, else 404. The right method, else 405. `OPTIONS` is a wrong method too.
2. `Sec-Fetch-Site`, if it is there, is `same-origin`. `Origin` is there and equals the origin of the request's own
   address. Else 403 `wrong-origin`.
3. `Content-Type` is JSON, else 415. At most 4 kB, counted while reading, else 413.
4. Exactly the fields above, else 400. `verifier` is 43 to 128 characters of `A-Za-z0-9._~-`, `code` is 1 to 500
   characters without spaces, `token` starts with `ghu_`.

**Token:** `POST https://github.com/login/oauth/access_token`, once, values in the body, `Accept: application/json`,
`redirect: 'error'`, 20 s. `redirect_uri` is `<origin>/`, made by the function and never taken from the request. Do
not rely on it: GitHub only promises that it is
[a registered callback](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app),
not that it is the one of this sign-in.

- **The status does not say whether it worked:** a refusal can be a 200 with `error`. Only an `access_token` that
  starts with `ghu_`, with a positive `expires_in`, counts. A token without an end is ended at once, and the answer
  is `failed`.
- **The refresh token stays here.** GitHub always sends one with a token that ends
  ([documentation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)),
  and the only way to get none is a token that never ends. So the function builds its answer from two named fields
  and never passes GitHub's on.
- The words: `app` for `incorrect_client_credentials` or a 404, `busy` for 403 and 429, else `failed`. Never
  GitHub's text.
- **Never status 502 or 504,** for any answer: Cloudflare replaces their body with `error code: 502`, and the page
  would not know the word.

**End:** `DELETE https://api.github.com/applications/{client_id}/token` with Basic `client_id:client_secret`. 204 is `true`.

Every answer has `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
`Cross-Origin-Resource-Policy: same-origin` and `Content-Security-Policy: default-src 'none'`, because
[`_headers` does not cover functions](https://developers.cloudflare.com/pages/configuration/headers/). No answer has
an `Access-Control-` header.

### The sign-in

`src/live/sign-in.ts` gets storage, address, history, `fetch` and clock as arguments, so `npm test` can run it.

**Start,** only after a click:

1. `GET /api/app`.
2. Make `state` and `verifier`, 32 random bytes each as base64url, **in the page**. Keep them in `sessionStorage`
   with the time and the address to come back to. The verifier leaves the page only in step 5 of the return.
3. Forget what was read, and clear the page. Otherwise the browser can bring it back from its memory when the next
   person presses Back.
4. Go to `https://github.com/login/oauth/authorize` with `client_id`, `redirect_uri=<origin>/`, `state`,
   `code_challenge`, `code_challenge_method=S256`, `scope=offline_access`, `prompt=select_account`. `offline_access`
   is no permission: it makes the token end even if the App's settings say otherwise. `select_account` shows who is
   about to sign in.

**Return.** The callback is the page itself, `<origin>/?code=…&state=…`. This runs before anything is drawn and
before any other request:

1. Take the attempt out of storage, so it works once.
2. **Clean the address** with `history.replaceState`, whatever happens next: back to where the person was, or `/`.
3. No attempt, one older than 10 minutes, or another `state`: `start-again`. Nothing is sent, and a session that
   exists stays.
4. `error=access_denied`: `cancelled`. `redirect_uri_mismatch`: `callback`. Any other `error`, or no `code`: `failed`.
5. `POST /api/token`, once. Never again with the same code.
6. `GET https://api.github.com/user` for `id`, `login` and `name`. If that fails, end the token: `failed`.
7. End the token of the session that was here before. Then keep `{ token, until, viewer }` in `sessionStorage`.
   `until` is `seconds` from now, at most 8 hours, minus one minute.

`pageshow` with `persisted` means that the browser brought back an old page. **Sign out, then reload it.** Reloading
alone is not enough: Chromium brings the page back with the `sessionStorage` of that time, and in it the token of
somebody who signed out since. The page is empty from `pagehide` on, so the old board does not flash up.

**The end**

| What happens | What it means |
| --- | --- |
| Sign out | storage, memory and page first, then `POST /api/end` with `keepalive`. Not confirmed: "Signed out here. The token ends by itself at 17:40." |
| 8 hours | sign in again. A running release goes on, because the workflow does not use this token |
| Reload | still signed in. Everything is read again |
| The tab is closed | the token is gone from the browser, unless the browser restores the tab. At GitHub it ends by itself |
| A new tab | it asks to sign in: `sessionStorage` belongs to one tab. For most people that is one click and the choice of the account. A tab that is **duplicated** gets a copy of the token, and signing out in one ends it for both |
| GitHub answers 401 | ask `GET /user` once. 401 again: end the session, `signed-out`. Else `github-refused`: GitHub documents a [401 for a missing GraphQL permission](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app#choosing-permissions-for-graphql-api-access) too |

### Reading

`src/github/client.ts` is the only code that puts the token into a request, and it only knows
`https://api.github.com`.

- `rest(method, segments, query?, body?)` from `e241532`: a name cannot lead to another repository.
- No `User-Agent` header, the browser sends its own. `cache: 'no-store'` and `credentials: 'omit'` on every request:
  GitHub allows its answers to be reused for 60 s (`Cache-Control: private, max-age=60`), and a check before a
  release must not get an old one. It also keeps the code of customers out of the browser's cache on disk.
- What was read stays **in memory only**, for one person and one board. Sign-out, another person and another board
  drop it. An answer that arrives after that is thrown away.

`src/live/source.ts` calls `readBoard` instead of `/api/board`: every 60 s while the tab is visible, at most every 5
s when a person asks, one read at a time.

### Opening a board

`readConfig(github, id)` reads `.github/releaseship.json` on the default branch of the repository named in
`?board=owner/name`, again with every read of the board.

- **The address may name a branch:** `/?board=harbor-shop/infra&branch=trial/release-demo`. It is read through
  `ref(qualifiedName: "refs/heads/…")`, never through an expression such as `refs/heads/…:.github/releaseship.json`: Git
  reads `x-1-g<commit>` in one as that commit, and GitHub also finds the commits of forks. A commit id, `refs/pull/…`,
  `HEAD~1`, `a..b`, `x:y`, spaces and control characters are refused, and nothing is sent. The page always shows
  "harbor-shop/infra, branch trial/release-demo". Another branch is another board.

- `id` is `owner/name`, checked like a repository in the configuration. No `board` in the address: a field
  "Repository with the board" and "Open". Finding boards by themselves is task 07.
- No such repository, or no such file: `no-board`, "There is no board in harbor-shop/infra, or GitHub does not show
  it to you", and the old data is cleared.
- **Anybody can send a link to a board,** so the file is not trusted. `validateFoundConfig(config, id)` in
  `src/model.ts` comes on top of `validateConfig`: every `target.repo` is the repository of the file, every other
  repository has the same owner, and the file has at most 64 kB, 50 apps, 5 environments, 20 paths and migrations per
  app and 200 in all, because each of them costs a request per version. A file that breaks a
  rule is shown with its errors (`bad-config`), and nothing else is read.
- The header shows `harbor-shop/infra` beside the title. The title is only what the file claims.

**What the App cannot reach:** `GET /user/installations?per_page=100` once per sign-in and board, as gaps with
`what: 'access'`. `readAccess` in `wip/server-sessions` (`server/read.ts`) does that: the App is not installed for
an owner, is paused, or lacks a permission, with the hint about single sign-on.

### The headers

`public/_headers`. This is the one time the policy gets wider, by `https://api.github.com`
([decision 33](../decisions.md)):

```text
/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self' https://api.github.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'
  Cross-Origin-Opener-Policy: same-origin
  Cache-Control: public, max-age=0, must-revalidate, no-transform
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
```

`trusted-types 'none'` makes the browser refuse `innerHTML` and the like in our code and in every package.
`no-transform` tells Cloudflare not to add scripts. `public/_routes.json` is
`{ "version": 1, "include": ["/api/*"], "exclude": [] }`: the function does not run for the page, so the address
with the code never reaches it.

### The page

```ts
// src/contract.ts, optional, so the demo stays as it is
Snapshot.viewer?: { login: string; name: string | null; until: string }
Source.signIn?(): Promise<void>      Source.signOut?(): Promise<void>
ProblemCode: 'signed-out' | 'no-board' | 'bad-config'       Gap.what: 'access'
```

Remove the codes that only the local server used.

| State | Shows |
| --- | --- |
| signed out, no data | ReleaseShip, one sentence, "Sign in with GitHub", and below it "Made by Liczi Tech" |
| the 8 hours are over | the old data with its age, "Your sign-in has ended", the button, no approving. Say that the list is lost on the way to GitHub |
| signed in | "Signed in as mona" and "Sign out" |
| a sign-in that failed | our own sentence for `start-again`, `cancelled`, `callback`, `app`, `busy`, `failed`, `not-set-up` |

- `Board` calls the methods of a source without `this`, so `signIn` and `signOut` are plain functions. If
  `viewer.id` or the board changes, the board starts afresh (React `key`).
- No profile picture: `img-src 'self'` stays.
- **Liczi Tech** (decision 30): the line in the side bar stays, opens a new tab, and is at the end of the page on a
  narrow one, where it is hidden today. Never in a dialog, the list, a message or an error.

### On your computer

`npm start` builds and runs `scripts/preview.ts` on http://127.0.0.1:8791: the built page with the headers of
`_headers`, and the same `createExchange`. It is for tests and for development, not a second way to run a board. The
tests give it the fake `fetch`. A developer who needs the real GitHub gives it an App of their own through
`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `GITHUB_APP_SLUG`. Without them the demo works, and the live page
says that it is not set up.

## Attacks it must refuse

One test per line, in `test/exchange.test.ts`, `test/sign-in.test.ts` or `test/browser/login.spec.ts`. "Nothing
sent" means that the fake GitHub saw no request.

| Attack | Test |
| --- | --- |
| **Login CSRF:** a link signs you in to the attacker's account | his `code` and `state` (a) without an attempt, (b) while your own attempt is open, (c) after 10 minutes: no session, nothing sent, a session that exists stays |
| **Stolen code** | your code in the attacker's own attempt with his valid `state`: GitHub refuses the verifier |
| **Replayed code** | the callback address opened twice, reloaded, and reached with Back: one token request |
| **A lure:** a person follows an attacker's link to GitHub, made with *his* verifier. Whoever then gets the code can use it | our page refuses it, and neither the address, the current history entry, a `Referer` nor a request holds `code` or `state`, also when the sign-in is refused |
| **Another website uses the function** | foreign `Origin`, `null`, none; `Sec-Fetch-Site: same-site` and `cross-site`; `text/plain`; `OPTIONS`: refused, nothing sent, no `Access-Control-` header |
| **A stranger's program uses the function** | it can only redeem a code whose verifier it has: a `redirect_uri`, `client_id` or any other extra field is 400, nothing sent |
| **The refresh token gets out** | it is in no answer of the function, no storage and no memory of the page |
| **The token goes elsewhere** | in a whole run of the browser it is only in `Authorization` to `https://api.github.com` and in the body of `/api/end`. Not in an address, the page, `localStorage` or the console |
| **A link to a hostile board** | a file in `evil/shop` that starts a workflow of `harbor-shop/infra`, or reads its files: errors, no request about `harbor-shop`. `?board=../x`, `a/..`, `%2e%2e/x`, `__proto__/x`: refused, nothing sent |
| **A branch that is none** | a commit id or a pull request, also as `x-1-g<commit>`: refused, or no board. Never the file of a stranger |
| **A branch name with more in it** | `x:y`, `a..b`, `HEAD~1`, `@{1}`, spaces: refused, nothing sent |
| **The next person in the same tab** | after a sign-out, and after a sign-in as somebody else: nothing of the first person in page, memory or storage, also when a read of the first person answers late, and **after Back past GitHub**. Playwright starts Chromium with `--disable-back-forward-cache`, and with it this test passes without the fix: start it without that flag, and as `channel: 'chromium'`, because the small headless browser never keeps a page |
| **A hostile page frames or opens us** | the built page has every header above, and no script but its own |
| **A script written into text** | `<img onerror>`, `javascript:` in titles, names, reasons: shown as text. Assigning `innerHTML` throws |
| **A secret in an error** | GitHub answers 500 with the client secret in the body, HTML, broken JSON; `fetch` throws an error that quotes the request: no body or header of the function holds the secret, a token, a code or a verifier |

## Steps, test first

1. The two commits from above. Then the moves, without a change in behaviour: the tests of reading pass from their
   new place.
2. `server/exchange.ts` with its attacks. **Test the fake first:** if it took a wrong verifier, the test for the
   stolen code would prove nothing. Where GitHub's documentation promises nothing, the fake must be the weaker one:
   it takes a code without a verifier if no challenge was sent, and any registered `redirect_uri`.
3. `src/live/sign-in.ts`, then `board-file.ts` and `validateFoundConfig`. The fake learns `HEAD:` expressions.
4. The source on `readBoard`, the headers, `scripts/preview.ts`, then delete the server.
5. The page, with rows in `test/browser/states.html`.
6. `test/browser/login.spec.ts` on the built page: sign in, see the name, reload, sign out, sign in as somebody
   else; cancel at GitHub; 8 hours on a fake clock. `live.spec.ts` keeps its cases.
7. The rules for packages from `SECURITY.md`: `.npmrc` with `ignore-scripts=true`, and
   `cooldown: { default-days: 7 }` for npm in `.github/dependabot.yml`.
8. The documents that describe what exists now: `README.md` (commands), `CONTRIBUTING.md`, `docs/configuration.md`,
   "Today" in `SECURITY.md`.

### Traps

- Playwright answers `https://github.com/**` and `https://api.github.com/**` in the browser tests. Answer the first
  with a page that has a link to the callback, not with a 302: a faked redirect does not count as another site.
  Answer `OPTIONS` for the second as GitHub does.
- `JSON.parse` quotes the text in its error message. Never pass that message on.
- React must not start before the address is clean, and `StrictMode` runs effects twice: do the return outside React.
- `page.evaluate` in Playwright is not bound by the Content-Security-Policy for `eval`. Test the policy with the
  page's own scripts.

## Acceptance criteria

- `npm run check` passes with the network switched off, without an account at GitHub or Cloudflare.
- `npm test` and `npx playwright test --list` show every line of the table of attacks by name. For each, the pull
  request says which line of code was removed to see the test fail.
- `ls server` prints only `exchange.ts`. It has at most 150 lines.
- `grep -rnE "node:|process\.|Buffer|console\." server functions src/github src/live` finds nothing.
- `git grep -nE "gh auth|login gh|/api/board" -- src server functions scripts` finds nothing.
- `git diff <merge of 03> -- package.json` shows no new dependency.
- With `npm start` and no settings: `curl -s http://127.0.0.1:8791/api/app` answers `not-set-up`. With three
  invented settings it answers the client id, and
  `curl -s -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8791/api/token` answers
  `wrong-origin`.
- `npm config get ignore-scripts` in the repository answers `true`, and `npm ci && npm run check` still passes.
- By hand, network on, no account, in a copy outside the repository and with invented settings only:
  `npx wrangler@4.176.2 pages dev dist/app --compatibility-date=2026-12-22` gives the same three answers. This is
  Cloudflare's own runtime. It is not a dependency and not part of `npm run check`.
- The pull request says that nobody signed in to the real GitHub. That is the owner's step E.

## Not in this task

Starting releases (04), fewer requests (09), finding boards (07), the project at Cloudflare
([hosting](../hosting.md), the owner's step E), refresh tokens, one sign-in for several tabs, a token for one
repository only (`repository_id`), GitHub Enterprise Server.
