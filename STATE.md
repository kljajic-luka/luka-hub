# State

Updated: 2026-12-07T16:10:00.000Z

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
- Review fixes (2026-12-06, Claude Code) + PWA redesign "Quiet Studio" + Antigravity live (`agy` 1.5.25) + Voice input MVP (`whisper.cpp` `medium.en` Metal) + Full-access policy (`HUB_ALWAYS_EDIT`) + Usage bars & model/thinking pickers (ADR 0008)
- **Step 1 (Commit plan):** Committed the 6 `HUB_WORKSPACE_ROOTS` files locally on `main` (`57daf62`, never pushed)
- **Step 2 (Dock app & Rhythm workspace):**
  - Documented manual start/stop & Safari **File → Add to Dock…** flow in `README.md`; added `HUB_WORKSPACE_ROOTS="$HOME/Desktop/MaliRitam"` to `.claude/launch.json`
  - Recorded `docs/adr/0009-one-brain-decisions-distill-outputs.md`
  - Registered `/Users/luka/Desktop/MaliRitam` as workspace `Rhythm` (`rhythm`) and smoke-tested Ask + Edit (isolated worktree) + DiffDrawer on `http://127.0.0.1:3001`, then cleaned up the smoke worktree/branch so `MaliRitam` stays clean
- **Step 3 (Decision records with supersede history & lessons):**
  - Added YAML-frontmatter Markdown `decisions/` and `lessons/` stores (`packages/core/src/store/frontmatter.ts`, `repoHubStore.ts`, `layeredContextStore.ts`), auto-superseding prior current decisions on the same topic and linking `supersedes`/`supersededBy` bidirectionally
  - Updated `LayeredContextStore.buildContextBundleWithMeta` to inject **only `current` decisions** (plus lessons), excluding superseded decisions
  - Migrated ADRs 0001–0008 and the 2026-12-06 brainstorm decisions into `~/luka-brain/decisions/` via `ops/migrate-adrs-to-decisions.mjs` (15 records: 11 current, 4 superseded)
  - Added `/api/decisions`, `/api/decisions/history`, `/api/lessons` and Web UI (`DecisionHistoryModal`, Inspector Brain Decisions/Lessons sections)
- **Step 4 (Distill/approve & after-turn lesson proposals):**
  - Added `review_items` SQLite queue (`db.ts`) and `apps/server/src/distill.ts` (`distillThread`, `approveReviewItem`, `extractHubLessons`, `buildTurnAugmentation`)
  - Chat & SSE stream runs parse and strip trailing ```` ```hub-lessons ... ``` ```` blocks into the pending review queue with zero extra CLI/quota calls
  - Added `/api/review-items`, `/api/threads/:id/distill`, `/api/review-items/:id/approve`, `/api/review-items/:id/drop`, header **Distill** button, and `DistillReviewSheet`
- **Step 5 (Output cards & Outputs panel):**
  - Added `run_outputs` SQLite table and `apps/server/src/outputs.ts` (`.hub/runs/<id>/outputs/`, iOS `xcrun simctl` prompt hints for Rhythm, symlink-safe indexing, `GET /api/outputs`, `GET /api/outputs/:id/content` with `sandbox allow-scripts` CSP for HTML/SVG, `DELETE /api/outputs/:id`)
  - Added `OutputCard`, `OutputPreviewModal`, inline thread Output cards (`MessageList`), and Inspector **Outputs** tab with kind filters
- **Header Usage Pill & Universal Interactive Question Cards (`hub-questions`):**
  - Moved the usage bar out of the composer area into a compact top-header pill (`UsageHeaderPill`: mini `5h` & `W` bars + %, click for full multi-account popover & refresh)
  - Added universal `hub-questions` prompt guidance (real agents + Grok packed prompts), extraction/stripping (`extractHubQuestions` across `/api/chat`, `/api/chat/stream`, and `/api/agents/grok/reply`), `POST /api/messages/:id/answers`, and clickable `InteractiveQuestionCard` (recommended option sorted first with badge + reason, "Select recommended", custom "Other" input, multi-select support, and compact Answered state)
- **AI Governance IDE Session Features:**
  - **Diff stats pill & `DiffDrawer`:** Right-side header pill showing changed file count and `+N −M` lines (including untracked files via `getGitStatus`), opening `DiffDrawer` with file-by-file diffs and exact line changes; inline changed-files card also displays `+additions −deletions`
  - **Live thinking & tool stream (`ThinkingActivityPanel`):** Parses and streams `thinking` and `tool` events from Claude Code (`claudeCodeAdapter`) and Antigravity (`antigravityAdapter`), showing live thinking text and tool activity with an elapsed timer while running and collapsing cleanly afterward
  - **Persistent CLI sessions:** Persists per-thread CLI session IDs (`agentSessions` on `threads`, `--resume` for Claude Code, `--conversation` for Antigravity) with compact resumed context, stale-session auto-clear, and `POST /api/threads/:id/reset-session`
  - **Circular context-fill indicator (`ContextRing`):** SVG progress ring in the composer toolbar showing token/context-window fill and CLI session status with a reset button
- **Conventional GitHub Branch Naming & Inline Rename (`docs/adr/0011-github-conventional-branch-naming.md`):**
  - Added deterministic zero-quota intent parser (`apps/server/src/branchName.ts`) naming session worktree branches `<type>/<concise-slug>` (`feat`, `fix`, `refactor`, `docs`, `test`, `perf`, `style`, `ci`, `chore`), preserving issue keys (`fix/42-…`, `feat/rit-18-…`) while ignoring hex colors, using clean `-2`/`-3` collision suffixes only, and auto-upgrading placeholder branches (`chore/new-session`) on the first substantive prompt
  - Added `renameWorktreeBranch` + `POST /api/git/branch/rename` (`git branch -m` with strict Git/GitHub ref validation) and inline click-to-rename in `DiffDrawer`
- **Session Feedback, Streaming Reliability, Icons, Compact & Checkpoints:**
  - Extracted native Mac app icons into `apps/web/public/icons/{antigravity,claude}.png`, added `<AgentIcon />`, replaced letter monograms, removed `"Explicit selection"` subtitles, and added subtle model/effort pills in `MessageList.tsx` & `AgentStatusBar.tsx`
  - Fixed live streaming & re-attach race (`loadThreadMessages` preserving active streaming placeholder, shared synchronous `streamReducer.ts`), lifted the 40-item activity cap to a 200-item rolling window, upgraded `antigravityAdapter.ts` and `claudeCodeAdapter.ts` for live tool statuses/durations/outputs & model detection, and made `ThinkingActivityPanel` auto-expand live while running and collapse when finished
  - Added model-aware context window inference (`1M` for Gemini 4 / Antigravity & 1M Claude, `200k` for standard Claude), live `context` & debounced `git_dirty` SSE events, `POST /api/threads/:id/compact` (`apps/server/src/compact.ts`), 75% composer nudge, and collapsible **Session compacted** dividers
  - Added `run_checkpoints` persistence (`db.ts`) with startup recovery cards (`Run interrupted by server restart` + **Continue session**), clickable workspace `file://` links opening `DiffDrawer` (`Markdown.tsx`), and a follow-up prompt queue above the composer
- **Smart Capacity Switcher & Overflow Design (`docs/adr/0012-smart-capacity-switcher-and-overflow.md`):**
  - Resolved single-account Google ToS 2(d) policy & locked in the 3-path **Smart Capacity Switcher** architecture (intra-`agy` quota-pool hop, context-packed `Antigravity <-> Claude Code` handoff, and gated single paid `GEMINI_API_KEY` overflow toggle)
- **Smart Capacity Switcher & Single-Key Overflow implemented (ADR 0012, Claude Code):**
  - Core: `AntigravityAdapter` takes `getGeminiApiKey()` resolved per turn; with the callback set, the static/ambient key is never a fallback and `buildAntigravityChildEnv` scrubs `GEMINI_API_KEY`/`GOOGLE_API_KEY` while overflow is OFF
  - Server: `AccountsService` persists `{ paidGeminiOverflow }` in `.hub/overflow.json`, exposes `overflow: { configured, enabled }` on the Antigravity snapshot, `isPaidOverflowEnabled()` (never true without a key) and `setOverflow()`; `PUT /api/accounts/antigravity/overflow` (400 without `GEMINI_API_KEY`); `index.ts` gates the key on the toggle and keeps `agy usage` on the subscription login
  - Server: `POST /api/threads/:id/switch-capacity` does a `pool_hop` (same agent: saves the pick, keeps `agentSessions`) or a `cross_agent` handoff (compacts the outgoing session with the incoming agent as summarizer, clears the incoming agent's stale session so the brief is injected, moves `activeAgent`); a bad model 400s before any compaction
  - Web: `utils/capacity.ts` (trigger at <=15% 5h left or a `rate_limited`/`quota_exceeded` turn, ranked options, per-window dismissals in sessionStorage), `CapacitySwitcherBanner` above the composer, **Capacity & Overflow** section in the header usage popover with quick switches and the overflow switch, `API` badge on the header pill and Antigravity chip while overflow is ON
  - Browser-checked against live `agy` data (Gemini 95% used): banner and popover render with "Switch to Claude Opus 5.5" recommended. The switch clicks and the ON-state `API` badge were not clicked through in the browser (they would write the live `.hub/` state; no paid key on this host); server tests cover the switches
- **Verification:** `npm run typecheck`, `npm run lint`, `npm test` (22 files, 149/149 tests), and `npm run build` all green
- Restarted the hub on `http://127.0.0.1:3001` with the new build (the capacity strip shows on live data)
- **Multi-account Google switcher brainstorm (ADR 0013):** Luka overrode the single-account rule: up to three Google AI Pro accounts, one hub folder each (agy keeps its login per home folder, checked), one-click suggested switches, try-resume-else-handoff, all three usage readings side by side, Add account button, paid key overflow removed. `AGENTS.md` Rule 4, README, ADR 0003 and ADR 0012 updated to match
- **Obsidian Soot-Sprite Mascot Companion, `/btw` Side-Channel, & Tactile Feedback (`docs/adr/0010-mascot-companion-btw-and-feedback.md`):**
  - Added procedural obsidian soot-sprite (`MascotSprite`) across all 8 states (`idle`, `thinking`, `typing`, `terminal`, `searching`, `waiting`, `celebrating`, `dizzy`) with live PNG sprite-sheet drop-in support (superseded by ADR 0018: manifest routes, PNG drop-in, and `docs/mascot-prompts.md` removed)
  - Added warm plain-English live narration (`deriveMascotMood`) + perched `/btw` trigger on `ThinkingActivityPanel` and empty thread view (`MessageList`)
  - Added non-interrupting `POST /api/btw` + `MascotBtwPopover` with 3 zero-quota instant chips (`"What's it doing?"`, `"Is it stuck?"`, `"Summarize so far"`) and fast read-only side-channel model check-ins (`haiku`/`low`, no `conversationId` or DB message mutation)
  - Added `RoamingMascotDock` (`GET /api/runs/active` polling), synthesized Web Audio lo-fi sounds + `navigator.vibrate` haptics (`feedback.ts`, header & `⌘K` mute toggle), `MascotLabModal` (`⌘K` / `?lab=mascot` with local drag-and-drop PNG strip tester), and `docs/mascot-prompts.md`
- **Repo-owned loop brainstorm (ADR 0014, Claude Code):** [docs/adr/0014-repo-owned-loop-and-roadmap.md](docs/adr/0014-repo-owned-loop-and-roadmap.md). 0013 wins over the brief ("no silent pooling"); each repo owns its loop in plain files and the hub maps, reviews and measures it; per-repo kit = `docs/LESSONS.md` only; agent proposes lessons, Luka approves; private GitHub backup for hub + `~/luka-brain` (Luka pushes); full access kept; no Codex; no freeze, all features kept and improved; global brain = cross-project only. Checked: hub agents don't load NebCore skills
- **Multi-account Google switcher implemented (ADR 0013, Claude Code):**
  - Core: `AntigravityAdapter` resolves a home folder per turn (`resolveAccountHome`), `buildAntigravityChildEnv` sets `HOME` and scrubs Google keys; a refused `--conversation` resume reruns the same turn once fresh with a handoff brief (`resumeFallbackContext`, "Fresh conversation" step)
  - Server: `apps/server/src/agyAccounts.ts` (folders `.hub/agy-accounts/<n>/` mode 0700 with git/ssh/gh links and no keychain link, email from agy's log, conversation file sync between folders, Terminal sign-in script); `AccountsService` reads usage, models and default per account, saves `{ active, emails }` in `.hub/agy-accounts.json`; routes `PUT /api/accounts/antigravity/active-account` and `POST /api/accounts/antigravity/add-account`; `switch-capacity` takes `account` (`account_switch`)
  - Web: Google accounts section in the usage popover (A1/A2/A3 rows with Gemini and Claude & GPT bars, Use, Add Google account), A-badge on the header pill and Antigravity chip, strip ranks other accounts' pools by room left
  - Paid `GEMINI_API_KEY` overflow removed (config, adapter, route, UI, `.env.example`)
  - Browser-checked on a throwaway hub (port 3011, scratch `.hub`, stand-in agy usage for A2/A3): popover rows, badge, low-quota strip on A2 with "Switch to A3 · Claude Opus 5.5" recommended, click switched to A3 with toast and badge. Live `.hub/` untouched
  - `npm run typecheck`, `npm run lint`, `npm test` (22 files, 160/160), `npm run build` green
- **Source control (ADR 0015, Claude Code):** remote `github.com/kljajic-luka/luka-hub` (private, personal account); `main` changes only by PR (branch `<type>/<slug>`, Conventional Commits, squash merge); CI `verify` workflow (typecheck, lint, test, build on Node 22), PR template, Dependabot; `AGENTS.md` rules 7 (source control) and 8 (personal Claude profile). All earlier uncommitted work committed on `feat/session-tools-and-google-accounts` in six logical commits
- **ADR 0014 roadmap executed (Claude Code, 2026-12-06), all local, nothing pushed:**
  - Step 1 backup: hub already on `kljajic-luka/luka-hub` (PR #1 squash-merged, main checkout back on `main`, merged local branch deleted). `~/luka-brain` git-initialized with Luka's personal identity and `.hub/` ignored: `5a7db1e` snapshot, `346f139` cross-project only, `764d1e8` first lesson
  - Step 2 Rhythm lessons: `docs/LESSONS.md` + 2 `AGENTS.md` lines on `docs/lessons-file` (`782cce7`)
  - Steps 3-4 on `feat/repo-owned-loop`: `workspaceMap.ts` (role paths `state`/`handoff`/`decisions`/`lessons` in `workspaces.role_paths_json`, Rhythm preset, path checks, `PATCH /api/workspaces/:id`, folder-cog form in `CompanyHub`); no context-bundle prefix for repos with `AGENTS.md`; decisions/lessons views read the mapped files (file-mapped roles are read-only, 409 on writes); per-turn `hub-lessons` removed; Distill drafts up to 3 lessons `- YYYY-MM-DD: mistake → rule` into `review_items`, approve appends to the mapped lessons file in the thread's worktree (409 without one); HTML comments ignored when parsing lessons
  - `auth.ts:139` must-fix on `fix/tailscale-loopback-auth`: `Tailscale-User-Login` trusted only with a `*.ts.net` Host and a Tailscale-range last `X-Forwarded-For` hop; startup warning when `TAILSCALE_ALLOWED_USER` is set without `HUB_TOKEN`
  - Step 5 global brain (decision 11): deleted the 15 hub-only decision records (all covered by ADRs 0001-0009) and the 1970 `STATE.md`; brain `AGENTS.md`/`PROFILE.md` now say ADR 0013 "no silent pooling" and ADR 0015 push rule; `chore/brain-cross-project-only` stops seeding `STATE.md`, refreshes the starter text and removes `ops/migrate-adrs-to-decisions.mjs`
  - Hub repo registered as workspace `hub` on the live hub, so hub threads stop writing into `~/luka-brain`
  - Choices: mapped decision files stay read-only in the hub; state/handoff paths are stored but the STATE view is unchanged until the 12-20 check; `grok-ops` persona left as is
  - Checks green on every hub branch (`feat/repo-owned-loop` 23 files 175/175, `fix/tailscale-loopback-auth` 23 files 182/182, `chore/brain-cross-project-only` 22 files 160/160)

- **Pixel buddy (ADR 0016, Claude Code, PR #12 squash-merged as `11332cc`):** [docs/adr/0016-pixel-buddy-rig-ts-renderer-rive-ready.md](docs/adr/0016-pixel-buddy-rig-ts-renderer-rive-ready.md)
  - Layered 64×64 rig cut from `design/mascot/pixel-pack` with no new art (`extract-art.mjs` → `apps/web/src/mascot/rig/atlas.png` 2.9 KB + `parts.ts`)
  - Shared motion spec `apps/web/src/mascot/rig/motion.ts`: breathing squash, single/double blinks, gaze wander, enter anticipation/settle, per-state loops (typing key taps, waiting dots, celebrate burst, dizzy wobble), boop; pixel-snapped
  - Event-driven TS canvas renderer (`rig/pose.ts`, `rig/renderer.ts`, `PixelBuddyCanvas.tsx`): pauses when hidden or off-screen, 3–6 redraws/s at idle, boop draws in the same frame; reduced motion = static pose per state; crisp scaling only at whole device pixels, smooth on 1× screens
  - `MascotSprite` tiers: pixel rig → custom PNG strip → SVG (same props, optional `renderer`); adapter + 700 ms dwell in `apps/web/src/utils/mascotRig.ts`
  - Mascot Lab: renderer toggle, pixel zoom 1×/2×/4×/8×, Boop / Blink / Double blink, Look, Motion (system/full/reduced), redraws/s readout
  - Rive-ready: `build-rml.mjs` writes `design/mascot/rive/buddy/buddy.rml` from the same spec (6 layers, view model `state`/`stateChanged`/`boop`/`reducedMotion`/`gaze`); local build 34.8 KB, 0 errors; 8 stills match the TS renderer pixel for pixel. One approved `--publish` showed the Free-plan watermark, so the TS renderer ships
  - `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` green; browser-checked at 52 px in the app and 32–256 px in the Lab
- **`/btw` side questions reworked (ADR 0017, Claude Code):** fixed the Antigravity `--effort` rejection (fast model now comes from the real `agy models` catalog), side-question mode for both agents (Claude with no tools or connectors), clean error handling with Retry / ask-the-other-agent, structured instant cards, strict concise model prompt, answer-agent toggle, per-thread history store with Cancel. Verified live on both Claude and Antigravity in an isolated server on port 3055; typecheck, lint (excluding gitignored worktrees), 232 tests and build green
- **Multi-session parallelism & session context accuracy (Antigravity):**
  - Core: stopped overwriting per-step `contextUsage` with cumulative `result.usage` in `antigravityAdapter.ts` (`2M/1M` and `15.9M/1M` bug) and multi-turn `claudeCodeAdapter.ts`, added `sanitizeContextUsage` + model-first `inferContextWindow`, shared `streamWithFreshResumeRetry` (`ClaudeCodeAdapter` + `AntigravityAdapter`), and fixed `onAbort` waking/double-error
  - Server: added per-agent `agent_context_usage_json` + DB sanitization, `RunManager.tryReserveThread` (`409` on same-thread overlap while running different threads concurrently), per-repo `withRepoGitLock` for parallel Edit worktrees, `buildPriorThreadContext` continuation after aborted Turn 1 or composer agent switches, explicit SSE `end` on finished replays, and `contextBudget.injected` / `rootHasAgentsMd` telemetry
  - Web: replaced global single-stream refs in `App.tsx` with per-thread `messagesByThread`/`runsByThread`/`draftsByThread`/`errorsByThread` maps (`threadSessions.ts`), persistent background SSE streams + clean EOF handling (`api.ts`), thread-pinned question cards (`MessageList.tsx`), sidebar running indicators, in-column `RoamingMascotDock` placement, boot hydration gate, and clamped per-agent `ContextRing` (`AGENTS.md` shows `0 hub prefix injected`)
  - Checked: `npm run typecheck`, `npm run lint`, `npm test` (26 files, 241/241 tests), `npm run build`, and headless browser verification on `127.0.0.1:3011` all green
- **Living buddy & run feedback brainstorm (ADR 0018, Claude Code, 2026-12-07):** 16 answers recorded in [docs/adr/0018-living-buddy-narrator-and-run-feedback.md](docs/adr/0018-living-buddy-narrator-and-run-feedback.md); build prompt in [docs/ideas/2026-12-07-living-buddy-feedback-ux-execution-prompt.md](docs/ideas/2026-12-07-living-buddy-feedback-ux-execution-prompt.md).
- **ADR 0018 built across 3 stacked PRs (Antigravity, 2026-12-07):**
  - **PR #17 (`feat/ux-quick-wins` -> `main`)**: Copy + Edit & resend on user messages, desktop slim sidebar rail (`⌘B`, ~56 px, `localStorage`), Distill moved out of the header into Inspector/⌘K, shared Quiet Studio motion tokens, and removal of `docs/mascot-prompts.md` and the PNG sprite-strip pipeline (`MascotSprite` keeps pixel rig + SVG fallback). Verified `typecheck`, `lint`, `test` (28 files, 250/250), `build`, and dark/light `1440x900` + `390x844` browser QA.
  - **PR #18 (`feat/living-buddy-narrator` -> `feat/ux-quick-wins`)**: One floating `<LivingBuddy />` (72 px working, 52 px narrow with speech bubble above, 44 px idle), seeded idle shuffle bag + mood moments (`life.ts`, `BuddyMode`), hybrid first-person narrator (`narrator.ts` on server via `gemini-4-hydrogen` low + `utils/narrator.ts` client rules), `<WhatsHappeningCard />` (replacing `RoamingMascotDock` & `MascotBtwPopover`, keeping ADR 0017 `/btw`), simplified `ThinkingActivityPanel`, attention/done/error sounds, and Mascot Lab "Living buddy" tab. Verified `typecheck`, `lint`, `test` (31 files, 264/264), `build`, real Antigravity multi-step run (`81` SSE events, `2` Flash narrations), and browser QA.
  - **PR #19 (`feat/run-feedback` -> `feat/living-buddy-narrator`)**: 5-step `<PhaseTrack />`, deduplicated `<LiveFileChips />` opening `DiffDrawer`, Claude `TodoWrite` `<PlanChecklist />` (Antigravity `agy` 1.5.x emits no structured todo tool), live sidebar rows (`mode="mini"` background / `mode="still"` open row, elapsed leaf, `"Needs you"` badges, collapsed rail tooltips), Gemini Flash + fallback `<RunSummaryCard />` + buddy `"Done! Save what we learned?"` Distill offer, plain-word `<RunErrorCard />`, live tab title & canvas favicon dot (`tabPresence.ts`), and Inspector-gated desktop notifications (`notifications.ts`). Verified `typecheck`, `lint`, `test` (37 files, 279/279), `build`, real Antigravity + quota-error runs on port `3011`, and dark/light `1440x900` + `390x844` browser QA. Note: personal Claude account hit its 5-hour quota limit until `5:30pm (Europe/Belgrade)` during live QA.
- **Native Mac app wrapper (`docs/adr/0019-native-mac-app-wrapper.md`, Antigravity, 2026-12-07):**
  - Added native Swift + `WKWebView` launcher (`apps/mac/Sources/main.swift`) and build script (`ops/build-mac-app.mjs`, `npm run build:mac`) installing `/Applications/Luka Hub.app` with an `.icns` icon matching `icon.svg`.
  - Starts `node apps/server/dist/index.js` automatically with personal credentials on launch (`127.0.0.1:3001`), hides window on red X / `Command + W` while background runs keep running, confirms before quitting if `/api/runs/active` has running tasks, and cleanly stops port `3001` on `Command + Q`.

## In flight
- Local branch `feat/native-mac-app`: ADR 0019 native Mac app (`apps/mac/Sources/main.swift`, `ops/build-mac-app.mjs`, `npm run build:mac`, `README.md`), ready to commit/PR when Luka asks; `/Applications/Luka Hub.app` installed and running on `127.0.0.1:3001`.
- hub `fix/btw-side-questions`: `/btw` rework committed locally, waiting for Luka to push and open a PR; the live hub on 3001 needs `npm run build` and a restart to pick it up
- Local commits waiting for Luka to push and open PRs (hub `main` is PR-only):
  - hub `feat/repo-owned-loop`: `3f91893`, `5869b5f`, `2290d8b`, `b20c26f` + the `chore(state)` commit with this file
  - hub `fix/tailscale-loopback-auth`: `aafdef2`, `909dd4a`
  - hub `chore/brain-cross-project-only`: `e49a5e0`, `5f85f77`
  - Rhythm `docs/lessons-file`: `782cce7` (Rhythm's own PR flow)
- `~/luka-brain`: waiting for Luka to create the private repo `kljajic-luka/luka-brain`, add the remote and push `main`
- Live hub on `http://127.0.0.1:3001` still runs the pre-roadmap build. Until `chore/brain-cross-project-only` is merged and the hub restarted, it re-creates `~/luka-brain/STATE.md` (untracked; delete it after the restart)
- iPhone voice: waiting for Tailscale on this Mac (Mac + iPhone), then `tailscale serve --bg http://127.0.0.1:3001`, `TAILSCALE_ALLOWED_USER` and `HUB_TOKEN`
- Dependabot PRs #2-#8 open (major bumps: TypeScript 7, Vite 8, Vitest 5, ESLint 10, `@types/node` 26)

## Next
1. Luka: push the four branches, open PRs, create and push `luka-brain`
2. After merging: restart the hub, delete `~/luka-brain/STATE.md`, then a real Rhythm Edit session → Distill → approve a lesson; check it lands in the worktree's `docs/LESSONS.md` and is committed with the work
3. **Check on 2026-12-20** (ADR 0014 step 6): lessons added, proposals approved, repeated mistakes in the friction log; improve what got used; decide on the state/handoff view
4. Once Tailscale is up: confirm `tailscale serve` passes the `*.ts.net` Host and appends the client IP to `X-Forwarded-For`; set `HUB_TOKEN` (needed for the Mac's own browser once `TAILSCALE_ALLOWED_USER` is set)
5. Sign in A1, A2, A3 with **Add Google account**, then try a real account switch mid-conversation
- Carried over: Safari Dock app; Rhythm simulator output cards; GitHub rulesets before cloud runs; Mac Mini move; triage the Dependabot majors
- **ADR 0018 built & merged to `main` (PRs #17, #18, #19):** test one live Claude `TodoWrite` run once quota resets after `5:30pm`.
- Pixel buddy: rebuild and restart the live hub to pick up `11332cc` (the 26/28 px placements are replaced by the floating buddy in ADR 0018)
- Pixel buddy, optional pack redraws (ADR 0016): S3 paws/keyboard as layers, S5 lens layer, S8 mirrored hand and cleaner spirals, `fx_clean` swaps

## Open questions
- Global lessons no longer reach repos with an `AGENTS.md` (side effect of decision 9). Put cross-project rules in each repo's `AGENTS.md`, or inject only the global lessons?
- Should the Global Brain workspace also drop the context prefix? (it has an `AGENTS.md`, but it's the brain itself)
- Multi-account: does `agy --conversation <id>` from one Google account resume on another? First real switch will tell
- Usage bars: update Claude's reading from Luka's interactive `claude` sessions via a status-line script in `~/.claude-personal/settings.json`?
- Pixel buddy: move to a paid Rive plan later to ship the `.riv` without the splash, or keep the TS renderer?
- Where does Luka's brief (with the "no pooling quotas" rule) live? It isn't on disk; amend it to "no silent pooling" wherever it is
- Deferred: menu-bar wrapper after a week with the Safari Dock app; Web Push on iPhone; Grok routine webhook URLs; which repos the Claude GitHub App may see
