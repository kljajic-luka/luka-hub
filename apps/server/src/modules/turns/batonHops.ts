import { type AgentResponse, buildRoleCards, classifyUsageSignal, findRoleCard, type GrokBotAdapter } from "@luka-ai-hub/core";
import { buildBatonHandoffPrompt } from "../../baton.js";
import { buildInteractiveQuestionsHint } from "../../distill.js";
import { resolvePersonaMeta } from "../runs/index.js";
import type { TurnEngine } from "./types.js";

/** The baton handed to a persona on a local engine, or to a Grok persona through the drop. */
export function createBatonHops(t: TurnEngine): Pick<TurnEngine, "dispatchBatonToPersona" | "dispatchBatonToGrok"> {
  const { deps, db, notifications, resolveWorkspaceContext, adapterMap, runs } = t;
  async function dispatchBatonToPersona(opts: Parameters<TurnEngine["dispatchBatonToPersona"]>[0]) {
    const { workspace, store } = resolveWorkspaceContext(opts.thread.workspaceId);
    const cards = buildRoleCards(await store.listPersonas());
    const card = findRoleCard(cards, opts.personaId);
    if (!card) {
      t.pauseBaton(opts.thread.id, opts.fromSpeaker, "unknown_or_unavailable_target");
      return;
    }
    if (!runs.tryReserveThread(opts.thread.id)) {
      t.pauseBaton(opts.thread.id, opts.fromSpeaker, "thread_busy");
      return;
    }
    try {
      const baton = t.claimBatonTurn(opts, card.id, "running", () => workspace.name);
      if (!baton) return;
      const target = await t.resolveExecutionTarget({
        workspace,
        thread: opts.thread,
        adapterIsStub: false,
        forceReadOnly: true
      });
      await t.startPersonaRun({
        workspace,
        store,
        thread: opts.thread,
        card,
        cards,
        engine: opts.engine,
        prompt:
          opts.promptOverride ??
          buildBatonHandoffPrompt({
            fromSpeaker: opts.fromSpeaker,
            turnsUsed: baton.turnsUsed,
            turnBudget: baton.turnBudget,
            note: opts.note,
            latestReply: opts.replyText
          }),
        cwd: target.cwd,
        priorMessages: db.listMessages(opts.thread.id),
        baton,
        reason: `Autonomous baton from ${opts.fromSpeaker}`,
        viaBaton: true
      });
    } finally {
      runs.releaseReservation(opts.thread.id);
    }
  }

  async function dispatchBatonToGrok(opts: Parameters<TurnEngine["dispatchBatonToGrok"]>[0]) {
    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    if (!grok) return;
    const { workspace, store } = resolveWorkspaceContext(opts.thread.workspaceId);
    const personas = await store.listPersonas();
    const personaMeta = resolvePersonaMeta(opts.personaId, personas);
    if (!personaMeta) {
      t.pauseBaton(opts.thread.id, opts.fromSpeaker, "unknown_or_unavailable_target");
      return;
    }

    const baton = t.claimBatonTurn(opts, personaMeta.id, "waiting_grok", () => workspace.name);
    if (!baton) return;
    const allMessages = db.listMessages(opts.thread.id);
    const grokThread = t.grokThreadFields(opts.thread.id, allMessages);
    const bundleResult = await t.buildBundleForAgent(store, "grok");
    const packedContext = [bundleResult.bundle, buildInteractiveQuestionsHint()]
      .filter(Boolean)
      .join("\n\n");
    const handoffPrompt =
      opts.promptOverride ??
      buildBatonHandoffPrompt({
        fromSpeaker: opts.fromSpeaker,
        turnsUsed: baton.turnsUsed,
        turnBudget: baton.turnBudget,
        note: opts.note,
        latestReply: opts.replyText
      });

    const rawResponse = await grok
      .send({
        prompt: handoffPrompt,
        context: packedContext,
        ...grokThread,
        baton: {
          turnsUsed: baton.turnsUsed,
          turnBudget: baton.turnBudget,
          turnsLeft: Math.max(0, baton.turnBudget - baton.turnsUsed),
          sessionAgent: baton.sessionAgent,
          ...(opts.note ? { handoffNote: opts.note } : {})
        },
        persona: personaMeta,
        workspaceName: workspace.name,
        threadId: opts.thread.id
      })
      .catch((error: unknown): AgentResponse => ({
        agent: "grok",
        text: "",
        error: error instanceof Error ? error.message : String(error)
      }));

    if (rawResponse.error) {
      db.upsertThreadBaton(opts.thread.id, {
        status: "error",
        currentHolder: null,
        lastStopReason: rawResponse.error
      });
      db.addMessage({
        threadId: opts.thread.id,
        role: "assistant",
        agent: "grok",
        content: `Error: ${rawResponse.error}`,
        metadata: {
          error: rawResponse.error,
          batonHop: true,
          personaId: personaMeta.id,
          personaHandle: personaMeta.handle,
          personaRole: personaMeta.role,
          usage: rawResponse.usage ?? classifyUsageSignal({ agentId: "grok", error: rawResponse.error })
        }
      });
      void notifications.notifyRunError({
        threadId: opts.thread.id,
        threadTitle: opts.thread.title,
        workspaceName: workspace.name,
        agentName: personaMeta.handle,
        error: rawResponse.error
      });
      return;
    }

    if (rawResponse.conversationId && rawResponse.resultPath) {
      db.createGrokRequest({
        id: rawResponse.conversationId,
        workspaceId: workspace.id,
        threadId: opts.thread.id,
        userMessageId: baton.userMessageId,
        personaId: personaMeta.id,
        personaHandle: personaMeta.handle,
        personaRole: personaMeta.role,
        prompt: handoffPrompt,
        packedPrompt: rawResponse.packedPrompt ?? handoffPrompt,
        resultPath: rawResponse.resultPath,
        requestPath: rawResponse.requestPath ?? null,
        transcriptMode: rawResponse.transcriptMode ?? null,
        webhookTriggered: rawResponse.webhookTriggered
      });
      db.upsertThreadBaton(opts.thread.id, {
        pendingGrokRequestId: rawResponse.conversationId
      });
    }

    db.addMessage({
      threadId: opts.thread.id,
      role: "assistant",
      agent: "grok",
      content: rawResponse.text,
      metadata: {
        pending: true,
        batonHop: true,
        resultPath: rawResponse.resultPath,
        grokRequestId: rawResponse.conversationId,
        packedPrompt: rawResponse.packedPrompt,
        ...(rawResponse.requestPath ? { requestPath: rawResponse.requestPath } : {}),
        ...(rawResponse.transcriptMode ? { transcriptMode: rawResponse.transcriptMode } : {}),
        personaId: personaMeta.id,
        personaHandle: personaMeta.handle,
        personaRole: personaMeta.role,
        usage: rawResponse.usage ?? classifyUsageSignal({ agentId: "grok", pending: true })
      }
    });
  }
  return { dispatchBatonToPersona, dispatchBatonToGrok };
}
