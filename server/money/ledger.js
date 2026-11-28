// A ledger row's modal (docs/designs/money-v2.md, journey 15 and 16): the accounts in Cash, Investments or Liabilities
// with their balances, and the recent transactions across them from tx_now; Property is the things you own by hand,
// each with its value history. And the category picker's write, through Finnamon's tx_category_set (this charge) or
// tx_merchant_rule (every charge from this merchant), ported in budgets.js.
//
// Rows map to kinds as Finnamon's net_worth maps them (networth.js): depository → Cash, credit and loan → Liabilities,
// every other type → Investments, the properties table → Property. Hidden accounts and mirrors are left out, as from
// net worth. 'all' is every account, for Uncategorized (the budgets strip counts charges on every account).
import { accounts } from './purse.js';
import { LIABILITY_TYPES, netWorth } from './networth.js';
import { nowLocal } from './store.js';
import * as budgets from './budgets.js';
import * as taxonomy from './taxonomy.js';
import { byHand, PROPERTY_KINDS } from './properties.js';

export const KINDS = ['cash', 'investments', 'property', 'liabilities', 'all'];
export const LIMIT = 50; // the newest 50, as the doc's API says; search reaches the whole year
const isDebt = t => LIABILITY_TYPES.includes(t);
const inRow = (kind, type) => (kind === 'all' ? true : kind === 'cash' ? type === 'depository' : kind === 'liabilities' ? isDebt(type) : kind === 'investments' ? type !== 'depository' && !isDebt(type) : false);
const round2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const label = code => (code ? taxonomy.label(code) : null);
const group = code => { const p = code ? taxonomy.primaryOf(code) : null; return p && p !== code ? taxonomy.label(p) : null; };

const TX = 'SELECT transaction_id AS id, account_id, date, amount, display, name, category, category_primary, flow, pending, mask FROM tx_now ';
const row = t => ({
  id: t.id, account_id: t.account_id, date: t.date, amount: t.amount, name: t.display || t.name || '', mask: t.mask || null,
  category: t.category || null, category_label: label(t.category), category_group: group(t.category), flow: t.flow, pending: !!t.pending,
});

// What a search matches: the merchant, the category (its words), an amount ("18.40", "$1,200") or a last 4
function matcher(q) {
  const n = String(q).trim().toLowerCase();
  const num = n.replace(/[$,\s]/g, '');
  const isNum = /^\d+(\.\d*)?$/.test(num);
  return t => [t.name, t.category_label, t.category_group].some(s => s && s.toLowerCase().includes(n))
    || (t.mask && t.mask.includes(n))
    || (isNum && Math.abs(Number(t.amount)).toFixed(2).includes(num));
}

// { kind, total, share, n, accounts, transactions, shown, count, scope } for cash, investments, liabilities or all;
// { kind, total, share, things } for property. q: search over this year; uncategorized: only charges with no category
// (Finnamon's UNCATEGORIZED rule, the one the budgets strip counts). null for an unknown kind.
export function ledger(db, kind, { q = '', uncategorized = false, today = nowLocal().slice(0, 10), limit = LIMIT } = {}) {
  if (!KINDS.includes(kind)) return null;
  const nw = netWorth(db), assets = nw.assets + nw.property;
  const share = x => (assets ? Math.round(x / assets * 1000) / 1000 : null);
  if (kind === 'property') {
    const things = byHand(db).things.filter(t => PROPERTY_KINDS.includes(t.kind));
    return { kind, total: nw.property, share: share(nw.property), n: things.length, things };
  }
  const view = accounts(db);
  const accts = [];
  for (const b of view.banks) {
    for (const a of b.accounts) {
      if (a.hidden || !inRow(kind, a.type)) continue;
      accts.push({ ...a, bank: b.name, provider: b.provider, need: b.need, since: b.since, status: b.status, synced_at: b.synced_at, file_newest: b.file?.newest ?? null });
    }
  }
  const total = kind === 'cash' ? nw.cash : kind === 'investments' ? nw.investments : kind === 'liabilities' ? nw.liabilities : round2(nw.assets - nw.liabilities);
  const ids = JSON.stringify(accts.map(a => a.id));
  const mine = 'account_id IN (SELECT value FROM json_each(?))';
  const order = ' ORDER BY date DESC, datetime DESC, transaction_id';
  const year = `${today.slice(0, 4)}-01-01`;
  let rows, count, scope;
  if (uncategorized) {
    // Every charge with no category, on any account the strip counts: all of them, not only this year's
    const where = kind === 'all' ? '' : ` AND ${mine}`;
    rows = db.prepare(`${TX}WHERE ${budgets.UNCATEGORIZED}${where}${order}`).all(...(kind === 'all' ? [] : [ids])).map(row);
    if (q) rows = rows.filter(matcher(q));
    count = rows.length; scope = 'uncategorized';
  } else if (q) {
    rows = db.prepare(`${TX}WHERE ${mine} AND date >= ?${order}`).all(ids, year).map(row).filter(matcher(q));
    count = rows.length; scope = 'search';
  } else {
    rows = db.prepare(`${TX}WHERE ${mine}${order} LIMIT ?`).all(ids, limit).map(row);
    count = Number(db.prepare(`SELECT count(*) AS n FROM tx_now WHERE ${mine} AND date >= ?`).get(ids, year).n);
    scope = 'year';
  }
  const shown = rows.slice(0, limit);
  return { kind, total, share: kind === 'all' ? null : share(total), n: accts.length, accounts: accts, transactions: shown, shown: shown.length, count, scope, year: today.slice(0, 4) };
}

// The picker's write: this charge only (tx_category_set), or every charge from its merchant (tx_merchant_rule).
// category null or '' clears this charge's one-time edit. A person's mistake throws with words and status 400; no
// such transaction is a 404.
export function setCategory(db, id, { category = null, every_from_merchant = false } = {}) {
  const t = db.prepare('SELECT transaction_id FROM tx_now WHERE transaction_id=?').get(String(id));
  if (!t) throw Object.assign(new Error('No such transaction.'), { status: 404 });
  const text = category == null || String(category).trim() === '' ? null : String(category).slice(0, 120);
  try {
    if (text && every_from_merchant === true) return { rule: true, ...budgets.txMerchantRule(db, t.transaction_id, text) };
    return { rule: false, ...budgets.txCategorySet(db, t.transaction_id, text) };
  } catch (err) {
    if (err instanceof TypeError || err instanceof ReferenceError || /SQLITE|database/i.test(`${err.code ?? ''} ${err.message}`)) throw err;
    if (err instanceof budgets.ResolveError && err.candidates.length) err.message = `${err.message}: ${err.candidates.map(c => `"${taxonomy.label(c)}"`).join(', ')}`;
    err.status = err.status ?? 400;
    throw err;
  }
}
