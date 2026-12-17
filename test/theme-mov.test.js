// Transparent video poses on WebKit (server/theme.js movBeside, public/theme-boot.js isWebKit and forEngine, docs/themes.md):
// a theme ships x.mov (HEVC with alpha) beside x.webm (VP9 with alpha); WebKit (Safari, every iPhone browser) plays the
// .mov, every other browser the webm, and WebKit with no .mov shows a still, never a video in a box. The server pairs and
// serves the .mov (video/quicktime, with Range: iOS asks for video in ranges); the choice runs in a bare VM. No Claude usage.
// protects: "On iPhone Safari, Home shows a theme's video pose as a dark rectangle behind the figure" (quest, 12/17)
// fails_when: a .mov beside a webm is not found or served, is served without ranges or as the wrong type, Chrome is handed
//   the .mov, WebKit the webm, a WebKit with no .mov plays the webm anyway, or a moment without a .mov plays on WebKit
// seam=config dir (a temp one); public/theme-boot.js in node:vm
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import vm from 'node:vm';
import { readTheme, themeFile } from '../server/theme.js';
import { startServer } from '../server/index.js';
import { NO_SKILLS } from './demo.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const MOVBYTES = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));
const FILES = { 'bg.png': PNG, 'still.png': PNG, 'idle.webm': 'w', 'idle.mov': MOVBYTES, 'talk.webm': 'w', 'wave.mp4': 'm', 'blink.webm': 'w', 'blink.mov': 'q', 'tilt.webm': 'w', 'stray.mov': 'q' };
function themeDir(character, files = FILES) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-mov-'));
  const at = join(dir, 'themes', 'clear');
  mkdirSync(at, { recursive: true });
  for (const [n, b] of Object.entries(files)) writeFileSync(join(at, n), b);
  writeFileSync(join(at, 'theme.json'), JSON.stringify({ name: 'Clear', background: 'bg.png', character }));
  return { dir, at };
}
const read = character => { const { dir, at } = themeDir(character); try { return readTheme(at, 'clear'); } finally { rmSync(dir, { recursive: true, force: true }); } };
const path = u => u && u.replace(/\?.*/, '');
const boot = () => {
  const sandbox = { window: {}, document: { documentElement: { dataset: {}, style: {} } } };
  vm.runInNewContext(readFileSync(new URL('../public/theme-boot.js', import.meta.url), 'utf8'), sandbox);
  return sandbox.window.starQuestTheme;
};

test('a webm pose with an .mov beside it carries the .mov; one without, and an mp4, do not; a still pose is unchanged', () => {
  const { theme, error } = read({ poses: { idle: 'idle.webm', talk: 'talk.webm', work: 'wave.mp4', listen: 'still.png' } });
  assert.equal(error, undefined);
  const { idle, talk, work, listen } = theme.poses;
  assert.equal(path(idle.src), '/themes/clear/idle.webm');
  assert.equal(path(idle.mov), '/themes/clear/idle.mov');
  assert.match(idle.mov, /\?v=\d+$/, 'cache-busted like every theme file');
  assert.equal(talk.mov, undefined, 'no talk.mov in the folder');
  assert.equal(work.mov, undefined, 'an mp4 has no alpha to keep');
  assert.deepEqual(Object.keys(listen).sort(), ['frag', 'src', 'svg', 'video']);
});

test('a still with moments carries each moment\'s .mov, null where there is none; none at all, no movs', () => {
  const { theme } = read({ poses: { idle: { still: 'still.png', moments: ['blink.webm', 'tilt.webm', 'wave.mp4'] }, talk: { still: 'still.png', moments: ['tilt.webm'] } } });
  assert.deepEqual(theme.poses.idle.movs.map(path), ['/themes/clear/blink.mov', null, null]);
  assert.equal(theme.poses.talk.movs, undefined);
});

test('the .mov is served as video/quicktime with ranges; one beside no named webm is not served', async () => {
  const { dir } = themeDir({ poses: { idle: 'idle.webm' } });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'clear' }));
  assert.equal(themeFile(dir, 'clear', 'idle.mov').type, 'video/quicktime');
  assert.equal(themeFile(dir, 'clear', 'stray.mov'), null, 'no clear.webm names it');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const get = (p, headers = {}) => fetch(`http://127.0.0.1:${app.port}${p}`, { headers: { cookie: app.cookie, ...headers } });
  try {
    const whole = await get('/themes/clear/idle.mov');
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get('content-type'), 'video/quicktime');
    assert.equal(whole.headers.get('accept-ranges'), 'bytes');
    assert.equal(Buffer.from(await whole.arrayBuffer()).length, MOVBYTES.length);
    const part = await get('/themes/clear/idle.mov', { range: 'bytes=0-1' }); // Safari's first ask for a video
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-1/${MOVBYTES.length}`);
    assert.deepEqual([...Buffer.from(await part.arrayBuffer())], [0, 1]);
    const mid = await get('/themes/clear/idle.mov', { range: 'bytes=1000-1003' });
    assert.equal(mid.status, 206);
    assert.deepEqual([...Buffer.from(await mid.arrayBuffer())], [...MOVBYTES.subarray(1000, 1004)]);
    assert.equal((await get('/themes/clear/stray.mov')).status, 404);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('WebKit is told by the engine: Safari, iOS Chrome and Firefox are; Chrome, Edge and Firefox on a desktop are not', () => {
  const { isWebKit } = boot();
  const safariMac = { vendor: 'Apple Computer, Inc.' }, iosChrome = { vendor: 'Apple Computer, Inc.' }; // CriOS, FxiOS: WebKit's vendor
  assert.equal(isWebKit(safariMac, { GestureEvent: function () {} }), true);
  assert.equal(isWebKit(iosChrome, {}), true);
  assert.equal(isWebKit({ vendor: '' }, { GestureEvent: function () {} }), true, 'GestureEvent: Safari only');
  assert.equal(isWebKit({ vendor: '' }, { CSS: { supports: (p) => p === '-webkit-touch-callout' } }), true, 'iOS\'s -webkit-touch-callout');
  assert.equal(isWebKit({ vendor: 'Google Inc.' }, { CSS: { supports: () => false } }), false, 'Chrome, Edge (Chrome on a Mac too, whatever it says of hvc1)');
  assert.equal(isWebKit({ vendor: '' }, { CSS: { supports: () => false } }), false, 'Firefox on a desktop');
  assert.equal(isWebKit(undefined, {}), false, 'no navigator (a test VM)');
});

test('the choice: Chrome keeps the webm; WebKit plays the .mov, or with none a still, never the webm', () => {
  const { forEngine: inVm } = boot();
  const forEngine = (...a) => { const r = inVm(...a); return r === a[0] ? r : JSON.parse(JSON.stringify(r)); }; // out of the VM's realm
  const webm = { src: '/themes/t/talk.webm?v=1', frag: '', video: true, svg: false };
  const withMov = { ...webm, src: '/themes/t/idle.webm?v=1', mov: '/themes/t/idle.mov?v=2' };
  const still = { src: '/themes/t/still.png?v=1', frag: '', video: false, svg: false };
  const moments = { ...still, moments: ['/themes/t/blink.webm?v=1', '/themes/t/tilt.webm?v=1', '/themes/t/wave.mp4?v=1'], movs: ['/themes/t/blink.mov?v=1', null, null], every: [3, 12] };

  // Chrome (and every browser that is not WebKit): exactly as the theme gives it
  assert.equal(forEngine(withMov, { idle: withMov }, false), withMov);
  assert.equal(forEngine(webm, { idle: still }, false), webm);
  assert.equal(forEngine(moments, { idle: moments }, false), moments);

  // WebKit with a .mov
  assert.deepEqual(forEngine(withMov, { idle: withMov }, true), { ...withMov, src: '/themes/t/idle.mov?v=2' });
  // WebKit, a webm with none: the idle still, or the still of an idle with moments (its moments as WebKit plays them)
  assert.deepEqual(forEngine(webm, { idle: still }, true), still);
  const fromMoments = forEngine(webm, { idle: moments }, true);
  assert.equal(fromMoments.src, still.src);
  assert.equal(fromMoments.video, false);
  assert.deepEqual(fromMoments.moments, ['/themes/t/blink.mov?v=1', '/themes/t/wave.mp4?v=1']);
  // WebKit, a webm idle with no .mov and no picture to fall back on: nothing, never the box
  const bare = forEngine(webm, { idle: webm }, true);
  assert.equal(bare.none, true);
  assert.equal(bare.video, false);
  assert.equal(forEngine(webm, { idle: { ...webm, src: '/themes/t/other.webm' } }, true).none, true, 'an idle webm with no .mov either');
  // WebKit, a webm with none and an idle that plays there: the idle as WebKit shows it (review: Vega vanished while talking)
  assert.deepEqual(forEngine(webm, { idle: withMov }, true), { ...withMov, src: '/themes/t/idle.mov?v=2' }, 'idle\'s .mov');
  const idleMp4 = { ...webm, src: '/themes/t/idle.mp4?v=1' };
  assert.deepEqual(forEngine(webm, { idle: idleMp4 }, true), idleMp4, 'an idle mp4');
  // an mp4 has no alpha in any browser: as it is
  const mp4 = { ...webm, src: '/themes/t/wave.mp4?v=1' };
  assert.equal(forEngine(mp4, { idle: still }, true), mp4);

  // WebKit, moments: the ones with a .mov play it, a webm with none is left out, an mp4 stays
  assert.deepEqual(forEngine(moments, {}, true), { ...still, moments: ['/themes/t/blink.mov?v=1', '/themes/t/wave.mp4?v=1'], every: [3, 12] });
  // none left: the still alone
  const only = { ...still, moments: ['/themes/t/tilt.webm?v=1'], every: [3, 12] };
  assert.deepEqual(forEngine(only, {}, true), still);
  // a still or an SVG is untouched
  assert.equal(forEngine(still, {}, true), still);
});
