# 0021. Walking voice notes and a phone-sized composer

- Date: 2026-12-07
- Status: Accepted
- Deciders: Luka (4 interactive answers), Claude Code

## Context

Luka brainstorms by walking with AirPods: start recording, lock the phone, talk for 5+ minutes, then unlock, put the transcript into a prompt and send it. With phone access working (ADR 0020), two problems showed on the iPhone:

1. The composer bar was crowded: "Antigravity A1", the model, the thinking level and the context ring did not fit, so the model read "G…" and the thinking label ran into the ring.
2. Voice stopped at 5 minutes, lived only in memory (a failed upload lost it), and iOS stops a web app's microphone when the phone locks. A home-screen web app is still a web page, so no web code can keep recording while locked; only a native app with the background audio mode can.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Locked phone | **Pocket mode now, a small iPhone app next.** Pocket mode keeps the screen awake (Screen Wake Lock) but black, swallows every touch, and only lets you back in by holding a ring for 1.5 s. If the phone is locked anyway, the hub says when iOS cut the mic and keeps everything recorded up to then. The iPhone app (WKWebView around the hub + a native recorder with `UIBackgroundModes: audio`) is a separate task. |
| 2 | Apple signing | **Free Apple ID** for the iPhone app: it must be reinstalled from Xcode every 7 days. |
| 3 | Phone bar | **One chip, details in the sheet.** Below `sm`, the composer shows one chip (agent icon, health dot, "model · thinking", e.g. "Gemini 4 Hydrogen · XHigh"); tapping it opens the agent sheet, which now starts with the model and thinking pickers. The A1 badge sits on the Antigravity row. Desktop is unchanged. |
| 4 | Extras | **Never lose a recording, talk up to 30 minutes, Tidy-up button.** Not now: voice inbox. |

## How

- **Never lose:** each MediaRecorder chunk (1 s) is written to IndexedDB (`luka-hub-voice`) as it arrives; the recording is deleted only after its text reaches the composer. Failed or interrupted recordings appear as a badge on the mic with **Transcribe** and **Delete**.
- **30 minutes:** the recording is decoded at 16 kHz once and split into pieces of at most 4 minutes (under the server's 12 MB limit), each cut in the quietest 0.25 s of its last 20 s, transcribed in order with an `n/total` progress pill, and joined. No server change.
- **Tidy-up:** voice notes of 25+ words get a bar above the composer. **Tidy up** calls `POST /api/voice/tidy`, which runs the btw fast model (Claude Haiku low, or Antigravity's fastest level) in ask mode as a side question, with a prompt that keeps every idea and adds none. The tidied text replaces the raw text in the composer; **Use original** switches back. Nothing is sent to an agent until Luka presses Send.

## Consequences

- iOS 18.4+ is needed for the wake lock in a home-screen app; without it, Pocket mode warns to set Auto-Lock to Never.
- Pocket mode uses battery for the (black) screen and the mic; 30 minutes is a few percent on a recent iPhone.
- The iPhone app is built: ADR 0022, `docs/iphone-app.md`.
- Talk-back (a two-way voice conversation) is planned in `docs/ideas/2026-12-07-walking-voice-and-talk-back.md`.
