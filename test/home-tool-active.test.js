// Home's dialog-box tools (Log, Terminal, Read): the one that is on has a filled plate in the accent, in every accent, so it can
// be told from the others at a glance. Headless Chrome (test/chrome.js), the real server. No Claude usage.
// protects: a pressed Read and an open Log drawn on a filled accent plate, readable (4.5:1 text, 3:1 plate against the box), unlike the off tools
// fails_when: an on tool's background is the same as an off one's in any accent (Space grey was the case), or its label or plate loses contrast
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { PRESETS, tokensOf } from '../public/accent.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';

test('a tool that is on has a filled accent plate, in every preset accent and a few colours of the user\'s own', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const app = await startServer({ skills: NO_SKILLS, configDir: mkdtempSync(join(tmpdir(), 'sq-toolon-')), port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: KOKORO_PAGE }); // Kokoro set up, so the Read tool is there
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('!!document.querySelector(".say .msg:not(:empty)") && !document.querySelector(".tool[aria-pressed]").hidden');
    const probe = `(() => {
      const rgb = s => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = s; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
      const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + .05) / (y + .05); };
      const st = e => getComputedStyle(e), box = st(document.querySelector('.plate')).backgroundColor;
      return [...document.querySelectorAll('.tools .tool:not(.once)')].map(t => ({ bg: st(t).backgroundColor, color: st(t).color, text: ratio(st(t).color, st(t).backgroundColor), plate: ratio(st(t).backgroundColor, box) }));
    })()`;
    for (const accent of [...Object.keys(PRESETS), '#1e3a8a', '#22c55e', '#ff0000', '#ffffff', '#5a3324']) {
      await page.evaluate(`starQuestTheme.setAccent(${JSON.stringify({ value: accent, tokens: tokensOf(accent) })}); document.querySelector('.tool[aria-pressed]').setAttribute('aria-pressed', 'false'); document.querySelector('.tool[aria-controls=log]').setAttribute('aria-expanded', 'false')`);
      const [log0, , read0] = await page.evaluate(probe);
      await page.evaluate(`document.querySelector('.tool[aria-pressed]').setAttribute('aria-pressed', 'true'); document.querySelector('.tool[aria-controls=log]').setAttribute('aria-expanded', 'true')`);
      const [log1, term, read1] = await page.evaluate(probe);
      for (const [on, off, name] of [[read1, read0, 'Read'], [log1, log0, 'Log']]) {
        assert.notEqual(on.bg, off.bg, `${accent}: ${name} on has another background than off`);
        assert.notEqual(on.bg, 'rgba(0, 0, 0, 0)', `${accent}: ${name} on is filled`);
        assert.ok(on.text >= 4.5, `${accent}: ${name} text ${on.text.toFixed(1)}:1`);
        assert.ok(on.plate >= 3, `${accent}: ${name} plate ${on.plate.toFixed(1)}:1 against the box`);
      }
      assert.equal(term.bg, 'rgba(0, 0, 0, 0)', `${accent}: Terminal stays off`);
    }
  } finally { await page.close(); await app.close?.(); }
});
