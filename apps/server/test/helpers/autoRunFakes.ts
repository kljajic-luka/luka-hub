import fs from "node:fs";
import path from "node:path";
import type { PullRequestSnapshot } from "../../src/autoRun/guardrails.js";
import type { AgentTurn, AgentTurnInput, AgentTurnResult } from "../../src/autoRun/agentTurn.js";
import type { FindingInput, FindingStore } from "../../src/autoRun/findings.js";
import { HubDatabase } from "../../src/db.js";
import type { QaShotsReport, VitestReport } from "../../src/autoRun/proof.js";
import { COVERAGE_PROMPT_HEAD } from "../../src/autoRun/coverage.js";
import type { Reviewer, ReviewerReply } from "../../src/autoRun/review.js";
import type { ClaudeLane, Shell, ShellOptions } from "../../src/autoRun/runner.js";

/** Shared fakes for the auto-run tests: no real git remote, gh, npm or agy. */

export function pr(overrides: Partial<PullRequestSnapshot> = {}): PullRequestSnapshot {
  return {
    number: 40,
    state: "OPEN",
    isDraft: false,
    baseRefName: "main",
    headRefOid: "abc",
    mergeable: "MERGEABLE",
    labels: [{ name: "auto-run" }],
    files: [{ path: "apps/web/src/App.tsx", additions: 10, deletions: 2 }],
    statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "SUCCESS" }],
    ...overrides
  };
}

/**
 * A fake machine: git, npm and gh answer from a script, and every call is recorded.
 * `hold` lets a test pause a command (a push, the CI poll, the merge) until it says so.
 */
export function fakeShell(
  o: {
    numstat: string;
    ci?: "passed" | "failed" | "pending";
    hold?: (cmd: string, args: string[], opts: ShellOptions) => Promise<void> | void;
    /** Answers a call before the defaults do (undefined falls through). */
    on?: (cmd: string, args: string[], opts: ShellOptions) => { code: number; stdout?: string; stderr?: string } | undefined;
    /** What Vitest reports for the proof on each tree (default: red on the base, green on head). */
    vitest?: (tree: "base" | "head", files: string[]) => VitestReport | null;
    /** What `ops/qa/shots.mjs` reports on each tree (with or without `--script`). */
    shots?: (tree: "base" | "head", o: { run: number; script?: string; routes: string[]; out: string }) => QaShotsReport | null;
    /** Files reported in the red commit (`git diff-tree`). Defaults to `goodProof.files`. */
    redFiles?: string[];
    /** A proof file's blob at head (default: unchanged since the red commit). */
    headBlob?: (file: string) => string;
  } = { numstat: "" }
) {
  const calls: { cmd: string; args: string[]; cwd: string }[] = [];
  let merged = false;
  let shotsRun = 0;
  const snapshot = () => ({
    ...pr({ state: merged ? "MERGED" : "OPEN" }),
    statusCheckRollup:
      o.ci === "pending"
        ? [{ name: "verify", status: "IN_PROGRESS", conclusion: null }]
        : [{ name: "verify", status: "COMPLETED", conclusion: o.ci === "failed" ? "FAILURE" : "SUCCESS" }]
  });
  const shell: Shell = async (cmd, args, opts: ShellOptions) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    await o.hold?.(cmd, args, opts);
    const custom = o.on?.(cmd, args, opts);
    if (custom) return { stdout: "", stderr: "", ...custom };
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    if (cmd === "agy" && args[0] === "models") return ok("gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\n");
    if (cmd === "node" && args[0] === "ops/qa/shots.mjs") {
      shotsRun += 1;
      const out = args[args.indexOf("--out") + 1];
      const scriptIdx = args.indexOf("--script");
      const script = scriptIdx >= 0 ? args[scriptIdx + 1] : undefined;
      const routes: string[] = [];
      args.forEach((a, i) => {
        if (a === "--route" && args[i + 1]) routes.push(args[i + 1]);
      });
      const tree = path.basename(opts.cwd) === "base" ? "base" : "head";
      const report = o.shots ? o.shots(tree, { run: shotsRun, script, routes, out }) : defaultQaShots(tree, script, routes);
      if (out && report) {
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(path.join(out, "shots.json"), JSON.stringify(report));
        for (const s of report.shots ?? []) {
          if (s.file) fs.writeFileSync(path.join(out, s.file), "png");
        }
      }
      return { code: report ? 0 : 1, stdout: "", stderr: "" };
    }
    if (cmd === "npx" && args.includes("vitest")) {
      const out = args.find((a) => a.startsWith("--outputFile="))?.slice("--outputFile=".length);
      const files = args.slice(args.indexOf("run") + 1).filter((a) => !a.startsWith("-"));
      const tree = path.basename(opts.cwd) === "base" ? "base" : "head";
      const report = (o.vitest ?? defaultVitest)(tree, files);
      if (out && report) fs.writeFileSync(out, JSON.stringify(report));
      return { code: report && tree === "head" ? 0 : 1, stdout: "", stderr: "" };
    }
    if (cmd === "git") {
      // The proof verifier (ADR 0032): the red commit, frozen blobs, the review's diff.
      if (args[0] === "rev-list" && args.includes("--reverse")) return ok("red1\nabc\n");
      if (args[0] === "diff-tree") return ok((o.redFiles ?? goodProof.files).map((f) => `A\t${f}`).join("\n") + "\n");
      if (args[0] === "rev-parse" && args.includes("--verify")) {
        const [rev, file] = args[args.length - 1].split(":");
        return ok(`${rev === "abc" && o.headBlob ? o.headBlob(file) : `blob-${file}`}\n`);
      }
      if (args[0] === "cat-file" || args[0] === "show") return ok("import { it } from 'vitest';\n");
      if (args[0] === "diff" && args.includes("--no-ext-diff")) return ok(diffFromNumstat(o.numstat));
      if (args[0] === "worktree" && args[1] === "add") {
        const dir = args[args.length - 2];
        fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
        return ok();
      }
      if (args[0] === "remote") return ok("https://github.com/kljajic-luka/luka-hub.git\n");
      if (args[0] === "rev-list") return ok("1\n");
      if (args[0] === "rev-parse") return ok(args.includes("HEAD") ? "abc\n" : "base\n");
      if (args[0] === "diff" && args.includes("--numstat")) return ok(o.numstat);
      return ok();
    }
    if (cmd === "npm" && args[0] === "ci") {
      fs.mkdirSync(path.join(opts.cwd, "node_modules"), { recursive: true });
      fs.writeFileSync(path.join(opts.cwd, "node_modules", ".package-lock.json"), "{}");
      return ok();
    }
    if (cmd === "gh") {
      if (args[0] === "api") return ok("kljajic-luka\n");
      if (args[0] === "pr" && args[1] === "list") return ok("[]");
      if (args[0] === "pr" && args[1] === "create") return ok("https://github.com/kljajic-luka/luka-hub/pull/7\n");
      if (args[0] === "pr" && args[1] === "merge") {
        merged = true;
        return ok();
      }
      if (args[0] === "pr" && args[1] === "view" && args.includes("--jq")) return ok(merged ? "MERGED\tfeedc0de\n" : "OPEN\t\n");
      if (args[0] === "pr" && args[1] === "view") return ok(JSON.stringify(snapshot()));
      return ok();
    }
    return ok();
  };
  return { shell, calls, pushed: () => calls.some((c) => c.cmd === "git" && c.args[0] === "push" && !c.args.includes("--delete")) };
}

export const goodResult = { type: "fix", slug: "brief-resume", title: "Resume from the brief", body: "## What and why\nx", notice: "One tap." };

/** The proof spec a well-behaved run writes (ADR 0032). */
export const goodProof = {
  invariant: "Opening the brief resumes the last thread in one tap.",
  files: ["apps/web/test/briefResume.test.ts"],
  failing: [{ file: "apps/web/test/briefResume.test.ts", name: "brief > resumes in one tap", failureText: "expected 2 to be 1" }],
  controls: [{ file: "apps/web/test/briefResume.test.ts", name: "brief > still lists the threads" }]
};

type FakeTest = { file: string; name: string; status: "passed" | "failed" | "skipped"; message?: string };

/** A Vitest JSON report: tests by "describe > name", and files that did not load. */
export function vitestReport(tests: FakeTest[], loadErrors: Record<string, string> = {}): VitestReport {
  const files = [...new Set([...tests.map((t) => t.file), ...Object.keys(loadErrors)])];
  return {
    testResults: files.map((file) => ({
      name: `/tmp/tree/${file}`,
      status: loadErrors[file] || tests.some((t) => t.file === file && t.status === "failed") ? "failed" : "passed",
      message: loadErrors[file] ?? "",
      assertionResults: loadErrors[file]
        ? []
        : tests
            .filter((t) => t.file === file)
            .map((t) => {
              const parts = t.name.split(" > ");
              return { ancestorTitles: parts.slice(0, -1), title: parts[parts.length - 1], fullName: parts.join(" "), status: t.status, failureMessages: t.message ? [t.message] : [] };
            })
    }))
  };
}

const [failingTest] = goodProof.failing;
const [controlTest] = goodProof.controls;

/** Red on the base for the stated reason with a green control; green on head. */
export function defaultVitest(tree: "base" | "head"): VitestReport {
  return vitestReport([
    tree === "base"
      ? { file: failingTest.file, name: failingTest.name, status: "failed", message: "AssertionError: expected 2 to be 1 // Object.is equality\n    at briefResume.test.ts:9:20" }
      : { file: failingTest.file, name: failingTest.name, status: "passed" },
    { file: controlTest.file, name: controlTest.name, status: "passed" }
  ]);
}

/** A `qa-script` proof spec (ADR 0032, slice 4). */
export const goodQaProof = {
  kind: "qa-script" as const,
  invariant: "The header fits within 320 px without horizontal overflow.",
  script: "apps/web/test/qa/headerFit.mjs",
  routes: ["/?autoRuns=1"],
  failureText: "scrollWidth 344 exceeds 320",
  controls: ["Auto-runs sheet opens"]
};

export function defaultQaShots(tree: "base" | "head", script?: string, routes: string[] = ["/"]): QaShotsReport {
  const r = routes[0] ?? "/";
  const slug = r === "/" ? "home" : r.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
  const shots = [
    { file: `${slug}-1440-light.png`, route: r, width: 1440, theme: "light" },
    { file: `${slug}-390-dark.png`, route: r, width: 390, theme: "dark" }
  ];
  return {
    shots,
    consoleErrors: [],
    httpErrors: [],
    overflowIssues: [],
    contrastIssues: [],
    ...(script
      ? {
          scriptResult: {
            script: goodQaProof.script,
            status: tree === "base" ? "failed" : "passed",
            controlsPassed: goodQaProof.controls,
            controlFailures: [],
            failures:
              tree === "base"
                ? [{ file: `${slug}-320-dark.png`, route: r, width: 320, theme: "dark", kind: "assertion", name: "AssertionError", message: "scrollWidth 344 exceeds 320" }]
                : []
          }
        }
      : {})
  };
}

/** A `git diff` with one chunk per file of the numstat. */
export function diffFromNumstat(numstat: string): string {
  return numstat
    .split("\n")
    .map((l) => l.split("\t")[2])
    .filter(Boolean)
    .map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1 @@\n-old\n+new\n`)
    .join("");
}

/** The manifest's paths, as the reviewer sees them in the prompt. */
export function manifestPaths(prompt: string): string[] {
  const line = prompt.split("\n").find((l) => l.startsWith("Manifest ("));
  return line ? line.slice(line.indexOf("): ") + 3).split(", ") : [];
}

/** The prompt is the coverage check for an "already fixed" claim (ADR 0065), not a review of a diff. */
export const isCoveragePrompt = (prompt: string) => prompt.startsWith(COVERAGE_PROMPT_HEAD);

export const coverageJson = (verdict: "covers" | "partial" | "unrelated" = "covers", missing: string[] = []) =>
  JSON.stringify({ verdict, missing, why: verdict === "covers" ? "Every symptom Luka described has an assertion." : "The test checks only part of what Luka described." });

/** A reviewer that answers like Claude would (a review, or the coverage check); `reply` can override the answer. */
export function fakeReviewer(
  reply: (prompt: string, n: number) => ReviewerReply = (prompt) => ({ text: isCoveragePrompt(prompt) ? coverageJson() : approveJson(manifestPaths(prompt)) })
) {
  const prompts: string[] = [];
  const reviewer: Reviewer = async ({ prompt }) => {
    prompts.push(prompt);
    return reply(prompt, prompts.length);
  };
  return { reviewer, prompts };
}

export const approveJson = (covered: string[]) =>
  JSON.stringify({ verdict: "approve", coveredFiles: covered, findings: [], missing: [], counterexampleChecked: "Tapping resume twice opens the thread once; the code guards it." });

/** A fake agy turn: writes the claim and the result like the real agent, or waits to be killed. */
export function fakeTurn(script: (input: AgentTurnInput, n: number) => Promise<Partial<AgentTurnResult>> | Partial<AgentTurnResult> = () => ({})) {
  const inputs: AgentTurnInput[] = [];
  const turn: AgentTurn = async (input) => {
    inputs.push(input);
    input.onProcess?.(999_999);
    const out = await script(input, inputs.length);
    input.onProcess?.(null);
    return { errors: [], aborted: false, timedOut: false, finalText: "Done.", conversationId: "conv-1", ...out };
  };
  return { turn, inputs };
}

export const writes = (result: object | null = goodResult, proof: object | null = goodProof) => (input: AgentTurnInput) => {
  const [runDir] = input.addDirs;
  fs.writeFileSync(path.join(runDir, "claim.txt"), "Resume from the brief\nToday, when I open the hub, I have to scroll. After this change, I can tap once.\n");
  if (result) fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result));
  if (proof) fs.writeFileSync(path.join(runDir, "proof.json"), JSON.stringify(proof));
  return {};
};

/** Resolves when the agent is killed (Stop or Steer), like agy dying on SIGTERM. */
export const untilKilled = (input: AgentTurnInput): Promise<Partial<AgentTurnResult>> =>
  new Promise((resolve) => {
    if (input.signal.aborted) resolve({ aborted: true, errors: ["Aborted"] });
    input.signal.addEventListener("abort", () => resolve({ aborted: true, errors: ["Aborted"] }), { once: true });
  });


export async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** A finding the queue would hold: one per action, so `seedFindings` can add several. */
export function findingInput(n: number, over: Partial<FindingInput> = {}): FindingInput {
  return {
    source: "luka",
    journey: "/",
    action: `resume from the brief ${n}`,
    stateClass: "desktop",
    invariant: "friction",
    title: `Resume from the brief takes a scroll (${n})`,
    route: "/",
    evidence: `Luka: had to scroll to find Resume (${n})`,
    proofKind: "vitest",
    impact: 4,
    confidence: 5,
    effort: 3 + (n % 2),
    ...over
  };
}

/** A finding queue with `n` queued findings (ADR 0032, slice 2), on its own in-memory database. */
export function seedFindings(n = 3, store?: FindingStore): FindingStore {
  const findings = store ?? new HubDatabase(":memory:").findings;
  for (let i = 1; i <= n; i += 1) findings.observe(findingInput(i), new Date());
  return findings;
}

/** The Claude lane with a fake engine and, by default, plenty of quota (ADR 0053). */
export function claudeLane(turn: AgentTurn, over: Partial<ClaudeLane> = {}): ClaudeLane {
  return { configured: () => true, available: async () => true, quota: () => null, turn, ...over };
}
