// The child that holds Kokoro for server/tts.js: forked with an IPC channel, it loads the model from the config dir's
// models/kokoro/ (never the network: remote models are off, and kokoro-js reads its voices from its own package), says
// one warm-up line so the first real one is quick, then answers { type: 'speak', text, voice } with a 16-bit WAV.
// Messages: { id, type: 'load', root, dtype } -> { id, ms }; { id, type: 'speak', text, voice, speed } -> { id, wav };
// either -> { id, error } on a failure.

import { createRequire } from 'module';
import { KOKORO_REPO, wavFromFloat } from './tts.js';

const require = createRequire(import.meta.url);
let tts = null;

async function load({ root, dtype }) {
  // Both as CommonJS, from kokoro-js's own place, so they are one transformers.js (and its env is the one kokoro uses)
  const pkg = require.resolve('kokoro-js');
  const { KokoroTTS } = require(pkg);
  const { env } = createRequire(pkg)('@huggingface/transformers');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = root.endsWith('/') ? root : `${root}/`;
  const t = performance.now();
  tts = await KokoroTTS.from_pretrained(KOKORO_REPO, { dtype, device: 'cpu' });
  await tts.generate('Ready.', { voice: 'af_heart' });
  return Math.round(performance.now() - t);
}

process.on('message', async m => {
  try {
    if (m.type === 'load') return process.send({ id: m.id, ms: await load(m) });
    if (m.type === 'speak') {
      if (!tts) throw new Error('not loaded');
      const audio = await tts.generate(m.text, { voice: m.voice, speed: m.speed || 1 });
      return process.send({ id: m.id, wav: wavFromFloat(audio.audio, audio.sampling_rate) });
    }
    throw new Error(`unknown message ${m.type}`);
  } catch (err) {
    process.send({ id: m.id, error: String(err?.message || err).slice(0, 300) });
  }
});
process.on('disconnect', () => process.exit(0));
