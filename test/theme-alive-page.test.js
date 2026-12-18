// A realistic character is never frozen, on the real Home (public/theme-boot.js fillMoments and alive, docs/themes.md):
// headless Chrome (test/chrome.js), the real server, a made-up theme of the drawn placeholder face (test/fixtures/moments):
// moments back to back ("every": [0, 0]) and character.motion "alive", with a video for the work pose. No Claude usage.
// protects: "no real human will remain completely static for even more than a second… there should be some micro, subtle
//   movement" (owner, 12/17, of a realistic character)
// fails_when: the figure stands still for over half a second, a join between two clips shows the still, nothing or two
//   clips, a pose change moves the figure, its foot shows above the box's edge, or it moves with reduced motion or in a hidden tab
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
const skip = !CHROME && 'no Chrome to drive';

async function home(character, f) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-alive-page-')), at = join(dir, 'themes', 'film');
  mkdirSync(at, { recursive: true });
  for (const n of ['idle.png', 'blink.webm', 'smile.webm']) copyFileSync(join(FIX, n), join(at, n));
  copyFileSync(join(FIX, 'idle.png'), join(at, 'bg.png'));
  writeFileSync(join(at, 'theme.json'), JSON.stringify({ name: 'Film', background: 'bg.png', character: {
    poses: { idle: { still: 'idle.png', moments: ['blink.webm', 'smile.webm'], every: [0, 0] }, work: 'smile.webm' },
    placement: { avatar: { height: '30rem', bottom: '0px', frameWidth: '26rem', frameHeight: '30rem' } }, ...character } }));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'film', themeIdsFor: 'film' }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 900 });
    await page.until('document.querySelector(".portrait[data-pose=work]").readyState >= 2 && [...document.querySelectorAll(".portrait[data-pose=idle] video")].every(v => v.readyState >= 2)');
    await f(page);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}
const POSES = '[...document.querySelectorAll(".avatar .portrait")]';
const MOVED = 'e => { const s = getComputedStyle(e); return [s.translate, s.rotate, s.scale].join(" "); }';

test('Home for 15 seconds, across joins and pose changes: never still for over half a second, every join seamless, no jump', { skip }, async t => {
  await home({ motion: 'alive' }, async page => {
    const r = await page.evaluate(`new Promise(ok => {
      const moved = ${MOVED}, poses = ${POSES}, idle = poses.find(e => e.dataset.pose === 'idle'), clips = [...idle.querySelectorAll('video')];
      const up = () => poses.filter(e => getComputedStyle(e).opacity === '1');
      const name = v => new URL(v.src).pathname.split('/').pop();
      const t0 = performance.now(), changes = [], plays = [], shows = [], bad = [], phase = [];
      let was = '', since = t0, longest = 0, samples = 0;
      const look = () => { // ~100 ms apart: has the figure moved, by its transform or by a clip that plays
        const [e] = up(), v = e?.tagName === 'VIDEO' ? e : e?.querySelector('video[data-on]'), now = moved(e);
        const key = now + (v && !v.paused ? ' ' + v.currentTime : '');
        samples++;
        if (key !== was) { was = key; since = performance.now(); } else longest = Math.max(longest, performance.now() - since);
        if (new Set(poses.map(moved)).size !== 1) phase.push(poses.map(moved));
      };
      const tick = setInterval(look, 100);
      // what each clip did, timed from its own end: the next one is up and playing, with nothing else seen between
      const ended = [];
      for (const v of clips) v.addEventListener('ended', () => ended.push({ v, at: performance.now() }));
      let joins = [];
      (function frame() {
        const on = clips.filter(v => getComputedStyle(v).opacity !== '0'), idleUp = up()[0] === idle;
        if (idleUp && ended.length) {
          const last = ended[0], next = on.find(v => v !== last.v && !v.paused);
          if (on.length !== 1) bad.push(on.map(name)); // none, or two, at a join
          if (getComputedStyle(idle.querySelector('img')).opacity !== '0') bad.push('the still');
          if (next) { joins.push([name(last.v), name(next), performance.now() - last.at]); ended.shift(); }
        } else if (!idleUp) ended.length = 0;
        if (performance.now() - t0 < 15000) requestAnimationFrame(frame);
      })();
      // pose changes, the figure's box measured on each side of one in the same instant
      const box = () => (b => [b.x, b.y, b.width, b.height])(up()[0].getBoundingClientRect());
      const change = busy => { const a = box(), from = up()[0].dataset.pose; document.querySelector('.room').classList.toggle('busy', busy); const b = box(); changes.push({ from, to: up()[0].dataset.pose, d: Math.max(...a.map((x, i) => Math.abs(x - b[i]))) }); };
      setTimeout(() => change(true), 6000); setTimeout(() => change(false), 8500);
      setTimeout(() => { clearInterval(tick); ok({ longest, samples, joins, bad, changes, phase: phase.length }); }, 15000);
    })`);
    const said = JSON.stringify(r);
    t.diagnostic(said);
    assert.ok(r.samples > 50, said);
    assert.ok(r.longest < 500, `still for ${r.longest} ms`);
    assert.ok(r.joins.length >= 2, said);
    for (const [a, b, ms] of r.joins) { assert.notEqual(a, b, 'not the same clip twice'); assert.ok(ms < 500, `${ms} ms at a join`); }
    assert.deepEqual(r.bad, [], 'one clip up at every frame of a join');
    assert.deepEqual(r.changes.map(c => [c.from, c.to]), [['idle', 'work'], ['work', 'idle']]);
    for (const c of r.changes) assert.ok(c.d < 0.5, `the figure's box moved ${c.d}px from ${c.from} to ${c.to}`);
    assert.equal(r.phase, 0, 'every pose at the same point, always');
  });
});

test('alive: tiny, its foot never above its own edge, the pivot at the feet; paused in a hidden tab, off with reduced motion', { skip }, async t => {
  await home({ motion: 'alive', poses: { idle: 'idle.png', work: 'smile.webm' } }, async page => {
    // every 100 ms of two minutes of it, by setting the animations' own clock
    const r = await page.evaluate(`(() => {
      const e = document.querySelector('.portrait[data-pose=idle]'), anims = e.getAnimations(), h = e.offsetHeight, w = e.offsetWidth;
      const floor = e.parentElement.getBoundingClientRect().bottom;
      let foot = Infinity, head = [Infinity, -Infinity], slow = 0, run = 0, last = null;
      for (const a of anims) a.pause();
      for (let t = 0; t < 120000; t += 100) {
        for (const a of anims) a.currentTime = t;
        const s = getComputedStyle(e), m = new DOMMatrix().translate(...s.translate.split(' ').map((v, i) => v.endsWith('%') ? parseFloat(v) / 100 * [w, h][i] : parseFloat(v)))
          .rotate(parseFloat(s.rotate)).scale(...(s.scale.split(' ').map(Number).concat(s.scale.includes(' ') ? [] : [Number(s.scale)])));
        for (const x of [-w / 2, w / 2]) foot = Math.min(foot, m.transformPoint(new DOMPoint(x, 0)).y);
        const p = m.transformPoint(new DOMPoint(0, -h));
        head = [Math.min(head[0], p.x), Math.max(head[1], p.x)];
        if (last) { const d = Math.hypot(p.x - last.x, p.y - last.y) * 10; run = d < .1 ? run + 100 : 0; slow = Math.max(slow, run); } // px a second
        last = p;
      }
      return { n: anims.length, h, foot, sway: head[1] - head[0], slow, origin: getComputedStyle(e).transformOrigin, bottom: Math.abs(floor - (e.offsetTop + h + e.parentElement.getBoundingClientRect().top)) };
    })()`);
    t.diagnostic(JSON.stringify(r));
    assert.equal(r.n, 3);
    assert.equal(r.h, 480);
    assert.ok(r.foot >= 0, `a corner of its cut-off foot rises ${-r.foot}px above its own edge`);
    assert.ok(r.sway > 2 && r.sway < 8, `the head moves ${r.sway}px side to side`);
    assert.ok(r.slow <= 500, `as good as still for ${r.slow} ms`);
    assert.equal(r.origin, '0px 480px');
    assert.ok(r.bottom < 1);
    await page.evaluate(`starQuestTheme.refresh()`);
    const states = `${POSES}.flatMap(e => e.getAnimations()).map(a => a.playState)`;
    // a hidden tab, as the page is told of one
    await page.evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden }); window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); 1`);
    assert.deepEqual([...new Set(await page.evaluate(states))], ['paused']);
    await page.evaluate(`window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); 1`);
    assert.deepEqual(await page.evaluate(states), Array(12).fill('running'));
    assert.equal(await page.evaluate(`new Set(${POSES}.map(${MOVED})).size`), 1, 'and back in phase');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.until(`${states}.length === 0`, 2000);
    assert.equal(await page.evaluate(`(${MOVED})(${POSES}[0])`), 'none none none');
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    await page.until(`${states}.length === 12`, 2000);
    // another theme, one without it: gone
    await page.evaluate(`fetch('/themes.json').then(r => r.json()).then(d => starQuestTheme.setTheme(d.themes.find(t => t.id === 'space')))`);
    await page.until(`${states}.length === 0 && !document.querySelector('[data-motion]')`, 3000);
  });
});

test('"portrait" and "none" are as they were', { skip }, async () => {
  for (const [motion, want] of [['portrait', ['breathe']], ['none', []]]) await home({ motion }, async page => {
    assert.deepEqual(await page.evaluate(`document.querySelector('.portrait[data-pose=idle]').getAnimations().map(a => a.animationName)`), want);
    assert.equal(await page.evaluate(`document.querySelector('.portrait[data-pose=work]').getAnimations().length`), 0, 'a video pose moves by itself');
  });
});

const IDLE = 'document.querySelector(".portrait[data-pose=idle]")';
test('back to back with events: the nod runs straight into the look away, the still never seen between', { skip }, async () => {
  await home({ events: { send: 'blink.webm', work: 'smile.webm' } }, async page => {
    const r = await page.evaluate(`new Promise(ok => {
      const idle = ${IDLE}, [, , nod, think] = idle.querySelectorAll('video'), img = idle.querySelector('img'), room = document.querySelector('.room'), bad = [], order = [];
      for (const [n, v] of [['nod', nod], ['think', think]]) v.addEventListener('ended', () => order.push(n));
      starQuestTheme.react('send'); room.classList.add('busy'); starQuestTheme.react('work'); // work waits for the nod
      const t0 = performance.now();
      (function frame() {
        if (order[0] === 'nod' && !order.includes('think')) { if (getComputedStyle(img).opacity !== '0' || !idle.querySelector('video[data-on]')) bad.push(Math.round(performance.now() - t0)); }
        if (order.includes('think') || performance.now() - t0 > 8000) return ok({ order, bad });
        requestAnimationFrame(frame);
      })();
    })`);
    assert.deepEqual(r, { order: ['nod', 'think'], bad: [] });
  });
});

test('a clip that is slow to load is waited for, and the late end of a cut run never stops the run after it', { skip }, async () => {
  await home({ poses: { idle: { still: 'idle.png', moments: ['blink.webm'], every: [0, 0] }, work: 'smile.webm' } }, async page => {
    // the clip takes 2.6 seconds to start, as over a slow link: never given up on before it is up
    const early = await page.evaluate(`new Promise(ok => {
      const v = ${IDLE}.querySelector('video'), room = document.querySelector('.room'), real = HTMLMediaElement.prototype;
      room.classList.add('busy');
      setTimeout(() => {
        let pauses = 0;
        v.play = () => new Promise((yes, no) => setTimeout(() => real.play.call(v).then(yes, no), 2600));
        v.pause = () => { pauses++; real.pause.call(v); };
        room.classList.remove('busy');
        const t = setInterval(() => { if (v.dataset.on == null) return; clearInterval(t); delete v.play; delete v.pause; ok(pauses); }, 50);
      }, 100);
    })`);
    assert.equal(early, 0);
    // a run cut before its play() is refused, heard of only once the next run of the same clip plays
    const moved = await page.evaluate(`new Promise(ok => {
      const v = ${IDLE}.querySelector('video'), room = document.querySelector('.room'), tick = () => new Promise(r => setTimeout(r, 50));
      (async () => {
        room.classList.add('busy'); await tick();
        v.play = () => { delete v.play; return new Promise((_, no) => setTimeout(() => no(new DOMException('cut', 'AbortError')), 300)); };
        room.classList.remove('busy'); await tick();
        room.classList.add('busy'); await tick();
        room.classList.remove('busy');
        await new Promise(r => setTimeout(r, 1500));
        let n = 0, was = v.currentTime;
        for (let k = 0; k < 20; k++) { await tick(); n += v.currentTime !== was; was = v.currentTime; }
        ok(n);
      })();
    })`);
    assert.ok(moved > 5, `the moments go on (${moved})`);
  });
});
