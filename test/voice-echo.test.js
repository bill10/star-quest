// The mic doesn't type Vega's own voice: while Read aloud speaks (and ~300 ms after), dictation is deaf, then hears
// again; pressing the mic over the voice stops it and listens at once. dictation() (public/voice.js) driven in Node
// with a fake page (button, box, pill), a fake Read aloud speaking flag, a fake SpeechRecognition and a fake voice
// detector, on mocked timers. No browser, no microphone, no server.
// protects: no transcript lands in the box during playback or its tail (browser dictation aborted, whisper utterances
//   that overlap the playback window never sent); capture resuming after; the pill saying Paused while Vega speaks;
//   barge-in (the mic pressed while Vega speaks stops the voice and hears at once); getUserMedia asked with
//   echoCancellation
// fails_when: Vega's words are typed into the box while the mic is on, or dictation stays deaf after the reading ends
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { dictation, echoGate, ECHO_TAIL_MS, PAUSED } from '../public/voice.js';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

function classList() {
  const s = new Set();
  return { add: c => s.add(c), remove: c => s.delete(c), toggle: (c, on) => (on ?? !s.has(c)) ? s.add(c) : s.delete(c), contains: c => s.has(c) };
}

// A fake page: the globals dictation() touches, a recognizer the test speaks through, a voice detector, a server
function page({ whisper = false } = {}) {
  const recs = [], media = [], posts = [];
  class Rec {
    start() { this.running = true; recs.push(this); }
    stop() { this.running = false; }
    abort() { this.running = false; this.aborted = true; }
  }
  globalThis.window = { isSecureContext: true, SpeechRecognition: Rec };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: { language: 'en-US', mediaDevices: { getUserMedia: async c => { media.push(c); return { getTracks: () => [{ stop() {} }] }; } } } });
  globalThis.document = { addEventListener() {}, hidden: false };
  globalThis.addEventListener = () => {};
  const vad = {};
  if (whisper) {
    window.ort = {};
    window.vad = { MicVAD: { new: async o => { vad.o = o; await o.getStream(); return { start: async () => {}, pause: async () => {}, destroy: async () => {} }; } } };
    globalThis.fetch = async (url, init) => { posts.push(init.body.byteLength); return { ok: true, status: 200, json: async () => ({ text: `heard ${posts.length}` }) }; };
  }
  const text = { textContent: '' };
  const pill = { hidden: true, dataset: {}, querySelector: () => text };
  const button = { disabled: false, title: '', dataset: {}, classList: classList(), attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {} };
  const input = { value: '', scrollTop: 0, scrollHeight: 0, dispatchEvent() {} };
  const status = { textContent: '' };
  // Read aloud, faked: a speaking flag and its listeners; interrupt() stops it as readaloud.stop() does
  const aloud = { on: false, fns: new Set(), interrupts: 0 };
  aloud.set = on => { aloud.on = on; for (const f of aloud.fns) f(); };
  const echo = { speaking: () => aloud.on, onChange: f => aloud.fns.add(f), interrupt: () => { aloud.interrupts++; aloud.set(false); } };
  const mic = dictation({ button, input, pill, status, setup: Promise.resolve(whisper ? { stt: 'whisper' } : null), echo });
  const say = words => { const r = recs.at(-1); r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: words }], { isFinal: true })] }); };
  const utter = seconds => vad.o.onSpeechEnd(new Float32Array(16000 * seconds).fill(0.1));
  return { mic, recs, media, posts, pill, text, button, input, aloud, say, utter };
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

test('browser dictation: nothing lands in the box while Vega speaks, and it hears again after', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  try {
    const p = page();
    await flush();
    p.mic.toggle();
    await flush();
    assert.equal(p.media[0].audio.echoCancellation, true, 'the permission asked with echoCancellation');
    assert.equal(p.recs.length, 1);
    p.say('hello');
    assert.equal(p.input.value, 'hello');

    p.aloud.set(true); // Vega starts reading a reply
    const r1 = p.recs[0];
    assert.ok(r1.aborted, 'the recognizer is stopped while Vega speaks');
    assert.equal(p.mic.paused, true);
    assert.equal(p.text.textContent, PAUSED);
    assert.equal(p.pill.dataset.kind, 'paused');
    assert.ok(p.button.classList.contains('paused'));
    r1.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'vega words' }], { isFinal: true })] });
    mock.timers.tick(10_000);
    assert.equal(p.recs.length, 1, 'no recognizer restarts during playback');
    assert.equal(p.input.value, 'hello', 'Vega\'s words never land');

    p.aloud.set(false); // done reading
    mock.timers.tick(ECHO_TAIL_MS - 50);
    assert.equal(p.recs.length, 1, 'still deaf in the tail');
    assert.equal(p.mic.paused, true);
    mock.timers.tick(100);
    assert.equal(p.recs.length, 2, 'capture resumes after the tail');
    assert.equal(p.mic.paused, false);
    assert.equal(p.text.textContent, 'Listening…');
    assert.ok(!p.button.classList.contains('paused'));
    p.say('world');
    assert.equal(p.input.value, 'hello world', 'dictation works again right after');
    assert.equal(p.mic.listening, true);
    p.mic.stop();
  } finally { mock.timers.reset(); }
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
    assert.equal(p.recs.at(-1).running, true);
    p.say('my turn');
    assert.equal(p.input.value, 'my turn');
    p.mic.toggle(); // Vega quiet: the mic toggles off as before
    assert.equal(p.mic.listening, false);

    p.aloud.set(true); // the mic off, Vega speaking: pressing it stops the voice and turns the mic on
    p.mic.toggle();
    await flush();
    assert.equal(p.aloud.interrupts, 2);
    assert.equal(p.mic.listening, true);
    assert.equal(p.mic.paused, false);
    p.say('again');
    assert.equal(p.input.value, 'my turn again');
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
