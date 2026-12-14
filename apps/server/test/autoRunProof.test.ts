import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadError, outcome, parseProofSpec, proofSection, redReason, verifyProof, type ProofEnv, type QaShotsReport, type VitestReport } from "../src/autoRun/proof.js";
import { defaultQaShots, defaultVitest, goodProof, goodQaProof, vitestReport } from "./helpers/autoRunFakes.js";

/** The proof protocol and verifier (ADR 0032): red on the base for the stated reason, frozen, green on head. */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-proof-"));
  dirs.push(d);
  return d;
};

const [failing] = goodProof.failing;
const [control] = goodProof.controls;
const file = failing.file;

describe("proof.json", () => {
  it("accepts the documented shape", () => {
    expect(parseProofSpec(goodProof).spec).toEqual(goodProof);
    expect(parseProofSpec({ untestable: "Only a screenshot shows the clipped header." })).toEqual({ untestable: "Only a screenshot shows the clipped header." });
  });

  it("rejects unknown and missing properties, paths that are not tests, and mixed roles", () => {
    const bad = (raw: unknown) => parseProofSpec(raw).error;
    expect(bad({ ...goodProof, note: "x" })).toMatch(/unknown property note/);
    expect(bad({ invariant: "x", files: [file], failing: goodProof.failing })).toMatch(/missing controls/);
    expect(bad({ ...goodProof, failing: [{ ...failing, extra: 1 }] })).toMatch(/unknown property extra/);
    expect(bad({ ...goodProof, failing: [{ file, name: failing.name }] })).toMatch(/missing failureText/);
    expect(bad({ ...goodProof, files: ["apps/web/src/App.tsx"] })).toMatch(/not a repo-relative test file/);
    expect(bad({ ...goodProof, files: ["apps/web/test/../../src/x.test.ts"] })).toMatch(/not a repo-relative test file/);
    expect(bad({ ...goodProof, failing: [{ ...failing, file: "apps/web/test/other.test.ts" }] })).toMatch(/not one of the proof files/);
    expect(bad({ ...goodProof, controls: [{ file, name: failing.name }] })).toMatch(/both failing and a control/);
    expect(bad({ ...goodProof, invariant: "two\nlines" })).toMatch(/one sentence/);
    expect(bad({ untestable: "why", files: [] })).toMatch(/unknown property files/);
    expect(bad([goodProof])).toMatch(/not a JSON object/);

    expect(parseProofSpec(goodQaProof).spec).toEqual(goodQaProof);
    expect(bad({ ...goodQaProof, script: "apps/web/src/App.tsx" })).toMatch(/not a repo-relative \.mjs\/\.js file/);
    expect(bad({ ...goodQaProof, script: "apps/web/test/foo.ts" })).toMatch(/not a repo-relative \.mjs\/\.js file/);
    expect(bad({ ...goodQaProof, routes: [] })).toMatch(/1 to 6 routes/);
    expect(bad({ ...goodQaProof, routes: ["home"] })).toMatch(/must start with \//);
    expect(bad({ ...goodQaProof, controls: [] })).toMatch(/1 to 12 control labels/);
    expect(bad({ ...goodQaProof, extra: 1 })).toMatch(/unknown property extra/);
  });
});

describe("reading Vitest's report", () => {
  it("only a clean assertion failure with the expected text counts as red", () => {
    const red = (message: string) => redReason({ file, name: failing.name, status: "failed", message }, "expected 2 to be 1");
    expect(red("AssertionError: expected 2 to be 1 // Object.is equality")).toBeNull();
    expect(red("AssertionError: expected 3 to be 1")).toMatch(/does not contain "expected 2 to be 1"/);
    expect(red("TestTimeoutError: Test timed out in 5000ms.")).toMatch(/timed out/);
    expect(red("TypeError: briefResume is not a function")).toMatch(/TypeError.*not an assertion/);
    expect(redReason({ file, name: failing.name, status: "skipped" }, "x")).toMatch(/skipped/);
    expect(redReason({ file, name: failing.name, status: "missing" }, "x")).toMatch(/not found/);
  });

  it("a file that did not load, or ran nothing, is INVALID", () => {
    const report = vitestReport([], { [file]: "Cannot find module '../src/autoRun/strays.js'" });
    expect(loadError(report, file)).toMatch(/did not load: Cannot find module/);
    expect(loadError({ testResults: [] }, file)).toMatch(/was not collected/);
    expect(loadError({ testResults: [{ name: `/x/${file}`, message: "", assertionResults: [] }] }, file)).toMatch(/collected no tests/);
  });

  it("matches tests by 'describe > name' or Vitest's full name, and flags duplicates", () => {
    const report = vitestReport([
      { file, name: "brief > resumes in one tap", status: "passed" },
      { file, name: "brief > twice", status: "passed" },
      { file, name: "brief > twice", status: "passed" }
    ]);
    expect(outcome(report, { file, name: "brief > resumes in one tap" }).status).toBe("passed");
    expect(outcome(report, { file, name: "brief resumes in one tap" }).status).toBe("passed");
    expect(outcome(report, { file, name: "brief > twice" }).status).toBe("ambiguous");
    expect(outcome(report, { file, name: "brief > nope" }).status).toBe("missing");
  });
});

/** A scripted repo: the red commit's changes, blobs per revision, and Vitest per tree. */
function env(o: {
  redChanges?: string;
  blob?: (rev: string, file: string) => string | null;
  vitest?: (tree: "base" | "head") => VitestReport | null;
  shots?: (tree: "base" | "head", run: number) => QaShotsReport | null;
  log?: string[];
}) {
  const root = tmp();
  const calls: string[] = [];
  let shotsRun = 0;
  const e: ProofEnv = {
    repoDir: root,
    treesDir: path.join(root, "trees", "a1"),
    outDir: path.join(root, "out"),
    git: async (args) => {
      calls.push(`git ${args.join(" ")}`);
      const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
      if (args[0] === "diff-tree") return ok(o.redChanges ?? `A\t${file}\n`);
      if (args[0] === "rev-parse") {
        const [rev, f] = args[args.length - 1].split(":");
        const b = o.blob ? o.blob(rev, f) : `blob-${f}`;
        return b ? ok(`${b}\n`) : { code: 1, stdout: "", stderr: "" };
      }
      if (args[0] === "worktree" && args[1] === "add") fs.mkdirSync(args[args.length - 2], { recursive: true });
      if (args[0] === "cat-file") return ok("test('x', () => {});\n");
      return ok();
    },
    run: async (cmd, args, cwd) => {
      const tree = path.basename(cwd) as "base" | "head";
      if (cmd === "node" && args[0] === "ops/qa/shots.mjs") {
        shotsRun += 1;
        calls.push(`shots ${tree}`);
        const out = args[args.indexOf("--out") + 1];
        const report = o.shots ? o.shots(tree, shotsRun) : defaultQaShots(tree, goodQaProof.script, goodQaProof.routes);
        if (report) {
          fs.mkdirSync(out, { recursive: true });
          fs.writeFileSync(path.join(out, "shots.json"), JSON.stringify(report));
        }
        return { code: report ? 0 : 1, stdout: "", stderr: report ? "" : "boot error" };
      }
      calls.push(`vitest ${tree}`);
      const out = args.find((a) => a.startsWith("--outputFile="))!.slice("--outputFile=".length);
      const report = (o.vitest ?? defaultVitest)(tree);
      if (report) fs.writeFileSync(out, JSON.stringify(report));
      return { code: 1, stdout: "", stderr: "boom" };
    },
    prepareDeps: async () => ({ ok: true }),
    sweep: async (dirs) => void calls.push(`sweep ${dirs.map((d) => path.basename(d)).join(",")}`),
    now: () => new Date("2026-12-09T10:00:00Z")
  };
  return { env: e, calls };
}

const pair = { spec: goodProof, base: "base000", head: "head000", redCommit: "red0000" };

describe("verifyProof", () => {
  it("red then green writes a receipt bound to base, head and red commit, and removes its checkouts", async () => {
    const { env: e, calls } = env({});
    const v = await verifyProof(e, pair);
    expect(v.status).toBe("proved");
    if (v.status !== "proved") return;
    expect(v.receipt).toMatchObject({ kind: "vitest", base: "base000", head: "head000", redCommit: "red0000", files: [file], invariant: goodProof.invariant });
    expect(v.receipt.baseResult[0]).toMatchObject({ status: "failed", message: expect.stringContaining("expected 2 to be 1") });
    expect(v.receipt.headResult[0].status).toBe("passed");
    expect(v.receipt.controls.base[0].status).toBe("passed");
    expect(v.receipt.proofHash).toMatch(/^[0-9a-f]{64}$/);
    expect(v.receipt.envHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(fs.readFileSync(path.join(e.outDir, "proof-receipt.json"), "utf8")).head).toBe("head000");
    expect(calls.filter((c) => c.startsWith("vitest"))).toEqual(["vitest base", "vitest head"]);
    expect(calls).toContain(`git worktree add --detach --quiet ${path.join(e.treesDir, "base")} base000`);
    expect(calls).toContain(`git worktree remove --force ${path.join(e.treesDir, "head")}`);
    // Orphans in the checkouts are stopped before they are removed.
    expect(calls.indexOf("sweep base,head")).toBeLessThan(calls.indexOf(`git worktree remove --force ${path.join(e.treesDir, "base")}`));
    expect(fs.existsSync(path.join(e.treesDir, "base"))).toBe(false);
    expect(proofSection({ status: "proved", receipt: v.receipt })).toMatch(/Failed before: `brief > resumes in one tap` \(AssertionError: expected 2 to be 1/);
  });

  it("negative control: a test that already passes on the base is not eligible", async () => {
    const { env: e } = env({ vitest: () => defaultVitest("head") });
    expect(await verifyProof(e, pair)).toMatchObject({ status: "passes-on-base", reason: expect.stringContaining("already passes on main") });
  });

  it("negative control: a base failure that is an import error is INVALID, not red", async () => {
    const { env: e, calls } = env({ vitest: (tree) => (tree === "base" ? vitestReport([], { [file]: "Cannot find module '../src/briefResume.js'" }) : defaultVitest("head")) });
    expect(await verifyProof(e, pair)).toMatchObject({ status: "invalid", reason: expect.stringContaining("did not load: Cannot find module") });
    expect(calls).not.toContain("vitest head");
    expect(calls).toContain("sweep base,head");
  });

  it("negative control: an edited proof file is caught before anything runs", async () => {
    const { env: e, calls } = env({ blob: (rev, f) => (rev === "head000" ? `edited-${f}` : `blob-${f}`) });
    const v = await verifyProof(e, pair);
    expect(v).toMatchObject({ status: "frozen-edited", reason: expect.stringContaining(file) });
    expect(calls.some((c) => c.startsWith("vitest"))).toBe(false);
  });

  it("INVALID: a timeout, a non-assertion error, a skip, a wrong reason or a red control", async () => {
    const base = (failingMsg: string | null, controlStatus: "passed" | "failed" = "passed") => () =>
      vitestReport([
        failingMsg === null ? { file, name: failing.name, status: "skipped" } : { file, name: failing.name, status: "failed", message: failingMsg },
        { file, name: control.name, status: controlStatus, ...(controlStatus === "failed" ? { message: "AssertionError: x" } : {}) }
      ]);
    for (const [vitest, why] of [
      [base("TestTimeoutError: Test timed out in 5000ms."), /timed out/],
      [base("TypeError: x is not a function"), /not an assertion/],
      [base(null), /skipped/],
      [base("AssertionError: expected 3 to be 1"), /does not contain/],
      [base("AssertionError: expected 2 to be 1", "failed"), /control .* does not pass on the base/],
      [() => null, /wrote no report/]
    ] as const) {
      const { env: e } = env({ vitest });
      expect(await verifyProof(e, pair)).toMatchObject({ status: "invalid", reason: expect.stringMatching(why) });
    }
  });

  it("the red commit may only add or change tests, and must hold every proof file", async () => {
    const run = async (redChanges: string) => verifyProof(env({ redChanges }).env, pair);
    expect(await run(`A\t${file}\nM\tapps/web/src/App.tsx\n`)).toMatchObject({ status: "bad-proof", reason: expect.stringContaining("more than tests: apps/web/src/App.tsx") });
    expect(await run(`A\t${file}\nD\tapps/web/test/old.test.ts\n`)).toMatchObject({ status: "bad-proof", reason: expect.stringContaining("deletes or renames") });
    expect(await run("A\tapps/web/test/other.test.ts\n")).toMatchObject({ status: "bad-proof", reason: expect.stringContaining("not in the red commit") });
  });

  it("a control outside the proof files must be a test the change leaves alone", async () => {
    const other = "apps/web/test/neighbour.test.ts";
    const spec = { ...goodProof, controls: [{ file: other, name: "neighbour > works" }] };
    const report = (tree: "base" | "head") =>
      vitestReport([
        tree === "base" ? { file, name: failing.name, status: "failed", message: "AssertionError: expected 2 to be 1" } : { file, name: failing.name, status: "passed" },
        { file: other, name: "neighbour > works", status: "passed" }
      ]);
    expect((await verifyProof(env({ vitest: report }).env, { ...pair, spec })).status).toBe("proved");
    const changed = env({ vitest: report, blob: (rev, f) => (f === other && rev === "head000" ? "changed" : `blob-${f}`) }).env;
    expect(await verifyProof(changed, { ...pair, spec })).toMatchObject({ status: "bad-proof", reason: expect.stringContaining("changed in this run") });
  });

  it("head that does not make the proof pass is sent back", async () => {
    const { env: e } = env({ vitest: () => defaultVitest("base") });
    expect(await verifyProof(e, pair)).toMatchObject({ status: "head-failed", reason: expect.stringContaining('"brief > resumes in one tap" failed') });
  });
});

describe("before and after (ADR 0065, slice 4)", () => {
  const withPictures = { ...pair, webAffected: true, auditRoutes: ["/"], pictures: {} };

  it("takes main's screenshots next to the change's, and says when nothing shows", async () => {
    const { env: e, calls } = env({});
    const v = await verifyProof(e, withPictures);
    expect(v).toMatchObject({ status: "proved", pictures: null });
    // Nothing differs, so no second set is taken.
    expect(calls.filter((c) => c.startsWith("shots"))).toEqual(["shots head", "shots base"]);
  });

  it("a hub on main that does not start, or a throw, never touches the verdict", async () => {
    const dead = await verifyProof(env({ shots: (tree) => (tree === "base" ? null : defaultQaShots(tree, goodQaProof.script, goodQaProof.routes)) }).env, withPictures);
    expect(dead.status).toBe("proved");
    expect(dead).not.toHaveProperty("pictures");
    const boom = await verifyProof(
      env({
        shots: (tree) => {
          if (tree === "base") throw new Error("no chrome");
          return defaultQaShots(tree, goodQaProof.script, goodQaProof.routes);
        }
      }).env,
      withPictures
    );
    expect(boom.status).toBe("proved");
    expect(boom).not.toHaveProperty("pictures");
  });

  it("nobody asked: nothing is taken", async () => {
    const { env: e, calls } = env({});
    expect(await verifyProof(e, { ...pair, webAffected: true, auditRoutes: ["/"] })).not.toHaveProperty("pictures");
    expect(calls.filter((c) => c.startsWith("shots"))).toEqual(["shots head"]);
  });
});

const qaPair = { spec: goodQaProof, base: "base000", head: "head000", redCommit: "red0000" };
const qaRed = `A\t${goodQaProof.script}\n`;

describe("verifyProof: qa-script and screenshot audit (slice 4)", () => {
  it("runs twice on base and twice on head, checks the audit, and writes a qa-script receipt", async () => {
    const { env: e, calls } = env({ redChanges: qaRed });
    const v = await verifyProof(e, qaPair);
    expect(v.status).toBe("proved");
    if (v.status !== "proved") return;
    expect(v.receipt).toMatchObject({ kind: "qa-script", runs: 2, routes: ["/?autoRuns=1"], files: [goodQaProof.script] });
    expect(v.receipt.audit).toMatchObject({ ok: true, consoleErrors: 0, httpErrors: 0, overflowIssues: 0, contrastIssues: 0 });
    expect(calls.filter((c) => c.startsWith("shots"))).toEqual(["shots base", "shots base", "shots head", "shots head"]);
    expect(proofSection({ status: "proved", receipt: v.receipt })).toContain("2 runs each");
    expect(proofSection({ status: "proved", receipt: v.receipt })).toContain("Screenshot audit on head (/?autoRuns=1): clean");
  });

  it("negative controls for qa-script: passes-on-base, INVALID, frozen-edited, flaky, and audit-failed", async () => {
    // 1. Passes on base (both runs pass) -> passes-on-base
    expect(await verifyProof(env({ redChanges: qaRed, shots: () => defaultQaShots("head", goodQaProof.script, goodQaProof.routes) }).env, qaPair)).toMatchObject({
      status: "passes-on-base"
    });

    // 2. Base failure that is a boot error (no shots.json), load error, missing selector (error, not assertion), or failed control -> INVALID
    expect(await verifyProof(env({ redChanges: qaRed, shots: () => null }).env, qaPair)).toMatchObject({ status: "invalid", reason: /boot error|wrote no shots\.json/ });
    expect(
      await verifyProof(
        env({
          redChanges: qaRed,
          shots: () => ({ scriptResult: { status: "load-error", loadError: "SyntaxError: Unexpected token" } })
        }).env,
        qaPair
      )
    ).toMatchObject({ status: "invalid", reason: /SyntaxError/ });
    expect(
      await verifyProof(
        env({
          redChanges: qaRed,
          shots: () => ({
            scriptResult: {
              status: "failed",
              controlsPassed: goodQaProof.controls,
              controlFailures: [],
              failures: [{ kind: "error", name: "Error", message: "Timed out waiting for .missing-selector" }]
            }
          })
        }).env,
        qaPair
      )
    ).toMatchObject({ status: "invalid", reason: /not an assertion/ });
    expect(
      await verifyProof(
        env({
          redChanges: qaRed,
          shots: () => ({
            scriptResult: {
              status: "control-failed",
              controlsPassed: [],
              controlFailures: [{ control: goodQaProof.controls[0], kind: "assertion", message: "control broke" }],
              failures: []
            }
          })
        }).env,
        qaPair
      )
    ).toMatchObject({ status: "invalid", reason: /does not pass on the base/ });

    // 3. Edited script at head -> frozen-edited
    expect(
      await verifyProof(env({ redChanges: qaRed, blob: (rev, f) => (rev === "head000" ? `edited-${f}` : `blob-${f}`) }).env, qaPair)
    ).toMatchObject({ status: "frozen-edited" });

    // 4. Flaky on head (fails run 1, passes only on retry run 2) -> head-failed
    expect(
      await verifyProof(
        env({
          redChanges: qaRed,
          shots: (tree, run) => (tree === "head" && run === 3 ? defaultQaShots("base", goodQaProof.script, goodQaProof.routes) : defaultQaShots(tree, goodQaProof.script, goodQaProof.routes))
        }).env,
        qaPair
      )
    ).toMatchObject({ status: "head-failed", reason: /Flaky proof on head/ });

    // 5. Head audit shows a console error -> audit-failed
    expect(
      await verifyProof(
        env({
          redChanges: qaRed,
          shots: (tree) => ({ ...defaultQaShots(tree, goodQaProof.script, goodQaProof.routes), ...(tree === "head" ? { consoleErrors: [{ route: "/?autoRuns=1", message: "TypeError: boom" }] } : {}) })
        }).env,
        qaPair
      )
    ).toMatchObject({ status: "audit-failed", reason: /console error: TypeError: boom/ });
  });

  it("requires a clean head screenshot audit when a vitest change touches apps/web/src", async () => {
    const { env: okEnv, calls } = env({
      shots: () => defaultQaShots("head", undefined, ["/"])
    });
    const ok = await verifyProof(okEnv, { ...pair, webAffected: true, auditRoutes: ["/"] });
    expect(ok.status).toBe("proved");
    if (ok.status === "proved") expect(ok.receipt.audit?.ok).toBe(true);
    expect(calls).toContain("shots head");

    const bad = await verifyProof(
      env({
        shots: () => ({ ...defaultQaShots("head"), overflowIssues: [{ route: "/", width: 320, delta: 24 }] })
      }).env,
      { ...pair, webAffected: true, auditRoutes: ["/"] }
    );
    expect(bad).toMatchObject({ status: "audit-failed", reason: /overflow on \/ at 320px/ });
  });
});
