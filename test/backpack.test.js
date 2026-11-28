// The Backpack: the user's files (attached on Home, handed over with
// give_user_file, listed, opened, archived), the keys by name and state with no
// secret reaching the page, and the session markers stripped from every agent's
// environment. On the real server with the scripted Vega and workers and a
// scripted claude/gh/git for the keys: no Claude usage, nothing real read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { createBackpack, planFiles, storedName } from '../server/backpack.js';
import { keyring, readKeys, remoteHost } from '../server/keys.js';
import { agentEnv } from '../server/env.js';
import { connect, backpack, fileKind, fileSize } from '../public/billion.js';
import { fakeBillion, fakeWorker, fakeRepo, NO_SKILLS } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const b64 = s => Buffer.from(s).toString('base64');

// Anything a scripted command prints that looks like a credential: none of it may reach a page
// A credentialed URL, built at run time so no such literal sits in the source
const credUrl = (path = '/owner/finnamon.git') => [['https://x-access-token', 'ghp_SECRETSECRET'].join(':'), `github.com${path}`].join('@');
const SECRET = /SECRET|gh[pousr]_|github_pat_|sk-ant|x-access-token|hunter2/;
const fakeRun = ({ claude, gh, lsRemote = { code: 128 }, codex, agy } = {}) => async (file, args) => {
  if (file === 'codex') return codex ?? { code: -1, missing: true, stdout: '', stderr: '' };
  if (file === 'agy') return agy ?? { code: -1, missing: true, stdout: '', stderr: '' };
  if (file === 'claude') return claude ?? { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'owner@example.com', subscriptionType: 'max', orgId: 'sk-ant-oat01-SECRETSECRET', accessToken: 'sk-ant-SECRET' }) };
  if (file === 'gh') return gh ?? { code: 0, stdout: JSON.stringify({ hosts: { 'github.com': [
    { state: 'success', active: true, host: 'github.com', login: 'owner-bot', tokenSource: 'GH_TOKEN', token: 'gho_SECRETSECRET' },
    { state: 'error', active: false, host: 'github.com', login: 'old-account', tokenSource: 'keyring', error: 'The token gho_SECRET in keyring is invalid.' },
    { state: 'success', host: 'github.com', login: 'ghp_SECRET not a login' },
  ] } }) };
  if (args.includes('config')) return { code: 0, stdout: `remote.origin.url ${credUrl()}\nremote.backup.url git@gitlab.example.org:owner/finnamon.git\n` };
  if (args.includes('ls-remote')) return { stdout: '', stderr: `fatal: unable to access ${credUrl('/')}: hunter2`, ...lsRemote };
  return { code: 1, stdout: '', stderr: '' };
};

async function serve({ keys } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-pack-'))), repo = fakeRepo('finnamon');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } }, keys: { run: fakeRun(keys) } });
  const raw = [];
  const engine = connect({ open: () => { const ws = new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } }); ws.on('message', d => raw.push(String(d))); return ws; } });
  await until(() => app.billion?.token && engine.state.connected && engine.state.backpack);
  const mcp = (name, args, token = app.billion.token) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    .then(r => r.json()).then(r => r.result);
  await mcp('add_repo', { path: repo.dir });
  return { app, dir, engine, raw, mcp, async cleanup() { engine.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); } };
}

// Value: protects=Home's Attach end to end; fails_when=a file isn't stored owner-only under attachments/, Vega's turn lacks its path, the page can't open it, or a deleted one stays on disk or comes back after a restart; why_new=attachments are new; seam=the real server, socket and fake Vega's pty; no_claim=the browser's file picker
test('attach: the user\'s files land in the Backpack, Billion gets their paths, the page opens them, Delete removes them from disk', async () => {
  const s = await serve();
  try {
    const typed = [];
    const send = s.app.billion.send;
    s.app.billion.send = (text, o) => { typed.push(text); return send(text, o); };
    const r = await s.engine.say('Here is the error people see.', { files: [{ name: 'login-error.png', type: 'image/png', data: b64('PNGDATA') }, { name: 'notes.md', type: 'text/markdown', data: b64('# notes') }] });
    assert.deepEqual(r, { ok: true });
    await until(() => backpack(s.engine.state).items.length === 2);
    const b = backpack(s.engine.state), shot = b.items.find(i => i.name === 'login-error.png');
    assert.deepEqual([shot.size, shot.from, shot.questTitle, shot.kind, shot.icon], [7, 'owner', null, 'Image', 'image']);
    assert.equal(b.slots, 12);
    const path = join(s.dir, 'attachments', shot.id, 'login-error.png');
    // The detail view's why and path: the message's words, and where it sits, for pointing Vega at it
    assert.equal(shot.why, 'Here is the error people see.');
    assert.equal(realpathSync(shot.path), realpathSync(path));
    assert.equal(readFileSync(path, 'utf8'), 'PNGDATA');
    assert.equal((await import('fs')).statSync(path).mode & 0o777, 0o600);
    // Vega's turn carries the paths, as Agent 007's does
    await until(() => typed.length);
    assert.match(typed[0], /^\[User via app\] Here is the error people see\. \(attached: ".*attachments\/[0-9a-f-]+\/login-error\.png", ".*\/notes\.md"\)$/, 'each path quoted');
    // The thread keeps the files on the user's message, for the Log
    const m = s.app.chat.messages().find(x => x.text === 'Here is the error people see.');
    assert.deepEqual(m.files.map(f => f.name), ['login-error.png', 'notes.md']);

    // The page opens it: sandboxed, by this machine's name only, by the name it was stored as
    const url = `http://127.0.0.1:${s.app.port}${shot.href}`;
    const got = await fetch(url, { headers: { cookie: s.app.cookie } });
    assert.equal(got.status, 200);
    assert.equal(await got.text(), 'PNGDATA');
    assert.equal(got.headers.get('content-security-policy'), 'sandbox');
    assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
    const http = (await import('http'));
    const rebound = await new Promise(ok => http.get(url, { headers: { host: `evil.example:${s.app.port}`, cookie: s.app.cookie } }, res => { res.resume(); ok(res.statusCode); }));
    assert.equal(rebound, 404, 'a DNS-rebound name gets nothing');
    assert.equal((await fetch(`http://127.0.0.1:${s.app.port}/backpack/${shot.id}/notes.md`, { headers: { cookie: s.app.cookie } })).status, 404, 'another item\'s name under this id');
    assert.equal((await fetch(`http://127.0.0.1:${s.app.port}/backpack/${shot.id}/..%2F..%2Fchat.json`, { headers: { cookie: s.app.cookie } })).status, 404);

    // Files alone are a message; an answer can't carry them
    assert.deepEqual(await s.engine.say('', { files: [{ name: 'receipts.zip', data: b64('zip') }] }), { ok: true });
    assert.match((await s.engine.say('Yes', { answers: 'q1', files: [{ name: 'a.txt', data: b64('a') }] })).error, /not to an answer/);
    await until(() => backpack(s.engine.state).items.length === 3);
    assert.equal(backpack(s.engine.state).items[0].name, 'receipts.zip', 'newest first');

    // A text file's first lines are read by Range, for its preview: the first 2 KB, never the whole file
    const notes = backpack(s.engine.state).items.find(i => i.name === 'notes.md');
    const part = await fetch(`http://127.0.0.1:${s.app.port}${notes.href}`, { headers: { cookie: s.app.cookie, Range: 'bytes=0-2' } });
    assert.deepEqual([part.status, await part.text()], [206, '# n']);

    // Delete: off the page, off the disk, and gone after a restart
    s.engine.remove(shot.id);
    await until(() => backpack(s.engine.state).items.length === 2);
    assert.ok(!existsSync(join(s.dir, 'attachments', shot.id)), 'its folder is gone');
    assert.equal(createBackpack({ configDir: s.dir }).items().find(i => i.id === shot.id), undefined);
    assert.equal(createBackpack({ configDir: s.dir }).view().items.length, 2);
  } finally { await s.cleanup(); }
});

// Value: protects=deleting several files at once; fails_when=a batch leaves files on disk, broadcasts once per file, or an unknown, malformed or path-like id deletes anything (Star Quest's own files, another item); why_new=delete used to archive one id at a time; seam=the real server and socket; no_claim=a disk that refuses the delete
test('delete: a list of ids goes from disk in one broadcast, and nothing outside the Backpack is touched', async () => {
  const s = await serve();
  try {
    const files = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'keep.txt'].map(name => ({ name, data: b64(name) }));
    assert.deepEqual(await s.engine.say('five files', { files }), { ok: true });
    await until(() => backpack(s.engine.state).items.length === 5);
    const byName = Object.fromEntries(backpack(s.engine.state).items.map(i => [i.name, i.id]));
    const folder = id => join(s.dir, 'attachments', id);
    writeFileSync(join(s.dir, 'attachments', 'canary'), 'not an item');
    const states = () => s.raw.filter(m => JSON.parse(m).type === 'backpack-state').length;

    // Unknown, crafted and malformed ids are refused and touch nothing
    const errs = () => s.raw.map(m => JSON.parse(m)).filter(m => m.type === 'waiting-error');
    const before = states();
    for (const ids of [['nope'], ['../chat.json'], ['..'], ['canary'], [`${byName['a.txt']}/../..`], [{ id: byName['a.txt'] }], [], 'a.txt']) {
      const n = errs().length;
      s.engine.remove(ids === 'a.txt' ? undefined : ids);
      if (!Array.isArray(ids) || ids.length) await until(() => errs().length > n);
    }
    s.app.backpack.remove(['../chat.json', '../backpack.json']);
    assert.match(s.app.backpack.remove('x').error, /Pick the files/);
    assert.match(s.app.backpack.remove(Array.from({ length: 1001 }, () => byName['a.txt'])).error, /Pick the files/, 'a thousand ids at most');
    assert.ok(errs().every(m => m.id === 'backpack'));
    assert.equal(backpack(s.engine.state).items.length, 5, 'nothing was deleted');
    assert.equal(states(), before, 'and nothing broadcast');
    assert.ok(existsSync(join(s.dir, 'chat.json')) && existsSync(join(s.dir, 'backpack.json')) && existsSync(join(s.dir, 'attachments', 'canary')), 'Star Quest\'s own files are where they were');
    Object.values(byName).forEach(id => assert.ok(existsSync(folder(id))));

    // Four at once (one twice, one unknown): those four go, from disk too, in one broadcast; the rest stay
    const four = ['a.txt', 'b.txt', 'c.txt', 'd.txt'].map(n => byName[n]);
    s.engine.remove([...four, four[0], 'nope']);
    await until(() => backpack(s.engine.state).items.length === 1);
    await new Promise(r => setTimeout(r, 200));
    assert.equal(states(), before + 1, 'one broadcast for the batch');
    assert.deepEqual(backpack(s.engine.state).items.map(i => i.name), ['keep.txt']);
    four.forEach(id => assert.ok(!existsSync(folder(id)), 'its file is gone from disk'));
    assert.equal(readFileSync(join(folder(byName['keep.txt']), 'keep.txt'), 'utf8'), 'keep.txt');
    assert.deepEqual(createBackpack({ configDir: s.dir }).items().map(i => i.name), ['keep.txt'], 'after a restart too');
    assert.deepEqual(s.app.backpack.remove(four), { error: 'Those files are gone.' }, 'deleted twice: nothing to do');
    assert.deepEqual(s.app.backpack.remove([byName['keep.txt'], 'nope']), { removed: [byName['keep.txt']], missing: ['nope'] });
  } finally { await s.cleanup(); }
});

// Value: protects=the attachment trust boundary; fails_when=a name climbs out of its folder, a huge or duplicate file is taken, or a bad list is accepted; why_new=new input from the page; seam=none; no_claim=disk-full handling
test('attach: names are made safe and the limits hold', () => {
  assert.deepEqual(storedName('../../etc/passwd'), { name: '.._.._etc_passwd' });
  assert.deepEqual(storedName('a\x1b[201~b.txt'), { name: 'a_[201~b.txt' });
  assert.match(storedName('..').error, /Unusable/);
  assert.match(storedName('///').error, /Unusable/);
  assert.match(planFiles('x').error, /not a list/);
  assert.match(planFiles(Array.from({ length: 11 }, (_, i) => ({ name: `f${i}`, data: '' }))).error, /At most 10/);
  // Value: protects=two pasted screenshots (both image.png) sending at all; fails_when=same names are refused again; why_new=review found the clash; seam=none; no_claim=none beyond protects
  assert.equal(planFiles([{ name: 'image.png', data: b64('a') }, { name: 'IMAGE.png', data: b64('b') }]).files.length, 2, 'each item has its own folder, so equal names never collide');
  // Value: protects=Vega's turn from a crafted file name; fails_when=line separators or bidi controls survive into the turn; why_new=only C0 controls were tested; seam=none; no_claim=what a model makes of the quoted name
  assert.deepEqual(storedName('a\u2028b\u202ec\u2066.txt'), { name: 'a_b_c_.txt' });
  assert.match(planFiles([{ name: 'big.bin', data: Buffer.alloc(25 * 1024 * 1024 + 1).toString('base64') }]).error, /too large/);
  // Value: protects=the per-message 25 MB cap and the Backpack's size/slot display; fails_when=the total check drops to per-file only, fileSize's B/KB/MB thresholds shift, or the bag stops growing past 11 items; why_new=only one oversize file and 2 items were checked, fileSize had no test; seam=none; no_claim=sizes of 1 GB and up
  const half = Buffer.alloc(13 * 1024 * 1024).toString('base64');
  assert.match(planFiles([{ name: 'a.bin', data: half }, { name: 'b.bin', data: half }]).error, /b\.bin is too large/, 'two files under the cap each, over it together');
  assert.deepEqual([999, 1000, 412e3, 999.5e3, 8.4e6, 9.96e6, 21e6].map(fileSize), ['999 B', '1 KB', '412 KB', '1.0 MB', '8.4 MB', '10 MB', '21 MB'], 'a size never reads 1000 KB or 10.0 MB');
  const bag = n => backpack({ backpack: { items: Array.from({ length: n }, (_, i) => ({ id: `i${i}`, name: `f${i}.txt` })) } }).slots;
  assert.deepEqual([0, 11, 12, 17, 18].map(bag), [12, 12, 18, 18, 24], 'always a free slot');
  assert.match(planFiles([{ name: 'x.txt' }]).error, /no contents/);
  assert.deepEqual(planFiles([{ name: 'x.txt', type: 'text/plain"><script>', data: b64('x') }]).files[0].type, '', 'the type is only a well-formed one');
  assert.deepEqual([fileKind('a.zip'), fileKind('a.pdf'), fileKind('a.weird'), fileKind('noext')], [{ kind: 'Archive', icon: 'box', preview: null }, { kind: 'PDF', icon: 'doc', preview: null }, { kind: 'WEIRD file', icon: 'doc', preview: null }, { kind: 'File', icon: 'doc', preview: null }]);
  assert.deepEqual(['a.PNG', 'a.svg', 'x', 'notes.md', 'q.csv', 'app.ts', 'x'].map((n, i) => fileKind(n, i === 2 ? 'image/heic' : i === 6 ? 'text/plain' : '').preview), ['image', 'image', 'image', 'text', 'text', 'text', 'text'], 'images preview as themselves, text as its first lines');
});

// Value: protects=handing files to the user; fails_when=Vega's or a worker's file doesn't reach the Backpack on the right quest, or Star Quest's own tokens can be handed over; why_new=new tool; seam=real /mcp with Vega's and a worker's tokens; no_claim=files over 25 MB
test('give_user_file: Billion and a worker hand the user a file, on its quest', async () => {
  const s = await serve();
  const out = realpathSync(mkdtempSync(join(tmpdir(), 'sq-out-')));
  try {
    writeFileSync(join(out, 'report.csv'), 'a,b\n1,2\n');
    const posted = await s.mcp('post_job', { title: 'Sort the October receipts', detail: 'FAKE:wait', repo: 'finnamon' });
    const id = posted.content[0].text.match(/as (q[0-9a-f]{8})/)[1];
    let r = await s.mcp('give_user_file', { path: join(out, 'report.csv'), name: 'october.csv', quest: id, why: '  The receipts, one row each  ' });
    assert.equal(r.content[0].text, '"october.csv" is in the user\'s Backpack, on "Sort the October receipts".');
    await until(() => backpack(s.engine.state).items.length === 1);
    assert.deepEqual((({ name, from, questId, questTitle, size }) => ({ name, from, questId, questTitle, size }))(backpack(s.engine.state).items[0]),
      { name: 'october.csv', from: 'Billion', questId: id, questTitle: 'Sort the October receipts', size: 8 });
    assert.equal(backpack(s.engine.state).items[0].why, 'The receipts, one row each', 'why it came, for its detail view');
    rmSync(join(out, 'report.csv'));
    assert.equal(await (await fetch(`http://127.0.0.1:${s.app.port}${backpack(s.engine.state).items[0].href}`, { headers: { cookie: s.app.cookie } })).text(), 'a,b\n1,2\n', 'copied in: it outlives the original');

    // Refusals
    const no = async (args, re) => { const x = await s.mcp('give_user_file', args); assert.ok(x.isError, JSON.stringify(x)); assert.match(x.content[0].text, re); };
    await no({ path: 'report.csv' }, /absolute/);
    await no({ path: join(out, 'gone.txt') }, /no file/);
    await no({ path: out }, /not a file/);
    await no({ path: join(s.dir, 'mcp', 'billion.json') }, /Star Quest's own/);
    await no({ path: join(s.dir, 'quests.json') }, /Star Quest's own/);
    // Value: protects=the own-folder refusal on a case-insensitive disk; fails_when=realpath keeps the given case and the prefix check misses; why_new=review reproduced the bypass; seam=none; no_claim=case-sensitive volumes, hard links
    const shouted = join(s.dir.slice(0, s.dir.lastIndexOf('/')), s.dir.split('/').pop().toUpperCase(), 'mcp', 'billion.json');
    if (existsSync(shouted)) await no({ path: shouted }, /Star Quest's own/);
    writeFileSync(join(out, 'x.txt'), 'x');
    await no({ path: join(out, 'x.txt'), quest: 'qnope' }, /No quest/);
    // Value: protects=the Star Quest's-own boundary and the 25 MB cap on give_user_file; fails_when=the check uses the given path instead of its realpath (a symlink outside hands over Vega's token), or a huge file is copied in; why_new=only direct paths and small files were refused; seam=none; no_claim=a hard link (same inode, different path)
    symlinkSync(join(s.dir, 'mcp', 'billion.json'), join(out, 'innocent.json'));
    await no({ path: join(out, 'innocent.json') }, /Star Quest's own/);
    writeFileSync(join(out, 'huge.bin'), ''); truncateSync(join(out, 'huge.bin'), 25 * 1024 * 1024 + 1);
    await no({ path: join(out, 'huge.bin') }, /over 25 MB/);
    assert.equal(backpack(s.engine.state).items.length, 1, 'nothing refused was stored');

    // A worker: its own quest, under its name, from its worktree
    await until(() => s.app.quests.workers.get(id));
    const card = s.app.quests.read(id), token = s.app.quests.workers.get(id).token;
    const tools = await fetch(`http://127.0.0.1:${s.app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).then(x => x.json());
    assert.deepEqual(tools.result.tools.map(t => t.name), ['set_step', 'ask_for_ship', 'finish_job', 'give_user_file']);
    assert.deepEqual(Object.keys(tools.result.tools[3].inputSchema.properties), ['path', 'name'], 'a worker files only under its own quest');
    writeFileSync(join(card.worktree, 'summary.pdf'), '%PDF');
    r = await s.mcp('give_user_file', { path: join(card.worktree, 'summary.pdf'), quest: 'qnope' }, token);
    assert.equal(r.content[0].text, '"summary.pdf" is on your quest\'s card, "Sort the October receipts", for Vega\'s review. It is not in the user\'s Backpack.');
    // Value: protects=the user's "only what I send you or what you want to show me"; fails_when=a worker's file is listed in the bag, or drops off its quest's card; why_new=the bag listed every file; seam=real /mcp, store and socket; no_claim=the card's drawing (quests-page.test.js)
    await until(() => s.engine.state.backpack.questFiles?.length === 1);
    assert.equal(backpack(s.engine.state).items.length, 1, 'a worker\'s file stays off the bag');
    assert.match(tools.result.tools[3].description, /quest's card/);
    const w = s.engine.state.backpack.questFiles[0];
    assert.deepEqual([w.name, w.from, w.questId], ['summary.pdf', card.worker, id]);
    assert.equal(s.app.backpack.items().find(i => i.id === w.id).shown, false);
    const pdf = await fetch(`http://127.0.0.1:${s.app.port}/backpack/${w.id}/summary.pdf`, { headers: { cookie: s.app.cookie } });
    assert.equal(pdf.status, 200, 'still served, for review');
    assert.equal(pdf.headers.get('content-security-policy'), null, 'a PDF opens in the browser\'s viewer, which a sandbox blocks');
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  } finally { rmSync(out, { recursive: true, force: true }); await s.cleanup(); }
});

// Value: protects=the never-a-secret rule on Keys; fails_when=any token, password or credentialed URL a command prints reaches keys-state, or states are misread; why_new=Keys are new; seam=real server and socket, scripted commands; no_claim=what real gh/claude print in future versions (only picked fields pass, so new fields can't leak)
test('keys: names and states only, and nothing secret-looking reaches the page', async () => {
  const s = await serve();
  try {
    s.engine.readKeys();
    await until(() => backpack(s.engine.state).keys);
    const keys = backpack(s.engine.state).keys;
    assert.deepEqual(keys.map(k => [k.name, k.state]), [
      ['Claude Code: owner@example.com', 'works'],
      ['GitHub: owner-bot', 'works'],
      ['GitHub: old-account', 'expired'],
      ['Git: github.com', 'missing'],
      ['Git: gitlab.example.org', 'missing'],
    ]);
    assert.match(keys[0].opens, /Max plan/);
    assert.match(keys[1].opens, /The account gh uses now/);
    assert.deepEqual(backpack(s.engine.state).renew.map(k => k.name), ['GitHub: old-account', 'Git: github.com', 'Git: gitlab.example.org']);
    for (const m of s.raw) assert.doesNotMatch(m, SECRET, 'no message to the page carries anything secret-looking');
  } finally { await s.cleanup(); }

  // Logged out, an expired login, no gh, a host it can't reach
  const run = fakeRun({ claude: { code: 1, stdout: JSON.stringify({ loggedIn: false, loginExpiresAt: '2020-01-01T00:00:00Z', email: 'x@y.z' }) }, gh: { code: -1, missing: true, stdout: '' }, lsRemote: { code: 128, stderr: 'fatal: unable to access: Could not resolve host: github.com' } });
  const k = await readKeys({ repos: ['/r/finnamon'], run, asksFirst: ['Git: github.com'] });
  assert.deepEqual(k.map(x => [x.name, x.state, !!x.asks]), [
    ['Claude Code', 'expired', false], ['GitHub', 'missing', false], ['Git: github.com', 'offline', true], ['Git: gitlab.example.org', 'offline', false],
  ]);
  assert.doesNotMatch(JSON.stringify(k), SECRET);
  assert.equal((await readKeys({ run: async () => ({ code: -1, missing: true, stdout: '', stderr: '' }) }))[0].state, 'missing', 'no claude at all');

  assert.deepEqual([credUrl('/o/r.git'), 'ssh://git@host.example:22/o/r', 'git@github.com:o/r.git', 'github.com:o/r', '/local/path', 'file:///x', 'C:/x'].map(remoteHost),
    ['github.com', 'host.example', 'github.com', 'github.com', null, null, null]);
});

// Value: protects=Vega's --continue (transcripts saved) and the workers' sessions; fails_when=a Claude Code session marker reaches a spawned agent, or real config is dropped; why_new=only CLAUDECODE was cleared, and a worker printed "Transcript saving is off"; seam=the real Vega and worker spawns; no_claim=markers a future Claude Code adds
test('agents start without the session markers of a Claude Code that started Star Quest', async () => {
  const markers = { CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ID: 'abc', CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_SESSION_ACCESS_TOKEN: 't', CLAUDE_CODE_EXECPATH: '/x', CLAUDE_CODE_MESSAGING_SOCKET: '/s', CLAUDE_CODE_MESSAGING_TOKEN: 't', CLAUDE_PID: '9', CLAUDE_EFFORT: 'medium', AI_AGENT: 'claude-code_2_agent', CLAUDE_CODE_BRIDGE_SESSION_ID: 'b' };
  const config = { CLAUDE_CONFIG_DIR: '/cfg', CLAUDE_CODE_USE_BEDROCK: '0', CLAUDE_CODE_OAUTH_TOKEN: 'kept', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '9', PATH: '/bin' };
  const env = agentEnv({ X: 'y' }, { ...markers, ...config });
  assert.deepEqual(env, { ...config, TERM: 'xterm-256color', COLORTERM: 'truecolor', CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: '1', LANG: 'en_US.UTF-8', X: 'y' });

  // Both spawns, for real: the agent prints what it inherited
  const saved = { ...process.env };
  Object.assign(process.env, markers, { CLAUDE_CONFIG_DIR: '/cfg' });
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-env-'))), repo = fakeRepo('envcheck');
  const show = () => ({ file: process.execPath, args: ['-e', `const m=${JSON.stringify(Object.keys(markers))}.filter(k=>k in process.env);console.log("INHERITED="+(m.join(",")||"none")+" CFG="+process.env.CLAUDE_CONFIG_DIR);setInterval(()=>{},1e6)`] });
  let app;
  try {
    app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: show }, quests: { worker: { command: show }, gh: async () => '{}' } });
    for (const k of Object.keys(markers)) delete process.env[k];
    app.quests.addRepo(repo.dir);
    const { card } = app.quests.post({ title: 'Check the env', repo: 'envcheck' });
    const said = screen => screen?.lines().find(l => l.startsWith('INHERITED='));
    await until(() => said(app.billion.screen) && said(app.quests.screenOf(card.id)));
    assert.equal(said(app.billion.screen), 'INHERITED=none CFG=/cfg');
    assert.equal(said(app.quests.screenOf(card.id)), 'INHERITED=none CFG=/cfg');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
    repo.cleanup();
  }
});

// Value: protects=opening Backpack files from the real config dir (~/.star-quest) and attaching only when Vega can take the message; fails_when=sendFile's dotfiles:'allow' is dropped (a .gitignore 404s; on Express 5 every file under ~/.star-quest does), files are stored before the Vega-running check (orphans in the bag), or removing an unknown item is silently ignored; why_new=the tests' config dirs have no dot, and the no-Vega and unknown-id paths had no test; seam=none (billion:false is the server's own BILLION=0 option); no_claim=the browser's handling of the 404
test('the Backpack opens files under a dot folder; no Billion, no stored attachment; an unknown item is refused', async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sq-dot-'))), dir = join(tmp, '.star-quest');
  mkdirSync(dir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, quests: { gh: async () => '{}' }, keys: { run: fakeRun() } });
  let ws;
  try {
    writeFileSync(join(tmp, 'r.txt'), 'hello');
    const { item } = app.backpack.give({ path: join(tmp, 'r.txt'), from: 'Billion' });
    const got = await fetch(`http://127.0.0.1:${app.port}${backpack({ backpack: app.backpack.view() }).items[0].href}`, { headers: { cookie: app.cookie } });
    assert.equal(got.status, 200);
    assert.equal(await got.text(), 'hello');
    app.backpack.give({ path: join(tmp, 'r.txt'), name: '.gitignore', from: 'Billion' });
    const dot = backpack({ backpack: app.backpack.view() }).items.find(i => i.name === '.gitignore');
    assert.equal((await fetch(`http://127.0.0.1:${app.port}${dot.href}`, { headers: { cookie: app.cookie } })).status, 200, 'a file whose own name starts with a dot');

    assert.match(app.chat.userSays('see this', { files: [{ name: 'a.txt', data: b64('a') }] }).error, /not running/);
    assert.equal(app.backpack.items().length, 2, 'the refused message left nothing behind');
    assert.equal(app.backpack.items()[0].id, item.id);

    const errs = [];
    ws = new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } });
    ws.on('message', d => { const m = JSON.parse(d); if (m.type === 'waiting-error') errs.push(m); });
    await new Promise(r => ws.on('open', r));
    ws.send(JSON.stringify({ type: 'backpack-remove', id: 'nope' }));
    await until(() => errs.length);
    assert.deepEqual(errs[0], { type: 'waiting-error', id: 'backpack', error: 'That file is gone.' });
  } finally { ws?.close(); await app.close(); rmSync(tmp, { recursive: true, force: true }); }
});

// Value: protects=the keyring's once-a-minute cache; fails_when=every page load or two pages at once rerun claude, gh and git ls-remote (slow, and ssh prompts); why_new=keyring had no test; seam=none (run is readKeys's own option); no_claim=the 60 s expiry itself
test('keys: two asks at once are one read, and a second ask within the minute reads nothing', async () => {
  let reads = 0;
  const run = fakeRun();
  const ring = keyring(() => ({ run: async (file, args) => { if (file === 'claude') reads++; return run(file, args); } }));
  const [a, b] = await Promise.all([ring.get(), ring.get()]);
  assert.equal(reads, 1);
  assert.equal(a, b);
  assert.equal(await ring.get(), a);
  assert.equal(reads, 1);
});

// Value: protects=every page script parsing at all; fails_when=a page module has a syntax error (a redeclared name broke Home once while this phase was built); why_new=the browser modules were only parsed in a browser; seam=none; no_claim=runtime errors in the browser
test('the pages\' scripts parse', async () => {
  const { execFileSync } = await import('child_process');
  const { readdirSync } = await import('fs');
  for (const f of readdirSync('public').filter(x => x.endsWith('.js'))) execFileSync(process.execPath, ['--check', join('public', f)]);
});

// Value: protects=Codex and Antigravity showing in Keys only when installed, with the right state; fails_when=a missing CLI shows a warning row, a stall reads as signed out, or output beyond the method reaches the page; why_new=the rows are new; seam=readKeys with a scripted run; no_claim=what real codex/agy print signed out
test('keys: Codex and Antigravity show when installed, signed in or out, and not at all when missing', async () => {
  const pick = k => k.filter(x => x.id === 'codex' || x.id === 'antigravity').map(x => [x.name, x.state, x.opens]);
  const models = { code: 0, stdout: 'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n', stderr: '' };
  const k = await readKeys({ run: fakeRun({ codex: { code: 0, stdout: '', stderr: 'Logged in using ChatGPT\n' }, agy: models }) });
  assert.deepEqual(pick(k), [['Codex', 'works', 'Draws images for themes. Signed in with ChatGPT.'], ['Antigravity', 'works', 'Second code reviewer. Signed in with Google.']]);
  const out = await readKeys({ run: fakeRun({ codex: { code: 1, stdout: 'Not logged in\n', stderr: '' }, agy: { code: 1, stdout: '', stderr: 'please sign in' } }) });
  assert.deepEqual(pick(out), [['Codex', 'out', 'Draws images for themes.'], ['Antigravity', 'out', 'Second code reviewer.']]);
  assert.deepEqual(pick(await readKeys({ run: fakeRun() })), [], 'not installed: no row, no warning');
  const hung = await readKeys({ run: fakeRun({ codex: { code: -1, stdout: '', stderr: '' }, agy: { code: 0, stdout: 'sk-ant-SECRET gho_SECRETSECRET', stderr: '' } }) });
  assert.deepEqual(pick(hung).map(x => x.slice(0, 2)), [['Codex', 'offline'], ['Antigravity', 'out']], 'a stall is not signed out; junk output is not signed in');
  assert.doesNotMatch(JSON.stringify(hung), SECRET);
});

// Value: protects=the bag lists only what the user sent and what Vega gave to keep; fails_when=a worker's file or a picture that
// only rides on a message is listed, or a deliberate give or the user's own is not, or a shown-again attachment drops out;
// why_new=the bag listed every file; seam=the store itself; no_claim=the page's drawing (backpack-page.test.js)
test('the bag: the user\'s files and Vega\'s give_user_file are listed; a worker\'s and a message\'s pictures are kept but not', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-bag-'))), out = realpathSync(mkdtempSync(join(tmpdir(), 'sq-bag-out-')));
  try {
    for (const n of ['report.csv', 'shot.png', 'before.png', 'kept.png']) writeFileSync(join(out, n), n);
    const bag = createBackpack({ configDir: dir });
    const mine = bag.attach([{ name: 'mine.txt', type: 'text/plain', buf: Buffer.from('m') }], { messageId: 'm1', text: 'Here' }).items[0];
    const gift = bag.give({ path: join(out, 'report.csv'), from: 'Billion' }).item;
    const work = bag.give({ path: join(out, 'before.png'), from: 'Kestrel', questId: 'q1', questTitle: 'Fix login' }).item;
    const rode = bag.giveAll([join(out, 'shot.png')], { from: 'Billion' }).items[0];
    assert.deepEqual([mine, gift, work, rode].map(i => i.shown), [true, true, false, false]);
    const v = bag.view();
    assert.deepEqual(v.items.map(i => i.name).sort(), ['mine.txt', 'report.csv']);
    assert.deepEqual(v.questFiles.map(f => [f.name, f.from, f.questId]), [['before.png', 'Kestrel', 'q1']]);
    for (const i of [mine, gift, work, rode]) assert.ok(bag.pathOf(i.id, i.name), `${i.name} is still served`);
    // Vega gives a picture a message showed, by its path in the store: it goes in the bag as it is, no second copy
    const before = bag.items().length;
    const again = bag.give({ path: bag.pathOf(rode.id, rode.name), from: 'Billion', why: 'Worth keeping' });
    assert.equal(again.item.id, rode.id);
    assert.equal(bag.items().length, before);
    assert.ok(bag.view().items.some(i => i.id === rode.id && i.why === 'Worth keeping'));
    // Vega giving a worker's file: a copy goes in the bag, and the card keeps the worker's
    const fromCard = bag.give({ path: bag.pathOf(work.id, work.name), from: 'Billion', why: 'The fix, for you' }).item;
    assert.notEqual(fromCard.id, work.id);
    assert.deepEqual([fromCard.shown, fromCard.from, work.shown], [true, 'Billion', false]);
    assert.ok(bag.view().questFiles.some(f => f.id === work.id), 'still on its quest card');
    // Vega giving the user's own: it stays as it is, the user's words kept
    assert.equal(bag.give({ path: bag.pathOf(mine.id, mine.name), from: 'Billion', why: 'Filed' }).item.id, mine.id);
    assert.equal(bag.view().items.find(i => i.id === mine.id).why, 'Here');
    // A new name: a copy under it, not a silent keep; a relative path is refused as any give's is
    const renamed = bag.give({ path: bag.pathOf(rode.id, rode.name), from: 'Billion', name: 'Q3 chart.png' }).item;
    assert.deepEqual([renamed.name, renamed.shown], ['Q3 chart.png', true]);
    assert.match(bag.give({ path: `attachments/${rode.id}/${rode.name}`, from: 'Billion' }).error, /absolute/);
    // A worker can't do that (the store's folder is Star Quest's own to it)
    assert.match(bag.give({ path: bag.pathOf(work.id, work.name), from: 'Kestrel', questId: 'q1' }).error, /Star Quest's own/);
    // Shown and given separately: the given copy is listed
    const shownToo = bag.giveAll([join(out, 'kept.png')], { from: 'Billion' }).items[0];
    const givenToo = bag.give({ path: join(out, 'kept.png'), from: 'Billion' }).item;
    assert.deepEqual([shownToo.shown, givenToo.shown], [false, true]);
    // The user's own attachment shown in a reply (itemAt) is the same item, still listed
    assert.equal(bag.itemAt(bag.pathOf(mine.id, mine.name)).id, mine.id);
    // Across a restart, shown is kept as saved
    const back = createBackpack({ configDir: dir });
    assert.deepEqual(back.view().items.map(i => i.id).sort(), bag.view().items.map(i => i.id).sort());
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});

// Value: protects=a Backpack saved before shown; fails_when=an old item is listed or hidden by the wrong rule, a file is removed,
// or an old link stops opening; why_new=shown is new; seam=the store reading a real-shaped backpack.json and chat.json; no_claim=
// a give_user_file with no why that Vega showed again in the same turn (counted as a message's picture, documented)
test('an old backpack.json: shown is derived on load, saved, and nothing on disk goes', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-bag-old-')));
  try {
    const t = s => `2026-11-20T10:${s}.000Z`;
    const old = [
      { id: 'a-owner', name: 'error.png', size: 1, type: 'image/png', at: t('00:00'), from: 'owner', messageId: 'u1' },
      { id: 'b-give', name: 'report.csv', size: 1, type: 'text/csv', at: t('01:00'), from: 'Billion', why: 'The receipts' },
      { id: 'c-give-bare', name: 'export.zip', size: 1, type: 'application/zip', at: t('02:00'), from: 'Billion', questId: 'q1', questTitle: 'Sort' },
      { id: 'd-worker', name: 'before.png', size: 1, type: 'image/png', at: t('03:00'), from: 'Kestrel', questId: 'q1', questTitle: 'Sort' },
      { id: 'e-rode', name: 'sheet.png', size: 1, type: 'image/png', at: t('04:00'), from: 'Billion', questId: 'q1', questTitle: 'Sort' },
      { id: 'f-reply', name: 'chart.png', size: 1, type: 'image/png', at: t('05:00'), from: 'Billion' },
      { id: 'g-reshown', name: 'plan.pdf', size: 1, type: 'application/pdf', at: t('06:00'), from: 'Billion' },
      { id: 'h-archived', name: 'old.txt', size: 1, type: 'text/plain', at: t('07:00'), from: 'owner', archivedAt: t('08:00') },
      { id: 'i-no-at', name: 'undated.png', size: 1, type: 'image/png', from: 'Billion' },
    ];
    writeFileSync(join(dir, 'backpack.json'), JSON.stringify(old));
    for (const i of old) { mkdirSync(join(dir, 'attachments', i.id), { recursive: true }); writeFileSync(join(dir, 'attachments', i.id, i.name), i.id); }
    writeFileSync(join(dir, 'chat.json'), JSON.stringify([
      { id: 'u1', at: t('00:00'), from: 'owner', text: 'Here', files: [{ id: 'a-owner', name: 'error.png' }] },
      { id: 'v1', at: t('04:00'), from: 'billion', text: 'The sheet', files: [{ id: 'e-rode', name: 'sheet.png' }] },
      // a closing reply that went in a millisecond ahead of an open question: made just after the line's at
      { id: 'v2', at: '2026-11-20T10:04:59.999Z', from: 'billion', text: 'Chart', files: [{ id: 'f-reply', name: 'chart.png' }] },
      // a give from long before, shown again by its path in the store
      { id: 'v3', at: '2026-11-20T11:00:00.000Z', from: 'billion', text: 'The plan again', files: [{ id: 'g-reshown', name: 'plan.pdf' }, { id: 'i-no-at', name: 'undated.png' }] },
    ]));
    const bag = createBackpack({ configDir: dir });
    assert.deepEqual(bag.view().items.map(i => i.id).sort(), ['a-owner', 'b-give', 'c-give-bare', 'g-reshown', 'i-no-at']);
    assert.deepEqual(bag.view().questFiles.map(f => f.id), ['d-worker']);
    const saved = JSON.parse(readFileSync(join(dir, 'backpack.json'), 'utf8'));
    assert.deepEqual(saved.map(i => [i.id, i.shown]), [['a-owner', true], ['b-give', true], ['c-give-bare', true], ['d-worker', false], ['e-rode', false], ['f-reply', false], ['g-reshown', true], ['h-archived', true], ['i-no-at', true]]);
    assert.deepEqual(saved.map(({ shown, ...rest }) => rest), old, 'nothing else changed');
    for (const i of old) {
      assert.ok(existsSync(join(dir, 'attachments', i.id, i.name)), `${i.name} is still on disk`);
      assert.ok(bag.pathOf(i.id, i.name), `${i.name} is still served`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
