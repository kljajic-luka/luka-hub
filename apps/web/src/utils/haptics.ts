/**
 * Native haptics through the iPhone app's `lukaApp` bridge (ADR 0023).
 *
 * Inside the Luka Hub iPhone app the page sees `window.webkit.messageHandlers.lukaApp`;
 * `postMessage({ cmd: "haptic", kind })` plays a UIKit feedback generator, gated by the
 * app's own Haptics switch. In a browser or the Mac app there is no bridge and this is a
 * no-op: the page never falls back to `navigator.vibrate`.
 */

export type HapticKind = "light" | "medium" | "selection" | "success" | "warning" | "error";

interface MessageHandler {
  postMessage: (message: unknown) => Promise<unknown> | void;
}

type WebkitWindow = Window & { webkit?: { messageHandlers?: Record<string, MessageHandler | undefined> } };

function bridge(win: Window | undefined): MessageHandler | null {
  return (win as WebkitWindow | undefined)?.webkit?.messageHandlers?.lukaApp ?? null;
}

/** True when the page runs inside the iPhone app with the general app bridge. */
export function hasNativeApp(win: Window | undefined = typeof window === "undefined" ? undefined : window): boolean {
  return bridge(win) !== null;
}

/** Plays a haptic when the native bridge is present; silently does nothing otherwise. */
export function haptic(
  kind: HapticKind,
  win: Window | undefined = typeof window === "undefined" ? undefined : window
): void {
  const handler = bridge(win);
  if (!handler) return;
  try {
    const res = handler.postMessage({ cmd: "haptic", kind });
    if (res && typeof (res as Promise<unknown>).catch === "function") {
      (res as Promise<unknown>).catch(() => undefined);
    }
  } catch {
    // An old app build without the handler: haptics are a nicety, never an error.
  }
}
