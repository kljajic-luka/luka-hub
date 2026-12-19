// Whether the hub answers (ADR 0073 F64 A). Every call through `apiJson` and the run stream
// reports here; when one is slow or fails, one `GET /api/health` decides. Checking never sends,
// retries or reconciles anything itself: Try again is a connectivity check only, and the app
// reads the thread before it offers another send (`markReconciled`).
import {
  HUB_REACH_OK,
  hubReachReduce,
  isTransportFailure,
  REACH_IDLE_LOW_POWER_MS,
  REACH_IDLE_MS,
  REACH_PROBE_TIMEOUT_MS,
  REACH_SLOW_MS,
  reachRetryDelay,
  RECONCILE_READ_MS,
  reconcileVerdict,
  type HubReach,
  type HubReachEvent
} from "./hubReach.ts";

type NativeReach = "online" | "offline";
type ReachWindow = Window & {
  /** The iPhone shell's network path at load, and its setter on every change (HubWebView). */
  __lukaNativeReach?: NativeReach;
  __lukaSetNativeReach?: (state: NativeReach | "lost") => void;
  __lukaNativePower?: { lowPower?: boolean };
};

let state: HubReach = HUB_REACH_OK;
const listeners = new Set<() => void>();
let lastHeard = Date.now();
/** One timer per call still out: each call that hears nothing for a few seconds asks once. */
const slowTimers = new Set<ReturnType<typeof setTimeout>>();
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let idleTimer: ReturnType<typeof setInterval> | undefined;
let watching = false;
let probing: Promise<boolean> | null = null;
let installed = false;

const now = () => Date.now();
const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

function dispatch(event: HubReachEvent): void {
  const next = hubReachReduce(state, event);
  if (next === state) return;
  const wasLost = state.kind === "lost";
  state = next;
  for (const fn of listeners) fn();
  if (state.kind === "lost" && !state.checking) scheduleRetry();
  if (wasLost && state.kind !== "lost") clearTimeout(retryTimer);
}

function scheduleRetry(): void {
  clearTimeout(retryTimer);
  // The phone's own network is gone: the shell says when it is back.
  if (state.cause === "offline") return;
  retryTimer = setTimeout(() => { if (visible()) void checkHub(); else scheduleRetry(); }, reachRetryDelay(state.attempts));
}

export function hubReach(): HubReach {
  return state;
}

export function subscribeHubReach(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The hub answered something, an error status included. */
export function noteHubAnswer(): void {
  lastHeard = now();
  dispatch({ type: "heard", at: lastHeard });
}

/** A call failed: only a failure of the connection itself starts a check. */
export function noteHubFailure(err: unknown): void {
  if (isTransportFailure(err)) void checkHub();
}

/**
 * One `GET /api/health`, never more than one at a time. True when the hub answered. It needs no
 * sign-in, sends nothing to an engine and changes nothing on the hub.
 */
export function checkHub(): Promise<boolean> {
  if (probing) return probing;
  dispatch({ type: "probe", at: now() });
  const attempt = (async () => {
    // Our own timer, not AbortSignal.timeout: the check must end on the page's clock.
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(new DOMException("No answer", "TimeoutError")), REACH_PROBE_TIMEOUT_MS);
    try {
      const res = await fetch("/api/health", { cache: "no-store", signal: limit.signal });
      // Any HTTP answer is the Mac answering; a 502 to 504 is a proxy in front of a hub that is
      // not, except the hub's own 503 for a database it cannot open (it names its boot).
      if (res.status >= 502 && res.status <= 504) {
        const own = res.status === 503 && Boolean(((await res.json().catch(() => null)) as { boot?: unknown } | null)?.boot);
        if (!own) throw new TypeError("Load failed");
      }
      lastHeard = now();
      dispatch({ type: "probeOk", at: lastHeard });
      return true;
    } catch {
      dispatch({ type: "probeFail", at: now() });
      return false;
    } finally {
      clearTimeout(timer);
      probing = null;
    }
  })();
  probing = attempt;
  return attempt;
}

/** The thread was read again after a return: Send may be offered. */
export function markReconciled(): void {
  dispatch({ type: "reconciled", at: now() });
}

/**
 * One round of reads after a return, each with its own time limit. A read past it is no answer and
 * is aborted, so a hung read never stays out. Says whether the page now matches the hub; the
 * caller marks it reconciled or tries again.
 */
export async function reconcileReads(reads: readonly ((signal: AbortSignal) => Promise<unknown>)[], attempt: number): Promise<"reconciled" | "retry"> {
  const timed = reads.map((read) => new Promise<unknown>((resolve, reject) => {
    const limit = new AbortController();
    const timer = setTimeout(() => {
      const reason = new DOMException("No answer", "TimeoutError");
      reject(reason);
      limit.abort(reason);
    }, RECONCILE_READ_MS);
    read(limit.signal).then(resolve, reject).finally(() => clearTimeout(timer));
  }));
  return reconcileVerdict(await Promise.allSettled(timed), attempt);
}

/**
 * Wraps one call to the hub: an answer is heard, a connection failure starts a check, and a call
 * out longer than a few seconds starts one too (a paused Mac answers nothing and fails nothing).
 */
export async function trackHub<T extends Response>(request: Promise<T>): Promise<T> {
  // Its own timer, so an older call that hangs never hides a later freeze: if nothing at all was
  // heard since this call left, a few seconds later one health check decides.
  const left = now();
  const slow = setTimeout(() => {
    slowTimers.delete(slow);
    if (lastHeard <= left) void checkHub();
  }, REACH_SLOW_MS);
  slowTimers.add(slow);
  try {
    const res = await request;
    if (res.status >= 502 && res.status <= 504) void checkHub();
    else noteHubAnswer();
    return res;
  } catch (err) {
    noteHubFailure(err);
    throw err;
  } finally {
    clearTimeout(slow);
    slowTimers.delete(slow);
  }
}

/**
 * While a draft, a send or a run is in view, a silent hub is checked after a few seconds even when
 * no call is out (typing asks the hub nothing). Off otherwise, and slower on Low Power.
 */
export function setReachWatch(active: boolean): void {
  if (active === watching) return;
  watching = active;
  clearInterval(idleTimer);
  if (!active) return;
  idleTimer = setInterval(() => {
    const lowPower = Boolean((globalThis as unknown as ReachWindow).__lukaNativePower?.lowPower);
    // A call still out does not hold this back: a hung one would hide a later freeze.
    if (!visible() || state.kind !== "ok") return;
    if (now() - lastHeard >= (lowPower ? REACH_IDLE_LOW_POWER_MS : REACH_IDLE_MS)) void checkHub();
  }, 1_000);
}

/** The iPhone shell tells the page when its network goes and comes back, and when a wake check failed. */
export function installHubReach(win: Window = window): () => void {
  if (installed) return () => undefined;
  installed = true;
  const w = win as ReachWindow;
  const apply = (next: NativeReach | "lost" | undefined) => {
    if (next === "offline") dispatch({ type: "offline", at: now() });
    else if (next === "online") {
      dispatch({ type: "online", at: now() });
      if (state.kind !== "ok") void checkHub();
    } else if (next === "lost") void checkHub();
  };
  w.__lukaSetNativeReach = (next) => {
    if (next !== "lost") w.__lukaNativeReach = next;
    apply(next);
  };
  apply(w.__lukaNativeReach === "offline" ? "offline" : undefined);
  const onVisible = () => { if (visible() && state.kind === "lost") void checkHub(); };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    installed = false;
    delete w.__lukaSetNativeReach;
    document.removeEventListener("visibilitychange", onVisible);
  };
}

/** Tests only: back to a hub that answers. */
export function resetHubReachForTest(): void {
  state = HUB_REACH_OK;
  for (const timer of slowTimers) clearTimeout(timer);
  slowTimers.clear();
  probing = null;
  watching = false;
  lastHeard = Date.now();
  clearTimeout(retryTimer);
  clearInterval(idleTimer);
  listeners.clear();
}
