// Banks by file (docs/designs/money-v2.md, 17 "Banks no service reaches, by file"): a bank Plaid can't reach (a small
// local bank, say), fed by the CSV, OFX or QFX a person downloads from the bank's site.
//
// A port of Finnamon's finnamon/imports.py (v0.58.0.0): add_account, lookup_account, set_type, find_account,
// set_balance, parse_date, parse_money, HEADERS, _columns, _infer, parse and apply, line for line. **The id formula is
// Finnamon's** ("import:" + sha1(account_id|date|amount|name|n)[:20]), so re-importing a file Finnamon already imported
// on the other Mac adds nothing. test/money-imports.test.js runs Finnamon's own tests (tests/test_import.py) against
// this, and checks the ids against ones made by Finnamon's Python (test/fixtures/money/finnamon-import.json).
//
// What Star Quest adds, each kept out of the ported code's way:
// - parse(text, mapping): a saved column mapping (sq_import_mappings) used in place of _columns/_infer. With no
//   mapping, or a mapping equal to the guess, the rows are exactly Finnamon's. layout() is what the column-matching
//   step shows: the header, its signature, the guess and the first values of each column.
// - A date order: mapping.date_format 'dmy' reads 03/10/2026 as 3 October. Finnamon reads month first, always.
// - parseOfx(text): OFX 1.x (SGML) and 2.x (XML), so QFX too, into the same rows; apply gives such a row the id
//   "ofx:" + sha1(account_id|FITID)[:20], since the bank's FITID is the transaction's own id.
// - apply joins a transaction already open on the connection (commitImport writes the rows and the sq_imports log in
//   one), where Finnamon's always opens its own.
// - alreadyIn: a CSV row is already in when the account holds a CSV row of the same date and amount whose name is its
//   name plus whole trailing words holding a reference (a digit), or the other way round (overlapping exports have
//   worded one row both ways), or when both names are the row's text plus a different borrowed fragment whose
//   fragment is some other row's own (siblings(): "X REF1 REF2 SYSTEM GENERATED" and "X REF1 REF3 INTERNET BANKING"); equal
//   names stay with the id's n counter. Finnamon's own apply matches on the id only. repeats.js removes the ones stored.
// - commitImport/previewImport: the file log (sq_imports) and the preview's rows; the stale-file note is Finnamon's sync_health (below)
//   note (the hook M7's Bulletin routing calls; see the end).
//
// Python's csv module and strptime are ported as far as these files need them (pyCsv, parseDate). A statement's text is
// never logged and never written to disk here: errors name a row count, never a cell.
import * as recurring from './recurring.js';
import { createHash } from 'node:crypto';
import { pyDumps } from './pyjson.js';
import { resolveRecovered } from './detect.js';
import { uncategorized } from './budgets.js';
import { filing, nowLocal, tx } from './store.js';

export const KINDS = {
  checking: ['depository', 'checking'], savings: ['depository', 'savings'], credit: ['credit', 'credit card'],
  loan: ['loan', 'loan'], investment: ['investment', 'brokerage'],
};
export const MAX_NAME = 80;
export const SUMMARY_LINES = 30; // how far down a file's header may sit below a bank's summary block
export const DATE_FORMATS = ['%Y-%m-%d', '%m/%d/%Y', '%m/%d/%y', '%Y/%m/%d', '%d %b %Y', '%b %d, %Y', '%d-%b-%Y', '%m-%d-%Y'];
// Star Quest's: the same list with the day first wherever Finnamon puts the month first
export const DATE_FORMATS_DMY = ['%Y-%m-%d', '%d/%m/%Y', '%d/%m/%y', '%Y/%m/%d', '%d %b %Y', '%b %d, %Y', '%d-%b-%Y', '%d-%m-%Y'];
// header words per role, in the order roles are claimed: "Transaction Date" is the date, not the description; "Debit Amount" is a debit, not the amount
export const HEADERS = [
  ['date', ['transaction date', 'posting date', 'posted date', 'date']], ['name', ['description', 'memo', 'payee', 'narrative', 'details', 'merchant', 'name']],
  ['debit', ['debit', 'withdrawal', 'money out', 'paid out']], ['credit', ['credit', 'deposit', 'money in', 'paid in']],
  ['balance', ['balance']], ['amount', ['amount']],
];
export const MAX_BYTES = 10 * 1024 * 1024; // the doc's 10 MB cap

export class ImportError extends Error { // Python's ValueError, for a person to read
  constructor(message) { super(message); this.name = 'ImportError'; }
}
const fail = m => { throw new ImportError(m); };

// Python's str.split() whitespace, and " ".join(s.split())
const PY_WS = /[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/u;
const words = s => String(s ?? '').split(PY_WS).filter(Boolean).join(' ');
const strip = s => String(s ?? '').replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/gu, '');

export function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
}

// Python's f"{v:.2f}": round half to even on an exact tie, and -0.0 keeps its sign
function fmt2(v) {
  if (Object.is(v, -0)) return '-0.00';
  const x = v * 100;
  if (Number.isFinite(x) && Math.abs(x % 1) === 0.5) {
    const lo = Math.floor(x), even = lo % 2 === 0 ? lo : lo + 1;
    return (even / 100).toFixed(2);
  }
  return v.toFixed(2);
}
// Python's round(v, 2), sign of zero kept
function round2(v) {
  if (!Number.isFinite(v)) return v;
  const r = Number(fmt2(v));
  return r === 0 && (v < 0 || Object.is(v, -0)) ? -0 : r;
}
const sha1 = s => createHash('sha1').update(s, 'utf8').digest('hex');

// --- accounts -----------------------------------------------------------------------------------

export function addAccount(db, name, institution, kind = 'checking', owner = 'me', mask = null) {
  name = words(name); institution = words(institution);
  if (!name || name.length > MAX_NAME || !institution || institution.length > MAX_NAME) {
    fail(`an account needs a name and an institution of 1 to ${MAX_NAME} characters`);
  }
  if (!Object.hasOwn(KINDS, kind)) fail(`--type is one of ${Object.keys(KINDS).join(', ')}`);
  if (db.prepare('SELECT 1 FROM accounts WHERE name=? COLLATE NOCASE').get(name)) fail(`an account named ${name} already exists`);
  const itemId = `manual:${slug(institution)}`;
  const accountId = `${itemId}:${slug(name)}`;
  const [typ, sub] = KINDS[kind];
  if (db.prepare('SELECT 1 FROM accounts WHERE account_id=?').get(accountId)) {
    fail(`the id ${accountId} is taken by another account whose name reads the same once punctuation is dropped; pick a name that differs in letters or digits`);
  }
  join(db, () => {
    const filed = filing(db, owner); // joint is an account's owner, not a member the bank can be filed under
    db.prepare('INSERT OR IGNORE INTO owners (owner) VALUES (?)').run(filed);
    db.prepare("INSERT INTO items (item_id, institution, owner, source) VALUES (?,?,?,'manual') ON CONFLICT(item_id) DO NOTHING").run(itemId, institution, filed);
    db.prepare('INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES (?,?,?,?,?,?,?)')
      .run(accountId, itemId, name, typ, sub, mask ? String(mask).slice(-4) : null, owner);
  });
  // ON CONFLICT DO NOTHING above: a second account at a bank keeps the institution the first one spelled, so report the
  // row that is actually there rather than the string this call was handed.
  const stored = db.prepare('SELECT institution FROM items WHERE item_id=?').get(itemId).institution;
  return { account_id: accountId, item_id: itemId, name, institution: stored, type: typ, subtype: sub, owner };
}

// Any account by id, else by name (case-insensitive; a manual one first when a Plaid account shares it), with its bank and
// how many transactions it holds.
export function lookupAccount(db, ref) {
  return db.prepare('SELECT a.account_id, a.item_id, a.name, a.type, i.source, i.institution, '
    + '(SELECT count(*) FROM transactions t WHERE t.account_id=a.account_id) AS transactions FROM accounts a JOIN items i ON i.item_id=a.item_id '
    + "WHERE a.account_id=? OR a.name=? COLLATE NOCASE ORDER BY a.account_id=? DESC, i.source='manual' DESC LIMIT 1").get(String(ref), words(ref), String(ref)) ?? null;
}

// The household's type for any account (Plaid or manual), by id or name; null restores what Plaid (or add) said.
export function setType(db, ref, kind) {
  if (kind !== null && !Object.hasOwn(KINDS, kind)) fail(`the type is one of ${Object.keys(KINDS).join(', ')}`);
  const r = lookupAccount(db, ref);
  if (!r) fail(`no account ${JSON.stringify(String(ref))}`);
  join(db, () => {
    db.prepare('UPDATE accounts SET source_type=COALESCE(source_type, type), source_subtype=COALESCE(source_subtype, subtype) WHERE account_id=?').run(r.account_id);
    if (kind === null) db.prepare('UPDATE accounts SET type_override=NULL, type=source_type, subtype=source_subtype WHERE account_id=?').run(r.account_id);
    else db.prepare('UPDATE accounts SET type_override=?, type=?, subtype=? WHERE account_id=?').run(kind, ...KINDS[kind], r.account_id);
  });
  return db.prepare('SELECT account_id, name, type, subtype, type_override, source_type AS bank_type, source_subtype AS bank_subtype FROM accounts WHERE account_id=?').get(r.account_id);
}

// A manual account by id or name (case-insensitive). Imports into a Plaid account would fight the sync.
export function findAccount(db, ref) {
  const r = lookupAccount(db, ref);
  if (!r) fail(`no account ${JSON.stringify(String(ref))}`);
  if (r.source !== 'manual') fail(`${r.name} is synced from Plaid; imports go into a manual account`);
  return r;
}

// What a manual account is worth today, for a file that carried no running balance. What is owed on a card or loan is
// a positive number, as Plaid reports it.
export function setBalance(db, ref, balance, now = null) {
  const r = findAccount(db, ref);
  if (typeof balance !== 'number' || !Number.isFinite(balance)) fail('the balance has to be a number, like 1200 or 1234.56');
  if (r.type === 'credit' || r.type === 'loan') balance = Math.abs(balance);
  db.prepare('INSERT OR REPLACE INTO balances (account_id, as_of, current, available) VALUES (?,?,?,?)')
    .run(r.account_id, now || nowLocal(), balance, r.type === 'depository' ? balance : null);
  return { account_id: r.account_id, name: r.name, balance };
}

// --- parsing ------------------------------------------------------------------------------------

// Python's csv.reader over io.StringIO(text), the excel dialect, not strict: quoted fields may hold commas and line
// breaks, "" is a quote, and a stray quote inside an unquoted field is kept. One difference: a lone \r ends a row
// here, where Python raises.
export function pyCsv(text) {
  const rows = [];
  let row = [], field = '', state = 'start';
  const save = () => { row.push(field); field = ''; };
  const end = () => { rows.push(row); row = []; };
  for (let i = 0; i <= text.length; i++) {
    const c = i < text.length ? text[i] : null; // null: the end of the data
    const nl = c === '\n' || c === '\r';
    switch (state) {
      case 'start': // START_RECORD, then START_FIELD
        if (c === null) break;
        if (nl) { end(); state = 'eat'; break; }
      // falls through
      case 'field':
        if (c === null || nl) { save(); end(); state = c === null ? 'start' : 'eat'; } else if (c === '"') state = 'quoted';
        else if (c === ',') save();
        else { field += c; state = 'in'; }
        break;
      case 'in':
        if (c === null || nl) { save(); end(); state = c === null ? 'start' : 'eat'; } else if (c === ',') { save(); state = 'field'; } else field += c;
        break;
      case 'quoted':
        if (c === null) { save(); end(); state = 'start'; } else if (c === '"') state = 'quote'; else field += c;
        break;
      case 'quote': // a quote inside a quoted field
        if (c === '"') { field += '"'; state = 'quoted'; } else if (c === ',') { save(); state = 'field'; } else if (c === null || nl) { save(); end(); state = c === null ? 'start' : 'eat'; } else { field += c; state = 'in'; }
        break;
      case 'eat': // after a line break: \r\n is one
        if (c === null) state = 'start';
        else if (c === '\n' && text[i - 1] === '\r') { /* the \n of \r\n */ } else { state = 'start'; i--; }
        break;
    }
  }
  // an empty line between rows reads as [] in Python; a blank row here is [] too ('start' + newline pushes an empty row)
  return rows;
}

// strptime for DATE_FORMATS: Python's _strptime regexes (IGNORECASE, whitespace in the format matching \s+), then a real date
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DIRECTIVE = { Y: '(\\d\\d\\d\\d)', m: '(1[0-2]|0[1-9]|[1-9])', d: '(3[01]|[12]\\d|0[1-9]|[1-9]| [1-9])', y: '(\\d\\d)', b: `(${MONTHS.join('|')})` };
const compiled = new Map();
function strptimeRe(fmt) {
  if (!compiled.has(fmt)) {
    const order = [];
    const src = fmt.replace(/%([Ymdyb])|(\s+)|([.*+?^${}()|[\]\\/-])/g, (m, d, ws, esc) => {
      if (d) { order.push(d); return DIRECTIVE[d]; }
      if (ws) return '\\s+';
      return `\\${esc}`;
    });
    compiled.set(fmt, { re: new RegExp(`^${src}$`, 'i'), order });
  }
  return compiled.get(fmt);
}
const pad = (n, w = 2) => String(n).padStart(w, '0');
function strptime(s, fmt) {
  const { re, order } = strptimeRe(fmt), m = re.exec(s);
  if (!m) return null;
  let y, mo, d;
  order.forEach((k, i) => {
    const v = m[i + 1];
    if (k === 'Y') y = Number(v);
    else if (k === 'y') { const n = Number(v); y = n <= 68 ? 2000 + n : 1900 + n; } else if (k === 'm') mo = Number(v);
    else if (k === 'd') d = Number(v.trim());
    else if (k === 'b') mo = MONTHS.indexOf(v.toLowerCase()) + 1;
  });
  if (!(y >= 1 && y <= 9999) || !(mo >= 1 && mo <= 12) || !(d >= 1)) return null;
  const dim = new Date(Date.UTC(2000, mo, 0)).getUTCDate() + (mo === 2 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? -1 : 0);
  if (d > dim) return null;
  return `${pad(y, 4)}-${pad(mo)}-${pad(d)}`;
}

export function parseDate(s, formats = DATE_FORMATS) {
  s = strip(s);
  for (const f of formats) {
    const d = strptime(s, f);
    if (d) return d;
  }
  return null;
}

// '1,234.56', '$-12.00', '(12.00)', '12.00 DR' → a number; anything else null. Parentheses, a minus, DR: negative.
export function parseMoney(s) {
  const m = /^(\()?(-)?(\d+(?:\.\d+)?|\.\d+)(-)?(\))?(CR|DR)?$/i.exec(String(s || '').replace(/[\s$,]/gu, ''));
  if (!m) return null;
  const v = Number(m[3]);
  return m[1] || m[2] || m[4] || (m[6] || '').toUpperCase() === 'DR' ? -v : v;
}

function columns(header) {
  const low = header.map(h => strip(h).toLowerCase()), cols = {};
  for (const [role, keys] of HEADERS) {
    for (const k of keys) {
      const taken = Object.values(cols);
      const hit = low.findIndex((h, i) => h.includes(k) && !taken.includes(i));
      if (hit >= 0) { cols[role] = hit; break; }
    }
  }
  return cols;
}

// No header: the first date cell is the date, the first money cell the amount, a second money cell the balance, the
// longest other cell the description.
function infer(row, formats = DATE_FORMATS) {
  const dates = row.map((c, i) => (parseDate(c, formats) ? i : -1)).filter(i => i >= 0);
  const monies = row.map((c, i) => (!dates.includes(i) && parseMoney(c) !== null ? i : -1)).filter(i => i >= 0);
  const texts = row.map((c, i) => (!dates.includes(i) && !monies.includes(i) && strip(c) ? i : -1)).filter(i => i >= 0);
  if (!dates.length || !monies.length) return {};
  const cols = { date: dates[0], amount: monies[0] };
  if (monies.length > 1) cols.balance = monies.at(-1);
  if (texts.length) cols.name = texts.reduce((a, i) => (row[i].length > row[a].length ? i : a), texts[0]);
  return cols;
}

const hasAmount = c => 'amount' in c || 'debit' in c || 'credit' in c;

// The file's rows, its header and where it starts: Finnamon's parse up to the column guess
function frame(text) {
  const rows = pyCsv(String(text).replace(/^\ufeff+/, '')).filter(r => r.some(c => strip(c)));
  if (!rows.length) fail('the file is empty');
  const header = !rows[0].some(c => parseDate(c));
  let start = 0;
  if (header) { // Bank of America puts a summary block (beginning balance, totals) above the header: the header is the first row that names a date and an amount
    const i = rows.slice(0, SUMMARY_LINES).findIndex(r => {
      if (r.some(c => parseDate(c))) return false;
      const c = columns(r);
      return 'date' in c && hasAmount(c);
    });
    start = i >= 0 ? i : 0;
  }
  return { rows: rows.slice(start), header, start };
}

// The signature a mapping is saved under: the header row, each cell trimmed, lowercased and spaced once. A file with no
// header is known by how many cells its first row has.
export function headerSig(f) {
  return f.header ? JSON.stringify(f.rows[0].map(c => words(c).toLowerCase())) : `headerless:${f.rows[0].length}`;
}

// {rows: [{date, amount (bank sign), name, balance, raw}], skipped, header, columns: {role: header or index}}.
// Errors never quote the file. mapping (Star Quest's): { columns: {role: index}, date_format: 'dmy' | null } in place
// of the guess.
export function parse(text, mapping = null) {
  const { rows, header } = frame(text);
  const formats = mapping?.date_format === 'dmy' ? DATE_FORMATS_DMY : DATE_FORMATS;
  const cols = mapping ? cleanColumns(mapping.columns, rows[0].length) : header ? columns(rows[0]) : infer(rows[0]);
  if (!('date' in cols) || !hasAmount(cols)) {
    fail(`could not find a date and an amount column (${header ? 'header' : 'first'} row has ${rows[0].length} cells); `
      + 'expected a bank\'s CSV export with date, description, amount (or debit and credit) columns');
  }
  const out = [];
  let skipped = 0;
  for (const r of header ? rows.slice(1) : rows) {
    const cell = role => (role in cols && cols[role] < r.length ? strip(r[cols[role]]) : '');
    const date = parseDate(cell('date'), formats);
    let amt, intZero = false;
    if ('amount' in cols) amt = parseMoney(cell('amount'));
    else {
      const d = parseMoney(cell('debit')), c = parseMoney(cell('credit'));
      // a debit column holds money out, whatever its sign. Python's (c or 0) - abs(d or 0) is the int 0 when both are
      // empty or zero, and -0 of an int is 0: the id must say 0.00 then, not -0.00
      intZero = !c && !d;
      amt = d === null && c === null ? null : (c || 0) - Math.abs(d || 0);
    }
    if (date === null || amt === null) { skipped++; continue; }
    const row = { date, amount: intZero ? 0 : amt, name: words(cell('name')) || '(no description)', balance: parseMoney(cell('balance')), raw: r };
    if (intZero) Object.defineProperty(row, 'intZero', { value: true });
    out.push(row);
  }
  const named = Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, header ? strip(rows[0][v]) : v]));
  return { rows: out, skipped, header, columns: named };
}

// A saved mapping's columns, kept to the roles parse knows and to cells the file has
const ROLES = ['date', 'name', 'debit', 'credit', 'balance', 'amount'];
function cleanColumns(given, width) {
  const cols = {};
  for (const role of ROLES) {
    const i = given?.[role];
    if (Number.isInteger(i) && i >= 0 && i < width) cols[role] = i;
  }
  if ('amount' in cols) { delete cols.debit; delete cols.credit; }
  return cols;
}

// What the column-matching step shows for a CSV: the header (or none), its signature, Finnamon's guess, the date order
// the dates suggest, and each column with its first three values. Never a whole row beyond those three.
export function layout(text) {
  const f = frame(text);
  const width = Math.max(...f.rows.slice(0, 50).map(r => r.length));
  const data = f.header ? f.rows.slice(1) : f.rows;
  const guess = f.header ? columns(f.rows[0]) : infer(f.rows[0]);
  const cols = Array.from({ length: width }, (_, i) => ({
    index: i, header: f.header ? strip(f.rows[0][i] ?? '') : null,
    examples: data.slice(0, 3).map(r => strip(r[i] ?? '')),
  }));
  let dateFormat = null;
  if ('date' in guess || data.length) {
    const di = 'date' in guess ? guess.date : cols.findIndex(c => c.examples.some(x => parseDate(x, DATE_FORMATS_DMY)));
    const sample = di >= 0 ? data.slice(0, 200).map(r => strip(r[di] ?? '')).filter(Boolean) : [];
    const mdy = sample.filter(x => parseDate(x)).length, dmy = sample.filter(x => parseDate(x, DATE_FORMATS_DMY)).length;
    dateFormat = dmy > mdy ? 'dmy' : null;
  }
  return { header: f.header, sig: headerSig(f), rows: data.length, guess, date_format: dateFormat, columns: cols };
}

// --- OFX and QFX (Star Quest's) -----------------------------------------------------------------

export const isOfx = text => /<OFX>/i.test(String(text).slice(0, 4096)) || /^\s*OFXHEADER/i.test(String(text));

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const unent = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m));
// A leaf's value, in SGML (<NAME>value, no closing tag) or XML (<NAME>value</NAME>)
const leaf = (block, tag) => {
  const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i').exec(block);
  return m ? words(unent(m[1])) : null;
};
const blocks = (text, tag) => {
  const out = [], re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'gi');
  for (let m; (m = re.exec(text));) out.push(m[1]);
  return out;
};
// OFX's date: YYYYMMDD[HHMMSS[.XXX]][[-5:EST]]: the day as the bank wrote it
const ofxDate = s => {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(s || '');
  return m ? strptime(`${m[1]}-${m[2]}-${m[3]}`, '%Y-%m-%d') : null;
};

// The same shape as parse(), plus the statement's closing balance (LEDGERBAL) and the account it names (its last 4
// only). One statement per file: a file with two accounts in it is refused.
export function parseOfx(text) {
  const body = String(text);
  const stmts = [...blocks(body, 'STMTRS'), ...blocks(body, 'CCSTMTRS')];
  if (!stmts.length) fail('this OFX file holds no bank or card statement');
  if (stmts.length > 1) fail(`this OFX file holds ${stmts.length} accounts' statements; download one account at a time`);
  const s = stmts[0], out = [], seen = new Set();
  let skipped = 0;
  for (const t of blocks(s, 'STMTTRN')) {
    const date = ofxDate(leaf(t, 'DTPOSTED')), amount = parseMoney(leaf(t, 'TRNAMT')), fitid = leaf(t, 'FITID');
    if (date === null || amount === null) { skipped++; continue; }
    if (fitid && seen.has(fitid)) continue; // the same transaction twice in one file is one
    if (fitid) seen.add(fitid);
    const name = leaf(t, 'NAME') || leaf(t, 'MEMO') || leaf(t, 'PAYEE') || '(no description)';
    const raw = { fitid, type: leaf(t, 'TRNTYPE'), posted: leaf(t, 'DTPOSTED'), amount: leaf(t, 'TRNAMT'), name: leaf(t, 'NAME'), memo: leaf(t, 'MEMO') };
    out.push({ date, amount, name, balance: null, raw, fitid: fitid || null });
  }
  const bal = blocks(s, 'LEDGERBAL')[0];
  const acct = leaf(s, 'ACCTID');
  return {
    rows: out, skipped, header: false, columns: {}, format: 'ofx',
    balance: bal ? parseMoney(leaf(bal, 'BALAMT')) : null, balance_date: bal ? ofxDate(leaf(bal, 'DTASOF')) : null,
    account_last4: acct ? acct.replace(/\W/g, '').slice(-4) : null, card: /<CCSTMTRS>/i.test(body),
  };
}

// --- writing ------------------------------------------------------------------------------------

// tx(), or the transaction already open (commitImport's)
const join = (db, fn) => (db.isTransaction ? fn(db) : tx(db, fn));

// [transaction_id, date, amount (Plaid's sign), name, raw_json] per row, under Finnamon's ids (an OFX row: its FITID's)
export function records(accountId, parsed, flip = false) {
  const seen = new Map(), recs = [];
  for (const r of parsed.rows) {
    let amt = round2(flip ? r.amount : -r.amount);
    if (r.intZero) amt = 0; // Python's -0 of an int is 0
    const key = `${r.date}\u0000${amt === 0 ? 0 : amt}\u0000${r.name}`;
    const n = (seen.get(key) ?? 0) + 1; // the n-th identical row of a file (two coffees) is its own transaction; the same file again is not
    seen.set(key, n);
    const tid = r.fitid
      ? `ofx:${sha1(`${accountId}|${r.fitid}`).slice(0, 20)}`
      : `import:${sha1(`${accountId}|${r.date}|${fmt2(amt)}|${r.name}|${n}`).slice(0, 20)}`;
    recs.push([tid, r.date, amt, r.name, pyDumps(r.raw)]);
  }
  return recs;
}

// --- overlap: the same row worded differently (Star Quest's) -------------------------------------
//
// Overlapping exports of one bank can word one transaction differently: the store has held a row's own text, and the
// same text with another row's reference appended at the end ("… REF11111 SYSTEM GENERATED REF22222 SYSTEM
// GENERATED"). The id hashes the name, so those were new ids. Here a CSV row is the same transaction as an existing
// CSV row of the account when the date and amount match and one name is the other plus whole trailing words holding a digit (case and
// spacing aside). Rows whose names are equal are left to the id's n counter: two identical rows in one file are two
// transactions, and so are two in the store.
export const normName = s => words(s).toUpperCase();
// a and b normalised: equal, or one is the other plus whole words that carry a reference (a digit somewhere): "AMAZON"
// and "AMAZON PRIME", or "TRANSFER" and "TRANSFER TO SAVINGS", on one day for one amount are two transactions
const plusRef = (short, long) => long.startsWith(`${short} `) && /\d/.test(long.slice(short.length));
export const sameRow = (a, b) => a === b || (a.length < b.length ? plusRef(a, b) : plusRef(b, a));
const moneyKey = (date, amt) => `${date}\u0000${fmt2(amt === 0 ? 0 : amt)}`;

// Siblings: two copies of one row where neither is the bare text, each the row's own text plus a DIFFERENT borrowed
// fragment ("X REF11111 SYSTEM GENERATED REF22222 SYSTEM GENERATED" and "… REF33333 INTERNET BANKING"). a and b
// normalised and different; joined only when all of these hold:
//   - they share a whole-word prefix, the row's own text, and it holds its own reference (a word with a digit);
//   - each remainder is one to three words, its first holding a digit (a reference and one or two plain words);
//   - lent(fragment, prefix) for each remainder: the whole fragment occurs in some other row of the account outside this
//     date and amount, one that is not a wording of this row (its name doesn't start with the prefix): the row the
//     reference was borrowed from.
// So "CHECK 101" / "CHECK 102", "ZELLE TO SAM REF1" / "ZELLE TO SAM REF2", or "DEBIT CARD 1234 STARBUCKS" / "DEBIT CARD
// 5678 SHELL" (card numbers recur on other rows) stay two: no own reference before the parts that differ, or no other
// row carries the whole fragment. A bare copy with one fragment (one remainder empty) is sameRow's case, not this one.
export function siblings(a, b, lent) {
  if (a === b) return false;
  const x = a.split(' '), y = b.split(' ');
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  if (!p || p === x.length || p === y.length) return false;
  if (!x.slice(0, p).some(w => /\d/.test(w))) return false;
  const ra = x.slice(p), rb = y.slice(p);
  if (ra.length > 3 || rb.length > 3 || !/\d/.test(ra[0]) || !/\d/.test(rb[0])) return false;
  const prefix = x.slice(0, p).join(' ');
  return lent(ra.join(' '), prefix) && lent(rb.join(' '), prefix);
}

// The evidence siblings() asks for, over some rows' names, indexed by each word holding a digit. lent(key) gives the
// test for one date+amount bucket: (fragment, prefix) => some row outside the bucket holds the fragment as whole words
// after some text of its own, and its name is not the prefix plus more words.
export function referenceIndex() {
  const at = new Map();
  return {
    add(key, norm) {
      for (const w of new Set(norm.split(' '))) {
        if (!/\d/.test(w)) continue;
        if (!at.has(w)) at.set(w, []);
        at.get(w).push({ key, norm });
      }
    },
    lent: key => (frag, prefix) => (at.get(frag.split(' ')[0]) || []).some(r => r.key !== key
      && ` ${r.norm} `.indexOf(` ${frag} `) > 0 && r.norm !== prefix && !r.norm.startsWith(`${prefix} `)),
  };
}

// The indexes of recs (records()) already in the account: by id, or as a row worded differently. Each existing row
// stands for one transaction once: a file row that matches claims it, and one row of each other wording related to
// its name (those are copies of the same transaction from other files), so a second identical row in the file finds
// nothing left and is new.
export function alreadyIn(db, accountId, recs) {
  const have = new Set(db.prepare('SELECT transaction_id FROM transactions WHERE account_id=?').all(accountId).map(x => x.transaction_id));
  const known = new Set(recs.map((x, i) => (have.has(x[0]) ? i : -1)).filter(i => i >= 0));
  const csv = recs.map((x, i) => i).filter(i => recs[i][0].startsWith('import:'));
  if (!csv.length) return known;
  // the account's CSV rows by date and amount, then by wording: { norm: [ids not yet claimed] }
  const buckets = new Map();
  const refs = referenceIndex(); // a sibling's evidence: the stored CSV rows and this file's own CSV rows
  for (const r of db.prepare("SELECT transaction_id, date, amount, name FROM transactions WHERE account_id=? AND transaction_id LIKE 'import:%' ORDER BY rowid").all(accountId)) {
    const k = moneyKey(r.date, round2(r.amount));
    if (!buckets.has(k)) buckets.set(k, new Map());
    const g = buckets.get(k), n = normName(r.name);
    refs.add(k, n);
    if (!g.has(n)) g.set(n, []);
    g.get(n).push(r.transaction_id);
  }
  for (const i of csv) refs.add(moneyKey(recs[i][1], recs[i][2]), normName(recs[i][3]));
  const claim = (groups, norm, own = null, key = null) => { // takes own (an id match), then one row of each other related wording
    let hit = false;
    const lent = refs.lent(key);
    for (const [n, ids] of groups) {
      if (!ids.length || !(sameRow(n, norm) || siblings(n, norm, lent))) continue;
      if (own && n === norm && ids.includes(own)) { ids.splice(ids.indexOf(own), 1); hit = true; continue; }
      if (own && n === norm) continue; // the id match's own wording: its other rows are other transactions
      ids.shift();
      hit = true;
    }
    return hit;
  };
  // id matches first, so an identical row's copies are spoken for before a new row looks
  for (const i of csv.filter(j => known.has(j))) {
    const k = moneyKey(recs[i][1], recs[i][2]), g = buckets.get(k);
    if (g) claim(g, normName(recs[i][3]), recs[i][0], k);
  }
  for (const i of csv.filter(j => !known.has(j))) {
    const k = moneyKey(recs[i][1], recs[i][2]), g = buckets.get(k);
    if (g && claim(g, normName(recs[i][3]), null, k)) known.add(i);
  }
  return known;
}

export function apply(db, accountId, parsed, { flip = false, balance = null, now = null, dryRun = false } = {}) {
  now = now || nowLocal();
  const acct = db.prepare('SELECT a.item_id, a.type, i.source FROM accounts a JOIN items i ON i.item_id=a.item_id WHERE a.account_id=?').get(accountId);
  if (!acct || acct.source !== 'manual') fail('imports go into a manual account');
  const recs = records(accountId, parsed, flip);
  const known = alreadyIn(db, accountId, recs);
  const fresh = recs.filter((x, i) => !known.has(i));
  const dates = parsed.rows.map(r => r.date).sort();
  if (balance === null || balance === undefined) {
    balance = null;
    const withBal = parsed.rows.filter(r => r.balance !== null && r.balance !== undefined);
    if (withBal.length) { // the row with the latest date; on a tie the file's order decides (an export lists newest first or last)
      const latest = withBal.map(r => r.date).sort().at(-1);
      const tied = withBal.filter(r => r.date === latest);
      balance = (parsed.rows[0].date >= parsed.rows.at(-1).date ? tied[0] : tied.at(-1)).balance;
    }
  }
  if (balance !== null && (acct.type === 'credit' || acct.type === 'loan')) balance = Math.abs(balance); // Plaid reports what is owed as a positive number
  const summary = {
    account_id: accountId, rows: recs.length, added: fresh.length, already: recs.length - fresh.length, skipped: parsed.skipped,
    from: dates[0] ?? null, to: dates.at(-1) ?? null,
    money_out: round2(recs.filter(x => x[2] > 0).reduce((s, x) => s + x[2], 0)), money_in: round2(-recs.filter(x => x[2] < 0).reduce((s, x) => s + x[2], 0)),
    balance, columns: parsed.columns,
    sample: recs.slice(0, 5).map(([, d, a, nm]) => ({ date: d, amount: a, name: nm, reads_as: a > 0 ? 'spending' : 'money in' })), dry_run: dryRun,
  };
  if (dryRun) return summary;
  join(db, () => {
    const pfcOf = db.prepare('SELECT pfc_primary, pfc_detailed FROM transactions WHERE name=? AND pfc_primary IS NOT NULL LIMIT 1'); // the same merchant on a Plaid account already has a category
    const ins = db.prepare('INSERT OR IGNORE INTO transactions (transaction_id, account_id, date, amount, name, pfc_primary, pfc_detailed, pfc_confidence, pending, raw_json) VALUES (?,?,?,?,?,?,?,?,0,?)'); // two imports of one file at once: the second is a no-op, not a constraint error
    for (const [tid, date, amt, name, raw] of fresh) {
      const pfc = pfcOf.get(name);
      ins.run(tid, accountId, date, amt, name, pfc ? pfc.pfc_primary : null, pfc ? pfc.pfc_detailed : null, pfc ? 'LOW' : null, raw);
    }
    if (balance !== null) {
      db.prepare('INSERT OR REPLACE INTO balances (account_id, as_of, current, available) VALUES (?,?,?,?)').run(accountId, now, balance, acct.type === 'depository' ? balance : null);
    }
    if (recs.length) { // a file with no readable row is not an import: the "nothing imported since" nag stays right
      db.prepare("UPDATE items SET last_synced_at=?, first_synced_at=COALESCE(first_synced_at, ?), status='good', last_error=NULL WHERE item_id=?").run(now, now, acct.item_id);
    }
  });
  if (recs.length) {
    try { resolveRecovered(db); } catch (err) { // the "nothing imported since" alert closes now, as a sync's does; never at the cost of the import
      console.error('Money: resolving recovered sync_health alerts failed:', err?.code ?? err?.name);
    }
  }
  // A bank's file has no categories: those rows count toward no budget, and money out reads as spending (a transfer too)
  // until someone says what they are. Say how many, by merchant; never guess them here.
  const unc = uncategorized(db, fresh.map(x => x[0]));
  summary.uncategorized = unc.uncategorized;
  if (unc.uncategorized) {
    summary.uncategorized_merchants = unc.merchants;
    summary.next = `${unc.uncategorized} of the new rows have no category, so they count toward no budget (and a transfer reads as spending). `
      + 'Categorize them on Home: tell Vega what a merchant is, or "transfer" for money moved between your own accounts.';
  }
  return summary;
}

// --- Star Quest: banks by file, the column mapping, the preview and the log ----------------------

// The manual item a file import may write to: a bank by file (sq_items 'file', or none, as Finnamon's own CSV banks
// are), never Plaid, SimpleFIN or the by-hand item.
export function fileBank(db, itemId) {
  const it = db.prepare('SELECT i.item_id, i.institution, i.source, s.provider FROM items i LEFT JOIN sq_items s ON s.item_id=i.item_id WHERE i.item_id=?').get(String(itemId));
  if (!it || it.source !== 'manual' || (it.provider && it.provider !== 'file')) return null;
  return it;
}

// Add an account → From a file: a manual account the way imports.add_account makes one, and its bank marked By file
export function addFileAccount(db, { name, institution, kind = 'checking', owner = null } = {}) {
  const item = `manual:${slug(words(institution))}`;
  const other = db.prepare('SELECT provider FROM sq_items WHERE item_id=?').get(item);
  if (other && other.provider !== 'file') fail(`${words(institution)} is already in Financial accounts another way; pick a different name for the bank`);
  return tx(db, () => {
    const r = addAccount(db, name, institution, kind, owner ?? filing(db, 'joint'));
    db.prepare("INSERT OR IGNORE INTO sq_items (item_id, provider) VALUES (?, 'file')").run(r.item_id);
    return r;
  });
}

export function savedMapping(db, itemId, sig) {
  const r = db.prepare('SELECT columns_json, amount_mode, flip, date_format, updated_at FROM sq_import_mappings WHERE item_id=? AND header_sig=?').get(itemId, sig);
  if (!r) return null;
  let cols = {};
  try { cols = JSON.parse(r.columns_json); } catch { return null; }
  return { columns: cols.roles ?? {}, headers: cols.headers ?? {}, amount_mode: r.amount_mode, flip: !!r.flip, date_format: r.date_format || null, updated_at: r.updated_at };
}

export function saveMapping(db, itemId, sig, mapping, headers = {}) {
  const roles = cleanColumns(mapping.columns, Infinity);
  db.prepare('INSERT INTO sq_import_mappings (item_id, header_sig, columns_json, amount_mode, flip, date_format, decimal, skip_rows, updated_at) '
    + "VALUES (?,?,?,?,?,?,'.',0,datetime('now','localtime')) ON CONFLICT(item_id, header_sig) DO UPDATE SET columns_json=excluded.columns_json, "
    + 'amount_mode=excluded.amount_mode, flip=excluded.flip, date_format=excluded.date_format, updated_at=excluded.updated_at')
    .run(itemId, sig, JSON.stringify({ roles, headers }), 'amount' in roles ? 'one' : 'two', mapping.flip ? 1 : 0, mapping.date_format === 'dmy' ? 'dmy' : null);
}

// A CSV's or OFX's rows, with the mapping to read a CSV by. Throws ImportError for a file that can't be read.
export function readFile(text, { format, mapping = null } = {}) {
  if (format === 'ofx' || format === 'qfx') return parseOfx(text);
  return parse(text, mapping);
}

// The preview: apply's dry run, plus each row marked new or already in, newest first, and how many new rows borrow a
// category from a merchant you've already sorted. The balance is the file's (or the account's own, unchanged).
export function previewImport(db, accountId, parsed, { flip = false } = {}) {
  const balance = parsed.format === 'ofx' ? parsed.balance : null;
  const s = apply(db, accountId, parsed, { flip, balance, dryRun: true });
  const recs = records(accountId, parsed, flip);
  const known = alreadyIn(db, accountId, recs);
  const pfc = db.prepare('SELECT 1 FROM transactions WHERE name=? AND pfc_primary IS NOT NULL LIMIT 1');
  let categorized = 0;
  const rows = recs.map(([, date, amount, name], i) => {
    const already = known.has(i);
    if (!already && pfc.get(name)) categorized++;
    return { date, amount, name, balance: parsed.rows[i].balance ?? null, already, i };
  });
  // newest first; within a day the file's own order, newest-first files kept as they are
  const newestFirst = parsed.rows.length > 1 && parsed.rows[0].date >= parsed.rows.at(-1).date;
  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : newestFirst ? a.i - b.i : b.i - a.i));
  const current = db.prepare('SELECT current FROM balances WHERE account_id=? AND current IS NOT NULL ORDER BY as_of DESC LIMIT 1').get(accountId)?.current ?? null;
  return {
    added: s.added, already: s.already, skipped: s.skipped, from: s.from, to: s.to, money_in: s.money_in, money_out: s.money_out,
    balance: s.balance, balance_from_file: s.balance !== null, current_balance: current, categorized,
    sample: s.sample, rows: rows.map(({ i, ...r }) => r),
  };
}

// Commit: apply's writes and the sq_imports row in one transaction. file: { name, sha256, format }.
// balance: what the account stands at today, typed by the person for a file that carries none (Finnamon's --balance)
export function commitImport(db, itemId, accountId, parsed, file, { flip = false, now = null, balance: given = null } = {}) {
  const at = now || nowLocal();
  const balance = given ?? (parsed.format === 'ofx' ? parsed.balance : null);
  const s = tx(db, () => {
    const s = apply(db, accountId, parsed, { flip, balance, now: at });
    db.prepare('INSERT INTO sq_imports (item_id, account_id, file_name, file_sha256, format, rows_new, rows_skipped, rows_bad, first_date, last_date, closing_balance, at) '
      + 'VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(itemId, accountId, file.name, file.sha256, file.format, s.added, s.already, s.skipped, s.from, s.to, s.balance, at);
    return s;
  });
  // the file's rows may make (or end) a recurring stream; the readers see it now, the alerts at the next count
  if (s.added) recurring.refreshQuietly(db, at);
  return s;
}

// The last file imported into each account of a bank, and the bank's remembered columns (the newest mapping)
export function bankFiles(db, itemIds) {
  const last = db.prepare('SELECT account_id, file_name, format, rows_new, rows_skipped, first_date, last_date, at FROM sq_imports WHERE item_id=? ORDER BY at DESC, id DESC');
  const map = db.prepare('SELECT columns_json FROM sq_import_mappings WHERE item_id=? ORDER BY updated_at DESC LIMIT 1');
  const newest = db.prepare('SELECT max(t.date) AS d FROM transactions t JOIN accounts a ON a.account_id=t.account_id WHERE a.item_id=?');
  let lastImport = null, columnsRemembered = null, newestRow = null;
  const perAccount = {};
  for (const id of itemIds) {
    for (const r of last.all(id)) {
      if (!lastImport || r.at > lastImport.at) lastImport = r;
      if (r.account_id && !perAccount[r.account_id]) perAccount[r.account_id] = r;
    }
    const m = map.get(id);
    if (m && !columnsRemembered) {
      try {
        const j = JSON.parse(m.columns_json);
        columnsRemembered = ROLES.filter(k => k in (j.roles ?? {})).map(k => j.headers?.[k] || ROLE_WORD[k]);
      } catch { /* a bad row: nothing remembered */ }
    }
    const n = newest.get(id).d;
    if (n && (!newestRow || n > newestRow)) newestRow = n;
  }
  return { last_import: lastImport, accounts: perAccount, columns: columnsRemembered, newest: newestRow };
}
const ROLE_WORD = { date: 'Date', name: 'Description', amount: 'Amount', debit: 'Money out', credit: 'Money in', balance: 'Balance' };

// --- the stale-file note ------------------------------------------------------------------------
//
// Nothing here: the doc's file_stale note is Finnamon's own sync_health rule (detectors/rules/sync_health.sql), which
// raises 'health:<item>:import' for a manual Item with no import in import_max_age_days (default 35). commitImport
// stamps items.last_synced_at as apply does, so an import clears it (detect.resolveRecovered), and M7's routing posts
// it to the Bulletin as a note under Money ("A file to import", alerts.render). The page counts a bank as a file to
// import on the same setting (purse.js: file.stale_days).
