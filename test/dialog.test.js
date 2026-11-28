// Vega stuck on a Claude Code dialog: the screen reads as a dialog (server/screen.js detectDialog), nothing is
// typed into it, Home is told (billion-status dialog), its options are answered by the keys that pick them, and
// after a minute a blocking notice goes on the Bulletin. The scripted Vega (test/fake-billion.js) draws the
// auto-compact offer as Claude Code 2.1.325 words it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { connect, view } from '../public/billion.js';
import { startServer } from '../server/index.js';
import { createScreen, detectDialog, ROWS } from '../server/screen.js';
import { AUTO_COMPACT_WINDOW } from '../server/billion.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { BASH_DIALOG, EDIT_DIALOG } from './fixtures/claude-permission-dialogs.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const UP = '\x1b[A', DOWN = '\x1b[B';

// Raw pty output onto a headless screen, as Vega's goes; its lines as detectDialog reads them
async function screenOf(chunks) {
  const s = createScreen();
  const drawn = new Promise(r => s.onChange(() => r()));
  for (const c of chunks) s.write(c);
  await drawn;
  await sleep(20);
  const lines = s.viewport();
  s.dispose();
  return lines;
}
// Lines painted the way Claude Code paints them: each word placed with a cursor move (ESC[nG), not a space,
// the selected option in color behind ❯, and the composer's rules around a dialog
const paint = lines => [`\x1b[2J\x1b[H${lines.map(l => l.replace(/\S+/g, (w, at) => `\x1b[${at + 1}G${w}`).replace(/❯/, '\x1b[38;2;177;185;249m❯')).join('\x1b[39m\r\r\n')}\x1b[39m`];
const RULE = '─'.repeat(120);
const HISTORY = ['⏺ I\'ve queued the three quests and the worker on the login fix is running its tests.', '', '✻ Worked for 2m 14s', ''];

const DIALOGS = {
  'the auto-compact offer (Vega\'s 11/15 stop)': {
    lines: [...HISTORY, RULE, ' We recommend compacting earlier', '', ' Want to autocompact at 400k tokens instead? Your model doesn\'t change. Switch back any time with /autocompact.', '',
      ' ❯ Autocompact at ‹ 400k › tokens', '   Keep 1M tokens (default via auto setting)', '', ' ↑/↓ choose · ←/→ change size · enter confirm · esc not now'],
    question: /We recommend compacting earlier[^]*Want to autocompact at 400k tokens/, options: ['Autocompact at 400k tokens', 'Keep 1M tokens (default via auto setting)'], selected: 0,
  },
  'the trust dialog': {
    lines: [RULE, ' Accessing workspace:', '', ' /Users/someone/.star-quest/billion', '', ' Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team).', '',
      ' ❯ Yes, I trust this folder', '   No, exit', '', ' Enter to confirm · Esc to cancel'],
    question: /Quick safety check/, options: ['Yes, I trust this folder', 'No, exit'], selected: 0,
  },
  'the bypass-permissions warning, "No, exit" focused': {
    lines: [RULE, ' WARNING: Claude Code running in Bypass Permissions mode', '', ' In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.',
      ' By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.', '', ' ❯ No, exit', '   Yes, I accept', '', ' Enter to confirm · Esc to cancel'],
    question: /Bypass Permissions mode/, options: ['No, exit', 'Yes, I accept'], selected: 0,
  },
  'the login method picker, options with descriptions under them': {
    lines: [' Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.', '', ' Select login method:', '',
      ' ❯ 1. Claude account with subscription', '      Individual, Team, or Enterprise', '   2. Anthropic Console account', '      API usage billing', '   3. 3rd-party platform', '      Amazon Bedrock, Microsoft Foundry, or Vertex AI'],
    question: /Select login method:$/, options: ['Claude account with subscription', 'Anthropic Console account', '3rd-party platform'], selected: 0,
  },
  'the usage-limit menu, second option selected': {
    lines: [...HISTORY, RULE, ' What do you want to do?', '', '   1. Stop and wait for limit to reset', ' ❯ 2. Upgrade your plan', '', ' Enter to confirm · Esc to cancel'],
    question: /What do you want to do\?/, options: ['Stop and wait for limit to reset', 'Upgrade your plan'], selected: 1,
  },
  'a model-switch prompt (y/n style options)': {
    lines: [...HISTORY, RULE, ' Opus usage limit reached. Switch to Sonnet for the rest of this session?', '', ' ❯ 1. Yes, switch to Sonnet', '   2. No, and tell Claude what to do differently', '', ' Esc to cancel'],
    question: /Switch to Sonnet/, options: ['Yes, switch to Sonnet', 'No, and tell Claude what to do differently'], selected: 0,
  },
};

// Value: protects=each dialog Vega can stop on reads as a dialog, with its question and options in order and the keys
// that pick each; fails_when=a pattern is dropped, the cursor-placed words don't lay out, or the list/question split misses;
// seam=headless terminal fed recorded (Agent 007's captures) and recorded-like pty output
for (const [name, d] of Object.entries(DIALOGS)) {
  test(`dialog: ${name}`, async () => {
    const got = detectDialog(await screenOf(paint(d.lines)));
    if (d.none) return assert.equal(got, null);
    assert.ok(got, 'a dialog');
    assert.match(got.question, d.question);
    assert.deepEqual(got.options.map(o => o.label), d.options);
    assert.equal(got.selected, d.selected);
    d.options.forEach((_, i) => assert.deepEqual(got.options[i].keys, [...Array(Math.abs(i - d.selected)).fill(i > d.selected ? DOWN : UP), '\r']));
  });
}

// Value: protects=a dialog answered and cleared is not still "stuck"; fails_when=detectDialog reads the scrollback (a clear
// scrolls the screen up into it, #52) rather than the screen as it is now; seam=headless terminal, viewport vs lines
test('dialog: one answered and cleared stays in the scrollback but is not on the screen', async () => {
  const s = createScreen();
  const drawn = () => new Promise(r => { const off = s.onChange(() => { off(); r(); }); });
  let p = drawn();
  for (const c of paint(DIALOGS['the auto-compact offer (Vega\'s 11/15 stop)'].lines)) s.write(c);
  await p;
  assert.ok(detectDialog(s.viewport()), 'on screen while asked');
  p = drawn();
  s.write('\x1b[2J\x1b[HDIALOG ANSWERED Keep 1M tokens\r\n');
  await p;
  assert.match(s.lines(200).join('\n'), /Want to autocompact at 400k/, 'still in the scrollback');
  assert.equal(detectDialog(s.viewport()), null);
  assert.deepEqual(s.viewport(), ['DIALOG ANSWERED Keep 1M tokens']);
  s.dispose();
});

test('dialog: Claude Code 2.1.273\'s Bash and Edit permission dialogs, as captured raw from its pty (Agent 007\'s fixtures)', async () => {
  const bash = detectDialog(await screenOf(BASH_DIALOG));
  assert.match(bash.question, /Bash command[^]*touch \/tmp\/agent007-probe-marker[^]*Do you want to proceed\?$/);
  assert.deepEqual(bash.options.map(o => o.label), ['Yes', 'Yes, and always allow access to /tmp from this project', 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No']);
  assert.equal(bash.footer, 'Esc to cancel · Tab to amend');
  assert.deepEqual(bash.options[3].keys, [DOWN, DOWN, DOWN, '\r']);
  const edit = detectDialog(await screenOf([...BASH_DIALOG, ...EDIT_DIALOG]));
  assert.match(edit.question, /Do you want to make this edit to TODOS\.md\?$/);
  assert.equal(edit.options.length, 3);
});

// Value: protects=Vega at rest, or with dialog words in its history, is not "stuck"; fails_when=a pattern is a bare
// word, or the composer / a past prompt counts as a list
test('no dialog: the composer at rest, a typed draft, and the history quoting a dialog\'s words', async () => {
  const composer = [...HISTORY, '⏺ The worker asked "Do you want to proceed?" and I told it yes: Yes, I trust this folder.', '', RULE, '❯ ', RULE, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'];
  assert.equal(detectDialog(await screenOf(paint(composer))), null);
  const draft = composer.map(l => (l === '❯ ' ? '❯ Do you want to proceed? (y/n)' : l));
  assert.equal(detectDialog(await screenOf(paint(draft))), null, 'a list of one is the composer');
  const prompts = ['❯ Do you want to proceed with the release?', '', '⏺ Yes, and always allow it next time.', '', '❯ What do you want to do?', '', RULE, '❯ ', RULE];
  assert.equal(detectDialog(await screenOf(paint(prompts))), null, 'past prompts are not a list');
});

// Value: protects=Vega reading a [Job board] notice that quotes a worker's dialog is not "stuck" (11/16: Home showed
// five option buttons made of the notice's wrapped lines); fails_when=">" (the transcript's echo of a past user turn)
// counts as a selected option, or a list needs neither numbers nor a dialog's footer; seam=headless terminal
test('no dialog: Billion\'s transcript echoing a [Job board] notice that quoted a worker\'s dialog, in the old shape', async () => {
  const echo = [...HISTORY,
    '> [Job board] Kestrel on "Fix the login redirect" (quest q188a4448) is stopped on a Claude Code question and can\'t',
    '  go on until it\'s answered:',
    '  Do you want to proceed?',
    '  Its options: Yes / No. The user can answer it on the quest\'s card on the Quests page, or in its terminal on',
    '  Party.',
    '',
    '⏺ Kestrel is waiting on a permission prompt; you can answer it on its card.',
    '', RULE, '❯ ', RULE, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'];
  assert.equal(detectDialog(await screenOf(paint(echo))), null);
  // and the same echo as a newer Claude Code marks a past turn, with ❯: no numbers and no footer, not a dialog
  const chevron = echo.map(l => l.replace(/^> /, '❯ '));
  assert.equal(detectDialog(await screenOf(paint(chevron))), null, 'a past turn marked ❯ is not a list either');
});

// Value: protects=the real dialog the notice was about still reads as one; fails_when=the structure check drops numbered
// permission prompts; seam=headless terminal
test('dialog: Kestrel\'s Bash permission dialog, numbered, with its footer', async () => {
  const lines = [...HISTORY, RULE, ' Bash command', '', '   npm test', '   Run the tests', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend'];
  const got = detectDialog(await screenOf(paint(lines)));
  assert.ok(got, 'a dialog');
  assert.match(got.question, /Bash command[^]*Do you want to proceed\?$/);
  assert.deepEqual(got.options.map(o => o.label), ['Yes', 'No']);
  assert.equal(got.footer, 'Esc to cancel · Tab to amend');
  // without its footer (scrolled off), the numbers alone still make it a dialog
  assert.deepEqual(detectDialog(await screenOf(paint(lines.slice(0, -2))))?.options.map(o => o.label), ['Yes', 'No']);
});

test('the auto-compact offer is pre-empted: Billion\'s --settings sets the window, which Claude Code takes as not its user\'s to offer', async () => {
  assert.equal(AUTO_COMPACT_WINDOW, 'auto');
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-compact-'));
  const command = ({ settings }) => ({ file: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], hooks: !!settings });
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command, idleMs: 100 } });
  try {
    assert.equal(JSON.parse(readFileSync(join(dir, 'mcp', 'billion-settings.json'), 'utf8')).autoCompactWindow, 'auto');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Start a server with the scripted Vega and a client of its socket
async function start(env = {}, opts = {}) {
  const was = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-dialog-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, ...opts });
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const client = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin: `http://127.0.0.1:${app.port}`, headers: { cookie: app.cookie } }) });
  const until = (ok, ms = 12000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { off(); reject(new Error(`timed out; view: ${JSON.stringify(view(client.state))}\n${app.billion.screen.lines(30).join('\n')}`)); }, ms);
    const off = client.on(s => { const v = view(s); if (ok(v, s)) { clearTimeout(t); queueMicrotask(() => off()); resolve(v); } });
  });
  const screen = () => app.billion.screen.lines(200).join('\n');
  const done = async () => { client.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); };
  return { app, client, until, screen, done };
}

// Value: protects=a dialog at rest (outside any turn) never gets a queued message typed into it, where its Enter would
// answer the dialog; the message goes once it is answered; fails_when=flush checks only the turn, or the dialog state
// doesn't clear; why_new=PR #51 holds messages only in a turn; seam=the scripted Vega drawing the offer at rest
test('a dialog at rest: a message waits (nothing typed into the dialog), Home is told, an option is answered by its keys, then the message goes', async () => {
  const { app, client, until, screen, done } = await start({ FAKE_DIALOG_AT_REST_MS: '600', FAKE_STEP_MS: '300' });
  try {
    const stuck = await until(v => v.loaded && !!v.dialog && !v.working);
    assert.match(stuck.dialog.question, /We recommend compacting earlier/);
    assert.deepEqual(stuck.dialog.options, ['Autocompact at 400k tokens', 'Keep 1M tokens (default via auto setting)']);
    assert.deepEqual(await client.say('Hello there'), { ok: true });
    await sleep(1500); // well past idleMs: at rest, and it would have gone
    assert.equal(app.chat.messages().find(m => m.text === 'Hello there').queued, true, 'held while the dialog shows');
    assert.doesNotMatch(screen(), /GOT INPUT IN DIALOG/);
    // A stale id is refused; the right one presses Down, Enter
    client.answerDialog('some other dialog', 1);
    await until((v, s) => s.error?.id === 'dialog');
    assert.match(client.state.error.text, /already gone/);
    client.answerDialog(stuck.dialog.id, 1);
    await until(v => !v.dialog);
    assert.match(screen(), /DIALOG ANSWERED Keep 1M tokens/);
    await until(v => v.said?.replyTo === app.chat.messages().find(m => m.text === 'Hello there').id);
    assert.doesNotMatch(screen(), /GOT INPUT IN DIALOG/);
  } finally { await done(); }
});

// Value: protects=the 11/15 case: Claude Code stops mid-turn on its own dialog, Home says so instead of "On it…", and
// after a minute (here 500 ms) a blocking notice is on the Bulletin, taken down once it is answered; fails_when=the
// status lacks the dialog, the notice never posts or outlives the dialog, or it becomes Vega's line on Home
test('a dialog mid-turn: Home is told, a blocking notice follows, and goes once the dialog is answered', async () => {
  const { app, client, until, screen, done } = await start({ FAKE_STEP_MS: '400' }, { dialogNoticeMs: 500 });
  try {
    await until(v => v.loaded && client.state.connected && !v.working);
    await client.say('compact the context please');
    const stuck = await until(v => v.working && !!v.dialog);
    assert.match(stuck.dialog.question, /Want to autocompact at 400k tokens/);
    const item = () => app.bulletin.view().current.items.find(i => /stuck on a Claude Code question/.test(i.text));
    await until(() => !!item(), 4000);
    assert.equal(item().status, 'open');
    assert.match(item().text, /We recommend compacting earlier[^]*Autocompact at 400k tokens \/ Keep 1M tokens/);
    assert.equal(app.chat.messages().find(m => m.q?.id === item().id).screen, true, 'not Vega\'s own line on Home or in the Log');
    assert.notEqual(view(client.state).said?.id, app.chat.messages().find(m => m.q?.id === item().id).id);
    client.answerDialog(stuck.dialog.id, 0);
    await until(v => !v.dialog);
    assert.match(screen(), /DIALOG ANSWERED Autocompact at/);
    await until(() => item().status === 'dismissed', 3000);
    await until(v => !v.working && /compact the context/.test(v.said?.text || ''));
  } finally { await done(); }
});
