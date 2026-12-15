import { useCallback, useMemo, useRef, useState } from "react";
import { postHomeAnswer, postHomeRetry } from "../utils/homeActionsApi.ts";
import type { HomeOffers } from "../shared/types/homeActions.ts";
import { HomeCommandRunner, offeredKeys, type HomeCommand, type HomeCommandState } from "../utils/homeCommands.ts";
import { POLL_RUNS_EVENT } from "../utils/runActivity.ts";

const signature = (offers: HomeOffers | null) =>
  JSON.stringify([
    (offers?.answers ?? []).map((o) => `${o.threadId}:${o.revision}`),
    (offers?.retries ?? []).map((o) => `${o.threadId}:${o.revision}`),
    (offers?.refused ?? []).map((o) => `${o.threadId}:${o.kind}:${o.reason}`)
  ]);

/**
 * Home's one-tap answers and retries on this device (Calm slice 10c), behind Calm UI. The hub's
 * offers come in with the activity poll (`noteOffers`); a command refused or lost asks that poll
 * for the current state at once. Off with Calm UI off: nothing is sent and nothing is kept.
 */
export function useHomeCommands(enabled: boolean): {
  offers: HomeOffers | null;
  commands: readonly HomeCommandState[];
  noteOffers: (offers: HomeOffers | null) => void;
  run: (command: HomeCommand) => HomeCommandState | null;
} {
  const [offers, setOffers] = useState<HomeOffers | null>(null);
  const [commands, setCommands] = useState<readonly HomeCommandState[]>([]);
  const sigRef = useRef("");
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const runner = useMemo(
    () =>
      new HomeCommandRunner(
        { answer: postHomeAnswer, retry: postHomeRetry },
        {
          changed: setCommands,
          refresh: () => window.dispatchEvent(new Event(POLL_RUNS_EVENT)),
          newId: () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)
        }
      ),
    []
  );
  const noteOffers = useCallback(
    (next: HomeOffers | null) => {
      if (!enabledRef.current) return;
      runner.reconcile(offeredKeys(next));
      const sig = signature(next);
      if (sig === sigRef.current) return;
      sigRef.current = sig;
      setOffers(next);
    },
    [runner]
  );
  const run = useCallback((command: HomeCommand) => (enabledRef.current ? runner.run(command) : null), [runner]);
  return { offers: enabled ? offers : null, commands: enabled ? commands : [], noteOffers, run };
}
