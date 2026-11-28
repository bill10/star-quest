// Remote access over Tailscale (docs/remote-access.md, docs/ARCHITECTURE.md): what the server
// and `npm start -- remote` (server/remote-setup.js) share. Ported from Agent 007's
// server/tailscale.js and its ALLOWED_ORIGINS (server/state.js), never imported.
//
// The server stays on 127.0.0.1; `tailscale serve` (tailnet only, never Funnel) is the one way in.
// Two things in the config dir say it is on:
//   config.json's allowedOrigins: ["https://<machine>.<tailnet>.ts.net[:port]"], the pages the
//     socket accepts besides this machine's own (fromOwnPage), and the Host they arrive with;
//   remote-token (0600): the remote devices' sign-in secret. Unlike the per-start token it outlives
//     a restart, so a phone signed in once stays in across Updates. `remote --off` deletes it.
// Both are read live (on a change of either file), so turning it on or off needs no restart.
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { delimiter, join } from 'path';

// The macOS app keeps its CLI inside the bundle, on PATH only if the user installed it
export const MAC_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
// The HTTPS ports `tailscale serve` accepts, in the order they are tried: another site on 443 is never replaced
export const SERVE_HTTPS_PORTS = ['443', '8443', '10000'];
export const TOKEN_FILE = 'remote-token';
export const TOKEN_RE = /^[\w-]{43}$/;

// The tailscale CLI's path, or null
export function tailscaleBin(env = process.env, { platform = process.platform, exists = existsSync } = {}) {
  for (const dir of (env.PATH || '').split(delimiter).filter(Boolean)) {
    const p = join(dir, 'tailscale');
    try { if (exists(p) && statSync(p).isFile()) return p; } catch {}
  }
  return platform === 'darwin' && exists(MAC_APP_CLI) ? MAC_APP_CLI : null;
}

// From `tailscale serve status --json`: the names it sends to this port (`mini.tail1.ts.net`, or
// `mini.tail1.ts.net:8443` off 443), what else it serves, the HTTPS ports used by something else,
// and the names Funnel opens to the internet. As Agent 007's serveTargets, plus raw TCP forwards and Funnel.
export function serveTargets(cfg, port) {
  const proxy = new RegExp(`^(https?://)?(localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(/|$)`);
  const layers = [cfg, ...Object.values(cfg?.Foreground || {})];
  const webs = layers.flatMap(c => Object.entries(c?.Web || {}));
  const ours = ([, web]) => Object.values(web?.Handlers || {}).some(h => proxy.test(h?.Proxy || ''));
  const names = new Set(webs.filter(ours).map(([hostPort]) => hostPort.replace(/:443$/, '')));
  const others = webs.filter(w => !ours(w));
  const targets = [...new Set(others.flatMap(([, web]) => Object.values(web?.Handlers || {}).map(h => h?.Proxy || h?.Path || (h?.Text && 'text')).filter(Boolean)))];
  const busyPorts = new Set(others.map(([hostPort]) => hostPort.match(/:(\d+)$/)?.[1] || '443'));
  // A port forwarded as raw TCP is taken too
  for (const c of layers) for (const [p, h] of Object.entries(c?.TCP || {})) if (h?.TCPForward) { busyPorts.add(String(p)); targets.push(h.TCPForward); }
  const funnel = new Set(layers.flatMap(c => Object.entries(c?.AllowFunnel || {}).filter(([, on]) => on).map(([hp]) => hp.replace(/:443$/, ''))));
  return { names, targets, busyPorts, funnel };
}

// An allowed origin, normalised: https only, no path, the default port dropped. null otherwise
export function httpsOrigin(s) {
  try {
    const u = new URL(String(s));
    return u.protocol === 'https:' && u.hostname && !u.username && !u.password && (u.pathname === '/' || u.pathname === '') && !u.search && !u.hash ? u.origin : null;
  } catch { return null; }
}

export const readConfig = dir => { try { return JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) || {}; } catch { return {}; } };

// config.json, kept whole: every other key stays. Written atomically; a broken one is never overwritten.
// `npm start -- remote` (server/remote-setup.js) and Settings' Theme (server/theme.js) write through it
const tilde = p => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);
export function editConfig(dir, edit) {
  const file = join(dir, 'config.json');
  let cfg = {};
  if (existsSync(file)) {
    try { cfg = JSON.parse(readFileSync(file, 'utf8')); } catch { cfg = null; }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error(`${tilde(file)} is not a JSON object; fix or remove it, then run this again.`);
  }
  edit(cfg);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

// () => { origins: ['https://…'], token: '…' | null }, re-read when config.json or remote-token changes.
// Remote access is on when both are there: origins with no token let no remote device in, and the reverse.
export function remoteAccess(configDir) {
  const files = [join(configDir, 'config.json'), join(configDir, TOKEN_FILE)];
  let key = null, value = { origins: [], token: null };
  return () => {
    const k = files.map(f => { try { const s = statSync(f); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return '-'; } }).join('|');
    if (k === key) return value;
    key = k;
    const raw = readConfig(configDir).allowedOrigins;
    const origins = [...new Set((Array.isArray(raw) ? raw : []).map(httpsOrigin).filter(Boolean))];
    let token = null;
    try { token = readFileSync(files[1], 'utf8').trim(); } catch {}
    value = { origins, token: TOKEN_RE.test(token ?? '') ? token : null };
    return value;
  };
}
