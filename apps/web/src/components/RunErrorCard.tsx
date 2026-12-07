import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { AgyAccountInfo, UsageSignal } from "../types.ts";
import { classifyRunError, type RunErrorAction } from "../utils/runErrors.ts";
import { MascotSprite } from "./MascotSprite.tsx";

interface RunErrorCardProps {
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

  return (
    <div
      role="status"
      className="mt-3 rounded-xl border border-[var(--status-err)]/30 bg-[var(--bg-surface)] p-3.5"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-card)] hairline">
          <MascotSprite state="dizzy" size={40} mode="still" disableBoop />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">{parsed.headline}</div>
          <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--text-secondary)]">{parsed.summary}</p>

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
              className="inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            >
              {detailsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              Details
            </button>
            {detailsOpen && (
              <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg bg-[var(--bg-card)] p-2.5 font-mono text-[11px] leading-snug text-[var(--text-muted)] hairline">
                {parsed.rawDetail}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
