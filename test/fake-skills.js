// A scratch HOME for the Skills page (server/skill-packages.js) and stubbed installers: no git clone, no
// npx, no claude plugin install ever runs. fakeInstaller does what each would leave on disk, from the
// catalog's skill lists: git clone makes the folder, gstack's setup links its skills out, the skills CLI
// adds (or removes) skills and their lock entries, claude plugin installs (or uninstalls) a plugin, npm and codegraph
// put CodeGraph's command and MCP server in place (no real npm, codegraph or claude mcp runs).
// fail: { step: 'clone' | 'setup' | 'skills' | 'plugin' | 'npm' | 'codegraph' } makes that step fail after leaving half its work.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { readCatalog } from '../server/skill-packages.js';

export const skill = (dir, name, description, folder = name) => {
  mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, folder, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`);
};
const json = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const catalogSkills = id => (readCatalog().find(c => c.id === id)?.branches ?? []).flatMap(([, l]) => l);

// installer(file, args, { cwd, env }) -> { code, out }, as runCommand
export function fakeInstaller({ fail = null, calls = [], plugins = {} } = {}) {
  return async (file, args, { cwd, env } = {}) => {
    calls.push([file, ...args]);
    const home = env.HOME, claude = env.CLAUDE_CONFIG_DIR || join(home, '.claude'), skills = join(claude, 'skills');
    const agents = join(home, '.agents'), lockFile = join(agents, '.skill-lock.json');
    mkdirSync(skills, { recursive: true });
    await new Promise(r => setTimeout(r, 30));
    if (file === 'git' && args[0] === 'clone') {
      const at = args.at(-1);
      if (!/garrytan\/gstack/.test(args.at(-2))) return { code: 128, out: 'fatal: repository not found' };
      mkdirSync(at, { recursive: true });
      if (fail?.step === 'clone') return { code: 128, out: 'Cloning into gstack...\nfatal: unable to access \'https://github.com/garrytan/gstack.git/\': Could not resolve host: github.com' };
      for (const [name, line] of catalogSkills('gstack')) skill(at, name, `${line} (gstack)`);
      return { code: 0, out: '' };
    }
    if (file === './setup') {
      const made = readdirSync(cwd).filter(n => existsSync(join(cwd, n, 'SKILL.md')));
      for (const [i, n] of made.entries()) {
        if (fail?.step === 'setup' && i === 3) return { code: 1, out: 'gstack setup: bun is required (https://bun.sh)' };
        if (!existsSync(join(skills, n))) symlinkSync(join(cwd, n), join(skills, n));
      }
      return { code: 0, out: 'gstack ready' };
    }
    if (file === 'npx' && args[1] === 'skills' && args[2] === 'add') {
      const source = args[3], list = catalogSkills(source);
      if (!list.length) return { code: 1, out: `No skills found in ${source}` };
      const lock = json(lockFile) ?? { version: 3, skills: {} };
      for (const [i, [name, line]] of list.entries()) {
        if (fail?.step === 'skills' && i === 2) { writeFileSync(lockFile, JSON.stringify(lock)); return { code: 1, out: 'Error: network timeout' }; }
        skill(join(agents, 'skills'), name, line);
        if (!existsSync(join(skills, name))) symlinkSync(join(agents, 'skills', name), join(skills, name));
        lock.skills[name] = { source, sourceType: 'github' };
        mkdirSync(agents, { recursive: true });
        writeFileSync(lockFile, JSON.stringify(lock));
      }
      return { code: 0, out: `Installed ${list.length} skills` };
    }
    if (file === 'npx' && args[1] === 'skills' && args[2] === 'remove') {
      const names = args.slice(3).filter(a => !a.startsWith('-') && a !== 'claude-code');
      const lock = json(lockFile) ?? { skills: {} };
      for (const n of names) { rmSync(join(skills, n), { recursive: true, force: true }); rmSync(join(agents, 'skills', n), { recursive: true, force: true }); delete lock.skills[n]; }
      writeFileSync(lockFile, JSON.stringify(lock));
      return { code: 0, out: '' };
    }
    if (file === 'claude' && args[0] === 'plugin') {
      const id = args[2], file2 = join(claude, 'plugins', 'installed_plugins.json'), all = json(file2) ?? { version: 2, plugins: {} };
      const at = join(claude, 'plugins', 'cache', id);
      if (args[1] === 'install') {
        for (const [name, line] of plugins[id] ?? [[id.split('@')[0], 'A plugin skill.']]) skill(join(at, 'skills'), name, line);
        all.plugins[id] = [{ scope: 'user', installPath: at }];
        mkdirSync(join(claude, 'plugins'), { recursive: true });
        writeFileSync(file2, JSON.stringify(all));
        if (fail?.step === 'plugin') return { code: 1, out: 'Plugin install failed: hook script missing' };
      } else { delete all.plugins[id]; rmSync(at, { recursive: true, force: true }); writeFileSync(file2, JSON.stringify(all)); }
      return { code: 0, out: '' };
    }
    // CodeGraph (kind cli): npm puts the codegraph command on a fake PATH (a marker file); its install writes Claude
    // Code's MCP config, a CLAUDE.md section and its permission; claude mcp get reads the config back
    const bin = join(home, '.fake-bin'), claudeJson = join(claude, '.claude.json');
    const pkgs = c => (readCatalog().filter(x => x.install.kind === 'cli' && x.install.npm === c));
    if (file === 'npm' && args[1] === '-g' && pkgs(args[2]).length) {
      if (args[0] === 'install') {
        if (fail?.step === 'npm') return { code: 1, out: 'npm error code EACCES\nnpm error permission denied' };
        mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, pkgs(args[2])[0].install.bin), '');
      } else rmSync(join(bin, pkgs(args[2])[0].install.bin), { force: true });
      return { code: 0, out: '' };
    }
    if (file === 'codegraph') {
      if (!existsSync(join(bin, 'codegraph'))) throw Object.assign(new Error('spawn codegraph ENOENT'), { code: 'ENOENT' });
      if (args[0] === '--version') return { code: 0, out: '1.2.0' };
      if (args[0] === 'telemetry') { mkdirSync(join(home, '.codegraph'), { recursive: true }); writeFileSync(join(home, '.codegraph', 'telemetry.json'), JSON.stringify({ enabled: args[1] !== 'off', env: env.CODEGRAPH_TELEMETRY })); return { code: 0, out: '' }; }
      const cfg = json(claudeJson) ?? {}, settings = join(claude, 'settings.json'), md = join(claude, 'CLAUDE.md');
      const set = json(settings) ?? {};
      if (args[0] === 'install') {
        cfg.mcpServers = { ...cfg.mcpServers, codegraph: { type: 'stdio', command: 'codegraph', args: ['serve', '--mcp'] } };
        writeFileSync(claudeJson, JSON.stringify(cfg));
        if (fail?.step === 'codegraph') return { code: 1, out: 'Configuring Claude Code...\nError: could not write permissions' };
        writeFileSync(md, `${existsSync(md) ? readFileSync(md, 'utf8') : ''}<!-- codegraph:start -->\nUse codegraph explore.\n<!-- codegraph:end -->\n`);
        writeFileSync(settings, JSON.stringify({ ...set, permissions: { allow: [...(set.permissions?.allow ?? []), 'mcp__codegraph__*'] } }));
        return { code: 0, out: 'CodeGraph configured for Claude Code' };
      }
      if (args[0] === 'uninstall') {
        if (cfg.mcpServers) delete cfg.mcpServers.codegraph;
        if (existsSync(claudeJson)) writeFileSync(claudeJson, JSON.stringify(cfg));
        if (existsSync(md)) writeFileSync(md, readFileSync(md, 'utf8').replace(/<!-- codegraph:start -->[\s\S]*?<!-- codegraph:end -->\n/, ''));
        if (set.permissions?.allow) writeFileSync(settings, JSON.stringify({ ...set, permissions: { ...set.permissions, allow: set.permissions.allow.filter(a => a !== 'mcp__codegraph__*') } }));
        if (!args.includes('--keep-cli')) rmSync(join(bin, 'codegraph'), { force: true });
        return { code: 0, out: '' };
      }
    }
    if (file === 'claude' && args[0] === 'mcp' && args[1] === 'get') {
      return Object.hasOwn(json(claudeJson)?.mcpServers ?? {}, args[2]) ? { code: 0, out: `${args[2]}:\n  Scope: User config` } : { code: 1, out: `No MCP server found with name: ${args[2]}` };
    }
    return { code: 127, out: `${file}: not stubbed` };
  };
}

// A HOME with a few packages: your own skills, the synced Anthropic ones, marketingskills and impeccable (the skills
// CLI), a plugin; gstack, HyperFrames and Remotion not installed. Every path under a temp dir.
export async function fakeSkillsHome({ withPlugin = true } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sq-skills-home-'))), claude = join(home, '.claude'), skills = join(claude, 'skills');
  skill(skills, 'release-notes', 'Writes release notes from merged PRs.');
  skill(skills, 'proofread', 'Proofreads a page for typos and tone.');
  skill(skills, 'csv-data-summarizer', 'Sums up a CSV in a few lines.');
  const synced = join(skills, 'synced', 'acct-1');
  for (const [n, d] of [['docx', 'Writes and edits Word documents.'], ['pdf', 'Reads a PDF, fills in a form.'], ['pptx', 'Builds a slide deck.'], ['xlsx', 'Builds a spreadsheet with working formulas.'], ['deep-research', 'A sourced answer to a hard question.'], ['skill-creator', 'Writes a new skill and tests that it triggers.']]) skill(synced, n, d);
  writeFileSync(join(synced, 'manifest.json'), '{"skills":[]}');
  const env = { HOME: home };
  const run = fakeInstaller({ plugins: { 'tidy@market': [['tidy', 'Finds the smallest change that works.'], ['tidy-audit', 'Lists what in the codebase can go.']] } });
  await run('npx', ['-y', 'skills', 'add', 'coreyhaines31/marketingskills', '-g', '-a', 'claude-code', '-y'], { env });
  await run('npx', ['-y', 'skills', 'add', 'pbakaus/impeccable', '-g', '-a', 'claude-code', '-y'], { env });
  if (withPlugin) await run('claude', ['plugin', 'install', 'tidy@market'], { env });
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: withPlugin ? { 'tidy@market': true } : {} }));
  return { home, claude, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}
