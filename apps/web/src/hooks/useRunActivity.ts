import { useEffect, useRef } from "react";
import type { ThreadStatusView } from "../api.ts";
import type { RunSnapshot } from "../types.ts";
import type { StatusQueues } from "../utils/needsYou.ts";
import { EMPTY_RUN_ACTIVITY, nextRunActivity, postRunActivity } from "../utils/runActivity.ts";

/** Keeps the iPhone's run Live Activity in step with the hub (ADR 0048 F6). */
export function useRunActivity({ ready, queues, runs, statuses, workspaces }: {
  ready: boolean;
  queues: StatusQueues;
  runs: readonly RunSnapshot[];
  statuses: ReadonlyMap<string, ThreadStatusView>;
  workspaces: readonly { id: string; name: string }[];
}): void {
  const memory = useRef(EMPTY_RUN_ACTIVITY);
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    memory.current = nextRunActivity(memory.current, {
      queues,
      runs,
      stateOf: (id) => statuses.get(id)?.status ?? "idle",
      projectName: (id) => workspaces.find((w) => w.id === id)?.name ?? "",
      now: Date.now()
    });
    const signature = JSON.stringify(memory.current.shown);
    if (signature === sent.current) return;
    sent.current = signature;
    postRunActivity(memory.current.shown);
  }, [ready, queues, runs, statuses, workspaces]);
}
