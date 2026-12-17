// The Backpack's Items: the user's files. The user attaches them on Home (they
// ride on chat-send, and Vega gets their paths with the message, as Agent
// 007's chat attachments do: server/owner.js planChatFiles, withFiles); Vega
// and the workers hand files to the user with give_user_file. Each one is
// copied to attachments/<item id>/<name> in the config dir, owner-only, and
// listed in backpack.json. Deleting removes its folder from disk and its line from the list; the
// archivedAt items older versions left (off the page, still on disk) stay as they are until deleted.
//
// One store, two kinds of item. shown: true is in the bag, what the Backpack page lists: what the user sent, and
// what Vega handed over with give_user_file to keep. shown: false is passing material, kept and served by the same
// route but off the page: a worker's give_user_file (its quest's card on the Quests page lists it, for review) and
// the pictures that only ride on a line of Vega's (tell_user, notify_user, post_note files; a closing message's).
// Nothing expires them yet: they stay on disk until deleted.
//
// An item: { id, name, size, type, at, from: 'owner' | 'Billion' (the character, shown as Vega) | a worker's name,
// shown, questId?, questTitle?, messageId?, why?, archivedAt? }. why: the words the user's message carried with it,
// or the line Vega or a worker gave with give_user_file; the file's detail view on the Backpack shows it.
import { randomUUID } from 'crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { isAbsolute, join, resolve, sep } from 'path';

export const MAX_FILES = 10;                   // per message
export const MAX_FILE_BYTES = 25 * 1024 * 1024; // per file, and per message
const MAX_NAME = 120;
const MAX_REMOVE = 1000; // ids in one delete
const MAX_WHY = 500;     // characters of why it came, kept
const why = s => (typeof s === 'string' && s.trim() ? { why: s.trim().slice(0, MAX_WHY) } : {});

// The media type a file's name says, for the page to tell a picture from other files ('' when it doesn't say)
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html', zip: 'application/zip', mp4: 'video/mp4', mov: 'video/quicktime' };
export const typeOf = name => TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()] ?? '';

// A file name as it is stored: no separator or control character survives, so join() can't climb out
// of the item's folder, and a name with no letter or digit is refused (Agent 007's uploadName). Line and
// paragraph separators and bidi controls go too: the name is typed into Vega's turn.
export function storedName(raw) {
  const name = String(raw ?? '').replace(/[/\\\x00-\x1f\x7f\x85\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, '_').trim().slice(0, MAX_NAME);
  return /[a-zA-Z0-9]/.test(name) && name !== '.' && name !== '..' ? { name } : { error: `Unusable file name "${String(raw ?? '').slice(0, 60)}".` };
}

// The files a chat-send carried ([{ name, type, data: base64 }]), decoded and checked, nothing written.
// { files: [{ name, type, buf }] } or { error }.
export function planFiles(list) {
  if (list == null) return { files: [] };
  if (!Array.isArray(list)) return { error: 'The attachments are not a list.' };
  if (list.length > MAX_FILES) return { error: `At most ${MAX_FILES} files a message.` };
  const files = [];
  let total = 0;
  for (const item of list) {
    const n = storedName(item?.name);
    if (n.error) return n;
    if (typeof item.data !== 'string') return { error: `${n.name} has no contents.` };
    const buf = Buffer.from(item.data, 'base64');
    total += buf.length;
    if (buf.length > MAX_FILE_BYTES || total > MAX_FILE_BYTES) return { error: `${n.name} is too large: a message carries up to 25 MB.` };
    const type = typeof item.type === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(item.type) ? item.type.slice(0, 100) : '';
    files.push({ name: n.name, type, buf });
  }
  return { files };
}

// noteOf: a chat message's text by id, for the files attached before why was kept
export function createBackpack({ configDir, broadcast = () => {}, now = Date.now, noteOf = () => null }) {
  const file = join(configDir, 'backpack.json'), dir = resolve(configDir, 'attachments');
  let items = [];
  try { items = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  if (!Array.isArray(items)) items = [];
  if (items.some(i => i && typeof i.shown !== 'boolean')) {
    const carried = carriedBy(configDir);
    for (const i of items) if (i && typeof i.shown !== 'boolean') i.shown = shownBefore(i, carried);
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(items, null, 1), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (err) { console.error('Could not save the Backpack:', err.message); }
  }

  function save() {
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(items, null, 1), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (err) { console.error('Could not save the Backpack:', err.message); }
    broadcast(view());
  }
  const where = item => join(dir, item.id, item.name);
  const record = (id, name, size, type, more) => ({ id, name, size, type, at: new Date(now()).toISOString(), ...more });

  // Written to disk and listed, or nothing written: { items } or { error }. more: { from, questId, questTitle, messageId }
  function store(files, more) {
    const made = files.map(f => record(randomUUID(), f.name, f.buf?.length ?? f.size, f.type || '', more));
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      made.forEach((item, i) => {
        mkdirSync(join(dir, item.id), { mode: 0o700 });
        if (files[i].buf) writeFileSync(where(item), files[i].buf, { mode: 0o600 });
        else { copyFileSync(files[i].from, where(item)); chmodSync(where(item), 0o600); }
      });
    } catch (err) {
      for (const item of made) rmSync(join(dir, item.id), { recursive: true, force: true });
      return { error: `Could not put it in the Backpack: ${err.message}` };
    }
    items.push(...made);
    save();
    return { items: made, paths: made.map(where) };
  }

  // A file on this machine to hand over, checked, nothing copied: { name, from, size, type } or { error }.
  // Nothing from Star Quest's own folder but a worktree: its tokens and state aren't the user's files.
  function check(path, name) {
    if (typeof path !== 'string' || !isAbsolute(path)) return { error: 'path must be the file\'s absolute path.' };
    let real, st;
    // .native: the canonical case on macOS, so ~/.STAR-QUEST/mcp/… is Star Quest's own folder too
    try { real = realpathSync.native(path); st = statSync(real); } catch { return { error: `There is no file at ${path}.` }; }
    if (!st.isFile()) return { error: `${path} is not a file.` };
    if (st.size > MAX_FILE_BYTES) return { error: `${path} is over 25 MB; zip it or put it somewhere the user can reach.` };
    const home = realpathSync.native(configDir) + sep;
    // Vega's desk's scratch folder is its working space, not Star Quest's state (a picture in a reply: server/turns.js)
    if (real.startsWith(home) && !real.startsWith(join(home, 'worktrees') + sep) && !real.startsWith(join(home, 'billion', 'scratch') + sep)) return { error: 'That file is Star Quest\'s own, not one to hand over.' };
    const n = storedName(name ?? real.split(sep).pop());
    if (n.error) return n;
    return { name: n.name, from: real, size: st.size, type: typeOf(n.name) };
  }

  // The item a file on disk already is (a path in the Backpack's own folder), or null
  function itemAt(path) {
    let real;
    try { real = realpathSync.native(path); } catch { return null; }
    return items.find(i => { try { return realpathSync.native(where(i)) === real; } catch { return false; } }) ?? null;
  }

  return {
    // The user's files on a message (planFiles's), with its words as why: { items, paths } or { error }
    attach: (files, { messageId, text } = {}) => store(files, { from: 'owner', shown: true, messageId, ...why(text) }),

    // give_user_file: a file on this machine, copied in. from: 'Billion' (the character, shown as Vega), whose file goes in
    // the bag (shown), or a worker's name, whose stays off the page, on its quest's card. Vega may give a file already in
    // the store, by its path there: its own (a picture a message showed) goes in the bag as it is; the user's, already in
    // the bag, stays as it is, its words kept; a worker's, or any under a new name, is copied, so the card keeps its own.
    give({ path, name, from, questId, questTitle, why: because }) {
      const had = from === 'Billion' && typeof path === 'string' && isAbsolute(path) ? itemAt(path) : null;
      if (had) {
        const n = name == null ? { name: had.name } : storedName(name);
        if (n.error) return n;
        const same = n.name === had.name;
        if (same && had.from === 'owner' && had.shown && !had.archivedAt) return { item: had, kept: true };
        if (same && had.from === 'Billion') {
          const fresh = !had.shown || had.archivedAt;
          had.shown = true;
          delete had.archivedAt;
          Object.assign(had, why(because), questId && !had.questId ? { questId, questTitle } : {});
          save();
          return { item: had, kept: !fresh };
        }
        const r = store([{ name: n.name, from: where(had), size: had.size, type: typeOf(n.name) || had.type || '' }], { from, shown: true, ...(questId ? { questId, questTitle } : {}), ...why(because) });
        return r.error ? r : { item: r.items[0] };
      }
      const f = check(path, name);
      if (f.error) return f;
      const r = store([f], { from, shown: from === 'Billion', ...(questId ? { questId, questTitle } : {}), ...why(because) });
      return r.error ? r : { item: r.items[0] };
    },
    // The files on a line of Vega's (tell_user, notify_user, post_note: files): every path checked first, then all copied
    // in or none, off the page (shown: false): they ride on the message, which shows them. { items } or { error },
    // nothing written on an error.
    giveAll(paths, { from, questId, questTitle } = {}) {
      if (!Array.isArray(paths) || paths.some(p => typeof p !== 'string')) return { error: 'files must be a list of absolute paths.' };
      if (paths.length > MAX_FILES) return { error: `At most ${MAX_FILES} files on one message.` };
      const files = [];
      for (const p of paths) {
        const f = isAbsolute(p) ? check(p) : { error: `"${p.slice(0, 200)}" is not an absolute path.` };
        if (f.error) return { error: `${f.error} Nothing was sent.` };
        files.push(f);
      }
      const r = store(files, { from, shown: false, ...(questId ? { questId, questTitle } : {}) });
      return r.error ? { error: `${r.error} Nothing was sent.` } : { items: r.items };
    },
    // The pictures a closing message links to (server/turns.js localFiles' images): the bytes it sniffed, copied in as
    // they are, off the page (shown: false), with the type the bytes say (not the name's) and sniffed: true, so the
    // route checks them again on every request. One the store already holds (the user's own picture) is shown as it is.
    // { items } or { error }, nothing written on an error.
    giveImages(images, { from } = {}) {
      if (!Array.isArray(images) || images.length > MAX_FILES) return { error: `At most ${MAX_FILES} files on one message.` };
      const have = [], files = [];
      for (const img of images) {
        const had = itemAt(img.path);
        if (had) { have.push(had); continue; }
        // A name the store won't take (no letter or digit) becomes "image" with its type's extension: one odd name never
        // costs the reply its pictures. One that isn't bytes or is over the cap is skipped, the rest kept.
        let n = storedName(img.name);
        if (n.error) n = { name: `image.${String(img.type || '').replace(/^image\//, '').replace(/\+xml$/, '').replace(/[^a-z0-9]/g, '') || 'bin'}` };
        if (!Buffer.isBuffer(img.buf) || img.buf.length > MAX_FILE_BYTES) continue;
        files.push({ name: n.name, buf: img.buf, type: img.type });
      }
      const r = files.length ? store(files, { from, shown: false, sniffed: true }) : { items: [] };
      return r.error ? r : { items: [...have, ...r.items] };
    },
    // Delete: each id the Backpack lists loses its folder on disk and its line in the list, then one save and
    // one broadcast. An id is only ever looked up in the list, never joined into a path as given, so an unknown
    // or crafted one ("../chat.json") touches nothing. { removed: [ids], missing: [ids] } or { error } when
    // nothing was deleted.
    remove(ids) {
      if (!Array.isArray(ids) || !ids.length || ids.length > MAX_REMOVE || !ids.every(id => typeof id === 'string')) return { error: 'Pick the files to delete.' };
      const removed = [], missing = [], failed = [];
      for (const id of new Set(ids)) {
        const item = items.find(i => i.id === id), folder = item && resolve(dir, item.id);
        if (!item || !folder.startsWith(dir + sep) || folder.slice(dir.length + 1).includes(sep)) { missing.push(id); continue; }
        try { rmSync(folder, { recursive: true, force: true }); removed.push(id); } catch (err) { console.error('Could not delete a Backpack item:', err.message); failed.push(item.name); }
      }
      if (removed.length) { items = items.filter(i => !removed.includes(i.id)); save(); }
      if (failed.length) return { error: `Could not delete ${failed.join(', ')}. The server's log says why.`, removed, missing };
      return removed.length ? { removed, missing } : { error: missing.length === 1 ? 'That file is gone.' : 'Those files are gone.' };
    },

    // For the download route: the file's path, or null unless the store holds it (in the bag or not)
    pathOf(id, name) {
      const item = items.find(i => i.id === id && i.name === name);
      const p = item && where(item);
      return p && resolve(p).startsWith(dir + sep) ? p : null;
    },
    // For the download route: { path, type, sniffed } of an item the store holds, or null. type: the item's own, for a
    // sniffed picture (its name may say .txt); the route sends that, never what the name says.
    fileOf(id, name) {
      const item = items.find(i => i.id === id && i.name === name);
      const p = item && where(item);
      return p && resolve(p).startsWith(dir + sep) ? { path: p, type: item.type || '', sniffed: !!item.sniffed, dir } : null;
    },
    items: () => items,
    itemAt,
    view,
  };

  // What the page gets (backpack-state): the items in the bag, newest first. path: where it sits on disk, which the
  // file's detail view shows so the user can point Vega at it (the page is the owner's alone, on this machine).
  // questFiles: the workers' files, off the bag, for their quests' cards on the Quests page: { id, name, size, type, at, from, questId }
  function view() {
    const note = i => {
      if (i.why) return i.why;
      try { return i.messageId ? why(noteOf(i.messageId)).why ?? null : null; } catch { return null; }
    };
    return {
      type: 'backpack-state',
      items: items.filter(i => i.shown && !i.archivedAt).sort((a, b) => b.at.localeCompare(a.at))
        .map(i => ({ id: i.id, name: i.name, size: i.size, type: i.type, at: i.at, from: i.from, questId: i.questId ?? null, questTitle: i.questTitle ?? null, why: note(i), path: where(i) })),
      questFiles: items.filter(i => !i.shown && !i.archivedAt && i.questId && i.from !== 'owner' && i.from !== 'Billion').sort((a, b) => a.at.localeCompare(b.at))
        .map(i => ({ id: i.id, name: i.name, size: i.size, type: i.type, at: i.at, from: i.from, questId: i.questId })),
    };
  }
}

// An item saved before shown was kept: whether it goes in the bag. The user's own and a worker's are plain. Vega's
// two kinds look alike on disk: give_user_file's (in the bag) and a message's pictures (not), both from 'Billion'.
// A why is give_user_file's alone (a message's files never get one). Without one, a file a line of Vega's in
// chat.json shows, made no earlier than just before that line (a message's are copied in as it is said), rode on
// it. Anything else might be a deliberate give, so it stays in the bag: a give later shown again by its path in
// the store (made well before the line), and one whose line is gone.
const RODE_MS = 5000;
export function shownBefore(i, carried = new Map()) {
  if (i.from === 'owner') return true;
  if (i.from !== 'Billion') return false;
  if (i.why) return true;
  const at = Date.parse(i.at);
  if (!Number.isFinite(at)) return true; // no telling when it came: kept in the bag, the safe side
  return !(carried.get(i.id) ?? []).some(said => Number.isFinite(said) && at >= said - RODE_MS);
}
// The ids of the files Vega's lines carry, each with when its lines were said (ms)
function carriedBy(configDir) {
  const carried = new Map();
  let messages = [];
  try { messages = JSON.parse(readFileSync(join(configDir, 'chat.json'), 'utf8')); } catch {}
  for (const m of Array.isArray(messages) ? messages : []) {
    if (m?.from !== 'billion' || !Array.isArray(m.files)) continue;
    for (const f of m.files) if (f?.id) carried.set(f.id, [...(carried.get(f.id) ?? []), Date.parse(m.at)]);
  }
  return carried;
}
