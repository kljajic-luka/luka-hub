import { Pencil, Send, X } from "lucide-react";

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
  onViewDecision,
  onSendNow,
  onEdit,
  onRemove
}: QueueChipsProps) {
  if (items.length === 0) return null;
  return (
    <div className="mb-2 max-h-[25dvh] space-y-1.5 overflow-y-auto thin-scroll" aria-label="Follow-up queue" role="region">
      {waitingForDecision && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-accent-tint px-3 text-meta text-accent-fg">
          <span role="status">Follow-ups are waiting for your decision.</span>
          <button type="button" onClick={onViewDecision} className="btn btn-ghost btn-sm min-h-[44px] shrink-0 sm:min-h-8">
            View decision
          </button>
        </div>
      )}
      {items.map((item, idx) => {
        const sending = sendingId === item.id;
        return (
          <div
            key={item.id}
            data-queued-chip
            className="flex items-center gap-2 rounded-lg bg-accent-tint px-3 py-1.5 text-meta anim-rise"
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
      })}
    </div>
  );
}
