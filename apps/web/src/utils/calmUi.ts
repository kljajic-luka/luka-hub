import { useSyncExternalStore } from "react";

// ADR 0066, ADR 0071. Calm UI is the default on a wide window outside the iPhone app. An explicit
// stored choice, on or off, always wins and is never overwritten. The iPhone shell owns this
// preference when its Settings bridge is present, so the phone and a narrow window stay legacy
// until slices 12b and 13 are merged.
type CalmWindow = Window & {
  __lukaNativeCalmUi?: boolean;
  webkit?: { messageHandlers?: { lukaApp?: { postMessage(message: unknown): unknown } } };
};
const change = "luka:calmUi";
/** The same width test App uses for `narrow`: below this the layout is the narrow one. */
export const CALM_NARROW_QUERY = "(max-width: 899.98px)";
const NARROW_MAX = 900;
let fallback: boolean | undefined;

function wideWindow(w: Window): boolean {
  if (typeof w.matchMedia === "function") return !w.matchMedia(CALM_NARROW_QUERY).matches;
  return typeof w.innerWidth === "number" && w.innerWidth >= NARROW_MAX;
}

/** What an absent setting means: on for a wide window, off in the iPhone app and a narrow window. */
function calmDefault(w: CalmWindow): boolean {
  if (w.webkit?.messageHandlers?.lukaApp) return false;
  return wideWindow(w);
}

/** "1" and "0" are the only values this app ever wrote. Anything else counts as no choice. */
function stored(w: Window): boolean | undefined {
  const value = w.localStorage.getItem("calmUi");
  return value === "1" ? true : value === "0" ? false : undefined;
}

export function readCalmUi(): boolean {
  const w = window as CalmWindow;
  const native = w.__lukaNativeCalmUi;
  if (typeof native === "boolean") return native;
  if (fallback !== undefined) return fallback;
  try {
    return stored(w) ?? calmDefault(w);
  } catch {
    return calmDefault(w);
  }
}

export function toggleCalmUi() {
  const w = window as CalmWindow;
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
  // The default follows the window width, so a resize across the line re-reads it.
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
  return useSyncExternalStore(subscribe, readCalmUi, () => false);
}
