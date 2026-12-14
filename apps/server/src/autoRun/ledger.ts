import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type { BudgetBreach, StageCeilings } from "./budget.js";
import type { AutoRunEnd } from "./endings.js";
import type { JobPick } from "./findings.js";
import type { PictureInfo } from "./pictures.js";
import type { ProofReceipt, ProofStatus } from "./proof.js";
import type { QuotaReading } from "./quota.js";
import type { ReviewApproval, ReviewFinding, ReviewerUsage } from "./review.js";
import { NO_TOKENS, addTokens, type TokenCounts } from "./usage.js";

/**
 * `.hub/auto-run/ledger.json`: every autonomous run, the daily cap and per-account pauses
 * (ADR 0026). A plain JSON file so the hub, the CLI fallback, the Morning Brief and Luka
 * can all read it. Since ADR 0027 it also records each run's live phase, its hub thread
 * and who owns the process, so a restarted hub can tell an orphan from a live CLI run.
 */

export type AutoRunStatus =
  /** The agent is working, or the runner is checking or publishing its work. */
  | "running"
  /** Squash-merged into main. */
  | "merged"
  /** A PR is open but a guardrail, CI or Luka's Stop kept it from merging; Luka decides. */
  | "ready"
  /** Stopped before anything was pushed (guardrail, local checks, no result). */
  | "held"
  /** The run itself broke (agy error, timeout, git failure). */
  | "failed"
  /** Luka stopped it (or the hub restarted under it) before anything was pushed. */
  | "stopped";

/** Where a `running` run is (ADR 0027). Final statuses clear it. */
export type AutoRunPhase = "preparing" | "building" | "checking" | "publishing" | "waiting-ci" | "reviewing" | "merging";

export const FINAL_STATUSES: readonly AutoRunStatus[] = ["merged", "ready", "held", "failed", "stopped"];

export const NO_CHANGE_REASON = "The agent found nothing to change.";

/** The runner has written this exact reason for no-change results since before the view exposed them. */
export function isNoChange(run: Pick<AutoRunRecord, "status" | "reasons">): boolean {
  return run.status === "held" && run.reasons?.[0] === NO_CHANGE_REASON;
}

export interface AutoRunClaim {
  /** First line of the claim file: the topic. */
  topic: string;
  /** The acceptance test: "Today, when I ___, I have to ___. After this change, I can ___." */
  promise?: string;
}

/**
 * One automatic repair turn (ADR 0028): the runner sends a conflict with main, a red local
 * check or a guardrail miss back to the same agent conversation instead of holding the run.
 */
export interface AutoRunRepair {
  at: string;
  kind: "conflict" | "checks" | "guardrails" | "proof" | "review" | "result" | "ci";
  /** One plain line for the card ("Resolving conflicts with main in App.tsx"). */
  summary: string;
  /** Set when the repair turn ended. */
  endedAt?: string;
}

/** The run's diff against main so far, committed or not (ADR 0028). */
export interface AutoRunDiff {
  lines: number;
  files: number;
  /** Production code only (ADR 0032 size policy); absent on runs from before it. */
  productionLines?: number;
  productionFiles?: number;
}

/** The proof verdict for the run's latest base and head (ADR 0032). */
export interface AutoRunProof {
  status: ProofStatus;
  at: string;
  base?: string;
  head?: string;
  reason?: string;
  /** Only when proved: the receipt, also saved as `runs/<id>/proof/proof-receipt.json`. */
  receipt?: ProofReceipt;
}

/** The pre-merge review for one head (ADR 0032): only an approval for the PR's head counts. */
export interface AutoRunReview {
  status: "approved" | "blocked" | "not-run";
  head: string;
  at: string;
  reason?: string;
  findings?: ReviewFinding[];
  approval?: ReviewApproval;
  usage?: ReviewerUsage;
}

/** One agent turn's own cost (ADR 0032 slice 3). Tokens are the turn's, never agy's cumulative counters. */
export interface AutoRunTurnUsage {
  stage: "agent" | "repair" | "wrap-up";
  /** Luka's Steer: the turn starts a new attempt budget. */
  steer?: boolean;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  conversationId?: string;
  tokens: TokenCounts;
  toolCalls: number;
  /** agy's cumulative counters when the turn ended, kept to cross-check the sum of steps. */
  reported?: TokenCounts;
  /** The ceiling the turn ran into, if it did. */
  breach?: BudgetBreach;
}

/** The turn running now, refreshed a few seconds apart, for the board and the card. */
export interface AutoRunTurnNow {
  stage: "agent" | "repair" | "wrap-up";
  steer?: boolean;
  startedAt: string;
  tokens: TokenCounts;
  toolCalls: number;
  ceilings: StageCeilings;
}

export interface AutoRunUsage {
  /** Finished agent turns, oldest first. */
  turns: AutoRunTurnUsage[];
  /** All turns added up. */
  total: TokenCounts;
  toolCalls: number;
  now?: AutoRunTurnNow;
}

/** A stage went over a ceiling, and what the runner made of the run (`budget.ts`, `triageBreach`). */
export interface AutoRunBreach extends BudgetBreach {
  triage: "released" | "held" | "wrap-up" | "continued";
  /** The runner's one-line reason for the triage. */
  why: string;
  /** Where the stage's budget went (`UsageMeter.autopsy`). */
  autopsy?: string;
}

/** The fixer pack the agent started from (ADR 0032 slice 3, report R3), sized with 4 characters per token. */
export interface AutoRunPackInfo {
  /** The task part of the prompt: the finding block and the pack. */
  taskTokens: number;
  /** Everything else in the prompt (the instructions), which is the same for every run. */
  staticTokens: number;
  /** Source files the pack points at, best first. */
  files: string[];
  test?: string;
  decisions: string[];
}

export interface AutoRunRevert {
  status: "running" | "merged" | "ready" | "failed";
  at: string;
  prUrl?: string;
  mergeCommit?: string;
  reasons?: string[];
}

/** The finding a run claimed from the queue (ADR 0032, slice 2) and its fencing token. */
export interface AutoRunFinding {
  id: number;
  fence: number;
  title: string;
  route?: string;
}

/** One completed GitHub CI check execution observed on a PR head (ADR 0032 slice 6, R10). */
export interface AutoRunCiExecution {
  head: string;
  name: string;
  conclusion?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  wallMs: number;
  /** Whole Linux runner minutes billed by GitHub (rounded up per job execution). */
  billedMinutes: number;
  source: "check_run" | "wait_fallback";
}

/** Per-run fix, proof, merge-train, and CI timing metrics (ADR 0032 slice 6, R10). */
export interface AutoRunTiming {
  /** Wall ms spent outside the merge train producing/repairing a candidate (F). */
  fixMs: number;
  /** Cumulative ms spent running verifyProof across base/head pairs. */
  proofMs: number;
  /** Number of verifyProof runs executed. */
  proofRuns: number;
  /** Wall ms spent waiting behind earlier runs in the publish queue before acquiring the train. */
  trainWaitMs: number;
  /** Occupied merge-train service ms from acquiring the publish lock through publish/CI/review/merge (T, includes retries). */
  trainServiceMs: number;
  /** Wall ms spent waiting inside waitForCi. */
  ciWaitMs: number;
  /** Total PR CI check executions recorded across pushes and rebases. */
  ciExecutions: number;
  /** Main-branch post-merge CI check executions triggered when merged (0 or 1). */
  mainCiExecutions: number;
  /** Summed wall ms of PR CI check executions. */
  ciWallMs: number;
  /** Billed whole GitHub Actions minutes across PR check executions. */
  ciBilledMinutes: number;
  /** Number of times this run entered the publish train lock. */
  publishAttempts: number;
  /** Highest queue position seen when entering publish (1 = immediate, 2+ = waited behind earlier run). */
  maxQueueDepth?: number;
  /** Individual PR check executions recorded per pushed head. */
  ciChecks?: AutoRunCiExecution[];
}

export function emptyTiming(): AutoRunTiming {
  return {
    fixMs: 0,
    proofMs: 0,
    proofRuns: 0,
    trainWaitMs: 0,
    trainServiceMs: 0,
    ciWaitMs: 0,
    ciExecutions: 0,
    mainCiExecutions: 0,
    ciWallMs: 0,
    ciBilledMinutes: 0,
    publishAttempts: 0
  };
}

export interface AutoRunRecord {
  id: string;
  slot: number;
  /** Runs from before the finding queue had a fixed lane per slot (ADR 0026). */
  lane?: string;
  /** What the run works on (ADR 0032, slice 2). */
  finding?: AutoRunFinding;
  startedAt: string;
  finishedAt?: string;
  status: AutoRunStatus;
  phase?: AutoRunPhase;
  branch?: string;
  worktree?: string;
  title?: string;
  notice?: string;
  prUrl?: string;
  mergeCommit?: string;
  reasons?: string[];
  log?: string;
  /** Dry runs never push and don't count against the daily cap. */
  dryRun?: boolean;
  /** Open the PR but never merge it. */
  noMerge?: boolean;
  /** The hub thread that shows this run (ADR 0027). */
  threadId?: string;
  /** agy's conversation id, for steering with `--conversation`. */
  conversationId?: string;
  claim?: AutoRunClaim;
  /** Paths the agent changed, newest last (capped). */
  filesTouched?: string[];
  /** The process that drives this run: the hub, or the CLI fallback. */
  owner?: { pid: number; kind: "hub" | "cli" };
  /** agy's process group while the agent works; cleared when it exits. */
  agentPid?: number;
  /** Runs started together (one Start or one launchd tick). */
  batchId?: string;
  steers?: { at: string; message: string }[];
  /** Automatic repair turns, oldest first (ADR 0028). */
  repairs?: AutoRunRepair[];
  /** Live size of the change against the guardrail budget (ADR 0028). */
  diff?: AutoRunDiff;
  revert?: AutoRunRevert;
  proof?: AutoRunProof;
  review?: AutoRunReview;
  /** The model and effort the run's agent turns used, so a later high/medium comparison can group by them. */
  model?: string;
  effort?: string;
  /** Tokens and tool calls per agent turn, and the turn running now (ADR 0032 slice 3). */
  usage?: AutoRunUsage;
  /** Set when a stage went over a ceiling. */
  breach?: AutoRunBreach;
  /** The account's Gemini quota when the run started and when it ended (account-wide readings). */
  quota?: { before?: QuotaReading; after?: QuotaReading };
  /** Claude's quota windows around the pre-merge review (account-wide readings). */
  claudeQuota?: { before?: QuotaReading; after?: QuotaReading };
  /** What the agent was handed besides the finding. */
  pack?: AutoRunPackInfo;
  /** Fix, proof, merge-train wait/service, and CI job timing (ADR 0032 slice 6, R10). */
  timing?: AutoRunTiming;
  /** When Luka last looked at this finished run (clears "needs you"). */
  seenAt?: string;
  /** The one move to another seat at a quota wall (ADR 0057, slice e). `slot` is the seat it is on now. */
  failover?: AutoRunFailover;
  /** A quota wall ended the run with no seat to move to. */
  stranded?: AutoRunStranded;
  /**
   * How the run ended, as one value and one sentence (ADR 0065). The runner writes it with the
   * final status; rows from before read through `endOf` in endings.ts.
   */
  end?: AutoRunEnd;
  /** What is better now, in one short line (the agent's `line`, or its title shortened). */
  line?: string;
  /** Explicit per-job agent/model/effort pick when Luka chose one (ADR 0065). */
  picked?: JobPick;
  /** Before and after in `runs/<id>/pictures`; null when the change shows nowhere; absent when nobody looked. */
  pictures?: (PictureInfo & { at: string }) | null;
  /** The normal thread Luka took the job into ("Fix it in a thread"). */
  handoff?: { threadId: string; at: string };
}

/** A run moved to another seat in the same worktree, once, at a quota wall. */
export interface AutoRunFailover {
  at: string;
  from: number;
  to: number;
  /** Why it moved, in one sentence: whose limit was reached. */
  reason: string;
  /**
   * What happened to the work in progress. `committed`: one commit on the run's branch, not
   * pushed. `uncommitted`: left in the worktree, because the branch had no commit yet and the
   * first commit must be the red test alone. `none`: nothing had changed.
   */
  wip: "committed" | "uncommitted" | "none";
  commit?: string;
}

/** Why a run stopped at a quota wall for good, and the restart that waits for the reset. */
export interface AutoRunStranded {
  at: string;
  /** Why no seat took over, in one sentence. */
  why: string;
  /** The reset clock's job that starts one run after the earliest reset. */
  restartJobId?: string;
  /** Why no restart waits, in one sentence. */
  restartRefused?: string;
}

interface LedgerFile {
  runs: AutoRunRecord[];
  pausedUntil: Record<string, string>;
  /** Why each account is paused: Google pushed back, or Luka paused it. */
  pauseReasons?: Record<string, "quota" | "luka">;
  settings?: { cap?: number; seatOrder?: number[]; codexSeat?: boolean; paused?: boolean };
}

export function emptyUsage(): AutoRunUsage {
  return { turns: [], total: { ...NO_TOKENS }, toolCalls: 0 };
}

/** The run's usage with one more finished turn added (and no turn running). */
export function withTurn(usage: AutoRunUsage | undefined, turn: AutoRunTurnUsage): AutoRunUsage {
  const turns = [...(usage?.turns ?? []), turn];
  return {
    turns,
    total: turns.reduce((sum, t) => addTokens(sum, t.tokens), { ...NO_TOKENS }),
    toolCalls: turns.reduce((n, t) => n + t.toolCalls, 0)
  };
}

/** What the current attempt has spent: the turns since Luka's last steer, repairs included. */
export function attemptSpent(usage: AutoRunUsage | undefined): TokenCounts {
  const turns = usage?.turns ?? [];
  let from = 0;
  turns.forEach((t, i) => {
    if (t.steer) from = i;
  });
  return turns.slice(from).reduce((sum, t) => addTokens(sum, t.tokens), { ...NO_TOKENS });
}

export const DEFAULT_DAILY_CAP = 12;
export const MAX_DAILY_CAP = 15;
const MAX_KEPT_RUNS = 500;
const MAX_FILES_TOUCHED = 60;

export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function isValidCap(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_DAILY_CAP;
}

export class AutoRunLedger {
  private readonly events = new EventEmitter();
  private cached: { mtimeMs: number; size: number; data: LedgerFile } | null = null;

  constructor(
    readonly file: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  subscribe(fn: () => void): () => void {
    this.events.on("change", fn);
    return () => this.events.off("change", fn);
  }

  private read(): LedgerFile {
    try {
      const st = fs.statSync(this.file);
      if (this.cached && this.cached.mtimeMs === st.mtimeMs && this.cached.size === st.size) {
        return structuredClone(this.cached.data);
      }
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<LedgerFile>;
      const data: LedgerFile = {
        runs: Array.isArray(parsed.runs) ? parsed.runs : [],
        pausedUntil: parsed.pausedUntil ?? {},
        pauseReasons: parsed.pauseReasons ?? {},
        settings: parsed.settings ?? {}
      };
      this.cached = { mtimeMs: st.mtimeMs, size: st.size, data: structuredClone(data) };
      return data;
    } catch {
      this.cached = null;
      return { runs: [], pausedUntil: {}, pauseReasons: {}, settings: {} };
    }
  }

  private write(data: LedgerFile): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const pruned: LedgerFile = { ...data, runs: data.runs.slice(-MAX_KEPT_RUNS) };
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(pruned, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    try {
      const st = fs.statSync(this.file);
      this.cached = { mtimeMs: st.mtimeMs, size: st.size, data: structuredClone(pruned) };
    } catch {
      this.cached = null;
    }
    this.events.emit("change");
  }

  runs(): AutoRunRecord[] {
    return this.read().runs;
  }

  get(id: string): AutoRunRecord | undefined {
    return this.read().runs.find((r) => r.id === id);
  }

  /** Runs started on the local day of `now`, dry runs included. */
  startedToday(): AutoRunRecord[] {
    const today = localDay(this.now());
    return this.read().runs.filter((r) => localDay(new Date(r.startedAt)) === today);
  }

  /** Runs started on the given local days (newest first). */
  startedOn(days: string[]): AutoRunRecord[] {
    const set = new Set(days);
    return this.read()
      .runs.filter((r) => set.has(localDay(new Date(r.startedAt))))
      .reverse();
  }

  /** Every real run counts against the cap, whatever its status; dry runs don't. */
  remainingToday(cap: number): number {
    return Math.max(0, cap - this.startedToday().filter((r) => !r.dryRun).length);
  }

  /** Luka's cap from the app, when he set one. */
  capSetting(): number | undefined {
    const cap = this.read().settings?.cap;
    return isValidCap(cap) ? cap : undefined;
  }

  setCap(cap: number): void {
    if (!isValidCap(cap)) throw new Error(`The cap must be a whole number from 0 to ${MAX_DAILY_CAP}.`);
    const data = this.read();
    data.settings = { ...data.settings, cap };
    this.write(data);
  }

  /** Luka's own seat order, when he set one (`seatOrder` in lanes.ts fills in the rest). */
  seatOrderSetting(): number[] | undefined {
    const order = this.read().settings?.seatOrder;
    return Array.isArray(order) ? order.filter((slot) => typeof slot === "number") : undefined;
  }

  setSeatOrder(order: readonly number[]): void {
    const data = this.read();
    data.settings = { ...data.settings, seatOrder: [...order] };
    this.write(data);
  }

  /** Luka's global Pause switch for self-starting dispatch (ADR 0065). */
  paused(): boolean {
    return this.read().settings?.paused === true;
  }

  setPaused(on: boolean): void {
    const data = this.read();
    data.settings = { ...data.settings, paused: on };
    this.write(data);
  }

  /** The Codex seat's switch. Off unless Luka turned it on. */
  codexSeat(): boolean {
    return this.read().settings?.codexSeat === true;
  }

  setCodexSeat(on: boolean): void {
    const data = this.read();
    data.settings = { ...data.settings, codexSeat: on };
    this.write(data);
  }

  start(record: Omit<AutoRunRecord, "startedAt" | "status">): AutoRunRecord {
    const data = this.read();
    const run: AutoRunRecord = { ...record, startedAt: this.now().toISOString(), status: "running" };
    data.runs.push(run);
    this.write(data);
    return run;
  }

  update(id: string, patch: Partial<AutoRunRecord>): AutoRunRecord | undefined {
    const data = this.read();
    const run = data.runs.find((r) => r.id === id);
    if (!run) return undefined;
    Object.assign(run, patch);
    for (const key of Object.keys(patch) as (keyof AutoRunRecord)[]) {
      if (patch[key] === undefined) delete run[key];
    }
    if (patch.status && patch.status !== "running") {
      if (!run.finishedAt) run.finishedAt = this.now().toISOString();
      delete run.phase;
      delete run.agentPid;
    }
    if (patch.status === "running") {
      delete run.finishedAt;
      // A steer puts a finished run back to work: its old ending no longer holds.
      if (!("end" in patch)) delete run.end;
    }
    this.write(data);
    return run;
  }

  /** Adds paths the agent touched, keeping order and the newest ones. */
  addFilesTouched(id: string, files: string[]): AutoRunRecord | undefined {
    const run = this.get(id);
    if (!run) return undefined;
    const list = (run.filesTouched ?? []).filter((f) => !files.includes(f));
    list.push(...files);
    return this.update(id, { filesTouched: list.slice(-MAX_FILES_TOUCHED) });
  }

  markSeen(ids: string[]): void {
    if (ids.length === 0) return;
    const data = this.read();
    const at = this.now().toISOString();
    let changed = false;
    for (const run of data.runs) {
      if (ids.includes(run.id) && !run.seenAt && run.status !== "running") {
        run.seenAt = at;
        changed = true;
      }
    }
    if (changed) this.write(data);
  }

  pausedUntil(slot: number): Date | null {
    const iso = this.read().pausedUntil[String(slot)];
    if (!iso) return null;
    const until = new Date(iso);
    return until.getTime() > this.now().getTime() ? until : null;
  }

  /** Lifts every pause Luka set on one account; a pause after a used-up limit stays. */
  resumeHandPaused(): void {
    for (const slot of Object.keys(this.read().pausedUntil).map(Number)) if (this.pauseReason(slot) === "luka") this.resume(slot);
  }

  pauseReason(slot: number): "quota" | "luka" | null {
    if (!this.pausedUntil(slot)) return null;
    return this.read().pauseReasons?.[String(slot)] ?? "quota";
  }

  pause(slot: number, hours = 24, reason: "quota" | "luka" = "quota"): Date {
    const data = this.read();
    const until = new Date(this.now().getTime() + hours * 3_600_000);
    data.pausedUntil[String(slot)] = until.toISOString();
    data.pauseReasons = { ...data.pauseReasons, [String(slot)]: reason };
    this.write(data);
    return until;
  }

  resume(slot: number): void {
    const data = this.read();
    delete data.pausedUntil[String(slot)];
    if (data.pauseReasons) delete data.pauseReasons[String(slot)];
    this.write(data);
  }
}
