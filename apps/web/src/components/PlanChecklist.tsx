import { Check, ChevronDown, ChevronRight, Circle, Loader2 } from "lucide-react";
import { useState } from "react";
import type { PlanTodoItem } from "../types.ts";
import { summarizePlanTodos } from "../utils/planChecklist.ts";

interface PlanChecklistProps {
  todos?: PlanTodoItem[];
  defaultOpen?: boolean;
}

export function PlanChecklist({ todos, defaultOpen = false }: PlanChecklistProps) {
  const [open, setOpen] = useState(defaultOpen);
  if (!todos || todos.length === 0) return null;

  const summary = summarizePlanTodos(todos);

  return (
    <div className="rounded-xl bg-[var(--bg-surface)] px-3 py-2 hairline">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left text-[12px]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-semibold tabular-nums text-[var(--text-primary)]">
            {summary.label}
          </span>
          <span className="min-w-0 truncate text-[var(--text-muted)]">
            {summary.inProgress ? summary.inProgress.activeForm || summary.inProgress.content : "Plan checklist"}
          </span>
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
        )}
      </button>

      {open && (
        <ul className="mt-2 space-y-1 border-t border-[var(--border-hairline)] pt-2">
          {todos.map((item, idx) => (
            <li key={`${idx}-${item.content}`} className="flex items-start gap-2 text-[12px] leading-snug">
              {item.status === "completed" ? (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
              ) : item.status === "in_progress" ? (
                <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
              ) : (
                <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
              )}
              <span
                className={
                  item.status === "completed"
                    ? "text-[var(--text-muted)] line-through"
                    : item.status === "in_progress"
                      ? "font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                }
              >
                {item.status === "in_progress" && item.activeForm ? item.activeForm : item.content}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
