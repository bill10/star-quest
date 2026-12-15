// Read aloud: Vega's words spoken by Kokoro on the computer running Star Quest (server/tts.js), and only by it: no
// browser voice, so it sounds the same everywhere and needs no internet. Without Kokoro set up there is no Read at all
// (readAloudSupported() is false and Home leaves the tool out). Home's Read tool switches "read new messages
// aloud" on and off (remembered per browser); home.js hands each page of a new Vega line to say() as the box shows
// it, and stop() when you move on. One thing speaks at a time: say() cuts off whatever was speaking. Browsers only let
// a page play sound after a tap on it, so a Read left on across a reload holds the first line until a tap or key on
// the page (the Read tool says Resume meanwhile).
//
// With Kokoro, each piece of a line is fetched as a WAV (POST /api/voice/speak) and played through one Audio element,
// the next piece fetched while one plays, so there are no gaps; the first piece is short, so the voice starts within
// about a second. A piece the server can't give or the page can't play is skipped, with one line in the console; two in
// a row, and Read gives up on that line and says why on the tool (trouble()). Read stays on for the next line.
//
// Ported from Agent 007's public/modules/readaloud.js (the reference, never imported). The text preparation is pure
// and exported for tests: markdown stripped, URLs read as "link", Q51 as "question 51", a question's choices read at
// the end, and long text cut into sentence-sized pieces, since Chrome cuts off an utterance that runs past about 15 s.

const ON_KEY = 'sq.read';
const HEARD_KEY = 'sq.read.heard'; // the ids of Vega's lines already read aloud, newest last
const SERVER_VOICE_KEY = 'sq.read.kokoro'; // a Kokoro voice id, set by Settings' Read aloud picker (af_heart otherwise)
const SPEED_KEY = 'sq.read.speed'; // the speech speed, set by Settings' Read aloud control (1.2 otherwise)
export const SPEEDS = [0.9, 1, 1.1, 1.2, 1.3, 1.5], DEFAULT_SPEED = 1.2;
const HEARD_MAX = 50;
// The browser voice Settings used to save, before Read aloud was Kokoro only: never read, dropped once
if (typeof window !== 'undefined') try { window.localStorage.removeItem('sq.read.voice'); } catch {}
// Kokoro's pieces: a short first one, said in well under a second on an Apple Silicon Mac, then longer ones (fewer
// seams in the voice), each made while the one before plays
const FIRST_SERVER_CHARS = 80, SERVER_CHARS = 250;
const SERVER_TIMEOUT_MS = 10_000; // a piece that doesn't come by then is skipped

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
export function chunkForSpeech(text, max = SERVER_CHARS) {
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

// --- The speaker ---

const audioSupported = () => typeof window !== 'undefined' && typeof window.Audio === 'function' && typeof window.fetch === 'function';
// It can read: Kokoro is set up on the server (GET /api/voice said so) and this page can play audio
export const readAloudSupported = () => !!server && audioSupported();

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch {} },
};

let speakingNow = null;  // { text, done } being spoken
let pending = null;      // { text, done } held until the page's first tap
let playing = null;      // Kokoro's run: { stop() }, while it speaks
let gen = 0;             // bumped on every stop, so a stale end does nothing
let unlocked = false;    // the page has had a tap that lets it speak
let server = null;       // { voices, fallback } while the server can speak (Kokoro), else null
let player = null;       // the one Audio element Kokoro's pieces play through (unlocked once, by a tap)
let problem = null;      // why Read gave up on the last line (short words), until a piece plays again
const listeners = new Set();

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
// The speech speed, from SPEEDS: the saved one, else 1.2
export function chosenSpeed() {
  const n = Number(store.get(SPEED_KEY));
  return SPEEDS.includes(n) ? n : DEFAULT_SPEED;
}
export const saveSpeed = n => store.set(SPEED_KEY, SPEEDS.includes(Number(n)) ? String(n) : null);

// "Heart · American, female"
export const serverVoiceLabel = v => `${v.name} · ${v.accent}, ${v.gender}`;

// Why Read gave up on the last line, in a few words, or null
export const trouble = () => problem;

// A tenth of a second of silence: played inside a tap, it lets the element play later on its own (Safari, iOS)
const SILENCE = `data:audio/wav;base64,UklGRmQGAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUAGAAAA${'A'.repeat(2132)}`;
const audioEl = () => (player ??= new window.Audio());
function primeAudio() {
  if (!server || !audioSupported() || playing) return;
  try { const a = audioEl(); a.src = SILENCE; a.play()?.catch?.(() => {}); } catch {}
}

// Each piece fetched from the server and played, the next fetched while one plays. A piece that can't be had or played
// is skipped; two in a row and the line is given up (trouble() says why). A play the browser refuses (no tap yet) puts
// the rest back to wait for one. The server saying Kokoro isn't set up any more ends Read here (noTts).
function speakServer(item, voice = chosenServerVoice()) {
  const chunks = serverChunks(item.text);
  if (!chunks.length) { item.done(true); changed(); return; }
  const mine = ++gen;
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
  const finish = (ok, why = null) => {
    if (gen !== mine) return;
    gen++;
    cleanup();
    playing = speakingNow = null;
    if (why) problem = why;
    item.done(ok);
    changed();
  };
  const fetchChunk = i => {
    const signal = typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.any([ctl.signal, AbortSignal.timeout(SERVER_TIMEOUT_MS)]) : ctl.signal;
    const p = window.fetch('/api/voice/speak', {
      method: 'POST', signal, body: JSON.stringify({ text: chunks[i], voice, speed: chosenSpeed() }),
      headers: { 'Content-Type': 'application/json', 'X-Star-Quest-Voice': '1' },
    }).then(async r => {
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { noTts: !!j.noTts }); }
      const url = URL.createObjectURL(await r.blob());
      if (ctl.signal.aborted) { URL.revokeObjectURL(url); throw new Error('stopped'); }
      urls.add(url);
      return url;
    });
    p.catch(() => {});
    return p;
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
  (async () => {
    let next = fetchChunk(0), failed = 0, played = 0, serverFailed = false;
    // A piece lost: skipped with one line, or, the second in a row, the end of this line
    const lost = (why, fromServer) => {
      console.warn('[read aloud] skipped a piece:', why?.message || why);
      if (fromServer) serverFailed = true;
      return ++failed >= 2;
    };
    // Why the line was given up: the server, if it failed at all this line, else this browser's playback
    const reason = () => (serverFailed ? 'The voice on the computer running Star Quest didn\'t answer' : 'This browser couldn\'t play the voice');
    for (let i = 0; i < chunks.length; i++) {
      let url = null, err = null;
      try { url = await next; } catch (e) { err = e; }
      if (gen !== mine) return;
      if (err) {
        if (err.noTts) { useServer(null); return finish(false, 'Kokoro isn\'t set up any more'); }
        if (lost(err, true)) return finish(false, reason());
      }
      next = i + 1 < chunks.length ? fetchChunk(i + 1) : null; // the next made while this one plays
      if (err) continue;
      const how = await play(url);
      urls.delete(url);
      URL.revokeObjectURL(url);
      if (gen !== mine) return;
      if (how === 'blocked') { // the browser wants a tap first: Resume, and the rest waits for it
        gen++;
        cleanup();
        playing = speakingNow = null;
        unlocked = false;
        if (item.once) { item.done(false); changed(); return; } // Read this: said now or not at all, never at some later tap
        pending = { ...item, text: chunks.slice(i).join(' ') };
        changed();
        return;
      }
      if (how !== 'ended') {
        if (lost(new Error('the audio wouldn\'t play'), false)) return finish(false, reason());
        continue;
      }
      failed = 0;
      played++;
      if (problem) { problem = null; changed(); }
    }
    // Nothing of it played (a one-piece line, or every piece lost one at a time): given up, with the reason, not read
    if (!played) return finish(false, reason());
    finish(true);
  })();
  changed();
}

// --- The voice picker's side (Settings) ---
// Say one short line with a Kokoro voice (its id), now (a tap). onEnd(ok) when it finishes or is stopped. Not tied to
// Read being on.
let sampleGen = 0;
export function speakSample(text, voice, onEnd = () => {}) {
  stop();
  const mine = ++sampleGen;
  const end = ok => { if (sampleGen !== mine) return; sampleGen++; onEnd(ok); };
  if (!server || !audioSupported()) { end(false); return; }
  unlocked = true;
  speakServer({ text, done: end }, voice || chosenServerVoice());
}
export function stopSample() {
  sampleGen++;
  stop(false);
}

// --- Home's Read this: one message, once, now (a tap or Shift+R) ---
// Speak this text once, whether Read is on or off, and leave Read as it was. The press is the tap the browser needs,
// so it speaks at once (no Resume). Cuts off whatever was speaking; stop() stops it, as a send or Next does. heardId:
// marked heard, so Read doesn't say it again. Resolves true once it has all been said, false when stopped or given up.
export function speakOnce(text, heardId = null) {
  stop(false);
  if (!readAloudSupported()) return Promise.resolve(false);
  unlocked = true;
  primeAudio(); // inside the press, so Safari and iOS let the voice play after it
  return new Promise(done => speakServer({ text, done, id: heardId, once: true }));
}

// Read is on: switched on in this browser, and Kokoro is there to speak (without it, Read is off whatever was saved)
export const readOn = () => store.get(ON_KEY) === '1' && readAloudSupported();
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

// Speak this text now, cutting off whatever was speaking. Resolves true once it has all been said, false when it
// was stopped, cut off, given up, or Read is off (or not set up). Before the page's first tap it waits (needsResume).
// heardId: the line's id, marked heard when it is actually spoken. A line waiting for a tap is replaced by a newer
// one (the newest is kept, never none) and the tool keeps saying Resume.
export function say(text, heardId = null) {
  stop(false);
  if (!readOn()) return Promise.resolve(false);
  return new Promise(done => {
    const item = { text, done, id: heardId };
    if (unlocked) speakServer(item);
    else { pending = item; changed(); }
  });
}

// Stop speaking, and drop what was waiting.
export function stop(notify = true) {
  gen++;
  const was = [speakingNow, pending];
  speakingNow = pending = null;
  if (playing) { const p = playing; playing = null; p.stop(); }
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
  if (item && readAloudSupported()) speakServer(item);
  else item?.done(false);
}

// The Read tool. Turning it on is a tap, so it can speak, and it says so at once (which is also what lets iOS speak
// later). Off stops anything speaking.
export function setReadOn(on) {
  store.set(ON_KEY, on ? '1' : null);
  stop(false);
  problem = null;
  if (on) {
    unlocked = true;
    primeAudio();
    if (readAloudSupported()) speakServer({ text: 'Reading Vega\'s new messages aloud.', done() {} });
  }
  changed();
}

// For tests.
export function _resetReadAloud() {
  gen++;
  speakingNow = pending = null;
  playing?.stop();
  playing = server = player = problem = null;
  unlocked = false;
}
