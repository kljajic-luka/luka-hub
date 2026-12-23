import { coerceTidyFrameChoice, isTurnProvenance } from "@luka-ai-hub/core";
import { isAccountAgent } from "../../accounts.js";
import { assertHeavySendApproved } from "../../attachments/send.js";
import { isClientSendId } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";
import { personaModelPick } from "../../personaTurn.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";
import { readFileMarks } from "../../runFiles/turnMarks.js";

/** Follow-ups with files that wait for the running turn (ADR 0064), and a thread's live run. */
export function registerFollowUpRoutes(
  { app }: Pick<SharedRouteDeps, "app">,
  {
    adapterMap, attachmentDrafts, db, followUps, prepareTurnFiles, readDraftClaim, readHandoffIntent,
    readHandoffOverride, readPictureSecretApprovals, readSendAttachments, readSendPrompt, refuseAutoRunThread,
    refuseFilesForAgent, requireAttachmentsStore, resolvePictureDeliveryPolicy, resolveTurnAgentRoute,
    resolveTurnExecutionMode, resolveWorkspaceContext, runs, selectionForTurn
  }: TurnRouteDeps
) {
  const requireFollowUps = async (threadId: string) => {
    await requireAttachmentsStore();
    const thread = db.getThread(threadId);
    if (!followUps || !thread) throw new HttpError(404, `Unknown thread: ${threadId}`);
    return { queue: followUps, thread };
  };
  const readDeviceId = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 128) : null);

  app.post("/api/threads/:id/follow-ups", async (c) => {
    const { queue, thread } = await requireFollowUps(c.req.param("id"));
    refuseAutoRunThread(thread.id, "a follow-up with files");
    const body = await readJsonBody<{
      id?: unknown; text?: unknown; attachments?: unknown; options?: Record<string, unknown>; deviceId?: unknown;
      draftRevision?: unknown; preThreadKey?: unknown; heavySendApproval?: unknown; explicitTarget?: unknown;
      pictureSecretApprovals?: unknown;
    }>(c);
    if (!isClientSendId(body.id)) throw new HttpError(400, "A follow-up needs an id");
    const id = body.id;
    const items = readSendAttachments(body.attachments);
    if (items.length === 0) throw new HttpError(400, "A follow-up without files does not need the hub");
    const text = readSendPrompt(body.text, items.length);
    const raw = body.options ?? {};
    const word = (value: unknown) => (typeof value === "string" && value ? value : undefined);
    const agent = word(raw.agent);
    if (!agent) throw new HttpError(400, "A follow-up needs its agent");
    const handoffIntent = readHandoffIntent(raw.handoffIntent);
    const handoffOverrideMarkdown = readHandoffOverride(raw.handoffOverrideMarkdown);
    const heavySendApproval = readOptionalString(body.heavySendApproval ?? raw.heavySendApproval, "heavySendApproval");
    const secretApprovals = readPictureSecretApprovals(body.pictureSecretApprovals ?? raw.pictureSecretApprovals);
    const fileMarks = readFileMarks(raw.fileMarks);
    const options = {
      agent,
      persona: word(raw.persona),
      mode: word(raw.mode),
      provenance: isTurnProvenance(raw.provenance) ? raw.provenance : undefined,
      tidyFrame: coerceTidyFrameChoice(raw.tidyFrame) ?? undefined,
      tidyFrameShown: word(raw.tidyFrameShown),
      ...(fileMarks.length ? { fileMarks } : {}),
      handoffIntent,
      handoffOverrideMarkdown,
      ...(heavySendApproval ? { heavySendApproval } : {}),
      ...(secretApprovals.length ? { pictureSecretApprovals: secretApprovals } : {})
    };
    const { workspace, store } = resolveWorkspaceContext(thread.workspaceId);
    const resolved = await resolveTurnAgentRoute({
      workspace,
      store,
      thread,
      promptText: text,
      agent,
      persona: options.persona,
      skipMentions: Boolean(body.explicitTarget || handoffIntent || handoffOverrideMarkdown !== undefined)
    });
    const personaEngine = resolved.personaTarget?.engine;
    const localPersonaEngine = personaEngine && personaEngine !== "grok" ? personaEngine : null;
    const adapter = isAccountAgent(resolved.engine) ? adapterMap.get(resolved.engine) : undefined;
    const executionMode = resolveTurnExecutionMode({
      workspace,
      thread,
      requestedMode: options.mode,
      adapterIsStub: Boolean(adapter?.stub),
      forceReadOnly: Boolean(localPersonaEngine)
    });
    const modelOverride = localPersonaEngine
      ? personaModelPick(localPersonaEngine).model ??
        selectionForTurn(thread, localPersonaEngine)?.model
      : undefined;
    const picturePolicy = await resolvePictureDeliveryPolicy({
      engine: resolved.engine,
      executionMode,
      thread,
      modelOverride,
      secretApprovals
    });
    const files = (await prepareTurnFiles(thread, workspace, items, { picturePolicy }))!;
    // The first answer got lost and it went out since: nothing to queue again.
    if (db.getChatSendIdempotency(thread.id, id)) return c.json({ item: null, sent: true });
    refuseFilesForAgent(resolved.engine, files);
    assertHeavySendApproved({
      engine: resolved.engine,
      items,
      envelope: files.envelope,
      approvalKey: heavySendApproval ?? null
    });
    const item = queue.add({
      id, text, options, threadId: thread.id, workspaceId: workspace.id, files: files.receipts,
      unassignedBlobIds: files.unassignedBlobIds, deviceId: readDeviceId(body.deviceId),
      draft: readDraftClaim(workspace.id, thread.id, body),
      selections: items.map((entry) => entry.selection ?? null),
      workspaceCopies: items.map((entry) => entry.workspaceCopy)
    });
    return c.json({ item, sent: false }, 201);
  });

  const isFinishingSend = (threadId: string, itemId: string) =>
    runs.isThreadBusy(threadId) && Boolean(followUps?.get(itemId, threadId) && db.getChatSendIdempotency(threadId, itemId));

  app.post("/api/threads/:id/follow-ups/:itemId/take-back", async (c) => {
    const { queue, thread } = await requireFollowUps(c.req.param("id"));
    const body = await readJsonBody<{ deviceId?: unknown }>(c);
    const itemId = c.req.param("itemId");
    if (isFinishingSend(thread.id, itemId)) throw new HttpError(409, "The hub is finishing this follow-up.");
    const back = queue.takeBack(itemId, thread.id, readDeviceId(body.deviceId));
    if (back) return c.json({ ...back, sent: false });
    const sent = Boolean(db.getChatSendIdempotency(thread.id, itemId));
    const { draft } = attachmentDrafts!.getDraft({ workspaceId: thread.workspaceId, threadId: thread.id });
    return c.json({ item: null, draft, sent });
  });

  app.delete("/api/threads/:id/follow-ups/:itemId", async (c) => {
    const { queue, thread } = await requireFollowUps(c.req.param("id"));
    const itemId = c.req.param("itemId");
    if (isFinishingSend(thread.id, itemId)) throw new HttpError(409, "The hub is finishing this follow-up.");
    const removed = queue.consume(itemId, thread.id);
    return c.json({ removed, sent: Boolean(db.getChatSendIdempotency(thread.id, itemId)) });
  });

  app.get("/api/threads/:id/run", (c) => {
    return c.json({ run: runs.activeForThreadWithState(c.req.param("id")) ?? null });
  });
}
