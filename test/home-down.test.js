// Vega down between restarts, on Home and Party in a real page: headless Chrome (test/chrome.js), the real
// server and the scripted Vega quitting on its own. No Claude usage.
// protects: Home's box saying Vega stopped and when it restarts, with Start now that brings it back at once;
//   Party's plate saying the same, with its own Start now; a message sent while it is down waiting for it
// fails_when: Home says "not running yet" (as if for good) or nothing, the countdown is missing, Start now sends
//   nothing, or the box stays on the down state after Vega is back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Every run of the fake quits after a second, so Vega is down again after each Start now
const quitting = opts => { const c = fakeBillion(opts); return { ...c, args: [...c.args, '--exit-after', '1000'] }; };

test('Home and Party: Billion down says "I\'ve stopped; restarting in …", and Start now brings it back', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-home-down-'));
  let launches = 0;
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: opts => { launches++; return quitting(opts); }, idleMs: 300, backoffMs: [60_000] } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line.down")', 15000);
    assert.match(await page.evaluate('document.querySelector(".live .line").textContent'), /^I've stopped; restarting in (59|60)s…$/);
    assert.match(await page.evaluate('document.querySelector(".sub").textContent'), /exited|waits/);
    const start = '[...document.querySelectorAll(".also .btn")].find(b => b.textContent === "Start now" && b.offsetParent)';
    assert.ok(await page.evaluate(`!!${start}`), 'a Start now button');
    const first = await page.evaluate('document.querySelector(".live .line").textContent');
    await sleep(2100);
    assert.notEqual(await page.evaluate('document.querySelector(".live .line").textContent'), first, 'the countdown ticks');
    await page.evaluate(`${start}.click()`);
    await page.until('!document.querySelector(".line.down")', 5000);
    assert.equal(launches, 2, 'started at once, not after the minute');
    assert.equal(await page.evaluate(`!!${start}`), false, 'Start now went with the down state');
    // It quits again a second later: down once more, and Party shows it too, with its own Start now
    await page.until('document.querySelector(".line.down")', 8000);
    await page.open(`http://127.0.0.1:${app.port}/party.html`, { cookie: app.cookie });
    await page.until('document.querySelector(".peek.start")', 8000);
    assert.match(await page.evaluate('document.querySelector("[data-restart]").textContent'), /^Stopped, restarting in \d+s…$/);
    await page.evaluate('document.querySelector(".peek.start").click()');
    await page.until('!document.querySelector(".peek.start")', 5000);
    assert.equal(launches, 3);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=a newcomer without a signed-in Claude Code told on Home what to do, with a real link when it isn't installed, and Party saying the same; fails_when=Home shows a restart countdown or "exited 3 times in a row", the instruction is missing or not a link, or Party counts down; why_new=new behaviour (server/billion.js claudePreflight); seam=the real server with a preflight stub, in Chrome; no_claim=the real claude's auth status (cant-start.test.js)
test('Home and Party: Claude Code missing or signed out says what to do, not a countdown', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-home-cant-'));
  let why = 'missing';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, preflight: () => why, idleMs: 300, backoffMs: [60_000] } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line.down")', 15000);
    assert.equal(await page.evaluate('document.querySelector(".live .line").textContent'), 'I can\'t start: Claude Code isn\'t installed on this computer.');
    assert.match(await page.evaluate('document.querySelector(".sub").textContent'), /^Install it from claude\.com\/claude-code and run claude once in a terminal to sign in, then press Start now\./);
    assert.equal(await page.evaluate('document.querySelector(".sub a").href'), 'https://claude.com/claude-code');
    await sleep(1200);
    assert.equal(await page.evaluate('document.querySelector(".live .line").textContent'), 'I can\'t start: Claude Code isn\'t installed on this computer.', 'no countdown');
    await page.open(`http://127.0.0.1:${app.port}/party.html`, { cookie: app.cookie });
    await page.until('document.querySelector(".peek.start")', 8000);
    assert.match(await page.evaluate('document.body.innerText'), /Can't start: Claude Code isn't installed/);
    // Signed out, and Start now while it still is: Home says so
    why = 'signed-out';
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line.down")', 8000);
    await page.evaluate('[...document.querySelectorAll(".also .btn")].find(b => b.textContent === "Start now").click()');
    await page.until('document.querySelector(".live .line").textContent === "I can\'t start: Claude Code isn\'t signed in."', 8000);
    assert.match(await page.evaluate('document.body.innerText'), /Claude Code still isn't signed in/);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
