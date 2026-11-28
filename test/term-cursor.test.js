// The agent's terminal (public/term.js): its header says only who it is, and its screen shows the terminal's cursor
// where the program parked it. Claude Code 2.1.330 draws no cursor of its own (no inverse cell): it hides the cursor
// while it repaints (CSI ?25l), moves it to the typing point and shows it (CSI ?25h), for the terminal to draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createScreen } from '../server/screen.js';
import { row } from '../public/term.js';
import { startServer } from '../server/index.js';
import { fakePrompt, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const settle = s => new Promise(r => { const off = s.onChange(() => { off(); r(); }); });
const write = (s, d) => { const p = settle(s); s.write(d); return p; };

// Value: protects=the cursor's position reaching the page (the reported bug: no cursor, "I don't know where I am typing");
// fails_when=view() drops the cursor, counts it on the wrong row once blank rows are folded, or shows it while the program
// hides it; seam=server/screen.js view() into public/term.js row()
test('screen: view() says where the terminal\'s cursor is, in the rows it sends', async () => {
  const s = createScreen({ cols: 40, rows: 8 });
  await write(s, 'top\r\n\r\n\r\n\r\n❯ hello\x1b[?25l\x1b[2B\r\x1b[2A\x1b[6G\x1b[?25h'); // a run of blank rows, folded to one
  let v = s.view();
  assert.deepEqual(v.rows.map(r => r.map(x => x[0]).join('')), ['top', '', '❯ hello']);
  assert.deepEqual(v.cursor, { row: 2, col: 5 }, 'on the ❯ row, between "hel" and "lo"');
  assert.deepEqual(s.rows(), v.rows, 'rows() is the same rows');
  await write(s, '\x1b[?25l');
  assert.equal(s.view().cursor, null, 'hidden (mid-repaint, or streaming): none drawn');
  await write(s, '\x1b[?25h\r\n\r\n');
  v = s.view();
  assert.deepEqual(v.cursor, { row: 3, col: 0 }, 'on a blank row below the text: that row is sent so the cursor has one');
  assert.equal(v.rows.length, 4);
  assert.equal(s.rows().length, 3, 'rows() alone still drops the trailing blank row');
  // As the page draws it: one cell in the cursor's row, at its column
  assert.match(row([['hello']], { row: 2, col: 5 }), /<p>hello<i class="cur" style="--col:5" aria-hidden="true"><\/i><\/p>/);
  assert.doesNotMatch([[['a']], [['b']]].map(row).join(''), /cur/, 'rows.map(row): no cursor from the index');
  s.dispose();
});

// Value: protects=the terminal's header without the hint and status lines (the user's ask), the hint still on Back;
// fails_when=a .ro line comes back, Home's header shows a .job line, or Back loses its tooltip or the dialog its description
test('terminal header: no hint line anywhere, no status line on Home, the hint on Back', () => {
  for (const page of ['index', 'party', 'quests']) {
    const html = readFileSync(new URL(`../public/${page}.html`, import.meta.url), 'utf8');
    const dialog = html.slice(html.indexOf('<dialog class="term'), html.indexOf('</dialog>', html.indexOf('<dialog class="term')));
    assert.doesNotMatch(dialog, /class="ro"/, `${page}: no hint line`);
    assert.match(dialog, /<button class="btn" title="Back \(Ctrl \] while typing; Esc when not\)">/, `${page}: the hint is Back's tooltip`);
    assert.match(dialog, /aria-describedby="tk"/, `${page}: and the dialog's description`);
    assert.match(dialog, /<p class="vh" id="tk">Click its screen to type\./);
    if (page === 'index') assert.doesNotMatch(dialog, /class="job"/, 'Home: Vega names it, no status line');
    else assert.match(dialog, /class="job"/, `${page}: the line saying which worker it is stays`);
  }
});

// Value: protects=the cursor drawn at the terminal's own cursor as the user types and moves it, blinking while the keys
// are on the screen; fails_when=no .cur element, it sits on another row or column, it doesn't follow an arrow key, or
// Home's header shows text under Vega; seam=none (a scripted Claude Code input box, test/fake-prompt.js, in Vega's pty)
test('Vega\'s terminal on Home: a cursor where the typing goes, and nothing under its name', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-cursor-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakePrompt, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".tool[aria-haspopup=dialog]")');
    await page.evaluate('document.querySelector(".tool[aria-haspopup=dialog]").click()');
    await page.until('document.querySelector("#term .screen").textContent.includes("Fake Claude Code")');
    assert.equal(await page.evaluate('[...document.querySelector("#term header").children].filter(e => !e.matches(".vh")).map(e => e.innerText.trim()).join(" ")'), 'VEGA Back', 'only the name and Back show (the description is for screen readers)');
    assert.equal(await page.evaluate('document.querySelector("#term .ro, #term .job")'), null);
    for (const c of 'abc') await page.type(c);
    const at = 'JSON.stringify((() => { const c = document.querySelector("#term .cur"), p = c?.parentElement; return c && { text: p.textContent, col: c.style.getPropertyValue("--col"), row: [...p.parentElement.children].indexOf(p) }; })())';
    await page.until(`${at}.includes('abc')`);
    const typed = JSON.parse(await page.evaluate(at));
    assert.equal(typed.text, '❯ abc');
    assert.equal(typed.col, '5', 'just after "abc", where the next key goes');
    // Where the cursor's cell sits on the page: the column it names, in its row
    const box = JSON.parse(await page.evaluate('JSON.stringify((() => { const c = document.querySelector("#term .cur"), p = c.parentElement, r = c.getBoundingClientRect(), q = p.getBoundingClientRect(); return { left: r.left - q.left, width: r.width, top: r.top - q.top, h: r.height, ph: q.height }; })())'));
    assert.ok(Math.abs(box.left - 5 * box.width) < 0.5 && box.width > 4, `five cells in: ${JSON.stringify(box)}`);
    assert.ok(box.top === 0 && Math.abs(box.h - box.ph) < 0.5, 'the row\'s full height');
    await page.key('ArrowLeft');
    await page.until(`JSON.parse(${at}).col === '4'`);
    assert.equal(JSON.parse(await page.evaluate(at)).row, typed.row, 'an arrow moves it along its row');
    const css = 'getComputedStyle(document.querySelector("#term .cur"))';
    assert.match(await page.evaluate(`${css}.animationName`), /blink/, 'typing into it: it blinks');
    assert.equal(await page.evaluate(`${css}.mixBlendMode`), 'difference', 'a solid block over the character');
    await page.evaluate('document.querySelector("#term .btn").focus()');
    assert.equal(await page.evaluate(`${css}.animationName`), 'none', 'the keys elsewhere: steady');
    assert.equal(await page.evaluate(`${css}.mixBlendMode`), 'normal', 'and hollow');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
