# Run Star Quest as a service

To have Star Quest start when you log in and come back if it stops or crashes (macOS and Linux). In a clone, use `npm start -- <command>` wherever this page says `star-quest <command>`.

```sh
star-quest install               # in a clone: npm start -- install
star-quest install --dry-run     # prints what it would write and run, and changes nothing
```

On macOS it writes a LaunchAgent, `~/Library/LaunchAgents/com.star-quest.server.plist` (RunAtLoad, KeepAlive), and loads it into your login session. On Linux it writes a systemd user unit, `~/.config/systemd/user/star-quest.service` (Restart=always), and turns on linger so it keeps running after you log out.

The service runs this copy's `start.js` (in the npm package, or in your clone) with the absolute `node` you ran install with and your login shell's `PATH`, captured now, so it finds `claude`, `gh` and `git`. When `node` is a symlink that survives upgrades (Homebrew's `/opt/homebrew/bin/node`, say, rather than its versioned Cellar path), install uses the symlink. If you move node or a CLI, run install again.

`PORT`, `HOST`, `STAR_QUEST_DIR`, `BILLION`, `BILLION_MODEL` and `CLAUDE_CONFIG_DIR` go into the service when they're set in the terminal you install from ([configuration.md](configuration.md)). Secrets don't, because the plist is readable by anyone on the machine. Output goes to `~/.star-quest/logs/server.log`, capped at 5 MB plus one older copy.

If a Star Quest is already running on the port (in a terminal, or started by Update), install says so and stops it with SIGTERM, as Ctrl-C would, so there are never two. Vega and the workers pick up again when the service starts it. Install refuses if another program holds the port.

```sh
star-quest status         # running or not, as a service or in a terminal, pid, port, uptime, and the link to open
star-quest restart        # restarts the service (launchctl kickstart -k / systemctl --user restart)
star-quest logs [-f]      # the service's log; -f follows it
star-quest uninstall      # stops and removes the service; ~/.star-quest is kept
```

The link's token is new on every start. A server the service started prints its link to the log, and `status` shows it. Settings' Update works the same under the service: it runs `npm install -g star-quest@<latest>` (in a clone, it pulls and runs `npm install` if needed) and stops the server, then launchd or systemd starts it again. Open pages keep their cookie through Update.

## launchd holding the start

If `status` says "launchd is holding its start (pended nondemand spawn …)", your login session is in launchd's on-demand-only mode. That happens while a logout or an OS update is under way, and it can stick if one doesn't finish. Run `star-quest restart` to start it now. It starts normally at your next login.

On a Mac with no one logged in, `STAR_QUEST_LAUNCHD_DOMAIN=user/<uid> star-quest install` loads it into launchd's Background session instead. Be aware that Claude Code and gh may not be able to read their sign-ins from the login keychain there.
