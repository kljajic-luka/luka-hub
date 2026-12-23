import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../motion/governor.ts";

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

/**
 * iPhone follow (ADR 0073 F01 B). While a reply is live, any touch or selection stops following
 * at once, even mid-glide, and only Jump to latest resumes it. Elsewhere, and on the Mac, the
 * earlier rules stand: an upward move detaches, and coming back within 28 px re-pins.
 */
export function touchStopsFollowing(touch: boolean, live: boolean, gliding: boolean) {
  return touch && (live || gliding);
}

export function mayRepin(touch: boolean, live: boolean) {
  return !(touch && live);
}

/** Critically damped, so a new target keeps the current velocity and nothing overshoots the end. */
const GLIDE_STIFFNESS = 320;

export function glideStep(position: number, velocity: number, target: number, dt: number) {
  const accel = GLIDE_STIFFNESS * (target - position) - 2 * Math.sqrt(GLIDE_STIFFNESS) * velocity;
  let v = velocity + accel * dt;
  let p = position + v * dt;
  if (p >= target || (Math.abs(target - p) < 0.5 && Math.abs(v) < 8)) {
    p = target;
    v = 0;
  }
  return { position: p, velocity: v, done: p === target };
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

/** The room under the last line that lets the thread stand at `wanted`, when its own end is higher. */
export function roomFor(wanted: number, ownEnd: number) {
  return Math.max(0, wanted - ownEnd);
}

/**
 * Where the thread stands so that a line keeps its height on the screen (ADR 0082 slice 06).
 * `wanted` is how far down that is, before the thread's own limits. Past its end the rest is blank
 * room below, and before its start blank room above.
 */
export function holdAt(wanted: number, viewport: number, content: number) {
  return { scrollTop: Math.max(0, wanted), above: Math.max(0, -wanted), room: wanted > 0 ? Math.max(0, wanted + viewport - content) : 0 };
}

/** What keeps its height while the thread gets narrower or wider, and where it was at first. */
type Held = { find: () => Element | null; top: number; pinned: boolean; at?: number };

type Placement = { thread: string; key: string; row?: HTMLElement; placed?: boolean };
/** `live`: a reply is streaming in this thread. `touch`: the native iPhone app, else `(hover: none)`. */
type Follow = { live?: boolean; touch?: boolean };

export function useThreadScrollLock(threadKey: string | null, messageCount: number, follow: Follow = {}) {
  const hasMessages = messageCount > 0;
  const followRef = useRef(follow);
  followRef.current = follow;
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
  const held = useRef<Held | null>(null);

  const dispatch = useCallback((event: Parameters<typeof nextScrollLock>[1], distance?: number) => {
    const next = nextScrollLock(lock.current, event, distance);
    if (lock.current === next) return;
    lock.current = next;
    setIsPinned(next === "PINNED");
  }, []);

  const jumpToLatest = useCallback((moveFocus = false) => {
    held.current = null;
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
    held.current = null;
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
    held.current = null;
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

  /**
   * The element keeps its height on the screen until the reader scrolls or `letGo` is called, also
   * when the thread around it gets another width. One out of sight is not held: then the thread
   * keeps its own line, as for every other change. One that is held already is not measured again:
   * in the middle of a drag it may stand a frame away from its place.
   */
  const holdInPlace = useCallback((find: Held["find"]) => {
    if (held.current?.find === find) return;
    const el = scrollRef.current;
    const box = find()?.getBoundingClientRect();
    if (!el || !box) return;
    const view = el.getBoundingClientRect();
    if (box.bottom <= view.top || box.top >= view.bottom) return;
    held.current = { find, top: box.top - view.top, pinned: held.current?.pinned ?? lock.current === "PINNED" };
  }, []);
  const letGo = useCallback(() => {
    if (!held.current) return;
    held.current = null;
    const el = scrollRef.current;
    anchor.current = el && contentRef.current && lock.current !== "PINNED" ? findScrollAnchor(el, contentRef.current) : null;
  }, []);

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
      if (held.current) return;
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
          const above = parseFloat(content.style.top) || 0;
          const target = el.scrollTop + delta - above;
          el.scrollTop = target;
          const remainder = el.scrollTop - target;
          // Blank room above, left by a held picture, may stay as long as it is needed.
          content.style.top = Math.abs(remainder) < 1 || (above >= 1 && remainder > 0) ? remainder + "px" : "";
          previousScrollTop = el.scrollTop;
        }
      }
      anchor.current = findScrollAnchor(el, content);
    };
    /** Blank room above goes as the reader scrolls down past it. Nothing on the screen moves. */
    const foldRoomAbove = () => {
      const above = parseFloat(content.style.top) || 0;
      const by = Math.min(above, el.scrollTop);
      if (above < 1 || by <= 0) return;
      el.scrollTop -= by;
      content.style.top = above > by ? above - by + "px" : "";
    };
    /** Puts the held element where it was. Null: it is not held, or it is gone from the thread. */
    const keepHeld = (space: number): { space: number; place: () => void } | null => {
      const h = held.current;
      const node = h?.find();
      if (!h || !node) {
        held.current = null;
        return null;
      }
      const view = topOf(el);
      const shifted = el.scrollTop - (parseFloat(content.style.top) || 0);
      const target = shifted + topOf(node) - view - h.top;
      const end = content.getBoundingClientRect().bottom - view + shifted;
      const at = holdAt(target, el.clientHeight, end);
      wanted = at.room ? target : 0;
      return {
        space: Math.max(space, at.room),
        place: () => {
          stopGlide();
          anchor.current = null;
          heldWords = null;
          el.scrollTop = at.scrollTop;
          h.at = el.scrollTop;
          previousScrollTop = el.scrollTop;
          const rest = el.scrollTop - target;
          content.style.top = rest ? rest + "px" : "";
          // At the end again, it follows the end again.
          if (end - target - el.clientHeight > BOTTOM_THRESHOLD) dispatch("upward-intent");
          else if (h.pinned) dispatch("jump");
        }
      };
    };
    const touchMode = () => Boolean(followRef.current.touch) || matchMedia("(hover: none)").matches;
    // The glide (ADR 0073 F01 B): pinned growth eases to the end instead of a one-frame jump. The
    // line at the top is held against growth above it (older turns, a header), as when detached.
    let glide = 0;
    let glidePosition = 0;
    let glideVelocity = 0;
    let glideAt = 0;
    let followAnchor: Anchor | null = null;
    // The files of a running reply stand in a row under its words (ADR 0082). When the run ends the
    // row gives way to something lower or higher, and the last words must not move with it.
    type Words = { node: Element; top: number } | null;
    let lastWords: Words = null;
    let heldWords: Words = null;
    let hadRow = false;
    let height = el.clientHeight;
    /** How far down the thread must be able to stand, so that the line being read stays. */
    let wanted = 0;
    const topOf = (node: Element) => node.getBoundingClientRect().top;
    const endOfRow = () => {
      const row = content.querySelector("[data-files-live]");
      // The line above the message box changes with the run. Only the keyboard takes this much.
      const covered = height - el.clientHeight > 100;
      height = el.clientHeight;
      if (row || followRef.current.live || (heldWords && covered)) {
        heldWords = null;
        wanted = 0;
      } else if (hadRow && lock.current === "PINNED") {
        heldWords = lastWords?.node.isConnected ? lastWords : null;
      } else if (hadRow && anchor.current?.node.isConnected) {
        wanted = previousScrollTop + offsetIn(anchor.current.node, content) - anchor.current.offset;
      }
      hadRow = Boolean(row);
      if (heldWords) wanted = el.scrollTop + topOf(heldWords.node) - heldWords.top;
      return row;
    };
    let viewport = el.clientHeight;
    const stopGlide = () => {
      cancelAnimationFrame(glide);
      glide = 0;
      glideVelocity = 0;
    };
    // `selectionchange` can arrive a frame late: the glide looks before every step.
    const selecting = () => {
      const selection = getSelection();
      return Boolean(selection && !selection.isCollapsed && selection.anchorNode && content.contains(selection.anchorNode));
    };
    const glideFrame = (now: number) => {
      if (lock.current !== "PINNED") return stopGlide();
      if (selecting()) return stopFollowing();
      glide = 0;
      const target = el.scrollHeight - el.clientHeight;
      if (Math.abs(el.scrollTop - glidePosition) > 2) glidePosition = el.scrollTop;
      const dt = Math.min(0.05, Math.max(0, now - glideAt) / 1000);
      glideAt = now;
      const step = glideStep(glidePosition, glideVelocity, target, dt);
      glidePosition = step.position;
      glideVelocity = step.velocity;
      el.scrollTop = glidePosition;
      previousScrollTop = el.scrollTop;
      if (lastWords) lastWords.top = topOf(lastWords.node);
      if (!step.done) glide = requestAnimationFrame(glideFrame);
    };
    const holdFollowLine = () => {
      const a = followAnchor;
      if (a?.node.isConnected && content.contains(a.node)) {
        const delta = offsetIn(a.node, content) - a.offset;
        if (delta) {
          el.scrollTop += delta;
          glidePosition += delta;
          previousScrollTop = el.scrollTop;
        }
      }
      followAnchor = findScrollAnchor(el, content);
    };
    const glides = () => touchMode() && !prefersReducedMotion();
    const followTail = (instant: boolean) => {
      const resized = el.clientHeight !== viewport;
      viewport = el.clientHeight;
      const gliding = glides();
      if (instant || resized || !gliding) {
        // The keyboard, a send and Reduce Motion move with the layout, in the same frame.
        stopGlide();
        pinElement(el);
        followAnchor = gliding ? findScrollAnchor(el, content) : null;
        return;
      }
      holdFollowLine();
      if (followRef.current.live && selecting()) return stopFollowing();
      if (el.scrollHeight - el.clientHeight - el.scrollTop < 0.5) return;
      if (!glide) {
        glidePosition = el.scrollTop;
        glideAt = performance.now();
        glide = requestAnimationFrame(glideFrame);
      }
    };
    const stopFollowing = () => {
      if (lock.current !== "PINNED" || !touchStopsFollowing(touchMode(), Boolean(followRef.current.live), glide !== 0)) return;
      stopGlide();
      followAnchor = null;
      setIntent("up");
    };
    const setIntent = (direction: ScrollIntent) => {
      held.current = null;
      heldWords = null;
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
      stopFollowing();
    };
    const onSelectionChange = () => {
      if (selecting()) stopFollowing();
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
      // The row is gone and the thread got shorter: the browser cut the place, not the reader.
      // What was read is still known, and `endOfRow` brings it back in this same frame.
      if (hadRow && !content.querySelector("[data-files-live]")) return;
      const top = el.scrollTop;
      // The reader went somewhere, or jumped to the end: the last words are no longer held.
      if (heldWords && Math.abs(top - wanted) > 1) heldWords = null;
      if (held.current?.at !== undefined && Math.abs(top - held.current.at) > 1) held.current = null;
      if (scrollbarPointer !== undefined && top < previousScrollTop) setIntent("up");
      if ((performance.now() < downwardIntentUntil.current || scrollbarPointer !== undefined) && top > previousScrollTop &&
          mayRepin(touchMode(), Boolean(followRef.current.live))) {
        downwardIntentUntil.current = performance.now() + 250;
        dispatch("toward-bottom", bottomDistance(el));
        if (lock.current === "PINNED") {
          downwardIntentUntil.current = 0;
          pinElement(el);
        }
      }
      if (!held.current) foldRoomAbove();
      previousScrollTop = el.scrollTop;
      if (lock.current !== "PINNED" && !anchorFrame) anchorFrame = requestAnimationFrame(settleAnchor);
    };

    // Runs after layout and before paint, so a correction is never seen.
    onHistoryMount.current = () => {
      const active = placement.current;
      let space = 0;
      // The send's own placement is instant; the reply that grows after it glides.
      let placing = false;
      if (active && active.thread === threadKey) {
        if (!active.row?.isConnected) {
          active.row = content.querySelector<HTMLElement>(`[data-prompt-key="${CSS.escape(active.key)}"]`) ?? undefined;
        }
        if (active.row) {
          placing = !active.placed;
          active.placed = true;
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
      const row = endOfRow();
      const reader = previousScrollTop;
      const keeps = keepHeld(space);
      if (keeps) space = keeps.space;
      else if (wanted) {
        const given = parseFloat(el.style.getPropertyValue("--reply-space")) || 0;
        space = Math.max(space, roomFor(wanted, el.scrollHeight - el.clientHeight - given));
      }
      const value = space ? space + "px" : "";
      if (el.style.getPropertyValue("--reply-space") !== value) el.style.setProperty("--reply-space", value);
      if (rollback.current && !rollback.current.pinned) {
        el.scrollTop = rollback.current.top;
        dispatch("upward-intent");
      }
      const undone = rollback.current !== null;
      rollback.current = null;
      if (keeps) {
        keeps.place();
        const last = row?.previousElementSibling?.lastElementChild;
        lastWords = last ? { node: last, top: topOf(last) } : null;
      } else if (lock.current === "PINNED") {
        content.style.top = "";
        if (heldWords && !placing && !undone) {
          stopGlide();
          el.scrollTop = wanted;
          previousScrollTop = el.scrollTop;
        } else followTail(placing || undone);
        const node = row?.previousElementSibling?.lastElementChild;
        lastWords = node ? { node, top: topOf(node) } : null;
      } else {
        // A thread that got shorter was cut at its end before this ran.
        if (wanted && el.scrollTop < reader) el.scrollTop = reader;
        stopGlide();
        followAnchor = null;
        settleAnchor();
      }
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
    document.addEventListener("selectionchange", onSelectionChange);
    settleAnchor();
    if (lock.current === "PINNED" && glides()) followAnchor = findScrollAnchor(el, content);
    return () => {
      cancelAnimationFrame(anchorFrame);
      stopGlide();
      document.removeEventListener("selectionchange", onSelectionChange);
      anchor.current = null;
      held.current = null;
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
    navigateToHistory, preserveAnchorDuringToggle, holdInPlace, letGo
  };
}
