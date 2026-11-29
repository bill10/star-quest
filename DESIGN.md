---
name: star-quest
description: A standalone app with an RPG face. One steward in a warm charcoal hall, one citron window, a dialog plate for what is said and warm paper for what is written down.
colors:
  citron: "#dbe64f"
  on-citron: "#14110e"
  ground: "#14110e"
  surface: "#1d1915"
  surface-2: "#26201b"
  ink: "#f2ece4"
  ink-2: "#b8ada1"
  line: "rgb(242 236 228 / .12)"
  line-2: "rgb(242 236 228 / .24)"
  paper: "#e9dfcd"
  paper-ink: "#211b15"
  paper-ink-2: "#5b5043"
  paper-line: "rgb(33 27 21 / .22)"
typography:
  display:
    fontFamily: "Anybody, Arial Black, sans-serif"
    fontSize: "clamp(1.7rem, 3vw, 2.35rem)"
    fontWeight: 900
    lineHeight: 1.02
    fontVariation: "'wdth' 125"
  name:
    fontFamily: "Anybody, Arial Black, sans-serif"
    fontSize: "1.45rem"
    fontWeight: 900
    lineHeight: 1.02
    letterSpacing: ".01em"
    fontVariation: "'wdth' 125"
  title:
    fontFamily: "Anybody, Arial Black, sans-serif"
    fontSize: "1.2rem"
    fontWeight: 800
    lineHeight: 1.02
    fontVariation: "'wdth' 112"
  label:
    fontFamily: "Anybody, Arial Black, sans-serif"
    fontSize: ".95rem"
    fontWeight: 800
    lineHeight: 1.02
    letterSpacing: ".02em"
    fontVariation: "'wdth' 112"
  line:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "clamp(1.1rem, .9rem + .45vw, 1.3rem)"
    fontWeight: 400
    lineHeight: 1.45
  body:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  numeral:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, monospace"
    fontSize: ".9rem"
    fontWeight: 400
rounded:
  plate: "8px"
  control: "4px"
  slant: "3px"
  paper: "0"
spacing:
  gap: ".5rem"
  edge: "1rem"
  edge-phone: ".5rem"
  plate-inset: "1.5rem"
components:
  tab:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.slant}"
    padding: "0 1rem"
    height: "2.75rem"
  tab-active:
    backgroundColor: "{colors.citron}"
    textColor: "{colors.on-citron}"
  menu-row:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.slant}"
    padding: ".55rem 1.2rem"
    height: "4rem, on the phone menu"
  word:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.plate}"
    padding: ".8rem 1.1rem"
  tag:
    backgroundColor: "{colors.citron}"
    textColor: "{colors.on-citron}"
    typography: "{typography.name}"
    rounded: "{rounded.slant}"
    padding: ".3rem 1.1rem .35rem"
  plate:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.plate}"
  reply-row:
    backgroundColor: "{colors.surface-2}"
    padding: ".7rem .9rem"
  input:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: ".55rem .8rem"
    height: "2.75rem, growing to 6 lines (4 on a phone)"
  send:
    backgroundColor: "{colors.citron}"
    textColor: "{colors.on-citron}"
    typography: "{typography.label}"
    rounded: "{rounded.slant}"
    padding: "0 1.2rem"
    height: "2.75rem"
  choice:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: ".55rem .9rem .55rem 1.5rem"
    height: "4.25rem"
  paper-sheet:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.paper-ink}"
    rounded: "{rounded.paper}"
  option:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.paper-ink}"
    rounded: "{rounded.control}"
    padding: "0 .8rem"
    height: "2.5rem"
  option-recommended:
    backgroundColor: "{colors.paper-ink}"
    textColor: "{colors.paper}"
---

# Design System: Star Quest

## Overview

**Creative North Star: "The Steward's Hall"**

Vega is a steward standing in one room, and the whole product is a conversation with Vega. The room is a warm charcoal hall with one tall arched window of citron light. Vega stands in it, life-size to the screen, cut at the waist by a wide dialog plate.

The game is carried by structure (stage, name tag, stacked plates, dialog options), motion (the typed line, the cursor, the poses) and vocabulary. Words that decide things stay plainly readable: the stage is an experience, and every decision point operates like a tool.

Lineage is a character-select game UI: the charcoal neutrals, Anybody with Atkinson, the ruled plate, slanted tags, the lock-in beat. That UI is six classes in six hues. This world is one character, so it keeps one hue and adds paper.

**Rejected defaults.** From that lineage: neon gamer UI (purple or cyan glow on black, pixel fonts, glitch), glassmorphism, stock photos of people at laptops. New here: the chat app in a game skin, meaning chat bubbles, a conversation sidebar, a job board or any web table, a visible second character on the game screen.

**Key Characteristics:**
- One room, one character, one hue.
- Dark plates for speech, warm paper for the written record.
- Whose move it is is always clear and never written: only the side moving next pulses.
- Waiting is shown as Vega working, never as a spinner.
- Dark only, warm neutrals throughout.

### Vocabulary

Agent 007's words are renamed on screen, and the backend's words never appear in the UI. One word for the briefing (released by Vega's Daily routine, or at fixed times) and everything about it: Bulletin. "Letter" is only how a rich reply looks (paper), never a menu item or a screen title.

| Agent 007 | Star Quest | Where it lives |
| --- | --- | --- |
| Chat | Home | The game screen, first in the menu |
| Briefing, briefings, the Waiting list | Bulletin | A menu screen: every open question and note on paper by project, under the latest bulletin's brief (Morning, Afternoon or Evening Bulletin, by the time it went out), and past bulletins, newest first; its "next" line says when: "Next: when Vega's routine runs (next ~15:30)", or "Vega releases it with its routine"; on the stage, the paper of the Bulletin flow |
| Job board | Quests | A menu screen: the quest log |
| To do, In progress, Review; Finished jobs; schedules | To do, In progress, Review; Finished quests; Schedules | The quest log's columns keep the board's names and order. Finished jobs are archived behind one Finished quests link under the columns. Schedules is a strip above them |
| Skill families | Skills | A menu screen: the skill book, a school per family |
| Attached files; credentials, logins, connectors | Backpack: Items; Keys | A menu screen: inventory slots and a key ring |
| Finnamon's dashboard; net worth | Purse; gold | A plate at the top of the Backpack: the coin and your net worth closed, what makes it up and its trend open (key G). Gold is the word, never a colour |
| Bank logins (Plaid Items, SimpleFIN connections, banks by file) | Financial accounts | One key on the ring for every bank login; it opens the accounts modal. Plaid developer keys stay their own key |
| Manager and workers | Party | A menu screen: the roster |
| Projects, repos | Projects | The project tag on a quest card, which filters Quests (the Map screen is hidden for now) |
| Settings | Settings | A menu screen behind the gear: Star Quest's own settings, a plate per section (Version first) |
| Status line | Box status | In Vega's box, never a strip over the paper: On it… until a step is known, then the step ("Reading the login code…"); on Home its number is on What I'm doing's heading |
| Step log | Ledger (titled “What I’m doing”) | A paper sheet on the stage; the code still calls it the ledger |
| Chat history | Log | Paper, opened from the plate like any other evidence |

## Colors

Warm charcoal neutrals, warm paper, and a single accent (Space grey unless Settings says otherwise); Citron, the first of them, is Vega's own.

### Primary
- **Vega's Citron** (#dbe64f, `--c` in the stylesheet when the accent is Citron): Vega's one signature hue, and his sash's whatever the accent. The window, the portrait's rim light and sash, the name tag, the top rule of the plate, the active tab, Send, the ▶ cursor, the voice wave, focus rings, link underlines and the recommended option.
- **Citron Ink** (#14110e): text on citron. 13.8:1.

### Accents
The accent is any colour, picked in **Settings → Accent** and kept on the server (`config.json`'s `accent`, `server/theme.js`), so every device shows the same one: *Theme's own* (no key: the theme's `accent`, Space grey for both built-ins), one of six presets (stored by name, so an older build still reads it), or *Your colour* (stored as a hex). Missing or unreadable is the theme's own; the bare `:root` in `mock.css` (a page before `GET /theme.js` answers, and the static mocks) is Space grey, and `themes/library/billion.svg` is drawn with Space grey's rim for the same reason. An accent is four tokens, set as style on `<html>` by `public/theme-boot.js` (and on each Settings swatch, so a swatch is drawn in its own colour): `--c`, `--c-hi` (hover, Send), `--c-lo` (pressed), `--on-c` (the ink drawn on it). The translucent ones, `--c-glow` and `--c-haze` (a lit star's halo) and `--c-mist` (the star chart's nebula), and `--on-c-line` (a key cap's border on the accent) are mixed from those on `:root`, so they follow. Nothing in the stylesheet names a hex for the accent outside the `:root` default; the reply box's ▶ is two gradients, not an image, so it follows too.

The presets keep their exact tokens (`public/accent.js` `PRESETS`):

| Accent | `--c` | `--on-c` | Ink on accent | Accent on Plate | Accent on Raised Plate |
| --- | --- | --- | --- | --- | --- |
| Citron | #dbe64f | #14110e | 13.8:1 | 12.9:1 | 11.8:1 |
| Ion blue | #4fc3ff | #04131f | 9.5:1 | 8.8:1 | 8.1:1 |
| Space grey (default) | #c4ccd6 | #12151a | 11.3:1 | 10.8:1 | 9.9:1 |
| Solar orange | #ff9b42 | #1c0f04 | 9.0:1 | 8.3:1 | 7.7:1 |
| Nebula violet | #b993ff | #140b24 | 7.9:1 | 7.2:1 | 6.7:1 |
| Rose | #ff7096 | #22060f | 7.3:1 | 6.7:1 | 6.1:1 |

Every accent has to read as text on the darkest surfaces, which makes each one light, so each takes a near-black ink tinted to its own hue; a light ink on any of them would fail. Any other colour gets its tokens by rule (`public/accent.js` `derive`): it must clear 6:1 on the Raised Plate (the weakest preset, Rose, is 6.1:1) and its ink 7:1 on it, so a colour too dark is lightened in HSL lightness only until it does, and Settings says *Your colour #1e3a8a is too dark to read on the dark plates, so it is lightened to #839ce4.* The hover is a third of the way to white in lightness, the pressed shade 15% darker, the ink the hue at 7% lightness. `test/accent.test.js` holds the presets to the hex and the rule to the contrast for hundreds of colours.

**Vega follows the accent, in part.** The portrait is an `<img>`, out of reach of the page's CSS, so the server draws it: an SVG pose (`GET /themes/<id>/<file>`) has its rim-light fills (`<use href="#coat|#hair" fill="#c4ccd6"/>`, the glowing outline of coat and hair) swapped for the accent's `--c` (`?accent=`, else `config.json`'s). A raster or video character keeps its own colours. When the accent changes, every page points its Billions at the new URL. The sash, the ledger's ribbon, the glove's cuff and the quill stay citron: they are part of the character, as his coat is green. The room's art (the hall's window light, the ship's planet limb and lamps) is painted, and stays as painted.

### Neutral
- **Hall Ground** (#14110e): the page, input wells, unchosen options.
- **Plate** (#1d1915) and **Raised Plate** (#26201b): the dialog plate and the reply row; Raised Plate is also the player's plate.
- **Lamplit Ink** (#f2ece4) and **Dim Ink** (#b8ada1): text on plates. Dim Ink is 7.9:1 on the plate, 7.3:1 on the raised plate.
- **Hairlines** (12% and 24% Lamplit Ink): dividers and control borders.
- **Paper** (#e9dfcd), **Paper Ink** (#211b15), **Faded Ink** (#5b5043), **Paper Rule** (22% Paper Ink): everything written down. Paper Ink is 12.9:1 and Faded Ink 5.9:1 on paper.

### Named Rules

**The Said and Written Rule.** Dark plates are what is said. Warm paper is what Vega has written down. The live line and your reply are on a plate; the ledger, the bulletin, the tracker slip and the Log are on paper, including your own words once they are in the Log.

**The One Hue Rule.** The accent (Space grey unless Settings says otherwise) is the only accent in the interface. There is no status palette, no success green, no warning red: a merged step is a tick in ink. The portrait and the room's art keep their own painted colours: the hall's sky, and the ship's planet light, are citron mixed down.

**The Evidence Green Exception.** A CI badge on evidence paper is green, because it reproduces a real one. It uses Coat Green (#2c5a43), the hue of Vega's coat, with Paper text (7.4:1), and appears nowhere else.

**The Bare Paper Rule.** Citron never sits directly on paper, where it is 1:1. On paper it sits on a Paper Ink shape (12.5:1): the quest tags and the Recommended mark.

**The Purse's Accent Rule.** The Purse is the user's own, so it carries the accent top rule, as Vega's plate does. Inside it the accent marks only what is yours and moving: the coin, the Purse and Net worth labels, the month's change arrow (up is never green, down never red), the trend's line and today's dot, money in on an account's 30-day chart, a budget bar's spent part, and the underline of a link or a search match. Gold is a word, not a colour: the coin is drawn in the accent (silver in Space grey), and there is no gold hue, so the One Hue Rule holds. The accounts modal's tag is plain, because it is a list and not Vega speaking; Add an account, Import and Reconnect are Vega's plates and take the accent tag.

**The Debt Hatch Rule.** What is owed is said in words, never red and never a minus: *owed* after the sum (in the quieter style in lists), with no mark before it (Liabilities in the ledger, a card or a loan in the modal and its detail, a bank whose debts outweigh its cash). Hatching is for drawn marks and their legends. Money out on the 30-day chart hangs below the line, hatched. A budget past its limit fills with the hatch, the part over the limit a heavier hatch with an ink edge, and says *$84 over · 114%*. A small hatched swatch before *$84 over* is that bar's legend. Hide amounts keeps the word *owed*, so a debt still reads as one with its figure masked, and keeps the budget hatch, dimmed.

**The Label, Not a Sentence Rule.** On money surfaces a number carries a label, never a sentence beside it. A secondary fact (how it is derived, when it was counted, what a mark means) sits behind a borderless (i) mark (`public/infotip.js`: it shows on hover, focus and tap) or goes away. Each fact is said once per screen, and a modal's foot holds only a warning that prevents a mistake, or an action. The full list is in `docs/designs/money-v2.md`, "Rules for money UI copy".

## Typography

**Display Font:** Anybody, variable width and weight 700 to 900 (with Arial Black)
**Body Font:** Atkinson Hyperlegible Next 400/700 with italic 400 (with system-ui)
**Label/Mono Font:** Atkinson Hyperlegible Mono 400/700 (with ui-monospace)

### Hierarchy
- **Display** (900, clamp to 2.35rem, width 125, uppercase): notice titles.
- **Name** (900, 1.45rem, width 125, uppercase): the name tag. It locks in on arrival, width 150 to 100 to 125.
- **Title** (800, 1.2rem, width 112, uppercase): option names.
- **Label** (800, .88 to 1.05rem, width 112, uppercase): tabs, the You tag, Send, quest tags, sheet headings, speaker names.
- **Line** (400, 1.1 to 1.3rem, 1.45): Vega's spoken line. Sized for a paragraph of three to five sentences, not a slogan. It fills the plate's width; the plate's padding is the only margin.
- **Body** (400, 1rem, 1.5, tabular numerals, max 65ch on the index page; inside the plates it fills the plate): everything else that reads. Items on paper run 1.05rem/1.4.
- **Numeral** (mono 400/700, .9rem): timers, clock times, item numbers, key caps.

### Named Rules

**The Display Never Speaks Rule.** Display type never sets a sentence, or a small number. If it has a verb and a full stop, it is Atkinson. Display line height stays at 1.02 or above.

**The Italic Is Not Speech Rule.** Italic marks a line that is not Vega speaking: the short status in the box while Vega works (On it…, then the step), the words being heard, voice status. A spoken line is always roman.

**The Speech Only Rule.** Vega's dialog box holds what Vega says, out loud, in roman, and the one status. While Vega works the box shows a short status in small italic Dim Ink after the citron nib, set apart from speech. It shows On it… only while nothing more specific is known; as soon as there is a step it replaces On it… with that step and the step's clock ("Fixing the expired session check…"); the step's number is a label on What I'm doing's heading ("Step 4"), never in the box (11/25). The status is there only while a message of yours waits for its reply, from the moment you send it (11/26: "the point is to know that you are not idling and you are responding"). Work of its own (a turn you didn't start: a cycle, a review, a [Job board] or [Bulletin] line, a restart) never changes the box by itself, whether it shows a reply you are reading (on the same page, the same scroll, its voice not cut off) or is at rest: its steps are on What I'm doing instead, live as for a message of yours: what Star Quest started it for first ("Checking on the quests", "Reviewing Kestrel’s work on “Fix the login”"), then each line and tool call, the current one with its clock. A message you send while it runs waits on the Queue, and the box shows what Vega is doing now, its clock and "· then yours" ("Reviewing the terminal link on quest cards…", 0:12 · then yours); when Vega takes your message up the status is the work on it. A usage limit or a logout is a status too, never speech: a row of its own under What I'm doing's heading, worded for what waits ("Paused until 3:00 pm", "Usage limit: scheduled work and new workers wait."), never in place of Vega's words, which still show when they come. **One status, in one place:** nothing says it again over the paper. There is no caption strip; while Vega works the evidence area holds only the papers (quest card, What I’m doing with its live row and timer, CI, the diff). What happened ("Merged", a card moved, a log that didn't load) Vega says in the box, or it goes on the paper it belongs to.

**The Own Voice Rule.** Every status line is Vega's own voice: first person, present tense, no name and no third person. "Reading the diff on PR #5.", "Watching the deploy reach production.", "The deploy log didn't load, so I'm working from the CI log.", "Checking on the quests…" Never "Vega is…". This holds for the box's status, the input's placeholder ("I'll answer this once I finish") and the Voice states. What Vega is thinking is written down, as its note on the paper (under the diff, on the draft), never said.

## Layout

Every screen of Home is one room filling the viewport (`100svh`, minimum 34rem), set on the hall with the portrait in it. The dialog plate is pinned to the bottom, 1rem from the edges, max 66rem, centred; on Voice it narrows to 46rem. The game menu sits top left on every screen (see Game Menu); the mocks' own chrome (Replay, All screens, the evidence lines) sits at the right of the bar. A menu screen keeps the room's art (the theme's, see The Room's Art), fixed behind it, and scrolls as a page (see Menu Screens).

Paper arrives around Vega. The tracker slip sits top right on Home (19rem). On Working the portrait moves left and the ledger takes the right. The Bulletin flow is the evidence stage, the same as the Bulletin state: Vega steps aside but stays large, the plate stays the full-width bottom box, and the notice takes the paper's place (50rem), scrolling inside itself. The Log is paper, not a view: it opens wherever the evidence goes (see Log).

At 760px and below, edges tighten to .5rem, the slip is removed, the ledger stacks above the plate with only its last finished step and the current one, tool labels collapse to icons, and Bulletin is the evidence stage on a phone: the notice above, Vega small at the right standing on the box. Touch targets are 2.75rem.

**Evidence** keeps this room. When Vega's line has evidence, the portrait stays the same size and shifts left (`--px: 26%`), and the paper takes the right of the room, down to the dialog plate (50rem, or 58vw). The next line without evidence takes it away and Vega steps back to centre. At 760px and below Vega shrinks to 20rem and steps right, looking out between the paper and the plate, beside the name tag; the paper takes the full width above and scrolls inside itself on short phones.

## Elevation & Depth

Depth is the stage: hall, then portrait, then plates and paper in front. One shadow lifts both plates and paper (`0 2px 4px rgb(8 5 2 / .5), 0 22px 44px -18px rgb(8 5 2 / .9)`). No glows, no blur, no hard offset shadows.

## Shapes

- **Plate:** square top under a 4px citron rule, 8px bottom corners.
- **Slant:** tags, active tab and Send are parallelograms, skewed -12deg on a pseudo-element so the text stays upright, 3px corners.
- **Paper:** square corners. The slip and ledger tilt about half a degree; the bulletin notice hangs straight.
- **Controls:** 4px corners, 1px border.
- **Cursors:** ▶ and ▼ are shapes drawn with `clip-path`, never typed glyphs. Icons are drawn line icons painted in `currentColor`.

## Components

### Game Menu

Navigation is a game's menu, the same on every screen: the name in the Label style (no icons: only the gear has one), a badge where something waits, and the key cap that opens it. Home is the game; Bulletin, Quests, Skills, Backpack and Party are its menu screens, and the gear at the end opens Settings.

| Destination | Key | Badge |
| --- | --- | --- |
| Home | Esc or H | none |
| Bulletin | B | open questions and notes |
| Quests | Q | quests in progress |
| Skills | K | none |
| Backpack | I | keys that need renewing |
| Party | P | none |
| Settings (the gear) | S | none |

- **Desktop.** One row of slanted tabs at the top left, the tab shape unchanged. The current destination is the citron tab with `aria-current="page"`, and only it. Below 1240px the key caps go; between 761 and 1060px only the current tab keeps its name (the others keep their icon, and the name stays for screen readers).
- **Phone.** One Menu tab at the top left, with a citron diamond when anything in the menu has a badge. It opens the whole menu over the screen as a native popover: Menu and Close at the top, then a 4rem row per destination with its name, one line on what is there and its badge. Esc, Close or a tap outside puts it away. No bottom bar: the bottom of the screen is the dialog plate's.
- **Keys.** The letters go to their destination from anywhere, never while the focus is in the input or a draft. Esc (or H) goes back to Home, but Esc first closes the open menu or the Log. On Home itself Esc does only that. In a text box (Home's message box, the Bulletin's words, Skills' search) Esc leaves the box first: the draft stays as it was, the menu's key caps light with a citron rim, the box says *Enter or / to type here*, and then the letters drive the menu. Enter or / (with the focus on no other control) puts you back in the box, the caret at the end of what you wrote; so does a click. Whatever already takes Esc in the box goes first (a search's words, a terminal, an open popover). Nothing puts the focus back in a box you left: closing the terminal leaves it where it is. Home's box says so in its placeholder, *Say something to Vega · Esc for the menu*, where there is a keyboard. No Ctrl, Alt or Cmd chords: on a Mac those edit text or type characters. In the Bulletin flow the menu marks Bulletin, and its badge counts what is still open on today's bulletin.
- **The gear.** Settings is the last tab, set apart from the destinations by a hairline: on desktop the gear icon alone (its name stays for screen readers) with its S key cap, citron when Settings is open; in the phone menu a row like the others under a rule (Settings, Version and updates). It is Star Quest's own, not part of the world, so it never takes a badge.
- **Accessibility.** Every destination is a real link with `aria-keyshortcuts`; the key caps are `aria-hidden` (the attribute carries them). The menu keeps one view-transition name, so it holds still while the screen under it changes.
- **Dropping one.** Party and Map are Vega's additions. Each is one page and one row in the menu, written into each page's menu (the mocks' checks list the destinations in `DESTS`). The live Map is hidden: its row is gone and its page redirects to Quests.

### Menu Screens

A menu screen is the in-world screen for one thing, never a web table: a heading in Display (no icon: icons stay off the screens, the menu's gear is the only one) and a line of what is there. No back link under it: the menu's Home tab, with its Esc key cap, is the way back, and Esc still goes Home. Vega appears small where a line helps: a face cut from the one portrait, on a small plate with its name in citron and one spoken line (roman, first person), beside the heading. The screens obey the Said and Written Rule: what is written down is paper, what you carry and who is with you are plates.

- **Bulletin.** Everything open is paper under the latest bulletin's title (Morning, Afternoon or Evening Bulletin; Display title, double rule, items under project tags with Done, the recommended answer named). Under the title the paper has two parts, each a section heading over a rule with its open count in mono, never mixed, each shown only when it has something: **Questions**, then **Notes**. The questions are one list, every open question across projects in Vega's order: urgency (blocking, normal, low), then Vega's rank (it clears what is moot and re-ranks them with each Daily routine), then the newest; so an urgent old question never sinks under a trivial new one. Each slip names its project in a quiet mono label at the end of its Qn row, a blocking one says *Blocking* in a small ink-outlined tag, and one asked since the bulletin before this one (so what Vega's routine asked before releasing it counts) says *New* after its Qn: a label in Faded Ink, no fill, never a move; it stays in its ranked place. The notes sit under their project tags. The screen head's line is labels (*Open questions, most pressing first, then notes.*), with how the paper folds behind its (i) (`public/infotip.js`). Each question is its own slip on the paper: square corners, a full Paper Ink frame over a lighter sheet, no shadow, its `Q3` leading (the paper's item number stays off the slip). A question is listed once, until it is answered or cleared; a new bulletin never lists it again. Notes come last as ruled slips folded to their first line, with a quiet underlined *Show all* that opens one in place. A note Vega posts in a series (each email digest) replaces the open one before it, which leaves the paper and stays in the Log. Each item was said in chat too; the paper is where they are all at once. Vega's plate says the latest bulletin's brief (Vega's summary from its routine) whenever one is out, with items open or none; only a stopped Vega or a lost line comes before it, and the all-clear line is only for before the first bulletin. Vega's plate carries one quiet underlined button that puts a new bulletin out now (Release a new bulletin now; on fixed times, the next one by name, Start the afternoon bulletin now). It never names a part of the day without a schedule, and it is hidden when nothing is new since the last release, so it never reads as if the bulletin just sent has not gone out. Citron never sits on the paper. Past bulletins (and the nightly HN picks), newest first, are folded paper strips, each a native disclosure: title, date in mono, what came of it.
- **Quests.** The quest log mirrors the Agent 007 job board. Schedules is a paper strip across the top, its rows in a grid. Each row has a repeat icon and three lines: the title (at most two lines, with the whole title on hover), the schedule in mono on its own line, then the project, what came of the last run and the next one. The schedule never sits beside the title, so a long one cannot squeeze it, and rows sharing a grid row stay even. Every schedule reads the same short 24-hour way, days first: Daily 20:00, Mon 09:00, Weekdays 07:30, Monthly, 28th 09:00, Every 15 min (server/cron.js describeCron); a cron with no short words shows as written. Under it, three paper columns in board order, left to right: To do, In progress, Review. There is no Done column: finished quests are archived off the log, as the board archives them, behind one quiet Dim Ink link under the columns (Finished quests, with this week's count in mono). The board word is the heading, with its count in mono. Every card has its project tag and title. To do adds when it starts (*starts 17 Nov, 22:30* for one posted with run_at, else when it was posted) and goes by start, closest first: a quest ready now counts as now, so those lead in posted order, then the waiting ones by their time. In progress adds the worker's name and its step with the moving nib. The detail Vega posted is the worker's brief (greps, finish_job, PR rules), not words for the user, so on To do and In progress cards it is folded under a quiet *Details* (Dim Ink, a small nib that turns as it opens) and opens in place: the whole brief as written, in Dim Ink behind a hairline, and it stays open while the page redraws. A disclosure, not a detail view like the Backpack's: it is one paragraph with nothing to act on, so it opens where the eye already is and costs no overlay. Review adds the PR, its checks with a tick, and Vega's note in italic, first person: what it is checking. Between 761 and 1100px To do and In progress sit side by side and Review takes the full row under them, its cards two across; on a phone they stack in the same order, each with its count. A quest that spends money carries an ink-bordered Vega asks first mark.
- **Skills.** The skill book: one paper page per family, tilted a little either way, with a sigil (citron icon on a Paper Ink diamond), the family's name, its count in mono, what it lets workers do, and its skills as mono names with one line each. Live, a family with more than four folds the rest under a mono "and n more" (a native disclosure, a Paper Ink nib that turns); a repo's own skill says which repo, small. Over the book, the search: a field on Hall Ground with a citron top rule, like the reply input, that filters by name or what a skill does, and unfolds what it finds. Other, the skills no family takes, is the last page.
  **Star chart.** Live, Skills is a star chart (`public/skills.js`): every package a star, lit when installed, a dim outline when not, and under it its name alone (the key under the title already says lit and dim; the count and the state, *14 skills, 12 on*, are in the star's label and on its plate; only a passing *installing…* or *uninstalling…* shows under the name). Each region is a constellation: its packages packed close round the region's centre, a row 84px under the last and a name's width across, each row after the first stepped half a pitch over so it reads as a figure, not a table (one or two stack, two on a short diagonal; three make a triangle). Its title sits centred over the stars in the Label style, in ink, with a short hairline under it, and a faint nebula behind the cluster. Between regions is open sky, at least 28px: a region that would touch a neighbour is pushed apart, the same way every time, and a chart too short for them all grows taller rather than letting names meet. A region's stars are in name order, so installing one never moves another, and Tab walks the stars region by region. The regions are *Software development*, *Design*, *Finance*, *Marketing*, *General* (writing, documents, and any package no other region claims) and *Video*; `skill-families.json` names them, and a copy still under an old default name (*Home and money*, *Writing and docs*) shows the new one. A lit star opens into its skills as a constellation of branches. On a phone the regions are bands down a column, the title at the left, the stars two to a row, more sky between bands than between rows.
  **Uninstall Finnamon.** Finnamon (in Finance on the star chart) is Star Quest's own package. Its Uninstall plate lists what goes, then asks *And the money data on this computer?* with two picks as bordered rows: *Keep the money data* (picked: it stays, locked, and installing again brings it all back) or *Delete the money data* (the store, its snapshots and backups, and the bank keys; it can't be undone). With delete picked and banks linked through Plaid, a line in ink says deleting doesn't tell Plaid, which keeps billing until each is removed there, and an unticked *Also disconnect my banks at Plaid* follows. The accent button says what it will do: *Uninstall Finnamon*, *Uninstall and delete the data*, or *Disconnect, uninstall and delete*; *Keep Finnamon* beside it.
- **Backpack.** Items are inventory slots on a plate: Hall Ground squares, each a preview of its file over the name (two lines at most) and its size and date, small in mono. An image is its own thumbnail (cropped to fill a 4:3 well, loaded lazily); a text file (notes, a table, data, code) shows its first lines in mono, fading out at the bottom and right; anything else (a PDF, an archive) is its type tile: the drawn icon and the extension in Label. The slot says nothing of who handed it over (no tooltip either): that is the detail view's. The name is a link to the file (a modified click opens it in a new tab) and the whole slot is its hit target; × at its top right (on hover and focus; always on a phone) deletes it after a confirm. Empty slots are dashed (two on a phone).
  Select, by the Items heading, picks several to delete: each slot gets a box at its top left (also shown on hover, where a click starts Select), a click anywhere on a slot picks it, a shift-click picks the run from the last one, Space or Enter toggles the focused box, and a picked slot takes a citron rule. A bar sticks to the bottom of the screen: "3 files selected", Select all (or none), Delete in citron, Cancel. Delete or Backspace deletes, Esc leaves Select (not the page). Both × and Delete ask once, in a plate with a citron rule: "Delete 3 files?" (or the file's name), "This can't be undone", Cancel first and focused, the citron Delete beside it. A confirm, not an undo toast: the files go from disk at once, so an undo would need a delayed delete the page could close on. On a phone the slots are two across and Select is the button.
  A click on a slot (outside Select; in Select a click picks) opens its detail view: a plate like Party's terminal, centred over the dimmed bag, the file's name on the slanted tag over its rule. Left, the file large on Hall Ground: an image fitted whole at full resolution, never cropped; a text file (notes, a table, data, code) in mono, wrapped and scrolling, the first 200 KB at most with a quiet italic line when there is more ("The first 200 KB of 1.4 MB. Open shows the whole file."); a PDF in the browser's own viewer (an iframe of the file's link, same origin); anything else its type tile, large. Right, the facts, mono terms over Ink values: Type, Size (with the bytes), Came (date and time), From (You, Vega, or "Kestrel, a worker"), You said or Why in italic quotes (the words the user's message carried, or the line Vega or a worker gave with give_user_file), Quest (a link to its card on the Quests page, `quests.html#q-<id>`, which scrolls to it and marks it with an ink bar), and On disk: the path in mono with Copy, and "Give Vega this path to have it read or use the file." Top right: ← and → key caps (the previous and next file, also the arrow keys), "2 of 7" in mono on the left, Open (a new tab), Delete (the same confirm; once confirmed the view closes and the focus goes to the next slot) and Esc Close. Esc, Close or a click outside closes it, and the focus goes back to the slot. On a phone it is the whole screen: name, then the actions, then the file over the facts, scrolling as one. Every name, line and file's text goes in as text, never as markup. Keys hang on a ring: icon, name, what it opens, its state (a tick and Works, or a hollow diamond and Expired, Missing or Can't reach it, with Renew with Vega on Expired and Missing) and, where it applies, a citron lock with Vega asks before using. A secret value never appears, and the ring says so.
  **Purse.** With Finnamon installed (Skills, Finance), a Purse plate spans the top of the bag, over Items and Keys, with the accent top rule (`public/purse.js`, `money.css`). Closed, the default, it is one slim bar: the coin, the Label *Net worth* with *counted 07:40 today* in mono, the figure in whole dollars in Display, the change since the 1st in small mono, and on the right the eye (Hide amounts) and the fold (*Open the purse*, a chevron, the key cap **G**). Open, its Label reads *Purse* and the band below is net worth large with *↑ $6,412 (0.6%) since 1 Nov*; the ledger of Cash, Investments, Property (an (i) mark after the label: *Your estimate, set by hand*) and Liabilities, each a button with its total in mono and its share of total assets (Liabilities hatched, *owed*); when it was counted, the next count, how many balances are old, and *Accounts*; and the trend, weekly net worth as one accent line with a faint fill, three dashed gridlines labelled at the right, and *3M / 6M / 1Y* (6M first). A budgets band follows: Overall as a figure and a bar with an ink tick at an even pace, then each budget's bar, *All budgets* and *Manage* opening a plate. Open or closed, the range and Hide amounts are remembered per browser. Hide amounts swaps every sum on the page for the same `$••••` (or `••%`), the trend keeps its shape and loses its scale; it guards against a glance, not a thief. At 1000px the trend goes under the ledger; at 390px the bar wraps and the eye and fold are 2.75rem icon buttons. With no bank yet it reads *No banks yet · Add a bank*; without Finnamon there is no Purse and the bag is as it was.
  **Financial accounts.** One key on the ring stands for every bank login: *Financial accounts*, *15 banks, 38 accounts · synced 07:40*, *read only · SimpleFIN Bridge, Plaid and 1 bank by file*, and its state, a tick and Works or the hollow diamond and *2 need you* (bold ink, no colour); the menu badge reads *2 banks need you*. Its name and *Open accounts* open the accounts modal, a plate dialog with a plain slanted tag: a search box (bank, account, type or last 4; matches get an accent underline), Expand all, **Add an account**, Esc Close; a summary line with *3 hidden* as a toggle; then banks as collapsible groups, needs-a-new-login first (a bordered *◇ needs a new login* badge and **Reconnect**), then A to Z, then the SimpleFIN banks, the banks **By file** (a dashed tag, *last imported 21 Oct · 30 days old*, **Import** where Reconnect would be) and **By hand** (your estimates). Each account row: name, kind, `···last 4`, the balance in mono with cents (owed hatched), and an eye-off **Hide** (out of net worth, history kept, with Undo). A bank's foot names its provider and offers **Remove this bank…** (or *Remove login 2…* when two logins share a bank). A click on an account opens its detail in the Backpack's own overlay.
  **Remove a bank** is one confirm plate for every kind (a citron top rule, like the Backpack's other confirms): *Remove Chase?*, a line that it leaves Financial accounts, the purse and net worth, then what goes as a diamond list. Only the line about the outside differs: Plaid is told to forget the login (`/item/remove`, so it stops billing) and the token is deleted; SimpleFIN's access link is deleted here, with a link to disconnect on SimpleFIN Bridge's own page, since it has no revoke call; a bank by file has nothing to disconnect. Every kind then says the same: *Its history: keep it (its accounts stay, hidden, under By file, out of net worth) or delete it with Chase*, the alt line *Only closing an account? Hide it instead*, and Cancel (focused), *Remove and delete history* (underlined) and the accent *Remove, keep history*. The note after it uses the same words for every kind, with Plaid's or SimpleFIN's last sentence. A thing by hand is removed from its pencil's *Remove it…* through the same plate and buttons: *It leaves By hand, and Property no longer counts it in your net worth*, *Nothing to disconnect: you set its value yourself*, and *Its history: keep it (its values stay in the money store, out of the list and net worth) or delete it with House*; there is no Hide line, since a thing has no eye.
- **Party.** A roster of plates. Vega leads with the citron rule and tag, its face and its role; a worker's plate has a hairline rule and an Ink tag, its name only, never a figure: model, quest, step (citron nib), time on it, the skills it uses. Free places are one dashed row. Every plate, Vega's too, is one button (Open terminal, the focus ring on the whole plate): it opens that agent's terminal, the party member inspected. On desktop a panel over the roster's right side, the plate's tag on its rule; on a phone the whole screen. Its header has the name, model, card title, and the branch and worktree in mono, and Back (a click outside closes it too); Vega's terminal over Home has only its name tag and Back, the tag already says who it is. No hint line: the keys are told in Back's tooltip, *Back (Ctrl ] while typing; Esc when not)*, and in the dialog's description for screen readers (click its screen to type; while typing Esc and Tab go to the terminal, Back, a click outside or Ctrl ] leaves). It opens ready to type: the screen's hairline turns citron (a 2px ring, rule plus shadow), and the terminal's own cursor, drawn where the agent parked it (Claude Code draws none of its own), is a solid citron block that blinks, the character under it inverted. With the focus elsewhere the ring goes and the cursor is a hollow Ink 2 block that doesn't blink; under reduced motion it never blinks. Under it the last 30 to 40 lines of the agent's screen, the same `.screen` as Working, live: plain mono on Hall Ground, filled from the bottom, the newest line bold Ink with a blinking citron cursor (steady under reduced motion). Workers show tool calls, test runs and git; Vega shows its rounds of the board. No input line of its own: keys go straight to the agent's own input box, which the screen already shows, as in a terminal. It is for the dialog nobody else can answer (a login, a permissions screen, a stuck worker); the user still talks to Vega on Home.
- **Settings.** Star Quest's own, behind the gear: the screen head (the gear in citron, Settings, a line: "Star Quest itself: the version it runs, and updating it."), then one plate per section, a column 44rem wide, each with its name on a slanted tag on the rule as Party's plates have. It is about the app, not the world, so no Vega plate and no paper: plates, plain words. Later sections stack under Version as more plates. **Voice** (before Money): two rows on one label column, **Dictation** and **Read aloud** in Label, each with a citron tick and what runs it (*whisper.cpp · base.en*, *Kokoro*), or *Not set up* in Dim Ink and the command that sets it up in a small mono well (`star-quest voice`, `star-quest voice --read`), with one Dim Ink line under them naming the folder to run it in when it's a checkout. Labels, not sentences. With Kokoro, under a rule: the Voice select (Kokoro's voices grouped American English and British English, "Name · accent, gender") beside an underlined Play sample button (Stop while it speaks), Speed (Slower · 1.2× · Faster), a Dim Ink note when the saved voice is gone, and *Saved in this browser.* No browser voices and no system-voice tip: Read aloud and the mic are local models only. On a phone the label sits above its row. **Version** leads, with the citron rule and tag: *Star Quest* in Label, the commit in mono and its date in mono Dim Ink (Star Quest 66bc559 · 15 Nov 2026). Under it the state, one line: **N updates available** in bold with *What's new*, a citron-underlined link that opens a plate dialog (citron top rule, like the Backpack's confirm) of the commit subjects since, newest first, each with its sha in mono Dim Ink; or *Up to date.* Then the citron slanted Update button (the Send shape) and Check for updates as an underlined plain button, which reads *Checking…* while it checks. When Update can't run, the reason sits above it in Dim Ink behind a hairline bar (local changes, another branch, can't fast-forward) and the button is dimmed. With workers on a quest Update asks first, in a confirm plate: "2 workers are on a quest", that updating restarts Star Quest and stops them and Vega's session, Cancel, Update now (underlined), and the citron Wait for them, focused. Waiting, updating and restarting are a line with a turning citron nib (*Waiting for 2 workers to finish, then updating. No new quest starts meanwhile.* with Update now and Stop waiting; *Updating…*; *Restarting… This page reloads itself when Star Quest is back.* with Reload). After the restart, a citron tick: *Updated from 66bc559.* A failure is a hollow citron diamond and *The update failed:*, the log's last lines in mono on Hall Ground, *Run it in a terminal instead:* and the commands in the same well, and Check again. Any check that couldn't reach origin says so on the same hollow diamond line. **Money** (after Voice) brings a Finnamon database from another Mac (`public/settings-money.js`): a plain line, the drop folder's path in a mono well, the files in it as Hall Ground rows (doc icon, name, size in mono), then the **Dry run** (citron) and **Pick the files** and **Remove the copied files** (underlined plain). The dry run's report is drawn as the Add an account plate's Bring over step (`docs/mocks/money-v2-backpack.html?add=finnamon`): *Dry run* in Label with the time and *nothing changed* in mono Dim Ink, then mono terms over Ink values (From, Will run, Banks, History, Also, As of, Logins, Left behind, Replaces), a refusal on the hollow diamond, a warning behind a citron bar, and a link to the report as JSON. **Bring it over** (citron) asks once in a confirm plate (*Replace Star Quest's money store?* when it holds data). Done is a citron tick with the counts, the as-of date, a short Dim Ink list of what happened, and a citron-barred line about the other copies and the other Mac. The citron lock line under it says what the run does with the secrets. No secret is ever on the page.
- **Map** (hidden for now, kept for later). A paper map drawn in Paper Ink: hills, woods, a river, a coast, dotted roads between places. Each project is a place with a glyph (the keep, the town, the farmstead, the tower) and a project tag that links to its card beside the map: repo in mono, open quests with who has them or their section. Live, a place is a repo on the board, on a spot of its own that stays put; the card's mono line is `host/owner/name · branch`, a quiet line under it tallies the columns, and the last finished quest closes it with a tick. The busiest card comes first.

### Portrait and Poses

The character is the theme's (`docs/themes.md`): one file per pose, still or moving (a looping video is a muted `<video>` in the `<img>`'s place), a missing pose falling back to idle. The built-ins carry every pose in one SVG, picked by URL fragment, as below (`themes/library/billion.svg`, `themes/space/vega.svg`). The pages' HTML names `billion.svg#pose`; `public/theme-boot.js` turns each into the theme's pose as the parser adds it, and marks it `data-pose`. Where the character stands per layout (height, top, centre) is the theme's `placement`, with the values below as defaults.

| Pose | Fragment | Used for |
| --- | --- | --- |
| Idle | none | Home, Question, Bulletin. Ledger held closed to the chest |
| Talk | `#talk` | While a line types, or Voice Speaking. Mouth moves |
| Work | `#work` | Working. Head down, ledger open, quill writing |
| Listen | `#listen` | Voice. Head tilted, brows raised |

The talk pose is stacked over the base pose and swapped by opacity, so nothing reloads. The base portrait keeps one view-transition name, so Vega carries across screens. Alt text says Vega is invented.

**Known ceiling.** The portrait and hall are hand-drawn SVG because no image generation was available when this was built. They may be replaced by generated art, all poses under one prompt and one grade. A replacement keeps the four poses, the citron rim light and sash, and the invented steward, and carries its provenance. It arrives as a theme folder (`docs/themes.md`), so it needs no code.

### The Room's Art (Themes)

The room behind Vega is the theme's art, picked in **Settings → Theme** and kept on the server (`config.json`'s `theme`, `server/theme.js`), so every device shows the same one. A theme is a folder with a `theme.json` (`docs/themes.md`): two ship in `themes/`, and the user's own go in `<data folder>/themes/`, read again on every page load, so a folder added or a file replaced shows without a restart, and a broken one is skipped with its reason in Settings. Missing, unknown or broken is Space, and so is the bare `:root` in `mock.css`. The built-ins:

| Theme | File | The room |
| --- | --- | --- |
| Library | `hall.svg` | The hall of ledgers: shelves left and right, the tall arched window of citron light behind Vega |
| Space (default) | `ship.svg` | A ship's bridge that is nearly all window: a domed panoramic pane with four thin ribs, a slim arched ceiling and a low console, and outside a dense starfield, the Milky Way rising to the right behind Vega's head, violet and blue nebula, a far crescent moon and a planet low at the right with a thin citron limb |

Both are drawn on the same 1600×1000 frame, anchored bottom centre and cropped by `cover`, and both keep the light behind Vega's head and the bottom third (where the dialog box sits) dark. Library is the hall's structure: the light source in one opening, dark low-contrast walls either side, ceiling band at 130, a faint spill of light on the walls and floor, in warm charcoals (`#14110e`, `#1d1915`, `#1b1612`, `#2c241d`, the frame `#3b3524`). Space is the opposite: almost no wall, a cool night (navy `#0b0d1f` to `#05060d`, nebula in violet and blue), the ship in blue-black (`#090a10`, its edges lit `#2c3352`), the window's edges bowed like a dome (the ceiling 50 deep at the centre, 150 at the sides; the console's lip 870 at the centre, 828 at the sides), and the sky fading toward the console. Citron is only an accent in both: the hall's window light; Space's planet limb and a few console lamps. Space's near stars drift a pixel a second (a 1600-wide tile, stepped so the art repaints about once a second) and a few bright stars twinkle; both still under reduced motion. Its stars come from a seeded script; only the SVG is kept.

The pages carry one `<div class="set">`; `mock.css` paints it with `--set`, and the vignette (`.room::after`) with `--veil`, and a menu screen's even layer with `--menu-veil`. The theme sets all three as style on `<html>` (Space: the vignette navy, `7 8 18`, and an even 38% layer on menu screens, whose headings sit straight on the sky; Library: charcoal `20 17 14`, no layer), with its id on `data-theme-art`. `theme.js`, served by the server and loaded in every page's `<head>`, sets the attribute before the first paint; `theme-state` on the socket changes it live on every open page. The UI's colours never change with the theme (the accent is its own setting, see Accents). The static mocks keep `<img class="set" src="hall.svg">` (`docs/mocks/hall.svg` and the other three are links to the files in `themes/`). A new theme is a folder: no code, no rule in the stylesheet, no pick to add by hand.

### Dialog Plate

Name tag over the top rule, tools (Log · Terminal · Read) top right on Main, Question and Working, the line, then the reply row or the options. The line types out with its space reserved from the first frame, and a click or any key finishes it.

**The tools.** Three quiet `.tool`s, icon and label, icon only at 760px and below. **Log** opens the Log (below). **Terminal** (the terminal icon of Party's Open terminal, key T, named "Vega's terminal") opens Vega's terminal right over Home: Party's `dialog.term`, Vega's lead variant (citron top rule and tag), its live screen, and your keys go to Vega's pty. Back, a click outside or Ctrl ] closes it, and the chat underneath is exactly as it was: the draft, the queue, the page Vega's message is on. Focus goes back to the tool, or to the input when T opened it from nowhere. Vega's only; the workers' terminals stay on Party. When Vega has been on your message three minutes with nothing new on its screen (a dialog only you can answer, maybe), a small citron dot sits on the icon's corner, the label brightens to Ink, and the accessible name says so; it clears when Vega answers or draws again. **Read** (key R, never while typing; there only when Kokoro is set up on the computer running Star Quest) is a switch, remembered by this browser: on (aria-pressed), each new line of Vega's is read aloud by Kokoro on the computer running Star Quest as it types into the box, a page at a time, and the next page turns by itself once it has been read; Enter turns it sooner. Only Vega's words, once: never a status ("On it…", the steps), a notice, or a line already said before the page opened. Moving on (Next, Enter, a send) stops the voice; pressing Read while it speaks stops it and turns it off. After a reload a browser speaks only after a tap, so a new line waits and the label reads Resume until the first tap or key on the page.

**The Paragraph Rule.** A page of the box holds a paragraph, three to five sentences: five lines of the Line style in a laptop-size window on desktop. A taller window gives the box more lines, so the plate keeps about two fifths of the window at any height (whole lines, five at the least and twelve at the most, its top always below Vega's chin), and a resize pages the message again to the new height; the box keeps its height on every page. A longer message pages, breaking at sentences, list items, a table's rows or a code block's lines: a table that goes on to the next page has its header row again at the top, and a page never ends in a row or line cut through (a sentence taller than the box breaks between words; anything that still can't fit scrolls in the box rather than being cut off unseen). A table wider than the box scrolls sideways in it, its right edge fading while there is more. On a phone the box never pages a sentence at a time: the line scrolls inside the box, the reveal following the newest words. While Vega works the box gives up its height to the stage (it holds one short status), and a question fits its box, since the options under it are the next thing to read.

**The Enter Rule.** The cursor usually sits in the input, so Enter does two jobs, decided by whether the input is empty. Empty: Enter, Space or a click anywhere outside the input shows Vega's next page. With text: Enter sends and Shift+Enter is a new line. A small hint, a key cap reading Enter (Tap on touch) and a citron ▸, sits at the box's bottom right only while there is more to show, with a mono page count (1/3) when the message pages. It is the box's only hint. On a phone the reply scrolls under your finger and never pages: while more of it is below, the line fades at its foot (the cue to scroll), and the hint shows only when a tap has something to do (Next, or Next · 1 more). A tap anywhere in the box is the hint's press: it finishes the line typing in, else moves on. A link, a choice, a tool or selected text keeps its own meaning, and a scroll is never a tap. While words remain below, Next is quiet (dimmed, still); scrolled to the reply's end it shows at full strength. The hint is a 44px target. Sending while pages remain skips Vega's message to its end; the Log keeps the whole text.

### Reply Row

Input, attach, Voice, Send (Voice, the mic, only when whisper.cpp is set up on the computer running Star Quest; without it the row closes up: input, attach, Send). There is no label: nothing on screen ever says whose turn it is. The input is a text area: it starts at one line and grows with what you type to six lines (four on a phone), then scrolls inside itself. It is never disabled: while Vega is busy the placeholder says, in Vega's voice, "I'll answer this once I finish", and what you send waits on the Queue paper (see The queue). The clip picks files, a paste adds an image, and files dropped anywhere on the page are attached (the form shows a dashed "Drop to attach" outline while they are over the page; a dropped file never opens in the tab): each shows as a chip over the input, its name and × to take it off, and goes with the next message into the Backpack.

**The Move Rule.** Whose move it is shows the way a good RPG shows it, and only one thing pulses: the side that moves next. Your move: the ▶ nudges in the input or on the recommended option, the input takes focus with a citron caret when free text is the move (on devices with a pointer, so no phone keyboard jumps up), and Vega takes the listen pose. Vega has more to say: the ▸ on the Enter hint nudges and the ▶ in the input holds still. Vega is busy: the ▶ leaves the input, the placeholder changes, Vega takes the work pose, and the status nib and ledger nib move. All share one 1.1s beat. In Voice the wave carries it. Vega's breath, nod and blink are life, not signal, and stay slower than 5s. Entrance beats (tag lock, options dealt in, notice unfurled) play once and stop.

### Player's Plate

The player has a plate of their own, never a line inside Vega's. It is Vega's plate mirrored: right-aligned over Vega's plate, Raised Plate with a top rule and slanted tag in Ink where Vega has Citron, the tag on the right. It is not a chat bubble: same square top, same rule, one at a time. An option you pick lands here as its name; Undo and its countdown sit under it. Three lines at most; the Log keeps the whole text.

**The Stack.** Newest at the bottom, older lines rise and fade, and only the Log keeps history. The conversation scrolls up a whole box at a time, never just the words, like a chat log one exchange at a time (11/23). On Send it is one continuous motion on one curve (`--send`, cubic-bezier(.2, .8, .2, 1)), transform and opacity (and the box's height as it opens) only: Vega's box as it stood above its input row (frame, nameplate, tools and words) is pushed up the stack by your box (.34s), which is born at the input row with your words, in the same frame the input clears so the words never show twice, and 60ms behind glides up (.38s, FLIP) in under it; Vega's box folds to its input row meanwhile. Then, with the first status (On it…, there at once; not when the reply comes: the user's correction, 11/23), the box opens under your box with it (.36s), lifting both: Vega's old box fades out at the top as it goes, the status fades in below yours. Later steps and the reply take that line's place under your box, no second scroll; the reply grows the box to a page and your box rides up on it. Your box stays right-aligned just above Vega's box through On it… and every step of the work (the diff, the checks, the worker's screen), so what you asked is always on screen while Vega works on it, and it stays over the reply to it while that reply is in the box (a reload shows it there too); it rises and fades (`leave`, .35s) when the next exchange pushes it out, or when the box moves on to a line that answers something else. The paper ends above it and closes up (a diff drops its context lines, the ledger its heading) rather than run under it. A picked option's box is born at the input row the same way. A new message after one already in the box sends the old box up the same way. Your pinned box is only ever the message Vega is working on: notes sent meanwhile wait on the Queue paper, and when Vega picks one up to answer it, that note leaves the paper (What I'm doing names it meanwhile) and, once you've moved on from the reply in the box, becomes your box (the reply is pushed up and fades), until Vega's next line. Reduced motion keeps the same boxes in the same order, with nothing moving.

**The Pacing Rule.** Vega is an LLM and the UI doesn't hide it. After you send, a status holds for 4 to 8s, never the same twice, before the reply types. Work runs tens of seconds across the ledger, unequal per step, with Step n of m and a clock in the status that count real time. In the mocks a click on the room or a character key skips one wait, and a skipped step stamps its scripted time; a small It's a demo convenience, not a product feature, and nothing on screen advertises it: a status has nothing to skip, and with text in the input every key types. Typing to Vega, using a control and modifier or navigation keys never skip.

### Dialog Options

Numbered key cap, option name, one line saying what it does. The recommended option has a citron border, a Recommended mark and the ▶; hovering another option moves the ▶ to it. Number keys pick, but only once the line has finished typing. Reply in your own words and Dismiss sit below as plain buttons.

### Ledger and Action Line

The ledger is a paper sheet of real steps: tick, step text, mono time. The current row is bold with a moving nib and a timer that runs in the app (static on the Working mock, real time in the flows). In the flows the box's status names the step with its count ("Reading the login code… (step 3 of 6)") and the ledger's current row keeps the clock; nothing over the paper repeats it. On Home (11/25) the box names the step with its clock, the ledger's rows are the finished steps under a "Step 3" label, and the ledger keeps the current row only when the box shows something else (a reply holding it, a dialog, a notice). The archived static Working screen shows the step line in the plate. Undo and its countdown sit on the player's plate (static in the mocks; the expired state is not designed yet).

**The Never a Spinner Rule.** There is no spinner, progress bar or skeleton anywhere. Waiting is Vega in the work pose, a status naming the real step, and a ledger row with a timer.

### Bulletin and Log

The notice has a Display title over a double rule. Bulletin items are grouped under slanted project tags, numbered in mono, with bordered option buttons and the recommended one filled. Over each item's words a mono kicker in Faded Ink says what it is: `Q3` for a question (the number Vega's answers use), `Note` and its title for a note; a note that came after the bulletin went out leads with a small **New** tag, citron on a Paper Ink shape (the Bare Paper Rule); a question's New is quieter, a Faded Ink label after its Qn (see Bulletin). **A note is written down, not asked:** no options, its number in Faded Ink at regular weight, its words set off by a thin Paper Rule on the left like a pinned slip, Done beside it as on a question. A cleared item strikes through, loses its options and shows a tick. The tracker slip is the same list, small.

**The Log is evidence.** Log in the plate's tools opens the Log the same way as any other paper: Vega steps aside the same way, and the Log is paper (a Log tag, Everything said, newest at the bottom, a Close button with Esc, a double rule) in the place the evidence goes, the paper column in the flows and the notice's place on Bulletin, which is the evidence stage's paper slot. It holds every message, oldest first, each in full, and opens scrolled to the bottom so the newest message is in view: speaker name in Label, time in mono, Vega's paragraphs, tables with Label headings, an image as a small tilted print, attachments as links, work details folded. A note withdrawn from the queue was never said, so it leaves the Log too. Esc, Close or Log again puts it away. There is no separate Log screen.

**Where the box's words come from.** In a turn you started, the box's status is Vega's own steps, read off its tool calls: what the hook says: a command's own description as Claude Code wrote it ("Run the login tests"; the command itself when it has none), what a browser step does ("Opens the settings page", "Looking at the page"), or the tool's name and main input ("Read: /Users/x/notes.md", "WebSearch: weather tomorrow", "Google Sheets: update values"), cut to about 120 characters. Paths and arguments show; a credential (Authorization/Bearer/token=/password=/api_key=/secret= values, a login in a URL, a 32+ character high-entropy run) is masked as "•••", because the status is kept, read aloud and may be seen over the remote link. Never a result. Its reply is the message it ends the turn with. Code blocks, headings, quotes and rules in it read cleanly in the box and the Log (a heading is a bold line, a code block a mono panel that scrolls sideways). When a turn of yours ends without that message reaching Home, the box says so in Vega's voice ("My reply didn't reach Home. It's in my terminal: open it to read what I said.") with Open terminal under it, and your message stays waiting. Turns you didn't start (a cycle, a quest's notice, the Daily routine) show their reason as the status and never a closing line; what they need to tell you comes as a note, a question or a `tell_user` line, which waits behind a reply you haven't moved on from.

**Vega shows pictures in the reply.** A screenshot, a mock or a chart Vega passes in `files` (tell_user, notify_user, post_note), or puts in its reply as a Markdown image or link from the Backpack, its scratchpad or its desk's `scratch/` folder, shows under its words in the box once the last page has typed in: as wide as the words' column (never stretched past its own size), on Hall Ground behind a hairline, its name and size under it in mono. A wide sheet shows whole; a tall one keeps its width and scrolls inside a frame that leaves the tools and input in view, its foot fading while there is more (on a phone the reply itself scrolls, so the picture runs the box's width). A click opens it full size in a new tab; any other file is the clip and its name, as the user's attachments are. The Log and the Bulletin item show the same pictures as small tilted prints. While the Log is open the box drops its pictures and gives the Log back its room. Read aloud speaks the words only.

### Voice

The plate swaps the reply row for a wave, a three-step track, a state line and Mute and End. End takes the slanted citron button.

| State | Track | Wave | Pose | Line |
| --- | --- | --- | --- | --- |
| Listening | Lit | Moving | Listen | Your words, italic Dim Ink |
| Thinking | Lit | Hidden | Listen | The real step, italic Dim Ink |
| Speaking | Lit | Moving | Talk | Vega's line, roman |
| Muted | Unlit | Hidden | Listen | Says "Your mic is off, so I can't hear you.", with Unmute |
| Disconnected | Unlit | Hidden | Listen | Says "Lost the connection. I'm still working, but I can't hear you.", with Reconnect |

### Evidence

The big-Vega talk screen is the default on every line. Evidence appears only when the current line has some, and it answers "what is the work?", never only "work is happening". The room has no idle picture: a line with nothing to show stays the plain talk screen. Each line in the dialog box is a beat, opened by link (`:target`) and typed in when it opens, and a click or key finishes it; `mock.js` is the only script. Focus moves to the new line. A beat with class `pr` or `mail` brings out its paper, and a beat with options swaps the input for them. Plain, Working, Queue, PR, Email, Bulletin, Long, Rich and Yours at the top right are mock chrome; the row scrolls sideways when it doesn't fit.

- **The step aside.** A shift, not a jump to a corner: on desktop the portrait keeps its size and its face stays clear of the paper, while the paper may cover a shoulder or the ledger. The portrait never appears as a bust in the dialog box. The move is `.5s` on the portrait's own transition; the paper fades in `.12s` behind it and leaves in `.25s`. Reduced motion gives the final state.
- **Evidence is paper.** It obeys the Said and Written Rule: the case slip, prints and mail are paper in front of the portrait. A print crops to the thing being shown and captions it; Look closer scales it back to the whole screen.
- **Mail.** Numbered marks (citron on a Paper Ink shape) tie each ask in the incoming mail to its answer in the draft. Vega's own note sits under a rule on the draft. Edit puts the cursor in the draft. On a phone the draft is the paper on top, whole (the column scrolls, and its bottom edge fades while there is more below); the email it answers folds under it to its header (Came in, when, who, the subject on one line) with Read it, which opens it in place (Fold it closes it). A tap on Edit puts the cursor at the draft's end in the tap itself, so the keyboard comes up, and scrolls that end high in the column, clear of the keyboard.
- **Brief.** Vega's one-line brief, and the paper is the bulletin itself, the same notice as on Bulletin (items by project, Done, Recommended, a Cleared item), scrolling inside itself. The input says Type 1d to clear item 1, and 1d does.
- **Working, live.** While Vega works, the step aside is the same and the paper is what Vega is looking at right now, one sheet per step, never only a list of step names: the diff with the line being read inverted (Paper Ink, citron ▶) and Vega's note on it under a rule, plus File n of m; CI checks going from a hollow diamond and *running* to a tick, *passed* and a time, one by one, until the CI badge lands; a worker on a card, as the card title, the worker's name and its screen in plain mono text on Hall Ground, filled from the bottom like a terminal so the box is never empty, the newest line in bold Ink. A worker is a name in the text and never a figure. The ledger stays under the sheet (last finished step and the current one on a phone) with a clock on the current row, and when the work is done it folds to one line, *What I’m doing, 4 steps, 0:34*, under the PR evidence. Vega's box says what Vega is doing, as its status and the current step's clock ("Watching the checks finish…"), and nothing over the paper says it again; on Home the step number is a label on the right of What I'm doing's heading ("Step 3", mono, Faded Ink) and its rows are the finished steps, so the current step and its clock are said once, in the box (11/25); the plate keeps the work pose and the waiting input: a note sent now joins the queue (see The queue), the paper gives up older ledger rows to make room, and the notes are answered when Vega looks up. Steps move on by themselves (`data-hold`, `data-then`) without taking the input's focus, and the last one, which brings out choices, waits for a half-typed message. Things on a sheet land on time (`data-at`), not on animation, so reduced motion keeps every tick and drops only the sheet's crossfade and the ledger row being dealt in.
- **No captions.** There is no caption strip over the paper. What Vega is doing is the status in its box; what happened is something Vega says ("Merged. I'll watch the deploy."); a failure names what failed and what Vega does instead, in its own words in the box ("The deploy log for those ten minutes didn't load, so I went through the CI log line by line instead.") or on the paper it concerns. The stage keeps the ledger's heading and the diff's context lines.
- **The queue.** A message sent while Vega works never interrupts it. It is written down, so it is paper (the Said and Written Rule): the Queue, a sheet on the stage over What I'm doing, in the same column, and nothing of it under Vega's box. It holds only the messages waiting: the one Vega is on is not queued, and it is already on screen once, as your box over Vega's (11/25: "my first message is being processed right now, why does it still show up in QUEUE"). Its heading is Queue, with no sentence under it: the numbered rows are the count (a screen reader hears "2 waiting"). The waiting messages, oldest first, each on a Paper Rule row: its number in mono, the note in at most two lines with an ellipsis, and × to withdraw it; a click on the note withdraws it into the input to edit. Until Vega picks one up it can be withdrawn; once Vega has it, it is too late, and the box's small print says so. The sheet shows only while a message waits, and folds away when none does. It scrolls inside itself rather than push What I'm doing off the column. On a phone it stacks above the box in place of the ledger: the first waiting and "2 more", which opens the rest in place, × and all (Fewer folds them). The note text is set as text, never parsed. Vega answers them oldest first: the note it takes up leaves the sheet, and becomes your box over Vega's once you've moved on from the reply before (see Your reply stays). The steps never show plumbing: Claude Code loading a tool (ToolSearch) is no step, and an `mcp__server__tool` name is always made readable ("Gmail: search threads").
- **Your reply stays.** Vega's reply to a message keeps the box until you move on from it: Enter (or the hint, now reading Next, or a click on the room) on its last page, or starting to type. It is never replaced by the status of the next message Vega takes up, and never times out. Meanwhile What I'm doing says what Vega is on: the message in your words, in quotes, bold on its own row under the heading, then its finished steps and the current one with its clock (the box says nothing of it then, so the paper does; on a phone it shows beside the Queue); nothing of the next message is pinned over the box, and the input says "I'll answer this once I finish" (only for a message of yours: work of Vega's own leaves the input as it is). Replies that came while you read wait their turn, oldest first (one per message they answer; within one, the newest line stands, as a reply and the question its own turn asked do; a reply ends its group, so a note or question from a later turn waits behind it with Next). A line Vega says in a turn you didn't start (a review's tell_user, a cycle's question with its choices, a note, an email draft) is never replaced and never replaces: each waits behind what you are reading, in the order they came, and Next on the last page shows the next as a further page would; its choices come with it. While a message of yours waits, they wait behind its reply, so your box stays over its reply and they follow it with Next. Moved on means Next or Enter on the last page, answering or dismissing its question, sending, or starting to type (or dictating) once the line is shown to its last page; then a line Vega says next shows at once. Sending to a Vega at rest moves past all of them; every one is in the Log. A reply that was on screen when the page opened counts as read. An open question holds its place: a line Vega says after it (a note, the email digest) waits behind it, so the box always shows the words of the question whose choices it shows, and no Next sits beside the choices; answering it brings the next line up. An email draft still open when the page opens is not read past either: its letters and choices come first.
- **Paging.** A long plain reply pages in the box, the RPG way, a paragraph at a time (see The Paragraph Rule). The box keeps its height on every page, each page types in, and the Enter ▸ hint carries a mono page count (1/3). On a phone the line scrolls inside the box instead of paging every sentence.
- **Rich replies.** A reply with a table, an image, a code block or a long list keeps one short spoken line in the box, and the rich part opens as a letter on paper where the evidence goes: a Vega wrote tag, a double rule, then the content. Tables take Label headings over a 2px Paper Ink rule and Paper Rule between rows, row headings bold; an image is a small print, tilted, with a caption in Faded Ink. On a phone the letter is one column and scrolls inside itself, and nothing covers it: your plate stays off while a letter is open, since the question is in its Re: line.
- **Vega's markdown.** Vega's words in the box, the Bulletin's brief and items, and the Log render a small safe subset (`public/md.js`): paragraphs and line breaks, short `- ` or `1.` lists, bold, italic, `code` and http(s) links (a new tab); anything else shows as its own text, and nothing is parsed as HTML. A bullet is the world's diamond (the status nib), a number is the Numeral face, both citron on the plate and Paper Ink on paper; while the box types, an item's mark waits for its first letter. Paging breaks between sentences and between whole list items, never inside an item.
- **Your long words.** The input grows with what you type to six lines (four on a phone), then scrolls; with text in it Enter sends and Shift+Enter is a new line, and empty, Enter shows Vega's next page (see The Enter Rule). Sent, your plate shows the first three lines (two on a phone, one on a phone under 700px tall) with an ellipsis and Show all, which opens it to twelve lines (at most 30% of the screen's height) and scrolls; however long it is, Vega's box and the input stay on screen. Markdown in your message, such as a pasted table, renders the same way as Vega's: on paper, tagged You sent. Your plate never shows markdown syntax: it keeps your prose lines and, outside the clamp so it always shows, an italic Dim Ink marker in place of the table (Table, 4 rows: on the paper above). Rich content is rendered from a safe subset, and everything else is escaped: the plate and the queue only ever set text.
- **Reply in your own words** moves up into the tools while options are out, so the panel keeps the height. The plate takes about a fifth of a desktop screen and a third of a phone.

### Flows

`docs/mocks/flow.html?flow=chat` and `?flow=briefing` (the Bulletin flow) are scripted plays of these same components on one page; `flow.js` holds the script and nothing the player types is read. Home and Bulletin are views of one room (the menu marks Home or Bulletin), and the Log opens over either as paper. On Working the quest card (a Bulletin item on paper) sits above the ledger, in the same column; at 760px and below, and under 800px tall, the ledger keeps its last two rows, and it steps aside there while options are up. The item being asked about on the Bulletin inverts its number and comes to the top of the notice, which scrolls inside its slot. Replay and All screens are mock chrome, set as tabs at the right of the bar, and aren't part of the product.

The mocks' layout: `docs/mocks/index.html` lists the latest UI first (the two flows, the six menu screens, then each state on `evidence.html` by its own anchor) and folds the superseded static screens (Main, Question, Bulletin, Working) away under Older mocks. Those live in `docs/mocks/archive/`, with their screenshots and the old `before/` captures, and are kept for reference only; their look predates the paragraph box. `voice.html` stays beside the current pages as the only voice mock, in the older look until it is redrawn. `flows_check.py` checks that every link on the index, every game page and the archive resolves to a file and an anchor, that every game page's menu has the seven destinations with exactly one `aria-current`, that each key goes where its row does (and never while typing), that Esc and H go back to Home, that no visible text says Talk as a label, Journal or Briefing, that the phone menu opens and closes, and that a Party plate opens its terminal (newest line bold) and Esc closes it; it takes the menu screens' screenshots. `stage_check.py` checks the menu on the evidence stage. The archived screens keep their old tabs and words, as they were.

### Motion

Easing is `cubic-bezier(.16, 1, .3, 1)`; screens change by cross-document view transition. Every keyframe animation sits under `prefers-reduced-motion: no-preference` (small state transitions do not), and the reduced screen is the authored final state, line already written. Reduced motion drops the typing and the lift, not the waits: the status and clock still hold for the same real time.

## Do's and Don'ts

### Do:
- **Do** decide plate or paper first: said, or written down.
- **Do** write the consequence on the option.
- **Do** name the real step whenever Vega is busy.
- **Do** add a pose to a theme's `theme.json` (a fragment of the one SVG, for the built-ins).
- **Do** use the vocabulary table in every label and line.

### Don't:
- **Don't** add a second accent or a status colour to the interface.
- **Don't** set citron on bare paper.
- **Don't** set a sentence or a small number in display type.
- **Don't** pulse anything on the side that isn't moving next.
- **Don't** write "your turn" or any turn label; show it.
- **Don't** put the player's words inside Vega's plate.
- **Don't** put a status, a system line or a thought in Vega's box. It holds only speech.
- **Don't** grow Vega's box for a long reply; page it, or write it on paper.
- **Don't** use a spinner, skeleton or disabled input to show waiting.
- **Don't** add bubbles, a sidebar, a board, or a second character on the game screen. A menu screen shows a worker as a name, never a figure.
- **Don't** add a destination without its key, its icon and its row on every page's menu.
- **Don't** add glow, purple, glassmorphism, pixel fonts or glitch.
- **Don't** type ▶ or ▼ as characters, or use emoji as icons.
- **Don't** present the portrait as a real person, or mix portraits from different prompts.
