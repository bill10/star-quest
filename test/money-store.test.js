// The money store (server/money/store.js), on scratch folders only: Finnamon's migrations copied byte for byte, the
// ported runner on a fresh store and on a Finnamon database holding data (test/fixtures/money/finnamon-demo.db, made
// by Finnamon's own Python: make-fixtures.py), the newer-database refusal, the schema against the one Finnamon's
// Python makes, Star Quest's own migrations keeping to their rules, modes, and the ported helpers.
// Never ~/.star-quest/money or ~/.finnamon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as store from '../server/money/store.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const HASHES = fileURLToPath(new URL('../server/money/finnamon-migrations.sha256', import.meta.url));
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-')));
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const mode = f => statSync(f).mode & 0o777;
const FINNAMON = Array.from({ length: 15 }, (_, i) => String(i + 1).padStart(3, '0'));
const OURS = ['100_sq_account_prefs.sql', '101_sq_items.sql', '102_sq_by_hand.sql', '103_sq_imports.sql', '104_sq_alert_posts.sql'];
const names = db => db.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(r => r.name);
const master = db => db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all().map(r => ({ ...r }));
// Every table's rows, as one hash each: a migration that keeps every row leaves these alone. Star Quest's own
// settings/state keys (sq_…, added by INSERT OR IGNORE) are left out.
function contents(db) {
  const out = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'sq\\_%' ESCAPE '\\' AND name <> 'schema_migrations' ORDER BY name").all()) {
    const ours = ['settings', 'state'].includes(name) ? " WHERE key NOT LIKE 'sq\\_%' ESCAPE '\\'" : '';
    const rows = db.prepare(`SELECT * FROM "${name}"${ours} ORDER BY rowid`).all();
    out[name] = { n: rows.length, h: createHash('sha256').update(JSON.stringify(rows.map(r => ({ ...r })))).digest('hex') };
  }
  return out;
}

// The checked-in hashes against a migrations folder: [problems]
function checkHashes(dir) {
  const want = readFileSync(HASHES, 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(/\s+/));
  const problems = [];
  for (const [h, f] of want) if (!existsSync(join(dir, f))) problems.push(`${f} is missing`); else if (sha(join(dir, f)) !== h) problems.push(`${f} changed`);
  const listed = new Set(want.map(w => w[1]));
  for (const f of readdirSync(dir)) if (/^0\d\d_.*\.sql$/.test(f) && !listed.has(f)) problems.push(`${f} is a Finnamon-numbered file with no hash`);
  return problems;
}

// Value: protects=Finnamon's migrations staying byte-identical, so a finnamon.db from another computer stays a valid store; fails_when=a copied file is edited, removed, or a 0xx file is added without its hash; why_new=the copies are new; seam=the files on disk; no_claim=that Finnamon itself hasn't changed them since 490b240
test('Finnamon\'s 001-015 are byte for byte the hashed copies, and editing one fails', () => {
  const lines = readFileSync(HASHES, 'utf8').split('\n').filter(l => l && !l.startsWith('#'));
  assert.deepEqual(lines.map(l => l.split(/\s+/)[1].slice(0, 3)), FINNAMON, 'one hash for each of 001-015');
  assert.match(readFileSync(HASHES, 'utf8'), /Finnamon v0\.58\.0\.0 \(490b240\)/, 'the version they came from');
  assert.deepEqual(checkHashes(store.MIGRATIONS), []);
  assert.deepEqual(store.migrationNames().filter(n => !n.startsWith('1')).map(n => n.slice(0, 3)), FINNAMON);
  // The check itself catches an edit, even a one-byte one
  const dir = scratch(), copy = join(dir, 'migrations');
  cpSync(store.MIGRATIONS, copy, { recursive: true });
  writeFileSync(join(copy, '008_tx_flow.sql'), readFileSync(join(copy, '008_tx_flow.sql'), 'utf8').replace('5 days', '6 days'));
  writeFileSync(join(copy, '016_goals.sql'), 'SELECT 1;');
  assert.deepEqual(checkHashes(copy), ['008_tx_flow.sql changed', '016_goals.sql is a Finnamon-numbered file with no hash']);
});

// Value: protects=the done-when line for a fresh store; fails_when=a migration is skipped, misordered, or a file isn't 0600 in a 0700 folder; why_new=the store is new; seam=node:sqlite on a real file; no_claim=a database made elsewhere
test('a fresh store lists 001-015 then 100-104, in a 0700 folder with a 0600 file, and a second open applies nothing', () => {
  const dir = join(scratch(), 'money'), path = join(dir, 'finnamon.db');
  const db = store.connect(path);
  try {
    assert.deepEqual(names(db), [...store.migrationNames().filter(n => n < '1'), ...OURS]);
    assert.deepEqual(names(db).map(n => n.slice(0, 3)), [...FINNAMON, '100', '101', '102', '103', '104']);
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 5000);
    assert.equal(store.getState(db, 'sq_alerts_from'), '0');
    assert.equal(mode(dir), 0o700);
    for (const f of readdirSync(dir)) assert.equal(mode(join(dir, f)), 0o600, f);
    assert.deepEqual(readdirSync(dir).filter(f => f.includes('.pre-')), [], 'no snapshot of an empty store');
    assert.deepEqual(store.migrate(db), [], 'nothing pending');
  } finally { db.close(); }
  chmodSync(path, 0o644);
  chmodSync(dir, 0o755);
  store.connect(path).close();
  assert.equal(mode(path), 0o600, 'a loosened file is tightened again');
  assert.equal(mode(dir), 0o700);
});

// Value: protects=bringing a Finnamon database over without re-importing (the user's whole reason for v2.3); fails_when=a Finnamon migration re-runs, a row is lost or changed, the snapshot isn't taken, or the side tables don't seed; why_new=the runner is new; seam=a database made by Finnamon's own Python; no_claim=the user's real database (M2's dry run is the first look at it)
test('a Finnamon database holding data applies only 100-104, keeps every row, and is snapshotted first', () => {
  const dir = join(scratch(), 'money'), path = join(dir, 'finnamon.db');
  store.ensureMoneyDir(dir);
  copyFileSync(join(FIX, 'finnamon-demo.db'), path);
  const before = new DatabaseSync(path, { readOnly: true });
  const rows = contents(before), had = names(before), maxAlert = before.prepare('SELECT max(id) AS m FROM alerts').get().m;
  const props = before.prepare('SELECT name, value, updated_at FROM properties ORDER BY name').all().map(r => ({ ...r }));
  before.close();
  assert.deepEqual(had.map(n => n.slice(0, 3)), FINNAMON, 'the fixture is at Finnamon\'s 015');
  assert.ok(rows.transactions.n > 100 && rows.accounts.n > 3 && rows.alerts.n > 0 && rows.properties.n > 0 && rows.budgets.n > 0, 'the fixture holds data');

  const db = store.connect(path);
  try {
    assert.deepEqual(names(db), [...had, ...OURS]);
    assert.deepEqual(contents(db), rows, 'every Finnamon table keeps every row, unchanged');
    assert.equal(store.getState(db, 'sq_alerts_from'), String(maxAlert), 'old alerts are never posted');
    assert.deepEqual(db.prepare('SELECT name, value, as_of AS updated_at FROM sq_property_values ORDER BY name').all().map(r => ({ ...r })), props, 'a value history seeded per property');
    // The triggers record a new value however it's set
    db.prepare("UPDATE properties SET value = value + 1000, updated_at = '2026-11-20 09:00:00' WHERE name = ?").run(props[0].name);
    db.prepare("INSERT INTO properties (name, value) VALUES ('Boat', 9000)").run();
    assert.equal(db.prepare('SELECT count(*) AS n FROM sq_property_values').get().n, props.length + 2);
    assert.equal(store.fileUnder(db), db.prepare('SELECT owner FROM owners ORDER BY rowid LIMIT 1').get().owner, 'new banks are filed under the household\'s first owner');
  } finally { db.close(); }
  const snap = join(dir, 'finnamon.pre-100_sq_account_prefs.db');
  assert.ok(existsSync(snap), 'one snapshot before the first pending migration');
  assert.equal(mode(snap), 0o600);
  const s = new DatabaseSync(snap, { readOnly: true });
  assert.deepEqual([names(s), contents(s)], [had, rows], 'the snapshot is the database as it was');
  s.close();
});

// Value: protects=a database from a newer Finnamon (or a rollback of Star Quest) never being half-migrated or rewritten; fails_when=the file changes at all, a snapshot is made, WAL is switched on, or the message doesn't name the file; why_new=Star Quest's own addition; seam=the bytes on disk; no_claim=-
test('a database naming a migration Star Quest doesn\'t have is refused, untouched', () => {
  const dir = join(scratch(), 'money'), path = join(dir, 'finnamon.db');
  store.ensureMoneyDir(dir);
  copyFileSync(join(FIX, 'finnamon-demo.db'), path);
  const w = new DatabaseSync(path);
  w.exec("INSERT INTO schema_migrations(name) VALUES ('016_goals.sql')");
  w.exec('PRAGMA journal_mode=DELETE');
  w.close();
  const was = sha(path), files = readdirSync(dir).sort();
  assert.throws(() => store.connect(path), err => err instanceof store.NewerDatabaseError && err.code === 'MONEY_DB_NEWER'
    && /it has `016_goals\.sql`\. Nothing was changed\./.test(err.message) && err.unknown.join() === '016_goals.sql');
  assert.equal(sha(path), was, 'not one byte changed');
  assert.deepEqual(readdirSync(dir).sort(), files, 'no snapshot, no -wal');
  assert.deepEqual(store.unknownMigrations(path), ['016_goals.sql']);
});

// Value: protects=the port being faithful where it differs (one exec per file vs Python's statement split); fails_when=any table, index, view or trigger of Finnamon's comes out different under Node; why_new=the runner is new; seam=sqlite_master from Finnamon's own store.connect(); no_claim=a SQLite version far from 3.53/3.54
test('Node\'s schema matches the one Finnamon\'s Python makes, plus only sq_ objects', () => {
  const py = JSON.parse(readFileSync(join(FIX, 'finnamon-schema.json'), 'utf8'));
  const db = store.connect(join(scratch(), 'money', 'finnamon.db'));
  try {
    const all = master(db), ours = all.filter(r => r.name.startsWith('sq_'));
    assert.deepEqual(all.filter(r => !r.name.startsWith('sq_')), py.sqlite_master);
    assert.deepEqual(py.migrations, names(db).filter(n => n < '1'));
    assert.deepEqual(ours.map(r => `${r.type} ${r.name}`), ['index sq_imports_item', 'index sq_property_values_name', 'table sq_account_prefs',
      'table sq_alert_posts', 'table sq_import_mappings', 'table sq_imports', 'table sq_items', 'table sq_property_meta', 'table sq_property_values',
      'trigger sq_property_value_insert', 'trigger sq_property_value_update']);
  } finally { db.close(); }
});

// Value: protects=the database staying one Finnamon can open and migrate (its later files may rebuild a table); fails_when=a 1xx file alters, drops or adds a column to a Finnamon table, names a non-sq_ object, or writes anything but settings/state defaults; why_new=the rules are new; seam=the SQL text; no_claim=semantic SQL analysis (a regex over statements)
test('Star Quest\'s own migrations only add sq_ tables, indexes and triggers', () => {
  const ours = store.migrationNames().filter(n => n >= '1');
  assert.deepEqual(ours, OURS);
  for (const f of ours) {
    const sql = readFileSync(join(store.MIGRATIONS, f), 'utf8').replace(/--[^\n]*/g, '');
    assert.doesNotMatch(sql, /\b(ALTER|DROP|REPLACE|DELETE|UPDATE\s+\w+\s+SET)\b/i, `${f}: never ALTER, DROP, rebuild or change Finnamon's rows`);
    for (const m of sql.matchAll(/\bCREATE\s+(TABLE|INDEX|TRIGGER|VIEW|UNIQUE\s+INDEX)\s+(IF\s+NOT\s+EXISTS\s+)?(\w+)/gi)) {
      assert.ok(m[1].toUpperCase() === 'VIEW' || m[2], `${f}: ${m[3]} uses IF NOT EXISTS`);
      assert.match(m[3], /^sq_/, `${f}: ${m[3]} is an sq_ object`);
    }
    for (const m of sql.matchAll(/\bINSERT\s+(OR\s+IGNORE\s+)?INTO\s+(\w+)/gi)) {
      assert.ok(m[2].startsWith('sq_') || (m[1] && ['settings', 'state'].includes(m[2])), `${f}: inserts only into sq_ tables, or OR IGNORE into settings/state (${m[2]})`);
    }
  }
});

// Value: protects=writes being all or nothing, as Finnamon's tx(); fails_when=a throw leaves a half-written row or tx swallows the error; why_new=the port is new; seam=node:sqlite; no_claim=-
test('tx commits, or rolls back on a throw', () => {
  const db = store.connect(join(scratch(), 'money', 'finnamon.db'));
  try {
    assert.equal(store.tx(db, () => { store.setState(db, 'a', 1); return 'ok'; }), 'ok');
    assert.throws(() => store.tx(db, () => { store.setState(db, 'a', 2); store.setState(db, 'b', 3); throw new Error('boom'); }), /boom/);
    assert.deepEqual([store.getState(db, 'a'), store.getState(db, 'b', 'none')], ['1', 'none']);
    assert.equal(db.isTransaction, false);
  } finally { db.close(); }
});

// Value: protects=settings keeping Finnamon's keys, ranges and canonical strings, so an imported database's settings read the same; fails_when=a range, a parse or the stored text differs from store.py's; why_new=the port is new; seam=the settings and state tables; no_claim=every key's help text
test('settings, state and amounts, as Finnamon\'s store.py', () => {
  const db = store.connect(join(scratch(), 'money', 'finnamon.db'));
  try {
    for (const [inp, out] of [['1200', 1200], ['1,200.50', 1200.5], ['$900', 900], ['-$5', -5], ['$ 1 200', 1200], [7, 7], ['1_000', 1000]]) assert.equal(store.parseAmount(inp), out, String(inp));
    assert.ok(Number.isNaN(store.parseAmount('nan')));
    assert.throws(() => store.parseAmount('ten', 'limit'), /limit must be a number of dollars, like 1200 or \$1,200/);
    assert.equal(store.setting(db, 'large_amount'), db.prepare("SELECT value FROM settings WHERE account_id='*' AND key='large_amount'").get().value, 'Finnamon\'s defaults are there');
    store.setSetting(db, 'large_amount', '$2,500.10');
    assert.equal(store.setting(db, 'large_amount'), '2500.1');
    store.setSetting(db, 'low_balance_threshold', '0.125', 'acct-1');
    assert.equal(store.setting(db, 'low_balance_threshold', 'acct-1'), '0.12', 'half to even, as Python\'s .2f');
    assert.equal(store.settingNum(db, 'low_balance_threshold', 9, 'acct-1'), 0.12);
    store.setSetting(db, 'low_balance_threshold', null, 'acct-1');
    assert.equal(store.setting(db, 'low_balance_threshold', 'acct-1'), store.setting(db, 'low_balance_threshold'), 'the override unset falls back to the global');
    assert.throws(() => store.setSetting(db, 'large_amount', null), /global large_amount cannot be unset/);
    assert.throws(() => store.setSetting(db, 'large_amount', '1e9'), /large_amount must be between 0 and 1e\+07/);
    assert.throws(() => store.setSetting(db, 'sync_interval_hours', 4), /operational setting/);
    store.setSetting(db, 'sync_interval_hours', 4, '*', true);
    assert.throws(() => store.setSetting(db, 'sync_interval_hours', 20, '*', true), /capped at 12/);
    assert.throws(() => store.setSetting(db, 'nope', 1), /unknown setting nope/);
    store.setSetting(db, 'assistant', ' Codex ');
    assert.equal(store.setting(db, 'assistant'), 'codex');
    db.prepare("INSERT OR REPLACE INTO settings(account_id, key, value) VALUES ('*', 'dup_window_days', 'garbage')").run();
    assert.equal(store.settingNum(db, 'dup_window_days', 3), 3, 'a bad row never breaks anything');
    db.prepare("INSERT OR REPLACE INTO settings(account_id, key, value) VALUES ('*', 'dup_window_days', '400')").run();
    assert.equal(store.settingNum(db, 'dup_window_days', 3), 30, 'clamped to its range');
    store.setState(db, 'k', 5); store.setState(db, 'k', null);
    assert.equal(store.getState(db, 'k', 'd'), null);
    assert.match(store.nowLocal(new Date(2026, 0, 2, 3, 4, 5)), /^2026-01-02 03:04:05$/);
    assert.equal(store.filing(db, 'alex'), 'alex');
    assert.equal(store.fileUnder(db), 'me', 'a fresh store\'s one owner is me');
    assert.equal(store.fileUnder(db, 'joint'), 'me');
  } finally { db.close(); }
});

// Optional: a store migrated by Node opens in Finnamon's own Python with nothing to apply. Runs only when
// FINNAMON_CHECKOUT names a Finnamon checkout with its .venv; FINNAMON_HOME is a scratch folder, never ~/.finnamon.
const checkout = process.env.FINNAMON_CHECKOUT;
test('a store migrated by Node opens in Finnamon\'s Python with nothing pending', { skip: !(checkout && existsSync(join(checkout, '.venv', 'bin', 'python'))) && 'set FINNAMON_CHECKOUT to a Finnamon checkout to run it' }, () => {
  const home = scratch(), path = join(home, 'finnamon.db');
  copyFileSync(join(FIX, 'finnamon-demo.db'), path);
  store.connect(path).close();
  const py = 'import json\nfrom finnamon import store, budgets\nc = store.connect()\nprint(json.dumps({"applied": store.migrate(c), "overall": bool(budgets.overall(c))}))';
  const r = spawnSync(join(checkout, '.venv', 'bin', 'python'), ['-I', '-c', py], { cwd: home, env: { ...process.env, FINNAMON_HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), { applied: [], overall: true });
});
