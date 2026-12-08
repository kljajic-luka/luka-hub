import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { applyAgentGuards, buildAntigravityChildEnv, type GitIdentity } from "@luka-ai-hub/core";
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
import { AutoRunLedger, localDay, type AutoRunRecord } from "./ledger.js";
import { fillAutoRunPrompt, formatPrContext, laneForSlot, readPromptTemplate, type PrSummary } from "./prompt.js";

/**
 * Runs autonomous improvement runs (ADR 0026): one agy run per Google account, all in
 * parallel, each in its own worktree. The agent edits and commits only (push and `gh` are
 * blocked by the agent guards). This runner does the GitHub side one run at a time:
 * guardrails, local checks, rebase, push, PR, wait for CI, squash-merge, receipt.
 */

export interface ShellResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export interface ShellOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Appends stdout and stderr to this file as they arrive. */
  logFile?: string;
}

export type Shell = (cmd: string, args: string[], opts: ShellOptions) => Promise<ShellResult>;

const OUTPUT_CAP = 2_000_000;

export const realShell: Shell = (cmd, args, opts) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const log = opts.logFile ? fs.createWriteStream(opts.logFile, { flags: "a" }) : null;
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
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
        }, opts.timeoutMs)
      : null;
    const done = (code: number) => {
      if (timer) clearTimeout(timer);
      log?.end();
      resolve({ code, stdout, stderr, timedOut });
    };
    child.on("error", (err) => {
      stderr += String(err);
      done(127);
    });
    child.on("close", (code) => done(code ?? 1));
  });

export interface AutoRunnerOptions {
  repoDir: string;
  /** `.hub` of this hub: ledger, run folders, worktrees, account folders. */
  stateDir: string;
  agyBin: string;
  gitIdentity: GitIdentity;
  /** Default `accept-edits` (the hub's edit mode). */
  agyMode?: string;
  shell?: Shell;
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

export class AutoRunner {
  readonly ledger: AutoRunLedger;
  private readonly sh: Shell;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Pushing, CI and merging happen one run at a time, so each rebases on the last merge. */
  private publishQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: AutoRunnerOptions) {
    this.sh = opts.shell ?? realShell;
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => undefined);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.ledger = new AutoRunLedger(path.join(this.autoRunDir, "ledger.json"), this.now);
  }

  get autoRunDir(): string {
    return path.join(this.opts.stateDir, "auto-run");
  }

  get stopFile(): string {
    return path.join(this.autoRunDir, "STOP");
  }

  accountHome(slot: number): string {
    return path.join(this.opts.stateDir, "agy-accounts", String(slot));
  }

  /** Signed-in slots from `.hub/agy-accounts.json` (ADR 0013). */
  signedInSlots(): number[] {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(this.opts.stateDir, "agy-accounts.json"), "utf8")) as {
        emails?: Record<string, string>;
      };
      return [1, 2, 3].filter((n) => Boolean(data.emails?.[String(n)]) && fs.existsSync(this.accountHome(n)));
    } catch {
      return [];
    }
  }

  private git(args: string[], cwd = this.opts.repoDir, extra: Partial<ShellOptions> = {}) {
    return this.sh("git", args, { cwd, ...extra });
  }

  private gh(args: string[], cwd = this.opts.repoDir) {
    return this.sh("gh", args, { cwd });
  }

  /** Checks that must hold before any run starts. Returns the reasons it can't. */
  async preflight(): Promise<string[]> {
    const problems: string[] = [];
    if (fs.existsSync(this.stopFile)) problems.push(`Kill switch is on (${this.stopFile}). Delete it to allow runs.`);
    if (this.opts.dryRun) return problems;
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
  async modelAvailable(slot: number): Promise<boolean> {
    const env = buildAntigravityChildEnv(process.env, { home: this.accountHome(slot) });
    const res = await this.sh(this.opts.agyBin, ["models"], { cwd: this.opts.repoDir, env, timeoutMs: 90_000 });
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

  /** Starts one run per slot, in parallel, within today's cap. */
  async runAll(slots: number[], cap: number): Promise<AutoRunRecord[]> {
    const problems = await this.preflight();
    if (problems.length) throw new Error(problems.join("\n"));
    const signedIn = new Set(this.signedInSlots());
    const eligible: number[] = [];
    for (const slot of slots) {
      if (!signedIn.has(slot)) {
        this.log(`A${slot}: not signed in, skipped.`);
        continue;
      }
      const paused = this.ledger.pausedUntil(slot);
      if (paused) {
        this.log(`A${slot}: paused until ${paused.toISOString()} after a quota pushback, skipped.`);
        continue;
      }
      eligible.push(slot);
    }
    const room = this.ledger.remainingToday(cap);
    const picked = eligible.slice(0, room);
    if (picked.length < eligible.length) this.log(`Daily cap ${cap}: ${room} run(s) left today.`);
    if (picked.length === 0) return [];

    if (!this.opts.dryRun) {
      await this.gh(["label", "create", AUTO_RUN_LABEL, "--color", "6E56CF", "--description", "Autonomous improvement run (ADR 0026)", "--force"]);
    }
    await this.git(["fetch", "--quiet", "origin", "main"]);
    const context = this.opts.dryRun ? "" : await this.prContext();
    return Promise.all(picked.map((slot) => this.runOne(slot, context)));
  }

  async runOne(slot: number, context: string): Promise<AutoRunRecord> {
    const startedAt = this.now();
    const id = `a${slot}-${localDay(startedAt).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex")}`;
    const lane = laneForSlot(slot);
    const runDir = path.join(this.autoRunDir, "runs", id);
    const claimsDir = path.join(this.autoRunDir, "claims", localDay(startedAt));
    const worktree = path.join(this.autoRunDir, "worktrees", id);
    const logFile = path.join(runDir, "agy.log");
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(claimsDir, { recursive: true, mode: 0o700 });
    const run = this.ledger.start({ id, slot, lane: lane.id, worktree, log: logFile, ...(this.opts.dryRun ? { dryRun: true } : {}) });
    const finish = (patch: Partial<AutoRunRecord>) => {
      const rec = this.ledger.update(id, patch) ?? { ...run, ...patch };
      this.log(`A${slot} ${id}: ${rec.status}${rec.reasons?.length ? ` (${rec.reasons.join(" ")})` : ""}${rec.prUrl ? ` ${rec.prUrl}` : ""}`);
      return rec;
    };

    try {
      if (!(await this.modelAvailable(slot))) {
        return finish({ status: "failed", reasons: [`${AUTO_RUN_MODEL}-${AUTO_RUN_EFFORT} is not in agy models for A${slot}.`] });
      }
      const wt = await this.git(["worktree", "add", "--quiet", "-b", `auto/${id}`, worktree, "origin/main"]);
      if (wt.code !== 0) return finish({ status: "failed", reasons: [`git worktree add failed: ${wt.stderr.trim()}`] });

      const resultFile = path.join(runDir, "result.json");
      const prompt = fillAutoRunPrompt(readPromptTemplate(this.opts.repoDir), {
        account: `A${slot}`,
        lane,
        context,
        claimsDir,
        claimFile: path.join(claimsDir, `a${slot}.txt`),
        resultFile
      });
      fs.writeFileSync(path.join(runDir, "prompt.md"), prompt, { mode: 0o600 });

      this.log(`A${slot} ${id}: started (${lane.name}, ${AUTO_RUN_MODEL} ${AUTO_RUN_EFFORT}).`);
      const env = applyAgentGuards(buildAntigravityChildEnv(process.env, { home: this.accountHome(slot) }), {
        gitIdentity: this.opts.gitIdentity
      });
      const agent = await this.sh(
        this.opts.agyBin,
        [
          "--model", AUTO_RUN_MODEL,
          "--effort", AUTO_RUN_EFFORT,
          "--mode", this.opts.agyMode ?? "accept-edits",
          "--dangerously-skip-permissions",
          "--add-dir", runDir,
          "--add-dir", claimsDir,
          "--output-format", "json",
          "-p", prompt
        ],
        { cwd: worktree, env, timeoutMs: this.opts.agentTimeoutMs ?? 2 * 3_600_000, logFile }
      );

      let raw: unknown;
      try {
        raw = JSON.parse(fs.readFileSync(resultFile, "utf8"));
      } catch {
        raw = undefined;
      }
      if (raw === undefined) {
        const output = `${agent.stdout}\n${agent.stderr}`;
        if (isQuotaPushback(output)) {
          const until = this.ledger.pause(slot);
          return finish({ status: "failed", reasons: [`Google pushed back (quota or rate limit). A${slot} paused until ${until.toISOString()}.`] });
        }
        const why = agent.timedOut ? "The agent timed out." : `The agent exited ${agent.code} without a result file.`;
        return finish({ status: "failed", reasons: [why] });
      }
      const parsed = parseRunResult(raw);
      if (!parsed.result) return finish({ status: "held", reasons: [`Bad result file: ${parsed.error}`] });
      const result = parsed.result;
      if (result.slug === "no-change") return finish({ status: "held", title: result.title, notice: result.notice, reasons: ["The agent found nothing to change."] });

      const guard = await this.diffGuardrails(worktree);
      if (!guard.ok) return finish({ status: "held", title: result.title, reasons: guard.reasons });
      const checks = await this.localChecks(worktree, runDir);
      if (!checks.ok) return finish({ status: "held", title: result.title, reasons: checks.reasons });

      if (this.opts.dryRun) return finish({ status: "held", title: result.title, notice: result.notice, reasons: ["Dry run: nothing pushed."] });
      return await this.enqueuePublish(() => this.publish({ id, slot, laneName: lane.name, worktree, runDir, startedAt, result, finish }));
    } catch (err) {
      return finish({ status: "failed", reasons: [err instanceof Error ? err.message : String(err)] });
    }
  }

  private enqueuePublish<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.publishQueue.then(fn, fn);
    this.publishQueue = next.catch(() => undefined);
    return next;
  }

  async diffGuardrails(worktree: string) {
    const count = await this.git(["rev-list", "--count", "origin/main..HEAD"], worktree);
    const numstat = await this.git(["diff", "--numstat", "origin/main...HEAD"], worktree);
    return checkDiffGuardrails(parseNumstat(numstat.stdout), Number(count.stdout.trim()) || 0);
  }

  /** The same four checks as CI, run in the worktree before anything is pushed. */
  async localChecks(worktree: string, runDir: string): Promise<{ ok: boolean; reasons: string[] }> {
    const logFile = path.join(runDir, "checks.log");
    if (!fs.existsSync(path.join(worktree, "node_modules"))) {
      const ci = await this.sh("npm", ["ci", "--no-audit", "--no-fund"], { cwd: worktree, logFile, timeoutMs: 15 * 60_000 });
      if (ci.code !== 0) return { ok: false, reasons: ["npm ci failed (see checks.log)."] };
    }
    for (const script of CHECK_SCRIPTS) {
      const res = await this.sh("npm", ["run", script], { cwd: worktree, logFile, timeoutMs: 20 * 60_000 });
      if (res.code !== 0) return { ok: false, reasons: [`npm run ${script} failed (see checks.log).`] };
    }
    return { ok: true, reasons: [] };
  }

  private async publish(p: {
    id: string;
    slot: number;
    laneName: string;
    worktree: string;
    runDir: string;
    startedAt: Date;
    result: AutoRunResult;
    finish: (patch: Partial<AutoRunRecord>) => AutoRunRecord;
  }): Promise<AutoRunRecord> {
    const { worktree, result, finish } = p;
    // Other runs may have merged while this one worked: rebase, and re-check if main moved.
    const before = (await this.git(["rev-parse", "origin/main"], worktree)).stdout.trim();
    await this.git(["fetch", "--quiet", "origin", "main"], worktree);
    const after = (await this.git(["rev-parse", "origin/main"], worktree)).stdout.trim();
    if (after !== before) {
      const rebase = await this.git(["rebase", "--quiet", "origin/main"], worktree);
      if (rebase.code !== 0) {
        await this.git(["rebase", "--abort"], worktree);
        return finish({ status: "held", title: result.title, reasons: ["Conflicts with what merged meanwhile; rebase aborted."] });
      }
      const guard = await this.diffGuardrails(worktree);
      if (!guard.ok) return finish({ status: "held", title: result.title, reasons: guard.reasons });
      const checks = await this.localChecks(worktree, p.runDir);
      if (!checks.ok) return finish({ status: "held", title: result.title, reasons: ["After rebasing on main: ", ...checks.reasons] });
    }

    const branch = autoRunBranchName(result, p.slot, p.startedAt);
    await this.git(["branch", "-m", branch], worktree);
    const push = await this.git(["push", "--quiet", "-u", "origin", branch], worktree);
    if (push.code !== 0) return finish({ status: "held", branch, title: result.title, reasons: [`git push failed: ${push.stderr.trim()}`] });

    const footer = [
      "",
      "---",
      `Autonomous improvement run (ADR 0026): A${p.slot}, lane "${p.laneName}", ${AUTO_RUN_MODEL} (${AUTO_RUN_EFFORT}). The runner checked the diff guardrails and ran typecheck, lint, test and build before pushing.`
    ].join("\n");
    const bodyFile = path.join(p.runDir, "pr-body.md");
    fs.writeFileSync(bodyFile, `${result.body}${footer}\n`, { mode: 0o600 });
    const create = await this.gh(["pr", "create", "--base", "main", "--head", branch, "--title", result.title, "--body-file", bodyFile, "--label", AUTO_RUN_LABEL]);
    if (create.code !== 0) return finish({ status: "held", branch, title: result.title, reasons: [`gh pr create failed: ${create.stderr.trim()}`] });
    const prUrl = create.stdout.trim().split("\n").pop() ?? "";
    finish({ status: "running", branch, prUrl, title: result.title, notice: result.notice });

    if (this.opts.noMerge) return finish({ status: "ready", reasons: ["Merging is off for this run (--no-merge)."] });

    const pr = await this.waitForCi(prUrl);
    if (!pr) return finish({ status: "ready", reasons: ["Could not read the PR from GitHub."] });
    const gate = checkMergeReady(pr);
    if (!gate.ok) {
      await this.comment(prUrl, `Auto-run left this PR for Luka:\n\n${gate.reasons.map((r) => `- ${r}`).join("\n")}`);
      return finish({ status: "ready", reasons: gate.reasons });
    }
    const merge = await this.gh(["pr", "merge", prUrl, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
    if (merge.code !== 0) return finish({ status: "ready", reasons: [`gh pr merge failed: ${merge.stderr.trim()}`] });
    const view = await this.gh(["pr", "view", prUrl, "--json", "state,mergeCommit", "--jq", "[.state, .mergeCommit.oid] | @tsv"]);
    const [state, mergeCommit] = view.stdout.trim().split("\t");
    if (state !== "MERGED") return finish({ status: "ready", reasons: [`GitHub reports the PR as ${state || "unknown"} after the merge call.`] });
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
      const pr = JSON.parse(res.stdout) as PullRequestSnapshot & { files: { path: string; additions: number; deletions: number }[] };
      return pr;
    } catch {
      return null;
    }
  }

  /** Polls until the `verify` check finishes and GitHub has computed mergeability. */
  async waitForCi(prUrl: string): Promise<PullRequestSnapshot | null> {
    const deadline = Date.now() + (this.opts.ciTimeoutMs ?? 40 * 60_000);
    const poll = this.opts.ciPollMs ?? 30_000;
    let pr: PullRequestSnapshot | null = null;
    while (Date.now() < deadline) {
      pr = await this.readPr(prUrl);
      if (pr) {
        const state = requiredCheckState(pr, REQUIRED_CHECK);
        if ((state === "passed" || state === "failed") && pr.mergeable !== "UNKNOWN") return pr;
      }
      await this.sleep(poll);
    }
    return pr;
  }

  private async cleanup(worktree: string, branch: string) {
    await this.git(["worktree", "remove", "--force", worktree]);
    await this.git(["branch", "-D", branch]);
  }
}
