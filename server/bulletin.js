// The Bulletin: one place that collects everything Vega has asked or told
// the user that is still open, so nothing is buried in the Log. Ported from
// Agent 007's rounds (server/rounds.js and the rounds half of server/owner.js),
// cut down to the app, and then turned around: Agent 007 (and Star Quest
// before this) held questions back for the next round; here nothing waits.
//
// Two kinds of item, both said in chat (Home's box and the Log) the moment
// Vega makes them, and both listed here, under their project, until they
// are closed:
// - a question (notify_user): a numbered question in the thread (Q3), with
//   choices, answered on Home or here; closed when answered, Done or dropped.
// - a note (post_note): something worth finding again that needs no answer
//   (the email digest, the evening picks, a reminder); closed with Done.
// Each open item has a number on the paper (item 1, 2…: the smallest free one,
// so "1d" stays short) besides a question's Qn. Neither changes while the item
// is open, so "note 4" and "Re note 4" mean the same note from one edition to
// the next (an item's number is free again once it has folded away).
//
// The page lists questions apart from notes: every open question in one list,
// in Vega's order (urgency, then rank), then the notes. view() marks a
// question recent when it was asked since the edition before the one on the
// paper (so one asked during the Daily routine that released it counts): the
// page tags it New, in its ranked place.
//
// A note can belong to a series (post_note's series, "email-digest") or name
// the note it replaces (replaces: 4): posting it takes the earlier open note
// of that series off the paper (status replaced; the Log keeps it), so a digest
// never stacks on yesterday's.
//
// A bulletin (an "edition") is now a summary moment, not a gate. Vega's
// release_bulletin (at the end of its Daily routine) writes the brief and starts
// a new edition: what was answered or cleared since the last one folds into the
// past list under it, everything still open stays on the paper, and what came
// after the edition is marked new. Who starts an edition is `bulletinTimes` in
// config.json: "billion" (the default), with the server stepping in only when
// nothing went out for SAFETY_MS while new items came; a list of times
// ("08:30", "15:30") is the server's clock; [] is no editions (the paper is
// still the list of open items). Nothing is consolidated on its own any more:
// an unanswered item stays open until the user or Vega closes it, and the
// [Bulletin] line names the ones open since before the last edition, so Vega
// can drop what no longer matters (drop_item).
//
// The thread (chat.js) is the truth for a question's answer and a note's Done:
// chat's onQuestion hook copies the outcome back here (sync).
//
// bulletins.json: { lastAt, brief, edition, open: [item], closed: [item], past: [edition] }
//   edition: { id: "2026-11-08 08:30" (wall time), at, releasedAt, prevAt (the edition before's releasedAt, or null), brief?, early?,
//            by?: billion | safety, items? (past only) }. A file from before prevAt gets prevAt null on load (the past folds
//            can't tell when the edition before went out), so its open questions are all new until the next edition.
//   item: { id (the thread's), kind: question | note, n? (Q3), num (item 1), project, urgency?, rank?, title?, text,
//           choices?, recommended?, at, status: open | answered | done | dismissed | replaced | consolidated (before this design), answer?, done?, series?, replacedBy?,
//           email? (an email draft, show_email_draft: a question numbered Qn like any other, its choices Send and Not now) }
import { REASON_BULLETIN } from './reasons.js';
import { randomUUID } from 'crypto';
import { readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import { checkEmail, checkQuestion, EMAIL_CHOICES } from './chat.js';

export const BILLION = 'billion'; // bulletinTimes: Vega starts each edition, no fixed times
export const DEFAULT_TIMES = BILLION;
export const SAFETY_MS = 12 * 3600e3; // Vega mode: new items this long since the last edition, and the server starts one
export const GRACE_MS = 60 * 60e3; // ...and the oldest of them has waited this long (Vega's own routine posts, then releases, within minutes)
export const MAX_BRIEF_CHARS = 600;
export const MAX_TITLE_CHARS = 120;
export const SERIES = /^[a-z0-9][a-z0-9-]{0,59}$/; // post_note's series: "email-digest"
export const URGENCIES = ['blocking', 'normal', 'low'];
const PAST_KEPT = 60; // a month of two a day
const CLOSED_KEPT = 200; // on the paper since the last edition (with no editions, the latest)
const SLOT = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const pad = n => String(n).padStart(2, '0');

// config.json's bulletinTimes: "billion" (the default, also when missing), or fixed times
// ["08:30", "15:30"]; [] turns editions off (the open items are still listed).
// A list with nothing valid in it is a typo, so the default.
export function bulletinTimes(given) {
  if (!Array.isArray(given)) return DEFAULT_TIMES;
  const valid = given.filter(s => typeof s === 'string' && SLOT.test(s.trim())).map(s => s.trim().padStart(5, '0'));
  return given.length === 0 ? [] : valid.length ? [...new Set(valid)].sort() : DEFAULT_TIMES;
}

// The bulletin times of yesterday, today and tomorrow on this machine's clock, in order.
// ponytail: the server's own zone; Agent 007's roundsTimeZone when the user travels.
function slotsAround(now, times) {
  const out = [];
  for (const days of [-1, 0, 1, 2]) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + days);
    for (const t of times) {
      const [h, m] = t.split(':').map(Number);
      const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
      out.push({ at, id: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${t}` });
    }
  }
  return out;
}
export const nextSlot = (after, times) => slotsAround(after, times).find(s => s.at > after) ?? null;
export const lastSlot = (now, times) => slotsAround(now, times).filter(s => s.at <= now).at(-1) ?? null;
// An edition started now (by Vega, the user or the safety net): named for its wall time
export function slotAt(t) {
  const d = new Date(t);
  return { at: t, id: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
export const titleOf = id => { const h = +String(id).slice(11, 13); return `${h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening'} Bulletin`; };

// Blocking, normal, low; then Vega's rank (1 first, ranked before unranked);
// then the newest, since Vega's latest thinking is what it most wants seen. As Agent 007's byPriority.
const ORDER = { blocking: 0, normal: 1, low: 2 };
export const byPriority = (a, b) => (ORDER[a.urgency] ?? 1) - (ORDER[b.urgency] ?? 1)
  || (a.rank ?? Infinity) - (b.rank ?? Infinity) || String(b.at).localeCompare(String(a.at));
// The open items as the paper shows them: one order across every project, by priority (the page groups only the notes by project)
export const ordered = items => [...items].sort(byPriority);
export const MAX_RANKED = 99;

const label = i => (i.kind === 'note' ? `note ${i.num}` : `item ${i.num} (Q${i.n})`);
const list = items => items.map(label).join(', ');

// chat: createChat's. times: bulletinTimes(). now: the clock, for the tests.
// routine: () => ISO of the next run of Vega's Daily routine, or null (Vega mode's "next" line).
export function createBulletin({ configDir, chat, billion = () => null, broadcast = () => {}, times = DEFAULT_TIMES, now = Date.now, routine = () => null, safetyMs = SAFETY_MS, graceMs = GRACE_MS }) {
  const file = join(configDir, 'bulletins.json');
  let state = {};
  try { state = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  if (!state || typeof state !== 'object' || Array.isArray(state)) state = {};
  const mode = times === BILLION ? BILLION : times.length ? 'clock' : 'off';
  const on = mode !== 'off';
  const clockTimes = mode === 'clock' ? times : [];
  let lastSent = '';

  function save() {
    state.past = state.past.slice(0, PAST_KEPT);
    state.closed = state.closed.slice(0, CLOSED_KEPT);
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (err) { console.error('Could not save the bulletins:', err.message); }
  }
  // The next edition the user should expect: after now and after the last one (one started early has gone)
  // (Vega mode has none: Vega starts it)
  const coming = () => (mode === 'clock' ? nextSlot(Math.max(now(), Date.parse(state.lastAt) || 0), clockTimes) : null);
  // ...never one already past (a schedule not yet moved on): no time rather than a wrong one
  const routineAt = () => { if (mode !== BILLION) return null; try { const r = routine(); return r && Date.parse(r) > now() ? r : null; } catch { return null; } };
  const since = () => Date.parse(state.edition?.releasedAt) || 0;
  // Recent (tagged New) questions are those after the edition before the one on the paper (all of them before a second edition)
  const recentAfter = () => Date.parse(state.edition?.prevAt) || 0;
  const strip = ({ urgency, rank, ...i }) => i;
  // On the paper now: urgency and rank stay, so the page keeps a closed question in its place a moment (byPriority)
  const paper = ({ urgency, rank, ...i }) => ({ ...i, ...(urgency && urgency !== 'normal' ? { urgency } : {}), ...(rank ? { rank } : {}) });
  const titled = e => ({ ...e, title: e.id ? titleOf(e.id) : 'Bulletin' });
  // What a page gets: the edition on the paper with every open item (new since it, marked), then what closed since; the past editions
  function view() {
    const t = since(), r = recentAfter(), e = state.edition ?? { id: null };
    const mark = i => ({ ...paper(i), ...(t && Date.parse(i.at) > t ? { fresh: true } : {}), ...(!r || Date.parse(i.at) > r ? { recent: true } : {}) });
    const { prevAt, ...shown } = e;
    const items = [...ordered(state.open).map(mark), ...state.closed.map(mark)];
    return { type: 'bulletin-state', on, mode, times, next: coming()?.id ?? null, routineAt: routineAt(), current: { ...titled(shown), items }, past: state.past.map(({ prevAt, ...p }) => ({ ...titled(p), items: p.items.map(strip) })) };
  }
  function publish() {
    const v = view(), key = JSON.stringify(v);
    if (key !== lastSent) { lastSent = key; broadcast(v); }
  }
  const everything = () => [...state.open, ...state.closed, ...state.past.flatMap(p => p.items)];
  const nextN = () => Math.max(chat.maxN(), ...everything().map(i => i.n || 0)) + 1;
  // The smallest number not on the paper now, open or closed since the edition, so "2d" never means two things
  function freeNum() {
    const used = new Set([...state.open, ...state.closed].map(i => i.num));
    let k = 1;
    while (used.has(k)) k++;
    return k;
  }
  // A line for Vega, queued while it is down between restarts. ponytail: dropped with BILLION=0 or across a server restart; Agent 007 keeps it in rounds.json.
  const tellBillion = line => billion()?.send(line, { reason: REASON_BULLETIN });
  const ask = i => chat.notifyUser(i.text, { choices: i.choices, recommended: i.recommended, id: i.id, n: i.n, num: i.num, project: i.project, screen: !!i.screen });

  // bulletins.json from before notes: { queue, current, past } with bulletins of questions. What was on the paper stays,
  // and what was still queued (never seen) is asked now, as every question is.
  if (state.current || state.queue) {
    const cur = state.current?.items ? state.current : { id: null, items: [] };
    const asQuestion = i => ({ kind: 'question', ...i });
    state.edition = cur.id ? { id: cur.id, at: cur.at, releasedAt: cur.releasedAt ?? cur.at, ...(cur.brief ? { brief: cur.brief } : {}), ...(cur.early ? { early: true } : {}), ...(cur.by ? { by: cur.by } : {}) } : null;
    state.open = cur.items.filter(i => i.status === 'open').map(({ outside, ...i }) => asQuestion(i));
    state.closed = cur.items.filter(i => i.status !== 'open').map(({ outside, ...i }) => asQuestion(i));
    state.past = (Array.isArray(state.past) ? state.past : []).map(p => ({ ...p, items: (p.items || []).map(asQuestion) }));
    const queued = Array.isArray(state.queue) ? state.queue : [];
    delete state.current; delete state.queue;
    for (const q of queued.sort(byPriority)) {
      const i = { ...asQuestion(q), status: 'open', num: freeNum() };
      state.open.push(i);
      ask(i);
    }
    save();
  }
  state.open = Array.isArray(state.open) ? state.open : [];
  state.closed = Array.isArray(state.closed) ? state.closed : [];
  state.past = Array.isArray(state.past) ? state.past : [];
  state.edition = state.edition?.id ? state.edition : null;
  // An edition from before prevAt: when the one before it went out isn't known (a fold is made only when something closed,
  // and keeps the slot's time, not the release), so nothing is guessed: every open question is new until the next edition
  if (state.edition && !('prevAt' in state.edition)) { state.edition.prevAt = null; save(); }

  // by: billion (release_bulletin) or safety (the server, after SAFETY_MS); early: the user's "Start it now"
  function release(slot, { early = false, by = null } = {}) {
    const at = new Date(now()).toISOString();
    const prev = state.edition, before = since();
    // What closed since the last edition folds away under it (before the first edition, under the time it began). A replaced
    // note goes: it left the paper when its successor came, and the Log keeps it
    state.closed = state.closed.filter(i => i.status !== 'replaced');
    if (state.closed.length) {
      const first = state.closed.map(i => Date.parse(i.at)).filter(Boolean).sort((a, b) => a - b)[0] ?? now();
      state.past.unshift({ ...(prev ?? slotAt(first)), ...(prev ? {} : { at: new Date(first).toISOString() }), items: state.closed });
      delete state.past[0].releasedAt;
      state.closed = [];
    }
    // Numbers stay as they are (Qn and note n are how answers and replies route); a new item takes the smallest free number
    const stale = prev ? ordered(state.open).filter(i => Date.parse(i.at) <= before) : [];
    const fresh = state.open.filter(i => Date.parse(i.at) > before);
    // The brief: the one queued for this release; one the user or the safety net starts keeps Vega's latest summary on top
    const brief = state.brief ?? (by !== 'billion' ? prev?.brief : undefined);
    state.edition = { id: slot.id, at: new Date(slot.at).toISOString(), releasedAt: at, prevAt: prev?.releasedAt ?? null, ...(brief ? { brief } : {}), ...(early ? { early: true } : {}), ...(by ? { by } : {}) };
    delete state.brief;
    state.lastAt = state.edition.at;
    save();
    publish();
    const open = state.open.length;
    const how = early ? (mode === BILLION ? ', started by the user,' : ', started early by the user,')
      : by === 'safety' ? `, started by the server because nothing went out for ${Math.round(safetyMs / 3600e3)} hours while new items came (is your Daily routine running? It should end with release_bulletin),` : '';
    // Vega's own release_bulletin hears it in the tool's reply
    if (by !== 'billion') {
      tellBillion(`[Bulletin] The ${titleOf(slot.id)} (${slot.id})${how} is out with ${open} open item${open === 1 ? '' : 's'}`
        + `${fresh.length ? `, ${fresh.length} new since the last` : ''}`
        + `${stale.length ? `; open since before the last bulletin: ${list(stale)}. drop_item what no longer matters` : ''}.`);
    }
    return { ok: true, id: slot.id, title: titleOf(slot.id), open, fresh: fresh.length, stale: stale.map(strip) };
  }

  // Done or a drop: a closed item moves off the open list, to the top of what closed since the edition
  function settle(i, fields) {
    Object.assign(i, fields);
    const k = state.open.indexOf(i);
    if (k >= 0) { state.open.splice(k, 1); state.closed.unshift(i); }
  }
  const find = ({ item, q, id } = {}) => state.open.find(x => (id ? x.id === id : q != null ? x.kind !== 'note' && x.n === q : x.num === item));

  const api = {
    view,
    publish,

    // notify_user: a question, said in chat now and listed here until answered. { ok, n, num, project, open }
    // screen: the server's notice that Vega is stuck on a Claude Code dialog (server/index.js), not Vega's question
    // files, quest: what Vega shows with it (chat.js hand); the item keeps the Backpack store's copies (off the bag) to show them too
    // title: a short line over its words (the Money alerts' "A big charge"), as a note's and an email's
    notify(text, { choices, recommended, project, urgency, rank, screen = false, files, quest, title } = {}) {
      const q = checkQuestion(text, choices, recommended);
      if (q.error) return q;
      urgency ??= 'normal';
      if (!URGENCIES.includes(urgency)) return { error: `urgency must be "blocking", "normal" or "low", not ${JSON.stringify(urgency)}.` };
      if (project != null && (typeof project !== 'string' || project.length > 200)) return { error: 'project must be the project\'s name (up to 200 characters), or "general".' };
      if (rank != null && !(Number.isInteger(rank) && rank >= 1 && rank <= 99)) return { error: 'rank must be a whole number from 1 (first) to 99.' };
      if (title != null && (typeof title !== 'string' || title.trim().length > MAX_TITLE_CHARS)) return { error: `title must be a line of up to ${MAX_TITLE_CHARS} characters.` };
      const item = { id: randomUUID(), kind: 'question', n: nextN(), num: freeNum(), project: project?.trim() || 'general', urgency, ...(rank ? { rank } : {}), ...(screen ? { screen: true } : {}), ...(title?.trim() ? { title: title.trim().replace(/\s+/g, ' ') } : {}), text: q.body, ...(q.choices ? { choices: q.choices, recommended: q.recommended } : {}), at: new Date(now()).toISOString(), status: 'open' };
      const r = chat.notifyUser(item.text, { choices: item.choices, recommended: item.recommended, id: item.id, n: item.n, num: item.num, project: item.project, screen: !!item.screen, files, quest });
      if (r.error) return r;
      if (r.files?.length) item.files = r.files;
      state.open.push(item);
      save();
      publish();
      return { ok: true, id: item.id, n: item.n, num: item.num, project: item.project, open: state.open.length, ...(item.files ? { files: item.files } : {}) };
    },

    // show_email_draft: an email draft, a question (Qn) whose answer is Send or Not now, said in chat now with its letters
    // (the email it answers, if any, and the draft) and listed here until answered. { ok, n, num, project, open }
    email(args = {}) {
      const e = checkEmail(args);
      if (e.error) return e;
      const { project } = args;
      if (project != null && (typeof project !== 'string' || project.length > 200)) return { error: 'project must be the project\'s name (up to 200 characters), or "general".' };
      const title = `Email to ${e.email.draft.to}: ${e.email.draft.subject}`;
      const item = { id: randomUUID(), kind: 'question', n: nextN(), num: freeNum(), project: project?.trim() || 'general', urgency: 'normal',
        title: title.length > MAX_TITLE_CHARS ? `${title.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : title,
        text: e.line, choices: EMAIL_CHOICES, recommended: EMAIL_CHOICES[0], email: e.email, at: new Date(now()).toISOString(), status: 'open' };
      const r = chat.notifyUser(item.text, { choices: item.choices, recommended: item.recommended, id: item.id, n: item.n, num: item.num, project: item.project, email: item.email });
      if (r.error) return r;
      state.open.push(item);
      save();
      publish();
      return { ok: true, n: item.n, num: item.num, project: item.project, open: state.open.length };
    },

    // post_note: said in chat now (as a tell_user is, answering none of the user's messages) and listed here until Done.
    // series ("email-digest") or replaces (a note's number): the earlier open note of the series, or that note, comes off the paper.
    note(text, { project, title, files, quest, series, replaces } = {}) {
      const q = checkQuestion(text);
      if (q.error) return q;
      if (project != null && (typeof project !== 'string' || project.length > 200)) return { error: 'project must be the project\'s name (up to 200 characters), or "general".' };
      if (title != null && (typeof title !== 'string' || title.trim().length > MAX_TITLE_CHARS)) return { error: `title must be a line of up to ${MAX_TITLE_CHARS} characters.` };
      const key = typeof series === 'string' ? series.trim().toLowerCase() : series;
      if (key != null && key !== '' && (typeof key !== 'string' || !SERIES.test(key))) return { error: 'series must be a short key of letters, digits and dashes, e.g. "email-digest".' };
      if (replaces != null && !(Number.isInteger(replaces) && replaces >= 1)) return { error: 'replaces must be the number of the note it replaces, e.g. 4.' };
      const named = replaces != null ? state.open.find(i => i.kind === 'note' && i.num === replaces) : null;
      if (replaces != null && !named) return { error: `Nothing open is note ${replaces}: list_bulletin shows the open notes. Post it without replaces, or with a series.` };
      const old = state.open.filter(i => i.kind === 'note' && (i === named || (key && i.series === key)));
      const item = { id: randomUUID(), kind: 'note', num: freeNum(), project: project?.trim() || 'general', ...(title?.trim() ? { title: title.trim().replace(/\s+/g, ' ') } : {}), ...(key ? { series: key } : {}), text: q.body, at: new Date(now()).toISOString(), status: 'open' };
      const r = chat.postNote(item.text, { id: item.id, num: item.num, project: item.project, title: item.title, files, quest });
      if (r.error) return r;
      if (r.files?.length) item.files = r.files;
      state.open.push(item);
      // Its predecessors leave the paper; the thread keeps them (the Log), closed as replaced
      for (const i of old) {
        chat.closeNote(i.id, 'replaced');
        if (i.status === 'open') settle(i, { status: 'replaced' }); // cut off the thread's end: closed here all the same
        i.replacedBy = item.num;
      }
      save();
      publish();
      return { ok: true, id: item.id, num: item.num, project: item.project, open: state.open.length, ...(old.length ? { replaced: old.map(i => i.num) } : {}), ...(item.files ? { files: item.files } : {}) };
    },

    // list_bulletin: what is open on the user's paper, in the paper's order: the questions in one order across projects, then the notes.
    list() {
      const items = ordered(state.open);
      return { questions: items.filter(i => i.kind !== 'note'), notes: items.filter(i => i.kind === 'note'), edition: state.edition?.id ?? null, since: since() ? state.edition.releasedAt : null, recentAfter: state.edition?.prevAt ?? null, mode, next: coming()?.id ?? null };
    },

    // Whether the item with this id is still open on the paper
    isOpen: id => state.open.some(i => i.id === id),

    // drop_item: Vega takes back an open question or note it no longer needs: item (its number on the paper), q (3 for Q3) or id.
    drop(which = {}) {
      const i = find(which);
      if (!i) {
        const seen = which.q != null && everything().find(x => x.n === which.q);
        return { error: seen ? `Q${seen.n} is closed already (${seen.status}).` : `Nothing open is ${which.id ? `item ${which.id}` : which.q != null ? `Q${which.q}` : `item ${which.item}`}.` };
      }
      if (i.kind === 'note') chat.closeNote(i.id, 'dismissed');
      else chat.dismiss(i.id);
      if (i.status === 'open') settle(i, { status: 'dismissed' }); // not in the thread (cut off its end): closed here all the same
      save();
      publish();
      return { ok: true, kind: i.kind, num: i.num, n: i.n };
    },

    // rank_questions: Vega re-orders the open questions, most pressing first. order: [{ q, urgency? }]; each named one takes
    // its place in the list as its rank (1 first) and, if given, a new urgency. The ones left out keep their urgency and lose
    // their rank, so they come after the ranked ones of the same urgency. All or nothing: one bad entry and nothing changes.
    rank(order) {
      if (!Array.isArray(order) || !order.length) return { error: 'order must list at least one open question: [{ q: 12 }, { q: 9 }].' };
      if (order.length > MAX_RANKED) return { error: `order can rank up to ${MAX_RANKED} questions.` };
      const picked = [], bad = [];
      for (const [k, e] of order.entries()) {
        const q = e?.q;
        if (!Number.isInteger(q) || q < 1) return { error: `Entry ${k + 1} needs q, a question's number (12 for Q12).` };
        if (e.urgency != null && !URGENCIES.includes(e.urgency)) return { error: `Q${q}: urgency must be "blocking", "normal" or "low", not ${JSON.stringify(e.urgency)}.` };
        if (picked.some(x => x.q === q)) return { error: `Q${q} is listed twice; name each question once.` };
        const i = state.open.find(x => x.kind !== 'note' && x.n === q);
        if (!i) {
          const seen = everything().find(x => x.kind !== 'note' && x.n === q);
          bad.push(seen ? `Q${q} is closed already (${seen.status})` : `Q${q} is not on the Bulletin`);
        }
        picked.push({ q, i, urgency: e.urgency });
      }
      if (bad.length) return { error: `${bad.join('; ')}. Nothing was re-ranked: list_bulletin shows the open questions.` };
      const named = new Set(picked.map(x => x.i));
      for (const i of state.open) if (i.kind !== 'note' && !named.has(i)) delete i.rank;
      picked.forEach(({ i, urgency }, k) => { i.rank = k + 1; if (urgency) i.urgency = urgency; });
      save();
      publish();
      return { ok: true, order: ordered(state.open).filter(i => i.kind !== 'note').map(i => ({ q: i.n, num: i.num, project: i.project, urgency: i.urgency ?? 'normal', ...(i.rank ? { rank: i.rank } : {}) })) };
    },

    // set_round_brief: for the next edition (kept until it goes out) or the one on the paper now. "" clears it.
    setBrief(text, which = 'next') {
      if (typeof text !== 'string') return { error: 'text must be a string ("" clears the brief).' };
      const body = text.trim();
      if (body.length > MAX_BRIEF_CHARS) return { error: `The brief is ${body.length} characters; keep it to ${MAX_BRIEF_CHARS}.` };
      if (which !== 'next' && which !== 'current') return { error: 'round must be "next" or "current".' };
      if (which === 'current' && !state.edition) return { error: 'No bulletin has gone out yet; set the brief for the next one.' };
      const target = which === 'current' ? state.edition : state;
      if (body) target.brief = body; else delete target.brief;
      save();
      publish();
      return { ok: true, which, cleared: !body };
    },

    // Done on items, or "1d 3d": a question's Done is an answer Vega reads ("[User via app] Q3: Done (re: …)");
    // a note's is the user's alone, so it works while Vega is down too.
    done(ids) {
      const list = (Array.isArray(ids) ? ids : [ids]).map(id => [...state.open, ...state.closed].find(i => i.id === id));
      if (!list.length || list.some(i => !i)) return { error: 'That item is not on the Bulletin.' };
      for (const i of list) {
        if (i.status !== 'open') continue;
        const r = i.kind === 'note' ? chat.closeNote(i.id, 'done') : chat.answer(i.id, 'Done', { done: true });
        if (r.error) return r;
        if (i.status === 'open') settle(i, { status: 'done', done: true }); // a note cut off the thread's end
      }
      save();
      publish();
      return { ok: true };
    },

    // "Start the bulletin now": the next edition, now, under the same rules. On the clock its time is then taken.
    startNow() {
      if (!on) return { error: 'Bulletins are off (bulletinTimes: [] in config.json): the paper is simply everything open.' };
      return release(mode === BILLION ? slotAt(now()) : coming(), { early: true });
    },

    // release_bulletin: Vega's, at the end of its Daily routine. The brief, if given, then an edition now,
    // named for the time of day. On fixed times it is an extra one; the next time still comes.
    releaseNow({ brief } = {}) {
      if (!on) return { error: 'Bulletins are off (bulletinTimes: [] in config.json): the paper is simply everything open.' };
      if (brief != null) {
        const r = api.setBrief(brief);
        if (r.error) return r;
      }
      return release(slotAt(now()), { by: 'billion' });
    },

    // The server's tick: the edition that has come due. The first start only notes the time,
    // so a bulletin already past today isn't released on the spot: the next one is.
    // In Vega mode the clock never starts one: only the safety net does, when items came after the last
    // edition and SAFETY_MS has passed since it (or the first start) and the oldest of those items has waited GRACE_MS, because Vega is down or stuck.
    tick() {
      if (!on) return null;
      if (!state.lastAt) { state.lastAt = new Date(now()).toISOString(); save(); }
      if (mode === BILLION) {
        const last = Date.parse(state.lastAt);
        // The oldest item newer than the last edition: it must have waited a grace period, so a routine mid-run isn't cut in on
        const oldest = Math.min(...state.open.map(i => Date.parse(i.at)).filter(t => t > last));
        const result = now() - oldest >= graceMs && now() - last >= safetyMs ? release(slotAt(now()), { by: 'safety' }) : null;
        publish(); // the routine's next run moves with the quest log
        return result;
      }
      const due = lastSlot(now(), clockTimes);
      const result = due && due.at > Date.parse(state.lastAt) ? release(due) : null;
      publish(); // the next time moves on with the clock
      return result;
    },

    // chat.js's onQuestion: a question was answered or dismissed, or a note cleared (here or on Home); copy the outcome.
    sync(x) {
      const i = everything().find(y => y.id === x.id);
      if (!i || (i.status === x.status && i.answer === x.answer)) return;
      const fields = { status: x.status, ...(x.answer ? { answer: x.answer } : {}), ...(x.done ? { done: true } : {}) };
      if (x.status === 'open') Object.assign(i, fields);
      else settle(i, fields);
      save();
      publish();
    },
  };
  return api;
}
