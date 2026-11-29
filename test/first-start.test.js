// The first `star-quest start`: the required checks stop it, and the recommended setup (gh, Voice in, Read aloud,
// agent-browser, remote access) is asked once, only in a terminal, installed on a yes (server/first-start.js, start.js).
// Everything is stubbed: no brew, gh, npm or download runs for real, and the config dir and HOME are throwaway folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { spawn as ptySpawn } from 'node-pty';
import { recommended, readState, CLAUDE_IN_CHROME_URL, TAILSCALE_URL } from '../server/first-start.js';

const START = fileURLToPath(new URL('../start.js', import.meta.url));
const tmp = p => mkdtempSync(join(tmpdir(), p));

// A ctx with nothing set up: has() answers from a set brew's stub adds to, run() records and answers from codes
function fakeCtx({ have = [], tty = true, service = false, platform = 'darwin', answers = {}, codes = {}, ready = {}, google = null, tailscale = '/usr/local/bin/tailscale', configDir = tmp('sq-first-') } = {}) {
  const on = new Set(have), calls = [], asked = [], out = [], setups = [];
  const ctx = {
    configDir, platform, tty, service,
    cmd: sub => `star-quest ${sub}`,
    log: s => out.push(s), err: s => out.push(s),
    ask: async q => { asked.push(q); const k = Object.keys(answers).find(k => q.includes(k)); return k ? answers[k] : 'n'; },
    has: c => on.has(c),
    run: async (cmd, args) => {
      calls.push([cmd, ...args].join(' '));
      const code = codes[[cmd, ...args].join(' ')] ?? 0;
      if (!code && cmd === 'brew') for (const f of args.slice(1)) on.add(f === 'whisper-cpp' ? 'whisper-cli' : f);
      if (!code && cmd === 'npm') on.add('agent-browser');
      return { code };
    },
    ghAuth: async () => !!ready.gh,
    google: async () => google,
    voiceTools: () => [!on.has('whisper-cli') && 'whisper-cpp', !on.has('ffmpeg') && 'ffmpeg'].filter(Boolean),
    voiceReady: () => !!ready.voice, readReady: () => !!ready.read, remoteReady: () => !!ready.remote,
    tailscale: () => tailscale, chrome: () => false,
    setupMic: async () => { setups.push('mic'); return 0; },
    setupRead: async () => { setups.push('read'); return 0; },
    setupRemote: async () => { setups.push('remote'); return 0; },
  };
  return { ctx, calls, asked, out, setups, text: () => out.join('\n'), done: () => rmSync(configDir, { recursive: true, force: true }) };
}
const ALL_YES = { 'GitHub CLI': 'y', 'Voice in': 'y', 'Read aloud': '', 'agent-browser': 'yes', 'Connect Gmail': 'y', 'Remote access': 'y' };
const asks = f => f.asked.map(q => q.match(/^Set up (.+?)\?/)?.[1] ?? q.split('?')[0]);

// Value: protects=a newcomer asked once, in their terminal, and never again on every start; fails_when=a start asks again after the answers are kept, or the answers aren't kept; why_new=new behaviour; seam=recommended() with a stub ctx; no_claim=the real readline
test('a first start in a terminal asks each item once, keeps the answers, and a later start asks nothing', async () => {
  const f = fakeCtx({ have: ['brew'], answers: ALL_YES });
  try {
    assert.equal(await recommended(f.ctx), 'asked');
    assert.deepEqual(asks(f), ['GitHub CLI (gh)', 'Voice in', 'Read aloud', 'agent-browser', 'Connect Gmail, Calendar and Drive so Vega can read mail and your calendar', 'Remote access (Tailscale)']);
    assert.ok(f.asked.every(q => q.endsWith('[Y/n] ')));
    assert.deepEqual(readState(f.ctx.configDir).answers, { gh: 'yes', voice: 'yes', read: 'yes', browser: 'yes', google: 'yes', remote: 'yes' });
    assert.match(f.text(), new RegExp(CLAUDE_IN_CHROME_URL.replace(/[.?]/g, '\\$&')), 'Claude in Chrome is mentioned');
    assert.match(f.text(), /Money: set it up from the Skills page/);

    const again = fakeCtx({ configDir: f.ctx.configDir, have: ['brew'], answers: ALL_YES });
    assert.equal(await recommended(again.ctx), 'quiet');
    assert.deepEqual([again.asked, again.calls, again.out], [[], [], []], 'a later start asks, runs and prints nothing');
    assert.ok(!f.asked.some(q => /Claude in Chrome|Money/.test(q)), 'Claude in Chrome and money are never asked');
  } finally { f.done(); }
});

// Value: protects=`star-quest setup` re-asking after a first answer of no; fails_when=setup is quiet once a start asked; why_new=new command; seam=recommended({ again }); no_claim=-
test('setup asks again, even after a start has asked', async () => {
  const f = fakeCtx();
  try {
    await recommended(f.ctx);
    assert.equal(f.asked.length, 6);
    assert.deepEqual(readState(f.ctx.configDir).answers.gh, 'no');
    const again = fakeCtx({ configDir: f.ctx.configDir, have: ['brew'], answers: { 'GitHub CLI': 'y' } });
    assert.equal(await recommended(again.ctx, { again: true }), 'asked');
    assert.equal(again.asked.length, 6);
    assert.deepEqual(again.calls, ['brew install gh', 'gh auth login']);
    assert.equal(readState(f.ctx.configDir).answers.gh, 'yes');
  } finally { f.done(); }
});

// Value: protects=the service's log and piped starts never blocking on a question; fails_when=it asks with no TTY or under launchd/systemd, or keeps "asked" so the first terminal start never asks; why_new=new behaviour; seam=recommended() with tty/service; no_claim=-
test('no TTY, or under the service: nothing is asked or installed, the list is printed, and a terminal start still asks later', async () => {
  for (const opts of [{ tty: false }, { tty: true, service: true }]) {
    const f = fakeCtx({ have: ['brew'], answers: ALL_YES, ...opts });
    try {
      assert.equal(await recommended(f.ctx), 'listed');
      assert.deepEqual([f.asked, f.calls], [[], []]);
      assert.match(f.text(), /Recommended, not set up yet \(star-quest setup in a terminal/);
      assert.match(f.text(), /· GitHub CLI \(gh\)[\s\S]*· Voice in[\s\S]*· Read aloud[\s\S]*· agent-browser[\s\S]*· Gmail, Calendar and Drive[\s\S]*· Remote access/);
      assert.ok(readState(f.ctx.configDir).listed && !readState(f.ctx.configDir).asked, 'listed once, not asked');
      const later = fakeCtx({ configDir: f.ctx.configDir, ...opts });
      assert.equal(await recommended(later.ctx), 'quiet', 'the list is printed once (the service restarts often)');
      const term = fakeCtx({ configDir: f.ctx.configDir });
      assert.equal(await recommended(term.ctx), 'asked', 'a terminal start still asks');
    } finally { f.done(); }
  }
  const f = fakeCtx({ tty: false, ready: { gh: true, voice: true, read: true, remote: true }, google: { Gmail: true, 'Google Calendar': true, 'Google Drive': true }, have: ['gh', 'agent-browser'] });
  try { await recommended(f.ctx); assert.deepEqual(f.out, [], 'everything set up: nothing to list'); } finally { f.done(); }
});

// Value: protects=installs only through Homebrew, visibly, and gh's sign-in left to the person; fails_when=the order changes, gh auth login runs before gh is installed, or the voice model download runs before whisper.cpp; why_new=new behaviour; seam=stub run/has; no_claim=brew's real output
test('a Mac with Homebrew: brew install for gh and voice, then gh auth login and the model download; agent-browser through npm; Google opens claude.ai', async () => {
  const f = fakeCtx({ have: ['brew', 'open'], answers: ALL_YES });
  try {
    await recommended(f.ctx);
    assert.deepEqual(f.calls, ['brew install gh', 'gh auth login', 'brew install whisper-cpp ffmpeg', 'npm install -g agent-browser', 'agent-browser install', 'open https://claude.ai/settings/connectors']);
    assert.match(f.text(), /click Connect next to Gmail, Google Calendar and Google Drive, and sign in with Google/);
    assert.deepEqual(f.setups, ['mic', 'read', 'remote']);
    assert.match(f.text(), /Skills page \(agent-browser, in Dev\)/);
  } finally { f.done(); }
});

// Value: protects=no install attempted without Homebrew, and never sudo; fails_when=brew or sudo is run, the command isn't printed, or the next item isn't asked; why_new=new behaviour; seam=stub run/has, platform; no_claim=apt/dnf package names beyond gh and ffmpeg
test('without Homebrew, or on Linux: the exact command is printed, nothing is run, and the next item is still asked', async () => {
  const mac = fakeCtx({ answers: { 'GitHub CLI': 'y', 'Voice in': 'y' } });
  try {
    await recommended(mac.ctx);
    assert.deepEqual(mac.calls, []);
    assert.match(mac.text(), /Homebrew isn't installed[^\n]*https:\/\/brew\.sh, then run brew install gh/);
    assert.match(mac.text(), /brew install whisper-cpp ffmpeg/);
    assert.equal(mac.asked.length, 6, 'every item still asked');
    assert.deepEqual(mac.setups, [], 'no model download without whisper.cpp');
  } finally { mac.done(); }
  const linux = fakeCtx({ platform: 'linux', have: ['brew'], answers: { 'GitHub CLI': 'y', 'Voice in': 'y' } });
  try {
    await recommended(linux.ctx);
    assert.deepEqual(linux.calls, [], 'not even brew, and never sudo');
    assert.match(linux.text(), /run it yourself: sudo apt install gh \(Debian, Ubuntu\) or sudo dnf install gh \(Fedora\)/);
    assert.match(linux.text(), /sudo apt install ffmpeg[^\n]*brew install whisper-cpp ffmpeg \(Homebrew on Linux, or build whisper\.cpp/);
  } finally { linux.done(); }
});

// Value: protects=one failure not ending the setup; fails_when=a failed brew stops the rest, prints a stack, or runs gh auth login anyway; why_new=new behaviour; seam=stub run codes; no_claim=-
test('a failure is one line, then the next item', async () => {
  const f = fakeCtx({ have: ['brew'], answers: ALL_YES, codes: { 'brew install gh': 1, 'npm install -g agent-browser': 1 } });
  try {
    await recommended(f.ctx);
    assert.deepEqual(f.calls, ['brew install gh', 'brew install whisper-cpp ffmpeg', 'npm install -g agent-browser'], 'no opener on the PATH: the link is printed');
    assert.match(f.text(), /Couldn't open the browser: open https:\/\/claude\.ai\/settings\/connectors yourself/);
    assert.equal(f.out.filter(l => l.startsWith('✗')).length, 2);
    assert.equal(f.out.filter(l => l.startsWith('!')).length, 1);
    assert.deepEqual(f.setups, ['mic', 'read', 'remote']);
  } finally { f.done(); }
});

// Value: protects=no question about something already set up, and no attempt to install Tailscale's app; fails_when=a ready item is asked, or Tailscale missing is asked instead of linked; why_new=new behaviour; seam=ready stubs, tailscale() null; no_claim=-
test('what is set up already is skipped; Tailscale not installed is a link, not a question', async () => {
  const f = fakeCtx({ have: ['gh', 'brew'], ready: { gh: true, read: true }, google: { Gmail: true, 'Google Calendar': true, 'Google Drive': true }, tailscale: null, answers: ALL_YES });
  try {
    await recommended(f.ctx);
    assert.deepEqual(asks(f), ['Voice in', 'agent-browser']);
    assert.match(f.text(), new RegExp(`Tailscale isn't installed[^\\n]*laptop, phone, tablet[^\\n]*${TAILSCALE_URL}, then run star-quest remote`));
    assert.equal(readState(f.ctx.configDir).answers.remote, 'not installed');
    assert.ok(!f.setups.includes('remote'));
  } finally { f.done(); }
});

// --- start.js itself, with stub commands on a PATH of their own ---

function fakeBin(scripts) {
  const dir = tmp('sq-first-bin-');
  for (const [name, body] of Object.entries(scripts)) { writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(join(dir, name), 0o755); }
  return dir;
}
// Claude Code installed and signed in, and git: the required checks pass (claude mcp list lists no Google connector)
const REQUIRED = { git: 'exit 0', claude: `case "$1 $2" in "auth status") echo '{"loggedIn":true,"authMethod":"claude.ai"}';; "mcp list") echo "No MCP servers configured.";; esac` };
const cleanEnv = extra => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(STAR_QUEST_|CLAUDE|PORT$|HOST$)/.test(k)));
  return { ...env, ...extra };
};

// Value: protects=a computer missing Claude Code never getting a server or a service that can't work; fails_when=a bare run starts anyway, or start installs the service, or either exits 0; why_new=the bare run used to start anyway; seam=start.js with a PATH holding only git; no_claim=the Node check (start.js exits before any import on an old Node, checked by hand)
test('required missing: a bare run and start both stop with the fix and exit 1, asking nothing and installing nothing', () => {
  const bin = fakeBin({ git: 'exit 0' }), home = tmp('sq-first-home-'), dir = join(home, '.star-quest');
  try {
    for (const args of [[], ['start']]) {
      const r = spawnSync(process.execPath, [START, ...args], { env: cleanEnv({ PATH: bin, HOME: home, STAR_QUEST_DIR: dir, PORT: '7193', STAR_QUEST_LABEL: 'com.star-quest.first-test' }), encoding: 'utf8', timeout: 20_000 });
      assert.equal(r.status, 1, `${args[0] || 'bare'}: ${r.stderr}`);
      assert.match(r.stderr, /✗ Claude Code \(claude\) isn't on the PATH[^\n]*https:\/\/claude\.com\/claude-code/);
      assert.match(r.stderr, args.length ? /The service wasn't installed/ : /Star Quest didn't start: fix the ✗ lines/);
      assert.doesNotMatch(r.stdout, /Star Quest: http|Recommended/);
    }
    assert.equal(existsSync(join(dir, 'setup.json')), false);
    assert.equal(existsSync(join(home, 'Library', 'LaunchAgents')), false, 'no service file');
  } finally { rmSync(bin, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

// Value: protects=a piped `setup` never hanging on a question; fails_when=it waits on stdin or writes answers; why_new=new command; seam=start.js setup with pipes; no_claim=-
test('setup with no terminal lists what is not set up, says it needs a terminal and exits 1; with Claude Code missing it stops first', () => {
  const bin = fakeBin({ gh: 'exit 1', ...REQUIRED }), home = tmp('sq-first-home-'), dir = join(home, '.star-quest');
  try {
    const r = spawnSync(process.execPath, [START, 'setup'], { env: cleanEnv({ PATH: `${bin}:/usr/bin:/bin`, HOME: home, STAR_QUEST_DIR: dir }), input: 'y\ny\ny\ny\ny\n', encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /Recommended, not set up yet[\s\S]*· GitHub CLI \(gh\)/);
    assert.match(r.stderr, /Nothing was set up: run npm start -- setup in a terminal|Nothing was set up: run star-quest setup in a terminal/);
    assert.doesNotMatch(r.stdout, /\[Y\/n\]/);
    assert.equal(existsSync(join(dir, 'setup.json')), false);
    const none = fakeBin({ git: 'exit 0' });
    const r2 = spawnSync(process.execPath, [START, 'setup'], { env: cleanEnv({ PATH: none, HOME: home, STAR_QUEST_DIR: dir }), encoding: 'utf8', timeout: 20_000 });
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /✗ Claude Code \(claude\) isn't on the PATH[\s\S]*Fix the ✗ lines first/);
    assert.doesNotMatch(r2.stdout, /Recommended/);
    rmSync(none, { recursive: true, force: true });
  } finally { rmSync(bin, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

// Drives start.js in a real pseudo-terminal, answering each question by what it asks: resolves { out, code }
export function inTerminal(args, env, answer, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const t = ptySpawn(process.execPath, [START, ...args], { env, cols: 120, rows: 40, cwd: env.HOME });
    let out = '', seen = 0;
    const timer = setTimeout(() => { t.kill(); reject(new Error(`timed out:\n${out}`)); }, timeoutMs);
    t.onData(d => {
      out += d;
      const asks = out.match(/\[Y\/n\] /g)?.length ?? 0;
      if (asks > seen) { seen = asks; const q = out.slice(0, out.lastIndexOf('[Y/n] ')).split('\n').pop().replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''); t.write(`${answer(q)}\r`); }
    });
    t.onExit(({ exitCode }) => { clearTimeout(timer); resolve({ out: out.replace(/\r/g, ''), code: exitCode }); });
  });
}

// Value: protects=gh auth login talking to the person in their own terminal, with Star Quest never seeing their credentials; fails_when=gh runs with pipes (no TTY), or brew's output is hidden; why_new=new behaviour; seam=start.js setup in node-pty with stub brew and gh; no_claim=the real gh's prompts
test('in a terminal: brew installs gh with its output showing, and gh auth login gets the terminal', async () => {
  const bin = fakeBin({
    ...REQUIRED,
    brew: `echo "==> brew $*"\nif [ "$2" = gh ]; then printf '#!/bin/sh\\nif [ "$1 $2" = "auth login" ]; then if [ -t 0 ] && [ -t 1 ]; then echo "gh auth login: on the terminal"; else echo "gh auth login: no terminal"; fi; exit 0; fi\\nexit 1\\n' > "$(dirname "$0")/gh"; chmod +x "$(dirname "$0")/gh"; fi`,
  });
  const home = tmp('sq-first-home-'), dir = join(home, '.star-quest');
  try {
    const { out, code } = await inTerminal(['setup'], cleanEnv({ PATH: `${bin}:/usr/bin:/bin`, HOME: home, STAR_QUEST_DIR: dir, TERM: 'xterm' }), q => (/^Set up GitHub CLI/.test(q) ? 'y' : 'n'));
    assert.equal(code, 0, out);
    assert.match(out, /Installing gh: brew install gh\n==> brew install gh\n/);
    assert.match(out, /gh auth login: on the terminal/);
    assert.equal(JSON.parse(readFileSync(join(dir, 'setup.json'), 'utf8')).answers.gh, 'yes');
  } finally { rmSync(bin, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});

// Value: protects=Google connectors read from `claude mcp list` without ever touching a credential, and a slow or failed list said as "couldn't check"; fails_when=a failure reads as missing, a connector needing auth reads as connected, or a fully connected setup is asked again; why_new=new; seam=parseGoogle, doctor probes, recommended() google stub; no_claim=claude mcp list's exact wording beyond the lines quoted
test('Google connectors: parsed from claude mcp list, couldn\'t check on a failure, and skipped when all three are connected', async () => {
  const { parseGoogle } = await import('../server/connectors.js');
  assert.deepEqual(parseGoogle([
    'Checking MCP server health…', '',
    'claude.ai Gmail: https://gmail.mcp.example/mcp - ✔ Connected',
    'claude.ai Google Calendar: https://calendar.mcp.example/mcp - ! Needs authentication',
    'easel: node /x/easel.js - ✔ Connected',
  ].join('\n')), { Gmail: true, 'Google Calendar': false, 'Google Drive': false });
  const { checks, format } = await import('../server/doctor.js');
  const good = { node: '22.13.0', has: () => true, pty: async () => null, claude: async () => null, ghAuth: async () => true, tailscale: async () => true, chrome: () => true, port: 7177, live: async () => null, serviceInstalled: () => false };
  assert.match(format(await checks({ ...good, google: async () => null })), /· Couldn't check the Google connectors \(claude mcp list failed or took too long\)/);
  assert.match(format(await checks({ ...good, google: async () => ({ Gmail: true, 'Google Calendar': false, 'Google Drive': false }) })), /· Google connectors: Gmail connected; Google Calendar, Google Drive not\. [^\n]*https:\/\/claude\.ai\/settings\/connectors/);
  assert.match(format(await checks({ ...good, google: async () => ({ Gmail: true, 'Google Calendar': true, 'Google Drive': true }) })), /✓ Google connectors are connected: Gmail, Google Calendar, Google Drive/);
  assert.match(format(await checks({ ...good, tailscale: async () => false })), /Tailscale isn't installed: only needed for remote access, to open Star Quest from your other devices \(laptop, phone, tablet\)/);
  const partial = fakeCtx({ google: { Gmail: true, 'Google Calendar': true, 'Google Drive': false } });
  try { await recommended(partial.ctx); assert.ok(partial.asked.some(q => q.startsWith('Connect Gmail')), 'one missing: asked'); } finally { partial.done(); }
});

// Value: protects=Ctrl-C meaning stop, and a setup cut short asking the rest next time; fails_when=Ctrl-C answers no and the start goes on, a typo installs software, or `asked` is kept before every item was asked; why_new=review findings; seam=recommended() with an ask that rejects; no_claim=readline's own Ctrl-C handling (checked in a pseudo-terminal by the reviewer)
test('Ctrl-C stops the asking and keeps it unasked; anything but y or n is asked again', async () => {
  const f = fakeCtx({ have: ['brew'] });
  let n = 0;
  f.ctx.ask = async q => { f.asked.push(q); if (++n === 1) return 'y'; const e = new Error('Aborted with Ctrl+C'); e.name = 'AbortError'; throw e; };
  try {
    assert.equal(await recommended(f.ctx), 'quit');
    assert.deepEqual(f.calls, ['brew install gh', 'gh auth login'], 'only what was said yes to');
    const st = readState(f.ctx.configDir);
    assert.equal(st.asked, undefined, 'not marked asked');
    assert.deepEqual(st.answers, { gh: 'yes' });
    assert.match(f.text(), /Stopped\. star-quest setup asks again\./);
    const next = fakeCtx({ configDir: f.ctx.configDir, have: ['brew', 'gh'], ready: { gh: true } });
    assert.equal(await recommended(next.ctx), 'asked', 'the next start asks the rest');
    assert.equal(next.asked.length, 5);
  } finally { f.done(); }
  const g = fakeCtx({ have: ['brew'] });
  const replies = ['skip', 'later', 'no', 'n', 'n', 'n', 'n', 'n'];
  g.ctx.ask = async q => { g.asked.push(q); return replies.shift(); };
  try {
    await recommended(g.ctx);
    assert.deepEqual(g.calls, [], 'a word that isn\'t yes installs nothing');
    assert.equal(g.out.filter(l => l === 'Please answer y or n.').length, 2);
  } finally { g.done(); }
});
