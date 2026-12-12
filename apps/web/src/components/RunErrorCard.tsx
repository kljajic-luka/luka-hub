import { ClaudeRecovery, useClaudeConnection } from "./ClaudeConnection.tsx";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { AgyAccountInfo, UsageSignal } from "../types.ts";
import { classifyRunError, type RunErrorAction } from "../utils/runErrors.ts";
import { MascotSprite } from "./MascotSprite.tsx";

interface RunErrorCardProps {
  review?: () => void;
  rawError: string;
  agent?: string | null;
  usage?: UsageSignal | null;
  interrupted?: boolean;
  agyAccounts?: AgyAccountInfo[];
  activeAgySlot?: number | null;
  busy?: boolean;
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
  onAction
}: RunErrorCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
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
  return (
    <div
      role="status"
      className="mt-3 rounded-lg border border-danger/30 bg-surface-raised p-3.5"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-raised hairline">
          <MascotSprite state="dizzy" size={40} mode="still" disableBoop />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-ui font-semibold text-fg">{parsed.headline}</div>
          <p className="mt-0.5 text-meta leading-snug text-fg-2">{parsed.summary}</p>

          {parsed.actions.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {parsed.actions.map((action) => (
                <button
                  key={`${action.id}-${action.targetAgent ?? action.targetSlot ?? "default"}`}
                  type="button"
                  disabled={busy}
                  onClick={() => onAction(action)}
                  className={`btn btn-sm min-h-[32px] [@media(hover:none)]:min-h-[44px] ${
                    action.primary ? "btn-primary" : ""
                  }`}
                >
                  {action.label}
                </button>
              ))}
            </div>
          )}

          <div className="mt-2">
            <button
              type="button"
              onClick={() => setDetailsOpen((v) => !v)}
              aria-expanded={detailsOpen}
              className="inline-flex items-center gap-1 text-caption text-fg-3 transition-colors hover:text-fg"
            >
              {detailsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              Details
            </button>
            {detailsOpen && (
              <pre className="mt-1.5 max-h-40 overflow-auto rounded-md bg-surface-raised p-2.5 font-mono text-caption leading-snug text-fg-3 hairline">
                {parsed.rawDetail}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
