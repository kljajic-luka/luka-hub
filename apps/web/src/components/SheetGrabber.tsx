import { useRef } from "react";
import { rubberBand, shouldDismissSheet } from "../utils/sheetDrag.ts";
import { reduceMotion } from "../utils/a11yFlags.ts";

/**
 * The grabber on phone bottom sheets, with swipe-down-to-close (ADR 0023). Dragging
 * moves the whole sheet (the nearest `role="dialog"`); a long drag or a flick closes it
 * through the dialog's own Escape handling, so every Radix sheet gets it for free.
 * Pass the responsive visibility (e.g. `sm:hidden`) in `className`.
 */
export function SheetGrabber({ className = "" }: { className?: string }) {
  const drag = useRef<{
    sheet: HTMLElement;
    startY: number;
    lastY: number;
    lastT: number;
    velocity: number;
    dy: number;
  } | null>(null);

  const settleBack = (sheet: HTMLElement) => {
    if (reduceMotion()) {
      sheet.style.transition = "";
      sheet.style.transform = "";
      return;
    }
    sheet.style.transition = "transform 250ms cubic-bezier(0.2, 0.8, 0.2, 1)";
    sheet.style.transform = "";
    window.setTimeout(() => {
      sheet.style.transition = "";
    }, 260);
  };

  const finishDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (shouldDismissSheet(d.dy, d.velocity, d.sheet.getBoundingClientRect().height)) {
      d.sheet.style.transition = "";
      d.sheet.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })
      );
    } else {
      settleBack(d.sheet);
    }
  };

  return (
    <div
      className={`sheet-grab-zone shrink-0 ${className}`}
      aria-hidden
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        const sheet = (e.currentTarget as HTMLElement).closest<HTMLElement>('[role="dialog"]');
        if (!sheet) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        sheet.style.transition = "none";
        drag.current = { sheet, startY: e.clientY, lastY: e.clientY, lastT: e.timeStamp, velocity: 0, dy: 0 };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dt = Math.max(1, e.timeStamp - d.lastT);
        d.velocity = (e.clientY - d.lastY) / dt;
        d.lastY = e.clientY;
        d.lastT = e.timeStamp;
        d.dy = e.clientY - d.startY;
        d.sheet.style.transform = `translate3d(0, ${rubberBand(d.dy)}px, 0)`;
      }}
      onLostPointerCapture={finishDrag}
      onPointerUp={finishDrag}
      onPointerCancel={() => {
        const d = drag.current;
        drag.current = null;
        if (d) settleBack(d.sheet);
      }}
    >
      <div className="sheet-grabber" />
    </div>
  );
}
