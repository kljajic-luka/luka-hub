import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildAntigravityChildEnv, classifyUsageSignal, type AgentEvent, type EffortLevel, type FileChangeSummary, type GitIdentity } from "@luka-ai-hub/core";
import { AGY_ACCOUNT_SLOTS } from "../agyAccounts.js";
import { interruptedWork } from "../usage/quotaWall.js";
import { createAgyTurn, readLogTail, type AgentTurn, type AgentTurnResult } from "./agentTurn.js";
import { WIP_COMMIT_SUBJECT, buildFailoverPrompt, clipLines, noSeatSentence, seatUnfit, wipPlan } from "./failover.js";
import { AUTO_RUN_SLOTS, CLAUDE_SLOT, CODEX_SLOT, laneEngine, laneKey, laneLabel, reviewPlan, seatOrder, slotsForPick } from "./lanes.js";
import { killStrays, parseLsofCwds } from "./strays.js";
import {
  AUTO_RUN_EFFORT,
  AUTO_RUN_LABEL,
  AUTO_RUN_MODEL,
  AUTO_RUN_MODEL_LABEL,
  REQUIRED_CHECK,
  RESULT_LINE_MAX,
  SIZE_LIMITS,
  autoRunBranchName,
  checkDiffGuardrails,
  checkMergeReady,
  classifyPushback,
  measureDiff,
  parseNumstat,
  classifyPath,
  parseRunResult,
  protectedReason,
  requiredCheckState,
  type AutoRunNoChange,
  type AutoRunResult,
  type MergeAuthorization,
  type PullRequestSnapshot
} from "./guardrails.js";
import {
  AutoRunLedger,
  attemptSpent,
  emptyTiming,
  emptyUsage,
  isNoChange,
  localDay,
  withTurn,
  type AutoRunBreach,
  type AutoRunPhase,
  type AutoRunProof,
  type AutoRunRecord,
  type AutoRunTiming,
  type AutoRunTurnNow
} from "./ledger.js";
import { extractCiExecutions, mergeCiExecutions } from "./throughput.js";
import { TASK_CHAR_BUDGET, buildFixerPack, estimateTokens, type PackActiveLesson } from "./pack.js";
import { MIN_QUOTA_HEADROOM, claudeRoom, quotaRoom, readingFromUsage, type QuotaReading } from "./quota.js";
import { STAGE_BUDGETS, breachOf, canRepair, describeBreach, triageBreach, turnCeilings, type BudgetBreach } from "./budget.js";
import { NO_TOKENS, compactCount, type TokenCounts } from "./usage.js";
import type { BreachFacts } from "./budget.js";
import type { PictureHint, PicturePair } from "./pictures.js";
import { parseProofSpec, proofSection, verifyProof, type ProofEnv, type ProofReceipt, type ProofVerdict } from "./proof.js";
import { formatFindings, runReview, type Reviewer, type ReviewOutcome } from "./review.js";
import { runCoverageReview } from "./coverage.js";
import { END_RULES, endOf, familyOf, resolveEnd, type AutoRunEnd, type BrokeHow, type EarlierTry, type EndCause, type PrOpenWhy } from "./endings.js";
import { isProtectedPath } from "../protectedPaths.js";
import {
  buildRepairPrompt,
  buildSteerFallbackContext,
  buildSteerPrompt,
  buildWrapUpPrompt,
  clipWords,
  fillAutoRunPrompt,
  formatPrContext,
  readClaim,
  promptSizes,
  readPromptTemplate,
  renderBoard,
  repairSummary,
  type BoardRun,
  type PrSummary,
  type PromptFinding,
  type RepairRequest
} from "./prompt.js";
import { findingLabel, findingOutcomeFor, shotsFindings, type Finding, type FindingStore, type JobPick, type ShotsManifest } from "./findings.js";
import type { OutcomeStore } from "./outcomes.js";

/**
 * Runs autonomous improvement runs (ADR 0026): one run per lane (each Google account on agy,
 * and Luka's Claude on Claude Code, ADR 0053), all in parallel, each in its own worktree. The
 * agent edits and commits only (push and `gh` are
 * blocked by the agent guards). This runner does the GitHub side one run at a time:
 * guardrails, local checks, rebase, push, PR, wait for CI, squash-merge, receipt.
 *
 * Since ADR 0027 the runner lives in the hub server (the CLI is a fallback). It records
 * each run's phase in the ledger, streams agy's stream-json live, and holds a control per
 * run so Luka can stop or steer it. Stop interrupts the agent, the local checks, the
 * publish queue and the CI wait; it never interrupts `git push`, `gh pr create` or
 * `gh pr merge`, and is checked between them, so nothing is ever half-merged.
 *
 * ADR 0028 makes it a merge train: a run rebases on the latest main before its checks and
 * again when main moved while it queued or waited for CI (the `verify` rule is strict, so
 * an out-of-date branch can't merge). A conflict, a red check or a guardrail miss goes back
 * to the same agent conversation as a repair turn, up to `MAX_REPAIRS` times, instead of
 * holding the run. Every repaired change goes through the same guardrails, checks and gate.
 */

export interface ShellResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  /** Killed because the step's signal was aborted (Stop or Steer). */
  aborted?: boolean;
}

export interface ShellOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Appends stdout and stderr to this file as they arrive. */
  logFile?: string;
  /** Aborting kills the command and everything it started. */
  signal?: AbortSignal;
}

export type Shell = (cmd: string, args: string[], opts: ShellOptions) => Promise<ShellResult>;

const OUTPUT_CAP = 2_000_000;

export const realShell: Shell = (cmd, args, opts) =>
  new Promise((resolve) => {
    // Killable commands get their own process group, so npm's children die with it.
    const detached = Boolean(opts.signal || opts.timeoutMs);
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: ["ignore", "pipe", "pipe"], detached });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    const log = opts.logFile ? fs.createWriteStream(opts.logFile, { flags: "a" }) : null;
    const killTree = (sig: NodeJS.Signals) => {
      try {
        if (detached && child.pid) process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch {
        // Already gone.
      }
    };
    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < OUTPUT_CAP) stdout += d.toString();
      log?.write(d);
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < OUTPUT_CAP) stderr += d.toString();
      log?.write(d);
    });
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          killTree("SIGTERM");
          setTimeout(() => killTree("SIGKILL"), 10_000).unref();
        }, opts.timeoutMs)
      : null;
    const onAbort = () => {
      aborted = true;
      killTree("SIGTERM");
      setTimeout(() => killTree("SIGKILL"), 5_000).unref();
    };
    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener("abort", onAbort, { once: true });
    let settled = false;
    const done = (code: number) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      log?.end();
      resolve({ code, stdout, stderr, timedOut, ...(aborted ? { aborted } : {}) });
    };
    child.on("error", (err) => {
      stderr += String(err);
      done(127);
    });
    child.on("close", (code) => done(code ?? 1));
  });

/** One agy turn's events, for the hub thread that shows the run (ADR 0027). */
export interface TurnSink {
  /** Before the agent starts: take the folder and capture where the turn begins (ADR 0058). */
  begin?(signal: AbortSignal): Promise<void>;
  /** Always called last, also when the turn threw before `end`. */
  settle?(): Promise<void>;
  event(ev: AgentEvent): void;
  /** `interrupted` says why the turn ended early: Luka steered, stopped, or it timed out. */
  end(result: AgentTurnResult, run: AutoRunRecord, interrupted: "steer" | "stop" | "timeout" | null): void | Promise<void>;
}

export interface RunnerHooks {
  /** A run's ledger row changed (phase, status, claim, files, PR). */
  onChange?: (run: AutoRunRecord) => void;
  /** A run was created (before it starts working). Returns fields to store on it. */
  onCreate?: (run: AutoRunRecord) => Partial<AutoRunRecord> | void;
  /** An agy turn starts; the sink gets its events. */
  onTurn?: (run: AutoRunRecord, turn: { prompt: string; steer?: string; fresh?: boolean }) => TurnSink | undefined;
  /** A run reached a final status. */
  onFinish?: (run: AutoRunRecord) => void;
  /** Every run of a batch has finished. */
  onBatchDone?: (batchId: string, runs: AutoRunRecord[]) => void;
  /** The QA sweep of main started or ended (ADR 0032, slice 2). */
  onSweep?: (sweep: QaSweep) => void;
  /** Run verified cleanly on its first pass (zero repair turns). */
  onVerifiedFirstPass?: (run: AutoRunRecord) => void;
  /** A Google seat's quota was just read (`agy usage`), for the reset clock. */
  onQuota?: (slot: number, reading: QuotaReading) => void;
}

/** What the runner needs from a seat that has an engine of its own (Claude, Codex). */
export interface EngineLane {
  /** The engine is set up on this hub (a cheap check, for the supervisor's card). */
  configured(): boolean;
  /** Live personal sign-in check before claiming work (ADR 0060). */
  signedIn?(): Promise<boolean>;
  /** The CLI answers; checked before each run. */
  available(): Promise<boolean>;
  /** The newest reading of the plan's windows, or null before the first one. */
  quota(): QuotaReading | null;
  turn: AgentTurn;
}

/** The Claude lane (ADR 0053). */
export type ClaudeLane = EngineLane;

export interface AutoRunnerOptions {
  repoDir: string;
  /** `.hub` of this hub: ledger, run folders, worktrees, account folders. */
  stateDir: string;
  agyBin: string;
  gitIdentity: GitIdentity;
  /** Default `accept-edits` (the hub's edit mode). */
  agyMode?: string;
  shell?: Shell;
  /** One agy turn; defaults to the hub's AntigravityAdapter with stream-json. */
  agentTurn?: AgentTurn;
  hooks?: RunnerHooks;
  /** Luka's Claude subscription as a lane of its own (ADR 0053). Without it only agy runs. */
  claude?: ClaudeLane;
  /**
   * Luka's ChatGPT plan as a seat (ADR 0057, slice e). It is a seat only while the ledger's
   * Codex switch is on, and the switch is off unless Luka turned it on.
   */
  codex?: EngineLane;
  /** Who drives the runs: the hub server or the CLI fallback. */
  owner?: "hub" | "cli";
  now?: () => Date;
  log?: (line: string) => void;
  /** Stop before pushing: worktree and commits stay local. */
  dryRun?: boolean;
  /** Open the PR but never merge it. */
  noMerge?: boolean;
  agentTimeoutMs?: number;
  ciTimeoutMs?: number;
  ciPollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /**
   * The pre-merge reviewer's transport (Claude, in the hub). The runner builds the chunks and
   * the manifest and judges the verdict (`review.ts`). Without one, nothing merges on its own.
   */
  reviewer?: Reviewer;
  /** Vitest's limit for one proof run on one tree. */
  proofTimeoutMs?: number;
  /**
   * The finding queue (ADR 0032, slice 2): every run claims one finding; with nothing
   * queued, nothing starts. The hub and the CLI share it through the hub's SQLite file.
   */
  findings: FindingStore;
  /** End-to-end auto-run outcomes & cohort yield metrics (ADR 0032, slice 5). */
  outcomes?: OutcomeStore;
  /** Owner-approved active lessons capped at 3 / 500 tokens (ADR 0032, slice 6). */
  activeLessons?: () => readonly PackActiveLesson[];
  /** Run the QA kit on main before a batch and queue what it finds (default true). */
  qaSweep?: boolean;
  /** The QA sweep's time limit (default 10 minutes). */
  qaSweepTimeoutMs?: number;
  /** Backoff pauses in ms for transient GitHub/network errors during push/PR/merge (Row 16). */
  githubRetryDelaysMs?: number[];
}

export type SlotAvailability =
  | { ok: true; reading: QuotaReading | null }
  | { ok: false; code: StartReasonCode; text: string; until?: string };

export const WORKTREE_RETENTION_DAYS = 7;

export function isTransientGitHubError(stderr: string): boolean {
  return /(?:^|\b)(?:50[0234]|52\d)\b|rate limit|abuse|secondary rate|timeout|timed out|could not resolve host|connection (?:reset|refused|closed|timed out)|econnreset|etimedout|enotfound|eai_again|tls handshake|ssl|network is unreachable|bad gateway|service unavailable|http 5\d\d/i.test(stderr);
}

/** The last QA sweep of main, in `.hub/auto-run/sweep.json`. */
export interface QaSweep {
  status: "running" | "done" | "failed";
  at: string;
  /** origin/main when it ran; a batch on the same main skips the sweep. */
  sha?: string;
  /** Findings in this sweep, and how many were new. */
  issues?: number;
  created?: number;
  reason?: string;
}

const CHECK_SCRIPTS = ["typecheck", "lint", "test", "build"] as const;
export const SWEEP_ROUTES = ["/", "/thread", "/?autoRuns=1"] as const;
/** Repair turns per run (ADR 0028), including result-file repairs. */
export const MAX_REPAIRS = 2;
/** Publish attempts per run when main moves under the PR (rebase, force-push, CI again). */
export const MAX_PUBLISH_ATTEMPTS = 3;

/** `gh pr merge` refused because the branch is behind main (strict required checks). */
export function isBehindMain(stderr: string): boolean {
  return /not up to date|out of date|is behind|base branch (?:was )?modified|head branch was modified/i.test(stderr);
}

/** A finished turn, with the commands it ran (the evidence a failover hands on). */
type StepResult = AgentTurnResult & { tools: AgentEvent[] };

/** One agy turn: the first brief, Luka's steer, or a repair request from the runner. */
interface TurnSpec {
  prompt: string;
  conversationId?: string;
  steer?: string;
  /** The repair's one-line summary, when this turn is a repair (ADR 0028). */
  repair?: string;
  /** The short turn after a budget stop that only writes the result file (ADR 0032 slice 3). */
  wrapUp?: boolean;
  fallback?: string;
}

/** Where publishing ended: a final record, or a problem the agent can repair. */
type PublishOutcome = { record: AutoRunRecord } | { repair: RepairRequest; hasPr: boolean };

function conflictRequest(files: string[]): RepairRequest {
  return { kind: "conflict", reasons: ["Conflicts with what merged into main meanwhile."], details: files.join("\n") };
}

/** A proof the agent can still fix: it edited a frozen file, or the change does not make the proof pass. */
function proofRepair(v: ProofVerdict): RepairRequest | null {
  if (v.status !== "frozen-edited" && v.status !== "head-failed") return null;
  return { kind: "proof", reasons: [v.reason], ...(v.details ? { details: v.details } : {}) };
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

type RunResultFile =
  | { kind: "missing" }
  | { kind: "invalid"; error: string; details?: string }
  | { kind: "valid"; result: AutoRunResult }
  | { kind: "no-change"; noChange: AutoRunNoChange };

function stripResultCodeFence(text: string): string {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  const m = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return m ? m[1].trim() : trimmed;
}

function jsonParseDetails(text: string, err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const pos = /position\s+(\d+)/i.exec(msg);
  if (!pos) return `Parser error: ${msg.slice(0, 200)}`;
  const at = Number(pos[1]);
  const start = Math.max(0, at - 60);
  const end = Math.min(text.length, at + 60);
  const snippet = text.slice(start, end).replace(/\s+/g, " ");
  return `Parser error: ${msg.slice(0, 180)}\nAround position ${at}: \`${snippet}\``;
}

function readResultFile(file: string): RunResultFile {
  let rawText: string;
  try {
    rawText = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    throw err;
  }
  const cleanText = rawText.replace(/^\uFEFF/, "").trim();
  let raw: unknown;
  try {
    raw = JSON.parse(cleanText);
  } catch (err) {
    const unfenced = stripResultCodeFence(cleanText);
    if (unfenced !== cleanText) {
      try {
        raw = JSON.parse(unfenced);
      } catch (innerErr) {
        return { kind: "invalid", error: "The result file contains invalid JSON.", details: jsonParseDetails(unfenced, innerErr) };
      }
    } else {
      return { kind: "invalid", error: "The result file contains invalid JSON.", details: jsonParseDetails(cleanText, err) };
    }
  }
  const parsed = parseRunResult(raw);
  if (parsed.noChange) return { kind: "no-change", noChange: parsed.noChange };
  return parsed.result
    ? { kind: "valid", result: parsed.result }
    : { kind: "invalid", error: parsed.error ?? "The result file does not match the required shape." };
}

function countLines(file: string): number {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 1_000_000));
      fs.readSync(fd, buf, 0, buf.length, 0);
      if (buf.includes(0)) return 0;
      let n = 0;
      for (const b of buf) if (b === 10) n += 1;
      return buf.length > 0 && buf[buf.length - 1] !== 10 ? n + 1 : n;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return 0;
  }
}

/** The last lines of a check's output, without colors: what a repair turn needs to see. */
export function outputTail(text: string, maxLines = 40, maxChars = 4000): string {
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\u001b\[[0-9;]*m/g, "").replace(/\r/g, "");
  const lines = plain.split("\n").filter((l) => l.trim());
  return lines.slice(-maxLines).join("\n").slice(-maxChars);
}

/** More red files than this is not a busy Mac. */
const RETEST_MAX_FILES = 10;

/** The test files vitest calls failed. None when the run broke in any other way, so it stays red. */
export function failedTestFiles(output: string): string[] {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\u001b\[[0-9;]*m/g, "");
  if (/Unhandled Errors?\b|Failed Suites/.test(plain)) return [];
  return [...new Set([...plain.matchAll(/^\s*FAIL\s+([\w@./-]+\.test\.[cm]?[jt]sx?)(?=\s|$)/gm)].map((m) => m[1]))];
}

const MUTATING_TOOL = /write|replace|edit|create|delete|remove|move|rename|patch|run_command|commit|^bash$/i;

/**
 * Claude Code and Codex load the repo's CLAUDE.md or AGENTS.md by themselves, and both are
 * written for a session with Luka in it.
 */
const CLAUDE_LANE_NOTE = [
  "",
  "## Where this prompt wins over CLAUDE.md and AGENTS.md",
  "",
  "Nobody is here to answer: don't ask questions, don't wait, and don't start background work you won't finish. Skip their session-end steps (STATE.md, lessons, ledgers) and their push, PR and merge steps; the runner does GitHub.",
  ""
].join("\n");

/**
 * What a turn's end says about a usage limit: the seat is out ("quota") or was only slowed
 * down ("transient"). Claude and Codex say it in the turn's own error. agy says it on stderr,
 * so its log is read too, but only while the turn left no result file: a finished turn's log can
 * quote a 429 from a test it ran.
 */
export function turnPushback(slot: number, agent: Pick<AgentTurnResult, "errors" | "limit">, logTail: string | null): "quota" | "transient" | null {
  const engine = laneEngine(slot).agent;
  if (engine === "antigravity") {
    if (logTail === null && agent.errors.length === 0) return null;
    return classifyPushback(`${agent.errors.join("\n")}\n${logTail ?? ""}`);
  }
  if (agent.limit) return agent.limit;
  const signal = agent.errors.length ? classifyUsageSignal({ agentId: engine, error: agent.errors.join("\n") }) : null;
  if (signal?.status !== "rate_limited") return null;
  return signal.code === "quota_exceeded" ? "quota" : "transient";
}

/** Whose limit it was, as the run's reason says it. */
function limitSentence(slot: number): string {
  const engine = laneEngine(slot).agent;
  return engine === "antigravity" ? "Google pushed back (quota or rate limit)" : `${laneLabel(slot)}'s limit was reached`;
}

export const START_REASON_CODES = ["not_signed_in", "paused_by_luka", "paused_for_quota", "working", "low_quota", "cap", "empty_queue"] as const;
export type StartReasonCode = (typeof START_REASON_CODES)[number];

/** Why a seat did not start: a code the app can act on, and the plain sentence the command line prints. */
export interface StartReason {
  slot: number;
  code: StartReasonCode;
  text: string;
  /** When it ends: the pause, or the reset of the window that is low. */
  until?: string;
  /** For `low_quota`: what the limiting window has left and what a run needs. */
  quota?: { leftPercent: number; neededPercent: number; window: "5h" | "week" | null };
}

/** The checks a start goes through, in order (the supervisor's start checklist). */
export const START_STEPS = ["kill_switch", "identity", "seats", "quota", "main", "claim"] as const;
export type StartStepId = (typeof START_STEPS)[number];

export interface StartStepReport {
  id: StartStepId;
  status: "ok" | "failed";
  detail: string;
}

export interface StartBatchOptions {
  dryRun?: boolean;
  noMerge?: boolean;
  /** Luka tapped Run on this finding: one run, on that finding or none. */
  findingId?: number;
  /** Optional explicit agent/model/effort pick for this job (ADR 0065). */
  pick?: JobPick;
  /** Start at most this many runs, on the first seats in the given order that pass their gates. */
  max?: number;
  /** Each check as it ends, for the start checklist. */
  onStep?: (step: StartStepReport) => void;
}

export interface BatchStart {
  batchId: string;
  runs: AutoRunRecord[];
  /** Why requested seats were not started, one entry per seat. */
  reasons: StartReason[];
  /** The same reasons as plain sentences, for the command line. */
  skipped: string[];
  done: Promise<AutoRunRecord[]>;
}

/** The low-quota reason for a seat, from the reading that turned it away. */
function lowQuotaReason(slot: number, reading: QuotaReading, room: { reason?: string; blocking?: { window: "5h" | "week"; left: number; min: number } }): StartReason {
  const window = room.blocking?.window ?? reading.limiting;
  const until = reading.windows.find((w) => w.window === window)?.resetsAt ?? undefined;
  return {
    slot,
    code: "low_quota",
    text: `${laneLabel(slot)}: ${room.reason}, so it did not start.`,
    ...(until ? { until } : {}),
    quota: {
      leftPercent: Math.round((room.blocking?.left ?? reading.headroom) * 100),
      neededPercent: Math.round((room.blocking?.min ?? MIN_QUOTA_HEADROOM) * 100),
      window
    }
  };
}

function joinLabels(slots: readonly number[]): string {
  return slots.map(laneLabel).join(", ");
}

/** Stop or Steer for one live run. */
class RunControl {
  /** The step that Stop or Steer may interrupt right now. */
  abort: AbortController | null = null;
  stopRequested = false;
  stopReason = "Stopped by Luka";
  /** The hub is shutting down: not Luka's call, so the job runs again by itself (ADR 0065, row 13). */
  stoppedByHub = false;
  steer: string | null = null;
  readonly stopSignal: Promise<void>;
  private resolveStop!: () => void;
  done: Promise<AutoRunRecord> = Promise.resolve(undefined as unknown as AutoRunRecord);

  constructor() {
    this.stopSignal = new Promise<void>((resolve) => {
      this.resolveStop = resolve;
    });
  }

  stop(reason?: string, o: { hub?: boolean } = {}) {
    this.stopRequested = true;
    if (reason) this.stopReason = reason;
    if (o.hub) this.stoppedByHub = true;
    this.resolveStop();
    this.abort?.abort();
  }

  /** In the publish queue or publishing: steering is refused from here on. */
  publishing = false;
  private steerable = true;

  requestSteer(message: string) {
    this.steer = message;
    if (this.steerable) this.abort?.abort();
  }

  /**
   * A fresh interruptible step. Stop always interrupts it; a pending or new steer only
   * interrupts a steerable step (the agent and the first local checks), so a steer during
   * preparing waits for the agent, and one during the checks goes back to the agent.
   */
  step(steerable = true): AbortSignal {
    this.abort = new AbortController();
    this.steerable = steerable;
    if (this.stopRequested || (steerable && this.steer !== null)) this.abort.abort();
    return this.abort.signal;
  }
}

/** Paths of one run, derived from its id. Everything the agent may write is in `runDir`. */
interface RunPaths {
  runDir: string;
  claimFile: string;
  /** The board (ADR 0028): the other runs and this run's diff budget, kept fresh. */
  boardFile: string;
  resultFile: string;
  /** The agent's proof spec (ADR 0032), next to the result file. */
  proofFile: string;
  promptFile: string;
  logFile: string;
  worktree: string;
}

/** Finished runs a message from Luka can wake, when their ending allows it (`canResumeEnd`). */
const RESUMABLE: readonly AutoRunRecord["status"][] = ["held", "stopped", "failed", "ready"];

/** An ending that closed the job, or that another run took over, leaves nothing to pick up. */
function canResumeEnd(rec: AutoRunRecord): boolean {
  const kind = endOf(rec)?.kind;
  return kind !== undefined && !["merged", "already-fixed", "undone", "closed", "superseded", "dry-run"].includes(kind);
}

/** Why GitHub or the gate will not take it, in words that say what to do. */
function mergeRefusal(pr: PullRequestSnapshot, reasons: readonly string[]): string {
  const check = requiredCheckState(pr);
  if (pr.mergeable === "CONFLICTING") return "It clashes with a newer change. Write below to have the agent bring it up to date.";
  if (check === "failed") return "The checks on GitHub are red, so it can't merge. Write below what to change, or close it.";
  if (check !== "passed") return "The checks on GitHub are not done yet. Try again in a few minutes.";
  return `It can't merge: ${reasons[0] ?? "the merge gate said no."}`;
}

export class RunnerError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string
  ) {
    super(message);
  }
}

/** The agy account slots and their emails from `.hub/agy-accounts.json` (ADR 0013). */
export function agyAccounts(stateDir: string): { slot: number; email: string | null; signedIn: boolean }[] {
  let emails: Record<string, string> = {};
  try {
    emails = (JSON.parse(fs.readFileSync(path.join(stateDir, "agy-accounts.json"), "utf8")) as { emails?: Record<string, string> }).emails ?? {};
  } catch {
    emails = {};
  }
  return AGY_ACCOUNT_SLOTS.map((slot) => {
    const email = emails[String(slot)] || null;
    return { slot, email, signedIn: Boolean(email) && fs.existsSync(path.join(stateDir, "agy-accounts", String(slot))) };
  });
}

export function signedInAgySlots(stateDir: string): number[] {
  return agyAccounts(stateDir)
    .filter((a) => a.signedIn)
    .map((a) => a.slot);
}

export class AutoRunner {
  readonly ledger: AutoRunLedger;
  private readonly sh: Shell;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly agentTurn: AgentTurn;
  private readonly controls = new Map<string, RunControl>();
  /** Pushing, CI and merging happen one run at a time, so each rebases on the last merge. */
  private publishQueue: Promise<unknown> = Promise.resolve();
  /** Runs in the publish queue, first one publishing now (for "2nd in line"). */
  private readonly publishOrder: string[] = [];
  /** The HEAD each run last passed the local checks on, so publishing skips a repeat. */
  private readonly checkedHead = new Map<string, string>();
  /** The newest `agy usage` reading per slot, for the supervisor and the ledger. */
  private readonly quotaSeen = new Map<number, QuotaReading>();
  /** Runs started while others still work join their batch: one summary per batch. */
  private readonly batches = new Map<string, { pending: number; ids: string[] }>();
  private boardTimer: NodeJS.Timeout | null = null;
  /**
   * Worktree add/remove and branch deletes in the main checkout run one at a time: parallel
   * runs would otherwise collide on `.git/config.lock` and fail (seen with three runs at once).
   */
  private repoLock: Promise<unknown> = Promise.resolve();
  /** One proof at a time across all runs (ADR 0032): three runs can arrive together. */
  private proofLock: Promise<unknown> = Promise.resolve();
  /** One QA sweep at a time (two triggers can arrive together). */
  private sweepLock: Promise<unknown> = Promise.resolve();
  /**
   * One clone or install of dependencies at a time. The QA sweep no longer runs before a
   * batch, so it can meet a run that is getting ready; both read the main checkout's
   * `node_modules` or npm's cache.
   */
  private depsLock: Promise<unknown> = Promise.resolve();
  private sweeping: QaSweep | null = null;
  /** When each live run last renewed its finding's lease. */
  private readonly renewedAt = new Map<string, number>();

  constructor(private readonly opts: AutoRunnerOptions) {
    this.sh = opts.shell ?? realShell;
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => undefined);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.agentTurn = opts.agentTurn ?? createAgyTurn({ agyBin: opts.agyBin });
    this.ledger = new AutoRunLedger(path.join(this.autoRunDir, "ledger.json"), this.now);
  }

  get autoRunDir(): string {
    return path.join(this.opts.stateDir, "auto-run");
  }

  get stopFile(): string {
    return path.join(this.autoRunDir, "STOP");
  }

  get killSwitchOn(): boolean {
    return fs.existsSync(this.stopFile);
  }

  accountHome(slot: number): string {
    return path.join(this.opts.stateDir, "agy-accounts", String(slot));
  }

  /** The engine of a seat that is not a Google account. Codex runs only when its switch is on or explicitly picked for a job. */
  private lane(slot: number, allowPickedCodex = false): EngineLane | undefined {
    if (slot === CLAUDE_SLOT) return this.opts.claude;
    if (slot === CODEX_SLOT) return allowPickedCodex || this.codexSeat().on ? this.opts.codex : undefined;
    return undefined;
  }

  /** The Codex seat's switch: whether this hub has Codex at all, and whether Luka turned the seat on. */
  codexSeat(): { available: boolean; on: boolean } {
    const available = Boolean(this.opts.codex);
    return { available, on: available && this.ledger.codexSeat() };
  }

  /** The chain a run looks for a seat in: Luka's stored order, Codex only while its switch is on. */
  seatChain(): number[] {
    return seatOrder(this.ledger.seatOrderSetting(), { codex: this.codexSeat().on });
  }

  /** Every seat this hub has, in the chain's order. */
  accounts(): { slot: number; email: string | null; signedIn: boolean }[] {
    const engine = (slot: number) => {
      const lane = this.lane(slot);
      return lane ? [{ slot, email: null, signedIn: lane.configured() }] : [];
    };
    const all = [...agyAccounts(this.opts.stateDir), ...engine(CLAUDE_SLOT), ...engine(CODEX_SLOT)];
    return this.seatChain().flatMap((slot) => all.find((a) => a.slot === slot) ?? []);
  }

  signedInSlots(): number[] {
    return this.accounts()
      .filter((a) => a.signedIn)
      .map((a) => a.slot);
  }

  /** The identity the agent commits as; the hub resolves it before each start. */
  setGitIdentity(identity: GitIdentity): void {
    this.opts.gitIdentity = identity;
  }

  isLive(id: string): boolean {
    return this.controls.has(id);
  }

  liveIds(): string[] {
    return [...this.controls.keys()];
  }

  private git(args: string[], cwd = this.opts.repoDir, extra: Partial<ShellOptions> = {}) {
    if (cwd === this.opts.repoDir && (args[0] === "worktree" || (args[0] === "branch" && args[1] === "-D"))) {
      const run = this.repoLock.then(() => this.sh("git", args, { cwd, ...extra }));
      this.repoLock = run.catch(() => undefined);
      return run;
    }
    return this.sh("git", args, { cwd, ...extra });
  }

  private gh(args: string[], cwd = this.opts.repoDir) {
    return this.sh("gh", args, { cwd });
  }

  private patch(id: string, patch: Partial<AutoRunRecord>): AutoRunRecord | undefined {
    const rec = this.ledger.update(id, patch);
    if (rec) {
      this.findingAfterPatch(rec, patch);
      this.outcomeAfterPatch(rec, patch);
      this.opts.hooks?.onChange?.(rec);
      this.scheduleBoards();
    }
    return rec;
  }

  /** Keeps SQLite outcome records in sync with meaningful ledger updates (slice 5). */
  private outcomeAfterPatch(rec: AutoRunRecord, patch: Partial<AutoRunRecord>): void {
    if (!this.opts.outcomes || !rec.finding) return;
    const meaningful =
      "status" in patch ||
      "proof" in patch ||
      "review" in patch ||
      "breach" in patch ||
      "quota" in patch ||
      "claudeQuota" in patch ||
      "diff" in patch ||
      "revert" in patch ||
      "title" in patch ||
      "prUrl" in patch ||
      "mergeCommit" in patch ||
      "timing" in patch ||
      Boolean(patch.usage && !patch.usage.now);
    if (!meaningful) return;
    try {
      this.opts.outcomes.syncRun(rec, undefined, this.now());
    } catch (err) {
      this.log(`${laneLabel(rec.slot)} ${rec.id}: could not record outcome: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Keeps the run's finding in step with the run: a live run renews its lease (at most once
   * a minute), and a final status or a merged revert settles it (`findingOutcomeFor`).
   */
  private findingAfterPatch(rec: AutoRunRecord, patch: Partial<AutoRunRecord>): void {
    const f = rec.finding;
    if (!f) return;
    const now = this.now();
    try {
      if (rec.status === "running") {
        const last = this.renewedAt.get(rec.id) ?? 0;
        if (now.getTime() - last >= 60_000 || patch.phase === "building") {
          this.renewedAt.set(rec.id, now.getTime());
          this.opts.findings.renew(f, rec.id, now, { building: patch.phase === "building" });
        }
        return;
      }
      if (!patch.status && patch.revert?.status !== "merged") return;
      this.renewedAt.delete(rec.id);
      const outcome = findingOutcomeFor(rec);
      if (outcome) this.opts.findings.settle(f, rec.id, outcome, now);
    } catch (err) {
      this.log(`${laneLabel(rec.slot)} ${rec.id}: could not update ${findingLabel(f.id)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * The run still holds its finding's latest fencing token (and renews the lease). A run
   * from before the queue never had a claim, so nothing can be claimed over it.
   */
  private holdsFinding(id: string): boolean {
    const rec = this.ledger.get(id);
    if (!rec) return false;
    if (!rec.finding) return true;
    return this.opts.findings.renew(rec.finding, id, this.now());
  }

  /** Who holds the finding now, for the reason when this run lost it. */
  private findingLost(id: string): string {
    const rec = this.ledger.get(id);
    const f = rec?.finding ? this.opts.findings.get(rec.finding.id) : null;
    const label = rec?.finding ? findingLabel(rec.finding.id) : "Its finding";
    if (!f) return `${label} is gone from the queue.`;
    if (f.claimRunId && f.claimRunId !== id) return `${label} was claimed again by ${f.claimRunId} after this run's lease expired.`;
    return `${label} is no longer claimed by this run (${f.status}).`;
  }

  private recordTiming(id: string, fn: (t: AutoRunTiming) => AutoRunTiming): void {
    const cur = this.ledger.get(id)?.timing ?? emptyTiming();
    const next = fn({ ...cur, ...(cur.ciChecks ? { ciChecks: [...cur.ciChecks] } : {}) });
    this.patch(id, { timing: next });
  }

  private setPhase(id: string, phase: AutoRunPhase) {
    this.patch(id, { phase });
  }

  private paths(rec: Pick<AutoRunRecord, "id" | "slot" | "startedAt" | "worktree">): RunPaths {
    const runDir = path.join(this.autoRunDir, "runs", rec.id);
    return {
      runDir,
      claimFile: path.join(runDir, "claim.txt"),
      boardFile: path.join(runDir, "board.md"),
      resultFile: path.join(runDir, "result.json"),
      proofFile: path.join(runDir, "proof.json"),
      promptFile: path.join(runDir, "prompt.md"),
      logFile: path.join(runDir, "agy.log"),
      worktree: rec.worktree ?? path.join(this.autoRunDir, "worktrees", rec.id)
    };
  }

  /** Checks that must hold before any run starts. Returns the reasons it can't. */
  async preflight(dryRun = this.opts.dryRun): Promise<string[]> {
    const problems: string[] = [];
    if (this.killSwitchOn) problems.push(`Kill switch is on (${this.stopFile}). Turn it off to allow runs.`);
    if (dryRun) return problems;
    const login = await this.gh(["api", "user", "--jq", ".login"]);
    if (login.code !== 0) problems.push(`gh is not signed in: ${login.stderr.trim()}`);
    else if (login.stdout.trim() !== "kljajic-luka") problems.push(`gh is signed in as ${login.stdout.trim()}, not kljajic-luka (AGENTS.md rule 7).`);
    const remote = await this.git(["remote", "get-url", "origin"]);
    if (!/github\.com[:/]kljajic-luka\/luka-hub(?:\.git)?$/i.test(remote.stdout.trim())) {
      problems.push(`origin is ${remote.stdout.trim() || "missing"}, not kljajic-luka/luka-hub.`);
    }
    return problems;
  }

  /** Fails loudly when the chosen model+effort is not on this account, instead of using another model. */
  async modelAvailable(slot: number, signal?: AbortSignal, model = AUTO_RUN_MODEL, effort: string = AUTO_RUN_EFFORT, allowPickedCodex = false): Promise<boolean> {
    if (laneEngine(slot).agent !== "antigravity") return (await this.lane(slot, allowPickedCodex)?.available().catch(() => false)) ?? false;
    const env = buildAntigravityChildEnv(process.env, { home: this.accountHome(slot) });
    const res = await this.sh(this.opts.agyBin, ["models"], { cwd: this.opts.repoDir, env, timeoutMs: 90_000, ...(signal ? { signal } : {}) });
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return res.code === 0 && new RegExp(`\\b${esc(model)}-${esc(effort)}\\b`).test(res.stdout);
  }

  /**
   * The account's quota for the auto-run model, from `agy usage --json` run with that slot's
   * own HOME (read-only: it spends no quota). Null when agy gave nothing usable.
   */
  async readQuota(slot: number, signal?: AbortSignal, allowPickedCodex = false): Promise<QuotaReading | null> {
    if (laneEngine(slot).agent !== "antigravity") {
      const reading = this.lane(slot, allowPickedCodex)?.quota() ?? null;
      if (reading) this.quotaSeen.set(slot, reading);
      return reading;
    }
    const env = buildAntigravityChildEnv(process.env, { home: this.accountHome(slot) });
    const res = await this.sh(this.opts.agyBin, ["usage", "--json"], { cwd: this.opts.repoDir, env, timeoutMs: 30_000, ...(signal ? { signal } : {}) });
    if (res.code !== 0) return null;
    try {
      const reading = readingFromUsage(JSON.parse(res.stdout), AUTO_RUN_MODEL_LABEL, this.now());
      if (reading) {
        this.quotaSeen.set(slot, reading);
        this.opts.hooks?.onQuota?.(slot, reading);
      }
      return reading;
    } catch {
      return null;
    }
  }

  /** The newest quota reading of a slot, for the supervisor (undefined before the first batch). */
  lastQuota(slot: number): QuotaReading | undefined {
    return this.quotaSeen.get(slot);
  }

  /**
   * Before a slot claims a finding: skip it when its limiting window has too little left.
   * Per account, so a slot with room still starts while another waits. When agy cannot be
   * read the slot starts anyway (the pushback pause is the backstop), and the log says so.
   */
  private async quotaGate(slot: number, allowPickedCodex = false): Promise<{ reading: QuotaReading | null; skip?: StartReason }> {
    const reading = await this.readQuota(slot, undefined, allowPickedCodex);
    if (!reading) {
      this.log(`${laneLabel(slot)}: could not read its quota; starting without the headroom check.`);
      return { reading };
    }
    const room = laneEngine(slot).agent === "antigravity" ? quotaRoom(reading, MIN_QUOTA_HEADROOM, this.now()) : claudeRoom(reading, this.now());
    return room.ok ? { reading } : { reading, skip: lowQuotaReason(slot, reading, room) };
  }

  /** Checks whether one slot can start a job right now (used by the self-starting dispatcher). */
  async probeSlot(slot: number, opts?: { picked?: boolean }): Promise<SlotAvailability> {
    const picked = opts?.picked === true;
    const account = this.accounts().find((a) => a.slot === slot);
    const lane = this.lane(slot, picked);
    if (lane?.signedIn) {
      if (!(await lane.signedIn().catch(() => false))) {
        return {
          ok: false,
          code: "not_signed_in",
          text: slot === CODEX_SLOT ? "Codex is not signed in with your ChatGPT plan. Check it in Usage." : "Claude is not signed in. Check your personal Claude sign-in in Usage."
        };
      }
    } else if (!account?.signedIn && !(picked && lane?.configured())) {
      return { ok: false, code: "not_signed_in", text: `${laneLabel(slot)} is not signed in.` };
    }
    const paused = this.ledger.pausedUntil(slot);
    if (paused) {
      const code = this.ledger.pauseReason(slot) === "luka" ? "paused_by_luka" : "paused_for_quota";
      return { ok: false, code, text: `${laneLabel(slot)} is paused until ${paused.toISOString()}.`, until: paused.toISOString() };
    }
    if (this.ledger.runs().some((r) => r.slot === slot && r.status === "running")) {
      return { ok: false, code: "working", text: `${laneLabel(slot)} is already working.` };
    }
    const gate = await this.quotaGate(slot, picked);
    if (gate.skip) {
      return { ok: false, code: gate.skip.code, text: gate.skip.text, ...(gate.skip.until ? { until: gate.skip.until } : {}) };
    }
    return { ok: true, reading: gate.reading };
  }

  /** Engine families that already tried `findingId` with a retryable/second-opinion ending since `triesFrom`. */
  earlierFamilies(findingId: number): Set<string> {
    const f = this.opts.findings.get(findingId);
    const from = f ? Date.parse(f.triesFrom) || 0 : 0;
    const families = new Set<string>();
    for (const r of this.ledger.runs()) {
      if (r.finding?.id !== findingId || r.status === "running") continue;
      if (Date.parse(r.startedAt) < from) continue;
      const end = endOf(r);
      if (end && END_RULES[end.kind].finding === "release") {
        families.add(familyOf(r.failover?.from ?? r.slot));
      }
    }
    return families;
  }

  /** Claims and starts one specific finding on `slot` for the self-starting dispatcher. Returns null if already taken. */
  async startJob(
    slot: number,
    findingId: number,
    o: { pick?: JobPick; dryRun?: boolean; noMerge?: boolean; quota?: QuotaReading; skipRefreshMain?: boolean } = {}
  ): Promise<{ rec: AutoRunRecord; done: Promise<AutoRunRecord> } | null> {
    const dryRun = o.dryRun ?? this.opts.dryRun ?? false;
    const noMerge = o.noMerge ?? this.opts.noMerge ?? false;
    const problems = await this.preflight(dryRun);
    if (problems.length) throw new RunnerError(409, problems.join("\n"));
    if (!o.skipRefreshMain) await this.refreshMain();
    const joined = [...this.batches.entries()].find(([, b]) => b.pending > 0)?.[0];
    const batchId = joined ?? `b-${crypto.randomBytes(3).toString("hex")}`;
    const run = this.createRun(slot, batchId, {
      dryRun,
      noMerge,
      quota: o.quota,
      findingId,
      ...(o.pick ? { pick: o.pick } : {}),
      autoOnly: true
    });
    if (!run) return null;
    if (!dryRun) this.opts.outcomes?.recordSlotRequest({ batchId, slot, outcome: "started", runId: run.rec.id, at: this.now() });
    const batch = this.batches.get(batchId) ?? { pending: 0, ids: [] };
    this.batches.set(batchId, batch);
    batch.pending += 1;
    batch.ids.push(run.rec.id);
    const context = (async () => {
      if (!dryRun) {
        await this.gh(["label", "create", AUTO_RUN_LABEL, "--color", "6E56CF", "--description", "Autonomous improvement run (ADR 0026)", "--force"]);
      }
      return dryRun ? "" : await this.prContext();
    })();
    const done = this.drive(run.rec, run.control, { context }).finally(() => this.settledInBatch(batchId));
    run.control.done = done;
    return { rec: this.ledger.get(run.rec.id) ?? run.rec, done };
  }

  /** Fetches `origin/main` and returns its commit ("" when git gave none). */
  async refreshMain(): Promise<{ sha: string; fetched: boolean }> {
    const fetch = await this.git(["fetch", "--quiet", "origin", "main"], this.opts.repoDir, { timeoutMs: 120_000 });
    const sha = (await this.git(["rev-parse", "origin/main"])).stdout.trim();
    return { sha, fetched: fetch.code === 0 };
  }

  async prContext(): Promise<string> {
    const list = async (state: string, limit: number): Promise<PrSummary[]> => {
      const res = await this.gh(["pr", "list", "--state", state, "--limit", String(limit), "--json", "number,title,headRefName"]);
      if (res.code !== 0) return [];
      try {
        return JSON.parse(res.stdout) as PrSummary[];
      } catch {
        return [];
      }
    };
    return formatPrContext(await list("open", 20), await list("merged", 12));
  }

  /**
   * Starts one run per eligible slot and returns at once with their ledger rows; `done`
   * settles when every run has finished. Throws when a preflight check fails. Every seat
   * that does not start gets a coded reason, and each check reports to `onStep` as it ends.
   * It never waits for the QA sweep: that runs on its own trigger (`sweepMain`).
   */
  async startBatch(slots: number[], cap: number, o: StartBatchOptions = {}): Promise<BatchStart> {
    const dryRun = o.dryRun ?? this.opts.dryRun ?? false;
    const noMerge = o.noMerge ?? this.opts.noMerge ?? false;
    const step = (id: StartStepId, status: "ok" | "failed", detail: string) => o.onStep?.({ id, status, detail });
    const problems = await this.preflight(dryRun);
    if (problems.length) {
      const killed = this.killSwitchOn;
      step("kill_switch", killed ? "failed" : "ok", killed ? "The kill switch is on." : "Off.");
      const identity = problems.filter((p) => !p.startsWith("Kill switch"));
      if (identity.length) step("identity", "failed", identity.join(" "));
      throw new RunnerError(409, problems.join("\n"));
    }
    step("kill_switch", "ok", "Off.");
    step("identity", "ok", dryRun ? "Dry run: nothing is pushed, so GitHub is not checked." : "Signed in to GitHub as kljajic-luka; origin is luka-hub.");
    // PRs Luka merged or closed on GitHub since the last batch stop counting as open work.
    if (!dryRun) for (const rec of await this.settleReadyRuns()) this.opts.hooks?.onFinish?.(rec);
    const accounts = this.accounts();
    const reasons: StartReason[] = [];
    const max = o.findingId !== undefined ? 1 : Math.max(1, o.max ?? slots.length);
    // A start while other runs still work joins their batch, so Luka gets one summary.
    const joined = [...this.batches.entries()].find(([, b]) => b.pending > 0)?.[0];
    const batchId = joined ?? `b-${crypto.randomBytes(3).toString("hex")}`;
    // Reasons read in the seats' order, whichever check found them.
    const inOrder = () => reasons.sort((a, b) => slots.indexOf(a.slot) - slots.indexOf(b.slot));
    const none = (): BatchStart => {
      inOrder();
      for (const r of reasons) this.log(r.text);
      return { batchId, runs: [], reasons, skipped: reasons.map((r) => r.text), done: Promise.resolve([]) };
    };

    const free: number[] = [];
    for (const slot of slots) {
      const account = accounts.find((a) => a.slot === slot);
      const lane = this.lane(slot);
      if (lane?.signedIn) {
        if (!(await lane.signedIn().catch(() => false))) {
          reasons.push({ slot, code: "not_signed_in", text: slot === CODEX_SLOT ? "Codex is not signed in with your ChatGPT plan. Check it in Usage." : "Claude is not signed in. Check your personal Claude sign-in in Usage." });
          continue;
        }
      } else if (!account?.signedIn) {
        reasons.push({ slot, code: "not_signed_in", text: `${laneLabel(slot)} is not signed in.` });
        continue;
      }
      const paused = this.ledger.pausedUntil(slot);
      if (paused) {
        const code = this.ledger.pauseReason(slot) === "luka" ? "paused_by_luka" : "paused_for_quota";
        reasons.push({ slot, code, text: `${laneLabel(slot)} is paused until ${paused.toISOString()}.`, until: paused.toISOString() });
        continue;
      }
      if (this.ledger.runs().some((r) => r.slot === slot && r.status === "running")) {
        reasons.push({ slot, code: "working", text: `${laneLabel(slot)} is already working.` });
        continue;
      }
      free.push(slot);
    }
    if (free.length === 0) {
      step("seats", "failed", "No seat is free.");
      return none();
    }
    step("seats", "ok", `Free: ${joinLabels(free)}.`);

    const eligible: number[] = [];
    const readings = new Map<number, QuotaReading>();
    for (const slot of free) {
      if (eligible.length >= max) break;
      const gate = await this.quotaGate(slot);
      if (gate.skip) {
        reasons.push(gate.skip);
        continue;
      }
      if (gate.reading) readings.set(slot, gate.reading);
      eligible.push(slot);
    }
    const room = dryRun ? eligible.length : this.ledger.remainingToday(cap);
    const picked = eligible.slice(0, room);
    for (const slot of eligible.slice(room)) reasons.push({ slot, code: "cap", text: `${laneLabel(slot)}: today's cap of ${cap} is used up.` });
    if (picked.length === 0) {
      step("quota", "failed", eligible.length ? `Today's cap of ${cap} is used up.` : "No free seat has enough quota left.");
      return none();
    }
    step("quota", "ok", `${joinLabels(picked)} ${picked.length === 1 ? "has" : "have"} room.`);

    // The runs start from the latest main.
    const main = await this.refreshMain();
    step("main", "ok", main.fetched ? `origin/main is at ${main.sha.slice(0, 7) || "an unknown commit"}.` : "Could not fetch origin/main; using the main fetched last.");
    // One finding per slot, claimed atomically (ADR 0032, slice 2). No finding, no run.
    const created: { rec: AutoRunRecord; control: RunControl }[] = [];
    for (const slot of picked) {
      const run = this.createRun(slot, batchId, {
        dryRun,
        noMerge,
        quota: readings.get(slot),
        ...(o.findingId !== undefined ? { findingId: o.findingId } : {}),
        ...(o.pick ? { pick: o.pick } : {})
      });
      if (run) {
        created.push(run);
        if (!dryRun) this.opts.outcomes?.recordSlotRequest({ batchId, slot, outcome: "started", runId: run.rec.id, at: this.now() });
      } else {
        const text = o.findingId !== undefined ? "That finding was already taken." : `${laneLabel(slot)}: no finding is queued, so it did not start.`;
        reasons.push({ slot, code: "empty_queue", text });
        if (!dryRun) this.opts.outcomes?.recordSlotRequest({ batchId, slot, outcome: "empty_queue", reason: "no finding is queued", at: this.now() });
      }
    }
    if (created.length === 0) {
      step("claim", "failed", o.findingId !== undefined ? "That finding was already taken." : "The queue is empty.");
      return none();
    }
    step("claim", "ok", created.map((c) => `${laneLabel(c.rec.slot)} took ${c.rec.finding ? findingLabel(c.rec.finding.id) : "a finding"}`).join(", ") + ".");
    for (const r of reasons) this.log(r.text);
    const batch = this.batches.get(batchId) ?? { pending: 0, ids: [] };
    this.batches.set(batchId, batch);
    // Shared setup, once per batch, while each run starts preparing.
    const context = (async () => {
      if (!dryRun) {
        await this.gh(["label", "create", AUTO_RUN_LABEL, "--color", "6E56CF", "--description", "Autonomous improvement run (ADR 0026)", "--force"]);
      }
      return dryRun ? "" : await this.prContext();
    })();
    const done = Promise.all(
      created.map(({ rec, control }) => {
        batch.pending += 1;
        batch.ids.push(rec.id);
        control.done = this.drive(rec, control, { context });
        return control.done.finally(() => this.settledInBatch(batchId));
      })
    );
    inOrder();
    return { batchId, runs: created.map((c) => this.ledger.get(c.rec.id) ?? c.rec), reasons, skipped: reasons.map((r) => r.text), done };
  }

  /** The last run of a batch finished: one summary for all of them. */
  private settledInBatch(batchId: string): void {
    const batch = this.batches.get(batchId);
    if (!batch) return;
    batch.pending -= 1;
    if (batch.pending > 0) return;
    this.batches.delete(batchId);
    const runs = batch.ids.map((id) => this.ledger.get(id)).filter((r): r is AutoRunRecord => Boolean(r));
    this.opts.hooks?.onBatchDone?.(batchId, runs);
  }

  /**
   * Starts one run per slot, in parallel, within today's cap, and waits for all of them. The
   * command line's path: nobody waits on a click here, so the QA kit looks at main first.
   */
  async runAll(slots: number[], cap: number, o: StartBatchOptions = {}): Promise<AutoRunRecord[]> {
    if (this.opts.qaSweep !== false && !this.killSwitchOn) {
      await this.refreshMain();
      await this.sweepMain();
    }
    return (await this.startBatch(slots, cap, o)).done;
  }

  /** One run for one slot, start to finish (tests, and the CLI's single-account path). */
  async runOne(slot: number, context: string, o: StartBatchOptions = {}): Promise<AutoRunRecord> {
    const gate = await this.quotaGate(slot);
    if (gate.skip) throw new RunnerError(409, gate.skip.text);
    const run = this.createRun(slot, `b-${crypto.randomBytes(3).toString("hex")}`, {
      dryRun: o.dryRun ?? this.opts.dryRun ?? false,
      noMerge: o.noMerge ?? this.opts.noMerge ?? false,
      quota: gate.reading ?? undefined
    });
    if (!run) throw new RunnerError(409, "No finding is queued, so no run started.");
    const { rec, control } = run;
    control.done = this.drive(rec, control, { context: Promise.resolve(context) });
    return control.done;
  }

  /** Claims a finding for the slot and records the run; null when nothing is queued. */
  private createRun(
    slot: number,
    batchId: string,
    o: { dryRun: boolean; noMerge: boolean; quota?: QuotaReading; findingId?: number; pick?: JobPick; autoOnly?: boolean }
  ): { rec: AutoRunRecord; control: RunControl } | null {
    const startedAt = this.now();
    const id = `${laneKey(slot)}-${localDay(startedAt).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex")}`;
    const engine = laneEngine(slot);
    // A job picked for another agent is never taken by this seat, and a seat that takes "the
    // next one" never takes a find Luka has not accepted (ADR 0065, decisions 2 and 13).
    const claimed = this.opts.findings.claim(id, slot, startedAt, undefined, o.findingId, {
      agent: engine.agent,
      ...(o.autoOnly || o.findingId === undefined ? { autoOnly: true } : {})
    });
    if (!claimed) return null;
    this.renewedAt.set(id, startedAt.getTime());
    const pick = o.pick ?? claimed.pick ?? undefined;
    const matchPick = pick && pick.agent === engine.agent ? pick : undefined;
    const rec0 = this.ledger.start({
      id,
      slot,
      finding: { id: claimed.id, fence: claimed.claim.fence, title: claimed.title, ...(claimed.route ? { route: claimed.route } : {}) },
      model: matchPick?.model ?? engine.model,
      effort: matchPick?.effort ?? engine.effort,
      ...(pick ? { picked: pick } : {}),
      phase: "preparing",
      batchId,
      owner: { pid: process.pid, kind: this.opts.owner ?? "cli" },
      ...(o.dryRun ? { dryRun: true } : {}),
      ...(o.noMerge ? { noMerge: true } : {}),
      ...(o.quota ? { quota: { before: o.quota } } : {})
    });
    const p = this.paths(rec0);
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    const withPaths = this.ledger.update(id, { worktree: p.worktree, log: p.logFile }) ?? rec0;
    const extra = this.opts.hooks?.onCreate?.(withPaths) ?? {};
    const rec = this.patch(id, { ...extra }) ?? withPaths;
    this.opts.outcomes?.syncRun(rec, claimed as Finding, startedAt);
    const control = new RunControl();
    this.controls.set(id, control);
    return { rec, control };
  }

  /** Earlier counted tries on the run's job since Luka added it or last asked for another try. */
  private earlierTries(rec: Pick<AutoRunRecord, "id" | "finding">): EarlierTry[] {
    const ref = rec.finding;
    const f = ref ? this.opts.findings.get(ref.id) : null;
    if (!ref || !f) return [];
    const from = Date.parse(f.triesFrom) || 0;
    const tries: EarlierTry[] = [];
    for (const r of this.ledger.runs()) {
      // A dry run that only rehearsed is not a try (its ending refunds it); one that ended on a claim is.
      if (r.id === rec.id || r.finding?.id !== ref.id || r.status === "running") continue;
      if (Date.parse(r.startedAt) < from) continue;
      const end = endOf(r);
      if (end && END_RULES[end.kind].finding === "release") tries.push({ agent: familyOf(r.failover?.from ?? r.slot), end });
    }
    return tries;
  }

  /** The ending for what happened (ADR 0065): one value and one sentence, decided here and nowhere else. */
  private endFor(id: string, cause: EndCause): AutoRunEnd {
    const rec = this.ledger.get(id);
    const f = rec?.finding ? this.opts.findings.get(rec.finding.id) : null;
    return resolveEnd(cause, {
      agent: familyOf(rec?.slot ?? AGY_ACCOUNT_SLOTS[0]),
      tries: f?.attempts ?? 1,
      earlier: rec ? this.earlierTries(rec) : []
    });
  }

  private finish(id: string, patch: Partial<AutoRunRecord>, cause: EndCause): AutoRunRecord {
    // Row 7: once a pull request is open, a run that breaks leaves it for Luka. Another try
    // would start from main and open a second one next to it.
    const open = this.ledger.get(id);
    if (open?.prUrl && !open.dryRun && (cause.cause === "broke" || cause.cause === "usage")) {
      const how = cause.cause === "broke" ? cause.how : "usage";
      const why: PrOpenWhy = how === "result" || how === "github" ? how : how === "checks" || how === "proof" || how === "conflict" ? "repairs" : "unfinished";
      const { stranded: _stranded, ...rest } = patch;
      return this.finish(id, { ...rest, status: "ready" }, { cause: "pr-open", why, ...(cause.text ? { text: cause.text } : {}) });
    }
    const end = this.endFor(id, cause);
    const rec = this.patch(id, { ...patch, end, ...(patch.reasons ? {} : { reasons: [end.sentence] }) }) ?? (this.ledger.get(id) as AutoRunRecord);
    this.log(`${laneLabel(rec.slot)} ${id}: ${rec.status}${rec.reasons?.length ? ` (${rec.reasons.join(" ")})` : ""}${rec.prUrl ? ` ${rec.prUrl}` : ""}`);
    return rec;
  }

  /** A stop is Luka's (the job is parked) unless the hub itself is going down (the job runs again). */
  private stopCause(control: RunControl): EndCause {
    return control.stoppedByHub ? { cause: "restart" } : { cause: "stopped" };
  }

  /** Drives a run from preparing (or a steer) to a final status. */
  private async drive(
    rec: AutoRunRecord,
    control: RunControl,
    start: { context: Promise<string> } | { steer: string }
  ): Promise<AutoRunRecord> {
    const { id } = rec;
    // The seat the run is on now: a failover changes it once (slice e).
    let slot = rec.slot;
    const p = this.paths(rec);
    const label = rec.finding ? `${findingLabel(rec.finding.id)} ${rec.finding.title}` : "no finding";
    const stopped = (where: string) =>
      this.finish(id, { status: "stopped", reasons: [`${control.stopReason} ${where}.`] }, this.stopCause(control));
    const broke = (how: BrokeHow, why: string, extra: Partial<AutoRunRecord> = {}) =>
      this.finish(id, { status: "failed", reasons: [why], ...extra }, { cause: "broke", how, text: why });
    let result: AutoRunRecord | undefined;
    let fixSegmentStartedAt: number | null = this.now().getTime();
    const flushFixMs = () => {
      if (fixSegmentStartedAt === null) return;
      const delta = Math.max(0, this.now().getTime() - fixSegmentStartedAt);
      fixSegmentStartedAt = null;
      this.recordTiming(id, (t) => ({ ...t, fixMs: t.fixMs + delta }));
    };
    try {
      let turn: TurnSpec;
      if ("context" in start) {
        this.setPhase(id, "preparing");
        const modelOk = await this.modelAvailable(slot, control.step(false), rec.model, rec.effort, rec.picked?.agent === "codex");
        if (control.stopRequested) return (result = stopped("before the agent started"));
        if (!modelOk) {
          return (result = broke("no-agent", this.unavailableReason(slot, rec.model, rec.effort)));
        }
        const context = await start.context;
        const wt = await this.git(["worktree", "add", "--quiet", "--no-track", "-b", `auto/${id}`, p.worktree, "origin/main"]);
        if (wt.code !== 0) return (result = broke("setup", `git worktree add failed: ${wt.stderr.trim()}`, { worktree: undefined }));
        if (control.stopRequested) return (result = stopped("before the agent started"));
        // The worktree gets its own dependencies before the agent starts (ADR 0028), so its
        // checks never resolve packages from the live checkout.
        const deps = await this.prepareDeps(p.worktree, p.runDir, control.step(false));
        control.abort = null;
        if (control.stopRequested || deps.aborted) return (result = stopped("before the agent started"));
        if (!deps.ok) return (result = broke("setup", deps.reason ?? "Could not install the dependencies."));
        this.writeBoard(id);
        const template = readPromptTemplate(this.opts.repoDir);
        const vars = {
          account: laneLabel(slot),
          finding: this.promptFinding(rec),
          context,
          runDir: p.runDir,
          claimFile: p.claimFile,
          boardFile: p.boardFile,
          resultFile: p.resultFile,
          proofFile: p.proofFile
        };
        // The fixer pack gets what the finding block, the PR context and the run's paths leave of the task budget.
        const bare = promptSizes(fillAutoRunPrompt(template, { ...vars, pack: "" }));
        const pack = buildFixerPack({
          root: p.worktree,
          finding: vars.finding,
          sha: (await this.git(["rev-parse", "origin/main"])).stdout.trim() || undefined,
          maxChars: Math.max(1_200, TASK_CHAR_BUDGET - bare.taskChars),
          activeLessons: this.opts.activeLessons?.()
        });
        let prompt = fillAutoRunPrompt(template, { ...vars, pack: pack.text });
        if (laneEngine(slot).agent !== "antigravity") prompt += CLAUDE_LANE_NOTE;
        const sizes = promptSizes(prompt);
        this.ledger.update(id, { pack: { taskTokens: estimateTokens(sizes.taskChars), staticTokens: estimateTokens(sizes.staticChars), ...pack.info } });
        if (control.steer) {
          prompt += `\n\n## Luka added before you started\n\n${control.steer}\n`;
          control.steer = null;
        }
        fs.writeFileSync(p.promptFile, prompt, { mode: 0o600 });
        this.log(`${laneLabel(slot)} ${id}: started (${label}, ${laneEngine(slot).model} ${laneEngine(slot).effort}, dependencies ${deps.how}).`);
        turn = { prompt };
      } else {
        const gone = await this.bringBack(id, p, control);
        if (control.stopRequested) return (result = stopped("before the agent started"));
        if (gone) return (result = broke("setup", gone, { worktree: undefined }));
        turn = this.steerTurn(this.ledger.get(id) ?? rec, p, start.steer);
      }

      for (;;) {
        this.setPhase(id, "building");
        const agent = await this.agentStep(id, p, control, turn);
        if (control.steer !== null) {
          turn = this.steerTurn(this.ledger.get(id) ?? rec, p, control.steer);
          control.steer = null;
          continue;
        }
        if (control.stopRequested) return (result = stopped("while the agent was working"));

        // A turn that crossed a ceiling: the runner decides what the run became (ADR 0032 slice 3).
        const stop = this.ledger.get(id)?.usage?.turns.at(-1)?.breach;
        if (stop) {
          const next = await this.overBudget(id, p, control, stop, agent.autopsy);
          if (next !== "continue") {
            if ("record" in next) return (result = next.record);
            turn = next.turn;
            continue;
          }
        }

        const file = readResultFile(p.resultFile);
        // A usage limit ended the turn: the seat pauses, and the run moves on once if it can (slice e).
        const pushback = turnPushback(slot, agent, file.kind === "missing" ? readLogTail(p.logFile) : null);
        if (pushback) {
          const next = await this.atWall(id, p, control, { slot, pushback, turn, agent, hasResult: file.kind === "valid" || file.kind === "no-change" });
          if (next !== "carry-on") {
            if ("record" in next) return (result = next.record);
            slot = next.slot;
            turn = next.turn;
            continue;
          }
        }
        if (file.kind === "missing") {
          const cur = this.ledger.get(id);
          const hasPr = Boolean(cur?.prUrl);
          const alreadyRepaired = Boolean(cur?.repairs?.some((repair) => repair.kind === "result"));
          if (!turn.wrapUp && !agent.aborted && !agent.timedOut && agent.errors.length === 0 && Boolean(cur?.conversationId) && !alreadyRepaired) {
            const next = this.repairOrHold(id, p, { kind: "result", reasons: ["The agent finished without writing the result file."] }, hasPr);
            if ("turn" in next) {
              turn = next.turn;
              continue;
            }
          }
          const why = agent.timedOut
            ? "The agent timed out."
            : agent.errors.length
              ? `The agent stopped without a result file: ${agent.errors[agent.errors.length - 1].slice(0, 300)}`
              : "The agent finished without a result file.";
          return (result = broke(agent.timedOut ? "timeout" : agent.errors.length ? "crash" : "result", why));
        }
        if (file.kind === "invalid") {
          const cur = this.ledger.get(id);
          const hasPr = Boolean(cur?.prUrl);
          // A budget wrap-up already used its one extra turn to write the file.
          if (turn.wrapUp || agent.aborted || agent.timedOut || (agent.errors.length > 0 && !cur?.conversationId)) {
            return (result = this.finish(
              id,
              { status: hasPr ? "ready" : "held", reasons: [file.error] },
              hasPr ? { cause: "pr-open", why: "result", text: file.error } : { cause: "broke", how: "result", text: file.error }
            ));
          }
          const next = this.repairOrHold(id, p, { kind: "result", reasons: [file.error], ...(file.details ? { details: file.details } : {}) }, hasPr);
          if ("record" in next) return (result = next.record);
          turn = next.turn;
          continue;
        }
        if (file.kind === "no-change") {
          // Nothing changed: each reason is its own ending (ADR 0065), never one "No change".
          const open = this.ledger.get(id);
          if (open?.prUrl) {
            // Luka asked something about a change that waits as a pull request: it still waits.
            this.patch(id, { notice: file.noChange.notice });
            return (result = this.finish(id, { status: "ready", reasons: [file.noChange.notice] }, { cause: "pr-open", why: "answered", text: file.noChange.body }));
          }
          const ended = await this.noChange(id, p, control, file.noChange);
          control.abort = null;
          return (result = ended);
        }
        const res = file.result;
        this.patch(id, { title: res.title, notice: res.notice, line: res.line ?? clipWords(res.title, RESULT_LINE_MAX) });

        // Rebase on the latest main first, so the one check pass runs on what will merge.
        this.setPhase(id, "checking");
        const verdict = await this.verify(id, p, control.step());
        control.abort = null;
        if (verdict === "satisfied") return (result = await this.satisfied(id, p));
        if (verdict === "aborted") {
          if (control.steer !== null) {
            turn = this.steerTurn(this.ledger.get(id) ?? rec, p, control.steer);
            control.steer = null;
            continue;
          }
          return (result = stopped("during the local checks; nothing was pushed"));
        }
        if (verdict !== "ok") {
          const next = this.repairOrHold(id, p, verdict, Boolean(this.ledger.get(id)?.prUrl));
          if ("record" in next) return (result = next.record);
          turn = next.turn;
          continue;
        }

        const latest = this.ledger.get(id) ?? rec;
        if (latest.dryRun) {
          flushFixMs();
          return (result = this.finish(id, { status: "held", reasons: ["Dry run: nothing pushed."] }, { cause: "dry-run" }));
        }
        flushFixMs();
        const out = await this.enqueuePublish(
          control,
          id,
          () => this.publish({ id, slot, paths: p, startedAt: new Date(rec.startedAt), result: res, control, noMerge: Boolean(latest.noMerge) }),
          (): PublishOutcome => ({ record: this.finish(id, { status: "stopped", reasons: [`${control.stopReason} before publishing; nothing was pushed.`] }, this.stopCause(control)) })
        );
        if ("record" in out) return (result = this.ledger.get(id) ?? out.record);
        fixSegmentStartedAt = this.now().getTime();
        const next = this.repairOrHold(id, p, out.repair, out.hasPr);
        if ("record" in next) return (result = next.record);
        turn = next.turn;
      }
    } catch (err) {
      flushFixMs();
      const why = err instanceof Error ? err.message : String(err);
      return (result = this.finish(id, { status: "failed", reasons: [why] }, { cause: "broke", how: "crash", text: why }));
    } finally {
      flushFixMs();
      this.controls.delete(id);
      this.checkedHead.delete(id);
      await this.recordQuotaAfter(id, slot);
      const final = this.ledger.get(id) ?? result;
      if (final) this.opts.hooks?.onFinish?.(final);
    }
  }

  // ---- Failover at a quota wall (ADR 0057, slice e) ----

  private unavailableReason(slot: number, model = AUTO_RUN_MODEL, effort: string = AUTO_RUN_EFFORT): string {
    const engine = laneEngine(slot).agent;
    if (engine === "claude") return "Claude Code is not available on this Mac.";
    if (engine === "codex") return "Codex is not available on this Mac.";
    return `${model}-${effort} is not in agy models for ${laneLabel(slot)}.`;
  }

  /**
   * A turn ended on a usage limit. The seat pauses until its reset. A run that has not moved
   * yet goes on with the next seat that passes its gate, in the same worktree; otherwise it
   * ends here and says why. A turn that left a result file and has no seat to move to is
   * judged by the normal gate ("carry-on"), as before.
   */
  private async atWall(
    id: string,
    p: RunPaths,
    control: RunControl,
    wall: { slot: number; pushback: "quota" | "transient"; turn: TurnSpec; agent: StepResult; hasResult: boolean }
  ): Promise<{ record: AutoRunRecord } | { slot: number; turn: TurnSpec } | "carry-on"> {
    const { slot, pushback, hasResult } = wall;
    if (pushback === "transient") {
      if (hasResult) return "carry-on";
      const until = this.ledger.pause(slot, 0.25);
      const why = `Transient rate limit (429). ${laneLabel(slot)} paused until ${until.toISOString()}.`;
      return { record: this.finish(id, { status: "failed", reasons: [why] }, { cause: "broke", how: "rate-limit", text: why }) };
    }
    const until = this.ledger.pause(slot, await this.resetHours(slot));
    const reason = `${limitSentence(slot)}.`;
    const paused = `${reason} ${laneLabel(slot)} paused until ${until.toISOString()}.`;
    const rec = this.ledger.get(id) as AutoRunRecord;
    const stay = (why: string): { record: AutoRunRecord } | "carry-on" => {
      this.log(`${laneLabel(slot)} ${id}: ${paused} ${why}`);
      if (hasResult) return "carry-on";
      return {
        record: this.finish(id, { status: "failed", reasons: [paused, why], stranded: { at: this.now().toISOString(), why } }, { cause: "usage", until: until.toISOString(), text: `${reason} ${why}` })
      };
    };
    if (rec.failover) {
      return stay(`This run already moved once, from ${laneLabel(rec.failover.from)} to ${laneLabel(rec.failover.to)}, so it stopped here.`);
    }
    if (rec.picked) {
      const sameEngine = slotsForPick(rec.picked).filter((s) => s !== slot);
      if (sameEngine.length === 0) {
        return stay(`${laneLabel(slot)} was picked for this job, so another engine did not take over.`);
      }
    }
    this.setPhase(id, "preparing");
    const seat = await this.nextSeatFor(id, slot, control.step(false), rec.picked ? slotsForPick(rec.picked) : undefined);
    control.abort = null;
    if (control.stopRequested) return { record: this.finish(id, { status: "stopped", reasons: [`${control.stopReason} while the run looked for another seat.`] }, this.stopCause(control)) };
    if (seat.slot === null) return stay(seat.why);

    // Work in progress is committed on the run's branch, never pushed (`wipPlan` says when).
    const dirty = (await this.git(["status", "--porcelain"], p.worktree)).stdout.trim().length > 0;
    const commits = Number((await this.git(["rev-list", "--count", "origin/main..HEAD"], p.worktree)).stdout.trim()) || 0;
    let wip: "committed" | "uncommitted" | "none" = "none";
    let commit: string | undefined;
    const plan = wipPlan({ commits, dirty });
    if (plan === "commit") {
      const who = this.opts.gitIdentity;
      await this.git(["add", "-A"], p.worktree);
      const made = await this.git(
        [...(who.name && who.email ? ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`] : []), "commit", "--quiet", "--no-verify", "-m", WIP_COMMIT_SUBJECT],
        p.worktree
      );
      wip = made.code === 0 ? "committed" : "uncommitted";
      if (made.code === 0) commit = (await this.git(["rev-parse", "--short", "HEAD"], p.worktree)).stdout.trim() || undefined;
      else this.log(`${laneLabel(slot)} ${id}: could not commit the work in progress (${outputTail(made.stderr, 3, 300)}); it stays in the worktree.`);
    } else if (plan === "leave") {
      wip = "uncommitted";
    }
    const log = await this.git(["log", "--oneline", "--reverse", "origin/main..HEAD"], p.worktree);
    const status = await this.git(["status", "--short"], p.worktree);
    const stat = await this.git(["diff", "--stat", "origin/main...HEAD"], p.worktree);
    const to = seat.slot;
    const engine = laneEngine(to);
    const original = readText(p.promptFile) ?? "";
    const pending = wall.turn.steer ? `Luka's steer:\n\n${wall.turn.steer}` : wall.turn.repair || wall.turn.wrapUp ? wall.turn.prompt : undefined;
    const proof = rec.proof && rec.proof.status !== "proved" && rec.proof.reason ? rec.proof.reason : undefined;
    let prompt = buildFailoverPrompt({
      original,
      from: slot,
      to,
      reason,
      wip,
      ...(commit ? { commit } : {}),
      commits: clipLines(log.stdout, 20, 2000).split("\n").filter(Boolean),
      diffSummary: clipLines(`${status.stdout}\n${stat.stdout}`),
      work: interruptedWork(wall.agent.tools, (rec.filesTouched ?? []).map((file) => ({ path: file }) as FileChangeSummary)),
      ...(pending ? { pending } : {}),
      ...(proof ? { proof } : {}),
      boardFile: p.boardFile,
      resultFile: p.resultFile,
      claimFile: p.claimFile,
      proofFile: p.proofFile
    });
    if (engine.agent !== "antigravity" && !original.includes(CLAUDE_LANE_NOTE)) prompt += CLAUDE_LANE_NOTE;
    fs.writeFileSync(path.join(p.runDir, "failover.md"), prompt, { mode: 0o600 });
    // Same run id, same claim and fencing token, same usage: only the seat and its conversation change.
    this.patch(id, {
      slot: to,
      model: rec.picked?.model ?? engine.model,
      effort: rec.picked?.effort ?? engine.effort,
      conversationId: undefined,
      failover: { at: this.now().toISOString(), from: slot, to, reason, wip, ...(commit ? { commit } : {}) },
      quota: seat.reading ? { before: seat.reading } : undefined
    });
    this.log(`${laneLabel(slot)} ${id}: ${paused} The run moved to ${laneLabel(to)} in the same worktree (work in progress: ${wip}).`);
    return { slot: to, turn: { prompt, ...(wall.turn.repair ? { repair: wall.turn.repair } : {}), ...(wall.turn.wrapUp ? { wrapUp: true } : {}) } };
  }

  /**
   * The first seat after `from` in the chain that can take a run over: signed in, not paused,
   * not working, its engine there and its quota gate passed. The gate is the same one a start
   * goes through; nothing is relaxed for a run that is already under way.
   */
  private async nextSeatFor(id: string, from: number, signal: AbortSignal, allowedSlots?: readonly number[]): Promise<{ slot: number; reading: QuotaReading | null } | { slot: null; why: string }> {
    const accounts = this.accounts().filter((a) => !allowedSlots || allowedSlots.includes(a.slot));
    const unfit: { slot: number; why: string }[] = [];
    for (const account of accounts) {
      const slot = account.slot;
      if (slot === from) continue;
      if (signal.aborted) break;
      const lane = this.lane(slot);
      const facts = {
        slot,
        signedIn: lane?.signedIn ? await lane.signedIn().catch(() => false) : account.signedIn,
        paused: this.ledger.pausedUntil(slot) !== null,
        working: this.ledger.runs().some((r) => r.slot === slot && r.status === "running" && r.id !== id),
        available: true,
        room: null as { ok: boolean } | null
      };
      let why = seatUnfit(facts);
      let reading: QuotaReading | null = null;
      if (!why) {
        facts.available = await this.modelAvailable(slot, signal);
        why = seatUnfit(facts);
      }
      if (!why) {
        const gate = await this.quotaGate(slot);
        reading = gate.reading;
        facts.room = { ok: !gate.skip };
        why = seatUnfit(facts);
      }
      if (!why) return { slot, reading };
      unfit.push({ slot, why });
    }
    return { slot: null, why: noSeatSentence(unfit) };
  }

  /**
   * Hours until the seat's used-up window resets, from its own reading (a fresh `agy usage`
   * for a Google account, which spends nothing). Without a used-up window that names its
   * reset: 24 hours for a Google account, 5 for a plan. The pause ends at the reset, so the
   * restart one minute after it (`restartWindow`) finds the seat free.
   */
  private async resetHours(slot: number): Promise<number> {
    const google = laneEngine(slot).agent === "antigravity";
    const reading = google ? await this.readQuota(slot, AbortSignal.timeout(20_000)).catch(() => null) : (this.lane(slot)?.quota() ?? null);
    const now = this.now().getTime();
    const future = (reading?.windows ?? []).filter((w) => w.resetsAt && Date.parse(w.resetsAt) > now);
    const full = future.filter((w) => w.usedFraction >= 0.99);
    const near = full.length ? full : future.filter((w) => w.usedFraction >= 0.85);
    return near.length ? Math.max(...near.map((w) => (Date.parse(w.resetsAt!) - now) / 3_600_000)) : google ? 24 : 5;
  }

  /** What the account's windows read when the run ended, next to the reading from its start. */
  private async recordQuotaAfter(id: string, slot: number): Promise<void> {
    const cur = this.ledger.get(id);
    if (!cur?.quota?.before) return;
    const rec = this.ledger.get(id);
    const allowPickedCodex = rec?.picked?.agent === "codex";
    try {
      const after = await this.readQuota(slot, AbortSignal.timeout(20_000), allowPickedCodex);
      if (after) this.patch(id, { quota: { ...cur.quota, after } });
    } catch {
      // A missing "after" reading never changes a run's outcome.
    }
  }

  // ---- Budget stops (ADR 0032, slice 3) ----

  /**
   * A turn was stopped at a ceiling. With a result file already written, the normal gate
   * decides. Without one, the runner looks at what the run proved, using checks that cost
   * no model tokens (`triageBreach`): not reproduced goes back to the queue, reproduced but
   * unfinished is held for Luka with its red test, and a fix that already passes gets one
   * short turn to write its result file. The gate is never weakened.
   */
  private async overBudget(
    id: string,
    p: RunPaths,
    control: RunControl,
    b: BudgetBreach,
    autopsy?: string
  ): Promise<{ record: AutoRunRecord } | { turn: TurnSpec } | "continue"> {
    const rec = this.ledger.get(id) as AutoRunRecord;
    const label = rec.finding ? findingLabel(rec.finding.id) : "The finding";
    const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
    const note = (triage: AutoRunBreach["triage"], why: string): AutoRunBreach => ({ ...b, triage, why, ...(autopsy ? { autopsy } : {}) });
    this.log(`${laneLabel(rec.slot)} ${id}: ${describeBreach(b)}`);
    const settled = (kind: "released" | "held", why: string) => {
      this.patch(id, { breach: note(kind, why) });
      this.demoteFinding(id);
      const tail = kind === "released" ? `${label} goes back to the queue, ranked lower.` : `${label} is tried again, and its red test is kept.`;
      return { reasons: [`${describeBreach(b)} ${sentence(why)}; ${tail}`, ...(autopsy ? [`Where it went: ${autopsy}`] : [])] };
    };
    const file = readResultFile(p.resultFile);
    if (file.kind === "valid") {
      this.patch(id, { breach: note("continued", "the agent had already written its result, so the normal gate decides") });
      return "continue";
    }
    if (b.stage === "wrap-up") {
      const why = file.kind === "missing" ? "the wrap-up turn did not write the result file either" : "the wrap-up turn left an invalid result file";
      const out = settled("held", why);
      return { record: this.finish(id, { status: "held", ...out }, { cause: "broke", how: b.limit === "time" ? "timeout" : "budget", text: out.reasons[0] }) };
    }
    this.setPhase(id, "checking");
    const signal = control.step();
    const proof = await this.prove(id, p, signal);
    const gone = () => this.finish(id, { status: "stopped", reasons: [`${control.stopReason} while the runner judged the budget stop; nothing was pushed.`] }, this.stopCause(control));
    if (proof.status === "aborted" || signal.aborted) {
      control.abort = null;
      return { record: gone() };
    }
    if (proof.status === "already-satisfied") {
      control.abort = null;
      return { record: await this.satisfied(id, p) };
    }
    let gate: BreachFacts["gate"] = "unchecked";
    if (proof.status === "proved") {
      const guard = await this.diffGuardrails(p.worktree);
      gate = guard.ok ? "ok" : "failed";
      if (guard.ok) {
        const checks = await this.localChecks(p.worktree, p.runDir, signal);
        if (checks.aborted) {
          control.abort = null;
          return { record: gone() };
        }
        gate = checks.ok ? "ok" : "failed";
      }
    }
    control.abort = null;
    const triage = triageBreach({ proof: proof.status, gate, hasResult: false });
    if (triage.kind === "wrap-up" || triage.kind === "continue") {
      this.patch(id, { breach: note("wrap-up", triage.why) });
      return {
        turn: {
          prompt: buildWrapUpPrompt({ resultFile: p.resultFile, stoppedFor: describeBreach(b) }),
          wrapUp: true,
          ...(rec.conversationId ? { conversationId: rec.conversationId } : {}),
          fallback: buildSteerFallbackContext(readText(p.promptFile) ?? "")
        }
      };
    }
    const out = settled(triage.kind, triage.why);
    if (triage.kind === "released") {
      // Nothing worth keeping: no frozen red test. The run folder and its logs stay.
      await this.cleanup(p.worktree, `auto/${id}`);
      this.patch(id, { worktree: undefined });
    }
    return { record: this.finish(id, { status: "held", ...out }, { cause: "broke", how: b.limit === "time" ? "timeout" : "budget", text: out.reasons[0] }) };
  }

  /** A stop sinks the finding in the ranking (effort + 1); 3 stops send it to Luka (the attempts rule). */
  private demoteFinding(id: string): void {
    const rec = this.ledger.get(id);
    if (!rec?.finding) return;
    try {
      this.opts.findings.demote(rec.finding, id, this.now());
    } catch (err) {
      this.log(`${laneLabel(rec.slot)} ${id}: could not rank ${findingLabel(rec.finding.id)} lower: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The run's finding for the prompt: title, route, what was observed, declined neighbours. */
  private promptFinding(rec: AutoRunRecord): PromptFinding {
    const ref = rec.finding;
    const f = ref ? this.opts.findings.get(ref.id) : null;
    if (!ref || !f) {
      return { label: ref ? findingLabel(ref.id) : "F?", title: ref?.title ?? "(the finding is gone from the queue)", route: ref?.route ?? null, source: "luka", frequency: 1, observations: [], invariantHint: null, declined: [] };
    }
    return {
      label: findingLabel(f.id),
      title: f.title,
      route: f.route,
      source: f.source,
      proofKind: f.proofKind,
      frequency: f.frequency,
      observations: this.opts.findings.observations(f.id, 5).map((o) => `${o.observedAt.slice(0, 16).replace("T", " ")} (${o.source}): ${o.evidence}`),
      invariantHint: f.invariantHint,
      declined: this.opts.findings.declinedNear(f.journey).map((d) => `${findingLabel(d.id)}: ${d.title}${d.outcome ? ` (${d.outcome})` : ""}`),
      // What the tries before this one claimed, so a second opinion checks the claim instead of repeating it.
      earlier: this.earlierTries(rec).map((t) => `${t.agent}: ${t.end.sentence}${t.end.detail ? ` ${t.end.detail}` : ""}`)
    };
  }

  // ---- The QA sweep of main (ADR 0032, slice 2) ----

  get sweepFile(): string {
    return path.join(this.autoRunDir, "sweep.json");
  }

  /** The sweep running now, or the last one. */
  lastSweep(): QaSweep | null {
    if (this.sweeping) return this.sweeping;
    try {
      return JSON.parse(fs.readFileSync(this.sweepFile, "utf8")) as QaSweep;
    } catch {
      return null;
    }
  }

  private recordSweep(sweep: QaSweep): QaSweep {
    this.sweeping = sweep.status === "running" ? sweep : null;
    if (sweep.status !== "running") {
      fs.mkdirSync(this.autoRunDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(this.sweepFile, `${JSON.stringify(sweep, null, 2)}\n`, { mode: 0o600 });
    }
    this.opts.hooks?.onSweep?.(sweep);
    return sweep;
  }

  /**
   * Runs the QA kit on a clean checkout of origin/main (its own worktree, dependencies
   * cloned, a fresh build, sample data, no agent) and queues its structured issues as
   * findings. Skipped when the last sweep already saw this main. No start waits for it: the
   * hub runs it on its own trigger, and the command line before its batch.
   */
  async sweepMain(): Promise<QaSweep> {
    const run = this.sweepLock.then(() => this.sweepOnce());
    this.sweepLock = run.catch(() => undefined);
    return run;
  }

  private async sweepOnce(): Promise<QaSweep> {
    const sha = (await this.git(["rev-parse", "origin/main"])).stdout.trim();
    const last = this.lastSweep();
    if (sha && last?.status === "done" && last.sha === sha) return last;
    const started = this.now().toISOString();
    this.recordSweep({ status: "running", at: started, ...(sha ? { sha } : {}) });
    const dir = path.join(this.autoRunDir, "sweep");
    const tree = path.join(dir, "tree");
    const out = path.join(dir, "shots");
    const failed = (reason: string) => {
      this.log(`QA sweep of main failed: ${reason}`);
      return this.recordSweep({ status: "failed", at: started, ...(sha ? { sha } : {}), reason });
    };
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.rmSync(out, { recursive: true, force: true });
    await this.git(["worktree", "remove", "--force", tree]);
    fs.rmSync(tree, { recursive: true, force: true });
    const add = await this.git(["worktree", "add", "--quiet", "--detach", tree, "origin/main"]);
    if (add.code !== 0) return failed(`git worktree add failed: ${add.stderr.trim()}`);
    try {
      const deps = await this.prepareDeps(tree, dir);
      if (!deps.ok) return failed(deps.reason ?? "Could not install the dependencies.");
      const logFile = path.join(dir, "sweep.log");
      const res = await this.sh(
        "node",
        ["ops/qa/shots.mjs", "--out", out, "--no-fail", "--auto-runs", ...SWEEP_ROUTES.flatMap((r) => ["--route", r])],
        { cwd: tree, logFile, timeoutMs: this.opts.qaSweepTimeoutMs ?? 10 * 60_000 }
      );
      let manifest: ShotsManifest | null = null;
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(out, "shots.json"), "utf8")) as ShotsManifest;
      } catch {
        manifest = null;
      }
      if (!manifest) return failed(res.timedOut ? "The QA kit timed out." : `The QA kit wrote no shots.json (exit ${res.code}): ${outputTail(res.stderr || res.stdout, 3, 300)}`);
      const inputs = shotsFindings(manifest, "/");
      let created = 0;
      for (const input of inputs) if (this.opts.findings.observe(input, this.now()).created) created += 1;
      this.log(`QA sweep of main ${sha.slice(0, 7)}: ${inputs.length} finding${inputs.length === 1 ? "" : "s"}, ${created} new.`);
      return this.recordSweep({ status: "done", at: started, ...(sha ? { sha } : {}), issues: inputs.length, created });
    } finally {
      await killStrays([tree]);
      await this.git(["worktree", "remove", "--force", tree]);
      fs.rmSync(tree, { recursive: true, force: true });
    }
  }

  /**
   * Rebases on the latest main, then the guardrails and the four checks. Returns what the
   * agent has to repair, "aborted" for a Stop or Steer, or "ok".
   */
  private async verify(id: string, p: RunPaths, signal: AbortSignal): Promise<"ok" | "aborted" | "satisfied" | RepairRequest> {
    const worktree = p.worktree;
    const sync = await this.syncWithMain(worktree);
    if (sync.conflict) return conflictRequest(sync.conflict);
    const guard = await this.diffGuardrails(worktree);
    if (!guard.ok) return { kind: "guardrails", reasons: guard.reasons };
    const checks = await this.localChecks(worktree, p.runDir, signal);
    if (checks.aborted) return "aborted";
    if (!checks.ok) return { kind: "checks", reasons: checks.reasons, ...(checks.tail ? { details: checks.tail } : {}) };
    // The proof pair (ADR 0032). No proof is not a repair: the PR then waits for Luka.
    const proof = await this.prove(id, p, signal);
    if (proof.status === "aborted" || signal.aborted) return "aborted";
    const fix = proofRepair(proof);
    if (fix) return fix;
    if (proof.status === "already-satisfied") return "satisfied";
    const rec = this.ledger.get(id);
    if (rec && (!rec.repairs || rec.repairs.length === 0)) {
      this.opts.hooks?.onVerifiedFirstPass?.(rec);
    }
    this.checkedHead.set(id, await this.head(worktree));
    return "ok";
  }

  private async head(worktree: string): Promise<string> {
    return (await this.git(["rev-parse", "HEAD"], worktree)).stdout.trim();
  }

  // ---- Proof and review (ADR 0032) ----

  /** Runs `fn` when no other proof runs: three runs can reach the verifier together. */
  private withProofLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.proofLock.then(fn);
    this.proofLock = run.catch(() => undefined);
    return run;
  }

  /** Where a proof runs for this run: its own temporary checkouts, its log and its dependencies. */
  private proofEnv(id: string, p: RunPaths, signal?: AbortSignal): ProofEnv {
    return {
      repoDir: this.opts.repoDir,
      treesDir: path.join(this.autoRunDir, "proof-trees", id),
      outDir: path.join(p.runDir, "proof"),
      git: (args, cwd) => this.git(args, cwd ?? this.opts.repoDir),
      run: (cmd, args, cwd) =>
        this.sh(cmd, args, { cwd, logFile: path.join(p.runDir, "proof.log"), timeoutMs: this.opts.proofTimeoutMs ?? STAGE_BUDGETS.proof.timeMs, ...(signal ? { signal } : {}) }),
      prepareDeps: (tree) => this.prepareDeps(tree, p.runDir, signal),
      sweep: (dirs) => killStrays(dirs),
      now: this.now
    };
  }

  /**
   * The proof verdict for the run's committed head against the main it will merge into,
   * recorded on the ledger. A receipt for the same base and head is reused. When main
   * already passes a proof that failed on an earlier main, the run is already satisfied.
   */
  private async prove(id: string, p: RunPaths, signal?: AbortSignal): Promise<ProofVerdict> {
    const worktree = p.worktree;
    const base =
      (await this.git(["merge-base", "origin/main", "HEAD"], worktree)).stdout.trim() || (await this.git(["rev-parse", "origin/main"], worktree)).stdout.trim();
    const head = await this.head(worktree);
    const before = this.ledger.get(id)?.proof;
    if (before?.status === "proved" && before.receipt && before.receipt.head === head && before.receipt.base === base) {
      return { status: "proved", receipt: before.receipt };
    }
    let verdict: ProofVerdict;
    const raw = readText(p.proofFile);
    if (raw === null) {
      verdict = { status: "none", reason: "The run wrote no proof.json." };
    } else {
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        json = undefined;
      }
      const parsed = json === undefined ? { error: "proof.json is not valid JSON." } : parseProofSpec(json);
      if ("untestable" in parsed && parsed.untestable) {
        verdict = { status: "untestable", reason: `The run says no test can express this: ${parsed.untestable}` };
      } else if (!("spec" in parsed) || !parsed.spec) {
        verdict = { status: "bad-proof", reason: parsed.error ?? "proof.json is not valid." };
      } else {
        const spec = parsed.spec;
        const commits = (await this.git(["rev-list", "--reverse", `${base}..${head}`], worktree)).stdout
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        if (commits.length < 2) {
          verdict = { status: "bad-proof", reason: "The proof needs a red commit with only the tests first, then the fix in later commits." };
        } else {
          const outDir = path.join(p.runDir, "proof");
          const env = this.proofEnv(id, p, signal);
          const findingRoute = this.ledger.get(id)?.finding?.route;
          const auditRoutes = findingRoute && findingRoute.startsWith("/") ? [...new Set(["/", findingRoute])] : ["/"];
          const pictures = this.pictureHint(id);
          this.log(`${id}: waiting for the proof lock.`);
          const proofStarted = this.now().getTime();
          verdict = await this.withProofLock(() => verifyProof(env, { spec, base, head, redCommit: commits[0], auditRoutes, pictures }));
          const proofElapsed = Math.max(0, verdict.status === "proved" ? verdict.receipt.durationMs || this.now().getTime() - proofStarted : this.now().getTime() - proofStarted);
          this.recordTiming(id, (t) => ({ ...t, proofMs: t.proofMs + proofElapsed, proofRuns: t.proofRuns + 1 }));
          if (verdict.status === "proved") this.keepPictures(id, p, verdict.pictures);
          if (verdict.status === "proved" && verdict.receipt.audit?.screenshots.length) {
            const shotSrcDir = path.join(outDir, verdict.receipt.kind === "qa-script" ? "head-1" : "head-shots");
            const shotDestDir = path.join(p.runDir, "shots");
            try {
              const existing = fs.existsSync(shotDestDir) ? fs.readdirSync(shotDestDir).filter((f) => f.endsWith(".png")) : [];
              if (existing.length === 0 && fs.existsSync(shotSrcDir)) {
                fs.mkdirSync(shotDestDir, { recursive: true, mode: 0o700 });
                for (const f of verdict.receipt.audit.screenshots) {
                  const srcFile = path.join(shotSrcDir, f);
                  if (fs.existsSync(srcFile)) fs.copyFileSync(srcFile, path.join(shotDestDir, f));
                }
              }
            } catch {
              // Copying head audit PNGs to the receipt strip is best-effort.
            }
          }
        }
      }
    }
    if (verdict.status === "passes-on-base" && before?.status === "proved" && before.receipt && before.receipt.base !== base) {
      verdict = {
        status: "already-satisfied",
        reason: `Main (${base.slice(0, 7)}) already passes the proof that failed on ${before.receipt.base.slice(0, 7)}.`
      };
    }
    const record: AutoRunProof = {
      status: verdict.status,
      at: this.now().toISOString(),
      base,
      head,
      ...("reason" in verdict ? { reason: verdict.reason } : { receipt: verdict.receipt })
    };
    this.patch(id, { proof: record });
    this.log(`${id}: proof ${verdict.status}${"reason" in verdict ? `: ${verdict.reason}` : ""}`);
    return verdict;
  }

  /** Where Luka saw the problem: the route, and the width and theme his note was written at. */
  private pictureHint(id: string): PictureHint {
    const ref = this.ledger.get(id)?.finding;
    if (!ref) return {};
    const seen = this.opts.findings.observations(ref.id, 5).map((o) => /^Width: (\d+)px(?:, (light|dark))?$/m.exec(o.evidence)).find(Boolean);
    return {
      ...(ref.route?.startsWith("/") ? { route: ref.route } : {}),
      ...(seen ? { width: Number(seen[1]) } : {}),
      ...(seen?.[2] ? { theme: seen[2] as "light" | "dark" } : {})
    };
  }

  /** Saves before and after next to the run. Pictures that cannot be written are only missing. */
  private keepPictures(id: string, p: RunPaths, pictures: PicturePair | null | undefined): void {
    const dir = path.join(p.runDir, "pictures");
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      if (pictures) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        for (const side of ["before", "after"] as const) fs.writeFileSync(path.join(dir, `${side}.png`), pictures[side], { mode: 0o600 });
      }
      this.patch(id, { pictures: pictures ? { ...pictures.info, at: this.now().toISOString() } : pictures });
    } catch (err) {
      this.log(`${id}: could not keep the pictures: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** What the merge gate needs from this run: its receipt and its review approval. */
  private mergeAuth(id: string): MergeAuthorization {
    const rec = this.ledger.get(id);
    return {
      kind: "auto-run",
      proof: rec?.proof?.status === "proved" ? rec.proof.receipt : null,
      review: rec?.review?.status === "approved" ? rec.review.approval : null
    };
  }

  /**
   * Who wrote the change and which model reviews it: never one that wrote any of it (ADR
   * 0053). A run that moved seats counts both engines as authors (`reviewPlan`).
   */
  private reviewPair(id: string): { author: string; reviewModel: string } {
    const rec = this.ledger.get(id);
    const slot = rec?.slot ?? AGY_ACCOUNT_SLOTS[0];
    const authors = rec?.failover ? [{ slot: rec.failover.from }, { slot, model: rec.model }] : [{ slot, model: rec?.model }];
    return reviewPlan(authors);
  }

  private turnFor(slot: number, allowPickedCodex = false): AgentTurn {
    if (laneEngine(slot).agent === "antigravity") return this.agentTurn;
    const lane = this.lane(slot, allowPickedCodex);
    if (!lane) throw new Error(`The ${laneLabel(slot)} seat is off on this hub.`);
    return lane.turn;
  }

  /**
   * The reviewer is sent the whole change, so a protected name anywhere in it means no review
   * (ADR 0058). Names only: no file is opened to answer this.
   */
  private async protectedInReview(worktree: string, base: string, head: string): Promise<string | null> {
    const names = await Promise.all([
      this.git(["diff", "--name-only", "-z", "--no-renames", `${base}...${head}`], worktree),
      this.git(["log", "--format=", "--name-only", "-z", "--no-renames", `${base}..${head}`], worktree)
    ]);
    if (names.some((res) => res.code !== 0)) return "the runner could not read the changed file names";
    const hit = names.flatMap((res) => res.stdout.split("\0")).find(isProtectedPath);
    return hit ? `the change includes a protected file (${hit}), which is never sent to a reviewer` : null;
  }

  /** The fail-closed review of one head (`review.ts`), recorded on the ledger. */
  private async review(id: string, worktree: string, head: string, result: AutoRunResult): Promise<ReviewOutcome> {
    const receipt: ProofReceipt | undefined = this.ledger.get(id)?.proof?.receipt;
    const withheld = receipt?.head === head ? await this.protectedInReview(worktree, receipt.base, head) : null;
    let outcome: ReviewOutcome;
    if (!receipt || receipt.head !== head) {
      outcome = { status: "not-run", reason: "there is no proof receipt for this head" };
    } else if (withheld) {
      outcome = { status: "not-run", reason: withheld };
    } else {
      const diff = await this.git(["diff", "--no-color", "--no-ext-diff", `${receipt.base}...${head}`], worktree);
      const redTests: { path: string; content: string }[] = [];
      for (const f of receipt.files) redTests.push({ path: f, content: (await this.git(["show", `${receipt.redCommit}:${f}`], worktree)).stdout });
      outcome =
        diff.code !== 0
          ? { status: "not-run", reason: "the runner could not read the diff" }
          : await runReview({ id, worktree, title: result.title, body: result.body, base: receipt.base, head, diff: diff.stdout, receipt, redTests, ...this.reviewPair(id) }, this.opts.reviewer, this.now);
    }
    this.patch(id, {
      ...(outcome.claudeQuota ? { claudeQuota: outcome.claudeQuota } : {}),
      review: {
        status: outcome.status,
        head,
        at: this.now().toISOString(),
        ...(outcome.status === "not-run" ? { reason: outcome.reason } : {}),
        ...(outcome.status === "blocked" ? { findings: outcome.findings } : {}),
        ...(outcome.status === "approved" ? { approval: outcome.approval } : {}),
        ...(outcome.usage ? { usage: outcome.usage } : {})
      }
    });
    this.log(`${id}: review ${outcome.status}${outcome.status === "not-run" ? `: ${outcome.reason}` : ""}`);
    return outcome;
  }

  /** Main already passes the proof: close the PR (if any), no merge, no credit. */
  private async alreadySatisfied(id: string, p: RunPaths, known: AutoRunRecord | undefined): Promise<PublishOutcome> {
    const why = satisfiedReason(this.ledger.get(id)?.proof);
    // The check reads the test from the worktree, so it runs before the cleanup.
    const cause = await this.satisfiedCause(id, p);
    if (known?.prUrl) {
      await this.gh(["pr", "close", known.prUrl, "--delete-branch", "--comment", `Auto-run closed this PR. ${why}`]);
      if (known.branch) await this.cleanup(p.worktree, known.branch);
      return { record: this.finish(id, { status: "held", worktree: undefined, reasons: [why] }, cause) };
    }
    return { record: this.finish(id, { status: "held", reasons: [why] }, cause) };
  }

  /** Main passes the run's own proof now (it failed on an earlier main): the ending for that. */
  private async satisfied(id: string, p: RunPaths): Promise<AutoRunRecord> {
    const cause = await this.satisfiedCause(id, p);
    return this.finish(id, { status: "held", reasons: [satisfiedReason(this.ledger.get(id)?.proof)] }, cause);
  }

  /**
   * The runner itself saw the test fail on an earlier main and pass on today's. That is half
   * of the proof for "already fixed" (ADR 0065); the other half is a model that did not
   * write the test agreeing that it covers Luka's words. Without it another agent tries.
   */
  private async satisfiedCause(id: string, p: RunPaths): Promise<EndCause> {
    const why = satisfiedReason(this.ledger.get(id)?.proof);
    const coverage = await this.coverage(id, p, { failedWith: why });
    if (coverage.status === "covers") return { cause: "already-fixed", detail: "Its test failed on an earlier main and passes on today's, so nothing was changed." };
    if (coverage.status === "not-run") return this.uncheckedCause(coverage, why);
    return { cause: "unproven", claim: "already-fixed", why: coverageGap(coverage), detail: why };
  }

  /** The reviewer never answered. A used-up plan is waited out; a reset that is unknown or past gets an hour. */
  private uncheckedCause(o: { reason: string; limit?: { until?: string } }, detail: string | undefined): EndCause {
    const now = this.now().getTime();
    const reset = Date.parse(o.limit?.until ?? "");
    return {
      cause: "unchecked",
      why: o.reason,
      ...(o.limit ? { limited: true, until: new Date(reset > now ? reset : now + 3_600_000).toISOString() } : {}),
      ...(detail ? { detail } : {})
    };
  }

  /** Luka's words for a finding: the newest sightings, as the prompt gives them to the agent. */
  private wordsOf(rec: AutoRunRecord | undefined): string {
    const ref = rec?.finding;
    if (!ref) return "";
    const seen = this.opts.findings.observations(ref.id, 3).map((o) => o.evidence);
    return [ref.title, ...seen].join("\n\n");
  }

  /** Asks a model that did not write the test whether it covers everything Luka wrote (`coverage.ts`). */
  private async coverage(id: string, p: RunPaths, o: { failedWith: string; fixedBy?: { sha: string; subject: string } }) {
    const rec = this.ledger.get(id);
    const raw = readText(p.proofFile);
    let spec: ReturnType<typeof parseProofSpec>["spec"];
    try {
      spec = raw ? parseProofSpec(JSON.parse(raw)).spec : undefined;
    } catch {
      spec = undefined;
    }
    if (!spec) return { status: "not-run" as const, reason: "the proof file could not be read" };
    const files = spec.kind === "qa-script" ? [spec.script] : spec.files;
    const tests: { path: string; content: string }[] = [];
    for (const f of files) tests.push({ path: f, content: (await this.git(["show", `HEAD:${f}`], p.worktree)).stdout });
    const pair = this.reviewPair(id);
    const outcome = await runCoverageReview(
      { id, worktree: p.worktree, words: this.wordsOf(rec), invariant: spec.invariant, tests, failedWith: o.failedWith, ...(o.fixedBy ? { fixedBy: o.fixedBy } : {}), author: pair.author, reviewModel: pair.reviewModel },
      this.opts.reviewer
    );
    this.log(`${id}: coverage check ${outcome.status}${outcome.status === "not-run" ? `: ${outcome.reason}` : outcome.status === "partial" ? `: ${outcome.why}` : ""}`);
    return outcome;
  }

  /**
   * The agent changed nothing and said why (ADR 0065). "Already fixed" is the only claim that
   * can be proven, and it closes the job only when it is; "could not reproduce" and an unproven
   * "already fixed" send the job to a different agent; the rest wait for Luka with what the
   * agent found.
   */
  private async noChange(id: string, p: RunPaths, control: RunControl, nc: AutoRunNoChange): Promise<AutoRunRecord> {
    this.patch(id, { notice: nc.notice, ...(nc.line ? { line: nc.line } : {}) });
    const held = async (cause: EndCause, forceClean = false) => {
      const clean = forceClean || (await this.isWorktreeClean(p.worktree));
      if (clean) await this.cleanup(p.worktree, `auto/${id}`);
      return this.finish(id, { status: "held", ...(clean ? { worktree: undefined } : {}) }, cause);
    };
    if (nc.outcome === "protected") return held({ cause: "protected", paths: nc.paths ?? [], detail: nc.body });
    if (nc.outcome === "decision") return held({ cause: "decision", question: nc.question ?? nc.notice, detail: nc.body });
    if (nc.outcome === "too-large") return held({ cause: "too-large", detail: nc.body });
    if (nc.outcome === "cant-reproduce") return held({ cause: "unproven", claim: "cant-reproduce", detail: nc.body });
    this.setPhase(id, "checking");
    const proven = await this.proveAlreadyFixed(id, p, nc.fixedBy ?? "", control.step());
    if (control.stopRequested) return this.finish(id, { status: "stopped", reasons: [`${control.stopReason} while the runner checked the claim; nothing was pushed.`] }, this.stopCause(control));
    if ("fixedBy" in proven) return held({ cause: "already-fixed", fixedBy: proven.fixedBy }, true);
    if ("unchecked" in proven) return held(this.uncheckedCause(proven.unchecked, nc.body));
    return held({ cause: "unproven", claim: "already-fixed", why: proven.why, detail: nc.body });
  }

  /**
   * The proof for "already fixed" (ADR 0065, decision 4): the commit the agent names is on
   * main, the run's commits add only tests, the test fails on that commit's parent and passes
   * on today's main (the same verifier as every proof, with other base and head commits), and
   * the coverage check agrees that the test covers Luka's words.
   */
  private async proveAlreadyFixed(id: string, p: RunPaths, fixedBy: string, signal: AbortSignal): Promise<{ fixedBy: string } | { why: string } | { unchecked: { reason: string; limit?: { until?: string } } }> {
    const worktree = p.worktree;
    const not = (why: string) => {
      this.log(`${id}: "already fixed" not proven: ${why}`);
      return { why };
    };
    if (!fixedBy) return not("it named no commit");
    const sync = await this.syncWithMain(worktree);
    if (sync.conflict) return not("its test no longer applies to today's main");
    const sha = (await this.git(["rev-parse", "--verify", "--quiet", `${fixedBy}^{commit}`], worktree)).stdout.trim();
    if (!sha) return not(`the commit it names (${fixedBy.slice(0, 12)}) does not exist`);
    if ((await this.git(["merge-base", "--is-ancestor", sha, "origin/main"], worktree)).code !== 0) return not(`the commit it names (${fixedBy.slice(0, 12)}) is not on main`);
    const parent = (await this.git(["rev-parse", "--verify", "--quiet", `${sha}^`], worktree)).stdout.trim();
    if (!parent) return not("the commit it names has no parent to test against");
    const raw = readText(p.proofFile);
    let parsed: ReturnType<typeof parseProofSpec> | null = null;
    try {
      parsed = raw ? parseProofSpec(JSON.parse(raw)) : null;
    } catch {
      parsed = null;
    }
    if (!parsed?.spec) return not(raw === null ? "it wrote no test" : (parsed?.error ?? "its proof file is not valid"));
    const head = await this.head(worktree);
    const commits = (await this.git(["rev-list", "--reverse", "origin/main..HEAD"], worktree)).stdout
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (commits.length === 0) return not("it committed no test");
    // Only tests on top of main: then "passes on head" means "passes on today's main".
    const stat = await this.git(["diff", "--numstat", "origin/main...HEAD"], worktree);
    const other = parseNumstat(stat.stdout).filter((f) => classifyPath(f.path) !== "test");
    if (stat.code !== 0 || other.length) return not(other.length ? `it changed more than tests (${other.slice(0, 3).map((f) => f.path).join(", ")})` : "its commits could not be read");
    const spec = parsed.spec;
    const proofStarted = this.now().getTime();
    this.log(`${id}: waiting for the proof lock.`);
    const verdict = await this.withProofLock(() => verifyProof(this.proofEnv(id, p, signal), { spec, base: parent, head, redCommit: commits[0], webAffected: false }));
    this.recordTiming(id, (t) => ({ ...t, proofMs: t.proofMs + Math.max(0, this.now().getTime() - proofStarted), proofRuns: t.proofRuns + 1 }));
    this.patch(id, { proof: { status: verdict.status, at: this.now().toISOString(), base: parent, head, ...("reason" in verdict ? { reason: verdict.reason } : { receipt: verdict.receipt }) } });
    if (verdict.status === "aborted") return not("the check was stopped");
    if (verdict.status !== "proved") return not(verdict.reason);
    const subject = (await this.git(["log", "-1", "--format=%s", sha], worktree)).stdout.trim();
    const failedWith = verdict.receipt.baseResult.map((t) => `"${t.name}": ${(t.message ?? "").split("\n")[0]}`).join("; ");
    const coverage = await this.coverage(id, p, { failedWith, fixedBy: { sha, subject } });
    if (coverage.status === "partial") return not(coverageGap(coverage));
    if (coverage.status !== "covers") return { unchecked: coverage };
    const pr = /\(#(\d+)\)\s*$/.exec(subject);
    return { fixedBy: pr ? `#${pr[1]}` : sha.slice(0, 7) };
  }

  /**
   * Sends a problem back to the same conversation as a repair turn (ADR 0028), or ends the
   * run the way it ended before: held (nothing pushed) or ready (a PR is open for Luka).
   */
  private repairOrHold(id: string, p: RunPaths, request: RepairRequest, hasPr: boolean): { record: AutoRunRecord } | { turn: TurnSpec } {
    const rec = this.ledger.get(id) as AutoRunRecord;
    if (request.kind === "result" && rec.repairs?.some((repair) => repair.kind === "result")) {
      const text = request.reasons.join(" ");
      return {
        record: this.finish(
          id,
          { status: hasPr ? "ready" : "held", reasons: [...request.reasons, "The result file was still invalid after one repair."] },
          hasPr ? { cause: "pr-open", why: "result", text } : { cause: "broke", how: "result", text }
        )
      };
    }
    const used = rec.repairs?.length ?? 0;
    const spent = attemptSpent(rec.usage);
    if (used >= MAX_REPAIRS || !rec.conversationId || !canRepair(spent)) {
      const noBudget = used < MAX_REPAIRS && Boolean(rec.conversationId) && !canRepair(spent);
      const after = noBudget
        ? [`(The attempt already used ${compactCount(spent.input)} input and ${compactCount(spent.output)} output tokens, so no budget is left for a repair.)`]
        : used > 0
          ? [`(Still failing after ${used} repair turn${used === 1 ? "" : "s"}.)`]
          : [];
      const reasons = request.kind === "conflict" && used === 0 && !hasPr ? ["Conflicts with what merged meanwhile; rebase aborted."] : request.reasons;
      return { record: this.finish(id, { status: hasPr ? "ready" : "held", reasons: [...reasons, ...after] }, unrepaired(request, hasPr)) };
    }
    const summary = repairSummary(request);
    this.patch(id, { repairs: [...(rec.repairs ?? []), { at: this.now().toISOString(), kind: request.kind, summary }] });
    this.log(`${laneLabel(rec.slot)} ${id}: repair ${used + 1} of ${MAX_REPAIRS}: ${summary}.`);
    const original = readText(p.promptFile) ?? "";
    return {
      turn: {
        prompt: buildRepairPrompt(request, { resultFile: p.resultFile, boardFile: p.boardFile, attempt: used + 1, maxAttempts: MAX_REPAIRS }),
        conversationId: rec.conversationId,
        repair: summary,
        fallback: buildSteerFallbackContext(original)
      }
    };
  }

  private steerTurn(rec: AutoRunRecord, p: RunPaths, message: string): TurnSpec {
    // A stale result from before the steer must never be published.
    if (fs.existsSync(p.resultFile)) fs.renameSync(p.resultFile, path.join(p.runDir, `result.before-steer-${Date.now()}.json`));
    const steers = [...(rec.steers ?? []), { at: this.now().toISOString(), message: message.slice(0, 4000) }];
    this.patch(rec.id, { steers });
    return {
      prompt: buildSteerPrompt(message, { resultFile: p.resultFile, claimFile: p.claimFile }),
      steer: message,
      ...(rec.conversationId ? { conversationId: rec.conversationId } : {}),
      fallback: buildSteerFallbackContext(readText(p.promptFile) ?? "")
    };
  }

  private async agentStep(id: string, p: RunPaths, control: RunControl, turn: TurnSpec): Promise<StepResult> {
    const rec = this.ledger.get(id) as AutoRunRecord;
    const signal = control.step();
    const sink = this.opts.hooks?.onTurn?.(rec, {
      prompt: turn.prompt,
      ...(turn.steer ? { steer: turn.steer } : {}),
      ...(turn.repair ? { repair: turn.repair } : {})
    });
    let claimMtime = 0;
    let lastFilesAt = 0;
    let filesTimer: NodeJS.Timeout | null = null;
    const refreshClaim = () => {
      try {
        const m = fs.statSync(p.claimFile).mtimeMs;
        if (m === claimMtime) return;
        claimMtime = m;
      } catch {
        return;
      }
      const claim = readClaim(p.claimFile);
      if (claim) this.patch(id, { claim });
    };
    const refreshFiles = () => {
      filesTimer = null;
      lastFilesAt = Date.now();
      void this.diffStat(p.worktree).then((stat) => {
        if (!stat) return;
        if (stat.files.length) this.ledger.addFilesTouched(id, stat.files);
        this.patch(id, { diff: { lines: stat.lines, files: stat.files.length, productionLines: stat.productionLines, productionFiles: stat.productionFiles } });
      });
    };
    const fallbackTail = turn.steer ? `## Luka's steer\n\n${turn.steer}` : turn.repair ? `## The runner's repair request\n\n${turn.prompt}` : "";
    // The stage's ceilings (budget.ts): a repair gets what is left of the attempt, a steer starts a new one.
    const stage: "agent" | "repair" | "wrap-up" = turn.wrapUp ? "wrap-up" : turn.repair ? "repair" : "agent";
    const steer = Boolean(turn.steer);
    const ceilings = turnCeilings(stage, steer ? NO_TOKENS : attemptSpent(rec.usage));
    const timeoutMs = Math.min(this.opts.agentTimeoutMs ?? ceilings.timeMs, ceilings.timeMs);
    const turnStartedAt = this.now();
    const nowBase: Omit<AutoRunTurnNow, "tokens" | "toolCalls"> = { stage, ...(steer ? { steer: true } : {}), startedAt: turnStartedAt.toISOString(), ceilings: { ...ceilings, timeMs: timeoutMs } };
    this.patch(id, { usage: { ...(rec.usage ?? emptyUsage()), now: { ...nowBase, tokens: { ...NO_TOKENS }, toolCalls: 0 } } });
    // The agent's first read of the board already shows this turn's ceilings.
    this.writeBoard(id);
    let lastLive = 0;
    // The commands this turn ran: what the next seat is told not to repeat after a failover.
    // Claude names a command when it starts and its exit code when it ends, under one tool id;
    // Codex says both at the end. A command still running when the turn stopped is listed too.
    const tools: AgentEvent[] = [];
    const started = new Map<string, AgentEvent>();
    const engine = laneEngine(rec.slot);
    try {
      await sink?.begin?.(signal);
    } catch (err) {
      this.log(`${laneLabel(rec.slot)} ${id}: turn start not captured: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
    const res = await this.turnFor(rec.slot, rec.picked?.agent === "codex")({
      ...(engine.agent === "antigravity" ? { home: this.accountHome(rec.slot) } : {}),
      cwd: p.worktree,
      prompt: turn.prompt,
      ...(turn.conversationId ? { conversationId: turn.conversationId } : {}),
      ...(turn.conversationId && turn.fallback ? { resumeFallbackContext: `${turn.fallback}\n\n${fallbackTail}` } : {}),
      // Only the run's own folder: no shared directory another run could write into.
      addDirs: [p.runDir],
      logFile: p.logFile,
      gitIdentity: this.opts.gitIdentity,
      model: rec.model ?? engine.model,
      effort: (rec.effort as EffortLevel | undefined) ?? engine.effort,
      ...(this.opts.agyMode ? { mode: this.opts.agyMode } : {}),
      timeoutMs,
      ceilings: { inputTokens: ceilings.inputTokens, outputTokens: ceilings.outputTokens, toolCalls: ceilings.toolCalls },
      signal,
      onUsage: (u) => {
        // The card and the board follow the turn, a few seconds apart: the ledger is one JSON file.
        if (Date.now() - lastLive < 5_000) return;
        lastLive = Date.now();
        const cur = this.ledger.get(id);
        if (cur?.usage) this.patch(id, { usage: { ...cur.usage, now: { ...nowBase, tokens: u.tokens, toolCalls: u.toolCalls } } });
      },
      onEvent: (ev) => {
        sink?.event(ev);
        if (ev.type === "tool" && ev.toolStatus === "running" && ev.toolCommand && ev.toolId) started.set(ev.toolId, ev);
        if (ev.type === "tool" && (ev.toolStatus === "done" || ev.toolStatus === "error")) {
          const first = ev.toolId ? started.get(ev.toolId) : undefined;
          if (ev.toolId) started.delete(ev.toolId);
          const toolCommand = ev.toolCommand ?? first?.toolCommand;
          if (toolCommand && tools.length < 400) tools.push({ ...ev, toolCommand });
        }
        if (ev.conversationId && ev.conversationId !== this.ledger.get(id)?.conversationId) this.patch(id, { conversationId: ev.conversationId });
        if (ev.type === "tool" && (ev.toolStatus === "done" || ev.toolStatus === "error")) {
          refreshClaim();
          if (MUTATING_TOOL.test(ev.text ?? "") && !filesTimer) {
            filesTimer = setTimeout(refreshFiles, Math.max(0, 2_000 - (Date.now() - lastFilesAt)));
          }
        }
      },
      onProcess: (pgid) => {
        this.ledger.update(id, { agentPid: pgid ?? undefined });
      }
    });
    if (control.abort?.signal === signal) control.abort = null;
    if (filesTimer) clearTimeout(filesTimer);
    refreshClaim();
    refreshFiles();
    tools.push(...[...started.values()].slice(0, Math.max(0, 400 - tools.length)));
    if (res.conversationId) this.patch(id, { conversationId: res.conversationId });
    const after = this.ledger.get(id) ?? rec;
    const open = after.repairs?.length ? after.repairs[after.repairs.length - 1] : undefined;
    if (turn.repair && open && !open.endedAt) {
      this.patch(id, { repairs: [...(after.repairs ?? []).slice(0, -1), { ...open, endedAt: this.now().toISOString() }] });
    }
    // Record the turn's own cost, and a breach if it crossed a ceiling (the time ceiling is a timeout).
    const ended = this.now();
    const breach = control.stopRequested || control.steer !== null ? null : breachOf(res, stage, timeoutMs, ended);
    const reported: TokenCounts | undefined = res.reported ? { input: res.reported.input, output: res.reported.output, thinking: res.reported.thinking, cacheRead: res.reported.cacheRead } : undefined;
    const prior = this.ledger.get(id)?.usage;
    this.patch(id, {
      usage: withTurn(prior, {
        stage,
        ...(steer ? { steer: true } : {}),
        startedAt: turnStartedAt.toISOString(),
        endedAt: ended.toISOString(),
        durationMs: res.durationMs ?? ended.getTime() - turnStartedAt.getTime(),
        ...(res.conversationId ? { conversationId: res.conversationId } : {}),
        tokens: res.usage ?? { ...NO_TOKENS },
        toolCalls: res.toolCalls ?? 0,
        ...(reported ? { reported } : {}),
        ...(breach ? { breach } : {})
      })
    });
    const interrupted = control.steer !== null ? "steer" : control.stopRequested ? "stop" : res.timedOut ? "timeout" : null;
    await sink?.end(res, this.ledger.get(id) ?? rec, interrupted);
    return { ...res, tools };
    } finally {
      await sink?.settle?.();
    }
  }

  /**
   * The change against the point where it left main, committed, uncommitted and new:
   * the files for the card and the board, and the line count against the budget. Diffing
   * against the moving `origin/main` instead would list everything merged since.
   */
  async diffStat(worktree: string): Promise<{ files: string[]; lines: number; productionLines: number; productionFiles: number } | null> {
    const base = (await this.git(["merge-base", "origin/main", "HEAD"], worktree)).stdout.trim() || "origin/main";
    const numstat = await this.git(["diff", "--numstat", base], worktree);
    if (numstat.code !== 0) return null;
    const untracked = await this.git(["ls-files", "--others", "--exclude-standard"], worktree);
    const changed = parseNumstat(numstat.stdout);
    const seen = new Set(changed.map((f) => f.path));
    for (const f of untracked.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) {
      if (seen.has(f)) continue;
      seen.add(f);
      changed.push({ path: f, additions: countLines(path.join(worktree, f)), deletions: 0 });
    }
    const size = measureDiff(changed);
    return { files: [...seen], lines: size.lines, productionLines: size.productionLines, productionFiles: size.productionFiles };
  }

  /** Files changed in the worktree against main: committed, uncommitted and new. */
  async touchedFiles(worktree: string): Promise<string[]> {
    return (await this.diffStat(worktree))?.files ?? [];
  }

  /**
   * Fetches main and rebases onto it when HEAD doesn't contain it yet. The check asks git
   * whether main is already in HEAD: comparing the shared `origin/main` ref before and
   * after our own fetch missed moves that another fetch had already picked up.
   */
  async syncWithMain(worktree: string): Promise<{ moved: boolean; conflict?: string[] }> {
    const fetched = await this.git(["fetch", "--quiet", "origin", "main"], worktree, { timeoutMs: 120_000 });
    if (fetched.code !== 0) {
      this.log(`git fetch origin main failed: ${fetched.stderr.trim() || `exit ${fetched.code}`}`);
      return { moved: false };
    }
    const contained = await this.git(["merge-base", "--is-ancestor", "origin/main", "HEAD"], worktree);
    if (contained.code === 0) return { moved: false };
    const who = this.opts.gitIdentity;
    const identity = who.name && who.email ? ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`] : [];
    const rebase = await this.git([...identity, "rebase", "--quiet", "--autostash", "origin/main"], worktree);
    if (rebase.code === 0) return { moved: true };
    const unmerged = await this.git(["diff", "--name-only", "--diff-filter=U"], worktree);
    await this.git(["rebase", "--abort"], worktree);
    const files = unmerged.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    return { moved: true, conflict: files };
  }

  /**
   * Gives a worktree its own dependencies before anything runs in it (ADR 0028). When its
   * lockfile matches the main checkout's, `node_modules` is an APFS copy-on-write clone
   * (about 2 s, no extra disk); otherwise `npm ci`. Without this, Node walked up from
   * `.hub/auto-run/worktrees/<id>` to the main checkout's `node_modules`, so
   * `@luka-ai-hub/core` resolved to the live checkout's code, not the run's.
   */
  async prepareDeps(worktree: string, runDir: string, signal?: AbortSignal): Promise<{ ok: boolean; how?: "ready" | "cloned" | "installed"; reason?: string; aborted?: boolean }> {
    const target = path.join(worktree, "node_modules");
    if (fs.existsSync(path.join(target, ".package-lock.json"))) return { ok: true, how: "ready" };
    // Caches such as node_modules/.vite from an earlier test run are not an install.
    fs.rmSync(target, { recursive: true, force: true });
    const logFile = path.join(runDir, "checks.log");
    const withSignal = signal ? { signal } : {};
    const source = path.join(this.opts.repoDir, "node_modules");
    const lock = readText(path.join(this.opts.repoDir, "package-lock.json"));
    const sameLock = lock !== null && lock === readText(path.join(worktree, "package-lock.json"));
    // Clone or install, one worktree at a time (`depsLock`); the build below runs in parallel.
    const fetched = this.depsLock.then(async (): Promise<{ how: "cloned" | "installed" } | { ok: false; reason?: string; aborted?: boolean }> => {
      if (signal?.aborted) return { ok: false, aborted: true };
      if (sameLock && process.platform === "darwin" && fs.existsSync(path.join(source, ".package-lock.json"))) {
        const cp = await this.sh("cp", ["-c", "-R", source, target], { cwd: worktree, timeoutMs: 180_000, ...withSignal });
        if (cp.aborted || signal?.aborted) return { ok: false, aborted: true };
        if (cp.code === 0) return { how: "cloned" };
        fs.rmSync(target, { recursive: true, force: true });
      }
      const ci = await this.sh("npm", ["ci", "--include=dev", "--no-audit", "--no-fund", "--prefer-offline"], { cwd: worktree, logFile, timeoutMs: 15 * 60_000, ...withSignal });
      if (ci.aborted || signal?.aborted) return { ok: false, aborted: true };
      if (ci.code !== 0) return { ok: false, reason: "npm ci failed (see checks.log)." };
      return { how: "installed" };
    });
    this.depsLock = fetched.catch(() => undefined);
    const got = await fetched;
    if (!("how" in got)) return got;
    const how = got.how;
    // The server imports @luka-ai-hub/core from its build: build it once so tests run at once.
    const core = await this.sh("npm", ["run", "build", "-w", "@luka-ai-hub/core"], { cwd: worktree, logFile, timeoutMs: 5 * 60_000, ...withSignal });
    if (core.aborted || signal?.aborted) return { ok: false, aborted: true };
    if (core.code !== 0) return { ok: false, reason: "Building packages/core failed (see checks.log)." };
    return { ok: true, how };
  }

  // ---- The board (ADR 0028) ----

  private scheduleBoards(): void {
    if (this.boardTimer || this.controls.size === 0) return;
    this.boardTimer = setTimeout(() => {
      this.boardTimer = null;
      for (const id of this.controls.keys()) this.writeBoard(id);
    }, 1_000);
    this.boardTimer.unref?.();
  }

  /** Rewrites one live run's board: the other runs, today's finished topics, its budget. */
  writeBoard(id: string): void {
    const all = this.ledger.runs();
    const self = all.find((r) => r.id === id);
    if (!self) return;
    const now = this.now();
    const days = new Set([localDay(now), localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12))]);
    const board = (r: AutoRunRecord): BoardRun => ({
      id: r.id,
      slot: r.slot,
      ...(r.finding ? { finding: `${findingLabel(r.finding.id)} ${r.finding.title}` } : {}),
      status: r.status,
      ...(r.phase ? { phase: r.phase } : {}),
      ...(r.claim ? { claim: r.claim } : {}),
      ...(r.title ? { title: r.title } : {}),
      ...(r.reasons ? { reasons: r.reasons } : {}),
      ...(r.filesTouched ? { filesTouched: r.filesTouched } : {}),
      ...(r.prUrl ? { prUrl: r.prUrl } : {})
    });
    const others = all
      .filter((r) => r.id !== id && !r.dryRun && (r.status === "running" || days.has(localDay(new Date(r.startedAt)))))
      .reverse()
      .map(board);
    const budget = { ...(self.usage?.now ? { now: self.usage.now } : {}), spent: attemptSpent(self.usage) };
    const text = renderBoard({ self: board(self), others, ...(self.diff ? { diff: self.diff } : {}), budget, limits: SIZE_LIMITS, at: now });
    const file = this.paths(self).boardFile;
    const body = (t: string | null) => t?.slice(t.indexOf("\n") + 1) ?? null;
    if (body(readText(file)) === body(text)) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, text, { mode: 0o600 });
    } catch {
      // The run folder is gone (discarded); nothing to update.
    }
  }

  /** Where a run waits to publish: 1 is publishing now, undefined is not queued. */
  queuePosition(id: string): number | undefined {
    const at = this.publishOrder.indexOf(id);
    return at < 0 ? undefined : at + 1;
  }

  /**
   * Waits for its turn in the publish queue. A Stop while waiting ends the run at once
   * (nothing was pushed) without letting the next run jump the queue.
   */
  private async enqueuePublish<T>(control: RunControl, id: string, fn: () => Promise<T>, onStopped: () => T): Promise<T> {
    const prev = this.publishQueue;
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.publishQueue = prev.then(() => mine);
    this.publishOrder.push(id);
    const depth = this.publishOrder.length;
    const queuedAt = this.now().getTime();
    control.publishing = true;
    try {
      this.setPhase(id, "publishing");
      const stoppedFirst = await Promise.race([prev.then(() => false, () => false), control.stopSignal.then(() => true)]);
      const acquiredAt = this.now().getTime();
      const waitMs = Math.max(0, acquiredAt - queuedAt);
      this.recordTiming(id, (t) => ({
        ...t,
        trainWaitMs: t.trainWaitMs + waitMs,
        maxQueueDepth: Math.max(t.maxQueueDepth ?? 0, depth)
      }));
      if (stoppedFirst || control.stopRequested) return onStopped();
      try {
        return await fn();
      } finally {
        const serviceMs = Math.max(0, this.now().getTime() - acquiredAt);
        this.recordTiming(id, (t) => ({
          ...t,
          trainServiceMs: t.trainServiceMs + serviceMs,
          publishAttempts: t.publishAttempts + 1
        }));
      }
    } finally {
      const at = this.publishOrder.indexOf(id);
      if (at >= 0) this.publishOrder.splice(at, 1);
      control.publishing = false;
      release();
      const left = this.ledger.get(id);
      if (left) this.opts.hooks?.onChange?.(left);
    }
  }

  async diffGuardrails(worktree: string) {
    const count = await this.git(["rev-list", "--count", "origin/main..HEAD"], worktree);
    const numstat = await this.git(["diff", "--numstat", "origin/main...HEAD"], worktree);
    return checkDiffGuardrails(parseNumstat(numstat.stdout), Number(count.stdout.trim()) || 0);
  }

  /** The same four checks as CI, run in the worktree before anything is pushed. */
  async localChecks(worktree: string, runDir: string, signal?: AbortSignal): Promise<{ ok: boolean; reasons: string[]; aborted?: boolean; tail?: string }> {
    const logFile = path.join(runDir, "checks.log");
    const deps = await this.prepareDeps(worktree, runDir, signal);
    if (deps.aborted) return { ok: false, reasons: [], aborted: true };
    if (!deps.ok) return { ok: false, reasons: [deps.reason ?? "Could not install the dependencies."] };
    const opt = (timeoutMs: number): ShellOptions => ({ cwd: worktree, logFile, timeoutMs, ...(signal ? { signal } : {}) });
    for (const script of CHECK_SCRIPTS) {
      const res = await this.sh("npm", ["run", script], opt(STAGE_BUDGETS.checks.timeMs));
      if (res.aborted || signal?.aborted) return { ok: false, reasons: [], aborted: true };
      if (res.code !== 0 && script === "test") {
        const alone = await this.retestAlone(`${res.stdout}\n${res.stderr}`, opt(STAGE_BUDGETS.proof.timeMs));
        if (signal?.aborted) return { ok: false, reasons: [], aborted: true };
        if (alone) continue;
      }
      if (res.code !== 0) return { ok: false, reasons: [`npm run ${script} failed (see checks.log).`], tail: outputTail(`${res.stdout}\n${res.stderr}`) };
    }
    return { ok: true, reasons: [] };
  }

  /**
   * Several lanes test at the same time on one Mac, and a test with a five-second limit then
   * fails on a change it has nothing to do with. The red files get one more run, alone. This
   * only saves a try: the whole suite still has to pass in `verify` before anything merges.
   */
  private async retestAlone(output: string, options: ShellOptions): Promise<boolean> {
    const files = failedTestFiles(output);
    if (files.length === 0 || files.length > RETEST_MAX_FILES) return false;
    const res = await this.withProofLock(() => this.sh("npx", ["--no-install", "vitest", "run", ...files], options));
    if (res.code === 0) this.log(`[auto-run] ${files.length} test file(s) were red under load and passed alone: ${files.join(", ")}`);
    return res.code === 0 && !res.aborted;
  }

  /** Retries transient GitHub/network failures with growing pauses while keeping commits and worktree intact (Row 16). */
  private async retryGitHub<T extends { code: number; stderr: string }>(control: RunControl, fn: () => Promise<T>): Promise<T> {
    const delays = this.opts.githubRetryDelaysMs ?? [10_000, 30_000, 90_000];
    let res = await fn();
    for (const waitMs of delays) {
      if (res.code === 0 || control.stopRequested || !isTransientGitHubError(res.stderr)) return res;
      await Promise.race([this.sleep(waitMs), control.stopSignal]);
      if (control.stopRequested) return res;
      res = await fn();
    }
    return res;
  }

  private async publish(p: {
    id: string;
    slot: number;
    paths: RunPaths;
    startedAt: Date;
    result: AutoRunResult;
    control: RunControl;
    noMerge: boolean;
  }): Promise<PublishOutcome> {
    const { id, result, control } = p;
    const worktree = p.paths.worktree;
    const finish = (patch: Partial<AutoRunRecord>, cause: EndCause): PublishOutcome => ({ record: this.finish(id, patch, cause) });
    const leftForLuka = (why: string, kind: PrOpenWhy) => finish({ status: "ready", reasons: [why] }, { cause: "pr-open", why: kind, text: why });
    const stoppedBeforeMerge = () => leftForLuka(`${control.stopReason} before merging; the PR stays open for you.`, control.stoppedByHub ? "restart" : "stopped");

    for (let attempt = 1; ; attempt += 1) {
      const known = this.ledger.get(id);
      const hasPr = Boolean(known?.prUrl);
      const stoppedHere = () =>
        hasPr ? stoppedBeforeMerge() : finish({ status: "stopped", reasons: [`${control.stopReason} before publishing; nothing was pushed.`] }, this.stopCause(control));

      // The `verify` rule is strict: the branch has to contain main before it can merge.
      const sync = await this.syncWithMain(worktree);
      if (sync.conflict) return { repair: conflictRequest(sync.conflict), hasPr };
      const head = await this.head(worktree);
      if (sync.moved || this.checkedHead.get(id) !== head) {
        const guard = await this.diffGuardrails(worktree);
        if (!guard.ok) return { repair: { kind: "guardrails", reasons: guard.reasons }, hasPr };
        this.setPhase(id, "checking");
        const checks = await this.localChecks(worktree, p.paths.runDir, control.step(false));
        control.abort = null;
        if (checks.aborted || control.stopRequested) return stoppedHere();
        if (!checks.ok) return { repair: { kind: "checks", reasons: ["After rebasing on main:", ...checks.reasons], ...(checks.tail ? { details: checks.tail } : {}) }, hasPr };
        this.checkedHead.set(id, await this.head(worktree));
      }
      // The proof pair again on every new base (a receipt for the same base and head is reused).
      const proof = await this.prove(id, p.paths, control.step(false));
      control.abort = null;
      if (proof.status === "aborted" || control.stopRequested) return stoppedHere();
      const proofFix = proofRepair(proof);
      if (proofFix) return { repair: proofFix, hasPr };
      if (proof.status === "already-satisfied") return this.alreadySatisfied(id, p.paths, known);
      this.setPhase(id, "publishing");
      // The fencing token (ADR 0032, slice 2): a run whose lease expired and whose finding
      // another run claimed since must not publish over that claim.
      if (!this.holdsFinding(id)) {
        const why = `${this.findingLost(id)} Nothing more was pushed.`;
        return hasPr ? leftForLuka(why, "lost") : finish({ status: "held", reasons: [why] }, { cause: "superseded" });
      }

      let branch = known?.branch;
      if (!branch) {
        // The branch keeps the seat the run started on, like its id.
        branch = autoRunBranchName(result, laneKey(known?.failover?.from ?? p.slot), p.startedAt);
        await this.git(["branch", "-m", branch], worktree);
        // Recorded before the push, so a crash between push and PR is recoverable.
        this.patch(id, { branch });
      }
      // A branch that was pushed before (a retry or a repair) is replaced, never merged into.
      const push = await this.retryGitHub(control, () =>
        this.git(["push", "--quiet", ...(hasPr || attempt > 1 ? ["--force-with-lease"] : []), "-u", "origin", branch], worktree)
      );
      if (push.code !== 0) {
        const why = `git push failed: ${push.stderr.trim()}`;
        return hasPr ? leftForLuka(why, "github") : finish({ status: "held", reasons: [why] }, { cause: "broke", how: "github", text: why });
      }
      const pushedHead = await this.head(worktree);
      if (control.stopRequested && !hasPr) {
        await this.git(["push", "--quiet", "origin", "--delete", branch], worktree);
        return finish({ status: "stopped", reasons: [`${control.stopReason} right after the push; the branch was deleted again and no PR was opened.`] }, this.stopCause(control));
      }

      let prUrl = known?.prUrl;
      if (!prUrl) {
        let shots = 0;
        try {
          shots = fs.readdirSync(path.join(p.paths.runDir, "shots")).filter((f) => f.endsWith(".png")).length;
        } catch {
          shots = 0;
        }
        const f = known?.finding;
        const findingSection = f
          ? `\n\n## Finding\n\n${findingLabel(f.id)}: ${f.title}${f.route ? ` (route \`${f.route}\`)` : ""}. Claimed from the hub's finding queue (ADR 0032); merging resolves it, reverting tombstones it.`
          : "";
        const footer = [
          "",
          "---",
          `Autonomous improvement run (ADR 0026): ${laneLabel(p.slot)}${f ? `, ${findingLabel(f.id)}` : ""}, ${known?.model ?? laneEngine(p.slot).model} (${known?.effort ?? laneEngine(p.slot).effort}).${known?.failover ? ` It started on ${laneLabel(known.failover.from)} and moved to ${laneLabel(known.failover.to)} at a usage limit, so both engines wrote parts of it.` : ""} The runner checked the size policy and protected paths, ran typecheck, lint, test and build on the rebased branch, and ran the frozen proof on main and on the change before pushing (ADR 0032). It merges only with a valid proof receipt and a complete review approval for the PR's head.${shots ? ` ${shots} screenshot${shots === 1 ? "" : "s"} of the change are in the hub's auto-run supervisor, with the receipt.` : ""}`
        ].join("\n");
        const bodyFile = path.join(p.paths.runDir, "pr-body.md");
        fs.writeFileSync(bodyFile, `${result.body}${findingSection}\n\n${proofSection(this.ledger.get(id)?.proof ?? { status: "none", reason: "The runner has no proof verdict." })}${footer}\n`, { mode: 0o600 });
        const create = await this.retryGitHub(control, () =>
          this.gh(["pr", "create", "--base", "main", "--head", branch, "--title", result.title, "--body-file", bodyFile, "--label", AUTO_RUN_LABEL])
        );
        if (create.code !== 0) {
          const why = `gh pr create failed: ${create.stderr.trim()}`;
          return finish({ status: "held", reasons: [why] }, { cause: "broke", how: "github", text: why });
        }
        prUrl = create.stdout.trim().split("\n").pop() ?? "";
        this.patch(id, { prUrl });
      } else {
        // The branch was pushed again (a repair or main moved): the proof ran on the new head.
        await this.comment(prUrl, `Pushed ${pushedHead.slice(0, 7)}.\n\n${proofSection(this.ledger.get(id)?.proof ?? { status: "none" })}`);
      }

      if (control.stopRequested) return stoppedBeforeMerge();
      if (p.noMerge) return leftForLuka("Merging is off for this run (--no-merge).", "no-merge");
      const proofNow = this.ledger.get(id)?.proof;
      if (proofNow?.status !== "proved" || proofNow.receipt?.head !== pushedHead) {
        return leftForLuka(`No valid proof, so it does not merge on its own: ${proofNow?.reason ?? "the runner has no receipt for this head."}`, "no-proof");
      }

      this.setPhase(id, "waiting-ci");
      const ciStarted = this.now().getTime();
      const pr = await this.waitForCi(prUrl, control, pushedHead);
      const ciElapsed = Math.max(0, this.now().getTime() - ciStarted);
      const ciExecs = extractCiExecutions(pr, pushedHead, ciElapsed, REQUIRED_CHECK);
      this.recordTiming(id, (t) => mergeCiExecutions(t, ciExecs, ciElapsed));
      if (control.stopRequested) return stoppedBeforeMerge();
      if (!pr) return leftForLuka("Could not read the PR from GitHub.", "github");
      let gate = checkMergeReady(pr, this.mergeAuth(id));
      if (!gate.ok && gate.reviewPending) {
        // Everything else holds: now the fail-closed review of this exact head (ADR 0032).
        this.setPhase(id, "reviewing");
        const review = await this.review(id, worktree, pr.headRefOid, result);
        if (control.stopRequested) return stoppedBeforeMerge();
        if (review.status === "blocked") {
          return { repair: { kind: "review", reasons: [`The pre-merge review blocked it: ${review.findings[0].consequence}`], details: formatFindings(review.findings) }, hasPr: true };
        }
        if (review.status === "not-run") {
          const why = `Review did not run: ${review.reason}.`;
          await this.comment(prUrl, `Auto-run left this PR for Luka:\n\n- ${why}`);
          return leftForLuka(why, "review-missing");
        }
        gate = checkMergeReady(pr, this.mergeAuth(id));
      }
      if (!gate.ok) {
        // Main moved under the PR and now conflicts: the next round rebases and repairs.
        if (pr.mergeable === "CONFLICTING" && attempt < MAX_PUBLISH_ATTEMPTS) {
          this.setPhase(id, "publishing");
          continue;
        }
        const ciState = requiredCheckState(pr);
        const ciRed = ciState !== "passed";
        const cur = this.ledger.get(id);
        const ciUsed = (cur?.repairs ?? []).filter((r) => r.kind === "ci").length;
        if (ciState === "failed" && ciUsed < 2 && Boolean(cur?.conversationId) && !control.stopRequested) {
          const checksOut = await this.gh(["pr", "checks", prUrl]);
          const failingChecks = (pr.statusCheckRollup ?? [])
            .filter((c) => ["FAILURE", "TIMED_OUT", "ACTION_REQUIRED", "CANCELLED"].includes(c.conclusion ?? ""))
            .map((c) => `${c.name ?? "check"}: ${c.conclusion}`)
            .join("\n");
          const details = clipLines(checksOut.stdout.trim() || checksOut.stderr.trim() || failingChecks, 40, 2000);
          return { repair: { kind: "ci", reasons: ["The checks on GitHub failed."], ...(details ? { details } : {}) }, hasPr: true };
        }
        await this.comment(prUrl, `Auto-run left this PR for Luka:\n\n${gate.reasons.map((r) => `- ${r}`).join("\n")}`);
        return finish({ status: "ready", reasons: gate.reasons }, { cause: "pr-open", why: ciRed ? "ci" : "gate", text: gate.reasons.join(" ") });
      }
      if (control.stopRequested) return stoppedBeforeMerge();

      if (!this.holdsFinding(id)) return leftForLuka(this.findingLost(id), "lost");

      // From here Stop waits: the merge call is never interrupted.
      this.setPhase(id, "merging");
      const merge = await this.retryGitHub(control, () =>
        this.gh(["pr", "merge", prUrl, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid])
      );
      if (merge.code !== 0) {
        if (isBehindMain(merge.stderr) && attempt < MAX_PUBLISH_ATTEMPTS && !control.stopRequested) {
          this.log(`${laneLabel(p.slot)} ${id}: main moved before the merge; rebasing and trying again (${attempt + 1} of ${MAX_PUBLISH_ATTEMPTS}).`);
          this.setPhase(id, "publishing");
          continue;
        }
        return leftForLuka(`gh pr merge failed: ${merge.stderr.trim()}`, "github");
      }
      const view = await this.gh(["pr", "view", prUrl, "--json", "state,mergeCommit", "--jq", "[.state, .mergeCommit.oid] | @tsv"]);
      const [state, mergeCommit] = view.stdout.trim().split("\t");
      if (state !== "MERGED") return leftForLuka(`GitHub reports the PR as ${state || "unknown"} after the merge call.`, "github");
      const done = this.ledger.get(id)?.finding;
      await this.comment(prUrl, `**Receipt (${laneLabel(p.slot)}${done ? `, ${findingLabel(done.id)}` : ""})**\n\n${result.notice}\n\nMerged into main as ${mergeCommit}. Revert with \`git revert ${mergeCommit}\` or GitHub's Revert button.`);
      await this.cleanup(worktree, branch);
      this.recordTiming(id, (t) => ({ ...t, mainCiExecutions: t.mainCiExecutions + 1 }));
      return finish({ status: "merged", mergeCommit, worktree: undefined, reasons: undefined }, { cause: "merged", line: result.line ?? clipWords(result.title, RESULT_LINE_MAX) });
    }
  }

  private async comment(prUrl: string, body: string) {
    await this.gh(["pr", "comment", prUrl, "--body", body]);
  }

  async readPr(prUrl: string): Promise<PullRequestSnapshot | null> {
    const res = await this.gh(["pr", "view", prUrl, "--json", "number,state,isDraft,baseRefName,headRefOid,mergeable,labels,files,statusCheckRollup"]);
    if (res.code !== 0) return null;
    try {
      return JSON.parse(res.stdout) as PullRequestSnapshot;
    } catch {
      return null;
    }
  }

  /**
   * Polls until the `verify` check finishes and GitHub has computed mergeability. Stop ends
   * the wait. With `head`, it also waits until the PR shows that commit, so a re-pushed
   * branch is never judged by the previous head's green check.
   */
  async waitForCi(prUrl: string, control?: RunControl, head?: string): Promise<PullRequestSnapshot | null> {
    const deadline = Date.now() + (this.opts.ciTimeoutMs ?? 40 * 60_000);
    const poll = this.opts.ciPollMs ?? 30_000;
    let pr: PullRequestSnapshot | null = null;
    while (Date.now() < deadline) {
      if (control?.stopRequested) return pr;
      pr = await this.readPr(prUrl);
      if (pr && head && pr.headRefOid !== head) {
        await (control ? Promise.race([this.sleep(poll), control.stopSignal]) : this.sleep(poll));
        continue;
      }
      if (pr) {
        const state = requiredCheckState(pr, REQUIRED_CHECK);
        if ((state === "passed" || state === "failed") && pr.mergeable !== "UNKNOWN") return pr;
      }
      await (control ? Promise.race([this.sleep(poll), control.stopSignal]) : this.sleep(poll));
    }
    return pr;
  }

  private async cleanup(worktree: string, branch: string) {
    await this.git(["worktree", "remove", "--force", worktree]);
    await this.git(["branch", "-D", branch]);
  }

  private async isWorktreeClean(worktree: string): Promise<boolean> {
    if (!fs.existsSync(worktree)) return true;
    const [commits, dirty] = await Promise.all([
      this.git(["rev-list", "--count", "origin/main..HEAD"], worktree),
      this.git(["status", "--porcelain"], worktree)
    ]);
    return commits.code === 0 && dirty.code === 0 && Number(commits.stdout.trim()) === 0 && dirty.stdout.trim().length === 0;
  }

  /** Removes empty worktrees left behind by completed no-change runs on earlier versions. */
  private async sweepEmptyNoChangeWorktrees(): Promise<void> {
    for (const rec of this.ledger.runs()) {
      const cleanNoChange =
        isNoChange(rec) ||
        (!rec.prUrl &&
          rec.end !== undefined &&
          ["already-fixed", "second-opinion", "cant-reproduce", "protected", "decision", "too-large"].includes(rec.end.kind));
      if (!cleanNoChange || !rec.worktree || this.controls.has(rec.id)) continue;
      if (!fs.existsSync(rec.worktree)) {
        this.patch(rec.id, { worktree: undefined });
        continue;
      }
      if (rec.end?.kind === "already-fixed" || (await this.isWorktreeClean(rec.worktree))) {
        await this.cleanup(rec.worktree, rec.branch ?? `auto/${rec.id}`);
        this.patch(rec.id, { worktree: undefined });
      }
    }
  }

  // ---- Controls (ADR 0027) ----

  /** Stops a live run. Returns the phase it was in. */
  stop(id: string, reason?: string): AutoRunPhase | undefined {
    const control = this.controls.get(id);
    if (!control) {
      const rec = this.ledger.get(id);
      if (!rec) throw new RunnerError(404, "Unknown run.");
      throw new RunnerError(409, rec.status === "running" ? "Another process drives this run; stop it there, or use the kill switch." : "This run is not working right now.");
    }
    const phase = this.ledger.get(id)?.phase;
    control.stop(reason);
    return phase;
  }

  /** Waits until every live run has finished (or the timeout passes). */
  async settle(timeoutMs: number): Promise<void> {
    const pending = [...this.controls.values()].map((c) => c.done.catch(() => undefined));
    if (pending.length === 0) return;
    await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, timeoutMs))]);
  }

  /** `hub: true` when the hub itself is going down, so no job is parked as if Luka had stopped it. */
  stopAll(reason?: string, o: { hub?: boolean } = {}): string[] {
    const ids = this.liveIds();
    for (const id of ids) this.controls.get(id)?.stop(reason, o);
    return ids;
  }

  /**
   * Steers a run with Luka's message (ADR 0027 decision 3). A working run is interrupted
   * and resumed in the same agy conversation; a held, stopped or failed run that still has
   * its worktree and conversation starts again from the agent step. Publishing runs refuse.
   */
  steer(id: string, message: string): { mode: "live" | "resumed"; done?: Promise<AutoRunRecord> } {
    const text = message.trim();
    if (!text) throw new RunnerError(400, "The steer needs a message.");
    const rec = this.ledger.get(id);
    if (!rec) throw new RunnerError(404, "Unknown run.");
    const control = this.controls.get(id);
    if (control) {
      if (control.publishing || rec.phase === "publishing" || rec.phase === "waiting-ci" || rec.phase === "merging") {
        throw new RunnerError(409, "It is already publishing. Stop it, or wait for the merge and revert.");
      }
      if (control.stopRequested) throw new RunnerError(409, "This run is stopping.");
      control.requestSteer(text);
      return { mode: "live" };
    }
    if (!RESUMABLE.includes(rec.status) || !canResumeEnd(rec)) {
      throw new RunnerError(409, rec.status === "running" ? "Another process drives this run; steer it there." : "This job is finished, so it can't pick up where it left off.");
    }
    if (!AUTO_RUN_SLOTS.includes(rec.slot)) throw new RunnerError(409, `${laneLabel(rec.slot)} is retired. Discard this run and start a new one.`);
    if (!rec.conversationId) throw new RunnerError(409, "This run never reached the agent, so there is no conversation to resume. Start a new run instead.");
    if (this.killSwitchOn) throw new RunnerError(409, "The kill switch is on.");
    let finding = rec.finding;
    if (finding) {
      const again = this.opts.findings.reclaim(finding.id, id, rec.slot, this.now());
      if (!again) throw new RunnerError(409, `${findingLabel(finding.id)} is closed or another run has it now. Start a new run instead.`);
      finding = { ...finding, fence: again.fence };
    }
    const fresh = new RunControl();
    this.controls.set(id, fresh);
    const resumed =
      // Its folder may be cleaned up already: the same path comes back, so the agent finds its conversation.
      this.patch(id, { status: "running", phase: "building", worktree: this.paths(rec).worktree, handoff: undefined, reasons: undefined, seenAt: undefined, stranded: undefined, owner: { pid: process.pid, kind: this.opts.owner ?? "cli" }, ...(finding ? { finding } : {}) }) ?? rec;
    fresh.done = this.drive(resumed, fresh, { steer: text });
    return { mode: "resumed", done: fresh.done };
  }

  /**
   * Whether a message from Luka can wake this finished run: it has a conversation, its ending
   * left something to do, and its job still waits (no later run took it, nothing closed it).
   */
  canResume(rec: AutoRunRecord): boolean {
    if (this.controls.has(rec.id) || !RESUMABLE.includes(rec.status) || !canResumeEnd(rec)) return false;
    if (!rec.conversationId || !AUTO_RUN_SLOTS.includes(rec.slot)) return false;
    if (!rec.finding) return true;
    const f = this.opts.findings.get(rec.finding.id);
    return Boolean(f && (f.status === "needs-luka" || f.status === "queued") && (f.lastRunId === null || f.lastRunId === rec.id));
  }

  /** The folder and branch of a run whose worktree was cleaned up, again. Returns why it could not. */
  private async bringBack(id: string, p: RunPaths, control: RunControl): Promise<string | null> {
    if (fs.existsSync(p.worktree)) return null;
    const branch = this.ledger.get(id)?.branch ?? `auto/${id}`;
    await this.refreshMain();
    await this.git(["worktree", "prune"]);
    const kept = (await this.git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0;
    const add = await this.git(["worktree", "add", "--quiet", ...(kept ? [p.worktree, branch] : ["--no-track", "-b", branch, p.worktree, "origin/main"])]);
    if (add.code !== 0) return `git worktree add failed: ${add.stderr.trim()}`;
    const deps = await this.prepareDeps(p.worktree, p.runDir, control.step(false));
    control.abort = null;
    return deps.ok || deps.aborted ? null : (deps.reason ?? "Could not install the dependencies.");
  }

  // ---- A pull request that waits for Luka (ADR 0065, row 7) ----

  private readonly deciding = new Set<string>();

  /** Runs one decision on a waiting pull request; a second press meanwhile is refused. */
  private async decide(id: string, act: (rec: AutoRunRecord & { prUrl: string }) => Promise<AutoRunRecord>): Promise<AutoRunRecord> {
    const rec = this.ledger.get(id);
    if (!rec) throw new RunnerError(404, "Unknown run.");
    if (rec.status !== "ready" || !rec.prUrl || rec.dryRun || this.controls.has(id)) throw new RunnerError(409, "Nothing waits for you here any more.");
    if (this.deciding.has(id)) throw new RunnerError(409, "It is already on its way.");
    this.deciding.add(id);
    try {
      return await act({ ...rec, prUrl: rec.prUrl });
    } finally {
      this.deciding.delete(id);
    }
  }

  /**
   * Luka pressed Merge. His look stands in for the proof and the review; the required check,
   * the size limits and the protected paths hold as for every merge (`checkMergeReady`).
   */
  async mergeWaiting(id: string): Promise<AutoRunRecord> {
    return this.decide(id, async (rec) => {
      let pr = await this.readPr(rec.prUrl);
      // GitHub works out whether it can merge only when asked.
      for (let i = 0; i < 3 && pr?.state === "OPEN" && pr.mergeable === "UNKNOWN"; i += 1) {
        await this.sleep(2_000);
        pr = await this.readPr(rec.prUrl);
      }
      if (!pr) throw new RunnerError(409, "GitHub did not answer. Try again in a moment.");
      if (pr.state === "OPEN") {
        const gate = checkMergeReady(pr, { kind: "luka" });
        if (!gate.ok) throw new RunnerError(409, mergeRefusal(pr, gate.reasons));
        const merge = await this.gh(["pr", "merge", rec.prUrl, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
        if (merge.code !== 0) throw new RunnerError(409, `GitHub did not merge it: ${merge.stderr.trim().split("\n")[0].slice(0, 200)}`);
      }
      return this.settleDecided(rec, "You merged it.");
    });
  }

  /** Luka pressed Close: the pull request closes, and its job is parked like a Stop. */
  async closeWaiting(id: string): Promise<AutoRunRecord> {
    return this.decide(id, async (rec) => {
      const close = await this.gh(["pr", "close", rec.prUrl, "--delete-branch"]);
      const state = close.code === 0 ? null : await this.prState(rec.prUrl);
      if (close.code !== 0 && state?.state === "OPEN") throw new RunnerError(409, `GitHub did not close it: ${close.stderr.trim().split("\n")[0].slice(0, 200)}`);
      return this.settleDecided(rec, "You closed it.");
    });
  }

  private async settleDecided(rec: AutoRunRecord & { prUrl: string }, why: string): Promise<AutoRunRecord> {
    const state = await this.prState(rec.prUrl);
    if (state?.state !== "MERGED" && state?.state !== "CLOSED") throw new RunnerError(409, "GitHub has not caught up yet. Try again in a moment.");
    const settled = await this.settlePr(rec, { state: state.state, ...(state.mergeCommit ? { mergeCommit: state.mergeCommit } : {}) }, why);
    await this.git(["worktree", "prune"]);
    return settled;
  }

  /** Luka took the job into a normal thread ("Fix it in a thread"): that thread carries it now. */
  handOver(id: string, threadId: string): AutoRunRecord {
    const rec = this.ledger.get(id);
    if (!rec) throw new RunnerError(404, "Unknown run.");
    const end = endOf(rec);
    if (!end || this.controls.has(id) || !["protected", "too-large", "handed-over"].includes(end.kind)) throw new RunnerError(409, "This job does not need a thread.");
    return (this.patch(id, { status: rec.status, handoff: { threadId, at: this.now().toISOString() }, end: { ...end, kind: "handed-over", sentence: "You took it into a thread" } }) ?? rec) as AutoRunRecord;
  }

  /** Removes a finished run's worktree and local branch (held, stopped, failed or ready). */
  async discard(id: string): Promise<AutoRunRecord> {
    const rec = this.ledger.get(id);
    if (!rec) throw new RunnerError(404, "Unknown run.");
    if (this.controls.has(id) || rec.status === "running") throw new RunnerError(409, "Stop the run first.");
    if (rec.worktree) {
      await this.git(["worktree", "remove", "--force", rec.worktree]);
      fs.rmSync(rec.worktree, { recursive: true, force: true });
    }
    await this.git(["branch", "-D", rec.branch && rec.status !== "ready" ? rec.branch : `auto/${id}`]);
    await this.git(["worktree", "prune"]);
    const updated = this.patch(id, { worktree: undefined });
    return updated ?? rec;
  }

  /**
   * Reverts a merged run (ADR 0027 decision 6): a revert branch from main, a PR labelled
   * `auto-run`, then the same CI wait and merge gate as any auto-run.
   */
  async revert(id: string): Promise<AutoRunRecord> {
    const rec = this.ledger.get(id);
    if (!rec) throw new RunnerError(404, "Unknown run.");
    if (rec.status !== "merged" || !rec.mergeCommit) throw new RunnerError(409, "Only a merged run can be reverted.");
    if (rec.revert && rec.revert.status !== "failed") throw new RunnerError(409, rec.revert.status === "running" ? "The revert is already running." : "This run was already reverted.");
    const startedAt = this.now();
    this.patch(id, { revert: { status: "running", at: startedAt.toISOString() } });
    const control = new RunControl();
    const fail = (reasons: string[], prUrl?: string) =>
      this.patch(id, { revert: { status: prUrl ? "ready" : "failed", at: startedAt.toISOString(), reasons, ...(prUrl ? { prUrl } : {}) } }) as AutoRunRecord;
    return this.enqueuePublish(control, `revert-${id}`, async (): Promise<AutoRunRecord> => {
      const wt = path.join(this.autoRunDir, "worktrees", `revert-${id}`);
      const branch = autoRunBranchName({ type: "fix", slug: `revert-${id}`.slice(0, 40) }, laneKey(rec.slot), startedAt);
      const fetch = await this.git(["fetch", "--quiet", "origin", "main"], this.opts.repoDir, { timeoutMs: 120_000 });
      if (fetch.code !== 0) return fail([`git fetch origin main failed: ${fetch.stderr.trim() || `exit ${fetch.code}`}`]);
      const add = await this.git(["worktree", "add", "--quiet", "--no-track", "-b", branch, wt, "origin/main"]);
      if (add.code !== 0) return fail([`git worktree add failed: ${add.stderr.trim()}`]);
      try {
        const id8 = (rec.mergeCommit as string).slice(0, 7);
        const rev = await this.git(
          ["-c", `user.name=${this.opts.gitIdentity.name}`, "-c", `user.email=${this.opts.gitIdentity.email}`, "revert", "--no-edit", rec.mergeCommit as string],
          wt
        );
        if (rev.code !== 0) {
          await this.git(["revert", "--abort"], wt);
          return fail([`git revert ${id8} conflicts with later changes on main; revert it by hand.`]);
        }
        const guard = await this.diffGuardrails(wt);
        if (!guard.ok) return fail(guard.reasons);
        const push = await this.git(["push", "--quiet", "-u", "origin", branch], wt);
        if (push.code !== 0) return fail([`git push failed: ${push.stderr.trim()}`]);
        const body = `Reverts ${rec.prUrl ?? id8} (${rec.title ?? "auto-run"}), merged as ${rec.mergeCommit}. Luka pressed Revert in the hub (ADR 0027).`;
        const bodyFile = path.join(this.autoRunDir, "runs", id, "revert-body.md");
        fs.mkdirSync(path.dirname(bodyFile), { recursive: true, mode: 0o700 });
        fs.writeFileSync(bodyFile, `${body}\n`, { mode: 0o600 });
        const create = await this.gh(["pr", "create", "--base", "main", "--head", branch, "--title", `Revert: ${rec.title ?? id}`.slice(0, 100), "--body-file", bodyFile, "--label", AUTO_RUN_LABEL]);
        if (create.code !== 0) return fail([`gh pr create failed: ${create.stderr.trim()}`]);
        const prUrl = create.stdout.trim().split("\n").pop() ?? "";
        this.patch(id, { revert: { status: "running", at: startedAt.toISOString(), prUrl } });
        const pr = await this.waitForCi(prUrl);
        if (!pr) return fail(["Could not read the revert PR from GitHub."], prUrl);
        // Luka pressed Revert: his decision, so no proof or review (ADR 0032).
        const gate = checkMergeReady(pr, { kind: "revert" });
        if (!gate.ok) return fail(gate.reasons, prUrl);
        const merge = await this.gh(["pr", "merge", prUrl, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
        if (merge.code !== 0) return fail([`gh pr merge failed: ${merge.stderr.trim()}`], prUrl);
        const view = await this.gh(["pr", "view", prUrl, "--json", "state,mergeCommit", "--jq", "[.state, .mergeCommit.oid] | @tsv"]);
        const [state, mergeCommit] = view.stdout.trim().split("\t");
        if (state !== "MERGED") return fail([`GitHub reports the revert PR as ${state || "unknown"}.`], prUrl);
        if (rec.prUrl) await this.comment(rec.prUrl, `Reverted by ${prUrl} (merged as ${mergeCommit}), from the hub.`);
        return this.patch(id, { revert: { status: "merged", at: startedAt.toISOString(), prUrl, mergeCommit } }) as AutoRunRecord;
      } finally {
        await this.git(["worktree", "remove", "--force", wt]);
        await this.git(["branch", "-D", branch]);
      }
    }, () => fail(["Stopped before the revert started."]));
  }

  // ---- Crash recovery (ADR 0027) ----

  private pidAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "EPERM";
    }
  }

  /** The owner is still running auto-runs: alive, and still the CLI or a hub (not a reused pid). */
  private async ownerAlive(owner: NonNullable<AutoRunRecord["owner"]>): Promise<boolean> {
    if (!this.pidAlive(owner.pid)) return false;
    const ps = await this.sh("ps", ["-o", "command=", "-p", String(owner.pid)], { cwd: this.opts.repoDir });
    const cmd = ps.stdout.trim();
    return owner.kind === "cli" ? /autoRun[\\/]cli\.js/.test(cmd) : /server[\\/]dist[\\/]index\.js/.test(cmd);
  }

  /**
   * Marks runs that no live process drives any more, after a hub restart or crash: kills
   * a leftover agy group (only when its command line names the run's folder), settles an
   * open PR from GitHub's own state, deletes a branch that was pushed without a PR, and
   * removes worktrees no unfinished run owns. Runs owned by another live process (the CLI
   * fallback) are left alone.
   */
  async recoverOrphans(): Promise<AutoRunRecord[]> {
    const recovered: AutoRunRecord[] = [];
    for (const rec of this.ledger.runs()) {
      const revertStuck = rec.revert?.status === "running";
      if (rec.status !== "running" && !revertStuck) continue;
      if (this.controls.has(rec.id)) continue;
      if (rec.owner && rec.owner.pid !== process.pid && (await this.ownerAlive(rec.owner))) continue;

      if (revertStuck && rec.status !== "running") {
        const revert = rec.revert!;
        const state = revert.prUrl ? await this.prState(revert.prUrl) : null;
        const next = state?.state === "MERGED"
          ? { ...revert, status: "merged" as const, ...(state.mergeCommit ? { mergeCommit: state.mergeCommit } : {}) }
          : { ...revert, status: revert.prUrl ? ("ready" as const) : ("failed" as const), reasons: ["The hub restarted during the revert."] };
        recovered.push(this.patch(rec.id, { revert: next }) as AutoRunRecord);
        continue;
      }

      const p = this.paths(rec);
      if (rec.agentPid && this.pidAlive(rec.agentPid)) {
        const ps = await this.sh("ps", ["-o", "command=", "-p", String(rec.agentPid)], { cwd: this.opts.repoDir });
        if (await this.isOrphanAgentProcess(rec, p.runDir, ps.stdout)) {
          try {
            process.kill(-rec.agentPid, "SIGKILL");
          } catch {
            // Gone meanwhile.
          }
        }
      }
      await killStrays(rec.worktree ? [rec.worktree, p.runDir] : [p.runDir]);
      const where = rec.phase ? ` while it was ${phaseWords(rec.phase)}` : "";
      let patch: Partial<AutoRunRecord>;
      let cause: EndCause;
      if (rec.prUrl) {
        const state = await this.prState(rec.prUrl);
        if (state?.state === "MERGED") {
          patch = { status: "merged", ...(state.mergeCommit ? { mergeCommit: state.mergeCommit } : {}), reasons: [`The hub restarted${where}; GitHub had already merged it.`] };
          cause = { cause: "merged", line: rec.line ?? rec.title };
        } else if (state?.state === "CLOSED") {
          patch = { status: "held", reasons: [`The hub restarted${where}; the PR was closed.`] };
          cause = { cause: "closed" };
        } else {
          patch = { status: "ready", reasons: [`The hub restarted${where}; nothing was merged and the PR stays open for you.`] };
          cause = { cause: "pr-open", why: "restart" };
        }
      } else if (rec.branch && !rec.dryRun) {
        await this.git(["push", "--quiet", "origin", "--delete", rec.branch], this.opts.repoDir);
        patch = { status: "stopped", reasons: [`The hub restarted${where}; the pushed branch was deleted and nothing was merged.`] };
        cause = { cause: "restart" };
      } else {
        patch = { status: "stopped", reasons: [`The hub restarted${where}; nothing was pushed.`] };
        cause = { cause: "restart" };
      }
      const done = this.patch(rec.id, { ...patch, end: this.endFor(rec.id, cause) }) as AutoRunRecord;
      if (done.status === "merged" && done.worktree) {
        await this.git(["worktree", "remove", "--force", done.worktree]);
        this.patch(rec.id, { worktree: undefined });
      }
      recovered.push(this.ledger.get(rec.id) as AutoRunRecord);
    }
    recovered.push(...(await this.settleReadyRuns()));
    await this.sweepProofTrees();
    await this.sweepEmptyNoChangeWorktrees();
    await this.sweepExpiredWorktrees();
    await this.sweepWorktrees();
    return recovered;
  }

  /** Removes unfinished worktrees older than 7 days while keeping their local branch and commits (ADR 0065 decision 8). */
  async sweepExpiredWorktrees(maxAgeMs = WORKTREE_RETENTION_DAYS * 86_400_000): Promise<string[]> {
    const cutoff = this.now().getTime() - maxAgeMs;
    const removed: string[] = [];
    for (const rec of this.ledger.runs()) {
      if (rec.status === "running" || this.controls.has(rec.id) || !rec.worktree) continue;
      const endedAt = Date.parse(rec.finishedAt ?? rec.startedAt);
      if (!Number.isFinite(endedAt) || endedAt > cutoff) continue;
      await this.git(["worktree", "remove", "--force", rec.worktree]);
      fs.rmSync(rec.worktree, { recursive: true, force: true });
      this.patch(rec.id, { worktree: undefined });
      removed.push(rec.id);
    }
    if (removed.length) await this.git(["worktree", "prune"]);
    return removed;
  }

  /** Removes proof checkouts (ADR 0032) a crash left behind; live runs keep theirs. */
  async sweepProofTrees(): Promise<string[]> {
    const dir = path.join(this.autoRunDir, "proof-trees");
    let ids: string[] = [];
    try {
      ids = fs.readdirSync(dir);
    } catch {
      return [];
    }
    const removed: string[] = [];
    for (const id of ids) {
      if (this.controls.has(id)) continue;
      for (const side of ["base", "head"]) await this.git(["worktree", "remove", "--force", path.join(dir, id, side)]);
      fs.rmSync(path.join(dir, id), { recursive: true, force: true });
      removed.push(id);
    }
    if (removed.length) await this.git(["worktree", "prune"]);
    return removed;
  }

  /**
   * Settles runs left "ready" for Luka once GitHub has decided their PR: merged becomes
   * merged (so Revert works), closed becomes stopped. Either way the worktree and local
   * branch go, so the supervisor stops listing them as waiting. Runs at hub start and
   * before each batch.
   */
  async settleReadyRuns(): Promise<AutoRunRecord[]> {
    const settled: AutoRunRecord[] = [];
    for (const rec of this.ledger.runs()) {
      if (rec.status !== "ready" || !rec.prUrl || rec.dryRun || this.controls.has(rec.id)) continue;
      if (this.deciding.has(rec.id)) continue;
      const state = await this.prState(rec.prUrl);
      if (state?.state !== "MERGED" && state?.state !== "CLOSED") continue;
      const why = state.state === "MERGED" ? "Merged on GitHub after the run left it for you." : "The PR was closed on GitHub; nothing was merged.";
      settled.push(await this.settlePr(rec, { ...state, state: state.state }, why));
    }
    if (settled.length) await this.git(["worktree", "prune"]);
    return settled;
  }

  /** A waiting pull request was merged or closed: the run ends that way and its folder and branch go. */
  private async settlePr(rec: AutoRunRecord, state: { state: "MERGED" | "CLOSED"; mergeCommit?: string }, why: string): Promise<AutoRunRecord> {
    this.patch(
      rec.id,
      state.state === "MERGED"
        ? { status: "merged", ...(state.mergeCommit ? { mergeCommit: state.mergeCommit } : {}), reasons: [why], end: this.endFor(rec.id, { cause: "merged", line: rec.line ?? rec.title }) }
        : { status: "stopped", reasons: [why], end: this.endFor(rec.id, { cause: "closed" }) }
    );
    if (rec.worktree) {
      await this.git(["worktree", "remove", "--force", rec.worktree]);
      fs.rmSync(rec.worktree, { recursive: true, force: true });
    }
    for (const branch of new Set([rec.branch, `auto/${rec.id}`])) if (branch) await this.git(["branch", "-D", branch]);
    return this.patch(rec.id, { worktree: undefined }) as AutoRunRecord;
  }

  private async isOrphanAgentProcess(rec: AutoRunRecord, runDir: string, psCmd: string): Promise<boolean> {
    if (psCmd.includes(runDir)) return true;
    if (laneEngine(rec.slot).agent !== "codex" || !/\bcodex\b.*\bapp-server\b/.test(psCmd)) return false;
    if (!rec.worktree) return true;
    const lsof = fs.existsSync("/usr/sbin/lsof") ? "/usr/sbin/lsof" : "lsof";
    const cwdRes = await this.sh(lsof, ["-w", "-a", "-d", "cwd", "-p", String(rec.agentPid), "-Fpn"], { cwd: this.opts.repoDir });
    const cwd = rec.agentPid ? parseLsofCwds(cwdRes.stdout).get(rec.agentPid) : undefined;
    if (!cwd) return false;
    const inside = (root: string) => cwd === root || cwd.startsWith(`${root}${path.sep}`);
    return inside(rec.worktree) || inside(runDir);
  }

  private async prState(prUrl: string): Promise<{ state: string; mergeCommit?: string } | null> {
    const view = await this.gh(["pr", "view", prUrl, "--json", "state,mergeCommit", "--jq", "[.state, .mergeCommit.oid] | @tsv"]);
    if (view.code !== 0) return null;
    const [state, mergeCommit] = view.stdout.trim().split("\t");
    return state ? { state, ...(mergeCommit ? { mergeCommit } : {}) } : null;
  }

  /** Removes auto-run worktrees that no unfinished run owns, then prunes git's list. */
  async sweepWorktrees(): Promise<string[]> {
    const dir = path.join(this.autoRunDir, "worktrees");
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return [];
    }
    const owned = new Set(
      this.ledger
        .runs()
        .filter((r) => r.worktree && r.status !== "merged")
        .map((r) => path.resolve(r.worktree as string))
    );
    for (const id of this.liveIds()) owned.add(path.resolve(dir, id));
    const removed: string[] = [];
    for (const name of entries) {
      const full = path.resolve(dir, name);
      if (owned.has(full)) continue;
      if (name.startsWith("revert-") && this.ledger.runs().some((r) => r.revert?.status === "running" && `revert-${r.id}` === name)) continue;
      await this.git(["worktree", "remove", "--force", full]);
      fs.rmSync(full, { recursive: true, force: true });
      removed.push(full);
    }
    await this.git(["worktree", "prune"]);
    return removed;
  }
}

/** The ending for a run whose repairs ran out (ADR 0065): what kind of problem was left decides it. */
export function unrepaired(request: RepairRequest, hasPr: boolean): EndCause {
  const text = request.reasons.join(" ");
  if (request.kind === "guardrails") {
    // "Touches <path> (<why>)." names a protected path; anything else there is the size policy.
    const paths = request.reasons.map((r) => /^Touches (\S+) \(/.exec(r)?.[1]).filter((p): p is string => Boolean(p) && Boolean(protectedReason(p as string)));
    if (paths.length) return { cause: "protected", paths, detail: text };
    if (request.reasons.some((r) => /\(limit \d+\)/.test(r))) return { cause: "too-large", detail: text };
  }
  if (hasPr) return { cause: "pr-open", why: request.kind === "review" ? "review-blocked" : request.kind === "ci" ? "ci" : "repairs", text };
  const how: BrokeHow = request.kind === "conflict" ? "conflict" : request.kind === "proof" ? "proof" : request.kind === "result" ? "result" : "checks";
  return { cause: "broke", how, text };
}

function coverageGap(c: { missing: string[]; why: string }): string {
  return c.missing.length ? `its test does not check: ${c.missing.slice(0, 3).join("; ")}` : c.why.replace(/\.$/, "");
}

export function satisfiedReason(proof: AutoRunProof | undefined): string {
  return `Already satisfied: ${proof?.reason ?? "main passes the proof now."} Nothing was merged and the run gets no credit.`;
}

export function phaseWords(phase: AutoRunPhase): string {
  switch (phase) {
    case "preparing":
      return "getting ready";
    case "building":
      return "building";
    case "checking":
      return "running the checks";
    case "publishing":
      return "publishing";
    case "waiting-ci":
      return "waiting for CI";
    case "reviewing":
      return "in the pre-merge review";
    case "merging":
      return "merging";
  }
}
