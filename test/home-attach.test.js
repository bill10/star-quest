// A message sent with an image, on Home in a real page: headless Chrome (test/chrome.js), the real server and the
// scripted Vega. No Claude usage.
// protects: your box showing what went with your words (clip, name, a small picture for an image), right after the send,
//   while it is pinned over Vega's box, after a reload, and over Vega's reply to it (11/23); files alone, no words, still making a box
// fails_when: the box is built from the words alone (the attachment shown as a chip, then gone once sent), the link
//   never points at the Backpack, or a reload brings back the words without the file
// seam=FAKE_STEP_MS slows the scripted Vega's reply so the box stays pinned to look at
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

const BOX = `(() => { const el = [...document.querySelectorAll(".yours .you:not(.leaving)")].at(-1); return el && JSON.stringify({
  text: el.querySelector("p").textContent,
  files: [...el.querySelectorAll(".att .file")].map(a => ({ name: a.querySelector(".nm").textContent, href: a.getAttribute("href"), thumb: !!a.querySelector("img.thumb")?.src })),
}); })()`;
const PASTE = name => `(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
  c.getContext('2d').fillRect(0, 0, 40, 30);
  const dt = new DataTransfer();
  dt.items.add(new File([await new Promise(r => c.toBlob(r, 'image/png'))], ${JSON.stringify(name)}, { type: 'image/png' }));
  const i = document.querySelector('#say'); i.focus();
  i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
})()`;

test('your box on Home shows the image you sent with your words: after the send, while pinned, after a reload', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-attach-'));
  const was = { FAKE_STEP_MS: process.env.FAKE_STEP_MS, FAKE_STEPS: process.env.FAKE_STEPS };
  Object.assign(process.env, { FAKE_STEP_MS: '4000', FAKE_STEPS: 'Reading the login code|Running the tests' }); // two 4s steps: your message stays pinned
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line")?.textContent.length > 0');
    await page.evaluate(PASTE('login-error.png'));
    await page.until('document.querySelector(".picked .text")?.textContent === "login-error.png"');
    await page.type('Here is the error people see');
    await page.key('Enter');
    // Right after the send: the words and the file, its picture from the page's own copy
    await page.until(`${BOX}?.includes("login-error.png")`, 3000);
    let box = JSON.parse(await page.evaluate(BOX));
    assert.equal(box.text, 'Here is the error people see');
    assert.equal(box.files.length, 1);
    assert.equal(box.files[0].name, 'login-error.png');
    assert.ok(box.files[0].thumb, 'an image shows small');
    // Pinned while Vega works: the file is in the Backpack now, and the box links to it
    await page.until('document.body.matches(":has(.scene.busy)") || /^(Reading the login code|Running the tests)…$/.test(document.querySelector(".line.status")?.textContent)', 8000); // a step of the work
    const m = app.chat.messages().find(x => x.from === 'owner' && x.files);
    assert.ok(m, 'the thread keeps the file on your message');
    const href = `/backpack/${m.files[0].id}/login-error.png`;
    await page.until(`${BOX}?.includes(${JSON.stringify(href)})`, 3000);
    box = JSON.parse(await page.evaluate(BOX));
    assert.deepEqual(box, { text: 'Here is the error people see', files: [{ name: 'login-error.png', href, thumb: true }] });
    assert.equal(await page.evaluate(`fetch(${JSON.stringify(href)}).then(r => r.status)`), 200, 'the link opens it');
    // A reload while Vega is still on it: the thread's copy brings the file back with the words
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${BOX}?.includes(${JSON.stringify(href)})`, 5000);
    assert.deepEqual(JSON.parse(await page.evaluate(BOX)), box);
    // Vega answers: your box, files and all, stands over the reply to it (11/23: the conversation scrolls up, yours stays)
    await page.until('!document.querySelector(".line").matches(".status") && document.querySelector(".line").textContent.includes("Here is the error people see")', 20000);
    await sleep(800);
    assert.deepEqual(JSON.parse(await page.evaluate(BOX)), box);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('an image sent with no words still makes your box on Home', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-attach-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '6000';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line")?.textContent.length > 0');
    await page.evaluate(PASTE('screen.png'));
    await page.until('!!document.querySelector(".picked .text")');
    await page.key('Enter');
    await page.until(`${BOX}?.includes("screen.png")`, 3000);
    const box = JSON.parse(await page.evaluate(BOX));
    assert.equal(box.text, '', 'no words: no line of names standing in for them');
    assert.equal(box.files[0].name, 'screen.png');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".yours .you p")).display'), 'none');
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${BOX}?.includes("/backpack/")`, 5000);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
