import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { PrStatus } from "../src/watch/github.js";
import {
  collectQuota,
  parseStatusLineFile,
  pickClaudeReading,
  quotaGate,
  quotaObservations,
  summarizeAgy
} from "../src/watch/quota.js";
import { extractRefs, findMergedInFlight, parseInFlight, parseStateSection, stateDriftObservation } from "../src/watch/stateDrift.js";
import {
  collectSystem,
  diskLevel,
  memoryLevel,
  parsePressureLevel,
  parseSwapUsedMb,
  systemObservation
} from "../src/watch/system.js";

const NOW = new Date("2026-12-09T06:00:00.000Z");

function pr(number: number, state: "open" | "merged", headRef: string | null = null): PrStatus {
  return {
    repo: "kljajic-luka/luka-hub",
    number,
    title: `PR ${number}`,
    state,
    draft: false,
    url: null,
    author: null,
    headRef,
    baseRef: "main",
    headSha: null,
    updatedAt: null,
    mergedAt: state === "merged" ? "2026-12-08T20:00:00Z" : null,
    checks: "none",
    failedChecks: []
  };
}

const STATE = `# State

## Done
- old thing (#1)

## In flight
- hub \`feat/composer-buddy\` / stacked PRs (#21, #22, #23 on top of pushed \`feat/iphone-app\`): verified live.
- hub \`feat/iphone-app\`: pushed to \`origin\` as the base for PR #21
- Local commits waiting for Luka to push and open PRs:
  - hub \`fix/tailscale-loopback-auth\`: \`aafdef2\`
  - hub \`chore/brain-cross-project-only\`: \`e49a5e0\`
- Dependabot PRs #2-#4 open (major bumps)
- Phone access live on the Mac side (no PR)

## Next
- something (#99)
`;

describe("STATE.md drift", () => {
  it("reads top-level items of one section, nested bullets joined to their parent", () => {
    const items = parseStateSection(STATE, "In flight");
    expect(items).toHaveLength(5);
    expect(items[2]).toContain("fix/tailscale-loopback-auth");
    expect(items[2]).toContain("chore/brain-cross-project-only");
    expect(parseStateSection(STATE, "Missing")).toEqual([]);
  });

  it("extracts PR numbers, ranges, links, repo-qualified refs and branch names", () => {
    const bare = (text: string) => extractRefs(text).prRefs.filter((r) => r.repo === null).map((r) => r.number);
    expect(bare("stacked PRs (#21, #22, #23 on top)")).toEqual([21, 22, 23]);
    expect(bare("Dependabot PRs #2-#4 open")).toEqual([2, 3, 4]);
    expect(extractRefs("see https://github.com/a/b/pull/17 and PR #5").prRefs).toEqual([
      { repo: null, number: 5 },
      { repo: "a/b", number: 17 }
    ]);
    expect(bare("commit `abc#12` and a&#39;b")).toEqual([]);
    expect(extractRefs("other#25 and kljajic-luka/luka-hub#7").prRefs).toEqual([
      { repo: "kljajic-luka/luka-hub", number: 7 },
      { repo: "other", number: 25 }
    ]);
    expect(extractRefs("hub `feat/iphone-app` and fix/x-y.").branches).toEqual(["feat/iphone-app", "fix/x-y"]);
  });

  it("flags items whose PRs are all merged, never items with an open PR", () => {
    const items = parseInFlight(STATE);
    const drift = findMergedInFlight(
      items,
      [pr(22, "open"), pr(3, "open")],
      [pr(21, "merged", "feat/iphone-app"), pr(23, "merged"), pr(30, "merged", "fix/tailscale-loopback-auth")],
      "kljajic-luka/luka-hub"
    );
    // Item 1: #22 still open → not drift. Item 2: #21 merged (and its branch) → drift.
    // Item 3: one branch merged, the other unknown → drift. Item 4: #3 open → not drift.
    expect(drift.map((d) => d.prs.map((p) => p.number))).toEqual([[21], [30]]);
    expect(drift[0].text).toContain("feat/iphone-app");

    const obs = stateDriftObservation("/hub/STATE.md", drift);
    expect(obs.status).toBe("warn");
    expect(stateDriftObservation("/hub/STATE.md", drift).idempotencyKey).toBe(obs.idempotencyKey);
    expect(stateDriftObservation("/hub/STATE.md", []).status).toBe("ok");
  });

  it("matches bare #N and branch names only against the STATE.md repo's PRs", () => {
    const items = parseInFlight(
      "## In flight\n- luka-hub PR #25 closed, redo it\n- hub `feat/x` waiting\n- MaliRitam other#7 waiting for review\n"
    );
    const other = (n: number, head: string | null = null): PrStatus => ({ ...pr(n, "merged", head), repo: "kljajic-luka/other" });
    const drift = findMergedInFlight(items, [], [other(25, "feat/x"), other(7)], "kljajic-luka/luka-hub");
    // other#25 and other's feat/x are not luka-hub's #25 or feat/x; only the explicit other#7 counts.
    expect(drift.map((d) => d.prs.map((p) => `${p.repo}#${p.number}`))).toEqual([["kljajic-luka/other#7"]]);
  });
});

describe("quota collector", () => {
  const statusLine = {
    written_at: "2026-12-09T05:30:00.000Z",
    source: "statusline",
    rate_limits: {
      five_hour: { used_percentage: 23.4, resets_at: 1796800000 },
      seven_day: { used_percentage: 41, resets_at: "2026-12-12T00:00:00Z" }
    }
  };

  it("parses the statusLine file (percent, epoch seconds or ISO)", () => {
    const snap = parseStatusLineFile(statusLine)!;
    expect(snap.observedAt).toBe("2026-12-09T05:30:00.000Z");
    expect(snap.windows[0]).toMatchObject({ window: "5h", resetsAt: new Date(1796800000 * 1000).toISOString() });
    expect(snap.windows[0].usedFraction).toBeCloseTo(0.234, 6);
    expect(snap.windows[1].resetsAt).toBe("2026-12-12T00:00:00.000Z");
    expect(parseStatusLineFile({ written_at: "x", rate_limits: {} })).toBeNull();
    expect(parseStatusLineFile({ rate_limits: { five_hour: { utilization: 0.5 } }, written_at: "2026-12-09T00:00:00Z" })?.windows[0].usedFraction).toBe(0.5);
  });

  it("uses whichever Claude reading is newer and marks old ones stale", () => {
    const sl = parseStatusLineFile(statusLine);
    const hubRun = { observedAt: "2026-12-09T05:50:00.000Z", windows: [{ window: "week" as const, usedFraction: 0.7, resetsAt: null }] };
    expect(pickClaudeReading(sl, hubRun, NOW)).toMatchObject({ source: "hub_run", week: { usedFraction: 0.7 }, stale: false });
    expect(pickClaudeReading(sl, null, NOW)).toMatchObject({ source: "statusline", stale: false });
    expect(pickClaudeReading(sl, null, new Date("2026-12-11T00:00:00Z"))?.stale).toBe(true);
    expect(pickClaudeReading(null, null, NOW)).toBeNull();
  });

  it("warns at low quota but gates dispatch only on exhaustion", () => {
    const claude = pickClaudeReading(parseStatusLineFile(statusLine), null, NOW);
    expect(quotaGate(claude, null)).toEqual({ open: true, reasons: [] });
    const heavy = { ...claude!, week: { window: "week" as const, usedFraction: 0.61, resetsAt: null } };
    expect(quotaGate(heavy, null).open).toBe(true);
    expect(quotaGate({ ...heavy, week: { ...heavy.week, usedFraction: 1 } }, null).open).toBe(false);
    expect(quotaGate(null, null).open).toBe(false);
    const agy = summarizeAgy(
      {
        label: "A2",
        observedAt: NOW.toISOString(),
        signedOut: false,
        groups: [{ name: "Gemini", windows: [{ window: "5h", usedFraction: 0.97, resetsAt: null }] }]
      },
      NOW
    );
    expect(agy).toMatchObject({ account: "A2", low: true, worst: { group: "Gemini" } });
    expect(quotaGate(claude, agy).open).toBe(true);
  });

  it("reads both files and keys observations by reading time", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-quota-"));
    fs.writeFileSync(path.join(dir, "sl.json"), JSON.stringify(statusLine));
    const q = collectQuota({ statusLineFile: path.join(dir, "sl.json"), claudeUsageFile: path.join(dir, "missing.json") }, NOW);
    expect(q.claude?.source).toBe("statusline");
    expect(q.gate.open).toBe(true);
    const obs = quotaObservations(q);
    expect(obs).toHaveLength(1);
    expect(obs[0].idempotencyKey).toBe("quota:claude:statusline:2026-12-09T05:30:00.000Z");
  });
});

describe("system collector", () => {
  it("parses macOS memory pressure and swap", () => {
    expect(parsePressureLevel("1\n")).toBe("normal");
    expect(parsePressureLevel("2")).toBe("warn");
    expect(parsePressureLevel("4")).toBe("critical");
    expect(parsePressureLevel("")).toBe("unknown");
    expect(parseSwapUsedMb("total = 3072.00M  used = 1777.44M  free = 1294.56M  (encrypted)")).toBe(1777);
    expect(parseSwapUsedMb("total = 2.00G  used = 1.50G  free = 0.50G")).toBe(1536);
    expect(parseSwapUsedMb("nonsense")).toBeNull();
  });

  it("grades disk and memory", () => {
    const GB = 1024 ** 3;
    expect(diskLevel(100 * GB, 500 * GB)).toBe("ok");
    expect(diskLevel(15 * GB, 200 * GB)).toBe("warn");
    expect(diskLevel(4 * GB, 500 * GB)).toBe("fail");
    expect(memoryLevel("normal", 100)).toBe("ok");
    expect(memoryLevel("normal", 800)).toBe("warn");
    expect(memoryLevel("critical", 0)).toBe("fail");
  });

  it("collects through injected sysctl and statfs, one row per hour unless a level changes", async () => {
    const GB = 1024 ** 3;
    const s = await collectSystem({
      diskPath: "/hub",
      platform: "darwin",
      run: async (_bin, args) => (args.includes("vm.swapusage") ? "total = 1024.00M  used = 600.00M  free = 424.00M" : "1"),
      statfs: () => ({ bavail: 200 * GB / 4096, blocks: 460 * GB / 4096, bsize: 4096 })
    });
    expect(s).toMatchObject({ memory: { pressure: "normal", swapUsedMb: 600, level: "warn" }, disk: { level: "ok" }, level: "warn" });
    const a = systemObservation(s, new Date("2026-12-09T06:01:00Z"));
    const b = systemObservation(s, new Date("2026-12-09T06:59:00Z"));
    const c = systemObservation(s, new Date("2026-12-09T07:00:00Z"));
    expect(a.idempotencyKey).toBe(b.idempotencyKey);
    expect(c.idempotencyKey).not.toBe(a.idempotencyKey);
  });

  it("skips sysctl off macOS", async () => {
    const s = await collectSystem({
      diskPath: "/hub",
      platform: "linux",
      run: async () => {
        throw new Error("should not run");
      },
      statfs: () => ({ bavail: 0, blocks: 0, bsize: 4096 })
    });
    expect(s.memory).toEqual({ pressure: "unknown", swapUsedMb: null, level: "info" });
  });
});
