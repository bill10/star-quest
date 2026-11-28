// The Google connectors (Gmail, Google Calendar, Google Drive): claude.ai connectors the person turns on at claude.ai
// (Settings > Connectors, with Google's own sign-in in the browser). Claude Code signed in with that account gets them,
// and `claude mcp list` shows each as "claude.ai Gmail: … ✔ Connected". Star Quest never sees a Google credential: it
// only reads that list (server/doctor.js, server/first-start.js) and opens the settings page.
import { execFile } from 'child_process';
import { agentEnv } from './env.js';

export const GOOGLE = ['Gmail', 'Google Calendar', 'Google Drive'];
export const CONNECTORS_URL = 'https://claude.ai/settings/connectors';
// `claude mcp list` checks every server's health, so it can take a while
export const MCP_LIST_MS = 20_000;

// { Gmail: true | false, … } from `claude mcp list`'s output
export function parseGoogle(out) {
  const lines = String(out || '').split('\n');
  return Object.fromEntries(GOOGLE.map(name => [name, lines.some(l => l.startsWith(`claude.ai ${name}:`) && /✔|\bConnected\b/.test(l) && !/✘|Failed|Needs/i.test(l))]));
}

// `claude mcp list`, read: the map above, or null when it failed or took too long ("couldn't check", not "missing")
export const googleConnectors = ({ env = process.env, timeout = MCP_LIST_MS } = {}) => new Promise(ok => {
  execFile('claude', ['mcp', 'list'], { env: agentEnv({}, env), timeout, encoding: 'utf8' }, (err, stdout) => ok(err ? null : parseGoogle(stdout)));
});
