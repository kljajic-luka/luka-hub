import { ClaudeRecovery, useClaudeConnection } from "./ClaudeConnection.tsx";
import type { AgyAccountInfo, UsageSignal } from "../types.ts";
import type { ReactNode } from "react";
import { calmRecoveryActions } from "../utils/calmRecovery.ts";
import { classifyRunError, type RunErrorAction } from "../utils/runErrors.ts";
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
  onDismiss
}: RunErrorCardProps) {
  const parsed = classifyRunError(rawError, {
    agent,
    usage,
    interrupted,
    agyAccounts,
    activeAgySlot
  });

  const connection = useClaudeConnection();
  // Quiet, on the Details line: settling a failure is never the card's lead action.
  const dismiss = onDismiss && (
    <button type="button" data-recovery-action="dismiss" onClick={onDismiss} className={RUN_ERROR_BUTTON + " btn-ghost"}>
      Dismiss
    </button>
  );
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
    const actions = calmRecoveryActions(parsed, { canHandOff: Boolean(handoff) });
    return (
      <RunErrorFrame headline={parsed.headline} rawDetail={parsed.rawDetail} aside={dismiss} data-recovery-card="">
        <p className="mt-0.5 text-meta leading-snug text-fg-2">{parsed.summary}</p>
        {actions.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {actions.map((item) =>
              item.kind === "handoff" ? (
                <button
                  key="handoff"
                  type="button"
                  data-recovery-action="handoff"
                  aria-expanded={Boolean(handoff?.open)}
                  disabled={busy}
                  onClick={() => handoff?.onToggle()}
                  className={`${RUN_ERROR_BUTTON} ${item.primary && !handoff?.open ? "btn-primary" : ""}`}
                >
                  {item.label}
                </button>
              ) : (
                <button
                  key={`${item.action.id}-${item.action.targetSlot ?? "default"}`}
                  type="button"
                  data-recovery-action={item.action.id}
                  disabled={busy}
                  onClick={() => onAction(item.action)}
                  // With the hand-off details open, their own button is the one primary action.
                  className={`${RUN_ERROR_BUTTON} ${item.action.primary && !handoff?.open ? "btn-primary" : ""}`}
                >
                  {item.action.label}
                </button>
              )
            )}
          </div>
        )}
        {handoff?.open && handoff.panel}
      </RunErrorFrame>
    );
  }
  return (
    <RunErrorFrame headline={parsed.headline} rawDetail={parsed.rawDetail} aside={dismiss}>
      <p className="mt-0.5 text-meta leading-snug text-fg-2">{parsed.summary}</p>
      {parsed.actions.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {parsed.actions.map((action) => (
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
