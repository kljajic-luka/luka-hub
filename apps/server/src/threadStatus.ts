/**
 * Five-state thread status (ADR 0048 A5, report section 5.2). Every thread is in exactly one:
 *
 * - `working`: an agent run is live.
 * - `needs-you`: the agent is waiting on Luka: an unanswered question or a plan to approve.
 *   A wait is never shown as done (the Cursor bug the report cites).
 * - `done-unreviewed`: the run finished and Luka has not seen its footer yet.
 * - `error`: the run failed, or the hub restarted under it, and Luka has not seen it yet.
 * - `idle`: nothing to look at.
 *
 * The status is derived from run events here, stored per thread by the hub (`thread_status`)
 * so it survives a restart, and served with the active runs.
 */

export type ThreadStatus = "working" | "needs-you" | "done-unreviewed" | "error" | "idle";

export const THREAD_STATUSES: readonly ThreadStatus[] = ["working", "needs-you", "done-unreviewed", "error", "idle"];

/** What the agent is waiting for when a run ends on a wait. */
export type ThreadWait = "question" | "plan";

export type ThreadStatusEvent =
  | { type: "run-started" }
  /** `wait` is set when the run's last reply asks a question or proposes a plan. */
  | { type: "run-finished"; outcome: "done" | "error" | "cancelled"; wait?: ThreadWait | null; error?: string }
  /** The hub restarted while the run was live: the run is gone, so that is an error. */
  | { type: "hub-restarted" }
  /** Luka replied or answered the questions; a run usually starts right after. */
  | { type: "answered" }
  /** The run footer (or error card) was on screen for at least a second. */
  | { type: "reviewed" }
  /** Luka dismissed an error or a wait without answering it. */
  | { type: "dismissed" };

export interface ThreadStatusRecord {
  status: ThreadStatus;
  /** Why: the wait kind, or the error in a line. */
  reason: string | null;
  /** When this status began (ISO). */
  since: string;
}

export const IDLE: ThreadStatusRecord = { status: "idle", reason: null, since: new Date(0).toISOString() };

const REASON_MAX = 200;

function oneLine(text: string | undefined): string | null {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.length > REASON_MAX ? `${clean.slice(0, REASON_MAX - 1)}…` : clean;
}

/**
 * The next status. Returns the same object when nothing changes, so callers can skip a write.
 */
export function nextThreadStatus(
  current: ThreadStatusRecord,
  event: ThreadStatusEvent,
  now: string = new Date().toISOString()
): ThreadStatusRecord {
  const to = (status: ThreadStatus, reason: string | null = null): ThreadStatusRecord =>
    status === current.status && reason === current.reason ? current : { status, reason, since: now };

  switch (event.type) {
    case "run-started":
      return to("working");
    case "run-finished": {
      // A run that ends on a question or a plan is waiting for Luka, whatever else happened.
      if (event.wait && event.outcome !== "cancelled") return to("needs-you", event.wait);
      if (event.outcome === "error") return to("error", oneLine(event.error) ?? "The run failed");
      // Luka stopped it himself: nothing new to review.
      if (event.outcome === "cancelled") return current.status === "working" ? to("idle") : current;
      return to("done-unreviewed");
    }
    case "hub-restarted":
      return current.status === "working" ? to("error", "The hub restarted during the run") : current;
    case "answered":
      return current.status === "needs-you" ? to("idle") : current;
    case "reviewed":
      // Seeing the footer (or the error card) settles a finished or failed run, never a wait.
      return current.status === "done-unreviewed" || current.status === "error" ? to("idle") : current;
    case "dismissed":
      return current.status === "needs-you" || current.status === "error" || current.status === "done-unreviewed"
        ? to("idle")
        : current;
    default:
      return current;
  }
}

export function isThreadStatus(value: unknown): value is ThreadStatus {
  return typeof value === "string" && (THREAD_STATUSES as readonly string[]).includes(value);
}
