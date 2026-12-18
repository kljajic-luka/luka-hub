import { useRef } from "react";
import { clampSidebarWidth, SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN } from "../utils/sidebarRail.ts";

/**
 * The dock's right edge (ADR 0079 decision 8): drag to resize between 270 and 460 px, arrow keys
 * nudge 8 px, a double-click restores the default. Width is saved when the drag ends.
 */
export function SidebarResizeHandle({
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
      aria-label="Sidebar width"
      aria-valuemin={SIDEBAR_WIDTH_MIN}
      aria-valuemax={SIDEBAR_WIDTH_MAX}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-craft="sidebar-resize"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { startX: e.clientX, startW: width, last: width };
        document.documentElement.dataset.resizing = "sidebar";
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.last = clampSidebarWidth(d.startW + e.clientX - d.startX);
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
      onDoubleClick={() => onResizeEnd(SIDEBAR_WIDTH_DEFAULT)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onResizeEnd(clampSidebarWidth(width + (e.key === "ArrowRight" ? 8 : -8)));
      }}
      className="group absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize focus-visible:outline-none"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-hairline-strong group-focus-visible:w-[var(--focus-ring-width)] group-focus-visible:bg-accent-fg group-focus-visible:transition-none"
      />
    </div>
  );
}
