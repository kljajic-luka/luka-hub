import { Check, LoaderCircle, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, pauseAutoRunAccount, setAutoRunCap, startAutoRuns } from "../api.ts";
import type { AutoRunState } from "../types.ts";
import { checklistRows, startLines, startPanelMode, startTitle, type ChecklistRow, type StartAction, type StartLine } from "../utils/autoRunStart.ts";
import { ActionButton, ActionError, type Actions } from "./AutoRunControls.tsx";

/**
 * A Start click in the supervisor (agents plan, slice a; ADR 0057). The checklist appears on
 * the click and ticks as the hub's state stream reports each check. When the click ends in a
 * run the panel gives way to the live run; when it does not, the reasons stay, each with at
 * most one action.
 */

type StartPayload = Parameters<typeof startAutoRuns>[0];

export interface StartControl {
  /** A click is on its way or the hub is still checking: the start buttons wait. */
  busy: boolean;
  /** The click happened and the hub's own checklist has not arrived yet. */
  clicked: { findingId?: number } | null;
  /** The hub could not be reached at all. */
  error: string | null;
  dismissedAt: string | null;
  begin: (payload?: StartPayload) => void;
  retry: () => void;
  dismiss: () => void;
}

export function useStart(state: AutoRunState | null, onState: (state: AutoRunState) => void): StartControl {
  const [click, setClick] = useState<{ prevAt: string | null; findingId?: number } | null>(null);
  const [failed, setFailed] = useState<{ message: string; payload: StartPayload } | null>(null);
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);

  const begin = (payload: StartPayload = {}) => {
    setFailed(null);
    setDismissedAt(null);
    setClick({ prevAt: state?.start?.at ?? null, ...(payload?.findingId !== undefined ? { findingId: payload.findingId } : {}) });
    startAutoRuns(payload)
      .then((res) => {
        if (res.state) onState(res.state);
      })
      .catch((err: unknown) => {
        // A check that failed comes back as a failed step in the hub's state; only a hub that
        // could not be reached leaves nothing to show but the error itself.
        const sent = err instanceof ApiError ? (err.body as { state?: AutoRunState } | undefined)?.state : undefined;
        if (sent) onState(sent);
        else setFailed({ message: err instanceof Error ? err.message : String(err), payload });
      })
      .finally(() => setClick(null));
  };

  const tookOver = Boolean(click && state?.start && state.start.at !== click.prevAt);
  return {
    busy: Boolean(click) || state?.start?.status === "checking",
    clicked: click && !tookOver ? { ...(click.findingId !== undefined ? { findingId: click.findingId } : {}) } : null,
    error: failed?.message ?? null,
    dismissedAt,
    begin,
    retry: () => failed && begin(failed.payload),
    dismiss: () => {
      setFailed(null);
      setDismissedAt(state?.start?.at ?? null);
    }
  };
}

function StepIcon({ status, slow }: { status: ChecklistRow["status"]; slow: boolean }) {
  if (status === "ok") return <Check className="h-3.5 w-3.5 text-success-fg" aria-hidden />;
  if (status === "failed") return <X className="h-3.5 w-3.5 text-danger-fg" aria-hidden />;
  // Under 300 ms a check shows no spinner.
  if (status === "active" && slow) return <LoaderCircle className="h-3.5 w-3.5 animate-spin text-accent-fg" aria-hidden />;
  return <span className={`dot ${status === "active" ? "bg-accent" : "bg-surface-selected"}`} aria-hidden />;
}

const STATUS_WORD: Record<ChecklistRow["status"], string> = { ok: "passed", failed: "failed", active: "checking", pending: "waiting" };

function Checklist({ rows }: { rows: ChecklistRow[] }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 300);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <ol className="mt-2 space-y-1.5" aria-label="Start checks">
      {rows.map((row) => (
        <li key={row.id} className="flex items-start gap-2 text-ui leading-snug" data-step={row.id} data-status={row.status}>
          <span className="mt-[3px] inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
            <StepIcon status={row.status} slow={slow} />
          </span>
          <span className={`shrink-0 ${row.status === "pending" ? "text-fg-3" : "text-fg"}`}>
            {row.label}
            <span className="sr-only">: {STATUS_WORD[row.status]}</span>
          </span>
          {row.detail && (
            <span className={`min-w-0 flex-1 text-meta leading-[1.45] ${row.status === "failed" ? "break-words font-medium text-danger-fg" : "truncate pt-px text-fg-3"}`} title={row.detail}>
              {row.detail}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function LineAction({ action, actions, onAddFinding, onOpenUsage }: { action: StartAction; actions: Actions; onAddFinding: () => void; onOpenUsage?: () => void }) {
  if (action.kind === "resume") {
    const k = `start-resume:${action.slot}`;
    return (
      <ActionButton actions={actions} k={k} label={action.label} onClick={() => actions.run(k, () => pauseAutoRunAccount(action.slot, { resume: true }))}>
        {action.label}
      </ActionButton>
    );
  }
  if (action.kind === "raise_cap") {
    return (
      <ActionButton actions={actions} k="start-cap" label={action.label} onClick={() => actions.run("start-cap", () => setAutoRunCap(action.cap))}>
        {action.label}
      </ActionButton>
    );
  }
  if (action.kind === "open_usage" && !onOpenUsage) return null;
  return (
    <button type="button" className="btn btn-sm hit-44 auto-tap" onClick={action.kind === "add_finding" ? onAddFinding : onOpenUsage}>
      {action.label}
    </button>
  );
}

function Reasons({ lines, actions, onAddFinding, onOpenUsage }: { lines: StartLine[]; actions: Actions; onAddFinding: () => void; onOpenUsage?: () => void }) {
  return (
    <ul className="mt-1.5 divide-y divide-hairline" aria-label="Why nothing started">
      {lines.map((line) => (
        <li key={line.key} className="flex items-center gap-3 py-2 first:pt-1 last:pb-0" data-reason={line.key}>
          <span className={`min-w-0 flex-1 break-words text-ui leading-snug ${line.tone === "error" ? "text-danger-fg" : "text-fg-2"}`}>{line.text}</span>
          {line.action && (
            <span className="shrink-0">
              <LineAction action={line.action} actions={actions} onAddFinding={onAddFinding} onOpenUsage={onOpenUsage} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function StartPanel({
  state,
  start,
  actions,
  now,
  onAddFinding,
  onOpenUsage
}: {
  state: AutoRunState;
  start: StartControl;
  actions: Actions;
  now: Date;
  onAddFinding: () => void;
  onOpenUsage?: () => void;
}) {
  const server = state.start ?? null;
  const lines = server && server.status === "done" ? startLines(server, state, now) : [];
  const mode = startPanelMode({ start: server, clicked: Boolean(start.clicked), lines: lines.length, dismissedAt: start.dismissedAt, now });
  if (start.error && !start.clicked) {
    return (
      <section aria-label="Start" role="alert" className="mb-3 rounded-xl bg-surface-raised p-3.5 shadow-[0_0_0_1px_var(--color-hairline)]">
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 break-words text-ui leading-snug text-danger-fg">The hub did not answer, so nothing started. {start.error}</span>
          <button type="button" className="btn btn-sm hit-44 auto-tap shrink-0" onClick={start.retry}>
            Retry
          </button>
        </div>
      </section>
    );
  }
  if (mode === "hidden") return null;
  const findingId = start.clicked ? start.clicked.findingId : server?.findingId;
  const keys = lines.flatMap((l) => (l.action?.kind === "resume" ? [`start-resume:${l.action.slot}`] : l.action?.kind === "raise_cap" ? ["start-cap"] : []));
  return (
    <section aria-label="Start" role="status" aria-live="polite" data-start={mode} className="mb-3 rounded-xl bg-surface-raised p-3.5 shadow-[0_0_0_1px_var(--color-hairline)]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-ui font-semibold text-fg">{startTitle(findingId, mode)}</h3>
        {mode === "reasons" && (
          <button type="button" className="btn-icon btn-icon-sm -mr-1.5 -mt-1" aria-label="Dismiss" onClick={start.dismiss}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {mode === "checking" ? (
        <Checklist rows={checklistRows(start.clicked ? null : server)} />
      ) : (
        <>
          <Reasons lines={lines} actions={actions} onAddFinding={onAddFinding} onOpenUsage={onOpenUsage} />
          <ActionError actions={actions} keys={keys} />
        </>
      )}
    </section>
  );
}
