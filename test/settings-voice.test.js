// Settings > Voice: Home's mic (whisper.cpp) and Read aloud (Kokoro), both on the computer running Star Quest and only
// there. Headless Chrome (test/chrome.js), the real server with a fake whisper.cpp and ffmpeg on its PATH (or none), and
// Kokoro faked in the page (test/kokoro-page.js) where a test wants it set up. No sound, no model, no Claude usage.
// protects: each part as a label and a tick (whisper.cpp and its model; Kokoro) or "Not set up" and the command that sets
//   it up (npm start -- voice, npm start -- voice --read in a checkout), with the folder to run it in; nothing about the
//   browser's own dictation or voices; the speed's Slower / Faster stepping through the speeds, saved as sq.read.speed,
//   1.2× by default, and sent with the sample
// fails_when: a part that isn't set up has no command, a set-up part still offers one, the browser's voices are listed,
//   or the speed isn't saved or used
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';

// A fake whisper.cpp, ffmpeg and model, so GET /api/voice says stt: 'whisper'
function fakeWhisper(dir) {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'models'));
  writeFileSync(join(dir, 'models', 'ggml-base.en.bin'), 'model');
  for (const n of ['whisper-cli', 'ffmpeg']) { writeFileSync(join(bin, n), '#!/bin/sh\n'); chmodSync(join(bin, n), 0o755); }
  return { env: { PATH: `${bin}:/usr/bin:/bin` } };
}

async function settings({ whisper = false, kokoro = false } = {}, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-voice-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, voice: whisper ? fakeWhisper(dir) : { env: { PATH: '/nonexistent' } } });
  const page = await chrome();
  try {
    if (kokoro) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: KOKORO_PAGE });
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, height: 1300 });
    await page.until('!document.querySelector(".voice-set").hasAttribute("aria-busy")');
    await fn(page);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
}
const part = (page, name) => page.evaluate(`(() => { const d = document.querySelector(".part[data-part=${name}] dd"); return { text: d.textContent, cmd: d.querySelector(".cmd")?.textContent ?? null, tick: !!d.querySelector(".i-tick") }; })()`);

test('Settings > Voice with nothing set up: each part says Not set up with the command that sets it up, and where to run it', { skip: !CHROME && 'no Chrome to drive' }, () => settings({}, async page => {
  assert.equal(await page.evaluate('document.querySelector("#voice-h").textContent'), 'Voice');
  assert.deepEqual(await part(page, 'mic'), { text: 'Not set upnpm start -- voice', cmd: 'npm start -- voice', tick: false });
  assert.deepEqual(await part(page, 'read'), { text: 'Not set upnpm start -- voice --read', cmd: 'npm start -- voice --read', tick: false });
  assert.match(await page.evaluate('document.querySelector(".voice-set .where").textContent'), /^Run in \//, 'a checkout: the folder to run it in');
  assert.equal(await page.evaluate('document.querySelector(".voice-set .read").hidden'), true, 'no voice picker or speed');
  assert.doesNotMatch(await page.evaluate('document.querySelector(".voice-set").textContent'), /browser's|Google|Apple|System Settings|system voice/i, 'nothing about the browser\'s own voice or dictation');
  // Labels, not sentences: the parts' lines are short
  for (const p of ['mic', 'read']) assert.ok((await part(page, p)).text.length < 40);
}));

test('Settings > Voice with both set up: ticks, whisper\'s model named, no commands; the Kokoro picker and speed', { skip: !CHROME && 'no Chrome to drive' }, () => settings({ whisper: true, kokoro: true }, async page => {
  assert.deepEqual(await part(page, 'mic'), { text: 'whisper.cpp · base.en', cmd: null, tick: true });
  assert.deepEqual(await part(page, 'read'), { text: 'Kokoro', cmd: null, tick: true });
  assert.equal(await page.evaluate('document.querySelector(".voice-set .where").hidden'), true);
  assert.equal(await page.evaluate('document.querySelector(".voice-set .read").hidden'), false);
  assert.deepEqual(JSON.parse(await page.evaluate('JSON.stringify([...document.querySelectorAll("#voice option")].map(o => o.value))')), ['af_heart', 'am_michael', 'bf_emma']);
}));

test('Settings > Voice speed: Slower / Faster step through the speeds, saved as sq.read.speed, 1.2× by default, sent with the sample', { skip: !CHROME && 'no Chrome to drive' }, () => settings({ kokoro: true }, async page => {
  const shown = () => page.evaluate('document.querySelector("#speed-v").textContent');
  assert.equal(await shown(), '1.2×');
  await page.evaluate('document.querySelector("#faster").click()');
  assert.equal(await shown(), '1.3×');
  assert.equal(await page.evaluate('localStorage.getItem("sq.read.speed")'), '1.3');
  for (let i = 0; i < 3; i++) await page.evaluate('document.querySelector("#faster").click()');
  assert.equal(await shown(), '1.5×');
  assert.equal(await page.evaluate('document.querySelector("#faster").disabled'), true, 'no faster than 1.5');
  for (let i = 0; i < 6; i++) await page.evaluate('document.querySelector("#slower").click()');
  assert.equal(await shown(), '0.9×');
  assert.equal(await page.evaluate('document.querySelector("#slower").disabled'), true);
  await page.evaluate('document.querySelector("#faster").click(); document.querySelector("#faster").click(); document.querySelector("#faster").click()');
  assert.equal(await shown(), '1.2×');
  await page.evaluate('document.querySelector("#sample").click()');
  await page.until('window.__speeds.length > 0');
  assert.equal(await page.evaluate('window.__speeds.at(-1)'), 1.2, 'the sample is said at the chosen speed');
  assert.equal(await page.evaluate('window.__said.at(-1)'), 'Hi, I\'m Vega. This is how I\'ll sound.');
}));
