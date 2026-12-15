import { ensureThreadWorktree } from "../../git.js";
import { inspectWorkspaceCopy } from "../../attachments/workspaceCopy.js";
import {
  ATTACHMENT_ENGINE_IDS,
  CODEX_DEFAULT_MODEL,
  formatAttachmentContentDisposition,
  isAttachmentImageSize,
  probeLocalConverters,
  runOfflineCapabilitySuite,
  safeAttachmentResponseMimeType,
  type AttachmentEngineId,
  type AttachmentSendItemInput,
  type ExecutionMode
} from "@luka-ai-hub/core";
import type { Context } from "hono";
import { isAccountAgent, type AccountsService } from "../../accounts.js";
import type { AttachmentDraftStore } from "../../attachments/draftStore.js";
import type { DocumentReader } from "../../attachments/documents.js";
import type { AttachmentEngineIdentity } from "../../attachments/identities.js";
import { imageFailureReason, isPassingImageFailure, type PictureReader } from "../../attachments/images.js";
import { redactAttachmentBuffer } from "../../attachments/safety.js";
import { buildAttachmentSendPreview, type PictureDeliveryPolicy } from "../../attachments/send.js";
import type { AttachmentStorage, AttachmentStorageOptions } from "../../attachments/storage.js";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import type { HubDatabase, ThreadRecord } from "../../db.js";
import type { BaseServerDeps, SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";
import { registerDraftRoutes } from "./draftRoutes.js";
import { registerUploadRoutes } from "./uploadRoutes.js";

interface AttachmentRouteConfig extends Pick<BaseServerDeps, "attachmentsEnabled" | "alwaysEdit" | "probeAttachmentCapabilities"> {
  accounts?: Pick<AccountsService, "getSelection">;
  attachmentsStorage?: Pick<AttachmentStorageOptions, "now">;
  resolveAttachmentIdentities?: () =>
    | Promise<Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>>>
    | Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>>;
}

export interface AttachmentRouteDeps {
  config: AttachmentRouteConfig;
  db: Pick<HubDatabase, "attachmentCapabilities" | "getThread" | "updateThread" | "hasAttachmentMessageRefInOtherThread">;
  defaultMode: ExecutionMode;
  requireAttachmentsEnabled: () => void;
  requireAttachmentsStore: () => Promise<AttachmentStorage>;
  attachmentDrafts?: AttachmentDraftStore;
  documents?: DocumentReader;
  pictures?: PictureReader;
  resolveWorkspaceContext: (workspaceId: string) => ResolvedWorkspaceContext;
  readSendAttachments: (raw: unknown) => AttachmentSendItemInput[];
  readPictureSecretApprovals: (raw: unknown) => string[];
  resolvePreviewDelivery: (input: ResolvedWorkspaceContext & {
    thread: ThreadRecord | null;
    promptText: string;
    agent?: string;
    persona?: string;
    skipMentions: boolean;
    requestedMode: unknown;
    secretApprovals: string[];
  }) => Promise<{ engine: string; picturePolicy: PictureDeliveryPolicy }>;
}

export function registerAttachmentRoutes(
  { app }: Pick<SharedRouteDeps, "app">,
  {
    config, db, defaultMode, requireAttachmentsEnabled, requireAttachmentsStore, attachmentDrafts, documents, pictures,
    resolveWorkspaceContext, readSendAttachments, readPictureSecretApprovals, resolvePreviewDelivery
  }: AttachmentRouteDeps
): void {
  app.get("/api/attachments/capabilities", async (c) => {
    requireAttachmentsEnabled();
    const rawMode = c.req.query("mode");
    const mode: ExecutionMode =
      rawMode === "edit" || rawMode === "ask" ? rawMode : config.alwaysEdit ? "edit" : "ask";
    const resolved = config.resolveAttachmentIdentities
      ? await config.resolveAttachmentIdentities()
      : undefined;
    const identities: Partial<Record<AttachmentEngineId, { cliVersion?: string; model?: string }>> = {};
    for (const agent of ATTACHMENT_ENGINE_IDS) {
      const selectedModel = config.accounts?.getSelection(agent)?.model?.trim() || undefined;
      const fromHook = resolved?.[agent];
      const model = fromHook?.model?.trim() || selectedModel;
      const cliVersion = fromHook?.cliVersion?.trim() || undefined;
      if (model || cliVersion) {
        identities[agent] = { ...(cliVersion ? { cliVersion } : {}), ...(model ? { model } : {}) };
      }
    }
    const agents = db.attachmentCapabilities.listEffectiveForMode(mode, identities);
    const found = await probeLocalConverters();
    // Reading PDF text needs no program on this Mac: the hub brings its own reader.
    const system = pictures?.tools?.names;
    const localConverters = {
      ...found,
      pdf: { ...found.pdf, available: true, textTool: "pdf.js" },
      // What reads and opens pictures comes with macOS. Nothing else is used, even if it is installed.
      heic: { ...found.heic, available: Boolean(system), tool: system?.decode ?? null },
      ocr: { available: Boolean(system), tool: system?.ocr ?? null }
    };
    return c.json({
      enabled: true,
      mode,
      agents,
      localConverters
    });
  });

  app.post("/api/attachments/capabilities/fixtures", async (c) => {
    requireAttachmentsEnabled();
    const body = await readJsonBody<{ executionModes?: ExecutionMode[] }>(c);
    const validModes = Array.isArray(body.executionModes)
      ? body.executionModes.filter((m): m is ExecutionMode => m === "ask" || m === "edit")
      : [];
    const report = await runOfflineCapabilitySuite(
      validModes.length > 0 ? { executionModes: validModes } : undefined
    );
    return c.json(report);
  });

  app.post("/api/attachments/capabilities/probe", async (c) => {
    requireAttachmentsEnabled();
    const body = await readJsonBody<{ agent?: unknown; executionMode?: unknown; model?: unknown }>(c);
    const agent = readOptionalString(body.agent, "agent") ?? "claude";
    if (agent !== "claude" && agent !== "codex" && agent !== "antigravity") {
      throw new HttpError(400, "Live picture probing is only supported for claude, codex and antigravity.");
    }
    const mode = readOptionalString(body.executionMode, "executionMode") ?? defaultMode;
    if (mode !== "ask" && mode !== "edit") {
      throw new HttpError(400, "executionMode must be 'ask' or 'edit'");
    }
    const model =
      readOptionalString(body.model, "model")?.trim() ||
      config.accounts?.getSelection(agent)?.model?.trim() ||
      (agent === "codex" ? CODEX_DEFAULT_MODEL : undefined);
    if (!config.probeAttachmentCapabilities) {
      throw new HttpError(503, "Live capability probing is not available on this hub.");
    }
    const record = await config.probeAttachmentCapabilities({
      agent,
      executionMode: mode,
      ...(model ? { model } : {})
    });
    db.attachmentCapabilities.save(record);
    return c.json({ record });
  });

  const resolveRequiredAttachmentScope = (
    c: Context,
    bodyScope?: { workspaceId?: unknown; threadId?: unknown }
  ): { workspaceId: string; threadId?: string } => {
    const queryWorkspaceId = c.req.query("workspaceId")?.trim() || undefined;
    const queryThreadId = c.req.query("threadId")?.trim() || undefined;
    const bodyWorkspaceId = bodyScope ? readOptionalString(bodyScope.workspaceId, "workspaceId") : undefined;
    const bodyThreadId = bodyScope ? readOptionalString(bodyScope.threadId, "threadId") : undefined;

    if (queryWorkspaceId && bodyWorkspaceId && queryWorkspaceId !== bodyWorkspaceId) {
      throw new HttpError(400, "Conflicting workspaceId between query and request body");
    }
    if (queryThreadId && bodyThreadId && queryThreadId !== bodyThreadId) {
      throw new HttpError(400, "Conflicting threadId between query and request body");
    }

    const workspaceId = bodyWorkspaceId ?? queryWorkspaceId;
    const threadId = bodyThreadId ?? queryThreadId;
    if (!workspaceId && !threadId) {
      throw new HttpError(400, "workspaceId or threadId is required");
    }

    let resolvedWorkspaceId = workspaceId;
    if (threadId) {
      const thread = db.getThread(threadId);
      if (!thread) {
        throw new HttpError(404, `Unknown thread: ${threadId}`);
      }
      if (resolvedWorkspaceId && thread.workspaceId !== resolvedWorkspaceId) {
        throw new HttpError(403, "Thread does not belong to workspace");
      }
      resolvedWorkspaceId = thread.workspaceId;
    }

    const { workspace } = resolveWorkspaceContext(resolvedWorkspaceId!);
    return {
      workspaceId: workspace.id,
      ...(threadId ? { threadId } : {})
    };
  };

  app.post("/api/attachments/workspace-copy", async (c) => {
    requireAttachmentsEnabled();
    const body = await readJsonBody<{ workspaceId?: unknown; threadId?: unknown; relPath?: unknown; prepare?: unknown; keepBoth?: unknown }>(c);
    const scope = resolveRequiredAttachmentScope(c, body);
    const { workspace } = resolveWorkspaceContext(scope.workspaceId);
    let thread = scope.threadId ? db.getThread(scope.threadId) : null;
    if (body.prepare === true && workspace.kind === "repo" && thread && !thread.worktreePath) {
      if (thread.autoRunId) throw new HttpError(409, "An Auto Run cannot take files.");
      const result = await ensureThreadWorktree({
        repoPath: workspace.path, threadId: thread.id, threadTitle: thread.title,
        preferredBranch: thread.suggestedBranch
      });
      thread = db.updateThread(thread.id, {
        worktreePath: result.worktreePath, worktreeBranch: result.worktreeBranch,
        ...(result.branchSource ? { branchSource: result.branchSource } : {})
      });
    }
    if (body.relPath != null && typeof body.relPath !== "string") throw new HttpError(400, "relPath must be a string");
    const relPath = body.relPath ?? null;
    return c.json((await inspectWorkspaceCopy(workspace, thread, relPath, body.keepBoth === true)).view);
  });

  registerUploadRoutes(app, {
    config, db, pictures, resolveWorkspaceContext,
    requireAttachmentsStore, resolveRequiredAttachmentScope
  });
  registerDraftRoutes(app, { db, attachmentDrafts, resolveWorkspaceContext, requireAttachmentsStore });

  app.post("/api/attachments/preview", async (c) => {
    const storeRef = await requireAttachmentsStore();
    const body = await readJsonBody<{
      workspaceId?: unknown;
      threadId?: unknown;
      agent?: unknown;
      persona?: unknown;
      mode?: unknown;
      prompt?: unknown;
      explicitTarget?: unknown;
      switchAgent?: unknown;
      attachments?: unknown;
      pictureSecretApprovals?: unknown;
    }>(c);
    const scope = resolveRequiredAttachmentScope(c, body);
    const thread = scope.threadId ? db.getThread(scope.threadId) : null;
    const { workspace, store } = resolveWorkspaceContext(scope.workspaceId);
    const items =
      Array.isArray(body.attachments) && body.attachments.length === 0
        ? []
        : readSendAttachments(body.attachments);
    const secretApprovals = readPictureSecretApprovals(body.pictureSecretApprovals);
    const promptText = typeof body.prompt === "string" ? body.prompt : "";
    const { engine, picturePolicy } = await resolvePreviewDelivery({
      workspace, store, thread, promptText,
      agent: readOptionalString(body.agent, "agent"),
      persona: readOptionalString(body.persona, "persona"),
      skipMentions: Boolean(body.explicitTarget || body.switchAgent),
      requestedMode: body.mode,
      secretApprovals
    });
    const preview = await buildAttachmentSendPreview({
      storage: storeRef,
      documents: documents!,
      pictures: pictures!,
      picturePolicy,
      items,
      workspaceId: workspace.id,
      threadId: thread?.id ?? null,
      sentInOtherThread: (id, tid) => db.hasAttachmentMessageRefInOtherThread(id, tid),
      engine,
      supported: isAccountAgent(engine),
      userText: promptText
    });
    return c.json(preview);
  });

  app.get("/api/attachments/:id", async (c) => {
    const store = await requireAttachmentsStore();
    const scope = resolveRequiredAttachmentScope(c);
    const attachment = store.getBlob(c.req.param("id"), scope);
    const refs = store.listRefs(attachment.id);
    const safetyReport = store.getSafetyReport(attachment.id, scope);
    return c.json({ attachment, refs, safetyReport });
  });

  app.post("/api/attachments/:id/safety/approve", async (c) => {
    const store = await requireAttachmentsStore();
    const body = await readJsonBody<{ workspaceId?: unknown; threadId?: unknown }>(c);
    const scope = resolveRequiredAttachmentScope(c, body);
    const result = store.approveQuarantinedBlob(c.req.param("id"), scope);
    return c.json({ attachment: result.blob, safetyReport: result.safetyReport });
  });

  app.post("/api/attachments/:id/safety/redact", async (c) => {
    const store = await requireAttachmentsStore();
    const body = await readJsonBody<{ workspaceId?: unknown; threadId?: unknown }>(c);
    const scope = resolveRequiredAttachmentScope(c, body);
    const result = await store.createRedactedCopy(
      c.req.param("id"),
      scope,
      (origContent, origBlob) =>
        redactAttachmentBuffer(origContent, {
          filename: origBlob.filename,
          declaredMime: origBlob.declaredMime,
          now: config.attachmentsStorage?.now
        })
    );
    return c.json(result);
  });

  app.get("/api/attachments/:id/content", async (c) => {
    const store = await requireAttachmentsStore();
    const scope = resolveRequiredAttachmentScope(c);
    const { blob, stream, size } = await store.openDeliverableBlobStream(c.req.param("id"), scope);
    return new Response(stream as unknown as BodyInit, {
      status: 200,
      headers: {
        "content-type": safeAttachmentResponseMimeType(blob.detectedMime || blob.declaredMime),
        "content-length": String(size),
        "content-disposition": formatAttachmentContentDisposition(blob.filename),
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store"
      }
    });
  });

  /** A picture the hub made itself. Under one id it never changes, so his own browser may keep it. */
  const pictureResponse = (c: Context, picture: Awaited<ReturnType<PictureReader["copy"]>>) => {
    if ("failure" in picture) {
      const { failure } = picture;
      return c.json({ error: imageFailureReason(failure), code: `picture_${failure}` }, isPassingImageFailure(failure) ? 503 : 422);
    }
    return new Response(new Uint8Array(picture.bytes), {
      status: 200,
      headers: {
        "content-type": picture.mime,
        "content-length": String(picture.bytes.length),
        "content-disposition": "inline",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=86400",
        vary: "authorization"
      }
    });
  };

  app.get("/api/attachments/:id/thumbnail", async (c) => {
    const store = await requireAttachmentsStore();
    const scope = resolveRequiredAttachmentScope(c);
    const picture = await pictures!.thumbnail(store.getDeliverableBlob(c.req.param("id"), scope), scope);
    // A picture that cannot be opened has no thumbnail. The preview says why, so this is no error.
    if ("failure" in picture && !isPassingImageFailure(picture.failure)) return c.body(null, 204);
    return pictureResponse(c, picture);
  });

  app.get("/api/attachments/:id/picture", async (c) => {
    const store = await requireAttachmentsStore();
    const scope = resolveRequiredAttachmentScope(c);
    const size = c.req.query("size") ?? "balanced";
    if (!isAttachmentImageSize(size)) throw new HttpError(400, "size must be original, balanced or compact");
    return pictureResponse(c, await pictures!.copy(store.getDeliverableBlob(c.req.param("id"), scope), size, scope));
  });

  app.delete("/api/attachments/:id", async (c) => {
    const store = await requireAttachmentsStore();
    const scope = resolveRequiredAttachmentScope(c);
    await store.deleteBlob(c.req.param("id"), scope);
    pictures?.cancel(c.req.param("id"));
    return c.json({ ok: true });
  });
}
