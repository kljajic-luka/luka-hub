import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.claude/**", "**/.hub/**"],
    // A temporary home and no hub session variables in every test file (ADR 0072).
    // `forks`, because in a `threads` worker HOME would not move os.homedir().
    pool: "forks",
    setupFiles: ["./ops/qa/testSetup.mjs"]
  }
});
