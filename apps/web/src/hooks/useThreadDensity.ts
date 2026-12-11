import { useCallback, useState } from "react";
import { DEFAULT_DENSITY, readDensity, writeDensity, type Density } from "../utils/turnAnatomy.ts";

/**
 * The open thread's density (ADR 0048 C1). Remembered per thread (Luka, 2026-12-11);
 * new threads start Normal. ⌃O cycles Summary → Normal → Verbose
 * (the `transcript-detail` command in `commands/appCommands.ts`).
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

  return { density, setDensity };
}
