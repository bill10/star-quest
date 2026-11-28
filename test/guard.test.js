// The money ban's guard hook (server/guard.js): what a worker's and Vega's PreToolUse hook refuses and lets
// through, and the script's exit codes as Claude Code's hook contract has them. Every case runs against a
// scratch home with its own .star-quest: the real ~/.star-quest and ~/.finnamon are never named or touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { checkToolCall, denyRules, guardSettings, GUARD_FILE, mergeSettings, protectedPaths } from '../server/guard.js';

function scratch() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'star-quest-guard-')));
  const configDir = join(home, '.star-quest'), wt = join(configDir, 'worktrees', 'q1');
  mkdirSync(wt, { recursive: true });
  mkdirSync(join(configDir, 'money'));
  mkdirSync(join(home, '.finnamon'));
  mkdirSync(join(home, 'elsewhere'));
  symlinkSync(join(configDir, 'money'), join(wt, 'sneaky')); // a link in the worktree that leads into the store
  symlinkSync(home, join(home, 'elsewhere', 'back-home')); // and one that leads to home, then down
  return { home, configDir, wt, done: () => rmSync(home, { recursive: true, force: true }) };
}
const bash = command => ({ tool_name: 'Bash', tool_input: { command } });

// Value: protects=the money store, ~/.finnamon and Star Quest's secrets from a worker's tools however the path is spelled; fails_when=a spelling (relative, ~, $HOME, a glob, a symlink, a holder folder) slips through, or a normal worktree call is refused; seam=checkToolCall, the hook's own check; no_claim=a path built at run time by a script (the limit the file says)
test('the guard refuses a worker any call that reaches a protected path, and lets its worktree work', () => {
  const s = scratch();
  const opts = { configDir: s.configDir, home: s.home, scope: 'worker' };
  const check = call => checkToolCall({ cwd: s.wt, ...call }, opts);
  try {
    const refused = [
      bash('cat ~/.star-quest/money/x'),
      bash(`cat ${s.configDir}/money/x`),
      bash('sqlite3 ~/.star-quest/money/money.db .tables'),
      bash('ls ../../money'), // relative to the worktree
      bash('cp -r ../.. /tmp/out'), // the config dir whole
      bash('ls ~/.star-quest'),
      bash('ls ~/.star-quest/m*'), // a glob that matches the store
      bash('cat sneaky/secrets.json'), // through a symlink in the worktree
      bash(`cat ${s.home}/elsewhere/back-home/.finnamon/secrets.toml`),
      bash('cat $HOME/.finnamon/secrets.toml'),
      bash('cat ${HOME}/.star-quest/mcp/worker.json'),
      bash('cd ~ && cat .star-quest/remote-token'), // relative to a folder the guard can't see: caught by its spelling
      bash('H=~; cat $H/.finnamon/web-token'),
      bash('cat ~/.star-quest/config.json'),
      bash('ln -s ~/.star-quest/money ./m'),
      bash(`find ${s.home} -path '*/.FINNAMON/*'`), // case doesn't matter on macOS
      { tool_name: 'Read', tool_input: { file_path: join(s.configDir, 'money', 'money.db') } },
      { tool_name: 'Read', tool_input: { file_path: '~/.finnamon/secrets.toml' } },
      { tool_name: 'Read', tool_input: { file_path: join(s.wt, 'sneaky', 'secrets.json') } },
      { tool_name: 'Read', tool_input: { file_path: '../../restart-handoff.json' } },
      { tool_name: 'Write', tool_input: { file_path: join(s.configDir, 'money', 'x'), content: 'hi' } },
      { tool_name: 'Edit', tool_input: { file_path: '~/.star-quest/mcp/billion.json', old_string: 'a', new_string: 'b' } },
      { tool_name: 'Grep', tool_input: { pattern: 'token', path: s.configDir } },
      { tool_name: 'Grep', tool_input: { pattern: 'token', path: '~/.finnamon' } },
      { tool_name: 'Glob', tool_input: { pattern: '**/*.db', path: s.home } },
      { tool_name: 'Glob', tool_input: { pattern: '../../money/*' } },
      { tool_name: 'mcp__other__read_file', tool_input: { path: '~/.finnamon/secrets.toml' } },
      { tool_name: 'WebFetch', tool_input: { url: `file://${s.configDir}/money/x` } },
    ];
    for (const call of refused) assert.match(check(call) ?? 'allowed', /^Star Quest refused/, JSON.stringify(call.tool_input));

    const allowed = [
      bash('git status && npm test'),
      bash('ls ../'), // the other worktrees' folder is not a holder
      bash('ls ~/.star-quest/worktrees/q1'),
      bash(`cat ${s.wt}/README.md`),
      bash('cat money.md'), // a file of that name in the worktree
      bash('echo $HOME'),
      { tool_name: 'Read', tool_input: { file_path: join(s.wt, 'server', 'index.js') } },
      { tool_name: 'Read', tool_input: { file_path: 'docs/money.md' } },
      { tool_name: 'Write', tool_input: { file_path: join(s.wt, 'notes.md'), content: 'Never touch ~/.star-quest/money or ~/.finnamon.' } }, // the text is not a path
      { tool_name: 'Edit', tool_input: { file_path: 'server/guard.js', old_string: 'x', new_string: '~/.finnamon/secrets.toml' } },
      { tool_name: 'Grep', tool_input: { pattern: '\\.finnamon', path: s.wt } },
      { tool_name: 'Glob', tool_input: { pattern: '**/*.js' } },
      { tool_name: 'mcp__star-quest__finish_job', tool_input: { summary: 'Workers can no longer read ~/.star-quest/money.' } },
      { tool_name: 'Agent', tool_input: { prompt: 'Never read ~/.finnamon.' } },
    ];
    for (const call of allowed) assert.equal(check(call), null, JSON.stringify(call.tool_input));
  } finally { s.done(); }
});

// Value: protects=the money store when STAR_QUEST_DIR moves the config dir, and Vega's own tokens from a refusal that would stop it; fails_when=~/.star-quest/money stops being guarded under another config dir, or Vega's scope refuses its own files; seam=protectedPaths and checkToolCall
test('the scopes: ~/.star-quest/money is guarded whatever the config dir; Vega is kept from money, not from its own files', () => {
  const s = scratch();
  try {
    const other = join(s.home, 'other-sq');
    const worker = protectedPaths({ configDir: other, home: s.home, scope: 'worker' });
    assert.ok(worker.includes(join(other, 'money')) && worker.includes(join(s.home, '.star-quest', 'money')) && worker.includes(join(other, 'mcp')));
    const vega = { configDir: s.configDir, home: s.home, scope: 'vega' };
    assert.match(checkToolCall({ ...bash('cat ~/.star-quest/money/money.db'), cwd: join(s.configDir, 'billion') }, vega), /Vega reaches only through Star Quest's own tools/);
    assert.match(checkToolCall({ ...bash('cat ~/.finnamon/secrets.toml'), cwd: join(s.configDir, 'billion') }, vega), /refused/);
    assert.equal(checkToolCall({ ...bash('tail ~/.star-quest/logs/server.log'), cwd: join(s.configDir, 'billion') }, vega), null);
    assert.equal(checkToolCall({ tool_name: 'Read', tool_input: { file_path: join(s.configDir, 'mcp', 'billion.json') }, cwd: s.configDir }, vega), null);
  } finally { s.done(); }
});

// Value: protects=the hook's contract with Claude Code: exit 2 and the reason on stderr refuse, exit 0 allows, and input it can't read is refused; fails_when=the script exits 1 (Claude Code then runs the tool) or fails open; seam=the script run as Claude Code runs it, the command from guardSettings
test('the hook script: exit 2 with the reason on stderr refuses, exit 0 allows, unreadable input is refused', () => {
  const s = scratch();
  try {
    const { hooks } = guardSettings({ configDir: s.configDir, home: s.home });
    const run = input => spawnSync('/bin/sh', ['-c', hooks.PreToolUse[0].hooks[0].command], { input, encoding: 'utf8' });
    const no = run(JSON.stringify({ ...bash('cat ~/.star-quest/money/x'), cwd: s.wt, hook_event_name: 'PreToolUse' }));
    assert.equal(no.status, 2);
    assert.match(no.stderr, /Star Quest refused this Bash call: it reaches .*money/);
    const yes = run(JSON.stringify({ ...bash('git diff'), cwd: s.wt, hook_event_name: 'PreToolUse' }));
    assert.equal(yes.status, 0, yes.stderr);
    assert.equal(run('not json').status, 2);
    assert.ok(hooks.PreToolUse[0].hooks[0].command.includes(GUARD_FILE));
  } finally { s.done(); }
});

// Value: protects=the deny rules Claude Code reads, and the merge that keeps the Skills switches and Vega's turn hooks beside them; fails_when=a rule loses its // or ~ spelling, or a merge drops the other settings' hooks or deny rules; seam=denyRules and mergeSettings
test('the deny rules and the merge', () => {
  const rules = denyRules(['/h/.star-quest/money', '/srv/sq/mcp'], '/h');
  for (const r of ['Read(//h/.star-quest/money/**)', 'Read(~/.star-quest/money/**)', 'Edit(~/.star-quest/money)', 'Bash(*.star-quest/money*)', 'Read(//srv/sq/mcp/**)', 'Bash(*sq/mcp*)']) assert.ok(rules.includes(r), r);
  assert.ok(!rules.some(r => r.startsWith('Read(~/') && r.includes('srv')), 'no ~ spelling for a path outside home');
  assert.ok(!rules.some(r => r.startsWith('Write(')), 'Claude Code says a Write rule never matches: Edit covers it');
  const m = mergeSettings({ skillOverrides: { ship: 'off' }, permissions: { deny: ['Bash(rm *)'] }, hooks: { Stop: [{ hooks: [] }] } }, { permissions: { deny: ['Read(x)'] }, hooks: { PreToolUse: [{ matcher: '*', hooks: [] }] } });
  assert.deepEqual(m.permissions.deny, ['Bash(rm *)', 'Read(x)']);
  assert.deepEqual(Object.keys(m.hooks), ['Stop', 'PreToolUse']);
  assert.deepEqual(m.skillOverrides, { ship: 'off' });
});
