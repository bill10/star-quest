// The environment Vega and the workers start in, ported from Agent 007: a UTF-8 locale when the
// server has none (A7 lib/helpers.js:484-487), no channel plugins in a worker (A7 server/agent-mcp.js:121-122),
// and each agent's folder pre-trusted in ~/.claude.json (A7 server/claude-trust.js). Every test that touches a
// .claude.json runs against a scratch HOME: the real ~/.claude.json is never read or written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { agentEnv } from '../server/env.js';
import { CHANNEL_PLUGINS, claudeWorker } from '../server/quests.js';
import { pretrust, trustClaudeFolder } from '../server/claude-trust.js';
import { startServer } from '../server/index.js';
import { fakeRepo, NO_SKILLS } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};

// Value: protects=box-drawing and emoji in agents started by a detached restart (Settings' Update) with no locale; fails_when=agentEnv stops adding LANG, or overrides a locale the user set; seam=agentEnv's env argument; no_claim=how Claude Code renders under each locale
test('agentEnv: a UTF-8 LANG only when no locale is set, as Agent 007 ptyEnv', () => {
  assert.equal(agentEnv({}, { PATH: '/bin' }).LANG, 'en_US.UTF-8');
  assert.equal(agentEnv({}, { LANG: 'de_DE.UTF-8' }).LANG, 'de_DE.UTF-8');
  assert.equal(agentEnv({}, { LC_ALL: 'C' }).LANG, undefined);
  assert.equal(agentEnv({}, { LC_CTYPE: 'UTF-8' }).LANG, undefined);
  assert.equal(agentEnv({}, { LANG: '' }).LANG, 'en_US.UTF-8', 'empty is unset');
  assert.equal(agentEnv({ LANG: 'fr_FR.UTF-8' }, {}).LANG, 'fr_FR.UTF-8', 'extra still wins');
});

// Value: protects=the user's Telegram/Discord bot from a worker polling it, and the money store from a worker; fails_when=claudeWorker drops --settings or --strict-mcp-config, a plugin leaves the list, or --settings lands where --mcp-config eats it; seam=claudeWorker's argv; no_claim=Claude Code honouring enabledPlugins (A7 checked it with `claude --settings ... plugin list`)
test('claudeWorker: the channel plugins are off for workers, by flag settings', () => {
  const { args } = claudeWorker({ prompt: 'Quest: x', model: 'opus', mcpConfig: '/w.json' });
  assert.deepEqual(args.slice(0, 2), ['--mcp-config', '/w.json']);
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.deepEqual(settings.enabledPlugins, {
    'telegram@claude-plugins-official': false, 'discord@claude-plugins-official': false,
    'imessage@claude-plugins-official': false, 'fakechat@claude-plugins-official': false,
  });
  assert.equal(CHANNEL_PLUGINS.length, 4);
  assert.equal(args[2], '--strict-mcp-config', 'only the MCP servers Star Quest hands it: never one of Vega\'s or the user\'s');
  assert.ok(settings.permissions.deny.some(r => r.startsWith('Read(') && r.endsWith('/.star-quest/money/**)')));
  assert.equal(settings.hooks.PreToolUse[0].matcher, '*');
  assert.equal(args.at(-1), 'Quest: x', 'the prompt stays last');
});

// --- trustClaudeFolder, mirroring Agent 007's test/claude-trust.test.js
const scratch = () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sq-trust-')));
  const wt = join(home, 'worktrees', 'Moth');
  mkdirSync(wt, { recursive: true });
  return { home, wt, file: join(home, '.claude.json'), cleanup: () => rmSync(home, { recursive: true, force: true }) };
};
const tmps = home => readdirSync(home).filter(f => f.includes('.tmp'));

// Value: protects=the user's ~/.claude.json (Claude Code's whole config) while adding one trust entry; fails_when=a write drops or reorders keys, changes the mode, leaves a temp file, or rewrites a file it doesn't understand; seam=the home/env options (scratch HOME); no_claim=a race with a running Claude Code (the screen answer covers it)
test('trustClaudeFolder adds one entry, keeps the rest, and leaves odd files alone', () => {
  const s = scratch();
  try {
    const before = { numStartups: 9, theme: 'light', projects: { '/elsewhere': { hasTrustDialogAccepted: false, allowedTools: ['Bash'] } }, userID: 'u1' };
    writeFileSync(s.file, JSON.stringify(before, null, 2), { mode: 0o600 });
    assert.equal(trustClaudeFolder(s.wt, { home: s.home, env: {} }), true);
    const after = JSON.parse(readFileSync(s.file, 'utf8'));
    assert.deepEqual(after, { ...before, projects: { ...before.projects, [s.wt]: { hasTrustDialogAccepted: true } } });
    assert.deepEqual(Object.keys(after), Object.keys(before));
    assert.equal(statSync(s.file).mode & 0o777, 0o600);
    assert.deepEqual(tmps(s.home), []);

    // an existing entry keeps its fields
    writeFileSync(s.file, JSON.stringify({ projects: { [s.wt]: { allowedTools: ['Read'] } } }));
    trustClaudeFolder(s.wt, { home: s.home, env: {} });
    assert.deepEqual(JSON.parse(readFileSync(s.file, 'utf8')).projects[s.wt], { allowedTools: ['Read'], hasTrustDialogAccepted: true });

    // the real path, as claude sees its cwd
    writeFileSync(s.file, '{}');
    trustClaudeFolder(join(s.wt, '..', 'Moth'), { home: s.home, env: {} });
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(s.file, 'utf8')).projects), [s.wt]);

    // already trusted: not rewritten
    const text = JSON.stringify({ projects: { [s.wt]: { hasTrustDialogAccepted: true } } });
    writeFileSync(s.file, text);
    assert.equal(trustClaudeFolder(s.wt, { home: s.home, env: {} }), true);
    assert.equal(readFileSync(s.file, 'utf8'), text);

    // malformed: left exactly as it was
    const saved = console.error;
    console.error = () => {};
    try {
      for (const bad of ['{"projects": {', '[1,2]', 'null', '{"projects": [1]}', '{"projects": "x"}', `{"projects": {${JSON.stringify(s.wt)}: "x"}}`]) {
        writeFileSync(s.file, bad);
        assert.equal(trustClaudeFolder(s.wt, { home: s.home, env: {} }), false, bad);
        assert.equal(readFileSync(s.file, 'utf8'), bad);
      }
    } finally { console.error = saved; }
    assert.deepEqual(tmps(s.home), []);
  } finally { s.cleanup(); }
});

// Value: protects=dotfiles setups, CLAUDE_CONFIG_DIR profiles, a crash's leftovers and a fresh install; fails_when=the symlink is replaced by a file, the wrong .claude.json is written, a stale temp file is written through, or a missing file is created or complained about; seam=home/env options; no_claim=Windows
test('trustClaudeFolder: symlinks, CLAUDE_CONFIG_DIR, a stale temp file, and no file at all', () => {
  const s = scratch();
  try {
    const real = join(s.home, 'dotfiles.json');
    writeFileSync(real, '{"theme":"dark"}');
    symlinkSync(real, s.file);
    assert.equal(trustClaudeFolder(s.wt, { home: s.home, env: {} }), true);
    assert.ok(lstatSync(s.file).isSymbolicLink());
    assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), { theme: 'dark', projects: { [s.wt]: { hasTrustDialogAccepted: true } } });
    rmSync(s.file); rmSync(real);

    const dir = join(s.home, 'profile');
    mkdirSync(dir);
    writeFileSync(join(dir, '.claude.json'), '{}');
    writeFileSync(s.file, '{}');
    assert.equal(trustClaudeFolder(s.wt, { home: s.home, env: { CLAUDE_CONFIG_DIR: dir } }), true);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8')).projects[s.wt], { hasTrustDialogAccepted: true });
    assert.equal(readFileSync(s.file, 'utf8'), '{}');
    rmSync(dir, { recursive: true });

    rmSync(s.file);
    writeFileSync(s.file, '{}', { mode: 0o600 });
    writeFileSync(`${s.file}.star-quest-${process.pid}.tmp`, 'junk', { mode: 0o644 });
    assert.equal(trustClaudeFolder(s.wt, { home: s.home, env: {} }), true);
    assert.equal(statSync(s.file).mode & 0o777, 0o600);
    assert.deepEqual(tmps(s.home), []);
    rmSync(s.file);

    const errors = [], saved = console.error;
    console.error = (...a) => errors.push(a.join(' '));
    try { assert.equal(trustClaudeFolder(s.wt, { home: s.home, env: {} }), false); } finally { console.error = saved; }
    assert.deepEqual(errors, []);
    assert.deepEqual(readdirSync(s.home), ['worktrees']);
  } finally { s.cleanup(); }
});

// Value: protects=a worker (or Vega) left at the trust dialog after a slow start; fails_when=a spawn stops pre-trusting its folder, trusts a scripted agent into ~/.claude.json, or drops the channel plugins / locale from the real spawn; why_new=only the 60 s screen answer existed; seam=a stand-in `claude` on PATH and a scratch HOME (CLAUDE_CONFIG_DIR unset), so the default pretrust runs for real; no_claim=Claude Code reading the entry (A7 verified it against claude 2.1.282)
test('Billion and each worker start pre-trusted, with a locale, and only workers lose the channel plugins', async () => {
  const s = scratch();
  const bin = join(s.home, 'bin'), seen = join(s.home, 'seen');
  mkdirSync(bin); mkdirSync(seen);
  // records its folder, LANG and argv, then waits as an agent would
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\n[ "$1" = auth ] && { echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0; } # Vega's preflight asks first\nf="${seen}/$(basename "$PWD")"\necho "LANG=$LANG" > "$f.tmp"\nprintf '%s\\n' "$@" >> "$f.tmp"\nmv "$f.tmp" "$f"\nexec sleep 1000\n`, { mode: 0o755 });
  writeFileSync(s.file, JSON.stringify({ theme: 'dark' }), { mode: 0o600 });
  const saved = { ...process.env };
  Object.assign(process.env, { HOME: s.home, PATH: `${bin}:${process.env.PATH}` });
  for (const k of ['CLAUDE_CONFIG_DIR', 'LANG', 'LC_ALL', 'LC_CTYPE']) delete process.env[k];
  const configDir = join(s.home, 'sq'), repo = fakeRepo('trustcheck');
  let app;
  try {
    assert.equal(pretrust(s.wt, process.execPath), false, 'a scripted agent is never trusted');
    assert.equal(readFileSync(s.file, 'utf8'), JSON.stringify({ theme: 'dark' }));

    app = await startServer({ skills: NO_SKILLS, configDir, port: 0,
      billion: { command: ({ mcpConfig }) => ({ file: 'claude', args: ['--mcp-config', mcpConfig, 'hello'] }) },
      quests: { gh: async () => '{}' } }); // the worker is the real claudeWorker
    app.quests.addRepo(repo.dir);
    const { card } = app.quests.post({ title: 'Check trust', repo: 'trustcheck' });
    await until(() => app.quests.read(card.id)?.worktree);
    const wt = app.quests.read(card.id).worktree;
    const billionDir = realpathSync(join(configDir, 'billion'));
    await until(() => existsSync(join(seen, 'billion')) && existsSync(join(seen, wt.split('/').pop())));

    const projects = JSON.parse(readFileSync(s.file, 'utf8')).projects;
    assert.equal(projects[billionDir]?.hasTrustDialogAccepted, true, 'Vega\'s folder');
    assert.equal(projects[realpathSync(wt)]?.hasTrustDialogAccepted, true, 'the worker\'s worktree');
    assert.equal(JSON.parse(readFileSync(s.file, 'utf8')).theme, 'dark');

    const billionRun = readFileSync(join(seen, 'billion'), 'utf8').split('\n');
    const workerRun = readFileSync(join(seen, wt.split('/').pop()), 'utf8').split('\n');
    assert.equal(billionRun[0], 'LANG=en_US.UTF-8');
    assert.equal(workerRun[0], 'LANG=en_US.UTF-8');
    assert.ok(!billionRun.join('\n').includes('enabledPlugins'), 'Vega keeps its channel plugins');
    const settings = JSON.parse(workerRun[workerRun.indexOf('--settings') + 1]);
    assert.equal(settings.enabledPlugins['telegram@claude-plugins-official'], false);
    // The money ban (server/guard.js) rides in the same spawn: only Star Quest's MCP servers, the deny rules, the guard hook
    assert.ok(workerRun.includes('--strict-mcp-config'), 'a worker gets Star Quest\'s MCP servers and no others');
    assert.ok(settings.permissions.deny.includes(`Read(/${join(configDir, 'money')}/**)`), 'the money store, in this server\'s config dir');
    assert.ok(settings.permissions.deny.includes(`Read(/${join(configDir, 'mcp')}/**)`), 'the agents\' tokens');
    assert.ok(settings.permissions.deny.includes('Read(~/.finnamon/**)'));
    assert.match(settings.hooks.PreToolUse[0].hooks[0].command, new RegExp(`guard\\.js' '--scope' 'worker' '--config-dir' '${configDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`));
  } finally {
    await app?.close();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    repo.cleanup();
    s.cleanup();
  }
});
