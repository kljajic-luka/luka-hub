import { AlertTriangle, FileText, Snowflake, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ThreadRecord } from "../types.ts";
import type { AttachmentCostHint } from "../utils/attachmentReview.ts";
import { resolveCacheView } from "../utils/cacheState.ts";
import { coldHint, modelChangeHint, type ColdHint, type ModelChangeHint } from "../utils/sendHints.ts";

/**
 * The two guards before a costly send (agents plan, slice d, section 6), read from what the
 * page already holds. The clock is read again when a warm cache runs out, so a hint appears and
 * leaves on time without a poll.
 */
export function useSendHints(thread: ThreadRecord | null, agent: string): { cold: ColdHint | null; modelChange: ModelChangeHint | null } {
  const [tick, setTick] = useState(() => Date.now());
  const now = Math.max(tick, Date.now());
  const expiresAt = resolveCacheView(thread, agent, now)?.expiresAt ?? null;
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = window.setTimeout(() => setTick(Date.now()), Math.max(0, expiresAt - Date.now()) + 1000);
    return () => window.clearTimeout(timer);
  }, [expiresAt]);
  return { cold: coldHint(thread, agent, now), modelChange: modelChangeHint(thread, agent, now) };
}

/**
 * The cold-thread row above the composer. It offers the cheaper start and nothing else: Send
 * stays as it is and sends anyway.
 */
export function ColdThreadHint({
  hint,
  working,
  onFresh,
  onDismiss
}: {
  hint: ColdHint;
  /** The brief is being written. */
  working: boolean;
  onFresh: () => void;
  onDismiss: () => void;
}) {
  // Only a brief that takes longer than 300 ms says so.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!working) return;
    const timer = window.setTimeout(() => setSlow(true), 300);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [working]);

  return (
    <div
      role="status"
      data-cold-hint
      className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg bg-surface-raised px-3 py-1.5 text-meta text-fg-2 hairline anim-rise"
    >
      <span className="flex min-w-0 items-center gap-2">
        <Snowflake aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
        <span className="min-w-0">{hint.text}</span>
      </span>
      <div className="ml-auto flex items-center gap-1">
        <button
          type="button"
          disabled={working}
          onClick={onFresh}
          title="Start a fresh session from the hub's brief of this thread"
          className="btn btn-sm hit-44 !h-6 !px-2.5 !text-caption"
        >
          {slow ? "Writing the brief…" : "Fresh with brief"}
        </button>
        <button
          type="button"
          aria-label="Dismiss cold thread hint"
          onClick={onDismiss}
          className="btn-icon btn-icon-sm !h-6 !w-6"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

/**
 * Single composer hint row: keeps the cold-thread hint and the attachment cost/delivery estimate
 * in one calm bar so two separate warning boxes never stack above the composer.
 */
export function SendHintBar({
  cold,
  working,
  onFresh,
  onDismissCold,
  attachmentHint,
  onReviewAttachments,
  onSwitchEngine,
  switchEngineLabel = "Claude"
}: {
  cold: ColdHint | null;
  working: boolean;
  onFresh: () => void;
  onDismissCold: () => void;
  attachmentHint: AttachmentCostHint | null;
  onReviewAttachments?: () => void;
  onSwitchEngine?: () => void;
  switchEngineLabel?: string;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!working) return;
    const timer = window.setTimeout(() => setSlow(true), 300);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [working]);

  if (!cold && !attachmentHint) return null;

  return (
    <div
      role="status"
      data-send-hint-bar
      className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg bg-surface-raised px-3 py-1.5 text-meta text-fg-2 hairline anim-rise"
    >
      {cold && (
        <div data-cold-hint className="flex min-w-0 flex-1 basis-[13rem] flex-wrap items-center gap-x-2 gap-y-1">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <Snowflake aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
            <span className="min-w-0">{cold.text}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={working}
              onClick={onFresh}
              title="Start a fresh session from the hub's brief of this thread"
              className="btn btn-sm hit-44 !h-6 !px-2.5 !text-caption"
            >
              {slow ? "Writing the brief…" : "Fresh with brief"}
            </button>
            <button
              type="button"
              aria-label="Dismiss cold thread hint"
              onClick={onDismissCold}
              className="btn-icon btn-icon-sm !h-6 !w-6"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        </div>
      )}

      {cold && attachmentHint && (
        <span aria-hidden className="hidden h-3.5 w-px bg-[var(--color-hairline)] sm:inline-block" />
      )}

      {attachmentHint && (
        <div
          data-attachment-cost-hint={attachmentHint.kind}
          className={`flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 sm:flex-initial ${
            cold ? "w-full sm:w-auto" : "flex-1"
          } ${
            attachmentHint.tone === "attention" ? "text-attention" : "text-fg-2"
          }`}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {attachmentHint.tone === "attention" ? (
              <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <FileText aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
            )}
            <span className="min-w-0">{attachmentHint.text}</span>
          </span>
          {attachmentHint.kind === "unsupported" && onSwitchEngine ? (
            <button
              type="button"
              data-attachment-switch-engine
              onClick={onSwitchEngine}
              className="btn btn-sm hit-44 !h-6 shrink-0 !px-2.5 !text-caption"
            >
              Switch to {switchEngineLabel}
            </button>
          ) : (attachmentHint.kind === "heavy" || attachmentHint.kind === "estimate" || attachmentHint.kind === "metadata_only") &&
            onReviewAttachments ? (
            <button
              type="button"
              data-attachment-review-btn
              onClick={onReviewAttachments}
              className="btn btn-ghost btn-sm hit-44 !h-6 shrink-0 !px-2 !text-caption"
            >
              What agent sees
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
