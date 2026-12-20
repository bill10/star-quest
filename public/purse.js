// The Purse, the Financial accounts key, the accounts modal and an account's detail, on the Backpack
// (docs/designs/money-v2.md, journey 3 to 8). It reads /api/money/purse, /api/money/accounts and /api/money/accounts/:id
// (server/money/purse.js, Finnamon's own tables through the ported net worth). With Finance not installed, or the
// server unable to answer, the purse and the key stay hidden and nothing else on the page changes.
//
// Per browser (localStorage, each read and write guarded): the purse open or closed (sq-purse), the trend's range
// (sq-purse-range, in weeks) and hidden amounts (sq-veil). Hiding amounts is for someone looking at the screen; it is
// not a security boundary. The budgets strip and the all-budgets modal read /api/money/budgets (M8). Each ledger row
// opens its modal from /api/money/ledger/:kind, with the category picker on every transaction, and things you own or
// owe by hand are added, updated and removed through /api/money/assets (M9).

import { infotip } from './infotip.js';

const $ = s => document.querySelector(s);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: lasts until the page closes */ } },
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const DOTS = '$••••';
let veiled = store.get('sq-veil') === '1';
const v = s => (veiled ? DOTS : s);
const whole = n => `$${Math.round(Math.abs(Number(n) || 0)).toLocaleString('en-US')}`;
const inCredit = n => Math.round(Number(n) || 0) < 0; // debts that net to a credit (overpaid): a minus, as the account's own row reads, never "owed"
const cents = n => `$${Math.abs(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Finnamon's times are local 'YYYY-MM-DD HH:MM:SS' text
const parse = s => (s ? new Date(String(s).replace(' ', 'T').slice(0, 19) + (String(s).length <= 10 ? 'T00:00:00' : '')) : null);
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => dayKey(new Date());
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return dayKey(d); };
const shortDay = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const hhmm = d => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
// "07:40 today", "yesterday", "18 Nov"
function when(s, { time = true } = {}) {
  const d = parse(s);
  if (!d || Number.isNaN(+d)) return '';
  const k = dayKey(d);
  if (k === today()) return time && String(s).length > 10 ? `${hhmm(d)} today` : 'today';
  if (k === yesterday()) return 'yesterday';
  return shortDay(d) + (d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : '');
}

// The next count: "in a minute or so", "at 13:40", "tomorrow at 01:40", "22 Nov"
function nextWhen(s) {
  const d = parse(s);
  if (!d || Number.isNaN(+d)) return 'soon';
  if (d - Date.now() < 120e3) return 'in a minute or so';
  const t = new Date(); t.setDate(t.getDate() + 1);
  if (dayKey(d) === today()) return `at ${hhmm(d)}`;
  if (dayKey(d) === dayKey(t)) return `tomorrow at ${hhmm(d)}`;
  return shortDay(d);
}

async function api(path, body) {
  const r = await fetch(path, body === undefined
    ? { headers: { 'X-Star-Quest': '1' } }
    : { method: 'POST', headers: { 'X-Star-Quest': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, code: data?.code });
  return data;
}

// ---------- what an account is called, from Finnamon's Accounts window (web/public/app.js kindOf, acctName) ----------
const KIND = { checking: 'Checking', savings: 'Savings', 'cash management': 'Cash management', 'money market': 'Money market', cd: 'CD', hsa: 'HSA',
  prepaid: 'Prepaid', paypal: 'PayPal', 'credit card': 'Credit card', ira: 'IRA', roth: 'Roth IRA', 'roth 401k': 'Roth 401(k)', '401k': '401(k)',
  '403b': '403(b)', '457b': '457(b)', 529: '529 plan', brokerage: 'Brokerage', 'non-taxable brokerage account': 'Brokerage', pension: 'Pension',
  mortgage: 'Mortgage', 'home equity': 'Home equity', 'line of credit': 'Line of credit', student: 'Student loan', auto: 'Auto loan', loan: 'Loan' };
const TYPE = { depository: 'Bank account', credit: 'Credit', loan: 'Loan', investment: 'Investment', brokerage: 'Investment' };
const cap = x => (x ? x[0].toUpperCase() + x.slice(1) : '');
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : '');
const kindOf = a => { const sub = String(a.subtype || '').toLowerCase(); return own(KIND, sub) || (sub !== 'other' && cap(sub)) || own(TYPE, a.type) || cap(a.type || ''); };
const ACRO = new Set(['USAA', 'AMEX', 'HSBC', 'BBVA', 'NFCU', 'HELOC', 'FDIC', 'SIPC', 'UTMA', 'UGMA']);
const tidy = n => (/\p{Ll}/u.test(n) ? n : n.replace(/\p{Lu}{4,}/gu, w => (ACRO.has(w) ? w : w[0] + w.slice(1).toLowerCase())));
function acctName(a) { // "IRA portfolio - 5321" with mask 5321 reads the number twice: drop it from the name
  const n = tidy(String(a.name || '').trim()), m = /^\d+$/.test(a.mask || '') ? a.mask : '';
  const cut = m ? n.replace(new RegExp(`[\\s(#*.·–/:-]+x?${m}\\)?$`, 'i'), '').trim() : n;
  return cut || n;
}

// ---------- the purse ----------
const purseEl = $('#purse'), body = $('#purse-body'), fold = $('#fold'), eye = $('#eye');
let data = null, accts = null, range = [13, 26, 52].includes(+store.get('sq-purse-range')) ? +store.get('sq-purse-range') : 26;
const put = (k, ...nodes) => { for (const e of purseEl.querySelectorAll(`[data-k="${k}"]`)) e.replaceChildren(...nodes.map(n => (n?.cloneNode ? n.cloneNode(true) : n))); };
const signWord = n => (n < 0 ? 'down' : 'up');

function drawPurse() {
  const p = data;
  purseEl.hidden = false;
  purseEl.classList.toggle('empty', !!p.empty);
  eye.hidden = fold.hidden = !!p.empty;
  if (p.empty) {
    setOpen(false, false);
    put('when', '');
    put('nw0', 'No banks yet');
    const add = el('button', 'lnk', 'Add an account'), a = el('a', 'lnk', 'bring your Finnamon database');
    const over = p.has_data ? [el('span', 'since', ' with SimpleFIN or Plaid.')] // bringing over would replace what is there
      : [el('span', 'since', ' with SimpleFIN or Plaid, or '), a, el('span', 'since', ' over in Settings.')];
    add.type = 'button';
    add.dataset.addAccount = ''; // clicked by delegation: put() clones, which drops listeners
    a.href = 'settings.html#money-h';
    put('chg', add, ...over);
    return;
  }
  put('when', p.counted_at ? `counted ${when(p.counted_at)}` : '');
  put('nw0', v(whole(p.net_worth)));
  put('nw', v(whole(p.net_worth)));
  if (p.net_worth < 0) for (const e of purseEl.querySelectorAll('[data-k=nw0], [data-k=nw]')) e.prepend(veiled ? '' : '−');
  const c = p.change, since = c ? shortDay(parse(c.since)) : '';
  const pct = c?.pct == null ? '' : ` (${Math.abs(c.pct).toFixed(1)}%)`; // up or down is said by the word or the arrow
  put('chg', ...(c ? [veiled ? `${signWord(c.amount)} $••••` : `${signWord(c.amount)} ${whole(c.amount)}${pct}`, el('span', 'since', ` since ${since}`)] : [el('span', 'since', 'No change to show until a day has gone by')]));
  put('chg2', ...(c ? [el('span', 'arrow', c.amount < 0 ? '↓' : '↑'), el('b', null, veiled ? '$•••• (••%)' : `${whole(c.amount)}${pct}`), ` since ${since}`] : ['The change shows once there are two days of balances.']));
  purseEl.querySelector('.arrow')?.setAttribute('aria-hidden', 'true');
  // The ledger: each share is of total assets, as in Finnamon, so Liabilities can read 42% owed
  const L = p.ledger, tb = purseEl.querySelector('.nw-ledger tbody');
  tb.replaceChildren();
  for (const [k, label, icon] of [['cash', 'Cash', 'i-cash'], ['investments', 'Investments', 'i-grow'], ['property', 'Property', 'i-house'], ['liabilities', 'Liabilities', 'i-card']]) {
    const tr = el('tr', k === 'liabilities' ? 'owed-row' : null);
    tr.dataset.ledger = k;
    const th = el('th'), open = el('button', 'lr'); // the row opens that kind's accounts and transactions (journey 15)
    th.scope = 'row';
    open.type = 'button';
    open.append(el('i', `i ${icon}`), label);
    open.setAttribute('aria-label', `${label}: open its ${k === 'property' ? 'things and their values' : 'accounts and transactions'}`);
    open.addEventListener('click', () => openLedger(k));
    const row = el('div', 'lrw'); // the button stretches over it (money.css), so the mark beside it and the chevron sit in its row
    row.append(open);
    if (k === 'property') row.append(infotip('Your estimate, set by hand', 'About Property'));
    row.append(el('i', 'chev'));
    th.append(row);
    const amt = el('td', 'amt');
    if (k !== 'liabilities') amt.append(v(whole(L[k])));
    else if (inCredit(L[k])) amt.append(v(`−${whole(L[k])}`));
    else amt.append(v(whole(L[k])), el('em', null, ' owed'));
    tr.append(th, amt, el('td', 'pct', veiled ? '••%' : L.assets ? `${Math.round(L[k] / L.assets * 100)}%` : '–'));
    tb.append(tr);
  }
  const need = p.banks_needing_login;
  let foot = p.counted_at ? '' : 'Not counted yet.'; // when it was counted is in the purse's heading
  if (need.length) foot += ` ${need.length === 1 ? `${need[0].name} needs` : `${plural(need.length, 'bank')} need`} a new login, so ${plural(p.stale_accounts, 'account')} ${p.stale_accounts === 1 ? 'shows its' : 'show their'} last balance.`;
  if (p.counting === 'on' && p.next_count) foot += ` Next count ${nextWhen(p.next_count)}.`;
  else if (p.counting === 'no_keys') foot += ' Counting waits for the Plaid keys.';
  put('counted', foot.trim());
  for (const b of purseEl.querySelectorAll('.pt-foot [data-accounts]')) b.textContent = 'Accounts';
  drawTrend();
  drawBudgetStrip();
}

function setOpen(open, remember = true) {
  body.hidden = !open;
  purseEl.classList.toggle('open', open);
  fold.setAttribute('aria-expanded', open);
  purseEl.querySelector('.pb-t').textContent = open ? 'Purse' : 'Net worth';
  fold.querySelector('.lbl').textContent = open ? 'Close the purse' : 'Open the purse';
  if (remember) store.set('sq-purse', open ? 'open' : 'closed');
  if (open && data && !data.empty) drawTrend();
}
fold.addEventListener('click', () => setOpen(body.hidden));
// G opens and closes it: never while typing, with a dialog open, or a chord
addEventListener('keydown', e => {
  if (e.key.toLowerCase() !== 'g' || e.metaKey || e.ctrlKey || e.altKey || e.repeat || purseEl.hidden || fold.hidden) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open], :popover-open')) return;
  e.preventDefault();
  setOpen(body.hidden);
});

// The trend: one line in the accent, week by week, ending at the last count; hover a week for its figure
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (t, a = {}) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
const compact = (n, step) => { const a = Math.abs(n), s = n < 0 ? '−' : ''; if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(step < 1e4 ? 3 : 2)}M`; if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(step < 100 ? 1 : 0)}K`; return `${s}$${Math.round(a)}`; };
function drawTrend() {
  const svg = purseEl.querySelector('.trend svg');
  for (const b of purseEl.querySelectorAll('.range button')) b.setAttribute('aria-pressed', +b.dataset.r === range);
  const pts = (data?.trend ?? []).slice(-(range + 1));
  svg.replaceChildren();
  if (pts.length < 2) {
    svg.setAttribute('viewBox', '0 0 640 60');
    const t = svgEl('text', { class: 'tick', x: 0, y: 30 });
    t.textContent = 'The trend starts once there are two weeks of balances.';
    svg.append(t);
    svg.setAttribute('aria-label', 'Not enough history for a trend yet.');
    return;
  }
  const W = 640, H = 220, L = 6, R = 64, T = 14, B = 26, vals = pts.map(p => p.net_worth);
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo || Math.abs(hi) || 1) * 0.12, y0 = lo - pad, y1 = hi + pad;
  const X = i => L + (W - L - R) * i / (pts.length - 1), Y = val => T + (H - T - B) * (1 - (val - y0) / (y1 - y0));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const defs = svgEl('defs'), g = svgEl('linearGradient', { id: 'nwfill', x1: 0, x2: 0, y1: 0, y2: 1 });
  g.append(svgEl('stop', { offset: 0, 'stop-color': 'var(--c)', 'stop-opacity': 0.2 }), svgEl('stop', { offset: 1, 'stop-color': 'var(--c)', 'stop-opacity': 0 }));
  defs.append(g);
  svg.append(defs);
  for (let k = 0; k < 3; k++) {
    const val = y0 + (y1 - y0) * (k + 0.5) / 3, y = Y(val);
    svg.append(svgEl('line', { class: 'grid', x1: L, x2: W - R, y1: y, y2: y }));
    const tx = svgEl('text', { class: 'tick', x: W - R + 8, y: y + 4 });
    tx.textContent = veiled ? '$••' : compact(val, (y1 - y0) / 3);
    svg.append(tx);
  }
  let last = -1;
  pts.forEach((p, i) => {
    const m = parse(p.week).getMonth();
    if (m !== last && i > 0) {
      const tx = svgEl('text', { class: 'tick', x: X(i), y: H - 6, 'text-anchor': 'middle' });
      tx.textContent = parse(p.week).toLocaleString('en-US', { month: 'short' });
      svg.append(tx);
    }
    last = m;
  });
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p.net_worth).toFixed(1)}`).join(' ');
  svg.append(svgEl('path', { class: 'area', d: `${line} L${X(pts.length - 1)} ${H - B} L${X(0)} ${H - B} Z` }), svgEl('path', { class: 'nw', d: line }));
  svg.append(svgEl('circle', { class: 'end', cx: X(pts.length - 1), cy: Y(pts.at(-1).net_worth), r: 4 }));
  const w = (W - L - R) / pts.length;
  pts.forEach((p, i) => {
    const c = svgEl('rect', { class: 'hit', x: X(i) - w / 2, y: T, width: w, height: H - T - B });
    const t = svgEl('title');
    t.textContent = `Week to ${shortDay(parse(p.week))}: ${veiled ? DOTS : (p.net_worth < 0 ? '−' : '') + whole(p.net_worth)}`;
    c.append(t);
    svg.append(c);
  });
  const span = range === 52 ? 'year' : range === 26 ? '6 months' : '3 months';
  svg.setAttribute('aria-label', veiled ? 'Net worth over time; amounts hidden.' : `Net worth over the last ${span}: from ${whole(pts[0].net_worth)} to ${whole(pts.at(-1).net_worth)}.`);
}
for (const b of purseEl.querySelectorAll('.range button')) b.addEventListener('click', () => { range = +b.dataset.r; store.set('sq-purse-range', range); drawTrend(); });

// Hide amounts: every sum in the purse, the modal and the detail is the same dots, so not even its length shows
function veil(on) {
  veiled = on;
  document.body.classList.toggle('veiled', on);
  eye.setAttribute('aria-pressed', on);
  eye.querySelector('.lbl').textContent = on ? 'Show amounts' : 'Hide amounts';
  if (data) drawPurse();
  if (acctsDlg.open) drawAccounts();
  if (acctDlg.open && shown) drawDetail(shown);
  if (budgDlg.open) drawBudgets();
}
eye.addEventListener('click', () => { veil(!veiled); store.set('sq-veil', veiled ? '1' : ''); });

// ---------- budgets, month to date (journey 13), and every budget with Manage (journey 14) ----------
// Read from /api/money/purse (the strip) and /api/money/budgets (the modal): Finnamon's budget math, where Overall counts
// a charge two budgets share once. Manage writes through /api/money/budgets (add, the limit and period, what it counts,
// remove); every change saves as it is made and answers with the fresh budgets and purse.
const CLOSE = 0.85;
const PER = { monthly: 'a month', bimonthly: 'every 2 months', quarterly: 'a quarter', yearly: 'a year' };
const PER_SHORT = { monthly: '', bimonthly: ' / 2 mo', quarterly: ' / qtr', yearly: ' / yr' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const bName = n => (n === n.toLowerCase() ? n[0].toUpperCase() + n.slice(1) : n);
// days_left leaves today out, and today's charges still count: the last day says so rather than "0 days left"
const daysLeft = x => (x.days_left > 0 ? `${plural(x.days_left, 'day')} left` : 'last day');
const usedOf = b => (b.limit > 0 ? b.spent / b.limit : 0);
const pctTxt = p => (veiled ? '••%' : `${Math.round(p * 100)}%`);
const dm = d => `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}`;
async function send(method, path, body) {
  const r = await fetch(path, { method, headers: { 'X-Star-Quest': '1', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(out?.error || `HTTP ${r.status}`), { status: r.status });
  return out;
}

// The bar: the accent for what's spent, the bare track for what's left; over a limit hatched, the part past it marked; a
// tick at an even pace through the month
function bbar(spent, limit, pace = null) {
  const p = limit > 0 ? spent / limit : 0, over = p > 1;
  const d = el('div', `bbar${over ? ' over' : p >= CLOSE ? ' near' : ''}`);
  const f = el('span', 'fill');
  f.style.width = `${Math.max(0, Math.min(100, p * 100))}%`;
  d.append(f);
  if (over) { const o = el('span', 'past'); o.style.width = `${Math.min(45, (p - 1) / p * 100)}%`; d.append(o); }
  if (pace != null) { const t = el('span', 'pace'); t.style.left = `${pace * 100}%`; d.append(t); }
  d.setAttribute('role', 'img');
  d.setAttribute('aria-label', veiled ? 'Budget use; amounts hidden.' : `${Math.round(p * 100)}% of the limit used${over ? `, ${whole(spent - limit)} over` : ''}${pace != null ? `; an even pace would be ${Math.round(pace * 100)}% by now` : ''}.`);
  return d;
}
// Over or left, then the share used: the same words, in the same order, on every budget and Overall. No swatch before
// "over" (a hatched square read as a checkbox): the bar is hatched and the line is bold
const bState = b => (b.spent > b.limit ? [v(whole(b.spent - b.limit)), el('em', null, ' over')] : [v(whole(b.limit - b.spent)), el('em', null, ' left')]);
function overallBits(o, x, extra = []) {
  const p = o.limit > 0 ? o.spent / o.limit : 0;
  const sub = [...bState(o), ` · ${pctTxt(p)}`, ...extra]; // the days left are in the heading
  return { pace: x.day / x.days, sub };
}

function drawBudgetStrip() {
  const sec = $('#budgets'), x = data?.budgets;
  sec.hidden = !x;
  if (!x) return;
  sec.querySelector('.bud-when').textContent = `${x.month} · ${daysLeft(x)}`;
  const ov = sec.querySelector('.bud-overall');
  ov.replaceChildren();
  const top = el('p', 'bo-top'), fig = el('span', 'bo-fig amt');
  fig.append(el('strong', null, v(whole(x.overall.spent))), ` / ${v(whole(x.overall.limit))}`);
  const lab = el('b', null, 'Overall');
  lab.append(infotip('The tick on the bar is an even pace through the month.', 'About the tick'));
  top.append(lab, fig);
  const o = overallBits(x.overall, x);
  const sub = el('p', 'bo-sub');
  sub.append(...o.sub);
  ov.append(top, bbar(x.overall.spent, x.overall.limit, o.pace), sub);
  const more = el('p', 'bo-more'), rest = x.n - x.hot.length;
  if (rest > 0) { const b = el('button', 'lnk', `${rest} more on track`); b.type = 'button'; b.addEventListener('click', () => openBudgets()); more.append(b); }
  if (x.uncategorized.n) {
    if (rest > 0) more.append(' · ');
    const u = el('button', 'lnk', `Uncategorized (${x.uncategorized.n})`);
    u.type = 'button';
    u.addEventListener('click', () => openLedger('all', { uncategorized: true }));
    more.append(u);
  }
  if (more.childNodes.length) ov.append(more);
  const ul = sec.querySelector('.bud-cats');
  ul.replaceChildren();
  for (const b of x.hot) {
    const li = el('li', `bc${b.spent > b.limit ? ' over' : ''}`);
    const h = el('p', 'bc-top');
    h.append(el('b', null, bName(b.name)), el('span', 'amt', `${v(whole(b.spent))} / ${v(whole(b.limit))}${PER_SHORT[b.period] ?? ''}`));
    const st = el('p', 'bc-sub');
    st.append(...bState(b), ` · ${pctTxt(usedOf(b))}`);
    li.append(h, bbar(b.spent, b.limit), st);
    ul.append(li);
  }
  if (!x.hot.length) ul.append(el('li', 'bc calm', `Every budget is under ${Math.round(CLOSE * 100)}% of its limit.`));
}

const budgDlg = $('#budg'), bgList = $('#bg-list'), manageBtn = $('#manage'), bgNote = $('#bg-note');
let budg = null, choices = null, managing = false, pickerFor = null, pickQ = '', draft = null, removed = null, bgErr = null;
const newDraft = () => ({ name: '', limit: '', period: 'monthly', categories: new Set(), merchants: new Set() });

// What a budget counts, in words, when its name doesn't say it
function coversLine(b, always = false) {
  const cats = b.categories.map(c => c.label), ms = b.merchants;
  if (cats.length === 1 && !ms.length && cats[0].toLowerCase() === b.name.toLowerCase()) return ''; // the name already says it
  if (!cats.length && !ms.length) return 'nothing yet';
  if (cats.length === 1 && !ms.length) return cats[0];
  const m = ms.length ? `${plural(ms.length, 'merchant')}: ${ms.slice(0, 6).join(', ')}${ms.length > 6 ? ', …' : ''}` : '';
  return cats.length ? `${cats.join(', ')}${m ? `, and ${m}` : ''}` : m;
}
function windowLine(b) {
  if (b.period === 'monthly') return '';
  return `${dm(b.window_start)} to ${dm(b.window_end)}`; // the period is on the line above ("a quarter")
}

function drawBudgets() {
  budgDlg.classList.toggle('managing', managing);
  manageBtn.setAttribute('aria-pressed', managing);
  manageBtn.querySelector('span').textContent = managing ? 'Done' : 'Manage';
  bgNote.replaceChildren();
  if (removed) {
    bgNote.append(`Removed ${bName(removed.name)}. Its history is kept. `);
    const u = el('button', 'lnk', 'Undo');
    u.type = 'button';
    const r = removed;
    u.addEventListener('click', () => write('POST', '/api/money/budgets', { name: r.name, limit: r.limit, period: r.period, anchor: r.anchor, categories: r.categories.map(c => c.code), merchants: r.merchants }, { after: () => { removed = null; } }));
    bgNote.append(u);
  } else if (bgErr) bgNote.textContent = bgErr;
  bgNote.hidden = !bgNote.childNodes.length;
  const keepScroll = bgList.scrollTop;
  bgList.replaceChildren();
  if (!budg) { bgList.append(el('p', 'bg-empty', 'The budgets couldn\'t be read.')); return; }
  const x = budg;
  const when = $('#bg-when');
  when.replaceChildren(el('b', null, x.month), ` · ${daysLeft(x)}`);
  if (x.budgets.length) {
    const ov = el('section', 'bg-row overall'), t = el('p', 'bg-top'), amt = el('span', 'amt');
    amt.append(el('strong', null, v(whole(x.overall.spent))), ` / ${v(whole(x.overall.limit))}`);
    const lab = el('b', null, 'Overall');
    lab.append(infotip('Only spending counts: pay, transfers between your accounts and card payments don\'t. A budget going over goes on the Bulletin, once.', 'What counts'));
    t.append(lab, amt);
    const o = overallBits(x.overall, x);
    const os = el('p', 'bg-sub');
    os.append(...o.sub);
    ov.append(t, bbar(x.overall.spent, x.overall.limit, o.pace), os);
    bgList.append(ov);
  } else bgList.append(el('p', 'bg-empty', managing ? 'No budgets yet. Add one below.' : 'No budgets yet.'));
  const ul = el('ul', 'bg-rows');
  for (const b of x.budgets) ul.append(managing ? manageRow(b) : readRow(b));
  bgList.append(ul);
  if (managing) bgList.append(addRow());
  bgList.append(uncatRow(x.uncategorized));
  $('#bg-foot').textContent = managing ? 'Changes save as you make them. A new limit counts for the whole month. Removing a budget keeps its history.' : ''; // what counts is behind Overall's (i)
  bgList.scrollTop = keepScroll;
}

function readRow(b) {
  const li = el('li', `bg-row${b.spent > b.limit ? ' over' : ''}`);
  const top = el('p', 'bg-top');
  top.append(el('b', null, bName(b.name)), el('span', 'amt', `${v(whole(b.spent))} / ${v(whole(b.limit))}${b.period === 'monthly' ? '' : ` ${PER[b.period]}`}`));
  li.append(top);
  const cv = [coversLine(b), windowLine(b)].filter(Boolean).join(' · ');
  if (cv) li.append(el('p', 'bg-covers', cv));
  li.append(bbar(b.spent, b.limit));
  const st = el('p', 'bg-sub');
  st.append(...bState(b), ` · ${pctTxt(b.used)}`);
  if (b.top.length && !veiled) { // each merchant keeps its amount on its line
    const t3 = el('span', 'bg-top3', ' · ');
    b.top.forEach((t, i) => t3.append(...(i ? [', '] : []), el('span', 'nw', `${t.merchant} ${whole(t.total)}`)));
    st.append(t3);
  }
  li.append(st);
  return li;
}

function limitBox(label, value, period, onLimit, onPeriod) {
  const box = el('label', 'bm-lim');
  box.append(el('span', 'vh', label), el('span', 'cur', '$'));
  const inp = el('input');
  inp.inputMode = 'decimal';
  inp.autocomplete = 'off';
  if (veiled) { inp.value = ''; inp.placeholder = '••••'; inp.disabled = true; } else { inp.value = value === '' ? '' : String(+Number(value).toFixed(2)); inp.placeholder = '0'; }
  let was = inp.value;
  const commit = () => { if (inp.value.trim() !== was) { was = inp.value.trim(); onLimit(inp.value.trim()); } };
  inp.addEventListener('change', commit);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  const sel = el('select');
  sel.setAttribute('aria-label', `How often: ${label}`);
  for (const [k, t] of Object.entries(PER)) { const o = el('option', null, t); o.value = k; o.selected = k === period; sel.append(o); }
  sel.addEventListener('change', () => onPeriod(sel.value));
  box.append(inp, sel);
  return box;
}

function manageRow(b) {
  const li = el('li', `bg-row edit${b.spent > b.limit ? ' over' : ''}`);
  li.dataset.id = b.id;
  const nm = el('div', 'bm-name');
  nm.append(el('b', null, bName(b.name)), el('span', 'bg-covers', coversLine(b, true)));
  const pen = el('button', 'btn quiet bm-pen');
  pen.type = 'button';
  pen.innerHTML = '<i class="i i-edit"></i><span>What it counts</span>';
  pen.setAttribute('aria-expanded', pickerFor === b.id);
  pen.addEventListener('click', () => { pickerFor = pickerFor === b.id ? null : b.id; pickQ = ''; drawBudgets(); });
  const anchorNow = +String(budg.as_of).slice(5, 7);
  const lim = limitBox(`Limit for ${bName(b.name)}`, b.limit, b.period,
    val => write('PUT', `/api/money/budgets/${b.id}`, { limit: val }),
    per => write('PUT', `/api/money/budgets/${b.id}`, per === 'monthly' ? { period: per } : { period: per, anchor: b.period === 'monthly' ? anchorNow : b.anchor }));
  const rm = el('button', 'btn quiet bm-rm');
  rm.type = 'button';
  rm.innerHTML = '<i class="i i-x"></i><span>Remove</span>';
  rm.setAttribute('aria-label', `Remove the ${bName(b.name)} budget`);
  rm.addEventListener('click', () => write('DELETE', `/api/money/budgets/${b.id}`, undefined, { after: () => { removed = b; if (pickerFor === b.id) pickerFor = null; } }));
  li.append(nm, pen, lim, rm);
  if (pickerFor === b.id) {
    const sel = { categories: new Set(b.categories.map(c => c.code)), merchants: new Set(b.merchants) };
    li.append(picker(bName(b.name), sel, () => write('PUT', `/api/money/budgets/${b.id}`, { categories: [...sel.categories], merchants: [...sel.merchants] }, { focusPick: true })));
  }
  return li;
}

function addRow() {
  draft ??= newDraft();
  const d = draft;
  const sec = el('section', 'bg-row bm-new');
  sec.append(el('h3', null, 'Add a budget'));
  const row = el('div', 'bm-new-row');
  const nm = el('input', 'bm-nm');
  nm.placeholder = 'A name, e.g. Kids\' activities';
  nm.setAttribute('aria-label', 'Name of the new budget');
  nm.maxLength = 60;
  nm.value = d.name;
  nm.addEventListener('input', () => { d.name = nm.value; });
  const pen = el('button', 'btn quiet bm-pen');
  pen.type = 'button';
  pen.innerHTML = `<i class="i i-edit"></i><span>${d.categories.size || d.merchants.size ? `Counts ${[d.categories.size ? plural(d.categories.size, 'category', 'categories') : '', d.merchants.size ? plural(d.merchants.size, 'merchant') : ''].filter(Boolean).join(' and ')}` : 'Pick categories or merchants'}</span>`;
  pen.setAttribute('aria-expanded', pickerFor === 'new');
  pen.addEventListener('click', () => { pickerFor = pickerFor === 'new' ? null : 'new'; pickQ = ''; drawBudgets(); });
  const lim = limitBox('Limit for the new budget', d.limit, d.period, val => { d.limit = val; }, per => { d.period = per; });
  lim.querySelector('input').addEventListener('input', e => { d.limit = e.target.value; });
  const add = el('button', 'btn send');
  add.type = 'button';
  add.innerHTML = '<i class="i i-plus"></i>Add';
  add.addEventListener('click', () => write('POST', '/api/money/budgets', {
    name: d.name.trim(), limit: d.limit, period: d.period, anchor: d.period === 'monthly' ? null : +String(budg.as_of).slice(5, 7),
    categories: [...d.categories], merchants: [...d.merchants],
  }, { after: () => { draft = newDraft(); if (pickerFor === 'new') pickerFor = null; } }));
  row.append(nm, pen, lim, add);
  sec.append(row);
  if (pickerFor === 'new') sec.append(picker(d.name.trim() || 'The new budget', d, () => drawBudgets(), true));
  sec.append(el('p', 'bp-note', 'A budget can be one category, several, or merchants with no category of their own, like subscriptions. Or ask Vega on Home to suggest limits from your last three months.'));
  return sec;
}

// The picker: categories and the merchants you've paid, as chips you tick. sel is { categories: Set, merchants: Set };
// onChange runs after each tick (it saves an existing budget)
function picker(name, sel, onChange, isNew = false) {
  const box = el('div', 'bpick');
  const lab = el('label', 'search');
  lab.innerHTML = '<i class="i i-search" aria-hidden="true"></i><span class="vh">Find a category or a merchant</span>';
  const q = el('input');
  q.type = 'search';
  q.placeholder = 'Find a category or a merchant you\'ve paid';
  q.autocomplete = 'off';
  q.value = pickQ;
  lab.append(q);
  const cols = el('div', 'bp-cols');
  const fc = el('fieldset'), fm = el('fieldset');
  fc.append(el('legend', null, 'Categories'));
  fm.append(el('legend', null, 'Merchants you\'ve paid'));
  cols.append(fc, fm);
  const note = el('p', 'bp-note');
  const chip = (kind, value, text, small) => {
    const l = el('label'), c = el('input');
    c.type = 'checkbox';
    c.checked = sel[kind].has(value);
    c.dataset.kind = kind;
    c.value = value;
    c.addEventListener('change', () => { if (c.checked) sel[kind].add(value); else sel[kind].delete(value); onChange(); });
    l.append(c, text);
    if (small) l.append(el('small', null, small));
    return l;
  };
  const fill = () => {
    const n = q.value.trim().toLowerCase();
    for (const f of [fc, fm]) while (f.children.length > 1) f.lastChild.remove();
    const cs = (choices?.categories ?? []).filter(c => sel.categories.has(c.code) || (n ? `${c.label} ${c.group ?? ''}`.toLowerCase().includes(n) : c.charges > 0 && c.group));
    cs.sort((a, b) => sel.categories.has(b.code) - sel.categories.has(a.code) || b.charges - a.charges);
    for (const c of cs.slice(0, n ? 40 : 14)) fc.append(chip('categories', c.code, c.group ? c.label : `${c.label}, all of it`, c.group && n ? ` ${c.group}` : ''));
    if (fc.children.length === 1) fc.append(el('span', 'bp-none', n ? 'No category by that name.' : 'No spending in a category yet.'));
    const known = new Set((choices?.merchants ?? []).map(m => m.name.toLowerCase()));
    const ms = [...[...sel.merchants].filter(m => !known.has(m.toLowerCase())).map(m => ({ name: m, charges: 0 })), ...(choices?.merchants ?? [])]
      .filter(m => sel.merchants.has(m.name) || !n || m.name.toLowerCase().includes(n));
    ms.sort((a, b) => sel.merchants.has(b.name) - sel.merchants.has(a.name));
    for (const m of ms.slice(0, n ? 40 : 18)) fm.append(chip('merchants', m.name, m.name));
    if (fm.children.length === 1) fm.append(el('span', 'bp-none', n ? 'No merchant by that name in the last year.' : 'No merchants paid in the last year.'));
    const k = sel.categories.size, m = sel.merchants.size;
    note.textContent = `${name} counts ${k || m ? [k ? plural(k, 'category', 'categories') : '', m ? plural(m, 'merchant') : ''].filter(Boolean).join(' and ') : 'nothing yet'}${m && !k ? ', any category' : ''}.${isNew ? '' : ' Each tick saves.'}`;
  };
  q.addEventListener('input', () => { pickQ = q.value; fill(); });
  fill();
  box.append(lab, cols, note);
  return box;
}

function uncatRow(u) {
  const p = el('div', 'bg-uncat');
  if (!u.n) { p.hidden = true; return p; } // nothing to do: no line (a footer is for a warning or an action)
  p.id = 'bg-uncat';
  const line = el('p');
  line.append(el('b', null, `Uncategorized (${u.n})`), ' ', el('span', 'amt', v(cents(u.sum))), ' · in no budget · ');
  const see = el('button', 'lnk', 'Pick a category for each');
  see.type = 'button';
  see.addEventListener('click', () => openLedger('all', { uncategorized: true }));
  line.append(see);
  p.append(line);
  if (u.merchants?.length) {
    const ul = el('ul');
    ul.setAttribute('aria-label', 'Uncategorized charges by merchant');
    for (const m of u.merchants) { const li = el('li'); li.append(el('span', null, `${m.merchant} · ${plural(m.charges, 'charge')}`), el('span', 'amt', v(cents(m.total)))); ul.append(li); }
    p.append(ul);
  }
  return p;
}

// One write: the fresh budgets and purse come back and both redraw. A refusal shows its words and changes nothing.
async function write(method, path, body, { after = null, focusPick = false } = {}) {
  const focused = focusPick && document.activeElement?.matches?.('.bpick input[type=checkbox]') ? { kind: document.activeElement.dataset.kind, value: document.activeElement.value } : null;
  try {
    const r = await send(method, path, body);
    budg = r.budgets;
    data = r.purse;
    bgErr = null;
    removed = null;
    after?.();
    drawPurse();
  } catch (err) { bgErr = `Not saved: ${err.message}`; removed = null; }
  drawBudgets();
  if (focused) bgList.querySelector(`.bpick input[data-kind="${focused.kind}"][value="${CSS.escape(focused.value)}"]`)?.focus();
}

async function loadChoices() {
  try { choices = await api('/api/money/budgets/choices'); } catch { choices = { categories: [], merchants: [] }; }
}
async function openBudgets({ manage = false, uncat = false } = {}) {
  managing = manage;
  pickerFor = null;
  removed = null;
  bgErr = null;
  try { budg = await api('/api/money/budgets'); } catch (err) { budg = null; bgErr = `Couldn't read the budgets: ${err.message}`; }
  if (managing && !choices) await loadChoices();
  drawBudgets();
  if (!budgDlg.open) budgDlg.showModal();
  if (uncat) $('#bg-uncat')?.scrollIntoView({ block: 'nearest' });
}
manageBtn.addEventListener('click', async () => {
  managing = !managing;
  pickerFor = null;
  removed = null;
  bgErr = null;
  if (managing) await loadChoices();
  drawBudgets();
});
budgDlg.querySelector('[data-close]').addEventListener('click', () => budgDlg.close());
budgDlg.addEventListener('click', e => { if (e.target === budgDlg) budgDlg.close(); });
document.addEventListener('click', e => { if (e.target.closest('[data-budgets]')) openBudgets(); });

// ---------- the Financial accounts key, at the top of the ring ----------
// The whole row is one button that opens Financial accounts, with a chevron at its right edge (the ledger rows' sign
// for "this opens"). A line under it only when there is something else to do: add the first account, or fix the
// bank that needs you.
let keyLi = null;
function drawKey() {
  const ring = $('.ring .keys');
  if (!ring) return;
  if (!keyLi) {
    keyLi = el('li', 'bankkey fin opens');
    keyLi.innerHTML = '<button class="keyrow" type="button" data-accounts aria-label="Financial accounts, open" aria-describedby="fin-sum fin-via fin-state"><span class="kk"><i class="i i-bank"></i></span><span class="kbody"><b>Financial accounts</b><span class="sum" id="fin-sum"></span><span class="via" id="fin-via"></span></span><span class="state" id="fin-state"></span><i class="chev" aria-hidden="true"></i></button><span class="pair"></span>';
  }
  if (!ring.contains(keyLi)) ring.prepend(keyLi); // the ring is redrawn by backpack.js: put it back on top
  const k = data.key;
  dotLine(keyLi.querySelector('.sum'), data.empty ? [['No banks yet']] : [[`${plural(k.banks, 'bank')}, ${plural(k.accounts, 'account')}`], ...(k.synced_at ? [[`synced ${when(k.synced_at).replace(' today', '')}`]] : [])]); // the date never breaks from its word, nor a dot ends the line
  const via = [...k.providers, ...(k.files ? [`${plural(k.files, 'bank')} by file`] : [])];
  keyLi.querySelector('.via').textContent = `read only${via.length ? ` · ${via.length > 1 ? `${via.slice(0, -1).join(', ')} and ${via.at(-1)}` : via[0]}` : ''}`;
  const st = keyLi.querySelector('.state');
  const need = Math.max(k.need, k.fix?.length ?? 0); // the same banks the line under it names, a stale file included
  // Plaid banks and no Plaid keys: they aren't counted, so it doesn't "work". SimpleFIN beside them still counts: Plaid paused
  const paused = !need && data.counting === 'no_keys', pausedWord = k.providers.some(p => p !== 'Plaid') ? 'Plaid paused' : 'Paused';
  st.className = `state${need ? ' need' : paused ? ' paused' : ''}`;
  st.innerHTML = data.empty ? '' : need ? `<span class="stale-dia" aria-hidden="true"></span>${need} need${need === 1 ? 's' : ''} you` : paused ? `<span class="stale-dia" aria-hidden="true"></span>${pausedWord}` : '<i class="i i-tick"></i>Works';
  const pair = keyLi.querySelector('.pair'), act = keyAction();
  pair.replaceChildren(...(act ? [act] : []));
  pair.hidden = !act;
}
// The line under the key: a different action from opening, named as that action. None when every bank is well.
function keyAction() {
  const fix = data.key.fix ?? [];
  const button = (text, onClick) => { const b = el('button', 'btn', text); b.type = 'button'; b.addEventListener('click', onClick); return b; };
  if (data.empty || !data.key.banks) return button('Add an account', () => openAdd('pick')); // no bank, even with things by hand
  if (!fix.length) return null;
  if (fix.length > 1) {
    const words = fix.every(f => f.why === 'login') ? `${fix.length} banks need a new login` : fix.every(f => f.why === 'file') ? `${fix.length} banks need a new file` : `${fix.length} banks need you`;
    return button(words, () => { fix.forEach(f => openBanks.add(f.key)); openAccounts(); });
  }
  const [f] = fix;
  if (f.why === 'login' && f.provider === 'simplefin') { // fixed on SimpleFIN Bridge's own site, as the accounts modal's button is
    const a = outLink(`Reconnect ${f.name} on SimpleFIN`, f.bridge_url || SF_BRIDGE);
    a.className = 'btn';
    return a;
  }
  const go = (text, plate) => button(text, async e => {
    const b0 = e.currentTarget;
    if (b0.disabled) return;
    b0.disabled = true; // one plate for a double click
    try {
      try { accts = await api('/api/money/accounts'); } catch { accts = null; }
      const b = accts?.banks.find(x => x.key === f.key);
      if (b && plate) plate(b); else { openBanks.add(f.key); openAccounts(); }
    } finally { b0.disabled = false; }
  });
  if (f.reconnect && f.why !== 'token') return go(`Reconnect ${f.name}`, openRenew); // as the modal's Reconnect: a login, or an error a new login fixes
  if (f.why === 'token') return go(`New SimpleFIN token for ${f.name}`, b => showSimplefin({ renew: b }));
  if (f.why === 'file') return go(`Import a new file for ${f.name}`, b => openImport(b));
  return go(`See what's wrong with ${f.name}`, null);
}
// backpack.js redraws the ring when the keys change: watch for it and put the key back
new MutationObserver(() => { if (data && keyLi && !keyLi.isConnected) drawKey(); }).observe($('.ring .keys'), { childList: true });

// ---------- the accounts modal ----------
const acctsDlg = $('#accts'), list = $('#ac-list'), acq = $('#acq'), hidT = $('#hid-toggle'), note = $('#ac-note'), whoBar = $('#ac-who');
const openBanks = new Set();
let showHidden = false, lastHid = null, noteText = null;
// Whose accounts (Finnamon's owners): shown when the household has two owners or a joint account; who is the owner
// the list is narrowed to (a key), or null for everyone's
let who = null;
const household = () => (accts?.household?.show ? accts.household : null);
const whoseWords = o => (o.key === 'joint' ? 'joint' : `${o.name}'s`);
function drawWho() {
  const h = household(), owners = (h?.owners ?? []).filter(o => o.accounts);
  if (who && !owners.some(o => o.key === who)) who = null;
  whoBar.hidden = owners.length < 2;
  whoBar.replaceChildren();
  if (whoBar.hidden) return;
  for (const o of [{ key: null, name: 'Everyone' }, ...owners]) {
    const b = el('button', 'btn quiet', o.name);
    b.type = 'button';
    b.setAttribute('aria-pressed', who === o.key);
    if (o.key) b.setAttribute('aria-label', `Only ${whoseWords(o)} accounts`);
    b.addEventListener('click', () => { who = o.key; lastHid = null; noteText = null; drawAccounts(); whoBar.querySelector('[aria-pressed="true"]')?.focus(); });
    whoBar.append(b);
  }
}
const bankId = b => b.key;
const matches = (a, b, n) => !n || [acctName(a), b.name, kindOf(a), a.mask || '', household() ? a.owner_name || '' : ''].some(s => s.toLowerCase().includes(n));
function hl(text, needle) {
  const f = document.createDocumentFragment(), i = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (i < 0) { f.append(text); return f; }
  f.append(text.slice(0, i), el('mark', null, text.slice(i, i + needle.length)), text.slice(i + needle.length));
  return f;
}
function balance(a, cls = '') {
  const s = el('span', `ac-bal amt ${cls}`.trim());
  if (a.balance == null) { s.textContent = 'no balance yet'; return s; }
  const n = Number(a.balance);
  if (a.owed && n > 0) s.append(v(cents(n)), el('em', null, ' owed'));
  else s.append(v((n < 0 ? '−' : '') + cents(n)));
  return s;
}
function bankTotal(b) {
  const s = el('span', 'bk-tot amt');
  if (b.total < 0) s.append(v(whole(b.total)), el('em', null, ' owed'));
  else s.append(v(whole(b.total)));
  return s;
}
// "26 Nov", for a consent date ('YYYY-MM-DD')
const dayOnly = d => (d ? shortDay(parse(d)) : '');
// A bank by file: how old its newest row is, in whole days (the doc measures a file's age from its newest transaction)
const daysOld = d => { const x = parse(d); if (!x) return null; const t = new Date(); t.setHours(0, 0, 0, 0); x.setHours(0, 0, 0, 0); return Math.max(0, Math.round((t - x) / 864e5)); };
const ageWords = n => (n === 0 ? 'up to today' : n === 1 ? '1 day old' : `${n} days old`);
const lastImported = b => b.file?.last_import?.at || b.synced_at || null;
// A file to import: never imported, or no import in import_max_age_days, the line Finnamon's sync_health alert is drawn at
const fileStale = b => b.provider === 'file' && (!lastImported(b) || daysOld(lastImported(b).slice(0, 10)) >= (b.file?.stale_days ?? 35));

// A bank's account rows: name and line, balance, the eye
function acRows(rows, b, whose, n, { stale = b.need } = {}) {
  const ul = el('ul', 'ac-rows');
  for (const a of rows) {
    const li = el('li', `ac${a.hidden ? ' is-hidden' : ''}${stale ? ' stale' : ''}`);
    const link = el('a', 'ac-main');
    link.href = `#account=${encodeURIComponent(a.id)}`;
    const nm = el('b');
    nm.append(hl(acctName(a), n));
    link.append(nm, acctMeta(a, whose, n));
    link.addEventListener('click', e => { e.preventDefault(); openDetail(a.id); });
    const hb = el('button', 'btn quiet hide-btn');
    hb.type = 'button';
    hb.innerHTML = a.hidden ? '<i class="i i-eye"></i><span>Unhide</span>' : '<i class="i i-eye-off"></i><span>Hide</span>';
    hb.setAttribute('aria-label', `${a.hidden ? 'Unhide' : 'Hide'} ${acctName(a)}`);
    hb.addEventListener('click', () => hide(a, !a.hidden));
    li.append(link, balance(a), hb);
    ul.append(li);
  }
  return ul;
}
const footLink = (f, label, onClick) => {
  const x = el('button', 'lnk-q', label);
  x.type = 'button';
  x.addEventListener('click', onClick);
  if (f.childNodes.length) f.append(' · ');
  f.append(x);
  return x;
};
const importLink = (f, b) => {
  footLink(f, 'Import a file…', () => openImport(b));
  if (b.file.columns?.length) f.append(infotip(`Columns remembered: ${b.file.columns.join(', ')}`, 'Columns remembered')); // the next file isn't asked again
};
// Repeats from overlapping files (server/money/repeats.js): a quiet action, there only while some exist
const repeatsLink = (f, b) => {
  const n = b.file?.repeats?.rows;
  if (n) footLink(f, `Remove ${plural(n, 'repeat')}…`, () => askRepeats(b));
};
// The words for each live login's Remove (and its plate): one login is the bank; two or more are told apart by whose
// they are, else by how many accounts each has, else by number. A login is linked (Plaid, SimpleFIN); a bank by file's
// logins (kept history included) go together, as one Remove.
function loginNames(ls) {
  if (ls.length < 2) return [null];
  const one = ls.map(l => (l.owners?.length === 1 ? l.owners[0] : null));
  if (one.every(Boolean) && new Set(one).size === ls.length) return one.map(o => (o === 'Joint' ? 'the joint login' : `${o}'s login`));
  const n = ls.map(l => l.accounts);
  if (new Set(n).size === ls.length) return n.map(c => `the login with ${plural(c, 'account')}`);
  return ls.map((l, i) => `login ${i + 1} of ${ls.length}`);
}
// The bank's foot: what can be done with it (how it is read is on the key and in each account's detail)
function bankFoot(b, { keptShown }) {
  const f = el('p', 'bk-foot', b.provider === 'simplefin' && !b.synced_at ? 'not counted yet' : b.provider !== 'file' && b.need && b.synced_at ? `last synced ${when(b.synced_at)}` : '');
  if (b.provider === 'simplefin' && b.need) f.append(...(f.childNodes.length ? [' · '] : []), b.simplefin?.revoked ? 'its access link was cut off: paste a new setup token' : b.status === 'login' ? 'sign in to the bank again on SimpleFIN Bridge\'s site' : 'SimpleFIN Bridge reported a problem');
  // Remove, every kind of bank (M12). A thing by hand is removed from its pencil, through the same plate (askRemoveThing)
  const logins = (b.logins || []).filter(l => RM_SAYS[l.provider]);
  const linked = logins.filter(l => l.provider !== 'file'), files = logins.filter(l => l.provider === 'file' && !l.kept);
  if (!linked.length) {
    if (b.file?.can_import) importLink(f, b);
    repeatsLink(f, b);
    if (files.length) footLink(f, 'Remove this bank…', () => askRemove(b, files));
    return f;
  }
  const names = loginNames(linked);
  linked.forEach((l, i) => {
    // one live login beside its kept history on screen: name what goes, the Plaid login, not the whole bank
    const label = names[i] ? `Remove ${names[i]}…` : keptShown ? `Remove the ${l.provider === 'plaid' ? 'Plaid' : 'SimpleFIN'} login…` : 'Remove this bank…';
    // "Remove this bank…" (kept history not on screen) is the whole bank: delete history deletes the kept history too
    const kept = !names[i] && !keptShown ? (b.logins || []).filter(x => x.kept) : [];
    footLink(f, label, () => askRemove(b, [l], names[i] || (keptShown ? `the ${l.provider === 'plaid' ? 'Plaid' : 'SimpleFIN'} login` : null), kept));
  });
  return f;
}
// The kept history's foot: bring it up to date from a file, or delete it
function keptFoot(b) {
  const f = el('p', 'bk-foot');
  if (b.file?.can_import) importLink(f, b);
  repeatsLink(f, b);
  footLink(f, 'Delete kept history…', () => askDeleteKept(b));
  return f;
}

function drawAccounts() {
  if (!accts) return;
  const n = acq.value.trim().toLowerCase();
  drawWho();
  const whose = household();
  list.replaceChildren();
  let hits = 0, divider = null;
  for (const b of accts.banks) {
    if (b.provider === 'byhand') continue; // its cash and loans are under By hand, with the properties
    const rows = b.accounts.filter(a => (showHidden || !a.hidden) && matches(a, b, n) && (!who || a.owner === who));
    if ((n || who) && !rows.length) continue;
    hits += rows.length;
    if (b.provider === 'simplefin' && divider !== 'simplefin') {
      divider = 'simplefin';
      const d = el('h3', 'ac-div');
      d.append(el('b', null, 'Through SimpleFIN'));
      list.append(d);
    }
    if (b.provider === 'file' && divider !== 'file') {
      divider = 'file';
      const d = el('h3', 'ac-div');
      d.append(el('b', null, 'By file'));
      list.append(d);
    }
    const open = n || who ? true : openBanks.has(bankId(b));
    const sec = el('section', `bk${b.provider === 'file' ? ' bk-file' : ''}${b.need ? ' need' : ''}${!b.need && b.reconnect_item ? ' expiring' : ''}${open ? ' open' : ''}`);
    const head = el('div', 'bk-head');
    const btn = el('button', 'bk-btn');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', open);
    const name = el('span', 'bk-name');
    name.append(el('i', 'chev'), hl(b.name, n));
    const sub = el('span', 'bk-sub');
    if (b.need) {
      const badge = el('span', 'badge');
      badge.append(el('span', 'stale-dia'), b.status === 'token' ? 'needs a new setup token' : b.status === 'login' ? `needs a new login${b.since ? ` since ${when(b.since, { time: false })}` : ''}` : `not syncing (${b.error})`);
      sub.append(badge);
    } else if (b.consent_expires) { // Plaid's PENDING_EXPIRATION, read from consent_expiration_time: renew before the date
      const badge = el('span', 'badge soon-exp');
      badge.append(el('span', 'stale-dia'), `connection expires ${dayOnly(b.consent_expires)}`);
      sub.append(badge);
    } else if (b.provider === 'file') {
      sub.append(el('span', 'file-tag', 'By file'), lastImported(b) ? ` last imported ${when(lastImported(b), { time: false })}` : ' not imported yet');
      if (b.file?.newest) sub.append(' · ', el('span', 'k-age', ageWords(daysOld(b.file.newest))));
    }
    else if (!b.synced_at) sub.append('not synced yet');
    else if (n || who || when(b.synced_at) !== when(accts.synced_at)) sub.append(`synced ${when(b.synced_at)}`); // said once, on the line on top, which says it only unfiltered
    const cnt = el('span', 'bk-n', plural(b.n, 'account') + (b.hidden ? ` · ${b.hidden} hidden` : ''));
    btn.append(name, cnt, bankTotal(b), sub);
    btn.addEventListener('click', () => { openBanks.has(bankId(b)) ? openBanks.delete(bankId(b)) : openBanks.add(bankId(b)); drawAccounts(); list.querySelector(`[data-bank="${CSS.escape(bankId(b))}"]`)?.focus(); });
    btn.dataset.bank = bankId(b);
    head.append(btn);
    if (b.simplefin?.revoked) {
      const r = el('button', 'btn reconnect', 'New token');
      r.type = 'button';
      r.setAttribute('aria-label', `Paste a new SimpleFIN setup token for ${b.name}`);
      r.addEventListener('click', () => showSimplefin({ renew: b }));
      head.append(r);
    } else if (b.provider === 'simplefin' && b.status === 'login') {
      const r = el('a', 'btn reconnect', 'Fix on SimpleFIN');
      Object.assign(r, { href: b.simplefin?.bridge_url || SF_BRIDGE, target: '_blank', rel: 'noopener noreferrer' });
      r.setAttribute('aria-label', `Sign in to ${b.name} again on SimpleFIN Bridge`);
      head.append(r);
    } else if (b.reconnect_item) {
      const r = el('button', 'btn reconnect', 'Reconnect');
      r.type = 'button';
      r.setAttribute('aria-label', `Reconnect ${b.name}`);
      r.addEventListener('click', () => openRenew(b));
      head.append(r);
    } else if (b.provider === 'file' && b.file?.can_import) { // a Plaid bank with a file login imports from its foot
      const r = el('button', 'btn reconnect', 'Import');
      r.type = 'button';
      r.setAttribute('aria-label', `Import a file into ${b.name}`);
      r.addEventListener('click', () => openImport(b));
      head.append(r);
    } else head.append(el('span', 'bk-pad'));
    sec.append(head);
    if (open) {
      // A kept remainder (an old login removed with keep history, at a bank with a live Plaid login again) is a group of
      // its own under the live login's accounts, with its own actions, and only when its accounts are on screen
      const keptIds = new Set((b.logins || []).filter(l => l.kept).map(l => l.id));
      const live = rows.filter(a => !keptIds.has(a.login)), kept = rows.filter(a => keptIds.has(a.login));
      sec.append(acRows(live, b, whose, n));
      const bare = !n && !who; // what can be done with the bank: only on the whole list
      if (bare) sec.append(bankFoot(b, { keptShown: kept.length > 0 }));
      if (kept.length) {
        const k = el('div', 'bk-kept');
        k.append(el('p', 'bk-kept-h', 'Kept history'), acRows(kept, b, whose, n, { stale: false })); // nothing syncs it: a live login's trouble isn't its
        if (bare) k.append(keptFoot(b));
        sec.append(k);
      }
    }
    list.append(sec);
  }
  // By hand: things you own or owe that no bank reports (properties.js byHand). No login, so a pencil where the eye-off
  // would be: it opens the value editor under the row
  const things = (accts.by_hand?.things ?? []).filter(t => !who && (!n || t.name.toLowerCase().includes(n) || (KIND_WORD[t.kind] ?? '').toLowerCase().includes(n) || 'by hand'.includes(n)));
  if (things.length) {
    const d = el('h3', 'ac-div');
    d.append(el('b', null, 'By hand'));
    list.append(d);
    const key = '\u0000estimates', open = n ? true : openBanks.has(key);
    const sec = el('section', `bk${open ? ' open' : ''}`), head = el('div', 'bk-head'), hb = el('button', 'bk-btn');
    hb.type = 'button';
    hb.dataset.bank = key;
    hb.setAttribute('aria-expanded', open);
    const name = el('span', 'bk-name');
    name.append(el('i', 'chev'), 'Things you own or owe');
    const net = things.reduce((s, t) => s + (t.owed ? -t.value : t.value), 0), tot = el('span', 'bk-tot amt');
    if (net < 0) tot.append(v(whole(net)), el('em', null, ' owed')); else tot.append(v(whole(net)));
    hb.append(name, el('span', 'bk-n', plural(things.length, 'thing')), tot, el('span', 'bk-sub'));
    hb.addEventListener('click', () => { openBanks.has(key) ? openBanks.delete(key) : openBanks.add(key); drawAccounts(); list.querySelector(`[data-bank="${CSS.escape(key)}"]`)?.focus(); });
    head.append(hb, el('span', 'bk-pad'));
    sec.append(head);
    hits += n ? things.length : 0;
    if (open) {
      const ul = el('ul', 'ac-rows');
      for (const t of things) {
        const { li, pen } = thingRow(t, { n });
        pen.addEventListener('click', () => { editing = editing === t.id ? null : t.id; noteText = null; lastHid = null; drawAccounts(); list.querySelector(editing ? '.ac-edit input' : `[data-thing="${CSS.escape(t.id)}"]`)?.focus(); });
        ul.append(li);
        if (editing === t.id) ul.append(valueEditor(t, { noteEl: text => { noteText = text; lastHid = null; drawNote(); }, redraw: () => { drawAccounts(); list.querySelector(`[data-thing="${CSS.escape(t.id)}"]`)?.focus(); } }));
      }
      sec.append(ul);
      if (!n) {
        const f = el('p', 'bk-foot'), add = el('button', 'lnk-q', 'Add something you own or owe');
        add.type = 'button';
        add.addEventListener('click', () => showByHand());
        f.append(add);
        sec.append(f);
      }
    }
    list.append(sec);
  }
  const c = accts.counts;
  if (!list.children.length) {
    const whoName = who && whose?.owners.find(o => o.key === who);
    const theirHidden = accts.banks.some(b => b.provider !== 'byhand' && b.accounts.some(a => a.hidden && a.owner === who));
    if (whoName && !n) list.append(el('p', 'ac-empty', `${whoName.key === 'joint' ? 'No joint account' : `No account of ${whoName.name}'s`} is showing.${theirHidden && !showHidden ? ' Hidden ones are left out: show them to include them.' : ''}`));
    else list.append(el('p', 'ac-empty', n ? `Nothing matches “${acq.value.trim()}”.${c.hidden && !showHidden ? ` ${plural(c.hidden, 'hidden account')} ${c.hidden === 1 ? "isn't" : "aren't"} searched: show ${c.hidden === 1 ? 'it' : 'them'} to include ${c.hidden === 1 ? 'it' : 'them'}.` : ''}` : `No banks yet. Add an account links one through SimpleFIN or Plaid${data?.has_data ? '' : ', or bring your Finnamon database over in Settings'}.`));
  }
  const line = $('#ac-line'), units = [];
  const only = who && whose?.owners.find(o => o.key === who);
  if (n) units.push([el('b', null, `${hits} ${hits === 1 ? 'account matches' : 'accounts match'}`), ` “${acq.value.trim()}”`, only ? `, ${whoseWords(only)}` : '']);
  else if (only) units.push([el('b', null, `${plural(hits, 'account')} ${hits === 1 ? 'is' : 'are'} ${whoseWords(only)}`)], ['net worth stays the household\'s']);
  else {
    units.push([el('b', null, `${plural(c.banks, 'bank')}, ${plural(c.accounts, 'account')}`), c.hidden ? ` (${c.hidden} hidden)` : '']);
    if (accts.synced_at) units.push([`synced ${when(accts.synced_at).replace(' today', '')}`]);
    if (c.need) units.push([el('b', null, `${c.need} ${c.need === 1 ? 'needs' : 'need'} a new login`)]);
    const expiring = accts.banks.filter(b => !b.need && b.consent_expires).length;
    if (expiring) units.push([el('b', null, `${expiring} ${expiring === 1 ? 'connection expires' : 'connections expire'} soon`)]);
    const files = accts.banks.filter(fileStale).length;
    if (files) units.push([`${plural(files, 'file')} to import`]);
  }
  dotLine(line, units);
  hidT.hidden = !c.hidden;
  hidT.textContent = showHidden ? `Hide the ${c.hidden} hidden` : `${c.hidden} hidden`;
  hidT.setAttribute('aria-pressed', showHidden);
  drawNote();
  const groups = [...accts.banks.filter(b => b.provider !== 'byhand').map(bankId), ...(accts.by_hand?.things.length ? ['\u0000estimates'] : [])];
  $('#expand-all').textContent = groups.length && groups.every(g => openBanks.has(g)) ? 'Collapse all' : 'Expand all';
  $('#expand-all').hidden = !groups.length;
}
function drawNote() {
  note.replaceChildren();
  if (lastHid) {
    note.append(`${lastHid.hidden ? 'Hid' : 'Unhid'} ${acctName(lastHid)}. It is ${lastHid.hidden ? 'out of' : 'back in'} net worth. `);
    const u = el('button', 'lnk', 'Undo');
    u.type = 'button';
    const a = lastHid;
    u.addEventListener('click', () => hide(a, !a.hidden, { undo: true }));
    note.append(u);
  } else if (noteText) note.textContent = noteText;
  else if (showHidden) note.textContent = 'Hidden accounts are greyed and marked. They stay out of net worth and the purse, and keep their history. Good for an account that is closed or being closed.';
  note.hidden = !note.childNodes.length;
}
async function hide(a, hidden, { undo = false } = {}) {
  try {
    const r = await api(`/api/money/accounts/${encodeURIComponent(a.id)}/hidden`, { hidden });
    accts = r.accounts;
    data = r.purse;
    noteText = null;
    lastHid = undo ? null : { ...a, hidden };
    drawPurse();
    drawKey();
    drawAccounts();
    const again = list.querySelector(`.hide-btn[aria-label$="${CSS.escape(acctName(a))}"]`);
    (again ?? acq).focus();
  } catch (err) { noteText = `Couldn't ${hidden ? 'hide' : 'unhide'} it: ${err.message}`; lastHid = null; drawNote(); }
}
$('#expand-all').addEventListener('click', () => {
  const groups = [...accts.banks.filter(b => b.provider !== 'byhand').map(bankId), ...(accts.by_hand?.things.length ? ['\u0000estimates'] : [])];
  if (groups.every(g => openBanks.has(g))) openBanks.clear(); else groups.forEach(g => openBanks.add(g));
  drawAccounts();
});
hidT.addEventListener('click', () => { showHidden = !showHidden; lastHid = null; noteText = null; drawAccounts(); });
acq.addEventListener('input', drawAccounts);
$('#add-account').addEventListener('click', () => openAdd('pick'));
let addFromPurse = false;
document.addEventListener('click', e => { if (e.target.closest('[data-add-account]')) { addFromPurse = true; openAdd('pick'); } });
acctsDlg.querySelector('[data-close]').addEventListener('click', () => acctsDlg.close());
acctsDlg.addEventListener('click', e => { if (e.target === acctsDlg) acctsDlg.close(); });
acctsDlg.addEventListener('close', () => { lastHid = null; noteText = null; editing = null; });
async function openAccounts() {
  try { accts = await api('/api/money/accounts'); } catch (err) { accts = null; noteText = `Couldn't read the accounts: ${err.message}`; }
  drawAccounts();
  drawNote();
  if (!acctsDlg.open) acctsDlg.showModal();
}
document.addEventListener('click', e => { if (e.target.closest('[data-accounts]')) openAccounts(); });

// ---------- an account's detail ----------
const acctDlg = $('#acct');
let shown = null, detail = null, seq = 0;
async function openDetail(id) {
  const mine = ++seq;
  try {
    const d = await api(`/api/money/accounts/${encodeURIComponent(id)}`);
    if (mine !== seq) return;
    detail = d;
    shown = id;
    drawDetail(id);
    if (!acctDlg.open) acctDlg.showModal();
    acctDlg.querySelector('.close').focus({ focusVisible: false });
  } catch (err) { noteText = `Couldn't open it: ${err.message}`; drawNote(); }
}
function flowChart(svg, d) {
  // Money in rises from the line (the accent), money out hangs below it (hatched): one axis, the same scale both ways
  const W = 600, H = 120, mid = 64, days = d.days, n = days.length;
  const max = Math.max(1, ...days.map(x => Math.max(x.in, x.out))), bw = W / n - 4;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.replaceChildren();
  const defs = svgEl('defs'), pat = svgEl('pattern', { id: 'hatch', width: 4, height: 4, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
  pat.append(svgEl('rect', { width: 1.6, height: 4, fill: 'var(--ink-2)' }));
  defs.append(pat);
  svg.append(defs);
  days.forEach((x, i) => {
    const left = i * (W / n) + 2, hi = x.in / max * (mid - 4), ho = x.out / max * (H - mid - 4);
    if (hi) svg.append(svgEl('rect', { class: 'bin', x: left, y: mid - hi, width: bw, height: hi, rx: 2 }));
    if (ho) svg.append(svgEl('rect', { class: 'bout', x: left, y: mid + 1, width: bw, height: ho, rx: 2 }));
    const hit = svgEl('rect', { class: 'bar-hit', x: left - 2, y: 0, width: bw + 4, height: H, fill: 'transparent' }), t = svgEl('title');
    t.textContent = `${shortDay(parse(x.date))}: in ${v(cents(x.in))}, out ${v(cents(x.out))}`;
    hit.append(t);
    svg.append(hit);
  });
  svg.append(svgEl('line', { class: 'axis', x1: 0, x2: W, y1: mid + 0.5, y2: mid + 0.5 }));
  svg.setAttribute('aria-label', veiled ? 'The last 30 days, money in and out; amounts hidden.' : `${shortDay(parse(d.window.from))} to ${shortDay(parse(d.window.to))}: ${cents(d.in)} in, ${cents(d.out)} out.`);
}
// A line of facts joined by dots that wraps only between units, never inside one, and never leaves a dot at the end of a
// line: each unit after the first starts with its dot, in a gutter the line clips when the unit starts a line (money.css
// .dotline). units: arrays of nodes; a unit of { tag } is a tag after the facts, with no dot. Fills box and returns it.
// The dot's text keeps its spaces, so the line still reads (and copies) as "a · b"; the gutter's box trims them.
const dotSep = (cls = 'sep') => el('span', cls, ' · ');
function dotLine(box, units) {
  const row = el('span', 'units');
  units.forEach((parts, i) => {
    const u = el('span', parts.tag ? 'u u-tag' : 'u');
    u.append(...(parts.tag ? [' ', parts.tag] : [...(i ? [dotSep()] : []), ...parts]));
    row.append(u);
  });
  box.classList.add('dotline');
  box.replaceChildren(row);
  return box;
}
// An account's line under its name: type, then last 4 and owner as one unit, so a phone shows "Credit card" over
// "···3005 · Sam" and the owner is never alone on a line
function acctMeta(a, whose, n) {
  const kl = kindOf(a), units = [], tail = [];
  if (kl && kl !== acctName(a)) units.push([hl(kl, n)]);
  if (a.mask) { const m = el('span', 'num', '···'); m.append(hl(a.mask, n)); tail.push(m); }
  if (whose && a.owner_name) { const o = el('span', 'own'); o.append(hl(a.owner_name, n)); tail.push(...(tail.length ? [' · '] : []), o); }
  if (tail.length) units.push(tail);
  if (a.hidden) units.push({ tag: el('span', 'hid-tag', 'Hidden') });
  return dotLine(el('span', 'ac-meta'), units);
}
function drawDetail(id) {
  const d = detail, a = d.account, b = d.bank;
  // in the list's order: the live login's accounts, then its Kept history group
  const sibs = b.accounts.filter(x => showHidden || !x.hidden || x.id === id).sort((x, y) => !!x.kept - !!y.kept), i = sibs.findIndex(x => x.id === id);
  $('#acct-h').textContent = acctName(a);
  // Where it sits among its bank's accounts, with the arrows, only when there is another to go to (the Bank fact names the bank)
  const alone = sibs.length < 2;
  acctDlg.querySelector('.at').textContent = alone ? '' : `${i + 1} of ${sibs.length} at ${b.name}`;
  acctDlg.querySelector('.go-prev').disabled = i <= 0;
  acctDlg.querySelector('.go-next').disabled = i >= sibs.length - 1;
  for (const x of acctDlg.querySelectorAll('.at, .go-prev, .go-next')) x.hidden = alone;
  acctDlg.dataset.sibs = sibs.map(x => x.id).join('\n');
  const toToday = d.window.to === today();
  acctDlg.querySelector('#f30').textContent = toToday ? 'Last 30 days' : `30 days to ${shortDay(parse(d.window.to))}`;
  const sum = acctDlg.querySelector('.sum');
  sum.replaceChildren(el('span', 'key in'), 'In ', el('b', null, v(cents(d.in))), '   ', el('span', 'key out'), 'Out ', el('b', null, v(cents(d.out))));
  flowChart(acctDlg.querySelector('.flow30 svg'), d);
  // No caption under the chart: the bars, In and Out say it, and the list below names each one
  const inWin = d.transactions.some(t => t.date >= d.window.from && t.date <= d.window.to);
  const caption = acctDlg.querySelector('.cap');
  caption.textContent = inWin ? '' : 'Nothing in or out in these 30 days.';
  caption.hidden = inWin;
  const tx = acctDlg.querySelector('.tx');
  tx.replaceChildren();
  if (!d.transactions.length) tx.append(el('li', 'day', 'No transactions yet'));
  let day = null;
  for (const t of d.transactions) {
    if (t.date !== day) {
      day = t.date;
      const dd = parse(day);
      tx.append(el('li', 'day', day === today() ? 'Today' : day === yesterday() ? 'Yesterday' : dd.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(dd.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })));
    }
    const li = el('li'), who = el('div', 'payee', t.name || 'A transaction');
    if (t.pending) who.append(el('mark', null, 'Pending'));
    who.append(catButton({ id: t.id, name: t.name, amount: t.amount, code: t.category_code ?? null, label: t.category }, () => { openDetail(shown); if (lgDlg.open && lgKind !== 'property') loadLedger(); }));
    const inn = t.amount < 0; // Plaid's sign: positive is money out
    li.append(el('time', null, shortDay(parse(t.date))), who, el('span', `amt${inn ? ' in' : ''}`, veiled ? '••••' : `${inn ? '+' : a.owed ? '' : '−'}${cents(t.amount)}`));
    li.querySelector('time').dateTime = t.date;
    tx.append(li);
  }
  if (d.transaction_count > d.transactions.length) tx.append(el('li', 'day', `The newest ${d.transactions.length} of ${d.transaction_count.toLocaleString('en-US')}. Vega can search them all.`));
  const f = acctDlg.querySelector('.facts');
  f.replaceChildren();
  const fact = (t, ...dd) => { const x = el('dd'); x.append(...dd); f.append(el('dt', null, t), x); };
  const n = a.balance == null ? null : Number(a.balance);
  if (n == null) fact('Balance', 'No balance yet');
  else if (a.owed && n > 0) fact('Balance', v(cents(n)), ' owed'); // the Debt Hatch Rule: a debt's sum says owed, hidden or not; the label doesn't say it again
  else fact('Balance', v((n < 0 ? '−' : '') + cents(n)));
  // What's available or the credit left, only when the bank gives a figure of its own: one equal to the balance repeats it
  // (and on a card, credit left equal to what's owed is a bank sending the balance twice); a loan has none
  const av = a.available == null ? null : Number(a.available);
  if (av != null && a.type !== 'loan' && Math.round(av * 100) !== Math.round((n ?? NaN) * 100)) fact(a.type === 'credit' ? 'Credit left' : 'Available', v(cents(av)));
  if (b.provider === 'file') {
    const li = b.file?.last_import?.at || b.synced_at, age = b.file?.newest ? daysOld(b.file.newest) : null;
    fact('Counted', li ? `Last imported ${when(li, { time: false })}${age != null ? `, newest row ${age === 0 ? 'today' : age === 1 ? 'yesterday' : `${age} days ago`}` : ''}` : 'Not imported yet');
  } else fact('Counted', a.counted_at ? cap(when(a.counted_at)) + (b.need ? ', needs a new login' : '') : 'Not yet');
  if (kindOf(a)) fact('Kind', kindOf(a));
  if (a.mask) fact('Number', `ending ${a.mask}`);
  if (d.household?.show) fact('Owner', ownerPick(a, d.household));
  const back = el('button', 'lnk', b.name);
  back.type = 'button';
  back.addEventListener('click', () => acctDlg.close());
  const state = el('span', 'k-state');
  const paused = !b.need && b.provider === 'plaid' && data?.counting === 'no_keys'; // as the key says it
  state.innerHTML = b.need || paused ? '<span class="stale-dia" aria-hidden="true"></span>' : '<i class="i i-tick"></i>';
  state.append(b.need ? (b.status === 'token' ? 'Needs a new setup token' : b.status === 'login' ? 'Needs a new login' : `Not syncing (${b.error})`) : paused ? 'Paused' : 'Works');
  const bankBits = [back, el('br'), state, b.provider === 'file' ? ' · by file' : ` · through ${b.via}`];
  if (b.consent_expires && !b.need) bankBits.push(el('br'), `Its connection expires ${dayOnly(b.consent_expires)}`);
  if (b.file?.can_import) {
    const r = el('button', 'btn rm', 'Import a file');
    r.type = 'button';
    r.addEventListener('click', () => { acctDlg.close(); openImport(accts?.banks.find(x => x.key === b.key) ?? b, a.id); });
    bankBits.push(el('br'), r);
  }
  if (b.reconnect_item) {
    const r = el('button', 'btn rm', 'Reconnect');
    r.type = 'button';
    r.addEventListener('click', () => { acctDlg.close(); openRenew(accts?.banks.find(x => x.key === b.key) ?? b); });
    bankBits.push(el('br'), r);
  }
  fact('Bank', ...bankBits);
  if (a.hidden) fact('In net worth', 'No: hidden'); // said only when it isn't
  const nv = el('p', 'never');
  nv.innerHTML = '<i class="i i-lock"></i><span>Read only: nothing here can move money.</span>';
  f.append(nv);
}
// Whose it is, changed where it is read: each owner and Joint, written to Finnamon's accounts.owner as `finnamon account
// owner` writes it. The list redraws behind; the detail stays open on the account.
function ownerPick(a, h) {
  const wrap = el('span', 'own-pick'), sel = el('select'), err = el('span', 'own-err');
  sel.setAttribute('aria-label', `Whose ${acctName(a)} is`);
  // Members and Joint; a value no owners row has (an old import) only as the account's current one, never chosen again
  const opts = [...h.owners.filter(o => o.member), { key: 'joint', name: 'Joint' }, ...h.owners.filter(o => !o.member && o.key !== 'joint' && o.key === a.owner)];
  for (const o of opts) sel.append(Object.assign(el('option', null, o.name), { value: o.key, selected: o.key === a.owner, disabled: !o.member && o.key !== 'joint' }));
  err.setAttribute('role', 'alert');
  sel.addEventListener('change', async () => {
    const id = a.id;
    sel.disabled = true;
    try {
      const r = await api(`/api/money/accounts/${encodeURIComponent(id)}/owner`, { owner: sel.value });
      accts = r.accounts;
      if (acctsDlg.open) drawAccounts();
      await openDetail(id);
      if (sel.isConnected) { sel.disabled = false; err.textContent = 'Saved, but the account didn\'t redraw. Close and open it again to see it.'; } // openDetail keeps its own errors
      else acctDlg.querySelector('.own-pick select')?.focus();
    } catch (e) { sel.value = a.owner; sel.disabled = false; err.textContent = `Not changed: ${e.message}`; }
  });
  wrap.append(sel, err);
  return wrap;
}
const stepTo = by => { const s = acctDlg.dataset.sibs.split('\n'), j = s.indexOf(shown) + by; if (j >= 0 && j < s.length) openDetail(s[j]); };
acctDlg.querySelector('.go-prev').addEventListener('click', () => stepTo(-1));
acctDlg.querySelector('.go-next').addEventListener('click', () => stepTo(1));
acctDlg.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); stepTo(e.key === 'ArrowLeft' ? -1 : 1); }
});
acctDlg.addEventListener('click', e => { if (e.target === acctDlg) acctDlg.close(); });
acctDlg.addEventListener('close', () => {
  if (acctDlg.open) return;
  seq++;
  const id = shown;
  shown = null;
  list.querySelector(`.ac-main[href="#account=${CSS.escape(encodeURIComponent(id ?? ''))}"]`)?.focus();
});


// ---------- a ledger row's modal (money-v2-backpack.html ?ledger=cash|prop, journeys 15 and 16) ----------
// Cash, Investments and Liabilities: their accounts grouped by kind, and the recent transactions across them, each with
// the category picker. Property: the things you own by hand, each with its value line and its pencil. 'all' with
// uncategorized is the budgets strip's Uncategorized: every charge with no category, on any account.
const lgDlg = $('#ledger'), lgBody = $('#lg-body'), lgq = $('#lgq'), lgNote = $('#lg-note'), lgSum = $('#lg-sum');
const LEDGER_NAME = { cash: 'Cash', investments: 'Investments', property: 'Property', liabilities: 'Liabilities', all: 'Uncategorized' };
const KIND_WORD = { home: 'Home', car: 'Car', other: 'Property', cash: 'Cash', loan: 'A loan someone holds' };
const KIND_GROUP = { home: ['Home', 'Homes'], car: ['Car', 'Cars'], other: ['Other property', 'Other property'] };
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let lg = null, lgKind = null, lgUncat = false, lgSeq = 0, lgTyping = null, editing = null, picking = null;
let cats = null, budgList = null; // the picker's categories, and the budgets they count toward (read once per page)
const enc = encodeURIComponent;
const monYear = s => { const d = parse(s); return d ? `${MON[d.getMonth()]} ${d.getFullYear()}` : ''; };
const longDay = d => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`;
// "you set it 14 Nov"; past 13 months "set 14 months ago", dimmed (the doc's rule for an old value)
function setWhen(s) {
  const d = parse(s);
  if (!d) return { text: 'no value yet', old: false };
  const now = new Date(), months = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth() - (now.getDate() < d.getDate() ? 1 : 0);
  return months > 13 ? { text: `set ${months} months ago`, old: true } : { text: `set ${when(s, { time: false })}`, old: false };
}
// When the yearly note will ask next: the soonest anniversary of a value still ahead
function nextAsk(things) {
  const now = new Date();
  const ds = things.map(t => parse(t.set_at)).filter(Boolean).map(d => { const x = new Date(d); x.setFullYear(x.getFullYear() + 1); return x; });
  if (!ds.length) return null;
  const d = ds.sort((a, b) => a - b)[0];
  return d < now ? 'due' : longDay(d);
}
const askWords = next => (next === 'due' ? 'a note about the oldest is due now' : `next on ${next}`);

// A value-history line: one dot per value given, the last in the accent. Hidden amounts keep the shape, lose the figures.
function spark(history, big = false) {
  const W = big ? 220 : 76, H = big ? 46 : 22, pad = 4, pts = history.map(h => Number(h.value) || 0);
  const svg = svgEl('svg', { class: `spark${big ? ' big' : ''}`, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true', focusable: 'false' });
  if (pts.length < 2) return svg; // one value is not a line, and a lone dot reads as a mark
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo;
  const xy = pts.map((p, i) => [pts.length === 1 ? W - pad : pad + i * (W - 2 * pad) / (pts.length - 1), span ? H - pad - (p - lo) / span * (H - 2 * pad) : H / 2]);
  if (xy.length > 1) svg.append(svgEl('path', { d: xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ') }));
  xy.forEach(([x, y], i) => { if (big || i === xy.length - 1) svg.append(svgEl('circle', { cx: x, cy: y, r: i === xy.length - 1 ? 3.2 : 2.2, class: i === xy.length - 1 ? 'now' : '' })); });
  return svg;
}

// A thing's value, as the lists show it: a loan is owed, said in the word; never a minus
function thingValue(t) {
  const s = el('span', 'ac-bal amt');
  if (t.owed) s.append(v(cents(t.value)), el('em', null, ' owed'));
  else s.append(v(cents(t.value)));
  return s;
}

// Every write by hand answers with the fresh accounts, purse and Property: redraw whatever is open
function afterByHand(r) {
  accts = r.accounts;
  data = r.purse;
  drawPurse();
  drawKey();
  if (acctsDlg.open) drawAccounts();
  if (lgDlg.open) { if (lgKind === 'property') { lg = r.property; drawLedger(); } else loadLedger(); }
}

// The pencil's editor, under a thing's row: a new value today, a note, Save; Remove it… (asked twice); every past value
function valueEditor(t, { noteEl, redraw }) {
  const li = el('li', 'ac-edit'), err = errLine();
  const id = `ve-${Math.random().toString(36).slice(2, 8)}`;
  const val = Object.assign(el('input'), { id: `${id}-v`, inputMode: 'decimal', autocomplete: 'off', placeholder: whole(t.value), maxLength: 20 });
  const note = Object.assign(el('input'), { id: `${id}-n`, autocomplete: 'off', maxLength: 200, placeholder: t.owed ? 'What was paid back' : 'Where the number came from' });
  val.autofocus = true;
  const was = `was ${v(whole(t.value))}${t.owed ? ' owed' : ''}${t.set_at ? `, set ${when(t.set_at, { time: false })}` : ''}`;
  const acts = el('div', 've-acts');
  const save = btn('Save the value', 'send', async () => {
    showErr(err, '');
    if (!val.value.trim()) { showErr(err, `Type the new value, like ${whole(t.value)}.`); val.focus(); return; }
    save.disabled = true;
    try {
      const r = await api(`/api/money/assets/${enc(t.id)}/value`, { value: val.value.trim(), note: note.value.trim() });
      editing = null;
      noteEl(`Saved: ${t.name} is ${veiled ? DOTS : whole(r.thing.value)}${t.owed ? ' owed' : ''}, set today.${r.thing.was != null && !veiled ? ` It was ${whole(r.thing.was)}.` : ''}`);
      afterByHand(r);
    } catch (e) { showErr(err, e.message); save.disabled = false; }
  });
  const rm = el('button', 'lnk-q', 'Remove it…');
  rm.type = 'button';
  rm.addEventListener('click', () => askRemoveThing(t, noteEl)); // the same plate and choice as a bank's (M12)
  acts.append(rm, el('span', 'grow'), btn('Cancel', 'quiet', () => { editing = null; redraw(); }), save);
  const hist = el('p', 've-hist');
  hist.append(`${plural(t.history.length, 'value')}: `);
  [...t.history].reverse().forEach((h, i) => { const s = el('span', 'hv'); s.append(el('b', null, v(whole(h.value))), ` ${when(h.as_of, { time: false })}${h.note ? ` · ${h.note}` : ''}`); if (i) hist.append(' '); hist.append(s); });
  li.append(field(t.owed ? 'What you owe today' : 'New value today', val, was), field('Note', note, 'optional'), err, acts, hist);
  for (const i of [val, note]) i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = null; redraw(); } });
  return li;
}

// One thing's row: name, kind and when it was set (and its note), the line, the value, the pencil
function thingRow(t, { showKind = true, first = false, big = false, n = '' } = {}) {
  const li = el('li', 'ac hand'), main = el('span', 'ac-main'), nm = el('b');
  nm.append(n ? hl(t.name, n) : t.name);
  const sw = setWhen(t.set_at), meta = el('span', 'ac-meta');
  if (showKind) meta.append(`${KIND_WORD[t.kind] ?? 'Property'} · `);
  meta.append(el('span', sw.old ? 'old' : null, sw.text));
  if (t.note) meta.append(` · ${t.note}`);
  if (first && t.history.length > 1) meta.append(el('span', 'first', `first ${v(whole(t.history[0].value))} in ${monYear(t.history[0].as_of)} · ${plural(t.history.length, 'value')}`));
  main.append(nm, meta);
  const pen = el('button', 'btn quiet hide-btn pen');
  pen.type = 'button';
  pen.innerHTML = '<i class="i i-edit"></i><span>Update</span>';
  pen.setAttribute('aria-label', `Update ${t.name}'s value`);
  pen.setAttribute('aria-expanded', editing === t.id);
  pen.dataset.thing = t.id;
  li.append(main, spark(t.history, big), thingValue(t), pen);
  return { li, pen };
}

async function openLedger(kind, { uncategorized = false } = {}) {
  lgKind = kind;
  lgUncat = uncategorized;
  lgq.value = '';
  editing = null;
  closePicker();
  lgNote.hidden = true;
  lg = null;
  await loadLedger();
  if (!lgDlg.open) lgDlg.showModal();
  (kind === 'property' ? lgDlg.querySelector('.close') : lgq).focus({ focusVisible: false });
}
async function loadLedger() {
  const mine = ++lgSeq, q = lgq.value.trim();
  const qs = new URLSearchParams();
  if (q && lgKind !== 'property') qs.set('q', q);
  if (lgUncat) qs.set('uncategorized', '1');
  try {
    const r = await api(`/api/money/ledger/${lgKind}${[...qs].length ? `?${qs}` : ''}`);
    if (mine !== lgSeq) return;
    lg = r;
  } catch (err) {
    if (mine !== lgSeq) return;
    lg = null;
    lgNote.textContent = `Couldn't read it: ${err.message}`;
    lgNote.hidden = false;
  }
  drawLedger();
}
const lgSay = text => { lgNote.textContent = text; lgNote.hidden = !text; };

function drawLedger() {
  const prop = lgKind === 'property';
  $('#lg-h').textContent = LEDGER_NAME[lgKind] ?? 'Ledger';
  lgDlg.classList.toggle('is-prop', prop);
  $('#lg-intro').hidden = !prop;
  $('#lg-add').hidden = !prop;
  closePicker();
  lgBody.replaceChildren();
  lgSum.replaceChildren();
  $('#lg-foot').textContent = prop ? ''
    : ''; // the picker says what a new category does, when one is picked
  if (!lg) return;
  if (prop) drawProperty(); // the share of what you own is on the purse's row, not said again here
  else drawAccountsAndTx();
}

function drawProperty() {
  const things = lg.things;
  const next = nextAsk(things);
  lgSum.append(el('b', null, v(whole(lg.total))), ` across ${plural(things.length, 'thing')}`,
    infotip(`Your estimate: values you set by hand, not a bank's.${next ? ` I ask once a year whether they've changed (${askWords(next)}).` : ''}`, 'About these values'));
  const sec = el('section', 'lg-accts');
  sec.append(el('h3', 'lg-h', 'What you own'));
  if (!things.length) sec.append(el('p', 'ac-empty', 'Nothing yet. Add a home, a car or anything else you own, with a value you set.'));
  for (const kind of ['home', 'car', 'other']) {
    const mine = things.filter(t => t.kind === kind);
    if (!mine.length) continue;
    const g = el('div', 'lg-type lg-kind'), sub = el('p', 'lg-sub');
    sub.append(el('b', null, KIND_GROUP[kind][mine.length === 1 ? 0 : 1]), el('span', 'n', plural(mine.length, 'item')), el('span', 'amt', v(whole(mine.reduce((s, t) => s + t.value, 0)))));
    const ul = el('ul', 'lg-rows');
    for (const t of mine) {
      const { li, pen } = thingRow(t, { showKind: false, first: true, big: true });
      pen.addEventListener('click', () => { editing = editing === t.id ? null : t.id; lgNote.hidden = true; drawLedger(); lgBody.querySelector(editing ? '.ac-edit input' : `[data-thing="${CSS.escape(t.id)}"]`)?.focus(); });
      ul.append(li);
      if (editing === t.id) ul.append(valueEditor(t, { noteEl: lgSay, redraw: () => { drawLedger(); lgBody.querySelector(`[data-thing="${CSS.escape(t.id)}"]`)?.focus(); } }));
    }
    g.append(sub, ul);
    sec.append(g);
  }
  const foot = el('div', 'lg-prop-foot'), row = el('p');
  const loan = el('button', 'lnk-q', 'Loans and mortgages are under Liabilities');
  loan.type = 'button';
  loan.addEventListener('click', () => openLedger('liabilities'));
  row.append(loan);
  foot.append(row);
  sec.append(foot);
  lgBody.append(sec);
}

function drawAccountsAndTx() {
  const L = lg, owed = lgKind === 'liabilities';
  if (lgUncat) lgSum.append(el('b', null, plural(L.count, 'charge')), ' with no category · they count toward no budget until they have one');
  else {
    const tot = el('b');
    if (!owed) tot.append(v(whole(L.total))); else if (inCredit(L.total)) tot.append(v(`−${whole(L.total)}`)); else tot.append(v(whole(L.total)), ' owed');
    lgSum.append(tot, ` across ${plural(L.n, 'account')}`);
  }
  // Left: the accounts, grouped by kind with a subtotal each, the biggest group first
  if (!lgUncat) {
    const sec = el('section', 'lg-accts');
    sec.append(el('h3', 'lg-h', 'Accounts'));
    const groups = new Map();
    for (const a of L.accounts) { const k = a.provider === 'byhand' ? (a.owed ? 'By hand, owed' : 'By hand') : kindOf(a) || 'Other'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); }
    const sumOf = as => as.reduce((s, a) => s + (Number(a.balance) || 0), 0);
    for (const [k, as] of [...groups].sort((x, y) => sumOf(y[1]) - sumOf(x[1]))) {
      const g = el('div', 'lg-type'), sub = el('p', 'lg-sub'), amt = el('span', 'amt');
      const sum = sumOf(as);
      if (!owed) amt.append(v(whole(sum))); else if (inCredit(sum)) amt.append(v(`−${whole(sum)}`)); else amt.append(v(whole(sum)), el('em', null, ' owed'));
      sub.append(el('b', null, k), el('span', 'n', plural(as.length, 'account')), amt);
      const ul = el('ul', 'lg-rows');
      for (const a of as) {
        const li = el('li', `ac${a.need ? ' stale' : ''}`), link = el('button', 'ac-main lnk-row');
        link.type = 'button';
        const meta = el('span', 'ac-meta');
        if (a.provider === 'byhand') meta.append(setWhen(a.counted_at).text);
        else {
          meta.append(a.bank);
          if (a.mask) meta.append(' · ', el('span', 'num', `···${a.mask}`));
          if (a.need) meta.append(` · last balance ${when(a.counted_at, { time: false })}`);
          if (a.provider === 'file') meta.append(el('span', 'file-tag', 'By file'));
        }
        link.append(el('b', null, acctName(a)), meta);
        link.addEventListener('click', () => openDetail(a.id));
        li.append(link, balance(a));
        ul.append(li);
      }
      g.append(sub, ul);
      sec.append(g);
    }
    if (!L.accounts.length) sec.append(el('p', 'ac-empty', `No ${LEDGER_NAME[lgKind].toLowerCase()} accounts yet.`));
    lgBody.append(sec);
  }
  // Right: the recent transactions across those accounts, newest first, each with its category picker
  const tx = el('section', 'lg-tx'), h = el('div', 'lg-txh'), q = lgq.value.trim();
  h.append(el('h3', 'lg-h', lgUncat ? 'Charges with no category' : q ? 'Matching transactions' : 'Recent transactions'),
    el('span', null, !lgUncat && q ? `“${q}” this year` : ''));
  const ol = el('ol', 'ltx');
  ol.setAttribute('aria-label', 'Transactions, newest first');
  const head = el('li', 'ltx-head');
  head.setAttribute('aria-hidden', 'true');
  for (const c of ['Date', 'Merchant', 'Account', 'Category', 'Amount']) head.append(el('span', null, c));
  ol.append(head);
  for (const t of L.transactions) {
    const li = el('li'), time = el('time', null, dm(t.date)), mer = el('span', 'mer');
    time.dateTime = t.date;
    mer.append(q ? hl(t.name || 'A transaction', q.toLowerCase()) : t.name || 'A transaction');
    if (t.pending) mer.append(' ', el('mark', null, 'Pending'));
    const inn = t.amount < 0;
    li.append(time, mer, el('span', 'last4 num', t.mask ? `···${t.mask}` : ''),
      catButton({ id: t.id, name: t.name, amount: t.amount, code: t.category, label: t.category_label }, r => { lgSay(categorySaid(t, r)); loadLedger(); }),
      el('span', `amt${inn ? ' in' : ''}`, veiled ? '••••' : `${inn ? '+' : owed ? '' : '−'}${cents(t.amount)}`));
    ol.append(li);
  }
  if (!L.transactions.length) ol.append(el('li', 'day', lgUncat ? 'Every charge has a category.' : q ? `Nothing this year matches “${q}”.` : 'No transactions yet.'));
  tx.append(h, ol);
  lgBody.append(tx);
  const more = el('p', 'lg-more');
  if (L.scope === 'year') more.append(L.count > L.shown ? `Showing ${L.shown} of ${L.count.toLocaleString('en-US')} this year. Search reaches all of them. ` : `${plural(L.count, 'transaction')} this year. `);
  else if (L.count > L.shown) more.append(`Showing the newest ${L.shown} of ${L.count.toLocaleString('en-US')}. `);
  const ask = el('a', 'lnk', 'Ask Vega about these');
  ask.href = '/';
  more.append(ask);
  lgBody.append(more);
}
lgq.addEventListener('input', () => { clearTimeout(lgTyping); lgTyping = setTimeout(loadLedger, 250); });
$('#lg-add').addEventListener('click', () => showByHand('home'));
lgDlg.querySelector('[data-close]').addEventListener('click', () => lgDlg.close());
lgDlg.addEventListener('click', e => { if (e.target === lgDlg) lgDlg.close(); });
lgDlg.addEventListener('cancel', e => { if (picking || editing) { e.preventDefault(); if (picking) closePicker(true); else { editing = null; drawLedger(); } } });
lgDlg.addEventListener('close', () => { if (lgDlg.open) return; closePicker(); editing = null; }); // close fires after the next open may have begun: a late answer only redraws a closed dialog

// ---------- the category picker, on every transaction (the ledger modals and an account's detail) ----------
// A list with a search box and a tick on the current category; the box (ticked) makes it every charge from that
// merchant from now on (tx_merchant_rule), unticked this charge only (tx_category_set). It says what moves between budgets.
function budgetsCounting(code, merchant) {
  const m = String(merchant ?? '').toLowerCase();
  return (budgList ?? []).filter(b => b.categories.some(c => code && (c.code === code || code.startsWith(`${c.code}_`))) || b.merchants.some(x => x.toLowerCase() === m)).map(b => bName(b.name));
}
const andList = xs => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] ?? '');
function budgetEffect(t, code) {
  const before = budgetsCounting(t.code, t.name);
  if (code === undefined) return before.length ? `Moves it between budgets too: out of ${andList(before)}.` : 'It counts toward no budget now.';
  const after = budgetsCounting(code, t.name), out = before.filter(b => !after.includes(b)), into = after.filter(b => !before.includes(b));
  if (!out.length && !into.length) return after.length ? `It stays in ${andList(after)}.` : 'It counts toward no budget either way.';
  return `Moves it between budgets too: ${[out.length ? `out of ${andList(out)}` : '', into.length ? `into ${andList(into)}` : ''].filter(Boolean).join(', ')}.`;
}
const txNoun = t => (t.amount < 0 ? 'transaction' : 'charge'); // money in (negative) may be a deposit, a refund or a card payment
function categorySaid(t, r) {
  const lab = r.category ? (cats?.find(c => c.code === r.category)?.label ?? r.category) : 'no category';
  if (r.rule) return `Every ${t.name || 'charge from that merchant'} charge is under ${lab} from now on${r.charges ? `: ${plural(r.charges, 'charge')} so far` : ''}.`;
  return `This ${t.name || ''} ${txNoun(t)} is under ${lab} now.`.replace('  ', ' ');
}

function catButton(t, onDone) {
  const wrap = el('span', 'catw'), b = el('button', `cat-btn${t.code ? '' : ' none'}`);
  b.type = 'button';
  b.append(t.label || 'Uncategorized', el('i', 'chev'));
  b.setAttribute('aria-haspopup', 'listbox');
  b.setAttribute('aria-expanded', 'false');
  b.setAttribute('aria-label', `Category: ${t.label || 'none'}. Change it`);
  b.addEventListener('click', e => { e.stopPropagation(); if (picking?.btn === b) closePicker(true); else openPicker(wrap, b, t, onDone); });
  wrap.append(b);
  return wrap;
}
function closePicker(refocus = false) {
  if (!picking) return;
  const p = picking;
  picking = null;
  p.pop.remove();
  p.btn.setAttribute('aria-expanded', 'false');
  p.wrap.closest('li')?.classList.remove('picking');
  if (refocus) p.btn.focus();
}
async function openPicker(wrap, b, t, onDone) {
  closePicker();
  if (!cats) { try { cats = (await api('/api/money/budgets/choices')).categories.filter(c => c.group); } catch { cats = []; } }
  if (!budgList) { try { budgList = (await api('/api/money/budgets'))?.budgets ?? []; } catch { budgList = []; } }
  const pop = el('div', 'catpick'), lab = el('label', 'search'), q = el('input'), ul = el('ul'), err = el('p', 'cp-err');
  pop.addEventListener('click', e => e.stopPropagation());
  q.type = 'search';
  q.placeholder = 'Find a category';
  q.autocomplete = 'off';
  q.spellcheck = false;
  lab.innerHTML = '<i class="i i-search" aria-hidden="true"></i><span class="vh">Find a category</span>';
  lab.append(q);
  ul.setAttribute('role', 'listbox');
  ul.setAttribute('aria-label', `Categories for ${t.name || `this ${txNoun(t)}`}`);
  const every = el('input');
  every.type = 'checkbox';
  every.checked = !!t.name;
  every.disabled = !t.name;
  const all = el('label', 'cp-all');
  all.append(every, el('span', null, t.name ? `Every ${t.name} charge, from now on` : `This ${txNoun(t)} only: it has no merchant name`));
  const note = el('p', 'cp-note', budgetEffect(t));
  err.hidden = true;
  err.setAttribute('role', 'alert');
  const choose = async code => {
    err.hidden = true;
    try {
      const r = await send('PUT', `/api/money/transactions/${enc(t.id)}/category`, { category: code, every_from_merchant: every.checked });
      data = r.purse;
      closePicker();
      drawPurse();
      onDone(r.result);
    } catch (e) { err.textContent = `Not saved: ${e.message}`; err.hidden = false; }
  };
  const fill = () => {
    const n = q.value.trim().toLowerCase();
    ul.replaceChildren();
    const opt = c => {
      const li = el('li');
      li.setAttribute('role', 'option');
      li.tabIndex = -1;
      li.dataset.code = c.code;
      li.setAttribute('aria-selected', c.code === t.code);
      const s = el('span', null, c.label);
      if (n || c.code === t.code) s.append(el('small', null, c.group));
      li.append(s);
      if (c.code === t.code) li.append(el('i', 'i i-tick'));
      li.addEventListener('click', () => choose(c.code));
      li.addEventListener('mouseenter', () => { note.textContent = budgetEffect(t, c.code); });
      li.addEventListener('focus', () => { note.textContent = budgetEffect(t, c.code); });
      return li;
    };
    const hit = c => !n || c.label.toLowerCase().includes(n) || c.group.toLowerCase().includes(n);
    if (!n) {
      const used = cats.filter(c => c.charges > 0 || c.code === t.code).sort((a, b) => (b.code === t.code) - (a.code === t.code) || b.charges - a.charges).slice(0, 10);
      if (used.length) { const g = el('li', 'grp', 'Yours'); g.setAttribute('role', 'presentation'); ul.append(g, ...used.map(opt)); }
    }
    let grp = null;
    for (const c of cats.filter(hit)) {
      if (!n && c.group !== grp) { grp = c.group; const g = el('li', 'grp', grp); g.setAttribute('role', 'presentation'); ul.append(g); }
      ul.append(opt(c));
    }
    if (!ul.querySelector('[role=option]')) ul.append(el('li', 'grp', 'No category by that name.'));
  };
  const opts = () => [...ul.querySelectorAll('[role=option]')];
  pop.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(true); return; }
    const o = opts(), i = o.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); o[Math.min(o.length - 1, i + 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) q.focus(); else o[i - 1].focus(); }
    else if (e.key === 'Enter' && i >= 0) { e.preventDefault(); o[i].click(); }
    else if (e.key === 'Enter' && document.activeElement === q && o.length) { e.preventDefault(); o[0].click(); }
  });
  q.addEventListener('input', fill);
  fill();
  pop.append(lab, ul, all, note, err);
  wrap.append(pop);
  wrap.closest('li')?.classList.add('picking');
  b.setAttribute('aria-expanded', 'true');
  picking = { pop, btn: b, wrap };
  // Near the bottom of its list, it opens upward
  const box = wrap.closest('.lg-list, .tx, dialog');
  if (box && pop.getBoundingClientRect().bottom > box.getBoundingClientRect().bottom) { pop.style.top = 'auto'; pop.style.bottom = 'calc(100% + .3rem)'; }
  q.focus();
  ul.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('click', () => closePicker());

// ---------- Add an account, Reconnect and Remove (money-v2-backpack.html ?add=pick|plaid|done|renew, ?remove=1) ----------
// The keys go into this plate's boxes, are POSTed to the server, which writes them to the money store's 0600 secrets
// file, and never come back: the page knows only the client_id's last 4 and whether a secret is set. Plaid's own page
// opens in a new tab (Hosted Link); the plate polls the server, which polls Plaid, until the bank is in.
const addDlg = $('#add'), abBody = addDlg.querySelector('.ab-body');
let keys = null, view = null, poll = null, plaidUrl = null, plaidSession = null, renewing = null;
const ENV_NAME = { production: 'Trial or Production', sandbox: 'Sandbox' };
const POLL_MS = 3000;

function stepsBar(n, renew, labels = null) {
  const top = el('div', 'ab-top'), ol = el('ol', 'steps');
  ol.setAttribute('aria-label', 'Steps');
  (labels ?? (renew ? ['Log in again', 'Counting'] : ['Choose how', 'Connect', 'Done'])).forEach((label, i) => {
    const li = el('li', i + 1 < n ? 'did' : null, label);
    li.dataset.n = i + 1;
    if (i + 1 === n) li.setAttribute('aria-current', 'step');
    ol.append(li);
  });
  const close = el('button', 'btn close');
  close.type = 'button';
  close.innerHTML = '<i class="i i-x"></i>Close<kbd aria-hidden="true">Esc</kbd>';
  close.addEventListener('click', () => addDlg.close());
  top.append(ol, close);
  return top;
}
function vega(text) {
  const d = el('div', 'vline');
  d.innerHTML = '<span class="face"><img src="billion.svg" alt=""></span><div><b>Vega</b><p></p></div>';
  window.starQuestTheme?.dress(d.querySelector('img')); // the theme's Vega (public/theme-boot.js)
  d.querySelector('p').textContent = text;
  return d;
}
function lockLine(text) {
  const p = el('p', 'lockline');
  p.innerHTML = '<i class="i i-lock"></i><span></span>';
  p.querySelector('span').textContent = text;
  return p;
}
const foot = (...kids) => { const f = el('div', 'ab-foot'); f.append(...kids); return f; };
const grow = text => el('p', 'grow', text);
function btn(text, cls, onClick) {
  const b = el('button', `btn ${cls || ''}`.trim(), text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
const errLine = () => { const p = el('p', 'ab-err'); p.setAttribute('role', 'alert'); p.hidden = true; return p; };
const showErr = (p, text) => { p.textContent = text; p.hidden = !text; };
function stopPoll() { if (poll) clearTimeout(poll); poll = null; }
function show(name, title, ...nodes) {
  stopPoll();
  view = name;
  addDlg.querySelector('h2').textContent = title;
  abBody.replaceChildren(...nodes);
  if (!addDlg.open) addDlg.showModal();
  (abBody.querySelector('[autofocus]') ?? abBody.querySelector('.ab-top .close'))?.focus({ focusVisible: false });
}
addDlg.addEventListener('close', () => {
  stopPoll(); view = null; renewing = null; dropUpload();
  // a redraw while the plate was open replaced (or, with a bank in, removed) the purse's button: don't drop focus to the page
  if (addFromPurse && document.activeElement === document.body) (purseEl.querySelector('[data-add-account]') ?? fold).focus();
  addFromPurse = false;
});
// the plate's key caps: a digit picks the way in that wears it (mock.js's own number keys stay out of dialogs)
addDlg.addEventListener('keydown', e => {
  if (view !== 'pick' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const c = addDlg.querySelectorAll('.providers .choice')[e.key - 1];
  if (c) { e.preventDefault(); c.click(); }
});
addDlg.addEventListener('click', e => { if (e.target === addDlg) addDlg.close(); });

async function loadKeys() {
  try { keys = (await api('/api/money/plaid/keys')).keys; } catch { keys = null; }
  return keys;
}

// A new tab, opened on the click itself (one opened after an await is a blocked popup in Safari), sent to Plaid's
// page once the server has it. Blocked anyway: the plate's link opens it.
function blankTab() {
  const w = window.open('', '_blank');
  if (w) w.opener = null;
  return w;
}
const sendTab = (w, url) => { if (w && !w.closed) w.location.href = url; };

async function openAdd(which) {
  if (which === 'plaid') return showPlaid();
  if (which === 'keys') return showPlaid({ keysOnly: true });
  // An empty store is asked again: a bank may have arrived since the page last heard (the count timer finishing a Plaid
  // link, another tab), and the bring-over would replace it
  if (data?.has_data === false) {
    const from = view;
    try { data = await api('/api/money/purse'); drawPurse(); drawKey(); } catch {}
    if (view !== from) return; // closed, or gone elsewhere, while asking
  }
  const ol = el('ol', 'providers');
  ol.setAttribute('aria-label', 'How to connect');
  const choice = (title, desc, cost, small, tags, { href, onClick, soonNote, cls = '', after = null } = {}) => {
    const li = el('li');
    const c = el(href ? 'a' : 'button', `choice ${cls}`.trim());
    if (href) c.href = href; else c.type = 'button';
    c.innerHTML = `<kbd>${ol.children.length + 1}</kbd><strong></strong><span></span><span class="cost"></span><ul></ul>`;
    c.querySelector('strong').textContent = title;
    c.querySelector('span').textContent = desc;
    const co = c.querySelector('.cost');
    co.append(cost, el('small', null, small));
    for (const t of tags) c.querySelector('ul').append(el('li', null, t));
    if (soonNote) { c.setAttribute('aria-disabled', 'true'); c.append(el('span', 'soon', soonNote)); c.addEventListener('click', e => e.preventDefault()); }
    else if (onClick) c.addEventListener('click', onClick);
    li.append(c);
    if (after) li.append(after);
    ol.append(li);
  };
  // only into an empty money store: bringing over replaces the whole store (Settings, Money still does, saying so)
  if (data?.has_data === false) choice('Bring over from Finnamon', 'Your copied finnamon.db becomes Star Quest\'s money store as it is, with every bank, transaction, budget and category. Its Plaid keys come too, so you don\'t log in again.', 'Free', 'uses your Plaid plan', ['In Settings, under Money', 'A dry run first, then one confirm'], { href: 'settings.html#money-h' });
  choice('SimpleFIN Bridge', 'Connect your banks on SimpleFIN\'s site, then paste one setup token here. No developer account.', '$15 a year', 'or $1.50 a month', ['Up to 25 banks', 'Counted twice a day', 'US banks'], { onClick: () => showSimplefin(), after: precheck() });
  choice('Plaid', 'Your own Plaid developer keys. You log in to the bank on Plaid\'s page; Star Quest never sees your bank password.', 'Free for 10 banks', 'Plaid\'s Trial plan', ['Needs a Plaid account and Production access', 'Updates several times a day', 'US and Canada'], { onClick: () => showPlaid(), cls: 'rec' });
  choice('Import a file', 'A CSV or OFX you download from the bank\'s own site. Works for any bank, even one nobody else reaches.', 'Free', 'no keys at all', ['Updates when you import again', 'CSV, OFX or QFX'], { onClick: () => showFileAccount() });
  choice('Something you own or owe', 'A home, a car, a loan from family, cash at home: anything no bank reports. You give it a value; it counts in net worth as your estimate.', 'Free', 'by hand', ['No login', 'Update the value any time'], { onClick: () => showByHand(), cls: 'own' });
  show('pick', 'Add an account', stepsBar(1), vega('Pick how Star Quest reaches it. Any secret goes in a box here, never to me in chat.'), ol,
    foot(grow('Not sure? SimpleFIN is the least setup for most US banks.')));
}

// ---------- SimpleFIN Bridge (money-v2-backpack.html ?add=simplefin) ----------
// The setup token goes into this plate's box and is POSTed once to the server, which claims it (one POST to SimpleFIN)
// and keeps only the access link it gets back, in the money store's 0600 secrets file. The page never sees that link.
// Before paying, the bank list: SimpleFIN Bridge's institution search is public, so the plate links it.
const SF_BRIDGE = 'https://beta-bridge.simplefin.org/';
const SF_SEARCH = 'https://beta-bridge.simplefin.org/search-institutions';
const outLink = (text, href) => { const a = el('a', null, text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.append(el('i', 'i i-out')); return a; };
function precheck() {
  const p = el('p', 'precheck');
  const span = el('span');
  span.append(el('b', null, 'Is your bank on it?'), ' SimpleFIN\'s bank list is free to search before you pay: ', outLink('look up your bank', SF_SEARCH), '.');
  p.append(el('i', 'i i-search'), span);
  return p;
}
// renew: a SimpleFIN bank whose access link was cut off (a 403): the same form, for a new setup token
function showSimplefin({ renew = null } = {}) {
  const err = errLine();
  const how = el('ol', 'howto');
  const step = (...kids) => { const li = el('li'), sp = el('span'); sp.append(...kids); li.append(sp); how.append(li); };
  if (renew) {
    step('Open ', outLink('SimpleFIN Bridge', SF_BRIDGE), ' and sign in. Check that ', el('b', null, renew.name), ' is still connected there.');
  } else {
    step('Open ', outLink('SimpleFIN Bridge', SF_BRIDGE), ', make an account and connect your banks there.');
  }
  step('On SimpleFIN, choose ', el('b', null, 'New connection'), ' for an app, and copy the setup token it shows.');
  step('Paste it below and press Connect.');
  const f = el('div', 'field');
  f.innerHTML = '<label for="sf-tok">Setup token <small>a long line of letters and numbers</small></label><textarea id="sf-tok" spellcheck="false" autocomplete="off" autocapitalize="off"></textarea>';
  const tok = f.querySelector('textarea');
  tok.autofocus = true;
  const go = btn('Connect', 'send', async () => {
    showErr(err, '');
    const token = tok.value.trim();
    if (!token) { showErr(err, 'Paste the setup token from SimpleFIN Bridge.'); tok.focus(); return; }
    go.disabled = true;
    go.textContent = 'Connecting…';
    try {
      const r = await api('/api/money/simplefin/claim', { token });
      tok.value = '';
      showSimplefinDone(r, renew);
    } catch (e) {
      tok.value = ''; // a token that was refused may have been used up: a new one is pasted, never this one again
      showErr(err, e.message);
      go.disabled = false;
      go.textContent = 'Connect';
    }
  });
  const back = btn(renew ? 'Cancel' : 'Back', 'back', () => (renew ? addDlg.close() : openAdd('pick')));
  const line = renew
    ? `SimpleFIN Bridge stopped taking Star Quest's link for ${renew.name}. A new setup token brings it back, history and all.`
    : 'Three steps, and every bank on your SimpleFIN account comes in at once.';
  show(renew ? 'sf-renew' : 'simplefin', renew ? `Reconnect ${renew.name}` : 'Add an account', renew ? stepsBar(1, true, ['New setup token', 'Counting']) : stepsBar(2), vega(line), how, ...(renew ? [] : [precheck()]), f,
    lockLine('The token goes straight to Star Quest on this machine and never goes through my chat. It works once: Star Quest swaps it for an access link, locked here where workers can\'t read it.'),
    err, foot(back, go));
}
function showSimplefinDone(r, renew) {
  if (r.accounts) { accts = r.accounts; data = r.purse; drawPurse(); drawKey(); if (acctsDlg.open) drawAccounts(); }
  const won = el('div', 'won');
  won.innerHTML = '<span class="coin" aria-hidden="true"></span><div><h3></h3><p></p></div>';
  const names = r.banks.map(b => b.name);
  won.querySelector('h3').textContent = !names.length ? 'SimpleFIN is connected' : renew ? `${renew.name} is back` : `${names.length === 1 ? names[0] : plural(names.length, 'bank')} ${names.length === 1 ? 'is' : 'are'} in Financial accounts`;
  won.querySelector('p').textContent = !names.length
    ? 'There are no banks on that SimpleFIN account yet. Connect them on SimpleFIN Bridge; they come in at the next count.'
    : `${names.length > 1 ? `${names.join(', ')}: ` : ''}${plural(r.new_accounts.length, 'account')} and ${plural(r.transactions, 'transaction')} so far.${r.errors ? ` ${plural(r.errors, 'bank')} reported a problem; the accounts list says which.` : ' Your net worth counts them now.'}`;
  const ul = el('ul', 'ac-rows newp');
  for (const a of r.new_accounts.slice(0, 12)) {
    const li = el('li', 'ac'), main = el('span', 'ac-main');
    main.append(el('b', null, acctName(a)), acctMeta(a, false, ''));
    li.append(main, balance(a));
    ul.append(li);
  }
  const top = renew ? stepsBar(2, true, ['New setup token', 'Counting']) : stepsBar(3);
  show('sf-done', renew ? `Reconnect ${renew.name}` : 'Add an account', top, won, ul,
    vega(`${renew ? '' : filedUnder(r, r.new_accounts)}I count SimpleFIN banks twice a day, and fill in up to two years of history a little each time. If a bank needs a new sign-in, I'll say so on the Bulletin.`),
    foot(...(renew ? [] : [btn('Add another bank', 'back', () => openAdd('pick'))]), btn('See all accounts', 'send', () => { addDlg.close(); openAccounts(); })));
}

// The Plaid step: the keys form (first time, or Change keys), else the saved keys and Log in to your bank on Plaid
async function showPlaid({ keysOnly = false, editing = false } = {}) {
  await loadKeys();
  const k = keys ?? {};
  const form = keysOnly || editing || !k.ready;
  const err = errLine();
  const nodes = [];
  let fields = null;
  if (form) {
    fields = el('div');
    const envF = el('div', 'field');
    envF.innerHTML = '<label>Your Plaid account <small>Plaid dashboard → Team settings → Keys</small></label><div class="seg" role="radiogroup" aria-label="Plaid environment"></div>';
    for (const env of ['production', 'sandbox']) {
      const l = el('label'), r = el('input');
      Object.assign(r, { type: 'radio', name: 'plaid-env', value: env, checked: (k.environment || 'production') === env, disabled: !!k.forced });
      l.append(r, env === 'production' ? 'Trial or Production' : 'Sandbox (test banks)');
      envF.querySelector('.seg').append(l);
    }
    const two = el('div', 'field two');
    two.innerHTML = '<div class="field" style="margin:0"><label for="plaid-cid">client_id</label><input id="plaid-cid" autocomplete="off" spellcheck="false" autocapitalize="off"></div>'
      + '<div class="field" style="margin:0"><label for="plaid-sec">Secret</label><input id="plaid-sec" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off"></div>';
    const cid = two.querySelector('#plaid-cid'), sec = two.querySelector('#plaid-sec');
    if (k.client_id_last4) cid.placeholder = `ends ···${k.client_id_last4} (type it all again)`;
    const setSecHint = () => {
      const env = fields.querySelector('input[name="plaid-env"]:checked')?.value;
      const has = env === 'sandbox' ? k.sandbox_secret_set : k.production_secret_set;
      sec.placeholder = has ? 'secret set: leave blank to keep it' : '';
    };
    fields.append(envF, two);
    fields.addEventListener('change', setSecHint);
    setSecHint();
    cid.autofocus = true;
    nodes.push(fields, lockLine('Locked in the money store\'s secrets file on this machine, where workers can\'t read them, and never shown here again.'));
  } else {
    const saved = el('div', 'saved');
    saved.innerHTML = '<i class="i i-key"></i><span class="grow"><b>Plaid developer keys</b> <span class="num"></span></span>';
    saved.querySelector('.num').textContent = `client_id ···${k.client_id_last4} · secret set · ${ENV_NAME[k.environment] ?? k.environment}`;
    saved.append(btn('Change keys', 'back', () => showPlaid({ editing: true })));
    nodes.push(saved);
  }
  if (!keysOnly) {
    const how = el('ol', 'howto');
    how.style.marginTop = '1rem';
    for (const t of [form ? 'Save, and Plaid\'s own page opens in a new tab.' : 'Plaid\'s own page opens in a new tab.', 'Pick your bank and log in there. Big banks send you to their own site to say yes.', 'Come back here: the bank joins Financial accounts by itself.']) { const li = el('li'); li.append(el('span', null, t)); how.append(li); }
    nodes.push(how);
  }
  nodes.push(err);
  const go = btn(keysOnly ? 'Save the keys' : form ? 'Save and log in on Plaid' : 'Log in to your bank on Plaid', 'send', async () => {
    showErr(err, '');
    let body = null;
    if (fields) {
      body = { client_id: fields.querySelector('#plaid-cid').value.trim(), secret: fields.querySelector('#plaid-sec').value.trim(), environment: fields.querySelector('input[name="plaid-env"]:checked')?.value };
      if (!body.client_id) { showErr(err, 'Type the client_id.'); fields.querySelector('#plaid-cid').focus(); return; }
    }
    const w = keysOnly ? null : blankTab();
    go.disabled = true;
    try {
      if (body) {
        keys = (await api('/api/money/plaid/keys', body)).keys;
        fields.querySelector('#plaid-sec').value = '';
        drawPlaidKey();
      }
      if (keysOnly) { addDlg.close(); return; }
      await startLink(w);
    } catch (e) {
      w?.close();
      showErr(err, e.message);
      go.disabled = false;
    }
  });
  const back = btn(keysOnly ? 'Cancel' : 'Back', 'back', () => (keysOnly ? addDlg.close() : editing ? showPlaid() : openAdd('pick')));
  const footNote = keysOnly ? 'Keys from another Plaid team can\'t read the banks already linked, so Star Quest refuses a different client_id while any Plaid bank is linked.'
    : form ? 'No Plaid account yet? Its sign-up gives Sandbox keys at once; real banks need Production access, which can take days.' : null;
  nodes.push(foot(...(footNote ? [grow(footNote)] : []), back, go));
  const line = keysOnly ? 'The keys that let Star Quest link banks through Plaid. They go in these boxes, not to me.'
    : form ? 'Plaid needs your own developer keys, once. They go in these boxes, not to me.'
      : 'You log in to your bank on Plaid\'s own page, so I never see the login.';
  show(keysOnly ? 'keys' : 'plaid', keysOnly ? 'Plaid developer keys' : 'Add an account', ...(keysOnly ? [] : [stepsBar(2)]), ...(keysOnly ? [stepsBarClose()] : []), vega(line), ...nodes);
}
function stepsBarClose() { const t = stepsBar(0); t.querySelector('.steps').remove(); t.style.justifyContent = 'flex-end'; return t; }

async function startLink(w) {
  const r = await api('/api/money/plaid/link', {});
  if (r.state === 'linked') { w?.close(); return showDone(r); }
  if (r.state !== 'open') throw new Error(r.error || 'Plaid sent no login page. Try again in a minute.');
  plaidUrl = r.url;
  plaidSession = r.session ?? null; // the plate's poll asks about THIS add, whoever completes it
  sendTab(w, r.url);
  showWaiting({ reused: r.reused, blocked: !w });
}

function waitingBits(text, url) {
  const p = el('p', 'waiting');
  p.setAttribute('role', 'status');
  p.append(el('i', 'nib'), el('span', null, text));
  const again = el('a', 'btn back', 'Open Plaid\'s page again');
  again.href = url;
  again.target = '_blank';
  again.rel = 'noopener noreferrer';
  return [p, again];
}

function showWaiting({ reused = false, blocked = false } = {}) {
  const note = el('p', 'ab-note');
  note.hidden = !(reused || blocked);
  note.textContent = blocked ? 'Your browser kept the new tab from opening. Open Plaid\'s page with the button below.' : 'Your earlier Plaid page is still open, so it is the same one: you can pick up where you left off.';
  const [p, again] = waitingBits('Waiting for you on Plaid\'s page…', plaidUrl);
  const label = p.querySelector('span');
  const say = t => { label.textContent = t; };
  const err = errLine();
  // The wait says what is true: Plaid's page, then counting once the server has the login; if the server has no word
  // of this add, a label and Check again, never "Waiting…" on
  const check = btn('Check again', 'back', () => { check.hidden = true; again.hidden = false; say('Waiting for you on Plaid\'s page…'); tick(); });
  check.hidden = true;
  show('wait', 'Add an account', stepsBar(2), vega('Log in to your bank on Plaid\'s page, in the other tab. This plate fills in when you\'re done.'), note, p, err,
    foot(grow('Closing this plate is fine: the bank still arrives. Plaid\'s page stays good for about four hours.'), again, check));
  const gen = ++waitGen; // this wait's own loop: a check from an earlier plate that resolves late does nothing
  const mine = () => view === 'wait' && gen === waitGen;
  const tick = async () => {
    stopPoll();
    if (!mine()) return;
    try {
      const r = await api('/api/money/plaid/link/check', { session: plaidSession });
      if (!mine()) return;
      if (r.state === 'linked') return showDone(r);
      if (r.state === 'closed') { note.hidden = false; note.textContent = 'You closed Plaid\'s page without adding a bank. Open it again to carry on, or close this plate.'; }
      if (r.state === 'expired') { p.hidden = true; again.hidden = true; showErr(err, 'That Plaid page has expired or was used up. Start again from Add an account.'); return; }
      if (r.state === 'none') { say('Can\'t tell how Plaid\'s page ended.'); showErr(err, ''); again.hidden = true; check.hidden = false; check.focus(); return; }
      say(r.state === 'counting' ? 'Counting the new accounts…' : 'Waiting for you on Plaid\'s page…');
      again.hidden = r.state === 'counting'; // Plaid's page is done: nothing to open again
      showErr(err, '');
    } catch (e) { if (!mine()) return; showErr(err, `${e.message} I'll keep checking.`); }
    poll = setTimeout(tick, POLL_MS);
  };
  poll = setTimeout(tick, POLL_MS);
}
let waitGen = 0;

function showDone(r) {
  if (r.accounts) { accts = r.accounts; data = r.purse; drawPurse(); drawKey(); if (acctsDlg.open) drawAccounts(); }
  const won = el('div', 'won');
  won.innerHTML = '<span class="coin" aria-hidden="true"></span><div><h3></h3><p></p></div>';
  won.querySelector('h3').textContent = `${r.institution || 'Your bank'} is in Financial accounts`;
  won.querySelector('p').textContent = r.synced
    ? `${plural(r.new_accounts.length, 'account')} and ${plural(r.transactions, 'transaction')} so far. Your net worth counts them now.`
    : `${plural(r.new_accounts.length, 'account')}. Its first count didn't finish (${r.error}); the next count tries again.`;
  const ul = el('ul', 'ac-rows newp');
  for (const a of r.new_accounts) {
    const li = el('li', 'ac'), main = el('span', 'ac-main');
    main.append(el('b', null, acctName(a)), acctMeta(a, false, ''));
    li.append(main, balance(a));
    ul.append(li);
  }
  show('done', 'Add an account', stepsBar(3), won, ul,
    vega(`I'll count it with the others every few hours. ${filedUnder(r, r.new_accounts)}${r.marked_joint ? `${plural(r.marked_joint, 'account')} looked like ${r.marked_joint === 1 ? 'one' : 'ones'} you already had through another login, so I count ${r.marked_joint === 1 ? 'it' : 'them'} once, as joint. ` : ''}Hide any account you don't want counted from the accounts list.`),
    foot(btn('Add another bank', 'back', () => openAdd('pick')), btn('See all accounts', 'send', () => { addDlg.close(); openAccounts(); })));
}

// Whose the new accounts are, when the household has two owners or a joint account: new banks are filed under the
// first owner, as Finnamon files them, and an account's detail changes it
function filedUnder(r, accounts) {
  if (!r.accounts?.household?.show) return '';
  const names = [...new Set(accounts.filter(a => a.owner !== 'joint').map(a => a.owner_name).filter(Boolean))]; // marked joint: the plate's own sentence says so
  return names.length ? `I filed ${accounts.length === 1 ? 'it' : 'them'} under ${names.join(' and ')}; an account's detail changes whose it is. ` : '';
}
// Reconnect: Plaid's update mode, for the login the bank row names (the failing one, else one whose consent expires)
function openRenew(b) {
  renewing = b;
  const item = b.reconnect_item;
  // One statement, one quiet line, the button: each fact once (the accounts window names the accounts)
  const login = b.logins?.find(l => l.id === item); // the login this renews, not every login at the bank
  const n = login?.accounts ?? b.accounts.length;
  const expires = login?.consent_expires ?? b.consent_expires;
  const stay = !n ? 'its history stays' : n === 1 ? 'your account and its history stay' : `your ${n} accounts and their history stay`;
  const line = b.need
    ? `${b.name} needs you to log in again, on Plaid's page. ${stay[0].toUpperCase()}${stay.slice(1)}, and I never see the login.`
    : `${b.name}'s Plaid connection expires ${dayOnly(expires)}. Log in again on Plaid's page to keep it: ${stay}, and I never see the login.`;
  // the failing login's own last sync: synced_at is the newest across every login at the bank
  const detail = `${b.need && b.since ? `Last synced ${when(b.since, { time: false })}. ` : ''}Nothing new is billed.`;
  const err = errLine();
  const go = btn(`Log in to ${b.name} on Plaid`, 'send', async () => {
    showErr(err, '');
    const w = blankTab();
    go.disabled = true;
    try {
      const r = await api(`/api/money/banks/${encodeURIComponent(item)}/reconnect`, {});
      if (r.state !== 'open') throw new Error(r.error || 'Plaid sent no login page. Try again in a minute.');
      plaidUrl = r.url;
      sendTab(w, r.url);
      renewWaiting(b, { blocked: !w, reused: r.reused });
    } catch (e) { w?.close(); showErr(err, e.message); go.disabled = false; }
  });
  go.autofocus = true;
  show('renew', `Reconnect ${b.name}`, stepsBar(1, true), vega(line), err, foot(grow(detail), go));
}

function renewWaiting(b, { blocked, reused }) {
  const item = b.reconnect_item;
  const note = el('p', 'ab-note');
  note.hidden = !(blocked || reused);
  note.textContent = blocked ? 'Your browser kept the new tab from opening. Open Plaid\'s page with the button below.' : 'The Plaid page you opened a moment ago is still good, so it is the same one.';
  const [p, again] = waitingBits('Waiting for you on Plaid\'s page…', plaidUrl);
  const err = errLine();
  show('renew-wait', `Reconnect ${b.name}`, stepsBar(1, true), vega(`Log in to ${b.name} on Plaid's page, in the other tab. This plate fills in when you're done.`), note, p, err,
    foot(grow('Closing this plate is fine: the bank is still counted.'), again));
  const tick = async () => {
    if (view !== 'renew-wait') return;
    try {
      const r = await api(`/api/money/banks/${encodeURIComponent(item)}/reconnect/check`, {});
      if (view !== 'renew-wait') return;
      if (r.accounts) { accts = r.accounts; data = r.purse; drawPurse(); drawKey(); if (acctsDlg.open) drawAccounts(); }
      if (r.state === 'reconnected' || r.state === 'over') return renewDone(b);
      if (r.state === 'refused') { showErr(err, `Plaid says ${b.name} still needs a new login (${r.error}). Try Reconnect again.`); return; }
      if (r.state === 'closed') { showErr(err, `Plaid's page closed without a new login, and ${b.name} still needs one. Try Reconnect again.`); return; }
      showErr(err, '');
    } catch (e) { showErr(err, `${e.message} I'll keep checking.`); }
    poll = setTimeout(tick, POLL_MS);
  };
  poll = setTimeout(tick, POLL_MS);
}

function renewDone(b) {
  const won = el('div', 'won');
  won.innerHTML = '<span class="coin" aria-hidden="true"></span><div><h3></h3><p></p></div>';
  won.querySelector('h3').textContent = `${b.name} is back`;
  won.querySelector('p').textContent = 'Counted again, with the same accounts and their history.';
  const top = stepsBar(2, true);
  top.querySelector('li').classList.add('did');
  show('renew-done', `Reconnect ${b.name}`, top, won, foot(btn('See all accounts', 'send', () => { addDlg.close(); openAccounts(); })));
}

// ---------- A bank by file (money-v2-backpack.html ?add=file, ?accounts=1&import=file|match|preview|done) ----------
// Add an account → From a file makes a manual account (its bank lands under By file), then the import plate takes a
// CSV, OFX or QFX from this computer: the server reads it in memory (never on disk, never to Vega), asks for the
// columns the first time a CSV layout is seen, shows the preview, and writes it on Import.
const IMP_STEPS = ['Choose a file', 'Match columns', 'Preview', 'Done'];
const KIND_CHOICES = [['checking', 'Checking'], ['savings', 'Savings'], ['credit', 'Credit card (a debt)'], ['loan', 'Loan (a debt)'], ['investment', 'Investment']];
const ROLE_CHOICES = [['date', 'Date'], ['name', 'Description'], ['amount', 'Amount'], ['debit', 'Money out'], ['credit', 'Money in'], ['balance', 'Balance'], ['', 'Ignore']];
let imp = null; // { bank, account, token, file, layout, roles: [role per column], dateFormat, flip, remember, preview }

function dropUpload() {
  if (imp?.token && imp.bank?.file?.item_id) fetch(`/api/money/banks/${encodeURIComponent(imp.bank.file.item_id)}/import/cancel`, { method: 'POST', headers: { 'X-Star-Quest': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: imp.token }) }).catch(() => {});
  if (imp) imp.token = null;
}
function field(label, input, small) {
  const f = el('div', 'field'), l = el('label', null, label);
  if (small) l.append(el('small', null, small));
  l.htmlFor = input.id;
  f.append(l, input);
  return f;
}

function showFileAccount() {
  const err = errLine();
  const banks = (accts?.banks ?? []).filter(b => b.provider === 'file');
  const inst = Object.assign(el('input'), { id: 'file-inst', autocomplete: 'off', spellcheck: false, maxLength: 80, placeholder: 'HSBC' });
  const list = el('datalist');
  list.id = 'file-banks';
  for (const b of banks) list.append(Object.assign(el('option'), { value: b.name }));
  inst.setAttribute('list', 'file-banks');
  const name = Object.assign(el('input'), { id: 'file-name', autocomplete: 'off', spellcheck: false, maxLength: 80, placeholder: 'HSBC Checking' });
  const kind = el('select');
  kind.id = 'file-kind';
  for (const [k, l] of KIND_CHOICES) kind.append(Object.assign(el('option', null, l), { value: k }));
  inst.autofocus = true;
  const two = el('div', 'field two');
  two.style.marginTop = '0';
  two.append(field('Bank', inst, 'as its site names it'), field('Kind', kind));
  const go = btn('Add it and choose a file', 'send', async () => {
    showErr(err, '');
    const body = { institution: inst.value.trim(), name: name.value.trim(), kind: kind.value };
    if (!body.institution) { showErr(err, 'Type the bank\'s name.'); inst.focus(); return; }
    if (!body.name) { showErr(err, 'Name the account, like “HSBC Checking”.'); name.focus(); return; }
    go.disabled = true;
    try {
      const r = await api('/api/money/files', body);
      accts = r.accounts; data = r.purse; drawPurse(); drawKey(); if (acctsDlg.open) drawAccounts();
      const bank = accts.banks.find(b => b.file?.item_id === r.account.item_id);
      openImport(bank, r.account.account_id);
    } catch (e) { showErr(err, e.message); go.disabled = false; }
  });
  show('file', 'Add an account', stepsBar(2), vega('Name the bank and the account, then pick a CSV, OFX or QFX from the bank\'s own site.'),
    two, list, field('Account', name, 'what you call it'),
    lockLine('No login: a file holds no secret. The account goes under By file in Financial accounts.'),
    err, foot(btn('Back', 'back', () => openAdd('pick')), go));
}

// Add an account → Something you own or owe (?add=byhand): what it is, a name, its value today and a note. A home, a car
// or other property counts in Property (properties.set_value plus its kind); cash in Cash and a loan someone holds in
// Liabilities, as accounts under 'manual:by-hand' whose balance is the value.
const BH_KINDS = [['home', 'A home', 'i-house', 'Home'], ['car', 'A car', 'i-car', 'Family car'], ['other', 'Other property', 'i-box', 'Sailboat'], ['loan', 'A loan someone holds', 'i-owe', 'Loan from Aunt Rosa'], ['cash', 'Cash', 'i-cash', 'Cash at home']];
const BH_STEPS = ['Choose how', 'Details', 'Done'];
function showByHand(kind = null) {
  const err = errLine();
  const kinds = el('fieldset', 'kinds');
  kinds.append(el('legend', null, 'What is it?'));
  const name = Object.assign(el('input'), { id: 'bh-name', autocomplete: 'off', spellcheck: false, maxLength: 80 });
  const val = Object.assign(el('input'), { id: 'bh-value', autocomplete: 'off', inputMode: 'decimal', maxLength: 20, placeholder: '$14,500' });
  const note = Object.assign(el('input'), { id: 'bh-note', autocomplete: 'off', maxLength: 200, placeholder: 'Dealer trade-in quote, 2021 hatchback' });
  const valField = field('Value today', val, 'roughly is fine');
  const counts = el('p', 'counts-as');
  const pick = () => kinds.querySelector('input:checked')?.value ?? null;
  const amountNow = () => { const x = Number(val.value.replace(/[$,\s]/g, '')); return Number.isFinite(x) && x > 0 ? x : null; };
  const say = () => {
    const k = pick(), x = amountNow();
    const ic = BH_KINDS.find(b => b[0] === k)?.[2] ?? 'i-house';
    valField.querySelector('label').firstChild.textContent = k === 'loan' ? 'What you still owe' : 'Value today';
    name.placeholder = BH_KINDS.find(b => b[0] === k)?.[3] ?? 'Home';
    counts.replaceChildren(el('i', `i ${ic}`));
    const t = el('span');
    const moves = x == null ? '' : ` Net worth goes ${k === 'loan' ? 'down' : 'up'} `;
    if (k === 'loan') t.append('Counts in ', el('b', null, 'Liabilities'), ', ', el('em', null, 'owed'), '.');
    else if (k === 'cash') t.append('Counts in ', el('b', null, 'Cash'), '.');
    else if (k) t.append('Counts in ', el('b', null, 'Property'), ', ', el('em', null, 'your estimate'), '.');
    if (k && x != null) t.append(moves, el('b', null, v(whole(x))), '.');
    counts.append(t);
  };
  for (const [k, label, icon] of BH_KINDS) {
    const l = el('label'), r = el('input');
    r.type = 'radio';
    r.name = 'bh-kind';
    r.value = k;
    r.checked = k === (kind ?? 'home');
    r.addEventListener('change', say);
    l.append(r, el('i', `i ${icon}`), el('span', null, label));
    kinds.append(l);
  }
  val.addEventListener('input', say);
  say();
  name.autofocus = true;
  const go = btn('Add it', 'send', async () => {
    showErr(err, '');
    const body = { kind: pick(), name: name.value.trim(), value: val.value.trim(), note: note.value.trim() };
    if (!body.name) { showErr(err, 'Give it a name, like “Home” or “Loan from Aunt Rosa”.'); name.focus(); return; }
    if (!body.value) { showErr(err, body.kind === 'loan' ? 'Type what you still owe, roughly.' : 'Type what it\'s worth today, roughly.'); val.focus(); return; }
    go.disabled = true;
    try {
      const r = await api('/api/money/assets', body);
      afterByHand(r);
      showByHandDone(r.thing, body.kind);
    } catch (e) { showErr(err, e.message); go.disabled = false; }
  });
  for (const i of [name, val, note]) i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
  show('byhand', 'Add an account', stepsBar(2, false, BH_STEPS), vega('Tell me what it is and roughly what it\'s worth. I keep each value you give, and ask once a year whether it has changed.'),
    kinds, field('Name', name), valField, field('Note', note, 'optional: where the number came from'), counts,
    lockLine('No login: it\'s a number you keep, under By hand in Financial accounts. Nothing about it leaves this machine.'),
    err, foot(btn('Back', 'back', () => openAdd('pick')), go));
}
function showByHandDone(t, kind) {
  const where = kind === 'loan' ? 'Liabilities, as owed' : kind === 'cash' ? 'Cash' : 'Property, as your estimate';
  const d = parse(t.set_at) ?? new Date();
  const next = new Date(d); next.setFullYear(next.getFullYear() + 1);
  show('byhand-done', 'Add an account', stepsBar(3, false, BH_STEPS),
    vega(`${t.name} counts in ${where} now${veiled ? '' : `, at ${whole(t.value)}`}. Its pencil under By hand sets a new value; I'll ask around ${MONTHS_LONG[next.getMonth()]} next year whether it has changed.`),
    foot(btn('Add something else', 'back', () => showByHand(kind)), btn(lgDlg.open ? 'Done' : 'See it in Financial accounts', 'send', () => { addDlg.close(); if (!lgDlg.open) { openBanks.add('\u0000estimates'); openAccounts(); } })));
}

// Import into a bank by file: step 1, choose a file
function openImport(bank, accountId = null) {
  if (!bank?.file?.item_id) return;
  dropUpload();
  const own = bank.accounts;
  imp = { bank, account: accountId && own.some(a => a.id === accountId) ? accountId : own.find(a => !a.hidden)?.id ?? own[0]?.id, token: null };
  const err = errLine();
  const zone = el('label', 'drop-zone');
  zone.innerHTML = '<i class="i i-upload"></i><b>Drop a CSV, OFX or QFX file here</b><span>or <span class="lnk">pick one from this computer</span></span>';
  const input = Object.assign(el('input'), { type: 'file', accept: '.csv,.ofx,.qfx,.txt,text/csv' });
  input.setAttribute('aria-label', 'Choose a CSV, OFX or QFX file');
  zone.append(input);
  const send = async f => {
    if (!f) return;
    showErr(err, '');
    if (f.size > 10 * 1024 * 1024) { showErr(err, 'That file is over 10 MB. Download a shorter date range.'); return; }
    zone.classList.add('over');
    zone.querySelector('b').textContent = `Reading ${f.name}…`;
    try { await uploadFile(f); } catch (e) {
      zone.classList.remove('over');
      zone.querySelector('b').textContent = 'Drop a CSV, OFX or QFX file here';
      showErr(err, e.message);
      input.value = '';
    }
  };
  input.addEventListener('change', () => send(input.files[0]));
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); send(e.dataTransfer?.files?.[0]); });
  const dl = el('dl', 'dl-note');
  const row = (t, ...d) => { const dd = el('dd'); dd.append(...d); dl.append(el('dt', null, t), dd); };
  const pick = el('select');
  pick.setAttribute('aria-label', 'The account the rows go to');
  for (const a of own) pick.append(Object.assign(el('option', null, `${acctName(a)}${a.mask ? ` ···${a.mask}` : ''}`), { value: a.id, selected: a.id === imp.account }));
  pick.addEventListener('change', () => { imp.account = pick.value; drawLast(); });
  pick.className = 'into';
  const into = own.length > 1 ? [pick, ` · ${bank.name} · By file`] : [own[0] ? `${acctName(own[0])}${own[0].mask ? ` ···${own[0].mask}` : ''}` : '', ` · ${bank.name} · By file`];
  row('Into', ...into);
  const lastDd = el('dd'), lastDt = el('dt', null, 'Last file');
  dl.append(lastDt, lastDd);
  const drawLast = () => {
    const l = bank.file.accounts?.[imp.account] ?? null;
    lastDd.textContent = l ? `${l.file_name}, imported ${when(l.at, { time: false })}${l.first_date ? `: ${dayOnly(l.first_date)} to ${dayOnly(l.last_date)}` : ''}, ${plural(l.rows_new, 'new row')}` : 'None yet';
  };
  drawLast();
  row('Columns', bank.file.columns?.length ? `Remembered for ${bank.name}: a CSV like the last one skips to the preview` : 'The first CSV asks once which column is which');
  const line = lastImported(bank)
    ? `Download a newer file from ${bank.name}'s site, any range, even one that overlaps: rows I already have are skipped.`
    : `Download a file from ${bank.name}'s site, any range, and drop it here. You see the rows before anything is saved.`;
  input.autofocus = true;
  show('imp-file', `Import ${bank.name}`, stepsBar(1, false, IMP_STEPS), vega(line), zone, dl, err,
    foot(grow('Where on the bank\'s site? Usually Statements or Activity → Download. The file is read in memory and never kept.')));
}

async function uploadFile(f) {
  const item = imp.bank.file.item_id;
  const r = await fetch(`/api/money/banks/${encodeURIComponent(item)}/import?account=${encodeURIComponent(imp.account)}&name=${encodeURIComponent(f.name)}`, {
    method: 'POST', headers: { 'X-Star-Quest': '1', 'Content-Type': 'application/octet-stream' }, body: f,
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`);
  Object.assign(imp, { token: d.token, file: d.file, layout: d.layout ?? null });
  if (d.state === 'match') return showMatch();
  imp.mapping = d.mapping ?? null;
  return showPreview(d.preview);
}

function fileLine() {
  const p = el('div', 'file-picked'), g = el('span', 'grow');
  p.innerHTML = '<i class="i i-doc"></i>';
  const f = imp.file, L = imp.layout;
  g.append(el('b', null, f.name), el('br'), el('span', 'num', [f.format.toUpperCase(), L ? plural(L.rows, 'row') : null, L?.date_format === 'dmy' ? 'dates read as day/month/year' : null].filter(Boolean).join(' · ')));
  p.append(g, btn('Another file', 'back', () => openImport(imp.bank, imp.account)));
  return p;
}

// Step 2, CSV only: which column is which. Vega's guess (Finnamon's) is set; a remembered layout skips this step.
function showMatch(from = null) {
  const L = imp.layout;
  const roles = L.columns.map(() => '');
  const start = from ?? { columns: L.guess, date_format: L.date_format, flip: false };
  for (const [role, i] of Object.entries(start.columns ?? {})) if (i < roles.length) roles[i] = role;
  imp.roles = roles; imp.dateFormat = start.date_format === 'dmy' ? 'dmy' : 'mdy'; imp.flip = !!start.flip; imp.remember = true;
  const err = errLine();
  const cols = el('div', 'cols');
  cols.setAttribute('role', 'list');
  cols.setAttribute('aria-label', 'The file\'s columns and what they mean');
  const mode = () => (imp.roles.includes('debit') || imp.roles.includes('credit') ? 'two' : 'one');
  const seg = el('div', 'seg');
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', 'How the file gives amounts');
  const radios = {};
  for (const [k, l] of [['one', 'One amount column'], ['two', 'Money out and money in, two columns']]) {
    const lab = el('label'), r = Object.assign(el('input'), { type: 'radio', name: 'imp-mode', value: k });
    radios[k] = r;
    r.addEventListener('change', () => {
      if (k === 'one') imp.roles = imp.roles.map(x => (x === 'debit' ? 'amount' : x === 'credit' ? '' : x));
      else imp.roles = imp.roles.map(x => (x === 'amount' ? 'debit' : x));
      drawCols();
    });
    lab.append(r, l);
    seg.append(lab);
  }
  const dateSel = el('select');
  dateSel.id = 'imp-date';
  for (const [k, l] of [['mdy', 'Month first (10/03/2026 is 3 Oct)'], ['dmy', 'Day first (03/10/2026 is 3 Oct)']]) dateSel.append(Object.assign(el('option', null, l), { value: k }));
  dateSel.value = imp.dateFormat;
  dateSel.addEventListener('change', () => { imp.dateFormat = dateSel.value; drawRead(); });
  const read = el('p', 'signq'), readText = el('span', 'grow');
  read.setAttribute('aria-live', 'polite');
  read.append(readText, btn('Flip in and out', 'back', () => { imp.flip = !imp.flip; drawRead(); }));
  function drawCols() {
    cols.replaceChildren();
    L.columns.forEach((c, i) => {
      const card = el('div', `col${imp.roles[i] ? ' used' : ''}`);
      card.setAttribute('role', 'listitem');
      const h = el('p', 'col-h', c.header || `Column ${i + 1}`);
      h.title = c.header || '';
      const sel = el('select');
      sel.setAttribute('aria-label', `${c.header || `Column ${i + 1}`} is`);
      for (const [k, l] of ROLE_CHOICES) sel.append(Object.assign(el('option', null, l), { value: k, selected: imp.roles[i] === k }));
      sel.addEventListener('change', () => {
        const role = sel.value;
        if (role) imp.roles = imp.roles.map(x => (x === role ? '' : x)); // one column per meaning
        if (role === 'amount') imp.roles = imp.roles.map(x => (x === 'debit' || x === 'credit' ? '' : x));
        if (role === 'debit' || role === 'credit') imp.roles = imp.roles.map(x => (x === 'amount' ? '' : x));
        imp.roles[i] = role;
        drawCols();
        cols.querySelectorAll('select')[i]?.focus();
      });
      const ex = el('ol', 'col-ex');
      for (const x of c.examples) { const li = el('li'); if (x) li.textContent = x; else li.append(el('span', 'nil', 'empty')); ex.append(li); }
      card.append(h, sel, ex);
      cols.append(card);
    });
    radios[mode()].checked = true;
    drawRead();
  }
  // The first row, read the way it will be: a check that money in and out are the right way round
  const money = s => { const m = /^(\()?(-)?(\d+(?:\.\d+)?|\.\d+)(-)?(\))?(CR|DR)?$/i.exec(String(s || '').replace(/[\s$,]/g, '')); if (!m) return null; const x = Number(m[3]); return m[1] || m[2] || m[4] || (m[6] || '').toUpperCase() === 'DR' ? -x : x; };
  function drawRead() {
    const at = role => imp.roles.indexOf(role), ex = i => (i >= 0 ? L.columns[i].examples[0] ?? '' : '');
    let amt = null;
    if (at('amount') >= 0) amt = money(ex(at('amount')));
    else if (at('debit') >= 0 || at('credit') >= 0) { const d = money(ex(at('debit'))), c = money(ex(at('credit'))); amt = d === null && c === null ? null : (c || 0) - Math.abs(d || 0); }
    if (amt !== null && imp.flip) amt = -amt;
    readText.replaceChildren(el('b', null, 'Read as: '));
    if (at('date') < 0 || amt === null) { readText.append('pick the date and the amount (or money out and money in).'); return; }
    const bal = money(ex(at('balance')));
    readText.append(`${ex(at('date'))}, ${ex(at('name')) || '(no description)'}, `, el('span', 'num', `${amt < 0 ? '−' : '+'}${cents(amt)}`), amt < 0 ? ' out' : ' in',
      ...(bal !== null ? [', balance ', el('span', 'num', `${bal < 0 ? '−' : ''}${cents(bal)}`)] : []), '. Right way round?');
  }
  const rem = el('label', 'remember'), box = Object.assign(el('input'), { type: 'checkbox', checked: true });
  box.addEventListener('change', () => { imp.remember = box.checked; });
  rem.append(box);
  const remT = el('span');
  remT.append(el('b', null, `Remember these columns for ${imp.bank.name}`), el('br'), el('span', 'dim', 'Next time a CSV with these headers goes straight to the preview. A file with different headers asks again.'));
  rem.append(remT);
  const go = btn('Preview the rows', 'send', async () => {
    showErr(err, '');
    const m = mappingNow();
    if (!('date' in m.columns) || !('amount' in m.columns || 'debit' in m.columns || 'credit' in m.columns)) { showErr(err, 'Pick the date column, and the amount (or money out and money in).'); return; }
    go.disabled = true;
    try {
      const r = await api(`/api/money/banks/${encodeURIComponent(imp.bank.file.item_id)}/import/preview`, { token: imp.token, mapping: m, remember: imp.remember });
      imp.mapping = m;
      showPreview(r.preview);
    } catch (e) { showErr(err, e.message); go.disabled = false; }
  });
  const datesNumeric = L.columns.some(c => c.examples.some(x => /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(x)));
  drawCols();
  show('imp-match', `Import ${imp.bank.name}`, stepsBar(2, false, IMP_STEPS),
    vega(`The first CSV like this from ${imp.bank.name}: I've guessed which column is which from the headers. Check my guesses.`),
    fileLine(), cols, field('Money in and out', seg), ...(datesNumeric ? [field('Dates', dateSel, L.date_format === 'dmy' ? 'these look day first' : null)] : []), read, rem, err,
    foot(btn('Back', 'back', () => openImport(imp.bank, imp.account)), go));
}
function mappingNow() {
  const columns = {};
  imp.roles.forEach((r, i) => { if (r) columns[r] = i; });
  return { columns, date_format: imp.dateFormat === 'dmy' ? 'dmy' : null, flip: !!imp.flip };
}

// Step 3: the counts, the rows newest first with the ones already in struck through, then Import
function showPreview(p) {
  const err = errLine();
  const counts = el('div', 'imp-count');
  const n = (num, text, dim, small) => { const x = el('p', dim ? 'dim' : null); x.append(el('b', 'num', String(num)), text); if (small) x.append(' ', el('span', null, small)); return x; };
  counts.append(n(p.added, 'new'), n(p.already, 'already imported', true, '(skipped)'), n(p.skipped, 'unreadable', true));
  const ol = el('ol', 'sample prev');
  ol.setAttribute('aria-label', 'Rows from the file, newest first');
  const head = el('li');
  head.append(el('span', null, 'Date'), el('span', null, 'Description'), el('span', null, 'Amount'), el('span', null, 'Balance'));
  ol.append(head);
  const amtText = a => `${a < 0 ? '+' : a > 0 ? '−' : ''}${cents(a)}`; // Plaid's sign: positive is money out
  const li = r => {
    const x = el('li', r.already ? 'skip' : null), t = el('time', null, shortDay(parse(r.date)));
    t.dateTime = r.date;
    const nm = el('span'), inner = el('span', null, r.name);
    nm.append(inner);
    if (r.already) nm.append(el('mark', null, 'already in'));
    x.append(t, nm, el('span', 'amt', v(amtText(r.amount))), el('span', 'amt', r.balance == null ? '' : v(`${r.balance < 0 ? '−' : ''}${cents(r.balance)}`)));
    return x;
  };
  const gap = text => { const g = el('li', 'gap'); g.append(el('span', null, text)); return g; };
  const fresh = p.rows.filter(r => !r.already), old = p.rows.filter(r => r.already);
  const SHOW_NEW = 8, SHOW_OLD = 3;
  for (const r of fresh.slice(0, SHOW_NEW)) ol.append(li(r));
  if (p.added > SHOW_NEW) ol.append(gap(`… ${plural(p.added - SHOW_NEW, 'more new row')} …`));
  for (const r of old.slice(0, SHOW_OLD)) ol.append(li(r));
  if (p.already > SHOW_OLD) {
    const rest = old.slice(SHOW_OLD), range = rest.length ? `, ${dayOnly(rest.at(-1).date)} to ${dayOnly(rest[0].date)}` : '';
    ol.append(gap(`… ${p.already - SHOW_OLD} more already imported${range} …`));
  }
  if (!p.rows.length) ol.append(gap('No readable rows in this file.'));
  const acct = imp.bank.accounts.find(a => a.id === imp.account);
  const dl = el('dl', 'dl-note');
  const row = (t, ...d) => { const dd = el('dd'); dd.append(...d); dl.append(el('dt', null, t), dd); };
  if (p.from) row('Dates', `${dayOnly(p.from)} to ${dayOnly(p.to)}`);
  if (p.balance_from_file) row('Balance', 'The file ends at ', el('span', 'num', v(`${p.balance < 0 ? '−' : ''}${cents(p.balance)}`)), `${acct?.owed ? ' owed' : ''}${p.to ? ` on ${dayOnly(p.to)}` : ''}: that becomes ${acct ? acctName(acct) : 'the account'}'s balance`);
  let balIn = null;
  if (!p.balance_from_file) { // a card's export often has no balance: what it stands at today, if the person knows (Finnamon's --balance)
    balIn = Object.assign(el('input'), { id: 'imp-bal', inputMode: 'decimal', autocomplete: 'off', placeholder: p.current_balance == null ? 'e.g. 1,234.56' : cents(p.current_balance) });
    balIn.setAttribute('aria-label', `What ${acct ? acctName(acct) : 'the account'} stands at today`);
    const wrap = el('span', 'bal-in');
    wrap.append(balIn);
    row('Balance', `This file has no balance column. What does ${acct ? acctName(acct) : 'the account'} stand at today${acct?.owed ? ' (what is owed)' : ''}? `, wrap,
      el('span', 'dim', p.current_balance == null ? ' Leave it blank to set it later.' : ' Leave it blank to keep the one it has.'));
  }
  if (p.added) row('Categories', p.categorized ? `${p.categorized} of the ${p.added} get one from merchants you've already sorted; ${p.added - p.categorized} come in Uncategorized` : `The ${plural(p.added, 'new row')} come in Uncategorized: a bank's file carries none`);
  if (imp.mapping?.columns && imp.layout) {
    const names = Object.entries(imp.mapping.columns).sort((a, b) => a[1] - b[1]).map(([, i]) => imp.layout.columns[i]?.header || `column ${i + 1}`);
    const ch = el('button', 'lnk-q', 'Change them');
    ch.type = 'button';
    ch.addEventListener('click', () => showMatch(imp.mapping));
    row('Columns', `${names.join(', ')}${imp.mapping.flip ? ', in and out flipped' : ''} · `, ch);
  }
  const note = el('p', 'ab-note');
  note.hidden = true;
  if (p.ofx?.account_last4 && acct?.mask && acct.mask !== p.ofx.account_last4) { note.hidden = false; note.textContent = `This file is for an account ending ${p.ofx.account_last4}, and ${acctName(acct)} ends ${acct.mask}. Check it's the right file before you import.`; }
  const label = p.added ? `Import ${plural(p.added, 'row')}` : 'Nothing new: mark it imported';
  const go = btn(label, 'send', async () => {
    showErr(err, '');
    go.disabled = true;
    try {
      const bal = balIn?.value.trim();
      const r = await api(`/api/money/banks/${encodeURIComponent(imp.bank.file.item_id)}/import/commit`, { token: imp.token, ...(imp.mapping ? { mapping: imp.mapping } : {}), ...(bal ? { balance: bal } : {}) });
      imp.token = null;
      accts = r.accounts; data = r.purse; drawPurse(); drawKey(); if (acctsDlg.open) drawAccounts();
      showImported(r);
    } catch (e) { showErr(err, e.message); go.disabled = false; }
  });
  go.autofocus = true;
  // the counts above say how many: the line says only how they were decided
  const line = p.added
    ? `Check the rows, then import.${p.already ? ' A row already in has the same date, amount and description as one I have, so I skip it.' : ''}`
    : p.already ? `Every row I could read is already in. Importing it marks ${imp.bank.name} as up to date.`
      : 'I couldn\'t read any rows in this file. Check it\'s the right one.';
  show('imp-preview', `Import ${imp.bank.name}`, stepsBar(3, false, IMP_STEPS), vega(line), counts, ol, dl, note, err,
    foot(btn('Back', 'back', () => (imp.layout ? showMatch(imp.mapping) : openImport(imp.bank, imp.account))), go));
}

// Step 4
function showImported(r) {
  const d = r.done, bank = accts.banks.find(b => b.file?.item_id === imp.bank.file.item_id) ?? imp.bank;
  const acct = bank.accounts.find(a => a.id === r.account_id);
  const won = el('div', 'won');
  won.innerHTML = '<span class="coin" aria-hidden="true"></span><div><h3></h3><p></p></div>';
  won.querySelector('h3').textContent = `${bank.name} is up to date`;
  const p = won.querySelector('p');
  p.append(`${plural(d.added, 'row')} in, ${d.already} skipped.`);
  if (acct && acct.balance != null) p.append(` ${acctName(acct)} now reads `, el('b', 'num', v(cents(acct.balance))), `${acct.owed ? ' owed' : ''}.`);
  const nm = acct ? acctName(acct) : 'The account';
  const say = [d.balance != null ? 'Net worth counts the new balance now.'
    : acct?.balance != null ? `This file carries no balance, so ${nm} keeps the one it had.`
      : `This file carries no balance, so ${nm} has none yet and counts nothing in net worth. Type it on the preview next time you import.`];
  if (d.uncategorized) say.push(`${plural(d.uncategorized, 'row')} ${d.uncategorized === 1 ? 'has' : 'have'} no category yet: tell me on Home what those merchants are and I'll sort them.`);
  const again = imp.bank;
  show('imp-done', `Import ${bank.name}`, stepsBar(4, false, IMP_STEPS), won, vega(say.join(' ')),
    foot(btn('Import another file', 'back', () => openImport(accts.banks.find(b => b.key === again.key) ?? again, r.account_id)), btn('Back to accounts', 'send', () => { addDlg.close(); openAccounts(); })));
}

// Remove a bank, any kind, or a thing by hand (?remove=1): what goes, then keep or delete its history. One plate and
// one set of words for every kind: only the line about what happens outside Star Quest, where kept history stays, and
// the last words of the note differ.
const rmHistory = (where, name) => `Its history: keep it (${where}) or delete it with ${name}.`;
const KEPT_WHERE = { file: 'under By file', kept: name => `under Kept history at ${name}` };
const keptBank = where => `its accounts stay, hidden, ${where}, out of net worth`;
const RM_SAYS = {
  plaid: {
    lose: () => [el('li', null, 'Plaid forgets the login and stops billing for it; its access token is deleted here. Your Plaid developer keys stay.'),
      el('li', null, 'If Finnamon on another computer uses the same login, removing it here removes it there too.')],
    done: 'Plaid no longer bills for it.',
  },
  simplefin: {
    lose: b => {
      const cut = el('li', null, 'Its SimpleFIN access link is deleted here; other banks on that SimpleFIN account keep theirs. To cut it off at the source, disconnect Star Quest on ');
      cut.append(outLink('SimpleFIN Bridge\'s own page', b.simplefin?.bridge_url || SF_BRIDGE), '.');
      return [cut];
    },
    done: 'Disconnect it on SimpleFIN Bridge\'s page too.',
  },
  file: {
    lose: () => [el('li', null, 'Nothing to disconnect: it isn\'t linked. Files in your Items are untouched.')],
    done: '',
  },
};
const rmDlg = $('#rm-bank');
const RM_DELETE = rmDlg.querySelector('button[value=delete]').textContent;
let removing = null;
// what: { name, lead, lose: [li], alt (the Hide line), only ('delete': no keep, the delete button named onlyLabel), go(how) → the response, done(r, how) }
function openRemove(what) {
  removing = what;
  removedIds.clear();
  $('#rm-h').textContent = what.title ?? `Remove ${what.name}?`;
  $('#rm-p').textContent = what.lead;
  rmDlg.querySelector('.lose').replaceChildren(...what.lose);
  rmDlg.querySelector('.lose').hidden = !what.lose.length;
  rmDlg.querySelector('.alt-hide').hidden = !what.alt;
  rmDlg.querySelector('button[value=keep]').hidden = what.only === 'delete';
  rmDlg.querySelector('button[value=delete]').textContent = what.only === 'delete' ? what.onlyLabel : RM_DELETE;
  showErr(rmDlg.querySelector('.ab-err'), '');
  for (const x of rmDlg.querySelectorAll('button')) x.disabled = false;
  rmDlg.showModal();
}
// Remove one or more logins of a bank: a linked login (who names it when the bank has others: "Sam's login"), or a bank
// by file's logins together. Where kept history goes: Kept history at this bank while another live login stays there,
// else By file.
const removedIds = new Set(); // logins this plate already removed: a retry after a failure sends only the rest
async function removeAll(ls, how) {
  let r = null;
  try {
    for (const l of ls.filter(x => !removedIds.has(x.id))) {
      r = await api(`/api/money/banks/${encodeURIComponent(l.id)}/remove`, { history: how });
      removedIds.add(l.id);
    }
  } catch (e) {
    if (r) { accts = r.accounts; data = r.purse; drawPurse(); drawKey(); drawAccounts(); } // what did go shows at once
    throw e;
  }
  return r ?? { accounts: accts, purse: data, removed: { history: how === 'keep' ? 'kept' : 'deleted', kind: ls[0]?.provider } };
}
function askRemove(b, ls, who = null, keptToo = []) {
  const says = RM_SAYS[ls[0].provider] ?? RM_SAYS.file, n = ls.reduce((t, l) => t + l.accounts, 0);
  const otherLive = (b.logins || []).some(l => l.provider !== 'file' && !ls.includes(l));
  const where = otherLive ? KEPT_WHERE.kept(b.name) : KEPT_WHERE.file;
  const title = who ? `${who} at ${b.name}` : b.name;
  openRemove({
    name: title, alt: true,
    lead: `Its ${plural(n, 'account')} ${n === 1 ? 'leaves' : 'leave'} the purse and your net worth.`,
    lose: [...says.lose(b), el('li', null, rmHistory(keptBank(where), b.name))],
    go: how => removeAll(how === 'delete' ? [...ls, ...keptToo] : ls, how),
    done: r => {
      accts = r.accounts; data = r.purse;
      const tail = says.done; // what the user removed: the last request may be its kept history's
      noteText = `Removed ${title}. ${r.removed.history === 'kept' ? `Its ${plural(n, 'account')} and their history stay, hidden, ${where}.` : 'Its accounts and history are deleted.'}${tail ? ` ${tail}` : ''}`;
      lastHid = null;
      drawPurse(); drawKey(); drawAccounts();
      acq.focus();
    },
  });
}
// Delete a bank's kept history (the remainder of a login removed with keep history), leaving its live login: nothing to
// keep (it is history already) and nothing to disconnect, so the plate offers only Delete
function askDeleteKept(b) {
  const ls = b.logins.filter(l => l.kept), n = ls.reduce((t, l) => t + l.accounts, 0), hid = ls.reduce((t, l) => t + l.hidden, 0);
  const live = b.logins.filter(l => l.provider !== 'file').length;
  openRemove({
    name: b.name, title: `Delete ${b.name}'s kept history?`, alt: false, only: 'delete', onlyLabel: 'Delete history',
    lead: `Its ${plural(n, `${hid === n ? 'hidden ' : ''}account`)} and their history are deleted. ${live > 1 ? `The ${live} ${b.via} logins stay.` : `The ${b.via} login stays.`}`,
    lose: [],
    go: how => removeAll(ls, how),
    done: r => {
      accts = r.accounts; data = r.purse;
      noteText = `Deleted ${b.name}'s kept history.`;
      lastHid = null;
      drawPurse(); drawKey(); drawAccounts();
      acq.focus();
    },
  });
}
// Remove repeats…: the same transaction imported more than once from overlapping files. One of each stays.
function askRepeats(b) {
  const n = b.file.repeats.rows;
  openRemove({
    name: b.name, title: `Remove ${plural(n, 'repeat')} at ${b.name}?`, alt: false, only: 'delete', onlyLabel: 'Remove repeats',
    lead: 'Rows imported more than once from overlapping files. One of each stays.',
    lose: [el('li', null, 'A repeat\'s category moves to the row kept.'), el('li', null, 'A backup is taken first.')],
    go: () => api(`/api/money/banks/${encodeURIComponent(b.file.item_id)}/repeats/remove`, {}),
    done: r => {
      accts = r.accounts; data = r.purse;
      noteText = `Removed ${plural(r.removed.rows, 'repeat')} at ${b.name}.`;
      lastHid = null;
      drawPurse(); drawKey(); drawAccounts();
      acq.focus();
    },
  });
}
// A thing you own or owe by hand (M9), from its pencil: the same plate and choice
function askRemoveThing(t, noteEl) {
  const row = t.owed ? 'Liabilities' : t.kind === 'cash' ? 'Cash' : 'Property';
  openRemove({
    name: t.name,
    lead: `It leaves By hand, and ${row} no longer counts it in your net worth.`,
    lose: [el('li', null, 'Nothing to disconnect: you set its value yourself.'), el('li', null, rmHistory('its values stay in the money store, out of the list and net worth', t.name))],
    go: how => send('DELETE', `/api/money/assets/${enc(t.id)}?history=${how}`),
    done: (r, how) => {
      editing = null;
      noteEl(`Removed ${t.name}. ${row} no longer counts it. ${how === 'keep' ? 'Its past values stay in the money store.' : 'Its past values are deleted.'}`);
      afterByHand(r);
    },
  });
}
rmDlg.querySelector('form').addEventListener('submit', async e => {
  const how = e.submitter?.value;
  if (how !== 'keep' && how !== 'delete') return; // Cancel closes it
  e.preventDefault();
  for (const x of rmDlg.querySelectorAll('button')) x.disabled = true;
  try {
    const r = await removing.go(how);
    rmDlg.close();
    removing.done(r, how);
  } catch (err) {
    showErr(rmDlg.querySelector('.ab-err'), `Couldn't ${removing.only === 'delete' ? 'delete' : 'remove'} it: ${err.message}`);
    for (const x of rmDlg.querySelectorAll('button')) x.disabled = false;
  }
});

// The Plaid developer keys on the ring: a different secret from the banks' (it lets Star Quest link banks at all)
let plaidLi = null;
function drawPlaidKey() {
  const ring = $('.ring .keys');
  if (!ring || !data) return;
  if (!keys?.client_id_last4) { plaidLi?.remove(); return; }
  if (!plaidLi) {
    plaidLi = el('li', 'bankkey plaidkey');
    plaidLi.innerHTML = '<span class="kk"><i class="i i-key"></i></span><div><b>Plaid developer keys</b><p></p><span class="via"></span></div><span class="state"></span><span class="pair"><button class="btn" type="button">Change keys</button></span>';
    plaidLi.querySelector('.pair button').addEventListener('click', () => openAdd('keys'));
  }
  if (!ring.contains(plaidLi)) (keyLi?.isConnected ? keyLi.after(plaidLi) : ring.prepend(plaidLi));
  plaidLi.querySelector('p').textContent = `client_id ···${keys.client_id_last4} · ${keys.secret_set ? 'secret set' : 'no secret yet'}`;
  plaidLi.querySelector('.via').textContent = `${ENV_NAME[keys.environment] ?? keys.environment} · links banks through Plaid`;
  const st = plaidLi.querySelector('.state');
  st.className = `state${keys.ready ? '' : ' need'}`;
  st.innerHTML = keys.ready ? '<i class="i i-tick"></i>Works' : '<span class="stale-dia" aria-hidden="true"></span>Needs its secret';
}
new MutationObserver(() => { if (data && plaidLi && !plaidLi.isConnected) drawPlaidKey(); }).observe($('.ring .keys'), { childList: true });

// ---------- start ----------
async function load() {
  try { data = await api('/api/money/purse'); } catch {
    data = null; // Finance not installed, or the store can't be read: no purse, no key
    purseEl.hidden = true;
    keyLi?.remove();
    document.dispatchEvent(new CustomEvent('sq-money', { detail: null }));
    return;
  }
  veil(veiled);
  drawPurse();
  if (!data.empty) setOpen(store.get('sq-purse') === 'open', false);
  drawKey();
  loadKeys().then(drawPlaidKey);
  document.dispatchEvent(new CustomEvent('sq-money', { detail: { need: data.key.need, needNames: data.banks_needing_login.map(b => b.name), empty: !!data.empty } }));
}
load();
