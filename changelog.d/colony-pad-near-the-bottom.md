---
bump: patch
---
### Fixed

- **Colony: the landing pad sits low in the room, and every site starts above it.** On Space, Vega's reply and your message could cover the bottom half of Home, hiding sites low on the screen. The planet is now drawn a little larger, so the pad shows just above the box when a long reply is open and more of the planet behind it fills the room. The open lots that sat in front of the pad (plots 4 to 6) moved to bare ground behind it, and the construction yard's first lot moved up its own site, clear of your message. Projects keep their plot numbers; only where those plots are has changed. Themes can do the same with the new `scene.zoom` key (docs/themes.md).
