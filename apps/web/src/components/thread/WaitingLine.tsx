import { ChevronRight } from "lucide-react";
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
export function WaitingLine({ expanded, onToggle, ...props }: Omit<WaitingInput, "now"> & { expanded: boolean; onToggle?: () => void }) {
  const [, setTick] = useState(0);
  const line = waitingLine({ ...props, now: Date.now() });

  useEffect(() => {
    if (line.nextAt === null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, line.nextAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [line.nextAt, line.text]);

  const clock = line.text.match(/ · \d+:\d\d(?::\d\d)?$/)?.[0] ?? "";
  const label = line.text.slice(0, line.text.length - clock.length);
  const content = (
    <>
      <span className={`min-w-0 truncate ${line.shimmer ? "shimmer-text" : ""}`}>{label}</span>
      {clock && <span className="hidden shrink-0 sm:inline">{clock}</span>}
      {onToggle && <ChevronRight aria-hidden className={`ml-1 size-3 shrink-0 ${expanded ? "rotate-90" : ""}`} />}
    </>
  );
  return (
    <div data-waiting-line={line.kind} className="mt-3 min-h-8 text-meta tabular-nums text-fg-3 pointer-coarse:min-h-11">
      <span role="status" className="sr-only">{line.kind === "stalled" ? "No update" : label}</span>
      {onToggle && label ? (
        <button type="button" aria-expanded={expanded} onClick={onToggle} title={line.text} aria-label={line.text}
          className="flex min-h-8 max-w-full items-center rounded-sm hover:text-fg pointer-coarse:min-h-11">
          {content}
        </button>
      ) : <span aria-hidden className="flex min-h-8 items-center">{content}</span>}
    </div>
  );
}
