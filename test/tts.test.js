// Read aloud spoken on this computer (server/tts.js, server/tts-worker.js, the routes in server/index.js, the Kokoro half
// of server/voice-setup.js): the setup check, one piece said through POST /api/voice/speak, and `npm start -- voice --read`.
// A fake Kokoro child (test/fake-tts.js) and placeholder model files in a throwaway config dir: never the real model,
// Hugging Face, ~/.star-quest or port 7077's server.
// protects: Read using Kokoro only when kokoro-js and a model are there (and saying what's missing); a piece reaching
//   Kokoro with its voice and coming back as WAV; the endpoint's gates (cookie, own Origin, the header, the voice list,
//   the size cap, the rate cap); one piece at a time; a failing or crashed Kokoro saying so and coming back; Kokoro
//   loaded when a page asks and given back when idle; the setup confirming the download, checking it, test-running it
// fails_when: a page on another site can make this machine talk, any string reaches Kokoro as a voice, a crash takes the
//   server down or leaves Read failing for good, the setup downloads without a yes or keeps a file that doesn't match
// seam=tts: { worker, env, idleMs, pkg } on startServer, setupVoice's ctx (fetch, pkg, speakTest); no_claim=Kokoro's sound
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { request } from 'http';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import { kokoroSetup, ttsState, createTts, wavFromFloat, kokoroModelDir, kokoroPackage, KOKORO_FILES, TTS_VOICES, MAX_SPEAK_CHARS, SPEAKS_PER_MINUTE } from '../server/tts.js';
import { setupVoice, kokoroUrl } from '../server/voice-setup.js';
import { NO_SKILLS } from './demo.js';

const FAKE = join(dirname(fileURLToPath(import.meta.url)), 'fake-tts.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A config dir, with Kokoro's files in models/kokoro/ when asked (placeholders: the fake never reads them)
function scratch({ model = 'onnx/model.onnx' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-tts-'));
  if (model) {
    const m = kokoroModelDir(dir);
    for (const f of [...KOKORO_FILES, model]) { mkdirSync(dirname(join(m, f)), { recursive: true }); writeFileSync(join(m, f), 'x'); }
  }
  const log = join(dir, 'tts.log');
  return { dir, log, env: { ...process.env, FAKE_TTS_LOG: log, FAKE_TTS_MS: '50', FAKE_TTS_SPEEDS: join(dir, 'speeds.log') }, said: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []), done: () => rmSync(dir, { recursive: true, force: true }) };
}

const call = (port, method, path, headers = {}, body = null) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, method, path, headers }, res => {
    const parts = [];
    res.on('data', d => parts.push(d));
    res.on('end', () => { const buf = Buffer.concat(parts); let json = null; try { json = JSON.parse(buf); } catch {} resolve({ status: res.statusCode, type: res.headers['content-type'], json, buf }); });
  });
  req.on('error', reject);
  req.end(body);
});
const quiet = { error: () => {} };

test('the setup check: kokoro-js and a model, each said when missing; the voices either way', () => {
  const s = scratch();
  try {
    assert.ok(kokoroPackage(), 'kokoro-js is a dependency');
    assert.deepEqual(kokoroSetup({ configDir: s.dir }), { root: join(s.dir, 'models', 'kokoro'), dtype: 'fp32', model: 'model.onnx' });
    const st = ttsState({ configDir: s.dir });
    assert.equal(st.tts, 'kokoro');
    assert.equal(st.ttsDefault, 'af_heart');
    assert.ok(st.ttsVoices.some(v => v.id === 'bf_emma' && v.accent === 'British'));
    assert.match(kokoroSetup({ configDir: s.dir, pkg: null }).missing, /kokoro-js package isn't installed: run `npm install`/);
    assert.match(kokoroSetup({ configDir: join(s.dir, 'nowhere') }).missing, /No Kokoro voice model yet: run `npm start -- voice`/);
    rmSync(join(kokoroModelDir(s.dir), 'tokenizer.json'));
    assert.match(kokoroSetup({ configDir: s.dir }).missing, /No Kokoro voice model yet/, 'a model without its tokenizer is not a model');
    const none = ttsState({ configDir: join(s.dir, 'nowhere') });
    assert.equal(none.tts, null);
    assert.ok(none.ttsVoices.length, 'the voices are listed even when not set up');
  } finally { s.done(); }
  const q8 = scratch({ model: 'onnx/model_quantized.onnx' });
  try { assert.equal(kokoroSetup({ configDir: q8.dir }).dtype, 'q8'); } finally { q8.done(); }
});

test('WAV out: a 16-bit mono header, samples clipped', () => {
  const w = wavFromFloat(new Float32Array([0, 1, -1, 2]), 24000);
  assert.equal(w.toString('latin1', 0, 4), 'RIFF');
  assert.equal(w.toString('latin1', 8, 12), 'WAVE');
  assert.equal(w.readUInt32LE(24), 24000);
  assert.equal(w.readUInt16LE(34), 16);
  assert.equal(w.length, 44 + 8);
  assert.deepEqual([w.readInt16LE(44), w.readInt16LE(46), w.readInt16LE(48), w.readInt16LE(50)], [0, 32767, -32767, 32767]);
});

test('POST /api/voice/speak: Kokoro on this computer, behind the cookie, the page\'s Origin and the header', async () => {
  const s = scratch();
  const app = await startServer({ skills: NO_SKILLS, configDir: s.dir, port: 0, billion: false, tts: { worker: FAKE, env: s.env } });
  const origin = `http://127.0.0.1:${app.port}`;
  const own = { Cookie: app.cookie, Origin: origin, 'X-Star-Quest-Voice': '1', 'Content-Type': 'application/json' };
  const say = (body, headers = own) => call(app.port, 'POST', '/api/voice/speak', headers, typeof body === 'string' ? body : JSON.stringify(body));
  try {
    assert.equal(app.tts.running(), false, 'not loaded until a page asks');
    const st = await call(app.port, 'GET', '/api/voice', { Cookie: app.cookie });
    assert.equal(st.json.tts, 'kokoro');
    assert.equal(st.json.ttsModel, 'Kokoro-82M fp32');
    assert.equal(st.json.ttsDefault, 'af_heart');
    assert.ok('stt' in st.json, 'the mic\'s state is still there');
    assert.equal(app.tts.running(), true, 'a page asking loads Kokoro, so its first line starts at once');

    const r = await say({ text: '  Hello   there.  ', voice: 'bf_emma' });
    assert.equal(r.status, 200);
    assert.equal(r.type, 'audio/wav');
    assert.equal(r.buf.toString('latin1', 0, 4), 'RIFF');
    assert.deepEqual(s.said(), ['LOAD fp32', 'bf_emma Hello there.'], 'loaded once, the text as one line, with the voice');
    await say({ text: 'Default voice.' });
    assert.equal(s.said().at(-1), 'af_heart Default voice.');

    // The speed reaches Kokoro (1.2 when none is sent); only a listed one is said
    const sp = join(s.dir, 'speeds.log');
    await say({ text: 'Default speed.' });
    await say({ text: 'Faster.', speed: 1.5 });
    assert.deepEqual(readFileSync(sp, 'utf8').trim().split('\n').slice(-2), ['1.2', '1.5']);
    assert.equal((await say({ text: 'hi', speed: 3 })).status, 400, 'only a listed speed');
    assert.equal((await say({ text: 'hi', speed: 'fast' })).status, 400);

    // The gates
    assert.equal((await call(app.port, 'POST', '/api/voice/speak', { ...own, Cookie: '' }, '{"text":"hi"}')).status, 401);
    assert.equal((await say({ text: 'hi' }, { ...own, Origin: 'https://evil.example' })).status, 403);
    assert.equal((await say({ text: 'hi' }, { ...own, 'X-Star-Quest-Voice': '' })).status, 403);
    assert.equal((await say('not json')).status, 400);
    assert.equal((await say({ text: '' })).status, 400);
    assert.equal((await say({ text: 'hi', voice: '../../etc/passwd' })).status, 400, 'only a listed voice');
    assert.equal((await say({ text: 'x'.repeat(MAX_SPEAK_CHARS + 1) })).status, 413);
    assert.equal((await say('x'.repeat(MAX_SPEAK_CHARS * 9))).status, 413, 'a huge body never reaches the parser');

    // A failing piece says so, and the next is fine; a crash says so, and Kokoro comes back for the next
    const err = console.error; console.error = () => {};
    try {
      assert.equal((await say({ text: 'FAIL please' })).status, 500);
      assert.equal((await say({ text: 'Fine.' })).status, 200);
      assert.equal((await say({ text: 'CRASH now' })).status, 500);
      assert.equal((await say({ text: 'Back again.' })).status, 200);
    } finally { console.error = err; }
    assert.equal(s.said().filter(l => l.startsWith('LOAD')).length, 2, 'loaded again after the crash');
    assert.equal(s.said().at(-1), 'af_heart Back again.');
  } finally { await app.close(); s.done(); }
});

test('not set up: /api/voice says what\'s missing, and a piece gets noTts; set up while it runs, it speaks', async () => {
  const s = scratch({ model: null });
  const app = await startServer({ skills: NO_SKILLS, configDir: s.dir, port: 0, billion: false, tts: { worker: FAKE, env: s.env } });
  const own = { Cookie: app.cookie, Origin: `http://127.0.0.1:${app.port}`, 'X-Star-Quest-Voice': '1', 'Content-Type': 'application/json' };
  try {
    const st = await call(app.port, 'GET', '/api/voice', { Cookie: app.cookie });
    assert.equal(st.json.tts, null);
    assert.match(st.json.ttsMissing, /No Kokoro voice model yet/);
    assert.equal(app.tts.running(), false);
    const r = await call(app.port, 'POST', '/api/voice/speak', own, '{"text":"hi"}');
    assert.equal(r.status, 503);
    assert.equal(r.json.noTts, true);
    const m = kokoroModelDir(s.dir);
    for (const f of [...KOKORO_FILES, 'onnx/model_quantized.onnx']) { mkdirSync(dirname(join(m, f)), { recursive: true }); writeFileSync(join(m, f), 'x'); }
    assert.equal((await call(app.port, 'POST', '/api/voice/speak', own, '{"text":"hi"}')).status, 200, 'no restart needed');
    assert.deepEqual(s.said(), ['LOAD q8', 'af_heart hi']);
  } finally { await app.close(); s.done(); }
});

test('the speaker: one piece at a time, in order; a per-minute cap; a page gone is skipped; idle, Kokoro is given back', async () => {
  const s = scratch();
  let t = 0;
  const tts = createTts({ configDir: s.dir, worker: FAKE, env: s.env, idleMs: 150, now: () => t, log: quiet });
  try {
    const out = await Promise.all(['SLOW one.', 'two.', 'three.'].map(text => tts.speak({ text })));
    assert.ok(out.every(r => r.wav));
    assert.deepEqual(s.said().slice(1), ['af_heart SLOW one.', 'af_heart two.', 'af_heart three.'], 'in the order asked, though the first was slow');
    const gone = await tts.speak({ text: 'nobody listening', gone: () => true });
    assert.equal(gone.status, 499);
    assert.ok(!s.said().some(l => l.includes('nobody')), 'never said');
    // The cap
    for (let i = 0; i < SPEAKS_PER_MINUTE - 4; i++) await tts.speak({ text: `n${i}` });
    assert.equal((await tts.speak({ text: 'one too many' })).status, 429);
    t += 61_000;
    assert.ok((await tts.speak({ text: 'a minute later' })).wav);
    // Idle
    assert.equal(tts.running(), true);
    await sleep(400);
    assert.equal(tts.running(), false, 'given back after idleMs with nothing to say');
    assert.ok((await tts.speak({ text: 'and back' })).wav);
  } finally { tts.close(); s.done(); }
});

test('a model that won\'t load fails each piece, and once it\'s fixed the next piece loads it afresh', async () => {
  const s = scratch();
  const bad = join(s.dir, 'bad');
  writeFileSync(bad, '');
  const tts = createTts({ configDir: s.dir, worker: FAKE, env: { ...s.env, FAKE_TTS_BAD_LOAD: bad }, log: quiet });
  try {
    assert.equal((await tts.speak({ text: 'one' })).status, 500);
    assert.equal(tts.running(), false, 'the failed child is not kept');
    assert.equal((await tts.speak({ text: 'two' })).status, 500);
    rmSync(bad);
    assert.ok((await tts.speak({ text: 'three' })).wav, 'no restart needed');
    assert.deepEqual(s.said(), ['LOAD fp32', 'af_heart three']);
  } finally { tts.close(); s.done(); }
});

// setupVoice's ctx for Read aloud, recording what it fetched and said. fetch serves Hugging Face's file lists (sizes,
// sha256) at the pinned revision and each file's bytes
function ctxFor(s, { yes = true, tty = false, answers = [], bad = null, pkg = '/fake/kokoro-js', speak = null } = {}) {
  const files = { 'config.json': '{"a":1}', 'tokenizer.json': '{"t":1}', 'tokenizer_config.json': '{}', 'onnx/model.onnx': 'fp32 weights', 'onnx/model_quantized.onnx': 'q8 weights' };
  const sha = b => createHash('sha256').update(b).digest('hex');
  const ran = [], out = [], spoke = [];
  const ctx = {
    configDir: s.dir, platform: 'darwin', env: {}, yes, tty, ran, out, spoke, only: 'read', pkg,
    log: l => out.push(l), err: l => out.push(l), write: () => {},
    ask: async q => { out.push(q); return answers.shift() ?? ''; },
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    speakTest: async (setup, text) => { spoke.push([setup.dtype, text]); if (speak) throw new Error(speak); return { loadMs: 600, ms: 800, seconds: 4.2 }; },
    fetch: async url => {
      ran.push(`fetch ${url}`);
      if (url.includes('/api/models/')) {
        const sub = url.endsWith('/onnx');
        const list = Object.entries(files).filter(([p]) => p.startsWith('onnx/') === sub)
          .map(([path, body]) => (path.startsWith('onnx/') ? { type: 'file', path, size: 1, lfs: { size: body.length, oid: sha(body) } } : { type: 'file', path, size: body.length }));
        return { ok: true, json: async () => list };
      }
      const path = Object.keys(files).find(p => url.endsWith(`/${p}`));
      return new Response(Buffer.from(path === bad ? `${files[path]}!` : files[path]), { status: 200 });
    },
  };
  return ctx;
}

test('`npm start -- voice --read`: Kokoro into models/kokoro/ (confirmed, checked), then a test run', async () => {
  const s = scratch({ model: null });
  try {
    // No terminal and no --yes: nothing downloaded
    const shy = ctxFor(s, { yes: false });
    assert.equal(await setupVoice(shy), 1);
    assert.ok(!shy.ran.length, 'no download without a yes');
    assert.match(shy.out.join('\n'), /add --yes/);

    // In a terminal, "n" to the download: nothing either
    const no = ctxFor(s, { yes: false, tty: true, answers: ['1', 'n'] });
    assert.equal(await setupVoice(no), 1);
    assert.ok(!no.ran.some(r => r.includes('/resolve/')));
    assert.match(no.out.join('\n'), /Apache 2\.0/, 'the question says what it is');

    // Without kokoro-js installed: says npm install, downloads nothing
    const noPkg = ctxFor(s, { pkg: null });
    assert.equal(await setupVoice(noPkg), 1);
    assert.match(noPkg.out.join('\n'), /npm install/);
    assert.ok(!noPkg.ran.length);

    // --yes: the default (fp32) model and its small files, each checked, at the pinned revision; then a test run
    const go = ctxFor(s);
    assert.equal(await setupVoice(go), 0, go.out.join('\n'));
    assert.ok(go.ran.includes(`fetch ${kokoroUrl('onnx/model.onnx')}`));
    assert.ok(go.ran.every(r => r.includes('1939ad2a8e416c0acfeecc08a694d14ef25f2231')), 'only the pinned revision');
    assert.ok(!go.ran.some(r => r.includes('model_quantized')), 'one model, not both');
    assert.equal(readFileSync(join(kokoroModelDir(s.dir), 'onnx', 'model.onnx'), 'utf8'), 'fp32 weights');
    assert.deepEqual(go.spoke.map(x => x[0]), ['fp32'], 'test-run once');
    assert.match(go.out.join('\n'), /4\.2 s of speech in 0\.8 s/);
    assert.match(go.out.join('\n'), /reload Home/);
    assert.equal(kokoroSetup({ configDir: s.dir }).dtype, 'fp32', 'where the server looks');

    // Again: there, nothing downloaded, still test-run
    const again = ctxFor(s);
    assert.equal(await setupVoice(again), 0);
    assert.ok(!again.ran.some(r => r.includes('/resolve/')));
    assert.equal(again.spoke.length, 1);

    // A test run that fails says so
    const broken = ctxFor(s, { speak: 'Protobuf parsing failed' });
    assert.equal(await setupVoice(broken), 1);
    assert.match(broken.out.join('\n'), /couldn't run the model: Protobuf parsing failed/);
  } finally { s.done(); }
});

test('`npm start -- voice --read`: the q8 model when picked; a download that doesn\'t match its checksum is not kept', async () => {
  const s = scratch({ model: null });
  try {
    const q8 = ctxFor(s, { yes: false, tty: true, answers: ['2', 'y'] });
    assert.equal(await setupVoice(q8), 0, q8.out.join('\n'));
    assert.equal(kokoroSetup({ configDir: s.dir }).dtype, 'q8');
  } finally { s.done(); }
  const t = scratch({ model: null });
  try {
    const ctx = ctxFor(t, { bad: 'onnx/model.onnx' });
    assert.equal(await setupVoice(ctx), 1);
    assert.match(ctx.out.join('\n'), /got 13 of 12 bytes|checksum doesn't match/);
    assert.equal(existsSync(join(kokoroModelDir(t.dir), 'onnx', 'model.onnx')), false);
    assert.equal(existsSync(join(kokoroModelDir(t.dir), 'onnx', 'model.onnx.part')), false);
    assert.match(kokoroSetup({ configDir: t.dir }).missing, /No Kokoro voice model yet/);
  } finally { t.done(); }
});

test('the voices offered are Kokoro\'s English ones, af_heart first', () => {
  assert.equal(TTS_VOICES[0].id, 'af_heart');
  assert.ok(TTS_VOICES.every(v => /^[ab][fm]_[a-z]+$/.test(v.id) && ['American', 'British'].includes(v.accent)));
  assert.equal(new Set(TTS_VOICES.map(v => v.id)).size, TTS_VOICES.length);
});
