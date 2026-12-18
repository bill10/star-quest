// When Home tells the character what happened (public/theme-boot.js react; a theme with character.events), from what each
// render shows: { mode: Home's live line ('' at rest, 'status' while something of yours waits, 'notice', 'down', 'dialog'),
// job: the id of your message Vega is working on (null for none), busy: Vega is in any turn, its own too, last: the id of
// Vega's last message }, or null before the thread is here.
//   work      Vega starts on a message of yours: at the send when nothing was going on (the server's word takes a moment), else
//             (it was on its own work, or on your last message) when it gets to it. Not for a page opened mid-turn
//   replyEnd  nothing of yours waits any more and Vega has said something since it began. A reply a moment behind the end
//             counts (LATE_MS); a turn that ended with nothing said owes none, so a later line of Vega's own brings no smile
export const LATE_MS = 3000;
export function createCues(react, now = Date.now) {
  let mode = null, job = null, busy = false, early = false, owes = null; // owes: { last, until }
  return s => {
    if (!s || s.mode === 'notice' || s.mode === 'down') { mode = null; return; }
    const began = s.mode === 'status' && mode === '', fresh = began && !s.job && !busy, next = !!s.job && s.job !== job;
    const work = mode !== null && (fresh || (next && !early));
    if (began || (s.mode && !owes)) owes = { last: s.last, until: Infinity };
    else if (!s.mode && owes?.until === Infinity) owes.until = now() + LATE_MS;
    early = fresh || (early && !next && !!s.mode);
    ({ mode, busy } = s);
    job = s.job ?? (s.mode ? job : null);
    if (work) react('work');
    if (s.mode || !owes) return;
    const late = now() > owes.until, said = owes.last !== s.last;
    if (late || said) owes = null;
    if (said && !late) react('replyEnd');
  };
}
