// Vega's Claude Code hooks (UserPromptSubmit, PreToolUse, PostToolUse, Stop, Notification), run as a script: it reads the hook's
// JSON on stdin, keeps only what Star Quest uses (trim), and POSTs it to the running server's /billion-hook with the
// hooks' own token, which can only report turns, never call a tool. It must never block or fail Vega's turn: it
// prints nothing (a UserPromptSubmit hook's stdout would join the prompt), always exits 0, and gives the server
// POST_TIMEOUT_MS. When the server can't be reached (a restart), the payload is spooled (never a Notification: a
// question from before the restart is no news after it) to a file in the spool folder
// and the server takes it in on its next start (readSpool), so a reply isn't lost. That is a spool of hook payloads,
// never a read of Claude Code's transcript.
//
//   node server/vega-hook.js --config <config dir>/mcp/billion-hook.json --spool <config dir>/hook-spool
//
// The config file ({ url, token }, 0600, gone with Vega's process) is read here rather than put on the command line,
// where any process could read the token in ps. Workers can't read it: server/guard.js bans the mcp folder.
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';

export const HOOK_FILE = fileURLToPath(import.meta.url);
export const VEGA_HOOKS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'Notification'];
export const POST_TIMEOUT_MS = 2000;
export const SPOOL_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_STDIN = 4 * 1024 * 1024;
const PROMPT_HEAD = 200; // enough to see whose turn it is; the rest of the prompt is the user's and stays out

// The one input value Home's status line shows: the first of these keys present as text (Bash: its description, else
// its command), cut to a few hundred characters. Home cuts the line again.
export const MAIN_INPUT = ['action_summary', 'description', 'file_path', 'path', 'pattern', 'query', 'url', 'prompt', 'command', 'title', 'text', 'name', 'id'];
const INPUT_MAX = 300;
export function mainInput(input, keys = MAIN_INPUT) {
  for (const k of keys) {
    const v = input?.[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, INPUT_MAX);
  }
  return null;
}

// The browser's tools (Claude in Chrome, the desktop app's browser pane) have few of those keys: a step says what it
// does in action_summary, a browser_batch inside its actions, and a look at the page often says nothing at all.
export const BROWSER_TOOL = /^mcp__(?:remote-devices__)?(?:claude-in-chrome|Claude_Browser)__(.+)$/;
const LOOKS = ['screenshot', 'zoom', 'wait', 'scroll', 'scroll_to', 'hover']; // the computer tool's actions that only look
const READS = ['read_page', 'get_page_text', 'find', 'read_console_messages', 'read_network_requests'];

// The one value of a tool call that Home shows, as { key, value }, or null. A key of 'action_summary' is a sentence
// shown alone. A browser step always gives one of that or 'url' (where it goes), so its bare tool name never shows.
// Given its own answer back as the input (what trim sends), it answers the same.
export function shownInput(tool, input) {
  const first = (from, keys) => {
    const key = keys.find(k => mainInput(from, [k]));
    return key ? { key, value: mainInput(from, [key]) } : null;
  };
  if (tool === 'Bash') return first(input, ['description', 'command']);
  const step = BROWSER_TOOL.exec(tool)?.[1];
  if (!step) return first(input, MAIN_INPUT);
  const actions = step === 'browser_batch' && Array.isArray(input?.actions) ? input.actions : [];
  const found = [input, ...actions.map(a => a?.input)].map(i => first(i, ['action_summary'])).find(Boolean)
    ?? [...actions.filter(a => a?.name === 'navigate').map(a => a.input), input].map(i => first(i, ['url'])).find(Boolean);
  if (found) return found;
  // A batch that only looks or reads says so, as the single step would
  const calls = actions.length ? actions.map(a => [a?.name, a?.input]) : [[step, input]];
  const reads = ([name]) => READS.includes(name);
  const looks = ([name, i]) => name === 'computer' && LOOKS.includes(i?.action);
  const quiet = calls.every(reads) ? 'Reading the page'
    : calls.every(c => reads(c) || looks(c)) ? 'Looking at the page'
      : 'Working in the browser';
  return { key: 'action_summary', value: quiet };
}

// What goes to the server: whose turn, which tool, the closing text, the one main input value of a tool call
// (see shownInput), and a notification's type and its words (server/asks.js). Never a tool's result or the rest of its input.
export function trim(p = {}) {
  const keep = ['hook_event_name', 'session_id', 'prompt_id', 'agent_id', 'agent_type', 'stop_hook_active', 'tool_name', 'tool_use_id'];
  const out = Object.fromEntries(keep.filter(k => p[k] !== undefined).map(k => [k, p[k]]));
  if (typeof p.prompt === 'string') out.prompt = p.prompt.slice(0, PROMPT_HEAD);
  if (p.tool_name && p.tool_input && typeof p.tool_input === 'object') {
    const shown = shownInput(p.tool_name, p.tool_input);
    if (shown) out.tool_input = { [shown.key]: shown.value };
  }
  if (p.hook_event_name === 'Stop' && 'last_assistant_message' in p) out.last_assistant_message = p.last_assistant_message;
  if (p.hook_event_name === 'Notification') {
    out.notification_type = String(p.notification_type ?? '').slice(0, 64);
    if (typeof p.message === 'string') out.message = p.message.slice(0, 300);
  }
  return out;
}

const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
// The settings that register the hooks, for Vega's --settings (merged with the guard's: server/guard.js mergeSettings)
export function vegaHookSettings({ config, spool, node = process.execPath }) {
  const command = [node, HOOK_FILE, '--config', resolve(config), '--spool', resolve(spool)].map(q).join(' ');
  const entry = matcher => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command, timeout: 5 }] }];
  return { hooks: { UserPromptSubmit: entry(), PreToolUse: entry('*'), PostToolUse: entry('*'), Stop: entry(), Notification: entry() } };
}

// A payload into the spool: its own file, named so they sort in the order they came
export function spoolPayload(dir, payload, now = Date.now()) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch {}
  const name = `${String(now).padStart(15, '0')}-${process.pid}-${randomBytes(4).toString('hex')}.json`;
  writeFileSync(join(dir, `${name}.tmp`), JSON.stringify(payload), { mode: 0o600 });
  renameSync(join(dir, `${name}.tmp`), join(dir, name));
}

// The server's side: each spooled payload, oldest first, handed to take(payload) and then removed. One older than
// maxAge (a reply from yesterday) or one that can't be read is removed untaken. Returns how many were taken.
export function readSpool(dir, take, { now = Date.now(), maxAge = SPOOL_MAX_AGE_MS, log = console } = {}) {
  let names;
  try { names = readdirSync(dir).filter(n => n.endsWith('.json')).sort(); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    const f = join(dir, name);
    try {
      if (now - statSync(f).mtimeMs <= maxAge) { take(JSON.parse(readFileSync(f, 'utf8'))); n++; }
    } catch (e) { log.error(`A spooled hook of Vega's could not be taken in (${name}): ${e.message}`); }
    rmSync(f, { force: true });
  }
  return n;
}

// Hand one payload over: true when the server took it or refused it (a 4xx: wrong token, nothing to retry), false
// when it couldn't be reached (spool it)
export async function post(url, token, payload, timeoutMs = POST_TIMEOUT_MS) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs) });
    return res.status < 500;
  } catch { return false; }
}

async function main(argv) {
  const arg = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  let payload;
  try {
    const raw = readFileSync(0);
    payload = trim(JSON.parse(raw.subarray(0, MAX_STDIN).toString('utf8')));
  } catch { return; }
  if (!payload.hook_event_name) return;
  let config = null;
  try { config = JSON.parse(readFileSync(arg('--config'), 'utf8')); } catch {}
  if (config?.url && config?.token && await post(config.url, config.token, payload)) return;
  const spool = arg('--spool');
  if (spool && payload.hook_event_name !== 'Notification') try { spoolPayload(spool, payload); } catch {}
}

if (process.argv[1] && resolve(process.argv[1]) === HOOK_FILE) {
  main(process.argv.slice(2)).catch(() => {}).finally(() => process.exit(0));
}
