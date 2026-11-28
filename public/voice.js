// Dictation into Home's message box. Two engines, one behaviour: finalized speech is appended to the box (after what
// is already there, with a space), a small pill over it says what the mic is doing, and nothing is sent: you still
// press Enter or Send. The mic is bounded as Agent 007's is: it stops after about a minute of silence, on a hidden tab
// or a page switch, and at 5 minutes. One mic at a time: there is one box.
// - whisper (preferred, when the server has it: server/voice.js, `npm start -- voice`): ported from Agent 007's
//   public/modules/talk.js startVad. A voice detector in the page (Silero VAD on onnxruntime-web, served from
//   /vendor) cuts the speech into utterances at each pause; each goes to the computer running Star Quest as WAV,
//   whisper.cpp transcribes it there, and its words land in the box, in order. The audio goes nowhere else, and it
//   works in Firefox. Speech that ended just before you stopped the mic is still transcribed.
// - browser (the fallback): the Web Speech API, from Agent 007's public/modules/voice.js. Chrome sends the audio to
//   Google's speech service, Safari to Apple's; Firefox has none. Interim words show in the pill.
// Echo: while Read aloud speaks (readaloud.js), the mic would hear Vega's own voice from the speakers and type it into
// the box; echoCancellation doesn't catch an <audio> element or speechSynthesis on many setups. So the mic is gated
// (echoGate): the browser's dictation is aborted while Vega speaks and started again ~300 ms after, and whisper's
// utterances whose audio overlaps that window are dropped before they are sent. The pill says Paused while Vega
// speaks. Pressing the mic while Vega speaks stops the voice and listens at once (barge-in).
// With neither, the button is disabled and its title says why. A mic needs a secure context: localhost, or the
// tailnet's https address (`npm start -- remote`).

const LISTENING = 'Listening…', TRANSCRIBING = 'Transcribing…';
export const PAUSED = 'Paused while Vega speaks';
const FLASH_MS = 4000;
const RESTART_DELAY_MS = 250;
export const SILENT_RESTART_LIMIT = 8;
export const SESSION_MAX_MS = 5 * 60 * 1000;
const INTERIM_TAIL_CHARS = 80;
// whisper: about a minute with no speech stops it, as the browser's 8 empty sessions in a row do
export const SILENCE_MS = 60 * 1000;
const SAMPLE_RATE = 16000; // what the voice detector hands over
const MIN_UTTERANCE_SAMPLES = SAMPLE_RATE / 4; // a click or a breath is not an utterance
const MIC = { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true };

// After Read aloud stops, the speakers and the room ring on a little: the mic stays deaf this long more
export const ECHO_TAIL_MS = 300;
const WINDOW_KEEP_MS = 60 * 1000;

// When Vega's voice was playing, so the mic can ignore it. set(on) follows readaloud's speaking(): each playback is a
// window [from, to), to open (Infinity) while it plays. held(): the mic is deaf now (a window open, or closed less than
// tail ago). overlaps(start, end): audio heard over that span (ms on the same clock) may hold Vega's voice. resumeIn():
// ms until it hears again (0: now; Infinity: while Vega speaks). cut(): barge-in, the voice was stopped on purpose,
// so no tail: the mic hears from now.
export function echoGate({ now = () => Date.now(), tail = ECHO_TAIL_MS } = {}) {
  let windows = [];
  const open = () => windows.at(-1)?.to === Infinity;
  return {
    set(on) {
      const t = now();
      windows = windows.filter(w => w.to === Infinity || t - w.to < WINDOW_KEEP_MS);
      if (on && !open()) windows.push({ from: t, to: Infinity, tail });
      else if (!on && open()) windows.at(-1).to = t;
    },
    cut() {
      const w = windows.at(-1);
      if (!w) return;
      if (w.to === Infinity) w.to = now();
      w.tail = Math.min(w.tail, Math.max(0, now() - w.to));
    },
    held(t = now()) { return windows.some(w => w.from <= t && t < w.to + w.tail); },
    overlaps(start, end) { return windows.some(w => start < w.to + w.tail && end > w.from); },
    resumeIn(t = now()) {
      let wait = 0;
      for (const w of windows) if (w.from <= t && t < w.to + w.tail) wait = Math.max(wait, w.to + w.tail - t);
      return wait;
    },
  };
}

export const recognitionCtor = (w = window) => w.SpeechRecognition || w.webkitSpeechRecognition || null;

// Whitespace collapsed, trimmed
export const normalizeTranscript = text => String(text).replace(/\s+/g, ' ').trim();

// A finalized chunk after the text already in the box, one space between them
export function appendTranscript(current, text) {
  const before = String(current ?? '');
  if (!text) return before;
  return before && !/\s$/.test(before) ? `${before} ${text}` : before + text;
}

// One result batch: the finalized chunks, and the interim words run together
export function collectResults(results, startIndex) {
  const finals = [];
  let interim = '';
  for (let i = startIndex; i < results.length; i++) {
    const r = results[i];
    if (r.isFinal) { const t = normalizeTranscript(r[0].transcript); if (t) finals.push(t); }
    else interim += r[0].transcript;
  }
  return { finals, interim };
}

// The pill shows the words being spoken now: the tail, not the head
export const interimTail = s => s.length > INTERIM_TAIL_CHARS ? '…' + s.slice(-INTERIM_TAIL_CHARS) : s;

// A recognition error, in words; null for the ones that are normal (a silence timeout, our own abort)
export function recognitionErrorMessage(code) {
  if (code === 'no-speech' || code === 'aborted') return null;
  if (code === 'not-allowed' || code === 'service-not-allowed') return 'Microphone access denied: allow it in your browser\'s settings';
  if (code === 'audio-capture') return 'No microphone found';
  if (code === 'network') return 'Dictation needs the network: the browser\'s speech service could not be reached';
  return `Dictation stopped: ${code}`;
}

// A recognition session ended: give up after the silence budget, stop at the cap, else start another
export function onEndAction(restarts, elapsedMs) {
  if (restarts >= SILENT_RESTART_LIMIT) return 'pause';
  if (elapsedMs > SESSION_MAX_MS) return 'expire';
  return 'restart';
}

// A getUserMedia refusal, in words: only a permission error points at the settings
export function mediaErrorMessage(name) {
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'No microphone found';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'The microphone is in use by another app';
  if (name === 'AbortError') return 'The microphone could not start: try again';
  if (name === 'SecurityError') return 'The microphone is blocked by the browser or the system';
  return 'Microphone access denied: allow it in your browser\'s settings, then press the mic again';
}

export const TITLE_ON = 'Dictate a message (Esc stops). Nothing is sent until you press Send. Chrome sends the audio to Google\'s speech service; Safari uses Apple\'s';
export const TITLE_WHISPER = 'Dictate a message (Esc stops). Nothing is sent until you press Send. Transcribed on the computer running Star Quest; the audio goes nowhere else';
// command: the server's setup command for this install (GET /api/voice's command: star-quest voice, or npm start -- voice in a clone)
export const titleUnsupported = (command = 'npm start -- voice') => `Dictation isn't available: this browser has none (try Chrome, Edge or Safari), and transcription on the computer running Star Quest isn't set up (${command})`;
export const TITLE_UNSUPPORTED = titleUnsupported();
export const TITLE_INSECURE = 'Dictation needs a secure address: localhost, or the tailnet\'s https one';

// What the server's mic can use (GET /api/voice: { stt: 'whisper' | null, missing, command }), or null when it can't be asked
export async function readVoiceSetup(get = fetch) {
  try { const r = await get('/api/voice', { headers: { Accept: 'application/json' } }); return r.ok ? await r.json() : null; } catch { return null; }
}

// The engine the mic uses: whisper on the server when it's set up, else the browser's dictation, else none (and why)
export function chooseEngine({ server, browser, secure, media }) {
  if (!secure) return { engine: null, title: TITLE_INSECURE };
  if (server?.stt === 'whisper' && media) return { engine: 'whisper', title: TITLE_WHISPER };
  if (browser) return { engine: 'browser', title: TITLE_ON };
  return { engine: null, title: titleUnsupported(server?.command || undefined) };
}

// The voice detector's samples (Float32, -1..1, 16 kHz mono) as a 16-bit PCM WAV file, as Agent 007's encodeWav
export function encodeWav(samples, rate = SAMPLE_RATE) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (at, t) => { for (let i = 0; i < t.length; i++) v.setUint8(at + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return buf;
}

function loadScript(src) {
  return new Promise((ok, fail) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const el = Object.assign(document.createElement('script'), { src, onload: ok, onerror: () => fail(new Error(`couldn't load ${src}`)) });
    document.head.appendChild(el);
  });
}

// button: the mic; input: the box; pill: the indicator (holds .text); status: a visually hidden live region.
// refocus: puts the focus back in the box after a toggle (so Enter sends what was said).
// setup: the server's answer (readVoiceSetup), asked once here; the browser's dictation until it comes.
// echo: Read aloud's side, so the mic doesn't type Vega's own voice: speaking() (true while it plays), onChange(fn) (called
// when that may have changed), interrupt() (stop the voice: the mic was pressed over it). now: the clock (tests)
export function dictation({ button, input, pill, status, refocus = () => {}, setup = readVoiceSetup(), echo = null, now = () => Date.now() }) {
  const text = pill.querySelector('.text');
  let listening = false, recognition = null, silentRestarts = 0, sessionStart = 0, flashTimer = null, flashing = false;
  let gen = 0, primed = false, signalsOn = false, shown = null;
  let engine = null, server = null, next = null;
  let vad = null, stream = null, silenceTimer = null, capTimer = null, pending = 0, uploads = Promise.resolve();
  const gate = echoGate({ now });
  let paused = false, resumeTimer = null;

  const secure = window.isSecureContext;
  button.setAttribute('aria-pressed', 'false');
  // The engine, and the button's state and title with it; while the mic is on, a change waits for it to stop
  function choose() {
    const c = chooseEngine({ server, browser: !!recognitionCtor(), secure, media: !!navigator.mediaDevices?.getUserMedia });
    if (listening) { next = c; return; }
    next = null;
    engine = c.engine;
    button.disabled = !engine;
    button.title = c.title;
    button.dataset.engine = engine || 'none';
  }
  choose();
  Promise.resolve(setup).then(s => { server = s; choose(); }, () => {});

  const announce = s => { status.textContent = s; };
  function show(s, kind = 'live') {
    const key = kind + ':' + s;
    if (key === shown) return;
    shown = key;
    text.textContent = s;
    pill.dataset.kind = kind; // live: the recording dot; work: transcribing with the mic off; notice and error: the mic is off
    pill.hidden = false;
  }
  function hide() { shown = null; pill.hidden = true; }
  // What the pill says when nothing is being flashed: transcribing, listening, or nothing
  function settle() {
    if (flashing) return;
    if (pending) show(TRANSCRIBING, listening ? 'live' : 'work');
    else if (listening && signalsOn && paused) show(PAUSED, 'paused');
    else if (listening && signalsOn) show(LISTENING);
    else if (!listening) hide();
  }
  function flash(s, kind) {
    flashing = true;
    show(s, kind);
    announce(s);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flashing = false; settle(); }, FLASH_MS);
  }
  const error = s => flash(s, 'error');

  function deliver(s) {
    input.value = appendTranscript(input.value, s);
    input.dispatchEvent(new Event('input', { bubbles: true })); // the draft follows, the box grows
    input.scrollTop = input.scrollHeight;
  }

  // ----- the browser's dictation
  function startRecognition() {
    const rec = new (recognitionCtor())(); // a fresh one each (re)start: reusing a stopped one is flaky in Safari
    recognition = rec;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    rec.onresult = e => {
      if (!listening || recognition !== rec) return; // stop means stop: a last result flushed after it is dropped
      if (paused || gate.held()) return; // Vega's voice, not yours
      if (Date.now() - sessionStart > SESSION_MAX_MS) return stop({ notice: 'Dictation stopped: 5 minutes is the limit' });
      const { finals, interim } = collectResults(e.results, e.resultIndex);
      for (const f of finals) { deliver(f); silentRestarts = 0; } // only delivered speech refills the silence budget
      show(interimTail(interim) || LISTENING);
    };
    rec.onerror = e => {
      if (recognition !== rec) return;
      if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) primed = false; // ask again next time
      const m = recognitionErrorMessage(e.error);
      if (!m) return;
      stop();
      error(m);
    };
    rec.onend = () => {
      if (!listening || recognition !== rec) return; // only the current one restarts
      silentRestarts++;
      const action = onEndAction(silentRestarts, Date.now() - sessionStart);
      if (action === 'pause') return stop({ notice: 'Dictation paused: no speech heard' });
      if (action === 'expire') return stop({ notice: 'Dictation stopped: 5 minutes is the limit' });
      setTimeout(() => {
        if (!listening || recognition !== rec) return;
        try { startRecognition(); } catch { stop(); error('Dictation stopped: the microphone could not restart'); }
      }, RESTART_DELAY_MS);
    };
    rec.start();
  }

  function begin() { // the mic is granted: only now the recording signals
    signalsOn = true;
    button.classList.add('listening');
    button.classList.toggle('paused', paused);
    show(paused ? PAUSED : LISTENING, paused ? 'paused' : 'live');
    announce('Dictation started');
    if (engine === 'whisper') {
      armSilence();
      capTimer = setTimeout(() => stop({ notice: 'Dictation stopped: 5 minutes is the limit' }), SESSION_MAX_MS);
      return;
    }
    if (paused) return; // it starts when Vega stops speaking
    try { startRecognition(); } catch { stop(); error('Dictation could not start'); }
  }

  // ----- echo: deaf while Read aloud speaks
  function dropRecognition() {
    if (!recognition) return;
    const rec = recognition;
    recognition = null;
    rec.onresult = rec.onerror = rec.onend = null;
    try { rec.abort ? rec.abort() : rec.stop(); } catch {}
  }
  function pauseCapture() {
    paused = true;
    if (!listening || !signalsOn) return;
    button.classList.add('paused');
    if (engine === 'browser') dropRecognition(); // whisper's utterances are dropped instead (transcribe), the mic stays open
    clearTimeout(silenceTimer); // Vega talking isn't you being silent
    if (!flashing) show(PAUSED, 'paused');
    announce('Dictation paused while Vega speaks');
  }
  function resumeCapture() {
    paused = false;
    button.classList.remove('paused');
    if (!listening || !signalsOn) return;
    silentRestarts = 0;
    if (engine === 'browser' && !recognition) {
      try { startRecognition(); } catch { stop(); error('Dictation stopped: the microphone could not restart'); return; }
    }
    if (engine === 'whisper') armSilence();
    if (!flashing) settle();
    announce('Dictation listening');
  }
  // Read aloud started or stopped: deaf now, or hearing again once the tail has passed
  function checkEcho() {
    clearTimeout(resumeTimer);
    resumeTimer = null;
    const wait = gate.resumeIn();
    if (wait > 0) {
      if (wait !== Infinity) resumeTimer = setTimeout(checkEcho, wait + 1);
      if (!paused) pauseCapture();
    } else if (paused) resumeCapture();
  }
  if (echo) {
    const follow = () => { gate.set(!!echo.speaking()); checkEcho(); };
    echo.onChange?.(follow);
    follow();
  }

  function startBrowser(g) {
    if (primed) return begin();
    // The permission first, then recognition: started under an open prompt, it fails with not-allowed at once
    navigator.mediaDevices.getUserMedia({ audio: MIC }).then(st => {
      st.getTracks().forEach(t => t.stop());
      primed = true;
      if (!listening || g !== gen) return;
      sessionStart = Date.now(); // time spent on the prompt doesn't count
      begin();
    }).catch(err => {
      if (!listening || g !== gen) return;
      stop();
      error(mediaErrorMessage(err?.name));
    });
  }

  // ----- whisper on the computer running Star Quest: the voice detector here, the words from there
  function armSilence() {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => (pending ? armSilence() : stop({ notice: 'Dictation paused: no speech heard' })), SILENCE_MS);
  }
  const dropStream = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };

  async function startWhisper(g) {
    const mine = () => listening && g === gen;
    try {
      if (!window.ort) await loadScript('/vendor/ort/ort.wasm.min.js');
      if (!window.vad) await loadScript('/vendor/vad/bundle.min.js');
      const v = await window.vad.MicVAD.new({
        getStream: async () => (stream = await navigator.mediaDevices.getUserMedia({ audio: MIC })),
        pauseStream: async st => st.getTracks().forEach(t => t.stop()), // paused is off: the browser's mic light goes out
        resumeStream: async () => (stream = await navigator.mediaDevices.getUserMedia({ audio: MIC })),
        model: 'v5',
        baseAssetPath: '/vendor/vad/',
        onnxWASMBasePath: '/vendor/ort/',
        ortConfig: ort => { ort.env.logLevel = 'error'; ort.env.wasm.numThreads = 1; },
        positiveSpeechThreshold: 0.5,
        negativeSpeechThreshold: 0.35,
        redemptionMs: 500, // a pause this long ends an utterance; shorter ones stay in it (500 not 700: voice trial 11/19, ends on background chatter, ~0.2 s sooner)
        preSpeechPadMs: 300,
        minSpeechMs: 250,
        submitUserSpeechOnPause: true, // the words said just before the stop are kept
        startOnLoad: false,
        onSpeechRealStart: () => { if (vad === v && !paused) armSilence(); },
        onSpeechEnd: audio => transcribe(audio),
      });
      if (!mine()) return void v.destroy().catch(() => {});
      vad = v;
      await v.start(); // the permission prompt, the first time
      if (!mine()) return;
      primed = true;
      sessionStart = Date.now(); // time spent on the prompt doesn't count
      begin();
    } catch (err) {
      if (!mine()) return;
      stop();
      error(err instanceof DOMException ? mediaErrorMessage(err.name) : 'Dictation could not start: the voice detector didn\'t load');
    }
  }

  // One utterance: up to the server, its words into the box, in the order they were said
  function transcribe(audio) {
    if (!audio || audio.length < MIN_UTTERANCE_SAMPLES) return;
    const end = now(), start = end - (audio.length / SAMPLE_RATE) * 1000;
    if (gate.overlaps(start, end)) return; // heard while Vega was speaking: likely its own voice, never sent
    pending++;
    settle();
    const body = encodeWav(audio);
    uploads = uploads.then(async () => {
      let r;
      try {
        const res = await fetch('/api/voice/utterance', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Star-Quest-Voice': '1' }, body });
        r = await res.json().catch(() => ({ error: `Couldn't transcribe that (${res.status})` }));
      } catch { r = { error: 'Couldn\'t reach Star Quest to transcribe that' }; }
      pending--;
      const words = normalizeTranscript(r.text ?? '');
      if (words) { deliver(words); if (listening) armSilence(); }
      if (r.noWhisper) { server = null; stop(); choose(); error(r.error); } // set up no longer: the browser's dictation next time
      else if (r.error) error(r.error);
      else settle();
    });
  }

  function start() {
    if (button.disabled || !engine) return;
    if (!navigator.mediaDevices?.getUserMedia) return error('Dictation could not start: no microphone in this browser');
    listening = true;
    silentRestarts = 0;
    sessionStart = Date.now();
    const g = ++gen;
    flashing = false; // a notice from the last time gives way
    clearTimeout(flashTimer);
    button.setAttribute('aria-pressed', 'true'); // intent now; the pulse waits for the grant
    if (!(engine === 'browser' && primed)) {
      show(primed ? 'Starting the mic…' : 'Asking for the microphone…', 'notice');
      announce(primed ? 'Starting the mic' : 'Asking for the microphone');
    }
    if (engine === 'whisper') startWhisper(g);
    else startBrowser(g);
  }

  // opts.notice: why it stopped, when it wasn't you
  function stop(opts = {}) {
    const was = listening, signalled = signalsOn;
    listening = false;
    signalsOn = false;
    gen++;
    button.classList.remove('listening');
    button.setAttribute('aria-pressed', 'false');
    clearTimeout(silenceTimer);
    clearTimeout(capTimer);
    button.classList.remove('paused');
    dropRecognition();
    if (vad) {
      const v = vad;
      vad = null;
      v.destroy().catch(() => {}).finally(dropStream); // it pauses first, and hands over the speech in progress
    } else dropStream();
    if (!flashing) settle();
    if (next) choose();
    if (!was) return;
    if (opts.notice) flash(opts.notice, 'notice');
    else if (signalled) announce('Dictation stopped');
  }

  // Pressed while Vega speaks: barge-in. The voice stops and the mic hears you at once (no tail), on if it was off
  const toggle = () => {
    if (echo && !button.disabled && engine && echo.speaking()) {
      echo.interrupt?.();
      gate.set(false);
      gate.cut();
      if (!listening) start();
      checkEcho();
    } else if (listening) stop();
    else start();
    refocus();
  };
  button.addEventListener('click', toggle);
  // Esc stops it, ahead of Esc's other jobs on Home (closing the Log)
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !listening || e.defaultPrevented) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop();
  }, true);
  // A hidden tab can't see the mic is on; a page switch leaves the box behind
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  addEventListener('pagehide', () => stop());

  return { stop, toggle, get listening() { return listening; }, get engine() { return engine; }, get paused() { return listening && paused; } };
}
