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

export interface LastExchange {
  agent: string | null;
  user: string;
  assistant: string;
  failed?: boolean;
  /** The turn file that holds both in full. */
  pointer?: string;
}

/** One file sent earlier in the thread, as the next engine is told about it (ADR 0064 decision 15). Never its contents. */
export interface SentFileEntry {
  attachmentId: string;
  filename: string;
  kind: string;
  sizeBytes: number;
  /** PDF and DOCX page count, when known. */
  pageCount?: number | null;
  /** The engine that answered the message that last sent it. */
  engine: string | null;
  /** What reached that engine, in the words of the sent receipt. */
  delivery: string;
  /** The message that last sent it. */
  messageId: string;
  /** Why it can no longer be sent: held, blocked or deleted. Unset: it can. */
  unavailable?: "held" | "blocked" | "deleted";
}

export interface LivingHandoffLedger {
  goal: string;
  git: GitHandoffTruth;
  /** Every answered card, oldest first. */
  pinnedDecisions: string[];
  /** How many of `pinnedDecisions` each card-carrying reply holds, oldest first. Ledgers stored before ADR 0057 have none. */
  decisionGroups?: number[];
  verification: VerificationReceipt[];
  pointers: HandoffPointer[];
  /** Short digests, newest first. */
  recentTurns: { user: string; assistant: string }[];
  /** The newest finished exchange in full (ADR 0057 decision 1). Ledgers stored before it have none. */
  lastExchange?: LastExchange;
  lastError?: { text: string; pointer?: HandoffPointer };
  /** Files sent earlier, oldest first, once each. Ledgers stored before ADR 0064 decision 15 have none. */
  sentFiles?: SentFileEntry[];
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

/** What `turns/handoff_NNNN.json` holds: the seam, and the full brief a refused resume falls back to. */
export interface StoredHandoffSeam extends HandoffSeamPayload {
  freshFallbackMarkdown?: string;
}

export interface SemanticDeltaExtractor {
  extract(ledger: Readonly<LivingHandoffLedger>): Promise<readonly string[]>;
}

export class NoopDeterministicExtractor implements SemanticDeltaExtractor {
  async extract(): Promise<readonly string[]> {
    return [];
  }
}
