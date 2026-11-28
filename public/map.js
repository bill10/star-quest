// HIDDEN for now (no clear use yet), so unused: see "Map" in docs/ARCHITECTURE.md.
// Map: the repos on the board as places, live on Star Quest's server (billion.js map(),
// server/map.js). The markup is the mock's (docs/mocks/map.html): a paper chart with a
// building and a tag per place, roads between them, and a card per place with its remote,
// default branch, open quests by column and the last one finished. Read-only.
import { connect, map, badges } from './billion.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n, one, many = `${one}s`) => `${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const lower = s => s.charAt(0).toLowerCase() + s.slice(1);
const Place = r => String(r).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); // as Quests names a repo
const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const and = l => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '');

// The mock's four buildings, their base at the place's point (0, 0), in the chart's 1000 × 620 units
const SITES = [
  ['keep', 'M-30 0V-40h12v-10h10v10h16v-10h10v10h12v40zM-8 0v-16a8 8 0 0 1 16 0v16'],
  ['town', 'M-44 0v-20l14-12 14 12v20zM-14 0v-28l16-14 16 14v28zM20 0v-18l12-10 12 10v18z'],
  ['farmstead', 'M-20 0v-28l20-16 20 16v28zM-7 0v-14h14v14z'],
  ['tower', 'M-10 0v-70l10-18 10 18v70zM-4-50h8'],
];
const site = p => SITES[p.slot % SITES.length];
const at = p => [p.x * 10, p.y * 6.2 - 4]; // the tag hangs below the point; the building stands on it

const engine = connect();

// What Vega says over the map, from what is on it
function say(m) {
  if (!m.connected) return 'I\'ve lost the line. Trying again.';
  if (!m.loaded) return 'One moment.';
  if (m.error) return 'I couldn\'t read the places just now. The server\'s log says why.';
  if (!m.places.length) return 'No places yet. When you give me a repo for a quest, it goes on the map.';
  if (!m.open) return `Nothing is open in ${m.places.length === 1 ? Place(m.places[0].name) : `any of the ${m.places.length} places`}. Tell me a quest on Home and I'll put it on the map.`;
  const b = m.busiest, o = b.open, parts = [];
  if (o.review.length) parts.push(`${lower(count(o.review.length, 'waiting', 'waiting'))} on my check`);
  if (o['in-progress'].length) parts.push(`${lower(count(o['in-progress'].length, 'with a worker', 'with workers'))}`);
  const tie = m.places.filter(p => p.count === b.count).length > 1;
  const quiet = m.places.filter(p => !p.count).map(p => Place(p.name));
  return `${Place(b.name)} is ${tie ? 'among the busiest' : m.places.length > 1 ? 'the busiest' : 'the one place'}: ${lower(count(b.count, 'open quest'))}${parts.length ? `, ${parts.join(' and ')}` : ''}.${quiet.length ? ` ${and(quiet)} ${quiet.length === 1 ? 'is' : 'are'} quiet.` : ''}`;
}

function card(p) {
  const where = p.repo ? `${p.host}/${p.repo}` : 'No remote: on this machine only';
  const o = p.open, rows = [
    ...o['in-progress'].map(c => [c.title, c.worker || 'In progress']),
    ...o.review.map(c => [c.title, 'Review']),
    ...o.todo.map(c => [c.title, 'To do']),
  ];
  const tally = `${[[o.todo, 'to do'], [o['in-progress'], 'in progress'], [o.review, 'in review']].filter(([l]) => l.length).map(([l, w]) => `${l.length} ${w}`).join(', ')}.`;
  return `<li class="leaf place-card" id="${esc(p.id)}" tabindex="-1">
    <header><span class="ptag">${esc(Place(p.name))}</span><span class="count">${p.count}<span class="vh"> open</span></span></header>
    <code>${esc(where)}${p.branch ? ` · ${esc(p.branch)}` : ''}</code>
    <p class="note">${p.count ? tally : 'Nothing open.'}</p>
    ${rows.length ? `<ol class="rows">${rows.map(([t, w]) => `<li><span>${esc(t)}</span><time>${esc(w)}</time></li>`).join('')}</ol>` : ''}
    ${p.last ? `<p class="note"><i class="i i-tick"></i>Last finished: ${esc(p.last.title)}${p.last.doneAt ? `, <time datetime="${esc(p.last.doneAt)}">${esc(day(p.last.doneAt))}</time>` : ''}.</p>` : ''}
    <a class="go" href="quests.html?place=${encodeURIComponent(p.name)}">See in Quests</a>
  </li>`;
}

let asked = '', drawn = '';
function render(state) {
  badges(state);
  // The places are read when the page opens and again whenever the quest log changes
  const quests = state.connected ? JSON.stringify(state.quests?.cards?.map(c => [c.id, c.state]) ?? null) + (state.quests?.finishedCount ?? '') : '';
  if (state.connected && quests !== asked && engine.readMap()) asked = quests;
  if (!state.connected) asked = '';
  const m = map(state), key = JSON.stringify([m, new Date().toDateString()]);
  if (key === drawn) return;
  drawn = key;
  $('.words').textContent = say(m);
  const n = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
  $('.meta').textContent = !m.loaded ? '' : m.places.length ? `Your projects as places. ${n(m.places.length, 'place')}, ${n(m.open, 'open quest')}.` : 'Your projects as places. None yet.';
  const on = m.places.filter(p => p.slot !== null);
  $('.sites').innerHTML = on.map(p => `<path transform="translate(${at(p).join(' ')})" d="${site(p)[1]}"/>`).join('');
  $('.roads').innerHTML = on.slice(1).map((p, i) => {
    const [x1, y1] = at(on[i]), [x2, y2] = at(p);
    return `<path d="M${x1} ${y1}Q${(x1 + x2) / 2} ${Math.min(y1, y2) - 30} ${x2} ${y2}"/>`;
  }).join('');
  document.querySelectorAll('.terrain .place').forEach(a => a.remove());
  $('.terrain').insertAdjacentHTML('beforeend', on.map(p => `<a class="place" href="#${esc(p.id)}" style="--x:${p.x}%;--y:${p.y}%"><span class="ptag">${esc(Place(p.name))}</span><span class="count">${p.count}<span class="vh"> open</span></span></a>`).join(''));
  const names = on.map(p => `${Place(p.name)} the ${site(p)[0]}`);
  $('.sites-are').textContent = names.length ? `${and(names)}.` : 'No places yet.';
  $('.roads-are').hidden = on.length < 2;
  $('.places').innerHTML = m.list.map(card).join('');
  const off = m.places.length - on.length;
  $('.hint').hidden = !off;
  $('.hint').textContent = off ? `${count(off, 'place')} more ${off === 1 ? 'is' : 'are'} on the list only: the chart has room for ${on.length}.` : '';
  if (m.loaded && !jumped && location.hash) { jumped = true; document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView(); } // a link to a place, once its card is drawn
}
let jumped = false;
engine.on(render);
