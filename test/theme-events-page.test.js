// The character's reactions on the real Home (public/home.js cue and composing, public/theme-boot.js, docs/mocks/mock.css
// [data-show]): headless Chrome (test/chrome.js), the real server and the scripted Vega, a made-up theme of the drawn
// placeholder face (test/fixtures/moments). No Claude usage.
// protects: the character listening while you type, nodding at a send and smiling once the reply is in (owner's quest, 12/17)
// fails_when: Home doesn't tell the character of a key, a send, work or a reply, two poses show at once or none does, a clip
//   isn't drawn over the idle still or stays, reduced motion plays any, or a theme without events changes at all
// seam=config dir (a temp one); test/fixtures/moments; the scripted Vega
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, seededDir } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = new URL('./fixtures/moments/', import.meta.url).pathname;
// Every change of what shows, from the page's own styles once a frame: the pose(s) up, and the event clip over the still
const WATCH = `window.__seen = []; window.__under = []; let up0 = 0, was = null; (function look() {
  const up = [...document.querySelectorAll('.avatar .portrait')].filter(e => getComputedStyle(e).opacity === '1').map(e => e.dataset.pose).join('+') || 'none';
  const on = document.querySelector('.portrait[data-pose=idle] video[data-on]');
  const now = up + (on ? ' ' + new URL(on.src).pathname.split('/').pop() : '');
  if (on !== was) { was = on; up0 = performance.now(); } // each clip's own time up: one can follow another with no frame between
  if (on && performance.now() - up0 > 250) __under.push(getComputedStyle(on.parentElement.querySelector('img')).opacity);
  if (__seen.at(-1) !== now) __seen.push(now);
  requestAnimationFrame(look);
})(); 1`;

async function home(events, f, poses = {}) {
  const dir = seededDir(), at = join(dir, 'themes', 'call');
  mkdirSync(at, { recursive: true });
  for (const [from, to] of [['idle.png', 'idle.png'], ['idle.png', 'bg.png'], ['blink.webm', 'nod.webm'], ['smile.webm', 'smile.webm'], ['blink.webm', 'think.webm']]) copyFileSync(join(FIX, from), join(at, to));
  writeFileSync(join(at, 'theme.json'), JSON.stringify({ name: 'Call', background: 'bg.png', character: { poses: { idle: 'idle.png', ...poses }, ...(events ? { events } : {}) } }));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'call', themeIdsFor: 'call' }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until('document.querySelector(".say .msg:not(:empty)")');
    await f(page);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}
const type = async page => { await page.evaluate('document.querySelector("#say").focus(), 1'); for (const k of 'hello') await page.key(k); };
const seen = page => page.evaluate('__seen');

test('Home: listen as you type, the nod at a send, the look away, work, the smile after the reply, idle', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  await home({ send: 'nod.webm', work: 'think.webm', replyEnd: 'smile.webm' }, async page => {
    await page.evaluate(WATCH);
    await type(page);
    await page.until('__seen.at(-1) === "listen"', 3000);
    await page.until('__seen.at(-1) === "idle"', 6000); // nothing typed for 4 seconds
    await page.key('!');
    await page.until('__seen.at(-1) === "listen"', 3000);
    await page.key('Enter');
    await page.until('__seen.includes("idle smile.webm") && __seen.at(-1) === "idle"', 30000);
    const all = await seen(page);
    assert.equal(await page.evaluate('__under.length > 0 && __under.every(o => o === "0")'), true, 'the still is gone under a clip that is up: a transparent one shows no second figure');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait[data-pose=idle] img")).opacity'), '1', 'and back after it');
    assert.deepEqual(all.filter((x, i) => x !== 'idle' || i === 0), ['idle', 'listen', 'listen', 'idle nod.webm', 'idle think.webm', 'work', 'idle smile.webm'], all.join(' > '));
    assert.equal(await page.evaluate('document.querySelector(".room").classList.contains("asking")'), true, 'and it rests on idle between turns');
  });
});

test('a listen pose with moments: they start on the pose\'s own wait as you type, and the pose going cuts one', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  await home({}, async page => {
    const on = 'document.querySelectorAll(".portrait[data-pose=listen] video[data-on]").length';
    await type(page);
    const t0 = Date.now();
    while (!(await page.evaluate(on))) { if (Date.now() - t0 > 3500) assert.fail('no listen moment in the first 3.5 seconds'); await page.key('a'); }
    await page.evaluate('(i => { i.value = ""; i.dispatchEvent(new Event("input")); })(document.querySelector("#say")), 1');
    assert.equal(await page.evaluate(on), 0, 'cut with the pose');
  }, { listen: { still: 'idle.png', moments: ['smile.webm'], every: [2, 2] } });
});

test('Home with reduced motion: no clip and no listening; a theme without events: the classes choose the pose, as before', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  await home({ send: 'nod.webm', work: 'think.webm', replyEnd: 'smile.webm' }, async page => {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.evaluate(WATCH);
    await type(page);
    await page.key('Enter');
    await page.until('__seen.includes("work") && __seen.at(-1) === "idle"', 30000);
    assert.deepEqual(await seen(page), ['idle', 'work', 'idle']);
  });
  await home(null, async page => {
    await page.evaluate(WATCH);
    await type(page);
    await page.key('Enter');
    await page.until('__seen.length > 2', 30000);
    assert.deepEqual(await seen(page), ['idle', 'work', 'listen'], 'listen after a turn (.asking), as it was');
    assert.equal(await page.evaluate('document.documentElement.dataset.show ?? null'), null);
    assert.equal(await page.evaluate('document.querySelector(".avatar .portrait").tagName'), 'IMG');
  });
});
