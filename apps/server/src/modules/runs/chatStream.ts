import {
  buildUserPromptWithAttachments, coerceTidyFrameChoice, isTurnProvenance, withFileMarks, withTidyFrame
} from "@luka-ai-hub/core";
import { randomUUID } from "node:crypto";
import { isAccountAgent } from "../../accounts.js";
import { assertHeavySendApproved } from "../../attachments/send.js";
import { shouldStartAsBrainstorm } from "../../brainCapture.js";
import { isClientSendId } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";
import type { RunSnapshot } from "../../runs.js";
import type { TurnOrigin, TurnRouteDeps } from "../../turnRouteDeps.js";
import { tidyFrameMetadata } from "../tidy/index.js";
import { type ChatStreamBody, takeQueuedFollowUp } from "./chatStreamInput.js";
import { projectStartMetadata } from "./projectStart.js";
import { runChatTurn } from "./chatTurn.js";
import { readFileMarks, withMarksKept } from "../../runFiles/turnMarks.js";
import { prepareSession, prepareTurnContext, resolveAgentTurn, resolveSend } from "./turnPrep.js";

/** `POST /api/chat/stream`: one detached turn, streamed over SSE. */
export function registerChatStreamRoute(
  { app, expectedGithubUser, hubDir, pipeRunToSSE }: Pick<SharedRouteDeps, "app" | "expectedGithubUser" | "hubDir" | "pipeRunToSSE">,
  d: TurnRouteDeps
) {
  const {
    checkClaude, db, dropResetWaits, findEarlierSend, onResearchDecisionAnswered, outcomeOfOtherSend,
    pipeEarlierSendToSSE, readHandoffIntent, readHandoffOverride, readPictureSecretApprovals, readSendAttachments,
    readSendPrompt, refuseAutoRunThread, refuseTakenDraft, resolveWorkspaceContext, runs, saveUserTurn,
    shouldInjectBatonHint, startPersonaChatTurn, syncResolvedQuestionsToState, threadNamer, tidyFrameContext,
    validateQuestionReply
  } = d;
  app.post("/api/chat/stream", async (c) => {
    const body = await readJsonBody<ChatStreamBody>(c);
    const { queueItemId, earlier } = takeQueuedFollowUp(body, d);
    if (earlier) return pipeEarlierSendToSSE(c, earlier);
    const origin: TurnOrigin = { draftRevision: body.draftRevision, preThreadKey: body.preThreadKey, queueItemId };
    const attachmentInputs = readSendAttachments(body.attachments);
    const heavySendApproval = readOptionalString(body.heavySendApproval, "heavySendApproval") ?? null;
    const secretApprovals = readPictureSecretApprovals(body.pictureSecretApprovals);
    const fileMarks = readFileMarks(body.fileMarks);
    let promptText = readSendPrompt(body.prompt, attachmentInputs.length + fileMarks.length);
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
    if (body.questionReply !== undefined && attachmentInputs.length + fileMarks.length > 0) {
      throw new HttpError(400, "An answer to a question card cannot carry files. Send them as a message");
    }
    const earlierSend = findEarlierSend(thread, body.clientSendId, promptText, attachmentInputs, body.questionReply, fileMarks);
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
      if (reply) promptText = reply.prompt;
      const resolvedWorkspaceId = body.workspaceId ?? thread?.workspaceId;
      const { workspace, store } = resolveWorkspaceContext(resolvedWorkspaceId);

      const skipMentions = Boolean(
        reply || handoffIntent || handoffOverride !== undefined || body.explicitTarget || body.switchAgent
      );
      const { resolved, files, marks } = await resolveSend(d, {
        workspace, store, thread, promptText, agent: body.agent, persona: body.persona, skipMentions, requestedMode: body.mode,
        readOnly: readOnly, attachmentInputs, secretApprovals, fileMarks
      });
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
          files, marks, runId: streamRunId, origin
        });
        if (turn.duplicate) return pipeEarlierSendToSSE(c, turn.duplicate);
        run = turn.run;
        return pipeRunToSSE(c, turn.run.id, 0);
      }

      const { route, adapter, personaMeta, target, priorMessages } = await resolveAgentTurn(d, {
        workspace, store, thread, promptText, requestedMode: body.mode, readOnly: readOnly, attachmentInputs, resolved, files,
        heavySendApproval
      });
      if (reply) {
        const card = priorMessages.find((message) => message.id === reply.messageId);
        if (card) card.metadata = { ...card.metadata, questionAnswers: reply.answers, ...(Object.keys(reply.notes).length ? { questionAnswerNotes: reply.notes } : {}) };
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
      // His words, then the frame, what he marked and the files: what came before stays a stable cache prefix.
      const agentPrompt = buildUserPromptWithAttachments(
        withFileMarks(withTidyFrame(promptText, tidyFrameChoice, tidyContext), marks?.text ?? ""), files?.envelope
      );
      const { handoff, savedConversationId, toolEvidence, savedSelection, priorThreadContext } = await prepareSession(d, {
        adapter, target, workspace, priorMessages, conversationId: body.conversationId, intent: handoffIntent, override: handoffOverride
      });
      const saved = !target.activeThread
        ? null
        : reply
          ? db.addQuestionReply(
              { ...reply, threadId: target.activeThread.id },
              { content: promptText, runId: streamRunId, clientSendId: body.clientSendId }
            )
          : await saveUserTurn({
              message: {
                threadId: target.activeThread.id,
                content: promptText,
                provenance,
                ...withMarksKept(tidyFrameChoice
                  ? tidyFrameMetadata(tidyFrameChoice, tidyContext)
                  : projectStartMetadata(body.projectStart, promptText, workspace.name, priorMessages), marks)
              },
              workspace, workspaceId: workspace.id, runId: streamRunId, files,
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

      const { context, contextChars, resumeFallbackContext, grokThread, grokBatonContext } = await prepareTurnContext(d, {
        adapter, target, workspace, store, handoff, savedConversationId, priorThreadContext, priorMessages, userMessage, isGrokTurn,
        batonEngaged, personaMeta, personas, includeContext: body.includeContext, runId: streamRunId, turnProvenance: reply ? null : provenance
      });


      run = runs.start(
        {
          id: streamRunId,
          threadId: target.activeThread?.id ?? null,
          workspaceId: workspace.id,
          agent: adapter.id,
          ...(userMessage ? { userMessageId: userMessage.id } : {})
        },
        (emitRaw, signal) => runChatTurn({ hubDir, expectedGithubUser }, d, {
          route, personaMeta, handoff, savedSelection, target, adapter, workspace, store, streamRunId, promptText, agentPrompt,
          files, marks, context, contextChars, grokThread, grokBatonContext, savedConversationId, resumeFallbackContext, toolEvidence,
          userMessage, isGrokTurn, batonEngaged, currentRunId: () => run?.id ?? streamRunId
        }, emitRaw, signal)
      );
    } finally {
      // The run releases its own files; one that never started has nobody else to do it.
      if (!run && attachmentInputs.length > 0) db.releaseActiveTurnAttachmentRefs(streamRunId);
      if (thread) runs.releaseReservation(thread.id);
    }

    return pipeRunToSSE(c, run.id, 0);
  });
}
