// asset_stale: the yearly "Update your values?" note (docs/designs/money-v2.md, journey 16). Star Quest's own detector,
// not one of Finnamon's: it lives here, not in detectors/, so finnamon-detectors.sha256 still pins only Finnamon's SQL,
// and Finnamon (which never selects this kind) is untouched by it.
//
// A thing you own or owe by hand (properties.js byHand: a property, cash at home, a loan someone holds) is due when its
// value is a year old. Everything due now or in the next 6 days goes in one alert, so one note covers a week. A thing is
// covered (not raised again) while a note in the last year named it at the value it still has: clearing the note without
// a new value means "ask me again next year". A new value closes an open note once every thing it named has one.
// The alert is a rule (tier 'rule') with no account, routed by alerts.js as a Bulletin note.
import { byHand } from './properties.js';
import { nowLocal } from './store.js';
import { pyDumps } from './pyjson.js';

export const KIND = 'asset_stale';
export const AHEAD_DAYS = 6;

const payloadOf = a => { try { return JSON.parse(a.payload_json) ?? {}; } catch { return {}; } };

// The things due as of asOf (local 'YYYY-MM-DD HH:MM:SS'), not covered by a note in the last year
export function due(db, asOf = nowLocal()) {
  const cut = db.prepare("SELECT datetime(?, '-1 year', ?) AS c, datetime(?, '-1 year') AS y").get(asOf, `+${AHEAD_DAYS} days`, asOf);
  const covered = new Set();
  for (const a of db.prepare('SELECT payload_json FROM alerts WHERE kind = ? AND as_of > ?').all(KIND, cut.y)) {
    for (const t of payloadOf(a).things ?? []) covered.add(`${t.id}\u0000${t.set_at}`);
  }
  const soon = byHand(db).things.filter(t => t.set_at && String(t.set_at) <= cut.c && !covered.has(`${t.id}\u0000${t.set_at}`));
  // Nothing goes out before an anniversary: the week ahead only joins a note that one due today starts
  if (!soon.some(t => String(t.set_at) <= cut.y)) return [];
  return soon.map(t => ({ id: t.id, name: t.name, kind: t.kind, value: t.value, set_at: t.set_at, owed: t.owed }));
}

// Raise today's alert if anything is due. Returns the new alert ids ([] or [id]).
export function run(db, asOf = nowLocal()) {
  const things = due(db, asOf);
  if (!things.length) return [];
  const r = db.prepare("INSERT OR IGNORE INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule', ?, ?, ?, ?)")
    .run(KIND, `${KIND}:${asOf.slice(0, 10)}`, pyDumps({ things, as_of: asOf }), asOf);
  return r.changes ? [Number(r.lastInsertRowid)] : [];
}

// Close every open note whose things all have a new value since (or are gone). Returns how many closed.
export function resolveUpdated(db) {
  const now = new Map(byHand(db).things.map(t => [t.id, t.set_at]));
  let n = 0;
  const close = db.prepare("UPDATE alerts SET resolved_at = datetime('now','localtime'), resolution = 'updated' WHERE id = ? AND resolved_at IS NULL");
  for (const a of db.prepare('SELECT id, payload_json FROM alerts WHERE kind = ? AND resolved_at IS NULL').all(KIND)) {
    const things = payloadOf(a).things ?? [];
    if (things.every(t => now.get(t.id) !== t.set_at)) n += Number(close.run(a.id).changes);
  }
  return n;
}
