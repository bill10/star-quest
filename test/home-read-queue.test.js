// Read aloud, one line at a time: a newer line of Vega's waits while one is being read, instead of cutting it off.
// Headless Chrome, the real server and the scripted Vega ("preface": a tell_user mid-turn, then the turn's closing text,
// its reply, back to back), Kokoro faked in the page (test/kokoro-page.js) and slowed so the first line is still speaking when the second comes. No sound.
// protects: the first line is read to its end and stays in the box, the hint says 1 more, then the second shows, is
//   read; Next skips ahead (cutting the voice); on a phone too
// fails_when: a new line cuts off the one being read, lines are read out of order, or Next can't skip ahead
// seam=window.__said (each piece's text), window.__ended and window.__cancels from the fake
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';

const LINE = 'document.querySelector(".line").textContent';
const HINT = '(document.querySelector(".next").hidden ? "" : document.querySelector(".next .pg").textContent)';
const FIRST = 'One thing needs you', SECOND = 'Merge it?';
// Read on, Kokoro faked in the page (test/kokoro-page.js): each piece "speaks" for window.__ttsMs
const STUB = `localStorage.setItem('sq.read', '1');
${KOKORO_PAGE}`;
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;
const idx = (said, s) => said.findIndex(t => t.includes(s));

async function withPage(view, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-readq-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, ...view });
    await page.until(`${LINE}.length > 0`);
    await page.evaluate('window.dispatchEvent(new Event("pointerdown"))'); // a tap: the page may speak
    await fn(page);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}

for (const [name, view] of [['desktop', {}], ['phone', { width: 390, height: 844, mobile: true }]]) {
  test(`two replies in a row: the first is read to its end, then the second (${name})`, { skip: !CHROME && 'no Chrome to drive' }, () => withPage(view, async page => {
    await page.evaluate('window.__ttsMs = 1500');
    await page.evaluate(SEND('preface'));
    await page.until(`window.__said.some(t => t.includes(${JSON.stringify(FIRST)}))`, 20000);
    const cancels = await page.evaluate('window.__cancels');
    await page.until(`${HINT}.includes("1 more")`, 5000); // the question came, and waits
    assert.match(await page.evaluate(LINE), new RegExp(FIRST), 'the box keeps the line being read');
    assert.ok(!(await page.evaluate(`window.__said.some(t => t.includes(${JSON.stringify(SECOND)}))`)), 'the second is not spoken yet');
    await page.until(`${LINE}.includes(${JSON.stringify(SECOND)})`, 8000);
    await page.until(`window.__said.some(t => t.includes(${JSON.stringify(SECOND)}))`, 5000);
    const said = await page.evaluate('window.__said'), ended = await page.evaluate('window.__ended');
    assert.ok(idx(said, FIRST) < idx(said, SECOND), `in order: ${said.join(' | ')}`);
    assert.ok(idx(ended, FIRST) >= 0, `the first was read to its end: ${ended.join(' | ')}`);
    assert.equal(await page.evaluate('window.__cancels'), cancels, 'nothing was cut off');
  }));
}

test('Next skips ahead: the voice is cut and the waiting line is read', { skip: !CHROME && 'no Chrome to drive' }, () => withPage({}, async page => {
  await page.evaluate('window.__ttsMs = 20000');
  await page.evaluate(SEND('preface'));
  await page.until(`window.__said.some(t => t.includes(${JSON.stringify(FIRST)}))`, 20000);
  await page.until(`${HINT}.includes("1 more") && !document.body.classList.contains("typing")`, 8000);
  const cancels = await page.evaluate('window.__cancels');
  await page.key('Enter');
  await page.until(`${LINE}.includes(${JSON.stringify(SECOND)})`, 5000);
  await page.until(`window.__said.some(t => t.includes(${JSON.stringify(SECOND)}))`, 5000);
  assert.ok(await page.evaluate('window.__cancels') > cancels, 'the first line\'s voice was cut');
  assert.ok(!(await page.evaluate('window.__ended')).some(t => t.includes(FIRST)), 'the first was not read on');
}));

test('with Read off, the newest line shows at once', { skip: !CHROME && 'no Chrome to drive' }, () => withPage({}, async page => {
  await page.evaluate('localStorage.removeItem("sq.read")');
  await page.evaluate(SEND('preface'));
  await page.until(`${LINE}.includes(${JSON.stringify(SECOND)})`, 20000);
  assert.equal(await page.evaluate('window.__said.length'), 0);
}));
