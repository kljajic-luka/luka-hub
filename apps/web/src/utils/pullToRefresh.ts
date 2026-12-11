/**
 * Pull to refresh for the thread list on touch screens (ADR 0023). Only a pull that
 * starts with the list scrolled to the very top counts; the list follows the finger with
 * growing resistance and refreshes once the pull passes the threshold.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { hapticFor } from "./haptics.ts";

export const PULL_THRESHOLD = 64;
export const PULL_MAX = 96;

/** Finger distance to indicator offset: nearly 1:1 at first, easing off towards PULL_MAX. */
export function pullOffset(dy: number): number {
  if (dy <= 0) return 0;
  return PULL_MAX * (1 - Math.exp(-dy / (PULL_MAX * 1.2)));
}

/** Whether a released pull (finger distance) refreshes. */
export function pullTriggers(dy: number): boolean {
  return pullOffset(dy) >= PULL_THRESHOLD;
}

export interface PullState {
  /** Indicator offset in px (0 when idle). */
  offset: number;
  /** Past the threshold: releasing refreshes. */
  armed: boolean;
  refreshing: boolean;
  /** A finger is down and moving the indicator (no easing while it follows). */
  dragging: boolean;
}

const IDLE: PullState = { offset: 0, armed: false, refreshing: false, dragging: false };

/**
 * Attaches touch handlers to a scroll container. Mouse and pen are ignored, so the Mac
 * app and desktop browsers never see it.
 */
export function usePullToRefresh(
  ref: RefObject<HTMLElement | null>,
  onRefresh: (() => Promise<unknown>) | undefined
): PullState {
  const [state, setState] = useState<PullState>(IDLE);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  // Listeners depend on whether refresh is on, not on the callback's identity: the parent
  // re-renders often, and re-attaching mid-gesture would drop the finger's start point.
  const enabled = Boolean(onRefresh);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let startY: number | null = null;
    let dy = 0;
    let armed = false;
    let busy = false;

    const onStart = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || el.scrollTop > 0) return;
      startY = e.touches[0]?.clientY ?? null;
      dy = 0;
      armed = false;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null) return;
      dy = (e.touches[0]?.clientY ?? startY) - startY;
      if (dy <= 0 || el.scrollTop > 0) {
        if (dy < 0) startY = null;
        setState((s) => (s.offset === 0 ? s : IDLE));
        return;
      }
      if (e.cancelable) e.preventDefault();
      const nowArmed = pullTriggers(dy);
      if (nowArmed && !armed) hapticFor("sheet-detent");
      armed = nowArmed;
      setState({ offset: pullOffset(dy), armed, refreshing: false, dragging: true });
    };
    const onEnd = () => {
      if (startY === null) return;
      startY = null;
      if (!armed) {
        setState(IDLE);
        return;
      }
      busy = true;
      setState({ offset: PULL_THRESHOLD * 0.75, armed: false, refreshing: true, dragging: false });
      void Promise.resolve(refreshRef.current?.())
        .catch(() => undefined)
        .finally(() => {
          busy = false;
          setState(IDLE);
        });
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [ref, enabled]);

  return state;
}
