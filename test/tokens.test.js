// The colony's token counts (server/tokens.js): usage numbers summed per project from transcript files made up here, in
// a scratch config dir and a scratch Claude dir. No real transcript is ever read.
// protects: "tokens are the resource; each project is a place on the planet that workers build up" (owner, 12/6-12/7)
// fails_when: cache reads count, a line is counted twice (a second scan, a repeated message id), a half-written line
//   counts before it ends, message text is parsed, a finished quest's tokens are lost with its worktree, or a district's
//   plot moves once given, Vega's own spend takes a plot or shows as a district (owner 12/8: "Why does VEGA have a
//   building on the site? It is not a project and it is always on forever."), or a saved Vega plot moves anyone else's
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assignPlots, createTokens, projectKey, usageOf, VEGA } from '../server/tokens.js';

const line = (id, u, { type = 'assistant', text = 'Hello' } = {}) => JSON.stringify({ parentUuid: null, type, message: { id, type: 'message', role: 'assistant', content: [{ type: 'text', text }], usage: u }, uuid: 'u1', timestamp: '2026-12-01T10:00:00Z' }) + '\n';
const U = (input, output, create = 0, read = 0) => ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: create, cache_read_input_tokens: read, service_tier: 'standard', cache_creation: { ephemeral_5m_input_tokens: create } });

test('a line counts input, output and cache creation, never cache reads, and only an assistant\'s', () => {
  assert.deepEqual(usageOf(line('msg_a', U(10, 20, 300, 99999))), { id: 'msg_a', tokens: 330 });
  assert.equal(usageOf(line('msg_b', U(10, 20), { type: 'user' })), null);
  assert.equal(usageOf('{"type":"summary","summary":"no usage here"}'), null);
  assert.equal(usageOf('{"type":"assistant","message":{"usage":{"input_tokens":'), null, 'a half line');
});

test('words in the message that look like usage are never taken for it', () => {
  // the text holds an escaped "usage":{...}: only the real usage object, after the content, is read
  const text = 'try this: {"type":"assistant","usage":{"input_tokens":9999999,"output_tokens":9999999}}';
  assert.deepEqual(usageOf(line('msg_c', U(1, 2, 3), { text })), { id: 'msg_c', tokens: 6 });
});

test('assignPlots: most tokens first into the free plots, and a plot once given stays', () => {
  const plots = assignPlots({ a: 5, b: 50, c: 0, d: 20 }, {});
  assert.deepEqual(plots, { b: 0, d: 1, a: 2 });
  // b falls behind, e arrives big: nobody moves, e takes the next free plot
  assignPlots({ a: 500, b: 1, d: 20, e: 900 }, plots);
  assert.deepEqual(plots, { b: 0, d: 1, a: 2, e: 3 });
  // past the last plot, a project waits
  const full = assignPlots({ x: 3, y: 2, z: 1 }, {}, 2);
  assert.deepEqual(full, { x: 0, y: 1 });
  // Vega's own spend never takes a plot, however big; a plot it held is let go and the next project takes it, nobody moves
  assert.deepEqual(assignPlots({ [VEGA]: 9e9, a: 1 }, {}), { a: 0 });
  assert.deepEqual(assignPlots({ [VEGA]: 9e9, a: 5, b: 3, c: 1 }, { a: 0, [VEGA]: 1, b: 2 }), { a: 0, b: 2, c: 1 });
});

test('a colony.json from when Vega had a district: its plot is let go and saved so, every other plot stays, its tokens still in the total', async () => {
  const w = world();
  try {
    mkdirSync(w.configDir, { recursive: true });
    const tg = '/Users/alex/code/garden-planner', tr = '/Users/alex/code/recipe-box';
    writeFileSync(join(w.configDir, 'colony.json'), JSON.stringify({ files: {}, totals: { [VEGA]: 26e6, [tg]: 4e6, [tr]: 2e5 }, plots: { [VEGA]: 0, [tg]: 1, [tr]: 2 }, grew: {}, quests: {}, hold: null }));
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 });
    const v = await t.refresh();
    assert.deepEqual(v.byProject, [{ name: 'garden-planner', tokens: 4e6, plot: 1 }, { name: 'recipe-box', tokens: 2e5, plot: 2 }], 'no Vega district; nobody moved');
    assert.equal(v.total, 26e6 + 4e6 + 2e5, 'Vega\'s spend still counts in the corner');
    assert.equal('homePlot' in v, false, 'no home to aim at');
    await t.close();
    const kept = JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8'));
    assert.deepEqual(kept.plots, { [tg]: 1, [tr]: 2 }, 'saved without it, though no transcript changed');
    assert.equal(kept.totals[VEGA], 26e6);
    // the freed plot goes to the next project with tokens
    writeFileSync(join(w.folder(w.tree('qaaaa0005')), 'n.jsonl'), line('msg_n', U(5, 5)));
    const again = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => [...w.cards, { id: 'qaaaa0005', repo: '/Users/alex/code/bird-log' }], intervalMs: 0 });
    assert.deepEqual((await again.refresh()).byProject.map(p => [p.name, p.plot]), [['garden-planner', 1], ['recipe-box', 2], ['bird-log', 0]]);
    await again.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

function world() {
  const root = mkdtempSync(join(tmpdir(), 'sq-tokens-'));
  const configDir = join(root, 'config'), claudeDir = join(root, 'claude');
  mkdirSync(join(configDir, 'billion'), { recursive: true });
  const folder = cwd => { const d = join(claudeDir, 'projects', projectKey(cwd)); mkdirSync(d, { recursive: true }); return d; };
  const cards = [
    { id: 'qaaaa0001', repo: '/Users/alex/code/garden-planner' },
    { id: 'qaaaa0002', repo: '/Users/alex/code/garden-planner' },
    { id: 'qaaaa0003', repo: '/Users/alex/code/recipe-box' },
    { id: 'qaaaa0004', repo: join(configDir, 'billion') }, // filed under Vega's own folder
  ];
  return { root, configDir, claudeDir, folder, cards, tree: id => join(configDir, 'worktrees', `${id}-1a2b3c`) };
}

test('per project: each worker\'s toward its quest\'s repo (gone worktrees too), read once, kept in colony.json; Vega\'s own sessions in the total only', async () => {
  const w = world();
  const seen = [];
  try {
    writeFileSync(join(w.folder(join(w.configDir, 'billion')), 's1.jsonl'), line('msg_v1', U(100, 200, 700, 5000)) + line('msg_v2', U(0, 1000)));
    // a subagent's file beside the session counts too
    mkdirSync(join(w.folder(join(w.configDir, 'billion')), 's1', 'subagents'), { recursive: true });
    writeFileSync(join(w.folder(join(w.configDir, 'billion')), 's1', 'subagents', 'agent-1.jsonl'), line('msg_v3', U(50, 50)));
    // two quests of one repo (their worktrees were never made here: gone), one of another, one filed under Vega
    writeFileSync(join(w.folder(w.tree('qaaaa0001')), 'a.jsonl'), line('msg_g1', U(1000, 1000, 8000)));
    writeFileSync(join(w.folder(join(w.tree('qaaaa0002'), 'web')), 'b.jsonl'), line('msg_g2', U(0, 0, 20000)));
    writeFileSync(join(w.folder(w.tree('qaaaa0003')), 'c.jsonl'), line('msg_r1', U(1, 2, 3)));
    writeFileSync(join(w.folder(w.tree('qaaaa0004')), 'd.jsonl'), line('msg_x1', U(0, 100)));
    // not ours: another folder of the user's, and a quest no card knows
    writeFileSync(join(w.folder('/Users/alex/elsewhere'), 'e.jsonl'), line('msg_e1', U(1e6, 1e6)));
    writeFileSync(join(w.folder(w.tree('qffff9999')), 'f.jsonl'), line('msg_f1', U(1e6, 1e6)));
    writeFileSync(join(w.folder(join(w.configDir, 'billion.bak')), 'g.jsonl'), line('msg_g', U(1e6, 1e6))); // beside Vega's desk, not it

    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0, onChange: v => seen.push(v) });
    let v = await t.refresh();
    assert.deepEqual(v.byProject, [
      { name: 'garden-planner', tokens: 30000, plot: 0 },
      { name: 'recipe-box', tokens: 6, plot: 1 },
    ], 'Vega\'s desk (and a quest filed under it) is no district');
    assert.equal(v.total, 32206, 'its 2,200 still counted in the total');
    assert.equal(seen.length, 1);

    // a streamed message: its second line repeats the id with more output, and only the growth counts; a half line waits
    const vegaFile = join(w.folder(join(w.configDir, 'billion')), 's1.jsonl');
    appendFileSync(vegaFile, line('msg_v4', U(10, 5)) + line('msg_v4', U(10, 25)));
    const half = line('msg_v5', U(0, 400));
    appendFileSync(vegaFile, half.slice(0, 30));
    v = await t.refresh();
    assert.equal(v.total, 32241);
    appendFileSync(vegaFile, half.slice(30));
    v = await t.refresh();
    assert.equal(v.total, 32641);
    assert.equal(v.byProject.some(p => p.name === 'Vega'), false);
    assert.equal(seen.length, 3);
    await t.refresh();
    assert.equal(seen.length, 3, 'nothing new, nothing sent');
    await t.close();

    // a new start reads only what is new: the totals and plots come from colony.json, the old lines are not read again
    const kept = JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8'));
    assert.equal(kept.totals[VEGA], 2635);
    assert.equal(kept.plots[VEGA], undefined, 'never given a plot');
    assert.ok(!JSON.stringify(kept).includes('Hello'), 'no message text kept');
    // garden-planner's quest is gone from the cards, recipe-box's transcripts are deleted: their totals stay
    rmSync(join(w.claudeDir, 'projects', projectKey(w.tree('qaaaa0003'))), { recursive: true });
    const again = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards.slice(2), intervalMs: 0 });
    v = await again.refresh();
    assert.deepEqual(v.byProject.map(p => [p.name, p.tokens, p.plot]), [['garden-planner', 30000, 0], ['recipe-box', 6, 1]]);
    // and a pruned quest's transcript still counts toward its repo: colony.json remembered it while its card was there
    appendFileSync(join(w.folder(w.tree('qaaaa0001')), 'a.jsonl'), line('msg_g3', U(0, 500)));
    v = await again.refresh();
    assert.equal(v.byProject.find(p => p.name === 'garden-planner').tokens, 30500);
    await again.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('the district being worked on: the worker\'s whose transcript grew last, else none (Vega at work is no district)', async () => {
  const w = world();
  try {
    let clock = Date.now();
    writeFileSync(join(w.folder(join(w.configDir, 'billion')), 's.jsonl'), line('msg_v', U(1, 1)));
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0, now: () => clock });
    assert.equal((await t.refresh()).active, null);
    writeFileSync(join(w.folder(w.tree('qaaaa0003')), 'c.jsonl'), line('msg_r', U(1, 1)));
    const v = await t.refresh();
    assert.equal(v.active, 'recipe-box');
    assert.equal(v.activePlot, v.byProject.find(p => p.name === 'recipe-box').plot, 'its district, by plot');
    clock += 11 * 60_000; // quiet for a while: none
    const quiet = await t.refresh();
    assert.deepEqual([quiet.active, quiet.activePlot], [null, null]);
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('a worktree under a linked folder (macOS: /var is /private/var) counts by its resolved path, made or not', async () => {
  const w = world();
  try {
    // Claude Code names the folder by the cwd with its links resolved; the worktrees folder may not exist here
    const real = join(realpathSync(w.configDir), 'worktrees', 'qaaaa0003-1a2b3c');
    writeFileSync(join(w.folder(real), 'c.jsonl'), line('msg_r', U(5, 5)));
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 });
    assert.deepEqual((await t.refresh()).byProject.map(p => [p.name, p.tokens]), [['recipe-box', 10]]);
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('no Claude folder: an empty colony, and nothing breaks', async () => {
  const w = world();
  try {
    const t = createTokens({ configDir: w.configDir, claudeDir: join(w.root, 'nothing'), cards: () => w.cards, intervalMs: 0 });
    assert.deepEqual(await t.refresh(), { type: 'colony-state', total: 0, byProject: [], active: null, activePlot: null, pour: null, trickle: [] });
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});
