// Alert detection (server/money/detect.js, docs/designs/money-v2.md M7): Finnamon's detectors copied byte for byte
// and hash-checked, and detect.run inserting exactly the alerts Finnamon's own detect.run inserts on the same fixture
// for the same as_of (test/fixtures/money/make-alerts.py wrote finnamon-alerts.db and finnamon-alerts.json with
// Finnamon's Python), which proves the SQL is untouched. Then the count's cycle running detect after the sync, and the
// alert kinds a rule can quiet computed from the files. Scratch folders only; never real Plaid. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, appendFileSync } from 'fs';
import { createHash } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as store from '../server/money/store.js';
import * as detect from '../server/money/detect.js';
import * as budgets from '../server/money/budgets.js';
import * as timer from '../server/money/timer.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const HASHES = fileURLToPath(new URL('../server/money/finnamon-detectors.sha256', import.meta.url));
const EXPECTED = JSON.parse(readFileSync(join(FIX, 'finnamon-alerts.json'), 'utf8'));
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-detect-')));
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const COLS = 'tier, kind, key, account_id, transaction_id, payload_json, as_of, verdict, resolution';

// The checked-in hashes against a detectors folder: [problems]
function checkHashes(dir) {
  const want = readFileSync(HASHES, 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(/\s+/));
  const problems = [];
  for (const [h, f] of want) if (!existsSync(join(dir, f))) problems.push(`${f} is missing`); else if (sha(join(dir, f)) !== h) problems.push(`${f} changed`);
  const listed = new Set(want.map(w => w[1]));
  const files = ['_prelude.sql', ...['rules', 'candidates'].flatMap(s => (existsSync(join(dir, s)) ? readdirSync(join(dir, s)).filter(f => f.endsWith('.sql')).map(f => `${s}/${f}`) : []))];
  for (const f of files) if (existsSync(join(dir, f)) && !listed.has(f)) problems.push(`${f} has no hash`);
  return problems;
}

// A scratch store holding the M7 fixture (Finnamon's demo household plus the rows make-alerts.py added)
function fixture(name = 'finnamon-alerts.db') {
  const dir = scratch();
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, name), store.dbPath(dir));
  const db = store.connect(store.dbPath(dir));
  return { dir, db, cleanup: () => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}

// Value: protects=Finnamon's detectors staying byte-identical; fails_when=a copied detector is edited, removed, or a new one is added without its hash; why_new=the copies are new; seam=the files on disk; no_claim=that Finnamon hasn't changed them since 61b4cd7
test('Finnamon\'s detectors are byte for byte the hashed copies, and editing one fails', () => {
  const text = readFileSync(HASHES, 'utf8');
  assert.match(text, /Finnamon v0\.58\.0\.1 \(61b4cd7/, 'the version they came from');
  const lines = text.split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(/\s+/)[1]);
  assert.equal(lines.length, 13, 'the prelude, 6 rules and 6 candidates');
  assert.deepEqual(checkHashes(detect.DETECTORS), []);
  assert.deepEqual(detect.detectors().map(f => f.slice(detect.DETECTORS.length + 1)), lines.filter(l => l !== '_prelude.sql'), 'run in Finnamon\'s order: rules, then candidates, each by name');

  const copy = join(scratch(), 'detectors');
  try {
    cpSync(detect.DETECTORS, copy, { recursive: true });
    assert.deepEqual(checkHashes(copy), []);
    appendFileSync(join(copy, 'rules', 'low_balance.sql'), '\n');
    writeFileSync(join(copy, 'candidates', 'mine.sql'), 'SELECT 1;\n');
    rmSync(join(copy, '_prelude.sql'));
    assert.deepEqual(checkHashes(copy).sort(), ['_prelude.sql is missing', 'candidates/mine.sql has no hash', 'rules/low_balance.sql changed']);
  } finally { rmSync(join(copy, '..'), { recursive: true, force: true }); }
});

// Value: protects=the done-when "on a fixture, detect inserts the same alert keys as Finnamon's detect.run for the same as_of"; fails_when=any detector's SQL, the prelude's assembly, the WITH-to-comma join, the binding of :as_of, the payload or the dedup differs from Finnamon's (one key, kind, account, transaction or payload byte off), or a second run inserts again; why_new=detect.js is new; seam=Finnamon's own Python output, checked in; no_claim=every possible household (the fixture fires all 12 detectors at least once)
test('detect.run inserts exactly the alerts Finnamon\'s detect.run inserts, as_of by as_of, and a second run nothing', () => {
  const { db, cleanup } = fixture();
  try {
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM alerts').get().n), 0, 'the fixture starts with no alerts');
    for (const r of EXPECTED.runs) {
      const ids = detect.run(db, r.as_of);
      const rows = ids.length ? db.prepare(`SELECT ${COLS} FROM alerts WHERE id IN (${ids.join(',')}) ORDER BY id`).all().map(x => ({ ...x })) : [];
      assert.deepEqual(rows, r.inserted, `as_of ${r.as_of}${r.again ? ', the second run' : ''}`);
      if (r.again) assert.deepEqual(ids, [], 'a second run at the same as_of inserts nothing');
    }
    assert.deepEqual(db.prepare('SELECT key, resolution FROM alerts ORDER BY id').all().map(x => ({ ...x })), EXPECTED.final);
    const kinds = new Set(EXPECTED.runs.flatMap(r => r.inserted.map(a => a.kind)));
    assert.equal(kinds.size, 12, `every detector fired at least once: ${[...kinds].join(', ')}`);
    assert.ok(!EXPECTED.runs.some(r => r.inserted.some(a => a.key === 'anom:nosrc:fx-pos')), 'and the suppressed charge did not');
  } finally { cleanup(); }
});

// Value: protects=a broken detector being loud, never fatal (detect.run's except); fails_when=one failing detector stops the others, raises, leaves a transaction open, or raises no health:detector alert (or raises it twice in a day); why_new=new port; seam=a copied detectors folder with one broken file; no_claim=the words Python's sqlite3 gives for the same error
test('a detector that fails raises one health:detector alert for the day, and the rest still run', () => {
  const { dir, db, cleanup } = fixture();
  const copy = join(dir, 'detectors');
  try {
    cpSync(detect.DETECTORS, copy, { recursive: true });
    writeFileSync(join(copy, 'rules', 'broken.sql'), "SELECT account_id, 'broken', no_such_column FROM tx;\n");
    const ids = detect.run(db, '2026-11-01 08:00:00', { dir: copy });
    const keys = db.prepare(`SELECT key FROM alerts WHERE id IN (${ids.join(',')})`).all().map(r => r.key);
    assert.ok(keys.includes('health:detector:broken:2026-11-01'));
    assert.ok(keys.includes('lowbal:demo-chk:2026-10-25 06:00:00'), 'the detectors after it still ran');
    const p = JSON.parse(db.prepare("SELECT payload_json FROM alerts WHERE key='health:detector:broken:2026-11-01'").get().payload_json);
    assert.equal(p.detector, 'broken.sql');
    assert.match(p.error, /no_such_column/);
    assert.equal(db.isTransaction, false, 'no transaction left open');
    assert.deepEqual(detect.run(db, '2026-11-01 09:00:00', { dir: copy }), [], 'the same failure the same day is the same alert');
  } finally { cleanup(); }
});

// Value: protects=budgets.rule_kinds computed from the files (M6 held it as a constant until now); fails_when=the list drifts from the detector files, or a detector that reads `suppressed` is missing from it; why_new=the computation replaces the constant; seam=the copied files; no_claim=none
test('the alert kinds a rule can quiet are computed from the copied detectors', () => {
  assert.deepEqual(detect.suppressibleKinds(), ['duplicate_charge', 'recurring_price', 'anomaly:amount_outlier', 'anomaly:first_merchant', 'anomaly:new_category', 'anomaly:no_source', 'anomaly:unmatched_transfer']);
  assert.deepEqual(budgets.ruleKinds(), ['anomaly:amount_outlier', 'anomaly:first_merchant', 'anomaly:new_category', 'anomaly:no_source', 'anomaly:recurring_changed', 'anomaly:unmatched_transfer', 'duplicate_charge', 'recurring_price']);
  assert.ok(!/SUPPRESSIBLE_DETECTORS/.test(readFileSync(fileURLToPath(new URL('../server/money/budgets.js', import.meta.url)), 'utf8')), 'no held list is left');
});

// Value: protects=detection's place in the count, in run.cycle's order (after sync_all, before last_run); fails_when=the cycle doesn't detect, detects before the sync, or detects when the count was skipped for want of keys; why_new=the cycle's slot is filled now; seam=timer.cycle on a real store with an injected Plaid; no_claim=the Bulletin (test/money-alerts.test.js)
test('the count runs detect after the sync, and not when it was skipped for want of keys', async () => {
  const { dir, db, cleanup } = fixture('finnamon-demo.db');
  try {
    db.exec('DELETE FROM alerts');
    const order = [];
    const plaid = { env: 'sandbox' };
    const skipped = await timer.cycle(db, { configDir: dir, plaid, env: 'sandbox' });
    assert.equal(skipped.skipped, 'NO_CREDENTIALS');
    assert.deepEqual(skipped.alerts, []);
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM alerts').get().n), 0, 'no keys, no count, no detection');

    db.exec("PRAGMA foreign_keys=OFF; DELETE FROM accounts; DELETE FROM items; PRAGMA foreign_keys=ON");
    db.exec("INSERT INTO items (item_id, institution, owner, source, created_at) VALUES ('import:coral', 'Coral Bank', (SELECT owner FROM owners LIMIT 1), 'manual', '2026-01-01 00:00:00')");
    db.prepare("INSERT OR REPLACE INTO settings (account_id, key, value) VALUES ('*', 'import_max_age_days', '30')").run(); // no Plaid bank: the sync has nothing to call, the cycle still detects
    const res = await timer.cycle(db, { configDir: dir, plaid: { env: 'sandbox', post: () => { order.push('plaid'); throw new Error('no call'); } } });
    assert.equal(res.error, null);
    const keys = db.prepare(`SELECT key FROM alerts WHERE id IN (${res.alerts.join(',')})`).all().map(r => r.key);
    assert.ok(keys.includes('health:import:coral:import:2026-01-01 00:00:00'), `a bank by file with no file for 30 days: ${keys.join()}`);
    assert.equal(store.getState(db, 'last_run'), res.as_of);
    assert.deepEqual(order, []);
  } finally { cleanup(); }
});
