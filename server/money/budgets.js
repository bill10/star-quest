// Categories, merchant rules, merchant aliases, thresholds, "it's normal" rules and the budget math (docs/designs/money-v2.md,
// "Port map": Budget math; Categories, merchants, aliases; Resolving an alert). A port of Finnamon's finnamon/budgets.py
// (v0.58.0.1, 61b4cd7): find_account, threshold_set, detailed_category, category_set/clear/rules, tx_category_set,
// tx_merchant_rule, canonical_for, resolve_merchant, alias_set/list/remove, uncategorized, rule_kinds, normal,
// normal_remove, dismiss and undo (M6), and window, monthly_share, parse_anchor, budget_set, budget_remove, budget_list,
// overall, month_to_date, monthly_spent, suggest and _stream_period with the SQL strings SPEND, MATCH, RECURRING,
// STREAM_ENDED, ANY_BUDGET, ANY_MONTHLY and UNCATEGORIZED (M8). The SQL is Finnamon's, character for character, so an
// imported database's budgets and rules read the same in both apps; test/money-budgets.test.js checks the figures
// against Finnamon's own (test/fixtures/money/make-budgets.py). Messages that named Finnamon's CLI flags name what Vega
// and the Backpack call them instead.
//
// Every function is synchronous (node:sqlite) and throws Error with Finnamon's message for a person's mistake. A caller
// that writes runs it inside store.tx(), as Finnamon's CLI does with its connection.
import { closeMatches, ratio } from './difflib.js';
import { suppressibleKinds } from './detect.js';
import { alertGroup, nowLocal, parseAmount, setSetting, tx } from './store.js';
import * as taxonomy from './taxonomy.js';

export class ResolveError extends Error {
  constructor(text, candidates) {
    super(candidates.length ? `'${text}' matches ${candidates.length} categories` : `'${text}' matches no category`);
    this.name = 'ResolveError';
    this.text = text;
    this.candidates = candidates;
  }
}

export function resolveCategory(text) {
  const [code, cands] = taxonomy.resolve(text);
  if (code) return code;
  throw new ResolveError(text, cands.length ? cands : taxonomy.suggestions(text));
}

// The one resolution for a merchant rule and a one-charge edit: a detailed category. A group ("Travel") is refused with
// its members named, because picking one for the household would file charges where nobody chose.
export function detailedCategory(text, what) {
  const code = resolveCategory(text);
  if (Object.hasOwn(taxonomy.DETAILED, code)) {
    const opts = taxonomy.DETAILED[code].map(d => `"${taxonomy.label(`${code}_${d}`)}"`).join(', ');
    throw new Error(`${what} needs a detailed category, and '${text}' is a group: say which, ${opts}.`);
  }
  return code;
}

// tx_now's flow (migration 008): not a transfer between the household's own accounts, not a payment onto a linked card,
// not money in. The mortgage counts, once. KEEP IN STEP WITH Finnamon's budgets.py and detectors/rules/budget_pace.sql.
export const SPEND = "flow IN ('expense','refund','mortgage')";
export const MERCHANT = '(lower(:v) IN (lower(t.canonical), lower(t.display), lower(t.name)) OR lower(:l) IN (lower(t.canonical), lower(t.display), lower(t.name)))';
export const MATCH = "EXISTS (SELECT 1 FROM budget_selectors s WHERE s.budget_id = :bid AND ((s.kind = 'category' AND ((t.flow <> 'mortgage' AND s.value IN (t.category, t.category_primary)) "
  + "OR (t.flow = 'mortgage' AND s.value IN ('LOAN_PAYMENTS_MORTGAGE_PAYMENT', 'LOAN_PAYMENTS')))) "
  + `OR (s.kind = 'merchant' AND ${MERCHANT.replace(':v', 's.value').replace(':l', 'COALESCE(s.label, s.value)')})))`;
if (!MATCH.includes('s.budget_id = :bid')) throw new Error('MATCH must hold s.budget_id = :bid'); // Finnamon's import-time assert

// A stream that has ended, for the recurring table: Plaid says inactive, it is TOMBSTONED, or its last charge is older
// than its own interval plus a grace (monthly 45 days, annual 400). Alias `r`.
export const STREAM_ENDED = "(COALESCE(r.is_active, 1) = 0 OR COALESCE(r.status, '') = 'TOMBSTONED' OR (r.last_date IS NOT NULL AND r.last_date < date('now', '-' || "
  + "CASE upper(COALESCE(r.frequency, '')) WHEN 'WEEKLY' THEN 21 WHEN 'BIWEEKLY' THEN 28 WHEN 'SEMI_MONTHLY' THEN 30 WHEN 'MONTHLY' THEN 45 ELSE 400 END || ' days')))";

export const UNCATEGORIZED ="category IS NULL AND pending = 0 AND flow IN ('expense', 'refund', 'income')";
export const UNCATEGORIZED_SHOWN = 20; // merchants, and ids per merchant, in a reply; the count is always the whole

// --- budgets (Finnamon's budgets.py budget math) -----------------------------------------------------

// Python's round(x, n) on a float: the nearest, and on an exact tie the even one (toFixed takes the larger)
export function pyRound(x, n = 0) {
  x = Number(x);
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) return x;
  const exact = Math.abs(x).toFixed(100); // a double's exact decimal digits (all of them, for any amount of money)
  const dot = exact.indexOf('.'), rest = exact.slice(dot + 1 + n);
  if (/^50*$/.test(rest)) { // an exact tie: to the even digit
    const kept = exact.slice(0, dot + 1 + n).replace(/\.$/, '');
    const last = +kept.at(-1);
    const down = Number(kept), step = 10 ** -n;
    return Math.sign(x) * Number((last % 2 === 0 ? down : down + step).toFixed(n));
  }
  return Number(x.toFixed(n));
}
const r2 = x => pyRound(x, 2);
const num = x => Number(x ?? 0);

// A budget's period: its limit is per period, and spending counts over the window holding the day asked about
export const PERIODS = { monthly: 1, bimonthly: 2, quarterly: 3, yearly: 12 }; // months in one; each divides 12
export const PER = { monthly: 'month', bimonthly: '2 months', quarterly: 'quarter', yearly: 'year' };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const dayMs = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

// [first day, last day] of the period's window that holds asOf: windows start in the anchor month (null: January) and
// every PERIODS[period] months after it. detectors/rules/budget_pace.sql has the same arithmetic in SQL (KEEP IN STEP:
// test/money-budgets.test.js checks the two agree).
export function window(period, anchor, asOf) {
  const n = PERIODS[period];
  const mo = +asOf.slice(5, 7), m = +asOf.slice(0, 4) * 12 + mo - 1;
  const first = m - ((((mo - (anchor || 1)) % n) + n) % n);
  const after = first + n;
  const end = new Date(Date.UTC(Math.floor(after / 12), after % 12, 1) - 864e5);
  return [iso(Math.floor(first / 12), (first % 12) + 1, 1), iso(end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate())];
}

// What a budget is worth in one month: its limit over the months in its period (a $120 bill every 2 months is $60)
export const monthlyShare = b => b.limit / PERIODS[b.period];

// A month as 1-12, or its name ("March", "mar")
export function parseAnchor(text) {
  if (text == null || String(text).trim() === '') return null;
  const t = String(text).trim().toLowerCase();
  if (/^\d+$/.test(t) && +t >= 1 && +t <= 12) return +t;
  if (t.length >= 3) { const i = MONTHS.findIndex(m => m.startsWith(t)); if (i >= 0) return i + 1; }
  throw new Error(`anchor is the month a period starts in, 1-12 or its name (March), not '${text}'`);
}

// A budget's category text to its codes: one category, or a name that is several ("utilities"). A budget's own name
// that is no category is refused here, with what it might mean, rather than make a budget that counts nothing.
function budgetCodes(text, fromName) {
  const [code, cands] = taxonomy.resolve(text);
  if (code) return [code];
  const group = Object.hasOwn(taxonomy.GROUPS, text.trim().toLowerCase()) ? taxonomy.GROUPS[text.trim().toLowerCase()] : null;
  if (group) return group;
  const sug = cands.length ? cands : taxonomy.suggestions(text);
  if (!fromName) throw new ResolveError(text, sug);
  throw new Error(`'${text}' is not a category, so a budget by that name would count nothing. Say what it counts: categories `
    + `(one or several${sug.length ? `; maybe ${sug.slice(0, 6).map(catName).join(' or ')}${sug.length > 6 ? ', …' : ''}` : ''}) or merchants `
    + '(each merchant, e.g. for subscriptions or car insurance); money_categorize with action categories lists every category');
}

// A category as a person can type it back: its label, or the code when that label is shared ("Savings")
function catName(code) {
  const lab = taxonomy.label(code);
  return taxonomy.resolve(lab)[0] === code ? `"${lab}"` : code;
}

const key2 = (k, v) => `${k}\u0000${v}`;

// Categories and merchants given replace the budget's selectors; none given keeps an existing budget's (the limit edit,
// or re-adding a removed one) and a new one takes its name as the category. fixed null keeps what it was, except that a
// removed budget comes back not fixed. A merchant is any name the household sees for it (resolveMerchant: all its
// canonicals; a name with no charge is refused with suggestions); the reply carries how many past spending charges each
// one matches. period null keeps the budget's (a new one is monthly); the limit is per period. anchor null keeps the
// budget's when its period stays non-monthly; a monthly budget has none.
export function budgetSet(db, name, amount, { categories = null, merchants = null, fixed = null, period = null, anchor = null } = {}) {
  name = String(name ?? '').trim().toLowerCase();
  amount = positive(amount, 'limit');
  if (period != null) { period = String(period).trim().toLowerCase(); if (!Object.hasOwn(PERIODS, period)) throw new Error(`period is one of ${Object.keys(PERIODS).join(', ')}, not '${period}'`); }
  anchor = parseAnchor(anchor);
  categories = typeof categories === 'string' ? [categories] : [...(categories || [])];
  const dedup = new Map();
  for (const m of merchants || []) dedup.set(String(m).trim().toLowerCase(), String(m).trim()); // "Trashco" and "trashco" are one
  merchants = [...dedup.values()];
  let read = new Map(), keep = false;
  const bid = inTx(db, () => { // one write, read and all: a crash or a concurrent edit mid-way would leave a budget counting nothing
    const old = db.prepare('SELECT id, period, anchor FROM budgets WHERE name=?').get(name);
    period = period || (old ? old.period : 'monthly');
    if (period === 'monthly') {
      if (anchor != null) throw new Error('anchor sets where a bimonthly, quarterly or yearly period starts; a monthly budget starts on the 1st (give a period too)');
    } else if (anchor == null && old && old.period !== 'monthly') anchor = old.anchor;
    keep = !(categories.length || merchants.length) && !!old && !!db.prepare('SELECT 1 AS x FROM budget_selectors WHERE budget_id=?').get(old.id);
    const texts = keep ? [] : categories.length ? categories : merchants.length ? [] : [name];
    read = new Map(texts.map(t => [t, budgetCodes(t, !categories.length)]));
    const codes = [...new Set([...read.values()].flat())];
    const sel = [...codes.map(c => ['category', c, null]), ...merchants.flatMap(m => resolveMerchant(db, m).canonicals.map(c => ['merchant', c, m]))];
    db.prepare(
      'INSERT INTO budgets (name, category, monthly_limit, active, fixed, period, anchor) VALUES (?,?,?,1,?,?,?) '
      + 'ON CONFLICT(name) DO UPDATE SET category=CASE WHEN ? THEN category ELSE excluded.category END, monthly_limit=excluded.monthly_limit, '
      + 'fixed=CASE WHEN active=1 THEN COALESCE(?, fixed) ELSE excluded.fixed END, active=1, period=excluded.period, anchor=excluded.anchor')
      .run(name, codes.length ? codes[0] : '', amount, fixed ? 1 : 0, period, anchor ?? null, keep ? 1 : 0, fixed == null ? null : (fixed ? 1 : 0));
    const id = db.prepare('SELECT id FROM budgets WHERE name=?').get(name).id;
    if (!keep) {
      db.prepare('DELETE FROM budget_selectors WHERE budget_id=?').run(id);
      const ins = db.prepare('INSERT OR IGNORE INTO budget_selectors (budget_id, kind, value, label) VALUES (?,?,?,?)');
      for (const s of sel) ins.run(id, ...s);
    }
    return id;
  });
  const out = budgetRows(db, 'WHERE id=?', [bid])[0];
  // what it counts, in words, every time: a name read as a category ("utilities", "dining") is said to be a guess
  out.counts = [...out.categories.map(c => taxonomy.describe(c)), ...out.merchants.map(m => `merchant ${m}`)];
  const guesses = [...read].filter(([t, cs]) => cs.length > 1 || taxonomy.guessed(t, cs[0])).map(([t, cs]) => `'${t}' was read as ${cs.map(c => taxonomy.describe(c)).join(', ')}`);
  if (guesses.length) {
    out.guessed = guesses.join('; ') + (!categories.length ? " (from the budget's name)" : '')
      + '. If that is not what it should count, pick its categories or merchants';
  }
  if (!keep) { // another budget counting the same charges: both would alert on them
    const both = MATCH.replace(':bid', ':other');
    const selOf = id => db.prepare('SELECT kind, value FROM budget_selectors WHERE budget_id=?').all(id);
    const mineRows = selOf(bid), mine = new Set(mineRows.map(s => key2(s.kind, s.value)));
    const wide = new Set([...mine, ...mineRows.filter(s => s.kind === 'category').map(s => key2('category', taxonomy.primaryOf(s.value)))]); // groceries is inside a food-and-drink budget
    const overlaps = [];
    for (const o of db.prepare('SELECT id, name FROM budgets WHERE active=1 AND id<>? ORDER BY name').all(bid)) {
      const theirRows = selOf(o.id), theirs = new Set(theirRows.map(s => key2(s.kind, s.value)));
      const n = Number(db.prepare(`SELECT count(*) AS n FROM tx_now t WHERE pending=0 AND ${SPEND} AND ${MATCH} AND ${both}`).get({ bid, other: o.id }).n);
      const up = theirRows.filter(s => s.kind === 'category').map(s => key2('category', taxonomy.primaryOf(s.value)));
      if (n || [...wide].some(k => theirs.has(k)) || up.some(k => mine.has(k))) overlaps.push({ budget: o.name, charges: n }); // past charges in both, or the same selector before any charge
    }
    if (overlaps.length) {
      out.overlaps = overlaps;
      out.warning = `these charges are also in ${overlaps.map(o => `the ${o.budget} budget (${o.charges} past charges)`).join(', ')}`
        + ": each budget counts them and alerts on them; narrow one's categories or merchants if they should count once";
    }
  }
  if (merchants.length) {
    const one = MERCHANT.replace(':v', 's.value').replace(':l', 's.label');
    const q = db.prepare(`SELECT count(*) AS n FROM tx_now t WHERE pending=0 AND ${SPEND} AND EXISTS (SELECT 1 FROM budget_selectors s `
      + `WHERE s.budget_id=:bid AND s.kind='merchant' AND s.label=:l AND ${one})`);
    out.matches = Object.fromEntries(merchants.map(m => [m, Number(q.get({ bid, l: m }).n)]));
  }
  return out;
}

// Off, history kept (a later budgetSet by the same name brings it back)
export function budgetRemove(db, name) {
  return Number(db.prepare('UPDATE budgets SET active=0 WHERE name=?').run(String(name ?? '').trim().toLowerCase()).changes) > 0;
}

function budgetRows(db, where, args = []) {
  const sel = db.prepare('SELECT kind, value, label FROM budget_selectors WHERE budget_id=? ORDER BY rowid');
  return db.prepare(`SELECT id, name, category, monthly_limit, fixed, period, anchor FROM budgets ${where} ORDER BY name`).all(...args).map(b => {
    const s = sel.all(b.id);
    const cats = s.filter(x => x.kind === 'category').map(x => x.value);
    const merchants = [...new Set(s.filter(x => x.kind === 'merchant').map(x => x.label || x.value))]; // one name, maybe several canonicals
    return {
      id: Number(b.id), name: b.name, category: cats.length ? cats[0] : null, // the first, as before selectors
      categories: cats, merchants, covers: [...cats.map(c => taxonomy.label(c)), ...merchants], // covers: the line under a budget
      fixed: !!b.fixed, period: b.period, anchor: b.period === 'monthly' ? null : (b.anchor || 1),
      limit: b.monthly_limit, monthly_limit: b.monthly_limit, // monthly_limit: the limit per period, named before periods
    };
  });
}

export function budgetList(db, asOf = null) {
  asOf = asOf || nowLocal();
  const out = [];
  for (const b of budgetRows(db, 'WHERE active=1')) {
    const day = +asOf.slice(8, 10);
    const days = Number(db.prepare("SELECT CAST(strftime('%d', date(?, 'start of month', '+1 month', '-1 day')) AS INTEGER) AS d").get(asOf).d);
    const [start, end] = window(b.period, b.anchor, asOf);
    const [mtd, rec] = monthToDate(db, b.id, asOf, start);
    // a bill every few months or a year's lumpy spending: compared to its limit as it stands, never projected
    const pace = b.period === 'monthly' ? (b.fixed ? mtd : Math.max(mtd, rec + (mtd - rec) * days / day)) : mtd; // a refund never projects below what is spent
    // here: how far through its window asOf is, 0..1 (the chart's "you are here")
    const here = ((dayMs(asOf) - dayMs(start)) / 864e5 + 1) / ((dayMs(end) - dayMs(start)) / 864e5 + 1);
    out.push({
      ...b, spent: r2(mtd), recurring: r2(rec), day, pace: r2(pace),
      window_start: start, window_end: end, here: pyRound(here, 3), left: r2(b.limit - mtd), monthly_share: r2(monthlyShare(b)),
    });
  }
  return out;
}

// tx_now (migration 005): transactions with the alias and the category override resolved, mirrors excluded. A charge of
// one of Plaid's live monthly or annual streams (a bill, a subscription), or the mortgage, or its refund: pace counts it
// once, never projects it. Same merchant and within 25% of the stream's amount. KEEP IN STEP WITH budget_pace.sql.
export const RECURRING = "(t.flow = 'mortgage' OR EXISTS (SELECT 1 FROM recurring r WHERE r.direction = 'outflow' AND COALESCE(r.is_active, 1) = 1 "
  + "AND COALESCE(r.status, '') NOT IN ('TOMBSTONED', 'EARLY_DETECTION') AND r.frequency IN ('MONTHLY', 'ANNUALLY') "
  + 'AND (r.merchant_entity_id = t.merchant_entity_id OR lower(r.merchant_name) = lower(t.merchant_name) OR (r.description = t.name AND r.account_id = t.account_id)) '
  + 'AND (abs(abs(t.amount) - r.avg_amount) <= 0.25 * abs(r.avg_amount) OR abs(abs(t.amount) - r.last_amount) <= 0.25 * abs(r.last_amount))))';

// Any active budget's selectors: Overall counts a charge two budgets share once. Built from MATCH's own text, so a
// reworded MATCH must keep its scope clause (checked where MATCH is defined).
export const ANY_BUDGET = MATCH.replace('s.budget_id = :bid', 's.budget_id IN (SELECT id FROM budgets WHERE active = 1)');
export const ANY_MONTHLY = MATCH.replace('s.budget_id = :bid', "s.budget_id IN (SELECT id FROM budgets WHERE active = 1 AND period = 'monthly')");

// Overall, for this month: the spending monthly budgets count, each charge once, plus each other budget's window spending
// over the months in its period; the limit is each budget's monthly share summed. `over` names every budget over its own
// limit, so underspending in one can't hide another that is over. And how many transactions have no category at all.
export function overall(db, asOf = null) {
  asOf = asOf || nowLocal();
  const rows = budgetList(db, asOf);
  // a charge a monthly budget counts is this month's in full; the rest of a non-monthly budget's window is spread over its months
  let spent = num(db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM tx_now t WHERE pending=0 AND date >= date(:as_of, 'start of month') AND date <= date(:as_of) `
    + `AND ${SPEND} AND ${ANY_MONTHLY}`).get({ as_of: asOf }).s);
  const other = db.prepare(`SELECT COALESCE(SUM(amount),0) AS s FROM tx_now t WHERE pending=0 AND date >= :start AND date <= date(:as_of) `
    + `AND ${SPEND} AND ${MATCH} AND NOT ${ANY_MONTHLY}`);
  for (const b of rows) if (b.period !== 'monthly') spent += num(other.get({ as_of: asOf, bid: b.id, start: b.window_start }).s) / PERIODS[b.period];
  const limit = rows.reduce((s, b) => s + monthlyShare(b), 0);
  const n = Number(db.prepare(`SELECT count(*) AS n FROM tx_now WHERE ${UNCATEGORIZED}`).get().n);
  const over = rows.filter(b => b.spent > b.limit).map(b => ({ budget: b.name, spent: b.spent, limit: b.limit, period: b.period }));
  return { spent: r2(spent), limit: r2(limit), over, uncategorized: n };
}

// [spent from start (the month's first day unless given) to asOf, the part of it that is recurring charges]
export function monthToDate(db, budgetId, asOf, start = null) {
  const r = db.prepare(
    `SELECT COALESCE(SUM(amount),0) AS a, COALESCE(SUM(CASE WHEN ${RECURRING} THEN amount END),0) AS b FROM tx_now t `
    + "WHERE pending=0 AND date >= COALESCE(:start, date(:as_of, 'start of month')) AND date <= date(:as_of) "
    + `AND ${SPEND} AND ${MATCH}`).get({ as_of: asOf, bid: budgetId, start });
  return [num(r.a), num(r.b)];
}

// [["2026-05", spent, limit], ...] for the `months` calendar months ending with asOf's, oldest first; the last is month to
// date. limit is the one in effect at the month's end (budget_limit_history); a month before the budget's first recorded
// limit takes that first one.
export function monthlySpent(db, budgetId, months, asOf) {
  const rows = new Map(db.prepare(
    `SELECT strftime('%Y-%m', date) AS ym, SUM(amount) AS s FROM tx_now t WHERE pending=0 AND date >= date(:as_of, 'start of month', :back) AND date <= date(:as_of) `
    + `AND ${SPEND} AND ${MATCH} GROUP BY 1`).all({ as_of: asOf, bid: budgetId, back: `-${months - 1} months` }).map(r => [r.ym, r.s]));
  const hist = 'SELECT monthly_limit FROM budget_limit_history WHERE budget_id = :bid';
  const yms = db.prepare("WITH RECURSIVE m(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM m WHERE i < :n), "
    + "y(ym) AS (SELECT strftime('%Y-%m', date(:as_of, 'start of month', '-'||(:n - i)||' months')) FROM m) "
    + `SELECT ym, COALESCE((${hist} AND effective_from < date(ym||'-01', '+1 month') ORDER BY effective_from DESC, rowid DESC LIMIT 1), `
    + `(${hist} ORDER BY effective_from, rowid LIMIT 1), (SELECT monthly_limit FROM budgets WHERE id = :bid)) AS lim FROM y`).all({ as_of: asOf, n: months - 1, bid: budgetId });
  return yms.map(r => [r.ym, r2(num(rows.get(r.ym))), num(r.lim)]);
}

// A payment paired with the mortgage loan is the mortgage in suggest, as MATCH counts it, whatever Plaid filed it under
const SUGGEST_CAT = "CASE WHEN flow = 'mortgage' THEN 'LOAN_PAYMENTS_MORTGAGE_PAYMENT' ELSE category END";
const SUGGEST_PRIM = "CASE WHEN flow = 'mortgage' THEN 'LOAN_PAYMENTS' ELSE category_primary END";

// The numbers to reason over when suggesting limits: per-category monthly spend, spread, top merchants, fixed vs variable
export function suggest(db, months = 6, asOf = null, includeEnded = false) {
  asOf = asOf || nowLocal();
  const back = `-${months} months`;
  const rows = db.prepare(
    `SELECT strftime('%Y-%m', date) ym, ${SUGGEST_CAT} cat, ${SUGGEST_PRIM} prim, round(sum(amount),2) spent `
    + "FROM tx_now WHERE pending=0 AND amount>0 AND date >= date(?,'start of month', ?) AND date < date(?,'start of month') "
    + `AND ${SPEND} GROUP BY ym, cat ORDER BY cat, ym`).all(asOf, back, asOf);
  const byCat = new Map();
  for (const r of rows) {
    const k = r.cat || 'UNCATEGORIZED';
    if (!byCat.has(k)) byCat.set(k, { category: r.cat, primary: r.prim, months: {} });
    byCat.get(k).months[r.ym] = r.spent;
  }
  const y = +asOf.slice(0, 4), mo = +asOf.slice(5, 7);
  const win = [];
  for (let i = 1; i <= months; i++) { const t = y * 12 + mo - 1 - i; win.push(`${String(Math.floor(t / 12)).padStart(4, '0')}-${String((t % 12) + 1).padStart(2, '0')}`); } // the complete months, newest first
  const topQ = db.prepare( // the same relation and category as the totals, or a category's merchants would not add up to it
    'SELECT display m, round(sum(amount)) s FROM tx_now '
    + `WHERE pending=0 AND amount>0 AND ${SPEND} AND ${SUGGEST_CAT} = ? AND date >= date(?,'start of month', ?) AND date < date(?,'start of month') GROUP BY m ORDER BY s DESC LIMIT 3`);
  const out = [];
  for (const c of byCat.values()) {
    const vals = win.map(m => c.months[m] ?? 0).sort((a, b) => a - b); // a month with no spending is a zero: one $642 flight in six months is a $0 median
    const n = Object.keys(c.months).length, k = vals.length;
    const med = k % 2 ? vals[(k - 1) / 2] : (vals[k / 2 - 1] + vals[k / 2]) / 2;
    const top = topQ.all(c.category, asOf, back, asOf);
    out.push({
      ...c, months_seen: n, min: vals[0], max: vals[k - 1], median: r2(med),
      variance_ratio: med ? r2((vals[k - 1] - vals[0]) / med) : null,
      top_merchants: top.map(t => ({ merchant: t.m, total: t.s })),
    });
  }
  out.sort((a, b) => b.median - a.median);
  const recurring = db.prepare('SELECT COALESCE(merchant_name, description) m, last_amount, frequency, last_date, predicted_next_date FROM recurring r JOIN accounts a ON a.account_id=r.account_id '
    + "AND a.mirror_of IS NULL WHERE direction='outflow' AND status<>'EARLY_DETECTION'"
    + (includeEnded ? '' : ` AND NOT ${STREAM_ENDED}`) + ' ORDER BY last_amount DESC').all();
  const low = db.prepare('SELECT a.name, a.mask, min(b.available) lo FROM balances b JOIN accounts a ON a.account_id=b.account_id '
    + "WHERE a.type='depository' AND a.mirror_of IS NULL AND b.as_of >= datetime(?, ?) GROUP BY a.account_id").all(asOf, back);
  return {
    months, as_of: asOf, categories: out,
    recurring: recurring.map(r => ({ merchant: r.m, amount: r.last_amount, frequency: r.frequency, ...streamPeriod(r.frequency, r.last_date, r.predicted_next_date) })),
    lowest_balances: low.map(r => ({ account: r.name, mask: r.mask, lowest_available: r.lo })),
    existing_budgets: budgetList(db, asOf),
  };
}

// Frequencies a monthly budget fits badly, as a budget's period. Plaid names only ANNUALLY of these; a bill every 2 or 3
// months comes as UNKNOWN, so its gap from the last bill to the predicted next one decides (GAP_PERIODS, in months)
const STREAM_PERIODS = { BIMONTHLY: 'bimonthly', QUARTERLY: 'quarterly', ANNUALLY: 'yearly' };
const GAP_PERIODS = { 2: 'bimonthly', 3: 'quarterly' };

// A stream billed every few months: the period its budget should have, anchored on the month of its last bill
export function streamPeriod(frequency, lastDate, nextDate = null) {
  const f = String(frequency || '').toUpperCase();
  let period = Object.hasOwn(STREAM_PERIODS, f) ? STREAM_PERIODS[f] : null;
  if (!period && f === 'UNKNOWN' && lastDate && nextDate) {
    const gap = pyRound((dayMs(String(nextDate).slice(0, 10)) - dayMs(String(lastDate).slice(0, 10))) / 864e5 / 30.44);
    period = GAP_PERIODS[gap] ?? null;
  }
  if (!period) return {};
  return { period, anchor: lastDate ? +String(lastDate).slice(5, 7) : null };
}

const marks = n => Array(n).fill('?').join(',');

// Finnamon's `with store.tx(conn)` inside a function its CLI calls in autocommit. A caller (Vega's tools) may already
// hold the transaction, which then covers this too: SQLite has no nested BEGIN. isTransaction is Node 22.16+.
function inTx(db, fn) {
  if (db.isTransaction === true) return fn();
  if (db.isTransaction === false) return tx(db, fn);
  try { return tx(db, fn); } catch (err) { if (/within a transaction/.test(err.message)) return fn(); throw err; }
}

// --- accounts and thresholds -------------------------------------------------------------------

export function findAccount(db, text) {
  const t = String(text ?? '').trim();
  const rows = db.prepare('SELECT account_id, name, mask, type FROM accounts WHERE mirror_of IS NULL AND (account_id=? OR mask=? OR lower(name) LIKE ?)')
    .all(t, t.replace(/^\.+/, ''), `%${t.toLowerCase()}%`);
  if (!rows.length) { // the name the person says ("Chase Checking") is often not the bank's ("Total Checking"): the closest, or every one
    const every = db.prepare('SELECT name, mask, type FROM accounts WHERE mirror_of IS NULL ORDER BY name').all();
    const ws = new Set(t.toLowerCase().split(/\s+/).filter(Boolean));
    const score = r => [[...new Set(r.name.toLowerCase().split(/\s+/))].filter(w => ws.has(w)).length, ratio(t.toLowerCase(), r.name.toLowerCase())];
    const near = every.map(r => [r, score(r)]).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).map(x => x[0]);
    throw new Error(`'${text}' matches no account; ` + (near.length ? `the closest: ${near.slice(0, 5).map(r => `"${r.name}" …${r.mask} (${r.type})`).join(', ')}. Name one of them, or its last four digits`
      : 'there are no accounts yet'));
  }
  if (rows.length !== 1) throw new Error(`'${text}' matches ${rows.length} accounts: ${rows.map(r => `${r.name} …${r.mask}`).join(', ')}. Name one of them, or its last four digits`);
  return rows[0];
}

export function thresholdSet(db, accountText, amount) {
  const a = findAccount(db, accountText);
  if (a.type !== 'depository') { // low_balance.sql reads depository balances only: a card's or a brokerage's line could never fire
    throw new Error(`${a.name} …${a.mask} is a ${a.type} account; a low-balance alert watches the cash in a checking or savings `
      + 'account, so a threshold here would never fire. Name a checking or savings account');
  }
  const v = parseAmount(amount, 'a threshold');
  setSetting(db, 'low_balance_threshold', v, a.account_id);
  return { account: a.name, mask: a.mask, threshold: v };
}

// --- categories --------------------------------------------------------------------------------

// A merchant rule; m is the merchant already resolved (from a transaction: its own canonical, never a name lookup)
export function categorySet(db, merchant, categoryText, m = null) {
  const code = detailedCategory(categoryText, 'a merchant override');
  m = m || resolveMerchant(db, merchant);
  const up = db.prepare('INSERT INTO category_override (canonical, pfc_primary, pfc_detailed) VALUES (?,?,?) '
    + "ON CONFLICT(canonical) DO UPDATE SET pfc_primary=excluded.pfc_primary, pfc_detailed=excluded.pfc_detailed, created_at=datetime('now','localtime')");
  for (const c of m.canonicals) up.run(c, taxonomy.primaryOf(code), code);
  const out = { merchant, ...covers(m), category: code };
  const pinned = Number(db.prepare(`SELECT count(*) AS n FROM tx_category_override x JOIN tx_now t USING (transaction_id) WHERE t.canonical IN (${marks(m.canonicals.length)})`)
    .get(...m.canonicals).n);
  if (pinned) out.one_time_edits_kept = pinned; // a one-time edit beats the rule, so those charges keep their own category
  return out;
}

// Delete a merchant's rule so its charges fall back to the bank's category; one-time edits stay
export function categoryClear(db, merchant) {
  let canonicals, err = null;
  try { canonicals = resolveMerchant(db, merchant).canonicals; } catch (e) { canonicals = []; err = e; }
  // and the rule's own key: a rule written as typed before names were resolved, or whose merchant has no charges left
  const keys = db.prepare('SELECT canonical FROM category_override WHERE canonical=? COLLATE NOCASE').all(String(merchant).trim()).map(r => r.canonical);
  if (err && !keys.length && /several merchants/.test(err.message)) throw err;
  canonicals = [...new Set([...canonicals, ...keys])];
  const removed = canonicals.length ? db.prepare(`SELECT pfc_detailed FROM category_override WHERE canonical IN (${marks(canonicals.length)})`).all(...canonicals).map(r => r.pfc_detailed) : [];
  if (removed.length) db.prepare(`DELETE FROM category_override WHERE canonical IN (${marks(canonicals.length)})`).run(...canonicals);
  return {
    merchant, canonical: canonicals.length ? canonicals[0] : String(merchant).trim(), cleared: !!removed.length, removed_category: removed[0] ?? null,
    ...(removed.length ? {} : { note: 'no rule for this merchant (the rules are listed with what: "rules")' }),
  };
}

// Every merchant rule (with the charges it covers today) and every one-time edit
export function categoryRules(db) {
  const rules = db.prepare(
    'SELECT o.canonical, (SELECT max(display) FROM tx_now t WHERE t.canonical=o.canonical) AS display, o.pfc_detailed AS category, o.created_at, '
    + '(SELECT count(*) FROM tx_now t WHERE t.canonical=o.canonical) AS charges FROM category_override o ORDER BY o.canonical').all();
  const edits = db.prepare(
    'SELECT x.transaction_id, t.date, t.amount, t.display, x.pfc_detailed AS category, x.created_at FROM tx_category_override x '
    + 'LEFT JOIN tx_now t USING (transaction_id) ORDER BY x.created_at, x.transaction_id').all();
  return { rules: rules.map(r => ({ ...r })), one_time_edits: edits.map(r => ({ ...r })) };
}

// A one-time edit: this one transaction only, ahead of the merchant rule. categoryText null clears it.
export function txCategorySet(db, transactionId, categoryText) {
  const t = db.prepare('SELECT transaction_id, date, amount, display, pending FROM tx_now WHERE transaction_id=?').get(String(transactionId).trim());
  if (!t) throw new Error(`no transaction '${transactionId}' (ids are the ones money_transactions shows)`);
  let n = 0, code = null;
  if (categoryText == null) {
    n = Number(db.prepare('DELETE FROM tx_category_override WHERE transaction_id=?').run(t.transaction_id).changes);
  } else {
    code = detailedCategory(categoryText, 'a transaction override');
    db.prepare('INSERT INTO tx_category_override (transaction_id, pfc_primary, pfc_detailed) VALUES (?,?,?) '
      + "ON CONFLICT(transaction_id) DO UPDATE SET pfc_primary=excluded.pfc_primary, pfc_detailed=excluded.pfc_detailed, created_at=datetime('now','localtime')")
      .run(t.transaction_id, taxonomy.primaryOf(code), code);
  }
  const now = db.prepare('SELECT category FROM tx_now WHERE transaction_id=?').get(t.transaction_id).category;
  const out = { transaction_id: t.transaction_id, date: t.date, amount: t.amount, merchant: t.display, category: now };
  if (categoryText == null) out.cleared = !!n;
  else if (t.pending) out.note = 'pending: the edit follows it when the bank posts it, unless the bank posts it as an unrelated new transaction';
  return out;
}

// "Every charge from this merchant", picked from one transaction: the rule on that charge's own merchant, and that
// charge's one-time edit, if it had one, goes so the charge picked follows the rule too
export function txMerchantRule(db, transactionId, categoryText) {
  const t = db.prepare('SELECT transaction_id, canonical, display FROM tx_now WHERE transaction_id=?').get(String(transactionId).trim());
  if (!t) throw new Error(`no transaction '${transactionId}' (ids are the ones money_transactions shows)`);
  const n = Number(db.prepare('SELECT count(*) AS n FROM tx_now WHERE canonical=?').get(t.canonical).n);
  const out = inTx(db, () => { // a refused category leaves the edit where it was
    db.prepare('DELETE FROM tx_category_override WHERE transaction_id=?').run(t.transaction_id);
    return categorySet(db, t.display, categoryText, { canonicals: [t.canonical], display: t.display, charges: n });
  });
  return { ...out, transaction_id: t.transaction_id };
}

// Transactions with no category, by merchant (one rule each covers them all) with their ids (for one charge at a time)
// transactionIds (Finnamon's transaction_ids): only those, as one JSON parameter, so an import of years of rows never
// meets SQLite's limit on bound variables; [] is none
export function uncategorized(db, transactionIds = null) {
  if (Array.isArray(transactionIds) && !transactionIds.length) return { uncategorized: 0, merchants: [] };
  const only = transactionIds ? ' AND transaction_id IN (SELECT value FROM json_each(?))' : '';
  const rows = db.prepare(`SELECT display, count(*) n, round(sum(amount), 2) total, group_concat(transaction_id) ids FROM tx_now WHERE ${UNCATEGORIZED}${only} `
    + 'GROUP BY lower(display) ORDER BY n DESC, display').all(...(transactionIds ? [JSON.stringify(transactionIds)] : []));
  return {
    uncategorized: rows.reduce((s, r) => s + Number(r.n), 0),
    merchants: rows.slice(0, UNCATEGORIZED_SHOWN).map(r => ({ merchant: r.display, charges: Number(r.n), total: r.total, transaction_ids: String(r.ids).split(',').slice(0, UNCATEGORIZED_SHOWN) })),
  };
}

// --- merchants ---------------------------------------------------------------------------------

// What the prelude will compute for this merchant: entity id if Plaid knows it, else the name as typed
export function canonicalFor(db, merchant) {
  const m = String(merchant).trim();
  let r = db.prepare('SELECT merchant_entity_id AS c FROM transactions WHERE merchant_entity_id IS NOT NULL AND lower(merchant_name)=lower(?) LIMIT 1').get(m);
  if (r) return r.c;
  r = db.prepare('SELECT canonical AS c FROM merchant_alias WHERE lower(name)=lower(?)').get(m);
  // a raw bank string that a pattern alias covers (the longest pattern, as the prelude picks it)
  if (!r) r = db.prepare("SELECT canonical AS c FROM merchant_alias WHERE instr(name, '%') > 0 AND ? LIKE name ORDER BY length(name) DESC, name LIMIT 1").get(m);
  return r ? r.c : m;
}

// Any name the household sees for a merchant, exact and case-insensitive, to the canonical(s) the detectors key on.
// Several canonicals under one display name are one merchant; several display names is ambiguous and refused with the
// candidates; no charge is refused with suggestions, so a rule is never written that covers nothing.
export function resolveMerchant(db, text) {
  const t = String(text ?? '').trim();
  if (!t) throw new Error('a merchant name is empty');
  if (t.startsWith('mch_')) {
    const n = Number(db.prepare('SELECT count(*) AS n FROM tx_now WHERE canonical=?').get(t).n);
    return { canonicals: [t], display: t, charges: n };
  }
  const q = w => `SELECT canonical, max(display) AS display, count(*) AS n FROM tx_now WHERE ${w} GROUP BY canonical ORDER BY n DESC, canonical`;
  // the name as the household sees it first, so "Shell" is Plaid's Shell even where another merchant's raw text is SHELL
  let rows = db.prepare(q('lower(?) IN (lower(display), lower(canonical))')).all(t);
  if (!rows.length) rows = db.prepare(q('lower(?) IN (lower(merchant_name), lower(name)) OR alias_canonical IN (SELECT canonical FROM merchant_alias WHERE lower(name)=lower(?))')).all(t, t);
  if (!rows.length) {
    const sug = suggestMerchants(db, t);
    throw new Error(`0 charges match '${t}'` + (sug.length ? `; did you mean ${sug.join(' or ')}?` : '; no merchant by that name')
      + ' (a merchant is named as its charges show it: money_transactions shows them)');
  }
  if (new Set(rows.map(r => String(r.display).toLowerCase())).size > 1) {
    throw new Error(`'${t}' matches several merchants: ${rows.map(r => `${r.display} (${r.n} charges)`).join('; ')}. Name one of them`);
  }
  return { canonicals: rows.map(r => r.canonical), display: rows[0].display, charges: rows.reduce((s, r) => s + Number(r.n), 0) };
}

// Display names a partial or misspelled name probably meant: containing it first, then close spellings
function suggestMerchants(db, t, limit = 3) {
  const rows = db.prepare("SELECT display, lower(display) AS a, lower(COALESCE(merchant_name, '')) AS b, lower(name) AS c, count(*) AS n FROM tx_now "
    + 'WHERE display IS NOT NULL GROUP BY 1, 2, 3, 4 ORDER BY n DESC').all();
  const low = t.toLowerCase();
  const hits = rows.filter(r => [r.a, r.b, r.c].some(h => h != null && h.includes(low))).map(r => r.display);
  const spelled = {};
  for (const r of rows) for (const h of [r.a, r.b, r.c]) if (h) spelled[h] = r.display;
  hits.push(...closeMatches(low, Object.keys(spelled), limit, 0.6).map(m => spelled[m]));
  return [...new Set(hits)].slice(0, limit);
}

// What a merchant rule covers, for the reply: the canonical (all of them when there are several) and today's charges
const covers = m => ({ canonical: m.canonicals[0], ...(m.canonicals.length > 1 ? { canonicals: m.canonicals } : {}), charges: m.charges });

export const PATTERN_MIN_LITERAL = 3; // "%" alone would alias every transaction

// A raw bank string, or a pattern of one (a % anywhere: % any run of characters, then _ one; SQLite LIKE). Every match
// becomes one merchant, so the reply carries how many past transactions it covers.
export function aliasSet(db, rawName, canonical) {
  rawName = String(rawName ?? '').trim();
  canonical = String(canonical ?? '');
  if (rawName.includes('%') && rawName.replace(/[%_\s]/g, '').length < PATTERN_MIN_LITERAL) {
    throw new Error(`a pattern alias needs at least ${PATTERN_MIN_LITERAL} literal characters besides %, _ and spaces, or it would alias everything`);
  }
  if (!rawName || !canonical.trim()) throw new Error('an alias needs a raw name and a canonical');
  const [n, distinct] = aliasMatches(db, rawName);
  if (!n) { // a typo would sit there matching nothing, with no way to see it
    const sug = suggestRaw(db, rawName.replace(/%/g, '').replace(/_/g, ' '));
    throw new Error(`'${rawName}' matches no transaction's bank text` + (sug.length ? `; did you mean ${sug.map(x => `'${x}'`).join(' or ')}?` : '')
      + ' (an alias names the raw bank text exactly, or a pattern of it with %: money_transactions shows each charge\'s bank text)');
  }
  db.prepare("INSERT INTO merchant_alias (name, canonical) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET canonical=excluded.canonical, created_at=datetime('now','localtime')")
    .run(rawName, canonical.trim());
  return { name: rawName, canonical: canonical.trim(), matches: n, distinct_names: distinct };
}

// [transactions, distinct raw names] an alias name covers: the exact text, or a pattern's LIKE
function aliasMatches(db, name) {
  const r = db.prepare("SELECT count(*) AS n, count(DISTINCT name) AS d FROM transactions WHERE name = ? OR (instr(?, '%') > 0 AND name LIKE ?)").get(name, name, name);
  return [Number(r.n), Number(r.d)];
}

// Raw bank texts a mistyped alias probably meant: containing it first, then close spellings
function suggestRaw(db, t, limit = 3) {
  const names = db.prepare('SELECT name FROM transactions WHERE name IS NOT NULL GROUP BY name ORDER BY count(*) DESC').all().map(r => r.name);
  const low = t.toLowerCase().trim();
  const hits = names.filter(x => low && x.toLowerCase().includes(low));
  const byLow = {};
  for (const x of names) byLow[x.toLowerCase()] = x;
  hits.push(...closeMatches(low, Object.keys(byLow), limit, 0.6).map(m => byLow[m]));
  return [...new Set(hits)].slice(0, limit);
}

// Every alias with the transactions it covers today
export function aliasList(db) {
  return db.prepare('SELECT name, canonical, created_at FROM merchant_alias ORDER BY canonical, name').all().map(r => {
    const [n, distinct] = aliasMatches(db, r.name);
    return { name: r.name, canonical: r.canonical, pattern: r.name.includes('%'), matches: n, distinct_names: distinct, created_at: r.created_at };
  });
}

// Delete one alias by its name (the raw text or pattern, as aliasList shows it); its charges go back to their own names.
// The reply says what was keyed on the alias's name and stops covering those charges (budgets, categories, rules).
export function aliasRemove(db, name) {
  const nm = String(name ?? '').trim();
  const r = db.prepare('SELECT name, canonical FROM merchant_alias WHERE name=?').get(nm) || db.prepare('SELECT name, canonical FROM merchant_alias WHERE name=? COLLATE NOCASE').get(nm);
  if (!r) {
    const names = db.prepare('SELECT name FROM merchant_alias WHERE canonical=? COLLATE NOCASE').all(nm).map(x => x.name);
    throw new Error(`no alias named '${nm}'` + (names.length ? `; '${nm}' is the merchant of ${names.map(x => `'${x}'`).join(', ')}: remove those by name` : ' (list them to see their names)'));
  }
  const ids = db.prepare("SELECT transaction_id FROM transactions WHERE name = ? OR (instr(?, '%') > 0 AND name LIKE ?)").all(r.name, r.name, r.name).map(x => x.transaction_id);
  const idsJson = JSON.stringify(ids);
  const sel = 'SELECT value FROM json_each(:ids)';
  const state = () => {
    const rows = new Map(db.prepare(`SELECT transaction_id, canonical, category, account_id FROM tx_now WHERE transaction_id IN (${sel})`).all({ ids: idsJson })
      .map(x => [x.transaction_id, [x.canonical, x.category, x.account_id]]));
    const counted = new Map(db.prepare('SELECT id, name FROM budgets WHERE active=1').all().map(b => [b.name, new Set(
      db.prepare(`SELECT transaction_id FROM tx_now t WHERE transaction_id IN (${sel}) AND pending=0 AND ${SPEND} AND ${MATCH}`).all({ ids: idsJson, bid: b.id }).map(x => x.transaction_id))]));
    return [rows, counted];
  };
  const [before, countedBefore, after, countedAfter] = inTx(db, () => {
    const b = state();
    db.prepare('DELETE FROM merchant_alias WHERE name=?').run(r.name);
    return [...b, ...state()];
  });
  const out = { removed: { name: r.name, canonical: r.canonical }, matches: ids.length };
  const renamed = [...before].filter(([t]) => after.has(t) && after.get(t)[0] !== before.get(t)[0]).map(([t]) => ({ c: before.get(t)[0], a: before.get(t)[2] }));
  const keyed = Object.fromEntries([
    ['budgets', [...countedBefore].filter(([n, got]) => [...got].some(t => !(countedAfter.get(n) ?? new Set()).has(t))).map(([n]) => n).sort()],
    ['charges_recategorized', [...before].filter(([t]) => after.has(t) && after.get(t)[1] !== before.get(t)[1]).length],
    ['suppressions', Number(db.prepare("SELECT count(DISTINCT s.id) AS n FROM suppressions s JOIN json_each(?) r ON s.canonical = json_extract(r.value, '$.c') "
      + "AND (s.account_id IS NULL OR s.account_id = json_extract(r.value, '$.a')) AND COALESCE(s.kind, '') <> 'anomaly:recurring_changed'").get(JSON.stringify(renamed)).n)],
  ].filter(([, v]) => (Array.isArray(v) ? v.length : v)));
  if (Object.keys(keyed).length) {
    out.still_keyed_on_it = keyed;
    out.warning = `'${r.canonical}' no longer names those charges, so what was set up under that name stops covering them: `
      + Object.entries(keyed).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join('; ')
      + '. Set them again under the charges\' own name, or add the alias back';
  }
  return out;
}

// --- "it's normal", dismiss and undo -------------------------------------------------------------

// budgets.rule_kinds: the alert kinds a suppression can quiet: the detectors that read the prelude's `suppressed`
// (computed from the copied detector files, as Finnamon does), and recurring_changed and recurring_price (by their stream)
export function ruleKinds() {
  return [...new Set([...suppressibleKinds(), 'anomaly:recurring_changed', 'recurring_price'])].sort();
}

// "It's normal" on an alert no rule can quiet: it resolves that alert, writes no rule, and says what happens next.
// Finnamon's words, with its CLI commands swapped for what Vega can do.
const NO_RULE_NOTES = {
  low_balance: p => `Resolved for this dip; it alerts again once ${p.account} has gone back above $${Math.round(p.threshold).toLocaleString('en-US')} and drops under it again. `
    + 'To alert at a lower balance, set its low_balance_threshold with money_lines.',
  budget_pace: p => `Resolved for this month; the ${p.budget} budget alerts again once spending reaches the limit, or next month.`,
  'budget_pace:over': p => `Resolved for this month; the ${p.budget} budget is over its limit and alerts again next month if it goes over again.`,
  'budget_pace:over_period': p => `Resolved until ${p.window_end}; the ${p.budget} budget is over its limit for this period and alerts again in the next one if it goes over again.`,
  'budget_pace:used': p => `Resolved; the ${p.budget} budget alerts again at its next mark (75%, then 100% of the year's limit).`,
  'budget_pace:missing': p => `Resolved; the ${p.budget} budget alerts again if a later period goes by with no charge either.`,
  sync_health: p => `Resolved; it alerts again if ${p.institution}'s problem changes, or if it syncs and then breaks again. If the bank wants a new login, reconnect it from the Backpack's Financial accounts.`,
};
function noRuleNote(kind, p) {
  try {
    if (kind === 'budget_pace' && ['over', 'used', 'missing'].includes(p.state)) kind = `${kind}:${p.state === 'over' && (p.period ?? 'monthly') !== 'monthly' ? 'over_period' : p.state}`;
    const f = NO_RULE_NOTES[kind];
    const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => v != null));
    const need = { low_balance: ['account', 'threshold'], sync_health: ['institution'], 'budget_pace:over_period': ['budget', 'window_end'] }[kind] ?? ['budget'];
    if (!f || need.some(k => clean[k] == null)) throw new Error('no note');
    return f(clean);
  } catch { return 'Resolved; no rule applies to this kind of alert, so the next one still alerts.'; }
}

function positive(amount, what) {
  let v;
  try { v = parseAmount(amount, what); } catch { throw new Error(`${what} must be a number of dollars, like 1200 or $1,200`); }
  if (!Number.isFinite(v) || v <= 0) throw new Error(`${what} must be a positive amount`);
  return v;
}

// A structured suppression. With alertId, defaults are taken from that alert's payload. A rule with no kind covers
// every detector but recurring_changed; that one needs its kind, and from an alert is scoped to its stream. An alert of
// a kind no rule can quiet (low balance, budget, sync health) is resolved with no rule and a note on what comes next.
export function normal(db, { canonical = null, kind = null, account = null, maxAmount = null, note = null, alertId = null } = {}) {
  let streamId = null;
  let accountId = account ? findAccount(db, account).account_id : null;
  if (maxAmount != null) maxAmount = positive(maxAmount, 'max amount');
  if (kind) {
    const kinds = ruleKinds();
    kind = kinds.includes(kind) ? kind : kinds.includes(`anomaly:${kind}`) ? `anomaly:${kind}` : null;
    if (!kind) throw new Error(`no alert kind a rule can quiet is called that; the kinds are: ${kinds.join(', ')}`);
  }
  const m = canonical ? resolveMerchant(db, canonical) : null;
  let canonicals = m ? m.canonicals : [];
  if (m && kind === 'anomaly:recurring_changed') { // that detector keys on the stream's own name, with no alias step
    const t = String(canonical).trim(), mk = marks(canonicals.length);
    canonicals = [...new Set([...canonicals, ...db.prepare(
      'SELECT DISTINCT COALESCE(r.merchant_entity_id, r.merchant_name, r.description) AS c FROM recurring r WHERE lower(?) IN (lower(r.merchant_name), lower(r.description)) '
      + `OR r.merchant_entity_id IN (${mk}) OR EXISTS (SELECT 1 FROM tx_now t WHERE t.canonical IN (${mk}) `
      + 'AND lower(COALESCE(r.merchant_name, r.description)) IN (lower(t.merchant_name), lower(t.name)))').all(t, ...canonicals, ...canonicals).map(r => r.c)])];
  }
  if (alertId && !canonical) {
    const a = db.prepare('SELECT kind, key, payload_json, transaction_id, account_id, resolved_at FROM alerts WHERE id=?').get(alertId);
    if (!a) throw new Error(`no alert ${alertId}`);
    if (a.resolved_at) throw new Error(`alert ${alertId} is already resolved; undo it first to change how`); // a second rule would outlive the undo
    const p = JSON.parse(a.payload_json);
    if (!ruleKinds().includes(a.kind) && !kind) {
      resolve(db, alertId, 'normal', null); // Undo reopens it like any other
      return { id: null, alert_id: alertId, kind: a.kind, rule: null, next: noRuleNote(a.kind, p) };
    }
    let found = null;
    if (a.transaction_id) { // the same expression the prelude uses, so the suppression matches what the detectors see
      const r = db.prepare('SELECT canonical FROM tx_now WHERE transaction_id=?').get(a.transaction_id);
      found = r ? r.canonical : null;
    }
    found = found || p.merchant || p.name || null;
    kind = kind || a.kind;
    if (kind === 'anomaly:recurring_changed' && a.kind === kind) { // "I cancelled it" acknowledges this stream, not the merchant
      streamId = a.key.replace(/^anom:rec:/, '').replace(/:[^:]*$/, ''); // anom:rec:<stream_id>:<YYYY-MM>
      const r = db.prepare('SELECT COALESCE(merchant_entity_id, merchant_name, description) AS c FROM recurring WHERE stream_id=?').get(streamId);
      found = (r && r.c) || found;
      accountId = accountId || a.account_id;
    }
    if (kind === 'recurring_price' && a.kind === kind) { // this subscription's new price, not every price at the merchant
      streamId = p.stream_id ?? null;
      accountId = accountId || a.account_id;
      maxAmount = maxAmount != null ? maxAmount : p.amount ?? null;
    }
    if (kind === 'duplicate_charge') { // this charge twice is fine, not every duplicate at the merchant
      accountId = accountId || a.account_id;
      maxAmount = maxAmount != null ? maxAmount : p.amount ?? null;
    }
    if (found && !streamId && !String(found).startsWith('mch_')) found = canonicalFor(db, found);
    canonicals = found ? [found] : [];
  }
  if (!(canonicals.length || accountId || (kind && maxAmount != null))) {
    throw new Error('a suppression needs a merchant, an account, or a kind with a max amount; an unscoped one would silence every detector');
  }
  if (alertId && canonicals.length > 1) throw new Error(`'${canonical}' is several merchant ids (${canonicals.join(', ')}); with an alert, name one of them`);
  const ins = db.prepare('INSERT INTO suppressions (kind, canonical, account_id, max_amount, note, stream_id) VALUES (?,?,?,?,?,?)');
  const ids = (canonicals.length ? canonicals : [null]).map(c => Number(ins.run(kind, c, accountId, maxAmount, note, streamId).lastInsertRowid));
  if (alertId) resolve(db, alertId, 'normal', ids[0]); // the rule it wrote is recorded, so an undo removes that one and never another
  return {
    id: ids[0], ...(ids.length > 1 ? { ids } : {}), kind, canonical: canonicals[0] ?? null, ...(m ? { charges: m.charges } : {}),
    account_id: accountId, max_amount: maxAmount, note, stream_id: streamId,
  };
}

// Every rule, with the merchant as a person reads it (cmd_normal --list)
export function normalList(db) {
  const name = db.prepare('SELECT display FROM tx_now WHERE canonical=? LIMIT 1');
  return db.prepare('SELECT * FROM suppressions ORDER BY id DESC').all().map(r => ({ ...r, merchant: r.canonical ? (name.get(r.canonical)?.display ?? r.canonical) : null }));
}

// Delete one suppression by its id
export function normalRemove(db, ruleId) {
  const r = db.prepare('SELECT * FROM suppressions WHERE id=?').get(ruleId);
  if (!r) throw new Error(`no suppression ${ruleId}`);
  db.prepare('DELETE FROM suppressions WHERE id=?').run(ruleId);
  db.prepare('UPDATE alerts SET suppression_id=NULL WHERE suppression_id=?').run(ruleId); // ids are reused: an undo must not find a stranger's rule here
  return { removed: { ...r } };
}

function alertRow(db, alertId) {
  const a = db.prepare('SELECT id, resolved_at, resolution, suppression_id FROM alerts WHERE id=?').get(alertId);
  if (!a) throw new Error(`no alert ${alertId}`);
  return a;
}

// Resolve the alert and every other open alert on its transaction: one transaction, one alert, one Dismiss
function resolve(db, alertId, resolution, suppressionId) {
  const ids = alertGroup(db, alertId);
  db.prepare(`UPDATE alerts SET resolved_at=datetime('now','localtime'), resolution=?, suppression_id=? WHERE id IN (${marks(ids.length)}) `
    + 'AND (id=? OR resolved_at IS NULL)').run(resolution, suppressionId, ...ids, alertId);
}

// Resolve one alert and write no rule: fine this once, and the next such event still alerts
export function dismiss(db, alertId) {
  if (alertRow(db, alertId).resolved_at) throw new Error(`alert ${alertId} is already resolved`);
  resolve(db, alertId, 'dismissed', null);
  return { id: alertId, resolution: 'dismissed' };
}

// Reopen an alert resolved by normal or dismiss; the first's rule goes with it, only that one
export function undo(db, alertId) {
  const a = alertRow(db, alertId);
  if (!a.resolved_at) throw new Error(`alert ${alertId} is not resolved`);
  if (!['normal', 'dismissed'].includes(a.resolution)) {
    throw new Error(`alert ${alertId} was resolved by the money cycle or before it recorded how; nothing to undo (list the rules to remove one)`);
  }
  const ids = alertGroup(db, alertId); // the transaction reopens as it was resolved: the members this same action resolved
  db.prepare(`UPDATE alerts SET resolved_at=NULL, resolution=NULL, suppression_id=NULL WHERE id IN (${marks(ids.length)}) `
    + 'AND (id=? OR (resolution=? AND suppression_id IS ?))').run(...ids, alertId, a.resolution, a.suppression_id);
  const removed = a.suppression_id != null ? normalRemove(db, a.suppression_id).removed : null;
  return { id: alertId, undone: a.resolution, removed_rule: removed };
}
