import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import type { ChangesScope, ScopeSelection } from "../../utils/changesReview.ts";
import type { ChangesPublication, Uncommitted } from "../../shared/types/changes.ts";
import type { InspectorToggleSource } from "../../components/inspector/useInspectorShell.ts";
import { Suspense, useMemo, type RefObject, type SetStateAction } from "react";
import { getAgentVisual, resolveThreadContextUsage } from "../../utils/format.ts";
import { changesSummary, contextSummary, healthSummary } from "../../utils/inspectorOverview.ts";
import { useHubReach } from "../../hooks/useHubReach.ts";
import { useClaudeConnection } from "../../components/ClaudeConnection.tsx";
import { turnPersonaFor } from "../../utils/personas.ts";
import { hapticFor } from "../../utils/haptics.ts";
import { playSound } from "../../utils/sounds.ts";
import { ChangesReview } from "../../components/inspector/ChangesReview.tsx";
import { InspectorItemPreview } from "../../components/inspector/InspectorItemPreview.tsx";
import { contextBreakdown, feedbackPrompt, filesReadTokens, loadedMemoryFiles } from "../../utils/contextBreakdown.ts";
import { itemMatchesScope, resolveInspectorEscape, restoreReturnPoint, type InspectorItemTarget, type InspectorReturnPoint } from "../../utils/inspectorSource.ts";
import { scopeKey } from "../../utils/fileScope.ts";
import { LazyContextDetail } from "./lazy.ts";
import { attachmentSendLabel } from "../../utils/attachmentSend.ts";
import { InspectorPanel } from "../../components/InspectorPanel.tsx";
import { cancelRun, fetchTelemetry, getSavedToken, setSavedToken, type ThreadStatusView } from "../../api.ts";
import type { AuthIdentity, BrainSyncResult, BrainSyncStatus, ContextPayload, DecisionRecord, LessonRecord, ReviewItemRecord, RoleSourceView, RunOutputRecord, RunSnapshot, TelemetryPayload, ThreadMessage, ThreadRecord, WorkspaceWithMeta } from "../../types.ts";
import type { ActiveThreadRun } from "../../utils/threadSessions.ts";
import type { QueuedPrompt } from "../../utils/followUps.ts";
import type { InspectorView } from "../../utils/inspectorPrefs.ts";
import type { MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import type { CaptureDraft } from "../../components/CaptureModal.tsx";

interface UseInspectorPanelInputs {
  activeWorkspace: WorkspaceWithMeta;
  activeThread: ThreadRecord | null;
  selectedAgent: string;
  activeAccountModel: string | undefined;
  telemetry: TelemetryPayload | null;
  activeRuns: RunSnapshot[];
  activeWorkspaceId: string;
  activeThreadId: string | null;
  threadStatuses: ReadonlyMap<string, ThreadStatusView>;
  selectedChanges: ScopeSelection;
  threadChangesData?: ChangesPublication | null;
  shownChanges: { reload: () => Promise<void>; look: () => void | undefined; accept: () => Promise<void>; setReading: (on: boolean) => void; setPrepare: (fn: (next: ChangesPublication) => Promise<unknown> | undefined) => void; release: () => void; changes: ChangesPublication | null; gitStatus: Uncommitted | null; error: string | undefined; gitError: string | undefined; pending: boolean; behind: string | undefined; };
  threads: ThreadRecord[];
  runsByThreadRef: RefObject<Record<string, ActiveThreadRun>>;
  updateQueuedPrompts: (update: (current: QueuedPrompt[]) => QueuedPrompt[]) => void;
  selectedPersona: string;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  mainFolder: boolean;
  chooseMainFolder: (main: boolean) => void;
  changesScope: "thread" | "uncommitted" | "last" | "branch";
  chooseScope: (scope: ChangesScope) => void;
  reviewFocus: { path: string | null; at: number; thread: string | null; turn?: string | null; checked?: boolean; };
  inspectorLayoutMode: "push" | "overlay" | "sheet";
  reloadChanges: () => Promise<void>;
  busy: boolean;
  gitError: string | undefined;
  openDiffDrawer: (filePath?: string | null) => void;
  /** Review the diff with another engine (S19, S22), offered where Changes finishes. */
  reviewDiff?: { with?: string; run?: () => void; note?: string };
  gitStatus: Uncommitted | null;
  contextData: ContextPayload | null;
  messages: ThreadMessage[];
  refreshAll: (opts?: { initialBoot?: boolean; }) => Promise<void>;
  inspector: { open: boolean; view: InspectorView; width: number; animate: boolean; setOpen: (open: boolean, source?: InspectorToggleSource) => void; toggle: (source?: InspectorToggleSource) => void; setView: (view: InspectorView) => void; resize: (px: number) => void; resizeEnd: (px: number) => void; };
  openChanges: (filePath?: string | null, scope?: ChangesScope) => void;
  draftsByThreadRef: RefObject<Record<string, string>>;
  draftKeyRef: RefObject<string>;
  handleEditResend: (content: string, files?: MessageAttachmentReceipt[]) => void;
  closeMobileInspector: () => void;
  decisions: DecisionRecord[];
  lessons: LessonRecord[];
  decisionsSource: RoleSourceView | null;
  lessonsSource: RoleSourceView | null;
  inspectorFiles: RunOutputRecord[];
  pendingTotals?: OutputTotals;
  /** No thread on screen (Home, the Inbox): Files lists none (ADR 0075 F40). */
  filesNoThread: boolean;
  reviewItems: ReviewItemRecord[];
  brainSyncStatus: BrainSyncStatus | null;
  brainSyncBusy: boolean;
  lastBrainSyncResult: BrainSyncResult | null;
  identity: AuthIdentity | null;
  theme: "dark" | "light";
  alwaysEdit: boolean;
  handleSyncBrain: (action: "pull" | "push" | "sync", confirmPush?: boolean) => Promise<void>;
  setCaptureDraft: (value: SetStateAction<CaptureDraft | null>) => void;
  setCaptureModalOpen: (value: SetStateAction<boolean>) => void;
  setDecisionModalTopic: (value: SetStateAction<string | null>) => void;
  setDecisionModalOpen: (value: SetStateAction<boolean>) => void;
  setDistillSheetOpen: (value: SetStateAction<boolean>) => void;
  openOutputPreview: (out: RunOutputRecord, button?: HTMLButtonElement) => Promise<void>;
  onOpenCurrentMarkdown?: (relPath: string) => void;
  inspectorItem?: InspectorItemTarget | null;
  inspectorItemExpanded?: boolean;
  setInspectorItem?: (value: SetStateAction<InspectorItemTarget | null>) => void;
  setInspectorItemExpanded?: (value: SetStateAction<boolean>) => void;
  setTransientInspectorOpen?: (value: SetStateAction<boolean>) => void;
  fromReply?: boolean;
  setFromReply?: (value: SetStateAction<boolean>) => void;
  returnPointRef?: RefObject<InspectorReturnPoint | null>;
  toggleTheme: () => void;
  setTelemetry: (value: SetStateAction<TelemetryPayload | null>) => void;
  /** Where the hub runs as Luka sees it: "Mac" from the iPhone, "Hub" in a Mac window (F44). */
  hubHost: "Mac" | "Hub";
}

export function useInspectorPanel({ activeWorkspace, activeThread, selectedAgent, activeAccountModel, telemetry, activeRuns, activeWorkspaceId, activeThreadId, threadStatuses, selectedChanges, threadChangesData, shownChanges, threads, runsByThreadRef, updateQueuedPrompts, selectedPersona, showToast, mainFolder, chooseMainFolder, changesScope, chooseScope, reviewFocus, inspectorLayoutMode, reloadChanges, busy, gitError, openDiffDrawer, gitStatus, contextData, messages, refreshAll, inspector, openChanges, draftsByThreadRef, draftKeyRef, handleEditResend, closeMobileInspector, decisions, lessons, decisionsSource, lessonsSource, inspectorFiles, pendingTotals, filesNoThread, reviewItems, brainSyncStatus, brainSyncBusy, lastBrainSyncResult, identity, theme, alwaysEdit, handleSyncBrain, setCaptureDraft, setCaptureModalOpen, setDecisionModalTopic, setDecisionModalOpen, setDistillSheetOpen, openOutputPreview, onOpenCurrentMarkdown, inspectorItem, inspectorItemExpanded = false, setInspectorItem, setInspectorItemExpanded, setTransientInspectorOpen, fromReply = false, setFromReply, returnPointRef, toggleTheme, setTelemetry, hubHost, reviewDiff }: UseInspectorPanelInputs) {
  const reachKind = useHubReach().kind;
  // Before the hub first answers about Claude its status is a placeholder: "checking", not fine.
  const claudeConnection = useClaudeConnection();
  const claudeSignIn = claudeConnection ? (claudeConnection.read ? claudeConnection.status.state : "checking") : null;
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
        agents: telemetry ? telemetry.agents : null,
        tools: telemetry?.tools ?? null,
        activeAgentId: selectedAgent,
        // ADR 0075 F44: the engines this thread uses now, the Mac's connection and Claude's sign-in, apart.
        usedAgentIds: runningRuns.filter((r) => r.threadId === activeThreadId).map((r) => r.agent),
        claudeSignIn,
        hub: { kind: reachKind, host: hubHost },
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
  }, [activeWorkspace.kind, activeThread, selectedAgent, activeAccountModel, telemetry, activeRuns, activeWorkspaceId, activeThreadId, threadStatuses, selectedChanges, shownChanges.changes, threads, reachKind, claudeSignIn, hubHost]);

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
        checkoutChanges={threadChangesData ?? shownChanges.changes}
        error={shownChanges.error}
        controls={shownChanges}
        main={mainFolder}
        onMainChange={chooseMainFolder}
        scope={changesScope}
        onScopeChange={chooseScope}
        turn={reviewFocus.thread === activeThreadId && reviewFocus.turn !== undefined ? (reviewFocus.checked ? "gone" : "checking") : undefined}
        focusFile={reviewFocus.thread === activeThreadId ? reviewFocus.path : null}
        focusAt={reviewFocus.at}
        onOpenCurrentMarkdown={onOpenCurrentMarkdown}
        fullScreen={inspectorLayoutMode === "sheet"}
        reload={reloadChanges}
        writable={Boolean(activeThread) && !activeThread?.autoRunId && !busy && !gitError}
        onFinished={refreshAll}
        reviewDiff={reviewDiff?.run ? { ...reviewDiff, run: () => { closeMobileInspector(); reviewDiff.run?.(); } } : reviewDiff}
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

  const currentScope = scopeKey({ workspaceId: activeWorkspaceId, threadId: activeThreadId });
  const visibleItem = inspectorLayoutMode !== "sheet" && itemMatchesScope(inspectorItem, activeWorkspaceId, activeThreadId)
    ? inspectorItem!
    : null;

  const backFromInspector = (): boolean => {
    const ret = returnPointRef?.current ?? null;
    const action = resolveInspectorEscape({
      hasUnsavedComment: false,
      hasExpandedOverlay: inspectorItemExpanded,
      hasItem: Boolean(visibleItem),
      view: inspector.view,
      fromReply,
      returnPoint: ret,
      currentScope
    });
    if (action === "collapse-expanded") {
      setInspectorItemExpanded?.(false);
      return true;
    }
    if (action === "close-inspector-and-restore") {
      setInspectorItem?.(null);
      setInspectorItemExpanded?.(false);
      setTransientInspectorOpen?.(false);
      setFromReply?.(false);
      if (returnPointRef) returnPointRef.current = null;
      inspector.setOpen(false, "keyboard");
      requestAnimationFrame(() => restoreReturnPoint(ret, currentScope));
      return true;
    }
    if (action === "restore-prior-view") {
      setInspectorItem?.(null);
      setInspectorItemExpanded?.(false);
      setFromReply?.(false);
      if (returnPointRef) returnPointRef.current = null;
      if (ret && ret.priorView !== inspector.view) inspector.setView(ret.priorView);
      requestAnimationFrame(() => restoreReturnPoint(ret, currentScope));
      return true;
    }
    return false;
  };

  const renderInspector = (onClose: (pointer: boolean) => void) => (
    <Suspense fallback={null}>
      <InspectorPanel
        view={inspector.view}
        onViewChange={view => view === "changes" ? openChanges(null) : inspector.setView(view)}
        onBack={backFromInspector}
        itemPreview={visibleItem ? (
          <InspectorItemPreview
            item={visibleItem}
            onBack={() => { void backFromInspector(); }}
            onClose={(pointer) => {
              const ret = returnPointRef?.current ?? null;
              setInspectorItem?.(null);
              setInspectorItemExpanded?.(false);
              setTransientInspectorOpen?.(false);
              setFromReply?.(false);
              if (returnPointRef) returnPointRef.current = null;
              onClose(pointer);
              if (!pointer) requestAnimationFrame(() => restoreReturnPoint(ret, currentScope));
            }}
            onStateChange={(state) => {
              setInspectorItem?.((prev) => prev && itemMatchesScope(prev, activeWorkspaceId, activeThreadId)
                ? (prev.kind === "file"
                    ? { ...prev, mode: state.mode === "raw" ? "raw" : "read", scrollTop: state.scrollTop }
                    : { ...prev, mode: state.mode === "raw" ? "raw" : "rendered", scrollTop: state.scrollTop })
                : prev);
            }}
            onExpand={(state) => {
              setInspectorItem?.((prev) => prev && itemMatchesScope(prev, activeWorkspaceId, activeThreadId)
                ? (prev.kind === "file"
                    ? { ...prev, mode: state.mode === "raw" ? "raw" : "read", scrollTop: state.scrollTop }
                    : { ...prev, mode: state.mode === "raw" ? "raw" : "rendered", scrollTop: state.scrollTop })
                : prev);
              setInspectorItemExpanded?.(true);
            }}
          />
        ) : undefined}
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
        pendingTotals={pendingTotals}
        noThread={filesNoThread}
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
  return { renderInspector };
}
