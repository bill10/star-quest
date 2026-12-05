// Mock only. Number keys pick a dialog option, once Vega has finished the line.
addEventListener('keydown', e => {
  if (e.target.closest('input, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if (document.body.classList.contains('typing') || document.querySelector('dialog[open]')) return; // not from behind a terminal
  [...document.querySelectorAll('.choice')].filter(c => c.checkVisibility())[e.key - 1]?.click();
});
// The game menu: a key for each destination (the letter in its aria-keyshortcuts: B, Q, K, I, P, and S for Settings), and Esc or H back to Home. Never while typing, and Esc closes the open menu, the Log or a terminal first.
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest('input, textarea, [contenteditable]')) return;
  const esc = e.key === 'Escape';
  if (!esc && !/^[a-z]$/i.test(e.key)) return;
  if (document.querySelector('dialog[open]') || esc && document.querySelector(':popover-open, .reading')) return; // a terminal is modal: its keys are its own
  const a = document.querySelector(`.menu [aria-keyshortcuts~="${esc ? 'Escape' : e.key.toUpperCase()}"]`);
  if (a && !a.matches('[aria-current]')) location.href = a.href;
});
// Esc in a text box leaves it, so the menu's keys work; Enter or / goes back to it. One rule on every page with a box (Home's
// message box, the Bulletin's words, Skills' search). The draft stays as it was. Whatever already takes Esc goes first: a
// terminal (its typein is in a dialog), an open popover, a handler that took the key, a search box clearing its words.
// No Ctrl, Alt or Cmd chords: on a Mac Ctrl+B and the like edit text and Option types characters (Agent 007's Cmd+letter
// chords work while typing, but Cmd+Q, Cmd+M, Cmd+H and Cmd+K are the browser's and the system's here).
const TEXT_BOX = 'textarea, input:is(:not([type]), [type=text], [type=search], [type=url], [type=email])';
const LEFT_HINT = 'Enter or / to type here';
let leftBox = null; // the box Esc last left: Enter or / goes back to it
const pageBox = () => (leftBox?.isConnected && leftBox.checkVisibility() && !leftBox.disabled ? leftBox : null)
  ?? [...document.querySelectorAll(TEXT_BOX)].find(b => !b.closest('dialog') && !b.disabled && b.checkVisibility());
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  const box = e.target.closest?.(TEXT_BOX);
  if (!box || box.closest('dialog') || document.querySelector(':popover-open')) return;
  if (box.type === 'search' && box.value) return; // Esc clears a search first; the next one leaves
  leftBox = box;
  box.dataset.left = ''; // so nothing puts the focus back behind the user's back (home.js)
  if (box.placeholder !== LEFT_HINT && matchMedia('(hover: hover)').matches) { box.dataset.ph = box.placeholder; box.placeholder = LEFT_HINT; }
  document.body.classList.add('menu-keys'); // the menu's key caps brighten: the letters drive it now
  box.blur();
});
addEventListener('focusin', e => {
  const box = e.target.closest?.(TEXT_BOX);
  if (!box) return;
  document.body.classList.remove('menu-keys');
  if (!('left' in box.dataset)) return;
  delete box.dataset.left;
  if (box.placeholder === LEFT_HINT) box.placeholder = box.dataset.ph ?? ''; // unless the page has set a new one meanwhile
  delete box.dataset.ph;
});
addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== '/' || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest?.('a, button, input, textarea, select, summary, label, [contenteditable], [tabindex]')) return; // another control has the key
  if (document.querySelector('dialog[open], :popover-open, .reading') || document.body.classList.contains('typing')) return;
  const back = () => { const box = pageBox(); if (!box) return; box.focus(); try { box.setSelectionRange(box.value.length, box.value.length); } catch {} };
  if (e.key === '/') { if (pageBox()) { e.preventDefault(); back(); } return; } // the slash isn't typed into it
  setTimeout(() => { if (!e.defaultPrevented) back(); }); // Enter on Home first shows Vega's next page, when there is one (home.js takes the key)
});
// The menu says its keys: Quests (Q), Home (Esc or H), and from a text box Esc first
document.querySelectorAll('.menu .tab[aria-keyshortcuts]').forEach(a => {
  if (!a.title) a.title = `${a.querySelector('.mn')?.textContent ?? ''} (${a.getAttribute('aria-keyshortcuts').replace('Escape', 'Esc').replace(' ', ' or ')}; in a text box, Esc first)`;
});
// Read (aloud) is a switch.
document.querySelector('.tool[aria-pressed]')?.addEventListener('click', e => {
  const b = e.currentTarget;
  b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');
});
let finishLine; // the line being typed, finished early if another starts (back and forward navigate with no click or key)
// Types Vega's line and turns its mouth on while it does. Characters are laid out from the first frame and revealed one by one, so nothing reflows. A click or any key finishes the line. Resolves when the line is written.
function typeLine(line) {
  if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return Promise.resolve();
  finishLine?.();
  return new Promise(done => {
    // The line keeps its markup (paragraphs, lists, bold, links): said holds it for screen readers, shown is a copy with each character in its own span
    const said = document.createElement('div'), from = line.querySelector(':scope > .vh') ?? line; // a line can be typed again
    said.className = 'vh';
    said.append(...[...from.cloneNode(true).childNodes]);
    const shown = said.cloneNode(true), texts = [], walk = document.createTreeWalker(shown, NodeFilter.SHOW_TEXT);
    shown.removeAttribute('class');
    shown.ariaHidden = 'true';
    while (walk.nextNode()) texts.push(walk.currentNode);
    const chars = texts.flatMap(t => { const cs = [...t.data].map(c => { const s = document.createElement('span'); s.className = 'ch'; s.textContent = c; return s; }); t.replaceWith(...cs); return cs; });
    line.replaceChildren(said, shown);
    document.body.classList.add('typing', 'speaking');
    let i = 0, timer;
    const finish = () => {
      finishLine = null;
      clearTimeout(timer); clearTimeout(arm);
      chars.forEach(s => s.classList.add('on'));
      document.body.classList.remove('typing', 'speaking');
      removeEventListener('click', finish);
      removeEventListener('keydown', finish);
      setTimeout(done); // after the key that finished the line has landed, so it can't press what comes next
    };
    const tick = () => {
      if (i >= chars.length) return finish();
      chars[i].classList.add('on');
      timer = setTimeout(tick, /[.?!,]/.test(chars[i++].textContent) ? 170 : 24);
    };
    finishLine = finish;
    tick();
    // Armed a task later, so the click or key that started this line can't also finish it.
    const arm = setTimeout(() => { addEventListener('click', finish); addEventListener('keydown', finish); });
  });
}
// The input grows with what you type up to its cap (CSS field-sizing); engines without it grow it here
const field = document.querySelector('.reply textarea');
if (field && !CSS.supports('field-sizing', 'content')) field.addEventListener('input', () => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight + 2}px`; });
if (!matchMedia('(hover: hover)').matches) document.querySelectorAll('.next kbd').forEach(k => k.textContent = 'Tap');
// On a phone a long line scrolls inside the box. While more is below it fades at its foot, and Enter (empty input), Space or a click scrolls it a box at a time before anything moves on
const below = line => !!line && line.scrollHeight - line.scrollTop - line.clientHeight > 2;
const mark = line => line?.classList.toggle('below', below(line));
const onward = line => {
  if (!below(line)) return false;
  line.scrollBy({ top: line.clientHeight - parseFloat(getComputedStyle(line).lineHeight), behavior: matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto' });
  return true;
};
addEventListener('scroll', e => { if (e.target.matches?.('.line')) mark(e.target); }, true);
const remark = () => document.querySelectorAll('.line').forEach(mark); // the webfont or a new width changes what fits
document.fonts?.ready.then(remark);
addEventListener('resize', remark);
addEventListener('load', remark); // :target applies after the script runs, and a cached font can be ready before it
const typed = document.getElementById(location.hash.slice(1))?.querySelector('[data-type]') || document.querySelector('[data-type]'); // :target isn't set yet while the page parses
if (typed) typeLine(typed);
// A beat is a line in the dialog box: a link opens it, and it can hand the cursor to the paper.
addEventListener('hashchange', () => {
  const line = document.querySelector(location.hash ? ':target [data-type]' : '[data-type]'); // back to the bare URL is the first line
  if (line) typeLine(line);
  // The link just pressed is hidden now: focus lands on the new line, or in the paper for Edit. A working step leaves focus alone, so it never pulls the user out of the input.
  const beat = document.querySelector(':target');
  if (beat?.matches('.work')) return;
  (document.getElementById(beat?.dataset.focus) ?? beat?.querySelector('.say'))?.focus({ preventScroll: true });
});
// The queue holds about three notes, then scrolls inside itself. The edge with more beyond it fades, and +N more says how many are out of view; it scrolls toward them.
// A new note scrolls into view at the foot, the one Vega is answering at the top.
document.querySelectorAll('.queue').forEach(q => {
  const ol = q.querySelector('ol'), over = document.createElement('button');
  Object.assign(over, { type: 'button', className: 'over', hidden: true });
  q.prepend(over);
  const show = () => {
    const b = ol.getBoundingClientRect(), rs = [...ol.children].filter(li => li.checkVisibility()).map(li => li.getBoundingClientRect());
    const up = rs.filter(r => r.bottom - b.top < r.height / 2).length, down = rs.filter(r => b.bottom - r.top < r.height / 2).length;
    ol.classList.toggle('up', ol.scrollTop > 1);
    ol.classList.toggle('down', ol.scrollHeight - ol.scrollTop - ol.clientHeight > 1);
    over.hidden = !(up + down);
    over.textContent = `+${up + down} more`;
    over.dataset.dir = up >= down ? 'up' : 'down';
  };
  over.addEventListener('click', () => ol.scrollBy({ top: (over.dataset.dir === 'up' ? -1 : 1) * ol.clientHeight * .8, behavior: matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto' }));
  ol.addEventListener('scroll', show);
  let was = null; // the note being answered, so a scroll or a drop never snaps back to it
  new MutationObserver(rs => {
    const now = ol.querySelector('.now:not([hidden])');
    if (now && now !== was) ol.scrollTop += now.getBoundingClientRect().top - ol.getBoundingClientRect().top - 4;
    else if (!now && rs.some(r => r.target === ol && [...r.addedNodes].some(n => n.matches?.('.memo')))) ol.scrollTop = ol.scrollHeight; // a new note, not a renumbering
    was = now;
    show();
  }).observe(ol, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  new ResizeObserver(show).observe(ol);
});
// A note longer than two lines: the first click opens it in full, that note only. After that a click edits it, as on any other note
addEventListener('click', e => {
  const li = e.target.closest('.memo'), t = li?.querySelector('.text');
  if (!t || li.classList.contains('open') || e.target.closest('.drop, .edit .i') || t.scrollHeight <= t.clientHeight + 1) return;
  li.classList.add('open');
  e.stopPropagation();
}, true);
// Working beats play by themselves: on the sheet each [data-at] lands that many seconds in, the ledger keeps the steps and the clock, and after data-hold seconds Vega moves to data-then. Time, not motion, so reduced motion keeps all of it.
const live = document.querySelector('.live');
if (live && document.querySelector('.queue')) { // the Working mock's sheet (the app's Home has a .live line of its own, and no .queue)
  const room = live.closest('.scene'), form = document.querySelector('.reply'), say = form.elements.say, yours = document.querySelector('.yours');
  const queue = document.querySelector('.queue'), notes = queue.querySelector('ol'), note = document.getElementById('note');
  const rows = [...document.querySelectorAll('.ledger li')], open = say.placeholder;
  let timers = [];
  const here = () => document.getElementById(location.hash.slice(1) || 'quiet');
  const current = () => here()?.closest('.beat.work');
  const after = (s, f) => timers.push(setTimeout(f, s * 1000));
  // Following a fragment drops focus, so the input gets it back: a step moving on never interrupts the user.
  const next = () => {
    const beat = current();
    if (!beat) return;
    if (document.activeElement === say) addEventListener('hashchange', () => say.focus({ preventScroll: true }), { once: true });
    location.replace('#' + beat.dataset.then);
  };
  // The last step swaps the input for choices, so it waits for a half-typed message.
  const ripe = () => say.value && document.getElementById(current().dataset.then).querySelector('.choices') ? after(1, ripe) : next();

  // The queue: notes sent while Vega works, oldest first. Text only, never parsed. A note can be edited or withdrawn until Vega picks it up.
  const add = text => {
    const li = note.content.firstElementChild.cloneNode(true);
    li.querySelector('.text').textContent = text;
    notes.append(li);
  };
  const tally = () => {
    const all = [...notes.children], left = all.filter(li => !li.hidden), now = all.findIndex(li => li.matches('.now'));
    all.forEach((li, i) => li.querySelector('.n').textContent = i + 1);
    queue.hidden = !left.length;
    queue.classList.toggle('answering', now >= 0);
    queue.querySelector('.waiting').textContent = now >= 0 ? `Answering ${now + 1} of ${all.length}.` : `${left.length} waiting. I'll read them when I look up.`;
    fit();
  };
  const seed = beat => { notes.replaceChildren(); JSON.parse(beat.dataset.notes).forEach(add); };
  notes.addEventListener('click', e => {
    const li = e.target.closest('.memo');
    if (!li || li.matches('.now')) return;
    if (e.target.closest('.edit')) { say.value = li.querySelector('.text').textContent; say.focus(); }
    if (e.target.closest('.edit, .drop')) { li.remove(); tally(); }
  });
  // On a phone your plate sits over the bottom of the stage, so the paper ends above it; the queue makes the box taller, so Vega stands higher
  const fit = () => {
    room.style.setProperty('--yh', !yours.hidden ? yours.offsetHeight + 'px' : '0px');
    room.style.setProperty('--qh', !queue.hidden ? queue.offsetHeight + parseFloat(getComputedStyle(form).rowGap) + 'px' : '0px');
  };
  const more = yours.querySelector('.more'), mine = yours.querySelector('.you');
  more.addEventListener('click', () => {
    const on = mine.classList.toggle('open');
    more.setAttribute('aria-expanded', on);
    more.textContent = on ? 'Show less' : 'Show all';
    fit();
  });

  const step = () => {
    timers.forEach(clearTimeout); // clearTimeout clears the clock's interval too
    timers = [];
    const beat = current(), at = here();
    room.classList.toggle('busy', !!beat);
    room.classList.toggle('asking', !beat);
    form.classList.toggle('wait', !!beat);
    say.placeholder = beat ? 'I\'ll read this when I look up' : at?.dataset.placeholder ?? open;
    // Your plate: what you just said, the first lines of it, with Show all when there is more
    const you = at?.dataset.you;
    yours.hidden = !you;
    mine.classList.remove('open');
    more.textContent = 'Show all';
    more.setAttribute('aria-expanded', false);
    if (you) {
      // Plain text only: a markdown table never shows as pipes on the plate. It is on the paper, so the plate says so
      // Outside the clamp, so it shows however few lines the plate has room for
      const p = yours.querySelector('p'), mark = yours.querySelector('.md-mark'), lines = you.split('\n'), rows = lines.filter(l => /^\s*\|/.test(l)).length;
      p.textContent = lines.filter(l => l.trim() && !/^\s*\|/.test(l)).join('\n');
      mark.hidden = !rows;
      mark.textContent = `Table, ${Math.max(rows - 2, 0)} rows: on the paper above`;
      mine.classList.toggle('long', you.includes('\n'));
      more.hidden = p.scrollHeight <= p.clientHeight + 1;
    }
    if (at?.dataset.draft && !say.value) say.value = document.getElementById(at.dataset.draft).dataset.you;
    // The queue: seeded on the Queue beat, answered oldest first when Vega looks up, and gone once answered
    if (at?.dataset.notes) seed(at);
    const k = +at?.dataset.answering;
    if (k) {
      if (notes.children.length < k) seed(document.getElementById('queue'));
      [...notes.children].forEach((li, i) => {
        li.hidden = i < k - 1;
        li.classList.toggle('now', i === k - 1);
        if (i === k - 1) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current');
      });
    } else if (beat) {
      notes.querySelectorAll('.now, [hidden]').forEach(li => li.remove());
    } else notes.replaceChildren();
    tally();
    mark([...document.querySelectorAll('.dlg .line')].find(l => l.checkVisibility()));
    if (!beat) return;
    const s0 = +beat.dataset.step;
    rows.forEach((r, i) => {
      r.hidden = i > s0;
      r.classList.toggle('now', i === s0);
      r.querySelector('time').textContent = i === s0 ? '0:00' : r.dataset.t;
    });
    let s = 0;
    timers.push(setInterval(() => rows[s0].querySelector('time').textContent = `${Math.floor(++s / 60)}:${String(s % 60).padStart(2, '0')}`, 1000));
    document.querySelectorAll(`#see-${beat.dataset.sheet ?? beat.id} [data-at]`).forEach(el => { el.classList.remove('on'); after(el.dataset.at, () => el.classList.add('on')); });
    after(beat.dataset.hold, ripe);
  };
  addEventListener('hashchange', step);
  addEventListener('resize', fit);
  new ResizeObserver(fit).observe(queue); // a note opened in full makes the queue taller
  step();
  // Enter sends, Shift+Enter is a new line: the input grows to six lines (four on a phone), then scrolls. Empty, Enter shows Vega's next page
  const ahead = () => [...document.querySelectorAll('.next')].find(n => n.checkVisibility());
  const shown = () => [...document.querySelectorAll('.dlg .line')].find(l => l.checkVisibility());
  const go = () => onward(shown()) || ahead()?.click();
  document.querySelectorAll('.next').forEach(n => n.addEventListener('click', e => { if (onward(shown())) e.preventDefault(); }));
  const typing = () => document.body.classList.contains('typing');
  say.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (say.value.trim()) form.requestSubmit();
    else if (!typing()) go();
  });
  addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing() || reading()) return;
    if (e.target.closest('textarea, a, button, [contenteditable]')) return; // the input's own handler has Enter; links and buttons press themselves
    if (below(shown()) || ahead()) { e.preventDefault(); go(); }
  });
  addEventListener('click', e => { if (!typing() && !reading() && !e.target.closest('a, button, textarea, label, .panel, [contenteditable]')) go(); });

  // The Log: a letter like any other evidence, opened over whatever Vega is saying. Vega steps aside, and Esc or Close puts it away
  const logTool = document.querySelector('.tool[aria-controls=log]'), logbook = document.getElementById('log');
  const reading = () => room.classList.contains('reading');
  const book = on => {
    room.classList.toggle('reading', on);
    logTool.setAttribute('aria-expanded', on);
    if (on) { logbook.scrollTop = logbook.scrollHeight; logbook.focus({ preventScroll: true }); }
  };
  logTool.addEventListener('click', () => book(!reading()));
  logbook.querySelector('.shut').addEventListener('click', () => book(false));
  addEventListener('keydown', e => { if (e.key === 'Escape' && reading()) book(false); });
  addEventListener('hashchange', () => { if (location.hash === '#log') book(true); }); // a step moving on never closes it
  if (location.hash === '#log') book(true);
  // Sent while Vega works, a message joins the queue. On the brief, 1d clears item 1. On Yours, the long message goes to your plate and its table to paper.
  form.addEventListener('submit', e => {
    const at = here();
    const clears = at?.id === 'brief' && say.value.match(/\d+(?=d)/g);
    if (clears) {
      e.preventDefault();
      clears.forEach(n => { const box = document.querySelectorAll('.board .done input')[n - 1]; if (box) box.checked = true; });
      say.value = '';
      return;
    }
    if (at?.dataset.draft) { e.preventDefault(); say.value = ''; location.hash = at.dataset.draft; return; }
    // Sent while Vega's message still has pages: it skips to its last page, and your words go on your plate. The Log keeps the whole message
    if (at?.matches('.paged')) {
      e.preventDefault();
      const text = say.value.trim(), last = [...document.querySelectorAll(`.paged[data-you="${CSS.escape(at.dataset.you)}"]`)].at(-1);
      say.value = '';
      addEventListener('hashchange', () => { yours.querySelector('p').textContent = text; yours.querySelector('.more').hidden = true; }, { once: true });
      location.hash = last.id;
      return;
    }
    if (!current()) return;
    e.preventDefault();
    add(say.value);
    tally();
    say.value = '';
  });
  // Mock only: a click on the room or a character key skips the step. Typing and controls never do.
  const skip = e => { if (!e.target.closest('input, textarea, a, button, .logbook')) next(); };
  addEventListener('click', skip);
  addEventListener('keydown', e => { if (e.key.length === 1 && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) skip(e); });
}
