import {
  ATTACHMENT_DEFAULT_CHUNK_BYTES,
  ATTACHMENT_WARN_MOBILE_BYTES,
  isValidAttachmentId,
  type AttachmentDraftItem,
  type AttachmentDraftItemState,
  type AttachmentSafetyReport,
  type AttachmentUploadRecord
} from "@luka-ai-hub/core/attachments";
import {
  abortAttachmentUpload,
  ApiError,
  completeAttachmentUpload,
  fetchAttachmentUploadStatus,
  initAttachmentUpload,
  uploadAttachmentChunk,
  type AttachmentUploadScopeInput
} from "../api.ts";
import { validateIntakeBatch, type AcceptedIntakeFile, type AttachmentIntakeSource } from "./attachmentIntake.ts";
import {
  addPlaceholderTiles,
  applyProgressBatch,
  createProgressBatcher,
  updateTileInPlace,
  type AttachmentStripState,
  type AttachmentTileView,
  type StripTransitionResult
} from "./attachmentTileStrip.ts";

export interface AttachmentUploadApi {
  initAttachmentUpload: typeof initAttachmentUpload;
  fetchAttachmentUploadStatus: typeof fetchAttachmentUploadStatus;
  uploadAttachmentChunk: typeof uploadAttachmentChunk;
  completeAttachmentUpload: typeof completeAttachmentUpload;
  abortAttachmentUpload: typeof abortAttachmentUpload;
}

const DEFAULT_UPLOAD_API: AttachmentUploadApi = {
  initAttachmentUpload,
  fetchAttachmentUploadStatus,
  uploadAttachmentChunk,
  completeAttachmentUpload,
  abortAttachmentUpload
};

export interface MobileUploadConfirmRequest {
  targetKey: string;
  totalBytes: number;
  fileCount: number;
  firstFilename: string;
  source: AttachmentIntakeSource;
  confirm: () => void;
  cancel: () => void;
}

export interface AttachmentUploadHost {
  getItems(targetKey: string): AttachmentDraftItem[];
  updateStrip(targetKey: string, apply: (state: AttachmentStripState) => StripTransitionResult): void;
  onDraftChanged(targetKey: string): void;
  onNotice(message: string, tone?: "info" | "error" | "success"): void;
  isMobileUpload?: () => boolean;
  requestMobileUploadConfirm?: (pending: MobileUploadConfirmRequest) => void;
}

interface LocalUploadEntry {
  clientItemId: string;
  targetKey: string;
  scope: AttachmentUploadScopeInput;
  file: File | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  uploadId: string | null;
  clientUploadKey: string | null;
  chunkSize: number;
  controller: AbortController | null;
  completed: boolean;
  disposed: boolean;
}

export type RetryTileOutcome =
  | { mode: "resumed" }
  | { mode: "needs_reselect" }
  | { mode: "noop" };

export interface AttachmentUploadManager {
  enqueueFiles(input: {
    targetKey: string;
    scope: AttachmentUploadScopeInput;
    files: readonly File[];
    source: AttachmentIntakeSource;
  }): AcceptedIntakeFile[];
  cancel(clientItemId: string): void;
  remove(clientItemId: string): void;
  retry(clientItemId: string, scopeOverride?: AttachmentUploadScopeInput): RetryTileOutcome;
  reselectFile(input: {
    clientItemId: string;
    targetKey: string;
    scope: AttachmentUploadScopeInput;
    file: File;
  }): boolean;
  pauseAllInFlight(): void;
  hasLocalFile(clientItemId: string): boolean;
  dispose(): void;
}

function nextUploadId(prefix: string): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "")}`;
    }
  } catch {
    // Fallback when crypto.randomUUID is unavailable
  }
  const rand = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 16);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

function createPreviewUrl(file: File, mimeType: string): string | null {
  if (!mimeType.startsWith("image/")) return null;
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    try {
      return URL.createObjectURL(file);
    } catch {
      return null;
    }
  }
  return null;
}

function isAbortLike(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { name?: unknown }).name === "AbortError");
}

function isUnreadableFileError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = String((err as { name?: unknown }).name ?? "");
  const message = String((err as { message?: unknown }).message ?? "").toLowerCase();
  return (
    name === "NotReadableError" ||
    name === "SecurityError" ||
    name === "NotFoundError" ||
    message.includes("could not be read") ||
    message.includes("permission")
  );
}

async function readFileSliceBuffer(file: File, start: number, end: number): Promise<ArrayBuffer> {
  const slice = file.slice(start, end);
  if (typeof slice.arrayBuffer === "function") {
    return await slice.arrayBuffer();
  }
  if (typeof FileReader !== "undefined") {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error("Unexpected FileReader result"));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
      reader.readAsArrayBuffer(slice);
    });
  }
  throw new Error("Binary file slicing is unavailable in this environment");
}

function safetySummaryNote(
  status: AttachmentDraftItemState,
  report: AttachmentSafetyReport | null
): string | null {
  if (!report) return null;
  const primary = report.findings[0];
  if (primary?.title) {
    return primary.detail ? `${primary.title}: ${primary.detail}` : primary.title;
  }
  if (status === "quarantined") return "Held for review before sending.";
  if (status === "blocked") return "Blocked by attachment safety scan.";
  if (status === "redacted") return "Redacted copy ready.";
  return null;
}

function errorStatusCode(err: unknown): number | null {
  if (err instanceof ApiError) return err.status;
  if (err && typeof err === "object" && typeof (err as { status?: unknown }).status === "number") {
    return (err as { status: number }).status;
  }
  return null;
}

function errorCodeFromBody(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const body = (err as { body?: unknown }).body;
  if (body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string") {
    return (body as { code: string }).code;
  }
  return null;
}

function errorMessageFrom(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return fallback;
}

export function createAttachmentUploadManager(opts: {
  host: AttachmentUploadHost;
  api?: Partial<AttachmentUploadApi>;
  maxConcurrent?: number;
  scheduleFrame?: {
    request: (cb: () => void) => number;
    cancel: (handle: number) => void;
  };
}): AttachmentUploadManager {
  const api: AttachmentUploadApi = { ...DEFAULT_UPLOAD_API, ...opts.api };
  const host = opts.host;
  const maxConcurrent = Math.max(1, opts.maxConcurrent ?? 3);

  const entries = new Map<string, LocalUploadEntry>();
  const targetByItemId = new Map<string, string>();
  const pendingQueue: string[] = [];
  const activeIds = new Set<string>();
  let managerDisposed = false;

  const progressBatcher = createProgressBatcher((updates) => {
    const grouped = new Map<string, typeof updates>();
    for (const u of updates) {
      const targetKey = targetByItemId.get(u.clientItemId);
      if (!targetKey) continue;
      const list = grouped.get(targetKey) ?? [];
      list.push(u);
      grouped.set(targetKey, list);
    }
    for (const [targetKey, batch] of grouped) {
      host.updateStrip(targetKey, (cur) => applyProgressBatch(cur, batch));
    }
  }, opts.scheduleFrame);

  const pumpQueue = () => {
    if (managerDisposed) return;
    while (activeIds.size < maxConcurrent && pendingQueue.length > 0) {
      const nextId = pendingQueue.shift();
      if (!nextId) break;
      const entry = entries.get(nextId);
      if (!entry || entry.disposed || !entry.file) continue;
      activeIds.add(nextId);
      void runEntryUpload(entry).finally(() => {
        activeIds.delete(nextId);
        pumpQueue();
      });
    }
  };

  const applyCompletedRecord = (
    entry: LocalUploadEntry,
    res: Awaited<ReturnType<AttachmentUploadApi["completeAttachmentUpload"]>>
  ) => {
    const attachment = res.attachment;
    const mappedState: AttachmentDraftItemState =
      attachment.status === "deleted" ? "blocked" : attachment.status;
    const note = safetySummaryNote(mappedState, res.safetyReport);
    host.updateStrip(entry.targetKey, (cur) =>
      updateTileInPlace(cur, entry.clientItemId, {
        isPlaceholder: false,
        hasEntered: true,
        preparingStage: "ready",
        preparingLabel: null,
        errorMessage: mappedState === "blocked" ? note : null,
        item: {
          attachmentId: isValidAttachmentId(attachment.id) ? attachment.id : null,
          uploadId: res.upload.id,
          filename: attachment.filename,
          mimeType: attachment.declaredMime,
          sizeBytes: attachment.sizeBytes,
          acknowledgedBytes: attachment.sizeBytes,
          state: mappedState,
          safetyStatus: attachment.safetyStatus,
          sha256: attachment.sha256,
          statusNote: note
        }
      })
    );
    entry.file = null;
    entry.completed = true;
    host.onDraftChanged(entry.targetKey);
  };

  const runEntryUpload = async (entry: LocalUploadEntry) => {
    const file = entry.file;
    if (!file || entry.disposed || managerDisposed) return;
    const controller = new AbortController();
    entry.controller = controller;

    try {
      let uploadRec: AttachmentUploadRecord | null = null;
      let startOffset = 0;

      if (entry.uploadId) {
        try {
          const statusRes = await api.fetchAttachmentUploadStatus(
            entry.uploadId,
            entry.scope,
            controller.signal
          );
          if (statusRes.upload.state === "completed") {
            host.updateStrip(entry.targetKey, (cur) =>
              updateTileInPlace(cur, entry.clientItemId, {
                preparingStage: "scanning",
                preparingLabel: "Checking safety…"
              })
            );
            const completed = await api.completeAttachmentUpload({
              uploadId: statusRes.upload.id,
              scope: entry.scope,
              signal: controller.signal
            });
            applyCompletedRecord(entry, completed);
            return;
          }
          if (statusRes.upload.state === "uploading" || statusRes.upload.state === "finalizing") {
            uploadRec = statusRes.upload;
            startOffset = statusRes.upload.receivedBytes;
          } else {
            entry.uploadId = null;
            entry.clientUploadKey = nextUploadId("ck");
          }
        } catch (err) {
          if (isAbortLike(err) || controller.signal.aborted || entry.disposed) return;
          const status = errorStatusCode(err);
          if (status === 404) {
            entry.uploadId = null;
            entry.clientUploadKey = nextUploadId("ck");
          } else {
            throw err;
          }
        }
      }

      if (!uploadRec) {
        entry.clientUploadKey = entry.clientUploadKey ?? nextUploadId("ck");
        const initRes = await api.initAttachmentUpload(
          {
            workspaceId: entry.scope.workspaceId,
            threadId: entry.scope.threadId ?? null,
            filename: entry.filename,
            mimeType: entry.mimeType,
            expectedBytes: entry.sizeBytes,
            clientUploadKey: entry.clientUploadKey,
            chunkSize: entry.chunkSize
          },
          controller.signal
        );
        uploadRec = initRes.upload;
        entry.uploadId = uploadRec.id;
        entry.chunkSize = uploadRec.chunkSize || ATTACHMENT_DEFAULT_CHUNK_BYTES;
        startOffset = uploadRec.receivedBytes;
        host.updateStrip(entry.targetKey, (cur) =>
          updateTileInPlace(cur, entry.clientItemId, {
            isPlaceholder: false,
            hasEntered: true,
            item: {
              uploadId: uploadRec!.id,
              acknowledgedBytes: startOffset,
              state: "uploading"
            }
          })
        );
      }

      if (controller.signal.aborted || entry.disposed) return;

      const totalBytes = uploadRec.expectedBytes || entry.sizeBytes;
      const chunkSize = Math.max(1024, uploadRec.chunkSize || entry.chunkSize);
      let offset = Math.max(0, Math.min(totalBytes, startOffset));

      if (offset > 0) {
        progressBatcher.push({
          clientItemId: entry.clientItemId,
          acknowledgedBytes: offset,
          sizeBytes: totalBytes,
          state: "uploading"
        });
      }

      while (offset < totalBytes) {
        if (controller.signal.aborted || entry.disposed) return;
        const nextEnd = Math.min(totalBytes, offset + chunkSize);
        let chunkBuf: ArrayBuffer;
        try {
          chunkBuf = await readFileSliceBuffer(file, offset, nextEnd);
        } catch (readErr) {
          if (isUnreadableFileError(readErr)) {
            entry.file = null;
            host.updateStrip(entry.targetKey, (cur) =>
              updateTileInPlace(cur, entry.clientItemId, {
                isPlaceholder: false,
                hasEntered: true,
                preparingStage: "idle",
                preparingLabel: null,
                errorMessage: "File access expired — tap Retry to reselect",
                item: {
                  state: "needs_reselect",
                  statusNote: "File access expired — tap Retry to reselect"
                }
              })
            );
            return;
          }
          throw readErr;
        }
        if (controller.signal.aborted || entry.disposed) return;

        const chunkRes = await api.uploadAttachmentChunk({
          uploadId: uploadRec.id,
          scope: entry.scope,
          offset,
          chunk: chunkBuf,
          signal: controller.signal
        });
        if (chunkRes.upload.receivedBytes <= offset) {
          throw new Error("Upload progress stalled");
        }
        offset = chunkRes.upload.receivedBytes;
        progressBatcher.push({
          clientItemId: entry.clientItemId,
          acknowledgedBytes: offset,
          sizeBytes: totalBytes,
          state: "uploading"
        });
      }

      progressBatcher.flushNow();
      if (controller.signal.aborted || entry.disposed) return;

      host.updateStrip(entry.targetKey, (cur) =>
        updateTileInPlace(cur, entry.clientItemId, {
          isPlaceholder: false,
          hasEntered: true,
          preparingStage: "scanning",
          preparingLabel: "Checking safety…"
        })
      );

      const completed = await api.completeAttachmentUpload({
        uploadId: uploadRec.id,
        scope: entry.scope,
        signal: controller.signal
      });
      if (controller.signal.aborted || entry.disposed) return;
      applyCompletedRecord(entry, completed);
    } catch (err) {
      if (isAbortLike(err) || controller.signal.aborted || entry.disposed) return;

      const status = errorStatusCode(err);
      const code = errorCodeFromBody(err);

      if (isUnreadableFileError(err)) {
        entry.file = null;
        host.updateStrip(entry.targetKey, (cur) =>
          updateTileInPlace(cur, entry.clientItemId, {
            isPlaceholder: false,
            hasEntered: true,
            preparingStage: "idle",
            preparingLabel: null,
            errorMessage: "File access expired — tap Retry to reselect",
            item: {
              state: "needs_reselect",
              statusNote: "File access expired — tap Retry to reselect"
            }
          })
        );
        return;
      }

      if (status === 415 || status === 422 || code === "dangerous_file_rejected" || code === "video_not_supported") {
        const msg = errorMessageFrom(err, "Rejected by safety scanner");
        entry.file = null;
        host.updateStrip(entry.targetKey, (cur) =>
          updateTileInPlace(cur, entry.clientItemId, {
            isPlaceholder: false,
            hasEntered: true,
            preparingStage: "ready",
            preparingLabel: null,
            errorMessage: msg,
            item: {
              state: "blocked",
              safetyStatus: "blocked",
              statusNote: msg
            }
          })
        );
        host.onNotice(`${entry.filename}: ${msg}`, "error");
        return;
      }

      if (status === 507 || code === "storage_limit_exceeded") {
        const msg = "Storage limit reached (10 GB).";
        host.updateStrip(entry.targetKey, (cur) =>
          updateTileInPlace(cur, entry.clientItemId, {
            isPlaceholder: false,
            hasEntered: true,
            preparingStage: "idle",
            preparingLabel: null,
            errorMessage: msg,
            item: {
              state: "error",
              statusNote: msg
            }
          })
        );
        host.onNotice(msg, "error");
        return;
      }

      const msg = errorMessageFrom(err, "Upload interrupted");
      const nextState: AttachmentDraftItemState = entry.uploadId ? "paused" : "error";
      host.updateStrip(entry.targetKey, (cur) =>
        updateTileInPlace(cur, entry.clientItemId, {
          isPlaceholder: false,
          hasEntered: true,
          preparingStage: "idle",
          preparingLabel: null,
          errorMessage: msg,
          item: {
            uploadId: entry.uploadId,
            state: nextState,
            statusNote: msg
          }
        })
      );
    } finally {
      if (entry.controller === controller) {
        entry.controller = null;
      }
    }
  };

  const commitAcceptedBatch = (
    targetKey: string,
    scope: AttachmentUploadScopeInput,
    acceptedList: readonly AcceptedIntakeFile[]
  ): AcceptedIntakeFile[] => {
    if (managerDisposed || acceptedList.length === 0) return [];
    const tiles: AttachmentTileView[] = acceptedList.map((accepted) => {
      const clientItemId = nextUploadId("itm");
      const entry: LocalUploadEntry = {
        clientItemId,
        targetKey,
        scope: { workspaceId: scope.workspaceId, threadId: scope.threadId ?? null },
        file: accepted.file,
        filename: accepted.filename,
        mimeType: accepted.mimeType,
        sizeBytes: accepted.sizeBytes,
        uploadId: null,
        clientUploadKey: nextUploadId("ck"),
        chunkSize: ATTACHMENT_DEFAULT_CHUNK_BYTES,
        controller: null,
        completed: false,
        disposed: false
      };
      entries.set(clientItemId, entry);
      targetByItemId.set(clientItemId, targetKey);
      pendingQueue.push(clientItemId);

      return {
        item: {
          clientItemId,
          attachmentId: null,
          uploadId: null,
          filename: accepted.filename,
          mimeType: accepted.mimeType,
          sizeBytes: accepted.sizeBytes,
          acknowledgedBytes: 0,
          state: "uploading",
          destination: "agent_only",
          workspaceRelPath: null,
          selection: null
        },
        previewUrl: createPreviewUrl(accepted.file, accepted.mimeType),
        preparingStage: "idle",
        isPlaceholder: true,
        hasEntered: false
      };
    });

    host.updateStrip(targetKey, (cur) => addPlaceholderTiles(cur, tiles));
    pumpQueue();
    return [...acceptedList];
  };

  const commitReselectFile = (
    clientItemId: string,
    targetKey: string,
    scope: AttachmentUploadScopeInput,
    accepted: AcceptedIntakeFile
  ) => {
    if (managerDisposed) return;
    const prev = entries.get(clientItemId);
    prev?.controller?.abort();

    const entry: LocalUploadEntry = {
      clientItemId,
      targetKey,
      scope: { workspaceId: scope.workspaceId, threadId: scope.threadId ?? null },
      file: accepted.file,
      filename: accepted.filename,
      mimeType: accepted.mimeType,
      sizeBytes: accepted.sizeBytes,
      uploadId: null,
      clientUploadKey: nextUploadId("ck"),
      chunkSize: ATTACHMENT_DEFAULT_CHUNK_BYTES,
      controller: null,
      completed: false,
      disposed: false
    };
    entries.set(clientItemId, entry);
    targetByItemId.set(clientItemId, targetKey);

    host.updateStrip(targetKey, (cur) =>
      updateTileInPlace(cur, clientItemId, {
        previewUrl: createPreviewUrl(accepted.file, accepted.mimeType),
        isPlaceholder: false,
        hasEntered: true,
        preparingStage: "idle",
        preparingLabel: null,
        errorMessage: null,
        item: {
          attachmentId: null,
          uploadId: null,
          filename: accepted.filename,
          mimeType: accepted.mimeType,
          sizeBytes: accepted.sizeBytes,
          acknowledgedBytes: 0,
          state: "uploading",
          safetyStatus: "pending",
          sha256: null,
          statusNote: null
        }
      })
    );
    if (!pendingQueue.includes(clientItemId)) {
      pendingQueue.push(clientItemId);
    }
    pumpQueue();
  };

  return {
    enqueueFiles({ targetKey, scope, files, source }) {
      if (managerDisposed || files.length === 0) return [];
      const currentItems = host.getItems(targetKey);
      const result = validateIntakeBatch(files, currentItems, { source });
      if (result.summaryMessage) {
        host.onNotice(result.summaryMessage, "error");
      }
      if (result.accepted.length === 0) return [];

      const batchBytes = result.accepted.reduce((sum, f) => sum + f.sizeBytes, 0);
      if (host.isMobileUpload?.() && batchBytes > ATTACHMENT_WARN_MOBILE_BYTES && host.requestMobileUploadConfirm) {
        const queuedFiles = result.accepted.map((a) => a.file);
        host.requestMobileUploadConfirm({
          targetKey,
          totalBytes: batchBytes,
          fileCount: result.accepted.length,
          firstFilename: result.accepted[0]!.filename,
          source,
          confirm: () => {
            if (managerDisposed) return;
            const recheck = validateIntakeBatch(queuedFiles, host.getItems(targetKey), { source });
            if (recheck.summaryMessage) host.onNotice(recheck.summaryMessage, "error");
            commitAcceptedBatch(targetKey, scope, recheck.accepted);
          },
          cancel: () => {}
        });
        return [];
      }

      return commitAcceptedBatch(targetKey, scope, result.accepted);
    },

    cancel(clientItemId) {
      const entry = entries.get(clientItemId);
      if (!entry) return;
      const qIdx = pendingQueue.indexOf(clientItemId);
      if (qIdx >= 0) pendingQueue.splice(qIdx, 1);
      entry.controller?.abort();
      entry.controller = null;
      const uploadId = entry.uploadId;
      entry.uploadId = null;
      entry.clientUploadKey = nextUploadId("ck");
      if (uploadId && !entry.completed) {
        void api.abortAttachmentUpload(uploadId, entry.scope).catch(() => undefined);
      }
    },

    remove(clientItemId) {
      const entry = entries.get(clientItemId);
      if (!entry) return;
      entry.disposed = true;
      const qIdx = pendingQueue.indexOf(clientItemId);
      if (qIdx >= 0) pendingQueue.splice(qIdx, 1);
      entry.controller?.abort();
      entry.controller = null;
      entry.file = null;
      const uploadId = entry.uploadId;
      const wasCompleted = entry.completed;
      entries.delete(clientItemId);
      targetByItemId.delete(clientItemId);
      if (uploadId && !wasCompleted) {
        void api.abortAttachmentUpload(uploadId, entry.scope).catch(() => undefined);
      }
    },

    retry(clientItemId, scopeOverride) {
      const entry = entries.get(clientItemId);
      if (!entry || entry.disposed) {
        return { mode: "needs_reselect" };
      }
      if (scopeOverride) {
        entry.scope = {
          workspaceId: scopeOverride.workspaceId,
          threadId: scopeOverride.threadId ?? null
        };
      }
      if (!entry.file) {
        return { mode: "needs_reselect" };
      }
      if (activeIds.has(clientItemId)) {
        return { mode: "noop" };
      }
      if (!pendingQueue.includes(clientItemId)) {
        pendingQueue.push(clientItemId);
      }
      pumpQueue();
      return { mode: "resumed" };
    },

    reselectFile({ clientItemId, targetKey, scope, file }) {
      const others = host.getItems(targetKey).filter((item) => item.clientItemId !== clientItemId);
      const check = validateIntakeBatch([file], others, { source: "reselect" });
      if (check.summaryMessage) {
        host.onNotice(check.summaryMessage, "error");
      }
      const accepted = check.accepted[0];
      if (!accepted) return false;

      if (host.isMobileUpload?.() && accepted.sizeBytes > ATTACHMENT_WARN_MOBILE_BYTES && host.requestMobileUploadConfirm) {
        host.requestMobileUploadConfirm({
          targetKey,
          totalBytes: accepted.sizeBytes,
          fileCount: 1,
          firstFilename: accepted.filename,
          source: "reselect",
          confirm: () => {
            if (managerDisposed) return;
            const latestOthers = host.getItems(targetKey).filter((item) => item.clientItemId !== clientItemId);
            const recheck = validateIntakeBatch([accepted.file], latestOthers, { source: "reselect" });
            if (recheck.summaryMessage) host.onNotice(recheck.summaryMessage, "error");
            if (recheck.accepted[0]) commitReselectFile(clientItemId, targetKey, scope, recheck.accepted[0]);
          },
          cancel: () => {}
        });
        return false;
      }

      commitReselectFile(clientItemId, targetKey, scope, accepted);
      return true;
    },

    pauseAllInFlight() {
      for (const entry of entries.values()) {
        if (!entry.file || entry.disposed) continue;
        const isQueued = pendingQueue.includes(entry.clientItemId);
        const isRunning = activeIds.has(entry.clientItemId);
        if (!isQueued && !isRunning) continue;
        if (isQueued) {
          const qIdx = pendingQueue.indexOf(entry.clientItemId);
          if (qIdx >= 0) pendingQueue.splice(qIdx, 1);
        }
        entry.controller?.abort();
        entry.controller = null;
        host.updateStrip(entry.targetKey, (cur) =>
          updateTileInPlace(cur, entry.clientItemId, {
            isPlaceholder: false,
            hasEntered: true,
            preparingStage: "idle",
            preparingLabel: null,
            item: {
              state: "paused",
              statusNote: "Paused in background — tap Retry to resume"
            }
          })
        );
      }
    },

    hasLocalFile(clientItemId) {
      return Boolean(entries.get(clientItemId)?.file);
    },

    dispose() {
      managerDisposed = true;
      pendingQueue.length = 0;
      progressBatcher.dispose();
      for (const entry of entries.values()) {
        entry.disposed = true;
        entry.controller?.abort();
        entry.controller = null;
        entry.file = null;
      }
      entries.clear();
      targetByItemId.clear();
      activeIds.clear();
    }
  };
}
