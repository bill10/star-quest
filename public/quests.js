// Quests: the quest log, live on Star Quest's server (server/quests.js, shaped
// by billion.js quests()). The markup is the mock's (docs/mocks/quests.html):
// the Schedules strip, To do, In progress with the worker and its step, Review
// with the PR and its checks, and the finished quests folded under one link.
// Vega posts and closes quests, through its tools. What the page sends: an answer to the
// Claude Code dialog a worker is stopped on (its card's buttons, as Home's for Vega's), and the keys
// typed into a worker's terminal, which an In progress card opens over the page (term.js, Party's).
import { connect, quests, badges, modelName as model, fileHref, fileSize } from './billion.js';
import { terminal } from './term.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n, one, many = `${one}s`) => `${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const lower = s => s.charAt(0).toLowerCase() + s.slice(1);
const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const clock = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const sameDay = iso => new Date(iso).toDateString() === new Date().toDateString();
const at = iso => (sameDay(iso) ? clock(iso) : `${day(iso)}, ${clock(iso)}`);
const first = (s, n = 180) => { const line = String(s || '').split('\n').find(l => l.trim()) || ''; return line.length > n ? `${line.slice(0, n).trimEnd()}…` : line; };
const place = r => String(r).replace(/[-_]+/g, ' '); // a repo's folder name, as the Bulletin writes a project
const Place = r => place(r).replace(/\b\w/g, c => c.toUpperCase());
const bulletinWord = t => (+t.slice(0, 2) < 12 ? 'Morning' : +t.slice(0, 2) < 17 ? 'Afternoon' : 'Evening');

const engine = connect();
// The cards may have been redrawn under the one that opened it: back to its Open terminal
const term = terminal(engine, $('#term'), { onClose: agent => document.querySelector(`.qs .qterm[data-agent="${CSS.escape(agent ?? '')}"]`)?.focus() });

// What Vega says over the log, in its own voice, from what is on it
function say(q) {
  if (!q.connected) return 'I\'ve lost the line. Trying again.';
  if (!q.loaded) return 'One moment.';
  const open = q.todo.length + q.doing.length + q.review.length;
  if (!open) return q.finishedCount ? 'Nothing is open: every quest is finished. Tell me a new one on Home and I\'ll put it in To do.' : 'No quests yet. Tell me one on Home and I\'ll put it in To do, and a worker takes it from there.';
  const working = q.doing.filter(c => !c.gone && c.status !== 'needs-input' && c.status !== 'stalled'), parts = [];
  if (working.length) parts.push(`${count(working.length, 'quest')} ${working.length === 1 ? 'is' : 'are'} with ${working.length === 1 ? 'a worker' : 'workers'}`);
  if (q.review.length) parts.push(`${parts.length ? lower(WORDS[q.review.length] ?? String(q.review.length)) : count(q.review.length, 'quest')} ${q.review.length === 1 ? 'is' : 'are'} in review with me`);
  const waiting = q.todo.filter(c => !c.lastError);
  if (!parts.length && waiting.length) parts.push(`${count(waiting.length, 'quest')} ${waiting.length === 1 ? 'waits' : 'wait'} in To do`);
  const stuck = [
    ...q.doing.filter(c => c.gone).map(c => `${c.worker} stopped before finishing "${c.title}", so I'll decide what's next for it.`),
    ...q.doing.filter(c => !c.gone && c.status === 'needs-input').map(c => `${c.worker} is stuck on a Claude Code question on "${c.title}": answer it on its card.`),
    ...q.doing.filter(c => !c.gone && c.status === 'stalled').map(c => `${c.worker} has stalled on "${c.title}"; I'll look at its screen.`),
    ...q.todo.filter(c => c.lastError).map(c => `"${c.title}" couldn't start; it tries again in a minute.`),
  ];
  const head = parts.length ? `${parts.join(' and ')}.` : '';
  const off = q.running ? '' : q.down ? ' I\'ve stopped and I\'m restarting; what the workers finish waits for me till I\'m back.' : ' I\'m not running, so what the workers finish waits for me until Star Quest restarts.';
  return `${head}${head ? ' ' : ''}${stuck.length ? stuck.join(' ') : 'Nothing is stuck.'}${off || ' Tell me a new one on Home and I\'ll put it in To do.'}`;
}

function meta(q) {
  if (!q.loaded) return '';
  const open = [...q.todo, ...q.doing, ...q.review];
  if (!open.length) return 'Nothing open.';
  const places = new Set(open.map(c => c.repo)).size;
  return `${open.length} open${only ? '' : ` across ${places} ${places === 1 ? 'project' : 'projects'}`}: ${q.todo.length} to do, ${q.doing.length} in progress, ${q.review.length} in review.`;
}

const top = (c, right) => `<p class="q-top"><a class="ptag" href="quests.html?place=${esc(encodeURIComponent(c.repo))}" title="Show only ${esc(Place(c.repo))}'s quests">${esc(place(c.repo))}</a>${right}</p><h3>${esc(c.title)}</h3>`;
// The brief Vega wrote for the worker, folded under a quiet Details: it is written for the worker
// (greps, finish_job, PR rules), so the card shows only what the user reads. The whole of it, kept
// as written, when opened; which cards are open survives the redraws (opened).
const opened = new Set();
const brief = c => (c.detail ? `<details class="brief" data-id="${esc(c.id)}"${opened.has(c.id) ? ' open' : ''}><summary>Details</summary><p>${esc(String(c.detail).trim())}</p></details>` : '');
document.addEventListener('toggle', e => { const id = e.target.matches?.('details.brief') && e.target.dataset.id; if (id) e.target.open ? opened.add(id) : opened.delete(id); }, true);
const by = (icon, html) => `<p class="by">${icon === 'nib' ? '<i class="nib"></i>' : `<i class="i i-${icon}"></i>`}<span>${html}</span></p>`;

// The files the quest's worker handed over with give_user_file (before/after screenshots, a report), for review: they
// stay off the Backpack (server/backpack.js shown), so the card lists them, each opening in a new tab, as the Log's
// attachments do (Agent 007's chat attachments: the clip, the name, a link)
const filesOf = id => (engine.state.backpack?.questFiles ?? []).filter(f => f.questId === id);
function cardFiles(c) {
  const files = filesOf(c.id);
  if (!files.length) return '';
  const li = f => `<li><a class="qfile" href="${esc(fileHref(f))}" target="_blank" rel="noopener noreferrer" title="${esc(f.name)}: open in a new tab"><span class="nm">${esc(f.name)}</span>${f.size ? `<span class="sz">${esc(fileSize(f.size))}</span>` : ''}</a></li>`;
  return `<div class="qfiles"><p class="by"><i class="i i-clip"></i><span>${files.length === 1 ? 'A file' : `${WORDS[files.length] ?? files.length} files`} from ${esc([...new Set(files.map(f => f.from))].join(' and '))}</span></p><ul>${files.map(li).join('')}</ul></div>`;
}

function todoCard(c) {
  const when = c.runAt ? `<span class="when">starts ${esc(at(c.runAt))}</span>` : `<span class="when">posted ${esc(day(c.postedAt))}</span>`;
  return `<li id="q-${esc(c.id)}">${top(c, when)}${c.lastError ? by('x', `Couldn't start: ${esc(first(c.lastError, 140))}`) : ''}${brief(c)}</li>`;
}
// The worker's status from its screen and hooks (server/quests.js statusOf): running, needs input (question()), stalled, gone
const STATUS = { running: 'Running', 'needs-input': 'Needs input', stalled: 'Stalled', gone: 'Gone' };
// The question a worker is stopped on, by kind (server/quests.js shownOf): a permission ask from its hook (the tool, what
// it would touch, Allow and Deny of equal weight: neither is the default); a question only its Notification hook saw (no
// buttons: Open terminal, under it, is where it is answered); or Claude Code's dialog read off its screen, an option each
const opts = (c, labels) => `<ol class="wopts">${labels.map((o, i) => `<li><button class="btn wopt" type="button" data-option="${i}"><kbd>${i + 1}</kbd>${esc(o)}</button></li>`).join('')}</ol>`;
function question(c) {
  const d = c.dialog, ask = body => `<div class="wask${d.kind === 'permission' ? ' wperm' : ''}" data-id="${esc(c.id)}" data-dialog="${esc(d.id)}">${body}</div>`;
  if (d.kind === 'permission') {
    return by('lock', `<b>${esc(c.worker)}</b> asks permission to use <b>${esc(d.tool)}</b>${d.input ? ' on' : ''}:`)
      + ask(`${d.input ? `<p class="wq"><code>${esc(d.input)}</code></p>` : ''}${d.cut ? '<p class="wnote">Cut short here. Open its terminal to read all of it before you allow it.</p>' : ''}${opts(c, d.options)}`);
  }
  if (d.kind === 'notice') {
    return by('alert', `<b>${esc(c.worker)}</b> is waiting on a Claude Code question:`)
      + ask(`${d.question ? `<p class="wq">${esc(d.question)}</p>` : ''}<p class="wnote">It has no buttons here: answer it in its terminal.</p>`);
  }
  return by('alert', `<b>${esc(c.worker)}</b> is stuck on a Claude Code question:`) + ask(`${d.question ? `<p class="wq">${esc(d.question)}</p>` : ''}${opts(c, d.options)}`);
}
function doingCard(c) {
  const step = c.step ? `step ${c.steps}: <em>${esc(c.step)}</em>` : '<em>getting started</em>';
  const line = c.gone ? by('x', `<b>${esc(c.worker)}</b> stopped before finishing. Vega decides what's next.`)
    : c.status === 'needs-input' && c.dialog ? question(c)
    : c.status === 'stalled' ? by('alert', `<b>${esc(c.worker)}</b> has stalled: nothing new on its screen and no step for ten minutes. Last ${step}`)
    : by('nib', `<b>${esc(c.worker)}</b>, ${step}`);
  // A live worker's terminal opens from the card, as Agent 007's live job card does: its status is a button to it (off
  // the Tab order: Open terminal is the card's one stop), Open terminal under the worker's line, and a click on the card
  // itself. A gone worker's has no pty to open: its status says why instead.
  const live = c.live && !c.gone, st = `class="st st-${esc(c.status || 'running')}"`, label = esc(STATUS[c.status] || 'Running');
  const status = live ? `<button ${st} type="button" data-agent="${esc(c.id)}" tabindex="-1" title="Open ${esc(c.worker)}'s terminal" aria-haspopup="dialog">${label}</button>`
    : `<span ${st} title="${esc(c.worker)} is no longer running">${label}</span>`;
  const right = `<span class="when">${status} · <time datetime="${esc(c.startedAt)}">since ${esc(sameDay(c.startedAt) ? clock(c.startedAt) : day(c.startedAt))}</time></span>`;
  const open = live ? `<button class="qterm" type="button" data-agent="${esc(c.id)}" aria-haspopup="dialog"><i class="i i-term"></i><span>Open <span class="vh">${esc(c.worker)}'s </span>terminal</span></button>` : '';
  return `<li id="q-${esc(c.id)}"${live ? ` class="live" data-agent="${esc(c.id)}"` : ''}>${top(c, right)}${line}${open}${cardFiles(c)}${brief(c)}</li>`;
}
// A live card opens its worker's terminal: its status, Open terminal, or a click on the card, except on its other
// controls (the dialog's answers, Details, a PR link) and a click that ends a text selection, which is someone reading
document.addEventListener('click', e => {
  const t = e.target.closest?.('#doing + .qs .qterm, #doing + .qs button.st, #doing + .qs > li.live');
  if (!t) return;
  if (t.matches('li')) {
    if (e.target.closest('button, a, summary, details[open] p, .wask')) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && t.contains(sel.anchorNode)) return;
  }
  term.open(t.dataset.agent);
  render(engine.state);
});
// The open terminal: the worker, its model and quest, its branch (Party's header), then its screen
function header(agent, q) {
  const c = q.doing.find(x => x.id === agent);
  if (c) term.head(c.worker, `${esc(model(c.model))} · <span class="ptag">${esc(place(c.repo))}</span> ${esc(c.title)}`, c.branch ? `<code>${esc(c.branch)}</code> <code>${esc(c.repo)}</code>` : '');
}
// A dialog option pressed: sent once, the buttons off until the card redraws (the dialog gone) or 4 s pass (it didn't take)
document.addEventListener('click', e => {
  const b = e.target.closest?.('.wask .wopt');
  if (!b || b.disabled) return;
  const ask = b.closest('.wask');
  ask.querySelectorAll('.wopt').forEach(x => { x.disabled = true; });
  engine.answerDialog(ask.dataset.dialog, +b.dataset.option, ask.dataset.id);
  setTimeout(() => ask.querySelectorAll('.wopt').forEach(x => { x.disabled = false; }), 4000);
});
function checks(k) {
  if (!k) return '';
  if (k.failed) return by('x', `CI failed: ${k.failed} of ${count(k.total, 'check').toLowerCase()}.`);
  if (k.pending) return by('nib', `CI running: ${k.passed + k.failed} of ${k.total} checks done.`);
  return by('tick', `CI passed, ${k.total} ${k.total === 1 ? 'check' : 'checks'}.`);
}
function reviewCard(c) {
  // A local quest (no GitHub, or no gh) has no PR to link: Vega merges its branch on this machine
  const right = c.prUrl ? `<a class="when" href="${esc(c.prUrl)}">PR #${esc(c.prNumber)}</a>`
    : c.review === 'local' ? `<span class="when" title="No pull request: Vega reviews the branch and merges it on this machine">Local</span>`
    : `<span class="when">by ${esc(c.worker)}</span>`;
  return `<li id="q-${esc(c.id)}">${top(c, right)}${checks(c.checks)}${c.summary ? by('nib', `<em>${esc(first(c.summary, 220))}</em>`) : ''}${cardFiles(c)}</li>`;
}

// A schedule row: the title (two lines at most, the whole of it on hover), then
// the schedule in mono on its own line so a long one never squeezes the title,
// then the project and the runs. note is HTML, already escaped.
const schedRow = (title, when, note) => `<li><i class="i i-repeat"></i><span><b class="t" title="${esc(title)}">${esc(title)}</b><time>${esc(when)}</time><small>${note}</small></span></li>`;
function schedules(q) {
  const b = engine.state.bulletin, rows = [];
  if (b?.on && Array.isArray(b.times) && b.times.length) { // Vega mode: its Daily routine is on the strip already
    const names = [...new Set(b.times.map(bulletinWord))];
    const name = `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]} Bulletin`;
    rows.push(schedRow(name, `Daily ${b.times.join(', ')}`, `Everywhere.${b.next ? ` Next at ${esc(b.next.slice(11))}.` : ''}`));
  }
  for (const s of q.schedules) {
    const last = s.lastRunAt ? ` Last run ${esc(day(s.lastRunAt))}${s.lastRun ? `: ${esc(s.lastRun.state === 'done' ? lower(String(s.lastRun.reason || 'finished').replace(/\.$/, '')) : { todo: 'waiting', 'in-progress': 'working', review: 'in review' }[s.lastRun.state])}` : ''}.` : '';
    const next = s.nextRunAt ? ` Next ${esc(at(s.nextRunAt))}.` : ' No next run.';
    // every: the server's short words for the cron (server/cron.js describeCron), else the cron itself
    rows.push(schedRow(s.title, s.every || s.schedule, `${esc(Place(s.repo))}.${last}${next}`));
  }
  return rows;
}

function column(id, cards, draw, empty) {
  const sec = $(`#${id}`).closest('section');
  sec.querySelector('h2 span').textContent = cards.length;
  sec.querySelector('.qs').innerHTML = cards.map(draw).join('');
  let hint = sec.querySelector('.hint');
  if (!hint) sec.append(hint = Object.assign(document.createElement('p'), { className: 'hint' }));
  hint.textContent = cards.length ? '' : empty;
  hint.hidden = !!cards.length;
}

// quests.html?place=<repo>, from a card's project tag: only that repo's quests
const only = new URLSearchParams(location.search).get('place');
function narrow(q) {
  if (!only) return q;
  const mine = c => c.repo === only, finished = q.finished.filter(mine);
  // ponytail: the finished count is of the newest 50 the page gets, which is all of them on most boards
  return { ...q, todo: q.todo.filter(mine), doing: q.doing.filter(mine), review: q.review.filter(mine), schedules: q.schedules.filter(mine), finished, finishedCount: finished.length };
}

let drawn = '';
function render(state) {
  const q = narrow(quests(state));
  badges(state);
  if (term.agent) { header(term.agent, quests(state)); term.show(state.screen); }
  const key = JSON.stringify([q, state.bulletin?.next, state.bulletin?.times, state.backpack?.questFiles, new Date().toDateString()]);
  const err = state.error?.id?.startsWith('dialog:') ? state.error : null;
  if (err) { state.error = ''; $('.words').textContent = err.text; }
  if (key === drawn) return;
  drawn = key;
  $('.words').textContent = say(q);
  $('.meta').innerHTML = `${esc(meta(q))}${only ? ` In ${esc(Place(only))} only. <a href="quests.html">All projects</a>` : ''}`;
  const rows = schedules(q);
  $('.schedules').hidden = !rows.length;
  $('#sched span').textContent = `${rows.length} recurring`;
  $('.schedules .rows').innerHTML = rows.join('');
  column('todo', q.todo, todoCard, q.loaded ? 'Nothing waiting.' : '');
  column('doing', q.doing, doingCard, q.loaded ? 'No worker is out.' : '');
  column('review', q.review, reviewCard, q.loaded ? 'Nothing to check.' : '');
  const week = q.finished.filter(c => Date.now() - Date.parse(c.doneAt) < 7 * 86400e3).length;
  $('.finished').hidden = !q.finishedCount;
  $('.finished summary span').textContent = week ? `${week} this week` : `${q.finishedCount} in all`;
  $('.finished .rows').innerHTML = q.finished.map(c => `<li id="q-${esc(c.id)}"><i class="i i-tick"></i><span>${esc(c.title)}<small>${esc(Place(c.repo))}. ${esc(String(c.reason || 'Finished').replace(/\.$/, ''))}.${c.prUrl && !String(c.reason).includes(`#${c.prNumber}`) ? ` <a href="${esc(c.prUrl)}">PR #${esc(c.prNumber)}</a>` : ''}</small>${cardFiles(c)}</span><time>${esc(day(c.doneAt))}</time></li>`).join('');
  seek();
}
// quests.html#q-<id>, from a file's detail view on the Backpack: that quest's card, scrolled to and marked, once
// (a finished one opens Finished quests first). The cards are drawn after the browser looks for the hash.
let sought = !/^#q-/.test(location.hash);
function seek() {
  if (sought) return;
  const card = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (!card) return;
  sought = true;
  card.closest('details')?.setAttribute('open', '');
  card.classList.add('hit');
  card.scrollIntoView({ block: 'center' });
}
engine.on(render);
// "since 09:12" turns into a date at midnight, and a week's count moves on
setInterval(() => render(engine.state), 60_000);
