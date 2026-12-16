#!/usr/bin/env node
// Make a theme from a background image, a character image and an accent colour (docs/themes.md, "Make a theme").
// Vega runs this for the user; the work is scripts/theme-maker.js.
//
//   node scripts/make-theme.js --id dunes --name "Dunes" --background dusk.png --character keeper.png --accent "#ff7a3d"
//        [--description "…"] [--alt "…"] [--data <data folder>] [--no-generate] [--force] [--redraw talk,work,listen]
//        [--provider codex] [--codex <path to the codex CLI>]
//
// Prints each step, the placement it chose (to tune in theme.json), any notes, and the folder it wrote. Exit 1 on an error.
import { parseArgs } from 'util';
import { defaultDataDir, makeTheme } from './theme-maker.js';

const HELP = `Make a Star Quest theme from two images and a colour.

  node scripts/make-theme.js --id <id> --name <name> --background <image> --character <image> [--accent <hex>]

  --id           the folder's name: lower-case letters, digits, - and _ (not star-quest or space)
  --name         the name on the Settings pick, up to 40 characters
  --background   the room's art (png, jpg, webp, heic…); scaled to a long side of 2560
  --character    the character, idle; a plain or transparent background cuts out best
  --accent       the theme's accent, a hex like "#ff7a3d"
  --description  one line under the name on the pick
  --alt          what the character looks like, for screen readers
  --data         Star Quest's data folder (default: $STAR_QUEST_DIR or ~/.star-quest)
  --no-generate  don't draw the talk, work and listen poses: they are idle
  --redraw       draw these poses again rather than take them from the cache (talk,work,listen)
  --force        replace a theme already in that folder
  --provider     the image model that draws the poses (codex)
  --codex        the codex CLI to run (default: codex on the PATH)
`;

let a;
try {
  ({ values: a } = parseArgs({
    options: {
      id: { type: 'string' }, name: { type: 'string' }, background: { type: 'string' }, character: { type: 'string' },
      accent: { type: 'string' }, description: { type: 'string' }, alt: { type: 'string' }, data: { type: 'string' },
      'no-generate': { type: 'boolean' }, force: { type: 'boolean' }, redraw: { type: 'string' }, provider: { type: 'string' },
      codex: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  }));
} catch (err) { console.error(`${err.message}\n\n${HELP}`); process.exit(1); }
if (a.help) { console.log(HELP); process.exit(0); }

const data = a.data ?? defaultDataDir();
const provider = a.provider ?? 'codex';
try {
  const redraw = (a.redraw ?? '').split(',').map(s => s.trim()).filter(Boolean);
  for (const pose of redraw) if (!['talk', 'work', 'listen'].includes(pose)) throw new Error(`--redraw: ${pose} is not a pose that is drawn; they are talk, work, listen`);
  const r = await makeTheme({
    id: a.id, name: a.name, background: a.background, character: a.character, accent: a.accent, description: a.description,
    alt: a.alt, data, generate: !a['no-generate'], force: a.force, redraw, provider, codex: a.codex,
  }, { log: s => console.log(s) });
  const p = r.manifest.character.placement;
  console.log(`\nPlacement (chin at ${r.placement.chin} of the character's height, from ${r.placement.chinFrom}); tune it in theme.json:`);
  for (const [layout, at] of Object.entries(p)) console.log(`  ${layout.padEnd(8)} ${Object.entries(at).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`\nPoses: ${Object.entries(r.manifest.character.poses).map(([k, v]) => `${k} ${v}`).join(', ')}; motion ${r.manifest.character.motion}`);
  if (r.notes.length) console.log(`\nNotes:\n${r.notes.map(n => `  - ${n}`).join('\n')}`);
  console.log(`\nMade the theme "${r.theme.name}" (${a.id}) in ${r.dir}\nPick it in Settings → Theme (open Settings again to see it).`);
} catch (err) {
  console.error(`make-theme: ${err.message}`);
  process.exit(1);
}
