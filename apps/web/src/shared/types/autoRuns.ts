import type { AutoRunDiffSize, AutoRunOutcomeView, AutoRunQuotaReading, AutoRunUsageView } from "./autoRunStats.ts";

// ---- Auto-run supervisor (ADR 0027) ----

export type AutoRunStatus = "running" | "merged" | "ready" | "held" | "failed" | "stopped";
export type AutoRunPhase = "preparing" | "building" | "checking" | "publishing" | "waiting-ci" | "reviewing" | "merging";

/** How a run ended (ADR 0065). The server decides it and writes the sentence; the app only draws it. */
export type AutoRunEndKind =
  | "merged"
  | "already-fixed"
  | "second-opinion"
  | "cant-reproduce"
  | "protected"
  | "decision"
  | "too-large"
  | "handed-over"
  | "pr-open"
  | "retry"
  | "interrupted"
  | "waiting-usage"
  | "stopped"
  | "closed"
  | "undone"
  | "tries-used"
  | "dry-run"
  | "superseded";

export interface AutoRunEndView {
  kind: AutoRunEndKind;
  /** One plain sentence for Luka. */
  sentence: string;
  /** The longer text: the diagnosis, the question, what was checked. */
  detail?: string;
  /** "#248", for "Already fixed in #248". */
  fixedBy?: string;
  /** When the job can start again (out of usage). */
  until?: string;
  /** Where it belongs: a fixed line, Needs you, nothing (the hub goes on by itself), or a quiet line. */
  group: "fixed" | "needs-you" | "again" | "quiet";
  /** The one thing Luka can do about it. */
  action?: "still-happens" | "add-detail" | "fix" | "answer" | "look" | "try-again";
}

/** The agent and model a run really ran on. */
export interface AutoRunAgentView {
  engine: "claude" | "antigravity" | "codex";
  /** "Claude", "Gemini", "Codex". */
  family: string;
  /** "Sonnet 5.5", "Gemini 4 Hydrogen". */
  model: string;
  effort?: string;
}

export interface AutoRunView {
  id: string;
  slot: number;
  /** Null while the run is going. */
  end: AutoRunEndView | null;
  agent: AutoRunAgentView;
  /** The job in at most 40 characters. */
  jobTitle?: string;
  /** What is better now, in one line the agent wrote. */
  line?: string;
  /** Runs from before the finding queue (ADR 0032, slice 2) had a fixed lane. */
  lane?: string;
  /** The finding the run claimed from the queue. */
  finding?: { id: number; fence: number; title: string; route?: string };
  startedAt: string;
  finishedAt?: string;
  status: AutoRunStatus;
  phase?: AutoRunPhase;
  dryRun?: boolean;
  noMerge?: boolean;
  branch?: string;
  title?: string;
  notice?: string;
  prUrl?: string;
  mergeCommit?: string;
  reasons?: string[];
  threadId?: string;
  conversationId?: string;
  claim?: { topic: string; promise?: string };
  filesTouched?: string[];
  steers?: { at: string; message: string }[];
  revert?: { status: "running" | "merged" | "ready" | "failed"; at: string; prUrl?: string; mergeCommit?: string; reasons?: string[] };
  seenAt?: string;
  /** The one move to another seat at a quota wall (ADR 0057, slice e); `slot` is the seat it is on now. */
  failover?: { at: string; from: number; to: number; reason: string; wip: "committed" | "uncommitted" | "none"; commit?: string };
  /** A quota wall ended the run with no seat to move to. */
  stranded?: { at: string; why: string };
  /** The restart that waits for the reset after such a stop, or why none does. */
  restart?: AutoRunRestartView;
  day: "today" | "yesterday" | "earlier";
  live: boolean;
  external: boolean;
  hasWorktree: boolean;
  hubRunId?: string;
  now?: { text: string; source: "narrator" | "step" | "phase"; at: string };
  canStop: boolean;
  canSteer: boolean;
  canDiscard: boolean;
  canRevert: boolean;
  needsYou: boolean;
  /** Runner repair turns (ADR 0028): conflicts, red checks or guardrails sent back. */
  repairs?: { at: string; kind: "conflict" | "checks" | "guardrails" | "proof" | "review" | "result"; summary: string; endedAt?: string }[];
  /** The repair running now, in one line. */
  repairing?: string;
  /** Changed lines and files against main, for the budget meter (production split since ADR 0032). */
  diff?: AutoRunDiffSize;
  /** In the merge queue: 1 is publishing now, 2 is next. */
  queuePosition?: number;
  /** Screenshots the run left as its visual receipt. */
  shots?: { file: string; width?: number; theme?: "light" | "dark" }[];
  /** What the agent turns used (ADR 0032, slice 3). `now` is the turn running. */
  usage?: AutoRunUsageView;
  /** The stage budget the run ran into, and what the runner made of it. */
  breach?: { stage: string; limit: "time" | "input" | "output" | "tools"; ceiling: number; used: number; triage: "released" | "held" | "wrap-up" | "continued"; why: string; autopsy?: string };
  /** The account's quota windows when the run started and ended (account-wide: other use shows up too). */
  quota?: { before?: AutoRunQuotaReading; after?: AutoRunQuotaReading };
  /** Joined outcome, exposures, active owner time and quota deltas (ADR 0032 slice 5). */
  outcome?: AutoRunOutcomeView;
  /** The job page, line by line. The server decides every line of it. */
  page?: AutoRunPage;
}

// ---- The job page (ADR 0065, slice 4): apps/server/src/autoRun/page.ts ----

export interface AutoRunPageAction {
  id: "stop" | "undo" | "still-happens" | "add-detail" | "fix" | "open-thread" | "answer" | "merge" | "close" | "try-again" | "latest" | "link";
  label: string;
  /** The filled button: something waits for Luka. */
  primary?: true;
  /** Asks once, in the same button, with this word. */
  confirm?: string;
  /** Why it cannot be pressed now. */
  blocked?: string;
  threadId?: string;
  url?: string;
}

export interface AutoRunPage {
  runId: string;
  jobId?: number;
  title: string;
  by: { mark: "check" | "needs-you" | "spin" | "none"; word?: string; agent?: AutoRunAgentView; from?: string; to?: string };
  now?: { text: string; step: 0 | 1 | 2; steps: [string, string, string] };
  text?: string;
  pictures?: { before: string; after: string; w: number; h: number; where: string };
  tested?: string;
  actions: AutoRunPageAction[];
  /** Where a message goes: to the same conversation, into the job, or into a new job that follows this one. */
  input: { mode: "steer" | "detail" | "follow-up"; placeholder: string };
  details: { label: string; value: string; url?: string }[];
}

/** The reset clock's restart of a stopped queue. `missed` and `unknown` are never tried again. */
export interface AutoRunRestartView {
  state: "waiting" | "running" | "done" | "failed" | "missed" | "cancelled" | "unknown" | "none";
  at?: string;
  slot?: number;
  text: string;
}
