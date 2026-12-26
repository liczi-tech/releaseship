# Contributing

Bug reports, documentation fixes and pull requests are welcome. For anything bigger than a small
fix, open an issue first. Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## How a change gets in

Only the maintainers ([CODEOWNERS](.github/CODEOWNERS)) can push to this repository. Everybody else forks it and
opens a pull request. It goes into `main` when the checks pass and a maintainer has approved it.

```bash
npm ci
npx playwright install chromium   # once, for the browser tests
npm run dev       # the demo, drawn again when you save a file
npm test          # everything without a browser: the rules, reading GitHub, the sign-in and its function
npm start         # the built pages with their real headers, and the function, on http://127.0.0.1:8791
npm run test:release   # the release script. It needs Python 3.9 or newer and Git, and no packages
npm run check     # everything CI runs: also types, both builds and the browser tests
```

`npm run dev` cannot run under the production headers. `npm start` serves the built pages with them, and so do the
browser tests. Packages run no scripts of their own when they are installed ([.npmrc](.npmrc)).

## The live page on your computer

The tests use a fake GitHub, and nothing in this repository needs a real one. If you do, register
[an App of your own](docs/github-app.md#the-app-people-sign-in-with) with the callback `http://127.0.0.1:8791/`, and give
its settings to one start. Do not write the secret into a file here:

```bash
read -rs GITHUB_CLIENT_SECRET && export GITHUB_CLIENT_SECRET
GITHUB_CLIENT_ID=<client id> GITHUB_APP_SLUG=<slug> npm start
```

## Rules

- **Few dependencies, exact versions.** At run time only what [decision 14](docs/decisions.md) names; anything more
  needs a strong reason.
- **Rules live in `src/model.ts`**, with no DOM, no network and no clock, and every change comes with a test that
  fails without it.
- **The page talks to its data only through a `Source`** (`src/contract.ts`). Only `src/github/client.ts` puts the token
  into a request.
- **`server/exchange.ts` stays small.** It is there for what needs the App's client secret, and for nothing else.
- **The demo keeps its behaviour.** `test/browser/demo.spec.ts` finds things by role and name, never by class.
- **Text goes into the page as text.** No `innerHTML`.
- **Demo data is invented.** No real organisations, repositories, hosts or versions.
- **Look:** the Liczi Tech family (Deep Ocean, blue, DM Sans). Coral is only for the maker's mark.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).

By contributing you agree that your contribution is licensed under the
[GNU Affero General Public License v3.0 only](LICENSE), and that you have the right to give it under that license.
