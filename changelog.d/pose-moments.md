---
bump: minor
---
### Added

- **A theme's pose can be a still with moments.** In `theme.json`, a pose may be `{ "still": "idle.png", "moments": ["blink.webm", "tilt.webm"], "every": [4, 14] }` instead of a file: the still is held, and after a random wait (3 to 12 seconds by default) one short clip plays once over it, never the same twice in a row, then the still again. A pose change cuts a moment short at once, and with reduced motion it is the still only. A filmed character then rests and blinks like a person instead of looping. Each clip must begin and end on the still's frame; see docs/themes.md, "A still with moments".
