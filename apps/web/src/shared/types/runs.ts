import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import type { ReplyProgress } from "@luka-ai-hub/core/activity";
import type { CiEvidence } from "@luka-ai-hub/core/ciEvidence";
import type { AgentActivityItem, ContextWindowUsage, InteractiveQuestion, PlanTodoItem, RunNarrationEntry, RunOutputRecord } from "./messages.ts";

export interface StreamEvent {
  type:
    | "route"
    | "handoff.seam.prepared"
    | "start"
    | "thinking"
    | "delta"
    | "message"
    | "tool"
    | "tool_output"
    | "background"
    | "ci"
    | "todos"
    | "context"
    | "outputs"
    | "git_dirty"
    | "narration"
    | "pending"
    | "done"
    | "error"
    | "run"
    | "end"
    | "ping"
    | "reconnecting"
    | "reconnected";
  data: Record<string, unknown>;
}

export interface RunAccumulatedState {
  progress?: ReplyProgress;
  partialText: string;
  activity: AgentActivityItem[];
  model?: string;
  effort?: string;
  contextUsage?: ContextWindowUsage;
  worktreeBranch?: string;
  gitDirty?: boolean;
  pending?: boolean;
  error?: string;
  done?: boolean;
  messageId?: string;
  outputs?: RunOutputRecord[];
  outputTotals?: OutputTotals;
  questions?: InteractiveQuestion[];
  narrations?: RunNarrationEntry[];
  todos?: PlanTodoItem[];
  ci?: CiEvidence;
}

export interface RunSnapshot {
  id: string;
  threadId?: string | null;
  workspaceId: string;
  agent: string;
  userMessageId?: string | null;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  lastSeq: number;
  latestNarration?: RunNarrationEntry;
  latestStep?: { kind: "thinking" | "tool"; title: string; detail?: string };
  todos?: PlanTodoItem[];
}

export interface RunSnapshotWithState extends RunSnapshot {
  state: RunAccumulatedState;
}

export interface TwoStepChainPreset {
  id: string;
  label: string;
  description: string;
  step1Agent: string;
  step1Persona?: string;
  step1Instruction: string;
  step2Agent: string;
  step2Persona?: string;
  step2Instruction: string;
  step2NeedsEdit?: boolean;
}

export interface ActiveChainState {
  presetId: string;
  label: string;
  workspaceId: string;
  threadId: string;
  phase: "step1_running" | "awaiting_approval" | "step2_running" | "done" | "error";
  step1Agent: string;
  step1Persona?: string;
  step1Prompt: string;
  step1Output: string;
  step2Agent: string;
  step2Persona?: string;
  step2Prompt: string;
  step2NeedsEdit?: boolean;
  error?: string;
}
