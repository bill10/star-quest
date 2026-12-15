// Home's Read tool: Vega's new messages read aloud, by Kokoro on the server and nothing else. Headless Chrome
// (test/chrome.js), the real server and the scripted Vega, with Kokoro faked in the page (test/kokoro-page.js) to record
// what it is asked to say. No model, no Claude usage, no sound.
// protects: Read on → each message the box moves to spoken in pieces, a question's choices last; Next reads the next; a reload not reading it
//   again; Resume until the page's first tap; R and the tool turning it off, which stops the voice; without Kokoro on
//   the server no Read tool at all, R doing nothing, and a Read left on in this browser reading nothing
//   Read this (Shift+R): the message on screen said once, one there since the page opened too, with no Resume; Stop while
//   it speaks, pressed again it stops; Read left on or off as it was; not there without Kokoro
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
const LINE = 'document.querySelector(".say").textContent'; // Vega's box: the message shown, or the status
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
    assert.equal(await page.evaluate(SAID), '', 'what was said before the page opened is not read');

    // On: pressed, remembered, and it says so
    await page.evaluate('document.querySelector(".tool[aria-pressed]").click()');
    assert.equal(await page.evaluate(PRESSED), 'true');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read")'), '1');
    await page.until(`${SAID}.includes("Reading Vega's new messages aloud.")`);

    // A message: the statuses ("On it…", the steps) are never read; Vega's question is, in pieces, its choices last
    await page.evaluate('window.__said.length = 0; document.querySelector("#say").focus()');
    await page.type('ask me something');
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

    // The turn's reply came after the question: it waits behind Next, and Next reads it
    await page.until('!document.querySelector(".say .next").hidden', 10000);
    await sleep(300);
    assert.ok(!(await page.evaluate(SAID)).includes('One thing needs you'), 'not read while it waits behind Next');
    await page.evaluate('document.querySelector(".say .next").click()');
    await page.until(`${SAID}.includes("Done. One thing needs you before it ships.")`, 10000);
    // A reload: still on, and the message shown (the last, already read) is not read again
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.includes("One thing needs you")`);
    assert.equal(await page.evaluate(PRESSED), 'true', 'remembered across a reload');
    await sleep(1500);
    assert.equal(await page.evaluate(SAID), '', 'not read again after a reload');

    // A new line before any tap on the page (a send with nothing waiting, its reply in the box): it waits, and Read says Resume.
    // The first key on the page reads it
    await page.evaluate('window.__ttsMs = 4000; document.activeElement?.blur()');
    await page.evaluate('(i => { i.value = "Is the backup done?"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until(`${LINE}.includes("About “Is the backup done?")`, 20000);
    await page.until(`${LABEL} === "Resume"`, 5000);
    assert.equal(await page.evaluate(SAID), '', 'the browser may not speak before a tap');
    await page.key('ArrowLeft');
    await page.until(`${SAID}.includes("Is the backup done?")`, 5000);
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
    await page.until(`${LINE}.includes("About “hello there")`, 20000);
    await sleep(500);
    assert.equal(await page.evaluate(SAID), '', 'off: nothing is read');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Read this says the message in the box once, Read off or on, and leaves Read as it was; pressed again it stops', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-read-once-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  const ONCE = 'document.querySelector(".tool.once")';
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('hello there');
    await page.key('Enter');
    await page.until(`${LINE}.includes("About “hello there")`, 20000);

    // A reload: the reply is on screen from the start, Read off, nothing tapped yet. Read this says it at once, no Resume
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.includes("About “hello there")`);
    await page.until(`!${ONCE}.hidden`);
    assert.equal(await page.evaluate(`${ONCE}.textContent`), 'Read this message aloud');
    await sleep(500);
    assert.equal(await page.evaluate(SAID), '', 'nothing is read by itself');
    await page.evaluate(`window.__ttsMs = 4000; ${ONCE}.click()`);
    await page.until(`${SAID}.includes("hello there")`, 5000);
    assert.equal(await page.evaluate(PRESSED), 'false', 'Read stays off');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read")'), null);
    assert.equal(await page.evaluate(LABEL), 'Read');
    assert.equal(await page.evaluate(`${ONCE}.querySelector("span").textContent`), 'Stop', 'while it speaks it says Stop');

    // Pressed again while it speaks: it stops, and nothing plays on
    const cancels = await page.evaluate('window.__cancels');
    await page.evaluate(`${ONCE}.click()`);
    assert.ok(await page.evaluate('window.__cancels') > cancels, 'the voice is cut off');
    assert.equal(await page.evaluate(`${ONCE}.querySelector("span").textContent`), 'Read this');
    const ended = await page.evaluate('window.__ended.length'), asked = await page.evaluate('window.__said.length');
    await sleep(400);
    assert.equal(await page.evaluate('window.__ended.length'), ended, 'nothing plays on');
    assert.equal(await page.evaluate('window.__said.length'), asked, 'no more pieces are asked for');

    // Said through to its end, once: it isn't said again by itself
    await page.evaluate('window.__ttsMs = 30; window.__said.length = 0; document.activeElement?.blur()');
    await page.key('R', { shift: true }); // Shift+R is Read this, not the Read switch
    await page.until(`${SAID}.includes("hello there")`, 5000);
    await page.until(`${ONCE}.querySelector("span").textContent === "Read this"`, 5000);
    const once = await page.evaluate('window.__said.length');
    await sleep(500);
    assert.equal(await page.evaluate('window.__said.length'), once, 'said once, then it stops');
    assert.equal(await page.evaluate(PRESSED), 'false', 'Shift+R doesn\'t switch Read on');

    // Shift+R typed into the input is a letter
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('R', { shift: true });
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'R');
    assert.equal(await page.evaluate('window.__said.length'), once);

    // Read on: Read this still says the message on screen, and Read stays on
    await page.evaluate('document.querySelector("#say").value = ""; document.querySelector(".tool[aria-pressed]").click()');
    await page.until(`${SAID}.includes("Reading Vega's new messages aloud.")`);
    await page.until(`${ONCE}.querySelector("span").textContent === "Read this"`, 5000); // its own line said (while it speaks, this is Stop)
    await page.evaluate(`window.__said.length = 0; ${ONCE}.click()`);
    await page.until(`${SAID}.includes("hello there")`, 5000);
    assert.equal(await page.evaluate(PRESSED), 'true', 'Read stays on');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read")'), '1');

    // Read on after a reload, a new line waiting for a tap (Resume): a real tap on Read this says the line on screen, and
    // isn't taken by the page's first-tap unlock (which would start the waiting line and have the click stop it)
    await page.open(home, { cookie: app.cookie });
    await page.until(`!${ONCE}.hidden`);
    await page.evaluate('window.__ttsMs = 4000; document.activeElement?.blur(); (i => { i.value = "Is the backup done?"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until(`${LINE}.includes("About “Is the backup done?")`, 20000);
    await page.until(`${LABEL} === "Resume"`, 5000);
    const [x, y] = JSON.parse(await page.evaluate(`JSON.stringify((r => [r.x + r.width / 2, r.y + r.height / 2])(${ONCE}.getBoundingClientRect()))`));
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await page.until(`${SAID}.includes("Is the backup done?")`, 5000);
    assert.equal(await page.evaluate(`${ONCE}.querySelector("span").textContent`), 'Stop', 'it speaks, not stopped by its own tap');
    assert.equal(await page.evaluate(PRESSED), 'true');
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
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".tool.once")).display'), 'none', 'no Read this either');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read.voice")'), null, 'the old browser voice is dropped');
    await page.evaluate('document.activeElement?.blur()');
    await page.key('r');
    assert.equal(await page.evaluate(PRESSED), 'false', 'R does nothing');
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('hello there');
    await page.key('Enter');
    await page.until(`${LINE}.includes("About “hello there")`, 20000);
    await sleep(500);
    assert.deepEqual(await page.evaluate('window.__synth'), [], 'never the browser\'s voice');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
