// Vega's desk files, measured before a cycle: STATE.md, CLAUDE.md and each file CLAUDE.md imports with an
// @-line other than CHARTER.md (Star Quest rewrites the charter, so it never counts). A file over its limit adds
// one line to the cycle's prompt, so Vega prunes it (the charter's "Keeping your files small"). No model call.
//
// Once a file is flagged it is not flagged again for FLAG_AGAIN_MS, unless it grows another GROWTH past the size
// it had then. desk-size.json in the config dir: { [name]: { at, bytes } }, the last flag of each file.
// config.json's deskSizeLimits: { state, claude, import } in KB overrides DESK_LIMITS.
import { readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import { isAbsolute, join, normalize } from 'path';
import { readConfig } from './remote.js';

const KB = 1024;
// STATE.md is meant to be one screen; CLAUDE.md's own text is the user's rules, so it gets more room; an
// imported index (a memory index, say) is read every turn like the rest.
export const DESK_LIMITS = { state: 8 * KB, claude: 10 * KB, import: 8 * KB };
export const FLAG_AGAIN_MS = 24 * 60 * 60_000;
export const GROWTH = 0.2;
const STATE_FILE = 'desk-size.json';

const size = path => { try { const s = statSync(path); return s.isFile() ? s.size : null; } catch { return null; } };

// The files CLAUDE.md imports: lines that are a bare `@path`, inside the desk only (never ~ or an absolute
// path, never one that climbs out), CHARTER.md left out. Paths as written, relative to the desk.
export function deskImports(text) {
  const out = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*@(\S+)\s*$/.exec(line);
    if (!m) continue;
    const p = m[1];
    if (p.startsWith('~') || isAbsolute(p)) continue;
    const n = normalize(p);
    if (n.startsWith('..') || n.toLowerCase() === 'charter.md' || out.includes(n)) continue;
    out.push(n);
  }
  return out;
}

// limits: { state, claude, import } in bytes. config.json's deskSizeLimits (KB) over DESK_LIMITS.
export function deskLimits(configDir) {
  const raw = configDir ? readConfig(configDir).deskSizeLimits : null;
  const limits = { ...DESK_LIMITS };
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(limits)) if (Number.isFinite(raw[k]) && raw[k] > 0) limits[k] = Math.round(raw[k] * KB);
  }
  return limits;
}

// Every file measured: [{ name, bytes, limit }], missing ones left out.
export function measureDesk(dir, limits = DESK_LIMITS) {
  const files = [];
  const add = (name, limit) => { const bytes = size(join(dir, name)); if (bytes != null) files.push({ name, bytes, limit }); };
  add('STATE.md', limits.state);
  add('CLAUDE.md', limits.claude);
  let rules = '';
  try { rules = readFileSync(join(dir, 'CLAUDE.md'), 'utf8'); } catch {}
  for (const name of deskImports(rules)) add(name, limits.import);
  return files;
}

// The files to flag now: over their limit, and not flagged in the last FLAG_AGAIN_MS unless grown GROWTH since.
// flags: desk-size.json's. Returns { over, flags } with flags updated for those in over.
export function dueFlags(files, flags = {}, now = Date.now()) {
  const next = { ...flags }, over = [];
  for (const f of files) {
    if (f.bytes <= f.limit) { delete next[f.name]; continue; } // pruned: the next time it grows past counts afresh
    const last = flags[f.name];
    if (last && now - last.at < FLAG_AGAIN_MS && now >= last.at && f.bytes < last.bytes * (1 + GROWTH)) continue;
    over.push(f);
    next[f.name] = { at: now, bytes: f.bytes };
  }
  return { over, flags: next };
}

const kb = b => `${Math.max(1, Math.round(b / KB))} KB`;
export const sizeLine = f => `${f.name} is ${kb(f.bytes)} (limit ${kb(f.limit)}): review and prune it this cycle (see CHARTER.md, Keeping your files small).`;

// This cycle's check: { note, record() }. note: the prompt's addition ('' when none). record() saves those files as
// flagged in desk-size.json; call it only once the prompt is sure to be typed, so a launch that never starts doesn't
// use the warning up. Nothing until First run is done (STATE.md's "Status: introduction done"): a cycle then does
// nothing, so the warning would be spent unread. Stateless in memory, so the heartbeat and the restart prompt can each use it.
export function deskSizeCheck({ configDir, dir = join(configDir, 'billion'), now = Date.now() }) {
  const file = join(configDir, STATE_FILE);
  let state = '';
  try { state = readFileSync(join(dir, 'STATE.md'), 'utf8'); } catch {}
  if (!/^Status: introduction done/m.test(state)) return { note: '', record() {} };
  let flags = {};
  try { flags = JSON.parse(readFileSync(file, 'utf8')) || {}; } catch {}
  const { over, flags: next } = dueFlags(measureDesk(dir, deskLimits(configDir)), flags, now);
  return {
    note: over.map(sizeLine).join(' '),
    record() {
      if (JSON.stringify(next) === JSON.stringify(flags)) return;
      try { writeFileSync(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 }); renameSync(`${file}.tmp`, file); }
      catch (err) { console.error('Could not save the desk size flags:', err.message); }
    },
  };
}

// The heartbeat's: the note, recorded at once (it is called only as the prompt is sent).
export function deskSizeNote(opts) {
  const c = deskSizeCheck(opts);
  c.record();
  return c.note;
}
