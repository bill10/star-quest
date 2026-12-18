// A pose can be a still with moments (server/theme.js momentsPose, public/theme-boot.js momentClock and fillMoments,
// docs/themes.md): theme.json's { "still", "moments", "every" } read, checked and served; and the clock that holds the still
// and plays one moment now and then, run on a fake clock in a bare VM (no browser). No Claude usage.
// protects: "No one will move all the time and then repeat… She doesn't have to move… micro movements like blink eyes… at
//   random intervals" (owner, of a theme whose character is a filmed person)
// fails_when: a still-with-moments pose is refused or served wrong, a bad one breaks a page instead of being skipped with its
//   reason, a plain-file pose changes, a moment plays before a wait in range, twice in a row, on through a pose change, or
//   at all with reduced motion
// seam=config dir (a temp one); public/theme-boot.js in node:vm with a fake clock
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import vm from 'node:vm';
import { listThemes, MOMENTS_EVERY, readTheme, themeFile } from '../server/theme.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FILES = { 'bg.png': PNG, 'me.png': PNG, 'idle.png': PNG, 'face.webp': PNG, 'blink.webm': 'x', 'tilt.webm': 'x', 'smile.mp4': 'x', 'notes.txt': 'x', 'idle.svg': '<svg/>' };
function themeDir(character, files = FILES) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-moments-'));
  const at = join(dir, 'themes', 'film');
  mkdirSync(at, { recursive: true });
  for (const [n, b] of Object.entries(files)) writeFileSync(join(at, n), b);
  writeFileSync(join(at, 'theme.json'), JSON.stringify({ name: 'Film', background: 'bg.png', character }));
  return { dir, at };
}
const read = character => { const { dir, at } = themeDir(character); try { return readTheme(at, 'film'); } finally { rmSync(dir, { recursive: true, force: true }); } };
const path = u => u.replace(/\?.*/, '');

test('a pose given as { still, moments, every } is read as a still pose with its moments; a plain file is as it was', () => {
  const { theme, error } = read({ poses: { idle: { still: 'idle.png', moments: ['blink.webm', 'tilt.webm', 'smile.mp4'], every: [4, 14] }, talk: 'me.png', work: { still: 'face.webp', moments: ['blink.webm'] } }, motion: 'portrait' });
  assert.equal(error, undefined);
  const { idle, talk, work, listen } = theme.poses;
  assert.equal(path(idle.src), '/themes/film/idle.png');
  assert.deepEqual([idle.frag, idle.video, idle.svg], ['', false, false], 'shown as a still: Settings\' thumbnail, data-figure "picture" and motion read it so');
  assert.deepEqual(idle.moments.map(path), ['/themes/film/blink.webm', '/themes/film/tilt.webm', '/themes/film/smile.mp4']);
  assert.deepEqual(idle.every, [4, 14]);
  assert.deepEqual(work.every, MOMENTS_EVERY, 'every left out: a natural 3 to 12 seconds');
  assert.deepEqual(MOMENTS_EVERY, [3, 12]);
  assert.deepEqual(read({ poses: { idle: { still: 'idle.png', moments: ['blink.webm'], every: [0, 0] } } }).theme.poses.idle.every, [0, 0], 'back to back');
  assert.deepEqual(read({ poses: { idle: { still: 'idle.png', moments: ['blink.webm'], every: [0, 600] } } }).theme.poses.idle.every, [0, 600]);
  assert.equal(read({ poses: { idle: 'idle.png' }, motion: 'alive' }).theme.motion, 'alive');
  assert.match(read({ poses: { idle: 'idle.png' }, motion: 'wobble' }).error, /character\.motion: "wobble" is not a motion; it is one of portrait, alive, none/);
  assert.deepEqual(listen, idle, 'a pose left out is idle, moments and all');
  assert.deepEqual(Object.keys(talk).sort(), ['frag', 'src', 'svg', 'video'], 'a plain file: exactly the fields it always had');
  assert.equal(path(talk.src), '/themes/film/me.png');
  assert.equal(theme.motion, 'portrait', 'motion is its own thing');
});

test('the still and its moments are served like any pose file, and only the ones theme.json names', () => {
  const { dir } = themeDir({ poses: { idle: { still: 'idle.png', moments: ['blink.webm', 'smile.mp4'] } } });
  try {
    assert.deepEqual(listThemes(dir).skipped, []);
    assert.equal(themeFile(dir, 'film', 'idle.png').type, 'image/png');
    assert.equal(themeFile(dir, 'film', 'blink.webm').type, 'video/webm');
    assert.equal(themeFile(dir, 'film', 'smile.mp4').type, 'video/mp4');
    assert.equal(themeFile(dir, 'film', 'tilt.webm'), null, 'in the folder but not named');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a broken still-with-moments pose skips the theme, with its reason in words', () => {
  const m = (v, extra = {}) => ({ poses: { idle: 'me.png', talk: v, ...extra } });
  const bad = [
    [m({ moments: ['blink.webm'] }), /character\.poses\.talk\.still: the picture held between moments is needed/],
    [m({ still: 'idle.svg', moments: ['blink.webm'] }), /character\.poses\.talk\.still: idle\.svg is a \.svg; it can be \.png \.webp \.jpg \.jpeg/],
    [m({ still: 'blink.webm', moments: ['blink.webm'] }), /talk\.still: blink\.webm is a \.webm/],
    [m({ still: 'gone.png', moments: ['blink.webm'] }), /talk\.still: gone\.png is not in the folder/],
    [m({ still: 'idle.png' }), /talk\.moments: a list of 1 to 12 short clips/],
    [m({ still: 'idle.png', moments: [] }), /talk\.moments: a list of 1 to 12/],
    [m({ still: 'idle.png', moments: 'blink.webm' }), /talk\.moments: a list of 1 to 12/],
    [m({ still: 'idle.png', moments: Array(13).fill('blink.webm') }), /talk\.moments: a list of 1 to 12/],
    [m({ still: 'idle.png', moments: ['blink.webm', 'idle.png'] }), /talk\.moments\[1\]: idle\.png is a \.png; it can be \.webm \.mp4/],
    [m({ still: 'idle.png', moments: ['gone.webm'] }), /talk\.moments\[0\]: gone\.webm is not in the folder/],
    [m({ still: 'idle.png', moments: ['../x.webm'] }), /talk\.moments\[0\]: .* is not a file name in the theme's folder/],
    [m({ still: 'idle.png', moments: ['blink.webm'], every: [9, 3] }), /talk\.every: \[least, most\] seconds between moments, from 0 \(back to back\) to 600, the least first/],
    [m({ still: 'idle.png', moments: ['blink.webm'], every: [-0.1, 3] }), /talk\.every/],
    [m({ still: 'idle.png', moments: ['blink.webm'], every: [-2, -1] }), /talk\.every/],
    [m({ still: 'idle.png', moments: ['blink.webm'], every: [3, 9000] }), /talk\.every/],
    [m({ still: 'idle.png', moments: ['blink.webm'], every: 5 }), /talk\.every/],
    [m({ still: 'idle.png', moments: ['blink.webm'], every: ['3', 9] }), /talk\.every/],
    [m({ still: 'idle.png', moments: ['blink.webm'], loop: true }), /character\.poses\.talk: loop is not part of a pose/],
    [m(['idle.png']), /character\.poses\.talk: .* is not a file name/],
  ];
  for (const [character, why] of bad) assert.match(read(character).error ?? '(read)', why, JSON.stringify(character));
  // and the folder is listed as skipped, never a broken page
  const { dir } = themeDir(m({ still: 'idle.png', moments: [] }));
  try {
    const { themes, skipped } = listThemes(dir);
    assert.ok(!themes.some(t => t.id === 'film'));
    assert.match(skipped.find(s => s.id === 'film').error, /moments: a list/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The page's theme script in a bare VM: only its momentClock is used, on a fake clock
function bootClock() {
  const sandbox = { window: {}, document: { documentElement: { dataset: {}, style: {} } } };
  vm.runInNewContext(readFileSync(new URL('../public/theme-boot.js', import.meta.url), 'utf8'), sandbox);
  return sandbox.window.starQuestTheme.momentClock;
}
// A fake clock and a pose on the page: what plays, when, and whether it's shown
function rig(pose, { shown = true, reduced = false, rolls } = {}) {
  let now = 0, seq = 0, roll = 0;
  const timers = new Map(), log = [];
  const s = { shown, reduced, playing: null, log, get now() { return now; }, timers };
  const random = () => (rolls ? rolls[roll++ % rolls.length] : (Math.sin(++roll * 12.9898) * 43758.5453 % 1 + 1) % 1);
  const h = {
    wait: (f, ms) => { const id = ++seq; timers.set(id, { at: now + ms, f, ms }); return id; },
    unwait: id => timers.delete(id),
    random,
    shown: () => s.shown, reduced: () => s.reduced,
    play: (i, done, next) => { s.playing = { i, done, next }; log.push({ i, at: now }); },
    cut: () => { log.push({ cut: s.playing.i, at: now }); s.playing = null; },
  };
  // runs the clock forward to t, firing timers in order
  s.to = t => {
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > t) break;
      timers.delete(next[0]); now = next[1].at; next[1].f();
    }
    now = t;
  };
  // the moment that is playing ends (its clip's ended), after its length
  s.end = (len = 1000, failed = false) => { now += len; const p = s.playing; s.playing = null; p.done(failed); };
  s.clock = bootClock()(pose, h);
  return s;
}
const POSE = { src: '/idle.png', moments: ['/blink.webm', '/tilt.webm', '/smile.webm'], every: [4, 14] };

test('the still is held, and a moment plays only after a random wait within every', () => {
  const s = rig(POSE);
  assert.equal(s.log.length, 0, 'nothing plays at once: the still first');
  const [{ ms }] = [...s.timers.values()];
  assert.ok(ms >= 4000 && ms <= 14000, `waits ${ms}ms`);
  s.to(ms - 1);
  assert.equal(s.log.length, 0, 'still held until the wait is up');
  s.to(ms);
  assert.equal(s.log.length, 1, 'then one moment');
  assert.equal(s.timers.size, 0, 'no new wait while it plays: one moment at a time');
  s.end(1200);
  assert.equal(s.timers.size, 1, 'back to the still, and a new wait');
  // over many: every wait in range, from a moment's end to the next one's start
  let last = s.now;
  for (let k = 0; k < 200; k++) {
    s.to(s.now + 20000);
    const gap = s.log.at(-1).at - last;
    assert.ok(gap >= 4000 && gap <= 14000, `gap ${gap}`);
    s.end(800); last = s.now;
  }
  // the edges of the range: random() 0 waits every[0], near 1 waits every[1]
  for (const [r, want] of [[0, 4000], [0.999999, 14000]]) {
    const e = rig(POSE, { rolls: [r] });
    assert.ok(Math.abs([...e.timers.values()][0].ms - want) < 1, `${r} → ${want}`);
  }
});

test('never the same moment twice in a row, and every moment gets its turn', () => {
  const s = rig(POSE);
  const seen = new Set();
  for (let k = 0; k < 300; k++) { s.to(s.now + 15000); s.end(); }
  const order = s.log.map(l => l.i);
  assert.equal(order.length, 300);
  for (let k = 1; k < order.length; k++) assert.notEqual(order[k], order[k - 1], `twice in a row at ${k}`);
  for (const i of order) seen.add(i);
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
  // even when the dice land on the one just played: it is skipped over
  const d = rig({ ...POSE, moments: ['/a.webm', '/b.webm'] }, { rolls: [0] });
  for (let k = 0; k < 6; k++) { d.to(d.now + 15000); d.end(); }
  assert.deepEqual(d.log.map(l => l.i), [0, 1, 0, 1, 0, 1]);
  // one moment only: it is all there is, so it plays each time
  const one = rig({ ...POSE, moments: ['/blink.webm'] });
  for (let k = 0; k < 3; k++) { one.to(one.now + 15000); one.end(); }
  assert.deepEqual(one.log.map(l => l.i), [0, 0, 0]);
});

test('a pose change cuts a moment short at once; shown again, the pose waits afresh, never opening on a moment', () => {
  const s = rig(POSE);
  s.to(15000);
  assert.ok(s.playing, 'a moment is playing');
  const i = s.playing.i;
  s.shown = false; s.clock.check(); // talk, work or listen took over
  assert.deepEqual(s.log.at(-1), { cut: i, at: s.now }, 'cut at once');
  s.to(s.now + 60000);
  assert.equal(s.log.length, 2, 'nothing plays while hidden');
  const back = s.now;
  s.shown = true; s.clock.check();
  const [{ at }] = [...s.timers.values()];
  assert.ok(at - back >= 4000, 'a fresh wait from when it shows again');
  s.to(at);
  assert.equal(s.log.length, 3);
  // one hidden by the page's own styles when it came due (no check yet): no moment, and shown again it waits afresh
  s.end();
  s.shown = false; s.to(s.now + 20000);
  assert.equal(s.log.length, 3, 'came due hidden: no moment');
  s.shown = true; s.clock.check();
  const [{ at: again }] = [...s.timers.values()];
  assert.ok(again - s.now >= 4000);
  // a hidden pose's clock never starts one
  const hidden = rig(POSE, { shown: false });
  hidden.to(100000);
  assert.equal(hidden.log.length, 0);
  // but shown with no check (a face appended after it was dressed, a dialog opened): it notices at its next look, waits
  // afresh, and then a moment plays
  hidden.shown = true;
  const noticed = [...hidden.timers.values()][0].at;
  hidden.to(noticed);
  assert.equal(hidden.log.length, 0, 'found shown: a fresh wait first, never opening on a moment');
  hidden.to(hidden.now + 14000);
  assert.equal(hidden.log.length, 1, 'then it comes to life');
  // stop (the theme changed): nothing is left waiting or playing
  const gone = rig(POSE);
  gone.to(20000);
  gone.clock.stop();
  assert.ok('cut' in gone.log.at(-1));
  assert.equal(gone.timers.size, 0);
  gone.clock.check();
  assert.equal(gone.timers.size, 1, 'and checked again while shown, it waits afresh');
});

test('reduced motion: the still only, no moments, and turning it on mid-moment cuts it', () => {
  const s = rig(POSE, { reduced: true });
  s.to(10 * 60000);
  assert.deepEqual([s.log.length, s.timers.size], [0, 0]);
  s.reduced = false; s.clock.check();
  s.to(s.now + 15000);
  assert.equal(s.log.length, 1);
  s.reduced = true; s.clock.check();
  assert.ok('cut' in s.log.at(-1));
  s.to(s.now + 10 * 60000);
  assert.equal(s.log.length, 2);
  // a moment that ends after it was cut is ignored: no new wait
  assert.equal(s.timers.size, 0);
});

test('every [0, 0]: back to back, each moment told the next one ahead, never the same twice in a row', () => {
  const s = rig({ ...POSE, every: [0, 0] });
  assert.equal(s.log.length, 1, 'one starts as the pose shows');
  for (let k = 0; k < 200; k++) {
    const { i, next } = s.playing;
    assert.notEqual(next, i, 'the next is another one');
    assert.equal(s.timers.size, 0);
    s.end(700);
    assert.deepEqual(s.log.at(-1), { i: next, at: s.now }, 'the one it was told, in the same instant the last one ended');
  }
  assert.deepEqual([...new Set(s.log.map(l => l.i))].sort(), [0, 1, 2]);
});

test('every [0, 0]: cut by a pose change, up at once when the pose is back; a hidden pose never spins; none with reduced motion', () => {
  const s = rig({ ...POSE, every: [0, 0] });
  const { i } = s.playing, stale = s.playing.done;
  s.shown = false; s.clock.check();
  assert.deepEqual(s.log.at(-1), { cut: i, at: s.now });
  stale(); // the cut one's end, late
  s.to(s.now + 10000);
  assert.equal(s.log.length, 2, 'nothing while hidden');
  assert.ok([...s.timers.values()].every(t => t.ms >= 500), 'it looks again now and then, not in a loop');
  s.shown = true; s.clock.check();
  assert.equal(s.log.at(-1).at, s.now, 'at once');
  assert.notEqual(s.log.at(-1).i, i, 'and not the one that was cut');
  s.reduced = true; s.clock.check();
  assert.ok('cut' in s.log.at(-1));
  const n = s.log.length;
  s.to(s.now + 60000);
  assert.deepEqual([s.log.length, s.timers.size], [n, 0]);
  const off = rig({ ...POSE, every: [0, 0] }, { reduced: true });
  off.to(60000);
  assert.deepEqual([off.log.length, off.timers.size], [0, 0]);
  // a browser that refuses to play: tried again in a second, never in a loop
  const bad = rig({ ...POSE, every: [0, 0] });
  bad.end(0, true);
  assert.equal(bad.log.length, 1);
  bad.to(999); assert.equal(bad.log.length, 1);
  bad.to(1000); assert.equal(bad.log.length, 2);
});
