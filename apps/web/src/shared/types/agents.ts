export type UsageStatus = "ok" | "rate_limited" | "error" | "pending";

export interface AgentSummary {
  id: string;
  displayName: string;
  capabilities: string[];
  stub: boolean;
  mode: string;
  available: boolean;
  unavailableReason?: string;
  /** Guard alarms Luka must act on (the Claude `--bare` alarm, a lost sign-in; ADR 0051). */
  alerts?: AgentAlert[];
}

export interface AgentAlert {
  id: string;
  level: "warn" | "error";
  title: string;
  line: string;
  since: string;
}

export interface AgentTelemetry extends AgentSummary {
  turns: number;
  rateLimitedCount: number;
  errorCount: number;
  totalContextChars: number;
  totalOutputChars: number;
  lastStatus: UsageStatus;
  lastSignalCode: string | null;
  lastCooldownUntil: string | null;
  lastHint: string | null;
  suggestedHandoffTo: string | null;
  lastUsedAt: string | null;
  pendingCount: number;
  statusLabel: string;
  /**
   * The engine's command is there but its own check failed (S12: Codex's app-server exited), in
   * the hub's words. An older hub leaves it out.
   */
  readinessError?: string | null;
}

/** Where a thread's persona turns run (ADR 0041). Null = the fast local default. */
export type PersonaEngine = "claude" | "antigravity" | "grok";

/** A role card. `id` is the role without an engine prefix (`pm`). */
export interface PersonaInfo {
  id: string;
  handle: string;
  name: string;
  role: string;
  voice?: string | null;
  duties?: string[];
  tools?: Array<"read" | "web">;
  webhookConfigured?: boolean;
}

export type BatonStatus =
  | "idle"
  | "running"
  | "waiting_grok"
  | "paused_luka"
  | "budget_exhausted"
  | "stopped"
  | "error";

/** Shared thread state written by turn-card ops (ADR 0041). */
export interface ThreadStateView {
  version: number;
  holder: string;
  goal: string | null;
  decisions: { id: string; text: string; by: string }[];
  plan: string[];
  openQuestions: { id: string; text: string; by: string }[];
  lastSpeaker: string | null;
  next: string | null;
  updatedAt: string;
}

export interface ThreadBatonState {
  threadId: string;
  enabled: boolean;
  status: BatonStatus;
  turnBudget: number;
  turnsUsed: number;
  sessionAgent: string;
  currentHolder: string | null;
  lastSpeaker: string | null;
  lastNote: string | null;
  lastStopReason: string | null;
  userMessageId: string | null;
  pendingGrokRequestId: string | null;
  updatedAt: string;
}

export interface GrokRequestRecord {
  id: string;
  workspaceId: string;
  threadId: string | null;
  personaId: string;
  personaHandle: string;
  personaRole: string;
  prompt: string;
  packedPrompt: string;
  resultPath: string;
  requestPath?: string | null;
  transcriptMode?: "drop_pointer" | "inline" | null;
  status: "pending" | "replied";
  replyText: string | null;
  webhookTriggered: boolean;
  createdAt: string;
  repliedAt: string | null;
}
