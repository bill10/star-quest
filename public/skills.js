// Skills: the star chart, live (the mock: docs/mocks/skills.html + stars.js, whose look, motion, keys and phone
// layout this keeps). Every package is a star: installed ones lit, the rest dim outlines. A lit star opens into a
// constellation, its skills as small stars in clusters by branch; a skill's plate turns it off or on (for Vega and
// the workers, never the user's own sessions). A dim star's plate installs it, from the catalog the server ships;
// Uninstall is on an installed package's plate and lists every skill it removes first. A builtin package (Finnamon,
// Star Quest's own) also asks whether to keep or delete its data, keep picked until you pick delete.
// Data and actions: GET /api/skills, POST /api/skills/{install,uninstall,toggle} (server/skill-packages.js).
import { connect, badges } from './billion.js';

const STAR = 'M12 1.5 14.6 9.4 22.5 12 14.6 14.6 12 22.5 9.4 14.6 1.5 12 9.4 9.4Z'; // a four-point star, the Skills icon filled
const POLL_MS = 600;

const engine = connect();
engine.on(badges); // the menu's counts
// Another page moved a skill (skills-state): read the chart again, unless something here is mid-way
// (or the list or a confirm is open: then once it closes, and a reply that lands while one is open waits too)
let seenBook = null, stale = false;
const midway = () => !document.body.hasAttribute('data-ready') || busy() || confirming || moveOpen();
function refresh() {
  if (!stale || midway()) return;
  stale = false;
  api('/api/skills').then(data => {
    if (midway()) { stale = true; return; }
    const shown = plateFor?.pkg ? plateFor.family : undefined;
    apply(data);
    if (plateFor?.pkg && plateFor.family !== shown) fill(); // the skill on the plate was moved there
  }, () => { stale = true; });
}
engine.on(st => {
  if (st.skills === seenBook) return;
  seenBook = st.skills;
  if (st.skills) { stale = true; refresh(); }
});

// ---------- state ----------
let REGIONS = [], PKGS = [], FAMILIES = []; // FAMILIES: where a skill can move, [{ id, name, sigil }]
const pkgs = new Map(), skills = new Map(); // id -> package; `${pkg id}|${name}` -> skill
let job = null; // the server's install or uninstall, while it runs
const params = new URLSearchParams(location.search);
const region = id => REGIONS.find(r => r.id === id) ?? REGIONS[0];
const plural = (n, w, ws = `${w}s`) => `${n} ${n === 1 ? w : ws}`;
const onCount = p => p.skills.filter(s => s.on).length;
const noun = p => (p.mcp ? 'MCP tool' : p.builtin ? 'tool' : 'skill'); // a cli package (CodeGraph) brings an MCP server's tools, a builtin one (Finnamon) Vega's own
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => innerWidth <= 760;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const glyph = cls => { const s = svgEl('svg', { class: `glyph ${cls ?? ''}`, viewBox: '0 0 24 24', 'aria-hidden': 'true' }); s.append(svgEl('path', { d: STAR })); return s; };

let openPkg = null;   // the package whose constellation is out
let plateFor = null;  // what the plate shows: a package or a skill
let confirming = false;
const busy = () => job?.state === 'running';

// A region is a constellation: its packages packed close round the region's centre, its name over them, and open sky
// between regions. Offsets are px from the cluster's middle, rows PITCH_Y apart and a name's width (plus a gap) across;
// a row after the first steps half a pitch over, so the cluster reads as a figure rather than a table. One or two
// packages stack (two on a short diagonal), three make a triangle, more fill as many columns as the region's width
// takes. The order is the region's packages by name, so installing one never moves another.
const PITCH_Y = 84, GAP_X = 30;
function cluster(n, pitchX, maxCols) {
  if (!n) return { at: [], w: 0, h: 0 };
  const cols = n <= 2 ? 1 : Math.max(1, Math.min(maxCols, Math.ceil(Math.sqrt(n)))), rows = Math.ceil(n / cols);
  const at = Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / cols), j = i % cols, inRow = Math.min(cols, n - row * cols);
    const step = inRow === cols && row % 2 ? pitchX / 2 : 0; // a short last row sits centred under the rest
    return [(j - (inRow - 1) / 2) * pitchX + step, row * PITCH_Y];
  });
  const xs = at.map(a => a[0]), mid = (Math.min(...xs) + Math.max(...xs)) / 2, h = (rows - 1) * PITCH_Y;
  return { at: at.map(([x, y]) => [x - mid, y - h / 2]), w: Math.max(...xs) - Math.min(...xs), h };
}

// The server's chart in, the page's model out. Each skill: { key, name, what, on, pkg, branch, bi, i, n }
function model(data) {
  REGIONS = data.regions;
  FAMILIES = Array.isArray(data.families) ? data.families : [];
  PKGS = data.packages.map(p => ({ ...p, good: p.about, src: p.from, branches: p.branches.map(b => [b.name, b.skills]) }));
  pkgs.clear(); skills.clear();
  let order = 0;
  // By region, then by name within it: the chart's order, the keyboard's (Tab) and the phone's column all agree
  const ri = p => REGIONS.indexOf(region(p.region));
  PKGS.sort((a, b) => ri(a) - ri(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const p of PKGS) {
    p.skills = [];
    p.branches.forEach(([branch, list], bi) => list.forEach((sk, i) => {
      const s = { key: `${p.id}|${sk.name}`, name: sk.name, what: sk.line || 'No description.', on: sk.on, repo: sk.repo, family: sk.family ?? null, pkg: p, branch, bi, i, n: order++ };
      p.skills.push(s); skills.set(s.key, s);
    }));
    pkgs.set(p.id, p);
  }
  job = data.job?.state === 'running' ? data.job : null;
}

// ---------- draw ----------
const stage = document.getElementById('sky');
const lines = svgEl('svg', { class: 'lines', 'aria-hidden': 'true' });
const keep = [document.getElementById('whole'), document.getElementById('sky-hint'), document.getElementById('sky-error')];
let nodes = []; // everything that moves: {el, key, cur:{x,y,o,z}, from, to, delay}
const node = (elm, key, from) => { const n = { el: elm, key, cur: from ? { ...from } : { x: 0, y: 0, o: 0, z: 1 }, from: null, to: { x: 0, y: 0, o: 0, z: 1 }, delay: 0 }; nodes.push(n); return n; };

// The whole sky, from the model. A star that was there keeps where it was, so a redraw glides from it; a new skill comes out of its package.
function build() {
  const was = new Map(nodes.map(n => [n.key, n.cur]));
  nodes = [];
  lines.replaceChildren();
  stage.replaceChildren(lines, ...keep);
  for (const r of REGIONS) {
    const neb = el('div', 'nebula'); neb.dataset.region = r.id; neb.ariaHidden = 'true';
    const lab = el('p', 'region', r.name); lab.ariaHidden = 'true'; // the stars say their region in their own labels
    stage.append(neb, lab);
    r.neb = node(neb, `neb ${r.id}`, was.get(`neb ${r.id}`)); r.lab = node(lab, `lab ${r.id}`, was.get(`lab ${r.id}`));
  }
  for (const p of PKGS) {
    const grp = el('div', 'system'); grp.dataset.pkg = p.id;
    const b = el('button', 'star pkg');
    b.type = 'button'; b.dataset.pkg = p.id;
    b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-controls', 'plate');
    const lbl = el('span', 'lbl'); lbl.append(el('b', null, p.name), el('span', 'sub'));
    b.append(el('span', 'halo'), glyph(), lbl);
    const cons = el('div', 'constellation'); cons.role = 'group'; cons.setAttribute('aria-label', `${p.name}: its ${noun(p)}s`);
    const home = was.get(`pkg ${p.id}`);
    p.heads = [];
    p.branches.forEach(([branch], bi) => {
      const h = el('p', 'bname', branch); h.ariaHidden = 'true';
      cons.append(h);
      p.heads.push(node(h, `head ${p.id} ${bi}`, was.get(`head ${p.id} ${bi}`) ?? (home && { ...home, o: 0 })));
    });
    for (const s of p.skills) {
      const sb = el('button', 'star skill');
      sb.type = 'button'; sb.dataset.skill = s.key; sb.title = s.what;
      sb.setAttribute('aria-haspopup', 'dialog'); sb.setAttribute('aria-controls', 'plate');
      const nm = el('span', 'lbl', short(s.name)); nm.append(el('span', 'off', 'off'));
      sb.append(glyph(), nm, el('span', 'vh st'));
      cons.append(sb);
      s.node = node(sb, `skill ${s.key}`, was.get(`skill ${s.key}`) ?? (home && { ...home, o: 0 })); s.el = sb;
      s.line = svgEl('line'); lines.append(s.line); // from the star before it (or the package) to this one
    }
    grp.append(b, cons);
    stage.append(grp);
    p.el = b; p.node = node(b, `pkg ${p.id}`, home); p.cons = cons;
  }
}

function paint() {
  for (const p of PKGS) {
    const on = onCount(p), n = p.skills.length;
    p.el.dataset.state = job?.pkg === p.id && job.action === 'install' ? 'installing' : p.installed ? 'installed' : 'not';
    p.el.toggleAttribute('aria-expanded', false);
    if (p.installed) p.el.setAttribute('aria-expanded', String(openPkg === p));
    const working = job?.pkg === p.id ? (job.action === 'install' ? 'installing…' : 'uninstalling…') : null;
    p.el.querySelector('.sub').textContent = working ?? ''; // the name alone: lit or dim says installed, the plate and the label say the rest
    p.el.setAttribute('aria-label', `${p.name}, ${p.installed ? `installed, ${plural(n, noun(p))}${p.mcp || p.builtin ? '' : p.off ? ', turned off' : `, ${on} on`}` : `not installed, ${plural(n, noun(p))}`}${working ? `, ${working}` : ''}, ${region(p.region)?.name ?? ''}`);
    for (const s of p.skills) {
      s.el.dataset.state = s.on ? 'on' : 'off';
      s.el.querySelector('.st').textContent = s.on ? `, on, ${s.branch}` : `, turned off, ${s.branch}`;
    }
  }
  const inst = PKGS.filter(p => p.installed), all = inst.filter(p => !p.mcp && !p.builtin).flatMap(p => p.skills);
  document.getElementById('tally').textContent = !PKGS.length ? 'No packages yet.'
    : `${plural(PKGS.length, 'package')}, ${inst.length} installed: ${plural(all.filter(s => s.on).length, 'skill')} on, ${all.filter(s => !s.on).length} turned off.`;
}

// ---------- where everything goes ----------
let W = 0, H = 0;
function size() {
  W = stage.clientWidth;
  if (!phone()) { H = Math.max(480, Math.round(innerHeight - stage.getBoundingClientRect().top - scrollY - 12)); stage.style.height = `${H}px`; }
}
function plateTop() { // how much of the sky the plate leaves (desktop): its top edge, in the stage's terms
  if (!plate.matches(':popover-open')) return H;
  return Math.min(H, plate.getBoundingClientRect().top - stage.getBoundingClientRect().top - 8);
}

// A constellation on desktop: the branches are clusters, half above the package and half below, each a short zig-zag of stars
// running away from it. Offsets are px at k = 1; k shrinks the spacing (never the type) to fit above the plate.
function clusterOffsets(p) {
  const out = { heads: [], skills: [] }, nb = p.branches.length;
  const rows = [p.branches.map((b, i) => i).filter(i => i % 2 === 0), p.branches.map((b, i) => i).filter(i => i % 2 === 1)];
  if (nb === 1) rows[0] = [0];
  const most = Math.max(rows[0].length, rows[1].length);
  const span = Math.min(380, (W - 400) / Math.max(1, most - 1));
  rows.forEach((row, ri) => row.forEach((bi, j) => {
    const dir = ri === 0 ? -1 : 1, x0 = (j - (row.length - 1) / 2) * span + (ri ? span * .12 : -span * .12);
    const list = p.skills.filter(s => s.bi === bi);
    const y0 = 78;
    list.forEach((s, i) => { out.skills[s.n] = [x0 + (i % 2 ? 18 : -18) + i * 4, dir * (y0 + i * 33)]; });
    out.heads[bi] = [x0 - 22, dir * (y0 + (list.length - 1) * 33 + 34)];
  }));
  return out;
}
function extent(p) { // how far the constellation reaches up or down, at k = 1
  return 40 + 78 + (Math.max(1, ...p.branches.map(b => b[1].length)) - 1) * 33 + 34 + 22;
}

const under = (dx, dy) => dy > 0 && Math.abs(dx) < 190 ? 30 : 0; // a cluster right under the package starts below its name, whatever the fit
// Where each region's constellation sits on the whole chart (px, before any zoom): its middle at the region's centre,
// as many columns as its room takes (more when the chart is too short for its rows), then pushed apart from any
// neighbour it would touch and pulled in from the edges, the same way every time. A chart too small for all of them
// grows taller (the page scrolls) rather than letting two regions' names meet.
const AIR = 28; // the least open sky between two regions
function placeRegions() {
  const sized = REGIONS.map(r => {
    const mine = PKGS.filter(p => region(p.region) === r), n = mine.length;
    const widest = Math.max(80, ...mine.map(p => p.el.querySelector('.lbl b').offsetWidth)), pitch = widest + GAP_X;
    let cols = Math.max(1, Math.floor((r.size[0] * W + GAP_X) / pitch));
    while (cols < n && (Math.ceil(n / Math.min(cols, n)) - 1) * PITCH_Y > r.size[1] * H - 120) cols++;
    const c = cluster(n, pitch, cols);
    const halfW = Math.max(c.w / 2 + widest / 2, r.lab.el.offsetWidth / 2) + 8;
    return { r, mine, c, widest, halfW, up: c.h / 2 + 76, down: c.h / 2 + 50 }; // the title over it, the names under it
  });
  for (let grow = 0; ; grow++) {
    for (const b of sized) { b.cx = b.r.at[0] * W; b.cy = b.r.at[1] * H; }
    const clamp = b => { b.cx = Math.min(Math.max(b.cx, b.halfW), W - b.halfW); b.cy = Math.min(Math.max(b.cy, b.up), H - b.down - 24); };
    const overlap = (a, b) => [Math.min(a.cx + a.halfW, b.cx + b.halfW) - Math.max(a.cx - a.halfW, b.cx - b.halfW) + AIR,
      Math.min(a.cy + a.down, b.cy + b.down) - Math.max(a.cy - a.up, b.cy - b.up) + AIR];
    sized.forEach(clamp);
    let touching = false;
    for (let pass = 0; pass < 80; pass++) {
      touching = false;
      sized.forEach((a, i) => sized.slice(i + 1).forEach(b => {
        const [ox, oy] = overlap(a, b);
        if (ox <= 0 || oy <= 0) return;
        touching = true;
        if (ox < oy) { const d = (b.cx >= a.cx ? 1 : -1) * ox / 2; a.cx -= d; b.cx += d; }
        else { const d = (b.cy >= a.cy ? 1 : -1) * oy / 2; a.cy -= d; b.cy += d; }
        clamp(a); clamp(b);
      }));
      if (!touching) break;
    }
    if (!touching || grow >= 6) {
      if (grow) { // grown: close up the sky the growing left over the top and under the last region
        const top = Math.min(...sized.map(b => b.cy - b.up)) - 16;
        for (const b of sized) b.cy -= top;
        H = Math.round(Math.max(...sized.map(b => b.cy + b.down)) + 40); stage.style.height = `${H}px`;
      }
      break;
    }
    H = Math.round(H * 1.12); stage.style.height = `${H}px`;
  }
  for (const { r, mine, c, widest, cx, cy } of sized) {
    r.mid = [cx, cy]; r.box = [c.w + widest + 110, c.h + 190];
    r.title = [cx, cy - c.h / 2 - 58];
    mine.forEach((p, i) => { p.home = [cx + c.at[i][0], cy + c.at[i][1]]; });
  }
}

function layoutDesktop() {
  placeRegions();
  const avail = openPkg || plateFor ? plateTop() : H;
  const Z = openPkg ? 3.2 : 1;
  const P0 = openPkg ? openPkg.home : [W / 2, H / 2];
  const C = openPkg ? [W / 2, Math.max(extent(openPkg) * .55 + 20, avail / 2)] : [W / 2, H / 2];
  const cam = ([x, y]) => [C[0] + (x - P0[0]) * Z, C[1] + (y - P0[1]) * Z];
  for (const r of REGIONS) {
    const [x, y] = cam(r.mid);
    r.neb.to = { x, y, o: openPkg ? 0 : 1, z: Z, w: r.box[0], h: r.box[1] };
    const [lx, ly] = cam(r.title);
    r.lab.el.classList.add('over');
    r.lab.to = { x: lx, y: ly, o: openPkg ? 0 : 1 };
  }
  for (const p of PKGS) {
    const [x, y] = cam(p.home);
    const mine = openPkg === p;
    p.node.to = { x, y, o: openPkg && !mine ? .12 : 1 };
    const k = mine ? Math.min(1, Math.max(.62, (avail / 2 - 8) / extent(p))) : 0;
    const off = mine ? clusterOffsets(p) : null;
    p.skills.forEach((s, i) => {
      const [dx, dy] = off ? off.skills[s.n] : [0, 0];
      s.node.to = { x: x + dx * k, y: y + dy * k + under(dx, dy), o: mine ? 1 : 0 };
      s.node.delay = mine ? i * 22 : 0;
    });
    p.heads.forEach((h, bi) => {
      const [dx, dy] = off ? off.heads[bi] : [0, 0];
      h.to = { x: x + dx * k, y: y + dy * k + under(dx + 22, dy), o: mine ? 1 : 0 };
      h.delay = mine ? 200 + bi * 40 : 0;
    });
  }
}

// On a phone the sky is a column you scroll: each region a band with its packages, and an open package's constellation
// hangs under it as one zig-zag chain, branch by branch, pushing the rest down.
function layoutPhone() {
  let y = 20;
  const hideIn = p => { // a closed package's skills wait inside its star
    p.heads.forEach(h => { h.to = { ...p.node.to, o: 0 }; h.delay = 0; });
    p.skills.forEach(s => { s.node.to = { ...p.node.to, o: 0 }; s.node.delay = 0; });
  };
  for (const r of REGIONS) {
    const top = y;
    r.lab.el.classList.remove('over');
    r.lab.to = { x: 16, y, o: 1 }; y += 44;
    let row = [];
    const flush = () => { // closed packages sit two to a row
      if (!row.length) return;
      y += 22;
      row.forEach((p, j) => { p.node.to = { x: W * (j ? .72 : .28), y, o: 1 }; p.el.classList.remove('aside'); hideIn(p); });
      y += 70; row = [];
    };
    for (const p of PKGS.filter(p => region(p.region) === r)) {
      if (openPkg !== p) { row.push(p); if (row.length === 2) flush(); continue; }
      flush();
      y += 22;
      p.node.to = { x: 40, y, o: 1 };
      p.el.classList.add('aside');
      y += 36;
      p.branches.forEach((b, bi) => {
        y += 14;
        p.heads[bi].to = { x: 64, y, o: 1 }; p.heads[bi].delay = 120 + bi * 40;
        y += 4;
        p.skills.filter(s => s.bi === bi).forEach((s, i) => {
          y += 22;
          s.node.to = { x: 40 + (i % 2 ? 24 : 0), y, o: 1 };
          s.node.delay = p.skills.indexOf(s) * 18;
          y += 22;
        });
        y += 6;
      });
      y += 16;
    }
    flush();
    y += 30; // open sky before the next region: more than between two rows of one
    r.neb.to = { x: W / 2, y: (top + y) / 2, o: 1, z: 1, w: W * 1.2, h: y - top + 40 };
  }
  H = y + 120; // room for the plate to sit under the last star
  stage.style.height = `${H}px`;
}

// ---------- motion: every node glides from where it is to where it goes ----------
let raf = 0, t0 = 0, booting = true; // nothing glides until the page has settled
const ease = t => 1 - Math.pow(1 - t, 4); // close to the house curve, cubic-bezier(.16, 1, .3, 1)
function place() {
  if (!PKGS.length && !REGIONS.length) return;
  (phone() ? layoutPhone : layoutDesktop)();
  const now = performance.now();
  for (const n of nodes) { n.from = { ...n.cur }; if (n.to.o > 0) n.el.hidden = false; }
  for (const p of PKGS) { // only the open constellation (and the stars still in view) take the focus or a click
    p.el.inert = !!openPkg && openPkg !== p && !phone();
    p.cons.inert = openPkg !== p;
  }
  stage.classList.toggle('focused', !!openPkg);
  cancelAnimationFrame(raf);
  if (reduced() || booting) { for (const n of nodes) n.cur = { ...n.from, ...n.to }; t0 = now; draw(); settle(); return; }
  t0 = now;
  const tick = () => {
    const t = performance.now() - t0;
    let going = false;
    for (const n of nodes) {
      const u = Math.min(1, Math.max(0, (t - n.delay) / 720)), e = ease(u);
      if (u < 1) going = true;
      for (const k of ['x', 'y', 'o', 'z']) if (n.to[k] != null) n.cur[k] = (n.from[k] ?? n.to[k]) + (n.to[k] - (n.from[k] ?? n.to[k])) * e;
      if (n.to.w != null) { n.cur.w = n.to.w; n.cur.h = n.to.h; }
    }
    draw();
    if (going) raf = requestAnimationFrame(tick); else settle();
  };
  raf = requestAnimationFrame(tick);
}
function settle() { for (const n of nodes) if (n.to.o === 0) n.el.hidden = true; }
function draw() {
  lines.setAttribute('width', W); lines.setAttribute('height', H);
  for (const n of nodes) {
    const { x, y, o, z = 1, w, h } = n.cur;
    if (w != null) { n.el.style.width = `${w}px`; n.el.style.height = `${h}px`; n.el.style.transform = `translate(${x - w / 2}px, ${y - h / 2}px) scale(${z})`; }
    else n.el.style.transform = `translate(${x}px, ${y}px)`;
    n.el.style.opacity = o;
  }
  const ph = phone();
  for (const p of PKGS) p.skills.forEach((s, i) => {
    // desktop: each cluster hangs from the package; phone: one chain from the package through every skill
    const prev = ph ? (i ? p.skills[i - 1].node : p.node) : (s.i ? p.skills[i - 1].node : p.node);
    const a = prev.cur, b = s.node.cur;
    s.line.setAttribute('x1', a.x); s.line.setAttribute('y1', a.y); s.line.setAttribute('x2', b.x); s.line.setAttribute('y2', b.y);
    s.line.style.opacity = Math.min(a.o, b.o) * (s.on ? .42 : .2);
    s.line.classList.toggle('reach', !s.i);
  });
}

// ---------- the plate ----------
const plate = document.getElementById('plate');
const q = sel => plate.querySelector(sel);
const act = q('[data-act]'), alt = q('[data-alt]'), then = q('.skill-then'), facts = q('.skill-facts');

// The package is named at the centre of its constellation, so a skill shows only what follows the first ":".
const short = n => n.slice(n.indexOf(':') + 1);
function fact(label, value, extra) {
  const d = el('div'), v = el('dd', null, value);
  if (extra) v.append(el('span', null, extra));
  d.append(el('dt', null, label), v);
  return d;
}
const comesFrom = t => (t.builtin ? ['Star Quest itself', null] : t.locked === 'builtin' ? ['Claude Code', null] : t.locked === 'synced' ? ['Your claude.ai account', null] : t.locked === 'own' ? ['Your own folder', null]
  : t.locked === 'repo' ? [`The ${t.name} repo`, null] : t.plugin ? ['A Claude Code plugin', t.plugin] : [t.src.split('/').pop(), t.src]);
const branchList = t => `${t.branches.length} ${t.branches.length === 1 ? 'branch' : 'branches'}: ${t.branches.map(b => b[0]).join(', ')}`;
function fill(line) {
  const t = plateFor, isPkg = !t.pkg;
  plate.dataset.kind = isPkg ? 'pkg' : 'skill';
  plate.dataset.state = isPkg ? (t.installed ? 'installed' : 'not') : (t.on ? 'on' : 'off');
  q('#plate-name').textContent = isPkg ? t.name : short(t.name);
  q('.skill-what').textContent = (isPkg ? t.good : t.what) || 'No description.';
  q('.uninstall').hidden = true; q('.skill-body').hidden = false;
  closeMove(false);
  confirming = false;
  facts.replaceChildren();
  alt.hidden = true; act.hidden = false; act.disabled = false;
  if (isPkg) {
    const n = t.skills.length, on = onCount(t);
    facts.append(
      fact('Comes from', ...comesFrom(t)),
      fact('Region', region(t.region)?.name ?? ''),
      t.mcp ? fact('MCP tools', `${n}, in ${branchList(t)}`) : t.builtin ? fact('Tools', `${n}, in ${branchList(t)}`) : fact('Skills', t.installed ? (t.off ? `${n}, the whole package turned off` : on === n ? `${n}, all on` : `${n}: ${on} on, ${n - on} turned off`) : `${n}, in ${branchList(t)}`),
      fact('State', t.installed ? 'Installed' : t.hasData ? 'Not installed. Its data from before is kept on this computer' : 'Not installed'),
      ...(t.facts ?? []).map(([label, value]) => fact(label, value)));
    if (!t.installed) {
      act.textContent = t.mcp || t.builtin ? `Install ${t.name}` : `Install ${plural(n, 'skill')}`;
      act.hidden = !t.canInstall;
      then.textContent = t.builtin ? `${t.then ?? ''}${t.hasData ? ' The data kept from before comes back as it was.' : ''}`.trim()
        : t.mcp ? `Adds ${t.name}’s MCP server to Claude Code, with its telemetry off. It brings tools, not skills.`
        : `Adds all of ${t.name} at once. Every skill starts on; turn off any you don’t want.`;
    } else if (t.builtin) {
      act.hidden = true;
      if (t.canUninstall) { alt.hidden = false; alt.textContent = 'Uninstall…'; }
      then.textContent = t.thenInstalled ?? `Part of Star Quest. Uninstall asks whether to keep or delete its data.`;
    } else if (t.mcp) {
      act.hidden = true;
      if (t.canUninstall) { alt.hidden = false; alt.textContent = 'Uninstall…'; }
      then.textContent = `An MCP server, not skills: Claude Code turns its tools on and off together. ${t.canUninstall ? 'Uninstall removes it, and I’ll list what goes first.' : ''}`;
    } else {
      act.hidden = !t.plugin;
      if (t.plugin) act.textContent = t.off ? 'Turn on package' : 'Turn off package';
      if (t.canUninstall) { alt.hidden = false; alt.textContent = 'Uninstall…'; }
      then.textContent = t.locked === 'builtin' ? 'It comes with Claude Code, so it can’t be uninstalled. Turn off a skill you don’t want.'
        : t.locked === 'synced' ? 'It’s synced from your claude.ai account, so it can’t be uninstalled here. Turn off a skill you don’t want.'
        : t.locked === 'own' ? 'These are your own files. I don’t delete them: turn off a skill you don’t want.'
        : t.locked === 'repo' ? `These live in the ${t.name} repo, for its own workers. I don’t delete them: turn off a skill you don’t want.`
        : t.plugin ? (t.off ? `Turned off: I leave all ${n} out of quests. It stays installed.` : `Claude Code turns a plugin’s skills off all together, not one by one. ${t.canUninstall ? `Uninstall removes all ${n}, and I’ll list them first.` : ''}`)
        : `Open a skill to turn it off. Uninstall removes all ${n} at once, and I’ll list them first.`;
    }
  } else {
    const p = t.pkg;
    facts.append(
      fact('Package', p.name, t.branch),
      // A builtin package's tools are Vega's own, on Star Quest's MCP server (server/money/tools.js); its skill is a skill
      ...(p.mcp ? [fact('Name in Claude Code', `mcp__${p.mcp}__${t.name}`)] : p.builtin && t.name.startsWith('money_') ? [fact('Name in Claude Code', `mcp__star-quest__${t.name}`)] : short(t.name) !== t.name ? [fact('Name in Claude Code', t.name)] : []),
      fact('Region', region(p.region)?.name ?? ''),
      fact('State', p.builtin ? (p.soon ?? (p.installed ? `Ready: mine while ${p.name} is installed` : `Comes with ${p.name} when you install it`)) : p.mcp ? `Part of ${p.name}’s MCP server` : t.on ? 'On: I can pick it for a quest' : p.off ? 'Off with its package: installed, left out of quests' : 'Turned off: installed, left out of quests'),
      ...(t.repo ? [fact('Where', `The ${t.repo} repo only`)] : []),
      ...(t.family ? [familyFact(t)] : []));
    if (p.builtin) {
      act.hidden = true;
      then.textContent = `Part of ${p.name}, for me only: workers never get it. It comes and goes with the package.`;
    } else if (p.mcp) {
      act.hidden = true;
      then.textContent = `A tool of ${p.name}’s MCP server, not a skill. Claude Code turns an MCP server’s tools on and off together: uninstall ${p.name} to remove them.`;
    } else if (p.plugin) {
      act.textContent = p.off ? 'Turn on package' : 'Turn off package';
      then.textContent = p.off ? `Turns all ${plural(p.skills.length, 'skill')} of ${p.name} back on.` : `Claude Code can’t turn off one skill of a plugin, so this turns off all ${plural(p.skills.length, 'skill')} of ${p.name}.`;
    } else {
      act.textContent = t.on ? 'Turn off' : 'Turn on';
      then.textContent = t.on ? 'I’ll leave it out of quests. It stays installed, so you can turn it on any time.' : 'I can pick it for the next quest again.';
    }
  }
  if (busy() && isPkg && job.pkg === t.id) { act.disabled = true; then.replaceChildren(el('i', null, job.step || 'Working…')); }
  else if (line) then.textContent = line;
  plate.toggleAttribute('aria-busy', busy());
  q('.gem.big').dataset.state = plate.dataset.state;
}

// ---------- Move to…: a skill into another family (skill-families.json's "skills"; POST /api/skills/move) ----------
// The family decides which quests get the skill in full (post_job's skills). The list is a popover over the plate: the
// families by sigil and name, the skill's own ticked, then New family…, which asks for a name. Enter opens it, the
// arrows walk it, Esc closes it (and only it).
const moveList = document.getElementById('move-list'), picks = moveList.querySelector('.move-picks');
const moveNew = moveList.querySelector('.move-new'), moveName = moveNew.querySelector('input');
const famOf = id => FAMILIES.find(f => f.id === id) ?? { id, name: id, sigil: 'scroll' };
const sigil = f => { const i = el('i', `i i-${f.sigil}`); i.ariaHidden = 'true'; return i; };
let moveBtn = null; // the open list's Move to… button
const moveOpen = () => moveList.matches(':popover-open');
function familyFact(t) {
  const d = el('div', 'fam'), v = el('dd'), f = famOf(t.family);
  const name = el('span', 'fam-name'); name.append(sigil(f), el('b', null, f.name));
  const b = el('button', 'btn plain move', 'Move to…');
  b.type = 'button'; b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-controls', 'move-list'); b.setAttribute('aria-expanded', 'false');
  b.setAttribute('aria-label', `Move ${short(t.name)} to another family`);
  // A click on the button while the list is open closes it: the list's light dismiss has already shut it by the click, so ask on pointerdown
  let wasOpen = false;
  b.addEventListener('pointerdown', () => { wasOpen = moveOpen(); });
  b.addEventListener('click', () => { const open = wasOpen || moveOpen(); wasOpen = false; if (open) closeMove(true); else openMove(b); });
  v.append(name, b);
  d.append(el('dt', null, 'Family'), v);
  return d;
}
function placeMove() { // over the button when there's room, else under it; inside the window at any width
  if (!moveBtn) return;
  const r = moveBtn.getBoundingClientRect(), w = moveList.offsetWidth, h = moveList.offsetHeight;
  moveList.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  moveList.style.top = `${r.top - h - 6 >= 8 ? r.top - h - 6 : Math.min(r.bottom + 6, innerHeight - h - 8)}px`;
}
const items = () => [...moveList.querySelectorAll('[role^="menuitem"]')];
function openMove(b) {
  const t = plateFor;
  if (!t?.family) return;
  moveBtn = b;
  picks.replaceChildren(...FAMILIES.map(f => {
    const it = el('button', 'pick');
    it.type = 'button'; it.role = 'menuitemradio'; it.dataset.family = f.id; it.tabIndex = -1;
    it.setAttribute('aria-checked', String(f.id === t.family));
    it.append(sigil(f), el('span', null, f.name));
    if (f.id === t.family) { const tick = el('i', 'i i-tick now'); tick.ariaHidden = 'true'; it.append(tick); }
    return it;
  }), Object.assign(el('button', 'pick add'), { type: 'button', role: 'menuitem', tabIndex: -1, textContent: 'New family…' }));
  moveNew.hidden = true; picks.hidden = false;
  moveList.showPopover();
  b.setAttribute('aria-expanded', 'true');
  placeMove();
  pickFocus(picks.querySelector('[aria-checked="true"]') ?? items()[0]);
}
const pickFocus = it => { it.focus({ preventScroll: true }); it.scrollIntoView({ block: 'nearest' }); }; // inside the list's own scroll, never the page's
function closeMove(refocus) {
  if (moveOpen()) moveList.hidePopover();
  const b = moveBtn;
  moveBtn = null;
  b?.setAttribute('aria-expanded', 'false');
  if (refocus && b?.isConnected) b.focus({ preventScroll: true });
  setTimeout(refresh); // a move another page made while the list was open
}
moveList.addEventListener('toggle', e => { if (e.newState === 'closed') { if (moveBtn) { moveBtn.setAttribute('aria-expanded', 'false'); moveBtn = null; } setTimeout(refresh); } }); // a click outside
moveList.addEventListener('focusout', () => setTimeout(() => { const a = document.activeElement; if (moveOpen() && a && a !== document.body && !moveList.contains(a)) closeMove(false); })); // Tab out of New family (a click outside is light dismiss's)
addEventListener('resize', placeMove);
async function move(body) {
  const t = plateFor;
  if (!t?.family) return;
  const was = t.family, key = t.key;
  closeMove(false);
  if (body.family === was) { fill(`Already in ${famOf(was).name}.`); facts.querySelector('.move')?.focus({ preventScroll: true }); return; } // nothing to write
  let line;
  try {
    apply(await api('/api/skills/move', { skill: t.name, ...body }));
    const s = plateFor;
    if (s?.key !== key) return; // the plate moved on while it saved: the star itself shows where it went
    const f = famOf(s.family);
    line = s.family === was ? `Already in ${f.name}.` : `Moved to ${f.name}.`;
    s.el.classList.remove('just'); void s.el.offsetWidth; s.el.classList.add('just');
  } catch (err) {
    if (plateFor?.key !== key) return; // closed or on another skill: say nothing there
    line = err.message;
  }
  fill(line);
  facts.querySelector('.move')?.focus({ preventScroll: true });
}
picks.addEventListener('click', e => {
  const it = e.target.closest('.pick');
  if (!it) return;
  if (it.classList.contains('add')) { // New family…: its name, then Add
    picks.hidden = true; moveNew.hidden = false; moveName.value = '';
    placeMove(); moveName.focus({ preventScroll: true });
    return;
  }
  move({ family: it.dataset.family });
});
moveNew.addEventListener('submit', e => {
  e.preventDefault();
  const name = moveName.value.replace(/\s+/g, ' ').trim();
  if (name) move({ newName: name });
});
moveNew.querySelector('[data-back]').addEventListener('click', () => { moveNew.hidden = true; picks.hidden = false; placeMove(); pickFocus(items().at(-1)); });
moveList.addEventListener('keydown', e => {
  if (!picks.hidden && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
    const all = items(), at = all.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
    e.preventDefault(); pickFocus(all[next]);
  } else if (e.key === 'Tab' && !picks.hidden) { e.preventDefault(); closeMove(true); } // a menu is one stop: Tab leaves it
});

function show(target, { focus = true, line } = {}) {
  if (plateFor?.el) plateFor.el.removeAttribute('aria-current');
  plateFor = target;
  target.el.setAttribute('aria-current', 'true');
  fill(line);
  if (!plate.matches(':popover-open')) plate.showPopover();
  if (focus) (!act.hidden && !act.disabled ? act : alt.hidden ? q('.skill-close') : alt).focus({ preventScroll: true });
  const u = new URLSearchParams();
  if (target.pkg) u.set('skill', target.name); else u.set('pkg', target.id);
  if (openPkg) u.set('open', openPkg.id);
  history.replaceState(null, '', `?${u}`);
  reveal(target);
}
function hide() {
  if (!plateFor) return;
  closeMove(false);
  const back = plateFor.el;
  back.removeAttribute('aria-current');
  plateFor = null;
  plate.hidePopover();
  place();
  back.focus({ preventScroll: true });
  history.replaceState(null, '', openPkg ? `?${new URLSearchParams({ open: openPkg.id })}` : location.pathname);
}
// Keep the star in view above the plate: on desktop the camera refits; on a phone the page scrolls.
function reveal(target) {
  if (!phone()) return place();
  place();
  requestAnimationFrame(() => {
    const n = target.node.to, y = stage.getBoundingClientRect().top + scrollY + n.y;
    const foot = innerHeight - plate.offsetHeight - 24;
    const sy = y - scrollY;
    if (sy > foot || sy < 70) scrollTo({ top: y - Math.min(foot - 40, innerHeight * .4), behavior: reduced() ? 'auto' : 'smooth' });
  });
}

function setOpen(p) {
  openPkg = p;
  paint();
  place();
}

// ---------- the server ----------
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Star-Quest': '1' }, body: JSON.stringify(body) } : {});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `The server said ${r.status}.`);
  return data;
}
// A fresh chart in: rebuild, keeping what's open and what the plate shows (by id), and the focus
function apply(data) {
  stale = false; // a fresh chart: nothing waiting
  const openId = openPkg?.id, plateKey = plateFor ? (plateFor.pkg ? plateFor.key : plateFor.id) : null;
  const focused = document.activeElement?.closest?.('.star');
  const focusKey = focused?.dataset.skill ?? focused?.dataset.pkg;
  model(data);
  build();
  openPkg = pkgs.get(openId)?.installed ? pkgs.get(openId) : null;
  const t = plateKey == null ? null : skills.get(plateKey) ?? pkgs.get(plateKey) ?? null;
  if (plateFor) plateFor = t && (!t.pkg || t.pkg.installed) ? t : null;
  if (plateFor) plateFor.el.setAttribute('aria-current', 'true');
  else if (plate.matches(':popover-open')) plate.hidePopover();
  paint();
  place();
  if (focusKey) (skills.get(focusKey) ?? pkgs.get(focusKey))?.el.focus({ preventScroll: true });
}
function failed(err) {
  const box = document.getElementById('sky-error');
  box.textContent = `Couldn’t read the skills: ${err.message}`;
  box.hidden = false;
  document.getElementById('tally').textContent = 'The chart didn’t load.';
}

// An install or uninstall runs on the server: its step on the plate until it ends, then the chart again
async function follow(id) {
  for (;;) {
    await new Promise(r => setTimeout(r, POLL_MS));
    let data;
    try { data = await api('/api/skills'); } catch { continue; }
    const j = data.job;
    if (j?.state === 'running') {
      job = j;
      if (plateFor === pkgs.get(id)) fill();
      continue;
    }
    apply(data);
    const p = pkgs.get(id);
    if (!p) return;
    if (j?.state === 'done' && j.action === 'install' && p.installed) { setOpen(p); show(p, { line: j.line }); }
    else show(p, { line: j?.error ?? j?.line });
    return;
  }
}

// ---------- clicks ----------
stage.addEventListener('click', e => {
  const b = e.target.closest('.star');
  if (!b) { if (plateFor) hide(); return; }
  if (b.dataset.pkg) {
    const p = pkgs.get(b.dataset.pkg);
    if (!p.installed) { if (plateFor === p) return hide(); return show(p); }
    if (openPkg === p) { setOpen(null); if (plateFor) hide(); return; } // a lit star toggles its constellation
    setOpen(p);
    show(p);
  } else {
    const s = skills.get(b.dataset.skill);
    if (plateFor === s) return hide();
    show(s);
  }
});
q('.skill-close').addEventListener('click', hide);
document.getElementById('whole').addEventListener('click', () => { const p = openPkg; setOpen(null); if (plateFor) hide(); p?.el.focus(); });

act.addEventListener('click', async () => {
  if (!plateFor || act.disabled) return;
  const t = plateFor;
  if (t.pkg || (t.plugin && t.installed)) { // a skill turned off or on, or a plugin package whole
    const p = t.pkg ?? t;
    act.disabled = true;
    try {
      apply(await api('/api/skills/toggle', p.plugin ? { pkg: p.id, on: p.off } : { skill: t.name, on: !t.on }));
      fill();
      const s = plateFor;
      if (s?.el) { s.el.classList.remove('just'); void s.el.offsetWidth; s.el.classList.add('just'); }
    } catch (err) { fill(err.message); }
    act.disabled = false;
    act.focus({ preventScroll: true });
    return;
  }
  if (busy()) return;
  // install a package: its steps on the plate, the star brightens, then it opens into its constellation
  try {
    const data = await api('/api/skills/install', { id: t.id });
    job = data.job?.state === 'running' ? data.job : null;
    paint(); fill();
    follow(t.id);
  } catch (err) { fill(err.message); }
});

alt.addEventListener('click', () => { // Uninstall…: list what goes, then confirm
  const p = plateFor;
  if (!p || p.pkg || !p.installed || !p.canUninstall || busy()) return;
  confirming = true;
  q('.skill-body').hidden = true;
  const c = q('.uninstall'); c.hidden = false;
  const ul = c.querySelector('.removes'), keep = c.querySelector('.keep-data');
  keep.hidden = !p.builtin;
  c.querySelector('[data-no]').textContent = p.builtin ? `Keep ${p.name}` : 'Keep it'; // "Keep it" would read as keeping the data
  if (p.builtin) { // Star Quest's own: what goes, then keep or delete its data (keep, unless you pick delete)
    c.querySelector('.uninstall-ask').textContent = `Uninstall ${p.name}? This removes:`;
    ul.classList.add('things');
    ul.replaceChildren(...(p.removes ?? []).map(r => el('li', null, r)));
    keep.querySelector('[value="keep"]').checked = true;
    keep.querySelector('[name="disconnect-plaid"]').checked = false; // unticked, every time the plate opens
    keep.querySelector('.plaid-too small').textContent = `${p.plaidBanks === 1 ? 'Your one Plaid bank is' : `All ${p.plaidBanks} Plaid banks are`} removed at Plaid (/item/remove) before the data is deleted, so Plaid stops billing.`;
    keepChoice();
  } else if (p.mcp) { // no skills to list: what its uninstall takes away
    c.querySelector('.uninstall-ask').textContent = `Uninstall ${p.name}? This removes, from this computer:`;
    ul.classList.add('things');
    ul.replaceChildren(...(p.removes ?? []).map(r => el('li', null, r)));
    c.querySelector('[data-yes]').textContent = `Uninstall ${p.name}`;
  } else {
    ul.classList.remove('things');
    c.querySelector('.uninstall-ask').textContent = `Uninstall ${p.name}? This removes all ${plural(p.skills.length, 'skill')} from this computer, including the ones turned off:`;
    ul.replaceChildren(...p.skills.map(s => el('li', s.on ? null : 'was-off', s.name)));
    c.querySelector('[data-yes]').textContent = `Uninstall all ${p.skills.length}`;
  }
  c.querySelector('[data-no]').focus({ preventScroll: true });
  place();
});
// Keep or delete a builtin package's data: the confirm button says which
const keepData = () => q('.keep-data [value="keep"]').checked;
// Deleting: "also disconnect my banks at Plaid", unticked, when Plaid banks are linked (Finnamon)
const disconnectPlaid = () => !keepData() && q('[name="disconnect-plaid"]').checked;
function keepChoice() {
  const p = plateFor;
  if (!p?.builtin) return;
  q('.plaid-too').hidden = keepData() || !(p.plaidBanks > 0);
  q('[data-yes]').textContent = keepData() ? `Uninstall ${p.name}` : disconnectPlaid() ? 'Disconnect, uninstall and delete' : 'Uninstall and delete the data';
}
q('.keep-data').addEventListener('change', keepChoice);
q('[data-no]').addEventListener('click', () => { fill(); place(); alt.focus({ preventScroll: true }); refresh(); });
q('[data-yes]').addEventListener('click', async () => {
  const p = plateFor;
  if (!p || busy()) return;
  try {
    const data = await api('/api/skills/uninstall', { id: p.id, ...(p.builtin ? { keepData: keepData(), ...(disconnectPlaid() ? { disconnectPlaid: true } : {}) } : {}) });
    job = data.job?.state === 'running' ? data.job : null;
    if (openPkg === p) openPkg = null;
    paint(); place();
    show(p);
    follow(p.id);
  } catch (err) { show(p, { line: err.message }); }
});

// ---------- keys: Tab walks the stars in order, arrows go to the nearest star that way, Enter opens, Esc steps back ----------
stage.addEventListener('keydown', e => {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const from = e.target.closest('.star');
  if (!dir || !from) return;
  const me = nodes.find(n => n.el === from);
  let best = null, score = Infinity;
  for (const n of nodes) {
    if (n === me || !n.el.classList.contains('star') || n.el.hidden || n.el.closest('[inert]') || n.cur.o < .5) continue;
    const dx = n.cur.x - me.cur.x, dy = n.cur.y - me.cur.y;
    const along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1] - dy * dir[0]);
    if (along <= 2) continue;
    const sc = along + across * 2.2;
    if (sc < score) { score = sc; best = n; }
  }
  if (!best) return;
  e.preventDefault();
  best.el.focus();
  if (phone()) best.el.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
});
// Esc steps back one thing at a time: the Move to… list, the confirm, then the plate, then the constellation. Only then does mock.js take it Home.
addEventListener('keydown', e => {
  if (e.key === 'Escape' && moveOpen()) { e.preventDefault(); e.stopImmediatePropagation(); closeMove(true); return; } // the list first, whatever has the focus
  if (e.key !== 'Escape' || (!plateFor && !openPkg) || e.target.closest?.('input:not([type="radio"])')) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (confirming) { q('[data-no]').click(); return; }
  if (plateFor) return hide();
  const p = openPkg; setOpen(null); p.el.focus({ preventScroll: true });
}, true);

// ---------- the starfield: drawn once per size, warm pinpricks, a few brighter ----------
const sky = document.getElementById('field');
function starfield() {
  const dpr = devicePixelRatio || 1, w = innerWidth, h = innerHeight;
  sky.width = w * dpr; sky.height = h * dpr;
  const g = sky.getContext('2d');
  g.scale(dpr, dpr);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const count = Math.round(w * h / 2600);
  for (let i = 0; i < count; i++) {
    const x = rnd() * w, y = rnd() * h, big = rnd() > .965, r = big ? .9 + rnd() * .7 : .3 + rnd() * .55;
    g.fillStyle = `rgb(242 236 228 / ${big ? .55 + rnd() * .3 : .12 + rnd() * .35})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
}

// ---------- start ----------
const settled = () => { size(); const b = booting; booting = true; place(); booting = b; };
size(); starfield();
let rz = 0;
addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { starfield(); settled(); }); });
document.fonts?.ready.then(settled);

api('/api/skills').then(data => {
  model(data);
  build();
  paint();
  size(); place();
  // Deep links: ?pkg=<id> (its plate), ?open=<id> (its constellation), ?skill=<name> (its plate), &confirm=1 (the uninstall list)
  const pre = pkgs.get(params.get('open'));
  if (pre?.installed) { openPkg = pre; paint(); place(); }
  const name = params.get('skill'), preSkill = name && [...skills.values()].find(s => s.name === name && s.pkg.installed && (!openPkg || s.pkg === openPkg));
  const prePkg = pkgs.get(params.get('pkg'));
  if (preSkill) { if (!openPkg) { openPkg = preSkill.pkg; paint(); } show(preSkill, { focus: false }); }
  else if (prePkg) { show(prePkg, { focus: false }); if (params.has('confirm')) alt.click(); }
  if (job) { paint(); if (plateFor === pkgs.get(job.pkg)) fill(); follow(job.pkg); } // one already running (another tab started it)
  document.body.dataset.ready = '';
  setTimeout(() => { booting = false; }, 50);
}, failed);
