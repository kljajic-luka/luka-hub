import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Env, Hono } from "hono";
import { realShell, type Shell } from "./autoRun/runner.js";
import { nightWindow, type ClockTime } from "./clock.js";
import { pendingSince, readReceipt, readSkipped, updatePaths, writeJson, type UpdateChange, type UpdateReceipt } from "./updateReceipt.js";

export type { UpdateChange, UpdateReceipt } from "./updateReceipt.js";

/**
 * One-tap update for the hub itself (ADR 0028). Auto-runs merge improvements into main
 * while Luka is away, but the Mac app and the iPhone kept running the old build until
 * someone pulled, built and restarted by hand. The updater compares the commit this
 * server was started from with `origin/main`, lists what merged since, and on request
 * pulls (fast-forward only), installs when the lockfile changed, builds, and exits with
 * `RESTART_EXIT_CODE`. Its supervisor starts it again: the Mac app (ADR 0019) or launchd
 * (KeepAlive). Clients see a new boot id and reload.
 *
 * On the Mac mini it also does this by itself in a quiet hour, before the nightly sweeps
 * (ADR 0046). Every restart is checked by `ops/update-watchdog.mjs`, which goes back to the
 * previous commit when the new build does not answer, and leaves a receipt for the brief.
 *
 * It refuses when a restart would cut work off (live auto-runs or chat turns), when the
 * checkout is not a clean `main`, or when nothing would start the hub again.
 */

export const RESTART_EXIT_CODE = 75;

/** Changes on every start: a client that sees a new one knows the server restarted. */
export const BOOT_ID = crypto.randomBytes(6).toString("hex");

export type UpdateStatus = "idle" | "updating" | "restarting" | "failed";

export const DEFAULT_UPDATE_TIME: ClockTime = { hour: 1, minute: 30 };
/** The quiet hour closes before the 02:30 sweeps. */
export const AUTO_UPDATE_WINDOW_MS = 45 * 60_000;
/** A self-check that has not finished after this long is considered gone. */
const CHECK_STALE_MS = 15 * 60_000;

export interface HubUpdateState {
  enabled: true;
  boot: string;
  /** The commit this server runs (short). */
  running: string | null;
  /** origin/main at the last check (short). */
  latest: string | null;
  /** Commits on main since the running one. */
  behind: number;
  /** Newest first, at most 12. */
  changes: UpdateChange[];
  checkedAt: string | null;
  /** The update also changes the Mac or iPhone app, which need their own rebuild. */
  native: { mac: boolean; ios: boolean };
  supervisor: "mac-app" | "launchd" | null;
  /** Why "Update now" can't run right now, in Luka's words. */
  blockers: string[];
  canApply: boolean;
  status: UpdateStatus;
  step?: string;
  error?: string;
  /** What the last update or rollback did. */
  last?: UpdateReceipt;
}

export interface HubUpdaterOptions {
  repoDir: string;
  shell?: Shell;
  env?: NodeJS.ProcessEnv;
  /** Work a restart would cut off right now ("2 auto-runs are working"). */
  busy?: () => string[];
  /** Stops the hub cleanly and exits with the given code. */
  restart?: (code: number) => void;
  log?: (line: string) => void;
  now?: () => Date;
  /** How often to fetch main (default 15 minutes). */
  intervalMs?: number;
  /** How often to look again while work started during the build finishes (default 5 s). */
  waitMs?: number;
  /** Where `.hub/update/` lives (default `<repoDir>/.hub`). */
  stateDir?: string;
  /** The port the hub answers on; without it a restart is not checked. */
  port?: number;
  /** Update by itself from this time of day, when main moved and nothing runs. */
  autoTime?: ClockTime;
  /** Starts the detached self-check (tests replace it). */
  startCheck?: (script: string, pendingFile: string, logFile: string) => void;
}

/** Work started while the update built gets this long to finish before the restart. */
const MAX_RESTART_WAIT_MS = 10 * 60_000;

export class UpdateError extends Error {
  constructor(
    readonly status: 409 | 500,
    message: string
  ) {
    super(message);
  }
}

/**
 * The hub runs with NODE_ENV=production (its launchd job sets it), and npm then leaves out
 * devDependencies. The build needs them (`tsc`, `vite`), so the install asks for them by name.
 */
export const NPM_CI: readonly string[] = ["ci", "--include=dev", "--no-audit", "--no-fund"];

export function detectSupervisor(env: NodeJS.ProcessEnv): "mac-app" | "launchd" | null {
  const named = env.LUKA_HUB_SUPERVISOR;
  if (named === "mac-app" || named === "launchd") return named;
  // Plists written before ADR 0028 don't name it; launchd sets the job label.
  if (env.XPC_SERVICE_NAME === "com.luka.ai-hub") return "launchd";
  return null;
}

/** Starts the self-check in its own process group, so it outlives the hub's exit and launchd's cleanup. */
function startDetachedCheck(script: string, pendingFile: string, logFile: string): void {
  const log = fs.openSync(logFile, "a");
  spawn(process.execPath, [script, pendingFile], { cwd: path.dirname(pendingFile), env: process.env, stdio: ["ignore", log, log], detached: true }).unref();
  fs.closeSync(log);
}

/** The job to restart after a rollback: launchd names it in `XPC_SERVICE_NAME`. */
export function launchdLabel(env: NodeJS.ProcessEnv): string {
  const name = env.XPC_SERVICE_NAME;
  return name && name !== "0" ? name : "com.luka.ai-hub";
}

/** One switch of the checkout: forward to main, or back to the commit before an update. */
interface SwitchJob {
  kind: "update" | "rollback";
  auto: boolean;
  /** The commit a rollback goes to. */
  target?: string;
  changes: UpdateChange[];
  native: { mac: boolean; ios: boolean };
}

/** "Unclip 320 px headers (#40)" → { subject: "Unclip 320 px headers", pr: 40 } */
export function parseSubject(subject: string): { subject: string; pr?: number } {
  const m = subject.match(/^(.*?)\s*\(#(\d+)\)\s*$/);
  return m ? { subject: m[1], pr: Number(m[2]) } : { subject };
}

export class HubUpdater {
  private readonly sh: Shell;
  private readonly now: () => Date;
  readonly supervisor: "mac-app" | "launchd" | null;
  private running: string | null = null;
  private latest: string | null = null;
  private behind = 0;
  private changes: UpdateChange[] = [];
  private native = { mac: false, ios: false };
  private checkedAt: string | null = null;
  private branch: string | null = null;
  private dirty = false;
  private status: UpdateStatus = "idle";
  private step?: string;
  private error?: string;
  private timer: NodeJS.Timeout | null = null;
  private autoTimer: NodeJS.Timeout | null = null;
  /** `<night> <sha>` of the last automatic try, so a failing build is tried once a night. */
  private autoTried: string | null = null;
  private readonly env: NodeJS.ProcessEnv;
  private readonly stateDir: string;
  private refreshing: Promise<void> | null = null;
  private readonly listeners = new Set<(s: HubUpdateState) => void>();

  constructor(private readonly opts: HubUpdaterOptions) {
    this.sh = opts.shell ?? realShell;
    this.now = opts.now ?? (() => new Date());
    this.env = opts.env ?? process.env;
    this.supervisor = detectSupervisor(this.env);
    this.stateDir = opts.stateDir ?? path.join(opts.repoDir, ".hub");
  }

  /** The full commit this server was started from. */
  get runningCommit(): string | null {
    return this.running;
  }

  private git(args: string[], timeoutMs = 60_000) {
    return this.sh("git", args, { cwd: this.opts.repoDir, timeoutMs });
  }

  /** Records the running commit, then checks main now and every `intervalMs`. */
  async start(): Promise<void> {
    this.running = (await this.git(["rev-parse", "HEAD"])).stdout.trim() || null;
    await this.refresh(false);
    void this.refresh(true);
    this.timer = setInterval(() => void this.refresh(true), this.opts.intervalMs ?? 15 * 60_000);
    this.timer.unref?.();
    if (this.opts.autoTime) {
      this.autoTimer = setInterval(() => void this.autoTick(), 60_000);
      this.autoTimer.unref?.();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.autoTimer) clearInterval(this.autoTimer);
    this.timer = null;
    this.autoTimer = null;
  }

  /**
   * The quiet hour (ADR 0046): update when main moved and nothing runs. Only under launchd,
   * which can restart the hub again if the new build has to be taken back. Work in progress
   * is waited for while the window lasts.
   */
  async autoTick(): Promise<void> {
    try {
      const time = this.opts.autoTime;
      if (!time || this.supervisor !== "launchd" || this.isUpdating()) return;
      const night = nightWindow(this.now(), time, AUTO_UPDATE_WINDOW_MS);
      if (!night) return;
      await this.refresh(true);
      if (!this.latest || this.behind === 0 || readSkipped(this.stateDir) === this.latest) return;
      const key = `${night} ${this.latest}`;
      if (this.autoTried === key || this.blockers().length) return;
      this.autoTried = key;
      await this.apply({ auto: true });
    } catch (err) {
      this.opts.log?.(`[update] automatic update did not start: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  subscribe(fn: (s: HubUpdateState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const s = this.state();
    for (const fn of this.listeners) fn(s);
  }

  /** Fetches main (unless `fetch` is false) and recounts what is new since the running build. */
  refresh(fetch = true): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        if (fetch) await this.git(["fetch", "--quiet", "origin", "main"]);
        const [branch, status, latest] = await Promise.all([
          this.git(["rev-parse", "--abbrev-ref", "HEAD"]),
          this.git(["status", "--porcelain", "--untracked-files=no"]),
          this.git(["rev-parse", "origin/main"])
        ]);
        this.branch = branch.code === 0 ? branch.stdout.trim() : null;
        this.dirty = status.code === 0 && status.stdout.trim().length > 0;
        this.latest = latest.code === 0 ? latest.stdout.trim() : null;
        if (this.running && this.latest) {
          const range = `${this.running}..${this.latest}`;
          const [count, log, files] = await Promise.all([
            this.git(["rev-list", "--count", range]),
            this.git(["log", "--format=%H%x09%s", "-n", "12", range]),
            this.git(["diff", "--name-only", range, "--", "apps/mac", "apps/ios"])
          ]);
          this.behind = Number(count.stdout.trim()) || 0;
          const changed = files.stdout.split("\n");
          this.native = { mac: changed.some((f) => f.startsWith("apps/mac/")), ios: changed.some((f) => f.startsWith("apps/ios/")) };
          this.changes = log.stdout
            .split("\n")
            .map((line) => line.split("\t"))
            .filter(([sha, subject]) => sha && subject)
            .map(([sha, subject]) => ({ sha: sha.slice(0, 7), ...parseSubject(subject) }));
        }
        this.checkedAt = this.now().toISOString();
      } catch (err) {
        this.opts.log?.(`[update] check failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.refreshing = null;
        this.emit();
      }
    })();
    return this.refreshing;
  }

  blockers(): string[] {
    const out: string[] = [];
    if (!this.supervisor) out.push("This hub was started by hand, so it can't restart itself. Pull, build and restart it from the terminal.");
    if (this.branch && this.branch !== "main") out.push(`The checkout is on ${this.branch}, not main.`);
    if (this.dirty) out.push("The checkout has uncommitted changes.");
    const checking = pendingSince(this.stateDir);
    if (checking && this.now().getTime() - checking < CHECK_STALE_MS) out.push("The last update is still being checked. Try again in a minute.");
    out.push(...(this.opts.busy?.() ?? []));
    return out;
  }

  state(): HubUpdateState {
    const blockers = this.blockers();
    const last = readReceipt(this.stateDir);
    const short = (sha: string | null) => (sha ? sha.slice(0, 7) : null);
    return {
      enabled: true,
      boot: BOOT_ID,
      running: short(this.running),
      latest: short(this.latest),
      behind: this.behind,
      changes: this.changes,
      checkedAt: this.checkedAt,
      native: this.native,
      supervisor: this.supervisor,
      blockers,
      canApply: this.status !== "updating" && this.status !== "restarting" && this.behind > 0 && blockers.length === 0,
      status: this.status,
      ...(this.step ? { step: this.step } : {}),
      ...(this.error ? { error: this.error } : {}),
      ...(last ? { last } : {})
    };
  }

  isUpdating(): boolean {
    return this.status === "updating" || this.status === "restarting";
  }

  /** Starts the update and answers at once; progress shows in `state()`. */
  async apply(o: { auto?: boolean } = {}): Promise<HubUpdateState> {
    if (this.status === "updating" || this.status === "restarting") throw new UpdateError(409, "The update is already running.");
    await this.refresh(true);
    const blockers = this.blockers();
    if (blockers.length) throw new UpdateError(409, blockers[0]);
    if (this.behind === 0) throw new UpdateError(409, "The hub is already up to date.");
    this.status = "updating";
    this.error = undefined;
    this.setStep(`Pulling ${this.behind} change${this.behind === 1 ? "" : "s"} from main`);
    void this.run({ kind: "update", auto: o.auto ?? false, changes: this.changes, native: this.native });
    return this.state();
  }

  /** One tap in the brief: goes back to the commit that ran before the last update. */
  async rollback(expected?: string): Promise<HubUpdateState> {
    if (this.isUpdating()) throw new UpdateError(409, "The update is already running.");
    await this.refresh(false);
    const last = readReceipt(this.stateDir);
    if (!last || last.kind !== "update" || last.status !== "ok" || last.to !== this.running || (expected && !last.to.startsWith(expected))) {
      throw new UpdateError(409, "That update is no longer the one running.");
    }
    const blockers = this.blockers();
    if (blockers.length) throw new UpdateError(409, blockers[0]);
    // Main still holds the commit Luka just left: the quiet hour must not bring it back.
    writeJson(updatePaths(this.stateDir).skip, { sha: this.latest ?? last.to, at: this.now().toISOString(), reason: "Rolled back by hand." });
    this.status = "updating";
    this.error = undefined;
    this.setStep(`Going back to ${last.from.slice(0, 7)}`);
    void this.run({ kind: "rollback", auto: false, target: last.from, changes: last.changes, native: last.native });
    return this.state();
  }

  private setStep(step: string): void {
    this.step = step;
    this.opts.log?.(`[update] ${step}`);
    this.emit();
  }

  /** Copies the self-check out of the checkout while it is still the build that works. */
  private keepCheck(): void {
    const script = path.join(this.opts.repoDir, "ops", "update-watchdog.mjs");
    const paths = updatePaths(this.stateDir);
    fs.mkdirSync(paths.dir, { recursive: true });
    fs.rmSync(paths.watchdog, { force: true });
    if (fs.existsSync(script)) fs.copyFileSync(script, paths.watchdog);
  }

  private startCheck(job: SwitchJob, from: string, to: string, lockChanged: boolean): void {
    const paths = updatePaths(this.stateDir);
    if (!this.opts.port || !fs.existsSync(paths.watchdog)) return;
    writeJson(paths.pending, {
      kind: job.kind,
      auto: job.auto,
      from,
      to,
      changes: job.changes,
      native: job.native,
      lockChanged,
      repoDir: this.opts.repoDir,
      port: this.opts.port,
      oldBoot: BOOT_ID,
      supervisor: this.supervisor,
      label: launchdLabel(this.env),
      startedAt: this.now().toISOString()
    });
    (this.opts.startCheck ?? startDetachedCheck)(paths.watchdog, paths.pending, paths.watchdogLog);
  }

  /**
   * After a failed switch: the checkout goes back to `from` and is rebuilt, so what is on disk
   * matches what is running. Answers why it could not, if it could not. Like the self-check, it
   * leaves alone a folder someone else changed meanwhile: a reset would move their branch and
   * drop their edits.
   */
  private async putBack(from: string, to: string, lockChanged: boolean, npm: (args: string[], timeoutMs: number) => ReturnType<Shell>): Promise<string | null> {
    const [head, branch, edits] = await Promise.all([
      this.git(["rev-parse", "HEAD"]),
      this.git(["rev-parse", "--abbrev-ref", "HEAD"]),
      this.git(["status", "--porcelain", "--untracked-files=no"])
    ]);
    if (head.stdout.trim() !== to || branch.stdout.trim() !== "main" || edits.stdout.trim()) {
      return "The folder changed during the update, so it was left as it is.";
    }
    if ((await this.git(["reset", "--hard", "--quiet", from])).code !== 0) return "The folder could not be reset.";
    if (lockChanged) await npm([...NPM_CI], 15 * 60_000);
    return (await npm(["run", "build"], 15 * 60_000)).code === 0 ? null : "Rebuilding the old version failed too.";
  }

  private async run(job: SwitchJob): Promise<void> {
    const repo = this.opts.repoDir;
    const logFile = path.join(this.stateDir, "update.log");
    const npm = (args: string[], timeoutMs: number) => this.sh("npm", args, { cwd: repo, logFile, timeoutMs });
    const lockDiffers = async (since: string) => (await this.git(["diff", "--quiet", since, "HEAD", "--", "package-lock.json"])).code !== 0;
    let before = "";
    let from = "";
    let to = job.target ?? this.latest ?? "";
    let switched = false;
    let lockChanged = false;
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(logFile, `${job.kind === "update" ? "Update" : "Rollback"} started ${this.now().toISOString()} from ${this.running}\n`);
      before = (await this.git(["rev-parse", "HEAD"])).stdout.trim();
      // What a failed build or self-check goes back to: the commit this server is running, which
      // works. Not `before`: someone else may have pulled the folder already. A server started
      // while the folder was on a side branch falls back to it, so main stays on main.
      const runsMain = this.running && (await this.git(["merge-base", "--is-ancestor", this.running, "origin/main"])).code === 0;
      from = runsMain ? this.running! : before;
      this.keepCheck();
      if (job.kind === "update") {
        const pull = await this.sh("git", ["pull", "--ff-only", "--quiet", "origin", "main"], { cwd: repo, logFile, timeoutMs: 120_000 });
        if (pull.code !== 0) throw new Error(`git pull failed: ${pull.stderr.trim().split("\n").pop() ?? ""}`);
      } else {
        const reset = await this.git(["reset", "--hard", "--quiet", job.target!]);
        if (reset.code !== 0) throw new Error(`git reset failed: ${reset.stderr.trim().split("\n").pop() ?? ""}`);
      }
      switched = true;
      to = (await this.git(["rev-parse", "HEAD"])).stdout.trim();
      lockChanged = await lockDiffers(from);
      if (lockChanged || !fs.existsSync(path.join(repo, "node_modules", ".package-lock.json"))) {
        this.setStep("Installing dependencies");
        const ci = await npm([...NPM_CI], 15 * 60_000);
        if (ci.code !== 0) throw new Error("npm ci failed (see .hub/update.log).");
      }
      this.setStep("Building");
      const build = await npm(["run", "build"], 15 * 60_000);
      if (build.code !== 0) throw new Error("npm run build failed (see .hub/update.log).");
      // A chat or an auto-run started during the build gets to finish first (up to 10 min).
      const waitUntil = Date.now() + MAX_RESTART_WAIT_MS;
      for (let busy = this.opts.busy?.() ?? []; busy.length && Date.now() < waitUntil; busy = this.opts.busy?.() ?? []) {
        this.setStep(`Built. Restarting when this finishes: ${busy[0].replace(/\.$/, "")}`);
        await new Promise((r) => setTimeout(r, this.opts.waitMs ?? 5_000));
      }
      const remainingBusy = this.opts.busy?.() ?? [];
      if (remainingBusy.length > 0) {
        throw new Error(`Timed out waiting for active work to finish (${remainingBusy[0]}). Restart was skipped.`);
      }
      this.startCheck(job, from, to, lockChanged);
      this.status = "restarting";
      this.setStep("Restarting");
      // Answer the last state polls first, then stop cleanly and let the supervisor start us.
      setTimeout(() => this.opts.restart?.(RESTART_EXIT_CODE), 400).unref?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const problem = switched ? await this.putBack(from, to, lockChanged, npm) : null;
      const kept = this.running?.slice(0, 7) ?? "the current build";
      this.status = "failed";
      this.error = problem
        ? `${message} ${problem} The hub still runs ${kept}: run npm run build on main before restarting it.`
        : `${message} Nothing changed: the hub keeps running ${kept}.`;
      if (problem) this.opts.log?.(`[update] ${this.error}`);
      this.step = undefined;
      writeJson(updatePaths(this.stateDir).receipt, {
        kind: job.kind,
        status: "failed",
        auto: job.auto,
        from: from || before,
        to,
        at: this.now().toISOString(),
        changes: job.changes,
        native: job.native,
        reason: problem ? `${message} ${problem}` : message
      } satisfies UpdateReceipt);
      this.emit();
    }
  }
}

/** `/api/hub/update`: behind the hub's `/api/*` auth like every other action. */
export function registerUpdateRoutes<E extends Env>(app: Hono<E>, updater: HubUpdater | undefined): void {
  app.get("/api/hub/update", (c) => c.json(updater ? updater.state() : { enabled: false }));

  app.post("/api/hub/update/check", async (c) => {
    if (!updater) return c.json({ error: "Updates are off on this hub." }, 404);
    await updater.refresh(true);
    return c.json(updater.state());
  });

  app.post("/api/hub/update", async (c) => {
    if (!updater) return c.json({ error: "Updates are off on this hub." }, 404);
    try {
      return c.json(await updater.apply(), 202);
    } catch (err) {
      if (err instanceof UpdateError) return c.json({ error: err.message, state: updater.state() }, err.status);
      throw err;
    }
  });

  app.post("/api/hub/update/rollback", async (c) => {
    if (!updater) return c.json({ error: "Updates are off on this hub." }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { to?: unknown };
    try {
      return c.json(await updater.rollback(typeof body.to === "string" ? body.to : undefined), 202);
    } catch (err) {
      if (err instanceof UpdateError) return c.json({ error: err.message, state: updater.state() }, err.status);
      throw err;
    }
  });
}
