# Tests

```sh
npm run test:fast  # the server's chat, status, queue and question flow, with the scripted Vega: no Claude usage
npm test           # and the page tests, in headless Google Chrome (skipped when Chrome isn't found; CHROME names another binary)
```

Every test runs Star Quest's real server against a scripted Vega (`test/fake-billion.js`), scripted workers (`test/fake-worker.js`) and throwaway config folders and git repos in a temp dir. Nothing calls Claude, GitHub or a bank. Run them through `npm run test:fast` / `npm run test:chrome` rather than a bare `node --test`, which would pick up the Chrome tests with the wrong concurrency.

`npm run demo` serves the same scripted world on port 7078 (or `npm run demo -- <port>`) for looking around and for screenshots. Use made-up data only in tests, fixtures and screenshots: names like Alex and Sam, `example.com` addresses, paths like `/Users/alex`.

## Install scripts and npm audit

npm 11.20 and later skip a dependency's install scripts unless `package.json`'s `allowScripts` covers it. That field counts only in the project being installed, so it applies to a clone's `npm install`. For `npm install -g star-quest` or `npx star-quest`, npm skips all four packages' scripts and lists them in a warning. That's fine, since none is needed on macOS or Linux: node-pty loads its prebuilt binary (`prebuilds/<platform>-<arch>`, with `spawn-helper` already executable in the tarball) without its install script. This was checked with `npm pack`, a global install into a scratch prefix, Vega's terminal starting, and Settings' Update from 0.1.0 to 0.2.0 through a stand-in registry. Star Quest's `allowScripts`:

| Package | Scripts | Why |
| --- | --- | --- |
| `node-pty` | allowed | Its install script uses the prebuilt binary for your platform, or compiles one when there is none. Vega's and the workers' terminals need it. |
| `onnxruntime-node` | denied | Its postinstall only downloads CUDA (GPU) binaries on Linux x64; the CPU binaries Kokoro uses ship in the package. |
| `protobufjs` | denied | Its postinstall only checks versions and prints a notice. |

`sharp` (which `@huggingface/transformers` brings in for images; Star Quest never hands it one) has no install script since 0.35, so it needs no entry. With these, Read aloud (Kokoro) installs, downloads and speaks as before (checked with `npm start -- voice --read`). npm 10 ignores `allowScripts` and runs every script, which is also fine.

`overrides` raises `sharp` to `^0.35.5`: `@huggingface/transformers` 3.x asks for `^0.34`, which `npm audit` reports for libvips, libheif and librsvg advisories (high). 0.35.5 is outside them, and `npm audit` reports 0 vulnerabilities. The one remaining install warning, `boolean@3.2.0` deprecated, comes from `onnxruntime-node`'s proxy helper and is harmless.
