// Net worth (docs/designs/money-v2.md, "Port map": Investments, net worth). A port of Finnamon's
// finnamon/investments.py net_worth and net_worth_history, and properties.py total, from Finnamon v0.58.0.0 (490b240).
// The change (delta) is Star Quest's own: 1 day, where Finnamon's dashboard counts from the 1st of the month. The SQL is
// Finnamon's, character for character, with two additions, both Star Quest's own:
// - Hidden accounts (sq_account_prefs.hidden_at) are left out of today's figures, beside Finnamon's own `mirror_of IS NULL`,
//   and out of the history from the day they were hidden (before it they count, as they did then). With nothing hidden
//   the figures are exactly Finnamon's (test/money-networth.test.js checks them against Finnamon's own Python).
// - The history reads property from sq_property_values (migration 102), where Finnamon counts today's value on every day
//   because its properties table keeps no history. Before a property's first recorded value, that first value is carried
//   back (it was set then, not bought then), so a house never shows as a jump on the day it was typed in. Only
//   properties still in `properties` count, so the last point always equals netWorth() today, as in Finnamon.
// Everything is synchronous (node:sqlite), except syncHoldings (investments.py's sync_holdings, M4), which calls Plaid.
import { getState, nowLocal, setState, tx } from './store.js';
import { itemToken } from './secrets.js';
import { PlaidError } from './plaid.js';

export const LIABILITY_TYPES = ['credit', 'loan']; // every other Plaid type (depository, investment, other, the legacy brokerage) is an asset
const isDebt = type => LIABILITY_TYPES.includes(type);
const round2 = x => Math.round((x + Number.EPSILON) * 100) / 100;

// The one clause Star Quest adds to each query: an account you hid is out of net worth. sq_account_prefs comes with
// migration 100, so it is always there on a store opened by store.connect().
export const NOT_HIDDEN = 'account_id NOT IN (SELECT account_id FROM sq_account_prefs WHERE hidden_at IS NOT NULL)';

// properties.total(conn)
export function propertyTotal(db) {
  return Number(db.prepare('SELECT COALESCE(sum(value), 0) AS t FROM properties').get().t) || 0;
}

// investments.net_worth(conn): latest balances per account (assets positive, liabilities as owed) plus property.
// { assets, cash, investments, property, liabilities, holdings_value, net_worth, accounts }
export function netWorth(db, { hidden = false } = {}) {
  const rows = db.prepare(
    'SELECT a.account_id, a.name, a.mask, a.type, b.current FROM accounts a JOIN balances b ON b.account_id=a.account_id '
    + 'AND b.as_of=(SELECT max(as_of) FROM balances WHERE account_id=a.account_id) WHERE a.mirror_of IS NULL'
    + (hidden ? '' : ` AND a.${NOT_HIDDEN}`)).all();
  const cash = rows.reduce((s, r) => s + (r.type === 'depository' ? r.current || 0 : 0), 0);
  const invested = rows.reduce((s, r) => s + (r.type !== 'depository' && !isDebt(r.type) ? r.current || 0 : 0), 0);
  const assets = cash + invested; // what the banks report
  const liabilities = rows.reduce((s, r) => s + (isDebt(r.type) ? r.current || 0 : 0), 0);
  const hold = db.prepare('SELECT COALESCE(sum(value),0) AS v FROM holdings h WHERE as_of=(SELECT max(as_of) FROM holdings WHERE account_id=h.account_id)').get().v;
  const prop = propertyTotal(db); // what the household says its house and car are worth
  return {
    assets: round2(assets), cash: round2(cash), investments: round2(invested), property: round2(prop),
    liabilities: round2(liabilities), holdings_value: round2(Number(hold) || 0),
    net_worth: round2(assets + prop - liabilities),
    accounts: rows.map(r => ({ name: r.name, mask: r.mask, type: r.type, current: r.current })),
  };
}

// Money that came with new accounts in a window, less money that left with accounts hidden in it (a login swapped for a
// new one is neither a fall nor a rise), never past zero. With nothing hidden, left is 0: Finnamon's figure.
function arrived({ fresh, left }) {
  if (fresh > 0 && left > 0) return Math.max(0, fresh - left);
  if (fresh < 0 && left < 0) return Math.min(0, fresh - left);
  return fresh;
}

// The value each current property had on a day ('YYYY-MM-DD'), from sq_property_values: the last value set on or before
// that day, or its first value for days before it was first set. Returns day => total.
function propertyOnDay(db) {
  const names = db.prepare('SELECT name, value FROM properties').all();
  if (!names.length) return () => 0;
  const hist = new Map(names.map(p => [p.name.toLowerCase(), []]));
  for (const v of db.prepare('SELECT name, value, as_of FROM sq_property_values ORDER BY as_of').all()) hist.get(v.name.toLowerCase())?.push(v);
  const now = new Map(names.map(p => [p.name.toLowerCase(), p.value]));
  return day => {
    let t = 0;
    for (const [name, vals] of hist) {
      if (!vals.length) { t += now.get(name) || 0; continue; } // no history at all: today's value, as Finnamon
      let v = vals[0].value;
      for (const x of vals) { if (String(x.as_of).slice(0, 10) <= day) v = x.value; else break; }
      t += v || 0;
    }
    return t;
  };
}

// investments.net_worth_history(conn, months): one point per day, every account's last known balance on that day
// carried forward. { date, new_this_month, new_today, net_worth, assets, liabilities, property, property_basis }.
// new_this_month is Finnamon's field; new_today, the same for the point's own day, is Star Quest's, for delta() below.
// propertyHistory: false reproduces Finnamon exactly (today's property value on every day, and no new_today).
// A hidden account (Hide, or Remove with keep history) counts on the days before the day it was hidden and on none from
// that day on: it was real money then, and is gone (or counted under its new login) now. So a login swapped for a new
// one on the same day is counted once on that day, under the new login; if the new login's first count lands on a later
// day, the days between have neither. Its balances dated on or after that day (a file import into a removed bank) are
// not counted. Each hide day gets a point of its own, so the last point is always netWorth() today. hidden: true counts
// hidden accounts on every day (Finnamon's figure).
export function netWorthHistory(db, months = 12, { hidden = false, propertyHistory = true } = {}) {
  const flat = round2(propertyTotal(db));
  const propOn = propertyHistory ? propertyOnDay(db) : () => flat;
  const since = `-${months} months`;
  const acct = 'SELECT account_id, type FROM accounts WHERE mirror_of IS NULL';
  const rows = db.prepare(
    `WITH acct AS (${acct}), `
    + '     day AS (SELECT b.account_id, max(b.as_of) m FROM balances b JOIN acct USING (account_id) '
    + "             WHERE b.as_of >= datetime('now', ?) GROUP BY b.account_id, date(b.as_of)), "
    + '     seed AS (SELECT b.account_id, max(b.as_of) m FROM balances b JOIN acct USING (account_id) '
    + "              WHERE b.as_of < datetime('now', ?) GROUP BY b.account_id) "
    + "SELECT b.account_id, a.type, date(b.as_of) d, b.as_of t, b.current, b.as_of >= datetime('now', ?) shown, "
    + '(SELECT date(min(as_of)) FROM balances WHERE account_id = b.account_id) first, '
    + '(SELECT date(min(as_of)) FROM balances WHERE account_id = b.account_id AND current IS NOT NULL) counted '
    + 'FROM balances b JOIN acct a USING (account_id) '
    + 'WHERE EXISTS (SELECT 1 FROM day WHERE day.account_id = b.account_id AND day.m = b.as_of) '
    + '   OR EXISTS (SELECT 1 FROM seed WHERE seed.account_id = b.account_id AND seed.m = b.as_of) '
    + 'ORDER BY b.as_of').all(since, since, since);
  // account -> the day it was hidden ('YYYY-MM-DD'); each hide inside the window is also an event that makes a point
  const gone = new Map();
  const events = [];
  if (!hidden) {
    const hid = db.prepare(`SELECT p.account_id, p.hidden_at t, date(p.hidden_at) d, p.hidden_at >= datetime('now', ?) shown FROM sq_account_prefs p `
      + `JOIN (${acct}) a USING (account_id) WHERE p.hidden_at IS NOT NULL ORDER BY p.hidden_at`).all(since);
    for (const h of hid) {
      gone.set(h.account_id, h.d);
      if (h.shown) events.push({ account_id: h.account_id, d: h.d, t: h.t, shown: 1, hide: true });
    }
  }
  const stream = [];
  for (let i = 0, j = 0; i < rows.length || j < events.length;) { // both sorted by time; merge them
    if (j >= events.length || (i < rows.length && rows[i].t <= events[j].t)) stream.push(rows[i++]); else stream.push(events[j++]);
  }
  const latest = new Map(); // account -> [balance, is a liability]
  const first = new Map(); // account -> the day of its first row, Finnamon's reading
  const counted = new Map(); // account -> the day of its first real balance: a bank can link first and send one later
  const out = [];
  for (const r of stream) {
    if (r.hide && !latest.has(r.account_id)) continue; // hiding an account that never counted changes no day
    if (!r.hide) {
      const g = gone.get(r.account_id);
      if (g && r.d >= g) continue; // counted after it was hidden: not counted
      latest.set(r.account_id, [r.current || 0, isDebt(r.type)]);
      first.set(r.account_id, r.first);
      counted.set(r.account_id, r.counted);
    }
    if (!r.shown) continue; // the balance an account carried into the window
    const prop = round2(propOn(r.d));
    const monthStart = `${r.d.slice(0, 8)}01`;
    let assets = prop, liabilities = 0;
    const month = { fresh: 0, left: 0 }, today = { fresh: 0, left: 0 };
    for (const [k, [v, debt]] of latest) {
      const g = gone.get(k);
      const worth = debt ? -v : v, seen = first.get(k);
      if (g && g <= r.d) { // hidden by this day: it left this month, or today, if it had counted before then
        if (g >= monthStart && seen < monthStart) month.left += worth;
        if (g === r.d && counted.get(k) < r.d) today.left += worth;
        continue;
      }
      if (debt) liabilities += v; else assets += v;
      if (seen >= monthStart) month.fresh += worth; // accounts first seen this month, or today: not growth
      if (counted.get(k) === r.d) today.fresh += worth;
    }
    const point = {
      date: r.d, new_this_month: round2(arrived(month)), ...(propertyHistory ? { new_today: round2(arrived(today)) } : {}), net_worth: round2(assets - liabilities), assets: round2(assets), liabilities: round2(liabilities),
      property: prop, property_basis: propertyHistory ? 'the value you had set on that day' : 'current value; property values keep no history',
    };
    if (out.length && out.at(-1).date === r.d) out[out.length - 1] = point; else out.push(point);
  }
  return out;
}

// The 1-day change: the latest day's point against the last one on an earlier day (normally yesterday; `since` is that
// point's date, so a missed day still reads true), less accounts first counted on the latest day. { amount, pct, since },
// or null with only one day of balances. Star Quest differs from Finnamon here on purpose: its web/server.js delta
// compares with the last point before the 1st of the month, less accounts first seen this month.
export function delta(history) {
  if (!Array.isArray(history) || !history.length) return null;
  const last = history.at(-1);
  const prev = history.findLast(r => r.date < last.date);
  if (!prev) return null;
  const a = Number(last.net_worth) - (Number(last.new_today) || 0), b = Number(prev.net_worth);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { amount: Math.round(a - b), pct: b ? Math.round((a - b) / Math.abs(b) * 1000) / 10 : null, since: prev.date };
}

// Weekly points from the daily series, for the purse's trend: the last point, then one every 7 days back, each the
// latest day on or before it. Oldest first. { week: 'YYYY-MM-DD', net_worth }
export function weekly(history, weeks = 53) {
  if (!history.length) return [];
  const day = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const end = day(history.at(-1).date), out = [];
  let i = history.length - 1;
  for (let k = 0; k < weeks; k++) {
    const target = iso(end - k * 7 * 864e5);
    while (i >= 0 && history[i].date > target) i--;
    if (i < 0) break;
    out.push({ week: target, net_worth: history[i].net_worth });
  }
  return out.reverse();
}

// --- holdings (investments.py sync_holdings) --------------------------------------------------

export const UNSUPPORTED = ['PRODUCTS_NOT_SUPPORTED', 'PRODUCT_NOT_ENABLED', 'NO_INVESTMENT_ACCOUNTS', 'INVALID_PRODUCT'];

// Refresh the Item's holdings. The table holds the latest snapshot per account, not history (balances carry the
// account's value over time); an account that sold everything ends up with no rows, not a stale one.
// opts: { plaid, configDir, now }. Async: it calls Plaid.
export async function syncHoldings(db, itemId, token, { plaid, configDir, now = nowLocal() } = {}) {
  if (getState(db, `holdings_unsupported:${itemId}`)) return 0; // asked once, answered "no investments"; don't ask every cycle
  token = token || (configDir ? itemToken(configDir, itemId) : null);
  let resp;
  try {
    resp = await plaid.investments_holdings_get(token);
  } catch (e) {
    if (e instanceof PlaidError && UNSUPPORTED.includes(e.code)) {
      setState(db, `holdings_unsupported:${itemId}`, e.code);
      return 0;
    }
    if (e instanceof PlaidError && e.code === 'PRODUCT_NOT_READY') return 0;
    throw e;
  }
  const secs = new Map((resp.securities ?? []).map(s => [s.security_id, s]));
  let n = 0;
  tx(db, () => {
    const del = db.prepare('DELETE FROM holdings WHERE account_id=?');
    for (const a of resp.accounts ?? []) del.run(a.account_id);
    const ins = db.prepare('INSERT OR REPLACE INTO holdings (account_id, security_id, as_of, name, ticker, quantity, price, value) VALUES (?,?,?,?,?,?,?,?)');
    for (const h of resp.holdings ?? []) {
      const s = secs.get(h.security_id) ?? {};
      ins.run(h.account_id, h.security_id, now, s.name ?? null, s.ticker_symbol ?? null, h.quantity ?? null, h.institution_price ?? null, h.institution_value ?? null);
      n += 1;
    }
  });
  return n;
}
