// The colony's resource: the tokens Claude Code has spent, per project, read from the transcripts it already writes under
// <claude dir>/projects/<the session's cwd with every character but a letter or digit turned into "-">/*.jsonl (and the
// subagents' files in the folders beside them). Home's Space theme builds a district per project from it (public/colony.js).
//
// - Vega's own sessions (cwd: <config dir>/billion) are not a district (owner 12/8: "Why does VEGA have a building on the
//   site? It is not a project and it is always on forever."). What they spend outside a project is kept under VEGA, so the
//   total in the corner counts it, but it never takes a plot, never shows in byProject, and never looks busy. A colony.json
//   from before keeps a plot for VEGA: it is let go on load (every other project keeps its plot), and the next project
//   waiting takes the first free one.
// - A worker's sessions (cwd: its worktree, <config dir>/worktrees/<quest id>-<suffix>) count toward its quest's repo
//   (quests.js's card). A finished quest's worktree may be gone, but its transcripts stay, and colony.json remembers each
//   quest's repo while its card is there (quests.json keeps only the last finished ones), so the folder's name alone is
//   enough. A folder of a quest no card ever showed is left unread until one does.
// - What a line counts: an assistant line's message.usage, input_tokens + output_tokens + cache_creation_input_tokens.
//   cache_read_input_tokens is left out on purpose: it is the same context read again on every turn, and counting it
//   would make a long session's tokens grow with the square of its length, not with the work done.
// - Never the message's text: a line is searched for its usage object and its message id only (the last unescaped
//   "usage":{…} of the line, which comes after the content, and the first "id":"msg_…", which comes before it), and
//   only those few bytes are parsed. Claude Code writes one line per content block of a message, each repeating the
//   message's usage as it stood then, so a repeated id adds only what grew since its last line.
// - Each file is read once: colony.json in the config dir keeps how far each file has been read (a byte offset, always at
//   the end of a whole line), the totals per project, and each project's plot on the planet (assignPlots), so a
//   district never moves. A file that shrank was rewritten: it is not counted again.
// - refresh() runs at most every intervalMs (30 s) on a timer, plus soon after a turn ends (nudge(), at most every
//   NUDGE_GAP_MS), so a turn's tokens show while its feedback still means something.
// - The pour (owner 12/7: "if I send a message for project A, then A's site starts building with tokens 'pour' into
//   it"): while a user's turn of Vega's runs (turn(at), from its UserPromptSubmit to its Stop: server/turns.js), the view
//   carries pour: { plots, names, at }: the districts of the projects the turn works on (target(keys), from the Star
//   Quest calls it makes: server/pour.js); plots: [] while it names none (the page pours a send onto the landing pad then,
//   public/colony.js). A project with no district yet (no tokens) is none of the plots until it has one. trickle: the plots
//   of the repos a worker is on now (an in-progress card), a thin steady pour.
// - A turn's own tokens: Vega's transcripts are one folder, so while a user's turn runs (and until the first count a
//   second after its Stop, the one nudge() makes, which reads its last lines) what Vega's sessions spend is held
//   (colony.json's hold), not counted to any district yet. Then it lands: split evenly over the projects the turn worked
//   on, or under VEGA if it touched none (the total only: no district grows for it), so a project Vega works on for the user grows with that work and rises as
//   it crosses a stage, and no district ever loses tokens. Honest within one count: a background turn's tokens counted
//   in that window go with it. The hold is kept in colony.json, so a restart lands it at the first count after.
// - A turn that never tells its end (an interrupt fires no Stop, a crash) pours for POUR_MAX_MS at most.
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'fs';
import { open } from 'fs/promises';
import { homedir } from 'os';
import { basename, dirname, join, relative, resolve } from 'path';

export const VEGA = '@vega'; // the key Vega's own spend is kept under (never a district); a repo's key is its path
export const MAX_PLOTS = 8; // plots a theme can name; a project past the eighth waits for a free one
export const INTERVAL_MS = 30_000;
export const NUDGE_GAP_MS = 5_000;
export const ACTIVE_MS = 10 * 60_000; // a worker's transcript that grew this recently: the district being worked on
const CHUNK = 1 << 20;
export const SETTLE_MS = 1000; // a turn's tokens land on its projects at the first count this long after its Stop
export const POUR_MAX_MS = 20 * 60_000; // a turn open longer (its Stop never came) pours no more
const QUEST_ID = /^([A-Za-z0-9]{1,40})-[0-9a-f]{6}(?:-|$)/; // a worktree's folder: <quest id>-<6 hex> (quests.js), and a folder in it

// Claude Code's folder name for a cwd (server/billion.js hasConversation)
export const projectKey = path => String(path).replace(/[^a-zA-Z0-9]/g, '-');
// A path as Claude Code saw it, links resolved (macOS's /var is /private/var), also when it is gone or not made yet
const real = path => { try { return realpathSync(path); } catch { const up = dirname(path); return up === path ? path : join(real(up), basename(path)); } };
const keysOf = path => [...new Set([projectKey(path), projectKey(real(path))])];

// The end of the JSON value (an object) that starts at i, skipping strings: the index past its closing brace, or -1
function objectEnd(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '"') { for (j++; j < s.length && s[j] !== '"'; j++) if (s[j] === '\\') j++; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j + 1;
  }
  return -1;
}

// One transcript line: { id, tokens } of an assistant message's usage, or null. Only the usage object is parsed
const USAGE = /(?<!\\)"usage":\{/g, ASSISTANT = /(?<!\\)"type":"assistant"/, MSG_ID = /(?<!\\)"id":"(msg_[\w-]{1,80})"/;
export function usageOf(line) {
  if (!line.includes('"usage"') || !ASSISTANT.test(line)) return null;
  let at = -1;
  for (const m of line.matchAll(USAGE)) at = m.index + m[0].length - 1;
  if (at < 0) return null;
  const end = objectEnd(line, at);
  if (end < 0) return null;
  let u;
  try { u = JSON.parse(line.slice(at, end)); } catch { return null; }
  const n = k => (Number.isFinite(u?.[k]) && u[k] > 0 ? u[k] : 0);
  return { id: line.match(MSG_ID)?.[1] ?? null, tokens: n('input_tokens') + n('output_tokens') + n('cache_creation_input_tokens') };
}

// Read a file from entry.at to its end, whole lines only: the tokens they add. entry ({ at, id, n }) is moved on in place
// (async, a chunk at a time, so a long first count never holds the server up)
export async function readNew(file, entry) {
  let size;
  try { size = statSync(file).size; } catch { return 0; }
  if (size < entry.at) { entry.at = size; return 0; } // rewritten, not appended: nothing counted twice
  if (size === entry.at) return 0;
  let fh, added = 0;
  try { fh = await open(file, 'r'); } catch { return 0; }
  try {
    const buf = Buffer.alloc(CHUNK);
    let pos = entry.at, carry = Buffer.alloc(0);
    while (pos < size) {
      const { bytesRead: got } = await fh.read(buf, 0, Math.min(CHUNK, size - pos), pos);
      if (!got) break;
      pos += got;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, got)]) : buf.subarray(0, got);
      const last = data.lastIndexOf(10);
      if (last < 0) { carry = Buffer.from(data); continue; }
      for (const line of data.subarray(0, last).toString('utf8').split('\n')) {
        const u = usageOf(line);
        if (!u) continue;
        if (u.id && u.id === entry.id) { if (u.tokens > entry.n) { added += u.tokens - entry.n; entry.n = u.tokens; } } else { added += u.tokens; entry.id = u.id; entry.n = u.tokens; }
      }
      entry.at = pos - (data.length - last - 1);
      carry = Buffer.from(data.subarray(last + 1));
    }
  } finally { await fh.close(); }
  return added;
}

// The .jsonl files of a project folder: its sessions, and their subagents' (<session>/subagents/*.jsonl)
function transcripts(dir, depth = 0) {
  let ents = [];
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return ents.flatMap(e => (e.isFile() && e.name.endsWith('.jsonl') ? [join(dir, e.name)] : e.isDirectory() && depth < 2 && !e.name.startsWith('.') ? transcripts(join(dir, e.name), depth + 1) : []));
}

// Each project with tokens keeps the plot it was given; a new one takes the first free plot, most tokens first.
// totals: { key: tokens }, plots: { key: index } (changed in place). Returns plots
// VEGA never takes one, and a plot it held is let go (no other project's plot moves).
export function assignPlots(totals, plots, max = MAX_PLOTS) {
  delete plots[VEGA];
  const taken = new Set(Object.values(plots));
  const waiting = Object.keys(totals).filter(k => k !== VEGA && totals[k] > 0 && plots[k] == null).sort((a, b) => totals[b] - totals[a] || a.localeCompare(b));
  for (const k of waiting) {
    let i = 0;
    while (taken.has(i)) i++;
    if (i >= max) break;
    plots[k] = i;
    taken.add(i);
  }
  return plots;
}

// cards(): every quest card ({ id, repo }). onChange(view): the colony changed (a broadcast)
export function createTokens({ configDir, claudeDir = process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude'), cards = () => [], now = Date.now, intervalMs = INTERVAL_MS, onChange = () => {} }) {
  const file = join(configDir, 'colony.json');
  // quests: each quest id's repo, remembered while its card is there, so a quest pruned from quests.json still counts
  // hold: a user's turn's tokens not landed yet ({ n, keys: the projects it worked on, ended: when, null while it runs })
  let data = { files: {}, totals: {}, plots: {}, grew: {}, quests: {}, hold: null };
  try { const d = JSON.parse(readFileSync(file, 'utf8')); if (d && typeof d === 'object') for (const k of Object.keys(data)) if (d[k] && typeof d[k] === 'object') data[k] = d[k]; } catch {}
  // from when Vega had a district: its plot is let go and colony.json saved so now (no other plot moves; the next project
  // waiting takes the free one at the first count)
  const save = () => { try { writeFileSync(`${file}.tmp`, JSON.stringify(data)); renameSync(`${file}.tmp`, file); } catch (err) { console.warn(`colony.json not saved: ${err.message}`); } };
  if (data.plots[VEGA] != null) { delete data.plots[VEGA]; save(); }
  const projects = join(claudeDir, 'projects');
  const vegaDir = join(configDir, 'billion');
  const nameOf = key => (key === VEGA ? 'Vega' : basename(key));

  // A project folder's district key, or null: Vega's, a known quest's repo, or none of ours
  function keyOf(folder, byId, vegaKeys, treeKeys) {
    if (vegaKeys.includes(folder)) return VEGA; // the desk itself: a prefix would take in a billion.bak beside it
    for (const t of treeKeys) {
      if (!folder.startsWith(t)) continue;
      const repo = byId.get(folder.slice(t.length).match(QUEST_ID)?.[1]);
      return repo == null ? null : repo === vegaDir ? VEGA : repo;
    }
    return null;
  }

  const keyFor = k => (k === vegaDir ? VEGA : k); // a quest on Vega's own desk: Vega's, so no district
  let turn = null; // the user's turn of Vega's now: { at, cap: the timer that ends its pour at POUR_MAX_MS }; its projects are data.hold.keys
  if (data.hold && data.hold.ended == null) data.hold.ended = 0; // open when the server stopped: it lands at the first count
  let dirty = false; // the hold landed outside a count: colony.json is written at the next

  let last = '';
  function view() {
    const byProject = Object.entries(data.totals).filter(([k, n]) => k !== VEGA && n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([key, tokens]) => ({ name: nameOf(key), tokens, plot: data.plots[key] ?? null }));
    const t = now(), recent = Object.entries(data.grew).filter(([k, at]) => k !== VEGA && data.totals[k] > 0 && t - at < ACTIVE_MS).sort((a, b) => b[1] - a[1])[0];
    const activeKey = recent ? recent[0] : null;
    // active: its name; activePlot: which district it is (two repos may share a folder name)
    const plotOf = k => (Number.isInteger(data.plots[k]) ? data.plots[k] : null);
    let pour = null;
    if (turn) {
      const keys = data.hold?.keys ?? [], plots = [...new Set(keys.filter(k => k !== VEGA).map(plotOf).filter(p => p != null))];
      pour = { plots, names: keys.filter(k => k !== VEGA).map(nameOf), at: turn.at };
    }
    const trickle = [...new Set(cards().filter(c => c?.state === 'in-progress' && !c.gone && typeof c.repo === 'string').map(c => plotOf(keyFor(c.repo))).filter(p => p != null))].sort((a, b) => a - b);
    // total: every token spent, Vega's own too (the corner's readout); byProject: the districts only
    const total = Object.values(data.totals).reduce((s, n) => s + (Number.isFinite(n) && n > 0 ? n : 0), 0);
    return { type: 'colony-state', total, byProject, active: activeKey && nameOf(activeKey), activePlot: activeKey ? data.plots[activeKey] ?? null : null, pour, trickle };
  }
  // Tell the pages now if what they show changed (a turn began or ended, it touched a project, a worker started)
  function announce() {
    const v = view(), s = JSON.stringify(v);
    if (s !== last && !closed) { last = s; onChange(v); }
    return v;
  }

  // Land the held tokens: split over the projects the turn worked on, else under VEGA (the total, no district). Returns whether any landed
  function land() {
    const h = data.hold;
    data.hold = null;
    if (!h) return false;
    dirty = true;
    const keys = (h.keys ?? []).filter(k => k !== VEGA), n = Number.isFinite(h.n) && h.n > 0 ? h.n : 0;
    if (!n) return false;
    if (!keys.length) { data.totals[VEGA] = (data.totals[VEGA] || 0) + n; return true; }
    const share = Math.floor(n / keys.length);
    keys.forEach((k, j) => { data.totals[k] = (data.totals[k] || 0) + share + (j === 0 ? n - share * keys.length : 0); });
    return true;
  }
  // A turn ended a second ago or more: its tokens land (at the end of a count, which has read its last lines)
  const settle = () => (data.hold && data.hold.ended != null && now() - data.hold.ended >= SETTLE_MS ? land() : false);

  async function scan() {
    let folders = [];
    try { folders = readdirSync(projects, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return false; }
    for (const c of cards()) if (c?.id && typeof c.repo === 'string') data.quests[c.id] = c.repo;
    const byId = new Map(Object.entries(data.quests));
    const vegaKeys = keysOf(vegaDir), treeKeys = keysOf(join(configDir, 'worktrees')).map(k => `${k}-`);
    let changed = false;
    for (const folder of folders) {
      if (closed) return false;
      const key = keyOf(folder, byId, vegaKeys, treeKeys);
      if (!key) continue;
      for (const f of transcripts(join(projects, folder))) {
        const rel = relative(projects, f), entry = data.files[rel] ??= { at: 0, id: null, n: 0 };
        const before = entry.at, added = await readNew(f, entry);
        if (entry.at !== before) changed = true;
        if (added > 0 && key === VEGA && data.hold) data.hold.n = (data.hold.n || 0) + added; // a user's turn's: held until it lands
        else if (added > 0) { data.totals[key] = (data.totals[key] || 0) + added; data.grew[key] = Math.max(data.grew[key] || 0, (() => { try { return statSync(f).mtimeMs; } catch { return now(); } })()); }
      }
    }
    if (settle() || dirty) changed = true;
    dirty = false;
    const plots = JSON.stringify(data.plots);
    assignPlots(data.totals, data.plots);
    if (JSON.stringify(data.plots) !== plots) changed = true;
    if (changed && !closed) save();
    return changed;
  }

  // Scan now and tell the pages if what they show changed. One scan at a time: a refresh asked for during one waits for it
  // and runs once after
  let running = null, again = false;
  async function refresh() {
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        try { await scan(); } catch (err) { console.warn(`Counting tokens failed: ${err.message}`); }
      } while (again && !closed);
      return announce();
    })().finally(() => { running = null; if (again && !closed) refresh(); }); // asked for in the gap after the loop's last check
    return running;
  }

  let lastNudge = 0, nudgeTimer = null;
  // A turn ended (Vega's or a worker's): count again in a moment, once its transcript has its last line
  function nudge(delayMs = 1500) {
    if (nudgeTimer) return;
    const wait = Math.max(delayMs, lastNudge + NUDGE_GAP_MS - now());
    nudgeTimer = setTimeout(() => { nudgeTimer = null; lastNudge = now(); refresh(); }, wait);
    nudgeTimer.unref?.();
  }

  // A user's turn of Vega's began (at: when, as turns.js keeps it) or ended (null). Idempotent: called after every hook
  function setTurn(at) {
    if (at != null && now() - at > POUR_MAX_MS) at = null; // its Stop never came (an interrupt, a crash): it pours no more
    if (at != null && turn?.at === at) return;
    if (turn) { clearTimeout(turn.cap); turn = null; if (data.hold && data.hold.ended == null) data.hold.ended = now(); }
    if (at != null) {
      land(); // an earlier turn's tokens not landed yet go where it worked, now
      data.hold = { n: 0, keys: [], ended: null };
      turn = { at, cap: setTimeout(() => setTurn(null), Math.max(0, at + POUR_MAX_MS - now()) + 50) };
      turn.cap.unref?.();
    }
    announce();
    if (at == null && data.hold) nudge(SETTLE_MS + 500);
  }
  // The open turn works on these projects (server/pour.js's keys): the pour goes to their districts from now on
  function target(keys) {
    if (!turn || !data.hold) return false;
    let added = false;
    for (const k of keys.map(keyFor)) if (typeof k === 'string' && k && !data.hold.keys.includes(k)) { data.hold.keys.push(k); added = true; }
    if (added) announce();
    return added;
  }
  // Every key a project's name may match (server/pour.js named): the districts there are
  const named = () => Object.keys(data.totals).filter(k => k !== VEGA).map(key => ({ key, name: nameOf(key) }));

  let closed = false;
  const timer = intervalMs > 0 ? setInterval(refresh, intervalMs) : null;
  timer?.unref?.();
  if (existsSync(projects)) setImmediate(refresh); // the first count after the server is up, not in its way
  return { view, refresh, nudge, announce, turn: setTurn, target, named, close() { closed = true; clearInterval(timer); clearTimeout(nudgeTimer); clearTimeout(turn?.cap); return running ?? Promise.resolve(); } };
}
