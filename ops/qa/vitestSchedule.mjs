// Vitest worker-cap and cold-cache file ordering helpers (used by vitest.config.ts).
// No side effects on import.

/**
 * Longest-running suites in longest-first order. Used only when Vitest has no
 * cached durations yet (for example, a fresh worktree), where its default
 * sequencer falls back to source byte size and schedules small-but-slow files
 * like `proof*.test.ts` late in the run.
 */
export const COLD_START_SLOW_FILES = [
  "apps/server/test/proofRuns.test.ts",
  "apps/server/test/proofReach.test.ts",
  "apps/server/test/proofStale.test.ts",
  "apps/server/test/proof.test.ts",
  "apps/server/test/proofCopy.test.ts",
  "apps/server/test/changeHistory.test.ts",
  "apps/server/test/filesDuringRun.test.ts",
  "apps/server/test/proofShell.test.ts",
  "apps/server/test/changesRoutes.test.ts",
  "apps/server/test/stillToolsMac.test.ts"
];

/**
 * Chooses a worker cap for busy Macs while leaving quiet Macs and other
 * platforms on Vitest's default. On a 12-core Mac:
 *   load < 12  -> undefined (Vitest default: 11)
 *   12 <= load < 36 -> 6 workers (cpuCount / 2)
 *   36 <= load < 48 -> 4 workers (cpuCount / 3)
 *   load >= 48 -> 2 workers (cpuCount / 6)
 */
export function selectMaxWorkers({ platform, cpuCount, oneMinuteLoad }) {
  if (platform !== "darwin") return undefined;
  if (!Number.isFinite(cpuCount) || cpuCount < 1) return undefined;
  if (!Number.isFinite(oneMinuteLoad) || oneMinuteLoad < cpuCount) return undefined;
  const divisor = oneMinuteLoad >= cpuCount * 4 ? 6 : oneMinuteLoad >= cpuCount * 3 ? 3 : 2;
  return Math.max(1, Math.floor(cpuCount / divisor));
}

export function coldStartRank(moduleId) {
  const normalized = String(moduleId).replaceAll("\\", "/");
  for (let i = 0; i < COLD_START_SLOW_FILES.length; i += 1) {
    const rel = COLD_START_SLOW_FILES[i];
    if (normalized === rel || normalized.endsWith(`/${rel}`)) return i;
  }
  return COLD_START_SLOW_FILES.length;
}

/**
 * Re-orders a `BaseSequencer.sort` list only when Vitest's duration cache is
 * missing entries, keeping `BaseSequencer`'s group/project/isolate/failed
 * invariants intact. When every file has a cached duration, returns `sorted`
 * unchanged so Vitest's measured timings govern.
 */
export function sortColdStartSpecs(sorted, getCachedResult) {
  if (sorted.every((spec) => Boolean(getCachedResult(spec)))) return sorted;
  return [...sorted].sort((a, b) => {
    const groupDiff = (a.project?.config?.sequence?.groupOrder ?? 0) - (b.project?.config?.sequence?.groupOrder ?? 0);
    if (groupDiff !== 0) return groupDiff;
    const aProject = a.project?.name ?? "";
    const bProject = b.project?.name ?? "";
    if (aProject !== bProject) return aProject < bProject ? -1 : 1;
    const aIsolate = Boolean(a.project?.config?.isolate);
    const bIsolate = Boolean(b.project?.config?.isolate);
    if (aIsolate !== bIsolate) return aIsolate ? -1 : 1;
    const aFailed = Boolean(getCachedResult(a)?.failed);
    const bFailed = Boolean(getCachedResult(b)?.failed);
    if (aFailed !== bFailed) return aFailed ? -1 : 1;
    return coldStartRank(a.moduleId) - coldStartRank(b.moduleId);
  });
}
