// A bank by file on the Backpack, in headless Chrome (test/chrome.js), on the real server with Finnamon's demo household
// as the money store: Add an account → From a file, the four import steps, the By file group's Import button, a
// remembered layout and a changed header. Made-up files only (test/fixtures/money/files); scratch folders only. No
// Claude usage. SHOTS=<dir> also saves screenshots there, desktop and phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = sel => `document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`;
// A file dropped on the plate's picker, as the person's browser hands it over
const pick = (name, body) => `(() => { const i = document.querySelector('#add .drop-zone input'); const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(body)}], ${JSON.stringify(name)})); i.files = dt.files; i.dispatchEvent(new Event('change')); })()`;
const click = sel => `document.querySelector(${JSON.stringify(sel)}).click()`;
const clickText = (sel, t) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find(b => b.textContent.trim().startsWith(${JSON.stringify(t)})).click()`;

// Value: protects=the done-when's page half: From a file makes the account and opens the import, a first CSV layout shows the matching step with the guess set, the preview's counts, the commit, the By file group's last imported and Import, a remembered layout going straight to the preview with 0 new, and a changed header asking again; fails_when=the choice is still disabled, a step doesn't draw, the counts are wrong, the modal doesn't show the bank under By file with Import, or the matching step is skipped or repeated wrongly; why_new=the page is new in M10; seam=the real server, store and page; no_claim=drag and drop itself (the drop handler shares the picker's path)
test('Backpack: From a file, match, preview, import; By file with Import; remembered columns; a changed header asks again', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-file-page-'));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, 'finnamon-demo.db'), store.dbPath(dir));
  store.connect(store.dbPath(dir)).close();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/backpack.html`;
  const csv = readFileSync(join(FIX, 'files/coral-checking.csv'), 'utf8');
  const shot = async name => { if (process.env.SHOTS) { await sleep(150); writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); } };
  try {
    for (const phone of [false, true]) {
      const sfx = phone ? '-phone' : '';
      await page.open(url, { cookie: app.cookie, ...(phone ? { width: 390, height: 844, mobile: true } : {}) });
      await page.until('!document.querySelector("#purse").hidden && !!document.querySelector(".keys .bankkey")');
      await page.evaluate('document.querySelector(".bankkey .keyrow").click()');
      await page.until('document.querySelector("#accts").open && document.querySelectorAll(".bk").length > 0');
      if (!phone) {
        // Add an account → From a file
        await page.evaluate(click('#add-account'));
        await page.until('document.querySelector("#add").open && !!document.querySelector(".providers .choice")');
        assert.equal(await page.evaluate('[...document.querySelectorAll(".providers .choice")].find(c => c.querySelector("strong").textContent === "Import a file").getAttribute("aria-disabled")'), null, 'Import a file is enabled');
        await shot('add-pick');
        await page.evaluate('[...document.querySelectorAll(".providers .choice")].find(c => c.querySelector("strong").textContent === "Import a file").click()');
        await page.until('!!document.querySelector("#file-inst")');
        await page.evaluate('document.querySelector("#file-inst").value = "Coral Bank"; document.querySelector("#file-name").value = "Coral Everyday"');
        await shot('add-file');
        await page.evaluate(clickText('#add .ab-foot .btn', 'Add it'));
        await page.until('!!document.querySelector("#add .drop-zone")');
        assert.equal(await page.evaluate(text('#add h2')), 'Import Coral Bank');
        assert.match(await page.evaluate(text('#add .dl-note')), /Coral Everyday · Coral Bank · By file/);
        assert.match(await page.evaluate(text('#ac-line')), /1 file to import/, 'a bank never imported into is a file to import');
      } else {
        await page.evaluate('document.querySelector("#expand-all").click()');
        await page.evaluate(clickText('.bk.bk-file .reconnect', 'Import'));
        await page.until('!!document.querySelector("#add .drop-zone")');
      }
      await shot(`import-file${sfx}`);
      // A CSV whose header this bank hasn't seen: the matching step, with the guess set
      const body = phone ? csv.replace('Paid Out,Paid In', 'Money Out,Money In') : csv;
      await page.evaluate(pick(phone ? 'coral-renamed.csv' : 'coral-checking.csv', body));
      await page.until('document.querySelectorAll("#add .col").length === 5');
      assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#add .col select")].map(s => s.value)'), ['date', 'name', 'debit', 'credit', 'balance']);
      assert.equal(await page.evaluate('document.querySelector("input[name=imp-mode]:checked").value'), 'two');
      assert.match(await page.evaluate(text('#add .signq')), /10\/19\/2026, HARBOURSIDE MKT 0412, −\$54\.20 out, balance \$3,445\.80/);
      await page.evaluate(clickText('#add .signq .btn', 'Flip'));
      assert.match(await page.evaluate(text('#add .signq')), /\+\$54\.20 in/);
      await page.evaluate(clickText('#add .signq .btn', 'Flip'));
      await shot(`import-match${sfx}`);
      await page.evaluate(clickText('#add .ab-foot .btn', 'Preview'));
      await page.until('!!document.querySelector("#add .imp-count")');
      const counts = await page.evaluate('[...document.querySelectorAll("#add .imp-count b")].map(b => b.textContent)');
      assert.deepEqual(counts, phone ? ['0', '10', '1'] : ['10', '0', '1']);
      if (!phone) assert.match(await page.evaluate(text('#add .dl-note')), /The file ends at \$5,445\.34/);
      await shot(`import-preview${sfx}`);
      if (phone) { // the same rows under a new header: nothing new, and the header is now remembered too
        assert.equal(await page.evaluate('document.querySelectorAll("#add .sample li.skip").length'), 3);
        await page.evaluate('document.querySelector("#add .ab-top .close").click()');
        await page.until('!document.querySelector("#add").open');
        continue;
      }
      await page.evaluate(clickText('#add .ab-foot .btn', 'Import 10 rows'));
      await page.until('!!document.querySelector("#add .won")');
      assert.equal(await page.evaluate(text('#add .won h3')), 'Coral Bank is up to date');
      assert.match(await page.evaluate(text('#add .won p')), /10 rows in, 0 skipped\. Coral Everyday now reads \$5,445\.34/);
      await shot('import-done');
      await page.evaluate(clickText('#add .ab-foot .btn', 'Back to accounts'));
      await page.until('document.querySelector("#accts").open && !document.querySelector("#add").open');
      // The modal: the By file group, last imported today, Import where Reconnect would be
      await page.evaluate('document.querySelector("#expand-all").click()');
      assert.match(await page.evaluate('[...document.querySelectorAll(".ac-div")].map(d => d.textContent).join("|")'), /By file/);
      assert.match(await page.evaluate(text('.bk.bk-file .bk-sub')), /By file last imported today · \d+ days old/);
      assert.equal(await page.evaluate(text('.bk.bk-file .reconnect')), 'Import');
      assert.match(await page.evaluate(text('.bk.bk-file .bk-foot')), /^Import a file…/);
      assert.equal(await page.evaluate('document.querySelector(".bk.bk-file .bk-foot .tip").getAttribute("aria-description")'), 'Columns remembered: Posting Date, Details, Paid Out, Paid In, Balance');
      await page.evaluate('document.querySelector(".ac-div:last-of-type, .bk.bk-file").scrollIntoView({ block: "start" })');
      await shot('accounts-file');
      // The same file again: the columns are remembered, straight to the preview, nothing new
      await page.evaluate(clickText('.bk.bk-file .reconnect', 'Import'));
      await page.until('!!document.querySelector("#add .drop-zone")');
      await page.evaluate(pick('coral-checking.csv', csv));
      await page.until('!!document.querySelector("#add .imp-count")');
      assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#add .imp-count b")].map(b => b.textContent)'), ['0', '10', '1']);
      assert.match(await page.evaluate(text('#add .ab-foot .send')), /Nothing new/);
      assert.equal(await page.evaluate(text('#add .vline p')), 'Every row I could read is already in. Importing it marks Coral Bank as up to date.', 'an unreadable row is not called already in');
      await page.evaluate('document.querySelector("#add .ab-top .close").click()');
      await page.until('!document.querySelector("#add").open');
    }
    // Phone: the modal with the By file group open
    await page.until('document.querySelector("#accts").open');
    await page.evaluate('document.querySelector(".bk.bk-file")?.scrollIntoView({ block: "start" })');
    await shot('accounts-file-phone');
    assert.deepEqual(readdirSync(store.moneyDir(dir)).filter(f => !/^finnamon\.db(-wal|-shm)?$/.test(f) && !/^finnamon\.pre-/.test(f)), [], 'no statement on disk');
    // Remove (M12): a bank by file has the same plate, with nothing to disconnect; delete history and it's gone
    await page.evaluate(clickText('.bk.bk-file .bk-foot .lnk-q', 'Remove this bank…'));
    await page.until('document.querySelector("#rm-bank").open');
    assert.equal(await page.evaluate(text('#rm-p')), 'Its 1 account leaves the purse and your net worth.', 'kept history stays in Financial accounts, so the lead promises only the purse');
    assert.match(await page.evaluate(text('#rm-bank .lose')), /^Nothing to disconnect: it isn't linked.*Its history: keep it \(its accounts stay, hidden, under By file, out of net worth\) or delete it with Coral Bank\.$/);
    await shot('remove-file-phone');
    await page.evaluate('document.querySelector(\'#rm-bank [value="delete"]\').click()');
    await page.until('!document.querySelector("#rm-bank").open');
    assert.equal(await page.evaluate('document.querySelectorAll(".bk.bk-file").length'), 0);
    assert.match(await page.evaluate('document.querySelector("#accts").textContent'), /Removed Coral Bank\. Its accounts and history are deleted\./);
  } finally { await page.close(); await app.close(); }
});
