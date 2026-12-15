import type { MessageAttachmentReceipt } from "@luka-ai-hub/core";
import { AttachmentStorageError } from "../../attachments/storage.js";
import { planWorkspaceCopies, saveWorkspaceCopies } from "../../attachments/workspaceCopy.js";
import { isClientSendId } from "../../db.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

export function createTurnPersistence(
  { db, attachments, attachmentDrafts, followUps }: Pick<TurnRouteDeps, "db" | "attachments" | "attachmentDrafts" | "followUps">,
  readDraftClaim: TurnRouteDeps["readDraftClaim"],
  followUpGone: TurnRouteDeps["followUpGone"]
) {
  /** Saves Luka's turn: with files or a send id in one transaction, otherwise exactly as before. */
  function saveUserTurn(opts: Parameters<TurnRouteDeps["saveUserTurn"]>[0]) {
    const { files, turn } = opts;
    // A named send is kept once, attachments switch on or off (Calm 10b): a retry gets the first turn.
    if (!files && !turn.clientSendId) {
      return { message: db.addChatMessage(opts.message, turn.observedQuestionId, turn.clientSendId), duplicate: null };
    }
    const { threadId } = opts.message;
    const draft = files && !turn.queueItemId ? readDraftClaim(opts.workspaceId, threadId, turn) : null;
    let retainedRevision: number | undefined;
    const commit = (retain: boolean) => db.commitUserTurnWithAttachments({
      message: opts.message,
      workspaceId: opts.workspaceId,
      runId: opts.runId,
      clientSendId: turn.clientSendId,
      observedQuestionId: turn.observedQuestionId,
      receipts: files?.receipts ?? [],
      unassignedBlobIds: files?.unassignedBlobIds ?? [],
      claim: () => {
        if (turn.queueItemId) {
          const kept = retain ? followUps?.get(turn.queueItemId, threadId) : followUps?.consume(turn.queueItemId, threadId);
          if (!kept) throw followUpGone();
        }
        if (draft && attachmentDrafts) {
          if (retain && attachmentDrafts.getDraft(draft.target).draft?.revision === draft.revision) {
            retainedRevision = draft.revision + 1;
          }
          attachmentDrafts.claimDraftRevision(draft.target, draft.revision, retain);
        }
      }
    });
    if (!files?.workspaceInputs) return commit(false);
    const { workspace } = opts;
    const thread = db.getThread(threadId);
    if (!workspace || !thread || !attachments || !isClientSendId(turn.clientSendId)) {
      throw new AttachmentStorageError(409, "workspace_copy_reconfirm", "A workspace copy needs a confirmed thread and send id.");
    }
    const storage = attachments;
    const save = async () => {
      const plans = await planWorkspaceCopies(workspace, thread, files.workspaceInputs!, files.receipts).catch((error: unknown) => {
        if (turn.queueItemId) followUps?.pauseThread(threadId);
        throw error;
      });
      const saved = commit(true);
      if (saved.duplicate) return saved;
      const complete = await saveWorkspaceCopies(db, storage, saved.message.id, thread, plans);
      const message = db.getMessage(saved.message.id) ?? saved.message;
      if (!complete) {
        if (turn.queueItemId) followUps?.pauseThread(threadId);
        db.releaseActiveTurnAttachmentRefs(opts.runId);
        refuseFailedCopy(message);
      }
      if (draft && attachmentDrafts && retainedRevision !== undefined &&
          attachmentDrafts.getDraft(draft.target).draft?.revision === retainedRevision) {
        attachmentDrafts.markDraftSent(draft.target, retainedRevision);
      }
      if (turn.queueItemId) followUps?.consume(turn.queueItemId, threadId);
      return { ...saved, message };
    };
    return save();
  }

  function refuseFailedCopy(message: ReturnType<typeof db.getMessage>) {
    const receipts = message?.metadata?.attachments as MessageAttachmentReceipt[] | undefined;
    const copy = receipts?.find((file) => file.workspaceCopy?.status === "failed")?.workspaceCopy;
    if (copy) throw new AttachmentStorageError(409, "workspace_copy_failed", copy.reason ?? "The workspace copy failed.", {
      relPath: copy.relPath, messageId: message?.id
    });
  }

  return { saveUserTurn, refuseFailedCopy };
}
