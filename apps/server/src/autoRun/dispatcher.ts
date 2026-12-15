import { DAILY_RUN_LIMIT } from "./ledger.js";
import { familyOf } from "./endings.js";
import type { Finding, FindingStore } from "./findings.js";
import { AUTO_CHAIN, CLAUDE_SLOT, laneEngine, slotsForPick } from "./lanes.js";
import type { AutoRunRecord } from "./ledger.js";
import type { AutoRunner, SlotAvailability } from "./runner.js";

export type WakeReason = "job_added" | "run_ended" | "usage_reset" | "paused" | "pause_lifted" | "hub_start" | "timer" | "qa_approved";

export interface AutoRunWaitingView {
  kind: "paused" | "cap" | "usage" | "sign-in" | "picked-wait" | "github";
  sentence: string;
  until?: string;
  agent?: string;
  /** What it waits for is an account Luka paused by hand, not a used-up limit. Resume lifts it. */
  byLuka?: true;
}

export interface DispatcherDeps {
  runner: AutoRunner;
  findings: FindingStore;
  now?: () => Date;
  isDryRun?: () => boolean;
  isNoMerge?: () => boolean;
  log?: (line: string) => void;
  prepareDispatch?: () => Promise<boolean>;
  onStateChange?: () => void;
  githubBackoffMs?: number[];
}

const DEFAULT_GITHUB_BACKOFF_MS = [30_000, 120_000, 300_000];

function pickAgentLabel(agent: "claude" | "antigravity" | "codex"): string {
  if (agent === "claude") return "Claude";
  if (agent === "codex") return "Codex";
  return "Gemini";
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/**
 * Self-starting dispatcher (ADR 0065, slice 2). Wakes on job added, run ended, usage reset,
 * Pause lifted, and hub start. Serializes all passes through a single-flight drain loop so a
 * job can never be claimed or started twice even when simultaneous wake-ups arrive.
 */
export class AutoRunDispatcher {
  private draining: Promise<void> | null = null;
  private dirty = false;
  private stopped = false;
  private wakeTimer: NodeJS.Timeout | null = null;
  private waitingView: AutoRunWaitingView | null = null;
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly githubBackoff = new Map<number, { count: number; until: number }>();

  constructor(private readonly deps: DispatcherDeps) {}

  waiting(): AutoRunWaitingView | null {
    return this.waitingView ? { ...this.waitingView } : null;
  }

  /** Stops dispatching and clears any scheduled wake timer (used on shutdown). */
  stop(): void {
    this.stopped = true;
    this.dirty = false;
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
  }

  /** Allows dispatching again (e.g. tests or restarting service). */
  resumeLoop(): void {
    this.stopped = false;
  }

  /** Records GitHub/network backoff (Row 16) and wakes the dispatcher when any run ends. */
  onRunFinished(rec: AutoRunRecord): void {
    const id = rec.finding?.id;
    if (id !== undefined) {
      if (rec.end?.kind === "retry" && rec.end.tried === "GitHub not answering") {
        const steps = this.deps.githubBackoffMs ?? DEFAULT_GITHUB_BACKOFF_MS;
        const prev = this.githubBackoff.get(id)?.count ?? 0;
        const waitMs = steps[Math.min(prev, steps.length - 1)] ?? 30_000;
        this.githubBackoff.set(id, { count: prev + 1, until: this.nowMs() + waitMs });
      } else {
        this.githubBackoff.delete(id);
      }
    }
    void this.wake("run_ended");
  }

  /** Schedules a single-flight drain pass. Simultaneous callers coalesce safely. */
  wake(_reason: WakeReason): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.dirty = true;
    if (!this.draining) {
      this.draining = this.runDrainLoop().finally(() => {
        this.draining = null;
        if (this.dirty && !this.stopped) void this.wake("timer");
      });
    }
    return this.draining;
  }

  /** Resolves once the current drain and all dispatched runs (including retries) have finished. */
  async idle(maxPasses = 200): Promise<void> {
    for (let i = 0; i < maxPasses; i += 1) {
      while (this.draining) await this.draining;
      if (this.inFlight.size === 0) break;
      await Promise.all([...this.inFlight]);
    }
  }

  /**
   * A job whose last try ended because the reviewer was out of usage waits for that reset: the
   * builder's seat is free, so starting it again at once would only spend another run. Read from
   * the ledger, so a hub restart keeps the wait. Luka's own "try again" overrides it.
   */
  private reviewWait(job: Finding): string | null {
    const last = this.deps.runner.ledger
      .runs()
      .filter((r) => r.finding?.id === job.id)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .at(-1);
    const end = last?.end;
    if (!last || end?.waitsFor !== "review" || !end.until || Date.parse(end.until) <= this.nowMs()) return null;
    return Date.parse(last.startedAt) >= Date.parse(job.triesFrom) ? end.until : null;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private nowMs(): number {
    return this.now().getTime();
  }

  private scheduleWakeAt(targetMs: number | null): void {
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
    if (this.stopped || targetMs === null) return;
    const delay = Math.min(Math.max(50, targetMs - this.nowMs()), 24 * 3_600_000);
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = null;
      void this.wake("timer");
    }, delay);
    this.wakeTimer.unref?.();
  }

  private setWaiting(next: AutoRunWaitingView | null): void {
    const prev = this.waitingView;
    const changed =
      prev?.kind !== next?.kind ||
      prev?.sentence !== next?.sentence ||
      prev?.until !== next?.until ||
      prev?.agent !== next?.agent;
    this.waitingView = next;
    if (changed) this.deps.onStateChange?.();
  }

  private async runDrainLoop(): Promise<void> {
    while (this.dirty && !this.stopped) {
      this.dirty = false;
      try {
        await this.drainOnce();
      } catch (err) {
        this.deps.log?.(`[auto-run] dispatcher pass failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  private async drainOnce(): Promise<void> {
    if (this.stopped || this.deps.runner.killSwitchOn) {
      this.setWaiting(null);
      this.scheduleWakeAt(null);
      return;
    }
    if (this.deps.runner.ledger.paused()) {
      this.setWaiting({ kind: "paused", sentence: "Paused" });
      this.scheduleWakeAt(null);
      return;
    }
    const now = this.now();
    const nowMs = now.getTime();
    const jobs = this.deps.findings.listQueuedAuto(now, 100);
    if (jobs.length === 0) {
      this.setWaiting(null);
      this.scheduleWakeAt(null);
      return;
    }
    const dryRun = this.deps.isDryRun?.() ?? false;
    const noMerge = this.deps.isNoMerge?.() ?? false;
    let remaining = dryRun ? Number.MAX_SAFE_INTEGER : this.deps.runner.ledger.remainingToday(DAILY_RUN_LIMIT);
    if (remaining <= 0) {
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 1, 0);
      this.setWaiting({ kind: "cap", sentence: "Starts tomorrow", until: midnight.toISOString() });
      this.scheduleWakeAt(midnight.getTime());
      return;
    }

    if (this.deps.prepareDispatch) {
      const ok = await this.deps.prepareDispatch().catch(() => false);
      if (!ok || this.stopped) return;
    }

    const liveRuns = this.deps.runner.ledger.runs().filter((r) => r.status === "running");
    const busySlots = new Set(liveRuns.map((r) => r.slot));
    const liveFindingIds = new Set(liveRuns.map((r) => r.finding?.id).filter((id): id is number => id !== undefined));

    const probeCache = new Map<string, SlotAvailability>();
    const getProbe = async (slot: number, picked = false): Promise<SlotAvailability> => {
      if (busySlots.has(slot)) return { ok: false, code: "working", text: `${slot} is busy` };
      const key = `${slot}:${picked ? 1 : 0}`;
      const cached = probeCache.get(key);
      if (cached) return cached;
      const probed = await this.deps.runner.probeSlot(slot, picked ? { picked: true } : undefined);
      probeCache.set(key, probed);
      return probed;
    };

    let refreshedMain = false;
    let startedAny = false;
    let earliestWakeAt: number | null = null;
    const trackWake = (iso: string | undefined) => {
      if (!iso) return;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms > nowMs && (earliestWakeAt === null || ms < earliestWakeAt)) {
        earliestWakeAt = ms;
      }
    };

    let candidateWaiting: AutoRunWaitingView | null = null;

    for (const job of jobs) {
      if (this.stopped || remaining <= 0) break;
      if (liveFindingIds.has(job.id)) continue;

      const backoff = this.githubBackoff.get(job.id);
      if (backoff && backoff.until > nowMs) {
        const untilIso = new Date(backoff.until).toISOString();
        trackWake(untilIso);
        candidateWaiting ??= { kind: "github", sentence: "Waiting for GitHub", until: untilIso };
        continue;
      }

      const reviewUntil = this.reviewWait(job);
      if (reviewUntil) {
        trackWake(reviewUntil);
        candidateWaiting ??= { kind: "usage", agent: "Claude", until: reviewUntil, sentence: `Starts at ${formatShortTime(reviewUntil)}` };
        continue;
      }

      const candidateSlots = await this.slotsForJob(job, AUTO_CHAIN, busySlots, getProbe);
      let chosen: { slot: number; probe: Extract<SlotAvailability, { ok: true }> } | null = null;
      const misses: { slot: number; res: Extract<SlotAvailability, { ok: false }> }[] = [];

      for (const slot of candidateSlots) {
        const probe = await getProbe(slot, Boolean(job.pick));
        if (probe.ok) {
          chosen = { slot, probe };
          break;
        }
        misses.push({ slot, res: probe });
        trackWake(probe.until);
      }

      if (!chosen) {
        candidateWaiting ??= this.waitingFromMisses(job, misses);
        continue;
      }

      if (!refreshedMain) {
        await this.deps.runner.refreshMain();
        refreshedMain = true;
      }
      if (this.stopped || this.deps.runner.killSwitchOn || this.deps.runner.ledger.paused()) break;

      const started = await this.deps.runner.startJob(chosen.slot, job.id, {
        ...(job.pick ? { pick: job.pick } : {}),
        dryRun,
        noMerge,
        quota: chosen.probe.reading ?? undefined,
        skipRefreshMain: true
      });
      if (!started) {
        // A manual batch can use the last slot in today's allowance while this job is checking.
        if (!dryRun && !this.deps.runner.ledger.remainingToday(DAILY_RUN_LIMIT)) {
          this.dirty = true;
          return;
        }
        continue;
      }

      startedAny = true;
      busySlots.add(chosen.slot);
      probeCache.delete(`${chosen.slot}:0`);
      probeCache.delete(`${chosen.slot}:1`);
      liveFindingIds.add(job.id);
      remaining -= 1;
      const tracked = started.done.catch(() => undefined).finally(() => {
        this.inFlight.delete(tracked);
      });
      this.inFlight.add(tracked);
    }

    if (startedAny || busySlots.size > 0) {
      this.setWaiting(null);
      this.scheduleWakeAt(earliestWakeAt);
    } else {
      this.setWaiting(candidateWaiting);
      this.scheduleWakeAt(earliestWakeAt);
    }
  }

  private async slotsForJob(
    job: Finding,
    autoSlots: readonly number[],
    busySlots: ReadonlySet<number>,
    getProbe: (slot: number) => Promise<SlotAvailability>
  ): Promise<number[]> {
    if (job.pick) return slotsForPick(job.pick);
    const earlier = this.deps.runner.earlierFamilies(job.id);
    if (earlier.size === 0 && job.end !== "second-opinion") return [...autoSlots];

    const preferred = autoSlots.filter((s) => !earlier.has(familyOf(s)));
    for (const s of preferred) {
      const p = await getProbe(s);
      if (p.ok) return preferred;
    }
    // If another family exists and is just busy right now, wait for it rather than reusing the same family.
    if (preferred.some((s) => busySlots.has(s))) return preferred;
    // Check if another family is signed in (even if paused/quota-limited) when preferred has signed-in seats vs none.
    const anyOtherSignedIn = (await Promise.all(preferred.map((s) => getProbe(s)))).some((p) => p.ok || p.code !== "not_signed_in");
    return anyOtherSignedIn ? preferred : [...autoSlots];
  }

  private waitingFromMisses(job: Finding, misses: { slot: number; res: Extract<SlotAvailability, { ok: false }> }[]): AutoRunWaitingView | null {
    if (misses.length === 0) return null;
    if (job.pick) {
      const agent = pickAgentLabel(job.pick.agent);
      if (misses.every((m) => m.res.code === "not_signed_in")) {
        return { kind: "picked-wait", agent, sentence: `Sign in to ${agent} to start.` };
      }
      const next = misses.filter((m) => Boolean(m.res.until)).sort((a, b) => String(a.res.until).localeCompare(String(b.res.until)))[0];
      const until = next?.res.until;
      if (until) {
        return { kind: "picked-wait", agent, until, ...(next.res.code === "paused_by_luka" ? { byLuka: true as const } : {}), sentence: `Waits for ${agent} until ${formatShortTime(until)}` };
      }
      if (misses.every((m) => m.res.code === "working")) return null;
      return { kind: "picked-wait", agent, sentence: `Waits for ${agent}` };
    }
    if (misses.every((m) => m.res.code === "not_signed_in")) {
      return { kind: "sign-in", sentence: "Sign in to start runs" };
    }
    const first = misses.filter((m) => Boolean(m.res.until)).sort((a, b) => String(a.res.until).localeCompare(String(b.res.until)))[0];
    if (first?.res.until) {
      // Who it waits for, as a family name: the card says "Gemini is first to have usage again".
      return { kind: "usage", until: first.res.until, agent: familyOf(first.slot), ...(first.res.code === "paused_by_luka" ? { byLuka: true as const } : {}), sentence: `Starts at ${formatShortTime(first.res.until)}` };
    }
    if (misses.every((m) => m.res.code === "working")) return null;
    const anySignedIn = misses.some((m) => m.res.code !== "not_signed_in");
    return anySignedIn ? { kind: "usage", sentence: "Waiting for a free agent" } : { kind: "sign-in", sentence: "Sign in to start runs" };
  }
}

export { CLAUDE_SLOT, laneEngine };
