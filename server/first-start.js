// The first `star-quest start` (or bare `star-quest`) in a terminal: the recommended setup, each item asked yes/no once,
// and `star-quest setup` to be asked again. start.js runs the required checks (server/doctor.js) before this, and stops
// when one fails, so nothing here runs on a computer Star Quest can't work on.
//   gh             brew install gh, then `gh auth login` in this terminal: the person signs in themselves
//   Voice in       brew install whisper-cpp ffmpeg, then the whisper model download (server/voice-setup.js, which asks first)
//   Read aloud     nothing to install: the Kokoro download (server/voice-setup.js, which asks first)
//   agent-browser  npm install -g agent-browser, then `agent-browser install` (its own Chrome); its skill is the Skills page's
//   Google         Gmail, Calendar and Drive: claude.ai connectors (server/connectors.js), so a yes opens claude.ai's
//                  Connectors page in the browser and says what to click; Google's sign-in is the person's, there
//   remote access  Tailscale's app isn't installed for anyone: when it's there, `remote` (server/remote-setup.js) is offered,
//                  otherwise the download link is printed
// Mentioned only, never asked: Claude in Chrome (an extension the person connects themselves) and money (the Skills page).
// Installs run only on macOS with Homebrew, with their output showing. Without Homebrew, or on Linux (where they'd need
// sudo), the exact command is printed instead and the next item asked: sudo is never run. A failure is one line, then on.
// Asked only with a person at the keyboard: stdin and stdout TTYs, and not under the login service (STAR_QUEST_SERVICE).
// Otherwise the items not set up yet are listed, once. The answers are kept in the config dir's setup.json
// ({ asked, answers, listed }); once `asked` is there a start asks nothing. Everything that touches the machine goes
// through ctx, so the tests stub brew, gh, npm and the setups.
import { spawn, execFile } from 'child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createInterface } from 'readline/promises';
import { cliCommand } from './install.js';
import { onPath } from './env.js';
import { WHISPER_NAMES, commandPath, whisperSetup } from './voice.js';
import { kokoroSetup } from './tts.js';
import { remoteAccess, tailscaleBin } from './remote.js';
import { CONNECTORS_URL, GOOGLE, googleConnectors } from './connectors.js';

export const STATE_FILE = 'setup.json';
export const TAILSCALE_URL = 'https://tailscale.com/download';
export const CLAUDE_IN_CHROME_URL = 'https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn';
const CHROMES = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

// What each Homebrew formula is called by apt and dnf; null: neither has it
const LINUX = { gh: 'gh', ffmpeg: 'ffmpeg', 'whisper-cpp': null };

export function readState(configDir) {
  try { const s = JSON.parse(readFileSync(join(configDir, STATE_FILE), 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; }
}
export function writeState(configDir, state) {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const file = join(configDir, STATE_FILE);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 1)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

// Homebrew formulas installed on a Mac with Homebrew. true when they are; otherwise it has said what to run
async function install(ctx, pkgs, why) {
  const brew = `brew install ${pkgs.join(' ')}`;
  if (ctx.platform === 'darwin') {
    if (!ctx.has('brew')) { ctx.err(`! Homebrew isn't installed, so ${why} wasn't installed: get Homebrew from https://brew.sh, then run ${brew}`); return false; }
    ctx.log(`Installing ${pkgs.join(' and ')}: ${brew}`);
    const r = await ctx.run('brew', ['install', ...pkgs]);
    if (r.code) { ctx.err(`✗ ${brew} failed (see above). Run it yourself, then ${ctx.cmd('setup')}.`); return false; }
    return true;
  }
  const apt = pkgs.filter(p => LINUX[p]), none = pkgs.filter(p => !LINUX[p]);
  const ways = [];
  if (apt.length) ways.push(`sudo apt install ${apt.map(p => LINUX[p]).join(' ')} (Debian, Ubuntu) or sudo dnf install ${apt.map(p => LINUX[p]).join(' ')} (Fedora)`);
  if (none.length) ways.push(`${brew} (Homebrew on Linux${none.includes('whisper-cpp') ? ', or build whisper.cpp from https://github.com/ggml-org/whisper.cpp' : ''})`);
  ctx.err(`! Installing ${why} needs sudo here, so run it yourself: ${ways.join('; ')}. Then ${ctx.cmd('setup')}.`);
  return false;
}

// The recommended items, in the order they're asked. ready: set up already (skipped). setup: what a yes does
export const ITEMS = [
  {
    key: 'gh', name: 'GitHub CLI (gh)', why: 'so quests can end in a pull request; you sign in to GitHub yourself',
    ready: async ctx => ctx.has('gh') && await ctx.ghAuth(),
    async setup(ctx) {
      if (!ctx.has('gh') && !(await install(ctx, ['gh'], 'the GitHub CLI'))) return;
      if (!ctx.has('gh')) { ctx.err(`✗ gh still isn't on the PATH after installing it: open a new terminal, then run gh auth login.`); return; }
      ctx.log('Signing in to GitHub: gh auth login runs here, and you answer it yourself.');
      const r = await ctx.run('gh', ['auth', 'login']);
      if (r.code) ctx.err('✗ gh auth login didn\'t finish: run gh auth login yourself when you\'re ready.');
    },
  },
  {
    key: 'voice', name: 'Voice in', why: 'talk to Vega from Home\'s mic; whisper.cpp and ffmpeg transcribe on this computer (without them, no mic)',
    ready: async ctx => ctx.voiceReady(),
    async setup(ctx) {
      const missing = ctx.voiceTools();
      if (missing.length && !(await install(ctx, missing, 'whisper.cpp and ffmpeg'))) return;
      if (ctx.voiceTools().length) { ctx.err(`✗ whisper.cpp or ffmpeg still isn't on the PATH: open a new terminal, then ${ctx.cmd('voice --mic')}.`); return; }
      await ctx.setupMic();
    },
  },
  {
    key: 'read', name: 'Read aloud', why: 'Vega\'s lines spoken on this computer by the Kokoro voice model (without it, no Read); nothing to install',
    ready: async ctx => ctx.readReady(),
    setup: async ctx => { await ctx.setupRead(); },
  },
  {
    key: 'browser', name: 'agent-browser', why: 'so Vega and the workers can drive a browser: page checks, screenshots, web tasks',
    ready: async ctx => ctx.has('agent-browser'),
    async setup(ctx) {
      ctx.log('Installing agent-browser: npm install -g agent-browser');
      const r = await ctx.run('npm', ['install', '-g', 'agent-browser']);
      if (r.code) { ctx.err('✗ npm install -g agent-browser failed (see above; a permissions error means npm\'s global folder needs fixing: https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally). Then run agent-browser install.'); return; }
      ctx.log('Fetching its Chrome: agent-browser install');
      const c = await ctx.run('agent-browser', ['install']);
      if (c.code) { ctx.err('✗ agent-browser install failed (see above): run it yourself later.'); return; }
      ctx.log('✓ agent-browser is installed. Add its skill on the Skills page (agent-browser, in Dev), so Vega knows how to use it.');
    },
  },
  {
    key: 'google', name: 'Gmail, Calendar and Drive', why: 'so Vega can read mail and your calendar',
    question: 'Connect Gmail, Calendar and Drive so Vega can read mail and your calendar?',
    // All three connected already: skipped. Couldn't check: asked
    ready: async ctx => { const g = await ctx.google(); return !!g && GOOGLE.every(k => g[k]); },
    async setup(ctx) {
      const opener = ctx.platform === 'darwin' ? 'open' : 'xdg-open';
      ctx.log(`Opening ${CONNECTORS_URL} in your browser.`);
      const r = ctx.has(opener) ? await ctx.run(opener, [CONNECTORS_URL]) : { code: 127 };
      if (r.code) ctx.err(`! Couldn't open the browser: open ${CONNECTORS_URL} yourself.`);
      ctx.log('There, click Connect next to Gmail, Google Calendar and Google Drive, and sign in with Google in the window it opens. Vega gets them the next time it starts.');
    },
  },
  {
    key: 'remote', name: 'Remote access (Tailscale)', why: 'open Star Quest from your other devices (laptop, phone, tablet) over your tailnet',
    ready: async ctx => ctx.remoteReady(),
    // Not installed: never asked, the link printed instead (on a Mac it's an app, so nothing tries to install it)
    absent: ctx => !ctx.tailscale(),
    setup: async ctx => { await ctx.setupRemote(); },
  },
];

const absentLine = ctx => `· Remote access: Tailscale isn't installed. To open Star Quest from your other devices (laptop, phone, tablet) over your tailnet, get it from ${TAILSCALE_URL}, then run ${ctx.cmd('remote')}.`;

// The mentions: never asked, never installed
function mentions(ctx) {
  ctx.log(`· Optional: Claude in Chrome, the browser extension, lets Vega work in your own signed-in Chrome${ctx.chrome() ? '' : ' (it needs Google Chrome)'}. You connect it yourself: ${CLAUDE_IN_CHROME_URL}`);
  ctx.log('· Money: set it up from the Skills page in Star Quest (Finance).');
}

// The items not set up yet
async function pending(ctx) {
  const out = [];
  for (const item of ITEMS) if (!(await item.ready(ctx).catch(() => false))) out.push(item);
  return out;
}

// Asked nothing: what's not set up yet, one line each
async function list(ctx, items) {
  if (!items.length) return;
  ctx.log(`Recommended, not set up yet (${ctx.cmd('setup')} in a terminal sets them up):`);
  for (const item of items) ctx.log(item.absent?.(ctx) ? absentLine(ctx) : `· ${item.name}: ${item.why}`);
  mentions(ctx);
}

// A yes or a no; anything else is asked again. null: the person quit (Ctrl-C, or the terminal closed)
async function yesNo(ctx, q) {
  for (;;) {
    let a;
    try { a = String(await ctx.ask(`${q} [Y/n] `)).trim().toLowerCase(); } catch { return null; }
    if (a === '' || a === 'y' || a === 'yes') return true;
    if (a === 'n' || a === 'no') return false;
    ctx.log('Please answer y or n.');
  }
}

// The login service started this one (the service definition sets it: server/service.js)
export const underService = (env = process.env) => /^(launchd|systemd)$/.test(env.STAR_QUEST_SERVICE ?? '');

// ctx: { configDir, platform, tty, service, cmd(sub), ask(q), log, err, has(cmd), run(cmd, args) -> { code } with the
// terminal, ghAuth(), google() -> { Gmail: bool, … } | null, voiceTools() -> [formulas missing], voiceReady(), readReady(),
// remoteReady(), tailscale(), chrome(), setupMic(), setupRead(), setupRemote() }. again: `star-quest setup`, which asks
// even when a start already has. The answers are kept as they come, but `asked` only once every item has been asked, so
// a setup cut short asks the rest next time. The list (no TTY, or the service) is printed once (`listed`): the probes
// behind it (gh auth status, claude mcp list) take seconds, and the service restarts often.
// Resolves 'asked' | 'listed' | 'quiet' | 'quit' (Ctrl-C at a question: the caller stops)
export async function recommended(ctx, { again = false } = {}) {
  const state = readState(ctx.configDir);
  const interactive = ctx.tty && !ctx.service;
  if (!again && (state.asked || (!interactive && state.listed))) return 'quiet';
  if (interactive) ctx.log('Checking what\'s set up already…');
  const items = await pending(ctx);
  if (!interactive) {
    await list(ctx, items);
    if (!again) writeState(ctx.configDir, { ...state, listed: new Date().toISOString() });
    return 'listed';
  }
  const answers = { ...(state.answers || {}) };
  const save = (asked = state.asked) => writeState(ctx.configDir, { ...state, ...(asked ? { asked } : {}), answers });
  if (!items.length) ctx.log('✓ The recommended setup is done: gh, Voice in, Read aloud, agent-browser, the Google connectors and remote access.');
  else ctx.log(`Recommended setup. Each is optional; ${ctx.cmd('setup')} asks again later.`);
  for (const item of items) {
    ctx.log('');
    if (item.absent?.(ctx)) { ctx.log(absentLine(ctx)); answers[item.key] = 'not installed'; save(); continue; }
    const yes = await yesNo(ctx, item.question ?? `Set up ${item.name}? ${item.why[0].toUpperCase()}${item.why.slice(1)}.`);
    if (yes === null) { ctx.log(''); ctx.err(`Stopped. ${ctx.cmd('setup')} asks again.`); return 'quit'; }
    answers[item.key] = yes ? 'yes' : 'no';
    save();
    if (!yes) continue;
    try { await item.setup(ctx); } catch (err) { ctx.err(`✗ ${item.name} couldn't be set up: ${err.message}`); }
  }
  save(new Date().toISOString());
  ctx.log('');
  mentions(ctx);
  ctx.log('');
  return 'asked';
}

// The real machine. The setups (and their downloads) are imported only when a yes needs them
export function defaultCtx({ configDir, port, env = process.env }) {
  const service = underService(env);
  return {
    configDir, platform: process.platform, service, env,
    tty: !!(process.stdin.isTTY && process.stdout.isTTY),
    cmd: sub => cliCommand(sub),
    log: s => console.log(s), err: s => console.error(s),
    // Ctrl-C or a closed terminal rejects (AbortError, or the close below), which stops the asking
    async ask(q) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try { return await Promise.race([rl.question(q), new Promise((_, no) => rl.once('close', () => no(new Error('closed'))))]); } finally { rl.close(); }
    },
    has: cmd => onPath(cmd, env.PATH),
    // The terminal itself: brew's output shows, and gh auth login talks to the person, not to Star Quest
    run: (cmd, args) => new Promise(ok => {
      const child = spawn(cmd, args, { stdio: 'inherit', env });
      child.on('error', () => ok({ code: 127 }));
      child.on('close', code => ok({ code: code ?? 1 }));
    }),
    google: () => googleConnectors({ env }),
    ghAuth: () => new Promise(ok => execFile('gh', ['auth', 'status'], { env, timeout: 10_000 }, err => ok(!err))),
    voiceTools: () => [!WHISPER_NAMES.some(n => commandPath(n, env)) && 'whisper-cpp', !commandPath('ffmpeg', env) && 'ffmpeg'].filter(Boolean),
    voiceReady: () => !whisperSetup({ configDir, env }).missing,
    readReady: () => !kokoroSetup({ configDir }).missing,
    remoteReady: () => { const r = remoteAccess(configDir)(); return !!(r.origins.length && r.token); },
    tailscale: () => tailscaleBin(env),
    chrome: () => [env.CHROME, ...CHROMES].some(p => p && existsSync(p)),
    async setupMic() { const v = await import('./voice-setup.js'); return v.setupMic(v.defaultCtx({ configDir })); },
    async setupRead() { const v = await import('./voice-setup.js'); return v.setupRead(v.defaultCtx({ configDir })); },
    async setupRemote() { const r = await import('./remote-setup.js'); return r.setupRemote(r.defaultCtx({ configDir, port, env })); },
  };
}
