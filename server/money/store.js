// The money store (docs/designs/money-v2.md, "The store"): a Finnamon database, opened with node:sqlite.
//
// A port of Finnamon's finnamon/store.py (v0.58.0.0): connect, migrate, tx, the settings and state helpers, plus
// owners.filing. The migrations in ./migrations are Finnamon's 001-015 byte for byte (finnamon-migrations.sha256) and
// Star Quest's own 100+, so a finnamon.db brought from another computer is already a valid store: the runner reads
// which migrations it has and applies only the newer ones, exactly as Finnamon's would.
//
// What differs from store.py, and why:
// - A file is run with one db.exec() inside its transaction, where Python splits it with sqlite3.complete_statement:
//   node:sqlite's exec takes a whole multi-statement file, triggers included. test/money-store.test.js checks the
//   resulting sqlite_master against one made by Finnamon's own Python (test/fixtures/money/finnamon-schema.json).
// - Before anything else, connect() refuses a database that names a migration Star Quest doesn't have, and leaves it
//   untouched (opened read-only for the look, before WAL is set). Finnamon never meets a newer database, so it has no
//   such check.
// - The folder is made 0700 and every file 0600, as the rest of ~/.star-quest/money.
//
// Times stay local 'YYYY-MM-DD HH:MM:SS' text, as Finnamon writes them. Everything here is synchronous: node:sqlite is.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';

export const MIGRATIONS = fileURLToPath(new URL('./migrations', import.meta.url));
export const DB_FILE = 'finnamon.db'; // Finnamon's own name: plainly the same database

// The money folder: <config dir>/money, i.e. ~/.star-quest/money
export const moneyDir = configDir => join(configDir, 'money');
export const dbPath = configDir => join(moneyDir(configDir), DB_FILE);

// Every migration Star Quest has, sorted by name: Finnamon's 001-015 first, then Star Quest's 100+
export function migrationNames(dir = MIGRATIONS) {
  return readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
}

// A database that names a migration Star Quest doesn't have. connect() throws it and changes nothing.
export class NewerDatabaseError extends Error {
  constructor(unknown) {
    const names = unknown.map(n => `\`${n}\``).join(', ');
    super(`This database is from a newer Finnamon than this Star Quest knows: it has ${names}. Nothing was changed. `
      + 'Update Star Quest (or ask Vega to post a quest to copy Finnamon\'s new migration), then try again.');
    this.name = 'NewerDatabaseError';
    this.code = 'MONEY_DB_NEWER';
    this.unknown = unknown;
  }
}

const tighten = (file, mode) => { try { if ((statSync(file).mode & 0o777) !== mode) chmodSync(file, mode); } catch {} };

// The folder, 0700, made if missing
export function ensureMoneyDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  tighten(dir, 0o700);
  return dir;
}

// The migrations a database has applied that Star Quest doesn't have. Reads only: a read-only connection, no pragma
// that writes, no table created. A file with no schema_migrations table has none.
export function unknownMigrations(path, { migrations = MIGRATIONS } = {}) {
  if (!existsSync(path) || statSync(path).size === 0) return [];
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get()) return [];
    const known = new Set(migrationNames(migrations));
    return db.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(r => r.name).filter(n => !known.has(n));
  } finally { db.close(); }
}

// store.connect(): open (creating and migrating) the store. path defaults to <configDir>/money/finnamon.db.
// Throws NewerDatabaseError, untouched, for a database from a newer Finnamon.
export function connect(path, { migrations = MIGRATIONS } = {}) {
  ensureMoneyDir(dirname(path));
  if (!existsSync(path)) closeSync(openSync(path, 'wx', 0o600)); // an empty file is a new database; never 0644
  const unknown = unknownMigrations(path, { migrations });
  if (unknown.length) throw new NewerDatabaseError(unknown);
  const db = new DatabaseSync(path); // autocommit; writes use an explicit BEGIN (tx)
  try {
    db.exec('PRAGMA journal_mode=WAL');
    db.exec('PRAGMA busy_timeout=5000');
    db.exec('PRAGMA foreign_keys=ON');
    migrate(db, { migrations });
  } catch (err) { db.close(); throw err; }
  for (const f of [path, `${path}-wal`, `${path}-shm`]) tighten(f, 0o600); // a database made 0644 elsewhere
  return db;
}

// store.tx(): BEGIN IMMEDIATE (or BEGIN), then COMMIT, or ROLLBACK on any throw. The one way to write.
// fn is synchronous (node:sqlite is); its return value is tx's.
export function tx(db, fn, { immediate = true } = {}) {
  db.exec(immediate ? 'BEGIN IMMEDIATE' : 'BEGIN');
  let out;
  try {
    out = fn(db);
    if (out && typeof out.then === 'function') throw new Error('tx() takes a synchronous function: node:sqlite is synchronous');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  db.exec('COMMIT');
  return out;
}

// store.migrate(): the names applied, in order
export function migrate(db, { migrations = MIGRATIONS } = {}) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))");
  const done = new Set(db.prepare('SELECT name FROM schema_migrations').all().map(r => r.name));
  const pending = migrationNames(migrations).filter(n => !done.has(n));
  const dbFile = db.prepare('PRAGMA database_list').get()?.file;
  if (pending.length && done.size && dbFile) {
    // Real data exists: one snapshot before touching it. Forward-only migrations have no down step. Two connections
    // may race here; the loser's VACUUM INTO fails on the existing file.
    const stem = basename(dbFile).replace(/\.[^.]*$/, '');
    const snap = join(dirname(dbFile), `${stem}.pre-${pending[0].replace(/\.sql$/, '')}.db`);
    if (!existsSync(snap)) {
      try { db.prepare('VACUUM INTO ?').run(snap); } catch (err) { if (!existsSync(snap)) throw err; }
    }
    tighten(snap, 0o600);
  }
  const applied = [];
  const has = db.prepare('SELECT 1 FROM schema_migrations WHERE name=?');
  const add = db.prepare('INSERT INTO schema_migrations(name) VALUES (?)');
  for (const name of pending) {
    // One migration = one IMMEDIATE transaction: concurrent connections serialize here, and the loser re-checks and
    // skips. A crash mid-way leaves it unapplied.
    const ran = tx(db, () => {
      if (has.get(name)) return false;
      db.exec(readSql(migrations, name));
      add.run(name);
      return true;
    });
    if (ran) applied.push(name);
  }
  return applied;
}

const readSql = (dir, name) => readFileSync(join(dir, name), 'utf8');

// --- settings -------------------------------------------------------------------------------

// Dollars as a person types them: 1200, 1,200.50, $900, -$5, "$ 1 200". The one parser every typed amount goes through.
// NaN and Infinity parse; each caller's range check refuses them.
const PY_FLOAT = /^[+-]?(?:(?:\d(?:_?\d)*)?\.?\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?|\d(?:_?\d)*\.(?:[eE][+-]?\d(?:_?\d)*)?|inf|infinity|nan)$/i;
export function parseAmount(text, what = 'amount') {
  if (typeof text === 'number') return text;
  const t0 = String(text ?? '').replace(/[\s,]/g, '');
  const neg = t0.startsWith('-');
  const t = t0.replace(/^[-+]+/, '').replace(/^\$+/, '');
  if (!PY_FLOAT.test(t)) throw new Error(`${what} must be a number of dollars, like 1200 or $1,200`);
  const low = t.toLowerCase().replace(/^[+-]/, '');
  const sign = t.startsWith('-') ? -1 : 1;
  const v = low === 'nan' ? NaN : low.startsWith('inf') ? sign * Infinity : Number(t.replace(/_/g, ''));
  return neg ? -v : v;
}

// key → [min, max]. Operational keys change how the cycle behaves and are set at a terminal only (ops).
export const SETTINGS = {
  dup_min_amount: [0, 1e6], dup_window_days: [0, 30], budget_min_day: [1, 28], outlier_multiplier: [1, 100],
  outlier_min_amount: [0, 1e6], large_amount: [0, 1e7], xfer_window_days: [0, 30], low_balance_threshold: [0, 1e8],
  import_max_age_days: [1, 365], // how long a manual account may go without an import before sync_health says so
};
export const OPS_SETTINGS = {
  sync_interval_hours: [1, 48], claude_timeout_seconds: [30, 900], health_max_age_hours: [1, 168], lookback_days: [1, 90],
};
// key → the words it takes, the first being the default. Household-wide only.
export const CHOICE_SETTINGS = { assistant: ['claude', 'codex'] };

export const SETTING_HELP = { // what each key does, in Finnamon's words
  assistant: 'which assistant CLI runs the household\'s chat, triage and dashboard session: claude (the default) or codex',
  dup_min_amount: 'smallest charge ($) the duplicate-charge check looks at',
  dup_window_days: 'days apart two identical charges can be and still count as a possible duplicate',
  budget_min_day: 'day of the month before budget pace alerts start (early in the month a projection is noise)',
  outlier_multiplier: 'how many times a merchant\'s usual amount a charge must be to be flagged as unusual',
  outlier_min_amount: 'smallest charge ($) the unusual-amount check looks at',
  large_amount: 'smallest one-way transfer ($) the unmatched-transfer check looks at; it does not watch big purchases',
  xfer_window_days: 'days within which a transfer\'s other half must show up on one of your accounts',
  low_balance_threshold: 'balance ($) a checking or savings account may fall to before a low-balance alert (set per account)',
  import_max_age_days: 'days a manual account may go without a CSV import before it is reported as stale',
  sync_interval_hours: 'hours between bank syncs (1 to 12)',
  claude_timeout_seconds: 'seconds the assistant gets to answer one message or triage run',
  health_max_age_hours: 'hours without a sync before a bank is reported as not syncing',
  lookback_days: 'days back the detectors look for new charges, subscriptions and price changes',
};

const has = (o, k) => Object.hasOwn(o, k);
const specOf = key => (has(SETTINGS, key) ? SETTINGS[key] : has(OPS_SETTINGS, key) ? OPS_SETTINGS[key] : null);

export function setting(db, key, accountId = null, dflt = null) {
  if (accountId) {
    const r = db.prepare('SELECT value FROM settings WHERE account_id=? AND key=?').get(accountId, key);
    if (r) return r.value;
  }
  const r = db.prepare("SELECT value FROM settings WHERE account_id='*' AND key=?").get(key);
  return r ? r.value : dflt;
}

// A numeric setting, clamped to its spec; a bad row can never break the cycle.
export function settingNum(db, key, dflt, accountId = null) {
  const v = setting(db, key, accountId);
  const f = pyFloat(v);
  if (f === null) return dflt;
  const spec = specOf(key);
  return spec ? Math.min(Math.max(f, spec[0]), spec[1]) : f;
}
function pyFloat(v) { // Python's float(v), or null where it raises
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'number') return v;
  const t = String(v).trim();
  if (!PY_FLOAT.test(t)) return null;
  const low = t.toLowerCase().replace(/^[+-]/, '');
  return low === 'nan' ? NaN : low.startsWith('inf') ? (t.startsWith('-') ? -Infinity : Infinity) : Number(t.replace(/_/g, ''));
}

function g(n) { // Python's :g, for the ranges in a message: 0, 100, 1e+06
  const [m, e] = n.toExponential().split('e'), x = Number(e);
  return x < -4 || x >= 6 ? `${m}e${x < 0 ? '-' : '+'}${String(Math.abs(x)).padStart(2, '0')}` : String(n);
}
// Python's f"{v:.2f}": round half to even on the exact binary value (JS toFixed rounds an exact tie up)
function fixed2(v) {
  const s = v.toFixed(2), x = v * 100;
  if (Number.isFinite(x) && Math.abs(x % 1) === 0.5) { // an exact tie: keep the even cent
    const lo = Math.floor(x), even = lo % 2 === 0 ? lo : lo + 1;
    return (even / 100).toFixed(2);
  }
  return s;
}

// Numeric, in range, and known (or one of a choice key's words). Throws otherwise. Returns the canonical string.
export function validateSetting(key, value, ops = false) {
  if (has(CHOICE_SETTINGS, key)) {
    const v = String(value).trim().toLowerCase();
    if (!CHOICE_SETTINGS[key].includes(v)) throw new Error(`${key} must be one of ${CHOICE_SETTINGS[key].join(', ')}`);
    return v;
  }
  if (has(OPS_SETTINGS, key) && !ops) throw new Error(`${key} is an operational setting, set at a terminal only`);
  const spec = has(SETTINGS, key) ? SETTINGS[key] : ops && has(OPS_SETTINGS, key) ? OPS_SETTINGS[key] : null;
  if (!spec) throw new Error(`unknown setting ${key}; one of ${[...Object.keys(SETTINGS), ...Object.keys(OPS_SETTINGS), ...Object.keys(CHOICE_SETTINGS)].join(', ')}`);
  let v;
  try { v = parseAmount(value, key); } catch { throw new Error(`${key} must be a number`); }
  const [lo, hi] = spec;
  if (!(lo <= v && v <= hi)) throw new Error(`${key} must be between ${g(lo)} and ${g(hi)}`);
  if (key === 'sync_interval_hours' && v > 12) {
    throw new Error('sync_interval_hours is capped at 12 so a bank that stops syncing is noticed: the health check '
      + '(health_max_age_hours, 12 by default) reports a bank with no sync in that long');
  }
  return fixed2(v).replace(/0+$/, '').replace(/\.$/, ''); // money-safe: cents kept, no exponent form
}

export function setSetting(db, key, value, accountId = '*', ops = false) {
  if (has(OPS_SETTINGS, key) && !ops) throw new Error(`${key} is an operational setting, set at a terminal only`);
  if (has(CHOICE_SETTINGS, key) && accountId !== '*') throw new Error(`${key} is household-wide; it has no per-account value`);
  if (value === null || value === undefined) {
    // null means "unset the per-account override": the global row is the default and must always exist.
    if (accountId === '*') throw new Error(`global ${key} cannot be unset; set a value instead`);
    db.prepare('DELETE FROM settings WHERE account_id=? AND key=?').run(accountId, key);
    return;
  }
  const v = validateSetting(key, value, ops);
  db.prepare("INSERT INTO settings(account_id, key, value, updated_at) VALUES (?,?,?,datetime('now','localtime')) "
    + 'ON CONFLICT(account_id, key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at').run(accountId, key, String(v));
}

export function settingsList(db) {
  return db.prepare('SELECT account_id, key, value, updated_at FROM settings ORDER BY account_id, key').all();
}

// --- state ----------------------------------------------------------------------------------

// Whether a store holds anything an import would replace, from its row counts: banks, transactions or things by hand.
// One rule for Settings' Money plate (import.js) and the Backpack's ways to bring a Finnamon database over (purse.js).
export const holdsData = c => c.items + c.transactions + c.properties > 0;

export function getState(db, key, dflt = null) {
  const r = db.prepare('SELECT value FROM state WHERE key=?').get(key);
  return r ? r.value : dflt;
}

export function setState(db, key, value) {
  db.prepare('INSERT INTO state(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, value === null || value === undefined ? null : String(value));
}

const pad = n => String(n).padStart(2, '0');
export function nowLocal(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// One transaction, one alert: every alert on the same transaction shares this group, whichever detectors raised it, so
// delivery, triage and resolution treat them as one. An anomaly with no transaction_id falls back to account + date +
// amount + name; anything else (a stream, a bank, a budget) is its own group. Finnamon's SQL, character for character.
export const ALERT_GROUP = "COALESCE(transaction_id, CASE WHEN tier='anomaly' AND json_extract(payload_json,'$.date') IS NOT NULL "
  + "AND json_extract(payload_json,'$.amount') IS NOT NULL THEN 'tx:' || COALESCE(account_id,'') || '|' || json_extract(payload_json,'$.date') "
  + "|| '|' || json_extract(payload_json,'$.amount') || '|' || lower(trim(COALESCE(json_extract(payload_json,'$.merchant'), "
  + "json_extract(payload_json,'$.name'), ''))) END, key)";

// Ids of every alert on the same transaction as this one, itself included
export function alertGroup(db, alertId) {
  const ids = db.prepare(`SELECT id FROM alerts WHERE ${ALERT_GROUP} = (SELECT ${ALERT_GROUP} FROM alerts WHERE id=?) ORDER BY id`).all(alertId).map(r => r.id);
  return ids.length ? ids : [alertId];
}

// --- owners (owners.py) ---------------------------------------------------------------------

export const JOINT = 'joint'; // an account owner value, never a member row

// The member an item is filed under. A joint account hangs off the first member: items.owner must be a real row.
export function filing(db, owner) {
  if (owner !== JOINT) return owner;
  const r = db.prepare('SELECT owner FROM owners ORDER BY rowid LIMIT 1').get();
  return r ? r.owner : 'me';
}

// What a new bank is filed under, made a member row if need be (link.py's two lines before an item is inserted).
// A fresh store's one owner is 'me'; an imported one files under the household's first owner.
export function fileUnder(db, owner = JOINT) {
  const o = filing(db, owner);
  db.prepare('INSERT OR IGNORE INTO owners (owner) VALUES (?)').run(o);
  return o;
}
