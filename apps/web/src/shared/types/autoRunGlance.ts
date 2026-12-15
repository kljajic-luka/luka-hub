import type { AutoRunAgentView, AutoRunEndKind, AutoRunView } from "./autoRuns.ts";
import type { AutoRunCohortView, AutoRunJobPick, AutoRunWaitingView, FindingStatus } from "./autoRunStats.ts";

// ---- The card under the pill (ADR 0065, look B). The server decides every line of it. ----

export interface AutoRunGlanceJob {
  key: string;
  title: string;
  threadId?: string;
  agent?: AutoRunAgentView;
}

export interface AutoRunGlanceRunning extends AutoRunGlanceJob {
  runId: string;
  startedAt: string;
  now: string;
  step: 0 | 1 | 2;
  steps: [string, string, string];
}

export interface AutoRunGlanceNeed extends AutoRunGlanceJob {
  why: string;
  action: "fix" | "answer" | "look" | "add-detail" | "try-again" | "still-happens";
  label: string;
  jobId?: number;
  runId?: string;
}

export interface AutoRunGlanceDone extends AutoRunGlanceJob {
  at: string;
  /** "Stopped", "Undone": how a job that was not fixed ended. */
  word?: string;
}

export interface AutoRunGlanceDay {
  day: "today" | "yesterday";
  label: string;
  jobs: AutoRunGlanceDone[];
}

export interface AutoRunPickOption {
  agent: AutoRunJobPick["agent"];
  name: string;
  models: { id: string; label: string }[];
  defaultModel: string;
  defaultEffort: NonNullable<AutoRunJobPick["effort"]>;
}

export interface AutoRunGlance {
  pill: { state: "needs-you" | "building" | "paused" | "fixed" | "idle"; label: string; short: string };
  calm: { title: string; sub: string; button?: "resume" | "sign-in" } | null;
  paused: boolean;
  running: AutoRunGlanceRunning[];
  moreRunning?: number;
  waiting: AutoRunGlanceJob[];
  moreWaiting: number;
  needsYou: AutoRunGlanceNeed[];
  moreNeedYou: number;
  otherNeeds?: AutoRunGlanceNeed[];
  found: number;
  days: AutoRunGlanceDay[];
  picks: AutoRunPickOption[];
}

export interface AutoRunFindingView {
  id: number;
  label: string;
  title: string;
  route: string | null;
  source: "luka" | "qa-kit";
  status: FindingStatus;
  /** `browser` findings wait for browser proofs (slice 4). */
  proofKind: "vitest" | "browser";
  score: number;
  frequency: number;
  outcome: string | null;
  claimSlot: number | null;
  updatedAt: string;
  /** At most 40 characters, for a list. */
  shortTitle: string;
  /** How its last run ended. */
  end: AutoRunEndKind | null;
  pick?: AutoRunJobPick | null;
  autoStart?: boolean;
}

export interface AutoRunFindingsView {
  queued: number;
  waitingForBrowser: number;
  needsLuka: number;
  claimed: number;
  resolved: number;
  next: AutoRunFindingView[];
  needsYou: AutoRunFindingView[];
  qaFound?: AutoRunFindingView[];
}

/**
 * The hub's Auto-runs state as the app uses it. The server still sends the old window's
 * fields (seats, cap, kill switch, the last Start) until ADR 0065 slice 5 removes them there.
 */
export interface AutoRunState {
  enabled: true;
  at: string;
  runs: AutoRunView[];
  /** The finding queue (ADR 0032, slice 2); older servers don't send it. */
  findings?: AutoRunFindingsView;
  paused?: boolean;
  waiting?: AutoRunWaitingView | null;
  /** The card under the pill; a hub from before it does not send it. */
  glance?: AutoRunGlance;
  /** Cohort K14 yield, quota/attention denominators and pending verdicts (ADR 0032 slice 5). */
  outcomes?: AutoRunCohortView;
}
