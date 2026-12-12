import { ClaudeRecovery, useClaudeConnection } from "./ClaudeConnection.tsx";
import type { AgyAccountInfo, UsageSignal } from "../types.ts";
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
  onAction
}: RunErrorCardProps) {
  const parsed = classifyRunError(rawError, {
    agent,
    usage,
    interrupted,
    agyAccounts,
    activeAgySlot
  });

  const connection = useClaudeConnection();
  if (agent === "claude" && parsed.kind === "auth" && connection && connection.status.state !== "unavailable") {
    return <ClaudeRecovery place="turn" review={review} />;
  }
  if (wall && isQuotaWall(parsed.kind, agent)) {
    return <QuotaWallCard agent={agent ?? ""} rawDetail={parsed.rawDetail} busy={busy} wall={wall} />;
  }
  return (
    <RunErrorFrame headline={parsed.headline} rawDetail={parsed.rawDetail}>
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
