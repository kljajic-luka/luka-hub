import { useSyncExternalStore } from "react";

// ADR 0066. Keep an explicit off for when new installs default to on.
// The iPhone shell owns this preference when its Settings bridge is present.
type CalmWindow = Window & {
  __lukaNativeCalmUi?: boolean;
  webkit?: { messageHandlers?: { lukaApp?: { postMessage(message: unknown): unknown } } };
};
const change = "luka:calmUi";
let fallback: boolean | undefined;

export function readCalmUi(): boolean {
  const native = (window as CalmWindow).__lukaNativeCalmUi;
  if (typeof native === "boolean") return native;
  try {
    return fallback ?? window.localStorage.getItem("calmUi") === "1";
  } catch {
    return fallback ?? false;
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
  window.addEventListener(change, update);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(change, update);
    window.removeEventListener("storage", storage);
  };
}

export function useCalmUi() {
  return useSyncExternalStore(subscribe, readCalmUi, () => false);
}
