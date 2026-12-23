import { availableParallelism, loadavg } from "node:os";
import { defineConfig } from "vitest/config";

const cpuCount = availableParallelism();
const oneMinuteLoad = loadavg()[0];
const busyMac = process.platform === "darwin" && oneMinuteLoad >= cpuCount;
const workerDivisor = oneMinuteLoad >= cpuCount * 4 ? 6 : 3;

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.claude/**", "**/.hub/**"],
    // Leave room for git subprocesses and concurrent builds, especially when the load spikes.
    maxWorkers: busyMac ? Math.max(1, Math.floor(cpuCount / workerDivisor)) : undefined,
    // A temporary home and no hub session variables in every test file (ADR 0072).
    // `forks`, because in a `threads` worker HOME would not move os.homedir().
    pool: "forks",
    setupFiles: ["./ops/qa/testSetup.mjs"]
  }
});
