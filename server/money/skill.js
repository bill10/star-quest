// The `finance` skill (templates/finance/SKILL.md): how Vega answers a money question. It comes and goes with the
// Finance package, and it is Vega's alone: it is written into Vega's own desk as a project skill
// (<desk>/.claude/skills/finance/SKILL.md), which no worker's folder has. Synced at each Vega start (server/billion.js),
// the same moment Vega's tool list is read, so the skill and the money tools arrive and leave together.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

export const FINANCE_SKILL = fileURLToPath(new URL('../../templates/finance/SKILL.md', import.meta.url));
export const skillDir = desk => join(desk, '.claude', 'skills', 'finance');
const IGNORE = '.claude/skills/finance/';

// installed: whether Finance is installed. Returns whether the skill is there now.
export function syncFinanceSkill(desk, installed) {
  const dir = skillDir(desk), file = join(dir, 'SKILL.md');
  if (!installed) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    return false;
  }
  mkdirSync(dir, { recursive: true });
  copyFileSync(FINANCE_SKILL, file); // rewritten every start, as the charter: a new version of Star Quest reaches it
  // Star Quest's file, not Vega's memory: kept out of the desk's git history, so installing and uninstalling leave no diff
  const gi = join(desk, '.gitignore');
  try {
    const now = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
    if (!now.split('\n').includes(IGNORE)) writeFileSync(gi, `${now}${now && !now.endsWith('\n') ? '\n' : ''}${IGNORE}\n`);
  } catch {}
  return true;
}
