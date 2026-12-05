// Read aloud with Kokoro on the server, in the real pages: Settings > Voice's picker of Kokoro's voices and its sample, and Home's
// Read speaking Vega's new line through POST /api/voice/speak. Headless Chrome (test/chrome.js), the real server with
// the fake Kokoro child (test/fake-tts.js, short tones) and the scripted Vega; window.Audio wrapped to record what it
// plays, speechSynthesis stubbed to prove it's not used. No model, no Claude usage.
// protects: the picker listing Kokoro's voices (American then British, Heart chosen), choosing saving sq.read.kokoro,
//   Play sample saying it with that voice; Settings showing only the setup command when Kokoro isn't there (no picker,
//   no browser voices, no Mac system-voice tip); Home's Read saying a new line with Kokoro in the chosen voice, piece by
//   piece, and never with the browser's voice
// fails_when: the picker shows the browser's voices, the sample or Read ignores the chosen voice, a piece of the line
//   isn't played in the page, Read uses speechSynthesis, or the setup command is missing when Kokoro isn't set up
// seam=FAKE_TTS_LOG (each piece the fake said, with its voice), window.__played and window.__said
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import { kokoroModelDir, KOKORO_FILES } from '../server/tts.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FAKE = join(dirname(fileURLToPath(import.meta.url)), 'fake-tts.js');
const STUB = `(() => {
  window.__played = []; window.__said = [];
  const A = window.Audio;
  window.Audio = function () { const a = new A(); const play = a.play.bind(a); a.play = () => { window.__played.push(a.src.slice(0, 15)); return play(); }; return a; };
  Object.defineProperty(window, 'speechSynthesis', { value: { addEventListener() {}, speak(u) { window.__said.push(u.text); setTimeout(() => u.onend?.({}), 10); }, cancel() {}, resume() {},
    getVoices: () => [{ name: 'Samantha', lang: 'en-US', voiceURI: 'sam', default: true }] }, configurable: true });
  window.SpeechSynthesisUtterance = function (t) { this.text = t; };
})();`;

function scratch(model = true) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-kokoro-'));
  if (model) for (const f of [...KOKORO_FILES, 'onnx/model.onnx']) { const p = join(kokoroModelDir(dir), f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, 'x'); }
  const log = join(dir, 'tts.log');
  return { dir, tts: { worker: FAKE, env: { ...process.env, FAKE_TTS_LOG: log, FAKE_TTS_MS: '60' } }, said: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(l => !l.startsWith('LOAD')) : []) };
}

test('Settings > Voice with Kokoro: a tick, its voices, Heart first, choosing saves, the sample speaks with it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const s = scratch();
  const app = await startServer({ skills: NO_SKILLS, configDir: s.dir, port: 0, billion: false, tts: s.tts });
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, height: 1300 });
    await page.until('!document.querySelector(".voice-set .read").hidden');
    assert.equal(await page.evaluate('document.querySelector(".part[data-part=read] dd").textContent'), 'Kokoro');
    assert.ok(await page.evaluate('!!document.querySelector(".part[data-part=read] .ok .i-tick")'), 'a tick');
    const opts = JSON.parse(await page.evaluate('JSON.stringify([...document.querySelectorAll("#voice option")].map(o => [o.parentNode.label, o.value, o.textContent]))'));
    assert.deepEqual(opts[0], ['American English', 'af_heart', 'Heart · American, female']);
    assert.ok(opts.some(o => o[0] === 'British English' && o[1] === 'bf_emma'));
    assert.ok(opts.findIndex(o => o[0] === 'British English') > opts.findLastIndex(o => o[0] === 'American English'), 'American, then British');
    assert.equal(await page.evaluate('document.querySelector("#voice").value'), 'af_heart');
    assert.equal(await page.evaluate('!!document.querySelector(".part[data-part=read] .cmd")'), false, 'no setup command: it\'s set up');
    assert.equal(await page.evaluate('!!document.querySelector(".hint.mac")'), false, 'no Mac system-voice advice');

    await page.evaluate('const v = document.querySelector("#voice"); v.value = "am_michael"; v.dispatchEvent(new Event("change"))');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read.kokoro")'), 'am_michael');
    assert.equal(await page.evaluate('localStorage.getItem("sq.read.voice")'), null, 'no browser voice saved');

    await page.evaluate('document.querySelector("#sample").focus()');
    await page.key('Enter'); // a real key: a gesture, so the page may play sound
    await page.until('window.__played.some(s => s.startsWith("blob:"))', 10000);
    assert.deepEqual(s.said(), ['am_michael Hi, I\'m Vega. This is how I\'ll sound.']);
    await page.until('document.querySelector("#sample span").textContent === "Play sample"', 10000);
    assert.deepEqual(await page.evaluate('window.__said'), [], 'never the browser\'s voice');
  } finally { await page.close(); await app.close(); rmSync(s.dir, { recursive: true, force: true }); }
});

test('Settings > Voice without Kokoro: the command that sets it up, and no picker, no browser voices', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const s = scratch(false);
  const app = await startServer({ skills: NO_SKILLS, configDir: s.dir, port: 0, billion: false, tts: s.tts });
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await page.open(`http://127.0.0.1:${app.port}/settings.html`, { cookie: app.cookie, height: 1300 });
    await page.until('!!document.querySelector(".part[data-part=read] .cmd")');
    assert.equal(await page.evaluate('document.querySelector(".part[data-part=read] .cmd").textContent'), 'npm start -- voice --read');
    assert.equal(await page.evaluate('document.querySelector(".part[data-part=read] .off").textContent'), 'Not set up');
    assert.equal(await page.evaluate('document.querySelector(".voice-set .read").hidden'), true, 'no picker, no speed');
    assert.equal(await page.evaluate('document.querySelectorAll("#voice option").length'), 0, 'no browser voices listed');
    assert.equal(await page.evaluate('!!document.querySelector(".hint.mac")'), false, 'no Mac system-voice tip');
  } finally { await page.close(); await app.close(); rmSync(s.dir, { recursive: true, force: true }); }
});

test('Home\'s Read with Kokoro: a new line of Billion\'s is said by the server in the chosen voice, piece by piece', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const s = scratch();
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '300';
  const app = await startServer({ skills: NO_SKILLS, configDir: s.dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, tts: s.tts });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${STUB}\nlocalStorage.setItem('sq.read.kokoro', 'bf_emma');` });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line").textContent.length > 0');
    await page.evaluate('document.activeElement?.blur()');
    await page.key('r'); // out of the box, R is the switch; a real key is a gesture, so the page may play sound
    await page.until('document.querySelector(".tool[aria-pressed]").getAttribute("aria-pressed") === "true"');
    const start = Date.now();
    while (!s.said().some(l => l.includes('Reading Vega'))) { if (Date.now() - start > 10000) throw new Error(`no confirmation: ${s.said()}`); await new Promise(r => setTimeout(r, 50)); }
    assert.equal(s.said()[0], 'bf_emma Reading Vega\'s new messages aloud.');
    // The fake logs a piece when it starts making it, before the page has its audio. A send stops the voice (home.js
    // hush), so the confirmation must have played in the page first, or the send would cut it off before it played
    const blobs = 'window.__played.filter(s => s.startsWith("blob:")).length';
    await page.until(`${blobs} >= 1`, 10000);
    const before = Number(await page.evaluate(blobs));

    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('ask me something');
    await page.key('Enter');
    // The turn's reply comes first, with Next; the question it asked follows (unread(): a reply ends its group)
    await page.until('document.querySelector(".line").textContent.includes("One thing needs you") && !document.querySelector(".next").hidden && !document.body.classList.contains("typing")', 20000);
    await new Promise(r => setTimeout(r, 500)); // a control that just appeared ignores a press for a moment
    await page.evaluate('document.querySelector(".next").click()');
    await page.until('document.querySelector(".line").textContent.includes("Merge it?")', 20000);
    const t0 = Date.now();
    while (!s.said().some(l => l.includes('Choices: Merge it'))) { if (Date.now() - t0 > 15000) throw new Error(`not read: ${s.said().join(' | ')}`); await new Promise(r => setTimeout(r, 50)); }
    const pieces = s.said().slice(1);
    assert.ok(pieces.every(l => l.startsWith('bf_emma ')), 'the chosen voice');
    assert.ok(pieces.some(l => l.includes('Question 1.')), JSON.stringify(pieces));
    assert.ok(!pieces.some(l => /On it|Reading the login code/.test(l)), 'no status is read');
    // Each piece of the line played in the page: the next piece is made while one plays, so the last one is logged
    // before it plays, and this waits for it rather than looking the moment the server has made it
    await page.until(`${blobs} - ${before} >= ${pieces.length}`, 10000).catch(async () => {
      assert.fail(`played in the page: ${await page.evaluate(blobs)} blobs, ${before} before the send, ${pieces.length} pieces`);
    });
    assert.deepEqual(await page.evaluate('window.__said'), [], 'never the browser\'s voice');
  } finally { await page.close(); await app.close(); rmSync(s.dir, { recursive: true, force: true }); }
});
