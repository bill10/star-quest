// The star chart's backend (the Skills page): skills as packages, and what the page can do to them.
//
// A package is where a set of skills came from: gstack's folder, a skills-lock source
// (coreyhaines31/marketingskills), a plugin (plugin:<name>@<marketplace>), the skills synced from the
// user's claude.ai account (anthropic-skills), the ones that come with Claude Code (claude-code), the
// user's own loose skills (own), and each repo's own (repo:<path>). Each sits in a region (the user's
// groups, skill-families.json's "regions" and "packages"), its skills in branches.
//
// Install: a whole package, and only one from the catalog (templates/skill-catalog.json): never a URL
// the page sends. git: cloned into <claude dir>/skills/<folder>, then its setup; skills: the skills CLI;
// plugin: claude plugin install; cli: a command-line tool that plugs into Claude Code as an MCP server (CodeGraph),
// its npm package installed globally (unless the command was already there), then its own setup, checked with
// claude mcp get. A cli package has no skills: it counts as installed when its MCP server is in Claude Code's config
// (.claude.json) or Install recorded it, and its branches are the catalog's list of its MCP tools. builtin: part of Star
// Quest itself, nothing cloned or downloaded (Finance, docs/designs/money-v2.md): Install sets up what it keeps on this
// computer (Finance: <config dir>/money, the money store, 0700) and records it; it counts as installed only while
// recorded, so data kept after an Uninstall doesn't light the star. Its branches are the catalog's list of its tools.
// A failure undoes what it added (the folders and links that weren't there before, the lock entries, the plugin) and
// says why in plain words. One at a time.
// Uninstall: a whole package, removing what Install added. Claude Code's, the synced ones, the user's own
// and a repo's can't be uninstalled, only turned off. A builtin package's Uninstall is told whether to keep or delete
// its data (keepData), and refuses to guess.
//
// Turn off / on: per skill, for the agents Star Quest starts (Vega and the workers) only: kept in
// skill-switches.json in Star Quest's config dir and passed in each spawn's --settings as skillOverrides
// "off" (switchSettings). Never the user's ~/.claude/settings.json. Claude Code applies skillOverrides to
// user and built-in skills, not to plugin skills (Agent 007's server/skill-families.js header), so a
// plugin package is turned off whole, through enabledPlugins.
import { spawn } from 'child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, join, resolve, sep } from 'path';
import { fileURLToPath } from 'url';
import { familyChoices, familyOf, installedSkills, oneLine, readMap, OTHER } from './skills.js';
import { connect as moneyConnect, dbPath as moneyDb, moneyDir } from './money/store.js';
import { itemTokens as moneyItemTokens } from './money/secrets.js';

export const CATALOG_FILE = fileURLToPath(new URL('../templates/skill-catalog.json', import.meta.url));
export const RUN_TIMEOUT_MS = 5 * 60_000;
const LOCKED = { 'claude-code': 'builtin', 'anthropic-skills': 'synced', own: 'own' };

const json = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const folders = dir => { try { return readdirSync(dir).sort(); } catch { return []; } };
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;
const bare = name => String(name).split(':').pop();
const mcpOf = c => (c?.install.kind === 'cli' && typeof c.install.mcp === 'string' ? c.install.mcp : null);
const isBuiltin = c => c?.install.kind === 'builtin';
// A builtin package's data folder, by what it keeps (only "money" so far): <config dir>/money
// Banks linked through Plaid: their access tokens in secrets.toml. 0 when there's none, or the file can't be read
const plaidCount = configDir => { try { return Object.keys(moneyItemTokens(configDir)).length; } catch { return 0; } };
const dataDirOf = (c, configDir) => (isBuiltin(c) && c.install.data === 'money' ? moneyDir(configDir) : null);
const atomic = (file, data) => { writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1), { mode: 0o600 }); renameSync(`${file}.tmp`, file); };

export function readCatalog(file = CATALOG_FILE) {
  const list = json(file)?.packages;
  return Array.isArray(list) ? list.filter(p => p && typeof p.id === 'string' && p.install && typeof p.install.kind === 'string') : [];
}

// The switches: { off: [skill names], pluginsOff: [plugin ids] }
export function readSwitches(configDir) {
  const s = json(join(configDir, 'skill-switches.json')) ?? {};
  const names = v => (Array.isArray(v) ? [...new Set(v.filter(n => typeof n === 'string' && n))] : []);
  return { off: names(s.off), pluginsOff: names(s.pluginsOff) };
}
export function writeSwitches(configDir, s) { atomic(join(configDir, 'skill-switches.json'), { off: [...new Set(s.off)].sort(), pluginsOff: [...new Set(s.pluginsOff)].sort() }); }

// The switches as Claude Code settings, for a spawn's --settings
export function switchSettings({ off = [], pluginsOff = [] }) {
  return {
    ...(off.length ? { skillOverrides: Object.fromEntries(off.map(n => [n, 'off'])) } : {}),
    ...(pluginsOff.length ? { enabledPlugins: Object.fromEntries(pluginsOff.map(id => [id, false])) } : {}),
  };
}

// A package's key for an installed skill
function packageKey(s) {
  if (s.plugin) return `plugin:${s.plugin}`;
  if (s.repo) return `repo:${basename(s.repo)}`; // by folder name: no path reaches the page
  if (s.source === 'anthropic-skills') return 'anthropic-skills';
  return s.source || 'own';
}

const claudeDirOf = (home, claudeDir) => claudeDir ?? (process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(home, '.claude'));
// An MCP server in Claude Code's user config: ~/.claude.json, or <config dir>/.claude.json when Claude Code's dir is moved
function hasMcpServer(home, dir, name) {
  return [join(dir, '.claude.json'), join(home, '.claude.json')].some(f => Object.hasOwn(json(f)?.mcpServers ?? {}, name));
}

// The chart: { regions: [{ id, name, at, size }], packages: [...], families: [{ id, name, sigil }] }, every package with its branches of skills.
// A package: { id, name, from, about, region, installed, locked, plugin, off, canInstall, canUninstall, count, branches: [{ name, skills: [{ name, line, on, repo?, family? }] }] }
export function scanPackages({ configDir, home = homedir(), claudeDir, repos = [], catalog = readCatalog() }) {
  const dir = claudeDirOf(home, claudeDir);
  const map = readMap(configDir), sw = readSwitches(configDir), off = new Set(sw.off);
  const regions = map.regions.filter(r => r && typeof r.id === 'string' && typeof r.name === 'string')
    .map(r => ({ id: r.id, name: r.name, at: Array.isArray(r.at) ? r.at.map(Number) : [.5, .5], size: Array.isArray(r.size) ? r.size.map(Number) : [.3, .3] }));
  const regionIds = new Set(regions.map(r => r.id));
  const byKey = new Map();
  const gitFolders = catalog.filter(c => c.install.kind === 'git').map(c => c.install.folder);
  for (const s of installedSkills({ claudeDir: dir, agentsDir: join(home, '.agents'), repos, gitFolders: [...new Set(['gstack', ...gitFolders])] })) {
    const key = packageKey(s);
    if (!byKey.has(key)) byKey.set(key, { skills: [], plugin: s.plugin ?? null, repo: s.repo ?? null });
    byKey.get(key).skills.push(s);
  }
  // A cli package's MCP server, in Claude Code's config or recorded by its Install: installed with no skills
  const recorded = json(join(configDir, 'skill-installs.json')) ?? {};
  for (const c of catalog) if (mcpOf(c) && !byKey.has(c.id) && (hasMcpServer(home, dir, mcpOf(c)) || recorded[c.id]?.kind === 'cli')) byKey.set(c.id, { skills: [], mcp: true });
  // A builtin package (Finance): installed while its Install is recorded
  for (const c of catalog) if (isBuiltin(c) && !byKey.has(c.id) && recorded[c.id]?.kind === 'builtin') byKey.set(c.id, { skills: [], builtin: true });
  // Claude Code's own skills live in its binary: the map lists them
  const builtin = map.packages['claude-code']?.builtin;
  if (Array.isArray(builtin)) byKey.set('claude-code', { builtin, skills: builtin.flatMap(([, list]) => (Array.isArray(list) ? list : []).map(([name, line]) => ({ name, line, description: '' }))) });

  const fam = id => map.families[id]?.name ?? (id === OTHER ? 'Other' : id.replace(/^./, c => c.toUpperCase()));
  const pkg = (key, found) => {
    const cat = catalog.find(c => c.id === key || (c.install.kind === 'plugin' && `plugin:${c.install.plugin}` === key));
    const meta = map.packages[key] && typeof map.packages[key] === 'object' ? map.packages[key] : {};
    const installed = !!found;
    const plugin = found?.plugin ?? (cat?.install.kind === 'plugin' ? cat.install.plugin : null);
    const pluginOff = !!plugin && sw.pluginsOff.includes(plugin);
    const locked = LOCKED[key] ?? (key.startsWith('repo:') ? 'repo' : null);
    // Branches: the map's, else the catalog's, else the skills' families; the rest in More
    const named = Array.isArray(meta.branches) ? meta.branches : Array.isArray(meta.builtin) ? meta.builtin.map(([b, l]) => [b, l.map(x => x[0])])
      : cat?.branches ? cat.branches.map(([b, l]) => [b, l.map(x => (Array.isArray(x) ? x[0] : x))]) : null;
    const lineOf = name => cat?.branches?.flatMap(b => b[1]).find(x => Array.isArray(x) && x[0] === bare(name))?.[1] ?? '';
    const mcp = mcpOf(cat);
    const builtin = isBuiltin(cat);
    // family: the skill's family id (server/skills.js familyOf), for a skill the page can move: one found on disk, not Claude Code's own
    const skills = installed && !mcp && !builtin ? found.skills.map(s => ({ name: s.name, line: s.line ?? (oneLine(s.description) || lineOf(s.name)), on: !pluginOff && !(plugin ? false : off.has(s.name)), ...(s.repo ? { repo: basename(s.repo) } : {}), ...(found.builtin ? {} : { family: familyOf(s, map) }) }))
      : (cat?.branches ?? []).flatMap(([, l]) => l.map(([name, line]) => ({ name, line, on: true })));
    const groups = new Map();
    const put = (b, s) => { if (!groups.has(b)) groups.set(b, []); groups.get(b).push(s); };
    for (const s of skills) {
      const b = named?.find(([, l]) => Array.isArray(l) && l.some(n => n === s.name || n === bare(s.name)))?.[0];
      if (b) { put(b, s); continue; }
      const src = installed && found.skills.find(x => x.name === s.name);
      put(named ? 'More' : src && !found.builtin ? fam(familyOf(src, map)) : 'Skills', s);
    }
    // In the named order (each branch's skills in its listed order), then the rest by size
    const order = (named ?? []).map(b => b[0]);
    const at = b => (order.includes(b) ? order.indexOf(b) : order.length);
    const listed = b => named?.find(x => x[0] === b)?.[1] ?? [];
    const branches = [...groups].map(([name, list]) => ({ name, skills: list.sort((a, b) => {
      const l = listed(name), ia = l.findIndex(n => n === a.name || n === bare(a.name)), ib = l.findIndex(n => n === b.name || n === bare(b.name));
      return (ia < 0) - (ib < 0) || ia - ib || a.name.localeCompare(b.name);
    }) })).sort((a, b) => at(a.name) - at(b.name) || (a.name === 'More') - (b.name === 'More') || b.skills.length - a.skills.length || a.name.localeCompare(b.name));
    const region = [meta.region, cat?.region].find(r => regionIds.has(r)) ?? (key.startsWith('repo:') && regionIds.has('dev') ? 'dev' : regionIds.has('write') ? 'write' : regions[0]?.id ?? null); // no region fits: General
    const name = typeof meta.name === 'string' ? meta.name : cat?.name ?? (key.startsWith('repo:') ? basename(key.slice(5)) : key.startsWith('plugin:') ? key.slice(7).split('@')[0] : key.split('/').pop());
    const from = cat?.from ?? (locked === 'builtin' ? 'comes with Claude Code' : locked === 'synced' ? 'your claude.ai account' : locked === 'own' ? 'your own skills folder'
      : locked === 'repo' ? `the ${basename(key.slice(5))} repo` : plugin ? `plugin ${plugin}` : key === 'gstack' ? 'github.com/garrytan/gstack' : `github.com/${key}`);
    const canUninstall = installed && !locked && (!!cat || !!plugin || key === 'gstack' || /^[\w.-]+\/[\w.-]+$/.test(key));
    const dataDir = dataDirOf(cat, configDir);
    const str = v => (typeof v === 'string' ? v : undefined);
    return {
      id: key, name, from, region, installed, locked, plugin: plugin ?? null, off: pluginOff,
      about: typeof meta.about === 'string' ? meta.about : cat?.about ?? (locked === 'repo' ? `The skills the ${name} repo keeps for its own workers.` : ''),
      canInstall: !installed && !!cat, canUninstall, count: skills.length, branches,
      mcp, ...((mcp || builtin) && Array.isArray(cat.removes) ? { removes: cat.removes.filter(x => typeof x === 'string') } : {}),
      // A builtin package: the plate's own words from the catalog, and whether data it keeps is on this computer (no path)
      // and for Finance, how many banks are linked through Plaid (a count, never a token): Uninstall's "also disconnect
      // my banks at Plaid" shows only when there are some
      ...(builtin ? { builtin: true, hasData: !!dataDir && existsSync(dataDir), ...(cat.install.data === 'money' ? { plaidBanks: plaidCount(configDir) } : {}), then: str(cat.then), thenInstalled: str(cat.thenInstalled), soon: str(cat.soon),
        facts: Array.isArray(cat.facts) ? cat.facts.filter(f => Array.isArray(f) && f.every(x => typeof x === 'string')) : [] } : {}),
    };
  };
  const packages = [...byKey].map(([key, found]) => pkg(key, found));
  for (const c of catalog) if (!byKey.has(c.id) && !(c.install.kind === 'plugin' && byKey.has(`plugin:${c.install.plugin}`))) packages.push(pkg(c.id, null));
  // In the map's package order, then installed first, then by name
  const order = Object.keys(map.packages), at = id => (order.includes(id) ? order.indexOf(id) : order.length);
  packages.sort((a, b) => at(a.id) - at(b.id) || b.installed - a.installed || a.name.localeCompare(b.name));
  // The families a skill can move to (the page's Move to… list)
  const used = packages.flatMap(p => p.branches.flatMap(b => b.skills.map(s => s.family).filter(Boolean)));
  return { regions, packages, families: familyChoices(map, used) };
}

// A command run to its end: { code, out } (the last few KB of its output). Rejects when it can't start.
export function runCommand(file, args, { cwd, env, timeoutMs = RUN_TIMEOUT_MS } = {}) {
  return new Promise((done, fail) => {
    let out = '', timedOut = false;
    const child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = d => { out = (out + d).slice(-4096); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 3000).unref(); }, timeoutMs);
    child.on('error', err => { clearTimeout(timer); fail(err); });
    child.on('close', code => { clearTimeout(timer); done({ code: timedOut ? null : code, out, timedOut }); });
  });
}

const WHAT = { git: 'git', npx: 'npx (it comes with Node)', npm: 'npm (it comes with Node)', claude: 'claude (Claude Code)' };
class Plain extends Error {}

// opts: { configDir, home, claudeDir, repos: () => [paths], run: runCommand or a fake, catalogFile, onChange }
export function createSkillPackages({ configDir, home = homedir(), claudeDir, repos = () => [], run = runCommand, catalogFile = CATALOG_FILE, onChange = () => {} }) {
  const dir = () => claudeDirOf(home, claudeDir);
  const skillsDir = () => join(dir(), 'skills');
  const agentsDir = () => join(home, '.agents');
  const installsFile = join(configDir, 'skill-installs.json'); // what each Install added, for its Uninstall
  const env = () => ({ ...process.env, HOME: home, ...(claudeDir ? { CLAUDE_CONFIG_DIR: dir() } : {}) });
  let job = null; // { pkg, name, action, step, state: 'running' | 'done' | 'failed', error?, line? }

  const catalog = () => readCatalog(catalogFile);
  const chart = () => scanPackages({ configDir, home, claudeDir, repos: repos(), catalog: catalog() });
  const view = () => ({ ...chart(), job });
  const step = text => { job.step = text; onChange(); };

  // One command; a failure becomes a sentence the user can read
  async function sh(what, file, args, opts = {}) {
    let r;
    try { r = await run(file, args, { env: env(), ...opts }); } catch (err) {
      throw new Plain(err.code === 'ENOENT' ? `${what} needs ${WHAT[file] ?? file}, and this computer doesn't have it on its PATH.` : `${what} couldn't start: ${err.message}`);
    }
    if (r.timedOut) throw new Plain(`${what} took longer than ${RUN_TIMEOUT_MS / 60_000} minutes, so I stopped it.`);
    if (r.code !== 0) {
      const last = String(r.out || '').replace(/\x1b\[[0-9;]*m/g, '').split(home).join('~').trim().split('\n').filter(l => l.trim()).pop()?.trim().slice(0, 240);
      throw new Plain(`${what} failed${last ? `: “${last}”` : '.'}`);
    }
    return r;
  }
  const entries = d => new Set(folders(d));
  const removeNew = (d, before) => { for (const e of folders(d)) if (!before.has(e)) rmSync(join(d, e), { recursive: true, force: true }); };
  const lockOf = () => json(join(agentsDir(), '.skill-lock.json'))?.skills ?? {};
  const lockNames = source => Object.entries(lockOf()).filter(([k, v]) => v?.source === source && /^\w[\w.:-]*$/.test(k)).map(([k]) => k); // never one that reads as a flag
  const pluginInstalled = id => Object.hasOwn(json(join(dir(), 'plugins', 'installed_plugins.json'))?.plugins ?? {}, id);
  const installs = () => json(installsFile) ?? {};
  const record = (key, v) => { const all = installs(); if (v) all[key] = v; else delete all[key]; atomic(installsFile, all); };
  const pkgNow = key => chart().packages.find(p => p.id === key);
  // A package's skills come back on: a fresh install starts with every skill on
  const clearSwitches = p => {
    const sw = readSwitches(configDir), names = new Set(p.branches.flatMap(b => b.skills.map(s => s.name)));
    writeSwitches(configDir, { off: sw.off.filter(n => !names.has(n)), pluginsOff: sw.pluginsOff.filter(id => id !== p.plugin) });
  };

  async function doInstall(c) {
    const i = c.install;
    if (i.kind === 'git') {
      const at = join(skillsDir(), i.folder), before = entries(skillsDir());
      if (existsSync(at)) throw new Plain(`There is already a ${i.folder} folder in your skills folder, so I left it alone.`);
      try {
        step(`Downloading ${c.name} from ${c.from}…`);
        await sh(`Downloading ${c.name}`, 'git', ['clone', '--depth', '1', i.repo, at]);
        if (Array.isArray(i.setup) && i.setup.length) {
          step(`Running ${c.name}’s setup…`);
          await sh(`${c.name}’s setup`, i.setup[0], i.setup.slice(1), { cwd: at });
        }
        step('Checking its skills…');
        if (!pkgNow(c.id)?.installed) throw new Plain(`${c.name} downloaded, but no skill of it showed up.`);
        record(c.id, { kind: 'git', added: folders(skillsDir()).filter(e => !before.has(e)) });
      } catch (err) { removeNew(skillsDir(), before); throw err; }
    } else if (i.kind === 'skills') {
      const before = entries(skillsDir()), agentBefore = entries(join(agentsDir(), 'skills')), lockBefore = new Set(Object.keys(lockOf()));
      try {
        step(`Installing ${c.name} from ${c.from}…`);
        await sh(`Installing ${c.name}`, 'npx', ['-y', 'skills', 'add', i.source, '-g', '-a', 'claude-code', '-y']);
        step('Checking its skills…');
        if (!lockNames(i.source).length || !pkgNow(c.id)?.installed) throw new Plain(`${c.name} installed, but no skill of it showed up.`);
        record(c.id, { kind: 'skills', names: lockNames(i.source) });
      } catch (err) {
        const added = lockNames(i.source).filter(n => !lockBefore.has(n));
        if (added.length) await run('npx', ['-y', 'skills', 'remove', ...added, '-g', '-a', 'claude-code', '-y'], { env: env() }).catch(() => {});
        removeNew(skillsDir(), before); removeNew(join(agentsDir(), 'skills'), agentBefore);
        throw err;
      }
    } else if (i.kind === 'plugin') {
      const had = pluginInstalled(i.plugin);
      try {
        step(`Installing the ${c.name} plugin…`);
        await sh(`Installing the ${c.name} plugin`, 'claude', ['plugin', 'install', i.plugin]);
        step('Checking its skills…');
        if (!pluginInstalled(i.plugin)) throw new Plain(`Claude Code said it installed ${c.name}, but it isn't in its list of plugins.`);
        record(c.id, { kind: 'plugin', plugin: i.plugin });
      } catch (err) {
        if (!had && pluginInstalled(i.plugin)) await run('claude', ['plugin', 'uninstall', i.plugin], { env: env() }).catch(() => {});
        throw err;
      }
    } else if (i.kind === 'cli') {
      const quiet = { env: { ...env(), ...(i.env ?? {}) } }; // its own switches, e.g. telemetry off from the first command
      const hadCli = await run(i.bin, ['--version'], quiet).then(r => r.code === 0, () => false);
      try {
        if (!hadCli) {
          step(`Installing the ${i.bin} command from npm…`);
          await sh(`Installing ${c.name}`, 'npm', ['install', '-g', i.npm]);
        }
        for (const args of i.setup ?? []) {
          step(`Running ${c.name}’s setup…`);
          await sh(`${c.name}’s setup`, i.bin, args, quiet);
        }
        step('Checking Claude Code has its MCP server…');
        await sh(`Checking for ${c.name} in Claude Code`, 'claude', ['mcp', 'get', i.mcp]).catch(() => { throw new Plain(`${c.name}’s setup finished, but Claude Code doesn’t list its MCP server.`); });
        record(c.id, { kind: 'cli', mcp: i.mcp, cli: !hadCli }); // cli: Install put the command there, so Uninstall takes it away
      } catch (err) {
        record(c.id, null);
        if (hasMcpServer(home, dir(), i.mcp) || await run('claude', ['mcp', 'get', i.mcp], { env: env() }).then(r => r.code === 0, () => false)) {
          for (const args of i.remove ?? []) await run(i.bin, args, quiet).catch(() => {});
        }
        if (!hadCli) await run('npm', ['uninstall', '-g', i.npm], { env: env() }).catch(() => {});
        throw err;
      }
    } else if (i.kind === 'builtin') {
      const data = dataDirOf(c, configDir), had = !!data && existsSync(data);
      try {
        if (data) {
          step(had ? `Opening the ${c.name} data already on this computer…` : `Setting up ${c.name}’s locked folder on this computer…`);
          // The money store: made (or, kept from before, checked and brought up to date) by the ported runner
          try { moneyConnect(moneyDb(configDir)).close(); } catch (err) { throw err.code === 'MONEY_DB_NEWER' ? new Plain(err.message) : err; }
        }
        record(c.id, { kind: 'builtin' });
        if (!pkgNow(c.id)?.installed) throw new Plain(`${c.name} was set up, but it doesn’t show as installed.`);
      } catch (err) {
        record(c.id, null);
        if (data && !had) rmSync(data, { recursive: true, force: true }); // only a folder this Install made
        throw err;
      }
    } else throw new Plain(`I don't know how to install a package of kind “${i.kind}”.`);
  }

  async function doUninstall(p, { keepData } = {}) {
    const c = catalog().find(x => x.id === p.id), rec = installs()[p.id];
    if (isBuiltin(c)) {
      const data = dataDirOf(c, configDir);
      record(p.id, null);
      if (data && !keepData) {
        step(`Deleting the ${c.name} data from this computer…`);
        rmSync(data, { recursive: true, force: true });
        if (existsSync(data)) throw new Plain(`I uninstalled ${p.name}, but couldn’t delete all of its data.`);
      }
      return;
    }
    if (c?.install.kind === 'cli') {
      const i = c.install, quiet = { env: { ...env(), ...(i.env ?? {}) } };
      for (const args of i.remove ?? []) {
        step(`Removing ${p.name} from Claude Code…`);
        await sh(`Removing ${p.name}`, i.bin, args, quiet);
      }
      if (rec?.cli === true) { // the command too, when Install put it there
        step(`Removing the ${i.bin} command…`);
        await sh(`Removing the ${i.bin} command`, 'npm', ['uninstall', '-g', i.npm]);
      }
      step('Checking it’s gone…');
      if (await run('claude', ['mcp', 'get', i.mcp], { env: env() }).then(r => r.code === 0, () => false)) throw new Plain(`I ran ${p.name}’s uninstall, but Claude Code still lists its MCP server.`);
      record(p.id, null);
      if (pkgNow(p.id)?.installed) throw new Plain(`I ran ${p.name}’s uninstall, but its MCP server is still in Claude Code’s config.`);
      return;
    } else if (p.plugin) {
      step(`Uninstalling the ${p.name} plugin…`);
      await sh(`Uninstalling ${p.name}`, 'claude', ['plugin', 'uninstall', p.plugin]);
    } else if (c?.install.kind === 'git' || p.id === 'gstack') {
      const folder = c?.install.folder ?? 'gstack', at = join(skillsDir(), folder);
      step(`Removing ${p.name}’s folder and links…`);
      let real = at;
      try { real = realpathSync(at); } catch {}
      // The links its setup made: the ones Install recorded, and any other that points into its folder
      for (const e of folders(skillsDir())) {
        if (e === folder) continue;
        const f = join(skillsDir(), e);
        let mine = false;
        if (lstatSync(f).isSymbolicLink()) {
          let to = null;
          try { to = resolve(skillsDir(), readlinkSync(f)); } catch {}
          mine = !!rec?.added?.includes(e) || (to && (to + sep).startsWith(at + sep)) || (to && (to + sep).startsWith(real + sep));
        } else try { mine = realpathSync(join(f, 'SKILL.md')).startsWith(real + sep); } catch {} // a folder whose SKILL.md links into it
        if (mine) rmSync(f, { recursive: true, force: true });
      }
      rmSync(at, { recursive: true, force: true });
    } else {
      const source = c?.install.source ?? p.id, names = lockNames(source);
      if (!names.length) throw new Plain(`I can't find ${p.name} in the skills CLI's lock file, so I don't know what to remove.`);
      step(`Removing ${plural(names.length, 'skill')} with the skills CLI…`);
      await sh(`Removing ${p.name}`, 'npx', ['-y', 'skills', 'remove', ...names, '-g', '-a', 'claude-code', '-y']);
    }
    step('Checking it’s gone…');
    const left = pkgNow(p.id);
    if (left?.installed) throw new Plain(`I removed what I could, but ${plural(left.count, 'skill')} of ${p.name} ${left.count === 1 ? 'is' : 'are'} still there: ${left.branches.flatMap(b => b.skills.map(s => s.name)).slice(0, 6).join(', ')}.`);
    record(p.id, null);
  }

  // Why an uninstall can't start now, or null: checked before anything is done for it (Finance's Plaid disconnects)
  function refusal(id, { keepData } = {}) {
    if (job?.state === 'running') return `${job.action === 'install' ? 'Installing' : 'Uninstalling'} ${job.name} is still going. One at a time.`;
    const p = pkgNow(id);
    if (!p?.installed) return 'That package isn’t installed.';
    if (p.builtin && typeof keepData !== 'boolean') return `Say whether to keep or delete the ${p.name} data.`;
    if (!p.canUninstall) return p.locked === 'builtin' ? 'It comes with Claude Code, so it can’t be uninstalled. Turn off a skill instead.' : p.locked === 'synced' ? 'It’s synced from your claude.ai account, so it can’t be uninstalled here. Turn off a skill instead.' : 'These are your own files: I don’t delete them. Turn off a skill instead.';
    return null;
  }

  function start(action, id, { keepData } = {}) {
    if (job?.state === 'running') return { error: `${job.action === 'install' ? 'Installing' : 'Uninstalling'} ${job.name} is still going. One at a time.` };
    const p = pkgNow(id);
    if (action === 'install') {
      const c = catalog().find(x => x.id === id);
      if (!c) return { error: 'That package isn’t in the catalog, so I can’t install it.' };
      if (p?.installed) return { error: `${c.name} is already installed.` };
      job = { pkg: id, name: c.name, action, step: 'Starting…', state: 'running' };
      onChange();
      doInstall(c).then(() => {
        const now = pkgNow(id);
        if (now) clearSwitches(now);
        Object.assign(job, { state: 'done', step: null, line: now?.builtin ? `Installed. ${c.next ?? ''}`.trim() : now?.mcp ? `Installed: its MCP server is in Claude Code${c.install.env ? ', telemetry off' : ''}. ${c.next ?? 'I can use it from the next quest.'}`
          : `Installed: all ${plural(now?.count ?? 0, 'skill')}, on. I can use them from the next quest.` });
      }, err => fail(err)).finally(onChange);
    } else {
      const no = refusal(id, { keepData });
      if (no) return { error: no };
      job = { pkg: id, name: p.name, action, step: 'Starting…', state: 'running' };
      onChange();
      doUninstall(p, { keepData }).then(() => {
        clearSwitches(p);
        Object.assign(job, { state: 'done', step: null, line: p.builtin ? (keepData ? `Uninstalled. Its data stays on this computer, locked: install ${p.name} again and it’s all there.` : `Uninstalled, and its data is deleted from this computer.`) : p.mcp ? 'Uninstalled: its MCP server is gone from Claude Code. Install it again any time.' : `Uninstalled: its ${plural(p.count, 'skill')} are gone. Install it again any time.` });
      }, err => fail(err)).finally(onChange);
    }
    return { ok: true, job };
  }
  function fail(err) {
    if (!(err instanceof Plain)) console.error(`Skills: ${job.action} of ${job.name} failed:`, err);
    Object.assign(job, { state: 'failed', step: null, error: err instanceof Plain ? `${err.message}${job.action === 'install' ? ' Nothing was left half-installed.' : ''}` : `Something went wrong ${job.action === 'install' ? 'installing' : 'uninstalling'} ${job.name}. The server’s log says why.` });
  }

  // Turn a skill off or on ({ skill, on }), or a plugin package ({ pkg, on })
  function toggle({ skill, pkg, on }) {
    if (typeof on !== 'boolean') return { error: 'Say on: true or false.' };
    const c = chart(), sw = readSwitches(configDir);
    if (typeof pkg === 'string') {
      const p = c.packages.find(x => x.id === pkg);
      if (!p?.installed) return { error: 'That package isn’t installed.' };
      if (!p.plugin) return { error: 'Only a plugin is turned off whole. Turn off its skills one by one.' };
      sw.pluginsOff = on ? sw.pluginsOff.filter(id => id !== p.plugin) : [...sw.pluginsOff, p.plugin];
    } else if (typeof skill === 'string') {
      const p = c.packages.find(x => x.installed && x.branches.some(b => b.skills.some(s => s.name === skill)));
      if (!p) return { error: `No installed skill called “${skill}”.` };
      if (p.mcp) return { error: `“${skill}” is a tool of ${p.name}’s MCP server, not a skill, so it can’t be turned off on its own.` };
      if (p.builtin) return { error: `“${skill}” is part of ${p.name}, so it comes and goes with the package: uninstall ${p.name} to remove it.` };
      if (p.plugin) return { error: `Claude Code can’t turn off one skill of a plugin. Turn off the whole ${p.name} package instead.` };
      sw.off = on ? sw.off.filter(n => n !== skill) : [...sw.off, skill];
    } else return { error: 'Say which skill or package.' };
    writeSwitches(configDir, sw);
    onChange();
    return { ok: true };
  }

  // What a spawn's --settings gets (Vega's and each worker's)
  const settings = () => switchSettings(readSwitches(configDir));

  return { view, chart, install: id => start('install', id), uninstall: (id, opts) => start('uninstall', id, opts), refusal, toggle, settings, get job() { return job; } };
}
