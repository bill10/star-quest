---
bump: patch
---
### Fixed

- **An update no longer leaves terminals broken where node-pty has to be compiled.** On platforms with no prebuilt node-pty that loads (32-bit ARM, musl, an old glibc), npm 12 installs it uncompiled. Settings' Update and `star-quest update` now check it and compile it, and if that fails they say so and don't restart. This starts with the update after the one that brings this version.
- **The login service no longer crashes in a loop when node-pty can't load.** It logs one line, stays stopped, and `star-quest status` says why. Fix it, then `star-quest restart`. A service installed earlier waits instead of exiting; `star-quest start` rewrites it.
