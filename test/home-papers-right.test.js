// Home at desktop width: every paper's right edge is the dialog box's right edge, so paper and box are one column right of Vega.
// Headless Chrome (test/chrome.js), the real server and the scripted Vega, the drafts shown through /mcp. No Claude usage.
// protects: the email letters (a draft, a draft with the email it answers, Sent) pinned near the window's edge, up to 11rem right of
//   the box, with an empty gap between Vega and the paper (user 11/19, a 1496×648 laptop)
// fails_when: a letter's or the Log's right edge is more than a few px off the box's at 1280×800, 1440×900, 1496×648 or 1920×1080,
//   a letter reaches over Vega's face, or a paper rides up under the menu
// seam=docs/mocks/mock.css: .flow.mailing .papers right (the box's: max(1rem, 50% - 33rem)), .flow.mailing:has(.letters.solo) --px
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SIZES = [[1280, 800], [1440, 900], [1496, 648], [1920, 1080]];
const FACE = 0.224; // the right edge of the hair, beside the face, right of the portrait's centre, as a fraction of its width (billion.svg)
const M = sel => `(() => { const r = e => e.getBoundingClientRect(), p = r(document.querySelector('.dlg .plate')), i = r(document.querySelector('.portrait'));
  const papers = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => e.getClientRects().length).map(e => { const b = r(e); return { left: b.left, right: b.right, top: b.top }; });
  return { plate: p.right, face: (i.left + i.right) / 2 + ${FACE} * i.width, nav: r(document.querySelector('.bar .menu')).bottom, papers }; })()`;
const DRAFT = {
  draft_id: 'r-42', text: 'The teacher replied; I drafted an answer.',
  draft: { to: 'Ms. Alder', subject: 'Re: The river trip', body: 'Hello Ms. Alder, thank you.\n\nThe signed form will come in with Juno on Monday.' },
  incoming: { from: 'Ms. Alder', subject: 'Re: The river trip', body: 'Thank you for your note.\n\nWe need the signed form back by Wednesday.' },
};
const SOLO = { draft_id: 'r-43', text: 'I drafted a follow-up.', draft: { to: 'Pat Lee', subject: 'Re: A question about the order', body: 'Hi Pat,\n\nI\'m following up on my email from last Friday. Could you let me know who I should contact?\n\nThank you,\nAlex' } };

test('Home\'s papers end at the box\'s right edge at desktop widths: letters and the Log, clear of Billion\'s face and the menu', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-papers-right-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const check = async (what, sel, { face = true } = {}) => {
    for (const [width, height] of SIZES) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(700); // Vega's step aside is a .5s transition
      const m = await page.evaluate(M(sel));
      assert.ok(m.papers.length, `${what} ${width}×${height}: a paper shows`);
      const right = Math.max(...m.papers.map(p => p.right)), left = Math.min(...m.papers.map(p => p.left));
      assert.ok(Math.abs(right - m.plate) <= 4, `${what} ${width}×${height}: the paper's right edge (${Math.round(right)}) is the box's (${Math.round(m.plate)})`);
      if (face) assert.ok(left > m.face, `${what} ${width}×${height}: the paper (left ${Math.round(left)}) is clear of Vega's face (${Math.round(m.face)})`);
      assert.ok(Math.min(...m.papers.map(p => p.top)) > m.nav, `${what} ${width}×${height}: the paper is below the menu`);
    }
  };
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until('document.querySelector(".line").textContent.length > 0 && !document.body.classList.contains("typing")', 20000);
    await page.evaluate('document.querySelector(".tool[aria-controls=log]").click()');
    await page.until('document.querySelector(".logbook").getClientRects().length > 0');
    await check('the Log', '.logbook', { face: false }); // the Log takes the whole upper area and Vega steps out (test/home-log-full.test.js)
    await page.key('Escape');
    await page.until('!document.querySelector(".logbook").getClientRects().length');
    await mcp('show_email_draft', DRAFT);
    await page.until('!document.querySelector(".letters").hidden && !document.querySelector(".letter.came").hidden', 15000);
    await check('an email and the draft', '.letters > .letter');
    await mcp('show_email_draft', SOLO);
    await page.until('document.querySelector(".letters").classList.contains("solo")', 15000);
    await check('a new email\'s draft', '.letters > .letter:not([hidden])');
    // the Log opened over a new email's draft takes the whole upper area too
    await page.evaluate('document.querySelector(".tool[aria-controls=log]").click()');
    await page.until('document.querySelector(".logbook").getClientRects().length > 0');
    await check('the Log over a new email\'s draft', '.logbook', { face: false });
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
