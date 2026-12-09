// The colony's token counts (server/tokens.js): usage numbers summed per project from transcript files made up here, in
// a scratch config dir and a scratch Claude dir. No real transcript is ever read.
// protects: "tokens are the resource; each project is a place on the planet that workers build up" (owner, 12/6-12/7)
//   "All projects should start an empty lot, right? Then as I work on them, they develop into more complete buildings" (owner 12/8)
// fails_when: cache reads count, a line is counted twice (a second scan, a repeated message id), a half-written line
//   counts before it ends, message text is parsed, a finished quest's tokens are lost with its worktree, a district's
//   plot moves once given, the colony's start moves after it is saved, a line from before it (by its own time, not the
//   file's) counts toward a stage, a project Star Quest knows has no district until it has tokens, Vega's own spend takes a plot or shows as a district (owner 12/8: "Why does VEGA have a
//   building on the site? It is not a project and it is always on forever."), or a saved Vega plot moves anyone else's
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assignPlots, createTokens, PLOTS_LAYOUT, projectKey, usageOf, VEGA } from '../server/tokens.js';

// a line written a minute after now unless at says otherwise (the colony starts when a test makes it, so its lines are after)
const line = (id, u, { type = 'assistant', text = 'Hello', at = Date.now() + 60_000 } = {}) => JSON.stringify({ parentUuid: null, type, message: { id, type: 'message', role: 'assistant', content: [{ type: 'text', text }], usage: u }, uuid: 'u1', timestamp: new Date(at).toISOString() }) + '\n';
const U = (input, output, create = 0, read = 0) => ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: create, cache_read_input_tokens: read, service_tier: 'standard', cache_creation: { ephemeral_5m_input_tokens: create } });

test('a line counts input, output and cache creation, never cache reads, and only an assistant\'s', () => {
  assert.deepEqual(usageOf(line('msg_a', U(10, 20, 300, 99999), { at: Date.UTC(2026, 11, 1, 10) })), { id: 'msg_a', tokens: 330, at: Date.UTC(2026, 11, 1, 10) });
  assert.equal(usageOf(line('msg_b', U(10, 20), { type: 'user' })), null);
  assert.equal(usageOf('{"type":"summary","summary":"no usage here"}'), null);
  assert.equal(usageOf('{"type":"assistant","message":{"usage":{"input_tokens":'), null, 'a half line');
});

test('words in the message that look like usage are never taken for it', () => {
  // the text holds an escaped "usage":{...}: only the real usage object, after the content, is read
  const text = 'try this: {"type":"assistant","usage":{"input_tokens":9999999,"output_tokens":9999999}}';
  assert.deepEqual(usageOf(line('msg_c', U(1, 2, 3), { text, at: 5e12 })), { id: 'msg_c', tokens: 6, at: 5e12 });
  // and a timestamp in the text is not the line's own: only the last one, after the content
  const stamp = 'see {\\"timestamp\\":\\"2099-01-01T00:00:00Z\\"}';
  assert.equal(usageOf(line('msg_d', U(1, 1), { text: stamp, at: 5e12 })).at, 5e12);
  assert.equal(usageOf(JSON.stringify({ type: 'assistant', message: { id: 'msg_e', usage: U(1, 1) } })).at, null, 'no time of its own');
});

test('assignPlots: most tokens first into the free plots (a known project at zero too), and a plot once given stays', () => {
  const plots = assignPlots({ a: 5, b: 50, c: 0, d: 20 }, {});
  assert.deepEqual(plots, { b: 0, d: 1, a: 2, c: 3 });
  // b falls behind, e arrives big: nobody moves, e takes the next free plot
  assignPlots({ a: 500, b: 1, c: 0, d: 20, e: 900 }, plots);
  assert.deepEqual(plots, { b: 0, d: 1, a: 2, c: 3, e: 4 });
  // past the last plot, a project waits
  const full = assignPlots({ x: 3, y: 2, z: 1 }, {}, 2);
  assert.deepEqual(full, { x: 0, y: 1 });
  // every plot an empty lot: a project that starts spending takes the last-placed lot's plot; one that has built keeps its own
  const lots = assignPlots({ p: 0, q: 0, r: 0 }, {}, 3);
  assert.deepEqual(lots, { p: 0, q: 1, r: 2 });
  assignPlots({ p: 0, q: 5, r: 0, s: 900 }, lots, 3);
  assert.deepEqual(lots, { p: 0, q: 1, s: 2 }, 'r, an empty lot, gives its plot up');
  assignPlots({ p: 7, q: 5, r: 0, s: 900, t: 50 }, lots, 3);
  assert.deepEqual(lots, { p: 0, q: 1, s: 2 }, 'no lot left: t waits, r stays off');
  // Vega's own spend never takes a plot, however big; a plot it held is let go and the next project takes it, nobody moves
  assert.deepEqual(assignPlots({ [VEGA]: 9e9, a: 1 }, {}), { a: 0 });
  assert.deepEqual(assignPlots({ [VEGA]: 9e9, a: 5, b: 3, c: 1 }, { a: 0, [VEGA]: 1, b: 2 }), { a: 0, b: 2, c: 1 });
});

test('a colony.json from when Vega had a district: its plot is let go and saved so, every other plot stays, its tokens still in the total', async () => {
  const w = world();
  try {
    mkdirSync(w.configDir, { recursive: true });
    const tg = '/Users/alex/code/garden-planner', tr = '/Users/alex/code/recipe-box'; // both on the board (w.cards)
    writeFileSync(join(w.configDir, 'colony.json'), JSON.stringify({ files: {}, totals: { [VEGA]: 26e6, [tg]: 4e6, [tr]: 2e5 }, plots: { [VEGA]: 0, [tg]: 1, [tr]: 2 }, grew: {}, quests: {}, hold: null, since: Date.now() - 1000, allTime: 90e6, layout: PLOTS_LAYOUT }));
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 });
    const v = await t.refresh();
    assert.deepEqual(v.byProject, [{ name: 'garden-planner', tokens: 4e6, plot: 1 }, { name: 'recipe-box', tokens: 2e5, plot: 2 }], 'no Vega district; nobody moved');
    assert.equal(v.total, 90e6, 'the corner\'s all-time total, Vega\'s spend in it, untouched');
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
    assert.equal(v.total, 32206, 'the corner readout: what was read (not the folders that aren\'t ours), Vega\'s 2,200 too');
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

test('only the theme\'s plots are given: one past them (given on a theme with more) is kept, not drawn, and given to nobody else', () => {
  // on a two-plot theme, b and c keep plots 6 and 7 for a theme that has them; a new project takes only a plot this one has
  assert.deepEqual(assignPlots({ a: 9, b: 8, c: 7, d: 0, e: 5 }, { a: 0, b: 6, c: 7, d: 1 }, 2), { a: 0, b: 6, c: 7, e: 1 }, 'e, with tokens, takes empty lot d\'s plot; b and c are not moved');
  assert.deepEqual(assignPlots({ a: 9, f: 1 }, { a: 0 }, 2), { a: 0, f: 1 });
});

test('a theme switch moves no district: plots the smaller theme lacks are kept, and stand again on the larger', async () => {
  const w = world();
  try {
    writeFileSync(join(w.folder(w.tree('qaaaa0001')), 'a.jsonl'), line('msg_g1', U(0, 900)));
    writeFileSync(join(w.folder(w.tree('qaaaa0003')), 'c.jsonl'), line('msg_r1', U(0, 500)));
    let n = 6;
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, plotCount: () => n, intervalMs: 0 });
    const plots = v => v.byProject.map(p => [p.name, p.plot]);
    assert.deepEqual(plots(await t.refresh()), [['garden-planner', 0], ['recipe-box', 1]]);
    n = 1; // a one-plot theme: recipe-box is not drawn, but keeps its plot
    assert.deepEqual(plots(await t.refresh()), [['garden-planner', 0], ['recipe-box', null]]);
    n = 0; // a theme with no plots (Library): no colony, nothing handed out or taken back
    assert.deepEqual(plots(await t.refresh()), [['garden-planner', null], ['recipe-box', null]]);
    n = 6;
    assert.deepEqual(plots(await t.refresh()), [['garden-planner', 0], ['recipe-box', 1]], 'back where they stood');
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('the counter gives only as many plots as the theme in use has', async () => {
  const w = world();
  try {
    writeFileSync(join(w.folder(w.tree('qaaaa0001')), 'a.jsonl'), line('msg_g1', U(0, 900)));
    writeFileSync(join(w.folder(w.tree('qaaaa0003')), 'c.jsonl'), line('msg_r1', U(0, 500)));
    writeFileSync(join(w.folder(w.tree('qaaaa0005')), 'n.jsonl'), line('msg_n1', U(0, 100)));
    const cards = [...w.cards, { id: 'qaaaa0005', repo: '/Users/alex/code/bird-log' }];
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => cards, plotCount: () => 2, intervalMs: 0 });
    const v = await t.refresh();
    assert.deepEqual(v.byProject.map(p => [p.name, p.plot]), [['garden-planner', 0], ['recipe-box', 1], ['bird-log', null]], 'the third waits for a plot');
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('plots saved on an older layout move to the new plots in token order, once, and stay there after a restart', async () => {
  const w = world();
  try {
    // colony.json from before the plots changed meaning (a start, no layout): recipe-box, the busiest, sat on plot 2, Vega's desk on 0 (from before Vega had no district)
    const recipe = '/Users/alex/code/recipe-box', garden = '/Users/alex/code/garden-planner';
    const gardenLog = join(w.folder(w.tree('qaaaa0001')), 'a.jsonl');
    writeFileSync(gardenLog, '');
    writeFileSync(join(w.configDir, 'colony.json'), JSON.stringify({ files: {}, totals: { [VEGA]: 500, [garden]: 9000, [recipe]: 40000 }, plots: { [VEGA]: 0, [garden]: 1, [recipe]: 2 }, grew: {}, quests: {}, hold: null, since: 0, allTime: 49500 }));
    let t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 });
    let v = await t.refresh();
    assert.deepEqual(v.byProject.map(p => [p.name, p.plot]), [['recipe-box', 0], ['garden-planner', 1]], 'most tokens first, on the new plots; none for Vega');
    await t.close();
    const saved = JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8'));
    assert.equal(saved.layout, PLOTS_LAYOUT);
    assert.deepEqual(saved.plots, { [recipe]: 0, [garden]: 1 });
    assert.equal(saved.totals[VEGA], 500, 'Vega\'s spend still counted in the total');

    // a restart keeps them, even once garden-planner has spent the most: a district never moves again
    appendFileSync(gardenLog, line('msg_g1', U(0, 100000)));
    t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 });
    v = await t.refresh();
    assert.deepEqual(v.byProject.map(p => [p.name, p.plot]), [['garden-planner', 1], ['recipe-box', 0]]);
    await t.close();
    assert.deepEqual(JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8')).plots, { [recipe]: 0, [garden]: 1 });
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('an older colony.json with a plot for Vega: quitting before the first count still leaves every plot to be given again', async () => {
  const w = world();
  try {
    const recipe = '/Users/alex/code/recipe-box', garden = '/Users/alex/code/garden-planner';
    writeFileSync(join(w.configDir, 'colony.json'), JSON.stringify({ files: {}, totals: { [VEGA]: 500, [garden]: 9000, [recipe]: 40000 }, plots: { [VEGA]: 0, [garden]: 1, [recipe]: 2 }, grew: {}, quests: {}, hold: null, since: 0, allTime: 49500 }));
    // the constructor saves at once (Vega's plot let go); the server stops before any count
    await createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 }).close();
    const saved = JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8'));
    assert.ok(saved.layout !== PLOTS_LAYOUT || !Object.keys(saved.plots).length, `never the new layout with the old plots (${JSON.stringify(saved)})`);
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 });
    assert.deepEqual((await t.refresh()).byProject.map(p => [p.name, p.plot]), [['recipe-box', 0], ['garden-planner', 1]], 'most tokens first on the next start');
    await t.close();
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
    assert.deepEqual((await t.refresh()).byProject.map(p => [p.name, p.tokens]), [['recipe-box', 10], ['garden-planner', 0]]);
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('no Claude folder: every known project an empty lot on its plot, and nothing breaks', async () => {
  const w = world();
  try {
    const t = createTokens({ configDir: w.configDir, claudeDir: join(w.root, 'nothing'), cards: () => w.cards, repos: () => ['/Users/alex/code/tide-tables'], intervalMs: 0 });
    assert.deepEqual(await t.refresh(), { type: 'colony-state', total: 0, byProject: [
      { name: 'garden-planner', tokens: 0, plot: 0 }, // and no Vega: its desk (and the quest filed under it) is no project
      { name: 'recipe-box', tokens: 0, plot: 1 },
      { name: 'tide-tables', tokens: 0, plot: 2 }, // an added repo with no quest yet
    ], active: null, activePlot: null, pour: null, trickle: [] });
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('an empty lot no longer known goes, plot and all; a project that has built stays', async () => {
  const w = world();
  try {
    let repos = ['/Users/alex/code/tide-tables', '/Users/alex/code/kite-log'], cards = w.cards;
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => cards, repos: () => repos, intervalMs: 0 });
    let v = await t.refresh();
    assert.deepEqual(v.byProject.map(p => p.name).sort(), ['garden-planner', 'kite-log', 'recipe-box', 'tide-tables']);
    writeFileSync(join(w.folder(w.tree('qaaaa0003')), 'c.jsonl'), line('msg_r', U(5, 5)));
    repos = []; cards = w.cards.slice(2); // the repos removed; garden-planner's quests gone from the board (still in colony.json's quests)
    v = await t.refresh();
    assert.deepEqual(v.byProject.map(p => [p.name, p.tokens]), [['recipe-box', 10]], 'recipe-box has built, so it stays even without a card later');
    cards = [];
    v = await t.refresh();
    assert.deepEqual(v.byProject.map(p => p.name), ['recipe-box']);
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('the colony\'s start: saved once, kept across restarts; lines before it count toward no stage, by their own time', async () => {
  const w = world();
  try {
    let clock = Date.UTC(2026, 11, 8, 12);
    const at = h => clock + h * 3600e3;
    const garden = join(w.folder(w.tree('qaaaa0001')), 'a.jsonl');
    // years of history in the same file as today's work: the file is new (its mtime now), its old lines are not
    writeFileSync(garden, line('msg_old1', U(0, 900e6), { at: Date.UTC(2024, 0, 1) }) + line('msg_old2', U(0, 50e6), { at: at(-1) }));
    const open = () => createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, now: () => clock, intervalMs: 0 });
    const t = open();
    const since = JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8')).since;
    assert.equal(since, clock, 'saved at once, the first time');
    let v = await t.refresh();
    assert.deepEqual(v.byProject.map(p => [p.name, p.tokens]), [['garden-planner', 0], ['recipe-box', 0]], 'every project starts at zero: an empty lot');
    assert.equal(v.total, 950e6, 'the corner readout keeps all time');
    // a streamed message that began before the start and grew after: only the growth after counts
    appendFileSync(garden, line('msg_old2', U(0, 50e6 + 40e3), { at: at(1) }) + line('msg_new', U(10e3, 20e3), { at: at(1) }));
    v = await t.refresh();
    assert.equal(v.byProject.find(p => p.name === 'garden-planner').tokens, 70e3);
    await t.close();
    // a restart a day later keeps the start: the old lines are not counted, new ones are
    clock += 864e5;
    const again = open();
    assert.equal(JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8')).since, since, 'kept across a restart');
    appendFileSync(garden, line('msg_late', U(0, 5), { at: clock }) + line('msg_back', U(0, 1e6), { at: since - 1 }));
    v = await again.refresh();
    assert.equal(v.byProject.find(p => p.name === 'garden-planner').tokens, 70_005, 'a line dated before the start never counts, even read late');
    await again.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('a colony.json from before the start: its all-time totals go to the readout, every district starts over at zero', async () => {
  const w = world();
  try {
    writeFileSync(join(w.configDir, 'colony.json'), JSON.stringify({ files: { 'x/a.jsonl': { at: 10, id: null, n: 0 } }, totals: { '/Users/alex/code/garden-planner': 400e6, [VEGA]: 90e6 }, plots: { '/Users/alex/code/garden-planner': 0, [VEGA]: 1 }, grew: {}, quests: {}, hold: null }));
    const t = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, intervalMs: 0 });
    const v = await t.refresh();
    assert.equal(v.total, 490e6);
    assert.ok(v.byProject.every(p => p.tokens === 0), 'all empty lots');
    const kept = JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8'));
    assert.ok(Number.isFinite(kept.since));
    assert.deepEqual(kept.plots, { '/Users/alex/code/garden-planner': 0, '/Users/alex/code/recipe-box': 1 }, 'picked again, and none for Vega');
    assert.deepEqual(kept.files, { 'x/a.jsonl': { at: 10, id: null, n: 0 } }, 'how far each file was read is kept');
    await t.close();
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});
