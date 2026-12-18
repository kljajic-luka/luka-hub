import { useSyncExternalStore } from "react";

// ADR 0066, ADR 0071. A wide window has one layout, Calm: the Mac legacy layout is gone (Calm
// slice 20b). The switch is left for the iPhone app and a narrow window, which read as Calm when
// nothing is stored (plan slice 21). There an explicit stored choice, on or off, always wins and is
// never overwritten, and the iPhone shell owns the preference when its Settings bridge is present.
type CalmWindow = Window & {
  __lukaNativeCalmUi?: boolean;
  __lukaNativeNav?: number;
  webkit?: { messageHandlers?: { lukaApp?: { postMessage(message: unknown): unknown } } };
};
const change = "luka:calmUi";
/** The same width test App uses for `narrow`: below this the layout is the narrow one. */
export const CALM_NARROW_QUERY = "(max-width: 899.98px)";
const NARROW_MAX = 900;
/** Set once the first wide window has cleared an old Mac rollback (slice 20b). */
const CALM_MIGRATED_KEY = "calmUiWide";
let fallback: boolean | undefined;

/** App's `narrow` the other way round: 900 px and wider, and not the iPhone app with its bar. */
function wideWindow(w: CalmWindow): boolean {
  // `hasNativeNav` in nativeNav.ts, inlined: importing it would close an import cycle through the motion governor.
  if (w.__lukaNativeNav === 1 && typeof w.webkit?.messageHandlers?.lukaApp?.postMessage === "function") return false;
  if (typeof w.matchMedia === "function") return !w.matchMedia(CALM_NARROW_QUERY).matches;
  return typeof w.innerWidth === "number" && w.innerWidth >= NARROW_MAX;
}

/** "1" and "0" are the only values this app ever wrote. Anything else counts as no choice. */
function stored(w: Window): boolean | undefined {
  const value = w.localStorage.getItem("calmUi");
  return value === "1" ? true : value === "0" ? false : undefined;
}

export function readCalmUi(): boolean {
  const w = window as CalmWindow;
  if (wideWindow(w)) return true;
  const native = w.__lukaNativeCalmUi;
  if (typeof native === "boolean") return native;
  if (fallback !== undefined) return fallback;
  try {
    return stored(w) ?? true;
  } catch {
    return true;
  }
}

/** Whether the switch changes anything here: only in a narrow window or the iPhone app. */
export function calmUiSwitchable(): boolean {
  return !wideWindow(window as CalmWindow);
}

/**
 * Once, on the first wide window after slice 20b: a stored "0" was a Mac rollback to a layout that
 * no longer exists, so it is cleared and the page is Calm. Only the `calmUi` key changes. Drafts,
 * the queue and the selection live under their own keys and in the page, so nothing else moves.
 * A narrow window's "0" chosen after this stays: the marker keeps the migration from running again.
 */
export function migrateCalmUi(): void {
  const w = window as CalmWindow;
  if (!wideWindow(w)) return;
  try {
    if (w.localStorage.getItem(CALM_MIGRATED_KEY) !== null) return;
    if (w.localStorage.getItem("calmUi") === "0") w.localStorage.removeItem("calmUi");
    w.localStorage.setItem(CALM_MIGRATED_KEY, "1");
  } catch {
    // No storage: nothing was stored to migrate.
  }
}

export function toggleCalmUi() {
  const w = window as CalmWindow;
  if (!calmUiSwitchable()) return;
  const enabled = !readCalmUi();
  if (typeof w.__lukaNativeCalmUi === "boolean") {
    w.__lukaNativeCalmUi = enabled;
    void w.webkit?.messageHandlers?.lukaApp?.postMessage({ cmd: "calmUi", enabled });
  } else {
    try {
      w.localStorage.setItem("calmUi", enabled ? "1" : "0");
      fallback = undefined;
    } catch {
      fallback = enabled;
    }
  }
  w.dispatchEvent(new Event(change));
}

function subscribe(update: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === "calmUi" || event.key === null) {
      fallback = undefined;
      update();
    }
  };
  // A narrow window follows its own setting and a wide one is Calm, so a resize across the line re-reads it.
  const width = typeof window.matchMedia === "function" ? window.matchMedia(CALM_NARROW_QUERY) : undefined;
  window.addEventListener(change, update);
  window.addEventListener("storage", storage);
  width?.addEventListener?.("change", update);
  return () => {
    window.removeEventListener(change, update);
    window.removeEventListener("storage", storage);
    width?.removeEventListener?.("change", update);
  };
}

export function useCalmUi() {
  return useSyncExternalStore(subscribe, readCalmUi, () => true);
}

/** Whether to offer the switch at all (Settings, ⌘K, the Mac View menu): not on a wide window. */
export function useCalmUiSwitchable() {
  return useSyncExternalStore(subscribe, calmUiSwitchable, () => true);
}
