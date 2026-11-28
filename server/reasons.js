// What Vega is doing when Star Quest typed in the prompt that started its turn: a short line in the user's
// words (no ids, paths or prompt text) for Home's box until Vega's own set_status takes over
// (server/chat.js activity()). Agent 007 shows nothing here, so the wording is Star Quest's own.
export const REASON_CYCLE = 'Checking on the quests';
export const REASON_RESTART = 'Catching up after the restart';
export const REASON_SETUP = 'Getting set up';
export const REASON_BULLETIN = 'Checking the Bulletin';
export const REASON_ROUTINE = 'Running the daily routine';
export const REASON_MONEY = 'Looking at unusual charges';
export const REASON_OTHER = 'Working on something for you';

const TITLE_MAX = 40;
export function shortTitle(title) {
  const t = String(title ?? '').replace(/\s+/g, ' ').trim();
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX).trimEnd()}…` : t;
}
const worker = name => (name ? `${name}’s` : 'a worker’s');

// Vega's Daily routine: a schedule by that title (the charter's First run posts it), and each of its runs
export const isRoutineTitle = title => /^daily routine$/i.test(String(title ?? '').trim());
// A quest reached Review (card: { title, worker })
export function reviewReason(card) {
  if (isRoutineTitle(card?.title)) return REASON_ROUTINE;
  const t = shortTitle(card?.title);
  return `Reviewing ${worker(card?.worker)} work${t ? ` on “${t}”` : ''}`;
}
// A worker stopped, stalled or sits at a Claude Code question
export const stoppedReason = name => `Looking at why ${name || 'a worker'} stopped`;
