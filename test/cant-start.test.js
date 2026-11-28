// What a newcomer hits before Star Quest can work: Claude Code missing or never signed in (server/billion.js,
// claudePreflight: Vega isn't started, its down state says why, and Start now says it still can't), Node older than
// 22.13 and a port already taken (start.js: one plain sentence, not a stack trace), and the Backpack's keys saying
// what to do when claude or gh is missing (server/keys.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startBillion, claudePreflight, CANT_START } from '../server/billion.js';
import { onPath } from '../server/env.js';
import { readKeys } from '../server/keys.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const START = fileURLToPath(new URL('../start.js', import.meta.url));

// A folder holding a `claude` that prints the given auth status
function fakeClaude(status) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-fake-claude-'));
  const file = join(dir, 'claude');
  writeFileSync(file, `#!/bin/sh\necho '${JSON.stringify(status)}'\n`);
  chmodSync(file, 0o755);
  return dir;
}

// Value: protects=a newcomer without Claude Code, or with one never signed in, being told so in plain words; fails_when=no claude on the PATH or a signed-out claude reads as fine (Home loops on "exited (code 1)" or sits on "Getting set up…" forever), or an API-key, Bedrock or scripted setup is called signed out; why_new=nothing checked before the spawn; seam=claudePreflight with a PATH and a fake claude; no_claim=Claude Code's real auth status output beyond loggedIn and authMethod
test('claudePreflight: missing off the PATH, signed out only on a definite no, without blocking the server', async () => {
  assert.equal(claudePreflight('claude', { PATH: '/nonexistent' }), 'missing');
  assert.equal(claudePreflight('/usr/bin/node-fake'), null, 'a path someone chose is not checked');
  assert.equal(claudePreflight(process.execPath), null);
  const out = fakeClaude({ loggedIn: false, authMethod: 'none' });
  const inn = fakeClaude({ loggedIn: true, authMethod: 'claude.ai' });
  const odd = mkdtempSync(join(tmpdir(), 'sq-fake-claude-'));
  writeFileSync(join(odd, 'claude'), '#!/bin/sh\necho not json\n'); chmodSync(join(odd, 'claude'), 0o755);
  try {
    const asked = claudePreflight('claude', { PATH: out });
    assert.equal(typeof asked.then, 'function', 'auth status is asked without blocking the event loop');
    assert.equal(await asked, 'signed-out');
    assert.equal(await claudePreflight('claude', { PATH: inn }), null);
    assert.equal(await claudePreflight('claude', { PATH: odd }), null, 'an answer it cannot read lets the launch go ahead');
    assert.equal(await claudePreflight('claude', { PATH: out, ANTHROPIC_API_KEY: 'x' }), null, 'an API key is not signed out');
    assert.equal(await claudePreflight('claude', { PATH: out, CLAUDE_CODE_USE_BEDROCK: '1' }), null, 'nor is Bedrock');
    assert.equal(await claudePreflight('claude', { PATH: out, CLAUDE_CODE_USE_BEDROCK: '0', CLAUDE_CODE_USE_VERTEX: '1' }), null, 'a Bedrock flag set to 0 does not hide Vertex');
    assert.equal(await claudePreflight('claude', { PATH: out, ANTHROPIC_AUTH_TOKEN: 'x' }), null, 'nor is a gateway token');
    assert.ok(onPath('claude', `/nonexistent:${inn}`));
    assert.equal(onPath('claude', `.:${'relative'}`), false, 'a relative PATH entry is the spawn\'s folder, not counted');
  } finally { for (const d of [out, inn, odd]) rmSync(d, { recursive: true, force: true }); }
});

// Value: protects=Vega not spawned while it can't work, with Home told why and the log told once; fails_when=the spawn runs anyway, down has no why, the log repeats every retry, Start now says only "the server's log says why", or Vega never starts once claude is fixed; why_new=new behaviour; seam=startBillion with a preflight stub and a scripted command; no_claim=Home's rendering (checked in Chrome by hand, screenshots on the quest)
test('Vega blocked by the preflight: down says why, logged once, Start now says it still can\'t, and it starts once fixed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-cant-'));
  let why = 'missing', spawned = 0;
  const errors = [];
  const was = console.error;
  console.error = m => errors.push(String(m));
  const command = () => ({ file: process.execPath, args: ['-e', 'setTimeout(() => {}, 5000)'] });
  const b = startBillion({ configDir: dir, mcpUrl: 'http://127.0.0.1:1/mcp', command, preflight: () => why, idleMs: 300, trust: () => { spawned++; }, backoffMs: [60], stableMs: 60_000 });
  try {
    assert.equal(b.running, false);
    assert.equal(b.down?.why, 'missing');
    const since = b.down.since;
    await sleep(250); // a few retries
    assert.equal(spawned, 0, 'never spawned');
    assert.equal(b.down.since, since, 'the same down state across retries, so Home keeps its Start now button');
    assert.deepEqual(errors, [CANT_START.missing], 'the log is told once');
    assert.match(b.startNow().error, /still isn't on the PATH/);
    why = 'signed-out';
    await sleep(150);
    assert.equal(b.down?.why, 'signed-out');
    assert.match(b.startNow().error, /still isn't signed in/);
    assert.deepEqual(errors, [CANT_START.missing, CANT_START['signed-out']]);
    why = null;
    assert.deepEqual(b.startNow(), { ok: true });
    assert.equal(b.running, true);
    assert.equal(b.down, null);
    assert.equal(spawned, 1);
  } finally { console.error = was; b.stop(); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=Start now and the restarts waiting on Claude Code's answer without freezing the server; fails_when=a promise preflight is treated as "can't start", Start now answers before the check, or the down state blanks while it is asked; why_new=the auth status check became asynchronous; seam=startBillion with a promise preflight; no_claim=the real claude
test('a preflight that answers later: Start now waits for it, and the down state stays meanwhile', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-cant-'));
  let answer = 'signed-out';
  const was = console.error;
  console.error = () => {};
  const command = () => ({ file: process.execPath, args: ['-e', 'setTimeout(() => {}, 5000)'] });
  const b = startBillion({ configDir: dir, mcpUrl: 'http://127.0.0.1:1/mcp', command, preflight: () => sleep(30).then(() => answer), idleMs: 300, trust: () => {}, backoffMs: [60_000], stableMs: 60_000 });
  try {
    await sleep(80);
    assert.equal(b.down?.why, 'signed-out');
    const files = readdirSync(join(dir, 'mcp'));
    assert.deepEqual(files, [], 'no tokens left on disk while it can\'t start');
    const r = b.startNow();
    assert.equal(b.down?.why, 'signed-out', 'still down, and why, while Claude Code is asked');
    assert.match((await r).error, /still isn't signed in/);
    answer = null;
    assert.deepEqual(await b.startNow(), { ok: true });
    assert.equal(b.running, true);
  } finally { console.error = was; b.stop(); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=a newcomer on an old Node or a taken port getting one sentence saying what to do; fails_when=start.js prints ERR_UNKNOWN_BUILTIN_MODULE or an EADDRINUSE stack trace; why_new=new behaviour; seam=start.js as npm start runs it, with a fake older version and a port held by this test; no_claim=npm's own engine-strict message
test('start.js: an older Node and a taken port each end in one plain sentence', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-start-'));
  const held = createServer().listen(0, '127.0.0.1');
  await new Promise(r => held.once('listening', r));
  // A signed-in claude of its own: the bare run's required checks pass on any machine, and only the port is tested
  const claude = fakeClaude({ loggedIn: true, authMethod: 'claude.ai' });
  try {
    const env = { ...process.env, STAR_QUEST_DIR: dir, BILLION: '0', PORT: String(held.address().port), PATH: `${claude}:${process.env.PATH}` };
    const old = spawnSync(process.execPath, ['--import', 'data:text/javascript,Object.defineProperty(process.versions,"node",{value:"22.12.0"})', START], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(old.status, 1);
    assert.match(old.stderr.trim(), /^Star Quest needs Node\.js 22\.13 or later, and this is v[\d.]+\. Install a newer Node \(https:\/\/nodejs\.org\), then start Star Quest again\.$/);
    const taken = spawnSync(process.execPath, [START], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(taken.status, 1);
    const lines = taken.stderr.trim().split('\n');
    assert.equal(lines.length, 1, taken.stderr);
    assert.match(lines[0], new RegExp(`^Port ${held.address().port} is already in use: Star Quest may already be running`));
  } finally { held.close(); rmSync(dir, { recursive: true, force: true }); rmSync(claude, { recursive: true, force: true }); }
});

// Value: protects=the Backpack saying how to get Claude Code and gh, not "Renew with Vega" for a missing claude; fails_when=a missing claude or gh reads only "Missing" or "gh has no account"; why_new=new wording; seam=readKeys with a scripted run; no_claim=the page's rendering
test('keys: a missing claude and gh say where to get them', async () => {
  const run = async file => ({ code: -2, missing: true, stdout: '', stderr: '' });
  const keys = await readKeys({ run });
  const claude = keys.find(k => k.id === 'claude'), gh = keys.find(k => k.id === 'gh');
  assert.equal(claude.state, 'missing');
  assert.match(claude.opens, /Not installed: get it from claude\.com\/claude-code\./);
  assert.match(gh.opens, /The GitHub CLI isn't installed: get gh from cli\.github\.com, then run gh auth login\./);
  const out = await readKeys({ run: async file => (file === 'claude' ? { code: 0, stdout: JSON.stringify({ loggedIn: false }) } : file === 'gh' ? { code: 1, stdout: '{"hosts":{}}' } : { code: -2, missing: true, stdout: '' }) });
  assert.match(out.find(k => k.id === 'claude').opens, /Not signed in: run claude in a terminal to sign in\./);
  assert.match(out.find(k => k.id === 'gh').opens, /gh has no account: run gh auth login\./);
  // Not "not signed in" when it isn't a definite no: a slow or unreadable answer, or an API key
  const slow = (await readKeys({ run: async file => (file === 'claude' ? { code: -1, stdout: '' } : { code: -2, missing: true, stdout: '' }) })).find(k => k.id === 'claude');
  assert.equal(slow.state, 'offline');
  assert.doesNotMatch(slow.opens, /Not signed in/);
  const had = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'x';
  try {
    const key = (await readKeys({ run: async file => (file === 'claude' ? { code: 0, stdout: JSON.stringify({ loggedIn: false, authMethod: 'none' }) } : { code: -2, missing: true, stdout: '' }) })).find(k => k.id === 'claude');
    assert.equal(key.state, 'works');
    assert.match(key.opens, /API key/);
  } finally { if (had === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = had; }
});
