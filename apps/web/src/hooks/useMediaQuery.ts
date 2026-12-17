import { useSyncExternalStore } from "react";
import { hasNativeNav } from "../utils/nativeNav.ts";

/** True while a CSS media query matches. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", changed);
      return () => list?.removeEventListener("change", changed);
    },
    () => window.matchMedia?.(query).matches ?? false,
    () => false
  );
}

/** The phone layout: a phone-wide window, or the iPhone app turned sideways (ADR 0075 F69). */
export function usePhoneLayout(): boolean {
  return useMediaQuery("(max-width: 767px)") || hasNativeNav();
}
