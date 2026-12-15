import {
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  type AttachmentSendItemInput,
  CODEX_DEFAULT_MODEL,
  type ExecutionMode,
  getEngineImageProfile,
  isAttachmentEngineId,
  isValidPreThreadKey,
  type LayeredContextStore,
  type MessageAttachmentReceipt,
  type QueuedFollowUp,
  resolveImageDeliveryStrategy
} from "@luka-ai-hub/core";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { isAccountAgent } from "../../accounts.js";
import {
  hubSupportsNativeImages,
  type PictureDeliveryPolicy,
  type PreparedSentAttachments,
  prepareSentAttachments,
  validateAttachmentSendInputs
} from "../../attachments/send.js";
import { AttachmentStorageError } from "../../attachments/storage.js";
import type { ChatSendRecord, HubDatabase, MessageRecord, ThreadRecord, WorkspaceRecord } from "../../db.js";
import type { InteractiveQuestion } from "../../distill.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import type { TurnOrigin, TurnRouteDeps } from "../../turnRouteDeps.js";
import { engineName } from "../../usage/quotaWall.js";
import { resolveChatRoute, resolveGrokAgentInput, resolvePersonaTarget } from "./agentRouting.js";

/** Reads and checks what a send carries (prompt, files, draft, earlier sends) for the turn routes. */
export function createTurnInputs(
  infra: Pick<SharedRouteDeps, "orchestrator" | "pipeRunToSSE">,
  ctx: Pick<TurnRouteDeps, "attachmentDrafts" | "attachments" | "attachmentsReady" | "buildAgentRouteHealth" | "db" | "defaultMode" | "deps" | "documents" | "followUps" | "pictures" | "runs" | "selectionForTurn">
) {
  const { orchestrator, pipeRunToSSE } = infra;
  const {
    attachmentDrafts, attachments, attachmentsReady, buildAgentRouteHealth, db, defaultMode, deps, documents,
    followUps, pictures, runs, selectionForTurn
  } = ctx;
  async function checkClaude(agent: string) {
    if (agent === "claude" && deps.connection && !await deps.connection.allowed()) {
      throw new HttpError(409, "Check your personal Claude sign-in in Usage.");
    }
  }

  /** The files of a send. With the feature off the field is refused, so nothing is dropped in silence. */
  function readSendAttachments(raw: unknown): AttachmentSendItemInput[] {
    if (raw === undefined || raw === null) return [];
    if (!deps.attachmentsEnabled) throw new HttpError(404, "Attachments feature is disabled");
    return validateAttachmentSendInputs(raw);
  }

  /** Words are required, unless files were sent: those can go on their own. */
  function readSendPrompt(raw: unknown, fileCount: number): string {
    if (typeof raw === "string" && raw.trim()) return raw;
    if (fileCount === 0) throw new HttpError(400, "prompt is required");
    return "";
  }

  function readPictureSecretApprovals(raw: unknown): string[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw new HttpError(400, "pictureSecretApprovals must be a list");
    if (raw.length > ATTACHMENT_MAX_FILES_PER_MESSAGE) {
      throw new HttpError(400, "Too many picture secret approvals");
    }
    const seen = new Set<string>();
    for (const entry of raw) {
      if (typeof entry !== "string" || !entry.trim() || entry.length > 256) {
        throw new HttpError(400, "Invalid picture secret approval key");
      }
      seen.add(entry.trim());
    }
    return [...seen];
  }

  function resolveTurnExecutionMode(opts: {
    workspace: WorkspaceRecord;
    thread: ThreadRecord | null;
    requestedMode?: string;
    adapterIsStub: boolean;
    forceReadOnly?: boolean;
  }): ExecutionMode {
    const requested = opts.requestedMode ?? opts.thread?.mode ?? defaultMode;
    if (requested !== "ask" && requested !== "edit") {
      throw new HttpError(400, "mode must be 'ask' or 'edit'");
    }
    const rawMode: ExecutionMode = opts.forceReadOnly ? "ask" : deps.alwaysEdit ? "edit" : requested;
    if (opts.workspace.kind === "scratch") return "ask";
    if (opts.workspace.kind !== "repo") {
      return rawMode === "edit" && !opts.adapterIsStub && Boolean(deps.personalGitName && deps.personalGitEmail)
        ? "edit"
        : "ask";
    }
    return rawMode === "ask" || opts.adapterIsStub ? "ask" : "edit";
  }

  async function resolvePictureDeliveryPolicy(opts: {
    engine: string;
    executionMode: ExecutionMode;
    thread: ThreadRecord | null;
    modelOverride?: string;
    secretApprovals?: readonly string[];
    isPreview?: boolean;
  }): Promise<PictureDeliveryPolicy> {
    if (!hubSupportsNativeImages(opts.engine) || !isAttachmentEngineId(opts.engine)) {
      return { engine: opts.engine, hubSupportsNative: false, canSendNativeImage: false };
    }
    const resolved = deps.resolveAttachmentIdentities
      ? await deps.resolveAttachmentIdentities()
      : undefined;
    const identity = resolved?.[opts.engine];
    const model =
      opts.modelOverride?.trim() ||
      selectionForTurn(opts.thread, opts.engine)?.model?.trim() ||
      identity?.model?.trim() ||
      (opts.engine === "codex" ? CODEX_DEFAULT_MODEL : "default");
    const cliVersion = identity?.cliVersion?.trim() || "unknown";
    const profile = getEngineImageProfile(opts.engine);
    const visionTier = profile?.visionTier?.(model);

    // Check advertised model inputModalities (e.g., Codex `model/list`) before capability cache:
    // a model without `image` input gets text only with that exact reason, spending no turns.
    const modelModalities = identity?.modelModalities?.[model];
    const lacksImageModality =
      identity?.supportsImageInput === false ||
      (Array.isArray(modelModalities) && !modelModalities.includes("image"));
    if (lacksImageModality) {
      return {
        engine: opts.engine,
        hubSupportsNative: true,
        canSendNativeImage: false,
        unverifiedReason: `Model ${model} does not accept picture input.`,
        model,
        ...(visionTier ? { visionTier } : {}),
        ...(opts.secretApprovals?.length ? { secretApprovals: new Set(opts.secretApprovals) } : {}),
        ...(opts.isPreview ? { isPreview: true } : {})
      };
    }

    const stored = db.attachmentCapabilities.getForModel(opts.engine, opts.executionMode, model);
    const strategy = resolveImageDeliveryStrategy(
      stored,
      { agent: opts.engine, cliVersion, model, executionMode: opts.executionMode },
      true
    );
    const unverifiedReason = strategy.canSendNativeImage
      ? undefined
      : strategy.status === "stale"
        ? strategy.reason
        : `Pictures for ${engineName(opts.engine)} need a verified live check for this CLI version, model and mode.`;
    return {
      engine: opts.engine,
      hubSupportsNative: true,
      canSendNativeImage: strategy.canSendNativeImage,
      transport: strategy.transport,
      ...(unverifiedReason ? { unverifiedReason } : {}),
      model,
      ...(visionTier ? { visionTier } : {}),
      ...(opts.secretApprovals?.length ? { secretApprovals: new Set(opts.secretApprovals) } : {}),
      ...(opts.isPreview ? { isPreview: true } : {})
    };
  }

  function turnAttachmentFields(files: PreparedSentAttachments | undefined) {
    if (!files) return {};
    return {
      promptOverStdin: true as const,
      ...(files.images.length > 0 ? { images: files.images } : {})
    };
  }

  async function prepareTurnFiles(
    thread: ThreadRecord | null,
    workspace: WorkspaceRecord,
    items: AttachmentSendItemInput[],
    opts?: { pictureWaitMs?: number; picturePolicy?: PictureDeliveryPolicy }
  ): Promise<PreparedSentAttachments | undefined> {
    if (items.length === 0 || !attachments || !documents || !pictures) return undefined;
    if (!thread) throw new HttpError(400, "Files can only be sent in a thread");
    if (thread.workspaceId !== workspace.id) throw new HttpError(403, "Thread does not belong to workspace");
    await attachmentsReady;
    return prepareSentAttachments({
      storage: attachments,
      documents,
      pictures,
      ...(opts?.pictureWaitMs !== undefined ? { pictureWaitMs: opts.pictureWaitMs } : {}),
      ...(opts?.picturePolicy ? { picturePolicy: opts.picturePolicy } : {}),
      items,
      workspaceId: workspace.id,
      threadId: thread.id,
      sentInOtherThread: (id, threadId) => db.hasAttachmentMessageRefInOtherThread(id, threadId)
    });
  }

  /** Grok runs outside this Mac, and files stay with the three local engines (ADR 0064). */
  function refuseFilesForAgent(agentId: string, files: PreparedSentAttachments | undefined) {
    if (files && !isAccountAgent(agentId)) {
      throw new HttpError(400, "This agent cannot receive files. Pick Claude, Codex or Antigravity.");
    }
  }

  /** Resolves the target engine and route using the same rules across preview, queue, and send. */
  async function resolveTurnAgentRoute(opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    thread: ThreadRecord | null;
    promptText: string;
    agent?: string;
    persona?: string;
    skipMentions?: boolean;
  }) {
    const [availableAgents, personas] = await Promise.all([
      orchestrator.getAvailableAgentIds(),
      opts.store.listPersonas()
    ]);
    const personaTarget = resolvePersonaTarget({
      prompt: opts.promptText,
      agent: opts.agent || opts.thread?.activeAgent,
      persona: opts.persona,
      personas,
      availableAgents,
      health: buildAgentRouteHealth(opts.workspace.id),
      threadPin: opts.thread?.personaEngine,
      skipMentions: Boolean(opts.skipMentions)
    });
    if (personaTarget && personaTarget.engine !== "grok") {
      return { engine: personaTarget.engine as string, personaTarget, route: null, explicitPersona: undefined as string | undefined, personas };
    }
    const { agentInput, explicitPersona } = resolveGrokAgentInput(
      personaTarget ? personaTarget.speaker : opts.agent || opts.thread?.activeAgent,
      personaTarget ? undefined : opts.persona
    );
    const requested = agentInput || "auto";
    const route = resolveChatRoute({
      prompt: opts.promptText,
      requested,
      explicitPersona,
      availableAgents,
      knownPersonaIds: personas.map((p) => p.id),
      agentHealth: buildAgentRouteHealth(opts.workspace.id),
      skipGrokMentionOverride: Boolean(personaTarget) || opts.skipMentions
    });
    return { engine: route.agentId, personaTarget, route, explicitPersona, personas };
  }

  function releaseTurnFiles(runId: string, files: PreparedSentAttachments | undefined) {
    if (files) db.releaseActiveTurnAttachmentRefs(runId);
  }


  /** Saves Luka's turn: with files or a send id in one transaction, otherwise exactly as before. */
  function saveUserTurn(opts: {
    message: Parameters<HubDatabase["addChatMessage"]>[0];
    workspaceId: string;
    runId: string;
    files: PreparedSentAttachments | undefined;
    turn: { clientSendId?: string; observedQuestionId?: string | null } & TurnOrigin;
  }): { message: MessageRecord; duplicate: ChatSendRecord | null } {
    const { files, turn } = opts;
    // A named send is kept once, attachments switch on or off (Calm 10b): a retry gets the first turn.
    if (!files && !turn.clientSendId) {
      return { message: db.addChatMessage(opts.message, turn.observedQuestionId, turn.clientSendId), duplicate: null };
    }
    const { threadId } = opts.message;
    const draft = files && !turn.queueItemId ? readDraftClaim(opts.workspaceId, threadId, turn) : null;
    return db.commitUserTurnWithAttachments({
      message: opts.message,
      workspaceId: opts.workspaceId,
      runId: opts.runId,
      clientSendId: turn.clientSendId,
      observedQuestionId: turn.observedQuestionId,
      receipts: files?.receipts ?? [],
      unassignedBlobIds: files?.unassignedBlobIds ?? [],
      claim: () => {
        if (turn.queueItemId && !followUps?.consume(turn.queueItemId, threadId)) throw followUpGone();
        if (draft) attachmentDrafts?.claimDraftRevision(draft.target, draft.revision);
      }
    });
  }

  /** The draft revision a send names. Only one message or queued follow-up can take it. */
  function readDraftClaim(workspaceId: string, threadId: string, origin: TurnOrigin) {
    const { draftRevision, preThreadKey } = origin;
    if (typeof draftRevision !== "number" || !Number.isSafeInteger(draftRevision) || draftRevision < 0) return null;
    return {
      revision: draftRevision,
      target: isValidPreThreadKey(preThreadKey)
        ? { workspaceId, threadId: null, preThreadKey }
        : { workspaceId, threadId, preThreadKey: null }
    };
  }

  function refuseTakenDraft(thread: ThreadRecord | null, origin: TurnOrigin) {
    const draft = thread && readDraftClaim(thread.workspaceId, thread.id, origin);
    if (draft && attachmentDrafts?.isRevisionTaken(draft.target, draft.revision)) {
      throw new AttachmentStorageError(409, "draft_already_sent", "This draft was already sent from another device");
    }
  }

  const followUpGone = () =>
    new AttachmentStorageError(409, "follow_up_gone", "This follow-up was already sent or taken back on another device");

  /**
   * The reservation of a thread that another request holds for a moment. When that request is
   * the same message from another device, its outcome is the answer here too. It is known once
   * its run starts, so this waits for that and never for the run itself.
   */
  async function outcomeOfOtherSend<T>(threadId: string, read: () => T | null): Promise<T | null> {
    for (let i = 0; i < 200; i += 1) {
      const outcome = read();
      if (outcome || runs.activeForThread(threadId) || !runs.isThreadBusy(threadId)) return outcome ?? read();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }

  /** Why a follow-up cannot go out by itself now. He can still send it by hand. */
  function followUpHold(item: QueuedFollowUp): string | null {
    if (item.paused) return "paused";
    if (!followUps?.isNext(item.id, item.threadId)) return "not_next";
    if (db.listThreadsAwaitingReply().includes(item.threadId)) return "question";
    const last = db.listMessages(item.threadId).findLast((message) => message.role === "assistant");
    return last?.metadata?.error ? "error" : null;
  }

  /** The turn this send id already started. The same id with other words or files is a client bug. */
  function findEarlierSend(
    thread: ThreadRecord | null,
    clientSendId: string | undefined,
    promptText: string,
    items: readonly AttachmentSendItemInput[]
  ): ChatSendRecord | null {
    const earlier = thread ? db.getChatSendIdempotency(thread.id, clientSendId) : null;
    const message = earlier ? db.getMessage(earlier.userMessageId) : null;
    if (!earlier || !message) return null;
    const sentIds = ((message.metadata?.attachments ?? []) as MessageAttachmentReceipt[]).map((a) => a.attachmentId);
    if (message.content !== promptText || sentIds.join() !== items.map((i) => i.attachmentId).join()) {
      throw new HttpError(409, "This send id was already used for another message");
    }
    return earlier;
  }

  function earlierSendOutcome(send: ChatSendRecord) {
    const messages = db.listMessages(send.threadId);
    const after = messages.slice(messages.findIndex((m) => m.id === send.userMessageId) + 1);
    const next = after.find((m) => m.role !== "system");
    const reply = next?.role === "assistant" ? next : undefined;
    const meta = reply?.metadata;
    const status = runs.get(send.runId)?.status ??
      (!reply ? (runs.isThreadBusy(send.threadId) ? "running" : "unknown") : meta?.cancelled ? "cancelled" : meta?.error ? "error" : "done");
    return { reply, status };
  }

  function earlierSendResponse(send: ChatSendRecord) {
    const { reply, status } = earlierSendOutcome(send);
    return {
      deduplicated: true,
      status,
      runId: send.runId,
      userMessageId: send.userMessageId,
      response: reply
        ? {
            agent: reply.agent,
            text: reply.content,
            messageId: reply.id,
            ...(typeof reply.metadata?.error === "string" ? { error: reply.metadata.error } : {})
          }
        : null
    };
  }

  /** Attaches a repeated send to its first run, or plays the saved reply when that run is gone. */
  async function pipeEarlierSendToSSE(c: Context, send: ChatSendRecord) {
    // The first request may have saved the turn and still be starting its run.
    for (let i = 0; i < 100 && !runs.get(send.runId) && runs.isThreadBusy(send.threadId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (runs.get(send.runId)) return pipeRunToSSE(c, send.runId, 0);
    return streamSSE(c, async (stream) => {
      const { reply, status } = earlierSendOutcome(send);
      const { runId, userMessageId } = send;
      await stream.writeSSE({ event: "run", data: JSON.stringify({ runId, status, lastSeq: 0, userMessageId, deduplicated: true }) });
      if (reply) {
        const error = reply.metadata?.error;
        await stream.writeSSE(
          typeof error === "string"
            ? { event: "error", data: JSON.stringify({ type: "error", agent: reply.agent, error }) }
            : {
                event: "done",
                data: JSON.stringify({
                  type: "done", agent: reply.agent, text: reply.content, messageId: reply.id,
                  ...(reply.metadata?.questions ? { questions: reply.metadata.questions } : {}),
                  ...(reply.metadata?.outputs ? { outputs: reply.metadata.outputs } : {})
                })
              }
        );
      }
      await stream.writeSSE({ event: "end", data: JSON.stringify({ runId, status }) });
    });
  }

  function validateQuestionReply(
    threadId: string,
    reply: { messageId?: string; answers?: Record<string, string | string[]> }
  ) {
    const message = typeof reply.messageId === "string" ? db.getMessage(reply.messageId) : null;
    const questions = message?.metadata?.questions as InteractiveQuestion[] | undefined;
    if (!message || message.threadId !== threadId || message.role !== "assistant" ||
        !Array.isArray(questions) || questions.length === 0) {
      throw new HttpError(404, "This question card could not be found in the thread");
    }
    if (message.metadata?.questionAnswers || message.metadata?.questionSupersededBy) {
      throw new HttpError(409, "These questions have already been answered");
    }
    const { answers } = reply;
    if (!answers || typeof answers !== "object" || Array.isArray(answers) ||
        Object.keys(answers).length !== questions.length ||
        !questions.every((q) => {
          if (!Object.hasOwn(answers, q.id)) return false;
          const answer = answers[q.id];
          return q.multiSelect
            ? Array.isArray(answer) && answer.length > 0 &&
                answer.every((value) => typeof value === "string" && value.trim())
            : typeof answer === "string" && Boolean(answer.trim());
        })) {
      throw new HttpError(400, "Provide an answer for each question");
    }
    return { messageId: message.id, questions, answers };
  }
  return {
    turnAttachmentFields, releaseTurnFiles, validateQuestionReply, saveUserTurn, readSendAttachments,
    readPictureSecretApprovals, resolveTurnAgentRoute, resolveTurnExecutionMode, resolvePictureDeliveryPolicy,
    prepareTurnFiles, readSendPrompt, findEarlierSend, earlierSendResponse, refuseTakenDraft, checkClaude,
    refuseFilesForAgent, pipeEarlierSendToSSE, followUpGone, followUpHold, outcomeOfOtherSend, readDraftClaim
  };
}
