// Things you own or owe by hand (docs/designs/money-v2.md, journey 16; "Port map": Property values).
//
// The first half is a port of Finnamon's finnamon/properties.py (v0.58.0.1, 61b4cd7): set_value, remove, listing and
// total, the SQL character for character. "House" and "house" are one property (the table is NOCASE since 003).
//
// The rest is Star Quest's own, and never changes a Finnamon table's shape:
// - A property's kind (home, car, other) and an optional note about it (an address) live in sq_property_meta.
// - Every value a property has had is in sq_property_values, written by migration 102's triggers however the value was
//   set (here, by Vega, or by Finnamon itself on another computer before the database came over). A value's own note ("Two
//   sales on our street") is put on the row the trigger just wrote.
// - Cash at home and a loan someone holds are accounts, not properties: a manual item 'manual:by-hand' (sq_items says
//   'byhand') with accounts made as imports.add_account makes them (cash: depository/cash, so it counts in Cash; a loan:
//   loan/loan, so it counts in Liabilities), and each value a balances row, which is its history.
import { nowLocal, parseAmount, filing, tx as storeTx } from './store.js';
import { slug } from './imports.js';

export const MAX_NAME = 80;
export const BY_HAND_ITEM = 'manual:by-hand';
export const BY_HAND_INSTITUTION = 'By hand';
export const PROPERTY_KINDS = ['home', 'car', 'other'];
export const ACCOUNT_KINDS = { cash: ['depository', 'cash'], loan: ['loan', 'loan'] };
export const KINDS = [...PROPERTY_KINDS, ...Object.keys(ACCOUNT_KINDS)];
export const MAX_NOTE = 200;
export const MAX_VALUE = 1e10;

export class ValueError extends Error { // Python's ValueError: a person's mistake, in words to show them
  constructor(message) { super(message); this.name = 'ValueError'; this.status = 400; }
}
const fail = m => { throw new ValueError(m); };
// One transaction, or the caller's when it already holds one (a money tool's write runs inside store.tx)
const tx = (db, fn) => (db.isTransaction ? fn(db) : storeTx(db, fn));

// Python's " ".join(str(name or "").split())
const PY_WS = /[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/u;
const words = s => String(s ?? '').split(PY_WS).filter(Boolean).join(' ');

// --- properties.py ------------------------------------------------------------------------------

export function setValue(db, name, value, now = nowLocal()) {
  name = words(name);
  if (!name || name.length > MAX_NAME) fail(`a property needs a name of 1 to ${MAX_NAME} characters`);
  try { value = parseAmount(value, 'a property value'); } catch { fail('a property value is a number of dollars, like 21500 or $21,500'); }
  if (!Number.isFinite(value) || value < 0) fail('a property value is zero or more dollars');
  const before = db.prepare('SELECT name, value FROM properties WHERE name=?').get(name); // NOCASE: "House" is "house"
  if (before) name = before.name;
  db.prepare('INSERT INTO properties (name, value, updated_at) VALUES (?,?,?) '
    + 'ON CONFLICT(name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at').run(name, value, now);
  const out = { name, value };
  if (before) out.was = before.value;
  return out;
}

export function remove(db, name) {
  name = words(name);
  return Number(db.prepare('DELETE FROM properties WHERE name=?').run(name).changes) > 0;
}

export function listing(db) {
  return db.prepare('SELECT name, value, updated_at FROM properties ORDER BY value DESC, name').all().map(r => ({ ...r }));
}

export function total(db) {
  return Number(db.prepare('SELECT COALESCE(sum(value), 0) AS t FROM properties').get().t) || 0;
}

// --- Star Quest: values by hand ---------------------------------------------------------------------

const cleanNote = n => { const t = words(n); if (t.length > MAX_NOTE) fail(`a note can be up to ${MAX_NOTE} characters`); return t || null; };
function amount(value, what) {
  let v;
  try { v = parseAmount(value, what); } catch { fail(`${what} is a number of dollars, like 21500 or $21,500`); }
  if (!Number.isFinite(v) || v < 0) fail(`${what} is zero or more dollars`);
  if (v > MAX_VALUE) fail(`${what} is more than this can count`);
  return Math.round(v * 100) / 100;
}

// A property's value, its kind and the value's note, in one transaction. kind: home, car or other (kept as it was when
// left out). The value's note goes on the history row the trigger wrote. Returns setValue's answer plus kind and note.
export function setProperty(db, { name, value, kind = null, note = null, about = undefined, now = nowLocal() } = {}) {
  if (kind != null && !PROPERTY_KINDS.includes(kind)) fail(`a property's kind is one of ${PROPERTY_KINDS.join(', ')}`);
  const n = cleanNote(note);
  const v = amount(value, 'a property value');
  return tx(db, () => {
    const out = setValue(db, name, v, now);
    const meta = db.prepare('SELECT kind, note FROM sq_property_meta WHERE name=?').get(out.name);
    db.prepare('INSERT INTO sq_property_meta (name, kind, note) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET kind=excluded.kind, note=excluded.note')
      .run(out.name, kind ?? meta?.kind ?? guessKind(out.name), about === undefined ? meta?.note ?? null : cleanNote(about));
    // The trigger wrote this value's row (unless the same value was set again in the same second, when the row is there
    // already): put the note on it. Without the trigger (a store from before 102's), write the row here.
    const row = db.prepare('SELECT rowid AS id FROM sq_property_values WHERE name=? AND as_of=? AND value=? ORDER BY rowid DESC LIMIT 1').get(out.name, now, out.value);
    if (row) db.prepare('UPDATE sq_property_values SET note=? WHERE rowid=?').run(n, row.id);
    else db.prepare('INSERT INTO sq_property_values (name, value, as_of, note) VALUES (?,?,?,?)').run(out.name, out.value, now, n);
    return { ...out, kind: kind ?? meta?.kind ?? guessKind(out.name), note: n };
  });
}

// A new thing: refused when the name is already a property or an account, so a typo never overwrites the house
export function addProperty(db, { name, value, kind, note = null, about = null, now = nowLocal() } = {}) {
  const nm = words(name);
  if (!nm || nm.length > MAX_NAME) fail(`it needs a name of 1 to ${MAX_NAME} characters`);
  if (!PROPERTY_KINDS.includes(kind)) fail(`a property's kind is one of ${PROPERTY_KINDS.join(', ')}`);
  if (db.prepare('SELECT 1 AS x FROM properties WHERE name=?').get(nm)) fail(`you already have something called ${nm}; its pencil sets a new value`);
  return setProperty(db, { name: nm, value, kind, note, about, now });
}

// history 'delete' (M12's Remove and delete history) drops its past values too; otherwise they stay
export function removeProperty(db, name, { history = 'keep' } = {}) {
  return tx(db, () => {
    const p = db.prepare('SELECT name FROM properties WHERE name=?').get(words(name));
    if (!p) return false;
    remove(db, p.name); // the history stays in sq_property_values, as a removed budget keeps its history
    db.prepare('DELETE FROM sq_property_meta WHERE name=?').run(p.name);
    if (history === 'delete') db.prepare('DELETE FROM sq_property_values WHERE name=?').run(p.name); // NOCASE, as the triggers wrote it
    return true;
  });
}

// Cash at home, or a loan someone holds: an account under 'manual:by-hand', the way imports.add_account makes one,
// with its first balance. A loan's balance is what you owe, positive, as Plaid reports a debt.
export function addAccount(db, { name, value, kind, note = null, owner = null, now = nowLocal() } = {}) {
  if (!Object.hasOwn(ACCOUNT_KINDS, kind)) fail(`a by-hand account is cash or a loan`);
  const nm = words(name);
  if (!nm || nm.length > MAX_NAME) fail(`it needs a name of 1 to ${MAX_NAME} characters`);
  const v = amount(value, kind === 'loan' ? 'what you owe' : 'the cash');
  const n = cleanNote(note);
  if (db.prepare('SELECT 1 AS x FROM accounts WHERE name=? COLLATE NOCASE').get(nm)) fail(`an account named ${nm} already exists`);
  const accountId = `${BY_HAND_ITEM}:${slug(nm)}`;
  if (db.prepare('SELECT 1 AS x FROM accounts WHERE account_id=?').get(accountId)) fail(`another by-hand account's name reads the same once punctuation is dropped; pick a name that differs in letters or digits`);
  const [typ, sub] = ACCOUNT_KINDS[kind];
  return tx(db, () => {
    const filed = filing(db, owner ?? filing(db, 'joint'));
    db.prepare('INSERT OR IGNORE INTO owners (owner) VALUES (?)').run(filed);
    db.prepare("INSERT INTO items (item_id, institution, owner, source) VALUES (?,?,?,'manual') ON CONFLICT(item_id) DO NOTHING").run(BY_HAND_ITEM, BY_HAND_INSTITUTION, filed);
    db.prepare("INSERT OR IGNORE INTO sq_items (item_id, provider) VALUES (?, 'byhand')").run(BY_HAND_ITEM);
    db.prepare('INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES (?,?,?,?,?,?,?)').run(accountId, BY_HAND_ITEM, nm, typ, sub, null, owner ?? 'joint');
    writeBalance(db, accountId, typ, v, n, now);
    return { account_id: accountId, name: nm, kind, type: typ, subtype: sub, value: v, note: n };
  });
}

function writeBalance(db, accountId, type, v, note, now) {
  db.prepare('INSERT OR REPLACE INTO balances (account_id, as_of, current, available) VALUES (?,?,?,?)').run(accountId, now, v, type === 'depository' ? v : null);
  db.prepare('INSERT INTO sq_account_prefs (account_id, note) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET note=excluded.note').run(accountId, note);
}

const byHandAccount = (db, id) => db.prepare("SELECT account_id, name, type FROM accounts WHERE account_id=? AND (item_id=? OR item_id IN (SELECT item_id FROM sq_items WHERE provider='byhand'))")
  .get(String(id), BY_HAND_ITEM);

// A new value for a by-hand account: a new balances row (the history), its note on the account
export function setAccountValue(db, id, { value, note = null, now = nowLocal() } = {}) {
  const a = byHandAccount(db, id);
  if (!a) return null;
  const v = amount(value, a.type === 'loan' ? 'what you owe' : 'the cash');
  const n = cleanNote(note);
  const was = db.prepare('SELECT current FROM balances WHERE account_id=? ORDER BY as_of DESC LIMIT 1').get(a.account_id)?.current ?? null;
  tx(db, () => writeBalance(db, a.account_id, a.type, v, n, now));
  return { account_id: a.account_id, name: a.name, value: v, ...(was != null ? { was } : {}), note: n };
}

// Remove a by-hand account and its history (it has no transactions: nothing else points at it)
export function removeAccount(db, id) {
  const a = byHandAccount(db, id);
  if (!a) return false;
  tx(db, () => {
    for (const t of ['balances', 'holdings', 'sq_account_prefs', 'settings']) {
      try { db.prepare(`DELETE FROM ${t} WHERE account_id=?`).run(a.account_id); } catch { /* a table without the column */ }
    }
    db.prepare('DELETE FROM accounts WHERE account_id=?').run(a.account_id);
  });
  return true;
}

// A Finnamon property has no kind of its own until one is set here: read one from its name, for grouping only
export function guessKind(name) {
  const n = String(name ?? '').toLowerCase();
  if (/\b(house|home|condo|apartment|flat|cabin|cottage|townhouse)\b/.test(n)) return 'home';
  if (/\b(car|truck|van|suv|vehicle|motorbike|motorcycle)\b/.test(n)) return 'car';
  return 'other';
}

// --- what the pages read ------------------------------------------------------------------------------

// Every thing you own or owe by hand: { things: [...], total (net of loans), property, cash, owed }. Each thing:
// { id, name, kind, value, set_at, note, about, owed, history: [{ value, as_of, note }] (oldest first) }. A property's id
// is 'property:<name>', an account's its account id. Hidden by-hand accounts are left out, as from net worth.
export function byHand(db) {
  const meta = new Map(db.prepare('SELECT name, kind, note FROM sq_property_meta').all().map(m => [m.name.toLowerCase(), m]));
  const hist = new Map();
  for (const v of db.prepare('SELECT name, value, as_of, note FROM sq_property_values ORDER BY as_of, rowid').all()) {
    const k = v.name.toLowerCase();
    if (!hist.has(k)) hist.set(k, []);
    hist.get(k).push({ value: v.value, as_of: v.as_of, note: v.note ?? null });
  }
  const things = listing(db).map(p => {
    const m = meta.get(p.name.toLowerCase()), h = hist.get(p.name.toLowerCase()) ?? [];
    // A value set by Finnamon after the triggers stopped seeing it (no trigger on its Mac) still shows: today's is the last
    if (!h.length || h.at(-1).value !== p.value) h.push({ value: p.value, as_of: p.updated_at, note: null });
    return { id: `property:${p.name}`, name: p.name, kind: m?.kind ?? guessKind(p.name), value: p.value, set_at: p.updated_at, note: h.at(-1).note, about: m?.note ?? null, owed: false, history: h };
  });
  const accts = db.prepare("SELECT a.account_id, a.name, a.type, p.note FROM accounts a LEFT JOIN sq_account_prefs p ON p.account_id=a.account_id "
    + "WHERE a.mirror_of IS NULL AND (a.item_id=? OR a.item_id IN (SELECT item_id FROM sq_items WHERE provider='byhand')) AND p.hidden_at IS NULL ORDER BY a.name").all(BY_HAND_ITEM);
  const bal = db.prepare('SELECT current AS value, as_of FROM balances WHERE account_id=? AND current IS NOT NULL ORDER BY as_of');
  for (const a of accts) {
    const h = bal.all(a.account_id).map(b => ({ value: b.value, as_of: b.as_of, note: null }));
    if (h.length) h[h.length - 1].note = a.note ?? null; // an account keeps one note: the newest value's
    const owed = a.type === 'loan' || a.type === 'credit';
    things.push({ id: a.account_id, name: a.name, kind: owed ? 'loan' : 'cash', value: h.at(-1)?.value ?? 0, set_at: h.at(-1)?.as_of ?? null, note: a.note ?? null, about: null, owed, history: h });
  }
  const sum = f => Math.round(things.filter(f).reduce((s, t) => s + (Number(t.value) || 0), 0) * 100) / 100;
  const property = sum(t => PROPERTY_KINDS.includes(t.kind)), cash = sum(t => t.kind === 'cash'), owed = sum(t => t.owed);
  return { things, property, cash, owed, total: Math.round((property + cash - owed) * 100) / 100 };
}

// One thing by its id ('property:<name>' or a by-hand account's id): set its value, or remove it. null: no such thing.
export function setThing(db, id, { value, note = null, kind = null, now = nowLocal() } = {}) {
  const s = String(id ?? '');
  if (s.startsWith('property:')) {
    const p = db.prepare('SELECT name FROM properties WHERE name=?').get(words(s.slice(9)));
    return p ? setProperty(db, { name: p.name, value, note, kind, now }) : null;
  }
  return setAccountValue(db, s, { value, note, now });
}
// history (M12's one Remove, the same choice as a bank's): 'keep' leaves a property's past values in the store, and
// hides a by-hand account (out of the list and net worth, its balances kept, as a bank's kept accounts are); 'delete'
// removes them. With none (M9's callers), a property keeps its values and an account goes with its history.
export function removeThing(db, id, { history = null } = {}) {
  const s = String(id ?? '');
  if (s.startsWith('property:')) return removeProperty(db, s.slice(9), { history: history ?? 'keep' });
  return history === 'keep' ? hideAccount(db, s) : removeAccount(db, s);
}
function hideAccount(db, id) {
  const a = byHandAccount(db, id);
  if (!a) return false;
  db.prepare('INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET hidden_at=COALESCE(sq_account_prefs.hidden_at, excluded.hidden_at)').run(a.account_id, nowLocal());
  return true;
}

// Add a thing of any kind: a home, a car or other property, cash, or a loan someone holds
export function addThing(db, { kind, name, value, note = null, about = null, now = nowLocal() } = {}) {
  if (PROPERTY_KINDS.includes(kind)) return { id: `property:${words(name)}`, ...addProperty(db, { name, value, kind, note, about, now }) };
  if (Object.hasOwn(ACCOUNT_KINDS, kind)) { const r = addAccount(db, { name, value, kind, note, now }); return { id: r.account_id, ...r }; }
  return fail(`what it is: one of ${KINDS.join(', ')}`);
}
