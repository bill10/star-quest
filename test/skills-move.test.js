// Moving a skill into a family from the Skills page (server/skills.js moveSkill, POST /api/skills/move): the move
// written into skill-families.json with the rest of the file as the user had it, a bad id and an unknown skill refused,
// a new family added (never an entry changed or deleted), the route's gate, the broadcast, and the seeding never
// undoing a move. A scratch HOME of made-up skills (test/fake-skills.js); the real ~/.claude and ~/.star-quest never read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { familyId, moveSkill, readMap, scanSkills } from '../server/skills.js';
import { scanPackages } from '../server/skill-packages.js';
import { startServer } from '../server/index.js';
import { connect } from '../public/billion.js';
import { fakeSkillsHome } from './fake-skills.js';

const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-move-')));
const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
// The user's own map: hand-written, with keys Star Quest doesn't know and a family of their own
const USERS_MAP = {
  note: 'my own map, keep this',
  skills: { 'release-notes': 'writing', 'csv-data-summarizer': 'built-in' },
  sources: { 'anthropic-skills': 'built-in' },
  families: { writing: { name: 'Writing', sigil: 'doc', about: 'Words.', lead: ['release-notes'] }, garden: { name: 'Garden', sigil: 'box', about: 'Mine.' } },
  regions: [{ id: 'dev', name: 'Mine', at: [0.1, 0.1], size: [0.2, 0.2] }],
  packages: { own: { region: 'dev' } },
};
const familyIn = (book, name) => book.find(f => f.skills.some(s => s.name === name))?.id;

// Value: protects=the move's write; fails_when=another key of the user's file is lost or changed, a family entry is overwritten, an unknown skill or a bad id is written, the write isn't atomic (a temp file left behind); why_new=moving from the page is new; seam=the real file in a scratch config dir
test('a move: written by name, everything else kept; a bad id and an unknown skill refused; a new family added', async () => {
  const h = await fakeSkillsHome(), dir = scratch(), file = join(dir, 'skill-families.json');
  writeFileSync(file, JSON.stringify(USERS_MAP, null, 2));
  const book = () => scanSkills({ configDir: dir, home: h.home, claudeDir: h.claude });
  try {
    assert.equal(familyIn(book(), 'proofread'), 'other', 'no family claims proofread');

    assert.deepEqual(moveSkill({ configDir: dir, book: book(), skill: 'proofread', family: 'writing' }), { family: 'writing', created: false });
    const after = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(after, { ...USERS_MAP, skills: { ...USERS_MAP.skills, proofread: 'writing' } }, 'only skills.proofread changed');
    assert.equal(familyIn(book(), 'proofread'), 'writing');
    assert.deepEqual(readdirSync(dir).filter(f => f.endsWith('.tmp')), [], 'no temp file left');

    // Any skill, not only Other's: a misfiled one moves too; a family the scan names without an entry is fine (marketing, from its source)
    assert.ok(!moveSkill({ configDir: dir, book: book(), skill: 'release-notes', family: 'marketing' }).error);
    assert.equal(familyIn(book(), 'release-notes'), 'marketing');
    // Back to Other
    assert.ok(!moveSkill({ configDir: dir, book: book(), skill: 'release-notes', family: 'other' }).error);
    assert.equal(familyIn(book(), 'release-notes'), 'other');

    // Already in that family: nothing written (a family from its source stays the source's)
    const kept = readFileSync(file, 'utf8');
    assert.deepEqual(moveSkill({ configDir: dir, book: book(), skill: 'copywriting', family: 'marketing' }), { family: 'marketing', created: false });
    assert.equal(readFileSync(file, 'utf8'), kept, 'no write for a skill already there');
    assert.ok(!('copywriting' in JSON.parse(kept).skills));

    const before = readFileSync(file, 'utf8');
    for (const family of ['Writing', '../etc', 'no such family', '', null, 7, 'nope-not-here'])
      assert.match(moveSkill({ configDir: dir, book: book(), skill: 'proofread', family }).error ?? '', /no family by that id/, `refused: ${family}`);
    assert.match(moveSkill({ configDir: dir, book: book(), skill: 'not-installed', family: 'writing' }).error, /isn’t installed/);
    assert.match(moveSkill({ configDir: dir, book: book(), skill: { name: 'proofread' }, family: 'writing' }).error, /isn’t installed/);
    assert.equal(readFileSync(file, 'utf8'), before, 'a refusal writes nothing');

    // A new family: its id from the name, { name, sigil, about: '' }
    assert.equal(familyId('Home & Garden Tools'), 'home-garden-tools');
    assert.equal(familyId('  Café  '), 'cafe');
    assert.deepEqual(moveSkill({ configDir: dir, book: book(), skill: 'proofread', newName: 'Home & Garden Tools' }), { family: 'home-garden-tools', created: true });
    const made = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(made.families['home-garden-tools'], { name: 'Home & Garden Tools', sigil: 'scroll', about: '' });
    assert.deepEqual(made.families.garden, USERS_MAP.families.garden, 'the user\'s own family kept');
    assert.equal(made.skills.proofread, 'home-garden-tools');
    // A name that comes to an existing id joins that family and never rewrites it
    assert.deepEqual(moveSkill({ configDir: dir, book: book(), skill: 'release-notes', newName: 'GARDEN' }), { family: 'garden', created: false });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).families.garden, USERS_MAP.families.garden);
    assert.match(moveSkill({ configDir: dir, book: book(), skill: 'proofread', newName: '!!!' }).error, /letter a–z or a digit/);
    assert.match(moveSkill({ configDir: dir, book: book(), skill: 'proofread', newName: 'Финансы' }).error, /letter a–z or a digit/);
    assert.match(moveSkill({ configDir: dir, book: book(), skill: 'proofread', newName: '   ' }).error, /name/);
    assert.match(moveSkill({ configDir: dir, book: book(), skill: 'proofread', newName: 'x'.repeat(41) }).error, /up to 40/);

    // Writing moved everyone out of Writing: the family drops off the book, its entry stays in the file
    assert.ok(!moveSkill({ configDir: dir, book: book(), skill: 'proofread', family: 'garden' }).error);
    assert.ok(!book().some(f => f.id === 'writing'));
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).families.writing, USERS_MAP.families.writing);

    // A broken file is never overwritten
    writeFileSync(file, '{ not json');
    assert.match(moveSkill({ configDir: dir, book: book(), skill: 'proofread', family: 'other' }).error, /can’t be read/);
    assert.equal(readFileSync(file, 'utf8'), '{ not json');
  } finally { h.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=a move surviving the map's seeding; fails_when=readMap's region and package upgrades (LATER_REGIONS, the old names) or a fresh seed bring the default's skill entry back; why_new=moves are new; seam=readMap over the real default
test('seeding never undoes a move: a skill the default files elsewhere stays where the user put it', async () => {
  const h = await fakeSkillsHome(), dir = scratch(), file = join(dir, 'skill-families.json');
  try {
    // No file yet: the default is seeded, release-notes in writing; then moved
    const book = () => scanSkills({ configDir: dir, home: h.home, claudeDir: h.claude });
    assert.equal(familyIn(book(), 'release-notes'), 'writing');
    assert.ok(!moveSkill({ configDir: dir, book: book(), skill: 'release-notes', family: 'engineering' }).error);
    // A copy from before regions, money and the renames: every upgrade runs, the move stays
    const old = JSON.parse(readFileSync(file, 'utf8'));
    delete old.regions; delete old.packages;
    writeFileSync(file, JSON.stringify(old));
    for (let i = 0; i < 3; i++) {
      assert.equal(readMap(dir).skills['release-notes'], 'engineering');
      assert.equal(familyIn(book(), 'release-notes'), 'engineering');
    }
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).skills['release-notes'], 'engineering', 'reading never writes the file back');
    assert.ok(!('regions' in JSON.parse(readFileSync(file, 'utf8'))));
    // Other's old line, as the default used to seed it, reads as the new one; one the user wrote stays
    const other = about => { const m = JSON.parse(readFileSync(file, 'utf8')); m.families.other.about = about; writeFileSync(file, JSON.stringify(m)); moveSkill({ configDir: dir, book: book(), skill: 'proofread', family: 'other' }); return book().find(f => f.id === 'other')?.about; };
    assert.match(other('Skills no family takes yet. Name one under "skills" in skill-families.json to file it.'), /from its plate on the Skills page/);
    assert.equal(other('My strays.'), 'My strays.');
  } finally { h.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=the route; fails_when=it skips the cookie, Origin or header gate, takes a bad id, doesn't broadcast skills-state, or the chart doesn't carry the skill's family and the list; why_new=the route is new; seam=the real server over HTTP and its WebSocket
test('the move route: behind the gate, refuses what it should, broadcasts skills-state, and the chart carries each skill\'s family', async () => {
  const h = await fakeSkillsHome(), dir = scratch(), file = join(dir, 'skill-families.json');
  writeFileSync(file, JSON.stringify(USERS_MAP, null, 2));
  const app = await startServer({ configDir: dir, port: 0, billion: false, quests: { gh: async () => '{}' }, skills: { home: h.home, claudeDir: h.claude } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1', 'Content-Type': 'application/json' };
  const post = (body, headers = own) => fetch(`${base}/api/skills/move`, { method: 'POST', headers, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
  const engine = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: base, cookie: app.cookie } }) });
  const skillOf = (chart, name) => chart.packages.flatMap(p => p.branches.flatMap(b => b.skills)).find(s => s.name === name);
  try {
    await until(() => engine.state.connected);
    const chart = await fetch(`${base}/api/skills`, { headers: { cookie: app.cookie } }).then(r => r.json());
    assert.equal(skillOf(chart, 'proofread').family, 'other');
    assert.equal(skillOf(chart, 'release-notes').family, 'writing');
    assert.deepEqual(chart.families.at(-1), { id: 'other', name: 'Other', sigil: 'scroll' }, 'Other last');
    assert.deepEqual(chart.families.slice(0, 2), [{ id: 'writing', name: 'Writing', sigil: 'doc' }, { id: 'garden', name: 'Garden', sigil: 'box' }], 'the map\'s families first, in its order');
    assert.ok(chart.families.some(f => f.id === 'marketing'), 'a family a source names');
    assert.ok(!skillOf(chart, 'loop')?.family, 'Claude Code\'s own skills (not on disk) can\'t move');

    // The gate
    const untouched = readFileSync(file, 'utf8');
    assert.equal((await post({ skill: 'proofread', family: 'writing' }, { 'Content-Type': 'application/json' })).status, 401);
    assert.equal((await post({ skill: 'proofread', family: 'writing' }, { ...own, 'X-Star-Quest': '' })).status, 403);
    assert.equal((await post({ skill: 'proofread', family: 'writing' }, { ...own, origin: 'http://evil.example' })).status, 403);
    assert.equal((await post({ skill: 'proofread', family: 'Bad Id!' })).status, 409);
    assert.equal((await post({ skill: 'nobody-installed-this', family: 'writing' })).status, 409);
    assert.equal(readFileSync(file, 'utf8'), untouched, 'nothing refused was written');

    // A move: the chart back with it, every page told
    const was = engine.state.skills;
    const r = await post({ skill: 'proofread', family: 'garden' });
    assert.equal(r.status, 200, r.error);
    assert.equal(skillOf(r, 'proofread').family, 'garden');
    await until(() => engine.state.skills !== was && engine.state.skills?.families);
    assert.equal(familyIn(engine.state.skills.families, 'proofread'), 'garden', 'skills-state carries the move');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).note, 'my own map, keep this');

    // A new family through the route
    const n = await post({ skill: 'proofread', newName: 'Side projects' });
    assert.equal(n.status, 200, n.error);
    assert.equal(skillOf(n, 'proofread').family, 'side-projects');
    assert.ok(n.families.some(f => f.id === 'side-projects' && f.name === 'Side projects'));
    // And it is what post_job's skills check against
    assert.ok(scanSkills({ configDir: dir, home: h.home, claudeDir: h.claude }).some(f => f.id === 'side-projects'));
    assert.equal(scanPackages({ configDir: dir, home: h.home, claudeDir: h.claude }).families.find(f => f.id === 'side-projects').sigil, 'scroll');
  } finally { engine.close(); await app.close(); h.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});
