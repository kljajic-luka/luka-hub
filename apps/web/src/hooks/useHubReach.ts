import { useSyncExternalStore } from "react";
import { hubReach, subscribeHubReach } from "../shared/api/reach.ts";
import type { HubReach } from "../shared/api/hubReach.ts";

/** Whether the hub answers (F64). Changes only on a loss, a check while lost and a return. */
export function useHubReach(): HubReach {
  return useSyncExternalStore(subscribeHubReach, hubReach, hubReach);
}
