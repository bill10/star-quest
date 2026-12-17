---
bump: patch
---
### Fixed

- **Transparent video poses on Safari and iPhone.** WebKit plays a VP9 WebM but drops its alpha, so a theme's video pose showed as a dark box round the figure. A theme can now ship `x.mov` (HEVC with alpha) beside `x.webm`: Safari and every iPhone browser play the `.mov`, the others keep the `.webm`; with no `.mov`, WebKit shows the idle still instead of the box. docs/themes.md has the ffmpeg line.
