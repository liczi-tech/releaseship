# 06 Sign in with GitHub

Depends on: 02 and 03. Built **before 04**, so that releases are tested with the token that stays.

## Goal

The board shows "Sign in with GitHub". After that it reads with the token of the person who signed in, says who that
is, and lets them sign out. The page never sees the token. `--login gh` still works, for reading only.

The hosted version (07) uses the same code with other parts plugged in. What it replaces is an argument here: the
origin, the store, and where a configuration comes from. **Nothing outside `server/main.ts` and `server/local.ts`
may assume 127.0.0.1, one person, one board, or that memory survives until the next request.**

This changes the result of task 03. Its brief stays as it was built.

## Read first

- `AGENTS.md`, `docs/decisions.md` 5, 6, 24, 25, 27, 30 and 31, `docs/design.md` "Signing in", `SECURITY.md`
- `server/main.ts`, `server/local.ts`, `server/api.ts`, `server/github.ts`, `test/fake-github.ts`,
  `test/server.test.ts`, `test/browser/live.spec.ts`
- `src/contract.ts`, `src/live/source.ts`, `src/main-live.tsx`, `src/ui/Board.tsx`, `src/ui/SideBar.tsx`
- GitHub: [the browser flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app#using-the-web-application-flow-to-generate-a-user-access-token),
  [ending a token](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token)

## Contract

### Files

| File | Does | `node:` imports |
| --- | --- | --- |
| `server/login.ts` | `createGitHubLogin({ clientId, clientSecret, origin, attempts, sessions, fetch, now })` and `createGhLogin({ token, fetch, now })`, both a `Login` | no |
| `server/store.ts` | `createMemoryStore({ now, max })`, a `Store` | no |
| `server/boards.ts` | `oneBoard(config)`, a `Boards` | no |
| `server/api.ts` | `createApi({ login, boards, origin, dryRun, fetch, now })` | no |
| `server/main.ts` | `--app`, `--login`, reads the App file | yes |

```ts
interface Session { id: string; token: string; viewer: { id: number; login: string; name: string | null }; until: number }
interface Store<T> {
  add(value: T, until: number): Promise<string>;   // what goes into the cookie
  get(key: string): Promise<T | null>;             // null once `until` has passed
  take(key: string): Promise<T | null>;            // get, and remove if the store can
}
interface Login {
  via: 'github' | 'gh';
  find(request: Request): Promise<Session | null>;
  handle(request: Request): Promise<Response | null>;   // its own routes; null: not mine
  end(request: Request): Promise<boolean>;              // removes the session, then ends the token at GitHub
}
interface Boards {
  /** `id` is what the page asked for, null for the only one. null: this person has no such board. */
  open(session: Session, id: string | null): Promise<BoardConfig | null>;
}
```

- The memory store makes a key of 32 random bytes as base64url and drops the oldest entry above `max` (20 here). The
  hosted store will put the whole sealed value into the cookie, so it returns **a new object for every request** and
  cannot remove anything. Hence `Session.id`, 32 random bytes made at the sign-in: never compare sessions by
  reference.
- Random values, SHA-256 and base64 come from `crypto` and `btoa`, which exist without `node:`.
- With `gh`, `find` always gives the same session, without a cookie.

### What belongs to one session

Task 03 has one GitHub client, one snapshot of 60 s, one shared read and one memory of answers that never change.
All of them now belong to a session **and** a board: `Session.id`, then the board, then the question.

- Nothing is shared between sessions, not even the comparison of two commits, although it is the same for everybody:
  who may see it is not. The same person in two browsers has two.
- An answer that never changes may be used only if the repository was visible **in the current read**. Otherwise a
  person who lost access would keep seeing its commits.
- Drop everything of a session when it ends, and the oldest above 20 sessions.

The price: the first read after every sign-in is a full one. With 30 apps of 30 versions that was 1,166 requests on
the fake GitHub (task 03), an estimated two minutes, and the next one 8. That is fine for a few people on one
computer. Task 07 makes it cheaper before it hosts anything.

### Names that become addresses

A path from the configuration can leave its repository today. `validateConfig` accepts `../..` as a repository and any
text as a workflow, and `fetch` resolves `..`: the workflow `../../../../../other/repo/actions/workflows/x.yml` calls
the repository `other/repo`. With task 04 that is a `POST` with a person's token. So, before 04:

- `rest(method, segments: string[], query?, body?)` instead of a finished path. It encodes each segment and throws on
  `.`, `..` and empty ones.
- `validateConfig` and the schema: neither half of a repository is `.` or `..`; a workflow is a file name,
  `[A-Za-z0-9._-]+` with `.yml` or `.yaml`; a branch has no `..`, `:`, space or control character. Say so in
  `docs/configuration.md` as well.

### Command line

`npm start -- --config <file> [--port 8791] [--app <file>] [--login gh]`

- The App file holds `{ "client_id": "…", "client_secret": "…" }`. Without `--app` it is
  `~/.config/releaseship/app.json`.
- Each of these ends with exit code 1 and one sentence: no such file ("Set up the App: docs/github-app.md. Or read
  with the login of gh: --login gh"), not JSON, a field missing, a `pem` in it ("The board does not need the private
  key. Remove it."), readable by others ("Run: chmod 600 …", not on Windows).
- The server never falls back to `gh` by itself. `gh` runs only with `--login gh`.
- With another port it prints the callback address that the App must have.
- The origin is always `http://127.0.0.1:<port>` here. It is made once, in `main.ts`, and passed on. `Host`,
  `Origin`, the callback and the cookies are all derived from it.

### Routes

| Request | Answer |
| --- | --- |
| `POST /api/login` with `{}` | 200 `{ "url": … }`, and the attempt cookie. The page goes there |
| `GET /api/login/callback` | 303 to `/` with the session cookie, or to `/?sign-in=<reason>` without one |
| `POST /api/logout` with `{}` | 200 `{ "ended": true or false }`: whether GitHub confirmed the end of the token |
| `GET /api/board` | as in 03; 401 `signed-out` without a session. `?board=<id>` asks for one of several; here any id is 404 `no-board` |

With `--login gh` the first three are 404. Checks, in this order, in one function that 04 uses too:

1. `Host`, route, method, as in 03.
2. If `Sec-Fetch-Site` is there, it must be `same-origin` or `none`, else 403 `wrong-origin`. Only the callback is
   exempt: it comes from GitHub.
3. For `POST`: `Origin` is exactly ours; missing or `null` is wrong. 403 `wrong-origin`.
4. For `POST`: the content type is JSON. 415 `not-json`.
5. A session, except for `/api/login` and its callback. 401 `signed-out`.
6. For `POST`: at most 16 kB, counted while reading. 413 `too-big`.

### Cookies

| | Name on `http` | Name on `https` | Attributes |
| --- | --- | --- | --- |
| Attempt | `releaseship-login-<port>` | `__Host-releaseship-login` | `HttpOnly; SameSite=Lax; Max-Age=600` |
| Session | `releaseship-<port>` | `__Host-releaseship` | `HttpOnly; SameSite=Strict; Max-Age=<until the end>` |

- On `http`: `Path=/api/login` and `Path=/api`. On `https`: `Path=/; Secure`, which `__Host-` asks for. Build
  and test both now.
- They hold only what the store returned. The page cannot read them.
- The attempt cannot be `Strict`: the way back from GitHub starts on another site.
- **Cookies ignore the port.** Hence the port in the name, or two boards sign each other out.

### The flow

**Start:** make `state` and a verifier (32 random bytes each, base64url), store them for 10 minutes, and answer with
`https://github.com/login/oauth/authorize` and `client_id`, `redirect_uri`, `state`, `code_challenge`,
`code_challenge_method=S256`, `scope=offline_access`, `prompt=select_account`.

- `redirect_uri` is `<origin>/api/login/callback`.
- `offline_access` is no permission. It makes the token expire even if the App's settings say otherwise.
- `select_account` shows who is about to sign in. Without it, "Sign in" after "Sign out" could go through unseen.

**Callback:**

1. `take` the attempt from its cookie, and delete the cookie whatever happens next. None, or a `state` that differs:
   `start-again`. Until here nothing goes to GitHub.
2. `error=access_denied`: `cancelled`. `redirect_uri_mismatch`: `callback`. Any other `error`, or no `code`: `failed`.
3. `POST https://github.com/login/oauth/access_token`, once, with the values in the form body, never in the address,
   `Accept: application/json`, `redirect: 'error'` and 20 s.
4. **The status does not say whether it worked:** a refusal can be a 200 with `error`. Only an `access_token` that
   starts with `ghu_` counts; `gho_` would be an OAuth App. Assume nothing about its length.
   `incorrect_client_credentials`: `app`. Anything else: `failed`.
5. Take `access_token` and `expires_in`. Never store the refresh token.
6. `GET /user` for `id`, `login` and `name`. If that fails, end the token: `failed`.
7. End the session this browser had, and make a new one with a new `id`. Never take over anything the browser sent.

`until` is `expires_in` from now, at most 8 hours, minus one minute.

**The end of a session**

| What happens | What it means |
| --- | --- |
| Sign out | the session goes first, then `DELETE https://api.github.com/applications/{client_id}/token` with Basic `client_id:client_secret`. If GitHub does not confirm: "Signed out here. The token ends by itself at 17:40." |
| 8 hours | sign in again. No refresh. A running release goes on, because the workflow does not use this token |
| Restart | everybody signs in again. The old token lives on at GitHub until its 8 hours are over, but nobody has it |
| GitHub answers 401 | ask `GET /user` once. 401 again: remove the session, `signed-out`. Otherwise `github-refused`: GitHub documents a [401 for a missing GraphQL permission](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app#choosing-permissions-for-graphql-api-access) too, and signing in again would not help |

Only with `--login gh` may a text say "Run: gh auth login".

### What the App cannot reach

At the first read of a session, `GET /user/installations?per_page=100`. It lists only installations of this App. Gaps
with the new `what: 'access'` and `app: null`:

- An owner from the configuration is not in the list: "GitHub shows nothing private of harbor-shop. Either the App is
  not installed there, or you have no access, or your organization uses single sign-on: open
  https://github.com/orgs/harbor-shop/sso, then sign out and in again."
- `permissions` lacks one of `contents: read`, `statuses: read`, `checks: read`, `actions: read`: name it.
- `actions` is only `read`: no gap. That is an App for reading only, and 04 then offers nothing to start.
- `suspended_at` is set: "The App is paused for harbor-shop. An owner can switch it on again."

If this request fails, add nothing: what cannot be read has its own gap from 03. Skip it with `gh`.

### The page

```ts
// src/contract.ts, all optional, so the demo stays as it is
Snapshot.viewer?: { login: string; name: string | null; via: 'github' | 'gh'; until: string | null }
Source.signIn?(): Promise<void>      Source.signOut?(): Promise<void>
ProblemCode: 'signed-out', 'no-board'       Gap.what: 'access'
```

| State | Shows |
| --- | --- |
| `signed-out`, no snapshot | ReleaseShip, one sentence, "Sign in with GitHub", and below it "Made by Liczi Tech". No "Read again" |
| `signed-out`, old snapshot | the old data with its age, "Your sign-in has ended", the button, no approving. Say that the list is lost on the way to GitHub |
| `no-board` | "This board is not there, or you may no longer see it." **The old data is cleared**, unlike after other failures |
| signed in | "Signed in as mona" and "Sign out" in the header |
| `--login gh` | "Reading as mona, through gh", no button |
| `/?sign-in=<reason>` | our own sentence for `start-again`, `cancelled`, `callback`, `app`, `failed`. Ignore any other value. Then remove it from the address |

- `Board` calls the methods of a source without `this`, so `signIn` and `signOut` are plain functions.
- `signIn()` posts, then `location.assign(url)`. A form does not work: the headers say `form-action 'none'`.
- No profile picture: `img-src 'self'` stays.
- `signOut()` clears the snapshot before it asks the server. If `viewer.login` changes, the board starts afresh
  (React `key`), so nobody approves a list that somebody else picked.
- **Liczi Tech** (decision 30): the line "Made by Liczi Tech" in the side bar stays, with its link to
  https://liczi.tech. It opens in a new tab, because leaving the page loses the list. On a narrow page it is hidden
  today: show it at the end of the page. Never put it into a dialog, the list, a message or an error, and never
  before the button that signs in.

## Attacks it must refuse

One test per line, in `test/login.test.ts` unless noted. "Nothing sent" means that the fake GitHub saw no request.

| Attack | Test |
| --- | --- |
| **Login CSRF:** you end up in the attacker's account | his `code` and `state`, (a) without an attempt cookie, (b) while your own attempt is open, (c) after 10 minutes: no session cookie, nothing sent |
| Another website starts a sign-in | `POST /api/login` with a foreign `Origin`, `null`, none: 403. `GET`: 405 |
| **Stolen code** | your code in the attacker's own attempt, with his valid `state`: GitHub refuses the verifier, no session |
| **Replayed code** | the same callback twice, one after the other and at the same moment: one token request, one session |
| **Another website calls the server** | with a valid cookie and `Sec-Fetch-Site: cross-site` or `same-site`: 403, nothing sent. Foreign `Origin` on logout: 403, still signed in. Wrong `Host` on every new route. No answer has a CORS header |
| **Another person's session** | a made-up, changed, empty, expired or signed-out key: 401 |
| **Another person's data** | two people, the same board, different rights: Mona may read the code repository, Hubert may not. For every order of their requests, also at the same moment and within 60 s, **each answer equals the one of a fresh server that only this person uses**, apart from its times. Again with a store that returns a new object every time. Again after Mona loses the code repository in the middle of her session |
| A configuration that leaves its repository | `../..`, `a/..`, a workflow with `/`, `%2e%2e` or `..`: refused by `validateConfig`, and by `rest` when called directly. Nothing sent |
| A key planted before the sign-in | the key is a new one afterwards, the old one gives 401, and its token was ended |
| **A secret gets out** | see below |
| The callback as an open redirect | `Location` is always `/` or `/?sign-in=` with one of our five words |

"Another person's data" is the most important test of the hosted version. Write it as a loop over orders, not as one
example.

**The leak test** extends the one from 03. Use values that are easy to find for the token, the refresh token, the
client secret, the verifier, the code, and both keys. Go through every route and every error, and search all bodies,
headers, stdout and stderr. Only the two `Set-Cookie` headers may hold a key. Include: the token address answers 500
with the secret in its body, HTML, or broken JSON; `fetch` throws an error that quotes the request; an App file with
broken JSON.

## Steps, test first

1. `test/fake-github.ts` learns to sign people in: `authorize(url, person)` returns the callback address and remembers
   the challenge. A code works once, for 10 minutes, and only with the right secret, `redirect_uri` and verifier.
   **Test the fake first:** if it accepted a wrong verifier, the test for the stolen code would prove nothing.
2. The names that become addresses. This is a fix of its own: a separate commit, with the tests first.
3. `createGhLogin`, `oneBoard`, and `createApi` with both. The tests of 03 and `live.spec.ts` pass again through them.
4. The store, then the flow, then the table of attacks. Run the flow a second time with an `https` origin.
5. The command line and the App file.
6. The live source and the page, with rows in `test/browser/states.html`.
7. `test/browser/login.spec.ts`: sign in, see the name, reload, sign out, sign in as somebody else. Then cancel at
   GitHub. Then let the 8 hours pass on a fake clock.

### Traps

- `server/local.ts` passes only the method and the address to the API. Now it needs the headers and the body too.
  Count the body while it arrives, and stop at the limit.
- Two cookies in one answer: `Object.fromEntries(headers)` in `server/local.ts` keeps only one. Use `getSetCookie()`.
- `JSON.parse` quotes the text in its error message, here the App file or GitHub's answer. Never pass that message on.
- In the browser test, answer `https://github.com/**` with a page that has a link to the callback. A faked 302 does
  not count as coming from another site, so it would hide a wrong `SameSite`. WebKit does not accept one at all.
- Do not log the address of the callback: it holds the code.
- `curl … /api/board | node scripts/summary.ts` works only with `--login gh` now, because `curl` has no session.

## Acceptance criteria

- `npm run check` passes with the network switched off.
- `npm test` lists every line of the table of attacks and the leak test by name.
- `grep -nE "node:|process\.|Buffer" server/login.ts server/store.ts server/boards.ts server/api.ts` finds nothing.
- `grep -nE "127\.0\.0\.1|localhost|WeakMap" server/login.ts server/store.ts server/boards.ts server/api.ts` finds
  nothing.
- `grep -rln "github.com/login" server` prints only `server/login.ts`.
- `node server/main.ts --config examples/monorepo.json --app /none.json` prints one sentence and exits with 1.
- With a server running: `curl -s http://127.0.0.1:8791/api/board` gives `signed-out`, and
  `curl -s -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8791/api/login` gives `wrong-origin`.
- `git diff <merge of 03> --stat -- public/_headers` is empty.
- The pull request says that nobody signed in to the real GitHub. That is the owner's step E, with the App
  `releaseship-dev`. Its secret is never needed for a test.

## Not in this task

Starting releases (04), finding boards by themselves, hosting and its sealed cookie (07), refresh tokens, a list of
who may use the board, several Apps at once, GitHub Enterprise Server, registering the App from the board.
