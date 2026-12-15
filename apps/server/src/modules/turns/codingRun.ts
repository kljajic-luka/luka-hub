import { type AgentActivityItem, appendProgressText, buildUserPromptWithAttachments, classifyUsageSignal,
  type ContextWindowUsage, type FileChangeSummary, finalTurnText, inferContextWindow, type PlanTodoItem,
  sanitizeContextUsage, TurnRequestMeter, type UsageSignal } from "@luka-ai-hub/core";
import { trackRunOutputs } from "../../outputs.js";
import { type RunExecutor, upsertRunActivity } from "../../runs.js";
import type { CodingTurn, RunCodingTurn, TurnEngine } from "./types.js";

/** What a coding agent's baton turn streams, saves and hands on (ADR 0041). */
export function createCodingRun(t: TurnEngine): { runCodingTurn: RunCodingTurn } {
  const { hubDir, db, editing, waitNarration, writerLabel } = t;
  /** One baton turn on a coding agent, from its first event to the next hop. */
  function runCodingTurn(turn: CodingTurn, ...[emitRaw, signal]: Parameters<RunExecutor>) {
    const {
      opts, adapter, target, workspace, store, streamRunId, handoff, savedSelection, toolEvidence, handoffPrompt,
      context, contextChars, savedConversationId, resumeFallbackContext
    } = turn;
    return editing.around({
      workspace, thread: target.activeThread, executionMode: adapter.stub ? "ask" : target.executionMode, cwd: target.cwd,
      runId: streamRunId, label: writerLabel(adapter.id, target.activeThread), signal, onWait: waitNarration(emitRaw)
    }, async (editingTurn) => {
      const tracking = adapter.stub ? null : trackRunOutputs(hubDir, streamRunId, workspace.id, opts.thread.id, adapter.id, emitRaw);
      const emit = async (frame: { event: string; data: string }) => {
        emitRaw(frame.event, frame.data);
      };

      let resolvedModel = savedSelection?.model;
      const resolvedEffort = savedSelection?.effort ?? undefined;

      await emit({
        event: "route",
        data: JSON.stringify({
          agentId: adapter.id,
          reason: `Autonomous baton from ${opts.fromSpeaker}`,
          scores: {},
          explicitOverride: true,
          ...(resolvedModel ? { model: resolvedModel } : {}),
          ...(resolvedEffort ? { effort: resolvedEffort } : {})
        })
      });

      if (handoff?.payload) {
        await emit({ event: "handoff.seam.prepared", data: JSON.stringify(handoff.payload) });
      }

      const startedAt = Date.now();
      const startedIso = new Date(startedAt).toISOString();
      let fullText = "";
      let progressText = "";
      let doneText: string | undefined;
      let errorMsg: string | undefined;
      let handoffErrorTrace: string | undefined;
      let sessionConversationId: string | undefined;
      let streamUsage: UsageSignal | undefined;
      let latestContextUsage: ContextWindowUsage | undefined;
      let sessionCompacted = false;
      const requestMeter = new TurnRequestMeter();
      const activity: AgentActivityItem[] = [];
      let latestTodos: PlanTodoItem[] = [];
      let deferredDoneEvent: Record<string, unknown> | null = null;
      let lastCheckpointAt = 0;

      db.upsertRunCheckpoint({
        id: streamRunId,
        threadId: opts.thread.id,
        workspaceId: workspace.id,
        agent: adapter.id,
        model: resolvedModel ?? null,
        prompt: handoffPrompt,
        startedAt: startedIso
      });
      lastCheckpointAt = Date.now();

      try {
        for await (const ev of adapter.stream({
          ...savedSelection,
          prompt: buildUserPromptWithAttachments(handoffPrompt, opts.files?.envelope),
          ...t.turnAttachmentFields(opts.files),
          context,
          conversationId: savedConversationId,
          ...(resumeFallbackContext !== undefined ? { resumeFallbackContext } : {}),
          cwd: target.cwd,
          executionMode: target.executionMode,
          workspaceName: workspace.name,
          threadId: opts.thread.id,
          gitIdentity: target.gitIdentity,
          ...(handoff ? { addDirs: [handoff.dir] } : {}),
          signal
        })) {
          if (handoff) toolEvidence.record(ev);
          requestMeter.add(ev);
          sessionCompacted ||= Boolean(ev.sessionCompacted);
          if (ev.conversationId) sessionConversationId = ev.conversationId;
          if (ev.model) resolvedModel = ev.model;
          if (ev.usage) streamUsage = ev.usage;
          if (ev.contextUsage) {
            const effectiveModel = ev.contextUsage.model ?? resolvedModel;
            if (effectiveModel) resolvedModel = effectiveModel;
            const explicitWindow =
              ev.contextUsage.contextWindow ?? latestContextUsage?.contextWindow ?? ev.contextWindow;
            const fallbackWindow = inferContextWindow(adapter.id, effectiveModel);
            latestContextUsage = {
              ...latestContextUsage,
              ...ev.contextUsage,
              contextWindow: explicitWindow ?? fallbackWindow,
              ...(effectiveModel ? { model: effectiveModel } : {})
            };
            emit({
              event: "context",
              data: JSON.stringify({ agent: adapter.id, contextUsage: latestContextUsage })
            });
          }
          if (ev.type === "thinking" || ev.type === "tool") {
            upsertRunActivity(activity, ev, 200);
          }
          if (ev.type === "todos" && Array.isArray(ev.todos)) {
            latestTodos = ev.todos;
          }
          if (ev.type === "delta" || ev.type === "message") {
            progressText = appendProgressText(progressText, ev);
          }
          if (ev.type === "done" && ev.text) doneText = ev.text;
          fullText = finalTurnText(progressText, doneText) || "";
          if (ev.type === "error" && signal.aborted) {
            handoffErrorTrace = ev.error;
            continue;
          }
          if (ev.type === "error" && ev.error) {
            errorMsg = ev.error;
          }
          if (Date.now() - lastCheckpointAt >= 2500) {
            db.upsertRunCheckpoint({
              id: streamRunId,
              threadId: opts.thread.id,
              workspaceId: workspace.id,
              agent: adapter.id,
              model: resolvedModel ?? null,
              prompt: handoffPrompt,
              partialText: fullText,
              activity,
              startedAt: startedIso
            });
            lastCheckpointAt = Date.now();
          }
          if (ev.type === "tool") tracking?.tool(ev);
          if (ev.type === "done") {
            deferredDoneEvent = { ...ev };
            continue;
          }
          emit({ event: ev.type, data: JSON.stringify(ev) });
        }
      } catch (err) {
        if (!signal.aborted) {
          errorMsg = err instanceof Error ? err.message : "Stream error";
          streamUsage = classifyUsageSignal({ agentId: adapter.id, error: errorMsg });
          emit({
            event: "error",
            data: JSON.stringify({
              type: "error",
              agent: adapter.id,
              error: errorMsg,
              usage: streamUsage
            })
          });
        }
      }

      const durationMs = Date.now() - startedAt;
      const finalUsage =
        streamUsage ?? classifyUsageSignal({ agentId: adapter.id, error: errorMsg });
      const ended = editingTurn ? await editingTurn.end(signal.aborted ? "cancelled" : errorMsg ? "error" : "completed") : {};
      const postTurnChangedFiles: FileChangeSummary[] | undefined = ended.files;
      const liveBranch = db.getThread(opts.thread.id)?.worktreeBranch ?? target.worktreeBranch;

      if (latestContextUsage) {
        latestContextUsage =
          sanitizeContextUsage(
            latestContextUsage,
            adapter.id,
            latestContextUsage.model ?? resolvedModel
          ) ?? undefined;
      }

      tracking?.stop();
      const finalized = await t.finalizeCompletedTurn({
        workspace,
        store,
        thread: target.activeThread,
        agentId: adapter.id,
        adapterIsStub: false,
        promptText: handoffPrompt,
        rawText: fullText,
        errorMsg: signal.aborted ? undefined : errorMsg,
        cancelled: signal.aborted,
        runId: streamRunId,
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
        cwd: target.cwd,
        baseHead: handoff?.baseHead,
        toolEvidence: toolEvidence.events,
        handoffSeam: handoff?.payload,
        sessionCompacted,
        requests: requestMeter.summary(),
        handoffErrorTrace,
        activity,
        todos: latestTodos,
        model: resolvedModel,
        effort: resolvedEffort,
        suppressDoneNotification: true,
        extraMessageMetadata: opts.extraMessageMetadata
      });

      db.finishRunCheckpoint(
        streamRunId,
        signal.aborted ? "cancelled" : errorMsg ? "error" : "completed",
        {
          partialText: finalized.cleanedText || fullText,
          activity,
          model: resolvedModel ?? null
        }
      );

      if (!deferredDoneEvent && tracking) emitRaw("outputs", { outputs: finalized.outputs });
      if (deferredDoneEvent) {
        emit({
          event: "done",
          data: JSON.stringify({
            ...deferredDoneEvent,
            ...(finalized.messageId ? { messageId: finalized.messageId } : {}),
            ...(finalized.cleanedText ? { text: finalized.cleanedText } : {}),
            changedFiles: postTurnChangedFiles ?? deferredDoneEvent.changedFiles,
            ...(ended.review ? { review: ended.review } : {}),
            worktreePath: target.worktreePath ?? deferredDoneEvent.worktreePath,
            worktreeBranch: liveBranch ?? deferredDoneEvent.worktreeBranch,
            ...(latestContextUsage ? { contextUsage: latestContextUsage } : {}),
            ...(resolvedModel ? { model: resolvedModel } : {}),
            ...(resolvedEffort ? { effort: resolvedEffort } : {}),
            ...(sessionConversationId ? { conversationId: sessionConversationId } : {}),
            outputs: finalized.outputs,
            ...(finalized.questions.length > 0 ? { questions: finalized.questions } : {}),
            ...(latestTodos.length > 0 ? { todos: latestTodos } : {}),
            usage: finalUsage
          })
        });
      }

      if (opts.onFinalized && !signal.aborted && !errorMsg) {
        await opts.onFinalized({
          messageId: finalized.messageId,
          cleanedText: finalized.cleanedText,
          questions: finalized.questions,
          readmeMarkdown: finalized.readmeMarkdown,
          ledgerRowsMarkdown: finalized.ledgerRowsMarkdown
        });
      }

      if (signal.aborted) {
        db.upsertThreadBaton(opts.thread.id, {
          status: "stopped",
          currentHolder: null,
          lastStopReason: "stopped_by_user"
        });
        return;
      }
      if (errorMsg) {
        db.upsertThreadBaton(opts.thread.id, {
          status: "error",
          currentHolder: null,
          lastStopReason: errorMsg
        });
        return;
      }
      if (finalized.questions.length > 0) {
        db.upsertThreadBaton(opts.thread.id, {
          status: "paused_luka",
          currentHolder: null,
          lastSpeaker: adapter.id,
          lastStopReason: "questions_for_luka"
        });
        return;
      }
      if (opts.skipBatonChaining) {
        return;
      }

      setTimeout(() => {
        void t.dispatchBatonIfNeeded({
          threadId: opts.thread.id,
          currentSpeaker: adapter.id,
          replyText: finalized.cleanedText,
          directive: finalized.baton,
          invalidCard: finalized.invalidCard,
          hasQuestionsForLuka: false,
          notifyOnHandback: true
        }).catch((err: unknown) => {
          console.warn("[baton] coding dispatch failed:", err instanceof Error ? err.message : err);
        });
      }, 0);
    }).finally(() => t.releaseTurnFiles(streamRunId, opts.files));
  }
  return { runCodingTurn };
}
