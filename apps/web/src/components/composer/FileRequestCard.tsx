import type { MessageAttachmentReceipt, MessageFileRequest } from "@luka-ai-hub/core/attachments";
import { Check, Paperclip } from "lucide-react";
import { useState } from "react";
import { selectedPages } from "@luka-ai-hub/core/attachments";
import { SentAttachmentReceipts } from "./SentAttachmentReceipts.tsx";

function askedFor(receipt: MessageAttachmentReceipt): string {
  const pages = selectedPages(receipt.selection);
  if (pages?.length) return pages.length === 1 ? `Page ${pages[0]}` : `${pages.length} pages`;
  return receipt.kind === "image" ? "The picture" : "Whole file";
}

/**
 * An engine asked to read files sent earlier in this thread (ADR 0064 decision 15). One tap
 * puts them in his message; nothing is read or sent before he sends it.
 */
export function FileRequestCard({ request, agentName, scope, onAdd }: {
  request: MessageFileRequest;
  agentName: string;
  scope: { workspaceId: string; threadId: string } | null;
  onAdd?: (files: MessageAttachmentReceipt[]) => void;
}) {
  const [added, setAdded] = useState(false);
  const count = request.files.length;
  const refused = request.refused ?? 0;
  return (
    <div data-file-request className="file-request mt-3">
      <p className="text-meta font-medium text-fg">
        {count
          ? `${agentName} asks to read ${count === 1 ? "a file" : `${count} files`} you sent earlier`
          : `${agentName} asked for files that can no longer be sent`}
      </p>
      {count > 0 && (
        <SentAttachmentReceipts receipts={request.files} scope={scope} sending={false} align="start" detail={askedFor} />
      )}
      {count > 0 && refused > 0 && (
        <p className="mb-2 text-caption text-fg-3">{refused === 1 ? "One more" : `${refused} more`} can no longer be sent.</p>
      )}
      {count > 0 && onAdd && (
        <button
          type="button"
          data-file-request-add
          disabled={added}
          onClick={() => {
            onAdd(request.files);
            setAdded(true);
          }}
          className="btn btn-ghost btn-sm min-h-[44px] gap-1.5 sm:pointer-fine:min-h-9"
        >
          {added ? <Check aria-hidden className="h-3.5 w-3.5" /> : <Paperclip aria-hidden className="h-3.5 w-3.5" />}
          {added ? "Added to your message" : "Add to message"}
        </button>
      )}
    </div>
  );
}
