// Past bulletins: the latest three as cards, the rest behind one Older button as a compact list paged twenty at a time.
// protects: the Past bulletins column staying short however many bulletins have gone by (two a day), with every one
// still reachable: Older shows the rest newest first, More pages them, each row opens to what closed in it
// fails_when: more than three cards show, Older is missing or not a button with aria-expanded, its count or the
// header's is wrong, the list shows more than twenty before More, a row doesn't open, or the column overflows at 375
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS, PAST } from './demo.js';
import { CHROME, chrome } from './chrome.js';

test('Past bulletins: three cards, the rest behind Older, paged by More', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  // Today's bulletin out, empty, over the demo's thirty past ones (newest first)
  const now = new Date(), iso = now.toISOString(), pad = n => String(n).padStart(2, '0');
  const id = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} 00:01`;
  writeFileSync(join(dir, 'bulletins.json'), JSON.stringify({ lastAt: iso, edition: { id, at: iso, releasedAt: iso }, open: [], closed: [], past: PAST }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const total = PAST.length, older = total - 3;
  try {
    const url = `http://127.0.0.1:${app.port}/bulletin.html`;
    const read = () => page.evaluate(`JSON.stringify({
      cards: document.querySelectorAll('.earlier .recent > details.fold').length,
      head: document.querySelector('#earlier span').textContent,
      label: document.querySelector('.past-older').textContent, tag: document.querySelector('.past-older').localName,
      expanded: document.querySelector('.past-older').getAttribute('aria-expanded'), hidden: document.querySelector('.past-older').hidden,
      listHidden: document.querySelector('.past-older-list').hidden,
      rows: [...document.querySelectorAll('.past-older-list .past-row summary time')].map(t => t.textContent),
      more: document.querySelector('.past-more').hidden ? null : document.querySelector('.past-more').textContent,
      focus: document.activeElement?.closest('.past-row')?.dataset.id ?? null,
      wide: document.documentElement.scrollWidth > innerWidth })`).then(JSON.parse);
    await page.open(url, { cookie: app.cookie, width: 1280, height: 900 });
    await page.until('document.querySelectorAll(".earlier .recent details").length > 0', 20000);
    let s = await read();
    assert.equal(s.cards, 3, 'three cards');
    assert.equal(s.head, String(total), 'the header counts every past bulletin');
    assert.equal(s.tag, 'button');
    assert.equal(s.label, `Older (${older})`);
    assert.equal(s.expanded, 'false', 'closed by default');
    assert.equal(s.listHidden, true);

    await page.evaluate(`document.querySelector('.past-older').click()`);
    s = await read();
    assert.equal(s.expanded, 'true');
    assert.equal(s.listHidden, false);
    assert.equal(s.rows.length, 20, 'twenty at a time');
    assert.equal(s.more, `More (${older - 20})`);
    const ids = await page.evaluate(`JSON.stringify([...document.querySelectorAll('.past-older-list .past-row')].map(d => d.dataset.id))`).then(JSON.parse);
    assert.deepEqual(ids, PAST.slice(3, 23).map(r => r.id), 'the ones after the cards, newest first');

    await page.evaluate(`document.querySelector('.past-more').click()`);
    s = await read();
    assert.equal(s.rows.length, older, 'More shows the rest');
    assert.equal(s.more, null, 'nothing left: no More');
    assert.equal(s.focus, PAST[23].id, 'the focus goes to the first row More added');
    // A redraw from the server (a new note) draws the list anew: the focus stays on that row
    app.bulletin.note('A made-up note to redraw the page.', { project: 'Agent 007', title: 'Redraw' });
    await page.until('document.querySelectorAll(".projects .item").length > 0', 10000);
    s = await read();
    assert.equal(s.focus, PAST[23].id, 'a redraw keeps the focus on the row');

    // A row opens to what closed in it
    const opened = await page.evaluate(`(() => { const d = document.querySelector('.past-older-list .past-row'); d.querySelector('summary').click(); return d.open && d.querySelectorAll('.item').length; })()`);
    assert.ok(opened > 0, 'a row opens to its items');

    // Remembered for this tab: open again on a reload, closed once shut
    await page.open(url, { cookie: app.cookie, width: 1280, height: 900 });
    await page.until('document.querySelectorAll(".earlier .recent details").length > 0', 20000);
    s = await read();
    assert.equal(s.expanded, 'true', 'still open after a reload in the same tab');
    assert.equal(s.rows.length, 20, 'how far More went is not remembered');
    await page.evaluate(`document.querySelector('.past-older').click()`);

    // A phone: the same, nothing wider than the screen
    await page.open(url, { cookie: app.cookie, width: 375, height: 800, mobile: true });
    await page.until('document.querySelectorAll(".earlier .recent details").length > 0', 20000);
    s = await read();
    assert.equal(s.expanded, 'false', 'shut stays shut');
    await page.evaluate(`document.querySelector('.past-older').click()`);
    s = await read();
    assert.equal(s.cards, 3);
    assert.equal(s.rows.length, 20);
    assert.equal(s.wide, false, 'nothing wider than a 375 screen');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
