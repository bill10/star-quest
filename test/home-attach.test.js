// A message sent with an image, on Home in a real page: headless Chrome (test/chrome.js), the real server and the
// scripted Vega. No Claude usage.
// protects: your entry in the conversation showing what went with your words (a picture as a print with its name, linking to
//   the Backpack), right after the send (its name, Sending…), once the server has it, and after a reload; files alone, no
//   words, still making an entry
// fails_when: the entry is built from the words alone, the link never points at the Backpack, or a reload brings back the
//   words without the file
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, seededDir } from './demo.js';
import { CHROME, chrome } from './chrome.js';

// Your newest entry in the list: its words, and its files (name, link, a picture)
const MINE = `(() => { const el = [...document.querySelectorAll(".convo .said:not(.by)")].at(-1); return el && JSON.stringify({
  pending: el.matches(".pending"),
  text: [...el.querySelectorAll(".body > p:not(.re, .files)")].map(p => p.textContent).join(" "),
  names: el.querySelector(".body > p.files")?.textContent ?? "",
  files: [...el.querySelectorAll(".figs figure")].map(f => ({ name: f.querySelector(".nm").textContent, href: f.querySelector("a.fig").getAttribute("href"), img: !!f.querySelector("img") })),
}); })()`;
const PASTE = name => `(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
  c.getContext('2d').fillRect(0, 0, 40, 30);
  const dt = new DataTransfer();
  dt.items.add(new File([await new Promise(r => c.toBlob(r, 'image/png'))], ${JSON.stringify(name)}, { type: 'image/png' }));
  const i = document.querySelector('#say'); i.focus();
  i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
})()`;

test('your entry on Home shows the image you sent, with or without words: after the send and after a reload', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '3000';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    const url = `http://127.0.0.1:${app.port}/`;
    await page.open(url, { cookie: app.cookie });
    await page.until('document.querySelector(".convo .entries > li")');
    await page.evaluate(PASTE('login-error.png'));
    await page.until('document.querySelector(".picked .text")?.textContent === "login-error.png"');
    await page.type('Here is the error people see');
    await page.key('Enter');
    // The server has it: the thread's own entry, its picture from the Backpack
    await page.until(`(${MINE}) && !JSON.parse(${MINE}).pending && JSON.parse(${MINE}).files.length === 1`, 8000);
    const m = app.chat.messages().find(x => x.from === 'owner' && x.files);
    assert.ok(m, 'the thread keeps the file on your message');
    const href = `/backpack/${m.files[0].id}/login-error.png`;
    const mine = { pending: false, text: 'Here is the error people see', names: '', files: [{ name: 'login-error.png', href, img: true }] };
    assert.deepEqual(JSON.parse(await page.evaluate(MINE)), mine);
    assert.equal(await page.evaluate(`fetch(${JSON.stringify(href)}).then(r => r.status)`), 200, 'the link opens it');
    // A reload: the thread's copy brings the file back with the words
    await page.open(url, { cookie: app.cookie });
    await page.until(`(${MINE})?.includes(${JSON.stringify(href)})`, 5000);
    assert.deepEqual(JSON.parse(await page.evaluate(MINE)), mine);
    await page.until('document.querySelector(".live").hidden', 20000); // Vega has answered
    // Files alone, no words: still an entry of yours, with the file
    await page.evaluate(PASTE('screen.png'));
    await page.until('!!document.querySelector(".picked .text")');
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('Enter');
    await page.until(`(${MINE})?.includes("screen.png") && JSON.parse(${MINE}).files.length === 1`, 8000);
    const alone = JSON.parse(await page.evaluate(MINE));
    assert.equal(alone.text, '', 'no words: no line of names standing in for them');
    assert.equal(alone.files[0].name, 'screen.png');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
