// Dropping files on Home, in a real page: headless Chrome (test/chrome.js), the real server and the scripted Vega.
// protects: 11/18 "I cannot drop a pdf onto the input box - it will open the pdf in a new tab": a file dropped anywhere
//   on Home becomes a chip and the page stays; the form shows a drop target while files are over it; text dragged into
//   the input still inserts as text
// fails_when: a dropped PDF navigates away or makes no chip, the drop target stays after the drop, or a text drop is swallowed
// seam=public/home.js: the dragenter/dragover/drop handlers beside pick()
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const DROP = (target, fill) => `(() => {
  const dt = new DataTransfer(); ${fill}
  const t = ${target};
  const ev = type => { const e = new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }); t.dispatchEvent(e); return e; };
  const enter = ev('dragenter'), over = ev('dragover');
  const shown = document.querySelector('form.reply').classList.contains('dropping');
  const drop = ev('drop');
  return { shown, prevented: over.defaultPrevented && drop.defaultPrevented, after: document.querySelector('form.reply').classList.contains('dropping') };
})()`;
const PDF = `dt.items.add(new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' }));`;

test('a dropped PDF becomes a chip and the page stays', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-drop-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector("#say") && document.querySelector(".line").textContent.length > 0', 20000);
    const here = await page.evaluate('location.href');
    // Missing the input entirely (the page's body) still attaches, and shows then clears the target
    const r = await page.evaluate(DROP('document.body', PDF));
    assert.deepEqual(r, { shown: true, prevented: true, after: false });
    await page.until('document.querySelectorAll(".picked .memo").length === 1');
    assert.match(await page.evaluate('document.querySelector(".picked .memo .text").textContent'), /report\.pdf/);
    assert.equal(await page.evaluate('location.href'), here);
    // Onto the input too
    await page.evaluate(DROP('document.querySelector("#say")', `dt.items.add(new File(['x'], 'b.txt', { type: 'text/plain' }));`));
    await page.until('document.querySelectorAll(".picked .memo").length === 2');
    // Text into the input is left to the browser: not prevented, no target, no chip
    const t = await page.evaluate(`(() => {
      const dt = new DataTransfer(); dt.setData('text/plain', 'hello');
      const i = document.querySelector('#say');
      const e = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }); i.dispatchEvent(e);
      const d = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }); i.dispatchEvent(d);
      return { prevented: e.defaultPrevented || d.defaultPrevented, shown: document.querySelector('form.reply').classList.contains('dropping'), chips: document.querySelectorAll('.picked .memo').length };
    })()`);
    assert.deepEqual(t, { prevented: false, shown: false, chips: 2 });
    // The browser's own text insertion, as a real drop of text does
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('hi');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'hi');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
