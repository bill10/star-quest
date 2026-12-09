// The colony's pour (server/pour.js, server/tokens.js turn/target): which project a user's turn of Vega's is about, from
// the Star Quest calls it makes, and the pour, trickle and token move that follow. Made-up repos, quests and transcript
// lines in scratch dirs only; no real transcript or config is read.
// protects: "It doesn't need to send a rocket for every message I send. It could be different animation. For example, if
//   I send a message for project A, then A's site starts building with tokens 'pour' into it." (owner 12/7)
// fails_when: a call that names a repo or project doesn't aim the pour at its district, a call that names none does, a
//   project Star Quest knows has no district until it has tokens, the pour waits for the turn's end, a turn with no project aims at
//   any district (Vega is none: owner 12/8, "It is not a project and it is always on forever"; the page pours it onto the
//   landing pad), a worker at work trickles nowhere, or a turn's tokens stay with Vega after it worked on a project (or
//   land on a district when it didn't)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { callTargets, POUR_TOOLS } from '../server/pour.js';
import { createTokens, POUR_MAX_MS, projectKey, SETTLE_MS, VEGA } from '../server/tokens.js';

const REPOS = ['/Users/alex/code/garden-planner', '/Users/alex/code/recipe-box', '/Users/alex/work/recipe-box-api'];
const CARDS = { qaaaa0001: { id: 'qaaaa0001', repo: REPOS[0] }, qaaaa0002: { id: 'qaaaa0002', repo: REPOS[1] } };
const ctx = { repos: REPOS, card: id => CARDS[id] ?? null, named: REPOS.map(r => ({ key: r, name: r.split('/').pop() })) };
// Vega's own spend since the colony began, as colony.json keeps it: in the corner's total, never a district (so never in byProject)
const vegaOf = w => JSON.parse(readFileSync(join(w.configDir, 'colony.json'), 'utf8')).totals[VEGA] ?? 0;

test('post_job aims at the repo it names (path or folder name), or the only repo; never adds one', () => {
  assert.deepEqual(callTargets('post_job', { repo: 'garden-planner', title: 'x' }, ctx), [REPOS[0]]);
  assert.deepEqual(callTargets('post_job', { repo: 'Recipe-Box' }, ctx), [REPOS[1]], 'a folder name, any case');
  assert.deepEqual(callTargets('post_job', { repo: '/Users/alex/work/recipe-box-api/' }, ctx), [REPOS[2]], 'a full path');
  assert.deepEqual(callTargets('post_job', { repo: '/Users/alex/code/new-thing' }, ctx), [], 'a path not added yet: no district to pour into');
  assert.deepEqual(callTargets('post_job', {}, ctx), [], 'no repo named among several');
  assert.deepEqual(callTargets('post_job', {}, { ...ctx, repos: [REPOS[1]] }), [REPOS[1]], 'the only repo');
  assert.deepEqual(callTargets('mcp__star-quest__post_job', { repo: 'garden-planner' }, ctx), [REPOS[0]], 'Claude Code\'s full tool name');
  const home = homedir();
  assert.deepEqual(callTargets('post_job', { repo: '~/code/garden-planner' }, { ...ctx, repos: [`${home}/code/garden-planner`] }), [`${home}/code/garden-planner`], '~/ is home');
});

test('read_job, close_job and merge_quest aim at their quest\'s repo', () => {
  for (const tool of ['read_job', 'close_job', 'merge_quest']) assert.deepEqual(callTargets(tool, { id: 'qaaaa0002' }, ctx), [REPOS[1]], tool);
  assert.deepEqual(callTargets('read_job', { id: 'qzzzz9999' }, ctx), [], 'no such quest');
  assert.deepEqual(callTargets('read_job', {}, ctx), []);
});

test('notify_user, post_note and show_email_draft aim at their project, matched by name', () => {
  assert.deepEqual(callTargets('notify_user', { text: 'Merge?', project: 'Garden Planner' }, ctx), [REPOS[0]], 'case, spaces and dashes aside');
  assert.deepEqual(callTargets('post_note', { text: 'n', project: 'recipe box' }, ctx), [REPOS[1]]);
  assert.deepEqual(callTargets('show_email_draft', { project: 'Vega' }, ctx), [], 'Vega is no project');
  assert.deepEqual(callTargets('post_note', { text: 'n', project: 'general' }, ctx), [], '"general" is no project');
  assert.deepEqual(callTargets('post_note', { text: 'n' }, ctx), [], 'none given');
  assert.deepEqual(callTargets('notify_user', { project: 'Tax Return' }, ctx), [], 'a project with no repo or district');
});

test('other calls name no project', () => {
  for (const tool of ['tell_user', 'set_status', 'list_jobs', 'add_repo', 'give_user_file']) {
    assert.equal(POUR_TOOLS.has(tool), false, tool);
    assert.deepEqual(callTargets(tool, { repo: 'garden-planner', project: 'recipe-box', id: 'qaaaa0001' }, ctx), [], tool);
  }
  assert.deepEqual(callTargets('post_job', null, ctx), []);
});

// A scratch config dir and Claude dir: Vega's transcript, and two quests' worktrees for two made-up repos
const line = (id, n) => `${JSON.stringify({ type: 'assistant', message: { id, role: 'assistant', content: [], usage: { input_tokens: 0, output_tokens: n, cache_creation_input_tokens: 0, cache_read_input_tokens: 99 } }, timestamp: new Date(Date.now() + 60_000).toISOString() })}\n`; // after the colony's start
function world() {
  const root = mkdtempSync(join(tmpdir(), 'sq-pour-'));
  const configDir = join(root, 'config'), claudeDir = join(root, 'claude');
  mkdirSync(join(configDir, 'billion'), { recursive: true });
  const folder = cwd => { const d = join(claudeDir, 'projects', projectKey(cwd)); mkdirSync(d, { recursive: true }); return d; };
  const vega = join(folder(join(configDir, 'billion')), 's.jsonl');
  const cards = [{ id: 'qaaaa0001', repo: REPOS[0], state: 'review' }, { id: 'qaaaa0002', repo: REPOS[1], state: 'in-progress' }, { id: 'qaaaa0003', repo: REPOS[2], state: 'in-progress', gone: true }];
  writeFileSync(vega, line('msg_v0', 50_000));
  writeFileSync(join(folder(join(configDir, 'worktrees', 'qaaaa0001-1a2b3c')), 'a.jsonl'), line('msg_g0', 300_000));
  writeFileSync(join(folder(join(configDir, 'worktrees', 'qaaaa0002-1a2b3c')), 'b.jsonl'), line('msg_r0', 2_000));
  let t = 1_000_000;
  const clock = { now: () => t, add: ms => { t += ms; } };
  return { root, configDir, claudeDir, vega, cards, clock };
}

test('a user\'s turn aims at no district until it touches a project (the page pours onto the pad), then into that project\'s, mid-turn', async () => {
  const w = world(), seen = [];
  const tokens = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, now: w.clock.now, intervalMs: 0, onChange: v => seen.push(v) });
  try {
    const v0 = await tokens.refresh();
    const plot = name => v0.byProject.find(p => p.name === name).plot;
    assert.equal(v0.pour, null, 'no turn, no pour');
    assert.deepEqual(v0.trickle, [plot('recipe-box')], 'the worker at work on recipe-box trickles into it; a stopped one does not');

    tokens.turn(w.clock.now());
    assert.equal(v0.byProject.some(p => p.name === 'Vega'), false, 'Vega is no district');
    assert.equal('homePlot' in v0, false);
    assert.deepEqual(tokens.named().map(p => p.key).includes(VEGA), false, 'nor a project a call can name');
    assert.deepEqual(seen.at(-1).pour, { plots: [], names: [], at: 1_000_000 }, 'the send: a turn at once, aimed at no district');
    tokens.target([join(w.configDir, 'billion')]); // a call about Vega's own desk: still no district
    assert.deepEqual(seen.at(-1).pour, { plots: [], names: [], at: 1_000_000 });
    assert.equal(tokens.target([REPOS[0]]), true);
    assert.deepEqual(seen.at(-1).pour.plots, [plot('garden-planner')], 'the first call naming a project redirects it, before the turn ends');
    assert.equal(tokens.target([REPOS[0]]), false, 'the same project again changes nothing');
    tokens.target([REPOS[2]]); // recipe-box-api: no tokens yet, but a quest's repo, so an empty lot to pour into
    assert.deepEqual(seen.at(-1).pour.plots, [plot('garden-planner'), plot('recipe-box-api')]);
    assert.deepEqual(seen.at(-1).pour.names, ['garden-planner', 'recipe-box-api']);
    assert.equal(seen.at(-1).byProject.find(p => p.name === 'recipe-box-api').tokens, 0, 'its district from the start, an empty lot');
    tokens.turn(1_000_000); // the same turn's next hook: nothing new
    assert.equal(seen.at(-1).pour.at, 1_000_000);

    // the turn's tokens: written to Vega's transcript while it ran (a count mid-turn holds them: no district grows or shrinks
    // for them yet), then it ends
    appendFileSync(w.vega, line('msg_v1', 40_000));
    const mid = await tokens.refresh();
    assert.equal(vegaOf(w), 50_000, 'held, not counted to Vega');
    appendFileSync(w.vega, line('msg_v2', 20_000));
    tokens.turn(null);
    assert.equal(seen.at(-1).pour, null, 'the turn over: the pour stops');
    w.clock.add(SETTLE_MS);
    const v1 = await tokens.refresh();
    const tok = name => v1.byProject.find(p => p.name === name)?.tokens;
    // split three ways: the call about Vega's own desk keeps its third with Vega (the total, no district), so no district
    // grows from spend that wasn't for it
    assert.equal(vegaOf(w), 70_000, 'a third with Vega');
    assert.equal(tok('garden-planner'), 320_000, 'a third to garden-planner');
    assert.equal(tok('recipe-box-api'), 20_000, 'a third to recipe-box-api, its empty lot built on');
    assert.ok(Number.isInteger(v1.byProject.find(p => p.name === 'recipe-box-api').plot));
    assert.equal(v1.total, 70_000 + 320_000 + 2_000 + 20_000, 'nothing counted twice or lost');
  } finally {
    await tokens.close();
    rmSync(w.root, { recursive: true, force: true });
  }
});

test('a turn that touches no project lands on no district, only the total; a background turn pours nothing', async () => {
  const w = world(), seen = [];
  const tokens = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, now: w.clock.now, intervalMs: 0, onChange: v => seen.push(v) });
  try {
    await tokens.refresh();
    tokens.target([REPOS[0]]);
    assert.equal(seen.at(-1).pour, null, 'a call outside a user\'s turn aims nothing');
    tokens.turn(w.clock.now());
    appendFileSync(w.vega, line('msg_v1', 7_000));
    tokens.turn(null);
    w.clock.add(SETTLE_MS);
    const v = await tokens.refresh();
    assert.equal(vegaOf(w), 57_000, 'kept with Vega\'s own spend (the total), on no district');
    assert.equal(v.byProject.some(p => p.name === 'Vega'), false, 'no district for it');
    assert.equal(seen.filter(x => x.pour).every(x => !x.pour.plots.length), true, 'no district ever worked for it');
    assert.equal(v.byProject.find(p => p.name === 'garden-planner').tokens, 300_000);
  } finally {
    await tokens.close();
    rmSync(w.root, { recursive: true, force: true });
  }
});

test('the tokens land at the count after the Stop, or when the next turn begins, each turn its own', async () => {
  const w = world();
  const tokens = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, now: w.clock.now, intervalMs: 0 });
  try {
    await tokens.refresh();
    tokens.turn(w.clock.now());
    tokens.target([REPOS[1]]);
    appendFileSync(w.vega, line('msg_v1', 10_000));
    tokens.turn(null);
    let v = await tokens.refresh(); // at once: the transcript may not have its last line yet
    assert.equal(vegaOf(w), 50_000, 'held until it lands');
    assert.equal(v.byProject.find(p => p.name === 'recipe-box').tokens, 2_000);
    w.clock.add(500);
    tokens.turn(w.clock.now()); // the next send, before the move
    w.clock.add(SETTLE_MS);
    v = await tokens.refresh();
    assert.equal(v.byProject.find(p => p.name === 'recipe-box').tokens, 12_000);
    appendFileSync(w.vega, line('msg_v2', 4_000));
    tokens.target([REPOS[0]]);
    tokens.turn(null);
    w.clock.add(SETTLE_MS);
    v = await tokens.refresh();
    assert.equal(v.byProject.find(p => p.name === 'garden-planner').tokens, 304_000, 'the second turn moves only its own');
    assert.equal(vegaOf(w), 50_000);
  } finally {
    await tokens.close();
    rmSync(w.root, { recursive: true, force: true });
  }
});

test('a turn whose Stop never comes pours for POUR_MAX_MS at most; a hold left by a restart lands at the first count', async () => {
  const w = world(), seen = [];
  let tokens = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, now: w.clock.now, intervalMs: 0, onChange: v => seen.push(v) });
  try {
    await tokens.refresh();
    const at = w.clock.now();
    tokens.turn(at);
    tokens.target([REPOS[1]]);
    w.clock.add(POUR_MAX_MS + 1);
    tokens.turn(at); // the next hook still names that turn (turns.js never saw its Stop)
    assert.equal(seen.at(-1).pour, null, 'the pour stopped');
    // a new turn, its tokens held, and the server stops before they land
    tokens.turn(w.clock.now());
    tokens.target([REPOS[0]]);
    appendFileSync(w.vega, line('msg_v1', 9_000));
    await tokens.refresh();
    await tokens.close();
    tokens = createTokens({ configDir: w.configDir, claudeDir: w.claudeDir, cards: () => w.cards, now: w.clock.now, intervalMs: 0 });
    const v = await tokens.refresh();
    assert.equal(v.byProject.find(p => p.name === 'garden-planner').tokens, 309_000, 'landed where it worked after the restart');
    assert.equal(vegaOf(w), 50_000);
  } finally {
    await tokens.close();
    rmSync(w.root, { recursive: true, force: true });
  }
});
