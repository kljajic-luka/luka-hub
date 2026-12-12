import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { nativeSheetRoot, presentNativeSheet, type SheetDetent } from "../utils/nativeSheet.ts";

/**
 * Shows a phone sheet natively in the iPhone app (ADR 0048 F5). Returns the element to portal
 * the sheet's content into, or null in a browser, the Mac app, an older iPhone app or on a
 * wide screen: the caller then draws its own web sheet, as before.
 */
export function useNativeSheet(open: boolean, onClose: () => void, opts: { id: string; detent?: SheetDetent }): HTMLElement | null {
  const [root] = useState(() => nativeSheetRoot());
  const close = useRef(onClose);
  close.current = onClose;
  const detent = opts.detent ?? "medium";

  // Before paint, so the app starts presenting in the same frame the content is committed.
  useLayoutEffect(() => {
    if (!root || !open) return;
    return presentNativeSheet({ id: opts.id, detent, onClose: () => close.current() });
  }, [root, open, opts.id, detent]);

  return root;
}

/** Opens the sheet's window at startup, so the first sheet has nothing to load. */
export function usePrewarmNativeSheet(): void {
  useEffect(() => {
    nativeSheetRoot();
  }, []);
}
