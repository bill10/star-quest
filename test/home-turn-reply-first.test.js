// A turn of yours that asks a question (notify_user) and then ends with its closing text: Home's box shows that reply
// first, and the question follows with Next, with its choices. A turn with a reply only shows the reply, with no Next.
// Headless Chrome (test/chrome.js), the real server and the scripted Vega ("ask": a question mid-turn, then the reply). No Claude usage.
// protects: the reply, often the longer answer, being on Home at all (12/04: the box showed only the question, the reply
//   was in the Log alone); the question still coming after it, once, with its choices, and still open for the Bulletin
// Also: Home opened after the turn ended shows the reply first too; while the turn runs, its question waits (on the Bulletin
// already) instead of showing and then being pushed back behind the reply, and a message sent meanwhile loses no reply.
// fails_when: the box shows the question over the reply (unread() merging the turn's question into the reply's group),
//   the question is lost or shown twice, or a reply-only turn grows a Next
// seam=public/home.js unread(): a reply ends its group; server/chat.js turnReply puts the reply a millisecond ahead of the
//   turn's open question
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
const NEXT = '!document.querySelector(".next").hidden && /Next/.test(document.querySelector(".next").textContent)';
const CHOICES = '[...document.querySelectorAll(".choices:not([hidden]) .choice strong")].filter(s => s.offsetParent).map(s => s.firstChild.textContent.trim()).join("|")';
const TYPING = 'document.body.classList.contains("typing")';
const REPLY = 'One thing needs you before it ships', QUESTION = 'Merge it?';

async function withHome(view, fn, stepMs = 400) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-replyfirst-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = String(stepMs);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, ...view });
    await page.until(`${LINE}.length > 0`, 20000);
    await fn(page, app);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}

for (const [name, view] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844, mobile: true }]]) {
  test(`a turn that asks a question and then replies: the reply first, the question on Next (${name})`, { skip: !CHROME && 'no Chrome to drive' }, () => withHome(view, async (page, app) => {
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('ask about the login fix');
    await page.key('Enter');
    await page.until(`${LINE}.includes(${JSON.stringify(REPLY)}) && ${NEXT} && !${TYPING}`, 30000);
    assert.ok(!(await page.evaluate(`${LINE}.includes(${JSON.stringify(QUESTION)})`)), 'the reply\'s words, not the question\'s');
    assert.equal(await page.evaluate(CHOICES), '', 'no choices under the reply');
    await sleep(600); // a control that just appeared ignores a press for a moment
    await page.key('Enter');
    await page.until(`${LINE}.includes(${JSON.stringify(QUESTION)}) && !${TYPING}`, 15000);
    await page.until(`${CHOICES} === "Merge it|Show me first"`, 10000);
    assert.equal(await page.evaluate(NEXT), false, 'the question is the last page: no Next beside its choices');
    const vega = app.chat.messages().filter(m => m.from === 'billion');
    assert.equal(vega.filter(m => m.text.includes(REPLY)).length, 1, 'the reply once in the thread');
    assert.equal(vega.filter(m => m.q).length, 1, 'the question once');
    assert.equal(vega.find(m => m.q).q.status, 'open', 'still open, for the Bulletin');
    // A choice answers it, and the box moves on to Vega's answer
    await sleep(600);
    await page.evaluate('[...document.querySelectorAll(".choices .choice")].find(b => b.textContent.includes("Merge it")).click()');
    await page.until(`${LINE}.includes("Merge it: done")`, 20000);
  }));
}

test('a turn with a reply only: the reply, with no Next', { skip: !CHROME && 'no Chrome to drive' }, () => withHome({ width: 1440, height: 900 }, async page => {
  await page.evaluate('document.querySelector("#say").focus()');
  await page.type('what changed in the login fix');
  await page.key('Enter');
  await page.until(`${LINE}.includes("Nothing has shipped while you were waiting") && !${TYPING}`, 30000);
  await sleep(1000);
  assert.equal(await page.evaluate(NEXT), false, 'nothing waits behind it');
  assert.equal(await page.evaluate(CHOICES), '');
}));


test('opened after the turn ended: the reply first, the question on Next', { skip: !CHROME && 'no Chrome to drive' }, () => withHome({ width: 1440, height: 900 }, async (page, app) => {
  app.chat.userSays('ask about the login fix');
  for (let i = 0; i < 300 && !(app.chat.messages().some(m => m.text.includes(REPLY)) && !app.chat.status().working); i++) await sleep(100);
  await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
  await page.until(`${LINE}.includes(${JSON.stringify(REPLY)}) && ${NEXT}`, 15000);
  await sleep(600);
  await page.key('Enter');
  await page.until(`${LINE}.includes(${JSON.stringify(QUESTION)})`, 10000);
  await page.until(`${CHOICES} === "Merge it|Show me first"`, 10000);
}));

test('while the turn runs its question waits; a message sent meanwhile still gets the reply shown', { skip: !CHROME && 'no Chrome to drive' }, () => withHome({ width: 1440, height: 900 }, async (page, app) => {
  await page.evaluate('document.querySelector("#say").focus()');
  await page.type('ask about the login fix');
  await page.key('Enter');
  for (let i = 0; i < 200 && !app.chat.messages().some(m => m.q); i++) await sleep(50);
  assert.ok(app.chat.messages().some(m => m.q), 'the question is in the thread');
  await sleep(800);
  assert.ok(!(await page.evaluate(`${LINE}.includes(${JSON.stringify(QUESTION)})`)), 'not in the box while the turn runs');
  await page.evaluate('document.querySelector("#say").focus()');
  await page.type('also check the tests');
  await page.key('Enter');
  await page.until(`${LINE}.includes(${JSON.stringify(REPLY)})`, 20000);
}, 4000));
