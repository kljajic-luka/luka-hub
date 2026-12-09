import { REQUIRED_CHECK, requiredCheckState, type PullRequestSnapshot } from "./guardrails.js";
import { emptyTiming, type AutoRunCiExecution, type AutoRunTiming } from "./ledger.js";

/**
 * Merge-train throughput, saturation, and GitHub CI job-minute accounting (ADR 0032 slice 6, R10).
 *
 * Measures:
 * - F: fix duration outside the publish train per produced eligible candidate
 * - T: occupied train service time per merge (including rebases, retries, CI wait, and review)
 * - queue wait: time runs sit waiting behind an earlier item in `publishOrder`
 * - CI minutes: per-execution GitHub Actions Linux billing (rounded up to whole minutes per job)
 */

export interface TimingDistribution {
  count: number;
  totalMinutes: number;
  avgMinutes: number;
  p50Minutes: number;
  p90Minutes: number;
}

export type TrainBottleneck = "no-train-wait" | "train-bound" | "worker-wait" | "insufficient-data";

export interface AutoRunThroughputSummary {
  candidatesProduced: number;
  mergedCount: number;
  fixMinutes: TimingDistribution;
  trainServiceMinutes: TimingDistribution & { occupiedPerMergeMinutes: number | null };
  queueWaitMinutes: {
    count: number;
    waitedRuns: number;
    totalMinutes: number;
    p50Minutes: number;
    p90Minutes: number;
    maxWaitMinutes: number;
    maxQueueDepth: number;
  };
  proofMinutes: {
    count: number;
    totalMinutes: number;
    p50Minutes: number;
    p90Minutes: number;
  };
  ci: {
    prExecutions: number;
    mainExecutions: number;
    wallMinutes: number;
    prBilledMinutes: number;
    estimatedMainBilledMinutes: number;
    totalBilledMinutes: number;
    p50PrRunMinutes: number;
    p90PrRunMinutes: number;
    monthlyProjectedMinutes: number | null;
  };
  saturation: {
    workersObserved: number;
    fMinutes: number | null;
    tMinutes: number | null;
    maxMergesPerHour: number | null;
    bottleneck: TrainBottleneck;
    recommendAreaLeases: boolean;
    note: string;
  };
}

export interface ThroughputOutcomeInput {
  slot: number;
  status: string;
  holdReason: string | null;
  fixMs: number;
  proofMs: number;
  proofRuns: number;
  trainWaitMs: number;
  trainServiceMs: number;
  ciWaitMs: number;
  ciExecutions: number;
  mainCiExecutions: number;
  ciWallMs: number;
  ciBilledMinutes: number;
  publishAttempts: number;
  maxQueueDepth: number;
}

function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const rank = Math.ceil(Math.min(1, Math.max(0, p)) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank))]!;
}

function distribution(valuesMs: readonly number[]): TimingDistribution {
  if (valuesMs.length === 0) {
    return { count: 0, totalMinutes: 0, avgMinutes: 0, p50Minutes: 0, p90Minutes: 0 };
  }
  const toMin = (ms: number) => round(ms / 60_000, 2);
  const totalMs = valuesMs.reduce((a, b) => a + b, 0);
  return {
    count: valuesMs.length,
    totalMinutes: round(totalMs / 60_000, 1),
    avgMinutes: toMin(totalMs / valuesMs.length),
    p50Minutes: toMin(percentile(valuesMs, 0.5)),
    p90Minutes: toMin(percentile(valuesMs, 0.9))
  };
}

/**
 * Extracts completed PR CI check executions from a `PullRequestSnapshot`.
 * GitHub Linux runners round each completed job run up to the next whole minute (0 if skipped).
 */
export function extractCiExecutions(
  pr: Pick<PullRequestSnapshot, "statusCheckRollup"> | null | undefined,
  head: string,
  waitMs: number,
  checkName = REQUIRED_CHECK
): AutoRunCiExecution[] {
  if (!pr) return [];
  const matching = pr.statusCheckRollup.filter((c) => (c.name ?? c.context) === checkName);
  const completedRuns = matching.filter((c) => c.status === "COMPLETED" && c.startedAt && c.completedAt);
  if (completedRuns.length > 0) {
    const out: AutoRunCiExecution[] = [];
    for (const run of completedRuns) {
      const startMs = Date.parse(run.startedAt!);
      const endMs = Date.parse(run.completedAt!);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
      const wallMs = Math.max(0, endMs - startMs);
      const conclusion = run.conclusion ?? run.state ?? null;
      const billedMinutes = conclusion === "SKIPPED" ? 0 : Math.max(1, Math.ceil(wallMs / 60_000));
      out.push({
        head,
        name: run.name ?? run.context ?? checkName,
        conclusion,
        startedAt: run.startedAt ?? null,
        completedAt: run.completedAt ?? null,
        wallMs,
        billedMinutes,
        source: "check_run"
      });
    }
    if (out.length > 0) return out;
  }

  const state = requiredCheckState(pr, checkName);
  if (state === "passed" || state === "failed") {
    const wallMs = Math.max(0, Math.round(waitMs));
    const billedMinutes = wallMs > 0 ? Math.max(1, Math.ceil(wallMs / 60_000)) : 0;
    return [
      {
        head,
        name: checkName,
        conclusion: state === "passed" ? "SUCCESS" : "FAILURE",
        wallMs,
        billedMinutes,
        source: "wait_fallback"
      }
    ];
  }
  return [];
}

/** Deduplicates CI executions across retries on the exact same head + start timestamp and recomputes totals. */
export function mergeCiExecutions(existing: AutoRunTiming | undefined, added: readonly AutoRunCiExecution[], waitDeltaMs: number): AutoRunTiming {
  const base = existing ? { ...existing, ciChecks: [...(existing.ciChecks ?? [])] } : emptyTiming();
  base.ciWaitMs += Math.max(0, Math.round(waitDeltaMs));
  const seen = new Set((base.ciChecks ?? []).map((c) => `${c.head}:${c.name}:${c.startedAt ?? ""}:${c.source}`));
  const checks = [...(base.ciChecks ?? [])];
  for (const item of added) {
    const key = `${item.head}:${item.name}:${item.startedAt ?? ""}:${item.source}`;
    if (seen.has(key)) continue;
    seen.add(key);
    checks.push(item);
  }
  base.ciChecks = checks.slice(-20);
  base.ciExecutions = checks.length;
  base.ciWallMs = checks.reduce((sum, c) => sum + c.wallMs, 0);
  base.ciBilledMinutes = checks.reduce((sum, c) => sum + c.billedMinutes, 0);
  return base;
}

/** Aggregates F, T, queue wait, proof, CI job minutes, and saturation across a cohort of runs. */
export function summarizeThroughput(outcomes: readonly ThroughputOutcomeInput[], cohortDays: number): AutoRunThroughputSummary {
  const candidates = outcomes.filter((o) => o.publishAttempts > 0 || o.status === "merged" || o.status === "ready");
  const merged = outcomes.filter((o) => o.status === "merged");

  const fixValues = (candidates.length > 0 ? candidates : outcomes).map((o) => o.fixMs).filter((ms) => ms > 0);
  const fixMinutes = distribution(fixValues);

  const mergedServiceValues = merged.map((o) => o.trainServiceMs).filter((ms) => ms > 0);
  const allServiceValues = outcomes.map((o) => o.trainServiceMs).filter((ms) => ms > 0);
  const trainBase = distribution(mergedServiceValues.length > 0 ? mergedServiceValues : allServiceValues);
  const totalTrainServiceMs = outcomes.reduce((s, o) => s + Math.max(0, o.trainServiceMs), 0);
  const occupiedPerMergeMinutes = merged.length > 0 && totalTrainServiceMs > 0 ? round(totalTrainServiceMs / merged.length / 60_000, 2) : null;

  const waitValues = outcomes.map((o) => o.trainWaitMs).filter((ms) => ms > 0);
  const waitedRuns = outcomes.filter((o) => o.trainWaitMs > 0 || o.maxQueueDepth > 1).length;
  const maxWaitMs = waitValues.length > 0 ? Math.max(...waitValues) : 0;
  const maxQueueDepth = outcomes.reduce((m, o) => Math.max(m, o.maxQueueDepth || 0), 0);
  const totalWaitMs = outcomes.reduce((s, o) => s + Math.max(0, o.trainWaitMs), 0);

  const proofValues = outcomes.map((o) => o.proofMs).filter((ms) => ms > 0);
  const proofDist = distribution(proofValues);

  const prExecutions = outcomes.reduce((s, o) => s + Math.max(0, o.ciExecutions), 0);
  const mainExecutions = outcomes.reduce((s, o) => s + Math.max(0, o.mainCiExecutions), 0);
  const totalCiWallMs = outcomes.reduce((s, o) => s + Math.max(0, o.ciWallMs), 0);
  const prBilledMinutes = outcomes.reduce((s, o) => s + Math.max(0, o.ciBilledMinutes), 0);
  const avgPrWallMs = prExecutions > 0 ? totalCiWallMs / prExecutions : 0;
  const perRunWallSamples = outcomes
    .filter((o) => o.ciExecutions > 0 && o.ciWallMs > 0)
    .map((o) => o.ciWallMs / o.ciExecutions);
  const estMainPerRunMinutes =
    prExecutions > 0 && prBilledMinutes > 0
      ? Math.max(1, Math.ceil((avgPrWallMs > 0 ? avgPrWallMs : (prBilledMinutes / prExecutions) * 60_000) / 60_000))
      : 0;
  const estimatedMainBilledMinutes = mainExecutions * estMainPerRunMinutes;
  const totalBilledMinutes = prBilledMinutes + estimatedMainBilledMinutes;
  const monthlyProjectedMinutes =
    cohortDays > 0 && totalBilledMinutes > 0 ? round((totalBilledMinutes / cohortDays) * 30, 1) : null;

  const workersObserved = new Set(outcomes.map((o) => o.slot)).size;
  const fMinutes = fixMinutes.count > 0 ? fixMinutes.avgMinutes : null;
  const tMinutes = occupiedPerMergeMinutes ?? (trainBase.count > 0 ? trainBase.avgMinutes : null);
  const maxMergesPerHour =
    fMinutes && tMinutes && workersObserved > 0
      ? round(Math.min(workersObserved / fMinutes, 1 / tMinutes) * 60, 2)
      : null;

  const conflictHolds = outcomes.filter(
    (o) => o.status === "held" && /conflict|rebase/i.test(o.holdReason ?? "")
  ).length;
  const recommendAreaLeases = waitedRuns >= 2 || (waitedRuns >= 1 && conflictHolds >= 1);

  let bottleneck: TrainBottleneck = "insufficient-data";
  let note = "No completed fix or merge-train timings recorded yet.";
  if (fMinutes !== null || tMinutes !== null || waitedRuns > 0) {
    if (waitedRuns === 0 && maxQueueDepth <= 1) {
      bottleneck = "no-train-wait";
      note = "Workers did not wait on the merge train; keep area leases deferred (ADR 0032).";
    } else if (fMinutes && tMinutes && workersObserved > 0 && 1 / tMinutes < workersObserved / fMinutes) {
      bottleneck = "train-bound";
      note = recommendAreaLeases
        ? `Merge train T (${tMinutes} min/merge) binds ahead of fix rate and ${waitedRuns} runs waited; trial area leases or cut CI latency.`
        : `Merge train T (${tMinutes} min/merge) binds ahead of fix rate; CI latency or rebases govern throughput before area leases.`;
    } else {
      bottleneck = "worker-wait";
      note = recommendAreaLeases
        ? `${waitedRuns} run(s) waited behind earlier items (depth ${maxQueueDepth}); area leases may reduce overlap wait.`
        : `${waitedRuns} run(s) waited briefly on the train; keep measuring before adding area leases.`;
    }
  }

  return {
    candidatesProduced: candidates.length,
    mergedCount: merged.length,
    fixMinutes,
    trainServiceMinutes: {
      ...trainBase,
      occupiedPerMergeMinutes
    },
    queueWaitMinutes: {
      count: waitValues.length,
      waitedRuns,
      totalMinutes: round(totalWaitMs / 60_000, 1),
      p50Minutes: round(percentile(waitValues, 0.5) / 60_000, 2),
      p90Minutes: round(percentile(waitValues, 0.9) / 60_000, 2),
      maxWaitMinutes: round(maxWaitMs / 60_000, 2),
      maxQueueDepth
    },
    proofMinutes: {
      count: proofDist.count,
      totalMinutes: proofDist.totalMinutes,
      p50Minutes: proofDist.p50Minutes,
      p90Minutes: proofDist.p90Minutes
    },
    ci: {
      prExecutions,
      mainExecutions,
      wallMinutes: round(totalCiWallMs / 60_000, 1),
      prBilledMinutes,
      estimatedMainBilledMinutes,
      totalBilledMinutes,
      p50PrRunMinutes: round(percentile(perRunWallSamples, 0.5) / 60_000, 2),
      p90PrRunMinutes: round(percentile(perRunWallSamples, 0.9) / 60_000, 2),
      monthlyProjectedMinutes
    },
    saturation: {
      workersObserved,
      fMinutes,
      tMinutes,
      maxMergesPerHour,
      bottleneck,
      recommendAreaLeases,
      note
    }
  };
}
