// Settings → Money: bring a finnamon.db and secrets.toml from another computer (server/money/import.js,
// docs/designs/money-v2.md "Moving from Finnamon on another computer"). Two ways in, one flow: the files are copied into
// the drop folder by hand, or picked here (uploaded one by one to POST /api/money/import/finnamon). Then the dry run
// (POST …/check: a report, nothing changed) and, after a confirm, Bring it over (POST …/run). Every name and number from
// the server goes in as text, never as markup. No response ever carries a secret, and this page never shows one.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = n => Number(n ?? 0).toLocaleString('en-US');
const plural = (k, one, many = `${one}s`) => `${num(k)} ${k === 1 ? one : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Finnamon's local 'YYYY-MM-DD[ HH:MM:SS]' as "1 Nov 2026" (with ", 08:00" when it has a time)
function day(s, withTime = false) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(String(s ?? ''));
  if (!m) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}${withTime && m[4] ? `, ${m[4]}:${m[5]}` : ''}`;
}
function size(b) {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} bytes`;
}
// The server's words, with `name` drawn as code (the newer-database refusal names the migration that way)
const ticks = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const list = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const migNo = n => String(n).slice(0, 3);

const box = $('.money');
const ui = { st: null, step: null, error: null, report: null, result: null };

async function api(path, { body, json, raw, name } = {}) {
  const post = body !== undefined || json !== undefined || raw !== undefined;
  const headers = post ? { 'X-Star-Quest': '1', ...(json !== undefined ? { 'Content-Type': 'application/json' } : raw !== undefined ? { 'Content-Type': 'application/octet-stream' } : {}) } : {};
  const r = await fetch(`/api/money/import${path}${name ? `?name=${encodeURIComponent(name)}` : ''}`, { method: post ? 'POST' : 'GET', headers, body: json !== undefined ? JSON.stringify(json) : raw ?? body });
  const out = await r.json().catch(() => ({ error: 'Star Quest didn\'t answer as expected. Try again in a moment.' }));
  if (out.state) ui.st = out.state;
  if (!r.ok) { const e = new Error(out.error || 'Something went wrong.'); e.code = out.code; e.report = out.report; throw e; }
  return out;
}

// The dry run's report, in the Add an account plate's style (the mock's Bring over step): a list of terms and what each holds
function reportHtml(r) {
  const rows = [];
  const dt = (t, d) => rows.push(`<dt>${esc(t)}</dt><dd>${d}</dd>`);
  const src = r.source ?? {};
  const files = [`<code>${esc(src.db)}</code> (${esc(size(src.size ?? 0))}${src.wal ? `, with its <code>-wal</code>` : ''})`, ...(src.secrets ? ['<code>secrets.toml</code>'] : [])];
  dt('From', `${list(files)} in the drop folder${r.migrations?.last ? `, a Finnamon at migration ${esc(migNo(r.migrations.last))}` : ''}`);
  if (r.migrations && !r.migrations.unknown?.length) {
    const fin = r.migrations.pending.filter(n => n < '1').map(migNo), ours = r.migrations.pending.filter(n => n >= '1').map(migNo);
    const parts = [...(fin.length ? [`Finnamon's ${esc(list(fin))}`] : []), ...(ours.length ? [`Star Quest's ${esc(ours.length > 2 ? `${ours[0]}–${ours[ours.length - 1]}` : list(ours))}`] : [])];
    dt('Will run', parts.length ? `${parts.join(', then ')} (they add tables and columns; your rows stay as they are)` : 'nothing: it is already up to date');
  }
  if (r.counts) {
    const c = r.counts, banks = r.banks ?? [], hh = r.household ?? { banks: c.items, accounts: c.accounts }; // banks as the Backpack and "Brought over" count them
    const plaid = banks.filter(b => b.source === 'plaid').length, manual = banks.filter(b => b.source !== 'plaid');
    const split = plaid && manual.length && plaid + manual.length === hh.banks; // the logins' split, only when it adds up to the banks
    dt('Banks', `${plural(hh.banks, 'bank')}${split ? `: ${num(plaid)} through Plaid, ${num(manual.length)} by file (${esc(manual.map(b => b.name).join(', '))})` : ''} · ${plural(hh.accounts, 'account')}`);
    dt('History', `${plural(c.transactions, 'transaction')}${r.transactions?.first ? `, ${esc(day(r.transactions.first))} to ${esc(day(r.transactions.last))}` : ''} · ${plural(c.balances, 'balance')} · ${plural(c.holdings, 'holding')}`);
    dt('Also', `${plural(c.budgets, 'budget')}, ${plural(c.properties, 'property', 'properties')}, ${plural(c.owners, 'owner')} and ${plural(c.alerts, 'alert')} (${num(c.openAlerts)} open), as they are`);
    dt('As of', r.asOf ? `The other computer's last sync, <b>${esc(day(r.asOf, true))}</b>. Each Plaid bank is counted once right after, with no new login.` : 'No bank has synced in it yet.');
  }
  const s = r.secrets;
  if (s && !s.unreadable) {
    if (s.present) {
      const keys = s.clientId ? `Plaid client_id <code>${esc(s.clientId)}</code>${s.env.length ? ` with its ${esc(list(s.env))} secret` : ', no secret'}` : 'no Plaid keys';
      dt('Logins', `${num(s.tokens)} of ${plural(s.plaidBanks, 'Plaid bank')} ${s.tokens === 1 ? 'has its' : 'have their'} login in <code>secrets.toml</code> (${keys}).${s.missing.length ? ` ${esc(list(s.missing))} ${s.missing.length === 1 ? 'needs' : 'need'} a new login later.` : ''}`);
      const behind = [...(s.telegram ? ['Telegram\'s bot token'] : []), ...(s.extra ? [`logins for ${plural(s.extra, 'bank')} no longer in the database`] : [])];
      dt('Left behind', `${behind.length ? `${esc(list(behind))}. ` : ''}Owners and Telegram history stay in the file, unused.`);
    } else dt('Logins', `No <code>secrets.toml</code>: ${s.plaidBanks ? `${plural(s.plaidBanks, 'Plaid bank')} would need a new login later` : 'no Plaid bank in it needs one'}.`);
  }
  const st = r.store;
  if (st?.hasData) {
    dt('Replaces', st.unreadable ? 'Star Quest\'s current money store (it couldn\'t be read). It is backed up first.'
      : `Star Quest's current money store: ${plural(st.banks, 'bank')}, ${plural(st.accounts, 'account')} and ${plural(st.transactions, 'transaction')}${st.since ? `, set up on ${esc(day(st.since))}` : ''}. It is backed up first.${st.edits ? ` ${plural(st.edits, 'change')} made in Star Quest since (hidden accounts, by-hand values, imports) would be replaced.` : ''}`);
  }
  const head = `<h3 class="mi-h">Dry run <span>· checked ${esc(day(r.checkedAt, true))} · nothing changed</span></h3>`;
  const blockers = (r.blockers ?? []).map(b => `<p class="bad">${ticks(b)}</p>`).join('');
  const warnings = (r.warnings ?? []).map(w => `<p class="mi-warn">${esc(w)}</p>`).join('');
  return `<div class="mi-report">${head}${rows.length ? `<dl class="mi-dl">${rows.join('')}</dl>` : ''}${blockers}${warnings}
    <p class="mi-json"><a href="/api/money/import/report" download="finnamon-dry-run.json">The report as JSON</a> <span class="dim">(no secrets in it)</span></p></div>`;
}

// The proving sync (M4): one count of every Plaid bank right after bringing it over, shown bank by bank
const PROVED = {
  works: ['i-tick', 'works'],
  login: ['i-lock', 'needs a new login'],
  outage: ['i-repeat', 'couldn\'t be reached just now; the next count tries again'],
  error: ['i-alert', 'didn\'t sync'],
};
function provingHtml(p, st) {
  const asOf = st.asOf ? `The figures were as of the other computer's last sync, <b>${esc(day(st.asOf, true))}</b>. ` : '';
  if (!p) return `<p>${asOf}</p>`;
  if (p.skipped === 'NO_CREDENTIALS') return `<p>${asOf}No Plaid keys came over for this Star Quest, so the banks weren't counted. The figures stay as they were until the keys are in.</p>`;
  if (p.error && !p.banks?.length) return `<p>${asOf}</p><p class="mi-warn">${esc(p.error)}</p>`;
  if (!p.banks?.length) return `<p>${asOf}No bank in it syncs through Plaid, so there was nothing to count.</p>`;
  const rows = p.banks.map(b => {
    const [icon, words] = PROVED[b.state] ?? PROVED.error;
    const extra = b.state === 'works' ? ` <span class="dim">· ${esc(plural(b.transactions ?? 0, 'new transaction'))}</span>` : b.state === 'error' && b.code ? ` <span class="dim">(${esc(b.code)})</span>` : '';
    return `<li class="pv-${esc(b.state)}"><i class="i ${icon}"></i><span><b>${esc(b.name)}</b> ${esc(words)}${extra}</span></li>`;
  }).join('');
  const head = p.login ? `${esc(plural(p.works, 'bank'))} synced; ${esc(plural(p.login, 'bank'))} ${p.login === 1 ? 'needs' : 'need'} a new login.` : `${esc(plural(p.works, 'bank'))} of ${esc(num(p.banks.length))} synced${p.works === p.banks.length ? ', with no new login' : ''}.`;
  return `<p>${asOf}Then one count, at ${esc(day(p.at, true).split(', ')[1] ?? '')}: <b>${head}</b></p>
    <ul class="mi-files mi-proving" aria-label="The first count, bank by bank">${rows}</ul>
    ${p.login ? '<p class="dim">A bank that needs a new login shows its last balance until then; the accounts list marks it.</p>' : ''}`;
}

function doneHtml(out) {
  const st = out.store ?? {};
  const ran = (out.applied ?? []).map(migNo);
  return `<div class="mi-done">
    <p class="ok"><i class="i i-tick"></i><b>Brought over: ${esc(plural(st.banks, 'bank'))}, ${esc(plural(st.accounts, 'account'))} and ${esc(plural(st.transactions, 'transaction'))}.</b></p>
    ${provingHtml(out.proving, st)}
    <ul class="mi-facts">
      ${ran.length ? `<li>Migrations run: ${esc(list(ran))}.</li>` : ''}
      <li>${out.tokens ? `${esc(plural(out.tokens, 'bank login'))} and the Plaid keys are in Star Quest's locked secrets file.` : 'No bank logins came over.'} Telegram's token stayed behind.</li>
      ${out.backup ? `<li>The store it replaced is backed up as <code>${esc(out.backup)}</code>.</li>` : ''}
      <li>Old Finnamon alerts stay out of the Bulletin.</li>
      <li>The drop folder is empty: the copied <code>secrets.toml</code> was overwritten, then deleted.</li>
    </ul>
    <p class="mi-warn">Delete the other copies too (the USB stick, AirDrop's Downloads) once you're happy. Keeping Finnamon running on the other computer is fine, but removing a bank there removes it here too: both use the same Plaid login.</p>
  </div>`;
}

function render() {
  const st = ui.st;
  if (!st) { box.innerHTML = '<p class="dim">Reading…</p>'; return; }
  if (!st.installed) {
    box.innerHTML = `<p><b>Bring your Finnamon database</b> over from another computer, with its banks, history and budgets.</p>
      <p>Install <a href="skills.html">Finnamon</a> on the Skills page first; then this is where you bring it over.</p>`;
    return;
  }
  const h = [];
  const busy = !!ui.step || st.running;
  h.push('<p><b>Bring your Finnamon database</b> over from another computer, with its banks, history and budgets. No new logins.</p>');
  if (!ui.result) {
    h.push(`<p>From <code>~/.finnamon/</code>, copy <code>finnamon.db</code> (with its <code>-wal</code>, if any) and <code>secrets.toml</code> into this folder, or pick them:</p>
      <pre class="cmd"><code>${esc(st.dropDir)}</code></pre>`);
    if (st.store?.hasData) h.push(`<p class="dim">It replaces Star Quest's money store (${esc(plural(st.store.banks, 'bank'))}, ${esc(plural(st.store.transactions, 'transaction'))}), after a backup.</p>`);
  }
  const files = st.drop?.files ?? [];
  if (files.length && !ui.result) {
    h.push(`<ul class="mi-files" aria-label="In the drop folder">${files.map(f => `<li><i class="i i-doc"></i><span><b>${esc(f.name)}</b> <span class="num">${esc(size(f.size))}</span></span></li>`).join('')}</ul>`);
  }
  if (st.drop?.problem) h.push(`<p class="bad">${esc(st.drop.problem)}</p>`);
  const report = ui.report ?? st.report;
  if (report && !ui.result) h.push(reportHtml(report));
  if (ui.result) h.push(doneHtml(ui.result));
  if (ui.error) h.push(`<p class="bad">${ticks(ui.error)}</p>`);
  if (busy) {
    const what = ui.step === 'uploading' ? 'Copying the picked files into the drop folder…' : ui.step === 'checking' ? 'Checking a copy of the database, read-only…'
      : ui.step === 'clearing' ? 'Removing the copied files…'
      : 'Bringing it over: a backup, the migrations, then one count of each bank…';
    h.push(`<p class="busy"><i class="nib"></i>${esc(what)}</p>`);
  }
  const acts = [];
  if (!busy) {
    if (ui.result) acts.push('<button class="btn plain" type="button" data-do="again">Done</button>');
    else {
      const canGo = report?.ok && st.drop?.db;
      if (st.drop?.db) acts.push(`<button class="btn ${report ? 'plain' : 'send go'}" type="button" data-do="check">${report ? 'Check again' : 'Dry run'}</button>`);
      if (canGo) acts.push('<button class="btn send go" type="button" data-do="go">Bring it over</button>');
      acts.push('<label class="btn plain mi-pick"><input type="file" multiple accept=".db,.db-wal,.toml,.sqlite,.sqlite3" data-do="pick">Pick the files</label>');
      if (files.length) acts.push('<button class="btn plain" type="button" data-do="clear">Remove the copied files</button>');
    }
  }
  if (acts.length) h.push(`<div class="acts">${acts.join('')}</div>`);
  // Said once there is a database to check, beside its buttons: what the dry run and Bring it over do with it
  if (!ui.result && st.drop?.db) h.push('<p class="lockline"><i class="i i-lock"></i><span>The dry run changes nothing. Bring it over backs up first, locks the bank logins in Star Quest\'s secrets file (never shown here or to Vega) and deletes the copied secrets file. Telegram\'s token stays behind.</span></p>');
  box.innerHTML = h.join('');
}

async function refresh() {
  try { ui.st = await api(''); } catch (e) { ui.error = e.message; }
  render();
}

async function act(step, fn) {
  ui.step = step; ui.error = null;
  render();
  try { await fn(); } catch (e) {
    ui.error = e.message;
    if (e.report) ui.report = e.report;
  }
  ui.step = null;
  render();
}

// Files picked: the database first (a new one drops any old -wal), then its -wal, then secrets.toml
const order = f => (/\.db-wal$/i.test(f.name) ? 1 : /\.toml$/i.test(f.name) ? 2 : 0);
async function pick(input) {
  const files = [...input.files].sort((a, b) => order(a) - order(b));
  if (!files.length) return;
  await act('uploading', async () => {
    ui.report = null;
    for (const f of files) await api('/finnamon', { raw: f, name: f.name });
  });
  if (!ui.error && ui.st?.drop?.db) await act('checking', async () => { ui.report = (await api('/check', { body: '' })).report; }); // straight to the dry run
}

const dlg = $('#money-go');
function confirmGo() {
  const r = ui.report ?? ui.st?.report;
  if (!r) return;
  const replace = !!r.store?.hasData;
  dlg.querySelector('h2').textContent = replace ? 'Replace Star Quest\'s money store?' : 'Bring it over?';
  const c = r.counts ?? {};
  dlg.querySelector('.what').textContent = `${plural(c.items, 'bank')}, ${plural(c.accounts, 'account')} and ${plural(c.transactions, 'transaction')} from Finnamon become Star Quest's money store${r.asOf ? `, as of the other computer's last sync on ${day(r.asOf)}` : ''}.`;
  dlg.querySelector('.replace').textContent = replace
    ? `It replaces the store Star Quest has now (${plural(r.store.banks ?? 0, 'bank')}, ${plural(r.store.transactions ?? 0, 'transaction')}${r.store.edits ? `, ${plural(r.store.edits, 'change')} made here` : ''}), which is backed up first.`
    : 'The copied files are deleted from the drop folder when it\'s done.';
  dlg.querySelector('[value=go]').textContent = replace ? 'Replace it' : 'Bring it over';
  dlg.dataset.replace = replace ? '1' : '';
  dlg.returnValue = '';
  dlg.showModal();
}
dlg.addEventListener('close', () => {
  if (dlg.returnValue !== 'go') return;
  act('running', async () => {
    ui.result = (await api('/run', { json: { replace: dlg.dataset.replace === '1' } })).result;
    ui.report = null;
  });
});

box.addEventListener('click', e => {
  const b = e.target.closest('button[data-do]');
  if (!b) return;
  const what = b.dataset.do;
  if (what === 'check') act('checking', async () => { ui.report = (await api('/check', { body: '' })).report; });
  else if (what === 'go') confirmGo();
  else if (what === 'clear') act('clearing', async () => { ui.report = null; await api('/clear', { body: '' }); });
  else if (what === 'again') { ui.result = null; ui.report = null; refresh(); }
});
box.addEventListener('change', e => { if (e.target.matches('input[data-do=pick]')) pick(e.target); });

// Linked to #money-h: the browser jumps before the sections above have drawn and pushed it down. Hold it in view while
// the page settles, until the user takes over.
if (location.hash === '#money-h') {
  const h = $('#money-h'), ro = new ResizeObserver(() => h.scrollIntoView());
  ro.observe(h.closest('.setting').parentElement);
  const stop = () => ro.disconnect();
  for (const t of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(t, stop, { once: true, passive: true });
  setTimeout(stop, 5000);
}

refresh();
// Files dropped by hand while the page is open: look again when it comes back into view
document.addEventListener('visibilitychange', () => { if (!document.hidden && !ui.step && !ui.result) refresh(); });
