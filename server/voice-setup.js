// `npm start -- voice [--yes] [--mic | --read]`: what Star Quest's voice needs on this computer. For Home's mic
// (--mic): whisper.cpp, ffmpeg and a ggml speech model, so it transcribes here (server/voice.js) instead of the
// browser's dictation. For Read aloud (--read): the Kokoro-82M voice model, so Vega's lines are spoken here
// (server/tts.js) instead of by the browser's voice. Neither flag: both. Ported from Agent 007's server/voice-setup.js
// (`agent007 install --voice`), cut down: the models go in the config dir's models/ folder, where the server looks for
// them on every ask, so there is no .env to write and no restart. Nothing is installed or downloaded unless the person
// ran the command, and each download is confirmed first (--yes accepts the default models). Everything that touches the
// machine goes through ctx, so the tests stub brew, whisper, Kokoro and fetch.

import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { homedir } from 'os';
import { join } from 'path';
import { createInterface } from 'readline/promises';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { MODELS, SETUP_COMMAND, WHISPER_NAMES, cleanTranscript, commandPath, modelsDir, whisperSetup } from './voice.js';
import { KOKORO_FILES, KOKORO_REPO, KOKORO_REVISION, TTS_DEFAULT_VOICE, TTS_MODELS, kokoroModelDir, kokoroPackage, kokoroProcess, kokoroSetup } from './tts.js';

const REPO = 'ggerganov/whisper.cpp';
export const modelUrl = file => `https://huggingface.co/${REPO}/resolve/main/${file}`;
const tilde = p => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);

// 1 s of 16 kHz mono silence: enough to prove whisper loads the model
export function silentWav() {
  const data = Buffer.alloc(32000), h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// The published size and sha256 of a model, or null
async function published(ctx, file) {
  try {
    const res = await ctx.fetch(`https://huggingface.co/api/models/${REPO}/tree/main`);
    const hit = (await res.json()).find(f => f.path === file)?.lfs;
    return hit ? { size: hit.size, sha256: hit.oid } : null;
  } catch { return null; }
}

// Into dest.part, checked, then renamed: a broken download never looks like a model.
// want: { size, sha256? } as published, or null
async function download(ctx, url, dest, want) {
  const part = `${dest}.part`;
  try {
    const res = await ctx.fetch(url);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const total = want?.size || Number(res.headers.get('content-length')) || 0;
    const hash = createHash('sha256');
    let got = 0, shown = -1;
    async function* count(src) {
      for await (const chunk of src) {
        hash.update(chunk); got += chunk.length;
        const pct = total ? Math.floor(got / total * 10) * 10 : -1;
        if (ctx.tty && total > 1e6 && pct !== shown) { shown = pct; ctx.write(`\r  ${pct < 0 ? `${Math.round(got / 1e6)} MB` : `${pct}%`}`); }
        yield chunk;
      }
    }
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    await pipeline(Readable.fromWeb(res.body), count, createWriteStream(part));
    if (ctx.tty && total > 1e6) ctx.write('\n');
    if (total && got !== total) throw new Error(`got ${got} of ${total} bytes`);
    if (want?.sha256 && hash.digest('hex') !== want.sha256) throw new Error('the checksum doesn\'t match the one Hugging Face publishes');
    renameSync(part, dest);
    return want?.sha256 ? 'size and sha256 verified' : want?.size ? 'size verified' : 'size checked (no checksum published to verify)';
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
}

// Step 1: whisper.cpp and ffmpeg (Homebrew on a Mac; instructions elsewhere). The whisper binary's path, or null
async function tools(ctx) {
  const bin = () => {
    const own = (ctx.env.WHISPER_CPP_BIN || '').trim();
    return own ? commandPath(own, ctx.env) : WHISPER_NAMES.map(n => commandPath(n, ctx.env)).find(Boolean) || null;
  };
  const missing = () => [!bin() && 'whisper-cpp', !commandPath('ffmpeg', ctx.env) && 'ffmpeg'].filter(Boolean);
  if (!missing().length) { ctx.log(`✓ whisper.cpp (${tilde(bin())}) and ffmpeg are installed; skipping.`); return bin(); }
  const need = missing();
  if (ctx.platform === 'darwin') {
    if (!commandPath('brew', ctx.env)) {
      ctx.err('! Homebrew isn\'t installed, so whisper.cpp and ffmpeg can\'t be installed here. Install it from https://brew.sh and run this again, or install whisper.cpp and ffmpeg another way (MacPorts, or build whisper.cpp from github.com/ggml-org/whisper.cpp) and set WHISPER_CPP_BIN if its binary isn\'t on PATH.');
      return bin();
    }
    ctx.log(`Installing ${need.join(' and ')} with Homebrew: brew install ${need.join(' ')}`);
    const r = await ctx.run('brew', ['install', ...need], { timeout: 20 * 60_000 });
    if (r.code) ctx.err(`! brew install failed (${(r.stderr || '').trim().split('\n').pop()}). Run it yourself: brew install ${need.join(' ')}`);
  } else {
    if (need.includes('whisper-cpp')) ctx.log(`whisper.cpp isn't on PATH. Build it (nothing is built for you):
  git clone https://github.com/ggml-org/whisper.cpp && cd whisper.cpp
  cmake -B build && cmake --build build -j --config Release
  sudo cp build/bin/whisper-cli /usr/local/bin/   # or set WHISPER_CPP_BIN to it`);
    if (need.includes('ffmpeg')) ctx.log('ffmpeg: sudo apt install ffmpeg   (Debian/Ubuntu)   or   sudo dnf install ffmpeg   (Fedora; needs RPM Fusion)');
  }
  return bin();
}

// Step 2: the model's path once it's on disk, or null
async function model(ctx, dir) {
  const have = MODELS.find(m => existsSync(join(dir, m.file)));
  if (have) { ctx.log(`✓ Model ${tilde(join(dir, have.file))} is already there; skipping the download.`); return join(dir, have.file); }
  let pick = MODELS[0];
  if (!ctx.yes) {
    if (!ctx.tty) { ctx.err(`! Not downloading without a confirmation. Run this in a terminal, or add --yes to take ${pick.file} (${pick.size}).`); return null; }
    const a = (await ctx.ask(`Which speech model?\n${MODELS.map((m, i) => `  ${i + 1}) ${m.file} ${m.size}, ${m.about}`).join('\n')}\n[1]: `)).trim();
    pick = MODELS[Number(a) - 1] || MODELS[0];
    const ok = (await ctx.ask(`Download ${pick.file} (${pick.size}) from ${modelUrl(pick.file)} to ${tilde(dir)}? [Y/n] `)).trim().toLowerCase();
    if (ok.startsWith('n')) { ctx.log('Skipped the download.'); return null; }
  }
  ctx.log(`Downloading ${pick.file} (${pick.size}) from ${modelUrl(pick.file)}`);
  const dest = join(dir, pick.file);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    ctx.log(`✓ Downloaded to ${tilde(dest)}: ${await download(ctx, modelUrl(pick.file), dest, await published(ctx, pick.file))}.`);
    return dest;
  } catch (err) {
    ctx.err(`✗ The download failed: ${err.message}. Nothing was kept; run ${SETUP_COMMAND} again.`);
    return null;
  }
}

// Step 3: say a sentence (macOS) or feed silence to the model, and print what whisper heard
async function verify(ctx, bin, modelPath, dir) {
  const wav = join(dir, 'verify.wav');
  try {
    writeFileSync(wav, silentWav());
    let said = false;
    if (ctx.platform === 'darwin' && commandPath('say', ctx.env)) said = !(await ctx.run('say', ['-o', wav, '--data-format=LEI16@16000', 'Testing one two three.'])).code;
    const r = await ctx.run(bin, ['-m', modelPath, '-f', wav, '-nt', '-np'], { timeout: 120_000 });
    if (r.code) throw new Error((r.stderr || '').trim().split('\n').pop() || `exit ${r.code}`);
    const text = cleanTranscript(r.stdout);
    ctx.log(`✓ whisper.cpp ran the model${said ? ` and heard: "${text}"` : ' (on a silent test clip, so no words expected)'}.`);
    return true;
  } catch (err) {
    ctx.err(`✗ whisper.cpp couldn't run the model: ${err.message}. Check the model file is a complete ggml .bin (delete it and run ${SETUP_COMMAND} again) and that ${bin} runs by itself.`);
    return false;
  } finally { rmSync(wav, { force: true }); }
}

// Home's mic. Resolves 0 when it can transcribe on this computer
export async function setupMic(ctx) {
  ctx.log('Setting up Home\'s mic to transcribe on this computer (whisper.cpp, ffmpeg, a speech model).');
  const bin = await tools(ctx);
  const dir = modelsDir(ctx.configDir);
  const own = (ctx.env.WHISPER_MODEL || '').trim();
  const path = own && existsSync(own) ? (ctx.log(`✓ WHISPER_MODEL is set to ${tilde(own)}; skipping the download.`), own) : await model(ctx, dir);
  if (!path) { ctx.err(`! Not set up yet: no model. Run ${SETUP_COMMAND} again.`); return 1; }
  if (!bin) { ctx.err(`✗ Not working yet: whisper.cpp isn't installed (see above). The model is in place; run ${SETUP_COMMAND} again after installing it.`); return 1; }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!(await verify(ctx, bin, path, dir))) return 1;
  const check = whisperSetup({ configDir: ctx.configDir, env: ctx.env });
  if (check.missing) { ctx.err(`✗ ${check.missing}`); return 1; }
  ctx.log('✓ Done. Home\'s mic now transcribes on this computer: reload Home (no restart needed). Settings says which the mic uses.');
  return 0;
}

// --- Read aloud: Kokoro-82M ---

export const kokoroUrl = file => `https://huggingface.co/${KOKORO_REPO}/resolve/${KOKORO_REVISION}/${file}`;

// Each file's published size (and sha256 for the large ones), at the pinned revision, by path; {} when it can't be read
async function kokoroPublished(ctx) {
  const out = {};
  for (const sub of ['', '/onnx']) {
    try {
      const res = await ctx.fetch(`https://huggingface.co/api/models/${KOKORO_REPO}/tree/${KOKORO_REVISION}${sub}`);
      for (const f of await res.json()) if (f.type !== 'directory') out[f.path] = { size: f.lfs?.size ?? f.size, sha256: f.lfs?.oid };
    } catch {}
  }
  return out;
}

// The model's folder once its files are on disk, or null
async function kokoroModel(ctx) {
  const dir = kokoroModelDir(ctx.configDir);
  const have = TTS_MODELS.find(m => existsSync(join(dir, m.file)));
  if (have && KOKORO_FILES.every(f => existsSync(join(dir, f)))) { ctx.log(`✓ Kokoro's ${have.dtype} model is already in ${tilde(dir)}; skipping the download.`); return have; }
  let pick = have || TTS_MODELS[0];
  if (!ctx.yes && !have) {
    if (!ctx.tty) { ctx.err(`! Not downloading Kokoro without a confirmation. Run this in a terminal, or add --yes to take the ${pick.dtype} model (${pick.size}).`); return null; }
    const a = (await ctx.ask(`Which Kokoro voice model, for Read aloud?\n${TTS_MODELS.map((m, i) => `  ${i + 1}) ${m.dtype} ${m.size}, ${m.about}`).join('\n')}\n[1]: `)).trim();
    pick = TTS_MODELS[Number(a) - 1] || TTS_MODELS[0];
    const ok = (await ctx.ask(`Download Kokoro-82M (${pick.dtype}, ${pick.size}, Apache 2.0) from https://huggingface.co/${KOKORO_REPO} to ${tilde(dir)}? [Y/n] `)).trim().toLowerCase();
    if (ok.startsWith('n')) { ctx.log('Skipped the Kokoro download.'); return null; }
  }
  ctx.log(`Downloading Kokoro-82M (${pick.dtype}, ${pick.size}) from https://huggingface.co/${KOKORO_REPO}`);
  const want = await kokoroPublished(ctx);
  try {
    let how = '';
    for (const f of [...KOKORO_FILES.filter(f => !existsSync(join(dir, f))), pick.file]) {
      if (!want[f]) throw new Error(`Hugging Face doesn't list ${f} (couldn't read the file list?)`);
      how = await download(ctx, kokoroUrl(f), join(dir, f), want[f]);
    }
    ctx.log(`✓ Downloaded to ${tilde(dir)}: ${how}.`);
    return pick;
  } catch (err) {
    ctx.err(`✗ The Kokoro download failed: ${err.message}. Nothing broken was kept; run ${SETUP_COMMAND} again.`);
    return null;
  }
}

// Read aloud. Resolves 0 when Vega's lines can be spoken on this computer
export async function setupRead(ctx) {
  ctx.log('Setting up Read aloud to speak on this computer (Kokoro-82M).');
  if (!ctx.pkg) { ctx.err(`✗ The kokoro-js package isn't installed: run \`npm install\` in Star Quest's folder, then ${SETUP_COMMAND} again.`); return 1; }
  if (!(await kokoroModel(ctx))) { ctx.err(`! Read aloud not set up yet: no Kokoro model. Run ${SETUP_COMMAND} again.`); return 1; }
  const setup = kokoroSetup({ configDir: ctx.configDir, pkg: ctx.pkg });
  if (setup.missing) { ctx.err(`✗ ${setup.missing}`); return 1; }
  try {
    const r = await ctx.speakTest(setup, 'Testing one, two, three. This is how Read aloud will sound.');
    ctx.log(`✓ Kokoro ran the model: ${r.seconds.toFixed(1)} s of speech in ${(r.ms / 1000).toFixed(1)} s (loaded in ${(r.loadMs / 1000).toFixed(1)} s).`);
  } catch (err) {
    ctx.err(`✗ Kokoro couldn't run the model: ${err.message}. Delete ${tilde(kokoroModelDir(ctx.configDir))} and run ${SETUP_COMMAND} again.`);
    return 1;
  }
  ctx.log('✓ Done. Read aloud now speaks on this computer: reload Home (no restart needed). Settings → Read aloud picks the voice.');
  return 0;
}

// ctx: { configDir, platform, env, run(cmd, args, opts) -> { code, stdout, stderr }, fetch, tty, yes, ask(q), log, err,
// write, pkg (kokoro-js's path or null), speakTest(setup, text) -> { loadMs, ms, seconds }, only: 'mic' | 'read' }.
// Resolves 0 when everything asked for works on this computer
export async function setupVoice(ctx) {
  let code = 0;
  if (ctx.only !== 'read') code = Math.max(code, await setupMic(ctx));
  if (ctx.only !== 'mic') {
    if (ctx.only !== 'read') ctx.log('');
    code = Math.max(code, await setupRead(ctx));
  }
  return code;
}

// Kokoro, for real, in its child (server/tts-worker.js), once: how long it took to load and to say text
async function speakTest(setup, text) {
  const proc = kokoroProcess({ idleMs: 60_000, log: { error: () => {} } });
  try {
    let t = Date.now();
    await proc.warm(setup);
    const loadMs = Date.now() - t;
    t = Date.now();
    const wav = await proc.speak(setup, text, TTS_DEFAULT_VOICE);
    return { loadMs, ms: Date.now() - t, seconds: (wav.length - 44) / 2 / 24000 };
  } finally { proc.close(); }
}

// The real machine: spawn, fetch, the terminal
export function defaultCtx({ configDir, yes = false, only = null }) {
  const tty = !!(process.stdin.isTTY && process.stdout.isTTY);
  return {
    configDir, yes, only, tty, platform: process.platform, env: process.env, fetch: globalThis.fetch, pkg: kokoroPackage(), speakTest,
    log: s => console.log(s), err: s => console.error(s), write: s => process.stdout.write(s),
    async ask(q) { const rl = createInterface({ input: process.stdin, output: process.stdout }); try { return await rl.question(q); } finally { rl.close(); } },
    run: (cmd, args, { timeout } = {}) => new Promise(ok => {
      let stdout = '', stderr = '';
      const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout });
      child.stdout.on('data', d => { stdout += d; process.stdout.write(cmd === 'brew' ? d : ''); });
      child.stderr.on('data', d => { stderr += d; });
      child.on('error', e => ok({ code: 1, stdout, stderr: e.message }));
      child.on('close', code => ok({ code: code ?? 1, stdout, stderr }));
    }),
  };
}

export async function main(args, { configDir }) {
  const flags = new Set(['--yes', '-y', '--mic', '--read']);
  if (args.some(a => !flags.has(a)) || (args.includes('--mic') && args.includes('--read'))) {
    console.error(`Usage: ${SETUP_COMMAND} [--yes] [--mic | --read]
  --yes   download the default models (${MODELS[0].file}, Kokoro ${TTS_MODELS[0].dtype}) without asking
  --mic   only Home's mic (whisper.cpp)      --read   only Read aloud (Kokoro)`);
    return 2;
  }
  const only = args.includes('--mic') ? 'mic' : args.includes('--read') ? 'read' : null;
  return setupVoice(defaultCtx({ configDir, yes: args.includes('--yes') || args.includes('-y'), only }));
}
