# Contributing

Bug reports, documentation fixes and pull requests are welcome. For anything bigger than a small
fix, open an issue first.

```bash
npm run dev   # the demo, with the production headers
npm test      # the rules
```

- **No runtime dependencies** without a strong reason.
- **Rules live in `public/app/model.js`**, with no DOM and no network, and every change comes with a
  test that fails without it.
- **Text goes into the page as text.** No `innerHTML`.
- **Demo data is invented.** No real organisations, repositories, hosts or versions.
- **Look:** the Liczi Tech family (Deep Ocean, blue, DM Sans). Coral is only for the maker's mark.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).

By contributing you agree that your contribution is licensed under the [Apache License 2.0](LICENSE).
