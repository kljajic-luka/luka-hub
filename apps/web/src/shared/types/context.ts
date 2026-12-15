import type { AgentTelemetry, PersonaInfo } from "./agents.ts";
import type { DecisionRecord, LessonRecord } from "./learning.ts";
import type { FileChangeSummary } from "./messages.ts";
import type { WorkspaceContextSummary, WorkspaceWithMeta } from "./workspace.ts";

export interface ContextBundleSource {
  layer: "global" | "project";
  kind:
    | "rules"
    | "profile"
    | "state"
    | "ideas"
    | "adrs"
    | "decisions"
    | "lessons"
    | "personas"
    | "turns";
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
  injected?: boolean;
  injectionMode?: "none" | "global-only" | "full";
  rootHasAgentsMd?: boolean;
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
    personas: PersonaInfo[];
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
  decisions?: DecisionRecord[];
  lessons?: LessonRecord[];
  personas: PersonaInfo[];
  summary: WorkspaceContextSummary;
  bundle: string;
  bundleMeta: ContextBudgetMeta;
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
