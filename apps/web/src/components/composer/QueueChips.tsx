import { fileMarkLabel, type FileMark } from "@luka-ai-hub/core/fileMarks";
import { Paperclip, Pencil, Send, Square, X } from "lucide-react";
import { MotionList } from "../../motion/MotionList.tsx";

export interface QueueChip {
  id: string;
  threadId: string;
  text: string;
  paused?: boolean;
  unconfirmed?: boolean;
  files?: { receipts: ReadonlyArray<{ attachmentId: string; filename: string }> };
  fileMarks?: readonly FileMark[];
  keep?: "saving" | "stored";
  takingBack?: boolean;
}

/** The first names, and how many more: a chip stays two short lines with 20 files too. */
function QueuedFiles({ files, alone }: { files: ReadonlyArray<{ attachmentId: string; filename: string }>; alone: boolean }) {
  const shown = files.slice(0, 2);
  return (
    <span
      data-queued-files
      title={files.map((file) => file.filename).join("\n")}
      className={`flex min-w-0 items-center gap-1.5 ${alone ? "" : "text-caption text-fg-3"}`}
    >
      <Paperclip aria-hidden className="h-3 w-3 shrink-0" />
      <span className="sr-only">{files.length === 1 ? "File: " : `${files.length} files: `}</span>
      <span className="truncate">{shown.map((file) => file.filename).join(", ")}</span>
      {files.length > shown.length && <span className="shrink-0">+{files.length - shown.length}</span>}
    </span>
  );
}

interface QueueChipsProps {
  items: QueueChip[];
  /** The queued item being sent per thread. */
  sendingId: string | undefined;
  busy: boolean;
  stopping: boolean;
  canStop: boolean;
  waitingForDecision: boolean;
  waitingForRemoteRun: boolean;
  /** The thread the queue belongs to: switching threads swaps the chips without motion. */
  threadId?: string | null;
  onViewDecision: () => void;
  /** Running: stop, then send this one. Idle: send it. */
  onSendNow: (item: QueueChip) => void;
  /** Back into the composer to change it (the chip goes away). */
  onEdit: (item: QueueChip) => void;
  onRemove: (item: QueueChip) => void;
}

/**
 * Follow-ups queued with ⏎ while the agent runs (ADR 0048 C6). Each chip can be edited
 * (back into the composer), removed, or sent now (stop, then send). They go out in order once
 * the run ends.
 */
export function QueueChips({
  items,
  sendingId,
  busy,
  stopping,
  canStop,
  waitingForDecision,
  waitingForRemoteRun,
  threadId,
  onViewDecision,
  onSendNow,
  onEdit,
  onRemove
}: QueueChipsProps) {
  // Always mounted, so the first chip grows in and the last one collapses out (ADR 0048 E1).
  return (
    <div className="max-h-[25dvh] overflow-y-auto thin-scroll empty:hidden [&:not(:empty)]:mb-0.5" aria-label="Follow-up queue" role="region">
      {waitingForDecision && items.length > 0 && (
        <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg bg-accent-tint px-3 text-meta text-accent-fg">
          <span role="status">Follow-ups are waiting for your decision.</span>
          <button type="button" onClick={onViewDecision} className="btn btn-ghost btn-sm min-h-[44px] shrink-0 sm:min-h-8">
            View decision
          </button>
        </div>
      )}
      <MotionList items={items} keyOf={(item) => item.id} itemClassName="pb-1.5" resetKey={threadId}>
        {(item, idx) => {
        const sending = sendingId === item.id;
        const files = item.files?.receipts ?? [];
        const moving = item.keep === "saving" || Boolean(item.takingBack);
        // This one ends the reply in progress, so it carries the bar's Stop square, not Send's arrow.
        const stopsRun = busy && !sending;
        return (
          <div
            data-queued-chip
            className="flex items-center gap-x-2 rounded-lg bg-accent-tint px-3 py-1.5 text-meta max-sm:flex-wrap max-sm:pb-0 max-sm:pt-2"
          >
            <span className="shrink-0 text-caption font-medium text-accent-fg">
              {sending ? "Sending…" : item.unconfirmed ? "Unconfirmed" : item.paused ? "Paused" : items.length > 1 ? `Queued #${idx + 1}` : "Queued"}
            </span>
            <span className="min-w-0 flex-1 text-fg-2">
              {(item.text || (files.length === 0 && !item.fileMarks?.length)) && <span className="block truncate" title={item.text}>{item.text}</span>}
              {files.length > 0 && <QueuedFiles files={files} alone={!item.text} />}
              {item.fileMarks && <span className={`block truncate ${item.text || files.length ? "text-caption text-fg-3" : ""}`}>{item.fileMarks.map(fileMarkLabel).join(", ")}</span>}
              {item.unconfirmed && !sending && (
                <span className="block text-caption text-fg-3" role="status">
                  Check the thread before retrying.
                </span>
              )}
            </span>
            {/* A phone gives the words the whole first line (S09). Its second line names each
                action: Edit and Remove at the start, the one that stops the run alone at the end. */}
            <span data-queued-actions className="flex shrink-0 items-center gap-1 max-sm:basis-full max-sm:gap-0">
              <button
                type="button"
                disabled={sending || moving}
                aria-label="Edit queued message"
                title="Edit: back into the composer"
                onClick={() => onEdit(item)}
                className="btn btn-ghost btn-sm hit-44 shrink-0 max-sm:min-w-11 !px-2 !text-caption text-fg-2 sm:!h-8 sm:!w-8 sm:!px-0 sm:text-fg-3 max-sm:-ml-2"
              >
                <Pencil aria-hidden className="h-3.5 w-3.5 max-sm:hidden" />
                <span aria-hidden className="sm:hidden">Edit</span>
              </button>
              <button
                type="button"
                disabled={sending || moving}
                aria-label="Remove queued message"
                onClick={() => onRemove(item)}
                className="btn btn-ghost btn-sm hit-44 shrink-0 max-sm:min-w-11 !px-2 !text-caption text-fg-2 sm:!h-8 sm:!w-8 sm:!px-0 sm:text-fg-3"
              >
                <X aria-hidden className="h-3.5 w-3.5 max-sm:hidden" />
                <span aria-hidden className="sm:hidden">Remove</span>
              </button>
              <button
                type="button"
                disabled={moving || waitingForDecision || waitingForRemoteRun || stopping || (busy ? !canStop : Boolean(sendingId))}
                onClick={() => onSendNow(item)}
                title={stopsRun ? "Stop the agent and send this now (⌘⏎)" : undefined}
                data-queued-send={stopsRun ? "stop" : "send"}
                className="btn btn-ghost btn-sm hit-44 shrink-0 max-sm:min-w-11 !px-2 !text-caption text-accent-fg max-sm:-mr-2 max-sm:ml-auto"
              >
                {stopsRun ? <Square aria-hidden className="h-2.5 w-2.5 fill-current" /> : <Send aria-hidden className="h-3 w-3" />}
                {stopsRun ? "Stop & send" : item.unconfirmed ? "Retry" : "Send now"}
              </button>
            </span>
          </div>
        );
        }}
      </MotionList>
    </div>
  );
}
