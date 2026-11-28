#!/usr/bin/env node
// A stand-in for the tailscale CLI (test/remote.test.js), installed as `tailscale` on PATH.
// Its state is the JSON file $FAKE_TS: { status, serve, serveFails? , calls: [argv, …] }.
// Knows: status --json, serve status --json, serve --bg --https=<p> <target>, serve --https=<p> off.
import { readFileSync, writeFileSync } from 'fs';

const file = process.env.FAKE_TS;
const st = JSON.parse(readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
st.calls = [...(st.calls || []), args];
const save = () => writeFileSync(file, JSON.stringify(st));
const name = String(st.status?.Self?.DNSName || '').replace(/\.$/, '');
let code = 0;
if (args.join(' ') === 'status --json') process.stdout.write(JSON.stringify(st.status));
else if (args.join(' ') === 'serve status --json') process.stdout.write(JSON.stringify(st.serve || {}));
else if (args[0] === 'serve' && args[1] === '--bg') {
  if (st.serveFails) { process.stderr.write(st.serveFails); code = 1; } else {
    const port = args[2].replace('--https=', '');
    st.serve ||= {};
    st.serve.TCP = { ...st.serve.TCP, [port]: { HTTPS: true } };
    st.serve.Web = { ...st.serve.Web, [`${name}:${port}`]: { Handlers: { '/': { Proxy: args[3] } } } };
    process.stdout.write(`Available within your tailnet:\n\nhttps://${name}${port === '443' ? '' : `:${port}`}/\n|-- proxy ${args[3]}\n`);
  }
} else if (args[0] === 'serve' && args[2] === 'off') {
  const port = args[1].replace('--https=', '');
  delete st.serve?.TCP?.[port];
  delete st.serve?.Web?.[`${name}:${port}`];
} else { process.stderr.write(`fake tailscale: unknown ${args.join(' ')}\n`); code = 64; }
save();
process.exit(code);
