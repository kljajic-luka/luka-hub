import { useSyncExternalStore } from "react";
import { ApiError, fetchCommandOutput, fetchCommandRuns, startCommandRun, stopCommandRun } from "../api.ts";
import type { CommandIssue, CommandRunRecord } from "../types.ts";

/**
 * The page's copy of the commands Luka ran from code blocks (ADR 0054), one per block. It
 * lives outside React, so output keeps arriving while its message is scrolled away.
 */

export interface BlockRun {
  run: CommandRunRecord;
  output: string;
  /** The hub restarted and no longer knows this run. */
  lost?: boolean;
}

const KEEP_CHARS = 512 * 1024;
const blocks = new Map<string, BlockRun>();
const listeners = new Set<() => void>();
const following = new Set<string>();
const hidden = new Set<string>();

const keyOf = (threadId: string, source: string) => `${threadId}\n${source}`;

function set(key: string, next: BlockRun | null): void {
  if (next) blocks.set(key, next);
  else blocks.delete(key);
  for (const l of listeners) l();
}

async function follow(key: string, id: string): Promise<void> {
  if (following.has(id)) return;
  following.add(id);
  let after = 0;
  let failures = 0;
  try {
    while (blocks.get(key)?.run.id === id) {
      try {
        const out = await fetchCommandOutput(id, after);
        failures = 0;
        const cur = blocks.get(key);
        if (cur?.run.id !== id) return;
        after = out.next;
        set(key, { run: out.run, output: (cur.output + out.text).slice(-KEEP_CHARS) });
        // The last text can arrive with the run still open, so ask until an ended run is drained.
        if (out.run.status !== "running") return;
      } catch (err) {
        const cur = blocks.get(key);
        if (!cur || cur.run.id !== id) return;
        if (err instanceof ApiError && err.status === 404) return set(key, { ...cur, lost: true });
        // The phone slept or the hub is restarting: keep trying, more slowly.
        failures += 1;
        await new Promise((r) => setTimeout(r, Math.min(10_000, 500 * 2 ** failures)));
      }
    }
  } finally {
    following.delete(id);
  }
}

const loaded = new Map<string, Promise<void>>();

/** Brings back a thread's runs after a reload or on another device. */
export function loadCommandRuns(threadId: string): Promise<void> {
  const pending = loaded.get(threadId);
  if (pending) return pending;
  const p = fetchCommandRuns(threadId)
    .then((runs) => {
      // A block shows its newest run only.
      for (const run of new Map(runs.map((r) => [r.source, r])).values()) {
        const key = keyOf(threadId, run.source);
        if (blocks.get(key)?.run.id === run.id || hidden.has(run.id)) continue;
        set(key, { run, output: "" });
        void follow(key, run.id);
      }
    })
    .catch(() => undefined)
    .finally(() => loaded.delete(threadId));
  loaded.set(threadId, p);
  return p;
}

/** Starts it, or returns what Luka has to look at first. */
export async function runBlock(threadId: string, source: string, command: string, confirmed = false): Promise<CommandIssue | null> {
  const res = await startCommandRun(threadId, { source, command, confirmed });
  if ("needs" in res) return res.needs;
  const key = keyOf(threadId, source);
  set(key, { run: res.run, output: "" });
  void follow(key, res.run.id);
  return null;
}

export async function stopBlock(run: CommandRunRecord): Promise<void> {
  await stopCommandRun(run.id);
}

export function hideBlock(threadId: string, source: string): void {
  const key = keyOf(threadId, source);
  const id = blocks.get(key)?.run.id;
  if (id) hidden.add(id);
  set(key, null);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useBlockRun(threadId: string | null, source: string): BlockRun | null {
  return useSyncExternalStore(subscribe, () => (threadId ? blocks.get(keyOf(threadId, source)) ?? null : null), () => null);
}
