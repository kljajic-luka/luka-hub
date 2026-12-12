# AI-Native Personal Hub Blueprint

- Report date: 2026-12-08
- Covers: the report's master evaluation table (section 6). Most of it was built by ADR 0029 (#49).
- Checked against code: 2026-12-08 (`8c9166c`)
- Read with care: it calls the Mac mini an M4 (it is an M6), and mixes primary sources with blogs and forum posts.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| B01 | One typed triage inbox in place of several attention surfaces | partial | Home has four filters with shortcuts: `apps/web/src/components/CompanyHub.tsx#inboxFilter`. Missing: one inbox for the Morning Brief card and the lesson review sheet, which are still separate surfaces. |
| B02 | Split the root App component, keep composer state local, turn on the React Compiler | partial | Heavy modals load lazily and draft writes are debounced: `apps/web/src/App.tsx#LazyDiffDrawer`, `apps/web/src/App.tsx#saveComposerDrafts`. Missing: the feature split (App.tsx is still about 4,400 lines with composer state at the root) and the React Compiler. |
| B03 | Event-driven streaming and lock-free, batched git status | built | `apps/server/src/git.ts#--no-optional-locks`, `apps/server/src/git.ts#export async function batchAheadCommits`, `apps/server/src/autoRun/ledger.ts#new EventEmitter`. A 3 s cache is used where the report suggested file watching. |
| B04 | Harden SQLite: busy timeout, WAL, immediate write transactions, indexes, checkpoint when idle | built | `apps/server/src/db.ts#PRAGMA busy_timeout = 5000`, `apps/server/src/db.ts#withWriteTx<T>`, `apps/server/src/db.ts#wal_checkpoint(TRUNCATE)`, `apps/server/src/db.ts#idx_messages_thread_role_created` |
| B05 | Keep the shared brain when a repo has its own AGENTS.md, and start new projects with a small kit | built | `apps/server/src/workspaceMap.ts#"global-only"`, `apps/server/src/projects.ts#seedCharterMarkdown` |
| B06 | Keep the prompt prefix stable and mask old tool output in blocks | partial | Static context goes first: `packages/core/src/store/layeredContextStore.ts#KV-cache prefix stability`. Since ADR 0032 slice 3 the auto-run prompt does the same: the instructions every run shares come first, and this run's paths, finding, pack and PR list last (`ops/prompts/autonomous-improvement.md### This run`). Missing: saving tool output over 4 KB to files and masking stale blocks. The CLIs own their transcripts, so check what the hub can control first. |
| B07 | No blocking model call at the end of a turn | built | `apps/server/src/server.ts#buildDeterministicRunSummary` |
| B08 | Route by task and live quota with a small deterministic router, no model-based router | built | `packages/core/src/router.ts#cooldownActive` |
| B09 | A stronger model reviews weaker models' diffs before they merge | built | `apps/server/src/autoRun/review.ts#export async function runReview`, `apps/server/src/autoRun/service.ts#reviewWithClaude`, `apps/server/src/autoRun/guardrails.ts#reviewPending`. Since ADR 0032 slice 1: Claude reviews the whole diff in per-file chunks with a manifest the runner checks, answers in strict JSON, and anything but a complete approval for the PR's exact head (no Claude, low quota, error, timeout, bad JSON, missing coverage, inconclusive) leaves the PR for Luka. |
| B10 | Give each parallel run its own file scope before it starts | open | Runs see each other's topics on a board, and slice 6 measures train queue wait, service minutes (`T`), fix minutes (`F`), and `recommendAreaLeases` (`apps/server/src/autoRun/throughput.ts#export function summarizeThroughput`). Per ADR 0035, area leases stay off until real parallel runs actually sit waiting or conflict on the merge train. |
| B11 | Verify, diff-size and screenshot gates run outside the model | built | `apps/server/src/autoRun/guardrails.ts#MAX_PRODUCTION_LINES = 300`, `apps/server/src/autoRun/proof.ts#export async function verifyProof`, `apps/server/src/autoRun/guardrails.ts#export function checkMergeReady`, `ops/qa/shots.mjs#contrastRatio`. Since ADR 0032 slice 1 the runner requires a frozen red-to-green proof on main and on the change; since slice 4 it also supports `qa-script` browser proofs (two runs per tree) and requires a clean head screenshot audit (`consoleErrors`, `httpErrors`, `overflowIssues`, `contrastIssues`) for any change touching `apps/web/src`. |
| B12 | A human-approved ready-for-auto queue, at most three changes a day and a weekly cleanup run | partial | `apps/server/src/autoRun/ledger.ts#DEFAULT_DAILY_CAP = 3`, `apps/server/src/autoRun/findings.ts#export class FindingStore`, `apps/server/src/autoRun/findings.ts#export function frictionFinding`, `apps/web/src/components/FrictionButton.tsx#export function FrictionButton`. Since ADR 0032 slice 2 runs claim only from a finding queue: Luka's own "This got in my way" notes and the QA kit's sweep of main, with Decline and Queue again in the supervisor, and anything that is Luka's call goes to him instead. Missing: the QA kit's findings queue without Luka approving each one (he can decline them), and there is no weekly cleanup run. |
| B13 | Lessons graduate into checks, with a cap, hit counts and pruning | partial | `apps/server/src/distill.ts#export async function graduateReviewItem`, `apps/server/src/autoRun/lessonGovernance.ts#export class LessonGovernanceStore`, `apps/server/src/autoRun/lessonGovernance.ts#export const MAX_ACTIVE_LESSONS = 3`, `packages/core/src/brain/health.ts#export const LESSONS_MAX = 40`, `apps/server/src/workspaceMap.ts#capLessons(`, `apps/server/src/brainHitsStore.ts#cited_count INTEGER`. Governed fixer lessons have a hard cap, frozen checks, hit logging and rollback; `docs/LESSONS.md` now has a 40-lesson cap that moves the oldest to `docs/archive/lessons-log.md` (ADR 0042 Slice 5); brain ids get `cited_count` / `last_cited_at`. Missing: hit counts per `docs/LESSONS.md` line (lessons there carry no ids, so pruning is by age). |
| B14 | OKLCH palette with contrast checks, calm streaming and one-column diffs on phones | partial | `ops/qa/shots.mjs#contrastRatio`, `apps/web/src/hooks/useThreadScrollLock.ts#useThreadScrollLock`. Missing: the OKLCH palette and APCA. |
| B15 | Split the bundle and recover from missing chunks after an update | built | `apps/web/src/main.tsx#vite:preloadError`, `apps/web/src/App.tsx#LazyDiffDrawer`, `apps/server/src/server.ts#max-age=31536000, immutable` |
| B16 | Harden the Mac app: stable signing, supervised server, menu bar item, deep links | built | `apps/mac/Sources/main.swift#actor ServerSupervisor`, `apps/mac/Sources/main.swift#NSStatusItem`, `ops/build-mac-app.mjs#find-identity` |
| B17 | Harden the iPhone app: reconnect, error screens, segmented recording, deep links | built | `apps/ios/LukaHub/HubWebView.swift#NWPathMonitor`, `apps/ios/LukaHub/HubWebView.swift#[401, 403]`, `apps/ios/LukaHub/VoiceRecorder.swift#AVMutableComposition` |
| B18 | Handle the 7-day free signing: pay for a developer account, or warn before expiry | built | The warning, not the paid account: `apps/ios/LukaHub/SigningInfo.swift#signing-expiry-day6` |
| B19 | Add a thread kind and participants to the database now | built | `apps/server/src/db.ts#thread_kind`, `apps/server/src/db.ts#participants_json` |
| B20 | Short multi-agent council rooms: blind first round, two rounds at most, human judge | parked | The report says to build it after the must-haves. Reopen when: the app split, the review gate and lesson graduation are finished and a decision needs a second model's view. |
| B21 | Put local inference behind one configurable provider for background jobs | parked | Reopen when: Phase 2 of the Mac mini dispatcher starts (ADR 0024). |
| B22 | Permanent Slack-like channels where agents chat | rejected | The report's own skip list: many times the tokens, drift and agreement for its own sake. |
| B23 | A vector database, semantic retrieval or a knowledge graph | rejected | ADR 0014: no data to justify it. Plain Markdown in git is faster to audit. |
| B24 | Heavy spec-driven waterfall toolkits | rejected | The report's own skip list: more documentation than code, soon stale. |
| B25 | A telemetry stack per worktree, or cloud microVMs | rejected | The report's own skip list: too much memory and upkeep for one person. |
| B26 | A trained or model-based router | rejected | The report's own skip list: latency and upkeep outweigh the savings at this volume. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Model rankings, prices and benchmark figures quoted for routing and review | 2026-12-08 | 2027-03-01 |
| Free Apple signing lasts 7 days and cannot send push or update Live Activities remotely | 2026-12-08 | 2027-06-01 |
