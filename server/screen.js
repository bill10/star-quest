// An agent's screen: its pty's output run through a headless terminal
// (@xterm/headless), so Claude Code's TUI, which repaints in place with cursor
// moves, reads as the screen it drew and not as every frame it ever drew. The
// scrollback is the buffer Party's terminal and Vega's read_agent_screen
// read (Agent 007's ring buffer in server/pty.js, emulated instead of stripped).
// Never wired back to the pty: the emulator's own replies to the program's
// queries go nowhere, so nothing reaches the agent from here.
import xterm from '@xterm/headless';

export const COLS = 120, ROWS = 30; // the agents' ptys are spawned this size: the screen must match to lay their TUI out right
const SCROLLBACK = 1000;
export const LINES_DEFAULT = 40, LINES_MAX = 200;
// What Party's terminal is sent: more than any panel shows. Scrolled up to its top, the page asks for more, a page at a
// time, up to all of it (PAGE_MAX: the scrollback and the screen). Each repaint sends the whole page again, at most
// every 100 ms while it is open, so a long page costs only while someone reads back that far.
export const PAGE_LINES = 120, PAGE_MAX = SCROLLBACK + 100;

export function createScreen({ cols = COLS, rows = ROWS } = {}) {
  // A viewer keeps what it was shown: a clear (CSI 2J) scrolls the screen into the scrollback, as most terminals do,
  // rather than blanking it in place, and an erase of the scrollback (CSI 3J, Claude Code's clearScreen) is dropped.
  // The agent's own screen is unchanged by either: this one is never wired back to it.
  const term = new xterm.Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true, scrollOnEraseInDisplay: true });
  term.parser.registerCsiHandler({ final: 'J' }, params => params[0] === 3); // true: handled here, so xterm's own erase never runs
  // Whether the program shows its cursor (DECTCEM, CSI ?25h / ?25l): headless xterm keeps it only internally. false:
  // xterm handles the sequence too
  let cursorShown = true;
  const dectcem = shown => params => { for (const p of params) if (p === 25) cursorShown = shown; return false; };
  term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, dectcem(true));
  term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, dectcem(false));
  const listeners = new Set(), cell = term.buffer.active.getNullCell(); // one cell, reused for every read
  let pending = 0, disposed = false;
  // ponytail: every pty chunk is parsed on the server's one thread, watched or not; a worker flooding output costs CPU,
  // and xterm drops input past ~50 MB unparsed. Pause the pty when the parser falls behind if that ever bites.
  return {
    write(data) {
      if (disposed) return;
      pending++;
      term.write(data, () => { if (--pending === 0 && !disposed) listeners.forEach(f => f(false)); });
    },
    // The last n lines as plain text, scrollback included, trailing blank rows dropped; newest last. A line the
    // terminal soft-wrapped at its width is one line here, its rows joined. Null once disposed. Vega's
    // read_agent_screen reads this: no escapes, no colors.
    lines(n = LINES_DEFAULT) {
      if (disposed) return null;
      const b = term.buffer.active, out = [];
      let tail = ''; // the rows below that continue this one (isWrapped)
      for (let i = b.length - 1; i >= 0 && out.length < n; i--) {
        const row = b.getLine(i);
        if (!row) continue;
        const text = row.translateToString(!tail) + tail; // a row that wraps on keeps its last cells: a space there is a word break
        if (row.isWrapped && i > 0) { tail = text; continue; }
        tail = '';
        const line = text.trimEnd(); // a TUI pads its boxes with spaces
        if (line || out.length) out.push(line);
      }
      return out.reverse();
    },
    // What is on the screen now: the active buffer's last rows (from baseY), no scrollback, as plain text with
    // soft-wrapped rows joined, trailing blank rows dropped. detectDialog reads this: a dialog answered and gone stays
    // in the scrollback (a clear scrolls it up), and must not read as still asked. Null once disposed.
    viewport() {
      if (disposed) return null;
      const b = term.buffer.active, out = [];
      let tail = '';
      for (let i = b.baseY + term.rows - 1; i >= b.baseY; i--) {
        const row = b.getLine(i);
        if (!row) continue;
        const text = row.translateToString(!tail) + tail;
        if (row.isWrapped && i > b.baseY) { tail = text; continue; }
        tail = '';
        const line = text.trimEnd();
        if (line || out.length) out.push(line);
      }
      return out.reverse();
    },
    // The last n rows as the terminal shows them, with their colors and attributes: each row exactly as it
    // is on its COLS-wide screen (a soft-wrapped line stays the rows it was drawn as, so the page never wraps
    // again), as styled runs [text, fg, bg, flags] (see run()). Trailing blank rows dropped, and a run of blank rows
    // is one (a TUI's erased frame or a clear leaves runs; a paragraph break is one row anyway), so the page never
    // draws a blank block. Newest last; null once disposed.
    // Read only while a page watches (at most every 100 ms), never per pty chunk.
    rows(n = PAGE_LINES) { return this.view(n, false)?.rows ?? null; },
    // rows(n) and where the terminal's cursor is in them: { rows, cursor: { row, col } or null }. Claude Code draws no
    // cursor of its own: it parks the terminal's cursor at the typing point and shows it (CSI ?25h), for the terminal to
    // draw. row indexes rows (its row is kept even when blank), col is a cell column (a wide character is two); null while
    // the program hides it (CSI ?25l, as it does mid-repaint and while it streams output) or above the rows sent.
    view(n = PAGE_LINES, withCursor = true) {
      if (disposed) return null;
      const b = term.buffer.active, out = [];
      const at = withCursor && cursorShown ? b.baseY + b.cursorY : -1;
      let cursorFromEnd = -1;
      for (let i = b.length - 1; i >= 0 && out.length < n; i--) {
        const row = styledRow(b.getLine(i), cell);
        if (i === at) cursorFromEnd = out.length;
        else if (!row.length && (!out.length || !out.at(-1).length)) continue;
        out.push(row);
      }
      return { rows: out.reverse(), cursor: cursorFromEnd < 0 ? null : { row: out.length - 1 - cursorFromEnd, col: Math.min(b.cursorX, cols - 1) } };
    },
    // f(gone): once the writes so far are on the screen (false), or once when it is disposed (true)
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.forEach(f => f(true));
      listeners.clear();
      term.dispose();
    },
  };
}

// A run's colors: 0 the terminal's default, 1..256 a palette color (index + 1), 0x1000000 + 0xRRGGBB a true color.
// Its flags: what xterm's cell says, and WIDE for a double-width character (in a run of its own, so the page can
// give it exactly two columns).
export const BOLD = 1, DIM = 2, ITALIC = 4, UNDERLINE = 8, INVERSE = 16, INVISIBLE = 32, STRIKE = 64, WIDE = 128;
const RGB = 0x1000000;
const color = (def, rgb, c) => (def ? 0 : rgb ? RGB + c : c + 1);
function styleOf(c) {
  return [color(c.isFgDefault(), c.isFgRGB(), c.getFgColor()), color(c.isBgDefault(), c.isBgRGB(), c.getBgColor()),
    (c.isBold() && BOLD) | (c.isDim() && DIM) | (c.isItalic() && ITALIC) | (c.isUnderline() && UNDERLINE) | (c.isInverse() && INVERSE)
      | (c.isInvisible() && INVISIBLE) | (c.isStrikethrough() && STRIKE) | (c.getWidth() === 2 && WIDE)];
}
// A run with its defaults dropped from the end: ['plain'], ['green', 3], ['on blue', 0, 5], ['bold', 0, 0, 1]
const run = (text, [fg, bg, flags]) => (flags ? [text, fg, bg, flags] : bg ? [text, fg, bg] : fg ? [text, fg] : [text]);

// One buffer row as styled runs, its blank tail (spaces on the default background) dropped
function styledRow(line, cell) {
  if (!line) return [];
  let end = line.length;
  for (; end > 0; end--) {
    const c = line.getCell(end - 1, cell);
    if (!c) continue;
    const ch = c.getChars();
    if ((ch && ch !== ' ') || !c.isBgDefault() || c.isInverse() || c.isUnderline() || c.isStrikethrough()) break;
  }
  const out = [];
  let text = '', style = null, key = '';
  for (let x = 0; x < end; x++) {
    const c = line.getCell(x, cell);
    if (!c || c.getWidth() === 0) continue; // the second half of a wide character
    const s = styleOf(c), k = s.join(), ch = c.getChars() || ' ';
    if (k !== key || s[2] & WIDE) {
      if (text) out.push(run(text, style));
      text = ''; style = s; key = s[2] & WIDE ? '' : k; // a wide character never joins the next run
    }
    text += ch;
  }
  if (text) out.push(run(text, style));
  return out;
}

// Claude Code's input box, read off the screen's styled rows (screen.rows()): the last row that starts at column 0 with
// its "❯ " (a past prompt in the transcript does too, but sits above it; a menu's "❯" is indented). { typed, ghost }:
// what is typed in it, and the dim text of a prompt suggestion in it ("/ship" after a turn that told the user to
// type /ship): that is Claude Code's guess, not a line, and Enter on an empty box sends nothing of it. Null when no
// input box shows (a dialog, or the program still drawing).
export function composerOf(rows) {
  for (let i = (rows?.length ?? 0) - 1; i >= 0; i--) {
    const runs = rows[i];
    if (!runs.length || !/^❯(\s|$)/.test(runs[0][0])) continue;
    let typed = '', ghost = '';
    runs.forEach(([text, , , flags = 0], k) => {
      const t = k === 0 ? text.replace(/^❯\s?/, '') : text;
      if (flags & DIM) ghost += t; else typed += t;
    });
    return { typed: typed.trim(), ghost: ghost.trim() };
  }
  return null;
}

// ----- A dialog on the screen: Claude Code asking something that keys answer, not words (a permission prompt,
// the trust or bypass-permissions warning, the auto-compact offer, a usage-limit menu, login). Ported from
// Agent 007's lib/helpers.js MESSAGE_PATTERNS / detectState MESSAGE, where a dialog is the state no message is
// ever delivered into. Agent 007 reads stripped pty text, where Claude Code's cursor-positioned words run
// together, hence its \s* between words; here the headless terminal lays them out with their spaces, and the
// \s* stays harmless. Each pattern is phrase-shaped, never a bare word, since the scrollback is full of prose.
export const DIALOG_PATTERNS = [
  // Agent 007's, as learned there (Claude Code 2.1.273, Codex, Gemini CLI, aider)
  /Do\s*you\s*want\s*to\s*(proceed|allow|make|run|create|fetch)/i,
  /\(y\/n\)/i,
  /\[Y\/n\]/i,
  /Allow [^\n]{1,200} to (read|edit|write|execute)/i,
  /Press\s*Enter\s*to\s*continue/i,
  /\bWould you like to (run|make|grant|send)\b/i,
  /\bApprove app tool call\?/i,
  /\bApply Changes\?/i,
  /\bEnable full access\?/i,
  /\bUpdate Model Permissions\b/,
  /\bYes, (proceed|just this once|continue anyway|grant)\b/i,
  /\bNo, (continue without (running|permissions|these permissions)|and block this host)\b/i,
  /\bYes,\s*and\s*(don['’]t|do\s*not)\s*ask\s*again/i,
  /\bNo,\s*and\s*tell\s*(Codex|Claude)\s*what\s*to\s*do/i,
  /\bYes,\s*and\s*(always\s*allow|switch\s*to)/i,
  /Esc\s*to\s*cancel\s*·\s*Tab\s*to\s*amend/i,
  /\b(Allow for this session|Always allow|Allow and don['’]t ask)\b/i,
  /\bAllow execution\?/i,
  /\bYes, allow (once|always)\b/i,
  /\(Y\)es\/\(N\)o/i,
  /Yes,?\s*I\s*trust\s*this\s*folder/i,
  /\bTrust\s*and\s*continue\b/i,
  /\bHooks\s*need\s*review\b/i,
  /Press\s*enter\s*to\s*confirm\s*or\s*esc/i,
  /Press\s*t\s*to\s*trust\s*all/i,
  /Enter\s*to\s*(?:confirm|select)\b[^\n]{0,120}Esc\s*to\s*cancel/i,
  // Claude Code 2.1.325's own, by its wording (the strings in its binary)
  /We recommend compacting earlier/i,                   // the auto-compact offer (Vega's 11/15 stop)
  /Want to autocompact at\b/i,
  /enter confirm\s*·\s*esc not now/i,
  /Quick safety check: is this a project you created/i, // the trust dialog
  /Bypass Permissions mode/,                            // its warning: "Yes, I accept" / "No, exit"
  /\bYes,\s*I\s*accept\b/,
  /Select login method:/i,
  /Stop and wait for limit to reset/i,                  // /rate-limit-options, the usage-limit menu
  /Usage limit reached/i,
  /Your Claude Code trial has ended/i,
  /What do you want to do\?/,
];

const RULE = /^[\s─━═╌┄╭╮╰╯┌┐└┘├┤│▔▁-]*$/;   // a box's edge or a rule: where a dialog's frame is
// The selected option, as Claude Code (❯) and Codex (›) mark it. Never ">": that is the transcript's echo of a past
// user turn, whose wrapped lines sit at the same column as options would (11/16: a [Job board] notice quoting a
// worker's "Do you want to proceed?" read as Vega stuck on five options made of the notice's lines).
const MARKER = /^(\s*)([❯›▸➤])\s?(\s*)(\S.*)$/;
// A dialog's footer, as Claude Code and Codex word it: one of these, or options numbered 1. 2. … in order, is what
// tells a dialog's list from a past prompt in the history (its wrapped lines) or a reply's indented text
const FOOTER = /Esc\s*to\s*(cancel|exit|go\s*back)|esc\s*not\s*now|Enter\s*to\s*(confirm|select|continue)|enter\s*confirm|Press\s*enter/i;
const NUMBERED = /^(\d+)[.)]\s+\S/;
const unbox = l => l.replace(/^\s*│/, ' ').replace(/│\s*$/, '').replace(/\s+$/, '');
const indentOf = l => l.length - l.trimStart().length;
const UP = '\x1b[A', DOWN = '\x1b[B', ENTER = '\r';

// The dialog on screen, from what the screen shows now (screen.viewport(), never the scrollback): { question, options: [{ label, keys }],
// selected, footer, id } or null. An option's keys move the selection to it, one arrow at a time, then Enter
// (Claude Code's own trust and bypass dialogs hide their numbers, so a digit isn't an answer everywhere).
// It takes three things: options, two or more in a list with one marked as selected (❯ or ›, never the history's
// ">"); that list numbered 1. 2. … in order or followed by a dialog's footer (Esc to cancel, enter confirm …); and
// one of DIALOG_PATTERNS in the dialog's text. The composer's "❯ " is a list of one; a past prompt in the history is too.
export function detectDialog(lines) {
  const rows = (lines || []).slice(-ROWS).map(unbox);
  for (let s = rows.length - 1; s >= 0; s--) {
    const m = rows[s].match(MARKER);
    if (!m) continue;
    const col = m[1].length + m[2].length + 1 + m[3].length; // where the selected label starts
    const isOption = l => l.trim() && !RULE.test(l) && indentOf(l) === col;
    let top = s, bottom = s;
    // Up and down from the selected one: options at its label's column, a deeper line a description under one
    for (let i = s - 1; i >= 0 && rows[i].trim() && !RULE.test(rows[i]) && indentOf(rows[i]) >= col; i--) if (isOption(rows[i])) top = i;
    for (let i = s + 1; i < rows.length && rows[i].trim() && !RULE.test(rows[i]) && indentOf(rows[i]) >= col; i++) if (isOption(rows[i])) bottom = i;
    const optionRows = [];
    for (let i = top; i <= bottom; i++) if (i === s || isOption(rows[i])) optionRows.push(i);
    if (optionRows.length < 2) continue;
    const raw = optionRows.map(i => (i === s ? m[4] : rows[i].trim()));
    const numbered = raw.every((l, k) => Number(l.match(NUMBERED)?.[1]) === k + 1);
    // A size picker's ‹ value › markers (Claude Code's "Autocompact at ‹ 400k › tokens") read as just the value
    const labels = raw.map(l => l.replace(/^\d+[.)]\s+/, '').replace(/‹\s*([^›]*?)\s*›/g, '$1').replace(/\s+/g, ' ').trim());
    // The question: the lines above the list, up to the frame (a rule or box edge) or a gap of two blank lines
    const above = [];
    for (let i = top - 1, blanks = 0; i >= 0 && above.length < 12; i--) {
      if (RULE.test(rows[i]) && rows[i].trim()) break;
      if (!rows[i].trim()) { if (++blanks >= 2) break; above.unshift(''); continue; }
      blanks = 0;
      above.unshift(rows[i].trim());
    }
    const below = [];
    for (let i = bottom + 1; i < rows.length && below.length < 3; i++) {
      if (RULE.test(rows[i]) && rows[i].trim()) break;
      if (rows[i].trim() && indentOf(rows[i]) < col + 4) below.push(rows[i].trim()); // a description under the last option is not the footer
    }
    const question = above.join('\n').replace(/^\n+|\n+$/g, '').replace(/\n{2,}/g, '\n\n');
    const footer = below.join(' · ');
    const text = [question, ...labels, footer].join('\n');
    if (!numbered && !FOOTER.test(footer)) continue;
    if (!DIALOG_PATTERNS.some(p => p.test(text))) continue;
    const selected = optionRows.indexOf(s);
    const options = labels.map((label, k) => ({ label, keys: [...Array(Math.abs(k - selected)).fill(k > selected ? DOWN : UP), ENTER] }));
    return { question, options, selected, footer, id: `${question}\n${labels.join('\n')}` };
  }
  return null;
}
