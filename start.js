#!/usr/bin/env node
// Star Quest: its own server and its own Vega (docs/ARCHITECTURE.md).
// `star-quest` (npm i -g star-quest, or npx star-quest) runs this file, as `npm start` does in a clone: the same port,
// folder and first run either way. Everything it reads resolves from the package, and its state is in ~/.star-quest,
// so it runs the same from any folder. `--version` and `--help` answer and exit; `--port <n>` is PORT=<n>.
// Its own config dir and port, so it never shares either with an Agent 007.
// `node start.js remote [--off]` sets up (or undoes) remote access over Tailscale instead (server/remote-setup.js).
// `node start.js voice [--yes] [--mic | --read]` sets up voice on this computer: Home's mic (whisper.cpp, ffmpeg, a model) and Read aloud (Kokoro) (server/voice-setup.js).
// `node start.js install [--dry-run] | uninstall | status | restart | logs [-f]` runs it as a login service
// (server/service.js): a LaunchAgent on macOS, a systemd --user unit on Linux.
// `start` and a bare run check what's required first (Claude Code signed in, git, Node) and stop when one is missing;
// then, the first time in a terminal, they ask about the recommended setup, and `node start.js setup` asks again
// (server/first-start.js).
import { homedir } from 'os';
import { join } from 'path';

// Before anything is imported: an older Node fails on node:sqlite with a stack trace a newcomer can't act on
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Star Quest needs Node.js 22.13 or later, and this is ${process.version}. Install a newer Node (https://nodejs.org), then start Star Quest again.`);
  process.exit(1);
}

const { cliCommand, packageVersion } = await import('./server/install.js');
const sq = cliCommand();
const HELP = `Usage: ${cliCommand('[--port <n>]')}
       ${cliCommand('<command>')}

Starts Star Quest at http://localhost:7077 (or --port, or PORT) and prints its
link. Vega and everything Star Quest keeps live in ~/.star-quest (STAR_QUEST_DIR
moves it). Vega needs Claude Code (claude) on the PATH.

Without a command it runs in this terminal; Ctrl-C stops it.

Commands:
  start [--dry-run]     Run it in the background now, at login, and again if it
                        stops (a LaunchAgent on macOS, a systemd --user unit)
  stop                  Stop it and take it off login; ~/.star-quest is kept
  status                Running or not, how, pid, port and its link
  restart               Restart the background one
  logs [-f] [-n <n>]    The background one's log; -f follows
  update [--dry-run]    Update to the newest version, then restart it
  doctor                Check what Star Quest needs and say how to fix it
  setup                 Ask again about the recommended setup: gh, Voice in,
                        Read aloud, agent-browser, Google and remote access
  voice [--mic|--read]  Set up voice on this computer: dictation and Read aloud
  remote [--off]        Open Star Quest from your other devices over Tailscale

Options:
  --port <n>            The port (default 7077)
  -v, --version         Print the version
  -h, --help            This help

Settings > Update updates Star Quest from the page.`;

const argv = process.argv.slice(2);
if (argv[0] === '--version' || argv[0] === '-v') { console.log(packageVersion()); process.exit(0); }
if (argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') { console.log(HELP); process.exit(0); }
// --port <n> (or --port=<n>) anywhere: the same as PORT=<n>
const at = argv.findIndex(a => a === '--port' || a.startsWith('--port='));
if (at >= 0) {
  const value = argv[at].includes('=') ? argv[at].slice(7) : argv[at + 1];
  if (!/^\d+$/.test(value ?? '') || !(Number(value) > 0 && Number(value) < 65536)) {
    console.error(`--port needs a port number, for example ${cliCommand('--port 7078')}`);
    process.exit(2);
  }
  process.env.PORT = value;
  process.argv.splice(2 + at, argv[at].includes('=') ? 1 : 2);
}
if (process.argv[2]?.startsWith('-')) {
  console.error(`Unknown option ${process.argv[2]}.\n\n${HELP}`);
  process.exit(2);
}

const env = process.env;
const configDir = env.STAR_QUEST_DIR || join(homedir(), '.star-quest');
const port = Number(env.PORT) || 7077;

if (process.argv[2] === 'remote') {
  const { main } = await import('./server/remote-setup.js');
  process.exit(await main(process.argv.slice(3), { configDir, port }));
}
if (process.argv[2] === 'voice') {
  const { main } = await import('./server/voice-setup.js');
  process.exit(await main(process.argv.slice(3), { configDir }));
}
const service = await import('./server/service.js');
const doctor = await import('./server/doctor.js');
const serviceCtx = service.defaultCtx({ configDir, port });
const probes = () => doctor.defaultProbes({ env, port, serviceCtx, service });
// The recommended setup: asked once, the first time in a terminal; `setup` asks again
const recommended = async opts => {
  const first = await import('./server/first-start.js');
  return first.recommended(first.defaultCtx({ configDir, port, env }), opts);
};
if (process.argv[2] === 'setup') {
  if (process.argv[3]) { console.error(`Unknown option ${process.argv[3]}.\nUsage: ${cliCommand('setup')}`); process.exit(2); }
  await recommended({ again: true });
  process.exit(0);
}
if (process.argv[2] === 'doctor') process.exit(await doctor.main(process.argv.slice(3), { probes: probes() }));
if (process.argv[2] === 'update') {
  const cli = await import('./server/update-cli.js');
  const { ROOT } = await import('./server/install.js');
  process.exit(await cli.main(process.argv.slice(3), cli.defaultCtx({ dir: ROOT, configDir, serviceCtx, restartAfterUpdate: service.restartAfterUpdate })));
}
if (service.SERVICE_COMMANDS.includes(process.argv[2])) {
  // start (install): the required checks first, so no service is installed that can't work
  if (['start', 'install'].includes(process.argv[2]) && !process.argv.includes('--dry-run')) {
    const list = await doctor.checks(probes(), { requiredOnly: true });
    if (doctor.requiredFailed(list)) {
      console.error(`${doctor.format(list.filter(c => !c.ok))}\n\nThe service wasn't installed: fix the ✗ lines, then run ${service.serviceCommand('start')} again (${cliCommand('doctor')} checks everything).`);
      process.exit(1);
    }
    await recommended();
  }
  process.exit(await service.main(process.argv[2], process.argv.slice(3), serviceCtx));
}
if (process.argv[2]) {
  console.error(`Unknown command ${process.argv[2]}.\n\n${HELP}`);
  process.exit(2);
}
// A bare run: the required checks first, and it stops when one fails. Under the service it starts anyway (launchd or
// systemd would only start it again, over and over; `start` checked before installing it), and Home says what's missing.
{
  const missing = (await doctor.checks(probes(), { requiredOnly: true })).filter(c => !c.ok);
  if (missing.length && !env.STAR_QUEST_SERVICE) {
    console.error(`${doctor.format(missing)}\n\nStar Quest didn't start: fix the ✗ lines, then run ${sq} again (${cliCommand('doctor')} checks everything).`);
    process.exit(1);
  }
  if (missing.length) console.error(`${doctor.format(missing)}\n(Starting anyway under the service; ${cliCommand('doctor')} checks everything.)`);
  await recommended();
}

const { startServer } = await import('./server/index.js');
const off = /^(0|false|off|no)$/i.test(env.BILLION ?? '');
// Set in the service's definition (server/service.js): launchd or systemd starts this server again when it stops,
// so Settings' Update only stops it (server/update-run.js). Taken out, so no agent's own server inherits it.
const underService = /^(launchd|systemd)$/.test(env.STAR_QUEST_SERVICE ?? '') ? env.STAR_QUEST_SERVICE : null;
delete env.STAR_QUEST_SERVICE;
// Set by Settings' Update (server/update-run.js) when it restarts Star Quest: the same token, so the open pages
// keep their cookie, and the commit it came from. Taken out of the environment, so no agent inherits the token.
// Under the service they come in a file update-run leaves just before it stops this server (takeHandoff).
let { STAR_QUEST_TOKEN: token, STAR_QUEST_UPDATED_FROM: updatedFrom } = env;
delete env.STAR_QUEST_TOKEN;
delete env.STAR_QUEST_UPDATED_FROM;
if (underService) {
  ({ token, updatedFrom } = service.takeHandoff(configDir));
  // Its log, kept to a size now and every hour
  const log = service.logPath(configDir);
  service.capLog(log);
  setInterval(() => service.capLog(log), 3600_000).unref();
}
let app;
try {
  app = await startServer({
    configDir,
    port,
    host: env.HOST || '127.0.0.1',
    billion: off ? false : {},
    token,
    updatedFrom,
    service: underService,
  });
} catch (err) {
  // One plain sentence for what a newcomer hits, not a stack trace
  if (err.code === 'EADDRINUSE') console.error(`Port ${port} is already in use: Star Quest may already be running (${cliCommand('status')} says), or start it on another port with PORT=${port + 1} ${sq}.`);
  else if (err.code === 'EACCES' && err.syscall === 'listen') console.error(`Star Quest isn't allowed to listen on port ${port}: start it on another port, for example PORT=7078 ${sq}.`);
  else if (/^HOST=/.test(err.message)) console.error(err.message);
  else throw err;
  process.exit(1);
}
console.log(`Star Quest: ${app.url}${off ? ' (Vega off)' : ''}`);
if (app.remote) console.log(`Remote (Tailscale): ${app.remote}/`);
const stop = () => app.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
