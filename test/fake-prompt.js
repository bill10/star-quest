// Claude Code's input box, drawn the way 2.1.330 draws it, for the tests and screenshots of a terminal's cursor:
// a rule, "❯ " and what is typed, a rule, a footer. Like Claude Code it draws no cursor of its own: each repaint hides
// the terminal's cursor (CSI ?25l), redraws, parks it at the typing point and shows it again (CSI ?25h), so the
// terminal draws it there. Printable keys insert at the cursor, Left and Right move it, Backspace deletes.
// Run in an agent's pty in place of Claude Code (startServer's billion.command, see fakePrompt()); no Claude usage.
const W = 120, rule = '─'.repeat(W);
let text = '', at = 0;
process.stdin.setRawMode?.(true);
const box = `${rule}\r\n❯ \r\n${rule}\r\n  \x1b[2m? for shortcuts\x1b[22m\r\n\x1b[3A`; // and up to the ❯ row, where the cursor stays
// Hide, redraw the ❯ row, park at the typing point (via the footer, as Claude Code goes), show
const draw = () => process.stdout.write(`\x1b[?25l\r\x1b[2C${text}\x1b[K\x1b[2B\r\x1b[2A\x1b[${3 + at}G\x1b[?25h`);
process.stdout.write(`\x1b[1mFake Claude Code\x1b[22m, its input box below\r\n\r\n${box}`);
draw();
process.stdin.on('data', d => {
  const s = d.toString();
  if (s === '\x1b[D') at = Math.max(0, at - 1);
  else if (s === '\x1b[C') at = Math.min(text.length, at + 1);
  else if (s === '\x7f') { if (at) { text = text.slice(0, at - 1) + text.slice(at); at--; } }
  else if (s === '\r') { process.stdout.write(`\x1b[?25l\x1b[1A\r\x1b[J> ${text}\r\n\r\n${box}`); text = ''; at = 0; }
  else if (/^[^\x00-\x1f\x7f]+$/.test(s)) { text = text.slice(0, at) + s + text.slice(at); at += s.length; }
  else return;
  draw();
});
