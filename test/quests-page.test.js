// The Quests page: To do in start order, the worker's brief folded under Details (headless Chrome,
// test/chrome.js, on the real server with the demo's quest log, test/demo.js seedQuests), and no
// menu screen carrying its own "Esc Back to Home" (the menu's Home tab and Esc already do it). No Claude usage.
// protects: To do sorted by when each quest starts, closest first, ready ones first in posted order;
//   a card's detail hidden until Details opens it, and kept open across the page's redraws
// fails_when: To do goes by posted date again, a waiting quest jumps ahead of a ready one, the brief shows on the
//   card unasked, Details doesn't open it, a redraw folds it again, or a page grows a back link again
// seam=quests-state (the page's adapter, billion.js quests())
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { quests as shape } from '../public/billion.js';
import { NO_SKILLS, fakeRepo, fakeWorker, seedBackpack, seedQuests } from './demo.js';
import { CHROME, chrome } from './chrome.js';

test('To do goes by start: ready quests first in posted order, then the waiting ones, closest first', () => {
  const now = Date.parse('2026-11-15T12:00:00Z');
  const card = (id, postedAt, more) => ({ id, state: 'todo', postedAt, ...more });
  const cards = [
    card('late-far', '2026-11-10T09:00:00Z', { runAt: '2026-12-07T10:00:00Z' }),
    card('ready-2', '2026-11-14T09:00:00Z'),
    card('soon', '2026-11-15T11:00:00Z', { runAt: '2026-11-17T10:00:00Z' }),
    card('due-now', '2026-11-13T09:00:00Z', { runAt: '2026-11-15T11:59:00Z' }), // its time has come: ready, by when posted
    card('ready-1', '2026-11-12T09:00:00Z', { holdUntil: '2026-11-15T12:01:00Z', lastError: 'x' }),
    card('busy', '2026-11-01T09:00:00Z', { state: 'in-progress', startedAt: '2026-11-15T10:00:00Z' }),
  ];
  assert.deepEqual(shape({ quests: { cards } }, now).todo.map(c => c.id), ['ready-1', 'due-now', 'ready-2', 'soon', 'late-far']);
});

test('no menu screen has its own "Esc Back to Home" link: the menu\'s Home tab carries Esc', () => {
  for (const f of readdirSync(new URL('../public/', import.meta.url)).filter(f => f.endsWith('.html'))) {
    const html = readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /class="back"|Back to Home/, f);
  }
});

test('Quests page: To do in start order, and a card\'s brief folded under Details', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-questpage-'));
  const repos = seedQuests(dir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, quests: { gh: async () => { throw new Error('no gh in tests'); } } });
  const page = await chrome();
  const shot = async name => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); };
  const card = title => `[...document.querySelectorAll("#todo + .qs > li")].find(li => li.querySelector("h3").textContent.startsWith(${JSON.stringify(title)}))`;
  try {
    await page.open(`http://127.0.0.1:${app.port}/quests.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll("#todo + .qs > li").length === 4');
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#todo + .qs h3")].map(h => h.textContent)'),
      ['Fix the two flaky billing tests', 'Share a shopping list by link', 'Remind the owner about the passport renewal form', 'Renew the car insurance']);
    assert.equal(await page.evaluate('document.querySelector(".back")'), null, 'no back link under the title');

    // Folded: the card shows its title and times, and Details, never the brief
    const r = card('Remind the owner');
    assert.equal(await page.evaluate(`${r}.querySelector("details.brief").open`), false);
    assert.equal(await page.evaluate(`${r}.querySelector("details.brief summary").textContent`), 'Details');
    assert.equal(await page.evaluate(`${r}.querySelector("details.brief p").checkVisibility()`), false, 'the brief is hidden');
    assert.doesNotMatch(await page.evaluate(`${r}.innerText`), /finish_job|grep/);
    assert.equal(await page.evaluate('[...document.querySelectorAll(".qs details.brief")].filter(d => d.open).length'), 0, 'every card folded');
    await shot('quests-folded');

    // Each card's project tag links to Quests filtered to that project
    assert.equal(await page.evaluate(`${r}.querySelector("a.ptag").getAttribute("href")`), 'quests.html?place=life-admin');

    // Details opens the whole brief, as written
    await page.evaluate(`${r}.querySelector("details.brief summary").click()`);
    await page.until(`${r}.querySelector("details.brief p").checkVisibility()`);
    assert.match(await page.evaluate(`${r}.querySelector("details.brief p").textContent`), /^Reminder chore, no file changes, no PR\. grep -ri "passport".*finish_job/);
    if (process.env.SHOTS) { await page.evaluate(`${r}.scrollIntoView({ block: "center" })`); await new Promise(ok => setTimeout(ok, 300)); }
    await shot('quests-details-open');

    // A redraw (a new quest posted) keeps it open, and the new one sorts by its start
    app.quests.post({ title: 'Book the MOT', repo: repos['life-admin'], requiresPr: false, runAt: new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 16) });
    await page.until('document.querySelectorAll("#todo + .qs > li").length === 5');
    assert.equal(await page.evaluate(`${card('Remind the owner')}.querySelector("details.brief").open`), true, 'still open after the redraw');
    assert.equal(await page.evaluate('[...document.querySelectorAll("#todo + .qs h3")].map(h => h.textContent).indexOf("Book the MOT")'), 3);

    // The tag filters to its project, and All projects goes back
    await page.evaluate(`${card('Remind the owner')}.querySelector("a.ptag").click()`);
    await page.until('location.search === "?place=life-admin" && document.querySelector(".meta a")');
    assert.equal(await page.evaluate('[...new Set([...document.querySelectorAll(".qs a.ptag")].map(a => a.textContent))].join()'), 'life admin');
    assert.equal(await page.evaluate('document.querySelector(".meta a").textContent'), 'All projects');
    await page.evaluate('document.querySelector(".meta a").click()');
    await page.until('location.search === "" && document.querySelectorAll("#todo + .qs > li").length === 5');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=a worker's files reachable for review now they are off the Backpack; fails_when=the card lists no files, another
// quest's, Vega's or the user's, or a link doesn't open; why_new=the card had no files; seam=backpack-state questFiles; no_claim=In
// progress and Finished cards (same helper)
test('Quests page: a Review card lists its worker\'s files, each opening', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-questfiles-'));
  seedQuests(dir);
  seedBackpack(dir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, quests: { gh: async () => { throw new Error('no gh in tests'); } } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/quests.html`, { cookie: app.cookie });
    const card = 'document.getElementById("q-qdemo004")';
    await page.until(`${card}?.querySelector(".qfiles")`);
    assert.equal(await page.evaluate(`${card}.querySelector(".qfiles .by").textContent`), 'Two files from Heron');
    const links = JSON.parse(await page.evaluate(`JSON.stringify([...${card}.querySelectorAll(".qfiles a")].map(a => [a.querySelector(".nm").textContent, a.getAttribute("href"), a.target]))`));
    assert.deepEqual(links.map(l => l[0]), ['settings-before.png', 'settings-after-dark.png']);
    assert.ok(links.every(l => l[2] === '_blank'));
    assert.equal(await page.evaluate('document.querySelectorAll(".qfiles").length'), 1, 'only the card whose worker gave files');
    for (const [, href] of links) assert.equal((await fetch(`http://127.0.0.1:${app.port}${href}`, { headers: { cookie: app.cookie } })).status, 200, href);
    if (process.env.SHOTS) { await page.evaluate(`${card}.scrollIntoView({ block: "center" })`); await new Promise(ok => setTimeout(ok, 300)); writeFileSync(join(process.env.SHOTS, 'quests-card-files.png'), await page.shot()); }
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=a repo with no remote (and no gh) gets code work done: its quest's Review card says Local where a PR
// number would be, merge_quest files it, and the Map's place for it ("on this machine only") shows it finished;
// fails_when=the card shows a dead PR link or nothing, the merge leaves it in Review, or the Map loses the place;
// why_new=local quests; seam=none (the real server, a scripted worker, a throwaway repo with no remote)
test('Quests and Map: a repo on this machine only, end to end: Local on the Review card, merged, finished on the Map', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-questlocal-'));
  const repo = fakeRepo('garden-planner');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } } });
  const page = await chrome();
  const shot = async name => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); };
  try {
    app.quests.addRepo(repo.dir);
    const { card } = app.quests.post({ title: 'Add a planting calendar', repo: repo.dir });
    await page.open(`http://127.0.0.1:${app.port}/quests.html`, { cookie: app.cookie });
    const li = `document.getElementById("q-${card.id}")`;
    await page.until(`${li}?.closest(".qs")?.previousElementSibling?.id === "review"`);
    assert.equal(await page.evaluate(`${li}.querySelector(".when").textContent`), 'Local');
    assert.equal(await page.evaluate(`${li}.querySelector(".when").tagName`), 'SPAN', 'no link: there is no pull request');
    assert.match(await page.evaluate(`${li}.querySelector(".when").title`), /merges it on this machine/);
    await shot('quests-local-review');

    assert.ok((await app.quests.merge(card.id)).commit);
    await page.until(`document.querySelector(".finished .rows")?.textContent.includes("Merged locally into main")`);
    assert.match(await page.evaluate(`document.querySelector(".finished .rows").textContent`), /Add a planting calendar.*Garden Planner\. Merged locally into main \([0-9a-f]{7}\)\./);

    await page.open(`http://127.0.0.1:${app.port}/map.html`, { cookie: app.cookie });
    await page.until('document.querySelector(".place-card")');
    const place = await page.evaluate('document.querySelector(".place-card").innerText');
    assert.match(place, /No remote: on this machine only · main/);
    assert.match(place, /Last finished: Add a planting calendar/);
    await shot('map-local-place');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    repo.cleanup();
  }
});
