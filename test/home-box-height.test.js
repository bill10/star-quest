// Vega's box on a desktop takes the same share of the window, short or tall: headless Chrome (test/chrome.js), the real server
// and the scripted Vega ("long" gets about 250 words: three paragraphs and a list, five pages in a laptop-size box).
// protects: "the height of the dialogue box should be scaled with the page height. On a macbook laptop the height is about right
//   (half of the page), but on this desktop the height is too small and the character takes a lot of space" (user 11/23, a window
//   about 1260x1100: five rows of text under a Vega filling the top 70%, so a reply came in many small pages)
// cause: on a desktop the box's text area was a fixed five rows (mock.css .say.page --rows: 5), whatever the window's height
// fails_when: on a desktop the box shows as many rows in a tall window as in a short one, fewer than five in a short one, part of a
//   row at its foot, or so many that its top reaches up over Vega's face; or a window resized while a page waits keeps the old pages
// seam=docs/mocks/mock.css [data-view="home"] .say.page (rows from the window's height), public/home.js speak() (paged again on a resize)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINE = 'document.querySelector(".line")';
const TYPING = 'document.body.classList.contains("typing")';
const HINT = '(b => b.hidden ? "" : b.querySelector(".pg").textContent)(document.querySelector(".next"))';
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;
// The box as it stands: its text area in rows of the line's height, the plate's share of the window, and its top against the window
const BOX = `(() => {
  const say = document.querySelector('.say'), cs = getComputedStyle(say), dlg = document.querySelector('.plate'); // the plate: your box stands over it, over the reply to it (11/23)
  const rows = (say.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(getComputedStyle(${LINE}).lineHeight);
  return { rows, share: dlg.offsetHeight / innerHeight, top: dlg.getBoundingClientRect().top / innerHeight, hint: ${HINT}, text: (${LINE}.querySelector(':scope > .vh') ?? ${LINE}).textContent }; // the screen reader's copy while it types
})()`;

async function home(fn, { width, height }) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-box-height-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width, height });
    await page.until(`${LINE}.textContent.length > 0 && (finishLine?.(), true) && !${TYPING}`, 20000);
    await page.evaluate(SEND('long'));
    await page.until(`!${LINE}.matches(".status") && ${LINE}.textContent.length > 40`, 30000);
    await page.until(`(finishLine?.(), !${TYPING} && ${HINT} !== "")`, 20000); // the first page of the reply, typed out
    await sleep(400);
    await fn(page);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}
const whole = n => Math.abs(n - Math.round(n)) < 0.05;
const box = { width: 1440, height: 800 }; // a MacBook's window: five rows, as before

test('the box grows with the window\'s height in whole rows, five at the least, and keeps clear of Vega\'s face', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const seen = {};
  for (const [w, h] of [[1440, 800], [1260, 1100], [1920, 1200], [1440, 600]]) await home(async page => { seen[`${w}x${h}`] = await page.evaluate(BOX); }, { width: w, height: h });
  const laptop = seen['1440x800'], desk = seen['1260x1100'], big = seen['1920x1200'], low = seen['1440x600'];
  for (const [k, b] of Object.entries(seen)) assert.ok(whole(b.rows), `${k}: the box shows whole rows (${b.rows.toFixed(2)})`);
  assert.equal(Math.round(laptop.rows), 5, 'a laptop window keeps today\'s five rows');
  assert.equal(Math.round(low.rows), 5, 'a short window never goes below five rows');
  assert.ok(desk.rows >= 8, `the user's 1260x1100 window gets more rows (${desk.rows.toFixed(1)})`);
  assert.ok(big.rows >= desk.rows, `a taller window, as many rows or more (${big.rows.toFixed(1)} vs ${desk.rows.toFixed(1)})`);
  for (const b of [desk, big]) assert.ok(Math.abs(b.share - laptop.share) < 0.05, `the plate takes about the laptop's share of the window (${b.share.toFixed(2)} vs ${laptop.share.toFixed(2)})`);
  for (const b of [laptop, desk, big]) assert.ok(b.top > 0.55, `the plate's top stays below Vega's face (${b.top.toFixed(2)} down the window)`);
  assert.ok(+desk.hint.split('/')[1] < +laptop.hint.split('/')[1], `a taller box, fewer pages (${desk.hint} vs ${laptop.hint})`);
});

test('a window made taller while a page waits pages the reply again to the taller box, from where you were', { skip: !CHROME && 'no Chrome to drive' }, () => home(async page => {
  const before = await page.evaluate(BOX);
  assert.equal(before.hint, '1/5');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1260, height: 1100, deviceScaleFactor: 1, mobile: false });
  await page.until(`${HINT} !== ${JSON.stringify(before.hint)}`, 5000);
  const after = await page.evaluate(BOX);
  assert.ok(after.rows >= 8, `the box grew (${after.rows.toFixed(1)} rows)`);
  assert.match(after.hint, /^1\/[23]$/, `fewer pages, still on the first (${after.hint})`);
  assert.ok(after.text.startsWith(before.text.slice(0, 60)), 'the page shown starts where the old one did');
  assert.ok(after.text.length > before.text.length, 'and holds more of the reply');
  assert.ok(await page.evaluate(`${LINE}.scrollHeight <= ${LINE}.clientHeight + 1`), 'and it fits the box, nothing scrolled out of sight');
}, box));
