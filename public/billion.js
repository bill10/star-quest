// The one adapter between Star Quest's pages and its server: the
// WebSocket API of server/index.js, the messages Agent 007's Vega tab uses.
// In: welcome, pong, chat-list, chat-message, chat-sent, chat-cancelled,
// billion-status, waiting-error, dialog-answered, billion-started, the Bulletin's bulletin-state and
// bulletin-started, the Quests' quests-state, Party's agent-screen, and the
// Backpack's backpack-state and keys-state, the Skills' skills-state, the Map's map-state, Settings' update-state,
// update-started and remote-state, and every page's theme-state and accent-state. Out: ping, chat-send (with files), chat-cancel, waiting-answer, waiting-dismiss, dialog-answer, billion-start, bulletin-done, bulletin-start,
// screen-open, screen-lines, screen-close, screen-input, backpack-remove, keys-read, skills-read, map-read, update-read,
// update-start, update-cancel, remote-read, theme-set, accent-set. view() turns what came
// in into what Home shows, bulletin() into what the Bulletin shows, quests()
// into what the Quests show, party() into Party's roster, backpack() into the
// Backpack, map() into the Map, version() into Settings' Version section.
// Runs in the browser and under node --test (test/home.test.js, over the ws package).

// The theme and the accent (Settings → Theme and Accent, server/theme.js, docs/themes.md) are drawn by public/theme-boot.js,
// which GET /theme.js loads in every page's <head> as window.starQuestTheme. theme-state brings a theme (its art, veil,
// character and placement), accent-state the accent ({ value, tokens }: config.json's choice, null for the theme's own,
// and its --c, --c-hi, --c-lo and --on-c); applyTheme and applyAccent hand them to it, so every open page follows at once.
// Markup made after the page loaded names Vega as billion.svg (billion.svg#work for a pose) and calls dressVegas().
const boot = () => (typeof window === 'undefined' ? null : window.starQuestTheme ?? null);
export const applyTheme = look => boot()?.setTheme(look);
export const applyAccent = accent => boot()?.setAccent(accent);
export const dressVegas = () => boot()?.refresh();

const socketURL = () => `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/`;

// A socket half-dead after the Mac sleeps or the Wi-Fi changes can stay open for minutes, and a send on it
// never hears back. The page pings every pingMs and gives up on a ping left unanswered (by anything at all) for
// deadMs; a send unanswered for sendMs gives up on the socket too. Either way the socket is dropped now, its sends
// come back { error, dropped }, and the reconnect runs. Ported from Agent 007's public/modules/ws.js:13-48.
export const PING_MS = 15 * 1000, DEAD_MS = 20 * 1000, SEND_MS = 20 * 1000;

export function connect({ open = () => new WebSocket(socketURL()), retryMs = 2000, pingMs = PING_MS, deadMs = DEAD_MS, sendMs = SEND_MS } = {}) {
  const state = { messages: [], status: {}, connected: null, error: '' }; // connected: null until the first open or close
  const listeners = new Set();
  const sending = new Map(); // nonce -> resolve, until chat-sent
  const cancelling = new Map(); // id -> resolve, until chat-cancelled
  let starting = null; // resolve, until bulletin-started
  let updating = null; // resolve, until update-started
  const SCREEN_PAGE = 120; // server/screen.js PAGE_LINES: rows of the open terminal, and how many more each scroll to its top asks for
  let screenLines = SCREEN_PAGE;
  let ws = null, boot = null, closed = false, retry = null;
  let pinger = null, lastHeard = 0, lastPing = 0;
  const emit = () => listeners.forEach(f => f(state));

  // A dead link: close() would wait out a closing handshake nobody answers, so its close runs now
  function drop(sock) {
    if (!sock || sock !== ws) return;
    const gone = sock.onclose;
    sock.onopen = sock.onmessage = sock.onclose = null;
    try { sock.terminate ? sock.terminate() : sock.close(); } catch {}
    gone?.();
  }

  function open_() {
    const sock = ws = open();
    ws.onopen = () => { state.connected = true; emit(); };
    ws.onmessage = e => { lastHeard = Date.now(); receive(JSON.parse(e.data)); };
    lastHeard = lastPing = 0;
    clearInterval(pinger);
    // Judged by the ping, not by silence: a background tab's timers may run once a minute
    pinger = setInterval(() => {
      const unanswered = lastPing > lastHeard;
      if (unanswered && Date.now() - lastPing > deadMs) drop(sock);
      else if (!unanswered && post({ type: 'ping' })) lastPing = Date.now();
    }, pingMs);
    ws.onclose = () => {
      clearInterval(pinger);
      if (ws === sock) ws = null;
      state.connected = false;
      for (const done of sending.values()) done({ error: 'Not sent: the connection dropped.', dropped: true });
      sending.clear();
      emit();
      for (const done of cancelling.values()) done({ error: 'Not withdrawn: the connection dropped.' });
      cancelling.clear();
      starting?.({ error: 'Not started: the connection dropped.' });
      starting = null;
      updating?.({ error: 'Not started: the connection dropped.' });
      updating = null;
      if (!closed) retry = setTimeout(open_, retryMs);
    };
  }

  function upsert(m) {
    const i = state.messages.findIndex(x => x.id === m.id);
    if (i >= 0 && state.messages[i].at === m.at) { state.messages[i] = m; return; }
    if (i >= 0) state.messages.splice(i, 1); // moved (a turn's tell_user line put ahead of its question): placed again by its time
    // In time order: a turn's reply comes in just ahead of a question its own turn asked (server/chat.js turnReply)
    const t = Date.parse(m.at), j = Number.isNaN(t) ? -1 : state.messages.findIndex(x => Date.parse(x.at) > t);
    if (j < 0) state.messages.push(m); else state.messages.splice(j, 0, m);
  }

  function receive(msg) {
    switch (msg.type) {
      case 'pong': return; // the dead-man timer's answer: lastHeard has it
      case 'welcome':
        // A new boot is new server code: the page reloads, as Agent 007's does.
        if (boot && msg.bootId !== boot && typeof location !== 'undefined') return location.reload();
        boot = msg.bootId;
        state.billionEnabled = msg.billionEnabled;
        state.billionModel = msg.billionModel ?? null;
        if (state.watching) post({ type: 'screen-open', agent: state.watching, lines: screenLines }); // a reconnect picks the terminal back up
        break;
      case 'chat-list': state.messages = Array.isArray(msg.messages) ? msg.messages : []; state.loaded = true; break;
      case 'chat-message': if (msg.message?.id) upsert(msg.message); break;
      case 'billion-status': state.status = msg; break;
      case 'chat-sent': sending.get(msg.nonce)?.(msg.error ? { error: msg.error } : { ok: true }); sending.delete(msg.nonce); return;
      case 'chat-cancelled': cancelling.get(msg.id)?.(msg.error ? { error: msg.error, delivered: !!msg.delivered } : { ok: true }); cancelling.delete(msg.id); return;
      case 'bulletin-state': state.bulletin = msg; break;
      case 'quests-state': state.quests = msg; break;
      case 'backpack-state': state.backpack = msg; break;
      case 'keys-state': state.keys = msg; break;
      case 'skills-state': state.skills = msg; break;
      case 'map-state': state.map = msg; break;
      case 'update-state': state.update = msg; break;
      case 'remote-state': state.remote = msg; break;
      case 'theme-state':
        // The theme (Settings → Theme, server/theme.js), changed on any device: every page follows at once
        if (typeof msg.theme !== 'string' || !msg.look?.poses) return;
        state.theme = msg.theme;
        state.look = msg.look;
        applyTheme(msg.look);
        break;
      case 'accent-state':
        // The UI's glowing colour (Settings → Accent), changed on any device: every page follows at once
        if (!msg.tokens?.c) return;
        state.accent = { value: msg.value ?? null, tokens: msg.tokens };
        applyAccent(state.accent);
        break;
      case 'update-started': updating?.(msg.error ? { error: msg.error, workers: msg.workers ?? 0 } : { ok: true, waiting: msg.waiting ?? 0 }); updating = null; return;
      case 'agent-screen':
        if (msg.agent !== state.watching) return;
        // rows: the screen as styled runs (server/screen.js view()); cursor: { row, col } in them, or null; lines: the same rows as plain text
        state.screen = { agent: msg.agent, rows: msg.rows ?? null, cursor: msg.cursor ?? null, lines: msg.rows ? msg.rows.map(r => r.map(run => run[0]).join('')) : null, error: msg.error ?? null };
        if (msg.error) state.watching = null; // closed: a reconnect must not open the card's next worker under this header
        break;
      case 'bulletin-started': starting?.(msg.error ? { error: msg.error } : { ok: true, id: msg.id }); starting = null; return;
      case 'dialog-answered': if (!msg.error) return; state.error = { id: msg.agent ? `dialog:${msg.agent}` : 'dialog', text: msg.error }; break;
      case 'billion-started': if (!msg.error) return; state.error = { id: 'start', text: `Not started: ${msg.error}` }; break;
      case 'waiting-error': state.error = { id: msg.id, text: msg.error || 'That didn\'t go through.' }; break;
      default: return;
    }
    emit();
  }

  const post = msg => {
    if (ws?.readyState !== 1) return false;
    ws.send(JSON.stringify(msg));
    return true;
  };

  open_();
  return {
    state,
    on: f => { listeners.add(f); f(state); return () => listeners.delete(f); },
    // Resolves { ok } once the server has the message (it may still be queued for Vega), or { error }:
    // { error, dropped } when the socket died under it (or never answered in sendMs), so it may or may not
    // have arrived. Sent again with the same nonce, the server takes it once either way.
    // files: [{ name, type, data: base64 }], the attachments, which land in the Backpack
    // draft, edit: an open email draft's question id and the text in its editor, said along with this (the server keeps it only if changed)
    say(text, { answers, nonce = Math.random().toString(36).slice(2, 12), files, draft, edit } = {}) {
      if (!post({ type: 'chat-send', nonce, text, ...(answers ? { answers } : {}), ...(files?.length ? { files } : {}), ...(draft ? { draft } : {}), ...(typeof edit === 'string' ? { edit } : {}) })) return Promise.resolve({ error: 'Not connected. Try again in a moment.' });
      const sock = ws;
      return new Promise(r => {
        // No chat-sent in time: the link is dead (the server answers a send at once), and dropping it rejects this.
        // Still uploading (big attachments): it waits on, as Agent 007's slow send does; a dead link is the ping's to find
        let t;
        const wait = () => { t = setTimeout(() => { if (sending.get(nonce) !== done) return; if (sock.readyState === 1 && sock.bufferedAmount > 0) wait(); else drop(sock); }, sendMs); };
        const done = x => { clearTimeout(t); r(x); };
        wait();
        sending.set(nonce, done);
      });
    },
    // Resolves { ok } once withdrawn, or { error, delivered } when Vega already has it
    withdraw(id) {
      if (!post({ type: 'chat-cancel', id })) return Promise.resolve({ error: 'Not connected. Try again in a moment.' });
      return new Promise(r => cancelling.set(id, r));
    },
    // edit: an email draft's text as the user left it in the letter (Send or Not now): the server sends it only if it changed
    answer: (id, answer, edit) => post({ type: 'waiting-answer', id, answer, ...(typeof edit === 'string' ? { edit } : {}) }),
    dismiss: id => post({ type: 'waiting-dismiss', id }),
    // An option of the Claude Code dialog Vega is stuck on (status.dialog), by the dialog's id and the option's index;
    // agent: a worker's card id, for the dialog its worker is stuck on (the card's dialog)
    answerDialog: (id, option, agent) => post({ type: 'dialog-answer', id, option, ...(agent ? { agent } : {}) }),
    // Start now: Vega is down (status.down) and waiting out its restart's backoff. A refusal comes back as state.error
    startBillion: () => post({ type: 'billion-start' }),
    // Done on bulletin items ("1d 3d" is two): a refusal comes back as waiting-error on the first
    done: ids => post({ type: 'bulletin-done', ids }),
    // "Start the bulletin now": resolves { ok, id } or { error }
    startBulletin() {
      if (starting || !post({ type: 'bulletin-start' })) return Promise.resolve({ error: starting ? 'Already starting it.' : 'Not connected. Try again in a moment.' });
      return new Promise(r => { starting = r; });
    },
    // Party's terminal: the agent's screen arrives as state.screen while it is open, and type() sends it keys.
    type: data => !!state.watching && post({ type: 'screen-input', agent: state.watching, data }),
    watch(agent) { state.watching = agent; state.screen = null; screenLines = SCREEN_PAGE; post({ type: 'screen-open', agent, lines: screenLines }); emit(); },
    // Scrolled up to the top of what it has: ask for a page more of the agent's scrollback (server/screen.js PAGE_MAX caps it)
    moreScreen() { if (state.watching) { screenLines += SCREEN_PAGE; post({ type: 'screen-lines', agent: state.watching, lines: screenLines }); } },
    unwatch() { state.watching = null; state.screen = null; post({ type: 'screen-close' }); emit(); },
    // The Backpack: delete items (an id or a list: their files go from disk, one broadcast), and read the keys afresh.
    // A refusal comes back as waiting-error with id 'backpack'
    remove: ids => post({ type: 'backpack-remove', ids: [].concat(ids) }),
    readKeys: () => post({ type: 'keys-read' }),
    // The Skills page: the skill book, read when the page asks
    readSkills: () => post({ type: 'skills-read' }),
    // The Map: the places, read when the page asks (and again when the quests change)
    readMap: () => post({ type: 'map-read' }),
    // Settings' Version: read it (fresh: Check for updates, a fetch at most every 10 s), Update, or stop waiting.
    // update(mode) resolves { ok, waiting } or { error, workers }: workers on a quest want a mode, 'now' or 'wait'
    readUpdate: (fresh = false) => post({ type: 'update-read', fresh }),
    // Settings' Remote access: on (its URLs, and on this computer the sign-in link) or off (the command that turns it on)
    readRemote: () => post({ type: 'remote-read' }),
    // Settings' Theme: a theme's id ("space", "library", a folder of the user's), saved on the server for every device;
    // theme-state comes back to every page
    setTheme: theme => post({ type: 'theme-set', theme }),
    // Settings' Accent: a preset's name, a hex, or 'theme' for the theme's own, saved the same way; accent-state comes back to every page
    setAccent: accent => post({ type: 'accent-set', accent }),
    update(mode) {
      if (updating || !post({ type: 'update-start', ...(mode ? { mode } : {}) })) return Promise.resolve({ error: updating ? 'Already starting it.' : 'Not connected. Try again in a moment.' });
      return new Promise(r => { updating = r; });
    },
    cancelUpdate() {
      if (updating || !post({ type: 'update-cancel' })) return Promise.resolve({ error: 'Not connected. Try again in a moment.' });
      return new Promise(r => { updating = r; });
    },
    close() { closed = true; clearTimeout(retry); clearInterval(pinger); ws?.close(); },
  };
}

// What Home shows, from the thread and Vega's status.
//   said      Vega's latest line in the thread (its tell_user replies and questions)
//   question  said, when it is an open question: { id, n, choices, recommended }
//   pinned    the user's message Vega is working on now
//   working   Vega has the pinned message and has not answered since: the box shows status
//   steps     the step log under it, oldest first: [{ text, at }]
//   activity  Vega working on its own (a cycle, a review), no message of the user's pinned: { text, at }, its latest
//             set_status of this turn ('' until there is one) and when it was set; else null
//   own       a turn of Vega's own under way (one the user didn't start: a cycle, a review, a [Job board] line, a restart),
//             whether or not it has spoken: { steps: [{ text, at }] }, the reason Star Quest started it first. For the step
//             paper only: Vega's box never shows it, unless a message of the user's waits behind it. Else null
//   busy      Vega is in a turn, whoever's: what is sent now waits in the queue until it finishes
//   queue     the user's messages not yet given to Vega, oldest first: these can be withdrawn
//   answer    the user's own words answering a question (Qn: said's or an older one, typed here or on the Bulletin), while it is
//             the latest the user said (taps aside) and Vega has said nothing of its own since (background lines aside)
//   dialog    the Claude Code dialog Vega is stopped on: { id, question, options, footer, since }, or null
//   held      why nothing is prompted now (server/agent-watch.js): { signedOut: true, line } or { until (ms), line }, or null
//   email     the email draft whose letters Home shows (show_email_draft): { m, q, state, replies }: open (waiting for Send or Not now;
//             replies, Vega's lines answering the user's own words on it, which the letters stay up beside),
//             sending (Send, and Vega has said nothing since) or sent (Vega's latest line confirms it, sent_draft). Else null
//   down      Vega's Claude Code exited and the server restarts it: { since, restartAt, attempt } (ms), or null
// An open draft's replies: the ids of Vega's lines (not a question, a note or a notice) that answer the user's own words on
// it (Q4: <words> (draft r-1), typed as its answer or said with its edits), with nothing else of the user's since. Home keeps
// the letters up beside them: only Send or Not now decide a draft (11/20)
function replies(live, m) {
  const ids = [];
  let on = false;
  for (const x of live.slice(live.indexOf(m) + 1)) {
    if (x.from === 'owner') on = x.re === m.q.n || x.draftEdit?.n === m.q.n;
    else if (on && x.from === 'billion' && !x.screen && !x.notice && !x.q && !x.note) ids.push(x.id);
  }
  return ids;
}
// view's email: only the latest draft. Sending lasts until Vega says anything else; Sent, while its confirmation is the latest line
function letters(live, said) {
  const m = live.findLast(x => x.from === 'billion' && x.q?.email);
  const q = m?.q, id = q?.email.draftId;
  if (!q) return null;
  if (q.status === 'open') return { m, q, state: 'open', replies: replies(live, m) };
  if (q.status !== 'answered' || q.answer !== 'Send') return null;
  if (q.sent) return said?.sentDraft === id ? { m, q, state: 'sent' } : null;
  const since = Date.parse(q.answeredAt) || 0;
  return live.some(x => x.from === 'billion' && x !== m && !x.screen && !x.notice && Date.parse(x.at) > since) ? null : { m, q, state: 'sending' };
}
// What a question is, in the lead of your answer in the Log (server/chat.js saves it as reQ.about; the Log works it out for an
// answer saved before that): an email draft's recipient and subject, else the question's first line as plain words (its
// markdown marks dropped: the quote is set as text), cut after the last whole sentence that ends within 100 characters,
// else between words
export function qAbout(m) {
  const e = m.q.email?.draft;
  const line = (String(m.text || '').split('\n').find(l => l.trim()) || '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/^\s*(#+|[-*>]|\d+\.)\s+/, '');
  const flat = e ? `Email to ${e.to}: ${e.subject}` : line.replace(/\s+/g, ' ').trim();
  if (flat.length <= 100) return flat;
  const ends = [...flat.matchAll(/[.?!](?=\s)/g)].map(x => x.index).filter(i => i >= 20 && i < 100);
  if (ends.length) return flat.slice(0, ends.at(-1) + 1);
  return `${flat.slice(0, 80).replace(/\s+\S*$/, '')}…`;
}
// The line over your box on Home when it answers something: the question or note, named as the Log names it (reQ.about,
// reNote.about), so an answer to a question asked hours ago (on the Bulletin) still reads against it. '' for a plain message
// An answer saved before reQ (re alone) is named from its question in messages, the thread, as logRows does
export function leadOf(m, messages = []) {
  const what = m?.re ? `Your answer to Q${m.re}` : m?.reNote ? `Your reply to note${m.reNote.num ? ` ${m.reNote.num}` : ''}` : '';
  const q = m?.re && !m.reQ ? messages.slice(0, Math.max(0, messages.indexOf(m))).findLast(x => x.q?.n === m.re) : null;
  const about = (m?.re ? m.reQ?.about ?? (q ? qAbout(q) : '') : m?.reNote?.about) || '';
  return what && about ? `${what} · ${about}` : what;
}
// The Log's entries, oldest first: the thread's messages, with each of your answers led by what it answers (reQ). An
// answer saved before reQ (a typed one: re alone) gets it from its question; a question answered by a tap before the
// thread kept taps (q.answer, q.answeredAt, and no answer of yours in the thread) gets an entry of yours at answeredAt
export function logRows(messages) {
  const shown = messages.filter(m => !m.cancelled && !m.screen);
  const rows = [];
  for (const m of shown) {
    if (m.from === 'owner' && m.re && !m.reQ) {
      const q = rows.findLast(x => x.q?.n === m.re);
      rows.push(q ? { ...m, reQ: { id: q.q.id, n: m.re, about: qAbout(q) } } : m);
    } else rows.push(m);
  }
  for (const m of shown) {
    const q = m.q;
    if (q?.status !== 'answered' || !q.answer || !Date.parse(q.answeredAt)) continue;
    const at = rows.indexOf(m);
    // Already there: an answer of yours to it with its words (your own words on a draft before a tapped Send don't count)
    if (rows.some((x, i) => x.from === 'owner' && x.text === q.answer && (x.reQ ? x.reQ.id === q.id : i > at && x.re === q.n))) continue;
    const when = Date.parse(q.answeredAt);
    let i = rows.length;
    while (i > at + 1 && !(Date.parse(rows[i - 1].at) <= when)) i--;
    rows.splice(i, 0, { id: `pick-${q.id}`, at: q.answeredAt, from: 'owner', text: q.answer, re: q.n, reQ: { id: q.id, n: q.n, about: qAbout(m) },
      picked: !q.choices || q.choices.includes(q.answer), ...(q.done ? { done: true } : {}), ...(q.edit ? { edited: true } : {}) });
  }
  return rows;
}
// How long an answer typed in stays up once Vega is at rest again with no line about it (view's answer)
export const ANSWER_GRACE_MS = 15e3;
export function view(state) {
  const live = state.messages.filter(m => !m.cancelled);
  const said = live.findLast(m => m.from === 'billion' && !m.screen) ?? null;
  // Your own words on a question, typed here or on the Bulletin, whichever question it was (not only said's: an answer on the
  // Bulletin is often to an older one): the latest thing you said, not a tap (a tap on any question is no word on it). It stays
  // up while Vega works on it, until Vega says a line of its own after it; its reply answers it (replyTo) and keeps it (home.js headFor).
  // A tapped choice (picked) isn't held up as your answer: Home shows the tap for a moment and moves on, as it always has.
  // A background line (a cycle's note) after it doesn't take it down; nor does a queued message of yours, not yet said
  // Given while Vega is busy, it waits in the terminal's queue (undelivered): the lines of the turn under way (a reply to another
  // message) say nothing about it, and only lines from when it was typed in count. Its turn over with no line of Vega's (words on
  // a draft Vega only edited), it goes a moment later, rather than staying up for good
  const own = live.findLast(m => m.from === 'owner' && !m.picked && !m.queued);
  const after = own ? live.slice(live.indexOf(own) + 1) : [];
  const waits = !!own?.undelivered && !!state.status.working; // idle, nothing holds it back: an undelivered one is stale
  const typedAt = Date.parse(own?.deliveredAt);
  const saysOn = m => m.from === 'billion' && !m.screen && !m.notice && !m.background && (m.replyTo === own.id || (!waits && !(Date.parse(m.at) < typedAt)));
  const over = !waits && !state.status.working && (state.now ?? Date.now()) - typedAt > ANSWER_GRACE_MS;
  // A tap on that very question since (Send on a draft your words were on) decides it: those words are no longer the answer.
  // Nor are words on a question still open that isn't a draft (only a draft stays open under your words)
  const asked = own?.re && live.findLast(m => (own.reQ ? m.q?.id === own.reQ.id : m.q?.n === own.re) && live.indexOf(m) < live.indexOf(own));
  const answer = own?.re && !over && !after.some(m => saysOn(m) || (m.picked && m.re === own.re))
    && !(asked?.q.status === 'open' && !asked.q.email) ? own : null;
  // currentRequest is the oldest unanswered message however old; pending drops ones Vega never answered within the hour
  const current = state.status.currentRequest, pending = state.status.pending;
  const pinned = (!Array.isArray(pending) || pending.includes(current)) && live.find(m => m.id === current && m.from === 'owner' && !m.queued) || null;
  // A queued message is in the thread before the replies that came while it waited: what counts is when Vega was given it
  const given = pinned && Date.parse(pinned.deliveredAt || pinned.at);
  // A server notice, a question or a note says nothing about this message: only Vega's own lines count
  const spoke = live.findLast(m => m.from === 'billion' && !m.screen && !m.notice && !m.q && !m.note);
  const working = !!pinned && !live.some(m => m.from === 'billion' && m.replyTo === pinned.id) && !(Date.parse(spoke?.at) > given);
  const steps = (pinned && (state.status.progress?.[pinned.id] || pinned.workDetails) || [])
    .map(s => (typeof s === 'string' ? { text: s, at: null } : s));
  return {
    said,
    email: letters(live, said),
    question: said?.q?.status === 'open' ? said.q : null,
    answer,
    pinned,
    working,
    steps,
    since: pinned?.deliveredAt || pinned?.at || null,
    activity: !working && state.status.working && state.status.activity || null,
    own: !working && state.status.working && state.status.own?.steps?.length ? state.status.own : null,
    busy: !!state.status.working,
    queue: live.filter(m => m.from === 'owner' && m.queued),
    dialog: state.status.dialog ?? null,
    held: (a => (!a ? null : a.signedOut ? { signedOut: true, line: a.authLine ?? '' } : a.pausedUntil ? { until: a.pausedUntil, line: a.limitLine ?? '' } : null))(state.status.account),
    down: state.status.running === false ? state.status.down ?? null : null,
    running: state.status.running !== false,
    connected: state.connected !== false,
    loaded: !!state.loaded, // the thread has arrived: until then there is nothing to say
  };
}

// What the Bulletin shows, from bulletin-state (server/bulletin.js).
//   today   the paper: the last edition's { id, title, brief, early, next, on, billion, routineAt }, and its items in two parts and a fold,
//           each a list of { project, items }:
//             questions every open question, in one list: { project: null, items } across every project, in Vega's order
//                       (urgency, then rank, then the newest) ([] when none). One asked since the edition before this one is
//                       recent (the page tags it New), but it keeps its ranked place: an urgent old question never sinks
//             notes     the notes still open, by project (in the order of each project's first item) (a note another replaced is off the paper: the Log has it)
//             closed    everything answered, cleared or taken down since this edition, out of the two parts so what still
//                       needs the user always comes first: the page folds it into one line at the bottom of the paper
//           and projects, all of them together, open and closed. held: ids the page keeps where they were though closed (one
//           closed while it was open, so it never jumps away under the cursor); they stay in their part, in their place.
//           An item: { id, kind: question | note, n? (Q3), num, project, urgency? (when not normal), rank?, title?, text, choices?,
//           recommended?, status, answer?, done?, fresh? (came after this edition), recent?, series? }.
//           billion: Vega releases each edition (no fixed times, so next is null); routineAt: its Daily routine's next run, or null.
//           Before the first one its id is null.
//   open    how many items are open (questions and notes): the menu's badge
//   past    earlier editions, newest first, with what closed under each: { id, title, items }
//   loaded  bulletin-state has arrived: until then nothing is actionable. connected: the socket is up
export function bulletin(state, held = new Set()) {
  const b = state.bulletin, cur = b?.current ?? { id: null, title: 'Bulletin', items: [] };
  const shown = cur.items.filter(i => i.status !== 'replaced');
  const onPaper = shown.filter(i => i.status === 'open' || held.has(i.id)); // in the two parts
  const byProject = list => {
    const projects = [];
    for (const i of list) {
      const name = i.project || 'general';
      const p = projects.find(x => x.project === name) ?? projects[projects.push({ project: name, items: [] }) - 1];
      p.items.push(i);
    }
    // Within a project the open ones first (the server sends them first), then what closed since the edition; a held one
    // keeps its place among the open ones, so nothing slides up under the cursor
    const first = i => i.status === 'open' || held.has(i.id);
    for (const p of projects) p.items.sort((x, y) => first(y) - first(x));
    return projects;
  };
  const note = i => i.kind === 'note';
  // The questions: one list across every project, by urgency then Vega's rank then the newest (server/bulletin.js byPriority),
  // so a held one keeps its place among the open ones; each item names its project. [] when there are none
  const ORDER = { blocking: 0, normal: 1, low: 2 };
  const byPriority = (x, y) => (ORDER[x.urgency] ?? 1) - (ORDER[y.urgency] ?? 1) || (x.rank ?? Infinity) - (y.rank ?? Infinity) || String(y.at ?? '').localeCompare(String(x.at ?? ''));
  const inOrder = list => list.length ? [{ project: null, items: [...list].sort(byPriority) }] : [];
  return {
    today: {
      id: cur.id, title: cur.title, brief: cur.brief ?? '', early: !!cur.early, next: b?.next ?? null, on: b?.on !== false, billion: b?.mode === 'billion', routineAt: b?.routineAt ?? null,
      projects: byProject(shown),
      questions: inOrder(onPaper.filter(i => !note(i))),
      notes: byProject(onPaper.filter(note)),
      // The questions before the notes, by project (each project's closed ones in the server's order)
      closed: byProject([...shown.filter(i => !note(i)), ...shown.filter(note)]
        .filter(i => i.status !== 'open' && !held.has(i.id))),
    },
    open: cur.items.filter(i => i.status === 'open').length,
    past: (b?.past ?? []).map(r => ({ id: r.id, title: r.title, items: r.items })),
    loaded: !!b,
    connected: state.connected !== false,
    running: state.status?.running !== false,
    down: state.status?.running === false && !!state.status?.down, // restarting by itself (server/billion.js)
  };
}

// What Vega's box on the Bulletin says, from bulletin(): a stopped or lost line first; then Vega's summary from its latest
// routine (the edition on the paper's brief), whether anything is open or not; the all-clear only before the first edition
export function bulletinSay(b, now = Date.now()) {
  const t = b.today, next = nextAt(t);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (!b.connected) return 'I\'ve lost the line. Trying again.';
  if (!b.loaded) return 'One moment.';
  if (b.down) return `I've stopped and I'm restarting.${b.open ? ' Your answers wait for me till I\'m back.' : ''}`;
  if (!b.running) return b.open ? `I'm not running, so your answers can't reach me. Restart Star Quest, then answer.` : 'I\'m not running. Restart Star Quest to bring me back.';
  if (t.brief && t.on) return t.brief; // bulletins turned off: no edition will ever replace it
  if (b.open) return `${plural(b.open, 'thing')} open: everything I've asked or told you that you haven't cleared. Each was in our chat too.`;
  if (!t.on) return 'All clear. When I ask or tell you something worth keeping, it waits here too.';
  if (t.billion) {
    const r = routineAt(t, now);
    return `All clear. My questions and notes collect here as I say them, and I sum them up with my daily routine${r ? `, next around ${r}` : ''}.`;
  }
  return `All clear. My questions and notes collect here as I say them.${next ? ` The next bulletin is at ${next}.` : ''}`;
}
// Vega mode: when its Daily routine runs next, "15:30", or "08:30 on Monday" on another day than today; never a run
// already past ('' until the server's next tick brings the new one)
function routineAt(t, now = Date.now()) {
  const d = t.routineAt && new Date(t.routineAt);
  if (!d || isNaN(d) || d <= now) return '';
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? hm : `${hm} on ${d.toLocaleDateString('en-GB', { weekday: 'long' })}`;
}
// The "next bulletin" line under the title (with a space before it)
export const bulletinNext = (t, now = Date.now()) => t.billion ? (routineAt(t, now) ? ` Next: when Vega's routine runs (next ~${routineAt(t, now)}).` : ' Next: Vega releases it with its routine.')
  : t.next ? ` Next at ${nextAt(t)}.` : '';
// "15:30", or "08:30 on Monday" when the next bulletin is on another day than the one on screen (never "tomorrow":
// from midnight to the first slot last night's bulletin is still the one on screen). Ids are wall time
const nextAt = t => !t.next ? '' : t.id && t.next.slice(0, 10) !== t.id.slice(0, 10)
  ? `${t.next.slice(11)} on ${new Date(t.next.replace(' ', 'T')).toLocaleDateString('en-GB', { weekday: 'long' })}` : t.next.slice(11);

// When a To do quest starts: its run_at while that is ahead, else now (it goes as soon as a place is free)
const startsAt = (c, now) => { const t = Date.parse(c.runAt); return t > now ? t : now; };

// What the Quests show, from quests-state (server/quests.js).
//   todo, doing, review   the three columns' cards: To do by when it starts, closest first (a quest ready
//                         now counts as now, so those lead, in posted order; then the waiting ones by run_at);
//                         the others by when they got there
//   schedules             the recurring ones: { title, repo, schedule, every, nextRunAt, lastRunAt, lastRun, lastSkip }
//   finished              the archive, newest first (the latest 50 of finishedCount)
//   badge                 the menu's Quests badge: how many are in progress (with a worker), not in review: those are done
export function quests(state, now = Date.now()) {
  const q = state.quests, cards = q?.cards ?? [];
  const by = (s, k) => cards.filter(c => c.state === s).sort((a, b) => String(a[k]).localeCompare(String(b[k])));
  const review = by('review', 'reviewAt'), doing = by('in-progress', 'startedAt');
  return {
    todo: by('todo', 'postedAt').sort((a, b) => startsAt(a, now) - startsAt(b, now)), // stable: posted order within a time
    doing,
    review,
    schedules: q?.schedules ?? [],
    finished: q?.finished ?? [],
    finishedCount: q?.finishedCount ?? 0,
    repos: q?.repos ?? [],
    badge: doing.length,
    loaded: !!q,
    connected: state.connected !== false,
    running: state.status?.running !== false,
    down: state.status?.running === false && !!state.status?.down, // restarting by itself (server/billion.js)
  };
}

// Party's roster, from billion-status and quests-state.
//   billion   { model, now, open, review }: its model, what it is doing (its set_status line), the quests it watches
//   workers   one per running worker, longest on it first: { id, name, model, repo, title, step, steps, startedAt, branch, state, skills }
//   places    the per-repo caps added up, taken (In progress workers), free
export function party(state) {
  const q = quests(state), s = state.status ?? {};
  const cards = [...q.doing, ...q.review].filter(c => c.live);
  const max = state.quests?.maxPerRepo ?? 2, places = q.repos.length * max;
  const taken = q.doing.filter(c => !c.gone).length;
  return {
    billion: { model: state.billionModel ?? null, now: s.text || (s.working ? 'Working' : ''), working: !!s.working, down: s.running === false ? s.down ?? null : null, open: q.todo.length + q.doing.length + q.review.length, review: q.review.length },
    workers: cards.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).map(c => ({ ...c, name: c.worker, skills: c.skills ?? [] })),
    places, taken, free: Math.max(0, places - taken),
    loaded: q.loaded, connected: q.connected, running: q.running && state.billionEnabled !== false,
  };
}

// The skill book, from skills-state, filtered by what the search box holds.
//   families  [{ id, name, sigil, about, count, shown, more }]: shown the skills it lists (the
//             family's lead skills first, the first FOLD), more the ones folded under "and n more";
//             with a query, only the skills whose name or description has it (all of a family
//             whose name has it), and only the families with any
//   total     skills in the book; matches, how many the query found
export const FOLD = 4;
export function skills(state, query = '') {
  const book = state.skills?.families ?? null, q = query.trim().toLowerCase();
  const has = (...t) => t.join(' ').toLowerCase().includes(q);
  const families = (book ?? []).map(f => {
    const lead = f.lead ?? [], rank = s => (lead.includes(s.name) ? lead.indexOf(s.name) : lead.length);
    const all = [...f.skills].sort((a, b) => rank(a) - rank(b));
    const hits = !q || has(f.name) ? all : all.filter(s => has(s.name, s.description ?? s.line));
    return { ...f, count: f.skills.length, shown: hits.slice(0, FOLD), more: hits.slice(FOLD), hits: hits.length };
  }).filter(f => f.hits);
  return {
    families,
    total: (book ?? []).reduce((n, f) => n + f.skills.length, 0),
    matches: families.reduce((n, f) => n + f.hits, 0),
    query: q,
    loaded: !!book,
    error: state.skills?.error ?? null,
  };
}

// The Map, from map-state (server/map.js). The places in the order the repos were added, each on
// a stable spot: a slot on the chart from its name (the next free one when taken), so a place
// keeps its spot as others are added. busiest: the place with the most open quests, or null.
// ponytail: eight slots; a ninth repo on is on the list only, add slots when someone has that many
export const SLOTS = [[52, 34], [31.4, 68], [60.5, 81], [68, 49], [14, 52], [42, 15], [44, 88], [22, 38]];
const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
export function map(state) {
  const taken = new Set();
  const places = (state.map?.places ?? []).map(p => {
    let slot = null;
    if (taken.size < SLOTS.length) {
      slot = hash(p.name) % SLOTS.length;
      while (taken.has(slot)) slot = (slot + 1) % SLOTS.length;
      taken.add(slot);
    }
    return { ...p, slot, x: slot === null ? null : SLOTS[slot][0], y: slot === null ? null : SLOTS[slot][1] };
  });
  const busiest = places.reduce((b, p) => (p.count > (b?.count ?? 0) ? p : b), null);
  return {
    places,
    list: [...places].sort((a, b) => b.count - a.count), // the busiest first, ties in the order added
    open: places.reduce((n, p) => n + p.count, 0),
    busiest,
    loaded: !!state.map,
    error: state.map?.error ?? null,
    connected: state.connected !== false,
  };
}

// The Backpack, from backpack-state and keys-state.
//   items   the files in it, newest first: { id, name, size, type, at, from, questTitle, href, kind, icon, preview }
//   slots   how many slots the bag draws: twelve, or a row of six more past that
//   keys    { id, icon, name, opens, state, asks } as server/keys.js reads them; null until read
//   renew   the keys that don't work
export function backpack(state) {
  const items = (state.backpack?.items ?? []).map(i => ({ ...i, href: `/backpack/${encodeURIComponent(i.id)}/${encodeURIComponent(i.name)}`, ...fileKind(i.name, i.type) }));
  const keys = state.keys?.keys ?? null;
  return {
    items,
    slots: Math.max(12, Math.ceil((items.length + 1) / 6) * 6),
    keys,
    keysError: state.keys?.error ?? null,
    renew: (keys ?? []).filter(k => k.state !== 'works'),
    loaded: !!state.backpack,
    connected: state.connected !== false,
  };
}
// What a file is, for its slot: a word, an icon and how it previews, from its name (the type is only the browser's guess).
// preview: 'image' (the file itself, as a thumbnail), 'text' (its first lines, in mono) or null (the type tile)
const TEXT = /^(md|markdown|txt|text|log|csv|tsv|json|jsonl|ndjson|ya?ml|toml|ini|cfg|conf|env|xml|html?|css|scss|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|fish|sql|r|lua|pl|ex|exs|diff|patch|srt|vtt|tex|rst|org)$/;
export function fileKind(name, type = '') {
  const ext = String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (/^(png|jpe?g|gif|webp|heic|avif|bmp|svg)$/.test(ext) || /^image\//.test(type)) return { kind: /^(png|webp)$/.test(ext) ? 'Image' : ext === 'svg' ? 'Drawing' : 'Photo', icon: 'image', preview: 'image' };
  if (/^(zip|tar|gz|tgz|7z|rar)$/.test(ext)) return { kind: 'Archive', icon: 'box', preview: null };
  const KINDS = { pdf: 'PDF', md: 'Notes', txt: 'Text', csv: 'Table', tsv: 'Table', xlsx: 'Spreadsheet', xls: 'Spreadsheet', docx: 'Document', doc: 'Document', json: 'Data', html: 'Web page', mp4: 'Video', mov: 'Video', mp3: 'Audio', m4a: 'Audio', log: 'Log' };
  return { kind: KINDS[ext] ?? (ext ? `${ext.toUpperCase()} file` : 'File'), icon: 'doc', preview: TEXT.test(ext) || /^text\//.test(type) ? 'text' : null };
}
// 412 KB, 8.4 MB: thousands, as Finder counts
export const fileSize = n => (n < 1000 ? `${n} B` : n < 999.5e3 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(n < 9.95e6 ? 1 : 0)} MB`); // as Finder counts

// The files on one of Vega's lines (tell_user, notify_user, post_note: files): each a picture that opens full size in a new tab
// (the Backpack's link), or for anything else the clip and its name as a link, as the user's own attachments show. Built as
// text, never markup. Home's box shows the pictures large; the Log and the Bulletin as small prints (CSS decides).
// onLoad: a picture has its size now (Home's box regrows around it).
export const shownImage = f => /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(f?.type || '');
export const fileHref = f => `/backpack/${encodeURIComponent(f.id)}/${encodeURIComponent(f.name)}`;
export function figures(files, { onLoad } = {}) {
  const el = document.createElement('div');
  el.className = 'figs';
  let att = null;
  for (const f of files || []) {
    if (!f?.id || !f.name) continue;
    const href = fileHref(f), label = f.size ? `${f.name}, ${fileSize(f.size)}` : f.name;
    const link = cls => Object.assign(document.createElement('a'), { className: cls, href, target: '_blank', rel: 'noopener noreferrer' });
    if (shownImage(f)) {
      const fig = document.createElement('figure'), a = link('fig'), img = Object.assign(document.createElement('img'), { src: href, alt: f.name, decoding: 'async' });
      a.title = `${label}: open full size in a new tab`;
      if (onLoad) img.addEventListener('load', onLoad, { once: true });
      a.append(img);
      const cap = document.createElement('figcaption'), nm = Object.assign(document.createElement('span'), { className: 'nm', textContent: f.name });
      cap.append(nm);
      if (f.size) cap.append(Object.assign(document.createElement('span'), { className: 'sz', textContent: fileSize(f.size) }));
      fig.append(a, cap);
      el.append(fig);
    } else {
      if (!att) { att = Object.assign(document.createElement('ul'), { className: 'att' }); el.append(att); }
      const li = document.createElement('li'), a = link('file');
      a.title = label;
      a.append(Object.assign(document.createElement('i'), { className: 'i i-clip' }), Object.assign(document.createElement('span'), { className: 'nm', textContent: f.name }));
      li.append(a);
      att.append(li);
    }
  }
  return el;
}

// A model id as Party labels it: "opus" Opus, "claude-opus-5-5" Opus 5.5, "claude-sonnet-4-5-20250929" Sonnet 4.5;
// none, Claude Code's own default; anything else as given
export function modelName(m) {
  if (!m) return 'Default';
  const x = String(m).toLowerCase().replace(/^claude-/, '').replace(/-\d{8}$/, '').match(/^([a-z]+)(?:-(\d+)(?:-(\d+))?)?$/);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)}${x[2] ? ` ${x[2]}${x[3] ? `.${x[3]}` : ''}` : ''}` : m;
}

// The game menu's live badges, on every live page: the Bulletin's open items, the Quests in progress, and the
// gear's dot when origin/main has commits this server doesn't run (update-state, sent to every page)
export function badges(state, doc = document) {
  const dot = doc.querySelector('.menu [data-dest=settings] .dot');
  if (dot) dot.hidden = !(state.update?.behind > 0);
  const set = (dest, n, what) => {
    const c = doc.querySelector(`.menu [data-dest=${dest}] .count`);
    if (!c || c.dataset.n === String(n)) return;
    c.dataset.n = n;
    c.hidden = !n;
    c.innerHTML = `${n}<span class="vh"> ${what}</span>`;
  };
  set('bulletin', bulletin(state).open, 'open');
  set('quests', quests(state).badge, 'in progress');
}

// Settings' Version section, from update-state (server/update.js) and what this page did.
//   sha, date     the commit Star Quest runs (booted from) and its date; behind, commits: origin/main's commits it lacks, newest first
//   restartOnly   the checkout already has them (Vega pulled it): Update only restarts
//   step          null, 'loading' (no state yet), 'checking' (Check for updates asked), 'waiting' (for workers to finish),
//                 'updating', 'restarting' (the update was running and the server went away), 'failed' (log, command)
//   blocked       why Update can't run (local changes, not on main, can't fast-forward); checkFailed, why the check didn't reach origin
//   updatedFrom   the commit the update that started this server came from
//   npm           an npm install (server/install.js): sha is the version, commits the newer releases, runs the command
//                 Update runs (npm install -g star-quest@<latest>), null for a checkout or npx
// local: { checking, started }: Check for updates was asked and hasn't come back; Update was pressed here
export function version(state, local = {}) {
  const u = state.update, down = state.connected === false;
  const base = { loaded: !!u?.version, sha: u?.version?.sha ?? null, date: u?.version?.date ?? null, behind: u?.behind ?? 0, restartOnly: !!u?.behind && !u?.toPull, commits: u?.commits ?? [],
    blocked: u?.blocked ?? null, checkFailed: u?.checkFailed ?? null, workers: u?.workers ?? 0, log: u?.finished?.log ?? null,
    command: u?.command ?? null, updatedFrom: u?.updatedFrom ?? null, error: u?.error ?? null, connected: !down,
    npm: !!u?.kind && u.kind !== 'checkout', runs: u?.runs ?? null };
  const step = !u ? (down && local.started ? 'restarting' : 'loading')
    : (u.step === 'updating' || local.started) && down ? 'restarting'
    : u.step === 'updating' ? 'updating'
    : u.step === 'waiting' ? 'waiting'
    : u.finished ? 'failed'
    : local.checking ? 'checking'
    : null;
  return { ...base, step };
}
// "14 Nov 2026"
export const shortDate = iso => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
