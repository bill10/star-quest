// Home's conversation (the Log): your answer to a question is led by the question it answers, quoted, at the time you gave it, right above
// Vega's reply; a question answered by a tap before the thread kept taps shows the same way. Headless Chrome (test/chrome.js),
// the real server and the scripted Vega, a seeded thread. No Claude usage.
// protects: "if I answer your question on the bulletin by pick a choice, the log doesn't show the question at all but only your answer" (user 11/25)
// fails_when: the Log entry before Vega's 11:09 reply is not the user's "Signed, still running" under "You, to Q60" with the
//   question's first sentence quoted above it, or a typed answer's entry has no quote, or the Log fails to draw the thread
// seam=public/home.js entry (the conversation is the Log); public/billion.js logRows
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const t = (h, m, day = 0) => { const d = new Date(); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.toISOString(); };
const SEED = [
  { id: 'q60', at: t(23, 25, -1), from: 'billion', text: 'Acme: did you sign the contract, and is it still running? It decides the money plan\'s rows, so a yes adds one.', q: { id: 'q60', n: 60, status: 'answered', choices: ['Signed, still running', 'Not signed'], answer: 'Signed, still running', answeredVia: 'app', answeredAt: t(0, 8) } },
  { id: 'a1', at: t(23, 40, -1), from: 'billion', text: 'Note posted: the email digest is on the Bulletin.' },
  { id: 'q61', at: t(0, 1), from: 'billion', text: 'Which day suits the dentist?', q: { id: 'q61', n: 61, status: 'answered', choices: ['Tuesday'], answer: 'Friday', answeredVia: 'app', answeredAt: t(0, 2) } },
  { id: 'o61', at: t(0, 2), from: 'owner', via: 'app', text: 'Friday', re: 61 },
  { id: 'a2', at: t(0, 9), from: 'billion', text: 'Recorded. The contract now has its own row.' },
];
const ROWS = `JSON.stringify([...document.querySelectorAll('.convo .entries > li[data-id]')].map(li => ({ who: li.querySelector('b span').textContent,
  re: li.querySelector('.body p.re')?.textContent ?? null, text: li.querySelector('.body').lastElementChild.textContent })))`;

test('Home\'s Log: an answer is led by its question, quoted, right above Vega\'s reply', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-log-answer-'));
  writeFileSync(join(dir, 'chat.json'), JSON.stringify(SEED));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelectorAll(".convo .entries > li[data-id]").length >= 6', 20000);
    const rows = JSON.parse(await page.evaluate(ROWS));
    const reply = rows.findIndex(r => r.text.startsWith('Recorded.'));
    assert.deepEqual(rows[reply - 1], { who: 'You, to Q60', re: 'Acme: did you sign the contract, and is it still running?', text: 'Signed, still running' });
    assert.deepEqual(rows.find(r => r.text === 'Friday'), { who: 'You, to Q61', re: 'Which day suits the dentist?', text: 'Friday' });
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
