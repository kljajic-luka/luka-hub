import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_RESEARCH_AREAS, researchDay, type ResearchBlock } from "./block.js";
import { briefForPrompt, composeResearchPrompt } from "./contract.js";
import type { ResearchDrop, ResearchStatusFile, ResearchWakeKind } from "./drop.js";
import { hasLedgers, LIBRARY, ledgerPrefixesIn, pickLedgerPrefix, writeReportFolder } from "./library.js";
import type { ResearchRunPatch, ResearchRunRecord, ResearchRunStore, ResearchWake } from "./store.js";

/**
 * A research run's life cycle (ADR 0044, "How a run works"):
 * Wake A starts it, Wake B goes out at +15 minutes and every 10 after while Gemini
 * researches, and the hub reads `status.json` on every tick. Nothing started 10 minutes
 * after Wake A, or no report 90 minutes after it, fails the run. Every timer is a
 * timestamp in `research_runs`, so a restarted hub carries on where it stopped.
 */

export type ResearchEvent = "sent" | "researching" | "ready" | "failed";

export interface ResearchRepo {
  /** The repo's checkout, read only: its area list, ledgers and brief. */
  root: string;
  name: string;
}

export interface ResearchServiceOptions {
  store: ResearchRunStore;
  drop: ResearchDrop;
  /** Landed folders wait here (`.hub/research/<run id>/<folder>`) for slice 2's docs PR. */
  stagingDir: string;
  repoFor: (workspaceId: string) => ResearchRepo | null;
  /** `buildBrief` from `ops/research/research.mjs` for a repo root. */
  buildBrief?: (repoRoot: string) => Promise<string>;
  onChange?: (run: ResearchRunRecord, event: ResearchEvent) => void;
  now?: () => number;
  tickMs?: number;
  collectFirstMs?: number;
  collectEveryMs?: number;
  /** Nothing started this long after Wake A: failed (default 10 minutes). */
  startTimeoutMs?: number;
  /** No report this long after Wake A: failed (default 90 minutes). */
  timeoutMs?: number;
  log?: (message: string) => void;
}

const MINUTE = 60_000;

export class ResearchService {
  private readonly now: () => number;
  private readonly collectFirstMs: number;
  private readonly collectEveryMs: number;
  private readonly startTimeoutMs: number;
  private readonly timeoutMs: number;
  private readonly tickMs: number;
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;

  constructor(private readonly opts: ResearchServiceOptions) {
    this.now = opts.now ?? (() => Date.now());
    this.collectFirstMs = opts.collectFirstMs ?? 15 * MINUTE;
    this.collectEveryMs = Math.max(MINUTE, opts.collectEveryMs ?? 10 * MINUTE);
    this.startTimeoutMs = opts.startTimeoutMs ?? 10 * MINUTE;
    this.timeoutMs = opts.timeoutMs ?? 90 * MINUTE;
    this.tickMs = Math.max(1_000, opts.tickMs ?? MINUTE);
  }

  /** The repo's area list (`docs/research/README.md`), or the hub's when it has none yet. */
  areasFor(workspaceId: string): string[] {
    const repo = this.opts.repoFor(workspaceId);
    const readme = repo ? path.join(repo.root, LIBRARY, "README.md") : null;
    if (readme && fs.existsSync(readme)) {
      const areas = parseAreaTable(fs.readFileSync(readme, "utf8"));
      if (areas.length > 0) return areas;
    }
    return [...DEFAULT_RESEARCH_AREAS];
  }

  list(threadId: string): ResearchRunRecord[] {
    return this.opts.store.listForThread(threadId);
  }

  get(id: string): ResearchRunRecord | null {
    return this.opts.store.get(id);
  }

  updateMeta(id: string, patch: ResearchRunPatch): ResearchRunRecord | null {
    return this.opts.store.update(id, patch, iso(this.now()));
  }

  weeklyRunCount(): number {
    return this.opts.store.countSince(startOfIsoWeekUtc(this.now()));
  }

  /** Why runs can't be sent right now (the webhook setting), or null when they can. */
  get problem(): string | null {
    return this.opts.drop.problem;
  }

  /**
   * Wakes the bot with `research-check`: it reports whether it can commit to `hub-drop`
   * and is signed in to Gemini, without starting any research. Read it with `readCheck`.
   */
  async startCheck(): Promise<{ id: string; ok: boolean; error: string | null }> {
    const nowMs = this.now();
    const id = `check-${researchDay(new Date(nowMs))}-${randomBytes(3).toString("hex")}`;
    const problem = this.opts.drop.problem;
    if (problem) return { id, ok: false, error: problem };
    try {
      await this.opts.drop.wakeCheck(id);
      return { id, ok: true, error: null };
    } catch (err) {
      this.log(`connection check ${id}: wake failed: ${message(err)}`);
      return { id, ok: false, error: message(err) };
    }
  }

  /** The bot's answer to a check: null while it has written nothing. */
  async readCheck(id: string): Promise<{ ok: true; status: ResearchStatusFile } | { ok: false; reason: string } | null> {
    if (!/^check-[A-Za-z0-9-]+$/.test(id)) throw new Error(`Invalid connection check id: ${id}`);
    return this.opts.drop.readStatus(id);
  }

  /**
   * Re-checks `status.json` and, if not done yet, wakes the Gemini Grok Bot again
   * (`research-collect` when a chat URL / researching state exists, else `research-start`).
   */
  async collectAgain(id: string): Promise<ResearchRunRecord> {
    const existing = this.opts.store.get(id);
    if (!existing) throw new Error(`Unknown research run: ${id}`);
    if (existing.status === "ready") return existing;

    const read = await this.opts.drop.readStatus(existing.id).catch(() => null);
    const status = read?.ok && (!read.status.requestId || read.status.requestId === existing.id) ? read.status : null;
    if (status?.state === "done") {
      await this.land(existing, status.chatUrl, status.note);
      const refreshed = this.opts.store.get(existing.id);
      if (refreshed?.status === "ready") return refreshed;
    }

    const kind: ResearchWakeKind = existing.chatUrl || existing.researchSeenAt ? "research-collect" : "research-start";
    const problem = this.opts.drop.problem;
    if (problem) return this.fail(existing, notSent(problem));
    const repo = this.opts.repoFor(existing.workspaceId);
    const parentChatUrl = kind === "research-start" && existing.parent ? this.parentChatUrl(existing.parent, repo) : null;
    let current = existing;
    if (kind === "research-start" && !existing.wakes.some((w) => w.ok)) {
      // The bot never got this run: rebuild the prompt with today's brief and (re)write request.md.
      const brief = await this.briefFor(repo);
      current =
        this.opts.store.update(
          existing.id,
          { sentPrompt: composeResearchPrompt(existing.agentPrompt, brief), briefIncluded: Boolean(brief) },
          iso(this.now())
        ) ?? existing;
      try {
        await this.opts.drop.writeRequest(current, { workspaceName: repo?.name, parentChatUrl });
      } catch (err) {
        return this.fail(current, `Couldn't write the request to hub-drop: ${message(err)}`);
      }
    }
    const wake = await this.wake(kind, current, { parentChatUrl });
    const nowMs = this.now();
    if (!wake.ok) {
      return this.fail(
        this.opts.store.update(existing.id, { wakes: [...existing.wakes, wake] }, iso(nowMs)) ?? existing,
        `Couldn't wake the Gemini Grok Bot: ${wake.error}`
      );
    }
    const nextStatus = kind === "research-collect" ? "researching" : "sent";
    const nextCollectMs = kind === "research-collect" ? this.collectEveryMs : this.collectFirstMs;
    const updated =
      this.opts.store.update(
        existing.id,
        {
          status: nextStatus,
          error: null,
          finishedAt: null,
          retryAnchorAt: iso(nowMs),
          startedAt: existing.startedAt ?? iso(nowMs),
          nextCollectAt: iso(nowMs + nextCollectMs),
          wakes: [...existing.wakes, wake]
        },
        iso(nowMs)
      ) ?? existing;
    this.opts.onChange?.(updated, nextStatus);
    return updated;
  }

  /** Wake A: write the request, wake the bot. A failed wake fails the run visibly. */
  async submit(input: {
    block: ResearchBlock;
    threadId: string | null;
    workspaceId: string;
    messageId: string | null;
    sentBy: string;
  }): Promise<ResearchRunRecord> {
    const { block } = input;
    const repo = this.opts.repoFor(input.workspaceId);
    const brief = await this.briefFor(repo);
    const nowMs = this.now();
    const id = `${researchDay(new Date(nowMs))}-${block.topic.slice(0, 40)}-${randomBytes(3).toString("hex")}`;
    let run = this.opts.store.create(
      {
        id,
        threadId: input.threadId,
        workspaceId: input.workspaceId,
        messageId: input.messageId,
        sentBy: input.sentBy,
        depth: block.depth,
        title: block.title,
        area: block.area,
        topic: block.topic,
        parent: block.parent,
        agentPrompt: block.prompt,
        sentPrompt: composeResearchPrompt(block.prompt, brief),
        briefIncluded: Boolean(brief)
      },
      iso(nowMs)
    );
    const problem = this.opts.drop.problem;
    if (problem) return this.fail(run, notSent(problem));
    const parentChatUrl = block.parent ? this.parentChatUrl(block.parent, repo) : null;
    try {
      await this.opts.drop.writeRequest(run, { workspaceName: repo?.name, parentChatUrl });
    } catch (err) {
      return this.fail(run, `Couldn't write the request to hub-drop: ${message(err)}`);
    }
    const wake = await this.wake("research-start", run, { parentChatUrl });
    const sentAt = this.now();
    run =
      this.opts.store.update(
        run.id,
        { wakes: [wake], startedAt: iso(sentAt), nextCollectAt: iso(sentAt + this.collectFirstMs) },
        iso(sentAt)
      ) ?? run;
    if (!wake.ok) return this.fail(run, `Couldn't wake the Gemini Grok Bot: ${wake.error}`);
    this.opts.onChange?.(run, "sent");
    return run;
  }

  /** Resumes every unfinished run, then checks them each tick. */
  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass over the open runs; overlapping calls share the pass. */
  tick(): Promise<void> {
    if (this.ticking) return this.ticking;
    this.ticking = (async () => {
      for (const run of this.opts.store.listOpen()) {
        try {
          await this.advance(run);
        } catch (err) {
          this.log(`run ${run.id}: ${message(err)}`);
        }
      }
    })().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async advance(initial: ResearchRunRecord): Promise<void> {
    let run = initial;
    const nowMs = this.now();
    if (!run.startedAt) {
      // The hub stopped between creating the run and Wake A.
      if (nowMs - Date.parse(run.createdAt) >= this.startTimeoutMs) {
        this.fail(run, "The wake never went out (the hub stopped while sending).");
      }
      return;
    }

    let read: Awaited<ReturnType<ResearchDrop["readStatus"]>> = null;
    try {
      read = await this.opts.drop.readStatus(run.id);
    } catch (err) {
      this.log(`run ${run.id}: status.json unreadable for now: ${message(err)}`);
    }
    const status = read?.ok && (!read.status.requestId || read.status.requestId === run.id) ? read.status : null;
    if (read && !read.ok) this.log(`run ${run.id}: ${read.reason}`);

    if (status?.state === "failed") {
      this.fail(run, `The Gemini Grok Bot reported a failure: ${status.error ?? status.note ?? "no reason given"}`);
      return;
    }
    if (status?.state === "done") {
      if (await this.land(run, status.chatUrl, status.note)) return;
    } else if (status?.state === "researching") {
      const first = run.status === "sent";
      let planSeen = run.planSeen;
      let planText = run.planText;
      if (!planSeen || !planText) {
        const fetchedPlan = await this.opts.drop.readText(run.id, "plan.md").catch(() => null);
        if (fetchedPlan?.trim()) {
          planSeen = true;
          planText = fetchedPlan.trim();
        }
      }
      run =
        this.opts.store.update(
          run.id,
          {
            status: "researching",
            chatUrl: status.chatUrl ?? run.chatUrl,
            note: status.note ?? run.note,
            planSeen,
            ...(planText ? { planText } : {}),
            researchSeenAt: run.researchSeenAt ?? iso(nowMs)
          },
          iso(nowMs)
        ) ?? run;
      if (first) this.opts.onChange?.(run, "researching");
    }

    const anchorMs = Date.parse(run.retryAnchorAt ?? run.startedAt!);
    const sinceStart = nowMs - anchorMs;
    if (run.status === "sent" && sinceStart >= this.startTimeoutMs) {
      this.fail(run, `Nothing started ${Math.round(this.startTimeoutMs / MINUTE)} minutes after the Gemini Grok Bot was woken.`);
      return;
    }
    if (sinceStart >= this.timeoutMs) {
      this.fail(run, `The report was not done ${Math.round(this.timeoutMs / MINUTE)} minutes after the run started.`);
      return;
    }

    if (run.status === "researching" && run.nextCollectAt && nowMs >= Date.parse(run.nextCollectAt)) {
      const wake = await this.wake("research-collect", run);
      // A missed collect is tried again at the next slot; the timeout is the backstop.
      this.opts.store.update(
        run.id,
        { wakes: [...run.wakes, wake], nextCollectAt: iso(this.now() + this.collectEveryMs) },
        iso(this.now())
      );
    }
  }

  /** True when the run is settled (landed or failed); false to try again next tick. */
  private async land(run: ResearchRunRecord, chatUrl: string | null, note: string | null): Promise<boolean> {
    let report: string | null;
    let plan: string | null;
    let sources: string | null;
    let assets: Awaited<ReturnType<ResearchDrop["readAssets"]>>;
    try {
      report = await this.opts.drop.readText(run.id, "report.md");
      if (!report?.trim()) {
        this.log(`run ${run.id}: status.json says done but report.md is not there yet`);
        return false;
      }
      plan = await this.opts.drop.readText(run.id, "plan.md");
      sources = await this.opts.drop.readText(run.id, "sources.md");
      assets = await this.opts.drop.readAssets(run.id);
    } catch (err) {
      this.log(`run ${run.id}: could not read the report yet: ${message(err)}`);
      return false;
    }

    const nowMs = this.now();
    const finishedAt = iso(nowMs);
    const planText = plan?.trim() ? plan.trim() : run.planText;
    const current =
      this.opts.store.update(
        run.id,
        {
          chatUrl: chatUrl ?? run.chatUrl,
          note: note ?? run.note,
          ...(planText ? { planSeen: true, planText } : {})
        },
        finishedAt
      ) ?? run;
    try {
      const repo = this.opts.repoFor(run.workspaceId);
      const taken = [...(repo ? ledgerPrefixesIn(repo.root) : []), ...this.opts.store.ledgerPrefixes()];
      const prefix = pickLedgerPrefix(taken, run.area, run.topic);
      const result = writeReportFolder(path.join(this.opts.stagingDir, run.id), {
        run: current,
        day: researchDay(new Date(nowMs)),
        report,
        plan,
        sources,
        assets: assets.assets,
        assetsSkipped: assets.skipped,
        ledgerPrefix: prefix,
        finishedAt,
        dropRepo: this.opts.drop.repo
      });
      const landed = this.opts.store.update(
        run.id,
        {
          status: "ready",
          folder: result.folder,
          stagedPath: result.dir,
          ledgerPrefix: prefix,
          claimsCount: result.claims.ok ? result.claims.claims.length : 0,
          claimsError: result.claims.ok ? null : result.claims.reason,
          finishedAt,
          nextCollectAt: null
        },
        finishedAt
      );
      if (landed) this.opts.onChange?.(landed, "ready");
    } catch (err) {
      this.fail(current, `The report came back but could not be filed: ${message(err)}`);
    }
    return true;
  }

  /** The repo's library brief for the prompt, or null (no ledgers, or it failed to build). */
  private async briefFor(repo: ResearchRepo | null): Promise<string | null> {
    if (!repo || !this.opts.buildBrief || !hasLedgers(repo.root)) return null;
    try {
      return briefForPrompt(await this.opts.buildBrief(repo.root));
    } catch (err) {
      this.log(`brief for ${repo.name} failed, sending without it: ${message(err)}`);
      return null;
    }
  }

  private async wake(kind: ResearchWakeKind, run: ResearchRunRecord, extra: { parentChatUrl?: string | null } = {}): Promise<ResearchWake> {
    const at = iso(this.now());
    try {
      await this.opts.drop.wake(kind, run, extra);
      return { kind, at, ok: true };
    } catch (err) {
      this.log(`run ${run.id}: ${kind} wake failed: ${message(err)}`);
      return { kind, at, ok: false, error: message(err) };
    }
  }

  private fail(run: ResearchRunRecord, error: string): ResearchRunRecord {
    const at = iso(this.now());
    const failed = this.opts.store.update(run.id, { status: "failed", error, finishedAt: at, nextCollectAt: null }, at) ?? run;
    this.opts.onChange?.(failed, "failed");
    return failed;
  }

  /** The earlier report's Gemini chat: from its run here, else from its `run.json` in the repo. */
  private parentChatUrl(parent: string, repo: ResearchRepo | null): string | null {
    const known = this.opts.store.findByFolder(parent)?.chatUrl;
    if (known) return known;
    if (!repo) return null;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(repo.root, LIBRARY, parent, "run.json"), "utf8")) as { chat_url?: unknown };
      return typeof data.chat_url === "string" ? data.chat_url : null;
    } catch {
      return null;
    }
  }

  private log(text: string): void {
    this.opts.log?.(`[research] ${text}`);
  }
}

/** Area words from the `| Area |` table (same rule as `parseAreas` in `ops/research/research.mjs`). */
export function parseAreaTable(readme: string): string[] {
  const areas: string[] = [];
  let inTable = false;
  for (const line of readme.split("\n")) {
    if (!line.startsWith("|")) {
      inTable = false;
      continue;
    }
    const first = line.replace(/^\|/, "").split("|")[0]?.trim() ?? "";
    if (first === "Area") {
      inTable = true;
      continue;
    }
    const area = inTable ? /^`([a-z]+)`$/.exec(first)?.[1] : undefined;
    if (area) areas.push(area);
  }
  return areas;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function startOfIsoWeekUtc(nowMs: number): string {
  const d = new Date(nowMs);
  const diffToMonday = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMonday, 0, 0, 0, 0)).toISOString();
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A run stopped before anything left the hub: says so, and how to resend it. */
function notSent(problem: string): string {
  return `Not sent: ${problem}. Nothing was written to hub-drop and no Gemini usage was spent. Fix .env, relaunch Luka Hub, then tap Collect again to send this run.`;
}
