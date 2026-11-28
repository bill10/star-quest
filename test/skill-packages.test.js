// The star chart's backend (server/skill-packages.js) on a scratch HOME with stubbed installers (test/fake-skills.js):
// the packages it reads, Install / Uninstall / Turn off over the real server's /api/skills routes, a failed install
// leaving nothing behind, and the switches reaching a spawned worker's and Vega's --settings. No git clone, npx
// or claude plugin install runs; the real ~/.claude is never read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createSkillPackages, readCatalog, scanPackages, switchSettings } from '../server/skill-packages.js';
import { claudeWorker, CHANNEL_PLUGINS } from '../server/quests.js';
import { startServer } from '../server/index.js';
import { fakeInstaller, fakeSkillsHome } from './fake-skills.js';
import { fakeRepo } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 20)); }
};
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-pkgs-')));

// Value: protects=the chart's packages from real files; fails_when=a source lands in the wrong package or region, a locked package offers Uninstall, a catalog package isn't offered, or a path reaches the page; why_new=the star chart is new; seam=the files Claude Code and the skills CLI leave; no_claim=Claude Code's real built-in list (the map names it)
test('the chart: packages by source, in regions, branches from the catalog, locks, catalog packages not installed', async () => {
  const h = await fakeSkillsHome(), configDir = scratch(), repo = fakeRepo('finnamon');
  try {
    const { skill } = await import('./fake-skills.js');
    skill(join(repo.dir, '.claude', 'skills'), 'deploy-finnamon', 'Deploys Finnamon.');
    const { regions, packages } = scanPackages({ configDir, home: h.home, claudeDir: h.claude, repos: [repo.dir] });
    assert.deepEqual(regions.map(r => r.name), ['Software development', 'Design', 'Finance', 'Marketing', 'General', 'Video']);
    const by = Object.fromEntries(packages.map(p => [p.id, p]));
    assert.deepEqual(Object.keys(by).sort(), ['anthropic-skills', 'claude-code', 'colbymchenry/codegraph', 'coreyhaines31/marketingskills', 'dietrichgebert/ponytail', 'finance', 'gstack', 'heygen-com/hyperframes', 'own', 'pbakaus/impeccable', 'plugin:tidy@market', 'remotion-dev/skills', 'repo:finnamon', 'tt-a1i/archify', 'vercel-labs/agent-browser'].sort());
    const mkt = by['coreyhaines31/marketingskills'];
    assert.deepEqual([mkt.installed, mkt.region, mkt.locked, mkt.canUninstall, mkt.count], [true, 'mkt', null, true, 16]);
    assert.deepEqual(mkt.branches.map(b => b.name), ['Copy', 'Search', 'Convert', 'Launch', 'Research'], 'branches from the catalog, in its order');
    assert.equal(mkt.branches[0].skills[0].name, 'copywriting');
    assert.deepEqual([by.gstack.installed, by.gstack.canInstall, by.gstack.count], [false, true, 31], 'a catalog package not installed, with its skills to show');
    const cg = by['colbymchenry/codegraph'];
    assert.deepEqual([cg.installed, cg.canInstall, cg.region, cg.mcp, cg.count], [false, true, 'dev', 'codegraph', 8], 'CodeGraph: in the catalog, not installed, its MCP tools to show');
    assert.deepEqual(cg.branches.map(b => [b.name, b.skills.length]), [['Explore', 1], ['Follow calls', 3], ['Look up', 4]]);
    assert.equal(cg.removes.length, 4);
    const fin = by.finance;
    assert.deepEqual([fin.installed, fin.canInstall, fin.region, fin.builtin, fin.hasData, fin.mcp, fin.count], [false, true, 'money', true, false, null, 12], 'Finnamon: Star Quest\'s own, not installed, in Finance');
    assert.equal(fin.name, 'Finnamon', 'the package is Finnamon; its region is Finance');
    assert.deepEqual(fin.branches.map(b => b.name), ['Answer', 'Read', 'Watch', 'Tidy']);
    assert.ok(fin.then && fin.thenInstalled && !fin.soon && fin.facts.length === 2 && fin.removes.length === 2, 'the tools are here: no "coming" line');
    assert.deepEqual([by['claude-code'].locked, by['claude-code'].canUninstall, by['claude-code'].installed], ['builtin', false, true]);
    assert.deepEqual([by['anthropic-skills'].locked, by['anthropic-skills'].region], ['synced', 'write']);
    assert.ok(by['anthropic-skills'].branches.find(b => b.name === 'Documents').skills.some(s => s.name === 'anthropic-skills:docx'), 'synced skills, by their listed name');
    assert.deepEqual([by.own.locked, by.own.count], ['own', 3]);
    assert.deepEqual([by['repo:finnamon'].locked, by['repo:finnamon'].name, by['repo:finnamon'].canUninstall], ['repo', 'finnamon', false]);
    assert.deepEqual([by['plugin:tidy@market'].plugin, by['plugin:tidy@market'].canUninstall, by['plugin:tidy@market'].region], ['tidy@market', true, 'write'], 'a package no region claims goes in General');
    const page = JSON.stringify(packages);
    assert.ok(!page.includes(h.home) && !page.includes(repo.dir) && !/\/private\/|\/var\/folders/.test(page), 'no path reaches the page');

    // A region the user moves a package to, in their skill-families.json
    const map = JSON.parse(readFileSync(join(configDir, 'skill-families.json'), 'utf8'));
    map.packages['pbakaus/impeccable'] = { region: 'write', name: 'Impeccable' };
    writeFileSync(join(configDir, 'skill-families.json'), JSON.stringify(map));
    const imp = scanPackages({ configDir, home: h.home, claudeDir: h.claude }).packages.find(p => p.id === 'pbakaus/impeccable');
    assert.deepEqual([imp.region, imp.name], ['write', 'Impeccable']);
    // An old copy of the map, from before the chart: the default's regions and packages
    writeFileSync(join(configDir, 'skill-families.json'), JSON.stringify({ skills: {}, families: {} }));
    assert.equal(scanPackages({ configDir, home: h.home, claudeDir: h.claude }).regions.length, 6);
    // A copy seeded before Home and money (now Finance): it gains that region (and no other it lacks), and an unmoved dev makes room
    writeFileSync(join(configDir, 'skill-families.json'), JSON.stringify({ regions: [
      { id: 'dev', name: 'Code', at: [0.22, 0.47], size: [0.38, 0.72] }, { id: 'design', name: 'Design', at: [0.5, 0.5], size: [0.2, 0.2] }] }));
    assert.deepEqual(scanPackages({ configDir, home: h.home, claudeDir: h.claude }).regions, [
      { id: 'dev', name: 'Code', at: [0.2, 0.52], size: [0.34, 0.8] }, { id: 'design', name: 'Design', at: [0.5, 0.5], size: [0.2, 0.2] },
      { id: 'money', name: 'Finance', at: [0.69, 0.27], size: [0.18, 0.4] }]);
  } finally { h.cleanup(); repo.cleanup(); rmSync(configDir, { recursive: true, force: true }); }
});

// Value: protects=an existing user's chart taking the new default layout; fails_when=a copy seeded at an earlier default keeps
// overlapping regions, or a region the user moved by hand is moved; why_new=#153 grew dev and the regions were rearranged; seam=readMap
test('a copy of the map at an earlier default layout takes the new one; a region moved by hand stays', async () => {
  const h = await fakeSkillsHome(), configDir = scratch();
  try {
    const regions = places => JSON.stringify({ regions: places.map(([id, at, size]) => ({ id, name: id, at, size })) });
    const now = () => scanPackages({ configDir, home: h.home, claudeDir: h.claude }).regions.map(r => [r.id, r.at, r.size]);
    const NEW = [['dev', [0.2, 0.52], [0.34, 0.8]], ['design', [0.48, 0.27], [0.18, 0.4]], ['money', [0.69, 0.27], [0.18, 0.4]],
      ['mkt', [0.89, 0.27], [0.18, 0.4]], ['write', [0.56, 0.73], [0.28, 0.44]], ['video', [0.84, 0.73], [0.26, 0.44]]];
    // The spread-out layout before the regions became clusters (11/22), the one most copies hold
    const BEFORE_CLUSTERS = [['dev', [0.22, 0.5], [0.36, 0.88]], ['design', [0.68, 0.26], [0.16, 0.4]], ['money', [0.5, 0.26], [0.16, 0.4]],
      ['mkt', [0.88, 0.26], [0.2, 0.4]], ['write', [0.58, 0.74], [0.24, 0.4]], ['video', [0.85, 0.74], [0.26, 0.4]]];
    const BEFORE_153 = [['dev', [0.18, 0.5], [0.32, 0.56]], ['design', [0.6, 0.3], [0.24, 0.4]], ['money', [0.37, 0.2], [0.18, 0.22]],
      ['mkt', [0.86, 0.34], [0.24, 0.48]], ['write', [0.51, 0.77], [0.3, 0.36]], ['video', [0.83, 0.78], [0.28, 0.36]]];
    const AFTER_153 = BEFORE_153.map(r => (r[0] === 'dev' ? ['dev', [0.18, 0.5], [0.32, 0.74]] : r));
    for (const old of [BEFORE_153, AFTER_153, BEFORE_CLUSTERS]) {
      writeFileSync(join(configDir, 'skill-families.json'), regions(old));
      assert.deepEqual(now(), NEW, 'every unmoved region takes its new place');
    }
    // One the user moved (Video), one only resized (Marketing): both stay as they are
    writeFileSync(join(configDir, 'skill-families.json'), regions(BEFORE_153.map(r => r[0] === 'video' ? ['video', [0.7, 0.7], [0.28, 0.36]] : r[0] === 'mkt' ? ['mkt', [0.86, 0.34], [0.3, 0.48]] : r)));
    assert.deepEqual(now(), NEW.map(r => r[0] === 'video' ? ['video', [0.7, 0.7], [0.28, 0.36]] : r[0] === 'mkt' ? ['mkt', [0.86, 0.34], [0.3, 0.48]] : r));
    // The default's own regions: no two overlap, each inside the chart
    const def = JSON.parse(readFileSync(new URL('../templates/skill-families.json', import.meta.url), 'utf8')).regions;
    const box = r => [r.at[0] - r.size[0] / 2, r.at[1] - r.size[1] / 2, r.at[0] + r.size[0] / 2, r.at[1] + r.size[1] / 2];
    for (const r of def) assert.ok(box(r)[0] >= 0 && box(r)[1] >= 0 && box(r)[2] <= 1 && box(r)[3] <= 1, `${r.id} inside the chart`);
    for (const [i, a] of def.entries()) for (const b of def.slice(i + 1)) {
      const [p, q] = [box(a), box(b)];
      assert.ok(p[2] <= q[0] || q[2] <= p[0] || p[3] <= q[1] || q[3] <= p[1], `${a.id} and ${b.id} overlap`);
    }
  } finally { h.cleanup(); rmSync(configDir, { recursive: true, force: true }); }
});

// Value: protects=an existing user's region and package names following the 11/22 renames; fails_when=a copy seeded with
// "Home and money" or "Writing and docs" still shows them, a name the user typed is replaced, or a copy's "Finance" package
// name hides Finnamon; why_new=the regions and the package were renamed; seam=readMap over a saved file; no_claim=the page
test('a copy with the old default names takes the new ones; a name changed by hand stays', async () => {
  const h = await fakeSkillsHome(), configDir = scratch();
  try {
    const file = join(configDir, 'skill-families.json');
    writeFileSync(file, readFileSync(new URL('./fixtures/skill-families-before-clusters.json', import.meta.url)));
    const chart = () => scanPackages({ configDir, home: h.home, claudeDir: h.claude });
    const { regions, packages } = chart();
    assert.deepEqual(regions.map(r => [r.id, r.name]), [['dev', 'Software development'], ['design', 'Design'], ['money', 'Finance'], ['mkt', 'Marketing'], ['write', 'General'], ['video', 'Video']]);
    assert.deepEqual(regions.find(r => r.id === 'money').at, [0.69, 0.27], 'an unmoved region takes its new place too');
    assert.equal(packages.find(p => p.id === 'finance').name, 'Finnamon', 'a copy that kept the package as "Finance" shows Finnamon');
    assert.equal(packages.find(p => p.id === 'finance').region, 'money');
    // Renamed by hand: kept
    const map = JSON.parse(readFileSync(file, 'utf8'));
    map.regions.find(r => r.id === 'write').name = 'Docs';
    map.regions.find(r => r.id === 'money').name = 'Household';
    map.packages.finance = { region: 'money', name: 'My money' };
    writeFileSync(file, JSON.stringify(map));
    const again = chart();
    assert.deepEqual(['write', 'money'].map(id => again.regions.find(r => r.id === id).name), ['Docs', 'Household']);
    assert.equal(again.packages.find(p => p.id === 'finance').name, 'My money');
  } finally { h.cleanup(); rmSync(configDir, { recursive: true, force: true }); }
});

test('the switches as settings: skillOverrides off, a plugin package through enabledPlugins; the channel plugins stay off', () => {
  assert.deepEqual(switchSettings({ off: ['ship', 'anthropic-skills:pptx'], pluginsOff: ['tidy@market'] }),
    { skillOverrides: { ship: 'off', 'anthropic-skills:pptx': 'off' }, enabledPlugins: { 'tidy@market': false } });
  assert.deepEqual(switchSettings({ off: [], pluginsOff: [] }), {});
  const { args } = claudeWorker({ prompt: 'Quest: x', mcpConfig: '/m.json', settings: { skillOverrides: { ship: 'off' }, enabledPlugins: { 'telegram@claude-plugins-official': true } } });
  const s = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.equal(s.skillOverrides.ship, 'off');
  assert.ok(readCatalog().every(c => ['git', 'skills', 'plugin', 'cli', 'builtin'].includes(c.install.kind)));
});

// Value: protects=Finance's money store being made by Install and kept or deleted only as the user says; fails_when=Install doesn't make a 0700 store, an Uninstall guesses about the data, kept data lights the star, a newer database is touched, or a tool can be switched off alone; why_new=kind builtin is new (Money M1); seam=createSkillPackages over a scratch config dir; no_claim=the money tools themselves (M6)
test('Finance (kind builtin): Install makes the money store; Uninstall keeps or deletes the data, never guessing', async () => {
  const h = await fakeSkillsHome(), configDir = scratch(), money = join(configDir, 'money');
  const settle = async p => { await until(() => p.job.state !== 'running'); return p.job; };
  const fin = p => p.chart().packages.find(x => x.id === 'finance');
  try {
    const calls = [];
    const p = createSkillPackages({ configDir, home: h.home, claudeDir: h.claude, run: fakeInstaller({ calls }) });
    assert.ok(p.install('finance').ok);
    let j = await settle(p);
    assert.equal(j.state, 'done', j.error);
    assert.match(j.line, /^Installed\. The money store is set up/);
    assert.deepEqual(calls, [], 'nothing downloaded or run');
    assert.equal(statSync(money).mode & 0o777, 0o700);
    assert.equal(statSync(join(money, 'finnamon.db')).mode & 0o777, 0o600);
    assert.deepEqual([fin(p).installed, fin(p).hasData, fin(p).canUninstall], [true, true, true]);
    assert.match(p.toggle({ skill: 'money_purse', on: false }).error, /comes and goes with the package/);

    assert.match(p.uninstall('finance').error, /Say whether to keep or delete the Finnamon data/);
    assert.match(p.uninstall('finance', { keepData: 'yes' }).error, /Say whether to keep or delete/);
    assert.equal(p.job.state, 'done', 'a refused Uninstall starts nothing');
    assert.ok(p.uninstall('finance', { keepData: true }).ok);
    j = await settle(p);
    assert.match(j.line, /^Uninstalled\. Its data stays on this computer/);
    assert.ok(existsSync(join(money, 'finnamon.db')));
    assert.deepEqual([fin(p).installed, fin(p).hasData, fin(p).canInstall], [false, true, true], 'kept data doesn\'t light the star');

    // Kept data from a newer Finnamon: Install refuses it and leaves it as it was
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(money, 'finnamon.db'));
    db.exec("INSERT INTO schema_migrations(name) VALUES ('016_goals.sql')");
    db.close();
    const was = readFileSync(join(money, 'finnamon.db'));
    assert.ok(p.install('finance').ok);
    j = await settle(p);
    assert.equal(j.state, 'failed');
    assert.match(j.error, /newer Finnamon than this Star Quest knows: it has `016_goals\.sql`\. Nothing was changed\./);
    assert.ok(readFileSync(join(money, 'finnamon.db')).equals(was) && fin(p).installed === false, 'the kept data untouched, not installed');
    const fix = new DatabaseSync(join(money, 'finnamon.db'));
    fix.exec("DELETE FROM schema_migrations WHERE name = '016_goals.sql'");
    fix.close();

    // Installed again over the kept data, then uninstalled with delete: no money folder left
    assert.ok(p.install('finance').ok);
    assert.equal((await settle(p)).state, 'done');
    assert.ok(p.uninstall('finance', { keepData: false }).ok);
    j = await settle(p);
    assert.match(j.line, /^Uninstalled, and its data is deleted/);
    assert.equal(existsSync(money), false);
    assert.deepEqual([fin(p).installed, fin(p).hasData], [false, false]);
  } finally { h.cleanup(); rmSync(configDir, { recursive: true, force: true }); }
});

// Value: protects=install and uninstall leaving the home as they found it; fails_when=a failed step leaves a folder, a link, a lock entry or a plugin behind, or two run at once; why_new=Install is new; seam=createSkillPackages over a scratch HOME and the stubbed installers; no_claim=the real installers' output
test('a failed install leaves nothing behind, and says why in plain words; one at a time', async () => {
  const h = await fakeSkillsHome(), configDir = scratch();
  const settle = async p => { await until(() => p.job.state !== 'running'); return p.job; };
  try {
    const maybe = f => (existsSync(f) ? readFileSync(f, 'utf8') : null);
    const snapshot = () => [readdirSync(join(h.claude, 'skills')).sort().join(','), readdirSync(join(h.home, '.agents', 'skills')).sort().join(','), readFileSync(join(h.home, '.agents', '.skill-lock.json'), 'utf8'), readFileSync(join(h.claude, 'plugins', 'installed_plugins.json'), 'utf8'),
      JSON.parse(maybe(join(h.claude, '.claude.json')) ?? '{}').mcpServers?.codegraph ?? null, existsSync(join(h.home, '.fake-bin', 'codegraph')), maybe(join(h.claude, 'settings.json'))];
    const before = snapshot();
    for (const [step, id, why] of [['clone', 'gstack', /Could not resolve host/], ['setup', 'gstack', /gstack’s setup failed: “gstack setup: bun is required/], ['skills', 'heygen-com/hyperframes', /network timeout/],
      ['npm', 'colbymchenry/codegraph', /Installing CodeGraph failed: “npm error permission denied”/], ['codegraph', 'colbymchenry/codegraph', /CodeGraph’s setup failed: “Error: could not write permissions”/]]) {
      const p = createSkillPackages({ configDir, home: h.home, claudeDir: h.claude, run: fakeInstaller({ fail: { step } }) });
      assert.ok(p.install(id).ok);
      const j = await settle(p);
      assert.equal(j.state, 'failed', step);
      assert.match(j.error, why);
      assert.match(j.error, /Nothing was left half-installed\.$/);
      assert.deepEqual(snapshot(), before, `${step}: the home as it was`);
    }
    // A plugin whose install fails after Claude Code added it: uninstalled again
    const calls = [];
    const catalogFile = join(configDir, 'catalog.json');
    writeFileSync(catalogFile, JSON.stringify({ packages: [{ id: 'plugin:shiny@market', name: 'Shiny', from: 'plugin shiny@market', region: 'design', install: { kind: 'plugin', plugin: 'shiny@market' }, branches: [['Polish', [['shiny', 'Shines it.']]]] }] }));
    const pl = createSkillPackages({ configDir, home: h.home, claudeDir: h.claude, catalogFile, run: fakeInstaller({ fail: { step: 'plugin' }, calls }) });
    pl.install('plugin:shiny@market');
    assert.match((await settle(pl)).error, /Installing the Shiny plugin failed: “Plugin install failed/);
    assert.deepEqual(calls.map(c => c.slice(0, 3).join(' ')), ['claude plugin install', 'claude plugin uninstall']);
    assert.deepEqual(snapshot(), before);

    // Not a missing tool's stack trace: a sentence
    const nogit = createSkillPackages({ configDir, home: h.home, claudeDir: h.claude, run: async () => { throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }); } });
    nogit.install('gstack');
    assert.match((await settle(nogit)).error, /needs git, and this computer doesn't have it on its PATH/);

    // One at a time; only the catalog; not twice
    const p = createSkillPackages({ configDir, home: h.home, claudeDir: h.claude, run: fakeInstaller() });
    assert.ok(p.install('gstack').ok);
    assert.match(p.install('heygen-com/hyperframes').error, /Installing gstack is still going\. One at a time\./);
    assert.match(p.uninstall('pbakaus/impeccable').error, /One at a time/);
    await settle(p);
    assert.match(p.install('https://evil.example/skills').error, /isn’t in the catalog/);
    assert.match(p.install('gstack').error, /already installed/);
    assert.match(p.uninstall('claude-code').error, /comes with Claude Code/);
    assert.match(p.uninstall('anthropic-skills').error, /synced from your claude\.ai account/);
    assert.match(p.uninstall('own').error, /your own files/);
  } finally { h.cleanup(); rmSync(configDir, { recursive: true, force: true }); }
});

// Value: protects=the page's whole path: the routes, their gate, install/uninstall/toggle end to end, and the off skills reaching every agent Star Quest starts; fails_when=a route skips the gate, an install leaves the package uninstalled, Uninstall leaves gstack's links, a switch doesn't reach a worker's or Vega's --settings, or the user's own settings.json is written; why_new=the star chart is new; seam=the real server over HTTP, a worker's argv from the real claudeWorker, Vega's settings file; no_claim=Claude Code honouring skillOverrides (Agent 007 checked it)
test('the routes end to end: install, turn off, uninstall, behind the gate; the off skills reach a worker and Billion', async () => {
  const h = await fakeSkillsHome(), configDir = scratch(), repo = fakeRepo('chartrepo');
  const calls = [], argvs = [], billionSettings = [];
  const userSettings = readFileSync(join(h.claude, 'settings.json'), 'utf8');
  const worker = o => { argvs.push(claudeWorker(o).args); return { file: process.execPath, args: ['-e', 'setInterval(() => {}, 1e9)'] }; };
  const billion = ({ settings }) => { billionSettings.push(JSON.parse(readFileSync(settings, 'utf8'))); return { file: process.execPath, args: ['-e', 'setInterval(() => {}, 1e9)'] }; };
  writeFileSync(join(configDir, 'skill-switches.json'), JSON.stringify({ off: ['loop'] })); // turned off before this start: Vega's settings have it
  const app = await startServer({ configDir, port: 0, billion: { command: billion }, quests: { worker: { command: worker }, gh: async () => '{}' },
    skills: { home: h.home, claudeDir: h.claude, run: fakeInstaller({ calls }) } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1', 'Content-Type': 'application/json' };
  const post = (path, body, headers = own) => fetch(`${base}/api/skills/${path}`, { method: 'POST', headers, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
  const chart = () => fetch(`${base}/api/skills`, { headers: { cookie: app.cookie } }).then(r => r.json());
  const pkg = async id => (await chart()).packages.find(p => p.id === id);
  try {
    // The gate: the cookie for all of it; for a change also this page's origin and the header
    assert.equal((await fetch(`${base}/api/skills`)).status, 401);
    assert.equal((await post('install', { id: 'gstack' }, { ...own, 'X-Star-Quest': '' })).status, 403);
    assert.equal((await post('install', { id: 'gstack' }, { ...own, origin: 'http://evil.example' })).status, 403);
    assert.equal((await post('install', { id: 'gstack' }, { 'Content-Type': 'application/json' })).status, 401);
    assert.equal((await post('install', { id: 'not-in-catalog' })).status, 409);

    // Install gstack: cloned, its setup run, its skills linked and on
    const started = await post('install', { id: 'gstack' });
    assert.equal(started.status, 200);
    assert.equal(started.job.state, 'running');
    await until(async () => (await chart()).job?.state === 'done');
    const g = await pkg('gstack');
    assert.deepEqual([g.installed, g.count, g.canUninstall], [true, 31, true]);
    assert.ok(g.branches.every(b => b.skills.every(s => s.on)));
    assert.deepEqual(calls.map(c => c[0]), ['git', './setup']);
    assert.ok(lstatSync(join(h.claude, 'skills', 'ship')).isSymbolicLink());

    // Turn off: ship (a skill), and the tidy plugin (whole); one plugin skill alone can't be
    assert.equal((await post('toggle', { skill: 'ship', on: false })).status, 200);
    assert.equal((await post('toggle', { skill: 'anthropic-skills:pptx', on: false })).status, 200);
    const one = await post('toggle', { skill: 'tidy:tidy', on: false });
    assert.equal(one.status, 409);
    assert.match(one.error, /can’t turn off one skill of a plugin/);
    assert.equal((await post('toggle', { pkg: 'plugin:tidy@market', on: false })).status, 200);
    assert.equal((await post('toggle', { skill: 'no-such-skill', on: false })).status, 409);
    const after = await chart();
    assert.equal(after.packages.find(p => p.id === 'gstack').branches[0].skills.find(s => s.name === 'ship').on, false);
    assert.equal(after.packages.find(p => p.id === 'plugin:tidy@market').off, true);

    // A worker spawned now carries them in its --settings, with the channel plugins still off
    app.quests.addRepo(repo.dir);
    app.quests.post({ title: 'Check the switches', repo: 'chartrepo' });
    await until(() => argvs.length === 1);
    const s = JSON.parse(argvs[0][argvs[0].indexOf('--settings') + 1]);
    assert.deepEqual(s.skillOverrides, { loop: 'off', ship: 'off', 'anthropic-skills:pptx': 'off' });
    assert.equal(s.enabledPlugins['tidy@market'], false);
    assert.ok(CHANNEL_PLUGINS.every(id => s.enabledPlugins[id] === false));
    // Vega's settings file: written at each start, the switches as they were then, beside its hooks
    await until(() => billionSettings.length === 1);
    assert.ok(billionSettings[0].hooks, 'Vega keeps its hooks');
    assert.deepEqual(billionSettings[0].skillOverrides, { loop: 'off' });
    assert.equal(readFileSync(join(h.claude, 'settings.json'), 'utf8'), userSettings, 'the user\'s own settings are never written');

    // Turn back on
    await post('toggle', { skill: 'anthropic-skills:pptx', on: true });
    assert.deepEqual(app.packages.settings().skillOverrides, { loop: 'off', ship: 'off' });

    // Uninstall gstack: its folder and every link it made go, and its switches with it
    await post('uninstall', { id: 'gstack' });
    await until(async () => (await chart()).job?.state === 'done');
    assert.equal((await pkg('gstack')).installed, false);
    assert.ok(!existsSync(join(h.claude, 'skills', 'gstack')));
    assert.ok(!readdirSync(join(h.claude, 'skills')).some(e => lstatSync(join(h.claude, 'skills', e)).isSymbolicLink() && !existsSync(join(h.claude, 'skills', e))), 'no link left dangling');
    assert.deepEqual(app.packages.settings().skillOverrides, { loop: 'off' }, 'ship\'s switch went with it');
    // ... and a skills-CLI package, and the plugin
    await post('uninstall', { id: 'coreyhaines31/marketingskills' });
    await until(async () => (await chart()).job?.state === 'done');
    assert.equal((await pkg('coreyhaines31/marketingskills')).installed, false);
    assert.ok(calls.some(c => c[0] === 'npx' && c[3] === 'remove' && c.includes('copywriting')));
    await post('uninstall', { id: 'plugin:tidy@market' });
    await until(async () => (await chart()).job?.state === 'done');
    assert.equal((await pkg('plugin:tidy@market')), undefined, 'a plugin not in the catalog leaves the chart');
    assert.deepEqual(calls.at(-1), ['claude', 'plugin', 'uninstall', 'tidy@market']);
    assert.equal(app.packages.settings().enabledPlugins, undefined);
    assert.equal((await post('uninstall', { id: 'claude-code' })).status, 409);
  } finally { await app.close(); h.cleanup(); repo.cleanup(); rmSync(configDir, { recursive: true, force: true }); }
});

// Value: protects=a package with no skills (an MCP server's command, CodeGraph) installing, counting as installed, and uninstalling clean; fails_when=it shows not installed with zero skills, telemetry isn't off from the first command, the MCP server isn't checked, Uninstall leaves the server or the command, or a command the user had before is removed; why_new=kind cli is new; seam=createSkillPackages over a scratch HOME and the stubbed npm, codegraph and claude mcp; no_claim=the real codegraph installer's files
test('CodeGraph (kind cli): installed with no skills, telemetry off, checked in Claude Code, uninstalled clean; a command already there stays', async () => {
  const h = await fakeSkillsHome(), configDir = scratch();
  const settle = async p => { await until(() => p.job.state !== 'running'); return p.job; };
  const id = 'colbymchenry/codegraph', cfg = () => JSON.parse(readFileSync(join(h.claude, '.claude.json'), 'utf8')).mcpServers ?? {};
  try {
    const calls = [], envs = [];
    const fake = fakeInstaller({ calls });
    const run = (file, args, o) => { envs.push([file, o?.env?.CODEGRAPH_TELEMETRY]); return fake(file, args, o); };
    const p = createSkillPackages({ configDir, home: h.home, claudeDir: h.claude, run });
    assert.ok(p.install(id).ok);
    const j = await settle(p);
    assert.equal(j.state, 'done', j.error);
    assert.match(j.line, /^Installed: its MCP server is in Claude Code, telemetry off\. Run “codegraph init” in a repo/);
    assert.deepEqual(calls.map(c => c.join(' ')), ['codegraph --version', 'npm install -g @colbymchenry/codegraph', 'codegraph telemetry off', 'codegraph install --target=claude --yes', 'claude mcp get codegraph']);
    assert.ok(envs.filter(([f]) => f === 'codegraph').every(([, t]) => t === '0'), 'every codegraph command with telemetry off');
    assert.equal(JSON.parse(readFileSync(join(h.home, '.codegraph', 'telemetry.json'), 'utf8')).enabled, false);
    const cg = p.chart().packages.find(x => x.id === id);
    assert.deepEqual([cg.installed, cg.canUninstall, cg.count, cg.mcp], [true, true, 8, 'codegraph'], 'installed with zero skills, its tools on the chart');
    assert.ok(cg.branches.every(b => b.skills.every(s => s.on)));
    assert.match(p.toggle({ skill: 'codegraph_explore', on: false }).error, /a tool of CodeGraph’s MCP server, not a skill/);
    assert.deepEqual(p.settings(), {}, 'no switch written for a tool');
    // Counts as installed from Claude Code's config alone (another Star Quest config dir, no record)
    assert.equal(scanPackages({ configDir: scratch(), home: h.home, claudeDir: h.claude }).packages.find(x => x.id === id).installed, true);

    // Uninstall: its own uninstall keeping the command, then the npm package Install added
    calls.length = 0;
    assert.ok(p.uninstall(id).ok);
    const u = await settle(p);
    assert.equal(u.state, 'done', u.error);
    assert.match(u.line, /^Uninstalled: its MCP server is gone from Claude Code/);
    assert.deepEqual(calls.map(c => c.join(' ')), ['codegraph uninstall --target=claude --yes --keep-cli', 'npm uninstall -g @colbymchenry/codegraph', 'claude mcp get codegraph']);
    assert.equal(cfg().codegraph, undefined);
    assert.ok(!existsSync(join(h.home, '.fake-bin', 'codegraph')));
    assert.ok(!readFileSync(join(h.claude, 'CLAUDE.md'), 'utf8').includes('codegraph'));
    assert.equal(p.chart().packages.find(x => x.id === id).installed, false);

    // The codegraph command already on this computer: not installed from npm, and left there on Uninstall
    await fake('npm', ['install', '-g', '@colbymchenry/codegraph'], { env: { HOME: h.home, CLAUDE_CONFIG_DIR: h.claude } });
    calls.length = 0;
    p.install(id); assert.equal((await settle(p)).state, 'done');
    assert.ok(!calls.some(c => c[0] === 'npm'));
    p.uninstall(id); assert.equal((await settle(p)).state, 'done');
    assert.ok(!calls.some(c => c[0] === 'npm'));
    assert.ok(existsSync(join(h.home, '.fake-bin', 'codegraph')), 'the user\'s own command stays');
    assert.equal(cfg().codegraph, undefined);
  } finally { h.cleanup(); rmSync(configDir, { recursive: true, force: true }); }
});
