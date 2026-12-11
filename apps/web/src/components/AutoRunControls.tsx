import { Bot, LoaderCircle, Square, X } from "lucide-react";
import { useReducer, useRef, type ReactNode } from "react";
import { stopAutoRun } from "../api.ts";
import type { AutoRunState, AutoRunView } from "../types.ts";
import { PHASES, actionReducer, elapsed, phaseIndex, pillSummary, statusWords, type PillTone } from "../utils/autoRunSupervisor.ts";

/**
 * The always-loaded half of the auto-run supervisor (ADR 0027): the header pill, the
 * bar above the composer in an auto-run thread, and the action helpers both share with
 * the sheet. The sheet itself (AutoRunSupervisor.tsx) is loaded lazily.
 */

const TONE_DOT: Record<PillTone, string> = {
  building: "bg-[var(--accent)]",
  attention: "bg-[var(--status-warn)]",
  calm: "bg-[var(--status-ok)]",
  stopped: "bg-[var(--status-err)]",
  idle: "bg-[var(--text-subtle)]"
};

export const STATUS_DOT = {
  ok: "bg-[var(--status-ok)]",
  warn: "bg-[var(--status-warn)]",
  err: "bg-[var(--status-err)]",
  idle: "bg-[var(--text-subtle)]",
  live: "bg-[var(--accent)]"
} as const;

export function AutoRunPill({ state, onOpen }: { state: AutoRunState | null; onOpen: () => void }) {
  const summary = pillSummary(state);
  if (!summary) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${summary.label}. Open the auto-run supervisor`}
      title={summary.label}
      className="auto-pill hit-44 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
    >
      {summary.tone === "idle" ? (
        <Bot className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden />
      ) : (
        <span className={`dot ${TONE_DOT[summary.tone]} ${summary.breathing ? "auto-breathe" : ""}`} aria-hidden />
      )}
      <span className="hidden whitespace-nowrap sm:inline">{summary.label}</span>
      {summary.short && <span className="tabular-nums sm:hidden">{summary.short}</span>}
    </button>
  );
}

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
    <div role="alert" className="mt-2 flex items-start gap-2 rounded-[10px] bg-[color-mix(in_srgb,var(--status-err)_9%,transparent)] px-3 py-2 text-[12.5px] text-[var(--text-secondary)]">
      <span className="min-w-0 flex-1 break-words">{actions.actions[failed]?.error ?? "That did not work."}</span>
      <button type="button" className="shrink-0 font-medium text-[var(--text-primary)] underline-offset-2 hover:underline" onClick={() => actions.retry(failed)}>
        Retry
      </button>
      <button type="button" aria-label="Dismiss" className="shrink-0 text-[var(--text-muted)]" onClick={() => actions.clear(failed)}>
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** The bar above the composer in an auto-run thread: where it is, and Stop. */
export function AutoRunThreadBar({ run, onOpenSupervisor, onState }: { run: AutoRunView; onOpenSupervisor: () => void; onState: (s: AutoRunState) => void }) {
  const actions = useActions(onState);
  const words = statusWords(run);
  const live = run.status === "running";
  const stopKey = `stop:${run.id}`;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
      <div className="flex items-center gap-2.5 rounded-[14px] bg-[var(--bg-card)] py-1.5 pl-3 pr-1.5">
        <span className={`dot ${live ? "auto-breathe bg-[var(--accent)]" : STATUS_DOT[words.tone]}`} aria-hidden />
        <button type="button" onClick={onOpenSupervisor} className="min-w-0 flex-1 truncate py-1.5 text-left text-[12.5px] text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)]">A{run.slot}</span>
          {" · "}
          {live ? `${PHASES[phaseIndex(run.phase)]?.label ?? "Getting ready"} · ${elapsed(run.startedAt)}` : words.label}
          {live && run.now?.text ? <span className="hidden sm:inline">{` · ${run.now.text}`}</span> : null}
        </button>
        {run.live && (
          <ActionButton
            actions={actions}
            k={stopKey}
            variant="danger"
            label={`Stop A${run.slot}`}
            disabled={!run.canStop}
            title={run.canStop ? `Stop A${run.slot}` : "Merging: Stop waits for the merge to finish"}
            onClick={() => actions.run(stopKey, () => stopAutoRun(run.id))}
          >
            <Square className="h-3 w-3 fill-current" aria-hidden />
            Stop
          </ActionButton>
        )}
      </div>
      <ActionError actions={actions} keys={[stopKey]} />
    </div>
  );
}
