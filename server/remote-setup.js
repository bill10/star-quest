// `npm start -- remote` (`node start.js remote`): remote access over Tailscale in one step, and
// `--off` to undo it. A port of Agent 007's `install --remote` (its server/remote-setup.js).
// `tailscale serve --bg --https=<port> http://127.0.0.1:<port>` puts Star Quest at
// https://<machine>.<tailnet>.ts.net[:port] for the tailnet only (tailscaled keeps it across reboots);
// that origin goes into config.json's allowedOrigins, and a persistent sign-in token into
// remote-token (server/remote.js). The running server reads both live: no restart.
// Installs nothing, never logs in, never uses Funnel. Everything that touches the machine
// goes through ctx, so the tests use a fake tailscale CLI and a throwaway config dir.
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { editConfig, httpsOrigin, serveTargets, tailscaleBin, SERVE_HTTPS_PORTS, TOKEN_FILE, TOKEN_RE } from './remote.js';
import { cliCommand } from './install.js';

const TS_MS = 15_000;
// `tailscale serve` waits for the user to enable Serve in the admin console; past this it gives up
const SERVE_MS = 300_000;

const json = s => { try { return JSON.parse(s); } catch { return null; } };
const lastLine = r => (r.stderr || r.stdout || '').trim().split('\n').pop() || `exit ${r.code}`;
const quote = bin => (/\s/.test(bin) ? `"${bin}"` : bin);
const tilde = p => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);

// Runs a command: { code, stdout, stderr, timedOut, interrupted }. onData echoes as it arrives
function runCommand(file, args, { timeout = TS_MS, onData } = {}) {
  return new Promise(resolve => {
    let stdout = '', stderr = '', timedOut = false, interrupted = false;
    let child;
    try { child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) { return resolve({ code: 127, stdout, stderr: err.message }); }
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeout);
    const onInt = () => { interrupted = true; child.kill('SIGTERM'); };
    process.once('SIGINT', onInt);
    child.stdout.on('data', d => { stdout += d; onData?.(String(d)); });
    child.stderr.on('data', d => { stderr += d; onData?.(String(d)); });
    child.on('error', err => { stderr += err.message; });
    child.on('close', code => { clearTimeout(timer); process.off('SIGINT', onInt); resolve({ code: code ?? 1, stdout, stderr, timedOut, interrupted }); });
  });
}

// The ctx start.js uses: the real CLI, the real config dir
export function defaultCtx({ configDir, port, env = process.env }) {
  return {
    configDir, port, env, platform: process.platform,
    tailscaleBin: () => tailscaleBin(env),
    run: (bin, args) => runCommand(bin, args),
    stream: (bin, args, opts) => runCommand(bin, args, opts),
    log: s => console.log(s), err: s => console.error(s), write: s => process.stdout.write(s),
    cmd: cliCommand('remote'),
  };
}

// The remote devices' token: the one there, or a new one (0600, never printed but in the sign-in link)
function remoteToken(dir) {
  const file = join(dir, TOKEN_FILE);
  try { const t = readFileSync(file, 'utf8').trim(); if (TOKEN_RE.test(t)) return t; } catch {}
  const t = randomBytes(32).toString('base64url');
  writeFileSync(file, `${t}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return t;
}

// Installed, running and logged in: { bin, name } (name: this machine's ts.net name), or null having said why
async function tailnet(ctx, again) {
  const bin = ctx.tailscaleBin();
  if (!bin) {
    ctx.err(`✗ Tailscale is not installed (no tailscale on PATH${ctx.platform === 'darwin' ? ' and no /Applications/Tailscale.app' : ''}). Nothing was changed.
  Install it from https://tailscale.com/download, log in, then run ${again} again.`);
    return null;
  }
  const st = await ctx.run(bin, ['status', '--json']);
  const status = json(st.stdout);
  if (status?.BackendState !== 'Running') {
    const why = status?.BackendState ? `Tailscale is ${status.BackendState}` : `\`tailscale status\` failed (${lastLine(st)})`;
    ctx.err(`✗ ${why}, so this machine is not on your tailnet. Nothing was changed.
  ${ctx.platform === 'darwin' ? 'Open the Tailscale app and log in, or run: ' : 'Run: '}${quote(bin)} up
  Then run ${again} again.`);
    return null;
  }
  const name = String(status?.Self?.DNSName || '').replace(/\.$/, '').toLowerCase();
  if (!name) {
    ctx.err('✗ Tailscale did not report this machine\'s ts.net name (turn on MagicDNS in the admin console: https://login.tailscale.com/admin/dns). Nothing was changed.');
    return null;
  }
  return { bin, name };
}

// Resolves 0 when remote access is on
export async function setupRemote(ctx) {
  const target = `http://127.0.0.1:${ctx.port}`;
  ctx.log(`Setting up remote access to Star Quest (port ${ctx.port}) over Tailscale.`);
  const t = await tailnet(ctx, ctx.cmd);
  if (!t) return 1;
  const { bin, name } = t;
  const cli = quote(bin);
  ctx.log(`This machine is ${name}.`);

  // What serve already does: keep this port if served, never take another site's port
  const cfg = json((await ctx.run(bin, ['serve', 'status', '--json'])).stdout) || {};
  const { names, targets, busyPorts, funnel } = serveTargets(cfg, ctx.port);
  let host;
  if (names.size) {
    host = [...names][0];
    ctx.log(`✓ tailscale serve already sends https://${host} to Star Quest; keeping it.`);
  } else {
    const https = SERVE_HTTPS_PORTS.find(p => !busyPorts.has(p));
    if (!https) {
      ctx.err(`✗ Every HTTPS port tailscale serve allows (${SERVE_HTTPS_PORTS.join(', ')}) already serves something else (${targets.join(', ') || 'unknown'}). Nothing was changed.
  Free one with ${cli} serve --https=<port> off, then run ${ctx.cmd} again.`);
      return 1;
    }
    host = https === '443' ? name : `${name}:${https}`;
    if (https !== '443') ctx.log(`HTTPS port 443 already serves ${targets.join(', ') || 'something else'}; leaving it and using ${https} for Star Quest.`);
    const args = ['serve', '--bg', `--https=${https}`, target];
    const serve = `${cli} ${args.join(' ')}`;
    ctx.log(`Running: ${serve}`);
    ctx.log(`If Serve isn't enabled on your tailnet yet, Tailscale prints a link to enable it; open it and this goes on (waiting up to ${SERVE_MS / 60_000} min, Ctrl-C to stop).`);
    // Echoed as it arrives: the enable link must show while tailscale still waits on it
    const r = await ctx.stream(bin, args, { timeout: SERVE_MS, onData: d => ctx.write(d) });
    const out = `${r.stdout}\n${r.stderr}`;
    const enable = out.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0];
    if (r.interrupted) { ctx.err(`Stopped. Nothing else was changed. Run ${ctx.cmd} again when Serve is enabled.`); return 130; }
    if (r.timedOut) {
      ctx.err(`✗ Gave up waiting for Serve to be enabled after ${SERVE_MS / 60_000} min.${enable ? ` Enable it here:\n  ${enable}` : ''}\n  Then run ${ctx.cmd} again.`);
      return 1;
    }
    if (r.code) {
      ctx.err(enable
        ? `✗ Serve is not enabled on your tailnet. Enable it here, then run ${ctx.cmd} again:\n  ${enable}`
        : `✗ tailscale serve failed (${lastLine(r)}). Run it yourself: ${serve}`);
      return 1;
    }
    ctx.log(`✓ tailscale serve sends https://${host} (your tailnet only) to Star Quest.`);
  }
  // Funnel would put it on the internet: the tailnet is the lock, so refuse to let it in
  if (funnel.has(host)) {
    ctx.err(`✗ Tailscale Funnel is on for https://${host}, which opens it to the whole internet. Star Quest is never let in through Funnel; nothing else was changed.
  Turn Funnel off: ${cli} funnel --https=${host.split(':')[1] || '443'} off, then run ${ctx.cmd} again.`);
    return 1;
  }

  // Let exactly that origin in, and make (or keep) the remote devices' token
  const origin = httpsOrigin(`https://${host}`);
  try {
    mkdirSync(ctx.configDir, { recursive: true, mode: 0o700 });
    editConfig(ctx.configDir, c => { c.allowedOrigins = [origin]; });
  } catch (err) { ctx.err(`✗ ${err.message}`); return 1; }
  const token = remoteToken(ctx.configDir);
  ctx.log(`✓ ${tilde(join(ctx.configDir, 'config.json'))} lets ${origin} in (allowedOrigins). The running Star Quest picks it up; no restart.`);
  ctx.log(`
Open Star Quest on any device in your tailnet:
  ${origin}/

The first time on each device, open this sign-in link there instead. It stays good across restarts
and Updates; keep it to yourself (anyone on your tailnet with it gets in). Settings shows it on this computer.
  ${origin}/?t=${token}

To turn remote access off (it signs every device out): ${ctx.cmd} --off`);
  return 0;
}

// `--off`: stop serving Star Quest's port, forget the origin, delete the token. Resolves 0 when off
export async function remoteOff(ctx) {
  const target = `http://127.0.0.1:${ctx.port}`;
  ctx.log('Turning remote access to Star Quest off.');
  let code = 0;
  const bin = ctx.tailscaleBin();
  if (!bin) ctx.err('! No tailscale CLI found, so tailscale serve is left as it is.');
  else {
    const cfg = json((await ctx.run(bin, ['serve', 'status', '--json'])).stdout);
    if (!cfg) ctx.err('! Could not read tailscale serve status (is Tailscale running?), so it is left as it is.');
    const { names } = serveTargets(cfg || {}, ctx.port);
    if (cfg && !names.size) ctx.log(`✓ tailscale serve sends nothing to ${target}.`);
    for (const n of names) {
      const port = n.split(':')[1] || '443';
      const r = await ctx.run(bin, ['serve', `--https=${port}`, 'off']);
      if (r.code) { ctx.err(`✗ Could not stop serving https://${n} (${lastLine(r)}). Run: ${quote(bin)} serve --https=${port} off`); code = 1; } else ctx.log(`✓ Stopped serving https://${n}.`);
    }
  }
  try {
    if (existsSync(join(ctx.configDir, 'config.json'))) editConfig(ctx.configDir, c => { delete c.allowedOrigins; });
  } catch (err) { ctx.err(`✗ ${err.message}`); return 1; }
  rmSync(join(ctx.configDir, TOKEN_FILE), { force: true });
  ctx.log('✓ No remote origin is let in, and the remote sign-in link no longer works: every remote device is signed out.');
  return code;
}

// start.js's entry: argv after "remote"
export function main(args, opts) {
  const ctx = defaultCtx(opts);
  if (args.includes('--help') || args.includes('-h')) {
    ctx.log(`${ctx.cmd}        open Star Quest to your tailnet (tailscale serve), and print its sign-in link\n${ctx.cmd} --off  undo it, signing every remote device out`);
    return Promise.resolve(0);
  }
  const unknown = args.filter(a => a !== '--off');
  if (unknown.length) { ctx.err(`Unknown option: ${unknown.join(' ')}. Try ${ctx.cmd} --help.`); return Promise.resolve(2); }
  return args.includes('--off') ? remoteOff(ctx) : setupRemote(ctx);
}
