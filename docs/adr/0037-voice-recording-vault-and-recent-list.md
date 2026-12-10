# ADR 0037 — Hub voice recording vault and Recent recordings

- Date: 2026-12-09
- Status: Accepted
- Deciders: Luka (2 interactive answers), Antigravity

## Context

Previously (ADR 0007, ADR 0021), recordings lived only in the recording device's IndexedDB (`luka-hub-voice`) and were deleted as soon as transcription reached the composer or when the silence check rejected a clip. Composer drafts lived only in `sessionStorage`, and stale-build auto-reload did not guard against an active recording. Losing a 5-minute walk note could happen if the recording was judged quiet, if the transcript went into a background composer before quitting the Mac app, or if a reload fired mid-session.

## Decisions

1. **Save every recording and transcript in `.hub/voice/` and show a Recent recordings list.** When recording stops, the raw audio is uploaded to the hub first—before decoding, silence checks, or whisper inference—and the finished (or partial) transcript is saved alongside it as `<id>.<ext>` and `<id>.json`. The composer shows a **Recent recordings** popover on the mic control across all devices so Luka can insert, copy, play, re-transcribe (bypassing the silence gate), or delete any recording. IndexedDB remains the offline/crash buffer until the hub confirms receipt.
2. **Keep saved recordings for 7 days, then delete automatically.** `VoiceRecordingStore` prunes recordings (both metadata and audio) and orphaned files older than 7 days on startup, hourly, and during list/create operations.

## Consequences

- Recordings survive silence checks, decode errors, whisper timeouts, device switches (iPhone → Mac), and app restarts.
- `useReloadOnNewBuild` (`canAutoReloadRef`) also waits while voice recording or transcription is active, and `composerDrafts` persists in `localStorage`.
- `.hub/` is gitignored, so all audio and transcripts stay private on the hub host.
