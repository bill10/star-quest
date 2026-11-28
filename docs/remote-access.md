# Remote access over Tailscale

Open Star Quest from your phone or another computer over [Tailscale](https://tailscale.com/download): your tailnet only, never the internet. With Tailscale installed and logged in on the computer running Star Quest and on the other device (same tailnet), run this in Star Quest's folder:

```sh
npm start -- remote          # or: node start.js remote
```

It:

1. finds the `tailscale` CLI (on `PATH`, else inside `/Applications/Tailscale.app` on macOS) and checks it is running and logged in. If not, it says what to do and changes nothing;
2. reads `tailscale serve status`: Star Quest already served is kept, and another site on HTTPS port 443 is never replaced: it takes 8443, then 10000 (you open `https://<name>:8443`). If all three are taken it says what uses them and stops. It refuses to go on if Funnel (the public internet) is on for that address;
3. runs `tailscale serve --bg --https=<port> http://127.0.0.1:<Star Quest's port>`, which tailscaled keeps across reboots. If Serve isn't enabled on your tailnet yet, it prints the link Tailscale gives to enable it and waits;
4. saves that exact origin in `~/.star-quest/config.json` (`"allowedOrigins": ["https://<machine>.<tailnet>.ts.net"]`) and makes the remote sign-in token (`~/.star-quest/remote-token`, 0600). The running server reads both at once: no restart;
5. prints the address to open, and the sign-in link (`https://<name>/?t=<token>`) each device opens once.

The sign-in link stays good across restarts and Updates, so a phone signs in once (its cookie lasts 400 days). Keep it to yourself: anyone on your tailnet with it gets in. **Settings → Remote access** shows the address, and on the computer running Star Quest the sign-in link with a Copy button; when it is off, the command to turn it on.

`npm start -- remote --off` stops serving Star Quest's port, removes `allowedOrigins` and deletes the token, which signs every remote device out.

## Security model

The server stays on 127.0.0.1, `tailscale serve` is the only way in, and the tailnet is the lock. The socket takes a page only from exactly the allowed https origin, arriving with that Host, and it still wants a token's cookie (Secure there). Never use Funnel. [ARCHITECTURE.md](ARCHITECTURE.md#safety) has the details.
