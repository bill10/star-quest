// A scripted worker for the tests and the demo: run in the worker's pty in place
// of Claude Code, in the quest's worktree, it does a little real git work and
// finishes with the same MCP tools over the same /mcp. No Claude usage.
//   node test/fake-worker.js --mcp-config <file> <prompt>
// The prompt (the card) steers it: "FAKE:wait" works until killed, "FAKE:exit"
// quits without finishing, "FAKE:steps=One|Two" are its set_step lines, "FAKE:dialog" stops on a Claude Code
// permission dialog after them (arrows and Enter answer it: "DIALOG ANSWERED <option>", then it goes on), "FAKE:error"
// prints a 529 overloaded API error after them and waits, as Claude Code does, and "FAKE:limit" a usage limit.
// "FAKE:ship" ends a quest that needs a pull request as a real worker told to "run /ship" did on Claude Code 2.1.331:
// its Skill(ship) refused, the turn over, and Claude Code's input box suggesting "/ship" in dim text. With
// "FAKE:ship-ask" it calls ask_for_ship first. The box then takes typed keys as Claude Code's does, and Enter on
// "/ship" in it starts /ship ("SHIP STARTED"), which finishes with the PR URL. "FAKE:busy" keeps it working ("esc to
// interrupt") for FAKE_BUSY_MS first, and an Enter then is lost as a keypress in a closing turn can be;
// "FAKE:noghost" leaves the box empty, as Claude Code does as often as not; "FAKE:drop-enter" loses the first Enter on an idle box; "FAKE:deaf" never takes an Enter.
// A pasted line (Vega's typeTo) starts a turn in the box ("esc to interrupt" until killed). "FAKE:swallow" never draws
// keys typed into the box; "FAKE:draft" leaves someone's half-typed text in it; "FAKE:ship-fail" has /ship fail partway
// and leave itself suggested again, with no PR; "FAKE:blocker=bash" runs a command after its Skill(ship) and reports the
// failure, "FAKE:blocker=finish" calls finish_job with no PR (refused). "FAKE:slow-echo" draws typed keys 600 ms late,
// and an Enter within 350 ms of "/ship" showing is eaten by the slash menu still drawing ("EARLY ENTER"); "FAKE:rebusy"
// starts a turn as "/ship" shows, and an Enter during it is lost ("BUSY ENTER").
// "FAKE:perm" asks permission as Claude Code 2.1.333 does under an ask rule: its prompt drawn ("Do you want to create
// settings.json?") while it runs the PermissionRequest hook from its --settings, as Claude Code runs it. A decision
// clears the prompt ("PERMISSION allow" / "PERMISSION deny: <message>"); none leaves it for keys ("HOOK GAVE NO
// DECISION" over it). "FAKE:notify" runs its Notification hook (permission_prompt) and draws a question the screen's
// patterns don't know; a key answers it ("NOTICE ANSWERED"), and it works a moment ("esc to interrupt") before going on.
// It says which conversation it is (--session-id, or --resume after a restart) when it is ready. Otherwise it steps, commits a file and calls
// finish_job: with a made-up PR URL when the quest needs a pull request, a
// summary when not. Then it idles at its "prompt", as Claude Code does. It
// prints its calls the way Claude Code does (⏺ tool, ⎿ result), with a status
// line it repaints in place, and says GOT INPUT if anything is typed into it.
import { execFileSync, spawn } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';

const config = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--mcp-config') + 1], 'utf8'));
const prompt = process.argv.at(-1);
const { url, headers } = Object.values(config.mcpServers)[0];
const stepMs = Number(process.env.FAKE_STEP_MS) || 50;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0;
const call = async (name, args) => {
  const res = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) });
  const r = (await res.json()).result;
  // Over the status line: up one, clear it, the call and its result, then the status again
  process.stdout.write(`\x1b[1A\r\x1b[2K⏺ star-quest - ${name} (${Object.entries(args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ').slice(0, 70)})\r\n  ⎿  ${r?.content?.[0]?.text}\r\n✻ ${args.text || 'Finishing'}…\r\n`);
  return r;
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=Fake Worker', '-c', 'user.email=fake@example.invalid', ...args]);

setInterval(() => {}, 1 << 30); // idle at the prompt until killed
process.stdin.setRawMode?.(true);
const flag = f => (process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : null);
// A dialog, drawn as Claude Code draws a permission prompt: null when none shows
const DIALOG = { q: 'Bash command\r\n\r\n   rm -rf build\r\n   Remove the build folder\r\n\r\n Do you want to proceed?', options: ['Yes', 'Yes, and don\'t ask again for rm commands', 'No, and tell Claude what to do differently (esc)'] };
let dialog = null, notice = null; // notice: FAKE:notify's question, answered by any key
const drawDialog = () => process.stdout.write(`\x1b[2J\x1b[H${'─'.repeat(118)}\r\n ${DIALOG.q}\r\n`
  + DIALOG.options.map((o, i) => (i === dialog.selected ? ` ❯ ${i + 1}. ${o}` : `   ${i + 1}. ${o}`)).join('\r\n') + '\r\n\r\n Esc to cancel · Tab to amend\r\n');
// The ship ending's input box, at the bottom of the screen: redrawn in place, as Claude Code does
let box = null; // { typed, ghost, busy, enters, done }
const DIM = s => `\x1b[2m${s}\x1b[22m`, RULE = '─'.repeat(118);
const boxLines = () => [...(box.busy ? ['✻ Shipping… (esc to interrupt)', ''] : []), RULE, `❯ ${box.typed || (box.ghost ? DIM(box.ghost) : '')}`, RULE, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'];
let drawn = 0;
const drawBox = () => { process.stdout.write(`${drawn ? `\x1b[${drawn}A\r\x1b[J` : ''}${boxLines().join('\r\n')}\r\n`); drawn = boxLines().length; };
const note = text => { process.stdout.write(`${drawn ? `\x1b[${drawn}A\r\x1b[J` : ''}${text}\r\n\r\n`); drawn = 0; drawBox(); };
// FAKE:review: /ship pushes the branch (to a remote, if the repo has one), its review fixes done.txt in the worktree and
// leaves it uncommitted, as Claude Code 2.1.332's ship-local does ("I don't commit, push, or comment"), and the turn ends
// with "commit and push the review fixes" suggested. "FAKE:review-finish" first calls finish_job with the PR (refused);
// "FAKE:review-busy" stays mid-turn after the review. A pasted line then (Star Quest's nudge) prints NUDGE RECEIVED, and
// the worker commits, pushes and calls finish_job, unless "FAKE:ignore-nudge". "FAKE:dirty-after" finishes cleanly, then
// changes done.txt and idles with an input box; anything pasted into it prints GOT PASTE. "FAKE:pushed-idle" commits and
// pushes, changes done.txt and idles the same way, never asking for /ship.
const hasRemote = () => !!execFileSync('git', ['remote']).toString().trim();
async function review() {
  if (hasRemote()) git('push', '-q', '-u', 'origin', 'HEAD');
  process.stdout.write('⏺ Reviewing at high effort. I fix the real problems in your working tree, and I don\'t commit, push, or comment.\r\n\r\n');
  writeFileSync('done.txt', `${readFileSync('done.txt', 'utf8')}review fix\n`);
  process.stdout.write('⏺ Fixed one problem the review found. They are fixed and tested but NOT committed or pushed.\r\n\r\n');
  if (/FAKE:review-finish/.test(prompt)) { await call('finish_job', { pr_url: 'https://github.com/example/sample/pull/7', summary: 'Opened the PR with /ship.' }); process.stdout.write('\r\n'); }
  box = { typed: '', ghost: 'commit and push the review fixes', busy: /FAKE:review-busy/.test(prompt), enters: 0, done: false, reviewed: true };
  drawBox();
}
async function nudged() {
  box.done = true;
  note('NUDGE RECEIVED');
  if (/FAKE:ignore-nudge/.test(prompt)) { box.done = false; box.busy = false; box.typed = ''; return drawBox(); }
  git('commit', '-q', '-am', 'Review fixes');
  if (hasRemote()) git('push', '-q');
  await call('finish_job', { pr_url: 'https://github.com/example/sample/pull/7', summary: 'Opened the PR with /ship; the review fixes are pushed.' });
}
const shipKey = async k => {
  if (box.paste && k.includes('\x1b[200~')) return note('GOT PASTE');
  if (box.reviewed && k.includes('\x1b[200~')) return nudged();
  if (box.done) return;
  if (k.includes('\x1b[200~')) { box.busy = true; box.typed = ''; box.ghost = ''; return drawBox(); } // a turn, from a pasted line
  if (k === '\r') {
    box.enters++;
    if (box.busy && /FAKE:rebusy/.test(prompt)) return note('BUSY ENTER');
    if (/FAKE:slow-echo/.test(prompt) && (box.shownAt == null || Date.now() - box.shownAt < 350)) return note('EARLY ENTER');
    if (box.busy || /FAKE:deaf/.test(prompt) || (/FAKE:drop-enter/.test(prompt) && box.enters === 1) || box.typed.trim() !== '/ship') return;
    process.stdout.write(`\x1b[${drawn}A\r\x1b[J❯ /ship\r\n\r\nSHIP STARTED\r\n\r\n`);
    drawn = 0;
    if (/FAKE:ship-fail/.test(prompt)) { // pushed nothing, opened nothing: back at the prompt, /ship suggested again
      process.stdout.write('⏺ Bash(git push -u origin HEAD)\r\n  ⎿  error: failed to push some refs\r\n\r\n⏺ The push was rejected.\r\n\r\n');
      Object.assign(box, { typed: '', ghost: '/ship' });
      return drawBox();
    }
    box.done = true;
    if (/FAKE:review/.test(prompt)) return review();
    await call('finish_job', { pr_url: 'https://github.com/example/sample/pull/7', summary: 'Opened the PR with /ship.' });
    return;
  }
  if (k === '\x15') box.typed = ''; else if (k === '\x7f') box.typed = box.typed.slice(0, -1); else if (!k.startsWith('\x1b')) box.typed += k;
  if (/FAKE:swallow/.test(prompt)) return;
  if (/FAKE:slow-echo/.test(prompt)) { box.shownAt = null; return setTimeout(() => { box.shownAt = Date.now(); drawBox(); }, 600); }
  if (/FAKE:rebusy/.test(prompt) && box.typed === '/ship' && !box.rebusied) {
    box.rebusied = box.busy = true;
    setTimeout(() => { box.busy = false; drawBox(); }, 1200);
  }
  drawBox();
};
process.stdin.on('data', d => {
  const k = d.toString();
  if (box) return shipKey(k);
  if (notice) { const done = notice; notice = null; return done(); }
  if (!dialog) return process.stdout.write(`GOT INPUT ${JSON.stringify(k)}\r\n`);
  if (k === '\x1b[A' || k === '\x1b[B') { dialog.selected = Math.max(0, Math.min(DIALOG.options.length - 1, dialog.selected + (k === '\x1b[B' ? 1 : -1))); return (dialog.draw ?? drawDialog)(); }
  if (k === '\r') { const { selected, done } = dialog; dialog = null; process.stdout.write(`\x1b[2J\x1b[HDIALOG ANSWERED ${DIALOG.options[selected]}\r\n\r\n`); done(selected); } // the blank line is the status line the next call paints over
});
process.stdout.write(`Fake worker is ready${flag('--resume') ? ` (resumed ${flag('--resume')})` : flag('--session-id') ? ` (session ${flag('--session-id')})` : ''}\r\n\r\n`);
if (/FAKE:exit/.test(prompt)) process.exit(0);
for (const text of (prompt.match(/FAKE:steps=(.*)/)?.[1] ?? 'Reading the quest').split('|')) { await call('set_step', { text }); await sleep(stepMs); }
if (/FAKE:dialog/.test(prompt)) await new Promise(done => { dialog = { selected: 0, done }; drawDialog(); });
// A hook from --settings, run as Claude Code runs one: its command in a shell, the payload on stdin; its stdout
const settings = JSON.parse(flag('--settings') || '{}');
const runHook = (event, payload) => new Promise(done => {
  const command = settings.hooks?.[event]?.at(-1)?.hooks?.[0]?.command;
  if (!command) return done('');
  const child = spawn('/bin/sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.on('close', () => done(out));
  child.stdin.end(JSON.stringify({ session_id: 'fake', cwd: process.cwd(), permission_mode: 'bypassPermissions', hook_event_name: event, ...payload }));
});
if (/FAKE:perm/.test(prompt)) {
  const PERM = { q: ' Create file\r\n settings.json\r\n   1 {"theme": "dark"}\r\n\r\n Do you want to create settings.json?', options: ['Yes', 'No'] };
  let note = '';
  const draw = () => process.stdout.write(`\x1b[2J\x1b[H${note}${'╌'.repeat(118)}\r\n${PERM.q}\r\n${PERM.options.map((o, i) => (i === dialog.selected ? ` ❯ ${i + 1}. ${o}` : `   ${i + 1}. ${o}`)).join('\r\n')}\r\n\r\n Esc to cancel · Tab to amend\r\n`);
  const answered = new Promise(done => { dialog = { selected: 0, done, draw }; });
  Object.assign(DIALOG, PERM); // keys move and answer this one
  draw();
  const out = await runHook('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: process.env.FAKE_PERM_FILE || `${process.cwd()}/.claude/settings.json`, content: '{"theme": "dark"}' } });
  const decision = (() => { try { return JSON.parse(out).hookSpecificOutput.decision; } catch { return null; } })();
  if (decision && dialog) {
    dialog = null;
    process.stdout.write(`\x1b[2J\x1b[HPERMISSION ${decision.behavior}${decision.message ? `: ${decision.message}` : ''}\r\n\r\n`);
  } else {
    if (dialog) { note = 'HOOK GAVE NO DECISION\r\n'; draw(); }
    await answered;
  }
}
if (/FAKE:notify/.test(prompt)) {
  process.stdout.write('\x1b[2J\x1b[H Sample Tool wants to know which colour to use for the chart.\r\n\r\n   • teal\r\n   • amber\r\n');
  const answered = new Promise(done => { notice = done; }); // listening before the hook: a key may come as soon as the card shows it
  await runHook('Notification', { message: 'Sample Tool has a question for you', notification_type: 'elicitation_dialog' });
  await answered;
  process.stdout.write('\x1b[2J\x1b[HNOTICE ANSWERED\r\n✻ Working… (esc to interrupt)\r\n');
  await sleep(Number(process.env.FAKE_BUSY_MS) || 800);
  process.stdout.write('\x1b[2J\x1b[H\r\n');
}
if (/FAKE:error/.test(prompt)) process.stdout.write('⏺ Reading the code\r\n  ⎿  API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\r\n\r\n> \r\n');
if (/FAKE:limit/.test(prompt)) process.stdout.write('⏺ Reading the code\r\n  ⎿  You\'ve hit your session limit · resets 3pm (Europe/London)\r\n     /upgrade to increase your usage limit.\r\n\r\n> \r\n');
if (/FAKE:ship/.test(prompt)) {
  writeFileSync('done.txt', `${prompt.split('\n')[0]}\n`);
  git('add', 'done.txt');
  git('commit', '-q', '-m', 'Do the quest');
  await call('set_step', { text: 'Opening the pull request' });
  if (/FAKE:ship-ask/.test(prompt)) await call('ask_for_ship', {});
  process.stdout.write('⏺ Skill(ship)\r\n  ⎿  Loaded skill\r\n\r\n⏺ Nothing started. /ship starts only from a line that you type, not from claude -p or a program.\r\n\r\n');
  if (/FAKE:blocker=bash/.test(prompt)) process.stdout.write('⏺ Bash(gh auth status)\r\n  ⎿  You are not logged into any GitHub hosts.\r\n\r\n⏺ I can\'t open the PR: gh is not logged in.\r\n\r\n');
  if (/FAKE:blocker=finish/.test(prompt)) { process.stdout.write('\r\n'); await call('finish_job', { summary: 'Blocked: gh is not logged in.' }); process.stdout.write('\r\n'); }
  box = { typed: '', ghost: '', busy: /FAKE:busy/.test(prompt), enters: 0, done: false };
  drawBox();
  if (box.busy) { await sleep(Number(process.env.FAKE_BUSY_MS) || 1500); box.busy = false; box.typed = ''; }
  if (!/FAKE:noghost/.test(prompt)) box.ghost = '/ship';
  if (/FAKE:draft/.test(prompt)) box.typed = 'half a thought';
  process.stdout.write(`\x1b[${drawn}A\r\x1b[J✻ Crunched for 4s · done 10:30 PM\r\n\r\n`);
  drawn = 0;
  drawBox();
} else if (/FAKE:pushed-idle/.test(prompt)) { // pushed early, as the charter says, then stopped with work uncommitted: no /ship yet
  writeFileSync('done.txt', 'first\n');
  git('add', 'done.txt');
  git('commit', '-q', '-m', 'Start');
  git('push', '-q', '-u', 'origin', 'HEAD');
  writeFileSync('done.txt', 'more, not committed\n');
  process.stdout.write('⏺ PUSHED AND IDLE\r\n\r\n');
  box = { typed: '', ghost: '', busy: false, enters: 0, done: true, paste: true };
  drawBox();
} else if (!/FAKE:(wait|error|limit)/.test(prompt)) {
  writeFileSync('done.txt', `${prompt.split('\n')[0]}\n`);
  git('add', 'done.txt');
  git('commit', '-q', '-m', 'Do the quest');
  await call('set_step', { text: 'Committed the change' });
  await sleep(stepMs);
  if (/FAKE:dirty-after/.test(prompt) && hasRemote()) git('push', '-q', '-u', 'origin', 'HEAD');
  await call('finish_job', /`pr_url`/.test(prompt) ? { pr_url: 'https://github.com/example/sample/pull/7', summary: 'Opened the PR.' } : { summary: 'Wrote done.txt and committed it.' });
  if (/FAKE:dirty-after/.test(prompt)) {
    writeFileSync('done.txt', 'changed after Review\n');
    box = { typed: '', ghost: '', busy: false, enters: 0, done: true, paste: true };
    drawBox();
  }
}
