// Home's mic, transcribed on this computer: whisper.cpp on one utterance at a time (public/voice.js uploads each
// stretch of speech its voice detector hears). Ported from Agent 007's server/voice.js (whisperSetup, transcribe) and
// server/talk.js (talkSetup's stt, voiceSegment's limits), cut down: no Telegram, no speech out, no .env. The model is
// found in the config dir's models/ folder, where `npm start -- voice` (server/voice-setup.js) puts it, or WHISPER_MODEL;
// whisper.cpp and ffmpeg on PATH (or WHISPER_CPP_BIN). Checked on every ask, so a setup takes effect without a restart.
// Every tool is spawned with an args array, the audio goes in through a file, and the temp dir is removed whatever happens.

import { spawn } from 'child_process';
import { accessSync, constants, existsSync, statSync } from 'fs';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { delimiter, join, resolve } from 'path';
import { cliCommand } from './install.js';

export const SETUP_COMMAND = cliCommand('voice');
export const WHISPER_NAMES = ['whisper-cli', 'whisper-cpp'];
// The models `npm start -- voice` offers, the first the default; the first one present in models/ is used
export const MODELS = [
  { file: 'ggml-base.en.bin', size: '~150 MB', about: 'English' },
  { file: 'ggml-small.bin', size: '~500 MB', about: 'multilingual, more accurate' },
];
// One utterance: up to 5 minutes of 16 kHz mono 16-bit WAV (the page's voice detector sends that), as Agent 007's
export const MAX_UTTERANCE_SECONDS = 5 * 60;
export const MAX_UTTERANCE_BYTES = MAX_UTTERANCE_SECONDS * 16000 * 2 + 44;
export const UTTERANCES_PER_MINUTE = 40;
const QUEUE_MAX = 4; // utterances waiting for whisper at once: one machine, one whisper at a time
const TOOL_TIMEOUT_MS = 2 * 60 * 1000;

export const modelsDir = configDir => join(configDir, 'models');

// Where `file` would launch from (a path, or a name on PATH), or null
export function commandPath(file, env = process.env) {
  if (!file) return null;
  const ok = p => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } };
  if (file.includes('/')) return ok(resolve(file)) ? resolve(file) : null;
  for (const dir of (env.PATH || '').split(delimiter).filter(Boolean)) if (ok(join(dir, file))) return join(dir, file);
  return null;
}

// { bin, model } when whisper.cpp, a model and ffmpeg are all here, else { missing: one line on what and how }
export function whisperSetup({ configDir, env = process.env }) {
  const wanted = (env.WHISPER_CPP_BIN || '').trim();
  const bin = wanted ? commandPath(wanted, env) : WHISPER_NAMES.map(n => commandPath(n, env)).find(Boolean);
  const own = (env.WHISPER_MODEL || '').trim();
  const model = own || MODELS.map(m => join(modelsDir(configDir), m.file)).find(p => existsSync(p));
  const how = `run \`${SETUP_COMMAND}\` on the computer running Star Quest`;
  if (!bin) return { missing: wanted ? `WHISPER_CPP_BIN (${wanted}) isn't a program that runs; ${how}.` : `whisper.cpp isn't installed: ${how}.` };
  if (!model || !existsSync(model)) return { missing: own ? `WHISPER_MODEL (${own}) isn't there; ${how}.` : `No whisper.cpp model yet: ${how}.` };
  if (!commandPath('ffmpeg', env)) return { missing: `ffmpeg isn't installed: ${how}.` };
  return { bin, model };
}

// What the page's mic can use: { stt: 'whisper', model } or { stt: null, missing }, and the setup command
export function voiceState(opts) {
  const s = whisperSetup(opts);
  return s.missing ? { stt: null, missing: s.missing, command: SETUP_COMMAND } : { stt: 'whisper', model: s.model.split('/').pop(), command: SETUP_COMMAND };
}

// Runs one tool; resolves with its stdout, rejects with a short reason
function run(cmd, args, env) {
  return new Promise((ok, fail) => {
    let out = '', err = '';
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: TOOL_TIMEOUT_MS, env });
    child.stdout.setEncoding('utf8'); // a character split across reads stays whole
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => fail(new Error(`${cmd}: ${e.message}`)));
    child.on('close', code => (code === 0 ? ok(out) : fail(new Error(`${cmd} exited ${code}: ${err.trim().split('\n').pop() || ''}`))));
  });
}

// Markers like [BLANK_AUDIO] or (music) are not words; the rest on one line
export const cleanTranscript = out => String(out).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();

// Audio bytes (any format ffmpeg reads) -> the words heard
export async function transcribe(audio, { bin, model }, env = process.env) {
  const dir = await mkdtemp(join(tmpdir(), 'star-quest-voice-'));
  try {
    const input = join(dir, 'in.wav'), wav = join(dir, 'utterance.wav');
    await writeFile(input, audio);
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', input, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], env);
    return cleanTranscript(await run(bin, ['-m', model, '-f', wav, '-nt', '-np'], env));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

// A RIFF WAVE file's header, not just any bytes
export const isWav = b => Buffer.isBuffer(b) && b.length > 44 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE';

// The transcriber: one utterance at a time, a few waiting at most, a per-minute cap.
// opts: { configDir, env, now } (env: a PATH with a fake whisper in the tests). utterance(bytes) never rejects:
// { text } or { error, status, noWhisper? }
export function createVoice({ configDir, env = process.env, now = Date.now }) {
  let chain = Promise.resolve(), waiting = 0;
  const recent = [];
  return {
    state: () => voiceState({ configDir, env }),
    async utterance(audio) {
      if (!Buffer.isBuffer(audio) || !audio.length) return { error: 'No audio arrived.', status: 400 };
      if (audio.length > MAX_UTTERANCE_BYTES) return { error: `An utterance can be up to ${MAX_UTTERANCE_SECONDS / 60} minutes.`, status: 413 };
      if (!isWav(audio)) return { error: 'That isn\'t WAV audio.', status: 400 };
      const setup = whisperSetup({ configDir, env });
      if (setup.missing) return { error: setup.missing, status: 503, noWhisper: true };
      const t = now();
      while (recent.length && t - recent[0] > 60_000) recent.shift();
      if (recent.length >= UTTERANCES_PER_MINUTE || waiting >= QUEUE_MAX) return { error: 'Too many utterances at once; wait a moment.', status: 429 };
      recent.push(t);
      waiting++;
      const job = chain.then(async () => {
        try { return { text: await transcribe(audio, setup, env) }; } catch (err) {
          console.error('Voice: could not transcribe an utterance:', err.message);
          return { error: 'Couldn\'t transcribe that; say it again.', status: 500 };
        } finally { waiting--; }
      });
      chain = job;
      return job;
    },
  };
}
