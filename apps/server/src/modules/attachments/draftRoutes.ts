import { isValidPreThreadKey, type AttachmentDraftConflictResolutionAction } from "@luka-ai-hub/core";
import type { Context } from "hono";
import type { AttachmentDraftStore } from "../../attachments/draftStore.js";
import { AttachmentStorageError, type AttachmentStorage } from "../../attachments/storage.js";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import type { HubDatabase } from "../../db.js";
import type { AppHono } from "../../infra/context.js";
import {
  HttpError, readJsonObjectBody, readOptionalNonNegInt, readOptionalString, readRequiredNonNegInt
} from "../../infra/http.js";

export function registerDraftRoutes(
  app: AppHono,
  {
    db, attachmentDrafts, resolveWorkspaceContext, requireAttachmentsStore
  }: {
    db: Pick<HubDatabase, "getThread">;
    attachmentDrafts?: AttachmentDraftStore;
    resolveWorkspaceContext: (workspaceId: string) => Pick<ResolvedWorkspaceContext, "workspace">;
    requireAttachmentsStore: () => Promise<AttachmentStorage>;
  }
): void {
  const requireAttachmentDraftsStore = async () => {
    await requireAttachmentsStore();
    if (!attachmentDrafts) {
      throw new HttpError(404, "Attachments feature is disabled");
    }
    return attachmentDrafts;
  };

  const resolveRequiredDraftTarget = (
    c: Context,
    bodyScope?: { workspaceId?: unknown; threadId?: unknown; preThreadKey?: unknown }
  ): { workspaceId: string; threadId: string | null; preThreadKey: string | null } => {
    const queryWorkspaceId = c.req.query("workspaceId")?.trim() || undefined;
    const queryThreadId = c.req.query("threadId")?.trim() || undefined;
    const queryPreThreadKey = c.req.query("preThreadKey")?.trim() || undefined;
    const bodyWorkspaceId = bodyScope ? readOptionalString(bodyScope.workspaceId, "workspaceId") : undefined;
    const bodyThreadId = bodyScope ? readOptionalString(bodyScope.threadId, "threadId") : undefined;
    const bodyPreThreadKey = bodyScope
      ? readOptionalString(bodyScope.preThreadKey, "preThreadKey")
      : undefined;

    if (queryWorkspaceId && bodyWorkspaceId && queryWorkspaceId !== bodyWorkspaceId) {
      throw new HttpError(400, "Conflicting workspaceId between query and request body");
    }
    if (queryThreadId && bodyThreadId && queryThreadId !== bodyThreadId) {
      throw new HttpError(400, "Conflicting threadId between query and request body");
    }
    if (queryPreThreadKey && bodyPreThreadKey && queryPreThreadKey !== bodyPreThreadKey) {
      throw new HttpError(400, "Conflicting preThreadKey between query and request body");
    }

    const workspaceId = bodyWorkspaceId ?? queryWorkspaceId;
    const threadId = bodyThreadId ?? queryThreadId;
    const preThreadKey = bodyPreThreadKey ?? queryPreThreadKey;

    if (threadId && preThreadKey) {
      throw new HttpError(400, "Specify either threadId or preThreadKey, not both");
    }
    if (!workspaceId && !threadId) {
      throw new HttpError(400, "workspaceId or threadId is required");
    }
    if (!threadId && !preThreadKey) {
      throw new HttpError(400, "threadId or preThreadKey is required");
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
    } else if (preThreadKey && !isValidPreThreadKey(preThreadKey)) {
      throw new AttachmentStorageError(400, "invalid_pre_thread_key", "Invalid preThreadKey");
    }

    const { workspace } = resolveWorkspaceContext(resolvedWorkspaceId!);
    return {
      workspaceId: workspace.id,
      threadId: threadId ?? null,
      preThreadKey: preThreadKey ?? null
    };
  };

  app.get("/api/attachments/drafts", async (c) => {
    const drafts = await requireAttachmentDraftsStore();
    const target = resolveRequiredDraftTarget(c);
    return c.json(drafts.getDraft(target));
  });

  app.put("/api/attachments/drafts", async (c) => {
    const drafts = await requireAttachmentDraftsStore();
    const body = await readJsonObjectBody(c);
    const target = resolveRequiredDraftTarget(c, body);
    let baseRevision: number;
    try {
      baseRevision = readRequiredNonNegInt(body.baseRevision, "baseRevision");
    } catch (err) {
      throw new AttachmentStorageError(
        400,
        "invalid_revision",
        err instanceof Error ? err.message : "baseRevision must be a non-negative integer"
      );
    }
    if (body.text !== undefined && typeof body.text !== "string") {
      throw new HttpError(400, "text must be a string");
    }
    const text = typeof body.text === "string" ? body.text : "";
    const items = body.items === undefined ? [] : body.items;
    if (!Array.isArray(items)) {
      throw new AttachmentStorageError(400, "invalid_items", "Draft items must be an array");
    }
    const deviceId = readOptionalString(body.deviceId, "deviceId") ?? null;
    return c.json(drafts.saveDraft({ target, baseRevision, text, items, deviceId }));
  });

  app.post("/api/attachments/drafts/import", async (c) => {
    const drafts = await requireAttachmentDraftsStore();
    const body = await readJsonObjectBody(c);
    const target = resolveRequiredDraftTarget(c, body);
    if (typeof body.text !== "string") {
      throw new HttpError(400, "text must be a string");
    }
    const deviceId = readOptionalString(body.deviceId, "deviceId") ?? null;
    return c.json(drafts.importLegacyDraft({ target, text: body.text, deviceId }));
  });

  app.post("/api/attachments/drafts/promote", async (c) => {
    const drafts = await requireAttachmentDraftsStore();
    const body = await readJsonObjectBody(c);
    const workspaceId = readOptionalString(body.workspaceId, "workspaceId");
    const preThreadKey = readOptionalString(body.preThreadKey, "preThreadKey");
    const threadId = readOptionalString(body.threadId, "threadId");
    if (!preThreadKey) {
      throw new HttpError(400, "preThreadKey is required");
    }
    if (!isValidPreThreadKey(preThreadKey)) {
      throw new AttachmentStorageError(400, "invalid_pre_thread_key", "Invalid preThreadKey");
    }
    if (!threadId) {
      throw new HttpError(400, "threadId is required");
    }
    const thread = db.getThread(threadId);
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${threadId}`);
    }
    if (workspaceId && thread.workspaceId !== workspaceId) {
      throw new HttpError(403, "Thread does not belong to workspace");
    }
    const { workspace } = resolveWorkspaceContext(workspaceId ?? thread.workspaceId);
    const deviceId = readOptionalString(body.deviceId, "deviceId") ?? null;
    return c.json(
      drafts.promotePreThreadDraft({
        workspaceId: workspace.id,
        preThreadKey,
        threadId: thread.id,
        deviceId
      })
    );
  });

  app.post("/api/attachments/drafts/conflicts/:conflictId/resolve", async (c) => {
    const drafts = await requireAttachmentDraftsStore();
    const body = await readJsonObjectBody(c);
    const target = resolveRequiredDraftTarget(c, body);
    const actionRaw = readOptionalString(body.action, "action");
    if (actionRaw !== "keep_current" && actionRaw !== "use_conflict" && actionRaw !== "merge") {
      throw new AttachmentStorageError(
        400,
        "invalid_conflict_action",
        "action must be 'keep_current', 'use_conflict', or 'merge'"
      );
    }
    let baseRevision: number | undefined;
    try {
      baseRevision = readOptionalNonNegInt(body.baseRevision, "baseRevision");
    } catch (err) {
      throw new AttachmentStorageError(
        400,
        "invalid_revision",
        err instanceof Error ? err.message : "baseRevision must be a non-negative integer"
      );
    }
    let mergedText: string | undefined;
    if (body.mergedText !== undefined) {
      if (typeof body.mergedText !== "string") {
        throw new HttpError(400, "mergedText must be a string");
      }
      mergedText = body.mergedText;
    }
    let mergedItems: unknown[] | undefined;
    if (body.mergedItems !== undefined) {
      if (!Array.isArray(body.mergedItems)) {
        throw new AttachmentStorageError(400, "invalid_items", "mergedItems must be an array");
      }
      mergedItems = body.mergedItems;
    }
    const deviceId = readOptionalString(body.deviceId, "deviceId") ?? null;
    return c.json(
      drafts.resolveConflict({
        target,
        conflictId: c.req.param("conflictId"),
        action: actionRaw as AttachmentDraftConflictResolutionAction,
        baseRevision,
        mergedText,
        mergedItems,
        deviceId
      })
    );
  });

  app.delete("/api/attachments/drafts", async (c) => {
    const drafts = await requireAttachmentDraftsStore();
    const body = await readJsonObjectBody(c);
    const target = resolveRequiredDraftTarget(c, body);
    const reasonRaw = readOptionalString(body.reason, "reason") ?? c.req.query("reason")?.trim();
    if (reasonRaw && reasonRaw !== "user_clear" && reasonRaw !== "sent") {
      throw new HttpError(400, "reason must be 'user_clear' or 'sent'");
    }
    let expectedRevision: number | undefined;
    if (body.expectedRevision !== undefined) {
      try {
        expectedRevision = readOptionalNonNegInt(body.expectedRevision, "expectedRevision");
      } catch (err) {
        throw new AttachmentStorageError(
          400,
          "invalid_revision",
          err instanceof Error ? err.message : "expectedRevision must be a non-negative integer"
        );
      }
    } else {
      const qRev = c.req.query("expectedRevision");
      if (qRev !== undefined && qRev !== "") {
        if (!/^\d+$/.test(qRev.trim())) {
          throw new AttachmentStorageError(
            400,
            "invalid_revision",
            "expectedRevision must be a non-negative integer"
          );
        }
        expectedRevision = Number(qRev.trim());
      }
    }
    const deviceId = readOptionalString(body.deviceId, "deviceId") ?? null;
    return c.json(
      drafts.clearDraft({
        target,
        reason: reasonRaw === "sent" ? "sent" : "user_clear",
        expectedRevision,
        deviceId
      })
    );
  });
}
