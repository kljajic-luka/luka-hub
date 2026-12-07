import type { AgentActivityItem } from "../types.ts";

export type RunPhaseId = "understanding" | "planning" | "changing" | "checking" | "done";

export interface RunPhaseStep {
  id: RunPhaseId;
  label: string;
  status: "done" | "current" | "pending";
}

export interface RunPhaseState {
  steps: RunPhaseStep[];
  current: RunPhaseId;
  visited: RunPhaseId[];
}

export const RUN_PHASES: ReadonlyArray<{ id: RunPhaseId; label: string }> = [
  { id: "understanding", label: "Understanding" },
  { id: "planning", label: "Planning" },
  { id: "changing", label: "Changing" },
  { id: "checking", label: "Checking" },
  { id: "done", label: "Done" }
];

const READ_SEARCH_WEB_RE =
  /(read|view|inspect|list|find|grep|glob|search|ripgrep|web|fetch|open|outline|cat|head|tail)/i;
const PLAN_TODO_RE = /(todo|plan|task_boundary|notify_user|enterplanmode|exitplanmode)/i;
const EDIT_WRITE_RE = /(edit|write|replace|patch|create|delete|multi_edit|multiedit|notebookedit)/i;
const CHECK_DETAIL_RE =
  /(vitest|jest|pytest|node\s+--test|npm\s+test|pnpm\s+test|yarn\s+test|typecheck|\btsc\b|lint|eslint|prettier|build|vite\s+build|cargo\s+(test|check)|xcodebuild|swift\s+test)/i;
const COMMAND_TOOL_RE = /(run_command|command|bash|shell|exec|terminal|command_status)/i;

function classifyActivityPhase(item: AgentActivityItem): RunPhaseId | null {
  if (item.kind === "thinking") return "planning";
  const lowTitle = item.title.toLowerCase();
  const lowDetail = (item.detail ?? "").toLowerCase();
  if (PLAN_TODO_RE.test(lowTitle)) return "planning";
  if (EDIT_WRITE_RE.test(lowTitle)) return "changing";
  if (COMMAND_TOOL_RE.test(lowTitle)) {
    if (CHECK_DETAIL_RE.test(lowDetail)) return "checking";
    // Git status/diff/inspect shell commands count toward understanding before edits begin.
    if (/^\s*git\s+(status|diff|log|show)\b/.test(lowDetail)) return "understanding";
    return null;
  }
  if (READ_SEARCH_WEB_RE.test(lowTitle)) return "understanding";
  return null;
}

/**
 * Pure 5-step phase progression derived from live run activity.
 * Backwards transitions (Checking -> Changing) keep earlier visited phases marked done
 * while shifting `current` back to the active step.
 */
export function deriveRunPhaseState(opts: {
  activity: AgentActivityItem[];
  isRunning: boolean;
  isDone?: boolean;
  hasError?: boolean;
}): RunPhaseState {
  const visitedSet = new Set<RunPhaseId>(["understanding"]);
  let current: RunPhaseId = "understanding";

  for (const item of opts.activity) {
    const mapped = classifyActivityPhase(item);
    if (!mapped) continue;
    current = mapped;
    visitedSet.add(mapped);
  }

  if (opts.isDone && !opts.hasError && !opts.isRunning) {
    visitedSet.add(current);
    current = "done";
    visitedSet.add("done");
  }

  const visited = RUN_PHASES.map((p) => p.id).filter((id) => visitedSet.has(id));
  const currentIdx = RUN_PHASES.findIndex((p) => p.id === current);

  const steps: RunPhaseStep[] = RUN_PHASES.map((phase, idx) => {
    if (phase.id === current) {
      return {
        id: phase.id,
        label: phase.label,
        status: current === "done" && !opts.hasError ? "done" : "current"
      };
    }
    if (idx < currentIdx || visitedSet.has(phase.id)) {
      return { id: phase.id, label: phase.label, status: "done" };
    }
    return { id: phase.id, label: phase.label, status: "pending" };
  });

  return { steps, current, visited };
}
