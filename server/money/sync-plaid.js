// Plaid → the money store (docs/designs/money-v2.md, "Port map": Plaid sync loop). A port of Finnamon's
// finnamon/sync.py (v0.58.0.0), the SQL copied character for character.
//
//     syncItem(db, itemId, opts)    one Item: accounts + balances, /transactions/sync pages, holdings
//     syncAll(db, opts)             every Plaid Item; never throws for one Item's Plaid error
//
// Page loop (the part that must be right):
//
//     cursor_at_start = items.cursor
//     loop:
//       page = /transactions/sync(cursor)
//       BEGIN
//         apply added / modified / removed
//         items.cursor = page.next_cursor
//         first_synced_at = now  (only if unset and this page had rows)
//       COMMIT
//       if not page.has_more: break
//     on TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION: restart from cursor_at_start (upserts converge)
//     on ITEM_LOGIN_REQUIRED / other Plaid error: items.status = code, last_error = message; stop
//     on an outage (TRANSIENT_CODES / TYPES, HTTP 5xx): status stays good, last_error = "code: message" until a page applies
//     at most MAX_RESTARTS mutation restarts per run; then log and keep what was applied (next run resumes)
//
// A fresh Item can answer an empty page with no cursor for a few seconds; that is "not ready" and retried a handful of
// times, exactly like PRODUCT_NOT_READY.
//
// What differs from sync.py, and why:
// - No /transactions/recurring/get (sync.py's sync_recurring): Plaid's Recurring Transactions add-on is a paid product
//   the household chose not to buy. recurring.js works the streams out from the stored transactions instead, after
//   every count (timer.js), for every bank.
// - The Plaid calls are async (fetch), so these functions are; each page still applies in one synchronous transaction.
// - opts carries what Python reads from modules: plaid (a createPlaid client), configDir (for the tokens), now, sleep,
//   and steps (sync_accounts and the rest, replaceable the way Finnamon's tests monkeypatch them).
// - syncAll takes stop(): checked between Items, so the count timer can stop for a Finnamon import (an addition).
// - Python's sqlite3.IntegrityError is a node:sqlite error with a constraint code (DB_ERROR); its OperationalError
//   (busy, locked and the rest) is any other node:sqlite error, re-thrown so the whole run retries.
import { tx, nowLocal } from './store.js';
import * as secrets from './secrets.js';
import { syncHoldings } from './networth.js';
import { resolveRecovered } from './detect.js';
import { PlaidError } from './plaid.js';
import { pyDumps } from './pyjson.js';

export const MAX_RESTARTS = 3; // TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION restarts per run
export const TRANSIENT_CODES = new Set(['NETWORK_ERROR', 'INTERNAL_SERVER_ERROR', 'PLANNED_MAINTENANCE', 'INSTITUTION_DOWN', 'INSTITUTION_NOT_RESPONDING', 'PRODUCT_NOT_READY']);
export const FIRST_PULL_NOT_READY_RETRIES = 40; // 730 days at a big bank can take a couple of minutes; only the first pull (no cursor) waits this long
export const TRANSIENT_TYPES = new Set(['RATE_LIMIT_EXCEEDED', 'API_ERROR']); // Plaid puts rate limits in error_type
export const NOT_READY_SLEEP_S = 3;
export const CONSENT_WARN_DAYS = 7;
// The codes a refused /transactions/recurring/get once left as an Item's status (before the call was dropped): free usage
// spent, or the product not on the Item. A bank still showing one is set back to good once it syncs.
export const RECURRING_OFF_CODES = new Set(['CREDITS_EXHAUSTED', 'PRODUCTS_NOT_SUPPORTED', 'PRODUCT_NOT_ENABLED', 'INVALID_PRODUCT']);
// An outage: not the Item's fault. CREDITS_EXHAUSTED comes as a RATE_LIMIT_EXCEEDED but waiting won't fix it.
const isTransient = e => e.code !== 'CREDITS_EXHAUSTED'
  && (TRANSIENT_CODES.has(e.code) || TRANSIENT_TYPES.has(e.type) || String(e.code).startsWith('HTTP_5'));

const realSleep = s => new Promise(r => setTimeout(r, s * 1000));
const isSqlite = e => e?.code === 'ERR_SQLITE_ERROR';
const isConstraint = e => isSqlite(e) && ((e.errcode ?? 0) & 0xff) === 19; // SQLITE_CONSTRAINT: Python's IntegrityError

// Python's t["key"]: a missing key throws (KeyError), so a malformed page rolls back whole
class KeyError extends Error { constructor(k) { super(`'${k}'`); this.name = 'KeyError'; } }
function need(o, k) {
  if (o === null || typeof o !== 'object' || !Object.hasOwn(o, k)) throw new KeyError(k);
  return o[k];
}
const get = (o, k) => (o && typeof o === 'object' && o[k] !== undefined ? o[k] : null);
// Python's float(v): a number or a numeric string; anything else throws
function pyFloat(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  throw new TypeError(`float() argument must be a string or a real number, not '${v === null ? 'NoneType' : typeof v}'`);
}
const or = (v, d) => (v ? v : d); // Python's `x or {}`

function txnRow(t) {
  const pfc = or(get(t, 'personal_finance_category'), {}), loc = or(get(t, 'location'), {});
  return [
    need(t, 'transaction_id'), need(t, 'account_id'), need(t, 'date'), get(t, 'datetime'), pyFloat(need(t, 'amount')),
    get(t, 'name'), get(t, 'merchant_name'), get(t, 'merchant_entity_id'),
    get(pfc, 'primary'), get(pfc, 'detailed'), get(pfc, 'confidence_level'),
    get(t, 'pending') ? 1 : 0, get(t, 'pending_transaction_id'),
    get(loc, 'city'), get(loc, 'region'), pyDumps(t),
  ];
}

export const UPSERT_TXN = `
INSERT INTO transactions (transaction_id, account_id, date, datetime, amount, name, merchant_name,
  merchant_entity_id, pfc_primary, pfc_detailed, pfc_confidence, pending, pending_transaction_id,
  location_city, location_region, raw_json)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(transaction_id) DO UPDATE SET
  account_id=excluded.account_id, date=excluded.date, datetime=excluded.datetime, amount=excluded.amount,
  name=excluded.name, merchant_name=excluded.merchant_name, merchant_entity_id=excluded.merchant_entity_id,
  pfc_primary=excluded.pfc_primary, pfc_detailed=excluded.pfc_detailed, pfc_confidence=excluded.pfc_confidence,
  pending=excluded.pending, pending_transaction_id=excluded.pending_transaction_id,
  location_city=excluded.location_city, location_region=excluded.location_region, raw_json=excluded.raw_json
`;

export const UPSERT_ACCOUNT = (
  'INSERT INTO accounts (account_id, item_id, name, official_name, type, subtype, mask, persistent_account_id, owner, source_type, source_subtype) '
  + 'VALUES (?,?,?,?,?,?,?,?,?,?5,?6) ON CONFLICT(account_id) DO UPDATE SET name=excluded.name, official_name=excluded.official_name, '
  + 'source_type=excluded.type, source_subtype=excluded.subtype, mask=excluded.mask, persistent_account_id=excluded.persistent_account_id, '
  // the household's type (`finnamon account type`) outlives every sync; Plaid's lands in source_* for --clear
  + 'type=CASE WHEN accounts.type_override IS NULL THEN excluded.type ELSE accounts.type END, '
  + 'subtype=CASE WHEN accounts.type_override IS NULL THEN excluded.subtype ELSE accounts.subtype END'
);

const accountRow = (a, itemId, owner) => [need(a, 'account_id'), itemId, get(a, 'name'), get(a, 'official_name'), get(a, 'type'), get(a, 'subtype'),
  get(a, 'mask'), get(a, 'persistent_account_id'), owner];
const ownerOf = (db, itemId) => {
  const r = db.prepare('SELECT owner FROM items WHERE item_id=?').get(itemId);
  if (!r) throw new TypeError('\'NoneType\' object is not subscriptable'); // fetchone()[0] on a missing row
  return r.owner;
};

// Apply one /transactions/sync page and its cursor in a single transaction. Returns rows touched.
export function applyPage(db, itemId, page, now) {
  const added = page.added ?? [], modified = page.modified ?? [], removed = page.removed ?? [];
  return tx(db, () => {
    if (page.accounts?.length) { // a page can name an account /accounts/get hadn't shown yet
      const owner = ownerOf(db, itemId);
      const up = db.prepare(UPSERT_ACCOUNT);
      for (const a of page.accounts) up.run(...accountRow(a, itemId, owner));
    }
    const del = db.prepare('DELETE FROM transactions WHERE transaction_id=?');
    const carry = db.prepare('UPDATE OR IGNORE tx_category_override SET transaction_id=? WHERE transaction_id=?');
    const upsert = db.prepare(UPSERT_TXN);
    for (const t of [...added, ...modified]) {
      // A posted transaction that names its pending twin replaces it, keeping a one-time category edit made on the pending one.
      if (get(t, 'pending_transaction_id')) {
        del.run(t.pending_transaction_id);
        carry.run(need(t, 'transaction_id'), t.pending_transaction_id); // an edit on the posted one wins
      }
      upsert.run(...txnRow(t));
    }
    for (const r of removed) del.run(need(r, 'transaction_id'));
    db.prepare("UPDATE items SET cursor=?, last_synced_at=?, status='good', last_error=NULL WHERE item_id=?")
      .run(page.next_cursor ?? null, now, itemId);
    if (added.length || modified.length) {
      db.prepare('UPDATE items SET first_synced_at=COALESCE(first_synced_at, ?) WHERE item_id=?').run(now, itemId);
    }
    return added.length + modified.length + removed.length;
  });
}

export async function syncAccounts(db, itemId, token, now, { plaid }) {
  const resp = await plaid.accounts_get(token);
  const owner = ownerOf(db, itemId);
  tx(db, () => {
    const up = db.prepare(UPSERT_ACCOUNT);
    const bal = db.prepare('INSERT OR REPLACE INTO balances (account_id, as_of, current, available) VALUES (?,?,?,?)');
    for (const a of need(resp, 'accounts')) {
      up.run(...accountRow(a, itemId, owner));
      const b = or(get(a, 'balances'), {});
      bal.run(a.account_id, now, get(b, 'current'), get(b, 'available'));
    }
    warnConsent(db, itemId, get(or(get(resp, 'item'), {}), 'consent_expiration_time'), now);
  });
  return resp.accounts;
}

// Python's datetime.fromisoformat (after Z → +00:00) for the forms Plaid sends: ms since the epoch, a naive time read
// as UTC (as _warn_consent then does), or null for None or garbage
function isoMs(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d)(?::?(\d\d)(?::?(\d\d)(?:[.,](\d{1,6}))?)?)?)?(Z|[+-]\d\d(?::?\d\d)?)?$/.exec(String(s ?? ''));
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', se = '0', frac = '0', tz] = m;
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se, Math.floor(+`0.${frac}` * 1000));
  const back = new Date(ms);
  if (back.getUTCMonth() !== +mo - 1 || back.getUTCDate() !== +d || +h > 23 || +mi > 59 || +se > 59) return null; // not a real date
  if (!tz || tz === 'Z') return ms;
  const sign = tz[0] === '-' ? -1 : 1, hh = +tz.slice(1, 3), mm = +(tz.slice(-2) === tz.slice(1, 3) && tz.length === 3 ? 0 : tz.slice(-2));
  return ms - sign * (hh * 60 + mm) * 60_000;
}
const localMs = now => { // datetime.strptime(now, '%Y-%m-%d %H:%M:%S').astimezone(): the run's clock, local time
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(now);
  if (!m) throw new Error(`time data '${now}' does not match format '%Y-%m-%d %H:%M:%S'`);
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
};
const localDay = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Some institutions' consent lapses on a date (/accounts/get's item.consent_expiration_time); without webhooks this is
// the only PENDING_EXPIRATION signal. One alert per expiry date: the key carries it, so a renewed consent warns again.
// Keyed health:<item_id>:... so removing the bank retires an unsent one.
export function warnConsent(db, itemId, expires, now) {
  const when = isoMs(expires);
  if (when === null) return; // None or garbage: nothing to warn about, and never a reason to roll back the account sync
  const left = when - localMs(now);
  if (!(left > 0 && left <= CONSENT_WARN_DAYS * 864e5)) return;
  const day = localDay(when); // the household's date; also the key, so a reformatted timestamp is not a new alert
  const inst = db.prepare("SELECT institution, owner, EXISTS (SELECT 1 FROM items j WHERE j.institution = i.institution AND j.item_id <> i.item_id AND j.source = 'plaid') AS dup "
    + 'FROM items i WHERE item_id=?').get(itemId);
  db.prepare("INSERT OR IGNORE INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','consent_expiring',?,?,?)")
    .run(`health:${itemId}:consent:${day}`, pyDumps({ item_id: itemId, institution: inst ? inst.institution : null,
      owner: inst ? inst.owner : null, duplicate: !!(inst && inst.dup), expires: day, consent_expiration_time: expires, as_of: now }), now);
}

export async function syncTransactions(db, itemId, token, now, { plaid, notReadyRetries = 10, sleep = realSleep } = {}) {
  const row = db.prepare('SELECT cursor FROM items WHERE item_id=?').get(itemId);
  if (!row) throw new TypeError('\'NoneType\' object is not subscriptable');
  const cursorAtStart = row.cursor;
  let cursor = cursorAtStart;
  if (!cursor) notReadyRetries = Math.max(notReadyRetries, FIRST_PULL_NOT_READY_RETRIES);
  let total = 0;
  let restarts = 0;
  while (restarts < MAX_RESTARTS) {
    try {
      for (;;) {
        const page = await plaid.transactions_sync(token, cursor);
        const freshEmpty = !cursor && Array.isArray(page.added) && page.added.length === 0 && !page.has_more && !page.next_cursor;
        if (freshEmpty && notReadyRetries > 0) {
          notReadyRetries -= 1;
          await sleep(NOT_READY_SLEEP_S);
          continue;
        }
        total += applyPage(db, itemId, page, now);
        cursor = page.next_cursor ?? null;
        if (!page.has_more) return total;
      }
    } catch (e) {
      if (!(e instanceof PlaidError)) throw e;
      if (e.code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') {
        cursor = cursorAtStart;
        restarts += 1;
        continue;
      }
      if (e.code === 'PRODUCT_NOT_READY' && notReadyRetries > 0) {
        notReadyRetries -= 1;
        await sleep(NOT_READY_SLEEP_S);
        continue; // a not-ready wait has its own budget; it does not use up a mutation restart
      }
      throw e;
    }
  }
  console.warn(`Money sync ${itemId}: gave up after ${MAX_RESTARTS} MUTATION_DURING_PAGINATION restarts; partial page set applied, will resume next run`);
  return total;
}

const STEPS = { syncAccounts, syncTransactions, syncHoldings, resolveRecovered };

// One Item. opts: { plaid, configDir, token, now, sleep, steps }. Never throws for a Plaid error or a bad page: the
// result says what happened ({ item_id, accounts, transactions, holdings, error, transient?, applied? }).
export async function syncItem(db, itemId, opts = {}) {
  const { plaid, configDir } = opts;
  const steps = { ...STEPS, ...opts.steps };
  const token = opts.token || (configDir ? secrets.itemToken(configDir, itemId) : null);
  const now = opts.now ?? nowLocal();
  const result = { item_id: itemId, accounts: 0, transactions: 0, holdings: 0, error: null };
  const row = db.prepare('SELECT source FROM items WHERE item_id=?').get(itemId);
  if (!row) {
    result.error = 'REMOVED'; // unlinked while this run was in progress
    return result;
  }
  if (row.source !== 'plaid') {
    db.prepare("UPDATE items SET status='good', last_error=NULL WHERE item_id=? AND status<>'good'").run(itemId);
    result.error = 'MANUAL'; // fed by an import, nothing to pull
    return result;
  }
  const ctx = { plaid, sleep: opts.sleep ?? realSleep, configDir };
  try {
    if (!token) throw new PlaidError({ error_code: 'NO_TOKEN', error_message: `no access token for ${itemId} in secrets.toml` });
    result.accounts = (await steps.syncAccounts(db, itemId, token, now, ctx)).length;
    result.transactions = await steps.syncTransactions(db, itemId, token, now, ctx);
    // a bank an earlier run marked failing only because recurring was refused: its accounts and transactions just synced
    db.prepare(`UPDATE items SET status='good', last_error=NULL WHERE item_id=? AND status IN (${[...RECURRING_OFF_CODES].map(() => '?').join(',')})`)
      .run(itemId, ...RECURRING_OFF_CODES);
    try {
      result.holdings = await steps.syncHoldings(db, itemId, token, ctx);
    } catch (e) { // an investments-only failure is not the Item's health; balances still cover the accounts
      if (!(e instanceof PlaidError)) throw e;
      console.warn(`Money holdings ${itemId}: ${e}`);
    }
  } catch (e) {
    if (e instanceof PlaidError) {
      result.transient = isTransient(e);
      if (!result.transient) { // an outage is not the Item's fault; sync_health's staleness clause covers a long one
        db.prepare('UPDATE items SET status=?, last_error=? WHERE item_id=?').run(e.code, String(e.message).slice(0, 500), itemId);
      } else { // status stays good, but the reason stays too, until a page applies (apply_page clears it)
        result.applied = !!db.prepare('SELECT last_synced_at IS ? AS a FROM items WHERE item_id=?').get(now, itemId)?.a; // pages landed before the outage
        db.prepare("UPDATE items SET last_error=? WHERE item_id=? AND status='good' AND last_synced_at IS NOT ?") // a page this run: it synced
          .run(`${e.code}: ${e.message}`.slice(0, 500), itemId, now);
      }
      result.error = e.code;
      console.warn(`Money sync ${itemId} failed: ${e}`);
    } else if (isConstraint(e)) { // one Item's bad page must not stop the others
      db.prepare("UPDATE items SET status='DB_ERROR', last_error=? WHERE item_id=?").run(String(e.message).slice(0, 500), itemId);
      result.error = 'DB_ERROR';
      console.error(`Money sync ${itemId} hit a constraint:`, e.message);
    } else if (isSqlite(e)) {
      throw e; // busy/locked: the whole run retries
    } else { // a malformed page (Plaid contract violation) must not wedge every other Item forever
      db.prepare("UPDATE items SET status='SYNC_ERROR', last_error=? WHERE item_id=?").run(`${e?.name ?? 'Error'}: ${e?.message ?? e}`.slice(0, 500), itemId);
      result.error = 'SYNC_ERROR';
      console.error(`Money sync ${itemId} failed unexpectedly:`, e?.message ?? e);
    }
  }
  try { // a bank that synced good again closes its health alert now, not at the next cycle's detect
    steps.resolveRecovered(db);
  } catch (e) { // never what this sync is judged by: the next cycle's detect tries again
    if (!isSqlite(e)) throw e;
    console.error('Money: resolving recovered sync_health alerts failed:', e.message);
  }
  return result;
}

// Every Plaid Item, oldest first. opts as syncItem's, plus stop(): checked before each Item (the timer pausing).
export async function syncAll(db, opts = {}) {
  const out = [];
  const tokens = opts.configDir ? secrets.itemTokens(opts.configDir) : {};
  for (const { item_id: itemId } of db.prepare("SELECT item_id FROM items WHERE source='plaid' ORDER BY created_at").all()) {
    if (opts.stop?.()) break;
    out.push(await syncItem(db, itemId, { ...opts, token: tokens[itemId] }));
  }
  return out;
}
