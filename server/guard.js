// The money ban, enforced (docs/designs/money-v2.md "Build order" M0; the first design's S1, money-subapp.md
// section 5). Workers (the Claude Code sessions Star Quest starts for quests) must never read or write the money
// store (<config dir>/money, and ~/.star-quest/money whatever STAR_QUEST_DIR says), ~/.finnamon, or the secrets
// Star Quest already keeps in its config dir: the agents' MCP tokens and their hook tokens, Vega's and each worker's (mcp/), the remote
// devices' sign-in (remote-token), an update's handed-over per-start token (restart-handoff.json) and config.json
// (the money webhook token lands there). Vega reaches money only through Star Quest's own tools (M4), so its
// settings ban the money store and ~/.finnamon too; the other secrets are its own to run with.
//
// Two layers ride in each spawn's --settings (both hold under --dangerously-skip-permissions):
// - permissions.deny: Read and Edit rules (Edit covers Write) on the folders and files, and Bash rules on commands naming them.
// - a PreToolUse hook on every tool: this file, run as a script. It reads the hook's JSON on stdin and refuses
//   (exit 2, the reason on stderr, which Claude Code hands the model) any call whose paths reach a protected
//   one: absolute, relative to the session's folder, ~ and $HOME spellings, globs, and symlinks (each path is
//   resolved through its deepest existing folder). Star Quest's own MCP tools are left alone: the server is what
//   guards them, and their text (a quest's brief, a summary) may name the paths without touching them.
//
// Limit, said plainly: workers run as the same Unix user, so this is defence in depth, not isolation. A script
// that builds the path at run time gets past a string guard; Claude Code's sandbox would cover that, but workers
// don't run sandboxed (it would wall off git's shared folder, the network and the toolchains they use).
import { existsSync, readFileSync, realpathSync } from 'fs';
import { homedir } from 'os';
import { dirname, isAbsolute, join, resolve, sep } from 'path';
import { fileURLToPath } from 'url';

export const GUARD_FILE = fileURLToPath(import.meta.url);
export const SCOPES = ['worker', 'vega'];
const SECRET_FILES = ['mcp', 'remote-token', 'restart-handoff.json', 'config.json']; // in the config dir, workers only

export const defaultConfigDir = (env = process.env, home = homedir()) => env.STAR_QUEST_DIR || join(home, '.star-quest');

// The protected paths, absolute: each one and everything under it
export function protectedPaths({ configDir = defaultConfigDir(), home = homedir(), scope = 'worker' } = {}) {
  const list = [join(configDir, 'money'), join(home, '.star-quest', 'money'), join(home, '.finnamon'),
    ...(scope === 'worker' ? SECRET_FILES.map(f => join(configDir, f)) : [])];
  return [...new Set(list.map(p => resolve(p)))];
}

// The folders that hold a protected path (the config dir), other than home and /: naming one whole (cp -r, grep -r,
// find, a Glob rooted there) reaches inside, so the folder itself is refused too. Its other children stay open.
const holders = (paths, home) => [...new Set(paths.map(dirname))].filter(d => d !== resolve(home) && d !== dirname(d));

// How the path reads in a command when it is spelled some other way ($H/.finnamon, cd ~ && cat .star-quest/money):
// from home when it is under home, else its last two parts.
function tailOf(p, home) {
  const h = resolve(home) + sep;
  return p.startsWith(h) ? p.slice(h.length) : p.split(sep).slice(-2).join('/');
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Claude Code's permission rules: "//" starts an absolute path, "~/" one from home; Bash rules match the
// whole command, * anywhere. Edit rules cover Write too: Claude Code 2.1.330 warns that a Write(path) rule never
// matches, so there are none.
export function denyRules(paths, home = homedir()) {
  const h = resolve(home) + sep, rules = [];
  for (const p of paths) {
    const spellings = [`/${p}`, ...(p.startsWith(h) ? [`~/${p.slice(h.length)}`] : [])];
    for (const tool of ['Read', 'Edit']) for (const s of spellings) rules.push(`${tool}(${s})`, `${tool}(${s}/**)`);
    rules.push(`Bash(*${tailOf(p, home)}*)`);
  }
  return [...new Set(rules)];
}

const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
// The settings that carry both layers, for a spawn's --settings (merged with mergeSettings)
export function guardSettings({ configDir = defaultConfigDir(), home = homedir(), scope = 'worker', node = process.execPath } = {}) {
  const command = [node, GUARD_FILE, '--scope', scope, '--config-dir', resolve(configDir), '--home', resolve(home)].map(q).join(' ');
  return {
    permissions: { deny: denyRules(protectedPaths({ configDir, home, scope }), home) },
    hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command, timeout: 10 }] }] },
  };
}

// Two settings objects as one: b's keys win, except permissions' lists and the hooks' events, which add up
export function mergeSettings(a = {}, b = {}) {
  const out = { ...a, ...b };
  if (a.permissions || b.permissions) {
    out.permissions = { ...a.permissions, ...b.permissions };
    for (const k of ['allow', 'deny', 'ask']) {
      const l = [...(a.permissions?.[k] ?? []), ...(b.permissions?.[k] ?? [])];
      if (l.length) out.permissions[k] = [...new Set(l)];
    }
  }
  if (a.hooks || b.hooks) {
    out.hooks = { ...a.hooks };
    for (const [event, list] of Object.entries(b.hooks ?? {})) out.hooks[event] = [...(out.hooks[event] ?? []), ...list];
  }
  return out;
}

// Which of a tool's inputs are paths. A tool not named here has every string it was given looked at, except
// these, whose text only talks: subagents' briefs, to-do lists, questions, Star Quest's own tools.
const PATH_FIELDS = { Read: ['file_path'], Write: ['file_path'], Edit: ['file_path'], MultiEdit: ['file_path'], NotebookEdit: ['notebook_path'],
  NotebookRead: ['notebook_path'], LS: ['path'], Grep: ['path', 'glob'], Glob: ['path', 'pattern'], Bash: ['command'] };
const EXEMPT = /^(mcp__star-quest__.*|Agent|Task|TodoWrite|TaskCreate|TaskUpdate|TaskGet|TaskList|TaskOutput|SendMessage|AskUserQuestion|ExitPlanMode|EnterPlanMode)$/;
const GLOB = /[*?[]/;

// A path resolved through its deepest folder that exists, so a symlink on the way reads as where it leads
function real(p) {
  let head = p, rest = [];
  while (!existsSync(head)) { if (dirname(head) === head) return p; rest.unshift(head.slice(dirname(head).length).replace(/^[/\\]/, '')); head = dirname(head); }
  try { return join(realpathSync(head), ...rest); } catch { return p; }
}
const lc = s => s.toLowerCase(); // macOS's disks don't care about case, so neither does the guard
const inside = (p, root) => { const a = lc(p), r = lc(root); return a === r || a.startsWith(r.endsWith(sep) ? r : r + sep); };

// A shell glob segment as a regex: * and ? never match a leading dot (as the shell has it), ** matches anything
function globRe(seg) {
  let re = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === '*') re += (i === 0 ? '(?!\\.)' : '') + '[^/]*';
    else if (c === '?') re += (i === 0 ? '(?!\\.)' : '') + '[^/]';
    else if (c === '[') { const j = seg.indexOf(']', i + 1); if (j < 0) re += '\\['; else { re += `[${seg.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`; i = j; } }
    else re += esc(c);
  }
  return new RegExp(`^${re}$`, 'i');
}

// One word of a command or one path input, as the path it names (relative to base; ~, ~user, $HOME, file://)
function expand(word, base, home) {
  let w = word.replace(/^file:\/\//, '');
  if (w === '~' || w.startsWith('~/')) w = home + w.slice(1);
  else if (/^~[\w.-]+(\/|$)/.test(w)) w = join(dirname(home), w.slice(1));
  return isAbsolute(w) ? resolve(w) : resolve(base, w);
}

// The protected path a word reaches, or null. guarded: [{ path, real }] for the protected paths and their holders.
function reaches(word, base, ctx) {
  if (!word) return null;
  const { home, guarded, holderSet } = ctx;
  const hit = p => {
    for (const g of guarded) {
      if (g.holder ? lc(p) === lc(g.path) || lc(p) === lc(g.real) : inside(p, g.path) || inside(p, g.real)) return g.path;
    }
    return null;
  };
  if (!GLOB.test(word)) { const p = expand(word, base, home); return hit(p) || hit(real(p)); }
  // A glob: the folder before its first wild part, and that part. It reaches a protected path when the folder is
  // inside one, when the part matches one of the folder's protected children, or when ** walks down to one.
  const at = word.search(GLOB), cut = word.lastIndexOf('/', at);
  const dirWord = cut < 0 ? '.' : word.slice(0, cut) || '/';
  const seg = word.slice(cut + 1).split('/')[0];
  const d = expand(dirWord, base, home), dr = real(d);
  const inHit = hit(d) || hit(dr);
  if (inHit && !holderSet.has(lc(inHit))) return inHit;
  for (const g of guarded) {
    for (const p of [g.path, g.real]) {
      const parent = dirname(p);
      if ((lc(parent) === lc(d) || lc(parent) === lc(dr)) && globRe(seg).test(p.slice(parent.length + 1))) return g.path;
      if (seg.includes('**') && (inside(p, d) || inside(p, dr))) return g.path;
    }
  }
  return null;
}

function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => strings(x, out));
  return out;
}

// The hook's check: { tool_name, tool_input, cwd } -> null when allowed, else what the refusal says.
// opts: { configDir, home, scope }
export function checkToolCall({ tool_name: tool = '', tool_input: input = {}, cwd = process.cwd() } = {}, opts = {}) {
  if (EXEMPT.test(tool)) return null;
  const home = resolve(opts.home || homedir());
  const paths = protectedPaths({ ...opts, home });
  const hs = holders(paths, home);
  const guarded = [...paths.map(p => ({ path: p, real: real(p) })), ...hs.map(p => ({ path: p, real: real(p), holder: true }))];
  const ctx = { home, guarded, holderSet: new Set(hs.map(lc)) };
  const tails = paths.map(p => ({ p, re: new RegExp(`(^|[\\s'"\`=:/~(])${esc(tailOf(p, home))}($|[^A-Za-z0-9_-])`, 'i') }));
  const base = resolve(cwd || process.cwd());
  // The inputs to look at, each with the folder its relative paths start from
  let inputs;
  if (PATH_FIELDS[tool]) {
    const root = typeof input.path === 'string' && input.path ? expand(input.path, base, home) : base;
    inputs = PATH_FIELDS[tool].filter(f => typeof input[f] === 'string' && input[f]).map(f => ({ text: input[f], base: (tool === 'Glob' && f === 'pattern') || (tool === 'Grep' && f === 'glob') ? root : base, word: tool !== 'Bash' }));
  } else inputs = strings(input).map(text => ({ text, base, word: false }));
  for (const { text, base: b, word } of inputs) {
    const t = tails.find(x => x.re.test(text));
    let found = t?.p ?? null;
    if (!found) {
      const s = text.replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, home);
      const words = word ? [s] : s.split(/[\s'"`;|&<>(){}=,]+/);
      for (const w of words) if ((found = reaches(w, b, ctx))) break;
    }
    if (found) {
      return `Star Quest refused this ${tool || 'tool'} call: it reaches ${found}, which ${opts.scope === 'vega' ? 'Vega reaches only through Star Quest\'s own tools' : 'workers may never read or write'} (the money store, Finnamon's folder and Star Quest's secrets). `
        + 'Leave it alone and carry on with the quest. If you were only writing about the path (a commit message, a pull request body), put the text in a file with Write and pass the file instead.';
    }
  }
  return null;
}

// As a PreToolUse hook: node server/guard.js --scope worker|vega --config-dir <dir> --home <dir>, the hook's JSON
// on stdin. Exit 0 allows the call; exit 2 refuses it with the reason on stderr. Input it can't read is refused:
// a guard that fails open is no guard.
function main(argv) {
  const arg = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const scope = SCOPES.includes(arg('--scope')) ? arg('--scope') : 'worker';
  let call;
  try { call = JSON.parse(readFileSync(0, 'utf8')); } catch (e) {
    process.stderr.write(`Star Quest's guard could not read this tool call (${e.message}), so it was refused.\n`);
    process.exit(2);
  }
  const reason = checkToolCall(call, { scope, configDir: arg('--config-dir'), home: arg('--home') });
  if (reason) { process.stderr.write(`${reason}\n`); process.exit(2); }
  process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === GUARD_FILE) main(process.argv.slice(2));
