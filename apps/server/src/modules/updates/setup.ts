import type { AppServerDeps } from "../../appServerDeps.js";
import type { AutoRunService } from "../../autoRun/service.js";
import type { HubDatabase } from "../../db.js";
import type { RunManager } from "../../runs.js";
import { HubUpdater } from "../../selfUpdate.js";

/** One-tap update from main (ADR 0028). A restart must not cut off a chat turn or an auto-run. */
export function createUpdater(
  deps: AppServerDeps,
  { autoRun, runs, db, sweeps }: { autoRun: AutoRunService | undefined; runs: RunManager; db: HubDatabase; sweeps: () => string[] }
) {
  return deps.selfUpdate
    ? new HubUpdater({
        ...deps.selfUpdate,
        busy: () => {
          const out: string[] = [];
          const live = autoRun ? autoRun.state().runs.filter((r) => r.live).length : 0;
          const chats = runs.listActive().filter((r) => !(r.threadId && db.getThread(r.threadId)?.autoRunId)).length;
          if (live) out.push(`${live} auto-run${live === 1 ? " is" : "s are"} working. Update after ${live === 1 ? "it finishes" : "they finish"}, or stop ${live === 1 ? "it" : "them"} first.`);
          if (chats) out.push(`${chats} chat turn${chats === 1 ? " is" : "s are"} still running.`);
          out.push(...sweeps());
          return out;
        }
      })
    : undefined;
}
