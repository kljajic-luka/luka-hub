import { ClaudeRecovery, useClaudeConnection } from "./ClaudeConnection.tsx";
import type { AgyAccountInfo, UsageSignal } from "../types.ts";
import { useState, type ReactNode } from "react";
import { calmRecoveryActions, type CalmRecoveryAction } from "../utils/calmRecovery.ts";
import { classifyRunError, type RunErrorAction } from "../utils/runErrors.ts";
import { sanitizeDetail } from "../utils/plainReason.ts";
import { isQuotaWall } from "../utils/quotaWall.ts";
import { QuotaWallCard, type QuotaWallContext } from "./QuotaWallCard.tsx";
import { RUN_ERROR_BUTTON, RunErrorFrame } from "./RunErrorFrame.tsx";

interface RunErrorCardProps {
  review?: () => void;
  rawError: string;
  agent?: string | null;
  usage?: UsageSignal | null;
  interrupted?: boolean;
  agyAccounts?: AgyAccountInfo[];
  activeAgySlot?: number | null;
  busy?: boolean;
  /** Set where the turn sits in a thread: a turn that ran out of usage then gets the out-of-usage card. */
  wall?: QuotaWallContext;
  onAction: (action: RunErrorAction) => void;
  /** Calm UI: the card offers Continue, Retry and Hand off, and nothing else repeats the failure. */
  calm?: boolean;
  /** Calm UI: the hand-off details, opened from the card. Absent where there is no one to hand to. */
  handoff?: RecoveryHandoff | null;
  /**
   * Present while the thread still holds this failure (ADR 0075 F14): Dismiss settles it, so Home
   * and the Inbox let it go. The card stays in the thread as a record.
   */
  onDismiss?: () => void;
  /**
   * False when the hub says this turn's engine cannot run now (ADR 0075 F42): the card offers no
   * Continue or Retry, so no tap can dispatch to it. Unknown never sets it.
   */
  canRun?: boolean;
  /** The engines that can take the turn now, by name: the copy names them (S10). */
  alternatives?: readonly string[];
  /** Opens Health, where the engine's state on the Mac is explained. */
  onOpenHealth?: () => void;
  /**
   * A later turn went on after this one (S11): the card stays as a record, with its reason and
   * Details, and offers nothing to tap. Only the latest failure can be acted on.
   */
  superseded?: boolean;
  /** A failure the hub kept without a saved reply (F47): its own words, never an invented cause. */
  copy?: { headline: string; summary: string; detail?: string };
}

export interface RecoveryHandoff {
  open: boolean;
  onToggle: () => void;
  /** Who continues, how, and the brief, with the button that sends it. */
  panel: ReactNode;
}

export function RunErrorCard({
  review,
  rawError,
  agent,
  usage,
  interrupted,
  agyAccounts,
  activeAgySlot,
  busy = false,
  wall,
  onAction,
  calm = false,
  handoff,
  onDismiss,
  canRun = true,
  alternatives,
  onOpenHealth,
  superseded = false,
  copy
}: RunErrorCardProps) {
  const classified = classifyRunError(rawError, {
    agent,
    usage,
    interrupted,
    agyAccounts,
    activeAgySlot,
    alternatives
  });
  const parsed = copy
    ? { ...classified, headline: copy.headline, summary: copy.summary, rawDetail: copy.detail ? sanitizeDetail(copy.detail) : classified.rawDetail }
    : classified;
  const [moreOpen, setMoreOpen] = useState(false);

  const connection = useClaudeConnection();
  // Quiet, on the Details line: settling a failure is never the card's lead action.
  const dismiss = onDismiss && (
    <button type="button" data-recovery-action="dismiss" onClick={onDismiss} className={RUN_ERROR_BUTTON + " btn-ghost"}>
      Dismiss
    </button>
  );
  if (superseded) {
    // A record: the reason and Details, nothing that could run an old request again (S11).
    return (
      <RunErrorFrame headline={parsed.headline} rawDetail={parsed.rawDetail} aside={dismiss} data-recovery-card="" data-recovery-superseded="">
        <p className="mt-0.5 text-meta leading-snug text-fg-2">{parsed.summary}</p>
      </RunErrorFrame>
    );
  }
  if (agent === "claude" && parsed.kind === "auth" && connection && connection.status.state !== "unavailable") {
    return (
      <>
        <ClaudeRecovery place="turn" review={review} />
        {dismiss && <div className="mt-2">{dismiss}</div>}
      </>
    );
  }
  if (wall && isQuotaWall(parsed.kind, agent)) {
    return (
      <>
        <QuotaWallCard agent={agent ?? ""} rawDetail={parsed.rawDetail} busy={busy} wall={wall} />
        {dismiss && <div className="mt-2">{dismiss}</div>}
      </>
    );
  }
  if (calm) {
    const { primary, more } = calmRecoveryActions(parsed, { canHandOff: Boolean(handoff), canRun, canFix: Boolean(onOpenHealth) });
    const button = (item: CalmRecoveryAction, lead: boolean) => {
      // With the hand-off details open, their own button is the one primary action.
      const look = `${RUN_ERROR_BUTTON} ${lead && !handoff?.open ? "btn-primary" : ""}`;
      if (item.kind === "handoff") {
        return (
          <button key="handoff" type="button" data-recovery-action="handoff" aria-expanded={Boolean(handoff?.open)} disabled={busy}
            onClick={() => handoff?.onToggle()} className={look}>
            {item.label}
          </button>
        );
      }
      if (item.kind === "fix") {
        return (
          <button key="fix" type="button" data-recovery-action="health" onClick={() => onOpenHealth?.()} className={look}>
            {item.label}
          </button>
        );
      }
      return (
        <button key={`${item.action.id}-${item.action.targetSlot ?? "default"}`} type="button" data-recovery-action={item.action.id}
          disabled={busy} onClick={() => onAction(item.action)} className={look}>
          {item.action.label}
        </button>
      );
    };
    // The hand-off details live under More: keep it open while they are.
    const showMore = moreOpen || Boolean(handoff?.open && more.some((a) => a.kind === "handoff"));
    return (
      <RunErrorFrame headline={parsed.headline} rawDetail={parsed.rawDetail} aside={dismiss} data-recovery-card="">
        <p className="mt-0.5 text-meta leading-snug text-fg-2">{parsed.summary}</p>
        {(primary || more.length > 0) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {primary && button(primary, true)}
            {more.length > 0 && (
              <button type="button" data-recovery-more="" aria-expanded={showMore} onClick={() => setMoreOpen(!showMore)}
                className={`${RUN_ERROR_BUTTON} btn-ghost`}>
                More
              </button>
            )}
          </div>
        )}
        {showMore && more.length > 0 && (
          <div role="group" aria-label="Other ways on" data-recovery-more-actions="" className="mt-2 flex flex-wrap items-center gap-2">
            {more.map((item) => button(item, false))}
          </div>
        )}
        {handoff?.open && handoff.panel}
      </RunErrorFrame>
    );
  }
  const legacy = parsed.actions.filter((a) => canRun || (a.id !== "retry" && a.id !== "continue_session"));
  return (
    <RunErrorFrame headline={parsed.headline} rawDetail={parsed.rawDetail} aside={dismiss}>
      <p className="mt-0.5 text-meta leading-snug text-fg-2">{parsed.summary}</p>
      {legacy.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {legacy.map((action) => (
            <button
              key={`${action.id}-${action.targetAgent ?? action.targetSlot ?? "default"}`}
              type="button"
              disabled={busy}
              onClick={() => onAction(action)}
              className={`${RUN_ERROR_BUTTON} ${action.primary ? "btn-primary" : ""}`}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </RunErrorFrame>
  );
}
