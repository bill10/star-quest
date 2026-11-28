// Home while Vega works on its own (a turn the user didn't start: a cycle, a [Job board] review line, a restart), 11/26. Headless
// Chrome (test/chrome.js), the real server, the real hook script and the scripted Vega: FAKE_CYCLE_STEPS gives a [Job board] line
// steps of its own, "(say: …)" / "(hold: ms)" in it a background tell_user and a longer turn, and a user's "limit" turn puts Claude
// Code's usage-limit notice on its screen. No Claude usage.
// protects: the owner's rule for Home: with nothing of theirs waiting, Vega's box never changes for background work (the reply
//   stays on its page, the box at rest stays as it is), whose steps are on the "What I'm doing" paper; a message sent then shows a
//   status at once ("<step>… · then yours") and waits on the Queue; a background message waits behind the reply being read, with
//   Next, in arrival order, and behind the reply to a message of yours that waits; a usage-limit pause is a row on the paper,
//   never in place of Vega's reply
// fails_when: the box swaps a reply (or its page) for "Checking on the quests…" and back, a send during a background turn leaves the
//   reply in the box until the server echoes it, a background note replaces the reply or comes out of order, or "Paused until"
//   replaces Vega's words
// seam=billion-status.own (the background turn's steps) and the thread's background flag, read by public/billion.js view()
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { reviewReason } from '../server/reasons.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';

const LINE = 'document.querySelector(".line").textContent';
const STATUS = 'document.querySelector(".line").matches(".status")';
const SUB = 'document.querySelector(".sub").textContent';
const HINT = '(document.querySelector(".next").hidden ? "" : document.querySelector(".next .pg").textContent)';
const TYPED = '!document.body.classList.contains("typing")';
const CHIPS = '[...document.querySelectorAll(".lineup li .text")].map(t => t.textContent)';
const PAPER = '(document.querySelector(".ledger").hidden ? [] : [...document.querySelectorAll(".ledger li span")].map(s => s.textContent))';
const PAPER_HEAD = 'document.querySelector(".ledger h2").textContent';
// Everything of Vega's box a background turn must leave alone: its words (and page), small print, hint, input hint, scroll
const BOX = 'JSON.stringify([document.querySelector(".line").innerHTML, document.querySelector(".line").className, document.querySelector(".sub").textContent, ' +
  `${HINT}, document.querySelector("#say").placeholder, document.querySelector(".reply").className, Math.round(document.querySelector(".line").scrollTop), document.querySelector(".plate").className])`;
const REVIEW = { title: 'Dark mode for the settings page', worker: 'Viper' };
const env = { FAKE_STEP_MS: '1200', FAKE_STEPS: 'Reading it', FAKE_CYCLE_STEPS: 'Reading the diff|Trying it on a test copy' };
const PHONE = { width: 375, height: 812, mobile: true };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function withHome(view, fn, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-bg-'));
  const all = { ...env, ...extra };
  const saved = Object.fromEntries(Object.keys(all).map(k => [k, process.env[k]]));
  Object.assign(process.env, all);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/`;
  const mcp = (name, args) => fetch(`${url}mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const send = async text => { await page.evaluate('document.querySelector("#say").focus()'); await page.type(text); await page.key('Enter'); };
  // A [Job board] line, as server/quests.js types one in when a quest reaches Review: a turn of Vega's own
  const review = (more = '') => app.billion.send(`[Job board] ${REVIEW.worker}'s quest "${REVIEW.title}" is in Review.${more ? ` ${more}` : ''}`, { reason: reviewReason(REVIEW) });
  const waitIdle = async () => { const end = Date.now() + 20000; while (app.billion.working) { if (Date.now() > end) throw new Error('Vega stayed busy'); await sleep(50); } };
  // The box's states while cond holds false: one is what "never changes" means
  const watchBox = async (until, ms = 20000) => {
    const seen = new Set(), end = Date.now() + ms;
    for (;;) {
      seen.add(await page.evaluate(BOX));
      if (await until()) break;
      if (Date.now() > end) throw new Error(`timed out; the box showed ${[...seen].join('\n')}`);
      await sleep(60);
    }
    seen.add(await page.evaluate(BOX));
    return [...seen];
  };
  try {
    await page.open(url, { cookie: app.cookie, ...view });
    await page.until(`${LINE}.length > 0 && ${TYPED}`, 20000);
    await waitIdle(); // the start prompt's turn (a restart: background too)
    await fn({ app, page, mcp, send, review, waitIdle, watchBox, url });
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}

for (const [name, view] of [['desktop', {}], ['phone', PHONE]]) {
  test(`(i) a background turn never changes Vega's box, at rest or on a reply's page; its steps are on What I'm doing (${name})`, { skip: !CHROME && 'no Chrome to drive' }, () => withHome(view, async ({ app, page, send, review, waitIdle, watchBox }) => {
    // At rest: the greeting (nothing unread)
    const rest = await page.evaluate(LINE);
    let steps = new Set();
    review();
    const atRestStates = await watchBox(async () => {
      (await page.evaluate(PAPER)).forEach(s => steps.add(s));
      return steps.has('Trying it on a test copy') && !app.billion.working;
    });
    assert.equal(atRestStates.length, 1, `the box at rest never changed:\n${atRestStates.join('\n')}`);
    assert.equal(await page.evaluate(LINE), rest);
    assert.ok(steps.has(reviewReason(REVIEW)) && steps.has('Reading the diff'), `the paper had the turn's reason and its steps: ${[...steps]}`);
    await page.until(`${PAPER}.length === 0`, 5000); // the turn over: the paper goes

    // A long reply you are reading: on a desktop on its first page, on a phone scrolled part way down
    await send('long answer please');
    await page.until(`${LINE}.includes("The answer differs") && !${STATUS}`, 20000);
    await page.evaluate('typeof finishLine === "function" && finishLine()'); // a tap finishes the words typing in (a phone types the whole reply)
    await page.until(TYPED, 20000);
    await waitIdle();
    if (name === 'desktop') assert.match(await page.evaluate(HINT), /^1\/\d/, 'a paged reply, on its first page');
    else {
      await sleep(600);
      await page.evaluate('document.querySelector(".line").scrollTop = 40');
      await sleep(300);
      assert.equal(await page.evaluate('Math.round(document.querySelector(".line").scrollTop)'), 40, 'the reply scrolls in the box on a phone');
    }
    await sleep(400);
    steps = new Set();
    let head = '';
    review();
    const states = await watchBox(async () => {
      const p = await page.evaluate(PAPER);
      p.forEach(s => steps.add(s));
      if (p.length) head = await page.evaluate(PAPER_HEAD);
      return steps.has('Trying it on a test copy') && !app.billion.working;
    });
    assert.equal(states.length, 1, `the reply and its page never changed:\n${states.map(x => JSON.stringify(JSON.parse(x).slice(1))).join('\n')}`);
    assert.ok(steps.has('Reading the diff'), `the paper's steps went live: ${[...steps]}`);
    assert.equal(head, 'What I’m doing');
    if (name === 'phone') assert.equal(await page.evaluate('Math.round(document.querySelector(".line").scrollTop)'), 40, 'the same scroll');

    // Typing, and a background turn starting and ending under it: the box still unchanged
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('half a thou');
    const typed = await page.evaluate(BOX);
    review();
    const under = await watchBox(async () => app.billion.working === false && (await page.evaluate(PAPER)).length === 0 && steps.size > 0, 20000);
    assert.deepEqual(under, [typed], 'typing: the box never changed either');
  }));
}

for (const [name, view] of [['desktop', {}], ['phone', PHONE]]) {
  test(`(ii) a message sent during a background turn: a status in the box at once, the message on the Queue, then the reply (${name})`, { skip: !CHROME && 'no Chrome to drive' }, () => withHome(view, async ({ app, page, send, review }) => {
    review('(hold: 4000)');
    await page.until(`${PAPER}.includes("Reading the diff")`, 10000);
    assert.equal(await page.evaluate(STATUS), false, 'nothing of yours waits: no status');
    await send('Is the dark mode done?');
    // At once: before the server's echo can say it is queued
    assert.equal(await page.evaluate(STATUS), true, 'the box shows a status as you send');
    await page.until(`${CHIPS}.length === 1`, 5000);
    assert.deepEqual(await page.evaluate(CHIPS), ['Is the dark mode done?']);
    await page.until(`${STATUS} && ${LINE} === "Trying it on a test copy…" && ${SUB}.endsWith(" · then yours")`, 10000);
    assert.match(await page.evaluate(SUB), /^\d+:\d\d · then yours$/);
    // A second one while the first waits: both on the Queue, the box as it was
    await send('And the login bug?');
    await page.until(`${CHIPS}.length === 2`, 5000);
    assert.equal(await page.evaluate(LINE), 'Trying it on a test copy…');
    // The turn ends: Vega takes them, the status is the work on yours, then the reply
    await page.until(`${STATUS} && !${SUB}.includes("then yours") && (${LINE} === "On it…" || ${LINE} === "Reading it…")`, 15000);
    await page.until(`${LINE}.includes("Is the dark mode done?") && !${STATUS}`, 20000);
    const reply = app.chat.messages().findLast(m => m.from === 'billion' && m.text.includes('Is the dark mode done?'));
    assert.equal(reply.replyTo, app.chat.messages().find(m => m.text === 'Is the dark mode done?').id);
  }));
}

for (const [name, view] of [['desktop', {}], ['phone', PHONE]]) {
  test(`(iii) background messages wait behind the reply you are reading, with Next, in order; at rest one shows at once (${name})`, { skip: !CHROME && 'no Chrome to drive' }, () => withHome(view, async ({ page, mcp, send, review, waitIdle }) => {
    await send('Fix the login bug');
    await page.until(`${LINE}.includes("Fix the login bug") && !${STATUS} && ${TYPED}`, 20000);
    await waitIdle();
    review('(say: The nightly backup ran clean.) (hold: 1500)');
    const box = await page.evaluate(BOX);
    await page.until(`${HINT}.startsWith("Next")`, 15000);
    const r = await mcp('post_note', { text: 'The renewal is due Monday.', title: 'Renewal' });
    assert.ok(!r.result.isError, JSON.stringify(r));
    await waitIdle();
    await sleep(300);
    assert.match(await page.evaluate(LINE), /Fix the login bug/, 'the reply you are reading keeps the box');
    assert.equal(JSON.parse(await page.evaluate(BOX))[0], JSON.parse(box)[0], 'its words unchanged');
    // Next: the first that came, then the second
    await page.key('Enter');
    await page.until(`${LINE}.includes("The nightly backup ran clean.") && ${TYPED}`, 10000);
    await page.until(`${HINT}.startsWith("Next")`, 5000);
    await sleep(500); // a Next that just appeared ignores a press meant for the last thing
    await page.key('Enter');
    await page.until(`${LINE}.includes("The renewal is due Monday.") && ${TYPED}`, 10000);
    await sleep(500);
    assert.equal(await page.evaluate(HINT), '', 'nothing more waits');
    // At rest (shown, nothing behind it): typing is moving on, and a background line then shows at once
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('what about');
    await mcp('tell_user', { text: 'The deploy finished.' });
    await page.until(`${LINE}.includes("The deploy finished.")`, 10000);
    await page.until(TYPED, 10000);
    // That line is one you haven't moved on from (you started typing before it came): a background question waits behind it, and
    // shows with its choices when it is the one shown (the hint: Enter would send what you typed)
    await mcp('notify_user', { text: 'Merge the dark mode PR?', choices: ['Merge', 'Not yet'], recommended: 'Merge' });
    await page.until(`${HINT}.startsWith("Next")`, 10000);
    assert.equal(await page.evaluate('document.querySelector(".choices").hidden'), true, 'no choices beside another line');
    await sleep(500);
    await page.evaluate('document.querySelector(".next").click()');
    await page.until(`${LINE}.includes("Merge the dark mode PR?") && !document.querySelector(".choices").hidden`, 10000);
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'what about', 'what you typed is still there');
  }));
}

test('a background message while yours waits: the status stays, your reply comes first, then the message with Next', { skip: !CHROME && 'no Chrome to drive' }, () => withHome({}, async ({ app, page, mcp, send, review }) => {
  review('(hold: 3000)');
  await page.until(`${PAPER}.includes("Reading the diff")`, 10000);
  await send('Is the dark mode done?');
  await page.until(`${STATUS} && ${SUB}.endsWith("then yours")`, 10000);
  await mcp('tell_user', { text: 'The nightly backup ran clean.' }); // said by the background turn while yours waits
  await sleep(400);
  assert.equal(await page.evaluate(STATUS), true, 'the status for yours stays');
  await page.until(`${LINE}.includes("Is the dark mode done?") && !${STATUS} && ${TYPED}`, 25000);
  assert.equal(await page.evaluate('document.querySelector(".yours .you:not(.leaving) p")?.textContent'), 'Is the dark mode done?', 'your box over its reply');
  await page.until(`${HINT}.startsWith("Next")`, 5000);
  await sleep(500);
  await page.key('Enter');
  await page.until(`${LINE}.includes("The nightly backup ran clean.")`, 10000);
  assert.ok(app.chat.messages().find(m => m.text === 'The nightly backup ran clean.').background, 'marked background by the server');
}));

test('a reload mid background turn, with background messages unread: the last of them in the box, never a status; the steps on the paper', { skip: !CHROME && 'no Chrome to drive' }, () => withHome({}, async ({ page, mcp, review, url, app }) => {
  review('(hold: 5000)');
  await page.until(`${PAPER}.includes("Reading the diff")`, 10000);
  await mcp('tell_user', { text: 'The nightly backup ran clean.' });
  await mcp('tell_user', { text: 'The renewal is due Monday.' });
  await page.open(url, { cookie: app.cookie });
  await page.until(`${LINE}.includes("The renewal is due Monday.")`, 10000);
  await page.until(`${PAPER}.length > 0`, 10000);
  assert.equal(await page.evaluate(STATUS), false);
  assert.equal(await page.evaluate(HINT), '', 'read before the page opened: nothing waits');
}));

// Home words the reset against today ("11:30 pm", or "Sat 11:30 pm" for another day), and a reset gone by today is
// tomorrow's: so these run in a zone where it is now between noon and 1 pm, whatever the hour and zone of the machine.
// The server, the fake Vega and Chrome all take it from TZ. (An Etc zone's sign is reversed: Etc/GMT-2 is UTC+2.)
async function atNoon(fn) {
  const saved = process.env.TZ, ahead = 12 - new Date().getUTCHours();
  process.env.TZ = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
  try { await fn(); } finally { if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved; }
}
// Send a message that puts the limit notice on Vega's screen, and wait for its row on the paper
async function hitLimit({ app, page, send }, text) {
  await send(text);
  const end = Date.now() + 15000;
  while (!app.chat.status().account?.pausedUntil) { if (Date.now() > end) throw new Error('the limit was never read'); app.watchAgents(); await sleep(100); }
  await page.until('!document.querySelector(".ledger .hold").hidden', 5000);
}
const HOLD_HEAD = 'document.querySelector(".ledger .hold b").textContent';

test('(iv) a usage-limit pause: Vega\'s reply still shows in the box; the pause is a row on What I\'m doing, worded for what is held', { skip: !CHROME && 'no Chrome to drive' }, () => atNoon(() => withHome({}, async (home) => {
  const { page } = home;
  await hitLimit(home, 'limit test');
  assert.equal(await page.evaluate(HOLD_HEAD), 'Paused until 11:30 pm');
  assert.equal(await page.evaluate('document.querySelector(".ledger .hold small").textContent'), 'Usage limit: scheduled work and new workers wait.');
  assert.match(await page.evaluate('document.querySelector(".ledger .hold").title'), /session limit/);
  assert.doesNotMatch(await page.evaluate(LINE), /Paused|usage limit/, 'not in the box');
  await page.until(`${LINE}.includes("Still here on the other model") && !${STATUS}`, 20000);
  assert.doesNotMatch(await page.evaluate('document.body.innerText'), /carry on by ourselves/);
})));

test('(iv) a usage-limit pause that resets at midnight: the row names the day, tomorrow', { skip: !CHROME && 'no Chrome to drive' }, () => atNoon(() => withHome({}, async (home) => {
  await hitLimit(home, 'limit 12am test');
  const now = new Date(), midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  assert.equal(home.app.chat.status().account.pausedUntil, midnight.getTime());
  assert.equal(await home.page.evaluate(HOLD_HEAD), `Paused until ${midnight.toLocaleDateString('en-US', { weekday: 'short' })} 12:00 am`);
})));

// Read aloud on, its Kokoro faked in the page (test/kokoro-page.js, as test/home-read-queue.test.js): each piece "speaks" for window.__ttsMs
const READ_STUB = `localStorage.setItem('sq.read', '1');
${KOKORO_PAGE}`;

test('read aloud: a background message never cuts the reply being read; it is read only after Next', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  let stubbed = false;
  await withHome({}, async ({ page, mcp, send, waitIdle, url, app }) => {
    if (!stubbed) {
      stubbed = true;
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: READ_STUB });
      await page.open(url, { cookie: app.cookie });
      await page.until(`${LINE}.length > 0 && ${TYPED}`, 20000);
      await page.evaluate('window.dispatchEvent(new Event("pointerdown"))'); // a tap: the page may speak
    }
    await page.evaluate('window.__ttsMs = 2500');
    await send('Fix the login bug');
    await page.until('window.__said.some(t => t.includes("Fix the login bug"))', 20000);
    await waitIdle();
    const cancels = await page.evaluate('window.__cancels');
    await mcp('tell_user', { text: 'The nightly backup ran clean.' });
    await page.until(`${HINT}.startsWith("Next")`, 5000);
    await page.until('window.__ended.some(t => t.includes("Fix the login bug"))', 10000); // read to its end
    await sleep(800);
    assert.match(await page.evaluate(LINE), /Fix the login bug/, 'the reply stays once read: the message waits for Next');
    assert.ok(!(await page.evaluate('window.__said.some(t => t.includes("nightly backup"))')), 'not read yet');
    assert.equal(await page.evaluate('window.__cancels'), cancels, 'the reply\'s voice was never cut');
    await page.key('Enter');
    await page.until(`${LINE}.includes("The nightly backup ran clean.")`, 10000);
    await page.until('window.__said.some(t => t.includes("nightly backup"))', 10000);
  });
});
