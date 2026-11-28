// HIDDEN for now (no clear use yet): the Map page is off the menu, see "Map" in docs/ARCHITECTURE.md.
// The Map's backend: each repo on the board as a place. Its remote's host and
// owner/name (never the URL: a user and token written into a remote's URL
// never reach the page), its default branch, its open quests by column and its
// last finished one. Read when the page asks (map-read), from local git only.
import { execFile } from 'child_process';
import { basename } from 'path';
import { remoteHost } from './keys.js';

const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}$/;
const COLUMNS = ['todo', 'in-progress', 'review'];

const runGit = (repo, args) => new Promise(ok =>
  execFile('git', [...GIT, '-C', repo, ...args], { timeout: 10_000, env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' } }, (err, stdout) => ok(err ? '' : String(stdout).trim())));

// A remote's URL to { host, repo: 'owner/name' }, or null: https with a user and token, ssh://, git@host:owner/name.git
export function remoteRepo(url) {
  const s = String(url || '').trim(), host = remoteHost(s);
  if (!host) return null;
  let path = '';
  try { path = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? new URL(s).pathname : s.replace(/^[^:]*:/, ''); } catch { return null; }
  const parts = path.replace(/\.git\/?$/, '').split('/').filter(Boolean).slice(-2);
  return parts.length === 2 && parts.every(p => SEGMENT.test(p)) ? { host, repo: parts.join('/') } : null;
}

// origin's default branch as last fetched, else main or master, else the branch checked out
async function defaultBranch(repo, git) {
  const origin = (await git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).replace(/^origin\//, '');
  if (origin) return origin;
  for (const b of ['main', 'master']) if (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])) return b;
  return (await git(repo, ['symbolic-ref', '--short', 'HEAD'])) || null;
}

// [{ id, name, host, repo, branch, open: { todo, 'in-progress', review: [{ id, title, worker }] }, count, last: { title, doneAt, reason } | null }]
// in the order the repos were added. cards: every card on the board (schedules aside, as Quests' columns)
export async function readPlaces({ repos = [], cards = [], git = runGit } = {}) {
  const ids = new Set();
  return Promise.all(repos.map(async path => {
    const remotes = (await git(path, ['config', '--get-regexp', '^remote\\..*\\.url$'])).split('\n')
      .map(l => l.match(/^remote\.(.+?)\.url\s+(\S+)/)).filter(Boolean);
    const remote = remotes.find(m => m[1] === 'origin') ?? remotes[0];
    const where = remote ? remoteRepo(remote[2]) : null;
    const branch = await defaultBranch(path, git);
    const mine = cards.filter(c => c.repo === path && !c.schedule);
    const open = Object.fromEntries(COLUMNS.map(s => [s, mine.filter(c => c.state === s).map(c => ({ id: c.id, title: c.title, worker: c.worker ?? null }))]));
    const last = mine.filter(c => c.state === 'done').sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)))[0];
    return {
      name: basename(path),
      host: where?.host ?? null,
      repo: where?.repo ?? null,
      branch: branch && BRANCH.test(branch) ? branch : null,
      open,
      count: COLUMNS.reduce((n, s) => n + open[s].length, 0),
      last: last ? { title: last.title, doneAt: last.doneAt ?? null, reason: last.reason ?? null } : null,
    };
  })).then(places => places.map(p => {
    // A stable anchor from the folder name; a second repo of the same name gets -2
    const base = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'place';
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
    ids.add(id);
    return { id, ...p };
  }));
}
