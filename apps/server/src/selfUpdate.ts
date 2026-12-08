import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Env, Hono } from "hono";
import { realShell, type Shell } from "./autoRun/runner.js";

/**
 * One-tap update for the hub itself (ADR 0028). Auto-runs merge improvements into main
 * while Luka is away, but the Mac app and the iPhone kept running the old build until
 * someone pulled, built and restarted by hand. The updater compares the commit this
 * server was started from with `origin/main`, lists what merged since, and on request
 * pulls (fast-forward only), installs when the lockfile changed, builds, and exits with
 * `RESTART_EXIT_CODE`. Its supervisor starts it again: the Mac app (ADR 0019) or launchd
 * (KeepAlive). Clients see a new boot id and reload.
 *
 * It refuses when a restart would cut work off (live auto-runs or chat turns), when the
 * checkout is not a clean `main`, or when nothing would start the hub again.
 */

export const RESTART_EXIT_CODE = 75;

/** Changes on every start: a client that sees a new one knows the server restarted. */
export const BOOT_ID = crypto.randomBytes(6).toString("hex");

export type UpdateStatus = "idle" | "updating" | "restarting" | "failed";

export interface UpdateChange {
  sha: string;
  subject: string;
  pr?: number;
}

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

export function detectSupervisor(env: NodeJS.ProcessEnv): "mac-app" | "launchd" | null {
  const named = env.LUKA_HUB_SUPERVISOR;
  if (named === "mac-app" || named === "launchd") return named;
  // Plists written before ADR 0028 don't name it; launchd sets the job label.
  if (env.XPC_SERVICE_NAME === "com.luka.ai-hub") return "launchd";
  return null;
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
  private refreshing: Promise<void> | null = null;
  private readonly listeners = new Set<(s: HubUpdateState) => void>();

  constructor(private readonly opts: HubUpdaterOptions) {
    this.sh = opts.shell ?? realShell;
    this.now = opts.now ?? (() => new Date());
    this.supervisor = detectSupervisor(opts.env ?? process.env);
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
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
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
    out.push(...(this.opts.busy?.() ?? []));
    return out;
  }

  state(): HubUpdateState {
    const blockers = this.blockers();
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
      ...(this.error ? { error: this.error } : {})
    };
  }

  isUpdating(): boolean {
    return this.status === "updating" || this.status === "restarting";
  }

  /** Starts the update and answers at once; progress shows in `state()`. */
  async apply(): Promise<HubUpdateState> {
    if (this.status === "updating" || this.status === "restarting") throw new UpdateError(409, "The update is already running.");
    await this.refresh(true);
    const blockers = this.blockers();
    if (blockers.length) throw new UpdateError(409, blockers[0]);
    if (this.behind === 0) throw new UpdateError(409, "The hub is already up to date.");
    this.status = "updating";
    this.error = undefined;
    this.setStep(`Pulling ${this.behind} change${this.behind === 1 ? "" : "s"} from main`);
    void this.run();
    return this.state();
  }

  private setStep(step: string): void {
    this.step = step;
    this.opts.log?.(`[update] ${step}`);
    this.emit();
  }

  private async run(): Promise<void> {
    const repo = this.opts.repoDir;
    const logFile = path.join(repo, ".hub", "update.log");
    const npm = (args: string[], timeoutMs: number) => this.sh("npm", args, { cwd: repo, logFile, timeoutMs });
    let before = "";
    let pulled = false;
    let lockChanged = false;
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(logFile, `Update started ${this.now().toISOString()} from ${this.running}\n`);
      before = (await this.git(["rev-parse", "HEAD"])).stdout.trim();
      const pull = await this.sh("git", ["pull", "--ff-only", "--quiet", "origin", "main"], { cwd: repo, logFile, timeoutMs: 120_000 });
      if (pull.code !== 0) throw new Error(`git pull failed: ${pull.stderr.trim().split("\n").pop() ?? ""}`);
      pulled = true;
      lockChanged = (await this.git(["diff", "--quiet", before, "HEAD", "--", "package-lock.json"])).code !== 0;
      if (lockChanged || !fs.existsSync(path.join(repo, "node_modules", ".package-lock.json"))) {
        this.setStep("Installing dependencies");
        const ci = await npm(["ci", "--no-audit", "--no-fund"], 15 * 60_000);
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
      this.status = "restarting";
      this.setStep("Restarting");
      // Answer the last state polls first, then stop cleanly and let the supervisor start us.
      setTimeout(() => this.opts.restart?.(RESTART_EXIT_CODE), 400).unref?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Put the checkout back on the commit that is running, and its build with it.
      if (pulled && before) {
        await this.git(["reset", "--hard", "--quiet", before]);
        if (lockChanged) {
          await npm(["ci", "--no-audit", "--no-fund"], 15 * 60_000);
        }
        const rebuilt = await npm(["run", "build"], 15 * 60_000);
        if (rebuilt.code !== 0) this.opts.log?.("[update] the rollback build failed too; run npm run build by hand.");
      }
      this.status = "failed";
      this.error = `${message} Nothing changed: the hub keeps running ${this.running?.slice(0, 7) ?? "the current build"}.`;
      this.step = undefined;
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
}
