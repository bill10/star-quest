// Skills (server/skills.js): the installed skills read off a throwaway HOME of
// fake SKILL.md files (the user's, gstack's, a plugin's, a repo's own),
// grouped into families by skill-families.json, unmapped ones in Other; the
// page's adapter (skills-read, the search, the fold); and post_job's skills
// field, down to the worker's prompt. No Claude usage, the real ~/.claude never read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { frontMatter, oneLine, readMap, scanSkills, skillsSection, sourceFamily, DEFAULT_MAP_FILE } from '../server/skills.js';
import { startServer } from '../server/index.js';
import { connect, skills, FOLD } from '../public/billion.js';
import { fakeRepo } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const skill = (dir, name, description, folder = name) => {
  mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, folder, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`);
};

// A HOME as Claude Code and the skills CLI leave it
function fakeHome() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sq-home-'))), claude = join(home, '.claude'), skillsDir = join(claude, 'skills');
  skill(skillsDir, 'ship', 'Tests, a review, then the PR. Bumps the version too.');
  skill(skillsDir, 'investigate', 'Finds the root cause before fixing.');
  skill(skillsDir, 'copywriting', 'Page copy in your voice.');
  skill(skillsDir, 'seo-audit', 'What stops a page from being found.');
  skill(skillsDir, 'release-notes', 'Writes release notes from merged PRs.');
  skill(skillsDir, 'pet-names', 'Names a new pet. Nobody filed this one.');
  // folded description, and a folder named differently from the skill
  mkdirSync(join(skillsDir, 'odd-folder'));
  writeFileSync(join(skillsDir, 'odd-folder', 'SKILL.md'), '---\nname: folded\ndescription: >\n  A long description\n  over two lines.\n---\n');
  mkdirSync(join(skillsDir, 'not-a-skill')); // no SKILL.md
  // gstack: its skills are symlinks into ~/.claude/skills/gstack
  skill(join(skillsDir, 'gstack'), 'browse', 'Opens a page, reads it, clicks through. (gstack)');
  symlinkSync(join(skillsDir, 'gstack', 'browse'), join(skillsDir, 'browse'));
  mkdirSync(join(home, '.agents'));
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ skills: {
    copywriting: { source: 'coreyhaines31/marketingskills' }, 'seo-audit': { source: 'coreyhaines31/marketingskills' }, 'release-notes': { source: 'example/writing-skills' },
  } }));
  // two plugins, one switched off
  for (const [id, on] of [['tidy@market', true], ['loud@market', false]]) {
    const at = join(claude, 'plugins', 'cache', id);
    skill(join(at, 'skills'), id.split('@')[0], `The ${id} plugin's skill.`);
  }
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'tidy@market': [{ scope: 'user', installPath: join(claude, 'plugins', 'cache', 'tidy@market') }],
    'loud@market': [{ scope: 'user', installPath: join(claude, 'plugins', 'cache', 'loud@market') }],
  } }));
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'tidy@market': true, 'loud@market': false } }));
  return { home, claude, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

test('front matter, one line, and a source\'s family', () => {
  assert.deepEqual(frontMatter('---\nname: "qa"\ndescription: |\n  Clicks through.\n  Fixes it.\n---\nbody'), { name: 'qa', description: 'Clicks through. Fixes it.' });
  assert.deepEqual(frontMatter('no front matter'), {});
  assert.equal(oneLine('Opens a page, reads it, clicks through. Then more. (gstack)'), 'Opens a page, reads it, clicks through.');
  assert.ok(oneLine('x'.repeat(400)).length <= 160);
  assert.equal(sourceFamily('coreyhaines31/marketingskills'), 'marketing');
  assert.equal(sourceFamily('heygen-com/hyperframes'), 'hyperframes');
  assert.equal(sourceFamily('example/writing-skills'), 'writing');
});

// Value: protects=the skill book's listing and grouping; fails_when=a source is missed (the user's, gstack's, a plugin's, a repo's), a switched-off plugin shows, a skill lands in the wrong family, or an unmapped one is dropped instead of filed under Other; why_new=Skills is new; seam=the files Claude Code reads; no_claim=Claude Code's bundled skills (they live in its binary)
test('listing and grouping: every source, families by name, lock source and gstack, plugins on only, unmapped in Other', () => {
  const h = fakeHome(), config = mkdtempSync(join(tmpdir(), 'sq-skills-')), repo = fakeRepo('finnamon'), twin = fakeRepo('finnamon');
  try {
    skill(join(repo.dir, '.claude', 'skills'), 'deploy-finnamon', 'Deploys Finnamon to its server.');
    skill(join(twin.dir, '.claude', 'skills'), 'deploy-finnamon', 'Deploys the other Finnamon.');
    // a plugin installed for one repo only
    skill(join(h.claude, 'plugins', 'cache', 'local@market', 'skills'), 'local', 'Only for finnamon.');
    const installed = JSON.parse(readFileSync(join(h.claude, 'plugins', 'installed_plugins.json'), 'utf8'));
    installed.plugins['local@market'] = [{ scope: 'project', projectPath: repo.dir, installPath: join(h.claude, 'plugins', 'cache', 'local@market') }];
    writeFileSync(join(h.claude, 'plugins', 'installed_plugins.json'), JSON.stringify(installed));
    const book = scanSkills({ configDir: config, home: h.home, claudeDir: h.claude, repos: [repo.dir, twin.dir] });
    const by = Object.fromEntries(book.map(f => [f.id, f]));
    const names = id => by[id]?.skills.map(s => s.name);
    assert.deepEqual(names('engineering'), ['investigate', 'ship'], 'the default map files ship and investigate by name');
    assert.deepEqual(names('marketing'), ['copywriting', 'seo-audit'], 'the lock file\'s source names the family');
    assert.deepEqual(names('writing'), ['release-notes']);
    assert.deepEqual(names('gstack'), ['browse'], 'a symlink into gstack\'s folder is gstack\'s, listed once');
    assert.deepEqual(names('tidy'), ['tidy:tidy'], 'a plugin\'s skill, by its plugin\'s name');
    assert.ok(!book.some(f => f.skills.some(s => s.name.startsWith('loud:'))), 'a switched-off plugin is not listed');
    assert.deepEqual(names('other'), ['deploy-finnamon', 'deploy-finnamon', 'folded', 'pet-names'], 'unmapped skills go in Other; each repo keeps its own of a name');
    assert.deepEqual(by.other.skills.filter(s => s.name === 'deploy-finnamon').map(s => s.repoPath).sort(), [repo.dir, twin.dir].sort());
    assert.equal(by.local.skills[0].repoPath, repo.dir, 'a project-scope plugin is its repo\'s only');
    const prompt = r => skillsSection({ skills: ['other'], repo: r.dir }, book);
    assert.match(prompt(repo), /Deploys Finnamon to its server/);
    assert.doesNotMatch(prompt(repo), /the other Finnamon/, 'two repos of one folder name keep their own skills');
    assert.match(prompt(twin), /the other Finnamon/);
    assert.doesNotMatch(prompt(twin), /\blocal:local\b/);
    assert.equal(book.at(-1).id, 'other', 'Other is the last page');
    assert.equal(by.other.skills.find(s => s.name === 'deploy-finnamon').repo, 'finnamon', 'a repo\'s own skill says where');
    assert.equal(by.other.skills.find(s => s.name === 'folded').line, 'A long description over two lines.');
    assert.equal(by.gstack.skills[0].line, 'Opens a page, reads it, clicks through.');
    assert.deepEqual([by.engineering.name, by.engineering.sigil], ['Engineering', 'gear'], 'the family\'s name and sigil from the map');
    assert.match(by.engineering.about, /^Lets workers/);
    assert.equal(by.tidy.name, 'Tidy', 'a family the map doesn\'t describe still gets a name');

    // The map was seeded from the default, and the user's edits to it win
    assert.deepEqual(JSON.parse(readFileSync(join(config, 'skill-families.json'), 'utf8')), JSON.parse(readFileSync(DEFAULT_MAP_FILE, 'utf8')));
    writeFileSync(join(config, 'skill-families.json'), JSON.stringify({ skills: { 'pet-names': 'pets', 'seo-audit': 'engineering' }, families: { pets: { name: 'Pets', sigil: 'party', about: 'Lets workers name pets.' } } }));
    const mine = Object.fromEntries(scanSkills({ configDir: config, home: h.home, claudeDir: h.claude, repos: [repo.dir] }).map(f => [f.id, f]));
    assert.deepEqual(mine.pets.skills.map(s => s.name), ['pet-names'], 'a new family name makes a new family');
    assert.deepEqual(mine.engineering.skills.map(s => s.name), ['seo-audit'], 'the user\'s map replaces the default');
    assert.equal(mine.marketing.skills.length, 1);
    // A broken map: the default
    writeFileSync(join(config, 'skill-families.json'), '{ not json');
    assert.deepEqual(readMap(config).skills.ship, 'engineering');
    // Nothing installed: an empty book
    assert.deepEqual(scanSkills({ configDir: config, home: join(config, 'nobody'), claudeDir: join(config, 'nobody', '.claude') }), []);
  } finally { h.cleanup(); repo.cleanup(); twin.cleanup(); rmSync(config, { recursive: true, force: true }); }
});

test('the worker\'s skills section: the quest\'s families in full, the rest by name, a repo\'s own skill only in its repo', () => {
  const book = [
    { id: 'engineering', name: 'Engineering', skills: [{ name: 'ship', line: 'Tests, a review, then the PR.' }] },
    { id: 'marketing', name: 'Marketing', skills: [{ name: 'copywriting', line: 'Page copy.' }, { name: 'seo-audit', line: 'Findability.' }] },
    { id: 'other', name: 'Other', skills: [{ name: 'deploy-finnamon', line: 'Deploys it.', repo: 'finnamon', repoPath: '/r/finnamon' }, { name: 'pet-names', line: '' }] },
  ];
  const s = skillsSection({ skills: ['marketing'], requiresPr: false, repo: '/r/elsewhere' }, book);
  assert.match(s, /Marketing:\n- copywriting: Page copy\.\n- seo-audit: Findability\./);
  assert.match(s, /Also installed, by name: ship, pet-names\./);
  assert.doesNotMatch(s, /deploy-finnamon|Tests, a review/);
  assert.match(skillsSection({ requiresPr: true, repo: '/r/finnamon' }, book), /Engineering:\n- ship: Tests[^\n]*\n\nAlso installed, by name: copywriting, seo-audit, deploy-finnamon, pet-names\./, 'a quest that ends in a PR gets engineering');
  assert.equal(skillsSection({ requiresPr: false, repo: '/r/x' }, book), null, 'no family named, no section');
});

test('the page\'s adapter: the search filters by name or description, a long family folds', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ name: `m${i}`, line: `Line ${i}`, description: i === 7 ? 'Writes a launch email.' : `Line ${i}` }));
  const state = { skills: { families: [
    { id: 'marketing', name: 'Marketing', sigil: 'megaphone', about: '', lead: ['m8'], skills: many },
    { id: 'engineering', name: 'Engineering', sigil: 'gear', about: '', skills: [{ name: 'ship', line: 'The PR.', description: 'The PR.' }] },
  ] } };
  const all = skills(state);
  assert.equal(all.total, 10);
  assert.equal(all.families[0].shown.length, FOLD);
  assert.equal(all.families[0].shown[0].name, 'm8', 'the family\'s lead skills come first');
  assert.equal(all.families[0].more.length, 9 - FOLD, '"and n more"');
  const launch = skills(state, 'LAUNCH');
  assert.deepEqual(launch.families.map(f => f.shown.map(s => s.name)), [['m7']], 'by description, case aside; a family with no match is hidden');
  assert.equal(launch.matches, 1);
  assert.deepEqual(skills(state, 'ship').families.map(f => f.id), ['engineering'], 'by name');
  assert.equal(skills(state, 'engineer').families[0].hits, 1, 'a family\'s name shows all of it');
  assert.equal(skills(state, 'zzz').families.length, 0);
  assert.equal(skills({}).loaded, false);
});

// Value: protects=post_job's skills reaching the worker; fails_when=the field is dropped, an unknown family is taken, a schedule's runs lose it, or the worker's prompt lacks the families in full and the rest by name; why_new=skills on a card are new; seam=the real server, /mcp and a scripted worker's argv; no_claim=Claude Code's own listing (Star Quest doesn't hide skills from it)
test('post_job\'s skills: checked against the book, kept on the card and its schedule\'s runs, and in the worker\'s prompt', async () => {
  const h = fakeHome(), dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-skills-'))), repo = fakeRepo('finnamon');
  const prompts = [];
  const worker = ({ prompt }) => { prompts.push(prompt); return { file: process.execPath, args: ['-e', 'setInterval(() => {}, 1e9)'] }; };
  const app = await startServer({ configDir: dir, port: 0, billion: { command: ({ mcpConfig }) => ({ file: process.execPath, args: ['-e', 'setInterval(()=>{},1e9)', '--', mcpConfig] }) },
    quests: { worker: { command: worker }, gh: async () => '{}' }, skills: { home: h.home, claudeDir: h.claude } });
  const engine = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } }) });
  try {
    await until(() => app.billion?.token && engine.state.connected);
    const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name === 'list' ? 'tools/list' : 'tools/call', params: { name, arguments: args } }) })
      .then(r => r.json()).then(r => r.result);
    assert.ok((await mcp('list')).tools.find(t => t.name === 'post_job').inputSchema.properties.skills, 'post_job has a skills field');
    await mcp('add_repo', { path: repo.dir });

    const bad = await mcp('post_job', { title: 'Write the launch post', skills: ['marketting'] });
    assert.ok(bad.isError);
    assert.match(bad.content[0].text, /No skill family called "marketting"\. The families: .*marketing/);
    assert.ok((await mcp('post_job', { title: 'x', skills: [3] })).isError, 'names only');

    const ok = await mcp('post_job', { title: 'Write the launch post', detail: 'Draft it.', skills: ['Marketing'], requires_pr: false });
    assert.ok(!ok.isError, ok.content[0].text);
    const card = app.quests.list().cards.find(c => c.title === 'Write the launch post');
    assert.deepEqual(card.skills, ['marketing'], 'kept on the card, lower-cased');
    assert.match((await mcp('read_job', { id: card.id })).content[0].text, /Skills: marketing/);
    await until(() => prompts.length === 1);
    assert.match(prompts[0], /Marketing:\n- copywriting: Page copy in your voice\.\n- seo-audit: What stops a page from being found\./, 'the family in full');
    assert.match(prompts[0], /Also installed, by name: [^\n]*\bship\b/, 'the rest by name only');
    assert.doesNotMatch(prompts[0], /Tests, a review/, 'not another family\'s descriptions');
    await until(() => engine.state.quests?.cards.some(c => c.id === card.id && c.skills?.[0] === 'marketing'));

    // A schedule's runs carry its skills
    const sched = await mcp('post_job', { title: 'Weekly SEO check', schedule: '* * * * *', skills: ['marketing'] });
    assert.ok(!sched.isError, sched.content[0].text);
    const s = app.quests.list().cards.find(c => c.schedule);
    assert.deepEqual(s.skills, ['marketing']);

    // The page asks for the book and gets it
    engine.readSkills();
    await until(() => engine.state.skills);
    const book = skills(engine.state);
    assert.ok(book.families.some(f => f.id === 'marketing' && f.count === 2));
    assert.ok(!/repoPath|\/tmp\/|\/var\/|\/private\//.test(JSON.stringify(engine.state.skills)) && !JSON.stringify(engine.state.skills).includes(h.home), 'no path reaches the page');
  } finally { engine.close(); await app.close(); h.cleanup(); repo.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});
