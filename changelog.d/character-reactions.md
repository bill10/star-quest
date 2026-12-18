---
bump: minor
---
### Added

- **A theme's character can react like a person on a video call.** A theme with `character.events` in its `theme.json` listens while you type on Home, and plays a one-off clip when you send (`send`, a nod), when Vega starts on it (`work`, a look away) and when the reply is in (`replyEnd`, a smile). Each is optional, and none plays with reduced motion. Themes without `events`, the built-in ones included, are unchanged. docs/themes.md, "Reactions", has the format.
