import { randomUUID } from "node:crypto";
import type { LayeredContextStore} from "@luka-ai-hub/core";
import { sanitizeContextUsage, type UsageSignal } from "@luka-ai-hub/core";
import { replyOutputs } from "@luka-ai-hub/core/runOutputs";
import { extractHubBaton } from "../../baton.js";
import type { UsageStatus } from "../../db.js";
import { extractHubQuestions } from "../../distill.js";
import { isHandoffAgent } from "../../handoff/capture.js";
import { isUsageLimitCode, warmWindowSec } from "../../handoff/router.js";
import { extractFileRequest } from "../../handoff/sentFiles.js";
import { captureHandoffLedger, seamMessageMeta } from "../../handoff/service.js";
import { parseKickoffReply, toKickoffPlanMeta } from "../../projects.js";
import { extractResearchLandingBlocks } from "../../research/decisions.js";
import { classifyCacheBreak, threadCacheState } from "../../usage/cacheBreak.js";
import { interruptedWork } from "../../usage/quotaWall.js";
import type { TurnEngine } from "./types.js";

function classifyUsageStatus(opts: {
  pending?: boolean;
  error?: string;
  usage?: UsageSignal;
}): UsageStatus {
  if (opts.usage) return opts.usage.status;
  if (opts.pending) return "pending";
  if (opts.error) {
    return /429|rate.?limit|quota/i.test(opts.error) ? "rate_limited" : "error";
  }
  return "ok";
}

/** The end of every turn: the reply saved, sessions and usage recorded, Luka notified (ADR 0070 A8). */
export function createFinalize(t: TurnEngine): Pick<TurnEngine, "finalizeCompletedTurn"> {
  const { hubDir, db, notifications, adapterMap } = t;
  const finalizeCompletedTurn: TurnEngine["finalizeCompletedTurn"] = async (opts) => {
    const threadId = opts.thread?.id ?? null;
    const messageId = threadId ? randomUUID() : null;
    const extractedQuestions =
      !opts.errorMsg && !opts.pending && opts.rawText
        ? extractHubQuestions(opts.rawText)
        : { cleanedText: opts.rawText, questions: [] };
    const extractedBaton =
      !opts.errorMsg && !opts.pending && extractedQuestions.cleanedText
        ? extractHubBaton(extractedQuestions.cleanedText)
        : { cleanedText: extractedQuestions.cleanedText, baton: null, invalidCard: null };
    const extractedLanding =
      !opts.errorMsg && !opts.pending && extractedBaton.cleanedText
        ? extractResearchLandingBlocks(extractedBaton.cleanedText)
        : { cleanedText: extractedBaton.cleanedText, readmeMarkdown: null, ledgerRowsMarkdown: null };
    // An engine asks to read files sent earlier in this thread (ADR 0064 decision 15).
    const extractedFiles =
      t.deps.attachmentsEnabled && threadId && !opts.errorMsg && !opts.pending && !opts.cancelled &&
      extractedLanding.cleanedText?.includes("```hub-files")
        ? extractFileRequest(extractedLanding.cleanedText, db.listMessages(threadId), (ids) => db.handoffs.sentFileStates(threadId, ids))
        : { cleanedText: extractedLanding.cleanedText };
    const cleanedText = extractedFiles.cleanedText;
    const fileRequest = extractedFiles.request;
    const questions = opts.cancelled ? [] : extractedQuestions.questions;
    const baton = opts.cancelled ? null : extractedBaton.baton;
    const invalidCard = opts.cancelled ? null : extractedBaton.invalidCard;
    const kickoffParsed =
      !opts.errorMsg &&
      !opts.cancelled &&
      !opts.pending &&
      cleanedText &&
      opts.workspace.kind === "repo" &&
      opts.thread?.title.startsWith("Kickoff:")
        ? parseKickoffReply(cleanedText, questions)
        : null;
    let kickoffPlan = kickoffParsed ? toKickoffPlanMeta(kickoffParsed) : null;

    const indexed = opts.adapterIsStub
      ? { records: [], found: 0 }
      : await t.runFiles.index({
          runId: opts.runId,
          workspaceId: opts.workspace.id,
          threadId,
          messageId,
          agent: opts.agentId
        });
    const files = replyOutputs(opts.runId, indexed.records, indexed.found, baton?.artifacts);
    const hasFiles = indexed.records.length > 0;

    const safeContextUsage = opts.contextUsage
      ? (sanitizeContextUsage(opts.contextUsage, opts.agentId, opts.contextUsage.model ?? opts.model) ?? undefined)
      : undefined;

    const personaFields = opts.personaMeta
      ? {
          personaId: opts.personaMeta.id,
          personaHandle: opts.personaMeta.handle,
          personaRole: opts.personaMeta.role,
          ...(opts.personaEngine ? { personaEngine: opts.personaEngine } : {})
        }
      : {};

    let savedMessageId: string | null = null;
    // A card-only reply (e.g. a turn-card repair, ADR 0041) is still saved so its chip shows.
    const hitLimit = Boolean(opts.errorMsg) && isUsageLimitCode(opts.usageSignal.code) && !opts.personaEngine;
    const stoppedWork = hitLimit ? interruptedWork(opts.toolEvidence, opts.changedFiles) : null;
    if (threadId && (cleanedText || opts.errorMsg || opts.cancelled || baton || hasFiles)) {
      const errorContent =
        opts.errorMsg === "Aborted" && cleanedText.trim()
          ? `${cleanedText}\n\n_(Stopped)_`
          : `Error: ${opts.errorMsg}`;
      const saved = db.addMessage({
        id: messageId ?? undefined,
        threadId,
        role: "assistant",
        agent: opts.agentId,
        content: opts.errorMsg ? errorContent : cleanedText,
        metadata: opts.errorMsg
          ? {
              error: opts.errorMsg,
              ...(hasFiles ? files : {}),
              ...(opts.errorMsg === "Aborted" && cleanedText.trim()
                ? { partialText: cleanedText }
                : {}),
              ...(opts.activity && opts.activity.length > 0 ? { activity: opts.activity } : {}),
              ...(opts.ci ? { ci: opts.ci } : {}),
              ...(opts.personaEngine ? personaFields : {}),
              // ADR 0048 C1: the run footer's "Worked for" survives a reload.
              ...(opts.durationMs > 0 ? { durationMs: opts.durationMs } : {}),
              ...seamMessageMeta(opts.handoffSeam, opts.handoffFellBack),
              // What a turn had done when a usage limit stopped it, for the request that carries on.
              ...(stoppedWork ? { interruptedWork: stoppedWork } : {}),
              usage: opts.usageSignal
            }
          : {
              ...(opts.pending
                ? {
                    pending: true,
                    resultPath: opts.resultPath,
                    grokRequestId: opts.grokRequestId,
                    packedPrompt: opts.packedPrompt,
                    ...(opts.requestPath ? { requestPath: opts.requestPath } : {}),
                    ...(opts.transcriptMode ? { transcriptMode: opts.transcriptMode } : {})
                  }
                : {}),
              ...(opts.cancelled ? { cancelled: true } : {}),
              ...(baton ? { baton } : {}),
              ...(invalidCard ? { turnCardInvalid: invalidCard } : {}),
              ...personaFields,
              ...(opts.changedFiles ? { changedFiles: opts.changedFiles } : {}),
              ...(opts.review ? { review: opts.review } : {}),
              ...(opts.worktreePath
                ? {
                    worktreePath: opts.worktreePath,
                    worktreeBranch: opts.worktreeBranch
                  }
                : {}),
              ...(hasFiles ? files : {}),
              ...(questions.length > 0 ? { questions } : {}),
              ...(fileRequest ? { fileRequest } : {}),
              ...(opts.activity && opts.activity.length > 0 ? { activity: opts.activity } : {}),
              ...(opts.ci ? { ci: opts.ci } : {}),
              ...(opts.todos && opts.todos.length > 0 ? { todos: opts.todos } : {}),
              ...(opts.runSummary ? { runSummary: opts.runSummary } : {}),
              ...(kickoffPlan ? { kickoffPlan } : {}),
              ...(safeContextUsage ? { contextUsage: safeContextUsage } : {}),
              ...(opts.model ? { model: opts.model } : {}),
              ...(opts.effort ? { effort: opts.effort } : {}),
              ...(opts.durationMs > 0 && !opts.pending ? { durationMs: opts.durationMs } : {}),
              ...seamMessageMeta(opts.handoffSeam, opts.handoffFellBack),
              ...(opts.extraMessageMetadata ?? {}),
              usage: opts.usageSignal
            }
      });
      savedMessageId = saved.id;
    }

    // A `hub-research` block from Claude Code or Antigravity starts a Deep Research run (ADR 0044).
    if (
      t.researchService &&
      opts.thread &&
      savedMessageId &&
      !opts.errorMsg &&
      !opts.pending &&
      !opts.cancelled &&
      !opts.personaEngine &&
      (opts.agentId === "claude" || opts.agentId === "antigravity") &&
      cleanedText.includes("hub-research")
    ) {
      const replyThread = opts.thread;
      const replyMessageId = savedMessageId;
      const replyAgent: "claude" | "antigravity" = opts.agentId;
      // After the turn has finished, so a repair turn can take the thread.
      setTimeout(() => {
        void t.onResearchReply(replyThread, replyMessageId, replyAgent, cleanedText).catch((err: unknown) => {
          console.warn("[research] reply handling failed:", err instanceof Error ? err.message : err);
        });
      }, 0);
    }

    const currentThread = threadId ? db.getThread(threadId) : null;
    if (currentThread && !opts.adapterIsStub && !opts.personaEngine) {
      if (
        opts.errorMsg &&
        opts.usedSavedSessionId &&
        /no conversation found|conversation\b.*\bnot found|session.*not found|invalid session|unknown conversation|could not find session/i.test(
          opts.errorMsg
        )
      ) {
        const nextSessions = { ...currentThread.agentSessions };
        delete nextSessions[opts.agentId];
        const nextAgentContextUsage = { ...currentThread.agentContextUsage };
        delete nextAgentContextUsage[opts.agentId];
        const clearLegacy = currentThread.contextUsage?.agent === opts.agentId;
        db.handoffs.clearCursors(currentThread.id, opts.agentId);
        db.updateThread(currentThread.id, {
          agentSessions: nextSessions,
          agentContextUsage: nextAgentContextUsage,
          ...(clearLegacy ? { contextUsage: null } : {})
        });
      } else if (hitLimit && opts.sessionConversationId && currentThread.agentSessions?.[opts.agentId] !== opts.sessionConversationId) {
        // The session holds what the stopped turn did, so the same engine can pick it up after the reset.
        db.updateThread(currentThread.id, {
          agentSessions: { ...currentThread.agentSessions, [opts.agentId]: opts.sessionConversationId }
        });
      } else if (!opts.errorMsg && !opts.cancelled && (opts.sessionConversationId || safeContextUsage || currentThread.compactedSummary)) {
        const nextSessions = opts.sessionConversationId
          ? { ...currentThread.agentSessions, [opts.agentId]: opts.sessionConversationId }
          : currentThread.agentSessions;
        const nextContextUsage = safeContextUsage
          ? {
              usedTokens: safeContextUsage.usedTokens,
              contextWindow: safeContextUsage.contextWindow ?? null,
              outputTokens: safeContextUsage.outputTokens ?? null,
              cacheReadTokens: safeContextUsage.cacheReadTokens ?? null,
              cacheCreationTokens: safeContextUsage.cacheCreationTokens ?? null,
              model: safeContextUsage.model ?? opts.model ?? null,
              agent: opts.agentId,
              updatedAt: new Date().toISOString()
            }
          : currentThread.contextUsage;
        const nextAgentContextUsage = safeContextUsage && nextContextUsage
          ? { ...currentThread.agentContextUsage, [opts.agentId]: nextContextUsage }
          : currentThread.agentContextUsage;
        db.updateThread(currentThread.id, {
          agentSessions: nextSessions,
          contextUsage: nextContextUsage,
          agentContextUsage: nextAgentContextUsage,
          ...(currentThread.compactedSummary ? { compactedSummary: null } : {})
        });
      }
    }

    if (currentThread && isHandoffAgent(opts.agentId) && !opts.pending && !opts.personaEngine) {
      try {
        const priorCursor = db.handoffs.cursor(currentThread.id, opts.agentId);
        await captureHandoffLedger({
          db, hubDir, thread: currentThread, cwd: opts.cwd,
          repoRoot: opts.workspace.kind === "repo" ? opts.workspace.path : undefined,
          turn: {
            agent: opts.agentId, events: opts.toolEvidence ?? [],
            baseHead: opts.baseHead, error: opts.errorMsg ?? opts.handoffErrorTrace, cancelled: opts.cancelled,
            sessionId: opts.sessionConversationId,
            compacted: opts.sessionCompacted || Boolean(priorCursor?.cliSessionId === opts.sessionConversationId && priorCursor?.sessionCompacted),
            contextTokens: safeContextUsage?.usedTokens,
            messageId: savedMessageId,
            onUsageCredits: t.claudeOnUsageCredits()
          }
        });
      } catch (err) {
        db.handoffs.clearCursors(currentThread.id, opts.agentId);
        console.warn("Could not capture handoff evidence", err instanceof Error ? err.message : err);
      }
    }

    const usageStatus = classifyUsageStatus({
      pending: opts.pending,
      error: opts.errorMsg,
      usage: opts.usageSignal
    });
    // Warm or cold: did this turn's first request find the conversation in the engine's cache?
    const ownTurn = isHandoffAgent(opts.agentId) && !opts.personaEngine && !opts.adapterIsStub;
    const resumed = Boolean(opts.usedSavedSessionId && opts.sessionConversationId === opts.usedSavedSessionId);
    const previousCache = ownTurn && threadId && resumed ? db.previousTurnCache(threadId, opts.agentId) : null;
    const windowSec = isHandoffAgent(opts.agentId) ? warmWindowSec(opts.agentId, t.claudeOnUsageCredits()) : 0;
    const cacheBreak = ownTurn ? classifyCacheBreak({ resumed, requests: opts.requests, previous: previousCache, windowSec }) : null;
    if (ownTurn && threadId && !opts.pending) {
      const cache = threadCacheState({ resumed, requests: opts.requests, windowSec, cacheBreak });
      // A turn that failed before its first request leaves the last reading alone.
      if (cache || (!opts.errorMsg && !opts.cancelled)) db.setThreadCache(threadId, opts.agentId, cache ?? null);
    }
    db.recordUsage({
      threadId,
      workspaceId: opts.workspace.id,
      agent: opts.agentId,
      status: usageStatus,
      signalCode: opts.usageSignal.code,
      cooldownUntil: opts.usageSignal.cooldownUntil ?? null,
      hint: opts.usageSignal.hint ?? null,
      suggestedHandoffTo: opts.usageSignal.suggestedHandoffTo ?? null,
      inputTokens: opts.usageSignal.inputTokens ?? null,
      outputTokens: opts.usageSignal.outputTokens ?? null,
      contextChars: opts.contextChars,
      outputChars: cleanedText.length,
      durationMs: opts.durationMs,
      detail: opts.errorMsg ?? null,
      kind: opts.personaEngine ? "persona" : "thread",
      model: opts.model ?? null,
      ...(opts.requests ? { requests: opts.requests } : {}),
      ...(ownTurn ? { resumed, cacheBreak } : {}),
      firstIdleMs: previousCache && opts.requests?.first ? opts.requests.first.startedAt - previousCache.lastRequestAt : null
    });

    if (!opts.cancelled && !opts.pending && !currentThread?.autoRunId && threadId) {
      const agentLabel = opts.personaEngine && opts.personaMeta
        ? opts.personaMeta.handle
        : (adapterMap.get(opts.agentId)?.displayName ?? opts.agentId);
      const threadTitle = currentThread?.title ?? opts.thread?.title;
      if (usageStatus === "rate_limited") {
        void notifications.notifyQuotaWall({
          threadId,
          threadTitle,
          workspaceName: opts.workspace.name,
          agentName: agentLabel,
          hint: opts.usageSignal.hint ?? opts.errorMsg,
          suggestedHandoffTo: opts.usageSignal.suggestedHandoffTo
        });
      } else if (opts.errorMsg) {
        void notifications.notifyRunError({
          threadId,
          threadTitle,
          workspaceName: opts.workspace.name,
          agentName: agentLabel,
          error: opts.errorMsg
        });
      } else if (questions.length > 0 || kickoffPlan) {
        void notifications.notifyNeedsYou({
          threadId,
          threadTitle,
          workspaceName: opts.workspace.name,
          agentName: agentLabel,
          questionCount: Math.max(1, questions.length),
          firstQuestion: questions[0]?.question,
          wait: questions.length > 0 ? "question" : "plan"
        });
      } else if (cleanedText && !opts.suppressDoneNotification) {
        void notifications.notifyRunDone({
          threadId,
          threadTitle,
          workspaceName: opts.workspace.name,
          agentName: agentLabel,
          text: cleanedText
        });
      }
    }

    if (!opts.errorMsg && !opts.cancelled && cleanedText) {
      await storeRecordTurnSafe(opts.store, {
        timestamp: new Date().toISOString(),
        agent: opts.personaMeta ? opts.personaMeta.id : opts.agentId,
        prompt: opts.promptText,
        output: cleanedText
      });
      if (!opts.pending) {
        const savedTo = await t.syncKickoffStateFromReply({
          workspace: opts.workspace,
          store: opts.store,
          thread: opts.thread,
          cleanedText,
          questions,
          precomputedPlan: kickoffParsed
        });
        // The card names where the plan went only once it is there (ADR 0075 F34).
        if (savedTo && kickoffPlan && savedMessageId) {
          kickoffPlan = { ...kickoffPlan, savedTo };
          db.updateMessageMetadata(savedMessageId, { kickoffPlan });
        }
      }
    }

    // The turn is over and its files are written. The project's check runs off this path (ADR 0081).
    if (threadId && opts.worktreePath && !opts.cancelled && !opts.adapterIsStub) {
      // A turn that only read, like a review by another engine, did not write this code.
      const wrote = opts.changedFiles?.length || opts.errorMsg ? opts.personaEngine ?? opts.agentId : null;
      t.proof.afterTurn(threadId, opts.errorMsg ? "turn-error" : "turn", wrote);
    }
    return {
      messageId: savedMessageId,
      cleanedText,
      questions,
      baton,
      invalidCard,
      files,
      kickoffPlan,
      readmeMarkdown: extractedLanding.readmeMarkdown,
      ledgerRowsMarkdown: extractedLanding.ledgerRowsMarkdown
    };
  };

  async function storeRecordTurnSafe(
    store: LayeredContextStore,
    turn: { timestamp: string; agent: string; prompt: string; output: string }
  ) {
    await store.recordTurn(turn);
  }
  return { finalizeCompletedTurn };
}
