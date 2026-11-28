// The Backpack page in headless Chrome (test/chrome.js), on the real server with the demo's Backpack
// (test/demo.js seedBackpack: two drawn images, notes, a table, two PDFs and a zip). No Claude usage.
// protects: each slot showing what its file is (an image as itself, a text file's first lines, the rest a type tile),
//   and deleting several at once: Select, a click, a shift-click run, Space and Enter, Esc, the Delete key, one confirm
// and the detail view a click opens: the file large, who handed it over, why, its quest and path; Esc, ← and →, Delete
// fails_when: a slot still shows who handed it over instead of a preview, an image or text preview doesn't render,
//   a shift-click doesn't pick the run, Esc goes Home instead of leaving Select, anything is deleted without the
//   confirm or when it is cancelled, or the files stay on disk after it; a click doesn't open the detail view (or opens
//   it in Select mode), the view lacks the preview or who/why/quest/path, Esc doesn't close it or leaves the page, the
//   focus doesn't come back to the slot, the arrows don't move, or its Delete skips the confirm
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS, seedBackpack, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const NAMES = 'JSON.stringify([...document.querySelectorAll(".slot[data-id] b")].map(b => b.textContent))';
const PICKED = 'JSON.stringify([...document.querySelectorAll(".slot.on b")].map(b => b.textContent))';
const slot = name => `[...document.querySelectorAll(".slot[data-id]")].find(li => li.querySelector("b").textContent === ${JSON.stringify(name)})`;
const click = (name, shift = false) => `${slot(name)}.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: ${shift} }))`;

test('Backpack: slots preview their files, and Select deletes several after one confirm', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-bagpage-'));
  seedBackpack(dir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  const onDisk = name => { const i = app.backpack.items().find(x => x.name === name); return !!i && existsSync(join(dir, 'attachments', i.id, name)); };
  try {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll(".slot[data-id]").length === 7');
    // Previews: the images drawn, the text files' first lines, the rest a type tile; no "From Vega" on the slot; Heron's screenshots (its quest card's) not at all
    await page.until('[...document.querySelectorAll(".pv img")].length === 2 && [...document.querySelectorAll(".pv img")].every(i => i.complete && i.naturalWidth > 0)');
    await page.until(`${slot('pricing-notes.md')}.querySelector("pre").textContent.startsWith("# Pricing notes")`);
    await page.until(`${slot('signups-by-week.csv')}.querySelector("pre").textContent.split("\\n")[0] === "week,signups,paid,churned"`);
    assert.equal(await page.evaluate(`${slot('finnamon-brand.pdf')}.querySelector(".tile em").textContent`), 'pdf');
    assert.equal(await page.evaluate(`${slot('october-receipts.zip')}.querySelector(".tile em").textContent`), 'zip');
    assert.match(await page.evaluate(`${slot('login-blank-page.png')}.querySelector("small").textContent`), /^1 KB · \d{1,2} [A-Z][a-z]{2}$/, 'size and date, small');
    assert.equal(await page.evaluate('document.querySelector(".slots").innerText.includes("Vega")'), false, 'who handed it over is not on the slot');
    assert.equal(await page.evaluate('document.querySelector(".slots").innerText.includes("settings-")'), false, 'a worker\'s files stay off the bag');
    assert.equal(await page.evaluate(`${slot('login-blank-page.png')}.title`), '', 'nor in a tooltip: it is in the detail view');
    // Keys that open nothing stay plain rows: no row button, no chevron (only a key that opens a window gets them)
    await page.until('document.querySelectorAll(".keys li").length > 0');
    assert.equal(await page.evaluate('document.querySelectorAll(".keys .keyrow, .keys .chev, .keys li.opens").length'), 0);

    // Select: a click picks, a shift-click picks the run between, Select all and none
    assert.equal(await page.evaluate('document.querySelector(".selbar").hidden'), true);
    await page.evaluate('document.querySelector(".pick-mode").click()');
    assert.equal(await page.evaluate('document.querySelector(".selbar").hidden'), false);
    const names = JSON.parse(await page.evaluate(NAMES));
    await page.evaluate(click(names[1]));
    await page.evaluate(click(names[4], true));
    assert.deepEqual(JSON.parse(await page.evaluate(PICKED)), names.slice(1, 5), 'the run from the first click to the shift-click');
    assert.equal(await page.evaluate('document.querySelector(".selbar .n").textContent'), '4 files selected');
    await page.evaluate('document.querySelector(".selbar .all").click()');
    assert.equal(JSON.parse(await page.evaluate(PICKED)).length, 7);
    await page.evaluate('document.querySelector(".selbar .all").click()');
    assert.deepEqual(JSON.parse(await page.evaluate(PICKED)), []);

    // Keys: Space and Enter on a slot's box, Esc leaves Select and stays on the Backpack
    await page.evaluate(`${slot(names[0])}.querySelector(".pick").focus()`);
    await page.key(' ');
    await page.evaluate(`${slot(names[2])}.querySelector(".pick").focus()`);
    await page.key('Enter');
    assert.deepEqual(JSON.parse(await page.evaluate(PICKED)), [names[0], names[2]]);
    await page.key('Escape');
    await sleep(300);
    assert.match(await page.evaluate('location.pathname'), /backpack\.html$/, 'Esc left Select, not the page');
    assert.equal(await page.evaluate('document.querySelector(".selbar").hidden'), true);
    assert.deepEqual(JSON.parse(await page.evaluate(PICKED)), [], 'and dropped the selection');

    // The Delete key asks first; Cancel deletes nothing
    await page.evaluate('document.querySelector(".pick-mode").click()');
    for (const n of [names[0], names[2], names[5]]) await page.evaluate(click(n));
    await page.key('Delete');
    await page.until('document.querySelector("#ask").open');
    assert.equal(await page.evaluate('document.querySelector("#ask h2").textContent'), 'Delete 3 files?');
    assert.match(await page.evaluate('document.querySelector("#ask p").textContent'), /can't be undone/);
    assert.equal(await page.evaluate('document.activeElement.textContent'), 'Cancel', 'the safe answer has the focus');
    await page.key('Escape');
    await sleep(300);
    assert.equal(app.backpack.items().length, 9, 'cancelled: nothing deleted (7 in the bag, 2 on a quest card)');
    assert.equal(await page.evaluate('location.pathname.endsWith("backpack.html")'), true);

    // Delete from the bar, confirmed: those three go, from disk too, and Select is done
    await page.evaluate('document.querySelector(".selbar .del").click()');
    await page.until('document.querySelector("#ask").open');
    await page.evaluate('document.querySelector("#ask .go").click()');
    await page.until('document.querySelectorAll(".slot[data-id]").length === 4');
    assert.deepEqual(JSON.parse(await page.evaluate(NAMES)), names.filter((_, i) => ![0, 2, 5].includes(i)));
    assert.ok([names[0], names[2], names[5]].every(n => !app.backpack.items().some(i => i.name === n)));
    assert.ok(onDisk(names[1]) && !existsSync(join(dir, 'attachments', '00000000-0000-4000-8000-000000000006')), 'the deleted files are off the disk');
    assert.equal(await page.evaluate('document.querySelector(".selbar").hidden'), true);

    // × on one slot asks too, by the file's name
    const one = names[1];
    await page.evaluate(`${slot(one)}.querySelector(".drop").click()`);
    await page.until('document.querySelector("#ask").open');
    assert.equal(await page.evaluate('document.querySelector("#ask h2").textContent'), `Delete ${one}?`);
    await page.evaluate('document.querySelector("#ask .go").click()');
    await page.until('document.querySelectorAll(".slot[data-id]").length === 3');
    assert.equal(onDisk(one), false);

    // A phone: two slots across, Select by its button
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelectorAll(".slot[data-id]").length === 3');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".slots")).gridTemplateColumns.split(" ").length'), 2);
    assert.equal(await page.evaluate('!!document.querySelector(".pick-mode").offsetParent'), true);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Backpack: a click opens the file\'s detail view, with the file large and who, why, its quest and where it is', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-bagpeek-'));
  seedBackpack(dir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  const open = 'document.querySelector("#peek").open';
  const name = 'document.querySelector("#peek h2").textContent';
  const facts = 'JSON.stringify(Object.fromEntries([...document.querySelectorAll("#peek dt")].map(dt => [dt.textContent, dt.nextElementSibling.textContent])))';
  try {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll(".slot[data-id]").length === 7');
    const names = JSON.parse(await page.evaluate(NAMES));

    // A click on the image's slot: the image itself, whole, and who handed it over, why, the quest, the path
    await page.evaluate(click('login-blank-page.png'));
    await page.until(open);
    assert.equal(await page.evaluate(name), 'login-blank-page.png');
    await page.until('(i => i && i.complete && i.naturalWidth === 480)(document.querySelector("#peek .view img"))');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector("#peek .view img")).objectFit'), 'contain', 'fitted, not cropped');
    const f = JSON.parse(await page.evaluate(facts));
    assert.equal(f.From, 'Vega');
    assert.equal(f.Why, 'The blank page people get after signing in, before the fix.');
    assert.equal(f.Quest, 'Fix the login bug');
    assert.match(await page.evaluate('document.querySelector("#peek dd a").getAttribute("href")'), /^quests\.html#q-qdemo-0$/);
    assert.ok(f['On disk'].includes(join('attachments', '00000000-0000-4000-8000-000000000000', 'login-blank-page.png')), f['On disk']);
    assert.match(f.Type, /^Image, PNG$/);
    assert.equal(await page.evaluate('document.querySelector("#peek .open").getAttribute("href")'), '/backpack/00000000-0000-4000-8000-000000000000/login-blank-page.png');
    assert.equal(await page.evaluate('document.activeElement.classList.contains("close")'), true, 'the focus is in the view');

    // Esc closes it, stays on the Backpack, and the focus goes back to the slot
    await page.key('Escape');
    await page.until(`!${open}`);
    await sleep(200);
    assert.match(await page.evaluate('location.pathname'), /backpack\.html$/, 'Esc closed the view, not the page');
    assert.equal(await page.evaluate('document.activeElement.closest(".slot")?.querySelector("b").textContent'), 'login-blank-page.png');

    // ← and → walk the bag; a text file shows its text in mono, the user's own file says what they said with it
    const at = names.indexOf('pricing-notes.md');
    await page.evaluate(click('pricing-notes.md'));
    await page.until(open);
    await page.until('document.querySelector("#peek .view pre")?.textContent.startsWith("# Pricing notes")');
    assert.equal(await page.evaluate('document.querySelector("#peek .at").textContent'), `${at + 1} of 7`);
    assert.equal(JSON.parse(await page.evaluate(facts)).From, 'Vega');
    await page.key('ArrowRight');
    await page.until(`${name} === ${JSON.stringify(names[at + 1])}`);
    await page.key('ArrowLeft');
    await page.key('ArrowLeft');
    await page.until(`${name} === ${JSON.stringify(names[at - 1])}`);
    await page.evaluate('document.querySelector("#peek .close").click()');
    await page.until(`!${open}`);

    await page.evaluate(click('october-receipts.zip'));
    await page.until(open);
    assert.equal(await page.evaluate('document.querySelector("#peek .view .tile em").textContent'), 'zip', 'a zip is its type tile');
    const z = JSON.parse(await page.evaluate(facts));
    assert.equal(z.From, 'You');
    assert.match(z['You said'], /^All of October's receipts/);

    // Delete from the view asks first; Cancel keeps it and the view; Delete takes it off the disk and closes the view
    await page.evaluate('document.querySelector("#peek .del").click()');
    await page.until('document.querySelector("#ask").open');
    assert.equal(await page.evaluate('document.querySelector("#ask h2").textContent'), 'Delete october-receipts.zip?');
    await page.key('Escape');
    await page.until('!document.querySelector("#ask").open');
    assert.equal(await page.evaluate(open), true, 'Esc on the confirm left the view open');
    assert.equal(app.backpack.items().length, 9);
    await page.evaluate('document.querySelector("#peek .del").click()');
    await page.until('document.querySelector("#ask").open');
    await page.evaluate('document.querySelector("#ask .go").click()');
    await page.until(`!${open} && document.querySelectorAll(".slot[data-id]").length === 6`);
    assert.ok(!app.backpack.items().some(i => i.name === 'october-receipts.zip'));
    assert.equal(existsSync(join(dir, 'attachments', '00000000-0000-4000-8000-000000000001')), false, 'off the disk');

    // In Select mode a click still selects, and opens nothing
    await page.evaluate('document.querySelector(".pick-mode").click()');
    await page.evaluate(click('menu-sketch.png'));
    assert.deepEqual(JSON.parse(await page.evaluate(PICKED)), ['menu-sketch.png']);
    assert.equal(await page.evaluate(open), false);

    // A phone: the view is the whole screen
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelectorAll(".slot[data-id]").length === 6');
    await page.evaluate(click('pricing-notes.md'));
    await page.until(open);
    assert.deepEqual(JSON.parse(await page.evaluate('(d => JSON.stringify([d.offsetLeft, d.offsetTop, d.offsetWidth, d.offsetHeight]))(document.querySelector("#peek"))')), [0, 0, 390, 844]);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
