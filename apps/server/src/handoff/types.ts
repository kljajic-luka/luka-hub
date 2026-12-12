import type { HandoffIntentMode } from "@luka-ai-hub/core";

export type HandoffAgent = "claude" | "antigravity" | "codex";
export type HandoffSyncMode = "fresh_ledger" | "resume_delta";

export interface AgentSessionCursor {
  cliSessionId: string;
  lastSeenTurnSeq: number;
  lastSeenMessageId: string | null;
  lastSeenHeadSha: string | null;
  lastSeenTreeHash: string | null;
  lastSeenBranch: string | null;
  lastActiveAtMs: number;
  estimatedCtxTokens: number;
  cacheTtlSec: number;
  sessionCompacted: boolean;
}

export interface HandoffPointer {
  path: string;
  lines: number;
  summary: string;
}

export interface GitHandoffFile {
  path: string;
  status: "added" | "modified" | "deleted";
  additions: number | null;
  deletions: number | null;
  hunks: string[];
}

export interface GitHandoffTruth {
  branch: string | null;
  base: string | null;
  head: string | null;
  treeHash: string | null;
  commits: string[];
  files: GitHandoffFile[];
}

export interface VerificationReceipt {
  command: string;
  exitCode: number | null;
  failed: boolean;
  summary: string;
  output?: string;
  pointer?: HandoffPointer;
  turnSeq: number;
}

export interface LivingHandoffLedger {
  goal: string;
  git: GitHandoffTruth;
  pinnedDecisions: string[];
  verification: VerificationReceipt[];
  pointers: HandoffPointer[];
  recentTurns: { user: string; assistant: string }[];
  lastError?: { text: string; pointer?: HandoffPointer };
  synthesisStatus: "deterministic_only";
}

export interface DeltaPatch {
  invalidatedFiles: string[];
  ledger: LivingHandoffLedger;
}

export interface HandoffSeamPayload {
  syncMode: HandoffSyncMode;
  decisionReason: string;
  cacheState: "warm_candidate" | "fresh";
  budget: { estimatedTokens: number; maxTokens: number };
  provenance: {
    fromAgent: string | null;
    toAgent: HandoffAgent;
    turnSeq: number;
    ledgerVersion: number;
    synthesisStatus: "deterministic_only";
  };
  invalidatedFiles: string[];
  editableBriefMarkdown: string;
  pointerManifestPath: string;
  suggestedIntent: HandoffIntentMode;
  intent: HandoffIntentMode;
}

export interface SemanticDeltaExtractor {
  extract(ledger: Readonly<LivingHandoffLedger>): Promise<readonly string[]>;
}

export class NoopDeterministicExtractor implements SemanticDeltaExtractor {
  async extract(): Promise<readonly string[]> {
    return [];
  }
}
