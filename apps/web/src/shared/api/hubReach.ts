// ADR 0073 F64 A: losing the Mac. Whether the hub answers is its own fact, apart from whether an
// engine is ready (ADR 0075 F44) or a usage reading is fresh (ADR 0066 decision 9). Pure: the
// driver in shared/api/reach.ts owns the clock, the requests and the native bridge.

/** A request out this long without an answer makes the app ask `/api/health` once. */
export const REACH_SLOW_MS = 3_000;
/** The health check's own limit: no answer in this time is no answer. */
export const REACH_PROBE_TIMEOUT_MS = 3_000;
/** While a draft, a send or a run is in view, silence this long is checked (15 s on Low Power). */
export const REACH_IDLE_MS = 5_000;
export const REACH_IDLE_LOW_POWER_MS = 15_000;
/** While lost, how long to wait between checks: never faster, never slower than these. */
const REACH_RETRY_MS = [2_000, 4_000, 8_000, 15_000] as const;

type HubReachKind = "ok" | "lost" | "back";

export interface HubReach {
  /** `back`: the hub answers again and the thread has not been read since (reconcile first). */
  kind: HubReachKind;
  /** The phone's own network is gone (native path monitor), or the Mac stopped answering. */
  cause: "offline" | "silent" | null;
  /** When the hub was found gone. */
  since: number | null;
  /** A connectivity check is out. */
  checking: boolean;
  /** Checks since the hub was found gone, for the retry spacing. */
  attempts: number;
}

export type HubReachEvent =
  /** Any answer from the hub, an error status included: the Mac is there. */
  | { type: "heard"; at: number }
  /** The phone's own network went away (native) or came back. */
  | { type: "offline"; at: number }
  | { type: "online"; at: number }
  | { type: "probe"; at: number }
  | { type: "probeOk"; at: number }
  | { type: "probeFail"; at: number }
  /** The thread was read again after a return: sends may be offered again. */
  | { type: "reconciled"; at: number };

export const HUB_REACH_OK: HubReach = { kind: "ok", cause: null, since: null, checking: false, attempts: 0 };

export function hubReachReduce(state: HubReach, event: HubReachEvent): HubReach {
  switch (event.type) {
    case "heard":
    case "probeOk":
      // An answer after a loss is a return: the thread is read before anything else is offered.
      if (state.kind === "lost") return { kind: "back", cause: null, since: state.since, checking: false, attempts: 0 };
      return state.checking ? { ...state, checking: false } : state;
    case "offline":
      return { kind: "lost", cause: "offline", since: state.since ?? event.at, checking: false, attempts: state.attempts };
    case "online":
      return state.kind === "lost" && state.cause === "offline" ? { ...state, cause: "silent" } : state;
    case "probe":
      // A check while all is well changes nothing anyone sees.
      return state.kind === "ok" || state.checking ? state : { ...state, checking: true };
    case "probeFail":
      return {
        kind: "lost",
        cause: state.kind === "lost" && state.cause === "offline" ? "offline" : "silent",
        since: state.kind === "lost" ? state.since : event.at,
        checking: false,
        attempts: state.kind === "lost" ? state.attempts + 1 : 1
      };
    case "reconciled":
      return state.kind === "back" ? HUB_REACH_OK : state;
  }
}

/** When to check again while lost. */
export function reachRetryDelay(attempts: number): number {
  return REACH_RETRY_MS[Math.min(Math.max(0, attempts - 1), REACH_RETRY_MS.length - 1)]!;
}

export interface ReachFacts {
  /** "Mac" on the iPhone, where the hub is another machine; "Hub" in a Mac window. */
  host: "Mac" | "Hub";
  /** A send left and the hub has not said it took it. */
  unconfirmedSend: boolean;
  /** A run was working: its last step as last seen, or null when none was shown yet. */
  running: { lastStep: string | null } | null;
  /** Words are in the message box. */
  draft: boolean;
}

export interface ReachLine {
  text: string;
  announce: string;
}

/**
 * The one line at the bar (F64): the Mac is unreachable, and what is known about the draft, the
 * send or the run. Nothing here names an engine: the hub's silence is no evidence against one.
 */
export function reachLine(reach: HubReach, facts: ReachFacts): ReachLine | null {
  if (reach.kind === "ok") return null;
  if (reach.kind === "back") return { text: "Reconnected · Checking what arrived", announce: "Reconnected" };
  const head = reach.cause === "offline" ? "Offline" : `${facts.host} unreachable`;
  if (reach.checking) return { text: `${head} · Checking…`, announce: "" };
  const known = facts.unconfirmedSend
    ? "Message not confirmed"
    : facts.running
      ? facts.running.lastStep ? `Last seen · ${facts.running.lastStep}` : "Run not confirmed"
      : facts.draft ? "Draft kept here" : null;
  const text = known ? `${head} · ${known}` : head;
  return { text, announce: text.replace(" · ", ". ") };
}

/**
 * A failure of the connection itself, never an answer: WebKit's "Load failed", Chromium's
 * "Failed to fetch", Firefox's "NetworkError", and our own time limits. A status from the hub
 * (an ApiError) is an answer and does not count.
 */
export function isTransportFailure(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  if (name === "AbortError") return false;
  if (name === "TimeoutError") return true;
  // 502 to 504 come from a gateway in front of a hub that did not answer (the hub sends none).
  if (name === "ApiError") return [0, 502, 503, 504].includes((err as { status?: unknown }).status as number);
  const message = String((err as { message?: unknown }).message ?? "");
  return name === "TypeError" && /load failed|failed to fetch|networkerror|network connection was lost|could not connect|internet connection appears to be offline/i.test(message);
}

/**
 * Send, a queued follow-up and Stop & send go out only while the hub answers and, after a return,
 * once the thread was read again. Holding is quiet: the draft or the queue stays as it is.
 */
export function reachAllowsSend(reach: HubReach): boolean {
  return reach.kind === "ok";
}

/** A read after a return takes this long at most; then it counts as no answer. */
export const RECONCILE_READ_MS = 8_000;
/** Reads that keep hanging while `/api/health` answers stop holding Send after this many tries. */
export const RECONCILE_MAX_HUNG = 3;

/**
 * What the reads after a return tell the send gate. Any answer from the hub, an error included (a
 * thread deleted on the Mac meanwhile is a 404, a broken read a 500), means the page now shows what
 * the hub has: reconciled. Only a failure of the connection itself, or a read that did not answer
 * in time, keeps Send waiting; after `RECONCILE_MAX_HUNG` such tries the gate opens anyway, because
 * a hub that answers its health but hangs one read would otherwise hold every send for good.
 */
export function reconcileVerdict(results: readonly PromiseSettledResult<unknown>[], attempt: number): "reconciled" | "retry" {
  const unanswered = results.some((r) => r.status === "rejected" && isTransportFailure(r.reason));
  if (!unanswered) return "reconciled";
  return attempt >= RECONCILE_MAX_HUNG ? "reconciled" : "retry";
}
