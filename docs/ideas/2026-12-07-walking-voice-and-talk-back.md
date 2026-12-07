# Walking voice notes and talk-back (ideas)

- Date: 2026-12-07
- Author: Claude Code (from Luka's request; decisions in ADR 0021)

Luka's way of brainstorming: AirPods in, phone in the pocket, talk for 5 to 30 minutes, then send it to a session. Later, he'd like the hub to talk back, the way Grok's voice mode does.

## Now (ADR 0021)

Pocket mode, never-lose recordings, 30-minute talks, Tidy-up. Works from the home-screen web app, without truly locking the phone.

## Next: the iPhone app (truly locked)

> Built: `apps/ios`, see ADR 0022 and `docs/iphone-app.md`.

- A small SwiftUI app: `WKWebView` showing `https://<mac>.ts.net` (same hub, same login through Tailscale), plus a native recorder (`AVAudioRecorder`, `AVAudioSession` `.playAndRecord` with AirPods/Bluetooth input, `UIBackgroundModes: audio`), so recording continues when locked.
- The hub page asks for the native recorder when it exists (`window.webkit.messageHandlers.lukaVoice`), and falls back to the web recorder otherwise. The recorded file goes through the same pieces → `/api/transcribe` → composer flow.
- Lock-screen **Live Activity** with the timer and a Stop button (App Intent), so you can stop without unlocking.
- Free Apple ID: reinstall from Xcode every 7 days (ADR 0021). A paid account would remove that.

## Later: talk-back conversation

- **Turn-taking:** voice activity detection on the phone; a 1.5 s pause or an AirPods stem press ends your turn.
- **Hearing:** whisper.cpp on the Mac, streamed in short pieces so replies start fast.
- **Thinking:** the thread's agent (or a fast model for quick back-and-forth), answering in short spoken sentences.
- **Speaking:** a local TTS on the Mac (macOS voices, or Piper/Kokoro for a nicer voice), streamed as audio to the phone; nothing leaves your devices.
- **Modes:** "just listen" (today's behaviour: no replies), "nudge" (short follow-up questions only, to draw more ideas out of you), and "conversation" (full back-and-forth).
- **Voice commands:** "send it to Rhythm", "new thread", "tidy and send", "read me the last answer".
- **End of walk:** an automatic summary card (decisions, open questions, next steps) that you approve before it goes to a session or the brain.

## Smaller improvements worth trying

- Voice inbox: record now, pick the session later (not chosen yet).
- Bookmarks while talking: say "mark" to flag a moment, shown as a heading in the transcript.
- Auto-tidy for notes over 2 minutes, with the raw text one tap away.
- A short audio cue in the AirPods when recording starts, every 5 minutes, and when it stops.
