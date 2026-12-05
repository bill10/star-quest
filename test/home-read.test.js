// Home's Read tool: Vega's new lines read aloud, by Kokoro on the server and nothing else. Headless Chrome
// (test/chrome.js), the real server and the scripted Vega, with Kokoro faked in the page (test/kokoro-page.js) to record
// what it is asked to say. No model, no Claude usage, no sound.
// protects: Read on → a new line of Vega's spoken in pieces, its question's choices last; a reload not reading it
//   again; Resume until the page's first tap; R and the tool turning it off, which stops the voice; without Kokoro on
//   the server no Read tool at all, R doing nothing, and a Read left on in this browser reading nothing
// fails_when: Read stays the mock's switch, a line is read again on every visit, statuses are read, or Read off leaves
//   it talking, or the tool shows (or the browser's speechSynthesis speaks) without Kokoro
// seam=window.__said (each piece's text, per page load) and window.__cancels from the fake
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINE = 'document.querySelector(".line").textContent';
const SAID = 'window.__said.join(" | ")';
const PRESSED = 'document.querySelector(".tool[aria-pressed]").getAttribute("aria-pressed")';
const LABEL = 'document.querySelector(".tool[aria-pressed] span").textContent';
// Kokoro on the server, faked in the page: each piece "speaks" for window.__ttsMs
const STUB = KOKORO_PAGE;

test('Read reads Billion\'s new lines aloud once, in pieces; a reload doesn\'t read it again; off stops it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-read-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '300';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    assert.equal(await page.evaluate(PRESSED), 'false', 'off by default');
    assert.equal(await page.evaluate('document.querySelector(".tool[aria-pressed]").title'), 'Read Vega\'s new messages aloud (R)');
    await sleep(500);
    assert.equal(await page.evaluate(SAID), '', 'the greeting on screen when the page opened is not read');

    // On: pressed, remembered, and it says so
    await page.evaluate('document.querySelector(".tool[aria-pressed]").click()');
    assert.equal(await page.evaluate(PRESSED), 'true');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read")'), '1');
    await page.until(`${SAID}.includes("Reading Vega's new messages aloud.")`);

    // A message: the statuses ("On it…", the steps) are never read; Vega's question is, in pieces, its choices last
    await page.evaluate('window.__said.length = 0; document.querySelector("#say").focus()');
    await page.type('ask me something');
    await page.key('Enter');
    // The turn's reply comes first, with Next; the question it asked follows (unread(): a reply ends its group)
    await page.until(`${LINE}.includes("One thing needs you") && !document.querySelector(".next").hidden && !document.body.classList.contains("typing")`, 20000);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('Enter');
    await page.until(`${LINE}.includes("Merge it?")`, 20000);
    await page.until(`${SAID}.includes("Choices: Merge it, Show me first; recommended: Merge it.")`, 10000);
    const said = await page.evaluate('window.__said.slice()');
    const q = said.findIndex(t => t.startsWith('Question 1.'));
    assert.ok(q >= 0, `the question is read with its number: ${JSON.stringify(said)}`);
    const pieces = said.slice(q);
    assert.ok(pieces.length >= 2, `a long line goes in pieces: ${JSON.stringify(pieces)}`);
    assert.ok(pieces.every(t => t.length <= 250), 'Kokoro\'s piece size');
    assert.match(pieces.join(' '), /PR number 58/, 'read as said, not as written');
    assert.ok(!said.some(t => /On it|step|Reading the login code/.test(t)), `no status is read: ${JSON.stringify(said)}`);

    // A reload: still on, and the line already read is not read again. Wait for the line to finish typing in first: Home keeps
    // the page you reached only once it is typed, so a reload mid-typing types it in again (and its choices come after that)
    await page.until('!document.body.classList.contains("typing") && [...document.querySelectorAll(".choices .choice")].some(b => b.offsetParent)', 20000);
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.includes("Merge it?")`);
    assert.equal(await page.evaluate(PRESSED), 'true', 'remembered across a reload');
    await sleep(1500);
    assert.equal(await page.evaluate(SAID), '', 'not read again after a reload');

    // A new line before any tap on the page: it waits, and Read says Resume. The first key on the page reads it
    await page.evaluate('window.__ttsMs = 4000; document.activeElement?.blur()');
    await page.until('[...document.querySelectorAll(".choices .choice")].filter(b => b.offsetParent).length === 2', 5000);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.evaluate('[...document.querySelectorAll(".choices .choice")].find(b => b.textContent.includes("Merge it")).click()');
    await page.until(`${LINE}.includes("Merge it: done")`, 20000);
    await page.until(`${LABEL} === "Resume"`, 5000);
    assert.equal(await page.evaluate(SAID), '', 'the browser may not speak before a tap');
    await page.key('ArrowLeft');
    await page.until(`${SAID}.includes("Merge it: done.")`, 5000);
    assert.equal(await page.evaluate(LABEL), 'Read');

    // R (not typing) while it speaks: off, and the voice stops
    const cancels = await page.evaluate('window.__cancels');
    await page.key('r');
    assert.equal(await page.evaluate(PRESSED), 'false');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read")'), null);
    assert.ok(await page.evaluate('window.__cancels') > cancels, 'Read off stops the speech');
    const ended = await page.evaluate('window.__ended.length');
    await sleep(300);
    assert.equal(await page.evaluate('window.__ended.length'), ended, 'nothing plays on');

    // R typed into the input is a letter, not the switch
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('r');
    assert.equal(await page.evaluate(PRESSED), 'false');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'r');

    // Off: a new line is not read
    await page.evaluate('window.__said.length = 0; document.querySelector("#say").value = ""');
    await page.type('hello there');
    await page.key('Enter');
    await page.until(`${LINE}.includes("hello there")`, 20000);
    await sleep(500);
    assert.equal(await page.evaluate(SAID), '', 'off: nothing is read');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('without Kokoro on the server there is no Read: no tool, R does nothing, a Read left on reads nothing, never the browser\'s voice', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-read-none-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    // Read was left on in this browser, and the browser has a voice: neither makes Read speak without Kokoro
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('sq.read', '1'); localStorage.setItem('sq.read.voice', 'old');
      window.__synth = []; Object.defineProperty(window, 'speechSynthesis', { value: { speak(u) { window.__synth.push(u.text); }, cancel() {}, resume() {}, getVoices: () => [] }, configurable: true });` });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    await sleep(800); // GET /api/voice has answered
    assert.equal(await page.evaluate('document.querySelector(".tool[aria-pressed]").hidden'), true, 'no Read tool');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".tool[aria-pressed]")).display'), 'none');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read.voice")'), null, 'the old browser voice is dropped');
    await page.evaluate('document.activeElement?.blur()');
    await page.key('r');
    assert.equal(await page.evaluate(PRESSED), 'false', 'R does nothing');
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('hello there');
    await page.key('Enter');
    await page.until(`${LINE}.includes("hello there")`, 20000);
    await sleep(500);
    assert.deepEqual(await page.evaluate('window.__synth'), [], 'never the browser\'s voice');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
