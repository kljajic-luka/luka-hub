import { InspectorPanel } from "./components/InspectorPanel.tsx";
import { ChangesReview } from "./components/inspector/ChangesReview.tsx";
import { useChanges } from "./hooks/useChanges.ts";
import { isPartial, totalsLabel, totalsText } from "./utils/reviewRows.ts";
import { activeScope, liveScope, scopeWithFile, selectScope, turnSaved, type ChangesScope } from "./utils/changesReview.ts";
import { createPortal } from "react-dom";
import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  ArrowDown,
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
  Square,
  SquarePen,
  Sparkles,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from "react";
import {
  ApiError,
  captureContext,
  collectResearchRun,
  compactThreadSession,
  createProject,
  createThread,
  deleteOutput,
  deleteThread,
  distillThread,
  ensureWorktree,
  errorCode,
  fetchAttachmentDraft,
  fetchBrainSyncStatus,
  fetchContext,
  fetchDecisions,
  fetchGrokPending,
  fetchPersonas,
  fetchLessons,
  fetchMeWithPolicy,
  fetchOutputs,
  outputAvailable,
  fetchResearchRuns,
  fetchReviewItems,
  fetchTelemetry,
  fetchThread,
  fetchThreads,
  fetchWorkspaces,
  getSavedToken,
  packGrokPrompt,
  fetchGrokSafePack,
  pollGrokDrop,
  previewAttachmentSend,
  queueFollowUp,
  registerWorkspace,
  removeFollowUp,
  takeBackFollowUp,
  updateWorkspaceColor,
  updateWorkspaceRoles,
  resetThreadSession,
  setSavedToken,
  stopThreadBaton,
  cancelRun,
  fetchActiveRun,
  fetchRunActivity,
  markThreadReviewed,
  postThreadStatus,
  streamChat,
  streamRun,
  submitGrokReply,
  switchThreadCapacity,
  reportTidyOutcome,
  streamTidy,
  triggerBrainSync,
  updateThread,
  updateThreadBaton,
  followAutoRuns,
  reportFindingExposure,
  reportNotificationPresence,
  steerAutoRun,
  addJobDetail,
  fetchAutoRunFix,
  handAutoRunToThread,
  reportFriction
} from "./api.ts";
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
import type { CaptureDraft } from "./components/CaptureModal.tsx";
import { HandoffSeamBar } from "./components/HandoffSeamBar.tsx";
import { sendTargets } from "./utils/sendTargets.ts";
import { isUsageLimitStop, wallTargetFor } from "./utils/quotaWall.ts";
import { BatonStrip } from "./components/BatonStrip.tsx";
import { ThreadStatePanel } from "./components/ThreadStatePanel.tsx";
import { ChainStrip } from "./components/ChainStrip.tsx";
import { MacInbox } from "./components/MacInbox.tsx";
import type { MacRoute, InboxPosition } from "./components/MacProjects.tsx";
import { homeStateSummary } from "./utils/homeState.ts";
import { CompanyHub, type CompanyHubProps } from "./components/CompanyHub.tsx";
import { ContextRing } from "./components/ContextRing.tsx";
import { InspectorShell } from "./components/inspector/InspectorShell.tsx";
import { markLastFlourish, noteTyping } from "./motion/governor.ts";
import { withHeaderTransition } from "./motion/viewTransition.ts";
import { useSpringSize } from "./motion/useSpringSize.ts";
import { useInspectorLayout, useInspectorShell } from "./components/inspector/useInspectorShell.ts";
import type { InspectorView } from "./utils/inspectorPrefs.ts";
import { SayBackCard } from "./components/SayBackCard.tsx";
import { emptyDraftOrigin, notePaste, turnProvenance, type DraftOrigin, type TurnProvenance } from "./utils/turnProvenance.ts";
import { changesSummary, contextSummary, healthSummary } from "./utils/inspectorOverview.ts";
import { contextBreakdown, feedbackPrompt, filesReadTokens, loadedMemoryFiles } from "./utils/contextBreakdown.ts";
import { LineTotals } from "./components/LineTotals.tsx";
import { HomeSoot } from "./mascot/homeSoot.ts";
import { LivingBuddy } from "./components/LivingBuddy.tsx";
import { MessageList } from "./components/MessageList.tsx";
import { useAutoRunPage } from "./hooks/useAutoRunPage.ts";
import { useThreadScrollLock } from "./hooks/useThreadScrollLock.ts";
import { nextNeedsYou, postNeedsYouBadge, statusQueues } from "./utils/needsYou.ts";
import { useRunActivity } from "./hooks/useRunActivity.ts";
import { POLL_RUNS_EVENT } from "./utils/runActivity.ts";
import { composerKeyAction } from "./utils/composerKeys.ts";
import { composerPlaceholder } from "./utils/composerPlaceholder.ts";
import { ClaudeRecovery, useClaudeConnection } from "./components/ClaudeConnection.tsx";
import {
  focusNativeComposer,
  hasNativeComposer,
  postNativeAttachmentPicker,
  type NativeAttachedFilePayload,
  type NativeAttachmentSource
} from "./utils/nativeComposer.ts";
import { useNativeSheet, useNativeThreadBack, usePrewarmNativeSheet } from "./hooks/useNativeSheet.ts";
import { calmPhoneSupported, hasNativeSheet } from "./utils/nativeSheet.ts";
import { isIphoneApp, readLeftAt, reopenLimitMs, reopensOnHome, writeLeftAt } from "./utils/reopenRule.ts";
import { ProjectThreadsSheet } from "./components/ProjectThreadsSheet.tsx";
import { NativeComposerDock } from "./components/composer/NativeComposerDock.tsx";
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
import {
  HeavySendDialog,
  MobileUploadConfirmDialog,
  type HeavySendPromptState,
  type MobileUploadPromptState
} from "./components/composer/AttachmentReviewDialogs.tsx";
import {
  buildAttachmentCostHint,
  extractHeavySendError,
  isHeavySendApprovalValid
} from "./utils/attachmentReview.ts";
import {
  countDraggedFilesHint,
  createDropEventDeduper,
  createDropZoneState,
  dropZoneReducer,
  extractDroppedFiles,
  hasFileDragPayload,
  shouldAcceptDrop,
  type DropZoneAction
} from "./utils/attachmentDrop.ts";
import {
  flushTargetInTurn as flushAttachmentDraftTarget,
  getOrCreateAttachmentDeviceId,
  getOrCreatePreThreadKey,
  getOutboxEntry,
  promotePreThread,
  queueDraftSave as queueAttachmentDraftSave,
  resetPreThreadKey
} from "./utils/attachmentDraftSync.ts";
import {
  attachmentSendLabel,
  filterPictureSecretApprovals,
  pictureSecretApprovalsFromReceipts,
  planAttachmentSend,
  removeSentTiles,
  type AttachmentSendFiles,
  type AttachmentSendPlan
} from "./utils/attachmentSend.ts";
import { isPreviewBlockStale } from "./utils/attachmentPages.ts";
import { PICTURE_READING_MAX_RETRIES, PICTURE_READING_RETRY_MS, isReadingPictures } from "./utils/attachmentPictures.ts";
import { appendWords, screenshotChips, type ScreenshotChip } from "./utils/screenshotChips.ts";
import {
  classifyClipboardPaste,
  decodeBase64ToFile,
  insertTextAtSelection,
  unavailableSourceMessage,
  type AttachmentIntakeSource
} from "./utils/attachmentIntake.ts";
import {
  addPlaceholderTiles,
  cancelTileUpload,
  clearStrip,
  closeTileViewer,
  createAttachmentStripFixtures,
  createEmptyStripState,
  dismissUndo,
  moveTileByDelta,
  openTileViewer,
  removeTile,
  reorderTile,
  retryTile,
  revokePreviewUrls,
  syncStripWithServerDraft,
  undoRemoveTile,
  updateTileInPlace,
  type AttachmentStripState,
  type StripTransitionResult
} from "./utils/attachmentTileStrip.ts";
import {
  createAttachmentUploadManager,
  type AttachmentUploadManager
} from "./utils/attachmentUploader.ts";
import {
  addMissingTiles,
  draftFilesSignature,
  filesToSend,
  HELD_RETRY_MS,
  isTakenElsewhere,
  joinDraftTexts,
  mergeStoredFollowUps,
  OTHER_DEVICE_GRACE_MS,
  putTilesFirst,
  requestBefore,
  retrySendId,
  sameMessage,
  tilesFromReceipts,
  type QueuedPrompt
} from "./utils/followUps.ts";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.tsx";
import { AutoRunGlanceControl, type AutoRunSeed } from "./components/AutoRunCard.tsx";
import { AutoRunPage } from "./components/AutoRunPage.tsx";
import { useReloadOnNewBuild } from "./components/HubUpdateCard.tsx";

const LazyCaptureModal = lazy(() =>
  import("./components/CaptureModal.tsx").then((m) => ({ default: m.CaptureModal }))
);
const LazyCommandPalette = lazy(() =>
  import("./components/CommandPalette.tsx").then((m) => ({ default: m.CommandPalette }))
);
const LazyDecisionHistoryModal = lazy(() =>
  import("./components/DecisionHistoryModal.tsx").then((m) => ({ default: m.DecisionHistoryModal }))
);
const LazyDiffDrawer = lazy(() =>
  import("./components/DiffDrawer.tsx").then((m) => ({ default: m.DiffDrawer }))
);
const LazyDistillReviewSheet = lazy(() =>
  import("./components/DistillReviewSheet.tsx").then((m) => ({ default: m.DistillReviewSheet }))
);
const LazyContextDetail = lazy(() =>
  import("./components/inspector/ContextDetail.tsx").then((m) => ({ default: m.ContextDetail }))
);
const LazyCraftLabPanel = lazy(() =>
  import("./components/CraftLabPanel.tsx").then((m) => ({ default: m.CraftLabPanel }))
);
const LazyMascotLabModal = lazy(() =>
  import("./components/MascotLabModal.tsx").then((m) => ({ default: m.MascotLabModal }))
);
const LazyMarkdownFileSheet = lazy(() =>
  import("./components/MarkdownFileSheet.tsx").then((m) => ({ default: m.MarkdownFileSheet }))
);
const LazyOutputPreviewModal = lazy(() =>
  import("./components/OutputPreviewModal.tsx").then((m) => ({ default: m.OutputPreviewModal }))
);
import type {
  AccountAgentId,
  ActiveChainState,
  AutoRunState,
  AuthIdentity,
  BrainSyncResult,
  BrainSyncStatus,
  ContextPayload,
  DecisionRecord,
  DiscoveredRepo,
  HandoffIntentMode,
  HandoffOptions,
  PersonaEngine,
  PersonaInfo,
  GrokRequestRecord,
  KickoffPlanData,
  LessonRecord,
  PendingReviewSummary,
  ProjectColor,
  ResearchRunRecord,
  ReviewItemRecord,
  RoleSourceView,
  RunOutputRecord,
  RunSnapshot,
  RunSnapshotWithState,
  StreamEvent,
  TelemetryPayload,
  ThreadBatonState,
  ThreadMessage,
  ThreadMode,
  ThreadRecord,
  ThreadWorktreeSummary,
  TwoStepChainPreset,
  WorkspaceRolePaths,
  WorkspaceWithMeta,
  WorkspaceKind
} from "./types.ts";
import type { AttachmentDraftTargetInput, AutoRunLink, ThreadStatusView, UnseenThreadUpdate } from "./api.ts";
import type { EffortLevel } from "./types.ts";
import {
  buildKickoffBuildPrompt,
  pickCodingTeammate
} from "./utils/dayOne.ts";
import { toggleCalmUi, useCalmUi } from "./utils/calmUi.ts";
import { REPLY_HANDOFF_EVENT } from "./components/calm/ReplyActions.tsx";
import { installSoundsBridge, playSound, setSoundsEnabled, soundsEnabled } from "./utils/sounds.ts";
import {
  capacityBanner,
  capacityTrigger,
  loadDismissedCapacityKeys,
  rankCapacityOptions,
  saveDismissedCapacityKeys,
  type CapacityOption
} from "./utils/capacity.ts";
import { copyToClipboard, getAgentVisual, resolveThreadContextUsage } from "./utils/format.ts";
import { isMarkdownPath } from "./utils/markdownFile.ts";
import { handOffReply } from "./utils/handoff.ts";
import { loadComposerDrafts, saveComposerDrafts } from "./utils/composerDrafts.ts";
import { DraftDestinationDialog, type DestinationPromptState } from "./components/composer/DraftDestinationDialog.tsx";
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
import {
  markDistillOfferDismissed,
  markThreadDistilled,
  readDistillOfferState,
  shouldOfferDistill
} from "./utils/distillOffer.ts";
import {
  getNotificationPermission,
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
import type { CommandSource } from "./commands/appCommands.ts";
import { useAppCommands } from "./hooks/useAppCommands.ts";
import { useMediaQuery } from "./hooks/useMediaQuery.ts";
import { useNativeSidebar } from "./hooks/useNativeSidebar.ts";
import { useTitlebarRow } from "./hooks/useTitlebarRow.ts";
import { nextDensity } from "./utils/turnAnatomy.ts";
import { CHAIN_PRESETS } from "./utils/format.ts";
import { answersPromptKey } from "./utils/questionCard.ts";
import { DensityToggle } from "./components/thread/DensityToggle.tsx";
import { ThreadTitleMenu } from "./components/calm/ThreadTitleMenu.tsx";
import { CalmStatus, CalmStatusHostsContext, type CalmStatusHosts } from "./components/calm/CalmStatus.tsx";
import { HomeSlotLine, HomeStory } from "./components/calm/HomeStory.tsx";
import { homeStory, type HomeStoryCommand } from "./utils/homeStory.ts";
import { WAIT_CALM_QUIET_MS } from "./utils/waitingTimeline.ts";
import { usageSignal } from "./utils/usageWarning.ts";
import { calmStatus } from "./utils/calmStatus.ts";
import { composeReturn, returnAnimates, type ReturnOutcome } from "./utils/returnResult.ts";
import { useReturnResult } from "./utils/useReturnResult.ts";
import { showCalmContext, showCalmTidy } from "./utils/calmBar.ts";
import { bannerRepeatsCard } from "./utils/calmRecovery.ts";
import { applyTabPresence, deriveTabPresence } from "./utils/tabPresence.ts";
import {
  mergeActiveRunLists,
  mergeFetchedMessagesWithLive,
  type ActiveThreadRun
} from "./utils/threadSessions.ts";
import { SheetGrabber } from "./components/SheetGrabber.tsx";
import { reduceMotion } from "./utils/a11yFlags.ts";
import { coerceTidyFrameChoice, type TidyFrameChoice } from "@luka-ai-hub/core/tidyFrame";
import {
  withImageMode,
  withImageSize,
  withSelectedPages,
  type AttachmentDraftItem,
  type AttachmentDraftRecord,
  type AttachmentImageSize,
  type AttachmentPictureMode,
  type AttachmentSendItemInput,
  type AttachmentSendPreview,
  type MessageAttachmentReceipt,
  type QueuedFollowUp
} from "@luka-ai-hub/core/attachments";

const LAST_THREAD_KEY = "luka_last_thread_id";
/** Voice notes this long get a Tidy-up offer (ADR 0021). */
const VOICE_TIDY_MIN_WORDS = 25;
/** The message field's type and padding; Tidy up's stream lies over it with the same ones. */
const COMPOSER_TEXT = "px-4 pb-1 pt-3.5 text-input leading-[1.5] sm:text-title";
/** Who a failed turn can be handed to from its card. Codex stays a choice made in the picker. */
const RECOVERY_HANDOFF_TARGETS = ["claude", "antigravity"] as const;

/** Home B's one hint, word for word (ADR 0067). */
const HOME_PLACEHOLDER = "Describe a task or ask a question";
/** Soot's pose for Home B's story: the raised hand only for Needs you. */
const HOME_POSE = { idle: "idle", needs: "waiting", failed: "dizzy", working: "thinking" } as const;
/** The calm bar's one-line field: 15 px text, 34 px tall like the buttons beside it. */
const CALM_COMPOSER_TEXT = "px-0 py-[6px] text-title leading-[22px]";
const THEME_KEY = "luka_hub_theme";

function updateStripMapForKey(
  key: string,
  apply: (cur: AttachmentStripState) => StripTransitionResult,
  stripsRef: { current: Record<string, AttachmentStripState> },
  setStrips: Dispatch<SetStateAction<Record<string, AttachmentStripState>>>
): void {
  const current = stripsRef.current[key] ?? createEmptyStripState();
  const { state: next, revokedUrls } = apply(current);
  if (revokedUrls.length > 0) revokePreviewUrls(revokedUrls);
  if (next === current) return;
  const nextMap = { ...stripsRef.current };
  if (next.tiles.length === 0 && !next.undo && !next.viewerItemId) {
    delete nextMap[key];
  } else {
    nextMap[key] = next;
  }
  stripsRef.current = nextMap;
  setStrips(nextMap);
}

interface SendDraft {
  target: AttachmentDraftTargetInput;
  /** The revision that holds exactly this text and these files. The hub gives it to one message only. */
  revision?: number;
  /** Set only when the draft could not move into the new thread. */
  preThreadKey?: string;
}

/** The draft as Send found it. Anything but `ok` sends nothing and says why. */
type FlushedDraft =
  | ({ status: "ok" } & SendDraft)
  | { status: "taken"; draft: AttachmentDraftRecord | null }
  | { status: "changed"; draft: AttachmentDraftRecord }
  | { status: "failed"; message: string };

const newTileId = () => `itm_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

function pendingBatch(messages: readonly ThreadMessage[]) {
  const latest = messages.findLast(m => m.role === "user" || m.role === "assistant");
  const meta = latest?.metadata;
  return latest?.role === "assistant" && meta?.questions?.length && !meta.questionAnswers &&
    !meta.questionSupersededBy && !meta.error && !meta.interrupted && !meta.cancelled ? latest : undefined;
}

function pendingQuestionCount(messages: readonly ThreadMessage[]): number {
  return pendingBatch(messages)?.metadata?.questions?.length ?? 0;
}

function getInitialTheme(): "dark" | "light" {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage errors
  }
  try {
    if (window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  } catch {
    // matchMedia unavailable
  }
  return "dark";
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

/** `?attachmentFixtures=1` shows sample files on the strip, for screenshots. */
const showsAttachmentFixtures = () =>
  typeof window !== "undefined" && new URLSearchParams(window.location.search).get("attachmentFixtures") === "1";

export function App() {
  useMobileViewport();
  const canAutoReloadRef = useRef(true);
  // ADR 0028: only reload stale build when idle and no unsaved composer drafts exist.
  useReloadOnNewBuild(() => canAutoReloadRef.current);
  const [openedBriefDate, setOpenedBriefDate] = useState(() => briefDateFromSearch(window.location.search));
  // A dated brief or a project push opens Home rather than the last thread.
  const [openedProject] = useState(() => projectFromSearch(window.location.search));
  const opensOnHome = Boolean(openedBriefDate || openedProject);
  // Auto-runs (ADR 0065): live state over SSE; a push opens the card with ?autoRuns=1. The flag
  // and "Queue as Auto Run" open it on its input (`autoRunSeed`).
  const [autoRunState, setAutoRunState] = useState<AutoRunState | null>(null);
  const [autoRunSheetOpen, setAutoRunSheetOpen] = useState(
    () => new URLSearchParams(window.location.search).get("autoRuns") === "1"
  );
  const [autoRunSeed, setAutoRunSeed] = useState<AutoRunSeed | null>(null);
  const openAutoRunInput = useCallback((job?: { note: string; origin: { threadId: string; messageId: string } }) => {
    setAutoRunSeed({ nonce: Date.now(), ...(job ?? {}) });
    setAutoRunSheetOpen(true);
  }, []);
  // The card's "Sign in" (no agent is signed in) opens the usage popover.
  const [usageOpenSignal, setUsageOpenSignal] = useState(0);
  // Where the running turn draws its one step, in the calm status slot (ADR 0066 decision 2).
  const [calmHosts, setCalmHosts] = useState<CalmStatusHosts>({ step: null, stall: null });
  const [calmContextOpen, setCalmContextOpen] = useState(false);
  // Calm UI: which failed turn's card has its hand-off details open, and who would continue.
  const [recoveryHandoffOpen, setRecoveryHandoffOpen] = useState<{ messageId: string; target: (typeof RECOVERY_HANDOFF_TARGETS)[number] } | null>(null);
  const narrow = useMediaQuery("(max-width: 899.98px)");
  const phoneWidth = useMediaQuery("(max-width: 767.98px)");
  const calmUi = useCalmUi();
  const phone = calmUi && phoneWidth && calmPhoneSupported();
  // Home and its sheets keep one editor and the same command owners on both surfaces.
  const workspaceHome = calmUi && (!narrow || phone);
  const [reopenHome] = useState(
    () => isIphoneApp() && !threadIdFromSearch(window.location.search) && reopensOnHome(readLeftAt(), Date.now(), reopenLimitMs(), null, phone)
  );
  const initialSavedThreadId = useMemo(
    () => (opensOnHome ? null : (threadIdFromSearch(window.location.search) ?? (reopenHome ? null : getSavedLastThreadId()))),
    [opensOnHome, reopenHome]
  );
  const [theme, setTheme] = useState<"dark" | "light">(getInitialTheme);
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
    Record<string, { status: "loading" } | { status: "error"; message: string } | undefined>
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

  const [contextData, setContextData] = useState<ContextPayload | null>(null);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [lessons, setLessons] = useState<LessonRecord[]>([]);
  const [decisionsSource, setDecisionsSource] = useState<RoleSourceView | null>(null);
  const [lessonsSource, setLessonsSource] = useState<RoleSourceView | null>(null);
  const [reviewItems, setReviewItems] = useState<ReviewItemRecord[]>([]);
  const [outputs, setOutputs] = useState<RunOutputRecord[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(null);
  // One selected comparison per thread. The badge, overview and review all read it (ADR 0058).
  const [scopeByThread, setScopeByThread] = useState<Record<string, ChangesScope>>({});
  const [mainFolderByThread, setMainFolderByThread] = useState<Record<string, boolean>>({});
  const changesScope = activeScope(activeThreadId ? scopeByThread[activeThreadId] : undefined, activeThreadId);
  const changesEnabled = workspaces.some(w => w.id === activeWorkspaceId && w.kind === "repo") && viewMode === "thread";
  const threadChanges = useChanges(
    activeWorkspaceId, activeThreadId, threads.find(t => t.id === activeThreadId)?.worktreePath ?? null,
    changesEnabled, changesScope === "branch"
  );
  const { gitStatus, gitError } = threadChanges;
  // The main folder has its own publication. Switching to it replaces the whole selection.
  const mainFolder = Boolean(activeThreadId && mainFolderByThread[activeThreadId] && changesScope === "uncommitted");
  const mainChanges = useChanges(activeWorkspaceId, null, null, changesEnabled && mainFolder);
  const shownChanges = mainFolder ? mainChanges : threadChanges;
  const reloadChanges = shownChanges.reload;
  const lookAtChanges = shownChanges.look;
  const reloadThreadChanges = threadChanges.reload;
  const changesRef = useRef(threadChanges.changes);
  changesRef.current = threadChanges.changes;
  const selectedChanges = useMemo(
    () => selectScope(changesScope, shownChanges.changes, shownChanges.error), [changesScope, shownChanges.changes, shownChanges.error]);
  const [brainSyncStatus, setBrainSyncStatus] = useState<BrainSyncStatus | null>(null);
  const [lastBrainSyncResult, setLastBrainSyncResult] = useState<BrainSyncResult | null>(null);
  const [brainSyncBusy, setBrainSyncBusy] = useState(false);

  const [globalError, setGlobalError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "info" | "error" } | null>(null);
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
  useSpringSize(sidebarRef, sidebarCollapsed ? (nativeSidebar.native ? 0 : 56) : sidebarWidth, sidebarCollapsed);
  // The inspector (ADR 0048 D1): open state, width and view remembered per project.
  const inspector = useInspectorShell(activeWorkspaceId);
  const inspectorLayoutMode = useInspectorLayout();
  const desktopInspectorOpen = inspector.open && inspectorLayoutMode !== "sheet";
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  /** The iPhone app's project sheet: a project's threads and New thread. */
  const [projectSheetId, setProjectSheetId] = useState<string | null>(null);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  usePrewarmNativeSheet();
  const restorePhoneFocus = (inspector: boolean) => (event: Event) => {
    if (!phone) return;
    event.preventDefault();
    if (document.querySelector('[role="dialog"][data-state="open"]')) return;
    const target = homeB ? '[aria-label="Open projects and threads"]' :
      inspector ? '[aria-label^="Open inspector"]' : '[data-craft="title-menu"]';
    document.querySelector<HTMLElement>(target)?.focus({preventScroll:true});
  };
  const closeMobileInspector = useCallback(() => setMobileInspectorOpen(false), []);
  const inspectorSheetRoot = useNativeSheet(mobileInspectorOpen, closeMobileInspector, { id: "inspector", detent: "medium" });
  const [diffDrawerOpen, setDiffDrawerOpen] = useState(false);
  const [handoffDrafts, setHandoffDrafts] = useState<Record<string, { intent: HandoffIntentMode; brief?: string }>>({});
  const [diffInitialFile, setDiffInitialFile] = useState<string | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  /** The review chain the palette asks a goal for; null = the command list. */
  const [commandChain, setCommandChain] = useState<string | null>(null);
  const [captureModalOpen, setCaptureModalOpen] = useState(false);
  const [captureDraft, setCaptureDraft] = useState<CaptureDraft | null>(null);
  const [decisionModalOpen, setDecisionModalOpen] = useState(false);
  const [decisionModalTopic, setDecisionModalTopic] = useState<string | null>(null);
  const [distillSheetOpen, setDistillSheetOpen] = useState(false);
  const [reviewSheetTarget, setReviewSheetTarget] = useState<{
    workspaceId: string;
    threadId: string | null;
    items: ReviewItemRecord[];
    loading: boolean;
    error: string | null;
  } | null>(null);
  const reviewLoadSeqRef = useRef(0);
  const [previewOutput, setPreviewOutput] = useState<RunOutputRecord | null>(null);
  const [markdownFile, setMarkdownFile] = useState<{ relPath: string; absPath: string } | null>(null);
  const mascotLabAllowed = useMemo(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      return import.meta.env.DEV || qs.get("lab") === "mascot" || qs.get("mascotLab") === "1";
    } catch {
      return import.meta.env.DEV;
    }
  }, []);
  /** Craft Lab (ADR 0048 A6): hidden; ⌥⌘⇧L on the Mac, a long press on the title on iPhone. */
  const [craftLabOpen, setCraftLabOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyL" && e.altKey && e.metaKey && e.shiftKey && !e.ctrlKey) {
        e.preventDefault();
        setCraftLabOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const titleLongPressFired = useRef(false);
  const titleLongPressTimer = useRef<number | null>(null);
  const titleLongPress = useMemo(() => {
    const cancel = () => {
      if (titleLongPressTimer.current !== null) window.clearTimeout(titleLongPressTimer.current);
      titleLongPressTimer.current = null;
    };
    return {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType !== "touch") return;
        cancel();
        titleLongPressFired.current = false;
        titleLongPressTimer.current = window.setTimeout(() => {
          titleLongPressFired.current = true;
          hapticFor("long-press");
          setCraftLabOpen(true);
        }, 650);
      },
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu: (e: React.MouseEvent) => {
        if (titleLongPressTimer.current !== null || titleLongPressFired.current) e.preventDefault();
      }
    };
  }, []);
  const [mascotLabOpen, setMascotLabOpen] = useState(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      return qs.get("lab") === "mascot" || qs.get("mascotLab") === "1";
    } catch {
      return false;
    }
  });
  // Calm slice 10a: how current the activity poll is, for Home's one state. Off with Calm UI off.
  const { freshness: activityFreshness, note: noteActivity } = useSourceFreshness(calmUi);
  // Calm slice 10c: the hub's one-tap answers and retries, and this device's commands for them.
  const homeCommands = useHomeCommands(calmUi);
  const noteHomeOffers = homeCommands.noteOffers;
  // The activity poll and the return check both answer /api/runs/active: an older answer that
  // lands after a newer one is dropped (ADR 0067, "reject older updates").
  const activityGenRef = useRef(0);
  const activityAppliedRef = useRef(0);
  const [autoRunLink, setAutoRunLink] = useState<AutoRunLink | null>(null);
  // Keep the existing phone composer until 12b.
  const calmThread = calmUi && !narrow && viewMode === "thread";
  // Home B (ADR 0067): the draft without a thread is Home. Inbox overlays the same editor.
  const homeB = workspaceHome && !activeThreadId;
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => soundsEnabled());
  // The iPhone app's Settings → Sounds switch, and this page's own switch, in one state.
  useEffect(() => installSoundsBridge(setSoundEnabledState), []);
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
  const pendingJumpMessageRef = useRef<{ threadId: string; messageId: string } | null>(null);
  const reviewedAckRef = useRef<string | null>(null);
  const [errorThreadIds, setErrorThreadIds] = useState<Set<string>>(() => new Set());
  const [distillBusy, setDistillBusy] = useState(false);
  const [distillOfferTick, setDistillOfferTick] = useState(0);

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
  const attachmentStripKey = activeThreadId ?? (activeWorkspaceId ? homeDraftKey(activeWorkspaceId) : LEGACY_HOME_DRAFT);
  const [attachmentStripsByKey, setAttachmentStripsByKey] = useState<Record<string, AttachmentStripState>>({});
  const attachmentStripsRef = useRef<Record<string, AttachmentStripState>>({});
  attachmentStripsRef.current = attachmentStripsByKey;
  const activeStripKeyRef = useRef(attachmentStripKey);
  activeStripKeyRef.current = attachmentStripKey;
  const seededAttachmentFixtureKeysRef = useRef(new Set<string>());
  const hydratedAttachmentDraftKeysRef = useRef(new Set<string>());
  const photosInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const reselectInputRef = useRef<HTMLInputElement | null>(null);
  const reselectItemIdRef = useRef<string | null>(null);
  const [missingBytesKey, setMissingBytesKey] = useState<string | null>(null);
  const pendingCaretRef = useRef<{ key: string; caret: number } | null>(null);
  const attachmentUploadManagerRef = useRef<AttachmentUploadManager | null>(null);
  const isMobileUploadRef = useRef(false);
  const approvedHeavyKeyRef = useRef<string | null>(null);
  const [pictureSecretApprovals, setPictureSecretApprovals] = useState<string[]>([]);
  const pictureSecretApprovalsRef = useRef<string[]>([]);
  pictureSecretApprovalsRef.current = pictureSecretApprovals;
  const [attachmentPreview, setAttachmentPreview] = useState<AttachmentSendPreview | null>(null);
  const [attachmentPreviewLoading, setAttachmentPreviewLoading] = useState(false);
  const [heavySendPrompt, setHeavySendPrompt] = useState<HeavySendPromptState | null>(null);
  const [destinationPrompt, setDestinationPrompt] = useState<DestinationPromptState | null>(null);
  const [mobileUploadPrompt, setMobileUploadPrompt] = useState<MobileUploadPromptState | null>(null);
  const attachmentDraftRevisionRef = useRef<Record<string, number>>({});
  /** The words and files the hub and this page last agreed on, per draft. */
  const attachmentDraftSyncedRef = useRef<Record<string, { text: string; ids: string }>>({});
  const attachmentDraftTargetRef = useRef<
    Record<string, { workspaceId: string; threadId?: string | null; preThreadKey?: string | null }>
  >({});
  const attachmentPromptKeyRef = useRef<Record<string, string>>({});
  const scheduleAttachmentDraftSyncRef = useRef<(key: string) => void>(() => undefined);
  const setPromptForKeyRef = useRef<(key: string, next: string | ((cur: string) => string)) => void>(() => undefined);
  const requestReselectRef = useRef<(clientItemId: string) => void>(() => undefined);
  const activeUploadScopeRef = useRef<{ workspaceId: string; threadId?: string | null }>({
    workspaceId: activeWorkspaceId,
    threadId: activeThreadId ?? null
  });
  activeUploadScopeRef.current = {
    workspaceId: activeWorkspaceId,
    threadId: activeThreadId ?? null
  };
  attachmentPromptKeyRef.current[attachmentStripKey] = draftKey;
  const openThreadWorkspaceId = threads.find((t) => t.id === activeThreadId)?.workspaceId;

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        attachmentUploadManagerRef.current?.pauseAllInFlight();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      attachmentUploadManagerRef.current?.dispose();
      attachmentUploadManagerRef.current = null;
      for (const strip of Object.values(attachmentStripsRef.current)) {
        revokePreviewUrls(clearStrip(strip).revokedUrls);
      }
    };
  }, []);

  useEffect(() => {
    if (!attachmentsEnabled) return;
    if (showsAttachmentFixtures()) {
      if (!seededAttachmentFixtureKeysRef.current.has(attachmentStripKey)) {
        seededAttachmentFixtureKeysRef.current.add(attachmentStripKey);
        if (!attachmentStripsRef.current[attachmentStripKey]) {
          updateStripMapForKey(
            attachmentStripKey,
            () => ({ state: createAttachmentStripFixtures(), revokedUrls: [] }),
            attachmentStripsRef,
            setAttachmentStripsByKey
          );
        }
      }
      return;
    }
    if (!activeWorkspaceId || hydratedAttachmentDraftKeysRef.current.has(attachmentStripKey)) return;
    // While a thread opens, the project can lag a render behind it.
    if (activeThreadId && openThreadWorkspaceId !== activeWorkspaceId) return;
    let cancelled = false;
    const target = activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
    attachmentDraftTargetRef.current[attachmentStripKey] = target;
    attachmentPromptKeyRef.current[attachmentStripKey] = draftKey;
    // An edit the page could not save before it closed goes first.
    const unsaved = getOutboxEntry(target) ? flushAttachmentDraftTarget(target).catch(() => undefined) : Promise.resolve();
    void unsaved
      .then(() => fetchAttachmentDraft(target))
      .then((res) => {
        if (cancelled) return;
        hydratedAttachmentDraftKeysRef.current.add(attachmentStripKey);
        attachmentDraftRevisionRef.current[attachmentStripKey] = res.draft.revision;
        attachmentDraftSyncedRef.current[attachmentStripKey] = { text: res.draft.text, ids: draftFilesSignature(res.draft.items) };
        if (res.draft.items.length === 0) return;
        const current = attachmentStripsRef.current[attachmentStripKey];
        if (current && current.tiles.length > 0) return;
        // A draft with files is one thing: on another device its words come along.
        setPromptForKeyRef.current(draftKey, (here) => here || res.draft.text);
        updateStripMapForKey(
          attachmentStripKey,
          (cur) => syncStripWithServerDraft(cur, res.draft.items),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [attachmentsEnabled, activeWorkspaceId, activeThreadId, openThreadWorkspaceId, attachmentStripKey, draftKey]);

  const attachmentStripHandlers = useMemo(
    () => ({
      onRemove: (clientItemId: string) => {
        const key = activeStripKeyRef.current;
        attachmentUploadManagerRef.current?.remove(clientItemId);
        updateStripMapForKey(
          key,
          (cur) => removeTile(cur, clientItemId),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onUndo: () => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => undoRemoveTile(cur),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onDismissUndo: () =>
        updateStripMapForKey(
          activeStripKeyRef.current,
          (cur) => dismissUndo(cur),
          attachmentStripsRef,
          setAttachmentStripsByKey
        ),
      onReorder: (fromIndex: number, toIndex: number) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => reorderTile(cur, fromIndex, toIndex),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onSelectPages: (clientItemId: string, pages: number[] | null) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => {
            const tile = cur.tiles.find((t) => t.item.clientItemId === clientItemId);
            return updateTileInPlace(cur, clientItemId, { item: { selection: withSelectedPages(tile?.item.selection, pages) } });
          },
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onSelectSize: (clientItemId: string, size: AttachmentImageSize) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => {
            const tile = cur.tiles.find((t) => t.item.clientItemId === clientItemId);
            return updateTileInPlace(cur, clientItemId, { item: { selection: withImageSize(tile?.item.selection, size) } });
          },
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onSelectMode: (clientItemId: string, mode: AttachmentPictureMode) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => {
            const tile = cur.tiles.find((t) => t.item.clientItemId === clientItemId);
            return updateTileInPlace(cur, clientItemId, { item: { selection: withImageMode(tile?.item.selection, mode) } });
          },
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onApprovePictureSecret: (approvalKey: string) => {
        setPictureSecretApprovals((prev) => (prev.includes(approvalKey) ? prev : [...prev, approvalKey]));
      },
      onRevokePictureSecret: (approvalKey: string) => {
        setPictureSecretApprovals((prev) => prev.filter((k) => k !== approvalKey));
      },
      onMoveDelta: (clientItemId: string, delta: -1 | 1) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => moveTileByDelta(cur, clientItemId, delta),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onCancel: (clientItemId: string) => {
        const key = activeStripKeyRef.current;
        attachmentUploadManagerRef.current?.cancel(clientItemId);
        updateStripMapForKey(
          key,
          (cur) => cancelTileUpload(cur, clientItemId),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onRetry: (clientItemId: string) => {
        const key = activeStripKeyRef.current;
        const tile = attachmentStripsRef.current[key]?.tiles.find(
          (t) => t.item.clientItemId === clientItemId
        );
        if (tile?.item.state === "needs_reselect") {
          requestReselectRef.current(clientItemId);
          return;
        }
        const outcome = attachmentUploadManagerRef.current?.retry(
          clientItemId,
          activeUploadScopeRef.current
        );
        if (outcome?.mode === "needs_reselect") {
          updateStripMapForKey(
            key,
            (cur) =>
              cur.tiles.some((t) => t.item.clientItemId === clientItemId)
                ? {
                    state: {
                      ...cur,
                      tiles: cur.tiles.map((t) =>
                        t.item.clientItemId === clientItemId
                          ? {
                              ...t,
                              errorMessage: "Reselect file to continue",
                              item: {
                                ...t.item,
                                state: "needs_reselect",
                                statusNote: "Reselect file to continue"
                              }
                            }
                          : t
                      )
                    },
                    revokedUrls: []
                  }
                : { state: cur, revokedUrls: [] },
            attachmentStripsRef,
            setAttachmentStripsByKey
          );
          requestReselectRef.current(clientItemId);
          return;
        }
        updateStripMapForKey(
          key,
          (cur) => retryTile(cur, clientItemId),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
      },
      onOpenViewer: (clientItemId: string) =>
        updateStripMapForKey(
          activeStripKeyRef.current,
          (cur) => ({ state: openTileViewer(cur, clientItemId), revokedUrls: [] }),
          attachmentStripsRef,
          setAttachmentStripsByKey
        ),
      onCloseViewer: () =>
        updateStripMapForKey(
          activeStripKeyRef.current,
          (cur) => ({ state: closeTileViewer(cur), revokedUrls: [] }),
          attachmentStripsRef,
          setAttachmentStripsByKey
        )
    }),
    []
  );
  const stripHere = attachmentsEnabled ? (attachmentStripsByKey[attachmentStripKey] ?? null) : null;
  const hasFiles = Boolean(stripHere?.tiles.length);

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
    preserveAnchorDuringToggle
    // A job's page reads from the top and stays where Luka left it.
  } = useThreadScrollLock(activeThread?.autoRunId ? null : activeViewKey, activeThread?.autoRunId ? 0 : messages.length);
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

  const toggleSound = useCallback(() => {
    const next = !soundsEnabled();
    setSoundsEnabled(next);
    // Turning them on plays one, so the switch says what it does.
    if (next) playSound("sent", { force: true });
  }, []);

  const showToast = useCallback((message: string, tone: "success" | "info" | "error" = "info") => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast({ message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, tone === "error" ? 5500 : 3200);
  }, []);

  const showBriefVerdictSaved = useCallback((message: string) => {
    showToast(message, "success");
  }, [showToast]);

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  // Apply Monochrome Studio Dark Graphite / Light Mode tokens
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      // The canvas token as the browser resolves it (theme-color takes any CSS colour).
      const canvas = getComputedStyle(document.documentElement).getPropertyValue("--color-surface-canvas").trim();
      if (canvas) metaTheme.setAttribute("content", canvas);
    }
  }, [theme]);

  // With no saved choice the app follows the system, live (a saved theme only comes from the toggle).
  useEffect(() => {
    let media: MediaQueryList;
    try {
      media = window.matchMedia("(prefers-color-scheme: light)");
    } catch {
      return;
    }
    const follow = () => {
      try {
        const saved = localStorage.getItem(THEME_KEY);
        if (saved === "light" || saved === "dark") return;
      } catch {
        // Storage unavailable: still follow the system.
      }
      setTheme(media.matches ? "light" : "dark");
    };
    media.addEventListener("change", follow);
    return () => media.removeEventListener("change", follow);
  }, []);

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
    async (threadId: string, opts?: { syncSelectedAgent?: boolean }) => {
      const seq = (threadLoadSeqRef.current[threadId] ?? 0) + 1;
      threadLoadSeqRef.current[threadId] = seq;
      setThreadLoads((prev) => ({ ...prev, [threadId]: { status: "loading" } }));
      try {
        const data = await fetchThread(threadId);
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
          setThreadLoads((prev) => ({ ...prev, [threadId]: { status: "error", message } }));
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
    navigateToHistory(el, "center");
  }, [activeViewKey, mainScrollRef, messages.length, navigateToHistory, threadLoad]);

  const handleSelectThread = useCallback(
    async (thread: ThreadRecord, question?: { focus: boolean }, review = false) => {
      // A newer navigation bumps this ticket; the view transition below then drops this stale update.
      const ticket = ++linkRequest.current;
      setWorkspaceRoute(null);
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
      withHeaderTransition(() => {
        if (ticket !== linkRequest.current) return;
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

  selectThreadRef.current = handleSelectThread;

  /**
   * New, with Calm UI (Calm 10b): open this project's own unsent draft. Nothing is made on the hub
   * until the first send, so visiting leaves no empty thread behind.
   */
  const openNewDraft = useCallback(
    (workspaceId: string) => {
      const ws = workspaces.find((w) => w.id === workspaceId);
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
      requestAnimationFrame(() => composerRef.current?.focus());
    },
    [workspaceHome, phone, workspaces, loadWorkspaceDetails, saveCurrentScrollState]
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
        // Calm UI switched off (Calm 10b rollback): a draft written for this project under Calm UI
        // moves into the new thread, so no words are left where the old screens cannot show them.
        const scoped = draftsByThreadRef.current[homeDraftKey(workspaceId)];
        if (opts?.draft) handleEditResend(opts.draft);
        else if (scoped) {
          setPromptForKey(created.id, scoped);
          setPromptForKey(homeDraftKey(workspaceId), "");
          composerRef.current?.focus();
        } else composerRef.current?.focus();
        return created.id;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create thread");
        return undefined;
      }
    },
    [
      calmUi,
      handleEditResend,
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
    async (threadId: string, patch: { pinned?: boolean; archived?: boolean; workspaceId?: string }, failed: string) => {
      const before = threadsRef.current.find((t) => t.id === threadId);
      if (!before) return;
      const at = new Date().toISOString();
      setThreads((prev) =>
        prev.map((t) =>
          t.id !== threadId
            ? t
            : {
                ...t,
                ...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? at : null } : {}),
                ...(patch.archived !== undefined ? { archivedAt: patch.archived ? at : null, ...(patch.archived ? { pinnedAt: null } : {}) } : {}),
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
      void patchThreadFlags(threadId, { archived }, archived ? "Couldn't archive the thread" : "Couldn't restore the thread").then((saved) => {
        if (saved && archived) showToast(`Archived “${saved.title}”. Filter the sidebar to find it again.`, "success");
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
  const needsLogin = !!connection && !["ready", "unavailable"].includes(connection.status.state);
  const blockedClaude = selectedAgent === "claude" && needsLogin;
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
  const showAccountControls = isAccountAgent(selectedAgent);
  const usageAccount = showAccountControls ? accountsState.accounts?.find(a => a.agent === selectedAgent) : undefined;
  const usageAvailable = Boolean(usageAccount);
  const phoneUsage = phone ? usageSignal(usageAccount) : null;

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
      draftOriginRef.current = { ...draftOriginRef.current, dictated: true };
      setVoiceNote(text.split(/\s+/).length >= VOICE_TIDY_MIN_WORDS ? { raw: text } : null);
      setPromptForKey(key, (cur) => (cur.trim() ? `${cur.replace(/\s+$/, "")} ${text}` : text));
      if (key !== draftKeyRef.current) return;
      requestAnimationFrame(() => {
        const el = composerRef.current;
        if (!el) return;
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

  // Auto-detect @<role> / @grok-<role> in the prompt input for smooth persona switching
  function handlePromptChange(value: string) {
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
          if (ev.type === "reconnecting") {
            if (opts.threadId === activeThreadIdRef.current) {
              showToast("Reconnecting… Your agent is still running.");
            }
            continue;
          }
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
            const saved = (ev.data.outputs as RunOutputRecord[]).filter(o => !o.generating);
            if (saved.length) setOutputs(prev => [...saved, ...prev.filter(o => o.runId !== saved[0]!.runId)]);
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
          currentMsg = { ...currentMsg, metadata: { ...currentMsg.metadata, outputs: [] } };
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
      provenance?: TurnProvenance;
      agent: string;
      persona?: string;
      threadId: string;
      workspaceId: string;
      mode: ThreadMode;
      onAccepted?: () => void;
      placeAtTop?: boolean;
      observedQuestionId?: string;
      questionReply?: { messageId: string; answers: Record<string, string | string[]> };
      explicitTarget?: boolean;
      switchAgent?: boolean;
      /** Tidy up's frame: the choice goes to the server, which adds the lines (ADR 0061). */
      tidyFrame?: TidyFrameChoice;
      /** The same lines, to show under his words until the server's copy arrives. */
      tidyFrameShown?: string;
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
    } & HandoffOptions): Promise<{ text: string; error?: string; status?: number; code?: string; body?: unknown }> => {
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
          ...(opts.questionReply ? { questionReplyTo: opts.questionReply.messageId } : {}),
          ...(opts.tidyFrame && opts.tidyFrameShown ? { tidyFrame: { ...opts.tidyFrame, text: opts.tidyFrameShown } } : {}),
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
              observedQuestionId: observed ?? null,
              clientSendId,
              explicitTarget: opts.explicitTarget,
              switchAgent: opts.switchAgent,
              tidyFrame: opts.tidyFrame,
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
        !accepted &&
        refusal &&
        (isTakenElsewhere(refusal.code) ||
          refusal.code === "heavy_send_confirmation_required" ||
          (opts.followUp && refusal.status === 409));
      if (!calm && streamErr && (opts.agent === "claude" || streamErr.includes("personal Claude sign-in"))) checkLogin?.("status");
      if (calm || streamErr?.includes("Check your personal Claude sign-in in Usage.")) {
        setThreadError(opts.threadId, null);
      } else if (cancelled) {
        setThreadError(opts.threadId, null);
        if (viewingThisThread) showToast("Run stopped");
      } else if (streamErr) {
        noteRunEndRef.current(opts.threadId, "failed");
        if (accepted || !opts.questionReply) setThreadError(opts.threadId, streamErr);
        if (opts.threadId !== activeThreadIdRef.current) showToast(`${runThreadTitle}: ${streamErr}`, "error");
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
          ...(run.state?.model ? { model: run.state.model } : {}),
          ...(run.state?.effort ? { effort: run.state.effort } : {}),
          ...(run.state?.contextUsage ? { contextUsage: run.state.contextUsage } : {}),
          ...(run.state?.worktreeBranch ? { worktreeBranch: run.state.worktreeBranch } : {}),
          ...(run.state?.activity && run.state.activity.length > 0
            ? { activity: run.state.activity }
            : {}),
          ...(run.state?.pending ? { pending: true } : {}),
          ...(run.state?.error ? { error: run.state.error } : {}),
          ...(run.state?.outputs ? { outputs: run.state.outputs } : {}),
          ...(run.state?.questions ? { questions: run.state.questions } : {}),
          ...(run.state?.narrations ? { narrations: run.state.narrations } : {}),
          ...(run.state?.todos && run.state.todos.length > 0 ? { todos: run.state.todos } : {})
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
          showToast("Run stopped");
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

  // Auto-run supervisor stream (ADR 0027). Snapshots are complete; the stream reconnects itself.
  useEffect(() => {
    if (booting || authBlocked) return;
    const ac = new AbortController();
    void followAutoRuns((state) => setAutoRunState(state), ac.signal, setAutoRunLink);
    return () => ac.abort();
  }, [booting, authBlocked]);

  // A push link (?autoRuns=1) opened the card: drop the parameter so a reload doesn't.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("autoRuns") !== "1") return;
    params.delete("autoRuns");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, []);

  // Record post-merge exposures for Home, Thread, and Auto-runs (deduped per 30 min).
  const exposureAtRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (booting || authBlocked) return;
    const surface = autoRunSheetOpen ? "auto-runs" : viewMode === "thread" && activeThreadId ? "thread" : "home";
    const route = autoRunSheetOpen ? "/?autoRuns=1" : viewMode === "thread" ? "/thread" : "/";
    const nowMs = Date.now();
    const last = exposureAtRef.current.get(surface) ?? 0;
    if (nowMs - last < 30 * 60_000) return;
    exposureAtRef.current.set(surface, nowMs);
    void reportFindingExposure({ route, surface }).catch(() => {
      exposureAtRef.current.delete(surface);
    });
  }, [booting, authBlocked, autoRunSheetOpen, viewMode, activeThreadId]);

  // An open auto-run thread follows each new agent turn (a steer starts one) and picks up
  // the receipt when the run finishes.
  const autoRunHubRunId = activeAutoRun?.hubRunId;
  useEffect(() => {
    if (!activeThreadId || !autoRunHubRunId || runsByThreadRef.current[activeThreadId]) return;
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
  }, [activeThreadId, autoRunHubRunId, attachToRunSnapshot]);

  const autoRunStatusKey = activeAutoRun
    ? `${activeAutoRun.id}:${activeAutoRun.status}:${activeAutoRun.revert?.status ?? ""}:${activeAutoRun.steers?.length ?? 0}`
    : "";
  const autoRunStatusKeyRef = useRef("");
  useEffect(() => {
    const previous = autoRunStatusKeyRef.current;
    autoRunStatusKeyRef.current = autoRunStatusKey;
    if (!autoRunStatusKey || !activeThreadId || previous.split(":")[0] !== autoRunStatusKey.split(":")[0]) return;
    if (previous === autoRunStatusKey) return;
    void loadThreadMessages(activeThreadId).catch(() => undefined);
  }, [autoRunStatusKey, activeThreadId, loadThreadMessages]);

  const focusMessageBox = () => {
    focusNativeComposer();
    window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  };

  /** Where the back arrow of a job's page leads on the phone: the thread Luka came from, else Home. */
  const beforeJobRef = useRef<string | null>(null);
  const leaveJobPage = () => {
    const back = threadsRef.current.find((t) => t.id === beforeJobRef.current && !t.autoRunId);
    beforeJobRef.current = null;
    if (back) void handleSelectThread(back);
    else goHome();
  };

  /** Opens a job's page (a run's hidden thread), fetching it first when this tab hasn't seen it yet. */
  async function openAutoRunThread(threadId: string, write = false) {
    setAutoRunSheetOpen(false);
    let thread = threadsRef.current.find((t) => t.id === threadId);
    if (!thread) {
      const data = await fetchThread(threadId).catch(() => null);
      if (!data) {
        showToast("That thread is gone", "error");
        return;
      }
      thread = data.thread;
      const found = thread;
      setThreads((prev) => (prev.some((t) => t.id === found.id) ? prev : [found, ...prev]));
    }
    if (thread.autoRunId && !activeThread?.autoRunId) beforeJobRef.current = viewModeRef.current === "thread" ? activeThreadIdRef.current : null;
    await handleSelectThread(thread);
    if (write) focusMessageBox();
  }

  /** "Fix it in a thread": the thread that has the job, or a new one with the diagnosis ready to send. */
  async function fixInThread(runId: string) {
    const fix = await fetchAutoRunFix(runId);
    if (fix.threadId) return openAutoRunThread(fix.threadId);
    setAutoRunSheetOpen(false);
    const threadId = await handleNewThread(fix.workspaceId, { title: fix.title, draft: fix.draft, mode: "edit" });
    if (!threadId) return;
    try {
      const res = await handAutoRunToThread(runId, threadId);
      if (res.state) setAutoRunState(res.state);
    } catch (err) {
      showToast(`The job still shows in Auto-runs: ${err instanceof Error ? err.message : "the hub didn't answer"}`, "error");
    }
  }

  /** On a job's page a message goes to its agent, into the job, or starts the next job: the server says which. */
  async function sendToJob(text: string) {
    const thread = activeThread;
    const page = activeAutoRun?.page;
    if (!thread || !page) {
      showToast("The job is still loading. Try again in a moment.", "error");
      return;
    }
    const { mode } = page.input;
    setPromptForKey(thread.id, "");
    try {
      if (mode === "steer") {
        const res = await steerAutoRun(page.runId, text);
        if (res.state) setAutoRunState(res.state);
        showToast(`${activeAutoRun.agent.family} ${res.mode === "live" ? "reads it and carries on" : "picks it up again"}`, "success");
      } else if (mode === "detail" && page.jobId !== undefined) {
        const res = await addJobDetail(page.jobId, { text, runId: page.runId });
        if (res.state) setAutoRunState(res.state);
        showToast("Added. The job is in line again", "success");
      } else {
        const res = await reportFriction({ note: text, route: "/thread", width: window.innerWidth, theme, follows: page.runId });
        showToast(res.message ?? "Added as a new job", "success");
      }
    } catch (err) {
      setPromptForKey(thread.id, (cur) => cur || text);
      showToast(err instanceof Error ? err.message : "Could not send it", "error");
    }
  }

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
      files?: AttachmentSendFiles & { clientSendId?: string };
      heavySendApproval?: string;
      pictureSecretApprovals?: string[];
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
        if (isTakenElsewhere(result?.code)) {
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
        updateQueuedPrompts((prev) => prev.map((q) =>
          q.id === item.id ? { ...q, paused: true, unconfirmed: true } : q
        ));
      }
      sendingItems.delete(threadId);
      setSendingQueue(new Map(sendingItems));
    }
  }, [runStreamingTurn, isWaitingForDecision, remoteRunBlocks, updateQueuedPrompts, dropFollowUp, showToast]);

  useEffect(() => {
    const visitedThreads = new Set<string>();
    let wakeAt = Infinity;
    for (const next of queuedPromptsRef.current) {
      if (visitedThreads.has(next.threadId)) continue;
      visitedThreads.add(next.threadId);
      const latest = messagesByThreadRef.current[next.threadId]?.findLast((message) => message.role === "assistant");
      if ((needsLogin && next.agent === "claude") || next.paused || sendingQueue.has(next.threadId) || latest?.metadata?.error) continue;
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
  }, [needsLogin, queuedPrompts, runsByThread, remoteRunBlocks, threads, messagesByThread, sendingQueue, sendQueuedPrompt, queueTick, runsKnown]);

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
  const handoffStripShown = showHandoff && !(calmUi && handoffDraft === undefined &&
    !(lastHandoffAssistant?.agent && lastHandoffAssistant.agent !== selectedAgent));
  const lastMessage = messages.at(-1);
  const failedTurn = calmUi && !busy && activeThread && !activeThread.autoRunId && lastMessage?.role === "assistant" &&
    (lastMessage.metadata?.error || lastMessage.metadata?.interrupted) ? lastMessage : null;
  const recoveryTargets = failedTurn ? RECOVERY_HANDOFF_TARGETS.filter((id) => id !== failedTurn.agent) : [];
  const recoveryOpen = Boolean(failedTurn && recoveryHandoffOpen?.messageId === failedTurn.id);
  const recoveryTarget = (recoveryOpen && recoveryTargets.find((id) => id === recoveryHandoffOpen?.target)) || recoveryTargets[0];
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

  function reviewDiffWithClaude() {
    if (!activeThread || activeThread.autoRunId) return;
    void handleSelectAgent("claude");
    setHandoffDrafts((drafts) => ({ ...drafts, [`${activeThread.id}:claude`]: { intent: "critique" } }));
    setPromptForKey(activeThread.id, (current) => current.trim() ? current :
      "Review the cumulative diff against the thread goal. Report findings with file and line references.");
    setDiffDrawerOpen(false);
    window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  }

  const joinServerDraftRef = useRef<(key: string, promptKey: string, draft: AttachmentDraftRecord) => void>(() => undefined);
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

  function markDraftSynced(key: string, draft: AttachmentDraftRecord) {
    attachmentDraftRevisionRef.current[key] = draft.revision;
    attachmentDraftSyncedRef.current[key] = { text: draft.text, ids: draftFilesSignature(draft.items) };
  }

  /** Saves the draft as it is now, so the hub can take exactly this revision, once. */
  async function flushDraftForSend(key: string, text: string): Promise<FlushedDraft> {
    savingForSendRef.current.add(key);
    try {
      return await saveDraftForSend(key, text);
    } finally {
      savingForSendRef.current.delete(key);
    }
  }

  async function saveDraftForSend(key: string, text: string): Promise<FlushedDraft> {
    window.clearTimeout(attachmentSyncTimersRef.current[key]);
    delete attachmentSyncTimersRef.current[key];
    const target = attachmentDraftTargetRef.current[key] ?? (activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) });
    queueAttachmentDraftSave(target, {
      baseRevision: attachmentDraftRevisionRef.current[key] ?? 0,
      text,
      items: (attachmentStripsRef.current[key]?.tiles ?? []).map((t) => ({ ...t.item }))
    });
    const res = await flushAttachmentDraftTarget(target);
    if (res.status === "synced") {
      markDraftSynced(key, res.draft);
      return { status: "ok", target, revision: res.draft.revision };
    }
    if (res.status === "already_sent") return { status: "taken", draft: res.draft };
    if (res.status === "conflict" && res.draft) return { status: "changed", draft: res.draft };
    if (res.status === "rejected" && isTakenElsewhere(errorCode(res.error))) return { status: "taken", draft: null };
    const failed = res.status === "rejected" && res.error instanceof Error ? res.error.message : null;
    return { status: "failed", message: failed ?? "The hub did not answer. Nothing was sent, and your files are still here." };
  }

  /** Both versions stay: the other device's words and files join the ones here, and he decides. */
  function joinServerDraft(key: string, promptKey: string, draft: AttachmentDraftRecord) {
    attachmentDraftRevisionRef.current[key] = draft.revision;
    updateStripMapForKey(key, (cur) => addMissingTiles(cur, draft.items), attachmentStripsRef, setAttachmentStripsByKey);
    setPromptForKey(promptKey, (here) => joinDraftTexts(here, draft.text));
  }
  joinServerDraftRef.current = joinServerDraft;

  /**
   * Another device already took this draft. When the same message is in the thread or in its
   * queue, the composer lets go of it. Otherwise what is here differs, and stays.
   */
  async function settleTakenDraft(input: {
    key: string; promptKey: string; text: string; files: AttachmentSendFiles; threadIds: readonly string[]; draft: AttachmentDraftRecord | null;
  }): Promise<string | null> {
    const mine = { text: input.text, attachmentIds: input.files.items.map((i) => i.attachmentId) };
    const askedAt = Date.now();
    const stored = (await fetchRunActivity().catch(() => null))?.followUps;
    if (stored) applyStoredFollowUps(stored, askedAt);
    let home = stored?.find((item) => sameMessage(mine, { text: item.text, files: item.files }))?.threadId ?? null;
    for (const id of home ? [] : input.threadIds) {
      const sent = (await fetchThread(id).catch(() => null))?.messages ?? [];
      if (sent.some((m) => m.role === "user" && sameMessage(mine, { text: m.content, files: m.metadata?.attachments ?? [] }))) {
        home = id;
        break;
      }
    }
    const target = attachmentDraftTargetRef.current[input.key];
    const draft = input.draft ?? (target ? (await fetchAttachmentDraft(target).catch(() => null))?.draft : null);
    if (draft) attachmentDraftRevisionRef.current[input.key] = draft.revision;
    if (!home) {
      showToast("This draft was already sent from another device. Yours is still here: send again to send it too.");
      return null;
    }
    const sent = new Set(input.files.receipts.map((r) => r.clientItemId ?? ""));
    updateStripMapForKey(input.key, (cur) => removeSentTiles(cur, sent), attachmentStripsRef, setAttachmentStripsByKey);
    setPromptForKey(input.promptKey, (here) => here.trim() === input.text ? "" : here);
    showToast("Already sent from another device");
    void loadThreadMessages(home).catch(() => undefined);
    return home;
  }

  /** One draft with files on every device: after a pause, this page shows what the hub has. */
  const refreshAttachmentDraft = async (key: string) => {
    const target = attachmentDraftTargetRef.current[key];
    const promptKey = attachmentPromptKeyRef.current[key];
    if (!target || !promptKey || !hydratedAttachmentDraftKeysRef.current.has(key)) return;
    const pending = () => attachmentSyncTimersRef.current[key] !== undefined || getOutboxEntry(target) !== null || sendingKeysRef.current.has(promptKey);
    if (pending()) return;
    const res = await fetchAttachmentDraft(target).catch(() => null);
    if (!res || pending() || res.draft.revision <= (attachmentDraftRevisionRef.current[key] ?? 0)) return;
    const tiles = attachmentStripsRef.current[key]?.tiles ?? [];
    const here = { text: draftsByThreadRef.current[promptKey] ?? "", ids: draftFilesSignature(tiles.map((t) => t.item)) };
    const synced = attachmentDraftSyncedRef.current[key];
    // Nothing with files on either side: plain words stay this device's own, as before.
    if (tiles.length === 0 && res.draft.items.length === 0) {
      attachmentDraftRevisionRef.current[key] = res.draft.revision;
      return;
    }
    if (synced && synced.text === here.text && synced.ids === here.ids) {
      updateStripMapForKey(key, (cur) => syncStripWithServerDraft(cur, res.draft.items), attachmentStripsRef, setAttachmentStripsByKey);
      setPromptForKey(promptKey, res.draft.text);
      markDraftSynced(key, res.draft);
    } else if (tiles.length === 0) {
      updateStripMapForKey(key, (cur) => addMissingTiles(cur, res.draft.items), attachmentStripsRef, setAttachmentStripsByKey);
      setPromptForKey(promptKey, here.text || res.draft.text);
      markDraftSynced(key, res.draft);
    }
    // Edited here too: the next save or send finds both versions and keeps both.
  };
  const refreshAttachmentDraftRef = useRef(refreshAttachmentDraft);
  refreshAttachmentDraftRef.current = refreshAttachmentDraft;
  useEffect(() => {
    if (!attachmentsEnabled) return;
    void refreshAttachmentDraftRef.current(attachmentStripKey);
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      void refreshAttachmentDraftRef.current(attachmentStripKey);
      // A send the connection cut off can go again: the hub never takes the same one twice.
      updateQueuedPrompts((prev) => prev.some((q) => q.interrupted)
        ? prev.map((q) => (q.interrupted ? { ...q, interrupted: false, paused: false } : q))
        : prev);
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
    };
  }, [attachmentsEnabled, attachmentStripKey, updateQueuedPrompts]);

  /** The new thread takes over the tiles, and the draft with them. */
  async function moveDraftToThread(draft: SendDraft, fromKey: string, created: ThreadRecord) {
    const target = { workspaceId: created.workspaceId, threadId: created.id };
    const preThreadKey = draft.target.preThreadKey ?? undefined;
    try {
      const moved = await promotePreThread(created.workspaceId, created.id, { preThreadKey });
      // Nothing left to move: another tab took this draft into its own thread.
      if (moved && !moved.promoted) return false;
      if (draft.revision !== undefined && moved) draft.revision = moved.draft.revision;
      draft.target = target;
    } catch {
      // The files are still the workspace's, and the send binds them to the thread.
      draft.preThreadKey = preThreadKey;
      resetPreThreadKey(created.workspaceId);
    }
    const strip = attachmentStripsRef.current[fromKey];
    const strips = { ...attachmentStripsRef.current };
    delete strips[fromKey];
    if (strip) strips[created.id] = strip;
    attachmentStripsRef.current = strips;
    setAttachmentStripsByKey(strips);
    // The tiles are here already: the saved draft must not bring them back after they were sent.
    hydratedAttachmentDraftKeysRef.current.add(created.id);
    attachmentDraftTargetRef.current[created.id] = target;
    attachmentPromptKeyRef.current[created.id] = created.id;
    attachmentDraftRevisionRef.current[created.id] = draft.preThreadKey ? 0 : (draft.revision ?? 0);
    delete attachmentDraftTargetRef.current[fromKey];
    delete attachmentDraftRevisionRef.current[fromKey];
    return true;
  }

  /** The hub has the message: its tiles go, and the revision follows what the hub cleared. */
  function finishSentDraft(key: string, files: AttachmentSendFiles) {
    const sent = new Set(files.receipts.map((r) => r.clientItemId ?? ""));
    updateStripMapForKey(key, (cur) => removeSentTiles(cur, sent), attachmentStripsRef, setAttachmentStripsByKey);
    const target = attachmentDraftTargetRef.current[key];
    if (!target) return;
    void fetchAttachmentDraft(target).then((res) => {
      markDraftSynced(key, res.draft);
      // A file added (or a word typed) while the message was on its way belongs to the next draft.
      if (attachmentStripsRef.current[key]?.tiles.length || res.draft.items.length) scheduleAttachmentDraftSync(key);
    }).catch(() => undefined);
  }

  /**
   * Queues a follow-up with files. The chip is there and the composer is free at once; the
   * hub takes the files in the same step as it lets go of the draft, so they are never loose.
   */
  async function queueWithFiles(
    item: QueuedPrompt & { files: AttachmentSendFiles; mode: ThreadMode },
    promptText: string,
    steer: boolean,
    heavySendApproval?: string
  ) {
    const key = attachmentStripKey;
    const { id, threadId, files, text } = item;
    const saving = flushDraftForSend(key, promptText);
    updateQueuedPrompts((prev) => [...prev, { ...item, keep: "saving" }]);
    setPromptForKey(threadId, "");
    const sent = new Set(files.receipts.map((r) => r.clientItemId ?? ""));
    updateStripMapForKey(key, (cur) => removeSentTiles(cur, sent), attachmentStripsRef, setAttachmentStripsByKey);
    const putBack = () => {
      updateQueuedPrompts((prev) => prev.filter((q) => q.id !== id));
      updateStripMapForKey(key, (cur) => putTilesFirst(cur, tilesFromReceipts(files.receipts, newTileId)), attachmentStripsRef, setAttachmentStripsByKey);
      setPromptForKey(threadId, (here) => joinDraftTexts(promptText, here));
    };
    const taken = async (draft: AttachmentDraftRecord | null) => {
      updateQueuedPrompts((prev) => prev.filter((q) => q.id !== id));
      const home = await settleTakenDraft({ key, promptKey: threadId, text, files, draft, threadIds: [threadId] });
      if (!home) putBack();
    };
    const flushed = await saving;
    if (flushed.status === "taken") return taken(flushed.draft);
    if (flushed.status !== "ok") {
      putBack();
      if (flushed.status === "changed") {
        joinServerDraft(key, threadId, flushed.draft);
        showToast("This draft changed on another device. Both versions are here: check it, then send again.");
      } else showToast(flushed.message, "error");
      return;
    }
    const secretApprovals = files.pictureSecretApprovals;
    const payload = {
      id, text, attachments: files.items, deviceId: getOrCreateAttachmentDeviceId(), draftRevision: flushed.revision,
      options: {
        agent: item.agent, persona: item.persona, mode: item.mode, provenance: item.provenance,
        tidyFrame: item.tidyFrame, tidyFrameShown: item.tidyFrameShown,
        handoffIntent: item.handoffIntent, handoffOverrideMarkdown: item.handoffOverrideMarkdown,
        ...(heavySendApproval ? { heavySendApproval } : {}),
        ...(secretApprovals?.length ? { pictureSecretApprovals: secretApprovals } : {})
      }
    };
    try {
      const queued = await queueFollowUp(threadId, payload)
        // A lost answer is not a lost follow-up: the same id again returns the first one.
        .catch((err: unknown) => { if (err instanceof ApiError) throw err; return queueFollowUp(threadId, payload); });
      const { item: stored } = queued;
      if (!stored) dropFollowUp(id);
      else updateQueuedPrompts((prev) => prev.map((q) => {
        if (q.id !== id) return q;
        const storedApprovals = stored.options.pictureSecretApprovals;
        const rebuilt = filesToSend(stored.files);
        return {
          ...q,
          keep: "stored",
          storedAt: Date.now(),
          deviceId: stored.deviceId,
          ...(storedApprovals?.length ? { pictureSecretApprovals: storedApprovals } : {}),
          files: rebuilt
            ? { ...rebuilt, ...(storedApprovals?.length ? { pictureSecretApprovals: storedApprovals } : {}) }
            : undefined
        };
      }));
      finishSentDraft(key, files);
      if (steer && runsByThreadRef.current[threadId]) stopGeneration(threadId, id);
      else showToast("Follow-up queued");
    } catch (err) {
      if (isTakenElsewhere(errorCode(err))) return taken(null);
      putBack();
      // The composer's version is the one that counts now.
      goneFollowUpsRef.current.add(id);
      void removeFollowUp(threadId, id).catch(() => undefined);
      scheduleAttachmentDraftSync(key);
      const heavyErr = err instanceof ApiError ? extractHeavySendError(err.body) : null;
      if (heavyErr) {
        const firstTileId = attachmentStripsRef.current[key]?.tiles[0]?.item.clientItemId;
        setHeavySendPrompt({
          heavy: heavyErr.heavy,
          engine: heavyErr.engine,
          engineLabel: getAgentVisual(heavyErr.engine).shortName,
          actionLabel: "Queue anyway",
          ...(firstTileId
            ? {
                onReviewFiles: () => {
                  setHeavySendPrompt(null);
                  attachmentStripHandlers.onOpenViewer(firstTileId);
                }
              }
            : {}),
          onConfirm: () => {
            approvedHeavyKeyRef.current = heavyErr.heavy.approvalKey;
            setHeavySendPrompt(null);
            void handleSend(undefined, { steer, heavySendApproval: heavyErr.heavy.approvalKey });
          },
          onCancel: () => setHeavySendPrompt(null)
        });
        return;
      }
      showToast(err instanceof ApiError ? err.message : "The hub did not answer. Your message is back in the composer.", "error");
    }
  }

  /** Back into the composer: words, files and order, in front of what he has there now. */
  async function takeBackWithFiles(item: QueuedPrompt) {
    const { id, threadId, files } = item;
    if (!files) return;
    const mark = (takingBack: boolean) => updateQueuedPrompts((prev) => prev.map((q) => (q.id === id ? { ...q, takingBack } : q)));
    mark(true);
    const deviceId = getOrCreateAttachmentDeviceId();
    try {
      const back = await takeBackFollowUp(threadId, id, deviceId)
        .catch((err: unknown) => { if (err instanceof ApiError) throw err; return takeBackFollowUp(threadId, id, deviceId); });
      const ids = new Set(files.items.map((i) => i.attachmentId));
      const items = back.draft.items.filter((i) => i.attachmentId && ids.has(i.attachmentId));
      dropFollowUp(id);
      if (!back.item && (back.sent || items.length < ids.size)) {
        showToast(back.sent ? "This follow-up was already sent" : "This follow-up was taken back on another device");
        void loadThreadMessages(threadId).catch(() => undefined);
        return;
      }
      window.clearTimeout(attachmentSyncTimersRef.current[threadId]);
      delete attachmentSyncTimersRef.current[threadId];
      hydratedAttachmentDraftKeysRef.current.add(threadId);
      attachmentDraftTargetRef.current[threadId] = { workspaceId: back.draft.workspaceId, threadId };
      attachmentPromptKeyRef.current[threadId] = threadId;
      attachmentDraftRevisionRef.current[threadId] = back.draft.revision;
      updateStripMapForKey(threadId, (cur) => putTilesFirst(cur, items), attachmentStripsRef, setAttachmentStripsByKey);
      const approvals = files.pictureSecretApprovals ?? item.pictureSecretApprovals;
      if (approvals?.length) {
        setPictureSecretApprovals((prev) => Array.from(new Set([...prev, ...approvals])));
      }
      if (item.text) {
        setPromptForKey(threadId, (current) =>
          // Gone already (a lost answer, or the other device): its words may be here too.
          !current.trim() || (!back.item && current.includes(item.text)) ? current || item.text : `${item.text}\n${current}`);
      }
      scheduleAttachmentDraftSync(threadId);
      focusNativeComposer();
      window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      mark(false);
      showToast(err instanceof ApiError ? err.message : "The hub did not answer. The follow-up is still waiting.", "error");
    }
  }

  async function removeQueued(item: QueuedPrompt) {
    dropFollowUp(item.id);
    if (!item.files) return;
    try {
      const { removed, sent } = await removeFollowUp(item.threadId, item.id);
      if (!removed && sent) showToast("This follow-up was already sent");
    } catch {
      goneFollowUpsRef.current.delete(item.id);
      updateQueuedPrompts((prev) => (prev.some((q) => q.id === item.id) ? prev : [...prev, item]));
      showToast("The hub did not answer. The follow-up is still waiting.", "error");
    }
  }

  /** "Move this draft here" (Calm 10b, R23): the only way a draft changes project. */
  function moveDraftHere(toWorkspaceId: string) {
    const from = draftKeyRef.current;
    if (activeThreadIdRef.current || !isHomeDraftKey(from)) return;
    const nameOf = (id: string | null) => workspaces.find((w) => w.id === id)?.name ?? "this project";
    const fromWs = homeDraftWorkspace(from) ?? activeWorkspaceIdRef.current;
    const tidyNow = tidyRef.current;
    const busy = sendingKeysRef.current.has(from) || pendingSendsRef.current[from]
      ? "sending"
      : tidyNow.phase !== "idle" && tidyNow.key === from
        ? "tidy"
        : voiceDraftKeyRef.current === from
          ? "voice"
          : null;
    const move = planDraftMove({
      drafts: draftsByThreadRef.current,
      from,
      toWorkspaceId,
      fromName: nameOf(fromWs),
      toName: nameOf(toWorkspaceId),
      files: attachmentStripsRef.current[activeStripKeyRef.current]?.tiles.length ?? 0,
      busy
    });
    if (move.status === "blocked") return showToast(move.reason, "error");
    if (move.status === "same") return;
    // An engine he picked for this draft goes with it; engines are the same in every project.
    const agent = selectedAgentByThreadRef.current[from];
    draftsByThreadRef.current = move.drafts;
    setDraftsByThread(move.drafts);
    if (agent) setSelectedAgentByThread((prev) => {
      const next = { ...prev, [move.to]: agent };
      selectedAgentByThreadRef.current = next;
      return next;
    });
    const ws = workspaces.find((w) => w.id === toWorkspaceId);
    activeWorkspaceIdRef.current = toWorkspaceId;
    setActiveWorkspaceId(toWorkspaceId);
    void loadWorkspaceDetails(toWorkspaceId, null, ws?.kind, { onlyIfStale: true }).catch(() => undefined);
    showToast(`Draft moved to ${nameOf(toWorkspaceId)}`);
    requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  }

  async function handleSend(e?: FormEvent, opts: { steer?: boolean; heavySendApproval?: string } = {}) {
    e?.preventDefault();
    const trimmed = prompt.trim();
    const stripTiles = attachmentStripsRef.current[attachmentStripKey]?.tiles ?? [];
    const filePlan: AttachmentSendPlan = attachmentsEnabled
      ? planAttachmentSend(stripTiles)
      : { status: "none" };
    if ((!trimmed && filePlan.status === "none") || blockedClaude || awaitingHistory || sendingKeysRef.current.has(draftKey) || stoppingRunsRef.current.has(draftKey)) return;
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
    // Nothing that cannot carry the files sends the words without them.
    if (files && activeThread?.autoRunId) {
      showToast("An Auto Run cannot take files. Remove them to send your note.", "error");
      return;
    }
    const isQueueing = Boolean(activeThread && runsByThreadRef.current[activeThread.id]);
    let heavySendApproval = opts.heavySendApproval ?? undefined;
    if (files) {
      const currentPreview =
        attachmentPreview &&
        attachmentPreview.blocks.length === files.items.length &&
        attachmentPreview.blocks.every((b, idx) =>
          b.attachmentId === files.items[idx]?.attachmentId && !isPreviewBlockStale(b, files.items[idx]?.selection)
        )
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
        if (isHeavySendApprovalValid(approvedHeavyKeyRef.current, currentPreview)) {
          heavySendApproval = approvedHeavyKeyRef.current ?? undefined;
        } else {
          const firstTileId = stripTiles[0]?.item.clientItemId;
          setHeavySendPrompt({
            heavy: currentPreview.heavy,
            engine: currentPreview.engine,
            engineLabel: getAgentVisual(currentPreview.engine).shortName,
            actionLabel: isQueueing ? "Queue anyway" : "Send anyway",
            ...(firstTileId
              ? {
                  onReviewFiles: () => {
                    setHeavySendPrompt(null);
                    attachmentStripHandlers.onOpenViewer(firstTileId);
                  }
                }
              : {}),
            onConfirm: () => {
              approvedHeavyKeyRef.current = currentPreview.heavy.approvalKey;
              setHeavySendPrompt(null);
              void handleSend(undefined, { steer: opts.steer, heavySendApproval: currentPreview.heavy.approvalKey });
            },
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
          heavySendApproval
        );
        return;
      }
      updateQueuedPrompts((prev) => [...prev, queuedItem]);
      setPromptForKey(currentThread.id, "");
      clearHandoffDraft();
      // ⌘⏎ steers (ADR 0048 C6, Luka's choice): stop the run, then send this one first.
      if (opts.steer) stopGeneration(currentThread.id, queuedItem.id);
      else showToast("Follow-up queued");
      return;
    }

    setError(null);
    const sendingKeys = sendingKeysRef.current;
    const keys = [draftKey];
    sendingKeys.add(draftKey);
    setSendingByThread(new Set(sendingKeys));
    let settled = false;
    let accepted = false;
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
        showToast("The hub has not said whether your last message arrived. Try again when it answers.", "error");
        finishSending();
        return;
      }
      thread = reserved;
    }
    if (ids.reconcileFirst && thread) {
      // Other words than the try whose answer was lost: find out what became of that one first.
      const remote = await fetchThread(thread.id).catch(() => null);
      if (!remote) {
        showToast("The hub has not said whether your last message arrived. Try again when it answers.", "error");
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
    const titlePrompt = trimmed || attachmentSendLabel(files?.receipts ?? []);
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
          viewModeRef.current === "thread"
        ) {
          keys.push(created.id);
          setPendingSend([created.id], pending);
          promptKey = created.id;
          sendingKeys.add(created.id);
          setSendingByThread(new Set(sendingKeys));
          setPromptForKey(created.id, (current) => current || prompt);
          setPromptForKey(draftKey, (current) => current === prompt ? "" : current);
          activeThreadIdRef.current = created.id;
          setActiveThreadId(created.id);
          saveLastThreadId(created.id);
        }
      } else if (thread.title === "New thread") {
        const renamed = await updateThread(thread.id, { titlePrompt });
        thread = renamed;
        setThreads((prev) => prev.map((t) => (t.id === renamed.id ? renamed : t)));
      }
      setThreadError(thread.id, null);

      // A send whose answer got lost keeps its id, so sending the same thing again cannot run it twice.
      // Words alone carry one too (Calm 10b): the hub keeps it with the attachments switch on or off.
      const clientSendId = ids.sendId;
      const sentTo = thread;
      pending = { ...pending, threadId: thread.id, ...(files && draft ? { draft } : {}) };
      setPendingSend(keys, pending);

      const secretApprovals = files ? filterPictureSecretApprovals(pictureSecretApprovalsRef.current, selectedAgent, files.items) : [];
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
        ...handoffOptions,
        onAccepted: () => {
          accepted = true;
          reportTidied();
          clearHandoffDraft();
          for (const key of keys) setPromptForKey(key, (current) => current === prompt ? "" : current);
          setPendingSend(keys, null);
          settlePendingIn(sentTo.id);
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
            ...(firstTileId
              ? {
                  onReviewFiles: () => {
                    setHeavySendPrompt(null);
                    attachmentStripHandlers.onOpenViewer(firstTileId);
                  }
                }
              : {}),
            onConfirm: () => {
              approvedHeavyKeyRef.current = heavyErr.heavy.approvalKey;
              setHeavySendPrompt(null);
              void handleSend(undefined, { steer: opts.steer, heavySendApproval: heavyErr.heavy.approvalKey });
            },
            onCancel: () => setHeavySendPrompt(null)
          });
          return;
        }
      }
      if (!accepted && isTakenElsewhere(result.code)) await settleTaken(null);
    } catch (err) {
      const fallback = accepted ? "Failed to refresh the thread" : "Failed to start message";
      setThreadError(thread?.id, err instanceof Error ? err.message : fallback);
    } finally {
      finishSending();
      // Nothing was sent and his text is still in the box: the row comes back with its frame.
      if (!accepted && tidied && tidyRef.current.phase === "idle") {
        const key = keys.find((k) => (draftsByThreadRef.current[k] ?? "").trim() === trimmed);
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
      targetAgent?: string
    ) => {
      const targetThread = threadsRef.current.find((t) => t.id === targetThreadId);
      if (!targetThread || messageId.startsWith("local-")) {
        throw new Error("Reopen this conversation to load the question, then try again.");
      }
      if (runsByThreadRef.current[targetThread.id]) {
        throw new Error("Wait for the active turn to finish, then try again.");
      }
      let accepted = false;
      const turnAgent = targetAgent ?? getAgentForThread(targetThread);
      const result = await runStreamingTurn({
        placeAtTop: true,
        promptText: formattedReply,
        agent: turnAgent,
        persona: turnPersonaFor(turnAgent, selectedPersona),
        threadId: targetThread.id,
        workspaceId: targetThread.workspaceId,
        mode: targetThread.mode,
        questionReply: { messageId, answers },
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
                ? { ...m, metadata: { ...m.metadata, questionAnswers: answers, questionAnsweredAt: new Date().toISOString() } }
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
        throw new Error(result.error ?? "The hub did not confirm the answer. Try again.");
      }
    },
    [getAgentForThread, loadWorkspaceDetails, runStreamingTurn, selectedPersona, setSelectedAgentForThread, updateThreadMessages]
  );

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
          onHandedOff: (label) => showToast(`Handed off → ${label}`, "success")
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

  // 1-tap capture with assist: true + graceful fallback to CaptureModal if offline
  const handleCaptureFromMessage = useCallback(
    async (msg: ThreadMessage, kind: "idea" | "adr" | "state") => {
      const wsId = activeWorkspaceIdRef.current;
      const tid = activeThreadIdRef.current;
      try {
        await captureContext({
          kind,
          workspaceId: wsId,
          threadId: tid ?? undefined,
          messageId: msg.id.startsWith("local-") ? undefined : msg.id,
          content: msg.content,
          assist: true,
          mergeState: kind === "state" ? true : undefined
        });
        lastLoadedWsRef.current = null;
        await loadWorkspaceDetails(wsId, tid);
        showToast(
          kind === "idea"
            ? "Distilled & saved Idea"
            : kind === "adr"
              ? "Distilled & drafted ADR"
              : "Distilled & updated STATE.md",
          "success"
        );
      } catch {
        // Graceful fallback to prefilled manual dialog
        const firstLine = msg.content.split("\n").find((l) => l.trim())?.slice(0, 80) ?? "";
        setCaptureDraft({
          kind,
          title: firstLine.replace(/^#+\s*/, ""),
          body: msg.content,
          context: msg.content,
          sourceNote: "Agent distillation unavailable — review & save directly."
        });
        setCaptureModalOpen(true);
      }
    },
    [loadWorkspaceDetails, showToast]
  );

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

  async function handleSyncBrain(action: "pull" | "push" | "sync", confirmPush = false) {
    setBrainSyncBusy(true);
    setError(null);
    try {
      const res = await triggerBrainSync({ action, confirmPush });
      setBrainSyncStatus(res.status);
      setLastBrainSyncResult(res);
      await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
      if (res.pushed) {
        showToast("Brain pushed to GitHub");
      } else if (res.committed) {
        showToast(`Committed Markdown (${res.commitSha})`);
      } else if (res.pulled) {
        showToast("Brain pulled cleanly");
      } else {
        showToast("Global Brain is up to date");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Brain sync failed");
    } finally {
      setBrainSyncBusy(false);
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
    const { thread, kickoffPrompt } = await createProject({ intention, name, defaultAgent });
    const { workspaces: wsList, discovered: discList } = await fetchWorkspaces(true);
    setWorkspaces(wsList);
    setDiscovered(discList);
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
    showToast("Project created. Starting your kickoff…", "success");
  }

  const handleStartKickoffStep = useCallback(
    async (kickoffMsg: ThreadMessage, plan: KickoffPlanData) => {
      const targetThread = threadsRef.current.find((t) => t.id === kickoffMsg.threadId);
      if (!targetThread || runsByThreadRef.current[targetThread.id]) return;
      const currentAgent = getAgentForThread(targetThread);
      const buildAgent =
        isPersonaSelection(currentAgent)
          ? pickCodingTeammate(telemetry?.agents ?? [])
          : currentAgent;
      if (!buildAgent) {
        showToast("Sign in to Antigravity or Claude first to edit code.", "error");
        return;
      }
      if (buildAgent !== currentAgent) {
        await handleSelectAgent(buildAgent);
      }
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
          return;
        }
      }
      const answeredDecisions = (kickoffMsg.metadata?.questions ?? []).flatMap((q) => {
        const ans = kickoffMsg.metadata?.questionAnswers?.[q.id];
        const answer = Array.isArray(ans) ? ans.join(", ").trim() : typeof ans === "string" ? ans.trim() : "";
        return answer ? [{ question: q.question, answer }] : [];
      });
      const promptText = buildKickoffBuildPrompt(plan, answeredDecisions);
      void runStreamingTurn({
        promptText,
        agent: buildAgent,
        threadId: targetThread.id,
        workspaceId: targetThread.workspaceId,
        mode: "edit"
      });
    },
    [getAgentForThread, handleSelectAgent, runStreamingTurn, setThreadError, showToast, telemetry?.agents]
  );

  const lastAssistantAvailable = useMemo(
    () => messages.some((m) => m.role === "assistant" && m.content.trim().length > 0),
    [messages]
  );

  const toggleTheme = useCallback(
    () =>
      setTheme((t) => {
        const next = t === "dark" ? "light" : "dark";
        try {
          // Only the toggle saves a theme; until then the app follows the system.
          localStorage.setItem(THEME_KEY, next);
        } catch {
          // Ignore storage errors
        }
        return next;
      }),
    []
  );
  const openDiffDrawer = useCallback((filePath: string | null = null) => {
    setDiffInitialFile(filePath);
    setDiffDrawerOpen(true);
  }, []);
  const openInspector = useCallback(
    (view?: InspectorView) => {
      if (view) inspector.setView(view);
      if (inspectorLayoutMode !== "sheet") {
        inspector.setOpen(true);
      } else {
        setMobileInspectorOpen(true);
      }
    },
    [inspector.setView, inspector.setOpen, inspectorLayoutMode]
  );
  // Edit chips, the run footer, the changes pill and ⌘⇧D land in the Changes drill-in (ADR 0048 D3).
  // `turn` is a finished turn whose own saved comparison was asked for and is not selected yet.
  const [reviewFocus, setReviewFocus] = useState<{ path: string | null; at: number; thread: string | null; turn?: string | null; checked?: boolean }>({ path: null, at: 0, thread: null });
  const chooseScope = useCallback((scope: ChangesScope) => {
    const id = activeThreadIdRef.current;
    if (id) setScopeByThread((prev) => (prev[id] === scope ? prev : { ...prev, [id]: scope }));
    setReviewFocus((prev) => (prev.turn === undefined ? prev : { ...prev, turn: undefined }));
  }, []);
  const chooseMainFolder = useCallback((main: boolean) => {
    const id = activeThreadIdRef.current;
    if (id) setMainFolderByThread((prev) => ({ ...prev, [id]: main }));
  }, []);
  /** Without a scope the selected comparison opens, which is what the badge and overview show. */
  const openChanges = useCallback(
    (filePath: string | null = null, scope?: ChangesScope) => {
      if (scope) {
        chooseScope(scope);
        if (filePath) chooseMainFolder(false);
      }
      setReviewFocus({ path: filePath, at: Date.now(), thread: activeThreadIdRef.current });
      // A file was asked for by name, so it is shown as it is now. Opening the list itself keeps
      // exactly what the badge shows, also in a review that is already being read.
      if (filePath) void reloadChanges();
      else lookAtChanges();
      openInspector("changes");
    },
    [openInspector, reloadChanges, lookAtChanges, chooseScope, chooseMainFolder]
  );
  const openTurnChanges = useCallback(
    (filePath: string | null, runId?: string | null) => {
      if (runId === undefined) return openChanges(filePath, liveScope(changesRef.current));
      if (turnSaved(runId, changesRef.current)) return openChanges(filePath, "last");
      const at = Date.now();
      setReviewFocus({ path: filePath, at, thread: activeThreadIdRef.current, turn: runId });
      openInspector("changes");
      // The turn may have just ended, so ask once more before saying its lines are gone.
      void reloadThreadChanges().then(() => setReviewFocus((prev) => (prev.at === at ? { ...prev, checked: true } : prev)));
    },
    [openChanges, openInspector, reloadThreadChanges]
  );
  useEffect(() => {
    if (reviewFocus.turn && reviewFocus.thread === activeThreadId && turnSaved(reviewFocus.turn, threadChanges.changes)) chooseScope("last");
  }, [reviewFocus, activeThreadId, threadChanges.changes, chooseScope]);

  // Commit, merge and discard work on the newest files, never on ones held for reading behind them.
  const { pending: changesPending, accept: acceptChanges } = threadChanges;
  useEffect(() => {
    if (diffDrawerOpen && changesPending) void acceptChanges();
  }, [diffDrawerOpen, changesPending, acceptChanges]);

  const toggleInspectorCommand = useCallback((via: CommandSource = "keyboard") => {
    if (inspectorLayoutMode === "sheet") setMobileInspectorOpen((v) => !v);
    else inspector.toggle(via);
  }, [inspector.toggle, inspectorLayoutMode]);

  const changesView = activeWorkspace.kind === "repo" ? selectedChanges.view : null;
  const changedCount = changesView?.files.length ?? 0;
  const aheadCommits =
    activeWorkspace.kind === "repo" && gitStatus?.isWorktree ? (gitStatus.aheadCommits ?? 0) : 0;
  // A running turn's chips resolve against the same comparison they open.
  const liveFiles = liveScope(threadChanges.changes) === "thread" ? threadChanges.changes?.thread?.view?.files : gitStatus?.files;
  const stagedCount = changesScope === "uncommitted" ? shownChanges.changes?.uncommitted?.staged.length ?? 0 : 0;
  const uncommittedCount = threadChanges.changes?.uncommitted?.files.length ?? 0;
  const changesHeadline = selectedChanges.status === "stale" ? "Stale" : selectedChanges.status === "held" ? "Base changed"
    : selectedChanges.status === "unavailable" ? "Unavailable" : null;
  // A job's diff is in its Details, and only the gate may merge it.
  const showChangesBadge = viewMode === "thread" && !jobPage && activeWorkspace.kind === "repo" &&
    (changedCount > 0 || stagedCount > 0 || selectedChanges.status === "held" || selectedChanges.status === "stale" ||
      (selectedChanges.status === "unavailable" && (changesScope !== "thread" || Boolean(shownChanges.error) || uncommittedCount > 0)));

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
  const capacityOptions = useMemo(
    () =>
      rankCapacityOptions({
        accounts: accountsState.accounts,
        selectedAgent,
        hasThread: Boolean(activeThread),
        isAgentAvailable: (id) => telemetry?.agents.find((a) => a.id === id)?.available ?? true
      }),
    [accountsState.accounts, activeThread, selectedAgent, telemetry?.agents]
  );
  const capacityAlert = useMemo(
    () =>
      capacityTrigger({
        accounts: accountsState.accounts,
        selectedAgent,
        threadId: activeThread?.id ?? null,
        messages: activeThread ? messages : []
      }),
    [accountsState.accounts, activeThread, messages, selectedAgent]
  );
  /** The engine with the most room besides the one given (agents plan, slice d). */
  const quotaTargetFor = useMemo(() => wallTargetFor(accountsState.accounts, telemetry?.agents), [accountsState.accounts, telemetry?.agents]);
  const capacityStrip = useMemo(
    () => (capacityAlert ? capacityBanner(capacityAlert, capacityOptions, quotaTargetFor(capacityAlert.agent)) : null),
    [capacityAlert, capacityOptions, quotaTargetFor]
  );
  const showCapacityBanner =
    capacityAlert !== null && Boolean(capacityStrip?.show) && !busy && !dismissedCapacityKeys.includes(capacityAlert.dismissKey);

  const dismissCapacityBanner = useCallback(() => {
    if (!capacityAlert) return;
    setDismissedCapacityKeys((prev) => {
      const next = [...prev.filter((k) => k !== capacityAlert.dismissKey), capacityAlert.dismissKey];
      saveDismissedCapacityKeys(next);
      return next;
    });
  }, [capacityAlert]);

  const handlePickCapacity = useCallback(
    async (option: CapacityOption) => {
      const targetThread = activeThread;
      if (option.disabled || capacityBusyId) return;
      if (targetThread && runsByThreadRef.current[targetThread.id]) {
        showToast("Wait for this thread's current turn to finish, then switch");
        return;
      }
      setCapacityBusyId(option.id);
      setError(null);
      try {
        // No thread on agy yet: a pool hop is a model pick, an account switch just the account.
        if (option.kind !== "cross_agent" && (!targetThread || targetThread.activeAgent !== "antigravity")) {
          if (option.account !== undefined && !(await accountsState.pickAgyAccount(option.account))) return;
          if (option.model) await accountsState.select("antigravity", { model: option.model, effort: option.effort });
          showToast(`${option.label} (${option.detail})`);
          return;
        }
        if (!targetThread) return;
        const res = await switchThreadCapacity(targetThread.id, {
          targetAgent: option.targetAgent,
          ...(option.model ? { model: option.model } : {}),
          ...(option.effort !== undefined ? { effort: option.effort } : {}),
          ...(option.account !== undefined ? { account: option.account } : {})
        });
        setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
        if (res.account) accountsState.apply(res.account, targetThread.id);
        if (res.switchType === "cross_agent") {
          setSelectedAgentForThread(targetThread.id, res.thread.activeAgent);
          await loadThreadMessages(targetThread.id);
          showToast(`Handed off to ${option.label.replace(/^Hand off to /, "")}: same thread and worktree. The next turn carries the brief.`);
        } else if (res.switchType === "account_switch") {
          showToast(`${option.label}: the next turn picks up this conversation (or a handoff brief if agy can't resume it)`);
        } else {
          showToast(`${option.label}: same agy session, nothing lost`);
        }
      } catch (err) {
        setThreadError(
          targetThread?.id,
          err instanceof Error ? err.message : "Capacity switch failed"
        );
      } finally {
        setCapacityBusyId(null);
      }
    },
    [accountsState, activeThread, capacityBusyId, loadThreadMessages, setError, setThreadError, showToast]
  );

  const handleContinueInterrupted = useCallback(
    async (interruptedPrompt?: string) => {
      const targetThread = activeThread;
      if (!targetThread || runsByThreadRef.current[targetThread.id]) return;
      const list = messagesByThreadRef.current[targetThread.id] ?? [];
      const stopped = list.findLast((m) => m.role === "assistant" && (m.metadata?.interrupted || m.metadata?.error));
      // A failed turn keeps no copy of its request: the message before it is the request.
      const request = interruptedPrompt?.trim() || (stopped ? requestBefore(list, stopped.id)?.content?.trim() : "");
      const resumeText = request
        ? `Continue from the interrupted turn. Original request: ${request.slice(0, 350)}`
        : "Continue where you left off from the interrupted turn.";
      const turnOpts = {
        promptText: resumeText,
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
            onConfirm: () => {
              setHeavySendPrompt(null);
              void executePromptInThread({ ...turnOpts, heavySendApproval: heavyErr.heavy.approvalKey });
            },
            onCancel: () => setHeavySendPrompt(null)
          });
        }
      }
    },
    [activeThread, executePromptInThread, requestFiles, selectedAgent, selectedPersona]
  );

  const handleSaveWhatWeLearned = useCallback(async () => {
    const tid = activeThreadIdRef.current;
    if (!tid || distillBusy) return;
    const count = (messagesByThreadRef.current[tid] ?? []).length;
    markDistillOfferDismissed(tid, count);
    setDistillOfferTick((n) => n + 1);
    setDistillBusy(true);
    try {
      const res = await distillThread({ threadId: tid });
      markThreadDistilled(tid, count);
      setDistillOfferTick((n) => n + 1);
      await loadWorkspaceDetails(activeWorkspaceIdRef.current, tid);
      void fetchRunActivity()
        .then((res) => setPendingReviewItems(res.pendingReviewItems ?? []))
        .catch(() => undefined);
      setReviewSheetTarget(null);
      setDistillSheetOpen(true);
      showToast(
        res.items.length > 0
          ? `Prepared ${res.items.length} review item${res.items.length === 1 ? "" : "s"}`
          : "Nothing new to capture"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to distill thread", "error");
    } finally {
      setDistillBusy(false);
    }
  }, [distillBusy, loadWorkspaceDetails, showToast]);

  const handleRunErrorAction = useCallback(
    async (errMsg: ThreadMessage, action: RunErrorAction, handoff: HandoffOptions = {}) => {
      const targetThread =
        threadsRef.current.find((t) => t.id === errMsg.threadId) ?? activeThread;
      if (!targetThread || runsByThreadRef.current[targetThread.id]) return;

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
      const prevUser = requestBefore(messagesByThreadRef.current[targetThread.id] ?? [], errMsg.id);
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
      if (action.id === "ask_other_agent" && action.targetAgent) {
        setSelectedAgentForThread(targetThread.id, action.targetAgent);
      }
      const files = requestFiles(targetThread.id, errMsg.id, nextAgent);
      const turnOpts = {
        // Files he sent without words go again without words.
        promptText: files && !prevUser?.content?.trim() ? "" : retryPrompt,
        files,
        agent: nextAgent,
        ...(personaRetry ? { persona: personaRetry.persona, explicitTarget: true } : {}),
        // The same request: his words, with the frame Tidy up added to them.
        tidyFrame: coerceTidyFrameChoice(prevUser?.metadata?.tidyFrame) ?? undefined,
        tidyFrameShown: (prevUser?.metadata?.tidyFrame as { text?: string } | undefined)?.text,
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
            onConfirm: () => {
              setHeavySendPrompt(null);
              void executePromptInThread({ ...turnOpts, heavySendApproval: heavyErr.heavy.approvalKey });
            },
            onCancel: () => setHeavySendPrompt(null)
          });
        }
      }
    },
    [
      activeThread,
      executePromptInThread,
      grokBotOff,
      handleCompactSession,
      handlePickCapacity,
      requestFiles,
      selectedAgent,
      setSelectedAgentForThread
    ]
  );

  /**
   * The out-of-usage card's Continue and Try again (agents plan, slice d). The hub composed the
   * request, with what the stopped turn had already done; the thread moves with the turn.
   */
  const handleQuotaSend = useCallback(
    (errMsg: ThreadMessage, agent: AccountAgentId, promptText: string) => {
      const targetThread = threadsRef.current.find((t) => t.id === errMsg.threadId);
      if (!targetThread || runsByThreadRef.current[targetThread.id]) return;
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
              onConfirm: () => {
                setHeavySendPrompt(null);
                void runQuota(heavyErr.heavy.approvalKey);
              },
              onCancel: () => setHeavySendPrompt(null)
            });
          }
        }
      };
      void runQuota();
    },
    [requestFiles, runStreamingTurn, setSelectedAgentForThread]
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
      // The hub decides: a wait or a live run ignores "reviewed".
      setThreadStatuses((prev) => {
        const status = prev.get(threadId)?.status;
        if (status !== "done-unreviewed" && status !== "error") return prev;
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
    enabled: calmUi && !narrow,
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
  // A brief opened from the push or a link counts as read: no offer interrupts that day after it.
  const openMorningBrief = morning.open;
  useEffect(() => {
    if (homeOn && openedBriefDate) openMorningBrief(openedBriefDate);
  }, [homeOn, openedBriefDate, openMorningBrief]);

  const openReviewForScope = useCallback(
    async (scope: { workspaceId: string; threadId?: string | null }) => {
      const seq = ++reviewLoadSeqRef.current;
      const threadId = scope.threadId ?? null;
      setReviewSheetTarget({
        workspaceId: scope.workspaceId,
        threadId,
        items: [],
        loading: true,
        error: null
      });
      setDistillSheetOpen(true);
      try {
        const items = await fetchReviewItems({
          workspaceId: scope.workspaceId,
          threadId: threadId ?? undefined,
          status: "pending"
        });
        if (reviewLoadSeqRef.current !== seq) return;
        setReviewSheetTarget({
          workspaceId: scope.workspaceId,
          threadId,
          items,
          loading: false,
          error: null
        });
      } catch (err) {
        if (reviewLoadSeqRef.current !== seq) return;
        setReviewSheetTarget({
          workspaceId: scope.workspaceId,
          threadId,
          items: [],
          loading: false,
          error: err instanceof Error ? err.message : "Failed to load proposals"
        });
      }
    },
    []
  );

  const agyAccountSnap = useMemo(
    () => accountsState.accounts?.find((a) => a.agent === "antigravity") ?? null,
    [accountsState.accounts]
  );

  const distillOfferState = useMemo(
    () => (distillOfferTick >= 0 ? readDistillOfferState(activeThreadId) : {}),
    [activeThreadId, distillOfferTick]
  );

  const alreadyDistilledOnThread = useMemo(() => {
    if (!activeThreadId) return false;
    return (
      typeof distillOfferState.distilledAtCount === "number" &&
      distillOfferState.distilledAtCount >= messages.length &&
      messages.length > 0
    );
  }, [activeThreadId, distillOfferState.distilledAtCount, messages.length]);

  useEffect(() => {
    const threadTitles = new Map(threads.map((t) => [t.id, t.title]));
    applyTabPresence(
      deriveTabPresence({
        activeRuns: combinedActiveRuns,
        needsYouThreadIds,
        errorThreadIds,
        unreadDoneThreadIds,
        threadTitles
      })
    );
  }, [combinedActiveRuns, errorThreadIds, needsYouThreadIds, threads, unreadDoneThreadIds]);

  const handleOpenWorkspaceFile = useCallback(
    (relPath: string, absPath?: string) => {
      if (isMarkdownPath(relPath)) {
        setMarkdownFile({ relPath, absPath: absPath ?? relPath });
        return;
      }
      const scope = scopeWithFile(relPath, changesRef.current);
      if (scope) {
        openChanges(relPath, scope);
        return;
      }
      void copyToClipboard(relPath).then((ok) => {
        showToast(ok ? `Copied path: ${relPath}` : relPath, ok ? "success" : "info");
      });
    },
    [openChanges, showToast]
  );

  // A file opened from one thread should not stay open over another.
  useEffect(() => {
    setMarkdownFile(null);
  }, [activeThreadId, activeWorkspaceId]);

  const openMascotLab = useCallback(() => {
    if (mascotLabAllowed) setMascotLabOpen(true);
  }, [mascotLabAllowed]);
  const openOutputPreview = useCallback(async (out: RunOutputRecord) => {
    if (!out.missing && !out.generating && await outputAvailable(out.id)) setPreviewOutput(out);
  }, []);
  useEffect(() => {
    const missing = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      const mark = (out: RunOutputRecord) => out.id === id ? { ...out, missing: true } : out;
      setPreviewOutput(out => out?.id === id ? null : out);
      setOutputs(prev => prev.map(mark));
      for (const [tid, rows] of Object.entries(messagesByThreadRef.current)) {
        if (!rows.some(m => m.metadata?.outputs?.some(o => o.id === id))) continue;
        updateThreadMessages(tid, prev => prev.map(m => m.metadata?.outputs?.some(o => o.id === id)
          ? { ...m, metadata: { ...m.metadata, outputs: m.metadata.outputs.map(mark) } } : m));
      }
    };
    window.addEventListener("hub-output-missing", missing);
    return () => window.removeEventListener("hub-output-missing", missing);
  }, [updateThreadMessages]);

  // The inspector covers the workspace, including runs in background threads.
  const inspectorFiles = useMemo(() => {
    const pending = Object.values(runsByThread).flatMap(run => {
      if (run.workspaceId !== activeWorkspaceId) return [];
      const reply = messagesByThread[run.threadId]?.findLast(m => m.id === run.streamingMessageId);
      return reply?.metadata?.outputs?.filter(o => o.generating) ?? [];
    });
    if (!pending.length) return outputs;
    const liveIds = new Set(pending.map(o => o.runId));
    return [...pending, ...outputs.filter(o => !liveIds.has(o.runId))];
  }, [activeWorkspaceId, messagesByThread, outputs, runsByThread]);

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

  // Opening the viewer or dragging a tile changes the strip, but not what a preview asks for.
  const readyPreviewSig = useMemo(() => {
    if (!attachmentsEnabled || !stripHere) return "[]";
    const ready = stripHere.tiles
      .filter((t) => (t.item.state === "ready" || t.item.state === "redacted") && Boolean(t.item.attachmentId))
      .map((t) => ({
        attachmentId: t.item.attachmentId!,
        clientItemId: t.item.clientItemId,
        ...(t.item.selection ? { selection: t.item.selection } : {})
      }));
    return JSON.stringify(ready);
  }, [attachmentsEnabled, stripHere]);
  const readyPreviewItems = useMemo(() => JSON.parse(readyPreviewSig) as AttachmentSendItemInput[], [readyPreviewSig]);
  const effectivePreviewMode: ThreadMode = alwaysEdit ? "edit" : (activeThread?.mode ?? "ask");
  const effectivePreviewModel =
    (isAccountAgent(selectedAgent) ? activeThread?.modelSelections?.[selectedAgent]?.model : undefined) ??
    activeAccountModel ??
    "";
  const pictureSecretApprovalsSig = useMemo(
    () => JSON.stringify(filterPictureSecretApprovals(pictureSecretApprovals, selectedAgent, readyPreviewItems)),
    [pictureSecretApprovals, selectedAgent, readyPreviewItems]
  );
  const stablePreviewSecretApprovals = useMemo(
    () => JSON.parse(pictureSecretApprovalsSig) as string[],
    [pictureSecretApprovalsSig]
  );

  useEffect(() => {
    approvedHeavyKeyRef.current = null;
  }, [
    attachmentStripKey,
    readyPreviewSig,
    selectedAgent,
    selectedPersona,
    effectivePreviewMode,
    effectivePreviewModel,
    pictureSecretApprovalsSig
  ]);

  useEffect(() => {
    if (!attachmentsEnabled || showsAttachmentFixtures() || !activeWorkspaceId || readyPreviewItems.length === 0) {
      setAttachmentPreview(null);
      setAttachmentPreviewLoading(false);
      return;
    }
    if (activeThreadId && openThreadWorkspaceId !== activeWorkspaceId) return;
    const ac = new AbortController();
    setAttachmentPreviewLoading(true);
    let again: number | undefined;
    const ask = (asked: number) =>
      previewAttachmentSend(
        {
          workspaceId: activeWorkspaceId,
          threadId: activeThreadId ?? null,
          agent: selectedAgent,
          persona: turnPersonaFor(selectedAgent, selectedPersona),
          mode: effectivePreviewMode,
          prompt: draftsByThreadRef.current[draftKey] ?? "",
          attachments: readyPreviewItems,
          ...(stablePreviewSecretApprovals.length > 0 ? { pictureSecretApprovals: stablePreviewSecretApprovals } : {})
        },
        ac.signal
      )
        .then((res) => {
          if (ac.signal.aborted) return;
          setAttachmentPreview(res);
          setAttachmentPreviewLoading(false);
          // The hub does not keep him waiting for a slow text reader. It is asked again until it knows.
          if (isReadingPictures(res) && asked < PICTURE_READING_MAX_RETRIES) {
            again = window.setTimeout(() => void ask(asked + 1), PICTURE_READING_RETRY_MS);
          }
        })
        .catch(() => {
          if (!ac.signal.aborted) {
            setAttachmentPreview(null);
            setAttachmentPreviewLoading(false);
          }
        });
    void ask(0);
    return () => {
      ac.abort();
      window.clearTimeout(again);
    };
  }, [
    attachmentsEnabled,
    activeWorkspaceId,
    activeThreadId,
    openThreadWorkspaceId,
    selectedAgent,
    selectedPersona,
    effectivePreviewMode,
    effectivePreviewModel,
    draftKey,
    readyPreviewItems,
    stablePreviewSecretApprovals
  ]);

  // Only for files that are really on the strip now: a preview can still be of the ones before.
  const chipBlocks = useMemo(() => {
    const here = new Set(readyPreviewItems.map((item) => item.attachmentId));
    return attachmentPreview?.supported ? attachmentPreview.blocks.filter((block) => here.has(block.attachmentId)) : [];
  }, [attachmentPreview, readyPreviewItems]);
  // Sample files have no bytes in the hub, so nothing is asked of it for them.
  const attachmentScope = activeWorkspaceId && !showsAttachmentFixtures() ? { workspaceId: activeWorkspaceId, threadId: activeThreadId } : null;
  const chipsHere = useMemo(() => (tidyRunning ? [] : screenshotChips(chipBlocks, prompt)), [tidyRunning, chipBlocks, prompt]);
  const handleScreenshotChip = (chip: ScreenshotChip) => {
    const { text, caret } = appendWords(prompt, chip.words);
    pendingCaretRef.current = { key: draftKey, caret };
    setPrompt(text);
    markComposerTyping();
    if (!nativeComposer && !touchOnly) composerRef.current?.focus({ preventScroll: true });
  };

  const attachmentPreviewMatchesReady = useMemo(() => {
    if (!attachmentPreview || attachmentPreview.blocks.length !== readyPreviewItems.length) return false;
    return readyPreviewItems.every((item, idx) => attachmentPreview.blocks[idx]?.attachmentId === item.attachmentId);
  }, [attachmentPreview, readyPreviewItems]);

  const attachmentCostHint = useMemo(
    () => (attachmentsEnabled && readyPreviewItems.length > 0 && attachmentPreviewMatchesReady
      ? buildAttachmentCostHint(attachmentPreview, { engineLabel: agentDisplayName })
      : null),
    [attachmentsEnabled, readyPreviewItems.length, attachmentPreviewMatchesReady, attachmentPreview, agentDisplayName]
  );
  const composerPlaceholderText = homeB ? HOME_PLACEHOLDER : composerPlaceholder({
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

  const attachmentSyncTimersRef = useRef<Record<string, number>>({});
  /** Drafts being saved for a send: an edit made meanwhile waits, so it cannot replace what is sent. */
  const savingForSendRef = useRef(new Set<string>());
  useEffect(() => {
    return () => {
      for (const timer of Object.values(attachmentSyncTimersRef.current)) {
        window.clearTimeout(timer);
      }
      attachmentSyncTimersRef.current = {};
    };
  }, []);

  const scheduleAttachmentDraftSync = useCallback((key: string, delayMs = 250) => {
    if (!attachmentsEnabled) return;
    if (showsAttachmentFixtures()) return;
    const prevTimer = attachmentSyncTimersRef.current[key];
    if (prevTimer !== undefined) window.clearTimeout(prevTimer);
    attachmentSyncTimersRef.current[key] = window.setTimeout(() => {
      delete attachmentSyncTimersRef.current[key];
      if (savingForSendRef.current.has(key)) return scheduleAttachmentDraftSyncRef.current(key);
      const wsId = activeWorkspaceIdRef.current;
      const tid = activeThreadIdRef.current;
      const fallbackTarget =
        key === activeStripKeyRef.current && wsId
          ? tid
            ? { workspaceId: wsId, threadId: tid }
            : { workspaceId: wsId, preThreadKey: getOrCreatePreThreadKey(wsId) }
          : null;
      const target = attachmentDraftTargetRef.current[key] ?? fallbackTarget;
      if (!target) return;
      attachmentDraftTargetRef.current[key] = target;
      const strip = attachmentStripsRef.current[key];
      const promptKey = attachmentPromptKeyRef.current[key] ?? (target.threadId ?? LEGACY_HOME_DRAFT);
      const text = draftsByThreadRef.current[promptKey] ?? "";
      const baseRevision = attachmentDraftRevisionRef.current[key] ?? 0;
      const items = (strip?.tiles ?? []).map(
        (t): Partial<AttachmentDraftItem> & Record<string, unknown> => ({ ...t.item })
      );
      queueAttachmentDraftSave(target, { baseRevision, text, items });
      void flushAttachmentDraftTarget(target).then((res) => {
        if (res.status === "synced") {
          attachmentDraftRevisionRef.current[key] = res.draft.revision;
          attachmentDraftSyncedRef.current[key] = { text: res.draft.text, ids: draftFilesSignature(res.draft.items) };
        } else if (res.status === "conflict" && res.draft) {
          joinServerDraftRef.current(key, promptKey, res.draft);
        } else if (res.status === "already_sent" && res.draft) {
          attachmentDraftRevisionRef.current[key] = res.draft.revision;
          // What is here now is a new draft: save it as one.
          if (attachmentStripsRef.current[key]?.tiles.length) scheduleAttachmentDraftSyncRef.current(key);
        }
      });
    }, delayMs);
  }, [attachmentsEnabled]);
  scheduleAttachmentDraftSyncRef.current = scheduleAttachmentDraftSync;
  // Next to files the words are part of the same draft, so they are saved with them.
  useEffect(() => {
    if (!hasFiles || !hydratedAttachmentDraftKeysRef.current.has(attachmentStripKey)) return;
    const synced = attachmentDraftSyncedRef.current[attachmentStripKey];
    if (synced && synced.text !== prompt) scheduleAttachmentDraftSync(attachmentStripKey, 800);
  }, [prompt, hasFiles, attachmentStripKey, scheduleAttachmentDraftSync]);

  const getAttachmentUploadManager = useCallback((): AttachmentUploadManager => {
    if (!attachmentUploadManagerRef.current) {
      attachmentUploadManagerRef.current = createAttachmentUploadManager({
        host: {
          getItems: (key) => (attachmentStripsRef.current[key]?.tiles ?? []).map((t) => t.item),
          updateStrip: (key, apply) =>
            updateStripMapForKey(key, apply, attachmentStripsRef, setAttachmentStripsByKey),
          onDraftChanged: (key) => scheduleAttachmentDraftSyncRef.current(key),
          onNotice: (message, tone) => showToast(message, tone),
          isMobileUpload: () => isMobileUploadRef.current,
          requestMobileUploadConfirm: (pending) => {
            setMobileUploadPrompt({
              totalBytes: pending.totalBytes,
              fileCount: pending.fileCount,
              firstFilename: pending.firstFilename,
              onConfirm: () => {
                setMobileUploadPrompt(null);
                pending.confirm();
              },
              onCancel: () => {
                setMobileUploadPrompt(null);
                pending.cancel();
              }
            });
          }
        }
      });
    }
    return attachmentUploadManagerRef.current;
  }, [showToast]);

  requestReselectRef.current = (clientItemId: string) => {
    reselectItemIdRef.current = clientItemId;
    reselectInputRef.current?.click();
  };

  const openAttachmentPicker = (source: "photos" | "camera" | "files") => {
    reselectItemIdRef.current = null;
    if (nativeComposer && postNativeAttachmentPicker(source, draftKey)) {
      return;
    }
    if (source === "photos") photosInputRef.current?.click();
    else if (source === "camera") cameraInputRef.current?.click();
    else filesInputRef.current?.click();
  };

  const enqueuePickedFiles = (files: readonly File[], source: AttachmentIntakeSource) => {
    if (!attachmentsEnabled || !activeWorkspaceId || files.length === 0) return;
    const key = attachmentStripKey;
    const target = activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
    attachmentDraftTargetRef.current[key] = target;
    attachmentPromptKeyRef.current[key] = draftKey;
    getAttachmentUploadManager().enqueueFiles({
      targetKey: key,
      scope: { workspaceId: activeWorkspaceId, threadId: activeThreadId ?? null },
      files,
      source
    });
  };

  const handleReselectFile = (clientItemId: string, file: File) => {
    if (!attachmentsEnabled || !activeWorkspaceId) return;
    const key = attachmentStripKey;
    const target = activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
    attachmentDraftTargetRef.current[key] = target;
    attachmentPromptKeyRef.current[key] = draftKey;
    getAttachmentUploadManager().reselectFile({
      clientItemId,
      targetKey: key,
      scope: { workspaceId: activeWorkspaceId, threadId: activeThreadId ?? null },
      file
    });
  };

  const handleNativeAttachFiles = (payload: {
    key: string;
    source: NativeAttachmentSource;
    files: NativeAttachedFilePayload[];
    accompanyingText?: string | null;
  }) => {
    if (!attachmentsEnabled || payload.key !== draftKey) return;
    const decodedFiles: File[] = [];
    const preUploaded: Array<{
      filename: string;
      mimeType: string;
      sizeBytes: number;
      attachmentId: string;
      uploadId: string | null;
    }> = [];

    for (const item of payload.files) {
      if (item.dataBase64) {
        const file = decodeBase64ToFile({
          filename: item.filename,
          mimeType: item.mimeType,
          dataBase64: item.dataBase64
        });
        if (file) decodedFiles.push(file);
      } else if (item.attachmentId) {
        preUploaded.push({
          filename: item.filename || "attachment",
          mimeType: item.mimeType || "application/octet-stream",
          sizeBytes: item.sizeBytes ?? 0,
          attachmentId: item.attachmentId,
          uploadId: item.uploadId ?? null
        });
      }
    }

    if (payload.accompanyingText && payload.accompanyingText.trim()) {
      const incoming = payload.accompanyingText;
      draftOriginRef.current = notePaste(draftOriginRef.current, incoming);
      setPromptForKey(draftKey, (cur) => (cur ? `${cur}\n${incoming}` : incoming));
    }

    if (decodedFiles.length > 0) {
      setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
      enqueuePickedFiles(decodedFiles, payload.source);
    }

    if (preUploaded.length > 0 && activeWorkspaceId) {
      const key = attachmentStripKey;
      const target = activeThreadId
        ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
        : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
      attachmentDraftTargetRef.current[key] = target;
      attachmentPromptKeyRef.current[key] = draftKey;
      const tiles = preUploaded.map((p, idx) => ({
        item: {
          clientItemId: `nat_${Date.now().toString(36)}_${idx}`,
          attachmentId: p.attachmentId,
          uploadId: p.uploadId,
          filename: p.filename,
          mimeType: p.mimeType,
          sizeBytes: p.sizeBytes,
          acknowledgedBytes: p.sizeBytes,
          state: "ready" as const,
          destination: "agent_only" as const,
          workspaceRelPath: null,
          selection: null
        },
        preparingStage: "ready" as const,
        isPlaceholder: false,
        hasEntered: false
      }));
      updateStripMapForKey(
        key,
        (cur) => addPlaceholderTiles(cur, tiles),
        attachmentStripsRef,
        setAttachmentStripsByKey
      );
      scheduleAttachmentDraftSync(key);
    }
  };

  const handleNativeAttachUnavailable = (payload: {
    key: string;
    source: NativeAttachmentSource;
    reason: "cancelled" | "denied" | "missing_bytes" | "unavailable";
    detail?: string;
  }) => {
    if (!attachmentsEnabled || payload.key !== draftKey) return;
    if (payload.reason === "cancelled") return;
    if (payload.reason === "missing_bytes") {
      setMissingBytesKey(attachmentStripKey);
      return;
    }
    const msg = unavailableSourceMessage(payload.source, payload.reason, payload.detail);
    if (msg) showToast(msg, "error");
  };

  const handleNativeComposerMenu = (id: string) => {
    const [kind, value] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    if (id === "attach:photos") {
      openAttachmentPicker("photos");
      return;
    }
    if (id === "attach:camera") {
      openAttachmentPicker("camera");
      return;
    }
    if (id === "attach:files") {
      openAttachmentPicker("files");
      return;
    }
    if (id === "tidy") handleStartTidy();
    else if (id === "copy") void navigator.clipboard?.writeText(prompt).then(() => showToast("Message copied"), () => undefined);
    else if (id === "compact") void handleCompactSession();
    else if (id === "actions") setCommandOpen(true);
    else if (kind === "agent") void handleSelectAgent(value);
    else if (kind === "mode" && (value === "ask" || value === "edit")) void handleToggleMode(value);
    else if (kind === "model" && isAccountAgent(selectedAgent)) void accountsState.select(selectedAgent, { model: value });
    else if (kind === "effort" && isAccountAgent(selectedAgent)) void accountsState.select(selectedAgent, { effort: value as EffortLevel });
  };

  const dropZoneRef = useRef(createDropZoneState());
  const dropDeduperRef = useRef(createDropEventDeduper());
  const [dropOverlayState, setDropOverlayState] = useState<{ active: boolean; countHint: number | null }>({
    active: false,
    countHint: null
  });

  const dispatchDropZone = useCallback((action: DropZoneAction) => {
    const next = dropZoneReducer(dropZoneRef.current, action);
    if (next === dropZoneRef.current) return;
    dropZoneRef.current = next;
    setDropOverlayState((prev) =>
      prev.active === next.active && prev.countHint === next.fileCountHint
        ? prev
        : { active: next.active, countHint: next.fileCountHint }
    );
  }, []);

  useEffect(() => {
    if (!attachmentsEnabled || viewMode !== "thread") {
      dispatchDropZone({ type: "reset" });
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dropZoneRef.current.active) {
        e.preventDefault();
        dispatchDropZone({ type: "escape_cancel" });
      }
    };
    const onWindowDragOver = (e: DragEvent) => {
      if (hasFileDragPayload(e.dataTransfer)) {
        e.preventDefault();
      }
    };
    const onWindowDrop = (e: DragEvent) => {
      if (hasFileDragPayload(e.dataTransfer)) {
        e.preventDefault();
        dropDeduperRef.current.claim(e);
        dispatchDropZone({ type: "drop" });
      }
    };
    const onDragEnd = () => dispatchDropZone({ type: "drag_end" });
    const onBlur = () => dispatchDropZone({ type: "drag_end" });

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("dragover", onWindowDragOver);
    window.addEventListener("drop", onWindowDrop);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("dragover", onWindowDragOver);
      window.removeEventListener("drop", onWindowDrop);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("blur", onBlur);
    };
  }, [attachmentsEnabled, viewMode, dispatchDropZone]);

  const handleThreadCanvasDrop = (nativeEvent: object, dataTransfer: DataTransfer | null) => {
    if (!attachmentsEnabled || viewMode !== "thread") return;
    if (!hasFileDragPayload(dataTransfer)) return;
    if (!dropDeduperRef.current.claim(nativeEvent)) return;
    const accept = shouldAcceptDrop(dropZoneRef.current);
    dispatchDropZone({ type: "drop" });
    if (!accept) return;

    const extracted = extractDroppedFiles(dataTransfer);
    if (extracted.skippedDirectories.length > 0) {
      const label = extracted.skippedDirectories.slice(0, 2).join(", ");
      const suffix = extracted.skippedDirectories.length > 2 ? ", …" : "";
      showToast(`Folders can't be attached directly — select the files inside ${label}${suffix}.`, "error");
    }
    if (extracted.files.length > 0) {
      setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
      enqueuePickedFiles(extracted.files, "drop");
    } else if (extracted.unreadableCount > 0 && extracted.skippedDirectories.length === 0) {
      setMissingBytesKey(attachmentStripKey);
    }
  };

  const deepLinkAtRef = useRef<number | null>(null);
  /** The palette's "Weekly brain digest" bumps this, so Home shows the digest on any day. */
  const [digestRequest, setDigestRequest] = useState(0);
  // A thread opened from Projects may belong to a different project than the draft underneath.
  const homeDestination = useRef<string | null>(null);
  useEffect(() => {
    if (phone && homeB && !booting) homeDestination.current = activeWorkspaceId;
  }, [phone, homeB, booting, activeWorkspaceId]);
  const returnToDraft = useCallback(() => {
    setMobileInspectorOpen(false);
    const destination = workspaces.find(w => w.id === homeDestination.current);
    openNewDraft(destination?.id ?? activeWorkspaceIdRef.current);
  }, [openNewDraft, workspaces]);
  useNativeThreadBack(
    phone && !booting && !jobPage && !workspaceRoute && !phoneCovered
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
      soundEnabled,
      pendingReviewCount: viewMode === "hub" ? pendingReviewItems.length : reviewItems.length,
      inspectorOpen: inspectorLayoutMode === "sheet" ? mobileInspectorOpen : inspector.open,
      sidebarCollapsed: narrow ? !mobileNavOpen : sidebarCollapsed,
      inThread: viewMode === "thread",
      brainstorm: viewMode === "thread" && activeThread?.threadKind === "brainstorm",
      reExplained: viewMode === "thread" && Boolean(activeThread?.preferenceCorrectionAt),
      activeWorkspaceId,
      touch: touchOnly,
      mascotLab: mascotLabAllowed,
      usage: showAccountControls,
      macInbox: workspaceHome,
      draftMovable: calmUi && viewMode === "thread" && !activeThreadId
    },
    {
      openPalette: () => setCommandOpen((v) => !v),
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
      openUsage: () => setUsageOpenSignal((n) => n + 1),
      openAutoRuns: () => setAutoRunSheetOpen(true),
      logFriction: () => openAutoRunInput(),
      markAnnoyingEffect: () => showToast(markLastFlourish()),
      handOffLatest: () => window.dispatchEvent(new Event(REPLY_HANDOFF_EVENT)),
      moveDraft: (wsId) => moveDraftHere(wsId)
    }
  );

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
          if (found) {
            void selectThreadRef.current(found);
          } else if (tid) {
            void fetchThread(tid)
              .then((res) => {
                if (ticket!==linkRequest.current) return;
                if (res?.thread && !(workspaceHome && res.thread.archivedAt)) void selectThreadRef.current(res.thread);
                else if(workspaceHome) setError("That thread is unavailable.");
              })
              .catch(() => { if(workspaceHome && ticket===linkRequest.current) setError("That thread is unavailable. Choose another thread."); });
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
      const returned = Date.now();
      const ticket = linkRequest.current;
      // A notification's link may land just after: give it a moment before deciding.
      pendingReturn = window.setTimeout(() => {
        if (phone) {
          if (leftAt !== null && ticket === linkRequest.current && !document.hidden &&
              reopensOnHome(leftAt, returned, reopenLimitMs(), deepLinkAtRef.current, true)) onPhoneReturn.current();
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
  const renderComposerPlus = () =>
    attachmentsEnabled || calmThread || (phone && homeB) ? (
                      <AttachmentPlusMenu
                        attach={attachmentsEnabled}
                        extra={calmThread ? calmPlusRows : phone && homeB ? calmPlusRows.filter(row => !["projects","tidy","context"].includes(row.id)) : undefined}
                        project={
                          homeB
                            ? {
                                name: activeWorkspace.name,
                                destinations: workspaces.map((w) => ({ id: w.id, name: w.name, current: w.id === activeWorkspaceId })),
                                onBrowse: (id) => setWorkspaceRoute({view:"project",id}),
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
                      combined={calmThread}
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

  const renderLivingBuddy = () => {
    const streamingMsg =
      viewMode === "thread" && streamingMessageId
        ? (messages.find((m) => m.id === streamingMessageId) ?? null)
        : null;
    const lastAssistant =
      viewMode === "thread"
        ? ([...messages].reverse().find((m) => m.role === "assistant") ?? null)
        : null;
    const contextMsg = streamingMsg ?? lastAssistant;
    const pendingQuestionsCount = streamingMsg || viewMode !== "thread" ? 0 : pendingQuestionCount(messages);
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
    const hasRunError = Boolean(error || (!streamingMsg && lastAssistant?.metadata?.error));
    const errorRecoverable =
      !error && typeof lastAssistant?.metadata?.error === "string"
        ? isRecoverableRunError(lastAssistant.metadata.error, { agent: lastAssistant.agent, interrupted: Boolean(lastAssistant.metadata.interrupted) })
        : false;
    const wrapUpOffer = canOfferDistill ? "Done! Save what we learned?" : null;

    // Calm UI: the thread's one status, on the bar's edge (ADR 0066 decisions 2 and 17).
    let calmSlot: ReactNode = null;
    let calmActive = false;
    let returned: ComponentProps<typeof LivingBuddy>["returned"] = null;
    if (calmThread) {
      const own = calmStatus({
        streaming: Boolean(streamingMsg),
        activity,
        hasError: hasRunError,
        errorRecoverable,
        pendingQuestions: pendingQuestionsCount,
        question: pendingQuestionsCount > 0 ? pendingBatch(messages)?.metadata?.questions?.[0]?.question : null,
        isPendingGrok,
        recentlyFinished: isRecentlyFinished,
        changedFiles: contextMsg?.metadata?.changedFiles?.length ?? 0,
        offer: wrapUpOffer
      });
      const { status, open, announce } = composeReturn(own, returnResult?.items ?? [], {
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
          : status.kind === "needs-you" && pendingQuestionsCount > 0
            ? () => jumpToQuestion(true)
            : status.kind === "done" && wrapUpOffer
              ? () => void handleSaveWhatWeLearned()
              : null;
      const sentAt = streamingMsg ? Date.parse(streamingMsg.createdAt) : Number.NaN;
      calmSlot = <CalmStatus status={status} onHosts={setCalmHosts} action={action} down={away && !open}
        onExtra={open ? openReturned : null} returned={returnResult ? { id: returnResult.id, announce } : null}
        quietUntil={Number.isFinite(sentAt) ? sentAt + WAIT_CALM_QUIET_MS : null} />;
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
        calmSlot={calmSlot}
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
      calm={calmUi && !narrow}
      onToggleCollapse={opts.onToggleCollapse}
      onGoHome={phone ? returnToDraft : goHome}
      onProjectTools={workspaceHome ? (id,view) => { setMobileNavOpen(false); setWorkspaceRoute({view,id}); } : undefined}
      onSelectWorkspace={(wsId) => {
        void handleOpenWorkspace(wsId);
      }}
      revealProject={revealProject}
      draftDestination={homeB ? activeWorkspaceId : null}
      onSelectThread={(t) => {
        void handleSelectThread(t);
      }}
      onNewThread={(wsId) => {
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
  const inspectorOverview = useMemo(() => {
    const isRepo = activeWorkspace.kind === "repo";
    const usage = resolveThreadContextUsage(activeThread ?? null, selectedAgent, activeAccountModel);
    const context = contextSummary({
      usedTokens: usage.usage?.usedTokens ?? null,
      windowTokens: usage.effectiveWindow ?? null,
      fraction: usage.fraction,
      memoryFiles: telemetry?.contextBudget?.sources.length ?? 0
    });
    const runningRuns = activeRuns.filter((r) => r.status === "running" && r.workspaceId === activeWorkspaceId);
    const running = runningRuns.length;
    const threadStatus = activeThreadId ? threadStatuses.get(activeThreadId) : undefined;
    return {
      changes: changesSummary(isRepo ? selectedChanges : null, isRepo ? shownChanges.changes : null),
      context,
      health: healthSummary({
        agents: telemetry?.agents ?? [],
        tools: telemetry?.tools ?? null,
        activeAgentId: selectedAgent,
        runningCount: running,
        threadError: threadStatus?.status === "error" ? (threadStatus.reason ?? "unknown error") : null,
        contextPercent: context.percent
      }),
      running: runningRuns.map((r) => ({
        id: r.id,
        agent: getAgentVisual(r.agent).shortName,
        title: threads.find((t) => t.id === r.threadId)?.title ?? "Untitled thread",
        startedAt: r.startedAt
      }))
    };
  }, [activeWorkspace.kind, activeThread, selectedAgent, activeAccountModel, telemetry, activeRuns, activeWorkspaceId, activeThreadId, threadStatuses, selectedChanges, shownChanges.changes, threads]);

  // Review comments go to the agent as one turn (ADR 0048 D4): through the queue, so they wait
  // behind a running turn and go out at once when the thread is idle.
  const sendReviewComments = (text: string) => {
    if (!activeThread) return;
    const running = Boolean(runsByThreadRef.current[activeThread.id]);
    updateQueuedPrompts((prev) => [
      ...prev,
      {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text,
        agent: selectedAgent,
        persona: turnPersonaFor(selectedAgent, selectedPersona),
        threadId: activeThread.id
      }
    ]);
    hapticFor("send");
    playSound("sent");
    showToast(running ? "Comments queued for after this turn" : "Comments sent to the agent");
  };

  const changesReview =
    activeWorkspace.kind === "repo" ? (
      <ChangesReview
        key={JSON.stringify([activeWorkspaceId, activeThreadId])}
        workspaceId={activeWorkspaceId}
        threadId={activeThreadId}
        changes={shownChanges.changes}
        error={shownChanges.error}
        controls={shownChanges}
        main={mainFolder}
        onMainChange={chooseMainFolder}
        scope={changesScope}
        onScopeChange={chooseScope}
        turn={reviewFocus.thread === activeThreadId && reviewFocus.turn !== undefined ? (reviewFocus.checked ? "gone" : "checking") : undefined}
        focusFile={reviewFocus.thread === activeThreadId ? reviewFocus.path : null}
        focusAt={reviewFocus.at}
        fullScreen={inspectorLayoutMode === "sheet"}
        reload={reloadChanges}
        writable={Boolean(activeThread) && !activeThread?.autoRunId && !busy && !gitError}
        onOpenCommit={() => openDiffDrawer(null)}
        canRevert={Boolean(gitStatus?.isWorktree) && !activeThread?.autoRunId}
        onSendComments={activeThread && !activeThread.autoRunId ? sendReviewComments : undefined}
      />
    ) : undefined;

  // Context and Files drill-ins (ADR 0048 D5).
  const contextBudget = telemetry?.contextBudget ?? contextData?.bundleMeta ?? null;
  const contextSegments = useMemo(() => {
    const usage = resolveThreadContextUsage(activeThread ?? null, selectedAgent, activeAccountModel);
    return contextBreakdown({
      usedTokens: usage.usage?.usedTokens ?? null,
      percent: inspectorOverview.context.percent,
      sources: contextBudget?.sources ?? [],
      agent: selectedAgent,
      filesTokens: filesReadTokens(messages.flatMap((m) => m.metadata?.activity ?? []))
    });
  }, [activeThread, selectedAgent, activeAccountModel, inspectorOverview.context.percent, contextBudget, messages]);
  const contextUsageNow = resolveThreadContextUsage(activeThread ?? null, selectedAgent, activeAccountModel);
  const threadSince = activeThread?.createdAt ?? null;
  const contextDetail = (
    <LazyContextDetail
      key={activeWorkspaceId}
      workspaceId={activeWorkspaceId}
      threadId={activeThreadId}
      since={threadSince}
      percent={inspectorOverview.context.percent}
      usedTokens={contextUsageNow.usage?.usedTokens ?? null}
      windowTokens={contextUsageNow.effectiveWindow ?? null}
      segments={contextSegments}
      loaded={loadedMemoryFiles(contextBudget?.sources ?? [])}
      injected={contextBudget ? contextBudget.injected !== false : false}
      onChanged={() => void refreshAll()}
    />
  );
  const runTitles = useMemo(() => {
    const titles = new Map<string, string>();
    let prompt: string | null = null;
    for (const m of messages) {
      if (m.role === "user") prompt = (m.content || attachmentSendLabel(m.metadata?.attachments ?? [])).split("\n")[0]!.trim().slice(0, 80);
      else if (prompt) titles.set(m.id, prompt);
    }
    return titles;
  }, [messages]);

  const renderInspector = (onClose: (pointer: boolean) => void) => (
    <Suspense fallback={null}>
      <InspectorPanel
        view={inspector.view}
        onViewChange={view => view === "changes" ? openChanges(null) : inspector.setView(view)}
        overview={inspectorOverview}
        changesReview={changesReview}
        contextDetail={contextDetail}
        runTitleFor={(out) => (out.messageId ? (runTitles.get(out.messageId) ?? null) : null)}
        onSendFeedback={(out) => {
          const draft = (draftsByThreadRef.current[draftKeyRef.current] ?? "").trimEnd();
          const text = feedbackPrompt(out);
          handleEditResend(draft ? `${draft}\n\n${text}` : text);
          if (inspectorLayoutMode === "sheet") closeMobileInspector();
        }}
        onStopRun={(runId) => void cancelRun(runId).catch(() => showToast("Could not stop the run"))}
        contextData={contextData}
        decisions={decisions}
        lessons={lessons}
        decisionsSource={decisionsSource}
        lessonsSource={lessonsSource}
        outputs={inspectorFiles}
        pendingReviewCount={reviewItems.length}
        telemetry={telemetry}
        gitStatus={gitStatus}
        brainSyncStatus={brainSyncStatus}
        brainSyncBusy={brainSyncBusy}
        lastBrainSyncResult={lastBrainSyncResult}
        identity={identity}
        theme={theme}
        alwaysEdit={alwaysEdit}
        savedToken={getSavedToken()}
        onSyncBrain={handleSyncBrain}
        onOpenDiffDrawer={(filePath) => openDiffDrawer(filePath ?? null)}
        onOpenCapture={(kind) => {
          setCaptureDraft({ kind });
          setCaptureModalOpen(true);
        }}
        onOpenDecisionHistory={(topic) => {
          setDecisionModalTopic(topic);
          setDecisionModalOpen(true);
        }}
        onOpenDistillReview={() => setDistillSheetOpen(true)}
        onOpenOutput={openOutputPreview}
        onToggleTheme={toggleTheme}
        onSaveToken={(token) => {
          setSavedToken(token);
          void refreshAll();
        }}
        onRefreshTools={async () => {
          const tel = await fetchTelemetry(activeWorkspaceId, true);
          setTelemetry(tel);
          showToast("Refreshed host tool health");
        }}
        onClose={onClose}
      />
    </Suspense>
  );

  return (
    <div data-calm-ui={calmUi} className="studio-shell flex w-full overflow-hidden bg-surface-canvas text-fg">
      {/* Desktop sidebar: shown from 900 px, hidden (drawer) below (ADR 0048 B4); 220–360 px, remembered. */}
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
        data-craft={homeB ? "home" : undefined}
        data-home-state={homeB && homeProjection ? homeStateSummary(homeProjection) : undefined}
        data-home={homeB && !nativeComposer ? "b" : undefined}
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
                <button type="button" className="btn min-h-[44px] rounded-full" aria-label="Open projects and threads"
                  onClick={(e) => { e.currentTarget.focus(); setWorkspaceRoute({view:"projects"}); }}>
                  <PanelLeft aria-hidden size={16} /> Projects
                </button>
              ) : (
                <button type="button" className="btn-icon min-h-[44px] min-w-[44px]" aria-label="Back" onClick={returnToDraft}>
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
                phone={phone ? {
                  usage: phoneUsage && ("pct" in phoneUsage ? `${phoneUsage.pct}% used` : `Usage ${phoneUsage.kind}`),
                  drawer: () => setMobileNavOpen(true),
                  inbox: goHome,
                  newThread: () => void handleNewThread(activeWorkspaceId),
                  changes: showChangesBadge || aheadCommits > 0 ? () => openChanges(null, showChangesBadge ? undefined : "branch") : undefined,
                  lab: () => setCraftLabOpen(true)
                } : undefined}
                project={activeWorkspace.name}
                // A job's page carries its own title.
                thread={activeThread && !jobPage ? { id: activeThread.id, title: activeThread.title, pinned: Boolean(activeThread.pinnedAt) } : null}
                density={activeThreadId && messages.length > 0 ? density : null}
                onDensity={setDensity}
                soundEnabled={soundEnabled}
                onToggleSound={toggleSound}
                onRename={(title) => activeThread && void handleRenameThread(activeThread.id, title)}
                onTogglePin={() => activeThread && handlePinThread(activeThread.id, !activeThread.pinnedAt)}
                onSearch={() => setCommandOpen(true)}
                onUsage={phone && !usageAvailable ? () => setWorkspaceRoute({view:"inbox",key:"usage"}) :
                  showAccountControls ? () => setUsageOpenSignal((n) => n + 1) : undefined}
                onAutoRuns={autoRunState ? () => setAutoRunSheetOpen(true) : undefined}
                onFriction={() => openAutoRunInput()}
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

            <div className="ml-auto flex shrink-0 items-center gap-0.5">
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

              {phone && homeB && (
                <button type="button" data-phone-inbox className="btn min-h-[44px] rounded-full" onClick={(e) => { e.currentTarget.focus(); goHome(); }}>
                  Inbox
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

        <div role="status" aria-atomic="true" className="content-lane pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+60px)] z-[70] flex justify-center px-4">
          {toast && (
            <div className="flex min-w-0 max-w-md items-center gap-2.5 rounded-xl bg-surface-overlay px-4 py-2.5 text-ui font-medium text-fg shadow-[var(--shadow-elevated)] anim-toast" data-motion="ambient">
              {toast.tone === "success" ? <Check className="h-4 w-4 shrink-0 text-success-fg" aria-hidden />
                : toast.tone === "error" ? <AlertTriangle className="h-4 w-4 shrink-0 text-danger-fg" aria-hidden />
                : <Info className="h-4 w-4 shrink-0 text-fg-3" aria-hidden />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{toast.message}</span>
            </div>
          )}
        </div>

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
              {threadLoad?.status === "error" && activeThreadId && (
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
                aria-label="Conversation"
                tabIndex={0}
                className="thread-scroller flex-1 overflow-y-auto outline-offset-[-2px] thin-scroll"
              >
                <div ref={threadContentRef} className={messages.length === 0 && !jobPage ? "h-full" : undefined}>
                  {jobPage && (
                    <AutoRunPage job={jobPage} onState={setAutoRunState} onOpenThread={(id) => void openAutoRunThread(id)} onFix={fixInThread} onWrite={focusMessageBox} />
                  )}
                  {homeB && story ? (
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
                    <CalmStatusHostsContext.Provider value={calmThread ? calmHosts : null}>
                    <MessageList
                      key={activeViewKey}
                      onHistoryMount={onHistoryMount}
                      mountHistory={mountHistory}
                      eagerHistory={hasSavedPosition || pendingJumpMessageRef.current?.threadId === activeViewKey || resumedQuestionRef.current?.threadId === activeViewKey}
                      messages={messages}
                      density={density}
                      calm={calmUi}
                      calmSheet={narrow}
                      onRunFooterSeen={handleRunFooterSeen}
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
                      onEditResend={handleEditResend}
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
                      recoveryHandoff={failedTurn && recoveryTarget ? {
                        messageId: failedTurn.id,
                        open: recoveryOpen,
                        onToggle: () => setRecoveryHandoffOpen(recoveryOpen ? null : { messageId: failedTurn.id, target: recoveryTarget }),
                        panel: (
                          <div data-recovery-handoff="" className="mt-3 border-t border-hairline pt-2.5">
                            {recoveryTargets.length > 1 && (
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
                                setRecoveryHandoffOpen(null);
                                setHandoffDrafts((drafts) => {
                                  const next = { ...drafts };
                                  delete next[recoveryKey];
                                  return next;
                                });
                                void handleRunErrorAction(
                                  failedTurn,
                                  { id: "ask_other_agent", label: "Hand off", targetAgent: recoveryTarget },
                                  { handoffIntent: recoveryIntent, handoffOverrideMarkdown: brief }
                                );
                              }}
                            >
                              Hand off to {getAgentVisual(recoveryTarget).shortName}
                            </button>
                          </div>
                        )
                      } : null}
                      quotaTargetFor={quotaTargetFor}
                      onQuotaSend={handleQuotaSend}
                      onQuotaHubSent={handleQuotaHubSent}
                      onSaveWhatWeLearned={handleSaveWhatWeLearned}
                      onAnswerQuestions={handleAnswerQuestions}
                      sendTargets={questionSendTargets}
                      researchRuns={activeResearchRuns}
                      researchWeeklyRuns={activeResearchWeeklyRuns}
                      threadOutputs={outputs}
                      collectingResearchId={collectingResearchId}
                      onCollectResearchAgain={handleCollectResearchAgain}
                    />
                    </CalmStatusHostsContext.Provider>
                  )}
                  {activeThread?.threadKind === "brainstorm" && !awaitingHistory && messages.length > 0 && (
                    <SayBackCard
                      threadId={activeThread.id}
                      lastMessageId={messages.at(-1)?.id ?? null}
                      busy={busy}
                      onNotBrainstorm={() => void toggleBrainstorm()}
                    />
                  )}
                </div>
              </main>
              {!jobPage && <PromptRail prompts={prompts} active={activePrompt} onJump={jumpToPrompt} />}
              {!isNearBottom && messages.length > 0 && (
                <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
                  <button
                    type="button"
                    aria-label="Jump to latest"
                    className="btn min-h-[44px] min-w-[44px] anim-rise pointer-events-auto !rounded-full bg-surface-overlay px-3.5 shadow-[var(--shadow-elevated)] hairline"
                    onClick={(event) => jumpToLatest(event.detail === 0)}
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                    {busy ? "Streaming…" : "Jump to latest"}
                  </button>
                </div>
              )}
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

                {((showColdHint && sendHints.cold) || attachmentCostHint) && (
                  <SendHintBar
                    cold={showColdHint ? sendHints.cold : null}
                    working={compacting}
                    onFresh={() => void handleCompactSession()}
                    onDismissCold={() => setDismissedColdKey(sendHints.cold?.key ?? null)}
                    attachmentHint={attachmentCostHint}
                    onReviewAttachments={
                      stripHere?.tiles[0]
                        ? () => attachmentStripHandlers.onOpenViewer(stripHere.tiles[0]!.item.clientItemId)
                        : undefined
                    }
                    onSwitchEngine={selectedAgent === "grok" ? () => void handleSelectAgent("claude") : undefined}
                  />
                )}

                {handoffStripShown && activeThreadId && isAccountAgent(selectedAgent) && (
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
                {!blockedClaude && !jobPage && <HomeSoot.Provider value={homeB}>{renderLivingBuddy()}</HomeSoot.Provider>}

                {nativeComposer && tidyHere && <TidyRow {...tidyRowProps} state={tidyHere} placement="dock" />}
                {nativeComposer && missingBytesKey === attachmentStripKey && (
                  <MissingBytesNotice
                    placement="dock"
                    onChoose={() => openAttachmentPicker("files")}
                    onDismiss={() => setMissingBytesKey(null)}
                  />
                )}
                {nativeComposer && stripHere && (stripHere.tiles.length > 0 || stripHere.undo) && (
                  <AttachmentTileStrip
                    state={stripHere}
                    placement="dock"
                    preview={attachmentPreview}
                    previewLoading={attachmentPreviewLoading}
                    scope={attachmentScope}
                    engineLabel={agentDisplayName}
                    chips={chipsHere}
                    onChip={handleScreenshotChip}
                    {...attachmentStripHandlers}
                  />
                )}

                {nativeComposer ? (
                  <NativeComposerDock
                    draftKey={draftKey}
                    text={prompt}
                    placeholder={composerPlaceholderText}
                    running={composerRunning}
                    canStop={Boolean(activeRunId)}
                    stopping={stopping}
                    sending={sending}
                    canSend={!awaitingHistory && !blockedClaude}
                    hasAttachments={hasFiles}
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
                      attachmentsEnabled
                    }}
                    tidyStream={tidyStreamHere}
                    tidyOpen={Boolean(tidyHere)}
                    onText={handlePromptChange}
                    onSubmit={({ steer }) => void handleSend(undefined, { steer })}
                    onStop={() => stopGeneration(activeThreadId)}
                    onMenu={handleNativeComposerMenu}
                    onTyping={markComposerTyping}
                    onNativeAttachFiles={handleNativeAttachFiles}
                    onNativeAttachUnavailable={handleNativeAttachUnavailable}
                    voice={{
                      onTranscript: handleVoiceTranscript,
                      onError: showToast,
                      onBusyChange: setVoiceBusy,
                      workspaceId: activeWorkspaceId,
                      threadId: activeThreadId
                    }}
                  />
                ) : (
                <form
                  data-craft="composer"
                  onSubmit={handleSend}
                  aria-busy={sending}
                  className="composer-card"
                  data-job={jobPage && !calmThread ? "" : undefined}
                  data-mode={isEditMode ? "edit" : "ask"}
                  data-calm={calmThread ? "true" : undefined}
                  data-home={homeB && !phone ? "b" : undefined}
                >
                  {stripHere && (stripHere.tiles.length > 0 || stripHere.undo) && (
                    <AttachmentTileStrip
                      state={stripHere}
                      placement="card"
                      preview={attachmentPreview}
                      previewLoading={attachmentPreviewLoading}
                      scope={attachmentScope}
                      engineLabel={agentDisplayName}
                      chips={chipsHere}
                      onChip={handleScreenshotChip}
                      {...attachmentStripHandlers}
                    />
                  )}
                  {missingBytesKey === attachmentStripKey && (
                    <MissingBytesNotice
                      placement="card"
                      onChoose={() => openAttachmentPicker("files")}
                      onDismiss={() => setMissingBytesKey(null)}
                    />
                  )}
                  {calmThread && !jobPage && <div data-calm-plus className="flex min-w-0 items-center gap-[8px]">{renderComposerPlus()}{homeB && renderAgentBar()}</div>}
                  <div className="relative" data-calm-field={calmThread ? "" : undefined}>
                  <textarea
                    ref={composerRef}
                    rows={1}
                    aria-label="Message"
                    aria-readonly={tidyRunning || undefined}
                    aria-busy={tidyRunning || undefined}
                    placeholder={composerPlaceholderText}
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
                        { running: composerRunning, hasText: Boolean(prompt.trim()), hasAttachments: hasFiles }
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
                  {tidyHere && !homeB && <TidyRow {...tidyRowProps} state={tidyHere} />}

                  <div data-composer-controls className={calmThread ? "flex items-center" : "flex items-center gap-1 px-2 pb-2"}>
                    {/* A job's own agent reads the message, so there is nothing to attach or pick. */}
                    {!calmThread && !jobPage && renderComposerPlus()}
                    {!calmThread && !jobPage && renderAgentBar()}

                    <div className={calmThread ? "ml-auto flex shrink-0 items-center gap-[12px]" : "ml-auto flex shrink-0 items-center gap-0.5"}>
                      {!calmThread && <CopyFieldButton value={prompt} label="message" compact />}
                      {!jobPage && <ContextRing
                        {...(calmThread
                          ? { anchorOnly: !calmContextShown, open: calmContextOpen, onOpenChange: setCalmContextOpen, returnFocusTo: composerPlusButton }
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
                      {(!calmThread || calmTidyShown) && <button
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
                      {calmThread && !jobPage && !homeB && renderAgentBar()}
                      <VoiceButton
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
                      ) : composerRunning ? (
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
                          disabled={(!prompt.trim() && !hasFiles) || awaitingHistory || blockedClaude}
                          aria-label="Send message"
                          // Wake the Taptic Engine at touch-down, so the send haptic lands on time.
                          onPointerDown={() => prepareHaptic("send")}
                          data-lit={calmThread && (prompt.trim() || hasFiles) && !awaitingHistory && !blockedClaude ? "true" : undefined}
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
                {tidyHere && homeB && <TidyRow {...tidyRowProps} state={tidyHere} />}
              </div>
            </footer>
          </>
        )}
      </div>

      {/* Right inspector from 1024 px: pushes the thread at ≥ 1100 px, overlays below (ADR 0048 D1). */}
      {inspectorLayoutMode !== "sheet" && (
        <InspectorShell
          open={inspector.open}
          width={inspector.width}
          layout={inspectorLayoutMode}
          animate={inspector.animate}
          wide={inspector.view === "changes" && activeWorkspace.kind === "repo"}
          onResize={inspector.resize}
          onResizeEnd={inspector.resizeEnd}
        >
          {renderInspector(pointer => inspector.setOpen(false, pointer ? "pointer" : "keyboard"))}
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
            onReviewWithClaude={activeThread && !activeThread.autoRunId && !busy ? reviewDiffWithClaude : undefined}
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
            open={commandOpen}
            onOpenChange={setCommandOpen}
            commands={commands}
            workspaces={workspaces}
            threads={visibleThreads}
            chainId={commandChain}
            onChainId={setCommandChain}
            onSelectThread={(thread) => void handleSelectThread(thread)}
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

        {captureModalOpen && (
          <LazyCaptureModal
            open={captureModalOpen}
            onOpenChange={setCaptureModalOpen}
            workspaceId={activeWorkspaceId}
            workspaceName={activeWorkspace.name}
            draft={captureDraft}
            onSaved={async (msg) => {
              await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
              showToast(msg);
            }}
          />
        )}

        {decisionModalOpen && (
          <LazyDecisionHistoryModal
            open={decisionModalOpen}
            onOpenChange={setDecisionModalOpen}
            workspaceId={activeWorkspaceId}
            workspaceName={activeWorkspace.name}
            initialTopic={decisionModalTopic}
            fileSource={decisionsSource?.kind === "file" ? decisionsSource : null}
            onSaved={async (msg) => {
              await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
              showToast(msg);
            }}
          />
        )}

        {distillSheetOpen && (
          <LazyDistillReviewSheet
            open={distillSheetOpen}
            onOpenChange={(open) => {
              setDistillSheetOpen(open);
              if (!open) {
                reviewLoadSeqRef.current += 1;
                setReviewSheetTarget(null);
              }
            }}
            workspaceId={reviewSheetTarget ? reviewSheetTarget.workspaceId : activeWorkspaceId}
            workspaceName={
              reviewSheetTarget
                ? (workspaces.find((w) => w.id === reviewSheetTarget.workspaceId)?.name ?? activeWorkspace.name)
                : activeWorkspace.name
            }
            threadId={reviewSheetTarget ? reviewSheetTarget.threadId : activeThreadId}
            items={reviewSheetTarget ? reviewSheetTarget.items : reviewItems}
            loading={reviewSheetTarget?.loading ?? false}
            loadError={reviewSheetTarget?.error ?? null}
            onRetryLoad={
              reviewSheetTarget
                ? () => void openReviewForScope({
                    workspaceId: reviewSheetTarget.workspaceId,
                    threadId: reviewSheetTarget.threadId
                  })
                : undefined
            }
            onRefresh={async () => {
              const activityPromise = fetchRunActivity()
                .then((res) => setPendingReviewItems(res.pendingReviewItems ?? []))
                .catch(() => undefined);
              if (reviewSheetTarget) {
                const target = reviewSheetTarget;
                await Promise.all([
                  activityPromise,
                  openReviewForScope({ workspaceId: target.workspaceId, threadId: target.threadId }),
                  fetchWorkspaces(false)
                    .then(({ workspaces: wsList }) => setWorkspaces(wsList))
                    .catch(() => undefined),
                  target.workspaceId === activeWorkspaceIdRef.current
                    ? loadWorkspaceDetails(activeWorkspaceIdRef.current, activeThreadIdRef.current)
                    : Promise.resolve()
                ]);
                return;
              }
              await Promise.all([
                activityPromise,
                loadWorkspaceDetails(activeWorkspaceId, activeThreadId),
                fetchWorkspaces(false)
                  .then(({ workspaces: wsList }) => setWorkspaces(wsList))
                  .catch(() => undefined)
              ]);
            }}
            onToast={showToast}
            isRepo={
              reviewSheetTarget
                ? (workspaces.find((w) => w.id === reviewSheetTarget.workspaceId)?.kind ?? "brain") === "repo"
                : activeWorkspace.kind === "repo"
            }
            onJumpToMessage={(messageId, itemThreadId) => {
              const targetThreadId = itemThreadId ?? reviewSheetTarget?.threadId ?? activeThreadIdRef.current;
              setDistillSheetOpen(false);
              setReviewSheetTarget(null);
              if (!targetThreadId) return;
              if (viewModeRef.current === "thread" && activeThreadIdRef.current === targetThreadId) {
                window.setTimeout(() => {
                  mountHistory.current?.(messageId);
                  const el = mainScrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`);
                  if (el) navigateToHistory(el, "center");
                }, 220);
                return;
              }
              const targetThread = threadsRef.current.find((t) => t.id === targetThreadId);
              if (targetThread) {
                pendingJumpMessageRef.current = { threadId: targetThread.id, messageId };
                void handleSelectThread(targetThread);
              }
            }}
          />
        )}

        {markdownFile && (
          <LazyMarkdownFileSheet
            target={markdownFile}
            workspaceId={activeWorkspaceId}
            threadId={activeThreadId}
            hasDiff={(p) => scopeWithFile(p, changesRef.current) !== null}
            onClose={() => setMarkdownFile(null)}
            onOpenDiff={(p) => {
              setMarkdownFile(null);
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
          phone={phone ? {
            drawer: () => { setWorkspaceRoute(null); setMobileNavOpen(true); },
            search: () => { setWorkspaceRoute(null); setCommandOpen(true); },
            inspector: () => { setWorkspaceRoute(null); setMobileInspectorOpen(true); }
          } : undefined}
          navigate={setWorkspaceRoute} error={error} onArchive={handleArchiveThread}
          onHealth={()=>openInspector("health")} recent={morning.feed?.recent.map(b=>b.date)??[]} verdict={morning.verdict}
          onUsage={usageAvailable ? () => setUsageOpenSignal(n => n+1) : undefined}
          onReadBrief={openMorningBrief}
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

        {previewOutput && (
          <LazyOutputPreviewModal
            output={previewOutput}
            onClose={() => setPreviewOutput(null)}
            onDelete={async (id) => {
              await deleteOutput(id);
              await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
              if (activeThreadId) await loadThreadMessages(activeThreadId);
              showToast("Deleted output");
            }}
          />
        )}
      </Suspense>
      <DraftDestinationDialog prompt={destinationPrompt} />
      {attachmentsEnabled && (
        <>
          <HeavySendDialog prompt={heavySendPrompt} />
          <MobileUploadConfirmDialog prompt={mobileUploadPrompt} />
        </>
      )}
      {attachmentsEnabled && (
        <div className="hidden" aria-hidden>
          <input
            ref={photosInputRef}
            type="file"
            accept="image/*"
            multiple
            data-attachment-input="photos"
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (picked.length > 0) {
                setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
                enqueuePickedFiles(picked, "photos");
              }
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            data-attachment-input="camera"
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (picked.length > 0) {
                setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
                enqueuePickedFiles(picked, "camera");
              }
            }}
          />
          <input
            ref={filesInputRef}
            type="file"
            multiple
            data-attachment-input="files"
            onChange={(e) => {
              const picked = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (picked.length > 0) {
                setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
                enqueuePickedFiles(picked, "files");
              }
            }}
          />
          <input
            ref={reselectInputRef}
            type="file"
            data-attachment-input="reselect"
            onChange={(e) => {
              const picked = e.currentTarget.files?.[0] ?? null;
              e.currentTarget.value = "";
              const targetItemId = reselectItemIdRef.current;
              reselectItemIdRef.current = null;
              if (picked && targetItemId) {
                handleReselectFile(targetItemId, picked);
              }
            }}
          />
        </div>
      )}
    </div>
  );
}
