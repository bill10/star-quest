// Star Quest's server: the pages, the WebSocket Home speaks, Vega's MCP
// endpoint, and Vega itself. One process (docs/ARCHITECTURE.md).
import { createServer } from 'http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'fs';
import { basename, join, dirname, sep } from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createChat } from './chat.js';
import { createBulletin, bulletinTimes } from './bulletin.js';
import { createToolStreams, handleMcpMessage, TOOLS } from './mcp.js';
import { HOOK_EVENTS, HOOK_SPOOL, saveToolNames, startBillion } from './billion.js';
import { allowedRoots, createTurns, MAX_IMAGE_BYTES, sniffImage } from './turns.js';
import { createTokens } from './tokens.js';
import { callTargets, POUR_TOOLS } from './pour.js';
import { VEGA_HOOKS, readSpool } from './vega-hook.js';
import { createQuests, isVegaRoutine } from './quests.js';
import { PAGE_LINES, PAGE_MAX } from './screen.js';
import { createBackpack, MAX_FILE_BYTES } from './backpack.js';
import { keyring } from './keys.js';
import { forPage, moveSkill, scanSkills } from './skills.js';
import { createSkillPackages } from './skill-packages.js';
import { readPlaces } from './map.js';
import { createWake } from './wake.js';
import { deskSizeNote } from './desk-size.js';
import { createUpdater } from './update.js';
import { cliCommand, installKind } from './install.js';
import { createWatcher } from './agent-watch.js';
import { readConfig, remoteAccess } from './remote.js';
import { BUILTIN_DIR, characterSvg, currentTheme, listThemes, migrateThemeId, readAccent, saveAccent, saveTheme, themeFile, themeScript, userThemesDir } from './theme.js';
import { accentValue, PRESETS } from '../public/accent.js';
import { createVoice, MAX_UTTERANCE_BYTES } from './voice.js';
import { createTts, MAX_SPEAK_CHARS } from './tts.js';
import * as moneyImport from './money/import.js';
import * as moneyStore from './money/store.js';
import * as purse from './money/purse.js';
import * as ledgerView from './money/ledger.js';
import * as byHandValues from './money/properties.js';
import * as assetStale from './money/asset-stale.js';
import { createMoneyTools } from './money/tools.js';
import * as moneySecrets from './money/secrets.js';
import * as plaidLink from './money/plaid-link.js';
import * as fileImports from './money/imports.js';
import * as moneyRepeats from './money/repeats.js';
import { PlaidError, fakeBase as plaidFakeBase } from './money/plaid.js';
import { SimpleFinError } from './money/simplefin.js';
import * as simplefinSync from './money/sync-simplefin.js';
import { removeBank } from './money/remove.js';
import { createMoneyAlerts } from './money/alerts.js';
import { REASON_MONEY } from './reasons.js';
import { counting as moneyCounting, createMoneyTimer, nextCount as moneyNextCount } from './money/timer.js';
import { homedir } from 'os';
import { createRequire } from 'module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// A clone's commands (npm start -- …) run in its folder, so Settings names it; an npm install's (star-quest …) run anywhere
const folderCommands = installKind() === 'checkout';
// Home's mic's voice detector (public/voice.js), served from this server, never a CDN: the Silero VAD bundle, its
// worklet and model, and the onnxruntime-web build it runs on. As Agent 007's server/http.js VENDOR.
const require = createRequire(import.meta.url);
const VENDOR = [
  ['vad', '@ricky0123/vad-web', ['bundle.min.js', 'vad.worklet.bundle.min.js', 'silero_vad_v5.onnx']],
  ['ort', 'onnxruntime-web/wasm', ['ort.wasm.min.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']],
];
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
// How often each socket is pinged; a socket that answered nothing since the last ping is cut (Agent 007's server/ws.js:503)
export const HEARTBEAT_MS = 30 * 1000;
// Party's terminal input: a frame (a key, or a whole paste: never sliced, so one is never cut off mid-paste
// and leaves the agent in paste mode) and a second's worth, per socket
export const INPUT_FRAME_MAX = 256 * 1024, INPUT_PER_SEC = 512 * 1024;
// Vega stopped on a Claude Code dialog this long: a blocking notice on the Bulletin, as its own blocking questions are
export const DIALOG_NOTICE_MS = 60_000;
const NOTICE_QUESTION_CHARS = 600;

// A page this server served: its Origin is this host, and the host is this
// machine, so neither another site nor a DNS-rebound name can drive Vega,
// which runs without permission prompts. As Agent 007's fromBrowser.
// allowed: config.json's allowedOrigins (server/remote.js), the https origins `tailscale serve` puts
// this server at: such a page is let in too, exactly that origin, arriving with its own Host
// (tailscale serve passes the browser's Host on). Not a name that merely ends in ts.net, not http.
// Headers, not a secret: any process here could forge them, so the socket also
// wants a token's cookie (startServer).
export function fromOwnPage(req, allowed = []) {
  try {
    const origin = new URL(req.headers.origin);
    const self = new URL(`http://${req.headers.host}`);
    if (origin.host !== self.host) return false;
    return LOOPBACK.has(self.hostname) || (origin.protocol === 'https:' && allowed.includes(origin.origin));
  } catch { return false; }
}

// The allowed origin a request came in by (its Host is that origin's host), or null
export function remoteOriginOf(req, allowed = []) {
  let host;
  try { host = new URL(`http://${req.headers.host}`).host; } catch { return null; }
  return allowed.find(o => new URL(o).host === host) ?? null;
}

const cookieOf = (req, name) => (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(`${name}=`))?.slice(name.length + 1) || '';
const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(b); return a.length === b.length && timingSafeEqual(a, b); };

// config.json in the config dir (readConfig, server/remote.js): { bulletinTimes: "billion" | ["08:30", "15:30"] | [],
// asksFirst, allowedOrigins, theme: a theme's id ("star-quest", "space", a folder in <config dir>/themes; themeIdsFor: the same id once it is in the new names), accent: a preset's
// name ("grey" …) or a hex, missing for the theme's own (server/theme.js), deskSizeLimits: { state, claude, import } in KB (server/desk-size.js) }. Missing or broken, the defaults.

// billion: { command, idleMs } for startBillion, or false for none (BILLION=0).
// quests: { worker: { command }, gh, maxPerRepo } for createQuests: a scripted worker and gh in the tests.
// keys: { run } for readKeys (server/keys.js): a scripted claude, gh and git in the tests.
// voice: { env } for createVoice (server/voice.js): a PATH with a fake whisper.cpp and ffmpeg in the tests.
// tts: { worker, env, idleMs, pkg } for createTts (server/tts.js): a fake Kokoro child in the tests.
// skills: { home, claudeDir, run, catalogFile } for scanSkills (server/skills.js) and the star chart (server/skill-packages.js):
//   a throwaway HOME and stubbed installers in the tests.
// update: createUpdater's (server/update.js) { dir, spawn, git, … }: a scratch checkout and a spawn that restarts nothing in the tests.
// token: the per-start secret, when an update restarted this server (start.js), so the open pages keep their cookie.
// service: 'launchd' | 'systemd' when it runs under the login service (server/service.js), so Update only stops it.
// clock: () => ms, the Bulletin's and the quests' clock, for the tests.
// dialogNoticeMs: how long Vega sits on a Claude Code dialog before the blocking notice (DIALOG_NOTICE_MS).
// heartbeatMs: how often the sockets are pinged (HEARTBEAT_MS), shorter in the tests.
export async function startServer({ configDir, port = 7077, host = '127.0.0.1', billion: billionOpts = {}, quests: questOpts = {}, keys: keyOpts = {}, skills: skillOpts = {}, voice: voiceOpts = {}, tts: ttsOpts = {}, update: updateOpts = {}, money: moneyOpts = {}, colony: colonyOpts = {}, token: givenToken = null, updatedFrom = null, service = null, clock = Date.now, claudeTmp = '/private/tmp', userHome = homedir(), dialogNoticeMs = DIALOG_NOTICE_MS, heartbeatMs = HEARTBEAT_MS }) {
  // Off this machine the socket's only gate is headers anyone can set: it drives Vega,
  // which runs without permission prompts, and carries the whole thread
  if (!LOOPBACK.has(host.includes(':') && !host.startsWith('[') ? `[${host}]` : host)) {
    throw new Error(`HOST=${host} would put Vega and your thread with it on the network. Star Quest listens on this machine only: 127.0.0.1, localhost or ::1.`);
  }
  mkdirSync(configDir, { recursive: true });
  chmodSync(configDir, 0o700); // the thread is the user's alone, even in a folder that existed
  const bootId = randomUUID();
  // The per-start secret: only in the link start.js prints, then in an HttpOnly cookie. Never on disk.
  // The cookie is named for the port: localhost cookies ignore the port, so two instances don't clobber each other.
  // ponytail: for the same reason the browser sends it to every localhost port; a per-port origin (a host name) when that matters
  const token = /^[\w-]{43}$/.test(givenToken ?? '') ? givenToken : randomBytes(32).toString('base64url');
  let cookieName = 'star_quest', remoteCookie = 'star_quest_remote'; // + the port, once listening
  // Remote access (server/remote.js): the tailnet origins let in, and the remote devices' token, which
  // outlives a restart. Its cookie counts only on a request that came in by an allowed origin's host.
  const remote = remoteAccess(configDir);
  const remoteOrigin = req => remoteOriginOf(req, remote().origins);
  const hasRemoteToken = req => { const r = remote(); return !!(r.token && remoteOrigin(req) && same(cookieOf(req, remoteCookie), r.token)); };
  const hasToken = req => same(cookieOf(req, cookieName), token) || hasRemoteToken(req);
  let billion = null, updater = null;
  // bulletin: assigned below, but createBulletin can ask a question while it is made (an old bulletins.json's queue), and chat's
  // onQuestion fires then: a const would still be in its temporal dead zone, which ?. does not guard
  let bulletin = null;
  const voice = createVoice({ configDir, ...voiceOpts });
  const tts = createTts({ configDir, ...ttsOpts });
  const app = express();
  const server = createServer(app);
  // A message carries up to 25 MB of attachments, as base64 (4/3 of it) with room for the words
  const wss = new WebSocketServer({ server, maxPayload: Math.ceil(MAX_FILE_BYTES * 4 / 3) + (1 << 20), verifyClient: ({ req }) => fromOwnPage(req, remote().origins) && hasToken(req) });
  // A listen error is the server's too, and startServer rejects with it below; unhandled here it would crash first. Once listening, one is logged.
  wss.on('error', err => { if (server.listening) console.error('Star Quest\'s server:', err.message); });
  const broadcast = msg => { const data = JSON.stringify(msg); wss.clients.forEach(c => c.readyState === 1 && c.send(data)); };
  // The theme in use, all a page needs to draw it (server/theme.js), and the accent: config.json's choice (null: the theme's own) and its tokens
  // An older config.json's theme id, renamed once (server/theme.js migrateThemeId): "space" is now "star-quest", "library" "space"
  const renamed = migrateThemeId(configDir);
  if (renamed) console.log(`Theme ${renamed.from} is now called ${renamed.to}; config.json updated.`);
  const themeState = () => { const t = currentTheme(configDir); return { type: 'theme-state', theme: t?.id ?? null, look: t }; };
  const accentState = () => ({ type: 'accent-state', ...readAccent(configDir) });
  const backpack = createBackpack({ configDir, broadcast, now: clock, noteOf: id => chat?.messages().find(m => m.id === id)?.text }); // chat: made just below, asked only later
  // Every agent's screen, for API errors (auto-continue), a usage limit (a pause) and a logout (server/agent-watch.js)
  const watcher = createWatcher({ now: clock, onChange: () => { chat.publish(); noticeSignedOut(); } });
  // Money alerts on the Bulletin (server/money/alerts.js): posted after each count, handed to Vega to judge, and resolved
  // when the user answers or clears their item
  const moneyAlerts = createMoneyAlerts({ configDir, bulletin: () => bulletin, send: () => ((billion?.running || billion?.down) ? line => billion.send(line, { reason: REASON_MONEY }) : null) });
  const chat = createChat({ configDir, billion: () => billion, broadcast, backpack, onQuestion: q => { bulletin?.sync(q); moneyAlerts.settled(q); }, account: () => (watcher.holding() ? watcher.state() : null) });
  // Vega's turns from its hooks (server/turns.js): whose turn, the status line, the reply. What its hook script spooled
  // while this server was down (a restart) is taken in now, before a new Vega starts
  // claudeTmp: where Claude Code keeps its scratchpads; userHome: where a reply's pictures may come from (the tests': made-up ones)
  const turns = createTurns({ configDir, chat, roots: allowedRoots({ configDir, tmp: claudeTmp }), home: userHome });
  chat.useTurns(turns);
  readSpool(join(configDir, HOOK_SPOOL), p => turns.event(p));
  let mcpUrl = null;
  // The skill book, scanned afresh when asked: a few hundred small files, and never stale
  const { run: skillRun, catalogFile: skillCatalog, ...skillHome } = skillOpts;
  const skillBook = () => scanSkills({ configDir, repos: quests.repos(), ...skillHome });
  // The star chart: packages, Install / Uninstall (one at a time), Turn off / on for the agents Star Quest starts
  const packages = createSkillPackages({ configDir, repos: () => quests.repos(), onChange: () => toolStreams.changed(), ...skillHome, ...(skillRun ? { run: skillRun } : {}), ...(skillCatalog ? { catalogFile: skillCatalog } : {}) });
  // The money count timer (server/money/timer.js): only while Finance is installed and a store exists; it never overlaps an import
  const moneyTimer = createMoneyTimer({ configDir, afterCycle: db => moneyAlerts.afterCycle(db), ...moneyOpts });
  moneyTimer.ensure();
  // An update waiting for the workers holds the dispatch: no new quest starts under it
  // ... and so does a usage limit or a logout: a worker started under one only stops on it
  let colony = null; // made below: a quest's change tells it too (a worker started or finished: its trickle)
  const quests = createQuests({ configDir, billion: () => billion, broadcast: msg => { broadcast(msg); colony?.announce(); }, mcpUrl: () => mcpUrl, now: clock, skillBook, skillSettings: packages.settings, held: () => !!updater?.holding() || watcher.holding(), ...questOpts });
  // In Vega mode the page's "next" is the next run of Vega's Daily routine: a schedule on the log by that title. Its
  // nextRunAt moves on only when the log fires it; while an update or a usage limit holds the log, an overdue one fires
  // as soon as the hold lifts, so it is no time at all (the page says Vega releases it with its routine), never a past one
  const routine = () => {
    const runs = quests.cards().filter(c => isVegaRoutine(c) && c.state !== 'done' && c.nextRunAt).map(c => c.nextRunAt).sort();
    return runs.length && Date.parse(runs[0]) > clock() ? runs[0] : null;
  };
  // The colony's resource on Home (server/tokens.js): the tokens Claude Code spent per project, from its transcripts' usage numbers
  colony = createTokens({ configDir, claudeDir: colonyOpts.claudeDir ?? skillOpts.claudeDir, cards: () => quests.cards(), repos: () => quests.repos(), plotCount: () => currentTheme(configDir)?.scene?.plots?.length ?? 0, now: clock, onChange: broadcast, ...colonyOpts });
  bulletin = createBulletin({ configDir, chat, billion: () => billion, broadcast, times: bulletinTimes(readConfig(configDir).bulletinTimes), now: clock, routine });
  // Vega's heartbeat: an operating cycle every 30 minutes, every 3 while its quests move
  const wake = createWake({ configDir, billion: () => billion, busy: since => quests.busy(since), now: clock,
    lastUserAt: () => Date.parse(chat.messages().findLast(m => m.from === 'owner')?.at) || 0, replyOwed: () => chat.status().pending.length > 0, held: () => watcher.holding(),
    notice: () => deskSizeNote({ configDir, now: clock() }) });
  // Settings' Update: the checkout this server runs from, how far behind origin/main, and Update (it restarts this server)
  updater = createUpdater({ dir: root, configDir, running: () => quests.running(), broadcast, token, updatedFrom, service, now: clock, ...updateOpts });
  // Vega stuck on a Claude Code dialog for over a minute: a blocking notice, at once on the Bulletin and its badge.
  // Taken down (dismissed) once the dialog leaves its screen, answered from Home, the terminal or anywhere.
  let dialogNotice = null, noticeTimer = null; // { dialogId, qid }
  function noticeDialog() {
    const d = billion?.running ? billion.dialog : null;
    if (dialogNotice && dialogNotice.dialogId !== d?.id) {
      if (chat.messages().find(m => m.q?.id === dialogNotice.qid)?.q.status === 'open') chat.dismiss(dialogNotice.qid);
      dialogNotice = null;
    }
    if (!d || dialogNotice) return;
    const left = d.since + dialogNoticeMs - Date.now();
    if (left > 0) { clearTimeout(noticeTimer); noticeTimer = setTimeout(noticeDialog, left + 50); noticeTimer.unref?.(); return; }
    const asked = d.question.length > NOTICE_QUESTION_CHARS ? `…${d.question.slice(-NOTICE_QUESTION_CHARS)}` : d.question;
    const r = bulletin.notify(`I'm stuck on a Claude Code question, and can't go on until it's answered:\n\n${asked || '(no question text)'}\n\n${d.options.length ? `Its options: ${d.options.join(' / ')}. Answer it on Home, or in my terminal.` : 'It has no buttons on Home: answer it in my terminal.'}`.slice(0, 3000),
      { urgency: 'blocking', project: 'Star Quest', screen: true });
    dialogNotice = { dialogId: d.id, qid: r.ok ? chat.messages().findLast(m => m.q?.n === r.n)?.q.id ?? null : null };
    if (r.error) console.error('Could not post the dialog notice:', r.error);
  }

  // Claude Code signed out (a screen says to /login): a blocking notice on the Bulletin, taken down once no screen says it
  let authNotice = null; // its question id
  function noticeSignedOut() {
    const out = watcher.state().signedOut;
    if (!out && authNotice) {
      if (chat.messages().find(m => m.q?.id === authNotice)?.q.status === 'open') chat.dismiss(authNotice);
      authNotice = null;
    }
    if (!out || authNotice) return;
    const r = bulletin.notify(`Claude Code is signed out, so I and the workers are stopped until you sign in again. Run claude in a terminal and type /login, then I carry on by myself.\n\nWhat it said: ${watcher.state().authLine || '(nothing more)'}`.slice(0, 3000),
      { urgency: 'blocking', project: 'Star Quest', screen: true });
    authNotice = r.ok ? chat.messages().findLast(m => m.q?.n === r.n)?.q.id ?? null : null;
    if (r.error) console.error('Could not post the sign-in notice:', r.error);
  }
  const watchAgents = () => watcher.tick([
    ...(billion?.running ? [{ key: 'billion', name: 'Vega', screen: billion.screen, quietMs: billion.quietFor, dialog: !!billion.dialog, type: text => billion.nudge(text) }] : []),
    ...quests.agents(),
  ]);

  // config.json's asksFirst: key names the ring shows a lock on. Display only for now
  const keys = keyring(() => ({ repos: quests.repos(), asksFirst: [readConfig(configDir).asksFirst].flat().filter(k => typeof k === 'string'), ...keyOpts }));

  // --- The agents' tools: Vega's token, or a worker's (its own card's tools only).
  // Agents, never browsers: a browser's POST carries an Origin.
  const moneyTools = createMoneyTools({ configDir, afterWrite: () => moneyAlerts.route() }); // Vega's money tools: handleMcpMessage never shows them to a worker
  // Vega's notification stream (server/mcp.js's createToolStreams): a running Vega hears its tool list changed when
  // Finance is installed or uninstalled (skill-packages.js's onChange, after each step of a job), without a restart
  const vegaToolNames = () => [...TOOLS.map(t => t.name), ...moneyTools.tools().map(t => t.name)];
  const toolStreams = createToolStreams({ names: vegaToolNames, current: () => (billion?.running ? billion.token : null), told: names => saveToolNames(configDir, names) });
  app.post('/mcp', express.json({ limit: '128kb' }), async (req, res) => {
    const auth = Buffer.from(req.headers.authorization || '');
    const want = Buffer.from(`Bearer ${billion?.running ? billion.token : randomUUID()}`);
    const isBillion = auth.length === want.length && timingSafeEqual(auth, want);
    const worker = !isBillion && quests.workerOf(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (req.headers.origin || (!isBillion && !worker)) return res.status(401).json({ error: 'Unauthorized' });
    const reply = await handleMcpMessage(req.body, chat, bulletin, { quests, backpack, wake, worker: worker || null, money: worker ? null : moneyTools, desk: join(configDir, 'billion') });
    // A Star Quest call of Vega's in the user's turn that names a project: the turn's tokens pour into its district
    // (server/pour.js). Asked after the call, so a repo post_job has just added is known; still mid-turn
    if (isBillion && req.body?.method === 'tools/call' && POUR_TOOLS.has(req.body.params?.name) && turns.inUserTurn()) {
      try {
        const named = [...quests.repos().map(r => ({ key: r, name: basename(r) })), ...colony.named()];
        colony.target(callTargets(req.body.params.name, req.body.params.arguments, { repos: quests.repos(), card: id => quests.read(id), named }));
      } catch (err) { console.warn(`The pour's project: ${err.message}`); }
    }
    return reply ? res.json(reply) : res.status(202).end();
  });
  // The stream is Vega's alone, on the same check as its POST: a worker's token, or a GET with an Origin, gets no stream
  app.get('/mcp', (req, res) => {
    if (req.headers.origin || !billion?.running) return res.status(405).end();
    if (!same(req.headers.authorization || '', `Bearer ${billion.token}`) || !String(req.headers.accept || '').includes('text/event-stream')) return res.status(405).end();
    toolStreams.open(res, billion.token);
  });
  app.all('/mcp', (req, res) => res.status(405).end());

  // --- Vega's Claude Code hooks (server/vega-hook.js hands each payload over): whose turn it is, its status, its
  // reply (server/turns.js), and whether it is at its prompt (UserPromptSubmit, Stop). Their own token, not the
  // tools': all it can do is report Vega's turns.
  app.post('/billion-hook', express.json({ limit: '2mb' }), (req, res) => {
    const auth = req.headers.authorization || '';
    if (req.headers.origin || !billion?.running || !same(auth, `Bearer ${billion.hookToken}`)) return res.status(401).end();
    const p = req.body && typeof req.body === 'object' ? req.body : {};
    if (!VEGA_HOOKS.includes(p.hook_event_name)) return res.status(404).end();
    // A question it waits on (server/asks.js), or idle again: Home's status, and nothing typed in meanwhile
    if (p.hook_event_name === 'Notification') { billion.notify(p); return res.status(204).end(); }
    turns.event(p); // before the turn closes: the queue's next message mustn't be taken for this turn's
    // Its own turn starting or ending answers what it waited on. Never PreToolUse (it comes before the permission check
    // that may ask) nor PostToolUse (with tools run side by side, another tool's end is no answer to this one's ask)
    if ((p.hook_event_name === 'Stop' || p.hook_event_name === 'UserPromptSubmit') && !p.agent_id) billion.settle();
    if (p.hook_event_name === 'Stop' && !p.agent_id) colony.nudge(); // its turn's tokens, on Home's districts
    // The user's turn pours into the colony while it runs (server/tokens.js turn): from its prompt to its Stop
    if (!p.agent_id) { const t = turns.current(); colony.turn(t?.user ? t.at : null); }
    if (HOOK_EVENTS[p.hook_event_name] && !p.agent_id) billion.hook(HOOK_EVENTS[p.hook_event_name]);
    return res.status(204).end();
  });

  // --- A worker's Claude Code hooks (server/worker-hook.js): a question it waits on (Notification), a permission ask
  // held for the card's Allow or Deny (PermissionRequest: the answer is this response), its turn over (Stop). Each
  // worker's own hook token, for its own card only (quests.hookOf): never a tool token, and no hook answers anything.
  app.post('/worker-hook', express.json({ limit: '64kb' }), async (req, res) => {
    const id = req.headers.origin ? null : quests.hookOf(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!id) return res.status(401).end();
    const p = req.body && typeof req.body === 'object' ? req.body : {};
    if (p.hook_event_name === 'Notification') { quests.notify(id, p); return res.status(204).end(); }
    if (p.hook_event_name === 'Stop') { if (!p.agent_id) { quests.settle(id); colony.nudge(); } return res.status(204).end(); }
    if (p.hook_event_name !== 'PermissionRequest') return res.status(404).end();
    // The hook gave up (its timeout, or Claude Code moved on and killed it): the ask goes from the card
    const gaveUp = new AbortController();
    res.on('close', () => { if (!res.writableEnded) gaveUp.abort(); });
    const decision = await quests.askPermission(id, p, gaveUp.signal);
    if (!res.writableEnded && !gaveUp.signal.aborted) res.json(decision ?? {});
  });

  // --- Everything below is the user's: the printed link's ?t= becomes the cookie, and
  // then leaves the address bar; without the cookie, nothing (not even a static asset).
  // On a remote origin (https, through tailscale serve) the cookie is Secure; the remote token's lasts 400 days
  // (the browsers' cap), so a device signs in once.
  app.use((req, res, next) => {
    if (req.query.t !== undefined) {
      const via = remoteOrigin(req), r = remote();
      const own = same(req.query.t, token), far = !own && !!(via && r.token && same(req.query.t, r.token));
      if (!own && !far) return refuse(res, req);
      const url = new URL(req.originalUrl, 'http://x');
      url.searchParams.delete('t');
      const opts = { httpOnly: true, sameSite: 'strict', path: '/', ...(via ? { secure: true } : {}) };
      if (own) res.cookie(cookieName, token, opts);
      else res.cookie(remoteCookie, r.token, { ...opts, maxAge: 400 * 24 * 3600 * 1000 });
      return res.redirect(`/${url.pathname.replace(/^\/+/, '')}${url.search}`); // never //host: /.//evil.com normalises to that
    }
    return hasToken(req) ? next() : refuse(res, req);
  });
  // Settings' Remote access: on (the URLs, and on this computer the sign-in link), or off (the command that turns it on)
  const remoteState = onThisMac => {
    const r = remote(), on = !!(r.origins.length && r.token);
    return { type: 'remote-state', on, urls: on ? r.origins.map(o => `${o}/`) : [], link: on && onThisMac ? `${r.origins[0]}/?t=${r.token}` : null,
      command: cliCommand('remote'), offCommand: cliCommand('remote --off'), dir: folderCommands ? root : null };
  };
  const refuse = (res, req) => res.status(401).type('text/plain').send(remoteOrigin(req)
    ? 'Sign this device in once with the remote link: Settings shows it on the computer running Star Quest.\n'
    : 'Open Star Quest from the link printed when it started.\n');

  // --- A Backpack item, opened or downloaded. Only by a host name that is this machine (or an
  // allowed tailnet origin's), so a DNS-rebound name can't read the user's files. Sandboxed, so an HTML or SVG file can't run as
  // this origin; a PDF isn't (Chrome's viewer won't open in a sandbox) and runs no page script here.
  app.get('/backpack/:id/:name', (req, res) => {
    let host = '';
    try { host = new URL(`http://${req.headers.host}`).hostname; } catch {}
    const f = (LOOPBACK.has(host) || remoteOrigin(req)) && backpack.fileOf(req.params.id, req.params.name);
    if (!f) return res.status(404).end();
    const path = f.path;
    // A picture a reply linked to from the home folder (server/turns.js imageAt): checked again on every request, never
    // trusted from the list. Still a plain file in the store (no link out of it), not over the cap, and still the picture
    // its bytes said; sent as those bytes with that type (its name may say .txt), an SVG with nothing it may load.
    if (f.sniffed) {
      let buf;
      try {
        const st = lstatSync(path);
        if (!st.isFile() || st.size > MAX_IMAGE_BYTES || !realpathSync.native(path).startsWith(realpathSync.native(f.dir) + sep)) return res.status(404).end();
        buf = readFileSync(path);
      } catch { return res.status(404).end(); }
      if (!f.type || sniffImage(buf) !== f.type) return res.status(404).end();
      const csp = f.type === 'image/svg+xml' ? "sandbox; default-src 'none'; style-src 'unsafe-inline'" : 'sandbox';
      return res.set({ 'Content-Type': f.type, 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }).send(buf);
    }
    res.sendFile(path, {
      dotfiles: 'allow', // the config dir is ~/.star-quest: a dot in the path must not 404 every file
      headers: { ...(/\.pdf$/i.test(path) ? {} : { 'Content-Security-Policy': 'sandbox' }), 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
    }, err => { if (err && !res.headersSent) res.status(404).end(); });
  });

  // --- The pages. Home and the Bulletin are live (public/, served first); the other
  // menu screens are still the static mocks, and their Home is the scripted chat
  // flow: here Home is the real one. The Bulletin flow stays a mock.
  app.get('/flow.html', (req, res, next) => (req.query.flow === 'briefing' ? next() : res.redirect('/')));
  // Every page's <head>: the theme and the accent (Settings → Theme and Accent, server/theme.js), on <html> before the first paint
  app.get('/theme.js', (req, res) => {
    const theme = currentTheme(configDir);
    res.set('Cache-Control', 'no-store').type('text/javascript').send(themeScript(theme, readAccent(configDir, theme)));
  });
  // Settings' pickers: every theme there is now (a folder added to <config dir>/themes shows on the next read), the ones
  // skipped and why, the theme and accent in use, and the accent presets
  app.get('/themes.json', (req, res) => {
    const { themes, skipped } = listThemes(configDir);
    const theme = currentTheme(configDir, themes);
    const folder = userThemesDir(configDir), home = homedir();
    res.set('Cache-Control', 'no-store').json({ themes, skipped, theme: theme?.id ?? null, accent: readAccent(configDir, theme), presets: PRESETS, folder: folder.startsWith(home + sep) ? `~${folder.slice(home.length)}` : folder });
  });
  // A theme's file, one its theme.json names. An SVG pose with its rim light in the accent: ?accent= (a preset's name or a
  // hex, without its #), else config.json's. no-cache: revalidated, so a file replaced in the folder shows on the next load.
  // A user theme's file is sandboxed, as a Backpack item is: an SVG opened on its own can't run as this origin
  const ownAccent = q => (typeof q === 'string' && accentValue(q)) || readAccent(configDir).tokens.c;
  app.get('/themes/:id/*', (req, res) => {
    const f = themeFile(configDir, req.params.id, req.params[0]);
    if (!f) return res.status(404).end();
    res.set({ 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...(f.builtin ? {} : { 'Content-Security-Policy': 'sandbox' }) });
    if (f.rim) {
      let svg;
      try { svg = characterSvg(f.abs, ownAccent(req.query.accent)); } catch { return res.status(404).end(); }
      return res.type(f.type).send(svg);
    }
    res.type(f.type).sendFile(f.abs, { dotfiles: 'allow' }, err => { if (err && !res.headersSent) res.status(404).end(); });
  });
  // The static mocks name Vega by his old files: the steward and the hologram, from their themes' folders, in the accent
  for (const [file, theme] of [['billion.svg', 'space'], ['vega.svg', 'star-quest']]) app.get(`/${file}`, (req, res, next) => {
    let svg;
    try { svg = characterSvg(join(BUILTIN_DIR, theme, file), ownAccent(req.query.accent)); } catch { return next(); }
    res.set('Cache-Control', 'no-cache').type('image/svg+xml').send(svg);
  });
  // And the backdrops mock.css falls back to (url(ship.svg)): docs/mocks has them only as symlinks, which npm leaves out of the package
  for (const [file, theme] of [['ship.svg', 'space']]) app.get(`/${file}`, (req, res, next) => {
    res.set('Cache-Control', 'no-cache').type('image/svg+xml').sendFile(join(BUILTIN_DIR, theme, file), err => { if (err && !res.headersSent) next(); });
  });
  app.get('/favicon.ico', (req, res) => res.status(204).end()); // none yet: not a 404 in every page's console
  for (const [route, file, names] of VENDOR) {
    let dir;
    try { dir = dirname(require.resolve(file)); } catch { continue; }
    app.get(`/vendor/${route}/:name`, (req, res, next) => (names.includes(req.params.name)
      ? res.sendFile(join(dir, req.params.name), { headers: { 'Cache-Control': 'public, max-age=86400' } })
      : next()));
  }

  // --- Home's mic on this computer (server/voice.js): what it can use, and one utterance (WAV) transcribed by
  // whisper.cpp, sent nowhere: the page puts the words in the box. Behind the cookie like everything here, and only
  // from this server's own page (its Origin, and a header no form can send), so another site can't spend the CPU.
  // Read aloud's voice too (server/tts.js): a page asking is about to read, so Kokoro is loaded now if it's set up.
  app.get('/api/voice', (req, res) => {
    const t = tts.state();
    if (t.tts) tts.warm();
    res.json({ ...voice.state(), ...t, dir: folderCommands ? root : null });
  });
  const rawWav = express.raw({ type: 'audio/wav', limit: MAX_UTTERANCE_BYTES });
  app.post('/api/voice/utterance', (req, res, next) => {
    if (!fromOwnPage(req, remote().origins) || req.get('X-Star-Quest-Voice') !== '1') return res.status(403).json({ error: 'Forbidden' });
    rawWav(req, res, err => (err ? res.status(err.status === 413 ? 413 : 400).json({ error: err.status === 413 ? 'An utterance can be up to 5 minutes.' : 'Send one utterance as audio/wav.' }) : next()));
  }, async (req, res) => {
    const r = await voice.utterance(Buffer.isBuffer(req.body) ? req.body : null);
    res.status(r.error ? r.status : 200).json(r.error ? { error: r.error, ...(r.noWhisper ? { noWhisper: true } : {}) } : { text: r.text });
  });
  // One piece of a line read aloud (public/readaloud.js): { text, voice } in, a WAV out, said by Kokoro on this
  // computer. The same gate as an utterance: this server's own page, the header, the cookie.
  const speakJson = express.json({ limit: MAX_SPEAK_CHARS * 8 });
  app.post('/api/voice/speak', (req, res, next) => {
    if (!fromOwnPage(req, remote().origins) || req.get('X-Star-Quest-Voice') !== '1') return res.status(403).json({ error: 'Forbidden' });
    speakJson(req, res, err => (err ? res.status(err.status === 413 ? 413 : 400).json({ error: 'Send { text, voice } as JSON.' }) : next()));
  }, async (req, res) => {
    let gone = false;
    res.on('close', () => { gone = !res.writableFinished; });
    const r = await tts.speak({ text: req.body?.text, voice: req.body?.voice, speed: req.body?.speed, gone: () => gone });
    if (gone) return;
    if (r.error) return res.status(r.status).json({ error: r.error, ...(r.noTts ? { noTts: true } : {}) });
    res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }).send(r.wav);
  });
  // The Skills page's star chart (server/skill-packages.js): read it, install or uninstall a catalog package, turn a skill
  // off or on. Behind the cookie like everything here; a change only from this server's own page, with a header no form can send.
  app.get('/api/skills', (req, res) => {
    try { res.json(packages.view()); } catch (err) {
      console.error('Could not read the skills:', err); // the message can hold a path: the page gets none
      res.status(500).json({ error: 'Could not read the installed skills. The server\'s log says why.' });
    }
  });
  const skillJson = express.json({ limit: '4kb' });
  const skillGate = (req, res, next) => {
    if (!fromOwnPage(req, remote().origins) || req.get('X-Star-Quest') !== '1') return res.status(403).json({ error: 'Forbidden' });
    skillJson(req, res, err => (err ? res.status(400).json({ error: 'Send JSON.' }) : next()));
  };
  const answer = (res, r) => res.status(r.error ? 409 : 200).json(r.error ? { error: r.error } : { ...packages.view() });
  app.post('/api/skills/install', skillGate, (req, res) => { const r = packages.install(String(req.body?.id ?? '')); moneyTimer.ensure(); answer(res, r); });
  // Uninstalling may delete the money folder: never under a running count, and the timer stops for good after it
  // (pauseFor's ensure() stops a timer whose Finance or store is gone). Finance with "delete the data" and "also
  // disconnect my banks at Plaid" first calls /item/remove for every Plaid bank; one that fails stops the uninstall
  // with nothing deleted, so it can be tried again (deleting the data would lose the tokens Plaid needs).
  app.post('/api/skills/uninstall', skillGate, async (req, res) => answer(res, await moneyTimer.pauseFor(async () => {
    const id = String(req.body?.id ?? ''), keepData = req.body?.keepData;
    if (id === 'finance' && keepData === false && req.body?.disconnectPlaid === true) {
      const no = packages.refusal(id, { keepData });
      if (no) return { error: no };
      let d;
      try { d = await plaidLink.disconnectAll(configDir, moneyTimer.plaid); } catch (err) {
        console.error('Money: disconnecting the Plaid banks failed:', err?.code ?? err?.name); // never the error: a secrets line could be quoted
        return { error: 'I couldn’t read the bank keys to disconnect your banks at Plaid, so I uninstalled nothing. Untick it to uninstall anyway.' };
      }
      if (d.failed) return { error: `Plaid didn’t confirm ${d.failed === 1 ? 'one of your banks' : `${d.failed} of your banks`}, so I uninstalled nothing and deleted nothing. Try again in a minute, or untick “also disconnect my banks at Plaid” and remove ${d.failed === 1 ? 'it' : 'them'} in Plaid’s dashboard.` };
    }
    return packages.uninstall(id, { keepData });
  })));
  // Move a skill into a family (server/skills.js moveSkill): { skill, family } or { skill, newName }. Every open page hears it
  // (skills-state, the book a quest's skills come from); the answer is the chart, with the skill in its new family.
  app.post('/api/skills/move', skillGate, (req, res) => {
    let r;
    try { r = moveSkill({ configDir, book: skillBook(), skill: req.body?.skill, family: req.body?.family, newName: req.body?.newName }); } catch (err) {
      console.error('Could not move the skill:', err); // the message can hold a path: the page gets none
      r = { error: 'I couldn’t move it. The server’s log says why.' };
    }
    if (!r.error) try { broadcast({ type: 'skills-state', families: forPage(skillBook()) }); } catch {}
    answer(res, r);
  });
  app.post('/api/skills/toggle', skillGate, (req, res) => answer(res, packages.toggle({ skill: req.body?.skill, pkg: req.body?.pkg, on: req.body?.on })));
  // Settings' Money plate: bring a finnamon.db and secrets.toml from another computer (server/money/import.js). Behind the cookie;
  // every change only from this server's own page with the header. Responses carry names, counts and states, never a secret.
  const tilde = p => (p.startsWith(`${homedir()}/`) ? `~/${p.slice(homedir().length + 1)}` : p);
  const moneyState = () => { const s = moneyImport.state(configDir); return { ...s, dropDir: `${tilde(s.dropDir)}/` }; };
  const moneyGate = (req, res, next) => {
    if (!fromOwnPage(req, remote().origins) || req.get('X-Star-Quest') !== '1') return res.status(403).json({ error: 'Forbidden' });
    if (!moneyImport.financeInstalled(configDir)) return res.status(409).json({ error: 'Install Finnamon on the Skills page first.', code: 'MONEY_NOT_INSTALLED' });
    return next();
  };
  const moneyFail = (res, err) => {
    if (err instanceof moneyImport.ImportError) return res.status(409).json({ error: err.message, code: err.code, ...(err.report ? { report: err.report } : {}), state: moneyState() });
    console.error('Money import:', err); // may name a path: the page gets none
    return res.status(500).json({ error: 'Something went wrong, and nothing was changed. The server\'s log says why.', state: moneyState() });
  };
  const moneyJson = express.json({ limit: '1kb' });
  app.get('/api/money/import', (req, res) => {
    try { res.json(moneyState()); } catch (err) { moneyFail(res, err); }
  });
  app.get('/api/money/import/report', (req, res) => {
    const r = moneyImport.savedReport(configDir);
    if (!r) return res.status(404).json({ error: 'No dry run yet.' });
    res.set({ 'Content-Disposition': 'attachment; filename="finnamon-dry-run.json"', 'Cache-Control': 'no-store' }).json(r);
  });
  // One picked file, streamed (the name it had on the picker in ?name=): a database can be large
  app.post('/api/money/import/finnamon', moneyGate, async (req, res) => {
    try { res.json({ saved: await moneyImport.upload(configDir, req.query.name, req), state: moneyState() }); } catch (err) { req.resume(); moneyFail(res, err); }
  });
  app.post('/api/money/import/check', moneyGate, (req, res) => {
    try { res.json({ report: moneyImport.check(configDir), state: moneyState() }); } catch (err) { moneyFail(res, err); }
  });
  // Bring it over, with the count timer held (a running count stops first), then one proving sync of every Plaid bank
  app.post('/api/money/import/run', moneyGate, moneyJson, async (req, res) => {
    try {
      const result = await moneyTimer.pauseFor(async () => {
        const r = moneyImport.run(configDir, { replace: req.body?.replace === true });
        try { r.proving = await moneyTimer.prove(); } catch (err) {
          console.error('Money: the proving sync failed:', err); // may name a path: the page gets none
          r.proving = { error: 'The first count didn\'t run. The server\'s log says why; the timer tries again.', banks: [] };
        }
        return r;
      });
      res.json({ result, state: moneyState() });
    } catch (err) { moneyFail(res, err); }
  });
  app.post('/api/money/import/clear', moneyGate, (req, res) => {
    try { moneyImport.clearDrop(configDir); res.json({ state: moneyState() }); } catch (err) { moneyFail(res, err); }
  });
  // The purse, the Financial accounts key, the accounts modal and an account's detail (server/money/purse.js). The same
  // gate as the import's routes: the cookie, Finance installed, and this server's own page with the header. A GET from
  // the page carries no Origin (same-origin GETs don't), so a read needs the header and no foreign Origin; the header
  // alone keeps another site out, since sending it cross-origin needs a preflight this server never answers.
  const moneyRead = (req, res, next) => {
    if (req.get('X-Star-Quest') !== '1' || (req.headers.origin && !fromOwnPage(req, remote().origins))) return res.status(403).json({ error: 'Forbidden' });
    if (!moneyImport.financeInstalled(configDir)) return res.status(409).json({ error: 'Install Finnamon on the Skills page first.', code: 'MONEY_NOT_INSTALLED' });
    return next();
  };
  // The store, or null while there is none yet (Finance installed, nothing brought over or linked): a read never makes one
  const withStore = (res, fn) => {
    const path = moneyStore.dbPath(configDir);
    let db;
    try {
      if (existsSync(path)) db = moneyStore.connect(path);
      return res.json(fn(db ?? null));
    } catch (err) {
      if (err?.code === 'MONEY_DB_NEWER') return res.status(409).json({ error: err.message, code: err.code });
      if (err?.status) return res.status(err.status).json({ error: err.message });
      console.error('Money:', err); // may name a path: the page gets none
      return res.status(500).json({ error: 'Could not read the money store. The server\'s log says why.' });
    } finally { db?.close(); }
  };
  const notFound = () => Object.assign(new Error('No such account.'), { status: 404 });
  // The purse, with the timer's state: the next count while Plaid banks are counted, else why not
  const countInfo = db => { const c = moneyCounting(db, configDir, moneyTimer.env); return { counting: c, next_count: c === 'on' && moneyTimer.running ? moneyNextCount(db) : null }; };
  app.get('/api/money/purse', moneyRead, (req, res) => withStore(res, db => (db ? purse.purse(db, countInfo(db)) : purse.NO_STORE.purse)));
  app.get('/api/money/accounts', moneyRead, (req, res) => withStore(res, db => (db ? purse.accounts(db) : purse.NO_STORE.accounts)));
  app.get('/api/money/accounts/:id', moneyRead, (req, res) => withStore(res, db => {
    const d = db && purse.accountDetail(db, req.params.id);
    if (!d) throw notFound();
    return d;
  }));
  app.post('/api/money/accounts/:id/hidden', moneyGate, moneyJson, (req, res) => {
    if (typeof req.body?.hidden !== 'boolean') return res.status(400).json({ error: 'Send { hidden: true } or { hidden: false }.' });
    return withStore(res, db => {
      if (!db) throw notFound();
      const r = purse.setHidden(db, req.params.id, req.body.hidden);
      if (!r) throw notFound();
      return { account: r, accounts: purse.accounts(db), purse: purse.purse(db, countInfo(db)) };
    });
  });
  // Whose an account is (purse.setOwner): a member's key or name, or 'joint', written to Finnamon's accounts.owner
  app.post('/api/money/accounts/:id/owner', moneyGate, moneyJson, (req, res) => {
    if (typeof req.body?.owner !== 'string' || !req.body.owner.trim()) return res.status(400).json({ error: 'Send { owner } with a household owner or "joint".' });
    return withStore(res, db => {
      if (!db) throw notFound();
      const r = moneyStore.tx(db, () => purse.setOwner(db, req.params.id, req.body.owner));
      if (!r) throw notFound();
      return { account: r, accounts: purse.accounts(db) };
    });
  });
  // Budgets (journeys 13 and 14): every budget with its month to date and Overall, what a budget can count (the picker),
  // and Manage's writes: add, edit the limit, the period or what it counts, remove (history kept). The same gates as the
  // rest: a read needs the header and no foreign Origin, a write this server's own page. Each write is one transaction
  // through the ported budget_set / budget_remove, and answers with the fresh view and purse so the page redraws.
  const budgetJson = express.json({ limit: '32kb' });
  const noStoreYet = () => Object.assign(new Error('There is no money store yet: link a bank or bring Finnamon over first.'), { status: 409 });
  app.get('/api/money/budgets', moneyRead, (req, res) => withStore(res, db => (db ? purse.budgetsView(db) : null)));
  app.get('/api/money/budgets/choices', moneyRead, (req, res) => withStore(res, db => (db ? purse.budgetChoices(db) : { categories: [], merchants: [] })));
  const budgetWrite = fn => [moneyGate, budgetJson, (req, res) => withStore(res, db => {
    if (!db) throw noStoreYet();
    const budget = moneyStore.tx(db, () => fn(db, req));
    return { budget, budgets: purse.budgetsView(db), purse: purse.purse(db, countInfo(db)) };
  })];
  app.post('/api/money/budgets', ...budgetWrite((db, req) => purse.createBudget(db, req.body ?? {})));
  app.put('/api/money/budgets/:id', ...budgetWrite((db, req) => purse.editBudget(db, req.params.id, req.body ?? {})));
  app.delete('/api/money/budgets/:id', ...budgetWrite((db, req) => purse.removeBudget(db, req.params.id)));
  // A ledger row's modal (journey 15 and 16, server/money/ledger.js): Cash, Investments or Liabilities with their accounts
  // and recent transactions from tx_now (?q= searches this year, ?uncategorized=1 only the charges with no category), or
  // Property with each thing's value history. The category picker's write goes through tx_category_set, or
  // tx_merchant_rule when every charge from the merchant should follow. The same gates as the budgets.
  app.get('/api/money/ledger/:kind', moneyRead, (req, res) => withStore(res, db => {
    const kind = String(req.params.kind);
    if (!ledgerView.KINDS.includes(kind)) throw Object.assign(new Error('No such ledger row.'), { status: 404 });
    if (!db) return kind === 'property' ? { kind, total: 0, share: null, n: 0, things: [] } : { kind, total: 0, share: null, n: 0, accounts: [], transactions: [], shown: 0, count: 0, scope: 'year' };
    return ledgerView.ledger(db, kind, { q: String(req.query.q ?? '').slice(0, 80), uncategorized: req.query.uncategorized === '1' });
  }));
  app.put('/api/money/transactions/:id/category', moneyGate, budgetJson, (req, res) => withStore(res, db => {
    if (!db) throw noStoreYet();
    const b = req.body ?? {};
    if (b.category != null && typeof b.category !== 'string') throw Object.assign(new Error('Send { category, every_from_merchant }.'), { status: 400 });
    const result = moneyStore.tx(db, () => ledgerView.setCategory(db, req.params.id, { category: b.category ?? null, every_from_merchant: b.every_from_merchant === true }));
    return { result, purse: purse.purse(db, countInfo(db)) };
  }));
  // Things you own or owe by hand (journey 16, server/money/properties.js): add one (a home, a car, other property, cash,
  // a loan someone holds), set a new value, remove one. Adding the first may make the store, as a first bank by file
  // does. Each write answers with the fresh accounts and purse, then closes a yearly note whose values are all new.
  const assetFail = (res, err) => {
    if (err?.status && err.status < 500) return res.status(err.status).json({ error: `${err.message[0].toUpperCase()}${err.message.slice(1)}${/[.!?]$/.test(err.message) ? '' : '.'}` });
    if (err?.code === 'MONEY_DB_NEWER') return res.status(409).json({ error: err.message, code: err.code });
    console.error('Money: a by-hand value:', err?.message ?? err); // the server's log only
    return res.status(500).json({ error: 'That didn\'t save. The server\'s log says why.' });
  };
  const assetDone = (db, out) => { assetStale.resolveUpdated(db); return { ...out, ...moneyNow(db), property: ledgerView.ledger(db, 'property') }; };
  const thingArgs = b => ({ value: b.value, note: typeof b.note === 'string' ? b.note : null });
  app.post('/api/money/assets', moneyGate, budgetJson, async (req, res) => {
    const b = req.body ?? {};
    try {
      res.json(await withDb(db => assetDone(db, { thing: byHandValues.addThing(db, { kind: String(b.kind ?? ''), name: String(b.name ?? ''), ...thingArgs(b), about: typeof b.about === 'string' ? b.about : null }) }), { create: true }));
      moneyTimer.ensure(); // the first thing may have made the store: the yearly check runs with the count
      moneyAlerts.route();
    } catch (err) { assetFail(res, err); }
  });
  app.post('/api/money/assets/:id/value', moneyGate, budgetJson, async (req, res) => {
    try {
      res.json(await withDb(db => {
        const r = byHandValues.setThing(db, req.params.id, thingArgs(req.body ?? {}));
        if (!r) throw Object.assign(new Error('No such thing. It may have been removed.'), { status: 404 });
        return assetDone(db, { thing: r });
      }));
      moneyAlerts.route();
    } catch (err) { assetFail(res, err?.code === 'NO_SUCH_BANK' ? Object.assign(new Error('No such thing.'), { status: 404 }) : err); }
  });
  app.delete('/api/money/assets/:id', moneyGate, async (req, res) => {
    try {
      res.json(await withDb(db => {
        const history = req.query.history === 'keep' || req.query.history === 'delete' ? req.query.history : null; // M12's choice, as a bank's
        if (!byHandValues.removeThing(db, req.params.id, { history })) throw Object.assign(new Error('No such thing. It may have been removed.'), { status: 404 });
        return assetDone(db, { removed: true });
      }));
      moneyAlerts.route();
    } catch (err) { assetFail(res, err?.code === 'NO_SUCH_BANK' ? Object.assign(new Error('No such thing.'), { status: 404 }) : err); }
  });
  // Plaid: the keys form, linking a bank (Hosted Link), Reconnect and Remove (server/money/plaid-link.js, a port of
  // Finnamon's link.py). The same gates. The keys arrive only on POST /api/money/plaid/keys and go only to secrets.js;
  // no response carries a key, a token or Plaid's own words: names, ids, counts and states, and Plaid's error code.
  app.get('/api/money/plaid/keys', moneyRead, (req, res) => res.json({ keys: moneySecrets.keysView(configDir) }));
  // A body that isn't JSON gets plain words: Express's own error page would quote the parser's message, which can quote the body
  const quietJson = (req, res, next) => moneyJson(req, res, err => (err ? res.status(400).json({ error: 'Send JSON.' }) : next()));
  app.post('/api/money/plaid/keys', moneyGate, quietJson, (req, res) => {
    const b = req.body ?? {};
    try {
      res.json({ keys: moneySecrets.setPlaidKeys(configDir, { client_id: typeof b.client_id === 'string' ? b.client_id : '', secret: typeof b.secret === 'string' ? b.secret : '', environment: b.environment }) });
    } catch (err) {
      if (err instanceof moneySecrets.KeysError) return res.status(err.code === 'KEYS_CONFLICT' ? 409 : 400).json({ error: err.message, code: err.code });
      if (err instanceof moneySecrets.SecretsFormatError) return res.status(409).json({ error: err.message, code: 'SECRETS_FORMAT' });
      console.error('Money: saving the Plaid keys failed:', err?.code ?? err?.name); // never the error itself: it could quote the body
      res.status(500).json({ error: 'The keys weren\'t saved. The server\'s log says why.' });
    }
  });
  const linkOpts = () => ({ configDir, plaid: moneyTimer.plaid, exclusive: fn => moneyTimer.pauseFor(fn) });
  // Plaid's page: an https URL, or a fake Plaid's loopback page while one stands in for Plaid (tests, drives)
  const plaidPage = u => (typeof u === 'string' && (/^https:\/\/[^\s]+$/.test(u) || (process.env.STAR_QUEST_PLAID_URL && plaidFakeBase(process.env.STAR_QUEST_PLAID_URL) && /^http:\/\/127\.0\.0\.1:\d+\/[^\s]*$/.test(u))) ? u : null);
  const PLAID_WORDS = {
    NO_CREDENTIALS: 'Add your Plaid keys first.',
    INVALID_API_KEYS: 'Plaid refused the keys. Check the client_id, and the secret for the environment you picked.',
    INVALID_ACCESS_TOKEN: 'Plaid no longer knows this login.',
    ITEM_NOT_FOUND: 'Plaid no longer knows this login.',
    RATE_LIMIT_EXCEEDED: 'Plaid asked us to slow down. Try again in a minute.',
    NETWORK_ERROR: 'Plaid couldn\'t be reached. Try again in a minute.',
    INVALID_LINK_TOKEN: 'That Plaid page has expired. Start again.',
  };
  const plaidFail = (res, err, what) => {
    if (err instanceof PlaidError) return res.status(502).json({ error: `${PLAID_WORDS[err.code] ?? `Plaid answered ${err.code}.`}`, code: err.code });
    if (err instanceof plaidLink.LinkError) return res.status(404).json({ error: 'No such bank.', code: err.code });
    if (err?.code === 'MONEY_DB_NEWER') return res.status(409).json({ error: err.message, code: err.code });
    console.error(`Money: ${what} failed:`, err?.message ?? err); // the server's log only
    return res.status(500).json({ error: `${what[0].toUpperCase()}${what.slice(1)} stopped with an error. The server's log says why.` });
  };
  // The store for a write that may be the first (linking the first bank makes it); null-safe close
  const withDb = async (fn, { create = false } = {}) => {
    const path = moneyStore.dbPath(configDir);
    if (!create && !existsSync(path)) throw new plaidLink.LinkError('no store', 'NO_SUCH_BANK');
    const db = moneyStore.connect(path);
    try { return await fn(db); } finally { db.close(); }
  };
  const moneyNow = db => ({ accounts: purse.accounts(db), purse: purse.purse(db, countInfo(db)) });
  // What the plate shows of a linked bank: its name, counts and new accounts (the bank's rows in the modal's shape).
  // s is plaidLink.linkSummary of a link result, or a remembered finished link (plaidLink.finishedLink).
  const linkedView = (db, s) => {
    const now = moneyNow(db);
    const bank = now.accounts.banks.find(b => b.logins?.some(l => l.id === s.item_id));
    const ids = new Set(db.prepare('SELECT account_id FROM accounts WHERE item_id=?').all(s.item_id).map(x => x.account_id));
    return {
      state: 'linked', item_id: s.item_id, institution: s.institution ?? bank?.name ?? null,
      transactions: s.transactions ?? 0, synced: !s.error, error: s.error ?? null,
      new_accounts: bank ? bank.accounts.filter(a => ids.has(a.id)) : [], marked_joint: s.marked_joint ?? 0, ...now,
    };
  };
  // How long the plate's check waits on an exchange and first count before it answers "counting" and lets it finish
  // on its own (a brokerage's first count can take minutes; the plate's next poll finds it in state.finished_links)
  const LINK_WAIT_MS = moneyOpts.linkWaitMs ?? 4000;
  app.post('/api/money/plaid/link', moneyGate, async (req, res) => {
    if (!moneySecrets.keysView(configDir).ready) return res.status(409).json({ error: 'Add your Plaid keys first.', code: 'NO_CREDENTIALS' });
    try {
      const out = await withDb(async db => {
        const r = await plaidLink.startPending(db, moneyStore.filing(db, moneyStore.JOINT), linkOpts());
        if (r.state === 'linked') return linkedView(db, plaidLink.linkSummary(r));
        const url = plaidPage(r.url);
        if (!url) return { state: 'error', error: 'Plaid sent no login page. Try again in a minute.' };
        return { state: 'open', url, reused: !!r.reused, session: r.session ?? null };
      }, { create: true });
      moneyTimer.ensure(); // the first bank made the store: the timer counts it from now on
      res.json(out);
    } catch (err) { plaidFail(res, err, 'starting the Plaid login'); }
  });
  // The plate's poll, keyed to its own add by { session } (from /plaid/link): linked once THAT add is completed, by this
  // poll or by the count timer's tick; counting while it is being exchanged and counted; else waiting | closed |
  // expired, or none (nothing pending and no word of this session).
  app.post('/api/money/plaid/link/check', moneyGate, quietJson, async (req, res) => {
    const session = typeof req.body?.session === 'string' ? req.body.session : null;
    try {
      if (!existsSync(moneyStore.dbPath(configDir))) return res.json({ state: 'none' });
      res.json(await withDb(async db => {
        const over = f => (f.state === 'expired' ? { state: 'expired' } : linkedView(db, f));
        const done = plaidLink.finishedLink(db, session);
        if (done) return over(done);
        const pending = plaidLink.pendingSession(db);
        if (session && pending && pending !== session) return { state: 'none' }; // another add is pending: never report its outcome as this one's
        if (plaidLink.checkingPending(configDir)) return { state: plaidLink.pendingPhase(db) }; // another caller is on it
        const run = (async () => { // its own connection: it may outlive this request
          const own = moneyStore.connect(moneyStore.dbPath(configDir));
          try { return await plaidLink.checkPending(own, linkOpts()); } finally { own.close(); }
        })();
        const slow = Symbol('slow');
        let timer;
        const r = await Promise.race([run, new Promise(ok => { timer = setTimeout(ok, LINK_WAIT_MS, slow); })]).finally(() => clearTimeout(timer));
        if (r === slow) {
          run.catch(err => console.error('Money: finishing a bank link failed:', err?.code ?? err?.message ?? err));
          return { state: plaidLink.pendingPhase(db) };
        }
        if (!r) { // nothing pending: completed by a caller that finished first, or no word of this session
          const late = plaidLink.finishedLink(db, session);
          return late ? over(late) : { state: 'none' };
        }
        if (r.state === 'linked') return linkedView(db, plaidLink.linkSummary(r));
        return { state: r.state }; // waiting | closed | expired
      }));
    } catch (err) { plaidFail(res, err, 'checking the Plaid login'); }
  });
  app.post('/api/money/banks/:item/reconnect', moneyGate, async (req, res) => {
    if (!moneySecrets.keysView(configDir).ready) return res.status(409).json({ error: 'Add your Plaid keys first.', code: 'NO_CREDENTIALS' });
    try {
      res.json(await withDb(async db => {
        const r = await plaidLink.startUpdate(db, req.params.item, linkOpts());
        const url = plaidPage(r.url);
        if (!url) return { state: 'error', error: 'Plaid sent no login page. Try again in a minute.' };
        return { state: 'open', url, reused: r.reused, institution: r.institution, valid_for: plaidLink.UPDATE_LINK_VALID };
      }));
    } catch (err) { plaidFail(res, err, 'starting the Plaid login'); }
  });
  app.post('/api/money/banks/:item/reconnect/check', moneyGate, async (req, res) => {
    const item = req.params.item;
    try {
      res.json(await withDb(async db => {
        const done = (await plaidLink.checkUpdates(db, linkOpts())).find(r => r.item_id === item);
        if (done) return { state: done.sync.synced ? 'reconnected' : done.sync.transient ? 'waiting' : 'refused', error: done.sync.synced ? null : done.sync.error, ...moneyNow(db) };
        if (plaidLink.updateSessions(db).some(x => x.item_id === item)) return { state: 'waiting' };
        const row = db.prepare('SELECT status FROM items WHERE item_id=?').get(item);
        return { state: row?.status === 'good' ? 'over' : 'closed', ...moneyNow(db) };
      }));
    } catch (err) { plaidFail(res, err, 'checking the Plaid login'); }
  });
  // Remove a bank, any kind (server/money/remove.js): Plaid's /item/remove, SimpleFIN's access link (and the Bridge's
  // page to disconnect there), a bank by file or by hand; then keep history (hidden, under By file) or delete it
  app.post('/api/money/banks/:item/remove', moneyGate, quietJson, async (req, res) => {
    const history = req.body?.history;
    if (history !== 'keep' && history !== 'delete') return res.status(400).json({ error: 'Send { history: "keep" } or { history: "delete" }.' });
    try {
      res.json(await withDb(async db => {
        const r = await removeBank(db, req.params.item, { ...linkOpts(), history });
        return { removed: { institution: r.institution, accounts: r.accounts, history: r.history, kind: r.kind, ...(r.kind === 'simplefin' ? { bridge_url: simplefinSync.BRIDGE_URL } : {}) }, ...moneyNow(db) };
      }));
    } catch (err) { plaidFail(res, err, 'removing the bank'); }
  });
  // SimpleFIN Bridge (server/money/simplefin.js, sync-simplefin.js): the plate's setup token arrives here once, in the
  // body only. It is claimed at once (one POST to the claim URL inside it), the access URL goes to secrets.toml's
  // [simplefin] through secrets.js, and the first count runs, all with the timer held. Neither the token nor the access
  // URL is ever logged or answered: the response carries bank names, account rows, counts and a plain-words error.
  const SIMPLEFIN_STATUS = { BAD_TOKEN: 400, TOKEN_USED: 409, CLAIM_FAILED: 502, QUOTA: 429, BAD_ACCESS_URL: 502, NETWORK_ERROR: 502 };
  app.post('/api/money/simplefin/claim', moneyGate, quietJson, async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!token.trim()) return res.status(400).json({ error: 'Paste the setup token from SimpleFIN Bridge.', code: 'BAD_TOKEN' });
    try {
      const out = await moneyTimer.pauseFor(() => withDb(async db => {
        const r = await simplefinSync.claim(db, token, { client: moneyTimer.simplefin, configDir });
        const now = moneyNow(db);
        const ids = new Set(r.banks);
        const banks = now.accounts.banks.filter(b => b.provider === 'simplefin' && b.logins.some(l => ids.has(l.id)));
        return {
          state: 'linked', banks: banks.map(b => ({ name: b.name, status: b.status, accounts: b.accounts })),
          new_accounts: banks.flatMap(b => b.accounts), transactions: r.results.reduce((n, x) => n + (x.transactions || 0), 0),
          errors: r.results.filter(x => x.error).length, ...now,
        };
      }, { create: true }));
      moneyTimer.ensure(); // the first bank may have made the store: the timer counts it from now on
      res.json(out);
    } catch (err) {
      if (err instanceof SimpleFinError) return res.status(SIMPLEFIN_STATUS[err.code] ?? 502).json({ error: err.message, code: err.code });
      if (err?.code === 'MONEY_DB_NEWER') return res.status(409).json({ error: err.message, code: err.code });
      if (err instanceof moneySecrets.SecretsFormatError) return res.status(409).json({ error: err.message, code: 'SECRETS_FORMAT' });
      console.error('Money: claiming the SimpleFIN token failed:', err?.code ?? err?.name); // never the error itself: it could quote the token
      res.status(500).json({ error: 'Connecting SimpleFIN stopped with an error. The server\'s log says why.' });
    }
  });
  // Banks by file (server/money/imports.js, a port of Finnamon's imports.py): Add an account → From a file, then a file
  // import in four steps: the upload (CSV, OFX or QFX, 10 MB), the column matching for a CSV layout seen for the first
  // time, the preview, the commit. The same gates. A statement is held in this process's memory only, under a random
  // token, until it is committed, replaced or 30 minutes old: it is never written to disk, never logged (errors name a
  // row count, never a cell) and never handed to Vega or put in the Backpack.
  const UPLOAD_TTL_MS = 30 * 60e3, UPLOADS_MAX = 4;
  const uploads = new Map(); // token → { item, account, name, sha256, format, text, layout, at }
  const pruneUploads = () => {
    for (const [k, u] of uploads) if (Date.now() - u.at > UPLOAD_TTL_MS) uploads.delete(k);
    while (uploads.size > UPLOADS_MAX) uploads.delete(uploads.keys().next().value);
  };
  const uploadPrune = setInterval(pruneUploads, 60e3); uploadPrune.unref(); // a statement nobody committed leaves memory within a minute of its 30
  const fileFail = (res, err, what) => {
    if (err instanceof fileImports.ImportError) return res.status(400).json({ error: `${err.message[0].toUpperCase()}${err.message.slice(1)}.`.replace(/\.\.$/, '.'), code: 'IMPORT_REFUSED' });
    if (err instanceof plaidLink.LinkError) return res.status(404).json({ error: 'No such bank by file.', code: err.code });
    if (err?.code === 'MONEY_DB_NEWER') return res.status(409).json({ error: err.message, code: err.code });
    console.error(`Money: ${what} failed:`, err?.code ?? err?.name); // never the error itself: it could quote the file
    return res.status(500).json({ error: `${what[0].toUpperCase()}${what.slice(1)} stopped with an error. The server's log says why.` });
  };
  // The bank by file and the account in it an import writes to; a Plaid, SimpleFIN or by-hand bank is no such bank
  const fileTarget = (db, item, account) => {
    const bank = fileImports.fileBank(db, item);
    if (!bank) throw new plaidLink.LinkError('not a bank by file', 'NO_SUCH_BANK');
    const acct = db.prepare('SELECT account_id, name, mask, type FROM accounts WHERE account_id=? AND item_id=?').get(String(account ?? ''), bank.item_id);
    if (!acct) throw new fileImports.ImportError(`pick one of ${bank.institution}'s accounts to import into`);
    return { bank, acct };
  };
  const fileName = n => String(n ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120) || 'statement';
  const decode = buf => { // UTF-8, else Windows-1252 (an OFX 1.x file's CHARSET:1252)
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
  };
  // A mapping as the page sends it: { columns: { role: index }, date_format: 'dmy' | null, flip }
  const mappingOf = m => (m && typeof m === 'object' && m.columns && typeof m.columns === 'object'
    ? { columns: Object.fromEntries(Object.entries(m.columns).filter(([, v]) => Number.isInteger(v))), date_format: m.date_format === 'dmy' ? 'dmy' : null, flip: m.flip === true }
    : null);
  const fileView = u => ({ name: u.name, format: u.format, size: u.size });
  const previewOf = (db, u, mapping, flip) => {
    const parsed = fileImports.readFile(u.text, { format: u.format, mapping });
    const p = fileImports.previewImport(db, u.account, parsed, { flip });
    return { ...p, rows: p.rows.slice(0, 400), shown: Math.min(400, p.rows.length), total: p.rows.length, ofx: u.format === 'csv' ? null : { account_last4: parsed.account_last4, card: parsed.card } };
  };
  app.post('/api/money/files', moneyGate, quietJson, async (req, res) => {
    const b = req.body ?? {};
    try {
      res.json(await withDb(db => {
        const r = fileImports.addFileAccount(db, { name: String(b.name ?? ''), institution: String(b.institution ?? ''), kind: Object.hasOwn(fileImports.KINDS, b.kind) ? b.kind : 'checking' });
        return { account: r, ...moneyNow(db) };
      }, { create: true }));
    } catch (err) { fileFail(res, err, 'adding the account'); }
  });
  app.post('/api/money/banks/:item/import', moneyGate, (req, res, next) => express.raw({ type: () => true, limit: fileImports.MAX_BYTES })(req, res, err => {
    if (!err) return next();
    req.resume();
    return res.status(err.type === 'entity.too.large' ? 413 : 400).json({ error: err.type === 'entity.too.large' ? 'That file is over 10 MB. Download a shorter date range.' : 'The file didn\'t arrive. Try again.' });
  }), async (req, res) => {
    try {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!buf.length) throw new fileImports.ImportError('the file is empty');
      res.json(await withDb(db => {
        const { bank, acct } = fileTarget(db, req.params.item, req.query.account);
        const name = fileName(req.query.name), text = decode(buf);
        const format = fileImports.isOfx(text) ? (/\.qfx$/i.test(name) ? 'qfx' : 'ofx') : 'csv';
        const u = { item: bank.item_id, account: acct.account_id, name, size: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), format, text, layout: null, at: Date.now() };
        const token = randomBytes(18).toString('base64url');
        if (format === 'csv') {
          u.layout = fileImports.layout(text);
          const saved = fileImports.savedMapping(db, bank.item_id, u.layout.sig);
          uploads.set(token, u);
          pruneUploads();
          const { columns: cols, ...shape } = u.layout;
          if (!saved) return { state: 'match', token, file: fileView(u), layout: { ...shape, columns: cols.slice(0, 40) } };
          return { state: 'preview', token, file: fileView(u), layout: { ...shape, columns: cols.slice(0, 40) }, mapping: saved, preview: previewOf(db, u, saved, saved.flip) };
        }
        uploads.set(token, u);
        pruneUploads();
        return { state: 'preview', token, file: fileView(u), mapping: null, preview: previewOf(db, u, null, false) };
      }));
    } catch (err) { fileFail(res, err, 'reading the file'); }
  });
  const uploadOf = (req) => {
    pruneUploads();
    const u = uploads.get(String(req.body?.token ?? ''));
    if (!u || u.item !== req.params.item) throw new fileImports.ImportError('that file is no longer here (files are kept for 30 minutes, in memory only); pick it again');
    return u;
  };
  app.post('/api/money/banks/:item/import/preview', moneyGate, quietJson, async (req, res) => {
    try {
      res.json(await withDb(db => {
        const u = uploadOf(req);
        const mapping = u.format === 'csv' ? mappingOf(req.body?.mapping) : null;
        const flip = mapping ? mapping.flip : req.body?.flip === true;
        if (mapping && req.body?.remember === true) {
          const headers = u.layout.header ? Object.fromEntries(Object.entries(mapping.columns).map(([k, i]) => [k, u.layout.columns[i]?.header ?? ''])) : {};
          fileImports.saveMapping(db, u.item, u.layout.sig, mapping, headers);
        }
        return { state: 'preview', file: fileView(u), preview: previewOf(db, u, mapping ?? (u.format === 'csv' ? fileImports.savedMapping(db, u.item, u.layout.sig) : null), flip) };
      }));
    } catch (err) { fileFail(res, err, 'previewing the file'); }
  });
  app.post('/api/money/banks/:item/import/commit', moneyGate, quietJson, async (req, res) => {
    try {
      res.json(await withDb(db => {
        const u = uploadOf(req);
        const mapping = u.format === 'csv' ? (mappingOf(req.body?.mapping) ?? fileImports.savedMapping(db, u.item, u.layout.sig)) : null;
        const flip = mapping ? mapping.flip : req.body?.flip === true;
        const parsed = fileImports.readFile(u.text, { format: u.format, mapping });
        let balance = null; // typed on the preview for a file with no balance of its own
        if (req.body?.balance !== undefined && req.body.balance !== null && req.body.balance !== '') {
          balance = Number(String(req.body.balance).replace(/[\s$,]/g, ''));
          if (!Number.isFinite(balance) || Math.abs(balance) > 1e10) throw new fileImports.ImportError('the balance has to be a number, like 1200 or 1234.56');
        }
        const s = fileImports.commitImport(db, u.item, u.account, parsed, { name: u.name, sha256: u.sha256, format: u.format }, { balance });
        uploads.delete(String(req.body.token));
        return { state: 'done', file: fileView(u), done: { added: s.added, already: s.already, skipped: s.skipped, from: s.from, to: s.to, balance: s.balance, uncategorized: s.uncategorized ?? 0 }, account_id: u.account, ...moneyNow(db) };
      }));
    } catch (err) { fileFail(res, err, 'importing the file'); }
  });
  // Remove repeats… (server/money/repeats.js): a bank by file's rows stored twice or more under different wordings, removed
  // only on the user's say-so, after the usual money backup, with the count timer held
  app.post('/api/money/banks/:item/repeats/remove', moneyGate, quietJson, async (req, res) => {
    try {
      res.json(await moneyTimer.pauseFor(() => withDb(db => {
        if (!fileImports.fileBank(db, req.params.item)) throw new plaidLink.LinkError('not a bank by file', 'NO_SUCH_BANK');
        // the by-file logins of the bank the modal showed this count on (purse.js's grouping), never one merely named alike
        const items = purse.accounts(db).banks.find(b => b.file?.items?.includes(req.params.item))?.file.items ?? [req.params.item];
        const r = moneyRepeats.remove(db, configDir, { itemIds: items });
        return { removed: { groups: r.groups, rows: r.rows, backup: r.backup }, ...moneyNow(db) };
      })));
    } catch (err) { fileFail(res, err, 'removing the repeats'); }
  });
  app.post('/api/money/banks/:item/import/cancel', moneyGate, quietJson, (req, res) => {
    uploads.delete(String(req.body?.token ?? ''));
    res.json({ ok: true });
  });
  // The Map page is hidden for now (no clear use yet): old links land on Quests. Drop this line to bring it back.
  app.get('/map.html', (req, res) => res.redirect('quests.html'));
  app.use(express.static(join(root, 'public')));
  app.use(express.static(join(root, 'docs/mocks'), { index: false }));

  // An agent's screen by its Party name: 'billion', or a worker's card id
  const screenOf = agent => (agent === 'billion' ? (billion?.running ? billion.screen : null) : typeof agent === 'string' && quests.screenOf(agent)) || null;

  // A socket left half-dead by a Mac's sleep or a Wi-Fi change stays open here until something is sent
  // and goes unanswered: every heartbeatMs each is pinged, and one that answered nothing since the last is cut.
  // Ported from Agent 007's server/ws.js:525-534.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
  }, heartbeatMs);
  heartbeat.unref();

  // --- Home's socket: the protocol of Agent 007's server/ws.js that Home uses.
  wss.on('connection', (ws, req) => {
    // A page on this machine itself (not one through tailscale serve): Settings shows it the remote sign-in link
    const onThisMac = !remoteOrigin(req);
    // A pong or any message proves the link (Agent 007's server/ws.js:548-551): a page's own ping counts too
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', () => { ws.isAlive = true; });
    const send = msg => ws.readyState === 1 && ws.send(JSON.stringify(msg));
    // Party's terminal: one agent's screen, sent while it is open, at most every 100 ms,
    // and the user's keys to that agent's pty (screen-input), only while it is the one open here.
    let watching = null; // { agent, lines, off, timer, push }
    const pageLines = n => (Number.isInteger(n) ? Math.min(PAGE_MAX, Math.max(PAGE_LINES, n)) : PAGE_LINES);
    let inputWindow = 0, inputBytes = 0; // this socket's keys in the current second
    const unwatch = () => { if (watching) { watching.off(); clearTimeout(watching.timer); watching = null; } };
    // lines: how many rows the page wants (more once it is scrolled up to the top; screen-lines raises it while open)
    function watch(agent, lines) {
      unwatch();
      const screen = screenOf(agent);
      if (!screen) return send({ type: 'agent-screen', agent, rows: null, error: 'No such agent is running.' });
      let last = '';
      const push = () => {
        if (watching !== w) return;
        if (ws.bufferedAmount > 1 << 18) { w.timer = setTimeout(() => { w.timer = null; push(); }, 100); return; } // a slow page gets the latest screen later, not a backlog
        const view = screen.view(w.lines); // styled, read only now that a page watches; with its cursor
        if (!view) { unwatch(); return send({ type: 'agent-screen', agent, rows: null, error: 'Its terminal has closed.' }); }
        const data = JSON.stringify({ type: 'agent-screen', agent, rows: view.rows, cursor: view.cursor });
        if (data !== last && ws.readyState === 1) { last = data; ws.send(data); } // a repaint that changed nothing sends nothing
      };
      const w = watching = {
        agent,
        lines: pageLines(lines),
        push,
        timer: null,
        off: screen.onChange(gone => {
          if (!gone) { w.timer ||= setTimeout(() => { w.timer = null; push(); }, 100); return; }
          // Its quest was closed or sent back: the screen is gone, and a later worker is a new plate
          if (watching !== w) return;
          unwatch();
          send({ type: 'agent-screen', agent, rows: null, error: 'Its terminal has closed.' });
        }),
      };
      push();
    }
    ws.on('close', unwatch);
    send({ type: 'welcome', bootId, billionEnabled: billionOpts !== false, billionModel: process.env.BILLION_MODEL || null });
    send({ type: 'chat-list', messages: chat.messages() });
    send(chat.status());
    send(bulletin.view());
    send(quests.view());
    send(backpack.view());
    send(themeState()); // a page loaded before a change elsewhere catches up
    send(colony.view());
    send(accentState());
    // Every page's menu: the gear's dot when origin/main has commits this server doesn't run (no fetch: the last one's)
    updater.info({ cached: true }).then(send, () => {});
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg?.type === 'ping') {
        send({ type: 'pong' }); // the page's dead-man timer (public/billion.js)
      } else if (msg?.type === 'chat-send') {
        const r = chat.userSays(msg.text, { answers: msg.answers, nonce: msg.nonce, files: msg.files, draft: msg.draft, edit: msg.edit });
        send({ type: 'chat-sent', nonce: msg.nonce, ...(r.error ? { error: r.error } : { id: r.id }) });
      } else if (msg?.type === 'chat-cancel') {
        const r = chat.cancel(msg.id);
        send({ type: 'chat-cancelled', id: msg.id, ...(r.error ? { error: r.error, delivered: !!r.delivered } : {}) });
      } else if (msg?.type === 'waiting-answer' || msg?.type === 'waiting-dismiss') {
        const r = msg.type === 'waiting-answer' ? chat.answer(msg.id, msg.answer, { edit: msg.edit }) : chat.dismiss(msg.id);
        if (r.error) send({ type: 'waiting-error', id: msg.id, error: r.error });
      } else if (msg?.type === 'bulletin-done') {
        // Done, or "1d 3d": every item it names; a refusal comes back on the first
        const r = bulletin.done(msg.ids);
        if (r.error) send({ type: 'waiting-error', id: Array.isArray(msg.ids) ? msg.ids[0] : msg.ids, error: r.error });
      } else if (msg?.type === 'bulletin-start') {
        const r = bulletin.startNow();
        send({ type: 'bulletin-started', ...(r.error ? { error: r.error } : { id: r.id }) });
      } else if (msg?.type === 'screen-open') {
        watch(msg.agent, msg.lines);
      } else if (msg?.type === 'screen-lines') {
        // The open terminal scrolled up to its top: send it that many rows from now on
        if (watching && msg.agent === watching.agent) { watching.lines = pageLines(msg.lines); watching.push(); }
      } else if (msg?.type === 'screen-close') {
        unwatch();
      } else if (msg?.type === 'screen-input') {
        // Only to the terminal open on this socket, only a string, capped per frame and per second; a frame
        // over either cap is dropped whole, never in part
        const data = msg.data, t = Date.now();
        if (typeof data !== 'string' || !data || data.length > INPUT_FRAME_MAX || !watching || msg.agent !== watching.agent) return;
        if (t - inputWindow >= 1000) { inputWindow = t; inputBytes = 0; }
        if (inputBytes + data.length > INPUT_PER_SEC) return;
        inputBytes += data.length;
        if (watching.agent === 'billion') billion?.write(data); else quests.writeTo(watching.agent, data);
      } else if (msg?.type === 'billion-start') {
        // Home's and Party's Start now, while Vega is down between restarts: the same gate as the rest of this socket
        // A promise while Claude Code is asked whether it is signed in (server/billion.js, claudePreflight)
        Promise.resolve(billion ? billion.startNow() : { error: 'Vega is turned off (BILLION=0).' })
          .then(r => send({ type: 'billion-started', ...(r.error ? { error: r.error } : {}) }));
      } else if (msg?.type === 'dialog-answer') {
        // Home's button for an option of the Claude Code dialog Vega is stuck on (or a quest card's, for its worker's): the keys that pick it, to its pty.
        // The same gate as screen-input (this socket, its own page and the cookie) and its per-second cap; a stale
        // dialog id is refused, so a button left from the last dialog can't answer this one
        const t = Date.now();
        if (t - inputWindow >= 1000) { inputWindow = t; inputBytes = 0; }
        if (inputBytes + 16 > INPUT_PER_SEC) return;
        inputBytes += 16;
        // agent: a worker's card id (its quest card's buttons, on the Quests page); none for Vega's
        const r = msg.agent != null ? quests.answerDialog(String(msg.agent), String(msg.id ?? ''), msg.option)
          : billion?.running ? billion.answerDialog(String(msg.id ?? ''), msg.option) : { error: 'Vega is not running.' };
        send({ type: 'dialog-answered', id: msg.id, option: msg.option, ...(msg.agent != null ? { agent: String(msg.agent) } : {}), ...(r.error ? { error: r.error } : {}) });
      } else if (msg?.type === 'backpack-remove') {
        // { ids: [...] } deletes several at once; { id } is one
        const r = backpack.remove(Array.isArray(msg.ids) ? msg.ids : [msg.id]);
        if (r.error) send({ type: 'waiting-error', id: 'backpack', error: r.error });
      } else if (msg?.type === 'skills-read') {
        try { send({ type: 'skills-state', families: forPage(skillBook()) }); } catch (err) {
          console.error('Could not read the skills:', err); // the message can hold a path: the page gets none
          send({ type: 'skills-state', families: [], error: 'Could not read the installed skills. The server\'s log says why.' });
        }
      } else if (msg?.type === 'map-read') {
        readPlaces({ repos: quests.repos(), cards: quests.cards() }).then(places => send({ type: 'map-state', places }),
          err => { console.error('Could not read the map:', err); send({ type: 'map-state', places: [], error: 'Could not read the places. The server\'s log says why.' }); });
      } else if (msg?.type === 'update-read') {
        // fresh: Check for updates (a git fetch, at most every 10 s); otherwise the last fetch, if under 10 minutes old
        updater.info({ fresh: !!msg.fresh }).then(send, err => { console.error('Could not read the version:', err); send({ type: 'update-state', version: null, error: 'Could not read the version. The server\'s log says why.' }); });
      } else if (msg?.type === 'update-start') {
        updater.start({ mode: msg.mode === 'now' || msg.mode === 'wait' ? msg.mode : undefined })
          .then(r => send({ type: 'update-started', ...r }), err => send({ type: 'update-started', error: `Could not start the update: ${err.message}` }));
      } else if (msg?.type === 'update-cancel') {
        send({ type: 'update-started', ...updater.cancel() });
      } else if (msg?.type === 'theme-set') {
        // Settings' Theme: saved in config.json, then every open page (every device's) changes its backdrop
        const r = saveTheme(configDir, msg.theme);
        if (r.error) send({ type: 'waiting-error', id: 'theme', error: r.error });
        else { broadcast(themeState()); broadcast(accentState()); } // with no accent of its own chosen, the theme's own follows
      } else if (msg?.type === 'accent-set') {
        // Settings' Accent: the same, for the UI's glowing colour
        const r = saveAccent(configDir, msg.accent);
        if (r.error) send({ type: 'waiting-error', id: 'accent', error: r.error });
        else broadcast(accentState());
      } else if (msg?.type === 'remote-read') {
        send(remoteState(onThisMac));
      } else if (msg?.type === 'keys-read') {
        keys.get().then(list => send({ type: 'keys-state', keys: list }), err => send({ type: 'keys-state', keys: [], error: `Could not read the keys: ${err.message}` }));
      }
    });
  });
  // The status text fades and pending requests age out on their own; a bulletin comes due
  // and a schedule comes due, a To do quest gets a worker, a PR is merged, Vega's cycle is due
  // An update waiting for the workers holds the dispatch: no new quest starts under it
  const tick = setInterval(() => { chat.publish(); bulletin.tick(); watchAgents(); quests.tick(); wake.tick(); updater.tick(); noticeDialog(); }, 10_000);
  tick.unref();

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  const actual = server.address().port;
  cookieName = `star_quest_${actual}`;
  remoteCookie = `star_quest_remote_${actual}`;
  mcpUrl = `http://${host.includes(':') ? `[${host}]` : host}:${actual}/mcp`; // loopback, checked above
  if (billionOpts !== false) {
    // One for the server's life: restarted when its Claude Code exits, its queue kept (startBillion)
    billion = startBillion({ configDir, mcpUrl, skillSettings: packages.settings, toolNames: vegaToolNames, onChange: () => { chat.publish(); noticeDialog(); }, ...billionOpts });
    chat.requeue(); // messages left queued by the last server
    chat.publish();
  }
  quests.resume(); // after a restart, the workers that can come back, now that /mcp answers (Vega is told, once it is up)
  bulletin.tick();
  quests.tick();
  return {
    port: actual,
    url: `http://localhost:${actual}/?t=${token}`, // the link to open it with: print it, never log it elsewhere
    cookie: `${cookieName}=${token}`, // for the tests' requests
    get remote() { const r = remote(); return r.origins.length && r.token ? r.origins[0] : null; }, // the tailnet URL, when remote access is on
    chat,
    turns,
    bulletin,
    quests,
    backpack,
    wake,
    updater,
    watcher,
    watchAgents,
    tts,
    packages,
    get billion() { return billion; },
    moneyTimer,
    moneyAlerts,
    colony,
    close() {
      moneyTimer.stop();
      const counting = colony.close(); // a scan under way stops at its next folder and writes nothing
      toolStreams.close();
      clearInterval(tick);
      clearTimeout(noticeTimer);
      clearInterval(heartbeat);
      clearInterval(uploadPrune);
      uploads.clear();
      tts.close();
      billion?.stop();
      quests.stop();
      wss.clients.forEach(c => c.terminate());
      wss.close();
      return Promise.all([counting, new Promise(r => server.close(r))]);
    },
  };
}
