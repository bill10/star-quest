// The money secrets (server/money/secrets.js) on scratch config dirs: Finnamon's secrets.toml layout read and written,
// the one writer's 0600 file in a 0700 folder, merges and removals, and a refused line named by number with no value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as secrets from '../server/money/secrets.js';

const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-secrets-')));
const mode = f => statSync(f).mode & 0o777;
const plain = o => JSON.parse(JSON.stringify(o));

// What Finnamon's secrets.py writes (its _HEAD, _section and [items]), with a made-up token
const FINNAMON_FILE = `# Finnamon secrets. Never commit. Mode 0600.
# Everything else (settings, budgets, thresholds) lives in the SQLite DB, not here.

[plaid]
client_id = "cid-123"
production_secret = "prod-\\"quoted\\"-\\\\slash"

[telegram]
bot_token = "123:abc"

[items]
"item-b" = "access-production-b"
"item-a" = "access-production-a"
`;

// Value: protects=a Finnamon secrets.toml reading as Finnamon's tomllib reads it, so bringing one over is a merge; fails_when=an escape, a quoted key or a section reads differently; why_new=the parser is new; seam=the file text; no_claim=TOML beyond Finnamon's subset
test('reads the subset Finnamon writes: sections, bare and quoted keys, \\\\ and \\" escapes, comments', () => {
  const s = plain(secrets.parse(FINNAMON_FILE));
  assert.deepEqual(s, {
    plaid: { client_id: 'cid-123', production_secret: 'prod-"quoted"-\\slash' },
    telegram: { bot_token: '123:abc' },
    items: { 'item-b': 'access-production-b', 'item-a': 'access-production-a' },
  });
  assert.deepEqual(plain(secrets.parse('[a] # c\nk = "v" # trailing\n  "q k" =   "w"\r\n')), { a: { k: 'v', 'q k': 'w' } });
});

// Value: protects=no secret ever echoed in an error, and nothing outside the subset accepted silently; fails_when=a bad line is accepted, the line number is wrong, or the value appears in the message; why_new=the parser is new; seam=the message the plate shows; no_claim=-
test('refuses anything else, by line number, never echoing a value', () => {
  const cases = [
    ['[plaid]\nclient_id = cid-SECRET\n', 2, /isn't a quoted string/],
    ['[plaid]\nclient_id = \'SECRET\'\n', 2, /isn't a quoted string/],
    ['[plaid]\n\nclient_id = "SE\\nCRET"\n', 3, /escape/],
    ['[plaid]\nclient_id = "SECRET\n', 2, /no closing quote/],
    ['[plaid]\nclient_id = "SECRET" extra\n', 2, /after the closing quote/],
    ['client_id = "SECRET"\n', 1, /outside any \[section\]/],
    ['[plaid.sub]\n', 1, /isn't a \[section\]/],
    ['[[items]]\n', 1, /isn't a \[section\]/],
    ['[items]\na = "SECRET"\na = "SECRET2"\n', 3, /repeats a key/],
    ['[items]\n[items]\n', 2, /repeats the \[items\] section/],
    ['[items]\na b = "SECRET"\n', 2, /isn't key = "value"/],
    ['[items]\nn = 5\n', 2, /isn't a quoted string/],
    ['[items]\nk = """SECRET"""\n', 2, /after the closing quote/],
  ];
  for (const [text, line, why] of cases) {
    assert.throws(() => secrets.parse(text), err => {
      assert.ok(err instanceof secrets.SecretsFormatError, text);
      assert.equal(err.line, line, text);
      assert.match(err.message, new RegExp(`^Line ${line} of secrets\\.toml `), text);
      assert.match(err.message, why, text);
      assert.doesNotMatch(err.message, /SECRET|cid/, 'never the value');
      return true;
    });
  }
});

// Value: protects=the one writer: atomic, 0600 in a 0700 folder, Finnamon's layout, blanks left out, Telegram never written; fails_when=a mode loosens, a temp file is left, a blank becomes "", [telegram] is written, or a round trip changes a value; why_new=the writer is new; seam=the file on disk; no_claim=-
test('writes Finnamon\'s layout, 0600 in a 0700 folder, and round-trips', () => {
  const dir = scratch();
  const p = secrets.write(dir, { plaid: { client_id: 'cid', sandbox_secret: '', production_secret: 'p"\\s', telegram: 'x' }, items: { 'item-b': 'tb', 'item-a': 'ta', blank: '' }, simplefin: {} });
  assert.equal(p, join(dir, 'money', 'secrets.toml'));
  assert.equal(mode(p), 0o600);
  assert.equal(mode(join(dir, 'money')), 0o700);
  const text = readFileSync(p, 'utf8');
  assert.equal(text.split('\n').filter(l => !l.startsWith('#')).join('\n'), '\n[plaid]\nclient_id = "cid"\nproduction_secret = "p\\"\\\\s"\n\n[items]\n"item-a" = "ta"\n"item-b" = "tb"\n');
  assert.doesNotMatch(text, /telegram|sandbox_secret|blank|simplefin/);
  assert.deepEqual(plain(secrets.load(dir)), { plaid: { client_id: 'cid', production_secret: 'p"\\s' }, items: { 'item-a': 'ta', 'item-b': 'tb' } });
  assert.deepEqual(readdirSync(join(dir, 'money')), ['secrets.toml'], 'no temp file left');
  assert.throws(() => secrets.write(dir, { items: { a: 'line\nbreak' } }), /line break/);
  assert.equal(readFileSync(p, 'utf8'), text, 'a refused write leaves the file as it was');
  assert.deepEqual(readdirSync(join(dir, 'money')), ['secrets.toml']);
});

// Value: protects=merging a token or a SimpleFIN URL in, and forgetting one, without touching the rest; fails_when=update drops a section, removeItem leaves the token, or the readers disagree with the file; why_new=the port is new; seam=the file on disk; no_claim=-
test('update merges, removeItem forgets one item, and the readers', () => {
  const dir = scratch();
  assert.deepEqual(secrets.load(dir), {}, 'no file, no secrets');
  assert.deepEqual(secrets.plaidAuth(dir), { client_id: '', secret: '' });
  secrets.write(dir, {});
  writeFileSync(secrets.secretsPath(dir), FINNAMON_FILE); // a Finnamon file dropped in as it is
  secrets.update(dir, { items: { 'item-c': 'tc' }, simplefin: { 'simplefin:1': 'https://u:p@bridge.example/simplefin' } });
  const s = plain(secrets.load(dir));
  assert.deepEqual(Object.keys(s), ['plaid', 'items', 'simplefin'], 'Finnamon\'s [telegram] is never written back');
  assert.deepEqual(s.items, { 'item-a': 'access-production-a', 'item-b': 'access-production-b', 'item-c': 'tc' });
  assert.deepEqual(secrets.plaidAuth(dir), { client_id: 'cid-123', secret: 'prod-"quoted"-\\slash' });
  assert.deepEqual(secrets.plaidAuth(dir, 'sandbox'), { client_id: 'cid-123', secret: '' });
  assert.equal(secrets.itemToken(dir, 'item-c'), 'tc');
  assert.equal(secrets.simplefinUrl(dir, 'simplefin:1'), 'https://u:p@bridge.example/simplefin');
  secrets.removeItem(dir, 'item-a');
  secrets.removeItem(dir, 'simplefin:1');
  assert.deepEqual(secrets.itemTokens(dir), { 'item-b': 'access-production-b', 'item-c': 'tc' });
  assert.equal(secrets.simplefinUrl(dir, 'simplefin:1'), null);
  assert.doesNotMatch(readFileSync(secrets.secretsPath(dir), 'utf8'), /simplefin|access-production-a/);
  assert.equal(mode(secrets.secretsPath(dir)), 0o600);
  assert.equal(secrets.plaidEnv({}), 'production');
  assert.equal(secrets.plaidEnv({ STAR_QUEST_PLAID_ENV: 'sandbox' }), 'sandbox');
});
