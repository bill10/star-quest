// The colony on Home (desktop, a theme whose scene names plots: Star Quest's planet): a district per project, built up as its
// tokens are spent (server/tokens.js counts them from Claude Code's transcripts and sends colony-state). The quest's
// direction (owner, 12/6-12/7): every message gets visible feedback, tokens are the resource, each project is a place on
// the planet that workers build up, and the user never decides any spending.
//
// - Each project Star Quest knows takes a plot of the theme's scene (theme.json scene.plots) from the start, the one the
//   server gave it (most tokens first, then kept), and is drawn at its stage: STAGES, by its tokens since the colony began
//   (server/tokens.js since; owner 12/8: "All projects should start an empty lot, right? Then as I work on them, they
//   develop into more complete buildings"). So every project starts as an empty lot and grows. On Star Quest the plots are the buildings
//   painted in the planet art (owner 12/8: "the site you created looks much worse than the sites already on the planet, why
//   not just use the site already there?"): the art shows their ground worked bare, and each stage is that building cut out
//   of the art (crowned) or edited from it, frames of a raster sheet (scene.sites; rasterSprite), frame 0 the empty lot
//   (graded ground, survey stakes and string, lamps and a flag, no building). Every site starts that small (owner 12/8:
//   "shouldn't the sites start with similar size, and then the one with more tokens grow bigger and taller?"): a big site's lot
//   and scaffold are the open ground's (lookOf: a stage may draw from another sheet, at another size and spot), and only a
//   crowned one fills its whole painted site; its box is its stage's size, so its hover, crew and the pour follow. The first three are the art's three painted
//   sites, one project each (owner 12/8: "3 projects are squeezed into one site... There is already three sites on the
//   ground - they are not used"): the city, the central base behind the landing pad (owner 12/8: open ground between, so the
//   pad is no project's), the construction yard, each a whole complex on one sheet, hovered anywhere on it (span) and
//   worked at the art's size (--u). A theme with plots but no sites gets the colony's own SVG sprites (spriteSvg).
// - The pour (owner 12/7: "It doesn't need to send a rocket for every message I send... if I send a message for project
//   A, then A's site starts building with tokens 'pour' into it"; Vega 12/7: "must be obvious at a glance"): on a send, a
//   bright stream (a ribbon of light, dozens of glowing tokens with short trails) arcs from the chat up into the district
//   the turn works on (colony-state's pour: the projects its Star Quest calls name, server/pour.js), splashing where it
//   lands. A short burst (POUR_MIN to POUR_CAP by the message's length; owner: the stream "doesn't need to be there for a super long time"), then it dries up; a
//   fresh one goes to each further district the turn moves to. That district plainly works for the whole turn: a work-light
//   halo, welding sparks, steam and its painted crew at it.
// - Vega is no district (owner 12/8: "Why does VEGA have a building on the site? It is not a project and it is always on
//   forever."), and every send still shows (owner 12/6). So a send whose turn names no project yet pours its burst onto the
//   landing pad (theme.json scene.pad, the art's landing pad: PAD), splashing there while the pad glows a moment, and
//   no district looks busy for it: only a turn or a worker on a project lights a site. Once the turn names a project, a
//   fresh burst goes to that district. When a turn's tokens land
//   (the next count after its Stop) the district pulses, the count it spent floats up ("−42k"), and if it crossed a
//   threshold it then rises to its new stage from the ground; a new one rises from its plot. A turn that touched no
//   project lands on no district: only the corner's total ticks up. A worker at work (colony-state's trickle) has a thin steady
//   trickle fall into its repo's site, from the builder drone over it.
// - The builder drone (owner, 12/13: "How about removing the crane, have a flying machine that drops those token streams into the site...
//   kinda like 3D printing"): one per trickling site, a raster sprite painted to match the art (theme.json scene.sprites.drone). It
//   flies in when the trickle starts, hovers over the site's work, the streams falling from its nozzle, and flies
//   off when the trickle stops. The worker's trickle only: a send's pour brings no craft. The painted sites have no crane: the drone
//   is the builder.
//   While it hovers it passes slowly back and forth over the building (owner, 12/13: "make it move around a little bit so the token
//   streams drop around the building like 'printing' the building"), easing at the turns, leaning a little into its way. Each token
//   falls straight down from where it was let go, so the falling ones trace where the drone has just been, and lands on the
//   building with a small glow. Where it passes and how high they land come from what the theme gives (span, hot, foot, and the
//   roofline read off the stage's painted frame: passOf, rooflineOf); on a wide complex, only the part being worked on, and never
//   where a nearer site's ground covers the building. CSS
//   alone moves it all (mock.css: transform and opacity): the tokens loop with the pass (lay()), so several sites at once cost no
//   script and no layout per frame
// - Ambient life, so it is never a still picture: rovers on the art's roads (painted with the art, theme.json scene.sprites, each
//   facing the way it drives), a painted crew at each site at work (owner 12/8: "The people on the construction sites don't move"), beacons and windows blinking on their own
//   clocks, steam over the sites at work, haze drifting. No craft flies in for a send (no rocket: owner
//   12/7) or on its own (12/8); the one that does is a working site's builder drone (above).
// - Raster or nothing (owner 12/8 on the drawn work crane: "your hand drawn crane looks bad compared to the crane in the image.
//   Please don't draw your toy stuff"): nothing drawn in flat SVG or CSS shapes sits over a painted site. What shows on Star Quest's
//   planet is the painted art, a raster sprite painted to match it (a site's sheet, the rovers, the crew, the builder drone), or light (halo, glow,
//   welding flashes and sparks, steam, the pour and the trickle, lit windows and beacons). The SVG sprites and rover below are
//   kept only as the fallback for a plot with no painted site, or a theme with no rover sheet (never the case on Star Quest, whose
//   every plot has a site and which has its rover and worker sheets). No crane stands on a painted site, drawn or
//   painted (owner 12/13): the builder drone does that work.
// - Quiet: no labels, a district's name shows on hover; one small readout of the total in the room's corner, the exact
//   number on hover. Decoration only (aria-hidden), never on a phone, nothing moves under prefers-reduced-motion (the
//   districts still show at their stage). mock.css "the colony" draws it.

// The stages, by tokens spent since the colony began (input + output + cache writes; server/tokens.js). Set from this
// machine's transcripts (12/8, aggregates only): a project worked on most days spends about 1-3M tokens a day it is worked
// on, a single quest about 150k (a small one 40k). So one real session puts up a scaffold, a busy project has a building
// in a day or two and a tower within a week or two, and is complete in about a month
export const STAGES = [
  { at: 0, name: 'lot' }, // an empty lot: graded ground, survey stakes, lamps and a flag, no building
  { at: 30e3, name: 'scaffold' }, // a foundation and scaffolding: the first real session
  { at: 2e6, name: 'low' }, // the building's shell going up (a busy project's day or two)
  { at: 10e6, name: 'tower' }, // nearly done (about a week of busy work)
  { at: 40e6, name: 'crowned' }, // complete, lit, its beacon on (about a month)
];
// A send's pour length follows its message: POUR_MIN seconds for a word, rising on a square-root curve to POUR_CAP at POUR_FULL characters, so a long paragraph never pours for long
export const POUR_MIN = .6, POUR_CAP = 2, POUR_FULL = 400;
const weight = chars => Math.min(1, Math.sqrt(Math.max(0, Number(chars) || 0) / POUR_FULL)); // 0 (nothing) to 1 (a long paragraph)
export const pourSeconds = chars => POUR_MIN + (POUR_CAP - POUR_MIN) * weight(chars);
export const pourDensity = chars => .6 + .4 * weight(chars); // its token count scales too: 60% to 100% of the full burst
// A district added to a turn already pouring gets a brief top-up (at most POUR_MIN, never longer than the send's pour), once per turn:
// the seconds, or 0 if it has had its one (topped, the turn's districts topped up, is marked)
export function topUpSeconds(sendSeconds, plot, topped) {
  if (topped.has(plot)) return 0;
  topped.add(plot);
  return Math.min(POUR_MIN, sendSeconds);
}
export const stageOf = tokens => { let s = -1; STAGES.forEach((st, i) => { if (tokens >= st.at) s = i; }); return s; }; // -1: no count

// 2.4M, 950k, 12k, 830; 1.2B
export function shortTokens(n) {
  const f = (v, u) => `${v < 9.95 ? (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '') : Math.round(v)}${u}`;
  return n >= 999.5e6 ? f(n / 1e9, 'B') : n >= 999.5e3 ? f(n / 1e6, 'M') : n >= 999.5 ? f(n / 1e3, 'k') : String(Math.round(n));
}
export const exactTokens = n => `${Math.round(n).toLocaleString('en-US')} tokens spent`;

// --- The sprites: small SVGs in the planet art's style, drawn on an 80×100 box whose ground point is (40, 90). The art is
// seen from above and in front, lit warm from inside at night: lavender-grey hulls with a lighter roof plane and a thin dark
// outline, warm windows that glow, ochre cranes, dusty worked ground. Shared gradients are in DEFS, put once in the page
export const DEFS = `<svg class="colony-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>
<linearGradient id="cq-front" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9bad2"/><stop offset="1" stop-color="#7f82a3"/></linearGradient>
<linearGradient id="cq-side" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6a6e90"/><stop offset="1" stop-color="#474a69"/></linearGradient>
<linearGradient id="cq-roof" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e2e2ee"/><stop offset="1" stop-color="#b3b5cc"/></linearGradient>
<linearGradient id="cq-tower" x1="0" x2="1"><stop offset="0" stop-color="#c9cbdd"/><stop offset=".3" stop-color="#aeb1ca"/><stop offset=".75" stop-color="#7a7e9f"/><stop offset="1" stop-color="#4f5373"/></linearGradient>
<linearGradient id="cq-dome" x1=".2" y1="0" x2=".8" y2="1"><stop offset="0" stop-color="#e6e5f0"/><stop offset=".6" stop-color="#b6b6cd"/><stop offset="1" stop-color="#7c7c9c"/></linearGradient>
<linearGradient id="cq-glass" x1=".2" y1="0" x2=".8" y2="1"><stop offset="0" stop-color="#dff8ff"/><stop offset=".55" stop-color="#85c6dc"/><stop offset="1" stop-color="#46668a"/></linearGradient>
<radialGradient id="cq-ground"><stop offset="0" stop-color="#b8a07a" stop-opacity=".85"/><stop offset=".6" stop-color="#9c8664" stop-opacity=".6"/><stop offset="1" stop-color="#8a7759" stop-opacity="0"/></radialGradient>
<radialGradient id="cq-glow"><stop offset="0" stop-color="#ffbb5e" stop-opacity=".55"/><stop offset="1" stop-color="#ffbb5e" stop-opacity="0"/></radialGradient>
<filter id="cq-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".9"/></filter>
<filter id="cq-bloom" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="1.8"/></filter>
</defs></svg>`;

const OUT = '#23263d', WIN = '#ffbf63', WIN_HOT = '#ffe1a0', DARK_WIN = '#3e4260', CRANE = '#d69c38', CRANE_D = '#73531b';
const ln = (w = .45) => `stroke="${OUT}" stroke-opacity=".55" stroke-width="${w}" stroke-linejoin="round"`;
// worked ground under a district, wider than it, and its soft shadow
const ground = (rx = 30) => `<ellipse cx="40" cy="89.5" rx="${rx}" ry="${rx * .3}" fill="url(#cq-ground)"/>`;
const shadow = (w = 20) => `<ellipse cx="44" cy="90.2" rx="${w}" ry="${w * .2}" fill="#0b0d1d" opacity=".5" filter="url(#cq-soft)"/>`;
const lamp = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="5" ry="1.8" fill="${WIN}" opacity=".35" filter="url(#cq-bloom)"/><line x1="${x}" y1="${y}" x2="${x}" y2="${y - 4}" stroke="#2f3247" stroke-width=".55"/><g class="lamp"><circle cx="${x}" cy="${y - 4.3}" r="2.4" fill="url(#cq-glow)"/><circle cx="${x}" cy="${y - 4.3}" r=".65" fill="${WIN_HOT}"/></g>`;
// lit windows in a row (op(i): how lit each is), a faint warm glow behind them
const windows = (x, y, n, w = 2.6, h = 2.2, gap = 1.6, op = () => 1) => {
  const span = n * w + (n - 1) * gap;
  return `<rect x="${x - 1}" y="${y - .8}" width="${span + 2}" height="${h + 1.6}" fill="${WIN}" opacity=".55" filter="url(#cq-bloom)"/>`
    + Array.from({ length: n }, (_, i) => `<rect x="${x + i * (w + gap)}" y="${y}" width="${w}" height="${h}" rx=".3" fill="${op(i) ? WIN : DARK_WIN}"${op(i) ? ' class="w"' : ''}/>`).join('');
};
// a habitat module seen from above and in front, rounded as the art's are: its front wall with lit windows and a door, its
// right side in shade and its curved roof running back (cx: its middle, w its width, h its wall's height, d how deep it is)
function module(cx, w, h, base = 90, { door = true, d = Math.min(12, w * .5) } = {}) {
  const x = cx - w / 2, y = base - h, dx = d * .42, dy = d * .55, r = Math.min(h * .42, w * .2);
  const n = Math.max(2, Math.floor((w - (door ? 8 : 3)) / 4.2)), per = Math.ceil(n / 2), wy = y + h * .36;
  const row = door ? windows(x + 1.9, wy, per) + windows(x + w - 1.9 - (per * 2.6 + (per - 1) * 1.6), wy, per) : windows(cx - (n * 4.2 - 1.6) / 2, wy, n);
  const top = (ox, oy) => `${x + ox} ${y + r + oy}Q${x + ox} ${y + oy} ${x + r + ox} ${y + oy}H${x + w - r + ox}Q${x + w + ox} ${y + oy} ${x + w + ox} ${y + r + oy}`;
  return `<path d="M${x + w} ${base}L${x + w + dx} ${base - dy}V${y + r - dy}L${x + w} ${y + r}Z" fill="url(#cq-side)" ${ln()}/>`
    + `<path d="M${top(0, 0)}L${x + w + dx} ${y + r - dy}Q${x + w + dx} ${y - dy} ${x + w + dx - r} ${y - dy}H${x + dx + r}Q${x + dx} ${y - dy} ${x + dx} ${y + r - dy}Z" fill="url(#cq-roof)" ${ln()}/>`
    + `<path d="M${x + r + dx * .5} ${y - dy * .5}H${x + w - r + dx * .5}" stroke="#fff" stroke-opacity=".4" stroke-width=".5"/>`
    + `<path d="M${top(0, 0)}V${base}H${x}Z" fill="url(#cq-front)" ${ln()}/>`
    + `<path d="M${x + r * .5} ${y + r * .45}Q${x + r * .6} ${y + r * .1} ${x + r} ${y + .25}H${x + w - r}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width=".45"/>`
    + row
    + (door ? `<ellipse cx="${cx}" cy="${base + 1.2}" rx="7" ry="2" fill="${WIN}" opacity=".45" filter="url(#cq-bloom)"/><rect x="${cx - 3.6}" y="${base - h * .66}" width="7.2" height="${h * .66}" fill="${WIN}" opacity=".5" filter="url(#cq-bloom)"/><rect x="${cx - 2.2}" y="${base - h * .56}" width="4.4" height="${h * .56 - 1}" rx="1.2" fill="${WIN}"/>` : '')
    + `<rect x="${x}" y="${base - 1.3}" width="${w}" height="1.3" fill="${OUT}" opacity=".45"/>`;
}
// a cylinder tower seen from a little above: its cap, light and shade, two columns of windows (lit: which are) and a cyan strip
function tower(cx, w, top, base, lit) {
  const x = cx - w / 2, ry = w * .26, rows = Math.floor((base - top - 7) / 4.2);
  let wins = '';
  for (let r = 0; r < rows; r++) for (const [c, col] of [[.18, 0], [.48, 1]]) {
    const on = lit[(r * 2 + col) % lit.length];
    wins += `<rect x="${x + w * c}" y="${top + ry + 2.5 + r * 4.2}" width="${w * .18}" height="2.2" rx=".3" fill="${on ? WIN : DARK_WIN}"${on ? ' class="w"' : ''}/>`;
  }
  return `<path d="M${x} ${top}V${base}A${w / 2} ${ry} 0 0 0 ${x + w} ${base}V${top}Z" fill="url(#cq-tower)" ${ln()}/>`
    + `<rect x="${x + w * .12}" y="${top + ry + 2}" width="${w * .6}" height="${base - top - ry - 5}" fill="${WIN}" opacity=".3" filter="url(#cq-bloom)"/>${wins}`
    + `<rect x="${x + w * .76}" y="${top + ry + 2}" width=".9" height="${base - top - ry - 6}" fill="#8ff0ff" opacity=".6"/>`
    + `<ellipse cx="${cx}" cy="${top}" rx="${w / 2}" ry="${ry}" fill="url(#cq-roof)" ${ln()}/>`;
}
// a dome with its lit band (glass: the crowned tower's cap)
const dome = (cx, base, rx, ry, glass = false) => `<path d="M${cx - rx} ${base}a${rx} ${ry} 0 0 1 ${rx * 2} 0a${rx} ${rx * .3} 0 0 1 ${-rx * 2} 0z" fill="url(#cq-${glass ? 'glass' : 'dome'})" ${ln()}/>`
  + `<path d="M${cx - rx * .6} ${base - ry * .78}Q${cx} ${base - ry * .35} ${cx + rx * .6} ${base - ry * .78}M${cx - rx * .92} ${base - ry * .38}Q${cx} ${base + ry * .1} ${cx + rx * .92} ${base - ry * .38}M${cx - rx * .3} ${base - ry * .96}L${cx - rx * .4} ${base + rx * .28}M${cx + rx * .3} ${base - ry * .96}L${cx + rx * .4} ${base + rx * .28}" fill="none" stroke="${OUT}" stroke-opacity=".3" stroke-width=".35"/>`
  + `<path d="M${cx - rx} ${base}a${rx} ${rx * .3} 0 0 0 ${rx * 2} 0" fill="none" stroke="${WIN}" stroke-width="1.3" opacity=".85"/>`;
// a crane, part of a drawn sprite (themes with plots but no painted sites): its lattice mast at x up to top, the jib out over
// the work, its load hanging from a trolley on a cable, the cab and a beacon. Still, as a painted crane is
function crane(x, top, reach = 26, load = 18) {
  const lattice = [], tx = x - reach + 5;
  for (let y = 89; y > top + 3; y -= 3.4) lattice.push(`M${x - 1.1} ${y}L${x + 1.1} ${y - 3.4}`);
  return `<g class="crane"><path d="M${x - 1.1} 90V${top}M${x + 1.1} 90V${top}${lattice.join('')}" stroke="${CRANE}" stroke-width=".7" fill="none"/>`
    + `<path d="M${x - reach} ${top}H${x + 9}M${x - reach} ${top + 1.5}H${x + 9}M${x - reach} ${top + 1.5}L${x} ${top - 5}L${x + 9} ${top}" stroke="${CRANE}" stroke-width=".8" fill="none"/>`
    + `<rect x="${x + 5.5}" y="${top - .6}" width="4.5" height="3.4" fill="#4b4f6b" ${ln(.35)}/>`
    + `<rect x="${tx - 1.6}" y="${top + .6}" width="3.2" height="1.6" fill="#4b4f6b"/>`
    + `<line x1="${tx}" y1="${top + 1.5}" x2="${tx}" y2="${top + load}" stroke="#20243a" stroke-width=".4"/><rect x="${tx - 2.3}" y="${top + load}" width="4.6" height="3.2" fill="#9297b3" ${ln(.35)}/>`
    + `<rect x="${x - 2.1}" y="${top + 1.2}" width="4.2" height="3.4" rx=".5" fill="${CRANE_D}"/><rect x="${x - 1.3}" y="${top + 1.9}" width="2.6" height="1.3" fill="${WIN}"/>`
    + `<circle cx="${x}" cy="${top - 5.6}" r=".7" fill="#ff7a5c" class="beacon"/></g>`;
}
function scaffold(x0, x1, y0, y1, cols = 3) {
  const xs = Array.from({ length: cols + 1 }, (_, i) => x0 + (x1 - x0) * i / cols), ys = [];
  for (let y = y1; y >= y0 - .01; y -= 6.5) ys.push(y);
  const bars = xs.map(x => `M${x} ${y1}V${ys.at(-1)}`).join('') + ys.map(y => `M${x0} ${y}H${x1}`).join('')
    + xs.slice(1).map((x, i) => ys.slice(1).map((y, j) => ((i + j) % 2 ? `M${xs[i]} ${y}L${x} ${ys[j]}` : `M${xs[i]} ${ys[j]}L${x} ${y}`)).join('')).join('');
  return `<path d="${bars}" stroke="#2a2533" stroke-width="1.3" fill="none" opacity=".45"/><path d="${bars}" stroke="#b9853a" stroke-width=".5" fill="none"/>`;
}

const SPRITES = [
  // lot: an empty staked plot, lamps at its corners and a flag, nothing built yet
  () => `${ground(26)}<path d="M15 89.5L40 83L65 89.5L40 96Z" fill="#7b7262" opacity=".3" stroke="#e8dcc0" stroke-opacity=".8" stroke-width=".55" stroke-dasharray="1.8 1.2"/>`
    + `${lamp(15, 89.5)}${lamp(40, 83)}${lamp(65, 89.5)}${lamp(40, 96)}`
    + `<line x1="49" y1="88" x2="49" y2="71" stroke="#c9ccd6" stroke-width=".6"/><path d="M49 71.4l6.5 2-6.5 2.1z" fill="#c95a4c" ${ln(.3)}/>`,
  // scaffold: a slab, the first floor going up inside its scaffolding, a crane over it
  () => `${ground()}${shadow(17)}<path d="M20 90.5V87.2L40 84.5L60 87.2V90.5Z" fill="#8e92aa" ${ln()}/><path d="M20 87.2L40 84.5L60 87.2L40 88.6Z" fill="#c3c6d8" ${ln(.4)}/>`
    + `${module(33, 16, 7, 86.4, { door: false })}${scaffold(23, 55, 63, 86.4)}`
    + `${crane(62, 40, 27, 15)}${lamp(15, 91)}`,
  // low: a lit habitat module with a dome on its roof and an annex, the crane still up
  () => `${ground(31)}${shadow(22)}${module(16, 12, 8)}${module(38, 30, 14)}${dome(44, 72.5, 7, 6.5)}`
    + `${crane(65, 46, 22, 13)}${lamp(8, 92)}`,
  // tower: a tower on the module, an antenna, the crane at its shoulder
  () => `${ground(31)}${shadow(22)}${module(54, 15, 8)}${tower(39, 15, 36, 79, [1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 0, 1, 1])}${module(31, 24, 11)}`
    + `<line x1="39" y1="33.6" x2="39" y2="25" stroke="#c9ccd6" stroke-width=".55"/><circle cx="39" cy="24.6" r=".75" fill="#ff7a5c" class="beacon"/>`
    + `${crane(63, 31, 17, 11)}${lamp(10, 92)}`,
  // crowned: a taller tower under a glass dome, its beacon, a warm glow round its foot: done building
  () => `<ellipse cx="40" cy="86" rx="36" ry="13" fill="url(#cq-glow)" opacity=".6"/>${ground(33)}${shadow(24)}${module(17, 15, 9)}${module(63, 15, 9)}`
    + `${tower(40, 17, 27, 80, [1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1])}${dome(40, 27.5, 9.6, 9, true)}${module(40, 26, 12)}`
    + `<line x1="40" y1="18.4" x2="40" y2="11.5" stroke="#c9ccd6" stroke-width=".55"/><circle cx="40" cy="11" r="3" fill="url(#cq-glow)" class="beacon"/><circle cx="40" cy="11" r=".85" fill="${WIN_HOT}" class="beacon"/>`
    + `${lamp(6, 92)}${lamp(74, 92)}`,
];
// Where the work is, per stage, in the sprite's box: the pour lands there, steam rises and a worker's trickle falls to it
const HOT = [[40, 86], [40, 64], [46, 70], [39, 34], [40, 25]];
// A painted site's stage: its frame of the sheet (five side by side, each the 4:5 box with its ground at 50% 90%, as the SVG
// sprites' 80×100), its lit windows (.w: each blinks on its own clock, and flickers while it works) and its beacon over it.
// site: theme.json scene.sites[plot], as server/theme.js hands it on; old: the stage it rises from
// A stage may draw from another sheet at another size (theme.json: a big site's lot and scaffold are the open ground's small
// ones, so every site starts the same size and grows: server/theme.js fills in sheet, frame and w). size: the old frame's
// width over the box's (a rise from a stage drawn smaller or bigger), shrunk round the ground point at 50% 90%; corner: where
// its top left is in the new box (boxMap), when it stood elsewhere on the art
// (a lot stands where the site's building will rise: at, a point of the art, else its plot)
export const lookOf = (site, stage) => { const st = site.stages[stage]; return { sheet: st.sheet ?? site.sheet, frame: st.frame ?? stage, w: st.w ?? site.w, span: st.span ?? site.span ?? null, at: st.at ?? null }; };
// A point of one stage's box (percent of it) as a point of another's, the same spot on the art: each box is its stage's w
// wide, 4:5, its ground point (50% 90%) at its stage's at, else the plot. aspect: the art's height over its width
export function boxMap(site, from, to, plot, aspect) {
  const a = lookOf(site, from), b = lookOf(site, to), pa = a.at ?? plot, pb = b.at ?? plot;
  return ([x, y]) => {
    const ax = pa[0] + (x - 50) / 100 * a.w, ay = pa[1] * aspect + (y - 90) / 100 * 1.25 * a.w; // in percent of the art's width
    return [50 + (ax - pb[0]) / b.w * 100, 90 + (ay - pb[1] * aspect) / (1.25 * b.w) * 100];
  };
}
export function rasterSprite(site, stage, old = false, size = 1, corner = null) {
  const st = site.stages[stage], look = lookOf(site, stage), at = ([x, y]) => `left:${x}%;top:${y}%`;
  const [cx, cy] = corner ?? [50 * (1 - size), 90 * (1 - size)];
  const box = size === 1 && !corner ? '' : `;left:${cx.toFixed(2)}%;top:${cy.toFixed(2)}%;width:${(100 * size).toFixed(2)}%;height:${(100 * size).toFixed(2)}%`;
  return `<i class="sprite raster${old ? ' old' : ''}" data-stage="${STAGES[stage].name}" style="background-image:url('${look.sheet}');background-position:${look.frame * 25}% 0${box}">`
    + st.lights.map(p => `<b class="w" style="${at(p)}"></b>`).join('')
    + (st.beacon ? `<b class="beacon" style="${at(st.beacon)}"></b>` : '') + '</i>';
}
// A painted site's work (its crew, sparks, steam, lit windows) is drawn as on a building this share of the art wide, so a
// wide site (a whole city on one sheet) has workers the art's size, not its box's
export const EFFECT_W = .105;
// Where a stage's work is, and its top, in percent of its box: a painted site's own, else the SVG sprite's
const hotOf = (site, stage) => (site ? [site.stages[stage].hot[0] * .8, site.stages[stage].hot[1]] : HOT[stage]);
export const spriteSvg = stage => `<svg viewBox="0 0 80 100" class="sprite" data-stage="${STAGES[stage].name}" focusable="false">${SPRITES[stage]()}</svg>`;

// --- Where a point of the art is on the room: the scene covers the set, at its background-position (mock.css). img: the
// scene, loaded for its size. { x, y, k } in px, k the art's scale; null before it has loaded
export function artPoint(img, set, [px, py]) {
  if (!img?.naturalWidth || !set.clientWidth) return null;
  const nw = img.naturalWidth, nh = img.naturalHeight, w = set.clientWidth, h = set.clientHeight, k = Math.max(w / nw, h / nh);
  const cs = getComputedStyle(set), posX = parseFloat(cs.backgroundPositionX) / 100, posY = parseFloat(cs.backgroundPositionY) / 100 || 0;
  return { x: (w - nw * k) * (Number.isNaN(posX) ? .5 : posX) + px / 100 * nw * k, y: (h - nh * k) * posY + py / 100 * nh * k, k, nw };
}

// The builder drone's size, as a share of the art's width, on the nearest ground (smaller toward the horizon, as all there)
export const DRONE_W = .044;
// How high its nozzle hovers over the site's work, in --e (a building's width at the art's size): just clear of the building's
// top, so it prints into it, never past SKY (where the trickle falls from with no drone). All in px: work, how far down the room
// the work is; top, how far the building's top is over the work; e; h, the drone's height. room: the menu's strip, which it
// stays under (a tall site on a short window brings it lower, to a third of --e at least)
export const SKY = 1.1;
export function hoverOf({ work, top, e, h }, room = 64) {
  return Math.max(.33, Math.min(SKY, Math.max(.6, top / e + .35), (work - room - h * 1.1) / e));
}
// --- The builder drone's pass over its building (mock.css drone-pass, print-fall, print-glow), as a 3D printer's head goes over its
// piece. One loop of PASS_N tokens as long as the pass, so each is let go at the same point of it every time: its x is the nozzle's at that
// moment and never changes, and CSS alone runs it all, set once per site and stage, nothing per frame.
export const PASS_N = 24, PASS_EASE = [.32, 0, .68, 1]; // the tokens of one full pass (over and back); the easing of each way (mock.css drone-pass has the same)
const ARRIVE = 1.8, LEAVE = 1600; // seconds until the drone is there and its first token falls; ms until it is gone (mock.css .drone)
const frac = n => n - Math.floor(n);
// Where the nozzle is along its way (0: the left end, 1: the right) at a phase of the pass (0 to 1: over, and back)
export function nozzleAt(phase) {
  const p = frac(phase) * 2, t = p > 1 ? 2 - p : p, [a, , b] = PASS_EASE; // over and back mirror each other: the easing is symmetric
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2, x = 3 * (1 - m) ** 2 * m * a + 3 * (1 - m) * m * m * b + m ** 3; if (x < t) lo = m; else hi = m; }
  return lo * lo * (3 - 2 * lo);
}
// Each plot's own period and start, so drones at work together are never in step
export const passTime = plot => { const period = 8.4 + 2 * frac(plot * .618); return { period, start: frac(plot * .382 + .1) * period }; };
// A building's roofline, read off its painted frame: in each of its w columns (percent of the box's height), the first row, going
// down, where the frame is not the sheet's bare ground (its frame 0: theme.json scene.sites), null where nothing stands. Thin
// things (a mast, a lamp's post) and narrow dips are passed over. Only what is solid in the frame stands: where the bare lot's
// plate is and the building is not, or under its soft contact shadow, is no roof. frame, bare: RGBA pixels, w by h
export function rooflineOf(frame, bare, w, h) {
  const built = i => frame[i + 3] > 128 && Math.abs(frame[i + 3] - bare[i + 3]) + (Math.abs(frame[i] - bare[i]) + Math.abs(frame[i + 1] - bare[i + 1]) + Math.abs(frame[i + 2] - bare[i + 2])) * Math.min(1, Math.max(frame[i + 3], bare[i + 3]) / 255) > 67;
  const tops = Array.from({ length: w }, (_, x) => { for (let y = 0; y < h - 4; y++) if (built((y * w + x) * 4) && [1, 2, 3, 4].filter(k => built(((y + k) * w + x) * 4)).length > 2) return y; return h; });
  const over = (list, r, pick) => list.map((_, x) => pick(list.slice(Math.max(0, x - r), x + r + 1)));
  const solid = over(tops, 2, near => near.sort((a, b) => a - b)[near.length >> 1]);
  // a narrow dip is no gap in it (glass shows the ground behind): filled to the lower of its sides
  return over(over(solid, 3, near => Math.min(...near)), 3, near => Math.max(...near)).map(y => (y < h ? y / h * 100 : null));
}
// The part of its box (percent across) the pass covers: the building its work is on, out from the work (hot) as far as it stands,
// within span, and on a wide complex no more than about a building's width at the art's size (u). roof: its roofline (a
// bare lot's, flat, is its staked ground); null when it can't be read (a little either side of the work)
export function passOf({ hot, span, u, roof, flat = false }) {
  const [lo, hi] = span ?? [18, 82], reach = 40 * u;
  let l = hot, r = hot;
  const at = x => roof?.[Math.min(roof.length - 1, Math.max(0, Math.floor(x / 100 * roof.length)))] ?? null;
  if (at(hot) != null) { while (l - 1 >= lo && at(l - 1) != null) l--; while (r + 1 <= hi && at(r + 1) != null) r++; }
  else { l = hot - 8 * u; r = hot + 8 * u; }
  l = Math.max(l, hot - reach); r = Math.min(r, hot + reach);
  const edge = (r - l) * (flat ? .16 : .07); // in from its edges (a lot's staked ground narrows to a point there)
  return [l + edge, r - edge];
}
export const PAD = 'pad'; // a stream's target when it is the landing pad, not a district's plot
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = () => matchMedia('(min-width: 761px)').matches;
const moving = () => wide() && !reduced();
// farther up the art is farther off: smaller (the plots run from the horizon's foot down to the near ground)
const depthAt = y => Math.min(1.05, Math.max(.55, .55 + (y - 28) / 32 * .45));

// --- Ambient life, in the sprites' palette and light. A rover seen from above and in front: a lavender hull on three dark
// wheels, a glass cab, warm lamps at each end and a beacon on its roof (the same either way it drives)
const ROVER = `<svg viewBox="0 0 24 16" focusable="false"><ellipse cx="12" cy="14.6" rx="10.5" ry="1.7" fill="#0b0d1d" opacity=".5" filter="url(#cq-soft)"/>`
  + `<path d="M3 12.8V8.6Q3 6.8 4.8 6.8H19.2Q21 6.8 21 8.6V12.8Z" fill="url(#cq-front)" ${ln()}/>`
  + `<path d="M4.2 6.8L6.2 5H17.8L19.8 6.8Z" fill="url(#cq-roof)" ${ln(.35)}/>`
  + `<path d="M8 6.8Q8.3 3.6 11 3.4H13Q15.7 3.6 16 6.8Z" fill="url(#cq-glass)" ${ln(.35)}/>`
  + `<rect x="3.4" y="7.9" width="3" height="2.6" fill="${WIN}" opacity=".5" filter="url(#cq-bloom)"/><rect x="17.6" y="7.9" width="3" height="2.6" fill="${WIN}" opacity=".5" filter="url(#cq-bloom)"/>`
  + `<rect x="4" y="8.4" width="2" height="1.4" rx=".3" fill="${WIN}"/><rect x="18" y="8.4" width="2" height="1.4" rx=".3" fill="${WIN}"/>`
  + [5.8, 12, 18.2].map(x => `<circle cx="${x}" cy="13.2" r="1.9" fill="#2b2e45"/><circle cx="${x}" cy="13.2" r=".7" fill="#7d81a0"/>`).join('')
  + `<circle cx="12" cy="2.4" r="2.6" fill="url(#cq-glow)" class="beacon"/><circle cx="12" cy="2.4" r=".55" fill="${WIN_HOT}" class="beacon"/></svg>`;

// The theme's raster sprites (theme.json scene.sprites), painted with the scene so they sit in it: a rover sheet of five views
// across (driving toward the viewer, down-right, right, up-right, away) and a worker sheet of eight poses across (walking right
// in three steps, carrying a crate in two, welding crouched in two, standing facing the viewer). Without them, the SVG rover
// above and no crew.
// Which of the rover's views faces a heading on screen (dx right, dy down, px): { cell, flip }, flip for the left-hand ones,
// the right-hand views mirrored. The art looks down at about 35°, so a road running 45° across the ground shows at roughly
// 25-35° on screen: a heading within 15° of level is driven side on, past 65° head-on or away, anything between a diagonal
export const ROVER_VIEWS = [[0, false], [1, false], [2, false], [3, false], [4, false], [1, true], [2, true], [3, true]];
export function headingView(dx, dy) {
  const t = Math.atan2(Math.abs(dy), Math.abs(dx)) * 180 / Math.PI;
  const cell = t < 15 ? 2 : t < 65 ? (dy > 0 ? 1 : 3) : (dy > 0 ? 0 : 4);
  return ROVER_VIEWS.findIndex(([c, f]) => c === cell && f === (cell !== 0 && cell !== 4 && dx < 0));
}
// A site's crew, in its sprite's 80×100 box, by stage: the welder crouched at the work (facing: -1 to the left), the carrier
// fetching crates from the drop to the building, the walker pacing the ground in front, who stays out standing when the
// site is quiet (a scaffold, a low building and a tower are still being built); the others go in. Seen while tokens pour or
// trickle into it (mock.css .crew)
export const CREW = [
  { weld: [34, 90, 1], carry: [[48, 93], [30, 92]], walk: [[22, 94], [50, 95]] }, // lot: round the staked plot
  { weld: [35, 67, 1], carry: [[66, 93], [50, 92.5]], walk: [[18, 94], [46, 95]] }, // scaffold: welding up on the scaffolding
  { weld: [57, 91, -1], carry: [[72, 94], [59, 96]], walk: [[18, 94.5], [48, 95.5]] }, // low: at the module's side wall
  { weld: [45, 93.5, -1], carry: [[72, 94], [58, 96]], walk: [[14, 94.5], [40, 95.5]] }, // tower: at the lower module
  { weld: [25.5, 91.5, 1], carry: [[77, 94], [64, 96]], walk: [[30, 95.5], [54, 96]] }, // crowned: by its side
];
// site: a painted building's (scene.sites), whose work is its own: the welder crouches on the ground below it, never up in the
// air where a drawn scaffold's work was
export function crewHtml(stage, site = null) {
  const c = { ...CREW[stage] }, u = n => (n / 80).toFixed(4); // a box unit in --s (the box is 80 units wide)
  const hx = site ? site.stages[stage].hot[0] * .8 : null;
  if (site) c.weld = [hx, 91, hx > 40 ? -1 : 1];
  // a small building in a big site's frame: its crew on the ground at its foot, not at the frame's
  const fy = site?.stages[stage].foot != null ? site.stages[stage].foot - 96 : 0;
  // across a painted site, the crew stands round its work, as far from it as on a building the art's size (--u), not spread
  // over a whole complex's box
  const left = x => (site ? `calc(var(--hx) + ${((x - hx) / .8).toFixed(2)}% * var(--u, 1))` : `${(x / .8).toFixed(2)}%`);
  // a pacer starts at the left end of its walk, facing right (mock.css crew-turn turns it round half way)
  const man = (role, a, b = a, face = 1) => { const [[x, y], [x1, y1]] = b[0] < a[0] ? [b, a] : [a, b]; return `<i class="${role}${y < 85 ? ' aloft' : ''}" style="left:${left(x)};top:${+(y + fy).toFixed(1)}%;--dx:${u(x1 - x)};--dy:${u(y1 - y)}"><b class="crew-face${face < 0 ? ' left' : ''}"><b class="crew-reel"></b></b></i>`; };
  return man('welder', c.weld, undefined, c.weld[2]) + man('carrier', ...c.carry) + man('walker', ...c.walk);
}

// The colony's controller. set: the room's art (.set, aria-hidden). art(): the scene's image (home.js sceneArt).
// total: the corner readout (aria-hidden). source(): where the chat is, in the viewport ({ x, y }: the pour leaves from
// there). update(colony-state) on every state, pourSoon() on a send (the form, or a tapped choice), layout() on a resize
export function createColony({ set, art, total, source = () => null }) {
  const doc = set.ownerDocument;
  const layer = doc.createElement('div');
  layer.className = 'colony';
  const tip = doc.createElement('div'); // over the veil, in the room: aria-hidden as the rest
  tip.className = 'colony-tip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  // the pour's streams: over the veil and under the box (mock.css .pour), so a stream is seen leaving the chat
  const pourEl = doc.createElement('div');
  pourEl.className = 'pour';
  pourEl.setAttribute('aria-hidden', 'true');
  layer.innerHTML = `${DEFS}<i class="haze far"></i><i class="haze near"></i><i class="pad-glow"></i>`;
  const [hazeFar, hazeNear] = layer.querySelectorAll('.haze'), padGlow = layer.querySelector('.pad-glow');
  set.append(layer);
  set.after(tip);
  set.after(pourEl);
  const shown = new Map(); // plot index -> { el, name, stage, tokens }
  let last = null, lastPlots = null, seen = false;
  let serverPour = null, trickle = new Set(); // colony-state's pour.plots (a user's turn running) and trickle (workers at work)
  let soon = null; // a send's pour onto the pad until its turn names a project: { until, saw (a turn's pour seen since) }
  const streams = new Map(); // plot (or PAD) -> its stream: { born, until, ending (when it began to dry up), motes, rings, geo (its arc now) }
  let pendingTimer = 0, lastPour = { s: POUR_MIN, k: .6 }, pending = null, topped = new Set(); // a send's pour not yet given to a plot ({ s, k }), and the plots topped up this turn
  let poured = new Set(), turnAt = null; // the plots that have had their burst (only one newly worked on, a send or a new turn gets another), and the turn's pour.at

  const scene = () => window.starQuestTheme?.theme?.scene ?? null;
  const plots = () => scene()?.plots ?? null;
  const siteOf = i => scene()?.sites?.[i] ?? null; // the painted building on plot i, if the theme has one
  // Where a send with no project pours: the theme's landing pad, or, for a theme with plots but no pad, the middle of its
  // plots (on the ground among the districts), so every send still shows. None without plots: no colony
  const padAt = () => { const sc = scene(), at = sc?.plots; if (!at?.length) return null; if (sc.pad) return sc.pad; return [0, 1].map(k => at.reduce((s, p) => s + p[k], 0) / at.length); };
  const show = (el, text) => {
    tip.textContent = text;
    tip.hidden = false;
    // over the drawing's own top (the sprite's box has headroom for a tower it may not have)
    const r = el.getBoundingClientRect(), s = set.getBoundingClientRect();
    const d = [...shown.values()].find(x => x.el === el), site = d && siteOf(d.plot);
    let top = 0;
    if (site) top = site.stages[d.drawn].top / 100;
    else try { top = el.querySelector('.sprite:not(.old)').getBBox().y / 100; } catch {}
    tip.style.left = `${r.left + r.width / 2 - s.left}px`;
    tip.style.top = `${r.top + top * r.height - s.top}px`;
  };
  const hide = () => { tip.hidden = true; };

  // Back to front: a building further up the art is further off, so it is drawn under (and gives the hover to) one nearer that
  // overlaps it. The districts sit in the layer in that order, before the rovers, and are only moved when out of order (moving
  // one restarts its animations)
  function depthOrder(at) {
    const y = ([i, d]) => (d.at ?? at[i])[1];
    const want = [...shown.entries()].sort((a, b) => y(a) - y(b)).map(([, d]) => d.el);
    const now = [...layer.children].filter(el => el.classList.contains('district'));
    if (want.every((el, k) => now[k] === el)) return;
    const ref = layer.querySelector('.rover');
    for (const el of want) layer.insertBefore(el, ref);
  }
  const both = (d, prop, v) => { for (const b of [d.el, d.sky]) b.style.setProperty(prop, v); }; // the district's box, and its drone's over it
  function place(d, plot) {
    const site = siteOf(d.plot), look = site && lookOf(site, d.drawn ?? 0), at = look?.at ?? plot;
    d.at = at; // where it stands now (depthOrder)
    const img = art(), p = img && artPoint(img, set, at);
    if (!p) { img?.addEventListener('load', layout, { once: true }); return; } // placed once the scene has loaded
    for (const b of [d.el, d.sky]) b.style.left = `${p.x}px`;
    for (const b of [d.el, d.sky]) b.style.top = `${p.y}px`;
    // a painted site at the art's own scale (its stage's frame is w percent of the art wide: a lot is small wherever it is, a
    // crowned complex fills its whole site); a drawn one smaller toward the horizon
    const s = p.nw * p.k * (site ? look.w / 100 : .095 * depthAt(at[1]));
    both(d, '--s', `${s.toFixed(1)}px`);
    // its drone: the same craft over every site, so sized by how far off it stands, not by its box
    const drone = p.nw * p.k * DRONE_W * depthAt(at[1]);
    d.sky.style.setProperty('--drone', `${drone.toFixed(1)}px`);
    // --u: what its work is drawn at (crew, sparks, steam, lit windows), as a share of its box: a whole painted complex
    // (a city, a base) is a wide box, but its workers are the art's size, as on a single building's
    const u = site ? Math.min(1, p.nw * p.k * EFFECT_W / s) : 1, tall = 1.25 * s; // tall: its box's height
    both(d, '--u', u.toFixed(3));
    const [, hy] = hotOf(site, d.drawn ?? 0), over = site ? (hy - site.stages[d.drawn ?? 0].top) / 100 * tall : Infinity;
    const up = scene()?.sprites?.drone ? hoverOf({ work: p.y + (hy - 90) / 100 * tall, top: over, e: s * u, h: drone * 129 / 256 }) : SKY;
    d.sky.style.setProperty('--up', up.toFixed(3));
    d.geo = { x: p.x, y: p.y, s, u, up };
  }
  // A painted site's stage read off its sheet once, small: its roofline (rooflineOf) and how solid each point of it is (alpha).
  // Null until it has loaded, then the passes are laid again
  const READ_W = 100, READ_H = 125, read = new Map();
  function readStage(look) {
    const key = `${look.sheet}#${look.frame}`;
    if (read.has(key)) return read.get(key);
    read.set(key, null);
    const img = new Image();
    img.src = look.sheet;
    img.decode().then(() => {
      const c = doc.createElement('canvas'), fw = img.naturalWidth / 5;
      c.width = READ_W; c.height = READ_H;
      const g = c.getContext('2d', { willReadFrequently: true });
      const px = f => { g.clearRect(0, 0, READ_W, READ_H); g.drawImage(img, f * fw, 0, fw, img.naturalHeight, 0, 0, READ_W, READ_H); return g.getImageData(0, 0, READ_W, READ_H).data; };
      const now = px(look.frame);
      read.set(key, { roof: look.frame ? rooflineOf(now, px(0), READ_W, READ_H) : null, alpha: now.filter((_, i) => i % 4 === 3) });
      relay();
    }).catch(() => {}); // unreadable: the pass keeps close to the work
    return null;
  }
  // Whether a nearer site's painted ground covers a point (px in the room) of this one: no work shows there
  function covered(d, x, y) {
    for (const o of shown.values()) {
      const site = o !== d && o.geo && o.at[1] > d.at[1] && siteOf(o.plot);
      if (!site) continue;
      const cx = Math.floor(((x - o.geo.x) / o.geo.s + .5) * READ_W), cy = Math.floor(((y - o.geo.y) / (1.25 * o.geo.s) + .9) * READ_H);
      if (cx >= 0 && cx < READ_W && cy >= 0 && cy < READ_H && readStage(lookOf(site, o.drawn))?.alpha[cy * READ_W + cx] > 128) return true;
    }
    return false;
  }
  // The drone's pass for the stage drawn now (l to r, percent across its box) and its roofline, as it shows; key: what it comes from
  function planOf(d) {
    const { x, y, s, u, up } = d.geo, site = siteOf(d.plot), look = site && lookOf(site, d.drawn), flat = !!look && look.frame === 0;
    const ground = site?.stages[d.drawn].foot ?? 90; // what barely stands over it is ground or a bush beside the building
    const line = flat ? Array(READ_W).fill(hotOf(site, d.drawn)[1]) : look && readStage(look)?.roof;
    const roof = line?.map((top, k) => (top == null || top > ground - 5 || covered(d, x + (k + .5 - 50) / 100 * s, y + (top - 90) / 100 * 1.25 * s) ? null : top)) ?? null;
    const [l, r] = passOf({ hot: hotOf(site, d.drawn)[0] / .8, span: look?.span, u, roof, flat });
    return { l, r, roof, flat, key: [d.drawn, look?.sheet, s, u, up, l, r, !!roof].join() };
  }
  // The drone's pass and where each of its tokens lands, set in px from the work, where the drone hovers
  function lay(d, plan = planOf(d)) {
    if (d.laid === plan.key) return;
    d.laid = plan.key;
    const { s, u, up } = d.geo, { l, r, roof, flat } = plan, site = siteOf(d.plot), e = s * u, tall = 1.25 * s;
    const [hx, hy] = hotOf(site, d.drawn), x = t => (l + (r - l) * t - hx / .8) / 100 * s, foot = ((site?.stages[d.drawn].foot ?? 90) - hy) / 100 * tall;
    const { period, start } = passTime(d.plot), px = n => `${n.toFixed(1)}px`, set = (el, k, v) => el.style.setProperty(k, v);
    set(d.sky, '--x0', px(x(0)));
    set(d.sky, '--x1', px(x(1)));
    set(d.sky, '--pass', `${period.toFixed(3)}s`);
    set(d.sky, '--start', `${(-start).toFixed(3)}s`);
    [...d.sky.querySelectorAll('.falls i')].forEach((el, k) => {
      const wait = ARRIVE + k / PASS_N * period, t = nozzleAt((start + wait) / period);
      // on the roof there, a little into its depth (it is seen from above; a lot's ground either side of its middle), but a fair
      // drop under the nozzle: down the front of a building so tall the drone can't clear it
      const top = roof?.[Math.min(roof.length - 1, Math.floor((l + (r - l) * t) / 100 * roof.length))] ?? hy, into = (flat ? -.05 : .02) + .06 * frac(k * .618);
      const y = Math.min(foot, Math.max((top - hy) / 100 * tall + e * into, e * (.25 - up)));
      set(el, 'left', px(x(t)));
      set(el, 'top', px(y));
      set(el, '--drop', px(y + e * up));
      set(el, '--wait', `${wait.toFixed(3)}s`);
    });
  }
  // What a pass comes from may have changed (a sheet read, a neighbour that rose over it): only then is it laid again, its drone gliding to it
  function relay() {
    for (const d of shown.values()) {
      if (!d.geo || !d.sky.classList.contains('printing')) continue;
      const plan = planOf(d);
      if (plan.key !== d.laid) glide(d, () => lay(d, plan));
    }
  }
  // A site's drone at work: its pass and its tokens are there from its flying in until it has flown off
  function print(d, on) {
    const at = d.sky.classList.contains('printing');
    if (on) {
      clearTimeout(d.printTimer); d.printTimer = 0;
      if (at) return;
      d.sky.querySelector('.falls').innerHTML = '<i></i>'.repeat(PASS_N);
      d.sky.classList.add('printing');
      d.laid = null;
      if (d.geo) lay(d);
    } else if (at && !moving()) { clearTimeout(d.printTimer); d.printTimer = 0; printed(d); }
    else if (at && !d.printTimer) d.printTimer = setTimeout(() => { d.printTimer = 0; printed(d); }, LEAVE);
  }
  function printed(d) { d.sky.classList.remove('printing'); d.sky.querySelector('.falls').innerHTML = ''; }
  // Its work moves under its drone (a site that rises): the drone glides from where it was to its pass over the new work, which
  // goes on all the while, and the streams start again once it is there
  function glide(d, change) {
    const pass = d.sky.querySelector('.pass'), was = d.drawn != null && d.sky.classList.contains('trickling') && moving() ? pass.getBoundingClientRect() : null;
    change();
    if (!was?.width) return;
    for (const a of d.glide ?? []) a.cancel();
    // scaled round the drone's own middle (ox, oy), off which it stands by its pass
    const r = pass.getBoundingClientRect(), b = d.sky.getBoundingClientRect(), drone = d.sky.querySelector('.drone'), k = was.width / r.width;
    const ox = b.left + drone.offsetLeft + drone.offsetWidth / 2, oy = b.top + drone.offsetTop + drone.offsetHeight / 2;
    const dx = was.left + was.width / 2 - ox - k * (r.left + r.width / 2 - ox), dy = was.top + was.height / 2 - oy - k * (r.top + r.height / 2 - oy);
    if (!r.width || Math.hypot(dx, dy) < 2) return;
    d.glide = [
      drone.animate([{ translate: `${dx}px ${dy}px`, scale: k }, { translate: '0 0', scale: 1 }], { duration: 1600, easing: 'cubic-bezier(.4, 0, .2, 1)' }),
      ...[...d.sky.querySelectorAll('.trickle, .falls')].map(el => el.animate([{ opacity: 0 }, { opacity: 0, offset: .8 }, { opacity: 1 }], { duration: 2000 })),
    ];
  }
  const draw = (d, stage, from = null) => glide(d, () => redraw(d, stage, from));
  function redraw(d, stage, from) {
    d.drawn = stage; // the stage its sprite shows (d.stage runs ahead of it while a rise waits for the pulse)
    d.el.dataset.stage = STAGES[stage].name;
    const site = siteOf(d.plot), was = from != null && from >= 0, img = art(), plot = plots()?.[d.plot];
    // a rise from a stage drawn elsewhere or at another size (a big site's lot): what is still on screen of it (the old frame
    // fading, the land's flare, ring and count) stays where it was on the art, in the new box
    const move = site && was && plot && img?.naturalWidth ? boxMap(site, from, stage, plot, img.naturalHeight / img.naturalWidth) : null;
    const size = site && was ? lookOf(site, from).w / lookOf(site, stage).w : 1;
    if (move) {
      const gx = parseFloat(d.el.style.getPropertyValue('--gx')), gy = parseFloat(d.el.style.getPropertyValue('--gy'));
      if (!Number.isNaN(gx) && !Number.isNaN(gy)) { const [x, y] = move([gx, gy]); d.el.style.setProperty('--gx', `${x}%`); d.el.style.setProperty('--gy', `${y}%`); }
      const [rx, ry] = move([50, 90]), half = (50 + 30 * (parseFloat(getComputedStyle(d.el).getPropertyValue('--u')) || 1)) * size;
      Object.assign(d.el.querySelector('.ring').style, { left: `${rx - half}%`, right: `${100 - rx - half}%`, top: `${ry}%` });
    }
    d.el.classList.toggle('painted', !!site);
    d.sheet = site?.sheet ?? null;
    d.el.querySelector('.sprites').innerHTML = site
      ? `${was ? rasterSprite(site, from, true, size, move ? move([0, 0]) : null) : ''}${rasterSprite(site, stage)}`
      : `${was ? spriteSvg(from).replace('class="sprite"', 'class="sprite old"') : ''}${spriteSvg(stage)}`;
    d.el.querySelector('.crew').innerHTML = scene()?.sprites?.worker ? crewHtml(stage, site) : ''; // painted workers, if the theme has them
    const [hx, hy] = hotOf(site, stage);
    if (site) { // its hover target starts at the building's top and spans the site (a whole complex's, wider than a building's)
      d.el.style.setProperty('--top', `${site.stages[stage].top}%`);
      const [l, r] = lookOf(site, stage).span ?? [18, 82];
      d.el.style.setProperty('--hl', `${l}%`);
      d.el.style.setProperty('--hr', `${100 - r}%`);
      d.el.style.setProperty('--hb', `${100 - (site.stages[stage].foot ?? 96)}%`); // down to its foot, not the whole frame's
      // its work light and landing ring on its own ground, at its foot, not the frame's ground point: a building standing back
      // in a big frame (the base behind the landing pad) lights its own ground, not what is in front of it (mock.css .footed)
      const foot = site.stages[stage].foot;
      d.el.classList.toggle('footed', foot != null);
      d.el.style.setProperty('--foot', foot != null ? `${foot}%` : '');
    }
    both(d, '--hx', `${hx / .8}%`);
    both(d, '--hy', `${hy}%`);
    const at = plots()?.[d.plot];
    if (at) place(d, at); // its box is this stage's size: its hover, crew, sparks and the pour's aim follow it
    if (d.geo && d.sky.classList.contains('printing')) lay(d);
    // a few of its lit windows go dark now and then, each on its own slow clock (mock.css .w.blink)
    const lit = [...d.el.querySelectorAll('.sprite:not(.old) .w')];
    for (let k = 0; k < 3 && lit.length; k++) {
      const w = lit.splice(Math.floor(Math.random() * lit.length), 1)[0];
      w.classList.add('blink');
      w.style.setProperty('--bd', `${(7 + Math.random() * 14).toFixed(1)}s`);
      w.style.setProperty('--bl', `${(-Math.random() * 20).toFixed(1)}s`);
    }
  }
  function make(i, p) {
    const el = doc.createElement('div');
    el.className = 'district';
    // its work-light halo while tokens pour in, the sprites, welding flashes and sparks at
    // the work, the flare, ring and count when they land, steam over a site at work
    const sparks = Array.from({ length: 10 }, (_, k) => `<i style="--sx:${((Math.random() * 2 - 1) * .32).toFixed(2)};--sy:${(-.06 - Math.random() * .22).toFixed(2)};animation-delay:${(-k * .13 - Math.random() * .1).toFixed(2)}s"></i>`).join('');
    el.innerHTML = `<i class="halo"></i><i class="glow"></i><div class="sprites"></div><i class="weld"></i><span class="sparks">${sparks}</span><i class="flare"></i><i class="ring"></i><b class="spend"></b><span class="steam"><i></i><i></i><i></i></span><span class="crew"></span><i class="hit"></i>`;
    el.style.setProperty('--k', Math.random().toFixed(2)); // its beacons' phase
    // a worker's trickle and the builder drone it falls from, in a box of their own over every district: a nearer site's sheet is
    // painted ground well past its building, and would cut a drone behind it (both there from the start, so a drone called back
    // on its way out turns round where it is)
    const sky = doc.createElement('div');
    sky.className = 'site-sky';
    sky.innerHTML = '<span class="trickle"><i></i><i></i><i></i><i></i><i></i><i></i></span><span class="falls"></span><span class="drone"><i class="pass"><b></b></i></span>';
    sky.style.setProperty('--k', el.style.getPropertyValue('--k'));
    sky.style.setProperty('--from', plots()[i][0] < 50 ? '-1' : '1'); // it comes from the nearer side (from the start: set later, it would drift across unseen)
    const d = { el, sky, plot: i, name: p.name, stage: -1, tokens: 0 };
    const hit = el.querySelector('.hit');
    hit.addEventListener('pointerenter', () => show(el, d.name));
    hit.addEventListener('pointerleave', hide);
    layer.append(el, sky);
    shown.set(i, d);
    return d;
  }

  function update(colony) {
    const at = plots();
    if (!colony || (colony === last && at === lastPlots)) return; // a theme changed live redraws on its plots
    last = colony; lastPlots = at;
    if (total) {
      total.hidden = !at || !colony.total;
      total.querySelector('.n').textContent = shortTokens(colony.total || 0);
      total.dataset.exact = exactTokens(colony.total || 0);
    }
    const sprites = scene()?.sprites;
    layer.style.setProperty('--worker-sheet', sprites?.worker ? `url("${sprites.worker}")` : 'none');
    layer.style.setProperty('--drone-img', sprites?.drone ? `url("${sprites.drone}")` : 'none'); // without one, the trickle falls from the sky
    layer.classList.toggle('drones', !!sprites?.drone);
    const want = new Map();
    for (const p of at ? colony.byProject ?? [] : []) if (Number.isInteger(p.plot) && p.plot < at.length && stageOf(p.tokens) >= 0) want.set(p.plot, p);
    for (const [i, d] of shown) if (!want.has(i)) { d.el.remove(); d.sky.remove(); clearTimeout(d.printTimer); shown.delete(i); hide(); } // its tip goes with it (no pointerleave comes)
    for (const [i, p] of want) {
      const had = shown.get(i), d = had ?? make(i, p), stage = stageOf(p.tokens);
      // new tokens landed on it (a turn's, once it ended and was counted; a worker's), an empty lot's first too: it pulses, a
      // ring runs out over its ground and the count it spent floats up from the work and fades ("−42k")
      const landed = seen && !!had && p.tokens > d.tokens && moving();
      if (landed) {
        // pinned to the work as drawn now, so a rise just after doesn't move the count or the flare mid-flight
        const [gx, gy] = hotOf(siteOf(i), d.drawn ?? stage);
        d.el.style.setProperty('--gx', `${gx / .8}%`);
        d.el.style.setProperty('--gy', `${gy}%`);
        d.el.querySelector('.spend').textContent = `−${shortTokens(p.tokens - d.tokens)}`;
        d.el.querySelector('.ring').removeAttribute('style'); // round its own ground (a rise may have moved it to the old one's)
        replay(d.el, 'land');
      }
      d.name = p.name; d.tokens = p.tokens;
      if (d.stage !== stage) {
        // a district that grew since the page had it rises to its new stage, just after the pulse when tokens landed; on the
        // first state everything just stands
        const rise = seen && stage > d.stage && moving(), from = d.drawn ?? d.stage; // from what is on screen, even with a rise still waiting
        clearTimeout(d.riseTimer);
        if (rise && landed) d.riseTimer = setTimeout(() => { draw(d, d.stage, from); replay(d.el, 'rise'); if (plots()) depthOrder(plots()); relay(); aim(); }, RISE_AFTER); // its box moved: drawn in depth, poured into where it is now
        else { draw(d, stage, rise ? from : null); if (rise) replay(d.el, 'rise'); }
        d.stage = stage;
      } else if (d.sheet !== (siteOf(i)?.sheet ?? null)) draw(d, stage); // a theme changed live: drawn in its own buildings
      if (!!d.el.querySelector('.crew').childElementCount !== !!sprites?.worker) d.el.querySelector('.crew').innerHTML = sprites?.worker ? crewHtml(d.drawn, siteOf(i)) : '';
      place(d, at[i]);
    }
    if (at) depthOrder(at);
    relay();
    seen = !!at; // only districts drawn on plots count as had: a theme switched to plots stands its districts, never raises them
    serverPour = Array.isArray(colony.pour?.plots) ? colony.pour.plots : null;
    const at0 = serverPour ? colony.pour.at : null;
    if (turnAt != null && at0 != null && at0 !== turnAt) { poured = new Set(); topped = new Set(); pending ??= { s: pourSeconds(80), k: pourDensity(80) }; } // a turn not from this page's send: a typical pour // another turn took an open one's place (no Stop came): it pours too
    turnAt = at0;
    trickle = new Set(at ? colony.trickle ?? [] : []);
    syncPour();
    ambient();
  }

  // Where tokens pour now: the districts of the projects the turn names (colony-state's pour), else a send's, onto the pad,
  // until its turn names a project or ends, or 8 s pass (the message may wait in the queue a moment)
  function pourPlots() {
    const live = (serverPour ?? []).filter(p => shown.has(p)); // a project's district not drawn (a plot this theme lacks) keeps the pad's
    if (live.length) { soon = null; return live; }
    if (serverPour && soon) soon.saw = true;
    if (soon && ((soon.saw && !serverPour) || Date.now() > soon.until)) soon = null;
    return soon && padAt() ? [PAD] : [];
  }
  function syncPour() {
    const aims = pourPlots(), target = new Set(aims.filter(p => shown.has(p)));
    for (const [i, d] of shown) {
      d.el.classList.toggle('pouring', target.has(i)); // its halo builds, sparks fly, its crew works
      if (d.glide && !moving()) { for (const a of d.glide) a.cancel(); d.glide = null; } // reduced motion asked for mid-glide
      for (const b of [d.el, d.sky]) b.classList.toggle('trickling', trickle.has(i)); // its drone flies in, hovers and drops the streams; off it goes when this does
      print(d, trickle.has(i) && moving() && layer.classList.contains('drones'));
      const busy = target.has(i) || trickle.has(i);
      // the work stops: its crew keeps at it while it fades out going in (mock.css .winding), then the site is quiet
      if (!busy && d.el.classList.contains('busy')) { d.el.classList.add('winding'); clearTimeout(d.windTimer); d.windTimer = setTimeout(() => d.el.classList.remove('winding'), 950); }
      if (busy) { clearTimeout(d.windTimer); d.el.classList.remove('winding'); }
      d.el.classList.toggle('busy', busy); // steam over the site, its crew at work
    }
    padGlow.classList.toggle('lit', aims.includes(PAD) && !moving()); // under reduced motion the pad's glow alone, still, says it went
    const flowing = moving() ? new Set([...target, ...aims.filter(p => p === PAD)]) : new Set(); // nothing flows under reduced motion: the halo alone says where
    if (!moving() && streams.size) { streams.clear(); cancelAnimationFrame(frame); frame = 0; ctx.clearRect(0, 0, box.width, box.height); } // gone at once, not faded
    for (const [plot, st] of streams) if (!flowing.has(plot) && st.ending == null) st.ending = clock; // it dries up, the tokens in flight land
    let gaveProject = false;
    for (const plot of flowing) {
      if (poured.has(plot)) continue;
      // the send's own pour (its length and density from the message), else a brief top-up for a district added mid-turn, once
      let pour = pending, up = false; // the send's pour goes to every district newly flowing until a project's has had it (the pad may come first)
      if (pending) { if (plot !== PAD) gaveProject = true; }
      else {
        const secs = topUpSeconds(lastPour.s, plot, topped);
        if (!secs) continue;
        pour = { s: secs, k: lastPour.k }; up = true;
      }
      const st = streams.get(plot), until = clock + pour.s;
      if (plot === PAD) padPulse(pour.s); // the pad lights up under the splash
      if (!st) streams.set(plot, { plot, born: clock, until, k: pour.k, ending: null, motes: [], due: 0, rings: [], ringAt: 0, geo: null });
      else {
        if (st.ending != null) { // poured into again before it dried up: it comes back up from as bright as it still is, with a new burst
          st.born = clock - Math.max(0, 1 - (clock - st.ending) / FADE_OUT) * FADE_IN;
          st.ending = null;
        }
        st.until = up ? Math.max(st.until, until) : until;
        st.k = pour.k;
      }
    }
    if (gaveProject) pending = null;
    poured = flowing;
    aim();
    run();
  }

  // --- The pour, drawn on a canvas over the veil and under the box: a ribbon of liquid light along a gentle arc from the box's top
  // edge to the district's work, dozens of glowing tokens with short trails flowing along it (denser at first, then a
  // steady flow, for POUR_MIN to POUR_CAP seconds), a glow at the spout and a splash where it lands, rings running out over the ground. Sized from the art, so it
  // reads the same at any desktop width, and plain enough to read in a still frame. One frame loop for all the streams, run only
  // while one flows on a shown tab (a hidden tab gets no frames: it holds still)
  const canvas = doc.createElement('canvas');
  pourEl.append(canvas);
  const ctx = canvas.getContext('2d');
  let clock = 0, frame = 0, then = 0, unit = 8, box = { left: 0, top: 0 }, ratio = 1;
  // a token's glow: a white-hot core in a warm gold halo, drawn once and stamped
  const dot = doc.createElement('canvas');
  dot.width = dot.height = 64;
  {
    const g = dot.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    [[0, 'rgb(255 253 244 / 1)'], [.16, 'rgb(255 240 200 / 1)'], [.3, 'rgb(255 208 120 / .7)'], [.5, 'rgb(255 176 80 / .22)'], [1, 'rgb(255 160 70 / 0)']].forEach(([o, c]) => r.addColorStop(o, c));
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }
  const bez = (g, t) => { const u = 1 - t; return [u * u * g.x0 + 2 * u * t * g.cx + t * t * g.x1, u * u * g.y0 + 2 * u * t * g.cy + t * t * g.y1]; };
  const normal = (g, t) => { const dx = 2 * (1 - t) * (g.cx - g.x0) + 2 * t * (g.x1 - g.cx), dy = 2 * (1 - t) * (g.cy - g.y0) + 2 * t * (g.y1 - g.cy), l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
  // where a token is at t of its flight, off the arc's middle by off (a narrow braid, gathered at both ends)
  const at = (g, t, off) => { const [x, y] = bez(g, t), [nx, ny] = normal(g, t), w = off * Math.sin(Math.PI * t) ** .7; return [x + nx * w, y + ny * w]; };
  const RATE = 30, BURST = 80, BURST_S = .7, FADE_IN = .2, FADE_OUT = .4; // BURST_S: the burst's decay, in seconds

  // Each stream from the chat to its district's work, where they are drawn now
  function aim() {
    const r = pourEl.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    box = r; ratio = dpr;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const img = art(), p = img && artPoint(img, set, [50, 50]);
    if (p) unit = p.nw * p.k * .0056; // a token about 8px across on a 1440 wide window, scaled with the art
    const from = source();
    const s = set.getBoundingClientRect(), padXY = padAt(), pad = img && padXY && artPoint(img, set, padXY);
    for (const st of streams.values()) {
      const d = shown.get(st.plot);
      if ((!d && !(st.plot === PAD && pad)) || !from) { st.geo = null; continue; } // no chat to leave from (yet): none shows, rather than from a corner
      let x1, y1;
      if (d) { const e = d.el.getBoundingClientRect(), [hx, hy] = hotOf(siteOf(st.plot), d.drawn ?? d.stage); x1 = e.left + hx / 80 * e.width - r.left; y1 = e.top + hy / 100 * e.height - r.top; }
      else { x1 = s.left + pad.x - r.left; y1 = s.top + pad.y - r.top; } // the pad's middle
      const x0 = from.x - r.left, y0 = from.y - r.top;
      // a gentle arc: its middle bowed up off the straight line, as a thrown stream falls into place
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      let nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      if (ny > 0) { nx = -nx; ny = -ny; }
      st.geo = { x0, y0, x1, y1, cx: (x0 + x1) / 2 + nx * len * .2, cy: (y0 + y1) / 2 + ny * len * .2, len };
    }
  }

  function run() {
    if (frame || !streams.size || doc.hidden) return;
    then = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    frame = 0;
    const gap = (now - then) / 1000, dt = gap > .25 ? .05 : gap; // a long gap (a hidden tab) picks up where it was; a slow frame keeps real time
    then = now;
    clock += dt;
    if (Math.min(2, window.devicePixelRatio || 1) !== ratio) aim(); // moved to a screen of another density, or zoomed: redrawn sharp
    ctx.clearRect(0, 0, box.width, box.height);
    ctx.globalCompositeOperation = 'lighter';
    for (const [plot, st] of streams) {
      if (!step(st, dt)) streams.delete(plot);
    }
    ctx.globalCompositeOperation = 'source-over';
    // on while a stream has somewhere to be drawn; a hidden tab keeps its last frame (held still), and a stream with no chat
    // to leave from waits for the next layout or state to aim it and start the frames again
    if (doc.hidden) return;
    if ([...streams.values()].some(st => st.geo)) frame = requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, box.width, box.height);
  }
  // A stream's frame: new tokens launched, each moved on and drawn with its trail, the ribbon, the spout and the splash. False
  // once it has dried up and its last token has landed
  function step(st, dt) {
    if (st.ending == null && clock >= st.until) st.ending = clock; // its burst is over: the site works on without it
    const g = st.geo, age = clock - st.born, end = st.ending == null ? 0 : clock - st.ending;
    const a = Math.min(1, age / FADE_IN) * (st.ending == null ? 1 : Math.max(0, 1 - end / FADE_OUT));
    if (!g) return st.ending == null; // nowhere to draw it now: it waits (or goes, if it has stopped)
    const u = unit, flight = Math.min(.8, Math.max(.45, g.len / (u * 190))); // a token's flight to the site, short so a short pour is over soon after it stops
    if (st.ending == null) {
      st.due += dt * (st.k ?? 1) * (RATE + BURST * Math.exp(-age / BURST_S)); // denser as the burst begins, then steady
      for (; st.due >= 1; st.due--) st.motes.push({ t0: clock - st.due / (RATE + BURST), dur: flight * (.88 + Math.random() * .24), off: (Math.random() * 2 - 1) * u * 1.6, z: .75 + Math.random() * .5, hot: Math.random() < .25 });
    }
    // the ribbon: a tapered band of light along the arc, a brighter core, and light flowing up it
    if (a > 0) {
      const N = 36, left = [], right = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N, [x, y] = bez(g, t), [nx, ny] = normal(g, t), w = u * (.45 + 1.1 * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** .6);
        left.push([x + nx * w, y + ny * w]); right.push([x - nx * w, y - ny * w]);
      }
      const band = (scale, style) => {
        ctx.beginPath();
        left.forEach(([x, y], i) => { const [cx, cy] = bez(g, i / N), sx = cx + (x - cx) * scale, sy = cy + (y - cy) * scale; i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
        for (let i = N; i >= 0; i--) { const [x, y] = right[i], [cx, cy] = bez(g, i / N); ctx.lineTo(cx + (x - cx) * scale, cy + (y - cy) * scale); }
        ctx.fillStyle = style;
        ctx.fill();
      };
      band(2.4, `rgb(255 170 80 / ${.07 * a})`);
      band(1.2, `rgb(255 196 110 / ${.16 * a})`);
      band(.45, `rgb(255 232 180 / ${.32 * a})`);
      ctx.beginPath();
      for (let i = 0; i <= N; i++) { const [x, y] = bez(g, i / N); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.setLineDash([u * 1.6, u * 2.6]);
      ctx.lineDashOffset = -clock * u * 26;
      ctx.lineCap = 'round';
      ctx.lineWidth = u * .42;
      ctx.strokeStyle = `rgb(255 246 222 / ${.55 * a})`;
      ctx.stroke();
      ctx.setLineDash([]);
      // the spout, where it leaves the box
      stamp(g.x0, g.y0, u * 5.5, .75 * a);
    }
    // the tokens
    ctx.lineCap = 'round';
    st.motes = st.motes.filter(m => {
      const k = (clock - m.t0) / m.dur;
      if (k >= 1) { if (clock - st.ringAt > .38) { st.rings.push(clock); st.ringAt = clock; } return false; } // landed: a splash
      if (k < 0) return true;
      const t = k - Math.sin(2 * Math.PI * k) * .05, life = Math.min(1, k * 8) * (k > .85 ? 1 - (k - .85) / .15 * .5 : 1);
      const [x, y] = at(g, t, m.off), [tx, ty] = at(g, Math.max(0, t - .085), m.off), size = u * m.z * life;
      const trail = ctx.createLinearGradient(tx, ty, x, y);
      trail.addColorStop(0, 'rgb(255 190 100 / 0)');
      trail.addColorStop(1, m.hot ? 'rgb(255 248 230 / .75)' : 'rgb(255 214 140 / .6)');
      ctx.strokeStyle = trail;
      ctx.lineWidth = size * .6;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(x, y); ctx.stroke();
      stamp(x, y, size * (m.hot ? 3.4 : 2.8), m.hot ? 1 : .85);
      return true;
    });
    // the splash: a glow on the work and rings running out over its ground (flattened: the ground is seen from above and in front)
    if (a > 0 || st.motes.length) stamp(g.x1, g.y1, u * (7 + Math.sin(clock * 6) * .8), .7 * Math.max(a, .4));
    st.rings = st.rings.filter(r0 => {
      const k = (clock - r0) / .9;
      if (k >= 1) return false;
      ctx.beginPath();
      ctx.ellipse(g.x1, g.y1, u * (1 + 6 * k), u * (1 + 6 * k) * .42, 0, 0, Math.PI * 2);
      ctx.lineWidth = u * .32 * (1 - k * .6);
      ctx.strokeStyle = `rgb(255 226 160 / ${.85 * (1 - k)})`;
      ctx.stroke();
      return true;
    });
    return st.ending == null || a > 0 || st.motes.length > 0 || st.rings.length > 0;
  }
  const stamp = (x, y, size, alpha) => { ctx.globalAlpha = alpha; ctx.drawImage(dot, x - size / 2, y - size / 2, size, size); ctx.globalAlpha = 1; };
  // The pad's glow over the art's landing pad, lit only by a send poured onto it. Placed under reduced
  // motion too: a send's pour onto the pad shows there as the glow alone, still (mock.css .pad-glow.lit)
  function placePad() {
    const img = art(), pad = padAt(), p = img && pad && artPoint(img, set, pad);
    if (p) padGlow.style.cssText = `left:${p.x}px;top:${p.y}px;width:${(p.nw * p.k * .1).toFixed(0)}px`;
    else if (img && pad) img.addEventListener('load', layout, { once: true }); // placed once the scene has loaded (with no district to place, nothing else would)
  }
  // The pad's glow, a short pulse while a send's burst splashes onto it
  function padPulse(secs) {
    if (!padAt() || !moving()) return;
    // it swells out a little as it lights, a ripple over the pad's ring, then settles and fades (opacity and transform only)
    padGlow.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1.15)', offset: .2 }, { opacity: .7, transform: 'scale(1)', offset: .55 }, { opacity: 0, transform: 'scale(1)' }], { duration: (secs + FADE_OUT + .3) * 1000, easing: 'ease-out' });
  }
  // A send (the form, or a tapped choice): a burst now, into the site a running turn works on, else onto the landing pad,
  // and one more at each site the turn's work takes it to
  function pourSoon(chars = 0) { // chars: only the length of what was sent, never its text
    if (!last) return;
    soon = { until: Date.now() + 8000, saw: !!serverPour };
    poured = new Set(); topped = new Set(); // each send pours, even into a site already at work
    lastPour = { s: pourSeconds(chars), k: pourDensity(chars) };
    pending = lastPour;
    syncPour();
    clearTimeout(pendingTimer);
    const mine = pending;
    pendingTimer = setTimeout(() => { if (pending === mine) pending = null; syncPour(); }, 8100);
  }
  // The send didn't go after all (an answer the server refused): its burst stops; a running turn's site works on
  function pourOff() {
    soon = null; pending = null;
    for (const st of streams.values()) st.until = clock;
    syncPour();
  }

  // a class that plays once: added again from the start, taken off when it has played (mock.css: rise 1.6 s, land 1.6 s). A
  // timer per class, so a pulse and a rise at once never end each other
  const SPAN = { rise: 1600, land: 1600 }, timers = new WeakMap(), RISE_AFTER = 700;
  function replay(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    const t = timers.get(el) ?? {};
    clearTimeout(t[cls]);
    t[cls] = setTimeout(() => { el.classList.remove(cls); if (cls === 'rise') el.querySelector('.old')?.remove(); }, SPAN[cls] + 50);
    timers.set(el, t);
  }

  // --- Ambient life, so the colony is never a still picture: rovers on the art's roads (theme.json scene.paths: a line
  // whose last point is its first is a loop, any other is driven there and back), haze drifting over the horizon and the
  // field. Transforms and opacity only (the rovers by the Web Animations API, along keyframes made from the art's points),
  // all paused while the tab is hidden, none under reduced motion or on a phone. The beacons and windows blink in CSS (mock.css)
  const rovers = []; // { el, sheet, anims: its drive, then its views' }
  function ambient() {
    placePad();
    const img = art(), sc = scene(), p0 = img && sc?.plots && artPoint(img, set, [50, 50]);
    if (!p0 || !moving()) { for (const r of rovers.filter(Boolean)) { for (const a of r.anims) a.cancel(); r.el.remove(); } rovers.length = 0; return; }
    const W = p0.nw * p0.k;
    // the haze: a mist along the horizon, a faint dust over the near field
    for (const [el, at, w] of [[hazeFar, [50, 17], .75], [hazeNear, [42, 68], .5]]) {
      const p = artPoint(img, set, at);
      el.style.cssText = `left:${p.x}px;top:${p.y}px;width:${(W * w).toFixed(0)}px`;
    }
    const sheet = sc.sprites?.rover;
    const driven = new Set(); // the roads that have a rover now
    (sc.paths ?? []).forEach((line, i) => {
      // driven round a loop, or there and back along a line (so each way faces its own way)
      const loop = line.length > 2 && line[0][0] === line.at(-1)[0] && line[0][1] === line.at(-1)[1];
      const road = line.filter((at, j) => !j || at[0] !== line[j - 1][0] || at[1] !== line[j - 1][1]); // a point given twice is one bend
      const drive = loop ? road : [...road, ...road.slice(0, -1).reverse()];
      const pts = drive.map(at => artPoint(img, set, at));
      let len = 0;
      const acc = pts.map((p, j) => (len += j ? Math.hypot(p.x - pts[j - 1].x, p.y - pts[j - 1].y) : 0));
      if (!len) return;
      const frames = pts.map((p, j) => ({ offset: acc[j] / len, transform: `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, ${sheet ? -80 : -88}%) scale(${depthAt(drive[j][1]).toFixed(3)})` }));
      const duration = len / (W * .007) * 1000; // slow: under one percent of the art's width a second
      let r = rovers[i];
      if (r && r.sheet !== sheet) { for (const a of r.anims) a.cancel(); r.el.remove(); r = null; } // the theme's sprites changed
      if (!r) {
        const el = doc.createElement('div');
        el.className = sheet ? 'rover painted' : 'rover';
        // painted: a view per heading, stacked, the one facing the way it drives shown
        el.innerHTML = sheet ? `<i class="shadow"></i>${ROVER_VIEWS.map(([c, f]) => `<i class="view" style="background-image:url(&quot;${sheet}&quot;);background-position:${c * 25}% 0${f ? ';transform:scaleX(-1)' : ''}"></i>`).join('')}` : ROVER;
        layer.append(el);
        r = rovers[i] = { el, sheet, anims: [] };
      }
      driven.add(i);
      r.el.style.width = `${(W * (sheet ? .021 : .022)).toFixed(1)}px`;
      const at = r.anims[0] ? r.anims[0].currentTime % duration : Math.random() * duration; // where it was, or anywhere at first
      for (const a of r.anims) a.cancel();
      const opts = { duration, iterations: Infinity, easing: 'linear' };
      r.anims = [r.el.animate(frames, opts)];
      if (sheet) {
        // each leg's view, from its heading on screen; at a bend the next view fades in over a moment (opacity only)
        const legs = pts.slice(1).map((p, j) => headingView(p.x - pts[j].x, p.y - pts[j].y));
        const fade = Math.min(.3 / (duration / 1000), ...acc.slice(1).map((a, j) => (a - acc[j]) / len / 3));
        r.el.querySelectorAll('.view').forEach((v, k) => {
          // round the lap's seam too (a loop's last leg into its first, a line's turn at its start), half way each side of it
          const first = legs[0] === k, last = legs.at(-1) === k, seam = legs[0] !== legs.at(-1) ? (first + last) / 2 : +first;
          const kf = [{ offset: 0, opacity: seam }, { offset: fade, opacity: +first }];
          legs.forEach((leg, j) => { if (j && leg !== legs[j - 1]) { const b = acc[j] / len; kf.push({ offset: b - fade, opacity: +(legs[j - 1] === k) }, { offset: b + fade, opacity: +(leg === k) }); } });
          kf.push({ offset: 1 - fade, opacity: +last }, { offset: 1, opacity: seam });
          r.anims.push(v.animate(kf, opts));
        });
      }
      for (const a of r.anims) { a.currentTime = at; if (doc.hidden) a.pause(); }
    });
    // a theme with fewer roads (or one with no length): its rovers go
    rovers.forEach((r, i) => { if (r && !driven.has(i)) { for (const a of r.anims) a.cancel(); r.el.remove(); delete rovers[i]; } });
  }
  // A hidden tab: everything holds still where it is, and goes on when it is shown again
  function sleep() {
    const h = doc.hidden;
    layer.classList.toggle('asleep', h);
    pourEl.classList.toggle('asleep', h);
    if (!h) run(); // the pour's frames go on (none come while hidden)
    for (const a of rovers.filter(Boolean).flatMap(r => r.anims)) { if (h && a.playState === 'running') a.pause(); else if (!h && a.playState === 'paused') a.play(); }
  }
  doc.addEventListener('visibilitychange', sleep);
  // reduced motion asked for, or a phone's width: what moves stops at once, the sprites stand
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => { syncPour(); ambient(); });

  function layout() {
    const at = plots();
    if (!at) return;
    for (const [i, d] of shown) if (at[i]) place(d, at[i]);
    for (const d of shown.values()) if (d.geo && d.sky.classList.contains('printing')) lay(d);
    ambient();
    syncPour(); // a window widened to a desktop's mid-turn starts its stream; then each is aimed from where the chat is now
  }
  // the readout's exact number shows the same quiet way
  total?.addEventListener('pointerenter', () => { tip.textContent = total.dataset.exact; tip.hidden = false; const r = total.getBoundingClientRect(), s = set.getBoundingClientRect(); tip.style.left = `${r.left + r.width / 2 - s.left}px`; tip.style.top = `${r.bottom - s.top}px`; tip.classList.add('below'); });
  total?.addEventListener('pointerleave', () => { hide(); tip.classList.remove('below'); });
  const api = {
    update, pourSoon, pourOff, layout,
    districts: () => [...shown.entries()].map(([plot, d]) => ({ plot, name: d.name, stage: STAGES[d.stage].name, pouring: d.el.classList.contains('pouring'), trickling: d.el.classList.contains('trickling'), drone: layer.classList.contains('drones') && d.el.classList.contains('trickling') })),
    // the streams flowing now (not drying up), and each one's arc and tokens in flight, in the viewport's px
    streams: () => [...streams.values()].filter(st => st.ending == null).map(st => st.plot),
    pour: () => [...streams.values()].map(st => ({ plot: st.plot, ending: st.ending != null, motes: st.motes.filter(m => clock >= m.t0).length, from: st.geo && { x: st.geo.x0 + box.left, y: st.geo.y0 + box.top }, to: st.geo && { x: st.geo.x1 + box.left, y: st.geo.y1 + box.top } })),
  };
  set.colony = api; // for the tests and the demo's screenshots: read what is drawn
  return api;
}
