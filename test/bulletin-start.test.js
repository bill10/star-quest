// The Bulletin's start button under Vega's brief: what it says and when it shows.
// protects: the button never reads as if the bulletin that just went out has not (no morning/afternoon/evening word unless the
//   server names the next scheduled one), it is hidden when nothing is new since the last release, it works, and the dead
//   "Go through it with me" link to the mock flow is gone
// fails_when: the label names a part of the day with no scheduled bulletin, the button shows right after a release with nothing
//   new (or hides with an item added or answered since), fixed times lose their named label, or a link to flow.html returns
// SHOTS=<dir> saves the top of the page in each state, desktop and phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const state = `(() => { const b = document.querySelector('.start'); return JSON.stringify([!b.hidden && b.getBoundingClientRect().height > 0, b.textContent.trim(), !!document.querySelector('a[href*="flow.html"]')]); })()`;

async function run(config, body) {
  const dir = seededDir();
  if (config) writeFileSync(join(dir, 'config.json'), JSON.stringify(config));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const look = async tag => {
    if (!process.env.SHOTS) return;
    for (const [w, mobile] of [[1265, false], [390, true]]) {
      await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie, width: w, height: 700, mobile });
      await page.until('!!document.querySelector(".projects .item")', 20000);
      await new Promise(r => setTimeout(r, 300));
      writeFileSync(join(process.env.SHOTS, `${tag}-${mobile ? 'phone' : 'desktop'}.png`), await page.shot());
    }
  };
  const at = async () => {
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until('!!document.querySelector(".projects .item") || document.querySelector(".projects .empty")?.textContent', 20000);
    await new Promise(r => setTimeout(r, 200));
    return JSON.parse(await page.evaluate(state));
  };
  try { await body({ app, at, page, look }); } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}

test('start button, Vega mode: "Release a new bulletin now", only when something is new since the last one; no flow link', { skip: !CHROME && 'no Chrome to drive' }, () => run(null, async ({ app, at, look }) => {
  app.bulletin.notify('Renew the car insurance?', { project: 'Life Admin', choices: ['Renew', 'Quotes'] });
  assert.deepEqual(await at(), [true, 'Release a new bulletin now', false], 'before any bulletin: items waiting, no part of the day in the label');
  app.bulletin.releaseNow({ brief: 'One question.' });
  assert.deepEqual(await at(), [false, 'Release a new bulletin now', false], 'just released, nothing new: hidden');
  await look('just-released');
  app.bulletin.notify('A second thing.', { project: 'Life Admin' });
  assert.deepEqual(await at(), [true, 'Release a new bulletin now', false], 'an item added since: shown, still no morning/afternoon word');
  await look('new-items');
  app.bulletin.startNow();
  assert.equal((await at())[0], false, 'released again: hidden');
  app.bulletin.done([app.bulletin.list().projects[0].items[0].id]);
  assert.equal((await at())[0], true, 'something cleared since the last release: a new bulletin would differ');
}));

test('start button, fixed times: names the next scheduled bulletin', { skip: !CHROME && 'no Chrome to drive' }, () => run({ bulletinTimes: ['08:30', '15:30', '21:00'] }, async ({ app, at, look }) => {
  app.bulletin.notify('Renew the car insurance?', { project: 'Life Admin' });
  const [shown, label, flow] = await at();
  assert.equal(shown, true);
  assert.match(label, /^Start the (morning|afternoon|evening) bulletin now$/);
  assert.equal(flow, false);
  await look('fixed-times');
}));
