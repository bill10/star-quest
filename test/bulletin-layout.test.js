// The Bulletin's header: the title and Vega's box side by side, top-aligned, with the paper and Past bulletins starting below the taller of the two.
// protects: a tall box (a long brief plus its buttons) not pushing the title down into an empty band, and not overlapping the paper or the Past bulletins column
// fails_when: the title's top is far below the box's top on desktop, or the box overlaps the paper or Past bulletins, or the title sits under the box on a phone
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS, TODAY } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LONG = 'The insurer approved repairs on the car instead of a total loss. The claim is now with the adjuster, and Q4 asks how you want to go. A reviewer hasn\'t replied yet; I\'ll draft a follow-up Thursday if they stay quiet. Nothing else in your mail needs you.';
const rect = `(s => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; })`;

test('the Bulletin header: the title level with a tall Billion box, nothing overlapping it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    TODAY.forEach(([project, text, choices, recommended], i) => app.bulletin.notify(text, { project, choices, recommended, rank: i + 1 }));
    app.bulletin.releaseNow({ brief: 'One.' });
    app.bulletin.done([...app.bulletin.list().questions, ...app.bulletin.list().notes].map(i => i.id)); // an earlier bulletin, closed: the Past bulletins column
    TODAY.slice(0, 1).forEach(([project, text]) => app.bulletin.notify(text, { project }));
    app.bulletin.releaseNow({ brief: LONG });
    const url = `http://127.0.0.1:${app.port}/bulletin.html`;
    for (const [width, mobile] of [[1265, false], [1440, false], [390, true]]) {
      await page.open(url, { cookie: app.cookie, width, height: 800, mobile });
      await page.until('document.querySelectorAll(".projects .item").length > 0 && !document.querySelector(".earlier").hidden', 20000);
      await new Promise(r => setTimeout(r, 300));
      const at = JSON.parse(await page.evaluate(`JSON.stringify(Object.fromEntries(['h1', '.word', '.leaf', '.earlier'].map(s => [s, (${rect})(s)])))`));
      const { h1, '.word': word, '.leaf': leaf, '.earlier': earlier } = at, tag = `at ${width}px`;
      assert.ok(word.b - word.t > 150, `${tag}: the box is tall (a long brief and its buttons)`);
      if (width > 1100) {
        assert.ok(Math.abs(h1.t - word.t) <= 40, `${tag}: the title's top (${h1.t}) is level with the box's top (${word.t})`);
        assert.ok(h1.r <= word.l, `${tag}: the title does not run under the box`);
        for (const [name, el] of [['the paper', leaf], ['Past bulletins', earlier]]) assert.ok(el.t >= word.b, `${tag}: ${name} starts below the box (${el.t} vs ${word.b})`);
      } else {
        assert.ok(h1.b <= word.t, `${tag}: the title sits above the box`);
        assert.ok(leaf.t >= word.b, `${tag}: the paper starts below the box`);
      }
    }
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
