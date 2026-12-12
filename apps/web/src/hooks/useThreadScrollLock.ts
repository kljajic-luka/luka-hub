import { useCallback, useLayoutEffect, useRef, useState } from "react";

type ScrollLock = "PINNED" | "DETACHED";
type ScrollIntent = "up" | "down" | "none";
const BOTTOM_THRESHOLD = 28;

export function nextScrollLock(
  current: ScrollLock,
  event: "upward-intent" | "toward-bottom" | "jump" | "resize",
  bottomDistance = Infinity
): ScrollLock {
  switch (event) {
    case "jump":
      return "PINNED";
    case "upward-intent":
      return "DETACHED";
    case "toward-bottom":
      return current === "DETACHED" && bottomDistance <= BOTTOM_THRESHOLD ? "PINNED" : current;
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

/**
 * Scroll anchoring of our own (ADR 0048 C3, report P11). WKWebView before Safari 27 has no
 * `overflow-anchor`, so the thread turns the native one off everywhere and keeps the line
 * at the top of the viewport still itself: the anchor is the small element under the top
 * edge, stored as its offset from the content's top (which scrolling doesn't change), and
 * any layout change that moves it is taken back out of `scrollTop` before the frame paints.
 */
type Anchor = { node: Element; offset: number };

function offsetIn(node: Element, content: HTMLElement) {
  return node.getBoundingClientRect().top - content.getBoundingClientRect().top;
}

export function findScrollAnchor(el: HTMLElement, content: HTMLElement): Anchor | null {
  const box = el.getBoundingClientRect();
  const column = content.getBoundingClientRect();
  const xs = [0.5, 0.3, 0.7].map((f) => column.left + column.width * f);
  let fallback: Element | null = null;
  for (const dy of [2, 16, 40, 80]) {
    for (const x of xs) {
      const node = document.elementFromPoint(x, box.top + dy);
      if (!node || node === content || !content.contains(node)) continue;
      if (node.getBoundingClientRect().height <= box.height / 2) return { node, offset: offsetIn(node, content) };
      fallback ??= node;
    }
  }
  return fallback ? { node: fallback, offset: offsetIn(fallback, content) } : null;
}

function nestedScrollerCanScroll(target: EventTarget | null, main: HTMLElement, direction: ScrollIntent) {
  for (let node = target instanceof Element ? target : null; node && node !== main; node = node.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(node).overflowY)) continue;
    if (direction === "up" ? node.scrollTop > 0 : bottomDistance(node as HTMLElement) > 1) return true;
  }
  return false;
}

export function restoredTop(saved: { top: number; offset?: number }, currentOffset?: number) {
  return saved.offset === undefined || currentOffset === undefined ? saved.top : saved.top + currentOffset - saved.offset;
}

// The last part of a tall prompt leaves room for at least the speaker and first lines.
// Measure only natural content. The flexible space is outside the observed subtree.
export function replySpace(viewport: number, promptHeight: number, fromPrompt: number) {
  const top = Math.min(16, viewport - Math.min(160, viewport / 3) - promptHeight);
  return Math.max(0, viewport - top - fromPrompt);
}

type Placement = { thread: string; key: string; row?: HTMLElement };

export function useThreadScrollLock(threadKey: string | null, messageCount: number) {
  const hasMessages = messageCount > 0;
  const placement = useRef<Placement | null>(null);
  const rollback = useRef<{ top: number; pinned: boolean } | null>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lock = useRef<ScrollLock>("PINNED");
  const [isPinned, setIsPinned] = useState(true);
  const savedPositions = useRef(new Map<string, { top: number; id?: string; offset?: number }>());
  const restoredThread = useRef<string | null>(null);
  const anchor = useRef<Anchor | null>(null);
  const onHistoryMount = useRef<() => void>(null);
  const downwardIntentUntil = useRef(0);

  const dispatch = useCallback((event: Parameters<typeof nextScrollLock>[1], distance?: number) => {
    const next = nextScrollLock(lock.current, event, distance);
    if (lock.current === next) return;
    lock.current = next;
    setIsPinned(next === "PINNED");
  }, []);

  const jumpToLatest = useCallback((moveFocus = false) => {
    anchor.current = null;
    downwardIntentUntil.current = 0;
    dispatch("jump");
    const el = scrollRef.current;
    if (!el) return;
    if (moveFocus) el.focus({ preventScroll: true });
    pinElement(el);
  }, [dispatch]);

  // Only an intentional send takes ownership. Enqueue, resume and history never call this.
  const placePrompt = useCallback((thread: string, key: string) => {
    const previous = placement.current;
    const start = { top: scrollRef.current?.scrollTop ?? 0, pinned: lock.current === "PINNED" };
    const next = { thread, key };
    placement.current = next;
    anchor.current = null;
    downwardIntentUntil.current = 0;
    dispatch("jump");
    return () => {
      if (placement.current !== next) return;
      placement.current = previous;
      if (lock.current === "PINNED") rollback.current = start;
    };
  }, [dispatch]);

  const saveScrollPosition = useCallback((key: string) => {
    const el = scrollRef.current;
    if (el && lock.current !== "PINNED") {
      const row = contentRef.current && findScrollAnchor(el, contentRef.current)?.node.closest<HTMLElement>("[data-message-id]");
      savedPositions.current.set(key, { top: el.scrollTop, id: row?.dataset.messageId,
        offset: row ? offsetIn(row, el) + el.scrollTop : undefined });
    }
    else savedPositions.current.delete(key);
  }, []);

  const forgetScrollPosition = useCallback((key: string) => {
    savedPositions.current.delete(key);
  }, []);

  // History navigation is a deliberate request to read a specific earlier turn.
  const navigateToHistory = useCallback((target: HTMLElement, block: ScrollLogicalPosition) => {
    anchor.current = null;
    downwardIntentUntil.current = 0;
    target.scrollIntoView({ block, behavior: "instant" });
    const el = scrollRef.current;
    if (el && bottomDistance(el) > BOTTOM_THRESHOLD) {
      dispatch("upward-intent");
      anchor.current = contentRef.current && findScrollAnchor(el, contentRef.current);
    }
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
      const row = savedTop.id && el.querySelector(`[data-message-id="${CSS.escape(savedTop.id)}"]`);
      el.scrollTop = restoredTop(savedTop, row ? offsetIn(row, el) + el.scrollTop : undefined);
      anchor.current = contentRef.current && findScrollAnchor(el, contentRef.current);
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
    let decision: { card: Element; height: number; width: number } | undefined;

    let anchorFrame = 0;
    // Takes any layout shift since the anchor was taken back out of scrollTop, then re-takes
    // the anchor. Offsets are from the content's top, so scrolling itself never counts.
    const settleAnchor = () => {
      anchorFrame = 0;
      if (lock.current === "PINNED") {
        anchor.current = null;
        return;
      }
      const a = anchor.current;
      if (a?.node.isConnected && content.contains(a.node)) {
        const delta = offsetIn(a.node, content) - a.offset;
        if (delta) {
          // scrollTop is quantized on some displays. Keep the fractional remainder
          // in layout so an expanding header cannot move the text by half a pixel.
          const target = el.scrollTop + delta - (parseFloat(content.style.top) || 0);
          el.scrollTop = target;
          const remainder = el.scrollTop - target;
          content.style.top = Math.abs(remainder) < 1 ? remainder + "px" : "";
          previousScrollTop = el.scrollTop;
        }
      }
      anchor.current = findScrollAnchor(el, content);
    };
    const setIntent = (direction: ScrollIntent) => {
      downwardIntentUntil.current = direction === "down" ? performance.now() + 250 : 0;
      if (direction === "up") {
        if (lock.current === "PINNED") anchor.current = findScrollAnchor(el, content);
        dispatch("upward-intent");
      }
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
      if (currentY === undefined || touchY === undefined || Math.abs(currentY - touchY) < 1) return;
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
      if (lock.current !== "PINNED" && !anchorFrame) anchorFrame = requestAnimationFrame(settleAnchor);
    };

    // Runs after layout and before paint, so a correction is never seen.
    onHistoryMount.current = () => {
      const active = placement.current;
      let space = 0;
      if (active && active.thread === threadKey) {
        if (!active.row?.isConnected) {
          active.row = content.querySelector<HTMLElement>(`[data-prompt-key="${CSS.escape(active.key)}"]`) ?? undefined;
        }
        if (active.row) {
          const prompt = active.row.getBoundingClientRect();
          space = replySpace(el.clientHeight, prompt.height, content.getBoundingClientRect().bottom - prompt.top);
        }
      }
      // Let a shorter question or review leave whitespace below the turn. Keep its
      // heading in place without stretching the card or measuring hidden options.
      const card = content.querySelector('[data-question-card=true][data-craft=question-card]');
      if (card) {
        const { height, width } = card.getBoundingClientRect();
        if (decision?.card !== card || decision.width !== width) decision = { card, height, width };
        decision.height = Math.max(height, Math.min(decision.height, el.clientHeight * 0.75));
        space = Math.max(space, decision.height - height);
      } else decision = undefined;
      const value = space ? space + "px" : "";
      if (el.style.getPropertyValue("--reply-space") !== value) el.style.setProperty("--reply-space", value);
      if (rollback.current && !rollback.current.pinned) {
        el.scrollTop = rollback.current.top;
        dispatch("upward-intent");
      }
      rollback.current = null;
      if (lock.current === "PINNED") {
        content.style.top = "";
        pinElement(el);
      } else settleAnchor();
    };
    const observer = new ResizeObserver(onHistoryMount.current);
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
    settleAnchor();
    return () => {
      cancelAnimationFrame(anchorFrame);
      anchor.current = null;
      onHistoryMount.current = null;
      if (placement.current?.thread === threadKey) placement.current = null;
      rollback.current = null;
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

  useLayoutEffect(() => {
    if (placement.current || rollback.current) onHistoryMount.current?.();
  }, [messageCount, threadKey]);

  // Folding a row is a layout change like any other: re-take the anchor first, and the
  // ResizeObserver above keeps the reader's line still while the row animates.
  const preserveAnchorDuringToggle = useCallback((_panel: HTMLElement | null, toggle: () => void) => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (el && content && lock.current !== "PINNED") anchor.current = findScrollAnchor(el, content);
    toggle();
  }, []);

  return {
    onHistoryMount,
    hasSavedPosition: !!threadKey && savedPositions.current.has(threadKey),
    scrollRef, contentRef, isPinned, jumpToLatest, placePrompt, saveScrollPosition, forgetScrollPosition,
    navigateToHistory, preserveAnchorDuringToggle
  };
}
