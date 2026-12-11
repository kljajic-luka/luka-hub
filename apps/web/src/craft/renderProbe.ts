/**
 * Counts renders of each thread turn, only while a QA script has asked for it by setting
 * `window.__craftRenders = {}` (ADR 0048 C2: a finished turn must not re-render while the
 * next one streams). Costs one property read per render otherwise.
 */
export function noteTurnRender(id: string): void {
  if (typeof window === "undefined") return;
  const counts = (window as unknown as { __craftRenders?: Record<string, number> }).__craftRenders;
  if (counts) counts[id] = (counts[id] ?? 0) + 1;
}
