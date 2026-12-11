import { useCallback, useEffect, useState } from "react";
import { DEFAULT_DENSITY, nextDensity, readDensity, writeDensity, type Density } from "../utils/turnAnatomy.ts";

/** ⌃O, as in Claude Code desktop (report 5.3). Not ⌘O: that is Open in Mac apps. */
export function isDensityShortcut(e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">): boolean {
  return e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.code === "KeyO";
}

/**
 * The open thread's density (ADR 0048 C1). Remembered per thread (Luka, 2026-12-11);
 * new threads start Normal. ⌃O cycles Summary → Normal → Verbose while a thread is open.
 */
export function useThreadDensity(threadId: string | null) {
  const [state, setState] = useState(() => ({ threadId, density: readDensity(threadId) }));
  const density: Density = !threadId
    ? DEFAULT_DENSITY
    : state.threadId === threadId ? state.density : readDensity(threadId);

  const setDensity = useCallback((next: Density) => {
    if (!threadId) return;
    writeDensity(threadId, next);
    setState({ threadId, density: next });
  }, [threadId]);

  useEffect(() => {
    if (!threadId) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isDensityShortcut(e) || e.isComposing) return;
      e.preventDefault();
      setDensity(nextDensity(density));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [threadId, density, setDensity]);

  return { density, setDensity };
}
