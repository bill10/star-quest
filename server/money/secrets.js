// The money secrets (docs/designs/money-v2.md, "Where every secret lives"): ~/.star-quest/money/secrets.toml, the one
// writer of it, and its reader. A port of Finnamon's secrets.py (write, update, remove_item) and config.py's readers
// (load_secrets, item_token(s), plaid_auth, plaid_env), keeping Finnamon's secrets.toml layout so bringing one over is
// a merge, not a translation:
//
//   [plaid]
//   client_id = "…"
//   production_secret = "…"     # and/or sandbox_secret
//   environment = "sandbox"     # Star Quest only: which secret the keys form chose (Finnamon reads its env var)
//   [items]
//   "<plaid item_id>" = "<access token>"
//   [simplefin]                 # Star Quest only
//   "simplefin:<id>" = "<access URL>"
//
// Written atomically (a 0600 temp file in the same folder, then rename), the folder 0700, a blank value left out.
// Finnamon's [telegram] bot_token is never written here.
//
// Node has no TOML parser, so this reads exactly the subset Finnamon writes: [section], key = "string" (a bare or
// quoted key), the \\ and \" escapes, and # comments. Anything else is refused with its line number, never its value.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'fs';
import { join } from 'path';
import { randomBytes } from 'crypto';
import { ensureMoneyDir, moneyDir } from './store.js';

export const SECRETS_FILE = 'secrets.toml';
export const secretsPath = configDir => join(moneyDir(configDir), SECRETS_FILE);

const PLAID_KEYS = ['client_id', 'sandbox_secret', 'production_secret', 'environment'];
export const PLAID_ENVS = ['production', 'sandbox'];
const HEAD = '# Star Quest money secrets, in Finnamon\'s secrets.toml layout. Never commit. Mode 0600.\n'
  + '# Written only by Star Quest\'s server (server/money/secrets.js). Everything else lives in finnamon.db.\n';

export class SecretsFormatError extends Error {
  constructor(line, why) { super(`Line ${line} of ${SECRETS_FILE} ${why}.`); this.name = 'SecretsFormatError'; this.line = line; }
}

const BARE = /^[A-Za-z0-9_-]+$/;
// A basic string at the start of s: [value, the rest] or null. Only \\ and \" are escapes.
function basic(s, line, what) {
  if (s[0] !== '"') return null;
  let out = '';
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (c === '"') return [out, s.slice(i + 1)];
    if (c === '\\') {
      const n = s[i + 1];
      if (n !== '\\' && n !== '"') throw new SecretsFormatError(line, `has an escape in ${what} other than \\\\ or \\"`);
      out += n; i++;
    } else if (c < ' ' || c === '\x7f') throw new SecretsFormatError(line, `has a control character in ${what}`);
    else out += c;
  }
  throw new SecretsFormatError(line, `has ${what} with no closing quote`);
}
const trailing = (rest, line) => {
  const r = rest.trim();
  if (r && !r.startsWith('#')) throw new SecretsFormatError(line, 'has something after the closing quote');
};

// The text, as { section: { key: value } }. Throws SecretsFormatError naming the line, never a value.
export function parse(text) {
  const out = Object.create(null);
  let section = null;
  String(text).replace(/^﻿/, '').split(/\r?\n/).forEach((raw, idx) => {
    const line = idx + 1, s = raw.trim();
    if (!s || s.startsWith('#')) return;
    if (s.startsWith('[')) {
      const m = /^\[\s*([A-Za-z0-9_-]+)\s*\]\s*(#.*)?$/.exec(s);
      if (!m) throw new SecretsFormatError(line, 'isn\'t a [section] this file uses');
      if (Object.hasOwn(out, m[1])) throw new SecretsFormatError(line, `repeats the [${m[1]}] section`);
      section = m[1];
      out[section] = Object.create(null);
      return;
    }
    let key, rest;
    if (s[0] === '"') [key, rest] = basic(s, line, 'its key');
    else {
      const eq = s.indexOf('=');
      key = (eq < 0 ? s : s.slice(0, eq)).trim();
      rest = eq < 0 ? '' : s.slice(eq);
      if (!BARE.test(key)) throw new SecretsFormatError(line, 'isn\'t key = "value"');
    }
    rest = rest.trimStart();
    if (rest[0] !== '=') throw new SecretsFormatError(line, 'isn\'t key = "value"');
    rest = rest.slice(1).trimStart();
    const v = basic(rest, line, 'its value');
    if (!v) throw new SecretsFormatError(line, 'isn\'t a quoted string');
    trailing(v[1], line);
    if (section === null) throw new SecretsFormatError(line, 'is a key outside any [section]');
    if (Object.hasOwn(out[section], key)) throw new SecretsFormatError(line, 'repeats a key');
    out[section][key] = v[0];
  });
  return out;
}

// load_secrets(): {} when there is no file. Plain objects, a copy each time.
export function load(configDir) {
  const p = secretsPath(configDir);
  if (!existsSync(p)) return {};
  const parsed = parse(readFileSync(p, 'utf8'));
  return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, { ...v }]));
}

function q(s) {
  s = String(s ?? '');
  if (/[\x00-\x1f\x7f]/.test(s)) throw new Error('A secret can\'t hold a line break or other control character.');
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
// A blank value is left out, not written as "": a key that was skipped is missing, never an empty string
const section = (name, kv, quoteKeys) => `\n[${name}]\n${Object.entries(kv).filter(([, v]) => v)
  .map(([k, v]) => `${quoteKeys ? q(k) : k} = ${q(v)}\n`).join('')}`;
const sorted = o => Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

// write(): the whole file, from { plaid, items, simplefin }. The one writer. Returns the path.
export function write(configDir, { plaid = {}, items = {}, simplefin = {} } = {}) {
  const dir = ensureMoneyDir(moneyDir(configDir)), p = secretsPath(configDir);
  const sf = sorted(simplefin);
  const body = HEAD
    + section('plaid', Object.fromEntries(PLAID_KEYS.map(k => [k, plaid[k]])), false)
    + section('items', sorted(items), true)
    + (Object.values(sf).some(Boolean) ? section('simplefin', sf, true) : '');
  const tmp = join(dir, `.secrets.${randomBytes(6).toString('hex')}.tmp`);
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    writeSync(fd, body);
    fsyncSync(fd);
    closeSync(fd);
    renameSync(tmp, p);
  } catch (err) {
    try { closeSync(fd); } catch {}
    rmSync(tmp, { force: true });
    throw err;
  }
  return p;
}

// update(): merge the given sections into the file. update(dir, { items: {...} }) adds tokens.
export function update(configDir, sections = {}) {
  const cur = load(configDir);
  return write(configDir, {
    plaid: { ...cur.plaid, ...sections.plaid },
    items: { ...cur.items, ...sections.items },
    simplefin: { ...cur.simplefin, ...sections.simplefin },
  });
}

// remove_item(): forget one item's access token (Plaid's or SimpleFIN's); everything else is kept as it is.
export function removeItem(configDir, itemId) {
  const cur = load(configDir), drop = o => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => k !== itemId));
  return write(configDir, { plaid: cur.plaid, items: drop(cur.items), simplefin: drop(cur.simplefin) });
}

// 'production' unless STAR_QUEST_PLAID_ENV says otherwise (tests use 'sandbox'), as Finnamon's FINNAMON_PLAID_ENV.
// Given a configDir, the environment the keys form saved ([plaid] environment) comes between the two.
export function plaidEnv(env = process.env, configDir = null) {
  if (env.STAR_QUEST_PLAID_ENV) return env.STAR_QUEST_PLAID_ENV;
  if (configDir) {
    try { const e = load(configDir).plaid?.environment; if (PLAID_ENVS.includes(e)) return e; } catch {}
  }
  return 'production';
}

// The keys form: save a client_id and the secret for one environment, and make that environment the one used. A blank
// secret keeps the one already saved for it (changing only the client_id or the environment). Returns keysView().
export function setPlaidKeys(configDir, { client_id: clientId, secret, environment } = {}) {
  if (!PLAID_ENVS.includes(environment)) throw new KeysError('Pick Trial or Production, or Sandbox.');
  const id = String(clientId ?? '').trim(), sec = String(secret ?? '').trim();
  const cur = load(configDir).plaid ?? {};
  if (!/^[A-Za-z0-9]{8,64}$/.test(id)) throw new KeysError('The client_id is the letters and numbers Plaid shows under Team settings → Keys.');
  if (sec && !/^[A-Za-z0-9]{8,128}$/.test(sec)) throw new KeysError('The secret is the letters and numbers Plaid shows beside the environment you picked.');
  if (!sec && !cur[`${environment}_secret`]) throw new KeysError(`Type the ${environment === 'sandbox' ? 'Sandbox' : 'Production'} secret.`);
  // Another team's keys can't use the access tokens already saved: they would all fail with INVALID_ACCESS_TOKEN
  if (cur.client_id && cur.client_id !== id && Object.keys(load(configDir).items ?? {}).length) {
    throw new KeysError('Your linked banks were made with a different client_id, and Plaid only lets the same keys read them. Remove those banks first, or keep the client_id you have.', 'KEYS_CONFLICT');
  }
  const plaid = { ...cur, client_id: id, environment };
  if (sec) plaid[`${environment}_secret`] = sec;
  update(configDir, { plaid });
  return keysView(configDir);
}

// What the page may know about the keys: the last 4 of the client_id, whether each secret is set, which environment.
// Never a secret, never the whole client_id.
export function keysView(configDir, env = process.env) {
  let p = {};
  try { p = load(configDir).plaid ?? {}; } catch (err) { return { error: err instanceof SecretsFormatError ? err.message : 'The secrets file can\'t be read.' }; }
  const environment = plaidEnv(env, configDir);
  return {
    client_id_last4: p.client_id ? String(p.client_id).slice(-4) : null,
    secret_set: !!p[`${environment}_secret`],
    sandbox_secret_set: !!p.sandbox_secret, production_secret_set: !!p.production_secret,
    environment, forced: !!env.STAR_QUEST_PLAID_ENV,
    ready: !!(p.client_id && p[`${environment}_secret`]),
  };
}

export class KeysError extends Error {
  constructor(message, code = 'BAD_KEYS') { super(message); this.name = 'KeysError'; this.code = code; }
}

export function plaidAuth(configDir, env = plaidEnv(process.env, configDir)) {
  const s = load(configDir).plaid ?? {};
  return { client_id: s.client_id ?? '', secret: s[`${env}_secret`] ?? '' };
}
export const itemToken = (configDir, itemId) => load(configDir).items?.[itemId] ?? null;
export const itemTokens = configDir => ({ ...load(configDir).items });
export const simplefinUrl = (configDir, itemId) => load(configDir).simplefin?.[itemId] ?? null;
