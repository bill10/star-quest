// The character reacts as a person on a video call does (server/theme.js eventClips, public/theme-boot.js reactions,
// docs/themes.md "Reactions"): theme.json's character.events read, checked and served; and which pose is due and which one-off
// clip plays, run on a fake clock with a stand-in for the video in a bare VM (no browser). No Claude usage.
// protects: "Think about when you are doing video conference with a person or you are talking face-to-face to a person, how
//   that person will react." (owner)
// fails_when: typing doesn't show listen or it stays past the gap, a send plays no nod, plays it twice or work cuts it, talk
//   waits for a clip, a reply's end plays none, any of it runs with reduced motion or in a hidden tab, a bad events object
//   breaks a page, or a theme without events is handed anything new
// seam=config dir (a temp one); public/theme-boot.js in node:vm with a fake clock
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import vm from 'node:vm';
import { readTheme, themeFile } from '../server/theme.js';

const FILES = ['bg.png', 'idle.png', 'idle.svg', 'loop.webm', 'blink.webm', 'nod.webm', 'nod.mov', 'think.mp4', 'smile.webm', 'notes.txt'];
const IDLE = { still: 'idle.png', moments: ['blink.webm'] };
function withTheme(character, f) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-events-')), at = join(dir, 'themes', 'call');
  mkdirSync(at, { recursive: true });
  for (const n of FILES) writeFileSync(join(at, n), 'x');
  writeFileSync(join(at, 'theme.json'), JSON.stringify({ name: 'Call', background: 'bg.png', character }));
  try { return f(readTheme(at, 'call'), dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const path = u => u?.replace(/\?.*/, '');

test('events are read, paired with their .mov and served; a theme without them has no events', () => {
  withTheme({ poses: { idle: IDLE }, events: { send: 'nod.webm', work: 'think.mp4', replyEnd: 'smile.webm' } }, ({ theme, error }, dir) => {
    assert.equal(error, undefined);
    assert.deepEqual(Object.entries(theme.events).map(([k, e]) => [k, path(e.src), path(e.mov)]),
      [['send', '/themes/call/nod.webm', '/themes/call/nod.mov'], ['work', '/themes/call/think.mp4', undefined], ['replyEnd', '/themes/call/smile.webm', undefined]]);
    assert.equal(themeFile(dir, 'call', 'nod.webm').type, 'video/webm');
    assert.equal(themeFile(dir, 'call', 'nod.mov').type, 'video/quicktime');
    assert.equal(themeFile(dir, 'call', 'loop.webm'), null, 'not named, not served');
  });
  withTheme({ poses: { idle: 'idle.png' }, events: { send: 'nod.webm' } }, ({ theme }) => assert.deepEqual(Object.keys(theme.events), ['send'], 'each is optional; a plain still idle will do'));
  withTheme({ poses: { idle: 'loop.webm' }, events: {} }, ({ theme }) => assert.deepEqual(theme.events, {}, 'empty: listening while you type, no clips'));
  withTheme({ poses: { idle: IDLE } }, ({ theme }) => assert.equal('events' in theme, false));
});

test('a broken events object skips the theme, with its reason in words', () => {
  for (const [events, why, idle = IDLE] of [
    [['nod.webm'], /character\.events: an object of send, work, replyEnd/],
    ['nod.webm', /character\.events: an object/],
    [{ wave: 'nod.webm' }, /character\.events: wave is not an event; they are send, work, replyEnd/],
    [{ send: 'idle.png' }, /character\.events\.send: idle\.png is a \.png; it can be \.webm \.mp4/],
    [{ send: 'nod.mov' }, /character\.events\.send: nod\.mov is a \.mov/],
    [{ work: 'gone.webm' }, /character\.events\.work: gone\.webm is not in the folder/],
    [{ replyEnd: '../x.webm' }, /character\.events\.replyEnd: .* is not a file name/],
    [{ send: ['nod.webm'] }, /character\.events\.send: .* is not a file name/],
    [{ send: 'nod.webm' }, /character\.poses\.idle must be a still picture/, 'loop.webm'],
    [{ send: 'nod.webm' }, /character\.poses\.idle must be a still picture/, 'idle.svg'],
  ]) withTheme({ poses: { idle }, events }, r => assert.match(r.error ?? '(read)', why, JSON.stringify(events)));
});

const boot = () => {
  const sandbox = { window: {}, document: { documentElement: { dataset: {}, style: {} } } };
  vm.runInNewContext(readFileSync(new URL('../public/theme-boot.js', import.meta.url), 'utf8'), sandbox);
  return sandbox.window.starQuestTheme;
};

test('WebKit plays an event\'s .mov, skips a webm with none, and keeps an mp4; the others play the webm', () => {
  const { eventSrc } = boot();
  const webm = { src: '/nod.webm?v=1' }, both = { ...webm, mov: '/nod.mov?v=1' }, mp4 = { src: '/nod.mp4?v=1' };
  assert.deepEqual([both, webm, mp4, undefined].map(e => eventSrc(e, true)), ['/nod.mov?v=1', null, '/nod.mp4?v=1', null]);
  assert.deepEqual([both, webm, mp4].map(e => eventSrc(e, false)), ['/nod.webm?v=1', '/nod.webm?v=1', '/nod.mp4?v=1']);
});

// The page's state, a fake clock and a stand-in for the video. log: every pose shown and clip played or cut, in order
function rig({ has = ['send', 'work', 'replyEnd'], ...state } = {}) {
  let now = 0, seq = 0, shown = null;
  const timers = new Map(), log = [];
  const s = { talking: false, busy: false, voice: false, hidden: false, reduced: false, ...state, log, clip: null };
  const is = k => () => s[k];
  s.r = boot().reactions({
    talking: is('talking'), busy: is('busy'), voice: is('voice'), hidden: is('hidden'), reduced: is('reduced'),
    has: n => has.includes(n),
    play: (n, done) => { s.clip = { n, done }; log.push(`play ${n}`); },
    cut: () => { log.push(`cut ${s.clip.n}`); s.clip = null; },
    show: p => { if (p !== shown) log.push(shown = p); },
    wait: (f, ms) => { timers.set(++seq, { at: now + ms, f }); return seq; }, unwait: id => timers.delete(id),
  });
  s.set = o => { Object.assign(s, o); s.r.check(); };
  s.pass = ms => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.f(); } };
  s.end = () => { const c = s.clip; s.clip = null; c.done(); };
  s.took = () => log.splice(0);
  s.r.check();
  s.took();
  return s;
}

test('typing shows listen, and idle again 4 seconds after the last key, or at once when the box empties', () => {
  const s = rig();
  s.r.typed(); s.pass(3000); s.r.typed(); s.pass(3900);
  assert.deepEqual(s.took(), ['listen'], 'each key starts the gap again');
  s.pass(100);
  assert.deepEqual(s.took(), ['idle']);
  s.r.typed(); s.r.untyped();
  assert.deepEqual(s.took(), ['listen', 'idle']);
  s.pass(10000);
  assert.deepEqual(s.took(), []);
  s.set({ busy: true }); s.r.typed(); s.pass(4000);
  assert.deepEqual(s.took(), ['work', 'listen', 'work'], 'you type while Vega works: it looks up, then goes back to it');
  s.set({ busy: false, voice: true });
  assert.deepEqual(s.took(), ['listen'], 'the mic listening shows it too');
});

test('a send plays the nod once, over idle; work waits for it, then its own clip, then the work pose', () => {
  const s = rig();
  s.r.typed(); s.r.react('send');
  s.set({ busy: true }); s.r.react('work'); s.r.react('send'); s.r.check();
  assert.deepEqual(s.took(), ['listen', 'idle', 'play send'], 'a second send restarts nothing');
  s.end();
  assert.deepEqual(s.took(), ['play work']);
  s.end();
  assert.deepEqual(s.took(), ['work']);
  const plain = rig({ has: ['send'] });
  plain.r.react('send'); plain.set({ busy: true }); plain.r.react('work'); plain.end();
  assert.deepEqual(plain.took(), ['play send', 'work'], 'no work clip: straight to work');
  const quick = rig();
  quick.r.react('send'); quick.set({ busy: true }); quick.r.react('work'); quick.set({ busy: false }); quick.end();
  assert.deepEqual(quick.took(), ['play send'], 'work over before the nod: no look away');
});

test('talk never waits: it cuts any clip; its end plays replyEnd, then idle', () => {
  const s = rig();
  s.r.react('send'); s.set({ busy: true }); s.r.react('work'); s.set({ talking: true, busy: false });
  assert.deepEqual(s.took(), ['play send', 'cut send', 'talk']);
  s.r.react('send');
  assert.deepEqual(s.took(), [], 'no nod over a reply typing');
  s.set({ talking: false });
  assert.deepEqual(s.took(), ['idle', 'play replyEnd']);
  s.r.react('replyEnd');
  assert.deepEqual(s.took(), [], 'never twice at once');
  s.end();
  assert.deepEqual(s.took(), [], 'idle is what shows already');
  s.set({ talking: true }); s.set({ talking: false, busy: true });
  assert.deepEqual(s.took(), ['talk', 'work'], 'work is due: no smile on the way');
});

test('a pose falling due cuts the other clips short', () => {
  const s = rig({ busy: true });
  s.r.react('work'); s.set({ busy: false });
  assert.deepEqual(s.took(), ['idle', 'play work', 'cut work']);
  s.r.react('replyEnd'); s.r.typed();
  assert.deepEqual(s.took(), ['play replyEnd', 'cut replyEnd', 'listen']);
});

test('reduced motion: no clips and no listening to typing; a hidden tab plays nothing', () => {
  const s = rig({ reduced: true });
  s.r.typed(); s.r.react('send'); s.set({ busy: true }); s.r.react('work'); s.set({ busy: false }); s.r.react('replyEnd'); s.set({ talking: true }); s.set({ talking: false });
  assert.deepEqual(s.took(), ['work', 'idle', 'talk', 'idle']);
  s.set({ reduced: false }); s.r.react('send'); s.set({ reduced: true });
  assert.deepEqual(s.took(), ['play send', 'cut send'], 'turned on mid-clip: cut');
  const h = rig({ hidden: true });
  h.r.react('send'); h.r.react('replyEnd');
  assert.deepEqual(h.took(), []);
  h.set({ hidden: false }); h.r.react('send'); h.set({ hidden: true });
  assert.deepEqual(h.took(), ['play send', 'cut send']);
});
