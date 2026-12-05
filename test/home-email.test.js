// An email draft on Home in a real page: headless Chrome (test/chrome.js), the real server and the scripted Vega,
// the draft shown through /mcp as Vega shows it. No Claude usage.
// protects: the letters (the email that came in and the draft) with 1 Send · 2 Edit · 3 Not now; 2 puts the cursor in the
//   draft without typing a 2 into it; Esc leaves the draft so the number keys pick again; an edit kept across a reload;
//   Send carrying the edited text to Vega's terminal; Sending… until Vega's tell_user names the draft, then Sent
// fails_when: the letters don't show, the plain question choices show instead, a key lands in the draft, the edit is lost,
//   Vega gets Vega's own text after the user changed it, or the draft says Sent before Vega does
// seam=FAKE_STEP_MS holds the scripted Vega's own reply back, so the Sent line is the latest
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
  draft_id: 'r-42', text: 'The teacher replied; I drafted an answer.',
  draft: { to: 'Ms. Alder', subject: 'Re: The river trip', body: 'Hello Ms. Alder, thank you.\n\nThe signed form will come in with Juno on Monday.' },
  incoming: { from: 'Ms. Alder', subject: 'Re: The river trip', body: 'Thank you for your note.\n\nWe need the signed form back by Wednesday.' },
  asks: [{ ask: 'We need the signed form back by Wednesday.', answer: 'The signed form will come in with Juno on Monday.' }],
  note: 'Juno is home on Monday, so the form goes then.',
};

test('an email draft on Home: letters, Edit, Esc, Send with the edit, Sending… until Billion says Sent', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-email-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '20000'; // the scripted Vega's own reply to the Send comes after the test is done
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
    assert.equal(await page.evaluate('document.querySelector(".letter.came").hidden'), false, 'the email that came in');
    assert.equal(await page.evaluate('document.querySelectorAll(".letters mark").length'), 2, 'the ask, marked in both letters');
    assert.equal(await page.evaluate('document.querySelector(".letter.draft .ptag").textContent'), 'My draft, not sent');
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('2');
    await page.until('document.activeElement?.id === "draft"');
    assert.equal(await page.evaluate(CHOICES), 'Send|Not now', 'editing: Send and Not now');
    await page.type(' Thanks!');
    assert.equal(await page.evaluate('document.querySelector("#draft").innerText.includes("2")'), false, 'the 2 that pressed Edit is not in the draft');
    // A reload keeps the edit
    await page.open(url, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`!document.querySelector(".letters").hidden && document.querySelector("#draft").innerText.includes("Monday. Thanks!") && ${CHOICES} === "Send|Edit|Not now"`, 15000);
    await sleep(500);
    await page.key('2');
    await page.until(`document.activeElement?.id === "draft" && ${CHOICES} === "Send|Not now"`);
    await page.key('Escape');
    assert.notEqual(await page.evaluate('document.activeElement?.id'), 'draft', 'Esc leaves the draft');
    await sleep(500); // the choices were redrawn for editing: they ignore a press for a moment
    await page.key('1');
    await page.until('document.querySelector(".letter.draft .ptag").textContent === "Sending…"', 10000);
    assert.deepEqual(typed.filter(t => t.includes('(draft ')), ['[User via app] Q1: Send, edited (draft r-42):\nHello Ms. Alder, thank you.\n\nThe signed form will come in with Juno on Monday. Thanks!']);
    assert.equal(await page.evaluate('document.querySelector("#draft").isContentEditable'), false, 'sent off: no longer editable');
    await mcp('tell_user', { text: 'Sent to Ms. Alder.', sent_draft: 'r-42' });
    await page.until('document.querySelector(".letter.draft .ptag").textContent === "Sent"', 10000);
    // A reload: still Sent, while that line is the latest
    await page.open(url, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until('!document.querySelector(".letters").hidden && document.querySelector(".letter.draft .ptag").textContent === "Sent"', 15000);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
