// The look of every room, one for every device, so both choices live in config.json beside the other settings the server keeps.
// A theme is data, not code (docs/themes.md): a folder with a theme.json naming its background, its veil (the vignette's
// tint), its character (one file per pose, still or moving, or a still with short moments, with alt text and where it stands in each layout), its own
// accent and, optionally, a thumbnail. Two ship with the app in themes/ (Star Quest, the default, and Space); the user's own
// live in <config dir>/themes/<id>/. Both are read again on every request, so a folder added, or a file in one replaced,
// shows on the next page load with no restart. A folder whose theme.json is broken, or names a file that isn't there, is
// skipped with a message (Settings shows it, the log says it once) and never breaks a page.
// Accent (Settings → Accent): the one glowing colour of the UI, any colour (public/accent.js derives its tokens). config.json
// holds a preset's name ("grey"), a hex ("#3fa7d6"), or nothing, which is the theme's own accent.
// GET /theme.js hands every page its theme and accent before it paints (public/theme-boot.js applies them), and
// theme-state / accent-state on the socket change them live.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'fs';
import { dirname, extname, join, sep } from 'path';
import { fileURLToPath } from 'url';
import { editConfig, readConfig } from './remote.js';
import { MAX_PLOTS } from './tokens.js';
import { accentValue, DEFAULT_ACCENT, hexOf, PRESETS, tokensOf } from '../public/accent.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BUILTIN_DIR = join(root, 'themes');
export const BUILTIN = ['star-quest', 'space']; // Settings' order: the built-ins first, then the user's by name
export const DEFAULT_THEME = 'star-quest';
export const userThemesDir = configDir => join(configDir, 'themes');
export const POSES = ['idle', 'talk', 'work', 'listen'];
// A still raster character can breathe: "portrait" is mock.css's gentle motion on its still, non-SVG poses (breathing at
// idle, a bob while talking, a soft pulse while working), off under prefers-reduced-motion. "alive" is for a realistic
// character: one very small movement that never ends under every pose, videos too, in phase (public/theme-boot.js alive), so
// the figure is never frozen and a pose change never moves it. "none", the default, is still
export const MOTIONS = ['portrait', 'alive', 'none'];
// scene.sprites: the sheets a scene may give its moving things (public/colony.js)
export const SPRITES = ['rover', 'worker', 'drone'];
// layout → the fields it takes, and the CSS variables (mock.css) they set. aside's x, and voice's, belong to the layout
// (where the paper leaves room); a phone's Voice is its phone placement, 1.2× as tall
export const LAYOUTS = {
  desktop: { height: '--t-desk-h', x: '--t-desk-x', y: '--t-desk-y' },
  aside: { height: '--t-aside-h', y: '--t-aside-y' },
  phone: { height: '--t-phone-h', x: '--t-phone-x', y: '--t-phone-y' },
  voice: { height: '--t-voice-h', y: '--t-voice-y' },
  // Home on a desktop: the avatar beside the box, head and shoulders in a small frame by default. How tall the whole character
  // is drawn there, and where its top stands against the frame (above it, negative, to leave the headroom out), or instead
  // where its bottom stands above the frame's (0: on the box's top edge, a figure cut at the waist standing behind the box).
  // frameWidth, frameHeight: the frame's own size (9.5rem by 8rem), for a theme that draws its character big; mock.css caps
  // its height at the room between the menu and the box
  avatar: { height: '--t-av-h', y: '--t-av-y', bottom: '--t-av-b', frameWidth: '--t-av-w', frameHeight: '--t-av-fh' },
};
const IMAGE = { '.svg': 'image/svg+xml', '.png': 'image/png', '.apng': 'image/apng', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif' };
const VIDEO = { '.webm': 'video/webm', '.mp4': 'video/mp4' };
// WebKit (Safari, and every browser on an iPhone) plays a VP9 webm but drops its alpha, so its transparent background shows
// as a dark box. Its own transparent video is HEVC with alpha in a .mov: a theme ships x.mov beside x.webm (docs/themes.md),
// and public/theme-boot.js plays it there. Not a file theme.json names: found beside the webm, served as video/quicktime
const MOV = { '.mov': 'video/quicktime' };
export const typeOf = file => IMAGE[extname(file).toLowerCase()] ?? VIDEO[extname(file).toLowerCase()] ?? null;
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const LENGTH = /^-?\d{1,4}(\.\d{1,3})?(svh|vh|dvh|lvh|vw|rem|em|px|%)$/;
const FILE = /^[\w][\w .()-]*(\/[\w][\w .()-]*)*$/; // a path inside the folder: no dot files, no .., no absolute path

const str = (v, max) => typeof v === 'string' && v.trim() && v.length <= max;

// A file a manifest names, checked: { rel, abs, type, mtime } or throws why not. kinds: the extensions it may have
function fileIn(dir, rel, what, kinds) {
  if (typeof rel !== 'string' || !FILE.test(rel) || rel.split('/').includes('..')) throw new Error(`${what}: ${JSON.stringify(String(rel)).slice(0, 60)} is not a file name in the theme's folder`);
  const ext = extname(rel).toLowerCase();
  if (!kinds[ext]) throw new Error(`${what}: ${rel} is a ${ext || 'file with no extension'}; it can be ${Object.keys(kinds).join(' ')}`);
  const abs = join(dir, rel);
  let st, real;
  try { st = statSync(abs); real = realpathSync(abs); } catch { throw new Error(`${what}: ${rel} is not in the folder`); }
  if (!st.isFile()) throw new Error(`${what}: ${rel} is not a file`);
  if (!real.startsWith(realpathSync(dir) + sep)) throw new Error(`${what}: ${rel} points outside the theme's folder`);
  return { rel, abs, type: kinds[ext], mtime: Math.floor(st.mtimeMs) };
}

// A pose may be a still with moments (docs/themes.md): { "still": "idle.png", "moments": ["blink.webm", …], "every": [4, 14] }.
// The still is held, and now and then, after a random wait of every[0] to every[1] seconds, one moment plays once over it,
// never the same one twice in a row (public/theme-boot.js momentClock), so a filmed character is mostly still, as a person is,
// rather than a loop that moves all the time and then repeats. Each clip begins and ends on the still's frame. Handed on as
// a still pose (src, video false) with its moments and every
export const MOMENTS_EVERY = [3, 12];
const STILL = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const MAX_MOMENTS = 12;
function momentsPose(dir, v, what, url) {
  for (const k of Object.keys(v)) if (!['still', 'moments', 'every'].includes(k)) throw new Error(`${what}: ${k} is not part of a pose; it is a file name, or { "still", "moments", "every" }`);
  if (v.still == null) throw new Error(`${what}.still: the picture held between moments is needed (png, webp or jpg)`);
  const still = fileIn(dir, v.still, `${what}.still`, STILL);
  if (!Array.isArray(v.moments) || v.moments.length < 1 || v.moments.length > MAX_MOMENTS) throw new Error(`${what}.moments: a list of 1 to ${MAX_MOMENTS} short clips (webm or mp4), each beginning and ending on the still`);
  const moments = v.moments.map((f, i) => url(fileIn(dir, f, `${what}.moments[${i}]`, VIDEO)));
  const movs = v.moments.map(f => movBeside(dir, f, url)); // each moment's .mov for WebKit, null where it has none
  const every = v.every ?? MOMENTS_EVERY;
  if (!(Array.isArray(every) && every.length === 2 && every.every(n => typeof n === 'number' && Number.isFinite(n)) && every[0] >= 0 && every[0] <= every[1] && every[1] <= 600)) throw new Error(`${what}.every: [least, most] seconds between moments, from 0 (back to back) to 600, the least first`);
  return { src: url(still), frag: '', video: false, svg: false, moments, every: [every[0], every[1]], ...(movs.some(Boolean) ? { movs } : {}) };
}

// One-off clips the character reacts with, as a person on a video call does (docs/themes.md): { "send": "nod.webm", "work":
// "think.webm", "replyEnd": "smile.webm" }, each optional, each played once over the idle still (public/theme-boot.js
// reactions), so each begins and ends on its frame and idle must be a still. Handed on as { src, mov? } per event
export const EVENTS = ['send', 'work', 'replyEnd'];
function eventClips(dir, v, idle, url) {
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error(`character.events: an object of ${EVENTS.join(', ')}, each a short clip (webm or mp4)`);
  for (const k of Object.keys(v)) if (!EVENTS.includes(k)) throw new Error(`character.events: ${k} is not an event; they are ${EVENTS.join(', ')}`);
  const named = EVENTS.filter(k => v[k] != null);
  if (named.length && !(idle && typeof idle === 'object') && !STILL[extname(String(idle).split('#')[0]).toLowerCase()]) throw new Error('character.events: the clips play over the idle still, so character.poses.idle must be a still picture (png, webp or jpg) or a still with moments');
  return Object.fromEntries(named.map(k => {
    const src = url(fileIn(dir, v[k], `character.events.${k}`, VIDEO)), mov = movBeside(dir, v[k], url);
    return [k, { src, ...(mov ? { mov } : {}) }];
  }));
}

// The .mov beside a webm the theme names, served: its URL, or null when there is none (or the file isn't a webm)
function movBeside(dir, rel, url) {
  if (extname(rel).toLowerCase() !== '.webm') return null;
  try { return url(fileIn(dir, `${rel.slice(0, -5)}.mov`, 'mov', MOV)); } catch { return null; }
}

const veilOf = hex => hexOf(hex).match(/[0-9a-f]{2}/g).map(h => parseInt(h, 16)).join(' ');

// One theme folder: { theme } or { error }. theme: what the pages get (no paths on disk) plus files, the served ones
export function readTheme(dir, id, builtin = false) {
  let m;
  try { m = JSON.parse(readFileSync(join(dir, 'theme.json'), 'utf8')); } catch (err) {
    return { error: err.code === 'ENOENT' ? 'it has no theme.json' : `its theme.json is not valid JSON (${err.message.slice(0, 80)})` };
  }
  try {
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('theme.json is not a JSON object');
    if (!str(m.name, 40)) throw new Error('name: a display name is needed (up to 40 characters)');
    if (m.description != null && !str(m.description, 120)) throw new Error('description: a line of up to 120 characters');
    const files = new Map();
    const url = f => { files.set(f.rel, f); return `/themes/${id}/${f.rel.split('/').map(encodeURIComponent).join('/')}?v=${f.mtime}`; };
    const bg = typeof m.background === 'string' ? { file: m.background } : m.background;
    if (!bg || typeof bg !== 'object') throw new Error('background: the file of the room\'s art is needed');
    const bgFile = fileIn(dir, bg.file, 'background', IMAGE);
    if (bg.veil != null && !hexOf(bg.veil)) throw new Error('background.veil: a colour as a hex, like "#14110e"');
    if (bg.menuVeil != null && !(typeof bg.menuVeil === 'number' && bg.menuVeil >= 0 && bg.menuVeil <= 1)) throw new Error('background.menuVeil: a number from 0 to 1');
    if (m.accent != null && !accentValue(m.accent)) throw new Error(`accent: a colour as a hex, like "#4fc3ff", or one of ${Object.keys(PRESETS).join(', ')}`);
    const thumb = m.thumbnail == null ? null : fileIn(dir, m.thumbnail, 'thumbnail', IMAGE);
    // Home's scene on a desktop, where Vega is a small avatar beside the box: art of its own, and where in it the landing pad is
    // (pad: [x, y], percent of the art's width and height). With none, Home shows the background
    const sc = m.scene == null ? null : typeof m.scene === 'string' ? { file: m.scene } : m.scene;
    if (sc != null && (typeof sc !== 'object' || Array.isArray(sc))) throw new Error('scene: a file name, or { "file", "pad" }');
    // with a pad or plots, a raster: the pad's glow and the districts are placed by the art's own size, which an SVG drawn from a
    // viewBox doesn't have
    const sceneFile = sc && fileIn(dir, sc.file, 'scene', sc.pad == null && sc.plots == null ? IMAGE : Object.fromEntries(Object.entries(IMAGE).filter(([e]) => e !== '.svg')));
    const point = p => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && n >= 0 && n <= 100);
    // focus: which part of the art the room keeps when its shape crops it, as a CSS background-position in percent (default [50, 34])
    if (sc?.focus != null && !point(sc.focus)) throw new Error('scene.focus: [x, y], each a percent from 0 to 100');
    // zoom: how much larger than the room the art is drawn, its top on the room's (mock.css --scene-zoom), so the room shows its
    // upper part bigger: from 1 (the art just covers the room) to 1.5
    if (sc?.zoom != null && !(typeof sc.zoom === 'number' && sc.zoom >= 1 && sc.zoom <= 1.5)) throw new Error('scene.zoom: a number from 1 to 1.5');
    if (sc?.pad != null && !point(sc.pad)) throw new Error('scene.pad: [x, y], each a percent from 0 to 100 of the art\'s width and height');
    // plots: where the colony's districts are built, one per project with tokens spent (server/tokens.js, public/colony.js),
    // the first for the project that spent the most: up to MAX_PLOTS points of open ground, as the pad's
    if (sc?.plots != null && !(Array.isArray(sc.plots) && sc.plots.length >= 1 && sc.plots.length <= MAX_PLOTS && sc.plots.every(point))) throw new Error(`scene.plots: a list of 1 to ${MAX_PLOTS} [x, y] points, each a percent from 0 to 100 of the art's width and height`);
    // paths: the art's roads, where the colony's rovers drive slow loops (public/colony.js): up to 4 lines of 2 to 12 points
    if (sc?.paths != null && !(Array.isArray(sc.paths) && sc.paths.length <= 4 && sc.paths.every(l => Array.isArray(l) && l.length >= 2 && l.length <= 12 && l.every(point)))) throw new Error('scene.paths: up to 4 lines, each a list of 2 to 12 [x, y] points, each a percent from 0 to 100 of the art\'s width and height');
    // sprites: raster sheets painted to match the scene, for what moves on it (public/colony.js): rover, one rover seen from
    // the scene's camera five ways across (driving toward the viewer, down-right, right, up-right, away; the left-hand ones are
    // these mirrored); worker, one worker in eight poses across (three walking right, two carrying a crate, two welding, one
    // standing facing the viewer); drone, one builder craft seen from in front, its nozzle at its foot's middle, which hovers over
    // a site a worker is at work on. Without them, no drone, the rovers are drawn in SVG and there are no workers
    const raster = Object.fromEntries(Object.entries(IMAGE).filter(([e]) => e !== '.svg'));
    if (sc?.sprites != null && (typeof sc.sprites !== 'object' || Array.isArray(sc.sprites) || Object.keys(sc.sprites).some(k => !SPRITES.includes(k)))) throw new Error(`scene.sprites: an object of ${SPRITES.join(', ')}, each a raster file`);
    const sprites = sc?.sprites && Object.fromEntries(Object.entries(sc.sprites).map(([k, f]) => [k, url(fileIn(dir, f, `scene.sprites.${k}`, raster))]));
    // sites: the painted buildings the districts are, one per plot in order (public/colony.js): a sheet of the building's five
    // stages side by side (a raster with alpha, each frame 4:5 with its ground point at 50% 90%, the plot), w its frame's width
    // in percent of the art's width, and per stage where its work is (hot), its top, its lit windows and its beacon, each in
    // percent of the frame; span, the hover target's left and right edges in percent of the frame (a whole complex's, wider than
    // the default 18 to 82 of a single building). A stage may draw from another sheet at another size (sheet, frame: which of
    // its five, w, span), with its ground point elsewhere in the art (at: where the site's building will stand, not its plot), and its hover target stopping at its foot (percent of the frame down;
    // a small building in a big site's frame), so a big painted site starts as the same small lot as the open ground's (owner 12/8: "shouldn't the
    // sites start with similar size, and then the one with more tokens grow bigger and taller?"). Each stage is handed on with
    // its sheet, frame, w and span filled in. A plot with no site is drawn in the colony's own sprites
    const pct = n => typeof n === 'number' && n >= 0 && n <= 100;
    const sitePoint = p => Array.isArray(p) && p.length === 2 && p.every(pct);
    const stageOk = st => st && typeof st === 'object' && sitePoint(st.hot) && pct(st.top) && Array.isArray(st.lights ?? []) && (st.lights ?? []).length <= 8 && (st.lights ?? []).every(sitePoint) && (st.beacon == null || sitePoint(st.beacon))
      && (st.sheet == null || typeof st.sheet === 'string') && (st.frame == null || [0, 1, 2, 3, 4].includes(st.frame)) && (st.w == null || (typeof st.w === 'number' && st.w > 0 && st.w <= 40)) && (st.span == null || (sitePoint(st.span) && st.span[0] < st.span[1])) && (st.at == null || point(st.at)) && (st.foot == null || pct(st.foot));
    if (sc?.sites != null && !(Array.isArray(sc.sites) && sc.plots && sc.sites.length <= sc.plots.length && sc.sites.every(s => s == null || (s && typeof s === 'object' && typeof s.w === 'number' && s.w > 0 && s.w <= 40 && Array.isArray(s.stages) && s.stages.length === 5 && s.stages.every(stageOk) && (s.span == null || (sitePoint(s.span) && s.span[0] < s.span[1])))))) throw new Error('scene.sites: up to one per plot, each { "sheet", "w", "stages": five of { "hot", "top", "lights", "beacon", and optionally "sheet", "frame", "w", "span", "at", "foot" }, and optionally "span": [left, right] }');
    const sheetUrl = (f, where) => url(fileIn(dir, f, where, raster));
    const sites = sc?.sites?.map((s, i) => {
      if (!s) return s;
      const sheet = sheetUrl(s.sheet, `scene.sites[${i}].sheet`), span = s.span ?? null;
      return { sheet, w: s.w, span, stages: s.stages.map((st, k) => ({ hot: st.hot, top: st.top, lights: st.lights ?? [], beacon: st.beacon ?? null,
        sheet: st.sheet == null ? sheet : sheetUrl(st.sheet, `scene.sites[${i}].stages[${k}].sheet`), frame: st.frame ?? k, w: st.w ?? s.w, span: st.span ?? span, ...(st.at ? { at: st.at } : {}), ...(st.foot != null ? { foot: st.foot } : {}) })) };
    }) ?? null;
    const ch = m.character;
    if (!ch || typeof ch !== 'object' || !ch.poses || typeof ch.poses !== 'object') throw new Error('character.poses: at least the idle pose is needed');
    if (ch.alt != null && !str(ch.alt, 400)) throw new Error('character.alt: a sentence describing the character (up to 400 characters)');
    for (const k of Object.keys(ch.poses)) if (!POSES.includes(k)) throw new Error(`character.poses: ${k} is not a pose; they are ${POSES.join(', ')}`);
    if (ch.poses.idle == null) throw new Error('character.poses.idle: the idle pose is needed, the others fall back to it');
    if (ch.motion != null && !MOTIONS.includes(ch.motion)) throw new Error(`character.motion: ${JSON.stringify(String(ch.motion)).slice(0, 40)} is not a motion; it is one of ${MOTIONS.join(', ')}`);
    const poses = {};
    for (const pose of POSES) {
      const v = ch.poses[pose] ?? ch.poses.idle;
      if (v && typeof v === 'object' && !Array.isArray(v)) { poses[pose] = momentsPose(dir, v, `character.poses.${pose}`, url); continue; }
      const [rel, frag = ''] = typeof v === 'string' ? v.split('#') : [v];
      if (frag && !/^[\w-]{1,40}$/.test(frag)) throw new Error(`character.poses.${pose}: #${frag} is not a fragment`);
      const f = fileIn(dir, rel, `character.poses.${pose}`, { ...IMAGE, ...VIDEO });
      f.pose = true; // an SVG pose takes the accent in its rim light (characterSvg)
      const video = !!VIDEO[extname(rel).toLowerCase()], mov = video && movBeside(dir, rel, url);
      poses[pose] = { src: url(f), frag: frag ? `#${frag}` : '', video, svg: f.type === 'image/svg+xml', ...(mov ? { mov } : {}) };
    }
    const events = ch.events == null ? null : eventClips(dir, ch.events, ch.poses.idle, url);
    const vars = {};
    const place = ch.placement ?? {};
    if (typeof place !== 'object' || Array.isArray(place)) throw new Error('character.placement: an object of layouts');
    for (const [layout, at] of Object.entries(place)) {
      const fields = LAYOUTS[layout];
      if (!fields) throw new Error(`character.placement: ${layout} is not a layout; they are ${Object.keys(LAYOUTS).join(', ')}`);
      if (!at || typeof at !== 'object') throw new Error(`character.placement.${layout}: an object of ${Object.keys(fields).join(', ')}`);
      for (const [k, v] of Object.entries(at)) {
        if (!fields[k]) throw new Error(`character.placement.${layout}: ${k} is not set here; it takes ${Object.keys(fields).join(', ')}`);
        if (typeof v !== 'string' || !LENGTH.test(v)) throw new Error(`character.placement.${layout}.${k}: a CSS length, like "112svh", "50%" or "2.5rem"`);
        if (k.startsWith('frame') && v.startsWith('-')) throw new Error(`character.placement.${layout}.${k}: a size, not below 0`);
        vars[fields[k]] = v;
      }
    }
    // a figure placed by its bottom has no top: mock.css's top, or the theme's own, would stretch it
    if (place.avatar?.bottom != null) {
      if (place.avatar.y != null) throw new Error('character.placement.avatar: y places the figure by its top, bottom by its bottom; give one of them');
      vars['--t-av-y'] = 'auto';
    }
    const theme = {
      id, builtin, name: m.name.trim(), description: m.description?.trim() ?? '',
      background: url(bgFile), veil: veilOf(bg.veil ?? '#14110e'), menuVeil: bg.menuVeil ?? 0,
      scene: sceneFile ? { src: url(sceneFile), veil: veilOf(bg.veil ?? '#14110e'), focus: sc.focus ?? null, zoom: sc.zoom ?? null, pad: sc.pad ?? null, plots: sc.plots ?? null, sites, paths: sc.paths ?? null, sprites: sprites ?? null } : null,
      accent: accentValue(m.accent) ?? DEFAULT_ACCENT, thumbnail: thumb && url(thumb),
      alt: ch.alt?.trim() || 'Vega', poses, vars, motion: ch.motion ?? 'none', ...(events ? { events } : {}),
    };
    Object.defineProperty(theme, 'files', { value: files }); // not sent to the pages
    return { theme };
  } catch (err) { return { error: err.message }; }
}

// Every theme there is, read now: { themes: [theme], skipped: [{ id, where, error }] }
const told = new Set();
export function listThemes(configDir) {
  const themes = [], skipped = [];
  const take = (dir, id, builtin) => {
    const r = readTheme(dir, id, builtin);
    if (r.theme) return themes.push(r.theme);
    skipped.push({ id, where: builtin ? 'built in' : 'your themes folder', error: r.error });
    const line = `Theme ${id} (${dir}) skipped: ${r.error}`;
    if (!told.has(line)) { told.add(line); console.warn(line); }
  };
  for (const id of BUILTIN) take(join(BUILTIN_DIR, id), id, true);
  const mine = userThemesDir(configDir);
  let names = [];
  try { names = readdirSync(mine, { withFileTypes: true }).filter(d => d.isDirectory() || d.isSymbolicLink()).map(d => d.name).filter(n => !n.startsWith('.')).sort(); } catch {}
  for (const id of names) {
    if (!ID.test(id)) { skipped.push({ id, where: 'your themes folder', error: 'its folder name can only have lower-case letters, digits, - and _ (up to 40)' }); continue; }
    if (BUILTIN.includes(id)) { skipped.push({ id, where: 'your themes folder', error: `a built-in theme is already called ${id}; rename the folder` }); continue; }
    take(join(mine, id), id, false);
  }
  return { themes, skipped };
}

// Theme ids were renamed (v0.17): the planet look that was "space" is "star-quest", and "space" is now the ship's window
// with the steward that was "library". saveTheme, and migrateThemeId at the server's start, write the id with
// themeIdsFor: that same id, which says this theme is in the new names. A theme without it, or with a different one (an older
// build wrote it since: a rollback picks "space" meaning the planet, and keeps the key), is read through LEGACY_IDS
// (library → space, space → star-quest). So the mapping is applied once, and a later pick of the new Space is never mapped.
export const LEGACY_IDS = { space: 'star-quest', library: 'space' };
const isNew = cfg => typeof cfg?.theme === 'string' && cfg.themeIdsFor === cfg.theme;
export const themeIdOf = cfg => (isNew(cfg) || typeof cfg?.theme !== 'string' || !Object.hasOwn(LEGACY_IDS, cfg.theme) ? cfg?.theme : LEGACY_IDS[cfg.theme]);
// Rewrites an older config.json's theme to its new id, once: { from, to } when it did, else null (nothing to do, or a
// config.json that isn't an object, which is never overwritten)
export function migrateThemeId(configDir) {
  const cfg = readConfig(configDir);
  if (typeof cfg.theme !== 'string' || isNew(cfg)) return null;
  const to = themeIdOf(cfg);
  try { editConfig(configDir, c => { c.theme = to; c.themeIdsFor = to; }); } catch { return null; }
  return { from: cfg.theme, to };
}

// The theme config.json names, if there is one by that name; else Star Quest (and if even it is broken, the first that works).
// It sets every room, desktop Home included: a theme with no scene shows its background there, with no colony
export function currentTheme(configDir, list = listThemes(configDir).themes) {
  const id = themeIdOf(readConfig(configDir));
  return list.find(t => t.id === id) ?? list.find(t => t.id === DEFAULT_THEME) ?? list[0] ?? null;
}

// { theme } or { error }: a name with no theme is refused, and so is a config.json that isn't an object (never overwritten)
export function saveTheme(configDir, id) {
  const { themes } = listThemes(configDir);
  if (typeof id !== 'string' || !themes.some(t => t.id === id)) return { error: `There is no theme called ${JSON.stringify(String(id)).slice(0, 40)}: ${themes.map(t => t.name).join(', ')}.` };
  try { editConfig(configDir, c => { c.theme = id; c.themeIdsFor = id; }); } catch (err) { return { error: err.message }; }
  return { theme: id };
}

// The accent in use: { value, tokens }. value: config.json's (a preset's name or a hex), or null for the theme's own.
// An old config.json's name ("blue") is a preset still; anything unreadable is the theme's
export function accentOf(cfg, theme) {
  const value = accentValue(cfg?.accent);
  return { value, tokens: tokensOf(value ?? theme?.accent ?? DEFAULT_ACCENT) };
}
export const readAccent = (configDir, theme = currentTheme(configDir)) => accentOf(readConfig(configDir), theme);

// { accent } or { error }, as saveTheme. A preset is stored by its name, a colour as #rrggbb, and null ('theme') takes
// the key out, so the theme's own accent shows
export function saveAccent(configDir, accent) {
  const own = accent == null || accent === 'theme';
  const value = own ? null : accentValue(accent);
  if (!own && !value) return { error: `${JSON.stringify(String(accent)).slice(0, 40)} is not a colour: a hex like #4fc3ff, or ${Object.values(PRESETS).map(a => a.name).join(', ')}.` };
  try { editConfig(configDir, c => { if (own) delete c.accent; else c.accent = value; }); } catch (err) { return { error: err.message }; }
  return { accent: value };
}

// The script every page loads in its <head> (GET /theme.js): public/theme-boot.js, then its start with the theme and the
// accent, so <html> has them before the first paint and every <img> of Vega the HTML names billion.svg turns into the
// theme's character as the parser adds it
const BOOT = join(root, 'public/theme-boot.js');
const json = v => JSON.stringify(v).replace(/[<\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export function themeScript(theme, accent) {
  return `${readFileSync(BOOT, 'utf8')}\nstarQuestTheme.start(${json(theme)}, ${json(accent)});\n`;
}

// A theme's file, for GET /themes/:id/<file>: only one its theme.json names, of a theme that is fine now. { abs, type } or null
export function themeFile(configDir, id, rel) {
  const theme = listThemes(configDir).themes.find(t => t.id === id);
  const f = theme?.files.get(rel);
  return f && existsSync(f.abs) ? { abs: f.abs, type: f.type, builtin: theme.builtin, rim: !!f.pose && f.type === 'image/svg+xml' } : null;
}

// An SVG character is an <img>, out of reach of the page's CSS: its rim light, the fills marked
// <use href="#coat" fill="#c4ccd6"/> and <use href="#hair" fill="#c4ccd6"/> (Space grey, the default's colour), is drawn
// here in the accent's --c. Space's steward keeps his silver sash; Star Quest's hologram is all light, so all of it follows.
// A raster or video character has no such fills, and keeps its own colours.
const RIM = new RegExp(`(<use href="#(?:coat|hair)" fill=")${PRESETS[DEFAULT_ACCENT].c}("/>)`, 'g');
export const rimOf = accent => tokensOf(accent)?.c ?? PRESETS[DEFAULT_ACCENT].c;
export function characterSvg(file, accent) {
  return readFileSync(file, 'utf8').replace(RIM, `$1${rimOf(accent)}$2`);
}
