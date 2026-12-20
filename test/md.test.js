// Vega's markdown (public/md.js): the subset it renders, and that nothing it writes becomes markup
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, plain, pieces, join, render } from '../public/md.js';

// A stand-in document: dom() only creates elements and text nodes and appends them. html() prints what it built, text escaped
const node = tag => ({ tag, kids: [], append(...ns) { for (const n of ns) n.frag ? this.kids.push(...n.kids) : this.kids.push(n); } });
const doc = { createDocumentFragment: () => Object.assign(node(), { frag: true }), createElement: node, createTextNode: text => ({ text }) };
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attrs = n => ['href', 'target', 'rel', 'start'].filter(a => n[a]).map(a => ` ${a}="${n[a]}"`).join('');
const html = n => n.text !== undefined ? esc(n.text) : n.frag ? n.kids.map(html).join('') : `<${n.tag}${attrs(n)}>${n.kids.map(html).join('')}${n.tag === 'br' ? '' : `</${n.tag}>`}`;
const md = text => html(render(text, doc));

test('the first-run escalation list: a paragraph, then a list', () => {
  assert.equal(md('I\'ll ask before anything that:\n- spends money;\n- needs access;\n- is a real fork.'),
    '<p>I\'ll ask before anything that:</p><ul><li>spends money;</li><li>needs access;</li><li>is a real fork.</li></ul>');
});

test('paragraphs, line breaks, ordered lists and * items', () => {
  assert.equal(md('One.\nTwo.\n\nThree.'), '<p>One.<br>Two.</p><p>Three.</p>');
  assert.equal(md('1. first\n2. second'), '<ol><li>first</li><li>second</li></ol>');
  assert.equal(md('3) third\n4) fourth'), '<ol start="3"><li>third</li><li>fourth</li></ol>');
  assert.equal(md('* a\n\n* b\n  more of b'), '<ul><li>a</li><li>b<br>more of b</li></ul>', 'a blank line between items is one list');
});

test('bold, italic, code and links', () => {
  assert.equal(md('**yes** and *maybe* and `npm test`'), '<p><strong>yes</strong> and <em>maybe</em> and <code>npm test</code></p>');
  assert.equal(md('See [the PR](https://github.com/o/r/pull/1).'), '<p>See <a href="https://github.com/o/r/pull/1" target="_blank" rel="noopener noreferrer">the PR</a>.</p>');
  assert.equal(md('2 * 3 * 4 and snake_case_name'), '<p>2 * 3 * 4 and snake_case_name</p>', 'a lone * is a star');
  assert.equal(md('`**not bold**`'), '<p><code>**not bold**</code></p>');
});

test('nothing Billion writes becomes markup', () => {
  assert.equal(md('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(md('**<script>alert(1)</script>**'), '<p><strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong></p>');
  for (const href of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,<b>x</b>', '//evil.example', '/backpack'])
    assert.equal(md(`[go](${href})`), `<p>[go](${esc(href)})</p>`, `${href} stays text`);
  assert.equal(md('[<b>x</b>](https://a.example)'), '<p><a href="https://a.example" target="_blank" rel="noopener noreferrer">&lt;b&gt;x&lt;/b&gt;</a></p>');
  assert.equal(md('#Not a heading'), '<p>#Not a heading</p>', 'a heading needs its space');
  assert.equal(md('# <b>x</b>'), '<h4>&lt;b&gt;x&lt;/b&gt;</h4>', 'a heading\'s words are text');
  assert.equal(md('![chart](/Users/someone/chart.png)'), '<p>![chart](/Users/someone/chart.png)</p>', 'an image is never loaded');
});

// Value: protects=Claude Code's closing text (the reply since 11/22) reads cleanly in the box and the Log; fails_when=headings, code blocks, quotes or rules show their raw marks, a code block is split at its blank line, or a page that breaks inside one stops being code; seam=md.js render, plain and pieces
test('what Claude Code writes at a turn\'s end: headings, code blocks, quotes and rules', () => {
  assert.equal(md('## Summary\n\nFixed it.'), '<h4>Summary</h4><p>Fixed it.</p>');
  assert.equal(md('### Done ###'), '<h4>Done</h4>');
  assert.equal(md('Run:\n\n```sh\nnpm test\n\nnpm start <x>\n```\n\nThen go.'), '<p>Run:</p><pre><code>npm test<br><br>npm start &lt;x&gt;</code></pre><p>Then go.</p>');
  assert.equal(md('```\n**not bold** # not a heading\n```'), '<pre><code>**not bold** # not a heading</code></pre>');
  assert.equal(md('```\nunclosed\n\nstill code'), '<pre><code>unclosed<br><br>still code</code></pre>');
  assert.equal(md('> one\n> **two**'), '<blockquote>one<br><strong>two</strong></blockquote>');
  assert.equal(md('a\n\n---\n\nb'), '<p>a</p><hr></hr><p>b</p>');
  assert.equal(md('* * *'), '<hr></hr>', 'a rule, not an item');
  assert.equal(md('## Plan\n- one\n- two'), '<h4>Plan</h4><ul><li>one</li><li>two</li></ul>');
  assert.equal(plain('## Summary\n\n---\n\n```\nx = 1\n```'), 'Summary\n\nx = 1');
  const text = '## Summary\n\nOne. Two.\n\n```\na\n\nb\n```\n\n> q';
  const ps = pieces(text);
  assert.deepEqual(ps.map(p => p.text), ['## Summary', 'One. ', 'Two.', '```\na', '', 'b\n```', '> q'], 'a code block breaks between its lines (11/22)');
  assert.equal(join(ps), text);
  assert.equal(md(join(ps.slice(0, 4))), '<h4>Summary</h4><p>One. Two.</p><pre><code>a</code></pre>', 'a page that ends inside the block is still code');
  assert.equal(md(join(ps.slice(5))), '<pre><code>b</code></pre><blockquote>q</blockquote>', 'one that starts inside it opens it again');
});

// Value: protects=a table taller than Vega's box can be read page by page, every row once, its column names on every page (11/22: the box cut
//   the table off and Enter skipped its last rows); fails_when=a table is one piece again, a continued page has no header row, a row is lost or
//   doubled, or read aloud says the header row again on the page that continues it; seam=md.js pieces and join
test('a table pages between its rows, its header row again on each page that continues it', () => {
  const rows = Array.from({ length: 5 }, (_, i) => `| r${i} | v${i} |`);
  const text = `Here.\n\n| Photo | Trip |\n|---|---|\n${rows.join('\n')}\n\nAfter.`;
  const ps = pieces(text);
  assert.equal(join(ps), text, 'the pieces join back to the message');
  assert.equal(ps.filter(p => /\| r\d \|/.test(p.text)).length, 5, 'a piece per row');
  const pageOf = (a, b) => parse(join(ps.slice(a, b)));
  const tbody = t => t.kids[1].kids.map(tr => tr.kids[0].kids[0]);
  const first = pageOf(0, 3), next = pageOf(3, 6), last = pageOf(6);
  assert.deepEqual(first.map(b => b.tag), ['p', 'table']);
  assert.deepEqual(tbody(first[1]), ['r0', 'r1']);
  assert.deepEqual(next.map(b => b.tag), ['table'], 'a page that starts mid-table is a table');
  assert.deepEqual(next[0].kids[0].kids[0].kids.map(th => th.kids[0]), ['Photo', 'Trip'], 'with the header row again');
  assert.deepEqual(tbody(next[0]), ['r2', 'r3', 'r4']);
  assert.deepEqual(last.map(b => b.tag), ['p']);
  assert.equal(join(ps.slice(3, 6), { spoken: true }), rows.slice(2).join('\n'), 'read aloud, the header row isn\'t said again');
  assert.equal(join(ps.slice(0, 3), { spoken: true }), join(ps.slice(0, 3)), 'the first page is read as it shows');
});

test('pipe tables stay tables', () => {
  assert.equal(md('| a | b |\n|---|---|\n| x | **y** |'), '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><th>x</th><td><strong>y</strong></td></tr></tbody></table>');
});

// Value: protects=line breaks in table cells; fails_when=<br> shows as text, or other tags or a <br> in code become markup
test('<br> is a line break, in a table cell and elsewhere; in code it is text, and no other tag is markup', () => {
  assert.equal(md('| a | b |\n|---|---|\n| x | **10 AM:** go<br>**2 PM:** back <br/> home |'), '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><th>x</th><td><strong>10 AM:</strong> go<br><strong>2 PM:</strong> back<br>home</td></tr></tbody></table>');
  assert.equal(md('one<BR />two **a<br>b**'), '<p>one<br>two <strong>a<br>b</strong></p>');
  assert.equal(md('`<br>` <b>x</b> <br onclick=x>'), '<p><code>&lt;br&gt;</code> &lt;b&gt;x&lt;/b&gt; &lt;br onclick=x&gt;</p>');
  assert.equal(plain('go<br>back'), 'go\nback', 'read aloud, the tag is not said');
});

test('read aloud: the words without the symbols', () => {
  assert.equal(plain('Ask **before**:\n- spends `money`;\n- [a link](https://a.example).'), 'Ask before:\n\nspends money;\na link.');
});

test('pages break between sentences and whole list items, and join back to the same message', () => {
  const text = 'One. Two? Three!\n\nAsk before:\n- spends money. Always;\n- needs access\n\n| a | b |\n| c | d |';
  const ps = pieces(text);
  assert.deepEqual(ps.map(p => p.text), ['One. ', 'Two? ', 'Three!', 'Ask before:', '- spends money. Always;', '- needs access', '| a | b |\n| c | d |']);
  assert.equal(join(ps), text);
  assert.deepEqual(parse(join(ps.slice(4))).map(b => b.tag), ['ul', 'table'], 'a page that starts mid-list is still a list');
});

test('bare http(s) URLs are links, like markdown ones', () => {
  const a = u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`;
  assert.equal(md('See https://news.ycombinator.com/item?id=50526152 — now'), `<p>See ${a('https://news.ycombinator.com/item?id=50526152')} — now</p>`);
  assert.equal(md('Read https://a.com/x.'), `<p>Read ${a('https://a.com/x')}.</p>`);
  assert.equal(md('(see https://a.com/x), or https://b.com/y?!'), `<p>(see ${a('https://a.com/x')}), or ${a('https://b.com/y')}?!</p>`);
  assert.equal(md('https://en.wikipedia.org/wiki/Foo_(bar)'), `<p>${a('https://en.wikipedia.org/wiki/Foo_(bar)')}</p>`, 'a balanced paren stays in');
  assert.equal(md('- https://a.com/1\n- **https://b.com/2**'), `<ul><li>${a('https://a.com/1')}</li><li><strong>${a('https://b.com/2')}</strong></li></ul>`);
});

test('a URL already in a markdown link or in code is not linked twice', () => {
  assert.equal(md('[the PR](https://github.com/o/r/pull/1)'), '<p><a href="https://github.com/o/r/pull/1" target="_blank" rel="noopener noreferrer">the PR</a></p>');
  assert.equal(md('[https://a.com](https://a.com)'), '<p><a href="https://a.com" target="_blank" rel="noopener noreferrer">https://a.com</a></p>', 'no link inside a link');
  assert.equal(md('`https://a.com/x`'), '<p><code>https://a.com/x</code></p>');
});

test('only http and https are linked, and everything is escaped', () => {
  assert.equal(md('javascript:alert(1) and ftp://a.com/x and https://'), '<p>javascript:alert(1) and ftp://a.com/x and https://</p>');
  assert.equal(md('<img src=x onerror=alert(1)> https://a.com/"><script>'), '<p>&lt;img src=x onerror=alert(1)&gt; <a href="https://a.com/" target="_blank" rel="noopener noreferrer">https://a.com/</a>"&gt;&lt;script&gt;</p>');
});
