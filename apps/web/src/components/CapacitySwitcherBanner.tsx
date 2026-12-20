import { ArrowRightLeft, Loader2, Shuffle, UserRoundCog, X } from "lucide-react";
import type { CapacityOption, CapacityTrigger } from "../utils/capacity.ts";
import { pct, shortPoolName } from "../utils/capacity.ts";

/**
 * Calm strip above the composer when the selected quota pool is low or a turn hit a
 * quota limit (ADR 0012 + 0013). One click per option; nothing switches on its own.
 */

export function CapacityOptionIcon({ kind, className = "h-3 w-3" }: { kind: CapacityOption["kind"]; className?: string }) {
  if (kind === "pool_hop") return <Shuffle className={className} />;
  if (kind === "account_switch") return <UserRoundCog className={className} />;
  return <ArrowRightLeft className={className} />;
}

export function CapacitySwitcherBanner({
  trigger,
  options: actions,
  note,
  busyId,
  onPick,
  onDismiss
}: {
  trigger: CapacityTrigger;
  /** The moves on offer, already filtered by `capacityBanner`. */
  options: CapacityOption[];
  /** What follows the headline: the invitation, or who has room when nothing here does. */
  note: string;
  busyId: string | null;
  onPick: (option: CapacityOption) => void;
  onDismiss: () => void;
}) {
  const poolName = trigger.groupName ? shortPoolName(trigger.groupName) : null;
  const pool = trigger.accountLabel ? [trigger.accountLabel, poolName].filter(Boolean).join(" · ") : poolName;
  const headline =
    trigger.reason === "rate_limited"
      ? `${pool ? `${pool} quota` : "Quota"} limit hit`
      : `5h quota low${pool ? ` on ${pool}` : ""}${trigger.remaining !== null ? ` · ${pct(trigger.remaining)}% left` : ""}`;

  return (
    <div
      role="status"
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-surface-raised px-3 py-1.5 text-meta text-fg-2 hairline anim-rise"
    >
      <span className="flex min-w-0 items-start gap-2">
        <span className={`dot mt-[5px] shrink-0 ${trigger.reason === "rate_limited" ? "bg-danger" : "bg-attention"}`} />
        {/* The whole sentence wraps: cut short, the part that says who has room was lost (audit 23). */}
        <span className="min-w-0 break-words">
          {headline}
          <span className="text-fg-3">. {note}</span>
        </span>
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        {actions.map((o) => (
          <button
            key={o.id}
            type="button"
            disabled={busyId !== null}
            onClick={() => onPick(o)}
            title={o.detail}
            className={`btn btn-sm !h-6 !px-2.5 !text-caption ${o.recommended ? "" : "btn-ghost"}`}
          >
            {busyId === o.id && o.kind !== "cross_agent" ? <Loader2 className="h-3 w-3 animate-spin" /> : <CapacityOptionIcon kind={o.kind} />}
            {o.label}
            {o.kind !== "cross_agent" && o.remaining !== null && (
              <span className="text-fg-3">· {pct(o.remaining)}%</span>
            )}
            {o.recommended && (
              <span className="rounded-full bg-surface-selected px-1.5 text-caption text-fg-2">
                Recommended
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          aria-label="Dismiss capacity switcher"
          onClick={onDismiss}
          className="btn-icon btn-icon-sm !h-6 !w-6"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
