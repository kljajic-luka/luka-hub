import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { useThreadProof } from "./features/proof/index.ts";
import { LazyDiffDrawer, LazyMarkdownFileSheet, LazyOutputPreviewModal, useChangesReview, useChangesState, useInspectorPanel, useInspectorShellState, useWorkspaceFiles } from "./features/changes-inspector/index.ts";
import { LazyCraftLabPanel, LazyMascotLabModal, useCapacity, useSettings } from "./features/settings/index.ts";
import { AttachmentInputs, newTileId, updateStripMapForKey, useAttachmentComposer, useAttachmentDraft, useAttachmentQueue, useAttachmentStrip, useWorkspaceCopyApprovals, type FlushedDraft, type SendDraft } from "./features/attachments/index.ts";
import { BrainOverlays, useBrain, useBrainState } from "./features/brain/index.ts";
import { useAutoRunJobs, useAutoRunState } from "./features/auto-runs/index.ts";







 

import { isPartial, totalsLabel, totalsText } from "./utils/reviewRows.ts";
import { scopeWithFile } from "./utils/changesReview.ts";
import { itemMatchesScope, restoreReturnPoint } from "./utils/inspectorSource.ts";
import { scopeKey } from "./utils/fileScope.ts";
import { createPortal } from "react-dom";
import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  Copy,
  GitBranch,
  GitMerge,
  Info,
  Loader2,
  Minimize2,
  PanelLeft,
  PanelRight,
  Plus,
  Settings,
  Square,
  SquarePen,
  Sparkles,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { ApiError, collectResearchRun, compactThreadSession, createProject, createThread, deleteOutput, deleteThread, ensureWorktree, errorCode, fetchBrainSyncStatus, fetchContext, fetchDecisions, fetchGrokPending, fetchPersonas, fetchLessons, fetchMeWithPolicy, fetchOutputs, fetchResearchRuns, fetchReviewItems, fetchTelemetry, fetchThread, fetchThreads, fetchWorkspaces, packGrokPrompt, fetchGrokSafePack, pollGrokDrop, registerWorkspace, updateWorkspaceColor, updateWorkspaceRoles, resetThreadSession, stopThreadBaton, cancelRun, fetchActiveRun, fetchRunActivity, markThreadReviewed, postThreadStatus, streamChat, streamRun, submitGrokReply, reportTidyOutcome, streamTidy, updateThread, updateThreadBaton, reportNotificationPresence } from "./api.ts";
import { AgentStatusBar } from "./components/AgentStatusBar.tsx";
import {
  isAccountAgent,
  ModelPicker,
  ThinkingPicker,
  compactSelectionLabel,
  UsageHeaderPill,
  useAccounts
} from "./components/AccountControls.tsx";
import { CapacitySwitcherBanner } from "./components/CapacitySwitcherBanner.tsx";
import { SendHintBar, useSendHints } from "./components/SendHints.tsx";
import { HandoffSeamBar } from "./components/HandoffSeamBar.tsx";
import { handoffSent, sendTargets } from "./utils/sendTargets.ts";
import { isUsageLimitStop } from "./utils/quotaWall.ts";
import { BatonStrip } from "./components/BatonStrip.tsx";
import { ThreadStatePanel } from "./components/ThreadStatePanel.tsx";
import { ChainStrip } from "./components/ChainStrip.tsx";
import { MacInbox } from "./components/MacInbox.tsx";
import type { MacRoute, InboxPosition } from "./components/MacProjects.tsx";
import { homeStateSummary } from "./utils/homeState.ts";
import { CompanyHub, type CompanyHubProps } from "./components/CompanyHub.tsx";
import { ContextRing } from "./components/ContextRing.tsx";
import { LazyStage, MarkChips, OpenFileContext, useFileMarks, useStage, type Marks } from "./features/files/index.ts";
import { fileMarkLabel, fileMarksKey, type FileMark } from "@luka-ai-hub/core/fileMarks";
import { InspectorShell } from "./components/inspector/InspectorShell.tsx";
import { markLastFlourish, noteTyping } from "./motion/governor.ts";
import { withHeaderTransition } from "./motion/viewTransition.ts";
import { useSpringSize } from "./motion/useSpringSize.ts";
import { SayBackCard } from "./components/SayBackCard.tsx";
import { emptyDraftOrigin, notePaste, turnProvenance, type DraftOrigin, type TurnProvenance } from "./utils/turnProvenance.ts";
import { LineTotals } from "./components/LineTotals.tsx";
import { HomeSoot } from "./mascot/homeSoot.ts";
import { LivingBuddy } from "./components/LivingBuddy.tsx";
import { OutputDelete, withRunOutputs } from "./utils/outputCollections.ts";
import { MessageList } from "./components/MessageList.tsx";
import { useAutoRunPage } from "./hooks/useAutoRunPage.ts";
import { useDraftReturn } from "./hooks/useDraftReturn.ts";
import { useReplyPanel } from "./hooks/useReplyPanel.tsx";
import { LatestDock } from "./components/thread/ThreadReading.tsx";
import { useThreadScrollLock } from "./hooks/useThreadScrollLock.ts";
import { nextNeedsYou, postNeedsYouBadge, statusQueues } from "./utils/needsYou.ts";
import { useRunActivity } from "./hooks/useRunActivity.ts";
import { POLL_RUNS_EVENT, lockScreenStep } from "./utils/runActivity.ts";
import { composerKeyAction } from "./utils/composerKeys.ts";
import { composerPlaceholder } from "./utils/composerPlaceholder.ts";
import { ClaudeRecovery, claudeNeedsSignIn, useClaudeConnection } from "./components/ClaudeConnection.tsx";
import { useHubReach } from "./hooks/useHubReach.ts";
import { checkHub, hubReach, installHubReach, markReconciled, reconcileReads, setReachWatch } from "./shared/api/reach.ts";
import { isTransportFailure, reachAllowsSend, reachLine } from "./shared/api/hubReach.ts";
import { blurNativeComposer, focusNativeComposer, hasCalmComposer, hasNativeComposer, runningComposerActions } from "./utils/nativeComposer.ts";
import { decisionWait, isLiveQuestionCard } from "./utils/decisions.ts";
import { useBarAnswer } from "./hooks/useBarAnswer.ts";
import { useNativeThreadBack, usePrewarmNativeSheet } from "./hooks/useNativeSheet.ts";
import { calmPhoneSupported, hasNativeSheet } from "./utils/nativeSheet.ts";
import { hasNativeNav, nextSource, phoneDestination, type NavGo } from "./utils/nativeNav.ts";
import { useBodyModal, useNativeNav } from "./hooks/useNativeNav.ts";
import { hasNativeSettingsBridge, openNativeSettings } from "./utils/nativeVoice.ts";
import { usePhoneReveal } from "./hooks/usePhoneReveal.ts";
import { NotifyWhenDone } from "./components/NotifyWhenDone.tsx";
import { isIphoneApp, readLeftAt, reopenLimitMs, reopensOnHome, writeLeftAt } from "./utils/reopenRule.ts";
import { ProjectThreadsSheet } from "./components/ProjectThreadsSheet.tsx";
import { NativeComposerDock } from "./components/composer/NativeComposerDock.tsx";
import { AnswerEdge, AnswerField } from "./components/composer/AnswerInBar.tsx";
import { QueueChips } from "./components/composer/QueueChips.tsx";
import { loadQueuedTexts, safeLocalStorage, saveQueuedTexts } from "./utils/queuedTexts.ts";
import type { MountHistory } from "./hooks/useThreadHistory.ts";
import { usePromptJump } from "./hooks/usePromptJump.ts";
import { PromptRail } from "./components/PromptRail.tsx";
import { CopyFieldButton } from "./components/CopyFieldButton.tsx";
import { VoiceButton } from "./components/VoiceButton.tsx";
import { useMobileViewport } from "./hooks/useMobileViewport.ts";
import { TidyRow } from "./components/composer/TidyRow.tsx";
import { TidyStreamField } from "./components/composer/TidyStreamField.tsx";
import { AttachmentDropOverlay } from "./components/composer/AttachmentDropOverlay.tsx";
import {
  AttachmentPlusMenu,
  type PlusMenuRow,
  MissingBytesNotice
} from "./components/composer/AttachmentPlusMenu.tsx";
import { AttachmentTileStrip } from "./components/composer/AttachmentTileStrip.tsx";
import { TrayStatusLine } from "./components/composer/TrayStatusLine.tsx";
import { blockingTileLine, pickComposerStatus } from "./utils/composerStatus.ts";
import { createEmptyStripState } from "./utils/attachmentTileStrip.ts";

/** A tray with only its status line: a long paste or a picker opening, before any file. */
const EMPTY_TRAY = createEmptyStripState();
import { extractHeavySendError, heavySendConsentHolds, heavySendFilesSignature, isHeavySendApprovalValid, previewMatchesSend, previewOmissionCounts, unsupportedEngineHint, type HeavySendConsent } from "./utils/attachmentReview.ts";
import { countDraggedFilesHint, hasFileDragPayload } from "./utils/attachmentDrop.ts";
import { getOrCreateAttachmentDeviceId } from "./utils/attachmentDraftSync.ts";
import { attachmentSendLabel, filterPictureSecretApprovals, pictureSecretApprovalsFromReceipts, planAttachmentSend, type AttachmentSendFiles, type AttachmentSendPlan } from "./utils/attachmentSend.ts";
import { classifyClipboardPaste, insertTextAtSelection } from "./utils/attachmentIntake.ts";
import { sentEditSendId, sentEditSignature } from "./utils/sentEdits.ts";
import { filesToSend, HELD_RETRY_MS, isTakenElsewhere, mergeStoredFollowUps, OTHER_DEVICE_GRACE_MS, putTilesFirst, queuedAfterNotAccepted, requestBefore, retrySendId, tilesFromReceipts, type QueuedPrompt } from "./utils/followUps.ts";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.tsx";
import { AutoRunGlanceControl } from "./components/AutoRunCard.tsx";
import { AutoRunPage } from "./components/AutoRunPage.tsx";
import { useSharedHubUpdate } from "./components/HubUpdateCard.tsx";
import { hubUpdateLine } from "./utils/hubUpdate.ts";
import { useReloadOnNewBuild } from "./components/HubUpdateCard.tsx";

const LazyCommandPalette = lazy(() =>
  import("./components/CommandPalette.tsx").then((m) => ({ default: m.CommandPalette }))
);
import type { AccountAgentId, ActiveChainState, AuthIdentity, DiscoveredRepo, HandoffIntentMode, HandoffOptions, PersonaEngine, PersonaInfo, GrokRequestRecord, KickoffPlanData, PendingReviewSummary, ProjectColor, ResearchRunRecord, RunOutputRecord, RunSnapshot, RunSnapshotWithState, StreamEvent, TelemetryPayload, ThreadBatonState, ThreadMessage, ThreadMode, ThreadRecord, ThreadWorktreeSummary, TwoStepChainPreset, WorkspaceRolePaths, WorkspaceWithMeta, WorkspaceKind } from "./types.ts";
import type { ThreadStatusView, UnseenThreadUpdate } from "./api.ts";
import {
  buildKickoffBuildPrompt,
  hasKickoffBuildStarted,
  pickCodingTeammate
} from "./utils/dayOne.ts";
import { toggleCalmUi, useCalmUi, useCalmUiSwitchable } from "./utils/calmUi.ts";
import { REPLY_HANDOFF_EVENT } from "./components/calm/ReplyActions.tsx";
import { playSound } from "./utils/sounds.ts";
import { loadDismissedCapacityKeys } from "./utils/capacity.ts";
import { copyToClipboard, getAgentVisual, resolveThreadContextUsage } from "./utils/format.ts";
import { handOffReply } from "./utils/handoff.ts";
import { loadComposerDrafts, saveComposerDrafts } from "./utils/composerDrafts.ts";
import {
  LEGACY_HOME_DRAFT,
  homeDraftKey,
  homeDraftWorkspace,
  idsForSend,
  isHomeDraftKey,
  isUnboundDraft,
  loadPendingSends,
  planDraftMove,
  resolveDraftKey,
  savePendingSends,
  type PendingSend,
  type SendIntent
} from "./utils/draftRouting.ts";
import {
  PERSONA_AGENT,
  detectComposerPersona,
  isPersonaSelection,
  personaTargetOf,
  turnPersonaFor
} from "./utils/personas.ts";
import { projectFromSearch, requestProjectFocus } from "./utils/company.ts";
import { briefDateFromSearch, threadIdFromSearch } from "./utils/morningBrief.ts";
import { getResumableThreads } from "./utils/resumableThreads.ts";
import { useHomeState, useSourceFreshness } from "./hooks/useHomeState.ts";
import { useHomeCommands } from "./hooks/useHomeCommands.ts";
import { useMorningOffer } from "./hooks/useMorningOffer.ts";
import type { HomeOffers } from "./shared/types/homeActions.ts";
import { acceptGeneration, type Freshness } from "./utils/homeState.ts";
import {
  TIDY_IDLE,
  addTidyRefs,
  answerTidyDefaults,
  answerTidyQuestion,
  cancelTidy,
  clearTidyOnEmpty,
  createTidyStream,
  dropTidyQuestion,
  dropTidyRef,
  failTidy,
  finishRestructure,
  finishTidy,
  isTidyShortcut,
  pickTidyRef,
  placeTidyChipAtEnd,
  restoreTidyChip,
  seeTidyChip,
  settleTidyClash,
  setTidyFrame,
  startRestructure,
  startTidy,
  tidyAnnouncement,
  tidyFillOffset,
  tidyFrameChoice,
  tidyFrameText,
  tidyOutcome,
  tidyShortcutLabel,
  toggleTidy,
  undoTidy,
  type TidyClashChip,
  type TidyDone,
  type TidyFinished,
  type TidyFrame,
  type TidyGuardHit,
  type TidyState,
  type TidyStream,
  type TidyStreaming,
  type TidyTrailer,
  type TidyVersion
} from "./utils/promptTidy.ts";
import { applyThreadNameUpdates } from "./utils/threadNames.ts";
import { clearQuestionDraft, migrateQuestionDraft } from "./utils/questionDrafts.ts";
import { AnswerUnconfirmed, holdsSend, settleAnswer, useHeldAnswer } from "./utils/replyArrival.ts";
import { markDistillOfferDismissed, shouldOfferDistill } from "./utils/distillOffer.ts";
import {
  getNotificationPermission,
  inPhoneApp,
  lookingAtThread,
  readNotificationsEnabled,
  shouldFireDesktopNotification,
  showRunNotification,
  type NotificationMoment
} from "./utils/notifications.ts";
import { isRecoverableRunError, type RunErrorAction } from "./utils/runErrors.ts";
import { readSidebarCollapsed, readSidebarWidth, toggleSidebarCollapsed, writeSidebarCollapsed, writeSidebarWidth } from "./utils/sidebarRail.ts";
import { SidebarResizeHandle } from "./components/SidebarResizeHandle.tsx";
import { examplePrompts, sampleTask } from "./utils/firstRun.ts";
import { hapticFor, hasNativeApp, prepareHaptic } from "./utils/haptics.ts";
import { PointNoteLayer } from "./components/PointNoteLayer.tsx";
import { applyStreamEventToMessage } from "./utils/streamReducer.ts";
import { useThreadDensity } from "./hooks/useThreadDensity.ts";
import { useAppCommands } from "./hooks/useAppCommands.ts";
import { useMediaQuery } from "./hooks/useMediaQuery.ts";
import { useNativeSidebar } from "./hooks/useNativeSidebar.ts";
import { useTitlebarRow } from "./hooks/useTitlebarRow.ts";
import { nextDensity, stepPhrase } from "./utils/turnAnatomy.ts";
import { CHAIN_PRESETS } from "./utils/format.ts";
import { answersPromptKey } from "./utils/questionCard.ts";
import { DensityToggle } from "./components/thread/DensityToggle.tsx";
import { ThreadTitleMenu } from "./components/calm/ThreadTitleMenu.tsx";
import { CalmStatus, CalmStatusHostsContext, type CalmStatusHosts } from "./components/calm/CalmStatus.tsx";
import { HomeSlotLine, HomeStory } from "./components/calm/HomeStory.tsx";
import { briefDay, homeStory, type HomeStoryCommand } from "./utils/homeStory.ts";
import { PhoneHomeView, RunningLine } from "./components/calm/PhoneHome.tsx";
import { failureHeld, phoneHome, type AttentionItem } from "./utils/homeAttention.ts";
import { openRoute } from "./components/MacInbox.tsx";
import { WAIT_CALM_QUIET_MS } from "./utils/waitingTimeline.ts";
import { engineUsageNotice, usageSignal } from "./utils/usageWarning.ts";
import { calmStatus } from "./utils/calmStatus.ts";
import { composeReturn, returnAnimates, type ReturnOutcome } from "./utils/returnResult.ts";
import { useReturnResult } from "./utils/useReturnResult.ts";
import { showCalmContext, showCalmTidy } from "./utils/calmBar.ts";
import { bannerRepeatsCard, failureIsCurrent, heldFailureId, showsHeldFailure, type RecoveryCapability } from "./utils/calmRecovery.ts";
import { defaultHandoffTarget, engineCapability, holdsDispatch, readyAlternatives, type AlternativeEngine, type EngineCapability } from "./utils/engineCapability.ts";
import { engineName } from "./utils/plainReason.ts";
import { EngineHold } from "./components/EngineHold.tsx";
import { applyTabPresence, deriveTabPresence, pageTitle, placeName } from "./utils/tabPresence.ts";
import {
  mergeActiveRunLists,
  mergeFetchedMessagesWithLive,
  type ActiveThreadRun
} from "./utils/threadSessions.ts";
import { SheetGrabber } from "./components/SheetGrabber.tsx";
import type { MessageSearchHit } from "./shared/api/search.ts";
import { findPassage, markPassage } from "./utils/passageJump.ts";
import { reduceMotion } from "./utils/a11yFlags.ts";
import { coerceTidyFrameChoice, kickoffDecisions, type ProjectStart, type TidyFrameChoice } from "@luka-ai-hub/core/tidyFrame";
import { type AttachmentDraftRecord, type MessageAttachmentReceipt, type QueuedFollowUp } from "@luka-ai-hub/core/attachments";

const LAST_THREAD_KEY = "luka_last_thread_id";
/** Voice notes this long get a Tidy-up offer (ADR 0021). */
const VOICE_TIDY_MIN_WORDS = 25;
/** The message field's type and padding; Tidy up's stream lies over it with the same ones. */
const COMPOSER_TEXT = "px-4 pb-1 pt-3.5 text-input leading-[1.5] sm:text-title";
/** Who a failed turn can be handed to from its card. Codex stays a choice made in the picker. */

/** Home B's one hint, word for word (ADR 0067). */
const HOME_PLACEHOLDER = "Describe a task or ask a question";
/** Soot's pose for Home B's story: the raised hand only for Needs you. */
const HOME_POSE = { idle: "idle", needs: "waiting", failed: "dizzy", working: "thinking" } as const;
/** The calm bar's one-line field: 15 px text, 34 px tall like the buttons beside it. */
const CALM_COMPOSER_TEXT = "px-0 py-[6px] text-title composer-type leading-[22px]";

function pendingBatch(messages: readonly ThreadMessage[]) {
  const latest = messages.findLast(m => m.role === "user" || m.role === "assistant");
  const meta = latest?.metadata;
  return latest?.role === "assistant" && meta?.questions?.length && !meta.questionAnswers &&
    !meta.questionSupersededBy && !meta.error && !meta.interrupted && !meta.cancelled ? latest : undefined;
}

function pendingQuestionCount(messages: readonly ThreadMessage[]): number {
  return pendingBatch(messages)?.metadata?.questions?.length ?? 0;
}

function getSavedLastThreadId(): string | null {
  try {
    return localStorage.getItem(LAST_THREAD_KEY);
  } catch {
    return null;
  }
}

function saveLastThreadId(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_THREAD_KEY, id);
    else localStorage.removeItem(LAST_THREAD_KEY);
  } catch {
    // Ignore storage errors
  }
}

/** Before the first poll: not the same as "no thread has a status". */
const NO_STATUSES: ReadonlyMap<string, ThreadStatusView> = new Map();

export function App() {
  useMobileViewport();
  const canAutoReloadRef = useRef(true);
  // ADR 0028: only reload stale build when idle and no unsaved composer drafts exist.
  useReloadOnNewBuild(() => canAutoReloadRef.current);
  const [openedBriefDate, setOpenedBriefDate] = useState(() => briefDateFromSearch(window.location.search));
  // A dated brief or a project push opens Home rather than the last thread.
  const [openedProject] = useState(() => projectFromSearch(window.location.search));
  const opensOnHome = Boolean(openedBriefDate || openedProject);
  const { autoRunState, setAutoRunState, setAutoRunLink, autoRunSheetOpen, setAutoRunSheetOpen, autoRunLink, openAutoRunInput, setAutoRunSeed, autoRunSeed } = useAutoRunState();
  // The card's "Sign in" (no agent is signed in) opens the usage popover.
  const [usageOpenSignal, setUsageOpenSignal] = useState(0);
  // Where the running turn draws its one step, in the calm status slot (ADR 0066 decision 2).
  const [calmHosts, setCalmHosts] = useState<CalmStatusHosts>({ step: null, stall: null });
  const [calmContextOpen, setCalmContextOpen] = useState(false);
  // Calm UI: which failed turn's card has its hand-off details open, and who would continue.
  const [recoveryHandoffOpen, setRecoveryHandoffOpen] = useState<{ messageId: string; target?: AlternativeEngine } | null>(null);
  // The iPhone app with its bar keeps the phone layout when it turns (ADR 0075 F69).
  const [phoneDevice] = useState(() => hasNativeNav());
  const narrow = useMediaQuery("(max-width: 899.98px)") || phoneDevice;
  const phoneWidth = useMediaQuery("(max-width: 767.98px)") || phoneDevice;
  // A wide window is always Calm (slice 20b); the switch only changes the iPhone and a narrow window.
  const calmUi = useCalmUi();
  const calmSwitchable = useCalmUiSwitchable();
  const phone = calmUi && phoneWidth && calmPhoneSupported();
  // Home and its sheets keep one editor and the same command owners on both surfaces.
  const workspaceHome = !narrow || phone;
  const [reopenHome] = useState(
    () => isIphoneApp() && !threadIdFromSearch(window.location.search) && reopensOnHome(readLeftAt(), Date.now(), reopenLimitMs(), null, phone)
  );
  const initialSavedThreadId = useMemo(
    () => (opensOnHome ? null : (threadIdFromSearch(window.location.search) ?? (reopenHome ? null : getSavedLastThreadId()))),
    [opensOnHome, reopenHome]
  );
  const { theme, soundEnabled, mascotLabAllowed, toggleTheme, toggleSound, setMascotLabOpen, openMascotLab, setCraftLabOpen, titleLongPress, titleLongPressFired, craftLabOpen, mascotLabOpen } = useSettings();
  const [booting, setBooting] = useState(true);
  const [identity, setIdentity] = useState<AuthIdentity | null>(null);
  const [authBlocked, setAuthBlocked] = useState(false);

  const [workspaces, setWorkspaces] = useState<WorkspaceWithMeta[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredRepo[]>([]);
  const [threads, setThreads] = useState<ThreadRecord[]>([]);

  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>("global");
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => initialSavedThreadId);
  const linkRequest = useRef(0);
  const [workspaceRoute, setWorkspaceRoute] = useState<MacRoute | null>(() =>
    !workspaceHome ? null : openedBriefDate ? {view:"inbox", key:"brief"} : openedProject ? {view:"company", id:openedProject} : null);
  const workspaceRouteRef = useRef(workspaceRoute);
  workspaceRouteRef.current = workspaceRoute;
  const inboxPosition = useRef<InboxPosition>({});
  useEffect(() => { if (!workspaceHome) setWorkspaceRoute(null); }, [workspaceHome]);
  const [requestedMode, setViewMode] = useState<"hub" | "thread">(() =>
    initialSavedThreadId ? "thread" : "hub"
  );
  const viewMode = workspaceHome ? "thread" : requestedMode;
  const [threadsAwaitingReply, setThreadsAwaitingReply] = useState<ReadonlySet<string>>(new Set());
  // ADR 0038: the first open question per waiting thread, for the sidebar's "Asks:" line.
  const [threadQuestions, setThreadQuestions] = useState<ReadonlyMap<string, { question: string; askedAt: string }>>(
    () => new Map()
  );
  const [messagesByThread, setMessagesByThread] = useState<Record<string, ThreadMessage[]>>({});
  const [runsByThread, setRunsByThread] = useState<Record<string, ActiveThreadRun>>({});
  const [threadLoads, setThreadLoads] = useState<
    Record<string, { status: "loading" } | { status: "error"; message: string; unreached?: boolean } | undefined>
  >({});
  const [draftsByThread, setDraftsByThread] = useState(loadComposerDrafts);
  const [sendingByThread, setSendingByThread] = useState<ReadonlySet<string>>(() => new Set());
  const [errorsByThread, setErrorsByThread] = useState<Record<string, string | null>>({});
  const [compactingByThread, setCompactingByThread] = useState<Record<string, boolean>>({});
  const [chainsByThread, setChainsByThread] = useState<Record<string, ActiveChainState | null>>({});
  const [batonByThread, setBatonByThread] = useState<Record<string, ThreadBatonState>>({});
  const batonByThreadRef = useRef<Record<string, ThreadBatonState>>({});
  batonByThreadRef.current = batonByThread;
  const [batonBusy, setBatonBusy] = useState(false);
  const [pollingDrop, setPollingDrop] = useState(false);
  const [researchByThread, setResearchByThread] = useState<
    Record<string, { runs: ResearchRunRecord[]; weeklyRuns: number }>
  >({});
  const researchByThreadRef = useRef<
    Record<string, { runs: ResearchRunRecord[]; weeklyRuns: number }>
  >({});
  researchByThreadRef.current = researchByThread;
  const [collectingResearchId, setCollectingResearchId] = useState<string | null>(null);

  const [selectedAgentByThread, setSelectedAgentByThread] = useState<Record<string, string>>({});
  const [selectedPersona, setSelectedPersona] = useState<string>("pm");
  const [personas, setPersonas] = useState<PersonaInfo[]>([]);
  // The persona engine picked before the first message creates the thread.
  const [draftPersonaEngine, setDraftPersonaEngine] = useState<PersonaEngine | null>(null);
  const [pendingGrokRequests, setPendingGrokRequests] = useState<GrokRequestRecord[]>([]);
  const pendingGrokRequestsRef = useRef<GrokRequestRecord[]>([]);
  pendingGrokRequestsRef.current = pendingGrokRequests;

  const { setContextData, setDecisions, setDecisionsSource, setLessons, setLessonsSource, setReviewItems, setBrainSyncStatus, setDistillOfferTick, setCaptureDraft, setCaptureModalOpen, setBrainSyncBusy, setLastBrainSyncResult, distillBusy, setDistillBusy, setReviewSheetTarget, setDistillSheetOpen, reviewLoadSeqRef, distillOfferTick, reviewItems, setDecisionModalTopic, setDecisionModalOpen, brainSyncStatus, brainSyncBusy, lastBrainSyncResult, contextData, decisions, lessons, decisionsSource, lessonsSource, captureModalOpen, captureDraft, decisionModalOpen, decisionModalTopic, distillSheetOpen, reviewSheetTarget } = useBrainState();
  const [outputs, setOutputs] = useState<RunOutputRecord[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(null);
  // One selected comparison per thread. The badge, overview and review all read it (ADR 0058).
  const { lookAtChanges, setScopeByThread, setMainFolderByThread, reloadChanges, changesRef, reloadThreadChanges, threadChanges, selectedChanges, gitStatus, changesScope, shownChanges, mainFolder, gitError } = useChangesState({ activeThreadId, workspaces, activeWorkspaceId, viewMode, threads });

  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "info" | "error"; action?: { label: string; run: () => void } } | null>(null);
  const [spoken, setSpoken] = useState("");
  const spokenTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Adaptive Layout Drawers & Modals
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth);
  // The rail toggle springs the width (ADR 0048 E1); dragging the edge and key presses are instant.
  const sidebarRef = useRef<HTMLElement | null>(null);
  const titlebarRow = useTitlebarRow();
  // In the Mac app macOS draws the sidebar and this page leaves its width free (ADR 0048 F3).
  const nativeSidebar = useNativeSidebar({
    collapsed: sidebarCollapsed || narrow,
    width: sidebarWidth,
    onChange: (collapsed, width) => {
      setSidebarCollapsed(collapsed);
      writeSidebarCollapsed(collapsed);
      if (collapsed) return;
      setSidebarWidth(width);
      writeSidebarWidth(width);
    }
  });
  useSpringSize(sidebarRef, sidebarCollapsed ? (nativeSidebar.native ? 0 : 48) : sidebarWidth, sidebarCollapsed);
  // The inspector (ADR 0048 D1): open state, width and view remembered per project.
  const {
    setDiffInitialFile, setDiffDrawerOpen, inspector, inspectorLayoutMode, setMobileInspectorOpen,
    diffDrawerOpen, mobileInspectorOpen, desktopInspectorOpen: inspectorWanted, setTransientInspectorOpen,
    closeMobileInspector, inspectorSheetRoot, diffInitialFile,
    inspectorItem, setInspectorItem, inspectorItemExpanded, setInspectorItemExpanded,
    fromReply, setFromReply, returnPointRef, clearInspectorSource, openedFile, setOpenedFile, leavingFile
  } = useInspectorShellState({ activeWorkspaceId });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  /** The iPhone app's project sheet: a project's threads and New thread. */
  const [projectSheetId, setProjectSheetId] = useState<string | null>(null);
  usePrewarmNativeSheet();
  const restorePhoneFocus = (inspector: boolean) => (event: Event) => {
    if (!phone) return;
    event.preventDefault();
    if (document.querySelector('[role="dialog"][data-state="open"]')) return;
    const target = homeB ? '[aria-label="Open projects and threads"],[data-phone-settings]' :
      inspector ? '[aria-label^="Open inspector"]' : '[data-craft="title-menu"]';
    document.querySelector<HTMLElement>(target)?.focus({preventScroll:true});
  };
  const [handoffDrafts, setHandoffDrafts] = useState<Record<string, { intent: HandoffIntentMode; brief?: string }>>({});
  const [commandOpen, setPaletteOpen] = useState(false);
  const paletteInvoker = useRef<HTMLElement | null>(null);
  const paletteState = useRef(false);
  const setCommandOpen = useCallback((value: boolean | ((was: boolean) => boolean)) => {
    const next = typeof value === "function" ? value(paletteState.current) : value;
    if (next && !paletteState.current) paletteInvoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    paletteState.current = next;
    setPaletteOpen(next);
  }, []);
  /** The review chain the palette asks a goal for; null = the command list. */
  const [commandChain, setCommandChain] = useState<string | null>(null);
  const [previewOutput, setPreviewOutput] = useState<RunOutputRecord | null>(null);
  const [markdownFile, setMarkdownFile] = useState<{ relPath: string; absPath: string } | null>(null);
  // Calm slice 10a: how current the activity poll is, for Home's one state. Off with Calm UI off.
  const { freshness: activityFreshness, note: noteActivity } = useSourceFreshness(calmUi);
  // Calm slice 10c: the hub's one-tap answers and retries, and this device's commands for them.
  const homeCommands = useHomeCommands(calmUi);
  const noteHomeOffers = homeCommands.noteOffers;
  // The activity poll and the return check both answer /api/runs/active: an older answer that
  // lands after a newer one is dropped (ADR 0067, "reject older updates").
  const activityGenRef = useRef(0);
  const activityAppliedRef = useRef(0);
  // Mac Calm has five controls. Phone B negotiates its own four-control editor below.
  const calmThread = !narrow && viewMode === "thread";
  // Home B (ADR 0067): the draft without a thread is Home. Inbox overlays the same editor.
  const homeB = workspaceHome && !activeThreadId;
  const [activeRuns, setActiveRuns] = useState<RunSnapshot[]>([]);
  const [capacityBusyId, setCapacityBusyId] = useState<string | null>(null);
  const [dismissedCapacityKeys, setDismissedCapacityKeys] = useState<string[]>(() => loadDismissedCapacityKeys());
  const [dismissedNudgeKey, setDismissedNudgeKey] = useState<string | null>(null);
  const [dismissedColdKey, setDismissedColdKey] = useState<string | null>(null);
  /** When each browser-kept follow-up was first queued: saving again must not make an old one young. */
  const queuedTextsSavedAtRef = useRef(new Map<string, number>());
  // Follow-ups without files come back after a reload (they are kept in this browser).
  const [queuedPrompts, setQueuedPrompts] = useState<QueuedPrompt[]>(() => {
    const restored = loadQueuedTexts(safeLocalStorage());
    queuedTextsSavedAtRef.current = restored.savedAt;
    return restored.items;
  });
  /** The first look at the hub's running turns is back: before that a restored follow-up must wait. */
  const [runsKnown, setRunsKnown] = useState(false);
  // Publish queue transitions before releasing the send guard so an older effect cannot resend an item.
  const queuedPromptsRef = useRef<QueuedPrompt[]>(queuedPrompts);
  const updateQueuedPrompts = useCallback((update: (current: QueuedPrompt[]) => QueuedPrompt[]) => {
    const next = update(queuedPromptsRef.current);
    if (next === queuedPromptsRef.current) return;
    queuedPromptsRef.current = next;
    setQueuedPrompts(next);
  }, []);
  useEffect(() => {
    saveQueuedTexts(safeLocalStorage(), queuedPrompts, queuedTextsSavedAtRef.current);
  }, [queuedPrompts]);
  /** Follow-ups with files that already left the queue here: an older answer cannot bring one back. */
  const goneFollowUpsRef = useRef(new Set<string>());
  /** When a follow-up with files may go out by itself from this page (ms). */
  const followUpNotBeforeRef = useRef(new Map<string, number>());
  const [queueTick, setQueueTick] = useState(0);
  const applyStoredFollowUps = useCallback((stored: readonly QueuedFollowUp[], askedAt: number) => {
    updateQueuedPrompts((prev) => mergeStoredFollowUps(prev, stored, { gone: goneFollowUpsRef.current, askedAt, now: Date.now() }));
  }, [updateQueuedPrompts]);
  const dropFollowUp = useCallback((id: string) => {
    goneFollowUpsRef.current.add(id);
    followUpNotBeforeRef.current.delete(id);
    updateQueuedPrompts((prev) => prev.filter((q) => q.id !== id));
  }, [updateQueuedPrompts]);
  const sendingQueueRef = useRef(new Map<string, string>());
  const [sendingQueue, setSendingQueue] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [stoppingThreads, setStoppingThreads] = useState<ReadonlySet<string>>(() => new Set());
  const [recentlyFinishedThreadId, setRecentlyFinishedThreadId] = useState<string | null>(null);
  const [unreadDoneThreadIds, setUnreadDoneThreadIds] = useState<Set<string>>(() => new Set());
  const [unseenUpdates, setUnseenUpdates] = useState<UnseenThreadUpdate[]>([]);
  /** The hub's five-state thread status (ADR 0048 A5); absent = idle. */
  const [threadStatuses, setThreadStatuses] = useState<ReadonlyMap<string, ThreadStatusView>>(NO_STATUSES);
  /** Set below by `useReturnResult`: a run that ended here while Luka was away. */
  const noteRunEndRef = useRef<(threadId: string, outcome: ReturnOutcome) => void>(() => undefined);
  const [pendingReviewItems, setPendingReviewItems] = useState<PendingReviewSummary[]>([]);
  const pendingReviewRef = useRef(new Set<string>());
  /** With `terms`, a message search opened it: the passage that says them is marked (F29). */
  const pendingJumpMessageRef = useRef<{ threadId: string; messageId: string; terms?: string[] } | null>(null);
  const reviewedAckRef = useRef<string | null>(null);
  const [errorThreadIds, setErrorThreadIds] = useState<Set<string>>(() => new Set());

  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;
  const activeThreadIdRef = useRef(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const messagesByThreadRef = useRef<Record<string, ThreadMessage[]>>(messagesByThread);
  const runsByThreadRef = useRef<Record<string, ActiveThreadRun>>(runsByThread);
  const threadsRef = useRef<ThreadRecord[]>(threads);
  threadsRef.current = threads;
  // The iPhone app's bar (ADR 0073 NavA): set further down, read by the callbacks above it.
  const navRef = useRef({
    active: false,
    destination: "home" as ReturnType<typeof phoneDestination>,
    transition: (apply: () => void) => apply()
  });
  /** Where Back from the thread goes, and the Projects page to return to. */
  const [navSource, setNavSource] = useState<"home" | "projects">("home");
  const navSourceRef = useRef(navSource);
  navSourceRef.current = navSource;
  const projectsReturnRef = useRef<MacRoute | null>(null);
  const selectedAgentByThreadRef = useRef<Record<string, string>>(selectedAgentByThread);
  selectedAgentByThreadRef.current = selectedAgentByThread;
  const wsLoadSeqRef = useRef(0);
  const lastLoadedWsRef = useRef<{ wsId: string; at: number } | null>(null);
  const threadLoadSeqRef = useRef<Record<string, number>>({});
  const lastGitRefreshRef = useRef<Record<string, number>>({});
  const stoppingRunsRef = useRef(new Map<string, string>());
  const focusResumedThreadRef = useRef(false);
  const resumedQuestionRef = useRef<{ threadId: string; focus: boolean } | null>(null);
  const prevActiveRunsRef = useRef<RunSnapshot[]>([]);
  const lastPollSigRef = useRef<string>("");
  const selectThreadRef = useRef<(thread: ThreadRecord) => Promise<void>>(async () => undefined);
  const [alwaysEdit, setAlwaysEdit] = useState(false);
  const [attachmentsEnabled, setAttachmentsEnabled] = useState(false);
  const [filesInReply, setFilesInReply] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const sendingKeysRef = useRef(new Set<string>());
  // iPhone app: a selection tick when a menu item or option is picked (ADR 0023).
  useEffect(() => {
    if (!hasNativeApp()) return;
    const onClick = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target.closest('[role^="menuitem"], [role="option"], [role="tab"]') : null;
      if (el && el.getAttribute("aria-disabled") !== "true") hapticFor("select");
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // The composer buddy holds still while Luka types (ADR 0023).
  const [composerTyping, setComposerTyping] = useState(false);
  const composerTypingTimerRef = useRef<number | null>(null);
  const markComposerTyping = useCallback(() => {
    noteTyping();
    setComposerTyping(true);
    if (composerTypingTimerRef.current !== null) window.clearTimeout(composerTypingTimerRef.current);
    composerTypingTimerRef.current = window.setTimeout(() => setComposerTyping(false), 1500);
  }, []);

  // Calm 10b: with Calm UI a new thread's draft is the project's own, keyed like its files.
  const draftKey = resolveDraftKey({ calm: calmUi, threadId: activeThreadId, workspaceId: activeWorkspaceId, drafts: draftsByThread });
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const draftUnbound = isUnboundDraft(draftKey, calmUi);
  const { pendingCaretRef, setPromptForKeyRef, setPictureSecretApprovals, activeStripKeyRef, attachmentStripsRef, setAttachmentStripsByKey, scheduleAttachmentDraftSyncRef, attachmentDraftRevisionRef, attachmentDraftSyncedRef, attachmentDraftTargetRef, attachmentPromptKeyRef, hydratedAttachmentDraftKeysRef, attachmentStripKey, setHeavySendPrompt, attachmentStripHandlers, approvedHeavyKeyRef, setDestinationPrompt, attachmentPreview, pictureSecretApprovalsRef, isMobileUploadRef, stripHere, pictureSecretApprovals, setAttachmentPreview, setAttachmentPreviewLoading, openThreadWorkspaceId, hasFiles, attachmentUploadManagerRef, setMobileUploadPrompt, requestReselectRef, reselectItemIdRef, reselectInputRef, photosInputRef, cameraInputRef, filesInputRef, setMissingBytesKey, missingBytesKey, attachmentPreviewLoading, destinationPrompt, heavySendPrompt, mobileUploadPrompt } = useAttachmentStrip({ activeThreadId, activeWorkspaceId, draftKey, threads, attachmentsEnabled });

  const prompt = draftsByThread[draftKey] ?? "";
  useLayoutEffect(() => {
    const pending = pendingCaretRef.current;
    if (!pending || pending.key !== draftKey) return;
    pendingCaretRef.current = null;
    const el = composerRef.current;
    if (!el) return;
    try {
      el.setSelectionRange(pending.caret, pending.caret);
    } catch {
      // Ignore selection errors when textarea is unmounted or covered
    }
  }, [prompt, draftKey]);
  const sending = sendingByThread.has(draftKey);
  const messages = useMemo(
    () => (activeThreadId ? (messagesByThread[activeThreadId] ?? []) : []),
    [activeThreadId, messagesByThread]
  );
  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );
  const activeViewKey = !booting && viewMode === "thread" ? activeThreadId : null;
  const {
    onHistoryMount,
    hasSavedPosition,
    scrollRef: mainScrollRef,
    contentRef: threadContentRef,
    isPinned: isNearBottom,
    placePrompt,
    jumpToLatest,
    saveScrollPosition,
    forgetScrollPosition,
    navigateToHistory,
    preserveAnchorDuringToggle,
    holdInPlace,
    letGo
    // A job's page reads from the top and stays where Luka left it.
  } = useThreadScrollLock(activeThread?.autoRunId ? null : activeViewKey, activeThread?.autoRunId ? 0 : messages.length, {
    live: Boolean(activeViewKey && runsByThread[activeViewKey]),
    touch: phoneDevice
  });
  const { density, setDensity } = useThreadDensity(activeViewKey);
  const threadLoad = activeThreadId ? threadLoads[activeThreadId] : undefined;
  const awaitingHistory = Boolean(threadLoad && activeThreadId && messagesByThread[activeThreadId] === undefined);
  const activeThreadRun = activeThreadId ? runsByThread[activeThreadId] : undefined;
  const busy = Boolean(activeThreadRun);
  const streamingMessageId = activeThreadRun?.streamingMessageId ?? null;
  const activeRunId = activeThreadRun?.runId ?? null;
  const stopping = Boolean(activeThreadId && stoppingThreads.has(activeThreadId));
  const anyRunBusy = useMemo(
    () => Object.keys(runsByThread).length > 0 || activeRuns.length > 0,
    [runsByThread, activeRuns.length]
  );
  const combinedActiveRuns = useMemo(
    () => mergeActiveRunLists(activeRuns, runsByThread),
    [activeRuns, runsByThread]
  );
  const compacting = activeThreadId ? Boolean(compactingByThread[activeThreadId]) : false;
  const activeChain = activeThreadId ? (chainsByThread[activeThreadId] ?? null) : null;
  const error = globalError ?? (activeThreadId ? (errorsByThread[activeThreadId] ?? null) : null);

  const setError = useCallback((msg: string | null) => {
    setGlobalError(msg);
  }, []);

  const setThreadError = useCallback((threadId: string | null | undefined, msg: string | null) => {
    if (!threadId) {
      setGlobalError(msg);
      return;
    }
    setErrorsByThread((prev) => ({ ...prev, [threadId]: msg }));
  }, []);

  const clearDisplayedError = useCallback(() => {
    setGlobalError(null);
    const tid = activeThreadIdRef.current;
    if (tid) {
      setErrorsByThread((prev) => ({ ...prev, [tid]: null }));
    }
  }, []);

  const updateThreadMessages = useCallback(
    (threadId: string, updater: (cur: ThreadMessage[]) => ThreadMessage[]) => {
      const next = updater(messagesByThreadRef.current[threadId] ?? []);
      messagesByThreadRef.current = { ...messagesByThreadRef.current, [threadId]: next };
      setMessagesByThread(messagesByThreadRef.current);
    },
    []
  );

  const setThreadRun = useCallback((threadId: string, run: ActiveThreadRun) => {
    runsByThreadRef.current = { ...runsByThreadRef.current, [threadId]: run };
    setRunsByThread(runsByThreadRef.current);
  }, []);

  const updateThreadRunInfo = useCallback(
    (
      threadId: string,
      streamingMessageId: string,
      patch: Partial<Pick<ActiveThreadRun, "runId" | "userMessageId" | "streamingMessageId">>
    ) => {
      const cur = runsByThreadRef.current[threadId];
      if (!cur || cur.streamingMessageId !== streamingMessageId) return;
      runsByThreadRef.current = {
        ...runsByThreadRef.current,
        [threadId]: { ...cur, ...patch }
      };
      setRunsByThread(runsByThreadRef.current);
    },
    []
  );

  const clearStopping = useCallback((threadId: string, runId: string | null) => {
    const stoppingRuns = stoppingRunsRef.current;
    if (!runId || stoppingRuns.get(threadId) !== runId) return;
    stoppingRuns.delete(threadId);
    setStoppingThreads(new Set(stoppingRuns.keys()));
  }, []);

  const clearThreadRun = useCallback((threadId: string, streamingMessageId: string) => {
    const cur = runsByThreadRef.current[threadId];
    if (!cur || cur.streamingMessageId !== streamingMessageId) return;
    const next = { ...runsByThreadRef.current };
    delete next[threadId];
    runsByThreadRef.current = next;
    setRunsByThread(next);
    clearStopping(threadId, cur.runId);
  }, [clearStopping]);

  const setSelectedAgentForThread = useCallback(
    (threadId: string | null | undefined, agent: string) => {
      const key = threadId ?? draftKeyRef.current;
      setSelectedAgentByThread((prev) => {
        if (prev[key] === agent) return prev;
        const next = { ...prev, [key]: agent };
        selectedAgentByThreadRef.current = next;
        return next;
      });
    },
    []
  );

  const getAgentForThread = useCallback(
    (thread: ThreadRecord) =>
      selectedAgentByThreadRef.current[thread.id] ?? thread.activeAgent ?? "claude",
    []
  );

  const saveCurrentScrollState = useCallback(() => {
    const threadId = activeThreadIdRef.current;
    if (threadId && viewModeRef.current === "thread") saveScrollPosition(threadId);
  }, [saveScrollPosition]);

  const setPromptForKey = useCallback((key: string, nextVal: string | ((cur: string) => string)) => {
    setDraftsByThread((prev) => {
      const current = prev[key] ?? "";
      const resolved = typeof nextVal === "function" ? nextVal(current) : nextVal;
      if (current === resolved) return prev;
      const next = { ...prev };
      if (resolved) next[key] = resolved;
      else delete next[key];
      return next;
    });
  }, []);

  setPromptForKeyRef.current = setPromptForKey;

  const draftsByThreadRef = useRef(draftsByThread);
  draftsByThreadRef.current = draftsByThread;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      saveComposerDrafts(draftsByThreadRef.current);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [draftsByThread]);
  useEffect(() => {
    const flush = () => saveComposerDrafts(draftsByThreadRef.current);
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, []);

  const setPrompt = useCallback(
    (nextVal: string | ((cur: string) => string)) => {
      setPromptForKey(draftKeyRef.current, nextVal);
    },
    [setPromptForKey]
  );

  const setActiveChainForThread = useCallback(
    (
      threadId: string,
      next: ActiveChainState | null | ((cur: ActiveChainState | null) => ActiveChainState | null)
    ) => {
      setChainsByThread((prev) => {
        const cur = prev[threadId] ?? null;
        const resolved = typeof next === "function" ? next(cur) : next;
        return { ...prev, [threadId]: resolved };
      });
    },
    []
  );

  const handleToggleSidebarRail = useCallback(() => {
    setSidebarCollapsed((prev) => toggleSidebarCollapsed(prev));
  }, []);

  const handleEditResend = useCallback(
    (content: string, files?: MessageAttachmentReceipt[]) => {
      setPrompt(content);
      if (files) {
        const restoredApprovals = files.flatMap((r) =>
          r.image?.engine ? pictureSecretApprovalsFromReceipts([r], r.image.engine) : []
        );
        if (restoredApprovals.length > 0) {
          setPictureSecretApprovals((prev) => Array.from(new Set([...prev, ...restoredApprovals])));
        }
        const key = activeStripKeyRef.current;
        updateStripMapForKey(key, (cur) => putTilesFirst(cur, tilesFromReceipts(files, newTileId)), attachmentStripsRef, setAttachmentStripsByKey);
        scheduleAttachmentDraftSyncRef.current(key);
      }
      focusNativeComposer();
      window.setTimeout(() => {
        const el = composerRef.current;
        if (!el) return;
        el.focus();
        const len = content.length;
        try {
          el.setSelectionRange(len, len);
        } catch {
          // Ignore selection errors on unsupported elements
        }
      }, 0);
    },
    [setPrompt]
  );

  /** An engine asked to read earlier files (ADR 0064 decision 15): they join his draft, nothing is sent. */
  const handleAddEarlierFiles = useCallback((files: MessageAttachmentReceipt[]) => {
    const key = activeStripKeyRef.current;
    updateStripMapForKey(key, (cur) => putTilesFirst(cur, tilesFromReceipts(files, newTileId)), attachmentStripsRef, setAttachmentStripsByKey);
    scheduleAttachmentDraftSyncRef.current(key);
  }, []);

  // `quiet`: the screen already shows the change (a queued chip, a stopped footer, the handoff
  // line), so nothing covers it; a screen reader still hears it once (ADR 0075 F38).
  const showToast = useCallback((message: string, tone: "success" | "info" | "error" | "quiet" = "info", action?: { label: string; run: () => void }) => {
    if (tone === "quiet") {
      if (spokenTimerRef.current !== null) window.clearTimeout(spokenTimerRef.current);
      setSpoken(message);
      spokenTimerRef.current = window.setTimeout(() => {
        setSpoken("");
        spokenTimerRef.current = null;
      }, 3200);
      return;
    }
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast({ message, tone, ...(action ? { action } : {}) });
    // An action (Undo) stays long enough to reach for it.
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, action ? 6000 : tone === "error" ? 5500 : 3200);
  }, []);

  const showBriefVerdictSaved = useCallback((message: string) => {
    showToast(message, "success");
  }, [showToast]);

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    if (spokenTimerRef.current !== null) window.clearTimeout(spokenTimerRef.current);
  }, []);

  // Apply Monochrome Studio Dark Graphite / Light Mode tokens

  const mountHistory = useRef<MountHistory>(null);
  useEffect(() => {
    function selectHistory(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "a" || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable],[role=dialog]')) return;
      mountHistory.current?.();
    }
    window.addEventListener("keydown", selectHistory);
    return () => window.removeEventListener("keydown", selectHistory);
  }, []);
  const { prompts, activePrompt, jumpToPrompt } = usePromptJump({
    mountHistory,
    scrollRef: mainScrollRef,
    threadKey: activeViewKey,
    messages,
    navigateToHistory,
    jumpToLatest
  });

  const activeWorkspace = useMemo(
    () =>
      workspaces.find((w) => w.id === activeWorkspaceId) ??
      workspaces[0] ?? {
        id: "global",
        name: "Global Brain",
        path: "~/luka-brain",
        kind: "brain" as const,
        defaultAgent: "claude",
        createdAt: "",
        updatedAt: "",
        summary: {
          stateHeadline: "",
          openQuestionsCount: 0,
          ideasCount: 0,
          adrsCount: 0,
          decisionsCount: 0,
          lessonsCount: 0,
          lastUpdated: null
        },
        pendingGrokCount: 0,
        gitChangedCount: 0
      },
    [workspaces, activeWorkspaceId]
  );

  /** Auto-run threads stay out of every list; the supervisor is their home (ADR 0027). */
  const visibleThreads = useMemo(() => threads.filter((t) => !t.autoRunId), [threads]);
  /** The job behind this thread: its page shows the result first, the conversation under Details. */
  const jobPage = useAutoRunPage(activeThread?.autoRunId ?? null, autoRunState);
  const activeAutoRun = jobPage?.run;

  /** Grok Bot is off unless the server registers it (HUB_GROK_BOT=on). Unknown until telemetry loads. */
  const grokBotOff = telemetry ? !telemetry.agents.some((a) => a.id === "grok") : false;

  const selectedAgent = useMemo(() => {
    const pick =
      (activeThreadId && selectedAgentByThread[activeThreadId]) ||
      activeThread?.activeAgent ||
      (activeThreadId ? undefined : selectedAgentByThread[draftKey]) ||
      // Calm 10b: a project's new draft starts on the project's default, never another project's pick.
      (calmUi && !activeThreadId ? workspaces.find((w) => w.id === activeWorkspaceId)?.defaultAgent : selectedAgentByThread[LEGACY_HOME_DRAFT]) ||
      "claude";
    // A thread left on Grok keeps its role and runs it on the local persona engine.
    return grokBotOff && pick === "grok" ? PERSONA_AGENT : pick;
  }, [activeThread, activeThreadId, selectedAgentByThread, grokBotOff, draftKey, calmUi, workspaces, activeWorkspaceId]);

  const loadWorkspaceDetails = useCallback(
    async (
      wsId: string,
      threadId?: string | null,
      wsKindHint?: WorkspaceKind,
      opts?: { onlyIfStale?: boolean }
    ) => {
      const recentSameWs =
        opts?.onlyIfStale &&
        lastLoadedWsRef.current?.wsId === wsId &&
        Date.now() - lastLoadedWsRef.current.at < 15_000;
      if (wsKindHint !== "brain" && wsId === activeWorkspaceIdRef.current && (threadId ?? null) === activeThreadIdRef.current) {
        lookAtChanges();
      }
      if (recentSameWs) return;

      const seq = ++wsLoadSeqRef.current;
      const [ctx, tel, personaList, pendingReqs, syncSt, decList, lessonList, revList, outList] =
        await Promise.all([
          fetchContext(wsId),
          fetchTelemetry(wsId),
          fetchPersonas(wsId),
          fetchGrokPending({ workspaceId: wsId, status: "pending" }),
          fetchBrainSyncStatus().catch(() => null),
          fetchDecisions({ workspaceId: wsId, status: "current" }).catch(() => ({
            decisions: [],
            source: null
          })),
          fetchLessons(wsId).catch(() => ({ lessons: [], source: null })),
          fetchReviewItems({ workspaceId: wsId, status: "pending" }).catch(() => []),
          fetchOutputs({ workspaceId: wsId }).catch(() => [])
        ]);
      if (wsLoadSeqRef.current !== seq || activeWorkspaceIdRef.current !== wsId) {
        return;
      }
      lastLoadedWsRef.current = { wsId, at: Date.now() };
      setContextData(ctx);
      setTelemetry(tel);
      setPersonas(personaList);
      setPendingGrokRequests(pendingReqs);
      setDecisions(decList.decisions);
      setDecisionsSource(decList.source);
      setLessons(lessonList.lessons);
      setLessonsSource(lessonList.source);
      setReviewItems(revList);
      setOutputs(outList);
      if (syncSt) setBrainSyncStatus(syncSt);
    },
    [lookAtChanges]
  );

  const attachToRunRef = useRef<(threadId: string, run: RunSnapshotWithState) => Promise<void>>(
    async () => undefined
  );

  const loadThreadResearch = useCallback(async (threadId: string) => {
    try {
      const res = await fetchResearchRuns(threadId);
      setResearchByThread((prev) => ({
        ...prev,
        [threadId]: res.enabled
          ? { runs: res.runs, weeklyRuns: res.weeklyRuns }
          : { runs: [], weeklyRuns: 0 }
      }));
      return res;
    } catch {
      return null;
    }
  }, []);

  const loadThreadMessages = useCallback(
    async (threadId: string, opts?: { syncSelectedAgent?: boolean; signal?: AbortSignal }) => {
      const seq = (threadLoadSeqRef.current[threadId] ?? 0) + 1;
      threadLoadSeqRef.current[threadId] = seq;
      setThreadLoads((prev) => ({ ...prev, [threadId]: { status: "loading" } }));
      try {
        const data = await fetchThread(threadId, opts?.signal ? { signal: opts.signal } : undefined);
        if (threadLoadSeqRef.current[threadId] !== seq) return data.thread;
        void loadThreadResearch(threadId);

        updateThreadMessages(threadId, (previous) => {
          const activityById = new Map(previous.map((message) => [message.id, message.metadata]));
          return mergeFetchedMessagesWithLive(data.messages, previous, runsByThreadRef.current[threadId]).map((message) => {
            const lastEventAt = activityById.get(message.id)?.lastEventAt;
            if (lastEventAt === undefined || message.metadata?.lastEventAt !== undefined) return message;
            return {
              ...message,
              metadata: {
                ...message.metadata,
                lastEventAt,
                activityDurationMs: activityById.get(message.id)?.activityDurationMs
              }
            };
          });
        });
        const awaitingReply = pendingQuestionCount(data.messages) > 0;
        setThreadsAwaitingReply((prev) => {
          if (awaitingReply === prev.has(threadId)) return prev;
          const next = new Set(prev);
          if (awaitingReply) next.add(threadId);
          else next.delete(threadId);
          return next;
        });
        setThreads((prev) => prev.map((t) => (t.id === data.thread.id ? data.thread : t)));
        if (viewModeRef.current === "thread" && activeThreadIdRef.current === threadId) {
          setUnreadDoneThreadIds((prev) => {
            if (!prev.has(threadId)) return prev;
            const next = new Set(prev);
            next.delete(threadId);
            return next;
          });
        }
        if (opts?.syncSelectedAgent) {
          setSelectedAgentForThread(threadId, data.thread.activeAgent || "claude");
        }
        if (data.baton) {
          setBatonByThread((prev) => ({ ...prev, [threadId]: data.baton! }));
        }
        if (data.activeRun && !runsByThreadRef.current[threadId]) {
          void attachToRunRef.current(threadId, data.activeRun);
        }
        setThreadLoads((prev) => {
          const next = { ...prev };
          delete next[threadId];
          return next;
        });
        return data.thread;
      } catch (err) {
        if (threadLoadSeqRef.current[threadId] === seq) {
          const message = err instanceof Error ? err.message : "The hub did not return the conversation.";
          // A Mac that did not answer is the bar's one line (F64), not a second card with its raw words.
          setThreadLoads((prev) => ({ ...prev, [threadId]: { status: "error", message, unreached: isTransportFailure(err) } }));
        }
        throw err;
      }
    },
    [loadThreadResearch, setSelectedAgentForThread, updateThreadMessages]
  );

  const refreshAll = useCallback(
    async (opts?: { initialBoot?: boolean }) => {
      const bootTicket = linkRequest.current;
      try {
        const { identity: me, policy } = await fetchMeWithPolicy();
        setIdentity(me);
        setAlwaysEdit(policy.alwaysEdit);
        setAttachmentsEnabled(policy.attachments);
        setFilesInReply(policy.filesInReply);
        setAuthBlocked(false);

        if (opts?.initialBoot) {
          const savedId = opensOnHome
            ? null
            : (threadIdFromSearch(window.location.search) ?? (reopenHome ? null : getSavedLastThreadId()));
          const workspacesPromise = fetchWorkspaces(true);
          const threadsPromise = fetchThreads();

          // A dated notification opens on Home without waiting for repo summaries or thread history.
          if (opensOnHome && !workspaceHome) setBooting(false);

          // Prioritize the saved thread directly so UI renders cleanly in one frame
          // without waiting on a potentially slow repo git-status sweep.
          const notification = workspaceHome && threadIdFromSearch(window.location.search);
          const missing = notification && !(await threadsPromise).some(t => t.id === notification && !t.archivedAt);
          const fastThreadData = savedId && !missing ? await fetchThread(savedId).catch(() => null) : null;
          if ((!phone || bootTicket === linkRequest.current) && fastThreadData && !(workspaceHome && fastThreadData.thread.archivedAt)) {
            const t = fastThreadData.thread;
            activeWorkspaceIdRef.current = t.workspaceId;
            activeThreadIdRef.current = t.id;
            viewModeRef.current = "thread";
            setActiveWorkspaceId(t.workspaceId);
            setActiveThreadId(t.id);
            setSelectedAgentForThread(t.id, t.activeAgent || "claude");
            setViewMode("thread");
            saveLastThreadId(t.id);
            updateThreadMessages(t.id, (prev) =>
              mergeFetchedMessagesWithLive(
                fastThreadData.messages,
                prev,
                runsByThreadRef.current[t.id]
              )
            );
            setThreads((prev) =>
              prev.some((p) => p.id === t.id) ? prev.map((p) => (p.id === t.id ? t : p)) : [t, ...prev]
            );
            if (fastThreadData.activeRun && !runsByThreadRef.current[t.id]) {
              void attachToRunRef.current(t.id, fastThreadData.activeRun);
            }
            setError(null);
            setBooting(false);

            void loadThreadResearch(t.id);
            void loadWorkspaceDetails(t.workspaceId, t.id).catch(() => undefined);
            const [{ workspaces: wsList, discovered: discList }, threadList] = await Promise.all([
              workspacesPromise,
              threadsPromise
            ]);
            setWorkspaces(wsList);
            setDiscovered(discList);
            setThreads(threadList);
            return;
          }

          const [{ workspaces: wsList, discovered: discList }, threadList] = await Promise.all([
            workspacesPromise,
            threadsPromise
          ]);
          setWorkspaces(wsList);
          setDiscovered(discList);
          setThreads(threadList);
          if (phone && bootTicket !== linkRequest.current) return;
          if (opensOnHome) {
            if(workspaceHome) void loadWorkspaceDetails("global",null,"brain").catch(()=>undefined);
            setError(null);
            return;
          }

          const savedThread = threadList.find((t) => t.id === savedId && !(workspaceHome && t.archivedAt));
          if (savedThread) {
            activeWorkspaceIdRef.current = savedThread.workspaceId;
            activeThreadIdRef.current = savedThread.id;
            viewModeRef.current = "thread";
            setActiveWorkspaceId(savedThread.workspaceId);
            setActiveThreadId(savedThread.id);
            setSelectedAgentForThread(savedThread.id, savedThread.activeAgent || "claude");
            setViewMode("thread");
            await Promise.all([
              loadThreadMessages(savedThread.id, { syncSelectedAgent: true }).catch(() => undefined),
              loadWorkspaceDetails(savedThread.workspaceId, savedThread.id)
            ]);
          } else {
            const destination = workspaceHome ? wsList.find(w => w.kind === "repo") : undefined;
            const id = destination?.id ?? "global";
            activeWorkspaceIdRef.current = id;
            activeThreadIdRef.current = null;
            viewModeRef.current = workspaceHome ? "thread" : "hub";
            setActiveWorkspaceId(id);
            setActiveThreadId(null);
            setViewMode("hub");
            if (!notification || savedId === getSavedLastThreadId()) saveLastThreadId(null);
            void loadWorkspaceDetails(id, null, destination?.kind ?? "brain").catch(() => undefined);
            if(workspaceHome && !destination) setWorkspaceRoute({view:"projects"});
          }
          setError(workspaceHome && savedId && !savedThread ? "That thread is unavailable. Choose a thread or start a new draft." : null);
          return;
        }

        const [{ workspaces: wsList, discovered: discList }, threadList] = await Promise.all([
          fetchWorkspaces(true),
          fetchThreads()
        ]);
        setWorkspaces(wsList);
        setDiscovered(discList);
        setThreads(threadList);

        const curWsId = activeWorkspaceIdRef.current;
        const curThreadId = activeThreadIdRef.current;
        await Promise.all([
          loadWorkspaceDetails(curWsId, curThreadId),
          curThreadId ? loadThreadMessages(curThreadId).catch(() => undefined) : undefined
        ]);
        setError(null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthBlocked(true);
          setError("Authentication required: open Inspector → Health → Access token to enter HUB_TOKEN.");
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load hub data");
      } finally {
        if (opts?.initialBoot) {
          setBooting(false);
        }
      }
    },
    [workspaceHome, phone, loadThreadMessages, loadWorkspaceDetails, opensOnHome, setError, setSelectedAgentForThread, updateThreadMessages]
  );

  const initialBootedRef = useRef(false);
  useEffect(() => {
    if (initialBootedRef.current) return;
    initialBootedRef.current = true;
    void refreshAll({ initialBoot: true });
  }, [refreshAll]);

  // ADR 0039: tell the push service which thread Luka is actively viewing so phone pushes stay calm.
  useEffect(() => {
    if (booting) return;
    const ping = () => {
      const visible = typeof document !== "undefined" && document.visibilityState === "visible";
      const threadHere = viewMode === "thread" ? activeThreadId : null;
      void reportNotificationPresence(threadHere, visible);
    };
    ping();
    const timer = window.setInterval(ping, 20_000);
    document.addEventListener("visibilitychange", ping);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
    };
  }, [activeThreadId, booting, viewMode]);

  // Poll active runs lightly when any thread is busy or on CompanyHub
  useEffect(() => {
    let cancelled = false;
    let polling = false;
    async function poll() {
      if (polling) return;
      polling = true;
      const askedAt = Date.now();
      const generation = ++activityGenRef.current;
      let answered = false;
      try {
        const polled = await fetchRunActivity();
        const {
          runs: current,
          needsReplyThreadIds,
          needsReply: polledQuestions,
          threadStatuses: polledStatuses,
          threadNames,
          unseenUpdates: polledUnseen,
          batonThreads: polledBatons,
          pendingReviewItems: polledPending,
          followUps: polledFollowUps
        } = polled;
        answered = true;
        if (cancelled) return;
        if (!acceptGeneration(activityAppliedRef.current, generation)) return;
        activityAppliedRef.current = generation;
        noteActivity({ type: "ok" });
        noteHomeOffers((polled as { home?: HomeOffers }).home ?? null);
        if (polledFollowUps) applyStoredFollowUps(polledFollowUps, askedAt);
        if (threadNames?.length) {
          // Model names land within seconds of the first prompt (ADR 0038).
          setThreads((prev) => applyThreadNameUpdates(prev, threadNames));
        }
        const previous = prevActiveRunsRef.current;
        prevActiveRunsRef.current = current;
        const nextNeeds = needsReplyThreadIds ?? [];
        const nextPending = polledPending ?? [];
        const updates = polledUnseen ?? [];
        for (const id of [...pendingReviewRef.current]) {
          if (!updates.some((item) => item.threadId === id)) pendingReviewRef.current.delete(id);
        }
        const filteredUpdates = updates.filter((item) => !pendingReviewRef.current.has(item.threadId));
        const nextBatons = polledBatons ?? [];
        const sig = JSON.stringify({
          r: current.map((x) => `${x.id}:${x.status}:${x.lastSeq ?? ""}:${x.latestStep?.title ?? ""}:${x.latestNarration?.at ?? ""}`),
          n: nextNeeds,
          s: (polledStatuses ?? []).map((x) => `${x.threadId}:${x.status}:${x.reason ?? ""}`),
          q: (polledQuestions ?? []).map((x) => `${x.threadId}:${x.askedAt}:${x.question}`),
          p: nextPending.map((x) => x.id),
          u: filteredUpdates.map((x) => `${x.threadId}:${x.kind}:${x.headline}`),
          b: nextBatons.map((x) => `${x.threadId}:${x.status}:${x.turnsUsed}:${x.turnBudget}:${x.currentHolder ?? ""}:${x.updatedAt}`)
        });
        setRunsKnown(true);
        if (sig !== lastPollSigRef.current) {
          const open = activeThreadIdRef.current;
          if (open && !runsByThreadRef.current[open] && messagesByThreadRef.current[open]) {
            const local = pendingBatch(messagesByThreadRef.current[open]);
            const remote = polledQuestions?.find(q => q.threadId === open);
            if (local?.createdAt !== remote?.askedAt) void loadThreadMessages(open).catch(() => undefined);
          }
          lastPollSigRef.current = sig;
          setActiveRuns(current);
          setThreadsAwaitingReply(new Set(nextNeeds));
          setThreadQuestions(new Map((polledQuestions ?? []).map((q) => [q.threadId, { question: q.question, askedAt: q.askedAt }])));
          setPendingReviewItems(nextPending);
          setUnseenUpdates(filteredUpdates);
          setThreadStatuses(new Map((polledStatuses ?? []).map((x) => [x.threadId, x])));
          if (nextBatons.length > 0) {
            const openTid = activeThreadIdRef.current;
            const prevOpenBaton = openTid ? batonByThreadRef.current[openTid] : undefined;
            const nextOpenBaton = openTid ? nextBatons.find((b) => b.threadId === openTid) : undefined;
            setBatonByThread((prev) => {
              const next = { ...prev };
              for (const b of nextBatons) next[b.threadId] = b;
              return next;
            });
            if (
              openTid &&
              nextOpenBaton &&
              (!prevOpenBaton ||
                prevOpenBaton.updatedAt !== nextOpenBaton.updatedAt ||
                prevOpenBaton.turnsUsed !== nextOpenBaton.turnsUsed ||
                prevOpenBaton.status !== nextOpenBaton.status) &&
              !runsByThreadRef.current[openTid]
            ) {
              void loadThreadMessages(openTid).catch(() => undefined);
              if (activeWorkspaceIdRef.current) {
                void fetchGrokPending({ workspaceId: activeWorkspaceIdRef.current, status: "pending" })
                  .then((list) => setPendingGrokRequests(list))
                  .catch(() => undefined);
              }
            }
          }
        }

        const runningThreadIds = new Set(current.map((run) => run.threadId));
        const finishedInBackground: string[] = [];
        for (const { threadId, startedAt } of previous) {
          if (!threadId || runningThreadIds.has(threadId) || runsByThreadRef.current[threadId]) continue;

          void loadThreadMessages(threadId).catch(() => undefined);
          if (viewModeRef.current === "thread" && threadId === activeThreadIdRef.current) continue;

          finishedInBackground.push(threadId);
          const threadTitle = threadsRef.current.find((thread) => thread.id === threadId)?.title ?? "Thread";
          if (shouldFireDesktopNotification({
            permission: getNotificationPermission(),
            enabled: readNotificationsEnabled(),
            lookingAtThread: false,
            moment: "done",
            runMs: Date.now() - Date.parse(startedAt)
          })) {
            showRunNotification({
              title: `${threadTitle} finished`,
              body: "Ready for your review.",
              threadId,
              onFocusThread: (targetId) => {
                const found = threadsRef.current.find((thread) => thread.id === targetId);
                if (found) void selectThreadRef.current(found);
              }
            });
          }
        }
        if (finishedInBackground.length > 0) {
          setUnreadDoneThreadIds((previousUnread) => new Set([...previousUnread, ...finishedInBackground]));
          void fetchWorkspaces(false)
            .then(({ workspaces: wsList }) => {
              if (!cancelled) setWorkspaces(wsList);
            })
            .catch(() => undefined);
        }

        const knownThreads = new Set(threadsRef.current.map((thread) => thread.id));
        if ([...needsReplyThreadIds, ...runningThreadIds].some((id) => id && !knownThreads.has(id))) {
          const refreshed = await fetchThreads();
          if (!cancelled) setThreads(refreshed);
        }
      } catch {
        // Keep the current activity visible through transient polling failures; Home says it is checking.
        if (!answered && !cancelled) noteActivity({ type: "failed", online: typeof navigator === "undefined" || navigator.onLine !== false });
      } finally {
        polling = false;
      }
    }
    const schedulePoll = () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      void poll();
    };
    schedulePoll();
    const shouldPollFast = anyRunBusy || viewMode === "hub" || homeB || workspaceRoute?.view === "inbox";
    const interval = window.setInterval(schedulePoll, shouldPollFast ? 3500 : 12000);
    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        lastPollSigRef.current = "";
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    // The iPhone app asks while it is off screen with a run on the Lock Screen (ADR 0048 F6).
    const onAsked = () => void poll();
    window.addEventListener(POLL_RUNS_EVENT, onAsked);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(POLL_RUNS_EVENT, onAsked);
    };
  }, [anyRunBusy, viewMode, homeB, workspaceRoute, loadThreadMessages, applyStoredFollowUps, noteHomeOffers]);

  const hasWaitingBatonGrok = Object.values(batonByThread).some((b) => b.status === "waiting_grok");
  const hasPendingGrok = pendingGrokRequests.length > 0 || hasWaitingBatonGrok;
  useEffect(() => {
    if (!hasPendingGrok || !activeWorkspaceId) return;
    let cancelled = false;
    let polling = false;
    async function pollPendingGrok() {
      if (cancelled || polling || !activeWorkspaceId) return;
      polling = true;
      try {
        const nextList = await fetchGrokPending({
          workspaceId: activeWorkspaceId,
          status: "pending"
        });
        if (cancelled) return;
        const prevList = pendingGrokRequestsRef.current;
        const nextIds = new Set(nextList.map((r) => r.id));
        const changed =
          prevList.length !== nextList.length || prevList.some((r) => !nextIds.has(r.id));
        if (changed) {
          setPendingGrokRequests(nextList);
          const openThreadId = activeThreadIdRef.current;
          if (
            openThreadId &&
            prevList.some((r) => r.threadId === openThreadId && !nextIds.has(r.id))
          ) {
            void loadThreadMessages(openThreadId).catch(() => undefined);
          }
        }
      } catch {
        // Keep current pending state on transient poll errors.
      } finally {
        polling = false;
      }
    }
    const schedule = () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      void pollPendingGrok();
    };
    const interval = window.setInterval(schedule, 6000);
    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) void pollPendingGrok();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hasPendingGrok, activeWorkspaceId, loadThreadMessages]);

  const activeResearchRuns = activeThreadId ? (researchByThread[activeThreadId]?.runs ?? []) : [];
  const activeResearchWeeklyRuns = activeThreadId
    ? (researchByThread[activeThreadId]?.weeklyRuns ?? 0)
    : 0;
  const hasOpenResearch = activeResearchRuns.some(
    (r) => r.status === "sent" || r.status === "researching" || (r.status === "ready" && !r.prStatus && !r.decisionMessageId)
  );

  useEffect(() => {
    if (!hasOpenResearch || !activeThreadId || viewMode !== "thread") return;
    const tid = activeThreadId;
    const wsId = activeWorkspaceId;
    let cancelled = false;
    let polling = false;
    async function pollResearch() {
      if (cancelled || polling) return;
      polling = true;
      try {
        const prevRuns = researchByThreadRef.current[tid]?.runs ?? [];
        const res = await loadThreadResearch(tid);
        if (cancelled || !res) return;
        const settledNow = res.runs.some((next) => {
          const prev = prevRuns.find((p) => p.id === next.id);
          return (
            !prev ||
            prev.status !== next.status ||
            prev.decisionMessageId !== next.decisionMessageId ||
            prev.prStatus !== next.prStatus
          );
        });
        if (settledNow) {
          void loadThreadMessages(tid).catch(() => undefined);
          if (wsId) {
            void fetchOutputs({ workspaceId: wsId })
              .then((outList) => setOutputs(outList))
              .catch(() => undefined);
          }
        }
      } finally {
        polling = false;
      }
    }
    const interval = window.setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) void pollResearch();
    }, 5000);
    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) void pollResearch();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hasOpenResearch, activeThreadId, activeWorkspaceId, viewMode, loadThreadResearch, loadThreadMessages]);

  useEffect(() => {
    if (booting || viewMode !== "thread" || !activeThreadId) return;
    const load = threadLoads[activeThreadId];
    if (load?.status === "loading" || load?.status === "error") return;
    if (runsByThread[activeThreadId] || activeRuns.some((run) => run.threadId === activeThreadId)) return;
    const msgs = messagesByThread[activeThreadId];
    if (!msgs) return;
    const last = msgs[msgs.length - 1];
    const key = `${activeThreadId}:${msgs.length}:${last?.id ?? ""}`;
    if (reviewedAckRef.current === key) return;
    const threadId = activeThreadId;
    reviewedAckRef.current = key;
    void markThreadReviewed(threadId).then(() => {
      pendingReviewRef.current.add(threadId);
      setUnseenUpdates((prev) => prev.filter((item) => item.threadId !== threadId));
      setUnreadDoneThreadIds((prev) => {
        if (!prev.has(threadId)) return prev;
        const next = new Set(prev);
        next.delete(threadId);
        return next;
      });
    }).catch(() => {
      if (reviewedAckRef.current === key) reviewedAckRef.current = null;
      window.setTimeout(() => {
        setUnseenUpdates((prev) => prev.slice());
      }, 3000);
    });
  }, [activeRuns, activeThreadId, booting, messagesByThread, runsByThread, threadLoads, viewMode]);

  useEffect(() => {
    if (!recentlyFinishedThreadId) return;
    const tid = recentlyFinishedThreadId;
    const t = window.setTimeout(() => {
      const count = (messagesByThreadRef.current[tid] ?? []).length;
      if (count > 0) {
        markDistillOfferDismissed(tid, count);
        setDistillOfferTick((n) => n + 1);
      }
      setRecentlyFinishedThreadId(null);
    }, 6500);
    return () => window.clearTimeout(t);
  }, [recentlyFinishedThreadId]);

  useLayoutEffect(() => {
    if (!activeViewKey || !focusResumedThreadRef.current || !mainScrollRef.current) return;
    focusResumedThreadRef.current = false;
    mainScrollRef.current.focus({ preventScroll: true });
  }, [activeViewKey, mainScrollRef]);

  useLayoutEffect(() => {
    const resume = resumedQuestionRef.current;
    const scroll = mainScrollRef.current;
    if (!resume || !scroll || resume.threadId !== activeViewKey || threadLoad) return;
    resumedQuestionRef.current = null;
    const cards = scroll.querySelectorAll<HTMLElement>('[data-question-card="true"]');
    const question = cards[cards.length - 1];
    if (!question) return;
    navigateToHistory(question, "start");
    if (resume.focus) question.focus({ preventScroll: true });
  }, [activeViewKey, mainScrollRef, navigateToHistory, threadLoad]);

  useLayoutEffect(() => {
    const jump = pendingJumpMessageRef.current;
    const scroll = mainScrollRef.current;
    if (!jump || !scroll || jump.threadId !== activeViewKey || threadLoad) return;
    const el = scroll.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(jump.messageId)}"]`);
    if (!el) return;
    pendingJumpMessageRef.current = null;
    const passage = jump.terms ? findPassage(el, jump.terms) : el;
    navigateToHistory(passage, "center");
    if (jump.terms) markPassage(passage);
  }, [activeViewKey, mainScrollRef, messages.length, navigateToHistory, threadLoad]);

  const handleSelectThread = useCallback(
    async (thread: ThreadRecord, question?: { focus: boolean }, review = false) => {
      // A newer navigation bumps this ticket; the view transition below then drops this stale update.
      const ticket = ++linkRequest.current;
      const nav = navRef.current;
      const from = nav.destination;
      const source = nav.active ? nextSource(from, navSourceRef.current) : navSourceRef.current;
      if (nav.active && from === "projects") projectsReturnRef.current = workspaceRouteRef.current;
      // The bar slides the thread in over the screen it came from; the page changes only after
      // the app has a picture of that screen (F10: Projects stays painted until the thread is).
      const sameThread = from === "thread" && thread.id === activeThreadIdRef.current;
      const navigate = nav.active && !sameThread ? nav.transition : (apply: () => void) => apply();
      if (!nav.active) setWorkspaceRoute(null);
      resumedQuestionRef.current = question ? { threadId: thread.id, focus: question.focus } : null;
      if (pendingJumpMessageRef.current && pendingJumpMessageRef.current.threadId !== thread.id) {
        pendingJumpMessageRef.current = null;
      }
      saveCurrentScrollState();
      const prevWs = activeWorkspaceIdRef.current;
      activeWorkspaceIdRef.current = thread.workspaceId;
      activeThreadIdRef.current = thread.id;
      viewModeRef.current = "thread";
      // A click on another thread: the header title settles over 250 ms (report 4.6).
      (nav.active ? navigate : withHeaderTransition)(() => {
        if (ticket !== linkRequest.current) return;
        if (nav.active) setWorkspaceRoute(null);
        setNavSource(source);
        if (review) {
          setDiffInitialFile(null);
          setDiffDrawerOpen(true);
        }
        setActiveWorkspaceId(thread.workspaceId);
        setActiveThreadId(thread.id);
        setSelectedAgentForThread(
          thread.id,
          selectedAgentByThreadRef.current[thread.id] ?? thread.activeAgent ?? "claude"
        );
        setViewMode("thread");
        setMobileNavOpen(false);
        setErrorThreadIds((prev) => {
          if (!prev.has(thread.id)) return prev;
          const next = new Set(prev);
          next.delete(thread.id);
          return next;
        });
      });
      saveLastThreadId(thread.id);
      void loadWorkspaceDetails(thread.workspaceId, thread.id, undefined, {
        onlyIfStale: prevWs === thread.workspaceId
      }).catch(() => undefined);
      await loadThreadMessages(thread.id, { syncSelectedAgent: true }).catch(() => undefined);
    },
    [loadThreadMessages, loadWorkspaceDetails, saveCurrentScrollState, setSelectedAgentForThread]
  );

  /** A message search result (F29): the thread, scrolled to the passage, if it is still Luka's to open. */
  const openPassage = useCallback((thread: ThreadRecord, hit: MessageSearchHit, terms: string[]) => {
    const current = threadsRef.current.find((t) => t.id === thread.id && t.workspaceId === hit.workspaceId && !t.autoRunId);
    if (!current) {
      showToast("That thread is no longer here.");
      return;
    }
    if (viewModeRef.current === "thread" && activeThreadIdRef.current === current.id) {
      mountHistory.current?.(hit.messageId);
      const el = mainScrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(hit.messageId)}"]`);
      if (!el) return;
      const passage = findPassage(el, terms);
      navigateToHistory(passage, "center");
      markPassage(passage);
      return;
    }
    pendingJumpMessageRef.current = { threadId: current.id, messageId: hit.messageId, terms };
    void handleSelectThread(current);
  }, [handleSelectThread, mainScrollRef, navigateToHistory, showToast]);

  selectThreadRef.current = handleSelectThread;

  // ADR 0079 decision 2: Esc from a new draft goes back to the thread it was opened from.
  const draftReturn = useDraftReturn({
    viewMode,
    activeThreadId,
    current: useCallback(() => ({ viewMode: viewModeRef.current, threadId: activeThreadIdRef.current, workspaceId: activeWorkspaceIdRef.current }), []),
    threads: useCallback(() => threadsRef.current, []),
    selectThread: useCallback((thread: ThreadRecord) => selectThreadRef.current(thread), []),
    composer: useCallback(() => composerRef.current, [])
  });
  const rememberDraftReturn = draftReturn.remember;

  /**
   * New, with Calm UI (Calm 10b): open this project's own unsent draft. Nothing is made on the hub
   * until the first send, so visiting leaves no empty thread behind.
   */
  const openNewDraft = useCallback(
    (workspaceId: string, focus = true) => {
      const ws = workspaces.find((w) => w.id === workspaceId);
      rememberDraftReturn();
      saveCurrentScrollState();
      activeWorkspaceIdRef.current = workspaceId;
      activeThreadIdRef.current = null;
      viewModeRef.current = "thread";
      setActiveWorkspaceId(workspaceId);
      setActiveThreadId(null);
      setViewMode("thread");
      setMobileNavOpen(false);
      setProjectSheetId(null);
      linkRequest.current++;
      setWorkspaceRoute(null);
      if (!workspaceHome || phone) saveLastThreadId(null);
      void loadWorkspaceDetails(workspaceId, null, ws?.kind, { onlyIfStale: true }).catch(() => undefined);
      if (focus) requestAnimationFrame(() => composerRef.current?.focus());
    },
    [workspaceHome, phone, workspaces, loadWorkspaceDetails, saveCurrentScrollState, rememberDraftReturn]
  );

  const handleNewThread = useCallback(
    /** `draft` starts the thread with that text in its message box, ready to send. */
    async (workspaceId: string, opts?: { draft?: string; title?: string; agent?: string; mode?: ThreadMode }): Promise<string | undefined> => {
      const ws = workspaces.find((w) => w.id === workspaceId);
      if (calmUi && !opts?.draft && !opts?.title) {
        openNewDraft(workspaceId);
        return undefined;
      }
      try {
        const created = await createThread({
          workspaceId,
          title: opts?.title || "New thread",
          ...(opts?.title ? { titleSource: "prompt" as const } : {}),
          activeAgent: opts?.agent || ws?.defaultAgent || "claude",
          mode: opts?.mode ?? "ask"
        });
        saveCurrentScrollState();
        setThreads((prev) => [created, ...prev]);
        activeWorkspaceIdRef.current = workspaceId;
        activeThreadIdRef.current = created.id;
        viewModeRef.current = "thread";
        updateThreadMessages(created.id, () => []);
        setActiveWorkspaceId(workspaceId);
        setActiveThreadId(created.id);
        setSelectedAgentForThread(created.id, created.activeAgent);
        setViewMode("thread");
        setMobileNavOpen(false);
        saveLastThreadId(created.id);
        void loadWorkspaceDetails(workspaceId, created.id, ws?.kind, {
          onlyIfStale: true
        }).catch(() => undefined);
        if (opts?.draft) {
          setPromptForKey(created.id, opts.draft);
          focusNativeComposer();
          requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
        } else {
          // A project draft from Calm UI still follows the new thread when Calm UI is off.
          const scoped = draftsByThreadRef.current[homeDraftKey(workspaceId)];
          if (scoped) {
            setPromptForKey(created.id, scoped);
            setPromptForKey(homeDraftKey(workspaceId), "");
          }
          composerRef.current?.focus();
        }
        return created.id;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create thread");
        return undefined;
      }
    },
    [
      calmUi,
      openNewDraft,
      workspaces,
      loadWorkspaceDetails,
      saveCurrentScrollState,
      setError,
      setPromptForKey,
      setSelectedAgentForThread,
      updateThreadMessages
    ]
  );

  /**
   * Browse, with Calm UI (Calm 10b): picking a project shows its threads and nothing else. It
   * never resumes one and never makes one; New thread and the threads themselves are one tap on.
   */
  const [revealProject, setRevealProject] = useState<{ id: string; at: number } | null>(null);
  const browseWorkspace = useCallback((workspaceId: string) => {
    if (phone) {
      setMobileNavOpen(false);
      setWorkspaceRoute({view:"project", id:workspaceId});
      return;
    }
    if (hasNativeSheet()) {
      setProjectSheetId(workspaceId);
      return;
    }
    if (narrow) setMobileNavOpen(true);
    else if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      writeSidebarCollapsed(false);
    }
    setRevealProject({ id: workspaceId, at: Date.now() });
  }, [narrow, phone, sidebarCollapsed]);

  const handleOpenWorkspace = useCallback(
    async (workspaceId: string) => {
      if (calmUi) {
        browseWorkspace(workspaceId);
        return;
      }
      const existing = threads.find((t) => t.workspaceId === workspaceId);
      if (existing) {
        await handleSelectThread(existing);
      } else {
        await handleNewThread(workspaceId);
      }
    },
    [calmUi, browseWorkspace, threads, handleSelectThread, handleNewThread]
  );

  // ADR 0048 B4: pin, archive and move. Optimistic, rolled back with a plain message if the hub says no.
  const patchThreadFlags = useCallback(
    async (threadId: string, patch: { pinned?: boolean; pinnedAt?: string; archived?: boolean; workspaceId?: string }, failed: string) => {
      const before = threadsRef.current.find((t) => t.id === threadId);
      if (!before) return;
      const at = new Date().toISOString();
      setThreads((prev) =>
        prev.map((t) =>
          t.id !== threadId
            ? t
            : {
                ...t,
                ...(patch.archived !== undefined ? { archivedAt: patch.archived ? at : null, ...(patch.archived ? { pinnedAt: null } : {}) } : {}),
                ...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? patch.pinnedAt ?? at : null } : {}),
                ...(patch.workspaceId ? { workspaceId: patch.workspaceId } : {})
              }
        )
      );
      try {
        const saved = await updateThread(threadId, patch);
        setThreads((prev) => prev.map((t) => (t.id === threadId ? saved : t)));
        return saved;
      } catch (err) {
        setThreads((prev) => prev.map((t) => (t.id === threadId ? before : t)));
        showToast(`${failed}: ${err instanceof Error ? err.message : "the hub didn't answer"}.`, "error");
        return undefined;
      }
    },
    [showToast]
  );
  const handlePinThread = useCallback(
    (threadId: string, pinned: boolean) => void patchThreadFlags(threadId, { pinned }, pinned ? "Couldn't pin the thread" : "Couldn't unpin the thread"),
    [patchThreadFlags]
  );
  const handleArchiveThread = useCallback(
    (threadId: string, archived: boolean) => {
      // Archiving unpins: Undo puts the pin back with its old time, so the row returns to its place
      // among the pins (ADR 0079 decision 5).
      const pinnedAt = threadsRef.current.find((t) => t.id === threadId)?.pinnedAt ?? null;
      void patchThreadFlags(threadId, { archived }, archived ? "Couldn't archive the thread" : "Couldn't restore the thread").then((saved) => {
        if (!saved || !archived) return;
        showToast(`Archived “${saved.title}”.`, "success", {
          label: "Undo",
          run: () => {
            void patchThreadFlags(threadId, { archived: false, ...(pinnedAt ? { pinned: true, pinnedAt } : {}) }, "Couldn't restore the thread");
          }
        });
      });
    },
    [patchThreadFlags, showToast]
  );

  // Manual rename (ADR 0038): optimistic, rolled back with a plain message if it fails.
  const handleRenameThread = useCallback(
    async (threadId: string, title: string) => {
      const before = threadsRef.current.find((t) => t.id === threadId);
      if (!before || before.title === title) return;
      setThreads((prev) => prev.map((t) => (t.id === threadId ? { ...t, title, titleSource: "manual" } : t)));
      try {
        const saved = await updateThread(threadId, { title });
        setThreads((prev) => prev.map((t) => (t.id === threadId ? saved : t)));
      } catch (err) {
        setThreads((prev) =>
          prev.map((t) => (t.id === threadId && t.title === title ? { ...t, title: before.title, titleSource: before.titleSource } : t))
        );
        showToast(
          `Couldn't rename "${before.title}": ${err instanceof Error ? err.message : "the hub didn't answer"}. The old name is kept.`,
          "error"
        );
      }
    },
    [showToast]
  );

  const handleDeleteThread = useCallback(
    async (threadId: string) => {
      const liveRun = runsByThreadRef.current[threadId];
      if (liveRun) {
        if (liveRun.runId) void cancelRun(liveRun.runId).catch(() => undefined);
        liveRun.abortController.abort();
        clearThreadRun(threadId, liveRun.streamingMessageId);
      }
      updateQueuedPrompts((prev) => prev.filter((q) => q.threadId !== threadId));
      try {
        await deleteThread(threadId);
        delete threadLoadSeqRef.current[threadId];
        setThreadLoads((prev) => {
          const next = { ...prev };
          delete next[threadId];
          return next;
        });
        setPromptForKey(threadId, "");
        const remaining = threads.filter((t) => t.id !== threadId);
        setThreads(remaining);
        if (messagesByThreadRef.current[threadId]) {
          const nextMsgs = { ...messagesByThreadRef.current };
          delete nextMsgs[threadId];
          messagesByThreadRef.current = nextMsgs;
          setMessagesByThread(nextMsgs);
        }
        if (activeThreadIdRef.current === threadId) {
          const next =
            remaining.find((t) => t.workspaceId === activeWorkspaceIdRef.current) ?? remaining[0];
          if (next) {
            await handleSelectThread(next);
          } else {
            activeThreadIdRef.current = null;
            viewModeRef.current = "hub";
            setActiveThreadId(null);
            setViewMode("hub");
            saveLastThreadId(null);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete thread");
      }
    },
    [threads, handleSelectThread, clearThreadRun, setError, setPromptForKey, updateQueuedPrompts]
  );

  const handleToggleMode = useCallback(
    async (nextMode: ThreadMode) => {
      if (!activeThread || activeWorkspace.kind === "brain" || activeWorkspace.kind === "scratch") return;
      try {
        let updated = await updateThread(activeThread.id, { mode: nextMode });
        if (nextMode === "edit") {
          const wt = await ensureWorktree({
            workspaceId: activeWorkspace.id,
            threadId: activeThread.id
          });
          if (wt.thread) updated = wt.thread;
          showToast(`Worktree ready: ${wt.worktreeBranch}`, "success");
        }
        setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        if (activeWorkspaceIdRef.current === activeWorkspace.id) {
          await loadWorkspaceDetails(activeWorkspace.id, updated.id, activeWorkspace.kind);
        }
      } catch (err) {
        setThreadError(activeThread.id, err instanceof Error ? err.message : "Failed to switch mode");
      }
    },
    [activeThread, activeWorkspace, loadWorkspaceDetails, setThreadError, showToast]
  );

  const handleSelectAgent = useCallback(
    async (agentId: string, personaId?: string) => {
      const targetThreadId = activeThreadIdRef.current;
      setSelectedAgentForThread(targetThreadId, agentId);
      if (personaId) setSelectedPersona(personaId);
      if (targetThreadId) {
        setThreads((prev) =>
          prev.map((t) => (t.id === targetThreadId ? { ...t, activeAgent: agentId } : t))
        );
        try {
          const updated = await updateThread(targetThreadId, { activeAgent: agentId });
          setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        } catch {
          // Non-fatal UI sync
        }
      }
    },
    [setSelectedAgentForThread]
  );

  const handlePickPersonaEngine = useCallback(
    async (engine: PersonaEngine | null) => {
      const targetThreadId = activeThreadIdRef.current;
      if (!targetThreadId) {
        setDraftPersonaEngine(engine);
        return;
      }
      const before = threadsRef.current.find((t) => t.id === targetThreadId)?.personaEngine ?? null;
      const apply = (personaEngine: PersonaEngine | null) =>
        setThreads((prev) =>
          prev.map((t) => (t.id === targetThreadId ? { ...t, personaEngine } : t))
        );
      apply(engine);
      try {
        await updateThread(targetThreadId, { personaEngine: engine ?? "auto" });
      } catch (err) {
        apply(before);
        showToast(err instanceof Error ? err.message : "Could not change the persona engine", "error");
      }
    },
    [showToast]
  );

  // Dictated text is appended to whatever is already in the composer; never auto-sent.
  const handleUseCommandOutput = useCallback(
    (text: string) => {
      setPrompt((cur) => (cur.trim() ? `${cur.replace(/\s+$/, "")}\n\n${text}` : text));
      requestAnimationFrame(() => {
        const el = composerRef.current;
        if (!el) return;
        el.focus();
        // The top is where the request is; the output below can be long.
        el.setSelectionRange(0, 0);
        el.scrollTop = 0;
      });
    },
    [setPrompt]
  );
  // Subscription usage bars + model/thinking pickers (Claude Code, Antigravity; not Grok Bot).
  const connection = useClaudeConnection();
  const checkLogin = connection?.act;
  const needsLogin = claudeNeedsSignIn(connection?.status.state);
  const blockedClaude = selectedAgent === "claude" && needsLogin;
  // Whether the hub answers (ADR 0073 F64 A): its own fact, apart from Claude's sign-in.
  const reach = useHubReach();
  const sendOpen = reachAllowsSend(reach);
  const reachRef = useRef(reach);
  reachRef.current = reach;
  useEffect(() => installHubReach(), []);
  // ADR 0075 F42: what each engine can do now, from the facts Health reads. The page draws from
  // state; every recovery action asks again at the tap (`capabilityNow`), so a change between the
  // draw and the tap counts.
  const claudeSignIn = connection?.status.state ?? null;
  const capabilityOf = useMemo(() => {
    const facts = { agents: telemetry?.agents ?? null, claudeSignIn, hubAnswers: reach.kind !== "lost" };
    return (id: string | null | undefined) => engineCapability(id, facts);
  }, [telemetry?.agents, claudeSignIn, reach.kind]);
  // The failure card and its hand-off read the last facts the hub gave, even while it does not
  // answer: a blip of the Mac keeps their words, choices and an open brief in place. Every tap
  // still goes through the hub gate first.
  const knownCapabilityOf = useMemo(() => {
    const facts = { agents: telemetry?.agents ?? null, claudeSignIn, hubAnswers: true };
    return (id: string | null | undefined) => engineCapability(id, facts);
  }, [telemetry?.agents, claudeSignIn]);
  const capabilityFactsRef = useRef({ agents: telemetry?.agents ?? null, claudeSignIn });
  capabilityFactsRef.current = { agents: telemetry?.agents ?? null, claudeSignIn };
  const capabilityNow = useCallback(
    (id: string | null | undefined) => engineCapability(id, { ...capabilityFactsRef.current, hubAnswers: hubReach().kind !== "lost" }),
    []
  );
  /**
   * The one gate of every recovery action (Retry, Continue, Hand off, Start building, the quota
   * card, a reply, Review): the hub answers and was read again (F64), and the engine is not known
   * to be unavailable (F42). Unknown never holds. Says why it held, or null to go on.
   */
  /**
   * Reads the hub's engine list again (review of 16, item 4), at most every few seconds: a held
   * action or a hold on screen asks, so an engine that came back lets go without a reload. It
   * only redraws; nothing is sent by itself.
   */
  const engineReadAtRef = useRef(0);
  const refreshEngines = useCallback(async () => {
    const wsId = activeWorkspaceIdRef.current;
    if (!wsId || Date.now() - engineReadAtRef.current < 4_000 || !reachAllowsSend(hubReach())) return;
    engineReadAtRef.current = Date.now();
    try {
      const tel = await fetchTelemetry(wsId);
      if (activeWorkspaceIdRef.current === wsId) setTelemetry(tel);
    } catch {
      // The next look asks again.
    }
  }, []);
  const recoveryGate = useCallback((agent: string | null | undefined): "hub" | Extract<EngineCapability, { state: "unavailable" }> | null => {
    if (!reachAllowsSend(hubReach())) {
      void checkHub();
      return "hub";
    }
    const capability = capabilityNow(agent);
    return holdsDispatch(capability) ? capability : null;
  }, [capabilityNow]);
  /** Told once, at the tap, when an engine stopped being able to run between the draw and the tap. */
  const sayHeld = useCallback((held: "hub" | Extract<EngineCapability, { state: "unavailable" }>) => {
    // The bar's line says the Mac is not answering; the tap still hears once that it sent nothing.
    if (held === "hub") {
      showToast("The Mac is not answering. Nothing was sent.", "error");
      return;
    }
    showToast(`${held.reason} Nothing was sent.`, "error");
    void refreshEngines();
  }, [showToast, refreshEngines]);
  /** A recovery's "anyway" after the heavy-send question: the engine is asked again at that tap (F42). */
  const confirmRecovery = useCallback((agent: string | null | undefined, act: () => void) => () => {
    setHeavySendPrompt(null);
    const heldNow = recoveryGate(agent);
    if (heldNow) {
      sayHeld(heldNow);
      return;
    }
    act();
  }, [recoveryGate, sayHeld]);
  // F42: the thread's engine is known not to run. Send waits, the draft stays, and the bar offers
  // the fix and the engines that can take it (Claude's own sign-in keeps its card).
  const selectedCapability = capabilityOf(selectedAgent);
  const blockedEngine = holdsDispatch(selectedCapability) && !blockedClaude;
  /** Threads with a recovery tap on its way: a second tap before the first dispatched does nothing. */
  const recoveringRef = useRef(new Set<string>());
  /** The thread's turns as the hub has them now; on a failed read, what this page holds. */
  const readTurnsNow = useCallback(async (threadId: string) => {
    await loadThreadMessages(threadId).catch(() => undefined);
    return messagesByThreadRef.current[threadId] ?? [];
  }, [loadThreadMessages]);
  const withRecovery = useCallback(async (threadId: string, act: () => Promise<void>) => {
    if (recoveringRef.current.has(threadId)) return;
    recoveringRef.current.add(threadId);
    try {
      await act();
    } finally {
      recoveringRef.current.delete(threadId);
    }
  }, []);
  const recoveryCapability = useMemo(() => {
    const seen = new Map<string, RecoveryCapability>();
    return (agent: string | null | undefined): RecoveryCapability => {
      const key = agent ?? "";
      let found = seen.get(key);
      if (!found) {
        found = { canRun: !holdsDispatch(knownCapabilityOf(agent)), alternatives: readyAlternatives(agent, knownCapabilityOf).map((id) => engineName(id)) };
        seen.set(key, found);
      }
      return found;
    };
  }, [knownCapabilityOf]);
  useEffect(() => {
    if (selectedAgent === "claude") checkLogin?.("status");
  }, [selectedAgent, checkLogin]);
  useEffect(() => {
    if (needsLogin && queuedPromptsRef.current.some(q => q.agent === "claude" && !q.paused)) {
      updateQueuedPrompts(prev => prev.map(q => q.agent === "claude" ? { ...q, paused: true } : q));
    }
  }, [needsLogin, updateQueuedPrompts]);
  const accountsState = useAccounts({ busy: anyRunBusy, selectedAgent, thread: viewMode === "thread" ? activeThread : null, onError: showToast });
  const { waitForSelection } = accountsState;
  const previewingPair = useRef(false);
  const markPairPreview = useCallback((active: boolean) => { previewingPair.current = active; }, []);
  const showAccountControls = isAccountAgent(selectedAgent);
  const usageAccount = showAccountControls ? accountsState.accounts?.find(a => a.agent === selectedAgent) : undefined;
  const usageAvailable = Boolean(usageAccount);
  // ADR 0075 F30: the phone's usage warning stands beside the engine, from 80% only.
  const phoneUsage = phone ? engineUsageNotice(usageSignal(usageAccount)) : null;

  // ADR 0021: after a long voice note, the composer offers Tidy up for it.
  const [voiceNote, setVoiceNote] = useState<{ raw: string } | null>(null);
  // ADR 0042: whether the draft was dictated or pasted, sent with the turn as its provenance.
  const draftOriginRef = useRef<DraftOrigin>(emptyDraftOrigin());
  const [voiceBusy, setVoiceBusyState] = useState(false);
  /** The draft a recording started in (Calm 10b): its words land there even if he moved on. */
  const voiceDraftKeyRef = useRef<string | null>(null);
  const setVoiceBusy = useCallback((busy: boolean) => {
    if (busy && !voiceDraftKeyRef.current) voiceDraftKeyRef.current = draftKeyRef.current;
    if (!busy) voiceDraftKeyRef.current = null;
    setVoiceBusyState(busy);
  }, []);

  const handleVoiceTranscript = useCallback(
    (text: string) => {
      const key = voiceDraftKeyRef.current ?? draftKeyRef.current;
      if (key === draftKeyRef.current) editing.current.change++;
      draftOriginRef.current = { ...draftOriginRef.current, dictated: true };
      setVoiceNote(text.split(/\s+/).length >= VOICE_TIDY_MIN_WORDS ? { raw: text } : null);
      setPromptForKey(key, (cur) => (cur.trim() ? `${cur.replace(/\s+$/, "")} ${text}` : text));
      if (key !== draftKeyRef.current) return;
      requestAnimationFrame(() => {
        const el = composerRef.current;
        if (!el || key !== draftKeyRef.current) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    },
    [setPromptForKey]
  );

  // Forget the voice note once its text has left the composer (sent, deleted or tidied).
  useEffect(() => {
    if (voiceNote && !prompt.includes(voiceNote.raw)) setVoiceNote(null);
    // An emptied composer starts a new draft with no history of dictation or pasting.
    if (!prompt.trim()) draftOriginRef.current = emptyDraftOrigin();
  }, [prompt, voiceNote]);

  // Tidy up v3 (ADR 0061). One press streams the cleaned words over the message field. The
  // draft itself is not touched until the stream ends, so Esc, a failure or a reload leave his
  // exact text. The streamed words live in `tidyStream`, outside React state: only the field
  // (or the native bar) re-renders while they arrive.
  const [tidy, setTidyState] = useState<TidyState>(TIDY_IDLE);
  const tidyRef = useRef<TidyState>(TIDY_IDLE);
  const [tidyStream, setTidyStream] = useState<TidyStream | null>(null);
  const setTidy = useCallback((next: TidyState) => {
    tidyRef.current = next;
    setTidyState(next);
  }, []);
  const tidyAbortRef = useRef<AbortController | null>(null);
  // The field as it was at the press: its height is held until the row closes, so nothing moves
  // when the shorter text lands; the caret goes back where it was with his own text.
  const [tidyField, setTidyField] = useState({ height: 0, scrollTop: 0, limit: 0 });
  const tidyCaretRef = useRef<{ start: number; end: number } | null>(null);

  const stopTidyCall = useCallback(() => {
    tidyAbortRef.current?.abort();
    tidyAbortRef.current = null;
    setTidyStream((prev) => {
      prev?.close();
      return null;
    });
  }, []);

  /** After the text changed: the caret at the end, or back where it was in his own text. */
  /** The cleaned words need a taller box: it grows, and holds that height too. */
  const growTidyField = useCallback((height: number) => {
    setTidyField((f) => (height > f.height + 0.5 ? { ...f, height } : f));
  }, []);
  /** Where the streamed words were scrolled to when they landed: the field takes the same place. */
  const tidyLandScrollRef = useRef<number | null>(null);

  const placeTidyCaret = useCallback((back: boolean) => {
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el || (document.activeElement !== el && document.activeElement !== document.body)) return;
      el.focus({ preventScroll: true });
      const at = back && tidyCaretRef.current ? tidyCaretRef.current : { start: el.value.length, end: el.value.length };
      el.setSelectionRange(Math.min(at.start, el.value.length), Math.min(at.end, el.value.length));
    });
  }, []);

  // One press of Tidy up, or one tap on Restructure over the tidy it left (`grouping`).
  const runTidy = useCallback(
    async (key: string, text: string, grouping = false) => {
      stopTidyCall();
      const before = tidyRef.current;
      const started = grouping ? startRestructure(before, text) : startTidy(key, text);
      if (started.phase !== "streaming") return;
      // A second press on a tidied text: the first one's outcome is that he tidied again.
      if (!grouping && before.phase === "done" && before.runId) void reportTidyOutcome(before.runId, tidyOutcome(before, text));
      const abort = new AbortController();
      tidyAbortRef.current = abort;
      const state: TidyStreaming = started;
      // Restructure moves sentences, so its words are not matched against the old ones.
      const stream = createTidyStream({ original: text, startedAt: state.startedAt, ...(grouping ? { offsetOf: tidyFillOffset } : {}) });
      const el = composerRef.current;
      // The exact height, not the rounded one: a third of a pixel would move every line.
      setTidyField({ height: el?.getBoundingClientRect().height ?? 0, scrollTop: el?.scrollTop ?? 0, limit: (el && parseFloat(getComputedStyle(el).maxHeight)) || 0 });
      tidyCaretRef.current = el ? { start: el.selectionStart, end: el.selectionEnd } : null;
      setTidyStream(stream);
      setTidy(state);
      // The state gains the files he named while it streams, so the run is told apart by its press.
      const isCurrent = () => !abort.signal.aborted && tidyRef.current.phase === "streaming" && tidyRef.current.startedAt === state.startedAt;
      let trailer: TidyTrailer | null = null;
      let hits: TidyGuardHit[] = [];
      let clashes: TidyClashChip[] = [];
      let done: TidyDone | null = null;
      try {
        for await (const ev of streamTidy(
          {
            text,
            ...(isHomeDraftKey(key) ? { workspaceId: homeDraftWorkspace(key) ?? activeWorkspaceIdRef.current } : { threadId: key }),
            // The guard compares the groups with his own words from before Tidy up.
            ...(state.base ? { mode: "restructure" as const, source: state.base.original } : {})
          },
          abort.signal
        )) {
          if (!isCurrent()) return;
          if (ev.event === "runner") stream.reset();
          else if (ev.event === "delta") stream.append(ev.data.text);
          else if (ev.event === "refs") setTidy(addTidyRefs(tidyRef.current, ev.data));
          else if (ev.event === "trailer") trailer = ev.data;
          else if (ev.event === "guard") hits = ev.data.hits;
          else if (ev.event === "clash") clashes = ev.data.clashes;
          else if (ev.event === "done") {
            done = ev.data;
            break;
          }
        }
        if (!isCurrent()) return;
        if (!done) {
          setTidy(failTidy(tidyRef.current, "The connection dropped before Tidy up finished. Your text is unchanged."));
          return;
        }
        // The end can arrive in the same moment as the last words. They are painted first and
        // the text lands on the next frame, so the landing changes nothing. A hidden tab
        // paints no frame and is not waited for.
        if (document.visibilityState === "visible") {
          const painted = stream.flushed().then(() => new Promise((resolve) => requestAnimationFrame(resolve)));
          await Promise.race([painted, new Promise((resolve) => setTimeout(resolve, 120))]);
          if (!isCurrent()) return;
        }
        const current = draftsByThreadRef.current[key] ?? "";
        const next = grouping ? finishRestructure(tidyRef.current, current, { done, hits }) : finishTidy(tidyRef.current, current, { done, trailer, hits, clashes });
        // One commit: the last streamed frame goes and the final text is in the field.
        if (next.prompt !== undefined) tidyLandScrollRef.current = document.querySelector("[data-tidy-stream]")?.scrollTop ?? null;
        setTidy(next.state);
        if (next.prompt !== undefined) {
          setPromptForKey(key, next.prompt);
          placeTidyCaret(false);
        }
        if (next.state.phase === "done") hapticFor("tidy");
      } catch (err) {
        if (!isCurrent()) return;
        setTidy(failTidy(tidyRef.current, `${err instanceof Error ? err.message : "Something went wrong."} Your text is unchanged.`));
      } finally {
        stream.close();
        if (tidyAbortRef.current === abort) tidyAbortRef.current = null;
        setTidyStream((prev) => (prev === stream ? null : prev));
      }
    },
    [stopTidyCall, setTidy, setPromptForKey, placeTidyCaret]
  );

  const handleStartTidy = useCallback(() => {
    const text = draftsByThreadRef.current[draftKey] ?? "";
    const cur = tidyRef.current;
    if (cur.phase === "streaming" && cur.key === draftKey) return;
    if (!text.trim()) {
      composerRef.current?.focus();
      showToast("Write or dictate something first, then Tidy up.");
      return;
    }
    hapticFor("tidy");
    void runTidy(draftKey, text);
  }, [draftKey, runTidy, showToast]);
  const handleStartTidyRef = useRef(handleStartTidy);
  handleStartTidyRef.current = handleStartTidy;

  // Cancel: the draft was never touched, so his exact text and caret are simply there again.
  const handleCancelTidy = useCallback(() => {
    if (tidyRef.current.phase !== "streaming") return;
    stopTidyCall();
    setTidy(cancelTidy(tidyRef.current));
    composerRef.current?.focus({ preventScroll: true });
  }, [stopTidyCall, setTidy]);

  const handleRetryTidy = useCallback(() => {
    const cur = tidyRef.current;
    if (cur.phase === "idle") return;
    const text = draftsByThreadRef.current[cur.key] ?? "";
    void runTidy(cur.key, text.trim() ? text : cur.original);
  }, [runTidy]);

  const handleRestructureTidy = useCallback(() => {
    const cur = tidyRef.current;
    if (cur.phase !== "done") return;
    hapticFor("tidy");
    void runTidy(cur.key, draftsByThreadRef.current[cur.key] ?? "", true);
  }, [runTidy]);

  const handleToggleTidy = useCallback((to?: TidyVersion) => {
    const cur = tidyRef.current;
    if (cur.phase !== "done") return;
    const next = toggleTidy(cur, draftsByThreadRef.current[cur.key] ?? "", to);
    setTidy(next.state);
    if (next.prompt !== undefined) {
      setPromptForKey(cur.key, next.prompt);
      // Back in his own words untouched, the caret goes where it was at the press.
      placeTidyCaret(next.prompt === cur.original);
    }
  }, [setTidy, setPromptForKey, placeTidyCaret]);

  const handleUndoTidy = useCallback(() => {
    const cur = tidyRef.current;
    if (cur.phase !== "done") return;
    if (cur.runId) void reportTidyOutcome(cur.runId, tidyOutcome(cur, null));
    const next = undoTidy(cur);
    setTidy(next.state);
    if (next.prompt !== undefined) setPromptForKey(cur.key, next.prompt);
    composerRef.current?.focus({ preventScroll: true });
    placeTidyCaret(true);
  }, [setTidy, setPromptForKey, placeTidyCaret]);

  const handleTidyFrame = useCallback((frame: Partial<TidyFrame>) => setTidy(setTidyFrame(tidyRef.current, frame)), [setTidy]);
  const handleAnswerTidy = useCallback((id: string, answer: number | null) => setTidy(answerTidyQuestion(tidyRef.current, id, answer)), [setTidy]);
  const handleTidyDefaults = useCallback(() => setTidy(answerTidyDefaults(tidyRef.current)), [setTidy]);
  const handleDropTidyQuestion = useCallback((id: string) => setTidy(dropTidyQuestion(tidyRef.current, id)), [setTidy]);
  const handleDropTidyRef = useCallback((id: string) => setTidy(dropTidyRef(tidyRef.current, id)), [setTidy]);
  const handleSettleTidyClash = useCallback((id: string, as: "dismissed" | "added") => setTidy(settleTidyClash(tidyRef.current, id, as)), [setTidy]);
  const handlePickTidyRef = useCallback(
    (from: { choice: string } | { superseded: string }, path: string) => setTidy(pickTidyRef(tidyRef.current, from, path)),
    [setTidy]
  );

  const applyTidyChip = useCallback(
    (change: (state: TidyFinished, text: string) => { state: TidyState; prompt?: string; needsPlace?: true }): "done" | "place" => {
      const cur = tidyRef.current;
      if (cur.phase !== "done") return "done";
      const next = change(cur, draftsByThreadRef.current[cur.key] ?? "");
      setTidy(next.state);
      if (next.prompt !== undefined) setPromptForKey(cur.key, next.prompt);
      return next.needsPlace ? "place" : "done";
    },
    [setTidy, setPromptForKey]
  );
  const handleRestoreTidyChip = useCallback((id: string) => applyTidyChip((state, text) => restoreTidyChip(state, text, id)), [applyTidyChip]);
  const handlePlaceTidyChip = useCallback((id: string) => void applyTidyChip((state, text) => placeTidyChipAtEnd(state, text, id)), [applyTidyChip]);
  const handleSeeTidyChip = useCallback((id: string) => void applyTidyChip((state) => ({ state: seeTidyChip(state, id) })), [applyTidyChip]);

  const handleDismissTidy = useCallback(() => {
    setTidy(TIDY_IDLE);
    composerRef.current?.focus({ preventScroll: true });
  }, [setTidy]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!isTidyShortcut(e) || e.isComposing || (!composerRef.current && !hasNativeComposer())) return;
      e.preventDefault();
      handleStartTidyRef.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const tidyHere = tidy.phase !== "idle" && tidy.key === draftKey ? tidy : null;
  const tidyRunning = tidyHere?.phase === "streaming";
  useLayoutEffect(() => {
    const next = clearTidyOnEmpty(tidy, draftKey, prompt);
    if (next === tidy) return;
    setTidy(next);
    setTidyField({ height: 0, scrollTop: 0, limit: 0 });
  }, [tidy, draftKey, prompt, setTidy]);
  const tidyStreamHere = tidyRunning ? tidyStream : null;
  // The layer over the box goes away: the box shows the same place. Where the words landed,
  // or after Esc or a failure where his own text was scrolled to at the press.
  const tidyLayerShown = Boolean(tidyStreamHere);
  const tidyLayerRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (tidyLayerRef.current === draftKey && !tidyLayerShown && composerRef.current) {
      composerRef.current.scrollTop = tidyLandScrollRef.current ?? tidyField.scrollTop;
    }
    if (!tidyLayerShown) tidyLandScrollRef.current = null;
    tidyLayerRef.current = tidyLayerShown ? draftKey : null;
  }, [tidyLayerShown, draftKey]);

  // Esc while the words stream cancels; with the tidied text in the box it goes back to his own
  // (the tidied one stays a tap away). It comes before Esc stops a run; a menu or dialog that is
  // open takes its own Esc first.
  const tidyEsc = tidyRunning ? "cancel" : tidyHere?.phase === "done" && tidyHere.showing !== "original" ? "original" : null;
  useEffect(() => {
    if (!tidyEsc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (tidyEsc === "original" && !target?.closest('[data-craft="composer"], [data-craft="tidy-row"]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (tidyEsc === "cancel") handleCancelTidy();
      else handleToggleTidy("original");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tidyEsc, handleCancelTidy, handleToggleTidy]);

  // Read-only while the words stream, without `readOnly`: that would drop a phone's keyboard.
  useEffect(() => {
    const el = composerRef.current;
    if (!tidyRunning || !el) return;
    const refuse = (e: Event) => e.preventDefault();
    el.addEventListener("beforeinput", refuse);
    return () => el.removeEventListener("beforeinput", refuse);
  }, [tidyRunning]);

  // User edits (including clearing and retyping the same words) are newer than
  // a send already being acknowledged. Focus and input are separate ownership changes.
  const editing = useRef({ change: 0, focus: 0 });
  // Auto-detect @<role> / @grok-<role> in the prompt input for smooth persona switching
  function handlePromptChange(value: string) {
    if (value !== prompt) editing.current.change++;
    setPrompt(value);
    markComposerTyping();
    const tid = activeThreadIdRef.current;
    const mention = detectComposerPersona(value, personas.map((p) => p.id));
    if (mention) {
      setSelectedAgentForThread(tid, mention.agent);
      setSelectedPersona(mention.role);
    } else if (/@claude\b/i.test(value)) {
      setSelectedAgentForThread(tid, "claude");
    } else if (/@antigravity\b/i.test(value)) {
      setSelectedAgentForThread(tid, "antigravity");
    }
  }

  const refreshGitStatusDebounced = useCallback((workspaceId: string, threadId: string) => {
    if (
      activeWorkspaceIdRef.current !== workspaceId ||
      activeThreadIdRef.current !== threadId
    ) {
      return;
    }
    const now = Date.now();
    const last = lastGitRefreshRef.current[threadId] ?? 0;
    if (now - last < 2500) return;
    lastGitRefreshRef.current[threadId] = now;
    lookAtChanges();
  }, [lookAtChanges]);

  const applyThreadLiveUpdates = useCallback(
    (
      threadId: string,
      res: {
        worktreeBranch?: string;
        liveContextUsage?: ThreadRecord["contextUsage"];
      }
    ) => {
      if (!res.worktreeBranch && !res.liveContextUsage) return;
      setThreads((prev) =>
        prev.map((t) => {
          if (t.id !== threadId) return t;
          // A live reading carries no cache state; the last turn's stays until the thread reloads.
          const liveCtx = res.liveContextUsage && {
            ...res.liveContextUsage,
            cache: t.agentContextUsage?.[res.liveContextUsage.agent]?.cache ?? null
          };
          return {
            ...t,
            ...(res.worktreeBranch ? { worktreeBranch: res.worktreeBranch } : {}),
            ...(liveCtx
              ? {
                  contextUsage: liveCtx,
                  agentContextUsage: {
                    ...t.agentContextUsage,
                    [liveCtx.agent]: liveCtx
                  }
                }
              : {})
          };
        })
      );
    },
    []
  );

  const pauseFollowUps = useCallback((threadId: string) => {
    updateQueuedPrompts((prev) => prev.some((item) => item.threadId === threadId && !item.paused)
      ? prev.map((item) => item.threadId === threadId ? { ...item, paused: true } : item)
      : prev
    );
  }, [updateQueuedPrompts]);

  const consumeRunEvents = useCallback(
    async (opts: {
      events: AsyncIterable<StreamEvent>;
      threadId: string;
      workspaceId: string;
      initialMsg: ThreadMessage;
      userMessageLocalId?: string;
      onAccepted?: () => void;
    }): Promise<{ finalText: string; error?: string; hasPendingQuestions: boolean; cancelled: boolean }> => {
      let currentMsg = opts.initialMsg;
      let activeAssistantId = opts.initialMsg.id;
      let activeUserId = opts.userMessageLocalId;
      let acknowledged = activeUserId === undefined;
      let finalText = currentMsg.content;
      let streamErr: string | undefined;
      let cancelled = false;

      let rafHandle: number | null = null;
      let hasText = Boolean(currentMsg.content.trim());
      let pendingUpdates: Array<{
        worktreeBranch?: string;
        liveContextUsage?: ThreadRecord["contextUsage"];
      }> = [];
      let pendingDirty = false;

      const flushNow = () => {
        if (rafHandle !== null) {
          window.cancelAnimationFrame(rafHandle);
          rafHandle = null;
        }
        const nextMsg = currentMsg;
        const assistantIdToMatch = activeAssistantId;
        updateThreadMessages(opts.threadId, (prev) =>
          prev.some((m) => m.id === assistantIdToMatch)
            ? prev.map((m) => (m.id === assistantIdToMatch ? nextMsg : m))
            : [...prev, nextMsg]
        );
        if (activeAssistantId !== nextMsg.id) {
          activeAssistantId = nextMsg.id;
        }
        if (pendingUpdates.length > 0) {
          for (const upd of pendingUpdates) {
            applyThreadLiveUpdates(opts.threadId, upd);
          }
          pendingUpdates = [];
        }
        if (pendingDirty) {
          pendingDirty = false;
          refreshGitStatusDebounced(opts.workspaceId, opts.threadId);
        }
      };

      const scheduleFlush = () => {
        if (document.hidden) flushNow();
        else rafHandle ??= window.requestAnimationFrame(flushNow);
      };

      const flushIfHidden = () => {
        if (document.hidden && rafHandle !== null) flushNow();
      };
      document.addEventListener("visibilitychange", flushIfHidden);
      try {
        for await (const ev of opts.events) {
          if (ev.type === "ping") continue;
          if (ev.type === "run") {
            currentMsg = applyStreamEventToMessage(currentMsg, ev).msg;
            scheduleFlush();
            const nextRunId = typeof ev.data.runId === "string" ? ev.data.runId : undefined;
            const serverUserMsgId =
              typeof ev.data.userMessageId === "string" ? ev.data.userMessageId : undefined;
            if (nextRunId || serverUserMsgId) {
              updateThreadRunInfo(opts.threadId, activeAssistantId, {
                ...(nextRunId ? { runId: nextRunId } : {}),
                ...(serverUserMsgId ? { userMessageId: serverUserMsgId } : {})
              });
            }
            if (nextRunId) {
              acknowledged = true;
              opts.onAccepted?.();
            }
            if (serverUserMsgId && activeUserId && activeUserId !== serverUserMsgId) {
              const targetUserLocalId = activeUserId;
              activeUserId = serverUserMsgId;
              updateThreadMessages(opts.threadId, (prev) =>
                prev.map((m) =>
                  m.id === targetUserLocalId
                    ? { ...m, id: serverUserMsgId, clientKey: m.clientKey ?? targetUserLocalId }
                    : m
                )
              );
            }
            continue;
          }
          if (ev.type === "reconnecting" || ev.type === "reconnected") {
            currentMsg = applyStreamEventToMessage(currentMsg, ev).msg;
            flushNow();
          }
          if (ev.type === "reconnected") continue;
          // The bar's one line says the hub is gone (F64); nothing claims the agent still runs.
          if (ev.type === "reconnecting") continue;
          if (ev.type === "end") {
            cancelled = ev.data.status === "cancelled";
            if (cancelled) {
              currentMsg = {
                ...currentMsg,
                metadata: {
                  ...currentMsg.metadata,
                  cancelled: true,
                  error: undefined,
                  pending: false,
                  questions: undefined,
                  runSummary: undefined
                }
              };
            }
            if (ev.data.status === "expired") {
              streamErr = "Lost track of this run; reloading the thread from the server.";
            }
            continue;
          }

          if ((ev.type === "outputs" || ev.type === "done") && Array.isArray(ev.data.outputs) &&
              activeWorkspaceIdRef.current === opts.workspaceId) {
            const files = ev.data.outputs as RunOutputRecord[];
            if (files[0]) setOutputs(prev => withRunOutputs(prev, files[0]!.runId, files));
            // The reply names only the files it draws. The Files list wants all of them.
            const totals = ev.data.outputTotals as OutputTotals | undefined;
            if (totals?.saved && !totals.live) {
              const { runId } = totals;
              void fetchOutputs({ runId }).then(all => {
                if (activeWorkspaceIdRef.current === opts.workspaceId) setOutputs(prev => [...all, ...prev.filter(o => o.runId !== runId)]);
              }).catch(() => undefined);
            }
          }
          const prevId = currentMsg.id;
          const res = applyStreamEventToMessage(currentMsg, ev);
          currentMsg = res.msg;
          if (currentMsg.content) finalText = currentMsg.content;

          if (prevId !== currentMsg.id) {
            migrateQuestionDraft(prevId, currentMsg.id);
            updateThreadRunInfo(opts.threadId, activeAssistantId, {
              streamingMessageId: currentMsg.id
            });
          }

          if (res.worktreeBranch || res.liveContextUsage) {
            pendingUpdates.push({
              ...(res.worktreeBranch ? { worktreeBranch: res.worktreeBranch } : {}),
              ...(res.liveContextUsage ? { liveContextUsage: res.liveContextUsage } : {})
            });
          }
          if (res.gitDirty) {
            pendingDirty = true;
          }
          if (res.error) {
            streamErr = res.error;
            setThreadError(opts.threadId, res.error);
          }

          if (!hasText && currentMsg.content.trim()) {
            hasText = true;
            flushNow();
          } else if ((ev.type === "delta" || ev.type === "thinking") && prevId === currentMsg.id) {
            scheduleFlush();
          } else {
            flushNow();
          }
        }
      } catch (err) {
        if (acknowledged) pauseFollowUps(opts.threadId);
        throw err;
      } finally {
        document.removeEventListener("visibilitychange", flushIfHidden);
        if (currentMsg.metadata?.outputs?.some(o => o.generating)) {
          currentMsg = { ...currentMsg, metadata: { ...currentMsg.metadata, outputs: currentMsg.metadata.outputs.filter(o => !o.generating) } };
        }
        flushNow();
        if (acknowledged && streamErr && !cancelled) pauseFollowUps(opts.threadId);
        clearThreadRun(opts.threadId, activeAssistantId);
      }

      const hasPendingQuestions = Boolean(
        pendingBatch([currentMsg])
      );
      return { finalText, error: streamErr, hasPendingQuestions, cancelled };
    },
    [
      applyThreadLiveUpdates,
      clearThreadRun,
      pauseFollowUps,
      refreshGitStatusDebounced,
      setThreadError,
      showToast,
      updateThreadMessages,
      updateThreadRunInfo
    ]
  );

  const runStreamingTurn = useCallback(
    async (opts: {
      promptText: string;
      projectStart?: ProjectStart;
      provenance?: TurnProvenance;
      agent: string;
      persona?: string;
      threadId: string;
      workspaceId: string;
      mode: ThreadMode;
      onAccepted?: () => void;
      placeAtTop?: boolean;
      observedQuestionId?: string;
      questionReply?: { messageId: string; answers: Record<string, string | string[]>; notes?: Record<string, string> };
      explicitTarget?: boolean;
      switchAgent?: boolean;
      /** Tidy up's frame: the choice goes to the server, which adds the lines (ADR 0061). */
      tidyFrame?: TidyFrameChoice;
      /** The same lines, to show under his words until the server's copy arrives. */
      tidyFrameShown?: string;
      /** What he marked in files: a pick and points (ADR 0082). */
      fileMarks?: Marks;
      /** The files of this turn and the draft they came from (ADR 0064). */
      files?: AttachmentSendFiles & { clientSendId?: string; draftRevision?: number; preThreadKey?: string };
      /** Approval key matching a heavy-send warning (>10k tokens or >10 images). */
      heavySendApproval?: string;
      /** Approval keys for masked pictures Luka chose to send natively. */
      pictureSecretApprovals?: string[];
      /** A follow-up the hub holds: it sends its own copy of the words and files. */
      followUp?: { id: string; auto: boolean };
      /** The composer's own id for this send, words alone included (Calm 10b). */
      clientSendId?: string;
      /** The caller tells him itself when the hub does not take it (a sent message's editor). */
      quietRefusal?: boolean;
    } & HandoffOptions): Promise<{ text: string; error?: string; status?: number; code?: string; body?: unknown }> => {
      // The last line of the hub gate (F64): whatever path called, nothing leaves while the Mac
      // does not answer or was not read again. The caller keeps what it would have sent.
      if (!reachAllowsSend(hubReach())) {
        void checkHub();
        return { text: "", error: "The Mac is not answering. Nothing was sent.", status: 503, code: "hub_unreachable" };
      }
      if (runsByThreadRef.current[opts.threadId]) {
        const msg = "This thread already has an active run in progress.";
        showToast(msg);
        return { text: "", error: msg };
      }
      setThreadError(opts.threadId, null);
      setErrorThreadIds((prev) => {
        if (!prev.has(opts.threadId)) return prev;
        const next = new Set(prev);
        next.delete(opts.threadId);
        return next;
      });

      const userId = `local-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const userMsg: ThreadMessage = {
        id: userId,
        clientKey: userId,
        threadId: opts.threadId,
        role: "user",
        agent: "luka",
        content: opts.promptText,
        metadata: {
          ...(opts.projectStart ? { projectStart: opts.projectStart } : {}),
          ...(opts.questionReply ? { questionReplyTo: opts.questionReply.messageId } : {}),
          ...(opts.tidyFrame && opts.tidyFrameShown ? { tidyFrame: { ...opts.tidyFrame, text: opts.tidyFrameShown } } : {}),
          ...(opts.fileMarks?.length ? { fileMarks: { marks: [...opts.fileMarks], text: "" } } : {}),
          ...(opts.files ? { attachments: opts.files.receipts, ...(opts.files.provisional ? { attachmentsPending: true } : {}) } : {})
        },
        createdAt: new Date().toISOString()
      };
      const assistantId = `local-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const placeholder: ThreadMessage = {
        id: assistantId,
        clientKey: assistantId,
        threadId: opts.threadId,
        role: "assistant",
        agent: opts.agent,
        content: "",
        metadata: opts.persona
          ? {
              personaId: opts.persona,
              personaHandle: `@${opts.persona}`
            }
          : null,
        createdAt: new Date().toISOString()
      };

      const ac = new AbortController();
      setThreadRun(opts.threadId, {
        threadId: opts.threadId,
        workspaceId: opts.workspaceId,
        agent: opts.agent,
        runId: null,
        streamingMessageId: assistantId,
        abortController: ac,
        startedAt: new Date().toISOString()
      });
      const restorePosition = opts.placeAtTop && activeThreadIdRef.current === opts.threadId && viewModeRef.current === "thread"
        ? placePrompt(opts.threadId, opts.questionReply ? answersPromptKey(opts.questionReply.messageId) : userId) : undefined;
      const observed = opts.observedQuestionId;
      const clientSendId = opts.clientSendId ?? opts.followUp?.id ?? opts.files?.clientSendId ?? (observed || opts.questionReply || opts.files ? userId : undefined);
      updateThreadMessages(opts.threadId, (prev) => [
        ...(observed ? prev.map(m => m.id === observed
          ? { ...m, metadata: { ...m.metadata, questionSupersededBy: userId } } : m) : prev),
        userMsg, placeholder
      ]);

      let finalText = "";
      let streamErr: string | undefined;
      let hasPendingQuestions = false;
      let accepted = false;
      let cancelled = false;
      let refusal: { status: number; code?: string; body?: unknown } | undefined;
      /** The connection failed before the hub answered: no run started, nothing failed (F64). */
      let unanswered = false;

      try {
        await waitForSelection(opts.threadId, opts.agent);
        const result = await consumeRunEvents({
          events: streamChat(
            {
              agent: opts.agent,
              persona: opts.persona,
              prompt: opts.promptText,
              threadId: opts.threadId,
              workspaceId: opts.workspaceId,
              mode: opts.mode,
              provenance: opts.provenance,
              questionReply: opts.questionReply,
              projectStart: opts.projectStart,
              observedQuestionId: observed ?? null,
              clientSendId,
              explicitTarget: opts.explicitTarget,
              switchAgent: opts.switchAgent,
              tidyFrame: opts.tidyFrame,
              ...(opts.fileMarks?.length ? { fileMarks: opts.fileMarks } : {}),
              attachments: opts.files?.items,
              draftRevision: opts.files?.draftRevision,
              preThreadKey: opts.files?.preThreadKey,
              heavySendApproval: opts.heavySendApproval,
              pictureSecretApprovals: opts.pictureSecretApprovals ?? opts.files?.pictureSecretApprovals,
              followUp: opts.followUp,
              handoffIntent: opts.handoffIntent,
              handoffOverrideMarkdown: opts.handoffOverrideMarkdown
            },
            ac.signal
          ),
          threadId: opts.threadId,
          workspaceId: opts.workspaceId,
          initialMsg: placeholder,
          userMessageLocalId: userId,
          onAccepted: () => {
            if (accepted) return;
            accepted = true;
            opts.onAccepted?.();
          }
        });
        finalText = result.finalText;
        streamErr = result.error;
        hasPendingQuestions = result.hasPendingQuestions;
        cancelled = result.cancelled;
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          streamErr = err instanceof Error ? err.message : "Streaming failed";
          if (err instanceof ApiError) refusal = { status: err.status, code: errorCode(err), body: err.body };
          unanswered = isTransportFailure(err);
        }
      }

      if (!accepted && !streamErr && !ac.signal.aborted) {
        streamErr = "The hub did not confirm the message. Check the thread before trying again.";
      }
      let reconciled = false;
      if (!accepted) {
        // A lost first SSE packet can hide a committed send. Only our own nonce proves delivery.
        if (clientSendId) {
          const remote = await fetchThread(opts.threadId).catch(() => null);
          if (remote?.messages.some(m => m.role === "user" && m.metadata?.clientSendId === clientSendId)) {
            // Only delivery is known. Leave the run outcome to the refresh below.
            reconciled = true;
            streamErr = undefined;
            refusal = undefined;
            accepted = true;
            opts.onAccepted?.();
          }
        }
        if (!accepted) restorePosition?.();
        updateThreadMessages(opts.threadId, prev => prev
          .filter(m => m.clientKey !== userId && m.clientKey !== assistantId)
          .map(m => !accepted && m.metadata?.questionSupersededBy === userId
            ? { ...m, metadata: { ...m.metadata, questionSupersededBy: undefined } } : m));
      }

      const viewingThisThread =
        opts.threadId === activeThreadIdRef.current && viewModeRef.current === "thread";
      const runThreadTitle =
        threadsRef.current.find((t) => t.id === opts.threadId)?.title ?? "Thread";
      const notifyRunMoment = (moment: NotificationMoment, bodyText: string) => {
        if (
          typeof document === "undefined" ||
          !shouldFireDesktopNotification({
            permission: getNotificationPermission(),
            enabled: readNotificationsEnabled(),
            lookingAtThread: lookingAtThread(opts.threadId, activeThreadIdRef.current, viewModeRef.current === "thread"),
            moment,
            runMs: Date.now() - Date.parse(userMsg.createdAt)
          })
        ) {
          return;
        }
        const prefix =
          moment === "needs_you"
            ? `${runThreadTitle} needs you`
            : moment === "error"
              ? `${runThreadTitle} hit a snag`
              : `${runThreadTitle} finished`;
        showRunNotification({
          title: prefix,
          body: bodyText,
          threadId: opts.threadId,
          onFocusThread: (targetId) => {
            const found = threadsRef.current.find((t) => t.id === targetId);
            if (found) void selectThreadRef.current(found);
          }
        });
      };

      // Another device was first, the hub holds the follow-up back, or a heavy send needs confirmation: say so calmly.
      const calm =
        (!accepted &&
        refusal &&
        (isTakenElsewhere(refusal.code) ||
          refusal.code === "heavy_send_confirmation_required" ||
          (opts.followUp && refusal.status === 409))) ||
        (!accepted && opts.quietRefusal);
      if (!calm && !(unanswered && !accepted) && streamErr && (opts.agent === "claude" || streamErr.includes("personal Claude sign-in"))) checkLogin?.("status");
      if (unanswered && !accepted) {
        // The bar's line says the Mac is unreachable and the draft is back in the box. No error
        // card, no "run failed", no notification: the hub never said it took the message.
        setThreadError(opts.threadId, null);
        streamErr = "The hub did not answer. Your message is back in the box.";
      } else if (calm || streamErr?.includes("Check your personal Claude sign-in in Usage.")) {
        setThreadError(opts.threadId, null);
      } else if (cancelled) {
        setThreadError(opts.threadId, null);
        if (viewingThisThread) showToast("Run stopped", "quiet");
      } else if (streamErr) {
        noteRunEndRef.current(opts.threadId, "failed");
        if (accepted || !opts.questionReply) setThreadError(opts.threadId, streamErr);
        // An answer the hub never confirmed is the caller's to explain (the card, or Reply's check).
        if (opts.threadId !== activeThreadIdRef.current && (accepted || !opts.questionReply)) showToast(`${runThreadTitle}: ${streamErr}`, "error");
        setErrorThreadIds((prev) => {
          const next = new Set(prev);
          next.add(opts.threadId);
          return next;
        });
        notifyRunMoment("error", streamErr.slice(0, 140));
      } else if (!ac.signal.aborted && !reconciled) {
        if (hasPendingQuestions) {
          notifyRunMoment("needs_you", "Please answer the pending questions to continue.");
        } else {
          notifyRunMoment("done", "Finished and ready for review.");
        }
        setRecentlyFinishedThreadId(opts.threadId);
        noteRunEndRef.current(opts.threadId, hasPendingQuestions ? "needs-you" : "done");
        if (!viewingThisThread) {
          setUnreadDoneThreadIds((prev) => {
            const next = new Set(prev);
            next.add(opts.threadId);
            return next;
          });
        }
      }

      // Sync persisted DB messages, threads & workspace summaries without disturbing whichever view is open.
      const syncWork: Promise<unknown>[] = [
        fetchThreads().then(setThreads).catch(() => undefined),
        fetchWorkspaces().then(({ workspaces: wsList }) => setWorkspaces(wsList)).catch(() => undefined),
        loadThreadMessages(opts.threadId).catch(() => undefined)
      ];
      if (opts.workspaceId === activeWorkspaceIdRef.current) {
        lastLoadedWsRef.current = null;
        syncWork.push(
          loadWorkspaceDetails(opts.workspaceId, activeThreadIdRef.current).catch(() => undefined)
        );
      }
      await Promise.all(syncWork);
      return { text: finalText, error: cancelled ? "Run stopped" : streamErr, ...refusal };
    },
    [
      checkLogin,
      waitForSelection,
      placePrompt,
      consumeRunEvents,
      loadThreadMessages,
      loadWorkspaceDetails,
      setThreadError,
      setThreadRun,
      showToast,
      updateThreadMessages
    ]
  );

  // Clean up all client SSE subscriptions when App itself unmounts.
  useEffect(() => {
    return () => {
      for (const liveRun of Object.values(runsByThreadRef.current)) {
        liveRun.abortController.abort();
      }
    };
  }, []);

  const attachToRunSnapshot = useCallback(
    async (threadId: string, run: RunSnapshotWithState) => {
      if (runsByThreadRef.current[threadId]) return;

      const curMsgs = messagesByThreadRef.current[threadId] ?? [];
      if (run.state?.messageId && curMsgs.some((m) => m.id === run.state.messageId)) {
        return;
      }
      if (run.userMessageId) {
        const uIdx = curMsgs.findIndex((m) => m.id === run.userMessageId);
        if (uIdx >= 0 && curMsgs.slice(uIdx + 1).some((m) => m.role === "assistant")) {
          return;
        }
      }

      const ac = new AbortController();
      const assistantKey = `local-run-${run.id}`;
      const hydratedId = run.state?.messageId ?? assistantKey;
      const initialMsg: ThreadMessage = {
        id: hydratedId,
        clientKey: assistantKey,
        threadId,
        role: "assistant",
        agent: run.agent,
        content: run.state?.partialText ?? "",
        metadata: {
          ...run.state?.progress,
          ...(run.state?.model ? { model: run.state.model } : {}),
          ...(run.state?.effort ? { effort: run.state.effort } : {}),
          ...(run.state?.contextUsage ? { contextUsage: run.state.contextUsage } : {}),
          ...(run.state?.worktreeBranch ? { worktreeBranch: run.state.worktreeBranch } : {}),
          ...(run.state?.activity && run.state.activity.length > 0
            ? { activity: run.state.activity }
            : {}),
          ...(run.state?.pending ? { pending: true } : {}),
          ...(run.state?.error ? { error: run.state.error } : {}),
          ...(run.state?.outputs ? { outputs: run.state.outputs, outputTotals: run.state.outputTotals } : {}),
          ...(run.state?.questions ? { questions: run.state.questions } : {}),
          ...(run.state?.narrations ? { narrations: run.state.narrations } : {}),
          ...(run.state?.todos && run.state.todos.length > 0 ? { todos: run.state.todos } : {}),
          ...(run.state?.ci ? { ci: run.state.ci } : {})
        },
        createdAt: run.startedAt
      };

      setThreadRun(threadId, {
        threadId,
        workspaceId: run.workspaceId,
        agent: run.agent,
        runId: run.id,
        userMessageId: run.userMessageId ?? null,
        streamingMessageId: hydratedId,
        abortController: ac,
        startedAt: run.startedAt
      });

      if (run.state?.contextUsage || run.state?.worktreeBranch) {
        const ctx = run.state.contextUsage;
        applyThreadLiveUpdates(threadId, {
          ...(run.state.worktreeBranch ? { worktreeBranch: run.state.worktreeBranch } : {}),
          ...(ctx
            ? {
                liveContextUsage: {
                  usedTokens: ctx.usedTokens,
                  contextWindow: ctx.contextWindow ?? null,
                  outputTokens: ctx.outputTokens ?? null,
                  cacheReadTokens: ctx.cacheReadTokens ?? null,
                  cacheCreationTokens: ctx.cacheCreationTokens ?? null,
                  model: ctx.model ?? run.state.model ?? null,
                  agent: run.agent,
                  updatedAt: new Date().toISOString()
                }
              }
            : {})
        });
      }

      updateThreadMessages(threadId, (prev) =>
        prev.some((m) => m.id === initialMsg.id) ? prev : [...prev, initialMsg]
      );

      try {
        const result = await consumeRunEvents({
          events: streamRun(run.id, ac.signal, run.lastSeq ?? 0),
          threadId,
          workspaceId: run.workspaceId,
          initialMsg
        });
        if (result.cancelled && threadId === activeThreadIdRef.current) {
          setThreadError(threadId, null);
          showToast("Run stopped", "quiet");
        }
        if (!result.cancelled && !ac.signal.aborted) {
          noteRunEndRef.current(threadId, result.error ? "failed" : result.hasPendingQuestions ? "needs-you" : "done");
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setThreadError(threadId, (err as Error).message);
        }
      }

      await Promise.all([
        fetchThreads().then((refreshed) => setThreads(refreshed)).catch(() => undefined),
        loadThreadMessages(threadId).catch(() => undefined),
        ...(run.workspaceId === activeWorkspaceIdRef.current
          ? [
              (() => {
                lastLoadedWsRef.current = null;
                return loadWorkspaceDetails(run.workspaceId, activeThreadIdRef.current).catch(
                  () => undefined
                );
              })()
            ]
          : [])
      ]);
    },
    [
      applyThreadLiveUpdates,
      consumeRunEvents,
      loadThreadMessages,
      loadWorkspaceDetails,
      setThreadError,
      setThreadRun,
      showToast,
      updateThreadMessages
    ]
  );

  attachToRunRef.current = attachToRunSnapshot;

  const { beforeJobRef, sendToJob, openAutoRunThread, fixInThread, focusMessageBox } = useAutoRunJobs({ booting, authBlocked, setAutoRunState, setAutoRunLink, activeThreadId, activeAutoRun, runsByThreadRef, attachToRunSnapshot, loadThreadMessages, composerRef, setAutoRunSheetOpen, threadsRef, showToast, setThreads, activeThread, viewModeRef, activeThreadIdRef, handleSelectThread, handleNewThread, setPromptForKey, theme });
  const leaveJobPage = () => {
    const back = threadsRef.current.find((t) => t.id === beforeJobRef.current && !t.autoRunId);
    beforeJobRef.current = null;
    if (back) void handleSelectThread(back);
    else goHome();
  };


  // Fallback re-attach when opening a thread that has no live stream in this tab
  // (e.g. a run started from another tab).
  useEffect(() => {
    if (!activeThreadId || booting || runsByThreadRef.current[activeThreadId]) return;
    const threadId = activeThreadId;
    let cancelled = false;

    void (async () => {
      const run = await fetchActiveRun(threadId).catch(() => null);
      if (!run || cancelled || runsByThreadRef.current[threadId]) return;
      await attachToRunSnapshot(threadId, run);
    })();

    return () => {
      cancelled = true;
    };
  }, [activeThreadId, booting, attachToRunSnapshot]);

  function stopGeneration(
    targetThreadId: string | null = activeThreadIdRef.current,
    nextQueuedId?: string
  ) {
    if (!targetThreadId) return;
    const runId = runsByThreadRef.current[targetThreadId]?.runId;
    const stoppingRuns = stoppingRunsRef.current;
    if (!runId || stoppingRuns.has(targetThreadId)) return;
    stoppingRuns.set(targetThreadId, runId);
    setStoppingThreads(new Set(stoppingRuns.keys()));
    hapticFor("stop");

    if (nextQueuedId) {
      updateQueuedPrompts((prev) => {
        const next = prev.find((item) => item.id === nextQueuedId);
        return next ? [{ ...next, paused: false }, ...prev.filter((item) => item.id !== nextQueuedId)] : prev;
      });
    } else {
      pauseFollowUps(targetThreadId);
    }

    // Keep listening until the detached run reaches a terminal state on the server.
    void cancelRun(runId, nextQueuedId).catch(() => {
      if (stoppingRuns.get(targetThreadId) !== runId) return;
      pauseFollowUps(targetThreadId);
      clearStopping(targetThreadId, runId);
      showToast("Couldn’t stop the run. Try again.", "error");
    });
  }

  // Esc stops the running agent from anywhere in the thread (ADR 0048 C6), unless a field, a
  // card, a menu or a dialog takes it first. The composer handles its own Esc.
  const stopGenerationRef = useRef(stopGeneration);
  stopGenerationRef.current = stopGeneration;
  const escStopsRun = busy && !activeThread?.autoRunId && viewMode === "thread";
  useEffect(() => {
    if (!escStopsRun) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [data-radix-popper-content-wrapper]')) return;
      stopGenerationRef.current(activeThreadIdRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [escStopsRun]);

  const workspaceCopies = useWorkspaceCopyApprovals(activeThreadId, attachmentStripHandlers.onWorkspacePath);

  const executePromptInThread = useCallback(
    async (opts: {
      promptText: string;
      agent: string;
      persona?: string;
      threadId: string;
      workspaceId: string;
      mode: ThreadMode;
      explicitTarget?: boolean;
      tidyFrame?: TidyFrameChoice;
      tidyFrameShown?: string;
      fileMarks?: Marks;
      files?: AttachmentSendFiles & { clientSendId?: string };
      heavySendApproval?: string;
      pictureSecretApprovals?: string[];
      /** One id per retry of one failed turn on one engine: a lost answer and a second tap start one turn. */
      clientSendId?: string;
      onAccepted?: () => void;
      /** The hub moves the thread to this engine with the turn, only if it takes the turn. */
      switchAgent?: boolean;
    } & HandoffOptions) => {
      return await runStreamingTurn(opts);
    },
    [runStreamingTurn]
  );

  /** The files of the request a failed reply answered, ready to go again as one retry. */
  const requestFiles = useCallback((threadId: string, replyId: string, agent: string) => {
    const list = messagesByThreadRef.current[threadId] ?? [];
    const rawAttachments = requestBefore(list, replyId)?.metadata?.attachments ?? [];
    const files = attachmentsEnabled ? filesToSend(rawAttachments) : undefined;
    const secretApprovals = pictureSecretApprovalsFromReceipts(rawAttachments, agent);
    return (
      files && {
        ...files,
        clientSendId: retrySendId(list, replyId, agent),
        ...(secretApprovals.length > 0 ? { pictureSecretApprovals: secretApprovals } : {})
      }
    );
  }, [attachmentsEnabled]);

  const isWaitingForDecision = useCallback((threadId: string) => {
    return threadsAwaitingReply.has(threadId) ||
      pendingQuestionCount(messagesByThreadRef.current[threadId] ?? []) > 0;
  }, [threadsAwaitingReply]);

  /**
   * Another run in the thread, as far as this page knows. A page in the background does not
   * ask, so its answer is old: for a follow-up with files the hub itself refuses a busy thread.
   */
  const remoteRunBlocks = useCallback((item: QueuedPrompt) =>
    !(item.files && document.hidden) && activeRuns.some((run) => run.threadId === item.threadId), [activeRuns]);

  const sendQueuedPrompt = useCallback(async (item: QueuedPrompt, auto = false) => {
    const { threadId } = item;
    const thread = threadsRef.current.find((t) => t.id === threadId);
    const sendingItems = sendingQueueRef.current;
    if (!thread || item.keep === "saving" || item.takingBack || sendingItems.has(threadId) || runsByThreadRef.current[threadId] ||
        stoppingRunsRef.current.has(threadId) || isWaitingForDecision(threadId) || remoteRunBlocks(item)) return;

    sendingItems.set(threadId, item.id);
    setSendingQueue(new Map(sendingItems));
    let accepted = false;
    let result: Awaited<ReturnType<typeof runStreamingTurn>> | undefined;
    try {
      const secretApprovals = item.files?.pictureSecretApprovals ?? item.pictureSecretApprovals;
      result = await runStreamingTurn({
        // One without files goes out under its own id: a copy sent before a reload is not sent again.
        ...(item.files ? { files: item.files, followUp: { id: item.id, auto } } : { clientSendId: item.id }),
        ...(secretApprovals?.length ? { pictureSecretApprovals: secretApprovals } : {}),
        promptText: item.text,
        provenance: item.provenance,
        agent: item.agent,
        persona: item.persona,
        handoffIntent: item.handoffIntent,
        handoffOverrideMarkdown: item.handoffOverrideMarkdown,
        tidyFrame: item.tidyFrame,
        tidyFrameShown: item.tidyFrameShown,
        fileMarks: item.fileMarks,
        threadId,
        workspaceId: thread.workspaceId,
        mode: item.mode ?? thread.mode,
        onAccepted: () => {
          accepted = true;
          if (item.files) dropFollowUp(item.id);
          else updateQueuedPrompts((prev) => prev.filter((q) => q.id !== item.id));
        }
      });
    } finally {
      if (!accepted && item.files) {
        // The hub still has it, or gave it to another device. Either way it cannot go out twice.
        if (result?.code === "hub_unreachable") {
          // Kept back by the page before anything left: it waits for the Mac, as queued.
        } else if (isTakenElsewhere(result?.code)) {
          dropFollowUp(item.id);
          showToast("This follow-up was already sent or taken back on another device");
        } else if (result?.status === 409) {
          followUpNotBeforeRef.current.set(item.id, Date.now() + HELD_RETRY_MS);
          if (!auto) showToast(result.error ?? "This follow-up has to wait");
        } else {
          updateQueuedPrompts((prev) => prev.map((q) =>
            q.id === item.id ? { ...q, paused: true, interrupted: result?.status === undefined } : q
          ));
        }
      } else if (!accepted) {
        updateQueuedPrompts((prev) => prev.map((q) => (q.id === item.id ? queuedAfterNotAccepted(q, result) : q)));
      }
      sendingItems.delete(threadId);
      setSendingQueue(new Map(sendingItems));
    }
  }, [runStreamingTurn, isWaitingForDecision, remoteRunBlocks, updateQueuedPrompts, dropFollowUp, showToast]);

  /**
   * "Send as new message" from a sent message's own editor (ADR 0075 F67). It never reads or
   * writes the composer: the draft, its files and its selection stay as they were. The edit goes
   * out under an id bound to its exact words, engine and files (F55), so a try whose answer was
   * lost is not added twice. While a reply runs it waits in the queue like any follow-up.
   */
  const handleSendEdited = useCallback(
    async (msg: ThreadMessage, text: string, receipts?: MessageAttachmentReceipt[]) => {
      const thread = threadsRef.current.find((t) => t.id === msg.threadId);
      if (!thread) throw new Error("This thread is gone. Nothing was sent.");
      if (thread.autoRunId) throw new Error("An Auto Run takes new notes from the message box. Nothing was sent.");
      const agent = getAgentForThread(thread);
      const files = receipts?.length ? filesToSend(receipts) : undefined;
      // His words change here, and what he marked stays with them.
      const kept = msg.metadata?.fileMarks?.marks;
      if (!text && !files) throw new Error("Write something to send.");
      // As Send: nothing goes while the Mac does not answer, or to an engine it calls unavailable (F42).
      if (!reachAllowsSend(hubReach())) {
        void checkHub();
        throw new Error("The Mac is not answering. Nothing was sent.");
      }
      const engineHeld = capabilityNow(agent);
      if (holdsDispatch(engineHeld)) {
        void refreshEngines();
        throw new Error(`${engineHeld.reason} Nothing was sent.`);
      }
      const sendId = sentEditSendId(
        msg.id,
        sentEditSignature({ text, engine: agent, fileIds: files?.items.map((i) => i.attachmentId) ?? [], ...(kept ? { marks: fileMarksKey(kept) } : {}) }),
        () => `edit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      );
      const persona = turnPersonaFor(agent, selectedPersona);
      const busyHere = Boolean(runsByThreadRef.current[thread.id]) || stoppingRunsRef.current.has(thread.id) ||
        sendingQueueRef.current.has(thread.id) || activeRuns.some((run) => run.threadId === thread.id);
      const queue = () => {
        if (files) throw new Error("Files can go again once this reply finishes. Nothing was sent.");
        // A plain follow-up: its chip keeps the queue's own Edit, which takes it back to the box.
        updateQueuedPrompts((prev) => prev.some((q) => q.id === sendId) ? prev : [...prev, { id: sendId, text, agent, persona, threadId: thread.id, ...(kept ? { fileMarks: kept } : {}) }]);
        showToast("Queued as a new message", "quiet");
      };
      if (busyHere) return queue();
      const secretApprovals = receipts ? pictureSecretApprovalsFromReceipts(receipts, agent) : [];
      let accepted = false;
      const result = await runStreamingTurn({
        promptText: text,
        agent,
        persona,
        threadId: thread.id,
        workspaceId: thread.workspaceId,
        mode: thread.mode,
        clientSendId: sendId,
        quietRefusal: true,
        fileMarks: kept,
        ...(files ? { files: { ...files, clientSendId: sendId } } : {}),
        ...(secretApprovals.length > 0 ? { pictureSecretApprovals: secretApprovals } : {}),
        onAccepted: () => {
          accepted = true;
        }
      });
      // Another device's run this page had not heard of yet: the hub took nothing, so it waits its turn.
      if (!accepted && result.status === 409 && !result.code && !files) return queue();
      if (!accepted) throw new Error(result.error ? `Not sent: ${result.error}` : "Not sent. Your edit is still here; try again.");
    },
    [activeRuns, capabilityNow, getAgentForThread, refreshEngines, runStreamingTurn, selectedPersona, showToast, updateQueuedPrompts]
  );

  useEffect(() => {
    // Nothing queued leaves while the hub does not answer, or before the thread was read again.
    if (!sendOpen) return;
    const visitedThreads = new Set<string>();
    let wakeAt = Infinity;
    for (const next of queuedPromptsRef.current) {
      if (visitedThreads.has(next.threadId)) continue;
      visitedThreads.add(next.threadId);
      const latest = messagesByThreadRef.current[next.threadId]?.findLast((message) => message.role === "assistant");
      if ((needsLogin && next.agent === "claude") || holdsDispatch(capabilityOf(next.agent)) || next.paused || sendingQueue.has(next.threadId) || latest?.metadata?.error) continue;
      // A follow-up kept from before a reload waits until the hub has said which turns still run.
      if (!next.files && !runsKnown) continue;
      if (next.files) {
        // The device that queued it goes first; another one steps in when that one is away.
        const free = !runsByThread[next.threadId] && !remoteRunBlocks(next);
        const notBefore = followUpNotBeforeRef.current;
        if (!free) notBefore.delete(next.id);
        else if (!notBefore.has(next.id)) {
          notBefore.set(next.id, next.deviceId === getOrCreateAttachmentDeviceId() ? 0 : Date.now() + OTHER_DEVICE_GRACE_MS);
        }
        const at = notBefore.get(next.id) ?? 0;
        if (at > Date.now()) {
          wakeAt = Math.min(wakeAt, at);
          continue;
        }
      }
      void sendQueuedPrompt(next, true);
    }
    if (wakeAt === Infinity) return;
    const timer = window.setTimeout(() => setQueueTick((n) => n + 1), Math.max(50, wakeAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [needsLogin, capabilityOf, queuedPrompts, runsByThread, remoteRunBlocks, threads, messagesByThread, sendingQueue, sendQueuedPrompt, queueTick, runsKnown, sendOpen]);

  const lastHandoffAssistant = messages.findLast((message) =>
    message.role === "assistant" && !message.metadata?.pending && (message.content || message.metadata?.error || message.metadata?.cancelled)
  );
  const handoffKey = activeThreadId ? `${activeThreadId}:${selectedAgent}` : "";
  const handoffDraft = handoffDrafts[handoffKey];
  const handoffIntent = handoffDraft?.intent ??
    // A turn that ran out of usage was not stuck (the hub's own rule in handoff/router.ts).
    (!isUsageLimitStop(lastHandoffAssistant) && (lastHandoffAssistant?.metadata?.error || lastHandoffAssistant?.metadata?.cancelled) ? "unstick" : "continue");
  const showHandoff = Boolean(activeThread && !activeThread.autoRunId && isAccountAgent(selectedAgent) && (
    (lastHandoffAssistant?.agent && lastHandoffAssistant.agent !== selectedAgent) || handoffIntent !== "continue" ||
    handoffDraft !== undefined
  ));

  // Calm UI: a stopped or failed turn alone no longer opens the strip above the bar. What is sent
  // is unchanged; the failed turn's card opens the same details (ADR 0066 decision 2).
  // Once the brief is out, the thread's own line names both engines and opens it (ADR 0075 F37).
  const handoffStripShown = showHandoff && !handoffSent(messages, streamingMessageId, selectedAgent) && !(calmUi && handoffDraft === undefined &&
    !(lastHandoffAssistant?.agent && lastHandoffAssistant.agent !== selectedAgent));
  const lastMessage = messages.at(-1);
  // F47: the hub holds a failure for this thread but saved no reply for its last message (the run
  // threw first, or the hub stopped under it before its first checkpoint). The same card stands in
  // for the missing reply, on the engine the thread is on now.
  const activeStatus = activeThread ? threadStatuses.get(activeThread.id) : undefined;
  const recoverable = calmUi && !busy && activeThread && !activeThread.autoRunId;
  const runHere = Boolean(activeThread && (runsByThread[activeThread.id] || activeRuns.some((run) => run.threadId === activeThread.id)));
  const heldFailure = recoverable && lastMessage?.role === "user" && showsHeldFailure(activeStatus, runHere)
    ? { reason: activeStatus?.reason ?? activeStatus?.failed ?? null, agent: selectedAgent }
    : null;
  const heldTurn: ThreadMessage | null = heldFailure && lastMessage
    ? { id: heldFailureId(lastMessage.id), threadId: lastMessage.threadId, role: "assistant", agent: heldFailure.agent, content: "",
        metadata: { error: heldFailure.reason ?? "The run failed" }, createdAt: lastMessage.createdAt }
    : null;
  const failedTurn = recoverable && lastMessage?.role === "assistant" &&
    (lastMessage.metadata?.error || lastMessage.metadata?.interrupted) ? lastMessage : heldTurn;
  // Who can take the turn (S10): ready engines only, Codex included and never preselected first.
  const recoveryTargets = failedTurn ? readyAlternatives(failedTurn.agent, knownCapabilityOf) : [];
  // Start building's engine cannot run now (F42): the plan card, the status and the bar say so.
  const kickoffHold = (() => {
    const buildAgent = isPersonaSelection(selectedAgent) ? pickCodingTeammate(telemetry?.agents ?? []) : selectedAgent;
    const cap = capabilityOf(buildAgent);
    return holdsDispatch(cap) ? { agent: buildAgent, reason: cap.reason } : null;
  })();
  // While a hold is on screen the engine list is read again now and then, and when the page
  // comes back to the front: an engine that recovered lets go of Send without a reload.
  const engineHoldShown = holdsDispatch(selectedCapability) || Boolean(kickoffHold && decisionWait(messages)?.kind === "plan");
  useEffect(() => {
    if (!engineHoldShown) return;
    const look = () => {
      if (document.visibilityState === "visible") void refreshEngines();
    };
    look();
    const timer = window.setInterval(look, 15_000);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [engineHoldShown, refreshEngines]);
  const recoveryOpen = Boolean(failedTurn && recoveryHandoffOpen?.messageId === failedTurn.id);
  // Codex is picked by hand (AGENTS.md): named in the list, never the one preselected.
  const recoveryTarget = defaultHandoffTarget(recoveryTargets, recoveryOpen ? recoveryHandoffOpen?.target : undefined);
  const recoveryKey = failedTurn && recoveryTarget ? `${failedTurn.threadId}:${recoveryTarget}` : "";
  const recoveryDraft = handoffDrafts[recoveryKey];
  const recoveryIntent = recoveryDraft?.intent ?? (failedTurn && isUsageLimitStop(failedTurn) ? "continue" : "unstick");

  function clearHandoffDraft() {
    if (!handoffDraft) return;
    setHandoffDrafts((drafts) => {
      if (drafts[handoffKey] !== handoffDraft) return drafts;
      const next = { ...drafts };
      delete next[handoffKey];
      return next;
    });
  }

  // S19: the review goes to an engine that can run it, named on the button and picked by him.
  // Claude first (a different model family reviews, S22), else the first other ready engine.
  const reviewOrder = ["claude", "antigravity", "codex"] as const;
  const reviewEngine = reviewOrder.find((id) => capabilityOf(id).state !== "unavailable") ?? null;
  const reviewNote = reviewEngine === "claude" ? null : (() => {
    const claude = capabilityOf("claude");
    return holdsDispatch(claude) ? claude.reason : null;
  })();
  function reviewDiffWith(engine: (typeof reviewOrder)[number]) {
    if (!activeThread || activeThread.autoRunId) return;
    // Checked again at the tap: an engine that stopped since the sheet opened is not switched to.
    const now = capabilityNow(engine);
    if (holdsDispatch(now)) {
      showToast(`${now.reason} Nothing was changed.`, "error");
      return;
    }
    void handleSelectAgent(engine);
    setHandoffDrafts((drafts) => ({ ...drafts, [`${activeThread.id}:${engine}`]: { intent: "critique" } }));
    setPromptForKey(activeThread.id, (current) => current.trim() ? current :
      "Review the cumulative diff against the thread goal. Report findings with file and line references.");
    setDiffDrawerOpen(false);
    window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  }

  // Files follow the thread on screen, and an Auto Run's notes cannot carry marks.
  const fileMarks = useFileMarks({ threadId: filesInReply && !activeThread?.autoRunId ? activeThreadId : null, showToast });
  const hasSendable = hasFiles || fileMarks.list.length > 0;
  const { flushDraftForSend, settleTakenDraft, joinServerDraft, finishSentDraft, scheduleAttachmentDraftSync, attachmentSyncTimersRef, moveDraftToThread } = useAttachmentDraft({ attachmentDraftRevisionRef, attachmentDraftSyncedRef, attachmentDraftTargetRef, activeThreadId, activeWorkspaceId, attachmentStripsRef, setAttachmentStripsByKey, setPromptForKey, applyStoredFollowUps, showToast, loadThreadMessages, attachmentPromptKeyRef, hydratedAttachmentDraftKeysRef, sendingKeysRef, draftsByThreadRef, attachmentsEnabled, attachmentStripKey, updateQueuedPrompts, scheduleAttachmentDraftSyncRef, activeWorkspaceIdRef, activeThreadIdRef, activeStripKeyRef, hasFiles, prompt });
  /**
   * Sends whose answer has not come back, by draft key (Calm 10b). Kept on this device so a retry,
   * also after a reload, uses the same ids: the hub gives back the thread and the turn it already has.
   */
  const pendingSendsRef = useRef<Record<string, PendingSend>>(loadPendingSends());
  const setPendingSend = (keys: readonly string[], pending: PendingSend | null) => {
    const next = { ...pendingSendsRef.current };
    for (const key of keys) {
      if (pending) next[key] = pending;
      else delete next[key];
    }
    pendingSendsRef.current = next;
    savePendingSends(next);
  };
  /** The hub has a turn in this thread from this device: no draft holds a reservation on it any more. */
  const settlePendingIn = (threadId: string) => {
    const keys = Object.entries(pendingSendsRef.current).filter(([, p]) => p.threadId === threadId).map(([key]) => key);
    if (keys.length) setPendingSend(keys, null);
  };


  /**
   * Queues a follow-up with files. The chip is there and the composer is free at once; the
   * hub takes the files in the same step as it lets go of the draft, so they are never loose.
   */
  // "Send anyway" calls the send of the moment he answers, never the one from when it asked (F55).
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const { queueWithFiles, moveDraftHere, takeBackWithFiles, removeQueued } = useAttachmentQueue({ attachmentStripKey, flushDraftForSend, updateQueuedPrompts, marks: fileMarks, setPromptForKey, attachmentStripsRef, setAttachmentStripsByKey, settleTakenDraft, joinServerDraft, showToast, dropFollowUp, finishSentDraft, runsByThreadRef, stopGeneration, goneFollowUpsRef, scheduleAttachmentDraftSync, setHeavySendPrompt, attachmentStripHandlers, handleSendRef, loadThreadMessages, attachmentSyncTimersRef, hydratedAttachmentDraftKeysRef, attachmentDraftTargetRef, attachmentPromptKeyRef, attachmentDraftRevisionRef, setPictureSecretApprovals, composerRef, draftKeyRef, activeThreadIdRef, workspaces, activeWorkspaceIdRef, tidyRef, sendingKeysRef, pendingSendsRef, voiceDraftKeyRef, draftsByThreadRef, activeStripKeyRef, selectedAgentByThreadRef, setDraftsByThread, setSelectedAgentByThread, setActiveWorkspaceId, loadWorkspaceDetails });

  /** "Move this draft here" (Calm 10b, R23): the only way a draft changes project. */

  async function handleSend(e?: FormEvent, opts: {
    steer?: boolean; consent?: HeavySendConsent; accepted?: (target: string) => void
  } = {}) {
    e?.preventDefault();
    if (previewingPair.current) {
      showToast("Let the model settle before sending.");
      return;
    }
    if (!reachAllowsSend(reachRef.current)) {
      // The hub does not answer, or was not read since it came back (F64). The draft stays, the
      // bar's line shows the check, and nothing is sent until the thread has been read again.
      void checkHub();
      return;
    }
    const trimmed = prompt.trim();
    const stripTiles = attachmentStripsRef.current[attachmentStripKey]?.tiles ?? [];
    const filePlan: AttachmentSendPlan = attachmentsEnabled
      ? planAttachmentSend(stripTiles)
      : { status: "none" };
    const marks = fileMarks.list;
    if ((!trimmed && filePlan.status === "none" && !marks.length) || blockedClaude || holdsDispatch(capabilityNow(selectedAgent)) || awaitingHistory || sendingKeysRef.current.has(draftKey) || stoppingRunsRef.current.has(draftKey)) return;
    if (filePlan.status === "waiting" || filePlan.status === "blocked") {
      showToast(filePlan.message, "error");
      return;
    }
    // Calm 10b: a draft written before drafts had a project goes nowhere until he names one.
    if (draftUnbound && !activeThread) {
      const name = workspaces.find((w) => w.id === activeWorkspaceId)?.name ?? "this project";
      setDestinationPrompt({
        workspaceName: name,
        onConfirm: () => {
          setDestinationPrompt(null);
          const moved = planDraftMove({
            drafts: draftsByThreadRef.current, from: LEGACY_HOME_DRAFT, toWorkspaceId: activeWorkspaceId,
            fromName: name, toName: name, files: 0, busy: null
          });
          if (moved.status === "blocked") return showToast(moved.reason, "error");
          if (moved.status === "moved") {
            draftsByThreadRef.current = moved.drafts;
            setDraftsByThread(moved.drafts);
          }
          composerRef.current?.focus();
        },
        onCancel: () => setDestinationPrompt(null)
      });
      return;
    }
    const files = filePlan.status === "ready" ? filePlan : null;
    const workspaceTiles = stripTiles.map(({ item }) => item).filter((item) => item.destination === "workspace_copy");
    const confirmWorkspaceCopies = (threadId: string, key: string) => {
      if (!files) return true;
      const missing = workspaceCopies.addToSend(threadId, workspaceTiles, files.items);
      if (!missing) return true;
      updateStripMapForKey(key, (cur) => ({ state: { ...cur, viewerItemId: missing }, revokedUrls: [] }),
        attachmentStripsRef, setAttachmentStripsByKey);
      return false;
    };
    if (activeThread && !confirmWorkspaceCopies(activeThread.id, attachmentStripKey)) return;
    // Nothing that cannot carry the files sends the words without them.
    if (files && activeThread?.autoRunId) {
      showToast("An Auto Run cannot take files. Remove them to send your note.", "error");
      return;
    }
    const isQueueing = Boolean(activeThread && runsByThreadRef.current[activeThread.id]);
    // A yes binds the words, the draft, the engine and the ordered files (ADR 0075 F55).
    const consentNow = {
      draftKey,
      words: trimmed,
      engine: selectedAgent,
      files: heavySendFilesSignature(files?.items ?? [])
    };
    if (opts.consent && !heavySendConsentHolds(opts.consent, consentNow)) {
      // Something changed while the question was open: send nothing, keep every word and file.
      showToast("Your message changed after you confirmed. Nothing was sent: check it, then send again.");
      return;
    }
    const { change, focus } = editing.current;
    const acceptedEditor = opts.accepted ?? (phoneBar && !nativeComposer ? (target: string) => {
      const field = composerRef.current;
      if (editing.current.change === change && editing.current.focus === focus && field === document.activeElement &&
          (draftKeyRef.current === draftKey || draftKeyRef.current === target)) field?.blur();
    } : undefined);
    let heavySendApproval = opts.consent?.approvalKey;
    if (opts.consent) approvedHeavyKeyRef.current = opts.consent;
    /** One "Send anyway" sends once, with the send of the moment he answers. */
    const confirmOnce = (approvalKey: string, key = consentNow.draftKey) => {
      let answered = false;
      return () => {
        if (answered) return;
        answered = true;
        setHeavySendPrompt(null);
        void handleSendRef.current(undefined, { ...opts, accepted: acceptedEditor, consent: { ...consentNow, approvalKey, draftKey: key } });
      };
    };
    if (files) {
      const currentPreview = previewMatchesSend(attachmentPreview, selectedAgent, files.items)
        ? attachmentPreview
        : null;
      if (currentPreview && !currentPreview.supported) {
        showToast(
          currentPreview.unsupportedReason ??
            "Grok cannot receive files. Pick Claude, Codex or Antigravity, or remove the files.",
          "error"
        );
        return;
      }
      if (!currentPreview && selectedAgent === "grok") {
        showToast("Grok cannot receive files. Pick Claude, Codex or Antigravity, or remove the files.", "error");
        return;
      }
      if (currentPreview?.heavy.required && !heavySendApproval) {
        const remembered = approvedHeavyKeyRef.current;
        if (heavySendConsentHolds(remembered, consentNow) && isHeavySendApprovalValid(remembered.approvalKey, currentPreview)) {
          heavySendApproval = remembered.approvalKey;
        } else {
          const firstTileId = stripTiles[0]?.item.clientItemId;
          setHeavySendPrompt({
            heavy: currentPreview.heavy,
            engine: currentPreview.engine,
            engineLabel: getAgentVisual(currentPreview.engine).shortName,
            actionLabel: isQueueing ? "Queue anyway" : "Send anyway",
            words: trimmed,
            omissions: previewOmissionCounts(currentPreview),
            ...(firstTileId
              ? {
                  onReviewFiles: () => {
                    setHeavySendPrompt(null);
                    attachmentStripHandlers.onOpenViewer(firstTileId);
                  }
                }
              : {}),
            onConfirm: confirmOnce(currentPreview.heavy.approvalKey),
            onCancel: () => setHeavySendPrompt(null)
          });
          return;
        }
      }
    }
    // Send never waits for Tidy up: mid-stream it sends his own text and drops the call.
    const tidyNow = tidyRef.current.phase !== "idle" && tidyRef.current.key === draftKey ? tidyRef.current : null;
    // Mid-Restructure the box still holds the tidied text, so it goes with that tidy's frame.
    const tidied = tidyNow?.phase === "done" ? tidyNow : tidyNow?.phase === "streaming" ? (tidyNow.base ?? null) : null;
    // What goes with his words is what the row shows: the frame on a tidied text, or, before the
    // words landed (or after a failure), the files he named outright.
    const named = tidyNow?.phase === "streaming" || tidyNow?.phase === "failed" ? tidyNow.refs : undefined;
    const sentFrame: TidyFrame | null = tidied
      ? tidied.showing !== "original"
        ? tidied.frame
        : null
      : named?.refs.length
        ? { kind: "unknown", ambition: "solid" }
        : null;
    const sentRefs = tidied?.refs ?? named;
    const asked = tidied ? { runId: tidied.runId, questions: tidied.questions } : undefined;
    const tidyFrame = (sentFrame && tidyFrameChoice(sentFrame, sentRefs, asked)) || undefined;
    const tidyFrameShown = tidyFrame && sentFrame ? tidyFrameText(sentFrame, sentRefs, selectedAgent, asked) : undefined;
    const reportTidied = () => {
      if (tidied?.runId) void reportTidyOutcome(tidied.runId, tidyOutcome(tidied, trimmed));
    };
    if (tidyNow) {
      stopTidyCall();
      setTidy(TIDY_IDLE);
    }
    hapticFor("send");
    playSound("sent");
    if (activeThread?.autoRunId) {
      reportTidied();
      await sendToJob(trimmed);
      return;
    }

    const provenance = turnProvenance(draftOriginRef.current);
    draftOriginRef.current = emptyDraftOrigin();
    const currentThread = activeThread;
    const handoffOptions: HandoffOptions = showHandoff
      ? { handoffIntent, handoffOverrideMarkdown: handoffDraft?.brief?.trim() || undefined }
      : {};
    if (currentThread && runsByThreadRef.current[currentThread.id]) {
      const queuedItem = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: trimmed,
        provenance,
        agent: selectedAgent,
        persona: turnPersonaFor(selectedAgent, selectedPersona),
        threadId: currentThread.id,
        ...(tidyFrame ? { tidyFrame, tidyFrameShown } : {}),
        ...(marks.length ? { fileMarks: marks } : {}),
        ...handoffOptions
      };
      reportTidied();
      if (files) {
        clearHandoffDraft();
        const secretApprovals = filterPictureSecretApprovals(pictureSecretApprovalsRef.current, selectedAgent, files.items);
        await queueWithFiles(
          {
            ...queuedItem,
            files: {
              ...files,
              ...(secretApprovals.length > 0 ? { pictureSecretApprovals: secretApprovals } : {})
            },
            mode: currentThread.mode
          },
          prompt,
          Boolean(opts.steer),
          heavySendApproval,
          acceptedEditor
        );
        workspaceCopies.clear(currentThread.id, workspaceTiles);
        return;
      }
      updateQueuedPrompts((prev) => [...prev, queuedItem]);
      setPromptForKey(currentThread.id, "");
      fileMarks.sent(currentThread.id, marks);
      acceptedEditor?.(currentThread.id);
      clearHandoffDraft();
      // ⌘⏎ steers (ADR 0048 C6, Luka's choice): stop the run, then send this one first.
      if (opts.steer) stopGeneration(currentThread.id, queuedItem.id);
      else showToast("Follow-up queued", "quiet");
      return;
    }

    setError(null);
    const sendingKeys = sendingKeysRef.current;
    const keys = [draftKey];
    sendingKeys.add(draftKey);
    setSendingByThread(new Set(sendingKeys));
    let settled = false;
    let accepted = false;
    /** The box was emptied when the message went out; a send that is not taken puts the words back. */
    let boxEmptied = false;
    const finishSending = () => {
      if (settled) return;
      settled = true;
      for (const key of keys) sendingKeys.delete(key);
      setSendingByThread(new Set(sendingKeys));
    };

    // One snapshot of where this goes and what it is (Calm 10b). Nothing below reads the view again.
    const intent: SendIntent = {
      workspaceId: activeWorkspaceId,
      threadId: currentThread && currentThread.workspaceId === activeWorkspaceId ? currentThread.id : null,
      text: trimmed,
      fileIds: files?.items.map((i) => i.attachmentId) ?? [],
      ...(marks.length ? { marks: fileMarksKey(marks) } : {}),
      agent: selectedAgent
    };
    let pendingHere: PendingSend | undefined = pendingSendsRef.current[draftKey];
    const mintId = () => `send-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    let ids = idsForSend(pendingHere, intent, mintId);
    let thread = intent.threadId ? currentThread : null;
    if (!thread && ids.threadId) {
      // A thread an earlier try of this draft made: it is the destination, no second one is made.
      const reserved = threadsRef.current.find((t) => t.id === ids.threadId) ?? (await fetchThread(ids.threadId).then((r) => r.thread).catch((err) => err));
      if (reserved instanceof ApiError && reserved.status === 404) {
        setPendingSend([draftKey], null);
        showToast("The thread for this draft was deleted. Send again to start a new one.");
        finishSending();
        return;
      }
      if (!reserved || reserved instanceof Error) {
        // A Mac that does not answer is said once, at the bar (F64); a real error still is here.
        if (isTransportFailure(reserved)) void checkHub();
        else showToast("The hub has not said whether your last message arrived. Try again when it answers.", "error");
        finishSending();
        return;
      }
      thread = reserved;
    }
    if (ids.reconcileFirst && thread) {
      // Other words than the try whose answer was lost: find out what became of that one first.
      let unreached = false;
      const remote = await fetchThread(thread.id).catch((err: unknown) => { unreached = isTransportFailure(err); return null; });
      if (!remote) {
        if (unreached) void checkHub();
        else showToast("The hub has not said whether your last message arrived. Try again when it answers.", "error");
        finishSending();
        return;
      }
      if (remote.messages.some((m) => m.role === "user" && m.metadata?.clientSendId === ids.reconcileFirst?.sendId)) {
        // That one arrived, so this is a new message: it starts its own thread, as any new draft.
        showToast("Your earlier message arrived. This one starts its own thread.");
        settlePendingIn(thread.id);
        pendingHere = undefined;
        ids = idsForSend(null, intent, mintId);
        thread = intent.threadId ? currentThread : null;
      }
      // Otherwise the thread made for this draft is still empty of it: the new words go there.
    }
    const titlePrompt = trimmed || attachmentSendLabel(files?.receipts ?? []) || marks.slice(0, 1).map(fileMarkLabel).join();
    let stripKey = attachmentStripKey;
    let promptKey = draftKey;
    let createdHere: ThreadRecord | null = null;
    /** Another device was first: let go of what it sent, and of the thread made for it here. */
    const settleTaken = async (draft: AttachmentDraftRecord | null) => {
      if (!files) return;
      const others = createdHere || !thread
        ? (await fetchThreads(activeWorkspaceId).catch(() => [])).filter((t) => t.id !== createdHere?.id).slice(0, 5)
        : [];
      const home = await settleTakenDraft({
        key: stripKey, promptKey, text: trimmed, files, draft, threadIds: others.length ? others.map((t) => t.id) : thread ? [thread.id] : []
      });
      const empty = createdHere;
      if (!home || !empty) return;
      await handleDeleteThread(empty.id);
      const target = others.find((t) => t.id === home);
      if (target) await handleSelectThread(target);
    };
    try {
      // The same send again: its draft revision was already claimed for it, so it is not saved twice.
      const resent = files && ids.same && pendingHere?.draft ? (pendingHere.draft as SendDraft) : null;
      const flushed: FlushedDraft | undefined = resent ? { status: "ok", ...resent } : files ? await flushDraftForSend(stripKey, prompt) : undefined;
      if (flushed?.status === "taken") return await settleTaken(flushed.draft);
      if (flushed?.status === "changed") {
        joinServerDraft(stripKey, promptKey, flushed.draft);
        showToast("This draft changed on another device. Both versions are here: check it, then send again.");
        return;
      }
      if (flushed?.status === "failed") {
        showToast(flushed.message, "error");
        return;
      }
      const draft: SendDraft | undefined = flushed && { target: flushed.target, revision: flushed.revision, preThreadKey: flushed.preThreadKey };
      let pending: PendingSend = { intent, sendId: ids.sendId, createId: ids.createId, threadId: thread?.id ?? null, at: pendingHere?.at ?? Date.now() };
      if (!thread) {
        await waitForSelection(null, selectedAgent);
        // Kept before asking, so a reload in between asks again with the same reservation.
        setPendingSend([draftKey], pending);
        let created: ThreadRecord;
        try {
          created = await createThread({
            workspaceId: intent.workspaceId,
            titlePrompt,
            activeAgent: selectedAgent,
            mode: "ask",
            personaEngine: draftPersonaEngine ?? undefined,
            ...(ids.createId ? { clientCreateId: ids.createId } : {})
          });
        } catch (err) {
          // Only a definite answer settles the reservation; a lost one keeps it for the retry.
          if (err instanceof ApiError) setPendingSend([draftKey], null);
          if (errorCode(err) === "thread_request_gone") {
            showToast("The thread for this draft was deleted. Send again to start a new one.");
            return;
          }
          throw err;
        }
        pending = { ...pending, createId: null, threadId: created.id };
        setPendingSend([draftKey], pending);
        setDraftPersonaEngine(null);
        thread = created;
        createdHere = created;
        setThreads((prev) => (prev.some((t) => t.id === created.id) ? prev : [created, ...prev]));
        if (draft) {
          if (!(await moveDraftToThread(draft, stripKey, created))) return await settleTaken(null);
          stripKey = created.id;
        }
        if (
          activeThreadIdRef.current === activeThreadId &&
          activeWorkspaceIdRef.current === activeWorkspaceId &&
          (!phoneBar || editing.current.change === change || workspaceTiles.length > 0) &&
          (viewModeRef.current === "thread" || workspaceTiles.length > 0)
        ) {
          keys.push(created.id);
          setPendingSend([created.id], pending);
          promptKey = created.id;
          sendingKeys.add(created.id);
          setSendingByThread(new Set(sendingKeys));
          setPromptForKey(created.id, (current) => current || prompt);
          if (!phoneBar || editing.current.change === change) {
            setPromptForKey(draftKey, (current) => current === prompt ? "" : current);
          }
          activeThreadIdRef.current = created.id;
          setActiveThreadId(created.id);
          if (workspaceTiles.length > 0) setViewMode("thread");
          saveLastThreadId(created.id);
        }
      } else if (thread.title === "New thread") {
        const renamed = await updateThread(thread.id, { titlePrompt });
        thread = renamed;
        setThreads((prev) => prev.map((t) => (t.id === renamed.id ? renamed : t)));
      }
      if (!confirmWorkspaceCopies(thread.id, stripKey)) return;
      setThreadError(thread.id, null);

      // A send whose answer got lost keeps its id, so sending the same thing again cannot run it twice.
      // Words alone carry one too (Calm 10b): the hub keeps it with the attachments switch on or off.
      const clientSendId = ids.sendId;
      const sentTo = thread;
      pending = { ...pending, threadId: thread.id, ...(files && draft ? { draft } : {}) };
      setPendingSend(keys, pending);

      const secretApprovals = files ? filterPictureSecretApprovals(pictureSecretApprovalsRef.current, selectedAgent, files.items) : [];
      // The message shows in the thread now, so the box empties with it and does not wait for the
      // hub: words typed since stay. If the hub takes nothing, the finally below gives them back.
      boxEmptied = true;
      if (!phoneBar || editing.current.change === change) {
        for (const key of keys) setPromptForKey(key, (current) => current === prompt ? "" : current);
      }
      fileMarks.sent(thread.id, marks);
      const result = await runStreamingTurn({
        promptText: trimmed,
        ...(files && draft
          ? {
              files: {
                items: files.items,
                receipts: files.receipts,
                provisional: true,
                clientSendId,
                draftRevision: draft.revision,
                preThreadKey: draft.preThreadKey,
                ...(secretApprovals.length > 0 ? { pictureSecretApprovals: secretApprovals } : {})
              },
              heavySendApproval,
              ...(secretApprovals.length > 0 ? { pictureSecretApprovals: secretApprovals } : {})
            }
          : {}),
        placeAtTop: true,
        clientSendId,
        observedQuestionId: pendingBatch(messages)?.id,
        provenance,
        agent: selectedAgent,
        persona: turnPersonaFor(selectedAgent, selectedPersona),
        threadId: thread.id,
        workspaceId: thread.workspaceId,
        mode: thread.mode,
        tidyFrame,
        tidyFrameShown,
        fileMarks: marks,
        ...handoffOptions,
        onAccepted: () => {
          accepted = true;
          reportTidied();
          clearHandoffDraft();
          // The optimistic send already emptied this box. Clearing it again on
          // ACK would eat a second draft with the same words.
          acceptedEditor?.(sentTo.id);
          setPendingSend(keys, null);
          settlePendingIn(sentTo.id);
          workspaceCopies.clear(sentTo.id, workspaceTiles);
          if (files) {
            approvedHeavyKeyRef.current = null;
            const sentIds = new Set(files.items.map((i) => i.attachmentId));
            setPictureSecretApprovals((prev) => prev.filter((k) => !sentIds.has(k.split(":")[3] ?? "")));
            finishSentDraft(stripKey, files);
          }
          finishSending();
        }
      });
      // The hub answered and took nothing: the next try saves the draft again, in the same thread.
      if (!accepted && result.status !== undefined) {
        const { draft: _claimed, ...kept } = pending;
        setPendingSend(keys, kept);
      }
      if (!accepted && result.code === "heavy_send_confirmation_required") {
        const heavyErr = extractHeavySendError(result.body);
        if (heavyErr) {
          const firstTileId = attachmentStripsRef.current[stripKey]?.tiles[0]?.item.clientItemId;
          setHeavySendPrompt({
            heavy: heavyErr.heavy,
            engine: heavyErr.engine,
            engineLabel: getAgentVisual(heavyErr.engine).shortName,
            actionLabel: "Send anyway",
            words: trimmed,
            ...(firstTileId
              ? {
                  onReviewFiles: () => {
                    setHeavySendPrompt(null);
                    attachmentStripHandlers.onOpenViewer(firstTileId);
                  }
                }
              : {}),
            // The draft lives under the new thread's own key once it has one.
            onConfirm: confirmOnce(heavyErr.heavy.approvalKey, keys[keys.length - 1]),
            onCancel: () => setHeavySendPrompt(null)
          });
          return;
        }
      }
      if (!accepted && result.code?.startsWith("workspace_copy_")) {
        workspaceCopies.clear(sentTo.id, workspaceTiles);
        showToast(result.error ?? "Check the workspace copy.", "error");
        if (result.code === "workspace_copy_failed") {
          setPendingSend(keys, null);
          await loadThreadMessages(sentTo.id).catch(() => undefined);
        } else if (workspaceTiles[0]) {
          const itemId = workspaceTiles[0].clientItemId;
          updateStripMapForKey(stripKey, (cur) => ({ state: { ...cur, viewerItemId: itemId }, revokedUrls: [] }),
            attachmentStripsRef, setAttachmentStripsByKey);
        }
      }
      if (!accepted && isTakenElsewhere(result.code)) await settleTaken(null);
    } catch (err) {
      const fallback = accepted ? "Failed to refresh the thread" : "Failed to start message";
      setThreadError(thread?.id, err instanceof Error ? err.message : fallback);
    } finally {
      finishSending();
      // The draft lives under the last key: a new thread's own key once it has one.
      if (!accepted && boxEmptied && thread) fileMarks.giveBack(thread.id, marks);
      if (!accepted && boxEmptied && (!phoneBar || editing.current.change === change)) setPromptForKey(keys[keys.length - 1], (current) => current || prompt);
      // Nothing was sent and his text is back in the box: the row comes back with its frame.
      if (!accepted && tidied && tidyRef.current.phase === "idle") {
        const key = keys.find((k) => { const held = (draftsByThreadRef.current[k] ?? "").trim(); return held === trimmed || (boxEmptied && !held); });
        if (key) setTidy({ ...tidied, key });
      }
    }
  }

  const handleAnswerQuestions = useCallback(
    async (
      targetThreadId: string,
      messageId: string,
      answers: Record<string, string | string[]>,
      formattedReply: string,
      /** Send and continue on this engine (ADR 0057): the thread moves with the same request. */
      targetAgent?: string,
      /** Words beside a pick (ADR 0079): the hub writes them into the turn and the record. */
      notes: Record<string, string> = {},
      /** The caller's id for this send (Reply, the card), so a later read of the thread can find it. */
      clientSendId?: string
    ) => {
      const targetThread = threadsRef.current.find((t) => t.id === targetThreadId);
      if (!targetThread || messageId.startsWith("local-")) {
        throw new Error("Reopen this conversation to load the question, then try again.");
      }
      if (runsByThreadRef.current[targetThread.id]) {
        throw new Error("Wait for the active turn to finish, then try again.");
      }
      // Only the card the thread waits on takes an answer; the hub checks the same (`assertPending`).
      if (!isLiveQuestionCard(messagesByThreadRef.current[targetThread.id] ?? [], messageId)) {
        throw new Error("This question was answered or replaced. Nothing was sent.");
      }
      let accepted = false;
      const turnAgent = targetAgent ?? getAgentForThread(targetThread);
      // An answer is a send like any other (F42): never to an engine the hub calls unavailable.
      const engineHeld = capabilityNow(turnAgent);
      if (holdsDispatch(engineHeld)) throw new Error(`${engineHeld.reason} Nothing was sent.`);
      const result = await runStreamingTurn({
        placeAtTop: true,
        promptText: formattedReply,
        agent: turnAgent,
        persona: turnPersonaFor(turnAgent, selectedPersona),
        threadId: targetThread.id,
        workspaceId: targetThread.workspaceId,
        mode: targetThread.mode,
        questionReply: { messageId, answers, ...(Object.keys(notes).length ? { notes } : {}) },
        ...(clientSendId ? { clientSendId } : {}),
        ...(targetAgent ? { switchAgent: true } : {}),
        onAccepted: () => {
          accepted = true;
          if (targetAgent) {
            // The hub moved the thread with the turn; the picker follows once it said yes.
            setSelectedAgentForThread(targetThread.id, targetAgent);
            setThreads((prev) => prev.map((t) => (t.id === targetThread.id ? { ...t, activeAgent: targetAgent } : t)));
          }
          updateThreadMessages(targetThread.id, (prev) =>
            prev.map((m) =>
              m.id === messageId
                ? { ...m, metadata: { ...m.metadata, questionAnswers: answers, ...(Object.keys(notes).length ? { questionAnswerNotes: notes } : {}), questionAnsweredAt: new Date().toISOString() } }
                : m
            )
          );
          clearQuestionDraft(messageId);
          void fetchWorkspaces().then(({ workspaces: wsList }) => setWorkspaces(wsList)).catch(() => undefined);
          if (targetThread.workspaceId === activeWorkspaceIdRef.current) {
            lastLoadedWsRef.current = null;
            void loadWorkspaceDetails(targetThread.workspaceId, activeThreadIdRef.current).catch(() => undefined);
          }
        }
      });
      if (!accepted) {
        const message = result.error ?? "The hub did not confirm the answer. Try again.";
        // No refusal came back either: the hub may hold it, and only the thread can say.
        throw result.status === undefined ? new AnswerUnconfirmed(message) : new Error(message);
      }
    },
    [capabilityNow, getAgentForThread, loadWorkspaceDetails, runStreamingTurn, selectedPersona, setSelectedAgentForThread, updateThreadMessages]
  );

  /**
   * The card in the thread after an unacknowledged send: the thread, read again, says where it
   * went (ADR 0079), kept by thread beside Reply's. While that read fails the card says so with its
   * own Retry, so the thread's refresh line stays away: one calm line, not two.
   */
  const checkAnswerArrival = useCallback(
    (threadId: string, messageId: string, sendId: string) =>
      settleAnswer(threadId, messageId, sendId, async () => {
        await loadThreadMessages(threadId);
        return messagesByThreadRef.current[threadId];
      }),
    [loadThreadMessages]
  );
  const activeHeld = useHeldAnswer(activeThreadId ?? undefined);
  // Only while the held card is still drawn: a card the thread shows answered says nothing.
  const cardHoldsRefresh = Boolean(activeThreadId && holdsSend(activeHeld) &&
    messagesByThread[activeThreadId]?.some((m) => m.id === activeHeld!.messageId && m.metadata?.questionAnswers == null));

  /** Where an answer can go besides the thread's own engine: built from what is already loaded. */
  const questionSendTargets = useMemo(
    () =>
      sendTargets({
        current: selectedAgent,
        accounts: accountsState.accounts,
        isAvailable: (id) => telemetry?.agents.find((a) => a.id === id)?.available ?? false
      }),
    [accountsState.accounts, selectedAgent, telemetry?.agents]
  );

  // ADR 0079 decision 3: Reply beside the dock answers a thread that is not on screen.
  const reply = useReplyPanel({
    threads,
    workspaces,
    messagesByThread,
    messagesOf: (threadId) => messagesByThreadRef.current[threadId],
    loadThreadMessages,
    answer: handleAnswerQuestions,
    sendTargetsFor: (thread) => sendTargets({
      current: getAgentForThread(thread),
      accounts: accountsState.accounts,
      isAvailable: (id) => telemetry?.agents.find((a) => a.id === id)?.available ?? false
    }),
    dockRef: sidebarRef,
    sheet: narrow,
    openThread: (thread) => void handleSelectThread(thread),
    announce: (message) => showToast(message, "success")
  });

  const handleHandoff = useCallback(
    async (msg: ThreadMessage, targetAgent: string, targetPersona?: string) => {
      const targetThread =
        threadsRef.current.find((t) => t.id === msg.threadId) ??
        threadsRef.current.find((t) => t.id === activeThreadIdRef.current);
      if (!msg.content.trim() || !targetThread || runsByThreadRef.current[targetThread.id]) return;
      setThreadError(targetThread.id, null);
      try {
        await handOffReply({
          message: msg,
          thread: targetThread,
          targetAgent,
          targetPersona,
          runTurn: runStreamingTurn,
          onHandedOff: (label) => showToast(`Handed off to ${label}`, "quiet")
        });
      } catch (err) {
        setThreadError(targetThread.id, err instanceof Error ? err.message : "Handoff failed");
      }
    },
    [runStreamingTurn, setThreadError, showToast]
  );

  // Quick handoff from Decision Popover / Agent Status Bar
  async function handleQuickHandoff(targetAgent: string) {
    const lastAssistant = [...messages]
      .reverse()
      .find((m) => m.role === "assistant" && m.content.trim());
    if (!lastAssistant) {
      await handleSelectAgent(targetAgent);
      return;
    }
    await handleSelectAgent(targetAgent);
    await handleHandoff(lastAssistant, targetAgent);
  }

  const { openReviewForScope, handleSyncBrain, distillOfferState, handleSaveWhatWeLearned, handleCaptureFromMessage, alreadyDistilledOnThread } = useBrain({ activeWorkspaceIdRef, activeThreadIdRef, lastLoadedWsRef, loadWorkspaceDetails, showToast, setCaptureDraft, setCaptureModalOpen, setBrainSyncBusy, setError, setBrainSyncStatus, setLastBrainSyncResult, activeWorkspaceId, activeThreadId, distillBusy, messagesByThreadRef, setDistillOfferTick, setDistillBusy, setPendingReviewItems, setReviewSheetTarget, setDistillSheetOpen, reviewLoadSeqRef, distillOfferTick, messages });

  const handleCopyForGrok = useCallback(
    async (msg: ThreadMessage) => {
      try {
        const packed = await packGrokPrompt({
          prompt: msg.content,
          persona: turnPersonaFor("grok", selectedPersona),
          workspaceId: activeWorkspaceIdRef.current,
          threadId: activeThreadIdRef.current ?? undefined
        });
        const ok = await copyToClipboard(packed.packedPrompt);
        showToast(ok ? `Copied ${packed.persona.handle} prompt` : "Copy failed", ok ? "success" : "error");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to pack Grok prompt");
      }
    },
    [selectedPersona, setError, showToast]
  );

  const handleCopyGrokSafePack = useCallback(async () => {
    try {
      const pack = await fetchGrokSafePack();
      const ok = await copyToClipboard(pack.text);
      showToast(
        ok ? `Copied the Grok-safe pack (${pack.tokens} tokens). Paste it into a Private Chat.` : "Copy failed",
        ok ? "success" : "error"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "No Grok-safe pack", "error");
    }
  }, [showToast]);

  const handleSubmitGrokReply = useCallback(
    async (opts: {
      grokRequestId: string;
      reply: string;
      personaId?: string;
    }) => {
      const targetThreadId = activeThreadIdRef.current;
      const targetWorkspaceId = activeWorkspaceIdRef.current;
      setThreadError(targetThreadId, null);
      try {
        await submitGrokReply({
          id: opts.grokRequestId,
          reply: opts.reply,
          workspaceId: targetWorkspaceId,
          threadId: targetThreadId ?? undefined,
          personaId: opts.personaId
        });
        if (targetThreadId) {
          await loadThreadMessages(targetThreadId);
        }
        if (targetWorkspaceId === activeWorkspaceIdRef.current) {
          lastLoadedWsRef.current = null;
          await loadWorkspaceDetails(targetWorkspaceId, activeThreadIdRef.current);
        }
        showToast("Grok reply logged into thread", "success");
      } catch (err) {
        setThreadError(
          targetThreadId,
          err instanceof Error ? err.message : "Failed to submit Grok reply"
        );
      }
    },
    [loadThreadMessages, loadWorkspaceDetails, setThreadError, showToast]
  );

  const handleStopBaton = useCallback(async () => {
    const tid = activeThreadIdRef.current;
    if (!tid || batonBusy) return;
    setBatonBusy(true);
    try {
      const res = await stopThreadBaton(tid);
      setBatonByThread((prev) => ({ ...prev, [tid]: res.baton }));
      await loadThreadMessages(tid);
      showToast("Autonomous loop stopped", "info");
    } catch (err) {
      setThreadError(tid, err instanceof Error ? err.message : "Failed to stop autonomous loop");
    } finally {
      setBatonBusy(false);
    }
  }, [batonBusy, loadThreadMessages, setThreadError, showToast]);

  const handleResumeBaton = useCallback(async () => {
    const tid = activeThreadIdRef.current;
    if (!tid || batonBusy) return;
    setBatonBusy(true);
    try {
      const baton = await updateThreadBaton(tid, { enabled: true });
      setBatonByThread((prev) => ({ ...prev, [tid]: baton }));
    } catch (err) {
      setThreadError(tid, err instanceof Error ? err.message : "Failed to enable baton");
    } finally {
      setBatonBusy(false);
    }
  }, [batonBusy, setThreadError]);

  const handleChangeBatonBudget = useCallback(
    async (turnBudget: number) => {
      const tid = activeThreadIdRef.current;
      if (!tid || batonBusy) return;
      setBatonBusy(true);
      try {
        const baton = await updateThreadBaton(tid, { turnBudget });
        setBatonByThread((prev) => ({ ...prev, [tid]: baton }));
      } catch (err) {
        setThreadError(tid, err instanceof Error ? err.message : "Failed to update turn budget");
      } finally {
        setBatonBusy(false);
      }
    },
    [batonBusy, setThreadError]
  );

  const handleCheckGrokDrop = useCallback(async () => {
    const tid = activeThreadIdRef.current;
    const wsId = activeWorkspaceIdRef.current;
    if (pollingDrop) return;
    setPollingDrop(true);
    try {
      const res = await pollGrokDrop();
      if (wsId) {
        const nextList = await fetchGrokPending({ workspaceId: wsId, status: "pending" });
        setPendingGrokRequests(nextList);
      }
      if (tid) {
        await loadThreadMessages(tid);
      }
      if (res.ingested > 0) {
        showToast(`Pulled ${res.ingested} Grok ${res.ingested === 1 ? "reply" : "replies"}`, "success");
      } else {
        showToast("No new replies yet", "info");
      }
    } catch (err) {
      setThreadError(tid, err instanceof Error ? err.message : "Failed to check replies");
    } finally {
      setPollingDrop(false);
    }
  }, [loadThreadMessages, pollingDrop, setThreadError, showToast]);

  const handleCollectResearchAgain = useCallback(
    async (runId: string) => {
      const tid = activeThreadIdRef.current;
      const wsId = activeWorkspaceIdRef.current;
      if (collectingResearchId) return;
      setCollectingResearchId(runId);
      try {
        const res = await collectResearchRun(runId);
        if (tid) {
          setResearchByThread((prev) => {
            const existing = prev[tid]?.runs ?? [];
            const nextRuns = existing.some((r) => r.id === res.run.id)
              ? existing.map((r) => (r.id === res.run.id ? res.run : r))
              : [...existing, res.run];
            return { ...prev, [tid]: { runs: nextRuns, weeklyRuns: res.weeklyRuns } };
          });
          if (res.run.status === "ready") {
            await loadThreadMessages(tid);
            if (wsId) {
              void fetchOutputs({ workspaceId: wsId })
                .then((outList) => setOutputs(outList))
                .catch(() => undefined);
            }
          }
        }
        showToast(
          res.run.status === "ready"
            ? "Research report landed"
            : "Woke the Gemini Grok Bot to collect",
          "success"
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to collect research run";
        setThreadError(tid, msg);
        showToast(msg, "error");
      } finally {
        setCollectingResearchId(null);
      }
    },
    [collectingResearchId, loadThreadMessages, setThreadError, showToast]
  );

  // 2-Step Review Chain Execution (Always pauses between Step 1 and Step 2)
  async function handleStartChain(preset: TwoStepChainPreset, goalPrompt: string) {
    if (activeThread && runsByThreadRef.current[activeThread.id]) return;
    setError(null);

    let thread = activeThread;
    try {
      if (!thread || thread.workspaceId !== activeWorkspaceId) {
        thread = await createThread({
          workspaceId: activeWorkspaceId,
          titlePrompt: goalPrompt,
          activeAgent: preset.step1Agent,
          mode: "ask"
        });
        setThreads((prev) => [thread!, ...prev]);
        activeThreadIdRef.current = thread.id;
        viewModeRef.current = "thread";
        setActiveThreadId(thread.id);
        setSelectedAgentForThread(thread.id, preset.step1Agent);
        setViewMode("thread");
        saveLastThreadId(thread.id);
      }
      setThreadError(thread.id, null);

      const step1FullPrompt = `${preset.step1Instruction}\n\nGoal:\n${goalPrompt}`;
      setActiveChainForThread(thread.id, {
        presetId: preset.id,
        label: preset.label,
        workspaceId: thread.workspaceId,
        threadId: thread.id,
        phase: "step1_running",
        step1Agent: preset.step1Agent,
        step1Persona: preset.step1Persona,
        step1Prompt: step1FullPrompt,
        step1Output: "",
        step2Agent: preset.step2Agent,
        step2Persona: preset.step2Persona,
        step2Prompt: "",
        step2NeedsEdit: preset.step2NeedsEdit
      });

      const step1Result = await runStreamingTurn({
        promptText: step1FullPrompt,
        agent: preset.step1Agent,
        persona: preset.step1Persona,
        threadId: thread.id,
        workspaceId: thread.workspaceId,
        mode: "ask"
      });

      if (step1Result.error) {
        setActiveChainForThread(thread.id, (prev) =>
          prev ? { ...prev, phase: "error", error: step1Result.error } : null
        );
        return;
      }

      const step2DefaultPrompt = `${preset.step2Instruction}\n\nApproved Step 1 Output:\n${step1Result.text}`;
      setActiveChainForThread(thread.id, (prev) =>
        prev
          ? {
              ...prev,
              phase: "awaiting_approval",
              step1Output: step1Result.text,
              step2Prompt: step2DefaultPrompt
            }
          : null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start review chain");
    }
  }

  async function handleApproveChainStep2(approvedPrompt: string) {
    if (!activeChain || runsByThreadRef.current[activeChain.threadId]) return;
    const chain = activeChain;
    setThreadError(chain.threadId, null);
    setActiveChainForThread(chain.threadId, (prev) =>
      prev ? { ...prev, phase: "step2_running" } : null
    );

    const chainThread = threadsRef.current.find((t) => t.id === chain.threadId) ?? activeThread;
    let mode: ThreadMode = chainThread?.mode ?? "ask";
    if (chain.step2NeedsEdit && activeWorkspace.kind === "repo" && mode !== "edit") {
      await handleToggleMode("edit");
      mode = "edit";
    }

    const res = await runStreamingTurn({
      promptText: approvedPrompt,
      agent: chain.step2Agent,
      persona: chain.step2Persona,
      explicitTarget: true,
      threadId: chain.threadId,
      workspaceId: chain.workspaceId,
      mode
    });

    if (res.error) {
      setActiveChainForThread(chain.threadId, (prev) =>
        prev ? { ...prev, phase: "error", error: res.error } : null
      );
    } else {
      setActiveChainForThread(chain.threadId, null);
      showToast("2-step chain completed", "success");
    }
  }


  async function handleSaveWorkspaceRoles(workspaceId: string, roles: WorkspaceRolePaths | null) {
    const updated = await updateWorkspaceRoles(workspaceId, roles);
    await refreshAll();
    if (workspaceId === activeWorkspaceId) {
      await loadWorkspaceDetails(workspaceId, activeThreadId);
    }
    showToast(roles ? `Saved file map for ${updated.name}` : `Reset file map for ${updated.name}`);
  }

  async function handleSetProjectColor(workspaceId: string, color: ProjectColor | null) {
    // Optimistic: the dot changes at once; a failed save puts the old colour back.
    const before = workspaces.find((w) => w.id === workspaceId)?.color ?? null;
    setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, color } : w)));
    try {
      await updateWorkspaceColor(workspaceId, color);
    } catch (err) {
      setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? { ...w, color: before } : w)));
      setError(err instanceof Error ? err.message : "Could not save the project colour");
    }
  }

  async function handleRegisterRepo(repo: DiscoveredRepo) {
    try {
      const created = await registerWorkspace({
        name: repo.name,
        path: repo.path,
        defaultAgent: "antigravity"
      });
      await refreshAll();
      if (workspaceHome) setWorkspaceRoute(current=>current?.view==="register"?{view:"project",id:created.id}:current);
      showToast(`Registered ${created.name}`, "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register repository");
    }
  }

  /**
   * Day one: intention -> project (repo + STATE.md seed) -> kickoff thread -> first turn already
   * running. Throws before navigating when the project cannot be created, so the form keeps the
   * person's words and shows why.
   */
  async function handleStartProject(intention: string, name?: string, defaultAgent?: string) {
    const { workspace, thread, kickoffPrompt } = await createProject({ intention, name, defaultAgent });
    // Creation already committed. A failed follow-up refresh must not invite a duplicate project.
    const refreshed = await fetchWorkspaces(true).catch(() => null);
    if (refreshed?.workspaces.some((w) => w.id === workspace.id)) {
      setWorkspaces(refreshed.workspaces);
      setDiscovered(refreshed.discovered);
    } else {
      setWorkspaces((prev) => [...prev.filter((w) => w.id !== workspace.id), {
        ...workspace, pendingGrokCount: 0, gitChangedCount: 0,
        summary: { stateHeadline: "Unavailable", openQuestionsCount: 0, ideasCount: 0, adrsCount: 0,
          decisionsCount: 0, lessonsCount: 0, lastUpdated: null }
      }]);
    }
    saveCurrentScrollState();
    setThreads((prev) => [thread, ...prev]);
    activeWorkspaceIdRef.current = thread.workspaceId;
    activeThreadIdRef.current = thread.id;
    viewModeRef.current = "thread";
    updateThreadMessages(thread.id, () => []);
    setActiveWorkspaceId(thread.workspaceId);
    setActiveThreadId(thread.id);
    setSelectedAgentForThread(thread.id, thread.activeAgent);
    setViewMode("thread");
    setMobileNavOpen(false);
    saveLastThreadId(thread.id);
    void loadWorkspaceDetails(thread.workspaceId, thread.id, "repo", { onlyIfStale: true }).catch(
      () => undefined
    );
    let accepted = false;
    void runStreamingTurn({
      promptText: kickoffPrompt,
      explicitTarget: true,
      projectStart: { kind: "kickoff", intention },
      agent: thread.activeAgent,
      persona: turnPersonaFor(thread.activeAgent, selectedPersona),
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      mode: thread.mode,
      onAccepted: () => {
        accepted = true;
      }
    }).then((result) => {
      // The project exists either way; if the first turn never started, keep the kickoff in the
      // composer so one press of Send retries it.
      if (!accepted && result.error) {
        setPromptForKey(thread.id, kickoffPrompt);
        showToast("Project created, but the kickoff did not start. It is in the composer: press Send to retry.", "error");
      }
    });
  }

  /** Plans whose Start building is on its way: a second tap while the worktree is made does nothing. */
  const startingBuildRef = useRef(new Set<string>());
  const handleStartKickoffStep = useCallback(
    async (kickoffMsg: ThreadMessage, plan: KickoffPlanData) => {
      const targetThread = threadsRef.current.find((t) => t.id === kickoffMsg.threadId);
      if (!targetThread || runsByThreadRef.current[targetThread.id] || startingBuildRef.current.has(kickoffMsg.id)) return;
      if (!reachAllowsSend(hubReach())) {
        void checkHub();
        sayHeld("hub");
        return;
      }
      startingBuildRef.current.add(kickoffMsg.id);
      // Read fresh: a build another device already started is not started twice.
      const fresh = await readTurnsNow(targetThread.id);
      startingBuildRef.current.delete(kickoffMsg.id);
      if (hasKickoffBuildStarted(fresh, kickoffMsg.id) || runsByThreadRef.current[targetThread.id]) {
        showToast("This plan is already being built. Nothing was sent.");
        return;
      }
      const currentAgent = getAgentForThread(targetThread);
      const buildAgent =
        isPersonaSelection(currentAgent)
          ? pickCodingTeammate(telemetry?.agents ?? [])
          : currentAgent;
      if (!buildAgent) {
        showToast("Sign in to Antigravity or Claude first to edit code.", "error");
        return;
      }
      // F42: an engine the hub calls unavailable starts nothing, and the thread keeps its mode and
      // folder: no Edit switch, no worktree, no turn. The bar says why and offers another engine.
      const held = recoveryGate(buildAgent);
      if (held) {
        sayHeld(held);
        return;
      }
      startingBuildRef.current.add(kickoffMsg.id);
      try {
        if (targetThread.mode !== "edit") {
          try {
            let updated = await updateThread(targetThread.id, { mode: "edit" });
            const wt = await ensureWorktree({
              workspaceId: targetThread.workspaceId,
              threadId: targetThread.id
            });
            if (wt.thread) updated = wt.thread;
            setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
            showToast(`Worktree ready: ${wt.worktreeBranch}`, "success");
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to switch to Edit mode";
            setThreadError(targetThread.id, msg);
            startingBuildRef.current.delete(kickoffMsg.id);
            return;
          }
        }
        const answeredDecisions = kickoffDecisions(kickoffMsg.metadata?.questions, kickoffMsg.metadata?.questionAnswers);
        const promptText = buildKickoffBuildPrompt(plan, answeredDecisions);
        void runStreamingTurn({
          promptText,
          agent: buildAgent,
          explicitTarget: true,
          projectStart: { kind: "build", planId: kickoffMsg.id },
          threadId: targetThread.id,
          workspaceId: targetThread.workspaceId,
          mode: "edit",
          // One approval, one build: a lost answer and a second tap start one turn.
          clientSendId: `build-${kickoffMsg.id}-${buildAgent}`.slice(-100),
          // A persona thread builds with its coding teammate; the picker follows once the hub took it.
          ...(buildAgent !== currentAgent ? { onAccepted: () => void handleSelectAgent(buildAgent) } : {})
        }).finally(() => startingBuildRef.current.delete(kickoffMsg.id));
      } catch (err) {
        startingBuildRef.current.delete(kickoffMsg.id);
        throw err;
      }
    },
    [getAgentForThread, handleSelectAgent, readTurnsNow, recoveryGate, runStreamingTurn, sayHeld, setThreadError, showToast, telemetry?.agents]
  );

  const lastAssistantAvailable = useMemo(
    () => messages.some((m) => m.role === "assistant" && m.content.trim().length > 0),
    [messages]
  );

  const { openChanges, openInspector, toggleInspectorCommand, showChangesBadge, aheadCommits, liveFiles, openTurnChanges, chooseMainFolder, chooseScope, reviewFocus, openDiffDrawer, changesView, changedCount, changesHeadline, stagedCount } = useChangesReview({ setDiffInitialFile, setDiffDrawerOpen, inspector, inspectorLayoutMode, setMobileInspectorOpen, setTransientInspectorOpen, setInspectorItem, setInspectorItemExpanded, setFromReply, returnPointRef, activeWorkspaceId, activeThreadIdRef, setScopeByThread, setMainFolderByThread, reloadChanges, lookAtChanges, changesRef, reloadThreadChanges, activeThreadId, threadChanges, diffDrawerOpen, activeWorkspace, selectedChanges, gitStatus, changesScope, shownChanges, viewMode, jobPage });

  const handleResetSession = useCallback(async () => {
    const targetThread = activeThread;
    if (!targetThread || runsByThreadRef.current[targetThread.id]) return;
    try {
      const updated = await resetThreadSession(targetThread.id, selectedAgent);
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      showToast("Started fresh CLI session for next turn");
    } catch (err) {
      setThreadError(
        targetThread.id,
        err instanceof Error ? err.message : "Failed to reset CLI session"
      );
    }
  }, [activeThread, selectedAgent, setThreadError, showToast]);

  const handleCompactSession = useCallback(async () => {
    const targetThread = activeThread;
    if (!targetThread || compactingByThread[targetThread.id] || runsByThreadRef.current[targetThread.id]) {
      return;
    }
    setCompactingByThread((prev) => ({ ...prev, [targetThread.id]: true }));
    setThreadError(targetThread.id, null);
    try {
      const res = await compactThreadSession(targetThread.id, selectedAgent);
      setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
      await loadThreadMessages(targetThread.id);
      showToast("Session compacted — fresh CLI context ready");
    } catch (err) {
      setThreadError(
        targetThread.id,
        err instanceof Error ? err.message : "Failed to compact session"
      );
    } finally {
      setCompactingByThread((prev) => ({ ...prev, [targetThread.id]: false }));
    }
  }, [activeThread, compactingByThread, loadThreadMessages, selectedAgent, setThreadError, showToast]);

  // Smart Capacity Switcher (ADR 0012): ranked ways to keep going when a quota pool runs low.
  const { handlePickCapacity, capacityOptions, quotaTargetFor, showCapacityBanner, capacityAlert, capacityStrip, dismissCapacityBanner } = useCapacity({ accountsState, selectedAgent, activeThread, telemetry, messages, busy, dismissedCapacityKeys, setDismissedCapacityKeys, capacityBusyId, runsByThreadRef, showToast, setCapacityBusyId, setError, setThreads, setSelectedAgentForThread, loadThreadMessages, setThreadError });

  const handleContinueInterrupted = useCallback(
    async (cardId: string, interruptedPrompt?: string) => {
      const targetId = activeThread?.id;
      if (!targetId) return;
      return withRecovery(targetId, async () => {
        const targetThread = activeThread;
        if (!targetThread) return;
        if (runsByThreadRef.current[targetThread.id]) {
          showToast("A reply is running in this thread. Nothing was sent.");
          return;
        }
        if (!reachAllowsSend(hubReach())) {
          void checkHub();
          sayHeld("hub");
          return;
        }
        const list = await readTurnsNow(targetThread.id);
        // Bound to the card he tapped (S11, F47), read fresh as Retry is: its stopped reply, or the
        // message the hub saved no reply for, must still be the latest turn. Anything newer means
        // the card was drawn before it: nothing is sent.
        if (!failureIsCurrent(list, cardId) || runsByThreadRef.current[targetThread.id]) {
          showToast("A newer turn is in this thread. Nothing was sent.");
          return;
        }
        const latest = list.findLast((m) => m.role === "user" || m.role === "assistant");
        const stopped = latest?.role === "assistant" && latest.id === cardId ? latest : undefined;
        const held = recoveryGate(selectedAgent);
        if (held) {
          sayHeld(held);
          return;
        }
        // A failed turn keeps no copy of its request: the message before it is the request.
        const request = interruptedPrompt?.trim() || (stopped ? requestBefore(list, stopped.id)?.content?.trim() : "");
        const resumeText = request
          ? `Continue from the interrupted turn. Original request: ${request.slice(0, 350)}`
          : "Continue where you left off from the interrupted turn.";
        const stopId = stopped?.id ?? (latest ? heldFailureId(latest.id) : "none");
        const turnOpts = {
          promptText: resumeText,
          clientSendId: retrySendId(list, stopId, selectedAgent).replace(/^retry-/, "continue-"),
          files: stopped ? requestFiles(targetThread.id, stopped.id, selectedAgent) : undefined,
          agent: selectedAgent,
          persona: turnPersonaFor(selectedAgent, selectedPersona),
          threadId: targetThread.id,
          workspaceId: targetThread.workspaceId,
          mode: targetThread.mode
        };
        const res = await executePromptInThread(turnOpts);
        if (res.code === "heavy_send_confirmation_required") {
          const heavyErr = extractHeavySendError(res.body);
          if (heavyErr) {
            setHeavySendPrompt({
              heavy: heavyErr.heavy,
              engine: heavyErr.engine,
              engineLabel: getAgentVisual(heavyErr.engine).shortName,
              actionLabel: "Continue anyway",
              onConfirm: confirmRecovery(selectedAgent, () => {
                void executePromptInThread({ ...turnOpts, heavySendApproval: heavyErr.heavy.approvalKey });
              }),
              onCancel: () => setHeavySendPrompt(null)
            });
          }
        }
      });
    },
    [activeThread, executePromptInThread, readTurnsNow, recoveryGate, requestFiles, sayHeld, selectedAgent, selectedPersona, showToast, withRecovery]
  );


  const handleRunErrorAction = useCallback(
    async (errMsg: ThreadMessage, action: RunErrorAction, handoff: HandoffOptions = {}, hooks: { onAccepted?: () => void } = {}) => {
      return withRecovery(errMsg.threadId, async () => {
        const targetThread =
          threadsRef.current.find((t) => t.id === errMsg.threadId) ?? activeThread;
        if (!targetThread) return;
        if (runsByThreadRef.current[targetThread.id]) {
          showToast("A reply is running in this thread. Nothing was sent.");
          return;
        }
        if (!reachAllowsSend(hubReach())) {
          void checkHub();
          sayHeld("hub");
          return;
        }
        // Bound to the thread as it is now (S11): only its latest turn's failure can act. Read fresh,
        // as Reply does (ADR 0079 decision 3), so a turn another device or a hand-off started counts.
        const list = await readTurnsNow(targetThread.id);
        if (!failureIsCurrent(list, errMsg.id) || runsByThreadRef.current[targetThread.id]) {
          showToast("A newer turn is in this thread. Nothing was sent.");
          return;
        }

        if (action.id === "compact") {
          await handleCompactSession();
          return;
        }
        if (action.id === "switch_account" && action.targetSlot !== undefined) {
          await handlePickCapacity({
            id: `err-switch-${action.targetSlot}`,
            kind: "account_switch",
            label: action.label,
            detail: "",
            remaining: null,
            targetAgent: "antigravity",
            account: action.targetSlot,
            disabled: false
          });
          return;
        }
        const prevUser = requestBefore(list, errMsg.id);
        const retryPrompt =
          prevUser?.content?.trim() ||
          errMsg.metadata?.interruptedPrompt?.trim() ||
          "Please retry the previous step.";

        // A persona's error is retried as that persona: `errMsg.agent` is only its engine,
        // and the coding agent behind it may edit files.
        const personaTarget = action.id === "ask_other_agent" ? null : personaTargetOf(errMsg);
        // With Grok Bot off, an old Grok persona message is retried on the local persona engine.
        const personaRetry =
          personaTarget && grokBotOff && personaTarget.agent === "grok"
            ? { agent: PERSONA_AGENT, persona: personaTarget.persona.replace(/^grok-/, "") }
            : personaTarget;
        const nextAgent =
          action.id === "ask_other_agent" && action.targetAgent
            ? action.targetAgent
            : personaRetry?.agent ?? errMsg.agent ?? targetThread.activeAgent ?? selectedAgent;
        // The engine as it is at the tap (F42): a Retry or a hand-off to an engine the hub now calls
        // unavailable dispatches nothing. Unknown goes on.
        const held = recoveryGate(nextAgent);
        if (held) {
          sayHeld(held);
          return;
        }
        const switching = action.id === "ask_other_agent" && action.targetAgent ? action.targetAgent : null;
        const files = requestFiles(targetThread.id, errMsg.id, nextAgent);
        const turnOpts = {
          // One retry of this failure on this engine: a lost answer and a second tap start one turn.
          clientSendId: retrySendId(list, errMsg.id, nextAgent),
          // The picker follows the hand-off only once the hub took the turn: never before (ADR 0066 decision 9).
          ...(switching ? { switchAgent: isAccountAgent(switching) } : {}),
          onAccepted: () => {
            if (switching) {
              setSelectedAgentForThread(targetThread.id, switching);
              setThreads((prev) => prev.map((t) => (t.id === targetThread.id ? { ...t, activeAgent: switching } : t)));
            }
            hooks.onAccepted?.();
          },
          // Files and marks he sent without words go again without words.
          promptText: (files || prevUser?.metadata?.fileMarks) && !prevUser?.content?.trim() ? "" : retryPrompt,
          files,
          agent: nextAgent,
          ...(personaRetry ? { persona: personaRetry.persona, explicitTarget: true } : {}),
          // The same request: his words, with the frame Tidy up added to them.
          ...(prevUser?.metadata?.projectStart ? { projectStart: prevUser.metadata.projectStart, explicitTarget: true } : {}),
          tidyFrame: coerceTidyFrameChoice(prevUser?.metadata?.tidyFrame) ?? undefined,
          tidyFrameShown: (prevUser?.metadata?.tidyFrame as { text?: string } | undefined)?.text,
          fileMarks: prevUser?.metadata?.fileMarks?.marks,
          threadId: targetThread.id,
          workspaceId: targetThread.workspaceId,
          mode: targetThread.mode,
          ...handoff
        };
        const res = await executePromptInThread(turnOpts);
        if (res.code === "heavy_send_confirmation_required") {
          const heavyErr = extractHeavySendError(res.body);
          if (heavyErr) {
            setHeavySendPrompt({
              heavy: heavyErr.heavy,
              engine: heavyErr.engine,
              engineLabel: getAgentVisual(heavyErr.engine).shortName,
              actionLabel: action.id === "ask_other_agent" ? "Continue anyway" : "Retry anyway",
              onConfirm: confirmRecovery(nextAgent, () => {
                void executePromptInThread({ ...turnOpts, heavySendApproval: heavyErr.heavy.approvalKey });
              }),
              onCancel: () => setHeavySendPrompt(null)
            });
          }
        }
      });
    },
    [
      activeThread,
      executePromptInThread,
      grokBotOff,
      handleCompactSession,
      handlePickCapacity,
      recoveryGate,
      requestFiles,
      sayHeld,
      readTurnsNow,
      selectedAgent,
      setSelectedAgentForThread,
      showToast,
      withRecovery
    ]
  );

  /**
   * The out-of-usage card's Continue and Try again (agents plan, slice d). The hub composed the
   * request, with what the stopped turn had already done; the thread moves with the turn.
   */
  const handleQuotaSend = useCallback(
    (errMsg: ThreadMessage, agent: AccountAgentId, promptText: string) => {
      void withRecovery(errMsg.threadId, async () => {
        const targetThread = threadsRef.current.find((t) => t.id === errMsg.threadId);
        if (!targetThread || runsByThreadRef.current[targetThread.id]) return;
        if (!reachAllowsSend(hubReach())) {
          void checkHub();
          sayHeld("hub");
          return;
        }
        const list = await readTurnsNow(targetThread.id);
        if (!failureIsCurrent(list, errMsg.id) || runsByThreadRef.current[targetThread.id]) {
          showToast("A newer turn is in this thread. Nothing was sent.");
          return;
        }
        const held = recoveryGate(agent);
        if (held) {
          sayHeld(held);
          return;
        }
        const sendId = retrySendId(list, errMsg.id, agent).replace(/^retry-/, "quota-");
        const runQuota = async (heavySendApproval?: string) => {
          const res = await runStreamingTurn({
            promptText,
            files: requestFiles(targetThread.id, errMsg.id, agent),
            heavySendApproval,
            agent,
            threadId: targetThread.id,
            workspaceId: targetThread.workspaceId,
            mode: targetThread.mode,
            switchAgent: true,
            clientSendId: sendId,
            onAccepted: () => {
              setSelectedAgentForThread(targetThread.id, agent);
              setThreads((prev) => prev.map((t) => (t.id === targetThread.id ? { ...t, activeAgent: agent } : t)));
            }
          });
          if (res.code === "heavy_send_confirmation_required" && !heavySendApproval) {
            const heavyErr = extractHeavySendError(res.body);
            if (heavyErr) {
              setHeavySendPrompt({
                heavy: heavyErr.heavy,
                engine: heavyErr.engine,
                engineLabel: getAgentVisual(heavyErr.engine).shortName,
                actionLabel: "Continue anyway",
                onConfirm: confirmRecovery(agent, () => {
                  void runQuota(heavyErr.heavy.approvalKey);
                }),
                onCancel: () => setHeavySendPrompt(null)
              });
            }
          }
        };
        await runQuota();
      });
    },
    [readTurnsNow, recoveryGate, requestFiles, runStreamingTurn, sayHeld, setSelectedAgentForThread, showToast, withRecovery]
  );

  /** The hub sent a waiting request at the reset: load it, and follow its run if it is still going. */
  const handleQuotaHubSent = useCallback(
    (threadId: string) => {
      if (runsByThreadRef.current[threadId]) return;
      void loadThreadMessages(threadId).catch(() => undefined);
    },
    [loadThreadMessages]
  );

  /** ADR 0048 A5: the run footer was on screen for a second, so a finished or failed run is reviewed. */
  const handleRunFooterSeen = useCallback(
    (threadId: string) => {
      // The hub decides: a wait, a failure (ADR 0075 F14) or a live run ignores "reviewed".
      setThreadStatuses((prev) => {
        const status = prev.get(threadId)?.status;
        if (status !== "done-unreviewed") return prev;
        const next = new Map(prev);
        next.delete(threadId);
        return next;
      });
      void postThreadStatus(threadId, "reviewed").catch(() => undefined);
    },
    []
  );

  const needsYouThreadIds = useMemo(() => {
    const out = new Set(threadsAwaitingReply);
    for (const run of combinedActiveRuns) {
      if (run.threadId) out.delete(run.threadId);
    }
    return out;
  }, [threadsAwaitingReply, combinedActiveRuns]);

  // Calm UI: what ended while Luka was away, as one result on the slot (ADR 0066 decision 6).
  const runningSince = useMemo(
    () => new Map(combinedActiveRuns.flatMap((run) => (run.status === "running" && run.threadId ? [[run.threadId, Date.parse(run.startedAt)] as const] : []))),
    [combinedActiveRuns]
  );
  const askReturnActivity = useCallback(async () => {
    const generation = ++activityGenRef.current;
    const { runs, threadStatuses: fresh = [] } = await fetchRunActivity();
    if (acceptGeneration(activityAppliedRef.current, generation)) {
      activityAppliedRef.current = generation;
      setThreadStatuses(new Map(fresh.map((x) => [x.threadId, x])));
    }
    return { statuses: fresh, running: new Set(runs.flatMap((run) => (run.threadId ? [run.threadId] : []))) };
  }, []);
  const { result: returnResult, noteRunEnd } = useReturnResult({
    enabled: !narrow,
    openThreadId: viewMode === "thread" ? activeThreadId : null,
    ownRunning: Boolean(viewMode === "thread" && activeThreadId && runningSince.has(activeThreadId)),
    statuses: threadStatuses,
    running: runningSince,
    ask: askReturnActivity
  });
  noteRunEndRef.current = noteRunEnd;

  // Needs you and Running from the hub's status store (ADR 0048 B2): ⌘⌥A, Home and the badges.
  const statusQueue = useMemo(() => {
    const running = new Map<string, RunSnapshot>();
    for (const run of combinedActiveRuns) if (run.status === "running" && run.threadId) running.set(run.threadId, run);
    return statusQueues(visibleThreads, { running, statuses: threadStatuses, questions: threadQuestions });
  }, [combinedActiveRuns, visibleThreads, threadStatuses, threadQuestions]);

  // ⌘⌥A (Codex's binding): the next thread that needs Luka, oldest wait first, wrapping.
  const openNextNeedsYou = () => {
    const current = viewMode === "thread" ? activeThreadId : null;
    const next = nextNeedsYou(statusQueue.needsYou, current);
    if (next) void handleSelectThread(next);
    else showToast(statusQueue.needsYou.length ? "This is the only thread that needs you" : "Nothing needs you right now");
  };

  // The Dock (Mac) and app icon (iPhone) badge: the Needs-you count, nothing else.
  useEffect(() => {
    postNeedsYouBadge(statusQueue.needsYou.length);
  }, [statusQueue.needsYou.length]);

  // The iPhone's run Live Activity (ADR 0048 F6), once the threads and the first poll are in.
  useRunActivity({ ready: !booting && threadStatuses !== NO_STATUSES, queues: statusQueue, runs: combinedActiveRuns, statuses: threadStatuses, workspaces });

  const worktreesByThread = useMemo(() => {
    const map: Record<string, ThreadWorktreeSummary> = {};
    for (const ws of workspaces) {
      for (const wt of ws.worktrees ?? []) {
        map[wt.threadId] = wt;
      }
    }
    return map;
  }, [workspaces]);

  const pendingReviewsByThread = useMemo(() => {
    const map: Record<string, PendingReviewSummary[]> = {};
    for (const item of pendingReviewItems) {
      if (!item.threadId) continue;
      (map[item.threadId] ??= []).push(item);
    }
    return map;
  }, [pendingReviewItems]);

  const resumableThreads = useMemo(() => {
    if (viewMode !== "hub") return [];
    const unseen: Record<string, { kind: "review" | "stopped"; headline: string }> = {};
    for (const item of unseenUpdates) unseen[item.threadId] = { kind: item.kind, headline: item.headline };
    return getResumableThreads(visibleThreads, {
      drafts: draftsByThread,
      awaitingReply: needsYouThreadIds,
      unread: unreadDoneThreadIds,
      running: new Set(combinedActiveRuns.map((run) => run.threadId ?? "")),
      unseen,
      worktrees: worktreesByThread,
      pendingReviews: pendingReviewsByThread
    });
  }, [viewMode, visibleThreads, draftsByThread, needsYouThreadIds, unreadDoneThreadIds, combinedActiveRuns, unseenUpdates, worktreesByThread, pendingReviewsByThread]);

  // Home's inbox leaves out what the Needs you and Running lists above it already show.
  const inboxThreads = useMemo(() => {
    const shown = new Set([...statusQueue.needsYou, ...statusQueue.running].map((r) => r.thread.id));
    return resumableThreads.filter((r) => !shown.has(r.thread.id) && !r.thread.archivedAt);
  }, [resumableThreads, statusQueue]);

  // Home's one state (ADR 0067, Calm slice 10a): every source joined by identity, behind Calm UI.
  // Home B draws its story from it (slice 10e); the old Home under Inbox carries a content-free
  // summary for checks.
  const homeOn = calmUi && (viewMode === "hub" || homeB || workspaceRoute?.view === "inbox");
  const homeThreads = useMemo(() => ({ freshness: (booting ? "loading" : "current") as Freshness, list: threads }), [booting, threads]);
  const homeActivity = useMemo(
    () => ({
      freshness: activityFreshness,
      statuses: threadStatuses,
      questions: threadQuestions,
      runs: combinedActiveRuns,
      awaitingReply: threadsAwaitingReply,
      unseen: unseenUpdates,
      pendingReviews: pendingReviewItems,
      home: homeCommands.offers
    }),
    [activityFreshness, threadStatuses, threadQuestions, combinedActiveRuns, threadsAwaitingReply, unseenUpdates, pendingReviewItems, homeCommands.offers]
  );
  const homeWorktrees = useMemo(() => ({ freshness: (booting ? "loading" : "current") as Freshness, byThread: worktreesByThread }), [booting, worktreesByThread]);
  const homeAutoRuns = useMemo(() => {
    // Off on this hub is not "loading forever"; a dropped stream with a snapshot is stale.
    const freshness: Freshness =
      autoRunLink === "off" ? "unavailable" : autoRunState ? (autoRunLink === "down" ? "stale" : "current") : "loading";
    return { freshness, state: autoRunLink === "off" ? null : autoRunState };
  }, [autoRunLink, autoRunState]);
  const homeHealth = useMemo(
    () => ({ freshness: (telemetry ? "current" : "loading") as Freshness, alerts: (telemetry?.agents ?? []).flatMap((a) => a.alerts ?? []) }),
    [telemetry]
  );
  const homeUsage = useMemo(
    () => ({ freshness: (accountsState.accounts ? "current" : "loading") as Freshness, accounts: accountsState.accounts }),
    [accountsState.accounts]
  );
  // The morning brief (Calm slice 10d). Only a drawn Home B can show the offer (slice 10e): the
  // Inbox reads and lists it, and claims nothing.
  const homeEditing = homeOn && prompt.trim().length > 0;
  const [briefSlotFree, setBriefSlotFree] = useState(false);
  const phoneCovered = mobileNavOpen || mobileInspectorOpen || commandOpen || autoRunSheetOpen;
  const morning = useMorningOffer(homeOn, {
    surfaceReady: homeB && !workspaceRoute && !booting && !(phone && phoneCovered),
    editing: homeEditing,
    slotFree: briefSlotFree
  });
  const homeBrief = useMemo(() => (morning.feed ? { ...morning.feed, shown: morning.shown } : null), [morning.feed, morning.shown]);
  const homeProjection = useHomeState(homeOn, {
    brief: homeBrief,
    editing: homeEditing,
    threads: homeThreads,
    activity: homeActivity,
    unreadDone: unreadDoneThreadIds,
    drafts: draftsByThread,
    worktrees: homeWorktrees,
    autoRuns: homeAutoRuns,
    health: homeHealth,
    usage: homeUsage,
    commands: homeCommands.commands
  });
  useEffect(() => setBriefSlotFree(homeProjection?.briefSlotFree ?? false), [homeProjection?.briefSlotFree]);
  const story = useMemo(
    () =>
      homeB
        ? homeStory(homeProjection, morning.shown, {
            project: (id) => (id ? (workspaces.find((w) => w.id === id)?.name ?? null) : null),
            thread: (id) => (id ? (threads.find((t) => t.id === id)?.title ?? null) : null),
            agent: (id) => (id ? getAgentVisual(id).shortName : null)
          })
        : null,
    [homeB, homeProjection, morning.shown, workspaces, threads]
  );
  // Phone Home (ADR 0073 NavA): one direct action, the running line, two recents (F16, F17, F65).
  const briefRecent = useMemo(() => morning.feed?.recent.filter((b) => !b.verdictAt).map((b) => b.date) ?? [], [morning.feed]);
  const phoneHomeParts = useMemo(
    () =>
      phone && homeB
        ? phoneHome(
            homeProjection,
            visibleThreads,
            {
              project: (id) => (id ? (workspaces.find((w) => w.id === id)?.name ?? null) : null),
              thread: (id) => (id ? (threads.find((t) => t.id === id)?.title ?? null) : null),
              agent: (id) => (id ? getAgentVisual(id).shortName : null),
              day: briefDay
            },
            // The step in plain words, as the Lock Screen says it; none reported, the thread's name.
            (id) => {
              const run = combinedActiveRuns.find((r) => r.threadId === id && r.status === "running");
              return run?.latestStep || run?.todos?.length ? lockScreenStep(run) : null;
            }
          )
        : null,
    [phone, homeB, homeProjection, visibleThreads, workspaces, threads, combinedActiveRuns]
  );
  const hubUpdate = useSharedHubUpdate();
  const updateReady = (hubUpdate?.state?.behind ?? 0) > 0;
  // Settings' Review update (F18): the update's page, in the one sheet, with its own confirmation.
  useEffect(() => {
    const open = () => setWorkspaceRoute({ view: "tools", key: "update" });
    window.addEventListener("lukahubupdate", open);
    return () => window.removeEventListener("lukahubupdate", open);
  }, []);
  // A brief opened from the push or a link counts as read: no offer interrupts that day after it.
  const openMorningBrief = morning.open;
  useEffect(() => {
    if (homeOn && openedBriefDate) openMorningBrief(openedBriefDate);
  }, [homeOn, openedBriefDate, openMorningBrief]);


  const agyAccountSnap = useMemo(
    () => accountsState.accounts?.find((a) => a.agent === "antigravity") ?? null,
    [accountsState.accounts]
  );



  useEffect(() => {
    const threadTitles = new Map(threads.map((t) => [t.id, t.title]));
    const presence = deriveTabPresence({
      activeRuns: combinedActiveRuns,
      needsYouThreadIds,
      errorThreadIds,
      unreadDoneThreadIds,
      threadTitles
    });
    applyTabPresence(presence, pageTitle(presence, {
      native: inPhoneApp(),
      place: placeName({ route: workspaceHome ? workspaceRoute : null, threadTitle: viewMode === "thread" && activeThreadId ? (threadTitles.get(activeThreadId) ?? null) : null })
    }));
  }, [activeThreadId, combinedActiveRuns, errorThreadIds, needsYouThreadIds, threads, unreadDoneThreadIds, viewMode, workspaceHome, workspaceRoute]);

  // Files follow the thread on screen, not one left open behind Home or the Inbox (ADR 0075 F40).
  const filesThreadId = viewMode === "thread" && !(workspaceHome && workspaceRoute) ? activeThreadId : null;
  const stageBeside = inspectorLayoutMode === "push";
  const stage = useStage({
    on: filesInReply && Boolean(filesThreadId), beside: stageBeside, scope: `${activeWorkspaceId}/${filesThreadId}`,
    opened: openedFile, setOpened: setOpenedFile, leaving: leavingFile, messages, threadOutputs: outputs, streamingMessageId,
    sidebar: sidebarCollapsed ? (nativeSidebar.native ? 0 : 48) : sidebarWidth, holdInPlace, letGo
  });
  const stageOver = Boolean(stage.file) && !stageBeside;
  const openMark = (mark: FileMark) => {
    const file = [...outputs, ...messages.flatMap((m) => m.metadata?.outputs ?? [])].findLast((o) => o.id === mark.id);
    if (file) stage.open(file, null);
    else showToast("This file is no longer in the hub.");
  };
  const desktopInspectorOpen = inspectorWanted && !stage.file;
  const { inspectorFiles, pendingTotals, openOutputPreview, previewOpener, handleOpenWorkspaceFile } = useWorkspaceFiles({
    setMarkdownFile, changesRef, openChanges, showToast, activeThreadId, filesThreadId, activeWorkspaceId,
    setPreviewOutput, setOutputs, messagesByThreadRef, updateThreadMessages, runsByThread, messagesByThread, outputs,
    inspectorLayoutMode, inspectorOpen: inspector.open, inspectorView: inspector.view,
    setInspectorItem, setInspectorItemExpanded, setTransientInspectorOpen, setFromReply, returnPointRef, clearInspectorSource, stage
  });

  const activeAccountModel = useMemo(() => {
    if (!isAccountAgent(selectedAgent)) return undefined;
    return accountsState.accounts?.find((a) => a.agent === selectedAgent)?.selection.model;
  }, [accountsState.accounts, selectedAgent]);

  canAutoReloadRef.current = !anyRunBusy && !voiceBusy && Object.keys(draftsByThread).length === 0;

  const { fraction: contextFraction } = useMemo(
    () => resolveThreadContextUsage(activeThread, selectedAgent, activeAccountModel),
    [activeThread, selectedAgent, activeAccountModel]
  );
  const currentNudgeKey = activeThread
    ? `${activeThread.id}:${activeThread.agentSessions?.[selectedAgent] ?? "fresh"}`
    : null;
  const showContextNudge =
    Boolean(activeThread) &&
    contextFraction >= 0.75 &&
    !compacting &&
    !busy &&
    currentNudgeKey !== null &&
    dismissedNudgeKey !== currentNudgeKey;
  // Guards before a costly send (agents plan, slice d): hints only, Send is never blocked.
  const sendHints = useSendHints(activeThread, selectedAgent);
  const showColdHint =
    sendHints.cold !== null && !busy && !showContextNudge && dismissedColdKey !== sendHints.cold.key;
  const threadQueue = activeThreadId
    ? queuedPrompts.filter((q) => q.threadId === activeThreadId)
    : [];
  const queueWaitingForDecision = Boolean(activeThreadId && !busy && isWaitingForDecision(activeThreadId));
  const queueWaitingForRemoteRun = !busy && activeRuns.some((run) => run.threadId === activeThreadId);
  const agentDisplayName =
    isPersonaSelection(selectedAgent)
      ? `@${turnPersonaFor(selectedAgent, selectedPersona)}`
      : (telemetry?.agents.find((a) => a.id === selectedAgent)?.displayName ??
        getAgentVisual(selectedAgent).shortName);
  const isEditMode = activeThread?.mode === "edit" && activeWorkspace.kind === "repo";
  // Inside the iPhone app the composer is a native bar (ADR 0048 F4); the page keeps the rules.
  const nativeComposer = hasNativeComposer();
  const phoneBar = phone && !jobPage && (!nativeComposer || hasCalmComposer());
  const [trayHandoffOpen, setTrayHandoffOpen] = useState(false);
  // A phone's bar lends itself to a card's typed answer (ADR 0073 F72 A); the Mac keeps the field in the card.
  const { host: answerHost, answer: barAnswer } = useBarAnswer({
    enabled: (nativeComposer && !jobPage) || phoneBar,
    threadId: viewMode === "thread" ? activeThreadId : null,
    draftKey,
    draftText: prompt,
    field: composerRef
  });
  const barAnswerKeyNow = barAnswer?.key ?? null;
  // The native bar takes the caret once it holds the answer: its effects ran first, as a child's do.
  useEffect(() => {
    if (barAnswerKeyNow && nativeComposer) focusNativeComposer();
  }, [barAnswerKeyNow, nativeComposer]);
  const cancelBarAnswer = useCallback(() => {
    if (nativeComposer) blurNativeComposer();
    barAnswer?.cancel();
  }, [barAnswer, nativeComposer]);
  const refuseAnswerFiles = useCallback(() => showToast("An answer cannot carry files. Send them in a message after it."), [showToast]);
  const tidyRowProps = {
    stream: tidyStreamHere,
    current: prompt,
    // A steer to an autonomous run goes as plain words, so there is no frame to offer.
    withFrame: !activeThread?.autoRunId,
    agent: selectedAgent,
    onDropRef: handleDropTidyRef,
    onPickRef: handlePickTidyRef,
    onCancel: handleCancelTidy,
    onRetry: handleRetryTidy,
    onDismiss: handleDismissTidy,
    onToggle: handleToggleTidy,
    onRestructure: handleRestructureTidy,
    onAnswer: handleAnswerTidy,
    onDefaults: handleTidyDefaults,
    onDropQuestion: handleDropTidyQuestion,
    onClash: handleSettleTidyClash,
    onUndo: handleUndoTidy,
    onFrame: handleTidyFrame,
    onRestore: handleRestoreTidyChip,
    onPlaceAtEnd: handlePlaceTidyChip,
    onSeen: handleSeeTidyChip
  };
  const composerRunning = busy && !activeThread?.autoRunId;
  const touchOnly = useMediaQuery("(hover: none)");
  isMobileUploadRef.current = Boolean(nativeComposer || touchOnly || narrow);

  const { pickingHere, longPasteHere, pasteUndoHere, noteComposerInput, keepLongPasteAsText, attachLongPaste, undoLongPaste, openAttachmentPicker, dispatchDropZone, dropZoneRef, handleThreadCanvasDrop, dropOverlayState, attachmentCostHint, attachmentScope, chipsHere, handleScreenshotChip, handleNativeComposerMenu, handleNativeAttachFiles, handleNativeAttachUnavailable, enqueuePickedFiles, handleReselectFile } = useAttachmentComposer({ attachmentsEnabled, stripHere, alwaysEdit, activeThread, selectedAgent, activeAccountModel, pictureSecretApprovals, approvedHeavyKeyRef, attachmentStripKey, selectedPersona, activeWorkspaceId, setAttachmentPreview, setAttachmentPreviewLoading, activeThreadId, openThreadWorkspaceId, draftsByThreadRef, draftKey, attachmentPreview, tidyRunning, prompt, pendingCaretRef, setPrompt, markComposerTyping, nativeComposer, touchOnly, composerRef, agentDisplayName, attachmentUploadManagerRef, attachmentStripsRef, setAttachmentStripsByKey, scheduleAttachmentDraftSyncRef, showToast, isMobileUploadRef, setMobileUploadPrompt, requestReselectRef, reselectItemIdRef, reselectInputRef, photosInputRef, cameraInputRef, filesInputRef, attachmentDraftTargetRef, attachmentPromptKeyRef, draftOriginRef, setPromptForKey, setMissingBytesKey, scheduleAttachmentDraftSync, handleStartTidy, handleCompactSession, setCommandOpen, handleSelectAgent, handleToggleMode, accountsState, viewMode });
  const composerPlaceholderText = phoneBar ? (homeB ? "Ask anything" : "Reply") : homeB ? HOME_PLACEHOLDER : composerPlaceholder({
    job: activeThread?.autoRunId ? (activeAutoRun?.page?.input.placeholder ?? "Ask or change something…") : null,
    busy,
    persona: isPersonaSelection(selectedAgent),
    agentName: agentDisplayName,
    editMode: isEditMode,
    workspaceName: activeWorkspace.name,
    touch: nativeComposer || touchOnly || narrow,
    // The calm bar is one row: short hints. Its Stop button names the keys.
    calm: calmThread
  });



  const deepLinkAtRef = useRef<number | null>(null);
  /** The palette's "Weekly brain digest" bumps this, so Home shows the digest on any day. */
  const [digestRequest, setDigestRequest] = useState(0);
  // A thread opened from Projects may belong to a different project than the draft underneath.
  const homeDestination = useRef<string | null>(null);
  useEffect(() => {
    if (phone && homeB && !booting) homeDestination.current = activeWorkspaceId;
  }, [phone, homeB, booting, activeWorkspaceId]);
  const returnToDraft = useCallback((opts?: { instant?: boolean }) => {
    const apply = () => {
      setMobileInspectorOpen(false);
      const destination = workspaces.find(w => w.id === homeDestination.current);
      openNewDraft(destination?.id ?? activeWorkspaceIdRef.current, !opts?.instant);
    };
    if (navRef.current.active && !opts?.instant) navRef.current.transition(apply);
    else apply();
  }, [openNewDraft, workspaces]);

  // The iPhone app's bar (ADR 0073 NavA, F09, F10): Home, Thread and Projects. The page keeps
  // the state; the app slides between pictures of the screens. Projects lies over the thread
  // or the Home draft it was opened from, so both are still there when it closes.
  const navActive = phone && phoneDevice;
  const projectsShown = navActive && Boolean(workspaceRoute) && workspaceRoute?.view !== "inbox" && workspaceRoute?.view !== "tools";
  const navDestination = phoneDestination({ threadId: activeThreadId, projects: projectsShown });
  const modalOpen = useBodyModal(navActive);
  // On a cold ten-minute return Home, keep the Thread tab aimed at the exact saved
  // conversation even if a different thread was more recently updated.
  const [resumeTarget] = useState(() => phone && reopenHome ? getSavedLastThreadId() : null);
  const lastPhoneThread = useRef<string | null>(resumeTarget);
  if (activeThreadId) lastPhoneThread.current = activeThreadId;
  // With no thread opened yet, the Thread tab opens the most recent conversation.
  const threadTabTarget = useMemo(() => {
    const live = visibleThreads.filter((t) => !t.archivedAt);
    const remembered = live.find((t) => t.id === lastPhoneThread.current);
    if (remembered) return remembered;
    return live.reduce<ThreadRecord | null>((best, t) => (!best || t.updatedAt > best.updatedAt ? t : best), null);
  }, [visibleThreads, activeThreadId]);
  const openPhoneProjects = useCallback((route?: MacRoute) => {
    navRef.current.transition(() => {
      setMobileNavOpen(false);
      setWorkspaceRoute(route ?? projectsReturnRef.current ?? { view: "projects" });
    });
  }, []);
  const phoneBack = useCallback(() => {
    if (navSourceRef.current === "projects") openPhoneProjects();
    else returnToDraft();
  }, [openPhoneProjects, returnToDraft]);
  const onNavGo = (to: NavGo) => {
    const from = navRef.current.destination;
    if (to === "file") return stage.close("escape");
    if (to === "back") {
      if (from === "thread") phoneBack();
      return;
    }
    if (to === from) {
      // The tab of the screen you are on: Projects goes back to its list.
      if (to === "projects") setWorkspaceRoute({ view: "projects" });
      return;
    }
    if (to === "projects") return openPhoneProjects();
    // Leaving Projects by its tab: the same page comes back next time.
    if (from === "projects") projectsReturnRef.current = workspaceRouteRef.current;
    if (to === "home") {
      if (activeThreadIdRef.current) return returnToDraft();
      return setWorkspaceRoute(null);
    }
    if (from === "projects" && activeThreadIdRef.current) return setWorkspaceRoute(null);
    if (threadTabTarget) void handleSelectThread(threadTabTarget);
  };
  const nav = useNativeNav(
    navActive
      ? {
          destination: navDestination,
          thread: Boolean(activeThreadId || threadTabTarget),
          back: navSource,
          bar: !booting && !jobPage && !mobileNavOpen && !commandOpen && !autoRunSheetOpen && !modalOpen,
          file: Boolean(stage.file)
        }
      : null,
    onNavGo
  );
  navRef.current = { active: navActive && nav.available, destination: navDestination, transition: nav.transition };
  useNativeThreadBack(
    phone && !navActive && !booting && !jobPage && !workspaceRoute && !phoneCovered
      ? activeThreadId : null,
    returnToDraft
  );
  const goHome = useCallback(() => {
    if (workspaceHome) {
      setMobileNavOpen(false);
      setWorkspaceRoute({view:"inbox"});
      return;
    }
    saveCurrentScrollState();
    saveLastThreadId(null);
    viewModeRef.current = "hub";
    setViewMode("hub");
    setMobileNavOpen(false);
    void fetchWorkspaces(false)
      .then(({ workspaces: wsList }) => {
        if (viewModeRef.current === "hub") setWorkspaces(wsList);
      })
      .catch(() => undefined);
  }, [workspaceHome, saveCurrentScrollState]);

  // The Brainstorm chip (ADR 0042): a walk gets the End-of-Walk Say-Back; a wrong guess is one tap.
  const toggleBrainstorm = async () => {
    const thread = activeThread;
    if (!thread || thread.autoRunId) return;
    const kind = thread.threadKind === "brainstorm" ? "execution" : "brainstorm";
    try {
      const updated = await updateThread(thread.id, { kind });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not change the thread", "error");
    }
  };

  // `had_preference_correction` (ADR 0042 decision 14): one tap when Luka had to explain a
  // preference the brain should have known. The Sunday CUSUM reads it.
  const toggleReExplained = async () => {
    const thread = activeThread;
    if (!thread || thread.autoRunId) return;
    const preferenceCorrection = !thread.preferenceCorrectionAt;
    try {
      const updated = await updateThread(thread.id, { preferenceCorrection });
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      showToast(preferenceCorrection ? "Marked: you re-explained yourself here" : "Unmarked", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not change the thread", "error");
    }
  };

  // ⌘N (ADR 0048 B5: "Start one with ⌘N"): in the open project, else the first repo.
  const newThreadHere = () => {
    const wsId =
      viewMode === "thread" ? activeWorkspaceId : (workspaces.find((w) => w.kind === "repo")?.id ?? activeWorkspaceId);
    if (wsId) void handleNewThread(wsId);
  };

  // Every command once: the palette, the shortcuts and the Mac menu bar (ADR 0048 F1).
  const commands = useAppCommands(
    {
      workspaces,
      personas,
      chains: CHAIN_PRESETS,
      theme,
      calmUi,
      calmSwitchable,
      soundEnabled,
      pendingReviewCount: viewMode === "hub" ? pendingReviewItems.length : reviewItems.length,
      inspectorOpen: inspectorLayoutMode === "sheet" ? mobileInspectorOpen : inspector.open && !stage.file,
      sidebarCollapsed: narrow ? !mobileNavOpen : sidebarCollapsed,
      inThread: viewMode === "thread",
      hasThread: Boolean(activeThread && viewMode === "thread"),
      hasDraftText: Boolean(prompt.trim()),
      brainstorm: viewMode === "thread" && activeThread?.threadKind === "brainstorm",
      reExplained: viewMode === "thread" && Boolean(activeThread?.preferenceCorrectionAt),
      activeWorkspaceId,
      touch: touchOnly,
      mascotLab: mascotLabAllowed,
      usage: showAccountControls || phone,
      macInbox: workspaceHome,
      draftMovable: calmUi && viewMode === "thread" && !activeThreadId
    },
    {
      openPalette: () => setCommandOpen((v) => !v),
      openTool: key => {
        if (key === "brief") openMorningBrief();
        else setWorkspaceRoute({ view: phone ? "tools" : "inbox", key });
      },
      openSettings: () => {
        if (phone && hasNativeSettingsBridge()) void openNativeSettings(window);
        else openInspector("health");
      },
      tidyPrompt: handleStartTidy,
      openChain: (id) => {
        setCommandChain(id);
        setCommandOpen(true);
      },
      goHome,
      newThread: newThreadHere,
      nextNeedsYou: openNextNeedsYou,
      selectWorkspace: (wsId) => void handleOpenWorkspace(wsId),
      selectAgent: (agentId, personaId) => void handleSelectAgent(agentId, personaId),
      capture: (kind) => {
        setCaptureDraft({ kind });
        setCaptureModalOpen(true);
      },
      distillReview: () => {
        if (viewMode === "hub" && pendingReviewItems.length > 0) {
          const first = pendingReviewItems[0]!;
          const sameWs = pendingReviewItems.filter((i) => i.workspaceId === first.workspaceId);
          const singleThread =
            first.threadId && sameWs.every((i) => i.threadId === first.threadId) ? first.threadId : null;
          void openReviewForScope({ workspaceId: first.workspaceId, threadId: singleThread });
          return;
        }
        setReviewSheetTarget(null);
        setDistillSheetOpen(true);
      },
      newDecision: () => {
        setDecisionModalTopic(null);
        setDecisionModalOpen(true);
      },
      toggleBrainstorm: () => void toggleBrainstorm(),
      toggleReExplained: () => void toggleReExplained(),
      syncBrain: () => void handleSyncBrain("sync", false),
      openBrainDigest: () => {
        if(workspaceHome) return setWorkspaceRoute({view:"inbox",key:"digest"});
        goHome();
        setDigestRequest((n) => n + 1);
      },
      copyGrokSafePack: () => void handleCopyGrokSafePack(),
      openInspector: (view) => (view === "changes" ? openChanges(null) : openInspector(view)),
      toggleInspector: toggleInspectorCommand,
      // Below 900 px the sidebar is the drawer.
      toggleSidebar: () => (narrow ? setMobileNavOpen((v) => !v) : handleToggleSidebarRail()),
      cycleDensity: () => setDensity(nextDensity(density)),
      toggleTheme,
      toggleCalmUi,
      toggleSound,
      openMascotLab: () => setMascotLabOpen(true),
      openUsage: () => phone && !usageAvailable ? setWorkspaceRoute({ view: "tools", key: "usage" }) : setUsageOpenSignal((n) => n + 1),
      openAutoRuns: () => setAutoRunSheetOpen(true),
      logFriction: () => openAutoRunInput(),
      markAnnoyingEffect: () => showToast(markLastFlourish()),
      handOffLatest: () => window.dispatchEvent(new Event(REPLY_HANDOFF_EVENT)),
      moveDraft: (wsId) => moveDraftHere(wsId)
    }
  );

  const [openingLink, setOpeningLink] = useState<number | null>(null);
  useEffect(() => {
    const win = window as Window & { __lukaDeepLink?: (rawUrl: string) => void };
    win.__lukaDeepLink = (rawUrl: string) => {
      const ticket=++linkRequest.current;
      deepLinkAtRef.current = Date.now();
      try {
        const parsed = new URL(rawUrl);
        const route = [parsed.host, parsed.pathname.replace(/^\/+/, "")].filter(Boolean).join("/");
        if (route === "auto-runs" || route === "autoruns") {
          setAutoRunSheetOpen(true);
        } else if (route === "home" || route === "") {
          if (phone) returnToDraft(); else goHome();
        } else if (route.startsWith("project/")) {
          if(workspaceHome) return setWorkspaceRoute({view:"company",id:decodeURIComponent(route.slice("project/".length))});
          requestProjectFocus(decodeURIComponent(route.slice("project/".length)));
          goHome();
        } else if (route.startsWith("brief/")) {
          const date = route.slice("brief/".length);
          if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            setOpenedBriefDate(date);
            if(workspaceHome) setWorkspaceRoute({view:"inbox",key:"brief"}); else goHome();
          }
        } else if (route.startsWith("workspace/")) {
          const wsId = decodeURIComponent(route.slice("workspace/".length));
          if (wsId) void handleOpenWorkspace(wsId);
        } else if (route.startsWith("thread/")) {
          if (phone) {
            setWorkspaceRoute(null);
            setMobileInspectorOpen(false);
            setMobileNavOpen(false);
          }
          const tid = decodeURIComponent(route.slice("thread/".length));
          const found = threadsRef.current.find((t) => t.id === tid);
          if(workspaceHome && found?.archivedAt) return setError("That thread is archived. Restore it from the sidebar.");
          if (phone && tid) setOpeningLink(ticket);
          const settled = () => { if (phone) setOpeningLink((id) => id === ticket ? null : id); };
          if (found) {
            void selectThreadRef.current(found).finally(settled);
          } else if (tid) {
            void fetchThread(tid)
              .then((res) => {
                if (ticket!==linkRequest.current) return;
                if (res?.thread && !(workspaceHome && res.thread.archivedAt)) return selectThreadRef.current(res.thread);
                else if(workspaceHome) setError("That thread is unavailable.");
              })
              .catch(() => { if(workspaceHome && ticket===linkRequest.current) setError("That thread is unavailable. Choose another thread."); })
              .finally(settled);
          }
        }
      } catch {
        // Ignore malformed deep links cleanly.
      }
    };
    return () => {
      delete win.__lukaDeepLink;
    };
  }, [goHome, handleOpenWorkspace, workspaceHome, phone, returnToDraft]);

  // Workspace refreshes must not erase the timestamp or reset the pending return decision.
  const onPhoneReturn = useRef(returnToDraft);
  onPhoneReturn.current = returnToDraft;
  usePhoneReveal(!booting && openingLink === null && threadLoad?.status !== "loading", phone, deepLinkAtRef, onPhoneReturn);
  // iPhone app (ADR 0048 F5): note when the app is left; back after more than ten minutes, show Home.
  useEffect(() => {
    if (!isIphoneApp()) return;
    writeLeftAt(null);
    let pendingReturn: number | undefined;
    const left = () => {
      window.clearTimeout(pendingReturn);
      writeLeftAt(Date.now());
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") return left();
      const leftAt = readLeftAt();
      writeLeftAt(null);
      // A capable shell keeps its cover until usePhoneReveal commits the destination.
      if (phone && (window as Window & { __lukaReveal?: unknown }).__lukaReveal) return;
      const returned = Date.now();
      const ticket = linkRequest.current;
      // A notification's link may land just after: give it a moment before deciding.
      pendingReturn = window.setTimeout(() => {
        if (phone) {
          if (leftAt !== null && ticket === linkRequest.current && !document.hidden &&
              reopensOnHome(leftAt, returned, reopenLimitMs(), deepLinkAtRef.current, true)) onPhoneReturn.current({ instant: true });
        } else if (viewModeRef.current === "thread" && reopensOnHome(leftAt, Date.now(), reopenLimitMs(), deepLinkAtRef.current)) goHome();
      }, 250);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", left);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(pendingReturn);
      window.removeEventListener("pagehide", left);
    };
  }, [goHome, phone]);

  function jumpToQuestion(focus = false) {
    mountHistory.current?.();
    const cards = mainScrollRef.current?.querySelectorAll<HTMLElement>('[data-question-card="true"]');
    const latest = cards?.[cards.length - 1];
    if (!latest) return;
    navigateToHistory(latest, "center");
    if (focus) latest.focus({ preventScroll: true });
  }

  // Calm bar (ADR 0066 decision 1): Context shows from 70%, Tidy up from 40 characters or a
  // second line. Below that they are rows of the + menu, with Copy draft.
  const composerText = calmThread ? CALM_COMPOSER_TEXT : COMPOSER_TEXT;
  const calmContextShown = showCalmContext(contextFraction);
  const calmTidyShown = showCalmTidy(prompt, Boolean(tidyHere));
  const composerPlusButton = () => document.querySelector<HTMLElement>("[data-attachment-plus-trigger]");
  const homeTools: Array<[string, MacRoute]> = [
    ["Projects", {view:"projects"}], ["Start a project", {view:"start"}], ["Register repository", {view:"register"}],
    ["Inspect Global Brain", {view:"brain"}], ["Pull Global Brain", {view:"pull"}],
    ["Sync Global Brain", {view:"sync"}], ["Push Global Brain", {view:"push"}]
  ];
  const calmPlusRows: PlusMenuRow[] = [
    ...(homeB ? homeTools.map(([label,route]) => ({id: route.view, label, icon:null, run: () => setWorkspaceRoute(route)})) : []),
    ...(homeB ? [
      {id:"inspector",label:desktopInspectorOpen?"Hide inspector":"Show inspector",icon:null,run:()=>toggleInspectorCommand("pointer")},
      {id:"sound",label:soundEnabled?"Turn sound off":"Turn sound on",icon:null,run:toggleSound},
      ...(autoRunState?.glance ? [{id:"friction",label:"This got in my way",icon:null,run:()=>openAutoRunInput()}] : []),
      ...(showChangesBadge || aheadCommits>0 ? [{id:"changes",label:"Review changes",icon:null,run:()=>openChanges(null)}] : [])
    ]:[]),
    {
      id: "tidy",
      label: "Tidy up",
      shortcut: tidyShortcutLabel(),
      icon: <Sparkles aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />,
      disabled: !prompt.trim() || tidyRunning,
      run: handleStartTidy
    },
    {
      id: "copy-draft",
      label: "Copy draft",
      icon: <Copy aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />,
      disabled: !prompt.trim(),
      run: () => void copyToClipboard(prompt).then((ok) => showToast(ok ? "Draft copied" : "Could not copy the draft"))
    },
    {
      id: "context",
      label: "Session context",
      value: activeThread && messages.length > 0 && contextFraction >= 0.01 ? `${Math.round(Math.min(1, contextFraction) * 100)}%` : undefined,
      icon: <Minimize2 aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />,
      run: () => setCalmContextOpen(true)
    }
  ];

  /**
   * Home B's story actions (Calm slice 10e), each to the owner that already does it: the hub's
   * one-tap answer and retry (slice 10c), the brief's Later and opening (slice 10d), the thread,
   * the auto-run sheet, usage and the Inbox. Nothing here sends the draft or touches it.
   */
  const dismissFailure = (threadId: string) => {
    setThreadStatuses((prev) => {
      const current = prev.get(threadId);
      if (!current || !failureHeld(current)) return prev;
      const next = new Map(prev);
      // A retry that is running goes on, failure-free; a failed thread goes quiet.
      if (current.status === "error") next.delete(threadId);
      else next.set(threadId, { ...current, failed: null });
      return next;
    });
    void postThreadStatus(threadId, "dismissed").catch(() => undefined);
  };
  const runHomeStory = (command: HomeStoryCommand) => {
    const openThread = (threadId: string) => {
      const thread = threads.find((t) => t.id === threadId);
      if (thread) void handleSelectThread(thread);
      else goHome();
    };
    const inline = homeProjection?.inline;
    // The story's button goes away with its story: the words keep the focus, never the page.
    const backToWords = () => requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
    switch (command.type) {
      case "answer":
        if (inline?.kind === "answer") homeCommands.run({ kind: "answer", offer: inline.offer, optionId: command.optionId });
        return backToWords();
      case "retry":
        if (inline?.kind === "retry") homeCommands.run({ kind: "retry", offer: inline.offer });
        return backToWords();
      case "context":
      case "open-thread":
      case "inspect":
        return openThread(command.threadId);
      case "auto-runs":
        return setAutoRunSheetOpen(true);
      case "review-plan":
        // Opening is not a verdict: the full brief, with Approve, Edit and Reject, is in Inbox.
        morning.open(command.date);
        setOpenedBriefDate(command.date);
        return setWorkspaceRoute({view:"inbox",key:"brief"});
      case "later":
        morning.later();
        return backToWords();
      case "dismiss":
        // Only an explicit dismissal settles a failure (ADR 0075 F14).
        dismissFailure(command.threadId);
        return backToWords();
      case "usage":
        if (usageAvailable) return setUsageOpenSignal((n) => n + 1);
        return setWorkspaceRoute({view:"inbox",key:"usage"});
      case "inbox":
        return goHome();
    }
  };

  // The + and the engine chip, placed by each layout: the calm bar puts + before the draft and
  // the engine pill among the right-hand controls (ADR 0066 slice 05). On Home B the + carries
  // the draft's project and the engine pill sits beside it (ADR 0067, slice 10e).
  const renderComposerPlus = (destination = false) =>
    attachmentsEnabled || calmThread || phoneBar || (phone && homeB) ? (
                      <AttachmentPlusMenu
                        attach={!destination && attachmentsEnabled}
                        destinationOnly={destination}
                        extra={destination ? undefined : phoneBar ? [
                          { id: "newline", label: "New line", icon: null, run: () => {
                            const field = composerRef.current;
                            if (!field || tidyRunning) return;
                            field.setRangeText("\n", field.selectionStart, field.selectionEnd, "end");
                            handlePromptChange(field.value);
                            field.focus();
                          } },
                          ...calmPlusRows.filter(row => ["tidy", "copy-draft", "context"].includes(row.id)),
                          ...runningComposerActions(composerRunning, Boolean(activeRunId) && !stopping, Boolean(prompt.trim()) || hasSendable)
                            .map(row => ({ id: row.id, label: row.title, icon: null, disabled: row.disabled, run: () => {
                              if (row.id === "stop") stopGeneration(activeThreadId);
                              else void handleSend(undefined, { steer: true });
                            } }))
                        ] : calmThread ? calmPlusRows : undefined}
                        project={
                          homeB && (!phoneBar || destination)
                            ? {
                                name: activeWorkspace.name,
                                destinations: workspaces.map((w) => ({ id: w.id, name: w.name, current: w.id === activeWorkspaceId })),
                                onBrowse: (id) => phoneBar ? openPhoneProjects({ view: "project", id }) : setWorkspaceRoute({view:"project",id}),
                                onMove: moveDraftHere
                              }
                            : undefined
                        }
                        touch={Boolean(touchOnly || narrow)}
                        onPickPhotos={() => openAttachmentPicker("photos")}
                        onPickCamera={() => openAttachmentPicker("camera")}
                        onPickFiles={() => openAttachmentPicker("files")}
                        onOpenCommands={() => setCommandOpen(true)}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCommandOpen(true)}
                        aria-label="Actions and review chains"
                        title="Actions and review chains (⌘K)"
                        className="btn-icon btn-icon-sm !h-8 !w-8 shrink-0"
                      >
                        <Plus className="h-[18px] w-[18px]" />
                      </button>
                    );
  const renderAgentBar = () => (
    <AgentStatusBar
                      scope={draftKey}
                      onPickPair={accountsState.savePair}
                      accountBusy={accountsState.accountBusy !== null}
                      onPreview={markPairPreview}
                      coldHint={busy ? undefined : sendHints.cold?.text}
                      combined={calmThread || phoneBar}
                      phone={phoneBar}
                      usageNotice={phoneBar ? phoneUsage : null}
                      selectedAgent={selectedAgent}
                      selectedPersona={selectedPersona}
                      personas={personas}
                      personaEngine={
                        activeThread ? (activeThread.personaEngine ?? null) : draftPersonaEngine
                      }
                      onPickPersonaEngine={(engine) => void handlePickPersonaEngine(engine)}
                      agents={telemetry?.agents ?? []}
                      contextBudget={telemetry?.contextBudget ?? null}
                      tools={telemetry?.tools ?? null}
                      mode={alwaysEdit ? "edit" : (activeThread?.mode ?? "ask")}
                      alwaysEdit={alwaysEdit}
                      workspaceKind={activeWorkspace.kind}
                      worktreeBranch={activeThread?.worktreeBranch ?? gitStatus?.worktreeBranch ?? null}
                      pendingGrokCount={pendingGrokRequests.length}
                      hasLastAssistantMessage={lastAssistantAvailable}
                      hasAttachments={attachmentsEnabled && hasFiles}
                      onSelectAgent={(id) => void handleSelectAgent(id)}
                      onSelectPersona={(pid) => setSelectedPersona(pid)}
                      onToggleMode={(m) => void handleToggleMode(m)}
                      onQuickHandoff={(to) => void handleQuickHandoff(to)}
                      onOpenWorktreeDiff={() => openChanges(null)}
                      accounts={accountsState.accounts ?? []}
                      compactLabel={showAccountControls ? compactSelectionLabel(accountsState, selectedAgent) : null}
                      onPickModel={(agent, model) => void accountsState.select(agent, { model })}
                      onPickEffort={(agent, effort) => void accountsState.select(agent, { effort })}
                      modelHint={busy ? null : sendHints.modelChange}
                      pickers={
                        showAccountControls ? (
                          <>
                            <ModelPicker state={accountsState} selectedAgent={selectedAgent} hint={busy ? null : sendHints.modelChange} />
                            <ThinkingPicker state={accountsState} selectedAgent={selectedAgent} />
                          </>
                        ) : null
                      }
                    />
  );

  const recapControl = activeThread?.threadKind === "brainstorm" && !awaitingHistory && messages.length > 0 && (
    <SayBackCard key={activeThread.id} header={calmThread} threadId={activeThread.id}
      lastMessageId={messages.at(-1)?.id ?? null} busy={busy} onNotBrainstorm={() => void toggleBrainstorm()} />
  );

  const streamingMsg = viewMode === "thread" && streamingMessageId
    ? messages.find(m => m.id === streamingMessageId) : null;

  // F64: while words, a send or a run are in view, a silent hub is checked after a few seconds.
  // Needed: typing asks the hub nothing, and the page's own polls alone found a frozen Mac only
  // after about 16 s. It asks only after 5 s with no answer to anything (15 s on Low Power).
  const reachWatched = viewMode === "thread" && Boolean(prompt.trim() || (activeThreadId && runsByThread[activeThreadId]));
  useEffect(() => {
    setReachWatch(reachWatched);
  }, [reachWatched]);
  useEffect(() => () => setReachWatch(false), []);
  // Back from a loss: read the threads and the open thread before any send is offered again.
  // A run that went on meanwhile is attached by its read (replay only, nothing is sent).
  useEffect(() => {
    if (reach.kind !== "back") return;
    let live = true;
    // Any answer counts, a 404 for a thread deleted meanwhile included; only no answer waits.
    void (async () => {
      for (let attempt = 1; live; attempt += 1) {
        const threadId = activeThreadIdRef.current;
        const verdict = await reconcileReads([
          (signal) => fetchThreads(undefined, { signal }).then((list) => { if (live) setThreads(list); }),
          ...(threadId ? [(signal: AbortSignal) => loadThreadMessages(threadId, { signal })] : [])
        ], attempt);
        if (!live) return;
        if (verdict === "reconciled") {
          markReconciled();
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, Math.min(2_000 * attempt, 10_000)));
      }
    })();
    return () => { live = false; };
  }, [reach.kind, loadThreadMessages]);
  // Keep the legacy start until prose arrives. The same portal then serves both shells.
  // The phone's thread keeps the slot after the run too: Done, Needs you and Failed are the same
  // one status as on the Mac, said once (session 12). Home keeps its own running line.
  const replySlot = !jobPage && !blockedClaude && (calmThread || (phoneBar && viewMode === "thread" && Boolean(activeThreadId)) ||
    Boolean(streamingMsg && (phoneBar || streamingMsg.content)));
  // The phone tray (iPhone audit F57 B): with files on the native bar, the hand-off brief and the
  // files' cost fold into the tray's one status line; their detail opens from it.
  const trayTiles = nativeComposer && !barAnswer && stripHere ? stripHere.tiles : [];
  const trayFolds = trayTiles.length > 0;
  const trayHandoff = trayFolds && handoffStripShown && Boolean(activeThreadId) && isAccountAgent(selectedAgent);
  const viewerPreviewForEngine =
    attachmentPreview &&
    (!["claude", "codex", "antigravity", "grok"].includes(selectedAgent) || attachmentPreview.engine === selectedAgent)
      ? attachmentPreview
      : null;
  const filesBlockedByEngine = Boolean(
    attachmentsEnabled && hasFiles && (selectedAgent === "grok" || viewerPreviewForEngine?.supported === false)
  );
  const attachmentSwitchTarget = readyAlternatives("grok", capabilityOf)[0] ?? "claude";
  const attachmentSwitchLabel = getAgentVisual(attachmentSwitchTarget).shortName;
  const effectiveAttachmentHint = filesBlockedByEngine
    ? unsupportedEngineHint(agentDisplayName, viewerPreviewForEngine?.unsupportedReason)
    : attachmentCostHint;
  const trayCost = trayFolds && effectiveAttachmentHint && effectiveAttachmentHint.kind !== "unsupported" ? effectiveAttachmentHint : null;
  const trayBlockingTile = trayTiles.find((t) => ["blocked", "quarantined", "needs_reselect", "error"].includes(t.item.state));
  const trayStatus = nativeComposer && !barAnswer ? pickComposerStatus({
    blocking: blockingTileLine(trayTiles.map((t) => t.item.state)),
    longPaste: longPasteHere,
    picking: pickingHere,
    upload: trayFolds ? {
      done: trayTiles.filter((t) => t.item.state === "ready" || t.item.state === "redacted").length,
      total: trayTiles.filter((t) => t.isPlaceholder || ["uploading", "paused", "ready", "redacted"].includes(t.item.state)).length
    } : null,
    handoff: trayHandoff ? { engine: agentDisplayName } : null,
    cost: trayCost
  }) : null;
  const trayStatusLine = nativeComposer && !barAnswer && (trayStatus || pasteUndoHere) ? (
    <TrayStatusLine
      status={trayStatus}
      undoPaste={Boolean(pasteUndoHere)}
      handoffOpen={trayHandoffOpen}
      onAttachPaste={attachLongPaste}
      onKeepPaste={keepLongPasteAsText}
      onUndoPaste={() => undoLongPaste(attachmentStripHandlers.onRemove, attachmentStripHandlers.onDismissUndo)}
      onToggleHandoff={() => setTrayHandoffOpen((open) => !open)}
      onReview={(trayBlockingTile ?? trayTiles[0]) ? () => attachmentStripHandlers.onOpenViewer((trayBlockingTile ?? trayTiles[0])!.item.clientItemId) : undefined}
    />
  ) : null;

  const renderLivingBuddy = () => {
    const lastAssistant =
      viewMode === "thread"
        ? ([...messages].reverse().find((m) => m.role === "assistant") ?? null)
        : null;
    const contextMsg = streamingMsg ?? lastAssistant;
    const pendingQuestionsCount = streamingMsg || viewMode !== "thread" ? 0 : pendingQuestionCount(messages);
    // S02: a plan waiting for approval is Needs you here too, as on Home and in the sidebar.
    const planWaiting = !streamingMsg && viewMode === "thread" && decisionWait(messages)?.kind === "plan";
    const isPendingGrok =
      !streamingMsg &&
      pendingGrokRequests.some((r) => r.threadId === activeThreadId && r.status === "pending");
    const isRecentlyFinished =
      viewMode === "thread" &&
      !streamingMsg &&
      Boolean(activeThreadId && recentlyFinishedThreadId === activeThreadId) &&
      !error;
    const canOfferDistill =
      isRecentlyFinished &&
      pendingQuestionsCount === 0 &&
      !planWaiting &&
      !isPendingGrok &&
      shouldOfferDistill({
        threadId: activeThreadId,
        messageCount: messages.length,
        hasAssistantMessage: Boolean(lastAssistant && !lastAssistant.metadata?.error),
        isRunning: Boolean(streamingMsg),
        lastDistilledMessageCount: distillOfferState.distilledAtCount,
        dismissedMessageCount: distillOfferState.dismissedAtCount
      });

    const activity = Array.isArray(contextMsg?.metadata?.activity) ? contextMsg.metadata.activity : [];
    const hasRunError = Boolean(error || (!streamingMsg && (lastAssistant?.metadata?.error || heldFailure)));
    const errorRecoverable =
      !error && typeof lastAssistant?.metadata?.error === "string"
        ? isRecoverableRunError(lastAssistant.metadata.error, { agent: lastAssistant.agent, interrupted: Boolean(lastAssistant.metadata.interrupted) })
        : false;
    const wrapUpOffer = canOfferDistill ? "Done! Save what we learned?" : null;

    // Calm UI: the thread's one status, on the bar's edge (ADR 0066 decisions 2 and 17).
    let calmSlot: ReactNode = null;
    let calmActive = false;
    let returned: ComponentProps<typeof LivingBuddy>["returned"] = null;
    if (replySlot) {
      const liveRun = activeThreadId ? runsByThread[activeThreadId] : undefined;
      const lastStep = streamingMsg ? [...activity].reverse().find((item) => item.kind === "tool") : undefined;
      const hubLine = reachLine(reach, {
        host: phone || isIphoneApp() ? "Mac" : "Hub",
        unconfirmedSend: Boolean(liveRun && !liveRun.runId),
        running: streamingMsg ? { lastStep: lastStep ? stepPhrase(lastStep) : null } : null,
        draft: Boolean(prompt.trim())
      });
      const own = calmStatus({
        hub: hubLine,
        streaming: Boolean(streamingMsg),
        activity,
        hasError: hasRunError,
        errorRecoverable,
        pendingQuestions: pendingQuestionsCount,
        question: pendingQuestionsCount > 0 ? pendingBatch(messages)?.metadata?.questions?.[0]?.question : null,
        planWaiting,
        planHeld: planWaiting && kickoffHold ? engineName(kickoffHold.agent) : null,
        isPendingGrok,
        recentlyFinished: isRecentlyFinished,
        changedFiles: contextMsg?.metadata?.changedFiles?.length ?? 0,
        offer: wrapUpOffer
      });
      // A lost hub's line stands alone: what ended elsewhere was read before it went.
      const { status, open, announce } = hubLine ? { status: own, open: null, announce: "" } : composeReturn(own, returnResult?.items ?? [], {
        threadId: activeThreadId,
        changedFiles: contextMsg?.metadata?.changedFiles?.length ?? 0,
        titleOf: (id) => visibleThreads.find((t) => t.id === id)?.title ?? null
      });
      const openReturned = () => {
        const thread = visibleThreads.find((t) => t.id === open);
        if (thread) void handleSelectThread(thread);
      };
      if (returnResult && (status.kind === "done" || status.kind === "failed" || status.kind === "needs-you")) {
        returned = { id: returnResult.id, kind: status.kind, animates: returnAnimates(returnResult, status.kind) };
      }
      calmActive = status.kind !== "idle";
      const away = !isNearBottom && (status.kind === "done" || status.kind === "failed");
      const action = open && status.kind !== "working"
        ? openReturned
        : away
          ? jumpToLatest
          : status.kind === "needs-you" && (pendingQuestionsCount > 0 || planWaiting)
            ? () => jumpToQuestion(true)
            : status.kind === "done" && wrapUpOffer
              ? () => void handleSaveWhatWeLearned()
              : null;
      const sentAt = streamingMsg ? Date.parse(streamingMsg.createdAt) : Number.NaN;
      calmSlot = <CalmStatus status={status} onHosts={setCalmHosts} action={action} down={away && !open}
        onExtra={open ? openReturned : null} returned={returnResult ? { id: returnResult.id, announce } : null}
        quietUntil={Number.isFinite(sentAt) ? sentAt + WAIT_CALM_QUIET_MS : null}
        retry={status.kind === "unreachable" && reach.kind === "lost" ? { run: () => void checkHub(), checking: reach.checking } : null} />;
      // Home B: the slot says Home's story, not the empty draft's (slice 10e).
      if (story) {
        calmSlot = <HomeSlotLine story={story} onCommand={runHomeStory} />;
        // Home has no current run. Its story opens the owning thread or Inbox.
        // The thread-only What's happening card would describe the empty draft.
        calmActive = false;
        returned = null;
      }
    }

    return (
      <LivingBuddy
        calm={calmThread}
        phoneEdge={phoneBar}
        calmSlot={calmSlot}
        homeLine={!calmThread && replySlot ? calmSlot : phoneHomeParts?.running ? (
          <RunningLine line={phoneHomeParts.running} onOpen={() => {
            const t = visibleThreads.find((x) => x.id === phoneHomeParts.running!.threadId);
            if (t) void handleSelectThread(t);
          }} />
        ) : null}
        pose={story ? HOME_POSE[story.pose] : undefined}
        calmActive={calmActive}
        returned={returned}
        streaming={Boolean(streamingMsg)}
        activity={activity}
        partialText={contextMsg?.content}
        startedAt={streamingMsg?.createdAt ?? contextMsg?.createdAt}
        hasError={hasRunError}
        errorRecoverable={errorRecoverable}
        recentlyFinished={isRecentlyFinished}
        isPendingGrok={isPendingGrok}
        pendingQuestionsCount={pendingQuestionsCount}
        planWaiting={planWaiting}
        isNearBottom={isNearBottom}
        threadId={activeThreadId}
        workspaceId={activeWorkspaceId}
        agent={contextMsg?.agent ?? selectedAgent}
        model={contextMsg?.metadata?.model ?? contextMsg?.metadata?.contextUsage?.model}
        effort={contextMsg?.metadata?.effort}
        runId={streamingMsg ? activeRunId : null}
        narrations={contextMsg?.metadata?.narrations}
        changedFiles={contextMsg?.metadata?.changedFiles}
        todos={contextMsg?.metadata?.todos}
        gitFiles={liveFiles}
        wrapUpOfferText={wrapUpOffer}
        onAcceptWrapUpOffer={() => void handleSaveWhatWeLearned()}
        onJumpToBottom={jumpToLatest}
        onJumpToQuestions={() => jumpToQuestion()}
        composerTyping={composerTyping}
        onOpenFileDiff={(filePath) => openTurnChanges(filePath, streamingMsg ? undefined : contextMsg?.metadata?.review?.runId ?? null)}
        onOpenMascotLab={mascotLabAllowed ? openMascotLab : undefined}
      />
    );
  };

  /** A tap on phone Home's direct action: the exact object, never a relay page (ADR 0075 F23). */
  const openHomeItem = (item: AttentionItem) => {
    const route = item.route;
    if (route.to === "brief") {
      if (route.date) {
        morning.open(route.date);
        setOpenedBriefDate(route.date);
      }
      return setWorkspaceRoute({ view: "inbox", key: "brief" });
    }
    const owners = {
      ...hubProps,
      navigate: setWorkspaceRoute,
      onHealth: () => openInspector("health"),
      onUsage: usageAvailable ? () => setUsageOpenSignal((n) => n + 1) : undefined
    };
    if (!openRoute(owners, route)) setWorkspaceRoute(route.to === "usage" ? { view: "tools", key: "usage" } : { view: "inbox", key: item.key });
  };
  const hubProps: CompanyHubProps = {
    workspaces,
    discovered,
    threads: visibleThreads,
    resumableThreads: inboxThreads,
    statusQueues: statusQueue,
    homeState: homeProjection,
    onOpenThread: (t) => {
      void handleSelectThread(t);
    },
    onSearch: () => setCommandOpen(true),
    digestRequest,
    pendingReviewItems,
    openedBriefDate,
    autoRunState,
    onOpenAutoRuns: () => setAutoRunSheetOpen(true),
    onBriefVerdictSaved: showBriefVerdictSaved,
    onResumeThread: (thread, reason, focusConversation) => {
      if (reason !== "Unsent draft") forgetScrollPosition(thread.id);
      focusResumedThreadRef.current = focusConversation;
      void handleSelectThread(thread, reason === "Needs reply" ? { focus: focusConversation } : undefined);
    },
    onReviewWorktree: (thread) => {
      forgetScrollPosition(thread.id);
      focusResumedThreadRef.current = false;
      void handleSelectThread(thread, undefined, true);
    },
    onReviewProposals: (scope) => void openReviewForScope(scope),
    brainSyncStatus,
    brainSyncBusy,
    lastBrainSyncResult,
    onSyncBrain: handleSyncBrain,
    onOpenWorkspace: (wsId) => {
      // iPhone app: pick the thread in a native sheet; elsewhere open the latest one.
      if (hasNativeSheet() && visibleThreads.some((t) => t.workspaceId === wsId)) setProjectSheetId(wsId);
      else void handleOpenWorkspace(wsId);
    },
    onNewThread: (wsId) => void handleNewThread(wsId),
    onRegisterRepo: handleRegisterRepo,
    onStartProject: handleStartProject,
    agents: telemetry?.agents,
    accounts: accountsState.accounts,
    onSaveRoles: handleSaveWorkspaceRoles,
    onOpenBrainTab: () => {
      saveCurrentScrollState();
      activeWorkspaceIdRef.current = "global";
      activeThreadIdRef.current = null;
      setActiveWorkspaceId("global");
      setActiveThreadId(null);
      void loadWorkspaceDetails("global", null, "brain");
      openInspector("context");
    }
  };

  const renderSidebar = (opts: { collapsed: boolean; onToggleCollapse?: () => void }) => (
    <WorkspaceSidebar
      workspaces={workspaces}
      threads={visibleThreads}
      activeRuns={combinedActiveRuns}
      threadStatuses={threadStatuses}
      pendingReviewItems={pendingReviewItems}
      activeWorkspaceId={activeWorkspaceId}
      activeThreadId={activeThreadId}
      viewMode={viewMode}
      identity={identity}
      theme={theme}
      collapsed={opts.collapsed}
      calm={!narrow}
      onToggleCollapse={opts.onToggleCollapse}
      onGoHome={phone ? () => returnToDraft() : goHome}
      onProjectTools={workspaceHome ? (id,view) => { setMobileNavOpen(false); setWorkspaceRoute({view,id}); } : undefined}
      onSelectWorkspace={(wsId) => {
        void handleOpenWorkspace(wsId);
      }}
      revealProject={revealProject}
      draftDestination={homeB ? activeWorkspaceId : null}
      newDraftIn={draftReturn.returnTarget && viewMode === "thread" && !activeThreadId ? activeWorkspaceId : null}
      onFocusDraft={() => composerRef.current?.focus()}
      onReply={(thread, trigger) => {
        // The thread on screen already shows its card: Reply goes there instead of a second copy.
        if (thread.id === activeThreadIdRef.current && viewModeRef.current === "thread") {
          const card = [...document.querySelectorAll<HTMLElement>('[data-question-card="true"]')].at(-1);
          if (card) {
            card.scrollIntoView({ block: "nearest" });
            (card.querySelector<HTMLElement>("button[data-option][aria-pressed=true], button[data-option], textarea") ?? card).focus({ preventScroll: true });
            return;
          }
        }
        reply.open(thread, trigger);
      }}
      onSelectThread={(t) => {
        void handleSelectThread(t);
      }}
      onNewThread={(wsId, trigger) => {
        draftReturn.noteTrigger(trigger ?? null);
        void handleNewThread(wsId);
      }}
      onDeleteThread={(id) => {
        void handleDeleteThread(id);
      }}
      onRenameThread={(id, title) => {
        void handleRenameThread(id, title);
      }}
      onSetProjectColor={(wsId, color) => {
        void handleSetProjectColor(wsId, color);
      }}
      onTrySample={(wsId) => {
        const ws = workspaces.find((w) => w.id === wsId);
        if (!ws) return;
        const task = sampleTask(ws);
        void handleNewThread(wsId, { draft: task.draft, title: task.title });
      }}
      onPinThread={handlePinThread}
      onArchiveThread={handleArchiveThread}
      onMoveThread={(id, wsId) => {
        const name = workspaces.find((w) => w.id === wsId)?.name ?? "the project";
        void patchThreadFlags(id, { workspaceId: wsId }, `Couldn't move the thread to ${name}`).then((saved) => {
          if (!saved) return;
          showToast(`Moved “${saved.title}” to ${name}.`, "success");
          if (saved.id === activeThreadIdRef.current) void handleSelectThread(saved);
        });
      }}
      threadQuestions={threadQuestions}
      worktreesByThread={worktreesByThread}
      onToggleTheme={toggleTheme}
      onOpenCommandPalette={() => {
        setMobileNavOpen(false);
        setCommandOpen(true);
      }}
      onRefresh={() => refreshAll()}
    />
  );

  // The Session overview's headlines (ADR 0048 D2): computed from data the app already polls.
  // The hub's own check of this thread's code (ADR 0081). "Fix it" goes to the engine that wrote the code, and at once.
  const { proofPart, proofSheet } = useThreadProof({
    threadId: activeThread?.worktreePath && !activeThread.autoRunId ? activeThread.id : null, files: threadChanges.files, reads: threadChanges.reads, trouble: threadChanges.behind ?? threadChanges.error,
    moving: threadChanges.moving, lost: threadChanges.lost, mark: threadChanges.proofMark, busy,
    onFix: (text, writer) => {
      if (!activeThread) return;
      // One that was refused or stopped waits in the queue. Tapping again sends that one.
      const waiting = queuedPromptsRef.current.find((q) => q.threadId === activeThread.id && q.text === text);
      const item = waiting ? { ...waiting, paused: false } : { id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, agent: isAccountAgent(writer) ? writer : getAgentForThread(activeThread), threadId: activeThread.id };
      updateQueuedPrompts((prev) => (waiting ? prev.map((q) => (q.id === item.id ? item : q)) : [...prev, item]));
      if (busy) showToast("Follow-up queued", "quiet");
      void sendQueuedPrompt(item);
      hapticFor("send");
    }
  });
  const { renderInspector } = useInspectorPanel({ activeWorkspace, activeThread, selectedAgent, activeAccountModel, telemetry, activeRuns, activeWorkspaceId, activeThreadId, threadStatuses, selectedChanges, threadChangesData: threadChanges.changes, shownChanges, threads, runsByThreadRef, updateQueuedPrompts, selectedPersona, showToast, mainFolder, chooseMainFolder, changesScope, chooseScope, reviewFocus, inspectorLayoutMode, reloadChanges, busy, gitError, openDiffDrawer, gitStatus, contextData, messages, refreshAll, inspector, openChanges, draftsByThreadRef, draftKeyRef, handleEditResend, closeMobileInspector, decisions, lessons, decisionsSource, lessonsSource, inspectorFiles, pendingTotals, filesNoThread: !filesThreadId, reviewItems, brainSyncStatus, brainSyncBusy, lastBrainSyncResult, identity, theme, alwaysEdit, handleSyncBrain, setCaptureDraft, setCaptureModalOpen, setDecisionModalTopic, setDecisionModalOpen, setDistillSheetOpen, openOutputPreview, onOpenCurrentMarkdown: (relPath) => setMarkdownFile({ relPath, absPath: relPath }), inspectorItem, inspectorItemExpanded, setInspectorItem, setInspectorItemExpanded, setTransientInspectorOpen, fromReply, setFromReply, returnPointRef, toggleTheme, setTelemetry, hubHost: phone || isIphoneApp() ? "Mac" : "Hub", reviewDiff: { with: reviewEngine ? engineName(reviewEngine) : undefined, run: activeThread && !activeThread.autoRunId && !busy && reviewEngine ? () => reviewDiffWith(reviewEngine) : undefined, note: reviewNote ?? (activeThread && !activeThread.autoRunId && !busy && !reviewEngine ? "No engine can review this right now." : undefined) } });

  async function removeOutput(id: string) {
    await deleteOutput(id);
    // Gone on the hub: leave the list now; a failed refresh is not a failed delete.
    setOutputs((prev) => prev.filter((o) => o.id !== id));
    showToast("Deleted output");
    void loadWorkspaceDetails(activeWorkspaceId, activeThreadId).catch(() => undefined);
    if (activeThreadId) void loadThreadMessages(activeThreadId).catch(() => undefined);
  }

  return (
    <OutputDelete.Provider value={removeOutput}>
    <OpenFileContext.Provider value={stage.marked}>
    <div data-calm-ui={calmUi} className="studio-shell flex w-full overflow-hidden bg-surface-canvas text-fg">
      {/* Desktop sidebar: shown from 900 px, hidden (drawer) below (ADR 0048 B4); 270 to 460 px, remembered (ADR 0079). */}
      <aside
        ref={sidebarRef}
        className={`safe-pt relative z-20 hidden shrink-0 flex-col min-[900px]:flex ${nativeSidebar.native ? "" : "bg-surface-sidebar hairline-r"}`}
      >
        <HomeSoot.Provider value={homeB}>
          {nativeSidebar.native
            ? nativeSidebar.root && createPortal(renderSidebar({ collapsed: false }), nativeSidebar.root)
            : renderSidebar({ collapsed: sidebarCollapsed, onToggleCollapse: handleToggleSidebarRail })}
        </HomeSoot.Provider>
        {!nativeSidebar.native && !sidebarCollapsed && (
          <SidebarResizeHandle
            width={sidebarWidth}
            onResize={setSidebarWidth}
            onResizeEnd={(px) => {
              setSidebarWidth(px);
              writeSidebarWidth(px);
            }}
          />
        )}
      </aside>

      {/* Center canvas */}
      <div
        className="relative flex min-w-0 flex-1 flex-col"
        // Under the Projects screen: kept as it was, out of reach until Projects closes.
        inert={projectsShown || undefined}
        data-craft={homeB ? "home" : undefined}
        data-home-state={homeB && homeProjection ? homeStateSummary(homeProjection) : undefined}
        data-home={homeB && !nativeComposer && !phoneBar ? "b" : undefined}
        onDragEnter={(e) => {
          if (!attachmentsEnabled || viewMode !== "thread") return;
          if (!hasFileDragPayload(e.dataTransfer)) return;
          e.preventDefault();
          dispatchDropZone({ type: "drag_enter", fileCountHint: countDraggedFilesHint(e.dataTransfer) });
        }}
        onDragOver={(e) => {
          if (!attachmentsEnabled || viewMode !== "thread") return;
          if (!hasFileDragPayload(e.dataTransfer)) return;
          e.preventDefault();
          if (e.dataTransfer) {
            try {
              e.dataTransfer.dropEffect = dropZoneRef.current.cancelledByEscape ? "none" : "copy";
            } catch {
              // Ignore synthetic read-only dropEffect objects.
            }
          }
          dispatchDropZone({ type: "drag_over", fileCountHint: countDraggedFilesHint(e.dataTransfer) });
        }}
        onDragLeave={(e) => {
          if (!attachmentsEnabled || viewMode !== "thread") return;
          if (!hasFileDragPayload(e.dataTransfer)) return;
          const leftWindow =
            e.relatedTarget === null ||
            e.clientX <= 0 ||
            e.clientY <= 0 ||
            e.clientX >= window.innerWidth ||
            e.clientY >= window.innerHeight;
          dispatchDropZone({ type: leftWindow ? "leave_window" : "drag_leave" });
        }}
        onDrop={(e) => {
          handleThreadCanvasDrop(e.nativeEvent, e.dataTransfer);
        }}
      >
        {attachmentsEnabled && viewMode === "thread" && (
          <AttachmentDropOverlay
            active={dropOverlayState.active}
            fileCountHint={dropOverlayState.countHint}
          />
        )}
        <header data-review-thread={activeThreadId ?? undefined} data-craft="thread-header" className="safe-pt shrink-0">
          <div ref={titlebarRow} data-calm-titlebar={calmThread || undefined} className="titlebar-row flex h-[var(--titlebar-h)] items-center gap-1 px-1.5 sm:px-3">
            {phone && !jobPage ? (
              homeB ? (
                navActive ? (
                  // Projects is in the app's bar (ADR 0073 NavA).
                  <h1 className="px-2.5 text-heading font-bold leading-none tracking-tight">Home</h1>
                ) : (
                <button type="button" className="btn min-h-[44px] rounded-full" aria-label="Open projects and threads"
                  onClick={(e) => { e.currentTarget.focus(); setWorkspaceRoute({view:"projects"}); }}>
                  <PanelLeft aria-hidden size={16} /> Projects
                </button>
                )
              ) : (
                <button type="button" className="btn-icon min-h-[44px] min-w-[44px]"
                  aria-label={!navActive ? "Back" : stage.file ? "Back to the thread" : navSource === "projects" ? "Back to Projects" : "Back to Home"}
                  onClick={() => (!navActive ? returnToDraft() : stage.file ? stage.close() : phoneBack())}>
                  <ChevronLeft aria-hidden size={20} />
                </button>
              )
            ) : jobPage && narrow ? (
              <button type="button" onClick={leaveJobPage} aria-label="Back" className="btn-icon">
                <ChevronLeft className="h-5 w-5" />
              </button>
            ) : (
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open projects and threads"
              className="btn-icon mac-native-toggle min-[900px]:hidden"
            >
              <PanelLeft className="h-[18px] w-[18px]" />
            </button>
            )}

            {homeB || (jobPage && narrow) ? null : (calmThread || phone) && !booting ? (
              <ThreadTitleMenu
                phone={phone ? { nativeRename: isIphoneApp() } : undefined}
                project={activeWorkspace.name}
                // A job's page carries its own title.
                thread={activeThread && !jobPage ? { id: activeThread.id, title: activeThread.title, pinned: Boolean(activeThread.pinnedAt) } : null}
                density={activeThreadId && messages.length > 0 ? density : null}
                onDensity={setDensity}
                onRename={(title) => activeThread && void handleRenameThread(activeThread.id, title)}
                onTogglePin={() => activeThread && handlePinThread(activeThread.id, !activeThread.pinnedAt)}
                onSearch={() => setCommandOpen(true)}
                onChanges={() => openChanges(null, !showChangesBadge && aheadCommits > 0 ? "branch" : undefined)}
                longPress={phone ? { handlers: titleLongPress, fired: titleLongPressFired } : undefined}
              />
            ) : (
            // Title: tap to jump anywhere (command palette); a long press on iPhone opens the Craft Lab.
            <button
              type="button"
              {...titleLongPress}
              onClick={(e) => {
                if (titleLongPressFired.current) {
                  titleLongPressFired.current = false;
                  e.preventDefault();
                  return;
                }
                setCommandOpen(true);
              }}
              className="thread-header-vt hit-44 group flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-surface-hover sm:flex-initial sm:px-2"
            >
              {booting ? (
                <span className="truncate text-ui font-semibold text-fg-3">
                  Loading…
                </span>
              ) : viewMode === "hub" ? (
                <span className="truncate text-ui font-semibold text-fg">Home</span>
              ) : (
                <>
                  <span
                    className={`truncate text-ui ${
                      activeThread && !jobPage ? "hidden text-fg-3 sm:inline" : "font-semibold text-fg"
                    }`}
                  >
                    {activeWorkspace.name}
                  </span>
                  {activeThread && !jobPage && (
                    <>
                      <span className="hidden text-fg-3 sm:inline">/</span>
                      <span className="min-w-0 truncate text-ui font-semibold text-fg sm:max-w-[420px]">
                        {activeThread.title}
                      </span>
                    </>
                  )}
                </>
              )}
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-3 transition-colors group-hover:text-fg-3" />
            </button>
            )}

            <div data-titlebar-actions className="ml-auto flex shrink-0 items-center gap-0.5">
              {calmThread && !jobPage && recapControl}
              {!booting && (
                <AutoRunGlanceControl
                  state={autoRunState}
                  open={autoRunSheetOpen}
                  onOpenChange={(next) => {
                    setAutoRunSheetOpen(next);
                    if (!next) setAutoRunSeed(null);
                  }}
                  seed={autoRunSeed}
                  route={viewMode === "thread" ? "/thread" : "/"}
                  view={viewMode === "thread" ? `${activeWorkspace.name}${activeThread ? ` / ${activeThread.title}` : ""}` : "Home"}
                  onFlag={() => openAutoRunInput()}
                  onState={setAutoRunState}
                  onOpenThread={(threadId, write) => void openAutoRunThread(threadId, write)}
                  onFix={fixInThread}
                  quiet={calmThread || phone}
                  {...(showAccountControls
                    ? {
                        onOpenUsage: () => {
                          setAutoRunSheetOpen(false);
                          setUsageOpenSignal((n) => n + 1);
                        }
                      }
                    : {})}
                />
              )}
              {!booting && showAccountControls && (
                <UsageHeaderPill
                  state={accountsState}
                  selectedAgent={selectedAgent}
                  capacityOptions={capacityOptions}
                  capacityBusyId={capacityBusyId}
                  onPickCapacity={(o) => void handlePickCapacity(o)}
                  phone={phone}
                  anchorOnly={phone || (homeB && story?.warning?.command.type === "usage" && story.warning.command.agent === selectedAgent)}
                  openSignal={usageOpenSignal}
                  calm={calmThread || phone}
                />
              )}

              {navActive && homeB && (
                // The app's own Settings (F52): haptics, sounds, the hub's address, Calm UI, and the
                // hub update when one is ready, marked by a dot on the gear (F18).
                <button type="button" data-phone-settings data-update-ready={updateReady || undefined} className="btn-icon relative min-h-[44px] min-w-[44px]"
                  aria-label={updateReady ? "Settings, update ready" : "Settings"}
                  onClick={() => void openNativeSettings(window, updateReady ? { update: hubUpdateLine(hubUpdate?.state) } : undefined)}>
                  <Settings aria-hidden size={19} />
                  {updateReady && <span aria-hidden className="absolute right-2 top-2 h-2 w-2 rounded-full bg-accent ring-2 ring-surface-canvas" />}
                </button>
              )}
              {!phone && <>
              {!calmThread && <button
                type="button"
                onClick={toggleSound}
                aria-label={soundEnabled ? "Turn sounds off" : "Turn sounds on"}
                title={soundEnabled ? "Sounds: On (sent, needs you, done)" : "Sounds: Off"}
                className="btn-icon titlebar-low hidden sm:inline-flex"
              >
                {soundEnabled ? (
                  <Volume2 className="h-[17px] w-[17px]" />
                ) : (
                  <VolumeX className="h-[17px] w-[17px] text-fg-3" />
                )}
              </button>}

              {!calmThread && !jobPage && viewMode === "thread" && activeThreadId && messages.length > 0 && (
                <span className="titlebar-low contents">
                  <DensityToggle density={density} onChange={setDensity} />
                </span>
              )}

              {!homeB && showChangesBadge && (
                <button
                  type="button"
                  onClick={() => openChanges(null)}
                  data-review-badge={changesView?.id ?? ""}
                  data-scope={changesScope}
                  data-folder={mainFolder || shownChanges.changes?.folder === "main" ? "main" : "thread"}
                  data-checkout={shownChanges.changes?.uncommitted?.checkout}
                  data-revision={shownChanges.changes?.revision}
                  data-state={selectedChanges.status}
                  aria-description={changesView ? totalsLabel(changesView) : selectedChanges.note ?? "Unavailable"}
                  title={changesView
                    ? `Review ${selectedChanges.label}: ${changedCount} changed file${changedCount === 1 ? "" : "s"} (${totalsText(changesView.files, changesView.totalAdditions, changesView.totalDeletions)})`
                    : `${selectedChanges.label}: ${selectedChanges.note ?? "Unavailable"}`}
                  className="hit-44 inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-surface-raised px-2 text-meta font-medium text-fg-2 transition-colors hover:bg-surface-hover hover:text-fg sm:gap-1.5 sm:px-2.5 sm:text-meta"
                >
                  {/* "partial" needs the room of the icon and the word "files" where the title bar is narrow. */}
                  <GitBranch className={`h-3.5 w-3.5 shrink-0 ${changesView && isPartial(changesView.files) ? "titlebar-low hidden sm:block" : ""}`} />
                  <span className="sr-only">Review changes. </span>
                  <span className="sr-only lg:not-sr-only">{mainFolder ? "Main folder" : selectedChanges.label}</span>
                  {changesHeadline && <span> {changesHeadline}</span>}
                  {changesView && <>
                    <span>{changedCount}</span>
                    {stagedCount > 0 && <span>· {stagedCount} staged</span>}
                    <span className={`hidden sm:inline ${isPartial(changesView.files) ? "titlebar-low" : ""}`}>{changedCount === 1 ? "file" : "files"}</span>
                    <LineTotals className="font-mono text-caption" additions={changesView.totalAdditions} deletions={changesView.totalDeletions} partial={isPartial(changesView.files)} />
                  </>}
                </button>
              )}
              {!homeB && viewMode === "thread" && !jobPage && gitStatus?.clean && !gitError && aheadCommits > 0 && (
                <button
                  type="button"
                  onClick={() => openChanges(null, "branch")}
                  title={`${aheadCommits} ${aheadCommits === 1 ? "commit" : "commits"} ahead of ${gitStatus?.targetBranch ?? "main"} — review and merge`}
                  aria-label={`Review and merge ${aheadCommits} committed ${aheadCommits === 1 ? "change" : "changes"}`}
                  className={`hit-44 ${showChangesBadge ? "hidden sm:inline-flex" : "inline-flex"} h-8 shrink-0 items-center gap-1.5 rounded-md bg-diff-add-bg px-2 text-meta font-medium text-success-fg transition-colors hover:opacity-90 sm:px-2.5 sm:text-meta`}
                >
                  <GitMerge className="h-3.5 w-3.5 shrink-0" />
                  <span>{aheadCommits}</span>
                  <span className="hidden sm:inline">
                    {aheadCommits === 1 ? "commit" : "commits"}
                  </span>
                </button>
              )}

              {viewMode === "thread" && !calmThread && (
                <button
                  type="button"
                  onClick={() => void handleNewThread(activeWorkspaceId)}
                  aria-label="New thread"
                  title="New thread"
                  className={`btn-icon ${changedCount > 0 || aheadCommits > 0 ? "hidden sm:inline-flex" : ""}`}
                >
                  <SquarePen className="h-[18px] w-[18px]" />
                </button>
              )}

              </>}
              {/* Home keeps Inspector in the project menu and View. Keep its close button while open. */}
              {(!homeB || desktopInspectorOpen) && <>
              <button
                type="button"
                onClick={() => setMobileInspectorOpen(true)}
                data-review-badge={phone && showChangesBadge ? changesView?.id ?? "" : undefined}
                aria-label={
                  viewMode === "thread" && reviewItems.length > 0
                    ? `Open inspector (${reviewItems.length} to review)`
                    : "Open inspector"
                }
                title={
                  phone && showChangesBadge && changesView
                    ? `Inspector · ${changedCount} changed file${changedCount === 1 ? "" : "s"} (${totalsText(changesView.files, changesView.totalAdditions, changesView.totalDeletions)})`
                    : viewMode === "thread" && reviewItems.length > 0
                    ? `Inspector · ${reviewItems.length} to review`
                    : "Inspector"
                }
                className={`btn-icon mac-native-toggle relative lg:hidden ${phone ? "min-h-[44px] min-w-[44px]" : ""}`}
              >
                <PanelRight className="h-[18px] w-[18px]" />
                {viewMode === "thread" && (reviewItems.length > 0 || (phone && showChangesBadge)) && (
                  <span
                    aria-hidden
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent ring-2 ring-surface-canvas"
                  />
                )}
              </button>
              <button
                type="button"
                // A pointer click animates with the spring; Enter or Space on the button is instant.
                onClick={(e) => inspector.toggle(e.detail > 0 ? "pointer" : "keyboard")}
                aria-label={
                  viewMode === "thread" && reviewItems.length > 0
                    ? `${desktopInspectorOpen ? "Hide" : "Show"} inspector (${reviewItems.length} to review)`
                    : desktopInspectorOpen
                      ? "Hide inspector"
                      : "Show inspector"
                }
                aria-pressed={desktopInspectorOpen}
                title={
                  viewMode === "thread" && reviewItems.length > 0
                    ? `${desktopInspectorOpen ? "Hide" : "Show"} inspector · ${reviewItems.length} to review`
                    : desktopInspectorOpen
                      ? "Hide inspector"
                      : "Show inspector"
                }
                className={`btn-icon mac-native-toggle relative hidden lg:inline-flex ${desktopInspectorOpen ? "!text-fg" : ""}`}
              >
                <PanelRight className="h-[18px] w-[18px]" />
                {viewMode === "thread" && reviewItems.length > 0 && !desktopInspectorOpen && (
                  <span
                    aria-hidden
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent ring-2 ring-surface-canvas"
                  />
                )}
              </button>
              </>}
            </div>
          </div>
        </header>

        {/* Auth fallback (only when the server really returns 401) */}
        {authBlocked && (
          <div className="mx-auto mt-1 flex w-full max-w-3xl px-4 sm:px-6">
            <div className="flex flex-1 flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-raised px-4 py-3 text-ui text-fg-2">
              <span className="flex items-center gap-2">
                <span className="dot bg-attention" />
                The server asked for a HUB_TOKEN.
              </span>
              <button type="button" onClick={() => openInspector("health")} className="btn btn-primary btn-sm">
                Enter token
              </button>
            </div>
          </div>
        )}

        {error && !authBlocked && !(calmUi && viewMode === "thread" && bannerRepeatsCard(error, messages.findLast((m) => m.role === "assistant"))) && (
          <div className="mx-auto mt-1 flex w-full max-w-3xl px-4 sm:px-6 anim-rise" role="alert">
            <div className="flex flex-1 items-start gap-2.5 rounded-lg bg-surface-raised py-2.5 pl-3.5 pr-1.5 text-ui text-fg-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger-fg" />
              <span className="min-w-0 flex-1 break-words pt-px">{error}</span>
              <button
                type="button"
                onClick={clearDisplayedError}
                aria-label="Dismiss error"
                className="btn-icon btn-icon-sm !h-6 !w-6"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {reply.panel}
        <div role="status" aria-atomic="true" className="content-lane pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+60px)] z-[70] flex justify-center px-4">
          {toast && (
            <div className={`flex min-w-0 max-w-md items-center gap-2.5 rounded-xl bg-surface-overlay px-4 py-2.5 text-ui font-medium text-fg shadow-[var(--shadow-elevated)] anim-toast ${toast.action ? "pointer-events-auto" : ""}`} data-motion="ambient">
              {toast.tone === "success" ? <Check className="h-4 w-4 shrink-0 text-success-fg" aria-hidden />
                : toast.tone === "error" ? <AlertTriangle className="h-4 w-4 shrink-0 text-danger-fg" aria-hidden />
                : <Info className="h-4 w-4 shrink-0 text-fg-3" aria-hidden />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{toast.message}</span>
              {toast.action && (
                <button type="button" data-toast-action className="-my-1 ml-1 shrink-0 rounded-md px-2 py-1 text-ui font-semibold text-accent-fg hover:bg-surface-hover"
                  onClick={() => {
                    const run = toast.action!.run;
                    setToast(null);
                    run();
                  }}>
                  {toast.action.label}
                </button>
              )}
            </div>
          )}
        </div>
        <span role="status" className="sr-only" data-spoken-notice>{spoken}</span>

        {booting ? (
          <div className="flex-1 overflow-y-auto px-5 pt-10 sm:px-8" aria-busy="true" aria-label="Loading workspace">
            <div className="mx-auto max-w-3xl space-y-6 animate-pulse">
              <div className="space-y-2">
                <div className="h-7 w-48 rounded-md bg-surface-raised" />
                <div className="h-4 w-32 rounded-sm bg-surface-raised" />
              </div>
              <div className="h-28 rounded-xl bg-surface-raised hairline" />
              <div className="h-40 rounded-xl bg-surface-raised hairline" />
            </div>
          </div>
        ) : viewMode === "hub" ? (
          <CompanyHub {...hubProps} />
        ) : (
          <>
            <div className="relative flex min-h-0 flex-1 flex-col" data-home-content={homeB || undefined}>
              {threadLoad?.status === "error" && activeThreadId && (awaitingHistory || !cardHoldsRefresh) &&
                !(threadLoad.unreached && reach.kind !== "ok") && (
                <div className="mx-auto mt-2 w-full max-w-3xl px-4 sm:px-6">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-raised px-3.5 py-2.5 hairline">
                    <div role="alert" className="flex min-w-0 flex-1 items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger-fg" aria-hidden />
                      <div className="min-w-0 break-words text-ui">
                        <p className="font-medium text-fg">
                          {awaitingHistory ? "Couldn't load this conversation" : "Couldn't refresh this conversation"}
                        </p>
                        <p className="mt-0.5 text-fg-3">{threadLoad.message}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm min-h-[44px] shrink-0 sm:min-h-8"
                      onClick={() => {
                        mainScrollRef.current?.focus({ preventScroll: true });
                        void loadThreadMessages(activeThreadId).catch(() => undefined);
                      }}
                    >
                      Retry
                    </button>
                  </div>
                </div>
              )}
              <main
                key={activeViewKey}
                ref={mainScrollRef}
                data-thread-scroll=""
                aria-label="Conversation"
                tabIndex={0}
                inert={stageOver || undefined}
                className="thread-scroller flex-1 overflow-y-auto outline-offset-[-2px] thin-scroll"
              >
                <div ref={threadContentRef} className={messages.length === 0 && !jobPage ? "h-full" : undefined}>
                  {jobPage && (
                    <AutoRunPage job={jobPage} onState={setAutoRunState} onOpenThread={(id) => void openAutoRunThread(id)} onFix={fixInThread} onWrite={focusMessageBox} />
                  )}
                  {homeB && phoneHomeParts ? (
                    <PhoneHomeView
                      home={phoneHomeParts}
                      story={story}
                      state={homeProjection}
                      workspaces={workspaces}
                      threads={visibleThreads}
                      openedBriefDate={openedBriefDate}
                      recent={briefRecent}
                      onItem={openHomeItem}
                      onStory={runHomeStory}
                      onDismiss={dismissFailure}
                      onViewAll={() => setWorkspaceRoute({ view: "inbox" })}
                      onMoreTools={() => setWorkspaceRoute({ view: "tools" })}
                      onThread={(t) => void handleSelectThread(t)}
                    />
                  ) : homeB && story ? (
                    <HomeStory story={story} onCommand={runHomeStory} />
                  ) : jobPage && !jobPage.open ? null : awaitingHistory ? (
                    <div role="status" className="flex h-full items-center justify-center gap-2 px-6 text-ui text-fg-3">
                      {threadLoad?.status === "loading" && (
                        <>
                          <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden />
                          Loading conversation…
                        </>
                      )}
                    </div>
                  ) : (
                    <CalmStatusHostsContext.Provider value={replySlot ? calmHosts : null}>
                    <MessageList
                      key={activeViewKey}
                      onHistoryMount={onHistoryMount}
                      mountHistory={mountHistory}
                      eagerHistory={hasSavedPosition || pendingJumpMessageRef.current?.threadId === activeViewKey || resumedQuestionRef.current?.threadId === activeViewKey}
                      messages={messages}
                      density={density}
                      calm={calmUi}
                      calmSheet={narrow}
                      touchActions={touchOnly || phoneDevice}
                      onRunFooterSeen={handleRunFooterSeen}
                      proof={proofPart}
                      onQueueAsAutoRun={openAutoRunInput}
                      pendingGrokRequests={pendingGrokRequests}
                      personas={personas}
                      busy={busy}
                      streamingMessageId={streamingMessageId}
                      preserveAnchorDuringToggle={preserveAnchorDuringToggle}
                      threadId={activeThreadId}
                      workspaceId={activeThread?.workspaceId ?? activeWorkspaceId}
                      workspaceName={activeWorkspace.name}
                      workspacePath={activeWorkspace.path}
                      worktreePath={activeThread?.worktreePath}
                      agentName={agentDisplayName}
                      canEdit={activeWorkspace.kind === "repo"}
                      examplePrompts={examplePrompts(activeWorkspace)}
                      onUseExample={handleEditResend}
                      onUseCommandOutput={activeThread && !activeThread.autoRunId ? handleUseCommandOutput : undefined}
                      threadMode={activeThread?.mode ?? "ask"}
                      kickoffBuildAgentLabel={
                        isPersonaSelection(selectedAgent)
                          ? (() => {
                              const coder = pickCodingTeammate(telemetry?.agents ?? []);
                              return coder ? getAgentVisual(coder).shortName : undefined;
                            })()
                          : undefined
                      }
                      onStartKickoffStep={activeWorkspace.kind === "repo" ? handleStartKickoffStep : undefined}
                      onSendEdited={handleSendEdited}
                      resendsFiles={attachmentsEnabled}
                      onAddEarlierFiles={attachmentsEnabled ? handleAddEarlierFiles : undefined}
                      onOpenWorkspaceFile={handleOpenWorkspaceFile}
                      onContinueInterrupted={handleContinueInterrupted}
                      onHandoff={handleHandoff}
                      onCaptureFromMessage={handleCaptureFromMessage}
                      onCopyForGrok={grokBotOff ? undefined : handleCopyForGrok}
                      onSubmitGrokReply={handleSubmitGrokReply}
                      onOpenFileDiff={openTurnChanges}
                      onOpenOutput={openOutputPreview}
                      gitFiles={liveFiles}
                      agyAccounts={agyAccountSnap?.agyAccounts}
                      activeAgySlot={agyAccountSnap?.activeAccount ?? null}
                      alreadyDistilled={alreadyDistilledOnThread}
                      distilling={distillBusy}
                      onOpenMascotLab={mascotLabAllowed ? openMascotLab : undefined}
                      onRunErrorAction={handleRunErrorAction}
                      recoveryCapability={recoveryCapability}
                      onOpenHealth={() => openInspector("health")}
                      heldFailure={heldFailure}
                      kickoffBuildHeld={kickoffHold?.reason}
                      onDismissFailure={activeThread && failureHeld(threadStatuses.get(activeThread.id)) ? () => dismissFailure(activeThread.id) : undefined}
                      recoveryHandoff={failedTurn && recoveryTargets.length > 0 ? {
                        messageId: failedTurn.id,
                        open: recoveryOpen,
                        onToggle: () => setRecoveryHandoffOpen(recoveryOpen ? null : { messageId: failedTurn.id, target: recoveryTarget }),
                        panel: (
                          <div data-recovery-handoff="" className="mt-3 border-t border-hairline pt-2.5">
                            {(recoveryTargets.length > 1 || !recoveryTarget) && (
                              <div role="group" aria-label="Hand off to" className="mb-1 flex flex-wrap items-center gap-1">
                                <span className="mr-1 text-meta text-fg-3">To</span>
                                {recoveryTargets.map((id) => (
                                  <button
                                    key={id}
                                    type="button"
                                    aria-pressed={id === recoveryTarget}
                                    onClick={() => setRecoveryHandoffOpen({ messageId: failedTurn.id, target: id })}
                                    className={`min-h-11 rounded-full px-2.5 text-meta font-medium sm:min-h-8 ${id === recoveryTarget ? "bg-accent-tint text-accent-fg" : "text-fg-2 hover:bg-surface-hover"}`}
                                  >
                                    {getAgentVisual(id).shortName}
                                  </button>
                                ))}
                              </div>
                            )}
                            {recoveryTarget && <>
                            <HandoffSeamBar
                              key={recoveryKey}
                              embedded
                              threadId={failedTurn.threadId}
                              targetAgent={recoveryTarget}
                              intent={recoveryIntent}
                              briefOverride={recoveryDraft?.brief}
                              onIntent={(intent) => setHandoffDrafts((drafts) =>
                                drafts[recoveryKey]?.intent === intent ? drafts : { ...drafts, [recoveryKey]: { intent } })}
                              onOverride={(brief) => setHandoffDrafts((drafts) =>
                                ({ ...drafts, [recoveryKey]: { intent: recoveryIntent, brief } }))}
                            />
                            <button
                              type="button"
                              data-recovery-action="send-handoff"
                              className="btn btn-primary btn-sm mt-1.5 min-h-[32px] [@media(hover:none)]:min-h-[44px]"
                              onClick={() => {
                                const brief = recoveryDraft?.brief?.trim() || undefined;
                                const key = recoveryKey;
                                // The panel and the brief stay until the hub took the turn: a refused
                                // tap (the Mac, a newer turn, the engine) keeps what he wrote.
                                void handleRunErrorAction(
                                  failedTurn,
                                  { id: "ask_other_agent", label: "Hand off", targetAgent: recoveryTarget },
                                  { handoffIntent: recoveryIntent, handoffOverrideMarkdown: brief },
                                  {
                                    onAccepted: () => {
                                      setRecoveryHandoffOpen(null);
                                      setHandoffDrafts((drafts) => {
                                        const next = { ...drafts };
                                        delete next[key];
                                        return next;
                                      });
                                    }
                                  }
                                );
                              }}
                            >
                              Hand off to {getAgentVisual(recoveryTarget).shortName}
                            </button>
                            </>}
                          </div>
                        )
                      } : null}
                      quotaTargetFor={quotaTargetFor}
                      onQuotaSend={handleQuotaSend}
                      onQuotaHubSent={handleQuotaHubSent}
                      onSaveWhatWeLearned={handleSaveWhatWeLearned}
                      onAnswerQuestions={handleAnswerQuestions}
                      onCheckAnswer={checkAnswerArrival}
                      sendTargets={questionSendTargets}
                      answerInBar={answerHost}
                      researchRuns={activeResearchRuns}
                      researchWeeklyRuns={activeResearchWeeklyRuns}
                      threadOutputs={outputs}
                      filesInReply={filesInReply}
                      collectingResearchId={collectingResearchId}
                      onCollectResearchAgain={handleCollectResearchAgain}
                    />
                    </CalmStatusHostsContext.Provider>
                  )}
                  {isIphoneApp() && activeThreadId && activeRunId && !error && !authBlocked && !stopping && !jobPage &&
                    !workspaceRoute && !modalOpen && !threadLoad && !mobileInspectorOpen && !mobileNavOpen && (
                      <NotifyWhenDone key={activeRunId} threadId={activeThreadId} runId={activeRunId} />
                    )}
                  {!calmThread && recapControl}
                </div>
              </main>
              {!jobPage && !stageOver && <PromptRail prompts={prompts} active={activePrompt} onJump={jumpToPrompt} />}
              {!isNearBottom && messages.length > 0 && !stageOver && (
                <LatestDock
                  key={`latest:${activeViewKey}`}
                  scrollRef={mainScrollRef}
                  tail={messages.at(-1)}
                  busy={busy}
                  touch={touchOnly || phoneDevice}
                  onJump={jumpToLatest}
                />
              )}
              {stageOver && <Suspense fallback={null}><LazyStage stage={stage} over touch={touchOnly || phoneDevice} marks={fileMarks.here} showToast={showToast} /></Suspense>}
            </div>

            {/* Composer */}
            <footer data-home-footer={homeB || undefined} className={`${nativeComposer ? "" : "safe-pb "}shrink-0 px-3 sm:px-6`}>
              <div className="relative mx-auto max-w-3xl" data-home-dock={homeB || undefined}>

                {activeThreadId && !jobPage && (
                  <ThreadStatePanel
                    threadId={activeThreadId}
                    refreshKey={`${messages.length}:${messages.at(-1)?.id ?? ""}:${busy}:${batonByThread[activeThreadId]?.updatedAt ?? ""}`}
                  />
                )}

                {activeThreadId && batonByThread[activeThreadId] && (
                  <BatonStrip
                    baton={batonByThread[activeThreadId]}
                    busy={batonBusy}
                    pollingDrop={pollingDrop}
                    onStop={() => void handleStopBaton()}
                    onResume={() => void handleResumeBaton()}
                    onChangeBudget={(budget) => void handleChangeBatonBudget(budget)}
                    onCheckReplies={() => void handleCheckGrokDrop()}
                  />
                )}

                {activeChain && (
                  <ChainStrip
                    chain={activeChain}
                    onApproveStep2={(p) => void handleApproveChainStep2(p)}
                    onCancel={() => activeThreadId && setActiveChainForThread(activeThreadId, null)}
                  />
                )}

                <QueueChips
                  threadId={activeThreadId}
                  items={threadQueue}
                  sendingId={activeThreadId ? sendingQueue.get(activeThreadId) : undefined}
                  busy={busy}
                  stopping={stopping}
                  canStop={Boolean(activeRunId)}
                  waitingForDecision={queueWaitingForDecision}
                  waitingForRemoteRun={queueWaitingForRemoteRun}
                  onViewDecision={() => {
                    if (pendingQuestionCount(messages)) jumpToQuestion(true);
                    else if (activeThread) void handleSelectThread(activeThread, { focus: true });
                  }}
                  onSendNow={(chip) => {
                    const item = threadQueue.find((q) => q.id === chip.id);
                    if (!item) return;
                    if (runsByThreadRef.current[item.threadId]) stopGeneration(item.threadId, item.id);
                    else void sendQueuedPrompt(item);
                  }}
                  onEdit={(chip) => {
                    const item = threadQueue.find((q) => q.id === chip.id);
                    if (item?.files) return void takeBackWithFiles(item);
                    updateQueuedPrompts((prev) => prev.filter((q) => q.id !== chip.id));
                    setPromptForKey(chip.threadId, (current) => (current.trim() ? `${chip.text}\n${current}` : chip.text));
                    fileMarks.giveBack(chip.threadId, chip.fileMarks);
                    focusNativeComposer();
                    window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
                  }}
                  onRemove={(chip) => {
                    const item = threadQueue.find((q) => q.id === chip.id);
                    if (item) void removeQueued(item);
                  }}
                />

                {/* Tidy up's one live region: the press, then the result. Streamed words are not read out. */}
                <p className="sr-only" aria-live="polite">
                  {tidyHere ? (tidyHere.phase === "streaming" ? (tidyHere.base ? "Restructuring." : "Cleaning.") : tidyAnnouncement(tidyHere)) : ""}
                </p>
                {!tidyHere && (
                  voiceNote && (
                    <div className="mb-2 flex items-center gap-2 rounded-lg border border-hairline bg-surface-raised px-3 py-1.5 text-meta text-fg-2">
                      <Sparkles aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
                      <span className="min-w-0 flex-1 truncate">Voice note · {voiceNote.raw.split(/\s+/).length} words</span>
                      <button type="button" className="btn btn-sm hit-44 !h-7 !px-2.5 !text-meta" onClick={handleStartTidy}>
                        Tidy up
                      </button>
                      <button
                        type="button"
                        aria-label="Dismiss voice note hint"
                        className="btn-icon btn-icon-sm !h-7 !w-7"
                        onClick={() => setVoiceNote(null)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )
                )}

                {showCapacityBanner && capacityAlert && capacityStrip && !(homeB && usageAvailable && story?.warning?.command.type === "usage" && story.warning.command.agent === capacityAlert.agent) && (
                  <CapacitySwitcherBanner
                    trigger={capacityAlert}
                    options={capacityStrip.options}
                    note={capacityStrip.note}
                    busyId={capacityBusyId}
                    onPick={(o) => void handlePickCapacity(o)}
                    onDismiss={dismissCapacityBanner}
                  />
                )}

                {showContextNudge && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-surface-raised px-3 py-1.5 text-meta text-fg-2 hairline anim-rise">
                    <span className="flex items-center gap-2">
                      <span className="dot bg-attention" />
                      Context at {Math.round(Math.min(1, contextFraction) * 100)}% — compact to keep answers fast and sharp.
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleCompactSession()}
                        className="btn btn-sm hit-44 !h-6 !px-2.5 !text-caption"
                      >
                        <Minimize2 className="h-3 w-3" />
                        Compact session
                      </button>
                      <button
                        type="button"
                        aria-label="Dismiss context nudge"
                        onClick={() => setDismissedNudgeKey(currentNudgeKey)}
                        className="btn-icon btn-icon-sm !h-6 !w-6"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}

                {((showColdHint && sendHints.cold) || (effectiveAttachmentHint && effectiveAttachmentHint !== trayCost)) && (
                  <SendHintBar
                    cold={showColdHint ? sendHints.cold : null}
                    working={compacting}
                    onFresh={() => void handleCompactSession()}
                    onDismissCold={() => setDismissedColdKey(sendHints.cold?.key ?? null)}
                    attachmentHint={effectiveAttachmentHint === trayCost ? null : effectiveAttachmentHint}
                    onReviewAttachments={
                      stripHere?.tiles[0]
                        ? () => attachmentStripHandlers.onOpenViewer(stripHere.tiles[0]!.item.clientItemId)
                        : undefined
                    }
                    onSwitchEngine={filesBlockedByEngine ? () => void handleSelectAgent(attachmentSwitchTarget) : undefined}
                    switchEngineLabel={attachmentSwitchLabel}
                  />
                )}

                {handoffStripShown && activeThreadId && isAccountAgent(selectedAgent) && (!trayHandoff || trayHandoffOpen) && (
                  <HandoffSeamBar
                    key={handoffKey}
                    threadId={activeThreadId}
                    targetAgent={selectedAgent}
                    intent={handoffIntent}
                    briefOverride={handoffDraft?.brief}
                    onIntent={(intent) => setHandoffDrafts((drafts) =>
                      drafts[handoffKey]?.intent === intent ? drafts : { ...drafts, [handoffKey]: { intent } })}
                    onOverride={(brief) => setHandoffDrafts((drafts) =>
                      ({ ...drafts, [handoffKey]: { intent: handoffIntent, brief } }))}
                  />
                )}

                {selectedAgent === "claude" && <ClaudeRecovery />}
                {/* The failed turn's own card already says why and offers the hand-off: one place, not two. */}
                {holdsDispatch(selectedCapability) && !jobPage && !(failedTurn && failedTurn.agent === selectedAgent) && (
                  <EngineHold
                    reason={selectedCapability.reason}
                    signIn={Boolean(selectedCapability.signIn) && blockedClaude}
                    alternatives={readyAlternatives(selectedAgent, capabilityOf)}
                    note={prompt.trim() || hasSendable ? "Your draft stays here." : undefined}
                    onChoose={(engine) => void handleSelectAgent(engine)}
                    onFix={() => openInspector("health")}
                  />
                )}
                {!phoneBar && !blockedClaude && !jobPage && !trayFolds && <HomeSoot.Provider value={homeB}>{renderLivingBuddy()}</HomeSoot.Provider>}

                {nativeComposer && tidyHere && !barAnswer && <TidyRow {...tidyRowProps} state={tidyHere} placement="dock" />}
                {nativeComposer && !barAnswer && <MarkChips marks={fileMarks.list} placement="dock" onOpen={openMark} onRemove={fileMarks.takeOff} />}
                {nativeComposer && !barAnswer && missingBytesKey === attachmentStripKey && (
                  <MissingBytesNotice
                    placement="dock"
                    onChoose={() => openAttachmentPicker("files")}
                    onDismiss={() => setMissingBytesKey(null)}
                  />
                )}
                {nativeComposer && !barAnswer && attachmentsEnabled && ((stripHere && (stripHere.tiles.length > 0 || stripHere.undo)) || trayStatusLine) && (
                  <AttachmentTileStrip
                    state={stripHere ?? EMPTY_TRAY}
                    placement="dock"
                    statusLine={trayStatusLine}
                    preview={viewerPreviewForEngine}
                    previewLoading={attachmentPreviewLoading || (Boolean(attachmentPreview) && !viewerPreviewForEngine)}
                    scope={attachmentScope}
                    engineLabel={agentDisplayName}
                    onSwitchEngine={filesBlockedByEngine ? () => void handleSelectAgent(attachmentSwitchTarget) : undefined}
                    switchEngineLabel={attachmentSwitchLabel}
                    chips={chipsHere}
                    onChip={handleScreenshotChip}
                    {...attachmentStripHandlers}
                    {...workspaceCopies.handlers}
                  />
                )}

                {phoneBar && (
                  <div className="phone-composer-edge" data-phone-edge>
                    {!blockedClaude && !trayFolds && <HomeSoot.Provider value={homeB}>{renderLivingBuddy()}</HomeSoot.Provider>}
                    {barAnswer ? <AnswerEdge answer={{ ...barAnswer, cancel: cancelBarAnswer }} placement="edge" /> : <div className="phone-destination">
                      {homeB ? renderComposerPlus(true) : (
                        <button type="button" className="home-project" aria-label={"Project: " + activeWorkspace.name + ". Browse projects"}
                          onClick={() => openPhoneProjects({ view: "projects" })}>
                          <span className="truncate">{activeWorkspace.name}</span>
                          <ChevronDown aria-hidden size={14} className="shrink-0" />
                        </button>
                      )}
                      {renderAgentBar()}
                    </div>}
                  </div>
                )}
                {nativeComposer && !phoneBar && barAnswer && <AnswerEdge answer={{ ...barAnswer, cancel: cancelBarAnswer }} placement="dock" />}
                {nativeComposer ? (
                  <NativeComposerDock
                    editor={phoneBar ? { home: homeB, target: JSON.stringify([activeWorkspaceId, selectedAgent, selectedPersona,
                      accountsState.accounts?.find(a => a.agent === selectedAgent)?.selection, activeThread?.mode]) } : undefined}
                    draftKey={barAnswer?.key ?? draftKey}
                    text={barAnswer ? barAnswer.text : prompt}
                    placeholder={barAnswer ? "Your answer" : composerPlaceholderText}
                    label={barAnswer ? `Your answer to ${barAnswer.question}` : undefined}
                    running={!barAnswer && composerRunning}
                    canStop={!barAnswer && Boolean(activeRunId)}
                    stopping={!barAnswer && stopping}
                    sending={barAnswer ? barAnswer.sending : sending}
                    canSend={barAnswer ? !barAnswer.sending : !awaitingHistory && !blockedClaude && !blockedEngine && !filesBlockedByEngine}
                    disabledReason={!barAnswer && filesBlockedByEngine ? effectiveAttachmentHint?.text : undefined}
                    hasAttachments={!barAnswer && hasSendable}
                    voiceOff={Boolean(barAnswer)}
                    menu={{
                      agents: (["claude", "codex", "antigravity", "grok"] as const)
                        .map((id) => ({ id, telemetry: telemetry?.agents.find((a) => a.id === id) }))
                        .filter((row) => (row.id !== "grok" && row.id !== "codex") || row.telemetry)
                        .map((row) => ({ id: row.id, name: getAgentVisual(row.id).shortName, available: row.telemetry?.available ?? true })),
                      selectedAgent,
                      account: accountsState.accounts?.find((a) => a.agent === selectedAgent) ?? null,
                      mode: alwaysEdit ? "edit" : (activeThread?.mode ?? "ask"),
                      alwaysEdit,
                      editLocked: activeWorkspace.kind === "brain" || activeWorkspace.kind === "scratch",
                      tidyWorking: tidyRunning,
                      contextFraction: activeThread && messages.length > 0 && contextFraction >= 0.01 ? contextFraction : null,
                      attachmentsEnabled,
                      answering: Boolean(barAnswer)
                    }}
                    tidyStream={barAnswer ? null : tidyStreamHere}
                    tidyOpen={!barAnswer && Boolean(tidyHere)}
                    onText={barAnswer ? barAnswer.setText : (next) => {
                      noteComposerInput(prompt, next);
                      handlePromptChange(next);
                    }}
                    onSubmit={(options) => barAnswer ? barAnswer.submit(options.accepted) : handleSend(undefined, options)}
                    onStop={() => stopGeneration(activeThreadId)}
                    onMenu={handleNativeComposerMenu}
                    onTyping={markComposerTyping}
                    onNativeAttachFiles={barAnswer ? refuseAnswerFiles : handleNativeAttachFiles}
                    onNativeAttachUnavailable={handleNativeAttachUnavailable}
                    voice={{
                      onTranscript: handleVoiceTranscript,
                      onError: showToast,
                      onBusyChange: setVoiceBusy,
                      workspaceId: activeWorkspaceId,
                      threadId: activeThreadId
                    }}
                  />
                ) : barAnswer ? (
                  <AnswerField answer={{ ...barAnswer, cancel: cancelBarAnswer }} fieldClassName={CALM_COMPOSER_TEXT} />
                ) : (
                <form
                  data-craft="composer"
                  onSubmit={handleSend}
                  aria-busy={sending}
                  className="composer-card"
                  data-phone-editor={phoneBar ? (homeB ? "home" : "thread") : undefined}
                  data-job={jobPage && !calmThread ? "" : undefined}
                  data-mode={isEditMode ? "edit" : "ask"}
                  data-calm={calmThread ? "true" : undefined}
                  data-home={homeB && !phone ? "b" : undefined}
                >
                  {stripHere && (stripHere.tiles.length > 0 || stripHere.undo) && (
                    <AttachmentTileStrip
                      state={stripHere}
                      placement="card"
                      preview={viewerPreviewForEngine}
                      previewLoading={attachmentPreviewLoading || (Boolean(attachmentPreview) && !viewerPreviewForEngine)}
                      scope={attachmentScope}
                      engineLabel={agentDisplayName}
                      onSwitchEngine={filesBlockedByEngine ? () => void handleSelectAgent(attachmentSwitchTarget) : undefined}
                      switchEngineLabel={attachmentSwitchLabel}
                      chips={chipsHere}
                      onChip={handleScreenshotChip}
                      {...attachmentStripHandlers}
                    {...workspaceCopies.handlers}
                    />
                  )}
                  <MarkChips marks={fileMarks.list} placement="card" onOpen={openMark} onRemove={fileMarks.takeOff} />
                  {missingBytesKey === attachmentStripKey && (
                    <MissingBytesNotice
                      placement="card"
                      onChoose={() => openAttachmentPicker("files")}
                      onDismiss={() => setMissingBytesKey(null)}
                    />
                  )}
                  {phoneBar && <div data-phone-plus>{renderComposerPlus()}</div>}
                  <div className="relative" data-calm-field={calmThread || phoneBar ? "" : undefined}>
                  <textarea
                    ref={composerRef}
                    rows={1}
                    aria-label="Message"
                    aria-readonly={tidyRunning || undefined}
                    aria-busy={tidyRunning || undefined}
                    placeholder={composerPlaceholderText}
                    onFocus={() => { editing.current.focus++; }}
                    value={prompt}
                    // The height from the press holds until the row closes, so nothing moves when the text lands.
                    style={tidyHere && tidyField.height ? { minHeight: tidyField.height } : undefined}
                    onChange={(e) => {
                      if (!tidyRunning) handlePromptChange(e.target.value);
                    }}
                    onPaste={(e) => {
                      if (!attachmentsEnabled) {
                        draftOriginRef.current = notePaste(draftOriginRef.current, e.clipboardData.getData("text"));
                        return;
                      }
                      const classified = classifyClipboardPaste(e.clipboardData);
                      if (classified.kind === "text_only") {
                        draftOriginRef.current = notePaste(draftOriginRef.current, e.clipboardData.getData("text"));
                        return;
                      }
                      if (classified.kind === "files") {
                        e.preventDefault();
                        if (classified.accompanyingText) {
                          const targetEl = e.currentTarget;
                          const inserted = insertTextAtSelection(
                            prompt,
                            classified.accompanyingText,
                            targetEl.selectionStart,
                            targetEl.selectionEnd
                          );
                          draftOriginRef.current = notePaste(draftOriginRef.current, classified.accompanyingText);
                          pendingCaretRef.current = { key: draftKey, caret: inserted.caret };
                          handlePromptChange(inserted.text);
                        }
                        if (classified.unreadableCount > 0) {
                          setMissingBytesKey(attachmentStripKey);
                        } else {
                          setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
                        }
                        enqueuePickedFiles(classified.files, "paste");
                        return;
                      }
                      draftOriginRef.current = notePaste(draftOriginRef.current, classified.preservedText);
                      setMissingBytesKey(attachmentStripKey);
                    }}
                    onKeyDown={(e) => {
                      const action = composerKeyAction(
                        { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, isComposing: e.nativeEvent.isComposing },
                        { running: composerRunning, hasText: Boolean(prompt.trim()), hasAttachments: hasSendable }
                      );
                      if (!action) return;
                      if (action === "restore-last") {
                        const last = [...messages].reverse().find((m) => m.role === "user" && m.content)?.content;
                        if (!last || prompt) return;
                        e.preventDefault();
                        handlePromptChange(last);
                        return;
                      }
                      e.preventDefault();
                      if (action === "stop") stopGeneration(activeThreadId);
                      else void handleSend(undefined, { steer: action === "steer" });
                    }}
                    className={`block max-h-[200px] ${calmThread ? "min-h-[34px]" : "min-h-[48px]"} w-full resize-none overflow-y-auto bg-transparent ${composerText} text-fg [field-sizing:content] placeholder:text-fg-3 focus:outline-none${tidyStreamHere ? " tidy-under" : ""}`}
                  />
                  {tidyRunning && tidyStreamHere && (
                    <TidyStreamField
                      key={tidyHere.startedAt}
                      stream={tidyStreamHere}
                      original={tidyHere.original}
                      whole={reduceMotion()}
                      scrollTop={tidyField.scrollTop}
                      limit={tidyField.limit}
                      onNeedHeight={growTidyField}
                      className={composerText}
                    />
                  )}
                  </div>
                  {calmThread && !jobPage && <div data-calm-plus className="flex min-w-0 items-center gap-[8px]">{renderComposerPlus()}</div>}
                  {tidyHere && !homeB && <TidyRow {...tidyRowProps} state={tidyHere} />}

                  <div data-composer-controls className={calmThread ? "flex items-center" : "flex items-center gap-1 px-2 pb-2"}>
                    {/* A job's own agent reads the message, so there is nothing to attach or pick. */}
                    {!calmThread && !phoneBar && !jobPage && renderComposerPlus()}
                    {!calmThread && !phoneBar && !jobPage && renderAgentBar()}

                    <div className={calmThread ? "ml-auto flex shrink-0 items-center gap-[12px]" : "ml-auto flex shrink-0 items-center gap-0.5"}>
                      {!calmThread && !phoneBar && <CopyFieldButton value={prompt} label="message" compact />}
                      {!jobPage && <ContextRing
                        {...(calmThread || phoneBar
                          ? { anchorOnly: phoneBar || !calmContextShown, open: calmContextOpen, onOpenChange: setCalmContextOpen, returnFocusTo: composerPlusButton }
                          : {})}
                        thread={activeThread}
                        selectedAgent={selectedAgent}
                        activeModel={activeAccountModel}
                        contextBudget={telemetry?.contextBudget ?? null}
                        hasMessages={messages.length > 0}
                        busy={busy}
                        compacting={compacting}
                        onCompactSession={handleCompactSession}
                        onResetSession={handleResetSession}
                      />}
                      {!phoneBar && (!calmThread || calmTidyShown) && <button
                        type="button"
                        // The field keeps the focus, and a phone its keyboard.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleStartTidy}
                        data-tidy-button
                        data-active={tidyRunning}
                        aria-label={tidyRunning ? (tidyHere?.phase === "streaming" && tidyHere.base ? "Tidy up is restructuring" : "Tidy up is cleaning") : "Tidy up this prompt"}
                        aria-keyshortcuts="Meta+Shift+U Control+Shift+U"
                        aria-disabled={!prompt.trim() || tidyRunning || undefined}
                        title={prompt.trim() ? `Tidy up (${tidyShortcutLabel()})` : `Tidy up: write something first (${tidyShortcutLabel()})`}
                        className="btn-icon btn-icon-sm !h-8 !w-8 aria-disabled:opacity-45 data-[active=true]:!bg-surface-selected data-[active=true]:!text-fg data-[active=true]:!opacity-100"
                      >
                        <Sparkles className="h-[17px] w-[17px]" />
                      </button>}
                      {calmThread && !jobPage && renderAgentBar()}
                      <VoiceButton
                        phone={phoneBar}
                        onTranscript={handleVoiceTranscript}
                        onError={showToast}
                        onBusyChange={setVoiceBusy}
                        workspaceId={activeWorkspaceId}
                        threadId={activeThreadId}
                      />
                      {sending ? (
                        <button
                          type="button"
                          disabled
                          aria-label="Sending message"
                          className={calmThread ? "calm-send" : "inline-flex h-8 w-8 items-center justify-center rounded-full bg-surface-selected text-fg-3"}
                        >
                          <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                        </button>
                      ) : composerRunning && !(phoneBar && (prompt.trim() || hasSendable)) ? (
                        <button
                          type="button"
                          disabled={!activeRunId || stopping}
                          onClick={() => stopGeneration(activeThreadId)}
                          aria-label={stopping ? "Stopping generation" : "Stop generation"}
                          title={stopping ? "Stopping…" : calmThread ? "Stop (Esc). ⏎ queues a follow-up, ⌘⏎ sends it now" : "Stop (Esc)"}
                          aria-keyshortcuts="Escape"
                          data-lit={calmThread && activeRunId && !stopping ? "true" : undefined}
                          className={calmThread ? "calm-send hit-44 press" : "hit-44 inline-flex h-8 w-8 items-center justify-center rounded-full bg-fg text-surface-canvas press hover:opacity-85 disabled:bg-surface-selected disabled:text-fg-3"}
                        >
                          {stopping ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden /> : <Square className="h-3 w-3 fill-current" aria-hidden />}
                        </button>
                      ) : (
                        <button
                          type="submit"
                          onMouseDown={phoneBar ? e => e.preventDefault() : undefined}
                          disabled={(!prompt.trim() && !hasSendable) || awaitingHistory || blockedClaude || blockedEngine || filesBlockedByEngine}
                          aria-label={phoneBar && composerRunning ? "Queue follow-up" : "Send message"}
                          // Wake the Taptic Engine at touch-down, so the send haptic lands on time.
                          onPointerDown={e => { if (phoneBar && e.isPrimary) e.preventDefault(); prepareHaptic("send"); }}
                          data-lit={calmThread && (prompt.trim() || hasSendable) && !awaitingHistory && !blockedClaude && !blockedEngine && !filesBlockedByEngine ? "true" : undefined}
                          className={calmThread ? "calm-send hit-44 press" : "hit-44 inline-flex h-8 w-8 items-center justify-center rounded-full bg-fg text-surface-canvas press hover:opacity-85 disabled:bg-surface-selected disabled:text-fg-3 disabled:opacity-100"}
                        >
                          <ArrowUp className="h-4 w-4" strokeWidth={2.25} />
                        </button>
                      )}
                    </div>
                  </div>
                </form>
                )}
                {/* Home B: Tidy up's row under the bar, so the bar keeps its place (slice 10e). */}
                {!nativeComposer && tidyHere && homeB && <TidyRow {...tidyRowProps} state={tidyHere} />}
              </div>
            </footer>
          </>
        )}
      </div>

      {/* Right inspector from 1024 px: pushes the thread at ≥ 1100 px, overlays below (ADR 0048 D1). */}
      {inspectorLayoutMode !== "sheet" && (
        <InspectorShell
          open={inspectorWanted}
          covered={Boolean(stage.file)}
          file={stage.file && stageBeside ? { ...stage.slot, content: <Suspense fallback={null}><LazyStage stage={stage} over={false} marks={fileMarks.here} showToast={showToast} /></Suspense> } : null}
          onSettled={stage.settled}
          width={inspector.width}
          layout={inspectorLayoutMode}
          animate={inspector.animate}
          onResize={inspector.resize}
          onResizeEnd={inspector.resizeEnd}
        >
          {renderInspector((pointer) => {
            const ret = returnPointRef.current;
            clearInspectorSource();
            inspector.setOpen(false, pointer ? "pointer" : "keyboard");
            if (!pointer && ret) {
              requestAnimationFrame(() => restoreReturnPoint(ret, scopeKey({ workspaceId: activeWorkspaceId, threadId: activeThreadId })));
            }
          })}
        </InspectorShell>
      )}

      {/* iPad & iPhone: left drawer (companies + threads) */}
      <Dialog.Root open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-[var(--scrim)] min-[900px]:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            onCloseAutoFocus={restorePhoneFocus(false)}
            // Escape in an inline field (thread rename) cancels the edit, not the drawer.
            onEscapeKeyDown={(e) => {
              if ((e.target as HTMLElement | null)?.closest?.("[data-escape-local]")) e.preventDefault();
            }}
            className="anim-drawer-left safe-pt fixed inset-y-0 left-0 z-50 w-[300px] max-w-[86vw] bg-surface-sidebar shadow-[var(--shadow-elevated)] min-[900px]:hidden"
          >
            <Dialog.Title className="sr-only">Companies and threads</Dialog.Title>
            {renderSidebar({ collapsed: false })}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* iPhone bottom sheet / iPad right sheet: the Session overview and its drill-ins */}
      <Dialog.Root open={mobileInspectorOpen} onOpenChange={setMobileInspectorOpen} modal={!inspectorSheetRoot}>
        <Dialog.Portal container={inspectorSheetRoot ?? undefined}>
          {!inspectorSheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-[var(--scrim)] lg:hidden" />}
          <Dialog.Content
            aria-describedby={undefined}
            onCloseAutoFocus={restorePhoneFocus(true)}
            // In the iPhone app's native sheet the thread behind stays usable: a touch there closes nothing.
            onInteractOutside={inspectorSheetRoot ? (e) => e.preventDefault() : undefined}
            className={
              inspectorSheetRoot
                ? "native-sheet-content"
                : "anim-sheet fixed inset-x-0 bottom-0 z-50 flex h-[86dvh] flex-col overflow-hidden rounded-t-2xl bg-surface-sidebar shadow-[var(--shadow-elevated)] md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[380px] md:rounded-none md:border-l md:border-hairline md:pt-[env(safe-area-inset-top)] lg:hidden"
            }
          >
            {!inspectorSheetRoot && <SheetGrabber className="shrink-0 md:hidden" />}
            <Dialog.Title className="sr-only">Inspector</Dialog.Title>
            <div className="min-h-0 flex-1">{renderInspector(closeMobileInspector)}</div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Suspense fallback={null}>
        {diffDrawerOpen && (
          <LazyDiffDrawer
            calmReview={workspaceHome}
            open={diffDrawerOpen}
            onOpenChange={setDiffDrawerOpen}
            workspaceId={activeWorkspaceId}
            workspaceName={activeWorkspace.name}
            threadId={activeThreadId}
            threadTitle={activeThread?.title}
            initialFilePath={diffInitialFile}
            onReview={activeThread && !activeThread.autoRunId && !busy && reviewEngine ? () => reviewDiffWith(reviewEngine) : undefined}
            reviewWith={reviewEngine ? engineName(reviewEngine) : undefined}
            reviewNote={reviewNote ?? (activeThread && !activeThread.autoRunId && !busy && !reviewEngine ? "No engine can review this right now." : undefined)}
            key={JSON.stringify([activeWorkspaceId, activeThreadId])}
            status={gitStatus}
            statusError={gitError}
            reload={reloadThreadChanges}
            onAfterMutate={async () => {
              await refreshAll();
            }}
          />
        )}

        {commandOpen && (
          <LazyCommandPalette
            discovery={calmUi}
            returnTarget={paletteInvoker.current}
            open={commandOpen}
            onOpenChange={setCommandOpen}
            commands={commands}
            workspaces={workspaces}
            threads={visibleThreads}
            chainId={commandChain}
            onChainId={setCommandChain}
            onSelectThread={(thread) => void handleSelectThread(thread)}
            onOpenPassage={openPassage}
            activeThread={viewMode === "thread" ? activeThread : null}
            onStartChain={(preset, goal) => void handleStartChain(preset, goal)}
          />
        )}

        {craftLabOpen && <LazyCraftLabPanel open={craftLabOpen} onClose={() => setCraftLabOpen(false)} />}

        {/* Point-and-note (ADR 0048 A7): ⌥-click, or a two-finger long press on iPhone */}
        <PointNoteLayer
          view={viewMode === "thread" ? `${activeWorkspace.name}${activeThread ? ` / ${activeThread.title}` : ""}` : "Home"}
        />

        {mascotLabAllowed && mascotLabOpen && (
          <LazyMascotLabModal
            open={mascotLabOpen}
            onOpenChange={setMascotLabOpen}
          />
        )}

        <BrainOverlays captureModalOpen={captureModalOpen} setCaptureModalOpen={setCaptureModalOpen} activeWorkspaceId={activeWorkspaceId} activeWorkspace={activeWorkspace} captureDraft={captureDraft} loadWorkspaceDetails={loadWorkspaceDetails} activeThreadId={activeThreadId} showToast={showToast} decisionModalOpen={decisionModalOpen} setDecisionModalOpen={setDecisionModalOpen} decisionModalTopic={decisionModalTopic} decisionsSource={decisionsSource} distillSheetOpen={distillSheetOpen} setDistillSheetOpen={setDistillSheetOpen} reviewLoadSeqRef={reviewLoadSeqRef} setReviewSheetTarget={setReviewSheetTarget} reviewSheetTarget={reviewSheetTarget} workspaces={workspaces} reviewItems={reviewItems} openReviewForScope={openReviewForScope} setPendingReviewItems={setPendingReviewItems} setWorkspaces={setWorkspaces} activeWorkspaceIdRef={activeWorkspaceIdRef} activeThreadIdRef={activeThreadIdRef} viewModeRef={viewModeRef} mountHistory={mountHistory} mainScrollRef={mainScrollRef} navigateToHistory={navigateToHistory} threadsRef={threadsRef} pendingJumpMessageRef={pendingJumpMessageRef} handleSelectThread={handleSelectThread} />

        {(markdownFile || (inspectorItemExpanded && inspectorItem?.kind === "file" && itemMatchesScope(inspectorItem, activeWorkspaceId, activeThreadId))) && (
          <LazyMarkdownFileSheet
            target={markdownFile ?? { relPath: (inspectorItem as { relPath: string }).relPath, absPath: (inspectorItem as { absPath: string }).absPath }}
            workspaceId={activeWorkspaceId}
            threadId={activeThreadId}
            hasDiff={(p) => scopeWithFile(p, changesRef.current) !== null}
            initialMode={!markdownFile && inspectorItem?.kind === "file" ? inspectorItem.mode : undefined}
            initialScrollTop={!markdownFile && inspectorItem?.kind === "file" ? inspectorItem.scrollTop : undefined}
            onStateChange={!markdownFile ? (st) => setInspectorItem((prev) => prev?.kind === "file" ? { ...prev, mode: st.mode, scrollTop: st.scrollTop } : prev) : undefined}
            onClose={() => {
              if (markdownFile) setMarkdownFile(null);
              else setInspectorItemExpanded(false);
            }}
            onOpenDiff={(p) => {
              setMarkdownFile(null);
              setInspectorItemExpanded(false);
              openChanges(p, scopeWithFile(p, changesRef.current) ?? undefined);
            }}
            onStartThread={(text, title) => {
              setMarkdownFile(null);
              void handleNewThread(activeWorkspaceId, {
                draft: text,
                title,
                agent: activeThread ? getAgentForThread(activeThread) : undefined
              });
            }}
            onUseInComposer={(text) =>
              handleEditResend(
                (draftsByThreadRef.current[draftKeyRef.current] ?? "").trim()
                  ? `${(draftsByThreadRef.current[draftKeyRef.current] ?? "").trimEnd()}\n\n${text}`
                  : text
              )
            }
          />
        )}

        {workspaceHome && workspaceRoute && !booting && <MacInbox {...hubProps} route={workspaceRoute} position={inboxPosition}
          asPage={projectsShown}
          phone={phone ? {
            discovery: commands.filter(c => ["settings", "tidy-prompt", "hand-off", "transcript-detail"].includes(c.id)).map(c => ({
              ...c, run: () => { setWorkspaceRoute(null); c.run("pointer"); }
            })),
            drawer: () => { setWorkspaceRoute(null); setMobileNavOpen(true); },
            search: () => { setWorkspaceRoute(null); setCommandOpen(true); },
            inspector: () => { setWorkspaceRoute(null); setMobileInspectorOpen(true); }
          } : undefined}
          navigate={setWorkspaceRoute} error={error} onArchive={handleArchiveThread} currentWorkspaceId={activeWorkspaceId}
          onHealth={()=>openInspector("health")} recent={briefRecent} verdict={morning.verdict}
          onUsage={usageAvailable ? () => setUsageOpenSignal(n => n+1) : undefined}
          onReadBrief={openMorningBrief} onDismissFailure={dismissFailure}
        />}
        {projectSheetId && (viewMode === "hub" || calmUi) && (
          <ProjectThreadsSheet
            workspaceId={projectSheetId}
            workspaceName={workspaces.find((w) => w.id === projectSheetId)?.name ?? "Project"}
            threads={visibleThreads}
            queues={statusQueue}
            onOpenThread={(t) => {
              setProjectSheetId(null);
              void handleSelectThread(t);
            }}
            onNewThread={() => {
              const id = projectSheetId;
              setProjectSheetId(null);
              void handleNewThread(id);
            }}
            onClose={() => setProjectSheetId(null)}
          />
        )}

        {proofSheet}

        {(previewOutput || (inspectorItemExpanded && inspectorItem?.kind === "report" && itemMatchesScope(inspectorItem, activeWorkspaceId, activeThreadId))) && (
          <LazyOutputPreviewModal
            output={previewOutput ?? (inspectorItem as { output: RunOutputRecord }).output}
            initialMode={!previewOutput && inspectorItem?.kind === "report" ? inspectorItem.mode : undefined}
            initialScrollTop={!previewOutput && inspectorItem?.kind === "report" ? inspectorItem.scrollTop : undefined}
            onStateChange={!previewOutput ? (st) => setInspectorItem((prev) => prev?.kind === "report" ? { ...prev, mode: st.mode, scrollTop: st.scrollTop } : prev) : undefined}
            onClose={() => {
              if (previewOutput) setPreviewOutput(null);
              else setInspectorItemExpanded(false);
            }}
            onDelete={removeOutput}
            onReturnFocus={filesInReply && previewOutput ? () => previewOpener.current?.focus({ preventScroll: true }) : undefined}
          />
        )}
      </Suspense>
      <AttachmentInputs destinationPrompt={destinationPrompt} attachmentsEnabled={attachmentsEnabled} heavySendPrompt={heavySendPrompt} mobileUploadPrompt={mobileUploadPrompt} photosInputRef={photosInputRef} setMissingBytesKey={setMissingBytesKey} attachmentStripKey={attachmentStripKey} enqueuePickedFiles={enqueuePickedFiles} cameraInputRef={cameraInputRef} filesInputRef={filesInputRef} reselectInputRef={reselectInputRef} reselectItemIdRef={reselectItemIdRef} handleReselectFile={handleReselectFile} />
    </div>
    </OpenFileContext.Provider>
    </OutputDelete.Provider>
  );
}
