# Voice input (local whisper.cpp)

Decision: ADR 0007. The mic button sits next to Send in every hub chat.

- **Use:** tap the mic (or press ⌘⇧Space / Ctrl⇧Space while the hub is focused), speak, then tap again. The text lands in the composer and nothing is sent until you press Send. Recordings stop on their own after 30 minutes and are transcribed in pieces of up to 4 minutes (ADR 0021).
- **Walking with the phone (ADR 0021):** after starting, tap **Pocket**: the screen goes black, stays awake and ignores touches; hold the ring for 1.5 s to come back. Don't lock the phone: iOS stops a web app's microphone when it locks (the hub then tells you where it was cut, and keeps everything up to there).
- **Never lose a recording:** audio is saved on the device as you talk and deleted only once its text is in the composer. A recording that failed shows as a number on the mic: tap it to **Transcribe** again or delete it.
- **Tidy up:** after a voice note of 25+ words, **Tidy up** rewrites it into a clean prompt with a fast model (`POST /api/voice/tidy`); **Use original** switches back.
- **How it works:** the browser records (webm/opus in Chrome, mp4/AAC in Safari and iOS), converts the recording to 16 kHz mono WAV and posts it to `POST /api/transcribe`. The hub starts `whisper-server` on demand, on a unix socket at `.hub/whisper.sock` (no TCP port), and unloads the model after `WHISPER_IDLE_MINUTES` (default 15) without use. Pressing the mic also calls `POST /api/transcribe/warm`, so the model loads while you talk. Audio never leaves the host.
- **Auth:** the same as every other `/api/*` route. On iPhone the microphone needs HTTPS, so open the hub through `tailscale serve` (`https://<host>.<tailnet>.ts.net`). A plain `http://` LAN address shows the mic as disabled, with the reason in its tooltip.

## Install on a new host (macOS, no Homebrew, no sudo)

```bash
python3 -m pip install --user cmake
```

```bash
git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp.git ~/.local/src/whisper.cpp
```

```bash
cd ~/.local/src/whisper.cpp && PATH="$HOME/Library/Python/3.9/bin:$PATH" cmake -B build -DCMAKE_BUILD_TYPE=Release -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF && PATH="$HOME/Library/Python/3.9/bin:$PATH" cmake --build build -j 8 --config Release --target whisper-server whisper-cli
```

```bash
cp ~/.local/src/whisper.cpp/build/bin/whisper-server ~/.local/src/whisper.cpp/build/bin/whisper-cli ~/.local/bin/
```

Download the model and check it against the SHA-256 that Hugging Face lists for `ggml-medium.en.bin` (`cc37e934…da4356`, 1,533,774,781 bytes):

```bash
mkdir -p ~/.local/share/whisper && curl -L --fail -o ~/.local/share/whisper/ggml-medium.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.en.bin
```

```bash
echo "cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356  $HOME/.local/share/whisper/ggml-medium.en.bin" | shasum -a 256 -c -
```

Then `npm run verify:host` should print `[PASS] voice`.

## Settings (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `HUB_VOICE` | `true` | `false` hides voice (status reports unavailable) |
| `WHISPER_SERVER_BIN` | `whisper-server` (on `PATH`) | whisper.cpp server binary |
| `WHISPER_MODEL` | `~/.local/share/whisper/ggml-medium.en.bin` | model file; `small.en` is faster, `large-v3-turbo` handles other languages |
| `WHISPER_LANGUAGE` | `en` | `auto` to detect (needs a multilingual model) |
| `WHISPER_PROMPT` | built-in vocabulary hint | empty turns it off |
| `WHISPER_IDLE_MINUTES` | `15` | `0` keeps the model loaded |

## Measured on this MacBook (Apple silicon, 16 GB, medium.en, Metal)

- Model load: ~1.3 s (`/api/transcribe/warm`).
- A 4.7 s spoken sentence recorded as AAC: transcribed word for word, ~2 s from Stop to text in the composer.
