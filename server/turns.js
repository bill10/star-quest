// Vega's turns, from Claude Code's own hooks (server/vega-hook.js hands each payload over): whose turn it is, the
// status line while it works, and its reply when it ends. Design agreed with the user on 11/22: Home keeps its look,
// and its content comes from the hooks instead of Vega calling tell_user and set_status.
//
// - A turn opens on UserPromptSubmit. It is the user's when its prompt is one the app typed in for them (chat.js's
//   PREFIX, "[User via app]": a message, a Q answer, a note reply); every other turn (an operating cycle, a
//   [Job board] or [Bulletin] line, the restart prompt, [Money]) is background. The user's messages it takes in are
//   those given to Vega and still waiting for a reply when it opens (took).
// - During a user's turn, each PreToolUse sets Home's status line: a Bash call's own description
//   (as Claude Code wrote it; else the command), a browser step what it does, any other tool its readable name and
//   main input (statusFor), cut to one length, with credentials masked. Never a result.
//   set_status still works and wins until the next tool call. A background turn's tools are no status line: each is a
//   step on Home's "What I'm doing" paper only (chat.ownToolStep), under the turn's reason ("Checking on the quests"),
//   and Vega's box never changes for them (11/26).
// - On Stop of a user's turn, last_assistant_message (the final text block) is the reply: saved as a tell_user reply
//   is, answering every message the turn took in. Empty or missing, Home says to look at Vega's terminal and the
//   messages stay unanswered (no fallback to the transcript: the running app never reads Claude Code's JSONL).
//   On Stop of a background turn, nothing shows.
// - SubagentStop is not registered, and a Stop that names an agent_id (a subagent's) is ignored.
// - A user message given to Vega inside a running turn (not done by the queue today; measured in q311e9388) joins
//   that turn (midTurn: 'join'): the turn becomes the user's and its reply answers it. 'next' leaves it for the
//   next turn instead. The choice is one line, so the measurement can flip it.
//
// The open turn is kept in vega-turn.json in the config dir, so a Stop the hook script spooled while the server was
// down (a restart) still finds whose turn it was when the server takes the spool in on start.
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'fs';
import { basename, join, resolve, sep } from 'path';
import { PREFIX } from './chat.js';
import { BROWSER_TOOL, shownInput } from './vega-hook.js';

export const TURN_FILE = 'vega-turn.json';

// Home's status line for a tool call is what the hook says, not a table of sentences:
//   Bash: its description as Claude Code wrote it, else the command itself.
//   A call with an action_summary (the browser's tools): that sentence alone. A browser step without one: "Opening"
//   and the address it goes to, else a few plain words ("Looking at the page"); never its tool name (shownInput).
//   Anything else: the tool's name made readable ("Read", "WebSearch", "Google Sheets: update values") and, after a
//   colon, its main input (the first of MAIN_INPUT present: a path, a query, a URL...).
// One limit (LINE_CHARS, cut at a word with "…"), whitespace collapsed. The one guard: anything that looks like a
// credential is masked first (maskSecrets), because the line is kept in chat.json, shown over the remote link and read
// aloud. null: set_status and tell_user say nothing (they set their own line), and nor does ToolSearch, Claude Code
// loading a tool's definition before it calls it: plumbing, not a step of the work (11/25: "ToolSearch:
// select:mcp__star-quest__drop_item" on Home). An mcp__server__tool name standing on its own in a line is made readable too.
export const LINE_CHARS = 120;
const SILENT = new Set(['mcp__star-quest__set_status', 'mcp__star-quest__tell_user', 'ToolSearch']);
const MCP_NAME = /(?<![\w/.-])mcp__[A-Za-z0-9_-]+?__[A-Za-z0-9_-]+(?![\w/.])/g; // a name on its own, never part of a path or file name
const MASK = '•••';
const SECRET_VALUE = /(\bauthorization\s*[:=]\s*(?:bearer\s+|basic\s+|token\s+)?|\bbearer\s+|\b(?:[a-z0-9]+[_-])*(?:token|password|passwd|api[_-]?key|secret)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi;
const URL_LOGIN = /(:\/\/)[^\s\/?#]+@/g; // the name and password before a URL's host
const LONG_RUN = /[A-Za-z0-9+_=-]{32,}/g;
export function maskSecrets(text) {
  return String(text)
    .replace(URL_LOGIN, `$1${MASK}@`)
    .replace(SECRET_VALUE, (_, head) => head + MASK)
    .replace(LONG_RUN, run => (/[A-Za-z]/.test(run) && /\d/.test(run) ? MASK : run));
}
export function readableName(tool) {
  const name = String(tool || '');
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (!m) return name;
  const words = s => s.replace(/[_-]+/g, ' ').trim();
  const server = words(m[1]).replace(/^claude ai\s+/i, '');
  return `${server}: ${words(m[2])}`;
}
export function cutLine(text, max = LINE_CHARS) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const head = flat.slice(0, max - 1);
  const at = head.lastIndexOf(' ');
  return `${(at > max / 2 ? head.slice(0, at) : head).replace(/[\s,;:]+$/, '')}…`;
}
export function statusFor(tool, input = {}) {
  const name = String(tool || '');
  if (SILENT.has(name)) return null;
  const shown = shownInput(name, input);
  const main = shown?.value;
  let line;
  if (name === 'Bash') {
    line = main ?? 'Bash';
  } else if (shown?.key === 'action_summary') {
    line = main; // what the step does, in a sentence: shown alone, as a Bash description is
  } else if (shown?.key === 'url' && BROWSER_TOOL.test(name)) {
    line = main === 'back' || main === 'forward' ? `Going ${main}` : `Opening ${main}`;
  } else {
    const label = readableName(name) || 'Working';
    line = main ? `${label}${label.includes(': ') ? ' ' : ': '}${main}` : label;
  }
  return cutLine(maskSecrets(line.replace(MCP_NAME, readableName))) || null;
}

// The folders a reply may show a local file from: the Backpack (its attachments folder), Vega's desk's scratch/ and its
// Claude Code scratchpad. Claude Code has kept that scratchpad in two places:
//   older: /private/tmp/claude-<uid>/<the desk's path, every non-alphanumeric a "-">/…
//   now:   /private/tmp/claude-<uid>/s/<digits>/scratchpad/…
// The new one's number is the session's own and nothing the server can read names it (it is in Vega's system prompt
// only: no env var, no hook field, and the app never reads Claude Code's transcript), so it is matched by its form:
// a RegExp root, tested against the file's real path, for this uid only. Never all of claude-<uid> or /tmp.
// So it allows any of this user's Claude Code sessions' scratchpads, not only Vega's: accepted, since tell_user's
// files can already hand over any file on this machine outside Star Quest's own folder (backpack.js check).
// Each string root resolved.
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function allowedRoots({ configDir, uid = process.getuid?.() ?? 0, tmp = '/private/tmp' }) {
  const desk = join(configDir, 'billion');
  const real = p => { try { return realpathSync(p); } catch { return resolve(p); } };
  const key = real(desk).replace(/[^a-zA-Z0-9]/g, '-');
  const mine = join(real(tmp), `claude-${uid}`);
  const pads = new RegExp(`^${escapeRe(join(mine, 's') + sep)}\\d+${escapeRe(sep)}scratchpad${escapeRe(sep)}`);
  return [...[join(configDir, 'attachments'), join(desk, 'scratch'), join(mine, key)].map(real), pads];
}
// Whether a path is a file inside one of the roots, after following every symlink (a link in the scratchpad that
// leads out of it is outside): a string root by prefix, a RegExp root by testing the real path. Returns the real
// path or null.
export function insideAllowed(path, roots) {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  let p;
  try { p = realpathSync(path); } catch { return null; }
  return roots.some(r => (r instanceof RegExp ? r.test(p) : p.startsWith(r.endsWith(sep) ? r : r + sep))) ? p : null;
}

// The local files a reply's Markdown points at: ![alt](/path) and [label](/path) (also file:// and <…> forms). One
// inside an allowed folder is taken out of the words (an image wholly, a link down to its label) and handed over as a
// file, shown under the words as tell_user's files are. Any other local path stays as the plain text it was, and is
// never served. { text, paths }.
const LOCAL_LINK = /(!?)\[([^\]\n]*)\]\(\s*<?((?:file:\/\/)?\/[^)\s>]+)>?\s*\)/g;
export function localFiles(text, roots) {
  const paths = [];
  const out = String(text).replace(LOCAL_LINK, (all, bang, label, raw) => {
    let p = raw.replace(/^file:\/\//, '');
    try { p = decodeURIComponent(p); } catch {}
    const real = insideAllowed(p, roots);
    if (!real) return all;
    if (!paths.includes(real) && paths.length < 10) paths.push(real);
    return bang ? '' : (label.trim() || basename(real));
  });
  return { text: out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), paths };
}

// chat: createChat's. configDir: where the open turn is kept. roots: allowedRoots(). midTurn: 'join' | 'next'.
export function createTurns({ chat, configDir, roots = allowedRoots({ configDir }), midTurn = 'join', now = Date.now, log = console }) {
  const file = join(configDir, TURN_FILE);
  let turn = null; // { promptId, user, at, took: [message ids], told: [message ids] }
  try { const t = JSON.parse(readFileSync(file, 'utf8')); if (t && typeof t === 'object' && typeof t.at === 'number') turn = { took: [], told: [], ...t }; } catch {}
  let warned = false;

  function keep() {
    try {
      if (!turn) { rmSync(file, { force: true }); return; }
      writeFileSync(`${file}.tmp`, JSON.stringify(turn), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (e) { log.error(`Could not keep Vega's turn: ${e.message}`); }
  }

  const turns = {
    current: () => (turn ? { ...turn, took: [...turn.took], told: [...turn.told] } : null),
    // A hook's payload (vega-hook.js's trim of it). Returns what it did, for the route and the tests.
    event(p = {}) {
      const event = p.hook_event_name;
      if (event === 'UserPromptSubmit') {
        const user = typeof p.prompt === 'string' && p.prompt.startsWith(PREFIX);
        turn = { promptId: p.prompt_id ?? null, user, at: now(), took: user ? chat.given().map(m => m.id) : [], told: [] };
        keep();
        return { turn: user ? 'user' : 'background' };
      }
      if (event === 'PreToolUse') {
        const line = statusFor(p.tool_name, p.tool_input);
        if (!turn?.user) { if (turn && line) chat.ownToolStep?.(line); return { status: null }; } // a step on Home's paper only
        if (line) chat.toolStatus(line, turn.took);
        return { status: line };
      }
      if (event === 'PostToolUse') return {}; // the line stays until the next call; registered so the measurement has it
      if (event === 'Stop') {
        if (p.agent_id) return { ignored: 'subagent' };
        const t = turn;
        if (!t) return { ignored: 'no turn' };
        // Claude Code gives one turn's hooks one prompt_id: another is a Stop from an earlier turn (a spooled copy of
        // one already taken), never this turn's end
        if (t.promptId && p.prompt_id && t.promptId !== p.prompt_id) return { ignored: 'another turn' };
        turn = null;
        keep();
        if (!t.user) return { reply: null };
        const raw = p.last_assistant_message;
        if (typeof raw !== 'string' || !raw.trim()) {
          if (!warned) { warned = true; log.error(`Vega's Stop hook came without last_assistant_message (${raw === undefined ? 'no such field' : 'empty'}): Home asked the user to look at its terminal.`); }
          chat.noReply(t.took);
          return { reply: null, missing: true };
        }
        const { text, paths } = localFiles(raw, roots);
        const r = chat.turnReply(text || raw.trim(), { took: t.took, told: t.told, since: t.at, files: paths });
        return { reply: r.id ?? null };
      }
      return { ignored: event || 'unknown' };
    },
    // A tell_user in this turn (chat.js asks): the user's turn keeps its id, so its Stop doesn't say the same twice
    told(id) { if (turn?.user) { turn.told.push(id); keep(); } },
    inUserTurn: () => !!turn?.user,
    // A user message typed into Vega while a turn runs (chat.js's deliver)
    delivered(m) {
      if (!turn || midTurn !== 'join') return;
      if (!turn.took.includes(m.id)) turn.took.push(m.id);
      turn.user = true;
      keep();
    },
  };
  return turns;
}
