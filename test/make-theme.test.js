// Make a theme from two images and a colour (scripts/make-theme.js, scripts/theme-maker.js, scripts/theme-image.swift,
// docs/themes.md "Make a theme"). Fixture images drawn here (a figure on a white sheet, a white robot in line art, a head of hair, a dusk gradient), a throwaway data
// folder, and a fake codex (a script that copies or spoils its reference): never the real codex, never the network.
// protects: Vega making the user's theme from their two pictures: a complete folder the server lists, the character cut off its
//   white sheet (no rectangle in the room), poses aligned to idle or idle with a note, a theme made with no generation, with
//   codex missing or failing, and with no image helper at all; a white line-art character on a white sheet keeping its body,
//   with a note and poses asked for on a contrasting flat backdrop; hair gaps still cleared with no pale fringe
// fails_when: the folder doesn't pass readTheme, a white background stays round the character, a drifting pose is kept, a
//   failed generation stops the theme, the placement puts the head under the dialog box, an existing theme is overwritten,
//   or what a character's outline encloses is keyed out with the backdrop
// seam=data folder (a temp one), codex (a fake bin), the image helper (THEME_IMAGE_TOOL=none for its absence)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import { deflateSync, crc32 } from 'zlib';
import { imageTool, makeTheme, placementFor, chinOf, posePrompt, MAX_PALE, MAX_HOLES } from '../scripts/theme-maker.js';
import { listThemes, readTheme } from '../server/theme.js';

const run = promisify(execFile);
const SCRIPT = new URL('../scripts/make-theme.js', import.meta.url).pathname;
const tmp = () => mkdtempSync(join(tmpdir(), 'sq-make-theme-'));

// A PNG from a function (x, y) → [r, g, b, a]
function png(w, h, at) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([len, Buffer.from(type), data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// A figure on a white sheet, 300×450: a round head and a coat down to the bottom edge (a bust, cut at the waist). dx moves it
const figure = (dx = 0, sheet = [255, 255, 255, 255]) => png(300, 450, (x, y) => {
  const head = (x - 150 - dx) ** 2 + (y - 120) ** 2 < 55 ** 2;
  const coat = y > 185 && Math.abs(x - 150 - dx) < 60 + (y - 185) * 0.25;
  return head ? [214, 160, 120, 255] : coat ? [40, 90, 70, 255] : sheet;
});
// Line art: a robot drawn with a dark outline on a white sheet, its body white too (a pale character on a pale sheet). Its
// helmet ring, arms, legs and feet are thinner than the old colour key's band, so a key that ignores the outline eats them
const box = (x0, y0, x1, y1) => (x, y) => Math.max(x0 - x, x - x1, y0 - y, y - y1);
const disc = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ring = (cx, cy, ri, ro) => (x, y) => { const r = Math.hypot(x - cx, y - cy); return Math.max(r - ro, ri - r); };
const ROBOT = [ring(150, 110, 60, 74), disc(150, 110, 54), box(136, 160, 164, 196), box(95, 190, 205, 330), box(62, 196, 97, 318),
  box(203, 196, 238, 318), box(110, 328, 140, 410), box(160, 328, 190, 410), box(98, 408, 145, 430), box(155, 408, 202, 430)];
const robotAt = (x, y) => {
  const s = Math.min(...ROBOT.map(f => f(x, y)));
  const eye = Math.hypot(x - 128, y - 105) < 7 || Math.hypot(x - 172, y - 105) < 7;
  return Math.abs(s) < 2.5 || eye ? [20, 20, 24, 255] : s < 0 ? [252, 252, 250, 255] : [255, 255, 255, 255];
};
// Dark hair with slits of sheet between its locks (the Dunes case), each opening to the outside only through a pale, soft
// mouth that the border flood stops at; a one-pixel soft rim round the hair, mostly sheet
const curlsAt = (x, y) => {
  const head = Math.hypot(x - 150, y - 160) < 60, hair = y >= 70 && y < 130 && x >= 80 && x < 220;
  const slit = [108, 138, 168, 198].some(c => x >= c && x < c + 6);
  const coat = y > 225 && Math.abs(x - 150) < 60 + (y - 225) * 0.25;
  if (hair && slit && y < 74) return [225, 225, 225, 255];
  if (hair && slit && y < 86) return [255, 255, 255, 255];
  if (hair) return [50, 35, 25, 255];
  if (head) return [214, 160, 120, 255];
  if (coat) return [40, 90, 70, 255];
  if (y >= 69 && y < 131 && x >= 79 && x < 221) return [224, 222, 220, 255];
  return [255, 255, 255, 255];
};
// Where the drawing's outline starts (its first pixel darker than the sheet's pale tones): a cut-out is trimmed to it, so a
// point on the drawing is found in the cut-out by this corner and the cut-out's own bbox. A point trimmed away is clear
const corner = at => {
  let x0 = Infinity, y0 = Infinity;
  for (let y = 0; y < 450; y++) for (let x = 0; x < 300; x++) if (at(x, y).slice(0, 3).some(c => c < 230)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); }
  return [x0, y0];
};
async function cutAndSample(dir, name, at, points) {
  writeFileSync(join(dir, `${name}.png`), png(300, 450, at));
  const c = await tool('cutout', join(dir, `${name}.png`), join(dir, `${name}-cut.png`), 1600);
  const { w, h, bbox } = await tool('info', join(dir, `${name}-cut.png`));
  const [x0, y0] = corner(at);
  const moved = points.map(([x, y]) => [x - x0 + bbox[0], y - y0 + bbox[1]]);
  const kept = moved.filter(([x, y]) => x >= 0 && y >= 0 && x < w && y < h);
  const { rgba } = kept.length ? await tool('sample', join(dir, `${name}-cut.png`), ...kept.flat()) : { rgba: [] };
  return { c, rgba: moved.map(([x, y]) => (x >= 0 && y >= 0 && x < w && y < h ? rgba.shift() : [0, 0, 0, 0])) };
}

// The room: a dusk gradient, 800×500, darker at the bottom
const dusk = () => png(800, 500, (x, y) => [Math.round(120 - y / 6), Math.round(60 - y / 12), Math.round(140 - y / 5), 255]);
// A fake codex: copies the reference it was given (-i), or $FAKE_POSE, to the file the prompt names; a pose in $FAKE_DRIFT gets a figure moved
// far to one side instead, and $FAKE_FAIL makes it exit 1 having written nothing. --version answers, so it is "available"
function fakeCodex(dir, drift) {
  const bin = join(dir, 'codex');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2);
if (a[0] === '--version') process.exit(0);
fs.appendFileSync(${JSON.stringify(join(dir, 'calls.log'))}, a.join(' ').replace(/\\n/g, ' ') + '\\n');
if (process.env.FAKE_FAIL) process.exit(1);
const prompt = a[a.length - 1], name = prompt.match(/Save the result as (\\S+\\.png)/)[1];
const drift = (process.env.FAKE_DRIFT || '').split(',').some(p => p && prompt.includes(p === 'listen' ? 'listening' : p === 'talk' ? 'mid-speech' : 'focused'));
fs.copyFileSync(drift ? ${JSON.stringify(drift)} : process.env.FAKE_POSE || a[a.indexOf('-i') + 1], name);
`);
  chmodSync(bin, 0o755);
  return bin;
}
const tool = await imageTool().catch(() => null);
const noTool = !tool && 'no image helper here (macOS with Swift)';

function inputs(dir) {
  writeFileSync(join(dir, 'figure.png'), figure());
  // a drawing that lost the figure: something lying across the sheet, nothing like idle's silhouette
  writeFileSync(join(dir, 'drift.png'), png(300, 450, (x, y) => (((x - 150) / 130) ** 2 + ((y - 380) / 30) ** 2 < 1 ? [200, 30, 30, 255] : [255, 255, 255, 255])));
  writeFileSync(join(dir, 'dusk.png'), dusk());
  return { background: join(dir, 'dusk.png'), character: join(dir, 'figure.png') };
}
const cli = (args, env = {}) => run(process.execPath, [SCRIPT, ...args], { env: { ...process.env, ...env }, timeout: 300_000 }).catch(e => e);

test('placement: the chin stays above the dialog box in every layout, for a bust, a full figure and a wide character; a face found wins', () => {
  for (const dims of [{ w: 1000, h: 1500 }, { w: 600, h: 1800 }, { w: 1000, h: 1000 }, { w: 1600, h: 900 }, { w: 1000, h: 1500, face: [0.4, 0.15, 0.27, 0.18] }]) {
    const { placement: p, chin } = placementFor(dims);
    const n = v => parseFloat(v);
    // desktop: the box's top is at 53svh at the most (mock.css); the others keep below their own
    assert.ok(n(p.desktop.y) + chin * n(p.desktop.height) <= 48.5, `desktop chin ${JSON.stringify(dims)}`);
    assert.ok(n(p.aside.y) + chin * n(p.aside.height) <= 46.5, `aside chin ${JSON.stringify(dims)}`);
    assert.ok(n(p.voice.y) + chin * n(p.voice.height) <= 52.5, `voice chin ${JSON.stringify(dims)}`);
    assert.ok(n(p.phone.height) <= 80 && n(p.desktop.height) <= 112 && n(p.voice.height) <= 118);
    // a wide character isn't drawn wider than the room
    assert.ok(n(p.desktop.height) * dims.w / dims.h <= 95.5, `desktop width ${JSON.stringify(dims)}`);
    assert.equal(p.desktop.x, '50%'); assert.equal(p.phone.y, '3rem');
    for (const at of Object.values(p)) for (const v of Object.values(at)) assert.match(v, /^\d+(\.\d+)?(svh|%|rem)$/);
  }
  assert.equal(chinOf({ w: 1000, h: 1500, face: [0.4, 0.15, 0.27, 0.18] }), 0.15 + 0.18 * 1.08);
  assert.ok(chinOf({ w: 600, h: 1800 }) < chinOf({ w: 1000, h: 1000 }), 'a tall figure has its chin higher up');
});

test('a pose prompt keeps the same character and changes only the face or the hand', () => {
  for (const pose of ['talk', 'work', 'listen']) {
    assert.match(posePrompt(pose), /SAME character.*same background.*same canvas size.*Change ONLY the expression and the gesture/s);
    // a character the colour of its backdrop: drawn on the flat colour the tool picked, not the same backdrop
    const p = posePrompt(pose, { hex: '#ff00ff', name: 'magenta' });
    assert.match(p, /SAME character.*same canvas size.*Change ONLY the expression and the gesture.*Replace the background with a solid, flat magenta \(#ff00ff\)/s);
    assert.doesNotMatch(p, /same background/);
  }
});

test('refused before anything is written: a bad or built-in id, no name, a bad colour, a missing image, a theme already there', async () => {
  const dir = tmp();
  try {
    const files = inputs(dir), data = join(dir, 'data');
    const base = { id: 'dunes', name: 'Dunes', ...files, data, generate: false };
    for (const [opts, why] of [[{ id: 'Dunes!' }, /--id: lower-case/], [{ id: 'space' }, /built-in/], [{ id: 'star-quest' }, /built-in/], [{ name: '' }, /--name/], [{ accent: 'sunset' }, /--accent: sunset is not a colour/], [{ character: join(dir, 'nope.png') }, /--character: .*nope\.png is not a file/]]) {
      await assert.rejects(makeTheme({ ...base, ...opts }, { tool: null }), why);
    }
    assert.ok(!existsSync(join(data, 'themes', 'dunes')));
    await makeTheme(base, { tool: null });
    await assert.rejects(makeTheme(base, { tool: null }), /already there; pass --force/);
    await makeTheme({ ...base, name: 'Dunes again', force: true }, { tool: null });
    assert.equal(readTheme(join(data, 'themes', 'dunes'), 'dunes').theme.name, 'Dunes again');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('with no image helper (not a Mac): the images are copied as they are, poses all idle, a note says what is missing, and the theme is valid', async () => {
  const dir = tmp();
  try {
    const files = inputs(dir), data = join(dir, 'data');
    const r = await cli(['--id', 'plain', '--name', 'Plain', '--background', files.background, '--character', files.character, '--accent', '#ff7a3d', '--data', data], { THEME_IMAGE_TOOL: 'none' });
    assert.equal(r.code ?? 0, 0, r.stderr);
    assert.match(r.stdout, /No image helper here/);
    assert.match(r.stdout, /Made the theme "Plain" \(plain\) in .*themes\/plain/);
    const m = JSON.parse(readFileSync(join(data, 'themes', 'plain', 'theme.json'), 'utf8'));
    assert.deepEqual(m.character.poses, { idle: 'idle.png' });
    assert.equal(m.character.motion, 'portrait');
    assert.equal(m.accent, '#ff7a3d');
    assert.deepEqual(readdirSync(join(data, 'themes', 'plain')).sort(), ['background.png', 'idle.png', 'theme.json']);
    assert.deepEqual(listThemes(data).skipped, [], 'the work and cache folders (dot folders) are not themes');
    assert.deepEqual(listThemes(data).themes.map(t => t.id), ['star-quest', 'space', 'plain']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--no-generate: the background scaled with its veil and thumbnail, the character cut off its white sheet and trimmed, every pose idle', { skip: noTool }, async () => {
  const dir = tmp();
  try {
    const files = inputs(dir), data = join(dir, 'data');
    const bin = fakeCodex(dir, join(dir, 'drift.png'));
    const r = await cli(['--id', 'dunes', '--name', 'Dunes', '--background', files.background, '--character', files.character, '--accent', '#ff7a3d', '--data', data, '--no-generate', '--codex', bin]);
    assert.equal(r.code ?? 0, 0, r.stderr);
    assert.ok(!existsSync(join(dir, 'calls.log')), 'no image model was asked');
    const at = join(data, 'themes', 'dunes');
    const m = JSON.parse(readFileSync(join(at, 'theme.json'), 'utf8'));
    assert.deepEqual(m.character.poses, { idle: 'idle.png' });
    assert.equal(m.thumbnail, 'thumb.jpg');
    assert.equal(m.background.file, 'background.jpg');
    // the veil: a deep shade of the art's own dark (blue-violet here), no channel over 0x1c
    assert.match(m.background.veil, /^#[0-1][0-9a-c][0-1][0-9a-c][0-1][0-9a-c]$/);
    const [r8, , b8] = m.background.veil.match(/\w\w/g).map(h => parseInt(h, 16));
    assert.ok(b8 > r8, `the art's blue-violet dark, ${m.background.veil}`);
    // the cut-out: see-through round the figure, trimmed close to it (the figure is 230 wide of the sheet's 300)
    const idle = await tool('info', join(at, 'idle.png'));
    assert.equal(idle.alpha, true, 'the white sheet is gone');
    assert.ok(idle.w < 280 && idle.h <= 450, `trimmed: ${idle.w}×${idle.h}`);
    const thumb = await tool('info', join(at, 'thumb.jpg'));
    assert.deepEqual([thumb.w, thumb.h], [640, 400]);
    assert.match(r.stdout, /cut out by .*(Vision|border colour)/);
    assert.match(r.stdout, /Placement \(chin at [\d.]+ of the character's height/);
    assert.match(r.stdout, /desktop +height [\d.]+svh, y 8svh, x 50%/);
    assert.ok(readTheme(at, 'dunes').theme, 'valid');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('generated poses: each is cut out and aligned onto idle\'s canvas; one that drifts is idle with a note; a second run takes them from the cache', { skip: noTool }, async () => {
  const dir = tmp();
  try {
    const files = inputs(dir), data = join(dir, 'data');
    // the model draws the figure off to one side (moved 30px): alignment puts it back where idle stands
    writeFileSync(join(dir, 'moved.png'), figure(30));
    const bin = fakeCodex(dir, join(dir, 'drift.png'));
    const args = ['--id', 'dunes', '--name', 'Dunes', '--background', files.background, '--character', files.character, '--data', data, '--codex', bin];
    let r = await cli(args, { FAKE_DRIFT: 'listen', FAKE_POSE: join(dir, 'moved.png') });
    assert.equal(r.code ?? 0, 0, r.stderr);
    const at = join(data, 'themes', 'dunes');
    const m = JSON.parse(readFileSync(join(at, 'theme.json'), 'utf8'));
    assert.deepEqual(m.character.poses, { idle: 'idle.png', talk: 'talk.png', work: 'work.png' }, 'listen drifted, so it is idle');
    assert.match(r.stdout, /listen drifted from idle \(its silhouette overlaps idle's \d+%/);
    const idle = await tool('info', join(at, 'idle.png'));
    for (const pose of ['talk', 'work']) {
      const p = await tool('info', join(at, `${pose}.png`));
      assert.deepEqual([p.w, p.h], [idle.w, idle.h], `${pose} is on idle's canvas`);
      for (const k of [0, 1, 2, 3]) assert.ok(Math.abs(p.bbox[k] - idle.bbox[k]) <= Math.max(4, idle.h * 0.03), `${pose} stands where idle does: ${p.bbox} vs ${idle.bbox}`);
    }
    const calls = readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n');
    assert.equal(calls.length, 3);
    for (const c of calls) assert.match(c, /^exec --sandbox workspace-write --skip-git-repo-check -i \S+figure\.png -- Edit the attached image/);
    // again: from the cache, no new calls; --redraw listen asks for that one only
    r = await cli([...args, '--force', '--redraw', 'listen']);
    assert.equal(r.code ?? 0, 0, r.stderr);
    assert.match(r.stdout, /talk: from the cache/, r.stdout);
    assert.equal(readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n').length, 4);
    assert.deepEqual(JSON.parse(readFileSync(join(at, 'theme.json'), 'utf8')).character.poses, { idle: 'idle.png', talk: 'talk.png', work: 'work.png', listen: 'listen.png' }, 'drawn again without the drift, listen is kept');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('codex failing or missing: the theme is still made, every pose idle, with a note for each', { skip: noTool }, async () => {
  const dir = tmp();
  try {
    const files = inputs(dir), data = join(dir, 'data');
    const bin = fakeCodex(dir, join(dir, 'drift.png'));
    let r = await cli(['--id', 'fails', '--name', 'Fails', '--background', files.background, '--character', files.character, '--data', data, '--codex', bin], { FAKE_FAIL: '1' });
    assert.equal(r.code ?? 0, 0, r.stderr);
    for (const pose of ['talk', 'work', 'listen']) assert.match(r.stdout, new RegExp(`${pose} couldn't be drawn \\(codex failed \\(exit 1\\)\\), so ${pose} is idle`));
    assert.deepEqual(JSON.parse(readFileSync(join(data, 'themes', 'fails', 'theme.json'), 'utf8')).character.poses, { idle: 'idle.png' });
    r = await cli(['--id', 'nocodex', '--name', 'No codex', '--background', files.background, '--character', files.character, '--data', data, '--codex', join(dir, 'not-here')]);
    assert.equal(r.code ?? 0, 0, r.stderr);
    assert.match(r.stdout, /codex isn't here or doesn't run, so talk, work and listen are idle/);
    assert.deepEqual(listThemes(data).themes.map(t => t.id), ['star-quest', 'space', 'fails', 'nocodex']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a white robot drawn on a white sheet: what its outline encloses stays opaque (helmet ring, arms, legs, feet), the sheet round it goes, and the tool says it is the risky case', { skip: noTool }, async () => {
  const dir = tmp();
  try {
    const inside = { 'helmet ring': [150, 43], 'left arm': [79, 260], 'right arm': [221, 260], 'left leg': [125, 370], 'right leg': [175, 370], 'left foot': [104, 420], 'torso': [150, 260], 'face': [150, 130], 'neck': [150, 180] };
    const outside = { 'top corner': [20, 20], 'beside the helmet': [60, 110], 'between the legs': [150, 380], 'under the arm': [50, 330], 'beside the torso': [270, 260] };
    const { c, rgba } = await cutAndSample(dir, 'robot', robotAt, [...Object.values(inside), ...Object.values(outside)]);
    Object.keys(inside).forEach((k, i) => assert.ok(rgba[i][3] > 240 && rgba[i][0] > 230, `the robot's ${k} is opaque white: ${rgba[i]}`));
    Object.keys(outside).forEach((k, i) => assert.ok(rgba[Object.keys(inside).length + i][3] < 24, `${k} is clear: ${rgba[Object.keys(inside).length + i]}`));
    assert.equal(c.backdrop, '#ffffff');
    assert.ok(c.pale > MAX_PALE, `most of the robot is the sheet's colour: ${c.pale}`);
    assert.ok(c.holes <= MAX_HOLES, `nothing Vision called the robot was cleared: ${c.holes}`);
    // a flat colour far from white and from the dark outline
    assert.match(c.contrast, /^#(00ff00|ff00ff|0000ff|00ffff|ff0000)$/);

    // through the command: a note says what to do, and the poses are asked for on that flat colour, not "the same background"
    const data = join(dir, 'data');
    writeFileSync(join(dir, 'dusk.png'), dusk());
    const bin = fakeCodex(dir, join(dir, 'robot.png'));
    const r = await cli(['--id', 'robot', '--name', 'Robot', '--background', join(dir, 'dusk.png'), '--character', join(dir, 'robot.png'), '--data', data, '--codex', bin]);
    assert.equal(r.code ?? 0, 0, r.stderr);
    assert.match(r.stdout, /the character is much the colour of its background \(\d+% of it is #ffffff\).*A picture on a contrasting plain background .* or with a transparent background, cuts out cleanly/);
    assert.match(r.stdout, new RegExp(`Poses, drawn by codex from the character picture, on a flat \\w[\\w ]* \\(${c.contrast}\\) backdrop`));
    const calls = readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n');
    assert.equal(calls.length, 3);
    for (const call of calls) { assert.match(call, new RegExp(`Replace the background with a solid, flat [\\w ]+ \\(${c.contrast}\\)`)); assert.doesNotMatch(call, /same background/); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the Dunes case still cuts out as before: the sheet between locks of hair is cleared through their soft mouths, no pale fringe is left, and no note', { skip: noTool }, async () => {
  const dir = tmp();
  try {
    const slits = [108, 138, 168, 198].flatMap(x => [[x + 3, 76], [x + 3, 80]]);
    const solid = [[90, 100], [150, 160], [150, 300], [123, 100]];
    // the hair's top edge, every pixel along it: the soft rim and the slits' mouths are hair or clear, never pale and solid
    const rim = Array.from({ length: 142 }, (_, i) => [79 + i, 69]).concat(Array.from({ length: 142 }, (_, i) => [79 + i, 71]));
    const { c, rgba } = await cutAndSample(dir, 'curls', curlsAt, [...slits, ...solid, ...rim]);
    slits.forEach((p, i) => assert.ok(rgba[i][3] < 24, `the sheet between the locks at ${p} is clear: ${rgba[i]}`));
    solid.forEach((p, i) => assert.ok(rgba[slits.length + i][3] > 240, `the hair, face and coat at ${p} are opaque: ${rgba[slits.length + i]}`));
    rim.forEach((p, i) => {
      const [r8, g8, b8, a] = rgba[slits.length + solid.length + i];
      assert.ok(a < 24 || Math.min(r8, g8, b8) * a / 255 < 200, `no pale fringe at ${p}: ${[r8, g8, b8, a]}`);
    });
    assert.ok(c.pale < MAX_PALE && c.holes <= MAX_HOLES, `not the risky case: ${JSON.stringify(c)}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
