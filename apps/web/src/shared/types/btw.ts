import type { AgentActivityItem } from "./messages.ts";

// ---- Obsidian Soot-Sprite Mascot & Side-Channel /btw ----

export type MascotState =
  | "idle"
  | "thinking"
  | "typing"
  | "terminal"
  | "searching"
  | "waiting"
  | "celebrating"
  | "dizzy"
  | "sitting";

export type BtwPreset = "doing" | "stuck" | "summary";
export type BtwVerdict = "active" | "slow" | "idle" | "error";
export type BtwStepKind = "command" | "read" | "edit" | "search" | "web" | "plan" | "agent" | "other";

/** One tool step in plain English: "Reading `ios/CHANGELOG.md`". */
export interface BtwStep {
  kind: BtwStepKind;
  verb: string;
  target?: string;
  state: "running" | "done" | "error";
  repeat?: number;
}

/** A structured instant answer. */
export interface BtwCard {
  verdict: BtwVerdict;
  headline: string;
  body?: string;
  facts: string[];
  steps: BtwStep[];
}

export interface BtwRequest {
  threadId?: string | null;
  runId?: string | null;
  workspaceId?: string;
  agent?: string | null;
  /** Which agent answers a model question; defaults to the run's agent. */
  answerAgent?: string | null;
  preset?: BtwPreset;
  question?: string;
  activity?: AgentActivityItem[];
  partialText?: string;
  startedAt?: string;
  forceModel?: boolean;
}

export interface BtwResponse {
  mode: "instant" | "model";
  preset?: BtwPreset;
  status: BtwVerdict;
  /** Markdown answer (the model's reply, or the card as Markdown). */
  answer: string;
  /** Instant answer card; also sent as the fallback when a model question fails. */
  card?: BtwCard;
  agent: string | null;
  agentName?: string;
  /** "Haiku 5.5 · low" */
  modelLabel?: string;
  /** Set when the requested agent was unavailable and another one answered. */
  requestedAgent?: string;
  durationMs?: number;
  /** A model question failed: a short, human reason. */
  error?: string;
  errorDetail?: string;
  /** The model answered but also reported a problem. */
  warning?: string;
}
