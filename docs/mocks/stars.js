// Mock only. Skills as a star map: every package is a star. Installed ones are lit (citron), the rest are dim outlines.
// Click a dim star for its plate and Install: it lights up and opens into a constellation, its skills as small stars in clusters by branch.
// Click a lit star to open or close its constellation; click a skill for its plate (Turn off / Turn on). Uninstall is on the package's plate
// and lists every skill it removes before it does anything. Nothing persists: the state lives in this page.

const STAR = 'M12 1.5 14.6 9.4 22.5 12 14.6 14.6 12 22.5 9.4 14.6 1.5 12 9.4 9.4Z'; // a four-point star, the Skills icon filled

// The user's groups, as regions of the sky. at = centre, size = width and height, both as fractions of the map (desktop).
const REGIONS = [
  { id: 'dev', name: 'Software development', at: [.22, .47], size: [.38, .72] },
  { id: 'design', name: 'Design', at: [.555, .27], size: [.24, .40] },
  { id: 'mkt', name: 'Marketing', at: [.86, .34], size: [.24, .48] },
  { id: 'write', name: 'Writing and docs', at: [.51, .77], size: [.30, .36] },
  { id: 'video', name: 'Video', at: [.83, .78], size: [.28, .36] },
];

// [name, what it does, quests it was used in (if installed before today), turned off?]
const OFF = true;
const PKGS = [
  { id: 'gstack', name: 'gstack', src: 'github.com/garrytan/gstack', region: 'dev', at: [.16, .36], installed: false,
    good: 'Ship a PR, review the code, chase a bug to its cause, plan before anyone builds and keep a change safe.', branches: [
    ['Ship', [['ship', 'Runs the tests and a review, then opens the PR.', 31], ['review', 'Reviews the diff before it lands.', 18], ['land-and-deploy', 'Merges the PR and watches it reach production.', 4], ['document-release', 'Brings the docs up to date with what shipped.', 0, OFF], ['setup-deploy', 'Sets up how this project deploys, once.', 1], ['canary', 'Watches production for errors after a deploy.', 2]]],
    ['Debug and test', [['investigate', 'Finds the root cause before it fixes anything.', 9], ['qa', 'Clicks through the site and fixes what breaks.', 6], ['qa-only', 'Clicks through and reports what breaks, without fixing it.', 2], ['browse', 'Opens a page in a real browser, reads it, clicks through.', 14], ['setup-browser-cookies', 'Lets the browser sign in as you, from your own cookies.', 1], ['benchmark', 'Measures page speed before and after a change.', 0]]],
    ['Plan', [['office-hours', 'Asks the hard questions about an idea before anyone builds it.', 2], ['plan-ceo-review', 'Pushes a plan to think bigger, or to cut scope.', 0, OFF], ['plan-eng-review', 'Checks a plan’s architecture and tests before work starts.', 5], ['plan-design-review', 'Rates a plan’s design before it’s built.', 1], ['autoplan', 'Runs every plan review in one pass.', 3]]],
    ['Guard', [['cso', 'A security audit of the change.', 3], ['careful', 'Warns before a destructive command runs.', 4], ['freeze', 'Keeps a worker’s edits inside one folder.', 1], ['unfreeze', 'Lets the edits go anywhere again.', 1], ['guard', 'Careful and freeze at once.', 0]]],
    ['Design', [['design-review', 'Finds what looks off on a live page, then fixes it.', 4], ['design-consultation', 'Builds a design system from nothing.', 0], ['design-shotgun', 'Draws several design directions side by side.', 1]]],
    ['Reflect', [['retro', 'A look back at the week from the git history.', 1], ['codex', 'A second opinion on the change from another model.', 2], ['learn', 'Keeps what it learned about this project for next time.', 3], ['health', 'Checks the code’s health: types, lint, tests, dead code.', 1]]],
    ['Upkeep', [['gstack-upgrade', 'Brings gstack up to its latest version.', 0], ['context-save', 'Saves where the work is, to pick up later.', 2]]],
  ] },
  { id: 'cc', name: 'Claude Code', src: 'comes with Claude Code', region: 'dev', at: [.31, .63], installed: true, locked: 'builtin',
    good: 'The skills that come with Claude Code: review a change, run a task on a clock, set up a repo.', branches: [
    ['Review', [['code-review', 'Finds the bugs in the current change.', 11], ['security-review', 'Reviews the change for security holes.', 2], ['simplify', 'Cleans up the code it just wrote.', 6]]],
    ['Run', [['schedule', 'A quest that runs on a clock.', 3], ['loop', 'Repeats a task on an interval.', 0, OFF]]],
    ['Set up', [['init', 'Writes a CLAUDE.md for a repo.', 0], ['update-config', 'Changes Claude Code’s own settings.', 1], ['claude-api', 'The Claude API and its SDKs.', 2]]],
    ['Charts', [['dataviz', 'Charts that read as one set.', 0, OFF]]],
  ] },
  { id: 'imp', name: 'impeccable', src: 'github.com/pbakaus/impeccable', region: 'design', at: [.555, .25], installed: true,
    good: 'A design pass against your house style, and the small fixes that make a page feel finished.', branches: [
    ['Review', [['impeccable', 'A design pass against the house style.', 7], ['audit', 'Checks a page for accessibility, speed and layout faults.', 3], ['critique', 'Says what works and what doesn’t, as a designer would.', 2]]],
    ['Refine', [['polish', 'The last pass before shipping: spacing, alignment, states.', 5], ['distill', 'Strips a page down to what it needs.', 1], ['clarify', 'Rewrites labels and messages so they read plainly.', 2]]],
    ['Tune', [['typeset', 'Fixes the type: sizes, weights, rhythm.', 2], ['colorize', 'Adds colour, with a reason, to a page that’s too grey.', 0], ['animate', 'Adds motion that means something.', 1], ['bolder', 'Turns up a design that plays it too safe.', 0, OFF], ['quieter', 'Calms a design that shouts.', 1]]],
  ] },
  { id: 'mkt', name: 'marketingskills', src: 'github.com/coreyhaines31/marketingskills', region: 'mkt', at: [.855, .32], installed: true,
    good: 'Write the copy, get found in search, turn visitors into sign-ups and plan the launch.', branches: [
    ['Copy', [['copywriting', 'Page copy in your voice.', 9], ['copy-editing', 'Tightens copy you already have.', 4], ['email-sequence', 'A run of emails for new sign-ups.', 0, OFF], ['social-content', 'Posts for X, LinkedIn and the rest.', 2]]],
    ['Search', [['seo-audit', 'What stops a page from being found.', 3], ['programmatic-seo', 'Many pages from one template and a table of data.', 0], ['schema-markup', 'Structured data that search engines read.', 1]]],
    ['Convert', [['page-cro', 'Why a page doesn’t convert, and what to change.', 2], ['signup-flow-cro', 'Fewer drop-offs between the visit and the account.', 1], ['ab-test-setup', 'Plans a test, and what result would settle it.', 0]]],
    ['Launch', [['launch-strategy', 'A launch plan with dates.', 1], ['pricing-strategy', 'Tiers, and what goes in each.', 1], ['paid-ads', 'Campaigns on Google, Meta and LinkedIn.', 0, OFF], ['referral-program', 'A referral loop and what it pays.', 0]]],
    ['Research', [['competitor-alternatives', 'You against each rival, page by page.', 1], ['analytics-tracking', 'Tracking that answers the questions you actually ask.', 0]]],
  ] },
  { id: 'anth', name: 'Anthropic skills', src: 'github.com/anthropics/skills', region: 'write', at: [.44, .73], installed: true,
    good: 'Documents, decks and sheets that open in Office, pages with a point of view, and a way to make new skills.', branches: [
    ['Documents', [['docx', 'Writes and edits Word documents.', 2], ['pdf', 'Reads a PDF, fills in a form.', 5], ['pptx', 'Builds a slide deck.', 1], ['xlsx', 'Builds a spreadsheet with working formulas.', 3]]],
    ['Write with you', [['doc-coauthoring', 'Drafts a doc with you, a section at a time.', 1], ['internal-comms', 'Status updates and announcements in your house style.', 0, OFF]]],
    ['Design', [['frontend-design', 'Pages with a point of view, not the stock look.', 3], ['canvas-design', 'Posters and art, as PNG or PDF.', 0], ['brand-guidelines', 'Applies a brand’s colours and type.', 0], ['theme-factory', 'One theme across slides, docs and pages.', 0]]],
    ['Build', [['skill-creator', 'Writes a new skill and tests that it triggers.', 1], ['mcp-builder', 'Builds an MCP server for an API.', 0]]],
  ] },
  { id: 'own', name: 'Your own', src: '~/.claude/skills', region: 'write', at: [.585, .86], installed: true, locked: 'own',
    good: 'Skills you wrote yourself. They live in your own folder.', branches: [
    ['Writing', [['release-notes', 'Writes release notes from merged PRs.', 0], ['proofread', 'Proofreads a page for typos and tone.', 0], ['meeting-notes', 'Turns a call transcript into notes and actions.', 0, OFF]]],
    ['Research', [['csv-data-summarizer', 'Sums up a CSV in a few lines.', 1], ['deep-research', 'A sourced answer to a hard question.', 2]]],
  ] },
  { id: 'hf', name: 'HyperFrames', src: 'github.com/heygen-com/hyperframes', region: 'video', at: [.765, .75], installed: false,
    good: 'Write a video as a web page, animate it, and render it to a file.', branches: [
    ['Make', [['hyperframes', 'Writes a video as an HTML page.', 0], ['website-to-hyperframes', 'Turns a website into a launch video.', 0]]],
    ['Animate', [['gsap', 'Timeline animation for a scene.', 0], ['hyperframes-registry', 'Ready-made blocks and transitions for a scene.', 0]]],
    ['Render', [['hyperframes-cli', 'Renders the page to a video file.', 0]]],
  ] },
  { id: 'rem', name: 'Remotion', src: 'github.com/remotion-dev/skills', region: 'video', at: [.905, .86], installed: false,
    good: 'Video in React, the Remotion way.', branches: [
    ['React video', [['remotion-best-practices', 'Writes and renders a video as React components.', 0]]],
  ] },
];

// A mock page can add to the chart before it is drawn (money-v2-skills.html adds a Money region and the Finance package)
window.mockPatch?.(REGIONS, PKGS);

// ---------- state ----------
const params = new URLSearchParams(location.search);
for (const id of (params.get('installed') ?? '').split(',')) { const p = PKGS.find(p => p.id === id); if (p) p.installed = true; }
const pkgs = new Map(), skills = new Map();
let order = 0;
for (const p of PKGS) {
  p.skills = [];
  p.atLoad = p.installed; // use counts only mean something for a package that was here before today
  p.branches.forEach(([branch, list], bi) => list.forEach(([name, what, used, off], i) => {
    const s = { name, what, used, on: !off, pkg: p, branch, bi, i, n: order++ };
    p.skills.push(s); skills.set(name, s);
  }));
  pkgs.set(p.id, p);
}
const region = id => REGIONS.find(r => r.id === id);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const onCount = p => p.skills.filter(s => s.on).length;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => innerWidth <= 760;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const glyph = cls => { const s = svgEl('svg', { class: `glyph ${cls ?? ''}`, viewBox: '0 0 24 24', 'aria-hidden': 'true' }); s.append(svgEl('path', { d: STAR })); return s; };

let openPkg = null;   // the package whose constellation is out
let plateFor = null;  // what the plate shows: a package or a skill
let confirming = false, busy = false;

// ---------- draw ----------
const stage = document.getElementById('sky');
const lines = svgEl('svg', { class: 'lines', 'aria-hidden': 'true' });
stage.replaceChildren(lines, document.getElementById('whole'), document.getElementById('sky-hint'));
const nodes = []; // everything that moves: {el, cur:{x,y,o,z}, from, to, delay}
const node = (elm, extra = {}) => { const n = { el: elm, cur: { x: 0, y: 0, o: 0, z: 1 }, from: null, to: { x: 0, y: 0, o: 0, z: 1 }, delay: 0, ...extra }; nodes.push(n); return n; };

for (const r of REGIONS) {
  const neb = el('div', 'nebula'); neb.dataset.region = r.id; neb.ariaHidden = 'true';
  const lab = el('p', 'region', r.name); lab.ariaHidden = 'true'; // the stars say their region in their own labels
  stage.append(neb, lab);
  r.neb = node(neb); r.lab = node(lab);
}
for (const p of PKGS) {
  const grp = el('div', 'system'); grp.dataset.pkg = p.id;
  const b = el('button', 'star pkg');
  b.type = 'button'; b.dataset.pkg = p.id;
  b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-controls', 'plate');
  const lbl = el('span', 'lbl'); lbl.append(el('b', null, p.name), el('span', 'sub'));
  b.append(el('span', 'halo'), glyph(), lbl);
  const cons = el('div', 'constellation'); cons.role = 'group'; cons.setAttribute('aria-label', `${p.name}: its skills`);
  for (const [branch] of p.branches) {
    const h = el('p', 'bname', branch); h.ariaHidden = 'true';
    cons.append(h);
    (p.heads ??= []).push(node(h));
  }
  for (const s of p.skills) {
    const sb = el('button', 'star skill');
    sb.type = 'button'; sb.dataset.skill = s.name; sb.title = s.what;
    sb.setAttribute('aria-haspopup', 'dialog'); sb.setAttribute('aria-controls', 'plate');
    const nm = el('span', 'lbl', s.name); nm.append(el('span', 'off', 'off'));
    sb.append(glyph(), nm, el('span', 'vh st'));
    cons.append(sb);
    s.node = node(sb); s.el = sb;
    s.line = svgEl('line'); lines.append(s.line); // from the star before it (or the package) to this one
  }
  grp.append(b, cons);
  stage.append(grp);
  p.el = b; p.node = node(b); p.cons = cons;
}

function paint() {
  for (const p of PKGS) {
    const on = onCount(p), n = p.skills.length;
    p.el.dataset.state = p.installed ? 'installed' : 'not';
    p.el.toggleAttribute('aria-expanded', false);
    if (p.installed) p.el.setAttribute('aria-expanded', String(openPkg === p));
    const more = p.installed ? (on < n ? `${n - on} off` : '') : 'not installed';
    p.el.querySelector('.sub').replaceChildren(plural(n, 'skill'), ...(more ? [el('span', 'tail', more)] : []));
    p.el.setAttribute('aria-label', `${p.name}, ${p.installed ? `installed, ${plural(n, 'skill')}, ${on} on` : `not installed, ${plural(n, 'skill')}`}, ${region(p.region).name}`);
    for (const s of p.skills) {
      s.el.dataset.state = s.on ? 'on' : 'off';
      s.el.querySelector('.st').textContent = s.on ? `, on, ${s.branch}` : `, turned off, ${s.branch}`;
    }
  }
  const inst = PKGS.filter(p => p.installed), all = inst.flatMap(p => p.skills);
  document.getElementById('tally').textContent = `${plural(PKGS.length, 'package')}, ${inst.length} installed: ${all.filter(s => s.on).length} skills on, ${all.filter(s => !s.on).length} turned off.`;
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
  return 40 + 78 + (Math.max(...p.branches.map(b => b[1].length)) - 1) * 33 + 34 + 22;
}

const under = (dx, dy) => dy > 0 && Math.abs(dx) < 190 ? 40 : 0; // a cluster right under the package starts below its name, whatever the fit
function layoutDesktop() {
  const avail = openPkg || plateFor ? plateTop() : H;
  const Z = openPkg ? 3.2 : 1;
  const P0 = openPkg ? [openPkg.at[0] * W, openPkg.at[1] * H] : [W / 2, H / 2];
  const C = openPkg ? [W / 2, Math.max(extent(openPkg) * .55 + 20, avail / 2)] : [W / 2, H / 2];
  const cam = ([x, y]) => [C[0] + (x - P0[0]) * Z, C[1] + (y - P0[1]) * Z];
  for (const r of REGIONS) {
    const [x, y] = cam([r.at[0] * W, r.at[1] * H]);
    r.neb.to = { x, y, o: openPkg ? 0 : 1, z: Z, w: r.size[0] * W, h: r.size[1] * H };
    const [lx, ly] = cam([(r.at[0] - r.size[0] / 2) * W + 22, (r.at[1] - r.size[1] / 2) * H + 18]);
    r.lab.to = { x: lx, y: ly, o: openPkg ? 0 : 1 };
  }
  for (const p of PKGS) {
    const [x, y] = cam([p.at[0] * W, p.at[1] * H]);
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
    r.lab.to = { x: 16, y, o: 1 }; y += 44;
    let row = [];
    const flush = () => { // closed packages sit two to a row
      if (!row.length) return;
      y += 22;
      row.forEach((p, j) => { p.node.to = { x: row.length === 1 ? W * .32 : W * (j ? .72 : .28), y, o: 1 }; p.el.classList.remove('aside'); hideIn(p); });
      y += 86; row = [];
    };
    for (const p of PKGS.filter(p => p.region === r.id)) {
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
    y += 16;
    r.neb.to = { x: W / 2, y: (top + y) / 2, o: 1, z: 1, w: W * 1.2, h: y - top + 40 };
  }
  H = y + 120; // room for the plate to sit under the last star
  stage.style.height = `${H}px`;
}

// ---------- motion: every node glides from where it is to where it goes ----------
let raf = 0, t0 = 0, booting = true; // nothing glides until the page has settled
const ease = t => 1 - Math.pow(1 - t, 4); // close to the house curve, cubic-bezier(.16, 1, .3, 1)
function place() {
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

function fact(label, value, extra) {
  const d = el('div'), v = el('dd', null, value);
  if (extra) v.append(el('span', null, extra));
  d.append(el('dt', null, label), v);
  return d;
}
function fill(line) {
  const t = plateFor, isPkg = !t.pkg;
  plate.dataset.kind = isPkg ? 'pkg' : 'skill';
  plate.dataset.state = isPkg ? (t.installed ? 'installed' : 'not') : (t.on ? 'on' : 'off');
  q('#plate-name').textContent = t.name;
  q('.skill-what').textContent = isPkg ? t.good : t.what;
  q('.uninstall').hidden = true; q('.skill-body').hidden = false;
  confirming = false;
  facts.replaceChildren();
  alt.hidden = true;
  if (isPkg) {
    const n = t.skills.length, on = onCount(t);
    facts.append(
      fact('Comes from', t.locked === 'builtin' ? 'Claude Code' : t.locked === 'own' ? 'Your own folder' : t.src.split('/').pop(), t.src),
      fact('Region', region(t.region).name),
      fact('Skills', t.installed ? (on === n ? `${n}, all on` : `${n}: ${on} on, ${n - on} turned off`) : `${n}, in ${plural(t.branches.length, 'branch').replace('branchs', 'branches')}: ${t.branches.map(b => b[0]).join(', ')}`),
      fact('State', t.installed ? 'Installed' : 'Not installed'));
    for (const [label, value, extra] of t.facts ?? []) facts.append(fact(label, value, extra));
    if (!t.installed) {
      act.hidden = false; act.textContent = `Install ${plural(n, 'skill')}`;
      then.textContent = t.then ?? `Adds all of ${t.name} at once. Every skill starts on; turn off any you don’t want.`;
    } else {
      act.hidden = true;
      if (!t.locked) { alt.hidden = false; alt.textContent = 'Uninstall…'; }
      then.textContent = t.locked === 'builtin' ? 'It comes with Claude Code, so it can’t be uninstalled. Turn off a skill you don’t want.'
        : t.locked === 'own' ? 'These are your own files. I don’t delete them: turn off a skill you don’t want.'
        : t.thenInstalled ?? `Open a skill to turn it off. Uninstall removes all ${n} at once, and I’ll list them first.`;
    }
  } else {
    const p = t.pkg;
    facts.append(
      fact('Package', p.name, t.branch),
      fact('Region', region(p.region).name),
      fact('State', t.on ? 'On: I can pick it for a quest' : 'Turned off: installed, left out of quests'),
      fact('Used', !p.atLoad ? 'Not in a quest yet' : t.used ? `In ${plural(t.used, 'quest')} this month` : 'Not this month'));
    act.hidden = false; act.textContent = t.on ? 'Turn off' : 'Turn on';
    then.textContent = t.on ? 'I’ll leave it out of quests. It stays installed, so you can turn it on any time.' : 'I can pick it for the next quest again.';
  }
  if (line) then.textContent = line;
  q('.gem.big').dataset.state = plate.dataset.state;
}

function show(target, { focus = true, line } = {}) {
  if (plateFor?.el) plateFor.el.removeAttribute('aria-current');
  plateFor = target;
  target.el.setAttribute('aria-current', 'true');
  fill(line);
  if (!plate.matches(':popover-open')) plate.showPopover();
  if (focus) (act.hidden ? (alt.hidden ? q('.skill-close') : alt) : act).focus({ preventScroll: true });
  history.replaceState(null, '', `?${target.pkg ? 'skill' : 'pkg'}=${target.pkg ? target.name : target.id}${openPkg ? `&open=${openPkg.id}` : ''}`);
  reveal(target);
}
function hide() {
  if (!plateFor) return;
  const back = plateFor.el;
  back.removeAttribute('aria-current');
  plateFor = null;
  plate.hidePopover();
  place();
  back.focus({ preventScroll: true });
  history.replaceState(null, '', openPkg ? `?open=${openPkg.id}` : location.pathname);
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

// ---------- clicks ----------
stage.addEventListener('click', e => {
  const b = e.target.closest('.star');
  if (!b) { if (plateFor) hide(); return; }
  if (busy) return;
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

act.addEventListener('click', () => {
  if (busy || !plateFor) return;
  const t = plateFor;
  if (t.pkg) { // a skill: turn off or on
    t.on = !t.on;
    paint(); fill(); draw();
    t.el.classList.remove('just'); void t.el.offsetWidth; t.el.classList.add('just');
    return;
  }
  // install a package: a short status in the plate, the star brightens, then it opens into its constellation
  busy = true; plate.setAttribute('aria-busy', 'true');
  t.el.dataset.state = 'installing';
  then.innerHTML = '';
  then.append(el('i', null, `Installing ${t.name} from ${t.src}…`));
  setTimeout(() => {
    t.installed = true;
    t.skills.forEach(s => s.on = true);
    busy = false; plate.removeAttribute('aria-busy');
    setOpen(t);
    show(t, { line: `Installed: all ${plural(t.skills.length, 'skill')}, on. I can use them from the next quest.` });
  }, 1100);
});

alt.addEventListener('click', () => { // Uninstall…: list what goes, then confirm
  const p = plateFor;
  if (!p || p.pkg || !p.installed || p.locked) return;
  confirming = true;
  q('.skill-body').hidden = true;
  const c = q('.uninstall'); c.hidden = false;
  c.querySelector('.uninstall-ask').textContent = `Uninstall ${p.name}? This removes all ${plural(p.skills.length, 'skill')} from this computer, including the ones turned off:`;
  const ul = c.querySelector('.removes'); ul.replaceChildren(...p.skills.map(s => el('li', s.on ? null : 'was-off', s.name)));
  c.querySelector('[data-yes]').textContent = `Uninstall all ${p.skills.length}`;
  c.querySelector('[data-no]').focus({ preventScroll: true });
  place();
});
q('[data-no]').addEventListener('click', () => { fill(); place(); alt.focus({ preventScroll: true }); });
q('[data-yes]').addEventListener('click', () => {
  const p = plateFor;
  p.installed = false;
  p.atLoad = false;
  if (openPkg === p) openPkg = null;
  paint();
  show(p, { line: `Uninstalled: its ${plural(p.skills.length, 'skill')} are gone. Install it again any time.` });
});

// ---------- keys: Tab walks the stars in order, arrows go to the nearest star that way, Enter opens, Esc steps back ----------
stage.addEventListener('keydown', e => {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const from = e.target.closest('.star');
  if (!dir || !from) return;
  const at = n => n.cur;
  const me = nodes.find(n => n.el === from);
  let best = null, score = Infinity;
  for (const n of nodes) {
    if (n === me || !n.el.classList.contains('star') || n.el.hidden || n.el.closest('[inert]') || n.cur.o < .5) continue;
    const dx = at(n).x - at(me).x, dy = at(n).y - at(me).y;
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
// Esc steps back one thing at a time: the confirm, then the plate, then the constellation. Only then does mock.js take it Home.
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || (!plateFor && !openPkg) || e.target.closest?.('input')) return;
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
paint();
size(); starfield(); place();
let rz = 0;
addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { size(); starfield(); const b = booting; booting = true; place(); booting = b; }); });
document.fonts?.ready.then(() => { size(); const b = booting; booting = true; place(); booting = b; });

// Deep links for the screenshots: ?pkg=gstack (its plate), ?open=gstack (its constellation), ?skill=ship, &confirm=1
const pre = pkgs.get(params.get('open'));
if (pre?.installed) { openPkg = pre; paint(); place(); }
const preSkill = skills.get(params.get('skill')), prePkg = pkgs.get(params.get('pkg'));
if (preSkill && preSkill.pkg.installed) { if (!openPkg) { openPkg = preSkill.pkg; paint(); } show(preSkill, { focus: false }); }
else if (prePkg) { show(prePkg, { focus: false }); if (params.has('confirm')) alt.click(); }
setTimeout(() => { booting = false; }, 50);
