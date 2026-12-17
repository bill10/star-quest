// The colony's stages and readout (public/colony.js): pure functions, no page.
// protects: "each project is a place on the planet that workers build up" (owner, 12/6-12/7); "why not just use the site already there?" (owner, 12/8);
//   "All projects should start an empty lot, right? Then as I work on them, they develop into more complete buildings" (owner, 12/8)
//   "your hand drawn crane looks bad compared to the crane in the image. Please don't draw your toy stuff" (owner, 12/8)
// fails_when: the pour is not shorter for a short message or exceeds its cap, a district gets more than one top-up per turn, a stage's threshold moves without its docs, a painted site gets anything drawn in SVG over it (a work crane or any other prop), a project with no tokens yet shows anything but an empty lot, a project with tokens shows nothing, a painted site shows another stage's frame or loses its lights, or the readout misreads a count
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boxMap, CREW, nozzleAt, PASS_EASE, passOf, passTime, rooflineOf, POUR_FULL, POUR_MIN, POUR_CAP, pourDensity, pourSeconds, topUpSeconds, crewHtml, exactTokens, hoverOf, SKY, headingView, lookOf, PAD, rasterSprite, ROVER_VIEWS, shortTokens, spriteSvg, stageOf, STAGES } from '../public/colony.js';

test('five stages from the colony\'s start: an empty lot, scaffold, low building, tower, complete in about a month', () => {
  assert.deepEqual(STAGES.map(s => [s.name, s.at]), [['lot', 0], ['scaffold', 30e3], ['low', 2e6], ['tower', 10e6], ['crowned', 40e6]]);
  assert.equal(STAGES[stageOf(0)].name, 'lot', 'a known project with no tokens yet is an empty lot');
  assert.equal(stageOf(undefined), -1, 'no count, nothing drawn');
  for (const [n, s] of [[1, 0], [29_999, 0], [30e3, 1], [150e3, 1], [1_999_999, 1], [2e6, 2], [10e6, 3], [39.9e6, 3], [40e6, 4], [3e9, 4]]) assert.equal(STAGES[stageOf(n)].name, STAGES[s].name, `${n}`);
  // the measured pace (12/8): one real session (~150k, a small one 40k) is a scaffold; a busy project's 1-3M a day is a
  // building in a day or two and complete in about a month of most days
  assert.equal(STAGES[stageOf(40e3)].name, 'scaffold');
  assert.equal(STAGES[stageOf(2 * 1.5e6)].name, 'low');
  assert.ok(stageOf(20 * 1.5e6) < 4 && stageOf(28 * 1.5e6) === 4, 'complete after about a month of busy days, not before');
});

test('each stage is a sprite of its own (the drawn sprites, for a theme with plots but no painted sites), its crane still', () => {
  const svgs = STAGES.map((_, i) => spriteSvg(i));
  assert.equal(new Set(svgs).size, 5);
  assert.deepEqual(svgs.map(s => s.includes('class="crane"')), [false, true, true, true, false]);
  assert.ok(svgs.every(s => s.startsWith('<svg viewBox="0 0 80 100"')));
  assert.ok(svgs.every(s => !/class="(jib|load|cable|box|beam)"/.test(s)), 'nothing on it swings or hoists: no work crane');
});

test('a painted site: each stage its own frame of the building\'s sheet, its lit windows and beacon over it, nothing drawn', () => {
  const site = { sheet: '/themes/star-quest/sites/dome.webp?v=1', w: 10, stages: STAGES.map((_, i) => ({ hot: [50, 50], top: 30, lights: [[20, 60], [70, 65]].slice(0, 1 + (i > 1)), beacon: i > 2 ? [50, 31] : null })) };
  const frames = STAGES.map((_, i) => rasterSprite(site, i));
  assert.deepEqual(frames.map(f => f.match(/background-position:(\d+)% 0/)[1]), ['0', '25', '50', '75', '100'], 'five frames side by side');
  assert.ok(frames.every(f => f.startsWith('<i class="sprite raster"') && f.includes("url('/themes/star-quest/sites/dome.webp?v=1')")));
  assert.deepEqual(frames.map(f => f.match(/class="w"/g).length), [1, 1, 2, 2, 2]);
  assert.deepEqual(frames.map(f => f.includes('class="beacon"')), [false, false, false, true, true]);
  assert.match(rasterSprite(site, 2, true), /^<i class="sprite raster old" data-stage="low"/, 'the stage it rises from, to crossfade');
  assert.ok(frames.every(f => !f.includes('<svg')), 'raster or nothing: no SVG prop over the painted art');
  // its crew: the welder on the ground below its own work, never up where a drawn scaffold's was
  const welder = i => crewHtml(i, site).match(/class="welder[^"]*" style="left:calc\(var\(--hx\) \+ (-?[\d.]+)% \* var\(--u, 1\)\);top:([\d.]+)%/);
  assert.ok(STAGES.every((_, i) => !welder(i)[0].includes('aloft') && welder(i)[2] === '91' && welder(i)[1] === '0.00'), 'at its work');
  // the others round it, as far off as on a building the art's size, however wide the site's box (--u)
  const others = [...crewHtml(4, site).matchAll(/class="(carrier|walker)[^"]*" style="left:calc\(var\(--hx\) \+ (-?[\d.]+)% \* var\(--u, 1\)\)/g)];
  assert.equal(others.length, 2);
  assert.match(crewHtml(1), /class="welder aloft"/, 'a drawn scaffold\'s welder still works up on it');
});

// owner 12/8: "shouldn't the sites start with similar size, and then the one with more tokens grow bigger and taller?"
test('a big painted site starts as the open ground\'s small lot and grows: a stage may draw from another sheet, at another size and spot', () => {
  const lot = { sheet: '/s/lot.webp', w: 7, at: [20, 40], span: [18, 82] };
  const site = { sheet: '/s/city.webp', w: 35, span: [3, 90], stages: STAGES.map((_, i) => ({ hot: [50, 50], top: 30, lights: [], beacon: null, ...(i < 2 ? { ...lot, frame: i } : i < 4 ? { span: [30, 70] } : {}) })) };
  assert.deepEqual(STAGES.map((_, i) => lookOf(site, i).w), [7, 7, 35, 35, 35], 'small, then the site\'s whole frame');
  assert.deepEqual(STAGES.map((_, i) => lookOf(site, i).at), [[20, 40], [20, 40], null, null, null], 'the lot where its building will rise, else the plot');
  assert.deepEqual(STAGES.map((_, i) => lookOf(site, i).span), [[18, 82], [18, 82], [30, 70], [30, 70], [3, 90]], 'hovered over what is built');
  const frames = STAGES.map((_, i) => rasterSprite(site, i));
  assert.deepEqual(frames.map(f => f.match(/url\('([^']+)'\)/)[1]), ['/s/lot.webp', '/s/lot.webp', '/s/city.webp', '/s/city.webp', '/s/city.webp']);
  assert.deepEqual(frames.map(f => f.match(/background-position:(\d+)% 0/)[1]), ['0', '25', '50', '75', '100']);
  // rising from the lot, the old frame is drawn its own size in the new box, round the same ground point (50% 90%)
  const old = rasterSprite(site, 1, true, 7 / 35);
  assert.match(old, /left:40\.00%;top:72\.00%;width:20\.00%;height:20\.00%/);
  assert.ok(!frames[2].includes('width:'), 'a frame its box\'s size draws as before');
  // and from a lot that stood elsewhere on the art, the old frame (and the land's flare and count) stays on its own spot:
  // its ground point mapped into the new box, the same point of the art
  const move = boxMap(site, 1, 2, [17, 55], .5);
  assert.deepEqual(boxMap(site, 2, 3, [17, 55], .5)([30, 40]), [30, 40], 'boxes the same: nothing moves');
  const [gx, gy] = move([50, 90]);
  assert.ok(Math.abs(gx - (50 + 3 / 35 * 100)) < 1e-9 && Math.abs(gy - (90 + (40 - 55) * .5 / (1.25 * 35) * 100)) < 1e-9);
  assert.match(rasterSprite(site, 1, true, 7 / 35, move([0, 0])), new RegExp(`left:${(gx - 10).toFixed(2)}%;top:${(gy - 18).toFixed(2)}%;width:20\\.00%`));
  // a small building in the big frame: its crew on the ground at its foot, not the frame's
  const footed = { ...site, stages: site.stages.map((st, i) => (i === 2 ? { ...st, foot: 72 } : st)) };
  assert.deepEqual([...crewHtml(2, footed).matchAll(/top:([\d.]+)%/g)].map(m => +m[1]), [67, 72, 70.5]);
});

test('the readout: short in the corner, exact on hover', () => {
  assert.deepEqual([0, 830, 999, 12_345, 950e3, 2.4e6, 34.88e6, 1.2e9].map(shortTokens), ['0', '830', '999', '12k', '950k', '2.4M', '35M', '1.2B']);
  assert.equal(shortTokens(999_600), '1M');
  assert.equal(exactTokens(2_412_345), '2,412,345 tokens spent');
});

// protects: "The rovers only face one way even when they drive diagonally" (owner 12/8)
// fails_when: a leg's heading on screen picks a view facing another way, or a left-hand heading isn't the right-hand view mirrored
test('a rover faces where it drives: the view for each heading on screen, the left-hand ones mirrored', () => {
  const view = (dx, dy) => ROVER_VIEWS[headingView(dx, dy)];
  // [cell, mirrored]: cells are toward the viewer, down-right, right, up-right, away
  for (const [dx, dy, want] of [[1, 0, [2, false]], [-1, 0, [2, true]], [0, 1, [0, false]], [0, -1, [4, false]], [1, 1, [1, false]], [-1, 1, [1, true]], [1, -1, [3, false]], [-1, -1, [3, true]],
    [75, 10, [2, false]], [-92, 36, [1, true]], [-45, -40, [3, true]], [5, -40, [4, false]]]) assert.deepEqual(view(dx, dy), want, `${dx}, ${dy}`);
  assert.equal(new Set(ROVER_VIEWS.map(String)).size, 8, 'eight headings, eight views');
});

// protects: "The people on the construction sites don't move" (owner 12/8)
// fails_when: a stage has no crew, a worker stands off its sprite's box or up in the sky, or a pacer starts walking backwards
test('every stage has a crew of three on its ground: a welder at the work, a carrier and a walker who start at the left of their walk', () => {
  assert.equal(CREW.length, STAGES.length);
  for (let i = 0; i < STAGES.length; i++) {
    const html = crewHtml(i), men = [...html.matchAll(/<i class="(\w+)(?: aloft)?" style="left:([\d.]+)%;top:([\d.]+)%;--dx:(-?[\d.]+);--dy:(-?[\d.]+)"/g)];
    assert.deepEqual(men.map(m => m[1]), ['welder', 'carrier', 'walker'], STAGES[i].name);
    for (const [, role, left, top, dx] of men) {
      assert.ok(+left > 5 && +left < 100 && +top > 60 && +top < 100, `${STAGES[i].name} ${role} on its box (${left}%, ${top}%)`);
      assert.ok(role === 'welder' ? +dx === 0 : +dx > 0, `${STAGES[i].name} ${role} walks right first (${dx})`);
    }
    assert.equal(html.includes('crew-face left'), CREW[i].weld[2] < 0, 'the welder faces its work');
    assert.equal(html.includes('aloft'), i === 1, 'only the scaffold\'s welder works up off the ground (and casts no shadow there)');
  }
});

// protects: "Why does VEGA have a building on the site? It is not a project and it is always on forever." (owner 12/8)
// fails_when: the landing pad's stream key could be taken for a district's plot (a send with no project would light a site)
test('a send with no project aims at the landing pad, a key no plot can be', () => {
  assert.equal(typeof PAD, 'string');
  assert.equal(Number.isInteger(PAD), false);
});

test('the pour lasts by the message\'s length: a short minimum, a gentle rise, a cap', () => {
  assert.equal(pourSeconds(0), POUR_MIN);
  assert.ok(pourSeconds(8) >= POUR_MIN && pourSeconds(8) < 1);
  assert.ok(pourSeconds(20) < pourSeconds(100) && pourSeconds(100) < pourSeconds(300), 'longer pours longer');
  assert.equal(pourSeconds(POUR_FULL), POUR_CAP);
  assert.equal(pourSeconds(50_000), POUR_CAP, 'a long message never pours for long');
  assert.equal(pourSeconds(undefined), POUR_MIN);
  assert.ok(pourDensity(5) < pourDensity(500) && pourDensity(1e6) === 1);
  assert.ok(pourSeconds(80) + .4 <= 1.8, 'a typical message, fade included, is about half of the old 3.3 s');
});

test('a district added mid-turn gets one brief top-up, never more than the minimum or the send\'s own pour', () => {
  const topped = new Set();
  assert.equal(topUpSeconds(2, 3, topped), POUR_MIN);
  assert.equal(topUpSeconds(2, 3, topped), 0, 'one per district per turn');
  assert.equal(topUpSeconds(.6, 4, topped), .6);
  assert.equal(topUpSeconds(.5, 5, topped), .5, 'never longer than the send');
  assert.equal(topUpSeconds(2, 6, new Set()), POUR_MIN, 'a new turn tops up again');
});

// protects: "have a flying machine that drops those token streams into the site... kinda like 3D printing" (owner, 12/13)
// fails_when: the drone hovers inside a building, higher than the trickle ever fell from, or behind the menu
test('the builder drone hovers just clear of its building, never past the sky the trickle fell from, and under the menu', () => {
  const at = o => hoverOf({ work: 400, top: 20, e: 100, h: 30, ...o });
  assert.equal(at({}), .6, 'a low building: a fair drop still');
  assert.ok(Math.abs(at({ top: 50 }) - .85) < 1e-9, 'a taller one: over its top');
  assert.equal(at({ top: 200 }), SKY);
  assert.equal(at({ top: Infinity }), SKY, 'a drawn sprite, its top not known');
  assert.ok(Math.abs(at({ work: 167, top: 50 }) - .7) < 1e-9, 'near the room\'s top: lower, clear of the menu');
  assert.equal(at({ work: 60 }), .33, 'never down on the work');
});

// protects: "make it move around a little bit so the token streams drop around the building like 'printing' the building" (owner, 12/13)
// fails_when: the pass jumps at a turn, its easing differs from the stylesheet's (tokens would leave beside the nozzle), two
//   plots' drones are in step, or the pass leaves the building, a wide complex's part being worked on, or the lot's staked ground
test('the drone\'s pass: over and back, easing at the turns, each plot\'s on its own clock', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} is not ${b}`);
  for (const [phase, at] of [[0, 0], [.25, .5], [.5, 1], [.75, .5], [1, 0], [3.5, 1]]) near(nozzleAt(phase), at);
  for (const p of [.05, .2, .4]) near(nozzleAt(p), nozzleAt(1 - p));
  assert.ok(nozzleAt(.02) < .01 && nozzleAt(.27) - nozzleAt(.25) > .05, 'slow at a turn, quicker in the middle');
  const css = readFileSync(new URL('../docs/mocks/mock.css', import.meta.url), 'utf8');
  const ease = css.match(/animation: drone-pass [^;]*cubic-bezier\(([^)]+)\)/)[1].split(',').map(Number);
  assert.deepEqual(ease, PASS_EASE, 'the stylesheet moves it as the tokens are laid out');
  const times = Array.from({ length: 8 }, (_, i) => passTime(i));
  assert.equal(new Set(times.map(t => t.period.toFixed(2))).size, 8);
  assert.ok(times.every(t => t.period > 8 && t.period < 11 && t.start >= 0 && t.start < t.period), 'several seconds a pass');
});

test('the pass covers the building its work is on: never past it, a part of a wide complex, the staked ground of a bare lot', () => {
  const roof = (l, r) => Array.from({ length: 100 }, (_, x) => (x >= l && x <= r ? 50 : null)), inside = ([a, b], l, r) => a >= l && b <= r && b > a;
  const one = passOf({ hot: 46, u: 1, roof: roof(25, 70) });
  assert.ok(inside(one, 25, 70) && one[1] - one[0] > 30, `${one}: most of a single building`);
  const wide = passOf({ hot: 47, span: [3, 90], u: .3, roof: roof(5, 95) });
  assert.ok(inside(wide, 35, 59), `${wide}: a building's width about the work`);
  assert.ok(inside(passOf({ hot: 46, span: [38, 58], u: 1, roof: roof(10, 95) }), 38, 58), 'within its span');
  assert.ok(inside(passOf({ hot: 49, u: 1, roof: roof(0, 99), flat: true }), 24, 76), 'a lot: inside its stakes');
  assert.ok(inside(passOf({ hot: 49, u: 1, roof: roof(42, 99), flat: true }), 42, 76), 'and off what a nearer site covers of it');
  assert.ok(inside(passOf({ hot: 49, u: 1, roof: null }), 40, 58), 'a roofline not known: close to the work');
});

test('a roofline is read off the painted frame: where it is not the bare ground, thin masts and narrow dips passed over', () => {
  const W = 40, H = 50, paint = rects => { const px = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) px.set([60, 90, 100, 255], i * 4); for (const [x0, x1, y0, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([190, 170, 200, 255], (y * W + x) * 4); return px; };
  const roof = rooflineOf(paint([[10, 18, 20, 45], [20, 30, 30, 45], [13, 14, 5, 20]]), paint([]), W, H);
  assert.equal(roof.length, W);
  assert.ok(roof[5] === null && roof[35] === null, 'bare ground: nothing');
  assert.equal(roof[13], 40, 'the roof under the mast');
  assert.equal(roof[25], 60);
  assert.equal(roof[19], 60, 'a narrow dip takes its lower side');
  // a cut-out sheet: a bare lot's plate where the building is not, a faint shadow at its foot, both see-through in the frame
  const cut = rects => { const px = new Uint8ClampedArray(W * H * 4); for (const [x0, x1, y0, y1, a] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([190, 170, 200, a], (y * W + x) * 4); return px; };
  const over = rooflineOf(cut([[10, 18, 20, 45, 255], [8, 22, 45, 48, 100]]), cut([[5, 35, 35, 45, 255]]), W, H);
  assert.ok(over[25] === null && over[32] === null, 'the lot\'s plate gone from under it: no roof there');
  assert.equal(over[13], 40, 'the building still');
});
