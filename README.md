# Star Quest

**A colleague for your projects, not a dashboard of agents.**

Star Quest runs Vega, an always-on [Claude Code](https://claude.com/claude-code) agent you talk to like a character in an RPG. Vega helps with your work, your life, or anything in between: give it a mission and it turns it into quests on a quest log for worker agents (Claude Code, each in its own git worktree). Vega reviews every result before it reaches you, merges the good ones, and brings you only the decisions that need you. Three times a day a Bulletin collects everything that needs you. Agent orchestrators show you the machinery. Star Quest shows you a colleague and keeps the machinery one click behind them.

![Home: Vega answers a mission in a dialog box under a starry ship's window](docs/readme/hero.png)

![A mission sent to Vega, Vega working and answering, the quest log with a pull request in Review, then the Bulletin](docs/readme/demo.gif)

<sub>Made with `npm run demo`: a scripted Vega and made-up data. [MP4](docs/readme/demo.mp4)</sub>

## What you need

Required. `star-quest` and `star-quest start` check these first, and stop with the fix if one is missing:

- **macOS or Linux.** Windows isn't supported yet.
- **Node.js 22.13 or later** (`node -v`; [nodejs.org](https://nodejs.org)).
- **Git.**
- **Claude Code (`claude`) on your PATH and signed in**: install it from [claude.com/claude-code](https://claude.com/claude-code), run `claude` once and sign in.

Recommended. The first time you start Star Quest in a terminal, it asks about each one, yes or no, and sets up the ones you say yes to. It skips what's set up already, remembers your answers (in `~/.star-quest/setup.json`) and doesn't ask again; `star-quest setup` asks again whenever you like.

- **GitHub CLI (`gh`)**, for quests that end in a pull request. Star Quest installs it, then runs `gh auth login` in your terminal so you sign in to GitHub yourself.
- **Voice in**: whisper.cpp and ffmpeg, so Home's mic transcribes on your computer. Star Quest installs both, then offers the speech model download (it asks before downloading). Without them Home has no mic.
- **Read aloud**: the Kokoro voice model speaks Vega's lines. Nothing to install; it offers the download. Without it Home has no Read.
- **agent-browser**, so Vega and the workers can drive a browser: page checks, screenshots, web tasks. Star Quest runs `npm install -g agent-browser` and `agent-browser install` (its own Chrome). Add its skill on the Skills page.
- **Gmail, Calendar and Drive**, so Vega can read mail and your calendar. These are claude.ai connectors: Star Quest opens [claude.ai/settings/connectors](https://claude.ai/settings/connectors), where you click Connect and sign in with Google yourself.
- **Remote access (Tailscale)**: open Star Quest from your other devices (laptop, phone, tablet) over your tailnet. If Tailscale is installed, Star Quest offers to set it up (`star-quest remote`); if not, it prints the [download link](https://tailscale.com/download).

Installing means Homebrew on macOS (`brew install …`, with its output showing). Without Homebrew, or on Linux where it would need `sudo`, Star Quest prints the exact command (brew, apt or dnf) for you to run and goes on; it never runs `sudo`. Ctrl-C at a question stops it, and the next start asks the rest. Under the background service, or with no terminal, it never asks: it lists what isn't set up, once.

Optional, mentioned and never asked: **Claude in Chrome**, the browser extension, so Vega can work in your own signed-in Chrome ([Chrome Web Store](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn); you connect it yourself), and **money**, set up from the Skills page.

`npx star-quest doctor` checks all of these, one line each with the fix, and changes nothing.

## Quick start

```sh
npx star-quest     # prints the link to open: Star Quest: http://localhost:7077/?t=<token>
```

Open the link it prints; Ctrl-C stops it. Vega introduces itself and sets up with you, one question at a time ([what it asks](docs/configuration.md#the-first-start)). Port taken? `npx star-quest --port 7078`.

To keep it installed (and to update it from Settings), install it once and run it from any folder:

```sh
npm install -g star-quest
star-quest         # runs in this terminal, as npx does; Ctrl-C stops it
```

**`npm warn install-scripts`?** npm 11.20 and later don't run the install scripts of a package's dependencies, and say so after `npm install -g star-quest`. It is safe to ignore: on arm64 and x64, macOS or glibc Linux, nothing Star Quest does needs those scripts. For an install without the warning, allow them:

```sh
npm install -g --allow-scripts=node-pty,onnxruntime-node,sharp,protobufjs star-quest
```

| Package | What its script does |
| --- | --- |
| `node-pty` | Nothing when it ships a binary for your platform (Vega's and the workers' terminals); elsewhere it compiles one. |
| `sharp` | Checks for a system libvips; its binaries come as packages of their own. |
| `protobufjs` | Checks version numbers. |
| `onnxruntime-node` | On Linux x64 only, downloads GPU (CUDA) libraries from GitHub. Read aloud runs on the CPU and doesn't use them, so leave this name out there. |

`npm install -g --ignore-scripts star-quest` also installs without the warning, with the same files as a plain install. On another platform (32-bit ARM, say), run `star-quest doctor`: it says when terminals can't load and what to run.

`npm install -g` only installs: nothing starts until you run `star-quest`. To keep it running in the background instead:

```sh
star-quest start   # runs it now, at every login, and again if it stops
star-quest status  # running or not, and the link to open
star-quest stop    # stops it and takes it off login
```

`star-quest start` checks what Star Quest needs first and starts nothing if something required is missing. It runs the installed package (a LaunchAgent on macOS, a systemd user unit on Linux), so updates carry over, and it replaces a background Star Quest a clone set up. `restart`, `logs` and `update` are there too (`star-quest --help`, [docs/install-service.md](docs/install-service.md)).

Everything Star Quest keeps is in `~/.star-quest`, whichever way you start it, so switching from `npx` to an install (or to a clone) keeps your Vega, quests and settings.

**Updating.** Settings > Update (or `star-quest update` in a terminal) says what it will run and then runs it: `npm install -g star-quest@<latest>` for an install, `git pull` for a clone, then restarts Star Quest. Started with `npx`, nothing needs installing: `npx star-quest@latest` runs the newest.

### From source

```sh
git clone https://github.com/bill10/star-quest.git && cd star-quest
npm install
npm start          # the same server; npm start -- --help for the commands
```

`PORT=7078 npm start` picks another port. A clone is what you want to change Star Quest itself ([contributing](CONTRIBUTING.md)) or to run its tests.

**Just looking?** In a clone, `npm run demo` serves Star Quest with a scripted Vega and made-up quests, repos and keys. It uses no Claude at all.

## Safety: read this first

- **Vega and the workers run Claude Code without permission prompts** (`--dangerously-skip-permissions`), as you, in the repos you give them. They can read and change files and run commands. Run Star Quest only where you're comfortable with that.
- **The guard:** every agent starts with Claude Code settings and a hook that refuse any tool call reaching Star Quest's secrets (its tokens, remote sign-in, config) or the optional money store; Vega reads money only through Star Quest's own read-only tools. Workers work in their own git worktrees, and Vega asks you before merging a pull request that deploys if you say so at setup. Workers run as your user, so this is defence in depth, not a sandbox.
- **It uses your Claude subscription's usage.** Vega is always on and checks its quests every 30 minutes (every 3 while they move), and each worker is a full Claude Code session.
- **The server listens on 127.0.0.1 only**, behind a per-start token. A non-loopback `HOST` is refused; for your phone, use [Tailscale](docs/remote-access.md).

## The pages

| | |
| --- | --- |
| ![Bulletin](docs/readme/bulletin.png) | **Bulletin** (B). Every open question and note from Vega, by project, with one-tap answers. Released at each run of Vega's Daily routine (three a day by default). |
| ![Quests](docs/readme/quests.png) | **Quests** (Q). The quest log: schedules, To do, In progress (the worker and its step), Review (PR, checks, Vega's verdict). |
| ![Party](docs/readme/party.png) | **Party** (P). Vega and the running workers. Each plate opens that agent's live terminal, which you can type into. |
| ![Backpack](docs/readme/backpack.png) | **Backpack** (I). Files you attach or Vega hands you; your keys by name and state, never the secret; optional [money](docs/money.md). |
| ![Skills](docs/readme/skills.png) | **Skills** (K). Your Claude Code skills as a star chart: install, uninstall, or turn a skill off for Vega and the workers ([more](docs/skills.md)). |
| ![Settings](docs/readme/settings.png) | **Settings** (S). Update, themes and accent colour, remote access, voices ([more](docs/configuration.md#settings)). |

## Features

- Talk to Vega on Home: a portrait, a dialog box, live steps while it works, messages queued while it's busy, rich replies on paper.
- Missions become quests; workers open PRs in their own worktrees; Vega reviews, merges or sends them back.
- Recurring quests on a schedule (a daily routine, a weekly dependency check).
- The Bulletin, three times a day: everything that needs you, nothing buried in the chat.
- Live terminals for every agent, one click away.
- Themes (bring your own picture and character) and accent colours.
- Voice in (whisper.cpp) and read aloud (Kokoro), both on your computer and offline: [docs/voice.md](docs/voice.md).
- Your phone over Tailscale: [docs/remote-access.md](docs/remote-access.md).
- Start at login as a service: [docs/install-service.md](docs/install-service.md).
- Optional, read-only money: net worth, spending, budgets, alerts: [docs/money.md](docs/money.md).

## How it works

`star-quest` (or `npm start` in a clone) runs one Node process: an Express and WebSocket server, the pages (plain HTML, CSS and ES modules, no build step), and Vega, a long-running Claude Code session in a pseudo-terminal. Vega gets its tools (post a quest, ask you a question, post a note, accept a finished quest) from Star Quest's own MCP server, and Claude Code hooks hand each of its turns back to the page. A heartbeat wakes it to check on its quests.

Each quest a worker takes is a new Claude Code session in a fresh git worktree of the repo, with a worker-only MCP token that can report a step, hand over a file and finish with a pull request. Everything Star Quest keeps (the chat, the quest log, Vega's notes, worktrees) is in `~/.star-quest`. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the whole picture. Star Quest grew out of [Agent 007](https://github.com/bill10/agent-007).

## FAQ

**What does it cost?** Star Quest is free and MIT-licensed. Vega and the workers use your Claude Code plan's usage like any Claude Code session; an always-on Vega plus workers can use a lot of it. `BILLION_MODEL=haiku` makes Vega cheaper ([configuration](docs/configuration.md)).

**Is my data private?** Star Quest has no account, server or telemetry of its own: everything it keeps stays in `~/.star-quest` on your computer. What leaves it is what you'd expect from the tools it drives: Claude Code sends what Vega and the workers read and write to Anthropic, as any Claude Code session does; `git` and `gh` talk to your Git host; the pages load their fonts from Google Fonts; and only if you use them: model downloads from Hugging Face, the browser's own dictation (Chrome sends audio to Google, Safari to Apple), Plaid or SimpleFIN for money, Tailscale for remote access, and the npm registry (or `git pull` in a clone) for Update.

**Windows?** Not yet.

**npm warnings or audit findings?** See [docs/testing.md](docs/testing.md#install-scripts-and-npm-audit).

More: [tests](docs/testing.md) · [themes](docs/themes.md) · [security policy](SECURITY.md) · [contributing](CONTRIBUTING.md) · [third-party notices](THIRD_PARTY.md)

## License

[MIT](LICENSE) © 2026 Star Quest Contributors
