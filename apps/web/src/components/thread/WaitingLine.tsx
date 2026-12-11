import { useEffect, useState } from "react";
import { waitingLine, type WaitingInput } from "../../utils/waitingTimeline.ts";

/**
 * The one live status line of a running turn (ADR 0048 C4, report 5.5). It re-renders only
 * itself, exactly when `waitingLine` says the text changes (`nextAt`), so the 1 s, 10 s and
 * 60 s thresholds land on time without a polling tick or a re-render of the turn.
 *
 * Its 18 px box is there from the send on, empty until it has something to say, so the line
 * appearing never moves the reply. Screen readers hear the starting line and a stall, not the
 * clock ticking.
 */
export function WaitingLine(props: Omit<WaitingInput, "now">) {
  const [, setTick] = useState(0);
  const line = waitingLine({ ...props, now: Date.now() });

  useEffect(() => {
    if (line.nextAt === null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, line.nextAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [line.nextAt, line.text]);

  const announce = line.kind === "starting" || line.kind === "stalled";
  return (
    <div
      data-waiting-line={line.kind}
      className="min-h-[18px] text-meta leading-[18px] text-fg-3 tabular-nums"
      role="status"
      aria-live={announce ? "polite" : "off"}
    >
      {line.text && <span className={line.shimmer ? "shimmer-text" : undefined}>{line.text}</span>}
    </div>
  );
}
