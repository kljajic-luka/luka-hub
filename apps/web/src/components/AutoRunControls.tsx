import { X } from "lucide-react";
import { useReducer, useRef } from "react";
import type { AutoRunState } from "../types.ts";
import { actionReducer } from "../utils/autoRun.ts";

/** Buttons that can fail, for the card under the pill and the job page: pending, failed, retry (ADR 0065). */

type Run = (key: string, fn: () => Promise<{ state?: AutoRunState } | void>) => void;

export function useActions(onState: (s: AutoRunState) => void) {
  const [actions, dispatch] = useReducer(actionReducer, {});
  const retries = useRef(new Map<string, () => void>());
  const run: Run = (key, fn) => {
    const go = () => {
      dispatch({ type: "start", key });
      fn()
        .then((res) => {
          if (res && res.state) onState(res.state);
          dispatch({ type: "done", key });
          retries.current.delete(key);
        })
        .catch((err: unknown) => {
          dispatch({ type: "fail", key, error: err instanceof Error ? err.message : String(err) });
        });
    };
    retries.current.set(key, go);
    go();
  };
  const retry = (key: string) => retries.current.get(key)?.();
  const clear = (key: string) => dispatch({ type: "clear", key });
  return { actions, run, retry, clear };
}

type Actions = ReturnType<typeof useActions>;

export function ActionError({ actions, keys }: { actions: Actions; keys: string[] }) {
  const failed = keys.find((k) => actions.actions[k]?.status === "failed");
  if (!failed) return null;
  return (
    <div role="alert" className="mt-2 flex items-start gap-2 rounded-md bg-[color-mix(in_srgb,var(--color-danger)_9%,transparent)] px-3 py-2 text-meta text-fg-2">
      <span className="min-w-0 flex-1 break-words">{actions.actions[failed]?.error ?? "That did not work."}</span>
      <button type="button" className="shrink-0 font-medium text-fg underline-offset-2 hover:underline" onClick={() => actions.retry(failed)}>
        Retry
      </button>
      <button type="button" aria-label="Dismiss" className="shrink-0 text-fg-3" onClick={() => actions.clear(failed)}>
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
