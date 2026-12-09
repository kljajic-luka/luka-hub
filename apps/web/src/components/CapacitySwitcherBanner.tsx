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
  options,
  busyId,
  onPick,
  onDismiss
}: {
  trigger: CapacityTrigger;
  options: CapacityOption[];
  busyId: string | null;
  onPick: (option: CapacityOption) => void;
  onDismiss: () => void;
}) {
  const actions = options.filter((o) => !o.disabled);
  const poolName = trigger.groupName ? shortPoolName(trigger.groupName) : null;
  const pool = trigger.accountLabel ? [trigger.accountLabel, poolName].filter(Boolean).join(" · ") : poolName;
  const headline =
    trigger.reason === "rate_limited"
      ? `${pool ? `${pool} quota` : "Quota"} limit hit`
      : `5h quota low${pool ? ` on ${pool}` : ""}${trigger.remaining !== null ? ` · ${pct(trigger.remaining)}% left` : ""}`;

  return (
    <div
      role="status"
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hairline anim-rise"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className={`dot ${trigger.reason === "rate_limited" ? "bg-[var(--status-err)]" : "bg-[var(--status-warn)]"}`} />
        <span className="truncate">
          {headline}
          <span className="text-[var(--text-muted)]">
            {actions.length > 0 ? ". Keep working in this thread:" : ". No other pool or account has room right now."}
          </span>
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
            className={`btn btn-sm !h-6 !px-2.5 !text-[11.5px] ${o.recommended ? "" : "btn-ghost"}`}
          >
            {busyId === o.id && o.kind !== "cross_agent" ? <Loader2 className="h-3 w-3 animate-spin" /> : <CapacityOptionIcon kind={o.kind} />}
            {o.label}
            {o.kind !== "cross_agent" && o.remaining !== null && (
              <span className="text-[var(--text-muted)]">· {pct(o.remaining)}%</span>
            )}
            {o.recommended && (
              <span className="rounded-full bg-[var(--bg-active)] px-1.5 text-[10px] text-[var(--text-secondary)]">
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
