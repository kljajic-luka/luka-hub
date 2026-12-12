export type QueueState = "discovered" | "checking" | "ready" | "waiting" | "blocked" | "repairing" |
  "awaiting-approval" | "integrating" | "merged" | "verified" | "failed";

export interface CheckEvidence {
  name: string;
  sha: string;
  appId: number | null;
  workflow: string | null;
  event: string | null;
  url: string | null;
  status: "passed" | "failed" | "pending" | "unknown";
  startedAt: string | null;
  completedAt: string | null;
}

export interface RequiredCheck {
  name: string;
  appId: number;
  workflow: string;
  mainEvent: string;
  candidateEvent: string;
}

export interface CandidateIdentity {
  sha: string;
  headSha: string;
  baseSha: string;
}

export type Risk = "routine" | "credentials" | "permissions" | "data-loss" | "merge-policy" | "unknown";

/** From trusted Hub records or local review. GitHub PR text and labels cannot supply this evidence. */
export interface WorkContext {
  goal: string;
  owner: string;
  threadId: string | null;
  agent: string | null;
  worktree: string | null;
  modules: string[];
  dependencies: number[];
  contracts: string[];
  risk: Risk;
  repairCount: number;
  repairing: boolean;
  recovery: boolean;
  confirmedBrokenBase: string | null;
  /** Reviewed regression, UI and contract evidence for this tuple, where applicable. */
  targetedVerification: CandidateIdentity | null;
  approval: CandidateIdentity | null;
}

export interface CandidateObservation {
  number: number;
  createdAt: string | null;
  updatedAt: string | null;
  mergedAt: string | null;
  mergeSha: string | null;
  /** First parent of the actual squash, when available. */
  mergeBaseSha: string | null;
  state: "open" | "closed" | "merged" | "out-of-scope" | "unknown";
  headSha: string | null;
  baseSha: string | null;
  branch: string | null;
  author: string | null;
  draft: boolean | null;
  mergeability: "mergeable" | "conflicting" | "unknown";
  githubReady: boolean | null;
  autoRun: boolean | null;
  candidate: CandidateIdentity | null;
  checks: CheckEvidence[];
  context: WorkContext | null;
  risk: Risk;
}

export interface RepositoryObservation {
  repo: string;
  branch: string;
  observedAt: string;
  baseSha: string | null;
  mainChecks: CheckEvidence[];
  checkProfileVerified: boolean;
  prs: CandidateObservation[];
  errors: string[];
}

export interface QueueEntry extends CandidateObservation {
  queueState: QueueState;
  decision: "none" | "wait" | "would-integrate" | "would-repair" | "ask-luka" | "confirm-main-failure";
  reason: string;
  warnings: string[];
}

export interface ObservationReport extends Omit<RepositoryObservation, "prs"> {
  mode: "observation";
  mainHealth: "passed" | "failed" | "pending" | "unknown";
  mainAction: "confirm-main-failure" | null;
  selected: number | null;
  entries: QueueEntry[];
}

export const VERIFY: RequiredCheck = {
  name: "verify", appId: 15368, workflow: ".github/workflows/ci.yml",
  mainEvent: "push", candidateEvent: "pull_request"
};
