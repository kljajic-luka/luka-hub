import type { PlanTodoItem } from "../types.ts";
import { sanitizeNarratorLine } from "./narrator.ts";

export interface PlanChecklistSummary {
  completed: number;
  total: number;
  label: string;
  inProgress: PlanTodoItem | null;
}

/** Parses raw TodoWrite-shaped payloads defensively on the client if needed. */
export function parsePlanTodos(input: unknown): PlanTodoItem[] {
  if (!Array.isArray(input)) return [];
  const items: PlanTodoItem[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const content = typeof obj.content === "string" ? obj.content.trim() : "";
    if (!content) continue;
    const rawStatus = typeof obj.status === "string" ? obj.status : "pending";
    const status: PlanTodoItem["status"] =
      rawStatus === "in_progress" || rawStatus === "completed" ? rawStatus : "pending";
    const activeForm =
      typeof obj.activeForm === "string" && obj.activeForm.trim()
        ? obj.activeForm.trim()
        : undefined;
    items.push({ content, status, ...(activeForm ? { activeForm } : {}) });
  }
  return items;
}

/** Counts completed vs total steps ("3 of 6") and finds the active in-progress item. */
export function summarizePlanTodos(todos: PlanTodoItem[]): PlanChecklistSummary {
  const total = todos.length;
  const completed = todos.filter((t) => t.status === "completed").length;
  const inProgress = todos.find((t) => t.status === "in_progress") ?? null;
  return {
    completed,
    total,
    label: `${completed} of ${total}`,
    inProgress
  };
}

/** Produces a plain first-person narrator line from the currently active TodoWrite step. */
export function getActiveTodoNarration(todos: PlanTodoItem[] | undefined): string | null {
  if (!todos || todos.length === 0) return null;
  const active = todos.find((t) => t.status === "in_progress");
  if (!active) return null;
  const raw = active.activeForm?.trim() || active.content.trim();
  if (!raw) return null;
  const cleaned = sanitizeNarratorLine(raw);
  if (!cleaned) return null;
  if (/^i['’]?m\b|^i\s+/i.test(cleaned)) return cleaned;
  const lowered = cleaned.charAt(0).toLowerCase() + cleaned.slice(1);
  return sanitizeNarratorLine(`I'm ${lowered}`);
}
