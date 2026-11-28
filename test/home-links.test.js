// A bare https:// URL in Vega's words is a link on Home's box and in the Log, in a real page: headless Chrome (test/chrome.js),
// the real server and the scripted Vega, which echoes the first 60 characters of what it is told in its tell_user.
// protects: Vega's tell_user text with a bare URL rendering a clickable <a> (target _blank, rel noopener noreferrer, no trailing
//   punctuation) in the box and in the Log
// fails_when: the URL stays plain text in either place, takes the closing quote or full stop into its href, or the link opens in this tab
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINKS = sel => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map(a => [a.href, a.target, a.rel, a.textContent]))`;
const URL_ = 'https://news.ycombinator.com/item?id=50526152';

test('Home: a bare URL in Billion\'s reply is a link in the box and in the Log', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-links-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line")?.textContent.length > 0', 20000);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type(`See ${URL_}.`);
    await page.key('Enter');
    const want = [URL_, '_blank', 'noopener noreferrer', URL_]; // a page may keep a copy of the line to measure it: every link is this one
    await page.until(`${LINKS('.line a')} !== "[]"`, 20000);
    for (const l of JSON.parse(await page.evaluate(LINKS('.line a')))) assert.deepEqual(l, want, 'the box');
    await page.until(`${LINKS('.said.by .body a')} !== "[]"`, 10000);
    assert.deepEqual(JSON.parse(await page.evaluate(LINKS('.said.by .body a'))), [want], 'the Log');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
