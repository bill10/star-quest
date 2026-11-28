// Home from Claude Code's hooks (server/turns.js, 11/22): the scripted Vega fires UserPromptSubmit, PreToolUse,
// PostToolUse and Stop with their payloads, as Claude Code does, and answers a user's turn with its closing text, never
// tell_user. Headless Chrome (test/chrome.js), the real server, the real hook script (server/vega-hook.js). No Claude usage.
// protects: the status comes from a tool hook (the Bash call's description as written, never its result), the reply from Stop, a
//   background turn's closing words never show, a note from a background turn waits behind a reply you haven't moved on
//   from, and a turn with no closing text says to open the terminal, with the button there
// fails_when: the status shows "On it…" all turn or shows the command over its description or a result, the reply never lands, a cycle's "Cycle done" reaches
//   the box or the Log, a note replaces the reply you are reading, or a lost reply is silent
// seam=the hook script's POST /billion-hook, read by Home through chat-message and billion-status
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { WAKE_PROMPT } from '../server/wake.js';
import { REASON_CYCLE } from '../server/reasons.js';
import { NO_REPLY_TEXT } from '../server/chat.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = 'document.querySelector(".line").textContent';
const STATUS = 'document.querySelector(".line").matches(".status")';
const HINT = '(document.querySelector(".next").hidden ? "" : document.querySelector(".next .pg").textContent)';
const env = { FAKE_STEP_MS: '2400', FAKE_STEPS: 'Run the login tests in /Users/someone/app|Open the pull request', FAKE_CYCLE_STEPS: 'Reviewing the quests' };

test('Home from the hooks: status from a tool call, the reply from Stop, a cycle says nothing, a note waits, a lost reply points at the terminal', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-hooks-'));
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const send = async text => { await page.evaluate('document.querySelector("#say").focus()'); await page.type(text); await page.key('Enter'); };
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0 && !document.body.classList.contains("typing")`, 20000);
    await page.until('!document.querySelector(".reply").classList.contains("wait")', 20000); // the start's Stop: at rest

    // A turn of the user's: its first tool call's description is the status as written (a path and all), its command and result never show
    await send('Fix the login bug');
    await page.until(`${STATUS} && ${LINE} === "Run the login tests in /Users/someone/app…"`, 15000);
    await page.until(`${LINE} === "Open the pull request…" && document.querySelector(".ledger .at-step").textContent === "Step 2"`, 15000); // its number on What I'm doing, not in the box
    assert.doesNotMatch(await page.evaluate('document.body.innerText'), /make test|out\.txt/, 'no command (it has a description) or result on the page');
    // Its reply is the turn's closing text, from Stop
    await page.until(`${LINE}.includes("Fix the login bug") && !${STATUS}`, 20000);
    const asked = app.chat.messages().find(m => m.text === 'Fix the login bug');
    const reply = app.chat.messages().findLast(m => m.from === 'billion');
    assert.equal(reply.replyTo, asked.id);
    assert.deepEqual(asked.workDetails.map(s => s.text), ['Run the login tests in /Users/someone/app', 'Open the pull request']);
    assert.equal(asked.awaitsReply, false);
    await page.until('!document.body.classList.contains("typing")', 20000);

    // A cycle of Vega's own: its tools' hooks and its closing words show nothing; a note it posts waits behind the reply
    // you haven't moved on from, with Next
    const before = app.chat.messages().length;
    app.billion.send(WAKE_PROMPT, { reason: REASON_CYCLE });
    await page.until('!document.querySelector(".ledger").hidden', 10000); // busy: on the step paper (11/26), the box unchanged
    assert.match(await page.evaluate(LINE), /Fix the login bug/, 'the reply you are reading holds the box');
    assert.equal(await page.evaluate('document.querySelector(".reply").classList.contains("wait")'), false, 'nor does the input change for Vega\'s own work');
    const r = await mcp('post_note', { text: 'The nightly backup ran clean.', title: 'Backup' });
    assert.ok(!r.result.isError, JSON.stringify(r));
    await page.until(`${HINT}.startsWith("Next")`, 10000);
    assert.match(await page.evaluate(LINE), /Fix the login bug/, 'the note did not replace it');
    await page.until('document.querySelector(".ledger").hidden', 20000); // the cycle's Stop
    const said = app.chat.messages().slice(before);
    assert.deepEqual(said.map(m => m.text), ['**Backup**\n\nThe nightly backup ran clean.'], 'only the note: no "Cycle done" line');
    assert.doesNotMatch(await page.evaluate('document.querySelector("#log").textContent'), /Cycle done/);
    await page.key('Enter'); // moves on: the note
    await page.until(`${LINE}.includes("The nightly backup ran clean.")`, 10000);
    await page.until('!document.body.classList.contains("typing")', 20000);

    // A turn of the user's that ends with no closing text: Home says so, Open terminal is there, the message still waits
    await send('noreply please');
    await page.until(`${LINE}.includes(${JSON.stringify(NO_REPLY_TEXT.slice(0, 30))}) && !${STATUS}`, 20000);
    await page.until('!document.querySelector(".also").hidden && document.querySelector(".also button")?.textContent === "Open terminal"', 10000);
    assert.equal(app.chat.messages().find(m => m.text === 'noreply please').awaitsReply, true);
    await page.evaluate('document.querySelector(".also button").click()');
    await page.until('document.querySelector("#term").open', 5000);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
