import { useState } from "react";
import type { AttachmentDraftItem, AttachmentSendItemInput } from "@luka-ai-hub/core/attachments";

type Approval = NonNullable<AttachmentSendItemInput["workspaceCopy"]>;
const keyFor = (threadId: string | null, itemId: string) => `${threadId ?? "new"}:${itemId}`;

/** The destination and path sync in the draft. Confirmations belong to this view and send. */
export function useWorkspaceCopyApprovals(threadId: string | null, setPath: (id: string, path: string | null) => void) {
  const [approved, setApproved] = useState<Record<string, { attachmentId: string | null; approval: Approval }>>({});
  const clear = (target: string | null, tiles: readonly { clientItemId: string }[]) => {
    if (!tiles.length) return;
    setApproved((prev) => {
      const next = { ...prev };
      for (const tile of tiles) delete next[keyFor(target, tile.clientItemId)];
      return next;
    });
  };
  const handlers = {
    workspaceApproval: (item: AttachmentDraftItem) => {
      const saved = approved[keyFor(threadId, item.clientItemId)];
      return saved?.attachmentId === item.attachmentId ? saved.approval : undefined;
    },
    onWorkspacePath: (id: string, path: string | null) => {
      clear(threadId, [{ clientItemId: id }]);
      setPath(id, path);
    },
    onWorkspaceApprove: (item: AttachmentDraftItem, approval: Approval) => {
      setApproved((prev) => ({
        ...prev, [keyFor(threadId, item.clientItemId)]: { attachmentId: item.attachmentId, approval }
      }));
    }
  };
  const addToSend = (target: string, tiles: readonly AttachmentDraftItem[], inputs: AttachmentSendItemInput[]) => {
    for (const tile of tiles) {
      const entry = approved[keyFor(target, tile.clientItemId)];
      if (!entry || entry.attachmentId !== tile.attachmentId || entry.approval.relPath !== tile.workspaceRelPath) return tile.clientItemId;
      const input = inputs.find((item) => item.clientItemId === tile.clientItemId);
      if (input) input.workspaceCopy = entry.approval;
    }
    return null;
  };
  return { handlers, addToSend, clear };
}
