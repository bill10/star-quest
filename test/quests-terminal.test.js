// Quests: an In progress card opens its worker's terminal over the page (public/term.js, Party's), in a real page,
// headless Chrome (test/chrome.js), on the real server with the demo's quest log and scripted workers
// (test/fake-worker.js prints GOT INPUT for what reaches its pty). No Claude usage.
// protects: Open terminal on a live card, by Tab and Enter, showing that worker's screen in place with the keys on it;
//   its status as a button to the same place; a Gone worker with no way in; a Needs input card's answers still its own
// fails_when: the card has no link, the link navigates away or opens another agent, keys don't reach the worker, Esc
//   can't close it, the focus doesn't come back to the card, a gone card offers a dead terminal, or answering a
//   worker's dialog opens the terminal instead
// seam=none (the real server, quests-state and screen-input)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeWorker, NO_SKILLS, seedQuests, seedWorkers } from './demo.js';
import { CHROME, chrome } from './chrome.js';

test('Quests: an In progress card opens its worker\'s terminal in place, typed into, closed with Esc', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-questterm-'));
  const repos = seedQuests(dir);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } } });
  seedWorkers(app);
  app.quests.post({ title: 'Clear the build folder', repo: repos['agent-007'], detail: 'FAKE:wait\nFAKE:dialog\nFAKE:steps=Cleaning up' });
  app.quests.post({ title: 'Quit early', repo: repos['agent-007'], detail: 'FAKE:exit' });
  const page = await chrome();
  const card = title => `[...document.querySelectorAll("#doing + .qs > li")].find(li => li.querySelector("h3").textContent === ${JSON.stringify(title)})`;
  const login = card('Fix the login bug');
  try {
    await page.open(`http://127.0.0.1:${app.port}/quests.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll("#doing + .qs > li").length === 5');
    await page.until(`${card('Quit early')}?.querySelector(".st-gone") && ${card('Clear the build folder')}?.querySelector(".wask")`);

    // A live card: Open terminal, and its status a button titled for the same place; a gone one has neither
    assert.equal(await page.evaluate(`${login}.querySelector(".qterm").textContent`), 'Open Kestrel\'s terminal');
    assert.equal(await page.evaluate(`${login}.querySelector("button.st").title`), 'Open Kestrel\'s terminal');
    assert.equal(await page.evaluate(`${card('Quit early')}.querySelector(".qterm, button")`), null, 'a gone worker: no terminal to open');
    assert.match(await page.evaluate(`${card('Quit early')}.querySelector(".st").title`), /no longer running/);

    // Needs input: an answer button answers the dialog and opens nothing
    await page.evaluate(`${card('Clear the build folder')}.querySelector(".wopt").click()`);
    await page.until(`!${card('Clear the build folder')}?.querySelector(".wask")`);
    assert.equal(await page.evaluate('document.querySelector("#term").open'), false, 'the answer did not open the terminal');

    // Keyboard: Open terminal is a Tab stop, Enter opens it over Quests with the keys on it
    await page.evaluate(`${login}.querySelector(".qterm").focus()`);
    await page.key('Enter');
    await page.until('document.querySelector("#term").open');
    assert.equal(await page.evaluate('location.pathname'), '/quests.html', 'no page switch');
    assert.equal(await page.evaluate('document.querySelector("#th").textContent'), 'Kestrel');
    assert.match(await page.evaluate('document.querySelector("#term .job").textContent'), /Fix the login bug/);
    assert.equal(await page.evaluate('document.activeElement.matches("#term .typein")'), true);
    await page.until('document.querySelector("#term .screen").textContent.includes("Fake worker is ready")');

    // A key reaches the worker's pty, and its screen shows it
    await page.type('z');
    await page.until('document.querySelector("#term .screen").textContent.includes(\'GOT INPUT "z"\')');

    // Ctrl-] off the keys, then Esc closes it, the focus back on the card's Open terminal
    await page.key(']', { ctrl: true });
    await page.key('Escape');
    await page.until('!document.querySelector("#term").open');
    await page.until(`document.activeElement === ${login}.querySelector(".qterm")`);
    assert.equal(await page.evaluate('location.pathname'), '/quests.html', 'Esc closed the terminal, not the page');

    // The status opens it too, and so does a click on the card itself; Details does not
    await page.evaluate(`${card('A game menu for every screen')}.querySelector("button.st").click()`);
    await page.until('document.querySelector("#term").open && document.querySelector("#th").textContent === "Viper"');
    await page.evaluate('document.querySelector("#term").close()');
    await page.evaluate(`${login}.querySelector("details.brief summary").click()`);
    assert.equal(await page.evaluate('document.querySelector("#term").open'), false, 'Details is Details');
    await page.evaluate(`${login}.querySelector("h3").click()`);
    await page.until('document.querySelector("#term").open && document.querySelector("#th").textContent === "Kestrel"');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
