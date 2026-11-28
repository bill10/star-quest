// An agent's terminal in the mock's dialog.term: its live screen (server/screen.js), and while
// it is open the keys typed into it go to that agent's pty (screen-input), as Agent 007's board
// terminal does: Enter, arrows, Esc, Ctrl keys, and a paste as a bracketed paste. Party opens
// any agent's (party.js), Home Vega's (home.js), Quests a worker's from its In progress card (quests.js).
import { modelName as model } from './billion.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Down between restarts (b.down): when it comes back, as Home's box says it
export const restartIn = (d, now = Date.now()) => { const s = Math.ceil((d.restartAt - now) / 1000); return s > 0 ? `restarting in ${s}s…` : 'restarting now…'; };
// Claude Code missing or never signed in (server/billion.js claudePreflight): no countdown, the reason
const CANT = { missing: 'Can\'t start: Claude Code isn\'t installed', 'signed-out': 'Can\'t start: Claude Code isn\'t signed in' };
export const billionNow = (b, p) => (CANT[b.down?.why] ?? (b.down ? `Stopped, ${restartIn(b.down)}` : !p.running ? 'Not running' : b.now || 'At rest, waiting for you'));
// Vega's line under its tag: the model, and what it is doing (party() of billion.js)
export const billionJob = p => esc(`${model(p.billion.model)} · Steward, ${billionNow(p.billion, p).replace(/^\w/, c => c.toLowerCase())}`);

const MAC = /Mac|iP(hone|ad|od)/.test(globalThis.navigator?.platform);
const SEQ = { Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D',
  Home: '\x1b[H', End: '\x1b[F', Delete: '\x1b[3~', PageUp: '\x1b[5~', PageDown: '\x1b[6~', Insert: '\x1b[2~' };
function seq(e) {
  if (e.metaKey || e.isComposing || e.keyCode === 229) return null; // 229: an IME's own key (Safari's committing Enter)
  if (e.key === 'Tab' && e.shiftKey) return '\x1b[Z';
  if (e.ctrlKey && e.shiftKey && e.key.length === 1) return null; // Ctrl-Shift-C and -V copy and paste, as in a terminal
  if (e.ctrlKey && !e.altKey && e.key.length === 1) {
    const c = e.key.toLowerCase().charCodeAt(0);
    if (c >= 97 && c <= 122) return String.fromCharCode(c - 96); // Ctrl-A..Z
    return { '[': '\x1b', '\\': '\x1c', ' ': '\x00', '@': '\x00', '_': '\x1f', '/': '\x1f' }[e.key] ?? null;
  }
  // Alt as an Esc prefix (Meta), but not Option on a Mac: it types characters there (@ is Option-L in German), as in Terminal.app
  if (e.altKey && !e.ctrlKey && e.key.length === 1 && !MAC) return `\x1b${e.key}`;
  return SEQ[e.key] ?? null;
}
// A paste is one bracketed paste in one frame, newlines as Enter is in a terminal: whole or not at all, so it can't
// be cut off and leave the agent in paste mode. Past the server's frame cap (256 KB) it isn't sent.
const PASTE_MAX = 256 * 1024 - 12;

// --- The screen: styled runs [text, fg, bg, flags] from server/screen.js rows(), drawn as a terminal draws them.
export const COLS = 120; // server/screen.js COLS: the agents' ptys are this wide
const BOLD = 1, DIM = 2, ITALIC = 4, UNDERLINE = 8, INVERSE = 16, INVISIBLE = 32, STRIKE = 64, WIDE = 128, RGB = 0x1000000;
// The 16 ANSI colors, warm to sit on the hall's charcoal: what a program asks for by name (true colors, which Claude
// Code's own theme uses, are drawn as given). 7 is Ink 2 and 15 Ink, so "white" text reads as the rest of the app.
const ANSI = ['#3a332c', '#e5675a', '#9fc76a', '#e6c35c', '#79a7e0', '#c993d6', '#6fc2bd', '#b8ada1',
  '#7d7268', '#ff8a7a', '#b9e08a', '#f0d878', '#9cc1f0', '#ddb0e8', '#92dcd6', '#f2ece4'];
const hex = n => `#${n.toString(16).padStart(6, '0')}`;
const LEVELS = [0, 95, 135, 175, 215, 255];
export const palette = i => (i < 16 ? ANSI[i] // then xterm's 6x6x6 cube and its 24 greys
  : i < 232 ? hex(LEVELS[Math.floor((i - 16) / 36)] << 16 | LEVELS[Math.floor((i - 16) / 6) % 6] << 8 | LEVELS[(i - 16) % 6])
  : hex((8 + 10 * (i - 232)) * 0x010101));
const colorOf = c => (!c ? null : c >= RGB ? hex(c - RGB) : palette(c - 1));
const FG = 'var(--ink)', BG = 'var(--ground)'; // the terminal's default colors: the app's own
const styles = new Map();
function style(fg = 0, bg = 0, flags = 0) {
  const k = `${fg},${bg},${flags}`;
  if (styles.has(k)) return styles.get(k);
  let f = colorOf(fg), b = colorOf(bg);
  if (fg && fg <= 8 && flags & BOLD) f = palette(fg - 1 + 8); // bold names the bright color, as most terminals draw it
  if (flags & INVERSE) [f, b] = [b ?? BG, f ?? FG];
  const css = [f && `color:${f}`, b && `background:${b}`].filter(Boolean).join(';');
  const cls = [flags & BOLD && 'b', flags & DIM && 'd', flags & ITALIC && 'i', flags & UNDERLINE && 'u', flags & STRIKE && 's', flags & INVISIBLE && 'h', flags & WIDE && 'w'].filter(Boolean).join(' ');
  const attrs = `${cls ? ` class="${cls}"` : ''}${css ? ` style="${css}"` : ''}`;
  styles.set(k, attrs);
  return attrs;
}
// A glyph the terminal font may not have (⎿ ⏺ ✻, emoji) comes from a fallback font with its own width, and the
// row would drift off the grid: each is pinned to one column. Latin-1 and box drawing are the font's own.
const cells = t => esc(t).replace(/[^\u0000-\u00ff\u2500-\u259f]/gu, '<span class="g">$&</span>');
// cursor: { col } when the terminal's cursor is on this row, at that cell column (a wide character is two cells, as it
// is 2ch here). An object, so rows.map(row) (whose second argument is the index) draws none.
export const row = (runs, cursor) => `<p>${runs.map(([t, fg, bg, flags = 0]) => {
  const a = style(fg, bg, flags), text = flags & WIDE ? esc(t) : cells(t);
  return a ? `<span${a}>${text}</span>` : text;
}).join('') || ' '}${Number.isInteger(cursor?.col) ? `<i class="cur" style="--col:${cursor.col}" aria-hidden="true"></i>` : ''}</p>`;

// The font that fits COLS columns across the screen, between a readable floor and the panel's own size; below the
// floor the screen scrolls sideways, so a row is never broken
const FONT_MIN = 11, FONT_MAX = 14.5;
function fit(el) {
  const probe = el.appendChild(document.createElement('span'));
  probe.className = 'probe';
  probe.textContent = '0'.repeat(COLS);
  probe.ariaHidden = 'true';
  const set = () => {
    const cs = getComputedStyle(el), at = parseFloat(getComputedStyle(probe).fontSize);
    const width = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), per = probe.getBoundingClientRect().width / at; // one font px: this many px across
    if (width > 0 && per > 0) el.style.setProperty('--tty-size', `${Math.min(FONT_MAX, Math.max(FONT_MIN, Math.floor(width / per * 10) / 10))}px`);
  };
  new ResizeObserver(set).observe(el);
  document.fonts?.ready.then(set);
}

// engine: billion.js connect(). onClose(agent): after it closes, with the agent it showed.
// Returns { agent, open(agent), head(name, job, where), show(screen) }: the page sets the header and passes state.screen on each change.
export function terminal(engine, dialog, { onClose } = {}) {
  const $ = s => dialog.querySelector(s);
  const keys = $('.typein'), screenEl = $('.screen');
  let agent = null, shown = null, count = 0, asked = 0; // count: rows shown; asked: the row count when it last asked for more
  screenEl.classList.add('tty');
  fit(screenEl);
  const rowsEl = screenEl.appendChild(document.createElement('div'));
  rowsEl.className = 'rows';

  // Keys: a hidden textarea holds the focus, so a phone shows its keyboard. Printable text arrives as input
  // (IME and soft keyboards too); the rest is a terminal's sequence. Cmd stays the browser's (copy, paste).
  keys.addEventListener('keydown', e => {
    // Tab and Esc are the agent's, so Ctrl-] (telnet's escape) is the keyboard's way out: to Back
    if (e.ctrlKey && e.key === ']') { e.preventDefault(); $('form .btn').focus(); return; }
    const s = seq(e);
    if (s == null) return;
    e.preventDefault(); // Esc too: while the keys are here it is the agent's, not the dialog's
    e.stopPropagation();
    engine.type(s);
  });
  keys.addEventListener('beforeinput', e => { // a soft keyboard's Enter and Backspace, which send no usable keydown
    const s = { insertLineBreak: '\r', insertParagraph: '\r', deleteContentBackward: '\x7f' }[e.inputType];
    if (s) { e.preventDefault(); engine.type(s); }
  });
  keys.addEventListener('input', e => {
    if (e.isComposing || !keys.value) return;
    engine.type(keys.value);
    keys.value = '';
  });
  keys.addEventListener('compositionend', () => { if (keys.value) { engine.type(keys.value); keys.value = ''; } });
  keys.addEventListener('paste', e => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain').replace(/\x1b\[20[01]~/g, '').replace(/\r?\n/g, '\r');
    if (text && text.length <= PASTE_MAX) engine.type(`\x1b[200~${text}\x1b[201~`);
  });
  // Scrolled up to the top of what it was sent, and the server may have more: ask for a page more of the scrollback
  screenEl.addEventListener('scroll', () => {
    if (screenEl.scrollTop < screenEl.clientHeight / 2 && count >= asked + 100 && engine.moreScreen) { asked = count; engine.moreScreen(); }
  }, { passive: true });
  // A click on its screen puts the keys there, unless it was to select text to copy
  screenEl.addEventListener('click', () => { if (!String(getSelection())) keys.focus(); });

  dialog.addEventListener('close', () => {
    const was = agent;
    agent = null;
    engine.unwatch();
    onClose?.(was);
  });
  // A click on the backdrop closes it, where closedby="any" is not supported yet
  dialog.addEventListener('click', e => {
    const r = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
  });

  return {
    get agent() { return agent; },
    open(who) {
      shown = null; count = 0; asked = 0;
      agent = who;
      dialog.classList.toggle('lead', who === 'billion');
      engine.watch(who);
      dialog.showModal();
      keys.focus(); // open is ready to type into
    },
    // Who it is: a name, the line under it (where the dialog has one) and where it works (both HTML; no where, no line)
    head(name, job, where = '') {
      $('h2').textContent = name;
      const j = $('.job'); // Home's has none: its title, Vega, says who it is
      if (j) j.innerHTML = job;
      const w = $('.where');
      if (w) { w.hidden = !where; w.innerHTML = where; }
      screenEl.setAttribute('aria-label', `The last lines of ${name}'s terminal`);
    },
    // Its screen as a terminal shows it: from the top while it is shorter than the panel, then kept scrolled to its
    // newest row, and scrollable back through its scrollback. Each row as the agent's terminal drew it, its colors
    // kept, at exactly COLS columns (never wrapped again: the font fits the panel, then the panel scrolls sideways).
    // Scrolled up, the rows being read stay put: a page more arriving at the top keeps the distance from the bottom,
    // new output at the bottom keeps the distance from the top.
    show(s) {
      const key = s?.rows ? JSON.stringify([s.rows, s.cursor]) : s?.error || '';
      if (key === shown) return;
      shown = key;
      const fromBottom = screenEl.scrollHeight - screenEl.scrollTop - screenEl.clientHeight, top = screenEl.scrollTop;
      const paged = asked && (s?.rows?.length ?? 0) > count && count === asked; // the page more it asked for, at the top
      // The terminal's cursor where the program parked it (server/screen.js view()): Claude Code draws none of its own
      rowsEl.innerHTML = s?.rows?.length ? s.rows.map((r, i) => row(r, s.cursor?.row === i ? s.cursor : null)).join('')
        : `<p class="note">${esc(s?.rows ? 'Nothing on its screen yet.' : s?.error || 'Connecting to its terminal…')}</p>`;
      count = s?.rows?.length ?? 0;
      if (fromBottom < 8) screenEl.scrollTop = screenEl.scrollHeight;
      else screenEl.scrollTop = paged ? screenEl.scrollHeight - screenEl.clientHeight - fromBottom : top;
    },
  };
}
