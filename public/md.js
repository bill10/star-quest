// Vega's words, a small safe markdown subset: paragraphs and line breaks, "- " / "* " / "1." lists,
// **bold**, *italic*, `code`, [links](https://…), bare http(s):// URLs and pipe tables, and what Claude Code writes at a
// turn's end (its closing text is the reply since 11/22): # headings (all one size, a bold line), ``` code blocks (kept
// whole, blank lines and all), > quotes and --- rules. parse() makes a tree of plain objects; dom() builds it with
// createElement and text nodes, so nothing Vega writes ever reaches innerHTML.
// <br> is a line break (a table's cell has no other). Anything else (other raw HTML, a javascript: link, an image) stays as the literal text it was.

const ITEM = /^\s*(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
const ROW = /^\s*\|.*\|\s*$/;
const HEAD = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const FENCE = /^\s{0,3}(```+|~~~+)/;
// The text in runs: a fenced code block whole ({ code }), the rest as it was ({ text }). An unclosed fence runs to the end
function runs(text) {
  const out = [], lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let buf = [];
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(FENCE);
    if (!f) { buf.push(lines[i]); continue; }
    if (buf.length) { out.push({ text: buf.join('\n') }); buf = []; }
    const code = [];
    for (i++; i < lines.length && !(lines[i].trim().startsWith(f[1][0].repeat(3)) && lines[i].trim().replace(/[`~]/g, '') === ''); i++) code.push(lines[i]);
    out.push({ code: code.join('\n') });
  }
  if (buf.length) out.push({ text: buf.join('\n') });
  return out;
}
const INLINE = /`([^`\n]+)`|\*\*(?=\S)(.+?)\*\*|\*(?=[^*\s])([^*\n]*?[^*\s])\*|\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)|(https?:\/\/[^\s<>"“”]+)|[ \t]*(<br\s*\/?>)[ \t]*/gi;
// A bare URL ends before punctuation that is the sentence's, and before a ")" or "]" that has no opener in the URL
function trimUrl(u) {
  for (;;) {
    const c = u.at(-1), count = ch => u.split(ch).length - 1;
    if (/[.,;:!?'’]/.test(c) || (c === ')' && count(')') > count('(')) || (c === ']' && count(']') > count('['))) u = u.slice(0, -1);
    else return u;
  }
}

// A line's text: strings and { tag, kids, href? }
export function inline(s, inLink = false) {
  const out = [];
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    const [all, code, bold, em, label, href, bare, br] = m;
    if (m.index > last) out.push(s.slice(last, m.index));
    if (bare) {
      const url = trimUrl(bare);
      if (inLink || url.length <= 8) { out.push(all); last = m.index + all.length; continue; } // inside a link's label, or only a scheme: text
      out.push({ tag: 'a', href: url, kids: [url] });
      last = m.index + url.length; // what was trimmed off is read again as text
      continue;
    }
    last = m.index + all.length;
    if (br) out.push('\n'); // the one way to break a line in a table's cell
    else if (code) out.push({ tag: 'code', kids: [code] });
    else if (bold) out.push({ tag: 'strong', kids: inline(bold, inLink) });
    else if (em) out.push({ tag: 'em', kids: inline(em, inLink) });
    else if (/^https?:\/\//i.test(href)) out.push({ tag: 'a', href, kids: inline(label, true) });
    else out.push(all); // not http(s): inert text
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

const cells = l => l.trim().slice(1, -1).split('|').map(c => ({ tag: 'td', kids: inline(c.trim()) }));
const th = c => ({ ...c, tag: 'th' });

// The blocks: { tag: 'p' | 'ul' | 'ol' | 'table' | 'h4' | 'pre' | 'hr' | 'blockquote', kids, start? }. A "\n" in a paragraph is a line break
export function parse(text) {
  const blocks = [];
  for (const run of runs(text)) {
    if (run.code !== undefined) { blocks.push({ tag: 'pre', kids: [{ tag: 'code', kids: [run.code.replace(/\n+$/, '')] }] }); continue; }
    parseText(run.text, blocks);
  }
  return blocks.map(b => b.lines ? { tag: b.tag, kids: inline(b.lines.join('\n')) }
    : b.items ? { tag: b.tag, ...(b.start ? { start: b.start } : {}), kids: b.items.map(i => ({ tag: 'li', kids: inline(i) })) }
      : b);
}
function parseText(text, blocks) {
  for (const chunk of text.split(/\n[ \t]*\n/)) {
    const lines = chunk.split('\n').filter(l => l.trim());
    if (lines.length > 1 && lines.every(l => ROW.test(l))) {
      const [head, ...body] = lines.filter(l => !/^[\s|:-]+$/.test(l)).map(cells);
      if (head) blocks.push({ tag: 'table', kids: [{ tag: 'thead', kids: [{ tag: 'tr', kids: head.map(th) }] }, { tag: 'tbody', kids: body.map(r => ({ tag: 'tr', kids: [th(r[0]), ...r.slice(1)] })) }] });
      continue;
    }
    let block = blocks.at(-1)?.items ? blocks.at(-1) : null; // a list carries on across a blank line
    for (const l of lines) {
      const m = l.match(ITEM), tag = m?.[1] ? 'ol' : 'ul';
      const h = !m && l.match(HEAD), q = !h && l.match(QUOTE);
      if (RULE.test(l)) { blocks.push(block = { tag: 'hr', kids: [] }); continue; }
      if (h) { blocks.push(block = { tag: 'h4', lines: [h[1]] }); block = null; continue; }
      if (q) {
        if (block?.tag === 'blockquote') block.lines.push(q[1].trim()); else blocks.push(block = { tag: 'blockquote', lines: [q[1].trim()] });
        continue;
      }
      if (m) {
        if (block?.tag !== tag) blocks.push(block = { tag, items: [], ...(m[1] && +m[1] !== 1 ? { start: +m[1] } : {}) });
        block.items.push(m[2]);
      } else if (block?.items && /^\s/.test(l)) block.items[block.items.length - 1] += `\n${l.trim()}`; // an indented line goes on with its item
      else if (block?.tag === 'p') block.lines.push(l.trim());
      else blocks.push(block = { tag: 'p', lines: [l.trim()] });
    }
  }
}

// The words alone, for reading aloud: no markdown symbols, a line per item
const flat = n => typeof n === 'string' ? n : n.kids.map(flat).join(n.tag === 'tr' ? ', ' : /^(ul|ol|table|thead|tbody)$/.test(n.tag) ? '\n' : '');
export const plain = text => parse(text).filter(b => b.tag !== 'hr').map(flat).join('\n\n');

// Where a page may break, as source text: between sentences of a paragraph, between list items, between a table's rows and a code block's lines.
// Each piece carries what joined it to the one before ('' in a sentence, '\n' between lines, '\n\n' between blocks), so join() gives a page's markdown back.
// ponytail: a sentence break inside **bold** or a link leaves its symbols showing on that page; pages fit whole sentences first, so it's rare
// A table's later rows and a code block's later lines carry a head: the header row (and its |---| line), or the opening fence. A page that starts
// with one gets its head first, so a table continued on the next page has its column names again, and code stays code (11/22: a table taller
// than the box was one piece, and the box cut it off). A code block's last line carries the closing fence; a page that ends inside the block
// is closed by runs(), which takes an unclosed fence to the end. A heading, a rule or a quoted line is a whole line.
export function pieces(text) {
  const out = [];
  for (const run of runs(String(text ?? '').trim())) {
    if (run.code !== undefined) { codePieces(run.code.replace(/\n+$/, ''), out); continue; }
    textPieces(run.text, out);
  }
  return out;
}
function textPieces(text, out) {
  for (const chunk of text.split(/\n[ \t]*\n/)) {
    const lines = chunk.split('\n').filter(l => l.trim());
    if (!lines.length) continue;
    if (lines.every(l => ROW.test(l))) { tablePieces(lines, out); continue; }
    lines.forEach((l, i) => {
      const sep = i ? '\n' : '\n\n';
      if (ITEM.test(l) || (i && /^\s/.test(l)) || HEAD.test(l) || RULE.test(l) || QUOTE.test(l)) out.push({ sep, text: l }); // an item, or its indented next line, a heading, a rule or a quote: whole
      else l.split(/(?<=[.?!][”’")\]]*\s+)/).forEach((s, j) => out.push({ sep: j ? '' : sep, text: s }));
    });
  }
}
const SEP_ROW = /^[\s|:-]+$/;
// The header row and the |---| lines up to the first body row are the head; each body row is a piece
function tablePieces(lines, out) {
  let n = lines.findIndex(l => !SEP_ROW.test(l)) + 1;
  while (n && n < lines.length && SEP_ROW.test(lines[n])) n++;
  const head = lines.slice(0, n).join('\n'), body = lines.slice(n);
  if (!n || !body.length) { out.push({ sep: '\n\n', text: lines.join('\n') }); return; }
  body.forEach((row, i) => out.push(i ? { sep: '\n', text: row, head, row: true } : { sep: '\n\n', text: `${head}\n${row}`, whole: true }));
}
function codePieces(code, out) {
  const lines = code.split('\n'), fence = '```';
  if (lines.length < 2) { out.push({ sep: '\n\n', text: `${fence}\n${code}\n${fence}` }); return; }
  lines.forEach((l, i) => out.push({
    sep: i ? '\n' : '\n\n',
    text: (i ? '' : `${fence}\n`) + l + (i === lines.length - 1 ? `\n${fence}` : ''),
    ...(i ? { head: fence } : { whole: true }),
  }));
}
// A page's markdown. spoken: for reading aloud, where a table's header row isn't said again on the page that continues it
export const join = (ps, { spoken = false } = {}) => ps.map((p, i) => (i ? p.sep : p.head && !(spoken && p.row) ? `${p.head}\n` : '') + p.text).join('').trim();

// The tree as DOM nodes
export function dom(nodes, doc = document) {
  const frag = doc.createDocumentFragment();
  for (const n of nodes) {
    if (typeof n === 'string') n.split('\n').forEach((t, i) => { if (i) frag.append(doc.createElement('br')); if (t) frag.append(doc.createTextNode(t)); });
    else {
      const el = doc.createElement(n.tag);
      if (n.href) { el.href = n.href; el.target = '_blank'; el.rel = 'noopener noreferrer'; }
      if (n.start) el.start = n.start;
      el.append(dom(n.kids, doc));
      frag.append(el);
    }
  }
  return frag;
}
export const render = (text, doc) => dom(parse(text), doc);
