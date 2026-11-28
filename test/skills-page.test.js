// The Skills page's star chart in a real page, headless Chrome (test/chrome.js), on the real server over a scratch HOME
// with stubbed installers (test/fake-skills.js). No Claude usage, no real installer. SHOTS=<dir> also saves screenshots.
// protects: the chart from real packages, a lit star opening its constellation, Turn off / on from a skill's plate,
// Install from a dim star's plate (its steps, then the constellation), Uninstall's list and confirm, Esc stepping back, the phone column
// fails_when: a package or region is missing, a click opens nothing, a switch doesn't reach the server, Install shows no
// progress or doesn't open the package, Uninstall doesn't list what it removes, a failure isn't said on the plate
// seam=the stubbed installers (injected)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { CHROME, chrome } from './chrome.js';
import { fakeInstaller, fakeSkillsHome } from './fake-skills.js';

test('the star chart: open a package, turn a skill off and on, install, uninstall, and the phone column', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const h = await fakeSkillsHome(), dir = mkdtempSync(join(tmpdir(), 'sq-skills-page-'));
  // The user's copy of the map, seeded before 11/22: the old region names and places, the package called Finance
  copyFileSync(new URL('./fixtures/skill-families-before-clusters.json', import.meta.url), join(dir, 'skill-families.json'));
  let fail = null;
  const stub = (...a) => fakeInstaller({ fail })(...a);
  const run = async (...a) => { await new Promise(r => setTimeout(r, 400)); return stub(...a); }; // slow enough to see a step
  const app = await startServer({ configDir: dir, port: 0, billion: false, quests: { gh: async () => '{}' }, skills: { home: h.home, claudeDir: h.claude, run } });
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/skills.html`;
  const shot = async name => { if (process.env.SHOTS) { await new Promise(r => setTimeout(r, 900)); writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); } }; // after the glide settles
  const $ = (sel, then = '') => page.evaluate(`document.querySelector(${JSON.stringify(sel)})${then}`);
  const click = sel => $(sel, '.click()');
  const plate = () => page.evaluate('({ open: document.getElementById("plate").matches(":popover-open"), name: document.getElementById("plate-name").textContent, act: document.querySelector("[data-act]").hidden ? null : document.querySelector("[data-act]").textContent, then: document.querySelector(".skill-then").textContent })');
  try {
    await page.open(url, { cookie: app.cookie });
    await page.until('document.body.dataset.ready !== undefined');
    assert.match(await $('#tally', '.textContent'), /^14 packages, 6 installed: 52 skills on, 0 turned off\.$/);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".region")].map(r => r.textContent)'), ['Software development', 'Design', 'Finance', 'Marketing', 'General', 'Video'], 'the old copy shows the new names');
    // Under a star, its name alone: lit or dim already says installed, the label says the count and the state
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".pkg .sub")].filter(e => e.textContent || getComputedStyle(e).display !== "none").length'), 0);
    // Each region a cluster: its stars close together, its title over them, open sky to the next; no two names meet
    const sky = () => page.evaluate(`(() => {
      const box = e => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; };
      const regions = [...document.querySelectorAll('.region')].map(e => ({ name: e.textContent, ...box(e) }));
      const stars = [...document.querySelectorAll('.pkg')].map(e => ({ id: e.dataset.pkg, region: e.getAttribute('aria-label').split(', ').pop(), star: box(e.querySelector('.glyph')), name: box(e.querySelector('.lbl b')) }));
      return { regions, stars };
    })()`);
    const before = await sky();
    const meet = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const words = [...before.regions.map(r => [r.name, r]), ...before.stars.map(s => [s.id, s.name])];
    for (const [i, [an, a]] of words.entries()) for (const [bn, b] of words.slice(i + 1)) assert.ok(!meet(a, b), `${an} and ${bn} overlap`);
    const bbox = list => ({ l: Math.min(...list.map(s => s.name.l)), r: Math.max(...list.map(s => s.name.r)), t: Math.min(...list.map(s => s.star.t)), b: Math.max(...list.map(s => s.name.b)) });
    const groups = before.regions.map(r => ({ r, mine: before.stars.filter(s => s.region === r.name) }));
    for (const { r, mine } of groups) {
      const g = bbox(mine);
      assert.ok(r.b <= g.t && g.t - r.b < 60, `${r.name}'s title sits just over its stars`);
      const xs = mine.map(m => m.star.x);
      assert.ok(Math.abs(r.x - (Math.min(...xs) + Math.max(...xs)) / 2) < 4, `${r.name}'s title is centred on them`);
      for (const s of mine) if (mine.length > 1) assert.ok(Math.min(...mine.filter(o => o !== s).map(o => Math.hypot(o.star.x - s.star.x, o.star.y - s.star.y))) < 240, `${s.id} is close to its region's other stars`);
    }
    for (const [i, a] of groups.entries()) for (const b of groups.slice(i + 1)) {
      const p = bbox(a.mine), q = bbox(b.mine);
      const gap = Math.max(q.l - p.r, p.l - q.r, (q.t - 60) - p.b, (p.t - 60) - q.b); // the title sits over each
      assert.ok(gap >= 24, `open sky between ${a.r.name} and ${b.r.name} (${Math.round(gap)}px)`);
    }
    // Tab walks the stars region by region
    const order = before.regions.map(r => r.name), seen = before.stars.map(s => order.indexOf(s.region));
    assert.deepEqual(seen, [...seen].sort((a, b) => a - b), 'the stars are in region order');
    assert.equal(before.stars.find(s => s.id === 'plugin:tidy@market').region, 'General', 'a package no region claims is in General');
    assert.equal(await $('.pkg[data-pkg="gstack"]', '.dataset.state'), 'not');
    assert.match(await $('.pkg[data-pkg="gstack"]', '.getAttribute("aria-label")'), /^gstack, not installed, 31 skills, Software development$/);
    assert.match(await $('.pkg[data-pkg="colbymchenry/codegraph"]', '.getAttribute("aria-label")'), /^CodeGraph, not installed, 8 MCP tools, Software development$/);
    await shot('skills-overview');

    // A lit star opens its constellation and its plate; the plate offers Uninstall
    await click('.pkg[data-pkg="coreyhaines31/marketingskills"]');
    await page.until('document.querySelector(".sky").classList.contains("focused")');
    assert.equal(await $('.pkg[data-pkg="coreyhaines31/marketingskills"]', '.getAttribute("aria-expanded")'), 'true');
    assert.equal((await plate()).name, 'marketingskills');
    assert.equal(await $('[data-alt]', '.textContent'), 'Uninstall…');
    // A skill: Turn off, and it reaches the server
    await click('.star.skill[data-skill="coreyhaines31/marketingskills|copywriting"]');
    await page.until('document.getElementById("plate-name").textContent === "copywriting"');
    assert.equal((await plate()).act, 'Turn off');
    await click('[data-act]');
    await page.until('document.querySelector(".star.skill[data-skill=\\"coreyhaines31/marketingskills|copywriting\\"]").dataset.state === "off"');
    assert.deepEqual(app.packages.settings().skillOverrides, { copywriting: 'off' });
    assert.equal((await plate()).act, 'Turn on');
    assert.match(await $('#tally', '.textContent'), /51 skills on, 1 turned off/);
    await shot('skills-turned-off');
    await click('[data-act]');
    await page.until('document.querySelector("[data-act]").textContent === "Turn off"');
    assert.equal(app.packages.settings().skillOverrides, undefined);
    // Esc steps back: the plate, then the constellation
    await page.key('Escape');
    await page.until('!document.getElementById("plate").matches(":popover-open")');
    await page.key('Escape');
    await page.until('!document.querySelector(".sky").classList.contains("focused")');
    assert.equal(await page.evaluate('location.pathname'), '/skills.html', 'Esc stepped back, it didn\'t leave');

    // A plugin's skill: only the whole package turns off
    await click('.pkg[data-pkg="plugin:tidy@market"]');
    await click('.star.skill[data-skill="plugin:tidy@market|tidy:tidy"]');
    await page.until('document.getElementById("plate-name").textContent === "tidy"');
    assert.equal(await page.evaluate('document.querySelector(".star.skill[data-skill=\\"plugin:tidy@market|tidy:tidy\\"] .lbl").firstChild.textContent'), 'tidy');
    assert.match(await page.evaluate('document.querySelector(".skill-facts").textContent'), /Name in Claude Code.*tidy:tidy/);
    assert.equal((await plate()).act, 'Turn off package');
    assert.match((await plate()).then, /can’t turn off one skill of a plugin/);
    await click('[data-act]');
    await page.until('document.querySelector("[data-act]").textContent === "Turn on package"');
    assert.deepEqual(app.packages.settings().enabledPlugins, { 'tidy@market': false });
    await page.key('Escape'); await page.key('Escape');

    // Install, failing: the plate says why, the star stays dim
    fail = { step: 'setup' };
    await click('.pkg[data-pkg="gstack"]');
    await page.until('document.querySelector("[data-act]").textContent === "Install 31 skills"');
    await click('[data-act]');
    await page.until('document.getElementById("plate").hasAttribute("aria-busy")');
    assert.match((await plate()).then, /Downloading gstack|Running gstack’s setup/);
    await page.until('!document.getElementById("plate").hasAttribute("aria-busy")', 15000);
    assert.match((await plate()).then, /bun is required.*Nothing was left half-installed\./);
    assert.equal(await $('.pkg[data-pkg="gstack"]', '.dataset.state'), 'not');
    // ... and again, working: it lights and opens into its constellation
    fail = null;
    await click('[data-act]');
    await page.until('document.querySelector(".pkg[data-pkg=gstack]").dataset.state === "installing"');
    await shot('skills-installing');
    await page.until('document.querySelector(".pkg[data-pkg=gstack]").getAttribute("aria-expanded") === "true"', 15000);
    assert.match((await plate()).then, /^Installed: all 31 skills, on\./);
    assert.equal(await page.evaluate('document.querySelectorAll(".constellation:not([inert]) .star.skill").length'), 31);
    await shot('skills-installed');
    // Installing it moved no other star
    await page.key('Escape'); await page.key('Escape');
    await page.until('!document.querySelector(".sky").classList.contains("focused")');
    await new Promise(r => setTimeout(r, 900));
    const after = await sky();
    for (const s of before.stars) {
      const now = after.stars.find(o => o.id === s.id).star;
      assert.ok(Math.abs(now.x - s.star.x) < 1 && Math.abs(now.y - s.star.y) < 1, `${s.id} stayed where it was`);
    }
    assert.match(await $('.pkg[data-pkg="gstack"]', '.getAttribute("aria-label")'), /^gstack, installed, 31 skills, 31 on, Software development$/, 'the count and state are in its label');
    await click('.pkg[data-pkg="gstack"]');
    await page.until('document.querySelector(".pkg[data-pkg=gstack]").getAttribute("aria-expanded") === "true"');

    // Uninstall: the list of every skill first, then gone
    await click('[data-alt]');
    assert.equal(await page.evaluate('document.querySelectorAll(".removes li").length'), 31);
    assert.match(await $('.uninstall-ask', '.textContent'), /^Uninstall gstack\? This removes all 31 skills/);
    await shot('skills-uninstall');
    await click('[data-yes]');
    await page.until('/^Uninstalled: its 31 skills are gone/.test(document.querySelector(".skill-then").textContent)', 15000);
    assert.equal(await $('.pkg[data-pkg="gstack"]', '.dataset.state'), 'not');
    assert.equal((await app.packages.chart()).packages.find(p => p.id === 'gstack').installed, false);

    // CodeGraph: an MCP server, not skills. Install it, its tools a constellation with no Turn off, Uninstall lists what goes
    await page.key('Escape');
    await click('.pkg[data-pkg="colbymchenry/codegraph"]');
    await page.until('document.querySelector("[data-act]").textContent === "Install CodeGraph"');
    assert.match((await plate()).then, /MCP server to Claude Code, with its telemetry off/);
    assert.match(await page.evaluate('document.querySelector(".skill-facts").textContent'), /MCP tools8, in 3 branches: Explore, Follow calls, Look up/);
    await shot('skills-codegraph');
    await click('[data-act]');
    await page.until('document.querySelector(".pkg[data-pkg=\'colbymchenry/codegraph\']").getAttribute("aria-expanded") === "true"', 15000);
    assert.match((await plate()).then, /^Installed: its MCP server is in Claude Code, telemetry off\./);
    assert.equal(await page.evaluate('document.querySelectorAll(".constellation:not([inert]) .star.skill").length'), 8);
    assert.match(await $('#tally', '.textContent'), /^14 packages, 7 installed: 50 skills on, 2 turned off\.$/, 'tools aren\'t counted as skills');
    await shot('skills-codegraph-installed');
    await click('.star.skill[data-skill="colbymchenry/codegraph|codegraph_explore"]');
    await page.until('document.getElementById("plate-name").textContent === "codegraph_explore"');
    assert.equal((await plate()).act, null, 'a tool has no Turn off');
    assert.match(await page.evaluate('document.querySelector(".skill-facts").textContent'), /mcp__codegraph__codegraph_explore/);
    await shot('skills-codegraph-tool');
    await click('.pkg[data-pkg="colbymchenry/codegraph"]'); // closes the constellation
    await click('.pkg[data-pkg="colbymchenry/codegraph"]');
    await page.until('document.getElementById("plate-name").textContent === "CodeGraph"');
    await click('[data-alt]');
    assert.match(await $('.uninstall-ask', '.textContent'), /^Uninstall CodeGraph\? This removes, from this computer:/);
    assert.equal(await page.evaluate('document.querySelectorAll(".removes li").length'), 4);
    await shot('skills-codegraph-uninstall');
    await click('[data-yes]');
    await page.until('/^Uninstalled: its MCP server is gone/.test(document.querySelector(".skill-then").textContent)', 15000);
    assert.equal(await $('.pkg[data-pkg="colbymchenry/codegraph"]', '.dataset.state'), 'not');

    // Finnamon (kind builtin, Star Quest's own, in the Finance region): Install sets up the money store; Uninstall asks keep or delete, keep first
    await page.key('Escape');
    await click('.pkg[data-pkg="finance"]');
    await page.until('document.getElementById("plate-name").textContent === "Finnamon"');
    assert.deepEqual(await plate().then(p => [p.act, /locked money store/.test(p.then)]), ['Install Finnamon', true]);
    await click('[data-act]');
    await page.until('document.querySelector(\'.pkg[data-pkg="finance"]\').dataset.state === "installed" && /^Installed\. The money store is set up/.test(document.querySelector(".skill-then").textContent)', 15000);
    assert.ok(existsSync(join(dir, 'money', 'finnamon.db')), 'the store is made in the config dir\'s money folder');
    assert.match(await $('.pkg[data-pkg="finance"]', '.getAttribute("aria-label")'), /^Finnamon, installed, 12 tools, Finance$/);
    await click('[data-skill="finance|money_purse"]');
    assert.deepEqual(await plate().then(p => [p.act, /for me only/.test(p.then)]), [null, true], 'a tool has no Turn off');
    assert.match(await page.evaluate('document.querySelector(".skill-facts").textContent'), /mcp__star-quest__money_purse.*StateReady: mine while Finnamon is installed/, 'the plate names the real tool, not "coming"');
    await click('.pkg[data-pkg="finance"]');
    await click('.pkg[data-pkg="finance"]');
    await page.until('document.getElementById("plate-name").textContent === "Finnamon" && !document.querySelector("[data-alt]").hidden');
    await click('[data-alt]');
    assert.match(await $('.uninstall-ask', '.textContent'), /^Uninstall Finnamon\? This removes:/);
    assert.deepEqual(await page.evaluate('[document.querySelector(".keep-data").hidden, document.querySelector(\'.keep-data [value="keep"]\').checked, document.querySelector("[data-yes]").textContent, document.querySelector("[data-no]").textContent]'),
      [false, true, 'Uninstall Finnamon', 'Keep Finnamon']);
    await click('.keep-data [value="delete"]');
    assert.equal(await $('[data-yes]', '.textContent'), 'Uninstall and delete the data');
    assert.equal(await $('.plaid-too', '.hidden'), true, 'no bank linked through Plaid: no "also disconnect" box');
    await shot('skills-finance-uninstall');
    await click('.keep-data [value="keep"]');
    await click('[data-yes]');
    await page.until('/^Uninstalled\. Its data stays on this computer/.test(document.querySelector(".skill-then").textContent)', 15000);
    assert.ok(existsSync(join(dir, 'money', 'finnamon.db')), 'kept');
    // Installed again over the kept data, then uninstalled with delete
    await click('[data-act]');
    await page.until('document.querySelector(\'.pkg[data-pkg="finance"]\').dataset.state === "installed" && !document.querySelector("[data-alt]").hidden', 15000);
    await click('[data-alt]');
    await click('.keep-data [value="delete"]');
    await click('[data-yes]');
    await page.until('/^Uninstalled, and its data is deleted/.test(document.querySelector(".skill-then").textContent)', 15000);
    assert.equal(existsSync(join(dir, 'money')), false, 'no money folder left');

    // Claude Code's own: no Uninstall
    await page.key('Escape');
    await click('.pkg[data-pkg="claude-code"]');
    await page.until('document.getElementById("plate-name").textContent === "Claude Code"');
    assert.equal(await $('[data-alt]', '.hidden'), true);
    assert.match((await plate()).then, /comes with Claude Code, so it can’t be uninstalled/);

    // The phone: a column of regions, the open package's skills a chain under it, the plate at the foot
    await page.open(`${url}?open=pbakaus%2Fimpeccable&skill=polish`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.body.dataset.ready !== undefined && document.getElementById("plate").matches(":popover-open")');
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
    assert.equal(await $('.pkg[data-pkg="pbakaus/impeccable"]', '.classList.contains("aside")'), true);
    await shot('skills-phone');
  } finally { await page.close(); await app.close(); h.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});
