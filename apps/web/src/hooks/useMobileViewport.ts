import { useEffect } from "react";

/**
 * Keeps `.studio-shell` sized to the visible iOS viewport while the software keyboard
 * is open (ADR 0039). Uses `visualViewport` on touch devices and clears the override
 * when the keyboard closes so normal `100dvh` behavior stays untouched.
 */
export function useMobileViewport(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    if (!vv) return;
    const isCoarse = window.matchMedia?.("(pointer: coarse)").matches === true;
    if (!isCoarse) return;

    const root = document.documentElement;
    const sync = () => {
      const keyboardOpen = vv.height < window.innerHeight - 80;
      if (keyboardOpen) {
        root.style.setProperty("--app-vvh", `${Math.round(vv.height)}px`);
      } else {
        root.style.removeProperty("--app-vvh");
      }
    };

    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
      root.style.removeProperty("--app-vvh");
    };
  }, []);
}
