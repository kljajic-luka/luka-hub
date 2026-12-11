# Voice input (local whisper.cpp)

Decision: ADR 0007. The mic button sits next to Send in every hub chat.

- **Use:** tap the mic (or press ⌘⇧Space / Ctrl⇧Space while the hub is focused), speak, then tap again. The text lands in the composer and nothing is sent until you press Send. Recordings stop on their own after 30 minutes and are transcribed in pieces of up to 4 minutes (ADR 0021).
- **Walking with the phone (ADR 0021):** after starting, tap **Pocket**: the screen goes black, stays awake and ignores touches; hold the ring for 1.5 s to come back. Don't lock the phone: iOS stops a web app's microphone when it locks (the hub then tells you where it was cut, and keeps everything up to there).
- **Starts instantly, keeps the words before the tap:** in a browser and the Mac app the mic opens as soon as the pointer reaches the button (once the mic has been allowed) and stays open for a minute after each note. Recording then starts on the tap with no wait, and the 1.5 s heard just before the tap goes in front of the transcript. That lead-in is transcribed but not part of the saved audio, so a retry from Recent recordings uses the recording alone. On iPhone the app opens its audio session when your finger lands on the mic, starts recording before the start chime, and keeps the session open for a minute after each note. The cost of that minute: the mic indicator stays on, AirPods play in call quality, and music stays paused (`apps/web/src/utils/warmMic.ts`, `VoiceRecorder.prepare`).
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
| `WHISPER_MODEL` | `~/.local/share/whisper/ggml-medium.en.bin` | model file; `small.en` is faster, `large-v3-turbo` is faster but dropped words on long notes (below) |
| `WHISPER_LANGUAGE` | `en` | `auto` to detect (needs a multilingual model) |
| `WHISPER_PROMPT` | built-in vocabulary hint | empty turns it off |
| `WHISPER_IDLE_MINUTES` | `15` | `0` keeps the model loaded |

## Measured on this MacBook (Apple silicon, 16 GB, medium.en, Metal)

- Model load: ~1.3 s (`/api/transcribe/warm`).
- A 4.7 s spoken sentence recorded as AAC: transcribed word for word, ~2 s from Stop to text in the composer.

## medium.en vs large-v3-turbo on Luka's own notes (2026-12-11)

17 notes saved in the hub (about 12 minutes, 2 s to 3.8 min each, 16 from the browser or Mac app and 1 from the iPhone app), the same vocabulary hint, `whisper-cli` with Metal:

- **Speed:** turbo needed 23.7 s of compute, medium.en 38.9 s (39% less). On a 23 s note that is about 1.4 s against 2.0 s once the model is loaded.
- **Short notes:** about the same; each model fixed a few of the other's slips (turbo heard "you'll be able to merge it" where medium.en wrote "bolt and bridget").
- **Long notes:** turbo dropped about 75 words at the end of a 3.5-minute note and wrote "there's any more" twice instead. With `-mc 0` that loop went away, but it dropped about 25 words from the 3.8-minute note.
- **Kept:** medium.en stays the default, because losing words is worse than waiting 0.6 s. The hint now names Mali Ritam and TestFlight, which medium.en misheard ("Molly rhythm") on a test clip and gets right with the hint. Next to try: NVIDIA Parakeet TDT v3, on the same 17 notes.
