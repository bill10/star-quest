// Read aloud, spoken on this computer: Kokoro-82M (open weights, Apache 2.0) through the kokoro-js package
// (transformers.js on onnxruntime-node), one chunk of text at a time (public/readaloud.js sends each piece of a line
// and fetches the next while one plays). The model is found in the config dir's models/kokoro/ folder, where
// `npm start -- voice` (server/voice-setup.js) puts it; nothing is ever fetched at runtime (the voices ship inside
// kokoro-js). Checked on every ask, so a setup takes effect without a restart.
//
// Kokoro runs in a child process (server/tts-worker.js), loaded once and kept warm: a crash there never takes the
// server down, its synchronous phonemizer never stalls the server's event loop, and the ~1 GB it holds is given back
// after IDLE_MS with nothing to say (loading again takes well under a second on Apple Silicon).

import { fork } from 'child_process';
import { existsSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { SETUP_COMMAND, modelsDir } from './voice.js';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));

// The weights: onnx-community's ONNX export of Kokoro-82M v1.0, at a fixed revision, so a download is always the
// files these checksums and this code were tried with
export const KOKORO_REPO = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const KOKORO_REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
export const KOKORO_FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json']; // small, beside the model
// The models `npm start -- voice` offers, the first the default; the first one present is used. On an Apple Silicon
// Mac mini full precision is the faster one (about 6x real time against 3x for q8): onnxruntime's CPU kernels for
// 8-bit weights are slower there than plain float32.
export const TTS_MODELS = [
  { file: 'onnx/model.onnx', dtype: 'fp32', size: '~330 MB', about: 'full precision, the fastest on Apple Silicon' },
  { file: 'onnx/model_quantized.onnx', dtype: 'q8', size: '~90 MB', about: '8-bit, smaller and about half as fast' },
];
// Kokoro's English voices worth hearing (its own grades C and up), the first the default. American then British.
export const TTS_VOICES = [
  { id: 'af_heart', name: 'Heart', accent: 'American', gender: 'female' },
  { id: 'af_bella', name: 'Bella', accent: 'American', gender: 'female' },
  { id: 'af_nicole', name: 'Nicole', accent: 'American', gender: 'female', note: 'soft, close' },
  { id: 'af_aoede', name: 'Aoede', accent: 'American', gender: 'female' },
  { id: 'af_kore', name: 'Kore', accent: 'American', gender: 'female' },
  { id: 'af_sarah', name: 'Sarah', accent: 'American', gender: 'female' },
  { id: 'af_nova', name: 'Nova', accent: 'American', gender: 'female' },
  { id: 'af_alloy', name: 'Alloy', accent: 'American', gender: 'female' },
  { id: 'am_michael', name: 'Michael', accent: 'American', gender: 'male' },
  { id: 'am_fenrir', name: 'Fenrir', accent: 'American', gender: 'male' },
  { id: 'am_puck', name: 'Puck', accent: 'American', gender: 'male' },
  { id: 'bf_emma', name: 'Emma', accent: 'British', gender: 'female' },
  { id: 'bf_isabella', name: 'Isabella', accent: 'British', gender: 'female' },
  { id: 'bm_george', name: 'George', accent: 'British', gender: 'male' },
  { id: 'bm_fable', name: 'Fable', accent: 'British', gender: 'male' },
];
export const TTS_DEFAULT_VOICE = TTS_VOICES[0].id;
// One chunk: the page sends a sentence or two (public/readaloud.js serverChunks); Kokoro takes up to 510 phonemes
export const MAX_SPEAK_CHARS = 600;
export const SPEAKS_PER_MINUTE = 120;
const QUEUE_MAX = 6;               // chunks waiting at once: two pages each fetching one ahead, and a sample
const SPEAK_TIMEOUT_MS = 60_000;   // one chunk (a cold load included)
export const IDLE_MS = 10 * 60_000;
export const WORKER = join(here, 'tts-worker.js');

// Speech speeds Read aloud offers (1 is Kokoro's own pace); the page's default is 1.2
export const TTS_SPEEDS = [0.9, 1, 1.1, 1.2, 1.3, 1.5];
export const TTS_DEFAULT_SPEED = 1.2;

export const kokoroDir = configDir => join(modelsDir(configDir), 'kokoro');
export const kokoroModelDir = configDir => join(kokoroDir(configDir), ...KOKORO_REPO.split('/'));

// Where kokoro-js is installed, or null (it is a dependency, so only a missing `npm install` leaves it out)
export function kokoroPackage() {
  try { return require.resolve('kokoro-js'); } catch { return null; }
}

// { root, dtype, model } when kokoro-js and a model are here, else { missing: one line on what and how }
export function kokoroSetup({ configDir, pkg = kokoroPackage() }) {
  const how = `run \`${SETUP_COMMAND}\` on the computer running Star Quest`;
  if (!pkg) return { missing: `The kokoro-js package isn't installed: run \`npm install\` in Star Quest's folder, then ${SETUP_COMMAND}.` };
  const dir = kokoroModelDir(configDir);
  const pick = TTS_MODELS.find(m => existsSync(join(dir, m.file)));
  if (!pick || KOKORO_FILES.some(f => !existsSync(join(dir, f)))) return { missing: `No Kokoro voice model yet: ${how}.` };
  return { root: kokoroDir(configDir), dtype: pick.dtype, model: pick.file.split('/').pop() };
}

// What Read aloud can use: { tts: 'kokoro', ... } or { tts: null, ttsMissing }, with the voices either way
export function ttsState(opts) {
  const s = kokoroSetup(opts);
  const voices = { ttsVoices: TTS_VOICES, ttsDefault: TTS_DEFAULT_VOICE, ttsSpeeds: TTS_SPEEDS, ttsDefaultSpeed: TTS_DEFAULT_SPEED };
  return s.missing ? { tts: null, ttsMissing: s.missing, ...voices } : { tts: 'kokoro', ttsModel: `Kokoro-82M ${s.dtype}`, ...voices };
}

// 16-bit PCM mono WAV from float samples (-1..1)
export function wavFromFloat(samples, rate) {
  const n = samples.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i] || 0)) * 32767), 44 + i * 2);
  return buf;
}

// The child that holds Kokoro: started on the first ask (or at once by warm()), one request at a time, given up after
// idleMs with nothing asked. Its stderr is kept short: a crash in the phonemizer prints its whole 1 MB source.
// opts: { worker (the script; a fake in the tests), env (its environment), idleMs, log }
export function kokoroProcess({ worker = WORKER, env = process.env, idleMs = IDLE_MS, log = console } = {}) {
  let child = null, loaded = null, setupKey = '', seq = 0, idle = null, tail = '';
  const waiting = new Map();
  const failAll = why => { for (const [, w] of waiting) w.reject(new Error(why)); waiting.clear(); };
  function kill() {
    clearTimeout(idle); idle = null;
    if (child) { const c = child; child = null; loaded = null; c.removeAllListeners('exit'); c.kill(); failAll('stopped'); }
  }
  function start(setup) {
    const key = `${setup.root}|${setup.dtype}`;
    if (child && key === setupKey) return loaded;
    kill();
    setupKey = key; tail = '';
    const c = fork(worker, [], { env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    child = c;
    c.stderr.setEncoding('utf8');
    c.stderr.on('data', d => { tail = (tail + d).slice(-4000); });
    c.on('message', m => {
      const w = waiting.get(m?.id);
      if (!w) return;
      waiting.delete(m.id);
      m.error ? w.reject(new Error(m.error)) : w.resolve(m);
    });
    c.on('exit', (code, signal) => {
      if (child !== c) return;
      child = null; loaded = null;
      const last = tail.trim().split('\n').filter(l => l.length < 400).pop() || '';
      log.error(`Read aloud: Kokoro stopped (${signal || `exit ${code}`})${last ? `: ${last}` : ''}`);
      failAll('Kokoro stopped');
    });
    const load = ask({ type: 'load', root: setup.root, dtype: setup.dtype });
    loaded = load;
    // A load that fails (a broken model file) isn't kept: the next ask starts afresh, so a new setup takes without a restart
    load.catch(err => { log.error(`Read aloud: Kokoro couldn't load the model: ${err.message}`); if (loaded === load) kill(); });
    return load;
  }
  function ask(msg) {
    const id = ++seq, c = child;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      try { c.send({ ...msg, id }); } catch (err) { waiting.delete(id); reject(err); }
    });
  }
  const rest = () => { clearTimeout(idle); idle = setTimeout(kill, idleMs); idle.unref?.(); };
  return {
    running: () => !!child,
    warm(setup) { start(setup); rest(); return loaded; },
    async speak(setup, text, voice, speed = 1) {
      clearTimeout(idle);
      try {
        await start(setup);
        const timer = setTimeout(() => { if (child) { log.error('Read aloud: Kokoro took too long; restarting it.'); kill(); } }, SPEAK_TIMEOUT_MS);
        try { const { wav } = await ask({ type: 'speak', text, voice, speed }); return Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength); } finally { clearTimeout(timer); }
      } finally { rest(); }
    },
    close: kill,
  };
}

// Read aloud's speaker: one chunk at a time, a few waiting at most, a per-minute cap.
// opts: { configDir, now, worker, env, idleMs, pkg, log }. speak({ text, voice, gone }) never rejects:
// { wav } or { error, status, noTts? }. gone(): the page went away while this waited, so it is skipped.
export function createTts({ configDir, now = Date.now, worker, env, idleMs, pkg, log = console }) {
  const proc = kokoroProcess({ worker, env, idleMs, log });
  const setupOf = () => kokoroSetup({ configDir, ...(pkg !== undefined ? { pkg } : {}) });
  let chain = Promise.resolve(), waiting = 0;
  const recent = [];
  return {
    state: () => ttsState({ configDir, ...(pkg !== undefined ? { pkg } : {}) }),
    // Load Kokoro now, when it's set up, so the first line read starts at once
    warm() { const s = setupOf(); if (!s.missing) proc.warm(s).catch(() => {}); },
    running: proc.running,
    async speak({ text, voice, speed, gone = () => false } = {}) {
      text = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
      if (!text) return { error: 'Nothing to say.', status: 400 };
      if (text.length > MAX_SPEAK_CHARS) return { error: `A piece can be up to ${MAX_SPEAK_CHARS} characters.`, status: 413 };
      const v = voice == null || voice === '' ? TTS_DEFAULT_VOICE : voice;
      if (!TTS_VOICES.some(x => x.id === v)) return { error: 'No such voice.', status: 400 };
      const sp = speed == null || speed === '' ? TTS_DEFAULT_SPEED : Number(speed);
      if (!TTS_SPEEDS.includes(sp)) return { error: 'No such speed.', status: 400 };
      const setup = setupOf();
      if (setup.missing) return { error: setup.missing, status: 503, noTts: true };
      const t = now();
      while (recent.length && t - recent[0] > 60_000) recent.shift();
      if (recent.length >= SPEAKS_PER_MINUTE || waiting >= QUEUE_MAX) return { error: 'Too much to say at once; wait a moment.', status: 429 };
      recent.push(t);
      waiting++;
      const job = chain.then(async () => {
        try {
          if (gone()) return { error: 'Gone.', status: 499 };
          return { wav: await proc.speak(setup, text, v, sp) };
        } catch (err) {
          log.error('Read aloud: Kokoro could not say a piece:', err.message);
          return { error: 'Couldn\'t say that.', status: 500 };
        } finally { waiting--; }
      });
      chain = job;
      return job;
    },
    close: proc.close,
  };
}
