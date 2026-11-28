// The Skills page's backend: the skills Claude Code has installed for the
// agents Star Quest spawns, grouped into families (the skill book's schools).
// Ported from Agent 007's server/skills.js and server/skill-families.js
// (frontMatter, sourceFamily, oneLine, readMap, scanFamilies), cut down to
// reading: installing, removing and turning off are server/skill-packages.js's.
//
// Where they come from: <claude dir>/skills/*/SKILL.md (the user's), the
// skills synced from the user's claude.ai account (<claude dir>/skills/synced/
// <account>/<name>/SKILL.md, listed as anthropic-skills:<name>), each enabled
// plugin's skills/*/SKILL.md (as <plugin>:<name>), and each added repo's
// .claude/skills/*/SKILL.md (that repo's workers only).
//
// Which family: skill-families.json in Star Quest's config dir (seeded once
// from templates/skill-families.json, then the user's): "skills" maps a name,
// then "sources" maps where it was installed from (~/.agents/.skill-lock.json's
// source, gstack's own folder, a plugin's name), and an unmapped source names
// its own family ("coreyhaines31/marketingskills" is marketing). Anything else
// is Other.
import { copyFileSync, existsSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, join, resolve, sep } from 'path';
import { fileURLToPath } from 'url';

export const DEFAULT_MAP_FILE = fileURLToPath(new URL('../templates/skill-families.json', import.meta.url));
export const OTHER = 'other';
export const FAMILY_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_CARD_SKILLS = 20;

const readable = file => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const json = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const folders = dir => { try { return readdirSync(dir).sort(); } catch { return []; } };

// name and description from a SKILL.md's front matter, a folded (>) or literal (|) description included
export function frontMatter(text) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '')?.[1];
  if (!head) return {};
  const lines = head.split(/\r?\n/);
  const field = key => {
    const at = lines.findIndex(l => l.startsWith(`${key}:`));
    if (at < 0) return '';
    let value = lines[at].slice(key.length + 1).trim();
    if (/^[>|][-+]?$/.test(value) || value === '') {
      const rest = [];
      for (const l of lines.slice(at + 1)) { if (!/^\s/.test(l)) break; rest.push(l.trim()); }
      value = rest.join(' ');
    }
    return value.replace(/^(["'])([\s\S]*)\1$/, '$2').trim();
  };
  return { name: field('name'), description: field('description') };
}

// "coreyhaines31/marketingskills" → "marketing", "heygen-com/hyperframes" → "hyperframes"
export const sourceFamily = source => {
  const repo = String(source).split('/').pop().toLowerCase();
  return repo.replace(/[-_]?skills?$/, '') || repo;
};

// A skill's line: its description's first sentence or so
const ONE_LINE = 160;
export function oneLine(description) {
  const text = String(description || '').replace(/\s*\(gstack\)\s*$/, '').replace(/\s+/g, ' ').trim();
  const sentence = /^.{20,}?[.!?](?=\s|$)/.exec(text)?.[0] || text;
  return sentence.length > ONE_LINE ? `${sentence.slice(0, ONE_LINE - 1)}…` : sentence;
}

// Where the default map's regions used to be. A copy still holding one of these was never moved by hand, so it takes
// the default's new place: dev and design made room for Home and money (now Finance; Money v2 M1), dev grew for agent-browser (#153),
// then every region moved so none overlap: dev a full-height column on the left, the rest in two rows beside it,
// then (11/22) each region became a tight cluster round its centre, the size the room its stars may take.
const EARLIER_REGIONS = {
  dev: [[[0.22, 0.47], [0.38, 0.72]], [[0.18, 0.5], [0.32, 0.56]], [[0.18, 0.5], [0.32, 0.74]], [[0.22, 0.5], [0.36, 0.88]]],
  design: [[[0.555, 0.27], [0.24, 0.4]], [[0.6, 0.3], [0.24, 0.4]], [[0.68, 0.26], [0.16, 0.4]]],
  money: [[[0.37, 0.2], [0.18, 0.22]], [[0.5, 0.26], [0.16, 0.4]]],
  mkt: [[[0.86, 0.34], [0.24, 0.48]], [[0.88, 0.26], [0.2, 0.4]]],
  write: [[[0.51, 0.77], [0.3, 0.36]], [[0.58, 0.74], [0.24, 0.4]]],
  video: [[[0.83, 0.78], [0.28, 0.36]], [[0.85, 0.74], [0.26, 0.4]]],
};
const LATER_REGIONS = ['money']; // regions the default gained after copies were seeded; one taken out by hand stays out otherwise
// The names the default map's regions used to have. A copy still saying one never renamed it, so it takes the new name
// (11/22: Home and money is Finance, Writing and docs is General); a name changed by hand stays.
const EARLIER_REGION_NAMES = { money: ['Home and money'], write: ['Writing and docs'] };
// The same for a package's name, where a copy keeps one (the Finance package is Finnamon now; its region is Finance)
const EARLIER_PACKAGE_NAMES = { finance: ['Finance'] };
// Other's line as the default map used to say it, before a skill could be moved from the page: a copy still saying it takes the new one
const EARLIER_OTHER_ABOUT = ['Skills no family takes yet. Name one under "skills" in skill-families.json to file it.'];
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
// A copy's regions, with those the default gained since (LATER_REGIONS) added at the end, the unmoved ones moved along
// and the unrenamed ones renamed
function withNewRegions(mine, base) {
  const ids = new Set(mine.map(r => r?.id));
  const moved = mine.map(r => {
    const b = base.find(x => x.id === r?.id);
    if (!b) return r;
    const unmoved = (EARLIER_REGIONS[r.id] ?? []).some(([at, size]) => same(r.at, at) && same(r.size, size));
    const unnamed = (EARLIER_REGION_NAMES[r.id] ?? []).includes(r.name);
    return unmoved || unnamed ? { ...r, ...(unmoved ? { at: b.at, size: b.size } : {}), ...(unnamed ? { name: b.name } : {}) } : r;
  });
  return [...moved, ...base.filter(r => LATER_REGIONS.includes(r.id) && !ids.has(r.id))];
}

// The map in the config dir, written from the default on first use. Broken, the default.
export function readMap(configDir) {
  const file = join(configDir, 'skill-families.json');
  if (!existsSync(file)) try { copyFileSync(DEFAULT_MAP_FILE, file); } catch {}
  const map = json(file) ?? json(DEFAULT_MAP_FILE) ?? {};
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  // regions and packages (the star chart's) came after the map was first seeded: a copy without them gets the default's
  const base = json(DEFAULT_MAP_FILE) ?? {};
  const baseRegions = Array.isArray(base.regions) ? base.regions : [];
  const regions = Array.isArray(map.regions) ? withNewRegions(map.regions, baseRegions) : baseRegions;
  const packages = { ...obj(base.packages), ...obj(map.packages) };
  for (const [key, names] of Object.entries(EARLIER_PACKAGE_NAMES)) {
    const p = packages[key];
    if (p && typeof p === 'object' && names.includes(p.name)) { const { name, ...rest } = p; packages[key] = base.packages?.[key]?.name ? { ...rest, name: base.packages[key].name } : rest; }
  }
  return { skills: obj(map.skills), sources: obj(map.sources), families: obj(map.families), regions, packages };
}

// A skill's family id (the map's "skills" by name, then its source's), Other when none fits
export function familyOf(s, map) {
  const bySource = s.source && (Object.hasOwn(map.sources, s.source) ? map.sources[s.source] : sourceFamily(s.source.replace(/^plugin:/, '')));
  const id = Object.hasOwn(map.skills, s.name) ? map.skills[s.name] : bySource;
  return typeof id === 'string' && FAMILY_NAME.test(id) ? id : OTHER;
}

// Every installed skill: [{ name, description, source, repo?, plugin?, folder? }], the first of a name wins.
// plugin: the plugin's id (name@marketplace); folder: its folder's name in <claude dir>/skills, for the user's own.
// gitFolders: the folders in <claude dir>/skills whose skills are linked out by their own setup (gstack's), each its own source.
export function installedSkills({ claudeDir, agentsDir, repos = [], gitFolders = ['gstack'] }) {
  const found = [], seen = new Set();
  const read = (dir, { prefix = '', source = null, repo, plugin, own = false } = {}) => {
    const gits = gitFolders.map(f => { try { return [f, realpathSync(join(dir, f))]; } catch { return [f, join(dir, f)]; } });
    for (const entry of folders(dir)) {
      const file = join(dir, entry, 'SKILL.md'), text = readable(file);
      if (text === null) continue;
      const fm = frontMatter(text), name = `${prefix}${fm.name || entry}`;
      // One of a name, but a repo's own skill only yields to a global one, not to another repo's
      if (seen.has(name) || seen.has(`${repo}\0${name}`)) continue;
      seen.add(repo ? `${repo}\0${name}` : name);
      let real = file;
      try { real = realpathSync(file); } catch {}
      const src = source ?? lock[fm.name]?.source ?? lock[entry]?.source ?? gits.find(([, at]) => real.startsWith(at + sep))?.[0] ?? null;
      found.push({ name, description: fm.description || '', source: src, ...(repo ? { repo } : {}), ...(plugin ? { plugin } : {}), ...(own ? { folder: entry } : {}) });
    }
  };
  const lock = json(join(agentsDir, '.skill-lock.json'))?.skills ?? {};
  read(join(claudeDir, 'skills'), { own: true });
  // Synced from the claude.ai account: one folder per account, the skills in it
  for (const account of folders(join(claudeDir, 'skills', 'synced'))) read(join(claudeDir, 'skills', 'synced', account), { prefix: 'anthropic-skills:', source: 'anthropic-skills' });
  // Plugins: installed (user scope, or a project scope on a repo on the board) and not switched off
  const enabled = json(join(claudeDir, 'settings.json'))?.enabledPlugins ?? {};
  const plugins = json(join(claudeDir, 'plugins', 'installed_plugins.json'))?.plugins ?? {};
  for (const [id, installs] of Object.entries(plugins)) {
    if (enabled[id] === false || !Array.isArray(installs)) continue;
    const at = installs.find(i => i?.scope === 'user' || (i?.projectPath && repos.includes(i.projectPath)));
    if (typeof at?.installPath !== 'string') continue;
    const plugin = id.split('@')[0];
    read(join(at.installPath, 'skills'), { prefix: `${plugin}:`, source: `plugin:${plugin}`, plugin: id, ...(at.scope === 'user' ? {} : { repo: at.projectPath }) });
  }
  for (const repo of repos) read(join(repo, '.claude', 'skills'), { repo });
  return found;
}

// The skill book: [{ id, name, sigil, about, lead, skills: [{ name, line, description, repo? }] }]
// (lead: the skills the page shows first), in the map's order, then the biggest; Other last.
// opts: { configDir, home, claudeDir, repos }
export function scanSkills({ configDir, home = homedir(), claudeDir, repos = [] }) {
  const dir = claudeDir ?? (process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(home, '.claude'));
  const map = readMap(configDir);
  const groups = new Map();
  for (const s of installedSkills({ claudeDir: dir, agentsDir: join(home, '.agents'), repos })) {
    const id = familyOf(s, map);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ name: s.name, line: oneLine(s.description), description: s.description.slice(0, 1000), ...(s.repo ? { repo: basename(s.repo), repoPath: s.repo } : {}) });
  }
  const families = [...groups].map(([id, skills]) => {
    const f = Object.hasOwn(map.families, id) && map.families[id] ? map.families[id] : {};
    return {
      id,
      name: typeof f.name === 'string' ? f.name : id === OTHER ? 'Other' : id.replace(/^./, c => c.toUpperCase()),
      sigil: typeof f.sigil === 'string' && /^[a-z]+$/.test(f.sigil) ? f.sigil : 'scroll',
      about: typeof f.about === 'string' && !(id === OTHER && EARLIER_OTHER_ABOUT.includes(f.about)) ? f.about : id === OTHER ? 'Skills no family takes yet. Move one into a family from its plate on the Skills page.' : '',
      lead: Array.isArray(f.lead) ? f.lead.filter(n => typeof n === 'string') : [],
      skills: skills.sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
  // In the map's order, then the biggest first; Other last
  const order = Object.keys(map.families).filter(id => id !== OTHER), at = id => (order.includes(id) ? order.indexOf(id) : order.length);
  return families.sort((a, b) => (a.id === OTHER) - (b.id === OTHER) || at(a.id) - at(b.id) || b.skills.length - a.skills.length || a.id.localeCompare(b.id));
}

// A card's skills field (post_job's skills): family names, checked against the book.
export function cardSkills(skills, families) {
  if (skills == null || skills === '') return { skills: null };
  const list = typeof skills === 'string' ? skills.split(',') : skills;
  if (!Array.isArray(list) || list.some(s => typeof s !== 'string')) return { error: 'skills must be a list of skill family names, like ["marketing"].' };
  const names = [...new Set(list.map(s => s.trim().toLowerCase()).filter(Boolean))];
  if (names.length > MAX_CARD_SKILLS) return { error: `At most ${MAX_CARD_SKILLS} skill families on a quest.` };
  const known = families.map(f => f.id), bad = names.find(n => !known.includes(n));
  if (bad) return { error: `No skill family called "${bad}". The families: ${known.join(', ') || 'none installed'}.` };
  return { skills: names.length ? names : null };
}

// What a card's worker gets fully listed: the families it names, and engineering for one that
// ends in a pull request (Agent 007's jobSkillFamilies)
export const questFamilies = card => [...new Set([...(card.skills ?? []), ...(card.requiresPr ? ['engineering'] : [])])];

// The worker prompt's skills section: the quest's families in full, every other skill by name
// (Agent 007 does this with name-only skillOverrides; here the prompt says it). Null when the
// quest names no family the book has. A project skill shows only to its own repo's workers.
export function skillsSection(card, families) {
  const on = questFamilies(card);
  const mine = s => !s.repoPath || s.repoPath === card.repo;
  const full = families.filter(f => on.includes(f.id) && f.skills.some(mine));
  if (!full.length) return null;
  const rest = families.filter(f => !on.includes(f.id)).flatMap(f => f.skills.filter(mine).map(s => s.name));
  return [
    'Skills for this quest. Run one by name with the Skill tool:',
    ...full.flatMap(f => [`${f.name}:`, ...f.skills.filter(mine).map(s => `- ${s.name}${s.line ? `: ${s.line}` : ''}`)]),
    ...(rest.length ? ['', `Also installed, by name: ${rest.join(', ')}.`] : []),
  ].join('\n');
}

// The book as the page gets it: a repo by its folder name, never a path
export const forPage = families => families.map(f => ({ ...f, skills: f.skills.map(({ repoPath, ...s }) => s) }));

// The families a skill can be moved to, as the page lists them: { id, name, sigil }, the map's families in its order,
// then those the skills name without a map entry (a source's own family), Other last.
export const SIGIL = /^[a-z]+$/;
export function familyChoices(map, usedIds = []) {
  const ids = [...new Set([...Object.keys(map.families), ...usedIds])].filter(id => FAMILY_NAME.test(id) && id !== OTHER);
  return [...ids, OTHER].map(id => {
    const f = Object.hasOwn(map.families, id) && map.families[id] && typeof map.families[id] === 'object' ? map.families[id] : {};
    return { id, name: typeof f.name === 'string' && f.name.trim() ? f.name : id === OTHER ? 'Other' : id.replace(/^./, c => c.toUpperCase()), sigil: typeof f.sigil === 'string' && SIGIL.test(f.sigil) ? f.sigil : 'scroll' };
  });
}

// A new family's id from its name: lower-case letters, digits and dashes ("Home & garden" → "home-garden")
export const familyId = name => String(name ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
export const MAX_FAMILY_NAME = 40;
export const NEW_SIGIL = 'scroll';

// Move a skill into a family from the Skills page: skills[<skill>] = <family> in the config dir's skill-families.json,
// written atomically (a temp file, then rename) with everything else in it as the user had it. A family entry is only
// ever added (a new one: { name, sigil, about: '' }), never changed or deleted.
// book: scanSkills' families (the skill must be in it). { skill, family } or { skill, newName }.
// → { family: id, created } or { error }
export function moveSkill({ configDir, book, skill, family, newName }) {
  if (typeof skill !== 'string' || !book.some(f => f.skills.some(s => s.name === skill))) return { error: 'That skill isn’t installed, so I can’t move it.' };
  const file = join(configDir, 'skill-families.json');
  if (!existsSync(file)) try { copyFileSync(DEFAULT_MAP_FILE, file); } catch {}
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch { raw = null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'skill-families.json in Star Quest’s folder can’t be read, so I changed nothing. Fix it by hand, or delete it to start from the default.' };
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const families = obj(raw.families) ?? {};
  let id, created = false;
  if (newName != null) {
    const name = String(newName).replace(/\s+/g, ' ').trim();
    if (!name) return { error: 'Give the new family a name.' };
    if (name.length > MAX_FAMILY_NAME) return { error: `A family’s name can be up to ${MAX_FAMILY_NAME} characters.` };
    id = familyId(name);
    if (!FAMILY_NAME.test(id)) return { error: 'A family’s name needs a letter a–z or a digit in it, for its id.' };
    if (!Object.hasOwn(families, id) && id !== OTHER) { families[id] = { name, sigil: NEW_SIGIL, about: '' }; created = true; }
  } else {
    id = family;
    const known = id === OTHER || Object.hasOwn(families, id) || book.some(f => f.id === id);
    if (typeof id !== 'string' || !FAMILY_NAME.test(id) || !known) return { error: 'There’s no family by that id. Pick one from the list, or make a new one.' };
  }
  // Already there (by name, or by where it came from) and no family made: nothing written, so a source's family stays the source's
  if (!created && book.find(f => f.skills.some(s => s.name === skill))?.id === id) return { family: id, created: false };
  raw.skills = { ...(obj(raw.skills) ?? {}), [skill]: id };
  if (created) raw.families = families;
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try { writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`); renameSync(tmp, file); } catch (err) {
    try { rmSync(tmp, { force: true }); } catch {}
    console.error('Could not write skill-families.json:', err?.code ?? err?.name);
    return { error: 'I couldn’t save the move. The server’s log says why.' };
  }
  return { family: id, created };
}
