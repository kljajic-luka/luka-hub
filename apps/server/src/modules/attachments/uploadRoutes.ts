import { ATTACHMENT_MAX_CHUNK_BYTES } from "@luka-ai-hub/core";
import type { Context } from "hono";
import type { PictureReader } from "../../attachments/images.js";
import { scanAttachmentFile } from "../../attachments/safety.js";
import type { AttachmentScope, AttachmentStorage, AttachmentStorageOptions } from "../../attachments/storage.js";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import type { HubDatabase } from "../../db.js";
import type { AppHono } from "../../infra/context.js";
import { createBodyLimitMiddleware, HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";

export function registerUploadRoutes(
  app: AppHono,
  {
    config, db, pictures, resolveWorkspaceContext, requireAttachmentsStore, resolveRequiredAttachmentScope
  }: {
    db: Pick<HubDatabase, "getThread">;
    pictures?: PictureReader;
    config: { attachmentsStorage?: Pick<AttachmentStorageOptions, "now"> };
    resolveWorkspaceContext: (workspaceId: string) => Pick<ResolvedWorkspaceContext, "workspace">;
    requireAttachmentsStore: () => Promise<AttachmentStorage>;
    resolveRequiredAttachmentScope: (c: Context, bodyScope?: { workspaceId?: unknown; threadId?: unknown }) => AttachmentScope;
  }
): void {
  app.get("/api/attachments/storage", async (c) => {
    const store = await requireAttachmentsStore();
    return c.json(store.getStorageSummary());
  });

  app.post("/api/attachments/uploads", async (c) => {
    const store = await requireAttachmentsStore();
    const body = await readJsonBody<{
      workspaceId?: unknown;
      threadId?: unknown;
      filename?: unknown;
      mimeType?: unknown;
      expectedBytes?: unknown;
      expectedSha256?: unknown;
      clientUploadKey?: unknown;
      chunkSize?: unknown;
    }>(c);
    const workspaceId = readOptionalString(body.workspaceId, "workspaceId");
    if (!workspaceId) {
      throw new HttpError(400, "workspaceId is required");
    }
    const threadId = readOptionalString(body.threadId, "threadId") ?? null;
    const { workspace } = resolveWorkspaceContext(workspaceId);
    if (threadId) {
      const thread = db.getThread(threadId);
      if (!thread || thread.workspaceId !== workspace.id) {
        throw new HttpError(403, "Thread does not belong to workspace");
      }
    }
    const filename = readOptionalString(body.filename, "filename") ?? "attachment";
    const mimeType = readOptionalString(body.mimeType, "mimeType");
    const expectedSha256 = readOptionalString(body.expectedSha256, "expectedSha256") ?? null;
    const clientUploadKey = readOptionalString(body.clientUploadKey, "clientUploadKey") ?? null;
    const chunkSize = typeof body.chunkSize === "number" ? body.chunkSize : undefined;
    const res = await store.initUpload({
      workspaceId: workspace.id,
      threadId,
      filename,
      mimeType,
      expectedBytes: Number(body.expectedBytes),
      expectedSha256,
      clientUploadKey,
      chunkSize
    });
    if (res.upload.declaredMime.startsWith("image/")) pictures?.wake();
    return c.json({ upload: res.upload, quota: res.quota, idempotent: res.idempotent }, res.idempotent ? 200 : 201);
  });

  app.get("/api/attachments/uploads/:id", async (c) => {
    const store = await requireAttachmentsStore();
    const scope = resolveRequiredAttachmentScope(c);
    const upload = store.getUpload(c.req.param("id"), scope);
    return c.json({ upload });
  });

  app.put(
    "/api/attachments/uploads/:id/chunks",
    async (_c, next) => {
      await requireAttachmentsStore();
      await next();
    },
    createBodyLimitMiddleware(ATTACHMENT_MAX_CHUNK_BYTES, { error: "Chunk exceeds maximum chunk size", code: "chunk_too_large" }),
    async (c) => {
      const store = await requireAttachmentsStore();
      const scope = resolveRequiredAttachmentScope(c);
      const rawOffset = c.req.header("x-upload-offset") ?? c.req.query("offset");
      if (rawOffset === undefined || rawOffset === "" || !/^\d+$/.test(rawOffset.trim())) {
        throw new HttpError(400, "Valid non-negative integer offset is required");
      }
      const offset = Number(rawOffset.trim());
      const chunk = Buffer.from(await c.req.arrayBuffer());
      const upload = await store.appendChunk(c.req.param("id"), offset, chunk, scope);
      return c.json({ upload });
    }
  );

  app.post("/api/attachments/uploads/:id/complete", async (c) => {
    const store = await requireAttachmentsStore();
    const body = await readJsonBody<{
      expectedSha256?: unknown;
      workspaceId?: unknown;
      threadId?: unknown;
    }>(c);
    const scope = resolveRequiredAttachmentScope(c, {
      workspaceId: body.workspaceId,
      threadId: body.threadId
    });
    const expectedSha256 = readOptionalString(body.expectedSha256, "expectedSha256") ?? null;
    const res = await store.completeUpload(c.req.param("id"), {
      expectedSha256,
      scope,
      onBeforePublish: async (partPath, upload) => {
        const outcome = await scanAttachmentFile(partPath, {
          filename: upload.filename,
          declaredMime: upload.declaredMime,
          now: config.attachmentsStorage?.now
        });
        if (outcome.rejected) {
          return {
            status: "deleted",
            safetyStatus: "blocked",
            detectedMime: outcome.report.detectedMime,
            safetyJson: JSON.stringify(outcome.report),
            reject: {
              status: outcome.rejectStatus ?? 415,
              code: outcome.rejectCode ?? "dangerous_file_rejected",
              message: outcome.rejectMessage ?? "Attachment rejected by safety scanner",
              details: {
                findings: outcome.report.findings,
                safetyReport: outcome.report
              }
            }
          };
        }
        return {
          status: outcome.blobStatus,
          safetyStatus: outcome.report.status,
          detectedMime: outcome.report.detectedMime,
          safetyJson: JSON.stringify(outcome.report)
        };
      }
    });
    const isPicture = store.getSafetyReport(res.blob.id, scope)?.detectedKind === "image";
    if (isPicture && res.blob.status === "ready") pictures?.prepareAhead(res.blob, scope);
    return c.json({
      attachment: res.blob,
      safetyReport: store.getSafetyReport(res.blob.id, scope),
      upload: res.upload,
      quota: res.quota,
      idempotent: res.idempotent
    });
  });

  app.delete("/api/attachments/uploads/:id", async (c) => {
    const store = await requireAttachmentsStore();
    const scope = resolveRequiredAttachmentScope(c);
    const upload = await store.abortUpload(c.req.param("id"), scope);
    return c.json({ upload });
  });
}
