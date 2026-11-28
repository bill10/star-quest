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
