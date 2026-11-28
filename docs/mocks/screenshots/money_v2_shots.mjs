// Captures the Money v2 (v2.1 and v2.2) mocks (docs/designs/money-v2.md) in headless Chrome, at desktop width and at 390px.
// Run from anywhere: node docs/mocks/screenshots/money_v2_shots.mjs [name ...]   (Node 22+ and Google Chrome; no npm packages)
// Writes money-v2-*.png here. Pass names (e.g. purse add-pick) to capture only those.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const at = (file, q = '') => pathToFileURL(join(HERE, '..', file)).href + q;
const SHOTS = [
  // name, page, width, height, full page?, scroll to (a selector)
  ['skills', at('money-v2-skills.html', '?pkg=finance'), 1440, 900],
  ['skills-installed', at('money-v2-skills.html', '?installed=finance&pkg=finance&open=finance'), 1440, 900],
  ['purse', at('money-v2-backpack.html', '?purse=closed'), 1440, 900],
  ['purse-open', at('money-v2-backpack.html', '?purse=open'), 1440, 900],
  ['purse-hidden', at('money-v2-backpack.html', '?purse=open&hide=1'), 1440, 900],
  ['keys', at('money-v2-backpack.html', '?purse=closed'), 1440, 900, false, '#keys-ring'],
  ['accounts', at('money-v2-backpack.html', '?accounts=1'), 1440, 1000],
  ['accounts-expanded', at('money-v2-backpack.html', '?accounts=all'), 1440, 1000],
  ['accounts-search', at('money-v2-backpack.html', '?accounts=1&q=visa'), 1440, 1000],
  ['accounts-hidden', at('money-v2-backpack.html', '?accounts=1&hidden=1'), 1440, 1000],
  ['detail', at('money-v2-backpack.html', '?account=harbor-checking'), 1440, 900],
  ['detail-card', at('money-v2-backpack.html', '?account=harbor-visa'), 1440, 900],
  ['add-pick', at('money-v2-backpack.html', '?add=pick'), 1440, 1100],
  ['add-simplefin', at('money-v2-backpack.html', '?add=simplefin'), 1440, 900],
  ['add-plaid', at('money-v2-backpack.html', '?add=plaid'), 1440, 900],
  ['add-file', at('money-v2-backpack.html', '?add=file'), 1440, 900],
  ['add-done', at('money-v2-backpack.html', '?add=done'), 1440, 900],
  ['renew', at('money-v2-backpack.html', '?accounts=1&add=renew'), 1440, 900],
  ['remove', at('money-v2-backpack.html', '?remove=1'), 1440, 900],
  ['bulletin', at('money-v2-bulletin.html'), 1440, 1100, true],
  ['home', at('money-v2-home.html', '#letter'), 1440, 900],
  ['purse-open-phone', at('money-v2-backpack.html', '?purse=open'), 390, 844, false, '#purse'],
  ['accounts-phone', at('money-v2-backpack.html', '?accounts=1'), 390, 844],
  ['add-pick-phone', at('money-v2-backpack.html', '?add=pick'), 390, 844],
  ['detail-phone', at('money-v2-backpack.html', '?account=harbor-checking'), 390, 844],
  ['home-phone', at('money-v2-home.html', '#letter'), 390, 844],
  // v2.2
  ['purse-budgets', at('money-v2-backpack.html', '?purse=open'), 1440, 1200, false, '#purse'],
  ['purse-budgets-phone', at('money-v2-backpack.html', '?purse=open'), 390, 844, false, '#budgets'],
  ['budgets', at('money-v2-backpack.html', '?budgets=1'), 1440, 1000],
  ['budgets-manage', at('money-v2-backpack.html', '?budgets=manage'), 1440, 1000],
  ['budgets-manage-add', at('money-v2-backpack.html', '?budgets=manage&at=end'), 1440, 1000],
  ['budgets-phone', at('money-v2-backpack.html', '?budgets=1'), 390, 844],
  ['ledger-cash', at('money-v2-backpack.html', '?ledger=cash'), 1440, 1000],
  ['ledger-cash-pick', at('money-v2-backpack.html', '?ledger=cash&pick=3'), 1440, 1000],
  ['ledger-property', at('money-v2-backpack.html', '?ledger=prop'), 1440, 1000],
  ['ledger-phone', at('money-v2-backpack.html', '?ledger=cash&at=tx'), 390, 844],
  ['add-byhand', at('money-v2-backpack.html', '?add=byhand'), 1440, 1000],
  ['accounts-byhand-file', at('money-v2-backpack.html', '?accounts=1&open=coral,byhand&edit=car-estimate'), 1440, 1000],
  ['import-file', at('money-v2-backpack.html', '?accounts=1&import=file'), 1440, 1000],
  ['import-match', at('money-v2-backpack.html', '?accounts=1&import=match'), 1440, 1000],
  ['import-preview', at('money-v2-backpack.html', '?accounts=1&import=preview'), 1440, 1000],
  ['import-done', at('money-v2-backpack.html', '?accounts=1&import=done'), 1440, 1000],
];
const only = process.argv.slice(2);
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'money-'))}`, '--hide-scrollbars', '--no-first-run', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws, id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
let url;
for (let i = 0; i < 50 && !url; i++) { try { url = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page')?.webSocketDebuggerUrl; } catch {} if (!url) await sleep(200); }
ws = new WebSocket(url);
await new Promise(r => ws.addEventListener('open', r));
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') problems.push('script error: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split('\n')[0]); const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } });
const problems = [];
await send('Page.enable'); await send('Runtime.enable');
for (const [name, page, w, h, full, scrollTo] of SHOTS) {
  if (only.length && !only.includes(name)) continue;
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 600 ? 3 : 2, mobile: w < 600 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); // the typed line shows whole
  await send('Page.navigate', { url: page });
  await sleep(500);
  await js('document.fonts.ready.then(() => true)');
  await sleep(900);
  if (!(await js('document.documentElement.scrollWidth <= innerWidth'))) problems.push(`${name}: sideways scroll`);
  let clip;
  if (scrollTo) { await js(`document.querySelector('${scrollTo}').scrollIntoView({ block: 'start' }); scrollBy(0, -24); true`); await sleep(300); }
  if (full) { const H = await js('Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)'); await send('Emulation.setDeviceMetricsOverride', { width: w, height: H, deviceScaleFactor: w < 600 ? 3 : 2, mobile: w < 600 }); await sleep(400); }
  const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
  writeFileSync(join(HERE, `money-v2-${name}.png`), Buffer.from(data, 'base64'));
  console.log('saved', `money-v2-${name}.png`);
}
if (problems.length) console.log('PROBLEMS\n' + problems.join('\n'));
chrome.kill();
process.exit(0);
