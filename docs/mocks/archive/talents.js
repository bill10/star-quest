// Mock only. The talent board: skills grouped by what they're for, each group a tree of branches.
// A skill is learned (installed and on), dormant (installed, turned off) or available (not installed).
// Clicking one opens its plate at the foot of the screen; Install, Turn off and Turn on flip it here and nowhere else.

const SRC = {
  gstack: ['gstack', 'github.com/garrytan/gstack'],
  mkt: ['marketingskills', 'github.com/coreyhaines31/marketingskills'],
  hf: ['HyperFrames', 'github.com/heygen-com/hyperframes'],
  remotion: ['Remotion', 'github.com/remotion-dev/skills'],
  anth: ['Anthropic skills', 'github.com/anthropics/skills'],
  imp: ['impeccable', 'github.com/pbakaus/impeccable'],
  cc: ['Claude Code', 'comes with it'],
  own: ['Your own', '~/.claude/skills'],
};
const L = 'learned', D = 'dormant', A = 'available';
// [name, state, what it does, source, times used this week]
const GROUPS = [
  { id: 'dev', name: 'Software development', icon: 'gear', about: 'Ship a PR, review code, chase a bug to its cause and keep a change safe.', branches: [
    ['Ship', [['ship', L, 'Runs the tests and a review, then opens the PR.', 'gstack', 31], ['review', L, 'Reviews the diff before it lands.', 'gstack', 18], ['land-and-deploy', A, 'Merges the PR and watches it reach production.', 'gstack'], ['document-release', D, 'Brings the docs up to date with what shipped.', 'gstack', 0]]],
    ['Debug and test', [['investigate', L, 'Finds the root cause before it fixes anything.', 'gstack', 9], ['qa', L, 'Clicks through the site and fixes what breaks.', 'gstack', 6], ['browse', L, 'Opens a page in a real browser, reads it, clicks through.', 'gstack', 14], ['benchmark', A, 'Measures page speed before and after a change.', 'gstack']]],
    ['Plan', [['office-hours', L, 'Asks the hard questions about an idea before anyone builds it.', 'gstack', 2], ['plan-eng-review', L, 'Checks a plan’s architecture and tests before work starts.', 'gstack', 5], ['plan-ceo-review', D, 'Pushes a plan to think bigger, or to cut scope.', 'gstack', 0], ['autoplan', A, 'Runs every plan review in one pass.', 'gstack']]],
    ['Guard', [['cso', L, 'A security audit of the change.', 'gstack', 3], ['careful', L, 'Warns before a destructive command runs.', 'gstack', 4], ['freeze', A, 'Keeps a worker’s edits inside one folder.', 'gstack'], ['canary', A, 'Watches production for errors after a deploy.', 'gstack']]],
  ] },
  { id: 'video', name: 'Video', icon: 'film', about: 'Make, animate and render video from a web page.', branches: [
    ['Make', [['hyperframes', L, 'Writes a video as an HTML page.', 'hf', 1], ['website-to-hyperframes', A, 'Turns a website into a launch video.', 'hf']]],
    ['Animate', [['gsap', A, 'Timeline animation for a scene.', 'hf'], ['hyperframes-registry', A, 'Adds ready-made blocks and transitions to a scene.', 'hf']]],
    ['Render', [['hyperframes-cli', L, 'Renders the page to a video file.', 'hf', 1], ['remotion-best-practices', A, 'Video in React, the Remotion way.', 'remotion']]],
  ] },
  { id: 'design', name: 'Design', icon: 'eye', about: 'See what looks off, design a page from scratch and keep a brand consistent.', branches: [
    ['Review', [['design-review', L, 'Finds what looks off on a live page, then fixes it.', 'gstack', 4], ['impeccable', L, 'A design pass against the house style.', 'imp', 7], ['plan-design-review', D, 'Rates a plan’s design before it’s built.', 'gstack', 0]]],
    ['Make', [['frontend-design', L, 'Pages with a point of view, not the stock look.', 'anth', 3], ['design-consultation', A, 'Builds a design system from nothing.', 'gstack'], ['canvas-design', A, 'Posters and art, as PNG or PDF.', 'anth']]],
    ['Brand', [['brand-guidelines', A, 'Applies a brand’s colours and type.', 'anth'], ['theme-factory', A, 'One theme across slides, docs and pages.', 'anth']]],
  ] },
  { id: 'mkt', name: 'Marketing', icon: 'megaphone', about: 'Write copy, get found in search, turn visitors into sign-ups and plan a launch.', branches: [
    ['Copy', [['copywriting', L, 'Page copy in your voice.', 'mkt', 3], ['copy-editing', L, 'Tightens copy you already have.', 'mkt', 1], ['email-sequence', D, 'A run of emails for new sign-ups.', 'mkt', 0], ['social-content', A, 'Posts for X, LinkedIn and the rest.', 'mkt']]],
    ['Search', [['seo-audit', L, 'What stops a page from being found.', 'mkt', 2], ['programmatic-seo', A, 'Many pages from one template and a table of data.', 'mkt'], ['schema-markup', A, 'Structured data that search engines read.', 'mkt']]],
    ['Convert', [['page-cro', L, 'Why a page doesn’t convert, and what to change.', 'mkt', 1], ['signup-flow-cro', A, 'Fewer drop-offs between the visit and the account.', 'mkt'], ['ab-test-setup', A, 'Plans a test, and what result would settle it.', 'mkt']]],
    ['Launch', [['launch-strategy', L, 'A launch plan with dates.', 'mkt', 0], ['pricing-strategy', L, 'Tiers, and what goes in each.', 'mkt', 0], ['paid-ads', A, 'Campaigns on Google, Meta and LinkedIn.', 'mkt'], ['referral-program', A, 'A referral loop and what it pays.', 'mkt']]],
  ] },
  { id: 'write', name: 'Writing and docs', icon: 'edit', about: 'Write and edit documents, decks, résumés and letters.', branches: [
    ['Documents', [['docx', L, 'Writes and edits Word documents.', 'anth', 2], ['pdf', L, 'Reads a PDF, fills in a form.', 'anth', 5], ['pptx', L, 'Builds a slide deck.', 'anth', 1], ['doc-coauthoring', A, 'Drafts a doc with you, a section at a time.', 'anth']]],
    ['Career', [['resume-tailor', L, 'Fits your résumé to one job.', 'own', 0], ['cover-letter-generator', L, 'A cover letter for that job.', 'own', 0], ['interview-prep-generator', D, 'Questions to practise before an interview.', 'own', 0]]],
    ['In house', [['internal-comms', A, 'Status updates and announcements in your house style.', 'anth']]],
  ] },
  { id: 'data', name: 'Research and data', icon: 'search', about: 'Answer a hard question with sources, and turn data into sheets and charts.', branches: [
    ['Research', [['deep-research', L, 'A sourced answer to a hard question.', 'anth', 2], ['competitor-alternatives', A, 'You against each rival, page by page.', 'mkt']]],
    ['Data', [['xlsx', L, 'Builds a spreadsheet with working formulas.', 'anth', 3], ['csv-data-summarizer', L, 'Sums up a CSV in a few lines.', 'own', 1], ['dataviz', D, 'Charts that read as one set.', 'cc', 0]]],
    ['Measure', [['retro', L, 'A look back at the week from the git history.', 'gstack', 1], ['analytics-tracking', A, 'Tracking that answers the questions you actually ask.', 'mkt']]],
  ] },
  { id: 'core', name: 'Built-in', icon: 'term', about: 'Comes with Claude Code. These can be turned off, not removed.', branches: [
    ['Review', [['code-review', L, 'Finds the bugs in the current change.', 'cc', 11], ['security-review', L, 'Reviews the change for security holes.', 'cc', 2], ['simplify', L, 'Cleans up the code it just wrote.', 'cc', 6]]],
    ['Run', [['schedule', L, 'A quest that runs on a clock.', 'cc', 3], ['loop', D, 'Repeats a task on an interval.', 'cc', 0]]],
    ['Set up', [['init', L, 'Writes a CLAUDE.md for a repo.', 'cc', 0], ['update-config', L, 'Changes Claude Code’s own settings.', 'cc', 1], ['claude-api', L, 'The Claude API and its SDKs.', 'cc', 2]]],
  ] },
];
const WIDE = new Set(['dev', 'mkt', 'core']); // four branches take the whole width; so does Built-in, the last sheet, rather than sit beside a gap

const skills = new Map();
for (const g of GROUPS) for (const [branch, list] of g.branches) for (const [name, state, what, src, used] of list) skills.set(name, { name, state, what, src, used, group: g, branch });

const STATE_WORD = { learned: 'Learned', dormant: 'Turned off', available: 'Not learned' };
const STATE_LONG = { learned: 'Learned: installed and on', dormant: 'Turned off: installed, left out of quests', available: 'Not learned: not installed' };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const breakable = name => name.replace(/-/g, '-​'); // a long name wraps after a hyphen, never mid-word

// ---------- draw the board ----------
const board = document.getElementById('board');
board.replaceChildren();
for (const g of GROUPS) {
  const sheet = el('section', `leaf tree${WIDE.has(g.id) ? ' wide' : ''}`);
  sheet.id = `g-${g.id}`;
  sheet.setAttribute('aria-labelledby', `h-${g.id}`);
  const head = el('header', 'tree-head');
  const sigil = el('span', 'sigil'); sigil.append(el('i', `i i-${g.icon}`));
  const h = el('h2', null, g.name); h.id = `h-${g.id}`;
  const count = el('p', 'tree-count');
  const pips = el('span', 'pips'); pips.ariaHidden = 'true';
  head.append(sigil, h, count, pips, el('p', 'tree-about', g.about));
  const branches = el('div', 'branches');
  for (const [branch, list] of g.branches) {
    const b = el('div', 'branch');
    b.append(el('h3', null, branch));
    const ul = el('ul');
    for (const [name] of list) {
      const s = skills.get(name);
      const li = el('li');
      const btn = el('button', 'node');
      btn.type = 'button';
      btn.dataset.skill = name;
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-controls', 'skill');
      const gem = el('span', 'gem'); gem.append(el('i', 'i'));
      const nm = el('span', 'nm', breakable(name));
      nm.append(el('span', 'off', 'off'));
      btn.append(gem, nm, el('span', 'vh st'));
      btn.title = s.what;
      li.append(btn);
      ul.append(li);
      s.node = btn;
      s.pip = el('i'); pips.append(s.pip);
    }
    b.append(ul);
    branches.append(b);
  }
  sheet.append(head, branches);
  g.count = count;
  board.append(sheet);
}

function paint(s) {
  const n = s.node;
  n.dataset.state = s.state;
  n.closest('li').dataset.state = s.state;
  n.querySelector('.gem .i').className = `i i-${s.state === 'available' ? 'lock' : s.group.icon}`;
  n.querySelector('.st').textContent = `, ${STATE_WORD[s.state].toLowerCase()}`;
  s.pip.dataset.state = s.state;
}
function tally() {
  const all = [...skills.values()], by = st => all.filter(s => s.state === st).length;
  for (const g of GROUPS) {
    const mine = all.filter(s => s.group === g), on = mine.filter(s => s.state === 'learned').length, off = mine.filter(s => s.state === 'dormant').length;
    g.count.innerHTML = `<b>${on}/${mine.length}</b> learned${off ? ` · ${off} off` : ''}`;
  }
  document.querySelectorAll('[data-count]').forEach(c => c.textContent = by(c.dataset.count));
  document.getElementById('tally').textContent = `${GROUPS.length} groups, ${all.length} skills: ${by('learned')} learned, ${by('dormant')} turned off, ${by('available')} still to learn.`;
}
skills.forEach(paint);
tally();

// ---------- the skill's plate ----------
const plate = document.getElementById('skill');
const act = plate.querySelector('[data-act]'), then = plate.querySelector('.skill-then');
let open = null, busy = false;
const ACT = {
  learned: ['Turn off', s => `I'll leave it out of quests from now on. It stays installed, so you can turn it on any time.`, 'dormant'],
  dormant: ['Turn on', s => `I can put it on the next quest again.`, 'learned'],
  available: ['Install', s => `Adds it from ${SRC[s.src][0]}. I can use it from the next quest.`, 'learned'],
};

function fill(s) {
  plate.dataset.state = s.state;
  plate.querySelector('#skill-name').textContent = s.name;
  plate.querySelector('.gem.big').dataset.state = s.state;
  plate.querySelector('.gem.big .i').className = `i i-${s.state === 'available' ? 'lock' : s.group.icon}`;
  plate.querySelector('.skill-what').textContent = s.what;
  const [src, where] = SRC[s.src];
  const f = k => plate.querySelector(`[data-f="${k}"]`);
  f('group').textContent = `${s.group.name} · ${s.branch}`;
  f('source').innerHTML = `${src} <span>${where}</span>`;
  f('state').textContent = STATE_LONG[s.state];
  f('used').textContent = s.state === 'available' || s.used == null ? 'Not yet' : s.used ? `${s.used} time${s.used === 1 ? '' : 's'} this week` : 'Not this week';
  const [label, line] = ACT[s.state];
  act.textContent = label;
  then.textContent = s.src === 'cc' && s.state === 'learned' ? `${line(s).split('.')[0]}. It comes with Claude Code, so it can't be removed.` : line(s);
}

function show(name, { focus = true } = {}) {
  const s = skills.get(name);
  if (!s) return;
  if (open) open.node.removeAttribute('aria-current');
  open = s;
  s.node.setAttribute('aria-current', 'true');
  fill(s);
  if (!plate.matches(':popover-open')) plate.showPopover();
  document.body.classList.add('inspecting');
  const r = s.node.getBoundingClientRect(), foot = innerHeight - plate.offsetHeight - 16;
  if (r.bottom > foot || r.top < 64) scrollBy({ top: r.top - Math.max(80, (foot - r.height) / 2), behavior: matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto' });
  if (focus) act.focus({ preventScroll: true });
  history.replaceState(null, '', `?skill=${name}`);
}
function hide() {
  if (!open) return;
  const n = open.node;
  n.removeAttribute('aria-current');
  open = null;
  plate.hidePopover();
  document.body.classList.remove('inspecting');
  n.focus({ preventScroll: true });
  history.replaceState(null, '', location.pathname);
}

board.addEventListener('click', e => {
  const n = e.target.closest('.node');
  if (!n) return;
  if (open?.node === n) return hide();
  show(n.dataset.skill);
});
plate.querySelector('.skill-close').addEventListener('click', hide);
act.addEventListener('click', () => {
  if (!open || busy) return;
  const s = open, [, , next] = ACT[s.state];
  const go = () => {
    s.state = next;
    paint(s); tally(); fill(s);
    s.node.classList.remove('just'); void s.node.offsetWidth; s.node.classList.add('just'); // the lock-in beat
    busy = false; plate.removeAttribute('aria-busy');
  };
  if (s.state !== 'available') return go();
  busy = true; plate.setAttribute('aria-busy', 'true');
  then.innerHTML = `<i>Installing ${s.name} from ${SRC[s.src][0]}…</i>`; // a status, not a spinner
  setTimeout(go, 900);
});
// Esc closes the plate before it does anything else (mock.js sends Esc Home; the open popover holds that off)
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !open || e.target.closest?.('input')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  hide();
}, true);

// ---------- find: dims what doesn't match, never moves the tree ----------
const q = document.getElementById('q');
q.addEventListener('input', () => {
  const t = q.value.trim().toLowerCase();
  board.classList.toggle('finding', !!t);
  for (const s of skills.values()) s.node.closest('li').classList.toggle('hit', !!t && (s.name.includes(t) || s.what.toLowerCase().includes(t)));
  for (const g of GROUPS) document.getElementById(`g-${g.id}`).classList.toggle('miss', !!t && ![...skills.values()].some(s => s.group === g && s.node.closest('li').classList.contains('hit')));
});

const pre = new URLSearchParams(location.search).get('skill');
if (pre) show(pre, { focus: false });
