// You answer Vega's line at once, while its turn is still winding down after a tell_user it said mid-turn (its reply
// comes as the turn's closing text since 11/22, server/turns.js; a tell_user before it is an earlier part): your message
// queues, and the reply to it shows in the box, not behind the one you answered.
// Headless Chrome (test/chrome.js), the real server and the scripted Vega (FAKE_TAIL_MS). No Claude usage.
// protects: a send queued while the box shows Vega's latest reply moves on from that reply (11/18: the read-aloud
//   test timed out on and off because the second reply waited behind the first)
// fails_when: the box keeps reply 1, with Next, once reply 2 has come
// seam=public/home.js: the send's moveOn(true) acks the line in the box when Vega is busy
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = 'document.querySelector(".line").textContent';
const STATUS = 'document.querySelector(".line").matches(".status")';
const env = { FAKE_STEP_MS: '300', FAKE_TAIL_MS: '4000' };

test('a reply sent while Billion\'s turn winds down gets its answer in the box, not behind the reply it answered', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-tail-'));
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0 && !document.body.classList.contains("typing")`, 20000);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('tell me when it is fixed');
    await page.key('Enter');
    await page.until(`${LINE}.includes("Said twice, shown once.") && !${STATUS}`, 20000);
    assert.equal(app.billion.working, true, 'Vega\'s turn is still winding down');
    await page.type('Second: rename the tab');
    await page.key('Enter');
    await page.until(`${LINE}.includes("Second: rename the tab") && !${STATUS}`, 20000);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
