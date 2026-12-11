import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import type { Shell, ShellOptions, ShellResult } from "../src/autoRun/runner.js";
import type { CompanyFindingInput } from "../src/company/findings.js";
import {
  attachmentName,
  BASELINES_KEPT,
  baselineShots,
  buildFailureFinding,
  failureFindings,
  pickSimulator,
  readSweepState,
  sweepIosTarget,
  sweepPaths
} from "../src/company/iosSweep.js";
import { companyTargets, findTarget, maliRitamDir, xcodeEnv, XCODE_DEVELOPER_DIR, type CompanyTarget } from "../src/company/targets.js";

/** ADR 0045, slice 1: project targets, the company proposal store and the iOS QA sweep. */

const dbs: HubDatabase[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function newDb() {
  const db = new HubDatabase(":memory:");
  dbs.push(db);
  return db;
}

function tmp(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}

const t0 = new Date("2026-12-11T01:37:00.000Z");
const later = (min: number) => new Date(t0.getTime() + min * 60_000);

function input(over: Partial<CompanyFindingInput> = {}): CompanyFindingInput {
  return {
    source: "ios-sweep",
    journey: "LittleRhythmVisualQATests",
    action: "testgeneratevisualqascreenshotmatrix",
    stateClass: "simulator",
    invariant: "test-failure",
    title: "UI test fails: LittleRhythmVisualQATests.testGenerateVisualQAScreenshotMatrix()",
    evidence: "XCTAssertTrue failed",
    impact: 4,
    confidence: 4,
    effort: 3,
    ...over
  };
}

describe("company targets", () => {
  it("pilots Mali Ritam, with the clone path from HUB_MALIRITAM_DIR or ~/Desktop/MaliRitam", () => {
    expect(maliRitamDir({}, "/Users/x")).toBe("/Users/x/projects/MaliRitam");
    expect(maliRitamDir({ HUB_MALIRITAM_DIR: "/srv/mr" }, "/Users/x")).toBe("/srv/mr");
    const [t] = companyTargets({}, "/Users/x");
    expect(t).toMatchObject({ id: "maliritam", repo: "kljajic-luka/MaliRitam", kind: "ios" });
    expect(t.ios.tests).toContain("LittleRhythmUITests/LittleRhythmVisualQATests");
    expect(findTarget("Mali Ritam", companyTargets({}, "/Users/x"))?.id).toBe("maliritam");
    expect(findTarget("nope", companyTargets({}, "/Users/x"))).toBeUndefined();
  });
});

describe("Xcode selection", () => {
  it("picks Xcode.app when xcode-select points elsewhere, unless DEVELOPER_DIR is set", () => {
    expect(xcodeEnv({ PATH: "/bin" }, () => true)).toEqual({ PATH: "/bin", DEVELOPER_DIR: XCODE_DEVELOPER_DIR });
    expect(xcodeEnv({ DEVELOPER_DIR: "/Applications/Xcode-beta.app/Contents/Developer" }, () => true).DEVELOPER_DIR).toBe(
      "/Applications/Xcode-beta.app/Contents/Developer"
    );
    expect(xcodeEnv({ PATH: "/bin" }, () => false)).toEqual({ PATH: "/bin" });
  });
});

describe("company proposal store", () => {
  it("proposes a new finding and counts a second sighting on the same key", () => {
    const store = newDb().companyFindings;
    const first = store.observe("maliritam", input(), t0, "aaa1111");
    expect(first).toMatchObject({ created: true, reopened: false, finding: { status: "proposed", frequency: 1, project: "maliritam" } });
    const again = store.observe("maliritam", input({ evidence: "line 88 this time" }), later(1440), "bbb2222");
    expect(again.created).toBe(false);
    expect(again.finding.frequency).toBe(2);
    expect(again.finding.score).toBeGreaterThan(first.finding.score);
    expect(store.observations(first.finding.id).map((o) => o.sha)).toEqual(["bbb2222", "aaa1111"]);
  });

  it("keeps projects apart and never touches the hub's own auto-run queue", () => {
    const db = newDb();
    db.companyFindings.observe("maliritam", input(), t0);
    expect(db.companyFindings.observe("other", input(), t0).created).toBe(true);
    expect(db.companyFindings.list("maliritam")).toHaveLength(1);
    expect(db.findings.list()).toHaveLength(0);
  });

  it("takes Luka's Go, Later and Never; Never is a tombstone and a resolved finding seen again comes back", () => {
    const store = newDb().companyFindings;
    const a = store.observe("maliritam", input(), t0).finding;
    expect(store.decide(a.id, "never", later(1), "intentional")?.outcome).toBe("Never, said Luka: intentional");
    const seen = store.observe("maliritam", input(), later(2));
    expect(seen.finding.status).toBe("never");
    expect(seen.reopened).toBe(false);

    const b = store.observe("maliritam", input({ journey: "FullAppTourUITests" }), t0).finding;
    expect(store.decide(b.id, "approved", later(1))?.status).toBe("approved");
    expect(store.decide(b.id, "later", later(2))?.status).toBe("later");
    expect(store.counts("maliritam")).toMatchObject({ never: 1, later: 1, proposed: 0 });
    expect(store.decide(999, "approved", later(3))).toBeNull();
  });

  it("re-proposes a resolved finding as a regression, and leaves one being built alone", () => {
    const db = newDb();
    const store = db.companyFindings;
    const f = store.observe("maliritam", input(), t0).finding;
    // Slice 2 moves findings to building/resolved; here the row is set directly.
    (db as unknown as { db: { prepare(sql: string): { run(...a: unknown[]): void } } }).db
      .prepare(`UPDATE company_findings SET status = 'resolved' WHERE id = ?`)
      .run(f.id);
    const back = store.observe("maliritam", input(), later(60));
    expect(back).toMatchObject({ reopened: true, finding: { status: "proposed", outcome: "Seen again after it was resolved." } });
    (db as unknown as { db: { prepare(sql: string): { run(...a: unknown[]): void } } }).db
      .prepare(`UPDATE company_findings SET status = 'building' WHERE id = ?`)
      .run(f.id);
    expect(store.decide(f.id, "never", later(61))?.status).toBe("building");
  });
});

describe("iOS sweep parsers", () => {
  it("picks the first available iPhone on the newest iOS runtime", () => {
    const json = JSON.stringify({
      devices: {
        "com.apple.CoreSimulator.SimRuntime.iOS-26-4": [{ udid: "OLD", name: "iPhone 17", isAvailable: true }],
        "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [
          { udid: "IPAD", name: "iPad Pro", isAvailable: true },
          { udid: "GONE", name: "iPhone 18", isAvailable: false },
          { udid: "NEW", name: "iPhone 18 Pro", isAvailable: true }
        ],
        "com.apple.CoreSimulator.SimRuntime.watchOS-12-0": [{ udid: "W", name: "iPhone-ish watch", isAvailable: true }]
      }
    });
    expect(pickSimulator(json, "iPhone")).toEqual({ udid: "NEW", name: "iPhone 18 Pro", runtime: "com.apple.CoreSimulator.SimRuntime.iOS-27-2" });
    expect(pickSimulator(json, "iPod")).toBeNull();
    expect(pickSimulator("not json", "iPhone")).toBeNull();
  });

  it("turns summary failures into one proposal per failing test, accessibility apart", () => {
    const found = failureFindings({
      result: "Failed",
      testFailures: [
        { testIdentifierString: "LittleRhythmVisualQATests/testGenerateVisualQAScreenshotMatrix()", targetName: "LittleRhythmUITests", failureText: "XCTAssertTrue failed - line 42" },
        { testIdentifierString: "LittleRhythmVisualQATests/testGenerateVisualQAScreenshotMatrix()", failureText: "second message, same test" },
        { testIdentifierString: "R9AccessibilityUITests/testWelcomeProfileAndHomeDay()", failureText: "Contrast below 4.5:1" },
        { failureText: "no identifier" }
      ]
    });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ journey: "LittleRhythmVisualQATests", invariant: "test-failure", impact: 4, stateClass: "simulator" });
    expect(found[0].action).toBe("testgeneratevisualqascreenshotmatrix");
    expect(found[0].evidence).toContain("LittleRhythmUITests: LittleRhythmVisualQATests/");
    expect(found[1]).toMatchObject({ journey: "R9AccessibilityUITests", invariant: "accessibility", impact: 3 });
    // Readable on a phone: the test in words and what failed, without the Swift names and XCTAssert noise.
    expect(found[0].title).toBe("UI test fails: Generate visual QA screenshot matrix. line 42");
    expect(found[1].title).toBe("Accessibility audit fails: Welcome profile and home day. Contrast below 4.5:1");
    expect(failureFindings({ result: "Passed", testFailures: [] })).toEqual([]);
    expect(failureFindings(null)).toEqual([]);
  });

  it("names a broken build by its first compiler error", () => {
    const f = buildFailureFinding("Compiling…\n/x/HomeView.swift:12:5: error: cannot find 'foo' in scope\n** TEST FAILED **");
    expect(f).toMatchObject({ journey: "build", invariant: "build", impact: 5 });
    expect(f.title).toContain("error: cannot find 'foo' in scope");
  });

  it("keeps the names the tests gave their screenshots", () => {
    expect(attachmentName("01-onboarding-light_0_6F1C2B3A-1234-4ABC-9DEF-0123456789AB.png")).toBe("01-onboarding-light.png");
    expect(attachmentName("01-onboarding-light.png_0_6F1C2B3A-1234-4ABC-9DEF-0123456789AB.png")).toBe("01-onboarding-light.png");
    expect(attachmentName("Screen Shot / home.png")).toBe("Screen-Shot-home.png");
    const shots = baselineShots([
      {
        testIdentifier: "LittleRhythmVisualQATests/testGenerateVisualQAScreenshotMatrix()",
        attachments: [
          { exportedFileName: "A.png", suggestedHumanReadableName: "02-home-empty-light_0_6F1C2B3A-1234-4ABC-9DEF-0123456789AB.png" },
          { exportedFileName: "B.png", suggestedHumanReadableName: "02-home-empty-light_1_7F1C2B3A-1234-4ABC-9DEF-0123456789AB.png", isAssociatedWithFailure: true },
          { exportedFileName: "C.txt", suggestedHumanReadableName: "log.txt" }
        ]
      }
    ]);
    expect(shots.map((s) => [s.name, s.file, s.failure])).toEqual([
      ["02-home-empty-light.png", "A.png", false],
      ["02-home-empty-light-2.png", "B.png", true]
    ]);
    expect(baselineShots({})).toEqual([]);
  });
});

/** A fake machine: git, simctl, xcodebuild and xcresulttool answer from a script. */
function fakeShell(o: {
  sha?: string;
  test?: "pass" | "fail" | "no-build" | "no-bundle" | "crash" | "timeout";
  calls: { cmd: string; args: string[]; cwd: string; env?: NodeJS.ProcessEnv }[];
}): Shell {
  const sha = o.sha ?? "abc1234def";
  return async (cmd: string, args: string[], opts: ShellOptions): Promise<ShellResult> => {
    o.calls.push({ cmd, args, cwd: opts.cwd, env: opts.env });
    // The real shell crashes the process when it cannot open the log (first real sweep, 2026-12-11).
    if (opts.logFile && !fs.existsSync(path.dirname(opts.logFile))) throw new Error(`log folder missing for ${cmd}: ${opts.logFile}`);
    const ok = (stdout = ""): ShellResult => ({ code: 0, stdout, stderr: "" });
    if (cmd === "git" && args[0] === "rev-parse") return ok(`${sha}\n`);
    if (cmd === "git" && args[0] === "worktree" && args[1] === "add") {
      fs.mkdirSync(args[4], { recursive: true });
      return ok();
    }
    if (cmd === "git" || cmd === "bash") return ok();
    if (cmd === "xcrun" && args[0] === "simctl" && args[1] === "list") {
      return ok(JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [{ udid: "U1", name: "iPhone 18", isAvailable: true }] } }));
    }
    if (cmd === "xcrun" && args[0] === "simctl") return ok();
    if (cmd === "xcodebuild") {
      const bundle = args[args.indexOf("-resultBundlePath") + 1];
      if (o.test === "no-build") return { code: 65, stdout: "/x/A.swift:1:1: error: boom\n** TEST FAILED **", stderr: "" };
      if (o.test === "no-bundle") return { code: 70, stdout: "", stderr: "xcodebuild: simulator went away" };
      fs.mkdirSync(bundle, { recursive: true });
      if (o.test === "timeout") return { code: 143, stdout: "", stderr: "", timedOut: true };
      return { code: o.test === "fail" || o.test === "crash" ? 65 : 0, stdout: "", stderr: "" };
    }
    if (cmd === "xcrun" && args[0] === "xcresulttool" && args[1] === "get") {
      const failures =
        o.test === "fail" ? [{ testIdentifierString: "FullAppTourUITests/testTour()", failureText: "Tab bar missing" }] : [];
      return ok(JSON.stringify({ result: failures.length ? "Failed" : "Passed", testFailures: failures }));
    }
    if (cmd === "xcrun" && args[0] === "xcresulttool" && args[1] === "export") {
      const out = args[args.indexOf("--output-path") + 1];
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, "X1.png"), "png-1");
      fs.writeFileSync(path.join(out, "X2.png"), "png-2");
      fs.writeFileSync(
        path.join(out, "manifest.json"),
        JSON.stringify([
          {
            testIdentifier: "LittleRhythmVisualQATests/testGenerateVisualQAScreenshotMatrix()",
            attachments: [
              { exportedFileName: "X1.png", suggestedHumanReadableName: "01-onboarding-light_0_6F1C2B3A-1234-4ABC-9DEF-0123456789AB.png" },
              { exportedFileName: "X2.png", suggestedHumanReadableName: "03-home-populated-dark_0_6F1C2B3A-1234-4ABC-9DEF-0123456789AC.png" }
            ]
          }
        ])
      );
      return ok();
    }
    return { code: 127, stdout: "", stderr: `unexpected ${cmd}` };
  };
}

function setup() {
  const stateDir = tmp("company-state-");
  const repoDir = tmp("company-repo-");
  fs.mkdirSync(path.join(repoDir, ".git"));
  const target: CompanyTarget = { ...companyTargets({ HUB_MALIRITAM_DIR: repoDir })[0] };
  return { stateDir, repoDir, target, db: newDb() };
}

describe("iOS sweep", () => {
  it("sweeps main on a fresh worktree, keeps the screenshots as the baseline, and skips the same main next time", async () => {
    const { stateDir, target, db } = setup();
    const calls: { cmd: string; args: string[]; cwd: string; env?: NodeJS.ProcessEnv }[] = [];
    const env = { PATH: "/bin", DEVELOPER_DIR: "/Applications/Xcode.app/Contents/Developer" };
    const state = await sweepIosTarget(target, { shell: fakeShell({ test: "pass", calls }), stateDir, store: db.companyFindings, now: () => t0, env });
    expect(state).toMatchObject({ status: "done", sha: "abc1234def", issues: 0, created: 0, screenshots: 2 });
    const p = sweepPaths(stateDir, "maliritam");
    expect(fs.readdirSync(path.join(p.baselines, "abc1234def")).sort()).toEqual(["01-onboarding-light.png", "03-home-populated-dark.png", "shots.json"]);
    expect(fs.existsSync(p.tree)).toBe(false);
    expect(fs.existsSync(p.lockFile)).toBe(false);

    const xb = calls.find((c) => c.cmd === "xcodebuild");
    expect(xb?.args).toEqual(
      expect.arrayContaining([
        "-only-testing:LittleRhythmUITests/LittleRhythmVisualQATests",
        "-destination",
        "platform=iOS Simulator,id=U1",
        "CODE_SIGNING_ALLOWED=NO"
      ])
    );
    expect(xb?.cwd).toBe(p.tree);
    expect(xb?.env?.DEVELOPER_DIR).toBe("/Applications/Xcode.app/Contents/Developer");
    expect(calls.some((c) => c.cmd === "bash" && c.args[0] === "scripts/gen-xcodeproj.sh" && c.cwd === p.tree)).toBe(true);

    const again = await sweepIosTarget(target, { shell: fakeShell({ test: "pass", calls: [] }), stateDir, store: db.companyFindings, now: () => later(60) });
    expect(again.skipped).toBe(true);
    const forced = await sweepIosTarget(target, { shell: fakeShell({ test: "pass", calls: [] }), stateDir, store: db.companyFindings, now: () => later(60), force: true });
    expect(forced.skipped).toBeUndefined();
  });

  it("proposes failing tests and a main that does not build", async () => {
    const { stateDir, target, db } = setup();
    const failing = await sweepIosTarget(target, { shell: fakeShell({ test: "fail", calls: [] }), stateDir, store: db.companyFindings, now: () => t0 });
    expect(failing).toMatchObject({ status: "done", issues: 1, created: 1 });
    expect(db.companyFindings.list("maliritam")[0]).toMatchObject({ journey: "FullAppTourUITests", status: "proposed" });

    const broken = await sweepIosTarget(target, { shell: fakeShell({ sha: "fff9999", test: "no-build", calls: [] }), stateDir, store: db.companyFindings, now: () => later(1440) });
    expect(broken).toMatchObject({ status: "done", issues: 1, created: 1, screenshots: 0 });
    expect(db.companyFindings.list("maliritam").map((f) => f.invariant)).toContain("build");
  });

  it("fails without a finding when the machine, not the app, is the problem", async () => {
    const { stateDir, target, db } = setup();
    const res = await sweepIosTarget(target, { shell: fakeShell({ test: "no-bundle", calls: [] }), stateDir, store: db.companyFindings, now: () => t0 });
    expect(res.status).toBe("failed");
    expect(res.reason).toContain("no result bundle");
    expect(db.companyFindings.list("maliritam")).toHaveLength(0);
    expect(readSweepState(stateDir, "maliritam")?.status).toBe("failed");
  });

  it("calls a run that broke without a failing test, or timed out, a machine failure and keeps no baseline", async () => {
    const { stateDir, target, db } = setup();
    const crash = await sweepIosTarget(target, { shell: fakeShell({ test: "crash", calls: [] }), stateDir, store: db.companyFindings, now: () => t0 });
    expect(crash).toMatchObject({ status: "failed", reason: "xcodebuild exited 65 with no failing test in the summary." });
    const slow = await sweepIosTarget(target, { shell: fakeShell({ test: "timeout", calls: [] }), stateDir, store: db.companyFindings, now: () => later(10) });
    expect(slow).toMatchObject({ status: "failed", reason: "xcodebuild test timed out." });
    expect(fs.existsSync(sweepPaths(stateDir, "maliritam").baselines)).toBe(false);
    expect(db.companyFindings.list("maliritam")).toHaveLength(0);
  });

  it("explains a missing clone, and lets only one sweep run at a time", async () => {
    const { stateDir, target, db } = setup();
    const missing = await sweepIosTarget({ ...target, repoDir: path.join(stateDir, "nope") }, { shell: fakeShell({ calls: [] }), stateDir, store: db.companyFindings, now: () => t0 });
    expect(missing).toMatchObject({ status: "failed" });
    expect(missing.reason).toContain("HUB_MALIRITAM_DIR");

    const p = sweepPaths(stateDir, "maliritam");
    fs.writeFileSync(p.lockFile, String(process.ppid));
    const calls: { cmd: string; args: string[]; cwd: string }[] = [];
    const busy = await sweepIosTarget(target, { shell: fakeShell({ calls }), stateDir, store: db.companyFindings, now: () => t0 });
    expect(busy).toMatchObject({ skipped: true, locked: true });
    expect(calls).toHaveLength(0);
    fs.writeFileSync(p.lockFile, "999999999");
    const stale = await sweepIosTarget(target, { shell: fakeShell({ test: "pass", calls: [] }), stateDir, store: db.companyFindings, now: () => t0 });
    expect(stale.status).toBe("done");
  });

  it("keeps a week of baselines", async () => {
    const { stateDir, target, db } = setup();
    for (let i = 0; i < BASELINES_KEPT + 2; i++) {
      await sweepIosTarget(target, { shell: fakeShell({ sha: `sha${i}`, test: "pass", calls: [] }), stateDir, store: db.companyFindings, now: () => later(i) });
      const dir = path.join(sweepPaths(stateDir, "maliritam").baselines, `sha${i}`);
      const at = new Date(t0.getTime() + i * 1000);
      fs.utimesSync(dir, at, at);
    }
    const kept = fs.readdirSync(sweepPaths(stateDir, "maliritam").baselines).sort();
    expect(kept).toHaveLength(BASELINES_KEPT);
    expect(kept).not.toContain("sha0");
  });
});
