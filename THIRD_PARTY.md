# Third-party notices

Star Quest is MIT-licensed ([LICENSE](LICENSE)). It contains code ported or copied from the projects below, under their own licenses, and it relies on others it does not bundle.

## Code in this repository

### Python's difflib (PSF License)

`server/money/difflib.js` is a port to JavaScript of two pieces of CPython's `Lib/difflib.py`: `SequenceMatcher.ratio()` and `get_close_matches()`. Changes from the original: only those two functions and what they need are ported; there is no junk function, and autojunk is left out (it only matters for sequences of 200 or more items, and every string matched here is a name).

Copyright (c) 2001-2024 Python Software Foundation; All Rights Reserved.

```
PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2
--------------------------------------------

1. This LICENSE AGREEMENT is between the Python Software Foundation
("PSF"), and the Individual or Organization ("Licensee") accessing and
otherwise using this software ("Python") in source or binary form and
its associated documentation.

2. Subject to the terms and conditions of this License Agreement, PSF hereby
grants Licensee a nonexclusive, royalty-free, world-wide license to reproduce,
analyze, test, perform and/or display publicly, prepare derivative works,
distribute, and otherwise use Python alone or in any derivative version,
provided, however, that PSF's License Agreement and PSF's notice of copyright,
i.e., "Copyright (c) 2001-2024 Python Software Foundation; All Rights Reserved"
are retained in Python alone or in any derivative version prepared by Licensee.

3. In the event Licensee prepares a derivative work that is based on
or incorporates Python or any part thereof, and wants to make
the derivative work available to others as provided herein, then
Licensee hereby agrees to include in any such work a brief summary of
the changes made to Python.

4. PSF is making Python available to Licensee on an "AS IS"
basis.  PSF MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR
IMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, PSF MAKES NO AND
DISCLAIMS ANY REPRESENTATION OR WARRANTY OF MERCHANTABILITY OR FITNESS
FOR ANY PARTICULAR PURPOSE OR THAT THE USE OF PYTHON WILL NOT
INFRINGE ANY THIRD PARTY RIGHTS.

5. PSF SHALL NOT BE LIABLE TO LICENSEE OR ANY OTHER USERS OF PYTHON
FOR ANY INCIDENTAL, SPECIAL, OR CONSEQUENTIAL DAMAGES OR LOSS AS
A RESULT OF MODIFYING, DISTRIBUTING, OR OTHERWISE USING PYTHON,
OR ANY DERIVATIVE THEREOF, EVEN IF ADVISED OF THE POSSIBILITY THEREOF.

6. This License Agreement will automatically terminate upon a material
breach of its terms and conditions.

7. Nothing in this License Agreement shall be deemed to create any
relationship of agency, partnership, or joint venture between PSF and
Licensee.  This License Agreement does not grant permission to use PSF
trademarks or trade name in a trademark sense to endorse or promote
products or services of Licensee, or any third party.

8. By copying, installing or otherwise using Python, Licensee
agrees to be bound by the terms and conditions of this License
Agreement.
```

### Finnamon (MIT)

The money store is built on [Finnamon](https://github.com/bill10/finnamon). Copied byte for byte: its schema migrations `server/money/migrations/001`–`015` (from Finnamon v0.58.0.0) and its detectors in `server/money/detectors/` (from v0.58.0.1); checksums in `server/money/finnamon-migrations.sha256` and `finnamon-detectors.sha256`. Ported from Python, with SQL kept verbatim where noted in each file: the store runner, the Plaid sync and link, file imports, net worth, budgets, alerts and detection (`server/money/*.js`).

```
MIT License

Copyright (c) 2025-2026 the Finnamon copyright holder (https://github.com/bill10/finnamon/blob/main/LICENSE)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Agent 007 (MIT)

Star Quest grew out of [Agent 007](https://github.com/bill10/agent-007): much of its server (the agent terminals, the job board, worktrees, remote access, the safety model) is ported from Agent 007's, as [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#what-was-ported-from-where) lists.

```
MIT License

Copyright (c) 2026 Agent 007 Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Not bundled

- **Fonts.** Anybody, Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono are loaded by the pages from Google Fonts (SIL Open Font License 1.1). No font files are in this repository.
- **npm dependencies** are installed by `npm install` under their own licenses and are not in this repository: Express, ws, node-pty and `@xterm/headless` (MIT), kokoro-js (Apache-2.0), `@ricky0123/vad-web` (ISC, with the Silero VAD model, MIT) and onnxruntime-web (MIT), among others. The server serves a few of their files (the voice detector and its ONNX runtime) to the pages from `node_modules`.
- **sharp and libvips** (sharp: Apache-2.0; its prebuilt libvips binaries: LGPL-3.0-or-later) come in only as a dependency of `@huggingface/transformers`, which kokoro-js uses for Read aloud. npm installs them as separate packages; Star Quest does not bundle, modify or call them.
- **Models** are downloaded only when you ask (`npm start -- voice`), from Hugging Face: Kokoro-82M (Apache-2.0) and whisper.cpp's ggml models (MIT). whisper.cpp (MIT) and ffmpeg are installed separately.
- **Claude Code**, **gh**, **git** and **Tailscale** are separate programs Star Quest runs; their own terms apply.
