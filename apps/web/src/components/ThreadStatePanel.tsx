import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchThreadState } from "../api.ts";
import type { ThreadStateView } from "../types.ts";
import { formatBatonSpeakerLabel } from "./BatonStrip.tsx";

export function hasThreadState(state: ThreadStateView | null | undefined): state is ThreadStateView {
  return Boolean(
    state && (state.goal || state.decisions.length || state.plan.length || state.openQuestions.length)
  );
}

/** The collapsed line: the goal if there is one, otherwise what has been recorded. */
export function formatThreadStateSummary(state: ThreadStateView): string {
  if (state.goal) return state.goal;
  const count = (n: number, noun: string) => (n ? `${n} ${noun}${n === 1 ? "" : "s"}` : null);
  return [
    count(state.decisions.length, "decision"),
    count(state.openQuestions.length, "open question"),
    count(state.plan.length, "plan step")
  ]
    .filter(Boolean)
    .join(" · ");
}

function Section({ title, items, ordered = false }: { title: string; items: string[]; ordered?: boolean }) {
  if (items.length === 0) return null;
  const List = ordered ? "ol" : "ul";
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-subtle)]">{title}</div>
      <List className={`mt-0.5 space-y-0.5 pl-4 ${ordered ? "list-decimal" : "list-disc"}`}>
        {items.map((item, index) => (
          <li key={`${index}-${item}`} className="break-words text-[var(--text-secondary)]">
            {item}
          </li>
        ))}
      </List>
    </div>
  );
}

export function ThreadStateDetails({ state }: { state: ThreadStateView }) {
  return (
    <div className="space-y-2 text-[12px] leading-snug">
      <Section title="Goal" items={state.goal ? [state.goal] : []} />
      <Section title="Decisions" items={state.decisions.map((d) => d.text)} />
      <Section title="Plan" items={state.plan} ordered />
      <Section title="Open questions" items={state.openQuestions.map((q) => q.text)} />
    </div>
  );
}

/**
 * Read-only view of the shared thread state (ADR 0041). `refreshKey` changes
 * whenever a turn may have ended, which is when ops get applied.
 */
export function ThreadStatePanel({ threadId, refreshKey }: { threadId: string; refreshKey: string }) {
  const [loaded, setLoaded] = useState<{ threadId: string; state: ThreadStateView | null } | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let stale = false;
    fetchThreadState(threadId)
      .then((state) => {
        if (!stale) setLoaded({ threadId, state });
      })
      .catch(() => undefined); // Keep what is shown; the next turn refetches.
    return () => {
      stale = true;
    };
  }, [threadId, refreshKey]);

  const state = loaded?.threadId === threadId ? loaded.state : null;
  if (!hasThreadState(state)) return null;

  return (
    <div className="mb-2 rounded-2xl bg-[var(--bg-surface)] px-3 hairline" data-testid="thread-state">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center gap-2 text-left text-[13px] sm:min-h-9"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" aria-hidden />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" aria-hidden />
        )}
        <span className="shrink-0 font-medium text-[var(--text-primary)]">Thread state</span>
        <span className="min-w-0 flex-1 truncate text-[var(--text-muted)]">{formatThreadStateSummary(state)}</span>
        <span className="shrink-0 text-[11px] text-[var(--text-subtle)]">
          {formatBatonSpeakerLabel(state.holder)}&rsquo;s turn · v{state.version}
        </span>
      </button>
      {open && (
        <div className="max-h-[35vh] overflow-y-auto border-t border-[var(--border-hairline)] py-2">
          <ThreadStateDetails state={state} />
        </div>
      )}
    </div>
  );
}
