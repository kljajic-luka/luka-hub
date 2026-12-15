/** The one-tap hub update (ADR 0028): what merged on main since this build. */
export interface HubUpdateState {
  enabled: true;
  boot: string;
  running: string | null;
  latest: string | null;
  behind: number;
  changes: { sha: string; subject: string; pr?: number }[];
  checkedAt: string | null;
  native: { mac: boolean; ios: boolean };
  supervisor: "mac-app" | "launchd" | null;
  blockers: string[];
  canApply: boolean;
  status: "idle" | "updating" | "restarting" | "failed";
  step?: string;
  error?: string;
  /** What the last update or rollback did (ADR 0046). */
  last?: { kind: "update" | "rollback"; status: "ok" | "failed" | "rolled-back" | "rollback-failed"; to: string; reason?: string };
}

export type ResearchRunStatus = "sent" | "researching" | "ready" | "failed";
export type ResearchPrStatus = "pending" | "open" | "auto_merge" | "merged" | "failed";

export interface ResearchRunRecord {
  id: string;
  threadId: string | null;
  workspaceId: string;
  messageId: string | null;
  sentBy: string;
  depth: "standard" | "max";
  title: string;
  area: string;
  topic: string;
  parent: string | null;
  agentPrompt: string;
  sentPrompt: string;
  briefIncluded: boolean;
  status: ResearchRunStatus;
  note: string | null;
  chatUrl: string | null;
  planSeen: boolean;
  planText: string | null;
  startedAt: string | null;
  retryAnchorAt: string | null;
  researchSeenAt: string | null;
  nextCollectAt: string | null;
  finishedAt: string | null;
  folder: string | null;
  ledgerPrefix: string | null;
  claimsCount: number | null;
  claimsError: string | null;
  error: string | null;
  outputId: string | null;
  decisionMessageId: string | null;
  prBranch: string | null;
  prNumber: number | null;
  prUrl: string | null;
  prStatus: ResearchPrStatus | null;
  prError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchRunsResponse {
  enabled: boolean;
  runs: ResearchRunRecord[];
  weeklyRuns: number;
}
