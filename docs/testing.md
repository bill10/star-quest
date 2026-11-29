# Tests

```sh
npm run test:fast  # the server's chat, status, queue and question flow, with the scripted Vega: no Claude usage
npm test           # and the page tests, in headless Google Chrome (skipped when Chrome isn't found; CHROME names another binary)
```

Every test runs Star Quest's real server against a scripted Vega (`test/fake-billion.js`), scripted workers (`test/fake-worker.js`) and throwaway config folders and git repos in a temp dir. Nothing calls Claude, GitHub or a bank. Run them through `npm run test:fast` / `npm run test:chrome` rather than a bare `node --test`, which would pick up the Chrome tests with the wrong concurrency.

`npm run demo` serves the same scripted world on port 7078 (or `npm run demo -- <port>`) for looking around and for screenshots. Use made-up data only in tests, fixtures and screenshots: names like Alex and Sam, `example.com` addresses, paths like `/Users/alex`.

## Install scripts and npm audit

npm 11.20 warns about each dependency install script that `package.json`'s `allowScripts` doesn't cover, and still runs it (`strict-allow-scripts` is off by default; only a package denied with `false` is skipped). npm 12 skips the uncovered ones. That field, and `overrides`, count only in the project being installed, so they apply to a clone's `npm install`. A published package can't approve or override anything for the people installing it: `npm install -g star-quest` lists all four packages in a warning (README "Quick start" says what to tell users).

None of the four is needed on arm64 or x64, macOS or glibc Linux. Checked on macOS arm64 with star-quest 0.1.0 installed by npm 12.2.3, which runs none of them, into a scratch prefix and HOME: node-pty opens a terminal from its prebuilt binary (`prebuilds/<platform>-<arch>`), `star-quest voice --read` downloads Kokoro (q8) and speaks, onnxruntime-node, sharp and protobufjs load, and the voice detector (onnxruntime-web, in headless Chrome) picks out that speech. Linux was checked only by reading the scripts and the packages' files. Elsewhere node-pty has to be compiled, and `star-quest doctor` says so; both updaters compile it again after installing (`server/pty-build.js`), and under the login service a node-pty that can't load leaves the server stopped with the reason. `test/pty-broken.test.js` covers both with a stand-in node-pty, and `test/fixtures/no-pty.mjs` fakes the failed import (`node --import ./test/fixtures/no-pty.mjs start.js doctor`, with `STAR_QUEST_DIR` and `PORT` set to scratch ones). Star Quest's `allowScripts`:

| Package | Scripts | Why |
| --- | --- | --- |
| `node-pty` | allowed | Its install script uses the prebuilt binary for your platform, or compiles one when there is none. Vega's and the workers' terminals need it. |
| `onnxruntime-node` | denied | Its postinstall only downloads CUDA (GPU) binaries on Linux x64; the CPU binaries Kokoro uses ship in the package. |
| `protobufjs` | denied | Its postinstall only checks versions and prints a notice. |

`sharp` (which `@huggingface/transformers` brings in for images; Star Quest never hands it one) has no install script since 0.35, so a clone needs no entry for it; an npm install gets 0.34, whose script only checks for a system libvips. With these, Read aloud (Kokoro) installs, downloads and speaks as before (checked with `npm start -- voice --read`). npm 10 ignores `allowScripts` and runs every script, which is also fine.

`overrides` raises `sharp` to `^0.35.5`: `@huggingface/transformers` 3.x asks for `^0.34`, which `npm audit` reports for libvips, libheif and librsvg advisories (high). 0.35.5 is outside them, and `npm audit` in a clone reports 0 vulnerabilities. An npm install of Star Quest ignores the override, so it gets sharp 0.34 and `npm audit` there reports those advisories until transformers.js (through kokoro-js) asks for a newer sharp. The one remaining install warning, `boolean@3.2.0` deprecated, comes from `onnxruntime-node`'s proxy helper and is harmless.
