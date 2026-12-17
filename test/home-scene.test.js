// Home on a desktop is a view of the colony with Vega small: headless Chrome (test/chrome.js), the real server and the scripted Vega.
// protects: "Home backdrop. The avatar now takes too much space. It can be just a small one besides VEGA box. And then there is a lot
//   of room above the chat area. On the phone, it keeps what it is now." (owner 12/7)
// protects: "Why is the planet construction site static when I send messages" (owner 12/7): the colony grows with the tokens spent
// protects: "the pour is a handful of 3px dots that most people would not notice" (Vega's check of #27, 12/7): obvious at a glance
// protects: "The whole site is just a static image. Nothing is moving there" / "It doesn't need to send a rocket for every message I
//   send... if I send a message for project A, then A's site starts building with tokens 'pour' into it" (owner 12/7)
// protects: "The token stream from the chat box to the site doesn't need to be there for a super long time." (owner)
// fails_when: on a desktop the avatar is taller than 128px or not standing on the box's top edge, it covers the box's words, tools,
//   input or the VEGA tag, Star Quest's scene isn't behind Home, a send still launches a rocket; on a phone Vega isn't the big figure it
//   was; the projects' districts aren't on their plots at their stages above the box, a name shows without a hover, a send doesn't
//   pour from the chat (onto the landing pad at once, then into the project the turn reads), Vega has a building or a site
//   looks busy for a turn that names no project (owner 12/8: "Why does VEGA have a building on the site? It is not a project
//   and it is always on forever."), the stream is a few faint dots rather than
//   a bright ribbon of dozens of tokens, the target district doesn't plainly work while it pours (halo, welding, crew), anything drawn in SVG sits on the painted planet,
//   the stream stays up for the whole turn rather than a short burst (or the site stops working when the stream does, or a
//   send mid-turn pours nothing), the pour outlives the turn, landed tokens don't float their count up, a tapped choice doesn't pour, a worker's site doesn't trickle, landed tokens don't pulse, a
//   stage crossed doesn't rise, the colony has no rovers, blinking lights or haze, any of it keeps moving in a hidden tab
//   or moves under reduced motion, or anything of it shows on a phone; a painted rover faces another way than it drives, or a
//   site being worked on has no moving crew (owner 12/8: "The rovers only face one way even when they drive diagonally" / "The
//   people on the construction sites don't move")
// protects: "How about removing the crane, have a flying machine that drops those token streams into the site... kinda like 3D
//   printing" (owner, 12/13)
// fails_when: a site a worker is at work on has no drone over its work (or a quiet one, or one only poured into, has), the streams
//   don't start at its nozzle or start before it is there, it stays when the work stops, or it moves under reduced motion
// protects: "make it move around a little bit so the token streams drop around the building like 'printing' the building" (owner, 12/13)
// fails_when: the drone hovers on one spot or past its building, a token moves sideways as it falls or leaves from anywhere but the
//   nozzle, they all land on one spot, or a site's drones are in step
// seam=docs/mocks/mock.css .avatar, the colony, .pour; public/home.js pourFrom, colony.pourSoon(); public/colony.js; server/pour.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { projectKey } from '../server/tokens.js';
import { fakeBillion, fakeWorker, NO_SKILLS, seededDir, seedColony, seedQuests } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LAYOUT = `(() => {
  const r = s => document.querySelector(s).getBoundingClientRect(), av = r('.avatar'), plate = r('.plate');
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  return { h: av.height, w: av.width, gap: Math.abs(av.bottom - plate.top), inRoom: av.left >= 0 && av.top > 56,
    covers: ['.plate > .tag', '.say', '.tools', '.reply'].filter(s => hit(av, r(s))),
    art: getComputedStyle(document.querySelector('.room .set')).backgroundImage };
})()`;

test('desktop Home: a small Vega on the box\'s edge beside its tag, the colony behind; no rocket on a send', { skip: !CHROME && 'no Chrome to drive' }, async () => {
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
      assert.match(at.art, /\/themes\/star-quest\/planet\.webp/, `${w}: Star Quest's colony behind Home`);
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

    // a send launches no rocket any more (#25's ship): nothing of it is in the page
    await page.evaluate('(i => { i.value = "Water the plants on Sunday"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until('document.querySelector(".yours:not([hidden])")', 3000);
    assert.equal(await page.evaluate('document.querySelector(".ship, .set .go")'), null);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('phone Home keeps the big Vega over the theme\'s own art, and no colony or pour', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelector(".say .msg:not(:empty)")');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".avatar")).display'), 'contents', 'the frame is no box on a phone');
    assert.ok(await page.evaluate('document.querySelector(".portrait").getBoundingClientRect().height') > 500, 'Vega is the big figure');
    assert.match(await page.evaluate('getComputedStyle(document.querySelector(".room .set")).backgroundImage'), /\/themes\/star-quest\/ship\.svg/, 'the ship\'s bridge, as before');
    await page.evaluate('(i => { i.value = "Water the plants on Sunday"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".pour")).display'), 'none');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony")).display'), 'none');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('desktop Home: a send that names no project pours a short burst onto the pad, no site looks busy for it; a send mid-turn bursts again', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir(), claudeDir = mkdtempSync(join(tmpdir(), 'sq-claude-'));
  seedQuests(dir);
  seedColony(dir, claudeDir);
  const was = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '5000'; // the scripted Vega's turn runs some 20 s
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, colony: { claudeDir } });
  const page = await chrome();
  try {
    await app.colony.refresh();
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until('document.querySelector(".say .msg:not(:empty)") && document.querySelector(".colony .district")?.style.left');
    await page.until('(() => { const i = new Image(); i.src = starQuestTheme.theme.scene.src; return i.complete; })()');
    const send = words => page.evaluate(`(i => { i.value = ${JSON.stringify(words)}; i.closest("form").requestSubmit(); })(document.querySelector("#say"))`);
    const pouring = '[...document.querySelectorAll(".colony .district.pouring")].map(d => d.dataset.stage).join()';
    assert.equal(await page.evaluate('document.querySelector(".set").colony.districts().some(d => d.name === "Vega")'), false, 'Vega has no building');
    const padGlowing = `document.querySelector(".colony .pad-glow").getAnimations().length > 0`;
    await send('Water the plants on Sunday');
    await page.until('document.querySelector(".set").colony.streams().join() === "pad"', 2000);
    // it lands on the pad, and the pad glows a moment
    const aim = await page.evaluate(`(() => { const [s] = document.querySelector(".set").colony.pour(), g = document.querySelector(".colony .pad-glow").getBoundingClientRect(); return { to: s.to, pad: { x: g.left + g.width / 2, y: g.top + g.height / 2 } }; })()`);
    assert.ok(Math.hypot(aim.to.x - aim.pad.x, aim.to.y - aim.pad.y) < 3, `onto the pad (${JSON.stringify(aim)})`);
    assert.ok(await page.evaluate(padGlowing), 'the pad glows');
    // over the districts (a district is drawn in z-index auto's order, after it), though no site's frame covers the pad (owner 12/8)
    assert.deepEqual(await page.evaluate(`(() => { const g = document.querySelector(".colony .pad-glow");
      return [+getComputedStyle(g).zIndex > 0, [...document.querySelectorAll(".colony .district")].every(x => getComputedStyle(x).zIndex === "auto")]; })()`), [true, true], 'the glow shows over the base');
    assert.equal(await page.evaluate(pouring), '', 'no site works for it');
    await page.until('!document.querySelector(".set").colony.pour().length', 9000);
    await new Promise(r => setTimeout(r, 1000));
    assert.equal(await page.evaluate('document.querySelector(".set").colony.pour().length'), 0, 'no stream comes back while the turn goes on');
    assert.equal(await page.evaluate(pouring), '', 'and nothing looks busy the whole turn');
    assert.equal(await page.evaluate('document.querySelectorAll(".colony .district.busy:not(.trickling)").length'), 0);
    await send('And the balcony ones');
    await page.until('document.querySelector(".set").colony.streams().join() === "pad"', 2000);
    // refused after all: its burst stops
    await page.evaluate('document.querySelector(".set").colony.pourOff(), 1');
    await page.until('!document.querySelector(".set").colony.streams().length', 500);
    assert.equal(await page.evaluate(pouring), '');
    await page.until('!document.querySelector(".set").colony.pour().length', 6000);
    // a turn naming a project whose district isn't drawn (a plot this theme lacks): the send's burst stays on the pad
    await page.evaluate('(c => { c.colony.pourSoon(); const s = c.colony; s.update({ type: "colony-state", total: 1, byProject: s.districts().map(x => ({ name: x.name, plot: x.plot, tokens: 3e7 })), trickle: [], pour: { plots: [99], at: 5 } }); })(document.querySelector(".set")), 1');
    assert.equal(await page.evaluate('document.querySelector(".set").colony.streams().join()'), 'pad', 'still on the pad');
    await page.evaluate('document.querySelector(".set").colony.pourOff(), 1');
    await page.until('!document.querySelector(".set").colony.pour().length', 6000);
    // a theme with plots but no pad: a send still shows, poured onto the ground among its districts (the plots' middle)
    const mid = await page.evaluate(`(() => { const sc = starQuestTheme.theme.scene, was = sc.pad; delete sc.pad; const c = document.querySelector(".set").colony; c.pourSoon(); const [st] = c.pour(); sc.pad = was;
      const at = sc.plots, m = [0, 1].map(k => at.reduce((s, p) => s + p[k], 0) / at.length); return { st: c.streams().join(), to: st && st.to, m }; })()`);
    assert.equal(mid.st, 'pad', `a send with no pad still pours (${JSON.stringify(mid)})`);
    await page.evaluate('document.querySelector(".set").colony.pourOff(), 1');
    await page.until('!document.querySelector(".set").colony.pour().length', 6000);
    // another turn takes the open one's place (an interrupt, then a message from another window), on a project: it bursts too
    // (read in the same tick: the scripted turn's own end may reach the page any moment)
    assert.equal(await page.evaluate('(c => { const s = c.colony, d = s.districts()[0]; const st = at => ({ type: "colony-state", total: 1, byProject: s.districts().map(x => ({ name: x.name, plot: x.plot, tokens: 3e7 })), trickle: [], pour: { plots: [d.plot], at } }); s.update(st(1)); s.update(st(2)); return s.streams().length; })(document.querySelector(".set"))'), 1, 'a new turn bursts');
  } finally {
    if (was == null) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = was;
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(claudeDir, { recursive: true, force: true });
  }
});

// The colony: made-up transcripts (test/demo.js seedColony) in a scratch Claude dir, for the demo board's quests
const DISTRICTS = `[...document.querySelectorAll('.colony .district')].map(d => { const r = d.getBoundingClientRect(); return { stage: d.dataset.stage, x: r.left + r.width / 2, y: r.top + r.height * .9, w: r.width, shown: getComputedStyle(d).display !== 'none', hidden: d.closest('[aria-hidden="true"]') !== null }; })`;
test('desktop Home: a district per project at its stage; a send pours into the project it is about, workers trickle, the colony lives, a stage crossed rises', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir(), claudeDir = mkdtempSync(join(tmpdir(), 'sq-claude-'));
  const repos = seedQuests(dir);
  seedColony(dir, claudeDir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, quests: { worker: { command: fakeWorker } }, colony: { claudeDir } });
  const page = await chrome();
  try {
    await app.colony.refresh();
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until('document.querySelector(".say .msg:not(:empty)") && document.querySelectorAll(".colony .district").length === 4 && document.querySelector(".colony .district").style.left');
    const plate = await page.evaluate('document.querySelector(".plate").getBoundingClientRect().top');
    const ds = await page.evaluate(DISTRICTS);
    // most tokens first: finnamon a tower, agent-007 low, life-admin a scaffold, star-quest an empty lot (no tokens since the colony began), on the
    // plots in that order: finnamon on the city, agent-007 on the central base, life-admin on the construction yard (owner 12/8: one
    // project per painted site), star-quest on open ground behind the landing pad; no building for Vega's own 44M (owner 12/8: it is no project),
    // though the total counts them; drawn back to front, so a nearer building overlaps (and takes the hover from) one further off
    const plotOrder = await page.evaluate('document.querySelector(".set").colony.districts().map(d => d.stage)');
    assert.deepEqual(plotOrder, ['tower', 'low', 'scaffold', 'lot']);
    assert.deepEqual(await page.evaluate('document.querySelector(".set").colony.districts().map(d => d.plot)'), [0, 1, 2, 3], 'the plots from the first');
    // the yard's scaffold, small at the back of its site, the open lot behind the pad, then the base, then the city a little nearer
    const BACK_TO_FRONT = ['scaffold', 'lot', 'low', 'tower'];
    assert.deepEqual(ds.map(d => d.stage), BACK_TO_FRONT, 'in the page back to front');
    assert.ok(ds.every((d, k) => !k || d.y >= ds[k - 1].y - 1), 'each further down the art than the one before');
    // each one a building painted in the art, at its stage: its frame of the building's sheet (owner 12/8)
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".colony .district")].map(d => [d.classList.contains("painted"), (s => s && s.dataset.stage + " " + /sites\\/[a-z]+\\.webp/.test(s.style.backgroundImage))(d.querySelector(".sprite.raster"))])'),
      BACK_TO_FRONT.map(st => [true, `${st} true`]));
    assert.equal(await page.evaluate('document.querySelectorAll(".colony svg.sprite").length'), 0, 'no drawn sprite left');
    // a whole painted site, the city, is one project's: drawn on its whole frame, hovered across what is built of it (a tower's
    // middle third, not yet the crowned city's width), its crew the art's size, not its box's
    const city = await page.evaluate(`(d => { const r = d.getBoundingClientRect(), h = d.querySelector('.hit').getBoundingClientRect();
      return { sheet: /sites\\/city\\.webp/.test(d.querySelector('.sprite.raster').style.backgroundImage), w: r.width, hit: h.width / r.width, u: +getComputedStyle(d).getPropertyValue('--u') }; })(document.querySelector('.colony .district[data-stage=tower]'))`);
    assert.ok(city.sheet && city.hit > .3 && city.hit < .45 && city.u < .4, `the city: hovered across ${city.hit.toFixed(2)} of it, its work drawn at ${city.u} of its width`);
    // owner 12/8: "shouldn't the sites start with similar size, and then the one with more tokens grow bigger and taller?": the
    // yard's scaffold is the open ground's small one, not the yard's whole frame, and its hover, crew and work go with it
    const yard = await page.evaluate(`(d => { const r = d.getBoundingClientRect(), h = d.querySelector('.hit').getBoundingClientRect();
      return { sheet: d.querySelector('.sprite.raster').style.backgroundImage, w: r.width, inside: h.left >= r.left - 1 && h.right <= r.right + 1 && h.bottom <= r.bottom + 1 }; })(document.querySelector('.colony .district[data-stage=scaffold]'))`);
    assert.match(yard.sheet, /sites\/lot\.webp/);
    assert.ok(yard.w < city.w / 3.5 && yard.inside, `the scaffold ${yard.w.toFixed(0)}px wide to the city's ${city.w.toFixed(0)}px, hovered on itself`);
    // owner 12/8: "the pad stays where it is, but it will be close to the bottom instead of center", and "New sites should appear
    // above the pad, so it is more likely to be visible" (the box and your message cover the room's bottom): the pad below the
    // room's middle, and what starts small (an open lot, a site's lot and scaffold) higher on the screen than it
    const padY = await page.evaluate('(r => r.top + r.height / 2)(document.querySelector(".colony .pad-glow").getBoundingClientRect())');
    assert.ok(padY > 900 * .52 && padY < plate, `the pad low in the room (${padY.toFixed(0)}px of 900, the box at ${plate.toFixed(0)})`);
    for (const d of ds.filter(d => d.stage === 'lot' || d.stage === 'scaffold')) assert.ok(d.y < padY - 20, `a ${d.stage} behind the pad (${d.y} over ${padY.toFixed(0)})`);
    for (const d of ds) {
      assert.ok(d.shown && d.hidden, 'shown, decoration only');
      assert.ok(d.y > 200 && d.y < plate && d.x > 0 && d.x < 1440, `on the art above the box (${d.x}, ${d.y})`);
      assert.ok(d.w > 40 && d.w < 700, `at the art's scale (${d.w}px)`);
    }
    // quiet: no names until a hover; the total small in the corner, its exact count on hover
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony-tip")).display'), 'none');
    await page.evaluate('document.querySelector(".colony .district[data-stage=tower] .hit").dispatchEvent(new PointerEvent("pointerenter")), 1');
    assert.equal(await page.evaluate('(t => getComputedStyle(t).display !== "none" && t.textContent)(document.querySelector(".colony-tip"))'), 'finnamon');
    await page.evaluate('document.querySelector(".colony .district[data-stage=tower] .hit").dispatchEvent(new PointerEvent("pointerleave")), 1');
    assert.equal(await page.evaluate('document.querySelector(".colony-total .n").textContent'), '62M');
    assert.equal(await page.evaluate('document.querySelector(".colony-total").dataset.exact'), '62,140,000 tokens spent');
    assert.equal(await page.evaluate('document.querySelector(".colony-total").getAttribute("aria-hidden")'), 'true');

    // ambient life: two rovers driving the art's roads, windows and beacons blinking, haze drifting
    const moving = sel => `document.getAnimations().filter(a => a.playState === 'running' && a.effect?.target?.matches?.('${sel}')).length`;
    await page.until(`${moving('.colony .rover')} === 2`, 3000);
    const rover = '(r => new DOMMatrix(getComputedStyle(r).transform).m41)(document.querySelector(".colony .rover"))';
    const x0 = await page.evaluate(rover);
    await new Promise(r => setTimeout(r, 1200));
    assert.notEqual(await page.evaluate(rover), x0, 'a rover moves');
    // painted from the theme's sheet, it faces where it drives (owner 12/8: "The rovers only face one way even when they drive
    // diagonally"): on each leg of its road, the one view whose heading is that leg's on screen is shown
    const legs = await page.evaluate(`(() => {
      const r = document.querySelectorAll('.colony .rover')[1], views = [...r.querySelectorAll('.view')], as = [r.getAnimations()[0], ...views.map(v => v.getAnimations()[0])];
      const d = as[0].effect.getComputedTiming().duration, xy = () => { const m = new DOMMatrix(getComputedStyle(r).transform); return [m.m41, m.m42]; };
      const out = [];
      for (const f of [.04, .3, .75, .9]) {
        as.forEach(a => { a.currentTime = d * (f - .005); a.pause(); }); const [x0, y0] = xy();
        as.forEach(a => { a.currentTime = d * (f + .005); }); const [x1, y1] = xy();
        out.push({ dx: x1 - x0, dy: y1 - y0, shown: views.map(v => +getComputedStyle(v).opacity).join() });
      }
      as.forEach(a => a.play());
      return { painted: r.classList.contains('painted'), n: views.length, sheet: getComputedStyle(views[0]).backgroundImage, out };
    })()`);
    assert.ok(legs.painted && legs.n === 8, 'a painted rover, a view per heading');
    assert.match(legs.sheet, /\/themes\/star-quest\/rover\.webp/);
    const { headingView } = await import('../public/colony.js');
    for (const { dx, dy, shown } of legs.out) assert.equal(shown, Array.from({ length: 8 }, (_, k) => +(k === headingView(dx, dy))).join(), `facing its way (${dx.toFixed(1)}, ${dy.toFixed(1)})`);
    assert.ok(new Set(legs.out.map(l => l.shown)).size >= 3, 'it turns as its road bends');
    assert.ok(await page.evaluate('[...document.querySelectorAll(".colony .sprite .w.blink")].filter(w => getComputedStyle(w).animationName === "win-blink").length') >= 6, 'windows blink on their own clocks');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony .sprite .beacon")).animationName'), 'beacon');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony .haze")).animationName'), 'haze-drift');

    // a send naming finnamon: the pour starts from the chat at once, onto the landing pad (no site busy for it), and once the turn reads a finnamon
    // quest (mid-turn) a fresh burst goes into finnamon's tower, which works; the turn over, the tower stops working
    await page.until('(() => { const i = new Image(); i.src = starQuestTheme.theme.scene.src; return i.complete; })()');
    const pouring = '[...document.querySelectorAll(".colony .district.pouring")].map(d => d.dataset.stage).join()';
    await page.evaluate('(i => { i.value = "Finnamon: export the pantry list"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until('document.querySelector(".set").colony.streams().join() === "pad"', 2000);
    assert.equal(await page.evaluate(pouring), '', 'no site works until the turn names one');
    await new Promise(r => setTimeout(r, 600));
    // dozens of tokens in flight half a second in, and the canvas lit along the way: a ribbon, not a few dots
    const stream = await page.evaluate(`(() => { const [s] = document.querySelector(".set").colony.pour(), p = document.querySelector(".plate").getBoundingClientRect(), c = document.querySelector(".pour canvas");
      const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let lit = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 60) lit++;
      return { motes: s.motes, y: s.from.y, plate: p.top, lit: lit / Math.min(2, devicePixelRatio) ** 2, hidden: document.querySelector(".pour").getAttribute("aria-hidden") }; })()`);
    // (the pad sits just over the box, so this first arc is short and its tokens land soon: a score or so aloft at once)
    assert.ok(stream.motes >= 18, `dozens of tokens in flight (${stream.motes})`);
    assert.ok(stream.lit > 4000, `a bright stream on the canvas (${stream.lit} px lit)`);
    assert.ok(Math.abs(stream.y - stream.plate) < 2, `it leaves from the chat's top edge (${stream.y}, ${stream.plate})`);
    assert.equal(stream.hidden, 'true', 'decoration only');
    await page.until(`${pouring} === "tower"`, 6000);
    assert.equal(await page.evaluate('document.querySelector(".set").colony.streams().length'), 1, 'one stream, into finnamon\'s');
    const work = await page.evaluate(`Object.fromEntries([".weld", ".sparks i"].map(s => [s, getComputedStyle(document.querySelector(".district.pouring " + s)).animationName]))`);
    assert.deepEqual(work, { '.weld': 'weld', '.sparks i': 'spark' }, 'welding flashes, sparks fly');
    // raster or nothing (owner 12/8: "Please don't draw your toy stuff"): no drawn crane or other SVG prop on the painted planet,
    // working or not; the only SVG in the colony is its shared gradients, drawn at no size
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".colony svg")].map(s => s.getAttribute("class"))'), ['colony-defs'], 'nothing drawn over the art');
    await page.until('+getComputedStyle(document.querySelector(".district.pouring .halo")).opacity > .5', 2000); // its work-light halo comes up
    // and its painted crew works (owner 12/8: "The people on the construction sites don't move"): the walker pacing, the carrier
    // fetching, the welder at it, all seen; a quiet site still being built (agent-007's low building) keeps one out standing
    const crew = await page.evaluate(`Object.fromEntries([...document.querySelectorAll(".district.pouring .crew > i")].map(w => [w.className, [getComputedStyle(w).animationName, getComputedStyle(w.querySelector(".crew-reel")).animationName, getComputedStyle(w).backgroundImage, getComputedStyle(w.querySelector(".crew-reel")).backgroundImage.includes("/themes/star-quest/worker.webp")]]))`);
    assert.deepEqual(Object.keys(crew), ['welder', 'carrier', 'walker']);
    assert.deepEqual(Object.values(crew).map(c => [c[0], c[1], c[3]]), [['none', 'crew-weld', true], ['crew-pace', 'crew-carry', true], ['crew-pace', 'crew-walk', true]]);
    await page.until('[...document.querySelectorAll(".district.pouring .crew > i")].every(w => getComputedStyle(w).opacity === "1")', 2000);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".district[data-stage=low]:not(.busy) .crew > i")].map(w => w.className + ":" + getComputedStyle(w).opacity + ":" + getComputedStyle(w).animationName).join()'), 'welder:0:none,carrier:0:none,walker:1:none', 'quiet: one stands out, the others are in');
    await page.until('document.querySelector(".colony .district.winding")', 15000); // the work stops: the crew fades out still at it
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".district.winding:not(.busy) .crew .walker")).animationName'), 'crew-pace');
    await page.until(`${pouring} === "" && !document.querySelector(".set").colony.pour().length && !document.querySelector(".colony .district.winding")`, 15000);

    // a worker at work on finnamon: a thin trickle into its site (its tower)
    app.quests.post({ title: 'Export the pantry list', repo: repos.finnamon, detail: 'FAKE:wait' });
    await page.until('document.querySelector(".colony .district.trickling")', 5000);
    assert.equal(await page.evaluate('document.querySelector(".colony .district.trickling").dataset.stage'), 'tower');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".site-sky.trickling .falls i"), "::before").animationName'), 'print-fall');

    // a tapped choice is a send too: a question, then its button
    await page.evaluate('(i => { i.value = "ask about the merge"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    await page.until('document.querySelector(".pick")', 10000);
    await page.until(`${pouring} === "" && !document.querySelector(".set").colony.pour().length`, 15000);
    await page.evaluate('document.querySelector(".pick").click(), 1');
    await page.until('document.querySelector(".set").colony.streams().length', 1000);
    await page.until(`${pouring} === "" && !document.querySelector(".set").colony.pour().length`, 15000);

    // a hidden tab: everything holds still
    await page.evaluate('Object.defineProperty(document, "hidden", { configurable: true, get: () => true }), document.dispatchEvent(new Event("visibilitychange")), 1');
    assert.equal(await page.evaluate('document.querySelector(".colony").classList.contains("asleep")'), true);
    assert.equal(await page.evaluate(moving('.colony .rover')), 0, 'the rovers stop');
    assert.equal(await page.evaluate(`document.getAnimations().filter(a => a.playState === 'running' && a.effect?.target?.closest?.('.colony .rover')).length`), 0, 'their views hold too');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony .sprite .beacon")).animationPlayState'), 'paused');
    await page.evaluate('delete document.hidden, document.dispatchEvent(new Event("visibilitychange")), 1');
    assert.equal(await page.evaluate(moving('.colony .rover')), 2, 'and go on when shown');

    // new tokens (a worker's first session): star-quest's empty lot passes 30k and rises to a scaffold
    const folder = join(claudeDir, 'projects', projectKey(join(realpathSync(dir), 'worktrees', 'qdemo014-a1b2c3')));
    mkdirSync(folder, { recursive: true });
    appendFileSync(join(folder, 'demo.jsonl'), `${JSON.stringify({ type: 'assistant', message: { id: 'msg_more', usage: { input_tokens: 10, output_tokens: 20000, cache_creation_input_tokens: 70000 } }, timestamp: new Date().toISOString() })}\n`);
    await app.colony.refresh();
    await page.until('document.querySelector(".colony .district.rise")', 3000);
    assert.equal(await page.evaluate('document.querySelector(".colony .district.land")?.dataset.stage'), 'scaffold', 'the tokens landing pulse');
    assert.deepEqual(await page.evaluate('(g => [g.textContent, getComputedStyle(g).animationName])(document.querySelector(".colony .district.land .spend"))'), ['−90k', 'spend-up'], 'and float their count up');
    assert.equal(await page.evaluate('document.querySelector(".colony .district.rise").dataset.stage'), 'scaffold');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".district.rise .sprite:not(.old)")).animationName'), 'rise-up, rise-in', 'it rises and fades in over the stage it was');
    assert.equal(await page.evaluate('document.querySelector(".district.rise .sprite.old")?.dataset.stage'), 'lot');
    await page.until('!document.querySelector(".colony .district.rise") && !document.querySelector(".sprite.old")', 4000);

    // reduced motion: the districts stand, nothing moves, a send pours no stream (its target's glow alone, still)
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await new Promise(r => setTimeout(r, 300));
    assert.ok((await page.evaluate(DISTRICTS)).every(d => d.shown));
    assert.equal(await page.evaluate('document.querySelectorAll(".colony .rover").length'), 0, 'no rovers');
    await page.evaluate('(i => { i.value = "And the balcony ones"; i.closest("form").requestSubmit(); })(document.querySelector("#say"))');
    // no project named: the pad's glow alone, still, says it went
    await page.until('document.querySelector(".colony .pad-glow.lit")', 3000);
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".colony .pad-glow")).opacity'), '0.85');
    assert.equal(await page.evaluate('document.querySelector(".set").colony.pour().length'), 0, 'no stream');
    assert.equal(await page.evaluate(`document.getAnimations().filter(a => a.effect?.target?.closest?.('.colony, .pour')).length`), 0, 'nothing animates');
    assert.equal(await page.evaluate(`document.querySelectorAll(".colony .district.pouring").length`), 0, 'no site works for it');
    assert.equal(await page.evaluate('[...document.querySelectorAll(".district[data-stage=low]:not(.busy) .crew > i")].map(w => getComputedStyle(w).opacity).join()'), '0,0,1', 'a quiet site still being built keeps one standing, still');
    // a turn on a project: its site's glow, still
    await page.evaluate('(c => { const s = c.colony, d = s.districts()[0]; s.update({ type: "colony-state", total: 1, byProject: s.districts().map(x => ({ name: x.name, plot: x.plot, tokens: 3e7 })), trickle: [], pour: { plots: [d.plot], at: 99 } }); })(document.querySelector(".set")), 1');
    assert.equal(await page.evaluate('document.querySelector(".set").colony.pour().length'), 0, 'no stream');
    assert.equal(await page.evaluate(`document.getAnimations().filter(a => a.effect?.target?.closest?.('.colony, .pour')).length`), 0, 'nothing animates');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".district.pouring .glow")).opacity'), '1', 'the glow stands still where it pours');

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

test('desktop Home: a builder drone flies in over each site a worker is at work on, drops the trickle from its nozzle and leaves after', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir(), claudeDir = mkdtempSync(join(tmpdir(), 'sq-claude-'));
  seedQuests(dir);
  seedColony(dir, claudeDir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, colony: { claudeDir } });
  const page = await chrome();
  // colony-state as the server sends it, with the plots the workers are on (and a turn's pour, if any)
  const state = (trickle, pour = null) => page.evaluate(`(s => { window.colonyState({ type: "colony-state", total: 1, byProject: s.districts().map(x => ({ name: x.name, plot: x.plot, tokens: 3e7 })), trickle: ${JSON.stringify(trickle)}, pour: ${JSON.stringify(pour)} }); })(document.querySelector(".set").colony), 1`);
  const drones = () => page.evaluate('document.querySelector(".set").colony.districts().filter(d => d.drone).map(d => d.plot).sort().join()');
  // each drone seen: where its nozzle is from its site's work, in the trickle's own height (--e), how solid it and its streams are
  const seen = () => page.evaluate(`[...document.querySelectorAll('.colony .site-sky')].filter(d => getComputedStyle(d.querySelector('.drone')).visibility === 'visible').map(d => {
    const el = d.querySelector('.drone'), r = el.getBoundingClientRect(), t = d.querySelector('.falls'), b = d.getBoundingClientRect(), cs = getComputedStyle(d), w = { left: b.left + b.width * parseFloat(cs.getPropertyValue('--hx')) / 100, top: b.top + b.height * parseFloat(cs.getPropertyValue('--hy')) / 100 }, e = parseFloat(cs.getPropertyValue('--s')) * cs.getPropertyValue('--u');
    return { dx: (r.left + r.width / 2 - w.left) / e, up: (w.top - r.top) / e, w: r.width, o: +getComputedStyle(el).opacity, at: +cs.getPropertyValue('--up'), y: r.top - r.height, streams: getComputedStyle(t).display === 'none' ? null : +getComputedStyle(t).opacity, bob: getComputedStyle(el.querySelector('b')).animationName, img: getComputedStyle(el.querySelector('b')).backgroundImage };
  })`);
  try {
    await app.colony.refresh();
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until('document.querySelectorAll(".colony .district").length === 4 && document.querySelector(".colony .district").style.left');
    // only the made-up states from here: the server's own (no worker on) could come between two of them
    await page.evaluate('(c => { window.colonyState = c.update; c.update = () => {}; })(document.querySelector(".set").colony), 1');
    await state([]);
    assert.equal(await drones(), '', 'no worker, no drone');
    assert.deepEqual(await seen(), []);
    await state([], { plots: [1], at: 1 });
    assert.equal(await drones(), '', 'a send\'s pour brings none');

    await state([0]);
    assert.equal(await drones(), '0');
    const [coming] = await seen();
    assert.ok(coming.up > coming.at + .1 && coming.dx < -.2 && coming.streams < .1, `flying in from its side, nothing dropped yet (${JSON.stringify(coming)})`);
    const there = '[...document.querySelectorAll(".site-sky.trickling .falls")].every(t => getComputedStyle(t).opacity === "1")';
    await page.until(there, 5000);
    await state([0, 2]);
    assert.equal(await drones(), '0,2', 'one per site');
    await page.until(there, 5000);
    const over = await seen();
    assert.equal(over.length, 2);
    for (const d of over) {
      assert.ok(Math.abs(d.dx) < .02 && Math.abs(d.up - d.at) < .02 && d.y > 56, `its nozzle over the work, where the streams start under the menu (${JSON.stringify(d)})`);
      assert.ok(d.o === 1 && d.bob === 'drone-bob' && d.w > 35 && d.w < 110, JSON.stringify(d));
      assert.match(d.img, /\/themes\/star-quest\/drone\.webp/, 'painted, not drawn');
    }
    // a hidden tab: the drones and their tokens hold still together
    assert.deepEqual(await page.evaluate(`(c => { c.classList.add('asleep'); const s = [...new Set([...c.querySelectorAll('.site-sky.trickling')].flatMap(k => k.getAnimations({ subtree: true })).filter(a => a.animationName).map(a => a.playState))]; c.classList.remove('asleep'); return s; })(document.querySelector('.colony'))`), ['paused']);
    // its pass, read at set moments of it (each animation set to the same time): every token leaves at the nozzle, falls straight
    // down and lands within the pass, spread over it
    const pass = await page.evaluate(`[...document.querySelectorAll('.site-sky.trickling')].map(sky => {
      const all = sky.getAnimations({ subtree: true }).filter(a => ['drone-pass', 'print-fall', 'print-glow'].includes(a.animationName)), was = all.map(a => a.currentTime);
      const nozzle = () => { const r = sky.querySelector('.pass').getBoundingClientRect(); return r.left + r.width / 2; };
      const at = ms => { for (const a of all) { a.pause(); a.currentTime = ms; } }, T = all[0].effect.getTiming().duration;
      const tokens = [...sky.querySelectorAll('.falls i')].map(i => { const wait = parseFloat(i.style.getPropertyValue('--wait')) * 1000, spot = () => { const m = new DOMMatrix(getComputedStyle(i, '::before').transform); return [i.getBoundingClientRect().left + m.m41, i.getBoundingClientRect().top + m.m42]; };
        at(T + wait + 1); const off = Math.abs(nozzle() - spot()[0]), falls = []; for (let k = 0; k <= 5; k++) { at(T + wait + 1 + (T * .17 - 2) * k / 5); falls.push(spot()); } return { off, falls }; });
      const xs = []; for (let k = 0; k < 20; k++) { at(T + T * k / 20); xs.push(nozzle()); }
      all.forEach((a, k) => { a.currentTime = was[k]; a.play(); });
      return { tokens, T, l: Math.min(...xs), r: Math.max(...xs), phase: xs[0], e: parseFloat(getComputedStyle(sky).getPropertyValue('--s')) * getComputedStyle(sky).getPropertyValue('--u') };
    })`);
    assert.equal(pass.length, 2);
    for (const p of pass) {
      assert.ok(p.r - p.l > p.e * .15 && p.r - p.l < p.e, `it passes over part of a building's width (${p.r - p.l} of ${p.e})`);
      assert.equal(p.tokens.length, 24);
      for (const { off, falls } of p.tokens) {
        assert.ok(off < 1.5, `let go at the nozzle (${off}px off)`);
        assert.ok(falls.every(([x]) => Math.abs(x - falls[0][0]) < .01), `straight down (${JSON.stringify(falls)})`);
        assert.ok(falls.every(([, y], k) => !k || y > falls[k - 1][1]), 'and only down');
      }
      const lands = p.tokens.map(t => t.falls.at(-1)[0]);
      assert.ok(Math.max(...lands) - Math.min(...lands) > (p.r - p.l) * .9 && new Set(lands.map(Math.round)).size > 9, 'landing all across it');
    }
    assert.notEqual(pass[0].T, pass[1].T, 'two drones, never in step');
    // over every site, so a nearer one's painted ground never cuts a drone behind it (the open lot's, by the city)
    assert.ok(await page.evaluate('[...document.querySelectorAll(".colony .district")].every(d => !d.querySelector(".drone") && getComputedStyle(d).zIndex === "auto") && [...document.querySelectorAll(".colony .site-sky")].every(d => getComputedStyle(d).zIndex === "1")'));
    // its site rises a stage under it: it glides from where it was to over the new work, never a jump
    const nozzle = '(r => [r.left + r.width / 2, r.top, r.width])(document.querySelector(".site-sky.trickling .pass").getBoundingClientRect())';
    await state([0]);
    await page.until(there, 5000);
    const rise = await page.evaluate(`(() => { const c = document.querySelector(".set").colony, a = ${nozzle};
      window.colonyState({ type: "colony-state", total: 1, byProject: c.districts().map(x => ({ name: x.name, plot: x.plot, tokens: 5e7 })), trickle: [0], pour: null });
      return new Promise(ok => { const t0 = performance.now(), el = document.querySelector(".site-sky.trickling .drone"); let last = a, most = 0, gaps = 0;
        (function look() { const b = ${nozzle}, n = el.getAnimations().find(x => x.effect.getKeyframes()[0].translate); if (n && !gaps++) { n.pause(); n.currentTime = 0; const s = ${nozzle}; most = Math.hypot(s[0] - last[0], s[1] - last[1]); n.play(); } else if (!gaps) last = b;
          performance.now() - t0 < 3200 ? requestAnimationFrame(look) : ok({ a, b, most, gaps }); })(); }); })()`);
    assert.ok(rise.gaps && rise.most < 3, `it leaves from where it was (${JSON.stringify(rise)})`);
    assert.ok(Math.hypot(rise.b[0] - rise.a[0], rise.b[1] - rise.a[1]) > 10, 'for the new work');
    await state([0, 2]);
    await page.until(there, 5000);
    // the empty lot by the city (plot 3): the grown city is cut to its buildings, with no ground of its own, so none of it
    // covers the lot and the lot's pass is the same either way (colony.js covered() still trims a pass a nearer site hides)
    const lot = city => page.evaluate(`(s => { window.colonyState({ type: "colony-state", total: 1, byProject: s.districts().map(x => ({ name: x.name, plot: x.plot, tokens: x.plot === 3 ? 0 : ${city} })), trickle: [3], pour: null }); const k = [...document.querySelectorAll('.site-sky')].find(k => k.classList.contains('trickling')); return new Promise(ok => setTimeout(() => ok(['--x0', '--x1'].map(p => parseFloat(k.style.getPropertyValue(p)))), 2500)); })(document.querySelector(".set").colony)`);
    const open = await lot(0), under = await lot(5e7);
    assert.ok(Math.abs(under[0] - open[0]) < 1 && Math.abs(under[1] - open[1]) < 1, `nothing of the city covers the lot (${open} to ${under})`);
    await state([0, 2]);
    await page.until(there, 5000);
    // one worker stops: its drone flies off, the other stays
    await state([2]);
    assert.equal(await drones(), '2');
    await page.until('[...document.querySelectorAll(".colony .drone")].filter(d => getComputedStyle(d).visibility === "visible").length === 1', 4000);

    // reduced motion: there at once, still, and gone at once
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await state([]);
    await state([0]);
    const [still, ...rest] = await seen();
    assert.ok(!rest.length && Math.abs(still.up - still.at) < .02 && still.o === 1 && still.bob === 'none' && still.streams === null, JSON.stringify(still));
    assert.equal(await page.evaluate(`document.getAnimations().filter(a => a.effect?.target?.closest?.('.drone, .trickle, .falls')).length`), 0, 'nothing of it animates');
    await page.until(`!document.getAnimations().some(a => a.effect?.target?.closest?.('.colony'))`, 3000); // what was mid-fade when it was asked for is over
    await state([]);
    assert.deepEqual(await seen(), []);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(claudeDir, { recursive: true, force: true });
  }
});
