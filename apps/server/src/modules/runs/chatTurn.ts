import {
  classifyUsageSignal, type FileChangeSummary, formatGrokPackedPrompt, sanitizeContextUsage
} from "@luka-ai-hub/core";
import { extractHubBaton } from "../../baton.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { buildDeterministicRunSummary, summarizeCompletedRun } from "../../narrator.js";
import type { RunExecutor } from "../../runs.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";
import { type ChatTurn, streamChatTurn } from "./chatStreamRun.js";

/** One chat turn from its first event to its saved reply and the baton's next hop. */
export function runChatTurn(
  infra: Pick<SharedRouteDeps, "hubDir" | "expectedGithubUser">,
  d: TurnRouteDeps,
  turn: ChatTurn,
  ...[emitRaw, signal]: Parameters<RunExecutor>
) {
  const { adapterMap, db, deps, dispatchBatonIfNeeded, editing, finalizeCompletedTurn, startCodexAhead } = d;
  const {
    personaMeta, handoff, target, adapter, workspace, store, streamRunId, promptText, agentPrompt, files, context,
    contextChars, savedConversationId, toolEvidence, userMessage, isGrokTurn, batonEngaged
  } = turn;
  return editing.around({
    workspace, thread: target.activeThread, executionMode: adapter.stub ? "ask" : target.executionMode, cwd: target.cwd,
    runId: streamRunId, label: d.writerLabel(adapter.id, target.activeThread), signal, onWait: d.waitNarration(emitRaw)
  }, async (editingTurn) => {
    const {
      fullText, pending, errorMsg, handoffErrorTrace, resultPath, requestPath, transcriptMode, grokRequestId,
      sessionConversationId, packedPrompt, streamUsage, sessionCompacted, requestMeter, handoffFellBack, activity, latestTodos, ci,
      deferredDoneEvent, resolvedModel, resolvedEffort, startedAt, checkpointThreadId, tracking, emit, ...streamed
    } = await streamChatTurn(infra, d, turn, emitRaw, signal);
    let { latestContextUsage } = streamed;
  const durationMs = Date.now() - startedAt;
  const finalUsage =
    streamUsage ??
    classifyUsageSignal({
      agentId: adapter.id,
      pending,
      error: errorMsg
    });

  // The frozen end of this turn, however it ended (ADR 0058, slice 3).
  const ended = editingTurn ? await editingTurn.end(signal.aborted ? "cancelled" : errorMsg ? "error" : "completed") : {};
  const postTurnChangedFiles: FileChangeSummary[] | undefined = ended.files;
  // The background namer may have renamed the branch during the turn (ADR 0038).
  const liveBranch =
    (target.activeThread ? db.getThread(target.activeThread.id)?.worktreeBranch : null) ?? target.worktreeBranch;

  const runSummary =
    !signal.aborted && !errorMsg && !pending && !adapter.stub
      ? buildDeterministicRunSummary({
          userRequest: promptText,
          activity,
          changedFiles: postTurnChangedFiles ?? []
        })
      : null;

  if (!signal.aborted && adapter.id === "grok" && pending && grokRequestId && resultPath) {
    const webhookTriggered = Boolean(
      (deferredDoneEvent as { webhookTriggered?: unknown } | null)?.webhookTriggered
    );
    db.createGrokRequest({
      id: grokRequestId,
      workspaceId: workspace.id,
      threadId: target.activeThread?.id ?? null,
      userMessageId: userMessage?.id ?? null,
      personaId: personaMeta?.id ?? "grok-pm",
      personaHandle: personaMeta?.handle ?? "@grok-pm",
      personaRole: personaMeta?.role ?? "Product Manager",
      prompt: promptText,
      packedPrompt:
        packedPrompt ??
        formatGrokPackedPrompt({
          prompt: agentPrompt,
          context,
          persona: personaMeta,
          workspaceName: workspace.name,
          conversationId: grokRequestId
        }),
      resultPath,
      requestPath: requestPath ?? null,
      transcriptMode: transcriptMode ?? null,
      webhookTriggered
    });
    if (target.activeThread) {
      db.upsertThreadBaton(target.activeThread.id, {
        pendingGrokRequestId: grokRequestId
      });
    }
  } else if (isGrokTurn && target.activeThread && (errorMsg || signal.aborted)) {
    db.upsertThreadBaton(target.activeThread.id, {
      status: signal.aborted ? "stopped" : "error",
      currentHolder: null,
      lastStopReason: signal.aborted ? "stopped_by_user" : errorMsg
    });
  }

  if (latestContextUsage) {
    latestContextUsage =
      sanitizeContextUsage(
        latestContextUsage,
        adapter.id,
        latestContextUsage.model ?? resolvedModel
      ) ?? undefined;
  }

  const streamCard =
    !signal.aborted && !errorMsg && !pending && !adapter.stub && target.activeThread
      ? extractHubBaton(fullText)
      : null;
  const streamHasBaton = Boolean(streamCard?.baton || (batonEngaged && streamCard?.invalidCard));

  tracking?.stop();
  const finalized = await finalizeCompletedTurn({
    workspace,
    store,
    thread: target.activeThread,
    agentId: adapter.id,
    adapterIsStub: adapter.stub,
    personaMeta,
    promptText,
    rawText: fullText,
    errorMsg: signal.aborted ? undefined : errorMsg,
    cancelled: signal.aborted,
    runId: streamRunId,
    pending: !signal.aborted && pending,
    resultPath,
    requestPath,
    transcriptMode,
    grokRequestId,
    packedPrompt,
    changedFiles: postTurnChangedFiles,
    review: ended.review,
    worktreePath: target.worktreePath,
    worktreeBranch: liveBranch,
    usageSignal: finalUsage,
    contextChars,
    durationMs,
    sessionConversationId,
    usedSavedSessionId: savedConversationId,
    contextUsage: latestContextUsage,
    cwd: target.cwd, baseHead: handoff?.baseHead, toolEvidence: toolEvidence.events,
    handoffSeam: handoff?.payload, handoffFellBack,
    sessionCompacted,
    requests: requestMeter.summary(),
    handoffErrorTrace,
    activity,
    ci,
    todos: latestTodos,
    ...(runSummary && !signal.aborted ? { runSummary } : {}),
    model: resolvedModel,
    effort: resolvedEffort,
    suppressDoneNotification: streamHasBaton
  });

  if (checkpointThreadId && !adapter.stub) {
    const cpStatus = signal.aborted
      ? "cancelled"
      : errorMsg
        ? "error"
        : "completed";
    db.finishRunCheckpoint(streamRunId, cpStatus, {
      partialText: finalized.cleanedText || fullText,
      activity,
      model: resolvedModel ?? null
    });
  }

  if (!deferredDoneEvent && tracking) emitRaw("outputs", { outputs: finalized.outputs });
  if (deferredDoneEvent) {
    const enrichedDone = {
      ...deferredDoneEvent,
      ...(finalized.messageId ? { messageId: finalized.messageId } : {}),
      ...(finalized.cleanedText ? { text: finalized.cleanedText } : {}),
      changedFiles: postTurnChangedFiles ?? deferredDoneEvent.changedFiles,
      ...(ended.review ? { review: ended.review } : {}),
      worktreePath: target.worktreePath ?? deferredDoneEvent.worktreePath,
      worktreeBranch: liveBranch ?? deferredDoneEvent.worktreeBranch,
      persona: personaMeta ?? deferredDoneEvent.persona,
      ...(latestContextUsage ? { contextUsage: latestContextUsage } : {}),
      ...(resolvedModel ? { model: resolvedModel } : {}),
      ...(resolvedEffort ? { effort: resolvedEffort } : {}),
      ...(sessionConversationId ? { conversationId: sessionConversationId } : {}),
      outputs: finalized.outputs,
      ...(finalized.questions.length > 0 ? { questions: finalized.questions } : {}),
      ...(latestTodos.length > 0 ? { todos: latestTodos } : {}),
      ...(ci ? { ci } : {}),
      ...(runSummary ? { runSummary } : {}),
      ...(finalized.kickoffPlan ? { kickoffPlan: finalized.kickoffPlan } : {}),
      usage: finalUsage
    };
    emit({
      event: "done",
      data: JSON.stringify(enrichedDone)
    });
  }

  // Non-blocking enrichment: refine deterministic summary with Flash after SSE `done` already landed.
  if (runSummary && finalized.messageId && !signal.aborted && !errorMsg && !pending && !adapter.stub) {
    const savedMsgId = finalized.messageId;
    const summaryFiles = postTurnChangedFiles ?? [];
    void summarizeCompletedRun({
      getAntigravityAdapter: () => adapterMap.get("antigravity"),
      accounts: deps.accounts,
      userRequest: promptText,
      finalResponseText: fullText,
      activity,
      changedFiles: summaryFiles,
      cwd: target.cwd,
      workspaceName: workspace.name,
      onUsage: (res) => {
        db.recordAgentUsage({
          agent: "antigravity",
          workspaceId: workspace.id,
          threadId: checkpointThreadId ?? null,
          kind: "run_summary",
          response: res
        });
      }
    })
      .then((rich) => {
        if (rich && rich.source === "flash") {
          db.updateMessageMetadata(savedMsgId, { runSummary: rich });
        }
      })
      .catch(() => undefined);
  }

  if (target.activeThread && !adapter.stub) {
    if (signal.aborted) {
      db.upsertThreadBaton(target.activeThread.id, {
        status: "stopped",
        currentHolder: null,
        lastStopReason: "stopped_by_user"
      });
    } else if (errorMsg) {
      db.upsertThreadBaton(target.activeThread.id, {
        status: "error",
        currentHolder: null,
        lastStopReason: errorMsg
      });
    } else if (finalized.questions.length > 0) {
      db.upsertThreadBaton(target.activeThread.id, {
        status: "paused_luka",
        currentHolder: null,
        lastSpeaker: adapter.id,
        lastStopReason: "questions_for_luka"
      });
    } else if (finalized.baton) {
      const activeThreadId = target.activeThread.id;
      const batonDirective = finalized.baton;
      const replyText = finalized.cleanedText;
      // Schedule after executor returns so `run.finish("done")` releases `activeForThread`.
      setTimeout(() => {
        void dispatchBatonIfNeeded({
          threadId: activeThreadId,
          currentSpeaker: adapter.id,
          replyText,
          directive: batonDirective,
          hasQuestionsForLuka: false,
          notifyOnHandback: true
        }).catch((err: unknown) => {
          console.warn("[baton] post-stream dispatch failed:", err instanceof Error ? err.message : err);
        });
      }, 0);
    } else if (finalized.invalidCard && batonEngaged) {
      const activeThreadId = target.activeThread.id;
      const invalidCard = finalized.invalidCard;
      const replyText = finalized.cleanedText;
      setTimeout(() => {
        void dispatchBatonIfNeeded({
          threadId: activeThreadId,
          currentSpeaker: adapter.id,
          replyText,
          directive: null,
          invalidCard,
          hasQuestionsForLuka: false,
          notifyOnHandback: true
        }).catch((err: unknown) => {
          console.warn("[baton] post-stream repair failed:", err instanceof Error ? err.message : err);
        });
      }, 0);
    } else if (batonEngaged) {
      db.upsertThreadBaton(target.activeThread.id, {
        status: "idle",
        currentHolder: null,
        lastSpeaker: adapter.id
      });
    }
  }
  // The next Codex turn's child starts while Luka reads this reply (ADR 0057, slice b2).
  if (target.activeThread && !adapter.stub) void startCodexAhead(target.activeThread.id);
  }).finally(() => d.releaseTurnFiles(streamRunId, files));
}
