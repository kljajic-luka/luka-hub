# 0007: MVP direction: voice input, Dock app, sandbox-branch push policy

Date: 2026-12-06
Author: Claude Code (decisions made by Luka in an interactive session)
Status: Accepted

## Context

The brainstorm in `docs/ideas/2026-12-06-desktop-voice-remote.md` covered three questions: how the hub should feel like a Mac app, how to get voice input into every hub chat, and how to use Claude Code and Antigravity remotely. Luka picked a direction for each so a usable MVP can be built.

## Decision

**MVP scope:** the voice button is the first feature. Claude cloud runs and the `agy acp` adapter come later.

**Voice input**
- A tap-to-start/stop mic button in the composer of every hub chat, with a keyboard shortcut (⌘⇧Space) while the hub is focused.
- Audio is recorded in the browser, converted there to 16 kHz mono WAV, and sent to `POST /api/transcribe`. The hub forwards it to a local `whisper.cpp` server (Metal) that the hub starts on demand and binds to loopback.
- English only, model `ggml-medium.en` (1.5 GB, checksum-verified), swappable through `WHISPER_MODEL`.
- The transcript fills the composer. Luka reviews and presses Send; nothing is sent automatically.
- `whisper.cpp` is built from a pinned release tag into `~/.local` (no Homebrew, no sudo).
- Not used: the Web Speech API (unreliable in iPhone home-screen apps, sends audio to Google in Chrome). Not possible: reusing Antigravity's or Claude's own dictation, since neither is exposed outside its app (`agy mic-serve` only forwards a microphone to another `agy`).

**Desktop / devices**
- Mac: Safari "Add to Dock" on the hub URL. No native wrapper for now; revisit a Tauri menu-bar app after a week of use.
- Host: this MacBook now, the Mac Mini later.
- iPhone: in this MVP, through `tailscale serve` on this Mac (HTTPS is required for the microphone) with `TAILSCALE_ALLOWED_USER` set. Luka installs Tailscale and signs in himself.

**Push policy (amends the "agents never push" rule for cloud agents)**
- Local hub agents: unchanged. They never push (`pushInsteadOf` block, logged-out `gh`, stripped tokens, personal identity).
- Cloud agents (Claude cloud sessions, Antigravity remote agents), once built: they may push **only their own branches** (`claude/*`, `agy/*`). This is enforced in GitHub, not by prompts: a ruleset on `main` (and any deploy branch) requires a PR and blocks direct and force pushes, with no bypass for apps; deploys run only from `main`; no auto-merge. The Claude GitHub App is installed on selected repositories only, and `/web-setup` (which hands the local `gh` token to the Claude account) is not used. Luka merges every PR.

## Consequences

- One new host dependency (`whisper.cpp` + a model) that `npm run verify:host` should report.
- The hub manages a child process (`whisper-server`) and must clean it up on exit.
- Cloud-run work can start once the GitHub rulesets exist on the repositories involved.
