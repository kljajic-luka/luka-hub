import { USAGE_STALE_MS } from "../utils/usageWarning.ts";
import type { AccountSnapshot } from "../types.ts";
import { fillColor, meterState, sourceText, windowsOf } from "./AccountControls.tsx";

export function PickerUsage({ snap, detail = false }: { snap?: AccountSnapshot; detail?: boolean }) {
  const { five, week } = snap ? windowsOf(snap) : { five: undefined, week: undefined };
  const source = snap ? sourceText(snap) : "";
  const old = snap && (snap.quota.source === "last_run" || snap.quota.error || source.startsWith("saved")
    || !Number.isFinite(Date.parse(snap.quota.observedAt ?? "")) || Date.now() - Date.parse(snap.quota.observedAt ?? "") >= USAGE_STALE_MS);
  return (
    <span className="pair-usage">
      {[five, week].map((w, i) => {
        const meter = w && Number.isFinite(w.usedFraction) && snap?.quota.source !== "none" ? meterState(w) : null;
        const pct = meter && !meter.rolledOver ? meter.pct : null;
        return (
          <span key={i}>
            <span style={{ color: pct !== null && pct >= 75 ? fillColor(pct) : undefined }}>
              {i ? "Week" : "5h"} {pct === null ? "—" : `${pct}%`}
              {pct !== null && <span className="sr-only"> used</span>}
            </span>
            <span className="pair-track">{pct !== null && <span style={{ width: pct + "%", background: fillColor(pct) }} />}</span>
            {detail && <span>{meter?.rolledOver ? "Reset since reading" : !meter ? "No reading" :
              w?.resetsAt ? meter.resetText : "Reset unknown"}</span>}
          </span>
        );
      })}
      {detail ? <span>{source} {snap?.quota.error}</span> : old && (five || week) ? <span>Last reading</span> : null}
    </span>
  );
}
