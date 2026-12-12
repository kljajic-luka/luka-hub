import fs from "node:fs/promises";
import path from "node:path";
import {
  BRAIN_PRIVATE_DIR,
  buildDigest,
  checkCoreCap,
  confirmedDir,
  digestWeek,
  isDigestTime,
  lintBrain,
  listBrainRecords,
  listCloudSafeTopics,
  listConfirmedRecords,
  listProvisionalRecords,
  loadBrainCore,
  parseCoreRecords,
  parseLessons,
  proposedText,
  renderLintReport,
  renderProvisionalRecord,
  replaceCoreLine,
  sanitizeMemoryText,
  type Digest,
  type DigestCard,
  type LintReport,
  type ProvisionalRecord,
  type RepoLesson,
  EVAL_RESULTS_DIR,
  HEALTH_REPORT_PATH,
  buildHealth,
  countLessons,
  healthLine,
  parseGradesJsonl,
  renderHealthReport,
  type HealthInput
} from "@luka-ai-hub/core";
import type { BrainCaptureService } from "./brainCapture.js";
import type { DigestAction, DigestFileChange } from "./brainDigestStore.js";
import type { HubDatabase } from "./db.js";

/**
 * The Sunday review of the brain (ADR 0042 decisions 8 and 10, ledger P06 and P12):
 *
 * - the read-only lint, once each Sunday, into `review/lint-report.md` (one commit);
 * - the Weekly Diff Digest on Home: at most 7 provisional records, one tap each to Accept,
 *   Edit or Drop, and Undo after. Accepting a cloud-safe REV or CON of a `core.md` record
 *   rewrites that core line (Luka's click is the approval decision 8 asks for).
 *
 * Writes into the brain only with `brainDir` and `write` both set (the live hub). Every write
 * goes through the capture service's queue, so a walk filing and a digest tap never collide.
 */

export const LINT_REPORT_PATH = "review/lint-report.md";
export const SUPERSEDED_DIR = "archive/superseded";
/** ADR 0042 decision 8: the whole review fits in 4 minutes a week. */
export const DIGEST_BUDGET_MINUTES = 4;

export interface BrainReviewOptions {
  db: HubDatabase;
  capture: BrainCaptureService;
  brainDir?: string;
  /** Write the lint report and digest actions into `brainDir`. Off by default. */
  write?: boolean;
  /** Repos whose `docs/LESSONS.md` the lint reads for promotion candidates. */
  repos?: () => Array<{ name: string; path: string }>;
  onBrainChanged?: () => void | Promise<void>;
  now?: () => Date;
}

export class BrainReviewError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export interface DigestDone {
  actionId: string;
  recordId: string;
  title: string;
  action: DigestAction;
  at: string;
  undone: boolean;
}

export interface DigestView extends Digest {
  /** Show it on Home by itself: Sunday from 6:00, with cards or with this week's work. */
  visible: boolean;
  writable: boolean;
  done: DigestDone[];
  lint?: Record<string, number>;
  openedAt?: string;
  finishedAt?: string;
  /** The Sunday 3-number health check as one line for Home (ADR 0042 decision 14). */
  health?: { line: string; alarm: boolean };
}

function titleOf(text: string | null): string {
  return (text && /^title:\s*(.+)$/m.exec(text)?.[1]?.replace(/^"|"$/g, "")) || "";
}

export class BrainReviewService {
  constructor(private readonly opts: BrainReviewOptions) {}

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  private get brainDir(): string | undefined {
    return this.opts.brainDir;
  }

  get writable(): boolean {
    return Boolean(this.opts.write && this.opts.brainDir);
  }

  // -------------------------------------------------------------------------
  // Lint

  private async repoLessons(): Promise<RepoLesson[]> {
    const out: RepoLesson[] = [];
    for (const repo of this.opts.repos?.() ?? []) {
      try {
        out.push(...parseLessons(repo.name, await fs.readFile(path.join(repo.path, "docs", "LESSONS.md"), "utf8")));
      } catch {
        // A repo without lessons has nothing to promote.
      }
    }
    return out;
  }

  async lint(): Promise<{ report: LintReport; markdown: string; written?: string }> {
    const brainDir = this.brainDir;
    if (!brainDir) throw new BrainReviewError(409, "No brain folder on this hub.");
    const now = this.now();
    const [core, topics, cloud, local, lessons] = await Promise.all([
      loadBrainCore(brainDir),
      listCloudSafeTopics(brainDir),
      listBrainRecords(brainDir, "cloud_safe"),
      listBrainRecords(brainDir, "local_only"),
      this.repoLessons()
    ]);
    // An over-cap core loads as "": the lint reads the file itself to say so.
    let coreText = core.text;
    if (!coreText && core.cap.overCap) coreText = await fs.readFile(path.join(brainDir, "core.md"), "utf8").catch(() => "");
    const report = lintBrain({
      now,
      core: coreText,
      topics: topics.topics,
      records: [...cloud.records, ...local.records],
      repoLessons: lessons
    });
    const markdown = renderLintReport(report);
    const health = renderHealthReport(await this.health());
    this.opts.db.brainDigest.markLinted(digestWeek(now), now.toISOString(), report.counts);
    if (!this.writable) return { report, markdown };
    await this.opts.capture.withBrain(async () => {
      for (const [rel, text] of [
        [LINT_REPORT_PATH, markdown],
        [HEALTH_REPORT_PATH, health]
      ] as const) {
        const abs = path.join(brainDir, rel);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, text, "utf8");
      }
      await this.opts.capture.commit([LINT_REPORT_PATH, HEALTH_REPORT_PATH], `brain: Sunday lint and health report (${digestWeek(now)})`);
    });
    return { report, markdown, written: LINT_REPORT_PATH };
  }

  /** Runs the lint once per week, on Sunday from 6:00. Returns true when it ran. */
  async lintIfDue(): Promise<boolean> {
    const now = this.now();
    if (!this.brainDir || !isDigestTime(now)) return false;
    if (this.opts.db.brainDigest.getWeek(digestWeek(now))?.lintAt) return false;
    await this.lint();
    return true;
  }

  // -------------------------------------------------------------------------
  // Health (ADR 0042 decision 14): zero-LLM, so it is cheap enough to compute on every view.

  private async repoLessonCounts(): Promise<Array<{ repo: string; count: number }>> {
    const out: Array<{ repo: string; count: number }> = [];
    for (const repo of this.opts.repos?.() ?? []) {
      try {
        out.push({ repo: repo.name, count: countLessons(await fs.readFile(path.join(repo.path, "docs", "LESSONS.md"), "utf8")) });
      } catch {
        // No lessons file, nothing to count.
      }
    }
    return out;
  }

  private async replayGrades(brainDir: string): Promise<Array<{ brain: boolean; at: string }>> {
    const root = path.join(brainDir, EVAL_RESULTS_DIR);
    const runs = await fs.readdir(root).catch(() => [] as string[]);
    const out: Array<{ brain: boolean; at: string }> = [];
    for (const run of runs) {
      const text = await fs.readFile(path.join(root, run, "grades.jsonl"), "utf8").catch(() => "");
      out.push(...parseGradesJsonl(text));
    }
    return out;
  }

  async health(): Promise<HealthInput> {
    const now = this.now();
    const brainDir = this.brainDir;
    let brainTexts: string[] = [];
    let grades: Array<{ brain: boolean; at: string }> = [];
    if (brainDir) {
      const [core, topics] = await Promise.all([loadBrainCore(brainDir), listCloudSafeTopics(brainDir)]);
      brainTexts = [core.text, ...topics.topics.map((t) => t.body)];
      grades = await this.replayGrades(brainDir);
    }
    return buildHealth({
      now,
      sessions: this.opts.db.recentSessionCorrections(),
      grades,
      brainTexts,
      hits: this.opts.db.brainHits.list(),
      weeks: this.opts.db.brainDigest.recentWeeks(4),
      lessons: await this.repoLessonCounts()
    });
  }

  // -------------------------------------------------------------------------
  // Digest

  private async readDigest(max?: number): Promise<{ digest: Digest; records: ProvisionalRecord[] }> {
    const brainDir = this.brainDir!;
    const now = this.now();
    const [core, pc, pl, cc, cl] = await Promise.all([
      loadBrainCore(brainDir),
      listProvisionalRecords(brainDir, "cloud_safe"),
      listProvisionalRecords(brainDir, "local_only"),
      listConfirmedRecords(brainDir, "cloud_safe"),
      listConfirmedRecords(brainDir, "local_only")
    ]);
    const records = [...pc.records, ...pl.records];
    const digest = buildDigest({ now, records, core: parseCoreRecords(core.text), confirmed: [...cc.records, ...cl.records], max });
    return { digest, records };
  }

  async view(opts: { force?: boolean } = {}): Promise<DigestView> {
    const now = this.now();
    const week = digestWeek(now);
    const store = this.opts.db.brainDigest;
    const done: DigestDone[] = store.listActions(week).map((a) => ({
      actionId: a.id,
      recordId: a.recordId,
      title: titleOf(a.files.find((f) => f.after)?.after ?? null) || titleOf(a.files[0]?.before ?? null) || a.recordId,
      action: a.action,
      at: a.createdAt,
      undone: Boolean(a.undoneAt)
    }));
    const meta = store.getWeek(week);
    const h = await this.health().catch(() => null);
    const base = {
      writable: this.writable,
      done,
      ...(h ? { health: { line: healthLine(h), alarm: h.cusum.alarm || h.digest.tripped } } : {}),
      ...(meta?.lint ? { lint: meta.lint } : {}),
      ...(meta?.openedAt ? { openedAt: meta.openedAt } : {}),
      ...(meta?.finishedAt ? { finishedAt: meta.finishedAt } : {})
    };
    if (!this.brainDir) return { week, cards: [], waiting: 0, visible: false, ...base };
    const { digest } = await this.readDigest();
    const visible = Boolean(opts.force) || (isDigestTime(now) && (digest.cards.length > 0 || done.length > 0));
    return { ...digest, visible, ...base };
  }

  /** The cards were on screen: starts the week's 4-minute clock (kept from the first time). */
  markSeen(shown: number): void {
    const now = this.now();
    this.opts.db.brainDigest.markOpened(digestWeek(now), now.toISOString(), shown);
  }

  private requireWritable(): string {
    if (!this.writable) throw new BrainReviewError(409, "Writing into the brain is off on this hub.");
    return this.brainDir!;
  }

  private async findCard(id: string): Promise<{ card: DigestCard; record: ProvisionalRecord }> {
    // Every waiting record, not only the 7 shown: the list may have moved since it was on screen.
    const { digest, records } = await this.readDigest(Number.MAX_SAFE_INTEGER);
    const record = records.find((r) => r.id === id);
    if (!record) throw new BrainReviewError(404, "That record is no longer waiting.");
    const card = digest.cards.find((c) => c.id === id);
    if (!card) throw new BrainReviewError(404, "That record has expired.");
    return { card, record };
  }

  private async readMaybe(rel: string): Promise<string | null> {
    try {
      return await fs.readFile(path.join(this.brainDir!, rel), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  private async applyChanges(changes: DigestFileChange[], side: "before" | "after"): Promise<void> {
    for (const c of changes) {
      const abs = path.join(this.brainDir!, c.path);
      const text = c[side];
      if (text === null) {
        await fs.rm(abs, { force: true });
      } else {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, text, "utf8");
      }
    }
  }

  /** Accept (optionally with Luka's own wording), or Drop. One commit each. */
  async act(id: string, action: DigestAction, edit?: { statement?: string }): Promise<DigestView> {
    const brainDir = this.requireWritable();
    await this.opts.capture.withBrain(async () => {
      const { card, record } = await this.findCard(id);
      const changes: DigestFileChange[] = [];
      const before = await this.readMaybe(record.relPath);
      changes.push({ path: record.relPath, before, after: null });

      if (action !== "drop") {
        let statement = record.statement;
        if (action === "edit") {
          const clean = sanitizeMemoryText(edit?.statement ?? "");
          if (clean.hardReject) throw new BrainReviewError(400, "That text holds hidden characters. Type it again.");
          statement = clean.text.replace(/\s+/g, " ").trim().slice(0, 400);
          if (!statement) throw new BrainReviewError(400, "The new wording is empty.");
        }
        const confirmed: ProvisionalRecord = {
          ...record,
          status: "confirmed",
          statement,
          relPath: `${confirmedDir(record.sensitivity)}/${path.basename(record.relPath)}`
        };
        const target = record.resolution?.target;
        if (card.editsCore && target) {
          const coreBefore = await this.readMaybe("core.md");
          if (coreBefore === null) throw new BrainReviewError(409, "core.md is missing.");
          const { core: coreAfter } = replaceCoreLine(coreBefore, target, proposedText({ ...record, statement }), this.now());
          if (checkCoreCap(coreAfter).overCap) {
            throw new BrainReviewError(409, "core.md would go over its cap. Edit it shorter, or trim core.md first.");
          }
          changes.push({ path: "core.md", before: coreBefore, after: coreAfter });
          confirmed.supersedes = target;
        } else if (target && (record.resolution?.class === "REV" || record.resolution?.class === "CON")) {
          // The record it replaces moves to the archive, out of search and out of the digest.
          const all = [
            ...(await listConfirmedRecords(brainDir, "cloud_safe")).records,
            ...(await listConfirmedRecords(brainDir, "local_only")).records
          ];
          const old = all.find((r) => r.id === target);
          if (old) {
            const oldText = await this.readMaybe(old.relPath);
            const archived = `${old.sensitivity === "local_only" ? `${BRAIN_PRIVATE_DIR}/` : ""}${SUPERSEDED_DIR}/${path.basename(old.relPath)}`;
            changes.push({ path: old.relPath, before: oldText, after: null }, { path: archived, before: await this.readMaybe(archived), after: oldText });
            confirmed.supersedes = target;
          }
        }
        changes.push({ path: confirmed.relPath, before: await this.readMaybe(confirmed.relPath), after: renderProvisionalRecord(confirmed) });
      }

      await this.applyChanges(changes, "after");
      const verb = action === "drop" ? "drop" : "confirm";
      const commit = await this.opts.capture.commit(
        changes.map((c) => c.path),
        `brain: ${verb} ${record.id} in the Sunday digest${card.editsCore && action !== "drop" ? ` (core.md ${record.resolution?.target})` : ""}`
      );
      this.opts.db.brainDigest.addAction({
        week: digestWeek(this.now()),
        recordId: record.id,
        action,
        files: changes,
        ...(commit ? { commit } : {}),
        createdAt: this.now().toISOString()
      });
    });
    await this.opts.onBrainChanged?.();
    return this.afterChange();
  }

  /** Puts every file the action touched back as it was, in a commit of its own. */
  async undo(actionId: string): Promise<DigestView> {
    this.requireWritable();
    const store = this.opts.db.brainDigest;
    const action = store.getAction(actionId);
    if (!action) throw new BrainReviewError(404, "Unknown digest action.");
    if (action.undoneAt) return this.view();
    await this.opts.capture.withBrain(async () => {
      for (const c of action.files) {
        if ((await this.readMaybe(c.path)) !== c.after) {
          throw new BrainReviewError(409, `${c.path} changed since; undo it by hand.`);
        }
      }
      await this.applyChanges(action.files, "before");
      await this.opts.capture.commit(
        action.files.map((c) => c.path),
        `brain: undo ${action.action} of ${action.recordId} (Sunday digest)`
      );
      store.markUndone(actionId, this.now().toISOString());
    });
    await this.opts.onBrainChanged?.();
    return this.afterChange();
  }

  /** After a tap: the week is finished when no card is left (the clock for the 4-minute gate). */
  private async afterChange(): Promise<DigestView> {
    const view = await this.view({ force: true });
    const finishedAt = view.cards.length === 0 ? this.now().toISOString() : undefined;
    this.opts.db.brainDigest.markFinished(view.week, finishedAt ?? null);
    const { finishedAt: _old, ...rest } = view;
    return { ...rest, ...(finishedAt ? { finishedAt } : {}) };
  }
}
