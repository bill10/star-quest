// An email draft on Home, edited, then the user types a message instead of Send or Not now: headless Chrome
// (test/chrome.js), the real server and the scripted Vega, the draft shown through /mcp. No Claude usage.
// protects: the 11/19 bug: words typed from Home's box while a draft holds the user's edits carry the edited text to
//   Vega ("Q1: <words> (draft r-7), with your edits:" and the text under it), and the draft stays open with its
//   choices and the user's text in its editor, after Vega's tell_user answering them (11/20) and across a reload too
// fails_when: the edits are dropped, the draft's choices vanish (the question closed), or the editor goes back to Vega's text
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const CHOICES = '[...document.querySelectorAll(".say .msg .picks[role=group] .pick strong")].map(s => s.textContent.trim()).join("|")';
const DRAFT = {
  draft_id: 'r-7', text: 'I drafted an email to Ms. Alder.',
  draft: { to: 'Ms. Alder', subject: 'The river trip', body: 'Hello Ms. Alder,\n\nThe form comes Monday.' },
};

test('an edited email draft: a typed message carries the edits, and the draft stays open', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-email-words-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '20000'; // the scripted Vega's own reply comes after the test is done
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  try {
    const url = `http://127.0.0.1:${app.port}/`;
    await page.open(url, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until('document.querySelector(".say .msg:not(:empty)")');
    const typed = [], send = app.billion.send.bind(app.billion);
    app.billion.send = (text, o) => { typed.push(text); return send(text, o); };
    await mcp('show_email_draft', DRAFT);
    await page.until('!document.querySelector(".say .next").hidden', 15000); // Vega's own: behind Next, its letters up
    await page.evaluate('document.querySelector(".say .next").click()');
    await page.until(`!document.querySelector(".letters").hidden && ${CHOICES} === "Send|Edit|Not now"`, 15000);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('2');
    await page.until(`document.activeElement?.id === "draft" && ${CHOICES} === "Send|Not now"`);
    await page.type(' Thanks!');
    await page.key('Escape');
    await sleep(500);
    // Reply in your own words, then type into Home's box
    await page.evaluate('document.querySelector(".say .msg .picks[role=group] .own").click()');
    await page.until('!document.querySelector(".reply").hidden && document.activeElement?.id === "say"');
    await page.type('how is my edits?');
    await page.key('Enter');
    const want = '[User via app] Q1: how is my edits? (draft r-7), with your edits:\nHello Ms. Alder,\n\nThe form comes Monday. Thanks!';
    for (let i = 0; i < 50 && !typed.some(t => t.includes('(draft ')); i++) await sleep(100);
    assert.deepEqual(typed.filter(t => t.includes('(draft ')), [want], 'the words carry the edited text');
    // The draft stays open: its choices back, the user's text still in it
    await page.until(`!document.querySelector(".letters").hidden && /^Send\\|(Edit\\|)?Not now$/.test(${CHOICES})`, 10000);
    assert.equal(await page.evaluate('document.querySelector("#draft").innerText.includes("Monday. Thanks!")'), true, 'the editor keeps the edits');
    assert.equal(await page.evaluate('document.querySelector("#draft").isContentEditable'), true, 'still editable');
    assert.equal(await page.evaluate('document.querySelector(".letter.draft .ptag").textContent'), 'My draft, not sent');
    // Vega answers the words (tell_user): its reply is in the conversation, and the draft's letters stay up beside it, still open,
    // with the user's text and the choices (the 11/20 bug: the letters went)
    await mcp('tell_user', { text: 'I updated the draft with your changes. Send it when you like.' });
    await page.until('document.querySelector(".say .msg").textContent.includes("I updated the draft")', 10000);
    await page.until(`!document.querySelector(".letters").hidden && /^Send\\|(Edit\\|)?Not now$/.test(${CHOICES})`, 10000);
    assert.equal(await page.evaluate('document.querySelector("#draft").innerText.includes("Monday. Thanks!")'), true, 'the edits still in it after Vega\'s reply');
    assert.equal(await page.evaluate('document.querySelector(".letter.draft .ptag").textContent'), 'My draft, not sent');
    // Another device (no text kept in its tab): the server's edit is what the draft shows
    await page.evaluate('localStorage.removeItem("sq.home.email.r-7")');
    // A reload: still open, the edits still in it
    await page.open(url, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`!document.querySelector(".letters").hidden && document.querySelector("#draft").innerText.includes("Monday. Thanks!") && ${CHOICES} === "Send|Edit|Not now"`, 15000);
    // Send decides it: the edited text, and the kept text is cleared
    await sleep(500);
    await page.key('1');
    await page.until('document.querySelector(".letter.draft .ptag").textContent === "Sending…"', 10000);
    assert.equal(typed.at(-1), '[User via app] Q1: Send, edited (draft r-7):\nHello Ms. Alder,\n\nThe form comes Monday. Thanks!');
    assert.equal(await page.evaluate('localStorage.getItem("sq.home.email.r-7")'), null, 'cleared on Send');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
