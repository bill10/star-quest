// Vega stuck on a Claude Code dialog, on Home in a real page: headless Chrome (test/chrome.js), the real server
// and the scripted Vega drawing Claude Code's auto-compact offer at rest. No Claude usage.
// protects: Home saying, in Vega's voice, that it is stuck on a Claude Code question, quoting it, its options as
//   buttons that answer it in Vega's terminal, and Open terminal; the box going back to Vega's line once answered
// fails_when: Home shows "On it…" or nothing, an option button sends no key or the wrong one, or the box stays stuck
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, fakeRepo, fakeWorker, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 10000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('timed out'); await sleep(50); } };
const CHOICES = 'JSON.stringify([...document.querySelectorAll(".choices.dialog .choice strong")].filter(b => b.offsetParent).map(b => b.textContent))';

test('Home: Billion stuck on a Claude Code dialog says so, shows the question, and a button answers it in its terminal', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-home-dialog-'));
  const was = process.env.FAKE_DIALOG_AT_REST_MS;
  process.env.FAKE_DIALOG_AT_REST_MS = '1500';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (was === undefined) delete process.env.FAKE_DIALOG_AT_REST_MS; else process.env.FAKE_DIALOG_AT_REST_MS = was;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line.stuck")', 15000);
    assert.match(await page.evaluate('document.querySelector(".live .line").textContent'), /^I'm stuck on a Claude Code question:We recommend compacting earlier/);
    assert.match(await page.evaluate('document.querySelector(".live .line .asked").textContent'), /Want to autocompact at 400k tokens instead\?/);
    assert.deepEqual(JSON.parse(await page.evaluate(CHOICES)), ['Autocompact at 400k tokens', 'Keep 1M tokens (default via auto setting)']);
    assert.equal(await page.evaluate('[...document.querySelectorAll(".also .btn")].some(b => b.textContent === "Open terminal" && b.offsetParent)'), true);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.evaluate('[...document.querySelectorAll(".choices.dialog .choice")][1].click()');
    await page.until('!document.querySelector(".line.stuck")', 8000);
    assert.match(app.billion.screen.lines(40).join('\n'), /DIALOG ANSWERED Keep 1M tokens/, 'Down, then Enter, reached its terminal');
    assert.equal(await page.evaluate(CHOICES), '[]', 'the options went with it');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// protects: Vega reading a [Job board] notice about a worker's dialog is not shown as stuck itself (11/16: Home showed
//   "I'm stuck on a Claude Code question" with five buttons made of the notice's wrapped lines, Vega at rest)
// fails_when: the notice quotes the dialog in a dialog's shape, or the detector takes the transcript's "> " echo of it as
//   a list of options; the worker's card stops showing Needs input
test('Home: a worker stopped on a dialog tells Billion, and Home does not show Billion as stuck', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-home-notice-'))), repo = fakeRepo('kestrel');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 },
    quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } } });
  const page = await chrome();
  const billionScreen = () => app.billion.screen.lines(80).join('\n');
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    app.quests.addRepo(repo.dir);
    const { card } = app.quests.post({ title: 'Clean the build', repo: 'kestrel', detail: 'FAKE:dialog', requiresPr: false });
    await app.quests.dispatch();
    await until(() => app.quests.view().cards.find(c => c.id === card.id)?.status === 'needs-input', 15000);
    await until(() => /^> \[Job board\] .*stopped on a Claude Code question/m.test(billionScreen()), 15000);
    // The same notice in its old, dialog-shaped wording, echoed the same way: still not a dialog on Vega's screen
    app.billion.send(`[Job board] Kestrel on "Clean the build" (quest ${card.id}) is stopped on a Claude Code question and can't go on until it's answered:\nDo you want to proceed?\nIts options: Yes / No. The user can answer it on the quest's card on the Quests page, or in its terminal on Party.`);
    await until(() => /^  Do you want to proceed\?$/m.test(billionScreen()), 15000);
    await sleep(1500);
    assert.equal(app.billion.dialog ?? null, null, 'Vega is not on a dialog');
    assert.equal(await page.evaluate('!!document.querySelector(".line.stuck")'), false, 'Home does not say Vega is stuck');
    assert.equal(await page.evaluate(CHOICES), '[]');
    await page.open(`http://127.0.0.1:${app.port}/quests.html`, { cookie: app.cookie });
    await page.until('/is stuck on a Claude Code question/.test(document.body.textContent) && document.querySelectorAll(".wopt").length === 3', 10000);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); }
});
