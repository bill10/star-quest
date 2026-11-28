// Bring your Finnamon database (docs/designs/money-v2.md, "Moving from Finnamon on another computer"): a finnamon.db
// and secrets.toml copied from another computer become Star Quest's money store, with nothing re-imported.
//
// Two ways in, one flow. The files land in the drop folder, <config dir>/money/import/ (0700): copied there by hand, or
// uploaded by Settings' Money plate (upload()). Then:
//
//   check(configDir)   the dry run. Copies the dropped files to a staging folder and opens the copy read-only, never
//                      the original: integrity_check, every schema_migrations name one Star Quest knows (a newer
//                      Finnamon's is refused with NewerDatabaseError's words), what's inside, the migrations that would
//                      run, secrets.toml parsed (presence and counts only, never a value), what the store holds now.
//                      Saves the same report as JSON beside the files (import/finnamon-dry-run.json). Changes no file.
//   run(configDir, { replace })
//                      the real thing, after the plate's confirm. Checks again from scratch, then: backs up any
//                      existing store (backups/finnamon-before-import-<stamp>.db), VACUUM INTO a new store from the
//                      staged copy (folding in its -wal), the runner (only the newer migrations and Star Quest's 100+),
//                      state sq_alerts_from = the newest alert id, the secrets merged into money/secrets.toml (0600;
//                      [telegram] left behind; a different [plaid] client_id stops it), and import/ emptied, its
//                      secrets.toml overwritten before it is unlinked. Everything is built in a work folder first and
//                      swapped in last, so a failure leaves the old store and secrets as they were.
//
// The proving sync (M4) runs after run(), in the route, with the count timer held (server/money/timer.js prove()).
// Everything here is synchronous (node:sqlite is), except upload().
import { DatabaseSync } from 'node:sqlite';
import { closeSync, copyFileSync, createWriteStream, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'fs';
import { basename, join } from 'path';
import { randomBytes } from 'crypto';
import { Transform } from 'stream';
import { pathToFileURL } from 'url';
import { pipeline } from 'stream/promises';
import { DB_FILE, NewerDatabaseError, connect, dbPath, ensureMoneyDir, holdsData, migrationNames, moneyDir, nowLocal, setState } from './store.js';
import * as secrets from './secrets.js';

export const IMPORT_DIR = 'import';
export const REPORT_FILE = 'finnamon-dry-run.json';
export const importDir = configDir => join(moneyDir(configDir), IMPORT_DIR);
export const backupsDir = configDir => join(moneyDir(configDir), 'backups');
export const MAX_DB_BYTES = 8 * 1024 ** 3; // a picked database; Finnamon's are tens of MB
export const MAX_SECRETS_BYTES = 64 * 1024;

// The counts the report gives, table by table (a table an older Finnamon lacks counts as 0)
export const COUNTED = ['owners', 'items', 'accounts', 'transactions', 'balances', 'holdings', 'budgets', 'alerts', 'properties'];

// A failure the user reads: plain words, never a path or a secret. code: what the plate does with it.
export class ImportError extends Error {
  constructor(message, code = 'MONEY_IMPORT', report = null) { super(message); this.name = 'ImportError'; this.code = code; this.report = report; }
}

// Finance is installed while its Install is recorded (server/skill-packages.js)
export function financeInstalled(configDir) {
  try { return JSON.parse(readFileSync(join(configDir, 'skill-installs.json'), 'utf8'))?.finance?.kind === 'builtin'; } catch { return false; }
}

const isFile = p => { try { return statSync(p).isFile(); } catch { return false; } };
const sizeOf = p => { try { return statSync(p).size; } catch { return 0; } };
const stamp = (d = new Date()) => nowLocal(d).replace(/[: ]/g, '-').replace(/-(\d\d)-(\d\d)-(\d\d)$/, '-$1$2$3'); // 2026-11-20-183005
const tmpName = (dir, what) => join(dir, `.${what}-${randomBytes(6).toString('hex')}`);
const mkdir700 = d => { mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };

// What is in the drop folder: { files: [{ name, size }], db, wal, shm, secrets, problem }
export function listDrop(configDir) {
  const dir = importDir(configDir);
  let names = [];
  try { names = readdirSync(dir).filter(n => !n.startsWith('.') && isFile(join(dir, n))).sort(); } catch {}
  const files = names.map(name => ({ name, size: sizeOf(join(dir, name)) }));
  const dbs = names.filter(n => /\.db$/i.test(n));
  const db = dbs.includes(DB_FILE) ? DB_FILE : dbs.length === 1 ? dbs[0] : null;
  const problem = !db && dbs.length > 1
    ? `The drop folder has ${dbs.length} databases (${dbs.join(', ')}). Keep only the one to bring over, or name it ${DB_FILE}.`
    : null;
  return {
    files, db, problem,
    wal: !!db && names.includes(`${db}-wal`) && sizeOf(join(dir, `${db}-wal`)) > 0,
    shm: !!db && names.includes(`${db}-shm`),
    secrets: names.includes(secrets.SECRETS_FILE),
  };
}

const tableSet = db => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')").all().map(r => r.name));
const colSet = (db, t) => new Set(db.prepare(`PRAGMA table_info("${t}")`).all().map(r => r.name));
const count = (db, tables, t, where = '') => (tables.has(t) ? Number(db.prepare(`SELECT COUNT(*) AS n FROM "${t}"${where}`).get().n) : 0);
const mask = s => (s ? `…${String(s).slice(-4)}` : null); // a client_id is named by its last 4 characters, never in full

// What a store (an existing one, or the staged copy) holds, read on an open connection
function contents(db) {
  const tables = tableSet(db);
  const counts = Object.fromEntries(COUNTED.map(t => [t, count(db, tables, t)]));
  counts.openAlerts = count(db, tables, 'alerts', ' WHERE resolved_at IS NULL');
  const hasSource = tables.has('items') && colSet(db, 'items').has('source');
  const banks = tables.has('items') ? db.prepare(`SELECT i.item_id, i.institution, ${hasSource ? 'i.source' : "'plaid' AS source"}, i.status, i.last_synced_at,
      i.created_at, (SELECT COUNT(*) FROM accounts a WHERE a.item_id = i.item_id) AS accounts FROM items i ORDER BY i.institution COLLATE NOCASE, i.item_id`).all()
    .map(r => ({ id: r.item_id, name: r.institution || r.item_id, source: r.source, status: r.status, lastSynced: r.last_synced_at, created: r.created_at, accounts: Number(r.accounts) }))
    : [];
  const span = tables.has('transactions') ? db.prepare('SELECT MIN(date) AS first, MAX(date) AS last FROM transactions').get() : {};
  const plaid = banks.filter(b => b.source === 'plaid');
  const lastSync = plaid.map(b => b.lastSynced).filter(Boolean).sort().pop() ?? null;
  const st = tables.has('state') ? key => db.prepare('SELECT value FROM state WHERE key=?').get(key)?.value ?? null : () => null;
  return {
    tables, counts, banks,
    transactions: { first: span.first ?? null, last: span.last ?? null },
    asOf: lastSync, // the other Mac's last sync: what the figures are as of
    demo: !!st('demo'),
    newestAlert: tables.has('alerts') ? Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM alerts').get().m) : 0,
    edits: count(db, tables, 'sq_account_prefs') + count(db, tables, 'sq_property_meta') + count(db, tables, 'sq_imports'),
    household: household(db, tables),
  };
}

// Banks and accounts as the Backpack counts them (purse.js accounts().counts): one bank per institution, whatever its
// links (a Plaid link and a file at one bank are one bank), things by hand no bank; accounts without mirrors
function household(db, tables) {
  if (!tables.has('items')) return { banks: 0, accounts: 0 };
  const byhand = tables.has('sq_items') ? " AND item_id NOT IN (SELECT item_id FROM sq_items WHERE provider = 'byhand')" : '';
  // folded in JS, as purse.js folds it (SQLite's lower() folds ASCII only: "Crédit" and "CRÉDIT" would be two)
  const banks = new Set(db.prepare(`SELECT institution, item_id FROM items WHERE 1${byhand}`).all().map(r => String(r.institution || r.item_id).toLowerCase())).size;
  const mirrors = tables.has('accounts') && colSet(db, 'accounts').has('mirror_of') ? ' WHERE mirror_of IS NULL' : '';
  return { banks, accounts: count(db, tables, 'accounts', mirrors) };
}

// A read-only connection that leaves no trace: with no -wal beside it (nothing has it open, everything checkpointed) it
// is opened immutable, so SQLite makes no -wal or -shm next to it; otherwise as a plain reader of the files there are.
function openQuiet(path) {
  if (existsSync(`${path}-wal`)) return new DatabaseSync(path, { readOnly: true });
  const url = pathToFileURL(path);
  url.searchParams.set('immutable', '1');
  return new DatabaseSync(url, { readOnly: true });
}

// The store Star Quest has now: { exists, hasData, banks, accounts, transactions, since, edits }
function currentStore(configDir) {
  const p = dbPath(configDir);
  if (!existsSync(p) || sizeOf(p) === 0) return { exists: false, hasData: false };
  let db;
  try {
    db = openQuiet(p);
    db.exec('PRAGMA busy_timeout=5000');
    const c = contents(db);
    const since = c.banks.map(b => b.created).filter(Boolean).sort()[0] ?? null;
    return { exists: true, hasData: holdsData(c.counts), banks: c.household.banks, accounts: c.household.accounts,
      transactions: c.counts.transactions, since, edits: c.edits };
  } catch {
    return { exists: true, hasData: true, unreadable: true }; // never replaced without the second confirm
  } finally { try { db?.close(); } catch {} }
}

// Copy the dropped database (and its -wal) to a fresh staging folder: { dir, path }. The -shm is never copied:
// SQLite rebuilds it, and one from another machine describes a -wal that may not match.
function stage(configDir, drop) {
  const dir = mkdir700(tmpName(moneyDir(configDir), 'staging'));
  const path = join(dir, DB_FILE), src = join(importDir(configDir), drop.db);
  copyFileSync(src, path);
  if (drop.wal) copyFileSync(`${src}-wal`, `${path}-wal`);
  return { dir, path };
}

// The dry run's report, and the staged copy it read (the caller removes it). Throws only on a broken drop folder.
function inspect(configDir, { migrations } = {}) {
  const drop = listDrop(configDir);
  if (drop.problem) throw new ImportError(drop.problem, 'MONEY_IMPORT_DROP');
  if (!drop.db) throw new ImportError(`There's no database to bring over yet. Copy ${DB_FILE} (and ${secrets.SECRETS_FILE}) into the drop folder, or pick them in Settings.`, 'MONEY_IMPORT_EMPTY');
  const blockers = [], warnings = [];
  const report = {
    checkedAt: nowLocal(), ok: false, blockers, warnings,
    source: { db: drop.db, size: sizeOf(join(importDir(configDir), drop.db)), wal: drop.wal, secrets: drop.secrets },
    files: drop.files.filter(f => f.name !== REPORT_FILE),
  };
  const staged = stage(configDir, drop);
  try { return { report: read(configDir, drop, report, staged, migrations), staged }; } catch (err) {
    rmSync(staged.dir, { recursive: true, force: true });
    throw err;
  }
}

// inspect()'s reading of the staged copy: fills in the report and returns it
function read(configDir, drop, report, staged, migrations) {
  const { blockers, warnings } = report;
  let db;
  try {
    try {
      db = new DatabaseSync(staged.path, { readOnly: true });
      db.exec('PRAGMA busy_timeout=5000');
      db.prepare('SELECT COUNT(*) FROM sqlite_master').get();
    } catch {
      blockers.push(`${drop.db} isn't a database Star Quest can open. Copy it again from the other Mac (from ~/.finnamon/), or use one of Finnamon's weekly backups.`);
      return finish(report);
    }
    const integrity = db.prepare('PRAGMA integrity_check').all().map(r => Object.values(r)[0]);
    report.integrity = integrity.length === 1 && integrity[0] === 'ok' ? 'ok' : 'damaged';
    if (report.integrity !== 'ok') {
      blockers.push(`${drop.db} is damaged (SQLite's integrity check failed). Copy it again with Finnamon stopped, or use one of its weekly backups (~/.finnamon/backups/).`);
      return finish(report);
    }
    const tables = tableSet(db);
    if (!tables.has('schema_migrations') || !tables.has('items') || !tables.has('transactions')) {
      blockers.push(`${drop.db} isn't a Finnamon database: it has no list of migrations or no bank tables.`);
      return finish(report);
    }
    const has = db.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(r => r.name);
    const known = migrationNames(migrations), knownSet = new Set(known), hasSet = new Set(has);
    const unknown = has.filter(n => !knownSet.has(n));
    report.migrations = { has: has.length, last: has.filter(n => n < '1').pop() ?? null, unknown, pending: known.filter(n => !hasSet.has(n)) };
    if (unknown.length) {
      blockers.push(new NewerDatabaseError(unknown).message);
      return finish(report);
    }
    const c = contents(db);
    Object.assign(report, { counts: c.counts, household: c.household, banks: c.banks.map(({ created, ...b }) => b), transactions: c.transactions, asOf: c.asOf, demo: c.demo, newestAlert: c.newestAlert });
    if (c.demo) warnings.push('This is Finnamon\'s demo household, not yours: its state says so. Bring over the copy from ~/.finnamon/ on the other Mac instead.');
    if (!drop.wal) report.noWal = true;
    // secrets.toml: parsed for presence and counts only; no value leaves this function
    const plaidIds = c.banks.filter(b => b.source === 'plaid').map(b => b.id);
    report.secrets = readSecrets(configDir, drop, plaidIds, c.banks, blockers, warnings);
  } finally { try { db?.close(); } catch {} }
  report.store = currentStore(configDir);
  return finish(report);
}
const finish = report => Object.assign(report, { ok: report.blockers.length === 0 });

// secrets.toml against the database's Plaid banks and Star Quest's own keys. Returns the report's part, never a value.
function readSecrets(configDir, drop, plaidIds, banks, blockers, warnings) {
  const nameOf = id => banks.find(b => b.id === id)?.name ?? id;
  const out = { present: drop.secrets, plaidBanks: plaidIds.length, tokens: 0, missing: [], extra: 0, telegram: false, env: [], clientId: null, conflict: false };
  if (!drop.secrets) {
    out.missing = plaidIds.map(nameOf);
    if (plaidIds.length) warnings.push(`No ${secrets.SECRETS_FILE} came with it, so the Plaid keys and logins stay behind: ${plaidIds.length === 1 ? 'the Plaid bank' : `all ${plaidIds.length} Plaid banks`} would need a new login later. Copy ~/.finnamon/secrets.toml too to avoid that.`);
    return out;
  }
  let parsed;
  try {
    const text = readFileSync(join(importDir(configDir), secrets.SECRETS_FILE), 'utf8');
    if (Buffer.byteLength(text) > MAX_SECRETS_BYTES) throw new secrets.SecretsFormatError(1, 'is far too long for a secrets file');
    parsed = secrets.parse(text);
  } catch (err) {
    blockers.push(err instanceof secrets.SecretsFormatError ? `The copied secrets.toml can't be read: ${err.message.replace(/^Line/, 'line')} Copy it again from the other Mac.` : 'The copied secrets.toml can\'t be read. Copy it again from the other Mac.');
    out.unreadable = true;
    return out;
  }
  const plaid = parsed.plaid ?? {}, items = parsed.items ?? {};
  out.clientId = mask(plaid.client_id);
  out.env = ['production', 'sandbox'].filter(e => plaid[`${e}_secret`]);
  out.telegram = !!parsed.telegram;
  out.tokens = plaidIds.filter(id => items[id]).length;
  out.missing = plaidIds.filter(id => !items[id]).map(nameOf);
  out.extra = Object.keys(items).filter(id => !plaidIds.includes(id)).length;
  if (plaidIds.length && !plaid.client_id) warnings.push('The copied secrets.toml has no Plaid client_id, so its logins can\'t be used: every Plaid bank would need a new login later.');
  else if (plaidIds.length && !out.env.length) warnings.push('The copied secrets.toml has a Plaid client_id but no secret, so its logins can\'t be used until the secret is added.');
  // out.missing: named on the plate's Logins row as needing a new login later
  let mine;
  try { mine = secrets.load(configDir); } catch (err) {
    blockers.push(`Star Quest's own money secrets file can't be read (${err.message.replace(/\.$/, '')}), so nothing can be merged into it. Ask Vega to post a quest to look at it.`);
    return out;
  }
  if (mine.plaid?.client_id && plaid.client_id && mine.plaid.client_id !== plaid.client_id) {
    out.conflict = true;
    blockers.push(`Star Quest already has different Plaid keys (client_id ${mask(mine.plaid.client_id)}) from the ones in the copied secrets.toml (${mask(plaid.client_id)}). A bank login only works with the keys that made it, so nothing was brought over. Bring over a secrets.toml with the same keys, or ask Vega to post a quest to remove Star Quest's.`);
  }
  return out;
}

// The merged secrets: Finnamon's [plaid] over Star Quest's (same client_id: checked), Star Quest's tokens plus the
// tokens of the database's Plaid banks. [telegram] and tokens for banks no longer in the database are left behind.
function mergedSecrets(configDir, plaidIds) {
  const mine = secrets.load(configDir);
  const p = join(importDir(configDir), secrets.SECRETS_FILE);
  const theirs = isFile(p) ? secrets.parse(readFileSync(p, 'utf8')) : {};
  const plaid = { ...mine.plaid };
  for (const [k, v] of Object.entries(theirs.plaid ?? {})) if (v) plaid[k] = v;
  const items = { ...mine.items };
  for (const id of plaidIds) if (theirs.items?.[id]) items[id] = theirs.items[id];
  return { plaid, items, simplefin: mine.simplefin ?? {} };
}

// The dry run: the report (also saved as import/finnamon-dry-run.json, 0600). Changes no other file.
export function check(configDir, opts = {}) {
  const { report, staged } = inspect(configDir, opts);
  rmSync(staged.dir, { recursive: true, force: true });
  saveReport(configDir, report);
  return report;
}

function saveReport(configDir, report) {
  const p = join(importDir(configDir), REPORT_FILE), tmp = `${p}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(report, null, 1)}\n`, { mode: 0o600 });
    renameSync(tmp, p);
  } catch { rmSync(tmp, { force: true }); } // the report on the plate is the one that matters
}

export function savedReport(configDir) {
  try { return JSON.parse(readFileSync(join(importDir(configDir), REPORT_FILE), 'utf8')); } catch { return null; }
}

// VACUUM INTO a new file (0600 from the start), from a read-only connection; fsync'd, since SQLite doesn't sync it
function vacuumInto(srcPath, dest) {
  closeSync(openSync(dest, 'wx', 0o600));
  const db = openQuiet(srcPath);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare('VACUUM INTO ?').run(dest);
  } finally { db.close(); }
  const fd = openSync(dest, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Overwrite a file with random bytes, then unlink it. On APFS (copy on write, SSD) the old blocks may survive: this is
// the best a program can do, which is why the plate asks you to delete the other copies too.
export function shred(p) {
  if (!isFile(p)) return;
  try {
    const n = sizeOf(p), fd = openSync(p, 'r+');
    try { writeSync(fd, randomBytes(Math.max(n, 1)), 0, Math.max(n, 1), 0); fsyncSync(fd); } finally { closeSync(fd); }
  } catch {}
  rmSync(p, { force: true });
}

// Empty the drop folder: secrets.toml shredded, everything else deleted. Leaves the folder (0700).
export function clearDrop(configDir) {
  const dir = importDir(configDir);
  let names = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const n of names) {
    const p = join(dir, n);
    if (/\.toml$/i.test(n)) shred(p);
    rmSync(p, { recursive: true, force: true });
  }
}

const running = new Set(); // one import at a time, per config dir

// The real run. Returns { report, applied, backup, store, alertsFrom, tokens }. Throws ImportError, having changed nothing.
export function run(configDir, { replace = false, migrations } = {}) {
  if (running.has(configDir)) throw new ImportError('An import is already running. Wait for it to finish.', 'MONEY_IMPORT_BUSY');
  running.add(configDir);
  const money = ensureMoneyDir(moneyDir(configDir));
  let staged = null, work = null, backupFile = null, swapping = false;
  try {
    const got = inspect(configDir, { migrations });
    staged = got.staged;
    const { report } = got;
    if (!report.ok) throw new ImportError(report.blockers[0], 'MONEY_IMPORT_BLOCKED', report);
    if (report.store.hasData && !replace) {
      throw new ImportError('Star Quest\'s money store already holds data. Confirm that the database from Finnamon replaces it (a backup is kept).', 'MONEY_IMPORT_REPLACE', report);
    }
    const plaidIds = report.banks.filter(b => b.source === 'plaid').map(b => b.id);
    const merged = mergedSecrets(configDir, plaidIds); // computed now: a bad file stops it before anything moves

    work = mkdir700(tmpName(money, 'import'));
    // 1. Back up the store there is now, whatever it holds
    const live = dbPath(configDir);
    let backup = null;
    if (existsSync(live) && sizeOf(live) > 0) {
      const dir = mkdir700(backupsDir(configDir));
      const name = `finnamon-before-import-${stamp()}.db`, tmp = join(work, `${name}.tmp`);
      try { vacuumInto(live, tmp); } catch (err) {
        console.error('Money import: the backup of the current store failed:', err);
        throw new ImportError('The current money store couldn\'t be backed up, so nothing was changed. The server\'s log says why.', 'MONEY_IMPORT_BACKUP');
      }
      renameSync(tmp, join(dir, name));
      backup = name;
      backupFile = join(dir, name);
    }
    // 2. The new store, from the staged copy: one compact file, its -wal folded in
    const fresh = join(work, DB_FILE);
    vacuumInto(staged.path, fresh);
    // 3. The runner: only the migrations it lacks (and Star Quest's 100+), after its usual snapshot
    let db = connect(fresh, { migrations });
    let applied;
    try {
      applied = report.migrations.pending.filter(n => db.prepare('SELECT 1 FROM schema_migrations WHERE name=?').get(n));
      // 5. Old Finnamon alerts never reach the Bulletin
      const newest = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM alerts').get().m);
      setState(db, 'sq_alerts_from', newest);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally { db.close(); }
    db = connect(fresh, { migrations }); // the runner accepts it: nothing left to apply
    let after;
    try {
      const again = db.prepare('PRAGMA quick_check').get();
      if (Object.values(again)[0] !== 'ok') throw new Error('quick_check failed on the new store');
      after = contents(db);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally { db.close(); }

    // 4. The swap: the old store aside (into the work folder), the new one in, then the secrets. A failure puts it back.
    const aside = mkdir700(join(work, 'old'));
    const SIDE = ['', '-wal', '-shm'];
    const moved = [];
    const putBack = () => {
      for (const s of SIDE) rmSync(`${live}${s}`, { force: true });
      for (const s of moved) renameSync(join(aside, `${DB_FILE}${s}`), `${live}${s}`);
    };
    swapping = true; // from here a backup is kept whatever happens
    try {
      for (const s of SIDE) if (existsSync(`${live}${s}`)) { renameSync(`${live}${s}`, join(aside, `${DB_FILE}${s}`)); moved.push(s); }
      for (const s of ['-wal', '-shm', '']) if (existsSync(`${fresh}${s}`)) renameSync(`${fresh}${s}`, `${live}${s}`); // the .db last
      secrets.write(configDir, merged);
    } catch (err) {
      try { putBack(); } catch (e) { console.error('Money import: putting the old store back failed:', e); }
      console.error('Money import: the swap failed:', err);
      throw new ImportError('The new store couldn\'t be put in place, so the old one was left as it was. The server\'s log says why.', 'MONEY_IMPORT_SWAP');
    }
    // The runner's snapshot (finnamon.pre-<first migration>.db) joins the store, under a free name
    for (const n of readdirSync(work).filter(f => /^finnamon\.pre-.*\.db$/.test(f))) {
      const dest = existsSync(join(money, n)) ? join(money, n.replace(/\.db$/, `-${stamp()}.db`)) : join(money, n);
      try { renameSync(join(work, n), dest); } catch {}
    }
    // 6. Empty the drop folder (its secrets.toml shredded), then the work and staging folders
    clearDrop(configDir);
    return {
      ok: true, report, applied, backup, alertsFrom: after.newestAlert, tokens: plaidIds.filter(id => merged.items[id]).length,
      store: { counts: after.counts, banks: after.household.banks, accounts: after.household.accounts, transactions: after.counts.transactions, asOf: after.asOf },
    };
  } catch (err) {
    if (backupFile && !swapping) rmSync(backupFile, { force: true }); // the store was never touched: its backup is a spare copy
    if (err instanceof ImportError) throw err;
    console.error('Money import failed:', err);
    throw new ImportError('Bringing it over failed, so nothing was changed: the old store and the copied files are as they were. The server\'s log says why.', 'MONEY_IMPORT_FAILED');
  } finally {
    for (const d of [work, staged?.dir]) if (d) rmSync(d, { recursive: true, force: true });
    running.delete(configDir);
  }
}

// One picked file from Settings, streamed into the drop folder under the name the flow expects. original: the file's
// own name. A database replaces whatever database (and -wal/-shm) the folder held: a -wal belongs to one database only.
export function targetName(original) {
  const n = basename(String(original ?? '')).toLowerCase();
  if (/\.db-wal$/.test(n)) return `${DB_FILE}-wal`;
  if (/\.db-shm$/.test(n)) return null; // never needed: SQLite rebuilds it
  if (/\.(db|sqlite3?)$/.test(n)) return DB_FILE;
  if (/\.toml$/.test(n)) return secrets.SECRETS_FILE;
  return undefined;
}

export async function upload(configDir, original, stream) {
  const name = targetName(original);
  if (name === undefined) throw new ImportError('Pick finnamon.db (and finnamon.db-wal if it is there) and secrets.toml, from ~/.finnamon/ on the other Mac.', 'MONEY_IMPORT_PICK');
  if (name === null) { stream.resume(); return { name: null, skipped: true }; }
  const dir = mkdir700(importDir(configDir));
  ensureMoneyDir(moneyDir(configDir));
  const limit = name === secrets.SECRETS_FILE ? MAX_SECRETS_BYTES : MAX_DB_BYTES;
  const tmp = `${tmpName(dir, 'upload')}.part`;
  let bytes = 0;
  const cap = new Transform({ transform(chunk, _enc, cb) { bytes += chunk.length; cb(bytes > limit ? new ImportError(name === secrets.SECRETS_FILE ? 'That secrets.toml is far too big to be Finnamon\'s.' : 'That database is too big.', 'MONEY_IMPORT_SIZE') : null, chunk); } });
  try {
    await pipeline(stream, cap, createWriteStream(tmp, { mode: 0o600, flags: 'wx' }));
    if (!bytes) throw new ImportError(`${original} is empty.`, 'MONEY_IMPORT_PICK');
    if (name === DB_FILE) {
      for (const n of readdirSync(dir)) if (/\.(db|sqlite3?)(-wal|-shm)?$/i.test(n)) rmSync(join(dir, n), { force: true });
      rmSync(join(dir, REPORT_FILE), { force: true }); // a report about another database
    }
    if (name === secrets.SECRETS_FILE) shred(join(dir, name));
    renameSync(tmp, join(dir, name));
  } catch (err) {
    if (name === secrets.SECRETS_FILE) shred(tmp); else rmSync(tmp, { force: true });
    if (err instanceof ImportError) throw err;
    console.error('Money import: an upload failed:', err);
    throw new ImportError(`${original} couldn't be saved. Try again.`, 'MONEY_IMPORT_UPLOAD');
  }
  return { name, size: bytes };
}

// What the plate shows before any button: Finance installed, the drop folder, what the store holds now, the last report
export function state(configDir) {
  const installed = financeInstalled(configDir);
  if (installed) { try { ensureMoneyDir(moneyDir(configDir)); mkdir700(importDir(configDir)); } catch {} }
  const drop = listDrop(configDir);
  const report = savedReport(configDir);
  return {
    installed, dropDir: importDir(configDir), drop: { ...drop, files: drop.files.filter(f => f.name !== REPORT_FILE) },
    store: currentStore(configDir), running: running.has(configDir),
    // the last dry run, while it is about the database still in the folder
    report: report && drop.db && report.source?.db === drop.db && report.source?.size === drop.files.find(f => f.name === drop.db)?.size ? report : null,
  };
}
