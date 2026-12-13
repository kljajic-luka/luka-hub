import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AttachmentRefKind } from "@luka-ai-hub/core";
import { AttachmentStorageError } from "./storage.js";

/**
 * The file references of sends, queued follow-ups and waiting requests (ADR 0064). Every
 * function here is one step of a caller's transaction: what holds a file and the row it
 * belongs to change together, so a crash leaves neither without the other.
 */

/** True when a message outside this thread already carries the file. */
export function isFileSentInOtherThread(db: DatabaseSync, attachmentId: string, threadId: string): boolean {
  return db
    .prepare(
      `SELECT 1 FROM attachment_refs
       WHERE attachment_id = ? AND ref_kind = 'message' AND (thread_id IS NULL OR thread_id != ?) LIMIT 1`
    )
    .get(attachmentId, threadId) !== undefined;
}

/**
 * Gives files uploaded before the thread existed to the thread, then checks every file again
 * under the write lock: one may have moved or been deleted since it was read.
 */
export function bindFilesToThread(db: DatabaseSync, opts: {
  workspaceId: string;
  threadId: string;
  attachmentIds: readonly string[];
  unassignedBlobIds: readonly string[];
  now: string;
}): void {
  const { workspaceId, threadId } = opts;
  for (const id of opts.unassignedBlobIds) {
    if (isFileSentInOtherThread(db, id, threadId)) {
      throw new AttachmentStorageError(403, "forbidden_thread", "Attachment belongs to another thread");
    }
    db.prepare(`UPDATE attachment_blobs SET thread_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND thread_id IS NULL`)
      .run(threadId, opts.now, id, workspaceId);
  }
  for (const id of opts.attachmentIds) {
    const owned = db
      .prepare(
        `SELECT 1 FROM attachment_blobs
         WHERE id = ? AND workspace_id = ? AND thread_id = ? AND status IN ('ready', 'redacted')`
      )
      .get(id, workspaceId, threadId);
    if (!owned) {
      throw new AttachmentStorageError(409, "attachment_changed", "A file changed while the message was being sent. Try again");
    }
  }
}

export function addFileRefs(db: DatabaseSync, opts: {
  kind: AttachmentRefKind;
  refId: string;
  workspaceId: string;
  threadId: string;
  attachmentIds: readonly string[];
  now: string;
}): void {
  const add = db.prepare(
    `INSERT OR IGNORE INTO attachment_refs (id, attachment_id, ref_kind, ref_id, workspace_id, thread_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const id of opts.attachmentIds) {
    add.run(`ref_${randomUUID().replace(/-/g, "")}`, id, opts.kind, opts.refId, opts.workspaceId, opts.threadId, opts.now);
  }
}

export function releaseFileRefs(db: DatabaseSync, kind: AttachmentRefKind, refId: string): void {
  db.prepare(`DELETE FROM attachment_refs WHERE ref_kind = ? AND ref_id = ?`).run(kind, refId);
}
