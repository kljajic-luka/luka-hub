// Watches Luka leave and come back (ADR 0066 decision 6, slice 09) and keeps what ended meanwhile
// until it is told. Away is the page's one decision on it (motion/governor.ts): hidden or unfocused.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ThreadStatusView } from "../api.ts";
import { watchDecorationHold } from "../motion/governor.ts";
import { RETURN_DONE_MS, collectReturn, stillTrue, type AwayRecord, type ReturnItem, type ReturnOutcome, type ReturnResult } from "./returnResult.ts";

export const AWAY_KEY = "hub.return";
/** The hub may take a moment to answer after sleep. */
const ASK_AGAIN_MS = [0, 1000, 3000, 8000];

let memory: AwayRecord = { leftAt: null, seenUntil: 0 };
export function readAway(): AwayRecord {
  try {
    const raw = JSON.parse(window.localStorage.getItem(AWAY_KEY) ?? "null") as Partial<AwayRecord> | null;
    if (raw) memory = { leftAt: Number.isFinite(raw.leftAt) ? raw.leftAt! : null, seenUntil: Number.isFinite(raw.seenUntil) ? raw.seenUntil! : 0 };
  } catch {
    // No storage: this page's own memory still tells a return once.
  }
  return memory;
}
export function writeAway(next: AwayRecord): void {
  memory = next;
  try {
    window.localStorage.setItem(AWAY_KEY, JSON.stringify(next));
  } catch {
    // Kept in memory.
  }
}

export interface ReturnActivity {
  statuses: readonly ThreadStatusView[];
  running: ReadonlySet<string>;
}

/**
 * The watch itself, without React: tells `onReturn` once per time away that had a result.
 * The returned `note` records a run that ended on this page; only one that ended while away counts.
 */
export function watchReturn(ask: () => Promise<ReturnActivity>, onReturn: (result: ReturnResult) => void): { note: (threadId: string, outcome: ReturnOutcome) => void; stop: () => void } {
  let away: boolean | null = null;
  // A return the hub has not answered yet: leaving again keeps when he first left.
  let untold = false;
  let visit = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let noted: ReturnItem[] = [];

  const leave = () => {
    visit += 1;
    clearTimeout(timer);
    const record = readAway();
    if (!untold || record.leftAt === null) writeAway({ ...record, leftAt: Date.now() });
  };
  const arrive = () => {
    visit += 1;
    const mine = visit;
    if (readAway().leftAt === null) return;
    untold = true;
    const backAt = Date.now();
    const tryAsk = (n: number) => {
      timer = setTimeout(() => {
        ask().then(
          ({ statuses, running }) => {
            if (mine !== visit) return;
            untold = false;
            // Read again: another window may have told it meanwhile.
            const record = readAway();
            const items = collectReturn(record, statuses, noted, running);
            noted = [];
            writeAway({ leftAt: null, seenUntil: Math.max(record.seenUntil, Date.now(), ...items.map((i) => i.at)) });
            if (record.leftAt !== null && items.length) onReturn({ id: `return:${record.leftAt}`, awayMs: backAt - record.leftAt, items });
          },
          () => {
            if (mine === visit && n + 1 < ASK_AGAIN_MS.length) tryAsk(n + 1);
          }
        );
      }, ASK_AGAIN_MS[n]);
    };
    tryAsk(0);
  };

  const unwatch = watchDecorationHold((hold) => {
    const now = hold === "hidden" || hold === "unfocused";
    if (now === away) return;
    // A page that opens out of sight keeps the time he left, if an earlier page wrote it.
    if (away === null && now && readAway().leftAt !== null) untold = true;
    away = now;
    if (now) leave();
    else arrive();
  });
  const onPageHide = () => {
    if (!away) leave();
  };
  window.addEventListener("pagehide", onPageHide);
  return {
    note(threadId, outcome) {
      if (!away) return;
      noted = [...noted.filter((i) => i.threadId !== threadId), { threadId, outcome, at: Date.now() }];
    },
    stop() {
      visit += 1;
      clearTimeout(timer);
      unwatch();
      window.removeEventListener("pagehide", onPageHide);
      // Switched off: nothing that ends from here on is a return.
      writeAway({ ...readAway(), leftAt: null });
    }
  };
}

interface ReturnOptions {
  /** Calm UI on the Mac layout, where the status slot is. */
  enabled: boolean;
  /** The thread on screen, or null. */
  openThreadId: string | null;
  /** A run works in the thread on screen. */
  ownRunning: boolean;
  statuses: ReadonlyMap<string, ThreadStatusView>;
  /** When each thread's run began, ms. */
  running: ReadonlyMap<string, number>;
  ask: () => Promise<ReturnActivity>;
}

export function useReturnResult({ enabled, openThreadId, ownRunning, statuses, running, ask }: ReturnOptions): {
  result: ReturnResult | null;
  noteRunEnd: (threadId: string, outcome: ReturnOutcome) => void;
} {
  const [result, setResult] = useState<ReturnResult | null>(null);
  const askRef = useRef(ask);
  askRef.current = ask;
  const watchRef = useRef<ReturnType<typeof watchReturn> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const watch = watchReturn(
      () => askRef.current(),
      (next) =>
        setResult((prev) => {
          // A wait or a failure from the last return that still stands joins the new line.
          const kept = (prev?.items ?? []).filter((i) => i.outcome !== "done" && !next.items.some((n) => n.threadId === i.threadId)).map((i) => ({ ...i, told: true }));
          return { ...next, items: [...kept, ...next.items] };
        })
    );
    watchRef.current = watch;
    return () => {
      watchRef.current = null;
      watch.stop();
      setResult(null);
    };
  }, [enabled]);

  const keep = useCallback((test: (items: ReturnItem[]) => ReturnItem[]) => {
    setResult((prev) => {
      if (!prev) return prev;
      const items = test(prev.items);
      return items.length === prev.items.length ? prev : items.length ? { ...prev, items } : null;
    });
  }, []);

  const id = result?.id ?? null;
  useEffect(() => {
    if (!id) return;
    const timer = window.setTimeout(() => keep((items) => items.filter((i) => i.outcome !== "done")), RETURN_DONE_MS);
    return () => window.clearTimeout(timer);
  }, [id, keep]);

  // Answered, seen or at work again, here or on another device.
  useEffect(() => {
    if (id) keep((items) => stillTrue(items, statuses, running));
  }, [id, statuses, running, keep]);

  // Opening a thread is seeing its result; its own status says the rest.
  const openRef = useRef(openThreadId);
  useEffect(() => {
    const left = openRef.current;
    openRef.current = openThreadId;
    if (left !== openThreadId) keep((items) => items.filter((i) => i.threadId !== openThreadId && i.threadId !== left));
  }, [openThreadId, keep]);

  // Luka went on with new work here: a failure elsewhere stays in the sidebar, a wait stays here too.
  const ranRef = useRef(ownRunning);
  useEffect(() => {
    if (ownRunning && !ranRef.current) keep((items) => items.filter((i) => i.outcome !== "failed"));
    ranRef.current = ownRunning;
  }, [ownRunning, keep]);

  const noteRunEnd = useCallback((threadId: string, outcome: ReturnOutcome) => watchRef.current?.note(threadId, outcome), []);
  return { result, noteRunEnd };
}
