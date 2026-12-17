// A theme can draw its character big on a desktop Home: theme.json character.placement.avatar's frameWidth and frameHeight size the
// frame on the box's top edge (mock.css --t-av-w, --t-av-fh), capped at the room between the menu and the box (home.js fit():
// --menu). Headless Chrome (test/chrome.js), the real server, a made-up user theme in a temp config dir. No Claude usage.
// protects: "take almost the left half of the space above the chat box" (owner, of a theme whose character is a person)
// fails_when: a theme's big frame isn't drawn at its size above the box at 1440x900 or 1280x720, the figure placed by its bottom
//   doesn't stand on the box's top edge, the frame runs under the menu, a growing box doesn't shrink it from the top, a box so tall
//   the frame would be a sliver doesn't make Vega step out, a video pose isn't drawn at the frame's size, the VEGA tag is pushed
//   past the box's middle or away from a frame sized in %, or the frame covers the box's words, tools or input
// seam=docs/mocks/mock.css .avatar; public/home.js fit(); server/theme.js LAYOUTS.avatar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { NO_SKILLS, png, seededDir } from './demo.js';
import { CHROME, chrome } from './chrome.js';

// A tall made-up figure: a light silhouette on the theme's dark ground, 1:2.5
const figure = (x, y) => ((x - 100) ** 2 / 40 ** 2 + (y - 70) ** 2 / 50 ** 2 < 1 || (y > 120 && Math.abs(x - 100) < 70 - (y - 120) / 20) ? [196, 178, 160] : [16, 12, 10]);

const LAYOUT = `(() => {
  const r = s => document.querySelector(s).getBoundingClientRect(), av = r('.avatar'), plate = r('.plate'), bar = r('.bar'), tag = r('.plate > .tag');
  const shown = [...document.querySelectorAll('.avatar .portrait')].find(e => getComputedStyle(e).opacity === '1').getBoundingClientRect();
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  return { w: av.width, h: av.height, top: av.top, bottom: av.bottom, plateTop: plate.top, barBottom: bar.bottom, room: innerWidth,
    fig: { top: shown.top, bottom: shown.bottom, h: shown.height }, tagLeft: tag.left, plateMid: (plate.left + plate.right) / 2,
    covers: ['.say', '.tools', '.reply'].filter(s => hit(av, r(s))), hidden: getComputedStyle(document.querySelector('.avatar')).visibility === 'hidden' };
})()`;

test('desktop Home: a theme\'s big frame draws its figure at that size above the box, under the menu, at 1440x900 and 1280x720', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir(), at = join(dir, 'themes', 'tall');
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, 'bg.png'), png(16, 10, () => [20, 16, 14]));
  writeFileSync(join(at, 'me.png'), png(200, 500, figure));
  writeFileSync(join(at, 'work.webm'), png(2, 2, () => [0, 0, 0])); // a video pose: drawn as a <video>, whatever it plays
  writeFileSync(join(at, 'theme.json'), JSON.stringify({ name: 'Tall', background: { file: 'bg.png', veil: '#100c0a' },
    character: { alt: 'A tall made-up figure', poses: { idle: 'me.png', work: 'work.webm' },
      placement: { avatar: { frameWidth: '40vw', frameHeight: '100svh', height: '100%', bottom: '0px' } } } }));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'tall', themeIdsFor: 'tall' }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  const size = async (width, height) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await new Promise(r => setTimeout(r, 300)); };
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until('document.querySelector(".avatar .portrait")?.complete && document.querySelector(".portrait.work")?.tagName === "VIDEO"');
    for (const [w, h] of [[1440, 900], [1280, 720]]) {
      await size(w, h);
      const a = await page.evaluate(LAYOUT);
      assert.ok(Math.abs(a.w - 0.4 * w) <= 1, `${w}: the frame is 40vw wide (${a.w}px)`);
      assert.ok(Math.abs(a.bottom - a.plateTop) <= 1, `${w}: it stands on the box's top edge (${a.bottom} vs ${a.plateTop})`);
      assert.ok(Math.abs(a.top - a.barBottom) <= 1, `${w}: 100svh is capped at the menu's foot (${a.top} vs ${a.barBottom})`);
      assert.ok(a.h > h * 0.4, `${w}: the whole room above the box (${a.h}px)`);
      assert.ok(Math.abs(a.fig.bottom - a.bottom) <= 1 && Math.abs(a.fig.h - a.h) <= 1, `${w}: the figure fills the frame, its bottom on the box's edge (${JSON.stringify(a.fig)})`);
      assert.deepEqual(a.covers, [], `${w}: it covers nothing of the box`);
      assert.ok(a.tagLeft <= a.plateMid + 1, `${w}: the tag stays this side of the box's middle (${a.tagLeft} vs ${a.plateMid})`);
      assert.equal(a.hidden, false);
    }
    // a frame width in %: the room's, and the tag beside the frame as drawn, not a share of the box
    await page.evaluate('document.documentElement.style.setProperty("--t-av-w", "25%"), 1');
    await new Promise(r => setTimeout(r, 300));
    const pct = await page.evaluate('(r => ({ w: r(".avatar").width, right: r(".avatar").right, tag: r(".plate > .tag").left }))(s => document.querySelector(s).getBoundingClientRect())');
    assert.ok(Math.abs(pct.w - 0.25 * 1280) <= 1, `25% of the room (${pct.w}px)`);
    assert.ok(pct.tag > pct.right && pct.tag < pct.right + 20, `the tag just beside the frame (${pct.tag} vs ${pct.right})`);
    await page.evaluate('document.documentElement.style.setProperty("--t-av-w", "40vw"), 1');
    // a video pose fills the same frame
    await page.evaluate('document.querySelector(".room").classList.add("busy"), 1');
    const v = await page.evaluate(LAYOUT);
    assert.ok(Math.abs(v.fig.h - v.h) <= 1 && Math.abs(v.fig.bottom - v.bottom) <= 1, `the video pose fills the frame (${JSON.stringify(v.fig)} in ${v.h})`);
    await page.evaluate('document.querySelector(".room").classList.remove("busy"), 1');

    // the box grows: the frame shrinks from the top, never under the menu, its figure still on the box's edge
    const before = await page.evaluate(LAYOUT);
    await page.evaluate('(d => { d.id = "tall"; d.style.height = "200px"; document.querySelector(".plate").append(d); })(document.createElement("div")), 1');
    await page.until(`document.querySelector(".plate").getBoundingClientRect().top < ${before.plateTop - 150}`, 3000);
    await new Promise(r => setTimeout(r, 200));
    const grown = await page.evaluate(LAYOUT);
    assert.ok(grown.h < before.h - 150, `shorter as the box grows (${before.h} → ${grown.h})`);
    assert.ok(grown.top >= grown.barBottom - 1 && Math.abs(grown.bottom - grown.plateTop) <= 1, 'still between the menu and the box');
    assert.equal(grown.hidden, false, 'still roomy enough to show');
    // so tall the frame would be a sliver: Vega steps out until the box shrinks back
    await page.evaluate('document.querySelector("#tall").style.height = "520px", 1');
    await page.until('document.querySelector(".room").classList.contains("cramped")', 3000);
    assert.equal((await page.evaluate(LAYOUT)).hidden, true);
    await page.evaluate('document.querySelector("#tall").remove(), 1');
    await page.until('!document.querySelector(".room").classList.contains("cramped")', 3000);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
