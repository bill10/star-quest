// A fake Kokoro child for the tests, forked by server/tts.js in place of server/tts-worker.js: it answers the same
// messages with a short tone (FAKE_TTS_MS of 24 kHz audio per piece, 200 by default) instead of loading a model.
// No model, no network. A piece's text steers it: "FAIL" answers an error, "CRASH" exits, "SLOW" waits 300 ms first.
// While the file FAKE_TTS_BAD_LOAD names exists, loading fails (a broken model).
// Each piece said is appended to FAKE_TTS_LOG (when set) as "<voice> <text>", and each load as "LOAD <dtype>".
import { appendFileSync, existsSync } from 'fs';
import { wavFromFloat } from '../server/tts.js';

const log = line => { if (process.env.FAKE_TTS_LOG) appendFileSync(process.env.FAKE_TTS_LOG, `${line}\n`); };
const ms = Number(process.env.FAKE_TTS_MS) || 200;

process.on('message', async m => {
  if (m.type === 'load') {
    if (process.env.FAKE_TTS_BAD_LOAD && existsSync(process.env.FAKE_TTS_BAD_LOAD)) return process.send({ id: m.id, error: 'Protobuf parsing failed' });
    log(`LOAD ${m.dtype}`);
    return process.send({ id: m.id, ms: 1 });
  }
  if (/CRASH/.test(m.text)) process.exit(3);
  if (/SLOW/.test(m.text)) await new Promise(r => setTimeout(r, 300));
  if (/FAIL/.test(m.text)) return process.send({ id: m.id, error: 'the fake was told to fail' });
  log(`${m.voice} ${m.text}`);
  if (process.env.FAKE_TTS_SPEEDS) appendFileSync(process.env.FAKE_TTS_SPEEDS, `${m.speed}\n`);
  const n = Math.round(24000 * ms / 1000), samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = 0.1 * Math.sin(i / 10);
  process.send({ id: m.id, wav: wavFromFloat(samples, 24000) });
});
process.on('disconnect', () => process.exit(0));
