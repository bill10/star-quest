// Tapping Vega's box on a phone, in a real page: headless Chrome (test/chrome.js) with touch emulation, real touches
// (Input.dispatchTouchEvent) and a real touch scroll (Input.synthesizeScrollGesture), the real server and the scripted
// Vega ("long" gets ~260 words). No Claude usage, no sound.
// protects: on a phone the whole reply box is the tap target (11/18: "I have to tap on that button exactly to advance
//   while I thought I just need to tap on the reply box"): a tap finishes the line typing in, else moves on to the reply
//   waiting (Next); scrolling, not tapping, reveals the rest of a long reply, and a scroll never moves on; a link in the
//   box still opens; the hint is a 44px target, quiet while words remain below and clear at the reply's end; on a
//   desktop a click on the box still moves on
// fails_when: a tap on the box's text does nothing, a drag-scroll skips to the next reply, a tap on a link advances
//   instead of opening it, the hint is smaller than 44px, or a phone's tap scrolls a slice instead of moving on
// seam=public/home.js: the pointer handlers on .say, step() and forth()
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
const PHONE = { width: 390, height: 844, mobile: true };
// A point on the box's own text (its first line, away from the hint and any link), in CSS pixels
const ON_TEXT = `(() => { const r = document.querySelector('.line').getBoundingClientRect(); return { x: r.left + 12, y: r.top + 10 }; })()`;

async function withPage(view, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-tap-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '300';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    if (view.mobile) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, ...view });
    await page.until(`${LINE}.length > 0 && !${TYPING}`, 20000);
    const tap = async ({ x, y }) => {
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await sleep(40);
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(150);
    };
    await fn(page, tap);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}
// A long reply, and a second message queued behind it: the box holds the long one, with Next once the second is answered
async function longThenQueued(page, first = 'long') {
  await page.evaluate(SEND(first));
  await sleep(150);
  await page.evaluate(SEND('Alpha one'));
  await page.until('[...document.querySelectorAll("#log .entries .by .body")].some(b => b.textContent.includes("Alpha one"))', 30000);
  await page.until(`(finishLine?.(), !${TYPING} && ${HINT} === "Next")`, 30000); // the rest of the line at once (as a tap does)
  await sleep(500); // a Next that just appeared ignores a press meant for what was there before
}

test('phone: a tap anywhere on the box finishes the line typing in', { skip: !CHROME && 'no Chrome to drive' }, () => withPage(PHONE, async (page, tap) => {
  await page.evaluate(SEND('long'));
  await page.until(`${LINE}.includes("The answer differs") && ${TYPING}`, 20000);
  await sleep(300);
  assert.equal(await page.evaluate(TYPING), true, 'still typing when tapped (260 words take seconds)');
  await tap(await page.evaluate(ON_TEXT));
  await page.until(`!${TYPING}`, 1000);
  assert.match(await page.evaluate(LINE), /a click turns it on or off\.$/, 'the whole reply is in, and the box stays on it');
}));

test('phone: scrolling reveals a long reply and never moves on; a tap on the box then goes to the next reply', { skip: !CHROME && 'no Chrome to drive' }, () => withPage(PHONE, async (page, tap) => {
  await longThenQueued(page);
  const hint = await page.evaluate('(r => ({ w: r.width, h: r.height }))(document.querySelector(".next").getBoundingClientRect())');
  assert.ok(hint.w >= 44 && hint.h >= 44, `the hint is a 44px target: ${hint.w}×${hint.h}`);
  assert.equal(await page.evaluate('document.querySelector(".next").classList.contains("early")'), true, 'words below: Next is there, but quiet');
  // A finger drags the reply up: it scrolls, and the box stays on it
  const r = await page.evaluate('(r => ({ x: r.left + r.width / 2, y: r.top + r.height * 0.75 }))(document.querySelector(".line").getBoundingClientRect())');
  await page.send('Input.synthesizeScrollGesture', { x: Math.round(r.x), y: Math.round(r.y), yDistance: -250, gestureSourceType: 'touch', speed: 1200 });
  await sleep(600);
  assert.ok(await page.evaluate('document.querySelector(".line").scrollTop') > 50, 'the drag scrolled the reply');
  assert.ok((await page.evaluate(LINE)).includes('The answer differs'), 'a scroll never moves on');
  // Scrolled to its end: Next shows at full strength
  await page.send('Input.synthesizeScrollGesture', { x: Math.round(r.x), y: Math.round(r.y), yDistance: -2000, gestureSourceType: 'touch', speed: 4000 });
  await page.until('!document.querySelector(".line").classList.contains("below")', 5000);
  await sleep(400); // the glide is over
  assert.equal(await page.evaluate('document.querySelector(".next").classList.contains("early")'), false, 'at the end of the reply, Next is clear');
  assert.ok((await page.evaluate(LINE)).includes('The answer differs'), 'still on the long reply');
  // A tap on the reply's text: on to the reply waiting
  await tap(await page.evaluate(ON_TEXT));
  await page.until(`${LINE}.includes("Alpha one")`, 5000);
}));

test('phone: a tap on a link in the box opens it and does not move on', { skip: !CHROME && 'no Chrome to drive' }, () => withPage(PHONE, async (page, tap) => {
  await longThenQueued(page, 'See https://example.com/a.');
  await page.evaluate('window.__opened = []; document.addEventListener("click", e => { const a = e.target.closest("a"); if (a) { window.__opened.push(a.href); e.preventDefault(); } })');
  const at = await page.evaluate('(r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))(document.querySelector(".line a").getBoundingClientRect())');
  await tap(at);
  await page.until('window.__opened.length > 0', 3000);
  assert.deepEqual(await page.evaluate('window.__opened'), ['https://example.com/a'], 'the link got its tap');
  await sleep(300);
  assert.ok((await page.evaluate(LINE)).includes('example.com'), 'the box stays on the reply with the link');
  assert.equal(await page.evaluate(HINT), 'Next');
}));

test('desktop: a click on the box still moves on to the reply waiting', { skip: !CHROME && 'no Chrome to drive' }, () => withPage({ width: 1440, height: 900 }, async page => {
  await longThenQueued(page, 'Bravo two');
  const { x, y } = await page.evaluate(ON_TEXT);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await page.until(`${LINE}.includes("Alpha one")`, 5000);
}));
