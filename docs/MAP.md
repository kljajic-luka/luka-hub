# Where things live

Find the row, search for the symbol, then read about 100 lines around it. `App.tsx` (6,550) and `styles.css` (2,100) are never worth reading whole. Feature CSS (markdown, inspector, Auto-runs, attachments, sheets) and the tokens live in `apps/web/src/styles/`. `path#symbol` means: search for that text in that file. A test keeps every path and symbol here true (`apps/server/test/affectedChecks.test.ts`), so there are no line numbers. Keep it under 70 rows: one row per responsibility, not per file.

## Server (`apps/server/src/`)

| Responsibility | Start at | Tests (`apps/server/test/`) |
|---|---|---|
| Every HTTP route, in order | `apps/server/src/app.ts#createAppServer` registers each module's routes; shared services start in `apps/server/src/modules/hub/services.ts#createHubServices`; each route group lives in `apps/server/src/modules/<name>/` with a public `index.ts`; a turn's helpers (context, baton, Grok, research, finish) come from `apps/server/src/modules/turns/engine.ts#createTurnEngine`, typed by `apps/server/src/turnRouteDeps.ts#TurnRouteDeps` | `server.test.ts`, `appRouteParity.test.ts`, `moduleRouteParity.test.ts`, `threadRunRouteParity.test.ts` |
| A chat turn: route, queue, start | `apps/server/src/modules/runs/chatStream.ts#registerChatStreamRoute`, `apps/server/src/modules/runs/chat.ts#registerChatRoute`, shared prep: `apps/server/src/modules/runs/turnPrep.ts#prepareTurnContext`, the stream: `apps/server/src/modules/runs/chatTurn.ts#runChatTurn`, what a send carries: `apps/server/src/modules/runs/turnInputs.ts#createTurnInputs`, `apps/server/src/modules/runs/agentRouting.ts#resolveChatRoute`, `packages/core/src/router.ts` | `server.test.ts`, `threadRunRouteParity.test.ts` |
| Threads and running turns: events, replay after a reconnect, out-of-usage wait | `apps/server/src/runs.ts#RunManager`, `apps/server/src/modules/runs/routes.ts#registerRunRoutes`, `apps/server/src/modules/threads/routes.ts#registerThreadRoutes`, `apps/server/src/modules/threads/quotaWall.ts#createQuotaWall` | `server.test.ts`, `quotaWall.test.ts`, `threadRunRouteParity.test.ts` |
| Saved data and its migrations | `apps/server/src/db.ts#HubDatabase` | `db.test.ts` |
| Shared HTTP, SSE, and route context | `apps/server/src/infra/http.ts#registerCoreHttpMiddleware`, `apps/server/src/infra/sse.ts#pipeRunToSSE`, `apps/server/src/infra/context.ts#createSharedRouteDeps` | `server.test.ts` |
| Settings from the environment | `apps/server/src/infra/config.ts#loadConfig` | `server.test.ts` |
| Who may call the hub | `apps/server/src/infra/auth.ts` | `auth.test.ts` |
| Claude and Google accounts, usage readings | `apps/server/src/accounts.ts`, `apps/server/src/modules/accounts/routes.ts#registerAccountRoutes`, a turn's model pick: `apps/server/src/modules/accounts/selection.ts#createAccountSelections`, `apps/server/src/agyAccounts.ts`, `apps/server/src/claudeConnection.ts` | `accounts.test.ts`, `claudeScreen.test.ts` |
| Push notifications and what waits on Luka | `apps/server/src/notifications.ts#HubNotificationService`, `apps/server/src/modules/notifications/routes.ts#registerNotificationRoutes`, `apps/server/src/modules/notifications/routes.ts#registerNeedsYouRoutes`, `apps/server/src/needsYou.ts#listNeedsYou` | `notifications.test.ts`, `needsYou.test.ts` |
| Voice input and recordings | `apps/server/src/modules/voice/routes.ts#createVoiceModule`, `apps/server/src/transcribe.ts`, `apps/server/src/voiceStore.ts` | `transcribe.test.ts` |
| Repositories: workspace registration, project kickoff, repo guard, pull requests | `apps/server/src/modules/repos/routes.ts#registerWorkspaceRoutes`, `apps/server/src/modules/repos/routes.ts#registerRepoGuardRoute`, `apps/server/src/modules/repos/prRoutes.ts#registerPrRoutes`, `apps/server/src/gitPr.ts` | `projects.test.ts`, `gitPr.test.ts`, `repositoryRouteParity.test.ts` |
| Git: checkout reads, worktrees, commits, local merge | `apps/server/src/modules/worktrees/routes.ts#createWorktreeModule`, `apps/server/src/git.ts`, `apps/server/src/protectedPaths.ts` | `git.test.ts`, `protectedPaths.test.ts`, `repositoryRouteParity.test.ts` |
| Changes review: capture, history, live updates | `apps/server/src/modules/changes/routes.ts#createChangesModule`, `apps/server/src/uncommitted.ts#Reviews`, `apps/server/src/changeHistory.ts#ChangeHistory`, `apps/server/src/liveChanges.ts`, `apps/server/src/checkoutWatch.ts` | `uncommitted.test.ts`, `changeHistory.test.ts`, `liveChanges.test.ts`, `changesRoutes.test.ts`, `repositoryRouteParity.test.ts` |
| The hub's own check of a thread's code: Proven, Failed, Unchecked, Needs recheck | `apps/server/src/modules/proof/service.ts#export class ProofService`, the copy it runs in: `apps/server/src/modules/proof/copy.ts#export class CodeCopies`, what it can vouch for: `apps/server/src/modules/proof/kinds.ts#export function kindsIn`, the state shown: `apps/server/src/modules/proof/view.ts#export function createProofViews`, on the page: `apps/web/src/features/proof/useThreadProof.tsx#export function useThreadProof` | `proof.test.ts`, `proofRuns.test.ts`, `proofCopy.test.ts`, `proofReach.test.ts`, `proofShell.test.ts`, `checkFiles.test.ts` |
| Attachments: upload, checks, delivery | `apps/server/src/modules/attachments/routes.ts#registerAttachmentRoutes`, `apps/server/src/attachments/draftStore.ts`, `apps/server/src/attachments/safety.ts`, `apps/server/src/attachments/send.ts` | `attachmentSafety.test.ts`, `attachmentStorage.test.ts`, `attachmentRouteParity.test.ts` |
| Run outputs: list, serve, delete | `apps/server/src/modules/attachments/outputRoutes.ts#registerOutputRoutes`, `apps/server/src/outputs.ts`, ready during the run and versions: `apps/server/src/runFiles/service.ts#createRunFiles`, small pictures and posters: `apps/server/src/runFiles/stills.ts#createStills`, `apps/server/src/runFiles/posterScript.ts#POSTER_SCRIPT`, `apps/server/src/infra/db/runOutputs.ts#RunOutputStore`, what a message keeps: `packages/core/src/runOutputs.ts#replyOutputs`, links in a reply: `apps/web/src/utils/outputLinks.ts#findOutput`, where its files appear: `apps/web/src/features/files/placement.ts#placeFiles`, `apps/web/src/features/files/InReply.tsx#FilesInReply`, the row while it works: `apps/web/src/features/files/liveRow.ts#liveRow`, `apps/web/src/features/files/flight.ts#landInReply`, the open file: `apps/web/src/features/files/useStage.ts#useStage`, `apps/web/src/features/files/stage.ts#stageFiles`, `apps/web/src/components/OutputView.tsx#OutputView` | `filesDuringRun.test.ts`, `filesStage.test.ts`, `outputContent.test.ts`, `outputStills.test.ts`, `stillToolsMac.test.ts`, `runOutputStore.test.ts`, `replyFiles.test.ts`, `filePlacement.test.ts`, `filesInWords.test.ts`, `filesWhileRunning.test.ts`, `filesOff.test.ts`, `distillOutputs.test.ts`, `attachmentRouteParity.test.ts` |
| Auto-runs: start, run, proof, merge | `apps/server/src/modules/autoRun/routes.ts#registerAutoRunRoutes`, `apps/server/src/autoRun/service.ts`, `apps/server/src/autoRun/runner.ts`, `apps/server/src/autoRun/proof.ts`, `apps/server/src/autoRun/guardrails.ts` | `autoRunFlow.test.ts`, `autoRunProof.test.ts` |
| Auto-runs: the card and a job's page | `apps/server/src/autoRun/glance.ts`, `apps/server/src/autoRun/page.ts` | `autoRunGlance.test.ts` |
| Tidy up: prompt, stream, checks on the result | `apps/server/src/modules/tidy/routes.ts#registerTidyRoutes`, `apps/server/src/tidy/engine.ts`, `apps/server/src/tidy/guard.ts`, `apps/server/src/promptTidy.ts` | `tidyGate.test.ts`, `tidyStream.test.ts` |
| Hand off to another agent | `apps/server/src/modules/handoff/routes.ts#registerHandoffRoute`, preview and sent briefs: `apps/server/src/modules/handoff/routes.ts#registerHandoffBriefRoutes`, `apps/server/src/handoff/service.ts`, files sent earlier: `apps/server/src/handoff/sentFiles.ts` | `handoff.test.ts`, `handoffProtected.test.ts`, `attachmentContinuity.test.ts` |
| Brain sync, context, personas, decisions, lessons and review items | `apps/server/src/modules/brain/routes.ts#createBrainModule`, `apps/server/src/modules/brain/contextRoutes.ts#registerContextRoutes`, `apps/server/src/modules/brain/learningRoutes.ts#registerLearningRoutes`; the retro and its checks (ADR 0025, 0072): `apps/server/src/retro.ts#runSessionRetro`, `apps/server/src/checkSurfaces.ts#scanCheckSurfaces`, `apps/server/src/modules/brain/lessonCheckRoutes.ts#registerLessonCheckRoutes` | `brainResearchRouteParity.test.ts`, `server.test.ts`, `retro.test.ts`, `lessonChecks.test.ts` |
| Research runs and ledgers | `apps/server/src/modules/research/routes.ts#registerResearchRoutes`, `apps/server/src/research/service.ts`, `ops/research/research.mjs` | `research.test.ts`, `researchLibrary.test.ts`, `brainResearchRouteParity.test.ts` |
| Project company (MaliRitam) | `apps/server/src/company/scheduler.ts`, `apps/server/src/modules/company/routes.ts#registerCompanyRoutes` | `company.test.ts` |
| Hub updates itself | `apps/server/src/selfUpdate.ts`, `apps/server/src/modules/updates/routes.ts#registerUpdateRoutes`, `ops/update-watchdog.mjs` | `selfUpdate.test.ts` |

## Core (`packages/core/src/`)

| Responsibility | Start at | Tests (`packages/core/test/`) |
|---|---|---|
| Shared types | `packages/core/src/types.ts` | |
| Agents: Claude, Antigravity, Codex | `packages/core/src/adapters/claudeCodeAdapter.ts`, `packages/core/src/adapters/antigravityAdapter.ts`, `packages/core/src/adapters/codexAdapter.ts` | `codexAdapter.test.ts` |
| What an agent may do | `packages/core/src/adapters/agentGuards.ts`, `packages/core/src/adapters/claudeGuard.ts` | `claudeGuard.test.ts` |
| Context a turn gets (STATE, ADRs, ideas) | `packages/core/src/store/layeredContextStore.ts`, `packages/core/src/store/repoHubStore.ts` | `layeredContextStore.test.ts`, `repoHubStore.test.ts` |
| The generated state: last merged, next, questions | `packages/core/src/store/stateMarkdown.ts#generateState`, `ops/state.mjs` | `generatedState.test.ts` |
| The second brain | `packages/core/src/brain/compile.ts`, `packages/core/src/brain/resolver.ts` | `brain.test.ts` |

## Web (`apps/web/src/`)

| Responsibility | Start at | Tests and craft checks |
|---|---|---|
| App state and layout; the auto-runs, brain, changes and inspector, settings and attachments hooks are in `apps/web/src/features/brain/index.ts` and its four sibling folders | `apps/web/src/App.tsx#export function App` | most craft checks |
| Sending and streaming a turn | `apps/web/src/App.tsx#runStreamingTurn`, `apps/web/src/App.tsx#consumeRunEvents`, `apps/web/src/utils/streamReducer.ts` | craft `stream-perf`, `stream-shift` |
| Waiting for a reply: the step, the clock, the stall, the ribbed line, Soot's work scenes and the CI they show | `apps/web/src/utils/waitingTimeline.ts#waitingLine`, `apps/web/src/components/thread/WaitingLine.tsx#ReplyPlaceholder`, `apps/web/src/utils/sootScene.ts#liveScene`, `apps/web/src/components/thread/ActionScene.tsx#ActionScene`, `apps/server/src/integration/ciObserver.ts#CiObserver` | `apps/web/test/waitingTimeline.test.ts`, `ops/qa/scripts/waiting-timeline.mjs`, craft `stream-shift`, `soot-scenes` |
| The queue of follow-ups | `apps/web/src/App.tsx#sendQueuedPrompt`, `apps/web/src/utils/followUps.ts` | craft `composer`, `calm-rollback` |
| Calls to the server; whether the hub answers at all (one line at the bar, no resend) | `apps/web/src/shared/api/client.ts#apiJson`, one module per domain in `apps/web/src/shared/api/`, `apps/web/src/shared/api/reach.ts#trackHub`; web types in `apps/web/src/shared/types/` | `apps/web/test/hubReach.test.ts`, `ops/qa/hub-loss.mjs` |
| Messages in a thread; a failed run's card and when an engine can take a turn | `apps/web/src/components/MessageList.tsx`, `apps/web/src/components/thread/RunFooter.tsx`, `apps/web/src/components/RunErrorCard.tsx`, `apps/web/src/utils/engineCapability.ts#engineCapability`, `apps/web/src/App.tsx#recoveryGate` | craft `thread-open`, `calm-replies`; `apps/web/test/recoveryActions.test.ts`, `ops/qa/scripts/recovery-actions.mjs` |
| The message box | `apps/web/src/App.tsx#data-craft="composer"`, `apps/web/src/components/composer/QueueChips.tsx` | craft `composer`, `calm-message-bar` |
| Attachments in the message box | `apps/web/src/components/composer/AttachmentTileStrip.tsx`, `apps/web/src/utils/attachmentIntake.ts` | `apps/web/test/attachmentIntake.test.ts` |
| Tidy up in the message box | `apps/web/src/App.tsx#runTidy`, `apps/web/src/components/composer/TidyRow.tsx` | craft `tidy-stream` |
| Sidebar | `apps/web/src/components/WorkspaceSidebar.tsx`, `apps/web/src/components/calm/CalmSidebar.tsx` | craft `sidebar-row-height` |
| Inspector and Changes review | `apps/web/src/components/InspectorPanel.tsx`, `apps/web/src/components/inspector/ChangesReview.tsx` | craft `inspector`, `changes-review`, `review-comments` |
| Home's one state: what leads, the Inbox rows and counts, freshness; Home B's story above the centred bar; phone Home's one action, recents and running line | `apps/web/src/utils/homeState.ts#projectHome`, `apps/web/src/utils/homeSources.ts#collectHomeFacts`, `apps/web/src/hooks/useHomeState.ts`, `apps/web/src/utils/homeStory.ts#homeStory`, `apps/web/src/utils/homeAttention.ts#phoneHome`, `apps/web/src/home.css` | `apps/web/test/homeState.test.ts`, `apps/web/test/homeStory.test.ts`, `apps/web/test/homeAttention.test.ts`, `ops/qa/scripts/home-state.mjs`, `ops/qa/scripts/home-composer.mjs`, craft `calm-home` |
| Calm UI switch, status and title menu; search behind it: recent work, actions with shared words, message passages (F29) | `apps/web/src/utils/calmUi.ts`, `apps/web/src/components/calm/CalmStatus.tsx`, `apps/web/src/components/calm/ThreadTitleMenu.tsx`, `apps/web/src/utils/localSearch.ts#rankCommands`, `apps/web/src/commands/actionWords.ts`, hub index `apps/server/src/infra/db/messageSearch.ts#MessageSearchStore` | craft `calm-title-bar`, `calm-message-bar`, `apps/web/test/localSearch.test.ts`, `apps/server/test/messageSearch.test.ts`, `ops/qa/scripts/local-search.mjs`, `ops/qa/search-bench.mjs` |
| Auto-runs card and job page | `apps/web/src/components/AutoRunCard.tsx`, `apps/web/src/components/AutoRunPage.tsx` | craft `auto-run-card`, `auto-run-page` |
| Colours, type, motion tokens; the iPhone's text size on the page and a theme change in one frame | `apps/web/src/styles/tokens.css#--press-scale`, `apps/web/src/motion/tokens.ts`, `apps/web/src/utils/typeSize.ts#installTypeSize`, `apps/web/src/styles/type-size.css`, `apps/web/src/features/settings/themeSwitch.ts#applyTheme` | `apps/web/test/motion.test.ts`, `apps/web/test/typeSize.test.ts`, `apps/web/test/themeSwitch.test.ts`, craft `contrast`, `token-lint`, `ops/qa/scripts/type-scale.mjs`, `ops/qa/scripts/theme-switch.mjs` |
| Soot | `apps/web/src/components/LivingBuddy.tsx`, `apps/web/src/mascot/rig/renderer.ts`, `apps/web/src/mascot/rig/scheduler.ts`, `apps/web/src/mascot/rig/idle.ts`, `design/mascot/v2/soot.mjs`; what he says on a return: `apps/web/src/utils/returnResult.ts` | `apps/web/test/mascotRig.test.ts`, `apps/web/test/rigScheduler.test.ts`, `apps/web/test/idleLife.test.ts`, `apps/web/test/returnResult.test.ts` |

## Native shells

| Responsibility | Start at | How to check |
|---|---|---|
| Mac window, menus, sidebar | `apps/mac/Sources/main.swift`, `apps/mac/Sources/WindowChrome.swift` | `ops/qa/calm-mac.mjs`, `ops/qa/native-probe.mjs` |
| Sotto, the dictation key (ADR 0083, 0084, 0085) | `apps/sotto/Sources/Sotto/App.swift`, the rules: `apps/sotto/Sources/SottoCore/KeyGesture.swift`, `apps/sotto/Sources/SottoCore/Landing.swift`, directions on a card: `apps/sotto/Sources/SottoCore/Directions.swift`, `apps/sotto/Sources/SottoCore/Cards.swift`, `apps/sotto/Sources/Sotto/EngineClient.swift`, research: `apps/sotto/Sources/SottoCore/SourceGuard.swift`, the build: `ops/build-sotto-app.mjs`, measuring a model: `ops/sotto-bakeoff.mjs`, the prompt gate: `ops/sotto-golden.mjs`, the report: `ops/sotto-report.mjs` | `swift test --package-path apps/sotto`, `sottoApp.test.ts`, `sottoBakeoff.test.ts`, `sottoGolden.test.ts`, `sottoReport.test.ts` |
| iPhone app, Live Activity, the bar with Home, Thread and Projects; light and dark in one step | `apps/ios/LukaHub/HubWebView.swift`, `apps/ios/LukaHub/RunActivityController.swift`, `apps/ios/LukaHub/Sheets/NativeNav.swift`, `apps/ios/LukaHub/Appearance.swift`, `apps/web/src/utils/nativeNav.ts` | `ops/qa/iphone-sim.mjs` (`--themes` for text sizes and appearance), `apps/web/test/nativeNav.test.ts` |

## Checks (`ops/qa/`)

| Responsibility | Start at |
|---|---|
| All checks, and `--plan` for what a change affects; lessons turned into checks and agent guards (ADR 0072) | `ops/qa/checks.mjs`, `ops/qa/affected.mjs`, `ops/qa/diagnostics.mjs`, `ops/qa/freshBase.mjs`, `ops/hooks/`, `.claude/settings.json` |
| Architecture guard rails and file ratchets | `ops/qa/arch.mjs`, `ops/qa/ratchets.mjs` |
| What CI skips: docs-only changes, files a PR already tested | `.github/workflows/ci.yml`, `ops/qa/ciScope.mjs`, `ops/qa/ciEvidence.mjs` |
| When to wait, when to retry | `ops/qa/wait.mjs` |
| The craft gate: list of checks, then the checks | `ops/qa/craft/config.mjs`, `ops/qa/craft.mjs` |
| A new Calm UI check: page, storage, scripted turns | `ops/qa/craft/calmPage.mjs`, then copy the shape of `ops/qa/craft/calmTitleBar.mjs` |
| Throwaway hub, its sample data, headless Chrome | `ops/qa/hub.mjs#bootHub`, `ops/qa/fixtures.mjs`, `ops/qa/cdp.mjs` |
| Pictures for a PR | `ops/qa/shots.mjs`, `ops/qa/gallery.mjs` |

## Decisions

`docs/adr/` (why), `docs/research/*/ledger.md` (already built, rejected or parked: `grep -ri <term>`), `docs/LESSONS.md` (mistakes not to repeat), `npm run state` (now), `docs/auto-run.md` (how Auto-runs work).
