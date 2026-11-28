// Read aloud's Kokoro, faked inside a page (headless Chrome, test/chrome.js), for the tests that drive Home's Read without
// a model or sound. Read aloud speaks only with Kokoro on the server (public/readaloud.js), so the page is told it's set
// up: GET /api/voice's answer gets tts 'kokoro' and three voices (the rest, stt included, is the real server's), and each
// POST /api/voice/speak is answered in the page with a tiny WAV, recorded instead of sent. window.Audio is a fake whose
// play() "speaks" for window.__ttsMs, then fires onended; pause() while it speaks is a cut-off.
// Seams: window.__said (each piece's text, in the order asked; the next piece is asked while one plays), window.__voiceOf
// and window.__speeds (its voice and speed), window.__ended (the pieces played to their end), window.__cancels (pieces cut
// off), window.__fail(text) (return true to answer that piece with an error), window.__ttsMs, window.__finish() (the
// piece playing now ends at once).
export const KOKORO_VOICES = [
  { id: 'af_heart', name: 'Heart', accent: 'American', gender: 'female' },
  { id: 'am_michael', name: 'Michael', accent: 'American', gender: 'male' },
  { id: 'bf_emma', name: 'Emma', accent: 'British', gender: 'female' },
];

export const KOKORO_PAGE = `(() => {
  window.__said = []; window.__voiceOf = []; window.__speeds = []; window.__ended = []; window.__cancels = 0; window.__ttsMs = 30;
  window.__fail = () => false; window.__finish = () => {};
  const VOICES = ${JSON.stringify(KOKORO_VOICES)};
  const realFetch = window.fetch.bind(window), texts = new WeakMap(), byUrl = new Map();
  window.fetch = async (url, opts = {}) => {
    const path = new URL(String(url), location.href).pathname;
    if (path === '/api/voice') {
      const r = await realFetch(url, opts);
      const j = r.ok ? await r.json() : {};
      return new Response(JSON.stringify({ ...j, tts: 'kokoro', ttsVoices: VOICES, ttsDefault: 'af_heart' }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (path === '/api/voice/speak') {
      const b = JSON.parse(opts.body);
      window.__said.push(b.text); window.__voiceOf.push(b.voice); window.__speeds.push(b.speed);
      if (window.__fail(b.text)) return new Response(JSON.stringify({ error: 'the fake was told to fail' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      const blob = new Blob(['RIFF'], { type: 'audio/wav' });
      texts.set(blob, b.text);
      const res = new Response(blob);
      res.blob = async () => blob; // the same Blob, so its URL can be told apart from the silent clip's
      return res;
    }
    return realFetch(url, opts);
  };
  const createURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = o => { const u = createURL(o); if (texts.has(o)) byUrl.set(u, texts.get(o)); return u; };
  window.Audio = class {
    constructor() { this.src = ''; this.onended = this.onerror = null; this.timer = null; }
    play() {
      clearTimeout(this.timer);
      const text = byUrl.get(this.src);
      if (text === undefined) return Promise.resolve(); // the silent clip that unlocks the element
      const end = () => { clearTimeout(this.timer); this.timer = null; window.__finish = () => {}; window.__ended.push(text); this.onended?.({}); };
      this.timer = setTimeout(end, window.__ttsMs);
      window.__finish = end;
      return Promise.resolve();
    }
    pause() { if (this.timer) { clearTimeout(this.timer); this.timer = null; window.__cancels++; window.__finish = () => {}; } }
  };
})();`;
