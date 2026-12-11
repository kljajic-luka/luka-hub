import { Loader2, PauseCircle, Play, RefreshCw, Square } from "lucide-react";
import type { ThreadBatonState } from "../types.ts";

const BUDGET_PRESETS = [4, 8, 12] as const;

/**
 * The strip is for agent-to-agent loops only. A plain reply from the session
 * agent uses one turn (turnsUsed 1) and already shows the normal streaming
 * indicator, so the strip waits for a real handoff: a second turn, a Grok
 * persona on the way, the cap being hit, or a baton Luka switched off.
 */
export function shouldShowBatonStrip(baton: ThreadBatonState | null | undefined): boolean {
  if (!baton) return false;
  if (baton.status === "waiting_grok" || baton.status === "budget_exhausted") return true;
  // Stop on the strip disables the baton; keep the strip so it can be enabled again.
  if (baton.status === "stopped") return !baton.enabled || baton.turnsUsed > 1;
  if (baton.status === "running" || baton.status === "error" || baton.status === "paused_luka") {
    return baton.turnsUsed > 1;
  }
  return false;
}

export function formatBatonSpeakerLabel(speaker: string | null | undefined): string {
  if (!speaker) return "Luka";
  const clean = speaker.trim().replace(/^@/, "").toLowerCase();
  if (clean === "claude") return "Claude";
  if (clean === "antigravity") return "Antigravity";
  if (clean === "luka") return "Luka";
  if (clean === "session" || clean === "hub" || clean === "none") return clean;
  // Everything else is a persona: `@pm` on a local engine, `@grok-pm` on Grok Bot.
  return `@${clean}`;
}

export function formatBatonSummary(baton: ThreadBatonState): string {
  const holder = formatBatonSpeakerLabel(baton.currentHolder ?? baton.lastSpeaker);
  switch (baton.status) {
    case "running":
      return `Autonomous turn · ${holder} working`;
    case "waiting_grok":
      return `Autonomous turn · Waiting for ${holder}`;
    case "budget_exhausted":
      return `Turn cap reached (${baton.turnsUsed}/${baton.turnBudget}) · Back to you`;
    case "stopped":
      return "Autonomous loop paused";
    case "error":
      return baton.lastStopReason
        ? `Paused on error: ${baton.lastStopReason}`
        : "Autonomous loop paused on error";
    case "paused_luka":
      return baton.lastSpeaker
        ? `Baton returned from ${formatBatonSpeakerLabel(baton.lastSpeaker)}`
        : "Ready for your reply";
    default:
      return "Autonomous baton ready";
  }
}

interface BatonStripProps {
  baton: ThreadBatonState;
  busy?: boolean;
  pollingDrop?: boolean;
  onStop: () => void;
  onResume: () => void;
  onChangeBudget: (turnBudget: number) => void;
  onCheckReplies?: () => void;
}

export function BatonStrip({
  baton,
  busy = false,
  pollingDrop = false,
  onStop,
  onResume,
  onChangeBudget,
  onCheckReplies
}: BatonStripProps) {
  if (!shouldShowBatonStrip(baton)) return null;

  const isLive = baton.status === "running" || baton.status === "waiting_grok";
  const canEditBudget = !isLive && !busy;
  const summary = formatBatonSummary(baton);

  return (
    <div
      className="mb-2 rounded-2xl bg-[var(--bg-surface)] px-3 py-2.5 hairline anim-rise"
      data-testid="baton-strip"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
          {isLive ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" aria-hidden />
          ) : (
            <PauseCircle className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden />
          )}
          <span className="truncate font-medium text-[var(--text-primary)]">{summary}</span>
          <span className="shrink-0 rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--text-muted)] hairline">
            {baton.turnsUsed}/{baton.turnBudget} turns
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {baton.status === "waiting_grok" && onCheckReplies && (
            <button
              type="button"
              disabled={pollingDrop}
              onClick={onCheckReplies}
              className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-8"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${pollingDrop ? "animate-spin" : ""}`}
                aria-hidden
              />
              Check replies
            </button>
          )}

          {canEditBudget && (
            <div className="flex items-center gap-1" aria-label="Turn budget presets">
              {BUDGET_PRESETS.map((preset) => {
                const active = baton.turnBudget === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onChangeBudget(preset)}
                    className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium tabular-nums transition-colors min-h-[44px] sm:min-h-7 ${
                      active
                        ? "bg-[var(--accent-soft)] text-[var(--accent-fg)]"
                        : "bg-[var(--bg-card)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] hairline"
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          )}

          {isLive || baton.enabled ? (
            isLive && (
              <button
                type="button"
                disabled={busy}
                onClick={onStop}
                className="btn btn-ghost btn-sm min-h-[44px] text-[var(--status-err)] sm:min-h-8"
              >
                <Square className="h-3 w-3" aria-hidden />
                Stop
              </button>
            )
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onResume}
              className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-8"
            >
              <Play className="h-3.5 w-3.5" aria-hidden />
              Enable baton
            </button>
          )}
        </div>
      </div>

      {baton.lastNote && (
        <div className="mt-1 truncate pl-[22px] text-[12px] text-[var(--text-muted)]">
          Note: {baton.lastNote}
        </div>
      )}
    </div>
  );
}
