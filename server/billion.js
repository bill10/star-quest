// Vega: a long-running Claude Code session in a pty, the one agent the
// user talks to. Ported from Agent 007 (server/billion.js, server/pty.js,
// server/messages.js), cut down to what Home needs: its folder and charter, the
// spawn, a delivery queue that types the user's words into its terminal when
// it is at rest, and whether it is working.
import { spawn } from 'node-pty';
import { randomUUID } from 'crypto';
import { execFile, execFileSync } from 'child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { COLS, ROWS, createScreen, detectDialog } from './screen.js';
import { agentEnv, onPath, thirdPartyAuth } from './env.js';
import { pretrust } from './claude-trust.js';
import { guardSettings, mergeSettings } from './guard.js';
import { vegaHookSettings } from './vega-hook.js';
import { createWaiting } from './asks.js';
import { financeInstalled } from './money/import.js';
import { syncFinanceSkill } from './money/skill.js';
import { REASON_RESTART, REASON_SETUP } from './reasons.js';
import { whisperSetup } from './voice.js';
import { kokoroSetup } from './tts.js';
import { deskSizeCheck } from './desk-size.js';

const CHARTER = fileURLToPath(new URL('../templates/billion/charter.md', import.meta.url));
const USER_RULES = fileURLToPath(new URL('../templates/billion/rules.md', import.meta.url));
const USER_NOTES = fileURLToPath(new URL('../templates/billion/user.md', import.meta.url));
// The templates as they were when they said "owner": replaced on start while still untouched
export const OLD_RULES = "# Billion\n\n@CHARTER.md\n\n## Owner's rules\n\nThe owner's settings and instructions. They take precedence over the charter\nabove wherever the two differ. Change this section only when the owner asks;\nthe charter itself is Star Quest's and is rewritten on every start.\n";
export const OLD_NOTES = "# The owner\n\n<!-- Written by Star Quest once. Not loaded on its own: Billion reads it at\n     the start of its work. -->\n\n## Mission\n\nWhat the owner wants Star Quest for, in their own words. Billion never edits\nthis section unless the owner asks.\n\n_(not written yet)_\n\n## What we know\n\nBillion's to keep: the owner's projects and their repos, people, numbers,\nlessons. An index, a line or two each, pointing at where the details live.\n";
// ...and as they were while the character was called Billion (renamed Vega 11/19): an untouched copy gets the new name
export const BILLION_RULES = "# Billion\n\n@CHARTER.md\n\n## User's rules\n\nThe user's settings and instructions. They take precedence over the charter\nabove wherever the two differ. Change this section only when the user asks;\nthe charter itself is Star Quest's and is rewritten on every start.\n"
export const BILLION_NOTES = "# The user\n\nName: _(not asked yet)_\n\n<!-- Written by Star Quest once. Not loaded on its own: Billion reads it at\n     the start of its work. -->\n\n## Mission\n\nWhat the user wants Star Quest for, in their own words. Billion never edits\nthis section unless the user asks.\n\n_(not written yet)_\n\n## What we know\n\nBillion's to keep: the user's projects and their repos, people, numbers,\nlessons. An index, a line or two each, pointing at where the details live.\n"
export const MCP_SERVER_NAME = 'star-quest';
const SUBMIT_DELAY_MS = 150;   // between the paste and its Enter
const PASTE_CHUNK_CHARS = 200;
const PASTE_GAP_MS = 10;
const TRUST_WINDOW_MS = 60_000;
// ponytail: a quiet window, not composer detection (Claude Code doesn't say whether its input box is empty),
// as Agent 007's USER_TYPING_HOLD_MS: someone who stops mid-line for 30 s gets a queued turn after what they typed.
export const TYPING_HOLD_MS = 30_000;
// A turn the hooks opened and no Stop closed (an Esc, an API error): closed once the screen has said for this
// long that it isn't working (no "esc to interrupt"), or, after an interruption, once quiet for idleMs.
export const STALE_TURN_MS = 5 * 60_000;
export const HOOK_EVENTS = { UserPromptSubmit: 'turn-start', Stop: 'turn-end' };
// A dialog that left the screen this long ago is gone: a repaint can blank it for a frame or two
export const DIALOG_GONE_MS = 400;
export const DIALOG_KEY_GAP_MS = 120; // between an answer's keys: an arrow, then Enter, each its own read

// Claude Code's auto-compact offer ("We recommend compacting earlier", 2.1.3xx) stops a session mid-turn on a
// dialog. Claude Code doesn't make the offer when the auto-compact window comes from a settings file other
// than the user's own (its offer code's "other_settings_file" block), so Vega's --settings sets it:
// "auto", the window Claude Code tunes for the model, which is what Vega ran with before the offer.
export const AUTO_COMPACT_WINDOW = 'auto';

export const HOOK_CONFIG = 'billion-hook.json', HOOK_SPOOL = 'hook-spool';

// Claude Code's own word on its turns: hooks on UserPromptSubmit, PreToolUse, PostToolUse, Stop and Notification that hand each
// payload to the server (server/vega-hook.js: POST /billion-hook with the hooks' own token, read from config, a 0600
// file in the mcp folder; spooled when the server is down). Loaded with --settings, so nothing is written into
// Vega's folder and no project trust dialog comes of it. UserPromptSubmit and Stop open and close the turn
// (HOOK_EVENTS); server/turns.js reads all four for Home's status and reply. A Notification hook says when it waits on a
// question (server/asks.js), for the dialogs the screen's patterns miss.
export function hookSettings({ config, spool, node }) {
  return { autoCompactWindow: AUTO_COMPACT_WINDOW, ...vegaHookSettings({ config, spool, node }) };
}

// As Agent 007's lib/helpers.js: escape sequences out, and only text that says
// something counts as output (a spinner tick or a rule of box-drawing does not).
export const stripAnsi = s => s.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1b\].*?(?:\x07|\x1b\\)/g, '').replace(/\x1bP.*?\x1b\\/g, '').replace(/\x1b[=>()]/g, '');
const TRIVIAL_RE = /^[\s.·•⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣾⣽⣻⢿⡿⣟⣯⣷─━▏▎▍▌▋▊▉█░▒▓⬡◐◑◒◓|\\/\-*>]+$/;
export const isRealOutput = t => t.length > 3 && !TRIVIAL_RE.test(t) && !/^[\d;]*[a-zA-Z]$/.test(t);

// Claude Code's first run in a folder asks whether to trust it, with "No, exit"
// highlighted. Vega's folder is Star Quest's own, so the server answers:
// Enter on "Yes", Ctrl-N off "No" (an arrow key starts with ESC, which exits),
// numbered ("❯ 1. Yes, …") or not.
// From Agent 007's trustDialogKey.
export function trustDialogKey(screen) {
  if (!/Yes,\s*I\s*trust\s*this\s*folder/i.test(screen) || !/No,\s*exit/.test(screen)) return null;
  const at = screen.lastIndexOf('❯');
  if (at === -1) return null;
  const selected = screen.slice(at + 1);
  if (/^\s*(?:\d+\.\s*)?Yes,\s*I\s*trust\s*this\s*folder/i.test(selected)) return '\r';
  if (/^\s*(?:\d+\.\s*)?No,\s*exit/.test(selected)) return '\x0e';
  return null;
}

// A pty's output handler that answers the trust dialog for a folder Star Quest made, in the first
// minute only. It answers once the screen has been still for quietMs: a key pressed while the dialog
// is still mounting is undone when it finishes (seen on Claude Code 2.x: Ctrl-N then Enter at 230ms
// left "No, exit" selected), and the agent waits there for ever.
export function trustAnswerer(pty, { windowMs = TRUST_WINDOW_MS, quietMs = 700 } = {}) {
  const startedAt = Date.now();
  let screen = '', done = false, timer = null;
  return data => {
    if (done || Date.now() - startedAt > windowMs) return;
    screen = (screen + stripAnsi(data)).slice(-8000);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const key = trustDialogKey(screen);
      if (!key || done) return;
      screen = '';
      done = key === '\r'; // Enter answers it for good: after that the screen is the agent's
      try { pty.write(key); } catch {}
    }, quietMs);
    timer.unref?.();
  };
}

// Vega's folder: its charter, rewritten on every start so a new version of
// Star Quest reaches it; CLAUDE.md, the user's rules, and USER.md, what Vega
// knows about the user, written once. The folder is a git repo, so Vega's
// memory has a history.
export function ensureBillionDir(dir) {
  mkdirSync(dir, { recursive: true });
  const created = !existsSync(join(dir, 'CLAUDE.md'));
  copyFileSync(CHARTER, join(dir, 'CHARTER.md'));
  if (created) copyFileSync(USER_RULES, join(dir, 'CLAUDE.md'));
  if (!existsSync(join(dir, 'USER.md'))) copyFileSync(USER_NOTES, join(dir, 'USER.md'));
  // A desk written before "owner" became "user", or before Billion became Vega: a file still exactly as
  // Star Quest wrote it gets the new text (left for Vega to commit); one anyone has touched is theirs.
  for (const [name, from, olds] of [['CLAUDE.md', USER_RULES, [OLD_RULES, BILLION_RULES]], ['USER.md', USER_NOTES, [OLD_NOTES, BILLION_NOTES]]]) {
    try { if (olds.includes(readFileSync(join(dir, name), 'utf8'))) copyFileSync(from, join(dir, name)); } catch {}
  }
  initDeskRepo(dir);
  return { created };
}

// A folder that has no repo gets one, with what's there as its first commit. One that has a repo
// is Vega's to commit to: Star Quest never writes its history. Without git, Vega works on.
let gitWarned = false;
export function initDeskRepo(dir) {
  if (existsSync(join(dir, '.git'))) return;
  // A server started from a git hook inherits GIT_DIR and friends, which would point this at that repo
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR|PREFIX)$/.test(k)));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: 'pipe' });
  const commit = ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', "Vega's desk, set up by Star Quest"];
  try {
    git('init', '-q');
    if (!existsSync(join(dir, '.gitignore'))) writeFileSync(join(dir, '.gitignore'), '.DS_Store\n*.tmp\nscratch/\n');
    git('add', '-A');
    try { git(...commit); } // the user's git identity when they have one, Star Quest's when not
    catch { git('-c', 'user.name=Star Quest', '-c', 'user.email=star-quest@localhost', ...commit); }
  } catch (e) {
    if (!gitWarned) console.warn(`Vega's desk is not a git repo (${e.code === 'ENOENT' ? 'git not found' : e.message.split('\n')[0]})`);
    gitWarned = true;
  }
}

// Whether Claude Code has a conversation to --continue in this folder: its
// transcripts live under ~/.claude/projects/<the path with every
// non-alphanumeric as "-">.
function hasConversation(dir) {
  try {
    const key = realpathSync(dir).replace(/[^a-zA-Z0-9]/g, '-');
    return readdirSync(join(homedir(), '.claude', 'projects', key)).some(f => f.endsWith('.jsonl'));
  } catch { return false; }
}

// The command Vega runs: Claude Code with no permission prompts (it must
// never stop at a dialog; the charter is what bounds it), Star Quest's MCP
// tools and Claude in Chrome (--chrome: Vega alone uses the user's browser),
// resuming its last conversation when there is one. A restart after it exited (restarted) is never
// a new desk, so it resumes too; hasConversation still guards it, as --continue with no transcript exits at once.
// For First run's last setup message, which says once what Vega can use: voice is the one thing it can't see itself
// (the Google connectors are among its tools, gh it checks with gh auth status). desk is in the config dir.
const note = f => { try { const n = f(); return n ? ` ${n}` : ''; } catch (err) { console.error('Could not check the desk files:', err.message); return ''; } };
export function voiceLine(configDir, env = process.env) {
  const ok = f => { try { return !f().missing; } catch { return false; } };
  const mic = ok(() => whisperSetup({ configDir, env })), read = ok(() => kokoroSetup({ configDir }));
  return `Voice on this computer: Home's mic ${mic ? 'is' : 'is not'} set up, Read aloud ${read ? 'is' : 'is not'}.`;
}
// sizeNote(): a line for the restart prompt when a desk file is over its limit (server/desk-size.js), or ''.
export function claudeCommand({ dir, mcpConfig, settings, created, model = process.env.BILLION_MODEL, env = process.env, sizeNote = () => '' }) {
  const resumed = !created && hasConversation(dir);
  // Setup is done when Vega's STATE.md says so (the charter's First run section), not when the desk was made
  let setupDone = false;
  try { setupDone = /^Status: introduction done/m.test(readFileSync(join(dir, 'STATE.md'), 'utf8')); } catch {}
  const prompt = !setupDone
    ? 'This is your first run in Star Quest' + (resumed ? ', and the setup is not finished (you may already have greeted the user: do not greet again)' : '') + '. Read CHARTER.md and do what its "First run" section says: introduce yourself (unless you already have) and ask the first setup question with tell_user. ' + voiceLine(dirname(dir), env)
    : 'You were restarted. Read CHARTER.md, then run one operating cycle (its "Operating loop"); the server wakes you for the next.' + note(sizeNote);
  return {
    file: 'claude',
    // --mcp-config takes every value up to the next flag (<configs...>): first, as Agent 007 has it, or it eats the prompt
    args: ['--mcp-config', mcpConfig, ...(settings ? ['--settings', settings] : []), '--dangerously-skip-permissions', '--chrome', ...(model ? ['--model', model] : []), ...(resumed ? ['--continue'] : []), prompt],
    hooks: !!settings, // its turns are reported by the hooks in settings, starting with the prompt above
  };
}

// Why Vega can't start, checked before each launch of a real Claude Code: no `claude` on the PATH, or a Claude Code
// that has never been signed in (it would sit on its own theme picker and sign-in, and Home on "Getting set up…"
// forever). Agent 007 says the same in Billion's tab (server/billion.js, NO_CLAUDE_NOTICE, notLoggedInNotice).
// 'missing' | 'signed-out' | null. Only a definite no: a slow or odd `claude auth status` lets the launch go ahead,
// and an API key or a cloud provider (Bedrock, Vertex) is never "signed out".
export const CANT_START = {
  missing: 'Vega can\'t start: Claude Code isn\'t installed (no `claude` on the PATH Star Quest started with). Install it from https://claude.com/claude-code, run `claude` once to sign in, then press Start now on Home (or start Star Quest again from a new terminal if it still can\'t find it).',
  'signed-out': 'Vega can\'t start: Claude Code isn\'t signed in. Run `claude` in a terminal and sign in, then press Start now on Home.',
};
// The PATH lookup is answered at once; `claude auth status` is a promise, so the server never waits on it.
export function claudePreflight(file, env = agentEnv()) {
  if (file !== 'claude') return null; // a scripted Vega in the tests, or a path someone chose
  if (!onPath(file, env.PATH)) return 'missing';
  return new Promise(resolve => {
    execFile(file, ['auth', 'status', '--json'], { env, encoding: 'utf8', timeout: 10_000 }, (err, stdout) => {
      let a = null;
      try { a = JSON.parse(stdout); } catch { return resolve(null); }
      resolve(signedOut(a, env) ? 'signed-out' : null);
    });
  });
}
// A definite "never signed in": no login, and no API key, token or cloud provider that Claude Code uses instead (server/env.js)
export const signedOut = (a, env) => a?.loggedIn === false && a.authMethod === 'none' && !thirdPartyAuth(env);

// Vega's Claude Code exited (a crash, an update, a stray /exit): started again after the next of these,
// one more each time it exits again; a run that lasted RESTART_STABLE_MS starts the count over.
export const RESTART_BACKOFF_MS = [2_000, 10_000, 30_000, 60_000];
export const RESTART_STABLE_MS = 10 * 60_000;
export const TOOLS_FILE = 'billion-tools.json';

// The names of the tools Star Quest's MCP server offers Vega, against those it offered at Vega's last
// start (TOOLS_FILE in the config dir, rewritten here): the line that tells it what changed, or null when
// nothing did or there was no last start. As Agent 007's billion-tools.json, cut down to the names.
// The list Vega has now, saved for the next start's notice: at each start, and when a running Vega is told its list
// changed (server/mcp.js's createToolStreams), so tools it got mid-session are not announced as new at its restart
export function saveToolNames(configDir, names) {
  const now = [...new Set(names)].sort();
  try { writeFileSync(join(configDir, TOOLS_FILE), `${JSON.stringify({ tools: now }, null, 2)}\n`, { mode: 0o600 }); } catch (e) { console.error(`Could not save Vega's tool list: ${e.message}`); }
}
export function toolsNotice(configDir, names) {
  const file = join(configDir, TOOLS_FILE);
  const now = [...new Set(names)].sort();
  let before = null;
  try { const t = JSON.parse(readFileSync(file, 'utf8')).tools; if (Array.isArray(t)) before = t.map(String); } catch {}
  saveToolNames(configDir, now);
  if (!before) return null;
  const added = now.filter(n => !before.includes(n)), removed = before.filter(n => !now.includes(n));
  if (!added.length && !removed.length) return null;
  return `[Star Quest] New tools since your last start: ${added.join(', ') || 'none'}. Removed: ${removed.join(', ') || 'none'}.`;
}

// command({ dir, mcpConfig, settings, created, restarted }) -> { file, args, hooks? }: claudeCommand, or a
// scripted fake in the tests. hooks: it runs settings' hooks (hookSettings), and its first turn is open
// from the start. mcpUrl: where the server answers /mcp; the hooks POST to <its origin>/billion-hook.
// idleMs: quiet this long, Vega is at its prompt (without hooks; with them, quiet only closes an
// interrupted turn).
// typingHoldMs: the user typed into its terminal this recently, a queued turn waits.
// trust(dir, file): pre-trusts the folder in ~/.claude.json before the spawn (server/claude-trust.js); the
// screen answer stays on behind it.
// toolNames: the tools Star Quest's MCP server offers Vega (server/mcp.js): changed since its last start,
// the first line typed to it says which (toolsNotice). backoffMs, stableMs: the restart's waits (RESTART_BACKOFF_MS).
//
// One Vega for the server's life: when its Claude Code exits it is started again (the same launch,
// --continue), after a wait that grows with each exit; meanwhile it is down (running false, down says
// when it comes back), and what is sent to it waits in the queue for the next one. startNow() skips the wait.
export function startBillion({ skillSettings = () => ({}), configDir, mcpUrl, command = claudeCommand, preflight = claudePreflight, idleMs = 3000, typingHoldMs = TYPING_HOLD_MS, onChange = () => {}, trust: trustFolder = pretrust, toolNames = null, backoffMs = RESTART_BACKOFF_MS, stableMs = RESTART_STABLE_MS }) {
  const dir = join(configDir, 'billion');
  const { created } = ensureBillionDir(dir);
  const mcpDir = join(configDir, 'mcp');
  const mcpConfig = join(mcpDir, 'billion.json');
  const settings = join(mcpDir, 'billion-settings.json');
  const hookConfig = join(mcpDir, HOOK_CONFIG);
  const forget = () => { for (const f of [mcpConfig, settings, hookConfig]) rmSync(f, { force: true }); }; // live credentials, gone with the process

  // Kept across restarts: the queue, the user's typing, the restart's count and wait
  const queue = []; // { text, key, onDeliver, reason }
  let typedAt = 0, held = ''; // the user's keys in Party's terminal: when last, and those that came while a turn was being typed
  let stopped = false, launches = 0, attempt = 0, restartTimer = null, down = null; // down: { since, restartAt, attempt, why? }
  let why = null, toldWhy = null; // why the last launch couldn't start (CANT_START's key), and the last one the log was told
  let sized = null; // the desk size check whose line the last command's prompt carries (server/desk-size.js)
  let checking = null; // a preflight still answering (a promise): the down state stays as it was meanwhile
  // One run's: its pty and tokens, its screen, its turns, the dialog on it
  let pty = null, token = null, hookToken = null, hooks = false, screen = null, trust = () => {};
  let startedAt = Date.now(), lastOutputAt = startedAt, seenOutput = false, typing = null, exited = true, lastWorking = true;
  // With hooks: a turn is open from UserPromptSubmit (or Star Quest's Enter) to Stop, however quiet it is.
  // turnAt: when the last one opened. idleSince: since when the screen hasn't said "esc to interrupt".
  let inTurn = false, turnAt = startedAt, idleSince = 0, turnReason = ''; // turnReason: why the server started the turn (server/reasons.js), '' when the user did
  const openTurn = () => { inTurn = true; turnAt = Date.now(); idleSince = 0; };
  // A Claude Code dialog on its screen (detectDialog): nothing is typed in while one shows, in a turn or out. Nor
  // while its Notification hook says it waits on a question the screen didn't read (server/asks.js)
  let dialog = null, dialogSince = 0, goneTimer = null, pressing = false, waiting = createWaiting({ who: 'Vega' });
  const stuck = () => !!(dialog || waiting.current);

  function launch() {
    clearTimeout(restartTimer); restartTimer = null;
    // The token rides in a 0600 file only the MCP client reads, not in Vega's
    // environment, where every process it starts could read it (Agent 007's agent-mcp.js). New each run.
    token = randomUUID();
    mkdirSync(mcpDir, { recursive: true, mode: 0o700 });
    writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url: mcpUrl, headers: { Authorization: `Bearer ${token}` } } } }, null, 2), { mode: 0o600 });
    chmodSync(mcpConfig, 0o600);
    // The hooks' token is a second one: it can only say a turn started or ended, never call a tool
    hookToken = randomUUID();
    // The Skills page's switches ride along: the skills turned off, a plugin package turned off (read at each start)
    let extra = {};
    try { extra = skillSettings() ?? {}; } catch (err) { console.error('Could not read the skill switches:', err.message); }
    // Finance's `finance` skill, in Vega's own desk while Finance is installed (server/money/skill.js): read with its tool list
    try { syncFinanceSkill(dir, financeInstalled(configDir)); } catch (err) { console.error('Could not set up the finance skill:', err.message); }
    // The money ban's Vega half (server/guard.js): no direct reach into the money store or ~/.finnamon, only Star Quest's tools
    writeFileSync(hookConfig, JSON.stringify({ url: mcpUrl.replace(/\/mcp$/, '/billion-hook'), token: hookToken }), { mode: 0o600 });
    chmodSync(hookConfig, 0o600);
    writeFileSync(settings, JSON.stringify(mergeSettings({ ...extra, ...hookSettings({ config: hookConfig, spool: join(configDir, HOOK_SPOOL) }) }, guardSettings({ configDir, scope: 'vega' })), null, 2), { mode: 0o600 });
    chmodSync(settings, 0o600);

    const restarted = launches > 0;
    // The size check's line on the restart prompt, saved as flagged only once Vega has started with it (begin)
    sized = null;
    const size = deskSizeCheck({ configDir, dir });
    const cmd = command({ dir, mcpConfig, settings, created: created && !restarted, restarted, sizeNote: () => { sized = size; return size.note; } });
    // No Claude Code, or one never signed in: not started, Home says what to do, and it is tried again on the backoff
    // (so installing it or signing in is picked up without a restart). The log says it once, not every minute.
    // Checked after the files above are written, since a command may read them.
    const answer = preflight(cmd.file);
    if (typeof answer?.then === 'function') {
      checking = answer.catch(() => null).then(w => { checking = null; if (!stopped && exited) begin(cmd, restarted, w); });
      return checking;
    }
    begin(cmd, restarted, answer);
  }

  function begin(cmd, restarted, cant) {
    const wasDown = down;
    down = null;
    why = cant;
    if (why) {
      forget(); // nothing will read its tokens
      if (toldWhy !== why) console.error(CANT_START[why]);
      toldWhy = why;
      // not a long good run: the backoff keeps growing to its minute; and the same down state while it is the same reason, so Home keeps its button
      const since = wasDown?.why === why ? wasDown.since : null;
      startedAt = Date.now();
      scheduleRestart(since);
      onChange();
      return;
    }
    toldWhy = null;
    launches++;
    hooks = !!cmd.hooks;
    startedAt = lastOutputAt = turnAt = Date.now();
    turnReason = created && !restarted ? REASON_SETUP : REASON_RESTART; // the start prompt
    seenOutput = false; typing = null; idleSince = 0; inTurn = hooks; lastWorking = true;
    dialog = null; dialogSince = 0; pressing = false; clearTimeout(goneTimer); goneTimer = null; waiting.clear();
    let p;
    try {
      trustFolder(dir, cmd.file);
      p = spawn(cmd.file, cmd.args, { name: 'xterm-256color', cols: COLS, rows: ROWS, cwd: dir, env: agentEnv() });
    } catch (e) {
      console.error(`Could not start Vega (${cmd.file}): ${e.message}`);
      forget();
      scheduleRestart();
      onChange();
      return;
    }
    pty = p;
    exited = false;
    sized?.record(); sized = null;
    trust = trustAnswerer(p);
    const s = screen = createScreen(); // Party's terminal reads it; the emulator's own replies never reach the pty
    s.onChange(gone => {
      if (gone || screen !== s) return;
      const view = s.viewport(), d = detectDialog(view);
      if (waiting.look(view, d ?? dialog)) { flush(); onChange(); }
      if (d) {
        clearTimeout(goneTimer); goneTimer = null;
        const fresh = d.id !== dialog?.id;
        dialog = d;
        if (fresh) { dialogSince = Date.now(); onChange(); }
      } else if (dialog && !goneTimer) {
        goneTimer = setTimeout(() => {
          goneTimer = null;
          if (screen !== s || detectDialog(s.viewport() || [])) return;
          dialog = null; dialogSince = 0;
          waiting.look(s.viewport() || [], null);
          flush();
          onChange();
        }, DIALOG_GONE_MS);
        goneTimer.unref?.();
      }
    });
    // Its tools changed since its last start: the first thing typed to it says so, ahead of anything queued
    const notice = toolNames && toolsNotice(configDir, typeof toolNames === 'function' ? toolNames() : toolNames);
    if (notice) queue.unshift({ text: notice });
    p.onData(data => {
      if (pty !== p) return;
      s.write(data);
      const text = stripAnsi(data);
      if (text.split('\n').some(l => isRealOutput(l.trim()))) { lastOutputAt = Date.now(); seenOutput = true; }
      trust(data); // after the first Enter the screen is Vega's, never typed into by a lookalike
    });
    p.onExit(({ exitCode, signal } = {}) => {
      if (pty !== p || exited) return;
      exited = true;
      // A turn cut off mid-paste never reached it: back to the front of the queue, for the next run
      if (typing) { if (!typing.nudge) queue.unshift(typing); typing = null; }
      held = '';
      clearTimeout(goneTimer); goneTimer = null; dialog = null; waiting.clear();
      s.dispose(); // an open terminal is told it closed
      forget();
      if (!stopped) {
        console.warn(`Vega's Claude Code exited (code ${exitCode ?? '?'}${signal ? `, signal ${signal}` : ''}); restarting it.`);
        scheduleRestart();
      }
      onChange();
    });
    onChange();
  }

  // The next wait: 2 s, 10 s, 30 s, then a minute each time, from the start again after a run of stableMs
  function scheduleRestart(since = null) {
    if (stopped) return;
    if (Date.now() - startedAt >= stableMs) attempt = 0;
    const wait = backoffMs[Math.min(attempt, backoffMs.length - 1)];
    attempt++;
    down = { since: since ?? Date.now(), restartAt: Date.now() + wait, attempt, ...(why ? { why } : {}) };
    clearTimeout(restartTimer);
    restartTimer = setTimeout(launch, wait);
    restartTimer.unref?.();
  }

  const billion = {
    get token() { return token; },
    get screen() { return screen; },
    get running() { return !exited; },
    get hookToken() { return hookToken; },
    get hooks() { return hooks; },
    // Exited and waiting to start again: { since, restartAt, attempt } (ms), or null
    get down() { return exited && !stopped && down ? { ...down } : null; },
    // Start now, not when the wait is up (Home's Start now). Refused while it runs.
    startNow() {
      if (stopped) return { error: 'Vega is turned off.' };
      if (!exited) return { error: 'I\'m already running.' };
      const result = () => {
        if (stopped) return { error: 'Vega is turned off.' };
        if (exited && why) return { error: why === 'missing' ? 'Claude Code still isn\'t on the PATH Star Quest started with. Start Star Quest again from a new terminal.' : 'Claude Code still isn\'t signed in.' };
        return exited ? { error: 'I couldn\'t start. The server\'s log says why.' } : { ok: true };
      };
      // A promise when its preflight is still answering: index.js waits for it
      if (checking) return checking.then(result);
      const p = launch();
      return p ? p.then(result) : result();
    },
    // Typing to it, or not drawn yet, or a turn open (with hooks), or real output in the last idleMs (without)
    get working() { return !exited && (!!typing || !seenOutput || (hooks ? inTurn : Date.now() - lastOutputAt < idleMs)); },
    get turnReason() { return turnReason; }, // the reason given to send() for the current (or last) turn's prompt
    get turnAt() { return turnAt; }, // when its current (or last) turn began
    // A hook's ping: 'turn-start' or 'turn-end'. Returns whether it was one.
    hook(event) {
      if (event === 'turn-start') openTurn();
      else if (event === 'turn-end') inTurn = false;
      else return false;
      setImmediate(() => { flush(); if (billion.working !== lastWorking) { lastWorking = billion.working; onChange(); } });
      return true;
    },
    get queued() { return queue.length; }, // waiting to be typed in
    // The dialog Vega's Claude Code is stopped on: { id, question, options: [label], footer, since } or null. The
    // screen's, with its options; else the one its Notification hook told of, with none (kind 'notice': answered in
    // its terminal)
    get dialog() {
      if (exited) return null;
      if (dialog) return { id: dialog.id, question: dialog.question, options: dialog.options.map(o => o.label), footer: dialog.footer, since: dialogSince };
      return waiting.dialog;
    },
    // Its Notification hook's payload (server/asks.js): a question it waits on, or that it is idle again
    notify(p) {
      if (exited || !waiting.notify(p)) return;
      flush();
      onChange();
    },
    // A turn event of its own (PostToolUse, UserPromptSubmit, Stop): whatever it waited on is answered
    settle() {
      if (!waiting.clear()) return;
      setImmediate(() => { flush(); onChange(); });
    },
    // Home's answer to it: option index of the dialog id it was shown. The keys that pick it (arrows, then
    // Enter), a key at a time. Refused when that dialog has left the screen, so a stale button can't answer the next.
    answerDialog(id, index) {
      if (exited) return { error: 'Vega is not running.' };
      if (!dialog && waiting.current && id === waiting.dialog.id) return { error: 'That question has no buttons here: answer it in my terminal.' };
      if (!dialog || dialog.id !== id) return { error: 'That question has already gone from my screen.' };
      const option = dialog.options[index];
      if (!Number.isInteger(index) || !option) return { error: 'That is not one of its options.' };
      if (pressing) return { error: 'Still answering it.' };
      pressing = true;
      const keys = [...option.keys], p = pty;
      const press = () => {
        if (exited || pty !== p || !keys.length) { pressing = false; return; }
        try { p.write(keys.shift()); } catch {}
        if (keys.length) setTimeout(press, DIALOG_KEY_GAP_MS); else pressing = false;
      };
      press();
      return { ok: true };
    },
    get quietFor() { return Date.now() - lastOutputAt; }, // ms since its last real output (or since its turn was typed)
    // ms since the user last typed into its terminal in Party (Infinity: never). The queue and the wake hold meanwhile.
    typedAgo: () => (typedAt ? Date.now() - typedAt : Infinity),
    // The user's keys from Party's terminal. Held while Star Quest is typing a turn, so neither is cut into the other.
    write(data) {
      if (exited) return false;
      typedAt = Date.now();
      if (typing) held += data; else pty.write(data);
      return true;
    },
    // Typed when Vega is at rest, oldest first; while it is down, once it is back. key: cancel() takes it back until then.
    send(text, { key, onDeliver, reason } = {}) {
      if (stopped) return false;
      queue.push({ text: text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''), key, onDeliver, reason });
      flush();
      return true;
    },
    // Typed now, in a turn or not (a turn an API error ended stays open until its stale-turn close): the
    // "continue" of server/agent-watch.js. Not over a dialog, a paste in progress or the user's own typing.
    nudge(text) {
      if (exited || stuck() || typing || billion.typedAgo() < typingHoldMs) return false;
      typeIn({ text: String(text).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''), nudge: true });
      return true;
    },
    cancel(key) {
      const i = queue.findIndex(e => e.key === key);
      if (i < 0) return false;
      queue.splice(i, 1);
      return true;
    },
    stop() {
      stopped = true;
      clearInterval(tick);
      clearTimeout(restartTimer);
      clearTimeout(goneTimer);
      forget();
      screen?.dispose();
      if (exited) return;
      exited = true; // a paste in progress stops typing
      try { pty.kill(); } catch {}
    },
  };

  // Bracketed paste, a line at a time, then Enter: as Agent 007 types into a TUI.
  function flush() {
    if (exited || !queue.length || billion.working || stuck() || billion.typedAgo() < typingHoldMs) return;
    const entry = queue.shift();
    entry.onDeliver?.();
    typeIn(entry);
  }
  // entry: a queued turn ({ text, key, onDeliver }), put back in the queue if Vega exits mid-paste, or
  // nudge's { text, nudge: true }, dropped then (a fresh Vega needs no "continue")
  function typeIn(entry) {
    const p = pty;
    typing = entry;
    const chunks = entry.text.split(/(?<=\n)/).flatMap(line => line.match(new RegExp(`[^]{1,${PASTE_CHUNK_CHARS}}`, 'gu')) || []);
    const type = () => {
      if (exited || pty !== p) return;
      if (chunks.length) { p.write(`\x1b[200~${chunks.shift()}\x1b[201~`); return setTimeout(type, chunks.length ? PASTE_GAP_MS : SUBMIT_DELAY_MS); }
      p.write('\r');
      if (!entry.nudge) turnReason = entry.reason ?? '';
      lastOutputAt = Date.now(); // it has a turn now: busy until it goes quiet again
      if (hooks) openTurn(); else turnAt = Date.now(); // and until its Stop, without waiting for UserPromptSubmit's ping
      onChange(); // the turn's reason is new to the page
      typing = null;
      if (held) { p.write(held); held = ''; }
    };
    type();
    onChange();
  }

  // A turn no Stop will close: Esc'd ("Interrupted"), or ended by an error. Claude Code shows
  // "esc to interrupt" all through a turn, a long quiet tool call included.
  function closeStaleTurn() {
    if (stuck()) { idleSince = 0; return; } // stopped on a question, not finished: its Stop comes once it is answered
    if (!hooks || !inTurn || typing || !seenOutput || exited) return;
    const now = Date.now(), tail = (screen.lines(12) || []).join('\n');
    if (/esc to interrupt/i.test(tail)) { idleSince = 0; return; }
    idleSince ||= now;
    const quiet = now - lastOutputAt >= idleMs && now - turnAt >= idleMs;
    if ((quiet && /Interrupted/.test(tail)) || (quiet && now - idleSince >= STALE_TURN_MS)) inTurn = false;
  }

  const tick = setInterval(() => {
    closeStaleTurn();
    flush();
    if (billion.working !== lastWorking) { lastWorking = billion.working; onChange(); }
  }, Math.min(1000, idleMs / 3));
  tick.unref();
  launch();
  return billion;
}
