// Files on Vega's own lines: tell_user, notify_user and post_note take files (paths on this machine), copy each into
// the Backpack as give_user_file does, and the thread (and the Bulletin's item) keeps them on the message, across a
// restart. On the real server with the scripted Vega and workers: no Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, fakeWorker, fakeRepo, NO_SKILLS } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const boot = async (dir, repo) => {
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } } });
  await until(() => app.billion?.token);
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    .then(r => r.json()).then(r => r.result);
  if (repo) await mcp('add_repo', { path: repo.dir });
  return { app, mcp };
};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a3a8e1e70000000049454e44ae426082', 'hex');

// Value: protects=pictures in Vega's replies; fails_when=a tool ignores files, the copy isn't the Backpack's (from Vega, on the quest), the
// message or the Bulletin item lacks { id, name, size, type }, or a restart loses them; why_new=Vega could only hand files over in the Backpack;
// seam=real /mcp, chat.json and bulletins.json; no_claim=how Home draws them (home-reply-files.test.js)
test('tell_user, notify_user and post_note carry files: copied into the Backpack, kept on the message and the Bulletin item, across a restart', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-rfiles-'))), out = realpathSync(mkdtempSync(join(tmpdir(), 'sq-rout-'))), repo = fakeRepo('finnamon');
  writeFileSync(join(out, 'sheet.png'), PNG);
  writeFileSync(join(out, 'notes.pdf'), '%PDF-1.4');
  let { app, mcp } = await boot(dir, repo);
  try {
    const tools = await fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).then(x => x.json());
    for (const name of ['tell_user', 'notify_user', 'post_note']) {
      const props = tools.result.tools.find(t => t.name === name).inputSchema.properties;
      assert.equal(props.files?.type, 'array', `${name} takes files`);
      assert.equal(props.quest?.type, 'string', `${name} takes quest`);
    }
    const posted = await mcp('post_job', { title: 'Redesign the login page', detail: 'FAKE:wait', repo: 'finnamon' });
    const qid = posted.content[0].text.match(/as (q[0-9a-f]{8})/)[1];

    let r = await mcp('tell_user', { text: 'Here is the contact sheet.', files: [join(out, 'sheet.png'), join(out, 'notes.pdf')], quest: qid });
    assert.ok(!r.isError, JSON.stringify(r));
    assert.match(r.content[0].text, /2 files under your words\.$/);
    r = await mcp('notify_user', { text: 'Which one?', choices: ['A', 'B'], recommended: 'A', files: [join(out, 'sheet.png')] });
    assert.ok(!r.isError, JSON.stringify(r));
    assert.match(r.content[0].text, /"sheet\.png" under your words/);
    r = await mcp('post_note', { text: 'The mocks, for later.', title: 'Login mocks', files: [join(out, 'sheet.png')] });
    assert.ok(!r.isError, JSON.stringify(r));
    // Without files: as before
    r = await mcp('tell_user', { text: 'Nothing to show.' });
    assert.deepEqual(JSON.parse(r.content[0].text), { ok: true });

    const said = app.chat.messages().filter(m => m.from === 'billion' && m.files);
    assert.equal(said.length, 3);
    const [told, asked, noted] = said;
    assert.deepEqual(told.files.map(f => [f.name, f.type, f.size]), [['sheet.png', 'image/png', PNG.length], ['notes.pdf', 'application/pdf', 8]]);
    assert.deepEqual(Object.keys(told.files[0]).sort(), ['id', 'name', 'size', 'type']);
    assert.ok(asked.q && noted.note, 'the question and the note carry them');
    assert.ok(!app.chat.messages().find(m => m.text === 'Nothing to show.').files, 'no files key without files');
    // In the store, from Vega, on the quest named, but not in the bag: they ride on the message
    const items = app.backpack.items();
    assert.equal(items.length, 4);
    const sheet = items.find(i => i.id === told.files[0].id);
    assert.deepEqual([sheet.from, sheet.questId, sheet.questTitle, sheet.type, sheet.shown], ['Billion', qid, 'Redesign the login page', 'image/png', false]);
    assert.deepEqual(app.backpack.view().items, [], 'a message\'s pictures are not listed in the Backpack');
    assert.deepEqual(readFileSync(app.backpack.pathOf(sheet.id, sheet.name)), PNG);
    assert.equal((await fetch(`http://127.0.0.1:${app.port}/backpack/${sheet.id}/sheet.png`, { headers: { cookie: app.cookie } })).status, 200, 'the reply\'s link opens it');
    // The Bulletin's items carry them too
    const open = app.bulletin.view().current.items;
    assert.deepEqual(open.find(i => i.kind === 'question').files, asked.files);
    assert.deepEqual(open.find(i => i.kind === 'note').files, noted.files);

    // A restart: the thread and the Bulletin bring them back
    await app.close();
    ({ app, mcp } = await boot(dir));
    const back = app.chat.messages().filter(m => m.from === 'billion' && m.files);
    assert.deepEqual(back.map(m => m.files), said.map(m => m.files));
    assert.deepEqual(app.bulletin.view().current.items.find(i => i.kind === 'note').files, noted.files);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); repo.cleanup(); }
});

// Value: protects=no half message; fails_when=a bad path still says the words, leaves a Bulletin item, or stores the good files beside it;
// why_new=files are new; seam=real /mcp; no_claim=a disk that fills mid-copy (store's own rollback)
test('a file that can\'t be read: a clear error, and nothing said, listed or stored', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-rfiles-'))), out = realpathSync(mkdtempSync(join(tmpdir(), 'sq-rout-')));
  writeFileSync(join(out, 'good.png'), PNG);
  const { app, mcp } = await boot(dir);
  try {
    const before = app.chat.messages().length, bulletin = app.bulletin.view().current.items.length;
    const no = async (name, args, re) => {
      const r = await mcp(name, args);
      assert.ok(r.isError, `${name}: ${JSON.stringify(r)}`);
      assert.match(r.content[0].text, re);
      assert.match(r.content[0].text, /Nothing was sent/);
    };
    for (const [name, extra] of [['tell_user', {}], ['notify_user', { choices: ['Yes', 'No'] }], ['post_note', { title: 'Mocks' }]]) {
      await no(name, { text: 'Look at this.', files: [join(out, 'good.png'), join(out, 'gone.png')], ...extra }, /There is no file at .*gone\.png/);
      await no(name, { text: 'Look at this.', files: ['good.png'], ...extra }, /"good\.png" is not an absolute path/);
      await no(name, { text: 'Look at this.', files: [out], ...extra }, /is not a file/);
      await no(name, { text: 'Look at this.', files: [join(dir, 'mcp', 'billion.json')], ...extra }, /Star Quest's own/);
      await no(name, { text: 'Look at this.', files: [join(out, 'good.png')], quest: 'qnope', ...extra }, /No quest with id "qnope"/);
    }
    const r = await mcp('tell_user', { text: 'x', files: 'not a list' });
    assert.ok(r.isError && /list of absolute paths/.test(r.content[0].text));
    assert.equal(app.chat.messages().length, before, 'nothing said');
    assert.equal(app.bulletin.view().current.items.length, bulletin, 'nothing listed');
    assert.equal(app.backpack.items().length, 0, 'nothing stored, not even the good file');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});
