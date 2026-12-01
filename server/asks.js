// Claude Code's own word that an agent is waiting on a question: its Notification hook (Vega's, server/vega-hook.js,
// and each worker's, server/worker-hook.js). The screen (server/screen.js detectDialog) still reads every dialog it
// can, with buttons that press its keys; this is the signal that holds when the screen's patterns miss one (a new
// Claude Code wording), so Vega's status and a worker's card say it is waiting even then. Answered in the terminal.
//
// A notice comes when Claude Code shows the question and never says when it goes, so a waiting ends on what does show
// it is over: the agent working again ("esc to interrupt" back on its screen after a look without it: the footer of the
// turn that asked can still be there when the notice lands), a dialog the screen read leaving it (for longer than a
// repaint: the caller debounces), a turn event (Stop, and Vega's UserPromptSubmit), or a later notice that it is idle
// or the question done.

// Claude Code 2.1.333's notification_type values (its hooks reference lists them) that Star Quest acts on
export const ASK_TYPES = ['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog']; // a question on screen
export const SETTLE_TYPES = ['idle_prompt', 'elicitation_complete', 'elicitation_response']; // at its prompt, or the question done
export const QUIET_TYPES = ['auth_success']; // nothing to show
const WORDS = {
  permission_prompt: 'Claude Code needs permission to go on.',
  elicitation_dialog: 'One of its tools is asking a question.',
  elicitation_url_dialog: 'One of its tools wants a web page opened.',
};

// Claude Code mid-turn, a long tool call included: "esc to interrupt" on the footer under the input box. While a
// dialog shows, that footer is gone.
export const working = view => (view || []).slice(-12).some(l => /esc to interrupt/i.test(l));

// One agent's waiting. who: its name, for the log. log: { warn }, told each notification type it doesn't handle, once.
const LOGGED = new Set(); // across agents: one line per unknown type for the server's life
export function createWaiting({ who = 'An agent', log = console, now = Date.now, logged = LOGGED } = {}) {
  let w = null, n = 0;
  const waiting = {
    // { n, type, message, since, sawDialog, sawIdle } or null
    get current() { return w; },
    // A Notification hook's payload. Returns whether the waiting changed.
    notify(p = {}) {
      const type = String(p.notification_type ?? '');
      if (ASK_TYPES.includes(type)) {
        const message = String(p.message ?? '').trim() || WORDS[type];
        if (w?.type === type && w.message === message) return false;
        w = { n: ++n, type, message, since: now(), sawDialog: false, sawIdle: false };
        return true;
      }
      if (SETTLE_TYPES.includes(type)) return waiting.clear();
      if (!QUIET_TYPES.includes(type) && !logged.has(type)) {
        logged.add(type);
        log.warn(`${who}'s Claude Code sent a notification Star Quest doesn't handle (type ${JSON.stringify(type.slice(0, 64))}); ignored.`);
      }
      return false;
    },
    clear() { const had = !!w; w = null; return had; },
    // The screen again (its viewport) and whether a dialog the screen read is on it: over once it is working again
    // (after a look that it wasn't), or once a dialog it showed has gone. Returns whether the waiting changed.
    look(view, dialog) {
      if (!w) return false;
      if (dialog) { w.sawDialog = true; return false; }
      if (!working(view)) { w.sawIdle = true; return w.sawDialog ? waiting.clear() : false; }
      return w.sawIdle || w.sawDialog ? waiting.clear() : false;
    },
    // As the card and Home show a dialog: no options, it is answered in the terminal
    get dialog() {
      return w && { id: `notice:${w.n}`, kind: 'notice', question: w.message, options: [], footer: 'Answer it in the terminal.', since: w.since };
    },
  };
  return waiting;
}
