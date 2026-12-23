# Security

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:
[Security → Report a vulnerability](https://github.com/liczi-tech/releaseship/security/advisories/new).
We aim to answer within 5 working days.

## Today

The repository holds a static demo. It has no backend, stores nothing and sends no requests to other
hosts. `public/_headers` sets a strict Content-Security-Policy.

## Threat model for the live board

A release board can put code on production. These rules are fixed before it is written:

| Risk | Rule |
| --- | --- |
| Someone uses the board without the right to ship | it works with the person's own GitHub token, so GitHub refuses what they may not do |
| A person's token leaks | it stays in the server process (hosted: in an encrypted, `Secure` cookie), never reaches the page's scripts, an answer or a log, and ends after 8 hours. Refresh tokens are thrown away |
| A token can do too much | the App has four permissions and is installed only where it is needed. *Actions: write* can start, cancel and delete runs of **any** workflow there, so the server offers only the configured one |
| Someone is signed in to another person's account | `state` and PKCE; an attempt belongs to one browser, works once and ends after 10 minutes |
| One person sees another person's data | a session has its own GitHub client and its own data, and every sign-in makes a new session |
| A forged request from another site | the right `Host` and `Origin`, `Sec-Fetch-Site`, a JSON body, and a `SameSite=Strict` cookie |
| The board shows one version and ships another | the request carries exact versions; the server and the workflow check them again |
| Nobody knows who shipped | the workflow run belongs to the person, and the release commit names them |
| Text from commits runs as code in the page | everything is inserted as text, never as HTML |

**The client secret** alone opens nothing. GitHub gives a token only for a fresh code, which it sends to the browser
of the person who signs in, to an address registered in the App. With a token that was stolen as well, the secret
can check, replace or end that token, and renew it if it is a refresh token. It cannot sign in as the App; that
takes the private key, which the board never has. GitHub
[assumes](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app#client-secrets)
that a program on a person's computer cannot keep it secret. Still, if it leaks, make a new one in the App's
settings and delete the old one.

**Keep the device flow off** in the App. With it, the public client id is enough to ask somebody for a sign-in by
message, without the secret and without an address.

**Cookies do not know ports.** Another server on 127.0.0.1 that you open in the same browser receives the session
key. It would have to be a program on your computer, but do not open strangers' projects beside a board that can
release.

## Hosted, later

**It opens only after a security test** by somebody who did not build it
([what it covers](docs/tasks/07-hosted.md#the-security-test)).

**If you let us host the board, you trust us.** Whoever takes over that server can use the tokens of the people who
are active at that time, directly at GitHub and past every rule of the board: read the code, and start **any**
workflow in the repositories you chose. Each token lasts 8 hours, and can be renewed until we notice and replace the
client secret. So install the App on as few repositories as possible and protect the production environment on
GitHub, or run the board yourself with an App of your own.

The App belongs to the organization `liczi-tech`. Whoever takes over an owner's account there could make a new
private key and reach every installation. So before the board opens, that organization must have few owners, all with
passkeys or security keys, no other App managers, and no private key that anybody keeps.
