// Recurring streams worked out from the stored transactions (Star Quest's; Plaid's Recurring Transactions add-on,
// /transactions/recurring/get, is a paid product the household chose not to buy). It fills the same `recurring` table
// Plaid's streams went into, with the same columns and values, so every reader works unchanged: money_recurring,
// budgets.js (RECURRING, STREAM_ENDED, the suggest table) and the detectors new_recurring, recurring_price,
// recurring_changed and budget_pace (Finnamon's, byte for byte). Finnamon has no detector of its own to port: it only
// stores what Plaid sends.
//
//     detect(db, asOf)        the streams the transactions hold now, as rows for the table (read only)
//     refresh(db, asOf)       replace the table's streams with detect's, in one transaction; returns { streams, … }
//     refreshIfStale(db, asOf) refresh when the table was never filled here, still holds Plaid's streams, or is a day old
//
// The rules (each in its own constant below):
// - Transactions: posted (pending = 0), on depository and credit accounts, mirrors left out (the tx_now view).
// - Group: account, direction (amount > 0 is an outflow, < 0 an inflow, Plaid's sign) and merchant: Plaid's
//   merchant_entity_id, else the normalised merchant (the alias, else merchant_name, else the raw name; see merchantKey).
//   A row with no entity id whose normalised name is one entity's on that account joins that entity's group.
//   One charge per day: the biggest of a day's charges. A Zelle line's merchant is its payee (zellePayee).
// - Moved: a stream overdue on its account whose merchant charged an amount within AMOUNT_STEP on another account
//   after its last charge (before it would read as ended) moved there, and is not a skip: one stream, on the new
//   account, keeping its stream_id and first_seen_at (see movedTo). A real skip has no such charge anywhere. A Zelle
//   payee worded another way there ("JANE DOE" and "jane-doe for \"Gym\""; payeeOf) moved too. A Zelle bill moves
//   only with the same amount to the cent and a charge about the day it was due.
// - Frequency: walking back from the latest charge, the longest run of charges each one interval before the next:
//       WEEKLY        7 days ± 1
//       BIWEEKLY      gaps of 12 to 16 days, averaging at most 14.6
//       SEMI_MONTHLY  gaps of 12 to 18 days, averaging 14.6 to 16.5 (twice a month: the 1st and 15th, 15th and last)
//       MONTHLY       one calendar month ± 3 days
//       QUARTERLY     three calendar months ± 5 days
//       ANNUALLY      twelve calendar months ± 7 days
//   One skipped cycle inside a run is allowed for the monthly-and-longer ones (a bill paid late, a month with none).
// - Amount: each charge within 35% of the one after it, so a fixed or slowly moving amount (a price change of a few
//   dollars stays in the run). A charge at the merchant outside that is another purchase, passed over; the run may end
//   at any of the last three charges, so a one-off purchase after the last bill does not hide the bill.
// - At least MIN_COUNT (3) charges in the run, yearly too: two charges a year apart at one merchant are as often a
//   habit (a yearly gift, a renewal you meant to cancel) as a bill, and a third is what tells them apart. The cost: a
//   yearly bill shows up in its third year, so 24 months of bank history rarely holds one.
// - Active until the predicted date (one interval after the last charge) has passed by one more interval plus the
//   tolerance: a monthly bill reads as ended about two months after its last charge. In between, recurring_changed
//   says it skipped. An ended stream is is_active 0 and status TOMBSTONED; a live one MATURE (what Plaid sends for a
//   settled stream; EARLY_DETECTION is never made, so the readers' EARLY_DETECTION clauses simply never match).
// - stream_id: 'sq:' and a hash of account, direction, merchant key and frequency, so it is the same every run and
//   first_seen_at (never updated) keeps new_recurring's "first seen" true. A stream no longer found is deleted; were
//   it found again, its alert key is the same, and alerts' UNIQUE key keeps new_recurring from saying it twice.
// - merchant_name is the charges' own (the latest that has one), as Plaid's streams held, since the readers match
//   charges to a stream on it; the raw name of the last charge is the description.
//
// Plaid's streams (any stream_id not starting 'sq:') are replaced on the first refresh, and a stream of ours whose id
// changed (an alias added, Plaid filling in an entity id, a re-fit to another frequency) on any refresh: the new stream
// on the same account, direction and merchant takes the oldest first_seen_at of those it replaces, and their
// suppressions (the "I cancelled it" acknowledgements, with their merchant renamed to the new stream's); then the old
// rows are deleted. On the first refresh a stream with nothing to replace counts as seen since its first charge, so the
// switch-over does not announce the whole table as new.
import { createHash } from 'crypto';
import { getState, nowLocal, setState, tx } from './store.js';

export const ID_PREFIX = 'sq:';
export const MIN_COUNT = 3;
export const AMOUNT_STEP = 0.35; // each charge within 35% of the next one in the run
export const STALE_HOURS = 24;
const STATE_KEY = 'recurring_refreshed_at';

// name, the step forward (days or months), the tolerance in days, whether one missed cycle may sit inside a run
export const FREQUENCIES = [
  { name: 'WEEKLY', days: 7, tol: 1 },
  { name: 'BIWEEKLY', gaps: [12, 16], mean: [0, 14.6], days: 14, tol: 2 },
  { name: 'SEMI_MONTHLY', gaps: [12, 18], mean: [14.6, 16.5], days: 15, tol: 3 },
  { name: 'MONTHLY', months: 1, tol: 3, skip: true },
  { name: 'QUARTERLY', months: 3, tol: 5, skip: true },
  { name: 'ANNUALLY', months: 12, tol: 7, skip: true },
];

// --- dates (UTC day numbers, so no clock or zone moves them) ---------------------------------------
const dayNum = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5);
const dayStr = n => new Date(n * 864e5).toISOString().slice(0, 10);
function addMonths(n, k) { // the same day k months on, clamped to the month's end (Jan 31 + 1 month = Feb 28)
  const d = new Date(n * 864e5), y = d.getUTCFullYear(), m = d.getUTCMonth() + k, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Math.round(Date.UTC(y, m, Math.min(day, last)) / 864e5);
}
const step = (f, n, k = 1) => (f.months ? addMonths(n, f.months * k) : n + f.days * k);

// --- merchants ---------------------------------------------------------------------------------------
// Words that tell two merchants nothing apart: card-network and bank noise, company suffixes, payment processors
const NOISE = new Set(['com', 'www', 'net', 'org', 'inc', 'llc', 'ltd', 'corp', 'usa', 'the', 'pos', 'ach', 'debit', 'purchase',
  'recurring', 'autopay', 'pmt', 'payment', 'checkcard', 'visa', 'paypal', 'tst', 'sq', 'ppd', 'web', 'online', 'des', 'indn']);
// The normalised merchant: lower case, digits and punctuation out (store numbers, references, phone numbers), noise
// words out, words of one or two letters out (state codes) unless first (BP, QT), the first three words left.
// "NETFLIX.COM 866-555-0100 CA", "Netflix.com #4821" and "Netflix" are one merchant; "Acme Gym" and "Acme Gym Kids"
// are two, and so are "BP #1234 SPRINGFIELD" and "QT 55 SPRINGFIELD". Nothing left (a name in another script, or only
// digits): the whole name, spaces collapsed, so it never shares an empty key with another.
// A Zelle line is the payee's: "Zelle payment to Pat Lee Conf# A1B2C3; rent", "ZELLE TO PAT LEE MEMO: RENT" and
// "Zelle payment to: Pat Lee for October rent" are one merchant, "zelle pat lee", every word of the name kept (so "Al
// Wu" and "Bo Li" never share a key), the Conf#, reference, date and memo left out. No payee to read: null.
const ZELLE = /\bzelle\b/i;
export function zellePayee(s) {
  const m = String(s ?? '').toLowerCase().match(/\bzelle\b(.*)$/);
  if (!m) return null;
  const rest = m[1].replace(/^[^a-z]*(?:(?:payment|transfer|pmt|instant|sent|send|debit|recurring|scheduled|online)\b[^a-z]*)*(?:(?:to|from)\b[^a-z]*)?/, '')
    .split(/\b(?:conf|confirmation|ref|reference|memo|id|for|jpm)\b|\bon\s+\d|[#;:\d]/)[0];
  const words = rest.replace(/[^a-z]+/g, ' ').trim();
  return words || null;
}
// A Zelle payee as a move compares it (payeeOf), more forgiving than the key: the quoted memo ('for "Gym"', or just
// '"Gym"') left out as well, then every space, hyphen and other punctuation, so "JANE DOE", "jane-doe" and "JaneDoe"
// are one payee. Only a move reads it, and only with the same amount and about the due day (see movedTo): two payees
// whose names run together the same way would have to send the same amount on the same day to be taken for one.
// Not a Zelle line, or too short a name to tell anyone apart: null.
export const PAYEE_MIN = 4;
export function payeeOf(s) {
  const raw = String(s ?? '');
  if (!ZELLE.test(raw)) return null;
  const cut = raw.replace(/\s+for\s*["\u201c\u201d][\s\S]*$/i, ' ').replace(/["\u201c\u201d][^"\u201c\u201d]*(?:["\u201c\u201d]|$)/g, ' ');
  // a payee the bank itself put in quotes ('to "Jane Doe" for Gym'): nothing left once the quotes go, so read it as written
  const p = (zellePayee(cut) ?? zellePayee(raw))?.replace(/[^a-z]+/g, '');
  return p && p.length >= PAYEE_MIN ? p : null;
}
export function merchantKey(s) {
  const payee = ZELLE.test(String(s ?? '')) ? zellePayee(s) : null;
  if (payee) return `zelle ${payee}`;
  const low = String(s ?? '').toLowerCase();
  const words = low.replace(/[^a-z]+/g, ' ').trim().split(' ').filter(w => w && !NOISE.has(w));
  const kept = words.filter((w, i) => i === 0 || w.length > 2);
  return kept.length ? kept.slice(0, 3).join(' ') : low.replace(/\s+/g, ' ').trim();
}
const streamId = (account, direction, key, freq) => ID_PREFIX + createHash('sha1').update(`${account}|${direction}|${key}|${freq}`).digest('hex').slice(0, 20);

// --- the fit -----------------------------------------------------------------------------------------
// charges: [{ day, amount, ... }] oldest first, one per day. The run ending at charges[end], walking back: a charge
// whose amount is not within AMOUNT_STEP of the run's earliest is another purchase at the merchant and is passed over.
// One that is, but off the interval, ends the run, except in a monthly-or-longer run, which passes over one such stray
// charge, and one more for every four in the run (a one-off purchase of about the bill's size between two bills).
// Weekly and twice-a-month runs pass over none: a shop visited often always has a charge near any date.
const fits = (a, b) => Math.abs(a) >= Math.abs(b) * (1 - AMOUNT_STEP) && Math.abs(a) <= Math.abs(b) / (1 - AMOUNT_STEP);
function fit(charges, f, end) {
  const run = [charges[end]];
  let skipped = false, strays = 0;
  for (let i = end - 1; i >= 0; i--) {
    const cur = run[0], c = charges[i];
    if (!fits(c.amount, cur.amount)) continue;
    if (f.gaps) {
      const gap = cur.day - c.day;
      if (gap < f.gaps[0] || gap > f.gaps[1]) break;
    } else if (Math.abs(c.day - step(f, cur.day, -1)) > f.tol) {
      if (f.skip && !skipped && Math.abs(c.day - step(f, cur.day, -2)) <= f.tol) skipped = true; // one missed cycle
      else if (f.skip && c.day > step(f, cur.day, -1) + f.tol && strays < 1 + Math.floor(run.length / 4)) { strays += 1; continue; } // a stray between two bills
      else break;
    }
    run.unshift(c);
  }
  if (f.mean && run.length > 1) {
    const mean = (run.at(-1).day - run[0].day) / (run.length - 1);
    if (mean < f.mean[0] || mean > f.mean[1]) return null;
  }
  return run;
}
export const END_TRIES = 3; // the run may end at any of the last three charges (a one-off purchase after the last bill)

// The stream a group's charges make, or null: the frequency with the longest run of at least MIN_COUNT charges (on a
// tie, the shorter interval)
export function streamOf(charges, asOfDay) {
  let best = null;
  for (const f of FREQUENCIES) {
    for (let end = charges.length - 1; end >= Math.max(0, charges.length - END_TRIES); end--) {
      const run = fit(charges, f, end);
      if (run && run.length >= MIN_COUNT && (!best || run.length > best.run.length)) best = { f, run };
    }
  }
  if (!best) return null;
  const { f, run } = best, last = run.at(-1);
  // twice a month: the next charge is a month after the one before the last (the 1st after the 1st, the 15th after the 15th)
  const next = f.name === 'SEMI_MONTHLY' ? addMonths(run.at(-2).day, 1) : step(f, last.day);
  const after = f.name === 'SEMI_MONTHLY' ? addMonths(last.day, 1) : step(f, next);
  const active = asOfDay <= after + f.tol;
  const avg = run.reduce((s, c) => s + c.amount, 0) / run.length;
  return {
    frequency: f.name, first_date: dayStr(run[0].day), last_date: dayStr(last.day), predicted_next_date: dayStr(next),
    last_amount: last.amount, avg_amount: Math.round(avg * 100) / 100, active, count: run.length, last, run,
  };
}

// --- detect ------------------------------------------------------------------------------------------
// A row's merchant name, as its group reads it: the alias; else, for a Zelle line, its payee (the raw name holds it,
// and merchant_name, when the bank fills one, is often just "Zelle"); else merchant_name, else the raw name
const isZelle = r => !r.alias_canonical && ZELLE.test(r.name ?? '') && zellePayee(r.name) !== null;
const nameKey = r => merchantKey(r.alias_canonical ?? (isZelle(r) ? r.name : (r.merchant_name ?? r.name)));

// A bill that moved to another account or card: the stream on the old account is overdue (no charge by its predicted
// date and the tolerance), and the same merchant (the same entity, or the same normalised name: for Zelle, the same
// payee) charged an amount within AMOUNT_STEP of the last one on another account, in the same direction, after the
// old stream's last charge and before it would read as ended. Then it is one stream that moved, not a skip: the
// charges on the new account carry it on, and it sits on the new account (once). A real skip has no such charge. A Zelle
// payee worded another way on the new account (payeeOf) counts too. A Zelle bill moves only with the same amount (to
// the cent) about the day it was due. Not a move when the other account already had a stream of its own at that
// merchant before the old one stopped (two bills).
const PAYEE_DAYS = 4; // a reworded payee's first charge on the new account: within the tolerance and this many days of the due day
function movedTo(at, s, groups, asOfDay, consumed, chain) {
  const f = FREQUENCIES.find(x => x.name === s.frequency);
  const next = dayNum(s.predicted_next_date);
  if (asOfDay <= next + f.tol) return []; // not overdue yet
  const lastDay = s.last.day, after = f.name === 'SEMI_MONTHLY' ? addMonths(lastDay, 1) : step(f, next), end = after + f.tol;
  const since = (f.name === 'SEMI_MONTHLY' ? addMonths(lastDay, -1) : step(f, lastDay, -1)) - f.tol;
  const out = [];
  for (const h of groups) {
    // an account the bill left earlier may take it back (A, then B, then A again): only the current one is passed over
    if (h === at || h.account_id === at.account_id || (consumed.has(h) && !chain.has(h)) || h.direction !== at.direction) continue;
    const same = h.key === at.key || [...h.names].some(n => at.names.has(n));
    // a Zelle payee worded another way ("JANE DOE", "jane-doe for \"Gym\""): the same payee. A Zelle bill (however its
    // payee is worded) moves only with the same amount (to the cent) about the day it was due: a payment to a person is
    // any amount, so another amount there is another payment, and the bill is still a skip
    const payee = !same && [...h.payees].some(p => at.payees.has(p));
    if (!same && !payee) continue;
    const near = x => [next, after].some(d => Math.abs(x.day - d) <= f.tol + PAYEE_DAYS);
    const ok = payee || at.key.startsWith('n:zelle ') ? x => Math.abs(Math.abs(x.amount) - Math.abs(s.last_amount)) <= 0.01 && near(x) : x => fits(x.amount, s.last_amount);
    const c = [...h.days.values()].filter(x => x.day > lastDay && x.day <= end && ok(x)).sort((x, y) => x.day - y.day)[0];
    if (!c) continue;
    if (!chain.has(h)) {
      // a bill of its own there already: a stream before the old one stopped, or a charge of the bill's size in its last
      // interval (a second policy started just before the first was cancelled) is two bills, and the old one stopped
      const before = [...h.days.values()].filter(x => x.day <= lastDay).sort((x, y) => x.day - y.day);
      if (before.some(x => x.day >= since && fits(x.amount, s.last_amount))) continue;
      if (before.length >= MIN_COUNT && streamOf(before, asOfDay)) continue;
    }
    out.push({ h, c });
  }
  return out.sort((x, y) => x.c.day - y.c.day); // the earliest first; the next is tried when one does not carry the bill on
}

export function detect(db, asOf = nowLocal()) {
  const asOfDay = dayNum(asOf);
  const rows = db.prepare("SELECT transaction_id, account_id, date, amount, name, merchant_name, merchant_entity_id, alias_canonical FROM tx_now "
    + "WHERE pending = 0 AND amount <> 0 AND account_type IN ('depository', 'credit') AND date <= date(?) ORDER BY date, transaction_id").all(asOf);
  // a name seen with exactly one entity id on an account: rows with that name and no id join the entity's group. A
  // Zelle line's entity is Zelle's, shared by every payee: the payee is the merchant, so its entity id is passed over.
  const named = new Map();
  for (const r of rows) {
    if (!r.merchant_entity_id || isZelle(r)) continue;
    const k = `${r.account_id}|${nameKey(r)}`;
    const ids = named.get(k) ?? new Set();
    ids.add(r.merchant_entity_id);
    named.set(k, ids);
  }
  const byKey = new Map();
  for (const r of rows) {
    const direction = r.amount > 0 ? 'outflow' : 'inflow';
    let entity = isZelle(r) ? null : r.merchant_entity_id;
    const name = nameKey(r);
    if (!entity) {
      const ids = named.get(`${r.account_id}|${name}`);
      if (ids?.size === 1) [entity] = ids;
    }
    const key = entity ? `e:${entity}` : `n:${name}`;
    const g = `${r.account_id}\u0000${direction}\u0000${key}`;
    if (!byKey.has(g)) byKey.set(g, { account_id: r.account_id, accounts: [r.account_id], direction, key, entity, names: new Set(), payees: new Set(), days: new Map() });
    const grp = byKey.get(g), d = dayNum(r.date), was = grp.days.get(d);
    grp.names.add(name);
    const payee = isZelle(r) ? payeeOf(r.name) : null;
    if (payee) grp.payees.add(payee);
    if (!was || Math.abs(r.amount) > Math.abs(was.amount)) grp.days.set(d, { day: d, amount: r.amount, row: r }); // one charge a day: the biggest
  }
  const groups = [...byKey.values()];
  // each group's own stream, then the oldest first, so a bill's first account is where its chain starts
  const own = new Map();
  for (const g of groups) {
    if (g.days.size < MIN_COUNT) continue;
    const s = streamOf([...g.days.values()].sort((a, b) => a.day - b.day), asOfDay);
    if (s) own.set(g, s);
  }
  const order = [...own.keys()].sort((a, b) => own.get(a).run[0].day - own.get(b).run[0].day || own.get(a).last.day - own.get(b).last.day);
  const found = [], consumed = new Set(); // consumed: a group a moved bill's chain took in
  for (const g of order) {
    if (consumed.has(g)) continue;
    let s = own.get(g);
    consumed.add(g);
    // follow the bill from account to account (it may have moved more than once)
    // (each step's last charge is later than the one before, so the walk ends)
    let at = g;
    const days = new Map(g.days), chain = new Set([g]);
    for (;;) {
      let step = null;
      for (const m of movedTo(at, s, groups, asOfDay, consumed, chain)) {
        const merged = new Map(days);
        for (const c of m.h.days.values()) if (c.day >= m.c.day && (!merged.has(c.day) || Math.abs(c.amount) > Math.abs(merged.get(c.day).amount))) merged.set(c.day, c);
        const moved = streamOf([...merged.values()].sort((a, b) => a.day - b.day), asOfDay);
        if (moved && moved.last.day >= m.c.day) { step = { m, merged, moved }; break; } // else: does not carry the bill on
      }
      if (!step) break;
      const { m, merged, moved } = step;
      consumed.add(m.h);
      chain.add(m.h);
      for (const [d, c] of merged) days.set(d, c);
      s = moved;
      // the stream sits where its latest charge was (a bill back on an account it left is there again)
      const here = [...chain].find(x => x.account_id === s.last.row.account_id) ?? m.h;
      at = { ...here, accounts: [...new Set([...at.accounts, m.h.account_id])], names: new Set([...at.names, ...m.h.names]), payees: new Set([...at.payees, ...m.h.payees]) };
    }
    found.push({ g, at, s });
  }
  const out = [];
  for (const { g, at, s } of found) {
    const last = s.last.row;
    let merchant = [...s.run].reverse().map(c => c.row.merchant_name).find(m => m && m.trim()) ?? null;
    // a payee's Zelle stream whose charges only say "Zelle": no merchant_name, so the readers name it by its description
    // (with the payee) and budgets.RECURRING does not take every Zelle of about its size for this bill
    if (merchant && g.key.startsWith('n:zelle ') && merchantKey(merchant) === 'zelle') merchant = null;
    out.push({
      // the id is the first account's, so a stream that moved keeps its id (and first_seen_at, and any "I cancelled it")
      stream_id: streamId(g.account_id, g.direction, g.key, s.frequency), account_id: at.account_id, direction: g.direction,
      merchant_entity_id: at.entity ?? null, // the account it sits on now: its charges are what the readers match
      // the charges' own merchant_name, as Plaid's streams held: the readers match a charge on it (budgets.RECURRING,
      // recurring_price), and an alias would match none. The raw name is the description.
      merchant_name: merchant,
      description: last.name ?? null, frequency: s.frequency, avg_amount: s.avg_amount, last_amount: s.last_amount,
      first_date: s.first_date, last_date: s.last_date, predicted_next_date: s.predicted_next_date,
      status: s.active ? 'MATURE' : 'TOMBSTONED', is_active: s.active ? 1 : 0, merchant_key: g.key,
      accounts: at.accounts, // every account it was charged on, oldest first (not stored: refresh's heirs read it)
    });
  }
  return out.sort((a, b) => (a.stream_id < b.stream_id ? -1 : 1));
}

// --- refresh -----------------------------------------------------------------------------------------
const UPSERT = 'INSERT INTO recurring (stream_id, account_id, direction, merchant_entity_id, merchant_name, description, '
  + 'frequency, avg_amount, last_amount, first_date, last_date, predicted_next_date, status, is_active, first_seen_at) '
  + 'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(stream_id) DO UPDATE SET '
  + 'account_id=excluded.account_id, direction=excluded.direction, '
  + 'merchant_entity_id=excluded.merchant_entity_id, merchant_name=excluded.merchant_name, description=excluded.description, '
  + 'frequency=excluded.frequency, avg_amount=excluded.avg_amount, last_amount=excluded.last_amount, '
  + 'first_date=excluded.first_date, last_date=excluded.last_date, predicted_next_date=excluded.predicted_next_date, '
  + 'status=excluded.status, is_active=excluded.is_active'; // first_seen_at never updated: that is what makes new_recurring reproducible

// A stored stream's merchant, as a group key reads it; and a new stream's, with its own group key
// ("n:zelle", a name that is only "Zelle", is every payee's: it ties no two streams together)
const rowKeys = p => [p.merchant_entity_id ? `e:${p.merchant_entity_id}` : null, `n:${merchantKey(p.merchant_name ?? p.description)}`,
  p.description ? `n:${merchantKey(p.description)}` : null].filter(k => k && k !== 'n:zelle');
const streamKeys = s => new Set([s.merchant_key, ...rowKeys(s)]);
const canonicalOf = r => r.merchant_entity_id ?? r.merchant_name ?? r.description; // recurring_changed's sup.canonical

export function refresh(db, asOf = nowLocal()) {
  const streams = detect(db, asOf);
  return tx(db, () => {
    const firstRun = getState(db, STATE_KEY) === null;
    const plaid = db.prepare("SELECT * FROM recurring WHERE stream_id NOT LIKE 'sq:%'").all();
    const locals = db.prepare("SELECT * FROM recurring WHERE stream_id LIKE 'sq:%'").all();
    const known = new Set(locals.map(r => r.stream_id));
    const keep = new Set(streams.map(s => s.stream_id));
    // what a new stream may stand in for: Plaid's streams, and ours that this run no longer finds (its merchant key or
    // frequency changed: an alias added, Plaid filling in an entity id, a re-fit), on the same account and direction
    const old = [...plaid, ...locals.filter(r => !keep.has(r.stream_id))];
    const heirs = new Map(); // old stream_id → the new streams that took its place
    const wasOn = new Map(locals.map(r => [r.stream_id, r.account_id]));
    // a stream that moved to another account keeps its id; the suppressions naming it and its old account move with it,
    // since recurring_changed and recurring_price match a suppression's account_id to the stream's
    const follow = db.prepare('UPDATE suppressions SET account_id=? WHERE stream_id=? AND account_id=?');
    const up = db.prepare(UPSERT);
    let carried = 0;
    for (const s of streams) {
      let seen = asOf;
      if (!known.has(s.stream_id)) {
        const keys = streamKeys(s);
        const same = old.filter(p => (s.accounts ?? [s.account_id]).includes(p.account_id) && p.direction === s.direction && rowKeys(p).some(k => keys.has(k)));
        if (same.length) {
          seen = same.map(p => p.first_seen_at).sort()[0]; // the oldest: not news again
          for (const p of same) heirs.set(p.stream_id, [...(heirs.get(p.stream_id) ?? []), s]);
          carried += 1;
        } else if (firstRun) seen = `${s.first_date} 00:00:00`; // the switch-over is not news
      }
      if (wasOn.has(s.stream_id) && wasOn.get(s.stream_id) !== s.account_id) follow.run(s.account_id, s.stream_id, wasOn.get(s.stream_id));
      up.run(s.stream_id, s.account_id, s.direction, s.merchant_entity_id, s.merchant_name, s.description, s.frequency,
        s.avg_amount, s.last_amount, s.first_date, s.last_date, s.predicted_next_date, s.status, s.is_active, seen);
    }
    // an "I cancelled it" (a suppression naming a stream) follows its stream: to the first heir, copied to any other;
    // a canonical that named the old stream's merchant names the heir's, since recurring_changed checks both
    const sups = db.prepare('SELECT * FROM suppressions WHERE stream_id=?');
    const move = db.prepare('UPDATE suppressions SET stream_id=?, canonical=?, account_id=? WHERE id=?');
    const copy = db.prepare('INSERT INTO suppressions (kind, canonical, account_id, max_amount, note, created_at, stream_id) VALUES (?,?,?,?,?,?,?)');
    const byId = new Map(old.map(p => [p.stream_id, p]));
    for (const [id, to] of heirs) {
      const was = canonicalOf(byId.get(id)), wasAccount = byId.get(id).account_id;
      for (const x of sups.all(id)) {
        to.forEach((h, i) => {
          const canonical = x.canonical !== null && x.canonical === was ? canonicalOf(h) : x.canonical;
          const account = x.account_id !== null && x.account_id === wasAccount ? h.account_id : x.account_id; // a moved heir's account
          if (i === 0) move.run(h.stream_id, canonical, account, x.id);
          else copy.run(x.kind, canonical, account, x.max_amount, x.note, x.created_at, h.stream_id);
        });
      }
    }
    const del = db.prepare('DELETE FROM recurring WHERE stream_id=?');
    let gone = 0;
    for (const id of known) if (!keep.has(id)) { del.run(id); gone += 1; }
    for (const p of plaid) del.run(p.stream_id);
    setState(db, STATE_KEY, asOf);
    return { streams: streams.length, active: streams.filter(s => s.is_active).length, removed: gone, plaid_replaced: plaid.length, carried };
  });
}

// refresh, for the places that call it after their own work (a count, a file import, a new bank): a failure is loud in
// the log and leaves the last streams, never the caller's result
export function refreshQuietly(db, asOf = nowLocal()) {
  try { return refresh(db, asOf); } catch (e) { console.error('Money: working out the recurring charges failed:', e?.message ?? e); return null; }
}

// At start: only when the table was never filled here, still holds a Plaid stream, or was last filled STALE_HOURS ago
export function refreshIfStale(db, asOf = nowLocal()) {
  const at = getState(db, STATE_KEY);
  const plaidLeft = !!db.prepare("SELECT 1 FROM recurring WHERE stream_id NOT LIKE 'sq:%' LIMIT 1").get();
  const old = at === null || !!db.prepare('SELECT ? <= datetime(?, ?) AS o').get(at, asOf, `-${STALE_HOURS} hours`).o;
  return plaidLeft || old ? refresh(db, asOf) : null;
}
