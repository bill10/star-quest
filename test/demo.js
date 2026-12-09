// Star Quest's real server with the scripted Vega (test/fake-billion.js), on
// a throwaway config dir seeded with a short thread: Home for manual checks and
// screenshots, with no Claude usage.
//   npm run demo [-- port]      then open http://localhost:<port>  (DEMO_FRESH=1: a fresh install's colony, every project an empty lot)
// Each of your turns spends about 42k made-up tokens, which land on the site it poured into when it ends. Say "ask …" to have Vega put a question to you, "exit" to have it quit (Star Quest restarts it). Name a project in a message
// ("Finnamon: export the pantry list") and Vega reads one of its quests mid-turn, so Home's colony pours into Finnamon's site;
// any other message pours onto the landing pad (Vega is no district: its own spend shows in the corner's total only). The scripted workers on the In progress quests trickle into their repos' sites. The Bulletin opens on a
// morning bulletin: four open questions and two notes (one new since it), with thirty past ones folded under it. The Quests
// open on the mock's board: throwaway git repos in a temp dir, scripted
// workers (test/fake-worker.js) on the In progress quests, a made-up gh, and
// Vega's Daily routine schedule, whose next run the Bulletin names. Three of
// those repos have made-up GitHub remotes. Skills is a star chart of a scratch HOME's
// packages (test/fake-skills.js), its Install and Uninstall stubbed: nothing is downloaded or removed. Party
// shows Vega and those workers, each terminal live, typed into from Party. The
// Backpack holds the mock's files (two drawn images, notes and a table to preview), and its keys come from a scripted
// claude, gh and git (demoKeys): made-up names, nothing of this machine's.
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { crc32, deflateSync } from 'zlib';
import { startServer } from '../server/index.js';
import { nextCronIso } from '../server/cron.js';
import { projectKey } from '../server/tokens.js';

const FAKE = fileURLToPath(new URL('./fake-billion.js', import.meta.url));
// restarted: started again after it exited, so --continue, as claudeCommand resumes its conversation
export const fakeBillion = ({ mcpConfig, settings, restarted }) => ({ file: process.execPath, args: [FAKE, '--mcp-config', mcpConfig, ...(settings ? ['--settings', settings] : []), ...(restarted ? ['--continue'] : [])], hooks: !!settings });
// Claude Code's input box alone (test/fake-prompt.js): what a terminal's cursor is drawn on
const FAKE_PROMPT = fileURLToPath(new URL('./fake-prompt.js', import.meta.url));
export const fakePrompt = () => ({ file: process.execPath, args: [FAKE_PROMPT] });
const FAKE_WORKER = fileURLToPath(new URL('./fake-worker.js', import.meta.url));
export const fakeWorker = ({ mcpConfig, prompt, sessionId, resume, settings }) => ({ file: process.execPath, args: [FAKE_WORKER, '--mcp-config', mcpConfig, ...(settings ? ['--settings', JSON.stringify(settings)] : []), ...(sessionId ? [resume ? '--resume' : '--session-id', sessionId] : []), prompt] });
// For startServer in the tests: a home with no skills, so no test reads the user's ~/.claude
export const NO_SKILLS = { home: '/nonexistent/star-quest-test-home', claudeDir: '/nonexistent/star-quest-test-home/.claude' };

const iso = (ago = 0) => new Date(Date.now() - ago).toISOString();
export const SEED = [
  { id: 'm1', at: iso(86400e3), from: 'owner', via: 'app', text: 'Ship dark mode for the settings page, and fix the login bug.' },
  { id: 'm2', at: iso(86340e3), from: 'billion', replyTo: 'm1', text: 'On it. Dark mode is mostly styles, so a worker can take it tonight. The login bug needs reading first: a blank page after sign-in usually means a session check gone wrong. I\'ll have both ready for you to look at by morning.' },
];

// A fresh config dir holding the seed thread
export function seededDir() {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-'));
  writeFileSync(join(dir, 'chat.json'), JSON.stringify(SEED));
  return dir;
}

// Yesterday's bulletins, answered, as bulletins.json holds them; what the last of them closed is on the paper until today's
const day = (days, t) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${t}`; };
const done = (num, text, answer, project = 'general', ago = 1) => ({ id: `past-${day(-ago, '')}${num}${text.length}`, n: num, num, project, text, status: 'answered', answer, ...(answer === 'Done' ? { done: true } : {}) });
// Two weeks of older bulletins before those, two a day, as a month of use leaves them: enough to fill the Past bulletins column
const OLDER = [['Agent 007', 'Rerun the nightly build?', 'Rerun'], ['Life Admin', 'Pay the water bill now?', 'Done'], ['Finnamon', 'Rename the Pantry tab to Stock?', 'Keep Pantry'], ['Agent 007', 'Bump the test runner to the new major?', 'Done'], ['Life Admin', 'Renew the library card online?', 'Yes']];
const older = Array.from({ length: 28 }, (_, k) => {
  const ago = 2 + (k >> 1), at = k % 2 ? '08:30' : '15:30', items = Array.from({ length: 1 + (k % 3) }, (_, j) => OLDER[(k + j) % OLDER.length]);
  return { id: day(-ago, at), items: items.map(([project, text, answer], j) => ({ ...done(j + 1, text, answer, project, ago), id: `past-${day(-ago, at)}-${j}` })) };
});
export const PAST = [
  { id: day(-1, '15:30'), items: [done(1, 'Merge PR #58? It deploys the login fix.', 'Merge', 'Agent 007'), done(2, 'Book the dentist for next week?', 'Tuesday 10:00', 'Life Admin'), done(3, 'Clean up the old worktrees on Agent 007?', 'Done', 'Agent 007')] },
  { id: day(-1, '08:30'), items: [done(1, 'The sample-app.test domain is free. Buy it?', 'Not yet', 'Finnamon'), { ...done(2, 'Start the recipe import for Finnamon?', '', 'Finnamon'), status: 'consolidated', answer: undefined }] },
  ...older,
];
// Today's questions, asked with their order (rank), a note, then the brief on top as Vega's routine releases it, and a note after
export const TODAY = [
  ['Agent 007', 'Merge PR #42? It deploys to production. Dark mode for the settings page; CI is green and I’ve read the diff.', ['Merge', 'Not yet'], 'Merge'],
  ['Agent 007', 'Two billing tests are flaky on main. Fix them this week? They failed three runs out of twenty, on the same slow call.', ['Fix them', 'Leave them'], 'Fix them'],
  ['Life Admin', 'The car insurance renews on 30 November at $412, up $38. Renew, or shall I get two quotes?', ['Renew', 'Get two quotes'], 'Get two quotes'],
  ['Finnamon', 'Shared shopping lists: anyone with the link, or only people you invite? Invite-only takes a day longer.', ['Anyone with the link', 'Only people you invite'], 'Only people you invite'],
];
export const BULLETIN_NOTES = [
  ['Life Admin', 'Email digest', 'Nothing urgent overnight. The council confirmed bin day moves to Thursday from December, and the dentist sent a reminder for Tuesday 10:00.'],
  ['Agent 007', 'Merged PR #58', 'The login fix is on main and deployed. Restart Star Quest when you like to pick up the new tools; nothing breaks if you wait.'],
];
export const BRIEF = 'Four questions and your digest. The merge comes first: the noon release can\'t go without your yes.';
export function seedBulletin(app) {
  TODAY.forEach(([project, text, choices, recommended], i) => app.bulletin.notify(text, { project, choices, recommended, rank: i + 1 }));
  const [[project, title, text], after] = BULLETIN_NOTES;
  app.bulletin.note(text, { project, title });
  app.bulletin.releaseNow({ brief: BRIEF }); // as Vega's Daily routine ends
  setTimeout(() => app.bulletin.note(after[2], { project: after[0], title: after[1] }), 1000).unref(); // new since the bulletin
}

// A throwaway git repo with one commit, in a temp dir: { dir, cleanup }
export const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.invalid', ...args], { cwd }).toString();
export function fakeRepo(name = 'sample', root = realpathSync(mkdtempSync(join(tmpdir(), 'sq-repo-')))) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`);
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
  return { dir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

// The mock's quest log (docs/mocks/quests.html), as quests.json holds it, with three quests for scripted workers
const ago = (h, d = 0) => new Date(Date.now() - h * 3600e3 - d * 86400e3).toISOString();
const ahead = d => new Date(Date.now() + d * 86400e3).toISOString();
export function seedQuests(dir) {
  const root = join(dir, 'repos'), repos = {};
  for (const r of ['finnamon', 'agent-007', 'life-admin', 'star-quest']) repos[r] = fakeRepo(r, root).dir;
  // Made-up remotes; ssh is off in these repos, so a worker's fetch fails at once and never leaves the machine
  for (const r of ['finnamon', 'agent-007', 'star-quest']) {
    git(repos[r], 'remote', 'add', 'origin', `git@github.com:example/${r}.git`);
    git(repos[r], 'config', 'protocol.ssh.allow', 'never');
    git(repos[r], 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(repos[r], 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  }
  const card = (id, repo, title, more) => ({ id, title, detail: '', repo: repos[repo], agent: 'claude', model: null, requiresPr: true, state: 'todo', postedAt: ago(0, 1), ...more });
  const held = { holdUntil: ahead(30) }; // demo only: To do stays To do, no worker takes it
  const cards = [
    card('qdemo001', 'finnamon', 'Share a shopping list by link', { ...held, postedAt: ago(0, 1), detail: 'Waits on your answer in this morning\'s bulletin: anyone with the link, or invited people only.' }),
    card('qdemo002', 'agent-007', 'Fix the two flaky billing tests', { ...held, postedAt: ago(0, 2), detail: 'They time out on the same slow call. One fix should cover both.' }),
    card('qdemo003', 'life-admin', 'Renew the car insurance', { runAt: ahead(22), requiresPr: false, detail: '$412 to renew, up $38. I\'d get two quotes first.' }),
    // posted last but starts sooner than the insurance: To do goes by start, so it sits between; its detail is a worker's brief, folded under Details
    card('qdemo009', 'life-admin', 'Remind the owner about the passport renewal form', { runAt: ahead(2), postedAt: ago(0), requiresPr: false, detail: 'Reminder chore, no file changes, no PR. grep -ri "passport" in life-admin for context. Finish with finish_job and a one-line summary of what you told the owner.' }),
    card('qdemo004', 'agent-007', 'Dark mode for the settings page', { state: 'review', worker: 'Heron', reviewAt: ago(2), prUrl: 'https://github.com/example/agent-007/pull/42', prNumber: 42, checks: { total: 14, passed: 14, failed: 0, pending: 0 }, summary: 'Settings follow the system theme, with a switch to override it. Screenshots in the PR.' }),
    card('qdemo005', 'finnamon', 'Import a recipe from a link', { state: 'review', worker: 'Wren', reviewAt: ago(1), prUrl: 'https://github.com/example/finnamon/pull/61', prNumber: 61, checks: { total: 22, passed: 22, failed: 0, pending: 0 }, summary: 'Reads schema.org Recipe markup, and falls back to the page\'s main text.' }),
    card('qdemo006', 'life-admin', 'Nightly HN picks', { schedule: '0 23 * * *', requiresPr: false, nextRunAt: ahead(0.5), runCount: 12, lastRunAt: ago(10), lastRunId: 'qdemo010' }),
    card('qdemo007', 'finnamon', 'Dependency check', { schedule: '0 7 * * 1', nextRunAt: ahead(3), runCount: 4, lastRunAt: ago(0, 4), lastRunId: 'qdemo011' }),
    // Vega's own: it writes the brief and ends with release_bulletin, so the Bulletin says when the next one comes
    card('qdemo014', 'star-quest', 'Daily routine', { schedule: '0 8,15 * * *', requiresPr: false, nextRunAt: nextCronIso('0 8,15 * * *', Date.now()), runCount: 9, lastRunAt: ago(5), detail: 'Read the log, write the brief, then release_bulletin.' }),
    card('qdemo008', 'life-admin', 'Remind the owner to file the gym membership refund', { schedule: '0 9 28 * *', requiresPr: false, nextRunAt: ahead(13) }), // a long title on a monthly schedule: the strip's hardest row
    card('qdemo010', 'life-admin', 'Nightly HN picks', { state: 'done', requiresPr: false, scheduleId: 'qdemo006', doneAt: ago(9), reason: 'Accepted' }),
    card('qdemo011', 'finnamon', 'Dependency check', { state: 'done', scheduleId: 'qdemo007', doneAt: ago(0, 4), prUrl: 'https://github.com/example/finnamon/pull/57', prNumber: 57, reason: 'Merged, PR #57' }),
    card('qdemo012', 'agent-007', 'Clean up the old worktrees', { state: 'done', doneAt: ago(20), requiresPr: false, reason: 'Accepted' }),
    card('qdemo013', 'finnamon', 'Fix the blank page after sign-in', { state: 'done', doneAt: ago(0, 2), prUrl: 'https://github.com/example/finnamon/pull/58', prNumber: 58, reason: 'Merged, PR #58' }),
  ];
  writeFileSync(join(dir, 'quests.json'), JSON.stringify({ repos: Object.values(repos), cards }));
  return repos;
}
// The colony's tokens (server/tokens.js): made-up transcripts, usage numbers only, in a scratch Claude dir, and a colony
// begun a month ago (colony.json's since), so Home's districts stand at four stages, side by side (Vega's own 44M in the
// corner's total only: its desk is no district), finnamon nearly done (its worker the one at work), agent-007's shell going up, life-admin a scaffold after one session,
// and star-quest an empty lot (no tokens since the colony began). fresh (DEMO_FRESH=1): a fresh install instead, the colony
// begun now, so the same transcripts are all from before it and every project is an empty lot. dir: the seeded config dir
// (seedQuests' cards name the quests)
export const COLONY = [['billion', null, 44e6], ['qdemo005', 'finnamon', 9.2e6, true], ['qdemo013', 'finnamon', 5.6e6, true], ['qdemo004', 'agent-007', 3.1e6], ['qdemo010', 'life-admin', 240e3], ['qdemo014', 'star-quest', 0]];
export function seedColony(dir, claudeDir, { fresh = false } = {}) {
  const old = (Date.now() - 2 * 3600e3) / 1000, at = new Date(Date.now() - 2 * 3600e3).toISOString();
  if (!fresh) writeFileSync(join(dir, 'colony.json'), JSON.stringify({ since: Date.now() - 30 * 864e5, allTime: 0 }));
  COLONY.forEach(([quest, , tokens, active], i) => {
    if (!tokens) return;
    const cwd = quest === 'billion' ? join(realpathSync(dir), 'billion') : join(realpathSync(dir), 'worktrees', `${quest}-a1b2c3`);
    const folder = join(claudeDir, 'projects', projectKey(cwd));
    mkdirSync(folder, { recursive: true });
    const lines = Array.from({ length: 4 }, (_, j) => JSON.stringify({ type: 'assistant', message: { id: `msg_demo${i}_${j}`, role: 'assistant', content: [], usage: { input_tokens: 20, output_tokens: Math.round(tokens * .05 - 20), cache_creation_input_tokens: Math.round(tokens * .2), cache_read_input_tokens: Math.round(tokens * 3) } }, timestamp: at }));
    const file = join(folder, 'demo.jsonl');
    writeFileSync(file, `${lines.join('\n')}\n`);
    if (quest !== 'billion' && !active) utimesSync(file, old, old); // only finnamon's worker is at work now
  });
}
// Posted for scripted workers, so they're live In progress, each at its step
export const WORKING = [
  ['finnamon', 'Fix the login bug', 'People with an expired session get a blank page instead of the sign-in form.', 'Reading the login code|Looking for where the session is checked|Writing a failing test|Fixing the expired session check', 'claude-opus-5-5'],
  ['star-quest', 'A game menu for every screen', 'Home, Bulletin, Quests, Skills, Backpack and Party, with a key for each.', 'Reading the mocks|Drawing the quest log', 'claude-opus-5-5'],
  ['life-admin', 'Sort the October receipts', 'Forty-one receipts from the zip you attached, filed by month and category.', 'Unzipping the receipts|Reading the dates|Matching receipts to the bank export', 'claude-haiku-5-5'],
];
export const seedWorkers = app => WORKING.forEach(([repo, title, detail, steps, model]) => app.quests.post({ title, repo, model, detail: `${detail}\n\nFAKE:wait\nFAKE:steps=${steps}` }));
// A small PNG drawn by fill(x, y) => [r, g, b], for the demo's images: no image library
export function png(w, h, fill) {
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set(fill(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
// A browser window on a blank page, and a sketch of a game menu: tabs on a dark ground, one lit
const blankPage = (x, y) => (y < 28 ? [222, 222, 226] : y < 30 ? [200, 200, 206] : y < 52 && x > 60 && x < 420 ? [246, 246, 248] : [255, 255, 255]);
const menuSketch = (x, y) => {
  const tab = Math.floor((x - 16) / 66), inTab = x > 16 && (x - 16) % 66 < 58 && y > 18 && y < 44 && tab < 7;
  if (inTab) return tab === 4 ? [219, 230, 79] : [38, 32, 27];
  if (y > 70 && y < 300 && x > 16 && x < 300) return (y - 70) % 56 < 48 ? [29, 25, 21] : [20, 17, 14];
  if (y > 70 && y < 300 && x > 316 && x < 464) return [38, 32, 27];
  return [20, 17, 14];
};
const NOTES = '# Pricing notes\n\nThree tiers, monthly or yearly:\n\n- Free: one project, 3 quests a day\n- Crew: £8 a month, five projects\n- Fleet: £24 a month, no limits\n\nYearly is two months free. Ask about\nstudent pricing before launch.\n';
const SIGNUPS = 'week,signups,paid,churned\n2026-10-05,142,11,2\n2026-10-12,168,14,3\n2026-10-19,155,12,1\n2026-10-26,201,19,4\n2026-11-02,236,22,2\n2026-11-09,248,25,3\n';
// The mock's Backpack items, as backpack.json and attachments/ hold them, with real contents so each shows its preview. Saved as
// before shown was kept (server/backpack.js shownBefore decides on load): the user's and Vega's in the bag, and two of Heron's
// screenshots for review, off the bag, on its Review card (Dark mode for the settings page)
export function seedBackpack(dir) {
  const items = [
    ['login-blank-page.png', png(480, 300, blankPage), 1, 'Billion', 'Fix the login bug', 'The blank page people get after signing in, before the fix.'],
    ['october-receipts.zip', 8.4e6, 4, 'owner', 'Sort the October receipts', 'All of October\'s receipts. Sort them by card and flag anything over £200.'],
    ['insurance-renewal.pdf', 340e3, 7, 'owner', 'Renew the car insurance'],
    ['finnamon-brand.pdf', 2.1e6, 6, 'owner', null],
    ['pricing-notes.md', NOTES, 2, 'Billion', null, 'What I found on pricing, for Thursday\'s call.'],
    ['signups-by-week.csv', SIGNUPS, 3, 'Billion', 'Sort the October receipts'],
    ['menu-sketch.png', png(480, 320, menuSketch), 0, 'owner', 'A game menu for every screen', 'Roughly what I want the menu to feel like.'],
  ].map(([name, body, days, from, questTitle, why], i) => {
    const id = `00000000-0000-4000-8000-00000000000${i}`, buf = typeof body === 'number' ? Buffer.alloc(Math.round(body), 32) : Buffer.from(body);
    mkdirSync(join(dir, 'attachments', id), { recursive: true });
    writeFileSync(join(dir, 'attachments', id, name), buf);
    return { id, name, size: buf.length, type: '', at: ago(1, days), from, ...(questTitle ? { questId: `qdemo-${i}`, questTitle } : {}), ...(why ? { why } : {}) };
  });
  const light = (x, y) => (y < 40 ? [236, 236, 240] : x < 120 ? [246, 246, 248] : [255, 255, 255]), dark = (x, y) => (y < 40 ? [40, 40, 46] : x < 120 ? [30, 30, 34] : [22, 22, 26]);
  [['settings-before.png', light], ['settings-after-dark.png', dark]].forEach(([name, fill], i) => {
    const id = `00000000-0000-4000-8000-00000000001${i}`, buf = png(320, 200, fill);
    mkdirSync(join(dir, 'attachments', id), { recursive: true });
    writeFileSync(join(dir, 'attachments', id, name), buf);
    items.push({ id, name, size: buf.length, type: 'image/png', at: ago(2, 0), from: 'Heron', questId: 'qdemo004', questTitle: 'Dark mode for the settings page' });
  });
  writeFileSync(join(dir, 'backpack.json'), JSON.stringify(items));
}
// The demo's claude, gh and git, for the Keys: made-up accounts, one expired
export const demoKeys = async (file, args) => {
  if (file === 'claude') return { code: 0, stdout: JSON.stringify({ loggedIn: true, email: 'owner@example.com', subscriptionType: 'max' }) };
  if (file === 'gh') return { code: 0, stdout: JSON.stringify({ hosts: { 'github.com': [{ state: 'success', active: true, login: 'owner' }, { state: 'success', login: 'finnamon-bot' }, { state: 'error', login: 'old-laptop' }] } }) };
  if (args.includes('config')) return { code: 0, stdout: `remote.origin.url git@github.com:owner/${args[args.indexOf('-C') + 1].split('/').pop()}.git\n` };
  return { code: 0, stdout: '' };
};

// The demo's gh: every PR open, its checks green
export const demoGh = async () => JSON.stringify({ state: 'OPEN', statusCheckRollup: Array.from({ length: 14 }, () => ({ conclusion: 'SUCCESS' })) });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.env.FAKE_STEP_MS ||= '4000';
  process.env.FAKE_CYCLE_STEPS ||= 'Reviewing the terminal link on quest cards|Trying it on a test copy'; // a heartbeat's cycle shows in the box
  process.env.BILLION_MODEL ||= 'claude-opus-5-5'; // only what Party says it runs: the scripted Vega has no model
  const dir = seededDir();
  const [last, ...past] = PAST;
  writeFileSync(join(dir, 'bulletins.json'), JSON.stringify({ lastAt: new Date().toISOString(), edition: { id: last.id, at: iso(), releasedAt: iso() }, open: [], closed: last.items, past }));
  seedQuests(dir);
  seedBackpack(dir);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ asksFirst: ['GitHub: owner'] }));
  // Skills: a scratch HOME of a few packages and stubbed installers, so Install and Uninstall on the demo never touch this machine's
  const { fakeSkillsHome, fakeInstaller } = await import('./fake-skills.js');
  const skillHome = await fakeSkillsHome();
  seedColony(dir, skillHome.claude, { fresh: !!process.env.DEMO_FRESH });
  process.env.FAKE_SPEND ||= join(skillHome.claude, 'projects', projectKey(join(realpathSync(dir), 'billion')), 'demo.jsonl'); // each turn's tokens land on the colony
  const app = await startServer({ configDir: dir, port: Number(process.argv[2]) || 7078, billion: { command: fakeBillion }, quests: { worker: { command: fakeWorker }, gh: demoGh }, keys: { run: demoKeys },
    skills: { home: skillHome.home, claudeDir: skillHome.claude, run: fakeInstaller() } });
  seedBulletin(app);
  seedWorkers(app);
  console.log(`Star Quest with a scripted Vega: ${app.url}`);
}
