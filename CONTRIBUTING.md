# Contributing

Pull requests are welcome: bug fixes, docs, themes, and features that fit the product (one character on screen, the machinery one click behind).

## Before you open a PR

```sh
npm install
npm run test:fast      # server tests with a scripted Vega: no Claude usage
npm run test:chrome    # page tests in headless Chrome, if you touched a page
npm run demo           # look at your change with made-up data
```

- **Made-up data only** in tests, fixtures, docs and screenshots: names like Alex and Sam, `example.com` addresses, paths like `/Users/alex`. No real names, emails, paths, banks, tokens or messages.
- For a visible change, put before and after screenshots (from `npm run demo`) in the PR.
- Keep a development server away from the Star Quest you use: the tests and the demo use throwaway folders, and `STAR_QUEST_DIR` and `PORT` set a dev server's folder and port. Never point a test at your real Star Quest, Claude Code or Finnamon folders.

## Where things are

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the server, each page and what was ported from where. [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md) hold the product context and the design system, and [docs/mocks/index.html](docs/mocks/index.html) the mocks the pages were built from. No framework and no build step: plain HTML, CSS and ES modules in `public/`, Node in `server/`.

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
