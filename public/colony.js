// The colony on Home (desktop, a theme whose scene names plots: Space's planet): a district per project, built up as its
// tokens are spent (server/tokens.js counts them from Claude Code's transcripts and sends colony-state). The quest's
// direction (owner, 12/6-12/7): every message gets visible feedback, tokens are the resource, each project is a place on
// the planet that workers build up, and the user never decides any spending.
//
// - Each project takes a plot of the theme's scene (theme.json scene.plots), the one the server gave it (most tokens
//   first, then kept), and is drawn at its stage: STAGES, by the log of its tokens.
// - On a send, the crane on the district being worked on (colony-state's active: the latest worker's project, else
//   Vega's) swings and a few sparks fly (work()). When new counts come in (after a turn ends) a district that crossed a
//   threshold rises to its new stage behind a scaffold; a new one rises from its plot.
// - Quiet: no labels, a district's name shows on hover; one small readout of the total in the room's corner, the exact
//   number on hover. Decoration only (aria-hidden), never on a phone, nothing moves under prefers-reduced-motion (the
//   districts still show at their stage). mock.css "the colony" draws it.

// The stages, by tokens spent (input + output + cache writes; server/tokens.js). Roughly a decade apart, so a district
// keeps growing for months: a single quest is a scaffold, a busy repo a tower, Vega's own home a crowned one in time
export const STAGES = [
  { at: 1, name: 'survey' }, // a marked plot with lamps and a flag: work has begun
  { at: 100e3, name: 'scaffold' }, // a slab, scaffolding and a crane
  { at: 1e6, name: 'low' }, // a lit habitat module, the crane still up
  { at: 5e6, name: 'tower' }, // a tower on the module
  { at: 20e6, name: 'crowned' }, // a taller tower with a glass dome, a beacon and a glow: done building
];
export const stageOf = tokens => { let s = -1; STAGES.forEach((st, i) => { if (tokens >= st.at) s = i; }); return s; };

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
const lamp = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="5" ry="1.8" fill="${WIN}" opacity=".35" filter="url(#cq-bloom)"/><line x1="${x}" y1="${y}" x2="${x}" y2="${y - 4}" stroke="#2f3247" stroke-width=".55"/><circle cx="${x}" cy="${y - 4.3}" r="2.4" fill="url(#cq-glow)"/><circle cx="${x}" cy="${y - 4.3}" r=".65" fill="${WIN_HOT}"/>`;
// lit windows in a row (op(i): how lit each is), a faint warm glow behind them
const windows = (x, y, n, w = 2.6, h = 2.2, gap = 1.6, op = () => 1) => {
  const span = n * w + (n - 1) * gap;
  return `<rect x="${x - 1}" y="${y - .8}" width="${span + 2}" height="${h + 1.6}" fill="${WIN}" opacity=".55" filter="url(#cq-bloom)"/>`
    + Array.from({ length: n }, (_, i) => `<rect x="${x + i * (w + gap)}" y="${y}" width="${w}" height="${h}" rx=".3" fill="${op(i) ? WIN : DARK_WIN}"/>`).join('');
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
    wins += `<rect x="${x + w * c}" y="${top + ry + 2.5 + r * 4.2}" width="${w * .18}" height="2.2" rx=".3" fill="${on ? WIN : DARK_WIN}"/>`;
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
// a crane: its lattice mast at x up to top, the jib (class jib: it swings on a send) out over the work, its load hanging
function crane(x, top, reach = 26, load = 18) {
  const lattice = [];
  for (let y = 89; y > top + 3; y -= 3.4) lattice.push(`M${x - 1.1} ${y}L${x + 1.1} ${y - 3.4}`);
  return `<g class="crane"><path d="M${x - 1.1} 90V${top}M${x + 1.1} 90V${top}${lattice.join('')}" stroke="${CRANE}" stroke-width=".5" fill="none"/>`
    + `<g class="jib" style="transform-origin:${x}px ${top}px"><path d="M${x - reach} ${top}H${x + 9}M${x - reach} ${top + 1.5}H${x + 9}M${x - reach} ${top + 1.5}L${x} ${top - 5}L${x + 9} ${top}" stroke="${CRANE}" stroke-width=".55" fill="none"/>`
    + `<rect x="${x + 5.5}" y="${top - .6}" width="4.5" height="3.4" fill="#4b4f6b" ${ln(.35)}/>`
    + `<g class="load"><line x1="${x - reach + 5}" y1="${top + 1.5}" x2="${x - reach + 5}" y2="${top + load}" stroke="#20243a" stroke-width=".35"/><rect x="${x - reach + 2.7}" y="${top + load}" width="4.6" height="3.2" fill="#9297b3" ${ln(.35)}/></g></g>`
    + `<rect x="${x - 2.1}" y="${top + 1.2}" width="4.2" height="3.4" rx=".5" fill="${CRANE_D}"/><rect x="${x - 1.3}" y="${top + 1.9}" width="2.6" height="1.3" fill="${WIN}"/>`
    + `<circle cx="${x}" cy="${top - 5.6}" r=".7" fill="#ff7a5c"/></g>`;
}
function scaffold(x0, x1, y0, y1, cols = 3) {
  const xs = Array.from({ length: cols + 1 }, (_, i) => x0 + (x1 - x0) * i / cols), ys = [];
  for (let y = y1; y >= y0 - .01; y -= 6.5) ys.push(y);
  const bars = xs.map(x => `M${x} ${y1}V${ys.at(-1)}`).join('') + ys.map(y => `M${x0} ${y}H${x1}`).join('')
    + xs.slice(1).map((x, i) => ys.slice(1).map((y, j) => ((i + j) % 2 ? `M${xs[i]} ${y}L${x} ${ys[j]}` : `M${xs[i]} ${ys[j]}L${x} ${y}`)).join('')).join('');
  return `<path d="${bars}" stroke="#2a2533" stroke-width="1.3" fill="none" opacity=".45"/><path d="${bars}" stroke="#b9853a" stroke-width=".5" fill="none"/>`;
}

const SPRITES = [
  // survey: a staked plot, lamps at its corners, a flag and a small hut, as the plot already marked in the art
  () => `${ground(26)}<path d="M15 89.5L40 83L65 89.5L40 96Z" fill="#7b7262" opacity=".3" stroke="#e8dcc0" stroke-opacity=".8" stroke-width=".55" stroke-dasharray="1.8 1.2"/>`
    + `${lamp(15, 89.5)}${lamp(40, 83)}${lamp(65, 89.5)}${lamp(40, 96)}`
    + `<line x1="49" y1="88" x2="49" y2="71" stroke="#c9ccd6" stroke-width=".6"/><path d="M49 71.4l6.5 2-6.5 2.1z" fill="#c95a4c" ${ln(.3)}/>`
    + `${module(32, 9, 4.6, 90, { door: false })}`,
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
// Where a send's sparks fly from (the work), per stage, in the sprite's box
const HOT = [[40, 86], [40, 64], [46, 70], [39, 34], [40, 25]];
export const spriteSvg = stage => `<svg viewBox="0 0 80 100" class="sprite" data-stage="${STAGES[stage].name}" focusable="false">${SPRITES[stage]()}</svg>`;

// --- Where a point of the art is on the room: the scene covers the set, at its background-position (mock.css). img: the
// scene, loaded for its size. { x, y, k } in px, k the art's scale; null before it has loaded
export function artPoint(img, set, [px, py]) {
  if (!img?.naturalWidth || !set.clientWidth) return null;
  const nw = img.naturalWidth, nh = img.naturalHeight, w = set.clientWidth, h = set.clientHeight, k = Math.max(w / nw, h / nh);
  const posY = parseFloat(getComputedStyle(set).backgroundPositionY) / 100 || 0;
  return { x: (w - nw * k) / 2 + px / 100 * nw * k, y: (h - nh * k) * posY + py / 100 * nh * k, k, nw };
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = () => matchMedia('(min-width: 761px)').matches;

// The colony's controller. set: the room's art (.set, aria-hidden). art(): the scene's image (home.js sceneArt).
// total: the corner readout (aria-hidden). update(colony-state) on every state, work() on a send, layout() on a resize
export function createColony({ set, art, total }) {
  const doc = set.ownerDocument;
  const layer = doc.createElement('div');
  layer.className = 'colony';
  const tip = doc.createElement('div'); // over the veil, in the room: aria-hidden as the rest
  tip.className = 'colony-tip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  layer.innerHTML = DEFS;
  set.append(layer);
  set.after(tip);
  const shown = new Map(); // plot index -> { el, name, stage }
  let last = null, lastPlots = null, seen = false;

  const plots = () => window.starQuestTheme?.theme?.scene?.plots ?? null;
  const show = (el, text) => {
    tip.textContent = text;
    tip.hidden = false;
    // over the drawing's own top (the sprite's box has headroom for a crane or a tower it may not have)
    const r = el.getBoundingClientRect(), s = set.getBoundingClientRect();
    let top = 0;
    try { top = el.querySelector('.sprite:not(.old)').getBBox().y / 100; } catch {}
    tip.style.left = `${r.left + r.width / 2 - s.left}px`;
    tip.style.top = `${r.top + top * r.height - s.top}px`;
  };
  const hide = () => { tip.hidden = true; };

  function place(d, at) {
    const img = art(), p = img && artPoint(img, set, at);
    if (!p) { img?.addEventListener('load', layout, { once: true }); return; } // placed once the scene has loaded
    // farther up the art is farther off: smaller (the plots run from the horizon's foot down to the near ground)
    const depth = Math.min(1.05, Math.max(.55, .55 + (at[1] - 28) / 32 * .45));
    d.el.style.cssText = `left:${p.x}px;top:${p.y}px;--s:${(p.nw * p.k * .095 * depth).toFixed(1)}px`;
  }
  function draw(d, stage, from = null) {
    d.el.dataset.stage = STAGES[stage].name;
    d.el.querySelector('.sprites').innerHTML = `${from == null || from < 0 ? '' : spriteSvg(from).replace('class="sprite"', 'class="sprite old"')}${spriteSvg(stage)}`;
  }
  function make(i, p) {
    const el = doc.createElement('div');
    el.className = 'district';
    el.innerHTML = '<div class="sprites"></div><i class="hit"></i>';
    const d = { el, name: p.name, stage: -1, tokens: 0 };
    const hit = el.querySelector('.hit');
    hit.addEventListener('pointerenter', () => show(el, d.name));
    hit.addEventListener('pointerleave', hide);
    layer.append(el);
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
    const want = new Map();
    for (const p of at ? colony.byProject ?? [] : []) if (Number.isInteger(p.plot) && p.plot < at.length && stageOf(p.tokens) >= 0) want.set(p.plot, p);
    for (const [i, d] of shown) if (!want.has(i)) { d.el.remove(); shown.delete(i); hide(); } // its tip goes with it (no pointerleave comes)
    for (const [i, p] of want) {
      const d = shown.get(i) ?? make(i, p), stage = stageOf(p.tokens);
      d.name = p.name; d.tokens = p.tokens;
      if (d.stage !== stage) {
        // a district that grew since the page had it rises to its new stage; on the first state everything just stands
        const rise = seen && stage > d.stage && wide() && !reduced();
        draw(d, stage, rise ? d.stage : null);
        if (rise) replay(d.el, 'rise');
        d.stage = stage;
      }
      place(d, at[i]);
    }
    seen = !!at; // only districts drawn on plots count as had: a theme switched to plots stands its districts, never raises them
  }

  // a class that plays once: added again from the start, taken off when it has played (mock.css: work 1.9 s, rise 1.6 s). A
  // timer per class, so a swing and a rise at once never end each other
  const SPAN = { work: 1900, rise: 1600 }, timers = new WeakMap();
  function replay(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    const t = timers.get(el) ?? {};
    clearTimeout(t[cls]);
    t[cls] = setTimeout(() => { el.classList.remove(cls); if (cls === 'rise') el.querySelector('.old')?.remove(); }, SPAN[cls] + 50);
    timers.set(el, t);
  }

  // A send: the crane on the district being worked on swings, and a few sparks fly from the work
  function work() {
    if (!wide() || reduced() || !last) return;
    const d = Number.isInteger(last.activePlot) ? shown.get(last.activePlot) : [...shown.values()].find(x => x.name === last.active);
    if (!d) return;
    d.el.querySelectorAll('.spark').forEach(s => s.remove());
    const [hx, hy] = HOT[d.stage];
    for (let i = 0; i < 6; i++) {
      const s = doc.createElement('i');
      s.className = 'spark';
      const a = -Math.PI / 2 + (i - 2.5) * .45 + (Math.random() - .5) * .3, r = .32 + Math.random() * .25;
      s.style.cssText = `left:${hx / .8}%;top:${hy}%;--dx:${(Math.cos(a) * r).toFixed(3)};--dy:${(Math.sin(a) * r).toFixed(3)};animation-delay:${(.25 + i * .07).toFixed(2)}s`;
      s.addEventListener('animationend', () => s.remove());
      d.el.append(s);
    }
    replay(d.el, 'work');
  }

  function layout() {
    const at = plots();
    if (!at) return;
    for (const [i, d] of shown) if (at[i]) place(d, at[i]);
  }
  // the readout's exact number shows the same quiet way
  total?.addEventListener('pointerenter', () => { tip.textContent = total.dataset.exact; tip.hidden = false; const r = total.getBoundingClientRect(), s = set.getBoundingClientRect(); tip.style.left = `${r.left + r.width / 2 - s.left}px`; tip.style.top = `${r.bottom - s.top}px`; tip.classList.add('below'); });
  total?.addEventListener('pointerleave', () => { hide(); tip.classList.remove('below'); });
  return { update, work, layout, districts: () => [...shown.entries()].map(([plot, d]) => ({ plot, name: d.name, stage: STAGES[d.stage].name })) };
}
