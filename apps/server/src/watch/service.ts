import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildMorningBrief, briefOutboxMarkdown, localDate, type AutoRunDigest, type CollectorError, type MorningBrief, type WatchSnapshot } from "./brief.js";
import {
  GitHubClient,
  collectCi,
  collectPullRequests,
  ciObservation,
  getRepoTextFile,
  prObservation,
  type FetchLike,
  type PrStatus
} from "./github.js";
import { morningBriefPush, type PushOpen, type PushSender } from "./push.js";
import { collectQuota, quotaObservations, type AgyQuotaReading } from "./quota.js";
import { findMergedInFlight, parseInFlight, stateDriftObservation } from "./stateDrift.js";
import { collectSystem, systemObservation, type CommandRunner } from "./system.js";
import type { ProjectDigest } from "../company/digest.js";
import type { UpdateReceipt } from "../updateReceipt.js";
import { offerView, type MorningOfferView } from "./offer.js";
import type { BriefVerdictInput, MorningBriefRecord, WatchStore } from "./store.js";

/**
 * The Mac mini watch loop (ADR 0024 Phase 1): script collectors every few minutes,
 * and one morning brief a day at 07:15 (hub card + outbox copy + phone push).
 * No LLM. Runs only where HUB_MORNING_BRIEF=true (the Mac mini).
 */

export interface BriefTime {
  hour: number;
  minute: number;
}

export function parseBriefTime(value: string | undefined): BriefTime {
  const m = (value ?? "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    if (hour < 24 && minute < 60) return { hour, minute };
  }
  return { hour: 7, minute: 15 };
}

/** True once local time on `now`'s day has reached the brief time. */
export function isBriefDue(now: Date, time: BriefTime): boolean {
  return now.getHours() > time.hour || (now.getHours() === time.hour && now.getMinutes() >= time.minute);
}

export interface WatchServiceOptions {
  store: WatchStore;
  /** `owner/repo` list to watch. */
  repos: string[];
  githubToken?: string;
  /**
   * The repo whose STATE.md In flight items are checked against merged PRs, read
   * from its default branch on GitHub (Contents: read). Defaults to `repos[0]`.
   */
  stateRepo?: string;
  /** Path of STATE.md inside `stateRepo`. */
  statePath?: string;
  statusLineFile: string;
  claudeUsageFile: string;
  /** Directory for `morning-brief-YYYY-MM-DD.md` (`.hub/outbox`). */
  outboxDir: string;
  diskPath: string;
  agyQuota?: () => AgyQuotaReading | null;
  pendingReviewItems?: () => number;
  /** Autonomous runs of the last 24 hours for the brief (ADR 0027). */
  autoRuns?: () => AutoRunDigest | null;
  /** The projects the hub improves, for their brief sections (ADR 0046). */
  projects?: () => ProjectDigest[];
  /** The last hub update's receipt (ADR 0046); the brief reports it for a day. */
  update?: () => UpdateReceipt | null;
  push?: PushSender;
  /** The hub's Tailscale URL, for push links (HUB_PUBLIC_URL). */
  publicUrl?: string;
  /** Open links go to the LukaHub app or the browser (HUB_PUSH_OPEN). */
  pushOpen?: PushOpen;
  briefTime?: BriefTime;
  intervalMs?: number;
  now?: () => Date;
  fetch?: FetchLike;
  systemRunner?: CommandRunner;
  platform?: NodeJS.Platform;
  log?: (message: string) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** An unshown claim lapses after this: long enough to draw, short enough that a dead surface frees it. */
export const OFFER_LEASE_MS = 30_000;

export type OfferAction = "claim" | "present" | "release" | "later" | "read";

export type OfferResult =
  | { ok: true; outcome: "granted"; token: string; leaseUntil: string; offer: MorningOfferView }
  | { ok: true; outcome: "presented" | "released" | "later" | "read"; offer: MorningOfferView }
  | { ok: false; code: "no-brief" | "decided" | "past" | "shown" | "later" | "read" | "claimed" | "stale-token"; offer: MorningOfferView | null };

export class WatchService {
  readonly github: GitHubClient;
  private readonly now: () => Date;
  private readonly briefTime: BriefTime;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private collecting: Promise<WatchSnapshot> | null = null;
  private briefing: Promise<MorningBriefRecord> | null = null;
  private lastSnapshot: WatchSnapshot | null = null;
  private lastCollectAt = 0;

  constructor(private readonly opts: WatchServiceOptions) {
    this.now = opts.now ?? (() => new Date());
    this.briefTime = opts.briefTime ?? { hour: 7, minute: 15 };
    this.intervalMs = opts.intervalMs ?? 5 * 60_000;
    this.github = new GitHubClient({ token: opts.githubToken, store: opts.store, fetch: opts.fetch });
  }

  get store(): WatchStore {
    return this.opts.store;
  }

  status() {
    return {
      repos: this.opts.repos,
      githubConfigured: this.github.configured,
      github: this.github.stats,
      pushConfigured: Boolean(this.opts.push),
      briefTime: `${String(this.briefTime.hour).padStart(2, "0")}:${String(this.briefTime.minute).padStart(2, "0")}`,
      intervalMinutes: Math.round(this.intervalMs / 60_000),
      lastCollectAt: this.lastCollectAt ? new Date(this.lastCollectAt).toISOString() : null,
      lastSnapshot: this.lastSnapshot
    };
  }

  /** One pass of every collector. A failing collector is reported, never fatal. */
  collect(): Promise<WatchSnapshot> {
    if (!this.collecting) {
      this.collecting = this.runCollectors().finally(() => {
        this.collecting = null;
      });
    }
    return this.collecting;
  }

  private async runCollectors(): Promise<WatchSnapshot> {
    const now = this.now();
    const store = this.opts.store;
    const errors: CollectorError[] = [];
    const snap: WatchSnapshot = {
      collectedAt: now.toISOString(),
      repos: this.opts.repos,
      githubConfigured: this.github.configured,
      ci: [],
      openPrs: [],
      mergedPrs: [],
      stateDrift: [],
      quota: { claude: null, antigravity: null, gate: { open: false, reasons: ["not collected"] } },
      system: null,
      pendingReviewItems: null,
      errors
    };
    if (this.opts.autoRuns) {
      try {
        snap.autoRuns = this.opts.autoRuns();
      } catch (error) {
        errors.push({ collector: "auto-runs", message: error instanceof Error ? error.message : String(error) });
      }
    }
    const fail = (collector: string, error: unknown) =>
      errors.push({ collector, message: error instanceof Error ? error.message : String(error) });

    if (this.opts.projects) {
      try {
        const projects = this.opts.projects();
        if (projects.length) snap.projects = projects;
      } catch (error) {
        fail("projects", error);
      }
    }
    const update = this.opts.update?.();
    if (update && this.now().getTime() - Date.parse(update.at) < 24 * 60 * 60_000) snap.update = update;

    const allMerged: PrStatus[] = [];
    let githubOk = false;
    if (this.github.configured) {
      githubOk = true;
      for (const repo of this.opts.repos) {
        try {
          const runs = await collectCi(this.github, repo);
          snap.ci.push(...runs);
          for (const run of runs) store.record(ciObservation(run));
        } catch (error) {
          fail(`CI ${repo}`, error);
        }
        try {
          const { open, merged } = await collectPullRequests(this.github, repo);
          snap.openPrs.push(...open);
          allMerged.push(...merged);
          for (const pr of [...open, ...merged]) store.record(prObservation(pr));
        } catch (error) {
          githubOk = false;
          fail(`PRs ${repo}`, error);
        }
      }
      snap.mergedPrs = allMerged.filter((p) => p.mergedAt && now.getTime() - Date.parse(p.mergedAt) <= DAY_MS);
    }

    // STATE.md drift needs both open and merged PRs; skip it if any PR fetch failed.
    // It reads STATE.md from GitHub (the default branch), not this checkout, so it
    // never lags what is merged.
    if (githubOk) {
      const stateRepo = this.opts.stateRepo ?? this.opts.repos[0];
      const statePath = this.opts.statePath ?? "STATE.md";
      try {
        if (!stateRepo || !this.opts.repos.some((r) => r.toLowerCase() === stateRepo.toLowerCase())) {
          throw new Error(`${stateRepo || "No STATE.md repo"} is not in HUB_WATCH_REPOS, so its PRs are not polled`);
        }
        const markdown = await getRepoTextFile(this.github, stateRepo, statePath);
        snap.stateDrift = findMergedInFlight(parseInFlight(markdown), snap.openPrs, allMerged, stateRepo);
        store.record(stateDriftObservation(`${stateRepo}:${statePath}`, snap.stateDrift));
      } catch (error) {
        fail("STATE.md", error);
      }
    }

    try {
      snap.quota = collectQuota(
        { statusLineFile: this.opts.statusLineFile, claudeUsageFile: this.opts.claudeUsageFile, agy: this.opts.agyQuota },
        now
      );
      for (const obs of quotaObservations(snap.quota)) store.record(obs);
    } catch (error) {
      fail("quota", error);
    }

    try {
      snap.system = await collectSystem({ diskPath: this.opts.diskPath, run: this.opts.systemRunner, platform: this.opts.platform });
      store.record(systemObservation(snap.system, now));
    } catch (error) {
      fail("system", error);
    }

    try {
      snap.pendingReviewItems = this.opts.pendingReviewItems?.() ?? null;
    } catch {
      snap.pendingReviewItems = null;
    }

    this.lastSnapshot = snap;
    this.lastCollectAt = now.getTime();
    return snap;
  }

  getBrief(date: string): MorningBriefRecord | null {
    return this.opts.store.getBrief(date);
  }

  latestBrief(): MorningBriefRecord | null {
    return this.opts.store.latestBrief();
  }

  /** The service's local brief date: the only clock Home's offer goes by. */
  today(): string {
    return localDate(this.now());
  }

  /** The Home offer for a date (default: the newest brief), as every surface sees it. */
  offer(date?: string): MorningOfferView | null {
    const store = this.opts.store;
    const brief = date ? store.getBrief(date) : store.latestBrief();
    if (!brief) return null;
    return offerView(brief, store.getOffer(brief.date), store.briefRevision(brief.date), this.today(), this.now().getTime());
  }

  /** Recent briefs for Inbox history: what each was and how it was decided, no content. */
  recent(limit = 7): Array<Pick<MorningBriefRecord, "date" | "headline" | "status" | "verdictAt">> {
    return this.opts.store.recentBriefs(limit).map(({ date, headline, status, verdictAt }) => ({ date, headline, status, verdictAt }));
  }

  /**
   * One step of the Home offer (Calm slice 10d). Claiming checks eligibility here, on the
   * service's clock: today's brief, still pending. Later and read only close the offer.
   */
  offerAction(date: string, action: OfferAction, input: { claimant?: string; token?: string }): OfferResult {
    const store = this.opts.store;
    const view = () => this.offer(date);
    if (!store.getBrief(date)) return { ok: false, code: "no-brief", offer: null };
    if (action === "claim") {
      const before = view()!;
      if (before.state === "decided" || before.state === "past") return { ok: false, code: before.state, offer: before };
      const claim = store.claimOffer(date, input.claimant!, randomUUID(), OFFER_LEASE_MS);
      if (!claim.granted) return { ok: false, code: claim.code === "no-brief" ? "no-brief" : claim.code, offer: view() };
      return { ok: true, outcome: "granted", token: claim.token, leaseUntil: claim.leaseUntil, offer: view()! };
    }
    if (action === "present") {
      if (store.presentOffer(date, input.token!) === "refused") return { ok: false, code: "stale-token", offer: view() };
      return { ok: true, outcome: "presented", offer: view()! };
    }
    if (action === "release") {
      store.releaseOffer(date, input.token!);
      return { ok: true, outcome: "released", offer: view()! };
    }
    store.closeOffer(date, action);
    return { ok: true, outcome: action, offer: view()! };
  }

  /**
   * Today's brief, built once: a second call (or a racing tick) returns the same
   * row and never pushes twice.
   */
  generateBrief(): Promise<MorningBriefRecord> {
    if (!this.briefing) {
      this.briefing = this.buildToday().finally(() => {
        this.briefing = null;
      });
    }
    return this.briefing;
  }

  private async buildToday(): Promise<MorningBriefRecord> {
    const date = localDate(this.now());
    const existing = this.opts.store.getBrief(date);
    if (existing) return this.finishBrief(existing);

    const snap = await this.collect();
    const brief = buildMorningBrief(snap, date);
    const { inserted, brief: record } = this.opts.store.insertBrief({
      date,
      headline: brief.headline,
      level: brief.level,
      markdown: brief.markdown,
      data: { sections: brief.sections, pushLines: brief.pushLines, pushProject: brief.pushProject, snapshot: snap }
    });
    if (!inserted) return record;

    return this.finishBrief(record);
  }

  /**
   * Writes the outbox copy and sends the push if either is still missing. A brief
   * saved just before a restart is finished on the next tick, still once per date.
   */
  private async finishBrief(record: MorningBriefRecord): Promise<MorningBriefRecord> {
    const { date } = record;
    if (!record.outboxPath) {
      const outboxPath = this.writeOutbox(date, outboxText(record));
      if (outboxPath) this.opts.store.setOutboxPath(date, outboxPath);
    }
    if (record.pushStatus === "pending") {
      const data = record.data as { pushLines?: unknown; pushProject?: MorningBrief["pushProject"] } | null;
      const lines = Array.isArray(data?.pushLines) ? data.pushLines.filter((l): l is string => typeof l === "string") : [];
      await this.pushBrief(date, record.headline, lines, record.level, data?.pushProject);
    }
    return this.opts.store.getBrief(date)!;
  }

  private writeOutbox(date: string, markdown: string): string | null {
    try {
      fs.mkdirSync(this.opts.outboxDir, { recursive: true });
      const file = path.join(this.opts.outboxDir, `morning-brief-${date}.md`);
      fs.writeFileSync(file, markdown, { mode: 0o600 });
      return file;
    } catch (error) {
      this.opts.log?.(`morning brief: could not write the outbox copy (${error instanceof Error ? error.message : String(error)})`);
      return null;
    }
  }

  private async pushBrief(
    date: string,
    headline: string,
    lines: string[],
    level: MorningBriefRecord["level"],
    project?: MorningBrief["pushProject"]
  ): Promise<void> {
    const store = this.opts.store;
    if (!this.opts.push) {
      store.setPushResult(date, "skipped", "No push configured (HUB_PUSH_NTFY_URL / HUB_PUSH_NTFY_TOPIC).");
      return;
    }
    if (!store.claimPush(date)) return;
    try {
      await this.opts.push.send(morningBriefPush({ date, headline, lines, level, publicUrl: this.opts.publicUrl, open: this.opts.pushOpen, project }));
      store.setPushResult(date, "sent");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      store.setPushResult(date, "failed", message);
      this.opts.log?.(`morning brief: push failed (${message})`);
    }
  }

  /** Records Approve / Edit / Reject and refreshes the outbox copy. No repo writes. */
  setVerdict(date: string, input: BriefVerdictInput): MorningBriefRecord | null {
    const record = this.opts.store.setVerdict(date, input);
    if (record?.outboxPath) {
      try {
        fs.writeFileSync(record.outboxPath, outboxText(record), { mode: 0o600 });
      } catch {
        // The SQLite row is the record; the outbox copy is a convenience.
      }
    }
    return record;
  }

  /**
   * One scheduler tick: build the brief once it's 07:15 or later (it runs its own
   * collect), otherwise collect when the interval has passed. One pass per tick.
   */
  async tick(): Promise<void> {
    const now = this.now();
    const today = this.opts.store.getBrief(localDate(now));
    if (isBriefDue(now, this.briefTime) && (!today || today.pushStatus === "pending")) {
      await this.generateBrief();
      return;
    }
    if (now.getTime() - this.lastCollectAt >= this.intervalMs) {
      await this.collect();
    }
  }

  /**
   * Starts the loop: a tick every minute. A missed 07:15 (hub restarted, Mac asleep)
   * is caught up on the first tick that day, still once per date.
   */
  start(tickMs = 60_000): void {
    if (this.timer) return;
    // A push still "sending" was cut off by the last restart. It may or may not have
    // reached ntfy, so it's marked failed rather than sent again (at most one push a day).
    this.opts.store.failInterruptedPushes("The hub restarted while sending this push; it may not have arrived.");
    const run = () => {
      this.tick().catch((error) => this.opts.log?.(`watch tick failed: ${error instanceof Error ? error.message : String(error)}`));
    };
    this.timer = setInterval(run, tickMs);
    this.timer.unref?.();
    run();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** The outbox copy: the brief as built, or as Luka edited it, plus the verdict once there is one. */
function outboxText(record: MorningBriefRecord): string {
  if (record.status === "pending") return record.markdown;
  const edited = record.status === "edited" && record.editedMarkdown !== null;
  return briefOutboxMarkdown(edited ? record.editedMarkdown! : record.markdown, {
    status: record.status,
    reason: record.reason,
    at: record.verdictAt,
    edited
  });
}
