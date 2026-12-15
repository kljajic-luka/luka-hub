import type { AutoRunVerdictCandidate } from "./autoRunStats.ts";

/** ADR 0024: the 07:15 morning brief (Mac mini watch loop). */
export type BriefLevel = "ok" | "info" | "warn" | "fail";
export type BriefStatus = "pending" | "approved" | "edited" | "rejected";

export interface MorningBriefSection {
  id: string;
  title: string;
  level: BriefLevel;
  lines: string[];
  /** A project's section (ADR 0046): which project, and the hub path of its screenshot. */
  projectId?: string;
  image?: string;
  /** The hub update section: the commit one tap can roll back from. */
  rollback?: string;
}

export type { ProjectCompany, ProjectProposal, ProjectRun } from "./projectCompany.ts";

export interface MorningBriefRecord {
  date: string;
  createdAt: string;
  headline: string;
  level: BriefLevel;
  markdown: string;
  data: {
    sections?: MorningBriefSection[];
    snapshot?: {
      autoRuns?: {
        verdictDue?: AutoRunVerdictCandidate[];
        cohort?: {
          confirmedK14: number;
          pendingCensored: number;
          unknownMature: number;
          revertedOrDisliked: number;
        };
      };
    };
  } | null;
  status: BriefStatus;
  editedMarkdown: string | null;
  reason: string | null;
  verdictAt: string | null;
  outboxPath: string | null;
  pushStatus: "pending" | "sending" | "sent" | "skipped" | "failed";
  pushError: string | null;
  pushedAt: string | null;
}

/** End-of-Walk Say-Back (ADR 0042 decision 8); mirrors `apps/server/src/walkCaptureStore.ts`. */
export type SayBackRecordType = "principle" | "decision" | "killed_idea" | "goal" | "open_question";

export interface SayBackItem {
  key: string;
  type: SayBackRecordType;
  stance: "confirmed" | "exploring";
  title: string;
  statement: string;
  yes?: string;
  no?: string;
  quote: string;
  matchScore: number;
  confidence: number;
  sensitivity: "local_only" | "cloud_safe";
  provenance: "owner_voice" | "owner_text";
  turnId: string;
  filed?: { id: string; relPath: string; expires: string; commit?: string; revertedAt?: string };
  /** Stage 5 (BELIEFMEM): how it relates to the brain. DUP and DROP are not filed by themselves. */
  resolution?: RecordResolution;
}

export type ResolutionClass = "EXP" | "REV" | "DUP" | "CON" | "TENSION" | "DROP";

export interface RecordResolution {
  class: ResolutionClass;
  target?: string;
  reason: string;
  escalate?: boolean;
}

export interface SayBackCard {
  threadId: string;
  status: "running" | "ready" | "empty" | "failed";
  upToMessageId: string | null;
  startedAt: string;
  finishedAt?: string;
  model?: string;
  items: SayBackItem[];
  stats: {
    ownerTurns: number;
    words: number;
    voiceMinutes: number;
    chunks: number;
    localOnlyChunks: number;
    rejected: Partial<Record<string, number>>;
    seconds?: number;
  };
  escalationEligible?: boolean;
  error?: string;
}

export interface SayBackState {
  card: SayBackCard | null;
  /** When the Say-Back starts by itself (10 quiet minutes after Luka's last turn). */
  autoAt?: string;
  model: { available: boolean; running: boolean; model: string; reason?: string } | null;
  filing: boolean;
}

// ---------------------------------------------------------------------------
// The Sunday review: Weekly Diff Digest and lint (ADR 0042 decisions 8 and 10)

export type DigestCardKind = "conflict" | "revision" | "tension" | "new" | "duplicate";

export interface DigestCard {
  id: string;
  kind: DigestCardKind;
  type: SayBackRecordType;
  title: string;
  quote: string;
  prior?: { id: string; text: string; source: "core" | "record" };
  proposed: string;
  statement: string;
  yes?: string;
  no?: string;
  created: string;
  expires: string;
  sensitivity: "local_only" | "cloud_safe";
  resolution?: RecordResolution;
  needsClick: boolean;
  editsCore?: string;
}

export interface DigestDone {
  actionId: string;
  recordId: string;
  title: string;
  action: "accept" | "edit" | "drop";
  at: string;
  undone: boolean;
}

export interface DigestView {
  week: string;
  cards: DigestCard[];
  waiting: number;
  visible: boolean;
  writable: boolean;
  done: DigestDone[];
  lint?: Record<string, number>;
  openedAt?: string;
  finishedAt?: string;
  /** The Sunday 3-number health check as one line (ADR 0042 decision 14). */
  health?: { line: string; alarm: boolean };
}
