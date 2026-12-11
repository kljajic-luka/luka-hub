import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { keyboardTriggered } from "./governor.ts";
import { reconcileList, settleList, staggerIndex, STAGGER_CAP, type ListEntry } from "./listMotion.ts";
import { durationToken } from "./tokens.ts";

/**
 * Renders a list whose rows grow in and collapse out (ADR 0048 E1, report 4.6). Nothing moves
 * on the first render, when a key press changed the list (principle P7), or when the whole
 * list was replaced. A leaving row stays for `--dur-list`, inert and hidden from assistive
 * technology. Under Reduce Motion the rows fade (styles.css).
 */
export function MotionList<T>({
  items,
  keyOf,
  children,
  itemClassName = "",
  resetKey
}: {
  /** When this changes the rows belong to something else (another thread): no motion. */
  resetKey?: string | null;
  items: T[];
  keyOf: (item: T) => string;
  children: (item: T, index: number) => ReactNode;
  itemClassName?: string;
}) {
  const mounted = useRef(false);
  const entriesRef = useRef<ListEntry<T>[] | null>(null);
  const [, bump] = useState(0);
  const resetRef = useRef(resetKey);
  const reset = resetRef.current !== resetKey;
  resetRef.current = resetKey;

  const prev = entriesRef.current;
  const sameKeys = prev !== null && prev.filter((e) => e.phase !== "out").map((e) => e.key).join("\n") === items.map(keyOf).join("\n");
  let entries: ListEntry<T>[];
  if (prev === null) {
    entries = items.map((item) => ({ key: keyOf(item), item, phase: "idle" as const, order: 0 }));
  } else if (sameKeys) {
    // Same rows: only their data may be newer. Leaving rows keep their last data.
    const fresh = new Map(items.map((item) => [keyOf(item), item]));
    entries = prev.map((e) => (e.phase === "out" ? e : { ...e, item: fresh.get(e.key) ?? e.item }));
  } else {
    entries = reconcileList(prev, items, keyOf, mounted.current && !reset && !keyboardTriggered());
  }
  entriesRef.current = entries;

  const moving = entries.some((e) => e.phase !== "idle");
  useEffect(() => {
    mounted.current = true;
  }, []);
  useEffect(() => {
    if (!moving) return;
    const ms = (durationToken("--dur-list", 220) + durationToken("--stagger-list", 40) * (STAGGER_CAP - 1)) * 1000;
    const t = window.setTimeout(() => {
      if (entriesRef.current) entriesRef.current = settleList(entriesRef.current);
      bump((n) => n + 1);
    }, ms + 30);
    return () => window.clearTimeout(t);
  });

  let index = -1;
  return (
    <>
      {entries.map((e) => {
        if (e.phase !== "out") index += 1;
        return (
          <div
            key={e.phase === "out" ? `${e.key}:out` : e.key}
            className={`list-item ${e.phase === "in" ? "anim-list-in" : e.phase === "out" ? "anim-list-out" : ""} ${itemClassName}`}
            style={e.phase === "in" ? ({ "--list-i": staggerIndex(e.order) } as CSSProperties) : undefined}
            {...(e.phase === "out" ? { inert: true, "aria-hidden": true } : {})}
          >
            <div className="list-item-body">{children(e.item, Math.max(0, index))}</div>
          </div>
        );
      })}
    </>
  );
}
