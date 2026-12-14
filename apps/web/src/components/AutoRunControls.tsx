import { LoaderCircle, RotateCcw, Square, Undo2, X } from "lucide-react";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { requeueFinding, revertAutoRun, stopAutoRun } from "../api.ts";
import type { AutoRunState, AutoRunView } from "../types.ts";
import { actionReducer, agentName, threadBarLine } from "../utils/autoRun.ts";

/**
 * What a job's own thread shows above the composer (ADR 0065): the model that really ran,
 * where the job is or how it ended, and Stop, Undo or Try again. The same action helpers
 * serve the card under the pill (AutoRunCard.tsx).
 */

// ---- Actions with pending, failed and retry ----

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

export type Actions = ReturnType<typeof useActions>;

export function ActionButton({
  actions,
  k,
  onClick,
  children,
  label,
  variant = "secondary",
  disabled = false,
  title
}: {
  actions: Actions;
  k: string;
  onClick: () => void;
  children: ReactNode;
  label: string;
  variant?: "secondary" | "primary" | "danger" | "ghost";
  disabled?: boolean;
  title?: string;
}) {
  const entry = actions.actions[k];
  const pending = entry?.status === "pending";
  const cls = variant === "primary" ? "btn-primary" : variant === "danger" ? "btn-danger" : variant === "ghost" ? "btn-ghost" : "";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || pending}
      aria-busy={pending}
      aria-label={label}
      title={title ?? label}
      className={`btn btn-sm hit-44 auto-tap ${cls}`}
    >
      {pending ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}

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

/**
 * The bar above the composer in a job's thread. Until the job page of slice 4 exists, this is
 * where Stop, Undo and Try again live. Undo asks once, in the same button.
 */
export function AutoRunThreadBar({ run, onOpenCard, onState }: { run: AutoRunView; onOpenCard: () => void; onState: (s: AutoRunState) => void }) {
  const actions = useActions(onState);
  const live = run.status === "running";
  const line = threadBarLine(run);
  const who = agentName(run);
  const stopKey = `stop:${run.id}`;
  const undoKey = `undo:${run.id}`;
  const againKey = `again:${run.id}`;
  const [confirmUndo, setConfirmUndo] = useState(false);
  useEffect(() => {
    if (!confirmUndo) return;
    const t = window.setTimeout(() => setConfirmUndo(false), 5000);
    return () => window.clearTimeout(t);
  }, [confirmUndo]);
  const needsYou = run.end?.group === "needs-you";
  const jobId = run.finding?.id;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 sm:px-6" data-auto-run-bar={run.id}>
      <div className="flex items-center gap-2.5 rounded-lg bg-surface-raised py-1.5 pl-3 pr-1.5">
        <span className={`dot ${live ? "auto-breathe bg-fg-2" : needsYou ? "bg-attention" : "bg-fg-3"}`} aria-hidden />
        <button type="button" onClick={onOpenCard} className="min-w-0 flex-1 truncate py-1.5 text-left text-meta text-fg-2" title="Open Auto-runs">
          <span className="font-semibold text-fg">{line.who}</span>
          {" · "}
          {line.text}
        </button>
        {run.live && (
          <ActionButton
            actions={actions}
            k={stopKey}
            variant="danger"
            label={`Stop ${who}`}
            disabled={!run.canStop}
            title={run.canStop ? `Stop ${who}` : "Merging: Stop waits for the merge to finish"}
            onClick={() => actions.run(stopKey, () => stopAutoRun(run.id))}
          >
            <Square className="h-3 w-3 fill-current" aria-hidden />
            Stop
          </ActionButton>
        )}
        {run.canRevert && (
          <ActionButton
            actions={actions}
            k={undoKey}
            variant={confirmUndo ? "danger" : "secondary"}
            label={confirmUndo ? "Undo it: opens a pull request that takes the change out" : "Undo this change"}
            onClick={() => {
              if (!confirmUndo) {
                setConfirmUndo(true);
                return;
              }
              setConfirmUndo(false);
              actions.run(undoKey, () => revertAutoRun(run.id));
            }}
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden />
            {confirmUndo ? "Undo it?" : "Undo"}
          </ActionButton>
        )}
        {!live && run.end?.action === "try-again" && jobId !== undefined && (
          <ActionButton actions={actions} k={againKey} label="Try again" onClick={() => actions.run(againKey, () => requeueFinding(jobId))}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            Try again
          </ActionButton>
        )}
      </div>
      <ActionError actions={actions} keys={[stopKey, undoKey, againKey]} />
    </div>
  );
}
