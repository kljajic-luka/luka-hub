import { createHash, randomUUID } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { DatabaseSync } from "node:sqlite";
import {
  ATTACHMENT_ABANDONED_TTL_MS,
  ATTACHMENT_DEFAULT_CHUNK_BYTES,
  ATTACHMENT_MAX_CHUNK_BYTES,
  ATTACHMENT_MAX_FILE_BYTES,
  ATTACHMENT_STORAGE_HARD_BYTES,
  ATTACHMENT_STORAGE_WARN_BYTES,
  isValidAttachmentId,
  isValidUploadId,
  isVideoMimeOrFilename,
  normalizeAttachmentMimeType,
  sanitizeAttachmentFilename,
  type AttachmentBlobStatus,
  type AttachmentBlobSummary,
  type AttachmentRefKind,
  type AttachmentRefRecord,
  type AttachmentSafetyReport,
  type AttachmentSafetyStatus,
  type AttachmentStorageSummary,
  type AttachmentStorageWorkspaceBreakdown,
  type AttachmentUploadRecord,
  type AttachmentUploadState
} from "@luka-ai-hub/core";

export const ATTACHMENT_STORAGE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS attachment_blobs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    thread_id TEXT,
    filename TEXT NOT NULL,
    declared_mime TEXT NOT NULL,
    detected_mime TEXT,
    size_bytes INTEGER NOT NULL,
    derived_bytes INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('quarantined', 'ready', 'blocked', 'redacted', 'deleted')),
    safety_status TEXT NOT NULL DEFAULT 'pending' CHECK(safety_status IN ('pending', 'clean', 'warning', 'blocked', 'redacted')),
    safety_json TEXT,
    storage_rel_path TEXT NOT NULL,
    parent_attachment_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finalized_at TEXT
  ) STRICT;

  CREATE TABLE IF NOT EXISTS attachment_uploads (
    id TEXT PRIMARY KEY,
    attachment_id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL,
    thread_id TEXT,
    client_upload_key TEXT,
    filename TEXT NOT NULL,
    declared_mime TEXT NOT NULL,
    expected_bytes INTEGER NOT NULL,
    reserved_bytes INTEGER NOT NULL,
    received_bytes INTEGER NOT NULL DEFAULT 0,
    expected_sha256 TEXT,
    chunk_size INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('uploading', 'finalizing', 'completed', 'aborted', 'expired')),
    temp_rel_path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS attachment_refs (
    id TEXT PRIMARY KEY,
    attachment_id TEXT NOT NULL REFERENCES attachment_blobs(id) ON DELETE CASCADE,
    ref_kind TEXT NOT NULL CHECK(ref_kind IN ('draft', 'conflict', 'message', 'queue', 'scheduled_retry', 'active_turn')),
    ref_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    thread_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(attachment_id, ref_kind, ref_id)
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_attachment_blobs_ws_status ON attachment_blobs(workspace_id, status);
  CREATE INDEX IF NOT EXISTS idx_attachment_blobs_thread ON attachment_blobs(thread_id);
  CREATE INDEX IF NOT EXISTS idx_attachment_uploads_ws_key ON attachment_uploads(workspace_id, client_upload_key);
  CREATE INDEX IF NOT EXISTS idx_attachment_uploads_state_updated ON attachment_uploads(state, updated_at);
  CREATE INDEX IF NOT EXISTS idx_attachment_refs_att ON attachment_refs(attachment_id);
  CREATE INDEX IF NOT EXISTS idx_attachment_refs_kind_id ON attachment_refs(ref_kind, ref_id);
  CREATE INDEX IF NOT EXISTS idx_attachment_refs_thread ON attachment_refs(thread_id);
`;

export class AttachmentStorageError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
  }
}

export interface AttachmentScope {
  workspaceId?: string;
  threadId?: string;
}

export interface AttachmentStorageOptions {
  rootDir: string;
  db: DatabaseSync;
  withWriteTx: <T>(fn: () => T) => T;
  maxFileBytes?: number;
  warnBytes?: number;
  hardCapBytes?: number;
  abandonedTtlMs?: number;
  now?: () => number;
}

export interface InitUploadInput {
  workspaceId: string;
  threadId?: string | null;
  filename: string;
  mimeType?: string;
  expectedBytes: number;
  expectedSha256?: string | null;
  clientUploadKey?: string | null;
  chunkSize?: number;
}

export interface PublishHookResult {
  status: AttachmentBlobStatus;
  safetyStatus: AttachmentSafetyStatus;
  detectedMime?: string | null;
  safetyJson?: string | null;
  reject?: {
    status: number;
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

/**
 * Most files one converter keeps of one attachment. A picture needs seven: for each of its three
 * sizes a copy and its facts, and the thumbnail. Its text is another converter's, and one file.
 */
const ATTACHMENT_MAX_DERIVATIVES_PER_CONVERTER = 8;
/** Text and facts are JSON. Pictures are the two kinds the hub makes itself. */
export type DerivativeType = "json" | "jpg" | "png";
const DERIVATIVE_NAME_RE = /^(att_[a-z0-9_-]+)\.([a-z]+)([0-9]+)\.[a-f0-9]{32}\.(?:json|jpg|png)$/;

function mapUploadRow(r: Record<string, unknown>): AttachmentUploadRecord {
  return {
    id: String(r.id),
    attachmentId: String(r.attachment_id),
    workspaceId: String(r.workspace_id),
    threadId: (r.thread_id as string | null) ?? null,
    clientUploadKey: (r.client_upload_key as string | null) ?? null,
    filename: String(r.filename),
    declaredMime: String(r.declared_mime),
    expectedBytes: Number(r.expected_bytes),
    reservedBytes: Number(r.reserved_bytes),
    receivedBytes: Number(r.received_bytes),
    expectedSha256: (r.expected_sha256 as string | null) ?? null,
    chunkSize: Number(r.chunk_size),
    state: r.state as AttachmentUploadState,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    expiresAt: String(r.expires_at)
  };
}

function mapBlobRow(r: Record<string, unknown>): AttachmentBlobSummary {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    threadId: (r.thread_id as string | null) ?? null,
    filename: String(r.filename),
    declaredMime: String(r.declared_mime),
    detectedMime: (r.detected_mime as string | null) ?? null,
    sizeBytes: Number(r.size_bytes),
    derivedBytes: Number(r.derived_bytes),
    sha256: String(r.sha256),
    status: r.status as AttachmentBlobStatus,
    safetyStatus: r.safety_status as AttachmentSafetyStatus,
    parentAttachmentId: (r.parent_attachment_id as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    finalizedAt: (r.finalized_at as string | null) ?? null
  };
}

function mapRefRow(r: Record<string, unknown>): AttachmentRefRecord {
  return {
    id: String(r.id),
    attachmentId: String(r.attachment_id),
    refKind: r.ref_kind as AttachmentRefKind,
    refId: String(r.ref_id),
    workspaceId: String(r.workspace_id),
    threadId: (r.thread_id as string | null) ?? null,
    createdAt: String(r.created_at)
  };
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = fsSync.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export class AttachmentStorage {
  readonly rootDir: string;
  readonly uploadsDir: string;
  readonly blobsDir: string;
  readonly derivedDir: string;
  private readonly db: DatabaseSync;
  private readonly withWriteTx: <T>(fn: () => T) => T;
  readonly maxFileBytes: number;
  readonly warnBytes: number;
  readonly hardCapBytes: number;
  readonly abandonedTtlMs: number;
  private readonly now: () => number;
  private readonly uploadLocks = new Map<string, Promise<void>>();
  private dirsReady = false;
  private reconcileInFlight: Promise<{
    recoveredUploads: number;
    reconciledPartSizes: number;
    abortedMissingParts: number;
    removedOrphanFiles: number;
  }> | null = null;

  constructor(opts: AttachmentStorageOptions) {
    this.rootDir = path.resolve(opts.rootDir);
    this.uploadsDir = path.join(this.rootDir, "uploads");
    this.blobsDir = path.join(this.rootDir, "blobs");
    this.derivedDir = path.join(this.rootDir, "derived");
    this.db = opts.db;
    this.withWriteTx = opts.withWriteTx;
    this.maxFileBytes = opts.maxFileBytes ?? ATTACHMENT_MAX_FILE_BYTES;
    this.warnBytes = opts.warnBytes ?? ATTACHMENT_STORAGE_WARN_BYTES;
    this.hardCapBytes = opts.hardCapBytes ?? ATTACHMENT_STORAGE_HARD_BYTES;
    this.abandonedTtlMs = opts.abandonedTtlMs ?? ATTACHMENT_ABANDONED_TTL_MS;
    this.now = opts.now ?? (() => Date.now());
  }

  private async ensureSafeDirectory(dir: string): Promise<void> {
    let existing: fsSync.Stats | null = null;
    try {
      existing = await fs.lstat(dir);
    } catch {
      existing = null;
    }
    if (existing) {
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new AttachmentStorageError(
          500,
          "invalid_storage_dir",
          "Attachment storage directory must be a real directory, not a symlink"
        );
      }
      await fs.chmod(dir, 0o700);
      return;
    }
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const created = await fs.lstat(dir);
    if (created.isSymbolicLink() || !created.isDirectory()) {
      throw new AttachmentStorageError(
        500,
        "invalid_storage_dir",
        "Attachment storage directory must be a real directory, not a symlink"
      );
    }
    await fs.chmod(dir, 0o700);
  }

  private async ensureDirs(): Promise<void> {
    if (this.dirsReady) return;
    for (const dir of [this.rootDir, this.uploadsDir, this.blobsDir, this.derivedDir]) {
      await this.ensureSafeDirectory(dir);
    }
    this.dirsReady = true;
  }

  private resolveRel(relPath: string): string {
    if (!relPath || path.isAbsolute(relPath) || relPath.includes("\0")) {
      throw new AttachmentStorageError(403, "invalid_storage_path", "Invalid attachment storage path");
    }
    const resolved = path.resolve(this.rootDir, relPath);
    const rel = path.relative(this.rootDir, resolved);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new AttachmentStorageError(403, "storage_path_escape", "Attachment path escapes storage root");
    }
    return resolved;
  }

  private async assertRegularFile(absPath: string): Promise<fsSync.Stats> {
    let st: fsSync.Stats;
    try {
      st = await fs.lstat(absPath);
    } catch {
      throw new AttachmentStorageError(404, "file_not_found", "Attachment file not found on disk");
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new AttachmentStorageError(403, "invalid_file_type", "Attachment storage entry must be a regular file");
    }
    return st;
  }

  private withUploadLock<T>(uploadId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.uploadLocks.get(uploadId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const settled = run.then(
      () => undefined,
      () => undefined
    );
    this.uploadLocks.set(uploadId, settled);
    void settled.finally(() => {
      if (this.uploadLocks.get(uploadId) === settled) {
        this.uploadLocks.delete(uploadId);
      }
    });
    return run;
  }

  private assertScope(
    resource: { workspaceId: string; threadId: string | null },
    scope?: AttachmentScope
  ): void {
    if (scope?.workspaceId && resource.workspaceId !== scope.workspaceId) {
      throw new AttachmentStorageError(403, "forbidden_workspace", "Attachment belongs to another workspace");
    }
    if (scope?.threadId && resource.threadId !== scope.threadId) {
      throw new AttachmentStorageError(403, "forbidden_thread", "Attachment belongs to another thread");
    }
  }

  getStorageSummary(): AttachmentStorageSummary {
    const byWs = new Map<string, AttachmentStorageWorkspaceBreakdown>();
    const ensureWs = (workspaceId: string): AttachmentStorageWorkspaceBreakdown => {
      let entry = byWs.get(workspaceId);
      if (!entry) {
        entry = {
          workspaceId,
          originalBytes: 0,
          derivedBytes: 0,
          partialUploadBytes: 0,
          totalBytes: 0,
          blobCount: 0,
          uploadCount: 0
        };
        byWs.set(workspaceId, entry);
      }
      return entry;
    };

    const blobRows = this.db
      .prepare(
        `SELECT workspace_id, COALESCE(SUM(size_bytes), 0) AS orig, COALESCE(SUM(derived_bytes), 0) AS deriv, COUNT(*) AS cnt
         FROM attachment_blobs WHERE status != 'deleted' GROUP BY workspace_id`
      )
      .all() as Array<{ workspace_id: string; orig: number; deriv: number; cnt: number }>;

    let originalBytes = 0;
    let derivedBytes = 0;
    for (const r of blobRows) {
      const orig = Number(r.orig);
      const deriv = Number(r.deriv);
      originalBytes += orig;
      derivedBytes += deriv;
      const ws = ensureWs(String(r.workspace_id));
      ws.originalBytes = orig;
      ws.derivedBytes = deriv;
      ws.blobCount = Number(r.cnt);
      ws.totalBytes += orig + deriv;
    }

    const uploadRows = this.db
      .prepare(
        `SELECT workspace_id, COALESCE(SUM(reserved_bytes), 0) AS reserved, COUNT(*) AS cnt
         FROM attachment_uploads WHERE state IN ('uploading', 'finalizing') GROUP BY workspace_id`
      )
      .all() as Array<{ workspace_id: string; reserved: number; cnt: number }>;

    let partialUploadBytes = 0;
    for (const r of uploadRows) {
      const reserved = Number(r.reserved);
      partialUploadBytes += reserved;
      const ws = ensureWs(String(r.workspace_id));
      ws.partialUploadBytes = reserved;
      ws.uploadCount = Number(r.cnt);
      ws.totalBytes += reserved;
    }

    const usedBytes = originalBytes + derivedBytes + partialUploadBytes;
    const byWorkspace = [...byWs.values()].sort((a, b) => b.totalBytes - a.totalBytes);
    return {
      usedBytes,
      originalBytes,
      derivedBytes,
      partialUploadBytes,
      warnBytes: this.warnBytes,
      hardCapBytes: this.hardCapBytes,
      warning: usedBytes >= this.warnBytes,
      paused: usedBytes >= this.hardCapBytes,
      byWorkspace
    };
  }

  async initUpload(
    input: InitUploadInput
  ): Promise<{ upload: AttachmentUploadRecord; quota: AttachmentStorageSummary; idempotent: boolean }> {
    await this.ensureDirs();
    const workspaceId = input.workspaceId?.trim();
    if (!workspaceId) {
      throw new AttachmentStorageError(400, "workspace_required", "workspaceId is required");
    }
    const threadId = input.threadId?.trim() || null;
    const filename = sanitizeAttachmentFilename(input.filename || "attachment");
    const explicitMimeProvided = typeof input.mimeType === "string" && input.mimeType.trim().length > 0;
    let declaredMime: string;
    try {
      declaredMime = normalizeAttachmentMimeType(input.mimeType);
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

    const expectedBytes = input.expectedBytes;
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) {
      throw new AttachmentStorageError(400, "invalid_size", "expectedBytes must be a positive integer");
    }
    if (expectedBytes > this.maxFileBytes) {
      throw new AttachmentStorageError(
        413,
        "file_too_large",
        `File exceeds maximum size of ${this.maxFileBytes} bytes`,
        { maxFileBytes: this.maxFileBytes, expectedBytes }
      );
    }

    const expectedSha256 = input.expectedSha256?.trim().toLowerCase() || null;
    if (expectedSha256 && !SHA256_RE.test(expectedSha256)) {
      throw new AttachmentStorageError(400, "invalid_sha256", "expectedSha256 must be a 64-char hex digest");
    }

    const clientUploadKey = input.clientUploadKey?.trim() || null;
    const requestedChunk = input.chunkSize ?? ATTACHMENT_DEFAULT_CHUNK_BYTES;
    const chunkSize = Math.max(
      1024,
      Math.min(
        ATTACHMENT_MAX_CHUNK_BYTES,
        Number.isFinite(requestedChunk) ? Math.floor(requestedChunk) : ATTACHMENT_DEFAULT_CHUNK_BYTES
      )
    );

    const runInit = async (): Promise<{
      upload: AttachmentUploadRecord;
      quota: AttachmentStorageSummary;
      idempotent: boolean;
    }> => {
      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + this.abandonedTtlMs).toISOString();
      let expiredPartToRemove: string | null = null;

      const txResult = this.withWriteTx(() => {
        if (clientUploadKey) {
          const existingRow = this.db
            .prepare(
              `SELECT * FROM attachment_uploads
               WHERE workspace_id = ? AND thread_id IS ? AND client_upload_key = ?
                 AND state IN ('uploading', 'finalizing', 'completed')
               ORDER BY created_at DESC LIMIT 1`
            )
            .get(workspaceId, threadId, clientUploadKey) as Record<string, unknown> | undefined;
          if (existingRow) {
            const existing = mapUploadRow(existingRow);
            if (existing.state === "uploading" && Date.parse(existing.expiresAt) <= nowMs) {
              this.db
                .prepare(
                  `UPDATE attachment_uploads
                   SET state = 'expired', reserved_bytes = 0, client_upload_key = NULL, updated_at = ?
                   WHERE id = ?`
                )
                .run(nowIso, existing.id);
              expiredPartToRemove = existing.id;
            } else if (existing.state === "completed" && !this.getBlobRaw(existing.attachmentId)) {
              this.db
                .prepare(`UPDATE attachment_uploads SET client_upload_key = NULL WHERE id = ?`)
                .run(existing.id);
            } else if (
              existing.expectedBytes !== expectedBytes ||
              existing.filename !== filename ||
              (explicitMimeProvided && existing.declaredMime !== declaredMime) ||
              (expectedSha256 && existing.expectedSha256 && existing.expectedSha256 !== expectedSha256)
            ) {
              throw new AttachmentStorageError(
                409,
                "upload_key_conflict",
                "clientUploadKey already exists with different file metadata"
              );
            } else {
              return {
                upload: existing,
                quota: this.getStorageSummary(),
                idempotent: true
              };
            }
          }
        }

        const quotaBefore = this.getStorageSummary();
        if (quotaBefore.usedBytes + expectedBytes > this.hardCapBytes) {
          throw new AttachmentStorageError(
            507,
            "storage_quota_exceeded",
            "Attachment storage hard cap reached; remove unused drafts or threads to free space",
            { quota: quotaBefore, requestedBytes: expectedBytes }
          );
        }

        const uploadId = `upl_${randomUUID().replace(/-/g, "")}`;
        const attachmentId = `att_${randomUUID().replace(/-/g, "")}`;
        const tempRelPath = `uploads/${uploadId}.part`;

        this.db
          .prepare(
            `INSERT INTO attachment_uploads (
               id, attachment_id, workspace_id, thread_id, client_upload_key,
               filename, declared_mime, expected_bytes, reserved_bytes, received_bytes,
               expected_sha256, chunk_size, state, temp_rel_path, created_at, updated_at, expires_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'uploading', ?, ?, ?, ?)`
          )
          .run(
            uploadId,
            attachmentId,
            workspaceId,
            threadId,
            clientUploadKey,
            filename,
            declaredMime,
            expectedBytes,
            expectedBytes,
            expectedSha256,
            chunkSize,
            tempRelPath,
            nowIso,
            nowIso,
            expiresIso
          );

        const created = this.getUploadRaw(uploadId)!;
        return {
          upload: created,
          quota: this.getStorageSummary(),
          idempotent: false
        };
      });

      if (expiredPartToRemove) {
        await fs.rm(this.resolveRel(`uploads/${expiredPartToRemove}.part`), { force: true }).catch(() => undefined);
      }

      if (txResult.idempotent) {
        return txResult;
      }

      const partPath = this.resolveRel(`uploads/${txResult.upload.id}.part`);
      try {
        const handle = await fs.open(partPath, "wx", 0o600);
        await handle.close();
        await fs.chmod(partPath, 0o600);
      } catch (err) {
        this.withWriteTx(() => {
          this.db.prepare(`DELETE FROM attachment_uploads WHERE id = ?`).run(txResult.upload.id);
        });
        throw err;
      }

      return txResult;
    };

    if (clientUploadKey) {
      return this.withUploadLock(`init:${workspaceId}:${threadId ?? ""}:${clientUploadKey}`, runInit);
    }
    return runInit();
  }

  private getUploadRaw(uploadId: string): AttachmentUploadRecord | null {
    if (!isValidUploadId(uploadId)) return null;
    const row = this.db
      .prepare(`SELECT * FROM attachment_uploads WHERE id = ?`)
      .get(uploadId) as Record<string, unknown> | undefined;
    return row ? mapUploadRow(row) : null;
  }

  getUpload(uploadId: string, scope?: AttachmentScope): AttachmentUploadRecord {
    if (!isValidUploadId(uploadId)) {
      throw new AttachmentStorageError(400, "invalid_upload_id", "Invalid upload id");
    }
    const upload = this.getUploadRaw(uploadId);
    if (!upload) {
      throw new AttachmentStorageError(404, "upload_not_found", `Unknown upload: ${uploadId}`);
    }
    this.assertScope(upload, scope);
    return upload;
  }

  async appendChunk(
    uploadId: string,
    offset: number,
    chunk: Buffer,
    scope?: AttachmentScope
  ): Promise<AttachmentUploadRecord> {
    if (!isValidUploadId(uploadId)) {
      throw new AttachmentStorageError(400, "invalid_upload_id", "Invalid upload id");
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new AttachmentStorageError(400, "invalid_offset", "Chunk offset must be a non-negative integer");
    }
    if (chunk.length === 0) {
      throw new AttachmentStorageError(400, "empty_chunk", "Upload chunk cannot be empty");
    }
    if (chunk.length > ATTACHMENT_MAX_CHUNK_BYTES) {
      throw new AttachmentStorageError(413, "chunk_too_large", "Upload chunk exceeds maximum chunk size");
    }

    return this.withUploadLock(uploadId, async () => {
      await this.ensureDirs();
      const upload = this.getUpload(uploadId, scope);
      if (upload.state !== "uploading") {
        throw new AttachmentStorageError(
          409,
          "upload_not_active",
          `Upload is ${upload.state} and cannot accept chunks`
        );
      }
      if (offset !== upload.receivedBytes) {
        throw new AttachmentStorageError(
          409,
          "offset_mismatch",
          `Expected chunk offset ${upload.receivedBytes}, got ${offset}`,
          { expectedOffset: upload.receivedBytes }
        );
      }
      if (upload.receivedBytes + chunk.length > upload.expectedBytes) {
        throw new AttachmentStorageError(
          413,
          "chunk_exceeds_expected_bytes",
          "Chunk would exceed expected upload size"
        );
      }

      const partPath = this.resolveRel(`uploads/${upload.id}.part`);
      await this.assertRegularFile(partPath);
      const handle = await fs.open(partPath, "r+");
      try {
        let written = 0;
        while (written < chunk.length) {
          const res = await handle.write(chunk, written, chunk.length - written, offset + written);
          if (res.bytesWritten <= 0) {
            throw new Error("Short disk write while storing attachment chunk");
          }
          written += res.bytesWritten;
        }
        await handle.datasync();
      } finally {
        await handle.close();
      }

      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + this.abandonedTtlMs).toISOString();
      const nextBytes = upload.receivedBytes + chunk.length;

      return this.withWriteTx(() => {
        const res = this.db
          .prepare(
            `UPDATE attachment_uploads
             SET received_bytes = ?, updated_at = ?, expires_at = ?
             WHERE id = ? AND state = 'uploading'`
          )
          .run(nextBytes, nowIso, expiresIso, upload.id);
        if (Number(res.changes) === 0) {
          throw new AttachmentStorageError(409, "upload_not_active", "Upload state changed concurrently");
        }
        return this.getUploadRaw(upload.id)!;
      });
    });
  }

  async completeUpload(
    uploadId: string,
    opts: {
      expectedSha256?: string | null;
      scope?: AttachmentScope;
      onBeforePublish?: (partPath: string, upload: AttachmentUploadRecord) => Promise<PublishHookResult>;
    } = {}
  ): Promise<{
    blob: AttachmentBlobSummary;
    upload: AttachmentUploadRecord;
    quota: AttachmentStorageSummary;
    idempotent: boolean;
  }> {
    if (!isValidUploadId(uploadId)) {
      throw new AttachmentStorageError(400, "invalid_upload_id", "Invalid upload id");
    }
    const overrideSha = opts.expectedSha256?.trim().toLowerCase() || null;
    if (overrideSha && !SHA256_RE.test(overrideSha)) {
      throw new AttachmentStorageError(400, "invalid_sha256", "expectedSha256 must be a 64-char hex digest");
    }

    return this.withUploadLock(uploadId, async () => {
      await this.ensureDirs();
      const nowIso = new Date(this.now()).toISOString();

      const pre = this.withWriteTx(() => {
        const upload = this.getUpload(uploadId, opts.scope);
        if (upload.state === "completed") {
          const existingBlob = this.getBlob(upload.attachmentId, opts.scope);
          if (overrideSha && existingBlob.sha256 !== overrideSha) {
            throw new AttachmentStorageError(
              400,
              "digest_mismatch",
              `SHA-256 digest mismatch (expected ${overrideSha.slice(0, 12)}..., got ${existingBlob.sha256.slice(0, 12)}...)`
            );
          }
          return { alreadyDone: true as const, upload, blob: existingBlob };
        }
        if (upload.state !== "uploading") {
          throw new AttachmentStorageError(
            409,
            "upload_not_active",
            `Upload is ${upload.state} and cannot be finalized`
          );
        }
        if (upload.receivedBytes !== upload.expectedBytes) {
          throw new AttachmentStorageError(
            400,
            "incomplete_upload",
            `Upload incomplete: received ${upload.receivedBytes} of ${upload.expectedBytes} bytes`,
            { receivedBytes: upload.receivedBytes, expectedBytes: upload.expectedBytes }
          );
        }
        this.db
          .prepare(`UPDATE attachment_uploads SET state = 'finalizing', updated_at = ? WHERE id = ?`)
          .run(nowIso, upload.id);
        return { alreadyDone: false as const, upload };
      });

      if (pre.alreadyDone) {
        return {
          blob: pre.blob,
          upload: pre.upload,
          quota: this.getStorageSummary(),
          idempotent: true
        };
      }

      const upload = pre.upload;
      const partPath = this.resolveRel(`uploads/${upload.id}.part`);
      const blobRel = `blobs/${upload.attachmentId}.bin`;
      const blobPath = this.resolveRel(blobRel);

      const failAborted = async (
        status: number,
        code: string,
        message: string,
        details?: Record<string, unknown>
      ): Promise<never> => {
        await fs.rm(partPath, { force: true }).catch(() => undefined);
        const ts = new Date(this.now()).toISOString();
        this.withWriteTx(() => {
          this.db
            .prepare(
              `UPDATE attachment_uploads
               SET state = 'aborted', reserved_bytes = 0, client_upload_key = NULL, updated_at = ?
               WHERE id = ?`
            )
            .run(ts, upload.id);
        });
        throw new AttachmentStorageError(status, code, message, details);
      };

      const revertToUploading = (actualSize: number, message: string): never => {
        const ts = new Date(this.now()).toISOString();
        this.withWriteTx(() => {
          this.db
            .prepare(`UPDATE attachment_uploads SET state = 'uploading', received_bytes = ?, updated_at = ? WHERE id = ?`)
            .run(actualSize, ts, upload.id);
        });
        throw new AttachmentStorageError(400, "incomplete_upload", message, {
          receivedBytes: actualSize,
          expectedBytes: upload.expectedBytes
        });
      };

      const st = await this.assertRegularFile(partPath);
      if (st.size !== upload.expectedBytes) {
        return revertToUploading(
          st.size,
          `Disk size mismatch: expected ${upload.expectedBytes} bytes, found ${st.size}`
        );
      }

      const actualSha256 = await computeFileSha256(partPath);
      const expectedDigest = overrideSha ?? upload.expectedSha256;
      if (expectedDigest && actualSha256 !== expectedDigest) {
        return failAborted(
          400,
          "digest_mismatch",
          `SHA-256 digest mismatch (expected ${expectedDigest.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}...)`
        );
      }

      const hookResult: PublishHookResult = opts.onBeforePublish
        ? await opts.onBeforePublish(partPath, upload)
        : {
            status: "ready",
            safetyStatus: "pending",
            detectedMime: null,
            safetyJson: null
          };

      if (hookResult.reject) {
        return failAborted(
          hookResult.reject.status,
          hookResult.reject.code,
          hookResult.reject.message,
          hookResult.reject.details
        );
      }

      await fs.rename(partPath, blobPath);
      await fs.chmod(blobPath, 0o600);

      const finalizedAt = new Date(this.now()).toISOString();
      const done = this.withWriteTx(() => {
        const latestUpload = this.getUploadRaw(upload.id) ?? upload;
        this.db
          .prepare(
            `INSERT INTO attachment_blobs (
               id, workspace_id, thread_id, filename, declared_mime, detected_mime,
               size_bytes, derived_bytes, sha256, status, safety_status, safety_json,
               storage_rel_path, parent_attachment_id, created_at, updated_at, finalized_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
          )
          .run(
            latestUpload.attachmentId,
            latestUpload.workspaceId,
            latestUpload.threadId,
            latestUpload.filename,
            latestUpload.declaredMime,
            hookResult.detectedMime ?? null,
            latestUpload.expectedBytes,
            actualSha256,
            hookResult.status,
            hookResult.safetyStatus,
            hookResult.safetyJson ?? null,
            blobRel,
            latestUpload.createdAt,
            finalizedAt,
            finalizedAt
          );
        this.db
          .prepare(
            `UPDATE attachment_uploads
             SET state = 'completed', reserved_bytes = 0, expected_sha256 = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(actualSha256, finalizedAt, latestUpload.id);

        return {
          blob: this.getBlobRaw(latestUpload.attachmentId)!,
          upload: this.getUploadRaw(latestUpload.id)!,
          quota: this.getStorageSummary()
        };
      });

      return { ...done, idempotent: false };
    });
  }

  async abortUpload(uploadId: string, scope?: AttachmentScope): Promise<AttachmentUploadRecord> {
    if (!isValidUploadId(uploadId)) {
      throw new AttachmentStorageError(400, "invalid_upload_id", "Invalid upload id");
    }
    return this.withUploadLock(uploadId, async () => {
      const upload = this.getUpload(uploadId, scope);
      if (upload.state === "completed") {
        throw new AttachmentStorageError(409, "already_completed", "Completed upload cannot be aborted");
      }
      const partPath = this.resolveRel(`uploads/${upload.id}.part`);
      await fs.rm(partPath, { force: true }).catch(() => undefined);
      const nowIso = new Date(this.now()).toISOString();
      return this.withWriteTx(() => {
        this.db
          .prepare(
            `UPDATE attachment_uploads SET state = 'aborted', reserved_bytes = 0, updated_at = ? WHERE id = ?`
          )
          .run(nowIso, upload.id);
        return this.getUploadRaw(upload.id)!;
      });
    });
  }

  private getBlobRaw(attachmentId: string): AttachmentBlobSummary | null {
    if (!isValidAttachmentId(attachmentId)) return null;
    const row = this.db
      .prepare(`SELECT * FROM attachment_blobs WHERE id = ? AND status != 'deleted'`)
      .get(attachmentId) as Record<string, unknown> | undefined;
    return row ? mapBlobRow(row) : null;
  }

  getBlob(attachmentId: string, scope?: AttachmentScope): AttachmentBlobSummary {
    if (!isValidAttachmentId(attachmentId)) {
      throw new AttachmentStorageError(400, "invalid_attachment_id", "Invalid attachment id");
    }
    const blob = this.getBlobRaw(attachmentId);
    if (!blob) {
      throw new AttachmentStorageError(404, "attachment_not_found", `Unknown attachment: ${attachmentId}`);
    }
    this.assertScope(blob, scope);
    return blob;
  }

  getSafetyReport(attachmentId: string, scope?: AttachmentScope): AttachmentSafetyReport | null {
    const blob = this.getBlob(attachmentId, scope);
    const row = this.db
      .prepare(`SELECT safety_json FROM attachment_blobs WHERE id = ? AND status != 'deleted'`)
      .get(blob.id) as { safety_json: string | null } | undefined;
    if (!row?.safety_json) return null;
    try {
      return JSON.parse(row.safety_json) as AttachmentSafetyReport;
    } catch {
      return null;
    }
  }

  getDeliverableBlob(attachmentId: string, scope?: AttachmentScope): AttachmentBlobSummary {
    const blob = this.getBlob(attachmentId, scope);
    if (blob.status === "blocked") {
      throw new AttachmentStorageError(
        403,
        "attachment_blocked",
        "Attachment is blocked due to detected security findings; create a redacted copy instead"
      );
    }
    if (blob.status === "quarantined") {
      throw new AttachmentStorageError(
        403,
        "attachment_quarantined",
        "Attachment is quarantined pending safety review approval"
      );
    }
    if (blob.status !== "ready" && blob.status !== "redacted") {
      throw new AttachmentStorageError(
        403,
        "attachment_not_ready",
        `Attachment is ${blob.status} and cannot be delivered`
      );
    }
    return blob;
  }

  async readDeliverableBlobFile(
    attachmentId: string,
    scope?: AttachmentScope
  ): Promise<{ blob: AttachmentBlobSummary; content: Buffer; absPath: string }> {
    const blob = this.getDeliverableBlob(attachmentId, scope);
    const absPath = this.resolveRel(`blobs/${blob.id}.bin`);
    await this.assertRegularFile(absPath);
    const content = await fs.readFile(absPath);
    return { blob, content, absPath };
  }

  /** Where a deliverable file is, for a local converter. It never leaves the hub. */
  async deliverableBlobPath(attachmentId: string, scope?: AttachmentScope): Promise<string> {
    const blob = this.getDeliverableBlob(attachmentId, scope);
    const absPath = this.resolveRel(`blobs/${blob.id}.bin`);
    await this.assertRegularFile(absPath);
    return absPath;
  }

  /**
   * `derived/<attachment>.<converter><version>.<key>.<type>`, so the file goes when its original
   * goes. The converter is a letter: `d` documents, `i` pictures, `o` text in pictures.
   */
  private derivativePath(attachmentId: string, version: string, key: string, type: DerivativeType): string {
    const name = `${attachmentId}.${version}.${key}.${type}`;
    if (!isValidAttachmentId(attachmentId) || !DERIVATIVE_NAME_RE.test(name)) {
      throw new AttachmentStorageError(403, "invalid_storage_path", "Invalid attachment storage path");
    }
    return this.resolveRel(`derived/${name}`);
  }

  /** What the hub made from this file before. Null: not yet, or it is not readable any more. */
  async readDerivative(
    attachmentId: string,
    version: string,
    key: string,
    scope?: AttachmentScope,
    type: DerivativeType = "json"
  ): Promise<Buffer | null> {
    const blob = this.getDeliverableBlob(attachmentId, scope);
    const absPath = this.derivativePath(blob.id, version, key, type);
    try {
      await this.assertRegularFile(absPath);
      return await fs.readFile(absPath);
    } catch {
      return null;
    }
  }

  private listDerivatives(attachmentId: string) {
    return fsSync.readdirSync(this.derivedDir).flatMap((name) => {
      const [, id, converter, version] = DERIVATIVE_NAME_RE.exec(name) ?? [];
      if (id !== attachmentId) return [];
      const st = fsSync.lstatSync(path.join(this.derivedDir, name));
      return [{ name, bytes: st.size, writtenAt: st.mtimeMs, converter: converter!, version: `${converter}${version}` }];
    });
  }

  /**
   * Keeps what was made from a file, counted against the storage limit like the file itself. It is
   * only a cache: without room, or when the file was deleted meanwhile, nothing is kept.
   */
  async writeDerivative(
    attachmentId: string,
    version: string,
    key: string,
    content: Buffer,
    scope?: AttachmentScope,
    type: DerivativeType = "json"
  ): Promise<boolean> {
    await this.ensureDirs();
    const blob = this.getDeliverableBlob(attachmentId, scope);
    const absPath = this.derivativePath(blob.id, version, key, type);
    const tmpPath = path.join(this.derivedDir, `${blob.id}.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(tmpPath, content, { flag: "wx", mode: 0o600 });
      // The file appears and is counted in one step, so a deletion either sees it or prevents it.
      return this.withWriteTx(() => {
        if (!this.getBlobRaw(blob.id)) return false;
        const target = path.basename(absPath);
        const others = this.listDerivatives(blob.id)
          .filter((file) => file.name !== target)
          .sort((a, b) => b.writtenAt - a.writtenAt);
        // A new version replaces what its converter kept before. Other converters keep theirs.
        const converter = version.replace(/[0-9]+$/, "");
        const current = others.filter((file) => file.version === version).slice(0, ATTACHMENT_MAX_DERIVATIVES_PER_CONVERTER - 1);
        const kept = others.filter((file) => file.converter !== converter || current.includes(file));
        const total = kept.reduce((sum, file) => sum + file.bytes, content.length);
        const { usedBytes } = this.getStorageSummary();
        const counted = this.getBlobRaw(blob.id)!.derivedBytes;
        if (usedBytes - counted + total > this.hardCapBytes) return false;
        for (const file of others) {
          if (!kept.includes(file)) fsSync.rmSync(path.join(this.derivedDir, file.name), { force: true });
        }
        fsSync.renameSync(tmpPath, absPath);
        // `updated_at` stays: looking at a file does not make an abandoned one live longer.
        this.db.prepare(`UPDATE attachment_blobs SET derived_bytes = ? WHERE id = ?`).run(total, blob.id);
        return true;
      });
    } finally {
      await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  /** After a crash: no derived file without its original, and the counted bytes are the real ones. */
  private async reconcileDerivatives(): Promise<number> {
    const sizes = new Map<string, number>();
    let removed = 0;
    for (const name of await fs.readdir(this.derivedDir)) {
      const id = DERIVATIVE_NAME_RE.exec(name)?.[1];
      const filePath = path.join(this.derivedDir, name);
      const st = await fs.lstat(filePath).catch(() => null);
      if (!id || !st?.isFile() || !this.getBlobRaw(id)) {
        await fs.rm(filePath, { recursive: true, force: true }).catch(() => undefined);
        removed += 1;
        continue;
      }
      sizes.set(id, (sizes.get(id) ?? 0) + st.size);
    }
    const counted = this.db.prepare(`SELECT id FROM attachment_blobs WHERE derived_bytes != 0`).all() as Array<{ id: string }>;
    this.withWriteTx(() => {
      const update = this.db.prepare(`UPDATE attachment_blobs SET derived_bytes = ? WHERE id = ? AND derived_bytes != ?`);
      for (const id of new Set([...sizes.keys(), ...counted.map((row) => row.id)])) {
        const bytes = sizes.get(id) ?? 0;
        update.run(bytes, id, bytes);
      }
    });
    return removed;
  }

  /** The first bytes of a deliverable file, without loading the rest. */
  async readDeliverableBlobHead(attachmentId: string, maxBytes: number, scope?: AttachmentScope): Promise<Buffer> {
    const blob = this.getDeliverableBlob(attachmentId, scope);
    const absPath = this.resolveRel(`blobs/${blob.id}.bin`);
    const st = await this.assertRegularFile(absPath);
    const head = Buffer.alloc(Math.min(maxBytes, st.size));
    const file = await fs.open(absPath, "r");
    try {
      let filled = 0;
      while (filled < head.length) {
        const { bytesRead } = await file.read(head, filled, head.length - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      return head.subarray(0, filled);
    } finally {
      await file.close();
    }
  }

  async openDeliverableBlobStream(
    attachmentId: string,
    scope?: AttachmentScope
  ): Promise<{ blob: AttachmentBlobSummary; stream: ReadableStream<Uint8Array>; size: number }> {
    const blob = this.getDeliverableBlob(attachmentId, scope);
    const absPath = this.resolveRel(`blobs/${blob.id}.bin`);
    const st = await this.assertRegularFile(absPath);
    const nodeStream = fsSync.createReadStream(absPath);
    const stream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
    return { blob, stream, size: st.size };
  }

  approveQuarantinedBlob(
    attachmentId: string,
    scope?: AttachmentScope
  ): { blob: AttachmentBlobSummary; safetyReport: AttachmentSafetyReport | null } {
    return this.withWriteTx(() => {
      const blob = this.getBlob(attachmentId, scope);
      const existingReport = this.getSafetyReport(blob.id, scope);
      if (blob.status === "blocked") {
        throw new AttachmentStorageError(
          409,
          "cannot_approve_blocked",
          "Blocked attachments cannot be approved directly; create a redacted copy instead"
        );
      }
      if (blob.status === "ready" || blob.status === "redacted") {
        return { blob, safetyReport: existingReport };
      }
      if (blob.status !== "quarantined" || blob.safetyStatus !== "warning") {
        throw new AttachmentStorageError(
          409,
          "attachment_not_approvable",
          `Attachment in status ${blob.status}/${blob.safetyStatus} cannot be approved as a warning override`
        );
      }
      const nowIso = new Date(this.now()).toISOString();
      const nextReport: AttachmentSafetyReport | null = existingReport
        ? {
            ...existingReport,
            canApproveWarning: false,
            reviewerDecision: "approved_warning",
            reviewedAt: nowIso
          }
        : null;
      this.db
        .prepare(
          `UPDATE attachment_blobs
           SET status = 'ready', safety_json = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextReport ? JSON.stringify(nextReport) : null, nowIso, blob.id);
      return {
        blob: this.getBlobRaw(blob.id)!,
        safetyReport: nextReport
      };
    });
  }

  async createRedactedCopy(
    attachmentId: string,
    scope: AttachmentScope | undefined,
    redactAndRescanFn: (
      origContent: Buffer,
      origBlob: AttachmentBlobSummary
    ) => { redactedBuffer: Buffer; report: AttachmentSafetyReport }
  ): Promise<{
    attachment: AttachmentBlobSummary;
    original: AttachmentBlobSummary;
    safetyReport: AttachmentSafetyReport;
    originalSafetyReport: AttachmentSafetyReport | null;
    quota: AttachmentStorageSummary;
    idempotent: boolean;
  }> {
    if (!isValidAttachmentId(attachmentId)) {
      throw new AttachmentStorageError(400, "invalid_attachment_id", "Invalid attachment id");
    }
    return this.withUploadLock(`redact:${attachmentId}`, async () => {
      await this.ensureDirs();
      const original = this.getBlob(attachmentId, scope);
      const originalReport = this.getSafetyReport(original.id, scope);
      if (originalReport?.redactedAttachmentId) {
        const existingCopy = this.getBlobRaw(originalReport.redactedAttachmentId);
        if (existingCopy) {
          const existingReport = this.getSafetyReport(existingCopy.id, scope) ?? originalReport;
          return {
            attachment: existingCopy,
            original,
            safetyReport: existingReport,
            originalSafetyReport: originalReport,
            quota: this.getStorageSummary(),
            idempotent: true
          };
        }
      }

      const origPath = this.resolveRel(`blobs/${original.id}.bin`);
      await this.assertRegularFile(origPath);
      const origContent = await fs.readFile(origPath);

      let redactedBuffer: Buffer;
      let report: AttachmentSafetyReport;
      try {
        ({ redactedBuffer, report } = redactAndRescanFn(origContent, original));
      } catch (err) {
        if (err instanceof AttachmentStorageError) throw err;
        throw new AttachmentStorageError(
          400,
          "cannot_redact",
          err instanceof Error ? err.message : "Attachment cannot be redacted"
        );
      }

      if (redactedBuffer.length > this.maxFileBytes) {
        throw new AttachmentStorageError(
          413,
          "file_too_large",
          `Redacted attachment exceeds maximum file size of ${this.maxFileBytes} bytes`,
          { maxFileBytes: this.maxFileBytes, redactedBytes: redactedBuffer.length }
        );
      }

      const preQuota = this.getStorageSummary();
      if (preQuota.usedBytes + redactedBuffer.length > this.hardCapBytes) {
        throw new AttachmentStorageError(
          507,
          "storage_quota_exceeded",
          "Attachment storage hard cap reached; remove unused drafts or threads to free space",
          { quota: preQuota, requestedBytes: redactedBuffer.length }
        );
      }

      const redactedId = `att_${randomUUID().replace(/-/g, "")}`;
      const blobRel = `blobs/${redactedId}.bin`;
      const blobPath = this.resolveRel(blobRel);
      const redactedSha = createHash("sha256").update(redactedBuffer).digest("hex");

      const handle = await fs.open(blobPath, "wx", 0o600);
      try {
        let written = 0;
        while (written < redactedBuffer.length) {
          const res = await handle.write(redactedBuffer, written, redactedBuffer.length - written);
          if (res.bytesWritten <= 0) {
            throw new Error("Short disk write while writing redacted attachment");
          }
          written += res.bytesWritten;
        }
        await handle.datasync();
      } finally {
        await handle.close();
      }
      await fs.chmod(blobPath, 0o600);

      const nowIso = new Date(this.now()).toISOString();
      try {
        const result = this.withWriteTx(() => {
          const freshOrig = this.getBlob(original.id, scope);
          const quotaBefore = this.getStorageSummary();
          if (quotaBefore.usedBytes + redactedBuffer.length > this.hardCapBytes) {
            throw new AttachmentStorageError(
              507,
              "storage_quota_exceeded",
              "Attachment storage hard cap reached; remove unused drafts or threads to free space",
              { quota: quotaBefore, requestedBytes: redactedBuffer.length }
            );
          }

          this.db
            .prepare(
              `INSERT INTO attachment_blobs (
                 id, workspace_id, thread_id, filename, declared_mime, detected_mime,
                 size_bytes, derived_bytes, sha256, status, safety_status, safety_json,
                 storage_rel_path, parent_attachment_id, created_at, updated_at, finalized_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'redacted', 'redacted', ?, ?, ?, ?, ?, ?)`
            )
            .run(
              redactedId,
              freshOrig.workspaceId,
              freshOrig.threadId,
              freshOrig.filename,
              freshOrig.declaredMime,
              freshOrig.detectedMime,
              redactedBuffer.length,
              redactedSha,
              JSON.stringify(report),
              blobRel,
              freshOrig.id,
              nowIso,
              nowIso,
              nowIso
            );

          const freshOrigReport = this.getSafetyReport(freshOrig.id, scope);
          const nextOrigReport: AttachmentSafetyReport = freshOrigReport
            ? { ...freshOrigReport, redactedAttachmentId: redactedId }
            : {
                scannedAt: nowIso,
                detectedMime: freshOrig.detectedMime,
                detectedKind: report.detectedKind,
                declaredMime: freshOrig.declaredMime,
                extensionMismatch: false,
                status: freshOrig.safetyStatus,
                findings: [],
                blindSpots: [],
                canRedact: false,
                canApproveWarning: false,
                redactedAttachmentId: redactedId,
                reviewerDecision: null,
                reviewedAt: null
              };
          this.db
            .prepare(`UPDATE attachment_blobs SET safety_json = ?, updated_at = ? WHERE id = ?`)
            .run(JSON.stringify(nextOrigReport), nowIso, freshOrig.id);

          return {
            attachment: this.getBlobRaw(redactedId)!,
            original: this.getBlobRaw(freshOrig.id)!,
            safetyReport: report,
            originalSafetyReport: nextOrigReport,
            quota: this.getStorageSummary(),
            idempotent: false
          };
        });
        return result;
      } catch (err) {
        await fs.rm(blobPath, { force: true }).catch(() => undefined);
        throw err;
      }
    });
  }

  addRef(input: {
    attachmentId: string;
    refKind: AttachmentRefKind;
    refId: string;
    scope?: AttachmentScope;
  }): AttachmentRefRecord {
    const refId = input.refId?.trim();
    if (!refId) {
      throw new AttachmentStorageError(400, "invalid_ref_id", "refId is required");
    }
    return this.withWriteTx(() => {
      const blob = this.getBlob(input.attachmentId, input.scope);
      const existing = this.db
        .prepare(`SELECT * FROM attachment_refs WHERE attachment_id = ? AND ref_kind = ? AND ref_id = ?`)
        .get(blob.id, input.refKind, refId) as Record<string, unknown> | undefined;
      if (existing) return mapRefRow(existing);
      const id = `ref_${randomUUID().replace(/-/g, "")}`;
      const nowIso = new Date(this.now()).toISOString();
      this.db
        .prepare(
          `INSERT INTO attachment_refs (id, attachment_id, ref_kind, ref_id, workspace_id, thread_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, blob.id, input.refKind, refId, blob.workspaceId, blob.threadId, nowIso);
      const row = this.db
        .prepare(`SELECT * FROM attachment_refs WHERE id = ?`)
        .get(id) as Record<string, unknown>;
      return mapRefRow(row);
    });
  }

  removeRef(attachmentId: string, refKind: AttachmentRefKind, refId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM attachment_refs WHERE attachment_id = ? AND ref_kind = ? AND ref_id = ?`)
      .run(attachmentId, refKind, refId);
    return Number(res.changes) > 0;
  }

  listRefs(attachmentId: string): AttachmentRefRecord[] {
    if (!isValidAttachmentId(attachmentId)) return [];
    const rows = this.db
      .prepare(`SELECT * FROM attachment_refs WHERE attachment_id = ? ORDER BY created_at ASC`)
      .all(attachmentId) as Array<Record<string, unknown>>;
    return rows.map(mapRefRow);
  }

  releaseThreadRefs(threadId: string): number {
    const clean = threadId?.trim();
    if (!clean) return 0;
    return this.withWriteTx(() => {
      const res = this.db.prepare(`DELETE FROM attachment_refs WHERE thread_id = ?`).run(clean);
      return Number(res.changes);
    });
  }

  async releaseWorkspaceRefs(workspaceId: string): Promise<number> {
    const clean = workspaceId?.trim();
    if (!clean) return 0;
    await this.ensureDirs();
    const { releasedRefs, activeUploadIds } = this.withWriteTx(() => {
      const refsRes = this.db.prepare(`DELETE FROM attachment_refs WHERE workspace_id = ?`).run(clean);
      const pendingRows = this.db
        .prepare(
          `SELECT id FROM attachment_uploads
           WHERE workspace_id = ? AND state IN ('uploading', 'finalizing')`
        )
        .all(clean) as Array<{ id: string }>;
      return {
        releasedRefs: Number(refsRes.changes),
        activeUploadIds: pendingRows.map((row) => row.id)
      };
    });
    const nowIso = new Date(this.now()).toISOString();
    for (const uploadId of activeUploadIds) {
      await this.withUploadLock(uploadId, async () => {
        const aborted = this.withWriteTx(() => {
          const res = this.db
            .prepare(
              `UPDATE attachment_uploads
               SET state = 'aborted', reserved_bytes = 0, client_upload_key = NULL, updated_at = ?
               WHERE id = ? AND workspace_id = ? AND state IN ('uploading', 'finalizing')`
            )
            .run(nowIso, uploadId, clean);
          return Number(res.changes) > 0;
        });
        if (aborted) {
          await fs.rm(this.resolveRel(`uploads/${uploadId}.part`), { force: true }).catch(() => undefined);
        }
      });
    }
    return releasedRefs;
  }

  async deleteBlob(attachmentId: string, scope?: AttachmentScope): Promise<void> {
    const blob = this.getBlob(attachmentId, scope);
    this.withWriteTx(() => {
      const countRow = this.db
        .prepare(`SELECT COUNT(*) AS n FROM attachment_refs WHERE attachment_id = ?`)
        .get(blob.id) as { n: number };
      if (Number(countRow.n) > 0) {
        throw new AttachmentStorageError(
          409,
          "attachment_referenced",
          "Attachment is still referenced by an active draft, message, or queue"
        );
      }
      this.db.prepare(`DELETE FROM attachment_blobs WHERE id = ?`).run(blob.id);
    });
    await this.unlinkBlobFiles(blob.id);
  }

  private async unlinkBlobFiles(attachmentId: string): Promise<void> {
    const binPath = this.resolveRel(`blobs/${attachmentId}.bin`);
    await fs.rm(binPath, { force: true }).catch(() => undefined);
    try {
      const entries = await fs.readdir(this.derivedDir);
      for (const name of entries) {
        if (name === attachmentId || name.startsWith(`${attachmentId}.`)) {
          await fs.rm(path.join(this.derivedDir, name), { recursive: true, force: true }).catch(() => undefined);
        }
      }
    } catch {
      // derivedDir may not exist yet
    }
  }

  async reconcileOnStartup(): Promise<{
    recoveredUploads: number;
    reconciledPartSizes: number;
    abortedMissingParts: number;
    removedOrphanFiles: number;
  }> {
    if (this.reconcileInFlight) {
      return this.reconcileInFlight;
    }
    const run = this.runReconcileOnStartup().finally(() => {
      if (this.reconcileInFlight === run) {
        this.reconcileInFlight = null;
      }
    });
    this.reconcileInFlight = run;
    return run;
  }

  private async runReconcileOnStartup(): Promise<{
    recoveredUploads: number;
    reconciledPartSizes: number;
    abortedMissingParts: number;
    removedOrphanFiles: number;
  }> {
    await this.ensureDirs();
    let recoveredUploads = 0;
    let reconciledPartSizes = 0;
    let abortedMissingParts = 0;
    let removedOrphanFiles = 0;

    const activeRows = this.db
      .prepare(`SELECT id FROM attachment_uploads WHERE state IN ('uploading', 'finalizing')`)
      .all() as Array<{ id: string }>;

    for (const { id: uploadId } of activeRows) {
      await this.withUploadLock(uploadId, async () => {
        const upload = this.getUploadRaw(uploadId);
        if (!upload || (upload.state !== "uploading" && upload.state !== "finalizing")) {
          return;
        }
        const partPath = this.resolveRel(`uploads/${upload.id}.part`);
        const blobPath = this.resolveRel(`blobs/${upload.attachmentId}.bin`);

        if (upload.state === "finalizing") {
          let blobExists = false;
          try {
            const st = await fs.lstat(blobPath);
            blobExists = !st.isSymbolicLink() && st.isFile();
          } catch {
            blobExists = false;
          }
          if (blobExists) {
            const existingBlob = this.getBlobRaw(upload.attachmentId);
            const sha = existingBlob ? null : await computeFileSha256(blobPath);
            const nowIso = new Date(this.now()).toISOString();
            const marked = this.withWriteTx(() => {
              const latest = this.getUploadRaw(upload.id);
              if (!latest || latest.state !== "finalizing") return false;
              if (!this.getBlobRaw(latest.attachmentId) && sha) {
                this.db
                  .prepare(
                    `INSERT OR IGNORE INTO attachment_blobs (
                       id, workspace_id, thread_id, filename, declared_mime, detected_mime,
                       size_bytes, derived_bytes, sha256, status, safety_status, safety_json,
                       storage_rel_path, parent_attachment_id, created_at, updated_at, finalized_at
                     ) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, ?, 'quarantined', 'pending', NULL, ?, NULL, ?, ?, ?)`
                  )
                  .run(
                    latest.attachmentId,
                    latest.workspaceId,
                    latest.threadId,
                    latest.filename,
                    latest.declaredMime,
                    latest.expectedBytes,
                    sha,
                    `blobs/${latest.attachmentId}.bin`,
                    latest.createdAt,
                    nowIso,
                    nowIso
                  );
              }
              this.db
                .prepare(
                  `UPDATE attachment_uploads SET state = 'completed', reserved_bytes = 0, updated_at = ? WHERE id = ? AND state = 'finalizing'`
                )
                .run(nowIso, latest.id);
              return true;
            });
            if (marked) {
              await fs.rm(partPath, { force: true }).catch(() => undefined);
              recoveredUploads += 1;
            }
            return;
          }
        }

        let partStat: fsSync.Stats | null = null;
        try {
          const st = await fs.lstat(partPath);
          if (!st.isSymbolicLink() && st.isFile()) {
            partStat = st;
          }
        } catch {
          partStat = null;
        }

        const nowIso = new Date(this.now()).toISOString();
        if (!partStat) {
          const aborted = this.withWriteTx(() => {
            const res = this.db
              .prepare(
                `UPDATE attachment_uploads
                 SET state = 'aborted', reserved_bytes = 0, client_upload_key = NULL, updated_at = ?
                 WHERE id = ? AND state IN ('uploading', 'finalizing')`
              )
              .run(nowIso, upload.id);
            return Number(res.changes) > 0;
          });
          if (aborted) abortedMissingParts += 1;
          return;
        }

        const safeSize = Math.min(partStat.size, upload.expectedBytes);
        if (partStat.size > safeSize) {
          await fs.truncate(partPath, safeSize);
        }
        if (safeSize !== upload.receivedBytes || upload.state === "finalizing") {
          const reconciled = this.withWriteTx(() => {
            const res = this.db
              .prepare(
                `UPDATE attachment_uploads
                 SET state = 'uploading', received_bytes = ?, updated_at = ?
                 WHERE id = ? AND state IN ('uploading', 'finalizing')`
              )
              .run(safeSize, nowIso, upload.id);
            return Number(res.changes) > 0;
          });
          if (reconciled) reconciledPartSizes += 1;
        }
      });
    }

    for (const file of await fs.readdir(this.uploadsDir)) {
      const m = /^(upl_[a-z0-9_-]+)\.part$/.exec(file);
      const id = m?.[1];
      if (id && this.uploadLocks.has(id)) continue;
      const keep =
        Boolean(id) &&
        Boolean(
          this.db
            .prepare(`SELECT 1 FROM attachment_uploads WHERE id = ? AND state IN ('uploading', 'finalizing')`)
            .get(id!)
        );
      if (!keep) {
        await fs.rm(path.join(this.uploadsDir, file), { recursive: true, force: true }).catch(() => undefined);
        removedOrphanFiles += 1;
      }
    }

    for (const file of await fs.readdir(this.blobsDir)) {
      const m = /^(att_[a-z0-9_-]+)\.bin$/.exec(file);
      const attId = m?.[1];
      const keep =
        Boolean(attId) &&
        Boolean(
          this.db
            .prepare(
              `SELECT 1 FROM attachment_blobs WHERE id = ? AND status != 'deleted'
               UNION ALL
               SELECT 1 FROM attachment_uploads WHERE attachment_id = ? AND state IN ('uploading', 'finalizing')
               LIMIT 1`
            )
            .get(attId!, attId!)
        );
      if (!keep) {
        await fs.rm(path.join(this.blobsDir, file), { recursive: true, force: true }).catch(() => undefined);
        removedOrphanFiles += 1;
      }
    }

    removedOrphanFiles += await this.reconcileDerivatives();

    return { recoveredUploads, reconciledPartSizes, abortedMissingParts, removedOrphanFiles };
  }

  async cleanupExpired(nowMs = this.now()): Promise<{
    expiredUploads: number;
    purgedBlobs: number;
    freedBytes: number;
  }> {
    await this.ensureDirs();
    const cutoffIso = new Date(nowMs - this.abandonedTtlMs).toISOString();
    const nowIso = new Date(nowMs).toISOString();

    const abandonedUploads = this.db
      .prepare(
        `SELECT id, reserved_bytes FROM attachment_uploads
         WHERE state IN ('uploading', 'finalizing') AND updated_at < ?`
      )
      .all(cutoffIso) as Array<{ id: string; reserved_bytes: number }>;

    let expiredUploads = 0;
    let freedBytes = 0;
    for (const u of abandonedUploads) {
      await this.withUploadLock(u.id, async () => {
        const changed = this.withWriteTx(() => {
          const res = this.db
            .prepare(
              `UPDATE attachment_uploads
               SET state = 'expired', reserved_bytes = 0, client_upload_key = NULL, updated_at = ?
               WHERE id = ? AND state IN ('uploading', 'finalizing') AND updated_at < ?`
            )
            .run(nowIso, u.id, cutoffIso);
          return Number(res.changes) > 0;
        });
        if (changed) {
          await fs.rm(this.resolveRel(`uploads/${u.id}.part`), { force: true }).catch(() => undefined);
          expiredUploads += 1;
          freedBytes += Number(u.reserved_bytes);
        }
      });
    }

    const unreferencedBlobs = this.db
      .prepare(
        `SELECT b.id, b.size_bytes, b.derived_bytes
         FROM attachment_blobs AS b
         WHERE b.status != 'deleted'
           AND b.updated_at < ?
           AND NOT EXISTS (SELECT 1 FROM attachment_refs AS r WHERE r.attachment_id = b.id)`
      )
      .all(cutoffIso) as Array<{ id: string; size_bytes: number; derived_bytes: number }>;

    let purgedBlobs = 0;
    for (const b of unreferencedBlobs) {
      const deleted = this.withWriteTx(() => {
        const refCheck = this.db
          .prepare(`SELECT COUNT(*) AS n FROM attachment_refs WHERE attachment_id = ?`)
          .get(b.id) as { n: number };
        if (Number(refCheck.n) > 0) return false;
        const res = this.db
          .prepare(`DELETE FROM attachment_blobs WHERE id = ? AND updated_at < ?`)
          .run(b.id, cutoffIso);
        return Number(res.changes) > 0;
      });
      if (deleted) {
        await this.unlinkBlobFiles(b.id);
        purgedBlobs += 1;
        freedBytes += Number(b.size_bytes) + Number(b.derived_bytes);
      }
    }

    return { expiredUploads, purgedBlobs, freedBytes };
  }
}
