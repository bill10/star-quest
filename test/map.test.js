// Map (server/map.js): each repo on the board as a place, read off throwaway git
// repos: its remote reduced to host and owner/name (a token in the URL never
// reaches the page), its default branch, its open quests by column, its last
// finished one; and the page's adapter (map-read, stable spots, the busiest). No Claude usage.
// The Map page is hidden for now (no clear use yet); these keep what it needs working for when it comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { readPlaces, remoteRepo } from '../server/map.js';
import { startServer } from '../server/index.js';
import { connect, map, SLOTS } from '../public/billion.js';
import { fakeRepo, git, NO_SKILLS } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const SECRET = 'ghp_s3cretT0ken';

test('remoteRepo: host and owner/name, never the user or token', () => {
  assert.deepEqual(remoteRepo(`https://alex:${SECRET}@github.com/bill10/star-quest.git`), { host: 'github.com', repo: 'bill10/star-quest' });
  assert.deepEqual(remoteRepo(`https://x-access-token:${SECRET}@github.com/bill10/star-quest`), { host: 'github.com', repo: 'bill10/star-quest' });
  assert.deepEqual(remoteRepo('git@github.com:example/finnamon.git'), { host: 'github.com', repo: 'example/finnamon' });
  assert.deepEqual(remoteRepo('ssh://git@gitlab.example.com:2222/group/sub/app.git'), { host: 'gitlab.example.com', repo: 'sub/app' });
  for (const bad of ['', '/local/path/repo', 'file:///tmp/repo', 'https://github.com/only-owner', 'https://github.com/a/b%20c', 'not a url']) assert.equal(remoteRepo(bad), null, bad);
});

// Value: protects=the Map's counts and remotes; fails_when=a column is miscounted, a schedule counts as open, the last finished isn't the newest, a token or URL reaches the page; why_new=the Map is new; seam=real git repos; no_claim=a remote's reachability (the Backpack's keys)
test('readPlaces: remote, branch, open quests by column, last finished; no credentials', async () => {
  const a = fakeRepo('finnamon'), b = fakeRepo('life-admin');
  try {
    git(a.dir, 'remote', 'add', 'origin', `https://alex:${SECRET}@github.com/example/finnamon.git`);
    git(a.dir, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
    git(a.dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    const card = (id, repo, state, more) => ({ id, title: `Quest ${id}`, repo, state, ...more });
    const cards = [
      card('t1', a.dir, 'todo'), card('t2', a.dir, 'todo'),
      card('p1', a.dir, 'in-progress', { worker: 'Kestrel' }),
      card('r1', a.dir, 'review', { worker: 'Wren' }),
      card('s1', a.dir, 'todo', { schedule: '0 7 * * 1' }), // a schedule isn't an open quest
      card('d1', a.dir, 'done', { doneAt: '2026-11-01T10:00:00Z', reason: 'Accepted' }),
      card('d2', a.dir, 'done', { doneAt: '2026-11-06T10:00:00Z', reason: 'Merged, PR #58' }),
      card('x1', b.dir, 'review'),
    ];
    const places = await readPlaces({ repos: [a.dir, b.dir], cards });
    const [f, l] = places;
    assert.equal(f.name, 'finnamon');
    assert.equal(f.id, 'finnamon');
    assert.equal(f.host, 'github.com');
    assert.equal(f.repo, 'example/finnamon');
    assert.equal(f.branch, 'trunk', 'origin\'s default branch');
    assert.deepEqual([f.open.todo.length, f.open['in-progress'].length, f.open.review.length, f.count], [2, 1, 1, 4]);
    assert.equal(f.open['in-progress'][0].worker, 'Kestrel');
    assert.deepEqual(f.last, { title: 'Quest d2', doneAt: '2026-11-06T10:00:00Z', reason: 'Merged, PR #58' });
    assert.deepEqual([l.host, l.repo, l.branch, l.count, l.last], [null, null, 'main', 1, null], 'no remote: local only, the branch checked out');
    const sent = JSON.stringify(places);
    for (const leak of [SECRET, 'alex:', 'https://', a.dir, tmpdir()]) assert.ok(!sent.includes(leak), `no ${leak} reaches the page`);

    // Two repos of the same folder name get different anchors
    const c = fakeRepo('finnamon');
    try { assert.deepEqual((await readPlaces({ repos: [a.dir, c.dir] })).map(p => p.id), ['finnamon', 'finnamon-2']); } finally { c.cleanup(); }
  } finally { a.cleanup(); b.cleanup(); }
});

test('map(): a stable spot per place, the busiest, the list busiest first', () => {
  const place = (name, count) => ({ id: name, name, count, open: { todo: [], 'in-progress': [], review: [] } });
  const one = map({ map: { places: [place('finnamon', 1), place('agent-007', 3), place('star-quest', 0)] } });
  assert.equal(one.busiest.name, 'agent-007');
  assert.equal(one.open, 4);
  assert.deepEqual(one.list.map(p => p.name), ['agent-007', 'finnamon', 'star-quest']);
  assert.equal(new Set(one.places.map(p => p.slot)).size, 3, 'no two places on one spot');
  // Adding a repo moves none of the others, and every load puts them in the same spots
  const two = map({ map: { places: [place('finnamon', 1), place('agent-007', 3), place('star-quest', 0), place('life-admin', 2)] } });
  assert.deepEqual(two.places.slice(0, 3).map(p => [p.x, p.y]), one.places.map(p => [p.x, p.y]));
  const many = map({ map: { places: Array.from({ length: SLOTS.length + 2 }, (_, i) => place(`r${i}`, 0)) } });
  assert.equal(many.places.filter(p => p.slot !== null).length, SLOTS.length, 'the rest are on the list only');
  assert.equal(map({}).loaded, false);
});

test('map-read on the real server: the places from the board, no credentials', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-map-'))), repo = fakeRepo('finnamon');
  git(repo.dir, 'remote', 'add', 'origin', `https://alex:${SECRET}@github.com/example/finnamon.git`);
  writeFileSync(join(dir, 'quests.json'), JSON.stringify({ repos: [repo.dir], cards: [
    { id: 'q1', title: 'Fix the login bug', repo: repo.dir, state: 'review', worker: 'Kestrel', postedAt: '2026-11-08T08:00:00Z' },
    { id: 'q2', title: 'Share a list', repo: repo.dir, state: 'todo', holdUntil: '2099-01-01T00:00:00Z', postedAt: '2026-11-08T08:00:00Z' },
  ] }));
  const app = await startServer({ configDir: dir, port: 0, billion: false, quests: { gh: async () => '{}' }, skills: NO_SKILLS });
  const engine = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } }) });
  try {
    await until(() => engine.state.connected);
    engine.readMap();
    await until(() => engine.state.map);
    const m = map(engine.state);
    assert.equal(m.places.length, 1);
    assert.deepEqual([m.places[0].repo, m.places[0].count, m.places[0].open.review[0].title], ['example/finnamon', 2, 'Fix the login bug']);
    assert.equal(m.busiest.name, 'finnamon');
    assert.ok(!JSON.stringify(engine.state.map).includes(SECRET) && !JSON.stringify(engine.state.map).includes(repo.dir), 'no token or path');
  } finally { engine.close(); await app.close(); repo.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});
