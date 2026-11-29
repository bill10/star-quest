---
bump: patch
---
### Fixed

- **The `npm warn install-scripts` message is explained, and `star-quest doctor` reports terminals that can't load.** The README's Quick start says why the warning is safe to ignore on arm64 and x64 (macOS and glibc Linux) and how to install without it. Where node-pty has no ready-built binary, doctor now says so with the command to run, instead of stopping on a stack trace.
