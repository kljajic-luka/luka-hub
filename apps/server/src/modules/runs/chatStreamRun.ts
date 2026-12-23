import {
  type AgentActivityItem, type AgentResponse, appendProgressText, type CiEvidence, classifyUsageSignal, type ContextWindowUsage, finalTurnText,
  type GrokBatonContext, type GrokTranscriptMode, inferContextWindow, type PlanTodoItem, sanitizeContextUsage,
  TurnRequestMeter, type UsageSignal
} from "@luka-ai-hub/core";
import type { MessageRecord } from "../../db.js";
import { invalidateGitCache } from "../../git.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import type { PreparedMarks } from "../../runFiles/marks.js";
import { CiObserver } from "../../integration/ciObserver.js";
import { createRunNarrator } from "../../narrator.js";
import { type RunExecutor, upsertRunActivity } from "../../runs.js";
import type { PreparedTurn, TurnRouteDeps } from "../../turnRouteDeps.js";

/** A chat turn as `POST /api/chat/stream` prepared it, ready to run. */
export interface ChatTurn extends PreparedTurn {
  route: NonNullable<Awaited<ReturnType<TurnRouteDeps["resolveTurnAgentRoute"]>>["route"]>;
  personaMeta: AgentResponse["persona"];
  promptText: string;
  /** His words, then Tidy up's frame, what he marked and the files. */
  agentPrompt: string;
  files: Parameters<TurnRouteDeps["releaseTurnFiles"]>[1];
  marks: PreparedMarks | undefined;
  grokThread: ReturnType<TurnRouteDeps["grokThreadFields"]> | undefined;
  grokBatonContext: GrokBatonContext | undefined;
  userMessage: MessageRecord | null;
  isGrokTurn: boolean;
  batonEngaged: boolean;
  currentRunId: () => string;
}

const MUTATING_TOOL_RE = /edit|write|replace|patch|create|delete|command|bash|run_/i;

/** A chat turn's stream: every event relayed, and what the turn said and did kept for its end. */
export async function streamChatTurn(
  { expectedGithubUser }: Pick<SharedRouteDeps, "expectedGithubUser">,
  { adapterMap, db, deps, runFiles, turnAttachmentFields }: Pick<TurnRouteDeps, "adapterMap" | "db" | "deps" | "runFiles" | "turnAttachmentFields">,
  turn: ChatTurn,
  ...[emitRaw, signal]: Parameters<RunExecutor>
) {
  const {
    route, personaMeta, handoff, savedSelection, target, adapter, workspace, streamRunId, promptText, agentPrompt,
    files, marks, context, grokThread, grokBatonContext, savedConversationId, resumeFallbackContext, toolEvidence,
    currentRunId
  } = turn;
  const tracking = adapter.stub ? null : runFiles.track({ runId: streamRunId, workspaceId: workspace.id, threadId: target.activeThread?.id ?? null, agent: adapter.id }, emitRaw);
  const emit = async (frame: { event: string; data: string }) => {
    emitRaw(frame.event, frame.data);
  };

  let resolvedModel = savedSelection?.model;
  const resolvedEffort = savedSelection?.effort ?? undefined;

  await emit({
    event: "route",
    data: JSON.stringify({
      ...route,
      ...(personaMeta
        ? {
            personaId: personaMeta.id,
            personaHandle: personaMeta.handle,
            personaRole: personaMeta.role
          }
        : {}),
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
  let pendingText: string | undefined;
  let pending = false;
  let errorMsg: string | undefined;
  let handoffErrorTrace: string | undefined;
  let resultPath: string | undefined;
  let requestPath: string | undefined;
  let transcriptMode: GrokTranscriptMode | undefined;
  let grokRequestId: string | undefined;
  let sessionConversationId: string | undefined;
  let packedPrompt: string | undefined;
  let streamUsage: UsageSignal | undefined;
  let latestContextUsage: ContextWindowUsage | undefined;
  let sessionCompacted = false;
  const requestMeter = new TurnRequestMeter();
  let handoffFellBack = false;
  const activity: AgentActivityItem[] = [];
  let latestTodos: PlanTodoItem[] = [];
  let deferredDoneEvent: Record<string, unknown> | null = null;
  // Background jobs the engine says are open, and how many of them it is waiting for (ADR 0078).
  let openTasks = 0;
  let waitingFor = 0;
  let answered = false;
  let latestCi: CiEvidence | undefined;
  const ci = adapter.stub ? null : new CiObserver({
    cwd: target.cwd ?? workspace.path,
    expectedUser: expectedGithubUser ?? "",
    runCmd: deps.prRunner,
    emit: (evidence) => {
      latestCi = evidence;
      emitRaw("ci", evidence);
    }
  });
  let lastCheckpointAt = 0;
  let lastGitDirtyAt = 0;

  const checkpointThreadId = target.activeThread?.id;
  if (checkpointThreadId && !adapter.stub) {
    db.upsertRunCheckpoint({
      id: streamRunId,
      threadId: checkpointThreadId,
      workspaceId: workspace.id,
      agent: adapter.id,
      model: resolvedModel ?? null,
      prompt: promptText,
      startedAt: startedIso
    });
    lastCheckpointAt = Date.now();
  }

  const narrator = !adapter.stub
    ? createRunNarrator({
        getRunId: currentRunId,
        userRequest: promptText,
        workspaceName: workspace.name,
        cwd: workspace.path,
        antigravityAdapter: adapterMap.get("antigravity"),
        accounts: deps.accounts,
        emitNarration: (payload) => {
          emitRaw("narration", JSON.stringify(payload));
        },
        onUsage: (res) => {
          db.recordAgentUsage({
            agent: "antigravity",
            workspaceId: workspace.id,
            threadId: checkpointThreadId ?? null,
            kind: "narrator",
            response: res
          });
        }
      })
    : null;

  try {
    for await (const ev of adapter.stream({
      ...savedSelection,
      prompt: agentPrompt,
      ...turnAttachmentFields(files, marks),
      context,
      ...grokThread,
      ...(grokBatonContext ? { baton: grokBatonContext } : {}),
      conversationId: savedConversationId,
      ...(resumeFallbackContext !== undefined ? { resumeFallbackContext } : {}),
      cwd: target.cwd,
      executionMode: target.executionMode,
      persona: personaMeta,
      workspaceName: workspace.name,
      threadId: target.activeThread?.id,
      gitIdentity: target.gitIdentity,
      ...(handoff || marks ? { addDirs: [...(handoff ? [handoff.dir] : []), ...(marks?.dirs ?? [])] } : {}),
      signal
    })) {
      if (handoff) toolEvidence.record(ev);
      requestMeter.add(ev);
      sessionCompacted ||= Boolean(ev.sessionCompacted);
      if (ev.resumedFresh && !handoffFellBack) {
        handoffFellBack = true;
        // The timeline line and View brief must name what the engine really got.
        if (handoff?.payload) {
          await emit({ event: "handoff.seam.prepared", data: JSON.stringify({ ...handoff.payload, fellBack: true }) });
        }
      }
      if (ev.conversationId) {
        grokRequestId = ev.conversationId;
        if (!adapter.stub) sessionConversationId = ev.conversationId;
      }
      if (ev.requestPath) requestPath = ev.requestPath;
      if (ev.transcriptMode) transcriptMode = ev.transcriptMode;
      if (ev.model) {
        resolvedModel = ev.model;
      }
      if (ev.packedPrompt) packedPrompt = ev.packedPrompt;
      if (ev.usage) streamUsage = ev.usage;
      if (ev.contextUsage) {
        const effectiveModel = ev.contextUsage.model ?? resolvedModel;
        if (effectiveModel) resolvedModel = effectiveModel;
        const explicitWindow =
          ev.contextUsage.contextWindow ?? latestContextUsage?.contextWindow ?? ev.contextWindow;
        const fallbackWindow = inferContextWindow(adapter.id, effectiveModel);
        const candidateContext: ContextWindowUsage = {
          ...latestContextUsage,
          ...ev.contextUsage,
          contextWindow: explicitWindow ?? fallbackWindow,
          ...(effectiveModel ? { model: effectiveModel } : {})
        };
        const safeMax = explicitWindow
          ? explicitWindow * 1.05
          : Math.max(fallbackWindow ?? 0, 1_000_000) * 1.05;
        if (candidateContext.usedTokens <= safeMax) {
          latestContextUsage = candidateContext;
          emit({
            event: "context",
            data: JSON.stringify({
              agent: adapter.id,
              contextUsage: latestContextUsage
            })
          });
        }
      } else if (latestContextUsage && (ev.contextWindow || ev.model)) {
        const effectiveModel = latestContextUsage.model ?? ev.model ?? resolvedModel;
        const nextWindow =
          ev.contextWindow && ev.contextWindow > 0
            ? ev.contextWindow
            : latestContextUsage.contextWindow ?? inferContextWindow(adapter.id, effectiveModel);
        if (
          nextWindow !== latestContextUsage.contextWindow ||
          (effectiveModel && effectiveModel !== latestContextUsage.model)
        ) {
          const updated: ContextWindowUsage = {
            ...latestContextUsage,
            ...(nextWindow ? { contextWindow: nextWindow } : {}),
            ...(effectiveModel ? { model: effectiveModel } : {})
          };
          latestContextUsage =
            sanitizeContextUsage(updated, adapter.id, effectiveModel) ?? undefined;
          if (latestContextUsage) {
            emit({
              event: "context",
              data: JSON.stringify({
                agent: adapter.id,
                contextUsage: latestContextUsage
              })
            });
          }
        }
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
      if (ev.type === "pending") {
        pending = true;
        if (ev.resultPath) resultPath = ev.resultPath;
        if (ev.text) pendingText = ev.text;
      }
      fullText = finalTurnText(progressText, doneText) || pendingText || "";
      if (ev.type === "error" && signal.aborted) {
        handoffErrorTrace = ev.error;
        continue;
      }
      if (ev.type === "error" && ev.error) {
        errorMsg = ev.error;
      }
      if (
        narrator &&
        (ev.type === "thinking" ||
          ev.type === "tool" ||
          ev.type === "delta" ||
          ev.type === "message")
      ) {
        narrator.notifyActivity(activity, fullText);
      }

      if (
        checkpointThreadId &&
        !adapter.stub &&
        (Date.now() - lastCheckpointAt >= 2500 ||
          (ev.type === "tool" && (ev.toolStatus === "done" || ev.toolStatus === "error")))
      ) {
        db.upsertRunCheckpoint({
          id: streamRunId,
          threadId: checkpointThreadId,
          workspaceId: workspace.id,
          agent: adapter.id,
          model: resolvedModel ?? null,
          prompt: promptText,
          partialText: fullText,
          activity,
          startedAt: startedIso
        });
        lastCheckpointAt = Date.now();
      }

      if (
        target.executionMode === "edit" &&
        workspace.kind === "repo" &&
        ev.type === "tool" &&
        (ev.toolStatus === "done" || ev.toolStatus === "error") &&
        MUTATING_TOOL_RE.test(ev.text ?? "") &&
        Date.now() - lastGitDirtyAt >= 3000
      ) {
        lastGitDirtyAt = Date.now();
        invalidateGitCache(target.cwd);
        emit({
          event: "git_dirty",
          data: JSON.stringify({
            workspaceId: workspace.id,
            threadId: checkpointThreadId ?? null
          })
        });
      }

      if (ev.type === "tool") {
        tracking?.tool(ev);
        ci?.tool(ev);
      }
      if (ev.type === "background" || ev.type === "done") {
        if (ev.type === "done") deferredDoneEvent = { ...ev };
        else openTasks = ev.openTasks ?? 0;
        answered ||= ev.type === "done";
        // The model has answered and the engine stays open for its jobs: a confirmed wait.
        const waiting = answered ? openTasks : 0;
        if (waiting !== waitingFor) emitRaw("background", { waiting });
        waitingFor = waiting;
        continue;
      }

      // It works again: the jobs may stay open, but nothing waits for them.
      if (ev.type === "tool" || ((ev.type === "thinking" || ev.type === "delta" || ev.type === "message") && ev.text)) {
        answered = false;
        waitingFor = 0;
      }

      emit({
        event: ev.type,
        data: ev.type === "tool" ? JSON.stringify({
          type: ev.type, agent: ev.agent, text: ev.text, toolDetail: ev.toolDetail,
          toolId: ev.toolId, toolStatus: ev.toolStatus, toolDurationMs: ev.toolDurationMs,
          toolOutput: ev.toolOutput, conversationId: ev.conversationId
        }) : JSON.stringify(ev)
      });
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
  } finally {
    narrator?.stop();
    ci?.stop();
  }
  return {
    fullText, pending, errorMsg, handoffErrorTrace, resultPath, requestPath, transcriptMode, grokRequestId,
    sessionConversationId, packedPrompt, streamUsage, latestContextUsage, sessionCompacted, requestMeter, handoffFellBack,
    activity, latestTodos, ...(latestCi ? { ci: { ...latestCi, ended: true } } : {}), deferredDoneEvent, resolvedModel, resolvedEffort, startedAt, checkpointThreadId, tracking, emit
  };
}
