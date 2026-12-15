import {
  type AgentResponse,
  buildUserPromptWithAttachments,
  classifyUsageSignal,
  type FileChangeSummary,
  formatGrokPackedPrompt,
  type GrokBatonContext,
  type HandoffIntentMode,
  inferContextWindow,
  isTurnProvenance,
  sanitizeContextUsage
} from "@luka-ai-hub/core";
import { randomUUID } from "node:crypto";
import { isAccountAgent } from "../../accounts.js";
import { assertHeavySendApproved } from "../../attachments/send.js";
import { buildBatonAugmentationHint, extractHubBaton } from "../../baton.js";
import { buildPriorThreadContext } from "../../compact.js";
import type { EditingTurn } from "../../editingTurns.js";
import { createToolEvidenceCollector, isHandoffAgent } from "../../handoff/capture.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";
import { personaModelPick, personaRepliesSince } from "../../personaTurn.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";
import { resolvePersonaMeta } from "./agentRouting.js";

/** `POST /api/chat`: one turn, answered when it ends. */
export function registerChatRoute(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const {
    adapterMap, buildResumeFallbackContext, buildTurnContext, checkClaude, db, defaultAutonomousTurnBudget,
    dispatchBatonIfNeeded, dropResetWaits, earlierSendResponse, editing, finalizeCompletedTurn,
    findEarlierSend, getGrokDropPoller, grokThreadFields, pinSelectionForTurn, prepareChatHandoff,
    prepareTurnFiles, readHandoffIntent, readHandoffOverride, readPictureSecretApprovals, readSendAttachments,
    readSendPrompt, refuseAutoRunThread, refuseFilesForAgent, refuseTakenDraft, resolveExecutionTarget,
    resolvePictureDeliveryPolicy, resolveTurnAgentRoute, resolveTurnExecutionMode, resolveWorkspaceContext,
    runs, saveUserTurn, selectionForTurn, shouldInjectBatonHint, startPersonaChatTurn, threadNamer,
    turnAttachmentFields, writerLabel
  } = ctx;
  app.post("/api/chat", async (c) => {
    const body = await readJsonBody<{
      agent?: string;
      persona?: string;
      prompt?: string;
      conversationId?: string;
      includeContext?: boolean;
      threadId?: string;
      workspaceId?: string;
      mode?: string;
      handoffIntent?: HandoffIntentMode;
      handoffOverrideMarkdown?: string;
      explicitTarget?: boolean;
      provenance?: string;
      clientSendId?: string;
      observedQuestionId?: string | null;
      attachments?: unknown;
      draftRevision?: unknown;
      preThreadKey?: unknown;
      heavySendApproval?: unknown;
      pictureSecretApprovals?: unknown;
    }>(c);
    const attachmentInputs = readSendAttachments(body.attachments);
    const heavySendApproval = readOptionalString(body.heavySendApproval, "heavySendApproval") ?? null;
    const secretApprovals = readPictureSecretApprovals(body.pictureSecretApprovals);
    const promptText = readSendPrompt(body.prompt, attachmentInputs.length);
    const chatProvenance = isTurnProvenance(body.provenance) ? body.provenance : null;

    const handoffIntent = readHandoffIntent(body.handoffIntent);
    const handoffOverride = readHandoffOverride(body.handoffOverrideMarkdown);

    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    refuseAutoRunThread(thread?.id, "a new turn");
    const earlierSend = findEarlierSend(thread, body.clientSendId, promptText, attachmentInputs);
    if (earlierSend) return c.json(earlierSendResponse(earlierSend));
    if (attachmentInputs.length > 0) refuseTakenDraft(thread, body);
    if (thread && !runs.tryReserveThread(thread.id)) {
      throw new HttpError(409, "This thread already has an active run in progress. Wait for it to finish or stop it first.");
    }
    const chatRunId = randomUUID();
    let postChatBaton: (() => void) | undefined;
    let editingTurn: EditingTurn | null = null;
    try {
      const resolvedWorkspaceId = body.workspaceId ?? thread?.workspaceId;
      const { workspace, store } = resolveWorkspaceContext(resolvedWorkspaceId);

      const resolved = await resolveTurnAgentRoute({
        workspace,
        store,
        thread,
        promptText,
        agent: body.agent,
        persona: body.persona,
        skipMentions: Boolean(handoffIntent || handoffOverride !== undefined || body.explicitTarget)
      });
      const personaEngine = resolved.personaTarget?.engine;
      const localPersonaEngine = personaEngine && personaEngine !== "grok" ? personaEngine : null;
      const previewAdapter = isAccountAgent(resolved.engine) ? adapterMap.get(resolved.engine) : undefined;
      const picturePolicy = attachmentInputs.length > 0
        ? await resolvePictureDeliveryPolicy({
            engine: resolved.engine,
            executionMode: resolveTurnExecutionMode({
              workspace,
              thread,
              requestedMode: body.mode,
              adapterIsStub: Boolean(previewAdapter?.stub),
              forceReadOnly: Boolean(localPersonaEngine) || handoffIntent === "critique"
            }),
            thread,
            modelOverride: localPersonaEngine
              ? personaModelPick(localPersonaEngine).model ??
                selectionForTurn(thread, localPersonaEngine)?.model
              : undefined,
            secretApprovals
          })
        : undefined;
      const files = await prepareTurnFiles(thread, workspace, attachmentInputs, { picturePolicy });
      const { personaTarget, personas } = resolved;
      if (personaTarget && personaTarget.engine !== "grok") {
        await checkClaude(personaTarget.engine);
        if (files) {
          assertHeavySendApproved({
            engine: personaTarget.engine,
            items: attachmentInputs,
            envelope: files.envelope,
            approvalKey: heavySendApproval
          });
        }
        const turn = await startPersonaChatTurn({
          workspace,
          store,
          thread,
          card: personaTarget.card,
          cards: personaTarget.cards,
          engine: personaTarget.engine,
          clientSendId: body.clientSendId,
          observedQuestionId: body.observedQuestionId,
          prompt: promptText,
          files, runId: chatRunId, origin: { ...body, queueItemId: undefined }
        });
        if (turn.duplicate) return c.json(earlierSendResponse(turn.duplicate));
        const result = await turn.done;
        const route = turn.route;
        return c.json(
          {
            route,
            response: {
              agent: personaTarget.engine,
              text: result.text,
              persona: turn.personaMeta,
              ...(result.error ? { error: result.error } : {}),
              ...(result.questions.length > 0 ? { questions: result.questions } : {})
            }
          },
          result.error ? 502 : 200
        );
      }

      const route = resolved.route!;
      const explicitPersona = resolved.explicitPersona;
      await checkClaude(route.agentId);
      const adapter = adapterMap.get(route.agentId);
      if (!adapter) {
        throw new HttpError(404, `Unknown agent: ${route.agentId}`);
      }

      refuseFilesForAgent(adapter.id, files);
      if (files) {
        assertHeavySendApproved({
          engine: adapter.id,
          items: attachmentInputs,
          envelope: files.envelope,
          approvalKey: heavySendApproval
        });
      }
      const personaMeta =
        adapter.id === "grok"
          ? resolvePersonaMeta(route.personaId ?? explicitPersona ?? "grok-pm", personas)
          : undefined;

      const target = await resolveExecutionTarget({
        workspace,
        thread,
        requestedMode: body.mode,
        adapterIsStub: adapter.stub,
        prompt: promptText,
        forceReadOnly: handoffIntent === "critique"
      });

      const priorMessages = target.activeThread ? db.listMessages(target.activeThread.id) : [];

      const isGrokTurn = adapter.id === "grok";
      const batonEngaged = Boolean(
        target.activeThread &&
          (isGrokTurn || shouldInjectBatonHint(target.activeThread.id, priorMessages, promptText))
      );

      const handoff = await prepareChatHandoff({
        thread: target.activeThread, adapter, cwd: target.cwd, messages: priorMessages,
        repoRoot: workspace.kind === "repo" ? workspace.path : undefined,
        conversationId: body.conversationId, intent: handoffIntent, override: handoffOverride
      });
      const savedConversationId = handoff ? handoff.conversationId : !adapter.stub
        ? (body.conversationId ?? target.activeThread?.agentSessions?.[adapter.id])
        : body.conversationId;
      const toolEvidence = createToolEvidenceCollector();
      const savedSelection = pinSelectionForTurn(target.activeThread, adapter.id);
      const priorThreadContext =
        !handoff?.payload &&
        target.activeThread &&
        !target.activeThread.compactedSummary &&
        ((adapter.id === "grok" && !getGrokDropPoller()) || (!adapter.stub && !savedConversationId))
          ? buildPriorThreadContext(priorMessages)
          : undefined;
      const saved = target.activeThread
        ? saveUserTurn({
            message: { threadId: target.activeThread.id, content: promptText, provenance: chatProvenance },
            workspaceId: workspace.id, runId: chatRunId, files, turn: { ...body, queueItemId: undefined }
          })
        : null;
      if (saved?.duplicate) return c.json(earlierSendResponse(saved.duplicate));
      dropResetWaits(target.activeThread?.id);
      const userMessage = saved?.message ?? null;
      if (target.activeThread && promptText) {
        void threadNamer.schedule(target.activeThread.id);
      }

      const initialBaton = target.activeThread
        ? db.resetThreadBatonForUserMessage({
            threadId: target.activeThread.id,
            userMessageId: userMessage?.id ?? null,
            defaultBudget: defaultAutonomousTurnBudget,
            sessionAgent:
              adapter.id === "claude" || adapter.id === "antigravity" ? adapter.id : undefined,
            turnsUsed: batonEngaged ? 1 : 0,
            status: isGrokTurn ? "waiting_grok" : batonEngaged ? "running" : "idle",
            currentHolder: isGrokTurn
              ? (personaMeta?.id ?? "grok-pm")
              : batonEngaged
                ? adapter.id
                : null
          })
        : null;

      const batonHint =
        !adapter.stub && batonEngaged && initialBaton
          ? buildBatonAugmentationHint({
              turnsUsed: initialBaton.turnsUsed,
              turnBudget: initialBaton.turnBudget,
              personas,
              grokAvailable: adapterMap.has("grok"),
              sessionAgent: initialBaton.sessionAgent
            })
          : undefined;

      const { context, usedChars: contextChars } = await buildTurnContext({
        store,
        workspace,
        cwd: target.cwd,
        includeContext: handoff?.payload?.intent === "critique" ? false : body.includeContext,
        adapterIsStub: adapter.stub,
        agentId: adapter.id,
        runId: chatRunId,
        turnProvenance: chatProvenance,
        resumedSession: Boolean(!adapter.stub && savedConversationId),
        compactedSummary: target.activeThread?.compactedSummary,
        priorThreadContext,
        handoffMarkdown: handoff?.payload?.editableBriefMarkdown,
        batonHint,
        stateThreadId: isGrokTurn ? undefined : target.activeThread?.id,
        brainstormThreadId: target.activeThread?.id,
        personaReplies:
          isHandoffAgent(adapter.id) && !priorThreadContext
            ? personaRepliesSince(priorMessages, adapter.id)
            : undefined
      });
      const resumeFallbackContext = await buildResumeFallbackContext({
        adapter,
        savedConversationId,
        cwd: target.cwd,
        handoffMarkdown: handoff?.freshFallbackMarkdown,
        thread: target.activeThread,
        store,
        workspace,
        includeContext: body.includeContext,
        runId: chatRunId
      });

      const grokThread =
        isGrokTurn && target.activeThread
          ? grokThreadFields(target.activeThread.id, getGrokDropPoller() ? priorMessages : [])
          : undefined;
      const grokBatonContext: GrokBatonContext | undefined =
        isGrokTurn && initialBaton
          ? {
              turnsUsed: initialBaton.turnsUsed,
              turnBudget: initialBaton.turnBudget,
              turnsLeft: Math.max(0, initialBaton.turnBudget - initialBaton.turnsUsed),
              sessionAgent: initialBaton.sessionAgent
            }
          : undefined;

      editingTurn = await editing.start({
        workspace, thread: target.activeThread, executionMode: target.executionMode, cwd: target.cwd,
        runId: chatRunId, label: writerLabel(adapter.id, target.activeThread)
      });
      const startedAt = Date.now();
      const rawResponse = await adapter.send({
        ...savedSelection,
        prompt: buildUserPromptWithAttachments(promptText, files?.envelope),
        ...turnAttachmentFields(files),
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
        ...(handoff ? { addDirs: [handoff.dir], onToolEvent: toolEvidence.record } : {})
      }).catch((error: unknown): AgentResponse => ({
        agent: adapter.id, text: "", error: error instanceof Error ? error.message : String(error)
      }));
      const durationMs = Date.now() - startedAt;

      // The turn's own two captures, never the folder's current state (ADR 0058, slice 3).
      const ended = editingTurn ? await editingTurn.end(rawResponse.error ? "error" : "completed") : {};
      const changedFiles: FileChangeSummary[] | undefined = ended.files;

      const usageSignal =
        rawResponse.usage ??
        classifyUsageSignal({
          agentId: adapter.id,
          pending: rawResponse.pending,
          error: rawResponse.error
        });

      if (adapter.id === "grok" && rawResponse.pending && rawResponse.conversationId && rawResponse.resultPath) {
        db.createGrokRequest({
          id: rawResponse.conversationId,
          workspaceId: workspace.id,
          threadId: target.activeThread?.id ?? null,
          userMessageId: userMessage?.id ?? null,
          personaId: personaMeta?.id ?? "grok-pm",
          personaHandle: personaMeta?.handle ?? "@grok-pm",
          personaRole: personaMeta?.role ?? "Product Manager",
          prompt: promptText,
          packedPrompt:
            rawResponse.packedPrompt ??
            formatGrokPackedPrompt({
              prompt: promptText,
              context,
              ...grokThread,
              persona: personaMeta,
              workspaceName: workspace.name,
              conversationId: rawResponse.conversationId
            }),
          resultPath: rawResponse.resultPath,
          requestPath: rawResponse.requestPath ?? null,
          transcriptMode: rawResponse.transcriptMode ?? null,
          webhookTriggered: rawResponse.webhookTriggered
        });
        if (target.activeThread) {
          db.upsertThreadBaton(target.activeThread.id, {
            pendingGrokRequestId: rawResponse.conversationId
          });
        }
      } else if (isGrokTurn && target.activeThread && rawResponse.error) {
        db.upsertThreadBaton(target.activeThread.id, {
          status: "error",
          currentHolder: null,
          lastStopReason: rawResponse.error
        });
      }

      const chatModel = rawResponse.contextUsage?.model ?? savedSelection?.model;
      const chatContextUsage = rawResponse.contextUsage
        ? (sanitizeContextUsage(
            {
              ...rawResponse.contextUsage,
              contextWindow:
                rawResponse.contextUsage.contextWindow ?? inferContextWindow(adapter.id, chatModel),
              ...(chatModel ? { model: chatModel } : {})
            },
            adapter.id,
            chatModel
          ) ?? undefined)
        : undefined;

      const chatCard =
        !rawResponse.error && !rawResponse.pending && !adapter.stub && target.activeThread
          ? extractHubBaton(rawResponse.text)
          : null;
      const chatHasBaton = Boolean(chatCard?.baton || (batonEngaged && chatCard?.invalidCard));

      const finalized = await finalizeCompletedTurn({
        workspace,
        store,
        thread: target.activeThread,
        agentId: adapter.id,
        adapterIsStub: adapter.stub,
        personaMeta,
        promptText,
        rawText: rawResponse.text,
        errorMsg: rawResponse.error,
        runId: chatRunId,
        pending: rawResponse.pending,
        resultPath: rawResponse.resultPath,
        requestPath: rawResponse.requestPath,
        transcriptMode: rawResponse.transcriptMode,
        grokRequestId: rawResponse.conversationId,
        packedPrompt: rawResponse.packedPrompt,
        changedFiles,
        review: ended.review,
        worktreePath: target.worktreePath,
        worktreeBranch: (target.activeThread ? db.getThread(target.activeThread.id)?.worktreeBranch : null) ?? target.worktreeBranch,
        usageSignal,
        contextChars,
        durationMs,
        sessionConversationId: !adapter.stub ? rawResponse.conversationId : undefined,
        usedSavedSessionId: savedConversationId,
        contextUsage: chatContextUsage,
        cwd: target.cwd, baseHead: handoff?.baseHead, toolEvidence: toolEvidence.events,
        handoffSeam: handoff?.payload,
        sessionCompacted: rawResponse.sessionCompacted,
        requests: rawResponse.requests,
        model: chatModel,
        effort: savedSelection?.effort ?? undefined,
        suppressDoneNotification: chatHasBaton
      });

      if (target.activeThread && !adapter.stub) {
        if (rawResponse.error) {
          db.upsertThreadBaton(target.activeThread.id, {
            status: "error",
            currentHolder: null,
            lastStopReason: rawResponse.error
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
          postChatBaton = () => {
            void dispatchBatonIfNeeded({
              threadId: activeThreadId,
              currentSpeaker: adapter.id,
              replyText,
              directive: batonDirective,
              hasQuestionsForLuka: false,
              notifyOnHandback: true
            }).catch((err: unknown) => {
              console.warn("[baton] post-chat dispatch failed:", err instanceof Error ? err.message : err);
            });
          };
        } else if (finalized.invalidCard && batonEngaged) {
          const activeThreadId = target.activeThread.id;
          const invalidCard = finalized.invalidCard;
          const replyText = finalized.cleanedText;
          postChatBaton = () => {
            void dispatchBatonIfNeeded({
              threadId: activeThreadId,
              currentSpeaker: adapter.id,
              replyText,
              directive: null,
              invalidCard,
              hasQuestionsForLuka: false,
              notifyOnHandback: true
            }).catch((err: unknown) => {
              console.warn("[baton] post-chat repair failed:", err instanceof Error ? err.message : err);
            });
          };
        } else if (batonEngaged) {
          db.upsertThreadBaton(target.activeThread.id, {
            status: "idle",
            currentHolder: null,
            lastSpeaker: adapter.id
          });
        }
      }

      const response = {
        ...rawResponse,
        ...(chatContextUsage ? { contextUsage: chatContextUsage } : {}),
        text: finalized.cleanedText,
        usage: usageSignal,
        changedFiles: changedFiles ?? rawResponse.changedFiles,
        worktreePath: target.worktreePath ?? rawResponse.worktreePath,
        worktreeBranch:
          (target.activeThread ? db.getThread(target.activeThread.id)?.worktreeBranch : null) ??
          target.worktreeBranch ??
          rawResponse.worktreeBranch,
        persona: personaMeta ?? rawResponse.persona,
        outputs: finalized.outputs,
        ...(finalized.questions.length > 0 ? { questions: finalized.questions } : {})
      };
      return c.json({ route, response, ...(handoff?.payload ? { handoff: handoff.payload } : {}) }, response.error ? 502 : 200);
    } finally {
      await editingTurn?.end("error");
      if (attachmentInputs.length > 0) db.releaseActiveTurnAttachmentRefs(chatRunId);
      if (thread) runs.releaseReservation(thread.id);
      if (postChatBaton) setImmediate(postChatBaton);
    }
  });
}
