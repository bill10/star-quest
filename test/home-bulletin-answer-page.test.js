// A choice tapped and words typed on the Bulletin: Home, where the page goes, shows them in your box at once, led by the
// question, and Vega's box shows its status until the reply comes into it. Headless Chrome (test/chrome.js), the real server
// and the scripted Vega. No Claude usage.
// protects: "I answered Q192 on the Bulletin and Home still shows my last message, and Vega's status doesn't change" (user 12/14)
// fails_when: after the Bulletin takes you Home, your box shows anything but the answer under "Your answer to Qn", or Vega's
//   box has no status while Vega works on it, or Vega's reply never comes into the box
// seam=public/home.js takeUp, renderYours; public/billion.js sentElsewhere; public/bulletin.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const HOME = `JSON.stringify({ path: location.pathname, you: document.querySelector('.you p')?.textContent ?? null,
  lead: document.querySelector('.you small')?.textContent ?? null, live: document.querySelector('.live:not([hidden]) .line')?.textContent ?? null,
  said: document.querySelector('[aria-label="Vega\\'s message"]')?.textContent ?? '' })`;

test('Home after an answer on the Bulletin: your box carries it and Vega\'s box its status, then the reply', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  process.env.FAKE_STEP_MS = '2500'; // long enough to see the status before the reply
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const page = await chrome();
  // The page navigates under it (the Bulletin goes Home): a check that lands mid-navigation tries again
  const until = async (ok, what, ms = 20000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await page.evaluate(HOME).then(JSON.parse, () => null);
      if (v && ok(v)) return v;
      if (Date.now() > end) throw new Error(`timed out: ${what}: ${JSON.stringify(v)}`);
      await new Promise(r => setTimeout(r, 50));
    }
  };
  try {
    await mcp('notify_user', { text: 'Which day for the team lunch?', project: 'Team', choices: ['Tuesday', 'Friday'], recommended: 'Friday' });
    await mcp('notify_user', { text: 'Rename the sample board to Garden?', project: 'Team', choices: ['Rename', 'Keep it'] });
    const url = `http://127.0.0.1:${app.port}`;

    // A choice
    await page.open(`${url}/bulletin.html`, { cookie: app.cookie });
    await page.until('[...document.querySelectorAll(".item .opt")].some(b => b.textContent.startsWith("Friday"))', 20000);
    await page.evaluate('[...document.querySelectorAll(".item .opt")].find(b => b.textContent.startsWith("Friday")).click()');
    const tapped = await until(v => v.path === '/' && v.you === 'Friday' && v.live, 'Home with the choice and the status');
    assert.match(tapped.lead, /^Your answer to Q\d+ · Which day for the team lunch\?$/);
    await until(v => v.said.startsWith('Friday: done.'), 'Vega\'s reply in its box');

    // Words of your own
    await page.open(`${url}/bulletin.html`, { cookie: app.cookie });
    await page.until('[...document.querySelectorAll(".item .opt.own")].length > 0', 20000);
    await page.evaluate('document.querySelector(".item .opt.own").click()');
    await page.until('document.activeElement?.localName === "textarea"');
    await page.type('Rename it to Garden Plot');
    await page.key('Enter');
    const typed = await until(v => v.path === '/' && v.you === 'Rename it to Garden Plot' && v.live, 'Home with the words and the status');
    assert.match(typed.lead, /^Your answer to Q\d+ · Rename the sample board to Garden\?$/);
    const replied = await until(v => v.said.startsWith('Rename it to Garden Plot: done.'), 'Vega\'s reply in its box');
    assert.equal(replied.you, 'Rename it to Garden Plot', 'your words stay over the reply');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
