import { useEffect, useRef } from "react";
import { rubberBand, shouldDismissSheet } from "../utils/sheetDrag.ts";
import { springValue, type SpringValue } from "../motion/spring.ts";
import { hapticFor } from "../utils/haptics.ts";

/** Where the sheet is right now, even mid-animation (px below its resting place). */
function currentOffset(sheet: HTMLElement): number {
  const t = getComputedStyle(sheet).transform;
  if (!t || t === "none") return 0;
  try {
    return new DOMMatrixReadOnly(t).m42;
  } catch {
    return 0;
  }
}

/**
 * The grabber on phone bottom sheets, with swipe-down-to-close (ADR 0023, ADR 0048 E1).
 * Dragging moves the whole sheet (the nearest `role="dialog"`). The sheet can be caught while
 * it is still sliding in or springing back: it follows the finger from where it is, with no
 * jump. On release it springs from the finger's speed, back into place or off the screen
 * (principle P8). Closing goes through the dialog's own Escape handling, so every Radix sheet
 * gets it for free. Pass the responsive visibility (e.g. `sm:hidden`) in `className`.
 */
export function SheetGrabber({ className = "" }: { className?: string }) {
  const drag = useRef<{
    sheet: HTMLElement;
    startY: number;
    startOffset: number;
    lastY: number;
    lastT: number;
    velocity: number;
    dy: number;
    height: number;
    /** Past the distance that dismisses on release. */
    past: boolean;
  } | null>(null);
  const spring = useRef<{ sheet: HTMLElement; y: SpringValue } | null>(null);

  const springFor = (sheet: HTMLElement): SpringValue => {
    if (spring.current?.sheet === sheet) return spring.current.y;
    spring.current?.y.destroy();
    const y = springValue(0, (v) => {
      sheet.style.transform = v === 0 ? "" : `translate3d(0, ${v}px, 0)`;
    });
    spring.current = { sheet, y };
    return y;
  };
  useEffect(
    () => () => {
      spring.current?.y.destroy();
      spring.current = null;
    },
    []
  );

  const finishDrag = (cancelled = false) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const y = springFor(d.sheet);
    const height = d.sheet.getBoundingClientRect().height;
    const velocity = d.velocity * 1000; // px per second, downward positive
    if (!cancelled && shouldDismissSheet(d.dy, d.velocity, height)) {
      // `data-flick` swaps the CSS slide-out for a hold, so the spring carries the sheet out at
      // the finger's speed while the dialog closes (and its scrim fades) as usual.
      d.sheet.dataset.flick = "true";
      void y.to(height + 24, { velocity });
      const sheet = d.sheet;
      sheet.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })
      );
      // A dialog that refused to close (unsaved text) comes back instead of staying off screen.
      window.setTimeout(() => {
        if (!sheet.isConnected || sheet.dataset.state === "closed") return;
        delete sheet.dataset.flick;
        void y.to(0);
      }, 600);
    } else {
      void y.to(0, { velocity });
    }
  };

  return (
    <div
      className={`sheet-grab-zone shrink-0 ${className}`}
      aria-hidden
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        const sheet = (e.currentTarget as HTMLElement).closest<HTMLElement>('[role="dialog"]');
        if (!sheet || sheet.dataset.state === "closed") return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        // Catch it mid-flight: take its place on screen, then stop whatever was moving it.
        const y = springFor(sheet);
        y.grab();
        const offset = currentOffset(sheet);
        for (const a of sheet.getAnimations?.() ?? []) if ("animationName" in a) a.cancel();
        y.set(offset);
        drag.current = { sheet, startY: e.clientY, startOffset: offset, lastY: e.clientY, lastT: e.timeStamp, velocity: 0, dy: offset, height: sheet.getBoundingClientRect().height, past: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dt = Math.max(1, e.timeStamp - d.lastT);
        // Smooth the speed a little: one late pointer event must not decide the flick.
        d.velocity = 0.6 * ((e.clientY - d.lastY) / dt) + 0.4 * d.velocity;
        d.lastY = e.clientY;
        d.lastT = e.timeStamp;
        d.dy = d.startOffset + (e.clientY - d.startY);
        springFor(d.sheet).set(rubberBand(d.dy));
        // One tick each time the drag crosses the distance that will dismiss (report 4.8).
        const past = shouldDismissSheet(d.dy, 0, d.height);
        if (past !== d.past) {
          d.past = past;
          hapticFor("sheet-detent");
        }
      }}
      onLostPointerCapture={() => finishDrag()}
      onPointerUp={() => finishDrag()}
      onPointerCancel={() => finishDrag(true)}
    >
      <div className="sheet-grabber" />
    </div>
  );
}
