// Make a theme from a background image, a character image and an accent colour (docs/themes.md, "Make a theme"): the work
// behind scripts/make-theme.js, which Vega runs for the user. It writes a complete theme folder in <data folder>/themes/<id>
// and checks it with server/theme.js readTheme, the same reader the server uses.
//
// The steps, each one optional past the first two so a theme always comes out:
//   1. background: scaled to a long side of 2560 (JPEG), its veil picked from its dark tones, a 16:10 thumbnail
//   2. character: lifted off its background (its own transparency, else macOS Vision's foreground mask, else a flood from the
//      border's colour) and trimmed, so it stands in the room with no rectangle round it
//   3. poses: talk, work and listen drawn from idle by an image model (a provider: codex now), each cut out and aligned onto
//      idle's canvas; one that fails, or drifts from idle's silhouette, is idle instead, with a note
//   4. motion: "portrait", the page's gentle breathing, bob and pulse for a still raster character (mock.css)
//   5. placement: per layout, from the character's proportions (and its face, when Vision finds one), head above the box
//   6. theme.json, validated
//
// The pixel work is scripts/theme-image.swift, compiled once (macOS only; with no Swift the images are copied as they are).
// Image models cost the user's plan allowance: every generation is cached by its input and prompt, in
// <data folder>/themes/.make-theme-cache (a dot folder, which the theme list skips).
import { execFile, spawn, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { basename, dirname, extname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { BUILTIN, readTheme, userThemesDir } from '../server/theme.js';
import { accentValue } from '../public/accent.js';

const here = dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);
export const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const BG_LONG = 2560, CHAR_MAX_H = 1600, THUMB = [640, 400];
// A pose whose silhouette overlaps idle's less than this, after aligning, has drifted: a different framing, size or figure
export const MIN_IOU = 0.72;
// A cut-out whose top and side borders are still this solid kept its background (the white rectangle)
export const MAX_EDGE = 0.2;
// A character this much of the backdrop's own colour (a white robot drawn on a white sheet) is the risky case: the cut-out
// keeps what the outline encloses, but a gap in the outline lets the backdrop in, so a note says to check it, and its poses
// are drawn on a flat colour far from the character's instead of the same backdrop
export const MAX_PALE = 0.25;
// A cut-out that cleared this much of what Vision called the character, in pieces bigger than a hair gap, lost parts of it
export const MAX_HOLES = 0.02;

// ---- the image tool (scripts/theme-image.swift) ----------------------------------------------------------------------

// The compiled helper: (command, ...args) → its JSON, or null when this machine can't build it (not a Mac, no Swift)
export async function imageTool({ env = process.env } = {}) {
  if (env.THEME_IMAGE_TOOL === 'none' || process.platform !== 'darwin') return null;
  const src = join(here, 'theme-image.swift');
  const hash = createHash('sha256').update(readFileSync(src)).digest('hex').slice(0, 16);
  const bin = join(tmpdir(), 'star-quest-theme-image', hash);
  if (!existsSync(bin)) {
    if (spawnSync('which', ['swiftc']).status !== 0) return null;
    mkdirSync(dirname(bin), { recursive: true });
    const tmp = `${bin}.${process.pid}`;
    try { await run('swiftc', ['-O', src, '-o', tmp], { timeout: 300_000 }); renameSync(tmp, bin); } catch (err) {
      rmSync(tmp, { force: true });
      throw new Error(`The image helper didn't build (swiftc): ${String(err.stderr || err.message).trim().split('\n').slice(0, 3).join(' ')}`);
    }
  }
  return async (cmd, ...args) => {
    try {
      const { stdout } = await run(bin, [cmd, ...args.map(String)], { timeout: 180_000, maxBuffer: 1 << 20 });
      return JSON.parse(stdout.trim().split('\n').pop());
    } catch (err) { throw new Error(String(err.stderr || err.message).trim()); }
  };
}

// ---- image providers -------------------------------------------------------------------------------------------------
// A provider draws a new image from a reference and a prompt: { name, available(): boolean, edit({ image, prompt, out }) }.
// edit resolves when out exists, or throws why not. codex: the Codex CLI, logged in with the user's ChatGPT plan, run
// non-interactively in an empty scratch folder with the reference attached. A video provider (looping poses) can sit
// beside it later; the poses already take a webm or mp4.

export function codexProvider({ bin = 'codex', timeoutMs = 8 * 60_000, log = () => {} } = {}) {
  let ok;
  return {
    name: 'codex',
    available() { return (ok ??= spawnSync(bin, ['--version'], { stdio: 'ignore', timeout: 20_000 }).status === 0); },
    async edit({ image, prompt, out }) {
      const dir = mkdtempSync(join(tmpdir(), 'sq-make-theme-'));
      const name = basename(out);
      try {
        const args = ['exec', '--sandbox', 'workspace-write', '--skip-git-repo-check', '-i', image, '--',
          `${prompt}\n\nUse your image generation tool, with the attached image as the reference. Save the result as ${name} in the current directory. Write no other files.`];
        const code = await new Promise(res => {
          const child = spawn(bin, args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
          let err = '';
          child.stderr.on('data', d => { err = (err + d).slice(-2000); });
          const timer = setTimeout(() => { child.kill('SIGTERM'); log(`  codex took over ${Math.round(timeoutMs / 60_000)} minutes; stopped it`); }, timeoutMs);
          child.on('error', e => { clearTimeout(timer); err += e.message; res(-1); });
          child.on('close', c => { clearTimeout(timer); if (c) log(`  codex exited ${c}: ${err.trim().split('\n').pop() ?? ''}`); res(c); });
        });
        // its file by name, or else the one PNG it made under another name
        const made = existsSync(join(dir, name)) ? join(dir, name) : readdirSync(dir).filter(f => /\.(png|webp|jpe?g)$/i.test(f)).map(f => join(dir, f))[0];
        if (!made) throw new Error(code ? `codex failed (exit ${code})` : 'codex made no image');
        copyFileSync(made, out);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    },
  };
}
export const PROVIDERS = { codex: codexProvider };

// What each pose changes. Everything else stays as idle, so the page's cross-fade only changes a face or a hand
export const POSE_PROMPTS = {
  talk: 'mid-speech: the mouth open as if saying a word, eyebrows lively',
  work: 'focused on a task: eyes looking down at what the hands hold (or at a tool), a slight concentrating frown, mouth closed',
  listen: 'listening attentively: the head tilted slightly to one side, eyes on the viewer, a soft closed-mouth smile',
};
// backdrop: { hex, name } when the character is the colour of its own backdrop: the pose is drawn on that flat colour instead,
// so its cut-out is clean (the tool picks it, far from every colour in the character)
export const posePrompt = (pose, backdrop = null) => `Edit the attached image. Keep the SAME character: same art style, same colours, same clothes, same lighting, ${backdrop ? '' : 'same background, '}same canvas size and aspect ratio, and the character in exactly the same position and at the same size in the picture. Change ONLY the expression and the gesture, to show the character ${POSE_PROMPTS[pose]}.${backdrop ? ` Replace the background with a solid, flat ${backdrop.name} (${backdrop.hex}) filling the whole canvas: no shadow, gradient, texture or floor, and none of that colour on the character.` : ''} No text.`;

// ---- placement -------------------------------------------------------------------------------------------------------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const half = v => Math.round(v * 2) / 2;
// Where the chin is, as a fraction of the trimmed character's height: from the face Vision found, else from the proportions
// (a full figure, tall and thin, has its chin high; a bust, nearly square, has it near the middle)
export function chinOf({ w, h, face }) {
  if (face && face[3] > 0.03) return clamp(face[1] + face[3] * 1.08, 0.08, 0.7);
  return clamp(0.5 / (h / w), 0.12, 0.6);
}
// Per layout ({ desktop, aside, phone, voice }, docs/themes.md), the height and top that keep the chin above the dialog box
// (its top is at 53svh at the most on a desktop, mock.css), capped so a wide character doesn't fill the screen
export function placementFor(dims) {
  const r = dims.h / dims.w, chin = chinOf(dims);
  const fit = (top, chinAt, max, maxWide) => {
    const height = half(clamp(Math.min((chinAt - top) / chin, max, maxWide * r), 40, max));
    return { height: `${height}svh`, y: `${top}svh` };
  };
  const desktop = fit(8, 48, 112, 95), aside = fit(11, 46, 92, 80), voice = fit(4, 52, 118, 100), phone = fit(5, 44, 80, 55);
  return {
    placement: {
      desktop: { ...desktop, x: '50%' },
      aside,
      // a trimmed picture has no headroom of its own: 3rem keeps the hair clear of the menu strip
      phone: { height: phone.height, x: '50%', y: '3rem' },
      voice,
    },
    chin: Math.round(chin * 1000) / 1000,
    chinFrom: dims.face && dims.face[3] > 0.03 ? 'its face' : 'its proportions',
  };
}

// ---- the theme -------------------------------------------------------------------------------------------------------

export const defaultDataDir = (env = process.env) => env.STAR_QUEST_DIR || join(homedir(), '.star-quest');
const sha = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest('hex').slice(0, 24); };

// opts: { id, name, background, character, accent, description?, alt?, data?, generate = true, force = false,
//         redraw = [] (poses to draw again rather than take from the cache), provider = 'codex', codex = 'codex' }. io: { log, tool, providers } to stand in for the real ones (tests).
// Resolves { dir, theme, manifest, notes } or throws a plain sentence
export async function makeTheme(opts, io = {}) {
  const log = io.log ?? (() => {});
  const notes = [];
  const note = s => { notes.push(s); log(`  note: ${s}`); };
  const { id, name } = opts;
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('--id: lower-case letters, digits, - and _, up to 40 characters, starting with a letter or digit');
  if (BUILTIN.includes(id)) throw new Error(`--id: ${id} is a built-in theme's name; pick another`);
  if (typeof name !== 'string' || !name.trim() || name.length > 40) throw new Error('--name: a display name, up to 40 characters');
  const accent = opts.accent == null ? null : accentValue(opts.accent);
  if (opts.accent != null && !accent) throw new Error(`--accent: ${opts.accent} is not a colour; a hex like "#ff7a3d"`);
  for (const k of ['background', 'character']) {
    if (!opts[k] || !existsSync(opts[k]) || !statSync(opts[k]).isFile()) throw new Error(`--${k}: ${opts[k] ?? '(none given)'} is not a file`);
  }
  const data = resolve(opts.data ?? defaultDataDir());
  const themes = userThemesDir(data);
  const target = join(themes, id);
  if (existsSync(target) && !opts.force) throw new Error(`${target} is already there; pass --force to replace it, or pick another --id`);
  const work = join(themes, `.${id}.making`);
  const cache = join(themes, '.make-theme-cache');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  mkdirSync(cache, { recursive: true });

  try {
    const tool = 'tool' in io ? io.tool : await imageTool();
    if (!tool) note('No image helper here (it needs macOS with Swift: xcode-select --install). The images are used as they are: no cut-out, no resizing, poses all idle.');

    // 1. the background
    log('Background');
    let bgFile, veil = '#14110e', menuVeil = 0, thumbnail = null;
    if (tool) {
      const bg = await tool('background', opts.background, join(work, 'background.jpg'), BG_LONG, join(work, 'thumb.jpg'), ...THUMB);
      bgFile = 'background.jpg'; veil = bg.veil; menuVeil = bg.menuVeil;
      log(`  ${bg.w}×${bg.h} JPEG; veil ${veil} from its darkest tenth; menu veil ${menuVeil} (from the highlights behind the menu screens' headings)`);
    } else {
      bgFile = `background${extname(opts.background).toLowerCase()}`;
      copyFileSync(opts.background, join(work, bgFile));
      log(`  copied as ${bgFile}; veil left at the default ${veil}`);
    }

    // 2. the character, cut out
    log('Character');
    let dims, method = 'none', poseBackdrop = null;
    const idleFile = tool ? 'idle.png' : `idle${extname(opts.character).toLowerCase()}`;
    if (tool) {
      const c = await tool('cutout', opts.character, join(work, idleFile), CHAR_MAX_H);
      dims = c; method = c.method;
      log(`  cut out by ${c.method}, trimmed to ${c.w}×${c.h}${c.face ? '; a face found' : ''}`);
      if (c.backdrop) log(`  on a plain ${c.backdrop} backdrop; ${Math.round(c.pale * 100)}% of the character is that colour`);
      if (c.pale > MAX_PALE) {
        poseBackdrop = { hex: c.contrast, name: c.contrastName };
        note(`the character is much the colour of its background (${Math.round(c.pale * 100)}% of it is ${c.backdrop}). What its outline encloses is kept, but where the outline has a gap the background gets in: check that no part of it is see-through. A picture on a contrasting plain background (a flat colour far from the character's, such as ${c.contrastName}), or with a transparent background, cuts out cleanly.`);
      }
      if (c.holes > MAX_HOLES) note(`the cut-out cleared ${Math.round(c.holes * 100)}% of what looks like the character, in pieces bigger than a gap in the hair: parts of it may be see-through. Give the picture on a contrasting plain background, or with a transparent background.`);
      if (c.edge > MAX_EDGE) note(`the cut-out's top and sides are still ${Math.round(c.edge * 100)}% solid: some of the picture's background may show round the character. A picture on a plain background, or one with a transparent background, cuts out cleanly.`);
    } else {
      copyFileSync(opts.character, join(work, idleFile));
      dims = { w: 2, h: 3, face: null };
      if (!/\.(png|webp|gif|avif|apng)$/i.test(opts.character)) note('the character is a picture with no transparency and nothing here can cut it out: it will show as a rectangle in the room.');
    }

    // 3. the poses
    const poses = { idle: idleFile };
    const generate = opts.generate !== false && !!tool;
    const providerName = opts.provider ?? 'codex';
    const make = io.providers?.[providerName] ?? PROVIDERS[providerName];
    if (!make) throw new Error(`--provider: no provider called ${providerName}; there is ${Object.keys(PROVIDERS).join(', ')}`);
    const provider = generate ? make({ bin: opts.codex ?? 'codex', log }) : null;
    if (opts.generate === false) log('Poses: not generated (--no-generate); talk, work and listen are idle');
    else if (!tool) log('Poses: talk, work and listen are idle');
    else if (!provider.available()) { note(`${providerName} isn't here or doesn't run, so talk, work and listen are idle. Install and log in to the Codex CLI to have them drawn.`); }
    else {
      log(`Poses, drawn by ${provider.name} from the character picture${poseBackdrop ? `, on a flat ${poseBackdrop.name} (${poseBackdrop.hex}) backdrop so they cut out cleanly` : ''}`);
      const redraw = new Set(opts.redraw ?? []);
      const ref = readFileSync(opts.character);
      for (const pose of ['talk', 'work', 'listen']) {
        const prompt = posePrompt(pose, poseBackdrop);
        const cached = join(cache, `${sha(provider.name, '\0', prompt, '\0', ref)}.png`);
        if (redraw.has(pose)) rmSync(cached, { force: true });
        try {
          if (existsSync(cached)) log(`  ${pose}: from the cache`);
          else { log(`  ${pose}: drawing (a minute or two)…`); await provider.edit({ image: resolve(opts.character), prompt, out: cached }); }
          const a = await tool('align', join(work, idleFile), cached, join(work, `${pose}.png`));
          if (a.iou < MIN_IOU) { rmSync(join(work, `${pose}.png`), { force: true }); note(`${pose} drifted from idle (its silhouette overlaps idle's ${Math.round(a.iou * 100)}%, under ${Math.round(MIN_IOU * 100)}%), so ${pose} is idle. Run again with --redraw ${pose} to draw it again.`); continue; }
          poses[pose] = `${pose}.png`;
          if (a.holes > MAX_HOLES) note(`${pose}'s cut-out cleared ${Math.round(a.holes * 100)}% of what looks like the character: parts of it may be see-through. Run again with --redraw ${pose}, or use --no-generate.`);
          log(`  ${pose}: cut out by ${a.method}, aligned to idle (overlap ${Math.round(a.iou * 100)}%, scale ${a.scale}, moved ${a.dx}, ${a.dy})`);
        } catch (err) { note(`${pose} couldn't be drawn (${err.message.split('\n')[0].slice(0, 160)}), so ${pose} is idle.`); }
      }
    }

    // 5. placement
    const place = placementFor(dims);
    const raster = !/\.svg$/i.test(idleFile);
    if (tool) {
      const d = place.placement.desktop;
      await tool('thumb', join(work, bgFile), join(work, idleFile), join(work, 'thumb.jpg'), ...THUMB, parseFloat(d.y) / 100, parseFloat(d.height) / 100);
      thumbnail = 'thumb.jpg';
    }

    // 6. theme.json, checked
    const manifest = {
      name: name.trim(),
      ...(opts.description ? { description: opts.description.trim() } : {}),
      background: { file: bgFile, veil, menuVeil },
      ...(accent ? { accent } : {}),
      ...(thumbnail ? { thumbnail } : {}),
      character: {
        ...(opts.alt ? { alt: opts.alt.trim() } : {}),
        poses,
        motion: raster ? 'portrait' : 'none',
        placement: place.placement,
      },
    };
    writeFileSync(join(work, 'theme.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const r = readTheme(work, id);
    if (r.error) throw new Error(`The theme.json made doesn't pass the theme reader: ${r.error}`);
    rmSync(target, { recursive: true, force: true });
    renameSync(work, target);
    return { dir: target, theme: r.theme, manifest, notes, placement: place, cutout: method };
  } catch (err) {
    rmSync(work, { recursive: true, force: true });
    throw err;
  }
}
