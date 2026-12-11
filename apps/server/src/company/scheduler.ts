import fs from "node:fs";
import path from "node:path";
import { normalizeText, type FindingInput } from "../autoRun/findings.js";
import { clipWords } from "../autoRun/prompt.js";
import { outputTail, realShell, type Shell } from "../autoRun/runner.js";
import { localDate } from "../watch/brief.js";
import { hubLink, type PushOpen, type PushSender } from "../watch/push.js";
import type { CompanyFindingStore } from "./findings.js";
import { sweepIosTarget, sweepLockHeld, sweepPaths, type IosSweepResult } from "./iosSweep.js";
import type { CompanyTarget } from "./targets.js";

/**
 * The nightly sweeps, inside the hub (ADR 0046): the hub runs each project's sweep itself,
 * so a sweep always runs the hub's current code. A sweep that fails because of the machine
 * is retried once; a second failure pushes "<project> sweep broke" and files a hub finding,
 * so a hub auto-run can fix the sweep code.
 */

export interface ClockTime {
  hour: number;
  minute: number;
}

export const DEFAULT_SWEEP_TIME: ClockTime = { hour: 2, minute: 30 };
/** A sweep missed at its time (the hub was down) still starts within this long. */
export const SWEEP_WINDOW_MS = 4.5 * 60 * 60_000;
export const SWEEP_RETRY_MS = 10 * 60_000;
export const SWEEP_ATTEMPTS = 2;
/** A retry the hub slept through for this long is dropped; the next night sweeps anyway. */
const RETRY_EXPIRY_MS = 6 * 60 * 60_000;

/** `HH:MM`, else the fallback. */
export function parseClock(value: string | undefined, fallback: ClockTime): ClockTime {
  const m = (value ?? "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (m && Number(m[1]) < 24 && Number(m[2]) < 60) return { hour: Number(m[1]), minute: Number(m[2]) };
  return fallback;
}

export function formatClock(t: ClockTime): string {
  return `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
}

/** The night `now` belongs to (the date the window opened), or null outside the sweep window. */
export function sweepNight(now: Date, time: ClockTime): string | null {
  for (const daysBack of [0, 1]) {
    const opened = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack, time.hour, time.minute);
    const since = now.getTime() - opened.getTime();
    if (since >= 0 && since < SWEEP_WINDOW_MS) return localDate(opened);
  }
  return null;
}

export interface SweepNight {
  night: string;
  status: "pending" | "running" | "retry" | "done" | "broken";
  attempts: number;
  retryAt?: string;
  reason?: string;
  /** The hub finding filed when the sweep broke twice. */
  findingId?: number;
}

export interface CompanySweepsOptions {
  targets: CompanyTarget[];
  /** The hub's `.hub`. */
  stateDir: string;
  store: CompanyFindingStore;
  /** The hub's own finding queue, for a sweep that stays broken. */
  hubFindings?: { observe(input: FindingInput, now: Date): { finding: { id: number } } };
  push?: PushSender;
  publicUrl?: string;
  pushOpen?: PushOpen;
  time?: ClockTime;
  retryMs?: number;
  now?: () => Date;
  shell?: Shell;
  sweep?: typeof sweepIosTarget;
  /** A reason to wait, such as an update being applied. */
  holdOff?: () => string | null;
  log?: (line: string) => void;
}

export class CompanySweeps {
  private readonly now: () => Date;
  private readonly time: ClockTime;
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;
  private current: { target: CompanyTarget; abort: AbortController } | null = null;
  private stopped = false;

  constructor(private readonly opts: CompanySweepsOptions) {
    this.now = opts.now ?? (() => new Date());
    this.time = opts.time ?? DEFAULT_SWEEP_TIME;
  }

  get targets(): CompanyTarget[] {
    return this.opts.targets;
  }

  start(tickMs = 60_000): void {
    if (this.timer) return;
    this.stopped = false;
    const run = () => void this.tick().catch((err: unknown) => this.log(`sweep tick failed: ${err instanceof Error ? err.message : String(err)}`));
    this.timer = setInterval(run, tickMs);
    this.timer.unref?.();
    run();
  }

  /** Stops the clock and kills a running sweep, which is picked up again after the restart. */
  async stop(timeoutMs = 8_000): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.current?.abort.abort();
    if (!this.ticking) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.ticking.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      })
    ]);
    clearTimeout(timer);
  }

  /** Work a restart would cut off, in Luka's words. */
  busy(): string[] {
    return this.opts.targets
      .filter((t) => this.current?.target.id === t.id || sweepLockHeld(this.opts.stateDir, t.id))
      .map((t) => `The ${t.name} sweep is running.`);
  }

  /** Where tonight's (or the last) scheduled sweep of a project stands. */
  night(targetId: string): SweepNight | null {
    return this.readSchedule()[targetId] ?? null;
  }

  tick(): Promise<void> {
    this.ticking ??= this.runDue().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async runDue(): Promise<void> {
    for (const target of this.opts.targets) {
      if (this.stopped || this.opts.holdOff?.()) return;
      const now = this.now();
      const night = sweepNight(now, this.time);
      let entry = this.night(target.id);
      if (night && entry?.night !== night) entry = { night, status: "pending", attempts: 0 };
      if (!entry || entry.status === "done" || entry.status === "broken") continue;
      if (entry.status === "pending" && entry.night !== night) continue;
      if (entry.status === "retry") {
        const wait = now.getTime() - Date.parse(entry.retryAt ?? "");
        if (!(wait >= 0 && wait < RETRY_EXPIRY_MS)) continue;
      }
      if (sweepLockHeld(this.opts.stateDir, target.id)) continue;
      // Marked running, but nothing runs it: the hub or the machine died under it.
      if (entry.status === "running") await this.failed(target, entry, "The sweep was cut off (the hub stopped while it ran).");
      else await this.attempt(target, entry);
    }
  }

  private async attempt(target: CompanyTarget, before: SweepNight): Promise<void> {
    const entry: SweepNight = { night: before.night, status: "running", attempts: before.attempts + 1 };
    this.save(target.id, entry);
    const abort = new AbortController();
    this.current = { target, abort };
    let result: IosSweepResult;
    try {
      result = await (this.opts.sweep ?? sweepIosTarget)(target, {
        shell: this.opts.shell ?? realShell,
        stateDir: this.opts.stateDir,
        store: this.opts.store,
        now: this.now,
        log: (line) => this.log(line),
        signal: abort.signal
      });
    } catch (err) {
      result = { status: "failed", at: this.now().toISOString(), reason: `The sweep crashed: ${err instanceof Error ? err.message : String(err)}` };
    } finally {
      this.current = null;
    }
    // A restart or another sweep got in the way: this attempt does not count.
    if (abort.signal.aborted || result.locked) {
      this.save(target.id, { night: entry.night, status: "pending", attempts: before.attempts });
      return;
    }
    if (result.status === "done") this.save(target.id, { ...entry, status: "done" });
    else await this.failed(target, entry, result.reason ?? "No reason was recorded.");
  }

  private async failed(target: CompanyTarget, entry: SweepNight, reason: string): Promise<void> {
    if (entry.attempts < SWEEP_ATTEMPTS) {
      const retryAt = new Date(this.now().getTime() + (this.opts.retryMs ?? SWEEP_RETRY_MS)).toISOString();
      this.save(target.id, { ...entry, status: "retry", retryAt, reason });
      this.log(`${target.name} sweep failed, retrying once: ${reason}`);
      return;
    }
    const findingId = this.fileFinding(target, entry.night, reason);
    // Saved before the push, so a restart never alerts twice.
    this.save(target.id, { ...entry, status: "broken", reason, ...(findingId ? { findingId } : {}) });
    this.log(`${target.name} sweep broke: ${reason}`);
    if (!this.opts.push) return;
    const openUrl = hubLink({ home: true }, { publicUrl: this.opts.publicUrl, open: this.opts.pushOpen });
    try {
      await this.opts.push.send({
        title: `${target.name} sweep broke`,
        body: reason.slice(0, 1000),
        ...(openUrl ? { clickUrl: openUrl, actions: [{ action: "view", label: "Open hub", url: openUrl, clear: true }] } : {}),
        priority: 4,
        tags: ["rotating_light"]
      });
    } catch (err) {
      this.log(`sweep alert push failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private fileFinding(target: CompanyTarget, night: string, reason: string): number | undefined {
    if (!this.opts.hubFindings) return undefined;
    let log = "";
    try {
      log = outputTail(fs.readFileSync(sweepPaths(this.opts.stateDir, target.id).log, "utf8"), 12, 900);
    } catch {
      // The sweep failed before it wrote a log.
    }
    try {
      return this.opts.hubFindings.observe(
        {
          source: "qa-kit",
          journey: `company-sweep/${target.id}`,
          action: normalizeText(reason) || "nightly sweep",
          stateClass: "mac-mini",
          invariant: "sweep-broken",
          title: clipWords(`${target.name} sweep broke: ${reason}`, 160),
          evidence: [`The nightly sweep of ${target.repo} failed twice on ${night}.`, `Reason: ${reason}`, log].filter(Boolean).join("\n"),
          proofKind: "vitest",
          impact: 4,
          confidence: 3,
          effort: 3,
          invariantHint: `The nightly sweep of ${target.name} (apps/server/src/company/iosSweep.ts) finishes on the Mac mini.`
        },
        this.now()
      ).finding.id;
    } catch (err) {
      this.log(`could not file the sweep finding: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }

  private scheduleFile(): string {
    return path.join(this.opts.stateDir, "company", "schedule.json");
  }

  private readSchedule(): Record<string, SweepNight> {
    try {
      return JSON.parse(fs.readFileSync(this.scheduleFile(), "utf8")) as Record<string, SweepNight>;
    } catch {
      return {};
    }
  }

  private save(targetId: string, entry: SweepNight): void {
    const file = this.scheduleFile();
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, `${JSON.stringify({ ...this.readSchedule(), [targetId]: entry }, null, 2)}\n`, { mode: 0o600 });
  }

  private log(line: string): void {
    this.opts.log?.(`[company] ${line}`);
  }
}
