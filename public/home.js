// Home: talking to Vega, live on Star Quest's server (billion.js). The stage,
// the send motion, the pinned message, the queue, paging and the Log are the
// mock's (docs/mocks/flow.js), the Queue a paper beside What I'm doing, here driven by the server's events instead of a
// script. mock.js (loaded first, a classic script) supplies typeLine,
// finishLine, below, mark and onward, number keys for choices and the menu keys.
// Vega's terminal opens over it (term.js, Party's), the chat left as it was.
import { connect, view, badges, fileSize, figures, logRows, qAbout, leadOf } from './billion.js';
import { terminal, restartIn } from './term.js';
import { render as md, pieces, join } from './md.js';
import { dictation, readVoiceSetup } from './voice.js';
import * as aloud from './readaloud.js';

const $ = s => document.querySelector(s);
const room = $('.room'), dlg = $('.dlg'), plate = $('.plate'), yours = $('.yours'), say = $('.say'), lineEl = $('.line'), subEl = $('.sub'), hint = $('.next');
const list = $('.choices'), also = $('.also'), form = $('.reply'), input = $('#say');
const papers = $('.papers'), ledger = $('.ledger'), rows = $('.ledger ol');
const lineup = $('.lineup'), notes = $('.lineup ol'), note = $('#note'), moreQ = $('.lineup .more-q'), logbook = $('#log'), entries = $('#log .entries'), logTool = $('.tool[aria-controls=log]');
const termTool = $('.tool[aria-haspopup=dialog]'), termEl = $('#term'), readTool = $('.tool[aria-pressed]');
const lettersEl = $('.letters'), cameEl = $('.letter.came'), draftLetter = $('.letter.draft'), draftEl = $('#draft');

const moved = matchMedia('(prefers-reduced-motion: no-preference)').matches;
const phone = matchMedia('(max-width: 760px)');
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const wait = ms => new Promise(r => setTimeout(r, ms));
const typing = () => document.body.classList.contains('typing');
const armed = () => { const at = Date.now() + 400; return () => Date.now() >= at; }; // a control that just appeared ignores a press meant for the last thing
const HELLO = 'Hello. I\'m Vega, your steward. Tell me what needs doing in plain words and I\'ll make it a quest, put a worker on it and see it through. You\'ll only hear from me when something needs your decision.';

const server = connect();
let v = view(server.state);

// ----- the hint: shows while more of Vega's message remains (a next page on a desktop; on a phone, where the reply
// scrolls instead of paging, only while a tap has something to do: the reply you haven't moved on from, or a line waiting)
// onNext: the last page of a reply you haven't moved on from (see "your reply stays"): Enter, the hint or a tap moves on
// onSkip: Read aloud is speaking this line and newer ones wait their turn (see "Read aloud: one line at a time"): Next skips to them
let onMore = null, onNext = null, pageAt = '', voicing = null, heldBack = [];
const onSkip = () => (voicing && heldBack.length ? skipAhead : null);
const step = () => onMore || onNext || onSkip(); // what a tap, Enter or the hint does next, besides scrolling
const more = () => step() || (!phone.matches && below(lineEl));
const waitMark = () => (onSkip() ? ` · ${heldBack.length} more` : '');
// early: on a phone, Next while the reply still has words below: there but quiet, full strength once you've scrolled to its end
// A table wider than the box scrolls sideways in it (mock.css), its right edge faded while there is more that way
const wider = t => t.classList.toggle('wider', t.scrollWidth - t.scrollLeft - t.clientWidth > 2);
const cue = () => { roomy(); mark(lineEl); lineEl.querySelectorAll('table').forEach(wider); hint.hidden = !more(); hint.classList.toggle('early', phone.matches && below(lineEl)); hint.querySelector('.pg').textContent = onMore ? `${pageAt}${waitMark()}` : onNext || onSkip() ? `Next${waitMark()}` : ''; };
const forth = () => (!phone.matches && onward(lineEl)) || step()?.(); // on a phone the reply scrolls under your finger: nothing turns a slice
// ----- on a phone a long reply gets room: past the box's five lines, the box grows up over Vega (who steps back to a
// head above it) as far as the strip under the menu, and the reply scrolls inside it beyond that. What fits keeps today's box.
// --rest is the stack's height less the line's, so the line's cap leaves the input row, the tools and any paper in view
const stack = $('.stack');
function roomy() {
  const fiveRows = () => (parseFloat(getComputedStyle(say).getPropertyValue('--rows')) || 5) * parseFloat(getComputedStyle(lineEl).lineHeight);
  const long = phone.matches && !reading() && !room.classList.contains('mailing') && !lineEl.matches('.status, .stuck') && lineEl.scrollHeight > fiveRows() + 2;
  if (room.classList.toggle('long', long)) room.style.setProperty('--rest', `${stack.offsetHeight - lineEl.offsetHeight}px`);
  lineEl.classList.toggle('above', long && lineEl.scrollTop > 2); // scrolled down: its head fades under the tools, as its foot does
}
lineEl.addEventListener('scroll', cue);
lineEl.addEventListener('scroll', e => { if (e.target.matches?.('table')) wider(e.target); }, true);
document.fonts?.ready.then(cue);
addEventListener('resize', cue);
if (!matchMedia('(hover: hover)').matches) hint.querySelector('kbd').textContent = 'Tap';

// ----- the Log: a letter like any other evidence. Vega steps aside and it takes the paper's place. Every message, oldest first, opened at the newest
const reading = () => room.classList.contains('reading');
function shut() {
  if (!reading()) return;
  room.classList.remove('reading');
  logTool.setAttribute('aria-expanded', false);
  fold();
  cue();
}
logTool.addEventListener('click', () => {
  if (reading()) return shut();
  room.classList.add('reading');
  logTool.setAttribute('aria-expanded', true);
  fold();
  cue();
  logbook.scrollTop = logbook.scrollHeight;
  logbook.focus({ preventScroll: true });
});
logbook.querySelector('.shut').addEventListener('click', shut);
addEventListener('keydown', e => { if (e.key === 'Escape' && !termEl.open) shut(); });

const hhmm = at => { const d = new Date(at); return Number.isNaN(+d) ? '' : (d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString([], { weekday: 'short' })} `) + d.toTimeString().slice(0, 5); };
let logged = '';
// Your answer to a question is led by what it answers, quoted under "You, to Q60" (reQ): "Acme: did you sign…?", so a reply hours after the
// question still reads against it. An answer from before the thread kept taps is filled in from its question (logRows)
function renderLog(messages) {
  const key = messages.map(m => m.id + (m.cancelled ? 'c' : '') + (m.q?.status ?? '') + (m.q?.answeredAt ?? '') + (m.q?.sent ? 's' : '')).join();
  if (key === logged) return;
  logged = key;
  const shown = logRows(messages);
  const end = logbook.scrollHeight - logbook.scrollTop - logbook.clientHeight < 4;
  entries.replaceChildren(...shown.map(m => {
    const li = document.createElement('li');
    li.className = m.from === 'billion' ? 'said by' : 'said';
    li.innerHTML = '<b><span></span><time></time></b><div class="body"></div>';
    li.querySelector('span').textContent = m.from === 'billion' ? 'Vega' : m.re ? `You, to Q${m.re}` : m.reNote ? `You, re note${m.reNote.num ? ` ${m.reNote.num}` : ''}` : 'You';
    li.querySelector('time').textContent = hhmm(m.at);
    if (m.reQ) {
      li.querySelector('.body').append(Object.assign(document.createElement('p'), { className: 're', textContent: m.reQ.about })); // the header names Qn
    }
    li.querySelector('.body').append(md(m.edited && m.text === 'Send' ? 'Send, with your edits' : m.text));
    if (m.q?.email) li.querySelector('.body').append(Object.assign(document.createElement('p'), { textContent: `Email to ${m.q.email.draft.to}: ${m.q.email.draft.subject}` }));
    if (m.q?.answer) li.querySelector('.body').append(Object.assign(document.createElement('p'), { textContent: !m.q.choices || m.q.choices.includes(m.q.answer) ? `You chose ${m.q.answer}${m.q.edit ? ', with your changes' : ''}.` : `Q${m.q.n}: you answered in your own words.` }));
    if (m.files?.length) li.querySelector('.body').append(figures(m.files)); // in the Backpack: a picture as a small print, else the clip and name; each opens it
    return li;
  }));
  if (end) logbook.scrollTop = logbook.scrollHeight;
}

// ----- the input: Enter sends what you typed, Shift+Enter is a new line. Empty, Enter shows Vega's next page. Nothing else typed
// there turns a page while pages remain (11/27): not a letter, not a Space, not a page read aloud to its end while you type
const words = () => { const r = input.getBoundingClientRect(), s = getComputedStyle(input); return { x: r.left + input.clientLeft + parseFloat(s.paddingLeft), y: r.top + input.clientTop + parseFloat(s.paddingTop) }; };
const clearInput = () => { input.value = ''; input.dispatchEvent(new Event('input')); };
// What you typed and haven't sent: kept for the tab, so going to Party and back (or a reload) finds it still in the input.
// Every change of the input fires 'input' (a send clears it, a failed send puts it back), so the draft follows. Works without storage
const DRAFT = 'sq.home.draft';
input.addEventListener('input', () => { try { if (input.value) sessionStorage.setItem(DRAFT, input.value); else sessionStorage.removeItem(DRAFT); } catch {} });
// Starting to type is moving on from the line in the box (once, as the input goes from empty to words, not on every key): with
// Next up, as Next is; else from the line once it is shown to its last page, so a line Vega says next shows at once, the box
// being at rest. Not from a question's (its choices or your answer move on from it) or a page still waiting for Enter
let typedAt = -1; // when you last typed in the input yourself (a draft put back or dictation fires 'input' too, untrusted)
input.addEventListener('input', e => { if (e.isTrusted) typedAt = performance.now(); });
let hadWords = !!input.value.trim(), started = false; // started: the module has run (a draft put back as it loads moves on from nothing)
input.addEventListener('input', () => {
  const has = !!input.value.trim();
  if (has && !hadWords && started) {
    if (onNext) moveOn();
    else if (boxMode === 'said' && shownLine && spoken === shownLine.id && !asked && !onMore && unread().some(m => m.id === shownLine.id)) ack(shownLine);
  }
  hadWords = has;
});
try { const d = sessionStorage.getItem(DRAFT); if (d && !input.value) { input.value = d; input.dispatchEvent(new Event('input')); } } catch {}
// The one-line hint at the keys (mock.js): Esc leaves the box for the menu. Only where there is a keyboard to press it on
const SAY = matchMedia('(hover: hover)').matches ? 'Say something to Vega · Esc for the menu' : 'Say something to Vega';
function mine(yes, hint) {
  form.classList.toggle('wait', !yes);
  room.classList.toggle('asking', yes);
  input.placeholder = hint || (yes ? SAY : 'I\'ll answer this once I finish');
}
input.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (input.value.trim() || picked.length) form.requestSubmit();
  else if (!typing()) { if (input.value) clearInput(); forth(); } // a stray space typed first goes with the page it didn't turn
});
addEventListener('keydown', e => {
  if (!more() || typing() || e.repeat || e.metaKey || e.ctrlKey || e.altKey || termEl.open) return;
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.closest('textarea, input')) return; // in the input a Space is a space, never a page (11/27); its own handler has Enter
  if (e.target.closest('a, button, [contenteditable]')) return;
  e.preventDefault();
  forth();
});
addEventListener('click', e => { if (more() && !typing() && getSelection().isCollapsed && !e.target.closest('a, button, textarea, label, .papers, dialog')) forth(); });
// A tap in Vega's box (a finger, a pen or the mouse) is the hint's press, wherever it lands in the box: it finishes the line
// typing in, else does what the hint says. Pointer events on the box itself: iOS sends no click to the window for a tap on
// plain text. A link, a button or a selection keeps its own meaning, and a scroll is never a tap: the finger moved, the
// browser took the touch for a pan (pointercancel), the press was long, or it came while the reply was still gliding
// from a flick (that tap stops the glide; it doesn't move on). The box's clicks stop at the box: the tap has acted, or it
// wasn't one, and the page's click-anywhere (above) mustn't take it for one
let press = null, glided = 0;
lineEl.addEventListener('scroll', () => { glided = performance.now(); if (press && Math.abs(lineEl.scrollTop - press.top) > 2) press = null; });
say.addEventListener('pointerdown', e => {
  press = e.isPrimary && e.button === 0 && performance.now() - glided > 250 ? { x: e.clientX, y: e.clientY, t: performance.now(), top: lineEl.scrollTop } : null;
});
say.addEventListener('pointercancel', () => { press = null; });
say.addEventListener('pointerup', e => {
  const p = press, sel = getSelection();
  press = null;
  if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10 || performance.now() - p.t > 600) return;
  if (e.target.closest('a, button, input, textarea, label, [contenteditable]') || (!sel.isCollapsed && say.contains(sel.anchorNode))) return;
  if (typing()) finishLine?.();
  else if (more() && !termEl.open) forth();
});
say.addEventListener('click', e => { if (!e.target.closest('a')) e.stopPropagation(); });
hint.addEventListener('click', e => { e.stopPropagation(); forth(); });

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
let expecting = null; // { el, since, nonce, at }: you said it here; the box shows a status until the server pins it, queues it, or Vega answers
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
  const answers = replyTo, from = words(), nonce = unsent?.key === key ? unsent.nonce : Math.random().toString(36).slice(2, 12);
  setUnsent(null);
  const busy = v.working || v.queue.length || expecting || server.state.status.working; // Vega is on something: this waits in the queue, on the Queue paper
  // Said here to a Vega at rest, it lifts the box: every reply before it is read. Queued, it moves on from the one in the box only,
  // whether that is an older reply holding the box (Next) or the latest one while Vega's turn winds down after it: left unread,
  // the reply to this send would wait behind it
  // Sent to a busy Vega it waits (on the Queue paper), and the box shows a status at once: Vega is responding, not idle (11/26)
  if (busy && !answers) queuedSend = { nonce, at: new Date().toISOString() };
  if (!busy) ackAll(); else { moveOn(true); render(); }
  hush(); // a send stops the voice, and the lines waiting to be read are not read
  replyTo = null;
  clearInput();
  skipPages?.();
  const along = draftAlong(), mailAnswer = answers && answers === along.draft;
  const sent = server.say(text, { answers, nonce, files, ...(answers && !mailAnswer ? {} : along) });
  const askedQ = answers && server.state.messages.find(m => m.q?.id === answers); // the question answered: the line held in the box, or the draft, maybe not v.said
  if (answers) answer(text, askedQ?.q.n, undefined, [], askedQ ? noteOf({ re: askedQ.q.n, reQ: { about: qAbout(askedQ) } }) : ''); // your own words answering Qn: they stay up under the question until Vega says more
  else if (!busy) you(text, from, nonce, false, sending);
  if (mailAnswer && v.email?.q.id === answers) askMail(v.email); // the draft stays open: its choices come back, your text stays in it
  const r = await sent;
  if (!r.error) { keepPicked(picked); return; } // gone through: only what was picked since is kept
  // The connection died under it: it may have arrived, so it goes once more, with its nonce, when the socket is back
  const again = !!r.dropped && !answers;
  setUnsent({ key, nonce, again });
  if (!picked.length) { picked = sending; renderPicked(); } // not sent: the files are back on the input
  if (!input.value) { input.value = text; input.dispatchEvent(new Event('input')); }
  if (expecting?.nonce === nonce) { drop(expecting.el); expecting = null; }
  if (queuedSend?.nonce === nonce) queuedSend = null;
  if (answers && answeredId === undefined) { unanswer(); answeredId = null; }
  if (mailAnswer && asked === answers) { list.hidden = also.firstChild.hidden = true; form.hidden = false; replyTo = answers; } // back on the input, still your words on the draft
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
// Something didn't go through: said under the box, in the box's small print
function oops(text) {
  subEl.textContent = text.startsWith('Not') ? text : `Not sent: ${text}`;
}

// ----- the Queue: a paper beside What I'm doing (the Said and Written Rule: it is what you left written down for Vega). Only the
// messages waiting, numbered, oldest first: the one Vega is on is not queued, and it is said once already, in your box over
// Vega's (11/25: "my first message is being processed right now, why does it still show up in QUEUE"). × withdraws one, a click
// on it puts it back in the input. It shows only while something waits. On a phone it is the one on top and "n more"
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

// ----- your reply stays: Vega's reply to one message keeps the box until you move on from it (Enter or Next on its last page, or
// starting to type), never replaced by the status of the next one Vega takes up, and no timeout. Replies that came meanwhile wait their
// turn, oldest first. Every one is in the Log too. acked: the Vega line you've moved past (at first, the one on screen when the page loaded)
let acked = null, ackSet = false, shownLine = null, spoken = null, nextReady = () => true;
const billionLines = () => server.state.messages.filter(m => m.from === 'billion' && !m.cancelled && !m.screen);
// Vega's lines after acked, one per message they answer: a line bound to another message than the one before starts a new one;
// within one, the newest stands, as the box always had it (a reply and the question after it). An open question ends its
// group: a line after it (a note, an email digest) waits its turn behind it, so the question's words stay with its choices (11/19).
// A reply ends its group too: it is the closing text of the turn you started (server/turns.js), so what comes after it is from
// a later turn (a cycle's note or question) and waits behind it with Next, never replacing it (11/22). That holds for a
// question the same turn asked too: the server puts the reply a millisecond ahead of it (chat.js turnReply), so the box shows
// the reply first and each question that turn asked follows on its own page with Next, with its choices, in the order asked
// (12/04: the reply, often the longer answer, was hidden behind the question and only in the Log).
// An older draft is no such question: a newer draft replaces it in the letters.
// A line from a turn the user didn't start (background, server/chat.js: a cycle's or a review's tell_user, notify_user, post_note,
// an email draft) is a group of its own, never replacing one or replaced: several wait in the order they came (11/26). And they
// wait behind the user's own: a reply to a message of yours (or a line of the turn you started) goes ahead of background lines
// still unread when it comes, so your box stays over its reply and what came meanwhile follows it with Next.
// read: lines moved on from out of that order (the reply before a background line that came first), past the acked one
let read = new Set(), members = new Map();
function unread() {
  const lines = billionLines(), i = acked?.id ? lines.findIndex(m => m.id === acked.id) : -1;
  const after = (!acked ? lines : i >= 0 ? lines.slice(i + 1) : lines.filter(m => Date.parse(m.at) > acked.at)).filter(m => !read.has(m.id));
  const out = [];
  for (const m of after) {
    const g = out.at(-1);
    const redraft = !!(g?.line.q?.email && m.q?.email); // a newer draft replaces an older one still unread, background or not
    if (g && !g.asks && (redraft || (!m.background && !g.ends && !(m.replyTo && g.re && m.replyTo !== g.re)))) { g.line = m; g.re ||= m.replyTo || null; g.ids.push(m.id); } else out.push({ line: m, re: m.replyTo || null, ids: [m.id] });
    out.at(-1).asks = m.q?.status === 'open' && (!m.q.email || m.id === v.email?.m.id); // of the drafts, only the latest is shown (billion.js letters)
    out.at(-1).ends = !!m.replyTo || !!m.background;
  }
  members = new Map(out.map(g => [g.line.id, g.ids]));
  return [...out.filter(g => !g.line.background), ...out.filter(g => g.line.background)].map(g => g.line);
}
// The open question a line of Vega's puts, as the thread has it now (answered or dismissed since: none)
const openQ = m => { const x = m && server.state.messages.find(y => y.id === m.id); return x && !x.cancelled && x.q?.status === 'open' ? x.q : null; };
// ackTo: everything up to m is read (the page opening, a send to a Vega at rest). ack: m, the line in the box, and the lines its
// group stood in for, are read; what came before it and is still unread (a background line it went ahead of) stays unread
const ackTo = m => { if (m) { acked = { id: m.id, at: Date.parse(m.at) }; read.clear(); } };
function ack(m) {
  if (!m) return;
  const lines = billionLines();
  let i = acked?.id ? lines.findIndex(x => x.id === acked.id) : -1;
  if (i < 0 && acked) i = lines.findLastIndex(x => Date.parse(x.at) <= acked.at);
  if (lines.findIndex(x => x.id === m.id) <= i) return; // read already
  (members.get(m.id) ?? [m.id]).forEach(id => read.add(id));
  while (read.has(lines[i + 1]?.id)) { read.delete(lines[++i].id); acked = { id: lines[i].id, at: Date.parse(lines[i].at) }; }
}
const ackAll = () => ackTo(billionLines().at(-1));
// sent: a send moves on (see send): it is no tap meant for the last thing, so the guard on a Next that just appeared doesn't apply
function moveOn(sent = false) {
  if ((!sent && !nextReady()) || !shownLine) return;
  onNext = null;
  aloud.stop(); // moved on from it: its voice stops too (the next line, if one waits, starts its own)
  ack(shownLine);
  render();
}

// ----- send: one motion. Vega's whole box rises and fades, a beat ahead of yours; your words leave the input as your box and glide up into the place Vega's box held; then Vega's box fades up below it with a short status
const SEND = getComputedStyle(document.documentElement).getPropertyValue('--send').trim();
function lift() {
  if (!lineEl.textContent || lineEl.matches('.status')) return false;
  const ghost = plate.cloneNode(true), bar = [form, list, also].find(el => !el.hidden);
  ghost.querySelectorAll('form, .choices, .also, template, .next').forEach(el => el.remove());
  ghost.querySelectorAll('*').forEach(el => [...el.attributes].forEach(a => { if (/^(id|role|tabindex|aria-.*)$/.test(a.name)) el.removeAttribute(a.name); }));
  ghost.querySelector('.line').className = 'was';
  ghost.className = 'plate gone';
  ghost.inert = true;
  ghost.ariaHidden = 'true';
  const h = bar ? plate.clientTop + bar.offsetTop + 1 : plate.offsetHeight;
  Object.assign(ghost.style, { left: `${plate.offsetLeft}px`, width: `${plate.offsetWidth}px`, height: `${h}px`, bottom: `${dlg.clientHeight - plate.offsetTop - h}px` });
  ghost.addEventListener('animationend', e => e.target === ghost && ghost.remove());
  dlg.append(ghost);
  plate.classList.add('away');
  lineEl.textContent = subEl.textContent = '';
  cue();
  return true;
}
const back = () => plate.classList.remove('away', 'folded');
const stagger = moved ? 320 : 0;
const LEAD = 60, GLIDE = 380, REVEAL = 460, RISE = 340, GROW = 360; // ms: Vega's box rises a beat ahead of yours; once yours has settled under it the box opens with the status; a reply grows the box to a page
// ----- the stack scrolls up, one exchange at a time (11/23). Newest at the bottom, on the plate: on Send, Vega's box as it stood (frame,
// name, words) becomes an older plate (prior) pushed up the stack by your box, which glides up from the input to settle in under it while
// the real box folds to its input row. Then, with
// the first status (On it…, there at once), not the reply (the user, 11/23: "as soon as you have status update like 'On it...' even,
// then scroll the messages up"), the box opens under your box with it and lifts the stack: the older plate fades as it goes, your box
// rides up and stays. Later steps and the reply take that line's place under your box; the reply grows the box to a page, your box
// riding up on it, and stays over the reply (head) while that reply is in the box. A reload shows the same: your box over the status
// while Vega works on it, over the reply to it after. Reduced motion: the same boxes, nothing moving.
let prior = null, head = null; // head: { el, id }, your message the line in the box answers
const strip = el => { el.querySelectorAll('*').forEach(x => [...x.attributes].forEach(a => { if (/^(id|role|tabindex|aria-.*)$/.test(a.name)) x.removeAttribute(a.name); })); return el; };
// Vega's box as it stands, above its input row (its frame, name, tools and words), becomes the older plate on top of the stack: your box
// comes in under it, between it and the input row, and pushes it up by its own height (FLIP from where the box stood)
function raise() {
  if (!lineEl.textContent || lineEl.matches('.status')) return false;
  unprior(true);
  finishLine?.();
  const top = plate.getBoundingClientRect().top, bar = [form, list, also].find(el => !el.hidden);
  const el = strip(plate.cloneNode(true));
  el.querySelectorAll('form, .choices, .also, template, .next, .vh').forEach(x => x.remove());
  el.querySelector('.line').className = 'was'; // its words as they stand, every character shown
  el.className = 'prior'; // the plate's look (mock.css), not its name: Vega's box is the one .plate
  el.inert = true;
  el.ariaHidden = 'true'; // said already, and in the Log
  el.style.height = `${bar ? plate.clientTop + bar.offsetTop + 1 : plate.offsetHeight}px`;
  yours.prepend(el);
  prior = el;
  plate.classList.add('away', 'folded'); // folded to its input row while the stack comes down onto it
  lineEl.textContent = subEl.textContent = '';
  cue();
  prior.from = top;
  return true;
}
// Once your box is in under it: the older plate rises from where Vega's box stood to its place over yours
function rise() {
  if (!moved || prior?.from == null) return;
  prior.animate([{ translate: `0 ${prior.from - prior.getBoundingClientRect().top}px` }, { translate: '0 0' }], { duration: RISE, easing: SEND });
  prior.from = null;
}
// The older plate goes: it fades as the box grows back under it (now: at once)
function unprior(now = false) {
  if (!prior) return;
  const el = prior;
  prior = null;
  if (now || !moved) return el.remove();
  el.style.bottom = `${yours.offsetHeight - el.offsetTop - el.offsetHeight}px`;
  el.classList.add('leaving');
  setTimeout(() => el.remove(), 500);
}
// The message of yours a line answers (the server's replyTo), when it is yours and still stands
const ownMsg = id => (id ? server.state.messages.find(m => m.id === id && m.from !== 'billion' && !m.cancelled) : null);
const noteOf = m => leadOf(m, server.state.messages); // the line over your box (billion.js)
// Your box over the line in the box: the one already up for that message (sent here, the one Vega was on, your answer) stays; else one is made
function headFor(line) {
  const m = ownMsg(line?.replyTo);
  if (head && head.id === m?.id) return;
  unhead();
  if (!m) return;
  let el;
  if (pinned && pinnedId === m.id) { el = pinned; pinned = pinnedId = null; }
  else if (expecting && m.utterance === `chat-${expecting.nonce}`) { el = expecting.el; expecting = null; }
  else if (answered && answeredId === m.id) { el = answered; answered = null; }
  else { el = yourBox(m.text, noteOf(m), m.files); yours.append(el); clamped(el); }
  if (m.files?.length) attach(el, m.files); // in the Backpack now: their links
  head = { el, id: m.id };
}
const unhead = () => { if (head) drop(head.el); head = null; };
const adopt = (el, id) => { if (head?.el !== el) unhead(); head = { el, id }; };
// Your box: what you said, its first lines, with Show all when there is more. Plain text, never parsed. note: a line over it ("Your answer to Q2").
// files: what went with it, under the words (attach); files alone, no words, is a box too
function yourBox(text, note = '', files = []) {
  const el = document.createElement('div');
  el.className = 'you';
  el.innerHTML = '<b>You</b><small></small><p></p><button class="more" type="button" aria-expanded="false" hidden>Show all</button>';
  el.querySelector('p').textContent = text;
  if (note) Object.assign(el.querySelector('small'), { textContent: note, title: note }); else el.querySelector('small').remove();
  attach(el, files);
  return el;
}
// The box's files, as in the Log: the clip and the name, opening it in the Backpack once the server has it; an image shows small too.
// files: the thread's ({ id, name, type }), or while sending the File itself, shown from an object URL that goes when the box does (release)
const isImage = f => /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(f.type || '');
function attach(el, files) {
  release(el);
  el.querySelector('.att')?.remove();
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
    const name = document.createElement('span');
    name.className = 'nm';
    name.textContent = f.name;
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
addEventListener('resize', () => yours.querySelectorAll('.you:not(.open)').forEach(clamped));
// The message Vega is working on stays pinned above Vega's box until Vega replies to it; then it stays over the reply (headFor)
let pinned = null, pinnedId = null;
// A box leaves from where it stands on the screen, whatever the stack does under it next (a send shrinks the box it stands on): it rises and fades
const drop = el => {
  if (!el.isConnected || el.classList.contains('leaving')) return;
  const r = el.getBoundingClientRect();
  Object.assign(el.style, { position: 'fixed', top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, right: 'auto', bottom: 'auto', animation: '' });
  el.classList.add('leaving'); setTimeout(() => { el.remove(); release(el); }, 800);
};
function unpin() { if (pinned) drop(pinned); pinned = pinnedId = null; }
function pin(text, id, files, note = '') {
  unpin();
  pinned = yourBox(text, note, files);
  pinnedId = id;
  yours.append(pinned);
  clamped(pinned);
}
// Your own words answering a question: they stay up under it, as your answer to Qn, until Vega or you say something newer
// (view's answer). answeredId is the thread message it shows, undefined while the server hasn't sent yours back yet;
// answeredSince, the line in Vega's box it answers
let answered = null, answeredId = null, answeredSince = null;
function answer(text, n, id, files, note = n ? `Your answer to Q${n}` : '') {
  if (answered) drop(answered);
  answered = yourBox(text, note, files);
  answeredId = id;
  answeredSince = v.said?.id ?? null;
  yours.append(answered);
  clamped(answered);
}
const unanswer = () => { if (answered) drop(answered); answered = null; };
// You said it here: Vega's box lifts, yours glides up from the input, and Vega's box comes back with a status once yours has settled
let revealing = null;
function reveal(ms) {
  clearTimeout(revealing);
  revealing = setTimeout(() => { revealing = null; openBox(); }, ms);
}
// The first status is up and your box has settled under Vega's old box: the box opens under it with the status, lifting the stack; the older plate fades as it goes
function openBox() {
  const from = moved && plate.classList.contains('folded') ? say.offsetHeight : null;
  back();
  unprior();
  if (from !== null) grow(from);
}
function you(text, from, nonce, keep = false, files = []) {
  if (keep) { // an answer: your box shows what you chose, then goes; Vega may answer or just get on with it
    const el = yourBox(text);
    yours.append(el);
    clamped(el);
    setTimeout(() => drop(el), (moved ? GLIDE : 0) + 1300);
    return;
  }
  if (expecting) drop(expecting.el);
  unanswer(); // its id stays: the thread's copy doesn't bring it back
  unpin();
  unhead();
  const lifted = raise(); // Vega's box as it stood: an older plate on top of the stack, pushed up by yours
  const el = yourBox(text, '', files);
  yours.append(el);
  clamped(el);
  rise();
  if (moved) { // FLIP: the box is in its final place, under Vega's box; it starts where the words were in the input and glides there
    const p = (text ? el.querySelector('p') : el.querySelector('.att')).getBoundingClientRect();
    el.style.animation = 'none';
    el.animate([{ translate: `${from.x - p.left}px ${from.y - p.top}px`, opacity: .5 }, { opacity: 1, offset: .2 }, { translate: '0 0', opacity: 1 }],
      { duration: GLIDE, delay: lifted ? LEAD : 0, easing: SEND, fill: 'backwards' });
  }
  expecting = { el, nonce, since: v.said?.id ?? null, at: new Date().toISOString() };
  if (lifted) reveal(moved ? REVEAL : 0);
  render();
}

// ----- Vega's words. Longer than a paragraph, a message pages in the box; each page types in and Enter shows the next. On a phone the box scrolls instead. The Log has the whole message
// A page breaks between sentences, list items, a table's rows or a code block's lines (md.js pieces): a table that doesn't fit goes on on the
// next page under its header row again. A piece taller than the box alone (a sentence of hundreds of words) is split between words; one that
// can't be (a single huge table row) scrolls inside the box, as on a phone, so nothing is ever cut off unseen (11/22).
// The pages come back as markdown, with .spoken: each page's words for reading aloud (a repeated header row isn't said again)
function pages(text) {
  if (phone.matches) return Object.assign([text], { spoken: [text] });
  lineEl.className = 'line';
  lineEl.textContent = ''; // the last line's pictures go first: they grow the box, and the pages are measured against its own height
  const max = say.clientHeight - parseFloat(getComputedStyle(say).paddingTop) - parseFloat(getComputedStyle(say).paddingBottom);
  const fits = ps => { lineEl.replaceChildren(md(join(ps))); return lineEl.scrollHeight <= max + 1; }; // scrollHeight: the line is capped at the box
  const groups = [], queue = pieces(text);
  let cur = [];
  for (let k = 0; k < queue.length; k++) {
    const p = queue[k];
    if (fits([...cur, p])) { cur.push(p); continue; }
    if (cur.length) { groups.push(cur); cur = []; k--; continue; } // on a page of its own
    // a row or a code line stays whole, and so does all of it when not even a word fits (a box with no height, as while a draft is up)
    const words = p.head || p.whole ? [] : p.text.match(/\S+\s*/g) ?? []; // whole: a table's first row (under its header) or a code block's first line
    if (words.length < 2 || !fits([{ ...p, text: words[0] }])) { cur.push(p); continue; }
    let n = 1;
    while (n < words.length && fits([{ ...p, text: words.slice(0, n + 1).join('') }])) n++;
    if (n >= words.length) { cur.push(p); continue; }
    cur.push({ ...p, text: words.slice(0, n).join('') });
    queue.splice(k + 1, 0, { sep: '', text: words.slice(n).join('') });
  }
  groups.push(cur);
  lineEl.textContent = '';
  return Object.assign(groups.map(g => join(g)), { spoken: groups.map(g => join(g, { spoken: true })) });
}
// Which of Vega's messages has been typed out, and the page it reached: kept for the tab, so coming back to Home
// (from another tab, or a reload) shows it whole on that page instead of typing it in again. Works without storage
const SEEN = 'sq.home.seen';
const seen = id => { try { const s = JSON.parse(sessionStorage.getItem(SEEN)); return s?.id === id ? s.page : -1; } catch { return -1; } };
const saw = (id, page) => { try { sessionStorage.setItem(SEEN, JSON.stringify({ id, page })); } catch {} };
let skipPages = null; // a send, or a newer line, skips the rest of the message being paged
let growing = null; // the box growing to a new height (grow): pages are measured against the height it grows to, never on the way
// a window resize that changes the box's height while a page waits for Enter pages the message again to the new height (desktop:
// the box's rows follow the window's height, mock.css), shown at once from the page holding where you were. Settled first: a drag fires many
let reflow = null, reflowing = 0;
addEventListener('resize', () => { clearTimeout(reflowing); reflowing = setTimeout(() => reflow?.(), 150); });
let gen = 0; // each change of what the box shows: a line still paging from before stops where it is
// said: the message, when it is new and read aloud is on (see Read aloud below): each page is spoken as it types in,
// and once spoken, the next page turns by itself (not while you are typing a reply); Enter turns it sooner, cutting the voice off for the next page
// files: the line's own (tell_user, notify_user, post_note: files), shown under its last page once it has typed in: a picture large,
// fitted to the box's width (and a height that keeps the plate in view), opening full size in a new tab. Never read aloud.
// A tall picture scrolls in its frame on a desktop: its foot fades while there is more below, as the line's does.
const fade = () => { lineEl.querySelectorAll('.fig').forEach(mark); cue(); };
const showFiles = files => {
  if (!files?.length) return;
  const el = figures(files, { onLoad: fade });
  el.querySelectorAll('.fig').forEach(f => f.addEventListener('scroll', () => mark(f), { passive: true }));
  lineEl.append(el);
  fade();
};
async function speak(text, g, id, sub = '', said = null, files = null) {
  if (lift() && stagger) await wait(stagger);
  if (g !== gen) return;
  let from = moved && room.classList.contains('busy') && !plate.classList.contains('away') ? say.offsetHeight : 0; // from a status (as it stands, still opening perhaps): the box grows back
  growing?.cancel(); // the box at its own height again before the reply is paged to it
  growing = null;
  back();
  room.classList.remove('busy');
  let all = pages(text), was = Math.min(seen(id), all.length - 1), tall = say.clientHeight; // typed out before: shown at once, on the page you last saw
  for (let i = 0; i < all.length; i++) {
    if (i < was) continue;
    const page = all[i], shownAt = performance.now();
    lineEl.className = 'line';
    lineEl.replaceChildren(md(page));
    subEl.textContent = i === all.length - 1 ? sub : '';
    roomy(); // grown before it types in, so the box doesn't jump when it ends
    if (from) { grow(from); from = 0; } // once, on the first page shown
    lineEl.scrollTop = 0;
    const voiced = said && i !== was && aloud.readOn() ? readPage(said, all.spoken[i], i, all.length) : null;
    if (i !== was) await typeLine(lineEl);
    if (g !== gen) return;
    if (i > was) saw(id, i);
    cue();
    if (i === all.length - 1) { showFiles(files); return voiced; } // its voice may go on after it has typed in
    const ready = armed();
    const skipped = await new Promise(r => {
      onMore = () => { if (ready()) r(false); };
      skipPages = () => r(true);
      reflow = () => { if (!growing && say.clientHeight !== tall) r('reflow'); }; // not while the box grows to the height it was paged for
      reflow();
      // read to its end: on to the next page, unless you are typing a reply (words you typed since this page came, not a draft put
      // back or dictation): then it waits for Enter (empty), the hint or a tap, or for the input to be emptied again (11/27)
      voiced?.then(done => { if (done) setTimeout(function turn() { if (input.value.trim() && typedAt > shownAt) input.addEventListener('input', turn, { once: true }); else r(false); }, 400); });
      pageAt = `${i + 1}/${all.length}`;
      cue();
    });
    onMore = skipPages = reflow = null;
    if (g !== gen) return;
    if (skipped === 'reflow') { // the window changed the box's height: paged again to it, and on at the page holding where you were
      const at = all.slice(0, i).join('').length, again = pages(text);
      let j = 0;
      for (let n = 0; j < again.length - 1 && n + again[j].length <= at; j++) n += again[j].length;
      all = again; tall = say.clientHeight; was = j; i = j - 1;
      continue;
    }
    cue();
    if (!skipped) continue;
    aloud.stop(); // skipped to the end (you sent something, or a newer line came): not read on
    finishLine?.();
    lineEl.replaceChildren(md(all.at(-1)));
    showFiles(files);
    subEl.textContent = sub;
    saw(id, all.length - 1);
    cue();
    return;
  }
}
// The box opens (from folded, with the first status) or grows (from a status to a reply's page), lifting the stack that stands on it: your box
// rides up, the older plate fades as it goes; the new line comes in under your box
function grow(from) {
  const to = say.offsetHeight, s = getComputedStyle(say), pad = parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
  const end = { height: `${to - pad}px`, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, minHeight: 0, overflow: 'hidden' };
  const start = from > pad ? { ...end, height: `${from - pad}px` } : { ...end, height: '0px', paddingTop: '0px', paddingBottom: `${from}px` }; // from folded: from nothing
  if (Math.abs(to - from) > 1) {
    const a = growing = say.animate([start, end], { duration: GROW, easing: SEND });
    const done = () => { if (growing === a) growing = null; cue(); }; // grown: the foot's fade and the hint as the box has it now
    a.finished.then(done, done);
  }
  lineEl.animate([{ opacity: 0, translate: '0 .5rem' }, { opacity: 1, translate: '0 0' }], { duration: 280, delay: 90, easing: SEND, fill: 'backwards' });
}
// What Vega is doing, in the box: a short status in Vega's own voice, set apart from speech. On it… until there is a real step to name.
// then: a mark after the clock ("then yours": your message is next, behind what Vega is doing now)
let ticking = null;
function status(text, since, then = '') {
  if (!revealing) back();
  room.classList.add('busy');
  if (!lineEl.matches('.status') || lineEl.textContent !== text) {
    lineEl.className = 'line status';
    lineEl.textContent = text;
  }
  const mark = then ? ` · ${then}` : '';
  if (ticking?.since === since && subEl.querySelector('time')) {
    const m = subEl.querySelector('.then');
    if (m.textContent !== mark) m.textContent = mark;
    return cue();
  }
  subEl.innerHTML = '<time aria-hidden="true">0:00</time><span class="then"></span>';
  subEl.querySelector('.then').textContent = mark;
  const t0 = since ? Date.parse(since) : Date.now(), time = subEl.querySelector('time');
  clearInterval(ticking?.id);
  const tick = () => { time.textContent = clock(Math.max(0, (Date.now() - t0) / 1000)); };
  tick();
  ticking = { id: setInterval(tick, 1000), since };
  cue();
}
const stopTicking = () => { clearInterval(ticking?.id); ticking = null; };

// ----- the ledger: Vega's step log on paper, "What I'm doing": a row per finished step with how long it took, and in its heading
// which step Vega is on. The step itself and its clock are in Vega's box (status), said once. When the box shows something else
// while Vega works (a reply holding it, a dialog, a notice, or Vega's last words while it works on its own), the paper keeps the
// current step as its last row with its clock, "On it" before there is one. When it is a reply holding the box (Vega is on the
// next message meanwhile: held, that message), the paper also names the message, in your words: it is in no box of yours then.
// steps: your message's, or those of a turn of Vega's own (v.own: the reason Star Quest started it, then its steps).
// hold: a usage limit's pause or a logout (holdText), a row of its own under the heading, whatever else is on the paper
const countEl = $('.ledger .at-step'), forEl = $('.ledger .for'), holdEl = $('.ledger .hold');
// lead: rows ahead of the steps that aren't steps of Vega's (an own turn's reason), left out of "Step n"
function renderLedger(steps, since, { now = false, held = null, hold = null, lead = 0 } = {}) {
  const shown = now ? (steps.length ? steps : held ? [{ text: 'On it', at: since }] : []) : steps.slice(0, -1);
  ledger.hidden = !shown.length && !hold;
  ledger.classList.toggle('held', !!held);
  papers.hidden = ledger.hidden && lineup.hidden && lettersEl.hidden; // the Queue paper beside it, or an email's letters, keep the column up on their own
  room.classList.toggle('working', !!shown.length || !lineup.hidden || !lettersEl.hidden || steps.length > 0); // the work pose from the first step, as before, not from the first finished one; not for a pause alone
  countEl.textContent = steps.length > lead ? `Step ${steps.length - lead}` : '';
  forEl.hidden = !held;
  if (held) { const label = labelOf(held), t = forEl.querySelector('span'); if (t.textContent !== label) t.textContent = forEl.title = label; }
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

// ----- the column in a short window: it ends a gap above your box (the pinned message, or Vega's), and each sheet shows only whole rows.
// The Queue keeps its first waiting message, then as many more as fit, then "+n more", which opens the rest in place (the list
// scrolls inside the paper). What I'm doing keeps the newest finished steps (and the current one, when a reply holds the box); the oldest fold into "+n earlier steps".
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
  const floor = Math.min(...[dlg, ...dlg.querySelectorAll('.you, .tag')].map(el => el.getBoundingClientRect().top).filter(y => y > top));
  const space = Math.max(0, Math.floor(floor - top - 20)); // the YOU and Vega tags sit a little over their boxes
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

// ----- dialog options: a released question's choices, number keys from mock.js, the recommended one first and marked
function ask(q) {
  mine(true);
  form.hidden = !!q.choices?.length;
  list.hidden = !q.choices?.length;
  also.hidden = false;
  const choices = [...(q.choices || [])].sort((a, b) => (b === q.recommended) - (a === q.recommended));
  list.replaceChildren(...choices.map((c, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<button class="choice" type="button"><kbd></kbd><strong></strong></button>';
    const b = li.firstChild;
    b.querySelector('kbd').textContent = i + 1;
    b.querySelector('strong').textContent = c;
    if (c === q.recommended) { b.classList.add('rec'); b.querySelector('strong').insertAdjacentHTML('beforeend', ' <em class="rec-mark">Recommended</em>'); }
    return li;
  }));
  also.innerHTML = (q.choices?.length ? '<button class="btn" type="button">Reply in your own words</button>' : '') + '<button class="btn" type="button">Dismiss</button>';
  if (!q.choices?.length) replyTo = q.id; // a question with no options: what you type answers it
  if (list.hidden) mine(true, 'Say it your way'); else list.focus({ preventScroll: true }); // the list, not an option: the next keystroke must not press one
  const ready = armed();
  list.querySelectorAll('.choice').forEach((b, i) => {
    b.onclick = () => {
      if (!ready()) return;
      const r = b.querySelector('strong').getBoundingClientRect();
      unask();
      ack(shownLine); // answered: moved on from it
      server.answer(q.id, choices[i]);
      you(choices[i], { x: r.left, y: r.top }, null, true);
    };
  });
  const [own, dismiss] = q.choices?.length ? also.children : [null, also.children[0]];
  if (own) own.onclick = () => { if (!ready()) return; list.hidden = own.hidden = true; form.hidden = false; replyTo = q.id; mine(true, 'Say it your way'); input.focus(); };
  dismiss.onclick = () => { if (!ready()) return; unask(); ack(shownLine); server.dismiss(q.id); render(); };
}
function unask() {
  list.hidden = also.hidden = true;
  list.replaceChildren();
  form.hidden = false;
  replyTo = null;
  mine(true);
}

// ----- an email draft (show_email_draft): the email that came in on the left as a letter, Vega's draft on the right, which you
// can edit (2 Edit puts the cursor in it; Esc leaves it), a note under it, and 1 Send · 2 Edit · 3 Not now. Your edits are kept in
// localStorage by the Gmail draft's id (a reload or a reconnect keeps them) until Send or Not now, which carry the text to the server
// (it goes to Vega only if it changed). Anything you say from the box while the draft is open carries your changed text too, and
// your own words leave the draft open: only Send or Not now decide it (11/19). After Send the draft says
// Sending… until Vega's tell_user names it (sent_draft), then Sent. Plain text only: paste drops formatting
// Kept with the question it was typed on: when Vega shows the draft again (a new question, your changes in it), it starts from Vega's text
const EDITS = 'sq.home.email.'; // + the Gmail draft's id: { q: the question's id, text }, kept across reloads
const keptEdit = q => { try { const k = JSON.parse(localStorage.getItem(EDITS + q.email.draftId)); return k?.q === q.id && typeof k.text === 'string' ? k.text : null; } catch { return null; } };
const keepEdit = (q, text) => { try { if (text == null) localStorage.removeItem(EDITS + q.email.draftId); else localStorage.setItem(EDITS + q.email.draftId, JSON.stringify({ q: q.id, text })); } catch {} };
// The open draft's question id and your text in it, said along with a message from the box (the server keeps the text only if changed)
const draftAlong = () => { const q = v.email?.state === 'open' ? v.email.q : null, edit = q && keptEdit(q); return edit != null ? { draft: q.id, edit } : {}; };
const flatText = t => t.replace(/\s+/g, ' ').trim();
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
const draftText = () => draftEl.innerText.replace(/ /g, ' ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
let mailShown = null, editing = false; // mailShown: the question id (and state) the letters show
// line: the line in the box when it shows one of Vega's. An open draft's letters are up only with the draft's own line there (a line
// that came after it waits behind it; moved past it, it waits on the Bulletin), or Vega's reply to the user's own words on it
// (billion.js replies: the draft stays open until Send or Not now, 11/20), never beside another line or question
const withDraft = line => !!line && (line.id === v.email.m.id || v.email.replies.includes(line.id));
function renderMail(line) {
  const own = v.email?.state === 'open' && line !== undefined ? withDraft(line) : !(v.question && v.question.id !== v.email?.q.id); // another question in the box has it
  const e = v.email && own ? v.email : null;
  const was = !lettersEl.hidden;
  lettersEl.hidden = !e;
  room.classList.toggle('mailing', !!e);
  if (!e) { mailShown = null; editing = false; if (was) fold(); return; }
  const { q, state } = e, mail = q.email, key = `${q.id} ${state}`;
  if (mailShown === key) return;
  const fresh = !mailShown?.startsWith(q.id);
  mailShown = key;
  if (fresh) { openCame(false); lettersEl.scrollTop = 0; } // a new draft: its email folded again on a phone, the column at the draft's top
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
// Esc leaves the draft for the choices, whose number keys work again; Enter or a click on it goes back in
draftEl.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing) return;
  e.preventDefault();
  e.stopPropagation();
  draftEl.blur();
  list.focus({ preventScroll: true });
});
// Clicking into the draft is editing it: the choices become Send and Not now
const intoDraft = () => { if (v.email?.state === 'open' && asked === v.email.q.id && !editing) { editing = true; askMail(v.email); } };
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
const CHOICE_WHAT = { Send: to => `Goes to ${to} now.`, Edit: () => 'Puts your cursor in the draft.', 'Not now': () => 'Stays a draft.' };
function askMail(e) {
  const { q } = e, to = q.email.draft.to;
  if (document.activeElement === draftEl) editing = true; // clicked into it before the choices came
  mine(true);
  form.hidden = true;
  list.hidden = also.hidden = false;
  const choices = editing ? ['Send', 'Not now'] : ['Send', 'Edit', 'Not now'];
  list.replaceChildren(...choices.map((c, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<button class="choice" type="button"><kbd></kbd><strong></strong><span></span></button>';
    const b = li.firstChild;
    b.querySelector('kbd').textContent = i + 1;
    b.querySelector('strong').textContent = c;
    b.querySelector('span').textContent = CHOICE_WHAT[c](to);
    if (c === 'Send') { b.classList.add('rec'); b.querySelector('strong').insertAdjacentHTML('beforeend', ' <em class="rec-mark">Recommended</em>'); }
    return li;
  }));
  subEl.textContent = editing ? `Change anything, then send it.${matchMedia('(hover: hover)').matches ? ' Esc leaves the draft.' : ''}` : '';
  also.innerHTML = '<button class="btn" type="button">Reply in your own words</button>';
  const ready = armed();
  list.querySelectorAll('.choice').forEach((b, i) => {
    b.onclick = ev => {
      if (!ready()) return;
      const c = choices[i];
      // A tap focuses the draft in the tap itself (a phone raises its keyboard only then); the 2 key after its keystroke, or 2 types into the draft
      if (c === 'Edit') { editing = true; askMail(e); if (ev.detail > 0) placeCaretAtEnd(draftEl); else setTimeout(() => placeCaretAtEnd(draftEl)); return; }
      const r = b.querySelector('strong').getBoundingClientRect(), text = draftText();
      keepEdit(q, null);
      unask();
      ack(shownLine);
      server.answer(q.id, c, text);
      you(c, { x: r.left, y: r.top }, null, true);
    };
  });
  also.firstChild.onclick = () => { if (!ready()) return; list.hidden = also.firstChild.hidden = true; form.hidden = false; replyTo = q.id; subEl.textContent = ''; mine(true, 'Say it your way'); input.focus(); };
  if (!editing) list.focus({ preventScroll: true });
}

// ----- a Claude Code dialog Vega's terminal is stopped on (server/screen.js): Vega says so in its box, quotes the question,
// and its options are buttons that press the keys that pick them in its terminal (dialog-answer). Open terminal is there too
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
  cue();
}
// ----- a turn of yours ended without its closing text reaching Home (server/turns.js: no last_assistant_message): Vega's
// line says so, and Open terminal sits under it, where the words are. Your message stays waiting
let terminalOffered = false;
function offerTerminal(on) {
  if (on === terminalOffered) return;
  terminalOffered = on;
  if (!on) { if (!asked && !stuckOn && downSince === null) { also.hidden = true; also.replaceChildren(); } return; }
  also.hidden = false;
  also.innerHTML = '<button class="btn" type="button">Open terminal</button>';
  also.firstChild.onclick = () => termTool.click();
}
// ----- Vega's Claude Code exited and the server restarts it after a wait (status.down): its box says when, with Start now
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
  cue();
}
function undown() {
  if (downSince === null) return;
  downSince = null;
  stopTicking();
  also.hidden = true;
  also.replaceChildren();
}
function unstick() {
  if (!stuckOn) return;
  stuckOn = null;
  delete lineEl.dataset.id;
  list.classList.remove('dialog', 'sent');
  unask();
}

// A usage limit or a logout (server/agent-watch.js): Star Quest prompts nothing of its own until it clears (Vega's cycles, new
// workers, the auto-continues). A status, not speech: a row on the step paper (renderLedger), never in Vega's box, whose
// replies and questions still show when they come (11/26: the owner had switched Vega to another model, and it went on answering).
// Worded for what is held, never as if Vega had stopped. The CLI's own line is the row's tooltip
const until = ms => {
  const d = new Date(ms), t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${t}`;
};
const holdText = h => (!h ? null : h.signedOut
  ? { head: 'Claude Code is signed out', more: 'Run claude in a terminal and type /login. Scheduled work and new workers wait until then.', line: h.line }
  : { head: `Paused until ${until(h.until)}`, more: 'Usage limit: scheduled work and new workers wait.', line: h.line });

// ----- from the server to the stage. The box shows one of five things: a notice (no connection, Vega not running), Vega down and restarting, a dialog Vega
// is stuck on, a status (a message of yours waits: Vega is on it, or on its own work with yours next), or Vega's line.
// Vega's own work (a turn you didn't start: v.own) never changes the box by itself (11/26: "if I don't send anything, and
// especially when I am reading your reply, don't change your message box"): its steps are on the step paper. Only a message
// of yours waiting for its reply puts a status in the box, from the moment you send it
let queuedSend = null; // { nonce, at }: sent while Vega was busy, until the server has it (then v.queue or v.working says it waits)
let shownSaid, asked = null, boxMode = '', wasFree = true, speaking = Promise.resolve();
// The box's last page is a reply you haven't moved on from: the hint says Next, and Enter, a click or the hint moves on
function nexting(on) {
  if (!!onNext === on) return;
  onNext = on ? moveOn : null;
  if (on) nextReady = armed();
  cue();
}
function render() {
  renderLog(server.state.messages);
  // A send that came back "dropped" had reached the thread after all: the input it was put back on clears
  if (unsent && server.state.messages.some(m => m.utterance === `chat-${unsent.nonce}` && !m.cancelled)) {
    if (JSON.stringify([input.value.trim(), picked.map(f => [f.name, f.size])]) === unsent.key) { clearInput(); picked = []; renderPicked(); }
    setUnsent(null);
  }
  // What you said here, settled: Vega answered it, or the server queued it (the Queue paper takes over)
  // Answered, your box stays over the reply (head); queued behind a turn, it goes (sent to a Vega at rest, it is queued only for the
  // moment it takes to type in, and stays, to be the box Vega is on)
  if (expecting && ((v.said?.id ?? null) !== expecting.since || (v.busy && v.queue.some(m => m.utterance === `chat-${expecting.nonce}`)))) {
    const m = (v.said?.id ?? null) !== expecting.since ? ownMsg(v.said?.replyTo) : null;
    if (m?.utterance === `chat-${expecting.nonce}`) adopt(expecting.el, m.id); else drop(expecting.el);
    expecting = null;
  }
  if (answered && answeredId && v.said?.replyTo === answeredId) { adopt(answered, answeredId); answered = null; } // Vega answered your answer
  // Your answer to the question in the box: the one you just typed once the server has it, or one from before (a reload)
  if (answeredId === undefined) {
    if (v.answer) { answeredId = v.answer.id; const note = noteOf(v.answer), el = answered?.querySelector('small'); if (el && note) Object.assign(el, { textContent: note, title: note }); } // the server's own words for it
    else if ((v.said?.id ?? null) !== answeredSince) { unanswer(); answeredId = null; }
  } else if (v.answer && v.answer.id !== answeredId) answer(v.answer.text, v.answer.re, v.answer.id, v.answer.files, noteOf(v.answer));
  else if (!v.answer && answered) unanswer();
  // The reply in the box you haven't moved on from (see "your reply stays"): an older one while newer ones wait, or the latest while Vega is on something else
  if (v.loaded && !ackSet) { // what was said before the page opened is read (and never read aloud), up to an email draft still open: its letters and choices come first, and what Vega said after it waits behind it
    ackSet = true;
    ackTo(v.said);
    // A turn's reply ahead of the open question(s) it asked, the newest lines, with nothing of yours sent since: the box starts
    // on the reply, or on the question this tab last showed of them (seen), so a reload or a visit to Party keeps your place
    const ls = billionLines();
    let k = ls.length - 1;
    while (k > 0 && !ls[k].background && ls[k].q?.status === 'open' && !ls[k].q.email) k--;
    const since = at => server.state.messages.some(m => m.from === 'owner' && !m.cancelled && Date.parse(m.at) > at);
    if (k < ls.length - 1 && ls[k].replyTo && Date.parse(ls[k + 1].at) - Date.parse(ls[k].at) <= 1 && !since(Date.parse(ls[k].at))) {
      let s = ls.length - 1;
      while (s > k && seen(ls[s].id) < 0) s--;
      acked = s > 0 ? { id: ls[s - 1].id, at: Date.parse(ls[s - 1].at) } : { id: null, at: Date.parse(ls[s].at) - 1 };
    }
    if (v.email?.state === 'open') acked = { id: null, at: Math.min(acked?.at ?? Infinity, Date.parse(v.email.m.at) - 1) };
    billionLines().forEach(m => preload.add(m.id));
  }
  const toRead = v.loaded ? unread() : [];
  if (queuedSend && server.state.messages.some(m => m.utterance === `chat-${queuedSend.nonce}`)) queuedSend = null;
  const why = !v.connected ? 'I can\'t hear you right now: the connection dropped. Trying again…'
    : !v.running && !v.down ? 'I\'m not running yet, so I can\'t pick up your messages.' : '';
  const yoursWaits = !!expecting || !!queuedSend || v.working || v.queue.length > 0; // a message of yours, sent and not yet answered
  const base = why ? 'notice' : v.down ? 'down' : v.dialog ? 'dialog' : yoursWaits ? 'status' : 'said';
  // Holding: a line you haven't moved on from keeps the box, with Next, while more wait behind it; while a message of yours waits,
  // only a line of yours does (a reply, a line of the turn you started), never a background one: that waits behind your reply
  // A question the turn Vega is on asks waits for that turn to end, so its reply comes first (turnReply puts the reply just
  // ahead of it): shown mid-turn, the reply would take the box from it, and your answer half typed with it
  const ownAsk = m => !!openQ(m) && v.working && Date.parse(m.at) >= new Date(v.since).getTime();
  const holding = (base === 'said' && toRead.length > 1) || (base === 'status' && !expecting && !queuedSend && toRead.length > 0 && !toRead[0].background && !ownAsk(toRead[0]));
  const line = holding ? toRead[0] : base === 'said' ? inTurn(toRead[0] ?? v.said) : v.said;
  // The messages waiting (the one Vega is on is in your box, or, while your reply holds the box, on What I'm doing)
  renderQueue(v.queue);
  // The message Vega is on: pinned over the box until Vega answers it
  if (holding) { if (pinned) unpin(); }
  else if (v.working && v.pinned.id !== pinnedId) {
    if (expecting) { unpin(); pinned = expecting.el; pinnedId = v.pinned.id; expecting = null; if (v.pinned.files?.length) attach(pinned, v.pinned.files); } // the files now in the Backpack: their links
    else { unhead(); if (raise()) reveal(moved ? REVEAL : 0); pin(v.pinned.text, v.pinned.id, v.pinned.files, noteOf(v.pinned)); rise(); } // a note from the queue: it leaves the chips and becomes the pinned box, under Vega's last words, and the box opens under it
  }
  const mode = holding ? 'said' : base;
  if (mode === 'said' && v.loaded) headFor(line); else if (mode !== 'said') unhead(); // your box over the reply to it; the one Vega was on stays as that
  if (!v.working && pinned) unpin();
  if (prior && !revealing) unprior(); // the box is open (or a reply came first): the older plate fades as it grows under it
  if (mode !== 'dialog') unstick();
  if (mode !== 'down') undown();
  if (mode === 'said' && !v.loaded) return; // Vega speaks once the thread is in, so a greeting never lifts away under the real last line
  if (mode === 'said') shownLine = line;
  renderMail(mode === 'said' ? line : undefined);
  // The question the box offers choices for: the line's own, never a later line's. An email draft's: while its own line is in the box (its letters are up)
  const mailQ = () => (v.email?.state === 'open' && !lettersEl.hidden && withDraft(shownLine) ? v.email.q : null);
  const lineQ = mode === 'said' ? openQ(line) : null;
  const askable = mode === 'said' ? (lineQ && !lineQ.email ? lineQ : mailQ()) : null;
  if (asked && askable?.id !== asked) { asked = null; unask(); subEl.textContent = ''; }
  if (mode !== 'said' && boxMode === 'said') { gen++; finishLine?.(); skipPages?.(); shownSaid = undefined; hush(); } // the box shows a status now: Vega's words stop
  if (mode === 'notice') {
    stopTicking();
    room.classList.remove('busy');
    lineEl.className = 'line status';
    lineEl.textContent = why;
    subEl.textContent = '';
    cue();
  } else if (mode === 'down') {
    downed(v.down);
  } else if (mode === 'dialog') {
    stuck(v.dialog);
  } else if (mode === 'status') {
    const last = v.working ? v.steps.at(-1) : null, own = !v.working && v.own?.steps.at(-1);
    // Yours waits behind a turn of Vega's own: what Vega is doing now, timed from that step, then "then yours" (the Queue paper has
    // your words). Its step number is on the paper, which has the steps before it
    if (own) status(stepText(own), own.at, 'then yours');
    else status(last ? stepText(last) : 'On it…', last?.at || (v.working ? v.since : expecting?.at ?? queuedSend?.at ?? v.queue[0]?.deliveredAt ?? v.queue[0]?.at));
  } else {
    stopTicking();
    const said = line, id = said?.id ?? 'hello';
    if (id !== shownSaid) {
      shownSaid = id;
      spoken = null;
      offerTerminal(false);
      skipPages?.();
      const g = ++gen;
      const voice = said && fresh(said.id) ? said : null;
      voicing = voice && aloud.readOn() ? id : null; // newer lines wait until it has been read to its end
      heldBack = heldBack.filter(x => x !== id);
      speaking = speaking.then(() => g === gen && speak(said?.text ?? HELLO, g, id, '', voice, said?.files)).then(last => {
        if (voicing === id) Promise.resolve(g === gen && last).then(() => { if (voicing === id) { voicing = null; render(); } });
        if (g !== gen) return;
        spoken = id;
        const q = openQ(said);
        if (q && !q.email) { asked = q.id; ask(q); }
        else if (mailQ()) { asked = v.email.q.id; askMail(v.email); }
        else if (said?.noReply) offerTerminal(true);
        render(); // typed out: Next, if it is a reply you haven't moved on from (the hold may have begun while it typed)
      });
    } else {
      nexting(holding && spoken === id && !asked); // a question's choices are how you move on from it: no Next beside them
      cue(); // Next · n more, as lines come to wait behind this one
      if (spoken === id && !asked && mailQ()) { asked = v.email.q.id; askMail(v.email); } // a draft shown while this line stood
    }
  }
  if (mode !== 'said') { shownLine = null; nexting(false); offerTerminal(false); }
  // The step paper: the steps of your message Vega is on, or of its own turn; the current one is said in the box when the box shows it
  const hold = holdText(v.held);
  if (v.working) renderLedger(v.steps, v.since, { now: holding || mode !== 'status', held: holding ? v.pinned : null, hold });
  else if (v.own) renderLedger(v.own.steps, v.own.steps[0].at, { now: holding || mode !== 'status', hold, lead: 1 });
  else renderLedger([], null, { hold });
  // Your reply holds the box while Vega is on your next: what you send now waits, and the input says so. Vega's own work alone
  // changes nothing here: a message sent then waits on the Queue paper, and the box says so as you send it
  const free = mode !== 'status' && !(holding && yoursWaits);
  if (mode !== boxMode || free !== wasFree) mine(free);
  wasFree = free;
  form.classList.toggle('wait', !free || mode === 'dialog' || mode === 'down' || !!v.queue.length);
  boxMode = mode;
  // An answer the server refused: say why, and put the question's options back
  const err = server.state.error;
  if (err) {
    server.state.error = '';
    oops(err.text);
    const q = mode === 'said' ? openQ(line) : null;
    if (q?.id === err.id && !q.email) { asked = err.id; ask(q); }
    else if (mode === 'said' && v.email?.q.id === err.id && mailQ()) { asked = err.id; askMail(v.email); }
  }
}
// ----- Read aloud (readaloud.js, Agent 007's; Kokoro on the computer running Star Quest, server/tts.js, and only there:
// without it the Read tool isn't shown and R does nothing): the Read tool, key R (never while typing), switches it on and off for this
// browser. While on, each new line of Vega's in the box is spoken as it types in, a page at a time, once: lines said
// before the page opened, statuses and notices never are. Moving on (Next, Enter, a send) stops the voice. Pressing Read
// while it speaks stops it, and turns it off. After a reload the browser lets the page speak only after a tap: a line
// that comes before one waits, the tool says Resume, and the first tap or key on the page speaks it
const preload = new Set(); // Vega's lines already in the thread when the page loaded
// One line at a time: while Read aloud speaks a line (voicing, its id), a newer one doesn't cut it off. The box keeps the
// line being read, its pages turning as they are spoken; the newer ones wait in heldBack, oldest first, and the hint
// says Next · n more. Read to its end, the next one shows and is read. Next or Enter on its last page skips ahead (the
// voice stops), a send or a status in the box stops it and drops what waited. A line waiting for the page's first tap
// holds nothing back (the newest replaces it, as before), and with Read off the newest line shows at once
function inTurn(newest) {
  if (!aloud.readOn() || aloud.needsResume()) { voicing = null; heldBack = []; return newest; }
  const lines = billionLines(), at = voicing ? lines.findIndex(m => m.id === voicing) : -1;
  if (at >= 0) {
    for (const m of lines.slice(at + 1)) if (fresh(m.id) && !heldBack.includes(m.id)) heldBack.push(m.id);
    return lines[at];
  }
  voicing = null;
  heldBack = heldBack.filter(id => lines.some(m => m.id === id) && fresh(id));
  return heldBack.length ? lines.find(m => m.id === heldBack[0]) : newest;
}
function skipAhead() { aloud.stop(); voicing = null; render(); } // Next: on to the next line waiting, which is read in its turn
function hush() { voicing = null; heldBack = []; aloud.stop(); }
const fresh = id => !preload.has(id) && !aloud.heard(id);
function readPage(m, page, i, n) {
  const text = [i === 0 ? aloud.questionLead(m) : '', aloud.plainForSpeech(page), i === n - 1 ? aloud.choicesForSpeech(m) : ''].filter(Boolean).join(' ');
  return aloud.say(text, m.id); // marked heard once spoken, not when it merely waits for a tap
}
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
  if (e.key !== 'r' && e.key !== 'R' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || termEl.open || readTool.hidden || e.target.closest('input, textarea, [contenteditable]')) return;
  e.preventDefault();
  readTool.click();
});
// The first tap or key on the page lets it speak (the Read tool's own click and R do that themselves)
const gesture = e => { if (!e.target.closest?.('.tool[aria-pressed], input, textarea, [contenteditable]') && (e.key === 'r' || e.key === 'R')) return; if (!e.target.closest?.('.tool[aria-pressed]')) aloud.unlock(); };
addEventListener('pointerdown', gesture, true);
addEventListener('keydown', gesture, true);

// ----- Vega's terminal: Party's, over Home. T or the tool opens it; Back, a click outside or Ctrl ] and Esc close it.
// Nothing under it changes: the draft, the queue and the page Vega's message is on are as they were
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
  resend(state);
  if (term.agent) term.show(state.screen); // its header is the dialog's own: Vega, and Back
  quiet(!!state.status?.quiet);
  render();
  badges(state); // the menu's: the Bulletin's open items, the Quests in review
});
if (matchMedia('(hover: hover)').matches) input.focus();

// The paper column ends above the plate and your box over it, however tall they grow. --box: how far the plate's top
// edge stands above the room's floor (offsets, so a send's fade or a transform doesn't move it); on a phone Billion
// always reaches below it, so the box hides where his art ends (mock.css, phones)
const boxAbove = () => { let y = 0; for (let el = plate; el && el !== room; el = el.offsetParent) y += el.offsetTop; return room.clientHeight - y; };
const fit = () => { roomy(); room.style.setProperty('--plate', `${dlg.offsetHeight}px`); room.style.setProperty('--box', `${boxAbove()}px`); room.style.setProperty('--yh', `${yours.offsetHeight}px`); fold(); }; // roomy: the input grew, or your box came
const sized = new ResizeObserver(fit); sized.observe(dlg); sized.observe(yours);
started = true;
