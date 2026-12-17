// Vega's turns from Claude Code's hooks (server/turns.js): whose turn it is, the status line, the reply on Stop, a
// missing closing text, subagents, the spool across a restart (server/vega-hook.js), the status line and the
// allowed-folder rule for files in a reply. On createChat and the tracker directly, plus the hook script as a child.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { execFile } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createChat, NO_REPLY_TEXT, PREFIX } from '../server/chat.js';
import { createTurns, statusFor, cutLine, LINE_CHARS, localFiles, allowedRoots, insideAllowed } from '../server/turns.js';
import { HOOK_FILE, readSpool, spoolPayload, trim } from '../server/vega-hook.js';
import { createBackpack } from '../server/backpack.js';

const quiet = { error() {}, warn() {} };
function setup(dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-turns-')))) {
  const b = { running: true, turnAt: 0, sent: [], send(text, o) { this.sent.push({ text, ...o }); return true; }, cancel: () => false };
  const backpack = createBackpack({ configDir: dir });
  const chat = createChat({ configDir: dir, billion: () => b, backpack });
  const turns = createTurns({ chat, configDir: dir, log: quiet });
  chat.useTurns(turns);
  // The user says something and the queue types it in (as server/billion.js does at rest)
  const say = text => { const { id } = chat.userSays(text); b.sent.at(-1).onDeliver?.(); return chat.messages().find(m => m.id === id); };
  const prompt = (p, id = 'p1') => turns.event({ hook_event_name: 'UserPromptSubmit', prompt: p, prompt_id: id });
  const tool = (tool_name, tool_input = {}, id = 'p1') => turns.event({ hook_event_name: 'PreToolUse', tool_name, tool_input, prompt_id: id });
  const stop = (extra, id = 'p1') => turns.event({ hook_event_name: 'Stop', prompt_id: id, ...extra });
  const vega = () => chat.messages().filter(m => m.from === 'billion');
  return { dir, b, chat, turns, say, prompt, tool, stop, vega, done: () => rmSync(dir, { recursive: true, force: true }) };
}

// Value: protects=the user's turn shows its steps and its reply, a background turn shows nothing; fails_when=whose turn is read wrong, a tool's step misses the message, the reply isn't bound, or a cycle's closing words reach Home; seam=createChat+createTurns
test('a turn the user started: tool hooks are its steps, Stop\'s closing text is the reply; a background turn says nothing', () => {
  const t = setup();
  try {
    const m = t.say('Fix the login bug');
    assert.deepEqual(t.prompt(`${PREFIX} Fix the login bug`), { turn: 'user' });
    t.tool('Bash', { command: 'cd /Users/x && npm test', description: 'Run the tests' });
    t.tool('Read', { file_path: '/Users/x/secret.txt' });
    assert.equal(t.chat.status().text, 'Read: /Users/x/secret.txt');
    assert.deepEqual(m.workDetails.map(s => s.text), ['Run the tests', 'Read: /Users/x/secret.txt']);
    t.stop({ last_assistant_message: 'Fixed: the session check was off by a day.' });
    const reply = t.vega().at(-1);
    assert.equal(reply.text, 'Fixed: the session check was off by a day.');
    assert.equal(reply.replyTo, m.id);
    assert.deepEqual(reply.workDetails.map(s => s.text), ['Run the tests', 'Read: /Users/x/secret.txt']);
    assert.equal(m.awaitsReply, false);

    // A cycle: its tools are not the user's status, its closing words never show
    assert.deepEqual(t.prompt('Run one operating cycle as defined in CHARTER.md.', 'p2'), { turn: 'background' });
    assert.deepEqual(t.tool('Bash', { description: 'Check the quests' }, 'p2'), { status: null });
    assert.equal(t.chat.status().text, 'Read: /Users/x/secret.txt', 'unchanged by a background tool');
    const before = t.vega().length;
    assert.deepEqual(t.stop({ last_assistant_message: 'Nothing to do.' }, 'p2'), { reply: null });
    assert.equal(t.vega().length, before);
    // [Job board], [Bulletin], [Money] and a restart are background too
    for (const p of ['[Job board] Kestrel finished', '[Bulletin] time for the bulletin', '[Money] an alert', 'You were restarted. Read CHARTER.md']) {
      assert.deepEqual(t.prompt(p, 'p3'), { turn: 'background' });
      t.stop({ last_assistant_message: 'ok' }, 'p3');
    }
    assert.equal(t.vega().length, before);
  } finally { t.done(); }
});

// Value: protects=the "What I'm doing" paper during a turn the user didn't start, and Home queueing that turn's words behind a reply
// being read (11/26); fails_when=status.own is missing or outlives the turn, a background tool changes the status line or a message's
// step log, or a background tell_user isn't marked background (or a user turn's is); seam=createChat+createTurns, billion-status.own
test('a background turn: its reason and steps are status.own, its words are marked background; a user turn\'s are not', () => {
  const t = setup();
  try {
    t.b.working = true; t.b.turnAt = Date.now(); t.b.turnReason = 'Reviewing Viper’s work';
    t.prompt('[Job board] Viper finished', 'p1');
    assert.deepEqual(t.chat.status().own.steps.map(s => s.text), ['Reviewing Viper’s work'], 'the reason first');
    t.tool('Bash', { description: 'Read the diff' }, 'p1');
    t.chat.setStatus('Trying it on a test copy');
    t.tool('Bash', { description: 'Trying it on a test copy' }, 'p1'); // the same words again: one step
    assert.deepEqual(t.chat.status().own.steps.map(s => s.text), ['Reviewing Viper’s work', 'Read the diff', 'Trying it on a test copy']);
    t.chat.tellUser('The PR is green; I merged it.');
    assert.equal(t.vega().at(-1).background, true, 'said in a turn the user didn\'t start');
    assert.ok(t.chat.status().own, 'still its own turn after it spoke: the paper stays live');
    t.stop({ last_assistant_message: 'ok' }, 'p1');
    t.b.working = false;
    assert.equal(t.chat.status().own, null, 'the turn over');
    // The user's turn: no own steps, its words not background
    const m = t.say('Fix the login bug');
    t.b.working = true; t.b.turnAt = Date.now() + 1;
    t.prompt(`${PREFIX} Fix the login bug`, 'p2');
    t.tool('Bash', { description: 'Run the tests' }, 'p2');
    assert.equal(t.chat.status().own, null);
    t.chat.tellUser('Halfway there.');
    assert.equal(t.vega().at(-1).background, undefined);
    assert.deepEqual(m.workDetails.map(s => s.text), ['Run the tests'], 'the background steps stayed out of it');
    // Its Stop comes before the turn-end ping: still working, no turn open, the reply given. Not Vega's own work
    t.b.turnReason = '';
    t.stop({ last_assistant_message: 'Fixed.' }, 'p2');
    assert.equal(t.chat.status().own, null, 'a user\'s turn winding down is no turn of Vega\'s own');
    t.chat.tellUser('Also, CI is green.');
    assert.equal(t.vega().at(-1).background, undefined, 'said as that turn winds down: not background');
    t.b.working = false;
    // A message left waiting (a turn that ended with no closing text) doesn't make a later cycle the user's
    const left = t.say('noreply please');
    t.b.working = true; t.b.turnAt = Date.now() + 2; t.b.turnReason = 'Checking on the quests';
    t.prompt(`${PREFIX} noreply please`, 'p3');
    t.stop({}, 'p3');
    assert.equal(left.awaitsReply, true);
    t.prompt('Run one operating cycle as defined in CHARTER.md.', 'p4');
    t.chat.postNote('The backup ran clean.');
    assert.equal(t.vega().at(-1).background, true, 'a cycle\'s note, with an old message still waiting');
    assert.ok(t.chat.status().own, 'and its steps on the paper');
  } finally { t.done(); }
});

// Value: protects=one reply answers every message its turn took in; fails_when=only the first is marked and the rest wait for ever; seam=createChat+createTurns
test('a turn that took in several of the user\'s messages answers all of them with its one reply; a Q answer\'s turn is the user\'s', () => {
  const t = setup();
  try {
    const a = t.say('First'), b = t.say('Second');
    t.prompt(`${PREFIX} Second`);
    t.stop({ last_assistant_message: 'Both done.' });
    assert.equal(a.awaitsReply, false);
    assert.equal(b.awaitsReply, false);
    assert.equal(t.vega().at(-1).replyTo, a.id);
    assert.deepEqual(t.prompt(`${PREFIX} Q3: Merge it (re: "Merge PR #58?")`, 'p2'), { turn: 'user' });
    t.stop({ last_assistant_message: 'Merged.' }, 'p2');
    assert.equal(t.vega().at(-1).text, 'Merged.');
    assert.equal(t.vega().at(-1).replyTo, undefined, 'nothing was waiting');
  } finally { t.done(); }
});

// Value: protects=no fallback: a closing text that never came is an error the user sees, and the message stays theirs to chase; fails_when=it is silently dropped, read from somewhere else, or the message is marked answered; seam=createChat+createTurns
test('a user\'s turn with no closing text: Home says to look at the terminal, and the message stays unanswered', () => {
  for (const end of [{}, { last_assistant_message: '' }, { last_assistant_message: '  \n' }, { last_assistant_message: null }]) {
    const t = setup();
    try {
      const m = t.say('Hello');
      t.prompt(`${PREFIX} Hello`);
      assert.deepEqual(t.stop(end), { reply: null, missing: true });
      const line = t.vega().at(-1);
      assert.equal(line.noReply, true);
      assert.equal(line.text, NO_REPLY_TEXT);
      assert.equal(line.replyTo, undefined);
      assert.equal(m.awaitsReply, true);
      // A later turn of theirs takes it in and answers it
      t.prompt(`${PREFIX} Did you get that?`, 'p2');
      t.stop({ last_assistant_message: 'Yes.' }, 'p2');
      assert.equal(m.awaitsReply, false);
    } finally { t.done(); }
  }
});

// Value: protects=a subagent's ending never shows and never ends Vega's turn; fails_when=a Stop with agent_id is taken as the reply; seam=createTurns
test('a subagent\'s Stop or SubagentStop is ignored; the turn goes on to its own Stop', () => {
  const t = setup();
  try {
    const m = t.say('Research it');
    t.prompt(`${PREFIX} Research it`);
    assert.deepEqual(t.stop({ agent_id: 'a1', agent_type: 'Explore', last_assistant_message: 'Subagent findings: /Users/x/notes' }), { ignored: 'subagent' });
    assert.deepEqual(t.turns.event({ hook_event_name: 'SubagentStop', prompt_id: 'p1', last_assistant_message: 'x' }), { ignored: 'SubagentStop' });
    assert.equal(t.vega().length, 0);
    assert.equal(t.turns.current().user, true);
    t.stop({ last_assistant_message: 'Here is what I found.' });
    assert.equal(t.vega().at(-1).replyTo, m.id);
    // A Stop from another prompt (a spooled copy of one already taken) ends nothing
    t.prompt(`${PREFIX} Next`, 'p2');
    assert.deepEqual(t.stop({ last_assistant_message: 'Old' }, 'p1'), { ignored: 'another turn' });
    assert.equal(t.turns.current().promptId, 'p2');
  } finally { t.done(); }
});

// Value: protects=tell_user in a user's turn doesn't show the reply twice, and is bound to the turn's message as a mid-turn line (Home shows it under that message) without answering it; fails_when=the same words appear twice, the early part answers the message, or it is left unbound; seam=createChat+createTurns
test('tell_user inside a user\'s turn is an earlier part; the closing text is the reply, and the same words become it once', () => {
  const t = setup();
  try {
    const m = t.say('Ship it');
    t.prompt(`${PREFIX} Ship it`);
    t.chat.tellUser('Starting now; about ten minutes.');
    assert.equal(t.vega().at(-1).replyTo, m.id, 'an earlier part is bound to the turn\'s message');
    assert.equal(t.vega().at(-1).midTurn, true, 'as a mid-turn line: it answers nothing');
    assert.equal(m.awaitsReply, true);
    t.stop({ last_assistant_message: 'Shipped.' });
    assert.deepEqual(t.vega().map(x => [x.text, x.replyTo ?? null, !!x.midTurn]), [['Starting now; about ten minutes.', m.id, true], ['Shipped.', m.id, false]]);

    const n = t.say('Again');
    t.prompt(`${PREFIX} Again`, 'p2');
    t.chat.tellUser('Done again.');
    t.stop({ last_assistant_message: 'Done again.' }, 'p2');
    const same = t.vega().filter(x => x.text === 'Done again.');
    assert.equal(same.length, 1, 'shown once');
    assert.equal(same[0].replyTo, n.id);
    assert.equal(same[0].midTurn, undefined, 'become the reply, it is no longer a mid-turn line');
    assert.equal(n.awaitsReply, false);

    // Outside a user's turn tell_user works as before: it answers the oldest waiting message
    const o = t.say('Tell me when it merges');
    t.prompt('[Job board] PR #9 merged', 'p3');
    t.chat.tellUser('It merged.');
    assert.equal(t.vega().at(-1).replyTo, o.id);
  } finally { t.done(); }
});

// Value: protects=set_status still wins until the next tool call, and its own call never flashes "Working"; fails_when=the derived line overrides it at once or set_status's own hook adds a step; seam=createChat+createTurns
test('set_status wins over the derived line until the next tool call', () => {
  const t = setup();
  try {
    const m = t.say('Go');
    t.prompt(`${PREFIX} Go`);
    t.tool('Grep');
    assert.deepEqual(t.tool('mcp__star-quest__set_status', { text: 'x' }), { status: null });
    t.chat.setStatus('Narrowing it down to the cookie code');
    assert.equal(t.chat.status().text, 'Narrowing it down to the cookie code');
    t.tool('Edit', { file_path: '/a/b.js' });
    assert.equal(t.chat.status().text, 'Edit: /a/b.js');
    assert.deepEqual(m.workDetails.map(s => s.text), ['Grep', 'Narrowing it down to the cookie code', 'Edit: /a/b.js']);
  } finally { t.done(); }
});

// Value: protects=the thread keeps the true order: a question the turn asked, then the turn's reply after it (Home and the Log show both); fails_when=the reply is placed ahead of the question; seam=createChat+createTurns
test('a reply goes in at its own time, after a question its own turn asked', () => {
  const t = setup();
  try {
    t.say('Is it ready?');
    t.prompt(`${PREFIX} Is it ready?`);
    t.chat.notifyUser('Merge it?', { choices: ['Merge it', 'Show me first'] });
    t.stop({ last_assistant_message: 'Done. One thing needs you before it ships.' });
    const [q, reply] = t.vega();
    assert.equal(reply.text, 'Done. One thing needs you before it ships.');
    assert.ok(q.q);
    assert.ok(Date.parse(reply.at) >= Date.parse(q.at));
  } finally { t.done(); }
});

// Value: protects=the turn tracking is ready for a message arriving mid-turn (q311e9388); fails_when=it is left waiting with nothing to answer it; seam=createChat+createTurns
test('a user message typed into Vega mid-turn joins that turn: the turn becomes theirs and its reply answers it', () => {
  const t = setup();
  try {
    t.prompt('Run one operating cycle as defined in CHARTER.md.');
    const m = t.say('Quick one: what time is the call?');
    assert.equal(t.turns.current().user, true);
    t.stop({ last_assistant_message: '3pm.' });
    assert.equal(t.vega().at(-1).replyTo, m.id);
  } finally { t.done(); }
});

// Value: protects=a reply whose Stop came while the server was down still arrives; fails_when=the open turn is forgotten across the restart, or the spool is never taken in; seam=two chats on one config dir + readSpool
test('across a restart: the open turn is kept, a spooled Stop is taken in on start, and a second copy is ignored', () => {
  const t = setup();
  try {
    const m = t.say('Long job');
    t.prompt(`${PREFIX} Long job`);
    const spool = join(t.dir, 'hook-spool');
    spoolPayload(spool, { hook_event_name: 'PreToolUse', prompt_id: 'p1', tool_name: 'WebSearch' }, 1);
    spoolPayload(spool, { hook_event_name: 'Stop', prompt_id: 'p1', last_assistant_message: 'Finished while you were restarting.' }, 2);
    spoolPayload(spool, { hook_event_name: 'Stop', prompt_id: 'p1', last_assistant_message: 'Finished while you were restarting.' }, 3);
    writeFileSync(join(spool, 'broken.json'), '{');
    // A new server on the same folder
    const again = setup(t.dir);
    assert.equal(again.turns.current().promptId, 'p1');
    assert.equal(readSpool(spool, p => again.turns.event(p), { log: quiet }), 3);
    assert.deepEqual(readdirSync(spool), [], 'every file is gone, the broken one too');
    const replies = again.vega().filter(x => x.text === 'Finished while you were restarting.');
    assert.equal(replies.length, 1);
    assert.equal(replies[0].replyTo, m.id);
    assert.deepEqual(replies[0].workDetails.map(s => s.text), ['WebSearch']);
    assert.equal(again.turns.current(), null);
  } finally { t.done(); }
});

// Value: protects=the hook script never blocks or fails a turn, prints nothing, hands over only what is used, and spools when the server is down; fails_when=it writes to stdout (the prompt), exits non-zero, sends a tool's result or command, or loses the payload; seam=the script as a child process
test('the hook script: trims, posts with the token, prints nothing, exits 0, and spools when the server is down', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-hook-')));
  const got = [];
  const server = createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { got.push({ auth: req.headers.authorization, body: JSON.parse(b) }); res.statusCode = 204; res.end(); }); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const config = join(dir, 'billion-hook.json'), spool = join(dir, 'hook-spool');
  const run = payload => new Promise(r => { const c = execFile(process.execPath, [HOOK_FILE, '--config', config, '--spool', spool], (err, stdout, stderr) => r({ code: err?.code ?? 0, stdout, stderr })); c.stdin.end(JSON.stringify(payload)); });
  try {
    writeFileSync(config, JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/billion-hook`, token: 'tok' }));
    const pre = { session_id: 's', prompt_id: 'p', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cat /Users/x/.ssh/id_rsa', description: 'Read a key' }, tool_use_id: 't' };
    let r = await run(pre);
    assert.deepEqual(r, { code: 0, stdout: '', stderr: '' });
    assert.equal(got[0].auth, 'Bearer tok');
    assert.deepEqual(got[0].body, { hook_event_name: 'PreToolUse', session_id: 's', prompt_id: 'p', tool_name: 'Bash', tool_use_id: 't', tool_input: { description: 'Read a key' } }, 'the description, not the command');
    r = await run({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: '/x' }, tool_response: { file: 'secret' } });
    assert.deepEqual(got[1].body, { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: '/x' } }, 'one main input value, never the result');
    assert.deepEqual(trim({ hook_event_name: 'UserPromptSubmit', prompt: 'x'.repeat(500) }).prompt.length, 200);
    await run({ hook_event_name: 'PreToolUse', tool_name: 'mcp__claude-in-chrome__browser_batch', tool_input: { actions: [{ name: 'computer', input: { action: 'type', text: 'made-up words', action_summary: 'Fills in the name field' } }] } });
    assert.deepEqual(got[2].body.tool_input, { action_summary: 'Fills in the name field' }, 'the nested sentence, nothing else of the batch');
    // The server is down: spooled, still nothing printed and exit 0
    await new Promise(res => server.close(res));
    r = await run({ hook_event_name: 'Stop', prompt_id: 'p', last_assistant_message: 'The reply' });
    assert.deepEqual(r, { code: 0, stdout: '', stderr: '' });
    const files = readdirSync(spool);
    assert.equal(files.length, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(spool, files[0]), 'utf8')), { hook_event_name: 'Stop', prompt_id: 'p', last_assistant_message: 'The reply' });
    // No config (Vega's gone) or junk on stdin: still exit 0, nothing printed
    rmSync(config);
    assert.deepEqual(await run({ hook_event_name: 'Stop', prompt_id: 'q' }), { code: 0, stdout: '', stderr: '' });
    assert.equal(readdirSync(spool).length, 2);
    const junk = await new Promise(res => { const c = execFile(process.execPath, [HOOK_FILE, '--config', config, '--spool', spool], (err, stdout) => res({ code: err?.code ?? 0, stdout })); c.stdin.end('not json'); });
    assert.deepEqual(junk, { code: 0, stdout: '' });
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=the status line is what the hook says (description, or tool name + main input), cut to one length, with credentials masked; fails_when=a table of sentences returns, a Bash description is filtered or rewritten, a long line isn't cut, or a token reaches Home; seam=statusFor
test('the status line: the hook\'s own words, readable tool name + main input, cut, credentials masked', () => {
  assert.equal(statusFor('Bash', { description: 'Run the tests', command: 'npm test' }), 'Run the tests');
  assert.equal(statusFor('Bash', { description: 'List files in ~/Projects/app', command: 'ls' }), 'List files in ~/Projects/app', 'a path in the description shows');
  assert.equal(statusFor('Bash', { command: 'npm test --watch\n  --verbose' }), 'npm test --watch --verbose', 'no description: the command, on one line');
  assert.equal(statusFor('Bash', {}), 'Bash');
  assert.equal(statusFor('Read', { file_path: '/Users/x/notes.md' }), 'Read: /Users/x/notes.md');
  assert.equal(statusFor('WebSearch', { query: 'weather tomorrow' }), 'WebSearch: weather tomorrow');
  assert.equal(statusFor('Agent', { description: 'Look at the tests', prompt: 'long' }), 'Agent: Look at the tests', 'description comes first');
  assert.equal(statusFor('Grep', { path: '/a', pattern: 'x' }), 'Grep: /a', 'path before pattern');
  assert.equal(statusFor('Glob', { limit: 3 }), 'Glob', 'no main input: just the name');
  assert.equal(statusFor('mcp__claude_ai_Google_Sheets__update_values', { values: [[1]] }), 'Google Sheets: update values');
  assert.equal(statusFor('mcp__claude_ai_Gmail__search_threads', { query: 'from:boss' }), 'Gmail: search threads from:boss');
  assert.equal(statusFor('mcp__star-quest__post_job', { title: 'Fix it' }), 'star quest: post job Fix it');
  assert.equal(statusFor('mcp__star-quest__set_status', { text: 'x' }), null);
  assert.equal(statusFor('mcp__star-quest__tell_user', { text: 'x' }), null);
  // Loading a tool is plumbing: no step, and an mcp__ name never reaches Home (11/25)
  assert.equal(statusFor('ToolSearch', { query: 'select:mcp__star-quest__drop_item' }), null);
  assert.equal(statusFor('Bash', { description: 'Check mcp__claude_ai_Gmail__search_threads works' }), 'Check Gmail: search threads works');
  assert.equal(statusFor('Read', { file_path: '/Users/x/mcp__github__tools.json' }), 'Read: /Users/x/mcp__github__tools.json', 'a path stays as it is');
  assert.equal(statusFor('Bash', { command: 'rm mcp__srv__cache.db' }), 'rm mcp__srv__cache.db', 'a file name too');
  // One limit, at a word, ending with an ellipsis; whitespace collapsed
  const long = statusFor('Bash', { description: `Run ${'the tests and then '.repeat(20)}now` });
  assert.ok(long.length <= LINE_CHARS && long.endsWith('…') && !/\s…$/.test(long), long);
  assert.equal(statusFor('Bash', { description: 'a'.repeat(300) }).length, LINE_CHARS);
  assert.equal(cutLine('  two\n\nlines  '), 'two lines');
  // The one guard: credentials are masked, nothing else
  assert.equal(statusFor('Bash', { description: 'curl with Authorization: Bearer abc123def' }), 'curl with Authorization: Bearer •••');
  assert.equal(statusFor('Bash', { command: 'API_KEY=sk-live-xyz npm run deploy' }), 'API_KEY=••• npm run deploy');
  assert.equal(statusFor('Bash', { command: 'login --password hunter2 --password=hunter2' }), 'login --password hunter2 --password=•••');
  assert.equal(statusFor('WebFetch', { url: 'https://x.test/?token=abcd1234&b=1' }), 'WebFetch: https://x.test/?token=•••');
  assert.equal(statusFor('Read', { file_path: '/a/ghp_abcdefghijklmnopqrstuvwxyz0123456789' }), 'Read: /a/•••');
  assert.equal(statusFor('Read', { file_path: '/Users/alex/.ssh/config' }), 'Read: /Users/alex/.ssh/config', 'paths are not hidden');
  assert.equal(statusFor('WebFetch', { url: 'https://u:hunter2@example.test/cb?access_token=abc123' }), 'WebFetch: https://•••@example.test/cb?access_token=•••');
  assert.equal(statusFor('Bash', { command: 'CLIENT_SECRET=abc123 refresh-token: xyz npm start' }), 'CLIENT_SECRET=••• refresh-token: ••• npm start');
});

// Value: protects=Home says what a browser step does, from the one value the hook sends; fails_when=a bare tool name ("claude in chrome: computer") reaches Home, typed text or the rest of a step's input is sent, or the hook and the status line disagree; seam=trim+statusFor
test('browser steps: the hook sends one value, and the status line says what the step does', () => {
  const chrome = 'mcp__claude-in-chrome__';
  const check = (tool, input, sent, line) => {
    const trimmed = trim({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input }).tool_input;
    assert.deepEqual(trimmed, sent, `sent for ${tool}`);
    assert.equal(statusFor(tool, trimmed), line);
    assert.equal(statusFor(tool, input), line, 'the same from the whole input');
  };
  const says = s => ({ action_summary: s });
  check(`${chrome}computer`, { action: 'left_click', coordinate: [10, 20], tabId: 1, action_summary: 'Opens the settings page' }, says('Opens the settings page'), 'Opens the settings page');
  check(`${chrome}computer`, { action: 'screenshot', tabId: 1 }, says('Looking at the page'), 'Looking at the page');
  check(`${chrome}computer`, { action: 'wait', duration: 2 }, says('Looking at the page'), 'Looking at the page');
  check(`${chrome}computer`, { action: 'type', text: 'made-up words' }, says('Working in the browser'), 'Working in the browser');
  check(`${chrome}find`, { query: 'the save button' }, says('Reading the page'), 'Reading the page');
  check('mcp__Claude_Browser__read_page', {}, says('Reading the page'), 'Reading the page');
  check(`${chrome}navigate`, { url: 'https://example.test/docs', tabId: 1 }, { url: 'https://example.test/docs' }, 'Opening https://example.test/docs');
  check(`${chrome}navigate`, { url: 'back' }, { url: 'back' }, 'Going back');
  check(`${chrome}navigate`, { url: 'https://example.test/', action_summary: 'Opens the example home page' }, says('Opens the example home page'), 'Opens the example home page');
  const shot = { name: 'computer', input: { action: 'screenshot' } };
  const go = { name: 'navigate', input: { url: 'https://example.test/a' } };
  const click = { name: 'computer', input: { action: 'left_click', action_summary: 'Presses Save' } };
  check(`${chrome}browser_batch`, { actions: [go, shot, click, { name: 'computer', input: { action_summary: 'Closes the box' } }] }, says('Presses Save'), 'Presses Save');
  check(`${chrome}browser_batch`, { actions: [shot, go] }, { url: 'https://example.test/a' }, 'Opening https://example.test/a');
  check(`${chrome}browser_batch`, { actions: [shot] }, says('Looking at the page'), 'Looking at the page');
  check(`${chrome}browser_batch`, { actions: [{ name: 'get_page_text', input: {} }] }, says('Reading the page'), 'Reading the page');
  check(`${chrome}browser_batch`, { actions: [shot, { name: 'computer', input: { action: 'left_click' } }] }, says('Working in the browser'), 'Working in the browser');
  assert.equal(statusFor(`${chrome}computer`, says('Types token=abcd1234 into the field')), 'Types token=••• into the field');
  assert.equal(statusFor(`${chrome}tabs_context_mcp`), 'Working in the browser');
});

// Value: protects=a reply shows or offers a local file only from the allowed folders, and any other path is never served; fails_when=a path outside them (or a symlink leading out) is handed to the Backpack; seam=allowedRoots+localFiles
test('files in a reply: only from the Backpack, the desk\'s scratch folder or Vega\'s scratchpad; other paths stay plain text', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-allow-'))), tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sq-tmp-')));
  try {
    mkdirSync(join(dir, 'billion', 'scratch'), { recursive: true });
    mkdirSync(join(dir, 'attachments', 'abc'), { recursive: true });
    const roots = allowedRoots({ configDir: dir, uid: 501, tmp });
    const pad = join(tmp, 'claude-501', join(dir, 'billion').replace(/[^a-zA-Z0-9]/g, '-'), 'sess', 'scratchpad');
    mkdirSync(pad, { recursive: true });
    const chart = join(pad, 'chart.png'), sheet = join(dir, 'billion', 'scratch', 'sheet.pdf'), mine = join(dir, 'attachments', 'abc', 'a.txt');
    const secret = join(dir, 'chat.json'), escape = join(pad, 'escape.png');
    for (const f of [chart, sheet, mine, secret]) writeFileSync(f, 'x');
    symlinkSync(secret, escape);
    assert.equal(insideAllowed(chart, roots), chart);
    assert.equal(insideAllowed(escape, roots), null, 'a symlink out of the scratchpad is outside');
    assert.equal(insideAllowed(secret, roots), null);
    assert.equal(insideAllowed('relative/x.png', roots), null);
    const r = localFiles(`Chart:\n\n![the chart](${chart})\n\nThe [sheet](${sheet}), your [note](file://${mine}), and [chat](${secret}) and ![x](${escape}) and ![gone](${pad}/none.png).`, roots);
    assert.deepEqual(r.paths, [chart, sheet, mine]);
    assert.equal(r.text, `Chart:\n\nThe sheet, your note, and [chat](${secret}) and ![x](${escape}) and ![gone](${pad}/none.png).`);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(tmp, { recursive: true, force: true }); }
});

// Value: protects=a picture in Claude Code's current scratchpad (/private/tmp/claude-<uid>/s/<digits>/scratchpad) shows, as one in the older
//   one does, and nothing else under claude-<uid> or /tmp opens up; fails_when=the new form stays plain text, or another uid's folder, a
//   non-numeric s/<x>, a folder beside scratchpad, or a symlink out of a scratchpad is let through; seam=allowedRoots+insideAllowed+localFiles
test('files in a reply: both scratchpad layouts, this uid only, digits only, and never a link out of one', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-pads-'))), tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sq-padtmp-')));
  try {
    mkdirSync(join(dir, 'billion'), { recursive: true });
    const roots = allowedRoots({ configDir: dir, uid: 501, tmp });
    const at = (...p) => { const f = join(tmp, ...p); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, 'x'); return f; };
    const fresh = at('claude-501', 's', '123456789012', 'scratchpad', 'office', 'strips.png');
    const older = at('claude-501', join(dir, 'billion').replace(/[^a-zA-Z0-9]/g, '-'), 'sess', 'scratchpad', 'chart.png');
    const otherUid = at('claude-502', 's', '123456789012', 'scratchpad', 'strips.png');
    const notDigits = at('claude-501', 's', 'abc123', 'scratchpad', 'strips.png');
    const besidePad = at('claude-501', 's', '123456789012', 'tasks', 'out.png');
    const loose = at('claude-501', 'loose.png'), top = at('top.png');
    const secret = join(dir, 'chat.json');
    writeFileSync(secret, '{}');
    const escape = join(tmp, 'claude-501', 's', '123456789012', 'scratchpad', 'escape.png');
    symlinkSync(secret, escape);
    // A scratchpad folder that is itself a link elsewhere is not a real scratchpad
    mkdirSync(join(tmp, 'claude-501', 's', '999'), { recursive: true });
    symlinkSync(join(dir, 'billion'), join(tmp, 'claude-501', 's', '999', 'scratchpad'));
    writeFileSync(join(dir, 'billion', 'notes.md'), 'x');
    const linkedPad = join(tmp, 'claude-501', 's', '999', 'scratchpad', 'notes.md');

    assert.equal(insideAllowed(fresh, roots), fresh, 'the current layout');
    assert.equal(insideAllowed(older, roots), older, 'the older layout still');
    for (const [p, why] of [[otherUid, 'another uid'], [notDigits, 'a non-numeric s/<x>'], [besidePad, 'beside the scratchpad'], [loose, 'claude-<uid> itself'], [top, '/tmp itself'], [escape, 'a symlink out of the scratchpad'], [linkedPad, 'a scratchpad that is a link elsewhere'], [join(tmp, 'claude-501', 's', '123456789012', 'scratchpad', 'none.png'), 'no such file']]) {
      assert.equal(insideAllowed(p, roots), null, why);
    }
    const r = localFiles(`The strips:\n\n![x](${fresh})\n\nand ![y](${otherUid}).`, roots);
    assert.deepEqual(r.paths, [fresh]);
    assert.equal(r.text, `The strips:\n\nand ![y](${otherUid}).`);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(tmp, { recursive: true, force: true }); }
});

// Value: protects=a picture in the closing text reaches Home as a file in the Backpack; fails_when=the path is shown raw or the copy isn't made; seam=createChat+createTurns with a real Backpack
test('a reply\'s picture from an allowed folder is copied into the Backpack and carried as the message\'s files', () => {
  const t = setup();
  try {
    mkdirSync(join(t.dir, 'billion', 'scratch'), { recursive: true });
    const png = join(t.dir, 'billion', 'scratch', 'chart.png');
    writeFileSync(png, 'png');
    t.say('Show me the chart');
    t.prompt(`${PREFIX} Show me the chart`);
    t.stop({ last_assistant_message: `Here:\n\n![chart](${png})` });
    const reply = t.vega().at(-1);
    assert.equal(reply.text, 'Here:');
    assert.equal(reply.files.length, 1);
    assert.equal(reply.files[0].name, 'chart.png');
    assert.ok(existsSync(join(t.dir, 'attachments', reply.files[0].id, 'chart.png')));
  } finally { t.done(); }
});

// Value: protects=a mid-turn line binds only to a message still waiting for its reply, and a closing text that repeats a mid-turn
//   line answering nothing loses that binding; fails_when=a question asked after Vega answered the message is shown under it, or the
//   repeated line becomes what reads as that message's reply; seam=createChat+createTurns
test('a mid-turn line binds to a message still waiting; repeated as a closing text that answers nothing, it loses the binding', () => {
  const t = setup();
  try {
    const m = t.say('Check the certificates');
    t.prompt(`${PREFIX} Check the certificates`);
    t.chat.tellUser('Looking now.');
    assert.deepEqual([t.vega().at(-1).replyTo, t.vega().at(-1).midTurn], [m.id, true], 'mid-turn, while the message waits: bound');
    t.chat.tellUser('All three renew in May.', m.id); // answered early, by reply_to
    assert.equal(m.awaitsReply, false);
    t.chat.notifyUser('Renew them now?', { choices: ['Yes', 'No'] });
    const q = t.vega().at(-1);
    assert.equal(q.replyTo, undefined, 'the message has its answer: a question after it is not bound to it');
    assert.equal(q.midTurn, undefined);
    t.stop({ last_assistant_message: 'Looking now.' }); // the closing text repeats the first line, and answers nothing
    const same = t.vega().filter(x => x.text === 'Looking now.');
    assert.equal(same.length, 1);
    assert.equal(same[0].replyTo, undefined, 'the reply answers nothing: its mid-turn binding goes');
    assert.equal(same[0].midTurn, undefined);

    // Still waiting when the turn ends: the repeated line is the message's reply
    const n = t.say('Ping the venue');
    t.prompt(`${PREFIX} Ping the venue`, 'p2');
    t.chat.tellUser('Calling them now.');
    assert.equal(t.vega().at(-1).replyTo, n.id);
    t.stop({ last_assistant_message: 'Calling them now.' }, 'p2');
    assert.deepEqual(t.vega().filter(x => x.text === 'Calling them now.').map(x => [x.replyTo, !!x.midTurn]), [[n.id, false]]);
  } finally { t.done(); }
});
