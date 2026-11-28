// A long reply on a phone, on Home in a real page: headless Chrome (test/chrome.js), the real server and the scripted
// Vega ("long" gets ~260 words: three paragraphs and a list). No Claude usage, no sound (speechSynthesis stubbed).
// protects: on a phone a long reply gets room: the box grows up over Vega as far as the strip under the menu, the whole
//   reply is in it at once (no pages) and scrolls inside it, the input row and Send stay in view, Read aloud reads all of it;
//   a short reply keeps today's five-line box; the desktop still pages a long reply (11/18: the box showed ~4 lines on an iPhone)
// fails_when: the phone's box stays five lines tall for a long reply, pages it, covers the menu or pushes Send off screen, a
//   short reply grows the box, or the desktop stops paging
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = 'document.querySelector(".line").textContent';
const HINT = '(document.querySelector(".next").hidden ? "" : document.querySelector(".next .pg").textContent)';
const FIRST = 'The answer differs for installing', LAST = 'a click turns it on or off.';
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;
const STUB = `(() => {
  localStorage.setItem('sq.read', '1');
  window.__said = [];
  let q = [], timer = null;
  const run = () => { if (timer || !q.length) return; q[0].onstart?.({}); timer = setTimeout(() => { timer = null; q.shift()?.onend?.({}); run(); }, 5); };
  const synth = {
    speak(u) { window.__said.push(u.text); q.push(u); run(); },
    cancel() { clearTimeout(timer); timer = null; const was = q; q = []; was.forEach(u => u.onerror?.({ error: 'interrupted' })); },
    resume() {}, pause() {},
    getVoices: () => [{ name: 'Test Voice', lang: 'en-US', voiceURI: 'test', default: true }],
    get speaking() { return q.length > 0; },
    get pending() { return q.length > 1; },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
})();`;
// The layout once the line has typed in: the boxes in CSS pixels
const LAYOUT = `(() => {
  const r = s => document.querySelector(s).getBoundingClientRect(), line = document.querySelector('.line');
  return { long: document.querySelector('.room').classList.contains('long'), vh: innerHeight, bar: r('.menu-open').bottom, plate: r('.plate').top,
    line: line.clientHeight, row: parseFloat(getComputedStyle(line).lineHeight), scroll: line.scrollHeight, send: r('.send').bottom, input: r('#say').bottom };
})()`;

async function reply(view, text, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-long-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '200';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, ...view });
    await page.until(`${LINE}.length > 0`, 20000);
    await page.evaluate('window.dispatchEvent(new Event("pointerdown"))'); // a tap: the page may speak
    await page.evaluate(SEND(text));
    await page.until(`!document.querySelector(".line").matches(".status") && ${LINE}.includes("${text === 'long' ? 'The answer differs' : 'Nothing has shipped'}")`, 20000);
    await page.evaluate('finishLine?.()'); // a tap: the rest of the line at once
    await page.until('!document.body.classList.contains("typing")', 10000);
    await page.until('!document.querySelector(".plate .say").getAnimations().length', 5000); // the box has grown from the status to the reply (11/23)
    await fn(page);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}

for (const [width, height] of [[390, 844], [360, 780]]) {
  test(`a long reply on a ${width}x${height} phone grows the box over Billion, whole and scrollable, Send in view`, { skip: !CHROME && 'no Chrome to drive' }, () => reply({ width, height, mobile: true }, 'long', async page => {
    const l = await page.evaluate(LAYOUT);
    assert.ok(l.long, 'the room is in its long-reply layout');
    assert.ok(l.line > 12 * l.row, `the box shows far more than five lines: ${l.line}px, ${Math.round(l.line / l.row)} lines`);
    assert.ok(l.plate > l.bar, `the box stops below the menu: plate top ${l.plate}, menu bottom ${l.bar}`);
    assert.ok(l.plate < l.vh * 0.45, `the box rises over most of the screen: plate top ${l.plate} of ${l.vh}`);
    assert.ok(l.send <= l.vh && l.input <= l.vh, `the input and Send stay on screen: ${l.input}, ${l.send} of ${l.vh}`);
    assert.doesNotMatch(await page.evaluate(HINT), /\d+\/\d+/, 'no pages');
    assert.ok((await page.evaluate(LINE)).includes(LAST), 'the whole reply is in the box');
    assert.ok(l.scroll > l.line, 'longer than the box: it scrolls inside it');
    await page.evaluate('document.querySelector(".line").scrollTop = 1e6');
    await page.until('document.querySelector(".line").classList.contains("above") && !document.querySelector(".line").classList.contains("below")', 3000);
    const end = await page.evaluate(`(() => { const line = document.querySelector('.line'), last = [...line.querySelectorAll('p')].at(-1).getBoundingClientRect(), box = line.getBoundingClientRect(); return last.bottom <= box.bottom + 1 && last.top >= box.top; })()`);
    assert.ok(end, 'scrolled to its end, the last paragraph is in the box');
    assert.equal((await page.evaluate(LAYOUT)).send, l.send, 'scrolling the reply does not move the input row');
    await page.until(`window.__said.join(" ").includes(${JSON.stringify(FIRST)}) && window.__said.join(" ").includes(${JSON.stringify(LAST)})`, 10000);
  }));
}

test('a short reply on a phone keeps the five-line box and the portrait as it is', { skip: !CHROME && 'no Chrome to drive' }, () => reply({ width: 390, height: 844, mobile: true }, 'fix the login', async page => {
  const l = await page.evaluate(LAYOUT);
  assert.equal(l.long, false);
  assert.ok(Math.abs(l.line - 5 * l.row) < 2, `five lines tall: ${l.line}px for rows of ${l.row}px`);
  assert.ok(l.plate > l.vh * 0.5, `the box sits low: plate top ${l.plate} of ${l.vh}`);
}));

test('the desktop still pages a long reply in its box', { skip: !CHROME && 'no Chrome to drive' }, () => reply({ width: 1440, height: 900 }, 'long', async page => {
  const l = await page.evaluate(LAYOUT);
  assert.equal(l.long, false);
  assert.match(await page.evaluate(HINT), /^1\/\d+/, 'the hint counts pages');
  assert.ok(l.plate > l.vh * 0.5, `the box sits low: plate top ${l.plate} of ${l.vh}`);
}));
