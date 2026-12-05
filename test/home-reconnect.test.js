// Home over a connection that dies, and across the reload an update brings: headless Chrome (test/chrome.js), the
// real server and the scripted Vega. No Claude usage.
// protects: files picked on Home and not sent coming back as chips after a reload (as the typed draft does), and
//   gone once sent; a send the connection dropped going again by itself once the connection is back, taken once,
//   and the input clearing
// fails_when: picked files live only in page memory, or a send on a dead link hangs at "Sending" or needs the
//   user to press Enter again
// seam=IndexedDB holds the picked files (sq.home / files / picked); test/dead-link.js's proxy makes the link half-dead
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { proxy } from './dead-link.js';

const LINE = 'document.querySelector(".convo").textContent'; // the conversation
const CHIPS = 'JSON.stringify([...document.querySelectorAll(".picked .text")].map(e => e.textContent))';
const PICK = (name, body) => `(() => {
  const dt = new DataTransfer();
  dt.items.add(new File([${JSON.stringify(body)}], ${JSON.stringify(name)}, { type: 'text/plain' }));
  const i = document.querySelector('#say'); i.focus();
  i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
})()`;

test('files picked on Home and not sent are back as chips after a reload; once sent they are gone', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-picked-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  try {
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    await page.evaluate(PICK('notes.txt', 'the first file'));
    await page.evaluate(PICK('log.txt', 'the second one'));
    await page.until(`${CHIPS} === '["notes.txt","log.txt"]'`);
    await page.type('with these');
    // kept: in IndexedDB before the reload
    await page.until(`new Promise(ok => { const r = indexedDB.open('sq.home'); r.onsuccess = () => { const g = r.result.transaction('files').objectStore('files').get('picked'); g.onsuccess = () => { ok(g.result?.length === 2); r.result.close(); }; }; r.onerror = () => ok(false); })`);

    await page.open(home, { cookie: app.cookie }); // the reload a Settings Update brings
    await page.until(`${LINE}.length > 0`);
    await page.until(`${CHIPS} === '["notes.txt","log.txt"]'`, 5000);
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'with these', 'the draft too');

    // Sent: the files go with the words, whole, and are not picked again on the next load
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('Enter');
    await page.until(`${CHIPS} === '[]'`);
    const sent = () => app.chat.messages().find(m => m.from === 'owner' && m.text === 'with these');
    for (let i = 0; i < 100 && !sent(); i++) await new Promise(r => setTimeout(r, 50));
    assert.deepEqual(sent()?.files.map(f => [f.name, f.size]), [['notes.txt', 14], ['log.txt', 14]]);
    await new Promise(r => setTimeout(r, 300));
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await page.evaluate(CHIPS), '[]', 'a sent file does not come back');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a send the connection dropped goes again by itself once it is back, and is in the thread once', { skip: !CHROME && 'no Chrome to drive', timeout: 90_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-resend-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '3000';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const p = await proxy(app.port);
  const page = await chrome();
  const home = `http://127.0.0.1:${p.port}/`;
  try {
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    p.freeze({ toServer: false, toClient: true }); // the server hears the send; its answer never comes back
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('Said into a dead link');
    await page.key('Enter');
    // No chat-sent within the send timeout (public/billion.js SEND_MS): dropped, the words back on the input, then
    // the reconnect sends it once more by itself and the input clears
    await page.until('document.querySelector(".oops").textContent.includes("goes again")', 30_000);
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'Said into a dead link');
    await page.until('document.querySelector("#say").value === ""', 10_000);
    assert.ok(p.links.length >= 2, 'a new socket');
    await new Promise(r => setTimeout(r, 1000));
    assert.equal(app.chat.messages().filter(m => m.from === 'owner' && m.text === 'Said into a dead link').length, 1, 'in the thread once');
  } finally { await page.close(); await p.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
