import type { AccountAgentId, AccountSnapshot } from "./accounts.ts";
import type { PersonaEngine } from "./agents.ts";
import type { ThreadMessage } from "./messages.ts";

export interface AuthIdentity {
  authenticated: boolean;
  authMethod: "tailscale" | "token" | "open";
  user?: string;
}

export type WorkspaceKind = "brain" | "repo" | "scratch";
export type ThreadMode = "ask" | "edit";

export interface WorkspaceContextSummary {
  stateHeadline: string;
  openQuestionsCount: number;
  ideasCount: number;
  adrsCount: number;
  decisionsCount: number;
  lessonsCount: number;
  lastUpdated: string | null;
}

/** Repo-relative paths for each role in a project's own loop (ADR 0014). */
export interface WorkspaceRolePaths {
  state: string;
  handoff: string | null;
  decisions: string;
  lessons: string;
}

export type WorkspaceRolesSource = "saved" | "preset" | "default";

/** Where decisions or lessons live: one Markdown file in the repo, or a folder of records. */
export type RoleSourceView =
  | {
      kind: "file";
      role: string;
      path: string;
      exists: boolean;
      markdown: string;
      truncated: boolean;
    }
  | { kind: "dir"; role: string; path: string };

export interface ThreadWorktreeSummary {
  threadId: string;
  branch: string;
  targetBranch: string;
  changedCount: number;
  totalAdditions: number;
  totalDeletions: number;
  aheadCommits: number;
  /** A file was not read, so the totals leave it out. */
  partial?: boolean;
}

/** Project dot colours (tokens `--color-project-*`); never amber, which means "Needs you". */
export const PROJECT_COLORS = ["iris", "blue", "teal", "green", "rose", "slate"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

export interface WorkspaceWithMeta {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  defaultAgent: string;
  createdAt: string;
  updatedAt: string;
  /** Effective role map (saved, preset or defaults). */
  roles?: WorkspaceRolePaths;
  rolesSource?: WorkspaceRolesSource;
  /** Optional 6 px sidebar dot (ADR 0048 B1). */
  color?: ProjectColor | null;
  summary: WorkspaceContextSummary;
  pendingGrokCount: number;
  gitChangedCount: number;
  unmergedWorktreeCount?: number;
  worktrees?: ThreadWorktreeSummary[];
}

export interface DiscoveredRepo {
  name: string;
  path: string;
  registered: boolean;
  workspaceId?: string;
}

/** Why a resumed turn did not find its conversation in the engine's cache (agents plan, slice c). */
export interface CacheBreak {
  cause: "compaction" | "idle" | "model" | "prefix" | "unknown";
  changes: Array<{ part: string; before: string | null; after: string | null }>;
}

/** The last turn's first request, and how long the cache it left lives. */
export interface ThreadCacheState {
  lastRequestAt: string;
  /** 0 when the hub counts on no cache for this engine. */
  windowSec: number;
  first: { promptTokens: number; cacheReadTokens: number; cacheWriteTokens: number | null };
  resumed: boolean;
  cacheBreak: CacheBreak | null;
}

export interface ThreadContextUsage {
  /** Absent or null: the engine did not show the turn's first request. */
  cache?: ThreadCacheState | null;
  usedTokens: number;
  contextWindow?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  model?: string | null;
  agent: string;
  updatedAt: string;
}

export interface ThreadRecord {
  id: string;
  workspaceId: string;
  title: string;
  /** Pinned to the sidebar's Pinned section (ADR 0048 B4). */
  pinnedAt?: string | null;
  /** Archived: out of the sidebar, still found by the filter (ADR 0048 B4). */
  archivedAt?: string | null;
  /** Luka had to re-explain a preference in this thread (ADR 0042 decision 14). */
  preferenceCorrectionAt?: string | null;
  activeAgent: string;
  mode: ThreadMode;
  worktreePath: string | null;
  worktreeBranch: string | null;
  modelSelections?: Partial<Record<AccountAgentId, AccountSnapshot["selection"]>>;
  agentSessions?: Record<string, string>;
  contextUsage?: ThreadContextUsage | null;
  agentContextUsage?: Record<string, ThreadContextUsage>;
  compactedSummary?: string | null;
  compactedAt?: string | null;
  /** Set on the hidden thread of an autonomous run (ADR 0027). */
  autoRunId?: string;
  /**
   * Who wrote the title (ADR 0038): `prompt` = the instant placeholder, `model` = the
   * fast model's name, `manual` = Luka. Null on older threads.
   */
  titleSource?: "prompt" | "model" | "manual" | null;
  branchSource?: "derived" | "model" | "manual" | null;
  suggestedBranch?: string | null;
  personaEngine?: PersonaEngine | null;
  /** `brainstorm`: a walk, with the End-of-Walk Say-Back (ADR 0042). */
  threadKind?: "execution" | "council" | "brainstorm";
  createdAt: string;
  updatedAt: string;
}

export interface SwitchCapacityResult {
  switchType: "pool_hop" | "account_switch" | "cross_agent";
  fromAgent: string;
  thread: ThreadRecord;
  account: AccountSnapshot | null;
  summary: string | null;
  message: ThreadMessage | null;
}

/** A command Luka ran from a code block (ADR 0054). */
export interface CommandRunRecord {
  id: string;
  threadId: string;
  /** The code block it came from, word for word. */
  source: string;
  command: string;
  folder: string;
  branch: string | null;
  status: "running" | "exited" | "stopped" | "failed";
  exitCode: number | null;
  error?: string;
  startedAt: string;
  endedAt: string | null;
  dropped: number;
}

/** Why a command needs Luka's eye before it runs. */
export interface CommandIssue {
  kind: "placeholder" | "risky" | "terminal";
  reason: string;
}
