import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppServer } from "../src/server.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const importMjs = <T,>(rel: string) => import(pathToFileURL(path.join(ROOT, rel)).href) as Promise<T>;

const tempDirs: string[] = [];
function makeTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("Calm audit independent evaluation (ops/qa/craft/calmAudit.mjs)", () => {
  type CalmAuditMod = {
    EXPECTED_CALM_SAMPLES: Array<{ name: string; fixture: string; surface: string; width: number; theme: string }>;
    HISTORICAL_BASELINES: Record<string, number>;
    evaluateCalmAudit: (input: { samples?: unknown[]; errors?: unknown[] }) => {
      integrity: { pass: boolean; missing: string[]; summary: string; details: string[] };
      accessibility: { pass: boolean; violations: string[]; summary: string; details: string[] };
      historical: { pass: boolean; mismatches: string[]; summary: string; details: string[] };
      counts: { pass: boolean; summary: string; details: string[] };
      budgets: { pass: boolean; overruns: string[]; summary: string; details: string[] };
    };
  };

  function buildFullMatrix(
    specs: CalmAuditMod["EXPECTED_CALM_SAMPLES"],
    baselines: Record<string, number>,
    override?: (spec: CalmAuditMod["EXPECTED_CALM_SAMPLES"][number]) => Record<string, unknown>
  ) {
    return specs.map((spec) => {
      const legacy = spec.fixture === "legacy";
      const active = spec.fixture === "active";
      // The calm Mac sidebar at idle: Collapse, New thread, Inbox, six rows (ADR 0066 slice 11)
      // and each project's + (ADR 0079 decision 2).
      const rows = [
        ...["Collapse sidebar", "New thread", "Inbox"].map((label) => ({ region: "sidebar", label, row: false })),
        ...Array.from({ length: 6 }, (_, i) => ({ region: "sidebar", label: `row-${i}`, row: true })),
        ...["New thread in Rhythm", "New thread in Studio"].map((label) => ({ region: "sidebar", label, row: false }))
      ];
      const activeControls = active
        ? [
            { region: "main", label: "Send answer", row: false },
            { region: "header", label: "Review changes", row: false }
          ]
        : [];
      const baseControls = [
        { region: "header", label: "Title", row: false },
        ...(spec.width === 1440 ? rows : []),
        ...activeControls
      ];
      const total = baseControls.length;
      const fixed = baseControls.filter((c) => !c.row).length;
      const baseline = baselines[`${spec.surface}-${spec.width}`]!;
      const sample: Record<string, unknown> = {
        ...spec,
        total,
        fixed,
        exposed: 90,
        regions: { header: 1 },
        controls: baseControls,
        issues: [],
        ...(legacy ? { historical: Array.from({ length: baseline }, (_, i) => ({ label: `h-${i}` })) } : {}),
        ...(!legacy && spec.surface === "thread" ? { probe: { before: total, after: total + 1 } } : {})
      };
      return { ...sample, ...(override ? override(spec) : {}) };
    });
  }

  it("keeps historical baseline constants intact and isolates a 25 !== 17 drift from integrity and a11y", async () => {
    const mod = await importMjs<CalmAuditMod>("ops/qa/craft/calmAudit.mjs");
    expect(mod.HISTORICAL_BASELINES).toEqual({ "home-1440": 40, "thread-1440": 47, "home-390": 17, "thread-390": 24 });
    // Slice 20b: no legacy samples at 1440, where the legacy layout is gone.
    expect(mod.EXPECTED_CALM_SAMPLES).toHaveLength(20);
    expect(mod.EXPECTED_CALM_SAMPLES.filter((s) => s.fixture === "legacy").map((s) => s.width)).toEqual([390, 390, 390, 390]);

    const samples = buildFullMatrix(mod.EXPECTED_CALM_SAMPLES, mod.HISTORICAL_BASELINES, (spec) =>
      spec.name === "legacy-home-390-dark"
        ? { historical: Array.from({ length: 25 }, (_, i) => ({ label: `h-${i}` })) }
        : {}
    );
    const res = mod.evaluateCalmAudit({ samples });
    expect(res.integrity.pass).toBe(true);
    expect(res.accessibility.pass).toBe(true);
    expect(res.counts.pass).toBe(true);
    expect(res.budgets.pass).toBe(true);
    expect(res.historical.pass).toBe(false);
    expect(res.historical.mismatches).toEqual(["legacy-home-390-dark: 25 !== 17 (+8)"]);
  });

  it("fails measurement integrity explicitly when any expected sample is missing or a probe fails", async () => {
    const mod = await importMjs<CalmAuditMod>("ops/qa/craft/calmAudit.mjs");
    const samples = buildFullMatrix(mod.EXPECTED_CALM_SAMPLES, mod.HISTORICAL_BASELINES).filter(
      (s) => s.name !== "idle-thread-1440-dark"
    );
    const res = mod.evaluateCalmAudit({
      samples,
      errors: [{ name: "idle-thread-1440-dark", error: "waitFor timed out" }]
    });
    expect(res.integrity.pass).toBe(false);
    expect(res.integrity.missing).toEqual(["idle-thread-1440-dark"]);
    expect(res.integrity.details[0]).toContain("missing expected sample idle-thread-1440-dark: waitFor timed out");
    expect(res.accessibility.details[0]).toContain("incomplete matrix: 19/20");

    const badProbe = buildFullMatrix(mod.EXPECTED_CALM_SAMPLES, mod.HISTORICAL_BASELINES, (spec) =>
      spec.name === "idle-thread-1440-light" ? { probe: { before: 9, after: 9 } } : {}
    );
    const probeRes = mod.evaluateCalmAudit({ samples: badProbe });
    expect(probeRes.integrity.pass).toBe(false);
    expect(probeRes.integrity.details.some((d) => d.includes("idle-thread-1440-light: +1 probe"))).toBe(true);
  });

  it("reports accessibility violations and advisory budget overruns independently", async () => {
    const mod = await importMjs<CalmAuditMod>("ops/qa/craft/calmAudit.mjs");
    const samples = buildFullMatrix(mod.EXPECTED_CALM_SAMPLES, mod.HISTORICAL_BASELINES, (spec) => {
      if (spec.name === "idle-home-1440-dark") {
        return { fixed: 20, total: 34, exposed: 250 };
      }
      if (spec.name === "active-thread-390-light") {
        return { issues: [{ rule: "color-contrast", target: ["button.send"], reason: "contrast 2.9 < 4.5" }] };
      }
      return {};
    });
    const res = mod.evaluateCalmAudit({ samples });
    expect(res.integrity.pass).toBe(true);
    expect(res.accessibility.pass).toBe(false);
    expect(res.accessibility.violations[0]).toContain("active-thread-390-light color-contrast");
    expect(res.budgets.pass).toBe(false);
    expect(res.budgets.overruns).toContain("idle-home-1440-dark: fixed 20 > cap 8 (+12)");
    expect(res.budgets.overruns).toContain("idle-home-1440-dark: visible 34 > idle cap 14 (+20)");
    expect(res.budgets.overruns).toContain("idle-home-1440-dark: AX 250 > cap 220 (+30)");
  });
});

describe("Selection validation, zero-check rejection, and infra vs app classification", () => {
  type ChecksMod = {
    ALL: string[];
    parseChecksArgs: (argv: string[]) => { only: string[] };
    classifyCheckFailure: (input: { out?: string; spawnError?: Error | null }) => "infra" | "app";
    summarizeChecks: (input: { results: Array<Record<string, unknown>>; skippedIds: string[] }) => {
      ok: boolean;
      passed: number;
      failed: number;
      appFailed: number;
      infraFailed: number;
      skipped: number;
      unavailable: number;
      line: string;
    };
  };

  type CraftRunnerMod = {
    parseCraftArgs: (argv: string[], checkIds: string[], groups?: Record<string, string[]>) => { only: string[] | null };
    classifyCraftError: (err: unknown) => "infra" | "app";
    infraError: (msg: string) => Error;
    summarizeCraftResults: (results: Array<Record<string, unknown>>) => {
      ok: boolean;
      zeroExecuted: boolean;
      passed: number;
      failed: number;
      appFailed: number;
      infraFailed: number;
      skipped: number;
      unavailable: number;
      summaryLine: string;
      verdictLine: string;
    };
  };

  it("checks.mjs fails immediately on unknown --only, empty --only, unknown flags, and zero executed checks", async () => {
    const mod = await importMjs<ChecksMod>("ops/qa/checks.mjs");
    expect(() => mod.parseChecksArgs(["--only", "lint,typo"])).toThrow(/Unknown check id\(s\): typo/);
    expect(() => mod.parseChecksArgs(["--only", ""])).toThrow(/empty check id/i);
    expect(() => mod.parseChecksArgs(["--only", "lint,"])).toThrow(/empty check id/i);
    expect(() => mod.parseChecksArgs(["--only"])).toThrow(/requires a comma-separated list/);
    expect(() => mod.parseChecksArgs(["--bogus"])).toThrow(/Unknown option: --bogus/);

    const zero = mod.summarizeChecks({ results: [], skippedIds: mod.ALL });
    expect(zero.ok).toBe(false);
    expect(zero.line).toContain("zero checks executed");

    expect(mod.classifyCheckFailure({ out: "FAIL [infra] craft: Chrome did not start" })).toBe("infra");
    expect(mod.classifyCheckFailure({ spawnError: new Error("ENOENT") })).toBe("infra");
    expect(mod.classifyCheckFailure({ out: "AssertionError: expected 1 to be 2" })).toBe("app");

    const cliUnknown = spawnSync(process.execPath, [path.join(ROOT, "ops/qa/checks.mjs"), "--only", "does-not-exist"], {
      cwd: ROOT,
      encoding: "utf8"
    });
    expect(cliUnknown.status).toBe(2);
    expect(cliUnknown.stderr).toContain("Unknown check id(s): does-not-exist");
  });

  it("craft.mjs rejects unknown/empty --only, fails on zero executed checks, and separates unavailable and infra failures", async () => {
    const runner = await importMjs<CraftRunnerMod>("ops/qa/craft/runner.mjs");
    const cfg = await importMjs<{ CHECKS: Record<string, unknown>; CHECK_GROUPS: Record<string, string[]> }>(
      "ops/qa/craft/config.mjs"
    );
    const ids = Object.keys(cfg.CHECKS);

    expect(() => runner.parseCraftArgs(["--only", "not-a-check"], ids, cfg.CHECK_GROUPS)).toThrow(/Unknown craft check id\(s\): not-a-check/);
    expect(() => runner.parseCraftArgs(["--only", ""], ids, cfg.CHECK_GROUPS)).toThrow(/empty check id/i);
    expect(() => runner.parseCraftArgs(["--unknown-flag"], ids, cfg.CHECK_GROUPS)).toThrow(/Unknown option/);

    const expanded = runner.parseCraftArgs(["--only", "calm-audit"], ids, cfg.CHECK_GROUPS);
    expect(expanded.only).toEqual(cfg.CHECK_GROUPS["calm-audit"]);

    // Zero executed checks (all unavailable because Chrome is missing locally) must NEVER pass.
    const allUnavailable = runner.summarizeCraftResults([
      { id: "press", status: "unavailable" },
      { id: "contrast", status: "skipped" }
    ]);
    expect(allUnavailable.ok).toBe(false);
    expect(allUnavailable.zeroExecuted).toBe(true);
    expect(allUnavailable.unavailable).toBe(1);
    expect(allUnavailable.skipped).toBe(1);

    // Infra vs app breakdown.
    expect(runner.classifyCraftError(runner.infraError("Chrome failed to start"))).toBe("infra");
    expect(runner.classifyCraftError(new Error("expected 0 px shift, got 4 px"))).toBe("app");
    const mixed = runner.summarizeCraftResults([
      { id: "contrast", status: "passed" },
      { id: "press", status: "failed", failureKind: "app" },
      { id: "calm-audit-integrity", status: "failed", failureKind: "infra" },
      { id: "webfonts", status: "skipped" },
      { id: "focus-ring", status: "unavailable" }
    ]);
    expect(mixed.ok).toBe(false);
    expect(mixed.summaryLine).toContain("1 passed, 2 failed (1 app, 1 infra), 1 skipped, 1 unavailable");

    // Real CLI subprocess: unknown id fails at once; --static --only press executes 0 checks and fails.
    const cliUnknown = spawnSync(process.execPath, [path.join(ROOT, "ops/qa/craft.mjs"), "--only", "bogus"], {
      cwd: ROOT,
      encoding: "utf8"
    });
    expect(cliUnknown.status).toBe(2);
    expect(cliUnknown.stderr).toContain("Unknown craft check id(s): bogus");

    const cliZero = spawnSync(process.execPath, [path.join(ROOT, "ops/qa/craft.mjs"), "--static", "--only", "press"], {
      cwd: ROOT,
      encoding: "utf8"
    });
    expect(cliZero.status).toBe(1);
    expect(cliZero.stdout).toContain("zero checks executed");
  });
});

describe("Gallery manifest verification (ops/qa/gallery.mjs)", () => {
  type GalleryMod = {
    evaluateSideManifest: (
      dir: string,
      opts: { routes: string[]; widths: string; themes: string; hasScript?: boolean; exitOk?: boolean }
    ) => { complete: boolean; clean: boolean; failureKind: string | null; reasons: string[] };
    evaluateGalleryManifest: (input: {
      slice: string;
      before?: ReturnType<GalleryMod["evaluateSideManifest"]> | null;
      after: ReturnType<GalleryMod["evaluateSideManifest"]>;
    }) => { verified: boolean; status: string; failureKind: string | null; reasons: string[] };
    renderGalleryMarkdown: (
      dir: string,
      opts: { slice: string },
      evaluation: ReturnType<GalleryMod["evaluateGalleryManifest"]>
    ) => string;
  };

  function seedSide(
    dir: string,
    manifest: Record<string, unknown>,
    files: string[] = ["home-1440-dark.png"]
  ) {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(dir, f), Buffer.from([137, 80, 78, 71]));
    fs.writeFileSync(path.join(dir, "shots.json"), JSON.stringify(manifest, null, 2));
  }

  it("labels a complete, error-free manifest verified and rejects partial or errored manifests", async () => {
    const mod = await importMjs<GalleryMod>("ops/qa/gallery.mjs");
    const baseDir = makeTmp("gallery-test-");
    const afterDir = path.join(baseDir, "after");
    const spec = { routes: ["/"], widths: "1440", themes: "dark", hasScript: false, exitOk: true };

    seedSide(afterDir, {
      shots: [{ file: "home-1440-dark.png", route: "/", width: 1440, theme: "dark" }],
      consoleErrors: [],
      httpErrors: [],
      overflowIssues: [],
      contrastIssues: []
    });
    const okEval = mod.evaluateGalleryManifest({ slice: "demo", after: mod.evaluateSideManifest(afterDir, spec) });
    expect(okEval.verified).toBe(true);
    expect(okEval.status).toBe("verified");
    expect(mod.renderGalleryMarkdown(baseDir, { slice: "demo" }, okEval)).toContain("Status: **verified**");

    // Console error -> unverified (app failure), failure evidence kept.
    seedSide(afterDir, {
      shots: [{ file: "home-1440-dark.png", route: "/", width: 1440, theme: "dark" }],
      consoleErrors: [{ message: "Uncaught ReferenceError" }],
      httpErrors: [],
      overflowIssues: [],
      contrastIssues: []
    });
    const errEval = mod.evaluateGalleryManifest({ slice: "demo", after: mod.evaluateSideManifest(afterDir, spec) });
    expect(errEval.verified).toBe(false);
    expect(errEval.failureKind).toBe("app");
    const errMd = mod.renderGalleryMarkdown(baseDir, { slice: "demo" }, errEval);
    expect(errMd).toContain("Status: **UNVERIFIED**");
    expect(errMd).toContain("1 console error(s)");

    // Missing expected shot -> unverified.
    const missingEval = mod.evaluateGalleryManifest({
      slice: "demo",
      after: mod.evaluateSideManifest(afterDir, { ...spec, themes: "dark,light" })
    });
    expect(missingEval.verified).toBe(false);
    expect(missingEval.reasons.some((r) => r.includes("missing 1/2 expected shot(s)"))).toBe(true);

    // Missing shots.json + non-zero exit -> infra failure.
    const emptyDir = path.join(baseDir, "crashed");
    fs.mkdirSync(emptyDir, { recursive: true });
    const crashEval = mod.evaluateGalleryManifest({
      slice: "demo",
      after: mod.evaluateSideManifest(emptyDir, { ...spec, exitOk: false })
    });
    expect(crashEval.verified).toBe(false);
    expect(crashEval.failureKind).toBe("infra");
  });
});

describe("A long thread opens fast (ops/qa/craft/runner.mjs)", () => {
  interface Sample { ms: number; longest: number; atBottom: boolean; problems: string[] }
  const judge = async (over: Partial<Sample>[]) => {
    const { judgeThreadOpen } = await importMjs<{ judgeThreadOpen: (s: Sample[]) => { problems: string[] } }>("ops/qa/craft/runner.mjs");
    return judgeThreadOpen(over.map((o) => ({ ms: 100, longest: 0, atBottom: true, problems: [], ...o }))).problems;
  };

  it("forgives one slow opening, not two, and keeps the limits", async () => {
    expect(await judge([{}, { longest: 59, ms: 900 }, {}])).toEqual([]);
    expect(await judge([{ longest: 59 }, {}, { longest: 52 }])).toEqual(["longest task 59, 0, 52 ms, middle 52 (max 50)"]);
    expect(await judge([{ ms: 501 }, { ms: 502 }, {}])).toEqual(["took 501, 502, 100 ms, middle 501 (max 500)"]);
    expect(await judge([{ longest: NaN }, { longest: NaN }, { longest: NaN }])).toHaveLength(1);
  });

  it("fails when the content or the reading position is wrong in any opening", async () => {
    expect(await judge([{}, { problems: ["reader moved 4px"] }, {}])).toEqual(["opening 2: reader moved 4px"]);
    expect(await judge([{}, {}, { atBottom: false }])).toEqual(["opening 3: did not open at the newest turn"]);
  });
});

describe("Fast preflight (ops/qa/preflight.mjs)", () => {
  type PreflightMod = {
    runPreflight: (root?: string) => {
      pass: boolean;
      results: Array<{ id: string; pass: boolean; summary: string }>;
    };
  };

  it("passes on this repo and fails fast on STATE cap, LESSONS limit, stale ledger refs or an open iPhone transport", async () => {
    const mod = await importMjs<PreflightMod>("ops/qa/preflight.mjs");
    expect(mod.runPreflight(ROOT).pass).toBe(true);

    const tmp = makeTmp("preflight-");
    fs.mkdirSync(path.join(tmp, "docs/research/2027-01-01-ux-sample-check"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "STATE.md"), "x".repeat(2401));
    fs.writeFileSync(
      path.join(tmp, "docs/LESSONS.md"),
      Array.from({ length: 41 }, (_, i) => `- 2026-12-01: lesson ${i}`).join("\n") + "\n"
    );
    fs.writeFileSync(
      path.join(tmp, "docs/research/README.md"),
      "| Report | Date | Area | Depth | About |\n|---|---|---|---|---|\n| [S](2027-01-01-ux-sample-check/ledger.md) | 2027-01-01 | ux | — | |\n\n| Area | What goes there |\n|---|---|\n| `ux` | UX |\n"
    );
    fs.writeFileSync(path.join(tmp, "docs/research/2027-01-01-ux-sample-check/report.md"), "report\n");
    fs.mkdirSync(path.join(tmp, "apps/ios/App"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "apps/ios/App/Info.plist"), "<key>NSAllowsArbitraryLoads</key><true/>");
    fs.writeFileSync(
      path.join(tmp, "docs/research/2027-01-01-ux-sample-check/ledger.md"),
      "# Sample\n\n## Claims\n\n| ID | Recommendation | Status | Evidence / why |\n|---|---|---|---|\n| S01 | Missing | built | `src/missing.ts#nope` |\n"
    );

    const res = mod.runPreflight(tmp);
    expect(res.pass).toBe(false);
    expect(res.results.every((r) => !r.pass)).toBe(true);
  });
});

describe("Generated session state (ADR 0068)", () => {
  type Mod = { checkState: (root: string) => { pass: boolean; details?: string[] } };
  const pointer = "# State\n\n<!-- state: generated from docs/state -->\n";
  const check = async (files: Record<string, string>) => {
    const tmp = makeTmp("generated-state-");
    for (const [rel, text] of Object.entries({ "STATE.md": pointer, ...files })) {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), text);
    }
    return (await importMjs<Mod>("ops/qa/preflight.mjs")).checkState(tmp);
  };

  it("accepts short items, with detail below them", async () => {
    expect(await check({ "docs/state/next/calm.md": `Calm: slice 03.\n\n${"detail ".repeat(200)}\n` })).toMatchObject({ pass: true });
  });

  it.each([
    ["an old branch that brings the written state back", { "STATE.md": `${pointer}\n## Next\n- x\n` }, "pointer"],
    ["an item that is too long", { "docs/state/next/a.md": "x".repeat(281) }, "limit is 280"],
    ["an empty item", { "docs/state/next/a.md": "\n" }, "empty"],
    ["a folder nothing reads", { "docs/state/nexts/a.md": "x" }, "not read by anything"],
    ["a file outside the folders", { "docs/state/a.md": "x" }, "not read by anything"],
    ["a name that is not a slug", { "docs/state/next/My Plan.md": "x" }, "not read by anything"]
  ])("refuses %s", async (_, files, why) => {
    const res = await check(files as Record<string, string>);
    expect(res.pass).toBe(false);
    expect(res.details?.join("\n")).toContain(why);
  });

  it("this repo's STATE.md is the pointer, so CI refuses a written one", async () => {
    expect(fs.readFileSync(path.join(ROOT, "STATE.md"), "utf8")).toContain("<!-- state: generated from docs/state -->");
    expect(await (await importMjs<Mod>("ops/qa/preflight.mjs")).checkState(ROOT)).toMatchObject({ pass: true });
  });
});

describe("Change history recovery teardown lifecycle", () => {
  it("cancels cleanly on db.close() and cancelHistoryRecovery() without database-is-not-open warnings", async () => {
    const tmp = makeTmp("recovery-lifecycle-");
    const brainDir = path.join(tmp, "brain");
    fs.mkdirSync(brainDir, { recursive: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const { db, historyRecovery } = createAppServer({ adapters: [], dbPath: ":memory:", hubDir: tmp, brainDir });
      db.close();
      await historyRecovery;

      const second = createAppServer({ adapters: [], dbPath: ":memory:", hubDir: tmp, brainDir });
      await second.cancelHistoryRecovery();
      second.db.close();

      const third = createAppServer({ adapters: [], dbPath: ":memory:", hubDir: tmp, brainDir });
      await third.historyRecovery;
      third.db.close();

      const recoveryWarnings = warn.mock.calls.filter((args) =>
        String(args[0] ?? "").includes("change history recovery failed")
      );
      expect(recoveryWarnings).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});
