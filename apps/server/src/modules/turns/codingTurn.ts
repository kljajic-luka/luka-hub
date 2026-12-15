import { randomUUID } from "node:crypto";
import { buildBatonAugmentationHint, buildBatonHandoffPrompt } from "../../baton.js";
import { buildPriorThreadContext } from "../../compact.js";
import { createToolEvidenceCollector } from "../../handoff/capture.js";
import { personaRepliesSince } from "../../personaTurn.js";
import { createCodingRun } from "./codingRun.js";
import type { TurnEngine } from "./types.js";

/** The baton handed to a coding agent: claims the turn, builds its context and starts the run (ADR 0041). */
export function createCodingTurn(t: TurnEngine): Pick<TurnEngine, "dispatchBatonToCodingAgent"> {
  const { db, defaultAutonomousTurnBudget, pinSelectionForTurn, resolveWorkspaceContext, adapterMap, runs } = t;
  const { runCodingTurn } = createCodingRun(t);
  async function dispatchBatonToCodingAgent(opts: Parameters<TurnEngine["dispatchBatonToCodingAgent"]>[0]): Promise<boolean> {
    const adapter = adapterMap.get(opts.agentId);
    if (!adapter || adapter.stub) {
      if (!opts.bypassBatonBudget) {
        t.pauseBaton(opts.thread.id, opts.fromSpeaker, "unknown_or_unavailable_target");
      }
      return false;
    }

    let reserved = runs.tryReserveThread(opts.thread.id);
    if (!reserved && opts.bypassBatonBudget) {
      await new Promise((r) => setTimeout(r, 60));
      reserved = runs.tryReserveThread(opts.thread.id);
    }
    if (!reserved) {
      if (!opts.bypassBatonBudget) {
        t.pauseBaton(opts.thread.id, opts.fromSpeaker, "thread_busy");
      }
      return false;
    }

    try {
      let baton: {
        turnsUsed: number;
        turnBudget: number;
        sessionAgent: string;
        userMessageId: string | null;
      };
      if (opts.bypassBatonBudget) {
        const existing = db.getThreadBaton(opts.thread.id);
        baton = existing ?? {
          turnsUsed: 0,
          turnBudget: defaultAutonomousTurnBudget,
          sessionAgent: opts.agentId,
          userMessageId: null
        };
      } else {
        const claimed = t.claimBatonTurn(opts, opts.agentId, "running", () => resolveWorkspaceContext(opts.thread.workspaceId).workspace.name);
        if (!claimed) return false;
        baton = claimed;
      }

      const { workspace, store } = resolveWorkspaceContext(opts.thread.workspaceId);
      const personas = await store.listPersonas();
      const target = await t.resolveExecutionTarget({
        workspace,
        thread: opts.thread,
        adapterIsStub: false,
        prompt: opts.note ?? opts.replyText
      });
      const priorMessages = target.activeThread ? db.listMessages(target.activeThread.id) : [];
      const streamRunId = randomUUID();
      const handoff = await t.prepareChatHandoff({
        thread: target.activeThread,
        adapter,
        cwd: target.cwd,
        messages: priorMessages,
        repoRoot: workspace.kind === "repo" ? workspace.path : undefined
      });
      const savedConversationId = handoff
        ? handoff.conversationId
        : target.activeThread?.agentSessions?.[adapter.id];
      const toolEvidence = createToolEvidenceCollector();
      const savedSelection = pinSelectionForTurn(target.activeThread, adapter.id);
      const priorThreadContext =
        !handoff?.payload && !savedConversationId && target.activeThread && !target.activeThread.compactedSummary
          ? buildPriorThreadContext(priorMessages)
          : undefined;
      const batonHint = opts.bypassBatonBudget
        ? undefined
        : buildBatonAugmentationHint({
            turnsUsed: baton.turnsUsed,
            turnBudget: baton.turnBudget,
            personas,
            grokAvailable: adapterMap.has("grok"),
            sessionAgent: baton.sessionAgent
          });
      const handoffPrompt =
        opts.promptOverride ??
        buildBatonHandoffPrompt({
          fromSpeaker: opts.fromSpeaker,
          turnsUsed: baton.turnsUsed,
          turnBudget: baton.turnBudget,
          note: opts.note,
          latestReply: opts.replyText
        });
      const { context, usedChars: contextChars } = await t.buildTurnContext({
        store,
        workspace,
        cwd: target.cwd,
        adapterIsStub: false,
        runId: streamRunId,
        resumedSession: Boolean(savedConversationId),
        compactedSummary: target.activeThread?.compactedSummary,
        priorThreadContext,
        handoffMarkdown: handoff?.payload?.editableBriefMarkdown,
        batonHint,
        stateThreadId: opts.thread.id,
        personaReplies: priorThreadContext ? undefined : personaRepliesSince(priorMessages, adapter.id)
      });
      const resumeFallbackContext = await t.buildResumeFallbackContext({
        adapter,
        savedConversationId,
        cwd: target.cwd,
        handoffMarkdown: handoff?.freshFallbackMarkdown,
        thread: target.activeThread,
        store,
        workspace,
        runId: streamRunId
      });

      opts.onStarting?.(streamRunId);
      runs.start(
        {
          id: streamRunId,
          threadId: opts.thread.id,
          workspaceId: workspace.id,
          agent: adapter.id,
          ...(baton.userMessageId ? { userMessageId: baton.userMessageId } : {})
        },
        (emitRaw, signal) => runCodingTurn({
          opts, adapter, target, workspace, store, streamRunId, handoff, savedSelection, toolEvidence, handoffPrompt,
          context, contextChars, savedConversationId, resumeFallbackContext
        }, emitRaw, signal)
      );
      return true;
    } finally {
      runs.releaseReservation(opts.thread.id);
    }
  }
  return { dispatchBatonToCodingAgent };
}
