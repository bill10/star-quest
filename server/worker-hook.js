// A worker's Claude Code hooks (Notification, PermissionRequest, Stop), run as a script: it reads the hook's JSON on
// stdin, keeps only what Star Quest shows (askOf, trim), and POSTs it to the running server's /worker-hook with this
// worker's own hook token. That token can only report on its own quest's card, never call a tool, and never answer
// anything: an answer is the user's, from the card (server/quests.js answerDialog).
//
// It must never block or break a turn: it always exits 0 and prints nothing, except a PermissionRequest decision the
// server sent back, and that only when it is exactly allow or deny (Claude Code reads anything else as no decision,
// and so does this script). No decision is the safe answer: Claude Code's own permission prompt is on the worker's
// screen all along (it draws it while this hook waits), the card falls back to it (server/screen.js detectDialog),
// and its keys still work. Nothing here ever allows on its own: a server that is down, slow or confused means no
// decision. Unlike Vega's hooks (server/vega-hook.js) nothing is spooled: a question from before a restart is gone.
//
//   node server/worker-hook.js --config <config dir>/mcp/worker-hook-<quest>-<n>.json
//
// The config file ({ url, token }, 0600, gone with the worker's process) is read here rather than put on the command
// line, where any process could read the token in ps. Workers can't read it with a tool: server/guard.js bans the mcp
// folder.
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { post, shownInput } from './vega-hook.js';

export const WORKER_HOOK_FILE = fileURLToPath(import.meta.url);
export const WORKER_HOOKS = ['Notification', 'PermissionRequest', 'Stop'];
// How long the server holds a permission ask for the card's Allow or Deny before it gives no decision (the screen's own
// prompt stays, and the card shows that instead). The hook's own timeout is longer, so Claude Code never kills it first.
// Under 300 s with room to spare: Node's fetch (undici) gives up on a response whose headers take longer than that,
// whatever the request's own signal says.
export const ASK_WAIT_MS = 4 * 60_000;
export const ASK_HOOK_TIMEOUT_S = ASK_WAIT_MS / 1000 + 30;
export const POST_TIMEOUT_MS = 2000;
const MAX_STDIN = 4 * 1024 * 1024;
export const INPUT_MAX = 300, MESSAGE_MAX = 300;

// What JSON leaves as it is but a page shows differently or not at all: controls, format characters (bidi marks,
// zero-width, the Unicode tags), line and paragraph separators, variation selectors, the Hangul fillers. Shown escaped,
// so an Allow never covers a command that reads differently from what runs (as Agent 007's approvals show them).
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Variation_Selector}ᅟᅠㅤﾠ]/gu;
const escapeChar = c => { const cp = c.codePointAt(0); return cp > 0xffff ? `\\u{${cp.toString(16)}}` : `\\u${cp.toString(16).padStart(4, '0')}`; };
export const showHidden = s => String(s).replace(/\n/g, '⏎').replace(HIDDEN, escapeChar);
// One text field cut to n characters, its hidden characters shown: { text, cut }
export function clip(s, n) {
  const all = showHidden(String(s ?? '').trim());
  return all.length > n ? { text: `${all.slice(0, n)}…`, cut: true } : { text: all, cut: false };
}

export const TOOL_NAME = /^[\w.:-]{1,128}$/;
// A permission ask as the card shows it: the tool and its one main input, as Vega's hooks trim a tool call, except that
// Bash shows its command, never its description (what runs is what is allowed). Never the rest of the input (a file's
// content). { tool, input, cut } or null when it is not a tool name at all.
export function askOf(p = {}) {
  const tool = String(p.tool_name ?? '');
  if (!TOOL_NAME.test(tool)) return null;
  const raw = p.tool_input && typeof p.tool_input === 'object' ? p.tool_input : {};
  const shown = tool === 'Bash' ? (typeof raw.command === 'string' ? { key: 'command' } : null) : shownInput(tool, raw);
  // shownInput cuts at 300 already: the whole value says whether there was more
  const whole = shown && (typeof raw[shown.key] === 'string' ? raw[shown.key] : shown.value);
  const { text, cut } = whole ? clip(whole, INPUT_MAX) : { text: '', cut: false };
  return { tool, input: text, cut };
}

// What goes to the server, per event: never more than these fields
export function trim(p = {}) {
  const event = p.hook_event_name;
  if (event === 'Notification') {
    return { hook_event_name: event, notification_type: String(p.notification_type ?? '').slice(0, 64), message: clip(p.message, MESSAGE_MAX).text, ...(p.title ? { title: clip(p.title, 120).text } : {}) };
  }
  if (event === 'PermissionRequest') { const ask = askOf(p); return ask ? { hook_event_name: event, ...ask } : null; }
  if (event === 'Stop') return { hook_event_name: event, ...(p.agent_id ? { agent_id: String(p.agent_id) } : {}) };
  return null;
}

// A decision the server sent, as Claude Code reads it, or null for none. Exactly allow or deny and nothing more: no
// updatedInput, no updatedPermissions, no interrupt.
export function decisionOf(body) {
  const d = body?.hookSpecificOutput?.decision;
  if (body?.hookSpecificOutput?.hookEventName !== 'PermissionRequest' || !d) return null;
  if (d.behavior === 'allow') return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
  if (d.behavior === 'deny') return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: clip(d.message || 'The user denied this.', 300).text } } };
  return null;
}

const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
// The settings that register the hooks, for a worker's --settings (merged with the guard's: server/guard.js mergeSettings)
export function workerHookSettings({ config, node = process.execPath }) {
  const command = [node, WORKER_HOOK_FILE, '--config', resolve(config)].map(q).join(' ');
  const entry = (timeout, matcher) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command, timeout }] }];
  return { hooks: { Notification: entry(10), PermissionRequest: entry(ASK_HOOK_TIMEOUT_S, '*'), Stop: entry(10) } };
}

// A PermissionRequest handed over and its answer waited for: the decision, or null
export async function ask(url, token, payload, timeoutMs = ASK_WAIT_MS + 10_000) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return decisionOf(await res.json());
  } catch { return null; }
}

// stdin, argv -> what to print ('' for nothing). Never throws.
export async function run(raw, argv) {
  const arg = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  let payload, config;
  try { payload = trim(JSON.parse(raw.subarray(0, MAX_STDIN).toString('utf8'))); } catch { return ''; }
  if (!payload) return '';
  try { config = JSON.parse(readFileSync(arg('--config'), 'utf8')); } catch { return ''; }
  if (!config?.url || !config?.token) return '';
  if (payload.hook_event_name !== 'PermissionRequest') { await post(config.url, config.token, payload, POST_TIMEOUT_MS); return ''; }
  const decision = await ask(config.url, config.token, payload);
  return decision ? JSON.stringify(decision) : '';
}

if (process.argv[1] && resolve(process.argv[1]) === WORKER_HOOK_FILE) {
  let raw = Buffer.alloc(0);
  try { raw = readFileSync(0); } catch {}
  run(raw, process.argv.slice(2)).catch(() => '').then(out => {
    if (out) process.stdout.write(out, () => process.exit(0)); else process.exit(0);
  });
}
