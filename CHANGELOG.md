# Changelog

Every release of Star Quest, newest first. Each section is written by
`scripts/release.js` from the `changelog.d/` fragments merged since the last
release; see [CONTRIBUTING.md](CONTRIBUTING.md#releases). Don't edit it by hand.

## [0.1.1] - 2026-11-29

### Fixed

- **The `npm warn install-scripts` message is explained, and `star-quest doctor` reports terminals that can't load.** The README's Quick start says why the warning is safe to ignore on arm64 and x64 (macOS and glibc Linux) and how to install without it. Where node-pty can't load, doctor now says so with the command to run, instead of stopping on a stack trace.

## [0.1.0] - 2026-11-28

### Added

- **First npm release: `npx star-quest`.** Star Quest installs and starts from
  npm, with no clone. Version 0.0.1 only held the name and pointed to GitHub.

