import { useCallback, useLayoutEffect, useRef, useState } from "react";

type ScrollLock = "PINNED" | "DETACHED" | "REANCHORING";
type ScrollIntent = "up" | "down" | "none";
const BOTTOM_THRESHOLD = 28;

export function nextScrollLock(
  current: ScrollLock,
  event: "upward-intent" | "toward-bottom" | "jump" | "resize" | "anchor-start" | "anchor-end",
  bottomDistance = Infinity
): ScrollLock {
  switch (event) {
    case "jump":
      return "PINNED";
    case "upward-intent":
    case "anchor-end":
      return "DETACHED";
    case "toward-bottom":
      return current === "DETACHED" && bottomDistance <= BOTTOM_THRESHOLD ? "PINNED" : current;
    case "anchor-start":
      return current === "DETACHED" ? "REANCHORING" : current;
    case "resize":
      return current;
  }
}

function bottomDistance(el: HTMLElement) {
  return el.scrollHeight - el.clientHeight - el.scrollTop;
}

function pinElement(el: HTMLElement) {
  el.scrollTop = el.scrollHeight - el.clientHeight;
}

function nestedScrollerCanScroll(target: EventTarget | null, main: HTMLElement, direction: ScrollIntent) {
  for (let node = target instanceof Element ? target : null; node && node !== main; node = node.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(node).overflowY)) continue;
    if (direction === "up" ? node.scrollTop > 0 : bottomDistance(node as HTMLElement) > 1) return true;
  }
  return false;
}

export function useThreadScrollLock(threadKey: string | null, hasMessages: boolean) {
  const scrollRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lock = useRef<ScrollLock>("PINNED");
  const [isPinned, setIsPinned] = useState(true);
  const savedPositions = useRef(new Map<string, number>());
  const restoredThread = useRef<string | null>(null);
  const stopAnchor = useRef<(() => void) | null>(null);
  const downwardIntentUntil = useRef(0);

  const dispatch = useCallback((event: Parameters<typeof nextScrollLock>[1], distance?: number) => {
    const next = nextScrollLock(lock.current, event, distance);
    if (lock.current === next) return;
    lock.current = next;
    setIsPinned(next === "PINNED");
  }, []);

  const jumpToLatest = useCallback((moveFocus = false) => {
    stopAnchor.current?.();
    downwardIntentUntil.current = 0;
    dispatch("jump");
    const el = scrollRef.current;
    if (!el) return;
    if (moveFocus) el.focus({ preventScroll: true });
    pinElement(el);
  }, [dispatch]);

  const saveScrollPosition = useCallback((key: string) => {
    const el = scrollRef.current;
    if (el && lock.current !== "PINNED") savedPositions.current.set(key, el.scrollTop);
    else savedPositions.current.delete(key);
  }, []);

  const forgetScrollPosition = useCallback((key: string) => {
    savedPositions.current.delete(key);
  }, []);

  // History navigation is a deliberate request to read a specific earlier turn.
  const navigateToHistory = useCallback((target: HTMLElement, block: ScrollLogicalPosition) => {
    stopAnchor.current?.();
    downwardIntentUntil.current = 0;
    target.scrollIntoView({ block, behavior: "instant" });
    const el = scrollRef.current;
    if (el && bottomDistance(el) > BOTTOM_THRESHOLD) dispatch("upward-intent");
    else jumpToLatest();
  }, [dispatch, jumpToLatest]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!threadKey || !el || !hasMessages) {
      restoredThread.current = null;
      if (el) jumpToLatest();
      return;
    }
    if (restoredThread.current === threadKey) return;
    restoredThread.current = threadKey;
    const savedTop = savedPositions.current.get(threadKey);
    if (savedTop === undefined) jumpToLatest();
    else {
      downwardIntentUntil.current = 0;
      el.scrollTop = savedTop;
      dispatch("upward-intent");
    }
  }, [dispatch, hasMessages, jumpToLatest, threadKey]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || !threadKey) return;
    let touchY: number | undefined;
    let scrollbarPointer: number | undefined;
    let previousScrollTop = el.scrollTop;

    const setIntent = (direction: ScrollIntent) => {
      stopAnchor.current?.();
      downwardIntentUntil.current = direction === "down" ? performance.now() + 250 : 0;
      if (direction === "up") dispatch("upward-intent");
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.defaultPrevented || !event.deltaY) return;
      const direction = event.deltaY < 0 ? "up" : "down";
      if (!nestedScrollerCanScroll(event.target, el, direction)) setIntent(direction);
    };
    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches.length === 1 ? event.touches[0]?.clientY : undefined;
    };
    const onTouchMove = (event: TouchEvent) => {
      const currentY = event.touches.length === 1 ? event.touches[0]?.clientY : undefined;
      if (currentY === undefined || touchY === undefined || Math.abs(currentY - touchY) <= 6) return;
      const direction = currentY > touchY ? "up" : "down";
      touchY = currentY;
      if (!nestedScrollerCanScroll(event.target, el, direction)) setIntent(direction);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
          (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=tablist]"))) return;
      if (event.key === "End") {
        event.preventDefault();
        jumpToLatest();
      } else if (["PageUp", "ArrowUp", "Home"].includes(event.key)) {
        if (!nestedScrollerCanScroll(event.target, el, "up")) setIntent("up");
      } else if (["PageDown", "ArrowDown"].includes(event.key)) {
        if (!nestedScrollerCanScroll(event.target, el, "down")) setIntent("down");
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target !== el || event.pointerType !== "mouse" || event.button !== 0) return;
      const gutter = el.offsetWidth - el.clientWidth;
      if (gutter > 0 && event.clientX >= el.getBoundingClientRect().right - gutter) {
        scrollbarPointer = event.pointerId;
        previousScrollTop = el.scrollTop;
      }
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (event.pointerId === scrollbarPointer) scrollbarPointer = undefined;
    };
    const onScroll = () => {
      const top = el.scrollTop;
      if (scrollbarPointer !== undefined && top < previousScrollTop) setIntent("up");
      if ((performance.now() < downwardIntentUntil.current || scrollbarPointer !== undefined) && top > previousScrollTop) {
        downwardIntentUntil.current = performance.now() + 250;
        dispatch("toward-bottom", bottomDistance(el));
        if (lock.current === "PINNED") {
          downwardIntentUntil.current = 0;
          pinElement(el);
        }
      }
      previousScrollTop = top;
    };

    const observer = new ResizeObserver(() => {
      if (lock.current === "PINNED") pinElement(el);
    });
    observer.observe(el);
    observer.observe(content);
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      stopAnchor.current?.();
      observer.disconnect();
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      el.removeEventListener("scroll", onScroll);
    };
  }, [dispatch, jumpToLatest, threadKey]);

  const preserveAnchorDuringToggle = useCallback((panel: HTMLElement | null, toggle: () => void) => {
    const el = scrollRef.current;
    if (!el || !panel || lock.current === "PINNED" || CSS.supports("overflow-anchor", "auto") ||
        panel.getBoundingClientRect().bottom > el.getBoundingClientRect().top) {
      toggle();
      return;
    }

    stopAnchor.current?.();
    downwardIntentUntil.current = 0;
    dispatch("anchor-start");
    let height = panel.getBoundingClientRect().height;
    const compensate = () => {
      const nextHeight = panel.getBoundingClientRect().height;
      el.scrollTop += nextHeight - height;
      height = nextHeight;
    };
    const observer = new ResizeObserver(compensate);
    observer.observe(panel);
    const finish = () => {
      observer.disconnect();
      window.clearTimeout(timeout);
      stopAnchor.current = null;
      dispatch("anchor-end");
    };
    const timeout = window.setTimeout(finish, 320);
    stopAnchor.current = finish;
    toggle();
    compensate();
  }, [dispatch]);

  return {
    scrollRef, contentRef, isPinned, jumpToLatest, saveScrollPosition, forgetScrollPosition,
    navigateToHistory, preserveAnchorDuringToggle
  };
}
