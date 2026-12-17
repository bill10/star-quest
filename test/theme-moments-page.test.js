// A still-with-moments pose on a real page (public/theme-boot.js fillMoments, docs/mocks/mock.css [data-moments]): headless
// Chrome (test/chrome.js), the real server, a made-up theme of a flat drawn placeholder face (test/fixtures/moments: a still
// and two clips that begin and end on it, made with ffmpeg). No Claude usage.
// protects: a filmed character that holds still and now and then blinks or smiles, swapping invisibly, never a looping video
// fails_when: the pose isn't drawn at the still's size where its <img> was, a moment isn't drawn over the still or isn't taken
//   away when it ends, a pose change leaves it playing, or it plays under reduced motion
// seam=config dir (a temp one); test/fixtures/moments
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = new URL('./fixtures/moments/', import.meta.url).pathname;

test('a still with moments: drawn as the still, a moment now and then over it and gone when it ends, cut by a pose change, never with reduced motion', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-moments-page-')), at = join(dir, 'themes', 'film');
  mkdirSync(at, { recursive: true });
  for (const f of ['idle.png', 'blink.webm', 'smile.webm']) copyFileSync(join(FIX, f), join(at, f));
  copyFileSync(join(FIX, 'idle.png'), join(at, 'bg.png'));
  writeFileSync(join(at, 'theme.json'), JSON.stringify({ name: 'Film', background: 'bg.png', character: {
    alt: 'A drawn placeholder face', poses: { idle: { still: 'idle.png', moments: ['blink.webm', 'smile.webm'], every: [0.5, 0.8] }, talk: 'idle.png' },
    placement: { avatar: { height: '15rem', y: '6px' } } } }));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'film', themeIdsFor: 'film' }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  const on = 'document.querySelectorAll(".portrait:not(.talk):not(.work):not(.listen) video[data-on]").length';
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1000, height: 800 });
    const idle = 'document.querySelector(".portrait:not(.talk):not(.work):not(.listen)")';
    await page.until(`${idle}?.tagName === "SPAN" && ${idle}.style.aspectRatio`);
    assert.deepEqual(await page.evaluate(`(e => [e.className, e.dataset.pose, e.getAttribute("role"), e.getAttribute("aria-label"), [...e.children].map(c => c.tagName + " " + new URL(c.src).pathname), [...e.querySelectorAll("video")].map(v => [v.muted, v.loop, v.autoplay, v.preload, v.getAttribute("aria-hidden")])])(${idle})`),
      ['portrait', 'idle', 'img', 'A drawn placeholder face', ['IMG /themes/film/idle.png', 'VIDEO /themes/film/blink.webm', 'VIDEO /themes/film/smile.webm'], [[true, false, false, 'auto', 'true'], [true, false, false, 'auto', 'true']]]);
    // drawn where the <img> was, at the theme's placement and the still's shape (320×400)
    assert.deepEqual(await page.evaluate(`(r => [r.height, r.width])(${idle}.getBoundingClientRect())`), [240, 192]);
    assert.deepEqual(await page.evaluate(`[...${idle}.children].map(c => (r => [r.width, r.height])(c.getBoundingClientRect()))`), [[192, 240], [192, 240], [192, 240]], 'the clips lie exactly over the still');
    assert.equal(await page.evaluate('document.querySelector(".portrait.talk").tagName'), 'IMG', 'a plain file: an <img> as ever');
    // a moment is drawn over the still, then taken away when it ends; the next one is the other clip
    await page.until(`${on} === 1`, 5000);
    const first = await page.evaluate(`[...${idle}.querySelectorAll("video")].findIndex(v => v.dataset.on != null)`);
    await page.until(`${on} === 0`, 5000);
    await page.until(`${on} === 1`, 5000);
    assert.equal(await page.evaluate(`[...${idle}.querySelectorAll("video")].findIndex(v => v.dataset.on != null)`), 1 - first, 'not the same twice in a row');
    // a pose change: the moment is cut at once (no fade) and the clip rewound; while hidden, none plays
    await page.evaluate('document.body.classList.add("speaking")');
    assert.equal(await page.evaluate(on), 0);
    assert.ok(await page.evaluate(`[...${idle}.querySelectorAll("video")].every(v => v.paused)`));
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(await page.evaluate(`[...${idle}.querySelectorAll("video")].filter(v => !v.paused).length`), 0, 'nothing plays behind the talk pose');
    await page.evaluate('document.body.classList.remove("speaking")');
    await page.until(`${on} === 1`, 5000);
    // reduced motion: the still only
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.until(`${on} === 0`, 2000);
    const seen = await page.evaluate(`new Promise(ok => { let n = 0; const t = setInterval(() => { n += ${idle}.querySelectorAll("video:not([data-on])").length !== 2 || [...${idle}.querySelectorAll("video")].some(v => !v.paused); }, 50); setTimeout(() => { clearInterval(t); ok(n); }, 2000); })`);
    assert.equal(seen, 0, 'no moment in two seconds of reduced motion');
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    // another theme: the span goes back to an <img>, its clock stopped
    await page.evaluate(`fetch('/themes.json').then(r => r.json()).then(d => starQuestTheme.setTheme(d.themes.find(t => t.id === 'space')))`);
    await page.until(`${idle}.tagName === "IMG"`);
    assert.equal(await page.evaluate(`${idle}.style.aspectRatio`), '');
    assert.equal(await page.evaluate(`${idle}.dataset.moments ?? null`), null);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
