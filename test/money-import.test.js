// Bring your Finnamon database (server/money/import.js), on scratch folders only, with fixtures made by Finnamon's own
// Python (test/fixtures/money/make-fixtures.py): the demo household at 015, an older household at 012, the demo open in
// WAL mode with rows only in its -wal, and a secrets.toml written by Finnamon's secrets.write with made-up values.
// Never ~/.star-quest/money or ~/.finnamon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'stream';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import * as imp from '../server/money/import.js';
import * as properties from '../server/money/properties.js';
import { startServer } from '../server/index.js';
import { createPlaid } from '../server/money/plaid.js';
import { createFakePlaid } from './fake-plaid.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-import-')));
const mode = f => statSync(f).mode & 0o777;
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const OURS = ['100_sq_account_prefs.sql', '101_sq_items.sql', '102_sq_by_hand.sql', '103_sq_imports.sql', '104_sq_alert_posts.sql'];
const SECRET_VALUES = ['access-sandbox', 'sandbox-secret-fixture', 'telegram-fixture-token', 'client-fixture-0001'];
const names = db => db.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(r => r.name);
const n = (db, sql) => Number(Object.values(db.prepare(sql).get())[0]);

// A config dir with the drop folder holding the given fixtures: { 'finnamon.db': 'finnamon-demo.db', ... }
function drop(files, configDir = scratch()) {
  const dir = imp.importDir(configDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const [to, from] of Object.entries(files)) copyFileSync(join(FIX, from), join(dir, to));
  return configDir;
}
// Every file under a folder, with its hash: a dry run leaves this alone
function tree(dir, base = dir, out = {}) {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) tree(p, base, out); else out[p.slice(base.length + 1)] = sha(p);
  }
  return out;
}
const fixtureCounts = file => {
  const db = new DatabaseSync(join(FIX, file), { readOnly: true });
  try { return Object.fromEntries(imp.COUNTED.map(t => [t, n(db, `SELECT COUNT(*) FROM ${t}`)])); } finally { db.close(); }
};

// Value: protects=the done-when "a dry run reports the counts and changes no file", and that no secret reaches the report; fails_when=a count is wrong, a file in money/ changes or appears (beyond the report), the staging copy is left, or a token, secret or the full client_id is in the report; why_new=the import is new; seam=the real fixture from Finnamon's Python on disk; no_claim=the plate's drawing of it
test('a dry run reports the counts, the migrations, the logins, and changes no file', () => {
  const configDir = drop({ 'finnamon.db': 'finnamon-demo.db', 'secrets.toml': 'finnamon-secrets.toml' });
  // A store Star Quest made already (Install), and secrets of its own with the same keys
  store.connect(store.dbPath(configDir)).close();
  secrets.write(configDir, { plaid: { client_id: 'client-fixture-0001' }, items: { 'sq-own': 'tok-own' } });
  const before = tree(store.moneyDir(configDir));
  const r = imp.check(configDir);
  const after = tree(store.moneyDir(configDir));
  assert.deepEqual(Object.keys(after).sort(), [...Object.keys(before), `import/${imp.REPORT_FILE}`].sort(), 'only the report is new: no staging copy left');
  for (const [f, h] of Object.entries(before)) assert.equal(after[f], h, `${f} unchanged`);

  assert.equal(r.ok, true, r.blockers.join(' '));
  assert.equal(r.integrity, 'ok');
  assert.deepEqual(Object.fromEntries(imp.COUNTED.map(t => [t, r.counts[t]])), fixtureCounts('finnamon-demo.db'));
  assert.ok(r.counts.transactions > 100 && r.counts.items === 4 && r.counts.alerts > 0);
  assert.deepEqual(r.migrations.pending, OURS, 'the demo is at 015: only Star Quest\'s own would run');
  assert.equal(r.migrations.last, '015_budget_period.sql');
  assert.equal(r.demo, true);
  assert.match(r.warnings.join(' '), /demo household/);
  assert.match(r.asOf, /^2026-11-01 /, 'as of the other Mac\'s last sync');
  assert.ok(r.transactions.first < r.transactions.last);
  assert.deepEqual({ ...r.secrets }, { present: true, plaidBanks: 4, tokens: 3, missing: ['Rocket Mortgage'], extra: 1, telegram: true, env: ['sandbox'], clientId: '…0001', conflict: false });
  assert.deepEqual({ exists: r.store.exists, hasData: r.store.hasData }, { exists: true, hasData: false });
  // The report on disk is the same, and neither holds a secret
  const saved = readFileSync(join(imp.importDir(configDir), imp.REPORT_FILE), 'utf8');
  assert.deepEqual(JSON.parse(saved), JSON.parse(JSON.stringify(r)));
  assert.equal(mode(join(imp.importDir(configDir), imp.REPORT_FILE)), 0o600);
  for (const v of SECRET_VALUES) assert.ok(!saved.includes(v), `the report has no ${v}`);
});

// Value: protects=the done-when "a real run leaves a store the runner accepts, secrets.toml at 0600 holding the items, and import/ empty", plus sq_alerts_from and every row kept; fails_when=the runner has anything left to apply, a row is lost, telegram's token or a gone bank's token is written, the drop folder keeps a file, or old alerts would reach the Bulletin; why_new=the import is new; seam=node:sqlite on real files, Finnamon's own secrets.toml; no_claim=a sync working with the tokens (M4)
test('a real run leaves a store the runner accepts, the secrets at 0600 holding the items, and import/ empty', () => {
  const configDir = drop({ 'finnamon.db': 'finnamon-demo.db', 'secrets.toml': 'finnamon-secrets.toml' });
  secrets.write(configDir, { items: { 'simplefin-ish': 'kept' }, simplefin: { 'simplefin:x': 'https://kept' } });
  const out = imp.run(configDir);
  assert.equal(out.ok, true);
  assert.deepEqual(out.applied, OURS);
  assert.equal(out.backup, null, 'there was no store to back up');
  assert.deepEqual(readdirSync(imp.importDir(configDir)), [], 'import/ is empty');
  assert.deepEqual(readdirSync(store.moneyDir(configDir)).filter(f => f.startsWith('.')), [], 'no work or staging folder left');
  const db = store.connect(store.dbPath(configDir));
  try {
    assert.deepEqual(store.migrate(db), [], 'the runner accepts it');
    assert.deepEqual(names(db).slice(-5), OURS);
    assert.equal(names(db).length, 20);
    assert.deepEqual(Object.fromEntries(imp.COUNTED.map(t => [t, n(db, `SELECT COUNT(*) FROM ${t}`)])), fixtureCounts('finnamon-demo.db'));
    assert.equal(store.getState(db, 'sq_alerts_from'), String(n(db, 'SELECT MAX(id) FROM alerts')));
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  } finally { db.close(); }
  assert.equal(mode(store.dbPath(configDir)), 0o600);
  assert.equal(mode(secrets.secretsPath(configDir)), 0o600);
  const s = secrets.load(configDir);
  assert.deepEqual(s.plaid, { client_id: 'client-fixture-0001', sandbox_secret: 'sandbox-secret-fixture' });
  assert.deepEqual(s.items, { 'demo-amex': 'access-sandbox-amex-fixture', 'demo-chase': 'access-sandbox-chase-fixture', 'demo-fid': 'access-sandbox-fid-fixture', 'simplefin-ish': 'kept' });
  assert.deepEqual(s.simplefin, { 'simplefin:x': 'https://kept' });
  assert.ok(!readFileSync(secrets.secretsPath(configDir), 'utf8').includes('telegram'), '[telegram] is left behind');
  assert.equal(out.tokens, 3);
  assert.ok(!JSON.stringify(out).includes('access-sandbox'));
});

// Value: protects=the done-when "an older Finnamon DB (at 012) gets 013-015", with the runner's snapshot and every row kept; fails_when=013-015 are skipped or misordered, a row is lost, the snapshot is missing; why_new=the import is new; seam=a 012 database made by Finnamon's own runner; no_claim=what 013-015 do to the data (Finnamon's own tests)
test('an older Finnamon database, at 012, gets 013-015 and then Star Quest\'s, keeping every row', () => {
  const configDir = drop({ 'finnamon.db': 'finnamon-012.db' });
  const r = imp.check(configDir);
  assert.equal(r.ok, true, r.blockers.join(' '));
  assert.equal(r.migrations.last, '012_budget_selectors.sql');
  assert.deepEqual(r.migrations.pending, ['013_unmerge_owner.sql', '014_budget_limit_history.sql', '015_budget_period.sql', ...OURS]);
  assert.equal(r.demo, false);
  assert.equal(r.asOf, '2026-10-30 07:15:00');
  assert.deepEqual(r.banks.map(b => [b.name, b.source, b.accounts]), [['HSBC', 'manual', 1], ['Old Credit Union', 'plaid', 1]]);
  assert.match(r.warnings.join(' '), /No secrets\.toml came with it/);
  const out = imp.run(configDir);
  assert.deepEqual(out.applied, r.migrations.pending);
  const db = store.connect(store.dbPath(configDir));
  try {
    assert.deepEqual(names(db).filter(x => x < '1').map(x => x.slice(0, 3)), Array.from({ length: 15 }, (_, i) => String(i + 1).padStart(3, '0')));
    assert.deepEqual(Object.fromEntries(imp.COUNTED.map(t => [t, n(db, `SELECT COUNT(*) FROM ${t}`)])), fixtureCounts('finnamon-012.db'));
    assert.ok(db.prepare("SELECT 1 FROM pragma_table_info('accounts') WHERE name='owner_before_merge'").get(), '013 ran');
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='budget_limit_history'").get(), '014 ran');
    assert.equal(store.getState(db, 'sq_alerts_from'), '1');
  } finally { db.close(); }
  assert.ok(existsSync(join(store.moneyDir(configDir), 'finnamon.pre-013_unmerge_owner.db')), 'the runner\'s snapshot is kept beside the store');
  assert.deepEqual(secrets.load(configDir).items, {});
});

// Value: protects=the done-when "a newer one is refused with the doc's message", and that a refused run changes nothing; fails_when=the words differ, the run goes ahead, or the store, secrets or dropped files change; why_new=the import is new; seam=a real database naming 016_goals.sql; no_claim=a real Finnamon 016
test('a database from a newer Finnamon is refused with the doc\'s words, and nothing changes', () => {
  const configDir = drop({ 'finnamon.db': 'finnamon-demo.db', 'secrets.toml': 'finnamon-secrets.toml' });
  const w = new DatabaseSync(join(imp.importDir(configDir), 'finnamon.db'));
  w.exec("INSERT INTO schema_migrations(name) VALUES ('016_goals.sql')");
  w.close();
  store.connect(store.dbPath(configDir)).close();
  const before = tree(store.moneyDir(configDir));
  const r = imp.check(configDir);
  assert.equal(r.ok, false);
  assert.deepEqual(r.blockers, ['This database is from a newer Finnamon than this Star Quest knows: it has `016_goals.sql`. Nothing was changed. '
    + 'Update Star Quest (or ask Vega to post a quest to copy Finnamon\'s new migration), then try again.']);
  assert.throws(() => imp.run(configDir), e => e.code === 'MONEY_IMPORT_BLOCKED' && /newer Finnamon/.test(e.message));
  const after = tree(store.moneyDir(configDir));
  delete after[`import/${imp.REPORT_FILE}`];
  assert.deepEqual(after, before, 'the store, the secrets and the dropped files are as they were');
});

// Value: protects=the done-when "a WAL-mode source with uncommitted pages in -wal comes over complete", and the old alerts' line drawn after them; fails_when=the store is a raw copy of the .db (the -wal's rows lost), or sq_alerts_from stops short of the -wal's alert; why_new=the import is new; seam=a -wal made by Finnamon's own connection, never checkpointed; no_claim=a -wal torn mid-write
test('a WAL-mode source with rows only in its -wal comes over complete', () => {
  const alone = new DatabaseSync(join(FIX, 'finnamon-demo.db'), { readOnly: true });
  assert.equal(n(alone, "SELECT COUNT(*) FROM transactions WHERE transaction_id LIKE 'wal-%'"), 0, 'the demo has none of them');
  alone.close();
  const configDir = drop({ 'finnamon.db': 'finnamon-wal.db', 'finnamon.db-wal': 'finnamon-wal.db-wal', 'secrets.toml': 'finnamon-secrets.toml' });
  const r = imp.check(configDir);
  assert.equal(r.source.wal, true);
  assert.equal(r.counts.transactions, fixtureCounts('finnamon-demo.db').transactions + 3);
  imp.run(configDir);
  const db = store.connect(store.dbPath(configDir));
  try {
    assert.equal(n(db, "SELECT COUNT(*) FROM transactions WHERE transaction_id LIKE 'wal-%'"), 3);
    const walAlert = n(db, "SELECT id FROM alerts WHERE key='wal:only:1'");
    assert.ok(walAlert > 0);
    assert.equal(store.getState(db, 'sq_alerts_from'), String(walAlert));
  } finally { db.close(); }
  assert.deepEqual(readdirSync(imp.importDir(configDir)), []);
});

// Value: protects=Settings naming the store's banks as the Backpack counts them; fails_when=a by-hand account (an item of its own) or a second link at one bank counts as another bank in "It replaces Star Quest's money store (N banks…)"; why_new=Settings said 5 banks where the key said 4; seam=check() on a real store; no_claim=the page's wording
test('the store being replaced counts banks as the Backpack does: things by hand and a second link are no new bank', () => {
  const configDir = scratch();
  store.ensureMoneyDir(store.moneyDir(configDir));
  copyFileSync(join(FIX, 'finnamon-demo.db'), store.dbPath(configDir));
  const db = store.connect(store.dbPath(configDir));
  try {
    properties.addAccount(db, { name: 'Wallet', value: '40', kind: 'cash' });
    db.prepare("INSERT INTO items (item_id, institution, owner, source) VALUES ('manual:chase-file', 'Chase', 'alex', 'manual')").run();
    // folded as purse.js folds it (JS toLowerCase), not SQLite's ASCII-only lower()
    db.prepare("INSERT INTO items (item_id, institution, owner, source) VALUES ('manual:cm-1', 'Crédit Mutuel', 'alex', 'manual'), ('manual:cm-2', 'CRÉDIT MUTUEL', 'alex', 'manual')").run();
  } finally { db.close(); }
  drop({ 'finnamon.db': 'finnamon-012.db' }, configDir);
  const r = imp.check(configDir);
  assert.equal(r.store.banks, 5, 'Chase, American Express, Fidelity, Rocket Mortgage and Crédit Mutuel');
  assert.equal(r.household.banks, 2, 'the dry run counts the other database\'s banks the same way');
});

// Value: protects=replacing a store that holds data only after the second confirm, with a backup of it first; fails_when=a store with data is replaced without replace, or no backup is made, or the backup isn't the old data; why_new=the import is new; seam=two real runs; no_claim=the plate's confirm dialog
test('a store holding data is replaced only when told, after a backup of it', () => {
  const configDir = drop({ 'finnamon.db': 'finnamon-012.db' });
  imp.run(configDir);
  drop({ 'finnamon.db': 'finnamon-demo.db', 'secrets.toml': 'finnamon-secrets.toml' }, configDir);
  const r = imp.check(configDir);
  assert.deepEqual([r.store.hasData, r.store.banks, r.store.transactions], [true, 2, 40]);
  const before = sha(store.dbPath(configDir));
  assert.throws(() => imp.run(configDir), e => e.code === 'MONEY_IMPORT_REPLACE');
  assert.equal(sha(store.dbPath(configDir)), before, 'untouched without the confirm');
  assert.ok(existsSync(join(imp.importDir(configDir), 'secrets.toml')), 'the dropped files stay');
  const out = imp.run(configDir, { replace: true });
  assert.match(out.backup, /^finnamon-before-import-\d{4}-\d\d-\d\d-\d{6}\.db$/);
  const bdir = imp.backupsDir(configDir);
  assert.equal(mode(bdir), 0o700);
  assert.equal(mode(join(bdir, out.backup)), 0o600);
  const b = new DatabaseSync(join(bdir, out.backup), { readOnly: true });
  try { assert.equal(n(b, 'SELECT COUNT(*) FROM transactions'), 40); } finally { b.close(); }
  const db = store.connect(store.dbPath(configDir));
  try { assert.equal(n(db, 'SELECT COUNT(*) FROM items'), 4); } finally { db.close(); }
});

// Value: protects=a conflicting [plaid] client_id stopping the run, and a failure mid-run leaving the old store as it was; fails_when=different keys are merged (every token would break), or a migration failing half-way leaves a new store, a changed secrets file, an emptied drop folder or a work folder behind; why_new=the import is new; seam=a real migration that throws inside the runner; no_claim=a disk filling up mid-swap
test('different Plaid keys stop it, and a failure half-way leaves everything as it was', () => {
  const configDir = drop({ 'finnamon.db': 'finnamon-demo.db', 'secrets.toml': 'finnamon-secrets.toml' });
  secrets.write(configDir, { plaid: { client_id: 'another-team-9999', production_secret: 'p' }, items: { a: 'b' } });
  const r = imp.check(configDir);
  assert.equal(r.secrets.conflict, true);
  assert.match(r.blockers[0], /^Star Quest already has different Plaid keys \(client_id …9999\) from the ones in the copied secrets\.toml \(…0001\)/);
  assert.ok(!JSON.stringify(r).includes('another-team-9999'));
  const before = tree(store.moneyDir(configDir));
  assert.throws(() => imp.run(configDir), e => e.code === 'MONEY_IMPORT_BLOCKED');
  const after = tree(store.moneyDir(configDir));
  delete after[`import/${imp.REPORT_FILE}`]; delete before[`import/${imp.REPORT_FILE}`];
  assert.deepEqual(after, before);

  // A failure inside the runner (a broken migration), with a store holding data in place
  secrets.write(configDir, { plaid: { client_id: 'client-fixture-0001' } });
  const migrations = join(scratch(), 'migrations');
  cpSync(store.MIGRATIONS, migrations, { recursive: true });
  const old = drop({ 'finnamon.db': 'finnamon-012.db' }, scratch());
  imp.run(old);
  copyFileSync(store.dbPath(old), store.dbPath(configDir));
  writeFileSync(join(migrations, '105_broken.sql'), 'CREATE TABLE sq_broken (x);\nSELECT * FROM no_such_table;\n');
  const held = tree(store.moneyDir(configDir));
  assert.throws(() => imp.run(configDir, { replace: true, migrations }), e => e.code === 'MONEY_IMPORT_FAILED' && /nothing was changed/.test(e.message));
  const now = tree(store.moneyDir(configDir));
  delete now[`import/${imp.REPORT_FILE}`]; delete held[`import/${imp.REPORT_FILE}`];
  assert.deepEqual(now, held, 'the old store, the secrets and the dropped files are as they were');
  assert.deepEqual(readdirSync(store.moneyDir(configDir)).filter(f => f.startsWith('.')), [], 'no work or staging folder left');
});

// Value: protects=the picker's files landing under the names the flow expects, a new database dropping a stale -wal, and the drop folder's problems in words; fails_when=a picked backup isn't named finnamon.db, an old -wal stays beside a new database (it would corrupt it), an unrelated file is accepted, or two databases aren't refused; why_new=the picker is new; seam=upload() with a real stream; no_claim=the browser's file input
test('picked files land as finnamon.db, finnamon.db-wal and secrets.toml; a new database drops an old -wal', async () => {
  assert.deepEqual(['finnamon.db', 'finnamon-2026-11-14.db', 'finnamon.db-wal', 'finnamon.db-shm', 'secrets.toml', 'notes.txt'].map(imp.targetName),
    ['finnamon.db', 'finnamon.db', 'finnamon.db-wal', null, 'secrets.toml', undefined]);
  const configDir = drop({ 'finnamon.db': 'finnamon-wal.db', 'finnamon.db-wal': 'finnamon-wal.db-wal' });
  await imp.upload(configDir, 'finnamon-2026-11-14.db', Readable.from([readFileSync(join(FIX, 'finnamon-012.db'))]));
  await imp.upload(configDir, 'secrets.toml', Readable.from([readFileSync(join(FIX, 'finnamon-secrets.toml'))]));
  await assert.rejects(imp.upload(configDir, 'notes.txt', Readable.from(['x'])), e => e.code === 'MONEY_IMPORT_PICK');
  assert.deepEqual(readdirSync(imp.importDir(configDir)).sort(), ['finnamon.db', 'secrets.toml']);
  assert.equal(mode(join(imp.importDir(configDir), 'secrets.toml')), 0o600);
  assert.equal(mode(imp.importDir(configDir)), 0o700);
  assert.equal(imp.check(configDir).migrations.last, '012_budget_selectors.sql');
  // Two databases dropped by hand: which one is meant isn't guessed
  const two = drop({ 'finnamon-2026-11-07.db': 'finnamon-012.db', 'finnamon-2026-11-14.db': 'finnamon-demo.db' });
  assert.throws(() => imp.check(two), e => e.code === 'MONEY_IMPORT_DROP' && /2 databases/.test(e.message));
  // One dropped under another name (a weekly backup) is the one
  const one = drop({ 'finnamon-2026-11-14.db': 'finnamon-demo.db' });
  assert.equal(imp.check(one).source.db, 'finnamon-2026-11-14.db');
  // A database that isn't one
  const junk = scratch(); mkdirSync(imp.importDir(junk), { recursive: true }); writeFileSync(join(imp.importDir(junk), 'finnamon.db'), 'not sqlite at all, just words '.repeat(200));
  assert.match(imp.check(junk).blockers[0], /isn't a database Star Quest can open/);
});

// Value: protects=the routes' gate and their answers: the cookie, this page's origin and header for a change, Finance installed, no secret in any response; fails_when=a route skips the gate, works with Finance uninstalled, or a response carries a token or secret; why_new=the routes are new; seam=the real server over HTTP; no_claim=the page's drawing
test('the routes: behind the gate, only with Finance installed, never a secret in a response', async () => {
  const configDir = scratch();
  // The proving sync after Bring it over (M4) meets a fake Plaid that refuses every call: never the real one
  const fp = createFakePlaid({ client_id: 'none', secret: 'none' });
  const app = await startServer({ configDir, port: 0, billion: false, money: { plaid: createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch }) } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const call = (path, { headers = own, body, json } = {}) => fetch(`${base}/api/money/import${path}`, { method: body !== undefined || json ? 'POST' : 'GET', headers: json ? { ...headers, 'Content-Type': 'application/json' } : headers, body: json ? JSON.stringify(json) : body })
    .then(async r => ({ status: r.status, text: await r.text() })).then(r => ({ ...r, json: (() => { try { return JSON.parse(r.text); } catch { return null; } })() }));
  try {
    assert.equal((await fetch(`${base}/api/money/import`)).status, 401);
    assert.equal((await call('/check', { headers: { ...own, 'X-Star-Quest': '' }, body: '' })).status, 403);
    assert.equal((await call('/check', { headers: { ...own, origin: 'http://evil.example' }, body: '' })).status, 403);
    const off = await call('/check', { body: '' });
    assert.deepEqual([off.status, off.json.code], [409, 'MONEY_NOT_INSTALLED']);
    assert.equal((await call('')).json.installed, false);
    writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
    const empty = await call('');
    assert.equal(empty.json.installed, true);
    assert.match(empty.json.dropDir, /money\/import\/$/);
    assert.equal(mode(imp.importDir(configDir)), 0o700, 'the drop folder is made, 0700');
    assert.equal((await call('/check', { body: '' })).json.code, 'MONEY_IMPORT_EMPTY');
    const up = (name, file) => call(`/finnamon?name=${encodeURIComponent(name)}`, { headers: { ...own, 'Content-Type': 'application/octet-stream' }, body: readFileSync(join(FIX, file)) });
    assert.equal((await up('finnamon.db', 'finnamon-demo.db')).status, 200);
    const s = await up('secrets.toml', 'finnamon-secrets.toml');
    assert.deepEqual(s.json.state.drop.files.map(f => f.name), ['finnamon.db', 'secrets.toml']);
    const checked = await call('/check', { body: '' });
    assert.equal(checked.status, 200);
    assert.equal(checked.json.report.counts.items, 4);
    assert.equal((await call('')).json.report.checkedAt, checked.json.report.checkedAt, 'the last dry run comes back with the state');
    const rep = await call('/report');
    assert.equal(rep.json.counts.items, 4);
    const ran = await call('/run', { json: {} });
    assert.equal(ran.status, 200, ran.text);
    assert.equal(ran.json.result.store.banks, 4);
    assert.deepEqual(ran.json.state.drop.files, []);
    assert.equal(ran.json.result.proving.banks.length, 4, 'the proving sync ran, bank by bank');
    assert.ok(fp.calls.length > 0 && fp.calls.every(c => c.endpoint === '/accounts/get'), 'only the fake was asked');
    for (const r of [s, checked, rep, ran]) for (const v of SECRET_VALUES) assert.ok(!r.text.includes(v), `no ${v} in a response`);
    assert.equal((await call('/clear', { body: '' })).status, 200);
  } finally { await app.close(); }
});
