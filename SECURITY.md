# Security

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:
[Security → Report a vulnerability](https://github.com/liczi-tech/releaseship/security/advisories/new).
We aim to answer within 5 working days.

## Today

The repository holds a static demo. It has no backend, stores nothing and sends no requests to other
hosts. `public/_headers` sets a strict Content-Security-Policy.

## Threat model for the planned function

A release board can put code on production. These rules are fixed before it is written:

| Risk | Rule |
| --- | --- |
| Someone uses the board without the right to ship | it works with the person's own GitHub token, so GitHub refuses what they may not do |
| A person's token leaks | it stays in an encrypted `HttpOnly`, `Secure` cookie, never reaches the page's scripts or the logs, and expires after 8 hours |
| A token can do too much | the App is installed only on the repositories it needs, with only the permissions the targets use. *Actions: write* can start **any** workflow there, so the function allows only the configured one |
| Someone is signed in to another person's account | the sign-in checks `state` and uses PKCE |
| A forged request from another site | writes need a same-origin check and a JSON body |
| The board shows one version and ships another | the request carries exact versions; the function and the workflow check them again |
| Nobody knows who shipped | the workflow run belongs to the person, and the release commit names them |
| Text from commits runs as code in the page | everything is inserted as text, never as HTML |
