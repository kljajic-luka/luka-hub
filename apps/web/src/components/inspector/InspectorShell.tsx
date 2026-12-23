import { useRef, useState, type ReactNode } from "react";

import {
  INSPECTOR_WIDTH_DEFAULT,
  INSPECTOR_WIDTH_MAX,
  INSPECTOR_WIDTH_MIN,
  clampInspectorWidth,
  type InspectorLayout
} from "../../utils/inspectorPrefs.ts";
import { useSpringSize } from "../../motion/useSpringSize.ts";

/** The open file in the slot, with its own width (ADR 0082 slice 06). */
interface FileSlot {
  width: number;
  min: number;
  max: number;
  label: string;
  resizeLabel: string;
  clamp: (px: number) => number;
  onResize: (px: number) => void;
  /** Null: back to the width it has when nobody set one. */
  onResizeEnd: (px: number | null) => void;
  content: ReactNode;
}

/**
 * The one slot on the right of the Mac and wide windows (ADR 0048 D1, report 5.4). It holds the
 * inspector, 260–480 px wide, or the open file, never both. A 6 px leading drag handle sets the
 * width and a double-click resets it. It pushes the thread at ≥ 1100 px and overlays it below.
 * Opening, closing and a change between the two run the slide spring (`--dur-slide`,
 * `--bounce-slide`) after a click; from the keyboard it is instant. A second click mid-slide turns
 * it around without losing its speed. Every view of the inspector, Changes included, keeps one width.
 */
export function InspectorShell({
  open,
  covered,
  file,
  width,
  layout,
  animate,
  onResize,
  onResizeEnd,
  onSettled,
  children
}: {
  open: boolean;
  /** A file is open, here or over the thread. The inspector keeps what is typed in it, out of sight. */
  covered: boolean;
  file: FileSlot | null;
  width: number;
  layout: Exclude<InspectorLayout, "sheet">;
  animate: boolean;
  onResize: (px: number) => void;
  onResizeEnd: (px: number) => void;
  /** The slot has the width it was going to. */
  onSettled: () => void;
  children: ReactNode;
}) {
  // Keep the content mounted while an animated close runs, so it slides out instead of vanishing.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const shell = useRef<HTMLDivElement | null>(null);
  const holds = file ? "file" : open && !covered ? "inspector" : "nothing";
  const turn = useRef({ holds, animate, last: file });
  if (turn.current.holds !== holds) {
    turn.current = { holds, animate: animate || Boolean(file || turn.current.last), last: file ?? (holds === "nothing" ? turn.current.last : null) };
  } else if (file) turn.current.last = file;
  // The file that is sliding out. It goes when the slot is closed.
  const [, setGone] = useState(0);
  const shown = file ?? turn.current.last;
  const own = shown?.width ?? width;
  const openRef = useRef(open);
  openRef.current = open;
  useSpringSize(shell, holds === "nothing" ? 0 : own, holds, {
    animate: turn.current.animate,
    onSettled: () => {
      if (!openRef.current) setMounted(false);
      if (turn.current.holds === "nothing" && turn.current.last) {
        turn.current.last = null;
        setGone((n) => n + 1);
      }
      onSettled();
    }
  });

  return (
    <div
      ref={shell}
      data-craft="inspector-shell"
      data-layout={layout}
      data-animate={turn.current.animate ? "spring" : undefined}
      data-open={holds === "nothing" ? "false" : "true"}
      data-holds={holds}
      inert={holds === "nothing"}
      className={`inspector-shell hidden justify-end overflow-hidden lg:flex ${
        layout === "push"
          ? "relative shrink-0"
          : "fixed inset-y-0 right-0 z-30 shadow-[var(--shadow-elevated)]"
      }`}
    >
      {/* It fills the slot while a wide file gives it back to the inspector. */}
      <aside
        aria-label={shown?.label ?? "Inspector"}
        style={{ minWidth: own, width: "100%" }}
        className="safe-pt relative flex h-full shrink-0 flex-col bg-surface-sidebar hairline-l"
      >
        {mounted && (
          <div style={{ width }} className={shown ? "hidden" : "ml-auto flex min-h-0 flex-1 flex-col"}>
            {children}
          </div>
        )}
        {shown?.content}
        {/* In a window with room for one width only there is no edge to drag. */}
        {holds !== "nothing" && !(file && file.min >= file.max) && (
          <ResizeHandle
            key={holds}
            width={own}
            min={file?.min ?? INSPECTOR_WIDTH_MIN}
            max={file?.max ?? INSPECTOR_WIDTH_MAX}
            label={file?.resizeLabel ?? "Inspector width"}
            clamp={file?.clamp ?? clampInspectorWidth}
            onResize={file?.onResize ?? onResize}
            onResizeEnd={file?.onResizeEnd ?? ((px) => onResizeEnd(px ?? INSPECTOR_WIDTH_DEFAULT))}
          />
        )}
      </aside>
    </div>
  );
}

/** The leading edge: drag left to widen, arrow keys nudge 8 px, double-click resets. */
function ResizeHandle({
  width,
  min,
  max,
  label,
  clamp,
  onResize,
  onResizeEnd
}: Pick<FileSlot, "width" | "min" | "max" | "clamp" | "onResize" | "onResizeEnd"> & { label: string }) {
  const drag = useRef<{ startX: number; startW: number; last: number } | null>(null);
  return (
    <div
      role="separator"
      data-focus-indicator="line"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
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
        d.last = clamp(d.startW - (e.clientX - d.startX));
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
      onDoubleClick={() => onResizeEnd(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onResizeEnd(clamp(width + (e.key === "ArrowLeft" ? 8 : -8)));
      }}
      className="group absolute inset-y-0 left-0 z-30 w-1.5 cursor-col-resize focus-visible:outline-none"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-hairline-strong group-focus-visible:w-[var(--focus-ring-width)] group-focus-visible:bg-accent-fg group-focus-visible:transition-none"
      />
    </div>
  );
}
