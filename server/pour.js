// Which projects a tool call of Vega's is about, for the colony's pour (server/tokens.js turn/target, public/colony.js): a
// message the user sends pours into the site of the project Vega's turn works on (owner 12/7: "if I send a message for
// project A, then A's site starts building with tokens 'pour' into it").
//
// - post_job: the repo it names (a full path, ~/ allowed, links followed, or a folder name among the added repos, as
//   quests.js findRepo matches it, but without its side effect of adding a new path), or the only repo when it names
//   none. server/index.js asks after the call, so a repo the call itself added is among them.
// - read_job, close_job, merge_quest: the repo of the quest it names.
// - notify_user, post_note, show_email_draft: their project ("Life Admin"), matched to a repo or a district by name,
//   ignoring case, spaces and punctuation ("life-admin"); "general" or a name nothing matches is no project.
// - Anything else (tell_user, set_status, a money tool...) names none.
// Returns the district keys (a repo's path; tokens.js keeps Vega's own desk under VEGA, which is no district): [] when none.
import { existsSync, realpathSync } from 'fs';
import { homedir } from 'os';
import { basename, isAbsolute } from 'path';

export const BY_REPO = new Set(['post_job']);
export const BY_QUEST = new Set(['read_job', 'close_job', 'merge_quest']);
export const BY_PROJECT = new Set(['notify_user', 'post_note', 'show_email_draft']);
export const POUR_TOOLS = new Set([...BY_REPO, ...BY_QUEST, ...BY_PROJECT]);
export const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// name: the tool's (bare: "post_job", or Claude Code's "mcp__star-quest__post_job"). args: its arguments.
// ctx: { repos: [paths], card(id) -> { repo } | null, named: [{ key, name }] (every key a project name may match) }
export function callTargets(name, args, { repos = [], card = () => null, named = [] } = {}) {
  const tool = String(name ?? '').replace(/^mcp__star-quest__/, '');
  const a = args && typeof args === 'object' ? args : {};
  if (BY_REPO.has(tool)) {
    const ref = typeof a.repo === 'string' ? a.repo.trim().replace(/^~(?=\/|$)/, homedir()).replace(/\/+$/, '') : '';
    if (!ref) return repos.length === 1 ? [repos[0]] : [];
    const real = (() => { try { return isAbsolute(ref) && existsSync(ref) ? realpathSync(ref) : ref; } catch { return ref; } })();
    const hits = isAbsolute(ref) ? repos.filter(r => r === ref || r === real) : repos.filter(r => basename(r).toLowerCase() === ref.toLowerCase());
    return hits.length === 1 ? hits : [];
  }
  if (BY_QUEST.has(tool)) {
    const c = typeof a.id === 'string' && a.id.trim() ? card(a.id.trim()) : null;
    return typeof c?.repo === 'string' ? [c.repo] : [];
  }
  if (BY_PROJECT.has(tool)) {
    const want = norm(a.project);
    if (!want || want === 'general') return [];
    const hit = named.find(p => norm(p.name) === want);
    return hit ? [hit.key] : [];
  }
  return [];
}
