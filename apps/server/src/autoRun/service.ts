import type { EditingTurn, EditingTurns } from "../editingTurns.js";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  appendProgressText,
  finalTurnText,
  type AgentActivityItem,
  type AgentAdapter,
  type AgentEvent,
  type FileChangeSummary,
  type GitIdentity
} from "@luka-ai-hub/core";
import type { AccountsService } from "../accounts.js";
import { describeStep } from "../btw.js";
import type { HubDatabase } from "../db.js";
import { createRunNarrator, type RunNarratorController } from "../narrator.js";
import { upsertRunActivity, type RunManager } from "../runs.js";
import { hubLink, type PushMessage, type PushOpen, type PushSender } from "../watch/push.js";
import type { AgentTurn } from "./agentTurn.js";
import { AUTO_RUN_MODEL_LABEL, SIZE_LIMITS, type SizeLimits } from "./guardrails.js";
import { isAgyAccountSlot } from "../agyAccounts.js";
import type { QuotaJob } from "../quotaClock.js";
import { AutoRunDispatcher, type AutoRunWaitingView, type WakeReason } from "./dispatcher.js";
import { readRestartPayload, restartView, restartWindow, type RestartPayload, type RestartView, type SeatWindows } from "./failover.js";
import { AUTO_RUN_SLOTS, CLAUDE_SLOT, CODEX_SLOT, SEAT_ORDER, laneEngine, laneLabel, seatOrderProblem } from "./lanes.js";
import { STAGE_BUDGETS } from "./budget.js";
import { MIN_QUOTA_HEADROOM, claudeRoom, quotaRoom, readingFromAgyGroups, readingFromClaudeSnapshot, readingFromCodexSnapshot, type QuotaDeltaStatus, type QuotaReading } from "./quota.js";
import { DEFAULT_DAILY_CAP, FINAL_STATUSES, isValidCap, localDay, type AutoRunRecord } from "./ledger.js";
import { END_RULES, endOf, endView, runAgent, type AutoRunEndKind, type AutoRunEndView, type RunAgentView } from "./endings.js";
import { buildPage, fixDraft, type AutoRunPage } from "./page.js";
import { findingLabel, jobTitle, MAX_NOTE, SHORT_TITLE_MAX, type Finding, type FindingStatus, type JobPick } from "./findings.js";
import { buildGlance, type AutoRunGlance } from "./glance.js";
import {
  VERDICT_LABELS,
  ageDaysSince,
  isMatureMerge,
  type AutoRunCohortSummary,
  type FindingOutcomeRecord,
  type OutcomeStage,
  type OutcomeVerdict,
  type VerdictCandidate
} from "./outcomes.js";
import { syncAutoRunOutcomeToRetro } from "../retro.js";
import { clipWords } from "./prompt.js";
import type { ReviewerReply, ReviewerUsage } from "./review.js";
import {
  AutoRunner,
  RunnerError,
  START_STEPS,
  phaseWords,
  type BatchStart,
  type ClaudeLane,
  type EngineLane,
  type QaSweep,
  type Shell,
  type StartReason,
  type StartStepId,
  type StartStepReport,
  type TurnSink
} from "./runner.js";

const REVIEW_TIMEOUT_MS = STAGE_BUDGETS.review.timeMs;

/**
 * The auto-run supervisor's server side (ADR 0027). Owns the `AutoRunner` inside the hub,
 * so the app can start, stop, steer, pause and revert runs, and keeps one hidden hub
 * thread per run: every agy turn is registered in the hub's `RunManager` with that
 * thread's id, so opening the thread shows the live activity, the narrator and `/btw`
 * like any other run. State goes to the app as small snapshots over SSE.
 */

export interface AutoRunServiceOptions {
  repoDir: string;
  stateDir: string;
  /** Captures and the writer slot of every turn (ADR 0058, slice 3). */
  editing?: EditingTurns;
  agyBin: string;
  agyMode?: string;
  db: HubDatabase;
  runs: RunManager;
  /** The hub workspace of the repo the runs improve (registered on first use). */
  ensureWorkspace: () => { id: string; name: string } | null;
  /** Luka's personal git identity; refuses the start when it can't be resolved. */
  resolveGitIdentity: () => Promise<GitIdentity>;
  /** Antigravity for the plain-language narrator (Hydrogen low), only while Luka watches. */
  narratorAdapter?: () => AgentAdapter | undefined;
  /** The Claude adapter for the fail-closed pre-merge review (ADR 0032); without it nothing merges on its own. */
  claudeReviewAdapter?: () => AgentAdapter | undefined;
  /** How long one review may take (default 10 minutes). */
  reviewTimeoutMs?: number;
  accounts?: AccountsService;
  push?: PushSender;
  /** The hub's Tailscale URL, for push links (HUB_PUBLIC_URL). */
  publicUrl?: string;
  /** Open links go to the LukaHub app or the browser (HUB_PUSH_OPEN). */
  pushOpen?: PushOpen;
  /** AUTO_RUN_DAILY_CAP; the app's own setting wins. */
  defaultCap?: number;
  ciPollMs?: number;
  agentTimeoutMs?: number;
  shell?: Shell;
  agentTurn?: AgentTurn;
  /** The Claude lane's engine (ADR 0053); its quota comes from `accounts`. Unset: no Claude lane. */
  claudeLane?: Omit<ClaudeLane, "quota">;
  /**
   * The Codex seat's engine (ADR 0057, slice e); its quota comes from `accounts`. It is a
   * seat only while Luka's switch is on. Unset: this hub has no Codex, and the switch says so.
   */
  codexLane?: Omit<EngineLane, "quota">;
  now?: () => Date;
  log?: (message: string) => void;
  /** Writes a job's short title with a fast model; resolves to it, or null when the first words stay (ADR 0065). */
  nameJob?: (id: number, note: string) => Promise<string | null>;
  /** Throttle for state snapshots (ms). */
  changeThrottleMs?: number;
  /** Let the QA kit look at main when it moved (ADR 0032, slice 2; default true). */
  qaSweep?: boolean;
  /**
   * AUTO_RUN_FORCE_DRY_RUN: every start from this hub is a dry run, whatever the request says.
   * For a scratch hub that rehearses the supervisor; nothing is pushed and the cap is not used.
   */
  forceDryRun?: boolean;
  /** Enables self-starting job dispatch once `start()` has run (ADR 0065 slice 2; default true). */
  autoDispatch?: boolean;
  /** Backoff pauses in ms for dispatcher-level GitHub retries (Row 16). */
  githubBackoffMs?: number[];
  /** Backoff pauses in ms for inline GitHub retries inside publish() (Row 16). */
  githubRetryDelaysMs?: number[];
}

export interface AutoRunNow {
  text: string;
  source: "narrator" | "step" | "phase";
  at: string;
}

/** A screenshot the run left in its run folder (ADR 0028): its visual receipt. */
export interface AutoRunShot {
  file: string;
  width?: number;
  theme?: "light" | "dark";
}

export interface AutoRunView extends Omit<AutoRunRecord, "owner" | "agentPid" | "log" | "worktree" | "end"> {
  /**
   * How it ended (ADR 0065): one value, one sentence, where it belongs and the one thing Luka
   * can do. The server decides it; a view draws it and never reads `status` and `reasons` for it.
   * Null while the run is going.
   */
  end: AutoRunEndView | null;
  /** The agent and model this run really ran on. */
  agent: RunAgentView;
  /** The job in at most 40 characters, for a list. */
  jobTitle?: string;
  day: "today" | "yesterday" | "earlier";
  /** This hub drives it, so Stop and Steer work. */
  live: boolean;
  /** Another process (the CLI fallback) drives it: read-only here. */
  external: boolean;
  hasWorktree: boolean;
  /** The hub run streaming the current agy turn, if any. */
  hubRunId?: string;
  now?: AutoRunNow;
  canStop: boolean;
  canSteer: boolean;
  canDiscard: boolean;
  canRevert: boolean;
  needsYou: boolean;
  /** In the publish queue: 1 is publishing now, 2 is next (ADR 0028). */
  queuePosition?: number;
  /** The repair turn running now, in one line. */
  repairing?: string;
  /** Screenshots in the run folder, served by `/api/auto-runs/:id/shots/:file`. */
  shots?: AutoRunShot[];
  /** The job page, line by line (ADR 0065, slice 4). */
  page?: AutoRunPage;
  /** Joined outcome, exposures, active owner time and quota deltas (ADR 0032 slice 5). */
  outcome?: AutoRunOutcomeView;
  /** A run that stopped at a quota wall with no seat to move to: the restart that waits, or why none does. */
  restart?: RestartView;
}

export interface AutoRunOutcomeView {
  findingId: number;
  stage: OutcomeStage;
  exposures: number;
  activeOwnerMs: number;
  verdict: OutcomeVerdict | null;
  verdictLabel: string | null;
  verdictAt: string | null;
  verdictVia: "receipt" | "brief" | "override" | null;
  partialReversal: boolean;
  mature: boolean;
  ageDays: number;
  qgPoints: number | null;
  qgStatus: QuotaDeltaStatus;
  qcPoints: number | null;
  qcStatus: QuotaDeltaStatus;
  claudeUsage?: { input: number; output: number; cacheRead: number; durationMs: number };
  timing?: {
    fixMs: number;
    proofMs: number;
    proofRuns: number;
    trainWaitMs: number;
    trainServiceMs: number;
    ciWaitMs: number;
    ciExecutions: number;
    mainCiExecutions: number;
    ciWallMs: number;
    ciBilledMinutes: number;
  };
}

export interface AutoRunCohortView {
  summary: AutoRunCohortSummary;
  awaitingVerdict: VerdictCandidate[];
}

function quotaView(r: QuotaReading | undefined, slot: number, now: Date): AutoRunAccountView["quota"] {
  if (!r) return null;
  const { blocking } = laneEngine(slot).agent === "antigravity" ? quotaRoom(r, MIN_QUOTA_HEADROOM, now) : claudeRoom(r, now);
  if (blocking) {
    const resetsAt = r.windows.find((w) => w.window === blocking.window)?.resetsAt ?? null;
    return {
      at: r.at,
      headroomPercent: Math.round(blocking.left * 100),
      limiting: blocking.window,
      resetsAt,
      belowMinimum: true,
      neededPercent: Math.round(blocking.min * 100)
    };
  }
  const active = r.windows.filter((w) => !w.resetsAt || !(Date.parse(w.resetsAt) <= now.getTime()));
  let limiting = r.limiting;
  let left = r.headroom;
  let resetsAt = r.windows.find((w) => w.window === limiting)?.resetsAt ?? null;
  if (active.length > 0) {
    let minLeft = 1;
    let minWindow: QuotaReading["limiting"] = null;
    for (const w of active) {
      const wLeft = 1 - w.usedFraction;
      if (minWindow === null || wLeft < minLeft) {
        minLeft = wLeft;
        minWindow = w.window;
      }
    }
    limiting = minWindow;
    left = minLeft;
    resetsAt = active.find((w) => w.window === limiting)?.resetsAt ?? null;
  } else if (resetsAt !== null && Date.parse(resetsAt) <= now.getTime()) {
    left = 1;
    resetsAt = null;
  }
  return {
    at: r.at,
    headroomPercent: Math.round(left * 100),
    limiting,
    resetsAt,
    belowMinimum: false,
    neededPercent: MIN_QUOTA_HEADROOM * 100
  };
}

export interface AutoRunAccountView {
  slot: number;
  label: string;
  email: string | null;
  signedIn: boolean;
  /** The finding the account's live run claimed (ADR 0032, slice 2). */
  finding: { id: number; label: string; title: string } | null;
  pausedUntil: string | null;
  pauseReason: "quota" | "luka" | null;
  liveRunId: string | null;
  /** The newest quota reading for the auto-run model (slice 3): what is left in the limiting window. */
  quota: { at: string; headroomPercent: number; limiting: "5h" | "week" | null; resetsAt: string | null; belowMinimum: boolean; neededPercent: number } | null;
}

/** One line of the start checklist. */
export interface AutoRunStartStep {
  id: StartStepId;
  status: "pending" | "ok" | "failed";
  detail?: string;
}

/**
 * What the last Start click did: the checks as they tick, then the runs it started or the
 * reason each seat did not. Kept in memory only; the next Start replaces it.
 */
export interface AutoRunStartView {
  at: string;
  status: "checking" | "done";
  /** Set when Luka tapped Run on one finding. */
  findingId?: number;
  steps: AutoRunStartStep[];
  reasons: StartReason[];
  runIds: string[];
}

/** Where the next single run would go, or why no seat can take it. */
export type AutoRunNextSeat = { slot: number } | { slot: null; reason: string };

type SeatFacts = Pick<AutoRunAccountView, "slot" | "label" | "signedIn" | "pausedUntil" | "liveRunId" | "quota">;

function seatBlock(a: SeatFacts): string | null {
  if (!a.signedIn) return "is not signed in";
  if (a.pausedUntil) return "is paused";
  if (a.liveRunId) return "is working";
  if (a.quota?.belowMinimum) return "is low on quota";
  return null;
}

/**
 * The seat a single run goes to: the first in `order` that is signed in, not paused, not
 * working and not under its minimum on the last reading. The start reads the quota again,
 * so this is what the sheet promises, not the gate.
 */
export function nextSeat(accounts: readonly SeatFacts[], order: readonly number[] = SEAT_ORDER): AutoRunNextSeat {
  const seats = order.map((slot) => accounts.find((a) => a.slot === slot)).filter((a): a is SeatFacts => Boolean(a));
  const free = seats.find((a) => seatBlock(a) === null);
  if (free) return { slot: free.slot };
  if (seats.length === 0) return { slot: null, reason: "No seat is set up on this hub." };
  return { slot: null, reason: `No seat is free: ${seats.map((a) => `${a.label} ${seatBlock(a)}`).join(", ")}.` };
}

/**
 * Whether the QA kit should look at main now. Never while a run is live or the kill switch
 * is on, and only when main moved since the last sweep; a failed sweep of the same main is
 * tried again only when Luka's own Start found the queue empty.
 */
export function sweepDue(i: { last: QaSweep | null; sha: string; live: boolean; killSwitch: boolean; retryFailed?: boolean }): boolean {
  if (i.killSwitch || i.live || !i.sha) return false;
  if (!i.last) return true;
  if (i.last.status === "running") return false;
  if (i.last.sha !== i.sha) return true;
  return i.last.status === "failed" && i.retryFailed === true;
}

export interface AutoRunState {
  enabled: true;
  at: string;
  killSwitch: boolean;
  cap: number;
  capSource: "app" | "env" | "default";
  usedToday: number;
  /** The size policy's limits, for the budget meter (guardrails.ts, ADR 0032). */
  limits: SizeLimits;
  accounts: AutoRunAccountView[];
  /** Today's and yesterday's runs (plus any still running), newest first. */
  runs: AutoRunView[];
  /** The finding queue the runs claim from (ADR 0032, slice 2). */
  findings: AutoRunFindingsView;
  /** The QA kit's last sweep of main, or the one running now. */
  sweep: QaSweep | null;
  /** The last Start click: its checklist, then its runs or its reasons. Null before the first one. */
  start: AutoRunStartView | null;
  /** Where "Run next" would go. */
  nextSeat: AutoRunNextSeat;
  /** The Codex seat's switch (ADR 0057, slice e): off unless Luka turned it on. `accounts` is already in the chain's order. */
  codexSeat: { available: boolean; on: boolean };
  /** Every start on this hub is a dry run (AUTO_RUN_FORCE_DRY_RUN). */
  dryRunOnly?: true;
  /** Global Pause for self-starting runs (running jobs finish; new jobs wait). True too while the STOP file is there. */
  paused: boolean;
  /** The card under the pill, line by line (ADR 0065, look B). */
  glance: AutoRunGlance;
  /** Plain-language reason queued jobs are waiting right now (ADR 0065). */
  waiting: AutoRunWaitingView | null;
  /** Cohort K14 yield, quota/attention denominators and pending verdicts (ADR 0032 slice 5). */
  outcomes?: AutoRunCohortView;
}

/** A finding as the supervisor lists it. */
export interface AutoRunFindingView {
  id: number;
  label: string;
  title: string;
  route: string | null;
  source: Finding["source"];
  status: FindingStatus;
  proofKind: Finding["proofKind"];
  score: number;
  frequency: number;
  outcome: string | null;
  claimSlot: number | null;
  updatedAt: string;
  /** At most 40 characters, for a list. */
  shortTitle: string;
  /** How its last run ended; null while it is queued for the first time or running. */
  end: AutoRunEndKind | null;
  /** Explicit per-job agent/model/effort pick when Luka chose one. */
  pick: JobPick | null;
  /** False for unapproved `qa-kit` sweep finds until Luka approves them. */
  autoStart: boolean;
}

export interface AutoRunFindingsView {
  queued: number;
  /** Queued, but only a browser proof can show them (slice 4). */
  waitingForBrowser: number;
  needsLuka: number;
  /** Claimed or building now. */
  claimed: number;
  resolved: number;
  /** The next ones the runs would claim, then what waits for Luka. */
  next: AutoRunFindingView[];
  needsYou: AutoRunFindingView[];
  /** Findings spotted by the hub's QA sweep waiting for Luka to accept (`Fix`). */
  qaFound: AutoRunFindingView[];
}

export function findingView(f: Finding): AutoRunFindingView {
  return {
    id: f.id,
    label: findingLabel(f.id),
    title: f.title,
    route: f.route,
    source: f.source,
    status: f.status,
    proofKind: f.proofKind,
    score: f.score,
    frequency: f.frequency,
    outcome: f.outcome,
    claimSlot: f.claimSlot,
    updatedAt: f.updatedAt,
    shortTitle: jobTitle(f),
    end: f.end,
    pick: f.pick,
    autoStart: f.autoStart
  };
}

export const AUTO_RUN_PHASE_LABEL: Record<NonNullable<AutoRunRecord["phase"]>, string> = {
  preparing: "Getting ready",
  building: "Building",
  checking: "Running the checks",
  publishing: "Publishing",
  "waiting-ci": "Waiting for CI",
  reviewing: "Claude is reviewing the whole diff",
  merging: "Merging"
};

function yesterdayOf(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
}

function prNumber(url?: string): string | null {
  return url?.match(/\/pull\/(\d+)/)?.[1] ?? null;
}

const execFileAsync = promisify(execFile);

/**
 * What the run changed against main, committed or not: agents commit as they go, so the
 * working-tree status alone would show nothing on a finished turn.
 */
export async function branchChanges(worktree: string): Promise<FileChangeSummary[] | undefined> {
  const git = async (args: string[]) => (await execFileAsync("git", args, { cwd: worktree, timeout: 15_000, maxBuffer: 4 * 1024 * 1024 })).stdout;
  try {
    const base = (await git(["merge-base", "origin/main", "HEAD"])).trim();
    const [numstat, names, untracked] = await Promise.all([
      git(["diff", "--numstat", "--no-renames", base]),
      git(["diff", "--name-status", "--no-renames", base]),
      git(["ls-files", "--others", "--exclude-standard"])
    ]);
    const status = new Map<string, FileChangeSummary["status"]>();
    for (const line of names.split("\n")) {
      const [code, file] = line.split("\t");
      if (code && file) status.set(file, (["M", "A", "D"].includes(code[0]!) ? code[0] : "M") as FileChangeSummary["status"]);
    }
    const out: FileChangeSummary[] = [];
    for (const line of numstat.split("\n")) {
      const [add, del, file] = line.split("\t");
      if (!file) continue;
      out.push({ path: file, status: status.get(file) ?? "M", staged: false, unstaged: false, untracked: false, additions: Number(add) || 0, deletions: Number(del) || 0 });
    }
    for (const file of untracked.split("\n").filter(Boolean)) {
      out.push({ path: file, status: "?", staged: false, unstaged: true, untracked: true, additions: 0, deletions: 0 });
    }
    return out.slice(0, 200);
  } catch {
    return undefined;
  }
}

const MUTATING_TOOL = /write|replace|edit|create|delete|remove|move|rename|patch|run_command|commit|^bash$/i;

/** A screenshot file name the shots route will serve: plain, PNG, no path parts. */
export const SHOT_FILE = /^[a-z0-9][a-z0-9._-]{0,90}\.png$/i;

/** `home-390-dark.png` → width 390, dark (the QA kit's naming). */
function describeShot(file: string): AutoRunShot {
  const m = file.match(/-(\d{3,4})-(light|dark)(?:-reduced)?\.png$/i);
  return m ? { file, width: Number(m[1]), theme: m[2].toLowerCase() as "light" | "dark" } : { file };
}

/** Phone widths first, then the desktop, dark before light: the phone is where Luka reads. */
function shotOrder(a: AutoRunShot, b: AutoRunShot): number {
  const w = (s: AutoRunShot) => (s.width ? (s.width < 700 ? s.width : 10_000 + s.width) : 99_999);
  return w(a) - w(b) || (a.theme === b.theme ? a.file.localeCompare(b.file) : a.theme === "dark" ? -1 : 1);
}

export class AutoRunService {
  readonly runner: AutoRunner;
  readonly dispatcher: AutoRunDispatcher;
  private readonly now: () => Date;
  private readonly listeners = new Set<(state: AutoRunState) => void>();
  /** autoRunId → the hub run streaming its current agy turn. */
  private readonly turns = new Map<string, { hubRunId: string }>();
  /** autoRunId → when its agent last thought or used a tool (the "now" line's clock). */
  private readonly stepAt = new Map<string, number>();
  private changeTimer: NodeJS.Timeout | null = null;
  private lastEmit = 0;
  /** Runs that already sent a "needs you" push (no double push in the batch summary). */
  private readonly pushedNeedsYou = new Set<string>();
  private started = false;
  private ledgerUnsubscribe?: () => void;
  /** The last Start click (memory only). */
  private startView: AutoRunStartView | null = null;
  /** A sweep trigger is fetching main: a second trigger does not start another. */
  private sweepStarting = false;

  constructor(private readonly opts: AutoRunServiceOptions) {
    this.now = opts.now ?? (() => new Date());
    this.runner = new AutoRunner({
      repoDir: opts.repoDir,
      stateDir: opts.stateDir,
      agyBin: opts.agyBin,
      agyMode: opts.agyMode,
      gitIdentity: { name: "", email: "" },
      owner: "hub",
      findings: opts.db.findings,
      outcomes: opts.db.outcomes,
      activeLessons: () => {
        const ws = opts.ensureWorkspace();
        return ws ? opts.db.lessonGovernance.listActive(ws.id) : [];
      },
      ...(opts.qaSweep === false ? { qaSweep: false } : {}),
      now: opts.now,
      log: (line) => opts.log?.(`[auto-run] ${line}`),
      reviewer: (req) => this.reviewWithClaude(req),
      ...(opts.shell ? { shell: opts.shell } : {}),
      ...(opts.agentTurn ? { agentTurn: opts.agentTurn } : {}),
      ...(opts.claudeLane ? { claude: { ...opts.claudeLane, quota: () => readingFromClaudeSnapshot(opts.accounts?.claudeQuotaSnapshot()) } } : {}),
      ...(opts.codexLane ? { codex: { ...opts.codexLane, quota: () => readingFromCodexSnapshot(opts.accounts?.codexQuotaSnapshot()) } } : {}),
      ...(opts.ciPollMs ? { ciPollMs: opts.ciPollMs } : {}),
      ...(opts.agentTimeoutMs ? { agentTimeoutMs: opts.agentTimeoutMs } : {}),
      ...(opts.githubRetryDelaysMs ? { githubRetryDelaysMs: opts.githubRetryDelaysMs } : {}),
      hooks: {
        onCreate: (rec) => this.createThread(rec),
        onSweep: () => this.changed(true),
        onChange: (rec) => {
          this.retitle(rec);
          this.changed();
        },
        onTurn: (rec, turn) => this.openTurn(rec, turn),
        onFinish: (rec) => this.finished(rec),
        // A Google seat's reading also tells the reset clock when that account comes back.
        onQuota: (slot, reading) => {
          if (isAgyAccountSlot(slot)) opts.accounts?.recordSeatReading(slot, reading);
        },
        onBatchDone: (batchId, runs) => void this.batchDone(batchId, runs),
        onVerifiedFirstPass: (rec) => {
          if (rec.threadId) {
            const t = this.opts.db.getThread(rec.threadId);
            if (t) {
              this.opts.db.recordLearningSignal({
                workspaceId: t.workspaceId,
                kind: "first_pass_verify",
                signature: `autorun:${rec.id}`
              });
            }
          }
        }
      }
    });
    this.dispatcher = new AutoRunDispatcher({
      runner: this.runner,
      findings: opts.db.findings,
      cap: () => this.cap().cap,
      now: opts.now,
      isDryRun: () => Boolean(this.opts.forceDryRun),
      log: (line) => opts.log?.(line),
      githubBackoffMs: opts.githubBackoffMs,
      onStateChange: () => this.changed(true),
      prepareDispatch: async () => {
        try {
          const identity = await this.opts.resolveGitIdentity();
          this.runner.setGitIdentity(identity);
          return true;
        } catch (err) {
          this.opts.log?.(`[auto-run] dispatch skipped (git identity): ${err instanceof Error ? err.message : String(err)}`);
          return false;
        }
      }
    });
    this.ledgerUnsubscribe = this.runner.ledger.subscribe(() => this.changed());
  }

  /**
   * The review's transport (ADR 0032): Claude, read-only (Sonnet, or Opus for the Claude lane's own changes), in the run's worktree. It
   * only carries the prompt and the answer; the runner builds the manifest and judges the
   * verdict (`review.ts`). Every way it cannot run says why, and none of them approves.
   */
  private async reviewWithClaude(req: { id: string; worktree: string; prompt: string; model?: string }): Promise<ReviewerReply> {
    const claude = this.opts.claudeReviewAdapter?.();
    if (!claude || claude.stub) return { unavailable: "no Claude adapter in this hub" };
    const capacity = this.opts.accounts?.claudeFiveHourLeft();
    if (capacity && capacity.left <= 0) {
      return { unavailable: "Claude has exhausted its 5-hour quota", limit: capacity.resetsAt ? { until: capacity.resetsAt } : {} };
    }
    if (!(await claude.available().catch(() => false))) return { unavailable: "Claude is not available" };
    const model = req.model ?? "sonnet";
    const started = Date.now();
    const before = readingFromClaudeSnapshot(this.opts.accounts?.claudeQuotaSnapshot()) ?? undefined;
    const signal = AbortSignal.timeout(this.opts.reviewTimeoutMs ?? REVIEW_TIMEOUT_MS);
    try {
      const res = await claude.send({
        prompt: req.prompt,
        cwd: req.worktree,
        executionMode: "ask",
        workspaceName: "Luka Hub",
        personaTools: ["read"],
        model,
        effort: "medium",
        signal
      });
      const durationMs = Date.now() - started;
      this.opts.db.recordAgentUsage({
        agent: "claude",
        kind: "autorun_premerge_review",
        model,
        response: res,
        durationMs
      });
      const rawAfter = readingFromClaudeSnapshot(this.opts.accounts?.claudeQuotaSnapshot());
      const after =
        rawAfter && (!before || rawAfter.at !== before.at || Date.parse(rawAfter.at) >= started)
          ? rawAfter
          : undefined;
      const usage: ReviewerUsage = {
        input: res.usage?.inputTokens ?? 0,
        output: res.usage?.outputTokens ?? res.contextUsage?.outputTokens ?? 0,
        ...(res.contextUsage?.cacheReadTokens ? { cacheRead: res.contextUsage.cacheReadTokens } : {}),
        durationMs
      };
      const claudeQuota = before || after ? { ...(before ? { before } : {}), ...(after ? { after } : {}) } : undefined;
      if (signal.aborted) return { timedOut: true, usage, ...(claudeQuota ? { claudeQuota } : {}) };
      if (res.error) {
        const until = this.opts.accounts?.claudeFiveHourLeft()?.resetsAt ?? res.usage?.cooldownUntil;
        const limit = res.usage?.status === "rate_limited" ? { limit: until ? { until } : {} } : {};
        return { error: res.error, usage, ...limit, ...(claudeQuota ? { claudeQuota } : {}) };
      }
      return { text: res.text, usage, ...(claudeQuota ? { claudeQuota } : {}) };
    } catch (err) {
      if (signal.aborted) return { timedOut: true };
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Crash recovery at hub start (ADR 0027): orphaned rows, agy groups and worktrees. */
  async start(): Promise<AutoRunRecord[]> {
    if (this.started) return [];
    this.started = true;
    const recovered = await this.runner.recoverOrphans();
    for (const rec of recovered) {
      if (!rec.worktree) this.clearThreadWorktree(rec);
      if (rec.threadId && this.opts.db.getThread(rec.threadId)) this.addReceipt(rec);
      if (!rec.dryRun) this.syncOutcomeRetro(rec.finding?.id, rec.id);
    }
    for (const rec of this.runner.ledger.runs()) {
      if (rec.status !== "running" && !rec.worktree && rec.threadId) this.clearThreadWorktree(rec);
    }
    if (recovered.length) this.opts.log?.(`[auto-run] recovered ${recovered.length} orphaned run(s) after a restart.`);
    this.changed(true);
    if (this.opts.autoDispatch !== false) void this.dispatcher.wake("hub_start");
    this.nameInBackground();
    return recovered;
  }

  /** One naming pass at a time. Nothing waits for it. */
  private nameInBackground(): void {
    if (!this.started || this.namingNow) return;
    this.namingNow = true;
    this.naming = this.nameOldJobs()
      .catch((err: unknown) => {
        this.opts.log?.(`[auto-run] naming old jobs failed: ${err instanceof Error ? err.message : String(err)}`);
        return 0;
      })
      .finally(() => {
        this.namingNow = false;
      });
  }
  private namingNow = false;

  /**
   * Jobs from before short titles existed get one, in code (ADR 0065): the title itself when
   * it fits the card, otherwise a naming call on Luka's whole note. One at a time, in the
   * background, at every hub start, after every run and on Resume: a call that failed, or that
   * found every account paused or out of usage, is tried again then.
   */
  async nameOldJobs(): Promise<number> {
    const store = this.opts.db.findings;
    let named = 0;
    for (const f of store.listUntitled(this.now())) {
      if (f.title.length <= SHORT_TITLE_MAX && !f.title.endsWith("…")) {
        if (store.setShortTitle(f.id, f.title)) named += 1;
        continue;
      }
      if (!this.opts.nameJob) continue;
      if (await this.opts.nameJob(f.id, store.noteOf(f.id) ?? f.title)) named += 1;
    }
    if (named > 0) this.changed(true);
    return named;
  }

  /** The naming pass of the last `start()`, for tests and shutdown. */
  naming: Promise<number> = Promise.resolve(0);

  /** Stops every running run and waits (up to `timeoutMs`) until each is recorded. */
  async shutdown(timeoutMs = 8_000): Promise<void> {
    this.dispatcher.stop();
    this.ledgerUnsubscribe?.();
    this.ledgerUnsubscribe = undefined;
    if (this.changeTimer) clearTimeout(this.changeTimer);
    // Not Luka's Stop: these jobs run again by themselves after the restart (ADR 0065, row 13).
    this.runner.stopAll("The hub shut down", { hub: true });
    await this.runner.settle(timeoutMs);
  }

  // ---- State ----

  cap(): { cap: number; source: "app" | "env" | "default" } {
    const app = this.runner.ledger.capSetting();
    if (app !== undefined) return { cap: app, source: "app" };
    if (isValidCap(this.opts.defaultCap)) return { cap: this.opts.defaultCap, source: "env" };
    return { cap: DEFAULT_DAILY_CAP, source: "default" };
  }

  state(): AutoRunState {
    const now = this.now();
    const today = localDay(now);
    const yesterday = localDay(yesterdayOf(now));
    const ledger = this.runner.ledger;
    const all = ledger.runs();
    const shown = all
      .filter((r) => {
        const day = localDay(new Date(r.startedAt));
        return day === today || day === yesterday || r.status === "running" || r.revert?.status === "running";
      })
      .reverse();
    const accounts = this.runner.accounts().map((a): AutoRunAccountView => {
      const liveRun = shown.find((r) => r.slot === a.slot && r.status === "running");
      const f = liveRun?.finding;
      return {
        slot: a.slot,
        label: laneLabel(a.slot),
        email: a.email,
        signedIn: a.signedIn,
        finding: f ? { id: f.id, label: findingLabel(f.id), title: f.title } : null,
        pausedUntil: ledger.pausedUntil(a.slot)?.toISOString() ?? null,
        pauseReason: ledger.pauseReason(a.slot),
        liveRunId: liveRun?.id ?? null,
        // Claude's reading is always at hand (the status line), so its seat is judged before the first Start too.
        quota: quotaView(this.planReading(a.slot) ?? this.runner.lastQuota(a.slot), a.slot, now)
      };
    });
    const { cap, source } = this.cap();
    // One switch in the app (ADR 0065): the old kill switch reads as Pause, and Resume lifts both.
    const paused = ledger.paused() || this.runner.killSwitchOn;
    const waiting = this.dispatcher.waiting();
    const runs = shown.map((r) => this.withPage(this.view(r, today, yesterday, now), waiting));
    return {
      enabled: true,
      at: now.toISOString(),
      killSwitch: this.runner.killSwitchOn,
      cap,
      capSource: source,
      usedToday: ledger.startedToday().filter((r) => !r.dryRun).length,
      limits: { ...SIZE_LIMITS },
      accounts,
      runs,
      findings: this.findingsView(),
      sweep: this.runner.lastSweep(),
      start: this.startView ? { ...this.startView, steps: this.startView.steps.map((s) => ({ ...s })), reasons: [...this.startView.reasons], runIds: [...this.startView.runIds] } : null,
      nextSeat: nextSeat(accounts, this.runner.seatChain()),
      codexSeat: this.runner.codexSeat(),
      ...(this.opts.forceDryRun ? { dryRunOnly: true as const } : {}),
      paused,
      waiting,
      glance: this.glanceView(runs, paused, waiting, now),
      outcomes: this.outcomesView(now)
    };
  }

  /** The card under the pill (ADR 0065): the lines, decided here, so no view works them out from raw state. */
  private glanceView(runs: AutoRunView[], paused: boolean, waiting: AutoRunWaitingView | null, now: Date): AutoRunGlance {
    const store = this.opts.db.findings;
    const today = localDay(now);
    const yesterday = localDay(yesterdayOf(now));
    const queued = store.listQueuedAuto(now, 100);
    return buildGlance({
      runs,
      needsLuka: store.list({ statuses: ["needs-luka"], limit: 50 }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      queued: queued.slice(0, 8),
      queuedTotal: queued.length,
      found: store.list({ statuses: ["queued"], limit: 200 }).filter((f) => f.source === "qa-kit" && !f.autoStart).length,
      paused,
      waiting,
      threadOf: (f) => (f.lastRunId ? this.runner.ledger.get(f.lastRunId)?.threadId : undefined),
      dayOf: (iso) => {
        const day = localDay(new Date(iso));
        return day === today ? "today" : day === yesterday ? "yesterday" : "earlier";
      }
    });
  }

  /** One run with its page, also when it is older than the two days the state holds. Null when unknown. */
  runView(id: string): AutoRunView | null {
    const rec = this.runner.ledger.get(id);
    if (!rec) return null;
    const now = this.now();
    return this.withPage(this.view(rec, localDay(now), localDay(yesterdayOf(now)), now), this.dispatcher.waiting());
  }

  private withPage(view: AutoRunView, waiting: AutoRunWaitingView | null): AutoRunView {
    const store = this.opts.db.findings;
    const job = view.finding ? store.get(view.finding.id) : null;
    return { ...view, page: buildPage({ run: view, job, note: job ? store.noteOf(job.id) : null, newer: this.newerRun(view.id, job), waiting }) };
  }

  /** The run that has the job now, when it is not this one: the live claim, else the last one that ended. */
  private newerRun(id: string, job: Finding | null): { threadId?: string } | null {
    const other = [job?.claimRunId, job?.claimRunId ? null : job?.lastRunId].find((x) => x && x !== id);
    if (!other || (job?.claimRunId ?? job?.lastRunId) === id) return null;
    const threadId = this.runner.ledger.get(other)?.threadId;
    return threadId ? { threadId } : {};
  }

  /** Claude's, Codex's and cached Google readings are available so seats show quota before the first Start too. */
  private planReading(slot: number): QuotaReading | null {
    if (slot === CLAUDE_SLOT) return readingFromClaudeSnapshot(this.opts.accounts?.claudeQuotaSnapshot());
    if (slot === CODEX_SLOT) return readingFromCodexSnapshot(this.opts.accounts?.codexQuotaSnapshot());
    if (isAgyAccountSlot(slot)) {
      const snap = this.opts.accounts?.agyQuotaSnapshot?.(slot);
      return snap ? readingFromAgyGroups(snap.groups, AUTO_RUN_MODEL_LABEL, snap.at) : null;
    }
    return null;
  }

  outcomesView(now: Date = this.now()): AutoRunCohortView {
    return {
      summary: this.opts.db.outcomes.cohortSummary(now),
      awaitingVerdict: this.opts.db.outcomes.verdictCandidates(now, { onlyMature: false, limit: 20 })
    };
  }

  private outcomeView(o: FindingOutcomeRecord | null, now: Date): AutoRunOutcomeView | undefined {
    if (!o) return undefined;
    return {
      findingId: o.findingId,
      stage: o.stage,
      exposures: o.exposures,
      activeOwnerMs: o.activeOwnerMs,
      verdict: o.verdict,
      verdictLabel: o.verdict ? VERDICT_LABELS[o.verdict] : null,
      verdictAt: o.verdictAt,
      verdictVia: o.verdictVia,
      partialReversal: o.partialReversal,
      mature: isMatureMerge(o.mergedAt, now),
      ageDays: ageDaysSince(o.mergedAt, now),
      qgPoints: o.qgPoints,
      qgStatus: o.qgStatus,
      qcPoints: o.qcPoints,
      qcStatus: o.qcStatus,
      ...(o.claudeReviewed
        ? {
            claudeUsage: {
              input: o.claudeInputTokens,
              output: o.claudeOutputTokens,
              cacheRead: o.claudeCacheReadTokens,
              durationMs: o.claudeDurationMs
            }
          }
        : {}),
      ...(o.fixMs > 0 || o.trainServiceMs > 0 || o.ciExecutions > 0 || o.proofRuns > 0
        ? {
            timing: {
              fixMs: o.fixMs,
              proofMs: o.proofMs,
              proofRuns: o.proofRuns,
              trainWaitMs: o.trainWaitMs,
              trainServiceMs: o.trainServiceMs,
              ciWaitMs: o.ciWaitMs,
              ciExecutions: o.ciExecutions,
              mainCiExecutions: o.mainCiExecutions,
              ciWallMs: o.ciWallMs,
              ciBilledMinutes: o.ciBilledMinutes
            }
          }
        : {})
    };
  }

  findingsView(): AutoRunFindingsView {
    const store = this.opts.db.findings;
    const c = store.counts();
    const queuedAll = store.list({ statuses: ["queued"], limit: 100 });
    return {
      queued: c.queued,
      waitingForBrowser: c.waitingForBrowser,
      needsLuka: c["needs-luka"],
      claimed: c.claimed + c.building,
      resolved: c.resolved,
      next: queuedAll.filter((f) => f.autoStart).slice(0, 8).map(findingView),
      needsYou: store.list({ statuses: ["needs-luka"], limit: 10 }).map(findingView),
      qaFound: queuedAll.filter((f) => f.source === "qa-kit" && !f.autoStart).slice(0, 12).map(findingView)
    };
  }

  /** Something outside the runner changed the queue (a tap, a decline): send fresh state and wake dispatcher. */
  findingsChanged(o: { wake?: WakeReason | false } = {}): void {
    this.changed(true);
    if (this.started && this.opts.autoDispatch !== false && o.wake !== false) {
      void this.dispatcher.wake(o.wake ?? "job_added");
    }
  }

  /** Approves one QA-kit sweep finding (or all queued QA-kit findings) so it can self-start. */
  approveQaFindings(id?: number): Finding[] {
    const now = this.now();
    const out = id !== undefined ? [this.opts.db.findings.approve(id, now)].filter((f): f is Finding => Boolean(f)) : this.opts.db.findings.approveAllQa(now);
    if (id !== undefined && out.length === 0) throw new RunnerError(404, "Unknown finding.");
    this.findingsChanged({ wake: out.length > 0 ? "qa_approved" : false });
    return out;
  }

  /** Sets the global Pause switch (running jobs finish; new dispatches wait until resumed). */
  setPaused(paused: boolean): { paused: boolean } {
    this.runner.ledger.setPaused(paused);
    // Resume is the one way back in the app, so it also lifts a STOP file left from the old kill switch.
    if (!paused && this.runner.killSwitchOn) fs.rmSync(this.runner.stopFile, { force: true });
    // And the pauses of single accounts, which the old window set and nothing in the app shows any more.
    if (!paused) {
      this.runner.ledger.resumeHandPaused();
      this.nameInBackground();
    }
    this.changed(true);
    if (this.started && this.opts.autoDispatch !== false) {
      void this.dispatcher.wake(paused ? "paused" : "pause_lifted");
    }
    return { paused: this.runner.ledger.paused() || this.runner.killSwitchOn };
  }

  private view(r: AutoRunRecord, today: string, yesterday: string, now: Date): AutoRunView {
    const { owner: _owner, agentPid: _pid, log: _log, end: _end, worktree, ...rest } = r;
    void _owner;
    void _pid;
    void _log;
    void _end;
    const end = endOf(r);
    const job = r.finding ? this.opts.db.findings.get(r.finding.id) : null;
    const day = localDay(new Date(r.startedAt));
    const live = this.runner.isLive(r.id);
    const turn = this.turns.get(r.id);
    const hasWorktree = Boolean(worktree && fs.existsSync(worktree));
    const running = r.status === "running";
    const outcome = this.outcomeView(this.opts.db.outcomes.get(r.id), now);
    return {
      ...rest,
      end: end ? endView(end) : null,
      agent: runAgent(r),
      ...(job ? { jobTitle: jobTitle(job) } : {}),
      day: day === today ? "today" : day === yesterday ? "yesterday" : "earlier",
      live,
      external: running && !live,
      hasWorktree,
      ...(turn ? { hubRunId: turn.hubRunId } : {}),
      ...(running ? { now: this.nowLine(r, turn?.hubRunId, worktree) } : {}),
      ...(this.runner.queuePosition(r.id) ? { queuePosition: this.runner.queuePosition(r.id) } : {}),
      ...(running && r.repairs?.length && !r.repairs[r.repairs.length - 1].endedAt ? { repairing: r.repairs[r.repairs.length - 1].summary } : {}),
      ...this.shotsOf(r.id),
      ...(outcome ? { outcome } : {}),
      ...(r.stranded && !running ? { restart: this.restartOf(r) } : {}),
      canStop: live && r.phase !== "merging",
      canSteer:
        (live && (r.phase === "preparing" || r.phase === "building" || r.phase === "checking")) || (!running && this.runner.canResume(r)),
      canDiscard: !running && hasWorktree && r.status !== "merged",
      canRevert: r.status === "merged" && Boolean(r.mergeCommit) && (!r.revert || r.revert.status === "failed"),
      // The ending says whether Luka has to act; a failed run still counts until the hub retries by itself.
      needsYou: !r.seenAt && !r.dryRun && ((end ? END_RULES[end.kind].group === "needs-you" : false) || r.status === "failed")
    };
  }

  /** The run's screenshots, phone first, from `runs/<id>/shots` (ADR 0028). */
  private shotsOf(id: string): { shots?: AutoRunShot[] } {
    try {
      const dir = path.join(this.runner.autoRunDir, "runs", id, "shots");
      const files = fs.readdirSync(dir).filter((f) => SHOT_FILE.test(f));
      return files.length ? { shots: files.map(describeShot).sort(shotOrder).slice(0, 12) } : {};
    } catch {
      return {};
    }
  }

  /** The absolute path of one of a run's screenshots, or null when it isn't one. */
  shotPath(id: string, file: string): string | null {
    if (!SHOT_FILE.test(file) || !this.runner.ledger.get(id)) return null;
    const dir = path.join(this.runner.autoRunDir, "runs", id, "shots");
    const full = path.join(dir, file);
    if (path.dirname(full) !== dir) return null;
    try {
      // A symlink out of the run's own shots folder is never served.
      const real = fs.realpathSync(full);
      return path.dirname(real) === fs.realpathSync(dir) && fs.statSync(real).isFile() ? real : null;
    } catch {
      return null;
    }
  }

  /** The absolute path of a run's before or after picture, or null when there is none. */
  picturePath(id: string, side: string): string | null {
    if ((side !== "before" && side !== "after") || !this.runner.ledger.get(id)?.pictures) return null;
    const full = path.join(this.runner.autoRunDir, "runs", id, "pictures", `${side}.png`);
    try {
      return fs.lstatSync(full).isFile() ? full : null;
    } catch {
      return null;
    }
  }

  /**
   * What a running run is doing, in one plain line. The newest of the narrator's sentence
   * and the agent's last step wins (an older sentence never hides a newer step), and paths
   * are shown from the worktree, not from the disk root.
   */
  private nowLine(r: AutoRunRecord, hubRunId?: string, worktree?: string): AutoRunNow {
    const snap = hubRunId ? this.opts.runs.get(hubRunId) : undefined;
    const at = this.now().toISOString();
    const queue = this.runner.queuePosition(r.id);
    if (r.phase && r.phase !== "building") {
      const detail =
        r.phase === "waiting-ci" && r.prUrl
          ? `Waiting for CI on PR #${prNumber(r.prUrl)}.`
          : r.phase === "publishing" && queue && queue > 1
            ? `${queue === 2 ? "Next" : ordinal(queue)} in line to merge. It rebases on main when its turn comes.`
            : r.phase === "publishing" && !r.prUrl
              ? "Rebasing on main, then pushing and opening the PR."
              : `${AUTO_RUN_PHASE_LABEL[r.phase]}.`;
      return { text: detail, source: "phase", at };
    }
    const narration = snap?.latestNarration;
    const stepAt = this.stepAt.get(r.id) ?? 0;
    if (narration && Date.parse(narration.at) >= stepAt - 1_500) return { text: narration.text, source: "narrator", at: narration.at };
    if (snap?.latestStep) {
      const stepIso = new Date(stepAt || Date.now()).toISOString();
      if (snap.latestStep.kind === "thinking") return { text: "Thinking it through.", source: "step", at: stepIso };
      const strip = (t?: string) => (t && worktree ? t.split(`${worktree}/`).join("").split(worktree).join(".") : t);
      const step = describeStep({ title: snap.latestStep.title, detail: strip(snap.latestStep.detail) }, "running");
      return { text: `${step.verb}${step.target ? ` ${step.target}` : ""}.`, source: "step", at: stepIso };
    }
    return { text: r.phase === "building" ? "Starting the agent." : "Getting ready.", source: "phase", at };
  }

  subscribe(fn: (state: AutoRunState) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  get watcherCount(): number {
    return this.listeners.size;
  }

  /** Coalesces bursts of changes into one snapshot every ~600 ms. */
  changed(immediate = false): void {
    if (this.listeners.size === 0) return;
    const wait = immediate ? 0 : Math.max(0, (this.opts.changeThrottleMs ?? 600) - (Date.now() - this.lastEmit));
    if (this.changeTimer) {
      if (!immediate) return;
      clearTimeout(this.changeTimer);
    }
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      this.lastEmit = Date.now();
      const state = this.state();
      for (const fn of this.listeners) fn(state);
    }, wait);
  }

  // ---- Actions ----

  /**
   * One Start click. The start state is written before the first wait, so the sheet shows
   * the first check at once; each later check reaches it over the state stream. It ends in
   * runs or in a reason per seat, and a check that fails outright is a failed step as well
   * as the 409 the command line reads. It never waits for the QA sweep.
   */
  async startRuns(input: { accounts?: number[]; dryRun?: boolean; noMerge?: boolean; findingId?: number; max?: number }): Promise<Omit<BatchStart, "done">> {
    const start: AutoRunStartView = {
      at: this.now().toISOString(),
      status: "checking",
      ...(input.findingId !== undefined ? { findingId: input.findingId } : {}),
      steps: START_STEPS.map((id) => ({ id, status: "pending" as const })),
      reasons: [],
      runIds: []
    };
    this.startView = start;
    const current = () => this.startView === start;
    const step = (report: StartStepReport) => {
      const s = start.steps.find((x) => x.id === report.id);
      if (!s || !current()) return;
      s.status = report.status;
      s.detail = report.detail;
      this.changed(true);
    };
    const failAt = (id: StartStepId, detail: string): RunnerError => {
      step({ id, status: "failed", detail });
      return new RunnerError(409, detail);
    };
    const killed = this.runner.killSwitchOn;
    step({ id: "kill_switch", status: killed ? "failed" : "ok", detail: killed ? "The kill switch is on." : "Off." });
    try {
      if (killed) throw new RunnerError(409, `Kill switch is on (${this.runner.stopFile}). Turn it off to allow runs.`);
      const identity = await this.opts.resolveGitIdentity().catch((err: unknown) => {
        throw failAt("identity", `No personal git identity for the runs: ${err instanceof Error ? err.message : String(err)}`);
      });
      this.runner.setGitIdentity(identity);
      const single = input.findingId !== undefined || input.max === 1;
      const seats = this.runner.accounts().map((a) => a.slot);
      // One run looks for a seat in the chain's order; "Start all" takes every signed-in seat.
      const slots = input.accounts?.length ? input.accounts : single ? seats : this.runner.signedInSlots();
      if (slots.length === 0) throw failAt("seats", "No seat is ready: sign in a Google account or confirm your personal Claude sign-in in Usage.");
      const { done, ...batch } = await this.runner.startBatch(slots, this.cap().cap, {
        dryRun: this.opts.forceDryRun || input.dryRun,
        noMerge: input.noMerge,
        ...(input.findingId !== undefined ? { findingId: input.findingId } : {}),
        ...(input.max !== undefined ? { max: input.max } : {}),
        onStep: step
      });
      void done.catch((err: unknown) => this.opts.log?.(`[auto-run] batch failed: ${String(err)}`));
      if (current()) {
        start.reasons = batch.reasons;
        start.runIds = batch.runs.map((r) => r.id);
      }
      // Luka asked for a run and the queue had nothing: let the QA kit look at main now.
      if (batch.runs.length === 0 && input.findingId === undefined && batch.reasons.some((r) => r.code === "empty_queue")) {
        void this.sweepIfDue({ retryFailed: true });
      }
      return batch;
    } finally {
      if (current()) start.status = "done";
      this.changed(true);
    }
  }

  /**
   * Starts the QA sweep of main in the background when it is due (`sweepDue`): after a
   * batch settles, and when Start found the queue empty. Resolves once it is known whether
   * a sweep started; the sweep itself is never awaited.
   */
  async sweepIfDue(o: { retryFailed?: boolean } = {}): Promise<boolean> {
    if (this.opts.qaSweep === false || this.sweepStarting) return false;
    const facts = () => ({ last: this.runner.lastSweep(), live: this.runner.liveIds().length > 0, killSwitch: this.runner.killSwitchOn, ...o });
    if (facts().live || facts().killSwitch) return false;
    this.sweepStarting = true;
    try {
      const { sha } = await this.runner.refreshMain();
      if (!sweepDue({ ...facts(), sha })) return false;
      void this.runner.sweepMain().catch((err: unknown) => this.opts.log?.(`[auto-run] QA sweep failed: ${String(err)}`));
      return true;
    } catch (err) {
      this.opts.log?.(`[auto-run] could not check main for a sweep: ${String(err)}`);
      return false;
    } finally {
      this.sweepStarting = false;
    }
  }

  stopRun(id: string): { phase?: string; waits: boolean } {
    const phase = this.runner.stop(id);
    this.changed(true);
    return { ...(phase ? { phase } : {}), waits: phase === "merging" };
  }

  stopAll(): string[] {
    const ids = this.runner.stopAll();
    this.changed(true);
    return ids;
  }

  async steer(id: string, message: string, activeMs?: number): Promise<{ mode: "live" | "resumed" }> {
    const rec = this.runner.ledger.get(id);
    if (rec && !this.runner.isLive(id)) {
      this.runner.setGitIdentity(
        await this.opts.resolveGitIdentity().catch((err: unknown) => {
          throw new RunnerError(409, `No personal git identity: ${err instanceof Error ? err.message : String(err)}`);
        })
      );
    }
    if (activeMs) this.opts.db.outcomes.recordAttention(id, activeMs, this.now());
    const { mode, done } = this.runner.steer(id, message);
    // A folder that was cleaned up comes back at the same path, and the thread shows it again.
    const now = this.runner.ledger.get(id);
    const thread = now?.threadId ? this.opts.db.getThread(now.threadId) : null;
    if (thread && now?.worktree && thread.worktreePath !== now.worktree) this.opts.db.updateThread(thread.id, { worktreePath: now.worktree });
    void done?.catch(() => undefined);
    this.changed(true);
    return { mode };
  }

  async discard(id: string, activeMs?: number): Promise<AutoRunRecord> {
    if (activeMs) this.opts.db.outcomes.recordAttention(id, activeMs, this.now());
    const rec = await this.runner.discard(id);
    this.changed(true);
    return rec;
  }

  // ---- The job page's actions (ADR 0065, slice 4) ----

  /** Luka merges or closes a pull request a run left for him. */
  async decide(id: string, what: "merge" | "close"): Promise<AutoRunRecord> {
    const rec = what === "merge" ? await this.runner.mergeWaiting(id) : await this.runner.closeWaiting(id);
    this.clearThreadWorktree(rec);
    if (rec.threadId && this.opts.db.getThread(rec.threadId)) this.addReceipt(rec);
    this.syncOutcomeRetro(rec.finding?.id, rec.id);
    this.changed(true);
    return rec;
  }

  /** The text "Fix it in a thread" starts from: Luka's words and the diagnosis. Nothing is sent. */
  fixThread(id: string): { workspaceId: string; title: string; draft: string; threadId?: string } {
    const rec = this.runner.ledger.get(id);
    if (!rec) throw new RunnerError(404, "Unknown run.");
    const end = endOf(rec);
    const ws = this.opts.ensureWorkspace();
    if (!end || !ws) throw new RunnerError(409, "There is nothing to take into a thread yet.");
    const job = rec.finding ? this.opts.db.findings.get(rec.finding.id) : null;
    const title = job?.shortTitle ?? job?.title ?? rec.finding?.title ?? rec.title ?? "A job";
    const open = rec.handoff && this.opts.db.getThread(rec.handoff.threadId) ? rec.handoff.threadId : undefined;
    return {
      workspaceId: ws.id,
      title,
      draft: fixDraft({ title, note: job ? this.opts.db.findings.noteOf(job.id) : null, end, agent: runAgent(rec), ...(rec.notice ? { notice: rec.notice } : {}) }),
      ...(open ? { threadId: open } : {})
    };
  }

  /** The thread exists: the job leaves "Needs you", and its page leads to the thread. */
  handOver(id: string, threadId: string): void {
    const thread = this.opts.db.getThread(threadId);
    if (!thread || thread.autoRunId) throw new RunnerError(400, "That thread can't take the job.");
    this.runner.handOver(id, threadId);
    this.changed(true);
  }

  /**
   * Luka says more about a job, or that it still happens: the job runs again by itself and
   * every later run reads it. Refused while a run works on it, which takes a steer instead.
   */
  addDetail(findingId: number, input: { text?: string; runId?: string }): Finding {
    const store = this.opts.db.findings;
    const job = store.get(findingId);
    if (!job) throw new RunnerError(404, "Unknown job.");
    const text = (input.text ?? "").trim().slice(0, MAX_NOTE);
    const fixed = job.status === "resolved" ? (input.runId ? this.runner.ledger.get(input.runId)?.end : undefined) : undefined;
    if (!text && job.status !== "resolved") throw new RunnerError(400, "Say what the next try should know.");
    const lines = [
      `Luka: ${text || "It still happens."}`,
      ...(job.status === "resolved" ? [`An earlier run said this was already fixed${fixed?.fixedBy ? ` in ${fixed.fixedBy}` : ""}. For Luka it still happens, so that claim was wrong or only part of it.`] : [])
    ];
    const next = store.addDetail(findingId, lines.join("\n"), this.now());
    if (!next) throw new RunnerError(409, "A run is working on it now. Write to that run instead.");
    this.findingsChanged({ wake: "job_added" });
    return next;
  }

  /** What a follow-up job has to know about the finished run it follows. Null when the run is unknown. */
  followUp(runId: string): { runId: string; text: string; route: string } | null {
    const rec = this.runner.ledger.get(runId);
    if (!rec) return null;
    const what = rec.line ?? rec.title ?? rec.finding?.title ?? "a finished job";
    const where = rec.mergeCommit ? `, merged as ${rec.mergeCommit.slice(0, 12)}${rec.prUrl ? ` (${rec.prUrl})` : ""}` : rec.prUrl ? ` (${rec.prUrl})` : "";
    const about = rec.finding && rec.finding.title !== what ? ` It came from this note: ${rec.finding.title}` : "";
    return { runId, text: `"${what}"${where}.${about}`, route: rec.finding?.route ?? "/" };
  }

  revert(id: string, activeMs?: number): { status: "running" } {
    const rec = this.runner.ledger.get(id);
    if (!rec) throw new RunnerError(404, "Unknown run.");
    if (rec.status !== "merged" || !rec.mergeCommit) throw new RunnerError(409, "Only a merged run can be reverted.");
    if (rec.revert && rec.revert.status !== "failed") throw new RunnerError(409, "This run was already reverted, or the revert is running.");
    if (activeMs) this.opts.db.outcomes.recordAttention(id, activeMs, this.now());
    void (async () => {
      const identity = await this.opts.resolveGitIdentity().catch(() => null);
      if (identity) this.runner.setGitIdentity(identity);
      const done = await this.runner.revert(id);
      if (done.revert?.status === "merged") this.syncOutcomeRetro(done.finding?.id, done.id);
      if (done.revert?.status !== "merged") void this.pushNeedsYou(done, `Revert needs you: ${done.revert?.reasons?.[0] ?? "it did not merge"}`);
      if (done.threadId && this.opts.db.getThread(done.threadId)) {
        this.opts.db.addMessage({
          threadId: done.threadId,
          role: "assistant",
          agent: laneEngine(rec.slot).agent,
          content:
            done.revert?.status === "merged"
              ? `**Reverted.** ${done.revert.prUrl ?? ""} merged as \`${(done.revert.mergeCommit ?? "").slice(0, 7)}\`.`
              : `**Revert did not merge.** ${(done.revert?.reasons ?? []).join(" ")}${done.revert?.prUrl ? ` ${done.revert.prUrl}` : ""}`,
          metadata: { autoRun: { id, kind: "receipt" } }
        });
      }
      this.changed(true);
    })().catch((err: unknown) => {
      this.opts.log?.(`[auto-run] revert ${id} failed: ${String(err)}`);
      this.changed(true);
    });
    setTimeout(() => this.changed(true), 50);
    return { status: "running" };
  }

  pause(slot: number, input: { hours?: number; resume?: boolean }): AutoRunAccountView {
    if (!AUTO_RUN_SLOTS.includes(slot)) throw new RunnerError(404, "Unknown account.");
    if (input.resume) this.runner.ledger.resume(slot);
    else {
      const hours = input.hours ?? 24;
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 30) throw new RunnerError(400, "hours must be between 0 and 720.");
      this.runner.ledger.pause(slot, hours, "luka");
    }
    this.changed(true);
    if (input.resume && this.started && this.opts.autoDispatch !== false) {
      void this.dispatcher.wake("pause_lifted");
    }
    return this.state().accounts.find((a) => a.slot === slot) as AutoRunAccountView;
  }

  /** On: stop every running run and block new ones. Off: allow new runs. */
  setKillSwitch(on: boolean): { killSwitch: boolean; stopped: string[] } {
    const file = this.runner.stopFile;
    let stopped: string[] = [];
    if (on) {
      fs.mkdirSync(this.runner.autoRunDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, `Kill switch turned on from the hub at ${this.now().toISOString()}.\n`, { mode: 0o600 });
      stopped = this.runner.stopAll("Stopped by the kill switch");
    } else {
      fs.rmSync(file, { force: true });
      if (this.started && this.opts.autoDispatch !== false) {
        void this.dispatcher.wake("pause_lifted");
      }
    }
    this.changed(true);
    return { killSwitch: this.runner.killSwitchOn, stopped };
  }

  /**
   * The seat chain's settings (ADR 0057, slice e): Luka's order, and the Codex switch. The
   * switch only adds or removes the seat; a run on Codex still needs his ChatGPT sign-in.
   */
  setSeats(input: { order?: unknown; codex?: unknown }): { order: number[]; codexSeat: { available: boolean; on: boolean } } {
    if (input.order !== undefined) {
      const problem = seatOrderProblem(input.order);
      if (problem) throw new RunnerError(400, problem);
      this.runner.ledger.setSeatOrder(input.order as number[]);
    }
    if (input.codex !== undefined) {
      if (typeof input.codex !== "boolean") throw new RunnerError(400, "codex must be true or false.");
      if (input.codex && !this.runner.codexSeat().available) throw new RunnerError(409, "Codex is not set up on this hub, so it cannot be a seat.");
      this.runner.ledger.setCodexSeat(input.codex);
    }
    this.changed(true);
    return { order: this.runner.seatChain(), codexSeat: this.runner.codexSeat() };
  }

  // ---- Restart after a reset (ADR 0057, slice e) ----

  /** The reset clock's rows for each signed-in seat's own account. */
  private seatWindows(): SeatWindows[] {
    const accounts = this.opts.accounts;
    if (!accounts) return [];
    return this.runner.accounts().flatMap((a) => {
      if (!a.signedIn) return [];
      const wall = isAgyAccountSlot(a.slot) ? accounts.wallRows("antigravity", a.slot) : accounts.wallRows(laneEngine(a.slot).agent);
      return wall ? [{ slot: a.slot, rows: wall.rows }] : [];
    });
  }

  /**
   * A run stopped at a quota wall with no seat to move to: one job on the reset clock starts
   * the next run a minute after the earliest reported reset. With no reported reset nothing
   * waits, and the run's card says so.
   */
  private scheduleRestart(rec: AutoRunRecord): void {
    if (!rec.stranded || rec.stranded.restartJobId || rec.stranded.restartRefused) return;
    const clock = this.opts.accounts?.quotaClock;
    const note = (patch: { restartJobId?: string; restartRefused?: string }) => this.runner.ledger.update(rec.id, { stranded: { ...rec.stranded!, ...patch } });
    if (!clock) return void note({ restartRefused: "The reset clock is not running on this hub." });
    const next = restartWindow(this.seatWindows(), this.now().getTime());
    if (!next) return void note({ restartRefused: "No provider has said when its limit resets." });
    const { provider, account, pool, window } = next.row;
    const payload: RestartPayload = { runId: rec.id, ...(rec.dryRun ? { dryRun: true } : {}), ...(rec.noMerge ? { noMerge: true } : {}) };
    const job = clock.schedule("restart_auto_run", { provider, account, pool, window }, payload);
    note(job.ok ? { restartJobId: job.job.id } : { restartRefused: job.text });
  }

  private restartOf(rec: AutoRunRecord): RestartView {
    const s = rec.stranded!;
    const job = s.restartJobId ? (this.opts.accounts?.quotaClock?.job(s.restartJobId) ?? null) : null;
    if (!job) return restartView(null, s.restartRefused ? { refused: s.restartRefused } : {});
    const seat = this.seatWindows().find((w) => w.rows.some((r) => r.provider === job.provider && r.account === job.account))?.slot;
    return restartView(job, seat !== undefined ? { slot: seat } : {});
  }

  /**
   * The reset clock's runner (`restart_auto_run`). It runs at most once, a minute after the
   * reset, and is one ordinary Start of one run: the kill switch, the sign-ins, every seat's
   * quota gate, today's cap and the claim all apply as for a click. Anything that stops it
   * throws, so the job ends as failed with that sentence. A missed or unknown job never
   * reaches this.
   */
  async restartAfterReset(job: QuotaJob): Promise<string> {
    const payload = readRestartPayload(job.payload);
    if (!payload) throw new Error("The stored restart could not be read, so nothing was started.");
    const tell = (title: string, body: string) => {
      const url = this.openUrl();
      void this.send({ title, body, ...(url ? { clickUrl: url, actions: [{ action: "view", label: "Open", url, clear: true }] } : {}), priority: 3, tags: ["hourglass"] });
    };
    try {
      if (this.runner.killSwitchOn) throw new RunnerError(409, "The kill switch is on.");
      if (this.started && this.opts.autoDispatch !== false) {
        await this.dispatcher.wake("usage_reset");
      }
      const batch = await this.startRuns({ max: 1, ...(payload.dryRun ? { dryRun: true } : {}), ...(payload.noMerge ? { noMerge: true } : {}) });
      const [run] = batch.runs;
      if (!run) throw new RunnerError(409, batch.reasons.map((r) => r.text).join(" ") || "No seat was free.");
      const at = this.now();
      const text = `Started ${run.finding ? findingLabel(run.finding.id) : "a run"} on ${laneLabel(run.slot)} at ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}, after the limit reset.`;
      tell("Auto runs: restarted after the reset", text);
      return text;
    } catch (err) {
      const why = (err instanceof Error ? err.message : String(err)).split("\n")[0];
      tell("Auto runs: not restarted after the reset", why);
      throw new Error(why);
    } finally {
      this.changed(true);
    }
  }

  setCap(cap: number): { cap: number } {
    if (!isValidCap(cap)) throw new RunnerError(400, "The cap must be a whole number from 0 to 15.");
    this.runner.ledger.setCap(cap);
    this.changed(true);
    return { cap };
  }

  markSeen(ids: string[], activeMs?: number): void {
    this.runner.ledger.markSeen(ids);
    if (activeMs && ids.length > 0) {
      const each = Math.round(activeMs / ids.length);
      for (const id of ids) this.opts.db.outcomes.recordAttention(id, each, this.now());
    }
    this.changed(true);
  }

  recordAttention(id: string, activeMs: number): FindingOutcomeRecord | null {
    const out = this.opts.db.outcomes.recordAttention(id, activeMs, this.now());
    if (out) this.changed(true);
    return out;
  }

  syncOutcomeRetro(findingId: number | undefined, runId?: string): void {
    if (!findingId) return;
    try {
      const ws = this.opts.ensureWorkspace();
      if (!ws) return;
      syncAutoRunOutcomeToRetro({
        db: this.opts.db,
        workspaceId: ws.id,
        findingId,
        runId,
        now: this.now()
      });
    } catch (err) {
      this.opts.log?.(`[auto-run] retro sync skipped for F${findingId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ---- Threads (ADR 0027 decision 2) ----

  private createThread(rec: AutoRunRecord): Partial<AutoRunRecord> {
    const ws = this.opts.ensureWorkspace();
    if (!ws) return {};
    const thread = this.opts.db.createThread({
      workspaceId: ws.id,
      title: firstTitle(rec),
      activeAgent: laneEngine(rec.slot).agent,
      mode: "edit",
      worktreePath: rec.worktree ?? null,
      worktreeBranch: `auto/${rec.id}`,
      autoRunId: rec.id
    });
    return { threadId: thread.id };
  }

  /** The thread takes the run's topic as soon as the agent claims one. */
  private retitle(rec: AutoRunRecord): void {
    if (!rec.threadId || !rec.claim?.topic) return;
    try {
      const thread = this.opts.db.getThread(rec.threadId);
      if (thread && thread.title === firstTitle(rec)) {
        this.opts.db.updateThread(rec.threadId, { title: clipWords(rec.claim.topic, 120) });
      }
    } catch {
      // The thread was deleted; the run goes on.
    }
  }

  private watching(hubRunId: string | undefined): boolean {
    return this.listeners.size > 0 || (hubRunId ? this.opts.runs.listenerCount(hubRunId) > 0 : false);
  }

  private openTurn(rec: AutoRunRecord, turn: { prompt: string; steer?: string; repair?: string }): TurnSink | undefined {
    const threadId = rec.threadId;
    const thread = threadId ? this.opts.db.getThread(threadId) : null;
    if (!thread || !threadId) return undefined;
    const finding = rec.finding ? `${findingLabel(rec.finding.id)}: ${rec.finding.title}` : "no finding";
    const engine = laneEngine(rec.slot);
    this.retitle(rec);
    let userMessage: { id: string };
    try {
      userMessage = this.opts.db.addMessage({
      threadId,
      role: "user",
      content: turn.steer
        ? turn.steer
        : turn.repair
          ? `**Repair from the runner.** ${turn.repair}. The agent gets the exact reason and fixes it in this conversation; the guardrails, the checks and the merge gate run again afterwards.`
          : [
            `Autonomous run on **${laneLabel(rec.slot)}**, ${engine.model} (${engine.effort})${rec.dryRun ? ", dry run" : ""}.`,
            "",
            `Finding from the queue: **${finding}**${rec.finding?.route ? ` (route \`${rec.finding.route}\`)` : ""}.`,
            "",
            "Reproduce it on main with a red test, fix it, verify it, commit it and leave a receipt. The runner checks the guardrails and the frozen proof, and merges only with a complete review (ADR 0032)."
          ].join("\n"),
      metadata: { autoRun: { id: rec.id, kind: turn.steer ? "steer" : turn.repair ? "repair" : "brief" } }
    });
    } catch {
      return undefined;
    }

    const activity: AgentActivityItem[] = [];
    let progressText = "";
    let doneText: string | undefined;
    let narrator: RunNarratorController | null = null;
    let emit: (event: string, data: unknown) => void = () => undefined;
    let resolveEnd!: () => void;
    const ended = new Promise<void>((resolve) => {
      resolveEnd = resolve;
    });
    const startedAt = Date.now();
    let lastDirtyAt = 0;
    const worktreeBranch = rec.branch ?? `auto/${rec.id}`;

    const hubRun = this.opts.runs.start(
      { threadId, workspaceId: thread.workspaceId, agent: engine.agent, userMessageId: userMessage.id },
      async (emitRaw, signal) => {
        emit = emitRaw;
        // The thread's own Stop button stops the whole run (ADR 0027 decision 3).
        signal.addEventListener(
          "abort",
          () => {
            try {
              if (this.runner.isLive(rec.id)) this.runner.stop(rec.id);
            } catch {
              // Already finishing.
            }
          },
          { once: true }
        );
        emitRaw("route", {
          agentId: engine.agent,
          reason: `Auto-run ${laneLabel(rec.slot)} (${finding})`,
          scores: {},
          explicitOverride: true,
          model: rec.model ?? engine.model,
          effort: rec.effort ?? engine.effort,
          worktreeBranch
        });
        await ended;
      }
    );
    this.turns.set(rec.id, { hubRunId: hubRun.id });
    narrator = createRunNarrator({
      getRunId: () => hubRun.id,
      userRequest: rec.claim?.topic ?? finding,
      workspaceName: "Luka Hub",
      cwd: rec.worktree ?? this.opts.repoDir,
      antigravityAdapter: this.opts.narratorAdapter?.(),
      accounts: this.opts.accounts,
      emitNarration: (payload) => {
        emit("narration", payload);
        this.changed();
      },
      logWarn: (msg) => this.opts.log?.(msg)
    });
    this.changed(true);

    let editingTurn: EditingTurn | null = null;
    return {
      // The same boundaries and writer slot as every other editing run (ADR 0058, slice 3).
      begin: async (signal: AbortSignal) => {
        const live = this.opts.db.getThread(threadId);
        if (!this.opts.editing || !live || !rec.worktree) return;
        editingTurn = await this.opts.editing.start({
          workspace: { id: live.workspaceId, path: this.opts.repoDir, kind: "repo" }, thread: live, executionMode: "edit",
          cwd: rec.worktree, runId: hubRun.id, label: `Auto-run ${laneLabel(rec.slot)}`, signal,
          onWait: (holder) => emit("narration", { text: `Waiting for ${holder.label} to finish in this folder.`, phase: "waiting", at: new Date().toISOString() })
        });
      },
      settle: async () => { await editingTurn?.end("error"); },
      event: (ev: AgentEvent) => {
        if (ev.type === "thinking" || ev.type === "tool") {
          upsertRunActivity(activity, ev, 200);
          this.stepAt.set(rec.id, Date.now());
        }
        if (ev.type === "delta" || ev.type === "message") progressText = appendProgressText(progressText, ev);
        if (ev.type === "done") {
          if (ev.text) doneText = ev.text;
          return;
        }
        // A Stop or Steer kill shows as the run's end, not as an error card.
        if (ev.type === "error" && ev.error === "Aborted") return;
        if (ev.type === "start" && !ev.conversationId) return;
        const { raw: _raw, ...payload } = ev;
        void _raw;
        emit(ev.type, payload);
        if (ev.type === "tool" && (ev.toolStatus === "done" || ev.toolStatus === "error") && MUTATING_TOOL.test(ev.text ?? "") && Date.now() - lastDirtyAt > 3000) {
          lastDirtyAt = Date.now();
          emit("git_dirty", { workspaceId: thread.workspaceId, threadId });
        }
        if (narrator && this.watching(hubRun.id) && (ev.type === "thinking" || ev.type === "tool" || ev.type === "delta" || ev.type === "message")) {
          narrator.notifyActivity(activity, finalTurnText(progressText, doneText));
        }
        if (ev.type === "tool" || ev.type === "thinking") this.changed();
      },
      end: async (result, run, interrupted) => {
        try {
          await this.endTurn({ result, run, interrupted, threadId, activity, progressText, doneText, startedAt, emit, editingTurn });
        } catch (err) {
          this.opts.log?.(`[auto-run] could not record the turn in its thread: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          narrator?.stop();
          if (this.turns.get(run.id)?.hubRunId === hubRun.id) this.turns.delete(run.id);
          resolveEnd();
          this.changed(true);
        }
      }
    };
  }

  private async endTurn(t: {
    result: Parameters<TurnSink["end"]>[0];
    run: AutoRunRecord;
    interrupted: Parameters<TurnSink["end"]>[2];
    threadId: string;
    activity: AgentActivityItem[];
    progressText: string;
    doneText: string | undefined;
    startedAt: number;
    emit: (event: string, data: unknown) => void;
    editingTurn?: EditingTurn | null;
  }): Promise<void> {
    const { result, run, interrupted, threadId, activity, progressText, doneText, startedAt, emit } = t;
    const engine = laneEngine(run.slot);
    {
        const text = finalTurnText(progressText, doneText ?? result.finalText).trim();
        const failed = !interrupted && result.errors.length > 0;
        // With history on, this turn's own captures; never the branch standing in for the turn.
        const ended = t.editingTurn ? await t.editingTurn.end(interrupted ? "cancelled" : failed ? "error" : "completed") : null;
        const changedFiles = ended ? ended.files : run.worktree && fs.existsSync(run.worktree) ? await branchChanges(run.worktree) : undefined;
        const note =
          interrupted === "steer"
            ? "_Paused here so Luka could steer._"
            : interrupted === "stop"
              ? "_Stopped by Luka._"
              : interrupted === "timeout"
                ? "_The agent ran out of time._"
                : "";
        const error = !interrupted && result.errors.length ? result.errors[result.errors.length - 1] : undefined;
        const content = [text, note].filter(Boolean).join("\n\n") || (error ? `Error: ${error}` : "(No reply text.)");
        const message = this.opts.db.addMessage({
          threadId,
          role: "assistant",
          agent: engine.agent,
          content,
          metadata: {
            ...(activity.length ? { activity } : {}),
            ...(changedFiles ? { changedFiles } : {}),
            ...(ended?.review ? { review: ended.review } : {}),
            ...(interrupted ? { cancelled: true } : {}),
            ...(error ? { error } : {}),
            worktreePath: run.worktree,
            worktreeBranch: `auto/${run.id}`,
            model: run.model ?? engine.model,
            effort: run.effort ?? engine.effort,
            durationMs: Date.now() - startedAt,
            autoRun: { id: run.id, kind: "turn" }
          }
        });
        const wsId = this.opts.db.getThread(threadId)?.workspaceId ?? null;
        this.opts.db.recordAgentUsage({
          agent: engine.agent,
          workspaceId: wsId,
          threadId,
          kind: "autorun",
          model: run.model ?? engine.model,
          durationMs: Date.now() - startedAt,
          // This turn's own tokens (usage.ts): never agy's cumulative counters.
          ...(result.usage ? { inputTokens: result.usage.input, outputTokens: result.usage.output } : {}),
          response: { text: content, error }
        });
        if (error) {
          emit("error", { type: "error", agent: engine.agent, error });
        } else {
          emit("done", {
            type: "done",
            agent: engine.agent,
            text: content,
            messageId: message.id,
            ...(changedFiles ? { changedFiles } : {}),
            worktreeBranch: `auto/${run.id}`,
            model: run.model ?? engine.model,
            effort: run.effort ?? engine.effort,
            ...(result.conversationId ? { conversationId: result.conversationId } : {})
          });
        }
    }
  }

  /** One short receipt message in the run's thread when it reaches a final status. */
  private addReceipt(rec: AutoRunRecord): void {
    if (!rec.threadId || !FINAL_STATUSES.includes(rec.status)) return;
    const lines: string[] = [];
    const end = endOf(rec);
    const pr = rec.prUrl ? ` [PR #${prNumber(rec.prUrl)}](${rec.prUrl})` : "";
    if (rec.status === "merged") {
      lines.push(`**Merged** into main as \`${(rec.mergeCommit ?? "").slice(0, 7)}\`.${pr}`);
      if (rec.notice) lines.push("", rec.notice);
    } else if (end) {
      // The same sentence the card shows, then what the agent found, then the runner's own notes.
      lines.push(`**${end.sentence}**${pr}`);
      if (end.detail) lines.push("", end.detail);
      else if (rec.notice && END_RULES[end.kind].group === "needs-you") lines.push("", rec.notice);
    }
    for (const why of rec.reasons ?? []) if (why !== end?.sentence && why !== end?.detail) lines.push(`- ${why}`);
    if (rec.repairs?.length) lines.push(`- Repaired ${rec.repairs.length === 1 ? "once" : `${rec.repairs.length} times`}: ${rec.repairs.map((x) => x.summary).join("; ")}.`);
    const shots = this.shotsOf(rec.id).shots?.length ?? 0;
    if (shots) lines.push("", `${shots} screenshot${shots === 1 ? "" : "s"} of the change ${shots === 1 ? "is" : "are"} in the run's folder.`);
    if (this.runner.canResume(rec)) lines.push("", "Write below and the agent picks it up where it left off.");
    this.opts.db.addMessage({
      threadId: rec.threadId,
      role: "assistant",
      agent: laneEngine(rec.slot).agent,
      content: lines.join("\n"),
      metadata: { autoRun: { id: rec.id, kind: "receipt", status: rec.status } }
    });
  }

  private clearThreadWorktree(rec: AutoRunRecord): void {
    if (!rec.threadId) return;
    const thread = this.opts.db.getThread(rec.threadId);
    if (!thread) return;
    if (thread.worktreePath !== null || (rec.branch && thread.worktreeBranch !== rec.branch)) {
      this.opts.db.updateThread(rec.threadId, {
        worktreePath: null,
        ...(rec.branch ? { worktreeBranch: rec.branch } : {})
      });
    }
  }

  private finished(rec: AutoRunRecord): void {
    this.nameInBackground();
    this.turns.delete(rec.id);
    this.stepAt.delete(rec.id);
    try {
      if (rec.threadId && this.opts.db.getThread(rec.threadId)) {
        if (!rec.worktree || rec.status === "merged") {
          this.clearThreadWorktree(rec);
        }
        this.addReceipt(rec);
      }
    } catch (err) {
      this.opts.log?.(`[auto-run] could not add the receipt: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      this.scheduleRestart(rec);
    } catch (err) {
      this.opts.log?.(`[auto-run] could not schedule the restart: ${err instanceof Error ? err.message : String(err)}`);
    }
    // An ending Luka has to act on always tells him, also when nothing was pushed (ADR 0065).
    // A failed run still does too, until the hub starts the next try by itself.
    const end = endOf(rec);
    if (!rec.dryRun && ((end && END_RULES[end.kind].group === "needs-you") || rec.status === "failed")) {
      const paused = rec.status === "failed" && this.runner.ledger.pauseReason(rec.slot) === "quota";
      const latest = this.runner.ledger.get(rec.id) ?? rec;
      const job = rec.finding ? this.opts.db.findings.get(rec.finding.id) : null;
      const what = job ? jobTitle(job) : (rec.title ?? rec.finding?.title ?? rec.id);
      void this.pushNeedsYou(
        rec,
        paused
          ? `${(rec.reasons ?? []).join(" ")}${latest.stranded ? ` ${this.restartOf(latest).text}` : ""}`
          : `${what}: ${end?.sentence ?? rec.reasons?.[0] ?? ""}`
      );
    }
    if (!rec.dryRun) this.syncOutcomeRetro(rec.finding?.id, rec.id);
    if (this.opts.autoDispatch !== false && this.started) {
      void this.runner.sweepExpiredWorktrees().catch(() => undefined);
      this.dispatcher.onRunFinished(rec);
    }
    this.changed(true);
  }

  private openUrl(): string | undefined {
    return hubLink({ autoRuns: true }, { publicUrl: this.opts.publicUrl, open: this.opts.pushOpen });
  }

  private async send(message: PushMessage): Promise<void> {
    if (!this.opts.push) return;
    try {
      await this.opts.push.send(message);
    } catch (err) {
      this.opts.log?.(`[auto-run] push failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async pushNeedsYou(rec: AutoRunRecord, body: string): Promise<void> {
    if (this.pushedNeedsYou.has(rec.id)) return;
    this.pushedNeedsYou.add(rec.id);
    const url = this.openUrl();
    await this.send({
      title: `Auto-run ${laneLabel(rec.slot)} needs you`,
      body: body.trim().slice(0, 600),
      ...(url ? { clickUrl: url, actions: [{ action: "view", label: "Open", url, clear: true }] } : {}),
      priority: 4,
      tags: ["warning"]
    });
  }

  /** One calm summary per batch (ADR 0027 decision 4), unless every run already pushed. */
  private async batchDone(_batchId: string, runs: AutoRunRecord[]): Promise<void> {
    // What merged may have changed main: the QA kit looks again, now that nothing is running.
    void this.sweepIfDue();
    const real = runs.filter((r) => !r.dryRun);
    if (real.length === 0 || real.every((r) => this.pushedNeedsYou.has(r.id))) return;
    // Counted by how each run ended, in the card's words: never "held" or "no change".
    const ended = real.map((r) => ({ r, end: endOf(r) }));
    const kind = (...kinds: AutoRunEndKind[]) => ended.filter((x) => x.end && kinds.includes(x.end.kind)).length;
    const group = (g: "needs-you" | "again") => ended.filter((x) => x.end && END_RULES[x.end.kind].group === g).length;
    const parts = (
      [
        ["merged", kind("merged")],
        ["already fixed", kind("already-fixed")],
        [group("needs-you") === 1 ? "needs you" : "need you", group("needs-you")],
        ["to try again", group("again")],
        ["stopped", kind("stopped", "closed")],
        ["undone", kind("undone")]
      ] as const
    )
      .filter(([, n]) => n > 0)
      .map(([label, n]) => `${n} ${label}`);
    const details = ended
      .filter((x) => x.end && ["fixed", "needs-you"].includes(END_RULES[x.end.kind].group))
      .map((x) => {
        const job = x.r.finding ? this.opts.db.findings.get(x.r.finding.id) : null;
        const what = job ? jobTitle(job) : (x.r.title ?? x.r.id);
        return x.end!.kind === "merged" ? (x.r.title ?? what) : `${what}: ${x.end!.sentence}`;
      });
    const url = this.openUrl();
    await this.send({
      title: `Auto-runs done: ${parts.join(", ")}`,
      body: (details.length ? details.join("\n") : "Nothing merged this time.").slice(0, 800),
      ...(url ? { clickUrl: url, actions: [{ action: "view", label: "Open", url, clear: true }] } : {}),
      priority: 3,
      tags: ["robot"]
    });
  }

  // ---- Helpers for routes ----

  phaseWords(phase: NonNullable<AutoRunRecord["phase"]>): string {
    return phaseWords(phase);
  }
}

/** A run's thread title before the agent claims a topic: the job in Luka's words, never a seat or a number. */
function firstTitle(rec: AutoRunRecord): string {
  return clipWords(`${rec.finding?.title ?? rec.title ?? "A job"}${rec.dryRun ? " (dry run)" : ""}`, 120);
}

function ordinal(n: number): string {
  return n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}
