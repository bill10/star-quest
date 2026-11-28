// Home on a phone keeps to the screen's width, the Log open and closed, whatever the messages hold: headless Chrome (test/chrome.js),
// the real server and the scripted Vega at an iPhone-size viewport (402x874, touch).
// protects: "why is the right edge of log cut off on phone" (a user report, on a phone: the Log and Vega's box laid out wider than the screen,
//   each line losing its last word or two, the send button off screen)
// cause: on a phone the Log (in .papers) and Vega's box (.plate) share .stack, a grid with no column set, so its one column was `auto`
//   and grew to the widest thing that can't wrap in any Log entry (a table of many columns, a long path). The page itself never
//   scrolled (scrollWidth stayed equal to clientWidth): it was the boxes that ran past the right edge, so this test measures them
// fails_when: on a phone, the Log, Vega's box, the input or any line of text in them reaches past the screen's right edge, with the
//   Log open or closed; a table wider than the Log is cut off rather than scrolling sideways by itself; or the page scrolls sideways
// seam=docs/mocks/mock.css: the phone .stack grid and the Log's tables and words (.said)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINE = 'document.querySelector(".line").textContent';
const TYPING = 'document.body.classList.contains("typing")';
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;
const OPEN = 'document.querySelector(".logbook").getClientRects().length > 0';
// What reaches past the screen's right edge (or its left): the boxes themselves, and any line of words in them. A table's cells may
// run on past its edge when the table scrolls sideways itself; so may a code block's
const WIDE = `(() => {
  const d = document.documentElement, vw = d.clientWidth, name = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.classList.length ? '.' + [...e.classList].join('.') : '');
  const scrolls = e => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.matches('table, pre')) return true; return false; };
  const boxes = ['.stack', '.papers', '#log', '.plate', '.say', '.line', '.reply', '.reply .send', '.tool[aria-controls=log]'];
  const els = [...document.querySelectorAll(boxes.join(',')), ...document.querySelectorAll('.line :is(p, li, td, th, pre, table), #log .body :is(p, li, td, th, pre, table)')];
  const out = els.filter(e => e.getClientRects().length && !scrolls(e)).map(e => [name(e), e.getBoundingClientRect()]).filter(([, r]) => r.right > vw + 0.5 || r.left < -0.5).map(([n, r]) => \`\${n} \${Math.round(r.left)}..\${Math.round(r.right)}\`);
  // words that spill out of their paragraph run past its box without moving it
  const spill = els.filter(e => e.matches('p, li') && !e.closest('.vh') && e.getClientRects().length && !scrolls(e) && e.scrollWidth > e.clientWidth + 1).map(e => \`\${name(e)} spills \${e.scrollWidth - e.clientWidth}px: \${e.textContent.slice(0, 40)}\`);
  const tables = [...document.querySelectorAll('#log .body table')].filter(t => t.getClientRects().length).map(t => ({ fits: t.getBoundingClientRect().right <= vw + 0.5, scrolls: t.scrollWidth <= t.clientWidth + 1 || /auto|scroll/.test(getComputedStyle(t).overflowX) }));
  return { sw: d.scrollWidth, cw: vw, out: [...new Set([...out, ...spill])], tables };
})()`;

test('on a phone, Home keeps to the screen\'s width with the Log open and closed: wide tables, long words, an email address, code', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-phone-width-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 402, height: 874, mobile: true });
    await page.until(`${LINE}.length > 0 && !${TYPING}`, 20000);
    const check = async when => {
      await page.evaluate('finishLine?.()');
      await page.until(`!${TYPING}`, 10000);
      await sleep(300);
      const w = await page.evaluate(WIDE);
      assert.equal(w.sw, w.cw, `${when}: the page doesn't scroll sideways`);
      assert.deepEqual(w.out, [], `${when}: nothing reaches past the screen's edge`);
      for (const t of w.tables) assert.ok(t.fits && t.scrolls, `${when}: a table in the Log stays inside it, scrolling sideways if it is wider`);
    };
    // A long thread's shape: a table, a wide table, code, a word longer than the screen, then the reply that was on screen
    for (const [turn, starts] of [['wide', 'The quarter by account'], ['table', 'Here\'s which trip'], ['code', 'The script'], ['token', 'The build is at'], ['sent', 'Sent. Juno']]) {
      await page.evaluate(SEND(turn));
      await page.until(`!document.querySelector(".line").matches(".status") && ${LINE}.includes(${JSON.stringify(starts)})`, 30000);
      await check(`"${turn}", the Log closed`);
    }
    await page.evaluate('document.querySelector(".tool[aria-controls=log]").click(); document.activeElement.blur()');
    await page.until(OPEN);
    await check('the Log open');
    assert.ok(await page.evaluate('[...document.querySelectorAll("#log .body")].some(b => b.textContent.includes("larkfieldattendance@school.example.org"))'), 'the Log has the long-address reply');
    // The token reply in the box, with the Log open over it
    await page.evaluate(SEND('token'));
    await page.until(`!document.querySelector(".line").matches(".status") && ${LINE}.includes("The build is at")`, 30000);
    await check('a long word in the box, the Log open');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
