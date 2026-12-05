// Read aloud when a piece of Kokoro's voice fails, or the page is still locked (headless Chrome, the real server and
// the scripted Vega, Kokoro faked in the page: test/kokoro-page.js; no model, no Claude usage, no sound).
// protects: a piece the server can't give is skipped and the rest of the line still plays (no browser voice in its
//   place); two in a row and Read gives up that line, says why on the tool, and stays on; a reply that arrives before any
//   tap waits, the tool says Resume, a newer reply replaces it (never none), and it is spoken, and only then marked
//   heard, on the first tap
// fails_when: one failed piece silences the rest of the line, a failure falls back to the browser's speechSynthesis or
//   turns Read off, a waiting line is lost when another comes, or a line is marked heard while it still waits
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
const LABEL = 'document.querySelector(".tool[aria-pressed] span").textContent';
const READ = 'document.querySelector(".tool[aria-pressed]")';
const STUB = `localStorage.setItem('sq.read', '1');
${KOKORO_PAGE}
window.__synth = [];
Object.defineProperty(window, 'speechSynthesis', { value: { speak(u) { window.__synth.push(u.text); }, cancel() {}, resume() {}, getVoices: () => [] }, configurable: true });`;
// Send without a tap or key on the page (a script's submit is no gesture), so the page stays locked
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;

async function withPage(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-read-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    await fn(page, app);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}

test('a piece Kokoro can\'t give is skipped and the rest is read; two in a row, Read gives up the line and says why', { skip: !CHROME && 'no Chrome to drive' }, () => withPage(async page => {
  await page.evaluate('window.dispatchEvent(new Event("pointerdown"))'); // a tap: unlocked
  await page.until(`!${READ}.hidden`, 5000);
  await page.evaluate('window.__said.length = 0; window.__ended.length = 0; window.__fail = () => window.__said.length === 1'); // the line's first piece
  await page.evaluate(SEND('ask me something'));
  // The turn's reply comes first, with Next; the question it asked follows (unread(): a reply ends its group)
  await page.until('document.querySelector(".line").textContent.includes("One thing needs you") && !document.querySelector(".next").hidden && !document.body.classList.contains("typing")', 20000);
  await new Promise(r => setTimeout(r, 500)); // a control that just appeared ignores a press for a moment
  await page.evaluate('document.querySelector(".next").click()');
  await page.until(`${LINE}.includes("Merge it?")`, 20000);
  await page.until('window.__said.some(t => t.startsWith("Choices:") || t.includes("Choices: Merge it"))', 15000);
  await page.until('window.__ended.length === window.__said.length - 1', 10000); // all played but the failed one
  const said = await page.evaluate('window.__said.slice()'), ended = await page.evaluate('window.__ended.slice()');
  assert.ok(said.length >= 2, JSON.stringify(said));
  assert.ok(!ended.includes(said[0]), 'the failed piece is skipped');
  assert.deepEqual(ended, said.slice(1), 'the rest of the line is read, in order');
  assert.equal(await page.evaluate(`${READ}.classList.contains("trouble")`), false, 'one piece lost is no trouble');

  // Every piece fails now: the line is given up after two, the tool says why, Read stays on
  await page.until('!document.body.classList.contains("typing")', 20000);
  for (const end = Date.now() + 5000; Date.now() < end && await page.evaluate('document.body.classList.contains("busy")');) await sleep(50);
  await page.evaluate('window.__said.length = 0; window.__fail = () => true');
  await page.evaluate(SEND('hello there, this is a longer line. It has a second sentence that goes on for a while, long enough to be another piece of the voice. And a third one, to be sure.'));
  await page.until(`${READ}.classList.contains("trouble")`, 20000);
  assert.equal(await page.evaluate('window.__said.length'), 2, 'given up after two failed pieces');
  assert.match(await page.evaluate(`${READ}.title`), /didn't answer/);
  assert.equal(await page.evaluate(`${READ}.getAttribute("aria-pressed")`), 'true', 'Read stays on');
  assert.deepEqual(await page.evaluate('window.__synth'), [], 'never the browser\'s voice');
}));

test('before any tap a reply waits (Resume), the newest is kept, and it is spoken on the first tap', { skip: !CHROME && 'no Chrome to drive' }, () => withPage(async (page, app) => {
  await page.evaluate(SEND('first hello'));
  await page.until(`${LINE}.includes("first hello")`, 20000);
  await page.until(`${LABEL} === "Resume"`, 5000);
  assert.equal(await page.evaluate('window.__said.length'), 0, 'nothing spoken before a tap');
  assert.equal(await page.evaluate('localStorage.getItem("sq.read.heard")'), null, 'not heard while it waits');
  // Sent once Vega's turn is over, as a send at rest: one sent while it winds down queues (test/home-reply-tail.test.js)
  for (const end = Date.now() + 5000; app.billion.working && Date.now() < end;) await sleep(50);
  await page.evaluate(SEND('second hello'));
  await page.until(`${LINE}.includes("second hello")`, 20000);
  await sleep(300);
  assert.equal(await page.evaluate(LABEL), 'Resume', 'still Resume with a newer line waiting');
  await page.key('ArrowLeft');
  await page.until('window.__said.length > 0', 5000);
  const said = await page.evaluate('window.__said.join(" ")');
  assert.match(said, /second hello/, `the newest is spoken: ${said}`);
  assert.doesNotMatch(said, /first hello/);
  assert.ok(await page.evaluate('localStorage.getItem("sq.read.heard")'), 'marked heard once spoken');
  assert.equal(await page.evaluate(LABEL), 'Read');
}));
