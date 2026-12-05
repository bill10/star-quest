// A usage limit on Home: headless Chrome (test/chrome.js), the real server and the scripted Vega, whose "limit" turn puts Claude
// Code's usage-limit notice on its screen. No Claude usage.
// protects: a usage-limit pause as a row on What I'm doing, worded for what is held (never as if Vega had stopped), with Vega's
//   reply still coming into the conversation; a pause that resets at midnight naming the day
// fails_when: "Paused until" shows among the messages or on the live line, or replaces Vega's words, or names the wrong day
// seam=billion-status.account (server/agent-watch.js), read by public/billion.js view().held
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const CONVO = 'document.querySelector(".convo").textContent';
const LIVE = '(document.querySelector(".live").hidden ? "" : document.querySelector(".live").textContent)';
const HOLD_HEAD = 'document.querySelector(".ledger .hold b").textContent';

async function atNoon(fn) {
  const saved = process.env.TZ, ahead = 12 - new Date().getUTCHours();
  process.env.TZ = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
  try { await fn(); } finally { if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved; }
}
// Home, a message that puts the limit notice on Vega's screen, and its row on the paper
async function limited(text, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-pause-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '1200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('!!document.querySelector(".convo .entries > li")', 20000);
    for (const end = Date.now() + 20000; app.billion.working && Date.now() < end;) await sleep(50); // the start prompt's turn
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type(text);
    await page.key('Enter');
    const end = Date.now() + 15000;
    while (!app.chat.status().account?.pausedUntil) { if (Date.now() > end) throw new Error('the limit was never read'); app.watchAgents(); await sleep(100); }
    await page.until('!document.querySelector(".ledger .hold").hidden', 5000);
    await fn({ app, page });
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}

test('a usage-limit pause is a row on What I\'m doing, worded for what is held; Vega\'s reply still comes into the conversation', { skip: !CHROME && 'no Chrome to drive' }, () => atNoon(() => limited('limit test', async ({ page }) => {
  assert.equal(await page.evaluate(HOLD_HEAD), 'Paused until 11:30 pm');
  assert.equal(await page.evaluate('document.querySelector(".ledger .hold small").textContent'), 'Usage limit: scheduled work and new workers wait.');
  assert.match(await page.evaluate('document.querySelector(".ledger .hold").title'), /session limit/);
  assert.doesNotMatch(await page.evaluate(CONVO), /Paused|usage limit/, 'not among the messages');
  assert.doesNotMatch(await page.evaluate(LIVE), /Paused|usage limit/, 'nor on the live line');
  await page.until(`${CONVO}.includes("Still here on the other model") && ${LIVE} === ""`, 20000);
  assert.doesNotMatch(await page.evaluate('document.body.innerText'), /carry on by ourselves/);
})));

test('a usage-limit pause that resets at midnight: the row names the day, tomorrow', { skip: !CHROME && 'no Chrome to drive' }, () => atNoon(() => limited('limit 12am test', async ({ app, page }) => {
  const now = new Date(), midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  assert.equal(app.chat.status().account.pausedUntil, midnight.getTime());
  assert.equal(await page.evaluate(HOLD_HEAD), `Paused until ${midnight.toLocaleDateString('en-US', { weekday: 'short' })} 12:00 am`);
})));
