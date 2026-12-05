// Vega's box on a desktop takes about the same share of the window, short or tall: headless Chrome (test/chrome.js), the real
// server and the scripted Vega ("long" gets about 250 words). A long message scrolls inside the box (12/4), so a taller window
// shows more of it, never a bigger Vega.
// protects: "the height of the dialogue box should be scaled with the page height. On a macbook laptop the height is about right
//   (half of the page), but on this desktop the height is too small and the character takes a lot of space" (user 11/23, a window
//   about 1260x1100)
// fails_when: the box is as tall in a tall window as in a short one, shorter than six lines in a short one, or so tall that the
//   plate's top reaches up over Vega's face
// seam=docs/mocks/mock.css .say .msg (its max-height from the window's)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, seededDir } from './demo.js';
import { CHROME, chrome } from './chrome.js';

// The message's height in lines of Vega's words, the plate's share of the window, and its top against the window
const BOX = `(() => {
  const c = document.querySelector('.say .msg'), plate = document.querySelector('.plate');
  const line = parseFloat(getComputedStyle(document.querySelector('.say .msg')).lineHeight);
  return { lines: c.clientHeight / line, share: plate.offsetHeight / innerHeight, top: plate.getBoundingClientRect().top / innerHeight };
})()`;

test('a long message\'s box grows with the window\'s height, six lines at the least, and keeps clear of Vega\'s face', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 800 });
    await page.until('document.querySelector(".say .msg:not(:empty)")');
    await page.evaluate('(i => { i.value = "long"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until('document.querySelector(".say .msg").textContent.startsWith("The answer differs")', 20000);
    const seen = {};
    for (const [w, h] of [[1440, 800], [1260, 1100], [1920, 1200], [1440, 600]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await new Promise(r => setTimeout(r, 300));
      seen[`${w}x${h}`] = await page.evaluate(BOX);
    }
    const laptop = seen['1440x800'], desk = seen['1260x1100'], big = seen['1920x1200'], low = seen['1440x600'];
    assert.ok(low.lines >= 5.9, `a short window keeps six lines at the least (${low.lines.toFixed(1)})`);
    assert.ok(desk.lines > laptop.lines + 2, `the user's 1260x1100 window shows more of the conversation (${desk.lines.toFixed(1)} vs ${laptop.lines.toFixed(1)})`);
    assert.ok(big.lines >= desk.lines, `a taller window, as much or more (${big.lines.toFixed(1)} vs ${desk.lines.toFixed(1)})`);
    for (const b of [desk, big]) assert.ok(Math.abs(b.share - laptop.share) < 0.08, `the plate takes about the laptop's share of the window (${b.share.toFixed(2)} vs ${laptop.share.toFixed(2)})`);
    for (const [k, b] of Object.entries(seen)) assert.ok(b.top > 0.4, `${k}: the plate's top stays below Vega's face (${b.top.toFixed(2)} down the window)`);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
