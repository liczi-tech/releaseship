# Contributing

Bug reports, documentation fixes and pull requests are welcome. For anything bigger than a small
fix, open an issue first.

```bash
npm ci
npx playwright install chromium   # once, for the browser tests
npm run dev       # the demo, drawn again when you save a file
npm test          # everything without a browser: the rules, reading GitHub, the server
npm run check     # everything CI runs: also types, both builds and the browser tests
```

`npm run dev` cannot run under the production headers. `npm run build && node scripts/preview.ts` serves the built
pages with them, and so do the browser tests.

- **Few dependencies, exact versions.** At run time only what [decision 14](docs/decisions.md) names; anything more
  needs a strong reason.
- **Rules live in `src/model.ts`**, with no DOM, no network and no clock, and every change comes with a test that
  fails without it.
- **The page talks to its data only through a `Source`** (`src/contract.ts`).
- **The demo keeps its behaviour.** `test/browser/demo.spec.ts` finds things by role and name, never by class.
- **Text goes into the page as text.** No `innerHTML`.
- **Demo data is invented.** No real organisations, repositories, hosts or versions.
- **Look:** the Liczi Tech family (Deep Ocean, blue, DM Sans). Coral is only for the maker's mark.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).

By contributing you agree that your contribution is licensed under the [Apache License 2.0](LICENSE).
