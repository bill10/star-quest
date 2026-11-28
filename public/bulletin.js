// Bulletin: everything Vega has asked or told you that is still open, under
// its latest brief, in three parts: the new questions (since the bulletin
// before this one), the questions still open from before that (quieter), and
// the notes, folded to their first line; each part by project, one card per
// item, open ones only; what closed since this bulletin in one folded line at the
// foot of the paper (open items always come first); then the past bulletins with what closed under each; live on Star Quest's server (server/bulletin.js, shaped by
// billion.js bulletin()). Every item was said in chat too: this is the place to
// see them all at once. The markup is the mock's (docs/mocks/bulletin.html);
// this page is ported from closed PR #23.
// A choice answers a question (waiting-answer) and Done clears a question or a note (bulletin-done). "Your own
// words" (a question) or Reply (a note) opens a box right under that item: what you type there answers the question
// (chat-send with answers, as Home does, so the words are in the thread) or replies to the note (a message of yours
// like any other, led by the note it is about; the note stays open). A choice or your words, once the server has
// them, take you Home to see the dialogue; Done stays here.
import { connect, bulletin, badges, figures } from './billion.js';
import { render as md } from './md.js';

const $ = s => document.querySelector(s);
const brief = $('.brief'), cta = $('.cta'), start = $('.start'), startSaid = $('.started');
const title = $('#today'), when = $('.when'), projects = $('.projects'), since = $('.since'), earlier = $('.earlier'), tpl = $('#item');

const engine = connect();
// Items sent and not back yet: a second press is ignored. The controls look the same (DESIGN.md, Never a Spinner);
// a reply or a refusal frees them (every item the message covered), a dropped connection at once, and a lost reply after BUSY_MS
const busy = new Map(), group = new Map(), BUSY_MS = 60000, WAITING = 'Still waiting on your last answer to this one.';
let wasConnected = true;
// Answered here (a choice or your own words): Home, where the dialogue goes on. A choice waits for its item to close
// (the server took it); a refusal or a lost reply (free()) keeps you here
const goingHome = new Set();
const home = () => location.assign('/');

// The box for your own words, under one item at a time. One element, moved into the item on every redraw, so what
// you typed (and the caret) lives through a redraw from elsewhere
const answer = $('#answer').content.firstElementChild.cloneNode(true), words = answer.querySelector('textarea');
let replying = null; // the id of the item the box is under
function openBox(i) {
  if (replying !== i.id) { replying = i.id; words.value = ''; }
  words.setAttribute('aria-label', isNote(i) ? `Your reply to note ${i.num}` : `Your answer to ${i.n ? `Q${i.n}` : `item ${i.num}`}`);
  words.placeholder = isNote(i) ? 'Your reply. Vega reads it in the thread.' : 'Your answer, in your own words.';
  drawn = '';
  render();
  words.focus();
}
// Cancel (or Esc): the box goes, its words with it, and the focus goes back to the button that opened it (a note's
// Reply, hidden while the box was open, is drawn again first)
function closeBox() {
  const id = replying;
  replying = null;
  words.value = '';
  answer.remove();
  drawn = '';
  render();
  $(`.item[data-id="${CSS.escape(id)}"] .opt.own`)?.focus();
}
let shownError = null;
// An item that closes while the page shows it (Done here, or answered or cleared elsewhere) stays where it was, in its
// closed state, for SETTLE_MS after the last one closed, and longer while the mouse is still over the paper; then the
// closed ones go together into the fold at the bottom, so the paper never jumps under a cursor mid-tap. A reload starts
// with every closed item in the fold. seenOpen: the ids open when the paper was last drawn
const held = new Set(), SETTLE_MS = 4000;
let seenOpen = null, settle = null, over = false, waitLeave = false;
function release() {
  settle = null;
  if (over) { waitLeave = true; return; } // once the mouse leaves the paper
  waitLeave = false;
  held.clear();
  render();
}
// Notes opened past their first line (by id): they stay open across redraws
const expanded = new Set();
// A note's first line, folded: the first line with words, without a list or heading mark
const firstLine = text => (String(text).split('\n').map(l => l.trim()).find(l => l && !l.startsWith('```')) ?? '').replace(/^(?:[-*+]|#{1,6}|\d+[.)])\s+/, '');

const dayLong = d => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const dayShort = d => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const wall = id => new Date(String(id).replace(' ', 'T')); // a round id is the user's wall time
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const project = name => String(name).replace(/[-_]+/g, ' ');
const isNote = i => i.kind === 'note';
const outcome = i => i.status === 'consolidated' ? 'Left open when the next bulletin came.'
  : i.status === 'replaced' ? `Replaced by a newer note${i.replacedBy ? ` (note ${i.replacedBy})` : ''}.`
  : i.done ? 'Cleared.' : i.status === 'answered' ? `You chose ${i.answer}.` : i.status === 'dismissed' ? (isNote(i) ? 'Taken down by Vega.' : 'Dismissed.') : '';

// part: asked (a new question), waiting (one still open from before the last bulletin), notes, or closed (in the fold of
// what closed since this bulletin: struck through with what came of it, nothing left to press); none on a past paper
function item(i, live, part) {
  const li = tpl.content.firstElementChild.cloneNode(true), open = i.status === 'open';
  li.dataset.id = i.id;
  li.classList.toggle('note', isNote(i));
  li.classList.toggle('qslip', live && !isNote(i));
  li.classList.toggle('quiet', part === 'waiting');
  li.querySelector('b').textContent = i.num ?? '';
  // What it is, over its words: Note, or Q3 (the number Vega's answers use). A note that came after the bulletin went
  // out says New; a question needs no tag, its part says it
  const kind = li.querySelector('.kind');
  kind.prepend(isNote(i) ? 'Note' : i.n ? `Q${i.n}` : 'Question', i.title ? ` · ${i.title}` : '');
  kind.querySelector('.new').hidden = !(live && open && i.fresh && isNote(i));
  // Vega's own words, as the chat renders them (links work); struck through once closed. A note on today's paper is
  // folded to its first line until Show all (render() hides the button when that line is all there is)
  const words = li.querySelector('.words'), more = li.querySelector('.more');
  const folded = live && isNote(i) && !expanded.has(i.id);
  words.append(md(folded ? firstLine(i.text) : i.text));
  words.classList.toggle('folded', folded);
  if (i.files?.length && !folded) words.after(figures(i.files)); // what Vega showed with it: small prints, each opening full size
  if (live && isNote(i)) {
    more.hidden = false;
    more.dataset.need = String(!folded || !!i.files?.length || firstLine(i.text) !== String(i.text).trim());
    more.textContent = folded ? 'Show all' : 'Show less';
    more.setAttribute('aria-expanded', String(!folded));
    more.setAttribute('aria-label', `${folded ? 'Show all of' : 'Fold'} note ${i.num ?? ''}`.trim());
    more.onclick = () => {
      if (expanded.has(i.id)) expanded.delete(i.id); else expanded.add(i.id);
      drawn = '';
      render();
      $(`.item[data-id="${CSS.escape(i.id)}"] .more`)?.focus();
    };
  } else more.remove();
  li.classList.toggle('closed', !open);
  const small = li.querySelector('small');
  small.textContent = live && i.done && part !== 'closed' ? '' : outcome(i); // in its part the tick says Cleared
  small.hidden = !small.textContent;
  li.tabIndex = -1; // where focus lands once its controls are gone
  // One row under the words: a question's choices or a note's Reply, then Done at the end (a past paper has no Done)
  const acts = li.querySelector('.item-acts'), done = acts.querySelector('.done'), box = done.querySelector('input');
  // Your own words, in a box right under the row: an answer to a question, a reply to a note
  const own = label => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'opt own', textContent: label });
    b.setAttribute('aria-expanded', String(replying === i.id));
    b.onclick = () => openBox(i);
    return b;
  };
  if (live && open && isNote(i) && i.num) {
    // A note's Reply, before its Done; it goes while its box is open (Send or Cancel brings it back), Done stays
    if (replying !== i.id) done.before(Object.assign(own('Reply'), { className: 'opt own reply' }));
  } else if (live && open && !isNote(i)) {
    // The recommended choice first, filled; then your own words, in a box under the item
    for (const c of [...(i.choices || [])].sort((a, b) => (b === i.recommended) - (a === i.recommended))) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: `opt${c === i.recommended ? ' rec' : ''}`, textContent: c });
      if (c === i.recommended) b.append(' ', Object.assign(document.createElement('em'), { textContent: 'Recommended' }));
      b.onclick = () => { if (send(i, () => engine.answer(i.id, c))) goingHome.add(i.id); };
      done.before(b);
    }
    if (i.num) done.before(own('Your own words'));
  }
  if (!live || part === 'closed') acts.remove(); // in its part a closed item keeps its row (the tick), so the paper stays still
  if (live && open && replying === i.id && i.num) li.querySelector('.err').before(answer); // under the row of buttons
  if (li.contains(acts)) {
    box.checked = !open;
    box.disabled = !open || !i.num;
    li.querySelector('.done .vh').textContent = ` ${isNote(i) ? 'note' : 'item'} ${i.num ?? ''}`;
    box.onchange = () => { box.checked = false; send(i, () => engine.done([i.id])); }; // ticked when the server says so
  }
  if (shownError?.id === i.id) Object.assign(li.querySelector('.err'), { hidden: false, textContent: shownError.text });
  return li;
}

const free = id => { for (const x of group.get(id) ?? [id]) { clearTimeout(busy.get(x)); busy.delete(x); group.delete(x); goingHome.delete(x); } };
// i: the item the reply is about; ids: every item the message covers ("1d 3d" covers two).
// Returns false when nothing was sent (still waiting on an earlier press, or not connected); onRefused hears a chat-send refusal
function send(i, post, ids = [i.id], onRefused, onTaken) {
  const pending = ids.find(id => busy.has(id));
  if (pending) { shownError = { id: pending, text: WAITING }; render(); return false; }
  shownError = null;
  const sent = post();
  if (sent === false) { shownError = { id: i.id, text: 'Not connected. Try again in a moment.' }; render(); return false; }
  ids.forEach(id => { group.set(id, ids); busy.set(id, setTimeout(() => { free(id); if (shownError?.text === WAITING) shownError = null; render(); }, BUSY_MS)); });
  // An own-words answer is a chat-send: its refusal comes back here, not as waiting-error
  // A note's reply: the note stays open, so it is free again once the server has the message (onTaken)
  sent?.then?.(r => { if (r.error) { free(i.id); shownError = { id: i.id, text: r.error }; onRefused?.(); render(); } else if (onTaken) { free(i.id); onTaken(); render(); } });
  render();
  return true;
}

// A folded note whose first line is all of it, and fits: no Show all. Measured, so again whenever the paper's width changes
function fitMore() {
  for (const more of document.querySelectorAll('.today .item.note .more')) { // the fold's notes too
    const line = more.previousElementSibling?.firstElementChild;
    more.hidden = more.dataset.need !== 'true' && !(line && line.scrollWidth > line.clientWidth + 1);
  }
}

function section(name, list, live, part) {
  const s = document.createElement('section');
  s.className = 'quest';
  s.append(Object.assign(document.createElement('h4'), { textContent: project(name) }));
  const ol = document.createElement('ol');
  ol.append(...list.map(i => item(i, live, part)));
  s.append(ol);
  return s;
}

function say(b) {
  const t = b.today, next = nextAt(t);
  if (!b.connected) return 'I\'ve lost the line. Trying again.';
  if (!b.loaded) return 'One moment.';
  if (b.down) return `I've stopped and I'm restarting.${b.open ? ' Your answers wait for me till I\'m back.' : ''}`;
  if (!b.running) return b.open ? `I'm not running, so your answers can't reach me. Restart Star Quest, then answer.` : 'I\'m not running. Restart Star Quest to bring me back.';
  if (b.open && t.brief) return t.brief;
  if (b.open) return `${plural(b.open, 'thing')} open: everything I've asked or told you that you haven't cleared. Each was in our chat too.`;
  if (!t.on) return 'All clear. When I ask or tell you something worth keeping, it waits here too.';
  if (t.billion) {
    const r = routineAt(t);
    return `All clear. My questions and notes collect here as I say them, and I sum them up with my daily routine${r ? `, next around ${r}` : ''}.`;
  }
  return `All clear. My questions and notes collect here as I say them.${next ? ` The next bulletin is at ${next}.` : ''}`;
}

// Vega mode: when its Daily routine runs next, "15:30", or "08:30 on Monday" on another day than today
function routineAt(t) {
  const d = t.routineAt && new Date(t.routineAt);
  if (!d || isNaN(d)) return '';
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? hm : `${hm} on ${d.toLocaleDateString('en-GB', { weekday: 'long' })}`;
}
// The "next bulletin" line under the title
const nextLine = t => t.billion ? (routineAt(t) ? ` Next: when Vega's routine runs (next ~${routineAt(t)}).` : ' Next: Vega releases it with its routine.')
  : t.next ? ` Next at ${nextAt(t)}.` : '';

// "15:30", or "08:30 on Monday" when the next bulletin is on another day than the one on screen (never "tomorrow":
// from midnight to the first slot last night's bulletin is still the one on screen)
const nextAt = t => !t.next ? '' : t.id && t.next.slice(0, 10) !== t.id.slice(0, 10)
  ? `${t.next.slice(11)} on ${wall(t.next).toLocaleDateString('en-GB', { weekday: 'long' })}` : t.next.slice(11);

let drawn = '';
function render() {
  const s = engine.state;
  // Closed since the paper was last drawn: held in place a moment
  const now = s.bulletin?.current?.items ?? [];
  const closing = seenOpen ? now.filter(i => i.status !== 'open' && seenOpen.has(i.id) && !held.has(i.id)) : [];
  if (closing.length) { closing.forEach(i => held.add(i.id)); clearTimeout(settle); settle = setTimeout(release, SETTLE_MS); }
  if (s.bulletin) seenOpen = new Set(now.filter(i => i.status === 'open').map(i => i.id));
  const b = bulletin(s, held), all = [...b.today.projects.flatMap(p => p.items), ...b.past.flatMap(r => r.items)];
  badges(s);
  if (all.some(i => goingHome.has(i.id) && i.status !== 'open')) return home(); // a choice the server took
  for (const i of all) if (i.status !== 'open') free(i.id);
  if (!b.connected) [...busy.keys()].forEach(free);
  if (b.connected && !wasConnected && shownError?.text.startsWith('Not connected')) shownError = null;
  wasConnected = b.connected;
  // A refusal is taken once, as Home does, so it never comes back with the next send
  if (s.error) { free(s.error.id); shownError = s.error; s.error = ''; }
  const of = shownError && all.find(i => i.id === shownError.id);
  if (of && of.status !== 'open') shownError = null; // answered after all, here or elsewhere
  else if (shownError && !of) { startSaid.textContent = shownError.text; shownError = null; } // its item is gone (dismissed): say it on the plate
  // The box goes with its item once that item is closed (answered or cleared elsewhere, or taken down)
  if (replying && !b.today.projects.some(p => p.items.some(i => i.id === replying && i.status === 'open'))) { replying = null; words.value = ''; answer.remove(); }
  const key = JSON.stringify([b, shownError?.id, shownError?.text, replying, new Date().toDateString()]);
  if (key === drawn) return;
  drawn = key;
  // Focus comes back to the same control, so a redraw from elsewhere never moves it onto the recommended choice
  const had = document.activeElement, focus = had?.closest?.('.item')?.dataset.id;
  const what = c => c.matches('input, textarea') ? c.localName : c.textContent;
  const spot = focus && what(had); // by what it says: a re-sorted list never moves it onto another choice
  const caret = had === words && [words.selectionStart, words.selectionEnd];

  brief.replaceChildren(md(say(b))); // the brief is Vega's own words
  const t = b.today;
  // Offered only when a new bulletin would differ from the one out: an item added since it (fresh), or one answered or cleared since
  // (in the parts while held, else in the fold). Before the first, anything open. Named only when the server names the next one (fixed times)
  const items = t.projects.flatMap(p => p.items), changed = items.some(i => i.status !== 'open' || i.fresh) || (!t.id && items.length > 0);
  start.hidden = !t.on || !changed;
  start.textContent = t.next ? `Start the ${bulletinWord(t.next)} now` : 'Release a new bulletin now';
  start.title = t.next ? 'Puts the next scheduled bulletin out now, with everything open' : 'Puts a new bulletin out now, with everything open and what changed since the last';
  cta.hidden = start.hidden;
  $('.date').textContent = ` ${dayLong(t.id ? wall(t.id) : new Date())}.`; // the bulletin's own day, on the user's clock
  title.textContent = t.id ? t.title : 'Open now';
  // Bulletin ids are the server's wall time, so today, the next and the past all read the same clock
  when.textContent = t.id ? `${dayLong(wall(t.id))}, ${t.id.slice(11)}.${t.early ? (t.billion ? ' Started by you.' : ' Started early.') : ''}${nextLine(t)}`
    : t.billion ? nextLine(t).trim() : t.next ? `The first is at ${t.next.slice(11)}.` : 'Everything open, as Vega says it.';
  // Three parts, never mixed: the new questions, the ones still open, then the notes. Each counts what is open in it.
  // New questions shows (saying nothing is new) whenever anything is on the paper, so the order always reads the same
  for (const [part, list] of [['asked', t.asked], ['waiting', t.waiting], ['notes', t.notes]]) {
    const sec = projects.querySelector(`.part[data-part="${part}"]`), n = list.reduce((k, p) => k + p.items.filter(i => i.status === 'open').length, 0);
    sec.querySelector('.groups').replaceChildren(...list.map(p => section(p.project, p.items, b.loaded, part)));
    sec.querySelector('.sec span').textContent = n || '';
    sec.hidden = !list.length && !(part === 'asked' && t.projects.length && t.id); // "nothing new" only once a bulletin is out
  }
  // Its new questions all answered: "nothing new" would be untrue, the fold below has them
  const hint = projects.querySelector('.part[data-part="asked"] .hint');
  hint.hidden = t.asked.length > 0;
  hint.textContent = t.closed.some(p => p.items.some(i => !isNote(i) && i.recent)) ? 'No new question left open.' : 'Nothing new since the last bulletin.';
  const empty = projects.querySelector('.empty'), shownParts = projects.querySelector('.part:not([hidden])');
  empty.hidden = !!shownParts;
  empty.textContent = b.loaded ? (t.projects.length ? 'Nothing open.' : 'Nothing open. Vega\'s questions and notes land here as it says them.') : '';
  // What closed since this bulletin: one folded line at the bottom of the paper, opening to show each as it is now
  const shut = t.closed.flatMap(p => p.items);
  since.hidden = !shut.length;
  if (shut.length) {
    const n = f => shut.filter(f).length, cleared = n(i => i.done), answered = n(i => i.status === 'answered' && !i.done), dropped = n(i => i.status === 'dismissed');
    const other = shut.length - cleared - answered - dropped; // an older status (consolidated) the counts above don't name
    const what = [answered && `${answered} answered`, cleared && `${cleared} cleared`, dropped && `${dropped} taken down`, other && `${other} closed`].filter(Boolean);
    since.querySelector('summary b').textContent = `${what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)}` : what[0]} since this bulletin`;
  }
  since.querySelector('.groups').replaceChildren(...t.closed.map(p => section(p.project, p.items, b.loaded, 'closed')));
  fitMore();

  // A past bulletin's line is drawn anew too: the focus on one (a card's or an Older row's) comes back to the same one
  const pastFocus = !focus && had?.matches?.('.earlier details > summary') && had.parentElement.dataset.id;
  drawPast(b.past);
  if (pastFocus) earlier.querySelector(`details[data-id="${CSS.escape(pastFocus)}"] > summary`)?.focus({ preventScroll: true });
  if (focus) {
    const li = $(`.item[data-id="${CSS.escape(focus)}"]`);
    const controls = li ? [...li.querySelectorAll('button, input, textarea')].filter(c => !c.disabled) : [];
    // An item that went into the fold while it had the focus: the fold's own line takes it (a closed fold hides the item)
    const folded = li?.closest('details.since:not([open])');
    (folded ? folded.querySelector('summary') : controls.find(c => what(c) === spot) ?? li)?.focus({ preventScroll: true });
    if (caret && document.activeElement === words) words.setSelectionRange(...caret);
  }
}
// Past bulletins: the RECENT latest as cards; everything older behind one Older button, as a compact list of one line
// each, PAGE at a time with More under it, so the column never grows without limit. The header counts them all. Older
// open or shut is remembered for this tab (closed by default); how far More has gone is not
const RECENT = 3, PAGE = 20, OLDER_KEY = 'sq.bulletin.older';
const olderBtn = $('.past-older'), olderList = $('.past-older-list'), moreBtn = $('.past-more');
let olderShown = PAGE, pastNow = [];
try { if (sessionStorage.getItem(OLDER_KEY) === '1') { olderBtn.setAttribute('aria-expanded', 'true'); olderList.hidden = false; } } catch {}
const counts = r => {
  const count = f => r.items.filter(f).length, cleared = count(i => i.done), answered = count(i => i.status === 'answered' && !i.done), left = count(i => i.status === 'consolidated'), dropped = count(i => i.status === 'dismissed');
  return [answered && `${answered} answered`, cleared && `${cleared} cleared`, dropped && `${dropped} taken down`, left && `${left} left open`].filter(Boolean).join(', ');
};
const el = (tag, props) => Object.assign(document.createElement(tag), props);
// One past bulletin, folded: a card (its title over its day and time, and what closed) or a compact row (day, time, what closed)
function pastFold(r, open, compact) {
  const d = el('details', { className: compact ? 'past-row' : 'leaf fold', open: open.has(r.id) }), sum = el('summary'), body = el('div', { className: 'body' }), ol = el('ol');
  d.dataset.id = r.id;
  if (!compact) sum.append(el('b', { textContent: r.title }));
  // no datetime: the id is wall time in the user's zone, not an instant. A row's title is its time of day, said for a screen reader
  sum.append(el('time', { textContent: `${dayShort(wall(r.id))} · ${String(r.id).slice(11)}` }), el('span', { textContent: counts(r) }));
  if (compact) sum.firstChild.after(el('span', { className: 'vh', textContent: `, ${r.title}, ` }));
  ol.append(...r.items.map(i => item(i, false)));
  body.append(ol);
  d.append(sum, body);
  return d;
}
function drawPast(past) {
  pastNow = past;
  earlier.hidden = !past.length;
  earlier.querySelector('h2 span').textContent = past.length;
  const open = new Set([...earlier.querySelectorAll('details[open]')].map(d => d.dataset.id)); // a fold stays open across a redraw
  const recent = past.slice(0, RECENT), older = past.slice(RECENT), shown = older.slice(0, olderShown);
  earlier.querySelector('.recent').replaceChildren(...recent.map(r => pastFold(r, open, false)));
  olderBtn.hidden = !older.length;
  if (!older.length) olderList.hidden = true;
  else olderList.hidden = olderBtn.getAttribute('aria-expanded') !== 'true';
  olderBtn.textContent = `Older (${older.length})`;
  olderList.querySelector('ol').replaceChildren(...shown.map(r => { const li = el('li'); li.append(pastFold(r, open, true)); return li; }));
  moreBtn.hidden = shown.length >= older.length;
  moreBtn.textContent = `More (${older.length - shown.length})`;
}
olderBtn.addEventListener('click', () => {
  const open = olderBtn.getAttribute('aria-expanded') !== 'true';
  olderBtn.setAttribute('aria-expanded', String(open));
  olderList.hidden = !open;
  try { open ? sessionStorage.setItem(OLDER_KEY, '1') : sessionStorage.removeItem(OLDER_KEY); } catch {}
});
// More: the next PAGE, and the focus onto the first of them, so a keyboard carries on where the list grew
moreBtn.addEventListener('click', () => {
  const at = olderShown;
  olderShown += PAGE;
  drawPast(pastNow);
  (olderList.querySelectorAll('summary')[at] ?? moreBtn).focus();
});
engine.on(render);
// The mouse over the paper holds closed items where they are (release() waits for it to leave); a touch never does
const paper = $('.leaf.today');
paper.addEventListener('pointerenter', e => { over = e.pointerType === 'mouse'; });
paper.addEventListener('pointerleave', () => { over = false; if (waitLeave && !settle) release(); }); // a close since restarted the wait: its timer releases
// The paper's width changes (a resize, a phone turned, the web font in): whether each folded line fits is measured again
new ResizeObserver(fitMore).observe(paper);
since.addEventListener('toggle', fitMore); // a note in the fold is measured once the fold opens (shut, it has no width)
document.fonts?.ready.then(fitMore);

// Your words, sent: an answer to the question, or a reply to the note (it stays open). Once the server has them, Home;
// a refusal says why under the item and leaves the words in the box
answer.addEventListener('submit', e => {
  e.preventDefault();
  const text = words.value.trim(), i = bulletin(engine.state).today.projects.flatMap(p => p.items).find(x => x.id === replying && x.status === 'open');
  if (!text || !i) return words.focus();
  send(i, () => engine.say(text, { answers: i.id }), undefined, undefined, home);
});
// Enter sends (Shift+Enter is a new line); Esc cancels, before the menu's Esc can take you Home
words.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); answer.requestSubmit(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeBox(); }
});
answer.querySelector('.cancel').addEventListener('click', closeBox);

// The start button: a new bulletin goes out now (the next scheduled one on fixed times), under the same rules
const partWord = h => `${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'} bulletin`;
const bulletinWord = id => partWord(+id.slice(11, 13));
start.addEventListener('click', async () => {
  if (start.disabled) return;
  start.disabled = true;
  startSaid.textContent = '';
  const r = await engine.startBulletin();
  start.disabled = false;
  startSaid.textContent = r.error ?? '';
});
