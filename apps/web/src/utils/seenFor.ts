import { useEffect, useRef, type RefObject } from "react";

/**
 * Calls `onSeen` once the element has been on screen (at least half visible, page visible)
 * for `ms` without a break (ADR 0048 A5: "Done–unreviewed" clears when the run footer has
 * been visible for at least a second). Leaving the screen restarts the clock.
 */
export function watchSeenFor(
  el: Element,
  ms: number,
  onSeen: () => void,
  env: {
    IntersectionObserver?: typeof IntersectionObserver;
    document?: Pick<Document, "visibilityState">;
    setTimeout?: (fn: () => void, ms: number) => number;
    clearTimeout?: (id: number) => void;
  } = {}
): () => void {
  const IO = env.IntersectionObserver ?? globalThis.IntersectionObserver;
  const doc = env.document ?? globalThis.document;
  const set = env.setTimeout ?? ((fn: () => void, wait: number) => window.setTimeout(fn, wait));
  const clear = env.clearTimeout ?? ((id: number) => window.clearTimeout(id));
  if (!IO) return () => undefined;
  let timer: number | null = null;
  let done = false;
  const stop = () => {
    if (timer !== null) clear(timer);
    timer = null;
  };
  const observer = new IO(
    (entries) => {
      const visible = entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.5);
      if (!visible || doc?.visibilityState === "hidden") {
        stop();
        return;
      }
      if (timer !== null || done) return;
      timer = set(() => {
        timer = null;
        if (doc?.visibilityState === "hidden") return;
        done = true;
        observer.disconnect();
        onSeen();
      }, ms);
    },
    { threshold: [0, 0.5, 1] }
  );
  observer.observe(el);
  return () => {
    stop();
    observer.disconnect();
  };
}

export function useSeenFor(ref: RefObject<Element | null>, ms: number, onSeen: (() => void) | undefined, key: unknown): void {
  const latest = useRef(onSeen);
  latest.current = onSeen;
  const enabled = Boolean(onSeen);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    return watchSeenFor(el, ms, () => latest.current?.());
  }, [ref, ms, enabled, key]);
}
