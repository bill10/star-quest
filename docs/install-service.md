# Run Star Quest in the background

A bare `star-quest` (or `npx star-quest`) runs in its terminal and leaves nothing behind. To have Star Quest run in the background instead, start when you log in and come back if it stops or crashes (macOS and Linux):

```sh
star-quest start                 # checks what it needs, then installs the service and starts it now
star-quest start --dry-run       # prints what it would write and run, and changes nothing
```

In a clone, use `npm start -- <command>` wherever this page says `star-quest <command>`. `install` and `uninstall`, Agent 007's names (and this page's before), still work as `start` and `stop`. `start` first checks Node, git and Claude Code (as `star-quest doctor` does) and installs nothing if one is missing (a bare `star-quest` stops the same way). From `npx` it refuses: npx runs from a cache it clears, so install with `npm install -g star-quest` first.

The first `start` (or bare `star-quest`) in a terminal then asks about the recommended setup, one yes/no each: the GitHub CLI (installed, then `gh auth login` in your terminal, where you sign in yourself), Voice in (whisper.cpp and ffmpeg, then the speech model download), Read aloud (the Kokoro model download), agent-browser (`npm install -g agent-browser`, then `agent-browser install`), Gmail, Calendar and Drive (opens claude.ai's Connectors page) and remote access over Tailscale (`star-quest remote` when Tailscale is installed, its download link when not). It skips what's set up already, installs with Homebrew on macOS (on Linux, or without Homebrew, it prints the command to run, and never runs `sudo`), and keeps your answers in `~/.star-quest/setup.json`, so later starts ask nothing. `star-quest setup` asks again. Ctrl-C at a question stops it, and the next start asks the rest. The service itself never asks: started by launchd or systemd, or with no terminal, Star Quest lists what isn't set up, once, after the server is listening. If a required check fails under the service, it starts anyway (launchd or systemd would only restart it over and over) and Home says what's missing.

On macOS it writes a LaunchAgent, `~/Library/LaunchAgents/com.star-quest.server.plist` (RunAtLoad; KeepAlive after any exit but a successful one), and loads it into your login session. On Linux it writes a systemd user unit, `~/.config/systemd/user/star-quest.service` (Restart=always, except exit 78), and turns on linger so it keeps running after you log out.

`npm install -g star-quest` installs only: nothing runs until you run `star-quest` or `star-quest start`. From a global npm install, the service runs the installed package's `start.js` (`<npm prefix>/lib/node_modules/star-quest/start.js`, which `npm install -g` replaces in place, so the path survives every update) in the config folder. From a clone, it runs the clone's `start.js` in the clone. One service per label: `star-quest start` over a service a clone installed (or the reverse) says so, takes the old one out (launchctl bootout, or systemd's restart on the new unit) and loads this copy's. The service runs this copy's `start.js` with the absolute `node` you ran install with and your login shell's `PATH`, captured now, so it finds `claude`, `gh` and `git`. When `node` is a symlink that survives upgrades (Homebrew's `/opt/homebrew/bin/node`, say, rather than its versioned Cellar path), install uses the symlink. If you move node or a CLI, run `star-quest start` again.

`PORT`, `HOST`, `STAR_QUEST_DIR`, `BILLION`, `BILLION_MODEL` and `CLAUDE_CONFIG_DIR` go into the service when they're set in the terminal you install from ([configuration.md](configuration.md)). Secrets don't, because the plist is readable by anyone on the machine. Output goes to `~/.star-quest/logs/server.log`, capped at 5 MB plus one older copy.

If a Star Quest is already running on the port (in a terminal, or started by Update), `start` says so and stops it with SIGTERM, as Ctrl-C would, so there are never two. Vega and the workers pick up again when the service starts it. `start` refuses if another program holds the port.

```sh
star-quest status         # running or not, as a service or in a terminal, pid, port, uptime, and the link to open
star-quest restart        # restarts the service (launchctl kickstart -k / systemctl --user restart)
star-quest logs [-f]      # the service's log; -f follows it
star-quest update         # updates (npm install -g, or git pull in a clone) and restarts the service
star-quest stop           # stops it and takes it off login; ~/.star-quest is kept
```

The link's token is new on every start. A server the service started prints its link to the log, and `status` shows it. Settings' Update works the same under the service: it runs `npm install -g star-quest@<latest>` (in a clone, it pulls and runs `npm install` if needed) and stops the server, then launchd or systemd starts it again. Open pages keep their cookie through Update.

## Terminals that can't load

Every terminal needs node-pty. If it can't load (a platform with no prebuilt binary that works, and nothing compiled), the service can't run: it logs one line with the command that compiles it, stays stopped instead of being started over and over, and `status` shows that line. Run the command, then `star-quest restart`. A service installed by an earlier version restarts on every exit, so there the server waits, doing nothing, until `restart`; `star-quest start` rewrites the definition. If you go back to an older version of Star Quest, run `star-quest start` with it too: the newer definition doesn't restart an older server that stops.

Both updates (Settings' and `star-quest update`) check node-pty after installing and compile it if it doesn't load. If that fails they say so and don't restart, so the Star Quest that is running stays up.

## launchd holding the start

If `status` says "launchd is holding its start (pended nondemand spawn …)", your login session is in launchd's on-demand-only mode. That happens while a logout or an OS update is under way, and it can stick if one doesn't finish. Run `star-quest restart` to start it now. It starts normally at your next login.

On a Mac with no one logged in, `STAR_QUEST_LAUNCHD_DOMAIN=user/<uid> star-quest start` loads it into launchd's Background session instead. Be aware that Claude Code and gh may not be able to read their sign-ins from the login keychain there.
