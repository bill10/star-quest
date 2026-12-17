// Pictures in Vega's replies, on Home in a real page: headless Chrome (test/chrome.js), the real server, the scripted Vega
// and tell_user / notify_user over /mcp with files. window.Read aloud's Kokoro faked in the page (test/kokoro-page.js). No Claude usage.
// protects: a picture under Vega's words in its entry in the conversation, as wide as the words' column (a contact sheet judged
//   there, not in the Backpack), opening full size in a new tab; a non-image as the clip and name; the Bulletin showing them as
//   prints; a reload bringing them back; no horizontal overflow on a phone; Read aloud speaking the words only
// fails_when: the conversation drops the files, shows a thumbnail, the link isn't the Backpack's, the Bulletin loses them, the
//   page scrolls sideways on a phone, or a file name is read aloud
// seam=window.__said from the speech stub; the scripted Vega never calls tell_user here, the test does
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, png } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const STUB = `${KOKORO_PAGE}
window.__ttsMs = 10;`;
const BOX = `(() => { const f = document.querySelector('.say .msg .figs'); return f && JSON.stringify({
  lineW: f.clientWidth, overflow: document.documentElement.scrollWidth - innerWidth,
  figs: [...f.querySelectorAll('figure')].map(x => { const a = x.querySelector('a.fig'), i = a.querySelector('img'); return { href: a.getAttribute('href'), target: a.target, w: Math.round(a.getBoundingClientRect().width), loaded: i.complete && i.naturalWidth > 0, cap: x.querySelector('figcaption .nm').textContent }; }),
  files: [...f.querySelectorAll('a.file')].map(a => ({ href: a.getAttribute('href'), name: a.querySelector('.nm').textContent })),
}); })()`;

test('Vega\'s reply shows its pictures large in the box and on the Bulletin; Read speaks the words only', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-rfig-')), out = realpathSync(mkdtempSync(join(tmpdir(), 'sq-rfig-out-')));
  writeFileSync(join(out, 'contact-sheet.png'), png(1600, 500, (x, y) => [x % 200 < 190 ? 200 : 40, 120, y % 100 < 90 ? 90 : 30]));
  writeFileSync(join(out, 'notes.pdf'), '%PDF-1.4');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  const mcp = (name, args) => fetch(`${home}mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json()).then(r => r.result);
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(home, { cookie: app.cookie });
    await page.until('!!document.querySelector(".say .msg:not(:empty)")');
    await page.evaluate('document.querySelector(".tool[aria-pressed]").click()'); // Read on
    await page.until('window.__said.join(" ").includes("aloud")');
    const r = await mcp('tell_user', { text: 'Here is the contact sheet.', files: [join(out, 'contact-sheet.png'), join(out, 'notes.pdf')] });
    assert.ok(!r.isError, JSON.stringify(r));
    await page.until('!document.querySelector(".say .next").hidden', 10000); // Vega's own: behind Next
    await page.evaluate('document.querySelector(".say .next").click()');
    const m = app.chat.messages().findLast(x => x.files);
    const [sheet, pdf] = m.files;
    await page.until(`(${BOX}) && JSON.parse(${BOX}).figs[0]?.loaded`, 10000);
    let box = JSON.parse(await page.evaluate(BOX));
    assert.deepEqual(box.figs.map(f => [f.href, f.target, f.cap]), [[`/backpack/${sheet.id}/contact-sheet.png`, '_blank', 'contact-sheet.png']]);
    assert.ok(box.figs[0].w >= box.lineW - 2, `the sheet runs the column's width (${box.figs[0].w} of ${box.lineW}), not a thumbnail`);
    assert.deepEqual(box.files, [{ href: `/backpack/${pdf.id}/notes.pdf`, name: 'notes.pdf' }]);
    assert.equal(box.overflow, 0);
    // Off the Backpack's list (they ride on the message), yet the picture loaded and both links open
    assert.deepEqual(app.backpack.view().items, [], 'a message\'s files are not listed in the bag');
    for (const f of [sheet, pdf]) assert.equal((await fetch(`http://127.0.0.1:${app.port}/backpack/${f.id}/${f.name}`, { headers: { cookie: app.cookie } })).status, 200, f.name);
    await sleep(600);
    const said = await page.evaluate('window.__said.join(" | ")');
    assert.match(said, /Here is the contact sheet/, 'the words are read');
    assert.doesNotMatch(said, /contact-sheet\.png|notes\.pdf|KB/, 'the files are not');

    // A phone, after a reload: the picture is back, as wide as the column, and nothing scrolls sideways
    for (const [width, height] of [[390, 844], [402, 874]]) {
      await page.open(home, { cookie: app.cookie, width, height, mobile: true });
      await page.until(`(${BOX}) && JSON.parse(${BOX}).figs[0]?.loaded`, 10000);
      box = JSON.parse(await page.evaluate(BOX));
      assert.ok(box.figs[0].w >= box.lineW - 2, `phone ${width}: the column's width (${box.figs[0].w} of ${box.lineW})`);
      assert.equal(box.overflow, 0, `phone ${width}: no sideways scroll`);
    }

    // notify_user with a picture: the Bulletin's item shows it as a print
    const q = await mcp('notify_user', { text: 'Which one?', choices: ['B', 'F'], files: [join(out, 'contact-sheet.png')] });
    assert.ok(!q.isError, JSON.stringify(q));
    const qf = app.chat.messages().findLast(x => x.q && x.files).files[0];
    await page.open(`${home}bulletin.html`, { cookie: app.cookie, width: 1440, height: 900 });
    await page.until('!!document.querySelector(".item .figs a.fig img")');
    assert.equal(await page.evaluate('document.querySelector(".item .figs a.fig").getAttribute("href")'), `/backpack/${qf.id}/contact-sheet.png`);
    assert.equal(await page.evaluate('document.querySelector(".item .figs a.fig").target'), '_blank');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});

// protects: a Markdown picture in Vega's closing text from Claude Code's current scratchpad (/private/tmp/claude-<uid>/s/<digits>/scratchpad,
//   here a made-up one under claudeTmp) shows on Home as a figure from the Backpack, the path gone from the words
// fails_when: the new scratchpad form isn't an allowed folder and the image stays as plain text
// seam=the scripted Vega's "pic <path>" turn, whose Stop carries the image; claudeTmp stands in for /private/tmp
test('a picture from Vega\'s Claude Code scratchpad in its closing text shows on Home as a figure', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-rpad-')), claudeTmp = realpathSync(mkdtempSync(join(tmpdir(), 'sq-rpad-tmp-')));
  const pad = join(claudeTmp, `claude-${process.getuid()}`, 's', '123456789012', 'scratchpad', 'office');
  mkdirSync(pad, { recursive: true });
  const strips = join(pad, 'strips.png');
  writeFileSync(strips, png(800, 300, (x, y) => [x % 100 < 90 ? 220 : 30, 140, y % 60 < 50 ? 80 : 20]));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '400';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, claudeTmp, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 860 });
    await page.until('!!document.querySelector(".say .msg:not(:empty)")');
    await page.evaluate(`(() => { const i = document.querySelector('#say'); i.value = ${JSON.stringify(`pic ${strips}`)}; i.dispatchEvent(new Event('input')); document.querySelector('form.reply').requestSubmit(); })()`);
    await page.until(`(${BOX}) && JSON.parse(${BOX}).figs[0]?.loaded`, 15000);
    const box = JSON.parse(await page.evaluate(BOX));
    const m = app.chat.messages().findLast(x => x.from === 'billion' && x.files);
    assert.equal(m.text, 'Here it is:\n\nAnd as a file.');
    assert.deepEqual(box.figs.map(f => [f.href, f.cap]), [[`/backpack/${m.files[0].id}/strips.png`, 'strips.png']]);
    const words = await page.evaluate('document.querySelector(".say .msg").textContent');
    assert.ok(!words.includes(strips) && !words.includes('!['), `the path is not shown as text: ${words}`);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); rmSync(claudeTmp, { recursive: true, force: true }); }
});
