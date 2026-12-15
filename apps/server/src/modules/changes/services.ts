import os from "node:os";
import path from "node:path";
import type { AppServerDeps } from "../../appServerDeps.js";
import { ChangeHistory } from "../../changeHistory.js";
import { CheckoutWatches } from "../../checkoutWatch.js";
import type { HubDatabase } from "../../db.js";
import { EditingTurns } from "../../editingTurns.js";
import { LiveChanges } from "../../liveChanges.js";
import { Reviews } from "../../uncommitted.js";
import { WriterQueue } from "../../writers.js";

/** Who writes in which folder, and the history and live review of what changed (ADR 0058). */
export function createChangeServices(deps: AppServerDeps, db: HubDatabase, hubDir: string) {
  // Thread and turn history (ADR 0058, slice 3). Private captures live next to the database; a
  // hub without one (tests, a one-off) keeps them in the temp folder for this process only.
  const persistentChanges = Boolean(deps.hubDir || (deps.dbPath && deps.dbPath !== ":memory:"));
  const reviews = new Reviews(60_000, 256 * 1024 ** 2,
    persistentChanges ? path.join(hubDir, ".hub", "changes") : os.tmpdir(),
    deps.historyBudgetBytes ?? 512 * 1024 ** 2, ChangeHistory.pins(db.changeHistory));
  // Live review (ADR 0058, slice 4): one watch per visible folder, shared by every tab and device.
  const watches = new CheckoutWatches(deps.changesWatch);
  const historyListeners = new Set<(threadId: string) => void>();
  const history = new ChangeHistory({ store: db.changeHistory, reviews, onChange: (id) => { for (const fn of [...historyListeners]) fn(id); } });
  const live = new LiveChanges({ history, reviews, watches });
  const writers = new WriterQueue();
  const editing = new EditingTurns({ db, history, writers, onWriter: (cwd) => void watches.touch(cwd) });
  const historyRecoveryAbort = new AbortController();
  const historyRecovery = history
    .recover(historyRecoveryAbort.signal)
    .catch((err: unknown) => {
      if (historyRecoveryAbort.signal.aborted) return;
      console.warn(`[luka-ai-hub] change history recovery failed: ${String(err)}`);
    });
  const historySweepTimer = setInterval(() => void history.sweep(historyRecoveryAbort.signal).catch(() => undefined), 60 * 60_000);
  historySweepTimer.unref?.();
  const cancelHistoryRecovery = (): Promise<void> => {
    clearInterval(historySweepTimer);
    historyRecoveryAbort.abort();
    return historyRecovery;
  };
  db.onBeforeClose(() => {
    clearInterval(historySweepTimer);
    historyRecoveryAbort.abort();
  });
  const stopChanges = () => {
    clearInterval(historySweepTimer);
    historyRecoveryAbort.abort();
    watches.close();
  };
  return {
    reviews, watches, historyListeners, history, live, writers, editing, historyRecovery, cancelHistoryRecovery,
    stopChanges
  };
}
