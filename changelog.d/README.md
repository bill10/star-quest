# changelog.d

Each PR that should ship a release adds one file here,
`changelog.d/<branch-name>.md`, and never edits `VERSION`, `package.json`'s
version or `CHANGELOG.md`:

```markdown
---
bump: patch
---
### Fixed

- **What changed, in bold.** Why it matters and how to use it.
```

`bump` is `major`, `minor` or `patch`. On merge to main, the release workflow
turns every fragment into the next version's CHANGELOG section, then tags,
releases and publishes it to npm. See CONTRIBUTING.md "Releases".
