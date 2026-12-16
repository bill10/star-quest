# Configuration

## Environment

Star Quest reads its settings from the environment when it starts:

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `7077` | The port (or `star-quest --port <n>`). If it's taken, Star Quest says so. |
| `HOST` | `127.0.0.1` | Must be loopback (`127.0.0.1`, `localhost` or `::1`): Vega runs without permission prompts, so anything else is refused. Use [Tailscale](remote-access.md) for other devices. |
| `STAR_QUEST_DIR` | `~/.star-quest` | Star Quest's own folder: Vega's notes, the quest log, worktrees, logs, models, the money store. |
| `BILLION_MODEL` | Claude Code's default | Vega's model, e.g. `haiku`. |
| `BILLION` | on | `BILLION=0` runs without Vega. |
| `CLAUDE_CONFIG_DIR` | Claude Code's default | Passed on to Vega and the workers. |
| `WHISPER_MODEL`, `WHISPER_CPP_BIN` | found | Dictation's model and binary ([voice.md](voice.md)). |

Star Quest keeps its own folder and its own port, so it never touches an [Agent 007](https://github.com/bill10/agent-007) that is already running.

## The first start

The first start takes about half a minute while Vega's Claude Code starts. Vega then introduces itself on Home and sets up with you, one question at a time: what to call you, the short list of things it always asks you about first, your mission, where your git repos live (it looks, shallowly, under your home folder), and whether to ask before merging a pull request that deploys (skipped with no GitHub: then changes are merged on this computer). It then asks for a go-ahead before touching your repos, and posts its Daily routine: a schedule on the Quests page (08:00, 15:00 and 20:00; ask Vega to change them) at which it sums up the Bulletin. Its notes go in `~/.star-quest/billion`, a git repo you can read.

The link Star Quest prints carries a token that is new on every start and is kept in a cookie, so the address bar loses it after the first load; a plain `http://localhost:7077` answers "Open Star Quest from the link printed when it started." After a restart, open the new link.

## Settings

The gear at the end of the menu (or S) opens Settings:

- **Version**: the version Star Quest runs and whether there's a newer one, What's new, and Update, which says what it will run and then restarts: `npm install -g star-quest@<latest>` for an npm install; for a clone, `git pull` and `npm install` if needed. Started with `npx`, it says to run `npx star-quest@latest` instead.
- **Theme**: the art behind every room and the Vega standing in it: **Star Quest** (the default: the colony planet on a desktop Home, the ship's bridge on every other page, and Vega as a hologram), **Space** (the ship's bridge, nearly all window onto a starry night, on every page, desktop Home included, with no colony, and Vega as a steward in a space-grey coat), or one of your own. A theme sets Home and every page; one with no scene shows its own art on a desktop Home too. Your own is a folder in `~/.star-quest/themes/` with a `theme.json` naming its background, its character's poses (still images or looping video) and its accent, listed in Settings on the next load with no code and no restart ([themes.md](themes.md)). Vega can make one from a background picture, a character picture and a colour (`node scripts/make-theme.js`). Saved in `~/.star-quest/config.json` as `"theme": "star-quest"`, so this computer and every device over Tailscale show the same one, and every open page changes at once. Missing, unknown or broken is Star Quest. Before v0.17 the ids were different: a `config.json` from then that says `"space"` (the planet) is read as `star-quest`, and `"library"` (the steward) as `space`; Star Quest rewrites it once on start and adds `"themeIdsFor"` with the same id, so it is never mapped again (unless an older build saves a theme since, which is read in the old names again).
- **Accent**: the UI's one glowing colour (name plates, the current tab, Send, focus rings, lit stars, Vega's outline): the theme's own (the default), **Citron**, **Ion blue**, **Space grey**, **Solar orange**, **Nebula violet**, **Rose**, or any colour of your own (lightened if it is too dark to read on the plates, and Settings says so). Saved in `config.json` as `"accent": "blue"` or `"accent": "#1e3a8a"`.
- **Remote access** ([remote-access.md](remote-access.md)), **Voice** ([voice.md](voice.md)), **Money** ([money.md](money.md)).

## Bulletin times

Vega releases each bulletin (the brief on top, what you answered folded away) at the end of its Daily routine, a schedule on the quest log you change like any other. For fixed times instead, set them in `~/.star-quest/config.json`: `{ "bulletinTimes": ["08:30", "15:30"] }` (`[]` turns the releases off; the Bulletin still lists everything open).
