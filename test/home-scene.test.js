// Home on a desktop is a view of the colony with Vega small: headless Chrome (test/chrome.js), the real server and the scripted Vega.
// protects: "Home backdrop. The avatar now takes too much space. It can be just a small one besides VEGA box. And then there is a lot
//   of room above the chat area. On the phone, it keeps what it is now." (owner 12/7)
// protects: "Why is the planet construction site static when I send messages" (owner 12/7): the colony grows with the tokens spent
// fails_when: on a desktop the avatar is taller than 128px or not standing on the box's top edge, it covers the box's words, tools,
//   input or the VEGA tag, Space's scene isn't behind Home, a send launches no ship (or one under reduced motion); on a phone
//   Vega isn't the big figure it was; the projects' districts aren't on their plots at their stages above the box, a name shows
//   without a hover, a send doesn't swing the worked district's crane, a stage crossed doesn't rise, anything of it moves under
//   reduced motion or shows on a phone
// seam=docs/mocks/mock.css .avatar, .set .ship, the colony; public/home.js launch(); public/colony.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, seededDir, seedColony, seedQuests } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LAYOUT = `(() => {
  const r = s => document.querySelector(s).getBoundingClientRect(), av = r('.avatar'), plate = r('.plate');
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  return { h: av.height, w: av.width, gap: Math.abs(av.bottom - plate.top), inRoom: av.left >= 0 && av.top > 56,
    covers: ['.plate > .tag', '.say', '.tools', '.reply'].filter(s => hit(av, r(s))),
    art: getComputedStyle(document.querySelector('.room .set')).backgroundImage };
})()`;

test('desktop Home: a small Vega on the box\'s edge beside its tag, the colony behind; a send lifts a ship off the pad', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until('document.querySelector(".say .msg:not(:empty)")');
    for (const [w, h] of [[1280, 800], [1440, 900], [1920, 1080]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await new Promise(r => setTimeout(r, 300));
      const at = await page.evaluate(LAYOUT);
      assert.ok(at.h >= 96 && at.h <= 128, `${w}: the avatar is small (${at.h}px tall)`);
      assert.ok(at.gap <= 1, `${w}: it stands on the box's top edge (${at.gap}px off)`);
      assert.ok(at.inRoom, `${w}: inside the room, under the menu`);
      assert.deepEqual(at.covers, [], `${w}: it covers nothing of the box`);
      assert.match(at.art, /\/themes\/space\/planet\.webp/, `${w}: Space's colony behind Home`);
    }
    // a box so tall the avatar would reach the menu: Vega steps out until it shrinks back
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 650, deviceScaleFactor: 1, mobile: false });
    await page.evaluate('(d => { d.id = "tall"; d.style.height = "380px"; document.querySelector(".plate").append(d); })(document.createElement("div")), 1');
    await page.until('document.querySelector(".room").classList.contains("cramped")', 3000);
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".avatar")).visibility'), 'hidden');
    await page.evaluate('document.querySelector("#tall").remove(), 1');
    await page.until('!document.querySelector(".room").classList.contains("cramped")', 3000);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    // each pose shows in the frame, one at a time
    const shown = `[...document.querySelectorAll('.avatar .portrait')].filter(e => getComputedStyle(e).opacity === '1').map(e => e.dataset.pose).join()`;
    assert.equal(await page.evaluate(shown), 'idle');
    await page.evaluate('document.body.classList.add("speaking"), 1');
    assert.equal(await page.evaluate(shown), 'talk');
    await page.evaluate('document.body.classList.remove("speaking"), 1');

    // a send: the ship lifts off where the pad is drawn (the art's middle, upper half of the room), once, and is gone after
    const ship = `(s => ({ go: s.classList.contains('go'), anim: getComputedStyle(s).animationName, x: parseFloat(s.style.getPropertyValue('--x')), y: parseFloat(s.style.getPropertyValue('--y')), hidden: s.closest('[aria-hidden="true"]') !== null }))(document.querySelector('.set .ship'))`;
    await page.until('document.querySelector(".set .ship") && (() => { const i = new Image(); i.src = starQuestTheme.theme.scene.src; return i.complete; })()');
    await page.evaluate('(i => { i.value = "Water the plants on Sunday"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until(`document.querySelector('.set .ship').classList.contains('go')`, 3000); // once the server has it
    const flying = await page.evaluate(ship);
    assert.equal(flying.go, true, 'it launches on the send');
    assert.equal(flying.anim, 'liftoff');
    assert.ok(flying.hidden, 'decoration only, out of the accessibility tree');
    assert.ok(Math.abs(flying.x - 720) < 30 && flying.y > 300 && flying.y < 600, `from the pad (${flying.x}, ${flying.y})`);
    await page.until(`!document.querySelector('.set .ship').classList.contains('go')`, 4000);

    // reduced motion: no ship
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.evaluate('(i => { i.value = "And the balcony ones"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.set .ship')).display`), 'none');
    assert.equal(await page.evaluate(`document.querySelector('.set .ship').classList.contains('go')`), false);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('phone Home keeps the big Vega over the theme\'s own art, and no ship', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelector(".say .msg:not(:empty)")');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".avatar")).display'), 'contents', 'the frame is no box on a phone');
    assert.ok(await page.evaluate('document.querySelector(".portrait").getBoundingClientRect().height') > 500, 'Vega is the big figure');
    assert.match(await page.evaluate('getComputedStyle(document.querySelector(".room .set")).backgroundImage'), /\/themes\/space\/ship\.svg/, 'the ship\'s bridge, as before');
    await page.evaluate('(i => { i.value = "Water the plants on Sunday"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await page.evaluate(`document.querySelector('.set .ship').classList.contains('go')`), false);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// The colony: made-up transcripts (test/demo.js seedColony) in a scratch Claude dir, for the demo board's quests
const DISTRICTS = `[...document.querySelectorAll('.colony .district')].map(d => { const r = d.getBoundingClientRect(); return { stage: d.dataset.stage, x: r.left + r.width / 2, y: r.top + r.height * .9, w: r.width, shown: getComputedStyle(d).display !== 'none', hidden: d.closest('[aria-hidden="true"]') !== null }; })`;
test('desktop Home: a district per project on the plots, at its stage; a send swings the worked one\'s crane; a stage crossed rises', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir(), claudeDir = mkdtempSync(join(tmpdir(), 'sq-claude-'));
  seedQuests(dir);
  seedColony(dir, claudeDir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, colony: { claudeDir } });
  const page = await chrome();
  try {
    await app.colony.refresh();
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until('document.querySelector(".say .msg:not(:empty)") && document.querySelectorAll(".colony .district").length === 5 && document.querySelector(".colony .district").style.left');
    const plate = await page.evaluate('document.querySelector(".plate").getBoundingClientRect().top');
    const ds = await page.evaluate(DISTRICTS);
    // most tokens first: Vega's home crowned, finnamon a tower, agent-007 low, life-admin a scaffold, star-quest a survey
    assert.deepEqual(ds.map(d => d.stage), ['crowned', 'tower', 'low', 'scaffold', 'survey']);
    for (const d of ds) {
      assert.ok(d.shown && d.hidden, 'shown, decoration only');
      assert.ok(d.y > 200 && d.y < plate && d.x > 0 && d.x < 1440, `on the art above the box (${d.x}, ${d.y})`);
      assert.ok(d.w > 40 && d.w < 200, `small at this scale (${d.w}px)`);
    }
    // quiet: no names until a hover; the total small in the corner, its exact count on hover
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony-tip")).display'), 'none');
    await page.evaluate('document.querySelector(".colony .district .hit").dispatchEvent(new PointerEvent("pointerenter")), 1');
    assert.equal(await page.evaluate('(t => getComputedStyle(t).display !== "none" && t.textContent)(document.querySelector(".colony-tip"))'), 'Vega');
    await page.evaluate('document.querySelector(".colony .district .hit").dispatchEvent(new PointerEvent("pointerleave")), 1');
    assert.equal(await page.evaluate('document.querySelector(".colony-total .n").textContent'), '35M');
    assert.equal(await page.evaluate('document.querySelector(".colony-total").dataset.exact'), '34,882,000 tokens spent');
    assert.equal(await page.evaluate('document.querySelector(".colony-total").getAttribute("aria-hidden")'), 'true');

    // a send: finnamon's worker is the one at work, so its crane swings and sparks fly
    await page.until('(() => { const i = new Image(); i.src = starQuestTheme.theme.scene.src; return i.complete; })()');
    await page.evaluate('(i => { i.value = "Water the plants on Sunday"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until('document.querySelector(".colony .district.work")', 3000);
    assert.equal(await page.evaluate('document.querySelector(".colony .district.work").dataset.stage'), 'tower');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".district.work .jib")).animationName'), 'jib-swing');
    assert.ok(await page.evaluate('document.querySelectorAll(".district.work .spark").length') >= 3, 'sparks');
    await page.until('!document.querySelector(".colony .district.work")', 4000);

    // new tokens (a turn ended): star-quest passes 100k and rises from its survey to a scaffold
    const folder = readdirSync(join(claudeDir, 'projects')).find(f => f.includes('qdemo014'));
    appendFileSync(join(claudeDir, 'projects', folder, 'demo.jsonl'), `${JSON.stringify({ type: 'assistant', message: { id: 'msg_more', usage: { input_tokens: 10, output_tokens: 20000, cache_creation_input_tokens: 70000 } } })}\n`);
    await app.colony.refresh();
    await page.until('document.querySelector(".colony .district.rise")', 3000);
    assert.equal(await page.evaluate('document.querySelector(".colony .district.rise").dataset.stage'), 'scaffold');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".district.rise .sprite:not(.old)")).animationName'), 'rise-up');
    await page.until('!document.querySelector(".colony .district.rise") && !document.querySelector(".sprite.old")', 4000);

    // reduced motion: the districts stand, nothing moves on a send
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.ok((await page.evaluate(DISTRICTS)).every(d => d.shown));
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony .district .jib")).animationName'), 'none');
    await page.evaluate('(i => { i.value = "And the balcony ones"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await page.evaluate('document.querySelector(".colony .district.work, .colony .spark")'), null);

    // a phone: none of it
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await new Promise(r => setTimeout(r, 300));
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony")).display'), 'none');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony-total")).display'), 'none');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(claudeDir, { recursive: true, force: true });
  }
});
