// Read aloud: Vega's words spoken on the computer running Star Quest (Kokoro, server/tts.js) when it is set up
// there, else by the browser (speechSynthesis), free and local, no keys. Home's Read tool switches "read new messages
// aloud" on and off (remembered per browser); home.js hands each page of a new Vega line to say() as the box shows
// it, and stop() when you move on. One thing speaks at a time: say() cuts off whatever was speaking. Browsers only let
// a page play sound after a tap on it, so a Read left on across a reload holds the first line until a tap or key on
// the page (the Read tool says Resume meanwhile).
//
// With Kokoro, each piece of a line is fetched as a WAV (POST /api/voice/speak) and played through one Audio element,
// the next piece fetched while one plays, so there are no gaps; the first piece is short, so the voice starts within
// about a second. A piece the server can't say is said by the browser's voice instead, from there on.
//
// Ported from Agent 007's public/modules/readaloud.js (the reference, never imported). The text preparation is pure
// and exported for tests: markdown stripped, URLs read as "link", Q51 as "question 51", a question's choices read at
// the end, and long text cut into sentence-sized pieces, since Chrome cuts off an utterance that runs past about 15 s.

const ON_KEY = 'sq.read';
const VOICE_KEY = 'sq.read.voice'; // a voiceURI to prefer, set by Settings' Read aloud picker (the best English voice otherwise)
const HEARD_KEY = 'sq.read.heard'; // the ids of Vega's lines already read aloud, newest last
const SERVER_VOICE_KEY = 'sq.read.kokoro'; // a Kokoro voice id, set by Settings' Read aloud picker (af_heart otherwise)
const SPEED_KEY = 'sq.read.speed'; // the speech speed, set by Settings' Read aloud control (1.2 otherwise)
export const SPEEDS = [0.9, 1, 1.1, 1.2, 1.3, 1.5], DEFAULT_SPEED = 1.2;
const HEARD_MAX = 50;
// About 12 s of speech at a normal rate (less, at a faster one: a speed only shortens a piece): under Chrome's cut-off.
const CHUNK_CHARS = 180;
// Kokoro's pieces: a short first one, said in well under a second on an Apple Silicon Mac, then longer ones (fewer
// seams in the voice), each made while the one before plays
const FIRST_SERVER_CHARS = 80, SERVER_CHARS = 250;
const SERVER_TIMEOUT_MS = 10_000; // a piece that doesn't come by then is said by the browser's voice

// --- Pure text preparation ---

// Markdown and links into what a person would say.
export function plainForSpeech(text) {
  let t = String(text ?? '');
  t = t.replace(/```[\s\S]*?(```|$)/g, ' (code block) ');
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');           // images: alt text
  t = t.replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, '$1');         // [text](url): text
  t = t.replace(/<(https?:\/\/[^>\s]+)>/g, 'link');
  t = t.replace(/\b(?:https?:\/\/|www\.)[^\s)>\]]+/gi, 'link');
  t = t.replace(/`([^`]*)`/g, '$1');
  t = t.replace(/^\s{0,3}#{1,6}\s+/gm, '');                  // headings
  t = t.replace(/^\s{0,3}>\s?/gm, '');                       // quotes
  t = t.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '');           // list markers
  t = t.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '');     // rules
  t = t.replace(/(\*\*|__)(.+?)\1/g, '$2');
  t = t.replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/gm, '$1$2');
  t = t.replace(/~~(.+?)~~/g, '$1');
  t = t.replace(/\bQ(\d+)\b/g, 'question $1');
  t = t.replace(/(^|\s)#(\d+)\b/g, '$1number $2');
  t = t.replace(/\s+->\s+|\s+→\s+/g, ' to ');
  // A line break is a pause: end the line as a sentence if it isn't one.
  t = t.split('\n').map(line => line.trim()).filter(Boolean)
    .map(line => /[.!?:;,]$/.test(line) ? line : `${line}.`).join(' ');
  return t.replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/\.{2,}/g, '.').trim();
}

// A question's number, said first ("Question 51."), or '' for a plain line.
export const questionLead = m => (m?.q?.n ? `Question ${m.q.n}.` : '');

// A question's choices, said last while it is still open ("Choices: Not yet, Done; recommended: Done."), or ''.
export function choicesForSpeech(m) {
  const q = m?.q;
  if (!q || q.status !== 'open' || !Array.isArray(q.choices) || !q.choices.length) return '';
  const say = c => plainForSpeech(c).replace(/\.$/, '');
  return `Choices: ${q.choices.map(say).join(', ')}${q.recommended ? `; recommended: ${say(q.recommended)}` : ''}.`;
}

// What one whole message is read as: a question says its number first and its choices last, while it is open.
export function speakableText(m) {
  if (!m) return '';
  return [questionLead(m), plainForSpeech(m.text), choicesForSpeech(m)].filter(Boolean).join(' ');
}

// Cut text into pieces of at most max characters, on sentence ends where it can, then on commas, then on spaces.
export function chunkForSpeech(text, max = CHUNK_CHARS) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const pieces = [];
  const split = (s, re) => s.split(re).map(x => x.trim()).filter(Boolean);
  for (const sentence of split(t, /(?<=[.!?])\s+/)) {
    if (sentence.length <= max) { pieces.push(sentence); continue; }
    for (const clause of split(sentence, /(?<=[,;:])\s+/)) {
      if (clause.length <= max) { pieces.push(clause); continue; }
      let line = '';
      for (const word of clause.split(' ')) {
        if (line && line.length + 1 + word.length > max) { pieces.push(line); line = ''; }
        line = line ? `${line} ${word}` : word;
        while (line.length > max) { pieces.push(line.slice(0, max)); line = line.slice(max); }
      }
      if (line) pieces.push(line);
    }
  }
  // Short neighbours back together, so the voice doesn't pause every few words.
  const chunks = [];
  for (const piece of pieces) {
    const last = chunks.at(-1);
    if (last !== undefined && last.length + 1 + piece.length <= max) chunks[chunks.length - 1] = `${last} ${piece}`;
    else chunks.push(piece);
  }
  return chunks;
}

// Kokoro's pieces: the first at most FIRST_SERVER_CHARS (on a sentence or clause end where it can), the rest at most
// SERVER_CHARS. chunkForSpeech's first piece is the start of the text, so the rest follows on from where it ends.
export function serverChunks(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  const first = chunkForSpeech(t, FIRST_SERVER_CHARS)[0];
  if (!first) return [];
  return [first, ...chunkForSpeech(t.slice(first.length), SERVER_CHARS)];
}

// The best installed English voice: the saved one if it is still there, else en-US over other English, the
// high-quality ones (Premium, Enhanced, Siri, Google, Natural) first.
export function pickVoice(voices, savedURI) {
  const list = Array.from(voices || []);
  if (savedURI) {
    const saved = list.find(v => v.voiceURI === savedURI);
    if (saved) return saved;
  }
  const score = v => {
    const lang = String(v.lang || '').replace('_', '-').toLowerCase();
    const name = String(v.name || '');
    let s = 0;
    if (lang === 'en-us') s += 20;
    else if (lang.startsWith('en')) s += 10;
    else return -1;
    if (/premium/i.test(name)) s += 8;
    else if (/enhanced|natural|neural/i.test(name)) s += 6;
    if (/siri/i.test(name)) s += 5;
    if (/google/i.test(name)) s += 4;
    if (v.default) s += 1;
    return s;
  };
  let best = null, bestScore = -1;
  for (const v of list) {
    const s = score(v);
    if (s > bestScore) { best = v; bestScore = s; }
  }
  return best || list[0] || null;
}

// --- The speaker ---

const synth = () => (typeof window !== 'undefined' && window.speechSynthesis) || null;
const browserSupported = () => !!synth() && typeof window.SpeechSynthesisUtterance === 'function';
const audioSupported = () => typeof window !== 'undefined' && typeof window.Audio === 'function' && typeof window.fetch === 'function';
// It can read: with Kokoro on the server, or with the browser's own voice
export const readAloudSupported = () => browserSupported() || (!!server && audioSupported());

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch {} },
};

let speakingNow = null;  // { text, done } being spoken
let pending = null;      // { text, done } held until the page's first tap
let current = [];        // its utterances (kept: Chrome drops the onend of a collected one)
let playing = null;      // Kokoro's run: { stop() }, while it speaks
let gen = 0;             // bumped on every stop, so a stale onend does nothing
let unlocked = false;    // the page has had a tap that lets it speak
let watch = null;        // the watchdog timer: speech that never starts is cancelled and tried once more
let watchMs = 1500;
let server = null;       // { voices, fallback } while the server can speak (Kokoro), else null
let player = null;       // the one Audio element Kokoro's pieces play through (unlocked once, by a tap)
const listeners = new Set();

// --- The server's voice (Kokoro, server/tts.js) ---

// GET /api/voice's answer (public/voice.js readVoiceSetup): tts 'kokoro' means it can speak, with these voices
export function useServer(state) {
  const was = !!server;
  server = state?.tts === 'kokoro' ? { voices: Array.isArray(state.ttsVoices) ? state.ttsVoices : [], fallback: state.ttsDefault || 'af_heart' } : null;
  if (was !== !!server) changed();
}
export const serverVoices = () => server?.voices || null;
export const savedServerVoice = () => store.get(SERVER_VOICE_KEY);
export const saveServerVoice = id => store.set(SERVER_VOICE_KEY, id || null);
// The Kokoro voice Read uses: the saved one if the server still has it, else its default (af_heart)
export function chosenServerVoice() {
  const id = savedServerVoice();
  return server?.voices.some(v => v.id === id) ? id : server?.fallback || 'af_heart';
}
// "Heart · American, female"
// The speech speed, from SPEEDS: the saved one, else 1.2. Used by Kokoro (its speed) and the browser's voice (its rate).
export function chosenSpeed() {
  const n = Number(store.get(SPEED_KEY));
  return SPEEDS.includes(n) ? n : DEFAULT_SPEED;
}
export const saveSpeed = n => store.set(SPEED_KEY, SPEEDS.includes(Number(n)) ? String(n) : null);

export const serverVoiceLabel = v => `${v.name} · ${v.accent}, ${v.gender}`;

// A tenth of a second of silence: played inside a tap, it lets the element play later on its own (Safari, iOS)
const SILENCE = `data:audio/wav;base64,UklGRmQGAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUAGAAAA${'A'.repeat(2132)}`;
const audioEl = () => (player ??= new window.Audio());
function primeAudio() {
  if (!server || !audioSupported() || playing) return;
  try { const a = audioEl(); a.src = SILENCE; a.play()?.catch?.(() => {}); } catch {}
}

// Each piece fetched from the server and played, the next fetched while one plays. A piece that can't be had or played
// hands the rest to the browser's voice; a play the browser refuses (no tap yet) puts the rest back to wait for one.
function speakServer(item, voice = chosenServerVoice()) {
  const chunks = serverChunks(item.text);
  if (!chunks.length) { item.done(true); changed(); return; }
  const mine = ++gen;
  unwatch();
  speakingNow = item;
  if (item.id != null) markHeard(item.id); // heard once it is actually handed to the voice, not before
  const ctl = new AbortController(), urls = new Set(), a = audioEl();
  let settle = null;
  const cleanup = () => {
    ctl.abort();
    a.onended = a.onerror = null;
    try { a.pause(); } catch {}
    for (const u of urls) URL.revokeObjectURL(u);
    urls.clear();
  };
  playing = { stop() { cleanup(); settle?.('stopped'); } };
  const finish = ok => {
    if (gen !== mine) return;
    gen++;
    cleanup();
    playing = speakingNow = null;
    item.done(ok);
    changed();
  };
  const fetchChunk = i => {
    const signal = typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.any([ctl.signal, AbortSignal.timeout(SERVER_TIMEOUT_MS)]) : ctl.signal;
    return window.fetch('/api/voice/speak', {
      method: 'POST', signal, body: JSON.stringify({ text: chunks[i], voice, speed: chosenSpeed() }),
      headers: { 'Content-Type': 'application/json', 'X-Star-Quest-Voice': '1' },
    }).then(async r => {
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { noTts: !!j.noTts }); }
      const url = URL.createObjectURL(await r.blob());
      if (ctl.signal.aborted) { URL.revokeObjectURL(url); throw new Error('stopped'); }
      urls.add(url);
      return url;
    });
  };
  const play = url => new Promise(resolve => {
    settle = resolve;
    a.onended = () => resolve('ended');
    a.onerror = () => resolve('error');
    a.src = url;
    try {
      a.play()?.catch?.(e => resolve(e?.name === 'NotAllowedError' ? 'blocked' : e?.name === 'AbortError' ? 'stopped' : 'error'));
    } catch (e) { resolve(e?.name === 'NotAllowedError' ? 'blocked' : 'error'); }
  });
  // The rest, from piece i, said by the browser's voice (or nothing, when it has none)
  const handOff = (i, why) => {
    if (gen !== mine) return;
    if (why?.noTts) server = null; // not set up there any more
    console.warn('[read aloud] the server\'s voice failed, so the browser\'s says the rest:', why?.message || why);
    gen++;
    cleanup();
    playing = speakingNow = null;
    if (browserSupported()) speakBrowser({ ...item, id: null, text: chunks.slice(i).join(' ') });
    else { item.done(false); changed(); }
  };
  (async () => {
    let next = fetchChunk(0);
    for (let i = 0; i < chunks.length; i++) {
      let url;
      try { url = await next; } catch (err) { return handOff(i, err); }
      if (gen !== mine) return;
      if (i + 1 < chunks.length) { next = fetchChunk(i + 1); next.catch(() => {}); }
      const how = await play(url);
      urls.delete(url);
      URL.revokeObjectURL(url);
      if (gen !== mine) return;
      if (how === 'blocked') { // the browser wants a tap first: Resume, and the rest waits for it
        gen++;
        cleanup();
        playing = speakingNow = null;
        unlocked = false;
        pending = { ...item, text: chunks.slice(i).join(' ') };
        changed();
        return;
      }
      if (how !== 'ended') return handOff(i, new Error('the audio wouldn\'t play'));
    }
    finish(true);
  })();
  changed();
}

// --- The voice picker's side (Settings) ---
export const savedVoice = () => store.get(VOICE_KEY);
export const saveVoice = uri => store.set(VOICE_KEY, uri || null); // null: Automatic
export const voices = () => { try { return Array.from(synth()?.getVoices?.() || []); } catch { return []; } };
// The voice Read will use now: the saved one if this device has it, else the best available.
export const chosenVoice = () => pickVoice(voices(), savedVoice());
export const voiceInstalled = uri => voices().some(v => v.voiceURI === uri);
// Voices as the picker lists them: en-US, then other English, then the rest, each by name.
export function sortedVoices(list) {
  const lang = v => String(v.lang || '').replace('_', '-').toLowerCase();
  const rank = v => lang(v) === 'en-us' ? 0 : lang(v).startsWith('en') ? 1 : 2;
  return Array.from(list || []).sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));
}
export const voiceTier = v => (/premium/i.test(v.name) ? 'Premium' : /enhanced/i.test(v.name) ? 'Enhanced' : '');
// "Samantha · en-US", with "(Premium)" or "(Enhanced)" added when the name says so and doesn't already end that way.
export const voiceLabel = v => {
  const tier = voiceTier(v), lang = String(v.lang || '').replace('_', '-');
  return `${v.name}${tier && !new RegExp(`\\(${tier}\\)`, 'i').test(v.name) ? ` (${tier})` : ''}${lang ? ` · ${lang}` : ''}`;
};
// Say one short line with a voice, now (a tap). onEnd(ok) when it finishes or is stopped. Not tied to Read being on.
// voice: a browser voice (from voices()), or a Kokoro voice's id (a string) to hear it from the server.
let sampleGen = 0;
export function speakSample(text, voice, onEnd = () => {}) {
  stop();
  const mine = ++sampleGen;
  const end = ok => { if (sampleGen !== mine) return; sampleGen++; onEnd(ok); };
  if (typeof voice === 'string') {
    if (!server || !audioSupported()) { end(false); return; }
    unlocked = true;
    speakServer({ text, done: end }, voice);
    return;
  }
  const s = synth();
  if (!browserSupported()) { end(false); return; }
  const u = new window.SpeechSynthesisUtterance(text);
  u.lang = voice?.lang || 'en-US';
  u.rate = chosenSpeed();
  if (voice) try { u.voice = voice; } catch {}
  u.onend = () => end(true);
  u.onerror = () => end(false);
  try { s.resume(); } catch {}
  s.speak(u);
}
export function stopSample() {
  sampleGen++;
  stop(false);
  try { synth()?.cancel(); } catch {}
}

export const readOn = () => store.get(ON_KEY) === '1';
export const speaking = () => !!speakingNow;
// Read is on and a line waits for the tap that lets the page speak. Any tap or key on the page will do; the unlock
// speaks inside it, which is what iOS needs.
export const needsResume = () => readOn() && !unlocked && !!pending;

export function onReadChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function changed() { for (const fn of listeners) { try { fn(); } catch (e) { console.warn('[read aloud]', e); } } }

// Vega's lines read aloud once, remembered per browser, so a reload or another tab never reads one again.
function heardList() { try { const l = JSON.parse(store.get(HEARD_KEY)); return Array.isArray(l) ? l : []; } catch { return []; } }
export const heard = id => heardList().includes(id);
export function markHeard(id) {
  const l = heardList().filter(x => x !== id);
  l.push(id);
  store.set(HEARD_KEY, JSON.stringify(l.slice(-HEARD_MAX)));
}

// The browser's queue holds something (Chrome can be left stuck: speak() queues and nothing plays until cancel()).
export const synthBusy = s => !!(s && (s.speaking || s.pending));
const unwatch = () => { clearTimeout(watch); watch = null; };

// The server's voice when it has one, else the browser's
function speakNow(item) {
  if (server && audioSupported()) speakServer(item);
  else speakBrowser(item);
}

function speakBrowser(item, attempt = 0) {
  const s = synth();
  const chunks = chunkForSpeech(item.text);
  if (!s || !chunks.length) { item.done(true); changed(); return; }
  const mine = ++gen;
  unwatch();
  speakingNow = item;
  // Nothing of ours is playing here (every end and stop clears it), so anything the browser still holds is stale
  if (synthBusy(s)) { try { s.cancel(); } catch {} }
  if (item.id != null) markHeard(item.id); // heard once it is actually handed to the voice, not before
  const voice = pickVoice(s.getVoices?.() || [], store.get(VOICE_KEY));
  const end = ok => {
    if (gen !== mine) return;
    gen++;
    unwatch();
    speakingNow = null;
    current = [];
    item.done(ok);
    changed();
  };
  current = chunks.map((chunk, i) => {
    const u = new window.SpeechSynthesisUtterance(chunk);
    u.lang = voice?.lang || 'en-US';
    u.rate = chosenSpeed();
    if (voice) try { u.voice = voice; } catch {} // a voice the browser no longer takes: its default for the language
    if (i === chunks.length - 1) u.onend = () => end(true);
    u.onstart = unwatch;
    u.onerror = e => {
      if (gen !== mine) return;
      // "interrupted"/"canceled" are a cancel; anything else, say so. Either way the later pieces still queued in
      // the browser are dropped, so they never play over what comes next.
      if (e?.error !== 'interrupted' && e?.error !== 'canceled') console.warn('[read aloud] speech error:', e?.error);
      end(false);
      try { s.cancel(); } catch {}
    };
    return u;
  });
  try { s.resume(); } catch {} // Safari can be left paused by an earlier cancel
  for (const u of current) s.speak(u);
  watch = setTimeout(() => {
    watch = null;
    if (gen !== mine) return;
    gen++; // the stuck utterances' errors do nothing
    try { s.cancel(); } catch {}
    if (attempt < 1) { speakBrowser(item, attempt + 1); return; }
    console.warn('[read aloud] speech never started; giving up on this line');
    speakingNow = null;
    current = [];
    item.done(false);
    changed();
  }, watchMs);
  watch.unref?.();
  changed();
}

// Speak this text now, cutting off whatever was speaking. Resolves true once it has all been said, false when it
// was stopped, cut off, or Read is off. Before the page's first tap it waits (needsResume).
// heardId: the line's id, marked heard when it is actually spoken. A line waiting for a tap is replaced by a newer
// one (the newest is kept, never none) and the tool keeps saying Resume.
export function say(text, heardId = null) {
  stop(false);
  if (!readOn() || !readAloudSupported()) return Promise.resolve(false);
  return new Promise(done => {
    const item = { text, done, id: heardId };
    if (unlocked) speakNow(item);
    else { pending = item; changed(); }
  });
}

// Stop speaking, and drop what was waiting.
export function stop(notify = true) {
  gen++;
  unwatch();
  const was = [speakingNow, pending];
  speakingNow = pending = null;
  current = [];
  if (playing) { const p = playing; playing = null; p.stop(); }
  else if (was[0]) { try { synth()?.cancel(); } catch {} }
  for (const item of was) item?.done(false);
  if (notify) changed();
}

// A tap or key on the page: from now on it may speak, and a line that waited for it is spoken (inside the tap).
export function unlock() {
  if (unlocked) return;
  unlocked = true;
  primeAudio();
  const item = pending;
  pending = null;
  if (item) speakNow(item);
}

// The Read tool. Turning it on is a tap, so it can speak, and it says so at once (which is also what lets iOS speak
// later). Off stops anything speaking.
export function setReadOn(on) {
  store.set(ON_KEY, on ? '1' : null);
  stop(false);
  if (on) {
    unlocked = true;
    primeAudio();
    if (readAloudSupported()) speakNow({ text: 'Reading Vega\'s new messages aloud.', done() {} });
  }
  changed();
}

// For tests.
export function _resetReadAloud() {
  gen++;
  unwatch();
  watchMs = 1500;
  speakingNow = pending = null;
  current = [];
  playing?.stop();
  playing = server = player = null;
  unlocked = false;
}
export const _setWatchMs = ms => { watchMs = ms; };
