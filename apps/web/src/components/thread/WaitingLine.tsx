import { ChevronRight } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { prefersReducedMotion, watchDecorationHold } from "../../motion/governor.ts";
import { WAIT_RIB_CYCLES, WAIT_RIB_CYCLE_MS, waitingLine, waitingPlaceholder, type WaitingInput } from "../../utils/waitingTimeline.ts";
import { CalmStatusHostsContext } from "../calm/CalmStatus.tsx";

/**
 * The one live status line of a running turn (ADR 0048 C4, report 5.5). It re-renders only
 * itself, exactly when `waitingLine` says the text changes (`nextAt`), so the 1 s, 10 s and
 * 60 s thresholds land on time without a polling tick or a re-render of the turn.
 *
 * Its 18 px box is there from the send on, empty until it has something to say, so the line
 * appearing never moves the reply. Screen readers hear the starting line and a stall, not the
 * clock ticking.
 *
 * Calm UI (ADR 0066 decision 2): the line is drawn in the status slot on the message bar's
 * edge instead, and the transcript keeps no box for it. The slot's one live region says a stall.
 * There it follows the calm timeline (decision 5): nothing before 400 ms, then always a step.
 */
export function WaitingLine({ expanded, onToggle, ...props }: Omit<WaitingInput, "now" | "calm"> & { expanded: boolean; onToggle?: () => void }) {
  const hosts = useContext(CalmStatusHostsContext);
  const [, setTick] = useState(0);
  const line = waitingLine({ ...props, calm: Boolean(hosts), now: Date.now() });

  useEffect(() => {
    if (line.nextAt === null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, line.nextAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [line.nextAt, line.text]);

  const fullClock = line.text.match(/ · \d+:\d\d(?::\d\d)?$/)?.[0] ?? "";
  // The calm slot counts seconds the way the mock does: "· 12s", then "· 1:05".
  const clock = hosts ? fullClock.replace(/^ · 0:(\d\d)$/, (_, s: string) => ` · ${Number(s)}s`) : fullClock;
  const label = line.text.slice(0, line.text.length - fullClock.length);
  const content = (
    <>
      <span className={`min-w-0 truncate ${line.shimmer ? "shimmer-text" : ""}`}>{label}</span>
      {clock && <span aria-hidden={hosts ? true : undefined} className="hidden shrink-0 sm:inline">{clock}</span>}
      {onToggle && <ChevronRight aria-hidden className={`ml-1 size-3 shrink-0 ${expanded ? "rotate-90" : ""}`} />}
    </>
  );
  if (hosts) {
    if (!hosts.step) return null;
    // The first 400 ms: the slot holds this turn's place, so its "Working" stand-in stays out.
    if (!label) return createPortal(<span data-waiting-line="none" hidden />, hosts.step);
    return (
      <>
        {createPortal(
          onToggle ? (
            <button type="button" data-waiting-line={line.kind} aria-expanded={expanded} onClick={onToggle} title={line.text}
              className="calm-status-line pointer-events-auto tabular-nums">
              {content}
            </button>
          ) : (
            <span data-waiting-line={line.kind} className="calm-status-line tabular-nums">{content}</span>
          ),
          hosts.step
        )}
        {hosts.stall && line.kind === "stalled" && createPortal("No update", hosts.stall)}
      </>
    );
  }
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

/**
 * Calm UI, Board 1 Wait A (ADR 0066 decision 5): where the reply's first line will be. The box
 * is one line of prose tall from the send on and empty for three seconds; then it holds one
 * faint ribbed line. So the line coming, and the first words taking its place, move nothing.
 *
 * The ribs run backwards and slow down, for four 1.2 s cycles, then rest. They also rest, for
 * good, as soon as Luka types, reads, selects or looks away (the decoration hold), and under
 * Reduce Motion they never move. Only the running turn of the calm thread mounts it.
 */
export function ReplyPlaceholder({ sentAt }: { sentAt: number }) {
  const hosts = useContext(CalmStatusHostsContext);
  const [, setTick] = useState(0);
  const [held, setHeld] = useState(false);
  const calm = Boolean(hosts);
  const scene = waitingPlaceholder(sentAt, Date.now());

  useEffect(() => {
    if (!calm || scene.nextAt === null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, scene.nextAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [calm, scene.nextAt]);

  // Watched only while the ribs move (the send's own keys are long over by 3 s). A burst that
  // is stopped is over: it is never picked up again.
  const moving = calm && scene.moving && !held && !prefersReducedMotion();
  useEffect(() => (moving ? watchDecorationHold((hold) => { if (hold) setHeld(true); }) : undefined), [moving]);

  if (!calm) return null;
  return (
    <div className="reply-space" data-reply-space aria-hidden>
      {scene.show && (
        <span className="reply-rib" data-rib={moving ? "moving" : "still"}>
          <span style={{ animationDuration: `${WAIT_RIB_CYCLE_MS}ms`, animationIterationCount: WAIT_RIB_CYCLES }} />
        </span>
      )}
    </div>
  );
}
