import { useCallback, useRef } from "react";

/**
 * Tells the title bar row how far it is from the window's sides (ADR 0048 F2), as
 * `--row-left` and `--row-right`, so CSS can keep its content clear of the Mac app's traffic
 * lights and native buttons. Measured, not derived from "is the sidebar open": while a panel
 * springs open or is dragged, the row is somewhere in between. Elsewhere it does nothing.
 */
export function useTitlebarRow(): (row: HTMLElement | null) => void {
  const observer = useRef<ResizeObserver | null>(null);
  return useCallback((row) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!row || document.documentElement.dataset.macChrome !== "true") return;
    const measure = () => {
      const r = row.getBoundingClientRect();
      row.style.setProperty("--row-left", `${r.left}px`);
      row.style.setProperty("--row-right", `${window.innerWidth - r.right}px`);
    };
    // Runs after layout and before paint, so the padding is never a frame late. The border box:
    // the padding this sets must not call it again.
    observer.current = new ResizeObserver(measure);
    observer.current.observe(row, { box: "border-box" });
    measure();
  }, []);
}
