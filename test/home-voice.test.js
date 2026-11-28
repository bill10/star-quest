// Dictation on Home: the icon-only mic, in a real page (headless Chrome, test/chrome.js) with the real server and the
// scripted Vega: the voice detector stubbed (window.vad) and a fake whisper.cpp and ffmpeg on the server's PATH. The mic
// is whisper's only: the browser's SpeechRecognition is never used, so without whisper there is no mic at all. No Claude
// usage, no microphone.
// protects: whisper on the server transcribing each utterance, its words appended in order after what was typed (one
//   space between), Transcribing… meanwhile, speech that ended at the stop still transcribed, nothing sent until you
//   press Send, Esc stopping it, in a browser with no SpeechRecognition (Firefox) as in any other; without whisper no
//   mic in the row (and no Read without Kokoro), even where the browser has SpeechRecognition; the mic deaf while Read
//   aloud speaks (Paused while Vega speaks, an utterance then never sent), listening again after, and the mic pressed
//   over the voice stopping it and listening at once; the mic's silence and time limits (public/voice.js)
// fails_when: speech replaces the typed words or runs into them, a final result sends the message, Esc leaves the mic on,
//   the mic shows (or the browser's dictation runs) without whisper on the server, or Vega's own voice is typed into the box
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';
import { appendTranscript, chooseEngine, mediaErrorMessage, TITLE_WHISPER } from '../public/voice.js';

// A SpeechRecognition that records being made: the mic must never use it
const SPY = `(() => {
  window.__recs = 0;
  window.SpeechRecognition = window.webkitSpeechRecognition = class { constructor() { window.__recs++; } start() {} stop() {} abort() {} };
})()`;
const NONE = 'delete window.SpeechRecognition; delete window.webkitSpeechRecognition; window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined;';

// The voice detector, stubbed: window.__vad holds the options the page gave MicVAD, so the test ends utterances
// (onSpeechEnd with 16 kHz samples); destroy() hands over window.__tail, as submitUserSpeechOnPause does
const VAD = `(() => {
  window.ort = {};
  window.__vads = 0;
  window.vad = { MicVAD: { new: async o => { window.__vad = o; window.__vads++; return {
    start: async () => { window.__on = true; },
    pause: async () => {},
    destroy: async () => { window.__on = false; if (window.__tail) { const t = window.__tail; window.__tail = null; o.onSpeechEnd(t); } },
  }; } } };
  window.__utter = n => window.__vad.onSpeechEnd(new Float32Array(n).fill(0.1));
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
})()`;

// whisper: a fake whisper.cpp (it says how many bytes of WAV it got, after a pause) and ffmpeg, and a model, for the server
function fakeWhisper(dir) {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'models'));
  writeFileSync(join(dir, 'models', 'ggml-base.en.bin'), 'model');
  writeFileSync(join(bin, 'whisper-cli'), '#!/bin/sh\nwhile [ "$1" != -f ]; do shift; done\nsleep 0.4\necho "[BLANK_AUDIO]"\necho " heard $(wc -c < "$2" | tr -d \' \') bytes"\n');
  writeFileSync(join(bin, 'ffmpeg'), '#!/bin/sh\nfor a; do last=$a; done\nwhile [ "$1" != -i ]; do shift; done\ncp "$2" "$last"\n');
  chmodSync(join(bin, 'whisper-cli'), 0o755);
  chmodSync(join(bin, 'ffmpeg'), 0o755);
  return { env: { PATH: `${bin}:/usr/bin:/bin` } };
}

async function home(script, { whisper = false, path = '/' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-voice-'));
  const voice = whisper ? fakeWhisper(dir) : { env: { PATH: '/nonexistent' } };
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, voice });
  const page = await chrome();
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
  await page.open(`http://127.0.0.1:${app.port}${path}`, { cookie: app.cookie, height: 1100 });
  if (path === '/') await page.until('document.querySelector(".line")?.textContent.length > 0');
  return { app, page, done: async () => { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('with whisper on the server, the mic transcribes there: each utterance in order, Transcribing…, nothing sent, Esc keeps the last words', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  // No SpeechRecognition at all, as in Firefox: whisper doesn't need it
  const { app, page, done } = await home(NONE + VAD, { whisper: true });
  try {
    const mic = 'document.querySelector(".reply .mic")', pill = 'document.querySelector(".heard")', box = 'document.querySelector("#say")';
    await page.until(`${mic}.dataset.engine === "whisper"`);
    assert.equal(await page.evaluate(`${mic}.disabled`), false);
    assert.equal(await page.evaluate(`${mic}.title`), TITLE_WHISPER);
    assert.equal(await page.evaluate(`${mic}.hidden`), false);
    assert.equal(await page.evaluate(`${mic}.textContent.trim()`), '', 'icon only: no "Voice" label');
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-label")`), 'Dictate a message');
    assert.ok(await page.evaluate(`${mic}.getBoundingClientRect().width >= 44 && ${mic}.getBoundingClientRect().height >= 44`), 'a 2.75rem touch target');
    assert.equal(await page.evaluate('document.querySelector(\'a[href="voice.html"]\')'), null, 'Home no longer links to the voice mock');

    await page.evaluate(`${box}.focus()`);
    await page.type('Please look at');
    await page.evaluate(`${mic}.click()`);
    await page.until(`${mic}.classList.contains("listening") && window.__on === true`);
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-pressed")`), 'true');
    await page.until(`${pill}.dataset.kind === "live" && ${pill}.textContent === "Listening…"`);

    // Two utterances: Transcribing… while whisper works, then their words after the typed ones, in the order said
    await page.evaluate('__utter(8000); __utter(16000)');
    assert.equal(await page.evaluate(`${pill}.textContent`), 'Transcribing…');
    assert.equal(await page.evaluate(`${pill}.dataset.kind`), 'live', 'still recording: the dot');
    await page.until(`${box}.value === "Please look at heard 16044 bytes heard 32044 bytes"`, 5000);
    await page.until(`${pill}.textContent === "Listening…"`);
    // A click is not an utterance
    await page.evaluate('__utter(100)');
    assert.equal(await page.evaluate(`${pill}.textContent`), 'Listening…');

    // Nothing was sent
    await new Promise(r => setTimeout(r, 400));
    assert.equal(app.chat.messages().filter(m => m.from === 'owner').length, 0, 'nothing auto-sent');

    // Esc stops it, and the speech that ended with the stop is still transcribed, with the mic off (a ring, not the dot)
    await page.evaluate('window.__tail = new Float32Array(4000).fill(0.1)');
    await page.key('Escape');
    await page.until(`${mic}.getAttribute("aria-pressed") === "false" && !${mic}.classList.contains("listening") && window.__on === false`);
    await page.until(`${pill}.dataset.kind === "work" && ${pill}.textContent === "Transcribing…"`);
    await page.until(`${box}.value.endsWith(" heard 8044 bytes")`, 5000);
    await page.until(`${pill}.hidden`);

    // On again: a fresh detector; off by a click
    await page.evaluate(`${mic}.click()`);
    await page.until(`${mic}.classList.contains("listening") && window.__vads === 2`);
    await page.evaluate(`${mic}.click()`);
    await page.until(`!${mic}.classList.contains("listening") && window.__on === false`);
    const shot = process.env.SHOTS ? join(process.env.SHOTS, 'home-mic-whisper.png') : null;
    if (shot) writeFileSync(shot, await page.shot());
  } finally { await done(); }
});


test('nothing set up on the server: no mic and no Read on Home, even where the browser has its own dictation and voice', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { page, done } = await home(SPY + ';window.__synth = []; Object.defineProperty(window, "speechSynthesis", { value: { speak(u) { window.__synth.push(u.text); }, cancel() {}, resume() {}, getVoices: () => [] }, configurable: true });');
  try {
    await new Promise(r => setTimeout(r, 800)); // GET /api/voice has answered
    const shown = sel => page.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); return !b.hidden && getComputedStyle(b).display !== "none"; })()`);
    assert.equal(await shown('.reply .mic'), false, 'no mic');
    assert.equal(await shown('.tool[aria-pressed]'), false, 'no Read');
    assert.equal(await page.evaluate('document.querySelector(".reply .mic").dataset.engine'), 'none');
    assert.equal(await page.evaluate('window.__recs'), 0, 'the browser\'s dictation is never made');
    // The row closes up: Send stays at the right edge, the clip beside it, no empty column
    const row = JSON.parse(await page.evaluate('JSON.stringify((() => { const r = s => document.querySelector(s).getBoundingClientRect(); return { form: r(".reply").right, send: r(".send").right, clip: r(".attach").right, sendL: r(".send").left }; })())'));
    assert.ok(row.form - row.send < 20, `Send at the right: ${JSON.stringify(row)}`);
    assert.ok(row.sendL - row.clip < 30, `the clip next to Send: ${JSON.stringify(row)}`);
    const shot = process.env.SHOTS ? join(process.env.SHOTS, 'home-no-voice.png') : null;
    if (shot) writeFileSync(shot, await page.shot());
  } finally { await done(); }
});

test('the mic doesn\'t type Vega\'s own read-aloud voice: paused while it speaks, listening after, the mic over it stops it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { page, done } = await home(NONE + VAD + ';' + KOKORO_PAGE, { whisper: true });
  try {
    const mic = 'document.querySelector(".reply .mic")', pill = 'document.querySelector(".heard .text").textContent', box = 'document.querySelector("#say").value';
    const read = 'document.querySelector(".tool[aria-pressed]")';
    await page.until(`${mic}.dataset.engine === "whisper" && !${read}.hidden`);
    await page.evaluate('window.__ttsMs = 60000');
    await page.evaluate(`${mic}.click()`);
    await page.until(`window.__on === true && ${pill} === "Listening…"`);
    await page.evaluate('__utter(8000)');
    await page.until(`${box} === "heard 16044 bytes"`, 5000);

    await page.evaluate(`${read}.click()`); // Read on: it says so, and keeps speaking until __finish()
    await page.until(`${pill} === "Paused while Vega speaks" && ${mic}.classList.contains("paused")`);
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-pressed")`), 'true', 'the mic is still on');
    await page.evaluate('__utter(4000)'); // what the speakers would feed back
    await new Promise(r => setTimeout(r, 900));
    assert.equal(await page.evaluate(box), 'heard 16044 bytes', 'Vega\'s words never land in the box');

    await page.evaluate('__finish()');
    await page.until(`${pill} === "Listening…" && !${mic}.classList.contains("paused")`, 3000);
    await new Promise(r => setTimeout(r, 700)); // past the echo's tail: a quarter second said now is all after it
    await page.evaluate('__utter(4000)');
    await page.until(`${box} === "heard 16044 bytes heard 8044 bytes"`, 5000);

    // Barge-in: Read speaks again; the mic pressed over it stops the voice and listens at once, still on
    await page.evaluate(`${read}.click()`); // off
    await page.evaluate(`${read}.click()`); // on: speaks
    await page.until(`${pill} === "Paused while Vega speaks"`);
    const cancels = await page.evaluate('window.__cancels');
    await page.evaluate(`${mic}.click()`);
    await page.until(`${pill} === "Listening…"`, 1000);
    assert.ok(await page.evaluate('window.__cancels') > cancels, 'the voice was stopped');
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-pressed")`), 'true');
    await new Promise(r => setTimeout(r, 400));
    await page.evaluate('__utter(4000)');
    await page.until(`${box} === "heard 16044 bytes heard 8044 bytes heard 8044 bytes"`, 5000);
  } finally { await done(); }
});

test('voice.js: the transcript, and the mic only with whisper on the server', () => {
  assert.equal(appendTranscript('', 'hello'), 'hello');
  assert.equal(appendTranscript('hi', 'there'), 'hi there');
  assert.equal(appendTranscript('hi\n', 'there'), 'hi\nthere');
  assert.equal(appendTranscript('hi', ''), 'hi');
  assert.deepEqual(chooseEngine({ server: { stt: 'whisper' }, secure: true, media: true }), { engine: 'whisper', why: null });
  assert.equal(chooseEngine({ server: { stt: null, missing: 'no whisper.cpp' }, secure: true, media: true }).engine, null, 'no whisper: no mic');
  assert.equal(chooseEngine({ server: null, secure: true, media: true }).engine, null, 'the server not answering: no mic');
  assert.deepEqual(chooseEngine({ server: { stt: 'whisper' }, secure: false, media: true }), { engine: null, why: 'insecure' });
  assert.match(mediaErrorMessage('NotAllowedError'), /denied/);
  assert.equal(mediaErrorMessage('NotFoundError'), 'No microphone found');
});
