# Themes

A theme is a folder, not code: the room's art, the character standing in it (Vega, in one file per pose), where the
character stands, and the theme's own accent colour. Pick one in **Settings → Theme**.

Two themes ship with Star Quest, in `themes/`: **Star Quest** (`themes/star-quest`, the default: the colony planet on a
desktop Home, the ship's bridge on every other page, the hologram Vega) and **Space** (`themes/space`: the ship's bridge,
nearly all window onto the stars, everywhere, desktop Home included, with the steward Vega in a space-grey coat). A theme
sets every room, desktop Home included: one with no `scene` shows its `background` there, with no colony.
Your own go in the `themes` folder beside `config.json`, in Star Quest's data folder (`~/.star-quest/themes/` unless
`STAR_QUEST_DIR` says otherwise; Settings shows the exact path under the theme picks).

## Add a theme

1. Make a folder in that `themes` folder. Its name is the theme's id: lower-case letters, digits, `-` and `_`, up to 40
   characters, and not `star-quest` or `space`.
2. Put the background and the character's files in it.
3. Write a `theme.json` beside them (below).
4. Open Settings again (or reload it). The theme is listed with a thumbnail. No restart.

Replacing a file in the folder (a new `bg.png` under the same name) shows on the next page load. A folder whose
`theme.json` is broken, or names a file that isn't there, is not listed: Settings says which and why, under the picks,
and the server's log says it once. If the theme in use breaks, every page falls back to Star Quest until it is fixed; your
choice stays in `config.json`.

## Make a theme

From a background picture, a character picture and an accent colour, one command makes the whole folder. Vega runs it for
the user (from the repo's folder):

```sh
node scripts/make-theme.js --id dunes --name "Dunes" \
  --background ~/Downloads/dusk.png --character ~/Downloads/navigator.png --accent "#ff7a3d" \
  --description "A caravan tent at dusk, and a navigator" --alt "Vega as a desert navigator, holding a brass astrolabe"
```

It writes the theme's folder in the data folder's `themes` (`--data` for another data folder than the server's), checks the
`theme.json` it wrote with the same reader the server uses, and prints each step, the placement it chose, any notes, and the
folder. Then pick it in Settings → Theme. What it does:

1. **Background**: scaled to a long side of 2560 at the most (`background.jpg`). The veil is the average of the art's darkest
   tenth, pressed down to a deep shade of that hue, so text over the vignette reads; the menu veil grows with the art's
   lightness. A 16:10 thumbnail (`thumb.jpg`) shows the character standing in it.
2. **Cut-out**: a character with a transparent background keeps it. Otherwise macOS's own Vision lifts the character off
   its background, and on a plain backdrop (a white or green sheet) the backdrop's colour is also flooded out of the edges
   and the gaps between curls of hair, and its tint taken out of soft edge pixels, so no pale fringe shows in a dark room.
   Then it is trimmed to the character. A plain or transparent background cuts out best; a busy photo is left to Vision.
   Only the backdrop that reaches the picture's edge is cleared, and a gap that opens onto it (between curls): what the
   character's outline encloses stays, so line art of a white character on a white sheet keeps its white body. A region of
   the backdrop's colour that the outline encloses is a hole only when Vision calls most of it background (the sheet between
   an arm and the body), and an inked part Vision left out (an ear) is kept when it is joined to the character.
3. **Poses**: talk, work and listen are drawn from the character picture by an image model (the Codex CLI, on the user's
   ChatGPT plan), told to keep the same character, style, colours, framing and size and change only the expression and the
   hands. When the character is much the colour of its own backdrop (over a quarter of it), the model is asked for a flat
   backdrop far from every colour in the character instead (the tool picks it: magenta, green, blue…), so the pose cuts out
   cleanly. Each is cut out the same way and aligned onto idle's canvas (scaled and moved to overlap idle's silhouette most), so
   the page's cross-fade doesn't jump. One whose silhouette still overlaps idle's less than 72% has drifted and is idle
   instead; one that fails is idle too. Each says so in a note.
4. **Motion**: `character.motion: "portrait"`, so the still character breathes on the page (see the table below).
5. **Placement**: from the character's proportions, or its face when Vision finds one, the height and top per layout that
   keep its chin above the dialog box. Printed, to tune in `theme.json`.

| Option | What it does |
| --- | --- |
| `--no-generate` | No image model: talk, work and listen are idle (with motion, the character still lives). |
| `--redraw talk,work` | Draw those poses again. Drawings are cached in `themes/.make-theme-cache` by the picture and the prompt, so running again (to change the name or the accent, with `--force`) costs nothing. |
| `--force` | Replace a theme already in that folder. Without it an existing folder is refused. |
| `--codex <path>` | The Codex CLI to run, when it isn't `codex` on the PATH. |
| `--provider codex` | The image model. Codex is the only one now; a video provider (looping poses) can sit beside it in `scripts/theme-maker.js`. |

**What it needs.** The pixel work (`scripts/theme-image.swift`) is compiled on first use with `swiftc`: macOS with the
Command Line Tools (`xcode-select --install`); Vision's cut-out needs macOS 14 or later. Nothing else is installed and
nothing goes over the network but Codex's own calls. Without Swift the pictures are copied as they are (no cut-out, no
resizing, poses all idle) and a note says so. Without Codex, or with it logged out, the poses are idle and a note says so.
Each pose drawn is one image from the user's ChatGPT plan allowance: three per theme, none on a cached run.

**Reading the notes.** "The cut-out's top and sides are still N% solid" means the background may show round the character:
give a picture on a plain or transparent background. "The character is much the colour of its background" (a pale
character on a pale sheet) means a gap in its outline would let the background in: look that no part is see-through, or
give the picture on a contrasting plain background or with transparency. "The cut-out cleared N% of what looks like the
character" means parts of it are see-through: give it that way too. "talk drifted from idle" means the model changed the framing: run again
with `--redraw talk`, or keep idle. To tune where the character stands, change `character.placement` in `theme.json` and
reload; the page reads it on every load.

## The smallest theme

```json
{
  "name": "Dunes",
  "background": "dunes.png",
  "character": { "poses": { "idle": "keeper.png" } }
}
```

## A still with moments

A looping video moves all the time and then repeats, and however long the loop, people notice: nobody moves like that. A
pose can instead be a still that holds, with short clips, its *moments* (a blink, a small turn of the head, a smile), one
played now and then at random:

```json
"poses": {
  "idle": { "still": "idle.png", "moments": ["blink.webm", "tilt.webm", "smile.webm"], "every": [4, 14] },
  "talk": "talk.webm"
}
```

- `still`: the picture shown and held, png, webp or jpg. It doesn't move or loop.
- `moments`: 1 to 12 clips, webm or mp4, played muted. **Each must begin and end on the still's exact frame** (same
  framing, size and pose), so the clip is drawn over the still and taken away when it ends with no jump: film the person
  coming back to where they started, or cut the clip there. Make them the still's size, or at least its shape.
- `every`: `[least, most]`, the seconds between one moment's end and the next one's start, picked at random each time
  (0 to 600, the least first). Default `[3, 12]`. `[0, 0]` is back to back: the next clip is ready before the last one ends
  and takes its place in one frame, and one starts as soon as the pose shows.

One moment plays at a time, chosen at random and never the same one twice in a row (with a single clip, that clip each
time). A pose change (Vega starts talking, working or listening) goes to the new pose at once and cuts a moment short; a
pose that shows again opens on its still and waits afresh (with `[0, 0]`, not at all). Nothing plays in a hidden tab, and for anyone whose system asks
for reduced motion it is the still only. `character.motion` is separate: `"portrait"` breathes the whole pose, moments and
all, and `"alive"` moves the whole figure (below). Any pose can take this form; one given as a file name is as before.

## Never frozen

No real person is completely still for even a second, so a realistic character that holds a still looks like a photo. Two
settings together keep one alive:

```json
"character": {
  "poses": { "idle": { "still": "idle.png", "moments": ["breathe.webm", "blink.webm", "tilt.webm"], "every": [0, 0] }, "work": "work.webm" },
  "motion": "alive"
}
```

- `"every": [0, 0]` leaves no held still between clips. Give it several, a few seconds each and mostly quiet, or it reads as
  fidgeting; with one clip it is a loop.
- `"motion": "alive"` adds a very small movement of Home's whole figure that never ends, under every pose alike: a breath
  (0.45% taller, every 4.1 s), a lean of 0.22° each way from the feet (11.3 s) and a drift of a pixel or so each way (7.3 s).
  The three never line up the same way twice, so it doesn't visibly repeat. It covers the joins between clips and any still.
  All the poses, videos too, move as one, so changing pose or playing a clip never makes the figure jump. The figure stands
  0.4% lower with it, so a character cut off at the waist never shows a gap above the dialog box as it leans. Nothing else
  on the page moves.

`"alive"` is off for anyone whose system asks for reduced motion, and pauses in a hidden tab. A figure filmed moving a lot
by itself doesn't need it; a drawn one usually looks better with `"portrait"`.

## Reactions

On a video call a person listens while you talk, nods when you are done, looks away to think, and smiles once they have
answered. `character.events` gives the character those: one-off clips, beside its `poses`:

```json
"character": {
  "poses": {
    "idle": { "still": "idle.png", "moments": ["blink.webm", "smile.webm"] },
    "listen": { "still": "listen.png", "moments": ["attentive-nod.webm"], "every": [2, 6] },
    "work": "work.webm"
  },
  "events": { "send": "nod.webm", "work": "think.webm", "replyEnd": "smile-end.webm" }
}
```

| Event | When it plays | Then |
| --- | --- | --- |
| `send` | You send a message or tap an answer on Home: a nod, "got it". | The pose that is due, usually work. |
| `work` | Vega starts on your message: a short look away in thought. After the nod, if that is still playing; for a message that waited its turn, when Vega gets to it. | `work` |
| `replyEnd` | The reply is in: a line finishes typing, or Vega's turn ends with a new message and nothing of yours is left waiting. A small smile. | `idle` |

Each is optional, a webm or mp4, played muted, once. **Each must begin and end on the idle still's exact frame**, like a
moment: it is drawn over that still and taken away when it ends. So `idle` must be a still picture (png, webp or jpg) or a
still with moments. Keep them short, a second or two.

With `events` in the theme (an empty `{}` will do), the character also **listens while you type**: the `listen` pose shows
while the message box has the focus and words in it and a key was pressed in the last 4 seconds. It goes back to the pose
that is due after that, when the box empties, or on a send. The mic listening shows it too, and between turns the character
rests on `idle`.

A clip cuts a moment that is playing. A pose that falls due cuts a clip, except that `send` plays out before work starts; a
reply typing never waits. The same clip never plays twice at once. Nothing plays in a hidden tab, and for anyone whose
system asks for reduced motion there are no clips and typing changes nothing. A transparent webm wants its `.mov` beside it
(below); on Safari and iPhone an event with none is skipped. A theme without `events` does none of this.

## Transparent video on Safari and iPhone

A video pose or moment with a transparent background is a VP9 WebM with an alpha channel (`yuva420p`). Chrome, Edge and
Firefox keep its alpha; WebKit (Safari on a Mac, and every browser on an iPhone or iPad, Chrome and Firefox there included)
plays the WebM but drops the alpha, so the figure stands in a dark box. WebKit's own transparent video is HEVC with alpha in
a `.mov`. **Ship `x.mov` beside every transparent `x.webm`** (same name, same folder; theme.json still names the `.webm`):
WebKit browsers play the `.mov`, every other browser the `.webm`. Make it on a Mac (it needs VideoToolbox):

```sh
ffmpeg -c:v libvpx-vp9 -i x.webm -an -c:v hevc_videotoolbox -allow_sw 1 -alpha_quality 0.75 -pix_fmt bgra -tag:v hvc1 x.mov
```

(`-c:v libvpx-vp9` before `-i` decodes the WebM's alpha, which ffmpeg's own VP9 decoder drops.) On WebKit with no `.mov`,
a video pose shows the idle pose instead if that is a picture (the still of an idle still-with-moments), or nothing; a
moment with no `.mov` is left out there, so a still with none is just its still. An `.mp4` has no alpha in any browser and
plays as it is everywhere.

## Every field

```json
{
  "name": "Dunes",
  "description": "Dusk over the dunes, and a lantern keeper",
  "background": { "file": "dunes.png", "veil": "#140c08", "menuVeil": 0.3 },
  "scene": { "file": "oasis.webp", "pad": [50, 48], "plots": [[30, 52], [68, 50], [45, 61]] },
  "accent": "#7fe0c4",
  "thumbnail": "thumb.png",
  "character": {
    "alt": "Vega as a hooded lantern keeper, holding a glowing lantern",
    "poses": { "idle": "idle.webp", "talk": "talk.webm", "work": "work.png", "listen": "idle.webp" },
    "motion": "portrait",
    "placement": {
      "desktop": { "height": "112svh", "x": "50%", "y": "7svh" },
      "aside": { "height": "92svh", "y": "11svh" },
      "phone": { "height": "80svh", "x": "50%", "y": "2.5rem" },
      "voice": { "height": "118svh", "y": "3svh" },
      "avatar": { "height": "18rem", "y": "-2.2rem" }
    }
  }
}
```

| Field | Needed | What it is |
| --- | --- | --- |
| `name` | yes | The name on the Settings pick, up to 40 characters. |
| `description` | no | One line under the name, up to 120 characters. |
| `background` | yes | The room's art: a file name, or `{ "file", "veil", "menuVeil" }`. svg, png, jpg, webp, avif or gif. Drawn to cover the window, anchored at the bottom centre; the built-ins are drawn on a 1600×1000 frame. Keep the bottom third (where the dialog box sits) and the area behind the character's head dark enough for the plates in front. |
| `background.veil` | no | The vignette's tint over the art, a hex. Default `#14110e` (a warm charcoal); both built-ins use `#070812`. |
| `background.menuVeil` | no | An even layer of the veil, 0 to 1, that the menu screens (Bulletin, Quests…) add over a busy art, since their headings sit straight on it. Default 0; both built-ins use 0.38. |
| `scene` | no | Home's art on a wide screen, where Vega is a small avatar beside the dialog box and the room above the chat is the theme's world: a file name, or `{ "file", "pad" }`. Drawn to cover the room, a third of the way down (keep what matters in the upper middle: the box covers the bottom third, which is faded toward it). Without one, Home shows `background` (and no colony). Phones always show `background`. Star Quest's is its colony (`planet.webp`). |
| `scene.focus` | no | Which part of the art the room keeps when its shape crops it: `[x, y]`, each a percent (0 to 100), as in CSS `background-position`; default `[50, 34]`. A low x keeps the art's left edge and crops the right; plots near a cropped edge can fall out of view. With `zoom`, y matters only on a window wider than the art: set it to the pad's own y to keep the pad at the same height there. Colony points move with it. |
| `scene.zoom` | no | How much larger than the room the art is drawn: a number from 1 to 1.5; default 1 (the art just covers the room). The art's top stays on the room's top and the room keeps its upper part, bigger; the bottom it loses is under the box anyway. Colony points move with it. Star Quest's is 1.1, so its landing pad shows low in the room, just above the box with a long reply open, and its plots fill the room above the pad. |
| `scene.pad` | no | Where in the scene the landing pad is: `[x, y]`, each a percent (0 to 100) of the art's width and height. Nothing lands on it and nothing is drawn there at rest; a message you send that names no project yet pours onto it (see `plots`), and it glows a moment. Without one (or without plots), such a send shows no pour. With one, the scene is a raster (png, jpg, webp…), not an SVG: the point is found from the art's own size. |
| `scene.plots` | no | Where your colony is built on Home: up to 8 `[x, y]` points of open ground in the scene, as `pad`'s. Each project Star Quest knows (each repo you added and each repo a quest works in; Vega's own desk is no project and takes none) takes one from the start, the project that has spent the most tokens first, and keeps it; on it stands a district at one of five stages by the tokens spent since the colony began (the first time Star Quest counted, so a project with years of history starts like a new one): an empty lot (none yet), a scaffold (30k, about one real session), a building going up (2M), nearly done (10M) and complete (40M, about a month of most days' work). Its name shows on hover; a small total sits in the room's top right corner. Each message you send (or choice you tap) pours tokens from the chat into the district of the project Vega works on for it (onto the landing pad, which glows a moment, while it names no project), a short burst of light and tokens arcing up from the chat, lasting from about half a second for a word to two seconds for a long message (a brief top-up when its work moves to a further district), and that district plainly works while the turn runs (a work-light halo, welding sparks, steam, flickering lights, and the theme's painted crew if it has one); when the tokens land it pulses, the count it spent floats up ("−42k"), and a district that reaches a new stage then rises to it. A worker at work has a thin trickle fall into its repo's district, from a builder drone passing slowly back and forth over it if the theme has one (`sprites.drone`). Drawn at a size that follows the art's scale, smaller toward the horizon, so put the points on the ground, not in the sky. With plots, the scene is a raster, as with `pad`. Without them, no colony. Nothing moves for anyone whose system asks for reduced motion. |
| `scene.sites` | no | The buildings your plots are, in order, one per plot (fewer is fine, and `null` leaves a plot out: a plot without one gets the colony's own drawn sprites). Each is `{ "sheet", "w", "stages" }`: `sheet` an image with alpha (WebP or PNG) holding the building's five stages side by side (the first an empty lot: bare graded ground, stakes and lamps, no building), each frame 4:5 with the plot's point at 50% across and 90% down; `w` a frame's width in percent of the scene's width, above 0 and up to 40 (so it is drawn at the art's own scale); `stages` five of `{ "hot": [x, y], "top": y, "lights": [[x, y], …], "beacon": [x, y] or null }`, in percent of the frame: where its work is (the pour lands, sparks fly and steam rises there; its welder works on the ground below it), its top (the hover name sits over it), up to 8 lit windows that blink now and then, and a beacon. An optional `"span": [left, right]`, in percent of the frame's width, is how far across its hover target reaches (18 to 82 without it): a whole complex on one sheet, a city or a base, is hovered anywhere on it. A stage may also draw from another sheet at another size, so a big site starts as small as any other and grows: `"sheet"` (another image of five frames), `"frame"` (which of them, 0 to 4; its own position without it), `"w"` (its frame's width, as the site's `w`), `"at"` (an `[x, y]` point of the scene where its frame's ground point sits, instead of the plot: where the site's building will rise), `"span"` (its own hover width) and `"foot"` (how far down its frame, in percent, the hover target reaches: 96 without it, less for a small building in a big frame). Its box, hover target, crew, sparks and the pour all follow the stage's own size. Its crew, sparks, steam and lit windows are drawn the art's size however wide the frame is. Each site's first stage is a staked, graded empty lot. Star Quest's three painted sites, the city, the central base behind its landing pad and the construction yard, are its first three plots, one project each, busiest first. Each starts as the same small lot as the open ground's (`sites/lot.webp`, its lot and scaffold), standing where the site's building will rise, so a fresh colony's lots are all one size, give or take depth. Its low and tower stages are its own sheet's frames, a small building, then a bigger one, and only the crowned one, the site as painted, fills the whole site. The planet art shows each site's ground bare until a project takes it (the landing pad and its crates stay, with open ground between the pad and the base, so the pad is no project's). Its other plots are open ground behind the landing pad, well apart from them and each other, with buildings painted in the same style. Every plot starts higher on the screen than the pad (the yard's lot sits up on its site's bare ground, clear of where your message shows), since the box and your message cover what is in front of it. The sixth, at the far right, shows on windows wider than about 1600px. |
| `scene.paths` | no | The roads in the scene where the colony's rovers drive slow loops: up to 4 lines, each 2 to 12 `[x, y]` points as `pad`'s. A line whose last point is its first is driven round; any other there and back. Without them, no rovers. |
| `scene.sprites` | no | Raster sheets (png, webp… with transparency) painted in the scene's own style, light and camera, for what moves on it: `{ "rover": "rover.webp", "worker": "worker.webp", "drone": "drone.webp" }`. `rover`: one vehicle seen five ways in a row of equal cells, driving toward the viewer, down-right, right, up-right and away (the left-hand headings are these mirrored); each rover shows the view for the way it is driving on screen. `worker`: one worker in eight poses in a row of equal cells, feet on one line: three steps walking right, two carrying a crate walking right, two crouched welding facing right (the torch lit, then dim), and standing facing the viewer. While tokens pour or trickle into a district, a welder works at it, a carrier fetches crates and a walker paces in front; a quiet site still being built keeps one standing. `drone`: one flying builder seen from in front, twice as wide as tall (256×129), cut close, its nozzle at the bottom middle: one flies in over each district a worker is at work on, passes slowly back and forth over its building, dropping the tokens onto it (onto its roofline, which Star Quest reads off a painted site's sheet as what differs from its first frame, the empty lot, so paint all five frames on the same ground), and flies off when the work stops. Without `rover`, the rovers are a plain drawing; without `worker`, no crew; without `drone`, a worker's trickle falls from the sky. Star Quest's are `rover.webp`, `worker.webp` and `drone.webp`. |
| `accent` | no | The theme's own accent: a hex (`"#7fe0c4"`) or a preset's name (`citron`, `blue`, `grey`, `orange`, `violet`, `rose`). Shown when Settings → Accent is on *Theme's own* (the default). Default Space grey. |
| `thumbnail` | no | The picture on the Settings pick. Without one, the pick shows the background with the idle pose standing in it. |
| `character.alt` | no | What the character looks like, for screen readers. Default `Vega`. |
| `character.poses` | yes | One file per pose: `idle` (needed), `talk` (while a line types or Voice speaks), `work` (while Vega works), `listen` (Voice, listening). A pose left out is the idle one. Each is a still image (svg, png, webp…), an animated one (apng, animated webp or gif), a looping video (webm, mp4: played muted, on a loop) or a still with moments, `{ "still", "moments", "every" }` (above). A transparent webm wants its `.mov` beside it for Safari and iPhone (above). An SVG may carry its poses as fragments of one file, `"billion.svg#talk"`, as the built-ins do. |
| `character.events` | no | One-off clips the character reacts with, `{ "send", "work", "replyEnd" }`, each a webm or mp4 that begins and ends on the idle still; with it the character also listens while you type (above, "Reactions"). |
| `character.motion` | no | `"portrait"`: a still raster pose (png, jpg, webp…, or a still with moments; not an SVG or a video) breathes: a slow rise from its feet at idle and listening, a small bob while a line types, a soft pulse of light while Vega works. `"alive"`: for a realistic character, a very small movement that never ends under every pose, videos too, so it is never frozen (above, "Never frozen"). Either is still for anyone whose system asks for reduced motion. `"none"`, the default, adds nothing. |
| `character.placement` | no | Where the character stands, per layout, as CSS lengths (`svh`, `vh`, `vw`, `rem`, `px`, `%`). Leave a value out to keep the built-in one, shown above. `avatar`: Home on a wide screen, where the character stands in a frame on the dialog box's top edge, beside its name tag: `height` is how tall the whole character is drawn there and `y` its top against the frame's (negative to leave headroom out; without it an SVG is drawn 18rem tall from −2.2rem, a picture 16rem from 0.35rem), or `bottom` instead of `y`, where the character's bottom stands above the frame's (`"0px"`: on the box's top edge, so a character cut off at the waist or knees stands behind the box; negative sinks it further). `frameWidth` and `frameHeight` are the frame's own size, 9.5rem by 8rem (head and shoulders) when left out; a theme that draws its character big sets them, e.g. `"40vw"` by `"100svh"`. The frame's height never reaches past the room between the menu and the box, so a frame taller than that fills it and shrinks from the top as the box grows (its top fades out, so the head never ends in a hard edge); when even that room is under 8rem, the character steps out until the box shrinks. With a big frame, `height` as a `%` is of the frame's height, so `{ "frameWidth": "40vw", "frameHeight": "100svh", "height": "104%", "bottom": "-4%" }` draws the character as tall as the room above the box, its cut-off edge just behind the box (the frame clips at the box's edge, so a sunk figure never shows a gap when `motion` bobs it). The name tag stands just right of the frame, but never further than the box's middle. `phone`: a narrow screen (a phone's Voice is 1.2× its height); `desktop`, `aside` and `voice`: the big figure of the mocks (`docs/mocks`) on a wide screen, alone, beside paper, and in Voice. `height` is the image's height, `y` its top, `x` its centre. |

All files are named relative to the theme's folder (subfolders are fine; `..` and paths outside the folder are not), and
only the files `theme.json` names are served.

## The character's accent

Settings → Accent is the one glowing colour of the interface. A character drawn as SVG can follow it: any
`<use href="#coat" fill="#c4ccd6"/>` or `<use href="#hair" fill="#c4ccd6"/>` in the file (the rim light, in Space grey) is
redrawn in the accent when the page asks for it. Space's steward keeps his silver sash; Star Quest's hologram is all light, so
all of it follows. A raster or video character keeps its own colours.

## The accent

Settings → Accent offers *Theme's own*, six presets and *Your colour*, any colour. From one colour, `public/accent.js`
derives the hover and pressed shades and the ink drawn on it. A colour too dark to read as text on the dark plates
(6:1 on the Raised Plate) is lightened, in lightness only, until it reads; Settings says so and shows both colours.
`config.json` keeps a preset by its name (`"accent": "blue"`), your colour as a hex (`"accent": "#1e3a8a"`), and nothing
for the theme's own.
