// The theme and the accent (server/theme.js, public/accent.js, docs/themes.md): a theme is a folder with a theme.json (two
// built in, the user's in <config dir>/themes), the accent any colour or one of six presets, both kept in config.json's
// theme and accent for every device. Read and saved on a throwaway config dir; the server's GET /theme.js, /themes.json,
// /themes/<id>/<file> and the socket's theme-set / theme-state; and in a real page (headless Chrome, test/chrome.js),
// Settings' pick changing Home open beside it, and a user theme drawn end to end. No Claude usage.
// protects: Settings → Theme and Accent, saved on the server, every open page following; a config.json with no theme or
//   accent (every install before them), or with an old name ("library", "blue"), still starts and looks as it did; a theme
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
import { accentOf, characterSvg, currentTheme, listThemes, readAccent, readTheme, saveAccent, saveTheme, themeFile, themeScript } from '../server/theme.js';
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

test('the two built-in themes are folders with a manifest: Space and Library, each with its art, its Vega in four poses and today\'s placement', () => {
  const { themes, skipped } = listThemes('/nonexistent/sq-config');
  assert.deepEqual(skipped, []);
  assert.deepEqual(themes.map(t => [t.id, t.name, t.builtin]), [['space', 'Space', true], ['library', 'Library', true]]);
  const [space, library] = themes;
  assert.match(space.background, /^\/themes\/space\/ship\.svg\?v=\d+$/);
  assert.match(library.background, /^\/themes\/library\/hall\.svg\?v=\d+$/);
  assert.equal(space.veil, '7 8 18'); assert.equal(space.menuVeil, 0.38);
  assert.equal(library.veil, '20 17 14'); assert.equal(library.menuVeil, 0);
  // Home's scene on a desktop: Space's colony, its landing pad in the middle of it; Library keeps its hall
  assert.match(space.scene.src, /^\/themes\/space\/planet\.webp\?v=\d+$/);
  assert.deepEqual(space.scene.pad, [50.1, 48.4]);
  // the room's crop keeps the art's left: the city's site (plot 1) shows whole, the open lot at the far right is what crops;
  // not so far left that the yard's lot (plot 3) crops on a narrow desktop window (1024px)
  assert.ok(space.scene.focus[0] >= 20 && space.scene.focus[0] <= 35);
  // owner 12/8: "the pad stays where it is, but it will be close to the bottom instead of center": the art drawn a tenth larger,
  // its top on the room's, so the pad shows just over a long reply's box and the colony fills the room above it; on a window
  // wider than the art, the crop keeps the pad's own height (focus y at the pad's)
  assert.ok(space.scene.zoom >= 1.05 && space.scene.zoom <= 1.2, `the art a little larger than the room (${space.scene.zoom})`);
  assert.ok(Math.abs(space.scene.focus[1] - space.scene.pad[1]) < 1);
  // and the plots its districts are built on (public/colony.js), on the art's open ground
  assert.ok(space.scene.plots.length >= 6, 'room for six projects at least');
  assert.ok(space.scene.plots.every(([x, y]) => x > 5 && x < 95 && y > 25 && y < 70));
  // each plot is a building painted in the art (owner 12/8: "why not just use the site already there?"): a sheet of its five
  // stages beside the planet, its frame's width, and per stage where its work and its top are
  assert.equal(space.scene.sites.length, space.scene.plots.length);
  for (const site of space.scene.sites) {
    assert.match(site.sheet, /^\/themes\/space\/sites\/[a-z]+\.webp\?v=\d+$/);
    assert.ok(site.w > 3 && site.w <= 40, `a site's size in the art (${site.w}%)`);
    assert.equal(site.stages.length, 5);
    assert.ok(site.stages.every(st => st.hot.length === 2 && st.top >= 0 && st.top < 90 && Array.isArray(st.lights)));
  }
  // owner 12/8: "3 projects are squeezed into one site... There is already three sites on the ground - they are not used": the
  // first three plots are the art's three painted sites, one project each, the busiest on the city, then the central base behind
  // the landing pad, then the construction yard, each sheet the whole site, hovered anywhere on it
  assert.deepEqual(space.scene.sites.slice(0, 3).map(s => s.sheet.match(/sites\/([a-z]+)\.webp/)[1]), ['city', 'base', 'yard']);
  const [cityX, baseX, yardX] = space.scene.plots.slice(0, 3).map(([x]) => x);
  assert.ok(cityX < 30 && baseX > 40 && baseX < 55 && yardX > 62 && yardX < 80, 'left to right as painted');
  assert.ok(space.scene.sites.slice(0, 3).every(s => s.w > 15 && s.span && s.span[1] - s.span[0] > 70), 'each a whole complex, hovered anywhere on it');
  // the landing pad is no project's (owner 12/8: the base "sits right against the pad, which make it look like the pad is part
  // of" it): every stage of the base stands back from it, its foot (what is built ends there) above the pad's back rim with open
  // ground between, the pad in front of the base, at the art's centre
  const [px, py] = space.scene.pad, PAD_DEPTH = 3.5; // the pad's back rim, in percent of the art's height above its middle
  assert.ok(Math.abs(px - 50) < 2, 'the pad at the centre');
  space.scene.sites[1].stages.forEach((st, k) => {
    const [, y] = st.at ?? space.scene.plots[1], frameH = st.w * 1.25 * 1672 / 941, foot = y - frameH * (90 - (st.foot ?? 96)) / 100;
    assert.ok(foot < py - PAD_DEPTH - .5, `the base's stage ${k} ends at ${foot.toFixed(2)}%, behind the pad's back rim (${(py - PAD_DEPTH).toFixed(2)}%)`);
  });
  // owner 12/8: "New sites should appear above the pad, so it is more likely to be visible" (the box covers what is in front of
  // it): every site starts behind the pad, its first stage's ground point (a painted site's lot, else the plot) above the pad's
  // back rim, higher on the screen than the pad
  space.scene.sites.forEach((s, i) => {
    const [, y] = s.stages[0].at ?? space.scene.plots[i];
    assert.ok(y < py - PAD_DEPTH, `plot ${i + 1} starts at ${y}%, behind the pad's back rim (${(py - PAD_DEPTH).toFixed(2)}%)`);
  });
  space.scene.plots.slice(3).forEach(([, y], i) => assert.ok(y < py - PAD_DEPTH, `open plot ${i + 4} (${y}%) behind the pad`));
  // a fresh colony's lots all one size, give or take depth: a raster site is drawn at its own w wherever it stands, so each
  // first stage's w follows its depth as the painted sites' lots do (6.6% of the art wide at the city's, 38.5% down)
  space.scene.sites.forEach((s, i) => {
    const [, y] = s.stages[0].at ?? space.scene.plots[i], w = s.stages[0].w ?? s.w, want = 6.6 + (y - 38.5) * .135;
    assert.ok(Math.abs(w - want) / want < .15, `plot ${i + 1}'s lot ${w}% wide at ${y}% down, as a lot there (${want.toFixed(2)}%)`);
  });
  // every plot on its own ground: well apart from each other (a tenth of the art's width at least), none inside another's site
  const ASPECT = 941 / 1672; // planet.webp's height over its width
  const frame = (i, [x, y] = space.scene.plots[i], s = space.scene.sites[i]) => {
    const w = s.w, h = w * 1.25 / ASPECT, [l, r] = s.span ?? [18, 82];
    return { left: x - w / 2 + w * l / 100, right: x - w / 2 + w * r / 100, top: y - h * .9 + h * Math.min(...s.stages.map(st => st.top)) / 100, bottom: y + h * .1 };
  };
  space.scene.plots.forEach(([x, y], i) => space.scene.plots.forEach(([x2, y2], j) => {
    if (j <= i) return;
    const d = Math.hypot((x2 - x) / 100, (y2 - y) / 100 * ASPECT);
    assert.ok(d >= .1, `plots ${i} and ${j} ${d.toFixed(3)} of the art's width apart`);
    for (const [a, b, [px, py]] of [[i, j, [x2, y2]], [j, i, [x, y]]]) {
      const f = frame(a);
      assert.ok(!(px > f.left && px < f.right && py > f.top && py < f.bottom - (f.bottom - f.top) * .04), `plot ${b} stands outside plot ${a}'s site`);
    }
  }));
  // its roads, where the rovers drive: the lit road along the colony, and a loop out over the near field
  assert.equal(space.scene.paths.length, 2);
  assert.deepEqual(space.scene.paths[1][0], space.scene.paths[1].at(-1), 'the second is a loop');
  // and the sprites painted with it for what moves on it: the rover's five views and the worker's eight poses (public/colony.js)
  assert.match(space.scene.sprites.rover, /^\/themes\/space\/rover\.webp\?v=\d+$/);
  assert.match(space.scene.sprites.worker, /^\/themes\/space\/worker\.webp\?v=\d+$/);
  assert.match(space.scene.sprites.drone, /^\/themes\/space\/drone\.webp\?v=\d+$/); // and the builder drone
  assert.equal(library.scene, null);
  // the small avatar beside the box on a desktop: each drawn so its head and shoulders fill the frame
  assert.deepEqual([space, library].map(t => [t.vars['--t-av-h'], t.vars['--t-av-y']]), [['18rem', '-2.2rem'], ['18rem', '-1rem']]);
  for (const [t, file] of [[space, 'vega.svg'], [library, 'billion.svg']]) {
    assert.deepEqual(Object.entries(t.poses).map(([k, p]) => [k, p.src.replace(/\?.*/, ''), p.frag, p.svg, p.video]),
      [['idle', `/themes/${t.id}/${file}`, '', true, false], ['talk', `/themes/${t.id}/${file}`, '#talk', true, false], ['work', `/themes/${t.id}/${file}`, '#work', true, false], ['listen', `/themes/${t.id}/${file}`, '#listen', true, false]]);
    // where Vega stands: the values mock.css had before themes were data
    const { '--t-av-h': _h, '--t-av-y': _y, ...vars } = t.vars;
    assert.deepEqual(vars, { '--t-desk-h': '112svh', '--t-desk-x': '50%', '--t-desk-y': '7svh', '--t-aside-h': '92svh', '--t-aside-y': '11svh', '--t-phone-h': '80svh', '--t-phone-x': '50%', '--t-phone-y': '2.5rem', '--t-voice-h': '118svh', '--t-voice-y': '3svh' });
    assert.equal(t.accent, '#c4ccd6', 'Space grey, the default every install had');
  }
  assert.match(space.alt, /hologram/);
  assert.deepEqual(themes.map(t => t.motion), ['none', 'none'], 'the built-ins move as their SVG draws them, nothing added');
  assert.match(library.alt, /steward/);
  assert.equal(space.thumbnail, null, 'derived from the art and the character');
  // the static mocks keep naming the files where they were
  assert.equal(readFileSync(new URL('../docs/mocks/billion.svg', import.meta.url), 'utf8'), readFileSync(join(BUILT, 'library/billion.svg'), 'utf8'));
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
    assert.equal(dunes.scene, null, 'no scene of its own (currentTheme lends it Space\'s)');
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
      'bad-motion': [{ ...MINIMAL, character: { poses: { idle: 'me.png' }, motion: 'dance' } }, /character\.motion: "dance" is not a motion; it is portrait or none/],
      'Upper': [MINIMAL, /lower-case letters/],
      'space': [MINIMAL, /a built-in theme is already called space/],
    };
    for (const [id, [m]] of Object.entries(bad)) userTheme(dir, id, m, { 'bg.png': PNG, 'me.png': PNG, 'notes.txt': 'x' });
    symlinkSync('/etc/hosts', join(dir, 'themes', 'dunes', 'hosts.png'));
    userTheme(dir, 'link', { ...MINIMAL, background: 'hosts.png' }, {});
    symlinkSync('/etc/hosts', join(dir, 'themes', 'link', 'hosts.png'));
    ({ themes, skipped } = listThemes(dir));
    assert.deepEqual(themes.map(t => t.id), ['space', 'library', 'dunes', 'full']);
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
    assert.equal(themeFile(dir, 'library', 'billion.svg').rim, true, 'an SVG pose takes the accent');
    assert.equal(themeFile(dir, 'library', 'hall.svg').rim, false, 'the art does not');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('desktop Home is always a planet: a theme with no scene of its own is handed Space\'s, plots and all; one with its own keeps it', () => {
  const dir = tmp();
  try {
    const space = currentTheme(dir);
    assert.equal(space.id, 'space');
    saveTheme(dir, 'library');
    const library = currentTheme(dir);
    // still Library everywhere else: its hall on phones and the other pages, its steward as the avatar, its own accent
    assert.equal(library.id, 'library');
    assert.match(library.background, /^\/themes\/library\/hall\.svg/);
    assert.match(library.poses.idle.src, /^\/themes\/library\/billion\.svg/);
    assert.deepEqual(library.vars, listThemes(dir).themes.find(t => t.id === 'library').vars);
    // and on a wide Home, Space's planet with every plot, site, road and sprite: the colony keeps its districts where they stand
    assert.deepEqual(library.scene, space.scene);
    assert.match(library.scene.src, /^\/themes\/space\/planet\.webp\?v=\d+$/);
    assert.equal(library.scene.veil, '7 8 18', 'under Space\'s tint, not the hall\'s');
    assert.equal(library.veil, '20 17 14', 'the hall keeps its own on phones and the other pages');
    assert.equal(themeFile(dir, 'space', 'planet.webp')?.type, 'image/webp', 'served while Library is the theme');
    assert.equal(listThemes(dir).themes.find(t => t.id === 'library').scene, null, 'the catalog is the folders as they are');
    assert.ok(library.files instanceof Map && !Object.keys(library).includes('files'), 'its files kept, and still not sent to the pages');
    assert.match(themeScript(library, readAccent(dir, library)), /"id":"library".*"scene":\{"src":"\/themes\/space\/planet\.webp/);
    // a user theme with no scene: the planet too; one that brings its own: its own
    userTheme(dir, 'dunes', MINIMAL);
    saveTheme(dir, 'dunes');
    assert.deepEqual(currentTheme(dir).scene, space.scene);
    userTheme(dir, 'oasis', { ...MINIMAL, name: 'Oasis', scene: { file: 'bg.png', pad: [40, 50], plots: [[20, 50]] } });
    saveTheme(dir, 'oasis');
    assert.match(currentTheme(dir).scene.src, /^\/themes\/oasis\/bg\.png/);
    assert.deepEqual(currentTheme(dir).scene.plots, [[20, 50]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the theme: space when missing, unknown or broken; an old config.json\'s name still resolves; saved beside the other keys', () => {
  const dir = tmp();
  try {
    assert.equal(currentTheme(dir).id, 'space', 'no config.json');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ bulletinTimes: ['08:30'], allowedOrigins: ['https://mac.tail.ts.net'] }));
    assert.equal(currentTheme(dir).id, 'space', 'no theme key');
    for (const theme of ['ocean', 7, null, ['library'], '../space']) { writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme })); assert.equal(currentTheme(dir).id, 'space', String(theme)); }
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ bulletinTimes: ['08:30'], theme: 'library' })); // as every older build wrote it
    assert.equal(currentTheme(dir).id, 'library');
    assert.deepEqual(saveTheme(dir, 'space'), { theme: 'space' });
    assert.deepEqual(cfgOf(dir), { bulletinTimes: ['08:30'], theme: 'space' });
    assert.match(saveTheme(dir, 'ocean').error, /no theme called "ocean": Space, Library/);
    assert.equal(currentTheme(dir).id, 'space', 'a refused name changes nothing');
    // a user theme is a name like any other, while its folder is there and fine
    userTheme(dir, 'dunes', MINIMAL);
    assert.deepEqual(saveTheme(dir, 'dunes'), { theme: 'dunes' });
    assert.equal(currentTheme(dir).id, 'dunes');
    rmSync(join(dir, 'themes', 'dunes', 'me.png'));
    assert.equal(currentTheme(dir).id, 'space', 'its folder broken: Space, until it is fixed');
    assert.equal(cfgOf(dir).theme, 'dunes', 'and the choice is kept for then');
    // A config.json that isn't JSON is the user's to fix: read as space, never overwritten
    writeFileSync(join(dir, 'config.json'), '{ "theme": "library", ');
    assert.equal(currentTheme(dir).id, 'space');
    assert.match(saveTheme(dir, 'library').error, /is not a JSON object/);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), '{ "theme": "library", ');
    // GET /theme.js: the boot script, then its start with the theme and the accent; nothing in them closes a <script>
    const js = themeScript({ id: '</script>', name: '\u2028' }, { value: null, tokens: PRESETS.grey });
    assert.match(js, /window\.starQuestTheme = \{/);
    assert.ok(js.endsWith('starQuestTheme.start({"id":"\\u003c/script>","name":"\\u2028"}, {"value":null,"tokens":{"name":"Space grey","c":"#c4ccd6","hi":"#dde3ea","lo":"#a7b0bc","on":"#12151a"}});\n'));
    assert.equal(readTheme(join(BUILT, 'space'), 'space', true).theme.id, 'space');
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
    // An SVG Vega's rim light (coat and hair) takes the accent; the steward's sash keeps its citron
    const billion = join(BUILT, 'library/billion.svg'), vega = join(BUILT, 'space/vega.svg');
    const svg = characterSvg(billion, 'violet');
    assert.equal(svg.match(/<use href="#(?:coat|hair)" fill="#b993ff"\/>/g).length, 2);
    assert.match(svg, /citron sash -->\s*<path [^>]*fill="#dbe64f"/);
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
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ bulletinTimes: [], theme: 'library', accent: 'orange' })); // as an older build left it
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const open = () => connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } }) });
  const a = open(), b = open();
  const get = (path, cookie = app.cookie) => fetch(`http://127.0.0.1:${app.port}${path}`, { headers: cookie ? { cookie } : {} });
  try {
    const r = await get('/theme.js');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /javascript/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const js = await r.text();
    assert.match(js, /starQuestTheme\.start\(\{"id":"library",/);
    assert.match(js, /"scene":\{"src":"\/themes\/space\/planet\.webp/, 'Library\'s desktop Home is the planet');
    assert.match(js, /\{"value":"orange","tokens":\{"c":"#ff9b42"/);
    assert.equal((await get('/theme.js', null)).status, 401, 'behind the cookie like every page');
    assert.equal((await get('/themes/library/hall.svg', null)).status, 401);
    await until(() => a.state.theme === 'library' && b.state.look?.id === 'library' && a.state.accent?.value === 'orange');

    // the theme's files: its art as it is, its SVG Vega in config.json's accent or the page's
    const art = await get('/themes/library/hall.svg?v=1');
    assert.equal(art.status, 200);
    assert.match(art.headers.get('content-type'), /svg/);
    assert.equal(art.headers.get('cache-control'), 'no-cache');
    assert.equal(await art.text(), readFileSync(join(BUILT, 'library/hall.svg'), 'utf8'));
    assert.match(await (await get('/themes/library/billion.svg')).text(), /<use href="#coat" fill="#ff9b42"\/>/);
    assert.match(await (await get('/themes/library/billion.svg?accent=4fc3ff')).text(), /<use href="#hair" fill="#4fc3ff"\/>/);
    assert.equal((await (await get('/themes/space/vega.svg?accent=violet')).text()).match(/<use href="#(?:coat|hair)" fill="#b993ff"\/>/g).length, 3);
    for (const p of ['/themes/library/theme.json', '/themes/library/nope.svg', '/themes/ocean/hall.svg', '/themes/library/..%2Fspace%2Fship.svg']) assert.equal((await get(p)).status, 404, p);
    // the static mocks' old names still answer
    assert.match(await (await get('/billion.svg?accent=blue')).text(), /<use href="#hair" fill="#4fc3ff"\/>/);
    assert.equal((await (await get('/vega.svg')).text()).match(/<use href="#(?:coat|hair)" fill="#ff9b42"\/>/g).length, 3);

    // a theme folder dropped in while the server runs: listed on the next read, its files served, no restart
    let list = await (await get('/themes.json')).json();
    assert.deepEqual(list.themes.map(t => t.id), ['space', 'library']);
    assert.equal(list.theme, 'library');
    assert.equal(list.folder, join(dir, 'themes'));
    userTheme(dir, 'dunes', { ...MINIMAL, accent: '#7fe0c4' });
    userTheme(dir, 'broken', { ...MINIMAL, background: 'gone.png' });
    list = await (await get('/themes.json')).json();
    assert.deepEqual(list.themes.map(t => t.id), ['space', 'library', 'dunes']);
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
    assert.deepEqual(cfgOf(dir), { bulletinTimes: [], theme: 'dunes', accent: 'orange' });
    assert.ok(b.setAccent('theme'));
    await until(() => a.state.accent?.value === null && a.state.accent.tokens.c === '#7fe0c4');
    assert.deepEqual(cfgOf(dir), { bulletinTimes: [], theme: 'dunes' });
    assert.ok(a.setTheme('space'));
    await until(() => b.state.theme === 'space' && b.state.accent?.tokens.c === '#c4ccd6');

    a.setTheme('ocean');
    await until(() => a.state.error?.id === 'theme');
    assert.match(a.state.error.text, /no theme called/);
    assert.equal(cfgOf(dir).theme, 'space');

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

test('Settings → Theme: Space with no config; picking Library changes Home open beside it, and Space brings the ship back', { skip: !CHROME && 'no Chrome to drive' }, async () => {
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
    assert.equal(await home.evaluate('document.documentElement.dataset.themeArt'), 'space');
    assert.equal(await home.evaluate(art), 'planet', 'Home on a desktop: Space\'s scene, the colony');
    assert.equal(await home.evaluate('document.documentElement.dataset.scene'), 'pad');
    // Space: the hologram in every pose, swapped in as the parser adds each <img>
    assert.equal(await home.evaluate(poses), '/themes/space/vega.svg /themes/space/vega.svg#talk /themes/space/vega.svg#work /themes/space/vega.svg#listen');
    assert.equal(await home.evaluate('[...document.querySelectorAll(".portrait")].map(i => i.dataset.pose).join(" ")'), 'idle talk work listen');
    await home.until(loaded);
    assert.match(await home.evaluate('document.querySelector(".portrait").alt'), /hologram/);
    assert.equal(await home.evaluate('document.querySelector(".portrait.talk").alt'), '', 'the stacked poses stay silent');
    // with no theme on <html> at all (a page before /theme.js answers), the bare stylesheet is Space too
    assert.equal(await home.evaluate(`(() => { const s = document.documentElement.style, v = s.getPropertyValue('--set'); s.removeProperty('--set'); delete document.documentElement.dataset.scene; const a = ${art}; s.setProperty('--set', v); document.documentElement.dataset.scene = 'pad'; return a; })()`), 'ship');

    await settings.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, width: 375, height: 812, mobile: true });
    await settings.until('document.querySelector(".themes input[value=space]")?.checked');
    assert.deepEqual(await settings.evaluate('[...document.querySelectorAll(".themes .tn")].map(t => t.textContent)'), ['Space', 'Library']);
    assert.equal(await settings.evaluate(thumbs), '/themes/space/vega.svg /themes/library/billion.svg', 'each theme\'s thumbnail shows its own Vega');
    await settings.evaluate('document.querySelector(".themes input[value=library]").click()');
    await settings.until(`${art} === "hall"`);
    assert.equal(await settings.evaluate(thumbs), '/themes/space/vega.svg /themes/library/billion.svg', 'still, in the Library');

    await home.until('document.documentElement.dataset.themeArt === "library"');
    // Library has no scene: desktop Home keeps Space's planet and colony, the hall underneath it for a phone
    assert.equal(await home.evaluate(art), 'planet');
    assert.equal(await home.evaluate('document.documentElement.dataset.scene'), 'pad');
    assert.match(await home.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--set")'), /\/themes\/library\/hall\.svg/);
    assert.equal(await home.evaluate('getComputedStyle(document.querySelector(".room")).getPropertyValue("--veil").trim()'), '7 8 18', 'the planet under Space\'s tint');
    assert.equal(cfgOf(dir).theme, 'library');
    // Library: the steward in every pose, at once, in the page's accent
    await home.until(`${poses} === "/themes/library/billion.svg /themes/library/billion.svg#talk /themes/library/billion.svg#work /themes/library/billion.svg#listen"`);
    assert.ok(await home.evaluate('[...document.querySelectorAll(".portrait")].every(i => i.src.includes("accent=c4ccd6"))'));
    assert.match(await home.evaluate('document.querySelector(".portrait").alt'), /steward/);
    await home.until(loaded);
    // the menu screens' even veil: Library has none
    await home.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    assert.equal(await home.evaluate(art), 'hall');
    assert.equal(await home.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--menu-veil").trim()'), '0');
    assert.match(await home.evaluate('new URL(document.querySelector(".face img").src).pathname'), /\/themes\/library\/billion\.svg$/);

    await settings.evaluate('document.querySelector(".themes input[value=space]").click()');
    await home.until(`${art} === "ship"`);
    assert.equal(cfgOf(dir).theme, 'space');
    await home.until('/\\/themes\\/space\\/vega\\.svg\\?v=\\d+&accent=c4ccd6$/.test(document.querySelector(".face img").src)');
    assert.equal(await home.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--menu-veil").trim()'), '0.38');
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
    // Home on a desktop: the small avatar beside the box, drawn at the theme's own avatar placement; no scene of its own, so Space's planet behind
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait")).height'), '240px', 'its own avatar placement: 15rem');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait")).top'), '6px');
    assert.equal(await page.evaluate('document.documentElement.dataset.scene'), 'pad');
    assert.match(await page.evaluate('getComputedStyle(document.querySelector(".room .set")).backgroundImage'), /\/themes\/space\/planet\.webp\?v=\d+/);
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
    await page.until('document.querySelector(".themes input[value=space]")?.checked');
    assert.match(await page.evaluate('document.querySelector(".skipped").textContent'), /dunes is not shown: background: bg\.png is not in the folder/);
    assert.equal(await page.evaluate('document.documentElement.dataset.themeArt'), 'space');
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
    for (const id of ['still', 'space', 'library']) {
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
