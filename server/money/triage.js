// Anomaly triage's bookkeeping (docs/designs/money-v2.md, "Port map": Triage): a port of the data side of Finnamon's
// finnamon/triage.py (v0.58.0.0, 490b240): untriaged, groups (the JSON shape the judge reads), set_verdict,
// _bump_attempts and suppressed. The SQL is Finnamon's, character for character.
//
// Finnamon's run_if_needed starts a headless Claude to judge; Star Quest doesn't. Vega reads the groups through its
// money_alerts tool now, and M7 hands them to it after each count and records its verdicts with setVerdict.
import { ALERT_GROUP, nowLocal, tx } from './store.js';

export const MAX_ATTEMPTS = 3;
export const MAX_REASON_CHARS = 500;

// A reason the user reads, at most max characters: a longer one is cut between words and says so with "…"
export function clipReason(s, max = MAX_REASON_CHARS) {
  const t = String(s ?? '').trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max); // one more than is kept, so a word ending right at the cut stays
  const space = head.search(/\s\S*$/);
  return `${head.slice(0, space > 0 ? space : max - 1).trimEnd()}…`;
}

export function untriaged(db) {
  return db.prepare(`SELECT *, ${ALERT_GROUP} AS grp FROM alerts WHERE tier='anomaly' AND verdict IS NULL ORDER BY grp, id`).all();
}

// Candidates grouped by transaction (stream candidates are their own group)
export function groups(db) {
  const out = new Map();
  for (const a of untriaged(db)) {
    if (!out.has(a.grp)) out.set(a.grp, { group: a.grp, transaction_id: a.transaction_id, candidates: [] });
    out.get(a.grp).candidates.push({ alert_id: a.id, kind: a.kind, key: a.key, payload: JSON.parse(a.payload_json) });
  }
  return [...out.values()];
}

// Stamp every untriaged candidate in the group (a transaction_id, a group id, or any one candidate's key). With repair (a
// person, never an agent) and nothing left untriaged in the group, the ones with this verdict get the new reason instead.
export function setVerdict(db, group, verdict, confidence, reason, repair = false) {
  if (!['promote', 'suppress'].includes(verdict) || !['high', 'low'].includes(confidence)) throw new Error('verdict must be promote|suppress and confidence high|low');
  const rows = `tier='anomaly' AND ${ALERT_GROUP} IN (?, (SELECT ${ALERT_GROUP} FROM alerts WHERE key=?))`;
  const why = clipReason(reason);
  if (repair && !db.prepare(`SELECT 1 FROM alerts WHERE ${rows} AND verdict IS NULL`).get(group, group)) {
    return Number(db.prepare(`UPDATE alerts SET reason=? WHERE ${rows} AND verdict=?`).run(why, group, group, verdict).changes);
  }
  return Number(db.prepare(`UPDATE alerts SET verdict=?, confidence=?, reason=? WHERE ${rows} AND verdict IS NULL`).run(verdict, confidence, why, group, group).changes);
}

// Count a failed attempt for every group the judge was shown and left untriaged; give up loudly on the third. Runs in
// its own transaction, as Finnamon's caller wraps it.
export function bumpAttempts(db, lastError, groupsSeen) {
  return tx(db, () => {
    const bump = db.prepare(`UPDATE alerts SET triage_attempts = triage_attempts + 1 WHERE tier='anomaly' AND verdict IS NULL AND ${ALERT_GROUP}=?`);
    for (const gid of groupsSeen) bump.run(gid);
    const exhausted = db.prepare(`SELECT DISTINCT ${ALERT_GROUP} AS g FROM alerts WHERE tier='anomaly' AND verdict IS NULL AND triage_attempts >= ?`).all(MAX_ATTEMPTS).map(r => r.g);
    const give = db.prepare(`UPDATE alerts SET verdict='suppress', confidence='low', reason='triage_unavailable' WHERE tier='anomaly' AND verdict IS NULL AND ${ALERT_GROUP}=?`);
    for (const gid of exhausted) give.run(gid);
    if (exhausted.length) {
      const asOf = nowLocal();
      db.prepare("INSERT OR IGNORE INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','triage_error',?,?,?)")
        .run(`health:triage:${asOf.slice(0, 10)}`, JSON.stringify({ groups_given_up: exhausted.length, last_error: lastError ?? null, as_of: asOf }), asOf);
    }
    return exhausted.length;
  });
}

export function suppressed(db, sinceDays = 30) {
  return db.prepare("SELECT id, kind, created_at, reason, payload_json FROM alerts WHERE tier='anomaly' AND verdict='suppress' "
    + "AND created_at >= datetime('now','localtime', ?) ORDER BY id DESC").all(`-${sinceDays} days`);
}
