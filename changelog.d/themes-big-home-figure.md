---
bump: minor
---
### Added

- **A theme can draw its character big on desktop Home.** `character.placement.avatar` takes `frameWidth` and `frameHeight`, the size of the frame the character stands in on the dialog box's top edge (9.5rem by 8rem, head and shoulders, when left out), and `bottom`, to stand the figure by its foot instead of its top, so a character cut off at the waist or knees stands behind the box. The frame never runs under the menu: it fills the room between the menu and the box and shrinks from the top as the box grows. The VEGA tag stays beside the frame, but never past the box's middle. Star Quest and Space look as they did. See docs/themes.md.
