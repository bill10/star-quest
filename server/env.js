import { accessSync, constants, statSync } from 'fs';
import { delimiter, isAbsolute, join } from 'path';
// The environment every agent Star Quest spawns (Vega and each worker) starts from.
// Started from inside a Claude Code session, the server inherits that session's
// markers, and a Claude Code spawned with them thinks it is a child session: it
// turns transcript saving off ("inherited CLAUDE_CODE_CHILD_SESSION marker"),
// which breaks Vega's --continue. Seen in Claude Code 2.1.x: it sets
// CLAUDECODE, CLAUDE_CODE_CHILD_SESSION, CLAUDE_CODE_ENTRYPOINT,
// CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_SESSION_ATTENDED,
// CLAUDE_CODE_SESSION_ACCESS_TOKEN, CLAUDE_CODE_EXECPATH, CLAUDE_CODE_MESSAGING_*,
// CLAUDE_CODE_BRIDGE_*, CLAUDE_PID, CLAUDE_EFFORT (its effort level) and AI_AGENT
// for the commands it runs. Real configuration stays: CLAUDE_CONFIG_DIR,
// CLAUDE_CODE_USE_BEDROCK, CLAUDE_CODE_OAUTH_TOKEN and the rest of CLAUDE_CODE_*.
export const SESSION_MARKER = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|AI_AGENT|CLAUDE_CODE_(ENTRYPOINT|CHILD_SESSION|EXECPATH|AGENT|SSE_PORT|WORKER_EPOCH|REMOTE_SESSION_ID|SESSION_\w+|MESSAGING_\w+|BRIDGE_\w+|CCR_\w+))$/;

// COLORTERM: the screen (server/screen.js) keeps true colors, so Claude Code draws its theme's own, not the nearest of 256.
// CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: Claude Code 2.1.x draws fullscreen in the terminal's alternate screen, which
// has no scrollback: the screen would hold only its last 30 rows, Party's terminal a short block with nothing above
// it to scroll back to, and read_agent_screen 30 lines at most. On the normal screen its output scrolls into the
// scrollback as it always did, and both read back through it.
// LANG: a UTF-8 locale when the server has none (LANG, LC_ALL, LC_CTYPE all unset or empty), as Agent 007's ptyEnv
// (lib/helpers.js:484-487, CHANGELOG "Terminals get a UTF-8 locale"). Settings' Update restarts the server detached,
// possibly from a launchd or cron environment with no locale, and an agent there draws box-drawing and emoji as "?".
// A locale the user set is left as it is.
export function agentEnv(extra = {}, env = process.env) {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !SESSION_MARKER.test(k)));
  const hasLocale = env.LC_ALL || env.LC_CTYPE || env.LANG;
  return { ...out, TERM: 'xterm-256color', COLORTERM: 'truecolor', CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: '1', ...(hasLocale ? {} : { LANG: 'en_US.UTF-8' }), ...extra };
}

// Claude Code set up to think without a login: an API key, a token or a cloud provider
export function thirdPartyAuth(env) {
  const on = v => /^(1|true)$/i.test(v || '');
  return !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.CLAUDE_CODE_OAUTH_TOKEN || ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'].some(k => on(env[k])));
}

// Whether a bare command name is an executable file on this PATH, as the spawn will look for it
export function onPath(file, path = process.env.PATH) {
  if (file.includes('/')) return isExecutable(file);
  // An empty or relative entry means the spawn's own folder, not the server's: not counted
  return String(path || '').split(delimiter).some(d => isAbsolute(d) && isExecutable(join(d, file)));
}
function isExecutable(p) {
  try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; }
}
