import { useSyncExternalStore } from "react";
import { askBtw } from "../api.ts";
import type { BtwPreset, BtwRequest, BtwResponse } from "../types.ts";

/**
 * `/btw` exchanges per thread, kept outside React so the activity-panel mascot and the
 * roaming dock share one history, and an answer still lands after the popover closes.
 */

export interface BtwAsk {
  /** What the user sees as their question: a chip label or the typed text. */
  label: string;
  preset?: BtwPreset;
  question?: string;
  forceModel?: boolean;
  answerAgent?: string | null;
}

export interface BtwExchange {
  id: string;
  ask: BtwAsk;
  kind: "instant" | "model";
  status: "pending" | "done" | "failed";
  startedAt: number;
  response?: BtwResponse;
  /** Network failure or cancel (the server's own errors arrive in `response.error`). */
  failure?: string;
}

const MAX_EXCHANGES = 12;
const EMPTY: BtwExchange[] = [];
const histories = new Map<string, BtwExchange[]>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(key: string, fn: (list: BtwExchange[]) => BtwExchange[]): void {
  histories.set(key, fn(histories.get(key) ?? EMPTY).slice(-MAX_EXCHANGES));
  emit();
}

function patch(key: string, id: string, changes: Partial<BtwExchange>): void {
  update(key, (list) => list.map((ex) => (ex.id === id ? { ...ex, ...changes } : ex)));
}

export function btwHistoryKey(threadId?: string | null, runId?: string | null): string {
  return threadId || runId || "global";
}

export function useBtwHistory(key: string): BtwExchange[] {
  return useSyncExternalStore(
    subscribe,
    () => histories.get(key) ?? EMPTY,
    () => EMPTY
  );
}

/**
 * Which surface ("panel" under the run, "dock" floating) has the popover open per
 * thread. Kept here so it stays open when the run finishes and the panel remounts.
 */
const openSurface = new Map<string, string>();

export function useBtwOpen(key: string, surface: string): [boolean, (open: boolean) => void] {
  const current = useSyncExternalStore(
    subscribe,
    () => openSurface.get(key) ?? "",
    () => ""
  );
  const set = (open: boolean) => {
    if (open) openSurface.set(key, surface);
    else if (openSurface.get(key) === surface) openSurface.delete(key);
    emit();
  };
  return [current === surface, set];
}

export function hasPendingModelAsk(list: BtwExchange[]): boolean {
  return list.some((ex) => ex.kind === "model" && ex.status === "pending");
}

/**
 * Asks `/btw` and records the exchange. A repeated instant chip replaces its older
 * answer instead of stacking duplicates.
 */
export async function runBtwAsk(
  key: string,
  ask: BtwAsk,
  base: Omit<BtwRequest, "preset" | "question" | "forceModel" | "answerAgent">
): Promise<BtwExchange | undefined> {
  const kind: BtwExchange["kind"] = ask.preset && !ask.forceModel ? "instant" : "model";
  const id = `btw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const controller = new AbortController();
  controllers.set(id, controller);
  update(key, (list) => [
    ...(kind === "instant"
      ? list.filter((ex) => !(ex.kind === "instant" && ex.ask.preset === ask.preset && ex.status !== "pending"))
      : list),
    { id, ask, kind, status: "pending", startedAt: Date.now() }
  ]);
  try {
    const response = await askBtw(
      {
        ...base,
        ...(ask.preset ? { preset: ask.preset } : {}),
        ...(ask.question ? { question: ask.question } : {}),
        ...(ask.forceModel ? { forceModel: true } : {}),
        ...(ask.answerAgent ? { answerAgent: ask.answerAgent } : {})
      },
      controller.signal
    );
    patch(key, id, { status: response.error ? "failed" : "done", response });
  } catch (err) {
    const aborted = controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError");
    patch(key, id, {
      status: "failed",
      failure: aborted ? "Cancelled." : err instanceof Error ? err.message : "The hub didn't answer."
    });
  } finally {
    controllers.delete(id);
  }
  return (histories.get(key) ?? EMPTY).find((ex) => ex.id === id);
}

export function cancelBtwAsk(id: string): void {
  controllers.get(id)?.abort();
}

export function clearBtwHistory(key: string): void {
  for (const ex of histories.get(key) ?? EMPTY) {
    if (ex.status === "pending") controllers.get(ex.id)?.abort();
  }
  histories.delete(key);
  emit();
}

export function removeBtwExchange(key: string, id: string): void {
  controllers.get(id)?.abort();
  update(key, (list) => list.filter((ex) => ex.id !== id));
}
