// Home's box is the conversation (12/4: "Make it simple, just show what the logs show"): every message the thread holds, in
// the server's order, newest at the bottom, in a list that scrolls. Headless Chrome (test/chrome.js), the real server and
// the scripted Vega (test/fake-billion.js). No Claude usage.
// protects: a message and its reply both in the list, in order; a turn that asks a question and then replies showing both,
//   the question first, with its choices in its entry that answer it; the list keeping to the bottom as messages come, and a
//   background line arriving while you have scrolled up to read leaving you where you are, with "1 new message" taking you
//   down; the list's entries being exactly the Log's (logRows), so a reply can't be in the thread and missing from Home
// fails_when: the reply to an asking turn is hidden or comes before its question, a message is missing or out of order, the
//   choices don't answer, a new line scrolls you away from what you are reading, or no control says new messages came
// seam=FAKE_STEP_MS keeps the scripted turns short
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, seededDir } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { logRows } from '../public/billion.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// What the list shows, top to bottom: who and the first words of each entry
const SHOWN = '[...document.querySelectorAll(".convo .entries > li[data-id]")].map(li => li.dataset.id)';
const TEXTS = '[...document.querySelectorAll(".convo .entries > li")].map(li => li.querySelector(".body").textContent.trim().slice(0, 40))';

test('Home shows the Log: a reply, a question and the reply its turn ended with, in order; choices answer; scrolled up stays put', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '400';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const same = async () => assert.deepEqual(await page.evaluate(SHOWN), logRows(app.chat.messages()).map(m => m.id), 'the list is the Log: the same entries in the same order');
  const say = text => page.evaluate(`(() => { const i = document.querySelector('#say'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); document.querySelector('form.reply').requestSubmit(); })()`);
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${SHOWN}.length === 2`);
    await same();

    // A message, then its reply: both, in order, the live line saying On it… meanwhile and gone after
    await say('Is the nightly build green?');
    await page.until('document.querySelector(".convo .pending") || [...document.querySelectorAll(".convo .said:not(.by)")].some(li => li.textContent.includes("nightly build"))');
    await page.until('!document.querySelector(".live").hidden');
    await page.until(`${TEXTS}.at(-1).startsWith("Done. About")`, 15000);
    await page.until('document.querySelector(".live").hidden');
    assert.match((await page.evaluate(TEXTS)).at(-2), /^Is the nightly build green\?/);
    await same();

    // A turn that asks a question and ends with a reply: the question, then the reply, both shown
    await page.evaluate('document.querySelector("#say").focus()'); // the cursor in the empty input when the question comes
    await say('ask about the merge');
    await page.until(`${TEXTS}.at(-1).startsWith("Done. One thing needs you")`, 15000);
    const texts = await page.evaluate(TEXTS);
    assert.match(texts.at(-2), /^Done, and it was the expired session/, 'the question, right before the reply');
    assert.match(texts.at(-3), /^ask about the merge/);
    await same();
    const choices = await page.evaluate('[...document.querySelectorAll(".convo .picks.keyed .pick strong")].map(s => s.textContent)');
    assert.deepEqual(choices, ['Merge it', 'Show me first'], 'the choices, in the question\'s entry, the recommended one first');
    assert.equal(await page.evaluate('document.querySelector(".convo .picks.keyed .pick.rec strong").textContent'), 'Merge it');
    assert.equal(await page.evaluate('document.querySelector(".convo .entries > li:last-child .picks")'), null, 'no choices on the reply');
    // The question took the keys from the empty input; a letter goes back to the input, typed there, and never to the menu's keys
    await page.until('document.activeElement?.matches(".picks.keyed")', 5000);
    await page.key('p');
    assert.equal(await page.evaluate('document.activeElement.id + "|" + document.querySelector("#say").value + "|" + location.pathname'), 'say|p|/', 'P typed into the input, not the Party page');
    await page.evaluate('(i => { i.value = ""; i.dispatchEvent(new Event("input")); })(document.querySelector("#say"))');
    // Reply in your own words changes the entry's controls only: the entry itself (its words) is not built again
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.evaluate('window.__q = document.querySelector(".convo .picks.keyed").closest("li"); document.querySelector(".convo .picks.keyed .own").click()');
    await page.until('document.querySelector(".convo .picks.keyed .own")?.getAttribute("aria-pressed") === "true"', 5000);
    assert.equal(await page.evaluate('document.querySelector(".convo .picks.keyed").closest("li") === window.__q'), true, 'the same entry, its controls swapped');
    await sleep(500);
    await page.evaluate('document.querySelector(".convo .picks.keyed .own").click()');
    await page.until('document.querySelector(".convo .picks.keyed .own")?.getAttribute("aria-pressed") === "false"', 5000);
    await page.evaluate('document.activeElement?.blur()');
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('1');
    await page.until(`${TEXTS}.at(-1).startsWith("Merge it: done")`, 15000);
    assert.equal(await page.evaluate('document.querySelector(".convo .picks.keyed")'), null, 'answered: its choices go');
    assert.ok((await page.evaluate(TEXTS)).some(t => t.startsWith('Merge it')), 'your answer is in the list');
    await same();

    // A long reply: the list scrolls, kept at its newest
    await say('long');
    await page.until(`${TEXTS}.at(-1).startsWith("The answer differs")`, 15000);
    await page.until('(c => c.scrollHeight > c.clientHeight && c.scrollHeight - c.scrollTop - c.clientHeight < 24)(document.querySelector(".convo"))');

    // Scrolled up to read: a background line comes, the list stays where you are, and the jump control says so
    await page.evaluate('document.querySelector(".convo").scrollTop = 0');
    await sleep(300);
    await mcp('tell_user', { text: 'While you read: the weekly backup finished.' });
    await page.until('!document.querySelector(".jump").hidden', 8000);
    assert.equal(await page.evaluate('document.querySelector(".jump span").textContent'), '1 new message');
    assert.equal(await page.evaluate('document.querySelector(".convo").scrollTop'), 0, 'you stay where you were reading');
    assert.match((await page.evaluate(TEXTS)).at(-1), /^While you read: the weekly backup/, 'it is in the list, at the bottom');
    await page.evaluate('document.querySelector(".jump").click()');
    await page.until('document.querySelector(".jump").hidden && (c => c.scrollHeight - c.scrollTop - c.clientHeight < 24)(document.querySelector(".convo"))');
    await same();

    // A reload: the same list, opened at the newest
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${SHOWN}.length === ${logRows(app.chat.messages()).length}`);
    await same();
    await page.until('(c => c.scrollHeight - c.scrollTop - c.clientHeight < 24)(document.querySelector(".convo"))');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
