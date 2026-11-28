// Remote access over Tailscale (server/remote.js, server/remote-setup.js, the gates in server/index.js).
// The server side with requests that carry the Host and Origin `tailscale serve` passes on; the
// `remote` command run as `node start.js remote` against a fake tailscale CLI (test/fake-tailscale.js)
// and a throwaway config dir. Never the real tailscale, the real config dir, or port 7077's server.
// protects: only the configured tailnet https origin gets in, and only with a token's cookie; the remote
//   token outlives a restart; the command never replaces another site's port and never uses Funnel; --off undoes it
// fails_when: another origin, host or a rebinding name gets a socket; a remote page needs no cookie; a phone
//   must sign in again after every restart; serve status is misread; 443 is taken from another site
// seam=the Host/Origin headers, a fake tailscale on PATH; no_claim=what the real tailscale serve forwards
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs';
import { request } from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import { startServer, fromOwnPage } from '../server/index.js';
import { serveTargets, httpsOrigin } from '../server/remote.js';
import { NO_SKILLS } from './demo.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NAME = 'mini.tail1.ts.net';
const ORIGIN = `https://${NAME}`;
const TOKEN = 'r'.repeat(43);

const get = (port, path, headers = {}) => new Promise((resolve, reject) => {
  request({ host: '127.0.0.1', port, path, headers }, res => { let body = ''; res.on('data', d => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body })); })
    .on('error', reject).end();
});
// A socket's handshake: 'open', or the refusal's status
const handshake = (port, headers) => new Promise(resolve => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers });
  ws.on('open', () => { ws.close(); resolve('open'); });
  ws.on('unexpected-response', (req, res) => resolve(res.statusCode));
  ws.on('error', () => resolve('error'));
});
// The first remote-state a socket gets, asked for
const remoteState = (port, headers) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers });
  ws.on('open', () => ws.send(JSON.stringify({ type: 'remote-read' })));
  ws.on('message', d => { const m = JSON.parse(d); if (m.type === 'remote-state') { ws.close(); resolve(m); } });
  ws.on('unexpected-response', (req, res) => reject(new Error(`refused ${res.statusCode}`)));
});
const configured = (origins = [ORIGIN], token = TOKEN) => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-remote-'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ bulletinTimes: [], allowedOrigins: origins }));
  if (token) writeFileSync(join(dir, 'remote-token'), `${token}\n`, { mode: 0o600 });
  return dir;
};
const serve = dir => startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });

test('fromOwnPage: exactly an allowed tailnet https origin, arriving with its own Host', () => {
  const req = (origin, host) => ({ headers: { ...(origin ? { origin } : {}), host } });
  const allowed = [ORIGIN, `https://other.tail1.ts.net:8443`];
  assert.equal(fromOwnPage(req(ORIGIN, NAME), allowed), true);
  assert.equal(fromOwnPage(req('https://other.tail1.ts.net:8443', 'other.tail1.ts.net:8443'), allowed), true);
  assert.equal(fromOwnPage(req(ORIGIN, NAME)), false, 'nothing configured: refused');
  assert.equal(fromOwnPage(req('https://evil.tail1.ts.net', 'evil.tail1.ts.net'), allowed), false, 'another tailnet name');
  assert.equal(fromOwnPage(req(`${ORIGIN}.evil.com`, `${NAME}.evil.com`), allowed), false, 'a rebinding name that starts with it');
  assert.equal(fromOwnPage(req(`http://${NAME}`, NAME), allowed), false, 'http, not https');
  assert.equal(fromOwnPage(req(ORIGIN, '127.0.0.1:7077'), allowed), false, 'Host is not the origin\'s');
  assert.equal(fromOwnPage(req(ORIGIN, 'evil.example'), allowed), false);
  assert.equal(fromOwnPage(req('https://other.tail1.ts.net', 'other.tail1.ts.net'), allowed), false, 'the allowed one is on :8443');
  assert.equal(fromOwnPage(req(null, NAME), allowed), false, 'no Origin');
  assert.equal(fromOwnPage(req('http://127.0.0.1:7077', '127.0.0.1:7077'), allowed), true, 'this machine still is');
});

test('httpsOrigin and serveTargets: what is allowed, and what tailscale serve already does', () => {
  assert.equal(httpsOrigin('https://Mini.Tail1.ts.net:443/'), ORIGIN);
  assert.equal(httpsOrigin(`${ORIGIN}:8443`), `${ORIGIN}:8443`);
  for (const bad of [`http://${NAME}`, `${ORIGIN}/x`, 'mini.tail1.ts.net', '*', `https://u:p@${NAME}`, null]) assert.equal(httpsOrigin(bad), null, String(bad));
  const cfg = {
    TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true }, 5432: { TCPForward: '127.0.0.1:5432' } },
    Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } }, [`${NAME}:8443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:7077' } } } },
    AllowFunnel: { [`${NAME}:443`]: true },
  };
  const t = serveTargets(cfg, 7077);
  assert.deepEqual([...t.names], [`${NAME}:8443`]);
  assert.deepEqual([...t.busyPorts].sort(), ['443', '5432']);
  assert.ok(t.targets.includes('http://127.0.0.1:3000'));
  assert.deepEqual([...t.funnel], [NAME]);
  assert.deepEqual([...serveTargets({}, 7077).names], []);
  assert.deepEqual([...serveTargets(null, 7077).names], []);
});

test('a remote device: the sign-in link sets a Secure cookie for its origin, which works only there', async () => {
  const dir = configured(), app = await serve(dir);
  try {
    const remote = { host: NAME };
    // The remote link on the tailnet name: a Secure, persistent cookie, and the token leaves the address bar
    let r = await get(app.port, `/settings.html?t=${TOKEN}`, remote);
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, '/settings.html');
    const set = r.headers['set-cookie'].join(';');
    assert.match(set, new RegExp(`star_quest_remote_${app.port}=${TOKEN}`));
    assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Strict/); assert.match(set, /Max-Age=\d{8}/);
    const cookie = `star_quest_remote_${app.port}=${TOKEN}`;
    assert.equal((await get(app.port, '/', { ...remote, cookie })).status, 200);
    // No cookie: refused, and told how to get in
    r = await get(app.port, '/', remote);
    assert.equal(r.status, 401);
    assert.match(r.body, /Sign this device in once/);
    // The remote token is no good on any other host, the link nor the cookie
    assert.equal((await get(app.port, `/?t=${TOKEN}`, { host: `127.0.0.1:${app.port}` })).status, 401);
    assert.equal((await get(app.port, '/', { host: `127.0.0.1:${app.port}`, cookie })).status, 401);
    assert.equal((await get(app.port, '/', { host: 'evil.tail1.ts.net', cookie })).status, 401);
    assert.equal((await get(app.port, `/?t=${'x'.repeat(43)}`, remote)).status, 401, 'a wrong token');
    // The per-start link on the tailnet name: its cookie, Secure there
    const own = app.cookie.split('=')[1];
    r = await get(app.port, `/?t=${own}`, remote);
    assert.equal(r.status, 302);
    assert.match(r.headers['set-cookie'][0], new RegExp(`^star_quest_${app.port}=${own}.*Secure`));
    // On this machine the per-start link's cookie is not Secure (http://localhost)
    r = await get(app.port, `/?t=${own}`, { host: `127.0.0.1:${app.port}` });
    assert.doesNotMatch(r.headers['set-cookie'][0], /Secure/);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the socket: the tailnet page with a cookie gets in; other origins, hosts, and no cookie do not', async () => {
  const dir = configured(), app = await serve(dir);
  const cookie = `star_quest_remote_${app.port}=${TOKEN}`;
  try {
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN, cookie }), 'open');
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN, cookie: app.cookie }), 'open', 'the per-start cookie too');
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN }), 401, 'the cookie is still required');
    assert.equal(await handshake(app.port, { host: NAME, origin: 'https://evil.example', cookie }), 401, 'another site');
    assert.equal(await handshake(app.port, { host: 'evil.tail1.ts.net', origin: 'https://evil.tail1.ts.net', cookie }), 401, 'another tailnet name');
    assert.equal(await handshake(app.port, { host: `${NAME}.evil.com`, origin: `${ORIGIN}.evil.com`, cookie }), 401, 'DNS rebinding');
    assert.equal(await handshake(app.port, { host: `127.0.0.1:${app.port}`, origin: ORIGIN, cookie }), 401, 'Host is not the tailnet name');
    assert.equal(await handshake(app.port, { host: NAME, origin: `http://${NAME}`, cookie }), 401, 'not https');
    // Turned off (--off deletes the token): read live, no restart
    rmSync(join(dir, 'remote-token'));
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN, cookie }), 401, 'signed out');
    assert.equal((await get(app.port, '/', { host: NAME, cookie })).status, 401);
    // And on again, with the origin removed from config.json: the cookie alone is not enough
    writeFileSync(join(dir, 'remote-token'), TOKEN);
    writeFileSync(join(dir, 'config.json'), '{"allowedOrigins":[]}');
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN, cookie }), 401);
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ allowedOrigins: [ORIGIN] }));
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN, cookie }), 'open');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the remote token outlives a restart; the per-start one does not', async () => {
  const dir = configured();
  let app = await serve(dir);
  const before = app.cookie, port = app.port;
  await app.close();
  app = await startServer({ skills: NO_SKILLS, configDir: dir, port, billion: false });
  try {
    assert.notEqual(app.cookie, before);
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN, cookie: `star_quest_remote_${app.port}=${TOKEN}` }), 'open');
    assert.equal(await handshake(app.port, { host: NAME, origin: ORIGIN, cookie: before }), 401);
    assert.equal(app.remote, ORIGIN);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Settings\' remote-state: the URL, the sign-in link on this computer only; off, the command', async () => {
  const dir = configured(), app = await serve(dir);
  try {
    const here = await remoteState(app.port, { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie });
    assert.equal(here.on, true);
    assert.deepEqual(here.urls, [`${ORIGIN}/`]);
    assert.equal(here.link, `${ORIGIN}/?t=${TOKEN}`);
    const far = await remoteState(app.port, { host: NAME, origin: ORIGIN, cookie: `star_quest_remote_${app.port}=${TOKEN}` });
    assert.equal(far.on, true);
    assert.equal(far.link, null, 'a remote page is not handed the link');
    rmSync(join(dir, 'remote-token'));
    const off = await remoteState(app.port, { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie });
    assert.equal(off.on, false);
    assert.equal(off.link, null);
    assert.equal(off.command, 'npm start -- remote');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a Backpack item opens on the tailnet name, not on a stranger\'s', async () => {
  const dir = configured(), app = await serve(dir);
  try {
    const src = mkdtempSync(join(tmpdir(), 'sq-remote-file-'));
    writeFileSync(join(src, 'note.txt'), 'hi');
    const { item } = app.backpack.give({ path: join(src, 'note.txt'), from: 'Billion' });
    rmSync(src, { recursive: true, force: true });
    const path = `/backpack/${item.id}/${item.name}`;
    const cookie = `star_quest_remote_${app.port}=${TOKEN}`;
    assert.equal((await get(app.port, path, { host: NAME, cookie })).status, 200);
    assert.equal((await get(app.port, path, { host: 'evil.tail1.ts.net', cookie: app.cookie })).status, 404);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// --- `node start.js remote`, against a fake tailscale

const status = { BackendState: 'Running', Self: { DNSName: `${NAME}.` } };
const site = (port, proxy) => ({ [`${NAME}:${port}`]: { Handlers: { '/': { Proxy: proxy } } } });
function cli({ serve = {}, st = status, serveFails, config } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'sq-remote-cli-'));
  const bin = join(base, 'bin'), dir = join(base, 'conf'), state = join(base, 'ts.json');
  mkdirSync(bin); mkdirSync(dir);
  chmodSync(join(ROOT, 'test/fake-tailscale.js'), 0o755);
  symlinkSync(join(ROOT, 'test/fake-tailscale.js'), join(bin, 'tailscale'));
  writeFileSync(state, JSON.stringify({ status: st, serve, serveFails, calls: [] }));
  if (config) writeFileSync(join(dir, 'config.json'), JSON.stringify(config));
  const run = (...args) => new Promise(resolve => execFile(process.execPath, ['start.js', 'remote', ...args], {
    cwd: ROOT, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STAR_QUEST_DIR: dir, PORT: '7077', FAKE_TS: state },
  }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout, err: stderr })));
  return {
    run, dir,
    ts: () => JSON.parse(readFileSync(state, 'utf8')),
    config: () => (existsSync(join(dir, 'config.json')) ? JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) : null),
    token: () => (existsSync(join(dir, 'remote-token')) ? readFileSync(join(dir, 'remote-token'), 'utf8').trim() : null),
    done: () => rmSync(base, { recursive: true, force: true }),
  };
}
const noFunnel = c => assert.ok(!c.ts().calls.some(a => a.includes('funnel')), 'never runs Funnel');

test('remote: nothing served yet takes 443, saves the origin (other keys kept) and prints both links', async () => {
  const c = cli({ config: { bulletinTimes: ['08:30'] } });
  try {
    const r = await c.run();
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(c.ts().calls.at(-1), ['serve', '--bg', '--https=443', 'http://127.0.0.1:7077']);
    assert.deepEqual(c.config(), { bulletinTimes: ['08:30'], allowedOrigins: [ORIGIN] });
    const token = c.token();
    assert.match(token, /^[\w-]{43}$/);
    assert.equal(statSync(join(c.dir, 'remote-token')).mode & 0o777, 0o600);
    assert.match(r.out, new RegExp(`${ORIGIN}/\\n`));
    assert.ok(r.out.includes(`${ORIGIN}/?t=${token}`));
    noFunnel(c);
    // Again: served already, so kept; the same token, so signed-in devices stay in
    const again = await c.run();
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /already sends/);
    assert.equal(c.ts().calls.filter(a => a[1] === '--bg').length, 1);
    assert.equal(c.token(), token);
  } finally { c.done(); }
});

test('remote: another site on 443 is left alone, 8443 then 10000; all three taken changes nothing', async () => {
  let c = cli({ serve: { Web: site(443, 'http://127.0.0.1:3000') } });
  try {
    const r = await c.run();
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(c.ts().calls.at(-1), ['serve', '--bg', '--https=8443', 'http://127.0.0.1:7077']);
    assert.deepEqual(c.config().allowedOrigins, [`${ORIGIN}:8443`]);
    assert.ok(r.out.includes(`${ORIGIN}:8443/?t=`));
    assert.match(r.out, /leaving it/);
  } finally { c.done(); }
  c = cli({ serve: { Web: { ...site(443, 'http://127.0.0.1:3000'), ...site(8443, 'http://127.0.0.1:4000') } } });
  try {
    assert.equal((await c.run()).code, 0);
    assert.deepEqual(c.config().allowedOrigins, [`${ORIGIN}:10000`]);
  } finally { c.done(); }
  c = cli({ serve: { Web: { ...site(443, 'http://127.0.0.1:3000'), ...site(8443, 'http://127.0.0.1:4000'), ...site(10000, 'http://127.0.0.1:5000') } } });
  try {
    const r = await c.run();
    assert.equal(r.code, 1);
    assert.match(r.err, /Every HTTPS port/);
    assert.ok(!c.ts().calls.some(a => a[1] === '--bg'));
    assert.equal(c.config(), null);
    assert.equal(c.token(), null);
  } finally { c.done(); }
});

test('remote: Star Quest already served on 8443 is kept; --off stops it and signs devices out', async () => {
  const c = cli({ serve: { Web: { ...site(443, 'http://127.0.0.1:3000'), ...site(8443, 'http://127.0.0.1:7077') } }, config: { bulletinTimes: [] } });
  try {
    let r = await c.run();
    assert.equal(r.code, 0, r.err);
    assert.ok(!c.ts().calls.some(a => a[1] === '--bg'), 'nothing re-served');
    assert.deepEqual(c.config().allowedOrigins, [`${ORIGIN}:8443`]);
    r = await c.run('--off');
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(c.ts().calls.at(-1), ['serve', '--https=8443', 'off']);
    assert.ok(c.ts().serve.Web[`${NAME}:443`], 'the other site stays');
    assert.equal(c.ts().serve.Web[`${NAME}:8443`], undefined);
    assert.deepEqual(c.config(), { bulletinTimes: [] });
    assert.equal(c.token(), null);
    noFunnel(c);
  } finally { c.done(); }
});

test('remote: Tailscale stopped, Serve not enabled, or Funnel on: says why and lets nothing in', async () => {
  let c = cli({ st: { BackendState: 'Stopped' } });
  try {
    const r = await c.run();
    assert.equal(r.code, 1);
    assert.match(r.err, /Tailscale is Stopped/);
    assert.equal(c.config(), null);
  } finally { c.done(); }
  c = cli({ serveFails: 'Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=abc\n' });
  try {
    const r = await c.run();
    assert.equal(r.code, 1);
    assert.match(r.err, /Enable it here.*\n.*https:\/\/login\.tailscale\.com\/f\/serve\?node=abc/);
    assert.equal(c.config(), null);
  } finally { c.done(); }
  c = cli({ serve: { Web: site(443, 'http://127.0.0.1:7077'), AllowFunnel: { [`${NAME}:443`]: true } } });
  try {
    const r = await c.run();
    assert.equal(r.code, 1);
    assert.match(r.err, /Funnel is on/);
    assert.equal(c.config(), null);
    assert.equal(c.token(), null);
    noFunnel(c);
  } finally { c.done(); }
  c = cli();
  try {
    const r = await c.run('--bogus');
    assert.equal(r.code, 2);
    assert.deepEqual(c.ts().calls, []);
  } finally { c.done(); }
});
