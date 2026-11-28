// Settings' Read aloud section: the voice picker and its sample. Headless Chrome (test/chrome.js), the real server, with
// window.speechSynthesis stubbed (several voices, delivered late with voiceschanged). No sound, no Claude usage.
// protects: the list's order (en-US, other English, the rest) and labels, "Automatic" resolving to the best voice,
//   choosing saving sq.read.voice (Automatic clearing it), Play sample speaking with the chosen voice and stopping,
//   a missing saved voice falling back to Automatic with a note, no speechSynthesis saying so, and Home's Read using it
// fails_when: the picker saves nothing, the sample uses another voice, Home ignores the saved voice, or a late voice list is never shown
// seam=window.__said / window.__voiceOf (the stub records each utterance's text and voice), window.__fire() for voiceschanged
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const VOICES = [
  { name: 'Anna', lang: 'de-DE', voiceURI: 'anna' },
  { name: 'Daniel', lang: 'en-GB', voiceURI: 'daniel' },
  { name: 'Zoe (Premium)', lang: 'en-US', voiceURI: 'zoe' },
  { name: 'Alex', lang: 'en-US', voiceURI: 'alex', default: true },
  { name: 'Samantha (Enhanced)', lang: 'en_US', voiceURI: 'sam' },
];
const STUB = (late = true, voices = VOICES) => `(() => {
  const V = ${JSON.stringify(voices)}; let ready = ${late ? 'false' : 'true'};
  window.__said = []; window.__voiceOf = []; window.__cancels = 0;
  const target = new EventTarget();
  const synth = {
    addEventListener: (...a) => target.addEventListener(...a), removeEventListener: (...a) => target.removeEventListener(...a),
    speak(u) { window.__said.push(u.text); window.__voiceOf.push(u.voice?.voiceURI ?? null); window.__last = u; },
    cancel() { window.__cancels++; const u = window.__last; window.__last = null; u?.onerror?.({ error: 'interrupted' }); },
    resume() {}, pause() {}, getVoices: () => ready ? V : [], speaking: false,
  };
  window.__fire = () => { ready = true; target.dispatchEvent(new Event('voiceschanged')); };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = function (text) { this.text = text; };
})();`;
const OPTS = 'JSON.stringify([...document.querySelectorAll("#voice option")].map(o => [o.parentNode.label ?? "", o.value, o.textContent]))';

test('Settings\' Read aloud picker: order, Automatic, saving, the sample, a missing voice, Home using it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-voice-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/settings.html`;
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB() });
    await page.open(url, { cookie: app.cookie, height: 1100 });
    await page.until('document.querySelector(".read .auto").textContent.includes("No voices are listed yet")');
    assert.equal(await page.evaluate('document.querySelector("#voice").disabled'), true);

    // Voices arrive late
    await page.evaluate('window.__fire()');
    await page.until('document.querySelectorAll("#voice option").length === 6');
    const opts = JSON.parse(await page.evaluate(OPTS));
    assert.deepEqual(opts.map(o => o[1]), ['', 'alex', 'sam', 'zoe', 'daniel', 'anna'], 'Automatic, en-US, other English, the rest, each by name');
    assert.deepEqual(opts.map(o => o[0]), ['', 'English (US)', 'English (US)', 'English (US)', 'Other English', 'Other languages']);
    assert.equal(opts[0][2], 'Automatic (best available)');
    assert.equal(opts[3][2], 'Zoe (Premium) · en-US');
    assert.equal(opts[2][2], 'Samantha (Enhanced) · en-US');
    assert.equal(await page.evaluate('document.querySelector("#voice").value'), '');
    assert.equal(await page.evaluate('document.querySelector(".read .auto").textContent'), 'Automatic uses Zoe (Premium) · en-US on this device.');

    // The sample, Automatic: Zoe; stoppable
    assert.equal(await page.evaluate('document.querySelector("#sample").textContent.trim()'), 'Play sample');
    await page.evaluate('document.querySelector("#sample").click()');
    assert.deepEqual(await page.evaluate('window.__said'), ['Hi, I\'m Vega. This is how I\'ll sound.']);
    assert.deepEqual(await page.evaluate('window.__voiceOf'), ['zoe']);
    assert.equal(await page.evaluate('document.querySelector("#sample").textContent.trim()'), 'Stop');
    await page.evaluate('document.querySelector("#sample").click()');
    assert.equal(await page.evaluate('document.querySelector("#sample").textContent.trim()'), 'Play sample');
    assert.equal(await page.evaluate('window.__cancels'), 1, 'Stop cancels the speech');

    // Choosing saves; the sample uses it
    await page.evaluate('window.__said.length = 0; window.__voiceOf.length = 0; const s = document.querySelector("#voice"); s.value = "daniel"; s.dispatchEvent(new Event("change"))');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read.voice")'), 'daniel');
    await page.evaluate('document.querySelector("#sample").click()');
    assert.deepEqual(await page.evaluate('window.__voiceOf'), ['daniel']);
    await page.evaluate('window.__last.onend()');
    assert.equal(await page.evaluate('document.querySelector("#sample").textContent.trim()'), 'Play sample', 'back when it ends');
    await page.evaluate('const x = document.querySelector("#voice"); x.value = "anna"; x.dispatchEvent(new Event("change"))');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read.voice")'), 'anna');
    const shot = process.env.SHOTS ? join(process.env.SHOTS, 'settings-read-aloud.png') : null;
    if (shot) writeFileSync(shot, await page.shot());

    // Home's Read speaks with the saved voice
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".tool[aria-pressed]")');
    await page.evaluate('window.__fire(); document.querySelector(".tool[aria-pressed]").click()');
    await page.until('window.__said.includes("Reading Vega\'s new messages aloud.")');
    assert.equal(await page.evaluate('window.__voiceOf.at(-1)'), 'anna', 'Home reads with the voice chosen in Settings');

    // Automatic clears it
    await page.open(url, { cookie: app.cookie });
    await page.evaluate('window.__fire()');
    await page.until('document.querySelector("#voice").value === "anna"');
    await page.evaluate('const y = document.querySelector("#voice"); y.value = ""; y.dispatchEvent(new Event("change"))');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read.voice")'), null);

    // A saved voice this device lacks: Automatic, and a note
    await page.evaluate('localStorage.setItem("sq.read.voice", "gone")');
    await page.open(url, { cookie: app.cookie });
    await page.evaluate('window.__fire()');
    await page.until('!document.querySelector(".read .missing").hidden');
    assert.equal(await page.evaluate('document.querySelector("#voice").value'), '');
    assert.match(await page.evaluate('document.querySelector(".read .missing").textContent'), /isn't available on this device/);
  } finally { await page.close(); await app.close(); }
});

test('Settings says read aloud isn\'t supported without speechSynthesis', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-voice-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'Object.defineProperty(window, "speechSynthesis", { value: undefined, configurable: true });' });
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie });
    await page.until('!document.querySelector(".read .unsupported").hidden');
    assert.equal(await page.evaluate('document.querySelector(".read .voicerow").hidden'), true);
  } finally { await page.close(); await app.close(); }
});

test('Settings\' Read aloud speed: Slower / Faster step through the speeds, saved as sq.read.speed, 1.2× by default, used as the utterance rate', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-speed-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  const page = await chrome();
  const shown = () => page.evaluate('document.querySelector("#speed-v").textContent');
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB(false) });
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, height: 1100 });
    await page.until('document.querySelectorAll("#voice option").length === 6');
    if (process.env.SHOT_DIR) { await page.evaluate('document.querySelector(".read").scrollIntoView()'); await new Promise(r => setTimeout(r, 300)); }
    if (process.env.SHOT_DIR) writeFileSync(join(process.env.SHOT_DIR, 'speed.png'), await page.shot());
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
    assert.equal(await page.evaluate('window.__last.rate'), 1.2, 'the sample is said at the chosen speed');
  } finally { await page.close(); await app.close(); }
});
