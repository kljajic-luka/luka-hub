# ADR 0029: Deterministic QA Harness, Calm Inbox, and Native Craft

- **Date:** 2026-12-08
- **Status:** Accepted
- **Scope:** Core (`packages/core`), Server (`apps/server`), Web UI (`apps/web`), Native macOS (`apps/mac`), Native iOS (`apps/ios`), QA/Ops (`ops/`)

## Context

After ADR 0028 shipped auto-runs, merge train repair turns, and one-tap updates, an end-to-end systems audit identified systemic friction across all layers of the stack:

1. **One Brain & Kickoff:** `shouldInjectContextBundle` dropped Global Brain (Layer 1) entirely for any repo containing `AGENTS.md`, `RepoHubStore` ignored custom `role_paths` (`statePath`, `handoffPath`, `decisionsFilePath`), `router.ts` diverged from `PROFILE.md`, and Day-1 kickoff created only three sparse files.
2. **Database & Runtime Bottlenecks:** SQLite lacked `busy_timeout`, `BEGIN IMMEDIATE` write transactions, covering composite indexes, and checkpoint/observation pruning; git status spawned excessive lock-taking subprocesses; SSE completion blocked up to 12 seconds awaiting LLM summaries; and `AutoRunLedger` lacked an mtime cache and change emitter.
3. **Web UI Sprawl & Bundle Size:** Overlapping morning brief / learning / progress cards crowded threads; `--text-subtle` failed WCAG AA contrast in both dark and light modes; `App.tsx` synced drafts on every keystroke; `vite.config.ts` inverted chunks (`751 KB` eager JS); and `sw.js` cached error responses.
4. **Native Shells & QA Gaps:** macOS blocked `@MainActor` with `DispatchSemaphore` sleeps, lost TCC microphone grants on ad-hoc re-signing, and lacked a menu bar item or `UNUserNotificationCenter` bridge; iOS hid settings behind an undocumented two-finger press, lacked `NWPathMonitor` / HTTP status recovery and `lukahub://` deep linking, and could stall/drop long recordings across calls; `ops/qa/shots.mjs` ignored console/HTTP/contrast/overflow errors.

## Decisions

### 1. Context Layers, Routing, and Lesson Graduation
- Preserve **Global Brain** Layer 1 via `"global-only"` injection when a repository owns `AGENTS.md`, ordered statically (`AGENTS.md` + `PROFILE.md` + shared rules/decisions/lessons) ahead of dynamic `STATE.md` / session state for prompt cache efficiency.
- Wire `statePath`, `handoffPath`, `decisionsFilePath`, and `lessonsFilePath` directly through `RepoHubStore` and `LayeredContextStore`.
- Align `router.ts` model choices with `PROFILE.md` and live account health, make CLI capability checks retryable on failure, and bound child process trees with `killProcessTree`.
- Expand `POST /api/projects` to scaffold a Day-1 kit (`STATE.md`, enriched `AGENTS.md`, `CLAUDE.md` pointer, `CHARTER.md`, `scripts/verify.sh`, `docs/decisions/000-template.md`, `docs/LESSONS.md`, `.gitignore`) and add `learning_signals` + `graduateReviewItem` (`POST /api/review-items/:id/graduate`).

### 2. SQLite Hardening, Non-Blocking Streaming, and Auto-Run Guardrails
- Configure `node:sqlite` with `WAL`, `busy_timeout = 5000`, `synchronous = NORMAL`, `temp_store = MEMORY`, `foreign_keys = ON`, `withWriteTx` (`BEGIN IMMEDIATE`), nine covering composite indexes, `pruneRunCheckpoints`, and `pruneOldObservations`.
- Track all background/side-channel token usage (`retro`, `distill`, `btw`, `voice`, `compact`, `narrator`, `autoRun`) through `recordAgentUsage`.
- Make `GET /api/workspaces` fast with `--no-optional-locks`, 3s `gitStatusCache`, and batched `batchAheadCommits`, and make SSE completion return zero-latency deterministic summaries while enriching asynchronously.
- Expand `autoRun/guardrails.ts` protected paths (`apps/mac/`, `apps/ios/`, `ops/qa/`, `ops/launchd/`, `selfUpdate.ts`, `workspaces.ts`, `workspaceMap.ts`, `git.ts`, `index.ts`, `config.ts`, `packages/core/src/adapters/`), distinguish transient 429 vs quota cooldowns, cache `AutoRunLedger` by mtime/size with `EventEmitter`, and enforce `git fetch` error checks and optional pre-merge review.

### 3. Calm Inbox, WCAG AA Tokens, and Split Bundles
- Replace stacked cards on Home with a calm 4-filter Inbox (`All`, `Needs you`, `Reviews`, `Auto-runs`) with keyboard shortcuts (`J`/`K`/`1`/`2`), remove the duplicate empty `Global Brain` hero card and in-thread `MorningBriefCard`, rename UI copy consistently to `Projects`, and gate `Mascot Lab` behind dev/flag.
- Raise `--text-subtle` (`#9696a4` dark / `#565660` light) and light status/muted tokens to pass WCAG AA contrast, lazy-load 9 modals/drawers, debounce `sessionStorage` draft writes (`400ms`), diff-check background polling, and guard service worker caching to `2xx` basic responses.

### 4. Native macOS & iOS Craft
- **macOS (`apps/mac/Sources/main.swift`, `ops/build-mac-app.mjs`):** Replace semaphore blocking with `actor ServerSupervisor`, rotating 5 MB logs, exponential crash backoff, `NSApplication.TerminateReply.terminateLater` quit guard, `NSStatusItem` menu bar controls, `UNUserNotificationCenter` JS bridge (`lukaMac`), `lukahub://` deep-link dispatch, `WKDownloadDelegate` + crash recovery, atomic staged app installation, and Apple Development certificate selection.
- **iOS (`apps/ios/`):** Add `NWPathMonitor` auto-retry, wake `/api/health` probing, main-frame HTTP `502`/`503`/`504`/`401` interception, `lukahub://` `onOpenURL` routing, landscape support, Haptics-gated `Chime`, Day-5 banner & Day-6 local notification before 7-day signing expires, origin/frame/ID validation on `VoiceBridge` & `AppBridge`, and segmented `AVAudioRecorder` capture stitched with `AVMutableComposition` / `AVAssetExportSession`.

### 5. Deterministic Verification Harness & Layer Boundaries
- Upgrade `ops/qa/cdp.mjs` and `ops/qa/shots.mjs` to enforce non-zero failure on console errors, HTTP `>= 400` responses, horizontal overflow, and automated WCAG AA contrast ratio checks across `1440`, `390`, and `320` px in dark and light modes.
- Fix `ops/verify-host.mjs` against hardened `auth.ts`, sync `TAILSCALE_ALLOWED_USER` into `.env` alongside `.hub/mac-app.env` in `ops/setup-phone-access.mjs`, enforce package layer boundaries in `eslint.config.mjs`, and protect CI `main` runs from cancellation in `.github/workflows/ci.yml`.
