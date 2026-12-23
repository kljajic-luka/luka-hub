import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  COLD_START_SLOW_FILES,
  coldStartRank,
  selectMaxWorkers,
  sortColdStartSpecs
} from "../../../ops/qa/vitestSchedule.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

interface FakeSpec {
  moduleId: string;
  project: {
    name: string;
    config: { isolate: boolean; sequence: { groupOrder: number } };
  };
}

function spec(relPath: string, opts: { project?: string; isolate?: boolean; groupOrder?: number } = {}): FakeSpec {
  return {
    moduleId: `/repo/${relPath}`,
    project: {
      name: opts.project ?? "",
      config: {
        isolate: opts.isolate ?? true,
        sequence: { groupOrder: opts.groupOrder ?? 0 }
      }
    }
  };
}

describe("selectMaxWorkers", () => {
  it("leaves quiet Macs and non-macOS platforms on Vitest's default", () => {
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: 11.99 })).toBeUndefined();
    expect(selectMaxWorkers({ platform: "linux", cpuCount: 12, oneMinuteLoad: 60 })).toBeUndefined();
    expect(selectMaxWorkers({ platform: "win32", cpuCount: 12, oneMinuteLoad: 60 })).toBeUndefined();
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 0, oneMinuteLoad: 20 })).toBeUndefined();
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: Number.NaN })).toBeUndefined();
  });

  it("steps down through 6, 4, and 2 workers on a 12-core busy Mac", () => {
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: 12 })).toBe(6);
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: 35.99 })).toBe(6);
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: 36 })).toBe(4);
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: 47.99 })).toBe(4);
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: 48 })).toBe(2);
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 12, oneMinuteLoad: 100 })).toBe(2);
  });

  it("never drops below one worker on small machines", () => {
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 2, oneMinuteLoad: 10 })).toBe(1);
    expect(selectMaxWorkers({ platform: "darwin", cpuCount: 1, oneMinuteLoad: 10 })).toBe(1);
  });
});

describe("cold-start test sequencer", () => {
  it("lists only real test files in the repository", () => {
    for (const rel of COLD_START_SLOW_FILES) {
      expect(existsSync(path.join(repoRoot, rel)), rel).toBe(true);
    }
  });

  it("ranks server proof suites first and does not confuse apps/web/test/proof.test.ts", () => {
    expect(coldStartRank("/repo/apps/server/test/proofRuns.test.ts")).toBe(0);
    expect(coldStartRank("C:\\repo\\apps\\server\\test\\proof.test.ts")).toBe(3);
    expect(coldStartRank("/repo/apps/web/test/proof.test.ts")).toBe(COLD_START_SLOW_FILES.length);
    expect(coldStartRank("/repo/apps/server/test/server.test.ts")).toBe(COLD_START_SLOW_FILES.length);
  });

  it("puts the known slow suites first on a cold cache while preserving relative order for others", () => {
    const byByteSize = [
      spec("apps/server/test/server.test.ts"),
      spec("apps/web/test/proof.test.ts"),
      spec("apps/server/test/proof.test.ts"),
      spec("apps/server/test/changeHistory.test.ts"),
      spec("apps/server/test/proofRuns.test.ts"),
      spec("apps/web/test/app.test.ts")
    ];
    const ordered = sortColdStartSpecs(byByteSize, () => undefined);
    expect(ordered.map((s) => s.moduleId)).toEqual([
      "/repo/apps/server/test/proofRuns.test.ts",
      "/repo/apps/server/test/proof.test.ts",
      "/repo/apps/server/test/changeHistory.test.ts",
      "/repo/apps/server/test/server.test.ts",
      "/repo/apps/web/test/proof.test.ts",
      "/repo/apps/web/test/app.test.ts"
    ]);
  });

  it("keeps Vitest's measured order untouched when every file is cached", () => {
    const measuredOrder = [
      spec("apps/server/test/server.test.ts"),
      spec("apps/server/test/proofRuns.test.ts"),
      spec("apps/web/test/app.test.ts")
    ];
    const cache = new Map(measuredOrder.map((s, i) => [s, { duration: 1000 - i * 100, failed: false }]));
    const ordered = sortColdStartSpecs(measuredOrder, (s: FakeSpec) => cache.get(s));
    expect(ordered).toBe(measuredOrder);
  });

  it("keeps previously failed files and group/project/isolate boundaries ahead of cold-start ranks", () => {
    const failedFast = spec("apps/web/test/fastFail.test.ts");
    const slow = spec("apps/server/test/proofRuns.test.ts");
    const groupOneSlow = spec("apps/server/test/proofReach.test.ts", { groupOrder: 1 });
    const cache = new Map([[failedFast, { duration: 50, failed: true }]]);
    const ordered = sortColdStartSpecs([failedFast, slow, groupOneSlow], (s: FakeSpec) => cache.get(s));
    expect(ordered.map((s) => s.moduleId)).toEqual([
      "/repo/apps/web/test/fastFail.test.ts",
      "/repo/apps/server/test/proofRuns.test.ts",
      "/repo/apps/server/test/proofReach.test.ts"
    ]);
  });
});
