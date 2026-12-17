// The thread between the user and Vega, and Vega's status: what Home
// shows. Ported from Agent 007's server/owner.js and server/billion-status.js,
// without Telegram, rounds or voice: a question goes to the user at once,
// and there is no per-minute limit (Agent 007's guards the user's phone).
//
// A message: { id, at, from: 'owner' | 'billion', text, ... }. The user's carry
// awaitsReply until Vega answers, queued until they are typed into its
// terminal (then deliveredAt), cancelled when withdrawn first, re when it
// answers a question (with reQ: { id, n, about }, and picked when it was a tapped choice, done for the Bulletin's Done,
// edited for an email sent or kept with the user's changes), reNote ({ id, num, about }) when it replies to a note, files the items attached to it ({ id, name, size, type },
// in the Backpack). Vega's carry replyTo (the user message it answers)
// with that message's step log, or q, a question: { id, n, status: open |
// answered | dismissed, choices?, recommended?, answer? }, or note, a note on
// the Bulletin (post_note): { id, num, project, title?, status: open | done |
// dismissed }, said like a tell_user that answers none of the user's messages. Any of Vega's three can carry files
// (the files param), copied into the Backpack's store off the bag (shown: false): [{ id, name, size, type }], shown under
// its words on Home, in the Log and on the Bulletin.
// A question can carry email, an email draft (show_email_draft): { draftId, draft: { to, subject, body },
// incoming?: { from, org?, time?, subject, body }, asks?: [{ ask, answer? }], note? }; its answer is Send or
// Not now (or the user's own words), with edit (the user's edited text) when they changed it (on an open draft too: the
// text Home shows, after their own words with edits), and sent (when)
// once Vega's tell_user says it went (sent_draft). A tell_user that did carries sentDraft.
// With Claude Code's hooks (server/turns.js), the reply to a turn the user started is the turn's closing text,
// saved here by turnReply as a tell_user reply is; noReply: true marks the line Home shows when that text never came
// (look at Vega's terminal), and the messages it would have answered stay waiting.
import { REASON_OTHER } from './reasons.js';
import { randomUUID } from 'crypto';
import { readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import { planFiles } from './backpack.js';
import { qAbout } from '../public/billion.js'; // what a question is, in the lead of the user's answer in the Log

export const PREFIX = '[User via app]';
export const MAX_TEXT_CHARS = 3000;     // a tell_user or notify_user
export const MAX_REPLY_CHARS = 100_000; // a turn's closing text (turnReply): Home pages it
export const NO_REPLY_TEXT = 'My reply didn\'t reach Home. It\'s in my terminal: open it to read what I said.';
export const MAX_USER_CHARS = 200_000;
export const MAX_STATUS_CHARS = 140;
export const STATUS_TTL_MS = 30 * 60 * 1000;
export const AWAIT_REPLY_MS = 60 * 60 * 1000; // a reply that never came stops showing as pending
export const QUIET_MS = 3 * 60 * 1000; // on a message this long with nothing new on its screen: Home's Terminal tool shows a dot
export const MAX_STEPS = 30;
export const MAX_CHOICES = 5, MAX_CHOICE_CHARS = 40;
export const MAX_EMAIL_CHARS = 20_000; // an email's body, the draft's or the one it answers
export const MAX_ASKS = 9, MAX_ASK_CHARS = 300, MAX_NOTE_CHARS = 300, MAX_NAME_CHARS = 200, MAX_SUBJECT_CHARS = 300, MAX_DRAFT_ID_CHARS = 200;
export const EMAIL_CHOICES = ['Send', 'Not now'];
const CHAT_CAP = 500;
const SHORT_ID_CHARS = 8;

// notify_user's question and choices, checked: { body, choices?, recommended? } or { error }.
export function checkQuestion(text, choices, recommended) {
  const body = typeof text === 'string' ? text.trim() : '';
  if (!body) return { error: 'The message is empty.' };
  if (body.length > MAX_TEXT_CHARS) return { error: `The message is ${body.length} characters; keep it under ${MAX_TEXT_CHARS}.` };
  if (choices === undefined) return recommended === undefined ? { body } : { error: 'recommended needs choices.' };
  const list = Array.isArray(choices) ? choices.map(c => (typeof c === 'string' ? c.trim() : '')) : [];
  if (list.length < 2 || list.length > MAX_CHOICES) return { error: `choices must be 2 to ${MAX_CHOICES} answers.` };
  if (list.some(c => !c || c.length > MAX_CHOICE_CHARS)) return { error: `Each choice must be 1 to ${MAX_CHOICE_CHARS} characters.` };
  if (new Set(list).size !== list.length) return { error: 'The choices must differ.' };
  if (recommended !== undefined && !list.includes(String(recommended).trim())) return { error: 'recommended must be one of choices.' };
  return { body, choices: list, ...(recommended !== undefined ? { recommended: String(recommended).trim() } : {}) };
}

// show_email_draft's arguments, checked: { email, line } (email as a question's q.email, line Vega's words) or { error }.
const oneLine = s => s.replace(/\s+/g, ' ').trim();
const paras = s => s.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
export function checkEmail({ draft_id: draftId, draft, incoming, asks, note, text } = {}) {
  const line = (name, v, max, { required = true } = {}) => {
    if (v == null || v === '') return required ? { error: `${name} is missing.` } : { value: undefined };
    if (typeof v !== 'string') return { error: `${name} must be a string.` };
    const value = oneLine(v);
    if (!value && required) return { error: `${name} is empty.` };
    if (value.length > max) return { error: `${name} is ${value.length} characters; keep it to ${max}.` };
    return { value: value || undefined };
  };
  const body = (name, v) => {
    if (typeof v !== 'string' || !v.trim()) return { error: `${name} is empty.` };
    const value = paras(v);
    if (value.length > MAX_EMAIL_CHARS) return { error: `${name} is ${value.length} characters; keep it under ${MAX_EMAIL_CHARS}.` };
    return { value };
  };
  if (typeof draftId !== 'string' || !draftId.trim()) return { error: 'draft_id is missing: create the Gmail draft first, then pass its id.' };
  if (/\s/.test(draftId.trim()) || draftId.trim().length > MAX_DRAFT_ID_CHARS) return { error: `draft_id must be the Gmail draft's id: no spaces, up to ${MAX_DRAFT_ID_CHARS} characters.` };
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return { error: 'draft must be { to, subject, body }.' };
  const fields = {};
  for (const [k, name, v, max, opt] of [['to', 'draft.to', draft.to, MAX_NAME_CHARS], ['subject', 'draft.subject', draft.subject, MAX_SUBJECT_CHARS]]) {
    const r = line(name, v, max, opt);
    if (r.error) return r;
    fields[k] = r.value;
  }
  const b = body('draft.body', draft.body);
  if (b.error) return b;
  const email = { draftId: draftId.trim(), draft: { ...fields, body: b.value } };
  if (incoming != null) {
    if (typeof incoming !== 'object' || Array.isArray(incoming)) return { error: 'incoming must be { from, org?, time?, subject, body }.' };
    const got = {};
    for (const [k, max, required] of [['from', MAX_NAME_CHARS, true], ['org', MAX_NAME_CHARS, false], ['time', 60, false], ['subject', MAX_SUBJECT_CHARS, true]]) {
      const r = line(`incoming.${k}`, incoming[k], max, { required });
      if (r.error) return r;
      if (r.value) got[k] = r.value;
    }
    const ib = body('incoming.body', incoming.body);
    if (ib.error) return ib;
    email.incoming = { ...got, body: ib.value };
  }
  if (asks != null) {
    if (!Array.isArray(asks) || asks.length > MAX_ASKS) return { error: `asks must be a list of up to ${MAX_ASKS} questions.` };
    const list = [];
    for (const a of asks) {
      const o = typeof a === 'string' ? { ask: a } : a && typeof a === 'object' ? a : null;
      if (!o) return { error: 'Each of asks is the question as the email words it, or { ask, answer }.' };
      const q = line('An ask', o.ask, MAX_ASK_CHARS);
      if (q.error) return q;
      const r = line('An answer', o.answer, MAX_ASK_CHARS, { required: false });
      if (r.error) return r;
      list.push({ ask: q.value, ...(r.value ? { answer: r.value } : {}) });
    }
    if (list.length) email.asks = list;
  }
  const n = line('note', note, MAX_NOTE_CHARS, { required: false });
  if (n.error) return n;
  if (n.value) email.note = n.value;
  const said = text == null || text === '' ? (email.incoming ? `${email.incoming.from} wrote; I drafted an answer.` : `I drafted an email to ${email.draft.to}.`) : text;
  const q = checkQuestion(said);
  if (q.error) return q;
  return { email, line: q.body };
}
// The answer to an email draft, as it is typed into Vega's terminal (after the prefix): Q4: Send (draft r-1), or
// with the user's changes, Q4: Send, edited (draft r-1): and the whole text on the lines under it. The user's own
// words (not Send or Not now), with the draft's editor changed, are Q4: <words> (draft r-1), with your edits: and
// the whole text under it: Vega updates the Gmail draft to it and answers the words, and nothing is sent (11/19).
export function emailAnswerLine(n, draftId, answer, edit) {
  if (!EMAIL_CHOICES.includes(answer)) return `Q${n}: ${answer} (draft ${draftId})${edit ? `, with your edits:\n${edit}` : ''}`;
  return `Q${n}: ${answer}${edit ? ', edited' : ''} (draft ${draftId})${edit ? `:\n${edit}` : ''}`;
}
export const plainEdit = (email, text) => {
  if (typeof text !== 'string') return undefined;
  const t = paras(text);
  return t && t !== email.draft.body ? t : undefined;
};

// onQuestion(q): a question changed (answered, dismissed, consolidated) or a note did (cleared, dropped):
// the Bulletin copies it.
// backpack: server/backpack.js's, where the user's attachments go.
// account(): server/agent-watch.js's state ({ pausedUntil, limitLine, signedOut, authLine }), for Home
// turns: server/turns.js's tracker, set later with useTurns (it is made with this chat): tell_user asks it whether
// the user started the current turn, and a message typed into Vega mid-turn is told to it.
export function createChat({ configDir, billion = () => null, broadcast = () => {}, onQuestion = () => {}, backpack = null, account = () => null }) {
  let turns = null;
  const file = join(configDir, 'chat.json');
  let messages = [];
  try { messages = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  if (!Array.isArray(messages)) messages = [];
  let said = null, lastStatus = '';

  function save() {
    // The newest CHAT_CAP, but never an open question or an unanswered request
    let over = messages.length - CHAT_CAP;
    messages = messages.filter(m => !(over > 0 && m.q?.status !== 'open' && m.note?.status !== 'open' && !waits(m) && over--));
    // A failed write (a full disk) keeps the thread in memory rather than taking the server down
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(messages), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (err) { console.error('Could not save the thread:', err.message); }
  }
  function put(m) {
    const i = messages.findIndex(x => x.id === m.id);
    if (i >= 0) messages[i] = m; else messages.push(m);
    save();
    broadcast({ type: 'chat-message', message: m });
    if (m.q) onQuestion(m.q);
    if (m.note) onQuestion(m.note);
    return m;
  }
  const add = m => put({ id: randomUUID(), at: new Date().toISOString(), ...m });
  const live = () => billion()?.running ? billion() : null;
  // Running, or down and coming back (server/billion.js restarts it): either way what is sent to it waits in its queue
  const reachable = () => (billion()?.running || billion()?.down) ? billion() : null;
  // Waiting for Vega's reply, oldest first; given to Vega only (a queued one hasn't been read).
  // One Vega never answered within the hour stops waiting, so it can't take a later reply.
  const waits = (m, now = Date.now()) => m.from === 'owner' && m.awaitsReply && !m.cancelled && (m.queued || now - Date.parse(m.deliveredAt || m.at) < AWAIT_REPLY_MS);
  const awaiting = () => messages.filter(m => waits(m));
  // The answer in the user's own words whose Qn line opened the turn that began at since: the line typed in last before
  // that turn (lastTyped, set by the answer's onDeliver and cleared by any other line typed in, deliver's, and by every reply,
  // so a later turn never takes it), within TYPED_MS of it; typed (not a tapped choice), not words on an email draft (the
  // letters keep those: replies()). Its turn's reply answers it, so Home keeps it over the reply as it does a message (11/28)
  const TYPED_MS = 60e3;
  let lastTyped = null; // { m, at (ms) }
  function typedAnswer(since) {
    const t = lastTyped;
    lastTyped = null;
    if (!t || t.at > since || since - t.at > TYPED_MS || t.m.picked || t.m.cancelled) return null;
    if (messages.find(x => x.q?.id === t.m.reQ?.id)?.q.email || messages.some(x => x.replyTo === t.m.id && !x.midTurn)) return null;
    return t.m;
  }
  // Those Vega has read: typed in at rest, before its current turn began. One given to it during a turn
  // (never by the queue; Party's terminal can) isn't, so that turn's tell_user (about something else) can't answer it.
  const heard = m => { const t = live()?.turnAt; return !m.queued && !(t && Date.parse(m.deliveredAt || m.at) > t); };
  const answering = () => awaiting().filter(heard);
  // A turn of the user's: the hooks say so (server/turns.js), or without them, Vega owes a reply to a message it has read.
  // Anything else Vega does is its own work (a cycle, a review, a [Job board] or [Bulletin] line, a restart), a turn the
  // user didn't start, and what it says then is marked background: Home queues it behind a reply being read
  // With the hooks, the open turn says whose it is; between turns (or without them) Vega owes a reply to a message it has read, or is in
  // a turn Star Quest gave no reason for (the user's: the server's own prompts always carry one, server/reasons.js), as while a user's
  // turn winds down after its reply
  const userTurn = () => {
    const t = turns?.current();
    if (t) return t.user;
    const b = live();
    return answering().length > 0 || (!!b?.working && !b.turnReason);
  };
  const background = () => (userTurn() ? {} : { background: true });
  // A line Vega says during a turn the user started (a tell_user before its reply, a question, a note): bound to the message
  // whose turn it is, as the turn's reply will be (turnReply), so Home shows it under that message. midTurn: it answers
  // nothing (the message still waits for its reply); Home's working status and the typed answer's binding ignore it.
  // Lines of turns the user didn't start stay unbound
  const midTurn = () => {
    const t = turns?.current?.();
    const m = t?.user ? t.took.map(id => messages.find(x => x.id === id)).find(x => x && waits(x)) : null; // still waiting for its reply
    return m ? { replyTo: m.id, midTurn: true } : {};
  };
  // The steps of Vega's own turn, for Home's step paper ("What I'm doing"): each set_status and tool line of the turn
  // the user didn't start, kept for that turn only (at: its turnAt). Never in a message's step log, never the box's status
  let ownLog = { at: 0, steps: [] };
  function ownStep(body, now = Date.now()) {
    const b = live();
    if (!b?.working || userTurn()) return;
    if (ownLog.at !== b.turnAt) ownLog = { at: b.turnAt, steps: [] };
    if (ownLog.steps.at(-1)?.text !== body) ownLog.steps = [...ownLog.steps, { text: body, at: new Date(now).toISOString() }].slice(-MAX_STEPS);
  }
  // The turn of Vega's own under way: { steps }, the reason Star Quest started it first (server/reasons.js), then its steps; else null
  function own(b) {
    if (!b?.working || !b.turnAt || userTurn()) return null;
    const reason = { text: b.turnReason || REASON_OTHER, at: new Date(b.turnAt).toISOString() };
    return { steps: [reason, ...(ownLog.at === b.turnAt ? ownLog.steps.filter(s => Date.parse(s.at) >= b.turnAt) : [])] };
  }

  // What Vega is doing on its own (a cycle, a review, a [Job board] line): working, on no message of the user's,
  // and silent so far this turn (a line it said stays up in the box). Its latest set_status of this turn, timed from
  // it, or until there is one the reason Star Quest started the turn (server/reasons.js). A status from an earlier turn never counts. Else null.
  function activity(b) {
    const t = b?.turnAt;
    if (!b?.working || !t || answering().length) return null;
    if (messages.some(m => m.from === 'billion' && !m.screen && !m.notice && Date.parse(m.at) >= t)) return null;
    const own = said && said.at >= t ? said : null;
    return { text: own?.text || b.turnReason || REASON_OTHER, at: new Date(own?.at ?? t).toISOString() };
  }
  function status(now = Date.now()) {
    const b = live(), r = reachable();
    const waiting = awaiting();
    return {
      type: 'billion-status',
      text: said && now - said.at < STATUS_TTL_MS ? said.text : '',
      running: !!b,
      down: r && !b ? r.down : null, // its Claude Code exited and restarts at down.restartAt: { since, restartAt, attempt }
      working: !!b?.working,
      activity: activity(b), // { text, at }: its own work, no message of the user's pinned; text the turn's reason before its first status
      own: own(b), // { steps: [{ text, at }] }: the turn of its own under way, for the step paper, whether or not it has spoken
      quiet: !!b && answering().length > 0 && b.quietFor >= QUIET_MS, // stuck at a prompt, maybe: worth a look at its terminal
      dialog: b?.dialog ?? null, // stopped on a Claude Code dialog: { id, question, options, footer, since }
      account: account(), // a usage limit's pause ({ pausedUntil, limitLine }) or a logout ({ signedOut, authLine }), or null
      pending: r ? waiting.map(m => m.id) : [],
      currentRequest: waiting[0]?.id ?? null,
      progress: Object.fromEntries(waiting.map(m => [m.id, m.workDetails || []])),
    };
  }
  // Sent when it changed: every change and Vega's tick call it.
  function publish() {
    const s = status(), key = JSON.stringify(s);
    if (key !== lastStatus) { lastStatus = key; broadcast(s); }
  }
  // The files a line of Vega's carries (tell_user, notify_user, post_note: files), into the Backpack's store (not the bag) before the line is said:
  // { files } ([] for none) or { error }, and then nothing is said. card: the quest they belong to, if any.
  function hand(paths, card) {
    if (paths == null || (Array.isArray(paths) && !paths.length)) return { files: [] };
    if (!backpack) return { error: 'The Backpack is off, so files can\'t go with a message. Nothing was sent.' };
    const r = backpack.giveAll(paths, { from: 'Billion', ...(card ? { questId: card.id, questTitle: card.title } : {}) });
    return r.error ? r : { files: r.items.map(({ id, name, size, type }) => ({ id, name, size, type })) };
  }
  const withFiles = files => (files.length ? { files } : {});
  const checkText = text => {
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body) return { error: 'The message is empty.' };
    if (body.length > MAX_TEXT_CHARS) return { error: `The message is ${body.length} characters; keep it under ${MAX_TEXT_CHARS}.` };
    return { body };
  };
  // What a note is, in a reply's lead: its title, else its first words
  const noteAbout = m => {
    if (m.note.title) return m.note.title;
    const flat = m.text.replace(/\s+/g, ' ').trim();
    return flat.length > 60 ? `${flat.slice(0, 60).replace(/\s+\S*$/, '')}…` : flat; // cut between words
  };
  // Typed into Vega's terminal; queued in the thread until then. A reply to a note leads with
  // "Re note 4 (Email digest):", so Vega knows which note it is about. Attached files go on the end as
  // their paths, which Vega reads with its own file tools (Agent 007's withFiles).
  function deliver(m) {
    const paths = (m.files || []).map(f => backpack?.pathOf(f.id, f.name)).filter(Boolean);
    // Each path quoted: a name holding "), " or "(attached:" can't pass for words of the user's or another file
    const re = m.reNote && `Re note${m.reNote.num ? ` ${m.reNote.num}` : ''} (${m.reNote.about}):`;
    const words = [m.text, paths.length ? `(attached: ${paths.map(p => JSON.stringify(p)).join(', ')})` : ''].filter(Boolean).join(' ');
    // Said while an email draft was open with the user's changes in it: the changes ride along (emailAnswerLine)
    const d = m.draftEdit;
    const line = [PREFIX, re, d ? emailAnswerLine(d.n, d.draftId, words, d.edit) : words].filter(Boolean).join(' ');
    return reachable()?.send(line, {
      key: m.id,
      onDeliver: () => { delete m.queued; m.deliveredAt = new Date().toISOString(); lastTyped = null; put(m); turns?.delivered(m); publish(); },
    });
  }

  // A step in the log of the message Vega is on, and the status line
  function step(m, body, now, kind) {
    said = { text: body, at: now };
    if (m && m.workDetails?.at(-1)?.text !== body) {
      m.workDetails = [...(m.workDetails || []), { text: body, at: new Date(now).toISOString(), kind }].slice(-MAX_STEPS);
      save();
    }
  }

  const chat = {
    messages: () => messages,
    status,
    publish,
    useTurns(t) { turns = t; },
    // The user's messages Vega has been given and owes a reply to, oldest first: what a turn of theirs takes in
    given: () => awaiting().filter(m => !m.queued),

    // The user's message (chat-send). nonce: the same send retried is taken once. files: what the
    // page attached ([{ name, type, data }], planFiles); files alone, no words, is a message.
    // draft, edit: the open email draft's question id and the text in its editor, when the user changed it there
    // (Home sends them with a message said while the draft is up): the message carries the edited text to Vega.
    userSays(text, { answers, nonce, files: list, draft, edit } = {}) {
      const body = typeof text === 'string' ? text.trim() : '';
      const { files, error } = planFiles(list);
      if (error) return { error };
      if (!body && !files.length) return { error: 'The message is empty.' };
      if (files.length && (answers || !backpack)) return { error: answers ? 'Attach files to a message of your own, not to an answer.' : 'Attachments are off.' };
      if (body.length > MAX_USER_CHARS) return { error: `The message is over ${MAX_USER_CHARS} characters; send it in parts.` };
      const utterance = typeof nonce === 'string' && nonce ? `chat-${nonce}` : undefined;
      const seen = utterance && messages.find(m => m.utterance === utterance);
      if (seen) return { ok: true, id: seen.id, duplicate: true };
      // A reply to a note: a message of the user's like any other (it waits for Vega's reply), led by the note it is
      // about. The note stays open: it is the user's to clear, and they may reply more than once.
      const noted = answers && messages.find(x => x.note?.id === answers);
      if (noted && noted.note.status !== 'open') return { error: `That note was ${noted.note.status === 'done' ? 'cleared' : 'taken down'} already; to tell Vega something, use Home.` };
      if (answers && !noted) return chat.answer(answers, body, { typed: true, utterance, edit });
      const mail = !answers && draft && messages.find(x => x.q?.id === draft && x.q.email && x.q.status === 'open');
      const changed = mail ? plainEdit(mail.q.email, edit) : undefined;
      if (changed && changed.length > MAX_EMAIL_CHARS) return { error: `The email is ${changed.length} characters; keep it under ${MAX_EMAIL_CHARS}.` };
      const draftEdit = changed && { n: mail.q.n, draftId: mail.q.email.draftId, edit: changed };
      if (!reachable()) return { error: 'Vega is not running; start it, then send again.' };
      const id = randomUUID();
      const kept = files.length ? backpack.attach(files, { messageId: id, text: body }) : { items: [] };
      if (kept.error) return kept;
      if (changed) { mail.q = { ...mail.q, edit: changed }; put(mail); } // the draft's text on Home now (keptEdit's, on every device)
      const attached = kept.items.map(({ id: f, name, size, type }) => ({ id: f, name, size, type }));
      const reNote = noted && { id: noted.note.id, ...(noted.note.num ? { num: noted.note.num } : {}), about: noteAbout(noted) };
      const m = add({ id, from: 'owner', via: 'app', text: body, awaitsReply: true, queued: true, ...(reNote ? { reNote } : {}), ...(draftEdit ? { draftEdit } : {}), ...(attached.length ? { files: attached } : {}), ...(utterance ? { utterance } : {}) });
      deliver(m);
      publish();
      return { ok: true, id: m.id };
    },

    // Withdraw a message Vega hasn't been given yet (chat-cancel).
    cancel(id) {
      const m = messages.find(x => x.id === id && x.from === 'owner');
      if (!m) return { error: 'That message is gone.' };
      if (m.cancelled) return { ok: true };
      // Still marked queued but in no queue: queued before a restart, never typed
      if (!billion()?.cancel(id) && !m.queued) return { delivered: true, error: 'Already sent to Vega.' };
      delete m.queued;
      Object.assign(m, { cancelled: true, cancelledAt: new Date().toISOString(), awaitsReply: false });
      put(m);
      publish();
      return { ok: true };
    },

    // A choice tapped (waiting-answer), or typed (chat-send with answers): into Vega's terminal.
    // done: the Bulletin's Done or "1d", an answer that clears the item.
    // edit: an email draft's text as the user left it; sent with Send or Not now when it differs from Vega's.
    answer(qid, answer, { typed = false, utterance, done = false, edit } = {}) {
      let body = typeof answer === 'string' ? answer.trim() : '';
      if (!body) return { error: 'The answer is empty.' };
      if (body.length > MAX_USER_CHARS) return { error: `The answer is over ${MAX_USER_CHARS} characters; send it in parts.` };
      const m = messages.find(x => x.q?.id === qid);
      if (!m || m.q.status === 'dismissed') return { error: 'That question is gone.' };
      if (m.q.status === 'answered') return { error: `Q${m.q.n} was answered already: ${m.q.answer}` };
      if (m.q.status !== 'open') return { error: `Q${m.q.n} was left open when the next bulletin came; Vega asks again if it still needs it.` };
      const b = reachable();
      if (!b) return { error: 'Vega is not running' };
      const email = m.q.email;
      if (email && done) body = 'Not now'; // the Bulletin's Done on a draft: it stays a draft
      const changed = email ? plainEdit(email, edit) : undefined;
      if (changed && changed.length > MAX_EMAIL_CHARS) return { error: `The email is ${changed.length} characters; keep it under ${MAX_EMAIL_CHARS}.` };
      const flat = m.text.replace(/\s+/g, ' ');
      // The user's answer in the thread, at the time they gave it, led by what it answers (reQ, as reNote is): typed, tapped
      // (picked) or the Bulletin's Done alike. It awaits no reply: the Qn line typed in starts the turn (server/turns.js)
      // Typed in, it is marked deliveredAt: the turn its line opens replies to it when it took no message (turnReply)
      const own = () => {
        const mine = add({ from: 'owner', via: 'app', undelivered: true, text: body, re: m.q.n, reQ: { id: m.q.id, n: m.q.n, about: qAbout(m) }, ...(typed ? {} : { picked: true }), ...(done ? { done: true } : {}), ...(changed ? { edited: true } : {}), ...(utterance ? { utterance } : {}) });
        b.send(email ? `${PREFIX} ${emailAnswerLine(m.q.n, email.draftId, body, changed)}` : `${PREFIX} Q${m.q.n}: ${body} (re: "${flat.length > 60 ? `${flat.slice(0, 60).trimEnd()}…` : flat}")`,
          { key: mine.id, onDeliver: () => { delete mine.undelivered; mine.deliveredAt = new Date().toISOString(); lastTyped = { m: mine, at: Date.parse(mine.deliveredAt) }; put(mine); publish(); } });
      };
      // The user's own words on a draft don't decide it: only Send or Not now do, so it stays open with its choices
      // Its text is the user's edit from now on (Vega updates the Gmail draft to it), q.edit, on Home on every device
      if (email && !EMAIL_CHOICES.includes(body)) {
        if (changed) { m.q = { ...m.q, edit: changed }; put(m); }
        own();
        return { ok: true };
      }
      m.q = { ...m.q, status: 'answered', answer: body, answeredVia: 'app', answeredAt: new Date().toISOString(), ...(done ? { done: true } : {}), ...(changed ? { edit: changed } : {}) };
      put(m);
      own();
      return { ok: true };
    },

    dismiss(qid) {
      const m = messages.find(x => x.q?.id === qid);
      if (!m || m.q.status !== 'open') return { error: 'That question is gone.' };
      m.q = { ...m.q, status: 'dismissed' };
      put(m);
      return { ok: true };
    },

    // --- Vega's tools (server/mcp.js) ---

    // tell_user: answers the user message it names (reply_to, an id prefix), else the oldest it has.
    // sent_draft: the Gmail draft id of an email the user said Send to, now sent: its letters on Home say Sent.
    // files: paths on this machine to show with it (hand); quest: the card they are filed under.
    tellUser(text, replyTo, sentDraft, { files: paths, quest } = {}) {
      const { body, error } = checkText(text);
      if (error) return { error };
      const kept = hand(paths, quest);
      if (kept.error) return kept;
      let sent = null, sentNote = '';
      if (sentDraft != null) {
        const id = typeof sentDraft === 'string' ? sentDraft.trim() : '';
        sent = id && messages.findLast(m => m.q?.email?.draftId === id && m.q.status === 'answered' && m.q.answer === 'Send');
        if (!sent) sentNote = `sent_draft "${sentDraft}" matched no email the user said Send to, so no draft is marked sent.`;
      }
      const wanted = typeof replyTo === 'string' ? replyTo.trim().replace(/^#/, '') : '';
      // In a turn the user started, the turn's closing text is the reply (turnReply): a tell_user there is an earlier
      // part of it, said now and answering nothing, and a closing text that repeats it word for word becomes it
      const early = !!turns?.inUserTurn() && !wanted;
      const to = early ? null : wanted ? (wanted.length >= SHORT_ID_CHARS ? awaiting().find(m => m.id.startsWith(wanted)) : null) : answering()[0];
      if (to) { to.awaitsReply = false; put(to); }
      if (sent && !sent.q.sent) { sent.q = { ...sent.q, sent: new Date().toISOString() }; put(sent); }
      const line = add({ from: 'billion', text: body, ...(to || early ? {} : background()), ...(early ? midTurn() : {}), ...withFiles(kept.files), ...(sent ? { sentDraft: sent.q.email.draftId } : {}), ...(to ? { replyTo: to.id, ...(to.workDetails?.length ? { workDetails: to.workDetails } : {}) } : {}) });
      if (early) turns.told(line.id);
      publish();
      const notes = [wanted && !to ? `reply_to "${replyTo}" matched no message waiting for a reply, so this answers none of them.` : '', sentNote].filter(Boolean);
      return { ok: true, ...withFiles(kept.files), ...(notes.length ? { note: notes.join(' ') } : {}) };
    },

    // set_status: one line, and a step in the log of the message Vega is answering.
    setStatus(text, now = Date.now()) {
      if (typeof text !== 'string') return { error: 'text must be a string ("" clears it).' };
      const body = text.replace(/\s+/g, ' ').trim();
      if (body.length > MAX_STATUS_CHARS) return { error: `The status is ${body.length} characters; keep it to ${MAX_STATUS_CHARS}.` };
      if (body) { const m = answering()[0]; step(m, body, now, 'status'); if (!m) ownStep(body, now); } else said = null;
      publish();
      return { ok: true, cleared: !body };
    },

    // --- From Claude Code's hooks (server/turns.js) ---

    // A tool call in a turn the user started: its friendly line is the status, and a step in the log of the first
    // message the turn took in that still waits (took: their ids)
    toolStatus(line, took = [], now = Date.now()) {
      const body = String(line).replace(/\s+/g, ' ').trim().slice(0, MAX_STATUS_CHARS);
      if (!body) return;
      step(took.map(id => messages.find(m => m.id === id)).find(m => m && waits(m)) ?? null, body, now, 'tool');
      publish();
    },
    // A tool call in a turn the user didn't start: a step on the paper only (ownStep), never the status line
    ownToolStep(line, now = Date.now()) {
      const body = String(line).replace(/\s+/g, ' ').trim().slice(0, MAX_STATUS_CHARS);
      if (!body) return;
      ownStep(body, now);
      publish();
    },
    // A turn the user started ended with this text: the reply, saved as tell_user's is, answering every message the
    // turn took in (the first is its replyTo, with that message's step log). told: the turn's tell_user lines; one
    // with these very words becomes the reply instead of a second copy, where it stands. files: paths inside the
    // allowed folders. since: when the turn began. The reply goes in at its own time, after anything the turn said
    // before it (a question it asked comes first), so the thread's order is the true order: Home and the Log show it as it is.
    // images: the pictures localFiles read and sniffed ([{ path, name, type, buf }]), kept as those bytes.
    turnReply(text, { took = [], told = [], since = 0, files = [], images = [] } = {}) {
      let body = String(text).trim();
      if (body.length > MAX_REPLY_CHARS) body = `${body.slice(0, MAX_REPLY_CHARS).trimEnd()}…`;
      // One already in the store (the user's attachment) is shown as it is, in the bag or not; the rest are copied in, off the bag
      const have = files.map(p => backpack?.itemAt?.(p)).filter(Boolean).map(({ id, name, size, type }) => ({ id, name, size, type }));
      const fresh = files.filter(p => !backpack?.itemAt?.(p));
      let kept = hand(fresh.length ? fresh : null);
      if (kept.error) { console.error(`A file in Vega's reply could not go to the Backpack: ${kept.error}`); kept = { files: [] }; }
      let pics = images.length && backpack?.giveImages ? backpack.giveImages(images, { from: 'Billion' }) : { items: [] };
      if (pics.error) { console.error(`A picture in Vega's reply could not go to the Backpack: ${pics.error}`); pics = { items: [] }; }
      const shown = pics.items.map(({ id, name, size, type }) => ({ id, name, size, type }));
      kept = { files: [...shown, ...have, ...kept.files].filter((f, i, all) => all.findIndex(g => g.id === f.id) === i) };
      const targets = took.map(id => messages.find(m => m.id === id)).filter(m => m && m.awaitsReply && !m.cancelled);
      const answered = typedAnswer(since); // taken by this reply either way: a later turn never binds to it
      const to = targets[0] ?? answered;
      for (const m of targets) { m.awaitsReply = false; put(m); }
      const bound = to ? { replyTo: to.id, ...(to.workDetails?.length ? { workDetails: to.workDetails } : {}) } : {};
      const same = told.map(id => messages.find(m => m.id === id)).find(m => m && m.text.trim() === body);
      let m;
      // The reply: no longer a mid-turn line; its mid-turn binding goes with it when the reply answers nothing
      if (same) m = put({ ...Object.fromEntries(Object.entries(same).filter(([k]) => k !== 'midTurn' && !(k === 'replyTo' && same.midTurn && !to))), ...bound, ...((same.files || kept.files.length) ? { files: [...(same.files || []), ...kept.files] } : {}) });
      else m = add({ from: 'billion', text: body, ...withFiles(kept.files), ...bound });
      publish();
      return { ok: true, id: m.id };
    },
    // A turn the user started ended without its text: Home says to look at the terminal; nothing is answered
    noReply() {
      lastTyped = null; // the turn is over: its answer is no later turn's
      const m = add({ from: 'billion', text: NO_REPLY_TEXT, noReply: true });
      publish();
      return { ok: true, id: m.id };
    },

    // A question, shown at once, with choices to tap. The Bulletin (server/bulletin.js) passes its own
    // id, n (Q3), num (item 1) and project; called alone, it numbers it.
    // screen: the server's own notice about Vega's screen (a dialog it is stuck on), which Home shows live
    // instead, so it is never Vega's line on Home or in the Log.
    // email: an email draft's letters (checkEmail's), with Send and Not now as its choices.
    notifyUser(text, { choices, recommended, id = randomUUID(), n = chat.maxN() + 1, num, project, screen = false, email, files: paths, quest } = {}) {
      const q = checkQuestion(text, choices, recommended);
      if (q.error) return q;
      const kept = hand(paths, quest);
      if (kept.error) return kept;
      add({ from: 'billion', text: q.body, ...withFiles(kept.files), ...(screen ? { screen: true } : { ...background(), ...midTurn() }), q: { id, n, status: 'open', ...(q.choices ? { choices: q.choices, recommended: q.recommended } : {}), ...(num ? { num } : {}), ...(project ? { project } : {}), ...(email ? { email } : {}) } });
      return { ok: true, n, ...withFiles(kept.files) };
    },
    maxN: () => Math.max(0, ...messages.map(m => m.q?.n || 0)),

    // post_note's line (server/bulletin.js passes its id, number, project and title): Vega's words, which answer
    // none of the user's messages, with the note's state for the Log and the Bulletin.
    postNote(text, { id = randomUUID(), num, project, title, files: paths, quest } = {}) {
      const { body, error } = checkText(text);
      if (error) return { error };
      const kept = hand(paths, quest);
      if (kept.error) return kept;
      add({ from: 'billion', text: title ? `**${title.replace(/\*/g, '')}**\n\n${body}` : body, ...background(), ...midTurn(), ...withFiles(kept.files), note: { id, status: 'open', ...(num ? { num } : {}), ...(project ? { project } : {}), ...(title ? { title } : {}) } });
      publish();
      return { ok: true, ...withFiles(kept.files) };
    },
    // Done on a note (status done), or Vega's drop_item (dismissed). Vega isn't told: a note wants no answer.
    closeNote(id, status = 'done') {
      const m = messages.find(x => x.note?.id === id);
      if (!m) return { error: 'That note is gone.' };
      if (m.note.status === 'open') { m.note = { ...m.note, status, ...(status === 'done' ? { done: true, doneAt: new Date().toISOString() } : {}) }; put(m); }
      return { ok: true };
    },
    // A question the next bulletin consolidated: no longer open on Home either.
    closeQuestion(qid, status) {
      const m = messages.find(x => x.q?.id === qid);
      if (m && m.q.status === 'open') { m.q = { ...m.q, status }; put(m); }
    },

    // A new Vega: messages still marked queued were in the old one's queue, which went with it.
    requeue() { for (const m of messages) if (m.from === 'owner' && m.queued && !m.cancelled) deliver(m); },
  };
  return chat;
}
