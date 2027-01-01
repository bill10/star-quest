# Changelog

Every release of Star Quest, newest first. Each section is written by
`scripts/release.js` from the `changelog.d/` fragments merged since the last
release; see [CONTRIBUTING.md](CONTRIBUTING.md#releases). Don't edit it by hand.

## [0.22.3] - 2027-01-01

### Fixed

- **A long step stays inside Home's steps paper.** A step with a long unbroken string, such as a browser step's URL, used to run out past the paper's right edge. It now wraps inside the paper with the time still on the right, and the same goes for the step on the Party page and on a Quests card.

## [0.22.2] - 2026-12-20

### Fixed

- **Money coming in is called a deposit, not "An unusual charge".** An unusual deposit on the Bulletin now says so, and a big one asks whether you were expecting it (*I expected it / Not expected / Not sure yet*) instead of telling you to call about your card. The purse's category picker no longer calls money in a charge either.

## [0.22.1] - 2026-12-20

### Fixed

- **A line break inside a table's cell shows as one.** When Vega wrote `<br>` in a table, the tag showed as text; it now breaks the line. Any other HTML still shows as plain text.

## [0.22.0] - 2026-12-19

### Changed

- **The Purse's net worth change now covers 1 day, not the time since the 1st of the month.** It compares the latest day of balances with the day counted before it, and names that day (*since 17 Dec*), so it stays true when a day was missed. An account first counted on the latest day is still not shown as growth, and a bank login swapped for a new one that day still moves nothing. Ask Vega how your net worth changed and the answer uses the same 1-day figure.

## [0.21.0] - 2026-12-18

### Added

- **A realistic character is never frozen.** `"motion": "alive"` in a theme's `character` gives Home's figure a very small movement that never ends (a breath, a lean from the feet, a slight drift) under every pose, videos too, so nothing jumps when the pose changes. And a still's moments can play back to back: `every` now goes down to 0, and `[0, 0]` leaves no gap between clips. Both stop with reduced motion. Other themes, the built-in ones included, are unchanged. docs/themes.md, "Never frozen", has the format.

## [0.20.0] - 2026-12-18

### Added

- **A theme's character can react like a person on a video call.** A theme with `character.events` in its `theme.json` listens while you type on Home, and plays a one-off clip when you send (`send`, a nod), when Vega starts on it (`work`, a look away) and when the reply is in (`replyEnd`, a smile). Each is optional, and none plays with reduced motion. Themes without `events`, the built-in ones included, are unchanged. docs/themes.md, "Reactions", has the format.

## [0.19.1] - 2026-12-17

### Fixed

- **Transparent video poses on Safari and iPhone.** WebKit plays a VP9 WebM but drops its alpha, so a theme's video pose showed as a dark box round the figure. A theme can now ship `x.mov` (HEVC with alpha) beside `x.webm`: Safari and every iPhone browser play the `.mov`, the others keep the `.webm`; with no `.mov`, WebKit shows the idle still instead of the box. docs/themes.md has the ffmpeg line.

## [0.19.0] - 2026-12-17

### Added

- **A theme's pose can be a still with moments.** In `theme.json`, a pose may be `{ "still": "idle.png", "moments": ["blink.webm", "tilt.webm"], "every": [4, 14] }` instead of a file: the still is held, and after a random wait (3 to 12 seconds by default) one short clip plays once over it, never the same twice in a row, then the still again. A pose change cuts a moment short at once, and with reduced motion it is the still only. A filmed character then rests and blinks like a person instead of looping. Each clip must begin and end on the still's frame; see docs/themes.md, "A still with moments".

## [0.18.1] - 2026-12-17

### Fixed

- **Home's colony: buildings stand on the planet, not on a pasted patch of ground.** Every site on the Star Quest planet (the city, base, yard, block, spire and lab, and the open lot) at every stage is now cut to the building itself, with its steps, lamps and fixtures, and a soft shadow at its foot. The darker, bluer blob of ground each one carried is gone, so the planet's own ground runs right up to the walls.

## [0.18.0] - 2026-12-17

### Added

- **A theme can draw its character big on desktop Home.** `character.placement.avatar` takes `frameWidth` and `frameHeight`, the size of the frame the character stands in on the dialog box's top edge (9.5rem by 8rem, head and shoulders, when left out), and `bottom`, to stand the figure by its foot instead of its top, so a character cut off at the waist or knees stands behind the box. The frame never runs under the menu: it fills the room between the menu and the box and shrinks from the top as the box grows. The VEGA tag stays beside the frame, but never past the box's middle. Star Quest and Space look as they did. See docs/themes.md.

## [0.17.2] - 2026-12-17

### Fixed

- **Star Quest's rovers no longer drive over the cargo crates by the landing pad.** The road now follows the painted dirt road in from the left lamp, passes in front of the crates and rocks, rounds the right of the pad and joins the painted road there. The second rover laps a small oval on open ground in front of the crates. Both stay where Home's chat panel and your last message leave the scene visible, and they keep clear of every site at every stage.

## [0.17.1] - 2026-12-17

### Fixed

- **Home's colony: no more slice of a neighbouring building beside two districts.** At the scaffold, low and tower stages, the block and spire sites on the Star Quest planet carried a cut-off sliver of the next building in the planet art (a slab ending in a hard vertical edge, and a bush and a wall). It is erased now, and each site's ground fades out at the right the way it already does at its empty-lot and finished stages.

## [0.17.0] - 2026-12-16

### Changed

- **Two themes: Star Quest and a new Space.** The look you had as Space, the colony planet on a desktop Home with Vega as a hologram, is now called **Star Quest**, and it is still the default. **Space** is now the ship's bridge window onto the stars on every page, desktop Home included, with no colony, and Vega as the steward in a space-grey coat with a silver sash. The Library theme is gone; its steward lives on in Space.
- **A theme sets desktop Home again.** A theme with no planet of its own shows its own background on a wide-screen Home, as on every other page.
- **Your look stays as it was.** A saved Space theme becomes Star Quest, and a saved Library theme becomes the new Space, once, on the first start after updating.

## [0.16.0] - 2026-12-15

### Changed

- **Desktop Home always shows the planet and its colony.** Whatever theme you pick, a wide-screen Home keeps Space's scene with every district where it stands; the theme changes Vega's avatar there. Phones, the other pages and the accent follow the theme as before. A theme that brings its own scene still uses it.

## [0.15.0] - 2026-12-15

### Added

- **Home: Read this, the message on screen read aloud once.** A new tool on Vega's box (Shift+R) reads the message showing now, once, even one that was there when the page opened, then stops. It says Stop while it speaks; press it again to stop. Read, the switch for new messages, stays as it was. Shown only when Read aloud is set up.

## [0.14.2] - 2026-12-15

### Fixed

- **Home shows an answer given on the Bulletin, and Vega's status, at once.** A choice, your own words, a reply to a note, an email draft's Send or Not now, or Done on a question, sent from the Bulletin, is now in your box on Home led by the question it answers, and Vega's box shows it is on it until its reply comes in. Before, Home kept your previous message and showed no status. Reloading Home while Vega works on your message now shows it the same way.

## [0.14.1] - 2026-12-14

### Changed

- **Home colony: the builder drone prints its building.** Over a site being worked on, the drone now passes slowly back and forth above the building instead of holding one spot. Each token drops straight down from where it was let go, lands on the roof below and leaves a small glow that cools, so the streams cover the building like a 3D printer's. On a wide complex the drone keeps to the part being worked on. With reduced motion it still hovers still.

## [0.14.0] - 2026-12-13

### Changed

- **Home colony: a builder drone drops a worker's tokens into its site.** While a worker is at work on a project, a small hovering craft, painted in the planet's style, flies in over that project's building and the falling token streams now come from its nozzle, like a 3D printer, instead of from empty sky. It flies off when the work stops. One drone per site being worked on; with reduced motion it hovers still.
- **The cranes are gone from the painted sites.** The city's and the construction yard's stages are repainted without them, since the drone is the builder now. A theme can bring its own craft with `scene.sprites.drone` (docs/themes.md).

## [0.13.2] - 2026-12-09

### Fixed

- **Colony: the landing pad sits low in the room, and every site starts above it.** On Space, Vega's reply and your message could cover the bottom half of Home, hiding sites low on the screen. The planet is now drawn a little larger, so the pad shows just above the box when a long reply is open and more of the planet behind it fills the room. The open lots that sat in front of the pad (plots 4 to 6) moved to bare ground behind it, and the construction yard's first lot moved up its own site, clear of your message. Projects keep their plot numbers; only where those plots are has changed. Themes can do the same with the new `scene.zoom` key (docs/themes.md).

## [0.13.1] - 2026-12-09

### Fixed

- **Colony: the central base stands back from the landing pad.** On Space, the project on the central base used to sit right against the pad, so the pad looked like part of it. Its lot, scaffold and buildings now rise further back on the planet, with open ground between them and the pad at every stage. The pad stays where it is, at the centre, and belongs to no project: it is where a message that names no project lands.

## [0.13.0] - 2026-12-09

### Changed

- **Colony: every site starts as the same small lot and grows with its tokens.** On Space, the city, the central base and the construction yard no longer fill their whole painted footprint from the start. Each begins as the same small staked lot as the open ground's, then a scaffold, then a small building, then a bigger one, and only a crowned project (40M tokens) fills the whole site. So at a glance, a bigger, taller district is one more work went into. The planet art shows their ground bare until a project takes it. Hover, crew, sparks and the pour follow each district's current size. Themes can do the same: a site's stage may name its own `sheet`, `frame`, `w`, `at`, `span` and `foot` (docs/themes.md).

## [0.12.1] - 2026-12-09

### Changed

- **Home's planet art is framed further left**, so the city site shows whole in a wide, short window and the last open lot crops instead. Themes can set `scene.focus` (`[x, y]` percent) to choose the crop.

## [0.12.0] - 2026-12-09

### Changed

- **Space's colony: the planet's three painted sites are three projects' sites.** The city, the central base round the landing pad and the construction yard are now plots 1 to 3, one project each, busiest first, each hovered anywhere on it and growing through five stages cut from and painted to match the art. Before, the top three projects shared the central base's three domes and the city and yard belonged to nobody. The other plots sit on open ground well apart. Saved plots move to the new ones in token order once, at the next start, and then stay.

## [0.11.1] - 2026-12-09

### Changed

- **Colony: a turn's tokens float up over a site as a cost.** The count now reads "−15k" in amber, since the tokens are spent, not gained.

## [0.11.0] - 2026-12-09

### Changed

- **Every project on the colony starts as an empty lot and grows.** Home's Space colony now counts each project's tokens from the day the colony began (saved once in `colony.json`), by each transcript line's own time, so long-running repos no longer show fully built from day one. Every repo Star Quest knows gets its plot right away as a staked, graded empty lot, a first real session puts up a scaffold, and a project worked on most days is complete in about a month. The corner total still shows all-time tokens.

## [0.10.4] - 2026-12-09

### Removed

- **Home colony: no more shuttle on the landing pad.** The craft that landed every minute or two for no reason is gone, with its engine burn and the pad lighting up under it. The rovers, crews, blinking lights and haze carry on. A theme's `scene.pad` is still accepted.

## [0.10.3] - 2026-12-09

### Fixed

- **Home colony: the scaffold band is gone.** The glowing bar that climbed a site while it was worked on, and rode up it as it reached a new stage, read as a ladder sliding over the painted buildings. A working site keeps its halo, crane, welding sparks, crew and steam, and a new stage still rises from the ground.

## [0.10.2] - 2026-12-08

### Fixed

- **Money: duplicate-charge, new-subscription, price-change and budget notes show a short merchant name.** A bank's ACH line shows as just the payee, without its ID fields or the account holder's name, and a budget's biggest merchants are added up by payee. Items already posted keep their old words.

## [0.10.1] - 2026-12-08

### Fixed

- **Money: unusual-charge notes are no longer cut mid-word, and show a short merchant name.** Vega's reason now appears whole on Home and the Bulletin (one over 500 characters is cut between words, with "…"). A bank's ACH line shows as just the payee, without its ID fields or the account holder's name. Items already posted keep their old words.

## [0.10.0] - 2026-12-08

### Changed

- **Home colony: the project sites are the buildings painted in the planet art.** Each plot on Space's planet is now one of the art's own buildings (the big dome hall, the small dome, the dome and hangar, the tank module, the solar module) or a new building painted in the same style (a habitat block, an observation spire, a lab inside the survey stakes). Each grows through its five stages as frames of a raster sheet made from that building with image edits: surveyed ground with markers, a foundation, a half-built shell in scaffolding, nearly done, then the building as painted. The planet art shows those spots as bare worked ground until a project takes them. The pour, glow, ring, "+N", hover name, trickle and the rise (now a crossfade between the frames) work as before. A theme can give its plots painted buildings with the new `scene.sites` (docs/themes.md); without them its plots keep the drawn sprites.

## [0.9.1] - 2026-12-08

### Changed

- **Home: the pour is a short burst.** The stream from Vega's box to a site now pours for a few seconds and dries up, instead of hanging across the screen for the whole turn. A fresh one goes to each further site the turn moves to, and on each new message. The site itself keeps working (halo, crane, sparks) until the turn ends.

## [0.9.0] - 2026-12-08

### Changed

- **Home's colony: painted rovers that face where they drive, and workers who move.** The rovers are now painted in the planet art's own style and light, and each one turns to face the way it is driving on every stretch of road. Sites being worked on (while a message's tokens pour in, or a worker's trickle lands) have a small painted crew: a welder at the work, a carrier fetching crates, a walker pacing in front. A quiet site still being built keeps one worker standing outside. The figures painted into the planet art, which never moved, are gone. A theme can give its own sheets with `scene.sprites` (docs/themes.md). Nothing moves on a phone, with reduced motion, or in a hidden tab.

## [0.8.0] - 2026-12-08

### Changed

- **Home: the pour is unmistakable.** A message now sends a bright stream of light and dozens of glowing tokens arcing from Vega's box into its project's site, with a splash where it lands. The site plainly works while it pours: a work-light halo, the crane swinging round with its load, welding sparks and a glowing scaffold band. When the turn ends, the tokens it spent float up over the site ("+42k") before any stage rise. A worker's trickle is brighter but still thinner than a send's pour. Desktop only; nothing moves under reduced motion.
- **Space's planet art no longer has a painted rocket over the landing pad.** The shuttle that lands every minute or two is now the only ship.

## [0.7.0] - 2026-12-08

### Changed

- **Home: a message pours tokens into its project's site, and the colony lives.** On the Space theme's Home (desktop), each message you send, or choice you tap, sends a stream of glowing tokens from the chat into the district of the project Vega works on for it (the repo or project its quest and Bulletin calls name, Vega's home until one does), and that site works while Vega's turn runs: its crane swings, its lights flicker, a glow builds. When the tokens land the site pulses, and rises if it reached a new stage; the turn's tokens now count toward that project. A worker at work trickles tokens into its repo's site. The colony is never a still picture: rovers drive the roads, beacons and windows blink, steam rises over busy sites, haze drifts, and a shuttle lands now and then. The rocket that launched on every send is gone. Nothing moves under reduced motion, in a hidden tab or on a phone.

## [0.6.0] - 2026-12-08

### Added

- **Your colony grows as work gets done.** On a desktop, the Space theme's planet on Home now has a district for each project you work on: Vega's own home, and one for each repo its quest workers work in. Each grows through five stages as tokens are spent there: a surveyed plot, a scaffold and crane, a low building, a tower and a crowned tower (from any, 100k, 1M, 5M and 20M tokens). Each message you send swings the crane where work is going on and throws a few sparks, and when a turn's tokens take a district to a new stage, it rises to it behind a scaffold. Hover over a district to see its name; the total sits small in the top right corner, with the exact count on hover. Star Quest counts the tokens from the usage numbers in Claude Code's own transcripts (never their text): input, output and cache writes, not cache reads. Phones are unchanged, nothing moves with reduced motion, and a theme brings its own plots with `scene.plots` in `theme.json` (Library has none).

## [0.5.0] - 2026-12-07

### Changed

- **Home on a desktop is a view of your colony, with Vega small.** Vega is now a head-and-shoulders avatar beside the name tag on the dialog box (still switching between talking, working and listening), and the room above the chat shows the Space theme's planet: a city, a dome base with a landing pad, an outpost and a surveyed plot. Each message you send lifts a small ship off the pad (not shown with reduced motion). Phones are unchanged. A theme can bring its own scene and pad (`scene` in `theme.json`) and tune the avatar (`character.placement.avatar`); Library and your own themes keep their art.

## [0.4.0] - 2026-12-05

### Changed

- **Home: Vega's box shows one message at a time again, with Next.** It replaces 0.3.0's scrolling list. A page load shows Vega's last message. The box stays until you press Next ("Next (2)" says how many wait; Enter on the empty input or a tap on the box works too). Something new never moves it. Your message stands over the reply that answers it. A send while you're caught up shows your message and Vega's status, then its reply. A send while messages wait leaves the box where it is: your message and the status go on What I'm doing, and Next reaches its reply in order. Answering a question counts as a send.
- **The Log is back on Home.** The Log tool opens every message, oldest first. Whatever the box hasn't shown is there.

## [0.3.0] - 2026-12-05

### Changed

- **Home's box is the conversation, exactly as the Log has it.** Every message, yours and Vega's, shows in order with the newest at the bottom, in a list you can scroll. Nothing is paged, grouped or held back any more, so a reply can no longer go missing from Home while it is in the Log. Questions keep their choices in the list and email drafts their Send and Not now; a "new messages" button takes you down when you have scrolled up to read. What Vega is doing shows on one line under the list. The separate Log paper is gone, since the box now shows the same thing.

### Fixed

- **A turn that asks a question and then replies keeps both, in order.** The reply used to be stored a moment before the question and was hidden behind it on Home.

## [0.2.1] - 2026-12-01

### Changed

- **Dictation waits about a second before transcribing.** A short thinking pause no longer splits a sentence, so whisper hears whole sentences and punctuates them better.

## [0.2.0] - 2026-12-01

### Added

- **A worker's permission asks on its quest card, with Allow and Deny.** Workers now run Claude Code's own PermissionRequest hook: when Claude Code asks permission (an `ask` rule in a repo's `.claude/settings.json`, some MCP tools), the card shows the tool and what it would touch, and Allow or Deny goes straight back to the worker. Nothing is ever allowed without your press; after 4 minutes the card falls back to Claude Code's own prompt and its keys, as before.
- **Claude Code's Notification hook as a "waiting on a question" signal, for Vega and workers.** A question the screen reading doesn't recognise still makes the card say Needs input (and Vega's status say it is stuck), with a line to answer it in the terminal. Screen reading stays for the dialogs no hook reports (folder trust, the Bypass Permissions warning, usage limits, login, auto-compact), and an ask both see shows once.

## [0.1.3] - 2026-11-29

### Fixed

- **An answer typed on the Bulletin shows on Home.** Your own words on a question, typed on the Bulletin or on Home, show as your message while Vega works on them and stay above Vega's reply, even when the question was asked hours ago. The line above them names the question ("Your answer to Q7 · Shared shopping lists…"), and a reply to a note names the note.

## [0.1.2] - 2026-11-29

### Fixed

- **An update no longer leaves terminals broken where node-pty has to be compiled.** On platforms with no prebuilt node-pty that loads (32-bit ARM, musl, an old glibc), npm 12 installs it uncompiled. Settings' Update and `star-quest update` now check it and compile it, and if that fails they say so and don't restart. This starts with the update after the one that brings this version.
- **The login service no longer crashes in a loop when node-pty can't load.** It logs one line, stays stopped, and `star-quest status` says why. Fix it, then `star-quest restart`. A service installed earlier waits instead of exiting; `star-quest start` rewrites it.

## [0.1.1] - 2026-11-29

### Fixed

- **The `npm warn install-scripts` message is explained, and `star-quest doctor` reports terminals that can't load.** The README's Quick start says why the warning is safe to ignore on arm64 and x64 (macOS and glibc Linux) and how to install without it. Where node-pty can't load, doctor now says so with the command to run, instead of stopping on a stack trace.

## [0.1.0] - 2026-11-28

### Added

- **First npm release: `npx star-quest`.** Star Quest installs and starts from
  npm, with no clone. Version 0.0.1 only held the name and pointed to GitHub.

