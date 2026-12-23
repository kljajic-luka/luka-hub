import type { ReplyOutputs } from "@luka-ai-hub/core/runOutputs";
import type {
  AgentActivityItem, AgentAdapter, AgentEvent, AgentResponse, AttachmentEngineId, AttachmentSendItemInput, CiEvidence,
  ContextBundleResult, ContextWindowUsage, EffortLevel, ExecutionMode, FileChangeSummary, GrokBotAdapter,
  GrokPersonaMeta, GrokTranscriptMode, HandoffIntentMode, LayeredContextStore, MessageAttachmentReceipt,
  ModelSelection, PersonaEngine, PersonaEntry, PlanTodoItem, QueuedFollowUp, RoleCard, RouteDecision,
  FileMark, RunSummaryData, TidyFrameChoice, TidyFrameContext, TurnRequestUsage, UsageSignal
} from "@luka-ai-hub/core";
import type { Context } from "hono";
import type {
  AccountAgentId, AccountModelOption, AccountQuotaGroup, AccountsService, AgyAccountInfo
} from "./accounts.js";
import type { DocumentReader } from "./attachments/documents.js";
import type { AttachmentDraftStore } from "./attachments/draftStore.js";
import type { AttachmentEngineIdentity } from "./attachments/identities.js";
import type { PictureReader } from "./attachments/images.js";
import type { AttachmentQueueStore } from "./attachments/queueStore.js";
import type { PictureDeliveryPolicy, PreparedSentAttachments } from "./attachments/send.js";
import type { AttachmentStorage, AttachmentStorageError } from "./attachments/storage.js";
import type { AutoRunService } from "./autoRun/service.js";
import type { ParsedBatonDirective } from "./baton.js";
import type { BrainCaptureService } from "./brainCapture.js";
import type { ResolvedWorkspaceContext } from "./capture.js";
import type { ChangeHistory, TurnReview } from "./changeHistory.js";
import type { ClaudeConnection } from "./claudeConnection.js";
import type { CommandRunner } from "./commandRuns.js";
import type {
  ChatSendRecord, CreateThreadInput, GrokRequestRecord, HubDatabase, MessageRecord, RunOutputRecord,
  ThreadMode, ThreadRecord, WorkspaceRecord
} from "./db.js";
import type { InteractiveQuestion } from "./distill.js";
import type { PrCommandRunner } from "./gitPr.js";
import type { EditingTurns } from "./editingTurns.js";
import type { GrokDropPoller } from "./grokDrop.js";
import type { createToolEvidenceCollector } from "./handoff/capture.js";
import type { HandoffSeamPayload } from "./handoff/types.js";
import type { HomeActionDeps } from "./modules/homeActions/index.js";
import type { HubNotificationService } from "./notifications.js";
import type { LocalPersonaEngine } from "./personaTurn.js";
import type { KickoffPlanMeta } from "./projects.js";
import type { QuotaClock, QuotaJob } from "./quotaClock.js";
import type { QuotaKickoff } from "./quotaKickoff.js";
import type { SessionRetroResult } from "./retro.js";
import type { PreparedMarks } from "./runFiles/marks.js";
import type { RunFiles } from "./runFiles/service.js";
import type { RunManager, RunSnapshot } from "./runs.js";
import type { ThreadNameEvent } from "./threadNaming.js";
import type { ThreadStateView } from "./threadState.js";
import type { TidyIndex } from "./tidy/tidyIndex.js";
import type { InvalidTurnCard } from "./turnCard.js";
import type { InterruptedWork, ResetWaitView, WallReading } from "./usage/quotaWall.js";
import type { WorkspaceRegistry } from "./workspaces.js";
import type { Writer } from "./writers.js";

/**
 * What the thread, run, Tidy and handoff route modules take from `createAppServer` (ADR 0070 A7).
 * Each module picks the members it uses; `server.ts` passes them where the routes used to sit.
 */
export interface TurnRouteDeps {
  /** The server options the routes read. */
  /** The server options the routes read. */
  deps: {
    accounts?: AccountsService;
    adapters: AgentAdapter[];
    alwaysEdit?: boolean;
    attachmentsEnabled?: boolean;
    connection?: ClaudeConnection;
    grokBotAdapter?: GrokBotAdapter;
    personalGitEmail?: string;
    personalGitName?: string;
    prRunner?: PrCommandRunner;
    resolveAttachmentIdentities?: () =>
      | Promise<Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>>>
      | Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>>;
    tidy?: {
      firstWordTimeoutMs?: number;
      callTimeoutMs?: number;
      cwd?: string;
    };
  };
  adapterMap: Map<string, AgentAdapter>;
  attachmentDrafts: AttachmentDraftStore | undefined;
  attachments: AttachmentStorage | undefined;
  attachmentsReady: Promise<{
    recoveredUploads: number;
    reconciledPartSizes: number;
    abortedMissingParts: number;
    removedOrphanFiles: number;
  }> | undefined;
  autoRun: AutoRunService | undefined;
  brainCapture: BrainCaptureService;
  buildAgentRouteHealth: (workspaceId: string) => Record<string, { cooldownActive?: boolean; lowQuota?: boolean; }>;
  buildBundleForAgent: (store: LayeredContextStore, agentId: string | undefined, opts?: {
    mode?: "full" | "global-only";
    maxChars?: number;
  }) => Promise<ContextBundleResult>;
  buildResumeFallbackContext: (opts: {
    adapter: AgentAdapter;
    savedConversationId: string | undefined;
    thread: ThreadRecord | null | undefined;
    store: LayeredContextStore;
    workspace: WorkspaceRecord;
    includeContext?: boolean;
    runId: string;
    cwd?: string;
    handoffMarkdown?: string;
  }) => Promise<string | undefined>;
  buildTurnContext: (opts: {
    store: LayeredContextStore;
    workspace: WorkspaceRecord;
    cwd?: string;
    includeContext?: boolean;
    adapterIsStub: boolean;
    /** The engine that runs the turn: decides which rules file it reads natively. */
    agentId?: string;
    runId: string;
    resumedSession?: boolean;
    compactedSummary?: string | null;
    priorThreadContext?: string | null;
    handoffMarkdown?: string;
    batonHint?: string;
    /** Thread whose shared state goes ahead of any transcript. Grok takes it as its own field. */
    stateThreadId?: string;
    /** What personas said since this session's last turn (ADR 0041). */
    personaReplies?: string;
    /** Luka's own turn in this thread: a brainstorm gets the partner mode (ADR 0042 decision 11). */
    brainstormThreadId?: string;
    /** Who wrote this turn: a `third_party` paste gets the source-trust note (ADR 0042 decision 12). */
    turnProvenance?: string | null;
  }) => Promise<{
    context?: string;
    usedChars: number;
  }>;
  checkClaude: (agent: string) => Promise<void>;
  claudeOnUsageCredits: () => boolean;
  commands: CommandRunner;
  createExecutionThread: (input: CreateThreadInput) => ThreadRecord;
  db: HubDatabase;
  defaultAutonomousTurnBudget: number;
  defaultMode: ThreadMode;
  dispatchBatonIfNeeded: (opts: {
    threadId: string;
    currentSpeaker: string;
    replyText: string;
    directive: ParsedBatonDirective | null;
    /** A turn card was present but unreadable: repair once, then hand back (ADR 0041). */
    invalidCard?: InvalidTurnCard | null;
    hasQuestionsForLuka: boolean;
    notifyOnHandback?: boolean;
  }) => Promise<void>;
  dispatchBatonToCodingAgent: (opts: {
    thread: ThreadRecord;
    /** Codex only for a request Luka himself left waiting on it (ADR 0057 decision 4). */
    agentId: "claude" | "antigravity" | "codex";
    fromSpeaker: string;
    replyText: string;
    note: string | null;
    /** Replaces the handoff prompt (turn-card repair, ADR 0041). */
    promptOverride?: string;
    /** Run one system-triggered turn without consuming the baton budget (ADR 0044 landing). */
    bypassBatonBudget?: boolean;
    skipBatonChaining?: boolean;
    extraMessageMetadata?: Record<string, unknown>;
    /** Files that go with the prompt (a request that waited for a reset, ADR 0064). */
    files?: PreparedSentAttachments;
    /** Runs right before the turn starts; throwing stops it. */
    onStarting?: (runId: string) => void;
    onFinalized?: (res: {
      messageId: string | null;
      cleanedText: string;
      questions: InteractiveQuestion[];
      readmeMarkdown: string | null;
      ledgerRowsMarkdown: string | null;
    }) => Promise<void> | void;
  }) => Promise<boolean>;
  documents: DocumentReader | undefined;
  dropResetWait: (clock: QuotaClock, jobId: string) => void;
  dropResetWaits: (threadId: string | null | undefined) => void;
  earlierSendResponse: (send: ChatSendRecord) => {
    deduplicated: boolean;
    status: string;
    runId: string;
    userMessageId: string;
    response: {
      error?: string | undefined;
      agent: string | null;
      text: string;
      messageId: string;
    } | null;
  };
  editing: EditingTurns;
  finalizeCompletedTurn: (opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    thread?: ThreadRecord | null;
    agentId: string;
    adapterIsStub: boolean;
    personaMeta?: GrokPersonaMeta;
    /** Set when a role card ran on a local engine: no session, ledger or context-ring updates. */
    personaEngine?: LocalPersonaEngine;
    promptText: string;
    rawText: string;
    errorMsg?: string;
    cancelled?: boolean;
    runId: string;
    pending?: boolean;
    resultPath?: string;
    requestPath?: string;
    transcriptMode?: GrokTranscriptMode;
    grokRequestId?: string;
    packedPrompt?: string;
    changedFiles?: FileChangeSummary[];
    /** The turn's own evidence (ADR 0058, slice 3). */
    review?: TurnReview;
    worktreePath?: string;
    worktreeBranch?: string;
    usageSignal: UsageSignal;
    contextChars: number;
    durationMs: number;
    sessionConversationId?: string;
    usedSavedSessionId?: string;
    cwd?: string;
    baseHead?: string | null;
    toolEvidence?: AgentEvent[];
    handoffErrorTrace?: string;
    sessionCompacted?: boolean;
    contextUsage?: ContextWindowUsage;
    /** The turn's model requests (agents plan, slice c); absent when the engine did not show them. */
    requests?: TurnRequestUsage;
    activity?: AgentActivityItem[];
    ci?: CiEvidence;
    todos?: PlanTodoItem[];
    runSummary?: RunSummaryData;
    model?: string;
    effort?: string;
    suppressDoneNotification?: boolean;
    extraMessageMetadata?: Record<string, unknown>;
    /** The seam this turn started with, kept on the reply so the timeline can draw it (ADR 0057). */
    handoffSeam?: HandoffSeamPayload;
    /** The engine refused the saved session, so the full brief was sent instead of the delta. */
    handoffFellBack?: boolean;
  }) => Promise<{
    messageId: string | null;
    cleanedText: string;
    questions: InteractiveQuestion[];
    baton: ParsedBatonDirective | null;
    invalidCard: InvalidTurnCard | null;
    /** The files the reply draws, and the run's totals when there are more (ADR 0082). */
    files: ReplyOutputs<RunOutputRecord>;
    kickoffPlan: KickoffPlanMeta | null;
    readmeMarkdown: string | null;
    ledgerRowsMarkdown: string | null;
  }>;
  findEarlierSend: (
    thread: ThreadRecord | null,
    clientSendId: string | undefined,
    promptText: string,
    items: readonly AttachmentSendItemInput[],
    questionReply?: { messageId?: string },
    marks?: readonly FileMark[]
  ) => ChatSendRecord | null;
  followUpGone: () => AttachmentStorageError;
  followUpHold: (item: QueuedFollowUp) => string | null;
  followUps: AttachmentQueueStore | undefined;
  getGrokDropPoller: () => GrokDropPoller | undefined;
  grokDropPoller: GrokDropPoller | undefined;
  grokThreadFields: (threadId: string, messages: readonly MessageRecord[]) => {
    transcript?: string | undefined;
    recentTranscript?: string | undefined;
    threadState: string;
  };
  history: ChangeHistory;
  homeActionDeps: HomeActionDeps;
  hubDir: string;
  ingestGrokReply: (params: {
    id: string;
    reply: string;
    workspaceId?: string;
    threadId?: string;
    personaId?: string;
    source?: "manual" | "hub-drop";
    filePath?: string;
    baton?: ParsedBatonDirective | null;
    invalidCard?: InvalidTurnCard | null;
  }) => Promise<{
    response: null;
    request: GrokRequestRecord;
    message: null;
    duplicate: boolean;
  } | {
    response: AgentResponse;
    request: GrokRequestRecord | null;
    message: MessageRecord | null;
    duplicate: boolean;
  }>;
  notifications: HubNotificationService;
  onResearchDecisionAnswered: (opts: {
    messageId: string;
    workspace: WorkspaceRecord;
    thread?: ThreadRecord | null;
    questions: InteractiveQuestion[];
    answers: Record<string, string | string[]>;
  }) => Promise<void>;
  outcomeOfOtherSend: <T>(threadId: string, read: () => T | null) => Promise<T | null>;
  pictures: PictureReader | undefined;
  pinSelectionForTurn: (thread: ThreadRecord | null, agent: string) => ModelSelection | {
    model: string;
    effort: "low" | "medium" | "high" | "xhigh" | "max" | null;
  } | undefined;
  pipeEarlierSendToSSE: (c: Context, send: ChatSendRecord) => Promise<Response>;
  prepareChatHandoff: (opts: {
    thread: ThreadRecord | null;
    adapter: AgentAdapter;
    cwd?: string;
    repoRoot?: string;
    messages: MessageRecord[];
    conversationId?: string;
    intent?: HandoffIntentMode;
    override?: string;
  }) => Promise<{
    dir: string;
    baseHead: string | null;
    conversationId?: string;
    payload?: HandoffSeamPayload;
    freshFallbackMarkdown?: string;
  } | undefined>;
  prepareTurnFiles: (thread: ThreadRecord | null, workspace: WorkspaceRecord, items: AttachmentSendItemInput[], opts?: {
    pictureWaitMs?: number;
    picturePolicy?: PictureDeliveryPolicy;
  }) => Promise<PreparedSentAttachments | undefined>;
  quotaWallOf: (threadId: string, messageId: string) => {
    thread: ThreadRecord;
    failed: MessageRecord;
    agent: AccountAgentId;
    request: string;
    files: MessageAttachmentReceipt[];
    reading: WallReading;
    wait: QuotaJob | null;
    waitNote: string | null;
    clock: QuotaClock | undefined;
    work: InterruptedWork | null;
    key: {
      pool: string;
      window: "5h" | "week";
      provider: string;
      account: string;
    } | null;
  };
  quotaWallView: (wall: ReturnType<TurnRouteDeps["quotaWallOf"]>) => {
    agent: AccountAgentId;
    window: "5h" | "week";
    resetAt: string | null;
    confirmed: boolean;
    passed: boolean;
    waitNote: string | null;
    wait: ResetWaitView | null;
    prompts: Record<string, string>;
  };
  readDraftClaim: (workspaceId: string, threadId: string, origin: TurnOrigin) => {
    revision: number;
    target: {
      workspaceId: string;
      threadId: null;
      preThreadKey: string;
    } | {
      workspaceId: string;
      threadId: string;
      preThreadKey: null;
    };
  } | null;
  readHandoffIntent: (value: unknown) => HandoffIntentMode | undefined;
  readHandoffOverride: (value: unknown) => string | undefined;
  readPersonaEngine: (value: unknown) => PersonaEngine | null | undefined;
  readPictureSecretApprovals: (raw: unknown) => string[];
  readSendAttachments: (raw: unknown) => AttachmentSendItemInput[];
  readSendPrompt: (raw: unknown, fileCount: number) => string;
  refuseAutoRunThread: (threadId: string | null | undefined, what: string) => void;
  refuseFilesForAgent: (agentId: string, files: PreparedSentAttachments | undefined) => void;
  refuseTakenDraft: (thread: ThreadRecord | null, origin: TurnOrigin) => void;
  releaseTurnFiles: (runId: string, files: PreparedSentAttachments | undefined) => void;
  requireAccounts: () => AccountsService;
  requireAttachmentsStore: () => Promise<AttachmentStorage>;
  resolveExecutionTarget: (opts: {
    workspace: WorkspaceRecord;
    thread: ThreadRecord | null;
    requestedMode?: string;
    adapterIsStub: boolean;
    prompt?: string;
    forceReadOnly?: boolean;
  }) => Promise<{
    executionMode: ExecutionMode;
    cwd?: string;
    worktreePath?: string;
    worktreeBranch?: string;
    gitIdentity?: {
      name: string;
      email: string;
    };
    activeThread: ThreadRecord | null;
  }>;
  resolvePictureDeliveryPolicy: (opts: {
    engine: string;
    executionMode: ExecutionMode;
    thread: ThreadRecord | null;
    modelOverride?: string;
    secretApprovals?: readonly string[];
    isPreview?: boolean;
  }) => Promise<PictureDeliveryPolicy>;
  resolveTurnAgentRoute: (opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    thread: ThreadRecord | null;
    promptText: string;
    agent?: string;
    persona?: string;
    skipMentions?: boolean;
  }) => Promise<{
    engine: string;
    personaTarget: {
      card: RoleCard;
      cards: RoleCard[];
      engine: PersonaEngine;
      speaker: string;
    };
    route: null;
    explicitPersona: string | undefined;
    personas: PersonaEntry[];
  } | {
    engine: string;
    personaTarget: {
      card: RoleCard;
      cards: RoleCard[];
      engine: PersonaEngine;
      speaker: string;
    } | null;
    route: RouteDecision;
    explicitPersona: string | undefined;
    personas: PersonaEntry[];
  }>;
  resolveTurnExecutionMode: (opts: {
    workspace: WorkspaceRecord;
    thread: ThreadRecord | null;
    requestedMode?: string;
    adapterIsStub: boolean;
    forceReadOnly?: boolean;
  }) => ExecutionMode;
  resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext;
  runRetroForThread: (thread: ThreadRecord, trigger: "idle" | "manual") => Promise<SessionRetroResult>;
  runFiles: RunFiles;
  runs: RunManager;
  saveThreadSelection: (id: string, agent: AccountAgentId, input: {
    model?: unknown;
    effort?: unknown;
  }) => Promise<{
    selection: {
      revision: number;
      model: string;
      effort: EffortLevel | null;
    };
    quota: {
      activeGroup: string | null;
      source: "live" | "last_run" | "none";
      observedAt: string | null;
      groups: AccountQuotaGroup[];
      note?: string;
      error?: string;
      refreshCost?: string;
      readOnlyRefresh?: boolean;
    };
    resetCheck?: ReturnType<QuotaKickoff["status"]> & {
      available: boolean;
      history: ReturnType<QuotaKickoff["history"]>;
    };
    agent: AccountAgentId;
    displayName: string;
    models: AccountModelOption[];
    cliDefault: {
      model: string;
      label: string;
      effort: EffortLevel | null;
    } | null;
    modelsError?: string;
    agyAccounts?: AgyAccountInfo[];
    activeAccount?: number | null;
  }>;
  saveUserTurn: (opts: {
    message: Parameters<HubDatabase["addChatMessage"]>[0];
    workspaceId: string;
    runId: string;
    files: PreparedSentAttachments | undefined;
    workspace?: WorkspaceRecord;
    turn: { clientSendId?: string; observedQuestionId?: string | null } & TurnOrigin;
  }) => { message: MessageRecord; duplicate: ChatSendRecord | null } | Promise<{ message: MessageRecord; duplicate: ChatSendRecord | null }>;
  selectionForTurn: (thread: ThreadRecord | null, agent: string) => ModelSelection | {
    model: string;
    effort: "low" | "medium" | "high" | "xhigh" | "max" | null;
  } | undefined;
  shouldInjectBatonHint: (threadId: string, priorMessages: readonly MessageRecord[], prompt: string) => boolean;
  startCodexAhead: (threadId: string) => Promise<void>;
  startPersonaChatTurn: (opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    thread: ThreadRecord | null;
    card: RoleCard;
    cards: RoleCard[];
    engine: LocalPersonaEngine;
    prompt: string;
    clientSendId?: string;
    observedQuestionId?: string | null;
    reply?: ReturnType<TurnRouteDeps["validateQuestionReply"]>;
    /** Tidy up's frame (ADR 0061): follows his words to the persona, never saved as his words. */
    tidyFrame?: TidyFrameChoice | null;
    files?: PreparedSentAttachments;
    /** What he marked in files (ADR 0082 slice 08). */
    marks?: PreparedMarks;
    runId: string;
    origin: TurnOrigin;
  }) => Promise<{
    duplicate: ChatSendRecord;
  } | {
    duplicate: null;
    run: RunSnapshot;
    done: Promise<PersonaTurnResult>;
    route: {
      effort?: "low" | "medium" | "high" | "xhigh" | "max" | undefined;
      model?: string | undefined;
      agentId: string;
      reason: string;
      scores: Record<string, never>;
      explicitOverride: boolean;
      personaId: string;
      personaHandle: string;
      personaRole: string;
      personaEngine: LocalPersonaEngine;
    };
    personaMeta: GrokPersonaMeta;
  }>;
  syncResolvedQuestionsToState: (opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    thread?: ThreadRecord | null;
    questions: InteractiveQuestion[];
    answers: Record<string, string | string[]>;
  }) => Promise<void>;
  threadNamer: {
    schedule(threadId: string | null | undefined): Promise<ThreadNameEvent | null>;
    recent(sinceMs?: number): ThreadNameEvent[];
    isNaming(threadId: string): boolean;
  };
  threadStateView: (threadId: string) => ThreadStateView | null;
  tidyFrameContext: (workspace: {
    id: string;
    kind: string;
    path: string;
  }, agent: string, choice: TidyFrameChoice | null) => Promise<TidyFrameContext>;
  tidyIndexFor: (workspace: { id: string; kind: string; path: string; }) => Promise<TidyIndex | null>;
  turnAttachmentFields: (files: PreparedSentAttachments | undefined, marks?: PreparedMarks) => {
    promptOverStdin?: true;
    images?: PreparedSentAttachments["images"];
  };
  validateQuestionReply: (threadId: string, reply: {
    messageId?: string;
    answers?: Record<string, string | string[]>;
    notes?: unknown;
  }) => {
    messageId: string;
    questions: InteractiveQuestion[];
    answers: Record<string, string | string[]>;
    /** A note beside a picked option, by question (ADR 0079 decision 4). */
    notes: Record<string, string>;
    /** The turn's words, written from the answers and notes. */
    prompt: string;
  };
  waitNarration: (emitRaw: (event: string, data: string) => void) => (holder: Writer) => void;
  workspaces: WorkspaceRegistry;
  writerLabel: (agentId: string, thread: ThreadRecord | null | undefined) => string;
}

/** What a turn came from: the composer's draft, or a follow-up that waited in the queue. */
export interface TurnOrigin {
  draftRevision?: unknown;
  preThreadKey?: unknown;
  queueItemId?: string;
}

/** What a persona turn ends with: its reply, the questions it asks, or the error. */
export interface PersonaTurnResult {
  text: string;
  questions: InteractiveQuestion[];
  error?: string;
}

/** What a prepared turn carries into its run, whether Luka sent it or the baton did. */
export interface PreparedTurn {
  adapter: AgentAdapter;
  target: Awaited<ReturnType<TurnRouteDeps["resolveExecutionTarget"]>>;
  workspace: WorkspaceRecord;
  store: LayeredContextStore;
  streamRunId: string;
  handoff: Awaited<ReturnType<TurnRouteDeps["prepareChatHandoff"]>>;
  savedSelection: ReturnType<TurnRouteDeps["pinSelectionForTurn"]>;
  toolEvidence: ReturnType<typeof createToolEvidenceCollector>;
  context: string | undefined;
  contextChars: number;
  savedConversationId: string | undefined;
  resumeFallbackContext: string | undefined;
}
