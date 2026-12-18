---
bump: minor
---
### Added

- **A realistic character is never frozen.** `"motion": "alive"` in a theme's `character` gives Home's figure a very small movement that never ends (a breath, a lean from the feet, a slight drift) under every pose, videos too, so nothing jumps when the pose changes. And a still's moments can play back to back: `every` now goes down to 0, and `[0, 0]` leaves no gap between clips. Both stop with reduced motion. Other themes, the built-in ones included, are unchanged. docs/themes.md, "Never frozen", has the format.
