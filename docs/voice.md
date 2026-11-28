# Voice: dictation and read aloud

Both are optional, and both run only on the computer running Star Quest, with local models: nothing goes to a speech service, and both work without an internet connection. Home shows the mic only when dictation is set up there, and the Read tool only when read aloud is. **Settings → Voice** says which parts are set up and, for a part that isn't, the command that sets it up.

There is no fallback to the browser's own dictation or voice: their quality is uneven, and they need the internet.

## Voice input (whisper.cpp)

Home's mic (beside the clip) dictates into the box; nothing is sent until you press Send. The page's voice detector cuts what you say at each pause, and each piece goes to Star Quest's server as WAV, where whisper.cpp turns it into words. The audio goes nowhere else, and it works in any browser with a mic, Firefox included. To set it up, on that computer:

```sh
star-quest voice             # in a clone: npm start -- voice  (--yes takes the defaults)
```

On macOS it installs whisper.cpp and ffmpeg with Homebrew when you have it. Without Homebrew, or on Linux, it prints how to get them another way (build whisper.cpp from [github.com/ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp); ffmpeg from your package manager or MacPorts). Then it downloads a speech model (`ggml-base.en.bin`, about 150 MB, English; or the multilingual `ggml-small.bin`, about 500 MB) from Hugging Face into `~/.star-quest/models` after you confirm (`--yes` takes the default), checks it against the published sha256, and test-runs it. No restart: reload Home. `WHISPER_MODEL` (a ggml model file) and `WHISPER_CPP_BIN` (the whisper binary, when it isn't on `PATH`) override what it finds.

The mic needs a secure address (localhost, or the tailnet's https one), and stops after about a minute without speech, on a hidden tab, a page switch, Esc, or at 5 minutes. While Read aloud speaks, what the mic hears is dropped (it would be Vega's own voice), and pressing the mic stops the voice and listens at once.

## Read aloud (Kokoro)

Home's Read tool (key R) reads Vega's new lines aloud with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), an open-weight voice model (82M parameters, Apache 2.0) that sounds like a person reading rather than a system voice. Each piece of a line is said by Star Quest's server and played in the page, the next made while one plays; on an Apple Silicon Mac the first sound comes in well under a second. Nothing goes to any other service. To set it up, on that computer:

```sh
star-quest voice --read      # in a clone: npm start -- voice --read   (without --read: the mic's whisper.cpp too)
```

It downloads Kokoro-82M's ONNX weights (full precision, about 330 MB and the faster on Apple Silicon; or 8-bit, about 90 MB) from Hugging Face, at a fixed revision, into `~/.star-quest/models/kokoro` after you confirm (`--yes` takes the default), checks each file against the published size and sha256, and test-runs it. No restart: reload Home. Kokoro runs in a child process of the server, loaded when a page opens and let go after 10 minutes with nothing to say (it holds about 1 GB while loaded).

**Settings → Voice** picks Kokoro's voice (Heart, the default, Bella, Michael, Emma…) with Play sample, and the speed, remembered per browser. A piece of a line the server can't give is skipped; if two in a row fail, Read gives up on that line, says why on the tool, and stays on for the next one. A browser plays sound only after a tap: after a reload Read says Resume until you tap or press a key.

## Other devices

A phone or laptop opening Star Quest over Tailscale (`star-quest remote`, [remote-access.md](remote-access.md)) gets both when the computer running Star Quest has them: the mic records in that device's page and sends the audio to the server, and Read plays the server's voice in that page. Nothing on the device needs its own speech support.

Kokoro comes in through the `kokoro-js` package, which brings `@huggingface/transformers`, `onnxruntime-node` and `sharp`. Their install scripts are not needed: see [testing.md](testing.md#install-scripts-and-npm-audit).
