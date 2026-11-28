// Backpack: the user's files and the keys Star Quest uses, live on Star Quest's
// server (billion.js backpack()). Items sit in inventory slots, each a preview of
// its file (an image as a thumbnail, text as its first lines, anything else its
// type tile); a click opens its detail view (the file large, then who handed it
// over, why, its quest and where it sits on disk); × deletes one, and Select picks
// several to delete at once, always through one confirm, since the files go from disk. Keys on a ring
// by name, what they open and their state, never a secret. The lock and Renew
// with Vega are display only for now.
import { connect, backpack, badges, fileSize } from './billion.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const STATES = { works: ['i i-tick', 'Works'], expired: ['nib', 'Expired'], missing: ['nib', 'Missing'], out: ['nib', 'Not signed in'], offline: ['nib', 'Can\'t reach it'] };

const engine = connect();
let asked = false, refocus = null; // refocus: the item to focus once a deletion has redrawn the bag
let items = [], selecting = false, anchor = null; // anchor: the slot a shift-click range runs from
const picked = new Set(), texts = new Map(); // texts: a text file's first lines, by id, fetched once

const tile = i => `<span class="tile"><i class="i i-${i.icon}"></i><em>${esc(i.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? i.kind)}</em></span>`;
function preview(i) {
  if (i.preview === 'image') return `<span class="pv img"><img src="${esc(i.href)}" alt="" loading="lazy" decoding="async"></span>`;
  if (i.preview === 'text') return `<span class="pv txt" data-src="${esc(i.href)}">${tile(i)}<pre>${esc(texts.get(i.id) ?? '')}</pre></span>`;
  return `<span class="pv">${tile(i)}</span>`;
}

function slot(i) {
  const on = picked.has(i.id), label = `${i.name}, ${i.kind}, ${fileSize(i.size)}`;
  return `<li class="slot${on ? ' on' : ''}" data-id="${esc(i.id)}">
    ${preview(i)}
    <b><a href="${esc(i.href)}" target="_blank" rel="noopener noreferrer" aria-haspopup="dialog"${selecting ? ' tabindex="-1"' : ''}>${esc(i.name)}</a></b>
    <small>${esc(fileSize(i.size))} · ${esc(day(i.at))}</small>
    <input class="pick" type="checkbox"${on ? ' checked' : ''}${selecting ? '' : ' tabindex="-1"'} aria-label="Select ${esc(label)}">
    <button class="drop" type="button" title="Delete"${selecting ? ' hidden' : ''}><i class="i i-x"></i><span class="vh">Delete ${esc(i.name)}</span></button></li>`;
}

function key(k) {
  const [icon, label] = STATES[k.state] ?? STATES.missing;
  return `<li><span class="kk"><i class="i i-${k.icon === 'plug' ? 'plug' : 'key'}"></i></span><div><b>${esc(k.name)}</b><p>${esc(k.opens)}</p></div><span class="state"><i class="${icon}"></i>${label}</span>
    ${k.asks ? '<span class="asks"><i class="i i-lock"></i>Vega asks before using</span>' : ''}
    ${(k.state === 'expired' || k.state === 'missing' || k.state === 'out') && k.id !== 'claude' ? '<a class="btn" href="/">Renew with Vega</a>' : ''}</li>`;
}

// "GitHub: old-laptop" reads as "GitHub key for old-laptop"
const label = k => k.name.replace(/^(.+?): (.+)$/, '$1 key for $2').replace(/^([^:]+)$/, '$1 key');
function says(b) {
  if (!b.keys) return 'I\'m trying each key now. I see its name and whether it opens its door, never the secret.';
  const bad = b.renew;
  if (!bad.length) return 'Every key works. I see a key\'s name and whether it opens its door, never the secret.';
  const [k] = bad, more = bad.length > 1 ? ` ${n(bad.length - 1, 'other key')} ${bad.length > 2 ? 'need' : 'needs'} you too.` : '';
  // Vega thinks with Claude Code: without it there is no Vega to renew it with, so the key's own line says what to do
  if (k.id === 'claude' && k.state !== 'offline') return `${/Not installed/.test(k.opens) ? 'I can\'t think without Claude Code, and it isn\'t installed here. Get it from claude.com/claude-code.' : 'I can\'t think without Claude Code, and it isn\'t signed in. Run claude in a terminal to sign in.'}${more}`;
  return k.state === 'offline'
    ? `I can't reach ${k.name.replace(/^Git: /, '')} right now, so I can't tell whether that key works.${more}`
    : `${k.state === 'expired' ? `The ${label(k)} has run out` : `I have no working ${label(k)}`}, so I can't use it until you renew it. Tell me on Home and we'll do it together.${more}`;
}

// The purse's word (public/purse.js): null while Finance isn't installed, else how many banks need a new login
let money = null, last = null;
document.addEventListener('sq-money', e => { money = e.detail; drawn = ''; if (last) render(last); });
const banksSay = m => (m?.need ? `${m.need === 1 ? `${m.needNames[0]} needs` : `${m.need} banks need`} you to log in again, so ${m.need === 1 ? 'its' : 'their'} accounts show their last balances. Reconnect is in Financial accounts on the ring. ` : '');

let drawn = '';
function render(state) {
  last = state;
  const b = backpack(state);
  badges(state);
  if (state.connected && !asked) { asked = engine.readKeys(); } // once a connection: the server reads them at most once a minute
  if (!state.connected) asked = false;
  const key_ = JSON.stringify([b.items, b.keys, b.keysError, b.loaded, money]);
  if (key_ === drawn) return;
  drawn = key_;
  const renew = b.renew.filter(k => k.state !== 'offline').length, banks = money?.need ?? 0, count = $('.menu [data-dest=backpack] .count');
  count.hidden = !(renew + banks);
  count.innerHTML = renew + banks ? `${renew + banks}<span class="vh"> ${[renew && n(renew, 'key') + ' to renew', banks && `${n(banks, 'bank')} ${banks === 1 ? 'needs' : 'need'} you`].filter(Boolean).join(', ')}</span>` : '';
  const ring = b.keys ? b.keys.length + (money ? 1 : 0) : 0;
  $('.meta').textContent = b.loaded ? `${money ? 'Your purse, and what' : 'What'}'s in the bag: ${n(b.items.length, 'file')}${b.keys ? `, and ${n(ring, 'key')} on the ring` : ''}.` : '';
  $('.word p').textContent = banksSay(money) + (b.keysError || says(b));
  $('#items span').textContent = `${b.items.length} of ${b.slots} slots`;
  items = b.items;
  for (const id of picked) if (!items.some(i => i.id === id)) picked.delete(id);
  if (selecting && !items.length) selecting = false;
  draw(b.slots);
  if (peek.open) shown && items.some(i => i.id === shown) ? peekBits() : peek.close();
  if (refocus) { (slotOf(refocus)?.querySelector(selecting ? '.pick' : 'a') ?? $('#items')).focus(); refocus = null; }
  $('#keys span').textContent = b.keys ? `${ring} on the ring` : 'Checking…';
  $('.keys').innerHTML = (b.keys ?? []).map(key).join('');
}

// ----- the slots, and selecting several to delete
const slotsEl = $('.slots'), bar = $('.selbar'), ask = $('#ask'), modeBtn = $('.pick-mode');
const slotOf = id => slotsEl.querySelector(`.slot[data-id="${CSS.escape(id)}"]`);
let slotCount = 12;
function draw(slots = slotCount) {
  slotCount = slots;
  const focused = document.activeElement?.closest?.('.slot[data-id]')?.dataset.id, onPick = document.activeElement?.matches?.('.pick');
  slotsEl.innerHTML = items.map(slot).join('') + '<li class="slot empty"><span class="vh">Empty slot</span></li>'.repeat(Math.max(0, slots - items.length));
  if (focused && !refocus) slotOf(focused)?.querySelector(onPick && selecting ? '.pick' : 'a')?.focus();
  texts.size < items.length && watchTexts();
  marks();
}
// What changes when the selection does, without redrawing the previews
function marks() {
  $('.bag').classList.toggle('selecting', selecting);
  modeBtn.setAttribute('aria-pressed', selecting);
  modeBtn.hidden = !items.length;
  for (const li of slotsEl.querySelectorAll('.slot[data-id]')) {
    const on = picked.has(li.dataset.id);
    li.classList.toggle('on', on);
    li.querySelector('.pick').checked = on;
  }
  bar.hidden = !selecting;
  const k = picked.size;
  bar.querySelector('.n').textContent = k ? `${n(k, 'file')} selected` : 'Pick files to delete';
  bar.querySelector('.del').disabled = !k;
  bar.querySelector('.all').textContent = k === items.length ? 'Select none' : 'Select all';
}
function mode(on, focusId) {
  if (on === selecting) return;
  selecting = on;
  if (!on) { picked.clear(); anchor = null; }
  refocus = focusId ?? null;
  draw();
  if (refocus) { slotOf(refocus)?.querySelector(on ? '.pick' : 'a')?.focus(); refocus = null; }
}
function toggle(id, on, range) {
  const ids = items.map(i => i.id), from = ids.indexOf(anchor), to = ids.indexOf(id);
  for (const x of range && from >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id]) on ? picked.add(x) : picked.delete(x);
  anchor = id;
  if (!selecting) mode(true, id);
  marks();
}

// A text file's first lines, read when its slot scrolls into view: the first 2 KB, by Range, never more
const seen = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => e.isIntersecting && (seen.unobserve(e.target), readText(e.target))), { rootMargin: '200px' }) : null;
function watchTexts() {
  for (const pv of slotsEl.querySelectorAll('.pv.txt')) if (!texts.has(pv.closest('.slot').dataset.id)) seen ? seen.observe(pv) : readText(pv);
}
async function readText(pv) {
  const id = pv.closest('.slot')?.dataset.id;
  if (!id || texts.has(id)) return;
  texts.set(id, '');
  try {
    const r = await fetch(pv.dataset.src, { headers: { Range: 'bytes=0-2047' } });
    if (!r.ok) throw new Error(r.status);
    const raw = new TextDecoder().decode(new Uint8Array(await r.arrayBuffer()).slice(0, 2048));
    if (/\0/.test(raw)) throw new Error('binary');
    const head = raw.replace(/\r\n?/g, '\n').replace(/\uFFFD$/, '').split('\n').slice(0, 12).join('\n').trimEnd();
    texts.set(id, head);
    const pre = slotOf(id)?.querySelector('.pv.txt pre');
    if (pre) pre.textContent = head;
  } catch { /* the type tile stays */ }
}
// An image the browser can't draw (a HEIC in Chrome, a broken file) leaves its type tile
slotsEl.addEventListener('error', e => {
  const item = e.target.matches?.('.pv img') && items.find(i => i.id === e.target.closest('.slot').dataset.id);
  if (item) e.target.outerHTML = tile(item);
}, true);

slotsEl.addEventListener('click', e => {
  const li = e.target.closest('.slot[data-id]');
  if (!li) return;
  const id = li.dataset.id, box = e.target.closest('.pick');
  if (e.target.closest('.drop')) return confirmDelete([id]);
  if (box) return toggle(id, box.checked, e.shiftKey);
  if (!selecting) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a modified click on the name opens the file itself, as a link does
    e.preventDefault();
    return show(id, e.detail > 0);
  }
  e.preventDefault();
  toggle(id, !picked.has(id), e.shiftKey);
});
slotsEl.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.pick')) { e.preventDefault(); e.target.click(); } });
modeBtn.addEventListener('click', () => mode(!selecting, selecting ? null : items[0]?.id));
bar.querySelector('.all').addEventListener('click', () => { picked.size === items.length ? picked.clear() : items.forEach(i => picked.add(i.id)); marks(); });
bar.querySelector('.del').addEventListener('click', () => confirmDelete([...picked]));
bar.querySelector('.cancel').addEventListener('click', () => mode(false));

// Esc leaves Select (before the menu's Esc takes it Home: this listener is on the document, the menu's on
// the window); Delete or Backspace deletes what is picked. Never while the confirm or another dialog is open.
document.addEventListener('keydown', e => {
  if (!selecting || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open], :popover-open') || e.target.closest('input:not(.pick), textarea')) return;
  if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); mode(false, document.activeElement?.closest?.('.slot[data-id]')?.dataset.id); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && picked.size) { e.preventDefault(); confirmDelete([...picked]); }
});

// One confirm for both × and a selection: the files go from disk, so nothing is deleted without it
let pending = [];
function confirmDelete(ids) {
  pending = ids.filter(id => items.some(i => i.id === id));
  if (!pending.length) return;
  const one = pending.length === 1 && items.find(i => i.id === pending[0]);
  ask.querySelector('h2').textContent = one ? `Delete ${one.name}?` : `Delete ${pending.length} files?`;
  ask.querySelector('p').textContent = `This can't be undone: ${one ? 'the file goes' : 'the files go'} from this machine, and the Log's ${one ? 'link to it stops' : 'links to them stop'} working.`;
  ask.querySelector('.go').textContent = one ? 'Delete' : `Delete ${pending.length}`;
  ask.returnValue = '';
  ask.showModal();
  ask.querySelector('.keep').focus();
}
ask.addEventListener('close', () => {
  if (ask.returnValue !== 'delete' || !pending.length) return;
  // The focus goes to the first slot after the deleted ones (or before them) once the bag is redrawn
  const ids = items.map(i => i.id), gone = new Set(pending), last = Math.max(...pending.map(id => ids.indexOf(id)));
  refocus = ids.slice(last + 1).find(id => !gone.has(id)) ?? ids.slice(0, last).reverse().find(id => !gone.has(id)) ?? 'none';
  if (!engine.remove(pending)) { refocus = null; return say('Not connected. Try again in a moment.'); }
  if (selecting) { selecting = false; anchor = null; } // a selection deleted is Select done
  if (peek.open) peek.close(); // deleted from the detail view: back to the bag, the focus on the next slot
  picked.clear();
  pending = [];
});
// ----- the detail view: the file large, then what it is, who handed it over, why, its quest, where it sits on disk
const peek = $('#peek'), view = peek.querySelector('.view'), facts = peek.querySelector('.facts');
const TEXT_CAP = 200 * 1024; // the most of a text file the view reads
let shown = null, seq = 0;   // shown: the item in the view; seq: which open a text read belongs to
const when = iso => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
function bigTile(i) {
  const t = el('div', 'tile big');
  t.innerHTML = tile(i).replace(/^<span class="tile">|<\/span>$/g, ''); // the icon and the escaped extension
  t.append(el('p', null, i.kind === 'PDF' ? 'Open shows it in the browser.' : 'No preview for this kind of file. Open downloads or shows it.'));
  return t;
}
// pointer: opened by a click, so Close takes the focus without its ring (a key shows it)
function show(id, pointer = false) {
  if (!items.some(i => i.id === id)) return;
  shown = id;
  peekBits();
  if (!peek.open) peek.showModal();
  peek.querySelector('.close').focus({ focusVisible: !pointer });
}
// Everything in the view for the shown item; the preview only when the item changed (a redraw keeps a scrolled text)
function peekBits() {
  const at = items.findIndex(i => i.id === shown), i = items[at];
  peek.querySelector('h2').textContent = i.name;
  peek.querySelector('.at').textContent = items.length > 1 ? `${at + 1} of ${items.length}` : '';
  peek.querySelector('.go-prev').disabled = at <= 0;
  peek.querySelector('.go-next').disabled = at >= items.length - 1;
  peek.querySelector('.open').href = i.href;
  peek.querySelector('.del').querySelector('.vh')?.remove();
  peek.querySelector('.del').append(el('span', 'vh', ` ${i.name}`));
  if (view.dataset.id !== i.id) preview_(i);
  details(i);
}
function preview_(i) {
  const mine = ++seq;
  view.dataset.id = i.id;
  view.className = 'view';
  view.replaceChildren();
  if (i.preview === 'image') {
    const img = el('img');
    img.alt = i.name;
    img.addEventListener('error', () => mine === seq && (view.className = 'view', view.replaceChildren(bigTile(i))));
    img.src = i.href;
    view.classList.add('img');
    view.append(img);
  } else if (i.preview === 'text') {
    view.classList.add('txt');
    readAll(i, mine);
  } else if (i.kind === 'PDF') {
    // The browser's own PDF viewer, same origin (the route serves a PDF unsandboxed for just this)
    const f = el('iframe');
    f.title = i.name;
    f.src = i.href;
    view.classList.add('pdf');
    view.append(f);
  } else view.append(bigTile(i));
}
async function readAll(i, mine) {
  try {
    const r = await fetch(i.href, { headers: { Range: `bytes=0-${TEXT_CAP - 1}` } });
    if (!r.ok) throw new Error(r.status);
    const raw = new TextDecoder().decode(new Uint8Array(await r.arrayBuffer()).slice(0, TEXT_CAP));
    if (mine !== seq) return;
    if (/\0/.test(raw)) throw new Error('binary');
    const pre = el('pre', null, raw.replace(/\r\n?/g, '\n').replace(/\uFFFD$/, ''));
    pre.tabIndex = 0; // scrolls by keyboard; ← and → still move between files
    pre.setAttribute('aria-label', `${i.name}, its text`);
    view.replaceChildren(pre);
    if (i.size > TEXT_CAP) view.append(el('p', 'cap', `The first ${TEXT_CAP / 1024} KB of ${fileSize(i.size)}. Open shows the whole file.`));
  } catch { if (mine === seq) { view.className = 'view'; view.replaceChildren(bigTile(i)); } }
}
function details(i) {
  const row = (term, ...dd) => { const d = el('dd'); d.append(...dd); facts.append(el('dt', null, term), d); };
  const ext = i.name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase();
  facts.replaceChildren();
  row('Type', ext && !i.kind.includes(ext) ? `${i.kind}, ${ext}` : i.kind);
  row('Size', i.size >= 1000 ? `${fileSize(i.size)} (${i.size.toLocaleString('en-GB')} bytes)` : fileSize(i.size));
  row('Came', when(i.at));
  const who = !i.from || i.from === 'owner' ? 'You' : i.from === 'Billion' ? 'Vega' : `${i.from}, a worker`; // 'Billion': the stored id of the character's files, shown as its name
  row('From', who);
  if (i.why) row(i.from === 'owner' || !i.from ? 'You said' : 'Why', el('q', null, i.why));
  if (i.questTitle) {
    const a = el('a', null, i.questTitle);
    a.href = `quests.html#q-${encodeURIComponent(i.questId ?? '')}`;
    row('Quest', a);
  }
  if (i.path) {
    const copy = el('button', 'btn copy', 'Copy');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(i.path); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it to copy'; }
    });
    row('On disk', el('code', null, i.path), copy);
    facts.append(el('p', 'note', 'Give Vega this path to have it read or use the file.'));
  }
}
function step(by) {
  const at = items.findIndex(i => i.id === shown) + by;
  if (at < 0 || at >= items.length) return;
  shown = items[at].id;
  peekBits();
}
peek.querySelector('.go-prev').addEventListener('click', () => step(-1));
peek.querySelector('.go-next').addEventListener('click', () => step(1));
peek.querySelector('.del').addEventListener('click', () => confirmDelete([shown]));
peek.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('#ask[open]')) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); }
});
// Closed (Esc, Close, a click outside): the focus goes back to the slot it showed, unless it was deleted
peek.addEventListener('close', () => {
  if (peek.open) return; // the event comes a task late: a view opened again since is not the one that closed
  seq++;
  view.replaceChildren();
  delete view.dataset.id;
  if (shown && !refocus) slotOf(shown)?.querySelector('a')?.focus();
  shown = null;
});

const say = text => { $('.word p').textContent = text; };
let lastError = null;
engine.on(state => { if (state.error?.id === 'backpack' && state.error !== lastError) { lastError = state.error; say(state.error.text); } });
engine.on(render);
