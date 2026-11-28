// Linking, renewing and removing Plaid banks (docs/designs/money-v2.md, "Port map": Linking a bank, renewing, removing;
// journey 2 and 11). A port of Finnamon's finnamon/link.py (v0.58.0.0), the SQL copied character for character.
//
// Plaid Hosted Link: create a session, hand the page its URL (Plaid's own page, in a new tab), poll /link/token/get for
// the public_token (available for 6h after completion, no redirect or webhook needed), exchange it, write the token to
// secrets.toml, register the Item, first sync. Two shapes, as Finnamon's:
//   - startPending records the session in state.pending_link and returns; checkPending (the plate's poll, or the count
//     timer's tick when the plate was closed) completes it. Each add has a session id (not a token: a random name the
//     plate keeps), and a completed one is remembered in state.finished_links, so the plate learns its own link's
//     outcome whoever completed it (finishedLink), and sees "counting" while another caller is completing it.
//   - A re-login (startUpdate, the Reconnect button) is remembered in state.update_sessions, and checkUpdates (the
//     plate's poll, or the timer's tick) syncs the bank as soon as Plaid says the login worked.
// remove undoes a link with the timer held: /item/remove, the Item's rows dropped (or kept: server/money/bank-rows.js), its token
// forgotten.
//
// Joint-account detection runs on every link: a new account that matches an existing one (persistent_account_id, or
// same institution + mask + subtype + ≥90% of the last 90 days' transactions identical) is marked as a mirror.
//
// What differs from link.py, and why:
// - Telegram is gone (the design drops send_url: the plate opens the URL). So start_update has only its page branch
//   (to_chat=False: no 15-minute budget, a double click reuses the open session), start_pending never sends, and
//   _linked/announce don't announce. _update_rate_limit and state.update_links stay unread and unwritten.
// - Finnamon's run.lock() is a file lock between its daemon and its CLI; here one server process owns the store. A
//   write that must not interleave with a count runs through opts.exclusive(fn): the server passes the count timer's
//   pauseFor (a running count stops between banks and is waited for), the timer's own tick passes nothing (it already
//   holds the timer). checkPending and checkUpdates are also one-at-a-time inside this module (a page poll and a tick
//   at once): the second one waits, or with opts.skipIfBusy (the tick) returns as Finnamon's Locked does.
// - checkPending polls Plaid before taking the lock, not under it, so a plate polling every few seconds never stops a
//   count. The exchange still runs under the lock, after re-reading the pending row.
// - opts carries what Python reads from modules: plaid (a createPlaid client), configDir (secrets.toml), now, and
//   sync (syncItem), registerItem and detectMirrors, each replaceable as Finnamon's tests monkeypatch them.
// - Every function returns names, ids, counts and states. No result ever carries a token, a key or Plaid's message.
import { randomBytes } from 'crypto';
import { filing, getState, JOINT, nowLocal, setState, tx } from './store.js';
import * as secrets from './secrets.js';
import { PlaidError } from './plaid.js';
import { syncItem } from './sync-plaid.js';
import { pyDumps } from './pyjson.js';
import { dropBank } from './bank-rows.js';
import * as recurring from './recurring.js';

export const LINK_WAIT_S = 4 * 3600; // Hosted Link sessions last ~4h; wait as long as the link is valid
export const CLOSED = 'closed'; // pollPublicToken: the person closed Link without adding a bank
export const PENDING_TTL_S = LINK_WAIT_S + 6 * 3600; // the session lives ~4h and its public_token another 6h after completion
export const UPDATE_LINK_VALID = '30 minutes'; // Plaid expires a link token for an existing Item (update mode) after 30 min, not 4h
export const UPDATE_SESSION_TTL_S = 3600; // how long the tick polls a re-login: the token lives 30 min, and a login begun at minute 29 may still finish
export const UPDATE_REUSE_S = 20 * 60; // Reconnect hands back a session this young (with 10 min left of its 30) rather than open another
const UPDATE_SESSION_KEYS = ['item_id', 'link_token', 'url', 'started_at', 'expires_at'];

const epoch = () => Date.now() / 1000;
const syncOf = opts => opts.sync ?? syncItem;
const syncOpts = opts => ({ plaid: opts.plaid, configDir: opts.configDir, ...(opts.syncOpts ?? {}) });
const direct = fn => fn();

// One at a time per store: a plate's poll and the timer's tick never exchange one token twice or sync one bank twice
const busy = new Map();
async function single(key, fn, skipIfBusy, skipped) {
  if (busy.has(key)) {
    if (skipIfBusy) return skipped;
    while (busy.has(key)) { try { await busy.get(key); } catch {} }
  }
  const p = (async () => fn())();
  busy.set(key, p);
  try { return await p; } finally { if (busy.get(key) === p) busy.delete(key); }
}

// The client_user_id Plaid sees: a fixed prefix and the household member, never anything secret
const userId = owner => `star-quest-${owner}`;

export async function start(owner, { plaid, configDir, updateItem = null, redirectUri = null, hosted = true } = {}) {
  const token = updateItem ? secrets.itemToken(configDir, updateItem) : null;
  if (updateItem && !token) throw new Error(`no token for item ${updateItem}`);
  const resp = await plaid.link_token_create(userId(owner), { accessToken: token, redirectUri, hosted });
  return { link_token: resp.link_token, url: resp.hosted_link_url ?? null, expiration: resp.expiration ?? null };
}

// The bank is linked either way: mark the mirrors that are no guess, report the rest
function linked(db, r) {
  r.state = 'linked';
  [r.marked_joint, r.mirror_candidates] = applyMirrors(db, r.mirror_candidates);
  return r;
}

// One /link/token/get: the public_token, CLOSED if every session ended without an Item, null if one is still open.
// A closed-then-reopened URL yields several sessions; a token in any of them wins.
export async function pollPublicToken(plaid, linkToken) {
  const sessions = (await plaid.link_token_get(linkToken)).link_sessions || [];
  for (const sess of sessions) {
    for (const r of (sess.results || {}).item_add_results || []) if (r.public_token) return r.public_token;
    if ((sess.on_success || {}).public_token) return sess.on_success.public_token; // the older field; an update-mode session may report only this
  }
  if (sessions.length && sessions.every(s => s.finished_at)) return CLOSED;
  return null;
}

// state.update_sessions: [{item_id, link_token, url, started_at, expires_at}, ...], epochs. Only we write it; a corrupt
// value reads as empty rather than wedging every re-login.
export function updateSessions(db) {
  try {
    const v = JSON.parse(getState(db, 'update_sessions') || '[]');
    if (!Array.isArray(v)) throw new TypeError('not a list');
    return v.filter(x => x && typeof x === 'object' && UPDATE_SESSION_KEYS.every(k => Object.hasOwn(x, k))
      && Number.isFinite(pyFloat(x.started_at) + pyFloat(x.expires_at)));
  } catch { return []; }
}
// Python's float(): a number, or a numeric string; anything else is NaN (float() raising)
function pyFloat(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() && !Number.isNaN(Number(v))) return Number(v);
  return NaN;
}

// Re-read, then filter, in one write transaction: a session the page opened meanwhile is never lost
function setUpdateSessions(db, keep) {
  tx(db, () => {
    const kept = updateSessions(db).filter(keep);
    setState(db, 'update_sessions', kept.length ? pyDumps(kept) : null);
  });
}

// Non-blocking re-login (Reconnect): an update-mode Hosted Link for an Item we already have, under the Item's own owner.
// A double click reuses the session still open rather than starting another. The session is remembered, and
// checkUpdates syncs the bank once the login is done.
export async function startUpdate(db, itemId, opts = {}) {
  const row = db.prepare("SELECT institution, owner FROM items WHERE item_id=? AND source='plaid'").get(String(itemId));
  if (!row) throw new LinkError(`no linked bank ${itemId}`, 'NO_SUCH_BANK');
  const now = opts.now ?? epoch();
  const inst = row.institution || itemId;
  const fresh = updateSessions(db).filter(x => x.item_id === itemId && now - pyFloat(x.started_at) >= 0 && now - pyFloat(x.started_at) < UPDATE_REUSE_S);
  try { // a session already over (closed, or done while the tick waited on the lock) is no page to hand back
    if (fresh.length && (await pollPublicToken(opts.plaid, fresh.at(-1).link_token)) === null) {
      return { item_id: itemId, institution: inst, owner: row.owner, url: fresh.at(-1).url, reused: true };
    }
  } catch (e) {
    if (!(e instanceof PlaidError)) throw e; // unknown: a new session is the safe answer
  }
  const s = await start(row.owner, { plaid: opts.plaid, configDir: opts.configDir, updateItem: itemId });
  tx(db, () => { // the tick's cleanup re-reads under the same lock: neither write drops the other's session
    setState(db, 'update_sessions', pyDumps([...updateSessions(db), { item_id: itemId, link_token: s.link_token, url: s.url, started_at: now, expires_at: now + UPDATE_SESSION_TTL_S }]));
  });
  return { item_id: itemId, institution: inst, owner: row.owner, url: s.url, reused: false };
}

// Each open re-login session, polled (outside the lock: most polls find nothing over). Once a session is over, that one
// bank syncs at once, under the lock. Success: Plaid's results carry a public token, or (update-mode results are thin)
// a bank in error syncs again. Then the Item is good and its health alerts are resolved. A session closed with no token
// on a bank that still syncs (its connection only expiring) proves nothing, so its consent alert stays open. Expired,
// forgotten, or still-refused sessions are dropped quietly: the next sync, or another Reconnect, covers it.
export function checkUpdates(db, opts = {}) {
  return single(`u:${opts.configDir}`, () => checkUpdatesNow(db, opts), opts.skipIfBusy, []);
}
async function checkUpdatesNow(db, opts) {
  const sessions = updateSessions(db);
  if (!sessions.length) return [];
  const now = opts.now ?? epoch();
  const gone = new Set(sessions.filter(x => now >= pyFloat(x.expires_at)).map(x => x.link_token));
  const ended = [];
  for (const x of sessions) {
    if (gone.has(x.link_token)) continue;
    let pt;
    try {
      pt = await pollPublicToken(opts.plaid, x.link_token);
    } catch (e) {
      if (!(e instanceof PlaidError)) throw e;
      if (e.code !== 'INVALID_LINK_TOKEN') {
        console.warn(`Money re-login ${x.item_id}: ${e.code}`);
        continue; // retried next poll
      }
      pt = CLOSED;
    }
    if (pt !== null) ended.push([x, pt !== CLOSED]);
  }
  const out = [];
  try {
    if (!ended.length) return out;
    await (opts.exclusive ?? direct)(async () => {
      ended.sort((a, b) => Number(!a[1]) - Number(!b[1])); // a session with proof first: it decides for its bank
      for (const [x, proof] of ended) {
        if (gone.has(x.link_token)) continue; // its bank was reconnected by an earlier session this poll
        const row = db.prepare('SELECT institution, status FROM items WHERE item_id=?').get(x.item_id);
        if (!row || (!proof && row.status === 'good' && !brokenAlert(db, x.item_id))) {
          gone.add(x.link_token); // unlinked meanwhile; or closed on a bank that syncs and has nothing open to clear
          continue;
        }
        const r = { item_id: x.item_id, institution: row.institution || x.item_id, sync: await reconnect(db, x.item_id, { ...opts, renewed: proof }) };
        out.push(r);
        if (!r.sync.synced && r.sync.transient && (proof || row.status !== 'good')) { // a closed session on a bank that only went quiet proves
          console.info(`Money re-login of ${x.item_id}: the sync hit ${r.sync.error}; retried next poll`);
          continue; // Plaid's outage, not the bank's answer: the session (and its proof) waits for the next poll
        }
        gone.add(x.link_token); // only now: a sync that raised (a locked database) is retried next poll too
        if (!r.sync.synced) {
          console.info(`Money re-login session for ${x.item_id} ended; the bank still says ${r.sync.error}`);
          continue;
        }
        for (const y of sessions) if (y.item_id === x.item_id) gone.add(y.link_token); // one sync per bank; a session opened since stays
      }
    });
  } finally {
    if (gone.size) setUpdateSessions(db, x => !gone.has(x.link_token));
  }
  return out;
}

// An open health alert other than the consent warning: a cycle's sync may have set the Item good before the poll saw
// its session end, and that alert still wants resolving.
function brokenAlert(db, itemId) {
  const prefix = `health:${itemId}:`, consent = `health:${itemId}:consent:`;
  return !!db.prepare('SELECT 1 FROM alerts WHERE resolved_at IS NULL AND substr(key, 1, ?) = ? AND substr(key, 1, ?) <> ?')
    .get(prefix.length, prefix, consent.length, consent);
}

// Sync one Item after a re-login; when that works, it is good again and its open health alerts are resolved, each keyed
// apart so it can be raised again: a bank that breaks again today alerts today, and a consent date the login did not
// actually move warns again on the next sync. Not renewed (no proof the login happened): the consent alert stays open,
// since a bank whose connection is only expiring syncs either way.
export async function reconnect(db, itemId, opts = {}) {
  const renewed = opts.renewed ?? true;
  const result = await syncOf(opts)(db, itemId, syncOpts(opts));
  // pages applied and only a later call hit an outage (a rate limit on holdings): the bank answered, so it is back
  result.synced = !result.error || !!(result.transient && result.applied);
  if (result.synced) {
    db.prepare("UPDATE items SET status='good', last_error=NULL WHERE item_id=?").run(itemId);
    const prefix = `health:${itemId}:`, consent = `health:${itemId}:consent:`; // not LIKE: an _ in the id would match another bank's
    db.prepare("UPDATE alerts SET resolved_at=?, resolution='reconnected', key=key || ':reconnected:' || id "
      + 'WHERE resolved_at IS NULL AND substr(key, 1, ?) = ? AND (? OR substr(key, 1, ?) <> ?)')
      .run(nowLocal(), prefix.length, prefix, renewed ? 1 : 0, consent.length, consent);
  }
  return result;
}

// state.finished_links: the newest few completed adds, [{session, item_id, institution, transactions, error,
// marked_joint, finished_at (epoch)}], kept for as long as a pending row may live. Names and counts only.
const FINISHED_KEEP = 5;
function finishedLinks(db, now = epoch()) {
  try {
    const v = JSON.parse(getState(db, 'finished_links') || '[]');
    return Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && typeof x.session === 'string' && (typeof x.item_id === 'string' || x.state === 'expired')
      && Number.isFinite(x.finished_at) && now - x.finished_at < PENDING_TTL_S) : [];
  } catch { return []; }
}
// What the plate's Done step names, from a link result: the bank, its first count, the accounts marked joint
export function linkSummary(r) {
  return { item_id: r.item_id, institution: r.institution ?? null, transactions: r.sync?.transactions ?? 0, error: r.sync?.error ?? null, marked_joint: (r.marked_joint ?? []).length };
}
function rememberFinished(db, session, r) {
  if (!session) return;
  tx(db, () => {
    const keep = finishedLinks(db).filter(x => x.session !== session).slice(-(FINISHED_KEEP - 1));
    const entry = r.state === 'expired' ? { session, state: 'expired' } : { session, state: 'linked', ...linkSummary(r) };
    setState(db, 'finished_links', pyDumps([...keep, { ...entry, finished_at: epoch() }]));
  });
}
// The add this session id named, once it is over (by any caller): linked, with its item still there, or { state:
// 'expired' }; else null
export function finishedLink(db, session) {
  if (typeof session !== 'string' || !session) return null;
  const x = finishedLinks(db).find(f => f.session === session);
  if (x?.state === 'expired') return x; // its page expired or its token was spent: the plate says start again
  return x && db.prepare('SELECT 1 FROM items WHERE item_id=?').get(x.item_id) ? x : null;
}
// True while a checkPending is running for this store (the plate's poll or the timer's tick): its caller is exchanging
// or counting, and a second caller would only wait behind it
export const checkingPending = configDir => busy.has(`p:${configDir}`);
// Where a pending add stands without asking Plaid: 'counting' once its token is exchanged (the pending row knows the
// item_id) or the row was just cleared by a caller still finishing; 'waiting' while Plaid's page is not done
export function pendingPhase(db) {
  const p = peekPending(db);
  if (p === undefined) return 'waiting'; // malformed: the caller on it drops it; nothing is counting
  return !p || p.item_id ? 'counting' : 'waiting';
}
// The pending add's session id, read without side effects: null when none is pending or the row has no session
export function pendingSession(db) {
  const p = peekPending(db);
  return typeof p?.session === 'string' ? p.session : null;
}
// The pending row as stored, never dropped here (readPending drops a malformed one): null, the row, or undefined if malformed
function peekPending(db) {
  const raw = getState(db, 'pending_link');
  if (!raw) return null;
  try { const p = JSON.parse(raw); return p && typeof p === 'object' ? p : undefined; } catch { return undefined; }
}
const newSession = () => randomBytes(9).toString('base64url');

const olderThan = (db, t, s) => !!db.prepare("SELECT ? < datetime('now','localtime', ?) AS r").get(t, `-${s} seconds`).r;

// Non-blocking add: open a Hosted Link session, remember it in state, return the URL. A session still open from an
// earlier start is reused, never orphaned: a person may be half-way through it, and an Item created in a forgotten
// session is billed with no local token to remove it by.
export async function startPending(db, owner, opts = {}) {
  const r = await checkPending(db, opts);
  if (r && r.state === 'linked') return r; // the person finished between two requests; say so rather than hand out a new link
  let s;
  if (r && (r.state === 'waiting' || r.state === 'closed') && !olderThan(db, r.pending.started_at ?? null, LINK_WAIT_S)) {
    s = { ...r.pending, reused: true }; // the URL is still valid: same session, never a second one
    if (!s.session) { // a row from before session ids: name it now, so this plate can learn its outcome too
      s.session = newSession();
      tx(db, () => {
        const p = readPending(db);
        if (!p || p.malformed || p.link_token !== s.link_token) return;
        if (p.session) s.session = p.session; // another start named it meanwhile: share that name, never overwrite it
        else setState(db, 'pending_link', pyDumps({ ...p, session: s.session }));
      });
    }
  } else {
    s = await start(owner, { plaid: opts.plaid, configDir: opts.configDir });
    s.session = newSession();
    setState(db, 'pending_link', pyDumps({ owner, link_token: s.link_token, url: s.url, started_at: nowLocal(), session: s.session }));
  }
  return { url: s.url, session: s.session, reused: !!s.reused, link_token: s.link_token };
}

// Finish a pending add if the person is done. null when nothing is pending; otherwise { state }: waiting | closed |
// expired | linked (with the link result). The state row is cleared only once the exchange succeeded: a failed exchange
// is retried, not forgotten. Mirror candidates are reported, not applied: merging is a person's call.
export function checkPending(db, opts = {}) {
  return single(`p:${opts.configDir}`, () => checkPendingNow(db, opts), opts.skipIfBusy, null);
}
function readPending(db) {
  const raw = getState(db, 'pending_link');
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || !('link_token' in p) || !('owner' in p)) throw new TypeError('malformed');
    return p;
  } catch {
    console.warn('Money: pending_link row is malformed; dropping it');
    setState(db, 'pending_link', null);
    return { malformed: true };
  }
}
async function checkPendingNow(db, opts) {
  let p = readPending(db);
  if (!p) return null;
  if (p.malformed) return { state: 'expired' };
  const expired = () => { // the row goes, and the plate that started it learns why
    setState(db, 'pending_link', null);
    rememberFinished(db, p.session, { state: 'expired' });
    return { state: 'expired' };
  };
  if (p.started_at && olderThan(db, p.started_at, PENDING_TTL_S)) return expired();
  let pt = null;
  if (!(p.item_id && secrets.itemToken(opts.configDir, p.item_id))) {
    try {
      pt = await pollPublicToken(opts.plaid, p.link_token);
    } catch (e) {
      if (e instanceof PlaidError && e.code === 'INVALID_LINK_TOKEN') return expired(); // Plaid forgot the session; nothing to wait for, and retrying it is pointless
      throw e;
    }
    if (pt === null) return { state: 'waiting', pending: p };
    if (pt === CLOSED) {
      // closed for now; the same URL can be reopened until it expires, so keep polling. Say so once.
      if (p.closed_notified) return { state: 'waiting', pending: p };
      p.closed_notified = true;
      setState(db, 'pending_link', pyDumps(p));
      return { state: 'closed', pending: p };
    }
  }
  const r = await (opts.exclusive ?? direct)(async () => {
    const again = readPending(db); // a poll that finished meanwhile cleared it: nothing left to exchange
    if (!again || again.malformed || again.link_token !== p.link_token) return null;
    p = again;
    if (p.item_id && secrets.itemToken(opts.configDir, p.item_id)) {
      const out = await complete(db, p.owner, '', { ...opts, resume: [p.item_id, secrets.itemToken(opts.configDir, p.item_id)] });
      rememberFinished(db, p.session, { ...out, marked_joint: [] }); // before the row goes: the plate never loses its outcome
      setState(db, 'pending_link', null);
      return out;
    }
    const remember = itemId => { p.item_id = itemId; setState(db, 'pending_link', pyDumps(p)); };
    let out;
    try {
      out = await complete(db, p.owner, pt, { ...opts, onExchanged: remember });
    } catch (e) {
      if (e instanceof PlaidError && e.code === 'INVALID_PUBLIC_TOKEN') { // spent by an attempt that died before it could record the item_id
        console.warn(`Money: public token already spent; item ${p.item_id ?? '(unknown)'} may exist at Plaid with no local token (remove it in the Plaid dashboard)`);
        return expired();
      }
      throw e;
    }
    rememberFinished(db, p.session, { ...out, marked_joint: [] }); // before the row goes: the plate never loses its outcome
    setState(db, 'pending_link', null);
    return out;
  });
  if (!r) return null;
  if (r.state === 'expired') return r;
  const out = linked(db, r);
  out.session = p.session ?? null;
  rememberFinished(db, out.session, out); // again, with the accounts it marked joint
  return out;
}

export async function registerItem(db, owner, accessToken, itemId, opts = {}) {
  secrets.update(opts.configDir, { items: { [itemId]: accessToken } }); // secret first, before any further network call: an orphan token is harmless, an unrecorded Item is billed with no way to remove it
  let instId = null, instName = null;
  try {
    const item = (await opts.plaid.item_get(accessToken)).item;
    instId = item.institution_id ?? null;
    instName = item.institution_name ?? null;
    if (instId && !instName) instName = (await opts.plaid.institution_get(instId)).institution.name;
  } catch (e) {
    if (!(e instanceof PlaidError)) throw e;
    console.warn(`Money: item/get failed: ${e.code}`);
  }
  owner = filing(db, owner);
  db.prepare('INSERT OR IGNORE INTO owners (owner) VALUES (?)').run(owner);
  db.prepare('INSERT INTO items (item_id, institution_id, institution, owner) VALUES (?,?,?,?) '
    + 'ON CONFLICT(item_id) DO UPDATE SET institution_id=excluded.institution_id, institution=excluded.institution, owner=excluded.owner, status=\'good\', last_error=NULL')
    .run(itemId, instId, instName, owner);
  return instName || itemId;
}

export async function complete(db, owner, publicToken, opts = {}) {
  if (opts.updateItem) {
    // Update mode: same Item, same token; just clear the error and resync.
    db.prepare("UPDATE items SET status='good', last_error=NULL WHERE item_id=?").run(opts.updateItem);
    return { item_id: opts.updateItem, updated: true, sync: await reconnect(db, opts.updateItem, { ...opts, renewed: !!publicToken }) };
  }
  let itemId, accessToken;
  if (opts.resume) [itemId, accessToken] = opts.resume; // exchanged on an earlier attempt; a public_token is single-use
  else {
    const ex = await opts.plaid.public_token_exchange(publicToken);
    itemId = ex.item_id; accessToken = ex.access_token;
    opts.onExchanged?.(itemId); // the pending row learns the item_id, so a crash from here on is resumed without a second exchange
  }
  const joint = owner === JOINT;
  const name = await (opts.registerItem ?? registerItem)(db, owner, accessToken, itemId, opts);
  let result;
  try {
    result = await syncOf(opts)(db, itemId, { ...syncOpts(opts), token: accessToken });
  } catch (e) { // the Item is registered; the timer will sync it. Don't lose the mirror report and the summary.
    console.error(`Money: first sync of ${itemId} failed:`, e?.message ?? e);
    result = { item_id: itemId, accounts: 0, transactions: 0, holdings: 0, error: `${e?.name ?? 'Error'}: ${e?.message ?? e}`.slice(0, 200) };
  }
  if (joint) db.prepare("UPDATE accounts SET owner='joint' WHERE item_id=?").run(itemId); // both logins' copies of one account are the household's
  const mirrors = (opts.detectMirrors ?? detectMirrors)(db, itemId);
  recurring.refreshQuietly(db); // the new bank's bills and subscriptions now, not at the next count
  return { item_id: itemId, institution: name, sync: result, mirror_candidates: mirrors };
}

// Unlink: tell Plaid (stops billing), drop the Item's rows, forget its token. Alerts keep their payloads. Runs with the
// timer held (opts.exclusive), so a count can't interleave with the delete.
export function remove(db, itemId, opts = {}) {
  return (opts.exclusive ?? direct)(() => removeNow(db, itemId, opts));
}

async function removeNow(db, itemId, opts) {
  const token = secrets.itemToken(opts.configDir, itemId);
  const inst = db.prepare('SELECT institution FROM items WHERE item_id=?').get(itemId);
  if (!inst && !token) throw new LinkError(`unknown item ${itemId}`, 'NO_SUCH_BANK');
  if (token) {
    try {
      await opts.plaid.item_remove(token);
    } catch (e) {
      if (!(e instanceof PlaidError) || !GONE_AT_PLAID.includes(e.code)) throw e; // already gone on Plaid's side (a re-run after a crash, or revoked at the bank)
    }
  }
  const keep = opts.history === 'keep';
  const accts = dropBank(db, itemId, keep ? 'keep' : 'delete'); // server/money/bank-rows.js: the same for every kind of bank
  if (token) secrets.removeItem(opts.configDir, itemId);
  setUpdateSessions(db, x => x.item_id !== itemId); // a re-login still open for it has nothing left to renew
  return { removed: itemId, institution: inst ? inst.institution : null, accounts: accts.length, history: keep ? 'kept' : 'deleted' };
}
// Plaid's answers to /item/remove that mean the Item is already gone there: removing it again is done, not an error
export const GONE_AT_PLAID = ['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN'];

// Uninstall Finance with "also disconnect my banks at Plaid": /item/remove for every token in secrets.toml, before the
// money folder is deleted. The store isn't touched (it is about to go). Tokens are left in the file, so a failed run
// can be tried again: a second /item/remove of one already gone answers ITEM_NOT_FOUND, which counts as done.
// Returns { done, failed } as counts; never a token.
export async function disconnectAll(configDir, plaid) {
  let done = 0, failed = 0;
  for (const token of Object.values(secrets.itemTokens(configDir))) {
    try { await plaid.item_remove(token); done++; } catch (e) {
      if (e instanceof PlaidError && GONE_AT_PLAID.includes(e.code)) done++;
      else { failed++; console.error('Money: /item/remove at uninstall failed:', e?.code ?? e?.name); }
    }
  }
  return { done, failed };
}

// Accounts on the new Item that look like accounts we already have from another Item
export function detectMirrors(db, newItemId) {
  const out = [];
  const fresh = db.prepare('SELECT * FROM accounts WHERE item_id=? AND mirror_of IS NULL').all(newItemId);
  const inst = db.prepare('SELECT institution_id FROM items WHERE item_id=?').get(newItemId)?.institution_id ?? null;
  for (const a of fresh) {
    const cands = db.prepare(
      'SELECT acc.* FROM accounts acc JOIN items i ON i.item_id=acc.item_id WHERE acc.item_id<>? AND acc.mirror_of IS NULL '
      + 'AND ((acc.persistent_account_id IS NOT NULL AND acc.persistent_account_id=?) '
      + '  OR (i.institution_id=? AND acc.mask=? AND acc.subtype=?))').all(newItemId, a.persistent_account_id, inst, a.mask, a.subtype);
    for (const c of cands) {
      if (a.persistent_account_id && a.persistent_account_id === c.persistent_account_id) {
        out.push({ new: a.account_id, existing: c.account_id, name: a.name, mask: a.mask, match: 'persistent_account_id', score: 1.0 });
        continue;
      }
      const r = db.prepare(
        'SELECT count(*) AS total, sum(EXISTS(SELECT 1 FROM transactions e WHERE e.account_id=? AND e.date=n.date AND e.amount=n.amount AND e.name=n.name)) AS same '
        + "FROM transactions n WHERE n.account_id=? AND n.date >= date('now','-90 days') AND n.pending=0").get(c.account_id, a.account_id);
      const total = Number(r.total), same = Number(r.same ?? 0);
      const score = total ? same / total : 0;
      if (total >= 5 && score >= 0.9) {
        out.push({ new: a.account_id, existing: c.account_id, name: a.name, mask: a.mask, match: `${same} of ${total} transactions identical`, score });
      }
    }
  }
  return out;
}

export function markMirror(db, newAccountId, existingAccountId) {
  const keep = "owner_before_merge=CASE WHEN owner<>'joint' THEN owner ELSE owner_before_merge END, "; // a second copy of a joint account must not forget whose it was
  tx(db, () => {
    db.prepare(`UPDATE accounts SET ${keep}mirror_of=?, owner='joint' WHERE account_id=?`).run(existingAccountId, newAccountId);
    db.prepare(`UPDATE accounts SET ${keep}owner='joint' WHERE account_id=?`).run(existingAccountId);
  });
}

// Mark what detectMirrors found (a persistent id or 90% identical transactions is no guess): [marked, left]. One whose
// existing copy sits on a broken login is left: that is a re-link, and the person decides which copy goes.
export function applyMirrors(db, mirrors) {
  const marked = [], left = [];
  for (const m of mirrors) {
    const st = db.prepare('SELECT i.status FROM accounts a JOIN items i ON i.item_id=a.item_id WHERE a.account_id=?').get(m.existing);
    if (st && (st.status === null || st.status === 'good')) { markMirror(db, m.new, m.existing); marked.push(m); } else left.push(m);
  }
  return [marked, left];
}

export class LinkError extends Error {
  constructor(message, code) { super(message); this.name = 'LinkError'; this.code = code; }
}
