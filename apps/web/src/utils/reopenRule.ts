/**
 * Where the iPhone app opens (ADR 0048 F5, Luka's rule): back in the last thread when he left
 * it under about ten minutes ago, otherwise on Home, where Needs you is first. A notification
 * or any other link to a thread always opens that thread. Browsers and the Mac app keep
 * opening the last thread.
 */
export const REOPEN_HOME_AFTER_MS = 10 * 60_000;
const LEFT_AT_KEY = "luka-hub:left-at";
/** A link that arrives this close to coming back decides where the app opens. */
const LINK_WINS_MS = 3000;

interface AppWindow {
  __lukaReopenAfterMs?: number;
  webkit?: { messageHandlers?: Record<string, unknown> };
}

/** The iPhone app, not a browser and not the Mac app. */
export function isIphoneApp(
  win: AppWindow | undefined = typeof window === "undefined" ? undefined : (window as unknown as AppWindow)
): boolean {
  const handlers = win?.webkit?.messageHandlers;
  return Boolean(handlers?.lukaApp) && !handlers?.lukaMac;
}

/** Ten minutes, or what a UI test asked for. */
export function reopenLimitMs(
  win: AppWindow | undefined = typeof window === "undefined" ? undefined : (window as unknown as AppWindow)
): number {
  const override = win?.__lukaReopenAfterMs;
  return typeof override === "number" && override > 0 ? override : REOPEN_HOME_AFTER_MS;
}

/**
 * Whether coming back now should land on Home.
 * @param leftAt when the app was last left (ms), null when unknown (Calm starts on Home, legacy resumes)
 * @param linkAt when a link to a thread last arrived (ms), if one did
 */
export function reopensOnHome(
  leftAt: number | null,
  now: number,
  limitMs: number = REOPEN_HOME_AFTER_MS,
  linkAt: number | null = null,
  calmPhone = false
): boolean {
  if (linkAt !== null && Math.abs(now - linkAt) <= LINK_WINS_MS) return false;
  if (leftAt === null || !Number.isFinite(leftAt)) return calmPhone;
  return calmPhone ? now - leftAt >= limitMs : now - leftAt > limitMs;
}

export function readLeftAt(storage: Pick<Storage, "getItem"> | undefined = safeStorage()): number | null {
  try {
    const raw = storage?.getItem(LEFT_AT_KEY);
    const at = raw ? Number(raw) : NaN;
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/** `at` null means the app is in front again: nothing to compare against. */
export function writeLeftAt(at: number | null, storage: Pick<Storage, "setItem" | "removeItem"> | undefined = safeStorage()): void {
  try {
    if (at === null) storage?.removeItem(LEFT_AT_KEY);
    else storage?.setItem(LEFT_AT_KEY, String(at));
  } catch {
    // Storage can be unavailable; the app then simply reopens the last thread.
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
