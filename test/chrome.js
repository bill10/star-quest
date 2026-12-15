// Headless Chrome over the DevTools protocol, with Node's own WebSocket: no puppeteer. For the
// tests that need a real page (test/home-terminal.test.js) and for screenshots. CHROME names the
// binary; with none found, chrome() is null and those tests skip.
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p)) ?? null;
const until = async (f, ms = 30000) => {
  const end = Date.now() + ms;
  for (let v; !(v = await f());) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 50)); }
};

export async function chrome() {
  if (!CHROME) return null;
  const dir = mkdtempSync(join(tmpdir(), 'sq-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  const file = join(dir, 'DevToolsActivePort');
  await until(() => existsSync(file) && readFileSync(file, 'utf8').includes('\n'));
  const port = readFileSync(file, 'utf8').split('\n')[0];
  let page;
  await until(async () => (page = (await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json())).find(t => t.type === 'page')));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let n = 0;
  const waiting = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); m.error ? w.fail(new Error(m.error.message)) : w.ok(m.result); };
  const send = (method, params = {}) => new Promise((ok, fail) => { const id = ++n; waiting.set(id, { ok, fail }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const KEYS = { Enter: 13, Escape: 27, ']': 221, ' ': 32, Delete: 46, ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Home: 36, End: 35, Tab: 9 };
  return {
    send, evaluate,
    until: (expression, ms) => until(() => evaluate(expression), ms),
    async open(url, { cookie, width = 1440, height = 900, mobile = false } = {}) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      if (cookie) { const [name, value] = cookie.split('='); await send('Network.setCookie', { name, value, url }); }
      await send('Page.enable');
      await send('Page.navigate', { url });
      await until(() => evaluate('document.readyState === "complete"'));
    },
    // A key as typed: text keys type their text into whatever has the focus
    async key(key, { ctrl = false, shift = false } = {}) {
      const code = KEYS[key] ?? key.toUpperCase().charCodeAt(0), text = key.length === 1 && !ctrl ? key : key === 'Enter' ? '\r' : undefined;
      const base = { key, windowsVirtualKeyCode: code, modifiers: (ctrl ? 2 : 0) | (shift ? 8 : 0) };
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    type: text => send('Input.insertText', { text }),
    shot: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
    async close() { ws.close(); proc.kill(); await new Promise(r => proc.once('exit', r)); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }, // its helpers write as they exit
  };
}
