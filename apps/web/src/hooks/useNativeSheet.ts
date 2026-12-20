import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  growNativeSheet,
  hasNativeSheet,
  nativeSheetOpen,
  type SheetWindow,
  nativeSheetRoot,
  presentNativeSheet,
  type SheetDetent
} from "../utils/nativeSheet.ts";

/**
 * Shows a phone sheet natively in the iPhone app (ADR 0048 F5). Returns the element to portal
 * the sheet's content into, or null in a browser, the Mac app, an older iPhone app or on a
 * wide screen: the caller then draws its own web sheet, as before.
 */
export function useNativeSheet(open: boolean, onClose: () => void, opts: { id: string; detent?: SheetDetent; fixed?: boolean }): HTMLElement | null {
  const [root] = useState(() => nativeSheetRoot());
  const close = useRef(onClose);
  close.current = onClose;
  const detent = opts.detent ?? "medium";
  const opening = useRef(detent);
  opening.current = detent;
  const fixed = Boolean(opts.fixed);

  // Before paint, so the app starts presenting in the same frame the content is committed.
  // The height is read when it opens: a later change must not close and reopen the sheet.
  useLayoutEffect(() => {
    if (!root || !open) return;
    return presentNativeSheet({ id: opts.id, detent: opening.current, fixed, onClose: () => close.current() });
  }, [root, open, opts.id, fixed]);

  // Content that needs the full height grows the open sheet in place (ADR 0075 F40).
  useLayoutEffect(() => {
    if (root && open && detent === "large") growNativeSheet(opts.id);
  }, [root, open, opts.id, detent]);

  return root;
}

/** Opens the sheet's window at startup, so the first sheet has nothing to load. */
export function usePrewarmNativeSheet(): void {
  useEffect(() => {
    nativeSheetRoot();
  }, []);
}

/**
 * A completed native edge swipe is the same command as the web Back button.
 * Only the current, unobscured thread may consume it, once per presentation.
 * The shell never gets a thread id, a draft or an independent navigation stack.
 */
export function useNativeThreadBack(threadId: string | null, onBack: () => void): void {
  const back = useRef(onBack);
  back.current = onBack;
  useLayoutEffect(() => {
    if (!threadId || !hasNativeSheet()) return;
    const win = window as SheetWindow;
    const handler = win.webkit?.messageHandlers?.lukaApp;
    if (win.__lukaCalmRoot !== 1 || !handler) return;
    const revision = ++backRevision;
    win.__lukaCalmBack = (message) => {
      if (message?.revision !== revision || document.hidden || nativeSheetOpen() || document.querySelector('[role="dialog"],[role="menu"]'))
        return;
      delete win.__lukaCalmBack;
      back.current();
    };
    handler.postMessage({ cmd: "calmBack", enabled: true, revision });
    return () => {
      delete win.__lukaCalmBack;
      handler.postMessage({ cmd: "calmBack", enabled: false, revision });
    };
  }, [threadId]);
}

let backRevision = 0;
