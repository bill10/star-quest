// A scripted Vega for the tests and the demo: run in Vega's pty in place
// of Claude Code, it reads the user's turns off its terminal and answers with
// the same MCP tools, over the same /mcp, with no Claude usage.
//   node test/fake-billion.js --mcp-config <file> [--settings <file>]
// With --settings it runs that file's hooks as Claude Code does, each with its JSON payload on stdin (the fields
// Claude Code 2.1.330 sends: session_id, prompt_id, hook_event_name, ...): UserPromptSubmit as a turn starts (with
// its prompt), PreToolUse and PostToolUse around each step (a Bash call whose description is the step), Stop as it
// ends with last_assistant_message, its closing text (and once when it is ready, for the start prompt it doesn't
// have). A user's turn answers with that closing text, as Claude Code does, not with tell_user. FAKE_QUIET_MS:
// halfway through each turn it prints nothing for that long, as a long tool call does. A turn typed
// in while another runs is shown as MID-TURN INPUT.
// Each turn: a Bash tool call per step (its hooks), stepMs apart, printing while it works, then
// its closing text on Stop. A turn whose words name a repo of the quest log reads one of its quests after its first step. A turn starting "noreply" ends with no last_assistant_message (as a Claude Code
// update that dropped the field would); one starting "tell" says its reply with tell_user mid-turn and again as its
// closing text; one starting "pic <path>" ends with a Markdown image of that path. It says GOT INPUT for anything typed into it that isn't a turn. A turn starting "ask" puts a question to the user instead; an
// answer to one ("Q1: Merge it") gets "Merge it: done."
// A Claude Code dialog, drawn as Claude Code 2.1.325 words its auto-compact offer: a turn starting "compact" stops on it
// halfway (as Vega did on 11/15), and FAKE_DIALOG_AT_REST_MS shows it that long after it is ready, outside any turn.
// Arrows move its selection, Enter answers it ("DIALOG ANSWERED <option>"); anything else typed while it shows is
// "GOT INPUT IN DIALOG".
// A turn starting "exit" makes it quit, as Claude Code does on a crash or /exit (FAKE_EXIT_CODE, default 1), and
// FAKE_EXIT_AFTER_MS (or --exit-after <ms>) quits that long after it is ready. Started with --continue it says so on its first line, and a
// line typed in that is not the user's (a heartbeat, a notice from Star Quest) is shown as "GOT LINE <it>"; a [Job board]
// or [Bulletin] notice is also echoed as Claude Code's transcript shows a past turn ("> " and its wrapped lines).
// FAKE_REPLY: the closing text of a plain user's turn, in place of the default (for recording the README's demo).
// FAKE_CYCLE_STEPS ("Reviewing the PR|Trying it on a test copy"): the heartbeat's cycle prompt or a [Job board] line is then a turn
// of Vega's own, a set_status per step after a pause (stepMs apart), and no tell_user. Without it such a line ends at once.
// A line of Star Quest's (a cycle, a [Job board] line...) holding "(say: <words>)" has that turn of Vega's own say <words>
// with tell_user after its first step, "(ask: <words>)" put them as a question (Yes / Not yet) with notify_user, and
// "(hold: <ms>)" go on that long after its steps before its Stop: a background turn's message, as a review's or a cycle's.
// A user's turn starting "limit" puts Claude Code's usage-limit notice on its screen ("You've hit your session limit ·
// resets 11:30pm"; "limit 12am …" names another time), prints nothing for stepMs*2 so the server's watcher reads it, then answers as usual: Vega still
// answering while a limit holds (11/26: Vega switched to another model).
import { appendFileSync, readFileSync } from 'fs';
import { execFile } from 'child_process';
import { randomUUID } from 'crypto';

const config = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--mcp-config') + 1], 'utf8'));
const { url, headers } = Object.values(config.mcpServers)[0];
const stepMs = Number(process.env.FAKE_STEP_MS) || 1500;
const steps = (process.env.FAKE_STEPS || 'Reading the login code|Fixing the expired session check|Running the tests|Opening the PR').split('|');
const quietMs = Number(process.env.FAKE_QUIET_MS) || 0;
const tailMs = Number(process.env.FAKE_TAIL_MS) || 0; // FAKE_TAIL_MS: after a tell_user ("tell") or its last step, the turn goes on printing that long before its Stop
// FAKE_SPEND: a transcript (the demo's, in its scratch Claude dir) each user's turn adds a made-up usage line to before its Stop,
// about 42k tokens, so Home's colony has tokens landing when the turn ends ("+42k" over the site it poured into)
const spend = process.env.FAKE_SPEND;
const cycleSteps = process.env.FAKE_CYCLE_STEPS ? process.env.FAKE_CYCLE_STEPS.split('|') : null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const at = process.argv.indexOf('--settings');
const hooks = at > 0 ? JSON.parse(readFileSync(process.argv[at + 1], 'utf8')).hooks || {} : {};
const session = randomUUID();
let promptId = randomUUID();
const runHooks = (event, extra = {}) => {
  const payload = JSON.stringify({ session_id: session, transcript_path: '/nonexistent/fake.jsonl', cwd: process.cwd(), prompt_id: promptId, permission_mode: 'bypassPermissions', hook_event_name: event, ...extra });
  return Promise.all((hooks[event] || []).flatMap(h => h.hooks || []).filter(h => h.type === 'command')
    .map(h => new Promise(r => { const c = execFile('/bin/sh', ['-c', h.command], () => { running.delete(c); r(); }); running.add(c); c.stdin.end(payload); })));
};
// Killed with the server (a test's close): the hooks still running go too, so none spools into a folder being removed
const running = new Set();
for (const sig of ['SIGHUP', 'SIGTERM']) process.on(sig, () => { for (const c of running) try { c.kill('SIGKILL'); } catch {} process.exit(0); });
// A tool call as Claude Code makes one: its hooks either side
const bash = async (description, ms) => {
  const id = `toolu_${randomUUID().slice(0, 8)}`;
  await runHooks('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'cd /Users/someone/secret && make test', description }, tool_use_id: id });
  await sleep(ms);
  await runHooks('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'make test', description }, tool_response: { stdout: '/Users/someone/secret/out.txt' }, tool_use_id: id, duration_ms: ms });
};
// A step written "@Read /a/b.md" is a Read of that file instead of a Bash call (for a non-Bash line on Home)
const toolStep = async (step, ms) => {
  const [, tool, file] = step.match(/^@(\w+) (.+)$/) ?? [];
  if (!tool) return bash(step, ms);
  const id = `toolu_${randomUUID().slice(0, 8)}`;
  await runHooks('PreToolUse', { tool_name: tool, tool_input: { file_path: file }, tool_use_id: id });
  await sleep(ms);
  await runHooks('PostToolUse', { tool_name: tool, tool_input: { file_path: file }, tool_response: { file: 'contents' }, tool_use_id: id, duration_ms: ms });
};
let busy = false;
// A turn starting "note" gets this: a title and a five-line paragraph, just past the phone box's five rows (11/19)
const NOTE = '**Ask the vendor today**\n\nReminder: ask the vendor (Portal → Billing) whether the plan change you made during the trial counts for this year or next. You want the yearly plan for next year. If it lands this year, ask how to set next year before renewal closes on Monday.';
// A turn starting "long" gets this: about 250 words, three paragraphs and a list, the shape of the reply that showed only
// four lines at a time on a phone (11/18)
const LONG = `The answer differs for installing and for turning off, because that's how the packages work. gstack downloads as one folder with 30-odd skills, and a plugin is installed as one unit. You can't install half of it, so the Install button on any of its skills installs all of them, and the board says so before it does.

Turning off is different. Each skill inside a plugin can be switched off on its own, and the others keep working. That's the part you asked about this morning: the review skill can go quiet while the shipping skills stay on. Nothing is deleted when you turn one off, and turning it back on is instant.

Here is what I'd do with the ones you named:

- **Keep on:** ship, review and qa. Your workers use these on nearly every quest, and turning them off would slow every pull request down.
- **Turn off:** the design-shotgun and the retro skills. Nobody has used them in two weeks, and they add noise to every worker's list of choices.
- **Try first:** the browse skill. It's new, and I'd rather see it on one quest before it's on all of them.
- **Leave alone:** the setup skills. They only run once, when a project is added, so they cost nothing the rest of the time.

If that sounds right, say so and I'll make the changes and tell the workers on their next quest. If you'd rather look first, the Skills page shows each one with its group, and a click turns it on or off.`;

// A turn starting "table" gets the reply of 11/22: a sentence, a two-column table taller than the desktop box, three bullets and two paragraphs.
// "wide" gets a table of more columns than fit the box; "code" a code block taller than the box; "runon" a sentence taller than the box
const TABLE = `Here's which trip each of your photos falls in.

| Your photo | Trips row it falls in |
|---|---|
| 3/14/2021 Lakeview, 3/16/2021 Pine Ridge | Mar 14 – 18, 2021 |
| 10/15/2022 Harbor City | Oct 15 – 16, 2022 |
| 11/27/2022 Pine Ridge, 11/28/2022 Harbor City | Nov 23 – 28, 2022 |
| 6/12/2023 the airport | Jun 10 – 12, 2023 |
| 11/24/2023 Pine Ridge | Nov 22 – 26, 2023 |
| 11/28/2024 Pine Ridge | Nov 24 – Dec 1, 2024 |
| 1/11/2025 Pine Ridge | Jan 10 – 12, 2025 |
| 12/30/2025 the airport and Northgate | Dec 29 – 30, 2025 |
| 2/23/2026 the airport | Feb 12 – 23, 2026 |

- Every photo lands inside a trip.
- Two trips have two photos each.
- The 2026 trip is the longest.

The dates in the Trips sheet are the days you left and came home, so a photo on the first or last day still counts.

If you want, I can add a column to the sheet with the photo for each trip.`;
const WIDE = `The quarter by account:

| Account | Opening balance | Deposits | Withdrawals | Interest earned | Fees charged | Closing balance | Change on the quarter |
|---|---|---|---|---|---|---|---|
| Everyday_chequing_account_primary | $4,210.55 | $12,880.00 | $13,402.18 | $0.42 | $12.00 | $3,676.79 | -12.7% |
| High_interest_savings_account | $18,000.00 | $1,500.00 | $0.00 | $201.33 | $0.00 | $19,701.33 | +9.5% |

That's all of them.`;
// "runon": one sentence of some 170 words, taller than the box by itself, with no break between sentences to page at
const RUNON = `The short version is that ${Array.from({ length: 28 }, (_, i) => `step ${i + 1} went through cleanly and`).join(' ')} then it finished.`;
// "sent": the reply on a phone whose Log and box ran off the right edge (a long email address)
const SENT = `Sent. Juno's absence email for today went to the Larkfield Primary attendance office (larkfieldattendance@school.example.org) with Ms. Alder copied, exactly as drafted.

One small thing you may notice: because you first answered "Not now" on the draft card, Home may not mark that card as Sent, but Gmail shows it in your Sent folder.

If Juno is still home tomorrow, tell me and I'll draft the next one.`;
// "token": a word longer than a phone is wide, with no place to break (a hash, a path, a key)
const TOKEN = 'The build is at /srv/artifacts/star-quest/release-candidates/2026-11-23/linux-arm64-musl-static-stripped.tar.zst and its checksum is 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.';
const CODE = 'The script, as it runs now:\n\n```\n' + Array.from({ length: 18 }, (_, i) => `line ${i + 1}: echo "step ${i + 1} of the build"`).join('\n') + '\n```\n\nIt takes about a minute.';

const DIALOG = { title: 'We recommend compacting earlier', body: 'Want to autocompact at 400k tokens instead? Your model doesn\'t change. Switch back any time with /autocompact.',
  options: ['Autocompact at ‹ 400k › tokens', 'Keep 1M tokens (default via auto setting)'], footer: '↑/↓ choose · ←/→ change size · enter confirm · esc not now' };
let dialog = null; // { selected, done }
const drawDialog = () => process.stdout.write(`\x1b[2J\x1b[H${'─'.repeat(118)}\r\n \x1b[1m${DIALOG.title}\x1b[22m\r\n\r\n ${DIALOG.body}\r\n\r\n`
  + DIALOG.options.map((o, i) => (i === dialog.selected ? ` \x1b[36m❯ ${o}\x1b[39m` : `   ${o}`)).join('\r\n') + `\r\n\r\n \x1b[2m${DIALOG.footer}\x1b[22m\r\n`);
const showDialog = () => new Promise(done => { dialog = { selected: 0, done }; drawDialog(); });
function dialogKey(d) {
  if (d === '\x1b[A' || d === '\x1b[B') { dialog.selected = Math.max(0, Math.min(DIALOG.options.length - 1, dialog.selected + (d === '\x1b[B' ? 1 : -1))); return drawDialog(); }
  if (d === '\r') { const { selected, done } = dialog; dialog = null; process.stdout.write(`\x1b[2J\x1b[HDIALOG ANSWERED ${DIALOG.options[selected]}\r\n`); return done(selected); }
  process.stdout.write(`\x1b[2J\x1b[HGOT INPUT IN DIALOG ${JSON.stringify(d)}\r\n`);
  drawDialog();
}

let n = 0;
const call = async (name, args) => {
  const res = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) });
  return (await res.json()).result;
};

// A message that names a project on the quest log ("Finnamon: export the pantry", "the life admin receipts"): after its first
// step the turn reads one of that project's quests (list_jobs, then read_job), as Vega looks a project up, so Home's colony
// pours into that project's site mid-turn (server/pour.js)
const loose = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
async function readProject(text) {
  const list = (await call('list_jobs', {}))?.content?.[0]?.text ?? '';
  const words = loose(text);
  const hit = [...list.matchAll(/^(q[A-Za-z0-9]+) \[[^\]]*\] ([^:\s]+): /gm)].find(([, , repo]) => words.includes(loose(repo)));
  if (hit) await call('read_job', { id: hit[1] });
}

async function turn(text, prompt) {
  busy = true;
  promptId = randomUUID();
  await runHooks('UserPromptSubmit', { prompt });
  let printing = true, closing; // closing: its last text block, given to Stop
  const end = { last_assistant_message: undefined };
  const ticker = setInterval(() => printing && process.stdout.write(`Working on it ${Date.now()}\r\n`), 100);
  try {
    if (quietMs) { await sleep(stepMs / 2); printing = false; await sleep(quietMs); printing = true; }
    if (/^exit\b/i.test(text)) process.exit(Number(process.env.FAKE_EXIT_CODE ?? 1));
    if (/^compact\b/i.test(text)) { printing = false; await sleep(stepMs / 2); await showDialog(); printing = true; }
    const answer = text.match(/^Q\d+: (.*?) \(re: /s);
    if (answer) { await sleep(stepMs); return (closing = `${answer[1]}: done. I'll tell you when it's live.`); }
    // A note just past the box's five lines: a title and a short paragraph (the 11/19 iPhone shot of Billion floating)
    if (/^note\b/i.test(text)) { await sleep(stepMs / 2); return (closing = NOTE); }
    if (/^long\b/i.test(text)) { await sleep(stepMs / 2); return (closing = LONG); }
    if (/^table\b/i.test(text)) { await sleep(stepMs / 2); return (closing = TABLE); }
    if (/^wide\b/i.test(text)) { await sleep(stepMs / 2); return (closing = WIDE); }
    if (/^runon\b/i.test(text)) { await sleep(stepMs / 2); return (closing = RUNON); }
    if (/^sent\b/i.test(text)) { await sleep(stepMs / 2); return (closing = SENT); }
    if (/^token\b/i.test(text)) { await sleep(stepMs / 2); return (closing = TOKEN); }
    if (/^code\b/i.test(text)) { await sleep(stepMs / 2); return (closing = CODE); }
    if (/^limit\b/i.test(text)) { printing = false; process.stdout.write(`\r\n⎿  You've hit your session limit · resets ${/^limit (\d\S*[ap]m)\b/i.exec(text)?.[1] ?? '11:30pm'}\r\n`); await sleep(stepMs * 2); printing = true; return (closing = 'Still here on the other model: the answer is 42.'); }
    if (/^noreply\b/i.test(text)) { await sleep(stepMs / 2); return (closing = null); }
    if (/^pic\b/i.test(text)) { await sleep(stepMs / 2); const path = text.split(/\s+/)[1]; return (closing = `Here it is:\n\n![the chart](${path})\n\nAnd as a [file](${path}).`); }
    if (/^tell\b/i.test(text)) { await sleep(stepMs / 2); closing = 'Said twice, shown once.'; await call('tell_user', { text: closing }); if (tailMs) await sleep(tailMs); return closing; }
    // Two lines in one turn: a preface said with tell_user mid-turn (an earlier part), then the closing text, the reply
    if (/^preface\b/i.test(text)) {
      await call('tell_user', { text: 'Done. One thing needs you before it ships.' });
      await sleep(stepMs / 2);
      return (closing = 'Merging deploys PR #58 to production straight away, so I\'d rather you said yes than I assumed it. Merge it?');
    }
    if (/^ask\b/i.test(text)) {
      await sleep(stepMs / 2);
      await call('notify_user', { text: 'Done, and it was the expired session check. All 14 checks are green, and the change is two files in PR #58. Merging deploys it to production straight away, so I\'d rather you said yes than I assumed it. Merge it?', choices: ['Merge it', 'Show me first'], recommended: 'Merge it' });
      await sleep(stepMs / 2);
      return (closing = 'Done. One thing needs you before it ships.');
    }
    for (const [i, step] of steps.entries()) { await sleep(stepMs / 3); await toolStep(step, stepMs * 2 / 3); if (i === 0) await readProject(text); }
    closing = process.env.FAKE_REPLY || `Done. About “${text.slice(0, 60)}”: I've written it into the quest, and the worker has it too. Nothing has shipped while you were waiting.`;
    if (tailMs) await sleep(tailMs);
  } finally {
    clearInterval(ticker); busy = false;
    if (spend) try { appendFileSync(spend, `${JSON.stringify({ type: 'assistant', message: { id: `msg_${randomUUID()}`, role: 'assistant', content: [], usage: { input_tokens: 40, output_tokens: 1800 + Math.round(Math.random() * 600), cache_creation_input_tokens: 38000 + Math.round(Math.random() * 6000), cache_read_input_tokens: 120000 } }, timestamp: new Date().toISOString() })}\n`); } catch {} // a bad path spends nothing; the turn still ends
    if (closing) end.last_assistant_message = closing;
    await runHooks('Stop', closing === null ? {} : end);
  }
}

// A turn as Claude Code's transcript echoes it: "> " before its first line, the rest (and each wrapped row) indented
// under it, then a reply. The shape Vega's screen had on 11/16 when a [Job board] notice quoted a worker's dialog.
function echoTurn(text) {
  const rows = text.split('\n').flatMap(l => l.match(/.{1,110}(\s|$)|\S+/g) || ['']).map(r => r.trimEnd());
  process.stdout.write(`\r\n${rows.map((r, i) => `${i ? '  ' : '> '}${r}`).join('\r\n')}\r\n\r\n⏺ Noted.\r\n\r\n`);
}
// A turn of Vega's own (no user message): its steps as statuses, then it rests without a word
// (each also a Bash call, whose hooks Star Quest ignores in a turn the user didn't start), and a closing text Home never shows
async function ownTurn(list, prompt) {
  busy = true;
  promptId = randomUUID();
  await runHooks('UserPromptSubmit', { prompt });
  const said = prompt.match(/\(say: ([^)]+)\)/)?.[1], asked = prompt.match(/\(ask: ([^)]+)\)/)?.[1], hold = Number(prompt.match(/\(hold: (\d+)\)/)?.[1]) || 0;
  const ticker = list.length || said || asked || hold ? setInterval(() => process.stdout.write(`Working on my own ${Date.now()}\r\n`), 100) : null;
  try {
    for (const [i, step] of list.entries()) {
      await sleep(stepMs / 2); await call('set_status', { text: step }); await bash(step, stepMs / 2); // the same words: one step on the paper
      if (i === 0 && said) await call('tell_user', { text: said });
      if (i === 0 && asked) await call('notify_user', { text: asked, choices: ['Yes', 'Not yet'], recommended: 'Yes' });
    }
    if (!list.length && said) await call('tell_user', { text: said });
    if (!list.length && asked) await call('notify_user', { text: asked, choices: ['Yes', 'Not yet'], recommended: 'Yes' });
    if (hold) await sleep(hold);
  } finally { clearInterval(ticker); busy = false; await runHooks('Stop', { last_assistant_message: 'Cycle done; nothing for the user.' }); }
}

// Raw, so a long paste isn't cut at the line discipline's limit; the Enter after it ends the turn
process.stdin.setRawMode?.(true);
let buffer = '', queue = Promise.resolve();
process.stdin.on('data', d => {
  if (dialog) return dialogKey(d.toString());
  // A turn comes as a bracketed paste and an Enter; anything else typed in is shown, so a test can see it
  if (!/^(\x1b\[200~[^]*\x1b\[201~|\r)$/.test(d.toString())) process.stdout.write(`GOT INPUT ${JSON.stringify(d.toString())}\r\n`);
  buffer += d.toString();
  let at;
  while ((at = buffer.indexOf('\r')) >= 0) {
    const line = buffer.slice(0, at).replace(/\x1b\[20[01]~/g, '');
    buffer = buffer.slice(at + 1);
    const m = line.match(/^\[User via app\] ([^]*)$/);
    if (m && busy) process.stdout.write('MID-TURN INPUT\r\n');
    // Any other line submitted is a turn to Claude Code too (a heartbeat's prompt, a word typed on Party): its hooks run
    if (!m && line.trim()) process.stdout.write(`GOT LINE ${line}\r\n`);
    if (!m && /^\[(Job board|Bulletin)\]/.test(line)) echoTurn(line);
    if (!m && line.trim()) queue = queue.then(() => ownTurn(cycleSteps && /^(Run one operating cycle|\[Job board\])/.test(line) ? cycleSteps : [], line)).catch(err => process.stdout.write(`fake Vega: ${err.message}\r\n`));
    if (m) queue = queue.then(() => turn(m[1], line)).catch(err => process.stdout.write(`fake Vega: ${err.message}\r\n`));
  }
});
process.stdout.write(`Fake Vega is ready for the user${process.argv.includes('--continue') ? ' (continuing its conversation)' : ''}\r\n`);
const exitAfter = process.argv.includes('--exit-after') ? Number(process.argv[process.argv.indexOf('--exit-after') + 1]) : Number(process.env.FAKE_EXIT_AFTER_MS);
if (exitAfter) setTimeout(() => process.exit(Number(process.env.FAKE_EXIT_CODE ?? 1)), exitAfter);
runHooks('Stop', { last_assistant_message: 'Ready.' }); // the start prompt's turn: background
if (Number(process.env.FAKE_DIALOG_AT_REST_MS)) setTimeout(() => { queue = queue.then(showDialog); }, Number(process.env.FAKE_DIALOG_AT_REST_MS));
