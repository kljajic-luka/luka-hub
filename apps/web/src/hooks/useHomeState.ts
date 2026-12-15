import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nextFreshness, type Freshness, type FreshnessEvent, type HomeProjection } from "../utils/homeState.ts";
import { homeState, type HomeInputs } from "../utils/homeSources.ts";

/**
 * The freshness of a polled source, moved only by its owner's answers (Calm slice 10a). Going
 * offline says so at once; coming back online or to the window is "stale" until the next answer.
 * `note` is stable, so the owner can call it from its poll without new effects.
 */
export function useSourceFreshness(enabled: boolean): { freshness: Freshness; note: (event: Exclude<FreshnessEvent, { type: "resume" }>) => void } {
  const [freshness, setFreshness] = useState<Freshness>("loading");
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const lastOkRef = useRef(0);
  const note = useCallback((event: Exclude<FreshnessEvent, { type: "resume" }>) => {
    if (!enabledRef.current) return;
    if (event.type === "ok") lastOkRef.current = Date.now();
    setFreshness((prev) => nextFreshness(prev, event));
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const offline = () => setFreshness((prev) => nextFreshness(prev, { type: "offline" }));
    const online = () => setFreshness((prev) => nextFreshness(prev, { type: "online" }));
    const visible = () => {
      if (document.hidden || !lastOkRef.current) return;
      const idleMs = Date.now() - lastOkRef.current;
      setFreshness((prev) => nextFreshness(prev, { type: "resume", idleMs }));
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [enabled]);
  return { freshness, note };
}

/**
 * Home's one state, behind Calm UI (ADR 0067). Null with the switch off: the old Home reads its
 * own lists as before, and nothing here is stored, so turning it off and on loses nothing.
 */
export function useHomeState(enabled: boolean, inputs: Omit<HomeInputs, "now">): HomeProjection | null {
  const previous = useRef<{ keys: readonly string[]; selectedKey: string | null } | null>(null);
  const projection = useMemo(
    () => (enabled ? homeState({ ...inputs, now: Date.now() }, previous.current) : null),
    // Each input is memoised by its owner, so identity tracks change.
    [
      enabled,
      inputs.threads,
      inputs.activity,
      inputs.unreadDone,
      inputs.drafts,
      inputs.worktrees,
      inputs.autoRuns,
      inputs.health,
      inputs.usage,
      inputs.brief,
      inputs.editing,
      inputs.commands
    ]
  );
  useEffect(() => {
    previous.current = projection ? { keys: projection.filters.all, selectedKey: projection.selectedKey } : null;
  }, [projection]);
  return projection;
}
