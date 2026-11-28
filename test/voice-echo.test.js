// The mic doesn't type Vega's own voice: while Read aloud speaks (and ~300 ms after), dictation is deaf, then hears
// again; pressing the mic over the voice stops it and listens at once. dictation() (public/voice.js) driven in Node
// with a fake page (button, box, pill), a fake Read aloud speaking flag, a fake voice detector and a fake server, on
// mocked timers. The mic is whisper's only: a SpeechRecognition on the page is there to prove it is never used. No
// browser, no microphone, no server.
// protects: whisper utterances that overlap the playback window never sent; capture resuming after; the pill saying
//   Paused while Vega speaks; barge-in (the mic pressed while Vega speaks stops the voice and hears at once);
//   getUserMedia asked with echoCancellation; without whisper on the server no mic at all (hidden, a press does
//   nothing, the browser's dictation never made), and the mic going when the server says whisper is gone
// fails_when: Vega's words are typed into the box while the mic is on, dictation stays deaf after the reading ends, or
//   the mic shows or dictates without whisper
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { dictation, echoGate, ECHO_TAIL_MS, PAUSED } from '../public/voice.js';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

function classList() {
  const s = new Set();
  return { add: c => s.add(c), remove: c => s.delete(c), toggle: (c, on) => (on ?? !s.has(c)) ? s.add(c) : s.delete(c), contains: c => s.has(c) };
}

// A fake page: the globals dictation() touches, a recognizer the test speaks through, a voice detector, a server
function page({ whisper = true, answer = null } = {}) {
  const recs = [], media = [], posts = [];
  class Rec { constructor() { recs.push(this); } start() {} stop() {} abort() {} }
  globalThis.window = { isSecureContext: true, SpeechRecognition: Rec };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: { language: 'en-US', mediaDevices: { getUserMedia: async c => { media.push(c); return { getTracks: () => [{ stop() {} }] }; } } } });
  globalThis.document = { addEventListener() {}, hidden: false };
  globalThis.addEventListener = () => {};
  const vad = {};
  if (whisper) {
    window.ort = {};
    window.vad = { MicVAD: { new: async o => { vad.o = o; await o.getStream(); return { start: async () => {}, pause: async () => {}, destroy: async () => {} }; } } };
    globalThis.fetch = async (url, init) => { posts.push(init.body.byteLength); return { ok: true, status: 200, json: async () => answer?.(posts.length) ?? ({ text: `heard ${posts.length}` }) }; };
  }
  const text = { textContent: '' };
  const pill = { hidden: true, dataset: {}, querySelector: () => text };
  const button = { hidden: true, disabled: false, title: '', dataset: {}, classList: classList(), attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {} };
  const input = { value: '', scrollTop: 0, scrollHeight: 0, dispatchEvent() {} };
  const status = { textContent: '' };
  // Read aloud, faked: a speaking flag and its listeners; interrupt() stops it as readaloud.stop() does
  const aloud = { on: false, fns: new Set(), interrupts: 0 };
  aloud.set = on => { aloud.on = on; for (const f of aloud.fns) f(); };
  const echo = { speaking: () => aloud.on, onChange: f => aloud.fns.add(f), interrupt: () => { aloud.interrupts++; aloud.set(false); } };
  const mic = dictation({ button, input, pill, status, setup: Promise.resolve(whisper ? { stt: 'whisper' } : { stt: null, missing: 'no whisper.cpp', command: 'star-quest voice' }), echo });
  const utter = seconds => vad.o.onSpeechEnd(new Float32Array(16000 * seconds).fill(0.1));
  return { mic, recs, media, posts, pill, text, button, input, aloud, utter };
}

test('the echo gate: deaf while Vega speaks and for the tail after, overlaps for whisper, cut for barge-in', () => {
  let t = 1000;
  const g = echoGate({ now: () => t });
  assert.equal(g.held(), false);
  g.set(true);
  assert.equal(g.held(), true);
  assert.equal(g.resumeIn(), Infinity);
  t = 5000;
  g.set(false);
  assert.equal(g.held(), true, 'the tail');
  assert.equal(g.resumeIn(), ECHO_TAIL_MS);
  t = 5000 + ECHO_TAIL_MS;
  assert.equal(g.held(), false);
  assert.equal(g.overlaps(500, 999), false, 'before Vega spoke');
  assert.equal(g.overlaps(500, 1500), true, 'ran into the start');
  assert.equal(g.overlaps(5100, 6000), true, 'began in the tail');
  assert.equal(g.overlaps(5000 + ECHO_TAIL_MS, 7000), false, 'after the tail');
  g.set(true);
  t = 9000;
  g.cut();
  assert.equal(g.held(), false, 'barge-in: no tail');
  assert.equal(g.resumeIn(), 0);
});

test('without whisper on the server there is no mic: hidden, a press does nothing, the browser\'s dictation never made', async () => {
  const p = page({ whisper: false });
  await flush();
  assert.equal(p.button.hidden, true);
  assert.equal(p.mic.engine, null);
  p.mic.toggle();
  await flush();
  assert.equal(p.mic.listening, false);
  assert.equal(p.media.length, 0, 'the microphone is never asked for');
  assert.equal(p.recs.length, 0, 'no SpeechRecognition');
});

test('the server saying whisper is gone takes the mic away', async () => {
  const p = page({ answer: () => ({ error: 'Transcription isn\'t set up: run star-quest voice', noWhisper: true }) });
  await flush();
  assert.equal(p.button.hidden, false, 'whisper is there: the mic shows');
  p.mic.toggle();
  await flush();
  p.utter(1);
  await flush();
  assert.equal(p.mic.listening, false);
  assert.equal(p.button.hidden, true, 'gone with whisper');
  assert.equal(p.recs.length, 0, 'never the browser\'s dictation in its place');
});

test('barge-in: the mic pressed while Vega speaks stops the voice and listens at once, on or off', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  try {
    const p = page();
    await flush();
    p.mic.toggle();
    await flush();
    p.aloud.set(true);
    assert.equal(p.mic.paused, true);
    p.mic.toggle(); // pressed over the voice
    assert.equal(p.aloud.interrupts, 1, 'Read aloud stopped');
    assert.equal(p.mic.listening, true, 'the mic stays on');
    assert.equal(p.mic.paused, false, 'no tail wait');
    mock.timers.tick(300);
    p.utter(0.25); // said just after the press
    await flush();
    assert.equal(p.input.value, 'heard 1');
    p.mic.toggle(); // Vega quiet: the mic toggles off as before
    assert.equal(p.mic.listening, false);

    p.aloud.set(true); // the mic off, Vega speaking: pressing it stops the voice and turns the mic on
    p.mic.toggle();
    await flush();
    assert.equal(p.aloud.interrupts, 2);
    assert.equal(p.mic.listening, true);
    assert.equal(p.mic.paused, false);
    mock.timers.tick(300);
    p.utter(0.25);
    await flush();
    assert.equal(p.input.value, 'heard 1 heard 2');
    p.mic.stop();
  } finally { mock.timers.reset(); }
});

test('whisper: utterances heard while Vega speaks (or in its tail) are never sent; later ones are', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  try {
    const p = page({ whisper: true });
    await flush();
    assert.equal(p.mic.engine, 'whisper');
    p.mic.toggle();
    await flush();
    assert.equal(p.media[0].audio.echoCancellation, true, 'the voice detector\'s stream asked with echoCancellation');
    p.utter(1);
    await flush();
    assert.equal(p.posts.length, 1);
    assert.equal(p.input.value, 'heard 1');

    p.aloud.set(true);
    assert.equal(p.text.textContent, PAUSED);
    mock.timers.tick(3000);
    p.utter(1); // Vega's voice through the speakers
    await flush();
    p.aloud.set(false);
    mock.timers.tick(ECHO_TAIL_MS + 200);
    p.utter(1); // began during the reading's last words: its audio overlaps
    await flush();
    assert.equal(p.posts.length, 1, 'nothing heard over Vega is sent');
    assert.equal(p.input.value, 'heard 1');
    assert.equal(p.text.textContent, 'Listening…');

    mock.timers.tick(1000);
    p.utter(1); // all after the tail: you
    await flush();
    assert.equal(p.posts.length, 2);
    assert.equal(p.input.value, 'heard 1 heard 2');
    p.mic.stop();
  } finally { mock.timers.reset(); }
});
