// Dictation on Home: the icon-only mic, in a real page (headless Chrome, test/chrome.js) with the real server and the
// scripted Vega, and window.SpeechRecognition stubbed so the test speaks for the user; for whisper, the voice
// detector stubbed (window.vad) and a fake whisper.cpp and ffmpeg on the server's PATH. No Claude usage, no microphone.
// protects: whisper used when the server has it (each utterance's words appended in order, Transcribing… meanwhile,
//   speech that ended at the stop still transcribed, Firefox included), the browser's dictation when it hasn't,
//   the mic toggling listening (aria-pressed, the pill of words being heard), finalized speech landing in the box
//   after what was typed (one space between), nothing sent until you press Send, Esc stopping it; a browser with no
//   SpeechRecognition getting a disabled mic that says why; the mic's silence and time limits (public/voice.js)
//   the mic deaf while Read aloud speaks (Paused while Vega speaks), listening again after, and the mic pressed over
//   the voice stopping it and listening at once
// fails_when: speech replaces the typed words or runs into them, a final result sends the message, Esc leaves the mic on,
//   or the button stays live in a browser that can't dictate
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { appendTranscript, collectResults, onEndAction, interimTail, recognitionErrorMessage, SILENT_RESTART_LIMIT, SESSION_MAX_MS, TITLE_UNSUPPORTED, TITLE_WHISPER } from '../public/voice.js';

// A recognizer the test drives: window.__say(text, final) emits a result batch on the running one
const STUB = `(() => {
  window.__recs = [];
  window.SpeechRecognition = class {
    start() { this.running = true; window.__recs.push(this); }
    stop() { this.running = false; this.onend?.(); }
    abort() { this.running = false; }
  };
  window.__live = () => window.__recs.filter(r => r.running).length;
  window.__say = (transcript, isFinal) => {
    const r = window.__recs.at(-1);
    const result = Object.assign([{ transcript }], { isFinal });
    r.onresult?.({ resultIndex: 0, results: [result] });
  };
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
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

test('the mic dictates into Home\'s box: after what you typed, nothing sent, Esc stops it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { app, page, done } = await home(STUB);
  try {
    const mic = 'document.querySelector(".reply .mic")';
    await page.until(`${mic}.dataset.engine === "browser"`);
    assert.equal(await page.evaluate('window.vad'), undefined, 'no whisper: the voice detector is never loaded');
    assert.equal(await page.evaluate(`${mic}.textContent.trim()`), '', 'icon only: no "Voice" label');
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-label")`), 'Dictate a message');
    assert.match(await page.evaluate(`${mic}.title`), /Google's speech service; Safari uses Apple's/);
    assert.equal(await page.evaluate(`${mic}.disabled`), false);
    assert.ok(await page.evaluate(`${mic}.getBoundingClientRect().width >= 44 && ${mic}.getBoundingClientRect().height >= 44`), 'a 2.75rem touch target');
    assert.equal(await page.evaluate('document.querySelector(\'a[href="voice.html"]\')'), null, 'Home no longer links to the voice mock');

    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('Please look at');
    await page.evaluate(`${mic}.click()`);
    await page.until(`${mic}.getAttribute("aria-pressed") === "true" && ${mic}.classList.contains("listening") && window.__live() === 1`);
    await page.until('!document.querySelector(".heard").hidden && document.querySelector(".heard .text").textContent === "Listening…"');

    // Interim words show in the pill, not the box
    await page.evaluate('__say("the login", false)');
    assert.equal(await page.evaluate('document.querySelector(".heard .text").textContent'), 'the login');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'Please look at');
    // A final result lands after the typed words, one space between; the next one too
    await page.evaluate('__say("  the login   page ", true)');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'Please look at the login page');
    await page.evaluate('__say("today", true)');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'Please look at the login page today');

    // Nothing was sent: the thread has no message of yours, and the words stay in the box
    await new Promise(r => setTimeout(r, 600));
    assert.equal(app.chat.messages().filter(m => m.from === 'owner').length, 0, 'nothing auto-sent');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'Please look at the login page today');

    // Esc stops it
    await page.key('Escape');
    await page.until(`${mic}.getAttribute("aria-pressed") === "false" && !${mic}.classList.contains("listening") && window.__live() === 0`);
    assert.equal(await page.evaluate('document.querySelector(".heard").hidden'), true);
    // A result flushed after the stop is dropped
    await page.evaluate('__say("ghost", true)');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'Please look at the login page today');

    // A click toggles it on and off again
    await page.evaluate(`${mic}.click()`);
    await page.until(`${mic}.getAttribute("aria-pressed") === "true" && window.__live() === 1`);
    await page.evaluate(`${mic}.click()`);
    await page.until(`${mic}.getAttribute("aria-pressed") === "false" && window.__live() === 0`);

    // You send it yourself, as typed words
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('Enter');
    await page.until('document.querySelector("#say").value === ""', 3000);
    await new Promise(r => setTimeout(r, 300));
    assert.equal(app.chat.messages().find(m => m.from === 'owner')?.text, 'Please look at the login page today');
  } finally { await done(); }
});

// speechSynthesis, stubbed: an utterance plays until window.__finish() (onend), cancel() interrupts it
const TTS = `(() => {
  let q = [];
  window.__cancels = 0;
  const synth = {
    speak(u) { q.push(u); u.onstart?.({}); },
    cancel() { window.__cancels++; const was = q; q = []; was.forEach(u => u.onerror?.({ error: 'interrupted' })); },
    resume() {}, pause() {},
    getVoices: () => [{ name: 'Test Voice', lang: 'en-US', voiceURI: 'test', default: true }],
    get speaking() { return q.length > 0; }, get pending() { return q.length > 1; },
  };
  window.__finish = () => { const was = q; q = []; was.forEach(u => u.onend?.({})); };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
})();`;

test('the mic doesn\'t type Vega\'s own read-aloud voice: paused while it speaks, listening after, the mic over it stops it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { page, done } = await home(STUB + ';' + TTS);
  try {
    const mic = 'document.querySelector(".reply .mic")', pill = 'document.querySelector(".heard .text").textContent', box = 'document.querySelector("#say").value';
    const read = 'document.querySelector(".tool[aria-pressed]")';
    await page.until(`${mic}.dataset.engine === "browser"`);
    await page.evaluate(`${mic}.click()`);
    await page.until(`window.__live() === 1 && ${pill} === "Listening…"`);
    await page.evaluate('__say("before", true)');

    await page.evaluate(`${read}.click()`); // Read on: it says so, and keeps speaking until __finish()
    await page.until(`window.__live() === 0 && ${pill} === "Paused while Vega speaks" && ${mic}.classList.contains("paused")`);
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-pressed")`), 'true', 'the mic is still on');
    await page.evaluate('__say("reading vega messages aloud", true)'); // what the speakers would feed back
    await new Promise(r => setTimeout(r, 400));
    assert.equal(await page.evaluate('window.__live()'), 0, 'no recognizer while Vega speaks');
    assert.equal(await page.evaluate(box), 'before', 'Vega\'s words never land in the box');

    await page.evaluate('__finish()');
    await page.until(`window.__live() === 1 && ${pill} === "Listening…" && !${mic}.classList.contains("paused")`, 3000);
    await page.evaluate('__say("after", true)');
    assert.equal(await page.evaluate(box), 'before after', 'dictation works right after');

    // Barge-in: Read speaks again; the mic pressed over it stops the voice and listens at once, still on
    await page.evaluate(`${read}.click()`); // off
    await page.evaluate(`${read}.click()`); // on: speaks
    await page.until(`window.__live() === 0 && ${pill} === "Paused while Vega speaks"`);
    const cancels = await page.evaluate('window.__cancels');
    await page.evaluate(`${mic}.click()`);
    await page.until(`window.__live() === 1 && ${pill} === "Listening…"`, 1000);
    assert.ok(await page.evaluate('window.__cancels') > cancels, 'the voice was stopped');
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-pressed")`), 'true');
    await page.evaluate('__say("my turn", true)');
    assert.equal(await page.evaluate(box), 'before after my turn');
  } finally { await done(); }
});

test('with whisper on the server, the mic transcribes there: each utterance in order, Transcribing…, nothing sent, Esc keeps the last words', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  // No SpeechRecognition at all, as in Firefox: whisper doesn't need it
  const { app, page, done } = await home(NONE + VAD, { whisper: true });
  try {
    const mic = 'document.querySelector(".reply .mic")', pill = 'document.querySelector(".heard")', box = 'document.querySelector("#say")';
    await page.until(`${mic}.dataset.engine === "whisper"`);
    assert.equal(await page.evaluate(`${mic}.disabled`), false);
    assert.equal(await page.evaluate(`${mic}.title`), TITLE_WHISPER);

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


test('a browser without SpeechRecognition gets a disabled mic that says why', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { page, done } = await home(NONE);
  try {
    const mic = 'document.querySelector(".reply .mic")';
    assert.equal(await page.evaluate(`${mic}.disabled`), true);
    assert.equal(await page.evaluate(`${mic}.title`), TITLE_UNSUPPORTED);
    assert.equal(await page.evaluate(`${mic}.getAttribute("aria-label")`), 'Dictate a message');
  } finally { await done(); }
});

test('voice.js: the transcript and the mic\'s limits', () => {
  assert.equal(appendTranscript('', 'hello'), 'hello');
  assert.equal(appendTranscript('hi', 'there'), 'hi there');
  assert.equal(appendTranscript('hi\n', 'there'), 'hi\nthere');
  assert.equal(appendTranscript('hi', ''), 'hi');
  const r = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
  assert.deepEqual(collectResults([r('old', true), r(' a  b ', true), r('c', false), r(' d', false)], 1), { finals: ['a b'], interim: 'c d' });
  assert.equal(onEndAction(SILENT_RESTART_LIMIT - 1, 0), 'restart');
  assert.equal(onEndAction(SILENT_RESTART_LIMIT, 0), 'pause', 'about a minute of silence stops it');
  assert.equal(onEndAction(0, SESSION_MAX_MS + 1), 'expire', 'five minutes stops it');
  assert.equal(interimTail('x'.repeat(100)).length, 81);
  assert.equal(recognitionErrorMessage('no-speech'), null);
  assert.equal(recognitionErrorMessage('aborted'), null);
  assert.match(recognitionErrorMessage('not-allowed'), /denied/);
});
