// The first-run go-ahead: after setup nothing touches the user's repos until they have said yes once.
// The charter asks for it (First run, The go-ahead, Operating loop); post_job holds on STATE.md's Go-ahead line as a
// backstop; an install set up before (STATE.md with no such line) is never asked and never held.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { goAheadHold, handleMcpMessage, READ_ONLY } from '../server/mcp.js';
import { startServer } from '../server/index.js';
import { fakeBillion, fakeWorker, fakeRepo, NO_SKILLS } from './demo.js';

const charter = readFileSync(new URL('../templates/billion/charter.md', import.meta.url), 'utf8');
const section = name => charter.match(new RegExp(`^## ${name}$([^]*?)^## `, 'm'))[1];
const desk = (t, state) => {
  const d = mkdtempSync(join(tmpdir(), 'sq-goahead-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  if (state != null) writeFileSync(join(d, 'STATE.md'), state);
  return d;
};
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 20)); } };

// Value: protects=a stranger's repos on first run; fails_when=the charter drops the go-ahead question, its three choices, the dated rule, or the read-only cycles; why_new=first run used to post quests unasked; seam=templates/billion/charter.md
test('the charter: First run ends by asking for a go-ahead, and cycles only read until the yes', () => {
  const first = section('First run'), loop = section('Operating loop');
  assert.match(first, /`Status: introduction done`, `Go-ahead: waiting`/);
  assert.match(first, /first step with `notify_user`[^]*"Go ahead", "Only look, don't change\s+anything" and "Not yet"/);
  assert.match(first, /nothing\s+touches their repos until they answer/);
  assert.match(first, /\*\*The go-ahead\.\*\*[^]*CLAUDE\.md[^]*standing rule, dated[^]*"First quests \(YYYY-MM-DD\)/);
  assert.match(first, /an\s+install with no `Go-ahead:` line in STATE\.md is never asked/);
  assert.match(loop, /^5\. Post quests[^]*`Go-ahead:` line[^]*`Go-ahead: only look`[^]*`requires_pr:\s+false`[^]*that only read[^]*`waiting` or\s+`not yet`, post none/m);
  assert.doesNotMatch(charter, /owner/i);
});

// Value: protects=the user's first-run asks (11/28): intro order, the Daily routine, no-GitHub, what Vega can use, the Bulletin; fails_when=any of them leaves First run; seam=templates/billion/charter.md; no_claim=Claude following it
test('the charter: First run introduces what Vega helps with first, posts the Daily routine, checks GitHub, says what it can use', () => {
  const first = section('First run');
  const step1 = first.match(/^1\. ([^]*?)^2\. /m)[1];
  const at = w => step1.search(w);
  assert.ok(at(/your work, your life/) > 0 && at(/your work, your life/) < at(/quests for worker agents/) && at(/quests for worker agents/) < at(/review every\s+result/), 'what, then how, then the review promise');
  assert.match(step1, /keep that order/);
  assert.match(step1, /name\s+question \(step 2\) in the same message/);
  assert.match(first, /`gh auth status`[^]*remote[^]*no\s+GitHub at all[^]*skip\s+this question[^]*merged on this\s+machine/);
  const routine = first.match(/Post the Daily routine[^]*?\n- /)[0];
  assert.ok(first.indexOf('Post the Daily routine') > first.indexOf('Ask\n  for a go-ahead'), 'after the go-ahead question');
  for (const w of [/title "Daily\s+routine"/, /`0 8,15,20 \* \* \*`/, /`requires_pr: false`/, /`list_bulletin`/, /`drop_item`/, /`rank_questions`/, /`release_bulletin` with a brief/, /Quests page/, /`close_job` the schedule/])
    assert.match(routine, w);
  assert.match(first, /Gmail, Calendar, Drive\)[^]*gh is signed\s+in[^]*voice is set up[^]*`star-quest\s+setup`/);
  assert.match(first, /one sentence on the Bulletin/);
});

// Value: protects=the backstop's rules; fails_when=a pending go-ahead lets a PR quest through, "only look" lets an editing quest through or blocks a reading one, or an existing install (no line) is held; why_new=new hold; seam=goAheadHold
test('goAheadHold: holds every quest while waiting or not yet, only PR quests after "only look", nothing without the line or after a yes', t => {
  const OLD = '# State\n\nStatus: introduction done\n\nPlan: review the open PRs in example-app.\n';
  assert.equal(goAheadHold(desk(t)), null, 'no STATE.md');
  assert.equal(goAheadHold(desk(t, OLD)), null, 'an install set up before the go-ahead');
  assert.equal(goAheadHold(desk(t, OLD), { requiresPr: true }), null);
  for (const line of ['waiting', 'not yet', 'Not yet', '']) {
    const d = desk(t, `# State\n\nStatus: introduction done\nGo-ahead: ${line}\n`);
    for (const args of [{}, { requiresPr: false }, { schedule: '@daily' }]) assert.match(goAheadHold(d, args)?.error ?? '', /has not said yes/, `${line} ${JSON.stringify(args)}`);
  }
  // Markdown a model may write: a list item, bold, a space for the hyphen; the message quotes the line as written
  for (const line of ['- Go-ahead: waiting', '* **Go-ahead:** Not Yet (asked 2026-11-27)', 'Go ahead: waiting'])
    assert.match(goAheadHold(desk(t, `Status: introduction done\n${line}\n`), {}).error, /has not said yes/, line);
  assert.match(goAheadHold(desk(t, 'Go-ahead: Not Yet (asked 2026-11-27)\n')).error, /Go-ahead: Not Yet \(asked 2026-11-27\)/);
  // A yes kept as the line instead of removing it is still a yes
  for (const line of ['go ahead (2026-11-27)', 'Go ahead', 'yes'])
    assert.equal(goAheadHold(desk(t, `Status: introduction done\nGo-ahead: ${line}\n`), { requiresPr: true }), null, line);
  const look = desk(t, 'Status: introduction done\nGo-ahead: only look\n');
  assert.deepEqual(goAheadHold(look, { requiresPr: false }), { readOnly: true });
  assert.deepEqual(goAheadHold(look, { schedule: '@daily' }), { readOnly: true }, 'a schedule ends in a summary by default');
  assert.match(goAheadHold(look).error, /only look/);
  assert.match(goAheadHold(look, { requiresPr: true, schedule: '@daily' }).error, /requires_pr: false/);
});

// Value: protects=First run's Daily routine, posted right after the go-ahead question; fails_when=the hold refuses it while waiting, prefixes it read-only, or lets a PR quest through by its title; why_new=the routine is now posted before the yes; seam=goAheadHold
test('goAheadHold: Vega\'s Daily routine schedule is never held; a PR quest or a one-off by that name still is', t => {
  for (const line of ['waiting', 'not yet', 'only look']) {
    const d = desk(t, `Status: introduction done\nGo-ahead: ${line}\n`);
    assert.equal(goAheadHold(d, { title: 'Daily routine', schedule: '0 8,15,20 * * *', requiresPr: false }), null, line);
    assert.equal(goAheadHold(d, { title: 'Daily routine', schedule: '0 8,15,20 * * *' }), null, `${line}, requires_pr left out`);
    assert.ok(goAheadHold(d, { title: 'Daily routine', schedule: '@daily', requiresPr: true })?.error, `${line}: a PR is held`);
    if (line !== 'only look') assert.ok(goAheadHold(d, { title: 'Daily routine' })?.error, `${line}: not a schedule`);
    if (line !== 'only look') assert.ok(goAheadHold(d, { title: 'Daily routine dependency check', schedule: '@daily' })?.error, `${line}: only the exact title`);
  }
});

// Value: protects=post_job's wiring; fails_when=a held post still reaches the quest log; seam=handleMcpMessage with a recording quest log
test('post_job: a held quest never reaches the quest log; without a desk nothing is held', t => {
  const posted = [];
  const quests = { post: a => { posted.push(a); return { card: { id: 'q00000001', title: a.title, repo: '/tmp/example-app' } }; } };
  const call = (args, ctx) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'post_job', arguments: args } }, null, null, { quests, ...ctx }).result;
  const d = desk(t, 'Status: introduction done\nGo-ahead: waiting\n');
  const r = call({ title: 'Fix the flaky login test' }, { desk: d });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /Not posted/);
  assert.equal(posted.length, 0);
  assert.equal(call({ title: 'Fix the flaky login test' }).isError, undefined);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].detail, undefined, 'no desk, the detail as given');
  // After "only look" a research quest goes out with the read-only instruction leading its detail
  const look = desk(t, 'Status: introduction done\nGo-ahead: only look\n');
  assert.equal(call({ title: 'Survey example-app', detail: 'List the failing tests.', requires_pr: false }, { desk: look }).isError, undefined);
  assert.equal(posted[1].detail, `${READ_ONLY}\n\nList the failing tests.`);
  assert.match(READ_ONLY, /no edits, commits, branches, pushes/);
});

// Value: protects=the real server passes Vega's folder to post_job; fails_when=index.js forgets desk and the hold never applies; seam=real /mcp with Vega's token and a fake Vega
test('the real server: post_job holds on the desk\'s STATE.md, and posts once the line is gone', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-goahead-srv-'))), repo = fakeRepo('example-app');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } } });
  try {
    await until(() => app.billion?.token);
    const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      .then(r => r.json()).then(r => r.result);
    await mcp('add_repo', { path: repo.dir });
    mkdirSync(join(dir, 'billion'), { recursive: true });
    writeFileSync(join(dir, 'billion', 'STATE.md'), '# State\n\nStatus: introduction done\nGo-ahead: waiting\n');
    const held = await mcp('post_job', { title: 'Tidy the README', detail: 'FAKE:wait', repo: 'example-app' });
    assert.equal(held.isError, true);
    assert.equal(app.quests.cards().length, 0);
    writeFileSync(join(dir, 'billion', 'STATE.md'), '# State\n\nStatus: introduction done\n');
    const ok = await mcp('post_job', { title: 'Tidy the README', detail: 'FAKE:wait', repo: 'example-app' });
    assert.match(ok.content[0].text, /^Posted "Tidy the README"/);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); }
});
