// Read aloud when the browser's speech is stuck or the page is still locked (headless Chrome, the real server and
// the scripted Vega, speechSynthesis stubbed; no Claude usage, no sound).
// protects: a reply is spoken even if Chrome's speech queue is stuck (speak() queues, nothing plays until cancel());
//   a reply that arrives before any tap waits, the tool says Resume, a newer reply replaces it (never none), and it
//   is spoken, and only then marked heard, on the first tap
// fails_when: a stuck queue silences a reply until Read is toggled, a waiting line is lost when another comes, or a
//   line is marked heard while it still waits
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
const LABEL = 'document.querySelector(".tool[aria-pressed] span").textContent';
// window.__stuck: speak() queues and nothing plays (no onstart) until cancel(), as Chrome sometimes does
const STUB = `(() => {
  localStorage.setItem('sq.read', '1');
  window.__said = []; window.__cancels = 0; window.__stuck = false;
  let q = [], timer = null;
  const run = () => { if (timer || !q.length || window.__stuck) return; q[0].onstart?.({}); timer = setTimeout(() => { timer = null; const u = q.shift(); u?.onend?.({}); run(); }, 30); };
  const synth = {
    speak(u) { window.__said.push(u.text); q.push(u); run(); },
    cancel() { window.__cancels++; window.__stuck = false; clearTimeout(timer); timer = null; const was = q; q = []; was.forEach(u => u.onerror?.({ error: 'interrupted' })); },
    resume() {}, pause() {},
    getVoices: () => [{ name: 'Test Voice', lang: 'en-US', voiceURI: 'test', default: true }],
    get speaking() { return q.length > 0; },
    get pending() { return q.length > 1; },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
})();`;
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

test('a stuck speech queue is cancelled and the reply is still spoken', { skip: !CHROME && 'no Chrome to drive' }, () => withPage(async page => {
  await page.evaluate('document.dispatchEvent(new Event("pointerdown")); window.dispatchEvent(new Event("pointerdown"))'); // a tap: unlocked
  await page.evaluate('window.__stuck = true');
  const before = await page.evaluate('window.__cancels');
  await page.evaluate(SEND('hello there'));
  await page.until(`${LINE}.includes("hello there")`, 20000);
  await page.until('window.__said.length > 0 && window.__cancels > ' + before + ' && !window.__stuck', 8000);
  await page.until('window.__said.length >= 2', 8000); // spoken once more after the watchdog's cancel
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
