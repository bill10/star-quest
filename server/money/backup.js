// Weekly backup (docs/designs/money-v2.md, "Port map": Backups). A port of Finnamon's finnamon/backup.py:
// VACUUM INTO money/backups/finnamon-YYYY-MM-DD.db (0600, folder 0700), the newest KEEP kept.
//
//     maybe(db, configDir)   from the count cycle: backs up when a week has passed, never throws
//     run(db, configDir)     one backup now, then prune
//
// A failure is logged and kept in state.backup_error; it never blocks a sync. M2's finnamon-before-import-*.db
// copies share the folder and never match the weekly pattern, so pruning leaves them alone.
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, chmodSync } from 'fs';
import { join } from 'path';
import { getState, moneyDir, nowLocal, setState } from './store.js';

export const KEEP = 8;
export const EVERY_DAYS = 7;
export const RETRY_HOURS = 6; // after a failure (a full disk, say), not a full-size VACUUM INTO every sync

export const backupDir = configDir => join(moneyDir(configDir), 'backups');
export const backups = configDir => {
  try { return readdirSync(backupDir(configDir)).filter(f => /^finnamon-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().map(f => join(backupDir(configDir), f)); } catch { return []; }
};

// fsync, replaceable by a test (Finnamon's tests monkeypatch os.fsync)
export const io = { fsync: fsyncSync };

export function run(db, configDir, keep = KEEP) {
  const dest = copy(db, configDir, `finnamon-${nowLocal().slice(0, 10)}.db`);
  for (const old of backups(configDir).slice(0, -keep)) rmSync(old, { force: true });
  return dest;
}

// One copy of the store under a name of its own, in the backups folder (Star Quest's: Remove repeats' before-copy, which
// the weekly pattern never matches, so pruning leaves it and a second removal the same day doesn't overwrite it)
export function copy(db, configDir, name) {
  const d = backupDir(configDir);
  mkdirSync(d, { recursive: true, mode: 0o700 });
  chmodSync(d, 0o700);
  const dest = join(d, name);
  const tmp = `${dest}.tmp`; // not a backup until it is whole: a kill mid-copy leaves only a .tmp
  rmSync(tmp, { force: true });
  closeSync(openSync(tmp, 'wx', 0o600)); // VACUUM INTO accepts an empty file: it is 0600 from the start
  try {
    db.prepare('VACUUM INTO ?').run(tmp);
    const fd = openSync(tmp, 'r'); // SQLite does not sync a VACUUM INTO target
    try { io.fsync(fd); } finally { closeSync(fd); }
    renameSync(tmp, dest); // a second run the same day replaces that day's copy, only once the new one is whole
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  return dest;
}

const after = (db, t, mod) => !!db.prepare("SELECT ? > datetime('now','localtime', ?) AS r").get(t, mod).r;

export function maybe(db, configDir) {
  try {
    const last = getState(db, 'last_backup_at'), err = getState(db, 'backup_error');
    if (err && after(db, err.slice(0, 19), `-${RETRY_HOURS} hours`)) return null;
    if (last && after(db, last, `-${EVERY_DAYS} days`)) return null;
    const dest = run(db, configDir);
    setState(db, 'last_backup_at', nowLocal());
    setState(db, 'backup_error', null);
    return dest;
  } catch (e) { // a backup must never cost a sync
    console.error('Money: the weekly backup failed:', e?.message ?? e);
    try { setState(db, 'backup_error', `${nowLocal()} ${e?.name ?? 'Error'}: ${e?.message ?? e}`.slice(0, 300)); } catch {}
    return null;
  }
}
