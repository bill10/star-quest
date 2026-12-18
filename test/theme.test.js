// The theme and the accent (server/theme.js, public/accent.js, docs/themes.md): a theme is a folder with a theme.json (two
// built in, the user's in <config dir>/themes), the accent any colour or one of six presets, both kept in config.json's
// theme and accent for every device. Read and saved on a throwaway config dir; the server's GET /theme.js, /themes.json,
// /themes/<id>/<file> and the socket's theme-set / theme-state; and in a real page (headless Chrome, test/chrome.js),
// Settings' pick changing Home open beside it, and a user theme drawn end to end. No Claude usage.
// protects: Settings → Theme and Accent, saved on the server, every open page following; a config.json with no theme or
//   accent (every install before them), or with an old name ("library", "space", "blue"), still starts and looks as it did; a theme
//   folder dropped in the themes folder shows with no restart, and a broken one is skipped with its reason, never a broken page
// fails_when: the pick isn't saved, another page keeps the old art or colour, an old config.json crashes or loses its other
//   keys, a bad manifest breaks a page or a file outside a theme's folder is served
// seam=config dir (a temp one)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { accentOf, characterSvg, currentTheme, listThemes, migrateThemeId, readAccent, readTheme, saveAccent, saveTheme, themeFile, themeScript } from '../server/theme.js';
import { PRESETS } from '../public/accent.js';
import { startServer } from '../server/index.js';
import { connect } from '../public/billion.js';
import { NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const tmp = () => mkdtempSync(join(tmpdir(), 'sq-theme-'));
const cfgOf = dir => JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
const BUILT = new URL('../themes/', import.meta.url).pathname;
// A 1×1 PNG, for a user theme's background and character
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// A user theme folder in dir/themes/<id>: files { name: contents }, and its theme.json (an object, or a string as written)
function userTheme(dir, id, manifest, files = { 'bg.png': PNG, 'me.png': PNG }) {
  const at = join(dir, 'themes', id);
  mkdirSync(at, { recursive: true });
  for (const [n, b] of Object.entries(files)) { mkdirSync(join(at, n, '..'), { recursive: true }); writeFileSync(join(at, n), b); }
  if (manifest !== undefined) writeFileSync(join(at, 'theme.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  return at;
}
const MINIMAL = { name: 'Dunes', background: 'bg.png', character: { poses: { idle: 'me.png' } } };

test('the two built-in themes are folders with a manifest: Star Quest and Space, each with its art, its Vega in four poses and today\'s placement', () => {
  const { themes, skipped } = listThemes('/nonexistent/sq-config');
  assert.deepEqual(skipped, []);
  assert.deepEqual(themes.map(t => [t.id, t.name, t.builtin]), [['star-quest', 'Star Quest', true], ['space', 'Space', true]]);
  const [sq, space] = themes;
  assert.match(sq.background, /^\/themes\/star-quest\/ship\.svg\?v=\d+$/);
  assert.match(space.background, /^\/themes\/space\/ship\.svg\?v=\d+$/);
  assert.equal(readFileSync(join(BUILT, 'star-quest/ship.svg'), 'utf8'), readFileSync(join(BUILT, 'space/ship.svg'), 'utf8'), 'the same bridge window');
  for (const t of [sq, space]) { assert.equal(t.veil, '7 8 18'); assert.equal(t.menuVeil, 0.38); }
  // Home's scene on a desktop: Star Quest's colony, its landing pad in the middle of it; Space keeps its window
  assert.match(sq.scene.src, /^\/themes\/star-quest\/planet\.webp\?v=\d+$/);
  assert.deepEqual(sq.scene.pad, [50.1, 48.4]);
  // the room's crop keeps the art's left: the city's site (plot 1) shows whole, the open lot at the far right is what crops;
  // not so far left that the yard's lot (plot 3) crops on a narrow desktop window (1024px)
  assert.ok(sq.scene.focus[0] >= 20 && sq.scene.focus[0] <= 35);
  // owner 12/8: "the pad stays where it is, but it will be close to the bottom instead of center": the art drawn a tenth larger,
  // its top on the room's, so the pad shows just over a long reply's box and the colony fills the room above it; on a window
  // wider than the art, the crop keeps the pad's own height (focus y at the pad's)
  assert.ok(sq.scene.zoom >= 1.05 && sq.scene.zoom <= 1.2, `the art a little larger than the room (${sq.scene.zoom})`);
  assert.ok(Math.abs(sq.scene.focus[1] - sq.scene.pad[1]) < 1);
  // and the plots its districts are built on (public/colony.js), on the art's open ground
  assert.ok(sq.scene.plots.length >= 6, 'room for six projects at least');
  assert.ok(sq.scene.plots.every(([x, y]) => x > 5 && x < 95 && y > 25 && y < 70));
  // each plot is a building painted in the art (owner 12/8: "why not just use the site already there?"): a sheet of its five
  // stages beside the planet, its frame's width, and per stage where its work and its top are
  assert.equal(sq.scene.sites.length, sq.scene.plots.length);
  for (const site of sq.scene.sites) {
    assert.match(site.sheet, /^\/themes\/star-quest\/sites\/[a-z]+\.webp\?v=\d+$/);
    assert.ok(site.w > 3 && site.w <= 40, `a site's size in the art (${site.w}%)`);
    assert.equal(site.stages.length, 5);
    assert.ok(site.stages.every(st => st.hot.length === 2 && st.top >= 0 && st.top < 90 && Array.isArray(st.lights)));
  }
  // owner 12/8: "3 projects are squeezed into one site... There is already three sites on the ground - they are not used": the
  // first three plots are the art's three painted sites, one project each, the busiest on the city, then the central base behind
  // the landing pad, then the construction yard, each sheet the whole site, hovered anywhere on it
  assert.deepEqual(sq.scene.sites.slice(0, 3).map(s => s.sheet.match(/sites\/([a-z]+)\.webp/)[1]), ['city', 'base', 'yard']);
  const [cityX, baseX, yardX] = sq.scene.plots.slice(0, 3).map(([x]) => x);
  assert.ok(cityX < 30 && baseX > 40 && baseX < 55 && yardX > 62 && yardX < 80, 'left to right as painted');
  assert.ok(sq.scene.sites.slice(0, 3).every(s => s.w > 15 && s.span && s.span[1] - s.span[0] > 70), 'each a whole complex, hovered anywhere on it');
  // the landing pad is no project's (owner 12/8: the base "sits right against the pad, which make it look like the pad is part
  // of" it): every stage of the base stands back from it, its foot (what is built ends there) above the pad's back rim with open
  // ground between, the pad in front of the base, at the art's centre
  const [px, py] = sq.scene.pad, PAD_DEPTH = 3.5; // the pad's back rim, in percent of the art's height above its middle
  assert.ok(Math.abs(px - 50) < 2, 'the pad at the centre');
  sq.scene.sites[1].stages.forEach((st, k) => {
    const [, y] = st.at ?? sq.scene.plots[1], frameH = st.w * 1.25 * 1672 / 941, foot = y - frameH * (90 - (st.foot ?? 96)) / 100;
    assert.ok(foot < py - PAD_DEPTH - .5, `the base's stage ${k} ends at ${foot.toFixed(2)}%, behind the pad's back rim (${(py - PAD_DEPTH).toFixed(2)}%)`);
  });
  // owner 12/8: "New sites should appear above the pad, so it is more likely to be visible" (the box covers what is in front of
  // it): every site starts behind the pad, its first stage's ground point (a painted site's lot, else the plot) above the pad's
  // back rim, higher on the screen than the pad
  sq.scene.sites.forEach((s, i) => {
    const [, y] = s.stages[0].at ?? sq.scene.plots[i];
    assert.ok(y < py - PAD_DEPTH, `plot ${i + 1} starts at ${y}%, behind the pad's back rim (${(py - PAD_DEPTH).toFixed(2)}%)`);
  });
  sq.scene.plots.slice(3).forEach(([, y], i) => assert.ok(y < py - PAD_DEPTH, `open plot ${i + 4} (${y}%) behind the pad`));
  // a fresh colony's lots all one size, give or take depth: a raster site is drawn at its own w wherever it stands, so each
  // first stage's w follows its depth as the painted sites' lots do (6.6% of the art wide at the city's, 38.5% down)
  sq.scene.sites.forEach((s, i) => {
    const [, y] = s.stages[0].at ?? sq.scene.plots[i], w = s.stages[0].w ?? s.w, want = 6.6 + (y - 38.5) * .135;
    assert.ok(Math.abs(w - want) / want < .15, `plot ${i + 1}'s lot ${w}% wide at ${y}% down, as a lot there (${want.toFixed(2)}%)`);
  });
  // every plot on its own ground: well apart from each other (a tenth of the art's width at least), none inside another's site
  const ASPECT = 941 / 1672; // planet.webp's height over its width
  const frame = (i, [x, y] = sq.scene.plots[i], s = sq.scene.sites[i]) => {
    const w = s.w, h = w * 1.25 / ASPECT, [l, r] = s.span ?? [18, 82];
    return { left: x - w / 2 + w * l / 100, right: x - w / 2 + w * r / 100, top: y - h * .9 + h * Math.min(...s.stages.map(st => st.top)) / 100, bottom: y + h * .1 };
  };
  sq.scene.plots.forEach(([x, y], i) => sq.scene.plots.forEach(([x2, y2], j) => {
    if (j <= i) return;
    const d = Math.hypot((x2 - x) / 100, (y2 - y) / 100 * ASPECT);
    assert.ok(d >= .1, `plots ${i} and ${j} ${d.toFixed(3)} of the art's width apart`);
    for (const [a, b, [px, py]] of [[i, j, [x2, y2]], [j, i, [x, y]]]) {
      const f = frame(a);
      assert.ok(!(px > f.left && px < f.right && py > f.top && py < f.bottom - (f.bottom - f.top) * .04), `plot ${b} stands outside plot ${a}'s site`);
    }
  }));
  // its roads, where the rovers drive: the lit road along the colony, and a loop out over the near field
  assert.equal(sq.scene.paths.length, 2);
  assert.deepEqual(sq.scene.paths[1][0], sq.scene.paths[1].at(-1), 'the second is a loop');
  // and no rover drives over what is painted there: sampled every half percent along each road, the rover's sprite (2.1% of the
  // art wide at its depth, 4:5 tall, its ground 80% down it, public/colony.js) never overlaps an object it is not in front of
  // (its ground at least half a percent nearer than the object's). The objects by the pad, read off planet.webp:
  // [left, right, top, ground] in percent of the art
  const PAINTED = {
    'crate stack': [42.5, 45.6, 48.3, 53], 'crate and plants left of the stack': [38.4, 42.3, 51.7, 54.6], 'crate behind the road': [36.2, 37.3, 47.7, 49.6],
    'plant before the stack': [42, 44, 53.8, 55.2], 'box before the pad': [45.3, 46.8, 52.2, 54.4], 'rock and plants before the pad': [46, 49.8, 53.6, 56.2],
    'landing pad': [46, 55, 45, 53], 'box right of the pad': [54.9, 57, 51.4, 53.8], 'rock left of the field': [38.1, 39.6, 55.4, 56.5],
    'plant on the field': [52.2, 54.6, 59.2, 61], 'rocks on the field': [57, 66, 60, 63.7], 'rock by the right road': [64.6, 67, 52.5, 54.1],
    'rock under the tree': [72.4, 76, 53.6, 55.7], 'tree by the right road': [75, 78, 50.9, 54.9], 'plant by the tree': [77.9, 78.7, 53.3, 54.6],
    'rocks right of the field': [80, 85, 58.9, 61], 'teal plant far right': [63.2, 66.8, 70.9, 73.3], 'rocks lower right': [66.2, 68.9, 67.7, 68.8],
  };
  // and every plot's site grown (its frame at its widest stage, its ground the plot's): a rover behind one is never drawn over it
  sq.scene.plots.forEach((at, i) => { const f = frame(i); PAINTED[`site on plot ${i}`] = [f.left, f.right, f.top, at[1]]; });
  const depth = y => Math.min(1.05, Math.max(.55, .55 + (y - 28) / 32 * .45));
  sq.scene.paths.forEach((road, i) => road.slice(1).forEach(([bx, by], j) => {
    const [ax, ay] = road[j], n = Math.ceil(Math.hypot(bx - ax, by - ay) / .5);
    for (let k = 0; k <= n; k++) {
      const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n, w = 2.1 * depth(y), h = w * .8 / ASPECT;
      for (const [name, [l, r, t, g]] of Object.entries(PAINTED)) {
        const over = x + w / 2 > l && x - w / 2 < r && y + h * .2 > t && y - h * .8 < g;
        assert.ok(!over || y >= g + .5, `road ${i} at [${x.toFixed(1)}, ${y.toFixed(1)}] drives over the ${name}`);
      }
    }
  }));
  // and the sprites painted with it for what moves on it: the rover's five views and the worker's eight poses (public/colony.js)
  assert.match(sq.scene.sprites.rover, /^\/themes\/star-quest\/rover\.webp\?v=\d+$/);
  assert.match(sq.scene.sprites.worker, /^\/themes\/star-quest\/worker\.webp\?v=\d+$/);
  assert.match(sq.scene.sprites.drone, /^\/themes\/star-quest\/drone\.webp\?v=\d+$/); // and the builder drone
  assert.equal(space.scene, null);
  // the small avatar beside the box on a desktop: each drawn so its head and shoulders fill the frame
  assert.deepEqual([sq, space].map(t => [t.vars['--t-av-h'], t.vars['--t-av-y']]), [['18rem', '-2.2rem'], ['18rem', '-1rem']]);
  for (const [t, file] of [[sq, 'vega.svg'], [space, 'billion.svg']]) {
    assert.deepEqual(Object.entries(t.poses).map(([k, p]) => [k, p.src.replace(/\?.*/, ''), p.frag, p.svg, p.video]),
      [['idle', `/themes/${t.id}/${file}`, '', true, false], ['talk', `/themes/${t.id}/${file}`, '#talk', true, false], ['work', `/themes/${t.id}/${file}`, '#work', true, false], ['listen', `/themes/${t.id}/${file}`, '#listen', true, false]]);
    // where Vega stands: the values mock.css had before themes were data
    const { '--t-av-h': _h, '--t-av-y': _y, ...vars } = t.vars;
    assert.deepEqual(vars, { '--t-desk-h': '112svh', '--t-desk-x': '50%', '--t-desk-y': '7svh', '--t-aside-h': '92svh', '--t-aside-y': '11svh', '--t-phone-h': '80svh', '--t-phone-x': '50%', '--t-phone-y': '2.5rem', '--t-voice-h': '118svh', '--t-voice-y': '3svh' });
    assert.equal(t.accent, '#c4ccd6', 'Space grey, the default every install had');
  }
  assert.match(sq.alt, /hologram/);
  assert.deepEqual(themes.map(t => t.motion), ['none', 'none'], 'the built-ins move as their SVG draws them, nothing added');
  assert.match(space.alt, /steward/);
  assert.doesNotMatch(space.alt, /green|citron/, 'recoloured: its words too');
  assert.equal(sq.thumbnail, null, 'derived from the art and the character');
  // the static mocks keep naming the files where they were
  assert.equal(readFileSync(new URL('../docs/mocks/billion.svg', import.meta.url), 'utf8'), readFileSync(join(BUILT, 'space/billion.svg'), 'utf8'));
  assert.equal(readFileSync(new URL('../docs/mocks/vega.svg', import.meta.url), 'utf8'), readFileSync(join(BUILT, 'star-quest/vega.svg'), 'utf8'));
  assert.equal(readFileSync(new URL('../docs/mocks/ship.svg', import.meta.url), 'utf8'), readFileSync(join(BUILT, 'space/ship.svg'), 'utf8'));
});

test('a manifest is checked: a broken one is skipped with its reason, a missing pose falls back to idle', () => {
  const dir = tmp();
  try {
    // the least a theme needs: a name, a background and the idle pose. Every other pose is the idle one
    userTheme(dir, 'dunes', MINIMAL);
    let { themes, skipped } = listThemes(dir);
    assert.deepEqual(skipped, []);
    const dunes = themes.find(t => t.id === 'dunes');
    assert.equal(dunes.builtin, false);
    assert.deepEqual(Object.values(dunes.poses).map(p => [p.src.replace(/\?.*/, ''), p.frag, p.svg]), Array(4).fill(['/themes/dunes/me.png', '', false]));
    assert.equal(dunes.alt, 'Vega');
    assert.equal(dunes.accent, 'grey');
    assert.deepEqual(dunes.vars, {}, 'no placement: mock.css\'s own');
    assert.equal(dunes.scene, null, 'no scene: Home shows the background');
    assert.equal(dunes.veil, '20 17 14');
    assert.equal(dunes.motion, 'none', 'still unless the theme asks');
    // a talk pose of its own, a video for work, a thumbnail, a placement and an accent
    userTheme(dir, 'full', { name: 'Full', background: { file: 'art/bg.webp', veil: '#000010', menuVeil: 0.5 }, accent: '#123', thumbnail: 'bg.png',
      character: { alt: 'A fox', poses: { idle: 'me.png', talk: 'talk.apng', work: 'work.webm' }, motion: 'portrait', placement: { desktop: { height: '90svh', x: '40%' }, phone: { y: '-1rem' }, avatar: { height: '14rem', y: '4px' } } },
      scene: { file: 'art/bg.webp', pad: [40, 60.5], plots: [[20, 50], [70.5, 55]], sites: [{ sheet: 'art/hut.png', w: 6, stages: Array.from({ length: 5 }, (_, i) => ({ hot: [50, 60], top: 40 - i, lights: [[30, 70]], beacon: i > 2 ? [50, 41] : null })) }] } },
    { 'art/bg.webp': PNG, 'art/hut.png': PNG, 'bg.png': PNG, 'me.png': PNG, 'talk.apng': PNG, 'work.webm': PNG });
    const full = listThemes(dir).themes.find(t => t.id === 'full');
    assert.match(full.background, /^\/themes\/full\/art\/bg\.webp\?v=/);
    assert.equal(full.veil, '0 0 16'); assert.equal(full.menuVeil, 0.5);
    assert.equal(full.accent, '#112233');
    assert.equal(full.motion, 'portrait');
    assert.match(full.thumbnail, /^\/themes\/full\/bg\.png/);
    assert.deepEqual(Object.values(full.poses).map(p => [p.src.replace(/\?.*/, ''), p.video]), [['/themes/full/me.png', false], ['/themes/full/talk.apng', false], ['/themes/full/work.webm', true], ['/themes/full/me.png', false]]);
    assert.deepEqual(full.vars, { '--t-desk-h': '90svh', '--t-desk-x': '40%', '--t-phone-y': '-1rem', '--t-av-h': '14rem', '--t-av-y': '4px' });
    assert.match(full.scene.src, /^\/themes\/full\/art\/bg\.webp\?v=/);
    assert.equal(full.scene.veil, '0 0 16', 'a scene carries its theme\'s tint');
    assert.deepEqual(full.scene.pad, [40, 60.5]);
    assert.deepEqual(full.scene.plots, [[20, 50], [70.5, 55]]);
    assert.match(full.scene.sites[0].sheet, /^\/themes\/full\/art\/hut\.png\?v=/, 'a plot\'s building, served from the theme');
    assert.deepEqual(full.scene.sites[0].stages[4], { hot: [50, 60], top: 36, lights: [[30, 70]], beacon: [50, 41], sheet: full.scene.sites[0].sheet, frame: 4, w: 6, span: null }, 'each stage with its sheet, frame and size filled in');
    assert.equal(listThemes(dir).themes.find(t => t.id === 'dunes').scene, null);
    assert.ok(!Object.keys(full.vars).some(k => ['--t-av-w', '--t-av-fh', '--t-av-b'].includes(k)), 'no frame size: the small frame, as it always was');
    // a big figure on Home: the frame's own size, and the figure placed by its bottom (its top then auto, so it isn't stretched)
    userTheme(dir, 'tall', { ...MINIMAL, name: 'Tall', character: { poses: { idle: 'me.png' }, placement: { avatar: { frameWidth: '40vw', frameHeight: '100svh', height: '100%', bottom: '-2rem' } } } });
    assert.deepEqual(listThemes(dir).themes.find(t => t.id === 'tall').vars, { '--t-av-w': '40vw', '--t-av-fh': '100svh', '--t-av-h': '100%', '--t-av-b': '-2rem', '--t-av-y': 'auto' });
    rmSync(join(dir, 'themes', 'tall'), { recursive: true });

    // each broken folder is skipped, with the reason in words; the good ones stay
    const bad = {
      'no-json': [undefined, /no theme\.json/],
      'not-json': ['{ "name": ', /not valid JSON/],
      'no-name': [{ ...MINIMAL, name: '' }, /name: a display name/],
      'no-bg': [{ ...MINIMAL, background: 'sky.png' }, /background: sky\.png is not in the folder/],
      'bg-kind': [{ ...MINIMAL, background: 'notes.txt' }, /background: notes\.txt is a \.txt/],
      'escape': [{ ...MINIMAL, background: '../dunes/bg.png' }, /is not a file name in the theme's folder/],
      'abs': [{ ...MINIMAL, background: '/etc/hosts.png' }, /is not a file name/],
      'no-idle': [{ ...MINIMAL, character: { poses: { talk: 'me.png' } } }, /idle pose is needed/],
      'odd-pose': [{ ...MINIMAL, character: { poses: { idle: 'me.png', dance: 'me.png' } } }, /dance is not a pose/],
      'gone-pose': [{ ...MINIMAL, character: { poses: { idle: 'me.png', work: 'work.png' } } }, /character\.poses\.work: work\.png is not in the folder/],
      'bad-place': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, placement: { desktop: { height: '100px; background: red' } } } }, /a CSS length/],
      'bad-layout': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, placement: { tv: { height: '1px' } } } }, /tv is not a layout/],
      'aside-x': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, placement: { aside: { x: '10%' } } } }, /x is not set here/],
      'bad-veil': [{ ...MINIMAL, background: { file: 'bg.png', veil: 'navy' } }, /veil: a colour as a hex/],
      'bad-accent': [{ ...MINIMAL, accent: 'teal' }, /accent: a colour as a hex/],
      'gone-scene': [{ ...MINIMAL, scene: 'colony.png' }, /scene: colony\.png is not in the folder/],
      'svg-pad': [{ ...MINIMAL, scene: { file: 'art.svg', pad: [50, 50] } }, /scene: art\.svg is a \.svg/],
      'bad-pad': [{ ...MINIMAL, scene: { file: 'bg.png', pad: [50, 140] } }, /scene\.pad: \[x, y\]/],
      'bad-focus': [{ ...MINIMAL, scene: { file: 'bg.png', focus: [120, 5] } }, /scene\.focus: \[x, y\]/],
      'bad-zoom': [{ ...MINIMAL, scene: { file: 'bg.png', zoom: 2 } }, /scene\.zoom: a number from 1 to 1\.5/],
      'bad-plot': [{ ...MINIMAL, scene: { file: 'bg.png', plots: [[50, 50], [-1, 20]] } }, /scene\.plots: a list of 1 to 8/],
      'bad-path': [{ ...MINIMAL, scene: { file: 'bg.png', paths: [[[50, 50]]] } }, /scene\.paths: up to 4 lines/],
      'odd-sprite': [{ ...MINIMAL, scene: { file: 'bg.png', sprites: { ship: 'bg.png' } } }, /scene\.sprites: an object of rover, worker/],
      'svg-sprite': [{ ...MINIMAL, scene: { file: 'bg.png', sprites: { rover: 'car.svg' } } }, /scene\.sprites\.rover: car\.svg is a \.svg/],
      'gone-sprite': [{ ...MINIMAL, scene: { file: 'bg.png', sprites: { worker: 'crew.png' } } }, /scene\.sprites\.worker: crew\.png is not in the folder/],
      'many-plots': [{ ...MINIMAL, scene: { file: 'bg.png', plots: Array.from({ length: 9 }, () => [50, 50]) } }, /scene\.plots: a list of 1 to 8/],
      'bad-site': [{ ...MINIMAL, scene: { file: 'bg.png', plots: [[50, 50]], sites: [{ sheet: 'bg.png', w: 6, stages: [{ hot: [50, 50], top: 10 }] }] } }, /scene\.sites: up to one per plot/],
      'bad-stage-w': [{ ...MINIMAL, scene: { file: 'bg.png', plots: [[50, 50]], sites: [{ sheet: 'bg.png', w: 6, stages: Array.from({ length: 5 }, (_, i) => ({ hot: [50, 50], top: 10, ...(i ? {} : { w: 80, frame: 7 }) })) }] } }, /scene\.sites: up to one per plot/],
      'gone-site': [{ ...MINIMAL, scene: { file: 'bg.png', plots: [[50, 50]], sites: [{ sheet: 'hut.png', w: 6, stages: Array.from({ length: 5 }, () => ({ hot: [50, 50], top: 10 })) }] } }, /scene\.sites\[0\]\.sheet: hut\.png is not in the folder/],
      'svg-plots': [{ ...MINIMAL, scene: { file: 'art.svg', plots: [[50, 50]] } }, /scene: art\.svg is a \.svg/],
      'bad-avatar': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, placement: { avatar: { x: '10%' } } } }, /x is not set here/],
      'avatar-y-and-bottom': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, placement: { avatar: { y: '1rem', bottom: '0px' } } } }, /y places the figure by its top, bottom by its bottom; give one of them/],
      'avatar-negative-frame': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, placement: { avatar: { frameWidth: '-4rem' } } } }, /placement\.avatar\.frameWidth: a size, not below 0/],
      'avatar-frame-words': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, placement: { avatar: { frameHeight: 'tall' } } } }, /placement\.avatar\.frameHeight: a CSS length/],
      'bad-motion': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, motion: 'dance' } }, /character\.motion: "dance" is not a motion; it is one of portrait, alive, none/],
      'Upper': [MINIMAL, /lower-case letters/],
      'space': [MINIMAL, /a built-in theme is already called space/],
      'star-quest': [MINIMAL, /a built-in theme is already called star-quest/],
    };
    for (const [id, [m]] of Object.entries(bad)) userTheme(dir, id, m, { 'bg.png': PNG, 'me.png': PNG, 'notes.txt': 'x' });
    symlinkSync('/etc/hosts', join(dir, 'themes', 'dunes', 'hosts.png'));
    userTheme(dir, 'link', { ...MINIMAL, background: 'hosts.png' }, {});
    symlinkSync('/etc/hosts', join(dir, 'themes', 'link', 'hosts.png'));
    ({ themes, skipped } = listThemes(dir));
    assert.deepEqual(themes.map(t => t.id), ['star-quest', 'space', 'dunes', 'full']);
    for (const [id, [, why]] of Object.entries(bad)) {
      const s = skipped.find(k => k.id === id);
      assert.ok(s, `${id} skipped`);
      assert.match(s.error, why, id);
      assert.equal(s.where, 'your themes folder');
    }
    assert.match(skipped.find(k => k.id === 'link').error, /points outside the theme's folder/);
    // the server only hands out files a good theme's manifest names
    assert.ok(themeFile(dir, 'dunes', 'bg.png'));
    assert.equal(themeFile(dir, 'dunes', 'hosts.png'), null, 'in the folder, but not named');
    assert.equal(themeFile(dir, 'dunes', 'theme.json'), null);
    assert.equal(themeFile(dir, 'dunes', '../full/bg.png'), null);
    assert.equal(themeFile(dir, 'no-bg', 'me.png'), null, 'a skipped theme serves nothing');
    assert.equal(themeFile(dir, 'space', 'billion.svg').rim, true, 'an SVG pose takes the accent');
    assert.equal(themeFile(dir, 'space', 'ship.svg').rim, false, 'the art does not');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a theme sets desktop Home too: Star Quest brings its planet and colony, Space and a theme with no scene show their own background', () => {
  const dir = tmp();
  try {
    const sq = currentTheme(dir);
    assert.equal(sq.id, 'star-quest', 'the default');
    assert.match(sq.scene.src, /^\/themes\/star-quest\/planet\.webp\?v=\d+$/);
    saveTheme(dir, 'space');
    const space = currentTheme(dir);
    assert.equal(space.id, 'space');
    assert.equal(space.scene, null, 'no planet lent: the ship\'s window on desktop Home, and no colony');
    assert.match(space.background, /^\/themes\/space\/ship\.svg/);
    assert.match(space.poses.idle.src, /^\/themes\/space\/billion\.svg/);
    assert.doesNotMatch(themeScript(space, readAccent(dir, space)), /planet\.webp/);
    // a user theme with no scene: its own background; one that brings its own scene: that
    userTheme(dir, 'dunes', MINIMAL);
    saveTheme(dir, 'dunes');
    assert.equal(currentTheme(dir).scene, null);
    userTheme(dir, 'oasis', { ...MINIMAL, name: 'Oasis', scene: { file: 'bg.png', pad: [40, 50], plots: [[20, 50]] } });
    saveTheme(dir, 'oasis');
    assert.match(currentTheme(dir).scene.src, /^\/themes\/oasis\/bg\.png/);
    assert.deepEqual(currentTheme(dir).scene.plots, [[20, 50]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the theme ids renamed: an older config.json\'s "space" is Star Quest and its "library" the new Space, rewritten once, and a later pick of Space stays Space; a rollback\'s save is read in the old names', () => {
  const dir = tmp();
  try {
    const write = cfg => writeFileSync(join(dir, 'config.json'), JSON.stringify(cfg));
    // read before any rewrite: already the new names
    write({ bulletinTimes: ['08:30'], theme: 'space' });
    assert.equal(currentTheme(dir).id, 'star-quest', 'people who saw the planet keep it');
    write({ theme: 'library' });
    assert.equal(currentTheme(dir).id, 'space', 'the steward keeps his name and character, in grey');
    // the server's start rewrites it, beside the other keys, and says what it did
    write({ bulletinTimes: ['08:30'], theme: 'space', accent: 'orange' });
    assert.deepEqual(migrateThemeId(dir), { from: 'space', to: 'star-quest' });
    assert.deepEqual(cfgOf(dir), { bulletinTimes: ['08:30'], theme: 'star-quest', accent: 'orange', themeIdsFor: 'star-quest' });
    assert.equal(migrateThemeId(dir), null, 'idempotent: a second start changes nothing');
    assert.deepEqual(cfgOf(dir), { bulletinTimes: ['08:30'], theme: 'star-quest', accent: 'orange', themeIdsFor: 'star-quest' });
    write({ theme: 'library' });
    assert.deepEqual(migrateThemeId(dir), { from: 'library', to: 'space' });
    assert.equal(currentTheme(dir).id, 'space');
    assert.equal(migrateThemeId(dir), null);
    assert.equal(currentTheme(dir).id, 'space', 'never mapped again to star-quest');
    // a user theme's name, or none, is kept as it is
    write({ theme: 'dunes' });
    assert.deepEqual(migrateThemeId(dir), { from: 'dunes', to: 'dunes' });
    assert.deepEqual(cfgOf(dir), { theme: 'dunes', themeIdsFor: 'dunes' });
    for (const theme of [['library'], 'toString', '__proto__']) { write({ theme }); assert.equal(currentTheme(dir).id, 'star-quest', String(theme)); }
    write({ bulletinTimes: [] });
    assert.equal(migrateThemeId(dir), null);
    assert.deepEqual(cfgOf(dir), { bulletinTimes: [] }, 'no theme: nothing written');
    // a pick in Settings is written in the new names, so it is never mapped
    assert.deepEqual(saveTheme(dir, 'space'), { theme: 'space' });
    assert.deepEqual(cfgOf(dir), { bulletinTimes: [], theme: 'space', themeIdsFor: 'space' });
    assert.equal(migrateThemeId(dir), null);
    assert.equal(currentTheme(dir).id, 'space');
    // rolled back to an older build, which saves "space" meaning the planet and keeps the key: the old names again
    write({ theme: 'space', themeIdsFor: 'star-quest' });
    assert.equal(currentTheme(dir).id, 'star-quest');
    assert.deepEqual(migrateThemeId(dir), { from: 'space', to: 'star-quest' });
    write({ theme: 'library', themeIdsFor: 'space' });
    assert.equal(currentTheme(dir).id, 'space');
    // a config.json that isn't JSON is never overwritten
    writeFileSync(join(dir, 'config.json'), '{ "theme": "space", ');
    assert.equal(migrateThemeId(dir), null);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), '{ "theme": "space", ');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the theme: star-quest when missing, unknown or broken; saved beside the other keys', () => {
  const dir = tmp();
  try {
    assert.equal(currentTheme(dir).id, 'star-quest', 'no config.json');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ bulletinTimes: ['08:30'], allowedOrigins: ['https://mac.tail.ts.net'] }));
    assert.equal(currentTheme(dir).id, 'star-quest', 'no theme key');
    for (const theme of ['ocean', 7, null, ['library'], '../space', 'toString', '__proto__']) { writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme, themeIdsFor: theme })); assert.equal(currentTheme(dir).id, 'star-quest', String(theme)); }
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ bulletinTimes: ['08:30'], theme: 'library', themeIdsFor: 'library' }));
    assert.equal(currentTheme(dir).id, 'star-quest', 'library, in the new names, is no theme');
    assert.deepEqual(saveTheme(dir, 'space'), { theme: 'space' });
    assert.deepEqual(cfgOf(dir), { bulletinTimes: ['08:30'], theme: 'space', themeIdsFor: 'space' });
    assert.match(saveTheme(dir, 'ocean').error, /no theme called "ocean": Star Quest, Space/);
    assert.equal(currentTheme(dir).id, 'space', 'a refused name changes nothing');
    // a user theme is a name like any other, while its folder is there and fine
    userTheme(dir, 'dunes', MINIMAL);
    assert.deepEqual(saveTheme(dir, 'dunes'), { theme: 'dunes' });
    assert.equal(currentTheme(dir).id, 'dunes');
    rmSync(join(dir, 'themes', 'dunes', 'me.png'));
    assert.equal(currentTheme(dir).id, 'star-quest', 'its folder broken: Star Quest, until it is fixed');
    assert.equal(cfgOf(dir).theme, 'dunes', 'and the choice is kept for then');
    // A config.json that isn't JSON is the user's to fix: read as star-quest, never overwritten
    writeFileSync(join(dir, 'config.json'), '{ "theme": "space", ');
    assert.equal(currentTheme(dir).id, 'star-quest');
    assert.match(saveTheme(dir, 'space').error, /is not a JSON object/);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), '{ "theme": "space", ');
    // GET /theme.js: the boot script, then its start with the theme and the accent; nothing in them closes a <script>
    const js = themeScript({ id: '</script>', name: '\u2028' }, { value: null, tokens: PRESETS.grey });
    assert.match(js, /window\.starQuestTheme = \{/);
    assert.ok(js.endsWith('starQuestTheme.start({"id":"\\u003c/script>","name":"\\u2028"}, {"value":null,"tokens":{"name":"Space grey","c":"#c4ccd6","hi":"#dde3ea","lo":"#a7b0bc","on":"#12151a"}});\n'));
    assert.equal(readTheme(join(BUILT, 'star-quest'), 'star-quest', true).theme.id, 'star-quest');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the accent: the theme\'s own when missing or unreadable; an old name is a preset still; any colour saved as a hex', () => {
  const dir = tmp();
  try {
    const space = currentTheme(dir);
    assert.deepEqual(readAccent(dir), { value: null, tokens: { c: '#c4ccd6', hi: '#dde3ea', lo: '#a7b0bc', on: '#12151a' } }, 'no config.json: Space grey, as before');
    for (const accent of ['green', 'toString', '__proto__', 7, null, ['blue'], '#12345']) assert.deepEqual(accentOf({ accent }, space).value, null, String(accent));
    assert.equal(accentOf({}, { accent: '#7fe0c4' }).tokens.c, '#7fe0c4', 'a theme\'s own accent');
    // every old name, as config.json had them, is its preset with its exact tokens
    for (const [name, p] of Object.entries(PRESETS)) assert.deepEqual(accentOf({ accent: name }, space), { value: name, tokens: { c: p.c, hi: p.hi, lo: p.lo, on: p.on } });
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'space', bulletinTimes: ['08:30'] }));
    assert.deepEqual(saveAccent(dir, 'blue'), { accent: 'blue' });
    assert.deepEqual(cfgOf(dir), { theme: 'space', bulletinTimes: ['08:30'], accent: 'blue' }, 'a preset is stored by its name, as an older build reads it');
    assert.deepEqual(saveAccent(dir, '#7FD6B4'), { accent: '#7fd6b4' });
    assert.equal(cfgOf(dir).accent, '#7fd6b4');
    assert.equal(readAccent(dir).tokens.c, '#7fd6b4');
    assert.deepEqual(saveAccent(dir, '#1e3a8a'), { accent: '#1e3a8a' });
    assert.equal(readAccent(dir).tokens.adjusted, true, 'too dark for the plates: lightened, and it says so');
    assert.match(saveAccent(dir, 'teal').error, /"teal" is not a colour/);
    assert.equal(cfgOf(dir).accent, '#1e3a8a', 'a refused value changes nothing');
    assert.deepEqual(saveAccent(dir, 'theme'), { accent: null });
    assert.deepEqual(cfgOf(dir), { theme: 'space', bulletinTimes: ['08:30'] }, 'the theme\'s own: the key goes');
    writeFileSync(join(dir, 'config.json'), '{ "accent": "rose", ');
    assert.equal(readAccent(dir).value, null);
    assert.match(saveAccent(dir, 'rose').error, /is not a JSON object/);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), '{ "accent": "rose", ');
    // An SVG Vega's rim light (coat and hair) takes the accent; the steward's sash keeps its silver
    const billion = join(BUILT, 'space/billion.svg'), vega = join(BUILT, 'star-quest/vega.svg');
    const svg = characterSvg(billion, 'violet');
    assert.equal(svg.match(/<use href="#(?:coat|hair)" fill="#b993ff"\/>/g).length, 2);
    assert.match(svg, /silver sash -->\s*<path [^>]*fill="#c4ccd6"/);
    // recoloured for Space: no bottle-green coat, no citron left; his skin, hair, glasses and ledger as they were
    assert.doesNotMatch(svg, /#(?:dbe64f|b4bf3a|a8b334|1d2925|3e5549|2a3a33|364a40|2f4138)/i);
    for (const keep of ['#c88a63', '#2a211c', '#f2ece4', '#57341f']) assert.ok(svg.includes(keep), keep);
    assert.doesNotMatch(svg, /bottle-green|citron/);
    assert.equal(characterSvg(billion, 'nope').match(/<use href="#(?:coat|hair)" fill="#c4ccd6"\/>/g).length, 2);
    assert.equal(characterSvg(billion, 'ff7096').match(/<use href="#(?:coat|hair)" fill="#ff7096"\/>/g).length, 2, 'a hex, without its #');
    assert.equal(characterSvg(billion, '#1e3a8a').match(/<use href="#(?:coat|hair)" fill="#839ce4"\/>/g).length, 2, 'a colour lightened for the plates is the rim it shows');
    assert.equal(readFileSync(billion, 'utf8').match(/<use href="#(?:coat|hair)" fill="#c4ccd6"\/>/g).length, 2, 'the file, as the static mocks show it, is in the default\'s rim');
    // The Space hologram: all of its light takes every accent, nothing is left in grey; its emitter's metal stays put
    assert.equal(readFileSync(vega, 'utf8').match(/<use href="#(?:coat|hair)" fill="#c4ccd6"\/>/g).length, 3);
    for (const [name, { c }] of Object.entries(PRESETS)) {
      const v = characterSvg(vega, name);
      assert.equal(v.match(new RegExp(`<use href="#(?:coat|hair)" fill="${c}"/>`, 'g')).length, 3, `all three light plates in ${name}`);
      if (name !== 'grey') assert.doesNotMatch(v, /#c4ccd6/, `no grey light left in ${name}`);
      assert.match(v, /fill="#232a3a"/, 'the emitter keeps its metal');
    }
    assert.doesNotMatch(readFileSync(vega, 'utf8'), /<rect x="\d+" y="\d+" width="[78]" height="[78]"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the server: boots on an old config.json, serves the theme to the pages, lists a theme folder added while it runs, and a theme-set reaches every socket', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ bulletinTimes: [], theme: 'library', accent: 'orange' })); // as an older build left it: the steward, now Space
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const open = () => connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } }) });
  const a = open(), b = open();
  const get = (path, cookie = app.cookie) => fetch(`http://127.0.0.1:${app.port}${path}`, { headers: cookie ? { cookie } : {} });
  try {
    assert.deepEqual(cfgOf(dir), { bulletinTimes: [], theme: 'space', accent: 'orange', themeIdsFor: 'space' }, 'renamed at the start, the other keys kept');
    const r = await get('/theme.js');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /javascript/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const js = await r.text();
    assert.match(js, /starQuestTheme\.start\(\{"id":"space",/);
    assert.match(js, /"scene":null/, 'Space\'s desktop Home is its own window, no planet');
    assert.match(js, /\{"value":"orange","tokens":\{"c":"#ff9b42"/);
    assert.equal((await get('/theme.js', null)).status, 401, 'behind the cookie like every page');
    assert.equal((await get('/themes/space/ship.svg', null)).status, 401);
    await until(() => a.state.theme === 'space' && b.state.look?.id === 'space' && a.state.accent?.value === 'orange');

    // the theme's files: its art as it is, its SVG Vega in config.json's accent or the page's
    const art = await get('/themes/space/ship.svg?v=1');
    assert.equal(art.status, 200);
    assert.match(art.headers.get('content-type'), /svg/);
    assert.equal(art.headers.get('cache-control'), 'no-cache');
    assert.equal(await art.text(), readFileSync(join(BUILT, 'space/ship.svg'), 'utf8'));
    assert.match(await (await get('/themes/space/billion.svg')).text(), /<use href="#coat" fill="#ff9b42"\/>/);
    assert.match(await (await get('/themes/space/billion.svg?accent=4fc3ff')).text(), /<use href="#hair" fill="#4fc3ff"\/>/);
    assert.equal((await (await get('/themes/star-quest/vega.svg?accent=violet')).text()).match(/<use href="#(?:coat|hair)" fill="#b993ff"\/>/g).length, 3);
    for (const p of ['/themes/space/theme.json', '/themes/space/nope.svg', '/themes/ocean/ship.svg', '/themes/space/..%2Fstar-quest%2Fvega.svg', '/themes/library/billion.svg']) assert.equal((await get(p)).status, 404, p);
    // the static mocks' old names still answer
    assert.match(await (await get('/billion.svg?accent=blue')).text(), /<use href="#hair" fill="#4fc3ff"\/>/);
    assert.equal((await (await get('/vega.svg')).text()).match(/<use href="#(?:coat|hair)" fill="#ff9b42"\/>/g).length, 3);

    // a theme folder dropped in while the server runs: listed on the next read, its files served, no restart
    let list = await (await get('/themes.json')).json();
    assert.deepEqual(list.themes.map(t => t.id), ['star-quest', 'space']);
    assert.equal(list.theme, 'space');
    assert.equal(list.folder, join(dir, 'themes'));
    userTheme(dir, 'dunes', { ...MINIMAL, accent: '#7fe0c4' });
    userTheme(dir, 'broken', { ...MINIMAL, background: 'gone.png' });
    list = await (await get('/themes.json')).json();
    assert.deepEqual(list.themes.map(t => t.id), ['star-quest', 'space', 'dunes']);
    assert.deepEqual(list.skipped, [{ id: 'broken', where: 'your themes folder', error: 'background: gone.png is not in the folder' }]);
    const png = await get(list.themes[2].poses.talk.src);
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    assert.equal(png.headers.get('content-security-policy'), 'sandbox', 'a user theme\'s file can\'t run as this origin');
    assert.deepEqual(Buffer.from(await png.arrayBuffer()), PNG);
    // the background replaced in the folder: the next read names it anew (its mtime), and serves the new bytes
    const before = list.themes[2].background;
    await new Promise(r => setTimeout(r, 20));
    writeFileSync(join(dir, 'themes', 'dunes', 'bg.png'), Buffer.concat([PNG, Buffer.from([0])]));
    const after = (await (await get('/themes.json')).json()).themes[2].background;
    assert.notEqual(after, before);
    assert.equal((await (await get(after)).arrayBuffer()).byteLength, PNG.length + 1);

    // picking it: every socket hears the theme, and the accent with it (none chosen would be the theme's own)
    assert.ok(a.setTheme('dunes'));
    await until(() => b.state.theme === 'dunes' && a.state.look?.name === 'Dunes');
    assert.deepEqual(cfgOf(dir), { bulletinTimes: [], theme: 'dunes', accent: 'orange', themeIdsFor: 'dunes' });
    assert.ok(b.setAccent('theme'));
    await until(() => a.state.accent?.value === null && a.state.accent.tokens.c === '#7fe0c4');
    assert.deepEqual(cfgOf(dir), { bulletinTimes: [], theme: 'dunes', themeIdsFor: 'dunes' });
    assert.ok(a.setTheme('star-quest'));
    await until(() => b.state.theme === 'star-quest' && b.state.accent?.tokens.c === '#c4ccd6');

    a.setTheme('ocean');
    await until(() => a.state.error?.id === 'theme');
    assert.match(a.state.error.text, /no theme called/);
    assert.equal(cfgOf(dir).theme, 'star-quest');

    assert.ok(b.setAccent('#4FC3FF'));
    await until(() => a.state.accent?.value === '#4fc3ff' && a.state.accent.tokens.c === '#4fc3ff');
    b.setAccent('green');
    await until(() => b.state.error?.id === 'accent');
    assert.match(b.state.error.text, /is not a colour/);
    assert.equal(cfgOf(dir).accent, '#4fc3ff');
  } finally {
    a.close(); b.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Settings → Theme: Star Quest with no config; picking Space changes Home open beside it to the ship\'s window, desktop Home included, and Star Quest brings the planet back', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = tmp();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const home = await chrome(), settings = await chrome();
  const art = '(getComputedStyle(document.querySelector(".room .set")).backgroundImage.match(/(\\w+)\\.(?:svg|webp)/) || [])[1]';
  // Vega's poses on Home (one <img> each, the pose in the fragment) and the look each shows, and the Settings thumbnails'
  const poses = '[...document.querySelectorAll(".portrait")].map(i => new URL(i.src).pathname + new URL(i.src).hash).join(" ")';
  const loaded = '[...document.querySelectorAll(".portrait")].every(i => i.complete && i.naturalWidth > 0)';
  const thumbs = '[...document.querySelectorAll(".thumb img")].map(i => new URL(i.src).pathname).join(" ")';
  try {
    await home.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    assert.equal(await home.evaluate('document.documentElement.dataset.themeArt'), 'star-quest');
    assert.equal(await home.evaluate(art), 'planet', 'Home on a desktop: Star Quest\'s scene, the colony');
    assert.equal(await home.evaluate('document.documentElement.dataset.scene'), 'pad');
    // Star Quest: the hologram in every pose, swapped in as the parser adds each <img>
    assert.equal(await home.evaluate(poses), '/themes/star-quest/vega.svg /themes/star-quest/vega.svg#talk /themes/star-quest/vega.svg#work /themes/star-quest/vega.svg#listen');
    assert.equal(await home.evaluate('[...document.querySelectorAll(".portrait")].map(i => i.dataset.pose).join(" ")'), 'idle talk work listen');
    await home.until(loaded);
    assert.match(await home.evaluate('document.querySelector(".portrait").alt'), /hologram/);
    assert.equal(await home.evaluate('document.querySelector(".portrait.talk").alt'), '', 'the stacked poses stay silent');
    // with no theme on <html> at all (a page before /theme.js answers), the bare stylesheet is the ship
    assert.equal(await home.evaluate(`(() => { const s = document.documentElement.style, v = s.getPropertyValue('--set'); s.removeProperty('--set'); delete document.documentElement.dataset.scene; const a = ${art}; s.setProperty('--set', v); document.documentElement.dataset.scene = 'pad'; return a; })()`), 'ship');

    await settings.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, width: 375, height: 812, mobile: true });
    await settings.until('document.querySelector(".themes input[value=star-quest]")?.checked');
    assert.deepEqual(await settings.evaluate('[...document.querySelectorAll(".themes .tn")].map(t => t.textContent)'), ['Star Quest', 'Space']);
    assert.equal(await settings.evaluate(thumbs), '/themes/star-quest/vega.svg /themes/space/billion.svg', 'each theme\'s thumbnail shows its own Vega');
    assert.match(await settings.evaluate('document.querySelector(".theme-hint").textContent'), /Home and every page/);
    await settings.evaluate('document.querySelector(".themes input[value=space]").click()');
    await settings.until(`${art} === "ship"`);
    assert.equal(await settings.evaluate(thumbs), '/themes/star-quest/vega.svg /themes/space/billion.svg', 'still, in Space');

    // Space has no scene: desktop Home shows its window onto the stars, with no colony
    await home.until('document.documentElement.dataset.themeArt === "space"');
    await home.until(`${art} === "ship"`);
    assert.equal(await home.evaluate('document.documentElement.dataset.scene'), undefined);
    assert.equal(await home.evaluate('(c => !!c && getComputedStyle(c).display === "block")(document.querySelector(".room .set .colony"))'), false, 'no colony drawn');
    assert.equal(cfgOf(dir).theme, 'space');
    // Space: the grey steward in every pose, at once, in the page's accent
    await home.until(`${poses} === "/themes/space/billion.svg /themes/space/billion.svg#talk /themes/space/billion.svg#work /themes/space/billion.svg#listen"`);
    assert.ok(await home.evaluate('[...document.querySelectorAll(".portrait")].every(i => i.src.includes("accent=c4ccd6"))'));
    assert.match(await home.evaluate('document.querySelector(".portrait").alt'), /steward/);
    await home.until(loaded);
    // the menu screens' even veil, as the ship always had
    await home.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    assert.equal(await home.evaluate(art), 'ship');
    assert.equal(await home.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--menu-veil").trim()'), '0.38');
    assert.match(await home.evaluate('new URL(document.querySelector(".face img").src).pathname'), /\/themes\/space\/billion\.svg$/);

    await settings.evaluate('document.querySelector(".themes input[value=star-quest]").click()');
    await home.until('/\\/themes\\/star-quest\\/vega\\.svg\\?v=\\d+&accent=c4ccd6$/.test(document.querySelector(".face img").src)');
    assert.equal(cfgOf(dir).theme, 'star-quest');
    await home.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    assert.equal(await home.evaluate(art), 'planet', 'the planet back on desktop Home');
  } finally {
    await home.close(); await settings.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Settings → Accent: a preset changes --c on Home open beside it and Vega\'s outline with it; your own colour too, lightened if it must be', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = tmp();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const home = await chrome(), settings = await chrome();
  const c = 'getComputedStyle(document.documentElement).getPropertyValue("--c").trim()';
  try {
    await home.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    assert.equal(await home.evaluate('document.documentElement.dataset.accent'), 'theme');
    assert.equal(await home.evaluate(c), '#c4ccd6');
    // with no accent on <html> at all (a page before /theme.js answers), the bare stylesheet is Space grey too
    assert.equal(await home.evaluate(`(() => { const s = document.documentElement.style, v = s.getPropertyValue('--c'); s.removeProperty('--c'); const r = ${c}; s.setProperty('--c', v); return r; })()`), '#c4ccd6');

    await settings.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, width: 375, height: 812, mobile: true });
    await settings.until('document.querySelector(".accents input[value=theme]")?.checked');
    assert.deepEqual(await settings.evaluate('[...document.querySelectorAll(".accents .tn")].map(t => t.textContent)'), ['Theme\'s own', 'Citron', 'Ion blue', 'Space grey', 'Solar orange', 'Nebula violet', 'Rose', 'Your colour']);
    // each swatch is drawn in its own colour, whatever the page's
    assert.equal(await settings.evaluate('getComputedStyle(document.querySelector(".accent-pick:has([value=rose]) .chip"), "::before").backgroundColor'), 'rgb(255, 112, 150)');
    await settings.evaluate('document.querySelector(".accents input[value=blue]").click()');
    await settings.until(`${c} === "#4fc3ff"`);

    await home.until(`${c} === "#4fc3ff"`);
    assert.equal(await home.evaluate('document.documentElement.dataset.accent'), 'blue');
    await home.until('getComputedStyle(document.querySelector(".send"), "::before").backgroundColor === "rgb(79, 195, 255)"'); // after its .15s fade
    assert.ok(await home.evaluate('[...document.querySelectorAll(".portrait")].every(i => i.src.includes("accent=4fc3ff"))'), 'Vega redrawn in blue');
    assert.equal(cfgOf(dir).accent, 'blue');

    // A page opened now has it before its first paint (theme.js in the <head>)
    await home.open(`http://127.0.0.1:${app.port}/quests.html`, { cookie: app.cookie });
    assert.equal(await home.evaluate(c), '#4fc3ff');

    await settings.evaluate('document.querySelector(".accents input[value=citron]").click()');
    await home.until(`${c} === "#dbe64f"`);
    assert.equal(cfgOf(dir).accent, 'citron');
    // Citron, picked, is every token it always was
    const tokens = '["--c", "--c-hi", "--c-lo", "--on-c"].map(t => getComputedStyle(document.documentElement).getPropertyValue(t).trim())';
    assert.deepEqual(await home.evaluate(tokens), ['#dbe64f', '#ebf47c', '#c3cd3b', '#14110e']);

    // Your colour: a dark navy, picked in the native picker, is lightened until it reads, and Settings says so
    await settings.evaluate('(() => { const i = document.querySelector(".accents .colour"); i.value = "#1e3a8a"; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await home.until(`${c} === "#839ce4"`);
    assert.equal(cfgOf(dir).accent, '#1e3a8a', 'stored as picked; the lightening is the rule\'s, so a better rule later can do better');
    await settings.until('!document.querySelector(".accent-note").hidden');
    assert.match(await settings.evaluate('document.querySelector(".accent-note").textContent'), /#1e3a8a is too dark .* lightened to #839ce4/);
    assert.ok(await settings.evaluate('document.querySelector(".accents input[value=custom]").checked'));
    assert.equal(await settings.evaluate('document.querySelector(".accent-pick.custom .hex").textContent'), '#1e3a8a');
    // back to the theme's own: the key leaves config.json
    await settings.evaluate('document.querySelector(".accents input[value=theme]").click()');
    await home.until(`${c} === "#c4ccd6"`);
    assert.equal(cfgOf(dir).accent, undefined);
    await settings.until('document.querySelector(".accent-note").hidden');
  } finally {
    await home.close(); await settings.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a user theme end to end: a PNG background and a PNG Vega from the themes folder, on Home, the Bulletin, Party and in Settings', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = tmp();
  userTheme(dir, 'dunes', { ...MINIMAL, accent: '#7fe0c4', background: { file: 'bg.png', veil: '#140c08', menuVeil: 0.3 }, character: { alt: 'Vega as a lantern keeper', poses: { idle: 'me.png' }, placement: { desktop: { height: '90svh', y: '12svh' }, avatar: { height: '15rem', y: '6px' } } } });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'dunes' }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1000, height: 800 });
    assert.match(await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--set")'), /\/themes\/dunes\/bg\.png\?v=\d+/);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".portrait")].map(i => new URL(i.src).pathname)'), Array(4).fill('/themes/dunes/me.png'), 'every pose falls back to the idle one');
    assert.equal(await page.evaluate('document.querySelector(".portrait").alt'), 'Vega as a lantern keeper');
    await page.until('[...document.querySelectorAll(".portrait")].every(i => i.complete && i.naturalWidth === 1)');
    assert.ok(await page.evaluate('!document.querySelector(".portrait").src.includes("accent=")'), 'a raster has no rim light to draw');
    // Home on a desktop: the small avatar beside the box, drawn at the theme's own avatar placement; no scene, so its own art behind
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait")).height'), '240px', 'its own avatar placement: 15rem');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait")).top'), '6px');
    assert.equal(await page.evaluate('document.documentElement.dataset.scene'), undefined);
    assert.match(await page.evaluate('getComputedStyle(document.querySelector(".room .set")).backgroundImage'), /\/themes\/dunes\/bg\.png\?v=\d+/);
    assert.equal(await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--c").trim()'), '#7fe0c4', 'the theme\'s own accent');
    // a pose that is a video is a muted looping <video> in the <img>'s place, with its classes; a theme without one swaps it back
    userTheme(dir, 'reel', { ...MINIMAL, name: 'Reel', character: { poses: { idle: 'me.png', work: 'work.webm' } } }, { 'bg.png': PNG, 'me.png': PNG, 'work.webm': PNG });
    await page.evaluate(`fetch('/themes.json').then(r => r.json()).then(d => starQuestTheme.setTheme(d.themes.find(t => t.id === 'reel')))`);
    await page.until('document.querySelector(".portrait.work")?.tagName === "VIDEO"');
    assert.deepEqual(await page.evaluate('(v => [v.className, v.dataset.pose, v.muted, v.loop, v.autoplay, v.playsInline, new URL(v.src).pathname, v.getAttribute("aria-hidden")])(document.querySelector(".portrait.work"))'),
      ['portrait work', 'work', true, true, true, true, '/themes/reel/work.webm', 'true']);
    assert.equal(await page.evaluate('document.querySelectorAll(".portrait").length'), 4);
    await page.evaluate(`fetch('/themes.json').then(r => r.json()).then(d => starQuestTheme.setTheme(d.themes.find(t => t.id === 'dunes')))`);
    await page.until('document.querySelector(".portrait.work")?.tagName === "IMG"');
    assert.equal(await page.evaluate('document.querySelector(".portrait.work").alt'), '');
    assert.equal(await page.evaluate('document.querySelector(".portrait").alt'), 'Vega as a lantern keeper', 'the spoken one keeps its words');
    await page.open(`http://127.0.0.1:${app.port}/party.html`, { cookie: app.cookie });
    await page.until('document.querySelector(".lead-face img")');
    assert.equal(await page.evaluate('new URL(document.querySelector(".lead-face img").src).pathname'), '/themes/dunes/me.png');
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie });
    await page.until('document.querySelector(".themes input[value=dunes]")?.checked');
    assert.match(await page.evaluate('document.querySelector(".theme-pick:has([value=dunes]) .thumb").style.getPropertyValue("--thumb")'), /\/themes\/dunes\/bg\.png/);
    assert.equal(await page.evaluate('new URL(document.querySelector(".theme-pick:has([value=dunes]) .thumb img").src).pathname'), '/themes/dunes/me.png');
    // a folder broken while the page is open: on the next read it is skipped, with its reason, and the page still works
    rmSync(join(dir, 'themes', 'dunes', 'bg.png'));
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie });
    await page.until('document.querySelector(".themes input[value=star-quest]")?.checked');
    assert.match(await page.evaluate('document.querySelector(".skipped").textContent'), /dunes is not shown: background: bg\.png is not in the folder/);
    assert.equal(await page.evaluate('document.documentElement.dataset.themeArt'), 'star-quest');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a raster character breathes: a theme\'s motion "portrait" marks its still poses and mock.css animates them, idle, talking and working; never with reduced motion, never an SVG or a video, never a theme that doesn\'t ask', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = tmp();
  userTheme(dir, 'dunes', { ...MINIMAL, character: { poses: { idle: 'me.png', work: 'work.webm' }, motion: 'portrait' } }, { 'bg.png': PNG, 'me.png': PNG, 'work.webm': PNG });
  userTheme(dir, 'still', MINIMAL);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'dunes' }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  const looks = () => page.evaluate('[...document.querySelectorAll(".portrait")].map(i => [i.className, i.tagName, i.dataset.motion ?? null, getComputedStyle(i).animationName])');
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1000, height: 800 });
    await page.until('document.querySelector(".portrait.work")?.tagName === "VIDEO"');
    assert.equal(await page.evaluate('document.documentElement.dataset.figure'), 'picture', 'a picture character: trimmed, placed as one (mock.css)');
    assert.deepEqual(await looks(), [['portrait', 'IMG', 'portrait', 'breathe'], ['portrait talk', 'IMG', 'portrait', 'breathe'], ['portrait work', 'VIDEO', null, 'none'], ['portrait listen', 'IMG', 'portrait', 'breathe']]);
    assert.ok(await page.evaluate('(i => getComputedStyle(i).transformOrigin.endsWith(` ${i.offsetHeight}px`))(document.querySelector(".portrait"))'), 'it breathes from its feet');
    // talking adds a bob, working a pulse of light, on top of the same breath, so a cross-fade never jumps
    await page.evaluate('document.body.classList.add("speaking")');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait.talk")).animationName'), 'breathe, bob');
    await page.evaluate('document.body.classList.remove("speaking"); document.querySelector(".room").classList.add("busy")');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait")).animationName'), 'breathe, glow');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.deepEqual((await looks()).map(l => l[3]), ['none', 'none', 'none', 'none'], 'reduced motion: still');
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    // a theme that doesn't ask, and the built-ins: not marked, not moving
    for (const id of ['still', 'star-quest', 'space']) {
      await page.evaluate(`fetch('/themes.json').then(r => r.json()).then(d => starQuestTheme.setTheme(d.themes.find(t => t.id === '${id}')))`);
      await page.until(`document.documentElement.dataset.themeArt === '${id}'`);
      assert.deepEqual((await looks()).map(l => [l[2], l[3]]), Array(4).fill([null, 'none']), id);
      assert.equal(await page.evaluate('document.documentElement.dataset.figure ?? null'), id === 'still' ? 'picture' : null);
    }
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
