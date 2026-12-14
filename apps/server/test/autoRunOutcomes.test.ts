import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { approveReviewItem } from "../src/distill.js";
import { HubDatabase } from "../src/db.js";
import { LayeredContextStore } from "@luka-ai-hub/core";
import type { AutoRunRecord } from "../src/autoRun/ledger.js";
import type { QuotaReading } from "../src/autoRun/quota.js";
import { cohortReport } from "../src/autoRun/usageReport.js";
import { detectAutoRunRetroCandidate, syncAutoRunOutcomeToRetro } from "../src/retro.js";

/** ADR 0032 slice 5 (R11/R12): outcome joins, K14 yield, smoothed precision, exposure, retro link. */

const dbs: HubDatabase[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outcomes-"));
  dirs.push(dir);
  const brainDir = path.join(dir, "brain");
  const repoDir = path.join(dir, "repo");
  fs.mkdirSync(brainDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(path.join(repoDir, "AGENTS.md"), "# Repo rules\n", "utf8");
  fs.writeFileSync(path.join(repoDir, "docs-lessons.md"), "# Lessons\n", "utf8");
  const db = new HubDatabase(path.join(dir, "hub.sqlite"));
  dbs.push(db);
  const ws = db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: repoDir, kind: "repo" });
  return { db, ws, dir, brainDir, repoDir };
}

function qReading(at: string, weekUsed: number, weekReset = "2026-12-20T00:00:00Z", fiveHourUsed = 0.1, fiveHourReset = "2026-12-09T15:00:00Z"): QuotaReading {
  return {
    at,
    group: "Gemini Models",
    headroom: 1 - Math.max(weekUsed, fiveHourUsed),
    limiting: "week",
    windows: [
      { window: "week", usedFraction: weekUsed, resetsAt: weekReset },
      { window: "5h", usedFraction: fiveHourUsed, resetsAt: fiveHourReset }
    ]
  };
}

function makeRun(over: Partial<AutoRunRecord> & { id: string; slot: number; findingId: number; title?: string }): AutoRunRecord {
  return {
    id: over.id,
    slot: over.slot,
    finding: { id: over.findingId, fence: 1, title: over.title ?? "Fix thing", route: "/" },
    startedAt: over.startedAt ?? "2026-12-01T10:00:00.000Z",
    status: over.status ?? "merged",
    model: "gemini-4-hydrogen",
    effort: "high",
    ...over
  };
}

describe("auto-run outcome join, K14 and retro link (ADR 0032 slice 5)", () => {
  it("joins lifecycle stages, merge SHA, revert, exposures, active owner time and day-14 verdict onto one finding", () => {
    const { db } = setup();
    const t0 = new Date("2026-12-01T10:00:00.000Z");
    const f = db.findings.observe(
      {
        source: "luka",
        journey: "/thread",
        action: "composer overflows on phone",
        stateClass: "any",
        invariant: "friction",
        title: "Composer overflows at 390 px",
        route: "/thread",
        evidence: "Luka: composer clipped",
        proofKind: "browser",
        impact: 4,
        confidence: 5,
        effort: 2
      },
      t0
    ).finding;

    // Attempt 1 held on size.
    const r1 = makeRun({
      id: "a1-20261201-hold01",
      slot: 1,
      findingId: f.id,
      status: "held",
      startedAt: "2026-12-01T10:05:00.000Z",
      finishedAt: "2026-12-01T10:20:00.000Z",
      reasons: ["Changes 350 production lines (limit 300)."],
      usage: { turns: [], total: { input: 200_000, output: 30_000, thinking: 8_000, cacheRead: 1_000_000 }, toolCalls: 60 },
      quota: { before: qReading("2026-12-01T10:05:00.000Z", 0.1), after: qReading("2026-12-01T10:20:00.000Z", 0.12) }
    });
    db.outcomes.syncRun(r1, f, new Date(r1.finishedAt!));

    // Attempt 2 proved, reviewed, merged.
    const r2 = makeRun({
      id: "a2-20261201-merg02",
      slot: 2,
      findingId: f.id,
      status: "merged",
      startedAt: "2026-12-01T11:00:00.000Z",
      finishedAt: "2026-12-01T11:15:00.000Z",
      prUrl: "https://github.com/kljajic-luka/luka-hub/pull/99",
      mergeCommit: "deadbeef1234567890",
      diff: { lines: 42, files: 2, productionLines: 20, productionFiles: 1 },
      proof: {
        status: "proved",
        at: "2026-12-01T11:10:00.000Z",
        base: "base000",
        head: "head111",
        receipt: {
          kind: "qa-script",
          invariant: "Composer fits at 390 px",
          base: "base000",
          head: "head111",
          redCommit: "red000",
          files: ["apps/web/test/qa/composer.mjs"],
          proofHash: "ph",
          envHash: "eh",
          baseResult: [{ name: "overflow", status: "failed", message: "overflow" }],
          headResult: [{ name: "overflow", status: "passed" }],
          controls: { base: [{ name: "ctrl", status: "passed" }], head: [{ name: "ctrl", status: "passed" }] },
          durationMs: 12000
        }
      },
      review: {
        status: "approved",
        head: "head111",
        at: "2026-12-01T11:13:00.000Z",
        usage: { input: 14_000, output: 1_200, cacheRead: 20_000, durationMs: 4500 }
      },
      usage: { turns: [], total: { input: 120_000, output: 18_000, thinking: 5_000, cacheRead: 900_000 }, toolCalls: 32 },
      quota: { before: qReading("2026-12-01T11:00:00.000Z", 0.2), after: qReading("2026-12-01T11:15:00.000Z", 0.23) },
      claudeQuota: { before: qReading("2026-12-01T11:12:00.000Z", 0.3, "2026-12-07T00:00:00Z"), after: qReading("2026-12-01T11:14:00.000Z", 0.31, "2026-12-07T00:00:00Z") }
    });
    db.outcomes.syncRun(r2, f, new Date(r2.finishedAt!));
    db.outcomes.recordAttention(r2.id, 90_000, new Date("2026-12-01T11:20:00.000Z"));
    // Exposure before merge does not count; exposure after merge counts and obeys cooldown.
    expect(db.outcomes.recordExposure({ route: "/thread", surface: "thread" }, new Date("2026-12-01T10:30:00.000Z"))).toBe(0);
    expect(db.outcomes.recordExposure({ route: "/thread", surface: "thread" }, new Date("2026-12-02T10:00:00.000Z"))).toBe(1);
    expect(db.outcomes.recordExposure({ route: "/thread", surface: "thread" }, new Date("2026-12-02T10:05:00.000Z"))).toBe(0);
    expect(db.outcomes.recordExposure({ route: "/thread", surface: "thread" }, new Date("2026-12-03T10:00:00.000Z"))).toBe(1);

    // Day-14 verdict kept & noticed.
    const rated = db.outcomes.recordVerdict({
      findingId: f.id,
      verdict: "kept_noticed",
      via: "brief",
      activeMs: 30_000,
      now: new Date("2026-12-16T07:15:00.000Z")
    })!;
    expect(rated.stage).toBe("kept_noticed");
    expect(rated.exposures).toBe(2);
    expect(rated.activeOwnerMs).toBe(120_000);
    expect(rated.qgPoints).toBe(3);
    expect(rated.qcPoints).toBe(1);
    expect(db.outcomes.events(r2.id).map((e) => e.stage)).toEqual([
      "selected",
      "reproduced",
      "fixed",
      "proved",
      "reviewed",
      "merged",
      "exposure",
      "exposure",
      "kept_noticed"
    ]);

    // Later revert joined onto the same finding removes K14 credit and marks negative.
    db.outcomes.syncRun(
      { ...r2, revert: { status: "merged", at: "2026-12-17T08:00:00.000Z", prUrl: "https://github.com/x/y/pull/100", mergeCommit: "rev111" } },
      f,
      new Date("2026-12-17T08:00:00.000Z")
    );
    const joined = db.outcomes.forFinding(f.id);
    expect(joined).toHaveLength(2);
    expect(joined[0].revertCommit).toBe("rev111");
    expect(joined[0].stage).toBe("reverted");

    const summary = db.outcomes.cohortSummary(new Date("2026-12-18T00:00:00.000Z"));
    expect(summary.k14.confirmed).toBe(0);
    expect(summary.k14.revertedOrDisliked).toBe(1);
    expect(summary.k14.matureLabeled).toBe(1);
    // All attempts' costs still sum into cohort totals (2 + 3 = 5 Google weekly pts, 2 min owner time).
    expect(summary.costs.qgKnownPoints).toBe(5);
    expect(summary.costs.qcKnownPoints).toBe(1);
    expect(summary.costs.activeOwnerMinutes).toBe(2);
    expect(summary.costs.qgPerK14).toBeNull();
  });

  it("keeps censored (<14d) and unseen (not_seen / unrated) findings separate from confirmed negatives in K14 and smoothed precision", () => {
    const { db } = setup();
    const base = new Date("2026-12-01T00:00:00.000Z");
    const addMerged = (action: string, mergedAt: string, verdict?: "kept_noticed" | "kept_unnoticed" | "undo_dislike" | "not_seen", runOpts: Partial<AutoRunRecord> = {}) => {
      const f = db.findings.observe(
        {
          source: "qa-kit",
          journey: "/",
          action,
          stateClass: "any",
          invariant: "http-4xx",
          title: action,
          route: "/",
          evidence: "404",
          proofKind: "vitest",
          impact: 3,
          confidence: 5,
          effort: 2
        },
        base
      ).finding;
      const runId = `a1-${action}`;
      db.outcomes.syncRun(
        makeRun({
          id: runId,
          slot: 1,
          findingId: f.id,
          startedAt: mergedAt,
          finishedAt: mergedAt,
          status: "merged",
          mergeCommit: `sha-${action}`,
          usage: { turns: [], total: { input: 50_000, output: 10_000, thinking: 0, cacheRead: 0 }, toolCalls: 20 },
          quota: { before: qReading(mergedAt, 0.1), after: qReading(mergedAt, 0.12) },
          ...runOpts
        }),
        f,
        new Date(mergedAt)
      );
      if (verdict) db.outcomes.recordVerdict({ findingId: f.id, runId, verdict, via: "brief", now: new Date(mergedAt) });
      return { f, runId };
    };

    // 1. Mature, confirmed kept & noticed (>= 14d).
    addMerged("f-confirmed", "2026-12-01T10:00:00.000Z", "kept_noticed");
    // 2. Mature, kept but no difference noticed -> confirmed negative.
    addMerged("f-nodiff", "2026-12-01T10:00:00.000Z", "kept_unnoticed");
    // 3. Mature, haven't seen yet -> unknown at maturity, NOT negative.
    addMerged("f-notseen", "2026-12-01T10:00:00.000Z", "not_seen");
    // 4. Mature, unrated -> unknown at maturity, NOT negative.
    addMerged("f-unrated", "2026-12-01T10:00:00.000Z");
    // 5. Immature (< 14d), even if noticed early -> pending censored.
    addMerged("f-immature", "2026-12-10T10:00:00.000Z", "kept_noticed");
    // 6. Empty slot requested -> counts in requested slots denominator as 0 K14.
    db.outcomes.recordSlotRequest({ batchId: "b1", slot: 1, outcome: "empty_queue", at: new Date("2026-12-12T00:00:00.000Z") });
    db.outcomes.recordSlotRequest({ batchId: "b1", slot: 2, outcome: "started", runId: "a1-f-confirmed", at: new Date("2026-12-01T10:00:00.000Z") });

    const now = new Date("2026-12-16T12:00:00.000Z");
    const summary = db.outcomes.cohortSummary(now);
    expect(summary.k14.confirmed).toBe(1);
    expect(summary.k14.matureLabeled).toBe(2); // only f-confirmed and f-nodiff!
    expect(summary.k14.unknownMature).toBe(2); // f-notseen and f-unrated
    expect(summary.k14.notSeenMature).toBe(1);
    expect(summary.k14.lowerBound).toBe(1);
    expect(summary.k14.upperBound).toBe(3); // 1 + 2 unknownMature
    expect(summary.k14.pendingCensored).toBe(1);
    expect(summary.k14.earlyNoticed).toBe(1);
    // Smoothed precision = (1 + 1) / (2 + 2) = 0.5 (not diluted by censored or unseen).
    expect(summary.k14.smoothedNumerator).toBe(2);
    expect(summary.k14.smoothedDenominator).toBe(4);
    expect(summary.k14.smoothedPrecision).toBe(0.5);
    expect(summary.slots).toEqual({ requested: 2, started: 1, emptyQueue: 1, skipped: 0 });
    expect(summary.yield.k14PerRequestedSlot).toBe(0.5);
    expect(cohortReport(summary)).toContain("K14 kept & noticed: 1 confirmed (1..3 mature bounds)");

    // Partial reversal override turns f-confirmed into reverted immediately and updates tombstone.
    const rev = db.outcomes.recordVerdict({
      findingId: 1,
      verdict: "kept_unnoticed",
      partialReversal: true,
      reason: "Had to undo part of it manually",
      via: "override",
      now
    })!;
    expect(rev.partialReversal).toBe(true);
    expect(rev.stage).toBe("reverted");
    expect(db.findings.get(1)?.status).toBe("reverted");
    const afterOverride = db.outcomes.cohortSummary(now);
    expect(afterOverride.k14.confirmed).toBe(0);
    expect(afterOverride.k14.revertedOrDisliked).toBe(1);
  });

  it("treats quota reset epochs honestly as unknown in cohort denominators", () => {
    const { db } = setup();
    const f = db.findings.observe(
      { source: "luka", journey: "/", action: "reset test", stateClass: "any", invariant: "friction", title: "Reset test", route: "/", evidence: "x", proofKind: "vitest", impact: 3, confidence: 5, effort: 1 },
      new Date("2026-12-01T00:00:00.000Z")
    ).finding;
    db.outcomes.syncRun(
      makeRun({
        id: "a1-reset",
        slot: 1,
        findingId: f.id,
        startedAt: "2026-12-01T10:00:00.000Z",
        finishedAt: "2026-12-01T10:20:00.000Z",
        status: "merged",
        mergeCommit: "abc",
        usage: { turns: [], total: { input: 50_000, output: 10_000, thinking: 0, cacheRead: 0 }, toolCalls: 10 },
        // Used went UP 0.10 -> 0.15, but weekly reset_time jumped a week!
        quota: {
          before: qReading("2026-12-01T10:00:00.000Z", 0.1, "2026-12-01T10:10:00.000Z"),
          after: qReading("2026-12-01T10:20:00.000Z", 0.15, "2026-12-08T10:10:00.000Z")
        }
      }),
      f,
      new Date("2026-12-01T10:20:00.000Z")
    );
    db.outcomes.recordVerdict({ findingId: f.id, runId: "a1-reset", verdict: "kept_noticed", via: "brief", now: new Date("2026-12-16T10:00:00.000Z") });
    const row = db.outcomes.get("a1-reset")!;
    expect(row.qgStatus).toBe("reset");
    expect(row.qgPoints).toBeNull();
    const summary = db.outcomes.cohortSummary(new Date("2026-12-16T10:00:00.000Z"));
    expect(summary.costs.qgStatus).toBe("unknown");
    expect(summary.costs.qgPerK14).toBeNull();
    expect(summary.costs.googleTokens.input).toBe(50_000);
  });

  it("surfaces repeated holds and reverts into the retro review queue without editing repo files", async () => {
    const { db, ws, brainDir, repoDir } = setup();
    const f = db.findings.observe(
      { source: "qa-kit", journey: "/?autoRuns=1", action: "load", stateClass: "phone", invariant: "no-horizontal-overflow", title: "Sheet overflows at 320px", route: "/?autoRuns=1", evidence: "scrollWidth > innerWidth", proofKind: "browser", impact: 3, confidence: 4, effort: 2 },
      new Date("2026-12-09T09:00:00.000Z")
    ).finding;

    // 1st hold -> not yet repeated.
    db.outcomes.syncRun(
      makeRun({ id: "a1-h1", slot: 1, findingId: f.id, status: "held", finishedAt: "2026-12-09T09:10:00.000Z", reasons: ["Could not pass QA script"] }),
      f,
      new Date("2026-12-09T09:10:00.000Z")
    );
    expect(syncAutoRunOutcomeToRetro({ db, workspaceId: ws.id, findingId: f.id, runId: "a1-h1" })).toBeNull();

    // 2nd hold -> surfaces one candidate item to review_items without touching AGENTS.md.
    db.outcomes.syncRun(
      makeRun({
        id: "a2-h2",
        slot: 2,
        findingId: f.id,
        status: "held",
        finishedAt: "2026-12-09T09:30:00.000Z",
        breach: { stage: "agent", limit: "tools", ceiling: 200, used: 201, at: "2026-12-09T09:29:00.000Z", triage: "held", why: "hit tool limit" }
      }),
      f,
      new Date("2026-12-09T09:30:00.000Z")
    );
    const created = syncAutoRunOutcomeToRetro({ db, workspaceId: ws.id, findingId: f.id, runId: "a2-h2" });
    expect(created).not.toBeNull();
    expect(created!.kind).toBe("lesson");
    expect(created!.status).toBe("pending");
    expect(created!.payload).toMatchObject({ source: "retro", autoRunOutcome: true, findingId: f.id });
    // Idempotent: syncing again does not duplicate.
    expect(syncAutoRunOutcomeToRetro({ db, workspaceId: ws.id, findingId: f.id, runId: "a2-h2" })).toBeNull();
    // Repo files were NOT mutated automatically.
    expect(fs.readFileSync(path.join(repoDir, "AGENTS.md"), "utf8")).toBe("# Repo rules\n");

    // Approving an auto-run outcome retro item without a live worktree succeeds cleanly in SQLite.
    const store = new LayeredContextStore({ brainDir, projectDir: repoDir });
    const approved = await approveReviewItem({ db, store, workspace: ws, itemId: created!.id });
    expect(approved.item.status).toBe("approved");
    expect(approved.written).toMatchObject({ pendingCommit: true });

    // Revert candidate also detected cleanly.
    const revertedCandidate = detectAutoRunRetroCandidate({
      findingId: f.id,
      journey: f.journey,
      title: f.title,
      findingOutcomes: [
        { ...db.outcomes.get("a2-h2")!, status: "merged", revertStatus: "merged", revertCommit: "rev123", mergeCommit: "m123" }
      ]
    });
    expect(revertedCandidate?.kind).toBe("revert");
  });

  it("excludes clean no-change runs from repeat-hold and journey-hold retro candidates and deduplicates pending journey_hold items", () => {
    const { db, ws } = setup();
    const f4 = db.findings.observe(
      { source: "luka", journey: "/thread", action: "no auto runs work", stateClass: "any", invariant: "friction", title: "no auto runs work on antigravity", route: "/thread", evidence: "x", proofKind: "vitest", impact: 4, confidence: 5, effort: 3 },
      new Date("2026-12-13T18:00:00.000Z")
    ).finding;
    const f5 = db.findings.observe(
      { source: "luka", journey: "/thread", action: "other thread issue", stateClass: "any", invariant: "friction", title: "Other thread issue", route: "/thread", evidence: "x", proofKind: "vitest", impact: 4, confidence: 5, effort: 3 },
      new Date("2026-12-13T18:01:00.000Z")
    ).finding;

    // Two clean no-change holds on F4 must NOT generate a retro lesson.
    for (const [id, at] of [["claude-nc-1", "2026-12-13T18:47:00.000Z"], ["claude-nc-2", "2026-12-13T20:03:00.000Z"]] as const) {
      db.outcomes.syncRun(
        makeRun({ id, slot: 9, findingId: f4.id, status: "held", finishedAt: at, reasons: ["The agent found nothing to change."] }),
        f4,
        new Date(at)
      );
      expect(syncAutoRunOutcomeToRetro({ db, workspaceId: ws.id, findingId: f4.id, runId: id })).toBeNull();
    }

    // Real holds on two distinct findings on /thread produce at most ONE pending journey_hold item.
    db.outcomes.syncRun(makeRun({ id: "a1-real-1", slot: 1, findingId: f4.id, status: "held", finishedAt: "2026-12-13T20:10:00.000Z", reasons: ["Checks failed"] }), f4, new Date("2026-12-13T20:10:00.000Z"));
    db.outcomes.syncRun(makeRun({ id: "a1-real-2", slot: 1, findingId: f5.id, status: "held", finishedAt: "2026-12-13T20:20:00.000Z", reasons: ["Checks failed"] }), f5, new Date("2026-12-13T20:20:00.000Z"));
    const firstJourney = syncAutoRunOutcomeToRetro({ db, workspaceId: ws.id, findingId: f5.id, runId: "a1-real-2" });
    expect(firstJourney).not.toBeNull();
    const f6 = db.findings.observe(
      { source: "luka", journey: "/thread", action: "third thread issue", stateClass: "any", invariant: "friction", title: "Third thread issue", route: "/thread", evidence: "x", proofKind: "vitest", impact: 4, confidence: 5, effort: 3 },
      new Date("2026-12-13T20:25:00.000Z")
    ).finding;
    db.outcomes.syncRun(makeRun({ id: "a1-real-3", slot: 1, findingId: f6.id, status: "held", finishedAt: "2026-12-13T20:30:00.000Z", reasons: ["Checks failed"] }), f6, new Date("2026-12-13T20:30:00.000Z"));
    expect(syncAutoRunOutcomeToRetro({ db, workspaceId: ws.id, findingId: f6.id, runId: "a1-real-3" })).toBeNull();
  });
});
