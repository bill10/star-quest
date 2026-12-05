// Home's box shows one pair at a time, with Next (12/4: "Log is still log. But chat doesn't need to be smart."): your message
// and Vega's message that answers it, or Vega's alone; a pointer into logRows, the Log's own list. Headless Chrome
// (test/chrome.js), the real server and the scripted Vega (test/fake-billion.js). No Claude usage.
// protects the owner's rules: a reload shows Vega's last message; a background message leaves the box as it is, and Next (n)
//   appears; Next shows the next pair, and is gone when nothing is left; a send while caught up shows the new pair at once (your
//   message up top, the status in Vega's box, then the reply); a send while messages wait leaves the box as it is, its words and
//   the status on the step paper, and comes into the box with its reply when Next reaches it; answering a question is a send;
//   your box is the message the shown one answers
// fails_when: the box auto-advances, skips a message, counts wrong, shows the status in place of a message, puts your message
//   over a reply that doesn't answer it, or opens a reload on an older message
// seam=FAKE_STEP_MS keeps the scripted turns short
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, seededDir } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { logRows } from '../public/billion.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SHOWN = 'document.querySelector(".say .msg").dataset.id'; // the Log row the box shows ('' for none)
const TEXT = 'document.querySelector(".say .msg").textContent.trim()';
const NEXT = '(n => n.hidden ? 0 : +n.dataset.count)(document.querySelector(".say .next"))';
const LIVE = '!document.querySelector(".live").hidden';

test('Home shows one pair at a time: reload, background, Next, a send while caught up shows at once, a send while 2 wait goes on the paper', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '400';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const say = text => page.evaluate(`(() => { const i = document.querySelector('#say'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); document.querySelector('form.reply').requestSubmit(); })()`);
  const rows = () => logRows(app.chat.messages());
  const lastVega = () => rows().findLast(m => m.from === 'billion');
  const idOf = text => rows().find(m => m.text === text)?.id;
  const PAPER = '!document.querySelector(".ledger").hidden';
  try {
    // A reload shows Vega's last message, no Next
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${SHOWN} === ${JSON.stringify(lastVega().id)}`);
    assert.equal(await page.evaluate(NEXT), 0, 'nothing after it: no Next');

    // A send with nothing waiting: your box, the status in the box, then the reply replaces it (the Log's last message)
    await say('Is the nightly build green?');
    await page.until(`document.querySelector(".yours .you")?.textContent.includes("nightly build") && ${LIVE}`);
    assert.equal(await page.evaluate('document.querySelector(".say .msg").hidden'), true, 'the status, not an old message');
    await page.until(`${TEXT}.startsWith("Done. About")`, 15000);
    assert.equal(await page.evaluate(SHOWN), rows().at(-1).id, 'the reply is the Log\'s last message');
    await page.until(`!(${LIVE})`);
    assert.equal(await page.evaluate(NEXT), 0);
    assert.match(await page.evaluate('document.querySelector(".yours .you p").textContent'), /nightly build/, 'your message over its reply');

    // A background message: the box stays, Next appears with 1
    const reply = await page.evaluate(SHOWN);
    await mcp('tell_user', { text: 'While you read: the weekly backup finished.' });
    await page.until(`${NEXT} === 1`, 8000);
    await sleep(500);
    assert.equal(await page.evaluate(SHOWN), reply, 'never an auto-advance');
    assert.match(await page.evaluate('document.querySelector(".say .next").textContent'), /Next \(1\)/);
    // Next (Enter on the empty input): the next message, and Next is gone with nothing left
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('Enter');
    await page.until(`${SHOWN} === ${JSON.stringify(idOf('While you read: the weekly backup finished.'))}`, 5000);
    assert.equal(await page.evaluate(NEXT), 0);
    assert.equal(await page.evaluate('document.querySelector(".yours .you")'), null, 'a background message has no box of yours over it');

    // A send while 2 wait: the box stays; your words are quoted on the step paper with the status, not in your box
    await mcp('tell_user', { text: 'The nightly build passed.' });
    await mcp('tell_user', { text: 'The docs site redeployed.' });
    await page.until(`${NEXT} === 2`, 8000);
    const before = await page.evaluate(SHOWN);
    await say('Anything else?');
    await page.until(`${PAPER} && document.querySelector(".ledger .for").textContent === "Anything else?" && !document.querySelector(".ledger .for").hidden`, 5000);
    assert.equal(await page.evaluate(SHOWN), before, 'the box stays');
    assert.equal(await page.evaluate(LIVE), false, 'no status in the box: a message is in it');
    assert.equal(await page.evaluate('document.querySelector(".yours .you")'), null, 'not in your box: the shown message doesn\'t answer it');
    // Its reply waits behind Next too: Next (3), then each pair in order, the last with your message over it
    await page.until(`${NEXT} === 3`, 15000);
    assert.equal(await page.evaluate(SHOWN), before);
    assert.match(await page.evaluate('document.querySelector(".say .next").textContent'), /Next \(3\)/);
    for (const text of ['The nightly build passed.', 'The docs site redeployed.']) {
      await page.evaluate('document.querySelector(".say .next").click()');
      await page.until(`${SHOWN} === ${JSON.stringify(idOf(text))}`, 5000);
    }
    await page.evaluate('document.querySelector(".say .next").click()');
    await page.until(`${TEXT}.startsWith("Done. About “Anything else?")`, 5000);
    assert.equal(await page.evaluate(NEXT), 0);
    assert.equal(await page.evaluate('document.querySelector(".yours .you p").textContent'), 'Anything else?', 'its reply reached: your message comes into the pair');

    // A reload: the last message again
    await mcp('tell_user', { text: 'One more: the certificate renews Friday.' });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${SHOWN} === ${JSON.stringify(lastVega().id)}`);
    assert.match(await page.evaluate(TEXT), /^One more: the certificate/);
    assert.equal(await page.evaluate(NEXT), 0);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Home: a question holds the box; its turn\'s reply waits behind Next; answering it while that waits leaves the box', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '400';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const say = text => page.evaluate(`(() => { const i = document.querySelector('#say'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); document.querySelector('form.reply').requestSubmit(); })()`);
  const rows = () => logRows(app.chat.messages());
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${SHOWN} === "m2"`);
    // A turn that asks, then replies: the question replaces the status; the reply waits behind Next
    await say('ask about the merge');
    await page.until(`${TEXT}.startsWith("Done, and it was the expired session")`, 15000);
    await page.until(`${NEXT} === 1`, 15000);
    assert.match(await page.evaluate(TEXT), /^Done, and it was the expired session/, 'the question stays');
    // Said mid-turn, the question is bound to your message (the server's replyTo): your box over it
    const asked = app.chat.messages().find(m => m.text === 'ask about the merge');
    assert.equal(rows().find(m => m.q?.choices?.includes('Merge it')).replyTo, asked.id);
    assert.equal(await page.evaluate('document.querySelector(".yours .you p").textContent'), 'ask about the merge');
    await page.evaluate('window.__you = document.querySelector(".yours .you")');
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".say .msg .pick strong")].map(s => s.textContent)'), ['Merge it', 'Show me first'], 'its choices, the recommended first');
    // Answering it (the 1 key) is a send, and with the reply waiting the box stays; the answer's reply waits behind it
    const q = await page.evaluate(SHOWN);
    await page.evaluate('document.activeElement?.blur()');
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('1');
    await page.until(`${TEXT}.includes("You chose Merge it")`, 5000);
    assert.equal(await page.evaluate(SHOWN), q, 'the box stays on the question, answered');
    await page.until(`${NEXT} === 2`, 15000);
    await page.evaluate('document.querySelector(".say .msg").click()'); // a tap on the box is Next
    await page.until(`${TEXT}.startsWith("Done. One thing needs you")`, 5000);
    assert.equal(await page.evaluate('document.querySelector(".yours .you") === window.__you'), true, 'the turn\'s reply: the same message of yours, the same box');
    await page.evaluate('document.querySelector(".say .next").click()');
    await page.until(`${TEXT}.startsWith("Merge it: done")`, 5000);
    assert.equal(await page.evaluate(SHOWN), rows().at(-1).id);
    assert.equal(await page.evaluate(NEXT), 0);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Home: your box is the message the shown one answers: a second reply to it keeps the box, a reply to another switches it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '400';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const say = text => page.evaluate(`(() => { const i = document.querySelector('#say'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); document.querySelector('form.reply').requestSubmit(); })()`);
  const YOU = 'document.querySelector(".yours .you p")?.textContent ?? ""';
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${SHOWN} === "m2"`);
    assert.match(await page.evaluate(YOU), /^Ship dark mode/, 'the reload: the message the shown reply answers');
    // A reply to another message of yours: your box switches to it
    await say('Is the nightly build green?');
    await page.until(`${TEXT}.startsWith("Done. About")`, 15000);
    assert.equal(await page.evaluate(YOU), 'Is the nightly build green?');
    // A second line answering that same message: it waits behind Next; reached, your box is the same box
    const q = app.chat.messages().find(m => m.text === 'Is the nightly build green?');
    q.awaitsReply = true; // Vega may answer a message twice while it still owes it a reply
    await mcp('tell_user', { text: 'And the flaky test is quarantined.', reply_to: q.id });
    await page.until(`${NEXT} === 1`, 8000);
    await page.evaluate('window.__you = document.querySelector(".yours .you")');
    await page.evaluate('document.querySelector(".say .next").click()');
    await page.until(`${TEXT}.startsWith("And the flaky test")`, 5000);
    assert.equal(await page.evaluate('document.querySelector(".yours .you") === window.__you'), true, 'the same message of yours: your box stays');
    // One of Vega's own (no message of yours bound to it): no box of yours
    await mcp('tell_user', { text: 'Cycle note: the backup finished.' });
    await page.until(`${NEXT} === 1`, 8000);
    await page.evaluate('document.querySelector(".say .next").click()');
    await page.until(`${TEXT}.startsWith("Cycle note")`, 5000);
    assert.equal(await page.evaluate('document.querySelector(".yours .you")'), null);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// protects: Dismiss tells Vega nothing, so the box stays (no "Sent. Nothing back" waiting for a reply that never comes); with an
//   open email's Send · Edit · Not now under a question, a number key picks the question's choice, never the email's Send; an
//   answer the server refuses puts the box back on the question with its choices
test('Home: Dismiss keeps the box; number keys pick the question, not an open email under it; a refused answer comes back', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '20000'; // no scripted turn ends inside the test
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const PICKS = '[...document.querySelectorAll(".say .msg .picks[role=group]")].map(g => [...g.querySelectorAll(".pick strong")].map(s => s.textContent).join("|")).join(" / ")';
  const reach = async text => { await page.until(`${NEXT} >= 1`, 8000); await page.evaluate('document.querySelector(".say .next").click()'); await page.until(`${TEXT}.startsWith(${JSON.stringify(text)})`, 5000); };
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until(`${SHOWN} === "m2"`);
    // Dismiss, caught up: the box stays on the question, no status, nothing waiting
    await mcp('notify_user', { text: 'Rotate the staging keys tonight?', choices: ['Yes', 'Later'] });
    await reach('Rotate the staging keys');
    const q = await page.evaluate(SHOWN);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.evaluate('[...document.querySelectorAll(".say .msg .btn")].find(b => b.textContent === "Dismiss").click()');
    await page.until(`!document.querySelector(".say .msg .picks[role=group]")`, 5000);
    await sleep(500);
    assert.equal(await page.evaluate(SHOWN), q, 'the box stays on the dismissed question');
    assert.doesNotMatch(await page.evaluate(TEXT), /Nothing back/);
    assert.equal(await page.evaluate(LIVE), false, 'no status: Vega is not told');

    // An open email draft, then a question: the email's choices sit under the question's; 3 is no key of the question's
    await mcp('show_email_draft', { draft_id: 'r-9', text: 'I drafted a note to the venue.', draft: { to: 'Pine Hall', subject: 'Saturday', body: 'Hello,\n\nWe arrive at 9.' } });
    await reach('I drafted a note');
    await mcp('notify_user', { text: 'Which room for the demo?', choices: ['North', 'South'] });
    await reach('Which room');
    assert.equal(await page.evaluate(PICKS), 'North|South / Send|Edit|Not now');
    await page.evaluate('document.activeElement?.blur()');
    await sleep(500);
    await page.key('3');
    await sleep(500);
    assert.equal(app.chat.messages().find(m => m.q?.email)?.q.status, 'open', 'the email is not sent by 3');

    // A refused answer: the box is back on the question, its choices live again
    const answer = app.chat.answer;
    app.chat.answer = () => ({ error: 'That question is gone.' });
    await page.key('1');
    await page.until('document.querySelector(".oops")?.textContent.includes("That question is gone")', 5000);
    app.chat.answer = answer;
    await page.until(`!document.querySelector(".say .msg .picks[role=group].sent") && ${TEXT}.startsWith("Which room")`, 5000);
    assert.equal(await page.evaluate('document.querySelector(".yours .you")'), null, 'not your answer over a status');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
