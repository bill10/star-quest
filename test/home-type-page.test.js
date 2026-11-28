// Typing in the input while Vega's long reply still has pages, in a real page: headless Chrome (test/chrome.js), real key
// presses (Input.dispatchKeyEvent), the real server and the scripted Vega ("long" gets ~260 words, paged on a desktop).
// No Claude usage, no sound.
// protects: while pages remain, typing never turns Vega's page (11/27: "I am typing and I don't type enter but some other
//   character, it is still moved to the next paragraph"): letters and a Space typed first stay in the input and page 1 stays;
//   Enter on an empty input turns the page; Enter with words sends them
// fails_when: a letter or a Space typed into the input turns the page or skips the rest of the reply, Enter on an empty
//   input no longer turns it, or Enter with words doesn't send
// seam=public/home.js: the input's listeners, the window keydown handler, forth(); docs/mocks/mock.js: typeLine's finish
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
const INPUT = 'document.querySelector("#say").value';
// Read aloud on, with a speech stub whose words end only once the test lets them (window.__go())
const SPEECH = `(() => {
  localStorage.setItem('sq.read', '1');
  let q = [], timer = null, go = false;
  const run = () => { if (!go || timer || !q.length) return; q[0].onstart?.({}); timer = setTimeout(() => { timer = null; q.shift()?.onend?.({}); run(); }, 5); };
  window.__go = () => { go = true; run(); };
  const synth = {
    speak(u) { q.push(u); if (!go) u.onstart?.({}); run(); },
    cancel() { clearTimeout(timer); timer = null; const was = q; q = []; was.forEach(u => u.onerror?.({ error: 'interrupted' })); },
    resume() {}, pause() {},
    getVoices: () => [{ name: 'Test Voice', lang: 'en-US', voiceURI: 'test', default: true }],
    get speaking() { return q.length > 0; },
    get pending() { return q.length > 1; },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
})();`;
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;

async function onPageOne(fn, { aloud = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-type-page-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    if (aloud) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: SPEECH });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until(`${LINE}.length > 0 && !${TYPING}`, 20000);
    if (aloud) await page.evaluate('window.dispatchEvent(new Event("pointerdown"))'); // a tap: the page may speak
    await page.evaluate(SEND('long'));
    await page.until(`!document.querySelector(".line").matches(".status") && ${LINE}.includes("The answer differs")`, 20000);
    await page.until(`(finishLine?.(), !${TYPING} && /^1\\/\\d/.test(${HINT}))`, 20000);
    await sleep(500); // a page that just appeared ignores a press meant for what was there before
    await page.evaluate('document.querySelector("#say").focus()');
    await fn(page, await page.evaluate(LINE));
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}
const backspace = async page => { for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await sleep(30); };
const typeKeys = async (page, s) => { for (const c of s) { await page.key(c); await sleep(30); } };

test('typing letters into the input leaves page 1 shown, the words in the input', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async (page, first) => {
  await typeKeys(page, 'hello');
  await sleep(600);
  assert.equal(await page.evaluate(INPUT), 'hello');
  assert.match(await page.evaluate(HINT), /^1\//, 'still on page 1');
  assert.equal(await page.evaluate(LINE), first, 'the same page is shown');
}));

test('a Space typed first stays in the input and leaves page 1 shown', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async (page, first) => {
  await typeKeys(page, ' so');
  await sleep(600);
  assert.equal(await page.evaluate(INPUT), ' so');
  assert.match(await page.evaluate(HINT), /^1\//, 'still on page 1');
  assert.equal(await page.evaluate(LINE), first, 'the same page is shown');
}));

test('Enter on an empty input turns to page 2', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async (page, first) => {
  await page.key('Enter');
  await page.until(`/^2\\//.test(${HINT})`, 10000);
  assert.notEqual(await page.evaluate(LINE), first);
  assert.equal(await page.evaluate(INPUT), '');
}));

test('Enter with words in the input sends them', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async page => {
  await typeKeys(page, 'Beta two');
  await page.key('Enter');
  await page.until(`${INPUT} === "" && [...document.querySelectorAll("#log .entries .by .body")].some(b => b.textContent.includes("Beta two"))`, 20000);
}));

test('with Read aloud on, page 1 read to its end stays while you are typing a reply', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async (page, first) => {
  await typeKeys(page, 'hi');
  await page.evaluate('window.__go()'); // page 1's words end
  await sleep(1200); // past the beat after which a page read to its end turns by itself
  assert.equal(await page.evaluate(INPUT), 'hi');
  assert.match(await page.evaluate(HINT), /^1\//, 'still on page 1');
  assert.equal(await page.evaluate(LINE), first, 'the same page is shown');
  await page.evaluate('document.querySelector(".next").click()'); // the hint still turns it
  await page.until(`/^2\\//.test(${HINT})`, 10000);
  assert.equal(await page.evaluate(INPUT), 'hi', 'the reply being typed stays');
}, { aloud: true }));

test('with Read aloud on, a held page turns by itself once the words typed are deleted', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async page => {
  await typeKeys(page, 'hm');
  await page.evaluate('window.__go()');
  await sleep(1200);
  assert.match(await page.evaluate(HINT), /^1\//, 'held while you type');
  await backspace(page);
  await backspace(page);
  assert.equal(await page.evaluate(INPUT), '');
  await page.until(`/^2\\//.test(${HINT})`, 10000);
}, { aloud: true }));

test('with Read aloud on, a draft put back (not typed on this page) does not hold the page', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async page => {
  await page.evaluate('(i => { i.value = "a draft from before"; i.dispatchEvent(new Event("input")); })(document.querySelector("#say"))');
  await page.evaluate('window.__go()');
  await page.until(`/^2\\//.test(${HINT})`, 10000);
  assert.equal(await page.evaluate(INPUT), 'a draft from before');
}, { aloud: true }));

test('Space then Enter in the empty input turns the page and leaves no stray space', { skip: !CHROME && 'no Chrome to drive' }, () => onPageOne(async page => {
  await page.key(' ');
  await sleep(50);
  await page.key('Enter');
  await page.until(`/^2\\//.test(${HINT})`, 10000);
  assert.equal(await page.evaluate(INPUT), '');
}));
