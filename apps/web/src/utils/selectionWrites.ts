import type { AccountSnapshot } from "../types.ts";

type Selection = AccountSnapshot["selection"];

/** One FIFO per destination. A failed write rejects a waiting Send but never blocks a retry. */
export function selectionWrites() {
  const pending = new Map<string, Promise<Selection>>();
  return {
    async save(key: string, write: () => Promise<Selection>) {
      const previous = pending.get(key);
      const task = (async () => {
        await previous?.catch(() => undefined);
        return write();
      })();
      pending.set(key, task);
      try {
        return await task;
      } finally {
        if (pending.get(key) === task) pending.delete(key);
      }
    },
    async wait(key: string) {
      // A later pick may settle while Send waits.
      while (pending.has(key)) await pending.get(key);
    }
  };
}

export function newerSelection(local?: Selection, saved?: Selection) {
  return local && (local.revision ?? 0) > (saved?.revision ?? 0) ? local : saved;
}
