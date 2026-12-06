# State

Updated: 2026-12-06T16:55:00.000Z

## Done
- Initial draft scaffold of `luka-ai-hub` monorepo (`packages/core`, `apps/server`, `apps/web`)
- Completed kickoff architecture interview and locked in v1 design decisions in `docs/adr/0003-hub-v1-design-decisions.md`
- Phase 1: Upgraded `apps/server` to Hono + Node 22 built-in `node:sqlite`, `Tailscale-User-Login` + `HUB_TOKEN` auth middleware, and personal workspace registry + allowlist
- Locked in multi-device UX/UI architecture (Monochrome Studio, Adaptive 3-Zone Shell, Agent Fuel Bar, Company Hub) in `docs/adr/0004-ux-ui-design.md`
- Phase 2: Two-layer `LayeredContextStore` + Global Brain seeding, workspace-scoped `/api/context` endpoints, direct/agent-assisted `POST /api/context/capture`
- Locked in review amendments in `docs/adr/0005-review-amendments-telemetry-worktrees-brain-sync.md` and Phase 4 UI blueprint in `docs/ui-spec.md`
- Phase 3: Workspace- and mode-aware Claude/Antigravity adapters, worktree git endpoints (never auto-push), multi-persona Grok bridge, honest usage telemetry, personal tools monitor
- Phase 4: Mobile-first PWA (Monochrome Studio, adaptive 3-zone shell, agent status bar, handoff, Grok pending card, review chains, command palette, diff drawer)
- Phase 5 (prep): WSL2/systemd/launchd units, deployment guide, `npm run verify:host`
- Review fixes (2026-12-06, Claude Code), all 67 tests + typecheck + lint + build green:
  - Auth: wildcard CORS removed; Host allowlist (loopback, `*.ts.net`, `HUB_ALLOWED_HOSTS`) blocks DNS rebinding; cross-site `Origin` / `Sec-Fetch-Site` refused; open mode only for direct loopback clients without proxy headers
  - Edit mode always runs in the thread worktree (400 without a thread, 409 on a repo without commits; brain and stub agents forced to ask), also for `/api/handoff` and `/api/plan`
  - Claude's final `result` text now wins over first-step narration (`finalTurnText`), in adapters, server persistence and PWA
  - Claude refuses to spawn unless `CLAUDE_CONFIG_DIR` is set and is not `~/.claude`; reason shown in the agent status bar
  - Agent guards on both CLIs: `git push` blocked via `pushInsteadOf`, `gh` logged out, GH/Cloudflare tokens stripped, `--disallowedTools` for push/gh/wrangler, commits forced to the personal identity; edit mode refused without one
  - `agy` flags probed from `agy --help`; refuses if `-p`/`--mode`/modes are missing; no guessed model name (`AGY_MODEL` empty by default)
  - Agent runs are server-side (`RunManager`): survive iPhone lock / disconnect, SSE replay via `/api/runs/:id/stream?after=N`, heartbeats, PWA auto-reconnect and re-attach on thread load, Stop cancels via `/api/runs/:id/cancel`
  - `.env.example`, README and `verify:host` (Claude config isolation check) updated
- PWA redesign "Quiet Studio" (2026-12-06, Claude Code side session), typecheck + lint + 67 tests + build green, verified at 390×844, 820×1180 and 1440×900 in dark and light:
  - Monochrome tokens + one iris accent (focus, selection, Edit mode only); status colour only on dots; agent monograms replace agent colours; tonal surfaces instead of borders
  - Markdown rendering for assistant messages and STATE.md (`react-markdown` + `remark-gfm`, code blocks with copy, no raw HTML)
  - Progressive disclosure: one agent chip in the composer (popover holds status, `unavailableReason`, handoff, personas, context, host tools); message actions = Copy · Hand off · ⋯; inspector collapsed by default on desktop; access token under Status → details
  - Composer is a single card; iPhone top bar is 4 icons + title (opens ⌘K); sheets/drawers animate (reduced-motion aware); palette has keyboard navigation
  - Fixed: double safe-area padding, "20793d ago" for epoch timestamps; new app icon + apple-touch/192/512 PNGs; pre-paint theme script; vendor chunks split (`vite.config.ts`)
  - `docs/ui-spec.md` §1 rewritten (supersedes the agent accent colours)
- Antigravity live on this Mac (2026-12-06): `agy` 1.5.25 installed from Google's official installer (checksum-verified) into `~/.local/bin`, signed in with Luka's primary Google account; the hub answers through it end to end
  - Verified: `--mode plan` (hub Ask) is read-only headless (file writes and shell commands auto-denied); `--mode accept-edits` (hub Edit) writes files but cannot run shell commands headless
  - Adapter now puts `-p <prompt>` last (Go-style flag parsing) and parses agy's real output (`event: init/step_update/result`, `--output-format json` result); non-SUCCESS status becomes an error and `denied_actions` are shown as a note; 69 tests green
- Brainstorm (2026-12-06, Claude Code side session): desktop app, voice input and remote runs, in `docs/ideas/2026-12-06-desktop-voice-remote.md`. Research only, nothing built. Findings: neither agy's nor Claude's dictation is exposed to other apps (`agy mic-serve` forwards a mic to another agy, not text); `agy --remote-agent` has no print mode or API; Claude `--cloud` works on Pro but returns work by pushing a branch
- MVP decisions (2026-12-06, Luka, interactive): ADR `docs/adr/0007-mvp-voice-desktop-push-policy.md`. Voice first; Safari "Add to Dock" on the Mac; this MacBook now, Mac Mini later; iPhone through `tailscale serve`; cloud agents may push only their own `claude/*` / `agy/*` branches, with `main` protected by GitHub rulesets (local hub agents still never push); English only, `medium.en`, transcript fills the composer (no auto-send), tap to start/stop
- Voice input MVP built (2026-12-06, Claude Code side session), typecheck + lint + 80 tests + build green:
  - whisper.cpp v1.9.6 built from source with Metal into `~/.local/bin` (cmake from PyPI, no Homebrew/sudo); `ggml-medium.en.bin` in `~/.local/share/whisper`, SHA-256 verified
  - Server: `apps/server/src/transcribe.ts` starts `whisper-server` on demand on a unix socket in `.hub/`, unloads after 15 idle minutes, kills it on exit; routes `GET /api/transcribe/status`, `POST /api/transcribe/warm`, `POST /api/transcribe` (WAV only, 12 MB limit, normal auth); config `HUB_VOICE`, `WHISPER_*`
  - PWA: `components/VoiceButton.tsx` (mic next to Send, ⌘⇧Space, timer + pulsing dot while recording, disabled with the reason when not HTTPS or not configured), `utils/audio.ts` (browser converts the recording to 16 kHz mono WAV)
  - Verified in the browser on a second hub instance (port 3002): the real button path transcribed a 4.7 s AAC clip word for word in ~2 s; model warm-up ~1.3 s; whisper child and socket gone after stop. `verify:host` reports voice; setup in `docs/voice-input.md`
- Full-access policy (2026-12-06, Luka's decision): `HUB_ALWAYS_EDIT` (default on) runs every turn in Edit with all permissions auto-approved (Claude `bypassPermissions`, agy `--dangerously-skip-permissions`); Ask requests are upgraded, threadless repo requests get a "Quick task" thread + worktree, the Global Brain is edited in place, new threads default to edit, and the PWA shows "Full access" instead of the Ask/Edit toggle. Kept: worktree isolation for repos, personal git identity, push/gh/Cloudflare blocks. 70 tests green
- Usage bars + model/thinking pickers (ADR 0008), 92 tests + typecheck + lint + build green, checked in the browser on 3001 (desktop and 375 px):
  - Composer strip shows the selected account's 5-hour and weekly bars; tap it for all accounts and groups; agent menu shows mini bars per account
  - Antigravity: live from `agy usage --json` (free), per quota group (Gemini / Claude & GPT) following the picked model
  - Claude: from the `rate_limit_event` Claude Code emits on every run (saved in `.hub/claude-usage.json`); "Check now" runs one tiny Haiku turn. First reading: 71% of 5h, 64% of week
  - Model + Thinking chips for Claude and Antigravity (not Grok Bot); picks saved on the hub in `.hub/agent-models.json` and passed as `--model` / `--effort` on every turn
- Brainstorm "one brain, Rhythm first" decided (8 answers) in `docs/ideas/2026-12-06-one-brain-rhythm.md`, with the next-session plan and kickoff prompt; AGENTS.md rule 5 added: brainstorming = interactive questions with a recommended option

## In flight
- Nothing running. Review fixes, the PWA redesign, voice input and the usage bars/pickers are uncommitted in the working tree.
- iPhone voice: waiting for Luka to install Tailscale on this Mac and sign in (Mac + iPhone), then `tailscale serve --bg http://127.0.0.1:3001` and `TAILSCALE_ALLOWED_USER` in the hub's env

## Next
- **Start here:** follow "Plan for the next session" in `docs/ideas/2026-12-06-one-brain-rhythm.md` (1 commit with Luka's OK, 2 Dock app + register Rhythm, 3 decision records with supersede, 4 Distill/approve + lessons, 5 Outputs cards/panel). Desktop decision changed: Dock app started by hand, no launchd on the MacBook
- This Mac: personal Claude Pro login in `~/.claude-personal` is done and verified end to end (hub replied via Claude). Start the hub with the `hub` config in `.claude/launch.json` (sets the personal env inline; the work NebGuard hook blocks agents from writing `.env`). `~/projects` does not exist yet, so no repos are discovered
- Smoke test in the browser: ask + edit on a scratch repo, lock-screen reconnect on iPhone over Tailscale
- Mac Mini setup (launchd unit, `tailscale serve`, `npm run verify:host`)
- Knowledge-base follow-ups from the review: auto-capture of decisions into the brain, structured handoff briefs
- Visually check the redesigned diff drawer and Edit mode once a repo workspace is registered (only Global Brain exists here, so both were untested in the browser)
- Commit the review fixes and the redesign once tested
- Restart the hub on 3001 (the running instance predates voice) and try the mic in Safari; then Safari → File → Add to Dock
- After the iPhone works: Mac Mini; `agy acp` adapter; Claude cloud runs (persisted runs, `ls-remote` tracking, fetch into DiffDrawer) once GitHub rulesets protect `main` (ADR 0007)
- Before the Mini move: `ops/macos/com.luka.ai-hub.plist` points at `~/projects/luka-ai-hub` and sets only `NODE_ENV`/`PATH`; `CLAUDE_CONFIG_DIR` and `PERSONAL_GIT_*` must come from `.env` or the plist

## Open questions
- Usage bars: should Claude's reading also update from Luka's own interactive `claude` sessions? That needs a status-line script in `~/.claude-personal/settings.json` that writes `rate_limits` to a file the hub reads (not done; Claude-in-hub runs and Check now cover it today)
- Antigravity accounts: agy holds one Google login (macOS Keychain, no profile option). Recommendation given: one account for the hub, no automatic switching on limits (AGENTS.md rule, suspension risk); manual `/logout` + sign-in if ever needed. Luka to decide what to do with the other two subscriptions
- The 11 design questions from the 2026-12-06 review (brain layout, handoff brief format, Grok webhook vs copy-paste, multi-account Antigravity policy, etc.) are still unanswered
- Whether to connect an actual Grok Bot routine webhook URL later (copy-paste bridge works today; webhook slots are wired)
- Still open from the desktop/voice/remote brainstorm: menu-bar wrapper after a week with the Dock app; Web Push on iPhone; approve-on-phone via ACP vs full access forever; Remote Control daemons on the Mini; which repos the Claude GitHub App may see
