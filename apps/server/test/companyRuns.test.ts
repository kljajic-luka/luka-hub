import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { realShell, type Shell } from "../src/autoRun/runner.js";
import { agentSummary, CompanyBuilder, docsOnly, type CompanyBuilderOptions } from "../src/company/builder.js";
import { LATER_MS, type CompanyFindingInput } from "../src/company/findings.js";
import { comparePng, decodePng, encodePng } from "../src/company/imageDiff.js";
import { failureKey, sweepPaths, type TreeTest } from "../src/company/iosSweep.js";
import { registerCompanyRoutes } from "../src/modules/company/index.js";
import { runPaths, runShotFile } from "../src/company/runs.js";
import { companyTargets } from "../src/company/targets.js";
import { HubDatabase } from "../src/db.js";
import type { PushMessage } from "../src/watch/push.js";

/** ADR 0045, slice 2: a Go becomes a checked pull request, with the screens that changed. */

const dbs: HubDatabase[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  // Git's own housekeeping may still be writing for a moment.
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "runs-"));
  dirs.push(d);
  return d;
}

const WIDTH = 20;
const HEIGHT = 40;
/** A grey screen, with the pixels from `from` to `to` painted black. */
function screen(from = 0, to = 0): Buffer {
  const data = Buffer.alloc(WIDTH * HEIGHT * 3, 200);
  data.fill(0, from * 3, to * 3);
  return encodePng({ width: WIDTH, height: HEIGHT, channels: 3, data });
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const failing: CompanyFindingInput = {
  source: "ios-sweep",
  journey: "VisualQATests",
  action: "testMatrix()",
  stateClass: "simulator",
  invariant: "test-failure",
  title: "UI test fails: Home matrix. Expected a title",
  evidence: "XCTAssert failed",
  impact: 4,
  confidence: 4,
  effort: 2
};

const passing: TreeTest = { failures: [], shots: [{ name: "home.png", file: "a.png", test: "VisualQATests/testMatrix()", failure: false }] };

interface Setup {
  /** What the agent writes in the run's tree. */
  edits?: Record<string, string>;
  result?: TreeTest;
  /** One per test run, before falling back to `result`. */
  firstResults?: TreeTest[];
  mainFails?: boolean;
  ci?: "pass" | "fail";
  options?: Partial<CompanyBuilderOptions>;
}

function setup(o: Setup = {}) {
  const root = tmp();
  const origin = path.join(root, "origin.git");
  const repoDir = path.join(root, "MaliRitam");
  const stateDir = path.join(root, "state");
  execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "--quiet", origin, repoDir], { stdio: "ignore" });
  git(repoDir, "config", "user.name", "Test Owner");
  git(repoDir, "config", "user.email", "owner@example.com");
  fs.mkdirSync(path.join(repoDir, "scripts"));
  fs.writeFileSync(
    path.join(repoDir, "scripts", "check.sh"),
    [
      "if [ -e GATE_FAILS ]; then echo '✘ Test \"backup flags\" recorded an issue'; echo 'Build complete!' >&2; exit 1; fi",
      "if [ -e GATE_FLAKES ] && [ ! -e .seen ]; then touch .seen; echo '✘ Test \"clock\" recorded an issue'; exit 1; fi",
      ""
    ].join("\n")
  );
  git(repoDir, "add", "-A");
  git(repoDir, "commit", "--quiet", "-m", "chore: start");
  git(repoDir, "push", "--quiet", "origin", "HEAD:main");
  const sha = git(repoDir, "rev-parse", "HEAD");

  fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a@example.com" } }));

  const baseline = path.join(sweepPaths(stateDir, "maliritam").baselines, sha);
  fs.mkdirSync(baseline, { recursive: true });
  fs.writeFileSync(path.join(baseline, "home.png"), screen());
  fs.writeFileSync(path.join(baseline, "shots.json"), JSON.stringify({ sha, shots: [{ name: "home.png", test: "VisualQATests/testMatrix()", failure: true }] }));

  const db = new HubDatabase(":memory:");
  dbs.push(db);
  const finding = db.companyFindings.observe("maliritam", failing, new Date("2026-12-11T02:30:00Z"), sha).finding;

  const gh: string[][] = [];
  const pr = { state: "OPEN" };
  const shell: Shell = async (cmd, args, opts) => {
    const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
    if (cmd === "agy-fake") return { code: 1, stdout: "", stderr: "" };
    if (cmd === "gh") {
      gh.push(args);
      if (args[0] === "api") return ok("kljajic-luka\n");
      if (args[1] === "create") return ok("https://github.com/kljajic-luka/MaliRitam/pull/7\n");
      if (args[1] === "checks") return ok(JSON.stringify([{ name: "Tier 1", bucket: o.ci ?? "pass" }]));
      if (args[1] === "view") return ok(`${pr.state}\n`);
      return ok("");
    }
    if (cmd === "git" && args.join(" ") === "remote get-url origin") return ok("https://github.com/kljajic-luka/MaliRitam.git\n");
    return realShell(cmd, args, opts);
  };

  const pushes: PushMessage[] = [];
  const prompts: string[] = [];
  const builder = new CompanyBuilder({
    targets: companyTargets({}, root).map((t) => ({ ...t, repoDir })),
    stateDir,
    store: db.companyFindings,
    agyBin: "agy-fake",
    shell,
    ciPollMs: 1,
    push: { name: "fake", send: async (m) => void pushes.push(m) },
    agentTurn: async (input) => {
      prompts.push(input.prompt);
      for (const [file, text] of Object.entries(o.edits ?? { "ios/App/Home.swift": "let title = 1\n" })) {
        fs.mkdirSync(path.dirname(path.join(input.cwd, file)), { recursive: true });
        fs.writeFileSync(path.join(input.cwd, file), text);
      }
      return { errors: [], aborted: false, timedOut: false, finalText: "The title was missing. I added it." };
    },
    sweep: async () => ({ status: "done", at: "", sha, failing: o.mainFails === false ? [] : [failureKey(failing)] }),
    test: async (_target, t) => {
      fs.mkdirSync(t.attachments, { recursive: true });
      fs.writeFileSync(path.join(t.attachments, "a.png"), screen(WIDTH * 20, WIDTH * 24));
      return o.firstResults?.shift() ?? o.result ?? passing;
    },
    ...o.options
  });

  const go = async () => {
    db.companyFindings.decide(finding.id, "approved", new Date());
    await builder.tick();
    await builder.settled();
  };
  const current = () => db.companyFindings.get(finding.id)!;
  const run = () => builder.runs.list("maliritam")[0];
  return { root, origin, repoDir, stateDir, sha, db, finding, builder, gh, pr, pushes, prompts, go, current, run };
}

describe("a Go", () => {
  it("builds, checks and opens a pull request that waits for Luka's merge", async () => {
    const s = setup();
    await s.go();

    const run = s.run();
    expect(run.status).toBe("ready");
    expect(run.prNumber).toBe(7);
    expect(run.checks).toMatchObject({ gate: "passed", tests: "passed", screens: { compared: 1, changed: [{ name: "home.png" }] } });
    expect(s.prompts[0]).toContain("UI test fails: Home matrix");
    expect(s.current().status).toBe("building");
    // Pushed to the project, and never merged by the hub: it changes app code.
    expect(git(s.origin, "log", "-1", "--format=%an %s", run.branch!)).toContain("Test Owner fix:");
    expect(s.gh.some((a) => a[1] === "merge")).toBe(false);
    expect(runShotFile(s.stateDir, "maliritam", run.id, "diff-home.png")).not.toBeNull();
    expect(fs.existsSync(runPaths(s.stateDir, "maliritam", run.id).tree)).toBe(false);
    expect(s.pushes[0].title).toBe("Mali Ritam: ready to merge");

    s.pr.state = "MERGED";
    await s.builder.followPrs();
    expect(s.run().status).toBe("merged");
    expect(s.current().status).toBe("resolved");
  });

  it("merges a docs-only change itself", async () => {
    const s = setup({ edits: { "docs/NOTES.md": "note\n" }, result: passing, mainFails: false, options: {} });
    // A hand-filed proposal: no failing test has to turn green.
    const filed = s.db.companyFindings.observe("maliritam", { ...failing, source: "research", action: "docs" }, new Date(), s.sha).finding;
    s.db.companyFindings.decide(filed.id, "approved", new Date());
    await s.builder.tick();
    await s.builder.settled();
    expect(s.run().status).toBe("merged");
    expect(s.gh.find((a) => a[1] === "merge")).not.toContain("--admin");
    expect(s.db.companyFindings.get(filed.id)!.status).toBe("resolved");
  });

  it("goes back to the card with the reason when the test still fails", async () => {
    const s = setup({ result: { ...passing, failures: [failing] } });
    await s.go();
    expect(s.run()).toMatchObject({ status: "failed", reason: "The test it was meant to fix still fails." });
    expect(s.current()).toMatchObject({ status: "proposed", outcome: "The last run failed: The test it was meant to fix still fails." });
    expect(s.gh.some((a) => a[1] === "create")).toBe(false);
  });

  it("refuses files an agent may not touch", async () => {
    const s = setup({ edits: { ".github/workflows/x.yml": "on: push\n" } });
    await s.go();
    expect(s.run().reason).toContain(".github/workflows/x.yml");
    expect(s.gh.some((a) => a[1] === "create")).toBe(false);
  });

  it("stops at the project's own gate, saying what broke rather than how the build ended", async () => {
    const s = setup({ edits: { GATE_FAILS: "yes\n" } });
    await s.go();
    expect(s.run().checks).toMatchObject({ gate: "failed", tests: "failed" });
    expect(s.run()).toMatchObject({ status: "failed", reason: 'scripts/check.sh failed twice: ✘ Test "backup flags" recorded an issue' });
  });

  it("gives a flaky gate or QA test a second try, and says so", async () => {
    const gate = setup({ edits: { GATE_FLAKES: "yes\n", "ios/App/Home.swift": "let title = 1\n" } });
    await gate.go();
    expect(gate.run().status).toBe("ready");
    expect(gate.run().checks?.retried).toBe('check.sh: ✘ Test "clock" recorded an issue');

    const ui = setup({ firstResults: [{ ...passing, failures: [{ ...failing, action: "testOther()", title: "UI test fails: Other" }] }] });
    await ui.go();
    expect(ui.run().status).toBe("ready");
    expect(ui.run().checks?.retried).toBe("QA tests: UI test fails: Other");
  });

  it("starts no agent for something main no longer does", async () => {
    const s = setup({ mainFails: false });
    await s.go();
    expect(s.run().status).toBe("resolved");
    expect(s.prompts).toEqual([]);
    expect(s.current().status).toBe("resolved");
  });

  it("reports a red pull request instead of calling it ready", async () => {
    const s = setup({ ci: "fail" });
    await s.go();
    expect(s.run()).toMatchObject({ status: "failed", reason: "CI on the pull request: Tier 1 failed.", prNumber: 7 });
  });

  it("waits for the kill switch, the daily cap and whatever else holds it off", async () => {
    const held = setup({ options: { holdOff: () => "The hub is updating." } });
    await held.go();
    expect(held.run()).toBeUndefined();
    expect(held.builder.waitingReason()).toBe("The hub is updating.");

    const capped = setup({ options: { dailyCap: 0 } });
    await capped.go();
    expect(capped.builder.waitingReason()).toContain("Today's 0 runs are used");

    const stopped = setup();
    fs.mkdirSync(path.join(stopped.stateDir, "auto-run"), { recursive: true });
    fs.writeFileSync(path.join(stopped.stateDir, "auto-run", "STOP"), "");
    await stopped.go();
    expect(stopped.run()).toBeUndefined();
    expect(stopped.current().status).toBe("approved");
  });

  it("runs again after the hub died under it, once", () => {
    const s = setup();
    const die = () => {
      s.db.companyFindings.mark(s.finding.id, "building", "", new Date());
      s.builder.runs.save({ id: `r-${Math.random().toString(36).slice(2, 8)}`, project: "maliritam", findingId: s.finding.id, title: "t", status: "working", startedAt: new Date().toISOString() });
      s.builder.start();
    };
    // A held builder: recovery only, no new run.
    fs.mkdirSync(path.join(s.stateDir, "auto-run"), { recursive: true });
    fs.writeFileSync(path.join(s.stateDir, "auto-run", "STOP"), "");
    die();
    expect(s.current().status).toBe("approved");
    die();
    expect(s.current().status).toBe("proposed");
    void s.builder.stop();
  });

  it("does not start what was cancelled while it was checking the account", async () => {
    const s = setup();
    s.db.companyFindings.decide(s.finding.id, "approved", new Date());
    const tick = s.builder.tick();
    s.db.companyFindings.decide(s.finding.id, "later", new Date());
    await tick;
    await s.builder.settled();
    expect(s.run()).toBeUndefined();
    expect(s.current().status).toBe("later");
  });

  it("never opens a second pull request after a restart", () => {
    const s = setup();
    s.db.companyFindings.mark(s.finding.id, "building", "", new Date());
    s.builder.runs.save({ id: "r-open", project: "maliritam", findingId: s.finding.id, title: "t", status: "working", prNumber: 7, startedAt: new Date().toISOString() });
    s.builder.start();
    expect(s.run()).toMatchObject({ status: "ready", reason: expect.stringContaining("checks before merging") });
    expect(s.current().status).toBe("building");
    expect(s.prompts).toEqual([]);
    void s.builder.stop();
  });

  it("keeps the agent's summary, not its commentary or local paths", () => {
    const said = "Running the checks now.\nWaiting for the simulator.\nSUMMARY: The test waited for old copy in [Tests.swift](file:///tmp/run/tree/ios/Tests.swift#L2). I updated `waitForText` in /tmp/run/tree/ios/Tests.swift.";
    expect(agentSummary(said, "/tmp/run/tree")).toBe("The test waited for old copy in Tests.swift. I updated waitForText in ios/Tests.swift.");
    expect(agentSummary("Looking.\n\n**SUMMARY:** Done.", "/t")).toBe("Done.");
    expect(agentSummary("Looking.\nI fixed the title.\n", "/t")).toBe("I fixed the title.");
    expect(agentSummary("  ", "/t")).toBeUndefined();
  });

  it("merges by itself only markdown that is not the site", () => {
    expect(docsOnly(["docs/HANDOFF.md", "README.md"])).toBe(true);
    expect(docsOnly(["site/index.md"])).toBe(false);
    expect(docsOnly(["docs/a.md", "ios/App/Home.swift"])).toBe(false);
    expect(docsOnly([])).toBe(false);
  });
});

describe("the card's routes", () => {
  const api = (s: ReturnType<typeof setup>) => {
    const app = new Hono();
    registerCompanyRoutes(app, { targets: companyTargets({}, s.root), workspaceFor: (dir) => dir === path.join(s.root, "projects", "MaliRitam") ? "exact-repo" : undefined, stateDir: s.stateDir, store: s.db.companyFindings, now: () => new Date("2026-12-11T07:15:00Z") });
    return app;
  };
  const decide = (app: Hono, id: number, decision: string) =>
    app.request(`/api/company/maliritam/findings/${id}/decision`, { method: "POST", body: JSON.stringify({ decision }) });

  it("shows the proposal with its screenshot and takes Go, Later and Never", async () => {
    const s = setup();
    const app = api(s);
    const body = (await (await app.request("/api/company")).json()) as { projects: { proposals: { id: number; shot?: string; isNew: boolean }[] }[] };
    expect(body.projects[0]).toMatchObject({workspaceId: "exact-repo"});
    const [proposal] = body.projects[0].proposals;
    expect(proposal).toMatchObject({ id: s.finding.id, isNew: true });
    expect((await app.request(proposal.shot!)).headers.get("content-type")).toBe("image/png");

    expect((await decide(app, s.finding.id, "maybe")).status).toBe(400);
    expect((await decide(app, 999, "go")).status).toBe(404);
    const after = (await (await decide(app, s.finding.id, "go")).json()) as { project: { queued: unknown[]; proposals: unknown[]; canRun: boolean } };
    expect(after.project).toMatchObject({ queued: [{ id: s.finding.id }], proposals: [], canRun: false });
    await decide(app, s.finding.id, "never");
    expect(s.current().status).toBe("never");
  });

  it("serves a run's screens and nothing else", async () => {
    const s = setup();
    await s.go();
    const app = api(s);
    const run = s.run();
    expect((await app.request(`/api/company/maliritam/runs/${run.id}/shots/after-home.png`)).status).toBe(200);
    expect((await app.request(`/api/company/maliritam/runs/${run.id}/shots/..%2Frun.log`)).status).toBe(404);
    expect((await app.request(`/api/company/other/runs/${run.id}/shots/after-home.png`)).status).toBe(404);
    expect((await decide(app, s.finding.id, "later")).status).toBe(409);
  });
});

describe("Later", () => {
  it("comes back when the sweep still sees it a week on, and Never does not", () => {
    const s = setup();
    const t0 = new Date("2026-12-11T02:30:00Z");
    const seen = (ms: number) => s.db.companyFindings.observe("maliritam", failing, new Date(t0.getTime() + ms), s.sha);
    s.db.companyFindings.decide(s.finding.id, "later", t0);
    expect(seen(LATER_MS - 1000).finding.status).toBe("later");
    expect(seen(LATER_MS)).toMatchObject({ reopened: true, finding: { status: "proposed" } });
    s.db.companyFindings.decide(s.finding.id, "never", t0);
    expect(seen(LATER_MS * 4).finding.status).toBe("never");
  });
});

describe("the screenshot diff", () => {
  it("measures what changed below the status bar and highlights it", () => {
    expect(comparePng(screen(), screen())).toEqual({ changed: 0 });
    expect(comparePng(screen(), screen(0, WIDTH * 2)).changed).toBe(0);
    const diff = comparePng(screen(), screen(WIDTH * 20, WIDTH * 21));
    expect(diff.changed).toBeCloseTo(1 / 37, 3);
    const highlight = decodePng(diff.highlight!)!;
    expect([...highlight.data.subarray(WIDTH * 20 * 3, WIDTH * 20 * 3 + 3)]).toEqual([230, 0, 200]);
  });

  it("lines a scroll step up with main before calling it changed", () => {
    // A list that scrolls between bars that stay put.
    const list = (from: number, paint?: number) => {
      const data = Buffer.alloc(60 * 400 * 3, 240);
      for (let y = 40; y < 400; y += 1) {
        const item = y < 360 ? y + from : -1;
        for (let x = 0; x < 60; x += 1) {
          // Noise per pixel: only the true offset lines two of these up.
          const shade = item < 0 ? 20 : Math.imul(item * 1009 + x + 1, 2654435761) >>> 24;
          data.fill(y === paint ? 0 : shade, (y * 60 + x) * 3, (y * 60 + x) * 3 + 3);
        }
      }
      return encodePng({ width: 60, height: 400, channels: 3, data });
    };
    expect(comparePng(list(0), list(25)).changed).toBeGreaterThan(0.5);
    expect(comparePng(list(0), list(25), { scrolls: true }).changed).toBe(0);
    // A real change outside the strip that scrolled into view is still seen.
    expect(comparePng(list(0), list(25, 120), { scrolls: true }).changed).toBeGreaterThan(0);
    // And a change without any scrolling is not explained away.
    expect(comparePng(list(0), list(0, 120), { scrolls: true }).changed).toBeGreaterThan(0);
  });

  it("calls a different size, or a file it can't read, changed", () => {
    const small = encodePng({ width: 2, height: 2, channels: 3, data: Buffer.alloc(12) });
    expect(comparePng(screen(), small).changed).toBe(1);
    expect(comparePng(screen(), Buffer.from("nope")).changed).toBe(1);
  });
});
