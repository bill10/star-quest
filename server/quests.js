// The Quests page's backend: the job board as a quest log. Cards in To do, In
// progress and Review, finished ones archived; schedules whose runs post run
// cards; and dispatch: a To do card gets a worker, Claude Code in a pty in its
// own git worktree and branch of the card's repo, at most maxPerRepo at once in
// a repo. The worker finishes with finish_job, the card moves to Review and
// Vega is told. Ported from Agent 007's lib/jobs.js, server/jobs.js,
// server/git.js and server/pty.js, cut down to that (docs/ARCHITECTURE.md).
//
// A card: { id, title, detail, repo, agent, model, requiresPr, state: todo |
// in-progress | review | done, postedAt, runAt?, worker?, branch?, worktree?,
// startedAt?, step?, steps?, gone?, reviewAt?, prUrl?, prNumber?, checks?,
// summary?, doneAt?, reason?, lastError?, scheduleId?, skills?, sessionId?, review?: pr | local, base? }. A schedule is a card
// with `schedule` (cron) that stays in To do and never gets a worker itself.
//
// A worker's status, read off its live screen (Agent 007's deriveJobStatus): running; needs input (a
// Claude Code dialog, server/screen.js detectDialog, answered from the card with the keys Home's
// buttons press; or a permission ask its PermissionRequest hook handed over, server/worker-hook.js, answered
// Allow or Deny on the card; or a question its Notification hook told of that the screen didn't read,
// server/asks.js, answered in its terminal); stalled (no screen change and no step for STATUS_STALLED_MS); gone (its pty exited
// without finish_job). Vega hears of each with a [Job board] line. The worker's Claude Code runs
// with --session-id <sessionId>, so after a restart its conversation resumes (--resume) in its
// worktree, once (Agent 007's orphanResumePlan, cut down).
import { REASON_OTHER, REASON_RESTART, REASON_ROUTINE, isRoutineTitle, reviewReason, stoppedReason } from './reasons.js';
import { spawn } from 'node-pty';
import { execFile, execFileSync } from 'child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, isAbsolute, join } from 'path';
import { fileURLToPath } from 'url';
import { DIALOG_GONE_MS, DIALOG_KEY_GAP_MS, MCP_SERVER_NAME, isRealOutput, stripAnsi, trustAnswerer } from './billion.js';
import { describeCron, nextCronIso, parseCron } from './cron.js';
import { COLS, ROWS, composerOf, createScreen, detectDialog } from './screen.js';
import { createWaiting, working } from './asks.js';
import { ASK_WAIT_MS, TOOL_NAME, showHidden, workerHookSettings } from './worker-hook.js';
import { agentEnv } from './env.js';
import { pretrust } from './claude-trust.js';
import { guardSettings, mergeSettings } from './guard.js';
import { cardSkills, skillsSection } from './skills.js';
import { remoteHost } from './keys.js';

const CHARTER = fileURLToPath(new URL('../templates/worker/charter.md', import.meta.url));
export const STATES = ['todo', 'in-progress', 'review', 'done'];
export const LABELS = { todo: 'To do', 'in-progress': 'In progress', review: 'Review', done: 'Finished' };
export const MAX_PER_REPO = 2;
export const STALLED_MS = 3 * 60_000; // a worker this quiet doesn't count as running (its own number, not wake.js's pace)
export const STATUS_STALLED_MS = 10 * 60_000; // no screen change and no step this long: the card says stalled
export const STATUS_LABELS = { running: 'Running', 'needs-input': 'Needs input', stalled: 'Stalled', gone: 'Gone' };
// /ship, typed for a worker (shipTo): the skill starts only from a typed line, never from the worker's own Skill call, so
// the worker asks (ask_for_ship, or a turn that ends with Claude Code suggesting "/ship" in its input box) and Star Quest
// types it once the turn is over: the screen still for SHIP_IDLE_MS and not working ("esc to interrupt"). "/ship" and its
// Enter are separate writes (the Enter only once the line shows in the box), and the box is looked at again after
// SHIP_CHECK_MS: the line still in it gets Enter again, up to SHIP_ENTERS in all, and then the worker counts as stalled
// and Vega is told. Enter goes SHIP_ENTER_MS after "/ship" first shows in the box (the slash menu drawn under it), and
// never while a turn runs. A "/ship" typed SHIP_TYPES times that never shows, or SHIP_GIVEUP_MS with the worker idle
// and /ship still not sent (no input box, someone's text in it), ends the same way. A person's keys in its terminal
// (writeTo) call the typing off, and nothing is written within SHIP_QUIET_MS of their last key or of Vega's typeTo.
export const SHIP_POLL_MS = 250, SHIP_IDLE_MS = 1500, SHIP_ENTER_MS = 400, SHIP_CHECK_MS = 2000, SHIP_ENTERS = 3;
export const SHIP_TYPES = 3, SHIP_GIVEUP_MS = 60_000, SHIP_QUIET_MS = 3000;
// Claude Code mid-turn (working, server/asks.js): its "esc to interrupt" is on the footer under the input box
// (test/fixtures/claude-ship-screens.json), so the last rows are enough
// Its last turn: the lines since the last line typed into it (a "❯ " at column 0 above the input box's own), or the
// whole screen above the box when that has scrolled off
const lastTurn = view => {
  const at = view.map((l, i) => (/^❯(\s|$)/.test(l) ? i : -1)).filter(i => i >= 0);
  return at.length ? view.slice((at.at(-2) ?? -1) + 1, at.at(-1)) : [];
};
const TOOL_LINE = /^⏺ (?:[\w.-]+ - [\w.-]+ ?(?:\(MCP\))?\(|[A-Z][\w]*\()/; // "⏺ Bash(…", "⏺ star-quest - finish_job (MCP)(…"
// Whether the last turn asks for /ship to be typed: it called Skill(ship) and nothing after it (a worker that went on,
// hit a blocker and reported it, ran other tools), or Claude Code suggests "/ship" (ghost); never a turn that called
// finish_job (refused, or the quest would have left In progress)
const shipAsked = (view, ghost) => {
  const turn = lastTurn(view), at = turn.findLastIndex(l => /^⏺ Skill\(ship\)/.test(l));
  if (turn.some(l => TOOL_LINE.test(l) && /\bfinish_job\b/.test(l))) return false;
  if (at >= 0) return !turn.slice(at + 1).some(l => TOOL_LINE.test(l));
  return ghost === '/ship';
};
// Typed for a worker that tried /ship itself (not asked with ask_for_ship) once per quest: a /ship that fails partway
// and leaves itself suggested again is not run again, and the worker asks with ask_for_ship if it wants another
export const SHIP_GHOST_MAX = 1;
// A worker at rest after /ship with its review's fixes left in the worktree (worktreeState): typed once per worker, when
// it has sat idle FIX_IDLE_MS with an input box and nothing in it, its quest still In progress and its branch pushed
// (so /ship has opened the PR) but its worktree dirty or ahead. Never into a turn, a dialog, an armed /ship or someone's keys.
export const FIX_IDLE_MS = 20_000;
export const FIX_PROMPT = 'Your review fixes are not committed or pushed yet, so the pull request does not have them. That is the rule here after /ship\'s review (its "I don\'t commit or push" is for a person at the keyboard, and nobody is): commit the fixes with their tests, push them to the PR\'s branch with git push -u origin HEAD, re-run the fast tests, retake any screenshots the fixes changed, then call finish_job with the PR\'s URL as pr_url and say in the summary that the fixes are pushed. Never merge the PR.';
const RESUME_PROMPT = 'Star Quest restarted, and this is your quest\'s conversation, resumed. Carry on with the quest from where you left off (check the state of anything you were in the middle of first), and finish it as the quest says, with finish_job.';
export const MAX_TITLE = 200, MAX_DETAIL = 20000, MAX_STEP = 140, MAX_SUMMARY = 20000;
export const MAX_RUN_AT_MS = 365 * 86400e3;
const MAX_FINISHED = 300;          // the archive keeps the newest
const RETRY_MS = 60_000;           // a card whose worker could not start waits this long
const PR_POLL_MS = 60_000;
const NOTICE_SUMMARY = 1500;
// In the spirit of the mocks: a worker is named for a quick animal, one name per live worker
export const NAMES = ['Kestrel', 'Viper', 'Moth', 'Wren', 'Heron', 'Lynx', 'Otter', 'Falcon', 'Raven', 'Marten', 'Finch', 'Adder', 'Hornet', 'Osprey', 'Stoat', 'Sable', 'Swift', 'Gecko', 'Merlin', 'Ferret'];
// Hooks and fsmonitor live in the shared .git, which a worker can write, and would run as the server
const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
const GIT_ENV = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' };

const git = (args, { cwd, timeout = 30_000, env = GIT_ENV } = {}) => new Promise((ok, fail) =>
  execFile('git', [...GIT, ...args], { cwd, timeout, env, maxBuffer: 1 << 20 }, (err, stdout, stderr) => (err ? fail(Object.assign(err, { stderr, stdout })) : ok(stdout))));
// Looking at a worker's worktree while it works there: no index refresh, so never an index.lock in the way of its own git
const PEEK_ENV = { ...GIT_ENV, GIT_OPTIONAL_LOCKS: '0' };

// What a worktree holds that its pull request does not: { branch, dirty: [tracked files changed, not committed],
// remote: whether the repo has one, pushedTo: the branch's upstream or origin/<branch> (null: never pushed), ahead:
// commits on it not on pushedTo }. Untracked files don't count (a screenshot, a scratch file). Null when git can't say.
// The review step of /ship (Claude Code's ship-local skill) fixes what it finds "in your working tree" and says it
// doesn't commit or push; a worker that stopped there left its PR without the fixes (11/25, PRs #181-#184).
export async function worktreeState(dir) {
  const run = args => git(['-C', dir, ...args], { env: PEEK_ENV });
  try {
    // -z: paths as they are (no C quoting), and a rename's old path as an entry of its own after the new one
    const entries = (await run(['status', '--porcelain=v1', '-z', '--untracked-files=no'])).split('\0').filter(Boolean), dirty = [];
    for (let i = 0; i < entries.length; i++) { dirty.push(entries[i].slice(3)); if (/^[RC]/.test(entries[i])) i++; }
    let branch = null; // null: a detached HEAD, or a rebase under way
    try { branch = (await run(['symbolic-ref', '--short', '-q', 'HEAD'])).trim() || null; } catch {}
    const remotes = (await run(['remote'])).split('\n').map(r => r.trim()).filter(Boolean), remote = remotes.length > 0;
    let pushedTo = null, ahead = 0, diverged = false;
    if (branch && remote) {
      // The branch itself on its upstream's remote, else on origin. Never the upstream as such: a worktree made from
      // origin/main tracks origin/main (git's autoSetupMerge) until `git push -u origin HEAD`. A ref that is gone (the
      // branch deleted and pruned) is not pushed; one HEAD doesn't contain is another quest's leftover, or a rebase.
      let at = remotes.includes('origin') ? 'origin' : remotes[0];
      try {
        const up = (await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).trim(), cut = up.indexOf('/');
        if (cut > 0 && up.slice(cut + 1) === branch && remotes.includes(up.slice(0, cut))) at = up.slice(0, cut);
      } catch {}
      const ref = `refs/remotes/${at}/${branch}`;
      let exists = true;
      try { await run(['rev-parse', '--verify', '--quiet', ref]); } catch { exists = false; }
      if (exists) {
        try { await run(['merge-base', '--is-ancestor', ref, 'HEAD']); pushedTo = `${at}/${branch}`; } catch { diverged = `${at}/${branch}`; }
        if (pushedTo) ahead = +(await run(['rev-list', '--count', `${ref}..HEAD`])).trim();
      }
    }
    return { branch, dirty, remote, pushedTo, ahead, diverged };
  } catch { return null; }
}
// Why a PR quest's worktree is not ready for Review, or null: tracked changes not committed, commits not pushed.
// The push is always `git push -u origin HEAD`: a plain `git push` fails while the upstream is still origin/main.
const PUSH = 'git push -u origin HEAD';
export function unshipped(st) {
  if (!st) return null;
  const list = f => (f.length > 5 ? `${f.slice(0, 5).join(', ')} and ${f.length - 5} more` : f.join(', '));
  if (st.dirty.length) return `your worktree has changes that are not committed (${list(st.dirty)}). If they are fixes from /ship's review, commit them with their tests and push them (${PUSH}); if they are not wanted, undo them; if you are stuck on a failure, commit what you have and say so in the summary`;
  if (st.remote && !st.branch) return `you are not on your branch (a detached HEAD, or a rebase under way). Finish the rebase or check out your quest's branch, then push it (${PUSH})`;
  if (st.diverged) return `your branch is not what ${st.diverged} holds (you rebased it, or that is an older quest's branch). Push yours with ${PUSH}, adding --force-with-lease only if you rebased it yourself`;
  if (st.remote && !st.pushedTo) return `your branch ${st.branch} is not pushed. Push it with ${PUSH}`;
  if (st.ahead) return `your branch has ${st.ahead} commit${st.ahead === 1 ? '' : 's'} not pushed to ${st.pushedTo}. Push ${st.ahead === 1 ? 'it' : 'them'} with ${PUSH}`;
  return null;
}
const runGh = (args, { cwd } = {}) => new Promise((ok, fail) =>
  execFile('gh', args, { cwd, timeout: 15_000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => (err ? fail(Object.assign(err, { stdout, stderr })) : ok(stdout))));
// An ssh host alias's real host (`ssh -G`: Host github.com-work / HostName github.com in ~/.ssh/config), or null
const runSshHost = host => new Promise(ok => execFile('ssh', ['-G', '--', host], { timeout: 5000, maxBuffer: 1 << 20 }, (err, stdout) =>
  ok(err ? null : String(stdout).match(/^hostname\s+(\S+)$/m)?.[1]?.toLowerCase() ?? null)));
const GITHUB = new Set(['github.com', 'ssh.github.com']);
// gh's word that it is signed out (or never was), as against a check that failed for another reason (offline, a
// rate limit, a keychain prompt): only the first makes a GitHub repo's quest local
const SIGNED_OUT = /not logged in|not logged into|no oauth token|gh auth login|token .*(invalid|expired)|authentication failed|bad credentials/i;

// How a quest that changes code is reviewed, decided when it gets a worker: 'pr' (a pull request on GitHub, opened
// with /ship and merged with gh) when its repo's remote (origin, else the first) is on github.com and gh is signed in
// there; else 'local': no remote, a remote elsewhere, gh missing or signed out. A local quest commits on its branch,
// reviews its own diff and finishes with a summary; Vega reads the branch and merges it here with merge_quest.
// An ssh alias for GitHub (git@github.com-work:…) counts as GitHub. A gh check that fails for another reason (offline)
// throws, and the quest stays a PR quest (start()): a GitHub repo never turns local on a passing hiccup.
export async function reviewMode(repo, { gh = runGh, sshHost = runSshHost } = {}) {
  let remotes = [];
  try { remotes = (await git(['-C', repo, 'remote'])).split('\n').map(r => r.trim()).filter(Boolean); } catch { return 'local'; }
  if (!remotes.length) return 'local';
  let url = '';
  try { url = (await git(['-C', repo, 'remote', 'get-url', remotes.includes('origin') ? 'origin' : remotes[0]])).trim(); } catch {}
  const host = remoteHost(url);
  if (!host) return 'local';
  if (!GITHUB.has(host)) {
    const ssh = !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) || /^ssh:/i.test(url);
    if (!ssh || !GITHUB.has(await sshHost(host).catch(() => null))) return 'local';
  }
  try { await gh(['auth', 'status', '--hostname', 'github.com'], { cwd: repo }); return 'pr'; } catch (err) {
    if (err?.code === 'ENOENT' || SIGNED_OUT.test(`${err?.message ?? ''}\n${err?.stderr ?? ''}\n${err?.stdout ?? ''}`)) return 'local';
    throw err;
  }
}
// A local quest's base: the repo's own default branch, never a remote's (nothing is fetched or pushed). origin's
// default branch by name when there is a local branch of it, else main or master, else the branch checked out.
export async function localBase(repo) {
  const has = async b => { try { await git(['-C', repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}^{commit}`]); return true; } catch { return false; } };
  let named = null;
  try { named = (await git(['-C', repo, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim().replace(/^origin\//, ''); } catch {}
  for (const b of [named, 'main', 'master'].filter(Boolean)) if (await has(b)) return b;
  let head = null;
  try { head = (await git(['-C', repo, 'symbolic-ref', '--short', '-q', 'HEAD'])).trim() || null; } catch {}
  return head && await has(head) ? head : null;
}
// Why a local quest's worktree is not ready for Review, or null: tracked changes not committed, not on its branch
export function unready(st, branch) {
  if (!st) return null;
  const list = f => (f.length > 5 ? `${f.slice(0, 5).join(', ')} and ${f.length - 5} more` : f.join(', '));
  if (st.dirty.length) return `your worktree has changes that are not committed (${list(st.dirty)}). Commit them on your branch with their tests; if they are not wanted, undo them; if you are stuck on a failure, commit what you have and say so in the summary`;
  if (!st.branch) return `you are not on your branch (a detached HEAD, or a rebase under way). Finish the rebase or check out ${branch}`;
  if (branch && st.branch !== branch) return `you are on ${st.branch}, not your quest's branch ${branch}, which is the one Vega merges. Put your commits on ${branch}`;
  return null;
}

export function slug(title) {
  return String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'quest';
}

// run_at: an ISO date-time, on the minute, ahead of now and within a year (Agent 007's parseRunAt)
export function parseRunAt(runAt, now = Date.now()) {
  const at = new Date(typeof runAt === 'string' ? runAt.trim() : NaN);
  if (Number.isNaN(at.getTime())) return { error: 'run_at must be an ISO date-time, for example "2026-11-24T10:00".' };
  at.setSeconds(0, 0);
  if (at.getTime() <= now) return { error: `run_at ${at.toLocaleString()} has already gone by.` };
  if (at.getTime() - now > MAX_RUN_AT_MS) return { error: 'run_at is more than a year away; post it closer to the date.' };
  return { runAt: at.toISOString() };
}

// A worker's dialog, quoted for a [Job board] line: its question (the last line of it) in quotes and its options in
// brackets, all on one line. Never the dialog's own shape (its lines, an option list) — Vega's Claude Code echoes
// the notice in its transcript, and a dialog-shaped echo read as Vega itself stuck on a question (11/16).
const oneLine = (t, max) => { const s = String(t || '').replace(/\s+/g, ' ').replace(/[❯›]/g, '').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
export function quoteDialog(dialog) {
  const q = oneLine((dialog?.question || '').split('\n').filter(l => l.trim()).pop(), 200);
  const opts = (dialog?.options || []).map(o => oneLine(o.label, 60)).join(' / ');
  return `${q ? `"${q.replace(/"/g, "'")}"` : '(no question text)'}${opts ? ` (${opts})` : ''}`;
}
const isSchedule = c => !!c.schedule;
// Vega's Daily routine: a schedule by that title whose runs end in no PR. Each run is a line to Vega, not a worker's quest.
export const isVegaRoutine = c => !!c.schedule && c.requiresPr !== true && isRoutineTitle(c.title);
const open = c => c.state !== 'done';
// A schedule run, a card with run_at, a card held after a failed start: due when its time has come
const due = (c, now) => !(c.holdUntil && Date.parse(c.holdUntil) > now) && !(c.runAt && Date.parse(c.runAt) > now);

// A schedule fires at most one unfinished run at a time: none while one is queued or working, or
// waits in Review on a pull request (Agent 007's scheduleHold). Null to fire, or why it held off.
export function scheduleHold(schedule, cards) {
  const runs = cards.filter(c => c.scheduleId === schedule.id && open(c));
  if (runs.some(c => c.state === 'in-progress')) return 'the last run is still going';
  if (runs.some(c => c.state === 'todo')) return 'the last run has not started yet';
  if (runs.some(c => c.state === 'review' && c.requiresPr)) return runs.some(c => c.state === 'review' && c.requiresPr && c.review !== 'local') ? 'the last run\'s pull request is in review' : 'the last run is in Review, waiting to be merged';
  return null;
}

// gh pr view's statusCheckRollup as { total, passed, failed, pending } (Agent 007's parsePrCi, cut down)
export function checksOf(rollup) {
  if (!Array.isArray(rollup) || !rollup.length) return null;
  const OK = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']), BAD = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
  const r = { total: rollup.length, passed: 0, failed: 0, pending: 0 };
  for (const c of rollup) {
    const v = String(c.conclusion || c.state || '').toUpperCase();
    if (OK.has(v)) r.passed++; else if (BAD.has(v)) r.failed++; else r.pending++;
  }
  return r;
}

// The worker's prompt: the card, then its charter (templates/worker/charter.md) with how it finishes.
// families: the skill book (server/skills.js), for the quest's skills section.
const LOCAL_FINISH = base => `This quest ends in a local merge, not a pull request: its repo has no GitHub remote, or gh is not signed in on this machine. Nothing is pushed and no pull request is opened (no /ship, no ask_for_ship). Commit your work on your quest's branch as you go. When the work is done, review your own change before you finish: look at the whole diff (\`git diff ${base}...HEAD\`) as a reviewer would, with the \`code-review\` skill if you have it (the Skill tool), fix the real problems it finds, and commit the fixes with their tests. Then re-run the fast tests and call \`finish_job\` with a summary: what you changed, what the review found and fixed, how you tested it, and the assumptions you made. finish_job refuses while anything is uncommitted, new files included (delete scratch files; .gitignore'd ones don't count), since only committed work is merged. That moves the quest to Review, where Vega reads your branch and merges it into ${base} on this machine. Never merge it yourself, never commit to ${base}, and never rebase or rewrite ${base}.`;
export function workerPrompt(card, name, families = []) {
  const local = card.requiresPr && card.review === 'local';
  const finish = local ? LOCAL_FINISH(card.base || 'main') : card.requiresPr
    ? 'When the work is done, open the pull request with /ship (it is the whole path to the pull request). /ship starts only from a typed line, so you cannot run it yourself, not even with the Skill tool: call `ask_for_ship` and end your turn, and Star Quest types /ship into your terminal as soon as the turn is over. /ship then reviews the PR in the same session and fixes what it finds in your worktree, and says it does not commit or push them: that is for a person at the keyboard, and nobody is here. So after its review, you commit the fixes with their tests, push them to the PR\'s branch (`git push -u origin HEAD`), re-run the fast tests, and retake any screenshots the fixes changed; only then call `finish_job` with the PR\'s URL as `pr_url`, and say in your summary that the fixes are pushed. finish_job refuses while anything is uncommitted or unpushed. That moves the quest to Review, where Vega reads it. Never merge the PR.'
    : 'This quest needs no pull request. When it is done, call `finish_job` with a summary of what you did or found: in Review, the summary is what Vega reads. Put everything that matters in it; only committed, pushed work outlives this worktree.';
  const charter = readFileSync(CHARTER, 'utf8')
    .replace('{{name}}', name).replace('{{where}}', card.requiresPr && !local ? 'the pull request description' : 'your summary')
    .replace('{{push}}', local ? 'This quest stays on this machine: never push, and never add a remote.' : 'Push with `git push -u origin HEAD`.').replace('{{finish}}', finish);
  // "Quest:" first: the prompt is one argv, and a title starting with "-" must never read as an option
  const skills = skillsSection(card, families);
  return [`Quest: ${card.title}`, ...(card.detail ? ['', card.detail] : []), '', charter.trim(), ...(skills ? ['', skills] : [])].join('\n');
}

// Claude Code's channel plugins run an MCP server that polls a chat service (Telegram's getUpdates,
// Discord's gateway) from whatever folder they are enabled in, and a worker's worktree inherits a
// "local" install made for its repo. A worker's copy would compete with the user's own session (and
// Vega) for the bot's messages, so workers get them turned off; Vega keeps them. Flag settings
// outrank local ones, and a false entry for a plugin that is not installed is ignored. From Agent 007's
// server/agent-mcp.js:121-122 (CHANNEL_PLUGINS, noChannelPlugins) and withBoardWorkerSettings.
// ponytail: the official channel plugins by name; a third-party one needs adding here.
export const CHANNEL_PLUGINS = ['telegram', 'discord', 'imessage', 'fakechat'].map(p => `${p}@claude-plugins-official`);
// extra: the Skills page's switches (server/skill-packages.js switchSettings): skillOverrides "off" for the skills
// turned off, enabledPlugins false for a plugin package turned off. The channel plugins stay off whatever it says.
// guard: { configDir, home } for the money ban (server/guard.js): deny rules and the PreToolUse guard hook that keep
// workers out of the money store, ~/.finnamon and Star Quest's secrets. Always on: no switch turns it off.
// hookConfig: this worker's hook config file, for its Notification, PermissionRequest and Stop hooks (server/worker-hook.js).
export const workerSettings = (extra = {}, guard = {}, hookConfig = null) => mergeSettings(mergeSettings({ ...extra, enabledPlugins: { ...extra.enabledPlugins, ...Object.fromEntries(CHANNEL_PLUGINS.map(id => [id, false])) } },
  guardSettings({ ...guard, scope: 'worker' })), hookConfig ? workerHookSettings({ config: hookConfig }) : {});

// The command a worker runs: Claude Code with no permission prompts (nobody is there to answer
// them; the charter and the money ban's deny rules and guard hook bound it), Star Quest's worker tools and only
// those (--strict-mcp-config: no MCP server from the user's ~/.claude.json or claude.ai, so never one of Vega's),
// no channel plugins, the card's model,
// its conversation's id (--session-id), or that conversation resumed after a restart (resume: --resume).
// settings: the --settings object (workerSettings, with the skills turned off on the Skills page).
export function claudeWorker({ prompt, model, mcpConfig, sessionId, resume = false, settings = workerSettings() }) {
  return { file: 'claude', args: ['--mcp-config', mcpConfig, '--strict-mcp-config', '--settings', JSON.stringify(settings), '--dangerously-skip-permissions', ...(model ? ['--model', model] : []),
    ...(sessionId ? [resume ? '--resume' : '--session-id', sessionId] : []), prompt] };
}

// worker: { command, idleMs, shipGiveUpMs, shipQuietMs }: the command for a worker ({ prompt, model, mcpConfig, card } ->
// { file, args }), claudeWorker or a scripted fake in the tests (which shorten the SHIP_GIVEUP_MS and SHIP_QUIET_MS waits). gh(args, { cwd }) -> stdout, for the
// Review cards' pull requests: the real gh, or a fake. mcpUrl(): where /mcp answers. skillBook(): the
// skill families (server/skills.js scanSkills), for post's skills and the worker's prompt. held(): true while
// Settings' Update waits for the workers to finish, when no worker starts. trust(worktree, file): pre-trusts
// the worktree in ~/.claude.json before the spawn (server/claude-trust.js); the screen answer stays on behind it.
// skillSettings(): the Skills page's switches as settings (server/skill-packages.js), merged into each spawn's --settings.
// review(repo) -> 'pr' | 'local': how a quest that changes code is reviewed (reviewMode, or a fixed answer in the tests).
export function createQuests({ skillSettings = () => ({}), trust: trustFolder = pretrust, review: reviewOf = null, configDir, billion = () => null, broadcast = () => {}, mcpUrl = () => null, worker: workerOpts = {}, gh = runGh, now = Date.now, maxPerRepo = MAX_PER_REPO, skillBook = () => [], held = () => false }) {
  const file = join(configDir, 'quests.json');
  const treeDir = join(configDir, 'worktrees'), mcpDir = join(configDir, 'mcp');
  let data = { repos: [], cards: [] };
  try { data = { ...data, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch {}
  const workers = new Map(); // card id -> { name, token, pty, mcpConfig, exited, lastOutputAt, changedAt, view, dialog, told, resumed }
  const screens = new Map(); // card id -> its worker's screen (server/screen.js), kept after an exit until the card is closed
  let dispatching = null, lastPrPoll = 0;
  const merging = new Set(); // quest ids merge_quest is at work on: close_job waits them out
  const cards = () => data.cards;
  const giveUpMs = workerOpts.shipGiveUpMs ?? SHIP_GIVEUP_MS, quietMs = workerOpts.shipQuietMs ?? SHIP_QUIET_MS; // shorter in the tests
  const fixIdleMs = workerOpts.fixIdleMs ?? FIX_IDLE_MS;
  const askWaitMs = workerOpts.askWaitMs ?? ASK_WAIT_MS; // how long a permission ask waits for the card's Allow or Deny
  const modeOf = reviewOf ?? (repo => reviewMode(repo, { gh })); // 'pr' | 'local' (tests pass their own)
  const isLocal = c => c.requiresPr && c.review === 'local';

  // A worker lives in this process: after a restart an In progress card has none. One whose conversation
  // and worktree are still there is resumed (resume(), once the server answers /mcp); any other is gone.
  const toResume = new Set();
  for (const c of data.cards) {
    if (c.state !== 'in-progress') continue;
    if (!c.gone && c.sessionId && c.worktree && existsSync(c.worktree)) toResume.add(c.id); else c.gone = true;
  }

  function save() {
    // The newest MAX_FINISHED finished cards
    const done = data.cards.filter(c => c.state === 'done').sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
    const drop = new Set(done.slice(MAX_FINISHED));
    if (drop.size) data.cards = data.cards.filter(c => !drop.has(c));
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (err) { console.error('Could not save the quests:', err.message); }
    publish();
  }
  const publish = () => broadcast(view());

  // --- Repos
  // create: a new project. The folder is made (its parent must exist) with git init on main, a README and a first
  // commit, all on this machine: GitHub is a separate, optional step. A folder that is already a repo is just added.
  function addRepo(path, { create = false } = {}) {
    const raw = typeof path === 'string' ? path.trim().replace(/^~(?=\/|$)/, homedir()).replace(/(.)\/+$/, '$1') : '';
    if (!raw || !isAbsolute(raw)) return { error: 'Give the repository\'s absolute path (~/ is allowed).' };
    const made = create ? initRepo(raw) : null;
    if (made?.error) return made;
    let top;
    try { top = realpathSync(execFileSync('git', [...GIT, '-C', raw, 'rev-parse', '--show-toplevel'], { env: GIT_ENV, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()); }
    catch { return { error: `${raw} is not a git repository.` }; }
    if (top.startsWith(realpathSync(configDir) + '/')) return { error: 'That is inside Star Quest\'s own folder, not a repository of yours.' };
    const added = !data.repos.includes(top);
    if (added) { data.repos.push(top); save(); }
    return { ok: true, path: top, added, ...(made?.created ? { created: true } : {}) };
  }
  function initRepo(dir) {
    const sh = (args, env = GIT_ENV) => execFileSync('git', [...GIT, '-C', dir, ...args], { env, timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    // The folder may not exist yet: its parent, resolved, decides (before anything is made)
    try { if (join(realpathSync(join(dir, '..')), basename(dir)).startsWith(realpathSync(configDir) + '/')) return { error: 'That is inside Star Quest\'s own folder; new projects go in the projects folder.' }; } catch {}
    if (existsSync(dir)) {
      if (existsSync(join(dir, '.git'))) return { ok: true };
      let entries = [];
      try { entries = readdirSync(dir).filter(n => n !== '.DS_Store'); } catch { return { error: `${dir} is not a folder.` }; }
      if (entries.length) return { error: `${dir} already has files and is not a git repository. Pick a new folder name, or ask the user before making a repo of that folder.` };
    } else {
      if (!existsSync(join(dir, '..'))) return { error: `The folder ${join(dir, '..')} does not exist: new projects go in the projects folder.` };
      mkdirSync(dir);
    }
    try {
      execFileSync('git', [...GIT, 'init', '-q', '-b', 'main', dir], { env: GIT_ENV, timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
      if (!existsSync(join(dir, 'README.md'))) writeFileSync(join(dir, 'README.md'), `# ${basename(dir)}\n`);
      sh(['add', 'README.md']);
      const cfg = k => { try { return sh(['config', k]).trim(); } catch { return ''; } };
      const env = { ...GIT_ENV, ...(cfg('user.name') ? {} : { GIT_AUTHOR_NAME: 'Star Quest', GIT_COMMITTER_NAME: 'Star Quest' }), ...(cfg('user.email') ? {} : { GIT_AUTHOR_EMAIL: 'star-quest@localhost', GIT_COMMITTER_EMAIL: 'star-quest@localhost' }) };
      sh(['commit', '-q', '--no-gpg-sign', '-m', 'First commit'], env);
    } catch (err) { return { error: `git could not set up ${dir}: ${String(err.stderr || err.message).trim().slice(0, 300)}` }; }
    return { ok: true, created: true };
  }
  // A full path or a folder name, among the repos added; the only one when there is one
  function findRepo(ref) {
    if (!ref) return data.repos.length === 1 ? { path: data.repos[0] } : { error: data.repos.length ? `Name the repo: one of ${data.repos.map(r => basename(r)).join(', ')}.` : 'No repos yet: add one with add_repo first.' };
    const r = String(ref).trim().replace(/^~(?=\/|$)/, homedir()).replace(/\/+$/, '');
    if (isAbsolute(r)) {
      const hit = data.repos.find(p => p === r || (existsSync(r) && p === realpathSync(r)));
      if (hit) return { path: hit };
      const added = addRepo(r);
      return added.error ? added : { path: added.path };
    }
    const hits = data.repos.filter(p => basename(p).toLowerCase() === r.toLowerCase());
    if (hits.length === 1) return { path: hits[0] };
    return { error: hits.length ? `Two repos are called ${r}; give the full path.` : `No repo called ${r}. Add it with add_repo, or give its full path.` };
  }

  // --- Cards
  function post({ title, detail, repo, agent = 'claude', model, requiresPr, runAt, schedule, skills }) {
    const t = typeof title === 'string' ? title.trim() : '';
    if (!t) return { error: 'A quest needs a title.' };
    if (t.length > MAX_TITLE) return { error: `Keep the title under ${MAX_TITLE} characters.` };
    if (detail != null && typeof detail !== 'string') return { error: 'detail must be text.' };
    if ((detail || '').length > MAX_DETAIL) return { error: `Keep the detail under ${MAX_DETAIL} characters.` };
    if (agent !== 'claude') return { error: 'Only claude workers for now.' };
    if (model != null && (typeof model !== 'string' || !/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/i.test(model))) return { error: 'model must be a model name, like sonnet, haiku or claude-sonnet-5-5.' };
    if (requiresPr != null && typeof requiresPr !== 'boolean') return { error: 'requires_pr must be true or false.' };
    if (schedule && runAt) return { error: 'Pass schedule or run_at, not both: a quest with run_at runs once, at that time.' };
    let at = null, cron = null;
    if (runAt) { const r = parseRunAt(runAt, now()); if (r.error) return r; at = r.runAt; }
    if (schedule) { const p = parseCron(schedule); if (p.error) return { error: p.error }; cron = String(schedule).trim(); }
    // Vega's Daily routine needs no repo: its runs go to Vega (fireSchedules), not to a worker, and First run posts it
    // before any repo of the user's is added. Without one it is filed under Vega's own folder.
    const where = !repo && isVegaRoutine({ title: t, schedule: cron, requiresPr }) ? { path: join(configDir, 'billion') } : findRepo(repo);
    if (where.error) return where;
    const fams = skills == null || skills === '' ? { skills: null } : cardSkills(skills, skillBook());
    if (fams.error) return fams;
    const card = {
      id: `q${randomBytes(4).toString('hex')}`, title: t, detail: (detail || '').trim(), repo: where.path, agent, model: model || null,
      requiresPr: requiresPr ?? !cron, state: 'todo', postedAt: new Date(now()).toISOString(),
      ...(at ? { runAt: at } : {}),
      ...(fams.skills ? { skills: fams.skills } : {}),
      ...(cron ? { schedule: cron, nextRunAt: nextCronIso(cron, now()), runCount: 0 } : {}),
    };
    data.cards.push(card);
    save();
    dispatch();
    return { card };
  }

  function list({ state, repo } = {}) {
    if (state && !STATES.includes(state)) return { error: `state is one of ${STATES.join(', ')}.` };
    let where = null;
    if (repo) { const r = findRepo(repo); if (r.error) return r; where = r.path; }
    return { cards: data.cards.filter(c => (state ? c.state === state : open(c)) && (!where || c.repo === where)) };
  }
  const find = id => data.cards.find(c => c.id === id);

  // Vega's verdict. Review: accept files it as finished, accept: false sends it back to To do with
  // the note on its detail for a fresh worker. To do: accept archives it unrun. In progress, only once
  // its worker has stopped: the same two. Either way the worker is closed.
  async function close(id, { accept, note } = {}) {
    const c = find(id);
    if (!c) return { error: `No quest with id "${id}". list_jobs shows the ids.` };
    const why = typeof note === 'string' ? note.trim().slice(0, 2000) : '';
    if (c.state === 'done') return { error: `"${c.title}" is finished already.` };
    if (merging.has(id)) return { error: `"${c.title}" is being merged by merge_quest right now; nothing changed.` };
    if (c.state === 'in-progress' && !c.gone) return { error: `"${c.title}" is with ${c.worker}, who is still working. Wait for its finish_job.` };
    if (typeof accept !== 'boolean') return { error: 'accept must be true or false.' };
    if (!accept && c.state === 'todo') return { error: 'A To do quest has nothing to send back; accept: true with a note drops it.' };
    if (!accept && !why) return { error: 'Say why it goes back (note): the next worker only knows what the card tells it.' };
    if (accept && c.state === 'todo' && !why) return { error: 'Say why it is dropped (note): it is the reason the archive keeps.' };
    const was = c.state;
    await retire(c);
    if (c.state !== was) return { error: `"${c.title}" moved to ${LABELS[c.state]} meanwhile; nothing changed.` }; // the PR poll filed it away
    if (accept) {
      Object.assign(c, { state: 'done', doneAt: new Date(now()).toISOString(), reason: why || (c.state === 'review' ? (isLocal(c) ? 'Accepted, not merged' : 'Accepted') : 'Closed') });
    } else backToTodo(c, `Sent back by Vega: ${why}${isLocal(c) && c.branch ? ` (its branch ${c.branch} has the last worker's commits)` : ''}`);
    save();
    dispatch();
    return { card: c };
  }
  // Back to To do with a note on its detail for the next worker, which starts afresh
  function backToTodo(c, note) {
    c.detail = `${c.detail.slice(0, MAX_DETAIL - note.length - 2)}${c.detail ? '\n\n' : ''}${note}`;
    for (const k of ['worker', 'branch', 'worktree', 'startedAt', 'step', 'steps', 'gone', 'reviewAt', 'prUrl', 'prNumber', 'checks', 'checksDoneAt', 'summary', 'lastError', 'runAt', 'sessionId', 'shipped', 'review', 'base']) delete c[k];
    c.state = 'todo';
    c.holdUntil = new Date(now() + RETRY_MS).toISOString(); // a moment to rewrite it before a new worker takes it
  }

  // --- Workers
  const workerOf = token => {
    const t = Buffer.from(String(token || ''));
    for (const [id, w] of workers) {
      const want = Buffer.from(w.token);
      if (!w.exited && t.length === want.length && timingSafeEqual(t, want)) return find(id) ?? null;
    }
    return null;
  };
  // The quest id whose worker's hook token this is (server/worker-hook.js), or null. Only ever its own card: a hook
  // token is never a tool token (workerOf), and no hook can answer an ask.
  const hookOf = token => {
    const t = Buffer.from(String(token || ''));
    for (const [id, w] of workers) {
      const want = Buffer.from(w.hookToken);
      if (!w.exited && t.length === want.length && timingSafeEqual(t, want)) return id;
    }
    return null;
  };

  // --- A worker's hooks (server/worker-hook.js, through POST /worker-hook): a question it waits on, a permission ask
  // for the card's Allow or Deny, and its turn ending.
  const ALLOW = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
  const DENY = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'The user denied this on its quest card in Star Quest. Do not try it another way: carry on without it, or say in your summary what you needed and why.' } } };
  const live = id => { const w = workers.get(id), c = find(id); return w && !w.exited && c?.state === 'in-progress' ? w : null; };
  function notify(id, p) {
    const w = live(id);
    if (w && w.waiting.notify(p)) refresh(id);
  }
  // Its turn is over (Stop, its own, not a subagent's): whatever it waited on is answered
  function settle(id) {
    const w = live(id);
    if (!w) return;
    endAsk(id, w, w.ask, null);
    if (w.waiting.clear()) refresh(id);
  }
  // A PermissionRequest: on the card with Allow and Deny until one is pressed (answerDialog), and resolves to that
  // decision; or to null (no decision: Claude Code's own prompt stays on its screen, and the card shows that) once
  // askWaitMs pass, the hook gives up (signal), the screen shows it answered in the terminal, the turn ends or the
  // worker exits. Never allow without the user's press.
  function askPermission(id, p, signal) {
    const w = live(id), tool = String(p?.tool ?? '');
    if (!w || !TOOL_NAME.test(tool) || signal?.aborted) return Promise.resolve(null);
    endAsk(id, w, w.ask, null); // Claude Code asks one thing at a time: a new ask means the last is over
    const input = showHidden(String(p.input ?? '').slice(0, 400));
    return new Promise(resolve => {
      const ask = { id: randomBytes(6).toString('hex'), tool, input, cut: !!p.cut, since: now(), sawDialog: false, resolve };
      ask.timer = setTimeout(() => endAsk(id, w, ask, null), askWaitMs);
      ask.timer.unref?.();
      signal?.addEventListener('abort', () => endAsk(id, w, ask, null), { once: true });
      w.ask = ask;
      refresh(id);
    });
  }
  // again: false from refresh itself, which goes on to show what is left
  function endAsk(id, w, ask, decision, again = true) {
    if (!ask || w.ask !== ask) return;
    clearTimeout(ask.timer);
    w.ask = null;
    ask.resolve(decision);
    if (again && !w.exited && workers.get(id) === w) refresh(id);
  }
  // The one question its card shows (the hook's ask, else the screen's dialog, else the notice): { id, kind, question,
  // options: [{ label }], footer, tool?, input?, cut? } or null. The same ask seen by hook and screen shows once, as the hook's.
  function shownOf(w) {
    if (w.ask) {
      const a = w.ask;
      return { id: `ask:${a.id}`, kind: 'permission', question: a.input ? `${a.tool}: ${a.input}` : a.tool, tool: a.tool, input: a.input, cut: a.cut, options: [{ label: 'Allow' }, { label: 'Deny' }], footer: '' };
    }
    if (w.dialog) return { ...w.dialog, kind: 'screen' };
    const n = w.waiting.dialog;
    return n && { ...n, options: [] };
  }

  function setStep(card, text) {
    if (typeof text !== 'string') return { error: 'text must be a string.' };
    if (card.state !== 'in-progress') return { error: `"${card.title}" is in ${LABELS[card.state]}; there is nothing to report.` };
    const t = text.replace(/\s+/g, ' ').trim().slice(0, MAX_STEP);
    if (t) { card.step = t; card.steps = (card.steps || 0) + 1; } else delete card.step;
    const w = workers.get(card.id);
    if (w) w.changedAt = now(); // a step is news: not stalled
    refresh(card.id, false);
    save();
    return { ok: true, step: card.steps || 0 };
  }

  // A PR quest reaches Review only with everything in its worktree committed and pushed (worktreeState): a refusal
  // tells the worker what to commit or push first. Async for that look at git.
  async function finish(card, { summary, prUrl } = {}) {
    if (summary != null && typeof summary !== 'string') return { error: 'summary must be text.' };
    if (prUrl != null && typeof prUrl !== 'string') return { error: 'pr_url must be text.' };
    const text = (summary || '').trim().slice(0, MAX_SUMMARY), url = (prUrl || '').trim();
    const pr = url.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)\/?$/);
    if (url && !pr) return { error: `${url.slice(0, 100)} is not a GitHub pull request URL.` };
    if (card.state === 'review') { // already finished: a later summary or PR still lands
      if (text) card.summary = text;
      if (pr && !isLocal(card)) Object.assign(card, { prUrl: url, prNumber: +pr[1] }); // a local quest has none
      save();
      return { card };
    }
    if (card.state !== 'in-progress') return { error: `"${card.title}" is in ${LABELS[card.state]}, so there is nothing to finish.` };
    if (isLocal(card)) return finishLocal(card, text, url);
    if (card.requiresPr && !pr) return { error: 'This quest needs a pull request: run /ship, wait for it to open the PR, then call finish_job with its URL as pr_url.' };
    if (!card.requiresPr && !text) return { error: 'This quest needs no pull request, so the summary is its result: pass what you did or found as summary.' };
    if (card.requiresPr && card.worktree && existsSync(card.worktree)) {
      const why = unshipped(await worktreeState(card.worktree));
      if (why) return { error: `Not moved to Review: ${why}. Then re-run the fast tests, retake any screenshots the fixes changed, and call finish_job again. A pull request must not reach Review without its fixes. Never merge it.` };
      if (card.state !== 'in-progress') return { error: `"${card.title}" is in ${LABELS[card.state]}, so there is nothing to finish.` }; // moved while git looked
    }
    Object.assign(card, { state: 'review', reviewAt: new Date(now()).toISOString(), ...(text ? { summary: text } : {}), ...(pr ? { prUrl: url, prNumber: +pr[1] } : {}) });
    delete card.step;
    save();
    tell(`"${card.title}" (quest ${card.id}, ${basename(card.repo)}) is in Review.`, [
      card.prUrl && `Pull request: ${card.prUrl}`,
      card.summary && `Summary: ${card.summary.length > NOTICE_SUMMARY ? `${card.summary.slice(0, NOTICE_SUMMARY)}… (read_job for the rest)` : card.summary}`,
    ], reviewReason(card));
    dispatch(); // its slot in the repo is free: the worker sits idle at its prompt until the card is closed
    if (card.prUrl) pollPrs(true);
    return { card };
  }

  // A local quest reaches Review with a summary and everything committed on its branch: nothing pushed, no PR
  async function finishLocal(card, text, url) {
    if (url) return { error: 'This quest is local: no pull request and no push. Call finish_job with a summary only.' };
    if (!text) return { error: 'This quest is local, so the summary is what Vega reads before merging your branch: pass what you changed, what your review fixed and how you tested it as summary.' };
    if (card.worktree && existsSync(card.worktree)) {
      const why = unready(await worktreeState(card.worktree), card.branch) ?? await untracked(card.worktree);
      if (why) return { error: `Not moved to Review: ${why}. Then re-run the fast tests and call finish_job again.` };
      if (card.state !== 'in-progress') return { error: `"${card.title}" is in ${LABELS[card.state]}, so there is nothing to finish.` };
    }
    const d = await localDiff(card);
    if (card.state !== 'in-progress') return { error: `"${card.title}" is in ${LABELS[card.state]}, so there is nothing to finish.` };
    Object.assign(card, { state: 'review', reviewAt: new Date(now()).toISOString(), summary: text });
    delete card.step;
    save();
    tell(`"${card.title}" (quest ${card.id}, ${basename(card.repo)}) is in Review.`, [
      `Local: no pull request. Branch ${card.branch}${d ? `, ${d.count} commit${d.count === 1 ? '' : 's'} ahead of ${card.base}` : ''}. read_job shows its commits and diff stat; merge_quest merges it into ${card.base} here.`,
      `Summary: ${card.summary.length > NOTICE_SUMMARY ? `${card.summary.slice(0, NOTICE_SUMMARY)}… (read_job for the rest)` : card.summary}`,
    ], reviewReason(card));
    dispatch();
    return { card };
  }

  // New files a local quest's worker never added (.gitignore'd ones aside): merge_quest takes only what is committed,
  // so a new module left untracked would be missing from the base. Null when there are none, or git can't say.
  async function untracked(dir) {
    let files;
    try { files = (await git(['-C', dir, 'status', '--porcelain=v1', '-z', '--untracked-files=normal'], { env: PEEK_ENV })).split('\0').filter(e => e.startsWith('?? ')).map(e => e.slice(3)); } catch { return null; }
    if (!files.length) return null;
    const list = files.length > 5 ? `${files.slice(0, 5).join(', ')} and ${files.length - 5} more` : files.join(', ');
    return `your worktree has new files that are not committed (${list}), and only committed work is merged. Commit the ones the change needs; delete the scratch ones (a file already handed over with give_user_file is copied, so it can go), or add them to .gitignore if they are build output`;
  }

  // A local quest's branch against its base: { base, branch, count, commits: ['abc1234 Subject'], stat }, or null
  async function localDiff(c) {
    if (!isLocal(c) || !c.branch || !c.base) return null;
    const run = args => git(['-C', c.repo, ...args], { env: PEEK_ENV });
    try {
      const range = `refs/heads/${c.base}..refs/heads/${c.branch}`;
      const count = +(await run(['rev-list', '--count', range])).trim();
      const commits = (await run(['log', '--oneline', '--no-decorate', '--no-color', '-n', '30', range])).split('\n').filter(Boolean);
      const lines = (await run(['diff', '--stat=100', '--no-color', `refs/heads/${c.base}...refs/heads/${c.branch}`])).trimEnd().split('\n').filter(Boolean);
      return { base: c.base, branch: c.branch, count, commits, stat: (lines.length > 60 ? [...lines.slice(0, 59), `… and ${lines.length - 60} more files`, lines.at(-1)] : lines).join('\n') };
    } catch { return null; }
  }

  // merge_quest: a local quest's branch squashed onto its base, here, with the quest's title as the message. Refused
  // with nothing changed when its worktree has uncommitted changes, the branch conflicts with the base, the checkout
  // that has the base out has uncommitted changes (or a merge under way), or the base moves meanwhile. Never forced:
  // the commit is built with merge-tree and commit-tree, then the base fast-forwards to it (merge --ff-only where it is
  // checked out, else update-ref with the old tip as a check). Then the quest is finished and its worktree removed.
  async function merge(id) {
    const c = find(id);
    if (!c) return { error: `No quest with id "${id}". list_jobs shows the ids.` };
    if (c.prUrl) return { error: `"${c.title}" has a pull request (${c.prUrl}): merge it with gh pr merge.` };
    if (c.state !== 'review') return { error: `"${c.title}" is in ${LABELS[c.state]}: only a local quest in Review is merged.` };
    if (!isLocal(c)) return { error: `"${c.title}" is not a local quest, so there is nothing to merge here${c.requiresPr ? '' : ': it ends in a summary; close_job accepts it'}.` };
    if (merging.has(id)) return { error: `"${c.title}" is being merged already.` };
    merging.add(id);
    try { return await mergeLocal(c); } finally { merging.delete(id); }
  }
  async function mergeLocal(c) {
    const { base, branch, repo } = c, nothing = 'Nothing was merged.';
    const at = async (ref, cwd = repo) => { try { return (await git(['-C', cwd, 'rev-parse', '--verify', '--quiet', ref])).trim(); } catch { return null; } };
    const baseTip = await at(`refs/heads/${base}^{commit}`), tip = await at(`refs/heads/${branch}^{commit}`);
    if (!baseTip) return { error: `The base branch ${base} is gone from ${repo}. ${nothing}` };
    if (!tip) return { error: `The quest's branch ${branch} is gone from ${repo}. ${nothing}` };
    if (c.worktree && existsSync(c.worktree)) {
      const st = await worktreeState(c.worktree);
      if (st?.dirty.length) return { error: `Its worktree has changes that are not committed (${st.dirty.slice(0, 5).join(', ')}${st.dirty.length > 5 ? ', …' : ''}), made after the worker finished. ${nothing} Send it back (close_job accept: false) so a worker commits or drops them.` };
    }
    const ahead = +(await git(['-C', repo, 'rev-list', '--count', `${baseTip}..${tip}`])).trim();
    if (!ahead) return { error: `${branch} has no commits that ${base} lacks. ${nothing} If that is the right result, close_job accept: true files it.` };
    let tree;
    try { tree = (await git(['-C', repo, 'merge-tree', '--write-tree', '--name-only', '--no-messages', baseTip, tip])).split('\n')[0].trim(); } catch (err) {
      if (err.code === 1 && err.stdout) {
        const files = [...new Set(String(err.stdout).split('\n').slice(1).map(l => l.trim()).filter(Boolean))];
        return { error: `${branch} conflicts with ${base} (${base} has moved on since the quest began) in ${files.slice(0, 8).join(', ')}${files.length > 8 ? ` and ${files.length - 8} more` : ''}. ${nothing} Send it back (close_job accept: false) asking for the work on top of the current ${base}, with the conflicts resolved.` };
      }
      return { error: `git could not merge it: ${String(err.stderr || err.message).trim().slice(0, 300)}. ${nothing}` };
    }
    if (tree === await at(`${baseTip}^{tree}`)) return { error: `${base} already has every change on ${branch}. ${nothing} close_job accept: true files it.` };
    // The checkout that has the base out (the repo's own, usually): it fast-forwards with its files, so it must be clean
    const list = (await git(['-C', repo, 'worktree', 'list', '--porcelain'])).split('\n\n');
    const out = list.map(b => ({ path: b.match(/^worktree (.+)$/m)?.[1], branch: b.match(/^branch (.+)$/m)?.[1] })).find(w => w.path && w.branch === `refs/heads/${base}`)?.path ?? null;
    if (out) {
      let dirty;
      try { dirty = (await git(['-C', out, 'status', '--porcelain=v1', '-z', '--untracked-files=no'])).split('\0').filter(Boolean).map(e => e.slice(3)); } catch (err) { return { error: `git could not read ${out}: ${String(err.stderr || err.message).trim().slice(0, 200)}. ${nothing}` }; }
      if (dirty.length) return { error: `The checkout at ${out} has ${base} out with changes that are not committed (${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? ', …' : ''}). ${nothing} Ask the user to commit or put those aside first; never discard them yourself.` };
      if (await at('MERGE_HEAD', out)) return { error: `The checkout at ${out} is in the middle of a merge. ${nothing} Ask the user to finish or abort it first.` };
    }
    const cfg = async k => { try { return (await git(['-C', repo, 'config', k])).trim(); } catch { return ''; } };
    const name = await cfg('user.name'), email = await cfg('user.email');
    const env = { ...GIT_ENV, ...(name ? {} : { GIT_AUTHOR_NAME: 'Star Quest', GIT_COMMITTER_NAME: 'Star Quest' }), ...(email ? {} : { GIT_AUTHOR_EMAIL: 'star-quest@localhost', GIT_COMMITTER_EMAIL: 'star-quest@localhost' }) };
    const moved = () => c.state !== 'review' || c.branch !== branch || find(c.id) !== c;
    if (moved()) return { error: `"${c.title}" changed while it was being merged (now in ${LABELS[c.state]}). ${nothing}` };
    let commit;
    try { commit = (await git(['-C', repo, 'commit-tree', tree, '-p', baseTip, '-m', c.title, '-m', `Squash-merged by Star Quest from ${branch} (quest ${c.id}, ${ahead} commit${ahead === 1 ? '' : 's'}).`], { env })).trim(); }
    catch (err) { return { error: `git could not make the merge commit: ${String(err.stderr || err.message).trim().slice(0, 300)}. ${nothing}` }; }
    try {
      if (out) await git(['-C', out, 'merge', '--ff-only', '--quiet', commit]);
      else await git(['-C', repo, 'update-ref', '-m', `star-quest: merge quest ${c.id}`, `refs/heads/${base}`, commit, baseTip]);
    } catch (err) { return { error: `${base} could not be moved to the merge (it may have moved meanwhile, or a file in the way at ${out ?? repo}): ${String(err.stderr || err.message).trim().slice(0, 300)}. ${nothing} Try merge_quest again.` }; }
    const short = commit.slice(0, 7);
    if (moved()) return { error: `"${c.title}" changed while it was being merged (now in ${LABELS[c.state]}), after ${base} had moved to ${short}: that commit is on ${base}, and the quest was left as it is.` };
    await retire(c);
    Object.assign(c, { state: 'done', doneAt: new Date(now()).toISOString(), reason: `Merged locally into ${base} (${short})` });
    save();
    dispatch();
    return { card: c, commit: short, base, ahead };
  }

  // A notice for Vega, typed in when it is at rest
  const tell = (head, lines = [], reason = REASON_OTHER) => billion()?.send([`[Job board] ${head}`, ...lines.filter(Boolean)].join('\n'), { reason });

  // The worktree goes under Star Quest's own folder, on a new branch from the repo's base: origin's
  // default branch after a fetch, else main or master, else HEAD (Agent 007's resolveStartPoint).
  async function startPoint(repo) {
    try { await git(['-C', repo, 'fetch', 'origin', '--quiet'], { timeout: 20_000 }); } catch {}
    let base = null;
    try { base = (await git(['-C', repo, 'symbolic-ref', 'refs/remotes/origin/HEAD'])).trim().replace('refs/remotes/origin/', ''); } catch {}
    for (const ref of [base && `origin/${base}`, base, 'main', 'master'].filter(Boolean)) {
      try { await git(['-C', repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); return ref; } catch {}
    }
    return null;
  }
  async function addWorktree(card, path, from) {
    const start = from ?? await startPoint(card.repo);
    for (let n = 0; n < 5; n++) {
      const branch = `quest/${slug(card.title)}${n ? `-${randomBytes(2).toString('hex')}` : ''}`;
      try {
        await git(['-C', card.repo, 'worktree', 'add', path, '-b', branch, ...(start ? [start] : [])]);
        return { branch };
      } catch (err) {
        if (!/already exists/.test(err.stderr || '')) return { error: `git worktree add failed: ${(err.stderr || err.message).trim().slice(0, 300)}` };
      }
    }
    return { error: 'No free branch name for this quest.' };
  }

  const spawnExtra = () => { try { return skillSettings() ?? {}; } catch (err) { console.error('Could not read the skill switches:', err.message); return {}; } };
  function spawnWorker(card, name, cwd, { resume = false } = {}) {
    const token = randomUUID();
    mkdirSync(mcpDir, { recursive: true, mode: 0o700 });
    const mcpConfig = join(mcpDir, `worker-${card.id}-${token.slice(0, 8)}.json`); // per worker: a late exit never removes a successor's
    writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url: mcpUrl(), headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 });
    chmodSync(mcpConfig, 0o600);
    // Its hooks' token is a second one, its own (server/worker-hook.js): it can only report on this card, never call a
    // tool or answer anything. In a 0600 file in the mcp folder, which server/guard.js keeps every worker's tools out of.
    const hookToken = randomUUID(), hookConfig = join(mcpDir, `worker-hook-${card.id}-${hookToken.slice(0, 8)}.json`);
    writeFileSync(hookConfig, JSON.stringify({ url: String(mcpUrl()).replace(/\/mcp$/, '/worker-hook'), token: hookToken }), { mode: 0o600 });
    chmodSync(hookConfig, 0o600);
    const forget = () => { rmSync(mcpConfig, { force: true }); rmSync(hookConfig, { force: true }); };
    const { file: cmd, args } = (workerOpts.command || claudeWorker)({ prompt: resume ? RESUME_PROMPT : workerPrompt(card, name, skillBook()), model: card.model, mcpConfig, card, sessionId: card.sessionId, resume, settings: workerSettings(spawnExtra(), { configDir }, hookConfig) });
    const env = agentEnv({ STAR_QUEST_WORKER: name });
    trustFolder(cwd, cmd);
    let pty;
    try { pty = spawn(cmd, args, { name: 'xterm-256color', cols: COLS, rows: ROWS, cwd, env }); } catch (err) { forget(); throw err; }
    const w = { name, token, hookToken, pty, mcpConfig, forget, exited: false, keyAt: 0, lastOutputAt: now(), changedAt: now(), view: '', dialog: null, ask: null, waiting: createWaiting({ who: name, now }), shown: null, told: null, resumed: resume, typing: false, pressing: false, checkTimer: null };
    const trust = trustAnswerer(pty); // the fallback when the pre-trust didn't take (no ~/.claude.json yet, a race with Claude Code)
    const screen = createScreen(), old = screens.get(card.id); // Party's terminal and read_agent_screen read it; the user's keys go to the pty (writeTo), not through it
    screens.set(card.id, screen);
    old?.dispose();
    // A dialog shows on the card as soon as it is drawn: looked for a moment after the screen settles
    screen.onChange(gone => {
      if (gone || w.checkTimer) return;
      w.checkTimer = setTimeout(() => { w.checkTimer = null; if (workers.get(card.id) === w) refresh(card.id); }, 250);
      w.checkTimer.unref?.();
    });
    pty.onData(d => {
      screen.write(d);
      trust(d);
      if (stripAnsi(d).split('\n').some(l => isRealOutput(l.trim()))) w.lastOutputAt = now(); // quiet for STALLED_MS: stalled
    });
    pty.onExit(async () => {
      w.exited = true;
      clearTimeout(w.checkTimer); clearTimeout(w.goneCheck); clearInterval(w.ship?.timer);
      endAsk(card.id, w, w.ask, null);
      forget();
      const c = find(card.id);
      if (workers.get(card.id) !== w) return;
      workers.delete(card.id);
      if (c?.state !== 'in-progress') return publish(); // off the Party's roster
      if (w.resumed) { // resumed once after a restart, and stopped again: a fresh worker takes it
        const branch = c.branch;
        await retire(c);
        if (c.state !== 'in-progress') return publish();
        backToTodo(c, `Its worker (${name}) was resumed after Star Quest restarted, and stopped again before finishing, so this is a fresh start.${branch ? ` Its branch ${branch} has the work so far.` : ''}`);
        save();
        tell(`${name} was resumed on "${c.title}" (quest ${c.id}) after the restart and stopped again before finishing. It is back in To do; a new worker takes it in a minute.`, [], stoppedReason(name));
        return dispatch();
      }
      c.gone = true;
      save();
      tell(`${name} stopped before finishing "${c.title}" (quest ${c.id}). close_job with accept: false and a note sends it back to To do for a new worker; accept: true and a note drops it.`, [], stoppedReason(name));
      dispatch();
    });
    workers.set(card.id, w);
    return w;
  }

  // The worker closed and its worktree removed. git worktree remove without --force: a worktree with
  // uncommitted changes stays, and says so on the card. The branch is kept: its commits are the work.
  async function retire(c) {
    const w = workers.get(c.id);
    const screen = screens.get(c.id);
    screens.delete(c.id);
    screen?.dispose();
    if (w) { endAsk(c.id, w, w.ask, null, false); workers.delete(c.id); w.exited = true; clearTimeout(w.checkTimer); clearTimeout(w.goneCheck); clearInterval(w.ship?.timer); w.forget(); try { w.pty.kill(); } catch {} }
    if (c.worktree && existsSync(c.worktree)) {
      try { await git(['-C', c.repo, 'worktree', 'remove', c.worktree]); delete c.worktree; }
      catch (err) { c.lastError = `Its worktree was kept, at ${c.worktree}: ${(err.stderr || err.message).trim().slice(0, 200)}`; }
    }
  }

  const liveIn = repo => data.cards.filter(c => c.repo === repo && c.state === 'in-progress' && !c.gone).length;
  const freeName = () => {
    const taken = new Set(data.cards.filter(c => open(c) && c.worker).map(c => c.worker)); // one Kestrel on the page at a time
    return NAMES.find(n => !taken.has(n)) ?? `Worker ${workers.size + 1}`;
  };

  // Schedules post their runs, then each due To do card in a repo under the cap gets a worker:
  // schedule runs first (late every minute they wait), then oldest first.
  function dispatch() {
    if (held()) return Promise.resolve();
    if (dispatching) { dispatching.again = true; return dispatching.done; }
    const pass = dispatching = { again: false };
    pass.done = (async () => {
      await null; // a pass never runs inside its caller
      try {
        do {
          pass.again = false;
          fireSchedules();
          const queue = data.cards.filter(c => c.state === 'todo' && !isSchedule(c) && due(c, now()))
            .sort((a, b) => (!!b.scheduleId - !!a.scheduleId) || a.postedAt.localeCompare(b.postedAt));
          for (const c of queue) if (c.state === 'todo' && liveIn(c.repo) < maxPerRepo) await start(c);
        } while (pass.again);
      } catch (err) { console.error('Quest dispatch failed:', err); } finally { dispatching = null; }
    })();
    return pass.done;
  }

  async function start(c) {
    const name = freeName(), path = join(treeDir, `${c.id}-${randomBytes(3).toString('hex')}`); // per attempt: a kept worktree is never reused or deleted
    // In progress from here, so the cap counts it while git works; put back if it fails
    Object.assign(c, { state: 'in-progress', worker: name, startedAt: new Date(now()).toISOString(), steps: 0, sessionId: randomUUID() });
    delete c.gone; delete c.lastError; delete c.holdUntil;
    save();
    const fail = msg => {
      Object.assign(c, { state: 'todo', lastError: msg, holdUntil: new Date(now() + RETRY_MS).toISOString() });
      for (const k of ['worker', 'startedAt', 'steps', 'branch', 'worktree', 'sessionId', 'review', 'base']) delete c[k];
      save();
    };
    if (!existsSync(c.repo)) return fail(`The repo ${c.repo} is gone.`);
    mkdirSync(treeDir, { recursive: true, mode: 0o700 });
    await git(['-C', c.repo, 'worktree', 'prune']).catch(() => {});
    // How it is reviewed (reviewMode), decided now and kept on the card; a local quest starts from the repo's own base
    let from;
    if (c.requiresPr) {
      let mode = 'pr';
      try { mode = (await modeOf(c.repo)) === 'local' ? 'local' : 'pr'; } catch {}
      if (c.state !== 'in-progress' || !find(c.id)) return; // closed meanwhile
      if (mode === 'local') {
        const base = await localBase(c.repo);
        if (!base) return fail(`The repo ${c.repo} has no commits yet, so a quest has nothing to branch from: make a first commit.`);
        Object.assign(c, { review: 'local', base });
        from = base;
      } else { c.review = 'pr'; delete c.base; }
    }
    const wt = await addWorktree(c, path, from);
    if (wt.error) return fail(wt.error);
    if (c.state !== 'in-progress' || !find(c.id)) { // closed while git worked
      await git(['-C', c.repo, 'worktree', 'remove', '--force', path]).catch(() => {});
      return;
    }
    Object.assign(c, { branch: wt.branch, worktree: path });
    try { spawnWorker(c, name, path); } catch (err) { await git(['-C', c.repo, 'worktree', 'remove', '--force', path]).catch(() => {}); return fail(`The worker could not start: ${err.message}`); }
    save();
  }

  function fireSchedules() {
    let changed = false;
    for (const s of data.cards.filter(c => isSchedule(c) && c.state === 'todo')) {
      if (s.nextRunAt ? Date.parse(s.nextRunAt) > now() : !nextCronIso(s.schedule, now())) continue;
      changed = true;
      s.nextRunAt = nextCronIso(s.schedule, now()); // from now: a missed firing is never replayed
      if (isVegaRoutine(s)) { // Vega's own steps (list_bulletin … release_bulletin): no worker has those tools
        const b = billion();
        if (!b) { s.lastSkip = 'Vega was not running'; continue; }
        const sent = b.send([`[Daily routine] Time for your Daily routine (schedule ${s.id}, ${describeCron(s.schedule)}). Its steps:`, s.detail || 'list_bulletin, drop_item what is moot, rank_questions, then release_bulletin with a brief.'].join('\n'), { reason: REASON_ROUTINE });
        if (sent === false) { s.lastSkip = 'Vega was not running'; continue; }
        Object.assign(s, { lastRunAt: new Date(now()).toISOString(), runCount: (s.runCount || 0) + 1 });
        delete s.lastSkip; delete s.lastRunId; // an older install's routine ran as a worker quest: not this run's status
        continue;
      }
      const hold = scheduleHold(s, data.cards);
      if (hold) { s.lastSkip = hold; continue; }
      const run = {
        id: `q${randomBytes(4).toString('hex')}`, title: s.title, detail: s.detail, repo: s.repo, agent: s.agent, model: s.model,
        requiresPr: s.requiresPr, state: 'todo', postedAt: new Date(now()).toISOString(), scheduleId: s.id, ...(s.skills ? { skills: s.skills } : {}),
      };
      data.cards.push(run);
      Object.assign(s, { lastRunAt: run.postedAt, lastRunId: run.id, runCount: (s.runCount || 0) + 1 });
      delete s.lastSkip;
    }
    if (changed) save();
  }

  // --- A worker's status, from its screen
  function statusOf(c) {
    if (c.state !== 'in-progress') return null;
    const w = workers.get(c.id);
    if (c.gone) return 'gone';
    if (!w || w.exited) return 'running'; // starting (git at work, or a resume to come), or exiting
    if (w.shown) return 'needs-input';
    if (w.shipStuck || now() - w.changedAt >= STATUS_STALLED_MS) return 'stalled';
    return 'running';
  }
  // Looks at a worker's screen again: its dialog, and whether it changed. Vega is told when it starts needing
  // input or stalls; the page is sent the card when either changes. publishNow: false when the caller saves.
  function refresh(id, publishNow = true) {
    const c = find(id), w = workers.get(id), screen = screens.get(id);
    if (!c || !w || w.exited || !screen) return;
    const view = screen.viewport();
    if (!view) return;
    const text = view.join('\n');
    if (text !== w.view) { w.view = text; w.changedAt = now(); }
    const before = w.shown?.id ?? null, status0 = w.status;
    w.dialog = c.state === 'in-progress' ? detectDialog(view) : null;
    // A dialog off the screen for less than DIALOG_GONE_MS still counts as there: a repaint can blank it for a frame
    if (w.dialog) w.dialogAt = Date.now();
    const dialogNear = !!w.dialog || Date.now() - (w.dialogAt || 0) < DIALOG_GONE_MS;
    if (!w.dialog && dialogNear && !w.goneCheck) { // looked at again once it has been gone long enough
      w.goneCheck = setTimeout(() => { w.goneCheck = null; if (workers.get(id) === w && !w.exited) refresh(id); }, DIALOG_GONE_MS + 50);
      w.goneCheck.unref?.();
    }
    // A permission ask whose prompt the screen showed and no longer does was answered in the terminal: the hook's ask goes
    if (w.ask) { if (w.dialog) w.ask.sawDialog = true; else if (w.ask.sawDialog && !dialogNear) endAsk(id, w, w.ask, null, false); }
    // Only the screen's dialog: a hook's ask is not one, and a notice that came during it outlives it (its prompt may
    // still be there, unread by the screen)
    w.waiting.look(view, dialogNear);
    w.shown = c.state === 'in-progress' ? shownOf(w) : null;
    if (w.shipStuck && !w.ship && working(view)) delete w.shipStuck; // past it another way (told to use gh pr create): a turn again
    // A turn that ended in a Skill(ship) call of its own, or with Claude Code suggesting "/ship" in the box: the worker
    // tried to run /ship itself, and it can't (the skill refuses; the suggestion is dim text that Enter never sends)
    if (c.state === 'in-progress' && c.requiresPr && !isLocal(c) && !w.ship && !w.shipStuck && !w.shown && (w.shipGhosts || 0) < SHIP_GHOST_MAX && !working(view)) {
      const box = composerOf(screen.rows(40));
      if (box && !box.typed && shipAsked(view, box.ghost)) { w.shipGhosts = (w.shipGhosts || 0) + 1; shipTo(id, 'tried'); }
    }
    w.status = statusOf(c);
    if (w.status !== w.told && (w.status === 'needs-input' || w.status === 'stalled')) {
      if (w.status === 'needs-input') {
        const where = w.shown.kind === 'notice' ? 'in its terminal (Open terminal on the quest\'s card, or Party)' : 'on the quest\'s card on the Quests page, or in its terminal on Party';
        tell(`${w.name} on "${c.title}" (quest ${c.id}) is stopped on a Claude Code ${w.shown.kind === 'permission' ? 'permission ask' : 'question'} and can't go on until it's answered: ${quoteDialog(w.shown)}. The user answers it ${where}.`, [], stoppedReason(w.name));
      } else if (w.shipStuck) {
        tell(`${w.name} on "${c.title}" (quest ${c.id}) has stalled at /ship: ${w.shipStuck} read_agent_screen ${w.name} shows where it stopped. Telling it to open the pull request with gh pr create and call finish_job gets it past this.`, [], stoppedReason(w.name));
      } else {
        tell(`${w.name} on "${c.title}" (quest ${c.id}) has stalled: nothing new on its screen and no step for ${STATUS_STALLED_MS / 60_000} minutes. read_agent_screen ${w.name} shows where it stopped.`, [], stoppedReason(w.name));
      }
    }
    if (w.status === 'running') w.told = null; else if (w.status !== w.told) w.told = w.status;
    if (publishNow && ((w.shown?.id ?? null) !== before || w.status !== status0)) publish();
  }
  // The keys that pick an option of the dialog a worker is stopped on, a key at a time (as Vega's answerDialog).
  // Refused when that dialog has left its screen, so a stale button can't answer the next. A permission ask (ask:...)
  // is answered through its hook: option 0 allows, 1 denies, for that ask only.
  function answerDialog(id, dialogId, index) {
    const w = workers.get(id), c = find(id);
    if (!c || !w || w.exited) return { error: 'That worker is not running.' };
    if (String(dialogId).startsWith('ask:')) {
      if (!w.ask || dialogId !== `ask:${w.ask.id}`) return { error: 'That question has already gone from its screen.' };
      if (index !== 0 && index !== 1) return { error: 'That is not one of its options.' };
      console.log(`${w.name}: the user ${index === 0 ? 'allowed' : 'denied'} ${w.ask.tool} on its card.`);
      endAsk(id, w, w.ask, index === 0 ? ALLOW : DENY);
      return { ok: true };
    }
    if (String(dialogId).startsWith('notice:') && w.shown?.id === dialogId) return { error: 'That question has no buttons here: answer it in its terminal.' };
    refresh(id, false);
    if (!w.dialog || w.dialog.id !== dialogId) return { error: 'That question has already gone from its screen.' };
    const option = w.dialog.options[index];
    if (!Number.isInteger(index) || !option) return { error: 'That is not one of its options.' };
    if (w.pressing) return { error: 'Still answering it.' };
    w.pressing = true;
    const keys = [...option.keys];
    const press = () => {
      if (w.exited || !keys.length) { w.pressing = false; return; }
      try { w.pty.write(keys.shift()); } catch {}
      if (keys.length) setTimeout(press, DIALOG_KEY_GAP_MS); else w.pressing = false;
    };
    press();
    return { ok: true };
  }
  // Typed into a worker and Enter pressed, as Vega's queue types a turn: "continue" from server/agent-watch.js
  function typeTo(id, text) {
    const w = workers.get(id);
    if (!w || w.exited || w.typing) return false;
    w.typing = true;
    w.keyAt = Date.now(); // an armed /ship waits: never "/ship" into the middle of this line
    try { w.pty.write(`\x1b[200~${text}\x1b[201~`); } catch { w.typing = false; return false; }
    setTimeout(() => { w.typing = false; if (!w.exited) try { w.pty.write('\r'); } catch {} }, 150).unref?.();
    w.lastOutputAt = now();
    return true;
  }

  // A person's keys in its terminal (Party): theirs from here. An armed /ship is called off (ask_for_ship, or the person
  // typing /ship, asks again), and a "tried" one is not armed for this worker again.
  function writeTo(id, data) {
    const w = workers.get(id);
    if (!w || w.exited) return false;
    w.keyAt = Date.now();
    w.shipGhosts = SHIP_GHOST_MAX;
    if (w.ship) { clearInterval(w.ship.timer); w.ship = null; console.log(`${w.name}: /ship called off: someone typed in its terminal.`); }
    try { w.pty.write(data); return true; } catch { return false; }
  }

  // /ship has been sent for this quest: from here a dirty worktree at rest is its review's fixes (nudgeFixes)
  const markShipped = c => { if (!c.shipped) { c.shipped = true; save(); } };
  // "/ship" typed into a worker and sent, once its turn is over (SHIP_* above). why: 'asked' (ask_for_ship) or
  // 'suggested' (its input box suggests it). A worker that asks again while one is under way changes nothing.
  // Its own clock (Date.now): the waits are the terminal's, not the quest log's.
  function shipTo(id, why = 'asked') {
    const w = workers.get(id), c = find(id);
    if (!c || !w || w.exited || c.state !== 'in-progress') return { error: 'That worker is not running.' };
    if (isLocal(c)) return { error: 'This quest is local: no pull request and no /ship. Review your own diff, commit the fixes, then call finish_job with a summary.' };
    if (w.ship) return { ok: true, already: true };
    const st = w.ship = { why, phase: 'wait', enters: 0, types: 0, at: Date.now(), seenAt: null, view: null, stillSince: Date.now(), deadline: Date.now() + giveUpMs };
    delete w.shipStuck;
    const end = (stuck) => {
      clearInterval(st.timer);
      if (w.ship === st) w.ship = null;
      if (stuck) { w.shipStuck = stuck; console.log(`${w.name}: /ship did not start: ${stuck}`); } else { markShipped(c); console.log(`${w.name}: typed /ship (${why}), and it was sent.`); }
      refresh(id);
    };
    const poll = () => {
      const screen = screens.get(id);
      if (w.exited || workers.get(id) !== w || !screen || find(id)?.state !== 'in-progress') { // gone, or finished (by the /ship it sent)
        if (st.phase === 'sent' && !w.exited) { markShipped(c); console.log(`${w.name}: typed /ship (${why}), and it was sent.`); }
        clearInterval(st.timer); if (w.ship === st) w.ship = null; return;
      }
      const view = screen.viewport() ?? [], text = view.join('\n'), t = Date.now();
      if (text !== st.view) { st.view = text; st.stillSince = t; }
      const dialog = detectDialog(view) || w.ask || w.waiting.current, busy = working(view), box = dialog ? null : composerOf(screen.rows(40));
      // Its own clock runs only while the worker is idle: a long turn after ask_for_ship, or a dialog (answered on the card), is no stall
      if (dialog || busy) st.deadline = t + giveUpMs;
      else if (t >= st.deadline) {
        const s = Math.round(giveUpMs / 1000);
        return end(!box ? `its input box was not on its screen for ${s} seconds, so /ship was never typed.`
          : box.typed && box.typed !== '/ship' ? `other text sat in its input box for ${s} seconds, so /ship was never typed.`
          : `/ship was not sent within ${s} seconds of its turn ending.`);
      }
      if (!box || t - w.keyAt < quietMs) return; // a dialog first; and nothing just after someone's keys
      if (st.phase === 'wait') {
        if (busy || t - st.stillSince < SHIP_IDLE_MS) return;
        if (box.typed && box.typed !== '/ship') return; // someone's text in it: theirs first
        if (box.typed !== '/ship') {
          if (st.types >= SHIP_TYPES) return end(`"/ship" was typed into its input box ${st.types} times and never showed there.`);
          try { w.pty.write('/ship'); } catch { return end('its terminal could not be written to.'); }
          st.types++;
        }
        Object.assign(st, { phase: 'typed', at: t, seenAt: null });
        w.lastOutputAt = now();
      } else if (st.phase === 'typed') {
        if (box.typed === '/ship') {
          if (busy) { st.seenAt = null; return; } // a turn started under it: Enter waits for it to end
          st.seenAt ??= t; // SHIP_ENTER_MS from first sight, not from the write: the menu under it drawn
          if (t - st.seenAt < SHIP_ENTER_MS) return;
        } else if (t - st.at < SHIP_CHECK_MS) return; // not in the box yet
        else return Object.assign(st, { phase: 'wait', stillSince: t }); // never showed: typed again once it is still
        try { w.pty.write('\r'); } catch { return end('its terminal could not be written to.'); }
        Object.assign(st, { phase: 'sent', at: t, enters: st.enters + 1 });
      } else if (st.phase === 'sent') {
        if (t - st.at < SHIP_CHECK_MS) return;
        if (box.typed !== '/ship') return end(null); // it left the box: /ship is running
        if (busy) return; // still there, but a turn runs: no Enter into it
        if (st.enters >= SHIP_ENTERS) return end(`"/ship" was typed into its input box and Enter pressed ${st.enters} times, and it is still sitting there unsent.`);
        try { w.pty.write('\r'); } catch { return end('its terminal could not be written to.'); }
        Object.assign(st, { at: t, enters: st.enters + 1 });
      }
    };
    st.timer = setInterval(poll, SHIP_POLL_MS);
    st.timer.unref?.();
    return { ok: true };
  }

  // FIX_PROMPT, typed into a worker left at rest after /ship's review with its fixes uncommitted or unpushed (once each)
  function fixReady(id) {
    const c = find(id), w = workers.get(id), screen = screens.get(id);
    // Only once /ship has been sent (c.shipped: kept on the card, so a resumed worker counts): a worker that pushed as
    // it worked and stopped mid-quest has no review and no PR, and the words would mislead it
    if (!c || !w || w.exited || w.fixNudged || !screen || c.state !== 'in-progress' || !c.requiresPr || isLocal(c) || !c.worktree || !c.shipped) return false;
    if (w.ship || w.shipStuck || w.typing || w.shown || Date.now() - w.keyAt < quietMs || now() - w.changedAt < fixIdleMs) return false;
    const view = screen.viewport() ?? [];
    if (working(view) || detectDialog(view)) return false;
    const box = composerOf(screen.rows(40));
    return !!box && !box.typed;
  }
  function nudgeFixes(id) {
    const w = workers.get(id);
    if (!fixReady(id) || w.fixLooking) return;
    w.fixLooking = true;
    worktreeState(find(id).worktree).then(st => {
      if (workers.get(id) !== w || !st?.pushedTo || !unshipped(st) || !fixReady(id)) return;
      w.fixNudged = true;
      if (typeTo(id, FIX_PROMPT)) console.log(`${w.name}: told to commit and push its review fixes (${st.dirty.length} changed files, ${st.ahead} unpushed commits).`);
    }).finally(() => { w.fixLooking = false; });
  }

  // After a restart: each In progress card whose worker can come back gets its conversation resumed in its
  // worktree (--resume). One that can't start goes back to To do with a note. Vega gets one line on it all.
  function resume() {
    const resumed = [], failed = [], gone = data.cards.filter(c => c.state === 'in-progress' && c.gone && !toResume.has(c.id));
    for (const id of toResume) {
      const c = find(id);
      if (!c || c.state !== 'in-progress') continue;
      try { spawnWorker(c, c.worker, c.worktree, { resume: true }); resumed.push(c); } catch (err) {
        failed.push(c);
        const branch = c.branch;
        retire(c).then(() => {
          if (c.state !== 'in-progress') return;
          backToTodo(c, `Its worker could not be resumed after Star Quest restarted (${err.message}), so this is a fresh start.${branch ? ` Its branch ${branch} has the work so far.` : ''}`);
          save();
          dispatch();
        });
      }
    }
    toResume.clear();
    if (resumed.length || failed.length || gone.length) {
      tell('Star Quest restarted.', [
        resumed.length && `Resumed, each in its own conversation and worktree: ${resumed.map(c => `"${c.title}" (${c.worker}, quest ${c.id})`).join(', ')}.`,
        failed.length && `Could not be resumed, so back in To do for a new worker: ${failed.map(c => `"${c.title}" (quest ${c.id})`).join(', ')}.`,
        gone.length && `Stopped and not resumable (no conversation or worktree to go back to): ${gone.map(c => `"${c.title}" (quest ${c.id})`).join(', ')}. close_job decides what's next for each.`,
      ], REASON_RESTART);
    }
    save();
  }

  // Review cards with a pull request: their checks, and a merged or closed PR files the card away.
  let polling = null;
  function pollPrs(force = false) {
    if (polling) return polling;
    if (!force && now() - lastPrPoll < PR_POLL_MS) return Promise.resolve();
    lastPrPoll = now();
    return (polling = pollOnce().finally(() => { polling = null; }));
  }
  async function pollOnce() {
    for (const c of data.cards.filter(x => x.state === 'review' && x.prUrl)) {
      let pr;
      try { pr = JSON.parse(await gh(['pr', 'view', c.prUrl, '--json', 'state,statusCheckRollup'], { cwd: c.repo })); } catch { continue; }
      if (c.state !== 'review') continue;
      const checks = checksOf(pr.statusCheckRollup);
      if (JSON.stringify(checks) !== JSON.stringify(c.checks ?? null)) {
        if (checks?.total && !checks.pending) c.checksDoneAt = new Date(now()).toISOString(); // CI finished: Vega's short pace
        c.checks = checks;
        save();
      }
      if (pr.state === 'MERGED' || pr.state === 'CLOSED') {
        await retire(c);
        if (c.state !== 'review') continue; // closed by Vega meanwhile
        Object.assign(c, { state: 'done', doneAt: new Date(now()).toISOString(), reason: pr.state === 'MERGED' ? `Merged, PR #${c.prNumber}` : `PR #${c.prNumber} closed unmerged` });
        save();
      }
    }
  }

  // What the Quests page shows (quests-state)
  function view() {
    const short = (s, n = 400) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '');
    const card = c => ({
      id: c.id, title: c.title, detail: short(c.detail), repo: basename(c.repo), state: c.state, postedAt: c.postedAt,
      runAt: c.runAt ?? null, worker: c.worker ?? null, model: c.model ?? null, branch: c.branch ?? null, live: workers.has(c.id), startedAt: c.startedAt ?? null, step: c.step ?? null, steps: c.steps ?? 0,
      gone: !!c.gone, status: statusOf(c), dialog: (d => d && c.state === 'in-progress' ? { id: d.id, kind: d.kind, question: d.question, options: d.options.map(o => o.label), footer: d.footer, ...(d.kind === 'permission' ? { tool: d.tool, input: d.input, cut: d.cut } : {}) } : null)(workers.get(c.id)?.shown), reviewAt: c.reviewAt ?? null, review: c.requiresPr ? c.review ?? null : null, prUrl: c.prUrl ?? null, prNumber: c.prNumber ?? null, checks: c.checks ?? null,
      summary: short(c.summary), lastError: c.lastError ?? null, scheduleId: c.scheduleId ?? null, skills: c.skills ?? [], doneAt: c.doneAt ?? null, reason: c.reason ?? null,
    });
    const finished = data.cards.filter(c => c.state === 'done').sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
    return {
      type: 'quests-state',
      cards: data.cards.filter(c => open(c) && !isSchedule(c)).map(card),
      schedules: data.cards.filter(c => open(c) && isSchedule(c)).map(s => ({
        id: s.id, title: s.title, repo: s.repo === join(configDir, 'billion') ? 'Vega' : basename(s.repo), schedule: s.schedule, every: describeCron(s.schedule), nextRunAt: s.nextRunAt ?? null,
        lastRunAt: s.lastRunAt ?? null, runCount: s.runCount || 0, lastSkip: s.lastSkip ?? null,
        lastRun: (r => r && { state: r.state, reason: r.reason ?? null })(find(s.lastRunId)),
      })),
      finished: finished.slice(0, 50).map(card),
      finishedCount: finished.length,
      repos: data.repos.map(r => basename(r)),
      maxPerRepo,
    };
  }

  return {
    view, publish, addRepo, repos: () => data.repos, cards: () => data.cards, screenOf: id => screens.get(id) ?? null,
    // The user's keys from Party's terminal, to a live worker only
    writeTo,
    findRepo, post, list, read: find, close, finish, merge, localDiff, setStep, workerOf, statusOf, answerDialog, typeTo, shipTo, resume,
    // A worker's hooks (POST /worker-hook): hookOf(token) -> its quest id; notify, askPermission, settle on that id
    hookOf, notify, askPermission, settle,
    // The live workers, for server/agent-watch.js: { key, name, screen, quietMs, dialog, type }
    agents: () => [...workers].filter(([, w]) => !w.exited).map(([id, w]) => ({ key: id, name: w.name, screen: screens.get(id), quietMs: now() - w.lastOutputAt, dialog: !!(w.dialog || w.ask || w.waiting.current), type: text => typeTo(id, text) })),
    // Vega's wake pace (server/wake.js): a worker is running (not stopped, not quiet for STALLED_MS,
    // not idle in Review), or a quest reached Review or finished CI since `since` (ms)
    busy(since) {
      const after = iso => !!iso && Date.parse(iso) > since;
      return data.cards.some(c => (c.state === 'in-progress' && !c.gone && workers.has(c.id) && now() - workers.get(c.id).lastOutputAt < STALLED_MS)
        || (c.state === 'review' && (after(c.reviewAt) || after(c.checksDoneAt))));
    },
    // Workers on a quest now: Settings' Update waits for them, or says it stops them
    running: () => data.cards.filter(c => c.state === 'in-progress' && !c.gone && workers.has(c.id) && !workers.get(c.id).exited).length,
    tick() { for (const id of workers.keys()) { refresh(id); nudgeFixes(id); } dispatch(); pollPrs(); },
    dispatch,
    pollPrs,
    get workers() { return workers; },
    stop() {
      for (const w of workers.values()) {
        if (w.ask) { clearTimeout(w.ask.timer); w.ask.resolve(null); w.ask = null; }
        w.exited = true; clearTimeout(w.checkTimer); clearTimeout(w.goneCheck); clearInterval(w.ship?.timer); w.forget(); try { w.pty.kill(); } catch {}
      }
      workers.clear();
      screens.forEach(s => s.dispose());
      screens.clear();
    },
  };
}
