export interface AuthIdentity {
  authenticated: boolean;
  authMethod: "tailscale" | "token" | "open";
  user?: string;
}

export type WorkspaceKind = "brain" | "repo";
export type ThreadMode = "ask" | "edit";
export type UsageStatus = "ok" | "rate_limited" | "error" | "pending";

export interface WorkspaceContextSummary {
  stateHeadline: string;
  openQuestionsCount: number;
  ideasCount: number;
  adrsCount: number;
  lastUpdated: string | null;
}

export interface WorkspaceWithMeta {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  defaultAgent: string;
  createdAt: string;
  updatedAt: string;
  summary: WorkspaceContextSummary;
  pendingGrokCount: number;
  gitChangedCount: number;
}

export interface DiscoveredRepo {
  name: string;
  path: string;
  registered: boolean;
  workspaceId?: string;
}

export interface ThreadRecord {
  id: string;
  workspaceId: string;
  title: string;
  activeAgent: string;
  mode: ThreadMode;
  worktreePath: string | null;
  worktreeBranch: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FileChangeSummary {
  path: string;
  status: "M" | "A" | "D" | "R" | "C" | "U" | "?";
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  additions: number;
  deletions: number;
}

export interface UsageSignal {
  status: "ok" | "pending" | "rate_limited" | "error";
  code: string;
  label: string;
  retryAfterSeconds?: number;
  cooldownUntil?: string;
  hint?: string;
  suggestedHandoffTo?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface MessageMetadata {
  routeReason?: string;
  pending?: boolean;
  resultPath?: string;
  grokRequestId?: string;
  packedPrompt?: string;
  personaId?: string;
  personaHandle?: string;
  personaRole?: string;
  changedFiles?: FileChangeSummary[];
  worktreePath?: string;
  worktreeBranch?: string;
  usage?: UsageSignal;
  error?: string;
  bridge?: string;
  chainStep?: string;
}

export interface ThreadMessage {
  id: string;
  threadId: string;
  role: "user" | "assistant" | "system";
  agent: string | null;
  content: string;
  metadata: MessageMetadata | null;
  createdAt: string;
}

export interface AgentSummary {
  id: string;
  displayName: string;
  capabilities: string[];
  stub: boolean;
  mode: string;
  available: boolean;
  unavailableReason?: string;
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
}

export interface GrokPersonaInfo {
  id: string;
  handle: string;
  name: string;
  role: string;
  filename?: string;
  path?: string;
  content?: string;
  webhookConfigured?: boolean;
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
  status: "pending" | "replied";
  replyText: string | null;
  webhookTriggered: boolean;
  createdAt: string;
  repliedAt: string | null;
}

export interface ContextBundleSource {
  layer: "global" | "project";
  kind: "rules" | "profile" | "state" | "ideas" | "adrs" | "personas" | "turns";
  label: string;
  path: string;
  chars: number;
  truncated: boolean;
}

export interface ContextBudgetMeta {
  usedChars: number;
  maxChars: number;
  truncated: boolean;
  sources: ContextBundleSource[];
}

export type ToolHealthStatus = "ok" | "blocked" | "unauthenticated" | "unconfigured" | "missing";

export interface PersonalToolsSnapshot {
  checkedAt: string;
  gh: {
    id: "gh";
    name: string;
    installed: boolean;
    status: ToolHealthStatus;
    expectedAccount: string;
    activeAccount: string | null;
    accounts: string[];
    version: string | null;
    detail: string;
  };
  cloudflare: {
    id: "cloudflare";
    name: string;
    cliInstalled: boolean;
    mcpConfigured: boolean;
    authConfigured: boolean;
    status: ToolHealthStatus;
    version: string | null;
    mcpUrl: string | null;
    detail: string;
  };
  git: {
    id: "git";
    name: string;
    installed: boolean;
    status: ToolHealthStatus;
    userName: string | null;
    userEmail: string | null;
    version: string | null;
    detail: string;
  };
}

export interface TelemetryPayload {
  workspaceId: string;
  agents: AgentTelemetry[];
  contextBudget: ContextBudgetMeta;
  grok: {
    pendingCount: number;
    personas: GrokPersonaInfo[];
  };
  tools: PersonalToolsSnapshot;
}

export interface IdeaEntry {
  filename: string;
  path: string;
  title: string;
  date: string;
  agent: string;
  content: string;
}

export interface AdrEntry {
  number: number;
  filename: string;
  path: string;
  title: string;
  date: string;
  content: string;
}

export interface ContextPayload {
  workspaceId: string;
  workspace: WorkspaceWithMeta;
  rules: string;
  profile: string;
  state: string;
  ideas: IdeaEntry[];
  adrs: AdrEntry[];
  personas: GrokPersonaInfo[];
  summary: WorkspaceContextSummary;
  bundle: string;
  bundleMeta: ContextBudgetMeta;
}

export interface GitStatusResult {
  workspaceId?: string;
  threadId?: string | null;
  branch: string;
  clean: boolean;
  ahead: number;
  behind: number;
  worktreePath: string | null;
  worktreeBranch: string | null;
  isWorktree: boolean;
  files: FileChangeSummary[];
  changedCount: number;
}

export interface GitDiffResult {
  workspaceId: string;
  threadId: string | null;
  worktreePath: string | null;
  worktreeBranch: string | null;
  diff: string;
  files: FileChangeSummary[];
  truncated: boolean;
}

export interface BrainSyncStatus {
  brainDir: string;
  isGitRepo: boolean;
  branch: string;
  remoteConfigured: boolean;
  remoteName: string | null;
  remoteUrl: string | null;
  remoteOwnerAllowed: boolean;
  ahead: number;
  behind: number;
  markdownChanges: FileChangeSummary[];
  blockedNonMarkdown: string[];
  clean: boolean;
}

export interface BrainSyncResult {
  action: "status" | "pull" | "push" | "sync";
  pulled: boolean;
  committed: boolean;
  commitSha?: string;
  pushed: boolean;
  pushSkippedReason?: string;
  status: BrainSyncStatus;
}

export interface StreamEvent {
  type:
    | "route"
    | "start"
    | "delta"
    | "message"
    | "tool"
    | "pending"
    | "done"
    | "error"
    | "run"
    | "end"
    | "ping"
    | "reconnecting";
  data: Record<string, unknown>;
}

export interface RunSnapshot {
  id: string;
  threadId?: string | null;
  workspaceId: string;
  agent: string;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  lastSeq: number;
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

// ---- Subscription accounts (usage windows + model/thinking pickers) ----

export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";
export type AccountAgentId = "claude" | "antigravity";

export interface QuotaWindow {
  window: "5h" | "week";
  /** 0..1 of the window used, as the provider reported it. */
  usedFraction: number;
  resetsAt: string | null;
  status?: string;
}

export interface AccountModelOption {
  id: string;
  label: string;
  detail?: string;
  efforts: EffortLevel[];
  defaultEffort?: EffortLevel;
  quotaGroup?: string;
}

export interface AccountSnapshot {
  agent: AccountAgentId;
  displayName: string;
  quota: {
    source: "live" | "last_run" | "none";
    observedAt: string | null;
    groups: Array<{ name: string; windows: QuotaWindow[] }>;
    activeGroup: string | null;
    note?: string;
    error?: string;
    refreshCost?: string;
  };
  models: AccountModelOption[];
  selection: { model: string; effort: EffortLevel | null };
  cliDefault: { model: string; label: string; effort: EffortLevel | null } | null;
  modelsError?: string;
}
