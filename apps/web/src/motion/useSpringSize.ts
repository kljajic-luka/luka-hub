import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { springValue, type SpringValue } from "./spring.ts";

/**
 * Springs an element's width when a panel opens or closes (ADR 0048 E1, report 4.6: sidebar
 * and inspector, 0.3 s, bounce 0). Only a change of `toggleKey` animates: a drag on the resize
 * handle or a window resize sets the width at once. A second click mid-flight turns the spring
 * around from where it is, at the speed it has. Keys and Reduce Motion are instant (the spring
 * itself checks).
 */
export function useSpringSize(
  ref: RefObject<HTMLElement | null>,
  width: number,
  toggleKey: unknown,
  opts: { animate?: boolean; onSettled?: () => void } = {}
): void {
  const spring = useRef<SpringValue | null>(null);
  const lastKey = useRef(toggleKey);
  const settled = useRef(opts.onSettled);
  settled.current = opts.onSettled;
  const animate = opts.animate ?? true;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!spring.current) {
      spring.current = springValue(width, (v) => {
        el.style.width = `${Math.max(0, v)}px`;
      });
      el.style.width = `${width}px`;
      return;
    }
    const toggled = lastKey.current !== toggleKey;
    lastKey.current = toggleKey;
    const resizing = Boolean(document.documentElement.dataset.resizing);
    void spring.current.to(width, { instant: !toggled || !animate || resizing }).then((arrived) => {
      if (arrived) settled.current?.();
    });
  }, [ref, width, toggleKey, animate]);

  useEffect(
    () => () => {
      spring.current?.destroy();
      spring.current = null;
    },
    []
  );
}
