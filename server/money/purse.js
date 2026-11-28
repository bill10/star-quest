// What the purse, the Financial accounts key, the accounts modal and an account's detail read (docs/designs/money-v2.md,
// "What the purse and the modals read (API)"), from Finnamon's own tables through the ported net worth (networth.js).
//
// Banks are grouped as Finnamon's Accounts window groups them (web/public/app.js renderBanks): one heading per
// institution, with a manual item (id 'manual:…') at the same bank a heading of its own. A mirror (accounts.mirror_of)
// is another account seen twice, so it is never listed. Bank and account counts are Finnamon's header counts: distinct
// institutions, and accounts that aren't mirrors (hidden ones included, with "(N hidden)" beside them).
// A bank "needs you" when its items.status isn't 'good', as Finnamon's health() reads it.
// Whose each account is: Finnamon's accounts.owner (an owners row, or 'joint'), named as Finnamon's dashboard names it
// (owners.display_name, else the key). Shown only when the household has more than one owner or an account that isn't
// the one owner's (a joint one), as Finnamon's Accounts window shows it only with two or more members.
// Everything here reads, except setHidden and setOwner. Responses carry names, numbers and states, never a path or a secret.
import { delta, LIABILITY_TYPES, netWorth, netWorthHistory, weekly } from './networth.js';
import { getState, holdsData, nowLocal, settingNum } from './store.js';
import { bankFiles } from './imports.js';
import * as repeats from './repeats.js';
import * as budgets from './budgets.js';
import * as taxonomy from './taxonomy.js';
import { BANK_SEARCH_URL, BRIDGE_URL } from './sync-simplefin.js';
import { byHand } from './properties.js';

const isManualItem = id => String(id ?? 'manual:').startsWith('manual:'); // Finnamon's isManual
const isDebt = type => LIABILITY_TYPES.includes(type);
const RELOGIN = ['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT']; // notify.RELOGIN: what an update-mode login fixes
const loginStatus = s => /LOGIN/.test(String(s || '')) || RELOGIN.includes(s); // cli.py's relogin test
const NO_RECONNECT = new Set(['NO_TOKEN', 'ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN', 'DB_ERROR', 'SYNC_ERROR']); // notify.NO_RECONNECT: no Item to update, or a fault a login can't fix

// Which kind of bank an item is: Plaid, or a manual one that sq_items names (SimpleFIN, by hand), else by file
const providerOf = it => (it.source === 'plaid' ? 'plaid' : it.provider || 'file');
// A bank by file's repeats (repeats.js): the rows Remove repeats… would take out, for the foot's quiet action
const repeatCount = (db, itemIds) => { const s = repeats.summary(repeats.find(db, { itemIds })); return { groups: s.groups, rows: s.rows }; };
const PROVIDER_NAME = { plaid: 'Plaid', simplefin: 'SimpleFIN Bridge', file: 'a file', byhand: 'values you set' };

// Every item, with its sq_items kind
function items(db) {
  return db.prepare('SELECT i.item_id, i.institution, i.status, i.last_error, i.last_synced_at, i.source, s.provider '
    + 'FROM items i LEFT JOIN sq_items s ON s.item_id = i.item_id').all();
}

// Every account that isn't a mirror, with its last balance (the last one that had a figure, as `finnamon account list`
// reads it) and whether you hid it
function accountRows(db) {
  return db.prepare(
    'SELECT a.account_id, a.item_id, a.name, a.official_name, a.mask, a.type, a.subtype, a.owner, '
    + '(SELECT current FROM balances b WHERE b.account_id=a.account_id AND current IS NOT NULL ORDER BY as_of DESC LIMIT 1) AS balance, '
    + '(SELECT available FROM balances b WHERE b.account_id=a.account_id ORDER BY as_of DESC LIMIT 1) AS available, '
    + '(SELECT max(as_of) FROM balances b WHERE b.account_id=a.account_id) AS counted_at, '
    + 'p.hidden_at, p.display_name '
    + 'FROM accounts a LEFT JOIN sq_account_prefs p ON p.account_id = a.account_id '
    + 'WHERE a.mirror_of IS NULL ORDER BY a.name').all();
}

// The household's owners: every owners row in Finnamon's order (the first is who new banks are filed under), named
const JOINT = 'joint';
const titled = k => String(k || '').replace(/^./, c => c.toUpperCase());
export function members(db) {
  return db.prepare('SELECT owner, display_name FROM owners ORDER BY rowid').all()
    .filter(r => r.owner !== JOINT).map(r => ({ key: r.owner, name: String(r.display_name ?? '').trim() || titled(r.owner) }));
}
// An owner's name for an accounts.owner value: Joint, a member's name, or (a value no owners row has) the key itself
export function ownerName(db, key, list = members(db)) {
  if (key === JOINT) return 'Joint';
  return list.find(m => m.key === key)?.name ?? (key ? titled(key) : null);
}
// The owners to show and filter by: each member, then Joint, then any other value an account carries, with how many
// listed accounts each has. show is false for one owner whose every account is theirs.
function household(db, rows) {
  const list = members(db), n = new Map();
  for (const a of rows) n.set(a.owner, (n.get(a.owner) ?? 0) + 1);
  const keys = [...list.map(m => m.key), JOINT, ...[...n.keys()].filter(k => k && k !== JOINT && !list.some(m => m.key === k))];
  const owners = keys.map(k => ({ key: k, name: ownerName(db, k, list), accounts: n.get(k) ?? 0, member: list.some(m => m.key === k) }))
    .filter(o => o.member || o.accounts);
  return { show: list.length > 1 || rows.some(a => a.owner !== list[0]?.key), owners };
}
// Who an owner the user or Vega named is: a member by key or name (any case), or joint. Throws with the choices.
export function resolveOwner(db, text) {
  const t = String(text ?? '').trim().toLowerCase(), list = members(db);
  if (t === JOINT) return JOINT;
  const m = list.find(x => x.key.toLowerCase() === t) ?? list.find(x => x.name.toLowerCase() === t);
  if (!m) throw Object.assign(new Error(`${text ? `"${String(text).slice(0, 40)}" isn't one of the household's owners` : 'Say whose it is'}: ${[...list.map(x => x.name), 'Joint'].join(', ')}`), { status: 400 });
  return m.key;
}

const account = a => ({
  id: a.account_id, name: a.display_name || a.name || a.official_name || 'Account', bank_name: a.name, mask: a.mask || null,
  type: a.type || null, subtype: a.subtype || null, owed: isDebt(a.type), owner: a.owner ?? null,
  balance: a.balance ?? null, available: a.available ?? null, counted_at: a.counted_at ?? null, hidden: !!a.hidden_at,
});

// A bank's total, as Finnamon's heading sums it: whole dollars per account, debts subtracted, no balance counting
// nothing. Hidden accounts are left out (they are out of net worth too).
const bankTotal = accts => accts.reduce((t, a) => {
  if (a.hidden || a.balance == null) return t;
  const b = Math.round(Number(a.balance)) || 0;
  return t + (a.owed ? -b : b);
}, 0);

// When the last count was: Finnamon's state.last_run, else the newest sync of any bank
function syncedAt(db, its) {
  return getState(db, 'last_run') || its.map(i => i.last_synced_at).filter(Boolean).sort().at(-1) || null;
}

// The accounts modal: { synced_at, counts, banks: [...], estimates: [...] }. Banks: linked ones first (needing a new
// login first, then A to Z), then by file, then by hand. Each bank: { key, name, provider, via, status, need, since,
// reconnect, synced_at, total, n, hidden, accounts }
export function accounts(db) {
  const its = items(db), names = members(db);
  const rows = accountRows(db).map(r => ({ ...account(r), owner_name: ownerName(db, r.owner, names), item_id: r.item_id }));
  // An open consent warning per item (sync_accounts raises one per expiry date): the earliest date still ahead
  const consent = new Map();
  for (const r of db.prepare("SELECT json_extract(payload_json, '$.item_id') AS item, json_extract(payload_json, '$.expires') AS d FROM alerts "
    + "WHERE kind='consent_expiring' AND resolved_at IS NULL ORDER BY d").all()) {
    if (r.item && r.d && !consent.has(r.item)) consent.set(r.item, String(r.d).slice(0, 10));
  }
  const groups = new Map();
  for (const it of its) {
    // Finnamon's bankKey; a SimpleFIN bank is a group of its own too (the modal lists them under Through SimpleFIN)
    const sf = providerOf(it) === 'simplefin';
    const manual = isManualItem(it.item_id), key = sf ? `${it.institution}\u0000simplefin` : manual ? `${it.institution}\u0000manual` : String(it.institution);
    if (!groups.has(key)) groups.set(key, { key, name: it.institution || 'A bank', items: [], manual });
    groups.get(key).items.push(it);
  }
  const banks = [...groups.values()].map(g => {
    const bad = g.items.find(i => i.status && i.status !== 'good');
    // A live Plaid login decides how the bank reads: a Remove, keep history leaves the old login's rows as a bank by file
    // under the same name, and a new login there is a Plaid bank with a kept remainder, not a bank by file
    const provider = g.items.some(i => providerOf(i) === 'plaid') ? 'plaid' : providerOf(g.items[0]);
    const fileItems = g.items.filter(i => providerOf(i) === 'file');
    // each account names its login (login: the item id), so the page can set a kept remainder's apart from the live login's
    const accts = rows.filter(a => g.items.some(i => i.item_id === a.item_id)).map(({ item_id, ...a }) => ({ ...a, login: item_id }));
    const synced = g.items.map(i => i.last_synced_at).filter(Boolean).sort();
    // Each login at this bank (two people's logins at one bank are one heading): what Reconnect and Remove act on. A
    // Plaid item's id names it to Plaid and to this server; it is no secret (the access token is).
    const logins = g.items.map(i => ({
      id: i.item_id, provider: providerOf(i), status: !i.status || i.status === 'good' ? 'good' : loginStatus(i.status) ? 'login' : 'error',
      reconnect: providerOf(i) === 'plaid' && (!!consent.get(i.item_id) || (!!i.status && i.status !== 'good' && !NO_RECONNECT.has(i.status))),
      consent_expires: providerOf(i) === 'plaid' ? consent.get(i.item_id) ?? null : null,
      accounts: rows.filter(a => a.item_id === i.item_id).length,
      hidden: rows.filter(a => a.item_id === i.item_id && a.hidden).length,
      // whose its accounts are (names, as each row says them): what tells two people's logins at one bank apart
      owners: [...new Set(rows.filter(a => a.item_id === i.item_id).map(a => a.owner_name).filter(Boolean))],
      // kept history: a login removed with keep history (now by file) at a bank that has a live Plaid login again
      kept: provider === 'plaid' && providerOf(i) === 'file',
    }));
    const fix = (bad && logins.find(l => l.id === bad.item_id && l.reconnect)) || logins.find(l => l.reconnect) || null;
    const expiring = logins.map(l => l.consent_expires).filter(Boolean).sort()[0] ?? null;
    return {
      key: g.key, name: g.name, provider, via: PROVIDER_NAME[provider],
      status: bad ? (bad.status === 'SIMPLEFIN_REVOKED' ? 'token' : loginStatus(bad.status) ? 'login' : 'error') : 'good',
      need: !!bad, since: bad ? bad.last_synced_at || null : null, error: bad && !loginStatus(bad.status) ? bad.status : null,
      reconnect: !!bad && provider === 'plaid' && !NO_RECONNECT.has(bad.status),
      reconnect_item: fix ? fix.id : null, // the login Reconnect renews: the failing one, else one whose consent is expiring
      consent_expires: expiring, // Plaid's consent_expiration_time, from an open consent_expiring alert: renew before it
      logins,
      synced_at: synced.at(-1) || null,
      total: bankTotal(accts), n: accts.filter(a => !a.hidden).length, hidden: accts.filter(a => a.hidden).length,
      accounts: accts,
      // A bank by file: its last import (file name, rows, dates), its newest row (what its age is measured from), the
      // columns remembered for its CSVs, and the item an import writes to
      // A SimpleFIN bank: whether its access link was cut off (a 403: the plate asks for a new setup token), and where it
      // is fixed or disconnected (SimpleFIN Bridge's own site: the protocol has no revoke call)
      ...(provider === 'simplefin' ? { simplefin: { revoked: !!bad && bad.status === 'SIMPLEFIN_REVOKED', bridge_url: BRIDGE_URL, search_url: BANK_SEARCH_URL } } : {}),
      // a bank read as Plaid keeps its file login's import (a by-file remainder, or CSVs for accounts Plaid doesn't reach)
      ...(fileItems.length ? { file: { ...bankFiles(db, fileItems.map(i => i.item_id)), repeats: repeatCount(db, fileItems.map(i => i.item_id)), items: fileItems.map(i => i.item_id), can_import: true, item_id: fileItems[0].item_id, stale_days: settingNum(db, 'import_max_age_days', 35) } } : {}),
    };
  });
  const rank = b => ({ simplefin: 1, file: 2, byhand: 3 }[b.provider] ?? 0);
  const listed = banks.filter(b => b.provider !== 'byhand').flatMap(b => b.accounts); // things by hand are the household's, never a row with an owner
  banks.sort((a, b) => rank(a) - rank(b) || (b.need - a.need) || a.name.localeCompare(b.name));
  const estimates = db.prepare('SELECT p.name, p.value, p.updated_at, m.kind FROM properties p LEFT JOIN sq_property_meta m ON m.name = p.name ORDER BY p.value DESC, p.name').all()
    .map(p => ({ name: p.name, value: p.value, set_at: p.updated_at, kind: p.kind || 'other' }));
  return {
    synced_at: syncedAt(db, its),
    counts: {
      banks: new Set(its.filter(i => providerOf(i) !== 'byhand').map(i => String(i.institution || i.item_id).toLowerCase())).size, // a Plaid link and a manual account at one bank are one bank; things by hand are no bank
      accounts: rows.length, hidden: rows.filter(a => a.hidden).length,
      need: banks.filter(b => b.need).length, files: banks.filter(b => b.provider === 'file').length,
    },
    banks, estimates,
    household: household(db, listed), // whose accounts: { show, owners: [{ key, name, accounts, member }] }
    by_hand: byHand(db), // every thing you own or owe by hand, with its value history (properties.js)
  };
}

// The purse, and the key's line. count: the timer's state from the server ({ counting, next_count }, timer.js):
// 'on' with the next count, 'no_keys' (Plaid banks, no Plaid keys yet) or 'no_banks' (nothing Plaid to count).
export function purse(db, count = {}) {
  const nw = netWorth(db);
  const hist = netWorthHistory(db, 13); // a year and a week, for 1Y and its first point
  const change = delta(hist);
  const view = accounts(db);
  const need = view.banks.filter(b => b.need);
  const providers = [...new Set(view.banks.map(b => b.provider))];
  const counted = db.prepare('SELECT max(as_of) AS t FROM balances').get().t || null;
  return {
    net_worth: nw.net_worth,
    change: change && { amount: change.amount, pct: change.pct, since: change.since },
    counted_at: counted, synced_at: view.synced_at, next_count: count.next_count ?? null, counting: count.counting ?? null,
    ledger: { cash: nw.cash, investments: nw.investments, property: nw.property, liabilities: nw.liabilities, assets: round2(nw.assets + nw.property) },
    trend: weekly(hist),
    banks_needing_login: need.map(b => ({ name: b.name, since: b.since, status: b.status })),
    stale_accounts: need.reduce((n, b) => n + b.n, 0),
    budgets: budgetStrip(db),
    key: {
      ...view.counts, synced_at: view.synced_at,
      providers: providers.filter(p => p === 'plaid' || p === 'simplefin').map(p => PROVIDER_NAME[p]),
      fix: needsYou(view.banks),
    },
    empty: !view.counts.accounts && !view.estimates.length,
    // store.js holdsData, as Settings, Money reads it (empty can be true beside it: a bank with no account yet): the
    // Backpack offers the bring-over only while it is false
    has_data: holdsData(db.prepare('SELECT (SELECT count(*) FROM items) AS items, (SELECT count(*) FROM transactions) AS transactions, (SELECT count(*) FROM properties) AS properties').get()),
  };
}
// The banks the key's line under it names, each with what fixes it: a new login or token first, then a bank by file
// gone stale (the accounts modal's own reading: never imported, or no import in import_max_age_days).
// why: 'login' (a new login: Plaid's Reconnect, or SimpleFIN Bridge's own site), 'token' (SimpleFIN cut off), 'error'
// (not syncing, nothing here fixes it), 'file' (a file to import)
function needsYou(banks, today = nowLocal().slice(0, 10)) {
  const fileStale = b => {
    const last = b.file?.last_import?.at || b.synced_at;
    return !last || (utc(today) - utc(last.slice(0, 10))) / DAY_MS >= (b.file?.stale_days ?? 35);
  };
  return [
    ...banks.filter(b => b.need).map(b => ({ key: b.key, name: b.name, provider: b.provider, why: b.status, reconnect: !!b.reconnect_item, ...(b.simplefin ? { bridge_url: b.simplefin.bridge_url } : {}) })),
    ...banks.filter(b => !b.need && b.provider === 'file' && fileStale(b)).map(b => ({ key: b.key, name: b.name, provider: b.provider, why: 'file', reconnect: false })),
  ];
}
const round2 = x => Math.round((x + Number.EPSILON) * 100) / 100;

const DAY_MS = 864e5;
const isoDay = t => new Date(t).toISOString().slice(0, 10);
const utc = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

// One account's detail: the account, its bank (with its accounts in the modal's order, for ← and →), the 30 days to
// the bank's last count (in and out per day, Plaid's sign: positive is money out), and its newest transactions from
// tx_now. null when there is no such account (or it is a mirror).
export function accountDetail(db, id, { today = nowLocal().slice(0, 10), limit = 60 } = {}) {
  const view = accounts(db);
  const bank = view.banks.find(b => b.accounts.some(a => a.id === id));
  if (!bank) return null;
  const a = bank.accounts.find(x => x.id === id);
  const newest = db.prepare('SELECT max(date) AS d FROM transactions WHERE account_id=?').get(id).d;
  // The window ends at the later of the bank's last sync and its newest transaction, never after today: an account
  // whose bank stopped syncing shows its last 30 days, not an empty month
  let end = [bank.synced_at && String(bank.synced_at).slice(0, 10), newest].filter(Boolean).sort().at(-1) || today;
  if (end > today) end = today;
  const from = isoDay(utc(end) - 29 * DAY_MS);
  const perDay = new Map(db.prepare(
    "SELECT date, sum(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS inn, sum(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS out "
    + 'FROM tx_now WHERE account_id=? AND date BETWEEN ? AND ? GROUP BY date').all(id, from, end).map(r => [r.date, r]));
  const days = [];
  for (let t = utc(from); t <= utc(end); t += DAY_MS) {
    const d = isoDay(t), r = perDay.get(d);
    days.push({ date: d, in: round2(r?.inn || 0), out: round2(r?.out || 0) });
  }
  const tx = db.prepare(
    'SELECT transaction_id AS id, date, amount, display, name, category, category_primary, flow, pending '
    + 'FROM tx_now WHERE account_id=? ORDER BY date DESC, datetime DESC, transaction_id LIMIT ?').all(id, limit)
    .map(t => ({ id: t.id, date: t.date, amount: t.amount, name: t.display || t.name || '', category: categoryLabel(t.category, t.category_primary), category_code: t.category || null, flow: t.flow, pending: !!t.pending }));
  const total = db.prepare('SELECT count(*) AS n FROM tx_now WHERE account_id=?').get(id).n;
  return {
    account: a, household: view.household,
    bank: { key: bank.key, name: bank.name, provider: bank.provider, via: bank.via, file: bank.file ?? null, status: bank.status, need: bank.need, since: bank.since, error: bank.error, reconnect: bank.reconnect, reconnect_item: bank.reconnect_item, consent_expires: bank.consent_expires, synced_at: bank.synced_at, accounts: bank.accounts.map(x => ({ id: x.id, hidden: x.hidden, kept: !!bank.logins.find(l => l.id === x.login)?.kept })) }, // kept: in the list's Kept history group, after the live login's
    window: { from, to: end },
    days, in: round2(days.reduce((s, d) => s + d.in, 0)), out: round2(days.reduce((s, d) => s + d.out, 0)),
    transactions: tx, transaction_count: Number(total),
  };
}

// A Plaid category in words, until the ported taxonomy (M8): "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY" under
// "RENT_AND_UTILITIES" reads "Rent and utilities · gas and electricity"
export function categoryLabel(detailed, primary) {
  if (!detailed && !primary) return null;
  const words = s => s.toLowerCase().replace(/_/g, ' ');
  const p = primary ? words(primary) : '', d = detailed ? words(primary && detailed.startsWith(`${primary}_`) ? detailed.slice(primary.length + 1) : detailed) : '';
  const head = p || d;
  const out = head[0].toUpperCase() + head.slice(1);
  return d && p && d !== p ? `${out} · ${d}` : out;
}

// Hide or unhide an account (sq_account_prefs.hidden_at): out of net worth, the purse and the ledger, history kept; the
// trend counts it before the day it was hidden. Hiding again after an unhide starts from the new day.
// Returns the account's new state, or null when there is no such account.
export function setHidden(db, id, hidden) {
  const row = db.prepare('SELECT account_id, name FROM accounts WHERE account_id=? AND mirror_of IS NULL').get(String(id));
  if (!row) return null;
  db.prepare('INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET hidden_at=excluded.hidden_at')
    .run(row.account_id, hidden ? nowLocal() : null);
  return { id: row.account_id, hidden: !!hidden };
}

// Whose an account is (accounts.owner), as `finnamon account owner` writes it: a member or joint, and
// owner_before_merge cleared (the owner was chosen by hand, so an unmerge has no earlier owner to give back). A sync
// never writes owner on an account it already has, so the choice sticks. Returns the account's new owner, or null
// when there is no such account; an owner that isn't the household's throws (status 400).
export function setOwner(db, id, owner) {
  const row = db.prepare('SELECT account_id FROM accounts WHERE account_id=? AND mirror_of IS NULL').get(String(id));
  if (!row) return null;
  const key = resolveOwner(db, owner);
  db.prepare('UPDATE accounts SET owner=?, owner_before_merge=NULL WHERE account_id=?').run(key, row.account_id);
  return { id: row.account_id, owner: key, owner_name: ownerName(db, key) };
}

// What the routes answer while Finance is installed but there is no store yet: no banks, nothing counted
const NO_COUNTS = { banks: 0, accounts: 0, hidden: 0, need: 0, files: 0 };
export const NO_STORE = Object.freeze({
  accounts: { synced_at: null, counts: NO_COUNTS, banks: [], estimates: [], household: { show: false, owners: [] }, by_hand: { things: [], property: 0, cash: 0, owed: 0, total: 0 } },
  purse: { empty: true, has_data: false, net_worth: 0, change: null, counted_at: null, synced_at: null, next_count: null, counting: null, ledger: { cash: 0, investments: 0, property: 0, liabilities: 0, assets: 0 }, trend: [], banks_needing_login: [], stale_accounts: 0, budgets: null, key: { ...NO_COUNTS, synced_at: null, providers: [], fix: [] } },
});

// ---------- budgets (journeys 13 and 14): Finnamon's budget math, read for the purse strip and the all-budgets modal ----------

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const CLOSE = 0.85; // "close to the limit": 85% or more
export const HOT_MAX = 4; // the purse shows at most four budgets that are over or close

// A budget's biggest merchants in its window, for the line under its bar
function topMerchants(db, id, start, asOf, n = 3) {
  return db.prepare(`SELECT max(display) AS m, round(sum(amount), 2) AS s FROM tx_now t WHERE pending=0 AND date >= :start AND date <= date(:as_of) `
    + `AND ${budgets.SPEND} AND ${budgets.MATCH} GROUP BY lower(display) HAVING s > 0 ORDER BY s DESC LIMIT ${n}`)
    .all({ bid: id, start, as_of: asOf }).map(r => ({ merchant: r.m, total: r.s }));
}

// Charges with no category: how many, and their sum (Finnamon's UNCATEGORIZED rule, the same the count and Overall use)
function uncategorizedSum(db) {
  const r = db.prepare(`SELECT count(*) AS n, round(COALESCE(sum(amount), 0), 2) AS s FROM tx_now WHERE ${budgets.UNCATEGORIZED}`).get();
  const merchants = budgets.uncategorized(db).merchants.slice(0, 8).map(m => ({ merchant: m.merchant, charges: m.charges, total: m.total }));
  return { n: Number(r.n), sum: r.s, merchants };
}

const used = b => (b.limit > 0 ? b.spent / b.limit : 0);

// Every active budget with its month to date, Overall (a charge two budgets share counted once), the month's day and
// Uncategorized. asOf: Finnamon's local time text. null when there is no budget.
export function budgetsView(db, asOf = nowLocal()) {
  const rows = budgets.budgetList(db, asOf);
  const day = +asOf.slice(8, 10), mo = +asOf.slice(5, 7);
  const days = new Date(Date.UTC(+asOf.slice(0, 4), mo, 0)).getUTCDate();
  const list = rows.map(b => ({
    id: b.id, name: b.name, categories: b.categories.map(c => ({ code: c, label: taxonomy.label(c) })), merchants: b.merchants,
    period: b.period, anchor: b.anchor, fixed: b.fixed, limit: b.limit, monthly_share: b.monthly_share,
    spent: b.spent, left: b.left, pace: b.pace, used: Math.round(used(b) * 1000) / 1000, here: b.here,
    window_start: b.window_start, window_end: b.window_end, top: topMerchants(db, b.id, b.window_start, asOf),
  })).sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
  return {
    as_of: asOf, month: MONTH_NAMES[mo - 1], day, days, days_left: days - day,
    overall: budgets.overall(db, asOf), budgets: list, uncategorized: uncategorizedSum(db),
  };
}

// The purse's strip: Overall, and only the budgets over or close (at most four); null while there is no budget
export function budgetStrip(db, asOf = nowLocal()) {
  const v = budgetsView(db, asOf);
  if (!v.budgets.length) return null;
  const hot = v.budgets.filter(b => b.used >= CLOSE).slice(0, HOT_MAX).map(({ top, categories, merchants, ...b }) => b);
  const { merchants, ...uncategorized } = v.uncategorized;
  return { as_of: v.as_of, month: v.month, day: v.day, days: v.days, days_left: v.days_left, overall: v.overall, n: v.budgets.length, hot, uncategorized };
}

// What a budget can count, for the picker: every category (those with spending in the last year first, with how many
// charges), and the merchants paid in the last year, most charges first (up to 150)
export function budgetChoices(db, asOf = nowLocal()) {
  const seen = new Map(db.prepare(`SELECT c, count(*) AS n FROM (SELECT category AS c FROM tx_now WHERE pending=0 AND ${budgets.SPEND} AND date >= date(:as_of, '-12 months') `
    + `UNION ALL SELECT category_primary FROM tx_now WHERE pending=0 AND ${budgets.SPEND} AND date >= date(:as_of, '-12 months')) WHERE c IS NOT NULL GROUP BY c`)
    .all({ as_of: asOf }).map(r => [r.c, Number(r.n)]));
  const categories = [];
  for (const [p, ds] of Object.entries(taxonomy.DETAILED)) {
    categories.push({ code: p, label: taxonomy.label(p), group: null, charges: seen.get(p) ?? 0 });
    for (const d of ds) categories.push({ code: `${p}_${d}`, label: taxonomy.label(`${p}_${d}`), group: taxonomy.label(p), charges: seen.get(`${p}_${d}`) ?? 0 });
  }
  const merchants = db.prepare(`SELECT max(display) AS m, count(*) AS n FROM tx_now WHERE pending=0 AND ${budgets.SPEND} AND amount > 0 AND display IS NOT NULL `
    + "AND date >= date(:as_of, '-12 months') GROUP BY lower(display) ORDER BY n DESC, m LIMIT 150").all({ as_of: asOf }).map(r => ({ name: r.m, charges: Number(r.n) }));
  return { categories, merchants };
}

// The budget writes behind Manage. Each runs in one transaction and returns the budget's row; a person's mistake throws
// an Error with words to show (status 400), a missing budget a 404.
const gone = () => Object.assign(new Error('No such budget. It may have been removed.'), { status: 404 });
const asList = (v, what) => {
  if (v == null) return null;
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string' || x.length > 200) || v.length > 200) throw Object.assign(new Error(`${what} must be a list of names.`), { status: 400 });
  return v.map(x => x.trim()).filter(Boolean);
};
const toBad = err => {
  if (err instanceof TypeError || err instanceof ReferenceError || /SQLITE|database/i.test(`${err.code ?? ''} ${err.message}`)) return err; // a fault, not a mistake: the log says why
  if (!err.status) err.status = 400; if (err instanceof budgets.ResolveError && err.candidates.length) err.message = `${err.message}: ${err.candidates.map(c => `"${taxonomy.label(c)}"`).join(', ')}`; return err; };

export function createBudget(db, body = {}) {
  const name = String(body.name ?? '').trim();
  if (!name) throw Object.assign(new Error('Give the budget a name.'), { status: 400 });
  if (name.length > 60) throw Object.assign(new Error('A budget\'s name can be up to 60 characters.'), { status: 400 });
  const categories = asList(body.categories, 'categories') ?? [], merchants = asList(body.merchants, 'merchants') ?? [];
  if (!categories.length && !merchants.length) throw Object.assign(new Error('Pick what it counts: at least one category or merchant.'), { status: 400 });
  if (db.prepare('SELECT 1 AS x FROM budgets WHERE name=? AND active=1').get(name.toLowerCase())) throw Object.assign(new Error(`There is already a budget called ${name}.`), { status: 409 });
  try {
    return budgets.budgetSet(db, name, body.limit, { categories, merchants, period: body.period ?? 'monthly', anchor: body.anchor ?? null });
  } catch (err) { throw toBad(err); }
}

export function editBudget(db, id, body = {}) {
  const b = db.prepare('SELECT name, monthly_limit, period FROM budgets WHERE id=? AND active=1').get(Number(id));
  if (!b) throw gone();
  const categories = asList(body.categories, 'categories'), merchants = asList(body.merchants, 'merchants');
  if ((categories || merchants) && !(categories?.length || merchants?.length)) throw Object.assign(new Error('A budget counts at least one category or merchant. To stop it, remove it.'), { status: 400 });
  try {
    return budgets.budgetSet(db, b.name, body.limit ?? b.monthly_limit, {
      categories: categories ?? (merchants ? [] : null), merchants: merchants ?? (categories ? [] : null),
      period: body.period ?? null, anchor: body.anchor ?? null,
    });
  } catch (err) { throw toBad(err); }
}

export function removeBudget(db, id) {
  const b = db.prepare('SELECT name FROM budgets WHERE id=? AND active=1').get(Number(id));
  if (!b) throw gone();
  budgets.budgetRemove(db, b.name);
  return { removed: b.name };
}
