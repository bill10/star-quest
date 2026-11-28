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

## Releases

Star Quest is published to npm as [`star-quest`](https://www.npmjs.com/package/star-quest) by GitHub Actions. Nobody bumps a version or runs `npm publish` by hand.

**In your PR**, if the change should ship, add one file `changelog.d/<slug>.md`, a short name with no slash such as the end of your branch name (see [changelog.d/README.md](changelog.d/README.md)):

```markdown
---
bump: patch
---
### Fixed

- **What changed, in bold.** Why it matters and how to use it.
```

`bump` is `major`, `minor` or `patch` (plain semver). Never edit `VERSION`, `package.json`'s version or `CHANGELOG.md`: each PR has its own fragment, so parallel PRs don't conflict. A PR with no fragment (docs, tests, tidying) merges without a release and goes out with the next one.

**On merge to main**, [.github/workflows/release.yml](.github/workflows/release.yml):

1. Runs `node scripts/release.js`, which bumps `VERSION` by the largest `bump` among the waiting fragments, writes that version into `package.json` and `package-lock.json`, adds a `## [X] - date` section to the top of `CHANGELOG.md` and deletes the fragments.
2. Commits that to main as `vX release: <PR title>` with the workflow's own token, so it starts no second run.
3. Tags the commit `vX` and creates a GitHub Release whose notes are that CHANGELOG section.
4. Publishes `X` to npm with `npm publish --provenance --access public`, through npm trusted publishing: npm trusts this repository's `release.yml` over OIDC, so there is no npm token anywhere. A version already on npm is skipped, so re-running the workflow (Actions, Release, Run workflow) is safe.

Merges that land close together go out as one release: one run goes at a time, a newer pending run replaces an older one (which shows as cancelled), and each run releases every fragment on main. A fragment that `scripts/release.js` can't read fails the run and holds back every release until it is fixed on main, so `npm run test:fast` checks the fragments in `changelog.d/` before you open the PR. While `package.json` says `"private": true`, fragments wait in `changelog.d/` and nothing is released.

To try the version step without touching your checkout, copy `VERSION`, `CHANGELOG.md`, `changelog.d/`, `package.json`, `package-lock.json` and `scripts/` to a throwaway folder and run `node scripts/release.js <folder>` there.

**One-time setup**, by the package owner before the first release: on npmjs.com, the package's Settings, Trusted Publisher, GitHub Actions, with this repository and the workflow file name `release.yml`. Renaming the workflow file breaks publishing until that is updated.

## Where things are

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the server, each page and what was ported from where. [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md) hold the product context and the design system, and [docs/mocks/index.html](docs/mocks/index.html) the mocks the pages were built from. No framework and no build step: plain HTML, CSS and ES modules in `public/`, Node in `server/`.

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
