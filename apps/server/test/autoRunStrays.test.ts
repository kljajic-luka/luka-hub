import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { killStrays, parseLsofCwds, parsePsRows, pickStrays } from "../src/autoRun/strays.js";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("auto-run strays", () => {
  it("picks orphans working in the run's folders, with what they started", () => {
    const rows = parsePsRows("  10     1\n  11    10\n  12    11\n  20     1\n  30   999\n  40     1\n");
    const cwds = parseLsofCwds("p10\nfcwd\nn/run/wt/scratch\np11\nfcwd\nn/\np20\nfcwd\nn/run/wt-other\np30\nfcwd\nn/run/wt\np40\nfcwd\nn/home/luka\n");
    // 20 is in a sibling folder, 30 still has a parent (a terminal Luka opened there).
    expect(pickStrays(rows, cwds, ["/run/wt"]).sort()).toEqual([10, 11, 12]);
    // In the private copy of a check nobody opens a terminal, so whoever is there goes.
    expect(pickStrays(rows, cwds, ["/run/wt"], true).sort()).toEqual([10, 11, 12, 30]);
  });

  // Orphans are reparented to pid 1 on macOS; Linux CI may have a subreaper instead.
  it.runIf(process.platform === "darwin")("stops a process left behind in the run's folder", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strays-"));
    try {
      // The shell exits at once, so its background sleep is orphaned with this cwd.
      const out = execFileSync("sh", ["-c", "sleep 60 >/dev/null 2>&1 & echo $!"], { cwd: dir, encoding: "utf8" });
      const pid = Number(out.trim());
      expect(await killStrays([dir])).toContain(pid);
      await expect.poll(() => alive(pid)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
