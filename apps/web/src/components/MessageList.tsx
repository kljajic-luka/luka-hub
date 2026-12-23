import { SentBubble } from "./thread/ThreadReading.tsx";
import { useThreadHistory, type MountHistory } from "../hooks/useThreadHistory.ts";
import { noteReplyClick } from "../utils/inspectorSource.ts";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowRightLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  HelpCircle,
  Layers,
  ListPlus,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Send,
  Square
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSeenFor } from "../utils/seenFor.ts";
import { useProseReveal } from "../hooks/useProseReveal.ts";
import { noteTurnRender } from "../craft/renderProbe.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import type {
  AccountAgentId,
  AgyAccountInfo,
  FileChangeSummary,
  PersonaInfo,
  GrokRequestRecord,
  KickoffPlanData,
  ResearchRunRecord,
  RunOutputRecord,
  ThreadMessage,
  ThreadMode
} from "../types.ts";
import { hasKickoffBuildStarted } from "../utils/dayOne.ts";
import { decisionWait } from "../utils/decisions.ts";
import type { BarAnswerHost } from "../hooks/useBarAnswer.ts";
import { loadCommandRuns } from "../utils/commandRuns.ts";
import { QuestionReceipt } from "./QuestionReceipt.tsx";
import { answerReplyIds } from "../utils/questionCard.ts";
import { copyToClipboard, formatModelBadge, getAgentVisual } from "../utils/format.ts";
import type { MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import type { RunErrorAction } from "../utils/runErrors.ts";
import type { ReplyArrival } from "../utils/replyArrival.ts";
import type { WallTarget } from "../utils/quotaWall.ts";
import { committedStreamText } from "../utils/streamCommit.ts";
import { maskStreamingHubQuestions } from "../utils/streamReducer.ts";
import { finishedAtMs, finishKind } from "../utils/finishedStamp.ts";
import { summarizePlanTodos } from "../utils/planChecklist.ts";
import { isPartial, isUnread } from "../utils/reviewRows.ts";
import { LineTotals } from "./LineTotals.tsx";
import { summarizeActivity, DEFAULT_DENSITY, replyStep, visibleFailures, type Density } from "../utils/turnAnatomy.ts";
import { keepsWebKitMenu, macMenus, showNativeMenu, showNativeMenuFrom, type MenuEntry } from "../commands/nativeMenus.ts";
import { queueNoteFrom } from "../utils/autoRun.ts";
import { seamLine, type SendTarget } from "../utils/sendTargets.ts";
import { HandoffBriefSheet, type HandoffBriefTarget } from "./HandoffBriefSheet.tsx";
import { AgentIcon } from "./AgentIcon.tsx";
import { InteractiveQuestionCard } from "./InteractiveQuestionCard.tsx";
import { RepoGuardCard } from "./RepoGuardCard.tsx";
import { KickoffPlanCard } from "./KickoffPlanCard.tsx";
import { Markdown } from "./Markdown.tsx";
import { RunOutputs } from "./RunOutputs.tsx";
import { FILES_IN_WORDS, FilesAfterWords, FilesInReply, FilesWhileRunning, MarkChips, ThreadFilesContext } from "../features/files/index.ts";
import { ResearchCard } from "./ResearchCard.tsx";
import { RunErrorCard, type RecoveryHandoff } from "./RunErrorCard.tsx";
import { heldFailureCopy, heldFailureId, supersededFailures, type HeldFailure, type RecoveryCapability } from "../utils/calmRecovery.ts";
import { showCalmFailedFooter } from "../utils/calmRecovery.ts";
import { RunSummaryCard } from "./RunSummaryCard.tsx";
import { RunCommandContext, type RunCommandScope } from "./thread/CommandRun.tsx";
import { RunFooter } from "./thread/RunFooter.tsx";
import { ReplyActions, type ReplyOption, type ReplyOptionRow } from "./calm/ReplyActions.tsx";
import { EditChips, TurnActivity, WarningRows } from "./thread/TurnActivity.tsx";
import { ReplyPlaceholder, WaitingLine } from "./thread/WaitingLine.tsx";
import { useSootScenes, VerdictScene } from "./thread/ActionScene.tsx";
import { liveScene, turnVerdict } from "../utils/sootScene.ts";
import { buildLiveFileChips } from "./LiveFileChips.tsx";
import { TurnCardChip } from "./TurnCardChip.tsx";
import { FileRequestCard } from "./composer/FileRequestCard.tsx";
import { SentAttachmentReceipts } from "./composer/SentAttachmentReceipts.tsx";
import { focusSentEditor, SENT_EDIT_LABEL, SentMessageEditor } from "./thread/SentMessageEditor.tsx";
import { openSentEdit, useSentEdit } from "../utils/sentEdits.ts";

interface MessageListProps {
  onHistoryMount?: React.RefObject<(() => void) | null>;
  mountHistory?: React.Ref<MountHistory>;
  eagerHistory?: boolean;
  messages: ThreadMessage[];
  /** Summary / Normal / Verbose (ADR 0048 C1, ⌃O); prose is never folded in any of them. */
  density?: Density;
  /** Calm UI (ADR 0066 slice 06): quiet finished replies. `calmSheet` on a phone, where the options are a sheet. */
  calm?: boolean;
  calmSheet?: boolean;
  touchActions?: boolean;
  /** The last reply's footer was on screen for a second (ADR 0048 A5: clears Done–unreviewed). */
  onRunFooterSeen?: (threadId: string) => void;
  /** What the hub's own check says about this thread's code (ADR 0081). */
  proof?: ReactNode;
  /** "Queue as Auto Run" on a message: opens the Auto-runs card on its input, filled from that message. */
  onQueueAsAutoRun?: (job: { note: string; origin: { threadId: string; messageId: string } }) => void;
  pendingGrokRequests: GrokRequestRecord[];
  personas: PersonaInfo[];
  busy: boolean;
  streamingMessageId: string | null;
  preserveAnchorDuringToggle: (panel: HTMLElement | null, toggle: () => void) => void;
  activeRunId?: string | null;
  threadId?: string | null;
  workspaceId?: string | null;
  workspaceName?: string;
  workspacePath?: string | null;
  worktreePath?: string | null;
  agentName?: string;
  canEdit?: boolean;
  /** ADR 0048 B5: example prompts for an empty thread; a click puts one in the message box. */
  examplePrompts?: readonly string[];
  onUseExample?: (text: string) => void;
  threadMode?: ThreadMode;
  kickoffBuildAgentLabel?: string;
  /** The engine Start building would use is known not to run (F42): why, in one sentence. */
  kickoffBuildHeld?: string;
  onStartKickoffStep?: (kickoffMessage: ThreadMessage, plan: KickoffPlanData) => Promise<void> | void;
  onOpenMascotLab?: () => void;
  /**
   * "Send as new message" from a sent message's own editor (ADR 0075 F67). Resolves once the hub
   * took it or it waits in the queue; throws with what to tell him. The draft is never touched.
   */
  onSendEdited?: (msg: ThreadMessage, text: string, files?: MessageAttachmentReceipt[]) => Promise<void>;
  /** The edited message takes the sent one's files too (ADR 0064). */
  resendsFiles?: boolean;
  /** Puts earlier files an engine asked to read into his message (ADR 0064 decision 15). */
  onAddEarlierFiles?: (files: MessageAttachmentReceipt[]) => void;
  onOpenWorkspaceFile?: (relPath: string, absPath: string) => void;
  onContinueInterrupted?: (cardId: string, promptText?: string) => Promise<void>;
  onHandoff: (msg: ThreadMessage, targetAgent: string, targetPersona?: string) => Promise<void>;
  onCaptureFromMessage: (msg: ThreadMessage, kind: "idea" | "adr" | "state") => Promise<void>;
  onCopyForGrok?: (msg: ThreadMessage) => Promise<void>;
  onSubmitGrokReply: (opts: {
    grokRequestId: string;
    reply: string;
    personaId?: string;
  }) => Promise<void>;
  /** `runId` is the finished turn the files came from, null when it was never saved, undefined while it runs. */
  onOpenFileDiff: (filePath: string | null, runId?: string | null, origin?: { source: "reply" | "inspector"; element?: HTMLElement | null; messageId?: string | null }) => void;
  onOpenOutput: (output: RunOutputRecord, button?: HTMLButtonElement) => void;
  /** The switch of ADR 0082: files stand in the words, and a finished reply has no file card. */
  filesInReply?: boolean;
  gitFiles?: FileChangeSummary[];
  agyAccounts?: AgyAccountInfo[];
  activeAgySlot?: number | null;
  alreadyDistilled?: boolean;
  distilling?: boolean;
  onRunErrorAction?: (msg: ThreadMessage, action: RunErrorAction) => void;
  /** Calm UI: the hand-off details of one failed turn's recovery card (the latest). */
  recoveryHandoff?: (RecoveryHandoff & { messageId: string }) | null;
  /** Present while the thread holds a failure Luka has not settled: its latest failed turn offers Dismiss (F14). */
  onDismissFailure?: () => void;
  /**
   * What a failed turn's engine can do now and who else can take the turn (ADR 0075 F42, S10),
   * read when the card draws; the handler checks again at the tap.
   */
  recoveryCapability?: (agent: string | null | undefined) => RecoveryCapability;
  /** Opens Health from a recovery card (a fix only the Mac can make). */
  onOpenHealth?: () => void;
  /**
   * The thread holds a failure but the hub saved no reply for its last message (F47): the same
   * card, after that message, with the hub's own words.
   */
  heldFailure?: HeldFailure | null;
  /** Out of usage (agents plan, slice d): the best engine to carry a stopped request on, and how it is sent. */
  quotaTargetFor?: (from: string) => WallTarget | null;
  onQuotaSend?: (msg: ThreadMessage, agent: AccountAgentId, prompt: string) => void;
  /** The hub sent a waiting request in this thread by itself; the page loads what it missed. */
  onQuotaHubSent?: (threadId: string) => void;
  onSaveWhatWeLearned?: () => void;
  onAnswerQuestions: (
    threadId: string,
    messageId: string,
    answers: Record<string, string | string[]>,
    formattedReply: string,
    targetAgent?: string,
    notes?: Record<string, string>,
    clientSendId?: string
  ) => Promise<void>;
  /** After a send the hub never acknowledged: reads the thread again and says where the answer went. */
  onCheckAnswer?: (threadId: string, messageId: string, sendId: string) => Promise<ReplyArrival | null>;
  /** The other engines an answer can be sent to (ADR 0057). */
  sendTargets?: SendTarget[];
  /** On a phone, an open card's typed answer borrows the message bar (ADR 0073 F72 A). */
  answerInBar?: BarAnswerHost;
  researchRuns?: ResearchRunRecord[];
  researchWeeklyRuns?: number;
  threadOutputs?: RunOutputRecord[];
  collectingResearchId?: string | null;
  onCollectResearchAgain?: (runId: string) => Promise<void>;
  /** Set when this thread's code blocks can run (ADR 0054); gets output for the message box. */
  onUseCommandOutput?: (text: string) => void;
}

/** A card that still waits for its answer. */
function hasOpenQuestions(msg: ThreadMessage): boolean {
  const meta = msg.metadata;
  if (!Array.isArray(meta?.questions) || meta.questions.length === 0) return false;
  return !(meta.questionAnswers && Object.keys(meta.questionAnswers).length > 0);
}

interface MessageRowProps {
  /** Opens the brief this turn's engine received. */
  onViewBrief: (msg: ThreadMessage) => void;
  runCommands: RunCommandScope | null;
  msg: ThreadMessage;
  density: Density;
  calm: boolean;
  calmSheet: boolean;
  touchActions: boolean;
  isStreamingThis: boolean;
  isSettled: boolean;
  preserveAnchorDuringToggle: MessageListProps["preserveAnchorDuringToggle"];
  isLastAssistant: boolean;
  /** The hub's check on the last reply's finished line (ADR 0081). */
  proof?: ReactNode;
  animateRise: boolean;
  busy: boolean;
  workspaceId?: string | null;
  workspacePath?: string | null;
  worktreePath?: string | null;
  personas: PersonaInfo[];
  pendingGrokRecord?: GrokRequestRecord;
  grokDraft: string;
  isCopied: boolean;
  copiedPack: boolean;
  compactOpen: boolean;
  capturingKind: "idea" | "adr" | "state" | null;
  /** The engine an edited message goes to, for its editor's hint. */
  engineLabel?: string;
  /**
   * "Send as new message" from a sent message's own editor (ADR 0075 F67). Resolves once the hub
   * took it or it waits in the queue; throws with what to tell him. The draft is never touched.
   */
  onSendEdited?: (msg: ThreadMessage, text: string, files?: MessageAttachmentReceipt[]) => Promise<void>;
  /** The edited message takes the sent one's files too (ADR 0064). */
  resendsFiles?: boolean;
  /** Puts earlier files an engine asked to read into his message (ADR 0064 decision 15). */
  onAddEarlierFiles?: (files: MessageAttachmentReceipt[]) => void;
  onOpenWorkspaceFile?: (relPath: string, absPath: string) => void;
  onContinueInterrupted?: (cardId: string, promptText?: string) => Promise<void>;
  onHandoff: (msg: ThreadMessage, targetAgent: string, targetPersona?: string) => Promise<void>;
  onCapture: (msg: ThreadMessage, kind: "idea" | "adr" | "state") => Promise<void>;
  /** "Queue as Auto Run": opens the Auto-runs card on its input, filled from this message. */
  onQueueAutoRun: (msg: ThreadMessage) => void;
  onCopyForGrok?: (msg: ThreadMessage) => Promise<void>;
  onCopyText: (key: string, text: string) => Promise<void>;
  onToggleCompact: (msgId: string) => void;
  onGrokDraftChange: (grokReqId: string, value: string) => void;
  onSubmitGrokReply: (opts: {
    grokRequestId: string;
    reply: string;
    personaId?: string;
  }) => Promise<void>;
  /** `runId` is the finished turn the files came from, null when it was never saved, undefined while it runs. */
  onOpenFileDiff: (filePath: string | null, runId?: string | null, origin?: { source: "reply" | "inspector"; element?: HTMLElement | null; messageId?: string | null }) => void;
  onOpenOutput: (output: RunOutputRecord, button?: HTMLButtonElement) => void;
  /** The switch of ADR 0082: files stand in the words, and a finished reply has no file card. */
  filesInReply?: boolean;
  gitFiles?: FileChangeSummary[];
  agyAccounts?: AgyAccountInfo[];
  activeAgySlot?: number | null;
  alreadyDistilled?: boolean;
  distilling?: boolean;
  onRunErrorAction?: (msg: ThreadMessage, action: RunErrorAction) => void;
  recoveryHandoff?: RecoveryHandoff | null;
  /** The thread still holds this turn's failure: the card offers Dismiss (ADR 0075 F14). */
  onDismissFailure?: () => void;
  /** Set on a failed turn only: what its engine can do now and who else can take it. */
  recovery?: RecoveryCapability;
  onOpenHealth?: () => void;
  /** A later turn went on after this failed one (S11): its card is a record only. */
  superseded?: boolean;
  /** The message is the last one in the thread. */
  isLastMessage?: boolean;
  quotaTargetFor?: (from: string) => WallTarget | null;
  onQuotaSend?: (msg: ThreadMessage, agent: AccountAgentId, prompt: string) => void;
  /** The hub sent a waiting request in this thread by itself; the page loads what it missed. */
  onQuotaHubSent?: (threadId: string) => void;
  onSaveWhatWeLearned?: () => void;
  threadMode?: ThreadMode;
  kickoffBuildStarted?: boolean;
  /** This turn's plan is what the thread waits on (the hub's Needs you · plan). */
  kickoffWaiting?: boolean;
  kickoffBuildAgentLabel?: string;
  /** The engine Start building would use is known not to run (F42): why, in one sentence. */
  kickoffBuildHeld?: string;
  onStartKickoffStep?: (kickoffMessage: ThreadMessage, plan: KickoffPlanData) => Promise<void> | void;
  onAnswerQuestions: (
    threadId: string,
    messageId: string,
    answers: Record<string, string | string[]>,
    formattedReply: string,
    targetAgent?: string,
    notes?: Record<string, string>,
    clientSendId?: string
  ) => Promise<void>;
  /** After a send the hub never acknowledged: reads the thread again and says where the answer went. */
  onCheckAnswer?: (threadId: string, messageId: string, sendId: string) => Promise<ReplyArrival | null>;
  /** The other engines an answer can be sent to (ADR 0057). */
  sendTargets?: SendTarget[];
  /** On a phone, an open card's typed answer borrows the message bar (ADR 0073 F72 A). */
  answerInBar?: BarAnswerHost;
  researchRuns?: ResearchRunRecord[];
  researchWeeklyRuns?: number;
  threadOutputs?: RunOutputRecord[];
  collectingResearchId?: string | null;
  onCollectResearchAgain?: (runId: string) => Promise<void>;
}

/** What Tidy up's frame added after his words (ADR 0061): the bubble shows his words alone. */
function SentFrame({ text, fullPrompt = false }: { text: string; fullPrompt?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-sent-frame className="mt-1 flex max-w-full flex-col items-end">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={fullPrompt ? "The request sent to your teammate" : "The lines the agent got after your words"}
        className="hit-44 mr-1 inline-flex items-center gap-0.5 rounded-sm px-1 text-caption text-fg-3 press hover:text-fg"
      >
        <ChevronRight aria-hidden className={`h-3 w-3 ${open ? "rotate-90" : ""}`} />
        {fullPrompt ? "View full prompt" : "Frame"}
      </button>
      {open && <p className="tidy-frame-note mt-1 max-w-full whitespace-pre-wrap rounded-lg bg-surface-raised px-3 py-2 [overflow-wrap:anywhere]">{text}</p>}
    </div>
  );
}

const NO_OUTPUTS: RunOutputRecord[] = [];

const MessageRow = memo(function MessageRow({
  runCommands,
  msg,
  density,
  calm,
  calmSheet,
  touchActions,
  isStreamingThis,
  isSettled,
  preserveAnchorDuringToggle,
  isLastAssistant,
  proof,
  animateRise,
  busy,
  workspaceId,
  workspacePath,
  worktreePath,
  personas,
  pendingGrokRecord,
  grokDraft,
  isCopied,
  copiedPack,
  compactOpen,
  capturingKind,
  engineLabel,
  onSendEdited,
  resendsFiles,
  onAddEarlierFiles,
  onOpenWorkspaceFile,
  onContinueInterrupted,
  onHandoff,
  onCapture,
  onQueueAutoRun,
  onCopyForGrok,
  onCopyText,
  onToggleCompact,
  onGrokDraftChange,
  onSubmitGrokReply,
  onOpenFileDiff: openTurnFile,
  onOpenOutput,
  filesInReply = false,
  gitFiles,
  agyAccounts,
  activeAgySlot,
  alreadyDistilled,
  distilling,
  onRunErrorAction,
  recoveryHandoff,
  onDismissFailure,
  recovery,
  onOpenHealth,
  superseded,
  isLastMessage,
  quotaTargetFor,
  onQuotaSend,
  onQuotaHubSent,
  onSaveWhatWeLearned,
  threadMode = "ask",
  kickoffBuildStarted = false,
  kickoffWaiting = false,
  kickoffBuildAgentLabel,
  kickoffBuildHeld,
  onStartKickoffStep,
  onAnswerQuestions,
  onCheckAnswer,
  sendTargets,
  answerInBar,
  onViewBrief
}: MessageRowProps) {
  noteTurnRender(msg.id);
  const isUser = msg.role === "user";
  // The sent message's own editor (F67), kept by message id across switches and reloads.
  const edit = useSentEdit(isUser ? msg.id : "");
  const visual = getAgentVisual(msg.agent);
  const meta = msg.metadata ?? {};
  const grokReqId = meta.grokRequestId;
  const isPendingGrok = Boolean(
    pendingGrokRecord?.status === "pending" || (meta.pending && !pendingGrokRecord)
  );
  const packedPrompt = pendingGrokRecord?.packedPrompt || meta.packedPrompt || msg.content;
  const changedFiles = Array.isArray(meta.changedFiles) ? meta.changedFiles : [];
  const reviewRun = isStreamingThis ? undefined : meta.review?.runId ?? null;
  const onOpenFileDiff = useCallback(
    (path: string | null) => {
      const active = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const el = lastClickedEl.current && lastClickedEl.current.isConnected ? lastClickedEl.current : active;
      lastClickedEl.current = null;
      openTurnFile(path, reviewRun, { source: "reply", element: el, messageId: msg.id });
    },
    [openTurnFile, reviewRun, msg.id]
  );
  const lastClickedEl = useRef<HTMLElement | null>(null);
  const outputs = Array.isArray(meta.outputs) ? meta.outputs : NO_OUTPUTS;
  const questions = Array.isArray(meta.questions) ? meta.questions : [];
  const fileRequest = meta.fileRequest && Array.isArray(meta.fileRequest.files) ? meta.fileRequest : null;
  const activity = Array.isArray(meta.activity) ? meta.activity : [];
  const proposedLessonsCount =
    typeof meta.proposedLessonsCount === "number" ? meta.proposedLessonsCount : 0;
  const turnFiles = useMemo(
    () => isStreamingThis
      ? (() => { const live = buildLiveFileChips(activity, gitFiles, 50); return live.visible; })()
      : changedFiles,
    [isStreamingThis, activity, gitFiles, changedFiles]
  );
  const msgAdd = changedFiles.reduce((sum, f) => sum + (f.additions ?? 0), 0);
  const msgDel = changedFiles.reduce((sum, f) => sum + (f.deletions ?? 0), 0);

  const summary = useMemo(() => summarizeActivity(activity), [activity]);
  const warnings = summary.failed.length ? visibleFailures(summary.failed, isStreamingThis) : null;
  const plan = meta.todos?.length ? summarizePlanTodos(meta.todos) : null;
  const [manualOpen, setManualOpen] = useState<boolean>();
  const historyOpen = manualOpen ?? density === "verbose";
  const toggleHistory = activity.length || plan
    ? () => preserveAnchorDuringToggle(null, () => setManualOpen(!historyOpen)) : undefined;

  // F04 keeps the unfinished word stable. A tool or terminal event ends the prose burst:
  // show its final fragment before the action, even when there was no trailing space.
  const streaming = isStreamingThis && !meta.streamEnded && !meta.cancelled && !meta.interrupted && !meta.error;
  const { displayText, preparingQuestions } = useMemo(
    () => maskStreamingHubQuestions(
      streaming && msg.role === "assistant" ? committedStreamText(msg.content, meta.toolBoundary) : msg.content,
      isStreamingThis || !!(meta.cancelled || meta.error || meta.interrupted)
    ),
    [msg.content, msg.role, streaming, meta.toolBoundary, isStreamingThis, meta.cancelled, meta.error, meta.interrupted]
  );
  const live = streaming && !meta.questions?.length && !preparingQuestions;
  // Soot at work (ADR 0078): the scene of the running step, then what the turn ended on.
  const scene = useMemo(() => (live ? liveScene(meta, summary.current) : null), [live, msg.metadata, summary.current]);
  const witnessed = useRef(false);
  if (live) witnessed.current = true;
  // The live action under the prose was one of Soot's scenes: its room is the footer's (F05).
  const sootScenes = useSootScenes();
  const heldEnd = useRef(false);
  if (live && sootScenes && scene && displayText) heldEnd.current = true;
  const asks = questions.length > 0 && !meta.questionSupersededBy && !meta.questionAnswers;
  const verdict = sootScenes && isLastAssistant && !isStreamingThis && msg.role === "assistant"
    ? turnVerdict(msg.clientKey ?? msg.id, meta, asks ? "question" : kickoffWaiting ? "plan" : null, Boolean(worktreePath)) : null;
  const article = useProseReveal(displayText, live && msg.role === "assistant");
  const showActions = Boolean(msg.content) && !isPendingGrok && !isStreamingThis;
  // The reply's actions as native Mac menus (ADR 0048 F1): right-click, ⋯ and Hand off.
  const handoffEntries: MenuEntry[] = [
    ...(["claude", "antigravity"] as const).map((id) => ({ label: getAgentVisual(id).shortName, disabled: busy, run: () => void onHandoff(msg, id) })),
    personas.length > 0 && "separator",
    ...personas.map((p) => ({ label: p.handle, disabled: busy, run: () => void onHandoff(msg, "persona", p.id) }))
  ];
  const captureOff = busy || capturingKind !== null;
  const captureEntries: MenuEntry[] = [
    { label: "Save as Idea", disabled: captureOff, run: () => void onCapture(msg, "idea") },
    { label: "Draft ADR", disabled: captureOff, run: () => void onCapture(msg, "adr") },
    { label: "Update STATE.md", disabled: captureOff, run: () => void onCapture(msg, "state") },
    "separator",
    { label: "Queue as Auto Run", run: () => onQueueAutoRun(msg) },
    ...(onCopyForGrok ? ["separator" as const, { label: "Copy for Grok", run: () => void onCopyForGrok(msg) }] : [])
  ];
  const messageMenuEntries: MenuEntry[] = [
    { label: "Copy Message", run: () => void onCopyText(msg.id, msg.content) },
    { label: "Hand Off To", items: handoffEntries },
    "separator",
    ...captureEntries
  ];
  const saveWhatWeLearned =
    density !== "verbose" && isLastAssistant && meta.runSummary && !alreadyDistilled ? onSaveWhatWeLearned : undefined;
  // Calm UI: the same actions as the two menus above, as the rows of Reply options.
  const calmTargets: ReplyOption[] = calm
    ? [
        ...(["claude", "antigravity"] as const).map((id) => ({ id, label: getAgentVisual(id).shortName, run: () => void onHandoff(msg, id) })),
        ...personas.map((p) => ({ id: p.id, label: p.handle, hint: p.role, run: () => void onHandoff(msg, "persona", p.id) }))
      ]
    : [];
  const calmOptions: ReplyOptionRow[] = calm
    ? [
        ...(saveWhatWeLearned ? [{ id: "save-learned", label: distilling ? "Saving what we learned…" : "Save what we learned", disabled: distilling, run: saveWhatWeLearned }, "separator" as const] : []),
        { id: "idea", label: "Save as idea", disabled: captureOff, run: () => void onCapture(msg, "idea") },
        { id: "adr", label: "Draft ADR", disabled: captureOff, run: () => void onCapture(msg, "adr") },
        { id: "state", label: "Update STATE.md", disabled: captureOff, run: () => void onCapture(msg, "state") },
        "separator",
        { id: "auto-run", label: "Queue as auto run", run: () => onQueueAutoRun(msg) },
        ...(onCopyForGrok ? [{ id: "copy-grok", label: "Copy for Grok", run: () => void onCopyForGrok(msg) }] : [])
      ]
    : [];
  const finishedAt =
    msg.role === "assistant" && !isPendingGrok && !isStreamingThis
      ? finishedAtMs(msg.createdAt, meta.lastEventAt)
      : null;
  const footerShown = finishedAt !== null && !(calm && finishKind(meta) === "failed" && !showCalmFailedFooter({
    hasProse: Boolean(displayText && !/^Error:\s/i.test(displayText.trim())),
    files: changedFiles.length,
    steps: activity.length,
    proof: Boolean(proof)
  }));
  const riseClass = animateRise ? " anim-rise" : "";
  const rowClass = `thread-message${isSettled ? " thread-message-settled" : ""}${riseClass}`;

  const request = msg;
  if (isUser) {
    // Keep the stored request intact. Copy and Edit refer only to the authored words, never
    // the system context, the plan or a template the Hub composed.
    const start = meta.projectStart;
    const msg = start ? { ...request, content: start.kind === "kickoff" ? start.intention : "" } : request;
    const sentFiles = Array.isArray(meta.attachments) ? meta.attachments : [];
    const local = msg.id.startsWith("local-");
    const resendFiles = resendsFiles && sentFiles.length > 0 && !local ? sentFiles : undefined;
    // A file-only receipt has no bubble to tap. Keep its existing action reachable.
    const tapActions = touchActions && Boolean(msg.content);
    const actions = (msg.content || resendFiles) && (
      <div className="sent-actions reveal-on-hover flex" data-force={touchActions || undefined}>
        {msg.content && <button
          type="button"
          onClick={() => void onCopyText(msg.id, msg.content)}
          aria-label={isCopied ? "Copied" : "Copy message"}
          title={isCopied ? "Copied" : "Copy"}
          className="inline-flex items-center justify-center text-fg-3 press hover:text-fg"
        >
          {isCopied ? (
            <Check className="h-3.5 w-3.5 text-success-fg" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>}
        {onSendEdited && !local && (
          <button
            type="button"
            onClick={() => {
              openSentEdit(msg.id, msg.threadId, msg.content);
              focusSentEditor(msg.id);
            }}
            data-sent-edit-action
            aria-label={SENT_EDIT_LABEL}
            aria-expanded={Boolean(edit)}
            title={SENT_EDIT_LABEL}
            className="inline-flex items-center justify-center text-fg-3 press hover:text-fg"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
    return (
      <div data-message-id={msg.id} data-user-prompt data-prompt-key={msg.clientKey} className={`flex justify-end ${rowClass}`}>
        <div className="group flex min-w-0 max-w-[85%] flex-col items-end sm:max-w-[75%]">
          {sentFiles.length > 0 && (
            <SentAttachmentReceipts
              receipts={sentFiles}
              scope={workspaceId ? { workspaceId, threadId: msg.threadId } : null}
              sending={msg.id.startsWith("local-") || Boolean(meta.attachmentsPending)}
            />
          )}
          {msg.content && <SentBubble text={msg.content} actions={tapActions ? actions : null} />}
          {meta.fileMarks && <MarkChips marks={meta.fileMarks.marks} placement="sent" />}
          {meta.tidyFrame?.text && <SentFrame text={meta.tidyFrame.text} />}
          {start?.kind === "build" && <p className="text-meta font-medium text-fg-2">Start building</p>}
          {start && <SentFrame key={msg.id} text={request.content} fullPrompt />}
          {meta.sentAfterReset && (
            <div data-sent-after-reset className="mt-1 text-caption text-fg-3">
              Sent by the hub after the usage limit reset
            </div>
          )}
          {!tapActions && actions}
          {edit && onSendEdited && (
            <SentMessageEditor
              messageId={msg.id}
              edit={edit}
              files={resendFiles}
              engineLabel={engineLabel ?? "this engine"}
              onSend={(text, files) => onSendEdited(msg, text, files)}
            />
          )}
        </div>
      </div>
    );
  }

  if (msg.role === "system" && meta.batonNotice) {
    return (
      <div className={`my-2${riseClass}`}>
        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-hairline" />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-raised px-3 py-1 text-caption font-medium text-fg-3 hairline">
            {msg.content}
          </span>
          <div className="h-px flex-1 bg-hairline" />
        </div>
      </div>
    );
  }

  if (msg.role === "system" && meta.repoGuard) {
    return (
      <div className={riseClass.trim() || undefined}>
        <RepoGuardCard messageId={msg.id} text={msg.content} card={meta.repoGuard} decisions={meta.repoGuardDecisions} />
      </div>
    );
  }

  if (msg.role === "system" && meta.compacted) {
    const prevTok =
      typeof meta.previousUsedTokens === "number" && meta.previousUsedTokens > 0
        ? ` · freed ${Math.round(meta.previousUsedTokens / 1000)}k tok`
        : "";
    return (
      <div className={`my-2${riseClass}`}>
        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-hairline" />
          <button
            type="button"
            onClick={() => onToggleCompact(msg.id)}
            className="hit-44 inline-flex items-center gap-1.5 rounded-full bg-surface-raised px-3 py-1 text-caption font-medium text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg hairline"
          >
            <Minimize2 className="h-3 w-3 text-accent-fg" />
            <span>Session compacted{prevTok}</span>
            {compactOpen ? (
              <ChevronDown className="h-3 w-3 text-fg-3" />
            ) : (
              <ChevronRight className="h-3 w-3 text-fg-3" />
            )}
          </button>
          <div className="h-px flex-1 bg-hairline" />
        </div>
        {compactOpen && msg.content && (
          <div className="mx-auto mt-2.5 max-w-2xl rounded-lg bg-surface-raised px-4 py-3 hairline">
            <Markdown
              size="sm"
              workspacePath={workspacePath}
              worktreePath={worktreePath}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
            >
              {msg.content}
            </Markdown>
          </div>
        )}
      </div>
    );
  }

  const seam = msg.role === "assistant" ? seamLine(meta.handoff) : null;
  const routeHint =
    meta.routeReason && meta.routeReason !== "Explicit selection" ? meta.routeReason : undefined;
  const subtitle = meta.personaRole || routeHint;
  const modelBadge = formatModelBadge(meta.model ?? meta.contextUsage?.model, meta.effort);
  const isIconOnlyBrand = !meta.personaHandle && (visual.id === "antigravity" || visual.id === "claude");
  // Calm UI (ADR 0066 slice 06): the model is plain text in the footer and "Stopped" is its
  // lead, so the line above the prose stays only for what the footer does not say.
  const calmSpeakerLine = Boolean(
    meta.personaHandle || meta.chainStep || meta.baton?.next || (!meta.baton && meta.turnCardInvalid) || meta.requestPath || subtitle
  );
  const speakerLine = !calm || isPendingGrok || calmSpeakerLine;
  const modelName = formatModelBadge(meta.model ?? meta.contextUsage?.model);
  const calmWho = meta.personaHandle ? modelName : modelName ?? visual.shortName;
  const calmWhoTitle = [
    [visual.shortName, modelBadge].filter(Boolean).join(" · "),
    meta.worktreeBranch
  ].filter(Boolean).join(" · ");

  const showsText = Boolean(displayText) && !((meta.error || meta.interrupted) && /^Error:\s/i.test(displayText.trim()));
  const row = (
    <article
      ref={article}
      data-message-id={msg.id}
      className={`group ${rowClass}`}
      onClickCapture={(e) => {
        const hit = (e.target as Element | null)?.closest?.("button, a") as HTMLElement | null;
        if (hit) {
          lastClickedEl.current = hit;
          noteReplyClick(msg.id, hit);
        }
      }}
      onContextMenu={(e) => {
        // On text WebKit's menu (Copy, Look Up) is the right one; beside it, the reply's own.
        if (!showActions || !macMenus() || keepsWebKitMenu(e.target, String(window.getSelection() ?? ""))) return;
        e.preventDefault();
        showNativeMenu({ x: e.clientX, y: e.clientY }, messageMenuEntries);
      }}
    >
      {/* The thread moved to another engine with this turn (ADR 0057): one quiet line. */}
      {seam && (
        <div data-handoff-line className="mb-3 flex items-center gap-3">
          <div className="h-px flex-1 bg-hairline" />
          <button
            type="button"
            onClick={() => onViewBrief(msg)}
            aria-label={`${seam.label}. View the brief that was sent`}
            className="hit-44 inline-flex items-center gap-1.5 rounded-full bg-surface-raised px-3 py-1 text-caption font-medium text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg hairline"
          >
            <ArrowRightLeft className="h-3 w-3" aria-hidden />
            <span>{seam.label}</span>
            <span aria-hidden>·</span>
            <span className="text-fg-2">View brief</span>
          </button>
          <div className="h-px flex-1 bg-hairline" />
        </div>
      )}

      {/* Speaker line */}
      {speakerLine && <div className="mb-2 flex min-w-0 items-center gap-2">
        <span
          title={modelBadge ? `${visual.shortName} · ${modelBadge}` : visual.shortName}
          className="inline-flex shrink-0 items-center"
        >
          <AgentIcon agentId={msg.agent} size={20} />
        </span>
        {(meta.personaHandle || !isIconOnlyBrand) && (
          <span className="text-ui font-semibold text-fg">
            {meta.personaHandle || visual.shortName}
          </span>
        )}
        {modelBadge && !calm && (
          <span
            title={`Model: ${meta.model ?? meta.contextUsage?.model ?? ""}${meta.effort ? ` (${meta.effort})` : ""}`}
            className="inline-flex shrink-0 items-center rounded-full bg-surface-raised px-2 py-0.5 text-caption font-medium text-fg-3 hairline"
          >
            {modelBadge}
          </span>
        )}
        {meta.cancelled && !calm && (
          <span className="inline-flex items-center gap-1.5 text-meta text-fg-3">
            <Square className="h-2.5 w-2.5" aria-hidden />
            Stopped
          </span>
        )}
        {meta.chainStep && <span className="text-meta text-fg-3">{meta.chainStep}</span>}
        {meta.baton?.next && <TurnCardChip card={meta.baton} />}
        {!meta.baton && meta.turnCardInvalid && (
          <span
            title={`Turn card unreadable: ${meta.turnCardInvalid.errors.join("; ")}`}
            className="inline-flex shrink-0 items-center rounded-full bg-surface-raised px-2 py-0.5 text-caption font-medium text-fg-3 hairline"
          >
            Card unreadable
          </span>
        )}
        {meta.requestPath && (
          <span
            title={`Drop pointer: ${meta.requestPath}`}
            className="hidden shrink-0 rounded-full bg-surface-raised px-2 py-0.5 font-mono text-caption text-fg-3 hairline sm:inline-flex"
          >
            Drop: {meta.requestPath}
          </span>
        )}
        {subtitle && (
          <span className="min-w-0 truncate text-meta text-fg-3">{subtitle}</span>
        )}
        {meta.worktreeBranch && !calm && (
          <span className="ml-auto hidden shrink-0 font-mono text-caption text-fg-3 sm:inline">
            {meta.worktreeBranch}
          </span>
        )}
      </div>}

      {/* Calm: an edit is named in the live line while the turn runs and its chip comes with the
          footer, so no chip takes a line from the reply mid-run (ADR 0073 F03, F05). */}
      {!calm && turnFiles.length > 0 && <div className="mb-3"><EditChips files={turnFiles} onOpenFileDiff={onOpenFileDiff} /></div>}

      {/* Body (suppress raw "Error: ..." when shown inside RunErrorCard) */}
      {showsText ? (
        <RunCommandContext.Provider value={isStreamingThis ? null : runCommands}>
          <Markdown
            turnId={msg.clientKey ?? msg.id}
            isStreaming={isStreamingThis}
            workspacePath={workspacePath}
            worktreePath={worktreePath}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            inWords={filesInReply ? FILES_IN_WORDS : undefined}
          >
            {displayText}
          </Markdown>
        </RunCommandContext.Provider>
      ) : null}

      {/* Calm UI: the reply's first line has its place before any word has come (Wait A). */}
      {live && !displayText && <ReplyPlaceholder sentAt={Date.parse(msg.createdAt)} />}

      <FilesWhileRunning />

      {live && (
        <WaitingLine
          sentAt={Date.parse(msg.createdAt)}
          firstEventAt={meta.firstModelEventAt}
          lastEventAt={scene?.kind === "ci" && summary.current ? Math.max(meta.lastModelEventAt ?? 0, meta.ci!.observedAt) : meta.lastModelEventAt}
          scene={scene}
          meta={meta}
          {...replyStep(meta, summary.current, plan?.inProgress?.activeForm || plan?.inProgress?.content)}
          plan={plan?.label}
          progressVisible={Boolean(displayText)}
          onToggle={toggleHistory}
          expanded={historyOpen}
          agentName={msg.agent === "claude" ? "Claude Code" : visual.shortName}
        />
      )}

      {verdict && (witnessed.current || verdict.scene.kind === "needs") && (
        <VerdictScene key={verdict.scene.event} verdict={verdict} witnessed={witnessed.current} expanded={historyOpen} onToggle={toggleHistory} />
      )}

      {warnings?.length ? <WarningRows failures={warnings} /> : null}
      {isStreamingThis && !live && toggleHistory && (
        <button type="button" className="btn hit-44" aria-expanded={historyOpen} onClick={toggleHistory}>Activity</button>
      )}

      {isStreamingThis && preparingQuestions && (
        <div data-questions-preparing className="mt-3 inline-flex h-12 items-center gap-2 rounded-lg bg-surface-raised px-3.5 text-meta font-medium text-fg-3 hairline">
          <HelpCircle className="h-3.5 w-3.5" aria-hidden />
          <span>Preparing structured choices…</span>
        </div>
      )}

      {/* Plain-word error / interrupted recovery card */}
      {(meta.error || meta.interrupted) && (
        <RunErrorCard
          review={() => onOpenFileDiff(null)}
          rawError={meta.error ?? "Run interrupted by server restart"}
          agent={msg.agent}
          usage={meta.usage}
          interrupted={meta.interrupted}
          agyAccounts={agyAccounts}
          activeAgySlot={activeAgySlot}
          busy={busy}
          calm={calm}
          handoff={superseded ? undefined : recoveryHandoff}
          onDismiss={onDismissFailure}
          canRun={recovery?.canRun}
          alternatives={superseded ? undefined : recovery?.alternatives}
          onOpenHealth={onOpenHealth}
          superseded={superseded}
          wall={meta.error && quotaTargetFor && onQuotaSend ? {
            threadId: msg.threadId,
            messageId: msg.id,
            isLast: Boolean(isLastMessage),
            hasWait: Boolean(meta.resetWait),
            target: quotaTargetFor(msg.agent ?? ""),
            onSend: (agent, prompt) => onQuotaSend(msg, agent, prompt),
            onHubSent: () => onQuotaHubSent?.(msg.threadId)
          } : undefined}
          onAction={(action) => {
            if (action.id === "continue_session" && onContinueInterrupted) {
              // Bound to this card: the tap acts only while its turn is still the latest.
              void onContinueInterrupted(msg.id, meta.interruptedPrompt);
              return;
            }
            onRunErrorAction?.(msg, action);
          }}
        />
      )}

      {/* Verbose: the plain-English session summary card (Normal folds it into the run footer) */}
      {density === "verbose" && !isStreamingThis && !meta.error && !meta.interrupted && meta.runSummary && !(meta.kickoffPlan && changedFiles.length === 0) && (
        <RunSummaryCard
          summary={meta.runSummary}
          alreadyDistilled={alreadyDistilled}
          distilling={distilling}
          onOpenFileDiff={onOpenFileDiff}
          onSaveWhatWeLearned={isLastAssistant ? onSaveWhatWeLearned : undefined}
        />
      )}

      {/* Interactive decision / brainstorm questions */}
      {questions.length > 0 && !isStreamingThis && (
        meta.questionSupersededBy || meta.questionAnswers || meta.interrupted || meta.cancelled || meta.error ?
        <QuestionReceipt messageId={msg.id} questions={questions} answers={meta.questionAnswers} notes={meta.questionAnswerNotes} answeredAt={meta.questionAnsweredAt} /> :
        <InteractiveQuestionCard
          messageId={msg.id}
          questions={questions}
          busy={busy}
          threadId={msg.threadId}
          answerInBar={answerInBar}
          sendTargets={sendTargets}
          onSubmitAnswers={(messageId, answers, formattedReply, targetAgent, notes, clientSendId) =>
            onAnswerQuestions(msg.threadId, messageId, answers, formattedReply, targetAgent, notes, clientSendId)
          }
          onCheckAnswer={onCheckAnswer ? (messageId, sendId) => onCheckAnswer(msg.threadId, messageId, sendId) : undefined}
        />
      )}

      {/* An engine asks to read files sent earlier in the thread */}
      {fileRequest && !isStreamingThis && (
        <FileRequestCard
          request={fileRequest}
          agentName={visual.shortName}
          scope={workspaceId ? { workspaceId, threadId: msg.threadId } : null}
          onAdd={onAddEarlierFiles}
        />
      )}

      {/* Day one: structured kickoff plan + one-click Start building */}
      {meta.kickoffPlan && !meta.questionSupersededBy && !isStreamingThis && !meta.error && !meta.interrupted && (
        <KickoffPlanCard
          plan={meta.kickoffPlan}
          busy={busy}
          buildStarted={kickoffBuildStarted}
          hasUnansweredQuestions={questions.length > 0 && !meta.questionAnswers}
          waiting={kickoffWaiting}
          onToggle={preserveAnchorDuringToggle}
          mode={threadMode}
          canStartBuild={Boolean(onStartKickoffStep)}
          buildAgentLabel={kickoffBuildAgentLabel}
          buildHeld={kickoffBuildHeld}
          onStartBuilding={() => onStartKickoffStep?.(msg, meta.kickoffPlan!)}
        />
      )}

      {/* Outputs (screenshots, mockups, reports) */}
      {filesInReply ? <FilesAfterWords /> : (outputs.length > 0 || Boolean(meta.outputTotals?.saved)) && (
        <RunOutputs outputs={outputs} totals={meta.outputTotals} live={isStreamingThis} artifacts={meta.baton?.artifacts} onOpen={onOpenOutput} />
      )}

      {proposedLessonsCount > 0 && (
        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-accent-tint px-2.5 py-1 text-caption font-medium text-fg">
          Proposed {proposedLessonsCount} lesson{proposedLessonsCount === 1 ? "" : "s"} for review
        </div>
      )}

      {/* Verbose: every changed file → Diff drawer (Normal shows edit chips above the prose) */}
      {density === "verbose" && changedFiles.length > 0 && (
        <div className="mt-4 overflow-hidden rounded-lg bg-surface-raised hairline">
          <div className="flex items-center justify-between gap-2 py-1.5 pl-3.5 pr-1.5">
            <span className="flex items-center gap-2 text-meta font-medium text-fg-2">
              <span>
                {changedFiles.length} {changedFiles.length === 1 ? "file" : "files"} changed
              </span>
              {(msgAdd > 0 || msgDel > 0 || isPartial(changedFiles)) && (
                <span className="font-mono text-caption">
                  <LineTotals additions={msgAdd} deletions={msgDel} partial={isPartial(changedFiles)} />
                </span>
              )}
            </span>
            <button type="button" className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0" onClick={() => onOpenFileDiff(null)}>
              Review
            </button>
          </div>
          <div className="hairline-t">
            {changedFiles.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => onOpenFileDiff(f.path)}
                className="flex min-h-[44px] w-full items-center gap-3 px-3.5 py-2 text-left font-mono text-meta transition-colors hover:bg-surface-hover sm:min-h-0"
              >
                <span className="w-3 shrink-0 text-fg-3">{f.uncertain ? "?" : f.status}</span>
                <span className="min-w-0 flex-1 truncate text-fg-2">{f.path}</span>
                {isUnread(f) && <span className="shrink-0 text-caption text-fg-3">{f.label}</span>}
                {(f.additions > 0 || f.deletions > 0) && (
                  <span className="shrink-0 text-caption">
                    <span className="text-diff-add-fg">+{f.additions}</span>{" "}
                    <span className="text-diff-del-fg">−{f.deletions}</span>
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Grok pending: copy the packed prompt, paste the reply back */}
      {isPendingGrok && grokReqId && (
        <div className="mt-4 space-y-3 rounded-lg bg-surface-raised p-3.5 hairline">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-ui text-fg-2">
              <span className="dot bg-attention" />
              Waiting for {meta.personaHandle || "@grok-pm"}
            </div>
            <button
              type="button"
              onClick={() => void onCopyText(`pack-${msg.id}`, packedPrompt)}
              className="btn btn-sm min-h-[44px] sm:min-h-0"
            >
              {copiedPack ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy prompt
                </>
              )}
            </button>
          </div>

          <FieldWithCopy value={grokDraft} label="Grok reply" multiline>
            <textarea
              rows={3}
              placeholder="Paste Grok's reply here…"
              value={grokDraft}
              onChange={(e) => onGrokDraftChange(grokReqId, e.target.value)}
              className="field resize-none pr-9"
            />
          </FieldWithCopy>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy || !grokDraft.trim()}
              onClick={async () => {
                const reply = grokDraft.trim();
                if (!reply) return;
                await onSubmitGrokReply({
                  grokRequestId: grokReqId,
                  reply,
                  personaId: meta.personaId
                });
                onGrokDraftChange(grokReqId, "");
              }}
              className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0"
            >
              <Send className="h-3.5 w-3.5" />
              Log reply
            </button>
          </div>
        </div>
      )}

      {/* The end of a run (ADR 0073 F05): the edit chips and the footer come into the room the
          live action held, so no line of the reply moves when it ends. */}
      {calm && !isStreamingThis && (footerShown || changedFiles.length > 0) ? (
        <div data-turn-end className={`turn-end${heldEnd.current && isLastAssistant ? " turn-end-held" : ""}${witnessed.current ? " turn-end-in" : ""}`}>
          {changedFiles.length > 0 && <div className="mt-[14px]"><EditChips files={changedFiles} onOpenFileDiff={onOpenFileDiff} /></div>}
        {footerShown && (
          <RunFooter
            onToggle={toggleHistory}
            expanded={historyOpen}
            // Calm UI has no "Stopped" above the prose: the footer's lead says it.
            kind={calm && meta.cancelled && finishKind(meta) === "finished" ? "stopped" : finishKind(meta)}
            workedMs={meta.durationMs ?? meta.activityDurationMs}
            finishedAtMs={finishedAt}
            files={changedFiles}
            proof={proof}
            onReviewChanges={() => onOpenFileDiff(null)}
            onSaveWhatWeLearned={saveWhatWeLearned}
            distilling={distilling}
            calm={calm}
            who={calmWho}
            whoTitle={calmWhoTitle}
            actions={calm && showActions ? (
              <ReplyActions
                copied={isCopied}
                onCopy={() => void onCopyText(msg.id, msg.content)}
                latest={isLastAssistant}
                sheet={calmSheet}
                targets={calmTargets}
                handoffDisabled={busy}
                options={calmOptions}
                note={capturingKind === "adr" ? "Drafting ADR…" : capturingKind === "state" ? "Updating STATE…" : capturingKind ? "Saving idea…" : null}
              />
            ) : undefined}
          />
        )}
        </div>
      ) : (<>
      {footerShown && (
        <RunFooter
          onToggle={toggleHistory}
          expanded={historyOpen}
          // Calm UI has no "Stopped" above the prose: the footer's lead says it.
          kind={calm && meta.cancelled && finishKind(meta) === "finished" ? "stopped" : finishKind(meta)}
          workedMs={meta.durationMs ?? meta.activityDurationMs}
          finishedAtMs={finishedAt}
          files={changedFiles}
          proof={proof}
          onReviewChanges={() => onOpenFileDiff(null)}
          onSaveWhatWeLearned={saveWhatWeLearned}
          distilling={distilling}
          calm={calm}
          who={calmWho}
          whoTitle={calmWhoTitle}
          actions={calm && showActions ? (
            <ReplyActions
              copied={isCopied}
              onCopy={() => void onCopyText(msg.id, msg.content)}
              latest={isLastAssistant}
              sheet={calmSheet}
              targets={calmTargets}
              handoffDisabled={busy}
              options={calmOptions}
              note={capturingKind === "adr" ? "Drafting ADR…" : capturingKind === "state" ? "Updating STATE…" : capturingKind ? "Saving idea…" : null}
            />
          ) : undefined}
        />
      )}
      </>)}

      {toggleHistory && (
        <TurnActivity activity={activity} ci={meta.ci} density={density} streaming={isStreamingThis}
          todos={meta.todos} open={historyOpen} onOpenWorkspaceFile={onOpenWorkspaceFile} />
      )}

      {/* Actions: copy, hand off, and the rest behind ⋯ */}
      {showActions && !calm && (
        <div
          className="reveal-on-hover -ml-2 mt-2 flex items-center gap-0.5"
          data-force={isLastAssistant ? "true" : undefined}
        >
          <button
            type="button"
            className="btn-icon btn-icon-sm"
            aria-label={isCopied ? "Copied" : "Copy message"}
            title="Copy"
            onClick={() => void onCopyText(msg.id, msg.content)}
          >
            {isCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </button>

          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                disabled={busy}
                className="btn btn-ghost btn-sm hit-44"
                aria-label="Hand off to another agent"
                onClick={(e) => {
                  if (showNativeMenuFrom(e.currentTarget, handoffEntries)) e.preventDefault();
                }}
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                Hand off
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content side="top" align="start" sideOffset={6} className="menu anim-pop w-60">
                <div className="menu-label">Continue with</div>
                {(["claude", "antigravity"] as const).map((id) => {
                  const v = getAgentVisual(id);
                  return (
                    <Popover.Close asChild key={id}>
                      <button type="button" className="menu-item" onClick={() => void onHandoff(msg, id)}>
                        <AgentIcon agentId={id} size={18} />
                        <span className="flex-1">{v.shortName}</span>
                      </button>
                    </Popover.Close>
                  );
                })}
                {personas.length > 0 && <div className="menu-sep" />}
                {personas.map((p) => (
                  <Popover.Close asChild key={p.id}>
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => void onHandoff(msg, "persona", p.id)}
                    >
                      <AgentIcon agentId={p.id} size={18} />
                      <span className="flex-1 truncate">{p.handle}</span>
                      <span className="text-caption text-fg-3">{p.role}</span>
                    </button>
                  </Popover.Close>
                ))}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="btn-icon btn-icon-sm"
                aria-label="More actions"
                title="More"
                onClick={(e) => {
                  if (showNativeMenuFrom(e.currentTarget, captureEntries)) e.preventDefault();
                }}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content side="top" align="start" sideOffset={6} className="menu anim-pop w-56">
                <Popover.Close asChild>
                  <button
                    type="button"
                    className="menu-item"
                    disabled={busy || capturingKind !== null}
                    onClick={() => void onCapture(msg, "idea")}
                  >
                    <BookmarkPlus className="h-4 w-4" />
                    Save as idea
                  </button>
                </Popover.Close>
                <Popover.Close asChild>
                  <button
                    type="button"
                    className="menu-item"
                    disabled={busy || capturingKind !== null}
                    onClick={() => void onCapture(msg, "adr")}
                  >
                    <FileText className="h-4 w-4" />
                    Draft ADR
                  </button>
                </Popover.Close>
                <Popover.Close asChild>
                  <button
                    type="button"
                    className="menu-item"
                    disabled={busy || capturingKind !== null}
                    onClick={() => void onCapture(msg, "state")}
                  >
                    <Layers className="h-4 w-4" />
                    Update STATE.md
                  </button>
                </Popover.Close>
                <div className="menu-sep" />
                <Popover.Close asChild>
                  <button type="button" className="menu-item" onClick={() => onQueueAutoRun(msg)}>
                    <ListPlus className="h-4 w-4" />
                    Queue as auto run
                  </button>
                </Popover.Close>
                {onCopyForGrok && (
                  <>
                    <div className="menu-sep" />
                    <Popover.Close asChild>
                      <button type="button" className="menu-item" onClick={() => void onCopyForGrok(msg)}>
                        <Copy className="h-4 w-4" />
                        Copy for Grok
                      </button>
                    </Popover.Close>
                  </>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          {capturingKind && (
            <span className="ml-1 text-meta text-fg-3">
              {capturingKind === "adr"
                ? "Drafting ADR…"
                : capturingKind === "state"
                  ? "Updating STATE…"
                  : "Saving idea…"}
            </span>
          )}
        </div>
      )}
    </article>
  );
  return (
    <FilesInReply on={filesInReply && msg.role === "assistant"} text={showsText ? displayText : ""} outputs={outputs} totals={meta.outputTotals}
      live={isStreamingThis} open={onOpenOutput} openPath={onOpenWorkspaceFile}>
      {row}
    </FilesInReply>
  );
});

/**
 * A callback whose identity never changes while it stays defined, so memoized turns don't
 * re-render when the parent passes a fresh closure (ADR 0048 C2: finished turns render once).
 */
function useStable<A extends unknown[], R>(fn: ((...args: A) => R) | undefined): ((...args: A) => R) | undefined {
  const ref = useRef(fn);
  ref.current = fn;
  const stable = useCallback((...args: A) => ref.current!(...args), []);
  return fn ? stable : undefined;
}

export function MessageList({
  onHistoryMount, mountHistory, eagerHistory = false,
  messages,
  density = DEFAULT_DENSITY,
  calm = false,
  calmSheet = false,
  touchActions = false,
  onRunFooterSeen,
  proof,
  onQueueAsAutoRun,
  pendingGrokRequests,
  personas,
  busy,
  streamingMessageId,
  preserveAnchorDuringToggle,
  threadId,
  workspaceName,
  workspaceId,
  workspacePath,
  worktreePath,
  agentName,
  canEdit,
  examplePrompts,
  onUseExample,
  threadMode,
  kickoffBuildAgentLabel,
  kickoffBuildHeld,
  onStartKickoffStep,
  onSendEdited,
  resendsFiles,
  onAddEarlierFiles,
  onOpenWorkspaceFile,
  onContinueInterrupted,
  onHandoff,
  onCaptureFromMessage,
  onCopyForGrok,
  onSubmitGrokReply,
  onOpenFileDiff,
  onOpenOutput,
  filesInReply = false,
  gitFiles,
  agyAccounts,
  activeAgySlot,
  alreadyDistilled,
  distilling,
  onRunErrorAction,
  recoveryHandoff,
  onDismissFailure,
  recoveryCapability,
  onOpenHealth,
  heldFailure,
  quotaTargetFor,
  onQuotaSend,
  onQuotaHubSent,
  onSaveWhatWeLearned,
  onAnswerQuestions,
  onCheckAnswer,
  sendTargets,
  answerInBar,
  researchRuns,
  researchWeeklyRuns = 0,
  threadOutputs,
  collectingResearchId,
  onCollectResearchAgain,
  onUseCommandOutput
}: MessageListProps) {
  const { list, start, requested } = useThreadHistory(messages, eagerHistory, mountHistory ?? null, onHistoryMount);
  const stableDismissFailure = useStable(onDismissFailure);
  // The thread's failure is its latest failed turn: only that card offers Dismiss (F14).
  const failedTurnId = onDismissFailure ? messages.findLast((m) => m.metadata?.error || m.metadata?.interrupted)?.id : undefined;
  // Only the latest turn's failure can be acted on; older cards are records (S11).
  const superseded = useMemo(() => supersededFailures(messages), [messages]);
  // F47: the hub holds a failure, its last message got no saved reply and nothing runs.
  const heldRequest = heldFailure && !busy && !streamingMessageId ? messages.at(-1) : undefined;
  const held = heldRequest?.role === "user" && heldFailure ? heldFailure : null;
  const [grokReplyDrafts, setGrokReplyDrafts] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [capturingState, setCapturingState] = useState<{
    messageId: string;
    kind: "idea" | "adr" | "state";
  } | null>(null);
  const [expandedCompacts, setExpandedCompacts] = useState<Record<string, boolean>>({});
  const stablePreserveAnchor = useStable(preserveAnchorDuringToggle)!;
  const stableSendEdited = useStable(onSendEdited);
  const stableAddEarlierFiles = useStable(onAddEarlierFiles);
  const stableOpenWorkspaceFile = useStable(onOpenWorkspaceFile);
  const stableContinueInterrupted = useStable(onContinueInterrupted);
  const stableHandoff = useStable(onHandoff)!;
  const stableCaptureFromMessage = useStable(onCaptureFromMessage)!;
  const stableCopyForGrok = useStable(onCopyForGrok);
  const stableSubmitGrokReply = useStable(onSubmitGrokReply)!;
  const stableOpenFileDiff = useStable(onOpenFileDiff)!;
  const stableOpenOutput = useStable(onOpenOutput)!;
  const stableUseCommandOutput = useStable(onUseCommandOutput);
  const runCommands = useMemo<RunCommandScope | null>(
    () => (threadId && stableUseCommandOutput ? { threadId, onUseOutput: stableUseCommandOutput } : null),
    [threadId, stableUseCommandOutput]
  );
  useEffect(() => {
    if (runCommands) void loadCommandRuns(runCommands.threadId);
  }, [runCommands]);
  const stableRunErrorAction = useStable(onRunErrorAction);
  const stableQuotaSend = useStable(onQuotaSend);
  const stableQuotaHubSent = useStable(onQuotaHubSent);
  const stableSaveWhatWeLearned = useStable(onSaveWhatWeLearned);
  const stableStartKickoffStep = useStable(onStartKickoffStep);
  const stableAnswerQuestions = useStable(onAnswerQuestions)!;
  const stableCheckAnswer = useStable(onCheckAnswer);
  // What the thread waits on, by the hub's own rule: only that plan says it waits for approval.
  const wait = useMemo(() => decisionWait(messages), [messages]);
  const [briefTarget, setBriefTarget] = useState<HandoffBriefTarget | null>(null);
  const handleViewBrief = useCallback((msg: ThreadMessage) => {
    const seam = seamLine(msg.metadata?.handoff);
    if (!seam) return;
    setBriefTarget({ threadId: msg.threadId, turnSeq: seam.turnSeq, fellBack: seam.fellBack, toAgent: msg.metadata?.handoff?.toAgent ?? msg.agent ?? "claude" });
  }, []);

  const pendingById = useMemo(
    () => new Map(pendingGrokRequests.map((r) => [r.id, r])),
    [pendingGrokRequests]
  );
  const lastAssistantId = useMemo(
    () => [...messages].reverse().find((m) => m.role === "assistant")?.id,
    [messages]
  );

  // A card's answers show in its record, so the turn that carried them draws no bubble.
  const answerReplies = useMemo(() => answerReplyIds(messages), [messages]);

  const researchById = useMemo(
    () => new Map((researchRuns ?? []).map((r) => [r.id, r])),
    [researchRuns]
  );
  const outputById = useMemo(
    () => new Map((threadOutputs ?? []).map((o) => [o.id, o])),
    [threadOutputs]
  );
  // For a file name in a reply that means a file of an earlier run (ADR 0082).
  const threadFiles = useMemo(
    () => (filesInReply ? (threadOutputs ?? NO_OUTPUTS).filter((o) => o.threadId === threadId) : NO_OUTPUTS),
    [filesInReply, threadOutputs, threadId]
  );
  const firstMessageByResearchRun = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of messages) {
      const rid = m.role === "system" ? m.metadata?.researchRun : undefined;
      if (rid && researchById.has(rid) && !map.has(rid)) {
        map.set(rid, m.id);
      }
    }
    return map;
  }, [messages, researchById]);
  const unanchoredResearchRuns = useMemo(
    () => (researchRuns ?? []).filter((r) => !firstMessageByResearchRun.has(r.id)),
    [researchRuns, firstMessageByResearchRun]
  );

  const handleCopy = useCallback(async (id: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    }
  }, []);

  // "Queue as Auto Run": the Auto-runs input, filled with the selection or the message's first lines.
  const handleQueueAutoRun = useCallback(
    (msg: ThreadMessage) => {
      onQueueAsAutoRun?.({ note: queueNoteFrom(selectionInside(msg.id), msg.content), origin: { threadId: msg.threadId, messageId: msg.id } });
    },
    [onQueueAsAutoRun]
  );

  const handleCapture = useCallback(
    async (msg: ThreadMessage, kind: "idea" | "adr" | "state") => {
      setCapturingState({ messageId: msg.id, kind });
      try {
        await stableCaptureFromMessage(msg, kind);
      } finally {
        setCapturingState(null);
      }
    },
    [stableCaptureFromMessage]
  );

  const handleToggleCompact = useCallback((msgId: string) => {
    setExpandedCompacts((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  }, []);

  const handleGrokDraftChange = useCallback((grokReqId: string, value: string) => {
    setGrokReplyDrafts((prev) => ({ ...prev, [grokReqId]: value }));
  }, []);

  if (messages.length === 0) {
    return (
      <div className="mx-auto flex h-full w-full max-w-2xl flex-col items-center justify-center px-6 pb-24 text-center">
        <h2 className="text-heading font-semibold tracking-[-0.015em] text-fg sm:text-display">
          What should the agent do?
        </h2>
        <p className="mt-2 max-w-md text-ui leading-relaxed text-fg-3">
          A thread is one task for {agentName ?? "an agent"}
          {workspaceName ? ` in ${workspaceName}` : ""}.{" "}
          {canEdit
            ? "Switch to Edit to let it work in an isolated worktree; you review the diff before anything merges."
            : "Pick another agent or a Grok persona from the composer at any time."}
        </p>
        {examplePrompts && examplePrompts.length > 0 && onUseExample && (
          <ul aria-label="Example tasks" className="mt-6 flex w-full max-w-md flex-col gap-1.5">
            {examplePrompts.map((text) => (
              <li key={text}>
                <button
                  type="button"
                  onClick={() => onUseExample(text)}
                  className="w-full rounded-md bg-surface-raised px-3 py-2 text-left text-ui text-fg-2 transition-colors hover:bg-surface-hover hover:text-fg"
                >
                  {text}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <ThreadFilesContext.Provider value={threadFiles}>
    <div ref={list} data-long-thread={messages.length > 40 || undefined} data-craft="message-list" className="mx-auto w-full max-w-3xl px-4 pb-10 pt-4 sm:px-6 sm:pb-12 sm:pt-8">
      {messages.map((msg, idx) => {
        if (idx < start && !requested.has(idx)) return null;
        if (answerReplies.has(msg.id)) return null;
        const researchRunId = msg.role === "system" ? msg.metadata?.researchRun : undefined;
        if (researchRunId) {
          const run = researchById.get(researchRunId);
          if (run) {
            if (firstMessageByResearchRun.get(researchRunId) !== msg.id) {
              return null;
            }
            return (
              <ResearchCard
                key={`research-${run.id}`}
                run={run}
                weeklyRuns={researchWeeklyRuns}
                linkedOutput={run.outputId ? outputById.get(run.outputId) : undefined}
                collecting={collectingResearchId === run.id}
                onOpenOutput={onOpenOutput}
                onCollectAgain={onCollectResearchAgain}
              />
            );
          }
        }
        const isStreamingThis = streamingMessageId === msg.id;
        const grokReqId = msg.metadata?.grokRequestId;
        const pendingGrokRecord = grokReqId ? pendingById.get(grokReqId) : undefined;
        const rowKey = msg.clientKey ?? msg.id;
        return (
          <MessageRow
            key={rowKey}
            runCommands={runCommands}
            msg={msg}
            density={density}
            calm={calm}
            calmSheet={calmSheet}
            touchActions={touchActions}
            isStreamingThis={isStreamingThis}
            isSettled={idx < messages.length - 1 && !isStreamingThis}
            preserveAnchorDuringToggle={stablePreserveAnchor}
            isLastAssistant={msg.id === lastAssistantId}
            proof={msg.id === lastAssistantId ? proof : undefined}
            animateRise={Boolean(
              isStreamingThis || msg.clientKey?.startsWith("local-") || msg.id.startsWith("local-")
            )}
            busy={busy}
            workspaceId={workspaceId}
            workspacePath={workspacePath}
            worktreePath={worktreePath}
            personas={personas}
            pendingGrokRecord={pendingGrokRecord}
            grokDraft={grokReqId ? (grokReplyDrafts[grokReqId] ?? "") : ""}
            isCopied={copiedId === msg.id}
            copiedPack={copiedId === `pack-${msg.id}`}
            compactOpen={Boolean(expandedCompacts[msg.id])}
            capturingKind={capturingState?.messageId === msg.id ? capturingState.kind : null}
            onSendEdited={stableSendEdited}
            engineLabel={agentName}
            resendsFiles={resendsFiles}
            onAddEarlierFiles={stableAddEarlierFiles}
            onOpenWorkspaceFile={stableOpenWorkspaceFile}
            onContinueInterrupted={stableContinueInterrupted}
            onHandoff={stableHandoff}
            onCapture={handleCapture}
            onQueueAutoRun={handleQueueAutoRun}
            onCopyForGrok={stableCopyForGrok}
            onCopyText={handleCopy}
            onToggleCompact={handleToggleCompact}
            onGrokDraftChange={handleGrokDraftChange}
            onSubmitGrokReply={stableSubmitGrokReply}
            onOpenFileDiff={stableOpenFileDiff}
            onOpenOutput={stableOpenOutput}
            filesInReply={filesInReply}
            // Live data only reaches the turns that use it, so polls don't re-render finished turns.
            gitFiles={isStreamingThis ? gitFiles : undefined}
            agyAccounts={msg.metadata?.error || msg.metadata?.interrupted ? agyAccounts : undefined}
            activeAgySlot={msg.metadata?.error || msg.metadata?.interrupted ? activeAgySlot : undefined}
            alreadyDistilled={alreadyDistilled}
            distilling={distilling}
            onRunErrorAction={stableRunErrorAction}
            recoveryHandoff={recoveryHandoff && recoveryHandoff.messageId === msg.id ? recoveryHandoff : undefined}
            onDismissFailure={msg.id === failedTurnId && !held ? stableDismissFailure : undefined}
            recovery={msg.metadata?.error || msg.metadata?.interrupted ? recoveryCapability?.(msg.agent) : undefined}
            onOpenHealth={msg.metadata?.error || msg.metadata?.interrupted ? onOpenHealth : undefined}
            superseded={superseded.has(msg.id)}
            // Only a failed turn reads these, so a usage poll leaves the other turns alone.
            isLastMessage={msg.metadata?.error ? idx === messages.length - 1 : undefined}
            quotaTargetFor={msg.metadata?.error ? quotaTargetFor : undefined}
            onQuotaSend={msg.metadata?.error ? stableQuotaSend : undefined}
            onQuotaHubSent={msg.metadata?.error ? stableQuotaHubSent : undefined}
            onSaveWhatWeLearned={stableSaveWhatWeLearned}
            threadMode={threadMode}
            kickoffBuildStarted={
              msg.metadata?.kickoffPlan ? hasKickoffBuildStarted(messages, msg.id) : false
            }
            kickoffWaiting={wait?.kind === "plan" && wait.message.id === msg.id}
            kickoffBuildAgentLabel={kickoffBuildAgentLabel}
            kickoffBuildHeld={msg.metadata?.kickoffPlan ? kickoffBuildHeld : undefined}
            onStartKickoffStep={stableStartKickoffStep}
            onAnswerQuestions={stableAnswerQuestions}
            onCheckAnswer={stableCheckAnswer}
            // Only an open card reads the targets, so a usage poll leaves answered turns alone.
            sendTargets={hasOpenQuestions(msg) ? sendTargets : undefined}
            answerInBar={hasOpenQuestions(msg) ? answerInBar : undefined}
            onViewBrief={handleViewBrief}
          />
        );
      })}
      {held && heldRequest && (
        <HeldFailureCard
          request={heldRequest}
          held={held}
          repeatsEarlier={messages.some((m) => typeof m.metadata?.error === "string" && held.reason !== null &&
            (m.metadata.error as string).replace(/\s+/g, " ").trim().startsWith(held.reason.replace(/…$/, "").trim()))}
          calm={calm}
          busy={busy}
          recovery={recoveryCapability?.(held.agent)}
          handoff={recoveryHandoff && recoveryHandoff.messageId === heldFailureId(heldRequest.id) ? recoveryHandoff : undefined}
          onDismiss={stableDismissFailure}
          onOpenHealth={onOpenHealth}
          onAction={stableRunErrorAction}
          onContinue={stableContinueInterrupted}
        />
      )}
      {unanchoredResearchRuns.map((run) => (
        <ResearchCard
          key={`research-${run.id}`}
          run={run}
          weeklyRuns={researchWeeklyRuns}
          linkedOutput={run.outputId ? outputById.get(run.outputId) : undefined}
          collecting={collectingResearchId === run.id}
          onOpenOutput={onOpenOutput}
          onCollectAgain={onCollectResearchAgain}
        />
      ))}
      <RunFooterSentinel messages={messages} busy={busy} onSeen={onRunFooterSeen} />
      {briefTarget && <HandoffBriefSheet target={briefTarget} onClose={() => setBriefTarget(null)} />}
    </div>
    </ThreadFilesContext.Provider>
  );
}

/**
 * The card of a failure the hub holds without a saved reply (ADR 0075 F47 A): the same card as a
 * fresh failure, under the message that got no reply, its actions checked again at the tap.
 */
function HeldFailureCard({ request, held, repeatsEarlier, calm, busy, recovery, handoff, onDismiss, onOpenHealth, onAction, onContinue }: {
  request: ThreadMessage;
  held: HeldFailure;
  repeatsEarlier: boolean;
  calm?: boolean;
  busy: boolean;
  recovery?: RecoveryCapability;
  handoff?: RecoveryHandoff;
  onDismiss?: () => void;
  onOpenHealth?: () => void;
  onAction?: (msg: ThreadMessage, action: RunErrorAction) => void;
  onContinue?: (cardId: string, promptText?: string) => Promise<void>;
}) {
  const copy = heldFailureCopy(held.reason, { repeatsEarlier });
  // Not a reply: it stands for the one the hub did not save, so the handlers find the request before it.
  const stand: ThreadMessage = {
    id: heldFailureId(request.id),
    threadId: request.threadId,
    role: "assistant",
    agent: held.agent ?? undefined,
    content: "",
    metadata: { error: copy.detail },
    createdAt: request.createdAt
  } as ThreadMessage;
  return (
    <div data-held-failure="" className="mb-6">
      <RunErrorCard
        rawError="The run stopped before replying."
        agent={held.agent}
        busy={busy}
        calm={calm}
        copy={copy}
        canRun={recovery?.canRun}
        alternatives={recovery?.alternatives}
        handoff={handoff}
        onDismiss={onDismiss}
        onOpenHealth={onOpenHealth}
        onAction={(action) => {
          if (action.id === "continue_session" && onContinue) {
            void onContinue(stand.id, request.content);
            return;
          }
          onAction?.(stand, action);
        }}
      />
    </div>
  );
}

/** The text Luka selected inside one message, or nothing. */
function selectionInside(messageId: string): string {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.anchorNode) return "";
  const row = document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
  return row?.contains(sel.anchorNode) ? String(sel) : "";
}

/** Sits under the last reply; reports when it has been on screen for a second. */
function RunFooterSentinel({
  messages,
  busy,
  onSeen
}: {
  messages: ThreadMessage[];
  busy: boolean;
  onSeen?: (threadId: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = messages[messages.length - 1];
  const ready = !busy && last?.role === "assistant" && onSeen;
  useSeenFor(ref, 1000, ready ? () => onSeen(last.threadId) : undefined, last?.id);
  return <div ref={ref} aria-hidden data-run-footer-sentinel className="h-px" />;
}
