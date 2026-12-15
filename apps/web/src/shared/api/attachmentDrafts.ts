import type {
  AttachmentDraftConflictRecord, AttachmentDraftConflictResolutionAction, AttachmentDraftItem, AttachmentDraftRecord
} from "@luka-ai-hub/core/attachments";
import { ApiError, apiJson } from "./client.ts";

// ---------------------------------------------------------------------------
// Attachment draft sync (PR 4 / ADR 0064)

export interface AttachmentDraftTargetInput {
  workspaceId: string;
  threadId?: string | null;
  preThreadKey?: string | null;
}

export interface AttachmentDraftStatePayload {
  draft: AttachmentDraftRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftImportPayload {
  outcome: "imported" | "unchanged" | "conflict_preserved" | "ignored_cleared";
  draft: AttachmentDraftRecord;
  conflict: AttachmentDraftConflictRecord | null;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftPromotePayload {
  promoted: boolean;
  draft: AttachmentDraftRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftResolveConflictPayload {
  draft: AttachmentDraftRecord;
  conflict: AttachmentDraftConflictRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftConflictErrorPayload {
  code: string;
  draft: AttachmentDraftRecord | null;
  conflict: AttachmentDraftConflictRecord | null;
  conflicts: AttachmentDraftConflictRecord[];
}

export class AttachmentDraftConflictError extends ApiError {
  readonly code = "draft_conflict";
  readonly draft: AttachmentDraftRecord | null;
  readonly conflict: AttachmentDraftConflictRecord | null;
  readonly conflicts: AttachmentDraftConflictRecord[];

  constructor(
    status: number,
    message: string,
    payload: AttachmentDraftConflictErrorPayload,
    body?: unknown
  ) {
    super(status, message, body);
    this.name = "AttachmentDraftConflictError";
    this.draft = payload.draft;
    this.conflict = payload.conflict;
    this.conflicts = payload.conflicts;
  }
}

export class AttachmentDraftAlreadySentError extends ApiError {
  readonly code = "draft_already_sent";
  readonly draft: AttachmentDraftRecord | null;
  readonly conflict: AttachmentDraftConflictRecord | null;
  readonly conflicts: AttachmentDraftConflictRecord[];

  constructor(
    status: number,
    message: string,
    payload: AttachmentDraftConflictErrorPayload,
    body?: unknown
  ) {
    super(status, message, body);
    this.name = "AttachmentDraftAlreadySentError";
    this.draft = payload.draft;
    this.conflict = payload.conflict;
    this.conflicts = payload.conflicts;
  }
}

function buildDraftTargetQuery(target: AttachmentDraftTargetInput): string {
  const q = new URLSearchParams({ workspaceId: target.workspaceId });
  if (target.threadId) q.set("threadId", target.threadId);
  if (target.preThreadKey) q.set("preThreadKey", target.preThreadKey);
  return q.toString();
}

function rethrowDraftError(err: unknown): never {
  if (
    err instanceof ApiError &&
    err.status === 409 &&
    err.body &&
    typeof err.body === "object" &&
    !Array.isArray(err.body)
  ) {
    const body = err.body as Record<string, unknown>;
    const payload: AttachmentDraftConflictErrorPayload = {
      code: typeof body.code === "string" ? body.code : "draft_conflict",
      draft: (body.draft as AttachmentDraftRecord | null | undefined) ?? null,
      conflict: (body.conflict as AttachmentDraftConflictRecord | null | undefined) ?? null,
      conflicts: Array.isArray(body.conflicts)
        ? (body.conflicts as AttachmentDraftConflictRecord[])
        : []
    };
    if (body.code === "draft_already_sent") {
      throw new AttachmentDraftAlreadySentError(err.status, err.message, payload, err.body);
    }
    if (body.code === "draft_conflict") {
      throw new AttachmentDraftConflictError(err.status, err.message, payload, err.body);
    }
  }
  throw err;
}

export async function fetchAttachmentDraft(
  target: AttachmentDraftTargetInput
): Promise<AttachmentDraftStatePayload> {
  return apiJson<AttachmentDraftStatePayload>(`/api/attachments/drafts?${buildDraftTargetQuery(target)}`);
}

export async function saveAttachmentDraft(input: {
  target: AttachmentDraftTargetInput;
  baseRevision: number;
  text: string;
  items: AttachmentDraftItem[];
  deviceId?: string | null;
}): Promise<AttachmentDraftStatePayload> {
  try {
    return await apiJson<AttachmentDraftStatePayload>("/api/attachments/drafts", {
      method: "PUT",
      body: JSON.stringify({
        workspaceId: input.target.workspaceId,
        threadId: input.target.threadId ?? undefined,
        preThreadKey: input.target.preThreadKey ?? undefined,
        baseRevision: input.baseRevision,
        text: input.text,
        items: input.items,
        ...(input.deviceId ? { deviceId: input.deviceId } : {})
      })
    });
  } catch (err) {
    rethrowDraftError(err);
  }
}

export async function importLegacyAttachmentDraft(input: {
  target: AttachmentDraftTargetInput;
  text: string;
  deviceId?: string | null;
}): Promise<AttachmentDraftImportPayload> {
  return apiJson<AttachmentDraftImportPayload>("/api/attachments/drafts/import", {
    method: "POST",
    body: JSON.stringify({
      workspaceId: input.target.workspaceId,
      threadId: input.target.threadId ?? undefined,
      preThreadKey: input.target.preThreadKey ?? undefined,
      text: input.text,
      ...(input.deviceId ? { deviceId: input.deviceId } : {})
    })
  });
}

export async function promotePreThreadAttachmentDraft(input: {
  workspaceId: string;
  preThreadKey: string;
  threadId: string;
  deviceId?: string | null;
}): Promise<AttachmentDraftPromotePayload> {
  return apiJson<AttachmentDraftPromotePayload>("/api/attachments/drafts/promote", {
    method: "POST",
    body: JSON.stringify({
      workspaceId: input.workspaceId,
      preThreadKey: input.preThreadKey,
      threadId: input.threadId,
      ...(input.deviceId ? { deviceId: input.deviceId } : {})
    })
  });
}

export async function resolveAttachmentDraftConflict(input: {
  target: AttachmentDraftTargetInput;
  conflictId: string;
  action: AttachmentDraftConflictResolutionAction;
  baseRevision?: number;
  mergedText?: string;
  mergedItems?: AttachmentDraftItem[];
  deviceId?: string | null;
}): Promise<AttachmentDraftResolveConflictPayload> {
  try {
    return await apiJson<AttachmentDraftResolveConflictPayload>(
      `/api/attachments/drafts/conflicts/${encodeURIComponent(input.conflictId)}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({
          workspaceId: input.target.workspaceId,
          threadId: input.target.threadId ?? undefined,
          preThreadKey: input.target.preThreadKey ?? undefined,
          action: input.action,
          ...(input.baseRevision !== undefined ? { baseRevision: input.baseRevision } : {}),
          ...(input.mergedText !== undefined ? { mergedText: input.mergedText } : {}),
          ...(input.mergedItems !== undefined ? { mergedItems: input.mergedItems } : {}),
          ...(input.deviceId ? { deviceId: input.deviceId } : {})
        })
      }
    );
  } catch (err) {
    rethrowDraftError(err);
  }
}

export async function clearAttachmentDraft(input: {
  target: AttachmentDraftTargetInput;
  reason?: "user_clear" | "sent";
  expectedRevision?: number;
  deviceId?: string | null;
}): Promise<AttachmentDraftStatePayload> {
  try {
    return await apiJson<AttachmentDraftStatePayload>("/api/attachments/drafts", {
      method: "DELETE",
      body: JSON.stringify({
        workspaceId: input.target.workspaceId,
        threadId: input.target.threadId ?? undefined,
        preThreadKey: input.target.preThreadKey ?? undefined,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.expectedRevision !== undefined ? { expectedRevision: input.expectedRevision } : {}),
        ...(input.deviceId ? { deviceId: input.deviceId } : {})
      })
    });
  } catch (err) {
    rethrowDraftError(err);
  }
}
