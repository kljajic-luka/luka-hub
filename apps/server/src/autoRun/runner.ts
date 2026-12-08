import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildAntigravityChildEnv, type AgentEvent, type GitIdentity } from "@luka-ai-hub/core";
import { createAgyTurn, readLogTail, type AgentTurn, type AgentTurnResult } from "./agentTurn.js";
import {
  AUTO_RUN_EFFORT,
  AUTO_RUN_LABEL,
  AUTO_RUN_MODEL,
  REQUIRED_CHECK,
  autoRunBranchName,
  checkDiffGuardrails,
  checkMergeReady,
  isQuotaPushback,
  parseNumstat,
  parseRunResult,
  requiredCheckState,
  type AutoRunResult,
  type PullRequestSnapshot
} from "./guardrails.js";
import { AutoRunLedger, localDay, type AutoRunPhase, type AutoRunRecord } from "./ledger.js";
import {
  buildSteerFallbackContext,
  buildSteerPrompt,
  fillAutoRunPrompt,
  formatPrContext,
  laneForSlot,
  readClaim,
  readPromptTemplate,
  type PrSummary
} from "./prompt.js";

/**
 * Runs autonomous improvement runs (ADR 0026): one agy run per Google account, all in
 * parallel, each in its own worktree. The agent edits and commits only (push and `gh` are
 * blocked by the agent guards). This runner does the GitHub side one run at a time:
 * guardrails, local checks, rebase, push, PR, wait for CI, squash-merge, receipt.
 *
 * Since ADR 0027 the runner lives in the hub server (the CLI is a fallback). It records
 * each run's phase in the ledger, streams agy's stream-json live, and holds a control per
 * run so Luka can stop or steer it. Stop interrupts the agent, the local checks, the
 * publish queue and the CI wait; it never interrupts `git push`, `gh pr create` or
 * `gh pr merge`, and is checked between them, so nothing is ever half-merged.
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
}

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
}

const CHECK_SCRIPTS = ["typecheck", "lint", "test", "build"] as const;
const MUTATING_TOOL = /write|replace|edit|create|delete|remove|move|rename|patch|run_command|commit/i;

export interface StartBatchOptions {
  dryRun?: boolean;
  noMerge?: boolean;
}

export interface BatchStart {
  batchId: string;
  runs: AutoRunRecord[];
  /** Why requested accounts were not started (not signed in, paused, cap). */
  skipped: string[];
  done: Promise<AutoRunRecord[]>;
}

/** Stop or Steer for one live run. */
class RunControl {
  /** The step that Stop or Steer may interrupt right now. */
  abort: AbortController | null = null;
  stopRequested = false;
  stopReason = "Stopped by Luka";
  steer: string | null = null;
  readonly stopSignal: Promise<void>;
  private resolveStop!: () => void;
  done: Promise<AutoRunRecord> = Promise.resolve(undefined as unknown as AutoRunRecord);

  constructor() {
    this.stopSignal = new Promise<void>((resolve) => {
      this.resolveStop = resolve;
    });
  }

  stop(reason?: string) {
    this.stopRequested = true;
    if (reason) this.stopReason = reason;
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

/** Paths of one run, derived from its id and start day. */
interface RunPaths {
  runDir: string;
  claimsDir: string;
  claimFile: string;
  resultFile: string;
  promptFile: string;
  logFile: string;
  worktree: string;
}

export class RunnerError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string
  ) {
    super(message);
  }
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
  /**
   * Worktree add/remove and branch deletes in the main checkout run one at a time: parallel
   * runs would otherwise collide on `.git/config.lock` and fail (seen with three accounts).
   */
  private repoLock: Promise<unknown> = Promise.resolve();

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

  /** Signed-in slots and their emails from `.hub/agy-accounts.json` (ADR 0013). */
  accounts(): { slot: number; email: string | null; signedIn: boolean }[] {
    let emails: Record<string, string> = {};
    try {
      emails = (JSON.parse(fs.readFileSync(path.join(this.opts.stateDir, "agy-accounts.json"), "utf8")) as { emails?: Record<string, string> }).emails ?? {};
    } catch {
      emails = {};
    }
    return [1, 2, 3].map((slot) => {
      const email = emails[String(slot)] || null;
      return { slot, email, signedIn: Boolean(email) && fs.existsSync(this.accountHome(slot)) };
    });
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
    if (rec) this.opts.hooks?.onChange?.(rec);
    return rec;
  }

  private setPhase(id: string, phase: AutoRunPhase) {
    this.patch(id, { phase });
  }

  private paths(rec: Pick<AutoRunRecord, "id" | "slot" | "startedAt" | "worktree">): RunPaths {
    const runDir = path.join(this.autoRunDir, "runs", rec.id);
    const claimsDir = path.join(this.autoRunDir, "claims", localDay(new Date(rec.startedAt)));
    return {
      runDir,
      claimsDir,
      claimFile: path.join(claimsDir, `a${rec.slot}.txt`),
      resultFile: path.join(runDir, "result.json"),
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

  /** Fails loudly when Hydrogen High is not on this account, instead of using another model. */
  async modelAvailable(slot: number, signal?: AbortSignal): Promise<boolean> {
    const env = buildAntigravityChildEnv(process.env, { home: this.accountHome(slot) });
    const res = await this.sh(this.opts.agyBin, ["models"], { cwd: this.opts.repoDir, env, timeoutMs: 90_000, ...(signal ? { signal } : {}) });
    return res.code === 0 && new RegExp(`\\b${AUTO_RUN_MODEL}-${AUTO_RUN_EFFORT}\\b`).test(res.stdout);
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
   * settles when every run has finished. Throws when a preflight check fails.
   */
  async startBatch(slots: number[], cap: number, o: StartBatchOptions = {}): Promise<BatchStart> {
    const dryRun = o.dryRun ?? this.opts.dryRun ?? false;
    const noMerge = o.noMerge ?? this.opts.noMerge ?? false;
    const problems = await this.preflight(dryRun);
    if (problems.length) throw new RunnerError(409, problems.join("\n"));
    const accounts = this.accounts();
    const skipped: string[] = [];
    const eligible: number[] = [];
    for (const slot of slots) {
      if (!accounts.find((a) => a.slot === slot)?.signedIn) {
        skipped.push(`A${slot} is not signed in.`);
        continue;
      }
      const paused = this.ledger.pausedUntil(slot);
      if (paused) {
        skipped.push(`A${slot} is paused until ${paused.toISOString()}.`);
        continue;
      }
      if (this.ledger.runs().some((r) => r.slot === slot && r.status === "running")) {
        skipped.push(`A${slot} is already working.`);
        continue;
      }
      eligible.push(slot);
    }
    const room = dryRun ? eligible.length : this.ledger.remainingToday(cap);
    const picked = eligible.slice(0, room);
    for (const slot of eligible.slice(room)) skipped.push(`A${slot}: today's cap of ${cap} is used up.`);
    for (const why of skipped) this.log(why);
    const batchId = `b-${crypto.randomBytes(3).toString("hex")}`;
    if (picked.length === 0) return { batchId, runs: [], skipped, done: Promise.resolve([]) };

    const created = picked.map((slot) => this.createRun(slot, batchId, { dryRun, noMerge }));
    // Shared setup, once per batch, while each run starts preparing.
    const context = (async () => {
      if (!dryRun) {
        await this.gh(["label", "create", AUTO_RUN_LABEL, "--color", "6E56CF", "--description", "Autonomous improvement run (ADR 0026)", "--force"]);
      }
      await this.git(["fetch", "--quiet", "origin", "main"], this.opts.repoDir, { timeoutMs: 120_000 });
      return dryRun ? "" : await this.prContext();
    })();
    const done = Promise.all(created.map(({ rec, control }) => (control.done = this.drive(rec, control, { context })))).then((runs) => {
      this.opts.hooks?.onBatchDone?.(batchId, runs);
      return runs;
    });
    return { batchId, runs: created.map((c) => this.ledger.get(c.rec.id) ?? c.rec), skipped, done };
  }

  /** Starts one run per slot, in parallel, within today's cap, and waits for all of them. */
  async runAll(slots: number[], cap: number, o: StartBatchOptions = {}): Promise<AutoRunRecord[]> {
    return (await this.startBatch(slots, cap, o)).done;
  }

  /** One run for one slot, start to finish (tests, and the CLI's single-account path). */
  async runOne(slot: number, context: string, o: StartBatchOptions = {}): Promise<AutoRunRecord> {
    const { rec, control } = this.createRun(slot, `b-${crypto.randomBytes(3).toString("hex")}`, {
      dryRun: o.dryRun ?? this.opts.dryRun ?? false,
      noMerge: o.noMerge ?? this.opts.noMerge ?? false
    });
    control.done = this.drive(rec, control, { context: Promise.resolve(context) });
    return control.done;
  }

  private createRun(slot: number, batchId: string, o: { dryRun: boolean; noMerge: boolean }) {
    const startedAt = this.now();
    const id = `a${slot}-${localDay(startedAt).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex")}`;
    const lane = laneForSlot(slot);
    const rec0 = this.ledger.start({
      id,
      slot,
      lane: lane.id,
      phase: "preparing",
      batchId,
      owner: { pid: process.pid, kind: this.opts.owner ?? "cli" },
      ...(o.dryRun ? { dryRun: true } : {}),
      ...(o.noMerge ? { noMerge: true } : {})
    });
    const p = this.paths(rec0);
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(p.claimsDir, { recursive: true, mode: 0o700 });
    const withPaths = this.ledger.update(id, { worktree: p.worktree, log: p.logFile }) ?? rec0;
    const extra = this.opts.hooks?.onCreate?.(withPaths) ?? {};
    const rec = this.patch(id, { ...extra }) ?? withPaths;
    const control = new RunControl();
    this.controls.set(id, control);
    return { rec, control };
  }

  private finish(id: string, patch: Partial<AutoRunRecord>): AutoRunRecord {
    const rec = this.patch(id, patch) ?? (this.ledger.get(id) as AutoRunRecord);
    this.log(`A${rec.slot} ${id}: ${rec.status}${rec.reasons?.length ? ` (${rec.reasons.join(" ")})` : ""}${rec.prUrl ? ` ${rec.prUrl}` : ""}`);
    return rec;
  }

  /** Drives a run from preparing (or a steer) to a final status. */
  private async drive(
    rec: AutoRunRecord,
    control: RunControl,
    start: { context: Promise<string> } | { steer: string }
  ): Promise<AutoRunRecord> {
    const { id, slot } = rec;
    const p = this.paths(rec);
    const lane = laneForSlot(slot);
    const stopped = (where: string) =>
      this.finish(id, { status: "stopped", reasons: [`${control.stopReason} ${where}.`] });
    let result: AutoRunRecord | undefined;
    try {
      let turn: { prompt: string; conversationId?: string; steer?: string; fallback?: string };
      if ("context" in start) {
        this.setPhase(id, "preparing");
        const modelOk = await this.modelAvailable(slot, control.step(false));
        if (control.stopRequested) return (result = stopped("before the agent started"));
        if (!modelOk) {
          return (result = this.finish(id, { status: "failed", reasons: [`${AUTO_RUN_MODEL}-${AUTO_RUN_EFFORT} is not in agy models for A${slot}.`] }));
        }
        const context = await start.context;
        const wt = await this.git(["worktree", "add", "--quiet", "--no-track", "-b", `auto/${id}`, p.worktree, "origin/main"]);
        if (wt.code !== 0) return (result = this.finish(id, { status: "failed", worktree: undefined, reasons: [`git worktree add failed: ${wt.stderr.trim()}`] }));
        if (control.stopRequested) return (result = stopped("before the agent started"));
        let prompt = fillAutoRunPrompt(readPromptTemplate(this.opts.repoDir), {
          account: `A${slot}`,
          lane,
          context,
          claimsDir: p.claimsDir,
          claimFile: p.claimFile,
          resultFile: p.resultFile
        });
        if (control.steer) {
          prompt += `\n\n## Luka added before you started\n\n${control.steer}\n`;
          control.steer = null;
        }
        fs.writeFileSync(p.promptFile, prompt, { mode: 0o600 });
        this.log(`A${slot} ${id}: started (${lane.name}, ${AUTO_RUN_MODEL} ${AUTO_RUN_EFFORT}).`);
        turn = { prompt };
      } else {
        turn = this.steerTurn(rec, p, start.steer);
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

        let raw: unknown;
        try {
          raw = JSON.parse(fs.readFileSync(p.resultFile, "utf8"));
        } catch {
          raw = undefined;
        }
        if (raw === undefined) {
          const output = `${agent.errors.join("\n")}\n${readLogTail(p.logFile)}`;
          if (isQuotaPushback(output)) {
            const until = this.ledger.pause(slot);
            return (result = this.finish(id, { status: "failed", reasons: [`Google pushed back (quota or rate limit). A${slot} paused until ${until.toISOString()}.`] }));
          }
          const why = agent.timedOut
            ? "The agent timed out."
            : agent.errors.length
              ? `The agent stopped without a result file: ${agent.errors[agent.errors.length - 1].slice(0, 300)}`
              : "The agent finished without a result file.";
          return (result = this.finish(id, { status: "failed", reasons: [why] }));
        }
        const parsed = parseRunResult(raw);
        if (!parsed.result) return (result = this.finish(id, { status: "held", reasons: [`Bad result file: ${parsed.error}`] }));
        const res = parsed.result;
        if (res.slug === "no-change") {
          return (result = this.finish(id, { status: "held", title: res.title, notice: res.notice, reasons: ["The agent found nothing to change."] }));
        }
        this.patch(id, { title: res.title, notice: res.notice });

        this.setPhase(id, "checking");
        const guard = await this.diffGuardrails(p.worktree);
        if (!guard.ok) return (result = this.finish(id, { status: "held", reasons: guard.reasons }));
        const checks = await this.localChecks(p.worktree, p.runDir, control.step());
        control.abort = null;
        if (checks.aborted) {
          if (control.steer !== null) {
            turn = this.steerTurn(this.ledger.get(id) ?? rec, p, control.steer);
            control.steer = null;
            continue;
          }
          return (result = stopped("during the local checks; nothing was pushed"));
        }
        if (!checks.ok) return (result = this.finish(id, { status: "held", reasons: checks.reasons }));

        const latest = this.ledger.get(id) ?? rec;
        if (latest.dryRun) return (result = this.finish(id, { status: "held", reasons: ["Dry run: nothing pushed."] }));
        return (result = await this.enqueuePublish(control, id, () =>
          this.publish({ id, slot, laneName: lane.name, paths: p, startedAt: new Date(rec.startedAt), result: res, control, noMerge: Boolean(latest.noMerge) })
        ));
      }
    } catch (err) {
      return (result = this.finish(id, { status: "failed", reasons: [err instanceof Error ? err.message : String(err)] }));
    } finally {
      this.controls.delete(id);
      const final = result ?? this.ledger.get(id);
      if (final) this.opts.hooks?.onFinish?.(final);
    }
  }

  private steerTurn(rec: AutoRunRecord, p: RunPaths, message: string) {
    // A stale result from before the steer must never be published.
    if (fs.existsSync(p.resultFile)) fs.renameSync(p.resultFile, path.join(p.runDir, `result.before-steer-${Date.now()}.json`));
    const steers = [...(rec.steers ?? []), { at: this.now().toISOString(), message: message.slice(0, 4000) }];
    this.patch(rec.id, { steers });
    let original = "";
    try {
      original = fs.readFileSync(p.promptFile, "utf8");
    } catch {
      original = "";
    }
    return {
      prompt: buildSteerPrompt(message, { resultFile: p.resultFile, claimFile: p.claimFile }),
      steer: message,
      ...(rec.conversationId ? { conversationId: rec.conversationId } : {}),
      fallback: buildSteerFallbackContext(original)
    };
  }

  private async agentStep(
    id: string,
    p: RunPaths,
    control: RunControl,
    turn: { prompt: string; conversationId?: string; steer?: string; fallback?: string }
  ): Promise<AgentTurnResult> {
    const rec = this.ledger.get(id) as AutoRunRecord;
    const signal = control.step();
    const sink = this.opts.hooks?.onTurn?.(rec, { prompt: turn.prompt, ...(turn.steer ? { steer: turn.steer } : {}) });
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
      void this.touchedFiles(p.worktree).then((files) => {
        if (files.length) {
          const updated = this.ledger.addFilesTouched(id, files);
          if (updated) this.opts.hooks?.onChange?.(updated);
        }
      });
    };
    const res = await this.agentTurn({
      home: this.accountHome(rec.slot),
      cwd: p.worktree,
      prompt: turn.prompt,
      ...(turn.conversationId ? { conversationId: turn.conversationId } : {}),
      ...(turn.conversationId && turn.fallback ? { resumeFallbackContext: `${turn.fallback}\n\n## Luka's steer\n\n${turn.steer ?? ""}` } : {}),
      addDirs: [p.runDir, p.claimsDir],
      logFile: p.logFile,
      gitIdentity: this.opts.gitIdentity,
      model: AUTO_RUN_MODEL,
      effort: AUTO_RUN_EFFORT,
      ...(this.opts.agyMode ? { mode: this.opts.agyMode } : {}),
      timeoutMs: this.opts.agentTimeoutMs ?? 2 * 3_600_000,
      signal,
      onEvent: (ev) => {
        sink?.event(ev);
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
    if (res.conversationId) this.patch(id, { conversationId: res.conversationId });
    const interrupted = control.steer !== null ? "steer" : control.stopRequested ? "stop" : res.timedOut ? "timeout" : null;
    await sink?.end(res, this.ledger.get(id) ?? rec, interrupted);
    return res;
  }

  /** Files changed in the worktree against main: committed, uncommitted and new. */
  async touchedFiles(worktree: string): Promise<string[]> {
    const diff = await this.git(["diff", "--name-only", "origin/main"], worktree);
    const untracked = await this.git(["ls-files", "--others", "--exclude-standard"], worktree);
    if (diff.code !== 0) return [];
    return [...new Set(`${diff.stdout}\n${untracked.stdout}`.split("\n").map((l) => l.trim()).filter(Boolean))];
  }

  /**
   * Waits for its turn in the publish queue. A Stop while waiting ends the run at once
   * (nothing was pushed) without letting the next run jump the queue.
   */
  private async enqueuePublish(control: RunControl, id: string, fn: () => Promise<AutoRunRecord>): Promise<AutoRunRecord> {
    const prev = this.publishQueue;
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.publishQueue = prev.then(() => mine);
    control.publishing = true;
    try {
      this.setPhase(id, "publishing");
      const stoppedFirst = await Promise.race([prev.then(() => false, () => false), control.stopSignal.then(() => true)]);
      if (stoppedFirst || control.stopRequested) {
        return this.finish(id, { status: "stopped", reasons: [`${control.stopReason} before publishing; nothing was pushed.`] });
      }
      return await fn();
    } finally {
      release();
    }
  }

  async diffGuardrails(worktree: string) {
    const count = await this.git(["rev-list", "--count", "origin/main..HEAD"], worktree);
    const numstat = await this.git(["diff", "--numstat", "origin/main...HEAD"], worktree);
    return checkDiffGuardrails(parseNumstat(numstat.stdout), Number(count.stdout.trim()) || 0);
  }

  /** The same four checks as CI, run in the worktree before anything is pushed. */
  async localChecks(worktree: string, runDir: string, signal?: AbortSignal): Promise<{ ok: boolean; reasons: string[]; aborted?: boolean }> {
    const logFile = path.join(runDir, "checks.log");
    const opt = (timeoutMs: number): ShellOptions => ({ cwd: worktree, logFile, timeoutMs, ...(signal ? { signal } : {}) });
    if (!fs.existsSync(path.join(worktree, "node_modules"))) {
      const ci = await this.sh("npm", ["ci", "--no-audit", "--no-fund"], opt(15 * 60_000));
      if (ci.aborted || signal?.aborted) return { ok: false, reasons: [], aborted: true };
      if (ci.code !== 0) return { ok: false, reasons: ["npm ci failed (see checks.log)."] };
    }
    for (const script of CHECK_SCRIPTS) {
      const res = await this.sh("npm", ["run", script], opt(20 * 60_000));
      if (res.aborted || signal?.aborted) return { ok: false, reasons: [], aborted: true };
      if (res.code !== 0) return { ok: false, reasons: [`npm run ${script} failed (see checks.log).`] };
    }
    return { ok: true, reasons: [] };
  }

  private async publish(p: {
    id: string;
    slot: number;
    laneName: string;
    paths: RunPaths;
    startedAt: Date;
    result: AutoRunResult;
    control: RunControl;
    noMerge: boolean;
  }): Promise<AutoRunRecord> {
    const { id, result, control } = p;
    const worktree = p.paths.worktree;
    const finish = (patch: Partial<AutoRunRecord>) => this.finish(id, patch);
    const stoppedLocal = () => finish({ status: "stopped", reasons: [`${control.stopReason} before publishing; nothing was pushed.`] });

    // Other runs may have merged while this one worked: rebase, and re-check if main moved.
    const before = (await this.git(["rev-parse", "origin/main"], worktree)).stdout.trim();
    await this.git(["fetch", "--quiet", "origin", "main"], worktree, { timeoutMs: 120_000 });
    const after = (await this.git(["rev-parse", "origin/main"], worktree)).stdout.trim();
    if (after !== before) {
      const rebase = await this.git(["rebase", "--quiet", "origin/main"], worktree);
      if (rebase.code !== 0) {
        await this.git(["rebase", "--abort"], worktree);
        return finish({ status: "held", reasons: ["Conflicts with what merged meanwhile; rebase aborted."] });
      }
      const guard = await this.diffGuardrails(worktree);
      if (!guard.ok) return finish({ status: "held", reasons: guard.reasons });
      this.setPhase(id, "checking");
      const checks = await this.localChecks(worktree, p.paths.runDir, control.step(false));
      control.abort = null;
      if (checks.aborted || control.stopRequested) return stoppedLocal();
      if (!checks.ok) return finish({ status: "held", reasons: ["After rebasing on main: ", ...checks.reasons] });
      this.setPhase(id, "publishing");
    }
    if (control.stopRequested) return stoppedLocal();

    const branch = autoRunBranchName(result, p.slot, p.startedAt);
    await this.git(["branch", "-m", branch], worktree);
    // Recorded before the push, so a crash between push and PR is recoverable.
    this.patch(id, { branch });
    const push = await this.git(["push", "--quiet", "-u", "origin", branch], worktree);
    if (push.code !== 0) return finish({ status: "held", reasons: [`git push failed: ${push.stderr.trim()}`] });
    if (control.stopRequested) {
      await this.git(["push", "--quiet", "origin", "--delete", branch], worktree);
      return finish({ status: "stopped", reasons: [`${control.stopReason} right after the push; the branch was deleted again and no PR was opened.`] });
    }

    const footer = [
      "",
      "---",
      `Autonomous improvement run (ADR 0026): A${p.slot}, lane "${p.laneName}", ${AUTO_RUN_MODEL} (${AUTO_RUN_EFFORT}). The runner checked the diff guardrails and ran typecheck, lint, test and build before pushing.`
    ].join("\n");
    const bodyFile = path.join(p.paths.runDir, "pr-body.md");
    fs.writeFileSync(bodyFile, `${result.body}${footer}\n`, { mode: 0o600 });
    const create = await this.gh(["pr", "create", "--base", "main", "--head", branch, "--title", result.title, "--body-file", bodyFile, "--label", AUTO_RUN_LABEL]);
    if (create.code !== 0) return finish({ status: "held", reasons: [`gh pr create failed: ${create.stderr.trim()}`] });
    const prUrl = create.stdout.trim().split("\n").pop() ?? "";
    this.patch(id, { prUrl });

    const leftForLuka = (why: string) => finish({ status: "ready", reasons: [why] });
    if (control.stopRequested) return leftForLuka(`${control.stopReason} before merging; the PR stays open for you.`);
    if (p.noMerge) return leftForLuka("Merging is off for this run (--no-merge).");

    this.setPhase(id, "waiting-ci");
    const pr = await this.waitForCi(prUrl, control);
    if (control.stopRequested) return leftForLuka(`${control.stopReason} before merging; the PR stays open for you.`);
    if (!pr) return leftForLuka("Could not read the PR from GitHub.");
    const gate = checkMergeReady(pr);
    if (!gate.ok) {
      await this.comment(prUrl, `Auto-run left this PR for Luka:\n\n${gate.reasons.map((r) => `- ${r}`).join("\n")}`);
      return finish({ status: "ready", reasons: gate.reasons });
    }
    if (control.stopRequested) return leftForLuka(`${control.stopReason} before merging; the PR stays open for you.`);

    // From here Stop waits: the merge call is never interrupted.
    this.setPhase(id, "merging");
    const merge = await this.gh(["pr", "merge", prUrl, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
    if (merge.code !== 0) return leftForLuka(`gh pr merge failed: ${merge.stderr.trim()}`);
    const view = await this.gh(["pr", "view", prUrl, "--json", "state,mergeCommit", "--jq", "[.state, .mergeCommit.oid] | @tsv"]);
    const [state, mergeCommit] = view.stdout.trim().split("\t");
    if (state !== "MERGED") return leftForLuka(`GitHub reports the PR as ${state || "unknown"} after the merge call.`);
    await this.comment(prUrl, `**Receipt (A${p.slot}, ${p.laneName})**\n\n${result.notice}\n\nMerged into main as ${mergeCommit}. Revert with \`git revert ${mergeCommit}\` or GitHub's Revert button.`);
    await this.cleanup(worktree, branch);
    return finish({ status: "merged", mergeCommit, worktree: undefined });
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

  /** Polls until the `verify` check finishes and GitHub has computed mergeability. Stop ends the wait. */
  async waitForCi(prUrl: string, control?: RunControl): Promise<PullRequestSnapshot | null> {
    const deadline = Date.now() + (this.opts.ciTimeoutMs ?? 40 * 60_000);
    const poll = this.opts.ciPollMs ?? 30_000;
    let pr: PullRequestSnapshot | null = null;
    while (Date.now() < deadline) {
      if (control?.stopRequested) return pr;
      pr = await this.readPr(prUrl);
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

  stopAll(reason?: string): string[] {
    const ids = this.liveIds();
    for (const id of ids) this.controls.get(id)?.stop(reason);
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
    if (!["held", "stopped", "failed"].includes(rec.status)) {
      throw new RunnerError(409, rec.status === "running" ? "Another process drives this run; steer it there." : `A ${rec.status} run can't be steered.`);
    }
    if (!rec.conversationId) throw new RunnerError(409, "This run never reached the agent, so there is no conversation to resume. Start a new run instead.");
    if (!rec.worktree || !fs.existsSync(rec.worktree)) throw new RunnerError(409, "Its worktree is gone. Start a new run instead.");
    if (this.killSwitchOn) throw new RunnerError(409, "The kill switch is on.");
    const fresh = new RunControl();
    this.controls.set(id, fresh);
    const resumed =
      this.patch(id, { status: "running", phase: "building", reasons: undefined, seenAt: undefined, owner: { pid: process.pid, kind: this.opts.owner ?? "cli" } }) ?? rec;
    fresh.done = this.drive(resumed, fresh, { steer: text });
    return { mode: "resumed", done: fresh.done };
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
    return this.enqueuePublish(control, `revert-${id}`, async () => {
      const wt = path.join(this.autoRunDir, "worktrees", `revert-${id}`);
      const branch = autoRunBranchName({ type: "fix", slug: `revert-${id}`.slice(0, 40) }, rec.slot, startedAt);
      await this.git(["fetch", "--quiet", "origin", "main"], this.opts.repoDir, { timeoutMs: 120_000 });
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
        const gate = checkMergeReady(pr);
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
    });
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
        if (ps.stdout.includes(p.runDir)) {
          try {
            process.kill(-rec.agentPid, "SIGKILL");
          } catch {
            // Gone meanwhile.
          }
        }
      }
      const where = rec.phase ? ` while it was ${phaseWords(rec.phase)}` : "";
      let patch: Partial<AutoRunRecord>;
      if (rec.prUrl) {
        const state = await this.prState(rec.prUrl);
        if (state?.state === "MERGED") {
          patch = { status: "merged", ...(state.mergeCommit ? { mergeCommit: state.mergeCommit } : {}), reasons: [`The hub restarted${where}; GitHub had already merged it.`] };
        } else if (state?.state === "CLOSED") {
          patch = { status: "held", reasons: [`The hub restarted${where}; the PR was closed.`] };
        } else {
          patch = { status: "ready", reasons: [`The hub restarted${where}; nothing was merged and the PR stays open for you.`] };
        }
      } else if (rec.branch && !rec.dryRun) {
        await this.git(["push", "--quiet", "origin", "--delete", rec.branch], this.opts.repoDir);
        patch = { status: "stopped", reasons: [`The hub restarted${where}; the pushed branch was deleted and nothing was merged.`] };
      } else {
        patch = { status: "stopped", reasons: [`The hub restarted${where}; nothing was pushed.`] };
      }
      const done = this.patch(rec.id, patch) as AutoRunRecord;
      if (done.status === "merged" && done.worktree) {
        await this.git(["worktree", "remove", "--force", done.worktree]);
        this.patch(rec.id, { worktree: undefined });
      }
      recovered.push(this.ledger.get(rec.id) as AutoRunRecord);
    }
    await this.sweepWorktrees();
    return recovered;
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
    case "merging":
      return "merging";
  }
}
