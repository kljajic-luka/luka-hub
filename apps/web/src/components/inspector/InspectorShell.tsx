import { useEffect, useRef, useState, type ReactNode } from "react";

function useWindowWidth(): number {
  const [w, setW] = useState(() => (typeof window === "undefined" ? 1440 : window.innerWidth));
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}
import {
  INSPECTOR_WIDTH_DEFAULT,
  INSPECTOR_WIDTH_MAX,
  INSPECTOR_WIDTH_MIN,
  clampInspectorWidth,
  type InspectorLayout
} from "../../utils/inspectorPrefs.ts";

/**
 * The inspector's frame on the Mac and wide windows (ADR 0048 D1, report 5.4): a right-edge
 * panel 260–480 px wide with a 6 px leading drag handle (double-click resets to 340). It pushes
 * the thread at ≥ 1100 px and overlays it below. Opening and closing animate with the 0.3 s
 * spring only when `animate` is set (the toolbar button); from the keyboard it is instant.
 */
export function InspectorShell({
  open,
  width,
  layout,
  animate,
  wide = false,
  onResize,
  onResizeEnd,
  children
}: {
  open: boolean;
  width: number;
  layout: Exclude<InspectorLayout, "sheet">;
  animate: boolean;
  /**
   * The Changes drill-in (report 5.4): at least half the window when the inspector pushes, and
   * the whole window (in place of the thread) below 1100 px.
   */
  wide?: boolean;
  onResize: (px: number) => void;
  onResizeEnd: (px: number) => void;
  children: ReactNode;
}) {
  const windowWidth = useWindowWidth();
  const shownWidth = !wide ? width : layout === "push" ? Math.max(width, Math.round(windowWidth / 2)) : windowWidth;

  // Keep the content mounted while an animated close runs, so it slides out instead of vanishing.
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!animate) {
      setMounted(false);
      return;
    }
    // Reduce Motion has no width transition, so no transitionend: unmount after the spring anyway.
    const t = window.setTimeout(() => setMounted(false), 400);
    return () => window.clearTimeout(t);
  }, [open, animate]);

  return (
    <div
      data-craft="inspector-shell"
      data-layout={layout}
      data-animate={animate ? "spring" : undefined}
      data-open={open ? "true" : "false"}
      inert={!open}
      data-wide={wide ? "true" : undefined}
      style={{ width: open ? shownWidth : 0 }}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && !open) setMounted(false);
      }}
      className={`inspector-shell hidden justify-end overflow-hidden lg:flex ${
        layout === "push"
          ? "relative shrink-0"
          : "fixed inset-y-0 right-0 z-30 shadow-[var(--shadow-elevated)]"
      }`}
    >
      <aside
        aria-label="Inspector"
        style={{ width: shownWidth }}
        className="safe-pt relative flex h-full shrink-0 flex-col bg-surface-sidebar hairline-l"
      >
        {mounted && children}
        {open && !wide && <InspectorResizeHandle width={width} onResize={onResize} onResizeEnd={onResizeEnd} />}
      </aside>
    </div>
  );
}

/** The leading edge: drag left to widen, arrow keys nudge 8 px, double-click resets. */
function InspectorResizeHandle({
  width,
  onResize,
  onResizeEnd
}: {
  width: number;
  onResize: (px: number) => void;
  onResizeEnd: (px: number) => void;
}) {
  const drag = useRef<{ startX: number; startW: number; last: number } | null>(null);
  return (
    <div
      role="separator"
      data-focus-indicator="line"
      aria-orientation="vertical"
      aria-label="Inspector width"
      aria-valuemin={INSPECTOR_WIDTH_MIN}
      aria-valuemax={INSPECTOR_WIDTH_MAX}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-craft="inspector-resize"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { startX: e.clientX, startW: width, last: width };
        document.documentElement.dataset.resizing = "inspector";
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.last = clampInspectorWidth(d.startW - (e.clientX - d.startX));
        onResize(d.last);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        delete document.documentElement.dataset.resizing;
        onResizeEnd(d.last);
      }}
      onDoubleClick={() => onResizeEnd(INSPECTOR_WIDTH_DEFAULT)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onResizeEnd(clampInspectorWidth(width + (e.key === "ArrowLeft" ? 8 : -8)));
      }}
      className="group absolute inset-y-0 left-0 z-30 w-1.5 cursor-col-resize focus-visible:outline-none"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-hairline-strong group-focus-visible:w-[var(--focus-ring-width)] group-focus-visible:bg-accent-fg"
      />
    </div>
  );
}
