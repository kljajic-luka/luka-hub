import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  ATTACHMENT_DESTINATION_MODES,
  ATTACHMENT_DRAFT_ITEM_STATES,
  ATTACHMENT_DRAFT_RESIZE_PRESETS,
  ATTACHMENT_DRAFT_SELECTION_MODES,
  ATTACHMENT_MAX_DRAFT_TEXT_CHARS,
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  ATTACHMENT_MAX_FILE_BYTES,
  ATTACHMENT_MAX_MESSAGE_BYTES,
  isValidAttachmentId,
  isValidDraftConflictId,
  isValidPreThreadKey,
  isValidUploadId,
  isVideoMimeOrFilename,
  normalizeAttachmentMimeType,
  safeAttachmentResponseMimeType,
  sanitizeAttachmentFilename,
  type AttachmentBlobStatus,
  type AttachmentBlobSummary,
  type AttachmentDestinationMode,
  type AttachmentDraftConflictRecord,
  type AttachmentDraftConflictResolutionAction,
  type AttachmentDraftConflictSource,
  type AttachmentDraftConflictStatus,
  type AttachmentDraftItem,
  type AttachmentDraftItemState,
  type AttachmentDraftRecord,
  type AttachmentDraftSelection,
  type AttachmentUploadRecord
} from "@luka-ai-hub/core";
import { AttachmentStorage, AttachmentStorageError, type AttachmentScope } from "./storage.js";

export const ATTACHMENT_DRAFTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS attachment_drafts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    thread_id TEXT,
    pre_thread_key TEXT,
    revision INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL DEFAULT '',
    items_json TEXT NOT NULL DEFAULT '[]',
    updated_by_device TEXT,
    cleared_at_revision INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK ((thread_id IS NOT NULL AND pre_thread_key IS NULL) OR (thread_id IS NULL AND pre_thread_key IS NOT NULL))
  ) STRICT;

  CREATE UNIQUE INDEX IF NOT EXISTS idx_attachment_drafts_ws_thread
    ON attachment_drafts(workspace_id, thread_id) WHERE thread_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_attachment_drafts_ws_ptk
    ON attachment_drafts(workspace_id, pre_thread_key) WHERE thread_id IS NULL;
  CREATE INDEX IF NOT EXISTS idx_attachment_drafts_thread
    ON attachment_drafts(thread_id);

  CREATE TABLE IF NOT EXISTS attachment_draft_conflicts (
    id TEXT PRIMARY KEY,
    draft_id TEXT NOT NULL REFERENCES attachment_drafts(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    thread_id TEXT,
    pre_thread_key TEXT,
    base_revision INTEGER NOT NULL,
    server_revision INTEGER NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('concurrent_edit', 'legacy_import', 'post_send')),
    device_id TEXT,
    text TEXT NOT NULL DEFAULT '',
    items_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved')),
    created_at TEXT NOT NULL,
    resolved_at TEXT
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_attachment_draft_conflicts_draft_status
    ON attachment_draft_conflicts(draft_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_attachment_draft_conflicts_thread
    ON attachment_draft_conflicts(thread_id);
  CREATE INDEX IF NOT EXISTS idx_attachment_draft_conflicts_ws
    ON attachment_draft_conflicts(workspace_id);
`;

export interface AttachmentDraftTargetInput {
  workspaceId: string;
  threadId?: string | null;
  preThreadKey?: string | null;
}

export interface AttachmentDraftTarget {
  workspaceId: string;
  threadId: string | null;
  preThreadKey: string | null;
}

export interface AttachmentDraftStoreOptions {
  db: DatabaseSync;
  withWriteTx: <T>(fn: () => T) => T;
  storage: AttachmentStorage;
  now?: () => number;
  maxFiles?: number;
  maxFileBytes?: number;
  maxMessageBytes?: number;
}

export interface AttachmentDraftStateResult {
  draft: AttachmentDraftRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftSaveInput {
  target: AttachmentDraftTargetInput;
  baseRevision: number;
  text: string;
  items: unknown[];
  deviceId?: string | null;
}

export interface AttachmentDraftImportInput {
  target: AttachmentDraftTargetInput;
  text: string;
  deviceId?: string | null;
}

export interface AttachmentDraftImportResult {
  outcome: "imported" | "unchanged" | "conflict_preserved" | "ignored_cleared";
  draft: AttachmentDraftRecord;
  conflict: AttachmentDraftConflictRecord | null;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftPromoteInput {
  workspaceId: string;
  preThreadKey: string;
  threadId: string;
  deviceId?: string | null;
}

export interface AttachmentDraftPromoteResult {
  promoted: boolean;
  draft: AttachmentDraftRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftResolveConflictInput {
  target: AttachmentDraftTargetInput;
  conflictId: string;
  action: AttachmentDraftConflictResolutionAction;
  baseRevision?: number;
  mergedText?: string;
  mergedItems?: unknown[];
  deviceId?: string | null;
}

export interface AttachmentDraftResolveConflictResult {
  draft: AttachmentDraftRecord;
  conflict: AttachmentDraftConflictRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftClearInput {
  target: AttachmentDraftTargetInput;
  reason?: "user_clear" | "sent";
  expectedRevision?: number;
  deviceId?: string | null;
}

interface DraftRow {
  id: string;
  workspace_id: string;
  thread_id: string | null;
  pre_thread_key: string | null;
  revision: number;
  text: string;
  items_json: string;
  updated_by_device: string | null;
  cleared_at_revision: number | null;
  created_at: string;
  updated_at: string;
}

interface ConflictRow {
  id: string;
  draft_id: string;
  workspace_id: string;
  thread_id: string | null;
  pre_thread_key: string | null;
  base_revision: number;
  server_revision: number;
  source: AttachmentDraftConflictSource;
  device_id: string | null;
  text: string;
  items_json: string;
  status: AttachmentDraftConflictStatus;
  created_at: string;
  resolved_at: string | null;
}

type TxConflictOutcome<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      details: Record<string, unknown>;
    };

const LOCAL_ONLY_STATES = new Set<AttachmentDraftItemState>([
  "pending_local",
  "paused",
  "needs_reselect",
  "error"
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mapBlobStatusToDraftItemState(status: AttachmentBlobStatus): AttachmentDraftItemState {
  if (status === "ready") return "ready";
  if (status === "quarantined") return "quarantined";
  if (status === "blocked") return "blocked";
  if (status === "redacted") return "redacted";
  return "needs_reselect";
}

function cleanDeviceId(deviceId: string | null | undefined): string | null {
  if (deviceId === undefined || deviceId === null) return null;
  if (typeof deviceId !== "string") {
    throw new AttachmentStorageError(400, "invalid_device_id", "deviceId must be a string");
  }
  const trimmed = deviceId.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 128);
}

function validateDraftText(text: unknown): string {
  if (typeof text !== "string") {
    throw new AttachmentStorageError(400, "invalid_draft_text", "Draft text must be a string");
  }
  if (text.length > ATTACHMENT_MAX_DRAFT_TEXT_CHARS) {
    throw new AttachmentStorageError(
      400,
      "draft_text_too_large",
      `Draft text exceeds maximum length of ${ATTACHMENT_MAX_DRAFT_TEXT_CHARS} characters`
    );
  }
  return text;
}

function normalizeSelection(raw: unknown, strict: boolean): AttachmentDraftSelection | null {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) {
    if (strict) {
      throw new AttachmentStorageError(400, "invalid_selection", "Item selection must be an object");
    }
    return null;
  }

  const out: AttachmentDraftSelection = {};
  if (raw.pages !== undefined && raw.pages !== null) {
    if (!Array.isArray(raw.pages)) {
      if (strict) {
        throw new AttachmentStorageError(400, "invalid_selection", "selection.pages must be an array");
      }
    } else {
      const seen = new Set<number>();
      const pages: number[] = [];
      for (const entry of raw.pages) {
        if (!Number.isSafeInteger(entry) || entry < 1) {
          if (strict) {
            throw new AttachmentStorageError(
              400,
              "invalid_selection",
              "selection.pages must contain positive integers"
            );
          }
          continue;
        }
        if (!seen.has(entry) && pages.length < 500) {
          seen.add(entry);
          pages.push(entry);
        }
      }
      if (pages.length > 0) out.pages = pages;
    }
  }

  if (raw.pageRange !== undefined && raw.pageRange !== null) {
    if (typeof raw.pageRange !== "string") {
      if (strict) {
        throw new AttachmentStorageError(400, "invalid_selection", "selection.pageRange must be a string");
      }
    } else {
      const trimmed = raw.pageRange.trim();
      if (trimmed.length > 128) {
        if (strict) {
          throw new AttachmentStorageError(400, "invalid_selection", "selection.pageRange is too long");
        }
      } else if (trimmed) {
        out.pageRange = trimmed;
      }
    }
  }

  if (raw.resizePreset !== undefined && raw.resizePreset !== null) {
    if (
      typeof raw.resizePreset !== "string" ||
      !(ATTACHMENT_DRAFT_RESIZE_PRESETS as readonly string[]).includes(raw.resizePreset)
    ) {
      if (strict) {
        throw new AttachmentStorageError(400, "invalid_selection", "Invalid selection.resizePreset");
      }
    } else {
      out.resizePreset = raw.resizePreset as AttachmentDraftSelection["resizePreset"];
    }
  }

  if (raw.mode !== undefined && raw.mode !== null) {
    if (
      typeof raw.mode !== "string" ||
      !(ATTACHMENT_DRAFT_SELECTION_MODES as readonly string[]).includes(raw.mode)
    ) {
      if (strict) {
        throw new AttachmentStorageError(400, "invalid_selection", "Invalid selection.mode");
      }
    } else {
      out.mode = raw.mode as AttachmentDraftSelection["mode"];
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}

/** What he can change about a file. Names, sizes and states follow from the stored file. */
function sameItems(a: readonly AttachmentDraftItem[], b: readonly AttachmentDraftItem[]): boolean {
  const key = (item: AttachmentDraftItem) =>
    JSON.stringify([
      item.clientItemId, item.attachmentId, item.uploadId, item.state, item.acknowledgedBytes, item.filename,
      item.destination, item.workspaceRelPath, item.selection, item.statusNote ?? null
    ]);
  return a.length === b.length && a.every((item, index) => key(item) === key(b[index]!));
}

function toStorageScope(target: AttachmentDraftTarget): AttachmentScope {
  return target.threadId
    ? { workspaceId: target.workspaceId, threadId: target.threadId }
    : { workspaceId: target.workspaceId };
}

function maxNullableInt(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

export class AttachmentDraftStore {
  private readonly db: DatabaseSync;
  private readonly withWriteTx: <T>(fn: () => T) => T;
  private readonly storage: AttachmentStorage;
  private readonly now: () => number;
  readonly maxFiles: number;
  readonly maxFileBytes: number;
  readonly maxMessageBytes: number;

  constructor(opts: AttachmentDraftStoreOptions) {
    this.db = opts.db;
    this.withWriteTx = opts.withWriteTx;
    this.storage = opts.storage;
    this.now = opts.now ?? (() => Date.now());
    this.maxFiles = opts.maxFiles ?? ATTACHMENT_MAX_FILES_PER_MESSAGE;
    this.maxFileBytes = opts.maxFileBytes ?? ATTACHMENT_MAX_FILE_BYTES;
    this.maxMessageBytes = opts.maxMessageBytes ?? ATTACHMENT_MAX_MESSAGE_BYTES;
  }

  private normalizeTarget(input: AttachmentDraftTargetInput): AttachmentDraftTarget {
    const workspaceId = typeof input.workspaceId === "string" ? input.workspaceId.trim() : "";
    if (!workspaceId) {
      throw new AttachmentStorageError(400, "workspace_required", "workspaceId is required");
    }
    const rawThread =
      input.threadId === undefined || input.threadId === null
        ? null
        : typeof input.threadId === "string"
          ? input.threadId.trim() || null
          : null;
    if (input.threadId !== undefined && input.threadId !== null && typeof input.threadId !== "string") {
      throw new AttachmentStorageError(400, "invalid_thread_id", "threadId must be a string");
    }
    const rawPreThread =
      input.preThreadKey === undefined || input.preThreadKey === null
        ? null
        : typeof input.preThreadKey === "string"
          ? input.preThreadKey.trim() || null
          : null;
    if (
      input.preThreadKey !== undefined &&
      input.preThreadKey !== null &&
      typeof input.preThreadKey !== "string"
    ) {
      throw new AttachmentStorageError(400, "invalid_pre_thread_key", "preThreadKey must be a string");
    }

    if (rawThread && rawPreThread) {
      throw new AttachmentStorageError(
        400,
        "ambiguous_draft_target",
        "Specify either threadId or preThreadKey, not both"
      );
    }
    if (!rawThread && !rawPreThread) {
      throw new AttachmentStorageError(
        400,
        "draft_target_required",
        "threadId or preThreadKey is required"
      );
    }
    if (rawPreThread && !isValidPreThreadKey(rawPreThread)) {
      throw new AttachmentStorageError(400, "invalid_pre_thread_key", "Invalid preThreadKey format");
    }

    return {
      workspaceId,
      threadId: rawThread,
      preThreadKey: rawPreThread
    };
  }

  private matchesExactScope(
    resource: { workspaceId: string; threadId: string | null },
    target: AttachmentDraftTarget
  ): boolean {
    if (resource.workspaceId !== target.workspaceId) return false;
    return target.threadId === null
      ? resource.threadId === null
      : resource.threadId === target.threadId;
  }

  private assertExactScope(
    resource: { workspaceId: string; threadId: string | null },
    target: AttachmentDraftTarget
  ): void {
    if (resource.workspaceId !== target.workspaceId) {
      throw new AttachmentStorageError(
        403,
        "forbidden_workspace",
        "Attachment belongs to another workspace"
      );
    }
    if (target.threadId === null) {
      if (resource.threadId !== null) {
        throw new AttachmentStorageError(
          403,
          "forbidden_thread",
          "Thread-scoped attachment cannot be referenced by a pre-thread draft"
        );
      }
    } else if (resource.threadId !== target.threadId) {
      throw new AttachmentStorageError(
        403,
        "forbidden_thread",
        "Attachment belongs to another thread"
      );
    }
  }

  private tryGetBlobInScope(
    attachmentId: string,
    target: AttachmentDraftTarget
  ): AttachmentBlobSummary | null {
    if (!isValidAttachmentId(attachmentId)) return null;
    try {
      const blob = this.storage.getBlob(attachmentId, toStorageScope(target));
      return this.matchesExactScope(blob, target) ? blob : null;
    } catch {
      return null;
    }
  }

  private tryGetUploadInScope(
    uploadId: string,
    target: AttachmentDraftTarget
  ): AttachmentUploadRecord | null {
    if (!isValidUploadId(uploadId)) return null;
    try {
      const upload = this.storage.getUpload(uploadId, toStorageScope(target));
      return this.matchesExactScope(upload, target) ? upload : null;
    } catch {
      return null;
    }
  }

  private hydrateItemFromServer(
    item: AttachmentDraftItem,
    target: AttachmentDraftTarget
  ): AttachmentDraftItem {
    const cleanFilename = sanitizeAttachmentFilename(item.filename || "attachment");
    const cleanMime = safeAttachmentResponseMimeType(item.mimeType);
    const cleanSelection = normalizeSelection(item.selection, false);
    const cleanDestination: AttachmentDestinationMode =
      item.destination === "workspace_copy" ? "workspace_copy" : "agent_only";
    const cleanWorkspaceRelPath =
      typeof item.workspaceRelPath === "string" &&
      !item.workspaceRelPath.includes("\0") &&
      item.workspaceRelPath.trim()
        ? item.workspaceRelPath.trim().slice(0, 512)
        : null;
    const cleanNote =
      typeof item.statusNote === "string" && item.statusNote.trim()
        ? item.statusNote.trim().slice(0, 512)
        : null;

    if (item.attachmentId) {
      const blob = this.tryGetBlobInScope(item.attachmentId, target);
      if (!blob) {
        return {
          clientItemId: item.clientItemId,
          attachmentId: null,
          uploadId: null,
          filename: cleanFilename,
          mimeType: cleanMime,
          sizeBytes: Number.isSafeInteger(item.sizeBytes) && item.sizeBytes >= 0 ? item.sizeBytes : 0,
          acknowledgedBytes: 0,
          state: "needs_reselect",
          destination: cleanDestination,
          workspaceRelPath: cleanWorkspaceRelPath,
          selection: cleanSelection,
          statusNote: cleanNote ?? "Attachment is no longer available on server; reselect file.",
          safetyStatus: null,
          sha256: null
        };
      }
      let validUploadId: string | null = null;
      if (item.uploadId) {
        const upload = this.tryGetUploadInScope(item.uploadId, target);
        if (upload && upload.attachmentId === blob.id) {
          validUploadId = upload.id;
        }
      }
      return {
        clientItemId: item.clientItemId,
        attachmentId: blob.id,
        uploadId: validUploadId,
        filename: blob.filename,
        mimeType: blob.declaredMime,
        sizeBytes: blob.sizeBytes,
        acknowledgedBytes: blob.sizeBytes,
        state: mapBlobStatusToDraftItemState(blob.status),
        destination: cleanDestination,
        workspaceRelPath: cleanWorkspaceRelPath,
        selection: cleanSelection,
        statusNote: cleanNote,
        safetyStatus: blob.safetyStatus,
        sha256: blob.sha256
      };
    }

    if (item.uploadId) {
      const upload = this.tryGetUploadInScope(item.uploadId, target);
      if (!upload) {
        return {
          clientItemId: item.clientItemId,
          attachmentId: null,
          uploadId: null,
          filename: cleanFilename,
          mimeType: cleanMime,
          sizeBytes: Number.isSafeInteger(item.sizeBytes) && item.sizeBytes >= 0 ? item.sizeBytes : 0,
          acknowledgedBytes: 0,
          state: "needs_reselect",
          destination: cleanDestination,
          workspaceRelPath: cleanWorkspaceRelPath,
          selection: cleanSelection,
          statusNote: cleanNote ?? "Upload expired or is unavailable; reselect file.",
          safetyStatus: null,
          sha256: null
        };
      }
      if (upload.state === "completed") {
        const blob = this.tryGetBlobInScope(upload.attachmentId, target);
        if (!blob) {
          return {
            clientItemId: item.clientItemId,
            attachmentId: null,
            uploadId: null,
            filename: upload.filename,
            mimeType: upload.declaredMime,
            sizeBytes: upload.expectedBytes,
            acknowledgedBytes: 0,
            state: "needs_reselect",
            destination: cleanDestination,
            workspaceRelPath: cleanWorkspaceRelPath,
            selection: cleanSelection,
            statusNote: cleanNote ?? "Attachment was purged; reselect file.",
            safetyStatus: null,
            sha256: null
          };
        }
        return {
          clientItemId: item.clientItemId,
          attachmentId: blob.id,
          uploadId: upload.id,
          filename: blob.filename,
          mimeType: blob.declaredMime,
          sizeBytes: blob.sizeBytes,
          acknowledgedBytes: blob.sizeBytes,
          state: mapBlobStatusToDraftItemState(blob.status),
          destination: cleanDestination,
          workspaceRelPath: cleanWorkspaceRelPath,
          selection: cleanSelection,
          statusNote: cleanNote,
          safetyStatus: blob.safetyStatus,
          sha256: blob.sha256
        };
      }
      if (upload.state === "uploading" || upload.state === "finalizing") {
        return {
          clientItemId: item.clientItemId,
          attachmentId: null,
          uploadId: upload.id,
          filename: upload.filename,
          mimeType: upload.declaredMime,
          sizeBytes: upload.expectedBytes,
          acknowledgedBytes: upload.receivedBytes,
          state: item.state === "paused" ? "paused" : "uploading",
          destination: cleanDestination,
          workspaceRelPath: cleanWorkspaceRelPath,
          selection: cleanSelection,
          statusNote: cleanNote,
          safetyStatus: null,
          sha256: null
        };
      }
      return {
        clientItemId: item.clientItemId,
        attachmentId: null,
        uploadId: null,
        filename: upload.filename,
        mimeType: upload.declaredMime,
        sizeBytes: upload.expectedBytes,
        acknowledgedBytes: 0,
        state: "needs_reselect",
        destination: cleanDestination,
        workspaceRelPath: cleanWorkspaceRelPath,
        selection: cleanSelection,
        statusNote: cleanNote ?? "Upload was aborted or expired; reselect file.",
        safetyStatus: null,
        sha256: null
      };
    }

    const localState: AttachmentDraftItemState = LOCAL_ONLY_STATES.has(item.state)
      ? item.state
      : "pending_local";
    return {
      clientItemId: item.clientItemId,
      attachmentId: null,
      uploadId: null,
      filename: cleanFilename,
      mimeType: cleanMime,
      sizeBytes: Number.isSafeInteger(item.sizeBytes) && item.sizeBytes >= 0 ? item.sizeBytes : 0,
      acknowledgedBytes: 0,
      state: localState,
      destination: cleanDestination,
      workspaceRelPath: cleanWorkspaceRelPath,
      selection: cleanSelection,
      statusNote: cleanNote,
      safetyStatus: null,
      sha256: null
    };
  }

  private parseRawStoredItems(itemsJson: string): AttachmentDraftItem[] {
    try {
      const parsed: unknown = JSON.parse(itemsJson);
      if (!Array.isArray(parsed)) return [];
      const out: AttachmentDraftItem[] = [];
      for (const entry of parsed) {
        if (!isPlainObject(entry)) continue;
        const clientItemId =
          typeof entry.clientItemId === "string" && entry.clientItemId.trim()
            ? entry.clientItemId.trim()
            : `itm_${randomUUID().replace(/-/g, "")}`;
        out.push({
          clientItemId,
          attachmentId:
            typeof entry.attachmentId === "string" && entry.attachmentId.trim()
              ? entry.attachmentId.trim()
              : null,
          uploadId:
            typeof entry.uploadId === "string" && entry.uploadId.trim()
              ? entry.uploadId.trim()
              : null,
          filename: typeof entry.filename === "string" ? entry.filename : "attachment",
          mimeType: typeof entry.mimeType === "string" ? entry.mimeType : "application/octet-stream",
          sizeBytes:
            typeof entry.sizeBytes === "number" && Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes >= 0
              ? entry.sizeBytes
              : 0,
          acknowledgedBytes:
            typeof entry.acknowledgedBytes === "number" &&
            Number.isSafeInteger(entry.acknowledgedBytes) &&
            entry.acknowledgedBytes >= 0
              ? entry.acknowledgedBytes
              : 0,
          state:
            typeof entry.state === "string" &&
            (ATTACHMENT_DRAFT_ITEM_STATES as readonly string[]).includes(entry.state)
              ? (entry.state as AttachmentDraftItemState)
              : "pending_local",
          destination: entry.destination === "workspace_copy" ? "workspace_copy" : "agent_only",
          workspaceRelPath: typeof entry.workspaceRelPath === "string" ? entry.workspaceRelPath : null,
          selection: normalizeSelection(entry.selection, false),
          statusNote: typeof entry.statusNote === "string" ? entry.statusNote : null,
          safetyStatus: null,
          sha256: null
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  private parseStoredItems(itemsJson: string, target: AttachmentDraftTarget): AttachmentDraftItem[] {
    return this.parseRawStoredItems(itemsJson).map((item) => this.hydrateItemFromServer(item, target));
  }

  private validateIncomingItems(
    rawItems: unknown,
    target: AttachmentDraftTarget
  ): AttachmentDraftItem[] {
    if (!Array.isArray(rawItems)) {
      throw new AttachmentStorageError(400, "invalid_items", "Draft items must be an array");
    }
    if (rawItems.length > this.maxFiles) {
      throw new AttachmentStorageError(
        400,
        "too_many_files",
        `Draft cannot include more than ${this.maxFiles} files`,
        { maxFiles: this.maxFiles, count: rawItems.length }
      );
    }

    const fullScope = toStorageScope(target);
    const seenClientIds = new Set<string>();
    const validated: AttachmentDraftItem[] = [];
    let totalBytes = 0;

    for (const raw of rawItems) {
      if (!isPlainObject(raw)) {
        throw new AttachmentStorageError(400, "invalid_draft_item", "Each draft item must be an object");
      }

      const clientItemId = typeof raw.clientItemId === "string" ? raw.clientItemId.trim() : "";
      if (!clientItemId || clientItemId.length > 128) {
        throw new AttachmentStorageError(
          400,
          "invalid_client_item_id",
          "Each draft item requires a non-empty clientItemId (<= 128 chars)"
        );
      }
      if (seenClientIds.has(clientItemId)) {
        throw new AttachmentStorageError(
          400,
          "duplicate_client_item_id",
          `Duplicate clientItemId: ${clientItemId}`
        );
      }
      seenClientIds.add(clientItemId);

      const rawFilename =
        typeof raw.filename === "string" && raw.filename.trim() ? raw.filename : "attachment";
      const filename = sanitizeAttachmentFilename(rawFilename);

      let declaredMime: string;
      try {
        declaredMime = normalizeAttachmentMimeType(
          raw.mimeType === undefined || raw.mimeType === null
            ? undefined
            : typeof raw.mimeType === "string"
              ? raw.mimeType
              : "__invalid__"
        );
      } catch (err) {
        throw new AttachmentStorageError(
          400,
          "invalid_mime_type",
          err instanceof Error ? err.message : "Invalid MIME type"
        );
      }

      if (isVideoMimeOrFilename(declaredMime, filename)) {
        throw new AttachmentStorageError(
          415,
          "video_not_supported",
          "Video attachments are not supported"
        );
      }

      const destinationRaw = raw.destination ?? "agent_only";
      if (
        typeof destinationRaw !== "string" ||
        !(ATTACHMENT_DESTINATION_MODES as readonly string[]).includes(destinationRaw)
      ) {
        throw new AttachmentStorageError(
          400,
          "invalid_destination",
          "destination must be 'agent_only' or 'workspace_copy'"
        );
      }
      const destination = destinationRaw as AttachmentDestinationMode;

      let workspaceRelPath: string | null = null;
      if (raw.workspaceRelPath !== undefined && raw.workspaceRelPath !== null) {
        if (typeof raw.workspaceRelPath !== "string") {
          throw new AttachmentStorageError(
            400,
            "invalid_workspace_rel_path",
            "workspaceRelPath must be a string or null"
          );
        }
        const trimmedPath = raw.workspaceRelPath.trim();
        if (trimmedPath.includes("\0") || trimmedPath.length > 512) {
          throw new AttachmentStorageError(
            400,
            "invalid_workspace_rel_path",
            "Invalid workspaceRelPath"
          );
        }
        workspaceRelPath = trimmedPath || null;
      }

      const selection = normalizeSelection(raw.selection, true);

      let statusNote: string | null = null;
      if (raw.statusNote !== undefined && raw.statusNote !== null) {
        if (typeof raw.statusNote !== "string") {
          throw new AttachmentStorageError(400, "invalid_status_note", "statusNote must be a string");
        }
        statusNote = raw.statusNote.trim().slice(0, 512) || null;
      }

      let rawSize = 0;
      if (raw.sizeBytes !== undefined && raw.sizeBytes !== null) {
        if (typeof raw.sizeBytes !== "number" || !Number.isSafeInteger(raw.sizeBytes) || raw.sizeBytes < 0) {
          throw new AttachmentStorageError(
            400,
            "invalid_size",
            "sizeBytes must be a non-negative safe integer"
          );
        }
        rawSize = raw.sizeBytes;
      }
      if (rawSize > this.maxFileBytes) {
        throw new AttachmentStorageError(
          413,
          "file_too_large",
          `File exceeds maximum size of ${this.maxFileBytes} bytes`,
          { maxFileBytes: this.maxFileBytes, sizeBytes: rawSize }
        );
      }

      let rawUploadId: string | null = null;
      if (raw.uploadId !== undefined && raw.uploadId !== null && raw.uploadId !== "") {
        if (typeof raw.uploadId !== "string" || !isValidUploadId(raw.uploadId.trim())) {
          throw new AttachmentStorageError(400, "invalid_upload_id", "Invalid uploadId");
        }
        rawUploadId = raw.uploadId.trim();
      }

      let rawAttachmentId: string | null = null;
      if (raw.attachmentId !== undefined && raw.attachmentId !== null && raw.attachmentId !== "") {
        if (typeof raw.attachmentId !== "string" || !isValidAttachmentId(raw.attachmentId.trim())) {
          throw new AttachmentStorageError(400, "invalid_attachment_id", "Invalid attachmentId");
        }
        rawAttachmentId = raw.attachmentId.trim();
      }

      const rawState =
        typeof raw.state === "string" &&
        (ATTACHMENT_DRAFT_ITEM_STATES as readonly string[]).includes(raw.state)
          ? (raw.state as AttachmentDraftItemState)
          : "pending_local";

      let resolvedItem: AttachmentDraftItem;

      if (rawUploadId) {
        const upload = this.storage.getUpload(rawUploadId, fullScope);
        this.assertExactScope(upload, target);
        if (rawAttachmentId && upload.attachmentId !== rawAttachmentId) {
          throw new AttachmentStorageError(
            400,
            "upload_attachment_mismatch",
            `uploadId ${upload.id} does not belong to attachmentId ${rawAttachmentId}`
          );
        }
        if (upload.state === "completed") {
          const resolvedAttachmentId = rawAttachmentId ?? upload.attachmentId;
          const blob = this.storage.getBlob(resolvedAttachmentId, fullScope);
          this.assertExactScope(blob, target);
          resolvedItem = {
            clientItemId,
            attachmentId: blob.id,
            uploadId: upload.id,
            filename: blob.filename,
            mimeType: blob.declaredMime,
            sizeBytes: blob.sizeBytes,
            acknowledgedBytes: blob.sizeBytes,
            state: mapBlobStatusToDraftItemState(blob.status),
            destination,
            workspaceRelPath,
            selection,
            statusNote,
            safetyStatus: blob.safetyStatus,
            sha256: blob.sha256
          };
        } else if (upload.state === "uploading" || upload.state === "finalizing") {
          resolvedItem = {
            clientItemId,
            attachmentId: null,
            uploadId: upload.id,
            filename: upload.filename,
            mimeType: upload.declaredMime,
            sizeBytes: upload.expectedBytes,
            acknowledgedBytes: upload.receivedBytes,
            state: rawState === "paused" ? "paused" : "uploading",
            destination,
            workspaceRelPath,
            selection,
            statusNote,
            safetyStatus: null,
            sha256: null
          };
        } else {
          resolvedItem = {
            clientItemId,
            attachmentId: null,
            uploadId: null,
            filename: upload.filename,
            mimeType: upload.declaredMime,
            sizeBytes: upload.expectedBytes,
            acknowledgedBytes: 0,
            state: "needs_reselect",
            destination,
            workspaceRelPath,
            selection,
            statusNote: statusNote ?? "Upload was aborted or expired; reselect file.",
            safetyStatus: null,
            sha256: null
          };
        }
      } else if (rawAttachmentId) {
        const blob = this.storage.getBlob(rawAttachmentId, fullScope);
        this.assertExactScope(blob, target);
        resolvedItem = {
          clientItemId,
          attachmentId: blob.id,
          uploadId: null,
          filename: blob.filename,
          mimeType: blob.declaredMime,
          sizeBytes: blob.sizeBytes,
          acknowledgedBytes: blob.sizeBytes,
          state: mapBlobStatusToDraftItemState(blob.status),
          destination,
          workspaceRelPath,
          selection,
          statusNote,
          safetyStatus: blob.safetyStatus,
          sha256: blob.sha256
        };
      } else {
        const localState: AttachmentDraftItemState = LOCAL_ONLY_STATES.has(rawState)
          ? rawState
          : "pending_local";
        resolvedItem = {
          clientItemId,
          attachmentId: null,
          uploadId: null,
          filename,
          mimeType: declaredMime,
          sizeBytes: rawSize,
          acknowledgedBytes: 0,
          state: localState,
          destination,
          workspaceRelPath,
          selection,
          statusNote,
          safetyStatus: null,
          sha256: null
        };
      }

      if (resolvedItem.sizeBytes > this.maxFileBytes) {
        throw new AttachmentStorageError(
          413,
          "file_too_large",
          `File exceeds maximum size of ${this.maxFileBytes} bytes`,
          { maxFileBytes: this.maxFileBytes, sizeBytes: resolvedItem.sizeBytes }
        );
      }
      totalBytes += resolvedItem.sizeBytes;
      validated.push(resolvedItem);
    }

    if (totalBytes > this.maxMessageBytes) {
      throw new AttachmentStorageError(
        413,
        "message_too_large",
        `Total attachment bytes (${totalBytes}) exceeds maximum of ${this.maxMessageBytes} bytes`,
        { maxMessageBytes: this.maxMessageBytes, totalBytes }
      );
    }

    return validated;
  }

  private sanitizePostSendConflictItems(
    rawItems: unknown[],
    target: AttachmentDraftTarget
  ): AttachmentDraftItem[] {
    const out: AttachmentDraftItem[] = [];
    const seenIds = new Set<string>();
    for (const raw of rawItems.slice(0, this.maxFiles)) {
      if (!isPlainObject(raw)) continue;
      const clientItemId =
        typeof raw.clientItemId === "string" && raw.clientItemId.trim()
          ? raw.clientItemId.trim().slice(0, 128)
          : `itm_${randomUUID().replace(/-/g, "")}`;
      if (seenIds.has(clientItemId)) continue;
      seenIds.add(clientItemId);

      const candidate: AttachmentDraftItem = {
        clientItemId,
        attachmentId:
          typeof raw.attachmentId === "string" && isValidAttachmentId(raw.attachmentId.trim())
            ? raw.attachmentId.trim()
            : null,
        uploadId:
          typeof raw.uploadId === "string" && isValidUploadId(raw.uploadId.trim())
            ? raw.uploadId.trim()
            : null,
        filename:
          typeof raw.filename === "string" && raw.filename.trim()
            ? raw.filename
            : "attachment",
        mimeType:
          typeof raw.mimeType === "string"
            ? safeAttachmentResponseMimeType(raw.mimeType)
            : "application/octet-stream",
        sizeBytes:
          typeof raw.sizeBytes === "number" && Number.isSafeInteger(raw.sizeBytes) && raw.sizeBytes >= 0
            ? raw.sizeBytes
            : 0,
        acknowledgedBytes: 0,
        state:
          typeof raw.state === "string" &&
          (ATTACHMENT_DRAFT_ITEM_STATES as readonly string[]).includes(raw.state)
            ? (raw.state as AttachmentDraftItemState)
            : "pending_local",
        destination: raw.destination === "workspace_copy" ? "workspace_copy" : "agent_only",
        workspaceRelPath: typeof raw.workspaceRelPath === "string" ? raw.workspaceRelPath : null,
        selection: normalizeSelection(raw.selection, false),
        statusNote: typeof raw.statusNote === "string" ? raw.statusNote : null,
        safetyStatus: null,
        sha256: null
      };
      out.push(this.hydrateItemFromServer(candidate, target));
    }
    return out;
  }

  private getDraftRow(target: AttachmentDraftTarget): DraftRow | null {
    const row = target.threadId
      ? (this.db
          .prepare(
            `SELECT * FROM attachment_drafts
             WHERE workspace_id = ? AND thread_id = ? LIMIT 1`
          )
          .get(target.workspaceId, target.threadId) as DraftRow | undefined)
      : (this.db
          .prepare(
            `SELECT * FROM attachment_drafts
             WHERE workspace_id = ? AND thread_id IS NULL AND pre_thread_key = ? LIMIT 1`
          )
          .get(target.workspaceId, target.preThreadKey!) as DraftRow | undefined);
    return row ?? null;
  }

  private getDraftRowById(draftId: string): DraftRow | null {
    const row = this.db
      .prepare(`SELECT * FROM attachment_drafts WHERE id = ? LIMIT 1`)
      .get(draftId) as DraftRow | undefined;
    return row ?? null;
  }

  private emptyDraftRecord(target: AttachmentDraftTarget): AttachmentDraftRecord {
    const nowIso = new Date(this.now()).toISOString();
    return {
      id: "",
      workspaceId: target.workspaceId,
      threadId: target.threadId,
      preThreadKey: target.preThreadKey,
      revision: 0,
      text: "",
      items: [],
      updatedByDevice: null,
      clearedAtRevision: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
  }

  private hydrateDraftRow(row: DraftRow, target: AttachmentDraftTarget): AttachmentDraftRecord {
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      threadId: row.thread_id ?? null,
      preThreadKey: row.pre_thread_key ?? null,
      revision: Number(row.revision),
      text: String(row.text),
      items: this.parseStoredItems(String(row.items_json), target),
      updatedByDevice: row.updated_by_device ?? null,
      clearedAtRevision:
        row.cleared_at_revision === null || row.cleared_at_revision === undefined
          ? null
          : Number(row.cleared_at_revision),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  }

  private hydrateConflictRow(
    row: ConflictRow,
    target: AttachmentDraftTarget
  ): AttachmentDraftConflictRecord {
    return {
      id: String(row.id),
      draftId: String(row.draft_id),
      workspaceId: String(row.workspace_id),
      threadId: row.thread_id ?? null,
      preThreadKey: row.pre_thread_key ?? null,
      baseRevision: Number(row.base_revision),
      serverRevision: Number(row.server_revision),
      source: row.source,
      deviceId: row.device_id ?? null,
      text: String(row.text),
      items: this.parseStoredItems(String(row.items_json), target),
      status: row.status,
      createdAt: String(row.created_at),
      resolvedAt: row.resolved_at ?? null
    };
  }

  private listOpenConflictsForDraft(
    draftId: string,
    target: AttachmentDraftTarget
  ): AttachmentDraftConflictRecord[] {
    if (!draftId) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM attachment_draft_conflicts
         WHERE draft_id = ? AND status = 'open'
         ORDER BY created_at ASC`
      )
      .all(draftId) as unknown as ConflictRow[];
    return rows.map((row) => this.hydrateConflictRow(row, target));
  }

  private reconcileDraftRefs(
    draftId: string,
    target: AttachmentDraftTarget,
    items: AttachmentDraftItem[]
  ): void {
    const desiredIds = new Set<string>();
    for (const item of items) {
      if (item.attachmentId && this.tryGetBlobInScope(item.attachmentId, target)) {
        desiredIds.add(item.attachmentId);
      }
    }

    const existingRows = this.db
      .prepare(`SELECT attachment_id FROM attachment_refs WHERE ref_kind = 'draft' AND ref_id = ?`)
      .all(draftId) as Array<{ attachment_id: string }>;
    const existingIds = new Set(existingRows.map((r) => String(r.attachment_id)));

    for (const existingId of existingIds) {
      if (!desiredIds.has(existingId)) {
        this.storage.removeRef(existingId, "draft", draftId);
      }
    }
    const scope = toStorageScope(target);
    for (const desiredId of desiredIds) {
      if (!existingIds.has(desiredId)) {
        this.storage.addRef({
          attachmentId: desiredId,
          refKind: "draft",
          refId: draftId,
          scope
        });
      }
    }
  }

  private registerConflictRefs(
    conflictId: string,
    target: AttachmentDraftTarget,
    items: AttachmentDraftItem[]
  ): void {
    const scope = toStorageScope(target);
    const seen = new Set<string>();
    for (const item of items) {
      if (!item.attachmentId || seen.has(item.attachmentId)) continue;
      if (!this.tryGetBlobInScope(item.attachmentId, target)) continue;
      seen.add(item.attachmentId);
      this.storage.addRef({
        attachmentId: item.attachmentId,
        refKind: "conflict",
        refId: conflictId,
        scope
      });
    }
  }

  private releaseConflictRefs(conflictId: string): void {
    this.db
      .prepare(`DELETE FROM attachment_refs WHERE ref_kind = 'conflict' AND ref_id = ?`)
      .run(conflictId);
  }

  private insertOpenConflictIfNew(opts: {
    draftId: string;
    target: AttachmentDraftTarget;
    baseRevision: number;
    serverRevision: number;
    source: AttachmentDraftConflictSource;
    deviceId: string | null;
    text: string;
    items: AttachmentDraftItem[];
  }): AttachmentDraftConflictRecord {
    const itemsJson = JSON.stringify(opts.items);
    const existing = this.db
      .prepare(
        `SELECT * FROM attachment_draft_conflicts
         WHERE draft_id = ? AND status = 'open' AND source = ? AND text = ? AND items_json = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(opts.draftId, opts.source, opts.text, itemsJson) as ConflictRow | undefined;

    if (existing) {
      this.registerConflictRefs(existing.id, opts.target, opts.items);
      return this.hydrateConflictRow(existing, opts.target);
    }

    const id = `dcf_${randomUUID().replace(/-/g, "")}`;
    const nowIso = new Date(this.now()).toISOString();
    this.db
      .prepare(
        `INSERT INTO attachment_draft_conflicts (
           id, draft_id, workspace_id, thread_id, pre_thread_key,
           base_revision, server_revision, source, device_id,
           text, items_json, status, created_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL)`
      )
      .run(
        id,
        opts.draftId,
        opts.target.workspaceId,
        opts.target.threadId,
        opts.target.preThreadKey,
        opts.baseRevision,
        opts.serverRevision,
        opts.source,
        opts.deviceId,
        opts.text,
        itemsJson,
        nowIso
      );
    this.registerConflictRefs(id, opts.target, opts.items);
    const row = this.db
      .prepare(`SELECT * FROM attachment_draft_conflicts WHERE id = ? LIMIT 1`)
      .get(id) as unknown as ConflictRow;
    return this.hydrateConflictRow(row, opts.target);
  }

  getDraft(targetInput: AttachmentDraftTargetInput): AttachmentDraftStateResult {
    const target = this.normalizeTarget(targetInput);
    const row = this.getDraftRow(target);
    if (!row) {
      return {
        draft: this.emptyDraftRecord(target),
        conflicts: []
      };
    }
    return {
      draft: this.hydrateDraftRow(row, target),
      conflicts: this.listOpenConflictsForDraft(row.id, target)
    };
  }

  saveDraft(input: AttachmentDraftSaveInput): AttachmentDraftStateResult {
    const target = this.normalizeTarget(input.target);
    if (!Number.isSafeInteger(input.baseRevision) || input.baseRevision < 0) {
      throw new AttachmentStorageError(
        400,
        "invalid_revision",
        "baseRevision must be a non-negative integer"
      );
    }
    const text = validateDraftText(input.text);
    if (!Array.isArray(input.items)) {
      throw new AttachmentStorageError(400, "invalid_items", "Draft items must be an array");
    }
    const deviceId = cleanDeviceId(input.deviceId);

    const txOutcome = this.withWriteTx((): TxConflictOutcome<AttachmentDraftStateResult> => {
      const currentRow = this.getDraftRow(target);
      const currentRevision = currentRow ? Number(currentRow.revision) : 0;

      // Check cleared_at_revision BEFORE validateIncomingItems so late post-send device writes
      // referencing purged blobs still return 409 draft_already_sent (not 404).
      if (
        currentRow &&
        currentRow.cleared_at_revision !== null &&
        input.baseRevision < Number(currentRow.cleared_at_revision)
      ) {
        const currentDraft = this.hydrateDraftRow(currentRow, target);
        const postSendItems = this.sanitizePostSendConflictItems(input.items, target);
        let conflict: AttachmentDraftConflictRecord | null = null;
        if (text.trim().length > 0 || postSendItems.length > 0) {
          conflict = this.insertOpenConflictIfNew({
            draftId: currentRow.id,
            target,
            baseRevision: input.baseRevision,
            serverRevision: currentRevision,
            source: "post_send",
            deviceId,
            text,
            items: postSendItems
          });
        }
        const conflicts = this.listOpenConflictsForDraft(currentRow.id, target);
        return {
          ok: false,
          status: 409,
          code: "draft_already_sent",
          message: "Draft was already sent or cleared; late offline edits were preserved as a conflict.",
          details: {
            draft: currentDraft,
            conflict,
            conflicts
          }
        };
      }

      const validatedItems = this.validateIncomingItems(input.items, target);

      // The same words and files again (a lost answer, or another device that shows this draft)
      // is neither a new revision nor a conflict.
      if (currentRow && currentRow.text === text && sameItems(this.hydrateDraftRow(currentRow, target).items, validatedItems)) {
        return {
          ok: true,
          value: {
            draft: this.hydrateDraftRow(currentRow, target),
            conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
          }
        };
      }

      if (input.baseRevision !== currentRevision) {
        if (currentRow) {
          const currentDraft = this.hydrateDraftRow(currentRow, target);
          const conflict = this.insertOpenConflictIfNew({
            draftId: currentRow.id,
            target,
            baseRevision: input.baseRevision,
            serverRevision: currentRevision,
            source: "concurrent_edit",
            deviceId,
            text,
            items: validatedItems
          });
          const conflicts = this.listOpenConflictsForDraft(currentRow.id, target);
          return {
            ok: false,
            status: 409,
            code: "draft_conflict",
            message: `Draft revision mismatch (expected ${currentRevision}, got ${input.baseRevision})`,
            details: {
              draft: currentDraft,
              conflict,
              conflicts
            }
          };
        }

        // No server draft exists yet, yet client sent baseRevision > 0 (e.g., server draft deleted or unknown).
        const emptyDraft = this.emptyDraftRecord(target);
        return {
          ok: false,
          status: 409,
          code: "draft_conflict",
          message: `Draft revision mismatch (expected 0, got ${input.baseRevision})`,
          details: {
            draft: emptyDraft,
            conflict: null,
            conflicts: []
          }
        };
      }

      const nowIso = new Date(this.now()).toISOString();
      const itemsJson = JSON.stringify(validatedItems);
      const nextRevision = currentRevision + 1;

      if (!currentRow) {
        const draftId = `drf_${randomUUID().replace(/-/g, "")}`;
        this.db
          .prepare(
            `INSERT INTO attachment_drafts (
               id, workspace_id, thread_id, pre_thread_key, revision,
               text, items_json, updated_by_device, cleared_at_revision, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
          )
          .run(
            draftId,
            target.workspaceId,
            target.threadId,
            target.preThreadKey,
            nextRevision,
            text,
            itemsJson,
            deviceId,
            nowIso,
            nowIso
          );
        this.reconcileDraftRefs(draftId, target, validatedItems);
        const inserted = this.getDraftRowById(draftId)!;
        return {
          ok: true,
          value: {
            draft: this.hydrateDraftRow(inserted, target),
            conflicts: []
          }
        };
      }

      this.db
        .prepare(
          `UPDATE attachment_drafts
           SET revision = ?, text = ?, items_json = ?, updated_by_device = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextRevision, text, itemsJson, deviceId, nowIso, currentRow.id);
      this.reconcileDraftRefs(currentRow.id, target, validatedItems);
      const updated = this.getDraftRowById(currentRow.id)!;
      return {
        ok: true,
        value: {
          draft: this.hydrateDraftRow(updated, target),
          conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
        }
      };
    });

    if (!txOutcome.ok) {
      throw new AttachmentStorageError(
        txOutcome.status,
        txOutcome.code,
        txOutcome.message,
        txOutcome.details
      );
    }
    return txOutcome.value;
  }

  importLegacyDraft(input: AttachmentDraftImportInput): AttachmentDraftImportResult {
    const target = this.normalizeTarget(input.target);
    const text = validateDraftText(input.text);
    const deviceId = cleanDeviceId(input.deviceId);

    return this.withWriteTx(() => {
      const currentRow = this.getDraftRow(target);
      if (currentRow && currentRow.cleared_at_revision !== null) {
        return {
          outcome: "ignored_cleared",
          draft: this.hydrateDraftRow(currentRow, target),
          conflict: null,
          conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
        };
      }

      if (!text.trim()) {
        if (!currentRow) {
          return {
            outcome: "unchanged",
            draft: this.emptyDraftRecord(target),
            conflict: null,
            conflicts: []
          };
        }
        return {
          outcome: "unchanged",
          draft: this.hydrateDraftRow(currentRow, target),
          conflict: null,
          conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
        };
      }

      const nowIso = new Date(this.now()).toISOString();
      if (!currentRow) {
        const draftId = `drf_${randomUUID().replace(/-/g, "")}`;
        this.db
          .prepare(
            `INSERT INTO attachment_drafts (
               id, workspace_id, thread_id, pre_thread_key, revision,
               text, items_json, updated_by_device, cleared_at_revision, created_at, updated_at
             ) VALUES (?, ?, ?, ?, 1, ?, '[]', ?, NULL, ?, ?)`
          )
          .run(
            draftId,
            target.workspaceId,
            target.threadId,
            target.preThreadKey,
            text,
            deviceId,
            nowIso,
            nowIso
          );
        const inserted = this.getDraftRowById(draftId)!;
        return {
          outcome: "imported",
          draft: this.hydrateDraftRow(inserted, target),
          conflict: null,
          conflicts: []
        };
      }

      const currentDraft = this.hydrateDraftRow(currentRow, target);
      if (currentDraft.text === text) {
        return {
          outcome: "unchanged",
          draft: currentDraft,
          conflict: null,
          conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
        };
      }

      if (currentDraft.text.trim().length === 0 && currentDraft.items.length === 0) {
        const nextRevision = currentDraft.revision + 1;
        this.db
          .prepare(
            `UPDATE attachment_drafts
             SET revision = ?, text = ?, updated_by_device = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(nextRevision, text, deviceId, nowIso, currentRow.id);
        const updated = this.getDraftRowById(currentRow.id)!;
        return {
          outcome: "imported",
          draft: this.hydrateDraftRow(updated, target),
          conflict: null,
          conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
        };
      }

      const conflict = this.insertOpenConflictIfNew({
        draftId: currentRow.id,
        target,
        baseRevision: 0,
        serverRevision: currentDraft.revision,
        source: "legacy_import",
        deviceId,
        text,
        items: []
      });
      return {
        outcome: "conflict_preserved",
        draft: currentDraft,
        conflict,
        conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
      };
    });
  }

  promotePreThreadDraft(input: AttachmentDraftPromoteInput): AttachmentDraftPromoteResult {
    const workspaceId = typeof input.workspaceId === "string" ? input.workspaceId.trim() : "";
    if (!workspaceId) {
      throw new AttachmentStorageError(400, "workspace_required", "workspaceId is required");
    }
    const preThreadKey = typeof input.preThreadKey === "string" ? input.preThreadKey.trim() : "";
    if (!isValidPreThreadKey(preThreadKey)) {
      throw new AttachmentStorageError(400, "invalid_pre_thread_key", "Invalid preThreadKey");
    }
    const threadId = typeof input.threadId === "string" ? input.threadId.trim() : "";
    if (!threadId) {
      throw new AttachmentStorageError(400, "thread_id_required", "threadId is required");
    }
    const deviceId = cleanDeviceId(input.deviceId);

    const preTarget: AttachmentDraftTarget = {
      workspaceId,
      threadId: null,
      preThreadKey
    };
    const threadTarget: AttachmentDraftTarget = {
      workspaceId,
      threadId,
      preThreadKey: null
    };

    return this.withWriteTx(() => {
      const sourceRow = this.getDraftRow(preTarget);
      const targetRow = this.getDraftRow(threadTarget);

      if (!sourceRow) {
        if (!targetRow) {
          return {
            promoted: false,
            draft: this.emptyDraftRecord(threadTarget),
            conflicts: []
          };
        }
        return {
          promoted: false,
          draft: this.hydrateDraftRow(targetRow, threadTarget),
          conflicts: this.listOpenConflictsForDraft(targetRow.id, threadTarget)
        };
      }

      if (targetRow) {
        const existingTargetDraft = this.hydrateDraftRow(targetRow, threadTarget);
        const existingTargetConflicts = this.listOpenConflictsForDraft(targetRow.id, threadTarget);
        if (
          existingTargetDraft.text.trim().length > 0 ||
          existingTargetDraft.items.length > 0 ||
          existingTargetConflicts.length > 0
        ) {
          throw new AttachmentStorageError(
            409,
            "target_draft_not_empty",
            "Target thread already has non-empty draft content or unresolved conflicts"
          );
        }

        // Target shell is empty; clean up any stale refs & empty row before moving sourceRow.
        this.db
          .prepare(`DELETE FROM attachment_refs WHERE ref_kind = 'draft' AND ref_id = ?`)
          .run(targetRow.id);
        this.db
          .prepare(
            `DELETE FROM attachment_refs
             WHERE ref_kind = 'conflict'
               AND ref_id IN (SELECT id FROM attachment_draft_conflicts WHERE draft_id = ?)`
          )
          .run(targetRow.id);
        this.db
          .prepare(`DELETE FROM attachment_draft_conflicts WHERE draft_id = ?`)
          .run(targetRow.id);
        this.db.prepare(`DELETE FROM attachment_drafts WHERE id = ?`).run(targetRow.id);
      }

      const nextRevision = targetRow
        ? Math.max(Number(sourceRow.revision), Number(targetRow.revision) + 1)
        : Number(sourceRow.revision);
      const nextClearedAtRevision = maxNullableInt(
        sourceRow.cleared_at_revision === null || sourceRow.cleared_at_revision === undefined
          ? null
          : Number(sourceRow.cleared_at_revision),
        targetRow && targetRow.cleared_at_revision !== null && targetRow.cleared_at_revision !== undefined
          ? Number(targetRow.cleared_at_revision)
          : null
      );

      const uploadIds = new Set<string>();
      const attachmentIds = new Set<string>();
      const collectFromItems = (items: AttachmentDraftItem[]) => {
        for (const item of items) {
          if (item.uploadId && isValidUploadId(item.uploadId)) {
            uploadIds.add(item.uploadId);
          }
          if (item.attachmentId && isValidAttachmentId(item.attachmentId)) {
            attachmentIds.add(item.attachmentId);
          }
        }
      };

      collectFromItems(this.parseRawStoredItems(String(sourceRow.items_json)));
      const sourceConflictRows = this.db
        .prepare(`SELECT id, status, items_json FROM attachment_draft_conflicts WHERE draft_id = ?`)
        .all(sourceRow.id) as Array<{ id: string; status: string; items_json: string }>;
      const openConflictIds: string[] = [];
      for (const cRow of sourceConflictRows) {
        if (cRow.status === "open") {
          openConflictIds.push(String(cRow.id));
          collectFromItems(this.parseRawStoredItems(String(cRow.items_json)));
        }
      }

      const findUploadAttachmentStmt = this.db.prepare(
        `SELECT attachment_id FROM attachment_uploads
         WHERE id = ? AND workspace_id = ? AND thread_id IS NULL`
      );
      for (const uploadId of uploadIds) {
        const uRow = findUploadAttachmentStmt.get(uploadId, workspaceId) as
          | { attachment_id: string }
          | undefined;
        if (uRow?.attachment_id && isValidAttachmentId(uRow.attachment_id)) {
          attachmentIds.add(uRow.attachment_id);
        }
      }

      const promoteUploadStmt = this.db.prepare(
        `UPDATE attachment_uploads
         SET thread_id = ?
         WHERE id = ? AND workspace_id = ? AND thread_id IS NULL`
      );
      for (const uploadId of uploadIds) {
        promoteUploadStmt.run(threadId, uploadId, workspaceId);
      }

      const promoteBlobStmt = this.db.prepare(
        `UPDATE attachment_blobs
         SET thread_id = ?
         WHERE id = ? AND workspace_id = ? AND thread_id IS NULL`
      );
      for (const attachmentId of attachmentIds) {
        promoteBlobStmt.run(threadId, attachmentId, workspaceId);
      }

      const nowIso = new Date(this.now()).toISOString();
      this.db
        .prepare(
          `UPDATE attachment_drafts
           SET thread_id = ?,
               pre_thread_key = NULL,
               revision = ?,
               cleared_at_revision = ?,
               updated_by_device = COALESCE(?, updated_by_device),
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          threadId,
          nextRevision,
          nextClearedAtRevision,
          deviceId,
          nowIso,
          sourceRow.id
        );

      this.db
        .prepare(
          `UPDATE attachment_draft_conflicts
           SET thread_id = ?, pre_thread_key = NULL
           WHERE draft_id = ?`
        )
        .run(threadId, sourceRow.id);

      // Update ONLY refs belonging to sourceRow and its open conflicts (never blanket by attachment_id).
      this.db
        .prepare(
          `UPDATE attachment_refs
           SET thread_id = ?
           WHERE ref_kind = 'draft' AND ref_id = ?`
        )
        .run(threadId, sourceRow.id);
      if (openConflictIds.length > 0) {
        const updateConflictRefStmt = this.db.prepare(
          `UPDATE attachment_refs
           SET thread_id = ?
           WHERE ref_kind = 'conflict' AND ref_id = ?`
        );
        for (const conflictId of openConflictIds) {
          updateConflictRefStmt.run(threadId, conflictId);
        }
      }

      const promotedRow = this.getDraftRowById(sourceRow.id)!;
      const hydratedDraft = this.hydrateDraftRow(promotedRow, threadTarget);
      const hydratedItemsJson = JSON.stringify(hydratedDraft.items);
      if (hydratedItemsJson !== String(promotedRow.items_json)) {
        this.db
          .prepare(`UPDATE attachment_drafts SET items_json = ? WHERE id = ?`)
          .run(hydratedItemsJson, hydratedDraft.id);
      }
      this.reconcileDraftRefs(hydratedDraft.id, threadTarget, hydratedDraft.items);

      const updatedConflictRows = this.db
        .prepare(
          `SELECT * FROM attachment_draft_conflicts
           WHERE draft_id = ? AND status = 'open'
           ORDER BY created_at ASC`
        )
        .all(hydratedDraft.id) as unknown as ConflictRow[];
      const updateConflictItemsStmt = this.db.prepare(
        `UPDATE attachment_draft_conflicts SET items_json = ? WHERE id = ?`
      );
      const hydratedConflicts: AttachmentDraftConflictRecord[] = [];
      for (const cRow of updatedConflictRows) {
        const hydratedConflict = this.hydrateConflictRow(cRow, threadTarget);
        const nextConflictItemsJson = JSON.stringify(hydratedConflict.items);
        if (nextConflictItemsJson !== String(cRow.items_json)) {
          updateConflictItemsStmt.run(nextConflictItemsJson, hydratedConflict.id);
        }
        this.registerConflictRefs(hydratedConflict.id, threadTarget, hydratedConflict.items);
        hydratedConflicts.push(hydratedConflict);
      }

      return {
        promoted: true,
        draft: hydratedDraft,
        conflicts: hydratedConflicts
      };
    });
  }

  resolveConflict(
    input: AttachmentDraftResolveConflictInput
  ): AttachmentDraftResolveConflictResult {
    const target = this.normalizeTarget(input.target);
    if (!isValidDraftConflictId(input.conflictId)) {
      throw new AttachmentStorageError(400, "invalid_conflict_id", "Invalid conflictId");
    }
    if (
      input.action !== "keep_current" &&
      input.action !== "use_conflict" &&
      input.action !== "merge"
    ) {
      throw new AttachmentStorageError(
        400,
        "invalid_conflict_action",
        "action must be 'keep_current', 'use_conflict', or 'merge'"
      );
    }

    if (input.action === "use_conflict" || input.action === "merge") {
      if (!Number.isSafeInteger(input.baseRevision) || (input.baseRevision as number) < 0) {
        throw new AttachmentStorageError(
          400,
          "invalid_revision",
          "baseRevision is required as a non-negative integer for use_conflict and merge"
        );
      }
    } else if (
      input.baseRevision !== undefined &&
      (!Number.isSafeInteger(input.baseRevision) || input.baseRevision < 0)
    ) {
      throw new AttachmentStorageError(
        400,
        "invalid_revision",
        "baseRevision must be a non-negative integer"
      );
    }

    if (input.mergedText !== undefined) {
      validateDraftText(input.mergedText);
    }
    const deviceId = cleanDeviceId(input.deviceId);

    const txOutcome = this.withWriteTx(
      (): TxConflictOutcome<AttachmentDraftResolveConflictResult> => {
        const conflictRow = this.db
          .prepare(`SELECT * FROM attachment_draft_conflicts WHERE id = ? LIMIT 1`)
          .get(input.conflictId) as ConflictRow | undefined;
        if (!conflictRow) {
          throw new AttachmentStorageError(
            404,
            "conflict_not_found",
            `Unknown draft conflict: ${input.conflictId}`
          );
        }
        if (conflictRow.workspace_id !== target.workspaceId) {
          throw new AttachmentStorageError(
            403,
            "forbidden_workspace",
            "Draft conflict belongs to another workspace"
          );
        }
        if (
          (conflictRow.thread_id ?? null) !== target.threadId ||
          (conflictRow.pre_thread_key ?? null) !== target.preThreadKey
        ) {
          throw new AttachmentStorageError(
            403,
            "forbidden_draft_target",
            "Draft conflict belongs to another thread or draft key"
          );
        }
        if (conflictRow.status !== "open") {
          throw new AttachmentStorageError(
            409,
            "conflict_already_resolved",
            "Draft conflict has already been resolved"
          );
        }

        const draftRow = this.getDraftRowById(conflictRow.draft_id);
        if (!draftRow) {
          throw new AttachmentStorageError(404, "draft_not_found", "Parent draft no longer exists");
        }

        const currentDraft = this.hydrateDraftRow(draftRow, target);
        const conflict = this.hydrateConflictRow(conflictRow, target);
        const nowIso = new Date(this.now()).toISOString();

        if (input.action === "keep_current") {
          this.db
            .prepare(
              `UPDATE attachment_draft_conflicts
               SET status = 'resolved', resolved_at = ?
               WHERE id = ?`
            )
            .run(nowIso, conflict.id);
          this.releaseConflictRefs(conflict.id);
          const resolvedRow = this.db
            .prepare(`SELECT * FROM attachment_draft_conflicts WHERE id = ? LIMIT 1`)
            .get(conflict.id) as unknown as ConflictRow;
          return {
            ok: true,
            value: {
              draft: currentDraft,
              conflict: this.hydrateConflictRow(resolvedRow, target),
              conflicts: this.listOpenConflictsForDraft(currentDraft.id, target)
            }
          };
        }

        const baseRevision = input.baseRevision!;
        const clearedAt =
          draftRow.cleared_at_revision === null || draftRow.cleared_at_revision === undefined
            ? null
            : Number(draftRow.cleared_at_revision);
        if (clearedAt !== null && baseRevision < clearedAt) {
          return {
            ok: false,
            status: 409,
            code: "draft_already_sent",
            message: "Draft was already sent or cleared; refresh before applying conflict",
            details: {
              draft: currentDraft,
              conflict,
              conflicts: this.listOpenConflictsForDraft(currentDraft.id, target)
            }
          };
        }
        if (baseRevision !== Number(draftRow.revision)) {
          return {
            ok: false,
            status: 409,
            code: "draft_conflict",
            message: `Draft revision changed (expected ${draftRow.revision}, got ${baseRevision})`,
            details: {
              draft: currentDraft,
              conflict,
              conflicts: this.listOpenConflictsForDraft(currentDraft.id, target)
            }
          };
        }

        let nextText: string;
        let nextItems: AttachmentDraftItem[];

        if (input.action === "use_conflict") {
          nextText = conflict.text;
          nextItems = conflict.items;
        } else {
          if (input.mergedText !== undefined) {
            nextText = input.mergedText;
          } else if (!currentDraft.text.trim()) {
            nextText = conflict.text;
          } else if (!conflict.text.trim() || currentDraft.text === conflict.text) {
            nextText = currentDraft.text;
          } else {
            const combined = `${currentDraft.text}\n\n---\n\n${conflict.text}`;
            if (combined.length > ATTACHMENT_MAX_DRAFT_TEXT_CHARS) {
              throw new AttachmentStorageError(
                400,
                "draft_text_too_large",
                "Merged draft text exceeds maximum allowed length"
              );
            }
            nextText = combined;
          }

          if (input.mergedItems !== undefined) {
            nextItems = this.validateIncomingItems(input.mergedItems, target);
          } else {
            const merged: AttachmentDraftItem[] = [];
            const seenAttachmentIds = new Set<string>();
            const seenUploadIds = new Set<string>();
            const seenClientIds = new Set<string>();
            let totalBytes = 0;

            for (const candidate of [...currentDraft.items, ...conflict.items]) {
              if (candidate.attachmentId && seenAttachmentIds.has(candidate.attachmentId)) continue;
              if (candidate.uploadId && seenUploadIds.has(candidate.uploadId)) continue;
              let nextCandidate = candidate;
              if (seenClientIds.has(candidate.clientItemId)) {
                if (!candidate.attachmentId && !candidate.uploadId) {
                  continue;
                }
                let suffix = merged.length + 1;
                let dedupClientId = `${candidate.clientItemId.slice(0, 110)}_m${suffix}`;
                while (seenClientIds.has(dedupClientId)) {
                  suffix += 1;
                  dedupClientId = `${candidate.clientItemId.slice(0, 110)}_m${suffix}`;
                }
                nextCandidate = { ...candidate, clientItemId: dedupClientId };
              }
              if (merged.length >= this.maxFiles) {
                throw new AttachmentStorageError(
                  400,
                  "too_many_files",
                  `Merged draft exceeds maximum of ${this.maxFiles} files`
                );
              }
              totalBytes += nextCandidate.sizeBytes;
              if (totalBytes > this.maxMessageBytes) {
                throw new AttachmentStorageError(
                  413,
                  "message_too_large",
                  `Merged attachment bytes exceeds maximum of ${this.maxMessageBytes} bytes`
                );
              }
              if (nextCandidate.attachmentId) seenAttachmentIds.add(nextCandidate.attachmentId);
              if (nextCandidate.uploadId) seenUploadIds.add(nextCandidate.uploadId);
              seenClientIds.add(nextCandidate.clientItemId);
              merged.push(nextCandidate);
            }
            nextItems = merged;
          }
        }

        const nextRevision = Number(draftRow.revision) + 1;
        this.db
          .prepare(
            `UPDATE attachment_drafts
             SET revision = ?, text = ?, items_json = ?, updated_by_device = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            nextRevision,
            nextText,
            JSON.stringify(nextItems),
            deviceId,
            nowIso,
            currentDraft.id
          );
        this.db
          .prepare(
            `UPDATE attachment_draft_conflicts
             SET status = 'resolved', resolved_at = ?
             WHERE id = ?`
          )
          .run(nowIso, conflict.id);
        this.reconcileDraftRefs(currentDraft.id, target, nextItems);
        this.releaseConflictRefs(conflict.id);

        const updatedDraftRow = this.getDraftRowById(currentDraft.id)!;
        const resolvedConflictRow = this.db
          .prepare(`SELECT * FROM attachment_draft_conflicts WHERE id = ? LIMIT 1`)
          .get(conflict.id) as unknown as ConflictRow;

        return {
          ok: true,
          value: {
            draft: this.hydrateDraftRow(updatedDraftRow, target),
            conflict: this.hydrateConflictRow(resolvedConflictRow, target),
            conflicts: this.listOpenConflictsForDraft(currentDraft.id, target)
          }
        };
      }
    );

    if (!txOutcome.ok) {
      throw new AttachmentStorageError(
        txOutcome.status,
        txOutcome.code,
        txOutcome.message,
        txOutcome.details
      );
    }
    return txOutcome.value;
  }

  clearDraft(input: AttachmentDraftClearInput): AttachmentDraftStateResult {
    const target = this.normalizeTarget(input.target);
    const reason = input.reason === "sent" ? "sent" : "user_clear";
    if (
      input.expectedRevision !== undefined &&
      (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
    ) {
      throw new AttachmentStorageError(
        400,
        "invalid_revision",
        "expectedRevision must be a non-negative integer"
      );
    }
    const deviceId = cleanDeviceId(input.deviceId);

    const txOutcome = this.withWriteTx((): TxConflictOutcome<AttachmentDraftStateResult> => {
      const currentRow = this.getDraftRow(target);
      const currentRevision = currentRow ? Number(currentRow.revision) : 0;

      if (input.expectedRevision !== undefined && input.expectedRevision !== currentRevision) {
        const draft = currentRow
          ? this.hydrateDraftRow(currentRow, target)
          : this.emptyDraftRecord(target);
        const conflicts = currentRow ? this.listOpenConflictsForDraft(currentRow.id, target) : [];
        return {
          ok: false,
          status: 409,
          code: "draft_conflict",
          message: `Draft revision mismatch (expected ${currentRevision}, got ${input.expectedRevision})`,
          details: { draft, conflict: null, conflicts }
        };
      }

      const nowIso = new Date(this.now()).toISOString();
      if (!currentRow) {
        if (reason === "sent") {
          const draftId = `drf_${randomUUID().replace(/-/g, "")}`;
          this.db
            .prepare(
              `INSERT INTO attachment_drafts (
                 id, workspace_id, thread_id, pre_thread_key, revision,
                 text, items_json, updated_by_device, cleared_at_revision, created_at, updated_at
               ) VALUES (?, ?, ?, ?, 1, '', '[]', ?, 1, ?, ?)`
            )
            .run(
              draftId,
              target.workspaceId,
              target.threadId,
              target.preThreadKey,
              deviceId,
              nowIso,
              nowIso
            );
          const inserted = this.getDraftRowById(draftId)!;
          return {
            ok: true,
            value: {
              draft: this.hydrateDraftRow(inserted, target),
              conflicts: []
            }
          };
        }
        return {
          ok: true,
          value: {
            draft: this.emptyDraftRecord(target),
            conflicts: []
          }
        };
      }

      const nextRevision = currentRevision + 1;
      const nextClearedAt =
        reason === "sent"
          ? nextRevision
          : currentRow.cleared_at_revision === null || currentRow.cleared_at_revision === undefined
            ? null
            : Number(currentRow.cleared_at_revision);

      this.db
        .prepare(
          `UPDATE attachment_drafts
           SET revision = ?, text = '', items_json = '[]',
               cleared_at_revision = ?, updated_by_device = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextRevision, nextClearedAt, deviceId, nowIso, currentRow.id);

      this.db
        .prepare(`DELETE FROM attachment_refs WHERE ref_kind = 'draft' AND ref_id = ?`)
        .run(currentRow.id);

      const updated = this.getDraftRowById(currentRow.id)!;
      return {
        ok: true,
        value: {
          draft: this.hydrateDraftRow(updated, target),
          conflicts: this.listOpenConflictsForDraft(currentRow.id, target)
        }
      };
    });

    if (!txOutcome.ok) {
      throw new AttachmentStorageError(
        txOutcome.status,
        txOutcome.code,
        txOutcome.message,
        txOutcome.details
      );
    }
    return txOutcome.value;
  }

  /** True when this revision already became a message or a queued follow-up. */
  isRevisionTaken(targetInput: AttachmentDraftTargetInput, revision: number): boolean {
    const row = this.getDraftRow(this.normalizeTarget(targetInput));
    return Boolean(row) && row!.cleared_at_revision !== null && revision < Number(row!.cleared_at_revision);
  }

  /**
   * Takes one revision of a draft for one message or one queued follow-up. It runs inside the
   * transaction that stores that message, so two devices with the same revision cannot both
   * get it. The draft is emptied, unless it was edited since: then the newer edit stays and
   * only the old revision is spent. Returns the draft's files.
   */
  claimDraftRevision(targetInput: AttachmentDraftTargetInput, revision: number): AttachmentDraftItem[] {
    const target = this.normalizeTarget(targetInput);
    return this.withWriteTx(() => {
      if (this.isRevisionTaken(target, revision)) {
        throw new AttachmentStorageError(409, "draft_already_sent", "This draft was already sent from another device");
      }
      const row = this.getDraftRow(target);
      const items = row ? this.parseRawStoredItems(row.items_json) : [];
      const current = row ? Number(row.revision) : 0;
      if (revision > current) {
        throw new AttachmentStorageError(409, "draft_changed", "This draft changed on another device. Check it, then send again");
      }
      if (revision === current) {
        this.clearDraft({ target, reason: "sent", expectedRevision: revision });
      } else {
        this.db.prepare(`UPDATE attachment_drafts SET cleared_at_revision = ? WHERE id = ?`).run(revision + 1, row!.id);
      }
      return items;
    });
  }

  markDraftSent(
    target: AttachmentDraftTargetInput,
    expectedRevision?: number,
    deviceId?: string | null
  ): AttachmentDraftStateResult {
    return this.clearDraft({
      target,
      reason: "sent",
      expectedRevision,
      deviceId
    });
  }

  deleteThreadDrafts(threadId: string): number {
    return deleteThreadDraftRecords(this.db, this.withWriteTx, threadId);
  }

  deleteWorkspaceDrafts(workspaceId: string): number {
    return deleteWorkspaceDraftRecords(this.db, this.withWriteTx, workspaceId);
  }
}

export function deleteThreadDraftRecords(
  db: DatabaseSync,
  withWriteTx: <T>(fn: () => T) => T,
  threadId: string
): number {
  const clean = threadId?.trim();
  if (!clean) return 0;
  return withWriteTx(() => {
    db.prepare(
      `DELETE FROM attachment_refs
       WHERE ref_kind = 'draft'
         AND ref_id IN (SELECT id FROM attachment_drafts WHERE thread_id = ?)`
    ).run(clean);
    db.prepare(
      `DELETE FROM attachment_refs
       WHERE ref_kind = 'conflict'
         AND ref_id IN (
           SELECT id FROM attachment_draft_conflicts
           WHERE thread_id = ?
              OR draft_id IN (SELECT id FROM attachment_drafts WHERE thread_id = ?)
         )`
    ).run(clean, clean);
    db.prepare(`DELETE FROM attachment_draft_conflicts WHERE thread_id = ?`).run(clean);
    const res = db.prepare(`DELETE FROM attachment_drafts WHERE thread_id = ?`).run(clean);
    return Number(res.changes);
  });
}

export function deleteWorkspaceDraftRecords(
  db: DatabaseSync,
  withWriteTx: <T>(fn: () => T) => T,
  workspaceId: string
): number {
  const clean = workspaceId?.trim();
  if (!clean) return 0;
  return withWriteTx(() => {
    db.prepare(
      `DELETE FROM attachment_refs
       WHERE ref_kind = 'draft'
         AND ref_id IN (SELECT id FROM attachment_drafts WHERE workspace_id = ?)`
    ).run(clean);
    db.prepare(
      `DELETE FROM attachment_refs
       WHERE ref_kind = 'conflict'
         AND ref_id IN (
           SELECT id FROM attachment_draft_conflicts
           WHERE workspace_id = ?
              OR draft_id IN (SELECT id FROM attachment_drafts WHERE workspace_id = ?)
         )`
    ).run(clean, clean);
    db.prepare(`DELETE FROM attachment_draft_conflicts WHERE workspace_id = ?`).run(clean);
    const res = db.prepare(`DELETE FROM attachment_drafts WHERE workspace_id = ?`).run(clean);
    return Number(res.changes);
  });
}
