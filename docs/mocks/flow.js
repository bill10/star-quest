// Mock only. Two scripted flows on one page: flow.html?flow=chat and ?flow=briefing. Nothing the player types is read; it is shown, then the next beat plays. Replay is a plain reload.
// Pacing is an LLM's: seconds of thinking, tens of seconds of work, in real time. A click on the room or any key skips the current wait.
const $ = s => document.querySelector(s);
const room = $('.room'), dlg = $('.dlg'), plate = $('.plate'), yours = $('.yours'), say = $('.say'), lineEl = $('.line'), subEl = $('.sub'), hint = $('.next');
const list = $('.choices'), also = $('.also'), form = $('.reply'), input = $('#say');
const papers = $('.papers'), card = $('.card'), ledger = $('.ledger'), rows = $('.ledger ol');
const quests = $('#quests'), foot = $('.foot'), count = $('#count');
const queue = $('.queue'), notes = $('.queue ol'), note = $('#note'), logbook = $('#log'), entries = $('#log .entries'), logTool = $('.tool[aria-controls=log]');

const moved = matchMedia('(prefers-reduced-motion: no-preference)').matches;
const phone = matchMedia('(max-width: 760px)');
const beat = moved ? 900 : 2200; // with no typing to watch, lines need longer on screen
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const wait = ms => new Promise(r => setTimeout(r, ms));
const typing = () => document.body.classList.contains('typing');
// A control that just appeared ignores presses for a moment: a held key or a double click meant for the last thing must not answer a decision.
const armed = () => { const at = Date.now() + 400; return () => Date.now() >= at; };

// A wait runs on the clock in real time. A click on the room or any key skips this one wait; typing to Vega or using a control doesn't.
function pause(ms, tick) {
  return new Promise(done => {
    const start = Date.now();
    const run = setInterval(() => tick?.((Date.now() - start) / 1000), 200);
    const stop = () => {
      clearTimeout(end); clearTimeout(arm); clearInterval(run);
      removeEventListener('click', onClick);
      removeEventListener('keydown', onKey);
      done();
    };
    const onClick = e => { if (!e.target.closest('a, button, textarea, .notice, .papers, .queue')) stop(); };
    const onKey = e => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.matches('textarea') || reading()) return;
      if (e.key.length > 1 && e.key !== 'Enter') return; // Shift, Tab, arrows, F5: not a press at the room
      if (e.target.matches('a, button') && (e.key === 'Enter' || e.key === ' ')) return;
      stop();
    };
    const end = setTimeout(stop, ms);
    // Armed a task later, so the press that started this wait can't also skip it.
    const arm = setTimeout(() => { addEventListener('click', onClick); addEventListener('keydown', onKey); });
  });
}
if (!matchMedia('(hover: hover)').matches) hint.querySelector('kbd').textContent = 'Tap';

// The hint shows while more of Vega's message remains: a next page, or on a phone more of the line below
const cue = () => { mark(lineEl); hint.hidden = !(onMore || below(lineEl)); if (!onMore) hint.querySelector('.pg').textContent = ''; };
const forth = () => onward(lineEl) || onMore?.();
lineEl.addEventListener('scroll', cue);
document.fonts?.ready.then(() => cue());
addEventListener('resize', () => cue());

// ----- the views: Home and Bulletin are one room with different paper out. The menu marks Bulletin while it is out
function view(name) {
  shut();
  room.dataset.view = name;
  room.classList.toggle('scene', name !== 'home'); // the Bulletin is the evidence stage: Vega aside, the notice in the paper's place, the full-width box
  const dest = name === 'home' ? 'home' : 'bulletin';
  document.querySelectorAll('.menu [data-dest]').forEach(t => t.dataset.dest === dest ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current'));
}
// The Bulletin's badge counts what is open on the bulletin, and goes when nothing is
const badge = n => { count.textContent = n; count.parentNode.hidden = !n; };

// ----- the Log: a letter like any other evidence. Vega steps aside and it takes the paper's place. Every message, oldest first and opened at the newest, each in full
const reading = () => room.classList.contains('reading');
function shut() {
  if (!reading()) return;
  room.classList.remove('reading');
  logTool.setAttribute('aria-expanded', false);
}
logTool.addEventListener('click', () => {
  if (reading()) return shut();
  room.classList.add('reading');
  logTool.setAttribute('aria-expanded', true);
  logbook.scrollTop = logbook.scrollHeight; // the newest message is in view
  logbook.focus({ preventScroll: true });
});
logbook.querySelector('.shut').addEventListener('click', shut);
addEventListener('keydown', e => { if (e.key === 'Escape') shut(); });

// User text is never parsed into markup: paragraphs and pipe tables are built from text nodes. Vega's scripted extras (an image, a file) are the script's own markup.
function md(text) {
  const out = document.createDocumentFragment();
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n').filter(l => l.trim());
    if (lines.length > 1 && lines.every(l => /^\s*\|.*\|\s*$/.test(l))) {
      const [head, ...body] = lines.filter(l => !/^[\s|:-]+$/.test(l)).map(l => l.trim().slice(1, -1).split('|').map(c => c.trim()));
      const table = document.createElement('table'), tbody = table.createTBody();
      const row = (section, cells, tag) => {
        const tr = section.insertRow();
        cells.forEach((c, j) => { const cell = document.createElement(tag(j)); cell.textContent = c; tr.append(cell); });
      };
      row(table.createTHead(), head, () => 'th');
      body.forEach(cells => row(tbody, cells, j => j ? 'td' : 'th'));
      out.append(table);
    } else if (lines.length) {
      const p = document.createElement('p');
      p.textContent = lines.join('\n');
      out.append(p);
    }
  }
  return out;
}
function log(speaker, text, { at, extra = '' } = {}) {
  const li = document.createElement('li');
  li.className = speaker === 'Vega' ? 'said by' : 'said';
  li.innerHTML = '<b><span></span><time></time></b><div class="body"></div>';
  li.querySelector('span').textContent = speaker;
  li.querySelector('time').textContent = at ?? new Date().toTimeString().slice(0, 5);
  li.querySelector('.body').append(md(text));
  li.querySelector('.body').insertAdjacentHTML('beforeend', extra);
  entries.append(li);
  return li;
}
// Yesterday, so the Log opens on a real history: an attachment, folded work details, a table and an image
[
  ['You', 'Yesterday 22:14', 'Ship dark mode for the settings page, and fix the login bug. Here\'s the error people see.', '<a class="file" href="#"><i class="i i-clip"></i>login-error.png</a>'],
  ['Vega', 'Yesterday 22:15', 'On it. Dark mode is mostly styles, so a worker can take it tonight. The login bug needs reading first: the screenshot shows a blank page after sign-in, which usually means a session check gone wrong. I\'ll have both ready for you to look at by morning.',
    '<details><summary>Work details, 3 steps</summary><ol><li>Read the login code <time>0:41</time></li><li>Found the expired session check <time>1:12</time></li><li>Posted the quest <time>0:06</time></li></ol></details>'],
  ['Vega', 'Yesterday 23:02', 'Where the plate fix stands, screen by screen. Home and the Bulletin share one plate, so one fix covers both; the Voice screen is the one I\'d still check.\n\n| Screen | Status | Next step |\n| --- | --- | --- |\n| Home | Fixed in PR #5 | Merge it |\n| Bulletin | Fixed in PR #5 | Merge it |\n| Voice | Not checked yet | Wren checks it today |',
    '<figure><img src="screenshots/you-plate-after-chat-desktop-long.png" alt="Home after the fix: the player\'s plate holds a long message at full width" width="1280" height="800" loading="lazy"><figcaption>Home after the fix, on a long message.</figcaption></figure>'],
].forEach(([who, at, text, extra]) => log(who, text, { at, extra }));

// ----- the input: Enter sends what you typed, Shift+Enter is a new line. Empty, Enter shows Vega's next page. It grows to six lines (four on a phone), then scrolls
let onSend = null, onMore = null, early = null, sentFrom = null;
// The top left of the text in the input, in the viewport
const words = () => { const r = input.getBoundingClientRect(), s = getComputedStyle(input); return { x: r.left + input.clientLeft + parseFloat(s.paddingLeft), y: r.top + input.clientTop + parseFloat(s.paddingTop) }; };
const clearInput = () => { input.value = ''; input.dispatchEvent(new Event('input')); };
function mine(yes, hint) {
  form.classList.toggle('wait', !yes);
  room.classList.toggle('asking', yes);
  input.placeholder = hint || (yes ? 'Say something to Vega' : 'I\'ll read this when I look up');
}
input.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (input.value.trim()) form.requestSubmit();
  else if (!typing()) forth();
});
form.addEventListener('submit', e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text && !onSend) return;
  sentFrom = { text, ...words() }; // where the words sat, measured before the input clears: your box is born there
  clearInput();
  if (onSend) return onSend(text);
  if (room.classList.contains('busy')) { sentFrom = null; return enqueue(text); }
  early = text; // said while Vega was mid-line: it answers once it has finished
});
const hears = () => {
  if (early !== null) { const t = early; early = null; return Promise.resolve(t); }
  return new Promise(r => { onSend = t => { onSend = null; r(t); }; });
};
// Vega has more to show. Empty input: Enter or Space, or a click outside the input, shows it. Text in the input: Enter sends it, and Vega's message skips to its end.
addEventListener('keydown', e => {
  if (!(onMore || below(lineEl)) || typing() || e.repeat || e.metaKey || e.ctrlKey || e.altKey || reading()) return;
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.matches('textarea') && (e.key === 'Enter' || input.value)) return; // the input's own handler has Enter; a space with text is a space
  if (e.target.closest('a, button, [contenteditable]')) return;
  e.preventDefault();
  forth();
});
addEventListener('click', e => { if ((onMore || below(lineEl)) && !typing() && !e.target.closest('a, button, textarea, label, .papers, .notice, .queue')) forth(); });
hint.addEventListener('click', e => { e.stopPropagation(); forth(); });
// Resolves with nothing when the user asks for more, or with what they sent instead.
function more(pg = '') {
  const ready = armed();
  return new Promise(r => {
    const go = text => {
      onMore = onSend = null;
      cue();
      r(text);
    };
    onMore = () => { if (ready()) go(); };
    hint.querySelector('.pg').textContent = pg;
    cue();
    if (early !== null) { const t = early; early = null; go(t); } else onSend = go;
  });
}

// ----- the queue: what you send while Vega works waits next to the input, oldest first. Remove one with ×; tap one to put it back in the input. Vega answers them in order when it looks up
function enqueue(text) {
  const li = note.content.firstElementChild.cloneNode(true);
  li.querySelector('.text').textContent = text;
  li.title = text;
  notes.append(li);
  li.logged = log('You', text); // withdrawn, it was never said
  tally();
}
function tally() {
  const all = [...notes.children], now = all.findIndex(li => li.matches('.now'));
  all.forEach((li, i) => li.querySelector('.n').textContent = i + 1);
  queue.hidden = !all.length;
  queue.classList.toggle('answering', now >= 0);
  queue.querySelector('.waiting').textContent = now >= 0 ? `Answering ${now + 1} of ${all.length}.` : `${all.length} waiting. I'll read them when I look up.`;
}
notes.addEventListener('click', e => {
  const li = e.target.closest('.memo');
  if (!li || li.matches('.now')) return;
  if (e.target.closest('.edit')) { input.value = li.querySelector('.text').textContent; input.dispatchEvent(new Event('input')); input.focus(); }
  if (e.target.closest('.edit, .drop')) { li.logged.remove(); li.remove(); tally(); }
});
// At a stopping point, one reply per note, oldest first; an answered note leaves.
async function answerQueue() {
  while (notes.children.length) {
    const li = notes.firstElementChild, text = li.querySelector('.text').textContent;
    li.classList.add('now');
    li.setAttribute('aria-current', 'true');
    tally();
    const q = text.length > 70 ? text.slice(0, 68).trimEnd() + '…' : text;
    await line(`About your note, “${q}”: I've written it into the quest, so the worker has it too. It doesn't change what I'll recommend, and nothing has shipped while you were waiting. If it turns out to matter more than it looks, I'll stop and ask you.`, '', text);
    await more();
    li.remove();
    tally();
  }
}

// ----- send: one motion. Vega's whole box rises and fades, a beat ahead of yours; your words leave the input as your box and glide up into the place Vega's box held; then Vega's new box fades up below it with a short status
// The box that leaves is a copy of the plate above the input (frame, nameplate, tools, words); the real one waits, unframed and empty, until back() fades it in. Reduced motion crossfades.
const SEND = getComputedStyle(document.documentElement).getPropertyValue('--send').trim(); // the one curve every part of the send shares
function lift() {
  if (!lineEl.textContent || lineEl.matches('.status')) return false;
  const ghost = plate.cloneNode(true), bar = [form, list, also, $('.ctrl')].find(el => !el.hidden);
  ghost.querySelectorAll('form, .choices, .also, .ctrl, template, .next').forEach(el => el.remove());
  ghost.querySelectorAll('*').forEach(el => [...el.attributes].forEach(a => { if (/^(id|role|tabindex|aria-.*)$/.test(a.name)) el.removeAttribute(a.name); }));
  ghost.querySelector('.line').className = 'was';
  ghost.className = 'plate gone';
  ghost.inert = true;
  ghost.ariaHidden = 'true';
  const h = bar ? plate.clientTop + bar.offsetTop + 1 : plate.offsetHeight; // down to the input, which stays
  Object.assign(ghost.style, { left: `${plate.offsetLeft}px`, width: `${plate.offsetWidth}px`, height: `${h}px`, bottom: `${dlg.clientHeight - plate.offsetTop - h}px` }); // anchored at the bottom: your box arriving above doesn't move it
  ghost.addEventListener('animationend', e => e.target === ghost && ghost.remove());
  dlg.append(ghost);
  plate.classList.add('away');
  lineEl.textContent = subEl.textContent = '';
  cue();
  return true;
}
const back = () => plate.classList.remove('away');
const stagger = moved ? 320 : 0; // Vega speaking again: one box after another
const LEAD = 80, GLIDE = 480, REVEAL = 380; // ms: Vega's box leads yours by a beat; Vega's new box starts as yours settles, and is in by about 680
// Your box: what you said, its first lines, with Show all when there is more. Plain text, never parsed
function yourBox(text) {
  const el = document.createElement('div');
  el.className = 'you';
  el.innerHTML = '<b>You</b><p></p><button class="more" type="button" aria-expanded="false" hidden>Show all</button>';
  el.querySelector('p').textContent = text;
  return el;
}
const clamped = el => { const p = el.querySelector('p'); el.querySelector('.more').hidden = p.scrollHeight <= p.clientHeight + 1; };
yours.addEventListener('click', e => {
  const b = e.target.closest('.more');
  if (!b) return;
  const on = b.parentElement.classList.toggle('open');
  b.setAttribute('aria-expanded', on);
  b.textContent = on ? 'Show less' : 'Show all';
});
addEventListener('resize', () => yours.querySelectorAll('.you:not(.open)').forEach(clamped));
// The message Vega is working on stays pinned above Vega's box until Vega replies to it; then it rises and fades
let pinned = null;
const drop = el => { el.style.animation = ''; el.classList.add('leaving'); setTimeout(() => el.remove(), 800); }; // the CSS leave runs again once the glide's hold on it is let go
function unpin() { if (pinned) drop(pinned); pinned = null; }
// Vega picks up a queued note: it leaves the chips and becomes the pinned box
function pin(text) {
  unpin();
  pinned = yourBox(text);
  yours.append(pinned);
  clamped(pinned);
}
// keep: the question stays in the box, because it still needs an answer. Otherwise Vega's next box is laid out now, still hidden, so yours lands where it will stay and nothing jumps after
async function you(text, keep = false) {
  log('You', text);
  const from = sentFrom?.text === text ? sentFrom : words(); // a send Vega skipped past leaves no stale start behind
  sentFrom = null;
  pinned = null;
  const lifted = !keep && lift();
  if (!keep) status('On it…', false);
  const el = yourBox(text);
  yours.replaceChildren(el);
  clamped(el);
  if (moved) { // FLIP: the box is in its final place; it starts where the words were in the input and glides there
    const p = el.querySelector('p').getBoundingClientRect();
    el.style.animation = 'none';
    el.animate([{ translate: `${from.x - p.left}px ${from.y - p.top}px`, opacity: .5 }, { opacity: 1, offset: .2 }, { translate: '0 0', opacity: 1 }],
      { duration: GLIDE, delay: lifted ? LEAD : 0, easing: SEND, fill: 'backwards' });
  }
  if (keep) { await wait(moved ? GLIDE + 1300 : 1300); drop(el); await wait(moved ? 350 : 300); return; } // the options come after it has gone, so it never jumps
  pinned = el; // stays through the whole of the work, and leaves when Vega replies
  await wait(moved ? REVEAL : 0);
}

// ----- Vega's words. A message pages in the box when it is longer than a paragraph; each page types in and Enter shows the next. On a phone the box scrolls instead. The Log takes the whole message at once
function pages(text) {
  if (phone.matches) return [text];
  lineEl.className = 'line';
  const max = say.clientHeight - parseFloat(getComputedStyle(say).paddingTop) - parseFloat(getComputedStyle(say).paddingBottom);
  const out = [];
  let cur = '';
  for (const s of text.match(/[^.?!]+[.?!]+[”’")]*\s*|[^.?!]+$/g)) {
    lineEl.textContent = cur + s;
    if (cur && lineEl.offsetHeight > max) { out.push(cur.trim()); cur = s; } else cur += s;
  }
  out.push(cur.trim());
  lineEl.textContent = '';
  return out;
}
// Resolves with what the user sent if they sent something before the end, so the caller answers that instead.
// note: Vega is answering a queued note, which takes the pinned place while it does. Otherwise this is Vega's reply, and your box leaves
async function line(text, sub = '', note) {
  if (note) pin(note); else unpin();
  if (lift() && stagger) await wait(stagger); // no wait at all with reduced motion: a question lands in the same task
  back();
  room.classList.remove('busy');
  log('Vega', text);
  const all = pages(text);
  for (const [i, page] of all.entries()) {
    lineEl.className = 'line';
    lineEl.textContent = page;
    subEl.textContent = i === all.length - 1 ? sub : '';
    lineEl.scrollTop = 0;
    await typeLine(lineEl);
    cue();
    if (i === all.length - 1) break;
    const sent = await more(`${i + 1}/${all.length}`);
    if (sent === undefined) continue;
    finishLine?.(); // sent before the end: the box skips to the last page, written at once
    lineEl.textContent = all.at(-1);
    subEl.textContent = sub;
    cue();
    return sent;
  }
}
// What Vega is doing, in the box: a short status in Vega's own voice, set apart from speech. On it… until there is a real step to name.
function status(text, show = true) {
  if (show) back();
  room.classList.add('busy');
  lineEl.className = 'line status';
  lineEl.textContent = text;
  subEl.innerHTML = '<time aria-hidden="true">0:00</time>';
  cue();
}
// The beat before anything happens: several seconds, never the same twice.
async function think(text = 'On it…') {
  status(text);
  const t = subEl.querySelector('time');
  await pause(4000 + Math.random() * 4000, s => { t.textContent = clock(s); });
}

// Dialog options. Number keys come from mock.js. Your own words count as the recommended answer: the mock doesn't read them.
async function ask({ text, sub, choices, dismiss }) {
  mine(false);
  const sent = await line(text, sub) ?? early; // sent as the question landed: it shows as said, and is not an answer
  early = null;
  if (sent) await you(sent, true);
  mine(true);
  form.hidden = true;
  list.hidden = also.hidden = false;
  list.innerHTML = choices.map((c, i) => `<li><button class="choice${i ? '' : ' rec'}" type="button"><kbd>${i + 1}</kbd><strong>${c.name}${i ? '' : ' <em class="rec-mark">Recommended</em>'}</strong><span>${c.does}</span></button></li>`).join('');
  also.innerHTML = '<button class="btn" type="button">Reply in your own words</button>' + (dismiss ? '<button class="btn" type="button">Dismiss</button>' : '');
  list.focus({ preventScroll: true }); // the list, not an option: the next keystroke must not press Merge
  const ready = armed();
  const chosen = await new Promise(r => {
    list.querySelectorAll('.choice').forEach((b, i) => { b.onclick = () => { if (ready()) r(choices[i]); }; });
    also.children[0].onclick = async () => {
      if (!ready()) return;
      also.hidden = true;
      form.hidden = false;
      mine(true, 'Say it your way');
      input.focus();
      let words;
      while (!(words = await hears()));
      input.blur();
      r({ ...choices[0], words });
    };
    if (dismiss) also.children[1].onclick = () => { if (ready()) r(dismiss); };
  });
  onSend = null;
  list.hidden = also.hidden = true;
  list.innerHTML = '';
  form.hidden = false;
  mine(false);
  await you(chosen.words || chosen.name);
  await think();
  return chosen;
}

// ----- paper: a quest is the same item on the Bulletin and on the stage card
function quest({ n, project, text, small = '' }, target) {
  target.insertAdjacentHTML('beforeend', `<section class="quest"><h2>${project}</h2><ol><li class="item" data-item="${n}"><b>${n}</b><div><p>${text}</p><small>${small}</small></div></li></ol></section>`);
}
function post(item) {
  quest(item, quests);
  foot.hidden = true;
  badge(+count.textContent + 1);
}
function clear(n, note) {
  document.querySelectorAll(`[data-item="${n}"]`).forEach(li => {
    li.classList.remove('now');
    li.querySelector('small').textContent = note;
    li.insertAdjacentHTML('beforeend', `<label class="done"><input type="checkbox" checked disabled><i class="i i-tick"></i><span class="on">Cleared</span><span class="vh"> item ${n}</span></label>`);
  });
  badge(+count.textContent - 1);
}

// One ledger row per step. The box names the step in Vega's voice with step n of m, the one status there is; the ledger keeps the clock in real time.
async function work(steps) {
  papers.hidden = false;
  for (const [i, [now, done, secs]] of steps.entries()) {
    status(`${now}… (step ${i + 1} of ${steps.length})`);
    subEl.textContent = ''; // the clock is on the ledger
    const li = document.createElement('li');
    li.className = 'now';
    li.innerHTML = `<i class="nib"></i>${now}<time aria-hidden="true">0:00</time>`;
    rows.append(li);
    ledger.hidden = false;
    const time = li.querySelector('time');
    await pause(secs * 1000, s => time.textContent = clock(s));
    li.className = '';
    li.innerHTML = `<i class="i i-tick"></i>${done}<time>${clock(secs)}</time>`;
  }
}

function end(other, name) {
  form.hidden = true;
  $('.ctrl').hidden = false;
  $('#other').href = `flow.html?flow=${other}`;
  $('#other').textContent = name;
}

// Paper unfurls once; coming back from a tab or from behind the options doesn't replay it.
[card, ledger, logbook].forEach(el => el.addEventListener('animationend', () => { el.style.animation = 'none'; }, { once: true }));
// The paper column ends above the plate and your box over it, however tall they grow
const fit = () => { room.style.setProperty('--plate', `${dlg.offsetHeight}px`); room.style.setProperty('--yh', `${yours.offsetHeight}px`); }; // your pinned box included; on a phone on Bulletin it sits over the stage (--yh), as on evidence
const sized = new ResizeObserver(fit); sized.observe(dlg); sized.observe(yours);

// ----- Flow 1: Chat
async function chat() {
  view('home');
  mine(true, 'Try: fix the login bug on the website');
  if (matchMedia('(hover: hover)').matches) input.focus();
  let said = await line('Hello. I\'m Vega, your steward. I look after your projects, the workers who do the building, and the bulletin you get twice a day. Tell me what needs doing in plain words and I\'ll make it a quest, put a worker on it and see it through. You\'ll only hear from me when something needs your decision, like a merge that deploys or anything that spends money.');
  said ??= await hears();
  said ||= 'Fix the login bug on the website';
  input.blur(); // keys skip again, and a phone's keyboard drops
  mine(false);
  await you(said);
  await think();

  room.classList.add('working');
  const item = { n: 1, project: 'website', text: 'Fix the login bug', small: 'Posted just now. A worker will take it.' };
  card.hidden = false;
  quest(item, card);
  post(item);
  await work([
    ['Posting the quest', 'Posted the quest', 2],
    ['Starting a worker', 'Started a worker', 3],
    ['Reading the login code', 'Read the login code', 9],
    ['Fixing the expired session check', 'Fixed the expired session check', 14],
    ['Running the tests', 'Ran the tests: all 14 green', 8],
    ['Opening the PR', 'Opened PR #58', 2],
  ]);
  await answerQueue();

  const answer = await ask({
    text: 'Done, and it was the expired session check. When a session ran out, the site threw it away but never sent people back to sign in, so they got a blank page instead. The worker fixed the check, added a test for the expired case and ran the whole suite. I also read the two other places that look at the session, and neither has the same mistake. I also checked the sign-in page itself, since that is where people land after the redirect, and it loads cleanly with and without a saved session. The worker ran it in a fresh browser as well, with the cookie cleared halfway through, and the page sent it back to sign in each time. All 14 checks are green, and the change is two files in PR #58. Merging deploys it to production straight away, so I\'d rather you said yes than I assumed it. Merge it?',
    sub: 'Expired sessions now go back to sign in.',
    choices: [
      { name: 'Merge it', does: 'Goes to production now.' },
      { name: 'Show me first', does: 'Stays open until you\'ve seen the change.' },
    ],
  });
  if (answer.name === 'Merge it') {
    await work([
      ['Merging into main', 'Merged into main', 3],
      ['Watching the deploy', 'Deployed to production', 11],
    ]);
    clear(1, 'Merged. PR #58 is live.');
    await line('It\'s live, and the quest is cleared. I watched the deploy reach production, then signed in with an expired session myself: it goes straight back to the sign-in form now. Nothing else is open for the website, and I\'ll put the fix in this afternoon\'s bulletin so you have it in writing.');
  } else {
    await line('Here\'s the change. It\'s two files: the session check, where an expired session now goes back to sign in instead of a blank page, and its test, which covers exactly that case. Nothing else moved. PR #58 stays open and nothing deploys until you say so; I\'ll ask again on the 15:30 bulletin.');
  }
  end('briefing', 'Flow 2: Bulletin');
}

// ----- Flow 2: Bulletin
async function briefing() {
  const items = [
    { n: 1, project: 'Needs you now: website', text: 'Merge PR #42? It deploys to production.', small: 'Dark mode for the settings page. CI is green.',
      choices: [
        { name: 'Merge', does: 'Goes to production now.', ack: 'Merged. I\'ll watch the deploy and tell you if anything on the settings page looks wrong. The release goes out at noon with it in.' },
        { name: 'Wait', does: 'Stays open. I\'ll ask again at 15:30.', ack: 'It stays open, and the noon release goes without it. I\'ll ask again at 15:30.' } ] },
    { n: 2, project: 'mobile app', text: 'The sample-app.test domain is free. Buy it?', small: 'It spends money, so it comes to you.',
      choices: [
        { name: 'Buy it', does: 'Bought today, on the usual card.', ack: 'Bought, on the usual card. I\'ve put the login in the project notes and a worker will point it at the app today.' },
        { name: 'Not yet', does: 'I\'ll look again next week.', ack: 'Leaving it for now. I\'ll check it\'s still free next week and ask again then.' } ] },
    { n: 3, project: 'billing', text: 'Two tests are flaky on main. Fix them this week?', small: 'They failed three runs out of twenty.',
      choices: [
        { name: 'Fix them', does: 'A worker starts on it today.', ack: 'A worker starts on them today. Both time out on the same slow call, so I expect one fix covers the pair.' },
        { name: 'Leave it', does: 'They stay flaky. I\'ll keep count.', ack: 'Leaving them. I\'ll keep count, and if they fail more than one run in five I\'ll bring them back.' } ] },
  ];
  items.forEach(post);
  view('bulletin');
  mine(true);
  let said = await line('Morning. Since last time, two things finished: dark mode for the settings page is done and waiting on your merge, and the login fix went out yesterday and has been quiet since. Overnight the domain search came back, and the billing tests flaked again. That makes three things that need you. The merge comes first, because the release is at noon and it can\'t go without your yes.');
  said ??= await more();
  if (said) { input.blur(); mine(false); await you(said); await think(); }
  for (const item of items) {
    const now = document.querySelector(`[data-item="${item.n}"]`);
    now.classList.add('now');
    const board = $('#bulletin'); // it scrolls inside its slot: the item being asked about goes to its top, since the box grows under it once the options are up. Only the board moves, never the page
    board.scrollTop += now.getBoundingClientRect().top - board.getBoundingClientRect().top;
    const answer = await ask({ text: item.text, sub: item.small, choices: item.choices, dismiss: { name: 'Dismiss', ack: 'Dismissed. It won\'t come back, and nobody will work on it.' } });
    clear(item.n, `You chose ${answer.name}.`);
    await line(answer.ack);
    await pause(beat);
  }
  foot.hidden = false;
  foot.textContent = 'All clear. Next at 15:30.';
  await line('That\'s the bulletin cleared. Nothing else needs you before 15:30, and I\'ll keep the workers going until then. Whatever you decided this morning is in the Log, so you can check what you said. If something comes up that can\'t wait, I\'ll find you.');
  end('chat', 'Flow 1: Chat');
}

const flow = new URLSearchParams(location.search).get('flow') === 'briefing' ? 'briefing' : 'chat';
document.title = `${flow === 'chat' ? 'Flow 1: Chat' : 'Flow 2: Bulletin'} · Star Quest mock`;
if (flow === 'chat') chat(); else briefing();
