export type AgentId = "claude" | "antigravity" | "grok" | "grok-model" | (string & {});

export type AgentCapability =
  | "code"
  | "chat"
  | "research"
  | "longContext"
  | "edits-files"
  | "refactor"
  | "test"
  | "summarize"
  | "ideas"
  | (string & {});

export interface AgentRequest {
  prompt: string;
  context?: string;
  conversationId?: string;
  cwd?: string;
  signal?: AbortSignal;
  metadata?: Record<string, unknown>;
}

export interface AgentResponse {
  agent: string;
  text: string;
  conversationId?: string;
  pending?: boolean;
  resultPath?: string;
  raw?: unknown;
  error?: string;
}

export type AgentEventType =
  | "start"
  | "delta"
  | "message"
  | "tool"
  | "pending"
  | "done"
  | "error";

export interface AgentEvent {
  type: AgentEventType;
  agent: string;
  text?: string;
  conversationId?: string;
  resultPath?: string;
  error?: string;
  raw?: unknown;
}

export interface HandoffPayload {
  output: string;
  instruction?: string;
  context?: string;
  conversationId?: string;
  metadata?: Record<string, unknown>;
}

export interface AgentAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: readonly AgentCapability[];
  readonly stub: boolean;
  readonly mode: string;
  available(): Promise<boolean>;
  send(req: AgentRequest): Promise<AgentResponse>;
  stream(req: AgentRequest): AsyncIterable<AgentEvent>;
  handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse>;
}

export interface AgentSummary {
  id: string;
  displayName: string;
  capabilities: readonly string[];
  stub: boolean;
  mode: string;
  available: boolean;
}

export interface SessionSummary {
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
}

export interface IdeaInput {
  agent: string;
  title: string;
  body: string;
  date?: Date;
}

export interface IdeaEntry {
  filename: string;
  path: string;
  title: string;
  date: string;
  agent: string;
  content: string;
}

export interface AdrInput {
  title: string;
  context: string;
  decision: string;
  consequences: string;
}

export interface AdrResult {
  number: number;
  filename: string;
  path: string;
}

export interface TurnRecord {
  timestamp: string;
  agent: string;
  prompt: string;
  output: string;
  error?: string;
}

export interface Step {
  agent: AgentId | "auto";
  prompt: string;
}

export interface Plan {
  steps: Step[];
}

export interface StepResult {
  stepIndex: number;
  requestedAgent: AgentId | "auto";
  resolvedAgent: string;
  reason?: string;
  prompt: string;
  response?: AgentResponse;
  error?: string;
}

export interface PlanResult {
  ok: boolean;
  results: StepResult[];
  finalOutput: string;
  failedStepIndex?: number;
  error?: string;
}

export interface RouteDecision {
  agentId: string;
  reason: string;
  scores: Record<string, number>;
  explicitOverride: boolean;
}
