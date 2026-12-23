import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * The affected-check selection, its diagnostics and the repository map (engineering audit slice 2).
 * When observation finds a miss, add the change that caused it to "never narrows" or to a case here.
 */
const ROOT = path.resolve(import.meta.dirname, "../../..");
const load = <T,>(rel: string) => import(pathToFileURL(path.join(ROOT, rel)).href) as Promise<T>;

interface Plan { full: string[] | null; checks: string[]; tests: "all" | string[]; craft: "all" | string[]; testTotal: number }
interface Found { file?: string; line?: number; name: string; message: string }
interface Result { id: string; status: string; failureKind?: string; diagnostics?: Found[] }
interface Affected {
  CRAFT_SCRIPTS: Record<string, string[]>;
  repoFiles: (root?: string) => string[];
  buildUsers: (files: string[], read: (f: string) => string) => { users: Map<string, Set<string>>; readsRepo: Set<string> };
  planAffected: (input: { changed: string[]; files: string[]; read: (f: string) => string }) => Plan;
  observe: (plan: Plan, results: Result[]) => { caught: string[]; missed: string[] };
  observeLine: (seen: { caught: string[]; missed: string[] }) => string;
  planLine: (plan: Plan & { changed: string[] }) => string;
}

let affected: Affected, files: string[], craftIds: string[];
const texts = new Map<string, string>();
const read = (f: string) => { if (!texts.has(f)) texts.set(f, fs.readFileSync(path.join(ROOT, f), "utf8")); return texts.get(f)!; };
const plan = (...changed: string[]) => affected.planAffected({ changed, files, read });

beforeAll(async () => {
  affected = await load<Affected>("ops/qa/affected.mjs");
  craftIds = Object.keys((await load<{ CHECKS: object }>("ops/qa/craft/config.mjs")).CHECKS);
  files = affected.repoFiles(ROOT);
});

// Reading every source file once takes a while on a busy Mac.
describe("which checks a change affects", { timeout: 30_000 }, () => {
  it("never narrows shared configuration, the checks themselves, protected areas or paths it does not know", () => {
    for (const file of [
      "package.json", "package-lock.json", "tsconfig.base.json", "vitest.config.ts", "eslint.config.mjs", ".dependency-cruiser.cjs", "knip.json", "ratchets.toml", "apps/web/vite.config.ts", ".github/workflows/ci.yml",
      "ops/qa/checks.mjs", "ops/qa/affected.mjs", "ops/qa/arch.mjs", "ops/qa/ratchets.mjs", "ops/qa/craft.mjs", "ops/prompts/autonomous-improvement.md",
      "apps/server/src/auth.ts", "apps/server/src/db.ts", "apps/server/src/gitPr.ts", "apps/server/src/autoRun/guardrails.ts", "apps/server/src/attachments/safety.ts",
      "packages/core/src/adapters/claudeGuard.ts", "packages/core/src/store/repoHubStore.ts", "somewhere/new.ts", "packages/other/src/a.ts"
    ]) {
      expect(plan(file), file).toMatchObject({ checks: ["preflight", "typecheck", "lint", "check:arch", "test", "build", "craft"], tests: "all", craft: "all" });
      expect(plan(file).full?.[0], file).toContain(file);
    }
    // One such file among many is enough.
    expect(plan("docs/ui-spec.md", "apps/server/src/auth.ts").tests).toBe("all");
  });

  it("selects the tests that import a file, directly, through others or through the core package", () => {
    expect(plan("apps/server/src/checkoutWatch.ts").tests).toEqual(expect.arrayContaining(["apps/server/test/liveChanges.test.ts", "apps/server/test/server.test.ts"]));
    expect(plan("packages/core/src/router.ts").tests).toEqual(expect.arrayContaining(["apps/server/test/server.test.ts"]));
    expect(plan("apps/web/src/utils/calmBar.ts").tests).toContain("apps/web/test/calmBar.test.ts");
    expect(plan("apps/server/test/helpers/autoRunFakes.ts").tests).toContain("apps/server/test/autoRunFlow.test.ts");
  });

  it("selects the tests that read a file from disk without importing it", () => {
    expect(plan("apps/web/src/styles.css").tests).toEqual(expect.arrayContaining(["apps/web/test/threadScrollLock.test.ts", "apps/server/test/craftGate.test.ts"]));
    expect(plan("apps/web/src/styles/tokens.css").tests).toEqual(expect.arrayContaining(["apps/web/test/motion.test.ts", "apps/server/test/craftGate.test.ts", "apps/server/test/craftLab.test.ts"]));
    expect(plan("ops/claude-window.py").tests).toContain("apps/server/test/claudeScreen.test.ts");
    expect(plan("apps/server/changes/freeze.py").tests).toBe("all");
    const sound = files.find((f) => f.startsWith("apps/web/public/sounds/"))!;
    expect(plan(sound).tests).toContain("apps/web/test/sounds.test.ts");
    const fixture = files.find((f) => f.startsWith("packages/core/test/fixtures/codex/"))!;
    expect(plan(fixture).tests).toContain("packages/core/test/codexAdapter.test.ts");
  });

  it("always selects the tests that can read the whole repository, also for a deleted file", () => {
    for (const changed of ["docs/ideas/anything.md", "STATE.md", "apps/web/src/utils/deleted.ts", "design/mascot/v2/soot.mjs"]) {
      expect(plan(changed).tests, changed).toEqual(expect.arrayContaining(["apps/server/test/researchLibrary.test.ts", "apps/server/test/verificationTrust.test.ts", "apps/server/test/craftGate.test.ts", "packages/core/test/brain.test.ts", "packages/core/test/repoHubStore.test.ts"]));
    }
  });

  it("keeps documents and tests away from the browser, and gives product code all of craft", () => {
    expect(plan("docs/ui-spec.md")).toMatchObject({ full: null, craft: [], checks: ["preflight", "test"] });
    expect(plan("apps/web/test/motion.test.ts")).toMatchObject({ craft: [], checks: ["preflight", "lint", "check:arch", "test"] });
    // The first two were mapped to a part of craft once, and a seeded crash in each was missed.
    for (const f of ["apps/web/src/components/AutoRunCard.tsx", "apps/web/src/components/inspector/ChangesReview.tsx", "apps/server/src/company/routes.ts", "apps/web/src/App.tsx", "apps/web/src/styles.css", "apps/web/src/utils/format.ts", "apps/server/src/server.ts", "packages/core/src/types.ts", "apps/web/public/manifest.webmanifest", "apps/web/index.html", "ops/qa/openThread.mjs", "ops/qa/craft/calmPage.mjs", "ops/qa/craft/browser.mjs"]) expect(plan(f).craft, f).toBe("all");
    expect(plan("ops/qa/craft/calmReplies.mjs").craft).toEqual(["calm-replies"]);
    // The widest of several changes wins.
    expect(plan("ops/qa/craft/calmReplies.mjs", "apps/web/src/App.tsx").craft).toBe("all");
  });

  it("keeps a Sotto change away from the browser and still runs what can catch its mistakes", () => {
    const swift = "apps/sotto/Sources/Sotto/App.swift";
    const cheap = ["preflight", "typecheck", "lint", "check:arch", "test"];
    const guards = ["apps/server/test/sottoApp.test.ts", "apps/server/test/sottoGolden.test.ts", "apps/server/test/sottoReport.test.ts"];
    for (const changed of [[swift], ["apps/sotto/Package.swift"], [swift, "apps/server/test/sottoApp.test.ts"], [swift, "ops/sotto/golden.json", "ops/sotto-golden.mjs", "ops/build-sotto-app.mjs"]]) {
      expect(plan(...changed), changed.join()).toMatchObject({ full: null, checks: cheap, craft: [] });
      expect(plan(...changed).tests, changed.join()).toEqual(expect.arrayContaining(guards));
    }
    // What else the change touches still gets everything it needs.
    expect(plan(swift, "apps/web/src/App.tsx")).toMatchObject({ full: null, checks: [...cheap, "build", "craft"], craft: "all" });
    expect(plan(swift, "apps/server/src/auth.ts")).toMatchObject({ checks: [...cheap, "build", "craft"], tests: "all", craft: "all" });
    expect(plan(swift, "package.json")).toMatchObject({ tests: "all", craft: "all" });
    expect(affected.planLine({ ...plan(swift), changed: [swift] })).toContain("none of these checks runs the Swift tests (swift test --package-path apps/sotto)");
    expect(affected.planLine({ ...plan("docs/ui-spec.md"), changed: ["docs/ui-spec.md"] })).not.toContain("Swift");
  });

  it("narrows a craft script only while craft.mjs is its one user", () => {
    const { users } = affected.buildUsers(files, read);
    for (const [script, ids] of Object.entries(affected.CRAFT_SCRIPTS)) {
      expect(files).toContain(script);
      if (script.endsWith(".mjs")) expect([...(users.get(script) ?? [])].filter((u) => u.startsWith("ops/") && u !== "ops/qa/affected.mjs"), script).toEqual(["ops/qa/craft.mjs"]);
      for (const id of ids) expect(craftIds).toContain(id);
    }
  });

  it("compares a full run with the selection and calls an unexplained failure a miss", () => {
    const narrow: Plan = { full: null, checks: ["preflight", "lint", "test", "craft"], tests: ["a.test.ts"], craft: ["press"], testTotal: 2 };
    const fail = (id: string, diagnostics: Found[] = [], failureKind = "app"): Result => ({ id, status: "failed", failureKind, diagnostics });
    const found = (over: Partial<Found>): Found => ({ name: "x", message: "y", ...over });
    expect(affected.observe(narrow, [fail("test", [found({ file: "a.test.ts" }), found({ file: "a.test.ts" })])])).toEqual({ caught: ["test: a.test.ts"], missed: [] });
    expect(affected.observe(narrow, [fail("test", [found({ file: "a.test.ts" }), found({ file: "b.test.ts" })])]).missed).toEqual(["test: b.test.ts"]);
    expect(affected.observe(narrow, [fail("craft", [found({ name: "focus-ring" })])]).missed).toEqual(["craft: focus-ring"]);
    expect(affected.observe(narrow, [fail("typecheck")]).missed).toEqual(["typecheck"]);
    // A crash that names nothing cannot be shown to be covered.
    expect(affected.observe(narrow, [fail("test")]).missed).toEqual(["test"]);
    expect(affected.observe({ ...narrow, tests: "all" }, [fail("test")])).toEqual({ caught: ["test"], missed: [] });
    expect(affected.observe(narrow, [fail("craft", [], "infra"), { id: "lint", status: "passed" }])).toEqual({ caught: [], missed: [] });
    expect(affected.observeLine({ caught: [], missed: ["craft: focus-ring"] })).toContain("would have MISSED craft: focus-ring");
  });

  it("--plan prints the selection and runs nothing", () => {
    const run = spawnSync(process.execPath, [path.join(ROOT, "ops/qa/checks.mjs"), "--plan", "--base", "HEAD"], { cwd: ROOT, encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/^affected by \d+ changed file\(s\): /);
    expect(run.stdout).toContain("not verification");
    const noBase = spawnSync(process.execPath, [path.join(ROOT, "ops/qa/checks.mjs"), "--plan", "--base", "no-such-ref"], { cwd: ROOT, encoding: "utf8" });
    expect(noBase.stdout).toContain("everything, because no no-such-ref to compare with");
  });
});

describe("what failed, in a few lines", () => {
  interface Diagnostics { diagnose: (id: string, input: { out?: string; report?: unknown; root?: string }) => Found[]; diagnosticLines: (found: Found[], max?: number) => string[] }
  let d: Diagnostics;
  beforeAll(async () => { d = await load<Diagnostics>("ops/qa/diagnostics.mjs"); });

  it("reads each check's own output", () => {
    expect(d.diagnose("typecheck", { out: "\u001b[31mapps/server/src/a.ts(12,3): error TS2322: Type 'x' is wrong.\u001b[0m\n" })).toEqual([{ file: "apps/server/src/a.ts", line: 12, name: "TS2322", message: "Type 'x' is wrong." }]);
    expect(d.diagnose("lint", { root: "/r", out: "\n/r/ops/a.mjs\n  3:7  error  'x' is not defined  no-undef\n  4:1  warning  meh  other\n\n✖ 2 problems\n" })).toEqual([{ file: "ops/a.mjs", line: 3, name: "no-undef", message: "'x' is not defined" }]);
    expect(d.diagnose("preflight", { out: "ok   ledgers     fine\nFAIL state-cap   STATE.md 2500/2400 chars (+100 over cap)\n" })).toEqual([{ name: "state-cap", message: "STATE.md 2500/2400 chars (+100 over cap)" }]);
    expect(d.diagnose("check:arch", { out: "ok   ratchets       0.0 s\nFAIL depcruise      1.2 s\n  error core-no-apps: packages/core/src/a.ts -> apps/server/src/b.ts\n" })).toEqual([{ name: "depcruise", message: "error core-no-apps: packages/core/src/a.ts -> apps/server/src/b.ts" }]);
    expect(d.diagnose("craft", { report: { results: [{ id: "press", status: "failed", failureKind: "app", summary: "1 problem(s)", details: ["no spring"] }, { id: "contrast", status: "passed" }] } })).toEqual([{ name: "press", kind: "app", message: "1 problem(s): no spring" }]);
  });

  it("names the test, the line and the first line of the reason, and a file that never loaded", () => {
    const report = { testResults: [
      { name: "/r/apps/web/test/a.test.ts", status: "failed", assertionResults: [
        { status: "passed", fullName: "fine", failureMessages: [] },
        { status: "failed", fullName: "adds one", failureMessages: ["AssertionError: expected 1 to be 2\n    at /r/apps/web/src/a.ts:9:1\n    at /r/apps/web/test/a.test.ts:14:22"] }
      ] },
      { name: "/r/apps/web/test/b.test.ts", status: "failed", message: "Cannot find module 'gone'\nmore", assertionResults: [] }
    ] };
    expect(d.diagnose("test", { report, root: "/r" })).toEqual([
      { file: "apps/web/test/a.test.ts", line: 14, name: "adds one", message: "AssertionError: expected 1 to be 2" },
      { file: "apps/web/test/b.test.ts", name: "did not load", message: "Cannot find module 'gone'" }
    ]);
    expect(d.diagnose("test", { report: null, root: "/r" })).toEqual([]);
  });

  it("stays short", () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ file: "a.ts", line: i + 1, name: "n", message: "m" }));
    const lines = d.diagnosticLines(many);
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe("  a.ts:1  n: m");
    expect(lines.at(-1)).toBe("  +4 more in the log");
  });
});

describe("waiting and retrying (ops/qa/wait.mjs)", () => {
  interface Wait {
    waitInPage: (page: unknown, expression: string, ms: number) => Promise<boolean>;
    until: (page: unknown, expression: string, ms: number, what: string) => Promise<void>;
    startWithRetry: <T>(what: string, attempt: (n: number) => Promise<T>, o?: { note?: (t: string) => void; pauseMs?: number }) => Promise<T>;
  }

  it("looks once even when the time is already up, and names what never came", async () => {
    const w = await load<Wait>("ops/qa/wait.mjs");
    const page = (answers: boolean[]) => ({ evaluate: async () => answers.shift() ?? false, sleep: async () => undefined });
    expect(await w.waitInPage(page([true]), "x", 0)).toBe(true);
    expect(await w.waitInPage(page([false, false, true]), "x", 1000)).toBe(true);
    await expect(w.until(page([]), "x", 0, "the menu closed")).rejects.toThrow("timed out after 0 ms: the menu closed");
  });

  it("starts an outside program at most twice and says so", async () => {
    const w = await load<Wait>("ops/qa/wait.mjs");
    const notes: string[] = [];
    const o = { note: (t: string) => { notes.push(t); }, pauseMs: 0 };
    expect(await w.startWithRetry("Chrome", async (n) => { if (n === 1) throw new Error("no port\nmore"); return n; }, o)).toBe(2);
    expect(notes).toEqual(["infra: Chrome failed once (no port); trying once more"]);
    let tries = 0;
    await expect(w.startWithRetry("Chrome", async () => { tries += 1; throw new Error("gone"); }, o)).rejects.toThrow("gone");
    expect(tries).toBe(2);
  });
});

describe("the repository map (docs/MAP.md)", () => {
  it("names only files, symbols, tests and craft checks that exist, and stays short", () => {
    const text = read("docs/MAP.md");
    const known = new Set(files);
    const tests = new Set(files.filter((f) => f.endsWith(".test.ts")).map((f) => path.basename(f)));
    const wrong: string[] = [];
    let checked = 0;
    for (const [, token] of text.matchAll(/`([^`\n]+)`/g)) {
      const [file, symbol] = [token!.split("#")[0]!, token!.split("#").slice(1).join("#")];
      if (/^(?:apps|packages|ops|design|docs)\/.+\.\w+$/.test(file) && !file.includes("*")) {
        checked += 1;
        if (!known.has(file)) wrong.push(`missing file ${file}`);
        else if (symbol && !read(file).includes(symbol)) wrong.push(`${file} no longer has ${symbol}`);
      } else if (/^\w+\.test\.ts$/.test(token!)) {
        if (!tests.has(token!)) wrong.push(`missing test ${token}`);
      }
    }
    for (const [, ids] of text.matchAll(/craft ((?:`[a-z0-9-]+`(?:, )?)+)/g)) for (const [, id] of ids!.matchAll(/`([a-z0-9-]+)`/g)) if (!craftIds.includes(id!)) wrong.push(`missing craft check ${id}`);
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(60);
    expect(text.split("\n").length).toBeLessThanOrEqual(90);
  });
});
