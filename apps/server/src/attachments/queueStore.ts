import type { DatabaseSync } from "node:sqlite";
import {
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  ATTACHMENT_MAX_MESSAGE_BYTES,
  ATTACHMENT_QUEUE_MAX_ITEMS,
  type AttachmentDraftItem,
  type AttachmentDraftRecord,
  type AttachmentDraftSelection,
  type AttachmentSendItemInput,
  type MessageAttachmentReceipt,
  type QueuedFollowUp,
  type QueuedFollowUpOptions
} from "@luka-ai-hub/core";
import type { AttachmentDraftStore, AttachmentDraftTargetInput } from "./draftStore.js";
import { addFileRefs, bindFilesToThread, releaseFileRefs } from "./refs.js";
import { AttachmentStorageError } from "./storage.js";

export const ATTACHMENT_QUEUE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS attachment_queue (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    files_json TEXT NOT NULL,
    items_json TEXT NOT NULL,
    options_json TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    device_id TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_attachment_queue_thread ON attachment_queue(thread_id, position);
`;

interface QueueRow {
  id: string;
  thread_id: string;
  workspace_id: string;
  position: number;
  text: string;
  files_json: string;
  items_json: string;
  options_json: string;
  paused: number;
  device_id: string | null;
  created_at: string;
}

/** What each file needs to go back into the composer as it was. */
type KeptItem = Pick<AttachmentDraftItem, "clientItemId" | "attachmentId" | "destination" | "workspaceRelPath" | "selection"> & Pick<AttachmentSendItemInput, "workspaceCopy">;

export interface QueueAddInput {
  id: string;
  threadId: string;
  workspaceId: string;
  text: string;
  files: readonly MessageAttachmentReceipt[];
  unassignedBlobIds: readonly string[];
  options: QueuedFollowUpOptions;
  deviceId: string | null;
  /** The draft it came from: queueing takes that revision, exactly like sending does. */
  draft: { target: AttachmentDraftTargetInput; revision: number } | null;
  /** Optional per-file selections when queued without an active draft revision. */
  selections?: readonly (AttachmentDraftSelection | null | undefined)[];
  workspaceCopies?: readonly AttachmentSendItemInput["workspaceCopy"][];
}

function mapRow(row: QueueRow): QueuedFollowUp {
  return {
    id: row.id,
    threadId: row.thread_id,
    workspaceId: row.workspace_id,
    text: row.text,
    files: JSON.parse(row.files_json) as MessageAttachmentReceipt[],
    options: JSON.parse(row.options_json) as QueuedFollowUpOptions,
    paused: row.paused === 1,
    deviceId: row.device_id,
    createdAt: row.created_at
  };
}

/**
 * Follow-ups with files that wait for the running turn (ADR 0064). A row and its file
 * references always change in one transaction, and a row leaves the table exactly once: into
 * a turn, back into the draft, or removed. Whoever comes second finds it gone.
 */
export class AttachmentQueueStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly withWriteTx: <T>(fn: () => T) => T,
    private readonly drafts: AttachmentDraftStore,
    private readonly now: () => number = Date.now,
    private readonly maxMessageBytes = ATTACHMENT_MAX_MESSAGE_BYTES
  ) {}

  list(threadId?: string): QueuedFollowUp[] {
    const rows = threadId
      ? this.db.prepare(`SELECT * FROM attachment_queue WHERE thread_id = ? ORDER BY position`).all(threadId)
      : this.db.prepare(`SELECT * FROM attachment_queue ORDER BY thread_id, position`).all();
    return (rows as unknown as QueueRow[]).map(mapRow);
  }

  private row(id: string, threadId: string): QueueRow | null {
    return (this.db.prepare(`SELECT * FROM attachment_queue WHERE id = ? AND thread_id = ?`).get(id, threadId) as unknown as QueueRow | undefined) ?? null;
  }

  get(id: string, threadId: string): QueuedFollowUp | null {
    const row = this.row(id, threadId);
    return row ? mapRow(row) : null;
  }

  getWithSelections(id: string, threadId: string): { item: QueuedFollowUp; sendItems: AttachmentSendItemInput[] } | null {
    const row = this.row(id, threadId);
    if (!row) return null;
    const item = mapRow(row);
    const kept = JSON.parse(row.items_json) as KeptItem[];
    const sendItems = item.files.map((file, index): AttachmentSendItemInput => ({
      attachmentId: file.attachmentId,
      ...(file.clientItemId ? { clientItemId: file.clientItemId } : {}),
      ...(kept[index]?.selection ? { selection: kept[index]!.selection } : {}),
      ...(kept[index]?.workspaceCopy ? { workspaceCopy: kept[index]!.workspaceCopy } : {})
    }));
    return { item, sendItems };
  }

  /** Stores the frozen follow-up. The same id again (a lost answer) returns the first one. */
  add(input: QueueAddInput): QueuedFollowUp {
    const { id, threadId, workspaceId } = input;
    return this.withWriteTx(() => {
      const earlier = this.get(id, threadId);
      if (earlier) return earlier;
      const waiting = this.db.prepare(`SELECT COUNT(*) AS n, MAX(position) AS last FROM attachment_queue WHERE thread_id = ?`)
        .get(threadId) as { n: number; last: number | null };
      if (Number(waiting.n) >= ATTACHMENT_QUEUE_MAX_ITEMS) {
        throw new AttachmentStorageError(409, "queue_full", `${ATTACHMENT_QUEUE_MAX_ITEMS} follow-ups with files are already waiting here`);
      }
      const drafted = input.draft ? this.drafts.claimDraftRevision(input.draft.target, input.draft.revision) : [];
      const now = new Date(this.now()).toISOString();
      const attachmentIds = input.files.map((file) => file.attachmentId);
      bindFilesToThread(this.db, { workspaceId, threadId, attachmentIds, unassignedBlobIds: input.unassignedBlobIds, now });
      const items = input.files.map((file, index): KeptItem => {
        const kept = drafted.find((item) => item.attachmentId === file.attachmentId);
        return {
          clientItemId: file.clientItemId || kept?.clientItemId || `itm_${file.attachmentId}`,
          attachmentId: file.attachmentId,
          destination: kept?.destination ?? "agent_only",
          workspaceRelPath: kept?.workspaceRelPath ?? null,
          selection: kept?.selection ?? input.selections?.[index] ?? null,
          ...(input.workspaceCopies?.[index] ? { workspaceCopy: input.workspaceCopies[index] } : {})
        };
      });
      this.db
        .prepare(
          `INSERT INTO attachment_queue (id, thread_id, workspace_id, position, text, files_json, items_json, options_json, paused, device_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(id, threadId, workspaceId, Number(waiting.last ?? 0) + 1, input.text, JSON.stringify(input.files),
          JSON.stringify(items), JSON.stringify(input.options), input.deviceId, now);
      addFileRefs(this.db, { kind: "queue", refId: id, workspaceId, threadId, attachmentIds, now });
      return this.get(id, threadId)!;
    });
  }

  /** Takes the follow-up out for good, with its references. False: someone else already did. */
  consume(id: string, threadId: string): boolean {
    return this.withWriteTx(() => {
      const gone = this.db.prepare(`DELETE FROM attachment_queue WHERE id = ? AND thread_id = ?`).run(id, threadId);
      if (Number(gone.changes) === 0) return false;
      releaseFileRefs(this.db, "queue", id);
      return true;
    });
  }

  /**
   * Puts the follow-up back into the thread's draft, before what is already there: his newer
   * words and files stay. If both do not fit in one message, nothing moves. Null: it is gone.
   */
  takeBack(id: string, threadId: string, deviceId: string | null): { item: QueuedFollowUp; draft: AttachmentDraftRecord } | null {
    return this.withWriteTx(() => {
      const row = this.row(id, threadId);
      if (!row) return null;
      const item = mapRow(row);
      const target = { workspaceId: row.workspace_id, threadId };
      const { draft } = this.drafts.getDraft(target);
      const back = (JSON.parse(row.items_json) as KeptItem[]).map((kept, index) => {
        const file = item.files[index]!;
        return { ...kept, filename: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes, state: "ready" };
      });
      const here = new Set(back.flatMap((file) => [file.attachmentId, file.clientItemId]));
      const newer = draft.items.filter((file) => !here.has(file.attachmentId) && !here.has(file.clientItemId));
      const bytes = [...back, ...newer].reduce((sum, file) => sum + file.sizeBytes, 0);
      if (back.length + newer.length > ATTACHMENT_MAX_FILES_PER_MESSAGE || bytes > this.maxMessageBytes) {
        throw new AttachmentStorageError(409, "composer_full", "These files do not fit next to the ones in the composer. Send or remove those first.");
      }
      this.consume(id, threadId);
      const text = [row.text, draft.text].filter((part) => part.trim()).join("\n");
      const saved = this.drafts.saveDraft({ target, baseRevision: draft.revision, text, items: [...back, ...newer], deviceId });
      return { item, draft: saved.draft };
    });
  }

  /** Stop: nothing here goes out by itself, on any device. */
  pauseThread(threadId: string): void {
    this.db.prepare(`UPDATE attachment_queue SET paused = 1 WHERE thread_id = ?`).run(threadId);
  }

  /** Steer: this one goes next. */
  moveToFront(id: string, threadId: string): void {
    this.db
      .prepare(
        `UPDATE attachment_queue
         SET paused = 0, position = (SELECT MIN(position) - 1 FROM attachment_queue WHERE thread_id = ?)
         WHERE id = ? AND thread_id = ?`
      )
      .run(threadId, id, threadId);
  }

  isNext(id: string, threadId: string): boolean {
    const first = this.db.prepare(`SELECT id FROM attachment_queue WHERE thread_id = ? ORDER BY position LIMIT 1`).get(threadId) as { id: string } | undefined;
    return first?.id === id;
  }
}
