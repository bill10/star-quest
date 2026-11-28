// Home's mic on this computer (server/voice.js, server/voice-setup.js, the routes in server/index.js): the setup check,
// one utterance transcribed through POST /api/voice/utterance, and `npm start -- voice`. A fake whisper-cli and ffmpeg
// (shell scripts on a PATH of their own) and a placeholder model in a throwaway config dir: never the real whisper.cpp,
// brew, Hugging Face, ~/.star-quest or port 7077's server.
// protects: the mic using whisper only when whisper.cpp, a model and ffmpeg are all there (and saying which is missing);
//   an utterance reaching whisper with the model and coming back as plain words; the endpoint's gates (cookie, own
//   Origin, the header, WAV only, the size cap); the setup command installing what's missing, confirming the download,
//   verifying the model and putting it where the server looks
// fails_when: a page on another site can make this machine transcribe, a non-WAV body or a huge one reaches ffmpeg,
//   [BLANK_AUDIO] lands in the box, the mic claims whisper with no model, or the setup downloads without a yes
// seam=voice: { env } on startServer (PATH with the fakes), setupVoice's ctx; no_claim=real whisper.cpp accuracy, brew itself
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { request } from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { whisperSetup, voiceState, cleanTranscript, isWav, createVoice, MAX_UTTERANCE_BYTES, SETUP_COMMAND } from '../server/voice.js';
import { setupVoice, silentWav, modelUrl } from '../server/voice-setup.js';
import { chooseEngine, encodeWav, TITLE_ON, TITLE_WHISPER, TITLE_UNSUPPORTED, TITLE_INSECURE } from '../public/voice.js';
import { NO_SKILLS } from './demo.js';

// A config dir, and a bin dir holding the fakes asked for. The fake whisper logs its args and prints the WAV's size
// between the markers whisper puts around silence; the fake ffmpeg copies its input to its output
function scratch({ whisper = true, ffmpeg = true, model = true, says = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-voice-')), bin = join(dir, 'bin');
  mkdirSync(bin);
  const script = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  if (whisper) script('whisper-cli', `echo "$@" >> "${join(dir, 'whisper.log')}"
while [ "$1" != -f ]; do shift; done
size=$(wc -c < "$2" | tr -d ' ')
echo "[BLANK_AUDIO]"
echo "  ${says || 'heard $size bytes'}  "
echo "(wind blowing)"`);
  if (ffmpeg) script('ffmpeg', 'for a; do last=$a; done\nwhile [ "$1" != -i ]; do shift; done\ncp "$2" "$last"');
  if (model) { mkdirSync(join(dir, 'models')); writeFileSync(join(dir, 'models', 'ggml-base.en.bin'), 'model'); }
  const env = { PATH: `${bin}:/usr/bin:/bin` };
  return { dir, bin, env, log: () => (existsSync(join(dir, 'whisper.log')) ? readFileSync(join(dir, 'whisper.log'), 'utf8') : ''), done: () => rmSync(dir, { recursive: true, force: true }) };
}

const call = (port, method, path, headers = {}, body = null) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, method, path, headers }, res => {
    let data = '';
    res.on('data', d => { data += d; });
    res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch {} resolve({ status: res.statusCode, json, body: data }); });
  });
  req.on('error', reject);
  req.end(body);
});
const wav = (samples = 1600) => Buffer.from(encodeWav(new Float32Array(samples).fill(0.1)));

test('the setup check: whisper.cpp, a model and ffmpeg, each said when missing', () => {
  const s = scratch();
  try {
    const ok = whisperSetup({ configDir: s.dir, env: s.env });
    assert.equal(ok.bin, join(s.bin, 'whisper-cli'));
    assert.equal(ok.model, join(s.dir, 'models', 'ggml-base.en.bin'), 'found in the config dir\'s models/');
    assert.deepEqual(voiceState({ configDir: s.dir, env: s.env }), { stt: 'whisper', model: 'ggml-base.en.bin', command: SETUP_COMMAND });

    assert.match(whisperSetup({ configDir: s.dir, env: { PATH: '/usr/bin:/bin' } }).missing, /whisper\.cpp isn't installed: run `npm start -- voice`/);
    assert.match(whisperSetup({ configDir: join(s.dir, 'nowhere'), env: s.env }).missing, /No whisper\.cpp model yet/);
    assert.match(whisperSetup({ configDir: s.dir, env: { ...s.env, WHISPER_MODEL: '/no/such.bin' } }).missing, /WHISPER_MODEL \(\/no\/such\.bin\) isn't there/);
    assert.match(whisperSetup({ configDir: s.dir, env: { ...s.env, WHISPER_CPP_BIN: '/no/whisper' } }).missing, /WHISPER_CPP_BIN/);
    writeFileSync(join(s.dir, 'own.bin'), 'm');
    assert.equal(whisperSetup({ configDir: join(s.dir, 'nowhere'), env: { ...s.env, WHISPER_MODEL: join(s.dir, 'own.bin') } }).model, join(s.dir, 'own.bin'));
    const state = voiceState({ configDir: s.dir, env: { PATH: '/nonexistent' } });
    assert.equal(state.stt, null);
    assert.equal(state.command, SETUP_COMMAND);
  } finally { s.done(); }
  const noFfmpeg = scratch({ ffmpeg: false });
  try {
    // /usr/bin may have a real ffmpeg on some machines: only the fakes' dir on PATH here
    assert.match(whisperSetup({ configDir: noFfmpeg.dir, env: { PATH: noFfmpeg.bin } }).missing, /ffmpeg isn't installed/);
  } finally { noFfmpeg.done(); }
});

test('transcripts: markers out, one line; WAV only', () => {
  assert.equal(cleanTranscript('[BLANK_AUDIO]\n  hello there \n(music)\n world\n'), 'hello there world');
  assert.equal(cleanTranscript('[BLANK_AUDIO]'), '');
  assert.equal(isWav(wav()), true);
  assert.equal(isWav(Buffer.from('OggS'.padEnd(100, 'x'))), false);
  const w = wav(3);
  assert.equal(w.length, 44 + 6);
  assert.equal(w.readUInt32LE(24), 16000, '16 kHz');
  assert.equal(w.readUInt16LE(22), 1, 'mono');
});

test('POST /api/voice/utterance: whisper on this computer, behind the cookie, the page\'s Origin and the header', async () => {
  const s = scratch();
  const app = await startServer({ skills: NO_SKILLS, configDir: s.dir, port: 0, billion: false, voice: { env: s.env } });
  const own = { Cookie: app.cookie, Origin: `http://127.0.0.1:${app.port}`, 'X-Star-Quest-Voice': '1', 'Content-Type': 'audio/wav' };
  try {
    assert.equal((await call(app.port, 'GET', '/api/voice')).status, 401, 'no cookie, nothing');
    const st = await call(app.port, 'GET', '/api/voice', { Cookie: app.cookie });
    assert.equal(st.json.stt, 'whisper');
    assert.equal(st.json.model, 'ggml-base.en.bin');
    assert.equal(st.json.command, 'npm start -- voice');
    // The page's voice detector comes from this server, behind the cookie too; nothing else from the package
    const bundle = await call(app.port, 'GET', '/vendor/vad/bundle.min.js', { Cookie: app.cookie });
    assert.equal(bundle.status, 200);
    assert.match(bundle.body, /MicVAD/);
    assert.equal((await call(app.port, 'GET', '/vendor/ort/ort-wasm-simd-threaded.wasm', { Cookie: app.cookie })).status, 200);
    assert.equal((await call(app.port, 'GET', '/vendor/vad/bundle.min.js')).status, 401);
    assert.equal((await call(app.port, 'GET', '/vendor/vad/package.json', { Cookie: app.cookie })).status, 404);

    const audio = wav(1600);
    const r = await call(app.port, 'POST', '/api/voice/utterance', own, audio);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { text: `heard ${audio.length} bytes` }, 'the words, without [BLANK_AUDIO] or (wind blowing)');
    assert.match(s.log(), new RegExp(`-m ${join(s.dir, 'models', 'ggml-base.en.bin')} -f \\S+utterance\\.wav -nt -np`));

    // The gates: each refused before whisper runs
    const runs = s.log().split('\n').filter(Boolean).length;
    assert.equal((await call(app.port, 'POST', '/api/voice/utterance', { ...own, Cookie: '' }, audio)).status, 401, 'no cookie');
    assert.equal((await call(app.port, 'POST', '/api/voice/utterance', { ...own, Origin: 'https://evil.example' }, audio)).status, 403, 'another site');
    const { Origin, ...noOrigin } = own;
    assert.equal((await call(app.port, 'POST', '/api/voice/utterance', noOrigin, audio)).status, 403, 'no Origin');
    const { 'X-Star-Quest-Voice': _, ...noHeader } = own;
    assert.equal((await call(app.port, 'POST', '/api/voice/utterance', noHeader, audio)).status, 403, 'a form can\'t send the header');
    assert.equal((await call(app.port, 'POST', '/api/voice/utterance', { ...own, 'Content-Type': 'text/plain' }, 'hello')).status, 400, 'not audio/wav');
    const notWav = await call(app.port, 'POST', '/api/voice/utterance', own, Buffer.from('OggS'.padEnd(200, 'x')));
    assert.equal(notWav.status, 400);
    assert.match(notWav.json.error, /isn't WAV/);
    assert.equal((await call(app.port, 'POST', '/api/voice/utterance', own, Buffer.alloc(0))).status, 400, 'empty');
    const big = await call(app.port, 'POST', '/api/voice/utterance', own, Buffer.alloc(MAX_UTTERANCE_BYTES + 1));
    assert.equal(big.status, 413);
    assert.match(big.json.error, /5 minutes/);
    assert.equal(s.log().split('\n').filter(Boolean).length, runs, 'whisper ran for none of them');
  } finally { await app.close(); s.done(); }
});

test('no whisper: /api/voice says what\'s missing, and an utterance gets noWhisper', async () => {
  const s = scratch({ model: false });
  const app = await startServer({ skills: NO_SKILLS, configDir: s.dir, port: 0, billion: false, voice: { env: s.env } });
  try {
    const st = await call(app.port, 'GET', '/api/voice', { Cookie: app.cookie });
    assert.equal(st.json.stt, null);
    assert.match(st.json.missing, /No whisper\.cpp model yet/);
    const r = await call(app.port, 'POST', '/api/voice/utterance', { Cookie: app.cookie, Origin: `http://127.0.0.1:${app.port}`, 'X-Star-Quest-Voice': '1', 'Content-Type': 'audio/wav' }, wav());
    assert.equal(r.status, 503);
    assert.equal(r.json.noWhisper, true);
    // Set up while it runs: the next ask sees it, no restart
    mkdirSync(join(s.dir, 'models'));
    writeFileSync(join(s.dir, 'models', 'ggml-small.bin'), 'model');
    assert.equal((await call(app.port, 'GET', '/api/voice', { Cookie: app.cookie })).json.stt, 'whisper');
  } finally { await app.close(); s.done(); }
});

test('the transcriber: one at a time, in order, a per-minute cap; a failing whisper says so', async () => {
  const s = scratch();
  try {
    let t = 0;
    const v = createVoice({ configDir: s.dir, env: s.env, now: () => t });
    const results = await Promise.all([wav(100), wav(200), wav(300)].map(a => v.utterance(a)));
    assert.deepEqual(results.map(r => r.text), ['heard 244 bytes', 'heard 444 bytes', 'heard 644 bytes']);
    let capped = null;
    for (let i = 0; i < 40 && !capped; i++) { const r = await v.utterance(wav(10)); if (r.status === 429) capped = r; }
    assert.ok(capped, 'capped within a minute');
    t += 61_000;
    assert.equal((await v.utterance(wav(10))).status, undefined, 'a minute later it transcribes again');
    writeFileSync(join(s.bin, 'whisper-cli'), '#!/bin/sh\necho broken >&2\nexit 3\n');
    const bad = await v.utterance(wav(10));
    assert.equal(bad.status, 500);
    assert.match(bad.error, /Couldn't transcribe that/);
  } finally { s.done(); }
});

test('the mic\'s engine: whisper when the server has it, else the browser\'s, else none and why', () => {
  const whisper = { stt: 'whisper' }, none = { stt: null, missing: 'x' };
  assert.deepEqual(chooseEngine({ server: whisper, browser: true, secure: true, media: true }), { engine: 'whisper', title: TITLE_WHISPER });
  assert.deepEqual(chooseEngine({ server: whisper, browser: false, secure: true, media: true }), { engine: 'whisper', title: TITLE_WHISPER }, 'Firefox dictates through whisper');
  assert.deepEqual(chooseEngine({ server: none, browser: true, secure: true, media: true }), { engine: 'browser', title: TITLE_ON });
  assert.deepEqual(chooseEngine({ server: null, browser: true, secure: true, media: true }), { engine: 'browser', title: TITLE_ON }, 'the server couldn\'t be asked');
  assert.deepEqual(chooseEngine({ server: whisper, browser: true, secure: true, media: false }), { engine: 'browser', title: TITLE_ON }, 'no getUserMedia, no voice detector');
  assert.deepEqual(chooseEngine({ server: none, browser: false, secure: true, media: true }), { engine: null, title: TITLE_UNSUPPORTED });
  assert.match(TITLE_UNSUPPORTED, /npm start -- voice/);
  assert.deepEqual(chooseEngine({ server: whisper, browser: true, secure: false, media: true }), { engine: null, title: TITLE_INSECURE });
});

// setupVoice's ctx, recording what it ran and said. fetch serves the model list and the model's bytes
function ctxFor(s, { yes = true, tty = false, answers = [], platform = 'darwin', model = Buffer.from('a ggml model'), brewInstalls = true } = {}) {
  const ran = [], out = [];
  const ctx = {
    configDir: s.dir, platform, env: s.env, yes, tty, ran, out, only: 'mic', // Read aloud's half: test/tts.test.js
    log: l => out.push(l), err: l => out.push(l), write: () => {},
    ask: async q => { out.push(q); return answers.shift() ?? ''; },
    run: async (cmd, args) => {
      ran.push([cmd, ...args].join(' '));
      if (cmd === 'brew' && brewInstalls) {
        for (const a of args.slice(1)) {
          const name = a === 'whisper-cpp' ? 'whisper-cli' : a;
          writeFileSync(join(s.bin, name), name === 'whisper-cli' ? '#!/bin/sh\necho "[BLANK_AUDIO]"\n' : '#!/bin/sh\n');
          chmodSync(join(s.bin, name), 0o755);
        }
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd.endsWith('whisper-cli')) return { code: 0, stdout: '[BLANK_AUDIO]\n Testing one, two, three.\n', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    },
    fetch: async url => {
      ran.push(`fetch ${url}`);
      if (url.includes('/api/models/')) {
        const { createHash } = await import('crypto');
        return { ok: true, json: async () => [{ path: 'ggml-base.en.bin', lfs: { size: model.length, oid: createHash('sha256').update(model).digest('hex') } }] };
      }
      return new Response(model, { status: 200, headers: { 'content-length': String(model.length) } });
    },
  };
  return ctx;
}

test('`npm start -- voice`: brew for what\'s missing, the model into models/ (confirmed, checked), then a test run', async () => {
  const s = scratch({ whisper: false, ffmpeg: false, model: false });
  s.env.PATH = `${s.bin}`; // nothing else: brew is a fake too
  writeFileSync(join(s.bin, 'brew'), '#!/bin/sh\n'); chmodSync(join(s.bin, 'brew'), 0o755);
  try {
    // No terminal and no --yes: nothing downloaded
    const shy = ctxFor(s, { yes: false, tty: false });
    assert.equal(await setupVoice(shy), 1);
    assert.ok(shy.ran.includes('brew install whisper-cpp ffmpeg'), 'brew installs both');
    assert.ok(!shy.ran.some(r => r.startsWith('fetch')), 'no download without a yes');
    assert.match(shy.out.join('\n'), /add --yes/);

    // In a terminal, "n" to the download: nothing either
    const no = ctxFor(s, { yes: false, tty: true, answers: ['1', 'n'] });
    assert.equal(await setupVoice(no), 1);
    assert.ok(!no.ran.some(r => r.includes('resolve/main')));

    // --yes: the default model, checked against the published sha256, into the config dir's models/
    const go = ctxFor(s);
    assert.equal(await setupVoice(go), 0);
    assert.ok(go.ran.includes(`fetch ${modelUrl('ggml-base.en.bin')}`));
    assert.equal(readFileSync(join(s.dir, 'models', 'ggml-base.en.bin'), 'utf8'), 'a ggml model');
    assert.ok(!go.ran.some(r => r.startsWith('brew')), 'installed already: brew not run again');
    assert.ok(go.ran.some(r => /whisper-cli -m \S+ggml-base\.en\.bin -f \S+verify\.wav -nt -np/.test(r)), 'the model is test-run');
    assert.match(go.out.join('\n'), /reload Home/);
    assert.equal(whisperSetup({ configDir: s.dir, env: s.env }).model, join(s.dir, 'models', 'ggml-base.en.bin'), 'where the server looks');

    // Again: everything there, nothing downloaded
    const again = ctxFor(s);
    assert.equal(await setupVoice(again), 0);
    assert.ok(!again.ran.some(r => r.startsWith('fetch')));
  } finally { s.done(); }
});

test('`npm start -- voice`: a download that doesn\'t match its checksum is not kept', async () => {
  const s = scratch({ model: false });
  try {
    const ctx = ctxFor(s);
    const real = ctx.fetch;
    ctx.fetch = async url => (url.includes('/api/models/') ? real(url) : new Response(Buffer.from('a ggml modeX'), { status: 200 }));
    assert.equal(await setupVoice(ctx), 1);
    assert.match(ctx.out.join('\n'), /checksum doesn't match/);
    assert.equal(existsSync(join(s.dir, 'models', 'ggml-base.en.bin')), false);
    assert.equal(existsSync(join(s.dir, 'models', 'ggml-base.en.bin.part')), false);
    assert.equal(silentWav().length, 44 + 32000);
  } finally { s.done(); }
});
