// Move to… on a skill's plate (public/skills.js, POST /api/skills/move), in a real page, headless Chrome (test/chrome.js), on
// the real server over a scratch HOME of made-up skills (test/fake-skills.js). SHOTS=<dir> also saves screenshots.
// protects: a skill in Other moved into a family from its plate, by keyboard (Enter opens, the arrows walk, Esc closes only
// the list), a new family made from the list, the phone width
// fails_when: the plate doesn't say the family, the list doesn't open or close by key, Esc leaves the page or closes the
// plate with the list, the move doesn't reach skill-families.json, the list spills off a phone's screen
// seam=the real server and file; no installer runs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { CHROME, chrome } from './chrome.js';
import { fakeInstaller, fakeSkillsHome } from './fake-skills.js';

test('Move to…: a skill out of Other by keyboard, a new family, Esc closing only the list, and the phone width', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const h = await fakeSkillsHome(), dir = mkdtempSync(join(tmpdir(), 'sq-skills-move-'));
  const app = await startServer({ configDir: dir, port: 0, billion: false, quests: { gh: async () => '{}' }, skills: { home: h.home, claudeDir: h.claude, run: fakeInstaller() } });
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/skills.html`;
  const map = () => JSON.parse(readFileSync(join(dir, 'skill-families.json'), 'utf8'));
  const shot = async name => { if (process.env.SHOTS) { await new Promise(r => setTimeout(r, 900)); writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); } };
  const $ = (sel, then = '') => page.evaluate(`document.querySelector(${JSON.stringify(sel)})${then}`);
  const family = () => $('.skill-facts .fam .fam-name b', '?.textContent');
  const listOpen = () => page.evaluate('document.getElementById("move-list").matches(":popover-open")');
  const focused = () => page.evaluate('document.activeElement?.dataset.family ?? document.activeElement?.className ?? null');
  try {
    // proofread: the user's own, filed by nobody, in Other
    await page.open(`${url}?open=own&skill=proofread`, { cookie: app.cookie });
    await page.until('document.body.dataset.ready !== undefined && document.getElementById("plate").matches(":popover-open")');
    assert.equal(await $('#plate-name', '.textContent'), 'proofread');
    assert.equal(await family(), 'Other');
    assert.equal(await $('.btn.move', '.textContent'), 'Move to…');
    await shot('move-1-in-other');

    // Enter opens the list, on the skill's own family; the families by sigil and name, then New family…
    await $('.btn.move', '.focus()');
    await page.key('Enter');
    await page.until('document.getElementById("move-list").matches(":popover-open")');
    assert.equal(await $('.btn.move', '.getAttribute("aria-expanded")'), 'true');
    const picks = await page.evaluate('[...document.querySelectorAll("#move-list .pick")].map(p => [p.dataset.family ?? null, p.textContent, p.querySelector(".i")?.className ?? null])');
    assert.deepEqual(picks.at(-1), [null, 'New family…', null]);
    assert.deepEqual(picks.at(-2), ['other', 'Other', 'i i-box i-tick now'.split(' ').slice(0, 2).join(' ')], 'Other last of the families, ticked');
    assert.ok(picks.some(([id, name, icon]) => id === 'writing' && name === 'Writing' && icon === 'i i-scroll'));
    assert.equal(await focused(), 'other');
    await shot('move-2-list');

    // Esc closes the list only: the plate stays, the focus goes back to Move to…, the page stays
    await page.key('Escape');
    assert.equal(await listOpen(), false);
    assert.equal(await $('#plate', '.matches(":popover-open")'), true);
    assert.equal(await focused(), 'btn plain move');
    assert.equal(await page.evaluate('location.pathname'), '/skills.html');

    // A second click on Move to… closes the list (a real mouse: the list's light dismiss runs first)
    const at = await page.evaluate('(() => { const b = document.querySelector(".btn.move").getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()');
    const mouse = async () => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 }); };
    await mouse();
    await page.until('document.getElementById("move-list").matches(":popover-open")');
    await mouse();
    await new Promise(r => setTimeout(r, 150));
    assert.equal(await listOpen(), false, 'the second click closes it');
    await $('.btn.move', '.focus()');

    // Into Writing by the arrows and Enter
    await page.key('Enter');
    await page.until('document.getElementById("move-list").matches(":popover-open")');
    await page.key('Home');
    for (let i = 0; i < 20 && (await focused()) !== 'writing'; i++) await page.key('ArrowDown');
    assert.equal(await focused(), 'writing');
    await page.key('Enter');
    await page.until('document.querySelector(".skill-facts .fam .fam-name b")?.textContent === "Writing"');
    assert.equal(await listOpen(), false);
    assert.equal(map().skills.proofread, 'writing', 'written to skill-families.json');
    assert.match(await $('.skill-then', '.textContent'), /^Moved to Writing\.$/);
    assert.equal(await focused(), 'btn plain move', 'the focus stays on Move to…');
    assert.equal(await $('#plate-name', '.textContent'), 'proofread', 'the plate still shows the skill');
    await shot('move-3-after');

    // New family…: a name, Enter
    await page.key('Enter');
    await page.until('document.getElementById("move-list").matches(":popover-open")');
    await page.key('End');
    assert.equal(await focused(), 'pick add');
    await page.key('Enter');
    await page.until('document.activeElement?.id === "move-name"');
    // Esc in the name box closes the list, nothing else
    await page.key('Escape');
    assert.equal(await listOpen(), false);
    assert.equal(await $('#plate', '.matches(":popover-open")'), true);
    // Tab out of the New family form closes the list
    await page.key('Enter'); await page.until('document.getElementById("move-list").matches(":popover-open")');
    await page.key('End'); await page.key('Enter');
    await page.until('document.activeElement?.id === "move-name"');
    for (let i = 0; i < 3; i++) await page.key('Tab');
    await new Promise(r => setTimeout(r, 50));
    assert.equal(await listOpen(), false, 'Tab out of the form closes the list');
    await $('.btn.move', '.focus()');
    await page.key('Enter'); await page.until('document.getElementById("move-list").matches(":popover-open")');
    await page.key('End'); await page.key('Enter');
    await page.until('document.activeElement?.id === "move-name"');
    await page.type('Side projects');
    await page.key('Enter');
    await page.until('document.querySelector(".skill-facts .fam .fam-name b")?.textContent === "Side projects"');
    assert.equal(map().skills.proofread, 'side-projects');
    assert.deepEqual(map().families['side-projects'], { name: 'Side projects', sigil: 'scroll', about: '' });
    assert.ok(map().families.writing, 'the family it left keeps its entry');

    // The phone: the list inside the screen, no sideways scroll
    await page.open(`${url}?open=own&skill=release-notes`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.body.dataset.ready !== undefined && document.getElementById("plate").matches(":popover-open")');
    assert.equal(await family(), 'Writing');
    await $('.btn.move', '.click()');
    await page.until('document.getElementById("move-list").matches(":popover-open")');
    const box = await page.evaluate('(() => { const b = document.getElementById("move-list").getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: innerWidth, h: innerHeight }; })()');
    assert.ok(box.l >= 0 && box.r <= box.w && box.t >= 0 && box.b <= box.h, `the list on screen: ${JSON.stringify(box)}`);
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
    await shot('move-4-phone');
  } finally { await page.close(); await app.close(); h.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});
