// Home: talking to Vega, live on Star Quest's server (billion.js). Vega's box is the conversation itself: every message
// the thread holds (server state.messages, as logRows lists them), yours and Vega's, oldest first and newest at the
// bottom, in the order the server keeps them. Nothing is paged, grouped, held back or reordered here (12/4: "Make it
// simple, just show what the logs show"). A question carries its choices in the list, an email draft its Send and
// Not now; the one live line under the list says what Vega is doing while a message of yours waits.
// Beside it, as before: the Queue and What I'm doing papers, an email draft's letters, Vega's terminal (term.js,
// Party's), Read aloud, the mic and attachments. mock.js (loaded first, a classic script) supplies mark and the menu keys.
import { connect, view, badges, fileSize, figures, logRows } from './billion.js';
import { terminal, restartIn } from './term.js';
import { render as md } from './md.js';
import { dictation, readVoiceSetup } from './voice.js';
import * as aloud from './readaloud.js';

const $ = s => document.querySelector(s);
const room = $('.room'), dlg = $('.dlg'), plate = $('.plate'), convo = $('.convo'), entries = $('.convo .entries'), jump = $('.jump');
const live = $('.live'), lineEl = $('.live .line'), subEl = $('.live .sub'), oopsEl = $('.oops');
const list = $('.choices'), also = $('.also'), form = $('.reply'), input = $('#say');
const papers = $('.papers'), ledger = $('.ledger'), rows = $('.ledger ol');
const lineup = $('.lineup'), notes = $('.lineup ol'), note = $('#note'), moreQ = $('.lineup .more-q');
const termTool = $('.tool[aria-haspopup=dialog]'), termEl = $('#term'), readTool = $('.tool[aria-pressed]');
const lettersEl = $('.letters'), cameEl = $('.letter.came'), draftLetter = $('.letter.draft'), draftEl = $('#draft');

const phone = matchMedia('(max-width: 760px)');
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const armed = () => { const at = Date.now() + 400; return () => Date.now() >= at; }; // a control that just appeared ignores a press meant for the last thing
const HELLO = 'Hello. I\'m Vega, your steward. Tell me what needs doing in plain words and I\'ll make it a quest, put a worker on it and see it through. You\'ll only hear from me when something needs your decision.';

const server = connect();
let v = view(server.state);

// ----- the conversation: the Log's entries (logRows), one renderer. Each entry: who said it and when, the words (markdown for
// either side, md.js's safe subset), what an answer answers (reQ), an email draft's recipient, the answer a question got, the files.
// An open question adds its choices, an open email draft its Send · Edit · Not now (controls). Rebuilt only where an entry changed
const hhmm = at => { const d = new Date(at); return Number.isNaN(+d) ? '' : (d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString([], { weekday: 'short' })} `) + d.toTimeString().slice(0, 5); };
const who = m => (m.from === 'billion' ? 'Vega' : m.re ? `You, to Q${m.re}` : m.reNote ? `You, re note${m.reNote.num ? ` ${m.reNote.num}` : ''}` : 'You');
function entry(m) {
  const li = document.createElement('li');
  li.className = m.from === 'billion' ? 'said by' : 'said';
  li.dataset.id = m.id;
  li.innerHTML = '<b><span></span><time></time></b><div class="body"></div>';
  li.querySelector('span').textContent = who(m);
  li.querySelector('time').textContent = hhmm(m.at);
  if (m.queued) li.querySelector('b').append(Object.assign(document.createElement('small'), { className: 'state', textContent: 'Waiting for Vega' })); // on the Queue paper too, where it can be withdrawn
  const body = li.querySelector('.body');
  if (m.reQ) body.append(Object.assign(document.createElement('p'), { className: 're', textContent: m.reQ.about })); // the header names Qn
  if (m.text) body.append(md(m.edited && m.text === 'Send' ? 'Send, with your edits' : m.text)); // the safe markdown subset (md.js), as the Log always had it
  if (m.q?.email) body.append(Object.assign(document.createElement('p'), { textContent: `Email to ${m.q.email.draft.to}: ${m.q.email.draft.subject}` }));
  if (m.q?.answer) body.append(Object.assign(document.createElement('p'), { className: 'chose', textContent: !m.q.choices || m.q.choices.includes(m.q.answer) ? `You chose ${m.q.answer}${m.q.edit ? ', with your changes' : ''}.` : `Q${m.q.n}: you answered in your own words.` }));
  if (m.files?.length) body.append(figures(m.files, { onLoad: stick })); // in the Backpack: a picture as a print, else the clip and name; each opens it
  const c = controls(m);
  if (c) li.append(c);
  return li;
}
// The open question an entry asks, as the thread has it now. Of the email drafts, only the latest is answerable (its letters are up)
const openQ = m => (m.q?.status === 'open' && !m.cancelled && (!m.q.email || v.email?.m.id === m.id) ? m.q : null);
// What an entry's controls depend on, so an entry is rebuilt when they change
const ctlKey = m => { const q = openQ(m); return q ? `${q.id}${q.email ? `:${v.email.state}:${editing}` : ''}:${replyTo === q.id}` : m.noReply && m.id === lastVega()?.id ? 'term' : ''; };
const keyOf = m => [m.id, m.text, m.q?.status, m.q?.answer, m.q?.answeredAt, m.q?.edit ? 'e' : '', m.queued ? 'w' : '', m.reQ?.about, (m.files || []).map(f => f.id).join('.')].join('|');
const lastVega = () => server.state.messages.findLast(m => m.from === 'billion' && !m.cancelled && !m.screen);

// ----- scrolling: the list keeps to its newest message while you are at the bottom: a new message scrolls it down. Scrolled up
// to read, it stays where you are and a "new messages" control over its foot takes you down. A message of yours always brings you down to it
const AT_END = 24; // px: this close to the bottom counts as there
const atEnd = () => convo.scrollHeight - convo.scrollTop - convo.clientHeight < AT_END;
let following = true, unseen = 0;
function toEnd() { convo.scrollTop = convo.scrollHeight; following = true; setUnseen(0); }
function setUnseen(n) {
  unseen = n;
  jump.hidden = !n;
  jump.querySelector('span').textContent = n === 1 ? '1 new message' : `${n} new messages`;
}
const edge = () => { mark(convo); convo.classList.toggle('above', convo.scrollTop > 2); }; // more above or below than shows: that edge fades
const stick = () => { if (following) convo.scrollTop = convo.scrollHeight; edge(); }; // something grew (a picture loaded, the window resized)
convo.addEventListener('scroll', () => { following = atEnd(); if (following && unseen) setUnseen(0); edge(); }, { passive: true });
jump.addEventListener('click', () => { toEnd(); convo.focus({ preventScroll: true }); });
{ const grew = new ResizeObserver(stick); grew.observe(convo); grew.observe(entries); }

let shownKeys = new Map(), loadedOnce = false;
function renderConvo() {
  const rowsNow = logRows(server.state.messages);
  const was = new Map([...entries.querySelectorAll(':scope > li[data-id]')].map(li => [li.dataset.id, li]));
  const keys = new Map(), added = [];
  let prev = null;
  for (const m of rowsNow) {
    const key = keyOf(m), ctl = ctlKey(m), had = shownKeys.get(m.id);
    let li = was.get(m.id);
    if (!li || had?.key !== key) {
      const fresh = entry(m);
      if (li) li.replaceWith(fresh); else added.push(m);
      li = fresh;
    } else if (had.ctl !== ctl) { // only its controls changed: swap them, not the words (a screen reader would read the entry again)
      li.querySelector(':scope > .picks')?.remove();
      const c = controls(m);
      if (c) li.append(c);
    }
    was.delete(m.id);
    keys.set(m.id, { key, ctl });
    if (prev ? prev.nextElementSibling !== li : entries.firstElementChild !== li) (prev ? prev.after(li) : entries.prepend(li));
    prev = li;
  }
  was.forEach(li => li.remove()); // withdrawn, or dropped from the thread
  shownKeys = keys;
  // Sent from here and not in the thread yet: under the rest, until the server has it
  let pending = entries.querySelector('.pending');
  if (pending) { if (expecting && pending.dataset.nonce === expecting.nonce && !rowsNow.some(m => m.utterance === `chat-${expecting.nonce}`)) entries.append(pending); else { pending.remove(); pending = null; } }
  // Before the thread has arrived (or when it holds nothing), Vega's hello stands alone
  let hello = entries.querySelector('.hello');
  if (!rowsNow.length && !pending) {
    if (!hello) { hello = entry({ id: 'hello', from: 'billion', text: HELLO }); hello.classList.add('hello'); delete hello.dataset.id; hello.querySelector('time').remove(); entries.append(hello); }
  } else hello?.remove();
  if (!v.loaded) return;
  if (!loadedOnce) { loadedOnce = true; toEnd(); return; } // the page opens at the newest
  if (!added.length) return edge();
  added.forEach(m => entries.querySelector(`[data-id="${CSS.escape(m.id)}"]`)?.classList.add('new'));
  if (added.some(m => m.from !== 'billion' && m.utterance === `chat-${lastSent}`)) return toEnd(); // yours: down to it
  if (!following) return setUnseen(unseen + added.filter(m => m.from === 'billion').length);
  toEnd();
  edge();
}

// ----- a question in the list: its choices (the recommended one first and marked), Reply in your own words, Dismiss. Number
// keys pick the newest open question's choices (never while typing). An email draft: Send · Edit · Not now, and your own words
const CHOICE_WHAT = { Send: to => `Goes to ${to} now.`, Edit: () => 'Puts your cursor in the draft.', 'Not now': () => 'Stays a draft.' };
function controls(m) {
  const q = openQ(m);
  if (!q) {
    if (!m.noReply || m.id !== lastVega()?.id) return null;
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
      if (q.email) { const text = draftText(); keepEdit(q, null); server.answer(q.id, c, text); editing = false; } else server.answer(q.id, c);
    };
    box.append(b);
  });
  const own = Object.assign(document.createElement('button'), { type: 'button', className: 'btn own', textContent: 'Reply in your own words' });
  own.setAttribute('aria-pressed', replyTo === q.id);
  own.onclick = () => { if (!ready()) return; if (replyTo === q.id) { unreply(); render(); return; } replyTo = q.id; render(); mine(true, `Your answer to Q${q.n}`); input.focus(); };
  box.append(own);
  if (!q.email) {
    const dismiss = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: 'Dismiss' });
    dismiss.onclick = () => { if (!ready()) return; box.classList.add('sent'); if (replyTo === q.id) unreply(); server.dismiss(q.id); };
    box.append(dismiss);
  }
  return box;
}
// The newest open question's controls have the number keys, while it is the last thing asked of you: once you have said something
// else after it (anything but your own words answering it), the keys leave it, though its buttons stay
function currentPicks() {
  const g = [...entries.querySelectorAll('.picks[role=group]')].at(-1), li = g?.closest('li');
  if (!li) return null;
  const n = server.state.messages.find(m => m.id === li.dataset.id)?.q?.n;
  for (let x = li.nextElementSibling; x; x = x.nextElementSibling) {
    if (!x.matches('.said:not(.by)')) continue;
    if (server.state.messages.find(m => m.id === x.dataset.id)?.re !== n) return null;
  }
  return g;
}
let keyedFor = null; // the entry whose controls last took the keys
function markKeys() {
  const cur = currentPicks();
  entries.querySelectorAll('.picks[role=group]').forEach(p => p.classList.toggle('keyed', p === cur));
  // A new question while the input is empty: the keys go to its choices (focus leaves the input, as when the choices took the
  // input's place), so 1, 2… answer it at once; Enter or / goes back to the input (mock.js), and typing there is never taken
  const id = cur?.closest('li[data-id]')?.dataset.id ?? null;
  if (id !== keyedFor) {
    keyedFor = id;
    if (cur && keyboard && document.activeElement === input && !input.value.trim()) { cur.tabIndex = -1; cur.focus({ preventScroll: true }); }
  }
}
const keyboard = matchMedia('(hover: hover)').matches; // on a touch screen focus stays put: moving it would close the keyboard
// Choices holding the keys: a number picks (below), Esc goes to the menu (mock.js); Enter, / or any other letter goes back to the
// input, the letter typed into it, and never reaches the menu's keys
entries.addEventListener('keydown', e => {
  if (!e.target.matches('.picks') || e.metaKey || e.ctrlKey || e.altKey || /^[1-9]$/.test(e.key)) return;
  if (e.key === 'Enter' || e.key === '/') { e.preventDefault(); e.stopPropagation(); input.focus(); }
  else if (e.key.length === 1) { e.stopPropagation(); input.focus(); } // the letter lands in the input
});
addEventListener('keydown', e => {
  if (!/^[1-9]$/.test(e.key) || e.repeat || e.metaKey || e.ctrlKey || e.altKey || termEl.open) return;
  if (e.target.closest('input, textarea, [contenteditable]') || !list.hidden) return; // a dialog's options (mock.js) have the keys then
  const b = currentPicks()?.querySelectorAll('.pick')[e.key - 1];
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
input.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (input.value.trim() || picked.length) form.requestSubmit();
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
let expecting = null; // { nonce, at }: you said it here and the server doesn't have it yet: it shows at the list's foot, Sending…
let lastSent = null; // the nonce of your last send: when the thread has it, the list comes down to it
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
  lastSent = nonce;
  showPending(text, sending, answers);
  render();
  toEnd();
  const r = await sent;
  if (!r.error) { keepPicked(picked); return; } // gone through: only what was picked since is kept
  // The connection died under it: it may have arrived, so it goes once more, with its nonce, when the socket is back
  const again = !!r.dropped && !answers;
  setUnsent({ key, nonce, again });
  if (!picked.length) { picked = sending; renderPicked(); } // not sent: the files are back on the input
  if (!input.value) { input.value = text; input.dispatchEvent(new Event('input')); }
  if (expecting?.nonce === nonce) { expecting = null; entries.querySelector('.pending')?.remove(); }
  if (answers && server.state.messages.some(m => m.q?.id === answers && m.q.status === 'open')) { replyTo = answers; mine(true); }
  render();
  oops(again ? `${r.error} It goes again once the connection is back.` : r.error);
});
// What you just sent, at the foot of the list until the thread has it: Sending…, then it is the thread's own entry
function showPending(text, files, answers) {
  entries.querySelector('.pending')?.remove();
  const q = answers && server.state.messages.find(m => m.q?.id === answers)?.q;
  const li = entry({ id: 'pending', from: 'owner', text, ...(q ? { re: q.n } : {}) });
  li.classList.add('pending', 'new');
  delete li.dataset.id;
  li.dataset.nonce = expecting.nonce;
  li.querySelector('time').textContent = 'Sending…';
  if (files.length) li.querySelector('.body').append(Object.assign(document.createElement('p'), { className: 'files', textContent: files.map(f => f.name).join(', ') }));
  entries.append(li);
}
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
// Something didn't go through: said under the list, until the next send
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

// ----- the live line under the list: what Vega is doing while a message of yours waits, in Vega's own voice, set apart from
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
const countEl = $('.ledger .at-step'), holdEl = $('.ledger .hold');
// lead: rows ahead of the steps that aren't steps of Vega's (an own turn's reason), left out of "Step n"
function renderLedger(steps, since, { now = false, hold = null, lead = 0 } = {}) {
  const shown = now ? steps : steps.slice(0, -1);
  ledger.hidden = !shown.length && !hold;
  papers.hidden = ledger.hidden && lineup.hidden && lettersEl.hidden; // the Queue paper beside it, or an email's letters, keep the column up on their own
  room.classList.toggle('working', !!shown.length || !lineup.hidden || !lettersEl.hidden || steps.length > 0); // the work pose from the first step, not from the first finished one; not for a pause alone
  countEl.textContent = steps.length > lead ? `Step ${steps.length - lead}` : '';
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
  const fits = !phone.matches && !papers.hidden;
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
// can edit (Edit puts the cursor in it; Esc leaves it), a note under it. Its entry in the list has Send · Edit · Not now. Your edits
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
// Esc leaves the draft for its choices in the list, whose number keys work again; a click on it goes back in
draftEl.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing) return;
  e.preventDefault();
  e.stopPropagation();
  draftEl.blur();
  const picks = entries.querySelector(`[data-id="${CSS.escape(v.email?.m.id ?? '')}"] .picks`);
  (picks?.querySelector('.pick') ?? convo).focus({ preventScroll: true });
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
// workers, the auto-continues). A status, not speech: a row on the step paper (renderLedger), never in the list, whose
// replies and questions still show when they come (11/26: the owner had switched Vega to another model, and it went on answering).
// Worded for what is held, never as if Vega had stopped. The CLI's own line is the row's tooltip
const until = ms => {
  const d = new Date(ms), t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${t}`;
};
const holdText = h => (!h ? null : h.signedOut
  ? { head: 'Claude Code is signed out', more: 'Run claude in a terminal and type /login. Scheduled work and new workers wait until then.', line: h.line }
  : { head: `Paused until ${until(h.until)}`, more: 'Usage limit: scheduled work and new workers wait.', line: h.line });

// ----- from the server to the stage. The list is the thread, always. The live line under it shows one of four things, or
// nothing: a notice (no connection, Vega not running), Vega down and restarting, a dialog Vega is stuck on, or a status while a
// message of yours waits (Vega is on it, or on its own work with yours next). Vega's own work alone (a turn you didn't start:
// v.own) puts nothing on the live line (11/26: "if I don't send anything ... don't change your message box"): its steps are on
// the step paper
let mode = '', wasFree = true;
function render() {
  // A send that came back "dropped" had reached the thread after all: the input it was put back on clears
  if (unsent && server.state.messages.some(m => m.utterance === `chat-${unsent.nonce}` && !m.cancelled)) {
    if (JSON.stringify([input.value.trim(), picked.map(f => [f.name, f.size])]) === unsent.key) { clearInput(); picked = []; renderPicked(); }
    setUnsent(null);
  }
  // What you sent, settled: the server has it and Vega is on it, it waits in the queue, or Vega answered it (until then the live line says On it…)
  const had = expecting && server.state.messages.find(m => m.utterance === `chat-${expecting.nonce}`);
  if (had && (had.cancelled || v.working || v.queue.length || server.state.messages.some(m => m.replyTo === had.id) || Date.now() - Date.parse(expecting.at) > 10e3)) expecting = null;
  if (replyTo && !server.state.messages.some(m => m.q?.id === replyTo && m.q.status === 'open')) unreply(); // answered or dismissed elsewhere
  renderMail();
  renderConvo();
  markKeys();
  renderQueue(v.queue);
  readNewest();
  const why = !v.connected ? 'I can\'t hear you right now: the connection dropped. Trying again…'
    : !v.running && !v.down ? 'I\'m not running yet, so I can\'t pick up your messages.' : '';
  const yoursWaits = !!expecting || v.working || v.queue.length > 0; // a message of yours, sent and not yet answered
  mode = why ? 'notice' : v.down ? 'down' : v.dialog ? 'dialog' : yoursWaits ? 'status' : '';
  if (mode !== 'dialog') unstick();
  if (mode !== 'down') undown();
  if (mode !== 'status') room.classList.remove('busy');
  live.hidden = !mode;
  if (mode === 'notice') {
    stopTicking();
    lineEl.className = 'line status';
    lineEl.textContent = why;
    subEl.textContent = '';
  } else if (mode === 'down') downed(v.down);
  else if (mode === 'dialog') stuck(v.dialog);
  else if (mode === 'status') {
    const last = v.working ? v.steps.at(-1) : null, own = !v.working && v.own?.steps.at(-1);
    // Yours waits behind a turn of Vega's own: what Vega is doing now, timed from that step, then "then yours" (the Queue paper has
    // your words). Its step number is on the paper, which has the steps before it
    if (own) status(stepText(own), own.at, 'then yours');
    else status(last ? stepText(last) : 'On it…', last?.at || (v.working ? v.since : expecting?.at ?? v.queue[0]?.deliveredAt ?? v.queue[0]?.at));
  } else { stopTicking(); lineEl.className = 'line'; lineEl.textContent = subEl.textContent = ''; } // nothing to say: the line is empty (and hidden)
  if (stuckOn === null && downSince === null) { list.hidden = also.hidden = true; }
  // The step paper: the steps of your message Vega is on, or of its own turn; the current one is on the live line when it shows it
  const hold = holdText(v.held);
  if (v.working) renderLedger(v.steps, v.since, { now: mode !== 'status', hold });
  else if (v.own) renderLedger(v.own.steps, v.own.steps[0].at, { now: mode !== 'status', hold, lead: 1 });
  else renderLedger([], null, { hold });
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
    const li = err.id && [...entries.querySelectorAll('li[data-id]')].find(x => x.querySelector('.picks.sent') && server.state.messages.find(m => m.id === x.dataset.id)?.q?.id === err.id);
    li?.querySelector('.picks').classList.remove('sent');
  }
}

// ----- Read aloud (readaloud.js, Agent 007's; Kokoro on the computer running Star Quest, server/tts.js, and only there:
// without it the Read tool isn't shown and R does nothing): the Read tool, key R (never while typing), switches it on and off for this
// browser. While on, each new message of Vega's is spoken when it comes, once, one after another in the order they came (a turn
// that asks a question and then replies: the question, then the reply): messages in the thread when the page opened, statuses and
// notices never are. A send stops it and drops what waited. Pressing Read while it speaks stops it, and turns it off. After a reload
// the browser lets the page speak only after a tap: a message that comes before one waits, the tool says Resume, and the first tap
// or key on the page speaks it
const preload = new Set(); // Vega's messages already in the thread when the page loaded
let preloaded = false, toSay = [], saying = false;
const queued = new Set(); // every message ever put on toSay: each is read once
function readNewest() {
  if (!v.loaded) return;
  const vega = server.state.messages.filter(m => m.from === 'billion' && !m.cancelled && !m.screen);
  if (!preloaded) { preloaded = true; vega.forEach(m => preload.add(m.id)); return; }
  for (const m of vega) {
    if (preload.has(m.id) || queued.has(m.id)) continue;
    queued.add(m.id);
    if (aloud.readOn() && !aloud.heard(m.id)) toSay.push(m);
  }
  sayNext();
}
function sayNext() {
  if (saying || !toSay.length) return;
  const m = toSay.shift();
  saying = true;
  aloud.say(aloud.speakableText(m), m.id).then(() => { saying = false; sayNext(); }); // marked heard once spoken, not when it merely waits for a tap
}
function hush() { toSay = []; aloud.stop(); }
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
  else { if (aloud.readOn()) toSay = []; aloud.setReadOn(!aloud.readOn()); }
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
// Nothing under it changes: the draft, the queue and where the list is scrolled are as they were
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

// The paper column ends above the plate, however tall it grows. --box: how far the plate's top edge stands above the room's
// floor (offsets, so a transform doesn't move it); on a phone Vega always reaches below it, so the box hides where the art ends (mock.css, phones)
const boxAbove = () => { let y = 0; for (let el = plate; el && el !== room; el = el.offsetParent) y += el.offsetTop; return room.clientHeight - y; };
const fit = () => { room.style.setProperty('--plate', `${dlg.offsetHeight}px`); room.style.setProperty('--box', `${boxAbove()}px`); fold(); };
new ResizeObserver(fit).observe(dlg);
