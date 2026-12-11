import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { AutoRunner } from "../src/autoRun/runner.js";
import type { AutoRunRecord } from "../src/autoRun/ledger.js";
import { OutcomeStore } from "../src/autoRun/outcomes.js";
import { extractCiExecutions, mergeCiExecutions, percentile, summarizeThroughput } from "../src/autoRun/throughput.js";
import { cohortReport } from "../src/autoRun/usageReport.js";
import { HubDatabase } from "../src/db.js";
import { fakeReviewer, fakeShell, fakeTurn, pr, seedFindings, writes } from "./helpers/autoRunFakes.js";

/** ADR 0032 slice 6 (R10): train service/fix time, queue wait, CI job minutes, and saturation reporting. */

const dirs: string[] = [];
const dbs: HubDatabase[] = [];

function tmpDir(prefix = "throughput-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("CI billing extraction and throughput summary (R10)", () => {
  it("rounds GitHub Linux CheckRun durations up to whole billed minutes, ignores skipped, and dedupes retries on same head", () => {
    const snap = pr({
      statusCheckRollup: [
        {
          name: "verify",
          status: "COMPLETED",
          conclusion: "SUCCESS",
          startedAt: "2026-12-09T10:00:00.000Z",
          completedAt: "2026-12-09T10:01:01.000Z" // 61s -> 2 billed min
        },
        {
          name: "verify",
          status: "COMPLETED",
          conclusion: "SKIPPED",
          startedAt: "2026-12-09T10:02:00.000Z",
          completedAt: "2026-12-09T10:02:05.000Z"
        }
      ]
    });
    const first = extractCiExecutions(snap, "head-1", 70_000);
    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({ wallMs: 61_000, billedMinutes: 2, source: "check_run" });
    expect(first[1]).toMatchObject({ billedMinutes: 0, conclusion: "SKIPPED" });

    // Polling/re-reading same head+startedAt does not double-count.
    let timing = mergeCiExecutions(undefined, first, 70_000);
    timing = mergeCiExecutions(timing, first, 0);
    expect(timing.ciExecutions).toBe(2);
    expect(timing.ciBilledMinutes).toBe(2);

    // A second pushed head after rebase adds its own billed execution.
    const second = extractCiExecutions(
      pr({
        statusCheckRollup: [
          {
            name: "verify",
            status: "COMPLETED",
            conclusion: "SUCCESS",
            startedAt: "2026-12-09T10:05:00.000Z",
            completedAt: "2026-12-09T10:07:30.000Z" // 150s -> 3 billed min
          }
        ]
      }),
      "head-2",
      155_000
    );
    timing = mergeCiExecutions(timing, second, 155_000);
    expect(timing.ciExecutions).toBe(3);
    expect(timing.ciBilledMinutes).toBe(5);
    expect(timing.ciWallMs).toBe(61_000 + 5_000 + 150_000);
  });

  it("computes p50/p90 F, T, queue wait, CI projection, and saturation in OutcomeStore and usageReport", () => {
    const dir = tmpDir();
    const db = new HubDatabase(path.join(dir, "hub.sqlite"));
    dbs.push(db);
    const t0 = new Date("2026-12-01T10:00:00.000Z");

    const f1 = db.findings.observe(
      {
        source: "luka",
        journey: "/",
        action: "fix one",
        stateClass: "any",
        invariant: "friction",
        title: "Fix home banner",
        route: "/",
        evidence: "slow",
        proofKind: "vitest",
        impact: 4,
        confidence: 5,
        effort: 2
      },
      t0
    ).finding;
    const f2 = db.findings.observe(
      {
        source: "qa-kit",
        journey: "/thread",
        action: "fix two",
        stateClass: "any",
        invariant: "console-error",
        title: "Fix thread error",
        route: "/thread",
        evidence: "error",
        proofKind: "vitest",
        impact: 3,
        confidence: 5,
        effort: 2
      },
      t0
    ).finding;

    const runs: AutoRunRecord[] = [
      {
        id: "a1-r1",
        slot: 1,
        finding: { id: f1.id, fence: 1, title: f1.title, route: "/" },
        startedAt: "2026-12-01T10:00:00.000Z",
        finishedAt: "2026-12-01T10:09:00.000Z",
        status: "merged",
        mergeCommit: "m1",
        timing: {
          fixMs: 4 * 60_000,
          proofMs: 30_000,
          proofRuns: 1,
          trainWaitMs: 0,
          trainServiceMs: 5 * 60_000,
          ciWaitMs: 3 * 60_000,
          ciExecutions: 1,
          mainCiExecutions: 1,
          ciWallMs: 140_000,
          ciBilledMinutes: 3,
          publishAttempts: 1,
          maxQueueDepth: 1
        }
      },
      {
        id: "a2-r2",
        slot: 2,
        finding: { id: f2.id, fence: 1, title: f2.title, route: "/thread" },
        startedAt: "2026-12-01T10:00:00.000Z",
        finishedAt: "2026-12-01T10:22:00.000Z",
        status: "merged",
        mergeCommit: "m2",
        timing: {
          fixMs: 10 * 60_000,
          proofMs: 60_000,
          proofRuns: 2,
          trainWaitMs: 3 * 60_000,
          trainServiceMs: 9 * 60_000,
          ciWaitMs: 6 * 60_000,
          ciExecutions: 2,
          mainCiExecutions: 1,
          ciWallMs: 320_000,
          ciBilledMinutes: 6,
          publishAttempts: 1,
          maxQueueDepth: 2
        }
      }
    ];
    db.outcomes.syncRun(runs[0]!, f1, new Date(runs[0]!.finishedAt!));
    db.outcomes.syncRun(runs[1]!, f2, new Date(runs[1]!.finishedAt!));

    const summary = db.outcomes.cohortSummary(new Date("2026-12-02T10:00:00.000Z"));
    expect(summary.throughput.candidatesProduced).toBe(2);
    expect(summary.throughput.mergedCount).toBe(2);
    expect(summary.throughput.fixMinutes).toMatchObject({ count: 2, p50Minutes: 4, p90Minutes: 10, avgMinutes: 7 });
    expect(summary.throughput.trainServiceMinutes).toMatchObject({ count: 2, p50Minutes: 5, p90Minutes: 9, occupiedPerMergeMinutes: 7 });
    expect(summary.throughput.queueWaitMinutes).toMatchObject({ waitedRuns: 1, maxQueueDepth: 2, maxWaitMinutes: 3 });
    expect(summary.throughput.ci).toMatchObject({
      prExecutions: 3,
      mainExecutions: 2,
      prBilledMinutes: 9,
      estimatedMainBilledMinutes: 6,
      totalBilledMinutes: 15
    });
    expect(summary.throughput.saturation.recommendAreaLeases).toBe(false);
    expect(percentile([10, 20, 30, 40, 50], 0.9)).toBe(50);

    const text = cohortReport(summary);
    expect(text).toContain("Train throughput: fix F p50 4 / p90 10 min");
    expect(text).toContain("9 billed min");
    expect(text).toContain("CI minutes: 3 PR runs (9 billed min");
    expect(text).toContain("Train saturation:");

    // When 2+ runs sit waiting on the train, summarizeThroughput flags area lease consideration.
    const waitedSummary = summarizeThroughput(
      [
        {
          slot: 1,
          status: "merged",
          holdReason: null,
          fixMs: 240_000,
          proofMs: 30_000,
          proofRuns: 1,
          trainWaitMs: 60_000,
          trainServiceMs: 300_000,
          ciWaitMs: 120_000,
          ciExecutions: 1,
          mainCiExecutions: 1,
          ciWallMs: 120_000,
          ciBilledMinutes: 2,
          publishAttempts: 1,
          maxQueueDepth: 2
        },
        {
          slot: 2,
          status: "merged",
          holdReason: null,
          fixMs: 240_000,
          proofMs: 30_000,
          proofRuns: 1,
          trainWaitMs: 180_000,
          trainServiceMs: 360_000,
          ciWaitMs: 150_000,
          ciExecutions: 1,
          mainCiExecutions: 1,
          ciWallMs: 150_000,
          ciBilledMinutes: 3,
          publishAttempts: 1,
          maxQueueDepth: 3
        }
      ],
      1
    );
    expect(waitedSummary.saturation.recommendAreaLeases).toBe(true);
  });

  it("opens legacy finding_outcomes tables safely in read-only mode (ops/auto-run-usage compatibility)", () => {
    const dir = tmpDir("ro-outcomes-");
    const dbPath = path.join(dir, "legacy.sqlite");
    const rw = new DatabaseSync(dbPath);
    rw.exec(`
      CREATE TABLE findings (id INTEGER PRIMARY KEY, source TEXT NOT NULL, status TEXT NOT NULL);
      CREATE TABLE auto_run_slot_requests (id INTEGER PRIMARY KEY, batch_id TEXT, slot INTEGER, outcome TEXT, run_id TEXT, reason TEXT, requested_at TEXT);
      CREATE TABLE finding_outcomes (
        run_id TEXT PRIMARY KEY, finding_id INTEGER NOT NULL, batch_id TEXT, slot INTEGER NOT NULL,
        source TEXT NOT NULL, journey TEXT NOT NULL, route TEXT, title TEXT NOT NULL, proof_kind TEXT NOT NULL,
        model TEXT, effort TEXT, status TEXT NOT NULL, stage TEXT NOT NULL, base_sha TEXT, head_sha TEXT,
        merge_commit TEXT, pr_url TEXT, revert_status TEXT, revert_commit TEXT, revert_pr_url TEXT,
        partial_reversal INTEGER NOT NULL DEFAULT 0, reversal_reason TEXT, breach_stage TEXT, breach_limit TEXT,
        breach_triage TEXT, breach_why TEXT, hold_reason TEXT, files_changed INTEGER, lines_changed INTEGER,
        production_lines INTEGER, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
        thinking_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        tool_calls INTEGER NOT NULL DEFAULT 0, claude_reviewed INTEGER NOT NULL DEFAULT 0,
        claude_input_tokens INTEGER NOT NULL DEFAULT 0, claude_output_tokens INTEGER NOT NULL DEFAULT 0,
        claude_cache_read_tokens INTEGER NOT NULL DEFAULT 0, claude_duration_ms INTEGER NOT NULL DEFAULT 0,
        active_owner_ms INTEGER NOT NULL DEFAULT 0, qg_points REAL, qg_5h_points REAL, qg_status TEXT NOT NULL DEFAULT 'unknown',
        qc_points REAL, qc_5h_points REAL, qc_status TEXT NOT NULL DEFAULT 'unknown', exposures INTEGER NOT NULL DEFAULT 0,
        last_exposed_at TEXT, verdict TEXT, verdict_reason TEXT, verdict_at TEXT, verdict_via TEXT,
        retro_candidate_id TEXT, started_at TEXT NOT NULL, finished_at TEXT, merged_at TEXT, updated_at TEXT NOT NULL
      );
    `);
    rw.close();

    const ro = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const store = new OutcomeStore(ro, (fn) => fn());
      const summary = store.cohortSummary(new Date("2026-12-09T10:00:00Z"));
      expect(summary.throughput.saturation.bottleneck).toBe("insufficient-data");
    } finally {
      ro.close();
    }
  });
});

describe("AutoRunner live train timing capture (R10)", () => {
  it("records fixMs, proofMs, queue wait, trainServiceMs, and CheckRun CI minutes across two parallel slots", async () => {
    const repoDir = tmpDir("runner-tp-");
    fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
    fs.copyFileSync(
      path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"),
      path.join(repoDir, "ops", "prompts", "autonomous-improvement.md")
    );
    const stateDir = path.join(repoDir, ".hub");
    for (const n of [1, 3]) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
    fs.writeFileSync(
      path.join(stateDir, "agy-accounts.json"),
      JSON.stringify({ emails: { "1": "a1@example.com", "3": "a3@example.com" } })
    );
    const db = new HubDatabase(path.join(stateDir, "hub.sqlite"));
    dbs.push(db);
    const seeded = seedFindings(2);
    for (const f of seeded.list({ limit: 10 })) {
      db.findings.observe(
        {
          source: f.source,
          journey: f.journey,
          action: f.action,
          stateClass: f.stateClass,
          invariant: f.invariant,
          title: f.title,
          route: f.route ?? "/",
          evidence: "seed",
          proofKind: f.proofKind,
          impact: f.impact,
          confidence: f.confidence,
          effort: f.effort
        },
        new Date("2026-12-09T09:00:00Z")
      );
    }

    let nowMs = Date.parse("2026-12-09T10:00:00.000Z");
    let releaseFirstCi!: () => void;
    let firstReleased = false;
    const firstCiPaused = new Promise<void>((r) => {
      releaseFirstCi = () => {
        if (firstReleased) return;
        firstReleased = true;
        nowMs += 90_000;
        r();
      };
    });
    let ciCalls = 0;

    const m = fakeShell({
      numstat: "10\t2\tapps/web/src/App.tsx\n",
      on: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view" && !args.includes("--jq")) {
          return {
            code: 0,
            stdout: JSON.stringify(
              pr({
                statusCheckRollup: [
                  {
                    name: "verify",
                    status: "COMPLETED",
                    conclusion: "SUCCESS",
                    startedAt: "2026-12-09T10:01:00.000Z",
                    completedAt: "2026-12-09T10:03:10.000Z" // 130s -> 3 billed min
                  }
                ]
              })
            )
          };
        }
        return undefined;
      },
      hold: async (cmd, args) => {
        // Advance deterministic clock during work & pause first run inside CI wait until run 2 queues behind it.
        if (cmd === "npm" && args[1] === "build") nowMs += 60_000;
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view" && !args.includes("--jq")) {
          ciCalls += 1;
          if (ciCalls === 1) {
            const safety = setTimeout(releaseFirstCi, 2_000);
            await firstCiPaused;
            clearTimeout(safety);
          } else {
            nowMs += 60_000;
          }
        }
      }
    });

    const runner = new AutoRunner({
      repoDir,
      stateDir,
      agyBin: "agy",
      gitIdentity: { name: "Luka", email: "luka@example.com" },
      shell: m.shell,
      agentTurn: fakeTurn((input) => {
        nowMs += 120_000;
        return writes()(input);
      }).turn,
      ciPollMs: 5,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
      owner: "hub",
      now: () => new Date(nowMs),
      findings: db.findings,
      outcomes: db.outcomes,
      qaSweep: false,
      reviewer: fakeReviewer().reviewer,
      hooks: {
        onChange: (rec) => {
          if (rec.phase === "publishing" && runner.queuePosition(rec.id) === 2) {
            releaseFirstCi();
          }
        }
      }
    });

    const records = await runner.runAll([1, 3], 5);
    expect(records).toHaveLength(2);
    expect(records.every((r) => r.status === "merged")).toBe(true);

    const first = records.find((r) => (r.timing?.maxQueueDepth ?? 0) === 1)!;
    const second = records.find((r) => (r.timing?.maxQueueDepth ?? 0) === 2)!;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first.timing!.fixMs).toBeGreaterThan(0);
    expect(first.timing!.trainServiceMs).toBeGreaterThan(0);
    expect(first.timing!.ciExecutions).toBe(1);
    expect(first.timing!.ciBilledMinutes).toBe(3);
    expect(first.timing!.mainCiExecutions).toBe(1);
    expect(second.timing!.trainWaitMs).toBeGreaterThan(0);

    const summary = db.outcomes.cohortSummary(new Date(nowMs));
    expect(summary.throughput.mergedCount).toBe(2);
    expect(summary.throughput.queueWaitMinutes.waitedRuns).toBe(1);
    expect(summary.throughput.queueWaitMinutes.maxQueueDepth).toBe(2);
    expect(summary.throughput.ci.prBilledMinutes).toBe(6);
  });
});
