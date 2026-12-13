import {
  ATTACHMENT_DESTINATION_MODES,
  ATTACHMENT_DRAFT_ITEM_STATES,
  ATTACHMENT_DRAFT_RESIZE_PRESETS,
  ATTACHMENT_DRAFT_SELECTION_MODES,
  PRE_THREAD_KEY_RE,
  isValidPreThreadKey,
  sanitizeAttachmentFilename,
  type AttachmentDraftConflictRecord,
  type AttachmentDraftConflictResolutionAction,
  type AttachmentDraftItem,
  type AttachmentDraftItemState,
  type AttachmentDraftRecord,
  type AttachmentDraftSelection,
  type AttachmentSafetyStatus
} from "@luka-ai-hub/core/attachments";
import {
  ApiError,
  AttachmentDraftAlreadySentError,
  AttachmentDraftConflictError,
  clearAttachmentDraft,
  fetchAttachmentDraft,
  importLegacyAttachmentDraft,
  promotePreThreadAttachmentDraft,
  resolveAttachmentDraftConflict,
  saveAttachmentDraft,
  type AttachmentDraftImportPayload,
  type AttachmentDraftPromotePayload,
  type AttachmentDraftResolveConflictPayload,
  type AttachmentDraftStatePayload,
  type AttachmentDraftTargetInput
} from "../api.ts";
import { loadComposerDrafts } from "./composerDrafts.ts";

export interface DraftSyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface AttachmentDraftOutboxEntry {
  targetKey: string;
  workspaceId: string;
  threadId: string | null;
  preThreadKey: string | null;
  baseRevision: number;
  text: string;
  items: AttachmentDraftItem[];
  deviceId: string | null;
  queuedAt: number;
  editToken: number;
}

export interface AttachmentDraftSyncClient {
  fetchAttachmentDraft: typeof fetchAttachmentDraft;
  saveAttachmentDraft: typeof saveAttachmentDraft;
  importLegacyAttachmentDraft: typeof importLegacyAttachmentDraft;
  promotePreThreadAttachmentDraft: typeof promotePreThreadAttachmentDraft;
  resolveAttachmentDraftConflict: typeof resolveAttachmentDraftConflict;
  clearAttachmentDraft: typeof clearAttachmentDraft;
}

export type FlushTargetResult =
  | { status: "empty" }
  | {
      status: "synced";
      draft: AttachmentDraftRecord;
      conflicts: AttachmentDraftConflictRecord[];
      hadConcurrentEdit: boolean;
    }
  | {
      status: "conflict";
      error: AttachmentDraftConflictError;
      draft: AttachmentDraftRecord | null;
      conflict: AttachmentDraftConflictRecord | null;
      conflicts: AttachmentDraftConflictRecord[];
    }
  | {
      status: "already_sent";
      error: AttachmentDraftAlreadySentError;
      draft: AttachmentDraftRecord | null;
      conflict: AttachmentDraftConflictRecord | null;
      conflicts: AttachmentDraftConflictRecord[];
    }
  | {
      status: "rejected";
      statusCode: number;
      error: unknown;
    }
  | {
      status: "deferred";
      statusCode?: number;
      error: unknown;
    };

export const ATTACHMENT_DRAFT_OUTBOX_KEY = "luka-hub-attachment-draft-outbox-v1";
export const ATTACHMENT_PRE_THREAD_KEYS_KEY = "luka-hub-attachment-ptk-v1";
export const ATTACHMENT_DEVICE_ID_KEY = "luka-hub-attachment-device-id-v1";
const LEGACY_COMPOSER_DRAFTS_KEY = "luka-hub-composer-drafts-v1";

const SAFETY_STATUSES = new Set<AttachmentSafetyStatus>([
  "pending",
  "clean",
  "warning",
  "blocked",
  "redacted"
]);

const DEFAULT_CLIENT: AttachmentDraftSyncClient = {
  fetchAttachmentDraft,
  saveAttachmentDraft,
  importLegacyAttachmentDraft,
  promotePreThreadAttachmentDraft,
  resolveAttachmentDraftConflict,
  clearAttachmentDraft
};

let monotonicEditSeq = 0;

function defaultStorage(): DraftSyncStorage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function generateId(prefix: string): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "")}`;
    }
  } catch {
    // Fall back to Math.random when crypto.randomUUID is unavailable
  }
  const rand = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 16);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

function readJsonRecord<T>(storage: DraftSyncStorage | null, key: string): Record<string, T> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, T>;
  } catch {
    return {};
  }
}

function writeJsonRecord<T>(storage: DraftSyncStorage | null, key: string, map: Record<string, T>): void {
  if (!storage) return;
  try {
    if (Object.keys(map).length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(map));
    }
  } catch {
    // Ignore localStorage quota/privacy errors gracefully.
  }
}

export function getOrCreateAttachmentDeviceId(storage: DraftSyncStorage | null = defaultStorage()): string {
  if (!storage) return generateId("dev");
  try {
    const existing = storage.getItem(ATTACHMENT_DEVICE_ID_KEY)?.trim();
    if (existing) return existing;
    const created = generateId("dev");
    storage.setItem(ATTACHMENT_DEVICE_ID_KEY, created);
    return created;
  } catch {
    return generateId("dev");
  }
}

export function peekPreThreadKey(
  workspaceId: string,
  storage: DraftSyncStorage | null = defaultStorage()
): string | null {
  const ws = workspaceId.trim();
  if (!ws) return null;
  const map = readJsonRecord<unknown>(storage, ATTACHMENT_PRE_THREAD_KEYS_KEY);
  const existing = map[ws];
  return isValidPreThreadKey(existing) ? existing : null;
}

export function getOrCreatePreThreadKey(
  workspaceId: string,
  storage: DraftSyncStorage | null = defaultStorage()
): string {
  const ws = workspaceId.trim();
  if (!ws) {
    throw new Error("workspaceId is required");
  }
  const map = readJsonRecord<string>(storage, ATTACHMENT_PRE_THREAD_KEYS_KEY);
  const existing = map[ws];
  if (isValidPreThreadKey(existing)) {
    return existing;
  }
  const created = generateId("ptk");
  if (!PRE_THREAD_KEY_RE.test(created)) {
    throw new Error("Failed to generate valid preThreadKey");
  }
  map[ws] = created;
  writeJsonRecord(storage, ATTACHMENT_PRE_THREAD_KEYS_KEY, map);
  return created;
}

export function resetPreThreadKey(
  workspaceId: string,
  storage: DraftSyncStorage | null = defaultStorage()
): string {
  const ws = workspaceId.trim();
  if (!ws) {
    throw new Error("workspaceId is required");
  }
  const map = readJsonRecord<string>(storage, ATTACHMENT_PRE_THREAD_KEYS_KEY);
  const next = generateId("ptk");
  map[ws] = next;
  writeJsonRecord(storage, ATTACHMENT_PRE_THREAD_KEYS_KEY, map);
  return next;
}

export function draftTargetKey(target: AttachmentDraftTargetInput): string {
  const ws = target.workspaceId.trim();
  const threadId = target.threadId?.trim();
  if (threadId) return `thread:${ws}:${threadId}`;
  const preThreadKey = target.preThreadKey?.trim() ?? "";
  return `pre:${ws}:${preThreadKey}`;
}

export function sanitizeSelectionForOutbox(raw: unknown): AttachmentDraftSelection | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: AttachmentDraftSelection = {};

  if (Array.isArray(src.pages)) {
    const pages = Array.from(
      new Set(
        src.pages.filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1)
      )
    ).slice(0, 500);
    if (pages.length > 0) out.pages = pages;
  }

  if (typeof src.pageRange === "string") {
    const trimmed = src.pageRange.trim().slice(0, 128);
    if (trimmed) out.pageRange = trimmed;
  }

  if (
    typeof src.resizePreset === "string" &&
    (ATTACHMENT_DRAFT_RESIZE_PRESETS as readonly string[]).includes(src.resizePreset)
  ) {
    out.resizePreset = src.resizePreset as AttachmentDraftSelection["resizePreset"];
  }

  if (
    typeof src.mode === "string" &&
    (ATTACHMENT_DRAFT_SELECTION_MODES as readonly string[]).includes(src.mode)
  ) {
    out.mode = src.mode as AttachmentDraftSelection["mode"];
  }

  return Object.keys(out).length > 0 ? out : null;
}

function safeOutboxText(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^(?:data|blob):/i.test(trimmed)) return null;
  return trimmed.slice(0, maxLen);
}

/**
 * Strips raw file bytes, File/Blob handles, ObjectURLs/data URLs, and non-whitelisted properties
 * before persisting draft attachment metadata to browser storage.
 */
export function sanitizeItemForOutbox(raw: Partial<AttachmentDraftItem> & Record<string, unknown>): AttachmentDraftItem {
  const clientItemId =
    typeof raw.clientItemId === "string" && raw.clientItemId.trim()
      ? raw.clientItemId.trim().slice(0, 128)
      : generateId("itm");
  const attachmentId =
    typeof raw.attachmentId === "string" && raw.attachmentId.trim() ? raw.attachmentId.trim() : null;
  const uploadId =
    typeof raw.uploadId === "string" && raw.uploadId.trim() ? raw.uploadId.trim() : null;
  const filename = sanitizeAttachmentFilename(typeof raw.filename === "string" ? raw.filename : "attachment");
  const mimeRaw = typeof raw.mimeType === "string" ? raw.mimeType.split(";")[0]?.trim().toLowerCase() ?? "" : "";
  const mimeType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mimeRaw)
    ? mimeRaw
    : "application/octet-stream";
  const sizeBytes =
    typeof raw.sizeBytes === "number" && Number.isSafeInteger(raw.sizeBytes) && raw.sizeBytes >= 0
      ? raw.sizeBytes
      : 0;
  const acknowledgedBytes =
    typeof raw.acknowledgedBytes === "number" &&
    Number.isSafeInteger(raw.acknowledgedBytes) &&
    raw.acknowledgedBytes >= 0
      ? Math.min(acknowledgedBytesCap(sizeBytes, raw.acknowledgedBytes), raw.acknowledgedBytes)
      : 0;
  const state: AttachmentDraftItemState =
    typeof raw.state === "string" &&
    (ATTACHMENT_DRAFT_ITEM_STATES as readonly string[]).includes(raw.state)
      ? (raw.state as AttachmentDraftItemState)
      : "pending_local";
  const destination =
    typeof raw.destination === "string" &&
    (ATTACHMENT_DESTINATION_MODES as readonly string[]).includes(raw.destination)
      ? (raw.destination as AttachmentDraftItem["destination"])
      : "agent_only";
  const workspaceRelPath = safeOutboxText(raw.workspaceRelPath, 512);
  const selection = sanitizeSelectionForOutbox(raw.selection);
  const statusNote = safeOutboxText(raw.statusNote, 512);
  const safetyStatus =
    typeof raw.safetyStatus === "string" && SAFETY_STATUSES.has(raw.safetyStatus as AttachmentSafetyStatus)
      ? (raw.safetyStatus as AttachmentSafetyStatus)
      : null;
  const sha256 =
    typeof raw.sha256 === "string" && /^[a-f0-9]{64}$/i.test(raw.sha256.trim())
      ? raw.sha256.trim().toLowerCase()
      : null;

  return {
    clientItemId,
    attachmentId,
    uploadId,
    filename,
    mimeType,
    sizeBytes,
    acknowledgedBytes,
    state,
    destination,
    workspaceRelPath,
    selection,
    statusNote,
    safetyStatus,
    sha256
  };
}

function acknowledgedBytesCap(sizeBytes: number, acknowledgedBytes: number): number {
  return sizeBytes > 0 ? sizeBytes : acknowledgedBytes;
}

export function getOutboxEntry(
  target: AttachmentDraftTargetInput,
  storage: DraftSyncStorage | null = defaultStorage()
): AttachmentDraftOutboxEntry | null {
  const key = draftTargetKey(target);
  const map = readJsonRecord<AttachmentDraftOutboxEntry>(storage, ATTACHMENT_DRAFT_OUTBOX_KEY);
  return map[key] ?? null;
}

export function listOutboxEntries(
  storage: DraftSyncStorage | null = defaultStorage()
): AttachmentDraftOutboxEntry[] {
  const map = readJsonRecord<AttachmentDraftOutboxEntry>(storage, ATTACHMENT_DRAFT_OUTBOX_KEY);
  return Object.values(map);
}

export function queueDraftSave(
  target: AttachmentDraftTargetInput,
  payload: {
    baseRevision: number;
    text: string;
    items: Array<Partial<AttachmentDraftItem> & Record<string, unknown>>;
    deviceId?: string | null;
  },
  storage: DraftSyncStorage | null = defaultStorage()
): AttachmentDraftOutboxEntry {
  const key = draftTargetKey(target);
  const map = readJsonRecord<AttachmentDraftOutboxEntry>(storage, ATTACHMENT_DRAFT_OUTBOX_KEY);
  const existing = map[key];
  const prevToken = typeof existing?.editToken === "number" ? existing.editToken : 0;
  monotonicEditSeq = Math.max(monotonicEditSeq + 1, prevToken + 1);
  const entry: AttachmentDraftOutboxEntry = {
    targetKey: key,
    workspaceId: target.workspaceId.trim(),
    threadId: target.threadId?.trim() || null,
    preThreadKey: target.preThreadKey?.trim() || null,
    baseRevision: payload.baseRevision,
    text: payload.text,
    items: payload.items.map((item) => sanitizeItemForOutbox(item)),
    deviceId: payload.deviceId ?? getOrCreateAttachmentDeviceId(storage),
    queuedAt: Date.now(),
    editToken: monotonicEditSeq
  };
  map[key] = entry;
  writeJsonRecord(storage, ATTACHMENT_DRAFT_OUTBOX_KEY, map);
  return entry;
}

/**
 * Removes an outbox entry ONLY if both queuedAt and editToken still match the flushed snapshot.
 * Prevents concurrent edits typed during an in-flight network flush from being clobbered.
 */
export function removeOutboxEntryIfMatching(
  target: AttachmentDraftTargetInput,
  expectedQueuedAt: number,
  expectedEditToken: number,
  storage: DraftSyncStorage | null = defaultStorage()
): boolean {
  const key = draftTargetKey(target);
  const map = readJsonRecord<AttachmentDraftOutboxEntry>(storage, ATTACHMENT_DRAFT_OUTBOX_KEY);
  const current = map[key];
  if (!current) return false;
  if (current.queuedAt !== expectedQueuedAt || current.editToken !== expectedEditToken) {
    return false;
  }
  delete map[key];
  writeJsonRecord(storage, ATTACHMENT_DRAFT_OUTBOX_KEY, map);
  return true;
}

function advanceConcurrentOutboxRevision(
  target: AttachmentDraftTargetInput,
  fromRevision: number,
  toRevision: number,
  storage: DraftSyncStorage | null
): void {
  const key = draftTargetKey(target);
  const map = readJsonRecord<AttachmentDraftOutboxEntry>(storage, ATTACHMENT_DRAFT_OUTBOX_KEY);
  const current = map[key];
  if (!current || current.baseRevision !== fromRevision) return;
  map[key] = { ...current, baseRevision: toRevision };
  writeJsonRecord(storage, ATTACHMENT_DRAFT_OUTBOX_KEY, map);
}

function isTerminalClientRejection(status: number): boolean {
  return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

export async function flushTarget(
  target: AttachmentDraftTargetInput,
  client: AttachmentDraftSyncClient = DEFAULT_CLIENT,
  storage: DraftSyncStorage | null = defaultStorage()
): Promise<FlushTargetResult> {
  const entry = getOutboxEntry(target, storage);
  if (!entry) return { status: "empty" };

  const normalizedTarget: AttachmentDraftTargetInput = {
    workspaceId: entry.workspaceId,
    threadId: entry.threadId,
    preThreadKey: entry.preThreadKey
  };

  try {
    const res: AttachmentDraftStatePayload = await client.saveAttachmentDraft({
      target: normalizedTarget,
      baseRevision: entry.baseRevision,
      text: entry.text,
      items: entry.items,
      deviceId: entry.deviceId
    });
    const removed = removeOutboxEntryIfMatching(
      normalizedTarget,
      entry.queuedAt,
      entry.editToken,
      storage
    );
    if (!removed) {
      advanceConcurrentOutboxRevision(
        normalizedTarget,
        entry.baseRevision,
        res.draft.revision,
        storage
      );
    }
    return {
      status: "synced",
      draft: res.draft,
      conflicts: res.conflicts,
      hadConcurrentEdit: !removed
    };
  } catch (err) {
    if (err instanceof AttachmentDraftConflictError) {
      removeOutboxEntryIfMatching(normalizedTarget, entry.queuedAt, entry.editToken, storage);
      return {
        status: "conflict",
        error: err,
        draft: err.draft,
        conflict: err.conflict,
        conflicts: err.conflicts
      };
    }
    if (err instanceof AttachmentDraftAlreadySentError) {
      removeOutboxEntryIfMatching(normalizedTarget, entry.queuedAt, entry.editToken, storage);
      return {
        status: "already_sent",
        error: err,
        draft: err.draft,
        conflict: err.conflict,
        conflicts: err.conflicts
      };
    }
    const statusCode =
      err instanceof ApiError
        ? err.status
        : typeof (err as { status?: unknown } | null)?.status === "number"
          ? ((err as { status: number }).status)
          : undefined;
    if (statusCode !== undefined && isTerminalClientRejection(statusCode)) {
      removeOutboxEntryIfMatching(normalizedTarget, entry.queuedAt, entry.editToken, storage);
      return {
        status: "rejected",
        statusCode,
        error: err
      };
    }
    return {
      status: "deferred",
      ...(statusCode !== undefined ? { statusCode } : {}),
      error: err
    };
  }
}

const flushing = new Map<string, Promise<unknown>>();

/**
 * One save at a time per draft. A send that saves while an earlier save is on its way would
 * otherwise name the same revision twice and look like another device's edit.
 */
export function flushTargetInTurn(
  target: AttachmentDraftTargetInput,
  client: AttachmentDraftSyncClient = DEFAULT_CLIENT,
  storage: DraftSyncStorage | null = defaultStorage()
): Promise<FlushTargetResult> {
  const key = draftTargetKey(target);
  const run = (flushing.get(key) ?? Promise.resolve()).then(() => flushTarget(target, client, storage));
  const settled = run.catch(() => undefined);
  flushing.set(key, settled);
  void settled.then(() => {
    if (flushing.get(key) === settled) flushing.delete(key);
  });
  return run;
}

export async function promotePreThread(
  workspaceId: string,
  threadId: string,
  opts: {
    preThreadKey?: string;
    deviceId?: string | null;
    client?: AttachmentDraftSyncClient;
    storage?: DraftSyncStorage | null;
  } = {}
): Promise<AttachmentDraftPromotePayload | null> {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const client = opts.client ?? DEFAULT_CLIENT;
  const preThreadKey = opts.preThreadKey ?? peekPreThreadKey(workspaceId, storage);
  if (!preThreadKey) return null;

  const target: AttachmentDraftTargetInput = { workspaceId, preThreadKey };

  // Flush any pending pre-thread edits before promoting; fail fast on any non-synced outcome
  // so offline or rejected edits are never dropped and preThreadKey stays intact.
  for (let pass = 0; pass < 4; pass += 1) {
    const pending = getOutboxEntry(target, storage);
    if (!pending) break;
    const flushed = await flushTarget(target, client, storage);
    if (flushed.status === "deferred" || flushed.status === "rejected") {
      if (flushed.error instanceof Error) throw flushed.error;
      throw new Error(`Cannot promote pre-thread draft before sync (${flushed.status})`);
    }
    if (flushed.status === "conflict" || flushed.status === "already_sent") {
      throw flushed.error;
    }
    if (flushed.status === "empty" || !flushed.hadConcurrentEdit) break;
  }

  if (getOutboxEntry(target, storage)) {
    throw new Error("Pre-thread draft still has unsynced edits; retry promotion");
  }

  const promoted = await client.promotePreThreadAttachmentDraft({
    workspaceId,
    preThreadKey,
    threadId,
    deviceId: opts.deviceId ?? getOrCreateAttachmentDeviceId(storage)
  });

  // Rotate preThreadKey only after promotion succeeded.
  resetPreThreadKey(workspaceId, storage);
  return promoted;
}

export async function resolveConflictAndSync(
  input: {
    target: AttachmentDraftTargetInput;
    conflictId: string;
    action: AttachmentDraftConflictResolutionAction;
    baseRevision?: number;
    mergedText?: string;
    mergedItems?: AttachmentDraftItem[];
    deviceId?: string | null;
  },
  client: AttachmentDraftSyncClient = DEFAULT_CLIENT,
  storage: DraftSyncStorage | null = defaultStorage()
): Promise<AttachmentDraftResolveConflictPayload> {
  return client.resolveAttachmentDraftConflict({
    ...input,
    deviceId: input.deviceId ?? getOrCreateAttachmentDeviceId(storage)
  });
}

function readLegacyTextFromStorage(
  legacyKey: string,
  storage: DraftSyncStorage | null
): string | null {
  if (!storage) {
    const map = loadComposerDrafts();
    return typeof map[legacyKey] === "string" ? map[legacyKey] : null;
  }
  const map = readJsonRecord<unknown>(storage, LEGACY_COMPOSER_DRAFTS_KEY);
  const val = map[legacyKey];
  return typeof val === "string" ? val : null;
}

/**
 * Non-destructively imports an existing legacy browser draft into the versioned server store.
 * Leaves `luka-hub-composer-drafts-v1` completely intact so disabled-flag rollback stays lossless.
 */
export async function importLegacyWebDraft(
  target: AttachmentDraftTargetInput,
  client: AttachmentDraftSyncClient = DEFAULT_CLIENT,
  storage: DraftSyncStorage | null = defaultStorage(),
  opts: { legacyKey?: string; deviceId?: string | null } = {}
): Promise<AttachmentDraftImportPayload | null> {
  const legacyKey = opts.legacyKey ?? (target.threadId?.trim() || "__hub__");
  const legacyText = readLegacyTextFromStorage(legacyKey, storage);
  if (!legacyText || !legacyText.trim()) return null;

  return client.importLegacyAttachmentDraft({
    target,
    text: legacyText,
    deviceId: opts.deviceId ?? getOrCreateAttachmentDeviceId(storage)
  });
}
