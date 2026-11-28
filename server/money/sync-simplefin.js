// SimpleFIN Bridge → the money store (docs/designs/money-v2.md, M11). An additional adapter beside the Plaid sync
// (sync-plaid.js), writing into Finnamon's own tables and nothing else of Finnamon's:
//
//   a SimpleFIN connection (one bank login on the Bridge)  items row 'simplefin:<conn_id>', source='manual' (Finnamon's
//                                                          CHECK allows no third value), and an sq_items row 'simplefin'
//   an account                                              accounts 'simplefin:<account id>', a balances row per count
//   a transaction                                           transactions 'simplefin:<account id>:<id>', in Plaid's sign
//                                                          (positive = money out: SimpleFIN's positive is money in)
//
// Secrets (secrets.toml [simplefin], through secrets.js only): one entry per bank, "simplefin:<conn_id>" = access URL.
// One access URL usually covers several banks, so they share a value; that keeps Remove per bank (removeItem drops only
// its own line) and lets a new setup token re-point exactly the banks it covers. A claim whose account set has no bank
// yet keeps its URL under a placeholder key ('simplefin:~<hex>') until one shows up.
//
// Requests (the Bridge allows 24 a day per token, with a little leeway, and disables a token past it):
//   - every request, the claim included, is counted first in state.simplefin_requests (the times of the last 24 hours);
//     at DAILY_LIMIT nothing more is sent until the oldest falls out of the window. The limit is for all tokens together.
//   - a count asks for the recent window (from 5 days before the bank's last sync, at most 90 days, to tomorrow) with
//     pending transactions, then pages back in 90-day windows for the first fill (BACKFILL_PER_COUNT at most, never into
//     the last RESERVE requests of the day), until a window comes back empty or HISTORY_DAYS is reached.
//   - the count timer runs it twice a day (COUNT_TIMES, local), at most MAX_COUNTS_PER_DAY in any 24 hours
//     (state.simplefin_counts), never at the Plaid sync's interval.
//
// Status, as the Plaid sync records it, so M7's sync_health posts it:
//   403 on /accounts      every bank on that access URL: status SIMPLEFIN_REVOKED (the plate asks for a new setup token)
//   402                   SIMPLEFIN_PAYMENT_REQUIRED
//   errlist con.auth      that bank: SIMPLEFIN_LOGIN_REQUIRED (fixed on SimpleFIN Bridge's own site)
//   errlist con.*         SIMPLEFIN_CONNECTION_ERROR;  gen.auth: SIMPLEFIN_REVOKED;  other gen.*: SIMPLEFIN_ERROR
//   errlist act.*, v1 errors strings, an outage, our own quota: last_error only, status unchanged (Plaid's transient)
//   a bank with no error this time: status good, last_error cleared, last_synced_at now
import { createHash, randomBytes } from 'crypto';
import { fileUnder, getState, JOINT, nowLocal, setState, tx } from './store.js';
import * as secrets from './secrets.js';
import { UPSERT_ACCOUNT, UPSERT_TXN } from './sync-plaid.js';
import { resolveRecovered } from './detect.js';
import { SimpleFinError } from './simplefin.js';
import * as plaidLink from './plaid-link.js';
import { dropBank } from './bank-rows.js';
import * as recurring from './recurring.js';

export const WINDOW_DAYS = 90;          // the Bridge's longest start-date..end-date span
export const OVERLAP_DAYS = 5;          // the Bridge's advice: overlap windows by a few days
export const HISTORY_DAYS = 730;        // how far back the first fill pages (Plaid's HISTORY_DAYS)
export const DAILY_LIMIT = 24;          // requests in any 24 hours, every token together
export const RESERVE = 4;               // never spent on paging back: the two counts always have room
export const BACKFILL_PER_COUNT = 4;    // older windows per count (or per claim)
export const COUNT_TIMES = ['07:40', '13:00'];
export const MAX_COUNTS_PER_DAY = 2;
export const BRIDGE_URL = 'https://beta-bridge.simplefin.org/';
export const BANK_SEARCH_URL = 'https://beta-bridge.simplefin.org/search-institutions';

const DAY = 86400;
const PREFIX = 'simplefin:';
const PLACEHOLDER = `${PREFIX}~`;

// --- time ------------------------------------------------------------------------------------
const pad = n => String(n).padStart(2, '0');
export function epochOf(now) { // local 'YYYY-MM-DD HH:MM:SS' → Unix seconds
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(String(now));
  if (!m) throw new Error(`not a local time: ${now}`);
  return Math.floor(new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() / 1000);
}
const localAt = sec => nowLocal(new Date(sec * 1000));

// --- the request budget ------------------------------------------------------------------------
const readList = (db, key) => { try { const v = JSON.parse(getState(db, key) ?? '[]'); return Array.isArray(v) ? v.filter(Number.isFinite) : []; } catch { return []; } };
// Requests sent in the 24 hours to `now` (Unix seconds)
export function requestsToday(db, nowSec) { return readList(db, 'simplefin_requests').filter(t => t > nowSec - DAY).length; }
// Count one request before it is sent; QUOTA (and nothing sent) at the limit
export function spend(db, nowSec) {
  const recent = readList(db, 'simplefin_requests').filter(t => t > nowSec - DAY);
  if (recent.length >= DAILY_LIMIT) throw new SimpleFinError('QUOTA', `Star Quest has asked SimpleFIN Bridge ${DAILY_LIMIT} times in the last day, its limit. The next count waits.`);
  recent.push(nowSec);
  setState(db, 'simplefin_requests', JSON.stringify(recent));
  return recent.length;
}

// --- which banks, which secrets ------------------------------------------------------------------
const isSimplefinKey = k => String(k).startsWith(PREFIX);
// { url → [secret keys] } for every [simplefin] entry
function byUrl(configDir) {
  const out = new Map();
  for (const [k, v] of Object.entries(secrets.load(configDir).simplefin ?? {})) {
    if (!isSimplefinKey(k) || !v) continue;
    if (!out.has(v)) out.set(v, []);
    out.get(v).push(k);
  }
  return out;
}
export const hasSimplefin = configDir => { try { return byUrl(configDir).size > 0; } catch { return false; } };
export const simplefinItems = db => Number(db.prepare("SELECT count(*) AS n FROM sq_items s JOIN items i ON i.item_id = s.item_id WHERE s.provider='simplefin' AND i.source='manual'").get().n);

// A connection's item id: simplefin:<conn_id>, the id hashed when it holds anything but plain characters
export function itemIdOf(connId) {
  const c = String(connId ?? '');
  return `${PREFIX}${/^[A-Za-z0-9._-]{1,80}$/.test(c) ? c : `h${createHash('sha256').update(c).digest('hex').slice(0, 16)}`}`;
}
const accountIdOf = id => `${PREFIX}${String(id)}`;
const txnIdOf = (acct, id) => `${PREFIX}${String(acct)}:${String(id)}`;

// Banks you removed: an access URL another bank still uses would bring them back, so the sync skips them. A new setup
// token that covers one again (a deliberate re-add) clears it.
const removedSet = db => { try { return new Set(JSON.parse(getState(db, 'simplefin_removed') ?? '[]')); } catch { return new Set(); } };
const saveRemoved = (db, s) => setState(db, 'simplefin_removed', JSON.stringify([...s].sort()));

// --- reading an account set ------------------------------------------------------------------------
const clean = (s, n = 200) => String(s ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/https?:\/\/\S+/g, '[link]').trim().slice(0, n);
// The connection an account belongs to: v2's conn_id, else v1's org (id, domain or SimpleFIN URL)
function connKey(a) {
  if (a?.conn_id) return String(a.conn_id);
  const o = a?.org ?? {};
  return String(o.id ?? o.domain ?? o['sfin-url'] ?? o.name ?? 'bridge');
}
// conn_id → { name, org } from v2's connections, else from each v1 account's org
function connections(set) {
  const out = new Map();
  for (const c of Array.isArray(set.connections) ? set.connections : []) {
    if (c?.conn_id) out.set(String(c.conn_id), { name: clean(c.name || c.org_name || c.org_url || 'A bank', 120), org: clean(c.org_id ?? c.org_url ?? '', 120) || null });
  }
  for (const a of set.accounts ?? []) {
    const k = connKey(a);
    if (!out.has(k)) {
      const o = a?.org ?? {};
      out.set(k, { name: clean(o.name || o.domain || a?.conn_name || 'A bank', 120), org: clean(o.id ?? o.domain ?? '', 120) || null });
    }
  }
  return out;
}

// A kind from the account's name: SimpleFIN says nothing about type. The household can change it (type_override).
export function kindOf(name) {
  const n = String(name ?? '').toLowerCase();
  if (/credit|card|visa|mastercard|amex|discover/.test(n)) return ['credit', 'credit card'];
  if (/mortgage/.test(n)) return ['loan', 'mortgage'];
  if (/loan|heloc|line of credit/.test(n)) return ['loan', 'loan'];
  if (/\bira\b|roth|401|403b|brokerage|invest|hsa|529|retire/.test(n)) return ['investment', 'brokerage'];
  if (/saving|money market|\bcd\b|certificate/.test(n)) return ['depository', 'savings'];
  return ['depository', 'checking'];
}
const num = v => { const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(x) ? x : null; };
const cents = x => Math.round(x * 100) / 100;
const maskOf = name => /(?:x|\*|#|…|·|\.\.\.|-|\s)(\d{4})\)?\s*$/i.exec(String(name ?? ''))?.[1] ?? null;

// The bank-level status for one errlist entry, or null for a warning that leaves the status as it is
function statusFor(code) {
  const c = String(code ?? '');
  if (c === 'con.auth') return 'SIMPLEFIN_LOGIN_REQUIRED';
  if (c.startsWith('con.')) return 'SIMPLEFIN_CONNECTION_ERROR';
  if (c === 'gen.auth') return 'SIMPLEFIN_REVOKED';
  if (c.startsWith('gen.')) return 'SIMPLEFIN_ERROR';
  return null; // act.*: "try again later"
}

// Apply one account set. keys: the secret keys of the access URL it came from. Returns
// { items: Map(item_id → { accounts, transactions }), errors: Map(item_id → { status, msg }), seen: [item ids], txns }.
// balances: write today's balances (the recent window only); window: { startDate } for the pending sweep, or null.
export function applySet(db, set, { keys = [], now, balances = true, window = null, readd = false, statuses = true } = {}) {
  const conns = connections(set);
  const removed = removedSet(db);
  const result = { items: new Map(), errors: new Map(), seen: [], txns: 0, skipped: 0 };
  const ourItems = new Set(keys.filter(k => !k.startsWith(PLACEHOLDER)));
  return tx(db, () => {
    const owner = fileUnder(db, JOINT);
    if (readd) { for (const c of conns.keys()) removed.delete(itemIdOf(c)); saveRemoved(db, removed); }
    const upItem = db.prepare("INSERT INTO items (item_id, institution, owner, source) VALUES (?,?,?,'manual') "
      + 'ON CONFLICT(item_id) DO UPDATE SET institution=excluded.institution');
    const upSq = db.prepare("INSERT INTO sq_items (item_id, provider, simplefin_org) VALUES (?, 'simplefin', ?) "
      + 'ON CONFLICT(item_id) DO UPDATE SET simplefin_org=excluded.simplefin_org WHERE sq_items.provider=\'simplefin\'');
    const upAcct = db.prepare(UPSERT_ACCOUNT);
    const bal = db.prepare('INSERT OR REPLACE INTO balances (account_id, as_of, current, available) VALUES (?,?,?,?)');
    const upTxn = db.prepare(UPSERT_TXN);
    const acctItem = new Map(); // SimpleFIN account id → our item id
    for (const [c, info] of conns) {
      const itemId = itemIdOf(c);
      if (removed.has(itemId)) continue;
      const kind = db.prepare('SELECT s.provider, i.source FROM items i LEFT JOIN sq_items s ON s.item_id=i.item_id WHERE i.item_id=?').get(itemId);
      if (kind && (kind.source !== 'manual' || (kind.provider && kind.provider !== 'simplefin'))) continue; // never another kind of bank's row
      upItem.run(itemId, info.name, owner);
      upSq.run(itemId, info.org);
      result.seen.push(itemId);
      result.items.set(itemId, { accounts: 0, transactions: 0 });
    }
    for (const a of set.accounts ?? []) {
      if (!a || a.id == null) { result.skipped++; continue; }
      const itemId = itemIdOf(connKey(a));
      if (!result.items.has(itemId)) continue;
      acctItem.set(String(a.id), itemId);
      const accountId = accountIdOf(a.id);
      const other = db.prepare('SELECT item_id FROM accounts WHERE account_id=?').get(accountId);
      if (other && other.item_id !== itemId && !String(other.item_id).startsWith(PREFIX)) { result.skipped++; continue; }
      const name = clean(a.name || 'Account', 120);
      const [type, subtype] = kindOf(name);
      const itemOwner = db.prepare('SELECT owner FROM items WHERE item_id=?').get(itemId).owner;
      upAcct.run(accountId, itemId, name, null, type, subtype, maskOf(name), null, itemOwner);
      const stat = result.items.get(itemId);
      stat.accounts++;
      const debt = ['credit', 'loan'].includes(db.prepare('SELECT type FROM accounts WHERE account_id=?').get(accountId).type);
      if (balances) {
        const b = num(a.balance), av = num(a['available-balance']);
        // Plaid's sign for a debt: what is owed is positive (SimpleFIN shows it negative)
        bal.run(accountId, now, b === null ? null : cents(debt ? -b : b), av === null ? null : cents(debt ? Math.abs(av) : av));
      }
      const ids = new Set();
      for (const t of Array.isArray(a.transactions) ? a.transactions : []) {
        const amount = num(t?.amount);
        if (!t || t.id == null || amount === null) { result.skipped++; continue; }
        const pending = t.pending === true;
        const posted = num(t.posted) || 0, at = num(t.transacted_at) || 0;
        const when = posted > 0 ? posted : at > 0 ? at : epochOf(now); // a pending row may have posted 0
        const id = txnIdOf(a.id, t.id);
        ids.add(id);
        const desc = clean(t.description || t.payee || t.memo || '', 300) || null;
        upTxn.run(id, accountId, localAt(when).slice(0, 10), at > 0 ? localAt(at) : null, cents(-amount), desc, clean(t.payee ?? '', 120) || null, null,
          null, null, null, pending ? 1 : 0, null, null, null, JSON.stringify(t));
        stat.transactions++;
        result.txns++;
      }
      // A pending row this window no longer returns has posted (under its own id) or dropped: it goes, as Plaid's removed
      if (window) {
        const stale = db.prepare('SELECT transaction_id FROM transactions WHERE account_id=? AND pending=1 AND date>=?').all(accountId, window.startDate);
        const del = db.prepare('DELETE FROM transactions WHERE transaction_id=?');
        for (const r of stale) if (!ids.has(r.transaction_id)) del.run(r.transaction_id);
      }
    }
    // Errors: v2's errlist, by connection or account, else for every bank on this access URL. v1's strings (only when
    // there is no errlist) are warnings: last_error only.
    const everyone = [...new Set([...result.seen, ...ourItems])];
    const note = (itemId, status, msg) => {
      const cur = result.errors.get(itemId);
      if (!cur || (!cur.status && status)) result.errors.set(itemId, { status, msg });
    };
    if (Array.isArray(set.errlist)) {
      for (const e of set.errlist) {
        const status = statusFor(e?.code), msg = clean(e?.msg || e?.code || 'SimpleFIN Bridge reported a problem', 300);
        const targets = e?.conn_id != null ? [itemIdOf(e.conn_id)] : e?.account_id != null && acctItem.has(String(e.account_id)) ? [acctItem.get(String(e.account_id))] : everyone;
        for (const it of targets) note(it, status, msg);
      }
    } else if (Array.isArray(set.errors)) {
      for (const s of set.errors) for (const it of everyone) note(it, null, clean(s, 300));
    }
    const ok = db.prepare("UPDATE items SET status='good', last_error=?, last_synced_at=? WHERE item_id=?");
    const bad = db.prepare('UPDATE items SET status=?, last_error=? WHERE item_id=?');
    for (const itemId of everyone) {
      if (!result.items.has(itemId) && !result.errors.has(itemId)) continue; // not in this answer: left as it was
      const e = result.errors.get(itemId);
      if (!statuses) { /* paging back: the recent window already said how the bank is */ } else if (e?.status) bad.run(e.status, e.msg, itemId);
      else ok.run(e ? e.msg : null, now, itemId);
      if (result.items.get(itemId)?.transactions) db.prepare('UPDATE items SET first_synced_at=COALESCE(first_synced_at, ?) WHERE item_id=?').run(now, itemId);
    }
    return result;
  });
}

// A request that failed outright: a 403 or 402 marks every bank on the access URL; anything else is an outage
function markFailed(db, keys, e) {
  const status = e.code === 'REVOKED' ? 'SIMPLEFIN_REVOKED' : e.code === 'PAYMENT_REQUIRED' ? 'SIMPLEFIN_PAYMENT_REQUIRED' : e.code === 'BAD_RESPONSE' || e.code === 'BAD_ACCESS_URL' ? 'SIMPLEFIN_SYNC_ERROR' : null;
  const items = keys.filter(k => !k.startsWith(PLACEHOLDER));
  for (const it of items) {
    if (status) db.prepare('UPDATE items SET status=?, last_error=? WHERE item_id=?').run(status, e.message.slice(0, 500), it);
    else db.prepare('UPDATE items SET last_error=? WHERE item_id=?').run(`${e.code}: ${e.message}`.slice(0, 500), it);
  }
  return status;
}

// Where paging back has got to, per access URL (keyed by a short hash of it: never the URL)
const urlKey = url => createHash('sha256').update(url).digest('hex').slice(0, 16);
const readBackfill = db => { try { return JSON.parse(getState(db, 'simplefin_backfill') ?? '{}') || {}; } catch { return {}; } };

// One access URL: the recent window, then older ones for the first fill. Returns per-bank results in the Plaid sync's
// shape ({ item_id, accounts, transactions, error, transient, provider }). Never throws for the Bridge's answer.
export async function syncAccess(db, url, keys, { client, configDir, now = nowLocal(), backfill = BACKFILL_PER_COUNT, readd = false } = {}) {
  const nowSec = epochOf(now);
  const end = nowSec + DAY; // end-date is exclusive: tomorrow takes in all of today
  const mine = keys.filter(k => !k.startsWith(PLACEHOLDER));
  const last = mine.length ? db.prepare(`SELECT min(COALESCE(last_synced_at, '')) AS t FROM items WHERE item_id IN (${mine.map(() => '?').join(',')})`).get(...mine).t : '';
  const start = Math.max(end - WINDOW_DAYS * DAY, last ? epochOf(last) - OVERLAP_DAYS * DAY : 0);
  const fail = (e, status) => mine.map(it => ({ item_id: it, provider: 'simplefin', accounts: 0, transactions: 0, error: status ?? e.code, transient: e.transient }));
  let set;
  try {
    spend(db, nowSec);
    set = await client.accounts(url, { start, end, pending: true });
  } catch (e) {
    if (!(e instanceof SimpleFinError)) throw e;
    const status = markFailed(db, keys, e);
    console.warn(`Money SimpleFIN: ${e.code}`); // the code only: never the URL
    return fail(e, status);
  }
  const res = applySet(db, set, { keys, now, balances: true, window: { startDate: localAt(start).slice(0, 10) }, readd });
  // Each bank this access URL now covers gets its own line in [simplefin]; the placeholder goes once one does
  const have = secrets.load(configDir).simplefin ?? {};
  const add = {};
  for (const it of res.seen) if (have[it] !== url) add[it] = url;
  if (Object.keys(add).length) secrets.update(configDir, { simplefin: add });
  if (res.seen.length) for (const k of keys.filter(k => k.startsWith(PLACEHOLDER))) secrets.removeItem(configDir, k);

  // Paging back, while the day's budget leaves the counts their reserve
  const state = readBackfill(db), k = urlKey(url);
  const b = state[k] ?? { oldest: start, done: false };
  if (b.oldest > start) b.oldest = start;
  let pages = 0;
  while (!b.done && pages < backfill && res.seen.length) {
    if (b.oldest <= nowSec - HISTORY_DAYS * DAY || requestsToday(db, nowSec) >= DAILY_LIMIT - RESERVE) { b.done = b.oldest <= nowSec - HISTORY_DAYS * DAY; break; }
    const wEnd = b.oldest, wStart = Math.max(wEnd - WINDOW_DAYS * DAY, nowSec - HISTORY_DAYS * DAY);
    let older;
    try {
      spend(db, nowSec);
      older = await client.accounts(url, { start: wStart, end: wEnd });
    } catch (e) {
      if (!(e instanceof SimpleFinError)) throw e;
      if (!e.transient) markFailed(db, keys, e);
      console.warn(`Money SimpleFIN: paging back stopped: ${e.code}`);
      break;
    }
    pages++;
    const r = applySet(db, older, { keys: res.seen, now, balances: false, statuses: false });
    for (const [it, s] of r.items) { const t = res.items.get(it); if (t) t.transactions += s.transactions; }
    b.oldest = wStart;
    if (!r.txns) b.done = true; // an empty window: the bank's history ends here
  }
  state[k] = b;
  setState(db, 'simplefin_backfill', JSON.stringify(state));
  try { resolveRecovered(db); } catch (e) { console.error('Money: resolving recovered sync_health alerts failed:', e?.message ?? e); }
  return [...new Set([...res.seen, ...mine])].map(it => {
    const s = res.items.get(it), e = res.errors.get(it);
    return { item_id: it, provider: 'simplefin', accounts: s?.accounts ?? 0, transactions: s?.transactions ?? 0, error: e?.status ?? null, transient: false };
  });
}

// Every access URL in [simplefin], one request each (plus paging back). opts: { client, configDir, now, stop }
export async function syncSimplefin(db, opts = {}) {
  const out = [];
  for (const [url, keys] of byUrl(opts.configDir)) {
    if (opts.stop?.()) break;
    out.push(...await syncAccess(db, url, keys, opts));
  }
  return out;
}

// --- the schedule ------------------------------------------------------------------------------
// Counts done in the 24 hours to now
const countsToday = (db, nowSec) => readList(db, 'simplefin_counts').filter(t => t > nowSec - DAY);
// The latest COUNT_TIMES slot at or before now (Unix seconds); yesterday's last one before today's first
function lastSlot(nowSec) {
  const d = new Date(nowSec * 1000);
  const at = (day, hm) => { const [h, m] = hm.split(':').map(Number); return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, h, m, 0).getTime() / 1000); };
  const today = COUNT_TIMES.map(t => at(0, t)).filter(t => t <= nowSec);
  return today.length ? Math.max(...today) : at(-1, COUNT_TIMES.at(-1));
}
// A count is due when a slot has passed since the last count and fewer than MAX_COUNTS_PER_DAY ran in 24 hours
export function simplefinDue(db, configDir, now = nowLocal()) {
  if (!hasSimplefin(configDir)) return false;
  const nowSec = epochOf(now);
  const counts = countsToday(db, nowSec);
  if (counts.length >= MAX_COUNTS_PER_DAY) return false;
  const lastCount = Math.max(readList(db, 'simplefin_counts').at(-1) ?? 0, Number(getState(db, 'simplefin_claimed_at')) || 0);
  return lastCount < lastSlot(nowSec);
}
// The next slot after now, as local time (what the purse says)
export function nextSimplefin(db, now = nowLocal()) {
  const nowSec = epochOf(now), d = new Date(nowSec * 1000);
  for (let day = 0; day < 3; day++) {
    for (const hm of COUNT_TIMES) {
      const [h, m] = hm.split(':').map(Number);
      const t = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, h, m, 0).getTime() / 1000);
      if (t > nowSec && countsToday(db, t).length < MAX_COUNTS_PER_DAY) return localAt(t);
    }
  }
  return null;
}
// Record a scheduled count (before it runs: a failed count still uses its slot)
export function markCount(db, now = nowLocal()) {
  const nowSec = epochOf(now);
  setState(db, 'simplefin_counts', JSON.stringify([...countsToday(db, nowSec), nowSec]));
}

// --- claim and remove ----------------------------------------------------------------------------
// Claim a setup token: one POST, the access URL into [simplefin] at once (under a placeholder until its banks are
// known), then the first count. Returns { banks: [item ids], results }. The token and URL never leave this function.
export async function claim(db, setupToken, { client, configDir, now = nowLocal() } = {}) {
  spend(db, epochOf(now));
  const url = await client.claim(setupToken);
  const key = `${PLACEHOLDER}${randomBytes(6).toString('hex')}`;
  secrets.update(configDir, { simplefin: { [key]: url } }); // the secret first: a claimed token can't be claimed again
  const results = await syncAccess(db, url, [key], { client, configDir, now, readd: true });
  setState(db, 'simplefin_claimed_at', String(epochOf(now))); // the claim's count stands for the slot it fell in
  recurring.refreshQuietly(db, now); // the new banks' bills and subscriptions now, not at the next count
  return { banks: results.map(r => r.item_id), results };
}

// Remove one SimpleFIN bank (called by server/money/remove.js, M12's one Remove): its rows (or, keeping history, a
// hidden bank by file: server/money/bank-rows.js), its line in [simplefin], and a note so another bank's access URL
// doesn't bring it back. The Bridge has no revoke call: disconnecting there is the user's step, on SimpleFIN Bridge's
// own page, and the plate links to it.
export async function remove(db, itemId, { configDir, history = 'keep', exclusive = null } = {}) {
  const run = async () => {
    const row = db.prepare("SELECT i.institution FROM sq_items s JOIN items i ON i.item_id=s.item_id WHERE s.item_id=? AND s.provider='simplefin'").get(itemId);
    if (!row) throw new plaidLink.LinkError(`not a SimpleFIN bank: ${itemId}`, 'NO_SUCH_BANK');
    const keep = history === 'keep';
    const accts = dropBank(db, itemId, keep ? 'keep' : 'delete');
    const removed = removedSet(db);
    removed.add(itemId);
    saveRemoved(db, removed);
    secrets.removeItem(configDir, itemId);
    return { removed: itemId, institution: row.institution, accounts: accts.length, history: keep ? 'kept' : 'deleted' };
  };
  return exclusive ? exclusive(run) : run();
}
