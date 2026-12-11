import { Pencil, Send, X } from "lucide-react";
import { MotionList } from "../../motion/MotionList.tsx";

export interface QueueChip {
  id: string;
  threadId: string;
  text: string;
  paused?: boolean;
  unconfirmed?: boolean;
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
 * (back into the composer), sent now (stop, then send) or removed. They go out in order once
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
        return (
          <div
            data-queued-chip
            className="flex items-center gap-2 rounded-lg bg-accent-tint px-3 py-1.5 text-meta"
          >
            <span className="shrink-0 text-caption font-medium text-accent-fg">
              {sending ? "Sending…" : item.unconfirmed ? "Unconfirmed" : item.paused ? "Paused" : items.length > 1 ? `Queued #${idx + 1}` : "Queued"}
            </span>
            <span className="min-w-0 flex-1 text-fg-2">
              <span className="block truncate" title={item.text}>{item.text}</span>
              {item.unconfirmed && !sending && (
                <span className="block text-caption text-fg-3" role="status">
                  Check the thread before retrying.
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={waitingForDecision || waitingForRemoteRun || stopping || (busy ? !canStop : Boolean(sendingId))}
              onClick={() => onSendNow(item)}
              title={busy && !sending ? "Stop the agent and send this now (⌘⏎)" : undefined}
              className="btn btn-ghost btn-sm min-h-[44px] shrink-0 !px-2 !text-caption text-accent-fg sm:min-h-8"
            >
              <Send aria-hidden className="h-3 w-3" />
              {busy && !sending ? "Stop & send" : item.unconfirmed ? "Retry" : "Send now"}
            </button>
            <button
              type="button"
              disabled={sending}
              aria-label="Edit queued message"
              title="Edit: back into the composer"
              onClick={() => onEdit(item)}
              className="btn-icon !h-11 !w-11 shrink-0 sm:!h-8 sm:!w-8"
            >
              <Pencil aria-hidden className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={sending}
              aria-label="Remove queued message"
              onClick={() => onRemove(item)}
              className="btn-icon !h-11 !w-11 shrink-0 sm:!h-8 sm:!w-8"
            >
              <X aria-hidden className="h-3.5 w-3.5" />
            </button>
          </div>
        );
        }}
      </MotionList>
    </div>
  );
}
