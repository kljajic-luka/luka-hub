import { useEffect, type Dispatch, type SetStateAction } from "react";

/**
 * Browse (ADR 0067, Calm 10b): a project opened from the palette or a link has its group opened
 * and brought into view in the sidebar. Nothing else changes: no thread opens, none is made.
 */
export function useRevealProject(
  reveal: { id: string; at: number } | null | undefined,
  autoOpen: ReadonlySet<string>,
  setChosenOpen: Dispatch<SetStateAction<Set<string> | null>>,
  find: (id: string) => Element | null | undefined
): void {
  useEffect(() => {
    if (!reveal) return;
    const { id } = reveal;
    setChosenOpen((prev) => {
      const base = prev ?? new Set(autoOpen);
      return base.has(id) ? base : new Set([...base, id]);
    });
    requestAnimationFrame(() => find(id)?.scrollIntoView({ block: "nearest" }));
    // Only a new request reveals; the open set and the finder are read as they are then.
  }, [reveal]);
}
