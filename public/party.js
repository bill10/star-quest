// Party: Vega and the workers, live on Star Quest's server (billion.js
// party()). The markup is the mock's (docs/mocks/party.html): Vega's plate,
// a plate per running worker, the free places. A plate opens that agent's
// terminal (term.js): its live screen, and the keys typed into it go to that agent's pty.
import { connect, party, badges, modelName as model, dressVegas } from './billion.js';
import { terminal, billionNow, billionJob, restartIn } from './term.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const place = r => String(r).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const since = (iso, to = Date.now()) => {
  if (!iso) return '—';
  const s = Math.max(0, Math.floor((to - Date.parse(iso)) / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const engine = connect();
// The roster may have been redrawn under the plate that opened it
const term = terminal(engine, $('#term'), { onClose: agent => document.querySelector(`.peek[data-agent="${CSS.escape(agent ?? '')}"]`)?.focus() });

const stepOf = w => (w.state === 'review' ? 'Done, waiting in Review' : w.step ? `#${w.steps}, ${w.step.replace(/^[A-Z](?![A-Z])/, c => c.toLowerCase())}` : 'Getting started');

function plates(p) {
  const b = p.billion;
  const lead = `<article class="member lead" aria-labelledby="m-billion">
    <h2 id="m-billion">Vega</h2>
    <div class="lead-face"><span class="face"><img src="billion.svg" alt=""></span><p class="role">Steward. Leads the party, talks to you, checks every quest before it's turned in.</p></div>
    <dl>
      <dt>Model</dt><dd>${esc(model(b.model))}</dd>
      <dt>Now</dt><dd${b.down && !b.down.why ? ` data-restart="${b.down.restartAt}"` : ''}>${p.running && b.working ? '<i class="nib"></i>' : ''}${esc(billionNow(b, p))}</dd>
      <dt>Watching</dt><dd>${b.open ? `${b.open} ${b.open === 1 ? 'quest' : 'quests'}, ${b.review} in Review` : 'No open quests'}</dd>
    </dl>
    ${p.running ? '<button class="peek" type="button" data-agent="billion" aria-haspopup="dialog"><i class="i i-term"></i>Open <span class="vh">Vega\'s </span>terminal</button>' : ''}
    ${b.down ? '<button class="peek start" type="button"><i class="i i-term"></i>Start <span class="vh">Vega </span>now</button>' : ''}
  </article>`;
  const workers = p.workers.map(w => `<article class="member" aria-labelledby="m-${esc(w.id)}">
    <h2 id="m-${esc(w.id)}">${esc(w.name)}</h2>
    <dl>
      <dt>Model</dt><dd>${esc(model(w.model))}</dd>
      <dt>Quest</dt><dd><span class="ptag">${esc(place(w.repo))}</span> ${esc(w.title)}</dd>
      <dt>Step</dt><dd>${w.state === 'review' ? '' : '<i class="nib"></i>'}${esc(stepOf(w))}</dd>
      <dt>On it</dt><dd>${w.state === 'review' && w.reviewAt ? `<time>${esc(since(w.startedAt, Date.parse(w.reviewAt)))}</time>` : `<time data-since="${esc(w.startedAt)}">${esc(since(w.startedAt))}</time>`}</dd>
      ${w.skills.length ? `<dt>Skills</dt><dd><ul class="chips">${w.skills.map(s => `<li>${esc(s)}</li>`).join('')}</ul></dd>` : ''}
    </dl>
    <button class="peek" type="button" data-agent="${esc(w.id)}" aria-haspopup="dialog"><i class="i i-term"></i>Open <span class="vh">${esc(w.name)}'s </span>terminal</button>
  </article>`);
  const free = !p.places ? 'No repos yet, so no places for workers. Tell me a quest on Home and I\'ll set one up.'
    : `${p.free ? `${p.free} ${p.free === 1 ? 'place' : 'places'} free` : 'Every place is taken'}. I start a worker when a quest needs one, and it leaves when the quest is turned in.`;
  return [lead, ...workers, p.loaded ? `<p class="member open">${esc(free)}</p>` : ''].join('');
}

function meta(p) {
  if (!p.loaded) return '';
  const n = p.workers.length;
  return `Vega and ${n ? `the ${n === 1 ? 'worker' : `${n} workers`}` : 'no workers'} on today's quests.${p.places ? ` ${p.taken} of ${p.places} places taken.` : ''}`;
}

// The open terminal: who it is, then its screen (term.js)
function header(agent, p) {
  const w = p.workers.find(x => x.id === agent);
  if (agent === 'billion') term.head('Vega', billionJob(p));
  else if (w) term.head(w.name, `${esc(model(w.model))} · <span class="ptag">${esc(place(w.repo))}</span> ${esc(w.title)}`, w.branch ? `<code>${esc(w.branch)}</code> <code>${esc(w.repo)}</code>` : '');
}

let drawn = '';
function render(state) {
  const p = party(state);
  badges(state);
  if (term.agent) { header(term.agent, p); term.show(state.screen); }
  const { workers, ...rest } = p;
  const key = JSON.stringify([rest, workers.map(({ startedAt, ...w }) => w)]); // the clocks tick on their own
  if (key === drawn) return;
  drawn = key;
  $('.meta').textContent = meta(p);
  $('.roster').innerHTML = plates(p);
  dressVegas(); // Vega's face, in the theme's look
}
engine.on(render);
setInterval(() => {
  document.querySelectorAll('time[data-since]').forEach(t => { t.textContent = since(t.dataset.since); });
  document.querySelectorAll('[data-restart]').forEach(d => { d.textContent = `Stopped, ${restartIn({ restartAt: +d.dataset.restart })}`; });
}, 1000);

$('.roster').addEventListener('click', e => {
  const b = e.target.closest('.peek');
  if (!b) return;
  if (b.matches('.start')) { b.disabled = true; engine.startBillion(); return; } // its plate redraws once it is back
  term.open(b.dataset.agent);
  render(engine.state);
});
