import { availableParallelism, loadavg } from "node:os";
import { defineConfig } from "vitest/config";
import { BaseSequencer } from "vitest/node";
import type { TestSpecification } from "vitest/node";
import { selectMaxWorkers, sortColdStartSpecs } from "./ops/qa/vitestSchedule.mjs";

class ColdStartSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]) {
    const sorted = await super.sort(files);
    return sortColdStartSpecs(sorted, (spec: TestSpecification) => this.ctx.cache.getTestSpecificationResult(spec));
  }
}

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.claude/**", "**/.hub/**"],
    // Leave room for git subprocesses and concurrent builds on busy Macs (6 / 4 / 2 on 12 cores).
    maxWorkers: selectMaxWorkers({
      platform: process.platform,
      cpuCount: availableParallelism(),
      oneMinuteLoad: loadavg()[0]
    }),
    sequence: {
      sequencer: ColdStartSequencer
    },
    // A temporary home and no hub session variables in every test file (ADR 0072).
    // `forks`, because in a `threads` worker HOME would not move os.homedir().
    pool: "forks",
    setupFiles: ["./ops/qa/testSetup.mjs"]
  }
});
