import { useSyncExternalStore } from "react";
import { finishedLine, type FinishKind } from "../utils/finishedStamp.ts";

// One shared 30 s clock for every stamp on screen, paused while the tab is hidden.
const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | null = null;

function tick() {
  now = Date.now();
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    tick();
    timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") tick();
    }, 30_000);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", tick);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (timer) clearInterval(timer);
      timer = null;
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", tick);
    }
  };
}

const getNow = () => now;

/** "Finished 4 min ago · 14:32" under a finished agent reply; updates on its own. */
export function FinishedStamp({ atMs, kind }: { atMs: number; kind: FinishKind }) {
  const nowMs = useSyncExternalStore(subscribe, getNow, getNow);
  const iso = new Date(atMs).toISOString();
  return (
    <time
      dateTime={iso}
      title={new Date(atMs).toLocaleString(undefined, { dateStyle: "full", timeStyle: "medium" })}
      data-finished-stamp=""
      className="mt-2 block text-[11.5px] tabular-nums text-[var(--text-subtle)]"
    >
      {finishedLine(kind, atMs, Math.max(nowMs, atMs))}
    </time>
  );
}
