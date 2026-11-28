// A question in Home's box, then a line of Vega's after it (a post_note): the box keeps the question's own words with its
// choices, and the later line waits behind it until the question is answered. Headless Chrome (test/chrome.js), the real
// server and the scripted Vega; the lines are said through /mcp as Vega says them. No Claude usage.
// protects: an email draft's text stays with Send · Edit · Not now when a note comes after it, live and after a reload,
//   and on a phone the draft is the paper on top with the email it answers folded under it (user 11/19, iPhone: the box
//   showed the later "Email digest" note over the email's choices, and the draft itself was not on screen)
// fails_when: the box shows the note while the email's (or a question's) choices are up, the note is lost after the
//   answer, the letters stay up beside the note, or on a phone the incoming email comes first
// seam=public/home.js: unread() ends a group at an open question; the load's ack stops before an open draft; renderMail
//   and the choices go with the line in the box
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
const CHOICES = '[...document.querySelectorAll(".choices:not([hidden]) .choice strong")].map(s => s.firstChild.textContent.trim()).join("|")';
const LETTERS = '!document.querySelector(".letters").hidden';
const DRAFT = {
  draft_id: 'jordan-1', text: 'Jordan wrote about the spring event. I drafted a reply.',
  draft: { to: 'Jordan Reyes', subject: 'Re: Spring schedule', body: 'Hi Jordan,\n\nYes, 180 by Friday.\n\nBest,\nAlex' },
  incoming: { from: 'Jordan Reyes', subject: 'Spring schedule', body: 'Hi Alex,\n\nCan you confirm the headcount by Friday?\n\nJordan' },
};
const NOTE = { title: 'Email digest, Thursday afternoon', text: 'Three newsletters and a receipt. Nothing else needs you today.' };

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sq-qorder-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const url = `http://127.0.0.1:${app.port}/`;
  const done = async () => { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); };
  return { app, page, mcp, url, done };
}

test('an email draft, then a note: the box keeps the draft\'s words with Send · Edit · Not now; the note comes after the answer', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { app, page, mcp, url, done } = await setup();
  try {
    await page.open(url, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${LINE}.length > 0`, 15000);
    await mcp('show_email_draft', DRAFT);
    await page.until(`${LETTERS} && ${CHOICES} === "Send|Edit|Not now"`, 15000);
    await mcp('post_note', NOTE);
    await sleep(1500); // the note is in the thread: the box must not take it up
    assert.match(await page.evaluate(LINE), /I drafted a reply/, 'the box still says the email question\'s words');
    assert.equal(await page.evaluate(CHOICES), 'Send|Edit|Not now', 'with its choices');
    assert.equal(await page.evaluate(LETTERS), true, 'and its letters');
    assert.equal(await page.evaluate('!document.querySelector(".next").hidden && /Next/.test(document.querySelector(".next").textContent)'), false, 'no Next beside the choices');
    // A reload: the draft is still first, the note still waits behind it
    await page.open(url, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${LETTERS} && ${CHOICES} === "Send|Edit|Not now"`, 15000);
    assert.match(await page.evaluate(LINE), /I drafted a reply/, 'after a reload too');
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('3'); // Not now
    await page.until(`${LINE}.includes("Nothing else needs you today")`, 15000);
    assert.equal(await page.evaluate(CHOICES), '', 'the note has no choices');
    assert.equal(await page.evaluate(LETTERS), false, 'the letters are gone with the question');
  } finally { await done(); }
});

test('a question, then a note: the question\'s words stay with its choices, and the note comes after it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { app, page, mcp, url, done } = await setup();
  try {
    await page.open(url, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${LINE}.length > 0`, 15000);
    await mcp('notify_user', { text: 'The PR is green. Merge it?', choices: ['Merge it', 'Show me first'], recommended: 'Merge it' });
    await page.until(`${CHOICES} === "Merge it|Show me first"`, 15000);
    await mcp('post_note', NOTE);
    await sleep(1500);
    assert.match(await page.evaluate(LINE), /Merge it\?/, 'the question\'s words, not the note\'s');
    assert.equal(await page.evaluate(CHOICES), 'Merge it|Show me first');
    await sleep(300);
    await page.evaluate('document.querySelector(".choices .choice").click()');
    await page.until(`${LINE}.includes("Nothing else needs you today")`, 15000);
    assert.equal(await page.evaluate(CHOICES), '', 'the note, after the answer, with no choices');
  } finally { await done(); }
});

test('on a phone the draft is the paper on top, the email it answers folded under it; Read it opens it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { app, page, mcp, url, done } = await setup();
  try {
    await mcp('show_email_draft', DRAFT);
    await page.open(url, { cookie: app.cookie, width: 375, height: 667, mobile: true });
    await page.until(`${LETTERS} && ${CHOICES} === "Send|Edit|Not now"`, 15000);
    const tops = await page.evaluate('JSON.stringify(["draft", "came"].map(c => document.querySelector(".letter." + c).getBoundingClientRect().top))');
    const [draftTop, cameTop] = JSON.parse(tops);
    assert.ok(draftTop < cameTop, `the draft (${draftTop}) above the email that came in (${cameTop})`);
    const box = await page.evaluate('document.querySelector(".letters").getBoundingClientRect().top');
    assert.ok(draftTop >= box - 1, 'the draft starts in view, at the column\'s top');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector("#came-text")).display'), 'none', 'the email folded to its header');
    await page.evaluate('document.querySelector(".letter.came .unfold").click()');
    await page.until('getComputedStyle(document.querySelector("#came-text")).display !== "none"');
    assert.equal(await page.evaluate('document.querySelector(".letter.came .unfold").getAttribute("aria-expanded")'), 'true');
    // Edit puts the cursor in the draft
    await sleep(500);
    await page.evaluate('[...document.querySelectorAll(".choices .choice")].find(b => b.textContent.includes("Edit")).click()');
    await page.until('document.activeElement?.id === "draft"');
  } finally { await done(); }
});
