// Home: talking to Vega, live on Star Quest's server (billion.js). Vega's box shows one of Vega's messages at a time: a pointer
// into the Log's own list (logRows, the same messages in the same order as the Log). 12/4: "Log is still log. But chat doesn't
// need to be smart." The owner's rules:
//   1. A page load shows Vega's last message.
//   2. The box shows one pair: your message and Vega's message that answers it (its replyTo), or Vega's message alone when it
//      said it on its own (a cycle, a routine). It stays until you press Next, which moves to the next pair: Vega's next message
//      in the Log after the one shown. With none, there is no Next; else Next says how many, "Next (2)".
//   3. A send (answering or dismissing a question counts as one) while messages wait behind Next leaves the box as it is: your
//      message is on the step paper, quoted, with Vega's working status (renderLedger), and comes into the box with its reply
//      when Next reaches it.
//   4. A send with nothing waiting shows the new pair at once: your message in your box, Vega's working status in its box, and
//      the first message of Vega's that comes replaces the status (the status is not a message, so rule 2 doesn't hold it).
//   5. A page load during a turn: Vega's last message, and the status on the step paper.
// The box shows the message as the Log has its words, with its files and a question's choices; a long one scrolls inside it.
// Next is the hint (with how many wait), Enter on an empty input, or a tap on the box.
// Beside it: the Queue and What I'm doing papers, an email draft's letters, Vega's terminal (term.js, Party's), Read aloud, the
// mic and attachments. mock.js (loaded first, a classic script) supplies mark and the menu keys.
import { connect, view, badges, fileSize, figures, logRows, sentElsewhere } from './billion.js';
import { terminal, restartIn } from './term.js';
import { render as md } from './md.js';
import { dictation, readVoiceSetup } from './voice.js';
import * as aloud from './readaloud.js';
import { createColony } from './colony.js';

const $ = s => document.querySelector(s);
const room = $('.room'), dlg = $('.dlg'), plate = $('.plate'), yours = $('.yours'), say = $('.say'), msgEl = $('.say .msg'), hint = $('.say .next');
const live = $('.live'), lineEl = $('.live .line'), subEl = $('.live .sub'), oopsEl = $('.oops');
const list = $('.choices'), also = $('.also'), form = $('.reply'), input = $('#say');
const papers = $('.papers'), ledger = $('.ledger'), rows = $('.ledger ol');
const lineup = $('.lineup'), notes = $('.lineup ol'), note = $('#note'), moreQ = $('.lineup .more-q');
const termTool = $('.tool[aria-haspopup=dialog]'), termEl = $('#term'), readTool = $('.tool[aria-pressed]'), onceTool = $('.tool.once');
const lettersEl = $('.letters'), cameEl = $('.letter.came'), draftLetter = $('.letter.draft'), draftEl = $('#draft');

const phone = matchMedia('(max-width: 760px)');
const keyboard = matchMedia('(hover: hover)').matches; // on a touch screen focus stays put: moving it would close the keyboard
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const armed = () => { const at = Date.now() + 400; return () => Date.now() >= at; }; // a control that just appeared ignores a press meant for the last thing
const HELLO = 'Hello. I\'m Vega, your steward. Tell me what needs doing in plain words and I\'ll make it a quest, put a worker on it and see it through. You\'ll only hear from me when something needs your decision.';

const server = connect();
let v = view(server.state);
const hhmm = at => { const d = new Date(at); return Number.isNaN(+d) ? '' : (d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString([], { weekday: 'short' })} `) + d.toTimeString().slice(0, 5); };

// The character (public/theme-boot.js): a theme with character.events reacts to what happens here, the others take no notice
const figure = window.starQuestTheme;

// ----- the pointer. at: the id of the Vega message the box shows (null before there is one). awaiting: a send that had no newer
// message to move to (rule 4): { after: the id the box was on, box: your words for your box over it }; the box shows the status
// until a message of Vega's after that one is in the Log, and then shows it. Nothing but a send or Next moves the pointer
let at = null, awaiting = null, opened = false;
const vega = m => m.from === 'billion';
const rowsNow = () => logRows(server.state.messages);
const after = (rs, id) => { const i = id ? rs.findIndex(m => m.id === id) : -1; return id && i < 0 ? [] : rs.slice(i + 1).filter(vega); }; // Vega's messages after it (none after one not in the list)
const ahead = rs => (awaiting ? [] : after(rs, at)); // Next's count
// The status is not a message: the first of Vega's after the send replaces it. A line of Vega's own work (background) doesn't
// while a message of yours that awaits its reply is still being worked on (owed): the reply does. An answer awaits none (what
// Vega says to it is background), and with nothing working on yours, the first line after the send shows
function arrive(rs, owed) {
  const ns = awaiting ? after(rs, awaiting.after) : [];
  const n = ns.find(m => !m.background) ?? (owed ? null : ns[0]);
  if (n) { at = n.id; awaiting = null; }
}
// Next: the next pair, Vega's next message after the one shown
function next() {
  const n = awaiting ? null : after(rowsNow(), at)[0];
  if (!n) return false;
  hush(); // the voice reads what the box shows: it moves on, so does the voice
  at = n.id;
  render();
  return true;
}
// A send (an answer to a question, or dismissing one, too; box: your words, for your box). With messages waiting behind Next, the
// box stays: what you sent is on the step paper, quoted, with Vega's status, and comes into the box when Next reaches its reply.
// With nothing waiting, the new pair shows at once: your words in your box, Vega's status in its box until its first message
// comes (rule 4). The one place that decides, so a change of that rule is a change here
// It gives back an undo, for a send that didn't go: the box goes back to what it showed
function onSend(box) {
  figure?.react('send');
  const was = { at, awaiting };
  const undo = () => { at = was.at; awaiting = was.awaiting; render(); };
  if (!awaiting && after(rowsNow(), at).length) return undo;
  hush();
  awaiting = { after: awaiting?.after ?? at, box };
  return undo;
}
let undoAnswer = null; // { id: the question, undo }: a tapped answer the server may still refuse
// A message of yours that came in from elsewhere (an answer, a choice, a reply or Done on the Bulletin; Home on another device;
// or, as Home opens, one Vega hasn't answered yet): a send like one made here (onSend), so your box carries it, led by what it
// answers, and Vega's box shows the status until the reply. Just given, it says On it… at once, as a send here does. One of this
// page's own sends is already in the box. seenOwn: your messages Home has looked at (null until the thread is here)
let seenOwn = null;
function takeUp(rs) {
  const r = sentElsewhere(rs, seenOwn, { pending: server.state.status.pending });
  seenOwn = new Set(rs.filter(m => m.from === 'owner').map(m => m.id));
  if (!r || awaiting?.box?.id === r.id) return;
  const mine = (awaiting?.box?.nonce && r.utterance === `chat-${awaiting.box.nonce}`) || (expecting?.nonce && r.utterance === `chat-${expecting.nonce}`)
    || (awaiting && !awaiting.box.nonce && !awaiting.box.id && r.reQ?.id === undoAnswer?.id); // a choice tapped here
  if (mine) return;
  if (!awaiting && after(rs, at).length) return; // Vega's messages wait behind Next: the box stays, as for a send here
  hush();
  awaiting = { after: awaiting?.after ?? at, box: { text: r.text, note: leadOf(r), files: r.files, id: r.id } };
  if (Date.now() - Date.parse(r.at) < 10e3) expecting = { id: r.id, at: r.at };
}

// ----- the Log: a letter like any other evidence. Vega steps aside and it takes the paper's place. Every message, oldest first,
// opened at the newest: what the box hasn't shown is here
const logbook = $('#log'), logEntries = $('#log .entries'), logTool = $('.tool[aria-controls=log]');
const reading = () => room.classList.contains('reading');
function shut() {
  if (!reading()) return;
  room.classList.remove('reading');
  logTool.setAttribute('aria-expanded', false);
  fold();
}
logTool.addEventListener('click', () => {
  if (reading()) return shut();
  room.classList.add('reading');
  logTool.setAttribute('aria-expanded', true);
  fold();
  logbook.scrollTop = logbook.scrollHeight;
  logbook.focus({ preventScroll: true });
});
logbook.querySelector('.shut').addEventListener('click', shut);
addEventListener('keydown', e => { if (e.key === 'Escape' && !termEl.open) shut(); });
let logged = '';
// Your answer to a question is led by what it answers, quoted under "You, to Q60" (reQ): "Acme: did you sign…?", so a reply hours
// after the question still reads against it. An answer from before the thread kept taps is filled in from its question (logRows)
function renderLog(messages) {
  const key = messages.map(m => m.id + (m.cancelled ? 'c' : '') + (m.q?.status ?? '') + (m.q?.answeredAt ?? '') + (m.q?.sent ? 's' : '') + (m.q?.edit ? 'e' : '') + (m.edited ? 'E' : '') + (m.files || []).map(f => f.id).join('.') + m.text.length).join();
  if (key === logged) return;
  logged = key;
  const end = logbook.scrollHeight - logbook.scrollTop - logbook.clientHeight < 4;
  logEntries.replaceChildren(...logRows(messages).map(m => {
    const li = document.createElement('li');
    li.className = m.from === 'billion' ? 'said by' : 'said';
    li.dataset.id = m.id;
    li.innerHTML = '<b><span></span><time></time></b><div class="body"></div>';
    li.querySelector('span').textContent = m.from === 'billion' ? 'Vega' : m.re ? `You, to Q${m.re}` : m.reNote ? `You, re note${m.reNote.num ? ` ${m.reNote.num}` : ''}` : 'You';
    li.querySelector('time').textContent = hhmm(m.at);
    const body = li.querySelector('.body');
    if (m.reQ) body.append(Object.assign(document.createElement('p'), { className: 're', textContent: m.reQ.about })); // the header names Qn
    body.append(md(m.edited && m.text === 'Send' ? 'Send, with your edits' : m.text));
    if (m.q?.email) body.append(Object.assign(document.createElement('p'), { textContent: `Email to ${m.q.email.draft.to}: ${m.q.email.draft.subject}` }));
    if (m.q?.answer) body.append(Object.assign(document.createElement('p'), { textContent: !m.q.choices || m.q.choices.includes(m.q.answer) ? `You chose ${m.q.answer}${m.q.edit ? ', with your changes' : ''}.` : `Q${m.q.n}: you answered in your own words.` }));
    if (m.files?.length) body.append(figures(m.files)); // in the Backpack: a picture as a small print, else the clip and name; each opens it
    return li;
  }));
  if (end) logbook.scrollTop = logbook.scrollHeight;
}

// ----- the box: the message at the pointer, as the Log has its words (markdown, md.js's safe subset), its files, an email
// draft's recipient, the answer a question got; an open question adds its choices, an open email draft its Send · Edit · Not now.
// Rebuilt only when what it shows changes (a screen reader would read it again)
const openQ = m => (m.q?.status === 'open' && !m.cancelled && (!m.q.email || v.email?.m.id === m.id) ? m.q : null);
const ctlKey = m => { const q = openQ(m); return q ? `${q.id}${q.email ? `:${v.email.state}:${editing}` : ''}:${replyTo === q.id}` : m.noReply ? 'term' : ''; };
const keyOf = m => [m.id, m.text, m.q?.status, m.q?.answer, m.q?.answeredAt, m.q?.edit ? 'e' : '', (m.files || []).map(f => f.id).join('.'), ctlKey(m)].join('|');
function words(m) {
  const frag = document.createDocumentFragment();
  if (m.text) frag.append(md(m.text));
  if (m.q?.email) frag.append(Object.assign(document.createElement('p'), { className: 'chose', textContent: `Email to ${m.q.email.draft.to}: ${m.q.email.draft.subject}` }));
  if (m.q?.answer) frag.append(Object.assign(document.createElement('p'), { className: 'chose', textContent: !m.q.choices || m.q.choices.includes(m.q.answer) ? `You chose ${m.q.answer}${m.q.edit ? ', with your changes' : ''}.` : `Q${m.q.n}: you answered in your own words.` }));
  if (m.files?.length) frag.append(figures(m.files, { onLoad: () => mark(msgEl) })); // in the Backpack: a picture as a print, else the clip and name
  const c = controls(m);
  if (c) frag.append(c);
  return frag;
}
let shownKey = null, shownId = null, shownMsg = null; // shownMsg: the message in the box (Read this says it)
function renderBox() {
  const rs = rowsNow();
  const i = at ? rs.findIndex(m => m.id === at) : -1, m = awaiting ? null : rs[i] ?? null;
  // Nothing of Vega's yet (or the thread not here yet): the hello. A send waiting on Vega with the status gone (its turn ended
  // with nothing said here): say it went
  const show = m ?? (awaiting ? null : { id: 'hello', from: 'billion', text: HELLO });
  const idle = !!awaiting && live.hidden;
  // An open email draft's choices stay under whatever the box shows: its letters are up, and only Send or Not now decide it
  const mail = v.email?.state === 'open' && show?.id !== v.email.m.id ? v.email.m : null;
  const key = (show ? keyOf(show) : idle ? 'sent' : 'waiting') + (mail ? `|${ctlKey(mail)}` : '');
  if (key !== shownKey) {
    const moved = (show?.id ?? null) !== shownId;
    shownKey = key;
    shownId = show?.id ?? null;
    shownMsg = show;
    renderOnce();
    msgEl.replaceChildren(...(show ? [words(show)] : idle ? [Object.assign(document.createElement('p'), { className: 'chose', textContent: 'Sent. Nothing back from me yet.' })] : []), ...(mail ? [controls(mail)] : []));
    msgEl.hidden = !show && !idle && !mail;
    msgEl.dataset.id = show && show.id !== 'hello' ? show.id : '';
    if (moved) { msgEl.scrollTop = 0; msgEl.classList.remove('came'); void msgEl.offsetWidth; msgEl.classList.add('came'); if (show) readShown(show); } // it fades up: the box moved
    keyed(moved);
  }
  mark(msgEl);
  renderYours(rs, m);
  const n = ahead(rs).length;
  hint.hidden = !n;
  hint.dataset.count = n;
  hint.querySelector('.pg').textContent = n ? `Next (${n})` : '';
}
// Your box over Vega's: while the box waits on Vega (the status), what you sent; else your message the shown one answers (its
// replyTo, which the server binds to the message of yours its turn took in). One of Vega's own (a cycle, a routine): none
let yoursKey = null;
function renderYours(rs, m) {
  const own = m?.replyTo ? rs.find(x => x.id === m.replyTo && x.from === 'owner') : null;
  // While it waits on Vega, your words as sent; once the thread has them, its copy (the files' Backpack links)
  const mine = awaiting?.box?.nonce ? rs.find(x => x.utterance === `chat-${awaiting.box.nonce}`) : null;
  const of = m => ({ text: m.text, note: leadOf(m), files: m.files, id: m.id });
  const box = mine ? of(mine) : awaiting ? awaiting.box : own ? of(own) : null;
  const key = box ? JSON.stringify([box.id ?? 'sending', box.text, box.note, (box.files || []).map(f => f.id ?? f.name)]) : '';
  if (key === yoursKey) return;
  yoursKey = key;
  yours.querySelectorAll('.you').forEach(el => { release(el); el.remove(); });
  if (!box) return;
  const el = yourBox(box.text, box.note, box.files);
  yours.append(el);
  clamped(el);
}
// What a message of yours answers, over its box: the question or note, as the Log names it
const leadOf = m => {
  const what = m.re ? `Your answer to Q${m.re}` : m.reNote ? `Your reply to note${m.reNote.num ? ` ${m.reNote.num}` : ''}` : '';
  const about = (m.re ? m.reQ?.about : m.reNote?.about) || '';
  return what && about ? `${what} · ${about}` : what;
};
// Your box: what you said, its first lines, with Show all when there is more. Plain text, never parsed. note: a line over it
// ("Your answer to Q2"). files: what went with it, under the words; files alone, no words, is a box too
function yourBox(text, note = '', files = []) {
  const el = document.createElement('div');
  el.className = 'you';
  el.innerHTML = '<b>You</b><small></small><p></p><button class="more" type="button" aria-expanded="false" hidden>Show all</button>';
  el.querySelector('p').textContent = text || '';
  if (note) Object.assign(el.querySelector('small'), { textContent: note, title: note }); else el.querySelector('small').remove();
  attach(el, files);
  return el;
}
// The box's files: the clip and the name, opening it in the Backpack once the server has it; an image shows small too.
// files: the thread's ({ id, name, type }), or while sending the File itself, shown from an object URL that goes with the box
const isImage = f => /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(f.type || '');
function attach(el, files) {
  if (!files?.length) return;
  const ul = document.createElement('ul');
  ul.className = 'att';
  ul.ariaLabel = 'Attached';
  for (const f of files) {
    const li = document.createElement('li');
    const href = f.id ? `/backpack/${encodeURIComponent(f.id)}/${encodeURIComponent(f.name)}` : '';
    const a = href ? Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noopener noreferrer' }) : document.createElement('span');
    a.className = 'file';
    a.title = f.size ? `${f.name}, ${fileSize(f.size)}` : f.name;
    if (isImage(f)) {
      const src = f instanceof Blob ? URL.createObjectURL(f) : href;
      if (f instanceof Blob) (el.urls ??= []).push(src);
      if (src) a.append(Object.assign(document.createElement('img'), { className: 'thumb', src, alt: '', decoding: 'async' }));
    }
    const name = Object.assign(document.createElement('span'), { className: 'nm', textContent: f.name });
    a.append(Object.assign(document.createElement('i'), { className: 'i i-clip' }), name);
    li.append(a);
    ul.append(li);
  }
  el.querySelector('.more').before(ul);
}
function release(el) { el.urls?.forEach(u => URL.revokeObjectURL(u)); el.urls = null; }
const clamped = el => { const p = el.querySelector('p'); el.querySelector('.more').hidden = p.scrollHeight <= p.clientHeight + 1; };
yours.addEventListener('click', e => {
  const b = e.target.closest('.more');
  if (!b) return;
  const on = b.parentElement.classList.toggle('open');
  b.setAttribute('aria-expanded', on);
  b.textContent = on ? 'Show less' : 'Show all';
});
addEventListener('resize', () => { yours.querySelectorAll('.you:not(.open)').forEach(clamped); mark(msgEl); });
// Next: the hint, Enter on an empty input or with nothing focused, a tap on the box (not on its links, buttons or a selection)
hint.addEventListener('click', () => { next(); });
if (!keyboard) hint.querySelector('kbd').textContent = 'Tap';
say.addEventListener('click', e => {
  if (e.target.closest('a, button, input, textarea, [contenteditable], .fig') || String(getSelection()).trim() || hint.hidden) return;
  next();
});
addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.repeat || e.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || termEl.open || hint.hidden) return;
  if (e.target.closest?.('a, button, input, textarea, select, [contenteditable], .picks') || document.querySelector('dialog[open], :popover-open')) return;
  e.preventDefault(); // mock.js puts the cursor in the input on Enter, unless the key was taken
  next();
});

// ----- a question in the box: its choices (the recommended one first and marked), Reply in your own words, Dismiss. Number keys
// pick them (never while typing). An email draft: Send · Edit · Not now, and your own words
const CHOICE_WHAT = { Send: to => `Goes to ${to} now.`, Edit: () => 'Puts your cursor in the draft.', 'Not now': () => 'Stays a draft.' };
function controls(m) {
  const q = openQ(m);
  if (!q) {
    if (!m.noReply) return null;
    const box = Object.assign(document.createElement('div'), { className: 'picks' }); // a turn of yours ended without its words reaching Home: they are in the terminal
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: 'Open terminal' });
    b.onclick = () => termTool.click();
    box.append(b);
    return box;
  }
  const box = document.createElement('div');
  box.className = 'picks';
  box.setAttribute('role', 'group');
  box.ariaLabel = `Your answer to Q${q.n}`;
  const ready = armed();
  const choices = q.email ? (editing ? ['Send', 'Not now'] : ['Send', 'Edit', 'Not now']) : [...(q.choices || [])].sort((a, b) => (b === q.recommended) - (a === q.recommended));
  const rec = q.email ? 'Send' : q.recommended;
  choices.forEach((c, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pick';
    b.innerHTML = '<kbd></kbd><strong></strong>';
    b.querySelector('kbd').textContent = i + 1;
    b.querySelector('strong').textContent = c;
    if (q.email) b.title = CHOICE_WHAT[c](q.email.draft.to);
    if (c === rec) { b.classList.add('rec'); b.querySelector('strong').insertAdjacentHTML('afterend', ' <em class="rec-mark">Recommended</em>'); }
    b.onclick = ev => {
      if (!ready() || box.classList.contains('sent')) return;
      // A tap focuses the draft in the tap itself (a phone raises its keyboard only then); the 2 key after its keystroke
      if (q.email && c === 'Edit') { editing = true; render(); if (ev.detail > 0) placeCaretAtEnd(draftEl); else setTimeout(() => placeCaretAtEnd(draftEl)); return; }
      box.classList.add('sent');
      if (replyTo === q.id) unreply();
      undoAnswer = { id: q.id, undo: onSend({ text: c, note: `Your answer to Q${q.n}` }) }; // an answer is a send
      let went, len = c.length; // the pour's size: the length of what is sent (the draft, for an email's Send)
      if (q.email) { const text = draftText(); len = text.length; keepEdit(q, null); went = server.answer(q.id, c, text); editing = false; } else went = server.answer(q.id, c);
      if (went) colony?.pourSoon(len); // and pours as one, once it has gone: a choice, or an email draft's Send or Not now
    };
    box.append(b);
  });
  const own = Object.assign(document.createElement('button'), { type: 'button', className: 'btn own', textContent: 'Reply in your own words' });
  own.setAttribute('aria-pressed', replyTo === q.id);
  own.onclick = () => { if (!ready()) return; if (replyTo === q.id) { unreply(); render(); return; } replyTo = q.id; render(); mine(true, `Your answer to Q${q.n}`); input.focus(); };
  box.append(own);
  if (!q.email) {
    const dismiss = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: 'Dismiss' });
    dismiss.onclick = () => { if (!ready()) return; box.classList.add('sent'); hush(); if (replyTo === q.id) unreply(); server.dismiss(q.id); }; // Vega isn't told: no reply to wait for, the box stays
    box.append(dismiss);
  }
  return box;
}
// A question newly in the box while the input is empty: the keys go to its choices (focus leaves the input), so 1, 2… answer it
// at once; Enter or / goes back to the input (mock.js), and typing there is never taken
function keyed(moved) {
  const g = msgEl.querySelector('.picks[role=group]');
  if (!g || !moved) return;
  if (keyboard && document.activeElement === input && !input.value.trim()) { g.tabIndex = -1; g.focus({ preventScroll: true }); }
}
// Choices holding the keys: a number picks (below), Esc goes to the menu (mock.js); Enter, / or any other letter goes back to the
// input, the letter typed into it, and never reaches the menu's keys
msgEl.addEventListener('keydown', e => {
  if (!e.target.matches('.picks') || e.metaKey || e.ctrlKey || e.altKey || /^[1-9]$/.test(e.key)) return;
  if (e.key === 'Enter' || e.key === '/') { e.preventDefault(); e.stopPropagation(); input.focus(); }
  else if (e.key.length === 1) { e.stopPropagation(); input.focus(); } // the letter lands in the input
});
addEventListener('keydown', e => {
  if (!/^[1-9]$/.test(e.key) || e.repeat || e.metaKey || e.ctrlKey || e.altKey || termEl.open) return;
  if (e.target.closest('input, textarea, [contenteditable]') || !list.hidden) return; // a dialog's options (mock.js) have the keys then
  const b = msgEl.querySelector('.picks[role=group]')?.querySelectorAll('.pick')[e.key - 1]; // the first group's: an email's under a question is tapped
  if (b) { e.preventDefault(); b.click(); }
});
function unreply() { replyTo = null; mine(!form.classList.contains('wait')); }

// ----- the input: Enter sends what you typed, Shift+Enter is a new line
const clearInput = () => { input.value = ''; input.dispatchEvent(new Event('input')); };
// What you typed and haven't sent: kept for the tab, so going to Party and back (or a reload) finds it still in the input.
// Every change of the input fires 'input' (a send clears it, a failed send puts it back), so the draft follows. Works without storage
const DRAFT = 'sq.home.draft';
input.addEventListener('input', () => { try { if (input.value) sessionStorage.setItem(DRAFT, input.value); else sessionStorage.removeItem(DRAFT); } catch {} });
try { const d = sessionStorage.getItem(DRAFT); if (d && !input.value) { input.value = d; input.dispatchEvent(new Event('input')); } } catch {}
// The one-line hint at the keys (mock.js): Esc leaves the box for the menu. Only where there is a keyboard to press it on
const SAY = matchMedia('(hover: hover)').matches ? 'Say something to Vega · Esc for the menu' : 'Say something to Vega';
function mine(yes, hint) {
  form.classList.toggle('wait', !yes);
  room.classList.toggle('asking', yes);
  const q = replyTo && server.state.messages.find(m => m.q?.id === replyTo)?.q;
  input.placeholder = hint || (q ? `Your answer to Q${q.n}` : yes ? SAY : 'I\'ll answer this once I finish');
}
// The character listens while you compose: a key, or words typed on a phone's keyboard, with something in the box
const composing = () => { if (input.value.trim() && document.activeElement === input) figure?.typed(); };
input.addEventListener('keydown', e => { if (!e.metaKey && !e.ctrlKey && !['Enter', 'Escape', 'Tab', 'Shift', 'Alt', 'Meta', 'Control'].includes(e.key) || e.key === 'Enter' && e.shiftKey) composing(); });
input.addEventListener('input', e => { if (!input.value.trim()) figure?.untyped(); else if (e.isTrusted) composing(); });
input.addEventListener('blur', () => figure?.untyped());
input.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (input.value.trim() || picked.length) form.requestSubmit();
  else next(); // empty: Vega's next message, when there is one
});

// ----- the mic: dictation into the box (voice.js, Agent 007's), transcribed on the computer running Star Quest by whisper.cpp.
// Without it set up there the mic isn't in the row at all (Settings > Voice says what to run). Speech lands after what
// you typed; nothing is sent until you do.
// Click or tap toggles it, Esc stops it; Vega's terminal opening stops it too (the box is the only place it types)
// The server's voice setup: whether the mic and Read are there (whisper.cpp and Kokoro on it). Asked again a few times
// while it can't be had (the server busy or restarting after an Update), so one failed ask doesn't take them away
const voiceSetup = (async () => {
  for (let wait = 2000; ; wait = Math.min(wait * 2, 30_000)) {
    const s = await readVoiceSetup();
    if (s) return s;
    await new Promise(r => setTimeout(r, wait));
  }
})();
voiceSetup.then(aloud.useServer);
// echo: deaf while Read aloud speaks, so Vega's own voice from the speakers isn't typed into the box; pressing the mic
// over it stops the voice (as a send does) and listens at once
const mic = dictation({ button: form.querySelector('.mic'), input, pill: form.querySelector('.heard'), status: $('#voice-status'), setup: voiceSetup,
  echo: { speaking: aloud.speaking, onChange: aloud.onReadChange, interrupt: () => hush() },
  refocus: () => { if (matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true }); } }); // a phone's keyboard stays down while you talk

// ----- attachments: the clip picks files, a paste or a drop adds them; each shows as a chip over the input until sent, × takes it off.
// They go with the message, and land in the Backpack
const MAX_BYTES = 25 * 1024 * 1024; // server/backpack.js's MAX_FILE_BYTES
let picked = [];
const pickedEl = $('.picked'), chooser = form.querySelector('input[type=file]');
// Picked and not sent, the files are kept in IndexedDB as the draft is in sessionStorage: an update restarts the
// server and reloads the page, and they come back as chips. Cleared once a send goes through. Works without it.
const PICKED_DB = 'sq.home', PICKED_KEY = 'picked';
const pickedStore = mode => new Promise((ok, fail) => {
  const req = indexedDB.open(PICKED_DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('files');
  req.onerror = () => fail(req.error);
  req.onsuccess = () => { const db = req.result, tx = db.transaction('files', mode); tx.oncomplete = tx.onabort = () => db.close(); ok(tx.objectStore('files')); };
});
// One write at a time, in order, each resolving once committed: the last picked is what stays
let keeping = Promise.resolve();
const keepPicked = files => (keeping = keeping.then(() => pickedStore('readwrite').then(st => new Promise(ok => {
  const tx = st.transaction;
  tx.addEventListener('complete', ok); tx.addEventListener('abort', ok); tx.addEventListener('error', ok);
  if (files.length) st.put([...files], PICKED_KEY); else st.delete(PICKED_KEY);
}))).catch(() => {}));
// store: false while a send is out (the files are kept until it goes through, then keepPicked runs)
function renderPicked(store = true) {
  if (store) keepPicked(picked);
  pickedEl.hidden = !picked.length;
  pickedEl.replaceChildren(...picked.map((f, i) => {
    const li = document.createElement('li');
    li.className = 'memo';
    li.title = `${f.name}, ${fileSize(f.size)}`;
    li.innerHTML = '<i class="i i-clip"></i><span class="text"></span><button class="drop" type="button"><i class="i i-x"></i><span class="vh"></span></button>';
    li.querySelector('.text').textContent = f.name;
    li.querySelector('.vh').textContent = `Take off ${f.name}`;
    li.querySelector('.drop').onclick = () => { picked.splice(i, 1); renderPicked(); input.focus(); };
    return li;
  }));
}
// Back from before a reload: under anything picked since
pickedStore('readonly').then(st => new Promise(ok => { const r = st.get(PICKED_KEY); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); }))
  .then(kept => {
    if (!Array.isArray(kept) || !kept.length) return;
    const back = kept.filter(f => f instanceof Blob).map(f => f instanceof File ? f : new File([f], f.name || 'file', { type: f.type }));
    picked = [...back, ...picked.filter(f => !back.some(p => p.name === f.name && p.size === f.size))];
    renderPicked();
  }).catch(() => {});
const pick = files => { picked.push(...[...files].filter(f => !picked.some(p => p.name === f.name && p.size === f.size))); renderPicked(); };
form.querySelector('.attach').addEventListener('click', () => chooser.click());
chooser.addEventListener('change', () => { pick(chooser.files); chooser.value = ''; input.focus(); });
input.addEventListener('paste', e => { if (e.clipboardData?.files.length) { e.preventDefault(); pick(e.clipboardData.files); } });
// Files dragged onto the page, anywhere, are attached; a missed drop must never open the file in the tab. Only a drag that carries files
// is taken over: text dragged into the input still inserts as before. The form shows a drop target while files are over the page.
{
  const hasFiles = e => [...(e.dataTransfer?.types ?? [])].includes('Files');
  let over = 0;
  const clear = () => { over = 0; form.classList.remove('dropping'); };
  addEventListener('dragenter', e => { if (hasFiles(e)) { e.preventDefault(); over++; form.classList.add('dropping'); } });
  addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; form.classList.add('dropping'); } });
  addEventListener('dragleave', e => { if (hasFiles(e) && --over <= 0) clear(); });
  addEventListener('dragend', clear);
  addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); clear();
    if (e.dataTransfer.files.length) { pick(e.dataTransfer.files); input.focus(); }
  });
}
const base64 = f => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = () => fail(r.error); r.readAsDataURL(f); });

let replyTo = null; // the open question "Reply in your own words" is answering
// { key, nonce, again } of a send that failed: key is the words and the files; again: sent once more when the connection is back.
// Kept in sessionStorage with the draft, so a send retried after the reload an update brings keeps its nonce too
const UNSENT = 'sq.home.unsent';
let unsent = (() => { try { const u = JSON.parse(sessionStorage.getItem(UNSENT)); return u?.key && u?.nonce ? { key: u.key, nonce: u.nonce, again: false } : null; } catch { return null; } })();
const setUnsent = u => { unsent = u; try { if (u) sessionStorage.setItem(UNSENT, JSON.stringify(u)); else sessionStorage.removeItem(UNSENT); } catch {} };
let encoding = false; // the files are being read: a second Enter must not send them twice
let lastSaid = null; // the words of your last send, for the step paper until the thread has them
let expecting = null; // { nonce, at }: you said it here and it hasn't settled yet (the server has it and Vega is on it, it waits, or Vega answered).
// { id, at }: a message of yours sent from elsewhere that Home took up (takeUp), just given: the same On it… until it settles
const expected = () => expecting && server.state.messages.find(m => (expecting.id ? m.id === expecting.id : m.utterance === `chat-${expecting.nonce}`));
// A send gets an answer in the world: on a desktop, over a theme's scene with plots, tokens pour from the chat into the site of
// the project Vega works on for it (public/colony.js; #25's ship per send is gone: owner 12/7, "It doesn't need to send a
// rocket for every message I send"). Decoration only; never on a phone, and nothing moves with reduced motion
const set = room.querySelector('.set');
let art = null; // { src, img }: the scene, loaded for its size
const sceneArt = () => {
  const src = window.starQuestTheme?.theme?.scene?.src;
  if (src && art?.src !== src) { art = { src, img: new Image() }; art.img.src = src; }
  return src ? art.img : null;
};
if (matchMedia('(min-width: 761px)').matches) sceneArt(); // its size ready for the colony; a phone never shows it
// The colony on the scene's plots: a district per project, built up as its tokens are spent. The pour leaves from the box's
// top edge where Vega sits beside its tag (or the box's middle while Vega steps out of a tall box)
const pourFrom = () => {
  const plate = room.querySelector('.plate')?.getBoundingClientRect(), av = room.querySelector('.avatar');
  if (!plate?.width) return null;
  const a = av && getComputedStyle(av).visibility !== 'hidden' ? av.getBoundingClientRect() : null;
  return { x: a?.width ? a.left + a.width / 2 : plate.left + plate.width / 2, y: plate.top };
};
const colony = set && createColony({ set, art: () => (matchMedia('(min-width: 761px)').matches ? sceneArt() : null), total: room.querySelector('.colony-total'), source: pourFrom });
// the art resized, or the box grew or shrank (the pour leaves from its top edge)
if (colony) { const ro = new ResizeObserver(() => colony.layout()); ro.observe(set); const plate = room.querySelector('.plate'); if (plate) ro.observe(plate); }
form.addEventListener('submit', async e => {
  e.preventDefault();
  const text = input.value.trim(), sending = [...picked];
  if ((!text && !sending.length) || encoding) return;
  if (sending.length && replyTo) return oops('Attach files to a message of your own, not to an answer.');
  if (sending.reduce((n, f) => n + f.size, 0) > MAX_BYTES) return oops('Those files come to more than 25 MB. Send fewer at a time.');
  let files;
  encoding = true;
  try { files = await Promise.all(sending.map(async f => ({ name: f.name, type: f.type, data: await base64(f) }))); } catch { return oops('One of those files couldn\'t be read.'); } finally { encoding = false; }
  const key = JSON.stringify([text, sending.map(f => [f.name, f.size])]);
  picked = [];
  renderPicked(false);
  // Sent again after a dropped connection, the same words keep their nonce: if the server had them already, it won't take them twice
  const answers = replyTo, nonce = unsent?.key === key ? unsent.nonce : Math.random().toString(36).slice(2, 12);
  setUnsent(null);
  oops('');
  hush(); // a send stops the voice, and what waited to be read is not read
  if (answers) unreply();
  clearInput();
  const along = draftAlong(), mailAnswer = answers && answers === along.draft;
  const sent = server.say(text, { answers, nonce, files, ...(answers && !mailAnswer ? {} : along) });
  expecting = { nonce, at: new Date().toISOString() };
  // A send moves the box on (rules 3, 5)
  const q = answers && server.state.messages.find(m => m.q?.id === answers)?.q;
  lastSaid = { text, files: sending };
  const undo = onSend({ text, note: q ? `Your answer to Q${q.n}` : '', files: sending, nonce });
  render();
  const r = await sent;
  if (!r.error) { colony?.pourSoon(text.length); keepPicked(picked); return; } // gone through (tokens start to pour): only what was picked since is kept
  // The connection died under it: it may have arrived, so it goes once more, with its nonce, when the socket is back
  const again = !!r.dropped && !answers;
  setUnsent({ key, nonce, again });
  if (!picked.length) { picked = sending; renderPicked(); } // not sent: the files are back on the input
  if (!input.value) { input.value = text; input.dispatchEvent(new Event('input')); }
  if (expecting?.nonce === nonce) expecting = null;
  undo(); // not sent: the box shows what it showed
  if (answers && server.state.messages.some(m => m.q?.id === answers && m.q.status === 'open')) { replyTo = answers; mine(true); }
  render();
  oops(again ? `${r.error} It goes again once the connection is back.` : r.error);
});
// A send the connection dropped, sent once more when it is back (Agent 007's "a send is never lost or doubled",
// public/modules/ws.js). Its nonce rides with it, so if the server had it already, it isn't taken twice. Only while
// the words and files on the input are still that send's: edited, it is yours to send.
let wasConnected = null;
function resend(state) {
  const back = state.connected && wasConnected === false;
  wasConnected = state.connected;
  if (!back || !unsent?.again) return;
  unsent.again = false;
  if (!replyTo && JSON.stringify([input.value.trim(), picked.map(f => [f.name, f.size])]) === unsent.key) form.requestSubmit();
}
// Something didn't go through: said in the box, until the next send
function oops(text) {
  oopsEl.textContent = !text ? '' : text.startsWith('Not') ? text : `Not sent: ${text}`;
  oopsEl.hidden = !text;
}

// ----- the Queue: a paper beside What I'm doing (the Said and Written Rule: it is what you left written down for Vega). Only the
// messages waiting, numbered, oldest first: the one Vega is on is not queued. × withdraws one, a click on it puts it back in the
// input. It shows only while something waits. On a phone it is the one on top and "n more"
const labelOf = m => m.text || (m.files || []).map(f => f.name).join(', '); // files alone: their names
function renderQueue(items) {
  const ids = new Set(items.map(m => m.id));
  [...notes.children].forEach(li => { if (!ids.has(li.dataset.id)) li.remove(); });
  for (const m of items) {
    if (notes.querySelector(`[data-id="${CSS.escape(m.id)}"]`)) continue;
    const li = note.content.firstElementChild.cloneNode(true);
    li.dataset.id = m.id;
    li.dataset.text = m.text;
    li.querySelector('.text').textContent = li.title = labelOf(m);
    notes.append(li);
  }
  [...notes.children].forEach((li, i) => li.querySelector('.n').textContent = i + 1);
  const count = notes.children.length;
  lineup.hidden = !count;
  lineup.querySelector('.waiting').textContent = count ? `${count} waiting` : ''; // for a screen reader: the numbers say it on screen
  fold(); // "n more" on a phone, and whole rows only in a short window
}
moreQ.addEventListener('click', () => { lineup.classList.toggle('open'); render(); });
notes.addEventListener('click', e => {
  const li = e.target.closest('li');
  if (!li || !e.target.closest('.edit, .drop')) return;
  const edit = !!e.target.closest('.edit'), text = li.dataset.text ?? li.querySelector('.text').textContent;
  li.inert = true;
  // Back into the input only once it is withdrawn: if Vega already has it, sending it again would say it twice
  server.withdraw(li.dataset.id).then(r => {
    li.inert = false;
    if (r.error) return oops(r.delivered ? 'Too late to change that one: Vega has it already.' : r.error);
    if (edit) { input.value = text; input.dispatchEvent(new Event('input')); input.focus(); }
  });
});

// ----- the live line in the box: what Vega is doing while a message of yours waits, in Vega's own voice, set apart from
// speech: On it… until there is a real step to name, with its clock. then: a mark after the clock ("then yours": your message is
// next, behind what Vega is doing now). The same line says when there is no connection, Vega is down, or stuck on a dialog
let ticking = null;
function status(text, since, then = '') {
  room.classList.add('busy');
  if (!lineEl.matches('.status') || lineEl.textContent !== text) {
    lineEl.className = 'line status';
    lineEl.textContent = text;
  }
  const tail = then ? ` · ${then}` : '';
  if (ticking?.since === since && subEl.querySelector('time')) {
    const m = subEl.querySelector('.then');
    if (m.textContent !== tail) m.textContent = tail;
    return;
  }
  subEl.innerHTML = '<time aria-hidden="true">0:00</time><span class="then"></span>';
  subEl.querySelector('.then').textContent = tail;
  const t0 = since ? Date.parse(since) : Date.now(), time = subEl.querySelector('time');
  clearInterval(ticking?.id);
  const tick = () => { time.textContent = clock(Math.max(0, (Date.now() - t0) / 1000)); };
  tick();
  ticking = { id: setInterval(tick, 1000), since };
}
const stopTicking = () => { clearInterval(ticking?.id); ticking = null; };

// ----- the ledger: Vega's step log on paper, "What I'm doing": a row per finished step with how long it took, and in its heading
// which step Vega is on. The step itself and its clock are on the live line (status), said once. When the live line says something
// else while Vega works (a dialog, a notice, or nothing: Vega on its own work), the paper keeps the current step as its last row
// with its clock. steps: your message's, or those of a turn of Vega's own (v.own: the reason Star Quest started it, then its steps).
// hold: a usage limit's pause or a logout (holdText), a row of its own under the heading, whatever else is on the paper
const countEl = $('.ledger .at-step'), forEl = $('.ledger .for'), holdEl = $('.ledger .hold');
// lead: rows ahead of the steps that aren't steps of Vega's (an own turn's reason), left out of "Step n"
// on: the message of yours Vega is working on, quoted under the heading while your box doesn't show it (the box has a message in it)
function renderLedger(steps, since, { now = false, hold = null, lead = 0, on = null } = {}) {
  const shown = now ? steps : steps.slice(0, -1);
  ledger.hidden = !shown.length && !hold;
  papers.hidden = ledger.hidden && lineup.hidden && lettersEl.hidden; // the Queue paper beside it, or an email's letters, keep the column up on their own
  room.classList.toggle('working', !!shown.length || !lineup.hidden || !lettersEl.hidden || steps.length > 0); // the work pose from the first step, not from the first finished one; not for a pause alone
  countEl.textContent = steps.length > lead ? `Step ${steps.length - lead}` : '';
  forEl.hidden = !on || !shown.length;
  if (!forEl.hidden) { const label = labelOf(on), t = forEl.querySelector('span'); if (t.textContent !== label) t.textContent = forEl.title = label; }
  holdEl.hidden = !hold;
  ledger.classList.toggle('holding', !!hold); // mock.css: its hold row stays where the rest of the ledger gives way
  if (hold && (holdEl.querySelector('b').textContent !== hold.head || holdEl.title !== hold.line)) {
    holdEl.querySelector('b').textContent = hold.head;
    holdEl.querySelector('small').textContent = hold.more;
    holdEl.title = hold.line || '';
  }
  rows.replaceChildren(...shown.map((s, i) => {
    const li = document.createElement('li'), last = i === shown.length - 1 && now;
    const start = Date.parse(s.at || since), end = last ? null : Date.parse(steps[i + 1].at); // a finished step ends where the next began
    li.className = last ? 'now' : '';
    li.innerHTML = last ? '<i class="nib"></i><span></span><time aria-hidden="true"></time>' : '<i class="i i-tick"></i><span></span><time></time>';
    li.querySelector('span').textContent = s.text;
    li.querySelector('time').dataset.start = start;
    li.querySelector('time').textContent = clock(Math.max(0, ((end || Date.now()) - start) / 1000));
    return li;
  }));
  fold();
}
setInterval(() => rows.querySelectorAll('.now time').forEach(t => { const s = +t.dataset.start; if (s) t.textContent = clock(Math.max(0, (Date.now() - s) / 1000)); }), 1000);

// ----- the column in a short window: it ends a gap above Vega's box, and each sheet shows only whole rows.
// The Queue keeps its first waiting message, then as many more as fit, then "+n more", which opens the rest in place (the list
// scrolls inside the paper). What I'm doing keeps the newest finished steps; the oldest fold into "+n earlier steps".
// Space goes first to the Queue: What I'm doing gives up all but its last finished step, then the Queue its waiting ones, then the ledger
// the last finished step; then the column rises from level with Vega's hair to just under the nav, if that keeps the sheet, and last
// the ledger gives up the whole sheet. On a phone the CSS does it (the top one and "n more"; the last two steps)
const before = $('.ledger .before');
function fold() {
  const open = lineup.classList.contains('open'), count = notes.children.length, keep = 1; // the first waiting one always shows
  if (count - keep <= 0) lineup.classList.remove('open');
  moreQ.setAttribute('aria-expanded', lineup.classList.contains('open'));
  papers.querySelectorAll('.cut').forEach(el => el.classList.remove('cut'));
  before.hidden = true;
  papers.style.top = '';
  const fits = !phone.matches && !papers.hidden && !reading();
  papers.classList.toggle('fitted', fits);
  if (!fits) {
    papers.style.maxHeight = '';
    moreQ.hidden = count - keep <= 0;
    moreQ.textContent = open ? 'Fewer' : `${count - keep} more`;
    return;
  }
  if (!squeeze()) return;
  papers.style.top = 'min(var(--top), 6.5rem)'; // rising saves the ledger's sheet? Otherwise it goes back level with the hair
  if (squeeze()) { papers.style.top = ''; squeeze(); }
}
// one pass of the fold at the column's current top: true when even the ledger's current step didn't fit (so the sheet is cut)
function squeeze() {
  const open = lineup.classList.contains('open'), count = notes.children.length, keep = 1; // the first waiting one always shows
  papers.querySelectorAll('.cut').forEach(el => el.classList.remove('cut'));
  before.hidden = true;
  moreQ.hidden = !open;
  moreQ.textContent = 'Fewer';
  const top = papers.getBoundingClientRect().top;
  const floor = Math.min(...[dlg, dlg.querySelector('.tag')].map(el => el.getBoundingClientRect().top).filter(y => y > top));
  const space = Math.max(0, Math.floor(floor - top - 20)); // the Vega tag sits a little over its box
  papers.style.maxHeight = `${space}px`;
  const gap = parseFloat(getComputedStyle(papers).rowGap) || 0;
  const need = () => { const shown = [...papers.children].filter(c => c.getClientRects().length); return shown.reduce((h, c) => h + c.offsetHeight, 0) + gap * Math.max(0, shown.length - 1) + 4; }; // + the tilt of the sheets
  const tight = () => (open && notes.scrollHeight > notes.clientHeight + 1) || need() > space;
  const done = [...rows.children].filter(li => !li.classList.contains('now'));
  let early = 0, hid = 0;
  const earlier = left => { while (early < done.length - left && tight()) { done[early++].classList.add('cut'); before.hidden = false; before.textContent = `+${early} earlier step${early > 1 ? 's' : ''}`; } };
  const waiting = [...notes.children];
  earlier(1);
  while (!open && count - hid > keep && tight()) { waiting[count - 1 - hid++].classList.add('cut'); moreQ.hidden = false; moreQ.textContent = `+${hid} more`; }
  earlier(rows.querySelector('.now') ? 0 : 1); // at least one row stays: a heading over "+n earlier steps" alone says nothing
  if (!ledger.hidden && tight()) {
    if (!holdEl.hidden) { done.forEach(li => li.classList.add('cut')); before.hidden = true; return false; } // a pause is said nowhere else: the steps go, it stays
    ledger.classList.add('cut'); return true;
  }
  return false;
}
addEventListener('resize', fold);
document.fonts?.ready.then(fold);
const stepText = s => `${s.text.replace(/[.…\s]+$/, '')}…`; // its number is on What I'm doing

// ----- an email draft (show_email_draft): the email that came in on the left as a letter, Vega's draft on the right, which you
// can edit (Edit puts the cursor in it; Esc leaves it), a note under it. Its message in the box has Send · Edit · Not now. Your edits
// are kept in localStorage by the Gmail draft's id (a reload or a reconnect keeps them) until Send or Not now, which carry the text
// to the server (it goes to Vega only if it changed). Anything you say while the draft is open carries your changed text too, and
// your own words leave the draft open: only Send or Not now decide it (11/19). After Send the draft says Sending… until Vega's
// tell_user names it (sent_draft), then Sent. Plain text only: paste drops formatting. The letters are up while the latest
// draft is open, sending, or just sent (billion.js letters)
// Kept with the question it was typed on: when Vega shows the draft again (a new question, your changes in it), it starts from Vega's text
const EDITS = 'sq.home.email.'; // + the Gmail draft's id: { q: the question's id, text }, kept across reloads
const keptEdit = q => { try { const k = JSON.parse(localStorage.getItem(EDITS + q.email.draftId)); return k?.q === q.id && typeof k.text === 'string' ? k.text : null; } catch { return null; } };
const keepEdit = (q, text) => { try { if (text == null) localStorage.removeItem(EDITS + q.email.draftId); else localStorage.setItem(EDITS + q.email.draftId, JSON.stringify({ q: q.id, text })); } catch {} };
// The open draft's question id and your text in it, said along with a message from the box (the server keeps the text only if changed)
const draftAlong = () => { const q = v.email?.state === 'open' ? v.email.q : null, edit = q && keptEdit(q); return edit != null ? { draft: q.id, edit } : {}; };
// Letter text: a <p> per paragraph (blank lines split them); a paragraph holding one of asks is numbered and its words underlined
function letterText(el, body, asks = []) {
  const words = a => new RegExp(a.trim().split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'i');
  const marked = new Set();
  el.replaceChildren(...body.split(/\n{2,}/).map(para => {
    const p = document.createElement('p');
    const k = asks.findIndex((a, i) => a && !marked.has(i) && words(a).test(para));
    if (k < 0) { p.textContent = para; return p; }
    marked.add(k);
    const hit = para.match(words(asks[k])), span = document.createElement('span');
    span.append(para.slice(0, hit.index), Object.assign(document.createElement('mark'), { textContent: hit[0] }), para.slice(hit.index + hit[0].length));
    p.className = 'asked';
    p.append(Object.assign(document.createElement('b'), { className: 'ask', contentEditable: 'false', ariaHidden: 'true' }), span);
    p.firstChild.dataset.n = k + 1;
    return p;
  }));
}
// What the draft says now, as plain text: paragraphs split by a blank line (the numbers are drawn by CSS, so not in it)
const draftText = () => draftEl.innerText.replace(/ /g, ' ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
let mailShown = null, editing = false; // mailShown: the question id (and state) the letters show
function renderMail() {
  const e = v.email;
  const was = !lettersEl.hidden;
  lettersEl.hidden = !e;
  room.classList.toggle('mailing', !!e);
  if (!e) { mailShown = null; editing = false; if (was) fold(); return; }
  const { q, state } = e, mail = q.email, key = `${q.id} ${state}`;
  if (mailShown === key) return;
  const fresh = !mailShown?.startsWith(q.id);
  mailShown = key;
  if (fresh) { editing = false; openCame(false); lettersEl.scrollTop = 0; } // a new draft: its email folded again on a phone, the column at the draft's top
  const asks = mail.asks || [];
  cameEl.hidden = !mail.incoming;
  lettersEl.classList.toggle('solo', !mail.incoming);
  lettersEl.ariaLabel = mail.incoming ? `${mail.incoming.from}'s email and my drafted answer` : `My draft email to ${mail.draft.to}`;
  if (mail.incoming) {
    cameEl.querySelector('.from').textContent = mail.incoming.from;
    cameEl.querySelector('.org').textContent = mail.incoming.org ? `, ${mail.incoming.org}` : '';
    cameEl.querySelector('time').textContent = mail.incoming.time || '';
    cameEl.querySelector('h2').textContent = mail.incoming.subject;
    letterText(cameEl.querySelector('.text'), mail.incoming.body, asks.map(a => a.ask));
  }
  draftLetter.querySelector('.to').textContent = mail.draft.to;
  draftLetter.querySelector('h2').textContent = mail.draft.subject;
  draftLetter.querySelector('.ptag').textContent = state === 'sent' ? 'Sent' : state === 'sending' ? 'Sending…' : 'My draft, not sent';
  draftLetter.querySelector('time').textContent = state === 'sent' ? hhmm(q.sent) : '';
  draftLetter.classList.toggle('gone', state !== 'open');
  const note = draftLetter.querySelector('.note');
  note.textContent = mail.note || '';
  note.hidden = !mail.note;
  // Your text while it's yours to change (kept for the tab, else the edit the server has since your own words on it), else what went: your edit or Vega's
  const text = state === 'open' ? keptEdit(q) ?? q.edit ?? mail.draft.body : q.edit ?? mail.draft.body;
  if (fresh || state !== 'open') letterText(draftEl, text, asks.map(a => a.answer));
  try { draftEl.contentEditable = state === 'open' ? 'plaintext-only' : 'false'; } catch { draftEl.contentEditable = 'true'; } // without plaintext-only, the paste handler keeps it plain
  draftEl.ariaReadOnly = state !== 'open';
  if (state !== 'open') editing = false;
  fold();
  scrolled();
}
// On a phone the email that came in folds under the draft to its header; Read it opens it in place (mock.css)
const unfold = cameEl.querySelector('.unfold');
function openCame(open) {
  cameEl.classList.toggle('open', open);
  unfold.ariaExpanded = open;
  unfold.textContent = open ? 'Fold it' : 'Read it';
  scrolled();
}
unfold.addEventListener('click', () => {
  const open = !cameEl.classList.contains('open');
  openCame(open);
  if (open) cameEl.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});
// More of the letters below than the column shows: its bottom edge fades (mock.css .letters.cut-off)
const scrolled = () => lettersEl.classList.toggle('cut-off', !lettersEl.hidden && lettersEl.scrollTop + lettersEl.clientHeight < lettersEl.scrollHeight - 4);
lettersEl.addEventListener('scroll', scrolled, { passive: true });
new ResizeObserver(scrolled).observe(lettersEl);
draftEl.addEventListener('input', () => { if (v.email?.state === 'open') keepEdit(v.email.q, draftText()); });
// Plain text only: a paste or a drop goes in as its text, never its formatting
const plainIn = text => { if (text) document.execCommand('insertText', false, text.replace(/\r\n?/g, '\n')); };
draftEl.addEventListener('paste', e => { e.preventDefault(); plainIn(e.clipboardData?.getData('text/plain')); });
draftEl.addEventListener('drop', e => { e.preventDefault(); plainIn(e.dataTransfer?.getData('text/plain')); });
// Esc leaves the draft for its choices in the box (when the box is on it), whose number keys work again; a click on it goes back in
draftEl.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing) return;
  e.preventDefault();
  e.stopPropagation();
  draftEl.blur();
  const picks = v.email && msgEl.dataset.id === v.email.m.id ? msgEl.querySelector('.picks') : null;
  (picks?.querySelector('.pick') ?? msgEl).focus({ preventScroll: true });
});
// Clicking into the draft is editing it: its choices become Send and Not now
const intoDraft = () => { if (v.email?.state === 'open' && !editing) { editing = true; render(); } };
draftEl.addEventListener('focus', intoDraft);
draftEl.addEventListener('beforeinput', intoDraft); // typing in it is editing it, however the cursor got there
function placeCaretAtEnd(el) {
  el.focus({ preventScroll: true });
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  // where the cursor is, the draft's end, not its top; on a phone high in the column, clear of the keyboard that comes up over the bottom
  (el.lastElementChild || el).scrollIntoView({ block: phone.matches ? 'start' : 'nearest' });
}

// ----- a Claude Code dialog Vega's terminal is stopped on (server/screen.js): the live line says so, quotes the question,
// and its options are buttons under it that press the keys that pick them in its terminal (dialog-answer). Open terminal is there too
let stuckOn = null; // the dialog id whose options are showing
function stuck(d) {
  room.classList.remove('busy');
  if (!lineEl.matches('.stuck') || lineEl.dataset.id !== d.id) {
    lineEl.className = 'line stuck';
    lineEl.dataset.id = d.id;
    lineEl.textContent = 'I\'m stuck on a Claude Code question:';
    if (d.question) lineEl.append(Object.assign(document.createElement('p'), { className: 'asked', textContent: d.question }));
    if (!d.options.length) lineEl.append(' It has no buttons here: answer it in my terminal.');
  }
  if (ticking?.since !== `stuck ${d.since}` || !subEl.querySelector('time')) {
    subEl.innerHTML = 'Waiting <time></time>';
    const time = subEl.querySelector('time');
    clearInterval(ticking?.id);
    const tick = () => { time.textContent = clock(Math.max(0, (Date.now() - d.since) / 1000)); };
    tick();
    ticking = { id: setInterval(tick, 1000), since: `stuck ${d.since}` };
  }
  if (stuckOn !== d.id) {
    stuckOn = d.id;
    also.hidden = false;
    list.hidden = !d.options.length; // a question only its Notification hook told of (server/asks.js): answered in the terminal
    list.classList.add('dialog');
    list.replaceChildren(...d.options.map((label, i) => {
      const li = document.createElement('li');
      li.innerHTML = '<button class="choice" type="button"><kbd></kbd><strong></strong></button>';
      li.querySelector('kbd').textContent = i + 1;
      li.querySelector('strong').textContent = label;
      return li;
    }));
    also.innerHTML = '<button class="btn" type="button">Open terminal</button>';
    const ready = armed();
    list.querySelectorAll('.choice').forEach((b, i) => {
      b.onclick = () => {
        if (!ready() || list.classList.contains('sent')) return;
        list.classList.add('sent');
        list.querySelectorAll('.choice').forEach(c => { c.disabled = true; });
        server.answerDialog(d.id, i);
        setTimeout(() => { if (stuckOn === d.id) { list.classList.remove('sent'); list.querySelectorAll('.choice').forEach(c => { c.disabled = false; }); } }, 4000); // still there: it didn't take
      };
    });
    also.firstChild.onclick = () => termTool.click();
  }
}
function unstick() {
  if (!stuckOn) return;
  stuckOn = null;
  delete lineEl.dataset.id;
  list.classList.remove('dialog', 'sent');
  list.hidden = also.hidden = true;
  list.replaceChildren();
  also.replaceChildren();
}
// ----- Vega's Claude Code exited and the server restarts it after a wait (status.down): the live line says when, with Start now
let downSince = null; // the down state whose Start now is showing
const CANT_START = {
  missing: { line: 'I can\'t start: Claude Code isn\'t installed on this computer.', sub: ['Install it from ', ['claude.com/claude-code', 'https://claude.com/claude-code'], ' and run claude once in a terminal to sign in, then press Start now. What you send waits for me.'] },
  'signed-out': { line: 'I can\'t start: Claude Code isn\'t signed in.', sub: ['Run claude in a terminal and sign in, then press Start now. What you send waits for me.'] },
};
function downed(d) {
  room.classList.remove('busy');
  // Claude Code missing or never signed in (server/billion.js, claudePreflight): what to do, not a countdown
  const cant = CANT_START[d.why];
  lineEl.className = `line status down${cant ? ' cant' : ''}`;
  const say = () => { lineEl.textContent = cant ? cant.line : `I've stopped; ${restartIn(d)}`; };
  if (cant) { clearInterval(ticking?.id); ticking = null; say(); }
  else if (ticking?.since !== `down ${d.restartAt}`) {
    clearInterval(ticking?.id);
    say();
    ticking = { id: setInterval(say, 1000), since: `down ${d.restartAt}` };
  }
  if (cant) subEl.replaceChildren(...cant.sub.map(p => (typeof p === 'string' ? p : Object.assign(document.createElement('a'), { textContent: p[0], href: p[1], target: '_blank', rel: 'noopener' }))));
  else subEl.textContent = d.attempt > 1 ? `My Claude Code exited ${d.attempt} times in a row. What you send waits for me.` : 'My Claude Code exited. What you send waits for me.';
  if (downSince !== d.since) {
    downSince = d.since;
    list.hidden = true;
    also.hidden = false;
    also.innerHTML = '<button class="btn" type="button">Start now</button>';
    also.firstChild.onclick = e => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'Starting…'; server.startBillion(); };
  }
}
function undown() {
  if (downSince === null) return;
  downSince = null;
  stopTicking();
  also.hidden = true;
  also.replaceChildren();
}

// A usage limit or a logout (server/agent-watch.js): Star Quest prompts nothing of its own until it clears (Vega's cycles, new
// workers, the auto-continues). A status, not speech: a row on the step paper (renderLedger), never in the box, whose
// replies and questions still show when they come (11/26: the owner had switched Vega to another model, and it went on answering).
// Worded for what is held, never as if Vega had stopped. The CLI's own line is the row's tooltip
const until = ms => {
  const d = new Date(ms), t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${t}`;
};
const holdText = h => (!h ? null : h.signedOut
  ? { head: 'Claude Code is signed out', more: 'Run claude in a terminal and type /login. Scheduled work and new workers wait until then.', line: h.line }
  : { head: `Paused until ${until(h.until)}`, more: 'Usage limit: scheduled work and new workers wait.', line: h.line });

// ----- from the server to the stage. The box is on the pointer's message (renderBox). The live line in it shows one of four things, or
// nothing: a notice (no connection, Vega not running), Vega down and restarting, a dialog Vega is stuck on, or a status while a
// message of yours waits (Vega is on it, or on its own work with yours next). Vega's own work alone (a turn you didn't start:
// v.own) puts nothing on the live line (11/26: "if I don't send anything ... don't change your message box"): its steps are on
// the step paper
let mode = '', wasFree = true, paperSince = null;
// The character's cues (figure): work as Vega starts on a message of yours, replyEnd once it is done and has said something since.
// cueMode: the mode last seen with the thread here (null before: a page opened, or back, mid-turn is no start)
let cueMode = null, owes = null; // owes: { last } Vega's last message as it started
function cue(rs) {
  if (!v.loaded || mode === 'notice' || mode === 'down') { cueMode = null; return; }
  const last = rs.findLast(vega)?.id ?? null, began = mode === 'status' && cueMode === '';
  if (mode === 'status') owes ??= { last };
  cueMode = mode;
  if (began) figure?.react('work');
  else if (!mode && owes && owes.last !== last) { owes = null; figure?.react('replyEnd'); }
}
function render() {
  // A send that came back "dropped" had reached the thread after all: the input it was put back on clears
  if (unsent && server.state.messages.some(m => m.utterance === `chat-${unsent.nonce}` && !m.cancelled)) {
    if (JSON.stringify([input.value.trim(), picked.map(f => [f.name, f.size])]) === unsent.key) { clearInput(); picked = []; renderPicked(); }
    setUnsent(null);
  }
  // What you sent, settled: the server has it and Vega is on it, it waits in the queue, or Vega answered it (until then the live line says On it…)
  const had = expected();
  if (had && (had.cancelled || v.working || v.queue.length || server.state.messages.some(m => m.replyTo === had.id) || Date.now() - Date.parse(expecting.at) > 10e3)) expecting = null;
  if (replyTo && !server.state.messages.some(m => m.q?.id === replyTo && m.q.status === 'open')) unreply(); // answered or dismissed elsewhere
  renderMail();
  renderQueue(v.queue);
  const rs = rowsNow();
  if (v.loaded && !opened) { // rule 1: Vega's last message (a send before the thread came: its status waits for what comes after that)
    opened = true; at = rs.findLast(vega)?.id ?? null; rs.filter(vega).forEach(m => preload.add(m.id));
    if (awaiting) awaiting.after = at;
  }
  if (opened && at && !rs.some(m => m.id === at)) at = rs.findLast(vega)?.id ?? null; // its message trimmed off the thread: the last
  if (awaiting?.after && !rs.some(m => m.id === awaiting.after)) awaiting.after = rs.findLast(vega)?.id ?? null;
  if (opened) takeUp(rs);
  const sent = awaiting?.box?.nonce ? server.state.messages.find(m => m.utterance === `chat-${awaiting.box.nonce}`)
    : awaiting?.box?.id ? server.state.messages.find(m => m.id === awaiting.box.id) : null;
  arrive(rs, (sent ? !!sent.awaitsReply : !!awaiting?.box?.nonce && !awaiting.box.note) && (!!expecting || v.working || v.queue.length > 0));
  const why = !v.connected ? 'I can\'t hear you right now: the connection dropped. Trying again…'
    : !v.running && !v.down ? 'I\'m not running yet, so I can\'t pick up your messages.' : '';
  // A message of yours, sent and not yet answered; or a turn on what you sent while the box waits (an answer awaits no reply, so
  // it is not Vega's current request): the status shows
  const yoursWaits = !!expecting || v.working || v.queue.length > 0 || (!!awaiting && !!server.state.status.working);
  mode = why ? 'notice' : v.down ? 'down' : v.dialog ? 'dialog' : yoursWaits ? 'status' : '';
  if (mode !== 'dialog') unstick();
  if (mode !== 'down') undown();
  if (mode !== 'status') room.classList.remove('busy');
  // The status in the box only while the box waits on Vega (rule 4); with a message in it, on the step paper (rules 3, 5)
  const onPaper = mode === 'status' && !awaiting;
  paperSince = onPaper ? paperSince ?? new Date().toISOString() : null;
  live.hidden = !mode || onPaper;
  if (mode === 'notice') {
    stopTicking();
    lineEl.className = 'line status';
    lineEl.textContent = why;
    subEl.textContent = '';
  } else if (mode === 'down') downed(v.down);
  else if (mode === 'dialog') stuck(v.dialog);
  else if (onPaper) { stopTicking(); room.classList.add('busy'); }
  else if (mode === 'status') {
    const last = v.working ? v.steps.at(-1) : null, own = !v.working && v.own?.steps.at(-1);
    // Yours waits behind a turn of Vega's own: what Vega is doing now, timed from that step, then "then yours" (the Queue paper has
    // your words). Its step number is on the paper, which has the steps before it
    if (own) status(stepText(own), own.at, 'then yours');
    else status(last ? stepText(last) : 'On it…', last?.at || (v.working ? v.since : expecting?.at ?? v.queue[0]?.deliveredAt ?? v.queue[0]?.at));
  } else { stopTicking(); lineEl.className = 'line'; lineEl.textContent = subEl.textContent = ''; } // nothing to say: the line is empty (and hidden)
  if (stuckOn === null && downSince === null) { list.hidden = also.hidden = true; }
  // The step paper: the steps of your message Vega is on, or of its own turn; the current one is on the live line when it shows
  // it, else the paper's last row with its clock. The status on the paper before Vega has named a step: On it, as its one row
  const hold = holdText(v.held), now = mode !== 'status' || onPaper;
  // On the paper, the message Vega is on, or the one you just sent: quoted under the heading
  const on = !onPaper ? null : v.working ? v.pinned : expecting ? expected() ?? lastSaid : null;
  if (v.working && (v.steps.length || !onPaper)) renderLedger(v.steps, v.since, { now, hold, on });
  else if (v.own) renderLedger(v.own.steps, v.own.steps[0].at, { now, hold, lead: 1 });
  else if (onPaper) renderLedger([{ text: 'On it…', at: v.working ? v.since : expecting?.at ?? v.queue[0]?.deliveredAt ?? v.queue[0]?.at ?? paperSince }], null, { now, hold, lead: 1, on });
  else renderLedger([], null, { hold });
  renderLog(server.state.messages);
  cue(rs);
  renderBox(); // after the live line: the box shows it while it waits on Vega
  // While a message of yours waits, what you send now waits too, and the input says so
  const free = mode !== 'status';
  if (free !== wasFree) mine(free);
  wasFree = free;
  form.classList.toggle('wait', !free || mode === 'dialog' || mode === 'down' || !!v.queue.length);
  // An answer the server refused: say why, and its choices come back
  const err = server.state.error;
  if (err) {
    server.state.error = '';
    oops(err.text);
    if (err.id && undoAnswer?.id === err.id) { undoAnswer.undo(); undoAnswer = null; colony?.pourOff(); } // the box goes back to the question, and no pour
    if (err.id) msgEl.querySelectorAll('.picks.sent').forEach(g => g.classList.remove('sent')); // its choices come back
  }
}

// ----- Read aloud (readaloud.js, Agent 007's; Kokoro on the computer running Star Quest, server/tts.js, and only there:
// without it the Read tool isn't shown and R does nothing): the Read tool, key R (never while typing), switches it on and off for this
// browser. While on, the message the box moves to (by Next, or as your turn's lines come) is spoken, once: a message shown when
// the page opened, statuses and notices never are. A send, a tapped answer or Next stops it. Pressing Read while it speaks stops it,
// and turns it off. After a reload the browser lets the page speak only after a tap: a message that comes before one waits, the
// tool says Resume, and the first tap or key on the page speaks it
const preload = new Set(); // Vega's messages already in the thread when the page loaded
function readShown(m) {
  if (!opened || m.id === 'hello' || m.notice || preload.has(m.id) || !aloud.readOn() || aloud.heard(m.id)) return;
  aloud.stop();
  aloud.say(aloud.speakableText(m), m.id); // marked heard once spoken, not when it merely waits for a tap
}
function hush() { aloud.stop(); }
function renderRead() {
  const on = aloud.readOn(), resume = aloud.needsResume(), why = aloud.trouble();
  readTool.hidden = !aloud.readAloudSupported();
  readTool.setAttribute('aria-pressed', on);
  readTool.classList.toggle('trouble', on && !!why && !resume);
  readTool.classList.toggle('resume', resume);
  readTool.querySelector('span').textContent = resume ? 'Resume' : 'Read';
  readTool.querySelector('.vh').textContent = resume ? ': Vega has a new message, tap to hear it' : on && why ? ` new messages aloud. ${why}` : ' new messages aloud';
  readTool.title = resume ? 'Tap to hear Vega\'s new message (R)' : on && why ? `${why}. Press to turn Read off (R)`
    : on ? 'Reading Vega\'s new messages aloud: press to stop (R)' : 'Read Vega\'s new messages aloud (R)';
}
readTool.addEventListener('click', () => { // mock.js flips aria-pressed first; renderRead sets it from what is stored
  if (aloud.needsResume()) aloud.unlock();
  else aloud.setReadOn(!aloud.readOn());
  renderRead();
});
aloud.onReadChange(renderRead);
renderRead();
addEventListener('keydown', e => {
  if (e.key !== 'r' && e.key !== 'R' || e.shiftKey || e.repeat || e.metaKey || e.ctrlKey || e.altKey || termEl.open || readTool.hidden || e.target.closest('input, textarea, [contenteditable]')) return;
  e.preventDefault();
  readTool.click();
});
// Read this (key Shift+R, never while typing): the message in the box, said once now, whether Read is on or off, which it
// leaves as it was. Pressed while the voice speaks (this, or Read's own line), it says Stop and stops it. The press is
// the tap the browser needs, so a message shown when the page opened is heard at once. Not there without Kokoro, like Read
function renderOnce() {
  const speaking = aloud.speaking();
  onceTool.hidden = !aloud.readAloudSupported();
  onceTool.disabled = !speaking && !shownMsg;
  onceTool.classList.toggle('on', speaking);
  onceTool.querySelector('.i').className = `i ${speaking ? 'i-stop' : 'i-hear'}`;
  onceTool.querySelector('span').textContent = speaking ? 'Stop' : 'Read this';
  onceTool.querySelector('.vh').textContent = speaking ? ' reading aloud' : ' message aloud';
  onceTool.title = speaking ? 'Stop reading aloud (Shift+R)' : 'Read this message aloud, once (Shift+R)';
}
onceTool.addEventListener('click', () => {
  if (aloud.speaking()) aloud.stop();
  else if (shownMsg) aloud.speakOnce(aloud.speakableText(shownMsg), shownMsg.id === 'hello' ? null : shownMsg.id);
  renderOnce();
});
aloud.onReadChange(renderOnce);
renderOnce();
addEventListener('keydown', e => {
  if (e.key !== 'R' || !e.shiftKey || e.repeat || e.metaKey || e.ctrlKey || e.altKey || termEl.open || onceTool.hidden || e.target.closest('input, textarea, [contenteditable]')) return;
  e.preventDefault();
  onceTool.click();
});
// The first tap or key on the page lets it speak (the Read tool's and Read this's own clicks, R and Shift+R do that themselves:
// unlocking first would start a waiting line that the click then takes for speech to stop)
const gesture = e => { if (!e.target.closest?.('.tool[aria-pressed], .tool.once, input, textarea, [contenteditable]') && (e.key === 'r' || e.key === 'R')) return; if (!e.target.closest?.('.tool[aria-pressed], .tool.once')) aloud.unlock(); };
addEventListener('pointerdown', gesture, true);
addEventListener('keydown', gesture, true);

// ----- Vega's terminal: Party's, over Home. T or the tool opens it; Back, a click outside or Ctrl ] and Esc close it.
// Nothing under it changes: the draft, the queue and the message in the box are as they were
// Closed, the focus goes back where it was (the tool), or, opened from nowhere with T, to the chat's input (unless Esc had left it on purpose)
const term = terminal(server, termEl, { onClose: () => setTimeout(() => { // after the dialog has put the focus back
  if ((document.activeElement === document.body || termEl.contains(document.activeElement)) && !form.hidden && !('left' in input.dataset)) input.focus({ preventScroll: true }); // not if you left the box with Esc
}) });
termTool.addEventListener('click', () => { mic.stop(); term.open('billion'); }); // its watch() redraws: the header and screen come with server.on below
addEventListener('keydown', e => {
  if (e.key !== 't' && e.key !== 'T' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || termEl.open || e.target.closest('input, textarea, [contenteditable]')) return;
  e.preventDefault();
  termTool.click();
});
// Vega has been on your message a while with nothing new on its screen (server/chat.js quiet): a dot asks you to look
function quiet(on) {
  if (termTool.classList.contains('quiet') === on) return;
  termTool.classList.toggle('quiet', on);
  termTool.ariaLabel = on ? 'Vega\'s terminal: nothing new on it for a few minutes' : 'Vega\'s terminal';
}

server.on(state => {
  v = view(state);
  colony?.update(state.colony);
  resend(state);
  if (term.agent) term.show(state.screen); // its header is the dialog's own: Vega, and Back
  quiet(!!state.status?.quiet);
  render();
  badges(state); // the menu's: the Bulletin's open items, the Quests in review
});
if (matchMedia('(hover: hover)').matches) input.focus();

// The paper column ends above the plate, however tall it grows. --box: how far the plate's top edge stands above the room's
// floor (offsets, so a transform doesn't move it); on a phone Vega always reaches below it, so the box hides where the art ends (mock.css, phones)
const boxAbove = () => { let y = 0; for (let el = plate; el && el !== room; el = el.offsetParent) y += el.offsetTop; return room.clientHeight - y; };
// --menu: the menu's height, under which the avatar's frame stops (mock.css caps its height at the room between the two, so a
// theme's big frame shrinks from the top as the box grows). cramped: on a desktop, a box so tall that the room left is less than
// the frame wants and less than the small frame's 8rem too: a frame squeezed that small would show a sliver, so Vega steps out
// (mock.css hides it). The small frame steps out as soon as it would reach under the menu, as it always has
const avatar = $('.avatar'), bar = $('.bar');
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
const fit = () => {
  const box = boxAbove();
  room.style.setProperty('--plate', `${dlg.offsetHeight}px`); room.style.setProperty('--box', `${box}px`);
  room.style.setProperty('--menu', `${bar.offsetHeight}px`);
  // the frame's width as drawn, for the VEGA tag beside it: a theme's frameWidth in % or em would mean another width on the tag
  if (avatar?.offsetWidth) room.style.setProperty('--av-drawn', `${avatar.offsetWidth}px`);
  const left = room.clientHeight - box - bar.offsetHeight, framed = !!avatar && getComputedStyle(avatar).display === 'block';
  // the frame at its full height fits when it is shorter than the room left; capped, it is exactly that room (or none)
  room.classList.toggle('cramped', framed && avatar.offsetHeight >= left - 0.5 && left < 8 * rem());
  fold();
};
const fitting = new ResizeObserver(fit);
fitting.observe(dlg); fitting.observe(room); // the box, and the window's height under it (cramped)
if (avatar) fitting.observe(avatar); // and the frame, which a theme picked live sizes anew
