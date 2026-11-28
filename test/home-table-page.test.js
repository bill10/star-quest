// A reply with a table taller than Vega's box, on Home in a real page: headless Chrome (test/chrome.js), the real server and the
// scripted Vega ("table" gets the 11/22 reply: a sentence, a two-column table of nine rows, three bullets and two paragraphs).
// protects: "a table taller than the box is cut off instead of paging" (user 11/22: page 2/5 showed four rows, the fifth cut through,
//   and Enter went on past the other four)
// fails_when: on a desktop a page overflows the box (a row cut through, or rows never shown), a table row is lost or shown twice,
//   a page that continues a table has no header row, the counter's total isn't the pages shown, read aloud says a row twice or not
//   at all, a sentence taller than the box is cut off, or a table wider than the box is cut off at its right
// seam=public/md.js pieces and join (a table's rows and its head), public/home.js pages() (measured against the box)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINE = 'document.querySelector(".line").textContent';
const TYPING = 'document.body.classList.contains("typing")';
const HINT = '(b => b.hidden ? "" : b.querySelector(".pg").textContent)(document.querySelector(".next"))';
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;
const ROWS = ['3/14/2021 Lakeview, 3/16/2021 Pine Ridge', '10/15/2022 Harbor City', '11/27/2022 Pine Ridge, 11/28/2022 Harbor City', '6/12/2023 the airport',
  '11/24/2023 Pine Ridge', '11/28/2024 Pine Ridge', '1/11/2025 Pine Ridge', '12/30/2025 the airport and Northgate', '2/23/2026 the airport'];
// What the box shows now: its words (the screen reader's copy, which has the markup), each table's header and first cells, the
// line's overflow against the box, and how far each table reaches past it on the right
const PAGE = `(() => {
  const line = document.querySelector('.line'), say = document.querySelector('.say'), copy = line.querySelector(':scope > .vh') ?? line;
  const pad = parseFloat(getComputedStyle(say).paddingTop) + parseFloat(getComputedStyle(say).paddingBottom);
  return { hint: ${HINT}, text: copy.textContent, over: line.scrollHeight - line.clientHeight, tall: line.offsetHeight - (say.clientHeight - pad),
    tables: [...copy.querySelectorAll('table')].map(t => ({ head: [...t.querySelectorAll('thead th')].map(th => th.textContent), rows: [...t.querySelectorAll('tbody tr > :first-child')].map(c => c.textContent) })),
    clipped: [...line.querySelectorAll(':scope > :not(.vh) table')].some(t => t.scrollWidth > t.clientWidth + 1 && getComputedStyle(t).overflowX === 'visible') };
})()`;
const STUB = `(() => {
  localStorage.setItem('sq.read', '1');
  window.__said = [];
  let q = [], timer = null;
  const run = () => { if (timer || !q.length) return; q[0].onstart?.({}); timer = setTimeout(() => { timer = null; q.shift()?.onend?.({}); run(); }, 5); };
  const synth = {
    speak(u) { window.__said.push(u.text); q.push(u); run(); },
    cancel() { clearTimeout(timer); timer = null; const was = q; q = []; was.forEach(u => u.onerror?.({ error: 'interrupted' })); },
    resume() {}, pause() {},
    getVoices: () => [{ name: 'Test Voice', lang: 'en-US', voiceURI: 'test', default: true }],
    get speaking() { return q.length > 0; },
    get pending() { return q.length > 1; },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
})();`;

async function home(fn, { width = 1280, height = 800, read = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-table-page-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    if (read) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width, height });
    await page.until(`${LINE}.length > 0 && !${TYPING}`, 20000);
    if (read) await page.evaluate('window.dispatchEvent(new Event("pointerdown"))'); // a tap: the page may speak
    await fn(page);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}
// Sends a turn, then pages through Vega's reply with Enter, each page typed out at once: what each page showed
async function pageThrough(page, turn, starts) {
  await page.evaluate(SEND(turn));
  await page.until(`!document.querySelector(".line").matches(".status") && ${LINE}.includes(${JSON.stringify(starts)})`, 30000);
  const shown = [];
  for (let n = 0; n < 20; n++) {
    await page.evaluate('finishLine?.()');
    await page.until(`!${TYPING}`, 10000);
    await sleep(600); // the next page's press counts 400 ms after it shows (home.js armed)
    const p = await page.evaluate(PAGE);
    shown.push(p);
    if (!p.hint) return shown;
    await page.key('Enter');
    await page.until(`${TYPING} || ${LINE} !== ${JSON.stringify(p.text)} && (b => b.hidden || b.querySelector(".pg").textContent !== ${JSON.stringify(p.hint)})(document.querySelector(".next"))`, 10000);
  }
  throw new Error('the reply never reached its last page');
}

test('a table taller than the box pages between its rows, its header on each page, every row shown once', { skip: !CHROME && 'no Chrome to drive' }, () => home(async page => {
  const shown = await pageThrough(page, 'table', 'Here\'s which trip');
  const n = shown.length;
  assert.ok(n > 2, `the table goes over more than one page (${n} pages)`);
  shown.forEach((p, i) => {
    assert.ok(p.over <= 2 && p.tall <= 2, `page ${i + 1} fits the box: nothing cut through or hidden below (${p.over}px over, ${p.tall}px too tall)`);
    if (i < n - 1) assert.equal(p.hint, `${i + 1}/${n}`, `the counter counts the pages shown (page ${i + 1})`);
    for (const t of p.tables) assert.deepEqual(t.head, ['Your photo', 'Trips row it falls in'], `page ${i + 1}'s table has its header row`);
  });
  assert.deepEqual(shown.flatMap(p => p.tables.flatMap(t => t.rows)), ROWS, 'every row, in order, once');
  assert.ok(shown.filter(p => p.tables.length).length > 1, 'the table continues on a second page');
  assert.ok(shown[0].text.startsWith('Here\'s which trip') && shown.at(-1).text.includes('add a column to the sheet'), 'the words either side of it are there');
  assert.ok(shown.some(p => p.text.includes('The 2026 trip is the longest.')), 'and the bullets after it');
  // The Log has the whole message, the table whole
  const log = await page.evaluate('(b => b && [...b.querySelectorAll("tbody tr")].length)([...document.querySelectorAll("#log .entries .body")].find(b => b.textContent.includes("Trips row it falls in")))');
  assert.equal(log, ROWS.length, 'the Log shows the table whole');
}));

test('read aloud reads each row once and turns the pages', { skip: !CHROME && 'no Chrome to drive' }, () => home(async page => {
  await page.evaluate(SEND('table'));
  await page.until(`!document.querySelector(".line").matches(".status") && ${LINE}.includes("Here's which trip")`, 30000);
  await page.until('window.__said.join(" ").includes("add a column to the sheet")', 60000);
  const said = await page.evaluate('window.__said.join(" ")');
  for (const r of ROWS) assert.equal(said.split(r).length - 1, 1, `"${r}" is said once`);
  assert.equal(said.split('Your photo').length - 1, 1, 'the header row is said once, not again on each page');
  assert.ok(said.includes('Here\'s which trip') && said.includes('The 2026 trip is the longest'), 'the words around it are said');
}, { read: true }));

test('a sentence taller than the box pages between its words; a wide table scrolls sideways, not cut off', { skip: !CHROME && 'no Chrome to drive' }, () => home(async page => {
  const runon = await pageThrough(page, 'runon', 'The short version');
  assert.ok(runon.length > 1, 'the sentence goes over more than one page');
  runon.forEach((p, i) => assert.ok(p.over <= 2 && p.tall <= 2, `page ${i + 1} of the sentence fits the box (${p.over}px over)`));
  const words = runon.map(p => p.text).join(' ').replace(/\s+/g, ' ');
  for (let s = 1; s <= 28; s++) assert.equal(words.split(`step ${s} went`).length - 1, 1, `step ${s} is shown once`);
  assert.ok(words.includes('then it finished.'));
  const wide = await pageThrough(page, 'wide', 'The quarter by account');
  const rows = wide.flatMap(p => p.tables.flatMap(t => t.rows));
  assert.deepEqual(rows, ['Everyday_chequing_account_primary', 'High_interest_savings_account'], 'both rows, once');
  wide.forEach((p, i) => assert.equal(p.clipped, false, `page ${i + 1}: no table runs off the box's right edge unscrollable`));
}, { width: 900 }));
