// Settings in a real page, headless Chrome (test/chrome.js), on the real server with its
// checkout a scratch clone two commits behind its origin (test/update.test.js) and a spawn
// that restarts nothing. No Claude usage. SHOTS=<dir> also saves screenshots there.
// protects: the gear at the end of every page's menu, S, the version line, "N updates available", What's new, Update
// fails_when: the gear or S opens nothing, the version or count is missing, What's new lists nothing, Update starts nothing
// seam=the spawn (injected)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { scratchCheckout } from './scratch-git.js';

const PAGES = readdirSync(new URL('../public/', import.meta.url)).filter(f => f.endsWith('.html'));

test('every page\'s menu ends with the gear, S on its key cap', () => {
  for (const f of PAGES) {
    const html = readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
    const tabs = [...html.matchAll(/data-dest="(\w+)"/g)].map(m => m[1]);
    assert.deepEqual(tabs, ['home', 'bulletin', 'quests', 'skills', 'backpack', 'party', 'settings'], f);
    assert.match(html, /<li class="gear"><a class="tab" href="settings\.html" data-dest="settings" aria-keyshortcuts="S"/, f);
    assert.equal((html.match(/aria-current="page"/g) || []).length, f === 'settings.html' ? 1 : (html.includes('aria-current') ? 1 : 0), f);
  }
});

test('the gear opens Settings: the version, "2 updates available", What\'s new, and Update', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const s = scratchCheckout(), dir = mkdtempSync(join(tmpdir(), 'sq-settings-'));
  const calls = [];
  const spawn = (file, args, opts) => { calls.push({ file, args, opts }); return { pid: 1, on() {}, unref() {} }; };
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, update: { dir: s.dir, spawn } });
  const page = await chrome();
  const shot = async name => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); };
  try {
    s.push('Quests page: the Schedules strip keeps titles readable', 'fix: Home keeps the unsent text across tab switches');
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: s.dir, encoding: 'utf8' }).trim();
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".menu .gear .mn")).position'), 'absolute', 'icon only on desktop, its name for screen readers');
    await page.evaluate('document.querySelector(".menu [data-dest=settings]").click()');
    await page.until('location.pathname === "/settings.html" && document.readyState === "complete"');
    assert.equal(await page.evaluate('document.querySelector(".menu [aria-current]").dataset.dest'), 'settings');
    await page.until(`document.querySelector(".ver-name")?.textContent.includes("${sha}")`);
    await page.evaluate('document.activeElement.blur()');
    // A fetch-free read is cached; Check for updates fetches
    await page.evaluate('document.querySelector("[data-do=check]").click()');
    await page.until('document.querySelector(".ver .new")?.textContent.includes("2 updates available")');
    const text = await page.evaluate('document.querySelector(".ver").textContent');
    assert.match(text, new RegExp(`Star Quest ${sha} · \\d{1,2} [A-Z][a-z]{2} \\d{4}`));
    assert.match(text, /2 updates available · What's new/);
    await page.until('!document.querySelector(".ver .checking")');
    await shot('settings-desktop');
    await page.evaluate('document.querySelector("[data-do=news]").click()');
    await page.until('document.querySelector("#news").open');
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#news .commits li span")].map(s => s.textContent)'),
      ['fix: Home keeps the unsent text across tab switches', 'Quests page: the Schedules strip keeps titles readable']);
    await shot('settings-whats-new');
    await page.key('Escape');
    await page.until('!document.querySelector("#news").open');
    // Update: no workers, so it starts at once (the spawn here restarts nothing)
    await page.evaluate('document.querySelector("[data-do=update]").click()');
    await page.until('document.querySelector(".ver .busy")?.textContent.includes("Updating…")');
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0].args[1]).dir, s.dir);
    await shot('settings-updating');

    // The hidden Map's old link lands on Quests, and S works from there
    await page.open(`http://127.0.0.1:${app.port}/map.html`, { cookie: app.cookie });
    assert.equal(await page.evaluate('location.pathname'), '/quests.html');
    await page.key('s');
    await page.until('location.pathname === "/settings.html"');

    // A phone: the gear is a row in the menu
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelector(".ver-name code")');
    await shot('settings-mobile');
    await page.evaluate('document.querySelector(".menu-open").click()');
    await page.until('document.querySelector("#menu:popover-open")');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".menu .gear .what")).display'), 'block');
    await shot('settings-mobile-menu');
  } finally { await page.close(); await app.close(); s.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});

// protects: the gear's dot on every page when the checkout was pulled past the commit the server runs (the bug: Settings said up to date)
// fails_when: no dot without opening Settings, a dot when up to date, or Settings offers Update (a pull) instead of a restart
// seam=the spawn (injected); real git on a scratch origin and clone
test('the gear\'s dot: booted at A, the checkout pulled to C, every page shows it, and Settings offers "Restart to use 2 changes"', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const s = scratchCheckout(), dir = mkdtempSync(join(tmpdir(), 'sq-settings-'));
  const calls = [];
  const spawn = (file, args, opts) => { calls.push({ file, args, opts }); return { pid: 1, on() {}, unref() {} }; };
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, update: { dir: s.dir, spawn } });
  const page = await chrome();
  const shot = async name => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); };
  const dot = 'document.querySelector(".menu [data-dest=settings] .dot")';
  try {
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until('document.readyState === "complete" && document.querySelector(".menu [data-dest=settings] .dot")');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(await page.evaluate(`${dot}.hidden`), true, 'up to date: no dot');

    s.push('Quests page: wider cards', 'fix: Home keeps the draft');
    execFileSync('git', ['pull', '-q', '--ff-only', 'origin', 'main'], { cwd: s.dir }); // as Vega does after a merge
    await page.open(`http://127.0.0.1:${app.port}/quests.html`, { cookie: app.cookie });
    await page.until(`!${dot}.hidden`);
    assert.equal(await page.evaluate(`getComputedStyle(${dot}).display`), 'block');
    assert.equal(await page.evaluate(`${dot}.textContent`), 'Updates available');
    await shot('gear-dot');

    await page.evaluate('document.querySelector(".menu [data-dest=settings]").click()');
    await page.until('document.querySelector(".ver .new")?.textContent.includes("2 updates available")');
    const btn = await page.evaluate('document.querySelector("[data-do=update]").textContent');
    assert.equal(btn, 'Restart to use 2 changes');
    await shot('settings-restart');
    await page.evaluate('document.querySelector("[data-do=update]").click()');
    await page.until('document.querySelector(".ver .busy")?.textContent.includes("restarts on the new code")');
    assert.equal(calls.length, 1);
  } finally { await page.close(); await app.close(); s.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});

// protects: Settings' Remote access (server/remote.js): off, the command that turns it on; on, the tailnet URL and the sign-in link to copy
// fails_when: the section is missing, says nothing when off, or hides the URL or the link when on; a narrow screen scrolls sideways
// seam=config.json and remote-token written by hand, as `npm start -- remote` would; no tailscale
test('Settings\' Remote access: off says how to turn it on; on shows the URL and the sign-in link', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-settings-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  const shot = async name => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${name}.png`), await page.shot()); };
  try {
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie });
    await page.until('document.querySelector(".rem pre code")?.textContent === "npm start -- remote"');
    assert.match(await page.evaluate('document.querySelector(".rem").textContent'), /Off\..*Tailscale/s);
    await new Promise(r => setTimeout(r, 700)); // the plates' unfurl
    await shot('settings-remote-off');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ allowedOrigins: ['https://mini.tail1.ts.net'] }));
    writeFileSync(join(dir, 'remote-token'), 'r'.repeat(43));
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelector(".rem .ok")');
    assert.equal(await page.evaluate('document.querySelector(".rem .ok a").textContent'), 'https://mini.tail1.ts.net/');
    assert.equal(await page.evaluate('document.querySelector(".rem pre code").textContent'), `https://mini.tail1.ts.net/?t=${'r'.repeat(43)}`);
    assert.ok(await page.evaluate('!!document.querySelector("[data-do=copy-link]")'));
    assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'no sideways scroll on a phone');
    await page.evaluate('document.querySelector(".rem").scrollIntoView()');
    await new Promise(r => setTimeout(r, 700));
    await shot('settings-remote-on-mobile');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
