// /ship, typed for a worker (server/quests.js shipTo): the skill starts only from a typed line, so a worker that tried
// Skill(ship) sat at Claude Code's prompt with "/ship" suggested in dim text in its input box and nothing sent
// (quests q59c7630a, qfd3f0305, q6b73ddca on 11/23). Star Quest types it once the turn is over, sends Enter on its
// own once the line shows, Enters again while it sits unsent, and calls the worker stalled when it never goes.
// Workers are test/fake-worker.js acting out Claude Code 2.1.331's screen for it: no Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as quests from '../server/quests.js';
const { createQuests, workerPrompt } = quests;
import { handleMcpMessage, WORKER_TOOLS } from '../server/mcp.js';
import { composerOf, createScreen } from '../server/screen.js';
import { fakeWorker, fakeRepo } from './demo.js';

const until = async (f, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const screenOf = (q, id) => (q.screenOf(id)?.lines(60) ?? []).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const count = (text, re) => text.split('\n').filter(l => re.test(l)).length;

async function setup(opts = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-ship-'))), repo = fakeRepo(), told = [];
  const billion = { running: true, send: text => { told.push(text); return true; } };
  let q;
  const srv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const worker = q.workerOf(String(req.headers.authorization).replace(/^Bearer /, ''));
    if (!worker) { res.statusCode = 401; return res.end(); }
    res.end(JSON.stringify(await handleMcpMessage(JSON.parse(body), null, null, { quests: q, worker })));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/mcp`;
  q = createQuests({ configDir: dir, billion: () => billion, mcpUrl: () => url, review: () => 'pr', worker: { command: fakeWorker, ...opts } });
  q.addRepo(repo.dir);
  const s = {
    q, told, card: id => q.read(id),
    async run(detail) { const { card } = q.post({ title: 'Fix the thing', detail, requiresPr: true }); await q.dispatch(); return card.id; },
    async cleanup() { q.stop(); await new Promise(r => srv.close(r)); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); },
  };
  return s;
}

test('composerOf: the input box\'s typed text, and a dim suggestion apart from it', () => {
  const sc = createScreen();
  sc.write('❯ You are a worker. Run /ship\r\n\r\n⏺ Nothing started.\r\n' + '─'.repeat(20) + '\r\n❯ \x1b[2m/ship\x1b[22m\r\n' + '─'.repeat(20) + '\r\n   ❯ 1. Yes\r\n');
  return new Promise(r => setTimeout(r, 50)).then(() => {
    assert.deepEqual(composerOf(sc.rows(40)), { typed: '', ghost: '/ship' }, 'the last ❯ at column 0, never an indented menu\'s');
    sc.write('\x1b[3A\r\x1b[J❯ /ship\r\n');
    return new Promise(r => setTimeout(r, 50));
  }).then(() => {
    assert.deepEqual(composerOf(sc.rows(40)), { typed: '/ship', ghost: '' });
    assert.equal(composerOf([[['plain text']]]), null);
    sc.dispose();
  });
});

test('a worker whose own Skill(ship) refused, left with "/ship" suggested in its box, gets /ship typed and sent, and opens the PR', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship');
    await until(() => s.card(id).state === 'review');
    assert.equal(s.card(id).prUrl, 'https://github.com/example/sample/pull/7');
    await until(() => /SHIP STARTED/.test(screenOf(s.q, id)), 5000);
    assert.ok(!s.told.some(t => /stalled/.test(t)));
  } finally { await s.cleanup(); }
});

test('the same with nothing suggested in the box: the turn\'s own Skill(ship) call is the ask', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship FAKE:noghost');
    await until(() => s.card(id).state === 'review');
    await until(() => /SHIP STARTED/.test(screenOf(s.q, id)), 5000);
  } finally { await s.cleanup(); }
});

test('ask_for_ship: typed only once the turn is over (nothing while "esc to interrupt" shows), then sent', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship-ask FAKE:busy');
    await until(() => /Shipping… \(esc to interrupt\)/.test(screenOf(s.q, id)), 5000);
    await new Promise(r => setTimeout(r, 700));
    assert.doesNotMatch(screenOf(s.q, id), /❯ \/ship/, 'nothing typed into a turn still running');
    await until(() => s.card(id).state === 'review');
    await until(() => /SHIP STARTED/.test(screenOf(s.q, id)), 5000);
  } finally { await s.cleanup(); }
});

test('an Enter that is lost leaves "/ship" sitting in the box: it gets Enter again and goes', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship-ask FAKE:drop-enter');
    await until(() => s.card(id).state === 'review');
    await until(() => /SHIP STARTED/.test(screenOf(s.q, id)), 5000);
  } finally { await s.cleanup(); }
});

test('a /ship that never leaves the box: Enter at most SHIP_ENTERS times, then the worker is stalled and Vega told', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship-ask FAKE:deaf');
    await until(() => s.q.statusOf(s.card(id)) === 'stalled', 20_000);
    await until(() => s.told.some(t => /stalled at \/ship/.test(t)));
    const line = s.told.find(t => /stalled at \/ship/.test(t));
    assert.match(line, new RegExp(`Enter pressed ${quests.SHIP_ENTERS} times, and it is still sitting there unsent`));
    assert.match(line, /gh pr create/);
    assert.equal(s.card(id).state, 'in-progress');
  } finally { await s.cleanup(); }
});

test('the worker is told to ask for /ship, not to run it; ask_for_ship is a worker tool, refused on a quest with no PR', async () => {
  const p = workerPrompt({ title: 'x', requiresPr: true }, 'Wren');
  assert.match(p, /call `ask_for_ship` and end your turn/);
  assert.doesNotMatch(p, /run \/ship/);
  assert.ok(WORKER_TOOLS.some(t => t.name === 'ask_for_ship'));
  const q = { shipTo: () => assert.fail('not for a quest with no PR') };
  const r = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_for_ship', arguments: {} } }, null, null, { quests: q, worker: { id: 'q1', requiresPr: false } });
  assert.match(r.result.content[0].text, /needs no pull request/);
});

// Review leads on #172 (quest qb3a173d3), each reproduced here before it was fixed

test('composerOf on real Claude Code 2.1.331 screens: the dim suggestion is dim to its first cell (the cursor is the terminal\'s, not drawn), and typed text is not', () => {
  const real = JSON.parse(readFileSync(new URL('./fixtures/claude-ship-screens.json', import.meta.url), 'utf8'));
  assert.deepEqual(composerOf(real.ghost.rows), { typed: '', ghost: '/ship' });
  assert.equal(real.ghost.cursor.col, 2, 'the cursor sits on the suggestion\'s first cell');
  assert.deepEqual(composerOf(real.typed.rows), { typed: '/ship', ghost: '' }, 'the slash menu under it ("  ❯ /ship …") is indented: not the box');
  assert.ok(real.busyViewportTail.slice(-12).some(l => /esc to interrupt/.test(l)), 'mid-turn, "esc to interrupt" is on the footer under the box');
});

test('a stall at /ship clears when the worker starts a turn again (told another way), so it is no longer stalled', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship-ask FAKE:deaf');
    await until(() => s.q.statusOf(s.card(id)) === 'stalled', 20_000);
    s.q.typeTo(id, 'Open the pull request with gh pr create and call finish_job.');
    await until(() => s.q.statusOf(s.card(id)) === 'running', 5000);
  } finally { await s.cleanup(); }
});

test('a "/ship" that never shows in the box is typed at most SHIP_TYPES times, then the worker is stalled with the reason', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship-ask FAKE:swallow');
    await until(() => s.told.some(t => /stalled at \/ship/.test(t)), 25_000);
    assert.match(s.told.find(t => /stalled at \/ship/.test(t)), new RegExp(`typed into its input box ${quests.SHIP_TYPES} times and never showed there`));
  } finally { await s.cleanup(); }
});

test('someone\'s text left in the box: /ship is never typed over it, and after the give-up time the worker is stalled, saying why', async () => {
  const s = await setup({ shipGiveUpMs: 3000 });
  try {
    const id = await s.run('FAKE:ship-ask FAKE:draft');
    await until(() => s.told.some(t => /stalled at \/ship/.test(t)), 15_000);
    assert.match(s.told.find(t => /stalled at \/ship/.test(t)), /other text sat in its input box for 3 seconds/);
    assert.match(screenOf(s.q, id), /❯ half a thought$/m);
  } finally { await s.cleanup(); }
});

test('a /ship that fails partway and leaves itself suggested again is not typed again', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship FAKE:ship-fail');
    await until(() => /SHIP STARTED/.test(screenOf(s.q, id)), 10_000);
    await sleep(6000);
    assert.equal(count(screenOf(s.q, id), /^SHIP STARTED$/), 1);
  } finally { await s.cleanup(); }
});

for (const [blocker, what] of [['bash', 'ran a command after its Skill(ship) and reported a blocker'], ['finish', 'had finish_job refused']]) {
  test(`a worker that ${what} does not get /ship typed`, async () => {
    const s = await setup();
    try {
      const id = await s.run(`FAKE:ship FAKE:blocker=${blocker}`);
      await until(() => /❯ \/ship/.test(screenOf(s.q, id)) || /Blocked|not logged in\.$/m.test(screenOf(s.q, id)), 10_000);
      await sleep(4000);
      assert.doesNotMatch(screenOf(s.q, id), /SHIP STARTED/);
      assert.equal(s.card(id).state, 'in-progress');
    } finally { await s.cleanup(); }
  });
}

test('a person\'s keys in its terminal call off an armed /ship; asked again, it waits out the quiet time after their last key', async () => {
  const s = await setup({ shipQuietMs: 1500 });
  try {
    const id = await s.run('FAKE:ship-ask FAKE:busy');
    await until(() => /Shipping… \(esc to interrupt\)/.test(screenOf(s.q, id)), 5000);
    assert.ok(s.q.writeTo(id, 'h'));
    await until(() => /✻ Crunched/.test(screenOf(s.q, id)), 5000);
    await sleep(4000);
    assert.doesNotMatch(screenOf(s.q, id), /SHIP STARTED/, 'called off');
    assert.notEqual(s.q.statusOf(s.card(id)), 'stalled');
    s.q.writeTo(id, '\x15');
    const asked = Date.now();
    s.q.shipTo(id);
    await until(() => /SHIP STARTED/.test(screenOf(s.q, id)), 10_000);
    assert.ok(Date.now() - asked >= 1500, 'nothing typed within the quiet time');
    await until(() => s.card(id).state === 'review');
  } finally { await s.cleanup(); }
});

test('Enter goes SHIP_ENTER_MS after "/ship" first shows in the box, not after it was written', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship-ask FAKE:slow-echo');
    await until(() => s.card(id).state === 'review');
    assert.doesNotMatch(screenOf(s.q, id), /EARLY ENTER/);
  } finally { await s.cleanup(); }
});

test('no Enter while a turn runs under the typed "/ship": it waits for the turn to end', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship-ask FAKE:rebusy');
    await until(() => s.card(id).state === 'review');
    assert.doesNotMatch(screenOf(s.q, id), /BUSY ENTER/);
  } finally { await s.cleanup(); }
});
