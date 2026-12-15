import { buildRoleCards, findRoleCard } from "@luka-ai-hub/core";
import { formatSpeakerHandle, resolveBatonTransition, type ThreadBatonRecord } from "../../baton.js";
import type { ThreadRecord } from "../../db.js";
import { resolvePersonaEngine } from "../../personaTurn.js";
import { buildTurnCardRepairPrompt, isTurnCardRepairReply, originalReplyForRepair } from "../../turnCard.js";
import type { TurnEngine } from "./types.js";

/** Who speaks next: the baton's turn card read, repaired once, or handed back to Luka (ADR 0041). */
export function createBaton(t: TurnEngine): Pick<TurnEngine, "announceBudgetExhausted" | "claimBatonTurn" | "dispatchBatonIfNeeded" | "pauseBaton"> {
  const { db, defaultAutonomousTurnBudget, notifications, resolveWorkspaceContext, orchestrator } = t;
  /** Tells Luka the autonomous turn budget ran out. */
  function announceBudgetExhausted(
    thread: ThreadRecord,
    workspaceName: string,
    baton: ThreadBatonRecord
  ) {
    db.addMessage({
      threadId: thread.id,
      role: "system",
      agent: "hub",
      content: `Autonomous turn budget reached (${baton.turnsUsed}/${baton.turnBudget} turns). Handing back to Luka.`,
      metadata: {
        batonNotice: true,
        reason: "budget_exhausted",
        turnsUsed: baton.turnsUsed,
        turnBudget: baton.turnBudget
      }
    });
    void notifications.notifyNeedsYou({
      threadId: thread.id,
      threadTitle: thread.title,
      workspaceName,
      agentName: "Baton",
      questionCount: 1,
      firstQuestion: `Turn budget (${baton.turnsUsed}/${baton.turnBudget}) reached.`
    });
  }

  async function dispatchBatonIfNeeded(opts: Parameters<TurnEngine["dispatchBatonIfNeeded"]>[0]) {
    const thread = db.getThread(opts.threadId);
    if (!thread || thread.autoRunId) return;
    const { workspace, store } = resolveWorkspaceContext(thread.workspaceId);
    const [availableAgents, personas] = await Promise.all([
      orchestrator.getAvailableAgentIds(),
      store.listPersonas()
    ]);
    const currentState = db.getThreadBaton(thread.id, {
      turnBudget: defaultAutonomousTurnBudget
    });

    const threadMessages = db.listMessages(thread.id);
    const repairReply = isTurnCardRepairReply(threadMessages, opts.currentSpeaker);
    if (
      !opts.directive &&
      opts.invalidCard &&
      !opts.hasQuestionsForLuka &&
      currentState.enabled &&
      currentState.status !== "stopped"
    ) {
      const speakerLabel = formatSpeakerHandle(opts.currentSpeaker);
      const firstError = opts.invalidCard.errors[0] ?? "unreadable";
      if (repairReply) {
        db.upsertThreadBaton(thread.id, {
          status: "paused_luka",
          currentHolder: null,
          lastSpeaker: opts.currentSpeaker,
          lastNote: null,
          lastStopReason: "invalid_turn_card",
          pendingGrokRequestId: null
        });
        db.addMessage({
          threadId: thread.id,
          role: "system",
          agent: "hub",
          content: `Turn card from ${speakerLabel} is still unreadable after one repair (${firstError}). Handing back to Luka.`,
          metadata: {
            batonNotice: true,
            reason: "invalid_turn_card",
            speaker: opts.currentSpeaker,
            errors: opts.invalidCard.errors
          }
        });
        void notifications.notifyNeedsYou({
          threadId: thread.id,
          threadTitle: thread.title,
          workspaceName: workspace.name,
          agentName: speakerLabel,
          questionCount: 1,
          firstQuestion: `${speakerLabel}'s turn card is unreadable. Decide who goes next.`
        });
        return;
      }

      const card = findRoleCard(buildRoleCards(personas), opts.currentSpeaker);
      const repairPrompt = buildTurnCardRepairPrompt(opts.invalidCard.errors);
      db.addMessage({
        threadId: thread.id,
        role: "system",
        agent: "hub",
        content: `Turn card from ${speakerLabel} was unreadable (${firstError}). Asking ${speakerLabel} to fix it once.`,
        metadata: {
          batonNotice: true,
          turnCardRepair: true,
          reason: "turn_card_repair",
          speaker: opts.currentSpeaker,
          errors: opts.invalidCard.errors,
          originalReply: opts.replyText.slice(0, 20_000)
        }
      });
      const repairEngine = card
        ? resolvePersonaEngine({
            speaker: opts.currentSpeaker,
            threadPin: thread.personaEngine,
            availableAgents,
            health: t.buildAgentRouteHealth(workspace.id)
          })
        : null;
      if (repairEngine && repairEngine !== "grok") {
        await t.dispatchBatonToPersona({
          thread,
          personaId: opts.currentSpeaker,
          engine: repairEngine,
          fromSpeaker: "hub",
          replyText: opts.replyText,
          note: null,
          promptOverride: repairPrompt
        });
      } else if (repairEngine === "grok") {
        await t.dispatchBatonToGrok({
          thread,
          personaId: opts.currentSpeaker,
          fromSpeaker: "hub",
          replyText: opts.replyText,
          note: null,
          promptOverride: repairPrompt
        });
      } else if (
        (opts.currentSpeaker === "claude" || opts.currentSpeaker === "antigravity") &&
        availableAgents.includes(opts.currentSpeaker)
      ) {
        await t.dispatchBatonToCodingAgent({
          thread,
          agentId: opts.currentSpeaker,
          fromSpeaker: "hub",
          replyText: opts.replyText,
          note: null,
          promptOverride: repairPrompt
        });
      } else {
        db.upsertThreadBaton(thread.id, {
          status: "paused_luka",
          currentHolder: null,
          lastSpeaker: opts.currentSpeaker,
          lastStopReason: "invalid_turn_card"
        });
      }
      return;
    }

    // A card-only repair reply forwards the original reply text to the next speaker.
    const forwardedReply =
      repairReply && !opts.replyText.trim()
        ? (originalReplyForRepair(threadMessages, opts.currentSpeaker) ?? opts.replyText)
        : opts.replyText;
    const resolution = resolveBatonTransition({
      directive: opts.directive,
      currentSpeaker: opts.currentSpeaker,
      state: currentState,
      hasQuestionsForLuka: opts.hasQuestionsForLuka,
      knownPersonaIds: buildRoleCards(personas).map((card) => card.id),
      availableAgents,
      personaEngine: thread.personaEngine,
      agentHealth: t.buildAgentRouteHealth(workspace.id)
    });

    if (resolution.action === "handback") {
      const updated = db.upsertThreadBaton(thread.id, {
        status: resolution.status,
        currentHolder: null,
        lastSpeaker: opts.currentSpeaker,
        lastNote: resolution.note,
        lastStopReason: resolution.reason,
        pendingGrokRequestId: null
      });
      if (resolution.status === "budget_exhausted") {
        announceBudgetExhausted(thread, workspace.name, updated);
      } else if (opts.notifyOnHandback && resolution.status === "paused_luka") {
        if (opts.hasQuestionsForLuka) {
          void notifications.notifyNeedsYou({
            threadId: thread.id,
            threadTitle: thread.title,
            workspaceName: workspace.name,
            agentName: opts.currentSpeaker,
            questionCount: 1
          });
        } else if (opts.replyText.trim()) {
          void notifications.notifyRunDone({
            threadId: thread.id,
            threadTitle: thread.title,
            workspaceName: workspace.name,
            agentName: opts.currentSpeaker,
            text: opts.replyText
          });
        }
      }
      return;
    }

    if (resolution.target.agentId === "grok") {
      await t.dispatchBatonToGrok({
        thread,
        personaId: resolution.target.personaId,
        fromSpeaker: opts.currentSpeaker,
        replyText: forwardedReply,
        note: resolution.note
      });
    } else if (resolution.target.agentId === "persona") {
      await t.dispatchBatonToPersona({
        thread,
        personaId: resolution.target.personaId,
        engine: resolution.target.engine,
        fromSpeaker: opts.currentSpeaker,
        replyText: forwardedReply,
        note: resolution.note
      });
    } else {
      await t.dispatchBatonToCodingAgent({
        thread,
        agentId: resolution.target.agentId,
        fromSpeaker: opts.currentSpeaker,
        replyText: forwardedReply,
        note: resolution.note
      });
    }
  }
  /** Hands the thread back to Luka when the next speaker can't take it (ADR 0041). */
  function pauseBaton(threadId: string, lastSpeaker: string, lastStopReason: string) {
    db.upsertThreadBaton(threadId, { status: "paused_luka", currentHolder: null, lastSpeaker, lastStopReason });
  }

  /** Spends one turn of the baton's budget; null, and Luka told when it ran out, when the hop may not run. */
  const claimBatonTurn: TurnEngine["claimBatonTurn"] = (hop, nextHolder, status, workspaceName) => {
    const claimed = db.consumeThreadBatonTurn({
      threadId: hop.thread.id, nextHolder, status, lastSpeaker: hop.fromSpeaker, note: hop.note, defaultBudget: defaultAutonomousTurnBudget
    });
    if (claimed.allowed) return claimed.baton;
    if (claimed.baton.status === "budget_exhausted") announceBudgetExhausted(hop.thread, workspaceName(), claimed.baton);
    return null;
  };
  return { announceBudgetExhausted, claimBatonTurn, dispatchBatonIfNeeded, pauseBaton };
}
