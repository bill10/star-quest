// Checks skills.html (the star chart) in headless Chrome and captures its screenshots, by clicking and pressing keys like a person.
// Run from anywhere: node docs/mocks/screenshots/stars_shots.mjs   (needs Node 22+ and Google Chrome; no npm packages)
// Overwrites the skills-*.png files here.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const URL_ = pathToFileURL(join(HERE, '..', 'skills.html')).href;
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'stars-'))}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let ws, id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
async function connect() {
  for (let i = 0; i < 50; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const page = list.find(t => t.type === 'page'); if (page) return page.webSocketDebuggerUrl; } catch {}
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}
const js = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`${expr}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`); return r.result.value; };
const errors = [];
async function open(w, h, query = '', reduce = false) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: w < 600 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
  await send('Page.navigate', { url: URL_ + query });
  await sleep(400);
  await js('document.fonts.ready.then(() => true)');
  await sleep(500);
}
async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(HERE, `${name}.png`), Buffer.from(data, 'base64'));
  console.log('saved', name);
}
async function click(sel) {
  const box = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({block: 'nearest'}); const r = (e.querySelector('.glyph') ?? e).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 });
}
async function key(k) {
  const code = { Enter: 13, Escape: 27, Tab: 9, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38 }[k];
  const extra = k === 'Enter' ? { text: '\r' } : {};
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code, ...extra });
  if (extra.text) await send('Input.dispatchKeyEvent', { type: 'char', key: k, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code });
}
const check = (ok, what) => { if (!ok) { errors.push(what); console.log('FAIL', what); } else console.log('ok  ', what); };
const focused = () => js(`document.activeElement?.dataset.pkg ?? document.activeElement?.dataset.skill ?? document.activeElement?.textContent.trim()`);
const noSideScroll = async n => check(await js('document.documentElement.scrollWidth <= innerWidth'), `${n}: no sideways scroll`);
const overlaps = () => js(`(() => { // labels of visible stars that collide
  const r = [...document.querySelectorAll('.star:not([hidden]) .lbl, .bname:not([hidden])')].filter(e => +getComputedStyle(e.closest('.star') ?? e).opacity > .5).map(e => [e.textContent, e.getBoundingClientRect()]);
  const out = [];
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const [a, A] = r[i], [b, B] = r[j]; if (A.left < B.right - 2 && B.left < A.right - 2 && A.top < B.bottom - 2 && B.top < A.bottom - 2) out.push(a + ' / ' + b); }
  return out; })()`);

ws = new WebSocket(await connect());
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } if (d.method === 'Runtime.exceptionThrown') errors.push('page error: ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text) + ' line ' + d.params.exceptionDetails.lineNumber + ' ' + d.params.exceptionDetails.url); };
await new Promise(r => ws.onopen = r);
await send('Runtime.enable'); await send('Page.enable');

try {
  // ---------- desktop ----------
  await open(1440, 900);
  await noSideScroll('desktop overview');
  check((await overlaps()).length === 0, `desktop overview: no labels collide ${JSON.stringify(await overlaps())}`);
  await shot('skills-desktop');

  await click('.star[data-pkg="gstack"]');
  await sleep(500);
  check(await js(`document.getElementById('plate').matches(':popover-open') && document.querySelector('[data-act]').textContent`) === 'Install 31 skills', 'gstack plate offers Install 31 skills');
  check(await focused() === 'Install 31 skills', 'focus goes to Install');
  await shot('skills-install-desktop');

  await key('Enter');
  await sleep(500);
  check(await js(`document.querySelector('.skill-then').textContent.startsWith('Installing gstack')`), 'installing status shows');
  await shot('skills-installing-desktop');
  await sleep(2000);
  check(await js(`document.querySelectorAll('.system[data-pkg="gstack"] .constellation .star:not([hidden])').length`) === 31, 'gstack opens into 31 skill stars');
  check((await overlaps()).length === 0, `gstack constellation: no labels collide ${JSON.stringify(await overlaps())}`);
  await noSideScroll('desktop constellation');
  await shot('skills-expanded-desktop');

  await click('[data-skill="ship"]');
  await sleep(900);
  check(await js(`document.querySelector('[data-act]').textContent`) === 'Turn off', 'ship plate offers Turn off');
  check((await overlaps()).length === 0, `with the skill plate: no labels collide ${JSON.stringify(await overlaps())}`);
  await shot('skills-skill-desktop');
  await key('Enter');
  await sleep(300);
  check(await js(`document.querySelector('[data-skill="ship"]').dataset.state`) === 'off', 'Turn off turns ship off');
  await shot('skills-turned-off-desktop');
  await key('Escape');
  await sleep(300);
  check(await focused() === 'ship', 'Esc closes the plate, focus back on ship');
  await key('ArrowDown');
  check(await focused() !== 'ship', `arrow key moves to another star (${await focused()})`);
  await key('Escape');
  await sleep(900);
  check(await js(`!document.getElementById('sky').classList.contains('focused')`), 'Esc again closes the constellation');
  check(await focused() === 'gstack', 'focus back on the gstack star');

  // uninstall: list then confirm
  await key('Enter');
  await sleep(900);
  check(await focused() === 'Uninstall…', 'installed package plate: focus on Uninstall…');
  await key('Enter');
  await sleep(1000);
  check(await js(`document.querySelectorAll('.removes li').length`) === 31, 'Uninstall lists all 31 skills first');
  check(await focused() === 'Keep it', 'focus on Keep it');
  await shot('skills-uninstall-desktop');
  await click('[data-yes]');
  await sleep(1200);
  check(await js(`document.querySelector('.star[data-pkg="gstack"]').dataset.state`) === 'not', 'Uninstall leaves gstack not installed');

  // Tab order: first stop in the chart is a star
  await open(1440, 900, '?open=imp');
  await noSideScroll('impeccable open');
  check((await overlaps()).length === 0, `impeccable constellation: no labels collide ${JSON.stringify(await overlaps())}`);
  await open(1440, 900, '?open=mkt');
  check((await overlaps()).length === 0, `marketingskills constellation: no labels collide ${JSON.stringify(await overlaps())}`);
  await open(1440, 900, '?open=anth');
  check((await overlaps()).length === 0, `Anthropic constellation: no labels collide ${JSON.stringify(await overlaps())}`);

  // reduced motion: install lands in its final state without gliding
  await open(1440, 900, '?pkg=hf', true);
  await click('[data-act]');
  await sleep(1300);
  check(await js(`getComputedStyle(document.querySelector('[data-skill="gsap"]')).opacity`) === '1', 'reduced motion: the constellation is simply there');

  // ---------- phone ----------
  await open(390, 844);
  await noSideScroll('phone overview');
  check((await overlaps()).length === 0, `phone overview: no labels collide ${JSON.stringify(await overlaps())}`);
  await shot('skills-mobile');
  await click('.star[data-pkg="gstack"]');
  await sleep(500);
  await shot('skills-install-mobile');
  await click('[data-act]');
  await sleep(2600);
  await click('.skill-close');
  await sleep(400);
  await js(`document.querySelector('.star[data-pkg="gstack"]').scrollIntoView({block: 'start'}); scrollBy(0, -60)`);
  await sleep(300);
  await noSideScroll('phone constellation');
  check((await overlaps()).length === 0, `phone constellation: no labels collide ${JSON.stringify(await overlaps())}`);
  await shot('skills-expanded-mobile');
  await click('[data-skill="review"]');
  await sleep(900);
  await shot('skills-skill-mobile');
} finally {
  console.log(errors.length ? `\n${errors.length} problem(s):\n- ${errors.join('\n- ')}` : '\nall checks passed');
  ws.close(); chrome.kill();
  process.exitCode = errors.length ? 1 : 0;
}
