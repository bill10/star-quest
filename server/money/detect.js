// Alert detection (docs/designs/money-v2.md, "Port map": Alert detectors), a port of Finnamon's finnamon/detect.py
// (v0.58.0.1, 61b4cd7; the same as v0.58.0.0): assemble, kind_of, detectors, select, insert, join_family, run_one, run
// and resolve_recovered.
//
// A detector is a .sql file under detectors/rules/ (tier 'rule') or detectors/candidates/ (tier 'anomaly'), copied
// byte for byte from Finnamon (finnamon-detectors.sha256 holds their hashes, and test/money-detect.test.js fails if one
// changes). Each is prepended with detectors/_prelude.sql (so it can SELECT FROM tx, g, sv, sup) and returns rows
// (account_id, kind, key, transaction_id, payload). A detector starting with WITH gets its WITH turned into a comma so
// it continues the prelude's CTE list. A detector that throws is skipped, logged, and raises the rule alert
// health:detector:<name>:<date>, so a broken one is loud, never silent.
//
// Not ported: drafts_dir and migrate_drafts (Finnamon's detector drafts, written by its assistant; Star Quest has none)
// and explain (a CLI aid).
import { readdirSync, readFileSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { alertGroup, tx } from './store.js';
import { pyDumps } from './pyjson.js';

export const DETECTORS = fileURLToPath(new URL('./detectors', import.meta.url));
export const PRELUDE = join(DETECTORS, '_prelude.sql');

const read = f => readFileSync(f, 'utf8');
const stem = f => basename(f).replace(/\.sql$/, '');

export function assemble(sqlFile, kind) {
  const body = read(sqlFile).replace(/^\s*(--[^\n]*\n\s*)*WITH\b/i, ','); // continue the prelude's CTE list
  return `${read(PRELUDE).replaceAll('__KIND__', kind)}\n${body}`;
}

export function kindOf(sqlFile) {
  const tier = basename(dirname(sqlFile)) === 'candidates' ? 'anomaly' : 'rule';
  return [tier, tier === 'anomaly' ? `anomaly:${stem(sqlFile)}` : stem(sqlFile)];
}

// Python's sorted(glob('*.sql')): by code point, which is what a plain sort does on these ASCII names
const sqlIn = dir => readdirSync(dir).filter(f => f.endsWith('.sql')).sort().map(f => join(dir, f));
export function detectors(dir = DETECTORS) {
  return [...sqlIn(join(dir, 'rules')), ...sqlIn(join(dir, 'candidates'))];
}

// The alert kinds a suppression can quiet, from the detector files themselves: every detector that reads the prelude's
// `suppressed`, plus recurring_changed and recurring_price (by their stream). Finnamon's cli.py computes it the same way.
export function suppressibleKinds(dir = DETECTORS) {
  return detectors(dir).filter(f => read(f).includes('suppressed')).map(f => kindOf(f)[1]);
}

// The detector's rows, read outside any write lock, as arrays in the detector's column order (Finnamon reads r[0]..r[4])
export function select(db, sqlFile, asOf) {
  const stmt = db.prepare(assemble(sqlFile, kindOf(sqlFile)[1]));
  if (typeof stmt.setReturnArrays === 'function') { stmt.setReturnArrays(true); return stmt.all({ as_of: asOf }); }
  return stmt.all({ as_of: asOf }).map(r => Object.values(r));
}

export function insert(db, sqlFile, rows, asOf) {
  const [tier, kind] = kindOf(sqlFile);
  const ins = db.prepare('INSERT OR IGNORE INTO alerts (tier, kind, key, account_id, transaction_id, payload_json, as_of) VALUES (?,?,?,?,?,?,?)');
  const newIds = [];
  for (const r of rows) {
    const [accountId, rowKind, key, transactionId, payload] = r;
    const cur = ins.run(tier, rowKind || kind, key, accountId, transactionId, typeof payload === 'string' ? payload : pyDumps(payload), asOf);
    if (cur.changes) {
      const id = Number(cur.lastInsertRowid);
      newIds.push(id);
      joinFamily(db, id);
    }
  }
  return newIds;
}

// One transaction, one verdict: a detector that fires on a transaction triage has already judged, or a person has
// already resolved, takes that verdict and that resolution instead of being judged and shown again on its own.
export function joinFamily(db, alertId) {
  const ids = alertGroup(db, alertId).filter(i => i !== alertId);
  if (!ids.length || db.prepare('SELECT tier FROM alerts WHERE id=?').get(alertId).tier !== 'anomaly') return; // a rule is its own signal
  const q = ids.map(() => '?').join(',');
  const v = db.prepare(`SELECT verdict, confidence, reason FROM alerts WHERE id IN (${q}) AND tier='anomaly' AND verdict IS NOT NULL ORDER BY id LIMIT 1`).get(...ids);
  if (v) db.prepare('UPDATE alerts SET verdict=?, confidence=?, reason=? WHERE id=? AND verdict IS NULL').run(v.verdict, v.confidence, v.reason, alertId);
  const r = db.prepare(`SELECT resolved_at, resolution, suppression_id FROM alerts WHERE id IN (${q}) AND resolved_at IS NOT NULL ORDER BY id LIMIT 1`).get(...ids);
  if (r) db.prepare('UPDATE alerts SET resolved_at=?, resolution=?, suppression_id=? WHERE id=?').run(r.resolved_at, r.resolution, r.suppression_id, alertId);
}

export function runOne(db, sqlFile, asOf) {
  return insert(db, sqlFile, select(db, sqlFile, asOf), asOf);
}

// detect.run: every detector (or only those named), each in its own write transaction; returns the new alert ids
export function run(db, asOf, { only = null, dir = DETECTORS } = {}) {
  const newIds = [];
  for (const f of detectors(dir)) {
    if (only && !only.includes(stem(f))) continue;
    try {
      const rows = select(db, f, asOf);
      db.exec('BEGIN IMMEDIATE'); // only the inserts hold the write lock; dedup is alerts.key, so a row written meanwhile is ignored
      const ids = insert(db, f, rows, asOf);
      db.exec('COMMIT');
      newIds.push(...ids);
    } catch (e) { // any failing detector must be loud, not fatal
      if (db.isTransaction ?? true) { try { db.exec('ROLLBACK'); } catch {} }
      console.error(`Money: detector ${basename(f)} failed:`, e?.message ?? e);
      const cur = db.prepare("INSERT OR IGNORE INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','detector_error',?,?,?)")
        .run(`health:detector:${stem(f)}:${asOf.slice(0, 10)}`, pyDumps({ detector: basename(f), error: String(e?.message ?? e).slice(0, 500), as_of: asOf }), asOf);
      if (cur.changes) newIds.push(Number(cur.lastInsertRowid));
    }
  }
  try {
    tx(db, () => resolveRecovered(db));
  } catch (e) { // closing old alerts must never cost the new ones their delivery; the next run tries again
    console.error('Money: resolving recovered sync_health alerts failed:', e?.message ?? e);
  }
  return newIds;
}

// Close an open sync_health alert once its bank has synced since the alert saw it (status good, last_synced_at moved on:
// 'recovered'), or once a newer problem at the same bank has its own alert ('superseded'). Returns the rows closed.
export function resolveRecovered(db) {
  const newer = "EXISTS (SELECT 1 FROM alerts n WHERE n.kind = 'sync_health' AND n.id > alerts.id"
    + " AND json_extract(n.payload_json, '$.item_id') = json_extract(alerts.payload_json, '$.item_id'))";
  const synced = "EXISTS (SELECT 1 FROM items i WHERE i.item_id = json_extract(alerts.payload_json, '$.item_id') AND i.status = 'good'"
    + " AND COALESCE(i.last_synced_at, '') > COALESCE(json_extract(alerts.payload_json, '$.last_synced_at'), ''))";
  return Number(db.prepare(`UPDATE alerts SET resolved_at=datetime('now','localtime'), resolution=CASE WHEN ${synced} THEN 'recovered' ELSE 'superseded' END `
    + `WHERE kind='sync_health' AND resolved_at IS NULL AND (${synced} OR ${newer})`).run().changes);
}
