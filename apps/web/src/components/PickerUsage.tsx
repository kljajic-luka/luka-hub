import { USAGE_STALE_MS } from "../utils/usageWarning.ts";
import type { AccountSnapshot } from "../types.ts";
import { fillColor, meterState, sourceText, windowsOf } from "./AccountControls.tsx";

export function PickerUsage({ snap, detail = false }: { snap?: AccountSnapshot; detail?: boolean }) {
  // A missing pool must not borrow the first pool's capacity.
  const group = snap?.quota.activeGroup;
  const known = snap && (group ? snap.quota.groups.some(g => g.name === group) : snap.quota.groups.length === 1);
  const { five, week } = known ? windowsOf(snap) : { five: undefined, week: undefined };
  const observed = Date.parse(snap?.quota.observedAt ?? "");
  const maxAge = snap?.agent === "claude" ? 60_000 : USAGE_STALE_MS;
  const old = snap?.quota.source !== "live" || snap.quota.error ||
    !Number.isFinite(observed) || Date.now() - observed >= maxAge;
  return (
    <span className="pair-usage">
      {[five, week].map((w, i) => {
        const meter = w && Number.isFinite(w.usedFraction) && snap?.quota.source !== "none" ? meterState(w) : null;
        const pct = meter && !meter.rolledOver ? meter.pct : null;
        const exhausted = pct !== null && (w?.status === "rejected" || w?.usedFraction === 1);
        const color = pct === null ? undefined : exhausted || pct >= 90 ? "var(--color-danger-fg)" :
          pct >= 75 ? "var(--color-attention)" : undefined;
        return (
          <span key={i}>
            <span style={{ color }}>
              {i ? "Week" : "5h"} {pct === null ? "—" : `${pct}%`}
              {pct !== null && <span className="sr-only"> used</span>}
            </span>
            <span className="pair-track">{pct !== null && <span style={{ width: pct + "%", background: fillColor(pct) }} />}</span>
            {exhausted && <span className="text-danger-fg">Exhausted</span>}
            {detail && <span>{meter?.rolledOver ? "Reset since reading" : !meter ? "No reading" :
              Number.isFinite(Date.parse(w?.resetsAt ?? "")) ? meter.resetText : "Reset unknown"}</span>}
          </span>
        );
      })}
      {detail ? <span>{snap && sourceText(snap)} {snap?.quota.error}</span> :
        old && (five || week) ? <span>Last reading</span> : null}
    </span>
  );
}
