// Billion stands behind the box on a phone, on Home in a real page: headless Chrome (test/chrome.js), the real server and
// the scripted Billion ("note" is a title and a five-line paragraph, just past the box's five rows; "long" fills it).
// protects: Billion's art ends in a cut at the waist, so its foot always sits behind the box's top edge, at every phone
//   height and box height (a short reply, a note just past five lines, a long one, a page the keyboard has shortened), and
//   the name plate never covers his face (11/19: a title and five lines put the phone in its long-reply layout, which
//   shrinks him to a head over a box grown to the menu, but the box stayed low and he floated over it, his cut in view)
// fails_when: the portrait's bottom edge lands above the plate's top edge, or his face (the top quarter of the art) goes under the plate
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = 'document.querySelector(".line").textContent';
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;
const SHOWN = { 'fix the login': 'Nothing has shipped', note: 'Ask the vendor', long: 'The answer differs' };
// The pose on show (the others are there at opacity 0), and the plate's top edge and its name tag, in CSS pixels
const LAYOUT = `(() => {
  const p = [...document.querySelectorAll('.portrait')].find(i => getComputedStyle(i).opacity !== '0').getBoundingClientRect();
  const r = s => document.querySelector(s).getBoundingClientRect();
  return { top: p.top, bottom: p.bottom, h: p.height, plate: r('.plate').top, tag: r('.tag').top, long: document.querySelector('.room').classList.contains('long') };
})()`;
// iPhone SE, 12/13/14, 15/16 Pro Max-ish and the user's (402x874), a 360x740 Android, and 402x520: the page a keyboard leaves
// in a browser that shrinks it (iOS Safari lays the keyboard over the page instead, so that's the 874 case again)
const SIZES = [[375, 667], [360, 740], [390, 844], [402, 874], [430, 932], [402, 520]];
const settle = page => page.until(`(() => { const a = ${LAYOUT}; return new Promise(ok => setTimeout(() => { const b = ${LAYOUT}; ok(a.top === b.top && a.h === b.h && a.plate === b.plate); }, 150)); })()`, 5000);

for (const text of ['fix the login', 'note', 'long']) {
  test(`on a phone, Billion's art ends behind the box after "${text}", at every height`, { skip: !CHROME && 'no Chrome to drive' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-floor-'));
    const step = process.env.FAKE_STEP_MS;
    process.env.FAKE_STEP_MS = '200';
    const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
    if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
    const page = await chrome();
    try {
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('sq.read', '0')" });
      await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
      await page.until(`${LINE}.length > 0`, 20000);
      await page.evaluate(SEND(text));
      await page.until(`!document.querySelector(".line").matches(".status") && ${LINE}.includes(${JSON.stringify(SHOWN[text])})`, 20000);
      await page.evaluate('finishLine?.()');
      await page.until('!document.body.classList.contains("typing")', 10000);
      for (const [width, height] of SIZES) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
        await settle(page);
        const l = await page.evaluate(LAYOUT), at = `${width}x${height}${l.long ? ' (long layout)' : ''}`;
        assert.ok(l.bottom >= l.plate + 8, `${at}: the art's bottom edge (${l.bottom}) is behind the box, below its top edge (${l.plate})`);
        assert.ok(l.top + .25 * l.h < l.tag, `${at}: his face (to ${l.top + .25 * l.h}) is above the name plate (${l.tag})`);
        if (text === 'note' && height >= 740) assert.ok(l.long, `${at}: the note is past five rows, so the room is in its long layout (the 11/19 case)`);
      }
    } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
  });
}
