// Settings: Star Quest's own, live on its server (billion.js version(), server/update.js).
// One plate per section. Version: "Star Quest <sha> · <date>" (the commit the server booted from),
// how many commits origin/main has that it lacks (What's new lists their subjects), Update (or
// "Restart to use N changes" when the checkout already has them) and Check for updates,
// and the update's states: Checking…, Waiting for workers…, Updating…, Restarting… (the page
// reloads itself when the new server answers), Updated, or failed with the log's tail and the
// commands to run instead. As Agent 007's settings.js renderVersion, in the Star Quest look.
import { connect, version, badges, shortDate, applyAccent, applyTheme } from './billion.js';
import { PRESETS, tokensOf } from './accent.js';
import { readVoiceSetup } from './voice.js';
import { readAloudSupported, voices, sortedVoices, voiceLabel, pickVoice, savedVoice, saveVoice, speakSample, stopSample,
  useServer, serverVoices, chosenServerVoice, savedServerVoice, saveServerVoice, serverVoiceLabel,
  SPEEDS, chosenSpeed, saveSpeed } from './readaloud.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

const engine = connect();
const local = { checking: false, started: false, error: null };
let asked = false, drawn = '', remoteAsked = false, remoteDrawn = '';

function versionHtml(v) {
  const lines = [];
  lines.push(v.loaded
    ? `<p class="ver-name"><b>Star Quest</b> <code>${esc(v.sha)}</code>${v.date ? ` · <time datetime="${esc(v.date)}">${esc(shortDate(v.date))}</time>` : ''}</p>`
    : `<p class="ver-name"><b>Star Quest</b>${v.step === 'loading' ? ' <span class="dim">Reading the version…</span>' : ''}</p>`);
  if (v.updatedFrom && !v.step) lines.push(`<p class="ok"><i class="i i-tick"></i>Updated from <code>${esc(v.updatedFrom)}</code>.</p>`);
  if (v.error) lines.push(`<p class="bad">${esc(v.error)}</p>`);
  const acts = [];
  switch (v.step) {
    case 'updating':
      lines.push(`<p class="busy"><i class="nib"></i>${v.npm ? 'Updating… npm installs the new version, then a restart.' : v.restartOnly ? 'Updating… Star Quest restarts on the new code.' : 'Updating… Pulling the new commits, then a restart.'}</p>`);
      break;
    case 'restarting':
      lines.push('<p class="busy"><i class="nib"></i>Restarting… This page reloads itself when Star Quest is back.</p>');
      acts.push('<button class="btn plain" type="button" data-do="reload">Reload</button>');
      break;
    case 'waiting':
      lines.push(`<p class="busy"><i class="nib"></i>Waiting for ${n(v.workers, 'worker')} to finish, then updating. No new quest starts meanwhile.</p>`);
      acts.push('<button class="btn send go" type="button" data-do="now">Update now</button>', '<button class="btn plain" type="button" data-do="cancel">Stop waiting</button>');
      break;
    case 'failed':
      lines.push('<p class="bad">The update failed:</p>', `<pre class="log">${esc(v.log)}</pre>`,
        `<p>Run it in a terminal instead:</p><pre class="cmd"><code>${esc(v.command)}</code></pre>`);
      acts.push('<button class="btn plain" type="button" data-do="check">Check again</button>');
      break;
    default: {
      if (!v.loaded) break;
      if (v.checkFailed) lines.push(`<p class="bad">${esc(v.checkFailed)}</p>`);
      if (v.behind) {
        lines.push(`<p class="new"><b>${n(v.behind, 'update')} available</b> · <button class="link" type="button" data-do="news" aria-haspopup="dialog">What's new</button></p>`);
        if (v.npm && v.runs && !v.blocked) lines.push(`<p class="dim">Update runs <code>${esc(v.runs)}</code>, then restarts Star Quest.</p>`);
        else if (v.restartOnly) lines.push('<p class="dim">The checkout already has them: a restart puts them to use.</p>');
        if (v.blocked) lines.push(`<p class="blocked">${esc(v.blocked)}</p>`);
        acts.push(v.restartOnly
          ? `<button class="btn send go" type="button" data-do="update"${v.blocked ? ' disabled' : ''} title="npm install if the packages changed, then Star Quest restarts">Restart to use ${n(v.behind, 'change')}</button>`
          : `<button class="btn send go" type="button" data-do="update"${v.blocked ? ' disabled' : ''} title="${v.npm ? `${esc(v.runs || 'npm install -g star-quest')}, then Star Quest restarts` : 'git pull, npm install if the packages changed, then Star Quest restarts'}">Update</button>`);
      } else if (!v.checkFailed && v.step !== 'checking') lines.push('<p>Up to date.</p>');
      if (local.error) lines.push(`<p class="bad">${esc(local.error)}</p>`);
      acts.push(v.step === 'checking' ? '<span class="dim checking">Checking…</span>' : '<button class="btn plain" type="button" data-do="check">Check for updates</button>');
    }
  }
  if (acts.length) lines.push(`<div class="acts">${acts.join('')}</div>`);
  return lines.join('');
}

// Remote access, from remote-state (server/index.js remoteState)
function remoteHtml(r) {
  if (!r) return '<p class="dim">Reading…</p>';
  const code = c => `<pre class="cmd"><code>${esc(c)}</code></pre>`;
  if (!r.on) {
    return [
      '<p><b>Off.</b> Open Star Quest from your phone or another computer over <a href="https://tailscale.com/download" target="_blank" rel="noopener">Tailscale</a>: your tailnet only, never the internet.</p>',
      `<p>With Tailscale logged in on the computer running Star Quest and on the other device, run this ${r.dir ? `in Star Quest's folder (<code>${esc(r.dir)}</code>)` : 'in a terminal'}, or ask Vega to:</p>`,
      code(r.command),
      '<p class="dim">It prints the address to open, and a sign-in link each device opens once.</p>',
    ].join('');
  }
  const urls = r.urls.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener"><code>${esc(u)}</code></a>`).join(', ');
  return [
    `<p class="ok"><i class="i i-tick"></i><b>On</b> over Tailscale: ${urls}, on any device in your tailnet.</p>`,
    ...(r.link ? ['<p>To sign a new device in, open this link on it once. It stays good across restarts and Updates; keep it to yourself.</p>',
      `${code(r.link)}<div class="acts"><button class="btn plain" type="button" data-do="copy-link">Copy link</button></div>`] : []),
    `<p class="dim">To turn it off and sign every device out: <code>${esc(r.offCommand)}</code></p>`,
  ].join('');
}
function renderRemote(state) {
  if (state.connected && !remoteAsked) remoteAsked = engine.readRemote();
  if (!state.connected) remoteAsked = false;
  const key = JSON.stringify(state.remote ?? null);
  if (key === remoteDrawn) return;
  remoteDrawn = key;
  $('.rem').innerHTML = remoteHtml(state.remote);
}
$('.rem').addEventListener('click', async e => {
  const b = e.target.closest('[data-do=copy-link]');
  if (!b || !engine.state.remote?.link) return;
  try { await navigator.clipboard.writeText(engine.state.remote.link); b.textContent = 'Copied'; } catch { b.textContent = 'Select it and copy'; }
});

// Theme and Accent (server/theme.js, docs/themes.md). The picks come from GET /themes.json, read when the page opens and
// when it comes back into view, so a theme folder just added shows: every theme with its thumbnail (its own, or its art
// with its character standing in it), the folders skipped and why, then the accents: the theme's own, the six presets and
// a colour of your own. A pick shows at once; the server saves it (config.json) and tells every open page (theme-state,
// accent-state), this one included.
const themeBox = $('.themes'), themeErr = $('.theme-err'), skippedBox = $('.skipped');
const accentBox = $('.accents'), accentErr = $('.accent-err'), accentNote = $('.accent-note');
let catalog = null, themeDrawn = '', accentDrawn = '', custom = null; // custom: the colour of your own, as last picked
const boot = () => window.starQuestTheme;
const swatch = t => `--c: ${t.c}; --c-hi: ${t.hi}; --c-lo: ${t.lo}; --on-c: ${t.on}`;

function thumbHtml(t) {
  if (t.thumbnail) return `<span class="thumb" aria-hidden="true" style="--thumb: url(&quot;${esc(t.thumbnail)}&quot;)"></span>`;
  const p = t.poses.idle, src = esc(boot()?.poseSrc(p) ?? p.src + p.frag);
  const who = p.video ? `<video src="${src}" muted loop autoplay playsinline></video>` : `<img src="${src}" alt="">`;
  return `<span class="thumb" aria-hidden="true" style="--thumb: url(&quot;${esc(t.background)}&quot;)">${who}</span>`;
}
function drawThemes() {
  const { themes, skipped, folder } = catalog;
  themeBox.innerHTML = themes.map(t => `<label class="theme-pick"><input type="radio" name="theme" value="${esc(t.id)}">${thumbHtml(t)}<span class="tn"><i class="i i-tick"></i>${esc(t.name)}</span><small>${esc(t.description || (t.builtin ? '' : 'From your themes folder'))}</small></label>`).join('');
  themeBox.removeAttribute('aria-busy');
  skippedBox.innerHTML = skipped.map(k => `<li><b>${esc(k.id)}</b> is not shown: ${esc(k.error)}.</li>`).join('');
  skippedBox.hidden = !skipped.length;
  $('.add-theme').innerHTML = folder ? `To add a theme, put its folder in <code>${esc(folder)}</code> and open this page again (<code>docs/themes.md</code> says what goes in it).` : '';
  themeDrawn = '';
}
function drawAccents() {
  const own = lookNow();
  const picks = [['theme', 'Theme\'s own', tokensOf(own?.accent ?? 'grey')],
    ...Object.entries(PRESETS).map(([id, p]) => [id, p.name, p]),
    ['custom', 'Your colour', custom ? tokensOf(custom) : null]];
  const pick = (id, name, t) => `<label class="accent-pick"${t ? ` style="${swatch(t)}"` : ''}><input type="radio" name="accent" value="${id}"><span class="chip" aria-hidden="true"><b>Vega</b></span><span class="tn"><i class="i i-tick"></i>${esc(name)}</span></label>`;
  // Your colour: the radio and its name, and under them the colour itself, a native picker of its own
  const [, , t] = picks.at(-1);
  accentBox.innerHTML = picks.slice(0, -1).map(p => pick(...p)).join('')
    + `<div class="accent-pick custom"${t ? ` style="${swatch(t)}"` : ''}><label><input type="radio" name="accent" value="custom"><span class="chip" aria-hidden="true"><b>Vega</b></span><span class="tn"><i class="i i-tick"></i>Your colour</span></label>`
    + `<label class="change"><input class="colour" type="color" value="${esc(custom ?? '#4fc3ff')}"><span class="hex">${custom ? esc(custom) : 'Choose'}</span><span class="vh"> your colour</span></label></div>`;
  accentDrawn = '';
}
const lookNow = () => engine.state.look ?? catalog?.themes.find(t => t.id === document.documentElement.dataset.themeArt) ?? null;
async function readCatalog() {
  try {
    const r = await fetch('/themes.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.statusText);
    catalog = await r.json();
  } catch { themeErr.textContent = 'Could not read the themes. Open this page again in a moment.'; themeErr.hidden = false; return; }
  const v = catalog.accent?.value;
  if (v && !Object.hasOwn(PRESETS, v)) custom = v;
  drawThemes();
  drawAccents();
  render(engine.state);
}
readCatalog();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') readCatalog(); });

function checkTheme(id) { for (const r of themeBox.querySelectorAll('input')) r.checked = r.value === id; }
function renderTheme(state) {
  if (state.error?.id === 'theme') { themeErr.textContent = `Not saved: ${state.error.text}`; themeErr.hidden = false; state.error = null; themeDrawn = ''; }
  if (!catalog) return;
  const id = state.theme ?? document.documentElement.dataset.themeArt;
  if (id === themeDrawn) return;
  if (state.look && !catalog.themes.some(t => t.id === id)) { readCatalog(); return; } // a theme this page hasn't listed: read them again
  themeDrawn = id;
  checkTheme(id);
  drawAccents(); // the theme's own accent is the new theme's
}
themeBox.addEventListener('change', e => {
  const id = e.target.value;
  themeErr.hidden = true;
  if (!engine.setTheme(id)) {
    themeErr.textContent = 'Not saved: Star Quest isn\'t connected. Try again in a moment.';
    themeErr.hidden = false;
    checkTheme(themeDrawn);
    return;
  }
  const t = catalog.themes.find(x => x.id === id);
  if (t) applyTheme(t); // the server's theme-state follows
});

// The pick an accent is: 'theme' (none chosen), a preset's name, or 'custom' for a hex
const pickOf = value => (value == null ? 'theme' : Object.hasOwn(PRESETS, value) ? value : 'custom');
function checkAccent(pick) { for (const r of accentBox.querySelectorAll('input[name=accent]')) r.checked = r.value === pick; }
function renderAccent(state) {
  if (state.error?.id === 'accent') { accentErr.textContent = `Not saved: ${state.error.text}`; accentErr.hidden = false; state.error = null; accentDrawn = ''; }
  if (!catalog) return;
  const a = state.accent ?? catalog.accent;
  const key = JSON.stringify(a);
  if (key === accentDrawn) return;
  if (a.value && pickOf(a.value) === 'custom' && a.value !== custom) { custom = a.value; drawAccents(); }
  accentDrawn = JSON.stringify(a);
  checkAccent(pickOf(a.value));
  // A colour too dark to read on the plates was lifted (public/accent.js): say to what
  const t = a.tokens;
  accentNote.hidden = !t?.adjusted;
  if (t?.adjusted) accentNote.innerHTML = `Your colour <code>${esc(t.given)}</code> is too dark to read on the dark plates, so it is lightened to <code>${esc(t.c)}</code>.`;
}
function saveAccent(value, pick) {
  accentErr.hidden = true;
  if (!engine.setAccent(value)) {
    accentErr.textContent = 'Not saved: Star Quest isn\'t connected. Try again in a moment.';
    accentErr.hidden = false;
    accentDrawn = '';
    renderAccent(engine.state);
    return;
  }
  checkAccent(pick);
  const tokens = value === 'theme' ? tokensOf(lookNow()?.accent ?? 'grey') : tokensOf(value);
  applyAccent({ value: value === 'theme' ? null : value, tokens }); // the server's accent-state follows
}
// Your colour: the picker previews as you drag (this page only) and saves when it closes
function showCustom(hex) {
  custom = hex;
  const label = accentBox.querySelector('.accent-pick.custom'), t = tokensOf(hex);
  label.setAttribute('style', swatch(t));
  label.querySelector('.hex').textContent = hex;
}
accentBox.addEventListener('input', e => {
  if (!e.target.matches('.colour')) return;
  showCustom(e.target.value);
  applyAccent({ value: e.target.value, tokens: tokensOf(e.target.value) });
});
accentBox.addEventListener('change', e => {
  if (e.target.matches('.colour')) { showCustom(e.target.value); saveAccent(e.target.value, 'custom'); return; }
  const pick = e.target.value;
  if (pick !== 'custom') return saveAccent(pick, pick);
  if (custom) return saveAccent(custom, 'custom');
  checkAccent(pickOf((engine.state.accent ?? catalog.accent).value)); // none yet: it is picked once a colour is chosen
  const c = accentBox.querySelector('.colour');
  try { c.showPicker(); } catch { c.click(); }
});

function render(state) {
  badges(state);
  renderRemote(state);
  renderTheme(state);
  renderAccent(state);
  if (state.connected && !asked) asked = engine.readUpdate(); // once a connection
  if (!state.connected) asked = false;
  if (state.update?.finished || state.update?.step === 'waiting') local.started = false; // it failed with the server up, or it waits
  if (local.checking && state.update !== checkedFrom) local.checking = false;
  const v = version(state, local);
  const key = JSON.stringify([v, local.error]);
  if (key === drawn) return;
  drawn = key;
  const keep = document.activeElement?.dataset?.do;
  $('.ver').innerHTML = versionHtml(v);
  if (keep) $(`.ver [data-do="${keep}"]`)?.focus(); // a redraw keeps the focus on the same control
  if ($('#news').open) news(v);
}
let checkedFrom = null; // the update-state before Check for updates: a new one ends Checking…
engine.on(render);

function news(v) {
  $('#news .sub').textContent = v.npm
    ? `${n(v.behind, 'release')} on npm since ${v.sha}${v.behind > v.commits.length ? `, the newest ${v.commits.length} here` : ''}.`
    : `${n(v.behind, 'commit')} on origin/main since ${v.sha}${v.behind > v.commits.length ? `, the newest ${v.commits.length} here` : ''}.`;
  $('#news .commits').innerHTML = v.commits.map(c => `<li><code>${esc(c.sha)}</code><span>${esc(c.subject)}${v.npm && c.at ? ` · ${esc(shortDate(c.at))}` : ''}</span></li>`).join('');
}

async function update(mode) {
  local.error = null;
  const r = await engine.update(mode);
  if (r.error && r.workers) return ask(r.workers);
  if (r.error) local.error = r.error;
  else if (!r.waiting) local.started = true;
  drawn = '';
  render(engine.state);
}
function ask(workers) {
  $('#busy-h').textContent = `${n(workers, 'worker is', 'workers are')} on a quest`;
  $('#busy').returnValue = '';
  $('#busy').showModal();
  $('#busy .go').focus();
}
$('#busy').addEventListener('close', () => { const m = $('#busy').returnValue; if (m === 'now' || m === 'wait') update(m); });

$('.ver').addEventListener('click', async e => {
  const b = e.target.closest('[data-do]');
  if (!b || b.disabled) return;
  const v = version(engine.state, local);
  switch (b.dataset.do) {
    case 'check': local.checking = true; local.error = null; checkedFrom = engine.state.update; engine.readUpdate(true); render(engine.state); break;
    case 'news': news(v); $('#news').showModal(); break;
    case 'update': if (v.workers) ask(v.workers); else update(); break;
    case 'now': update('now'); break;
    case 'cancel': { const r = await engine.cancelUpdate(); if (r.error) { local.error = r.error; drawn = ''; render(engine.state); } break; }
    case 'reload': location.reload(); break;
  }
});

// Read aloud: the voice Home's Read speaks with. Kokoro's on the computer running Star Quest when GET /api/voice says
// it's set up there (its voices, af_heart unless one is saved), else the browser's own list, where Automatic clears
// the saved voice and lets pickVoice choose. Browser voices arrive late in some browsers (voiceschanged), so that list
// is drawn again then. Until the server answers, the browser's list shows.
const SAMPLE = 'Hi, I\'m Vega. This is how I\'ll sound.';
const voiceSel = $('#voice'), sampleBtn = $('#sample');
let sampling = false;
const kokoro = () => !!serverVoices();
function drawSample() {
  sampleBtn.querySelector('span').textContent = sampling ? 'Stop' : 'Play sample';
  sampleBtn.querySelector('.i').className = `i ${sampling ? 'i-x' : 'i-play'}`;
}
function renderServerVoices() {
  const list = serverVoices(), chosen = chosenServerVoice();
  const group = accent => {
    const vs = list.filter(v => v.accent === accent);
    return vs.length ? `<optgroup label="${esc(accent)} English">${vs.map(v => `<option value="${esc(v.id)}">${esc(serverVoiceLabel(v))}</option>`).join('')}</optgroup>` : '';
  };
  const accents = [...new Set(list.map(v => v.accent))];
  if (voiceSel.dataset.list !== 'kokoro') { voiceSel.innerHTML = accents.map(group).join(''); voiceSel.dataset.list = 'kokoro'; }
  voiceSel.value = chosen;
  voiceSel.disabled = !list.length;
  $('.read .auto').textContent = chosen === 'af_heart' && !savedServerVoice() ? 'Heart is Kokoro\'s most natural voice; try a few with Play sample.' : '';
  const missing = $('.read .missing'), saved = savedServerVoice(), gone = !!saved && !list.some(v => v.id === saved);
  missing.hidden = !gone;
  missing.textContent = gone ? 'The voice you saved isn\'t one Kokoro has any more, so Heart is used.' : '';
}
function renderBrowserVoices() {
  const list = sortedVoices(voices());
  const saved = savedVoice();
  const have = !saved || list.some(v => v.voiceURI === saved);
  const auto = pickVoice(list, null);
  const group = (label, vs) => vs.length ? `<optgroup label="${esc(label)}">${vs.map(v => `<option value="${esc(v.voiceURI)}">${esc(voiceLabel(v))}</option>`).join('')}</optgroup>` : '';
  const lang = v => String(v.lang || '').replace('_', '-').toLowerCase();
  voiceSel.innerHTML = `<option value="">Automatic (best available)</option>`
    + group('English (US)', list.filter(v => lang(v) === 'en-us'))
    + group('Other English', list.filter(v => lang(v) !== 'en-us' && lang(v).startsWith('en')))
    + group('Other languages', list.filter(v => !lang(v).startsWith('en')));
  voiceSel.dataset.list = 'browser';
  voiceSel.value = have && saved ? saved : '';
  $('.read .auto').textContent = list.length
    ? `Automatic uses ${voiceLabel(auto)} on this device.`
    : 'No voices are listed yet. Some browsers load them a moment after the page opens.';
  const missing = $('.read .missing');
  missing.hidden = have;
  missing.textContent = have ? '' : 'The voice you saved isn\'t available on this device, so Automatic is used.';
  voiceSel.disabled = !list.length;
}
// Who speaks, and (with the browser's voice) the command that sets Kokoro up there
function readEngineHtml() {
  if (kokoro()) return '<p class="ok"><i class="i i-tick"></i><b>On this computer</b>, with Kokoro: Vega\'s lines are spoken by the computer running Star Quest, in a natural voice.</p>';
  return '<p><b>This browser\'s voice</b>, one of this device\'s system voices.</p>';
}
function readSetupHtml(server) {
  if (kokoro() || !server?.command) return '';
  const why = server.ttsMissing ? ` Not set up now: ${esc(server.ttsMissing.replace(/[:;] run .*$/, ''))}.` : '';
  return [`<p>For a voice that sounds like a person reading, set up Kokoro on the computer running Star Quest: run this there, or ask Vega to:</p>`,
    `<pre class="cmd"><code>${esc(`${server.command} --read`)}</code></pre>`,
    `<p class="dim">${server.dir ? `In Star Quest's folder, <code>${esc(server.dir)}</code>. ` : ''}It downloads the Kokoro voice model (about 330 MB). No restart: reload Home after.${why}</p>`].join('');
}
function renderRead(server) {
  const on = kokoro(), can = readAloudSupported();
  $('.read-engine').innerHTML = readEngineHtml();
  $('.read-engine').hidden = false;
  $('.read').dataset.engine = on ? 'kokoro' : 'browser';
  $('.read .voicerow').hidden = !can;
  $('.read .speedrow').hidden = !can;
  $('.read .unsupported').hidden = can;
  $('.read .auto').hidden = !can;
  const setup = readSetupHtml(server);
  $('.read .hint.mac').hidden = on || !can || !!setup; // Kokoro's setup is the better advice when it's on offer
  $('.read .hint:not(.mac)').hidden = !can;
  $('.read .hint:not(.mac)').textContent = on
    ? 'Saved in this browser, so each device has its own voice. If the computer running Star Quest can\'t be reached, this browser\'s own voice reads instead.'
    : 'Saved in this browser, so each device has its own voice.';
  $('.read-setup').innerHTML = setup;
  $('.read-setup').hidden = !setup;
  if (!can) return;
  if (on) renderServerVoices(); else renderBrowserVoices();
}
renderRead(null);
window.speechSynthesis?.addEventListener?.('voiceschanged', () => { if (!kokoro()) renderBrowserVoices(); });
voiceSel.addEventListener('change', () => {
  if (kokoro()) saveServerVoice(voiceSel.value || null);
  else saveVoice(voiceSel.value || null);
  sampling = false; stopSample(); drawSample();
  if (kokoro()) renderServerVoices(); else renderBrowserVoices();
});
sampleBtn.addEventListener('click', () => {
  if (sampling) { sampling = false; stopSample(); drawSample(); return; }
  const voice = kokoro() ? voiceSel.value || chosenServerVoice() : pickVoice(voices(), voiceSel.value || null);
  sampling = true; drawSample();
  speakSample(SAMPLE, voice, () => { sampling = false; drawSample(); });
});
// Speed: Slower / Faster step through SPEEDS (Kokoro's speed, the browser's rate), saved in this browser
const speedV = $('#speed-v'), slower = $('#slower'), faster = $('#faster');
function drawSpeed() {
  const i = SPEEDS.indexOf(chosenSpeed());
  speedV.textContent = `${chosenSpeed().toFixed(1)}×`;
  slower.disabled = i <= 0; faster.disabled = i >= SPEEDS.length - 1;
}
const stepSpeed = d => { saveSpeed(SPEEDS[SPEEDS.indexOf(chosenSpeed()) + d]); drawSpeed(); };
slower.addEventListener('click', () => stepSpeed(-1));
faster.addEventListener('click', () => stepSpeed(1));
drawSpeed();
addEventListener('pagehide', stopSample);


readVoiceSetup().then(server => {
  useServer(server);
  renderRead(server);
});
