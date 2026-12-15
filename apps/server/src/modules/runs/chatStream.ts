import {
  type AgentActivityItem,
  appendProgressText,
  buildUserPromptWithAttachments,
  classifyUsageSignal,
  coerceTidyFrameChoice,
  type ContextWindowUsage,
  type FileChangeSummary,
  finalTurnText,
  formatGrokPackedPrompt,
  type GrokBatonContext,
  type GrokTranscriptMode,
  type HandoffIntentMode,
  inferContextWindow,
  isTurnProvenance,
  type PlanTodoItem,
  sanitizeContextUsage,
  TurnRequestMeter,
  type UsageSignal,
  withTidyFrame
} from "@luka-ai-hub/core";
import { randomUUID } from "node:crypto";
import { isAccountAgent } from "../../accounts.js";
import { assertHeavySendApproved } from "../../attachments/send.js";
import { AttachmentStorageError } from "../../attachments/storage.js";
import { buildBatonAugmentationHint, extractHubBaton } from "../../baton.js";
import { shouldStartAsBrainstorm } from "../../brainCapture.js";
import { buildPriorThreadContext } from "../../compact.js";
import { isClientSendId } from "../../db.js";
import { invalidateGitCache } from "../../git.js";
import { createToolEvidenceCollector, isHandoffAgent } from "../../handoff/capture.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";
import { buildDeterministicRunSummary, createRunNarrator, summarizeCompletedRun } from "../../narrator.js";
import { trackRunOutputs } from "../../outputs.js";
import { personaModelPick, personaRepliesSince } from "../../personaTurn.js";
import { type RunSnapshot, upsertRunActivity } from "../../runs.js";
import type { TurnOrigin, TurnRouteDeps } from "../../turnRouteDeps.js";
import { tidyFrameMetadata } from "../tidy/index.js";
import { resolvePersonaMeta } from "./agentRouting.js";

const MUTATING_TOOL_RE = /edit|write|replace|patch|create|delete|command|bash|run_/i;

/** `POST /api/chat/stream`: one detached turn, streamed over SSE. */
export function registerChatStreamRoute(
  infra: Pick<SharedRouteDeps, "app" | "hubDir" | "pipeRunToSSE">,
  ctx: TurnRouteDeps
) {
  const { app, hubDir, pipeRunToSSE } = infra;
  const {
    adapterMap, buildResumeFallbackContext, buildTurnContext, checkClaude, db, defaultAutonomousTurnBudget,
    deps, dispatchBatonIfNeeded, dropResetWaits, editing, finalizeCompletedTurn, findEarlierSend,
    followUpGone, followUpHold, followUps, getGrokDropPoller, grokThreadFields, onResearchDecisionAnswered,
    outcomeOfOtherSend, pinSelectionForTurn, pipeEarlierSendToSSE, prepareChatHandoff, prepareTurnFiles,
    readHandoffIntent, readHandoffOverride, readPictureSecretApprovals, readSendAttachments, readSendPrompt,
    refuseAutoRunThread, refuseFilesForAgent, refuseTakenDraft, releaseTurnFiles, resolveExecutionTarget,
    resolvePictureDeliveryPolicy, resolveTurnAgentRoute, resolveTurnExecutionMode, resolveWorkspaceContext,
    runs, saveUserTurn, selectionForTurn, shouldInjectBatonHint, startCodexAhead, startPersonaChatTurn,
    syncResolvedQuestionsToState, threadNamer, tidyFrameContext, turnAttachmentFields, validateQuestionReply,
    waitNarration, writerLabel
  } = ctx;
  app.post("/api/chat/stream", async (c) => {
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
      /** The agent field is final: mentions inside the (quoted) prompt do not reroute. */
      explicitTarget?: boolean;
      /** "Send and continue on" (ADR 0057 decision 3): the thread moves to `agent` with this turn. */
      switchAgent?: boolean;
      questionReply?: { messageId?: string; answers?: Record<string, string | string[]> };
      /** This turn runs read-only whatever the thread's mode (a Home answer, Calm 10c). Only ever narrows. */
      readOnly?: boolean;
      /** Who wrote this turn (ADR 0042): dictated, typed or pasted. Missing: not captured. */
      provenance?: string;
      clientSendId?: string;
      observedQuestionId?: string | null;
      /**
       * Tidy up's frame (ADR 0061): only the kind and the ambition. The text is built here
       * from the fixed lines, follows his words to the agent and is kept on the message.
       */
      tidyFrame?: unknown;
      /** Files of this turn, by id and in order (ADR 0064). Never their contents. */
      attachments?: unknown;
      /** The draft revision these files and words came from: it is taken once, by one message. */
      draftRevision?: unknown;
      preThreadKey?: unknown;
      /** Approval key matching a heavy-send warning (>10k tokens or >10 images). */
      heavySendApproval?: unknown;
      /** Explicit consent keys (`picsec:v1:...`) for masked pictures in this turn. */
      pictureSecretApprovals?: unknown;
      /**
       * Sends a follow-up the hub holds. Its words, files, engine and mode come from the queue,
       * never from this request. `auto`: the page sends it by itself, so it waits its turn.
       */
      followUp?: { id?: unknown; auto?: unknown };
    }>(c);
    let queueItemId: string | undefined;
    if (body.followUp !== undefined) {
      if (!followUps) throw new HttpError(404, "Attachments feature is disabled");
      const { id, auto } = body.followUp ?? {};
      const home = body.threadId ? db.getThread(body.threadId) : null;
      if (!home || typeof id !== "string") throw new HttpError(400, "A follow-up needs its id and its thread");
      const sent = db.getChatSendIdempotency(home.id, id);
      if (sent) return pipeEarlierSendToSSE(c, sent);
      const queued = followUps.getWithSelections(id, home.id);
      if (!queued) throw followUpGone();
      const { item, sendItems } = queued;
      const hold = auto === true ? followUpHold(item) : null;
      if (hold) throw new AttachmentStorageError(409, "follow_up_waits", "This follow-up waits for you", { reason: hold });
      queueItemId = item.id;
      const { options } = item;
      Object.assign(body, {
        prompt: item.text, attachments: sendItems,
        agent: options.agent, persona: options.persona, mode: options.mode, provenance: options.provenance,
        tidyFrame: options.tidyFrame, handoffIntent: options.handoffIntent, handoffOverrideMarkdown: options.handoffOverrideMarkdown,
        heavySendApproval: options.heavySendApproval,
        pictureSecretApprovals: options.pictureSecretApprovals,
        clientSendId: item.id, observedQuestionId: null, workspaceId: home.workspaceId,
        draftRevision: undefined, preThreadKey: undefined, questionReply: undefined, switchAgent: undefined, explicitTarget: undefined
      });
    }
    const origin: TurnOrigin = { draftRevision: body.draftRevision, preThreadKey: body.preThreadKey, queueItemId };
    const attachmentInputs = readSendAttachments(body.attachments);
    const heavySendApproval = readOptionalString(body.heavySendApproval, "heavySendApproval") ?? null;
    const secretApprovals = readPictureSecretApprovals(body.pictureSecretApprovals);
    const promptText = readSendPrompt(body.prompt, attachmentInputs.length);
    if (body.switchAgent && !isAccountAgent(body.agent ?? "")) {
      throw new HttpError(400, "switchAgent needs agent to be claude, antigravity or codex");
    }
    const provenance = isTurnProvenance(body.provenance) ? body.provenance : null;

    const handoffIntent = readHandoffIntent(body.handoffIntent);
    const handoffOverride = readHandoffOverride(body.handoffOverrideMarkdown);
    const readOnly = handoffIntent === "critique" || body.readOnly === true;

    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    refuseAutoRunThread(thread?.id, "a new turn");
    if (body.questionReply !== undefined && (!thread || !body.questionReply?.messageId)) {
      throw new HttpError(400, "A question reply requires a thread and question message");
    }
    if (body.questionReply !== undefined && attachmentInputs.length > 0) {
      throw new HttpError(400, "An answer to a question card cannot carry files. Send them as a message");
    }
    const earlierSend = findEarlierSend(thread, body.clientSendId, promptText, attachmentInputs);
    if (earlierSend) return pipeEarlierSendToSSE(c, earlierSend);
    if (attachmentInputs.length > 0) refuseTakenDraft(thread, origin);
    if (thread && !runs.tryReserveThread(thread.id)) {
      // Another device may be starting this very message: then its turn is the answer here too.
      const same = attachmentInputs.length > 0 || isClientSendId(body.clientSendId)
        ? await outcomeOfOtherSend(thread.id, () => {
            const started = db.getChatSendIdempotency(thread.id, body.clientSendId);
            if (!started) refuseTakenDraft(thread, origin);
            return started;
          })
        : null;
      if (same) return pipeEarlierSendToSSE(c, same);
      if (!runs.tryReserveThread(thread.id)) {
        throw new HttpError(409, "This thread already has an active run in progress. Wait for it to finish or stop it first.");
      }
    }

    const streamRunId = randomUUID();
    let run: RunSnapshot | undefined;
    try {
      const reply = thread && body.questionReply ? validateQuestionReply(thread.id, body.questionReply) : undefined;
      const resolvedWorkspaceId = body.workspaceId ?? thread?.workspaceId;
      const { workspace, store } = resolveWorkspaceContext(resolvedWorkspaceId);

      const skipMentions = Boolean(
        reply || handoffIntent || handoffOverride !== undefined || body.explicitTarget || body.switchAgent
      );
      const resolved = await resolveTurnAgentRoute({
        workspace,
        store,
        thread,
        promptText,
        agent: body.agent,
        persona: body.persona,
        skipMentions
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
              forceReadOnly: Boolean(localPersonaEngine) || readOnly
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
          reply,
          tidyFrame: reply ? null : coerceTidyFrameChoice(body.tidyFrame),
          files, runId: streamRunId, origin
        });
        if (turn.duplicate) return pipeEarlierSendToSSE(c, turn.duplicate);
        run = turn.run;
        return pipeRunToSSE(c, turn.run.id, 0);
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
        forceReadOnly: readOnly
      });

      const priorMessages = target.activeThread ? db.listMessages(target.activeThread.id) : [];
      if (reply) {
        const card = priorMessages.find((message) => message.id === reply.messageId);
        if (card) card.metadata = { ...card.metadata, questionAnswers: reply.answers };
      }

      const isGrokTurn = adapter.id === "grok";
      const batonEngaged = Boolean(
        target.activeThread &&
          (isGrokTurn || shouldInjectBatonHint(target.activeThread.id, priorMessages, promptText))
      );

      // Send and continue on another engine: the thread moves with the turn, in the same request.
      if (body.switchAgent && target.activeThread && isAccountAgent(adapter.id) && target.activeThread.activeAgent !== adapter.id) {
        target.activeThread = db.updateThread(target.activeThread.id, { activeAgent: adapter.id }) ?? target.activeThread;
      }

      // The frame goes to the agent after his words; the thread keeps his words alone.
      const tidyFrameChoice = reply ? null : coerceTidyFrameChoice(body.tidyFrame);
      const tidyContext = await tidyFrameContext(workspace, adapter.id, tidyFrameChoice);
      // His words, then the frame, then the files: what came before stays a stable cache prefix.
      const agentPrompt = buildUserPromptWithAttachments(
        withTidyFrame(promptText, tidyFrameChoice, tidyContext), files?.envelope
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
      const saved = !target.activeThread
        ? null
        : reply
          ? { message: db.addQuestionReply(reply.messageId, target.activeThread.id, reply.answers, promptText, body.clientSendId), duplicate: null }
          : saveUserTurn({
              message: {
                threadId: target.activeThread.id,
                content: promptText,
                provenance,
                ...tidyFrameMetadata(tidyFrameChoice, tidyContext)
              },
              workspaceId: workspace.id, runId: streamRunId, files,
              turn: { ...origin, clientSendId: body.clientSendId, observedQuestionId: body.observedQuestionId }
            });
      if (saved?.duplicate) return pipeEarlierSendToSSE(c, saved.duplicate);
      dropResetWaits(target.activeThread?.id);
      const userMessage = saved?.message ?? null;
      // ADR 0042: a thread whose first turn is dictated is a walk (the Brainstorm command flips it).
      if (target.activeThread && userMessage && shouldStartAsBrainstorm(target.activeThread, priorMessages, provenance)) {
        target.activeThread = db.setThreadKind(target.activeThread.id, "brainstorm") ?? target.activeThread;
      }
      // ADR 0038: name the thread in the background; the turn below never waits for it.
      if (target.activeThread && promptText) void threadNamer.schedule(target.activeThread.id);
      if (target.activeThread && reply) {
        await syncResolvedQuestionsToState({
          workspace,
          store,
          thread: target.activeThread,
          questions: reply.questions,
          answers: reply.answers
        });
        void onResearchDecisionAnswered({
          messageId: reply.messageId,
          workspace,
          thread: target.activeThread,
          questions: reply.questions,
          answers: reply.answers
        }).catch((err: unknown) => {
          console.warn("[research] decision update failed:", err instanceof Error ? err.message : err);
        });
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
        runId: streamRunId,
        turnProvenance: reply ? null : provenance,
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
        runId: streamRunId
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

      run = runs.start(
        {
          id: streamRunId,
          threadId: target.activeThread?.id ?? null,
          workspaceId: workspace.id,
          agent: adapter.id,
          ...(userMessage ? { userMessageId: userMessage.id } : {})
        },
      async (emitRaw, signal) => editing.around({
        workspace, thread: target.activeThread, executionMode: adapter.stub ? "ask" : target.executionMode, cwd: target.cwd,
        runId: streamRunId, label: writerLabel(adapter.id, target.activeThread), signal, onWait: waitNarration(emitRaw)
      }, async (editingTurn) => {
        const tracking = adapter.stub ? null : trackRunOutputs(hubDir, streamRunId, workspace.id, target.activeThread?.id ?? null, adapter.id, emitRaw);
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
              getRunId: () => run?.id ?? streamRunId,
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
            ...(handoff ? { addDirs: [handoff.dir] } : {}),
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

            if (ev.type === "tool") tracking?.tool(ev);
            if (ev.type === "done") {
              deferredDoneEvent = { ...ev };
              continue;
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
        }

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
      }).finally(() => releaseTurnFiles(streamRunId, files))
      );
    } finally {
      // The run releases its own files; one that never started has nobody else to do it.
      if (!run && attachmentInputs.length > 0) db.releaseActiveTurnAttachmentRefs(streamRunId);
      if (thread) runs.releaseReservation(thread.id);
    }

    return pipeRunToSSE(c, run.id, 0);
  });
}
