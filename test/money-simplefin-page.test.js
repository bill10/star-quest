// SimpleFIN on the Backpack, in headless Chrome (test/chrome.js), on the real server with Finnamon's demo household as
// the money store and the fake Bridge (test/fake-simplefin.js) standing in for SimpleFIN: Add an account → Through
// SimpleFIN with the bank-list pre-check, the setup token pasted and claimed, the modal's Through SimpleFIN group, a
// revoked access link asking for a new token, and the Remove confirm's pointer to SimpleFIN's own page. Scratch
// folders only; never the real Bridge. No Claude usage. SHOTS=<dir> also saves screenshots there, desktop and phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import * as sf from '../server/money/sync-simplefin.js';
import { createSimplefin } from '../server/money/simplefin.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { createFakeBridge, sampleBridge } from './fake-simplefin.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = sel => `document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`;
const clickText = (sel, t) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find(b => b.textContent.trim().startsWith(${JSON.stringify(t)})).click()`;

// Value: protects=the page half of M11: the SimpleFIN choice is enabled with its pre-check link and cost, the token form claims and shows the banks, the modal groups them under Through SimpleFIN with the last count, a 403 reads "needs a new setup token" with New token opening the renew form, and Remove points to SimpleFIN's page; fails_when=the choice is still disabled, the pre-check link is missing, the claim doesn't land, the group or its status is missing, or the token box keeps the token after Connect; why_new=M11; seam=the real server, store and page over the fake Bridge; no_claim=the real Bridge
test('Backpack: Through SimpleFIN, the pre-check, a claim, the SimpleFIN group, a revoked link, Remove', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-sf-page-'));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, 'finnamon-demo.db'), store.dbPath(dir));
  store.connect(store.dbPath(dir)).close();
  const fb = createFakeBridge(sampleBridge(Math.floor(Date.now() / 1000)));
  const client = createSimplefin({ fetch: fb.fetch, fakeBase: fb.base });
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys }, money: { simplefin: client, tickMs: 3600e3 } });
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/backpack.html`;
  const shot = async name => { if (process.env.SHOTS) { await sleep(150); writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); } };
  const openModal = async () => {
    await page.until('!document.querySelector("#purse").hidden && !!document.querySelector(".keys .bankkey")');
    await page.evaluate('document.querySelector(".bankkey .keyrow").click()');
    await page.until('document.querySelector("#accts").open && document.querySelectorAll(".bk").length > 0');
  };
  try {
    for (const phone of [false, true]) {
      const sfx = phone ? '-phone' : '';
      await page.open(url, { cookie: app.cookie, ...(phone ? { width: 390, height: 844, mobile: true } : {}) });
      await openModal();
      await page.evaluate('document.querySelector("#add-account").click()');
      await page.until('document.querySelector("#add").open && !!document.querySelector(".providers .choice")');
      assert.equal(await page.evaluate('[...document.querySelectorAll(".providers .choice")].find(c => c.querySelector("strong").textContent === "SimpleFIN Bridge").getAttribute("aria-disabled")'), null, 'SimpleFIN is enabled');
      assert.match(await page.evaluate(text('.providers .precheck')), /Is your bank on it\? SimpleFIN's bank list is free to search before you pay/);
      assert.match(await page.evaluate('document.querySelector(".providers .precheck a").href'), /^https:\/\/[^/]*simplefin\.org\/search-institutions$/);
      assert.match(await page.evaluate('[...document.querySelectorAll(".providers .choice")].find(c => c.querySelector("strong").textContent === "SimpleFIN Bridge").textContent'), /\$15 a year/);
      await shot(`add-pick${sfx}`);
      await page.evaluate('[...document.querySelectorAll(".providers .choice")].find(c => c.querySelector("strong").textContent === "SimpleFIN Bridge").click()');
      await page.until('!!document.querySelector("#sf-tok")');
      assert.equal(await page.evaluate('document.querySelectorAll("#add .precheck").length'), 1, 'the pre-check again, before claiming');
      assert.match(await page.evaluate(text('#add .lockline')), /never goes through my chat/);
      if (phone) { // the claim is the desktop's; the phone sees the form
        await page.evaluate(`document.querySelector("#sf-tok").value = ${JSON.stringify('x'.repeat(80))}`);
        await shot('add-simplefin-phone');
        await page.evaluate('document.querySelector("#add .ab-top .close").click()');
        await page.until('!document.querySelector("#add").open');
        continue;
      }
      await page.evaluate(`document.querySelector("#sf-tok").value = ${JSON.stringify(fb.setupToken())}`);
      await shot('add-simplefin');
      await page.evaluate(clickText('#add .ab-foot .btn', 'Connect'));
      await page.until('!!document.querySelector("#add .won")');
      assert.equal(await page.evaluate(text('#add .won h3')), '2 banks are in Financial accounts');
      assert.match(await page.evaluate(text('#add .won p')), /Harbor Credit Union, Tidewater Bank: 4 accounts and \d+ transactions so far/);
      assert.equal(fb.claimsMade, 1);
      await shot('add-simplefin-done');
      await page.evaluate(clickText('#add .ab-foot .btn', 'See all accounts'));
      await page.until('document.querySelector("#accts").open && !document.querySelector("#add").open');
      await page.evaluate('document.querySelector("#expand-all").click()');
      assert.match(await page.evaluate('[...document.querySelectorAll(".ac-div")].map(d => d.textContent).join("|")'), /Through SimpleFIN\|/);
      const sfBank = '[...document.querySelectorAll(".bk")].find(s => /Harbor Credit Union|Tidewater Bank/.test(s.querySelector(".bk-name").textContent))';
      assert.equal(await page.evaluate(`${sfBank}.querySelector(".bk-foot").textContent`), 'Remove this bank…', 'the heading says how it is read; the foot keeps its action');
      await page.evaluate('[...document.querySelectorAll(".ac-div")].find(d => /SimpleFIN/.test(d.textContent)).scrollIntoView({ block: "start" })');
      await shot('accounts-simplefin');
    }

    // SimpleFIN cuts the access link off: the next count marks both banks, and the modal asks for a new setup token
    fb.revoke();
    const db = store.connect(store.dbPath(dir));
    try { await sf.syncSimplefin(db, { client, configDir: dir }); } finally { db.close(); }
    for (const phone of [true, false]) { // the phone first: the desktop then pastes a new token
      await page.open(url, { cookie: app.cookie, ...(phone ? { width: 390, height: 844, mobile: true } : {}) });
      await openModal();
      const badges = await page.evaluate('[...document.querySelectorAll(".bk.need .badge")].map(b => b.textContent.trim())');
      assert.deepEqual(badges, ['needs a new setup token', 'needs a new setup token']);
      await page.evaluate('[...document.querySelectorAll(".ac-div")].find(d => /SimpleFIN/.test(d.textContent))?.scrollIntoView({ block: "start" })');
      await shot(`accounts-simplefin-revoked${phone ? '-phone' : ''}`);
      if (phone) continue;
      await page.evaluate(clickText('.bk .reconnect', 'New token'));
      await page.until('!!document.querySelector("#sf-tok")');
      assert.match(await page.evaluate(text('#add h2')), /^Reconnect (Harbor Credit Union|Tidewater Bank)$/);
      await shot('renew-simplefin');
      await page.evaluate(`document.querySelector("#sf-tok").value = ${JSON.stringify(fb.setupToken())}`);
      await page.evaluate(clickText('#add .ab-foot .btn', 'Connect'));
      await page.until('!!document.querySelector("#add .won")');
      assert.match(await page.evaluate(text('#add .won h3')), / is back$/);
      await page.evaluate(clickText('#add .ab-foot .btn', 'See all accounts'));
      await page.until('document.querySelector("#accts").open && !document.querySelector("#add").open');
      assert.equal(await page.evaluate('document.querySelectorAll(".bk.need").length'), 0);
      // Remove: the confirm points to SimpleFIN's own page
      await page.evaluate('document.querySelector("#expand-all").click()');
      await page.evaluate('[...document.querySelectorAll(".bk")].find(s => /Harbor Credit Union|Tidewater Bank/.test(s.querySelector(".bk-name").textContent)).querySelector(".bk-foot .lnk-q").click()');
      await page.until('document.querySelector("#rm-bank").open');
      assert.match(await page.evaluate(text('#rm-bank .lose')), /disconnect Star Quest on SimpleFIN Bridge's own page/);
      await shot('remove-simplefin');
      await page.evaluate('document.querySelector("#rm-bank").close()');
    }
  } finally { await page.close(); await app.close(); }
});
