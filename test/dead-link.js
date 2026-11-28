// A link made half-dead, as a Mac's sleep or a Wi-Fi change leaves one: for test/heartbeat.test.js and
// test/home-reconnect.test.js.
import { createServer, Socket } from 'net';

// A TCP proxy to the server. freeze() makes every link open now half-dead: bytes in the frozen directions are
// dropped, nothing is closed. Links opened after it pass bytes normally.
export async function proxy(port) {
  const links = [];
  const server = createServer(client => {
    const up = new Socket();
    const link = { toServer: true, toClient: true, client, up };
    links.push(link);
    up.connect(port, '127.0.0.1');
    client.on('data', d => { if (link.toServer) up.write(d); });
    up.on('data', d => { if (link.toClient) client.write(d); });
    const end = () => { client.destroy(); up.destroy(); };
    client.on('error', end); up.on('error', end); client.on('close', end); up.on('close', end);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    links,
    freeze({ toServer = true, toClient = true } = {}) { for (const l of links) { if (toServer) l.toServer = false; if (toClient) l.toClient = false; } },
    close() { for (const l of links) { l.client.destroy(); l.up.destroy(); } return new Promise(r => server.close(r)); },
  };
}
