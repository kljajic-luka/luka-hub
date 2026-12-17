/**
 * Lessons become checks, slice 2 (ADR 0072): the zero-quota surface scan, the writer's proposal
 * ladder, the "Add this check" session and the chip it turns into.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentAdapter, AgentId, AgentRequest, AgentResponse, HandoffPayload } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { matchCheckSurface, scanCheckSurfaces, type CheckSurface } from "../src/checkSurfaces.js";
import type { MessageRecord } from "../src/db.js";
import type { PrCommandRunner } from "../src/gitPr.js";
import { buildCheckKickoff, checkTargetFromRemote, designKickoffFile, nextCheckBuild, type CheckBuildState } from "../src/lessonChecks.js";
import { buildWriterPrompt, parseRetroProposals } from "../src/retro.js";
import { createAppServer } from "../src/server.js";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function tmpDir(prefix: string): Promise<string> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  // A finished run may still be writing its turn files for a moment.
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return dir;
}

async function write(root: string, rel: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fs.writeFile(path.join(root, rel), text);
}

/** A project shaped like Mali Ritam: Python hooks and scripts, XCTest targets, CI, a git hook. */
async function iosProject(): Promise<string> {
  const root = await tmpDir("lc-ios-");
  await write(root, ".claude/settings.json", JSON.stringify({
    hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "python3 scripts/hooks/guard-paths.py" }] }] }
  }));
  await write(root, "scripts/hooks/guard-paths.py", "");
  await write(root, "scripts/check.sh", "");
  await write(root, "scripts/lint-copy.py", "");
  await write(root, "scripts/release.sh", "");
  await write(root, ".github/workflows/ios-ci.yml", "");
  await write(root, ".githooks/pre-push", "");
  await write(root, "ios/project.yml", "targets:\n  AppUITests:\n    type: bundle.ui-testing\n");
  await write(root, "ios/AppUITests/TourUITests.swift", "");
  await write(root, "ios/Core/Package.swift", ".testTarget(name: \"CoreTests\")");
  return root;
}

describe("check surfaces (zero quota)", () => {
  it("finds an iPhone project's hooks, scripts, CI, git hooks and XCTest targets", async () => {
    const surfaces = await scanCheckSurfaces(await iosProject());
    const paths = surfaces.map((s) => `${s.kind} ${s.path}`);
    expect(paths).toEqual(expect.arrayContaining([
      "hook .claude/settings.json#PreToolUse",
      "hook scripts/hooks/guard-paths.py",
      "preflight scripts/check.sh",
      "lint scripts/lint-copy.py",
      "ci .github/workflows/ios-ci.yml",
      "git-hook .githooks/pre-push",
      "xctest ios/project.yml",
      "xctest ios/AppUITests/",
      "xctest ios/Core/Package.swift"
    ]));
    // A release script is not a check.
    expect(paths.some((p) => p.includes("release.sh"))).toBe(false);
  });

  it("finds a Node project's check scripts, test folders, lint config and Claude hooks", async () => {
    const root = await tmpDir("lc-node-");
    await write(root, "package.json", JSON.stringify({ scripts: { test: "vitest run", lint: "eslint .", build: "tsc", preflight: "node ops/qa/preflight.mjs" } }));
    await write(root, "apps/server/package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
    await write(root, "apps/server/test/a.test.ts", "");
    await write(root, "eslint.config.mjs", "");
    await write(root, "ops/qa/preflight.mjs", "");
    await write(root, "ops/hooks/bashGuard.mjs", "");
    const paths = (await scanCheckSurfaces(root)).map((s) => s.path);
    expect(paths).toEqual(expect.arrayContaining([
      "package.json#scripts.test", "package.json#scripts.lint", "package.json#scripts.preflight",
      "apps/server/package.json#scripts.test", "apps/server/test/", "eslint.config.mjs", "ops/qa/preflight.mjs", "ops/hooks/bashGuard.mjs"
    ]));
    expect(paths).not.toContain("package.json#scripts.build");
  });

  it("matches only surfaces the project has", () => {
    const surfaces: CheckSurface[] = [
      { kind: "hook", path: ".claude/settings.json#PreToolUse", detail: "" },
      { kind: "hook", path: "ops/hooks/bashGuard.mjs", detail: "" },
      { kind: "test", path: "apps/server/test/", detail: "" },
      { kind: "preflight", path: "ops/qa/preflight.mjs", detail: "" }
    ];
    expect(matchCheckSurface("`.claude/settings.json` + `ops/hooks/bashGuard.mjs`", surfaces)?.path).toBe(".claude/settings.json#PreToolUse");
    expect(matchCheckSurface("ops/qa/preflight.mjs#checkIosTransport", surfaces)?.kind).toBe("preflight");
    expect(matchCheckSurface("apps/server/test/freshBase.test.ts", surfaces)?.kind).toBe("test");
    expect(matchCheckSurface("ops/hooks", surfaces)?.path).toBe("ops/hooks/bashGuard.mjs");
    // Planted bugs: a new tool, a path outside the repo, nothing at all.
    expect(matchCheckSurface("a new eslint plugin (eslint-plugin-hub)", surfaces)).toBeNull();
    expect(matchCheckSurface("../other/ops/qa/preflight.mjs", surfaces)).toBeNull();
    expect(matchCheckSurface("", surfaces)).toBeNull();
  });
});

let seq = 0;
function msg(role: MessageRecord["role"], content: string): MessageRecord {
  seq += 1;
  return { id: `m-${seq}`, threadId: "t", role, agent: role === "assistant" ? "claude" : null, content, metadata: null, createdAt: new Date(Date.UTC(2026, 11, 16, 10, 0, seq)).toISOString() };
}

describe("the writer climbs down the ladder (ADR 0072)", () => {
  const messages = [msg("user", "Squash it"), msg("assistant", "Reset onto main"), msg("user", "No, that reverted PR 212")];
  const signals = [{ id: "s1", kind: "correction" as const, messageId: messages[2]!.id, summary: "Luka: no" }];
  const surfaces: CheckSurface[] = [
    { kind: "hook", path: ".claude/settings.json#PreToolUse", detail: "" },
    { kind: "hook", path: "ops/hooks/bashGuard.mjs", detail: "" }
  ];
  const lesson = (trigger: string) => ({ trigger, rule: `Rule for ${trigger}`, why: "s1", form: "lesson" });
  const check = (surface: string) => ({
    kind: "hook", surface, rule: "deny reset onto main", message: "Reset to git merge-base HEAD origin/main.",
    plantedBug: { input: "git reset --soft origin/main", expect: "denied" }
  });
  const parse = (proposals: unknown[], existing: Array<{ mistake: string; rule: string }> = []) =>
    parseRetroProposals({ proposals }, { signals, messages, existingLessons: existing, isRepo: true, surfaces });

  it("keeps a check only on a real surface, with a reason it is not a design change", () => {
    const [kept, fake, noWhy] = parse([
      { mistake: "Reset onto a moved main", receipts: ["s1"], rung: "check", check: check("ops/hooks/bashGuard.mjs"), whyNotDesign: "The hub does not run git.", lesson: lesson("When squashing") },
      { mistake: "Same, new tool", receipts: ["s1"], rung: "check", check: check("a new git wrapper"), whyNotDesign: "x", lesson: lesson("When squashing twice") },
      { mistake: "No reason", receipts: ["m3"], rung: "check", check: check("ops/hooks/bashGuard.mjs"), lesson: lesson("When rebasing") }
    ]);
    expect(kept).toMatchObject({ rung: "check", demotedFrom: null, whyNotDesign: "The hub does not run git.", check: { surfaceKind: "hook", surfacePath: "ops/hooks/bashGuard.mjs" } });
    expect(fake).toMatchObject({ rung: "prose", demotedFrom: "check", check: null });
    expect(fake!.whyNotCheck).toMatch(/not a check surface this project has/);
    expect(noWhy).toMatchObject({ rung: "prose", demotedFrom: "check" });
    expect(noWhy!.receipts[0]).toMatchObject({ kind: "message", messageId: messages[2]!.id });
  });

  it("counts a signal and the message it came from as one receipt", () => {
    const [p] = parse([{ mistake: "x", receipts: ["m3", "s1", "m3", "m1"], rung: "prose", whyNotCheck: "w", lesson: lesson("When x") }]);
    expect(p!.receipts.map((r) => `${r.id}:${r.kind}`)).toEqual(["s1:correction", "m1:message"]);
  });

  it("drops prose that does not argue why no check fits, and keeps a design change", () => {
    const out = parse([
      { mistake: "Vague", receipts: ["s1"], rung: "prose", lesson: lesson("When vague") },
      { mistake: "Branch renamed under the agent", receipts: ["s1"], rung: "design", design: { change: "The hub never renames a running branch." }, lesson: lesson("When renaming") },
      { mistake: "Taste", receipts: ["s1"], rung: "prose", whyNotCheck: "Copy tone is judgement.", lesson: lesson("When writing copy") },
      { mistake: "No receipt", receipts: [], rung: "prose", whyNotCheck: "x", lesson: lesson("When nothing") }
    ]);
    expect(out.map((p) => p.rung)).toEqual(["design", "prose"]);
    expect(out[0]!.design).toEqual({ change: "The hub never renames a running branch." });
    expect(out[1]!.whyNotCheck).toBe("Copy tone is judgement.");
  });

  it("drops duplicates of existing lessons, links the lesson a check replaces, and caps at three", () => {
    const out = parse(
      [
        { mistake: "Dup", receipts: ["s1"], rung: "prose", whyNotCheck: "x", lesson: lesson("When dup") },
        ...[1, 2, 3, 4].map((n) => ({
          mistake: `M${n}`, receipts: ["s1"], rung: "check", check: check("ops/hooks/bashGuard.mjs"), whyNotDesign: "w",
          lesson: lesson(`When ${n}`), replaces: n === 1 ? "never reset onto main" : "not an existing lesson"
        }))
      ],
      [{ mistake: "When dup", rule: "Rule for When dup" }, { mistake: "When squashing", rule: "Never reset onto main" }]
    );
    expect(out.map((p) => p.mistake)).toEqual(["M1", "M2", "M3"]);
    expect(out[0]!.replaces).toBe("Never reset onto main");
    expect(out[1]!.replaces).toBeNull();
  });

  it("shows the writer the project's surfaces and the ladder", () => {
    const prompt = buildWriterPrompt({ workspaceName: "hub", isRepo: true, messages, signals, existingLessons: [], surfaces, today: "2026-12-16" });
    expect(prompt).toContain("- [hook] ops/hooks/bashGuard.mjs");
    expect(prompt).toContain('"whyNotDesign"');
    expect(prompt).toContain('"whyNotCheck"');
    expect(prompt).toContain("never a new tool");
  });
});

describe("the check session and its chip", () => {
  const start: CheckBuildState = {
    threadId: "t1", status: "building", reason: null, prNumber: null, prUrl: null, failedHeads: [], startedAt: "x", checkedAt: "x"
  };
  const pr = (over: Partial<{ state: string; checkStatus: "passing" | "pending" | "failing" | "none"; headRefOid: string; failingChecks: string[] }> = {}) => ({
    number: 7, url: "https://github.com/o/r/pull/7", state: "OPEN", checkStatus: "pending" as const, failingChecks: [], headRefOid: "a1", ...over
  });
  const step = (prev: CheckBuildState, facts: Partial<Parameters<typeof nextCheckBuild>[1]>) =>
    nextCheckBuild(prev, { threadStatus: "working", running: true, pr: null, now: "now", ...facts });

  it("goes building, PR open, merged; CI may fail once, the second failing head needs Luka", () => {
    let s = step(start, {});
    expect(s.status).toBe("building");
    s = step(s, { pr: pr() });
    expect(s).toMatchObject({ status: "pr-open", prNumber: 7 });
    s = step(s, { pr: pr({ checkStatus: "failing", headRefOid: "a1", failingChecks: ["verify"] }) });
    expect(s).toMatchObject({ status: "pr-open", failedHeads: ["a1"] });
    // The same failing head polled again is still one failure.
    s = step(s, { pr: pr({ checkStatus: "failing", headRefOid: "a1" }) });
    expect(s.status).toBe("pr-open");
    s = step(s, { pr: pr({ checkStatus: "failing", headRefOid: "b2", failingChecks: ["verify"] }) });
    expect(s).toMatchObject({ status: "needs-you", reason: "CI failed twice: verify" });
    s = step(s, { pr: pr({ checkStatus: "passing", headRefOid: "c3" }) });
    expect(s.status).toBe("pr-open");
    s = step(s, { pr: pr({ state: "MERGED" }) });
    expect(s.status).toBe("merged");
    expect(step(s, { pr: pr({ state: "CLOSED" }) }).status).toBe("merged");
  });

  it("a green rollup, a stale/new head and missing proof cannot promote a PR-only build", () => {
    let s: CheckBuildState = { ...start, landing: "pr-only", targetRepo: "o/r" };
    for (const [headRefOid, checkStatus] of [["old", "passing"], ["new", "pending"], ["new", "none"], ["new", "passing"]] as const) {
      s = step(s, { pr: pr({ headRefOid, checkStatus }) });
      expect(s).toMatchObject({ status: "owner-review", landing: "pr-only", prNumber: 7 });
    }
  });

  it("never reports a different target or previously unseen PR number as merged", () => {
    const approved: CheckBuildState = { ...start, landing: "pr-only", targetRepo: "o/r", prNumber: 7 };
    expect(checkTargetFromRemote("git@github.com:O/R.git")).toBe("o/r");
    expect(checkTargetFromRemote("https://mirror.example/github.com/o/r")).toBeNull();
    expect(checkTargetFromRemote("https://github.com/o/r?alias=hub")).toBeNull();
    const merged = pr({ state: "MERGED", checkStatus: "passing" });
    for (const candidate of [{ ...merged, url: "https://github.com/o/another/pull/7" },
      { ...merged, number: 8, url: "https://github.com/o/r/pull/8" }]) {
      expect(step(approved, { pr: candidate })).toMatchObject({ status: "needs-you", prNumber: 7 });
    }
    expect(step({ ...approved, targetRepo: null }, { pr: merged }).status).toBe("needs-you");
    expect(step(approved, { pr: merged }).status).toBe("merged");
  });

  it("needs Luka when the PR closes, or the session errs, waits or ends without a PR", () => {
    expect(step(start, { pr: pr({ state: "CLOSED" }) }).status).toBe("needs-you");
    expect(step(start, { running: false, threadStatus: "error" }).reason).toMatch(/error/);
    expect(step(start, { running: false, threadStatus: "needs-you" }).reason).toMatch(/waiting/);
    expect(step(start, { running: false, threadStatus: "done-unreviewed" }).reason).toMatch(/without opening a PR/);
    expect(step(start, { running: true, threadStatus: "needs-you" }).status).toBe("building");
  });

  it("writes a kickoff that carries the check, the planted-bug proof and the landing steps", () => {
    const text = buildCheckKickoff({
      workspaceName: "Mali Ritam",
      mistake: "A UI test passed alone and failed in the full run",
      check: {
        kind: "xctest", surface: "ios/AppUITests/", surfaceKind: "xctest", surfacePath: "ios/AppUITests/", rule: "every UI test resets state",
        message: "Subclass CleanStateUITestCase so the app starts empty.", plantedBug: { input: "a test that leaves a log behind", expect: "the next test fails" }
      },
      whyNotDesign: "Tests share one simulator.",
      receipts: [{ id: "s1", kind: "correction", messageId: "m1", summary: "Luka: it only fails in the suite" }],
      lessonsPath: "docs/LESSONS.md",
      replaces: "Reset the simulator before UI tests"
    });
    expect(text).toContain('Message the agent will see: "Subclass CleanStateUITestCase so the app starts empty."');
    expect(text).toContain("Show it red without the check");
    expect(text).toContain("git merge --ff-only origin/main");
    expect(text).toContain("Leave the PR open for review");
    expect(text).not.toMatch(/gh pr merge|turn on squash auto-merge|enable auto-merge/i);
    expect(text).toContain('Remove this line from `docs/LESSONS.md`: "Reset the simulator before UI tests"');
    expect(text).toContain("Never push to main");
    // Rehearsal on Mali Ritam: its AGENTS.md asks for a lesson after a correction, so say the check is the lesson.
    const fresh = buildCheckKickoff({ workspaceName: "Mali Ritam", mistake: "m", check: { kind: "lint", surface: "scripts/lint-copy.py", surfaceKind: "lint", surfacePath: "scripts/lint-copy.py", rule: "r", message: "x", plantedBug: { input: "i", expect: "e" } }, whyNotDesign: "", receipts: [], lessonsPath: "docs/LESSONS.md", replaces: null });
    expect(fresh).toContain("Add no line to `docs/LESSONS.md` for this mistake");
  });

  it("puts a design kickoff where the repo keeps its next steps, first paragraph within 280 characters", () => {
    const base = { mistake: "Branch renamed under a running agent!", change: "x".repeat(400), receipts: [], lessonLine: "- line", replaces: null };
    const hub = designKickoffFile({ ...base, hasStateNext: true, hasPlans: true });
    expect(hub.relPath).toBe("docs/state/next/lesson-design-branch-renamed-under-a-running-agent.md");
    expect(hub.content.split("\n\n")[0]!.length).toBeLessThanOrEqual(280);
    expect(designKickoffFile({ ...base, hasStateNext: false, hasPlans: true }).relPath.startsWith("docs/plans/")).toBe(true);
    expect(designKickoffFile({ ...base, hasStateNext: false, hasPlans: false }).relPath.startsWith("docs/state/next/")).toBe(true);
  });
});

class ScriptedAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly calls: AgentRequest[] = [];
  readonly id = "claude";
  readonly displayName = "Claude";
  readonly stub = false;
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.calls.push(req);
    return { agent: this.id, text: "Building the check." };
  }
  async *stream(req: AgentRequest) {
    const res = await this.send(req);
    yield { type: "done" as const, agent: this.id, text: res.text };
  }
  async handoff(_from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: payload.output };
  }
}

describe("Add this check (routes)", () => {
  async function setup(repo = "app") {
    const root = await tmpDir("lc-app-");
    const repoDir = path.join(root, "projects", repo);
    await fs.mkdir(repoDir, { recursive: true });
    await write(repoDir, "ops/hooks/bashGuard.mjs", "export const BASH_RULES = [];\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test Luka", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repoDir, stdio: "ignore" });
    git("init", "-b", "main");
    git("add", ".");
    git("commit", "-m", "init");

    const prCalls: string[][] = [];
    let prState = "OPEN";
    const prRunner: PrCommandRunner = async (bin, args) => {
      prCalls.push([bin, ...args]);
      if (bin === "git" && args.includes("get-url")) return { stdout: `https://github.com/kljajic-luka/${repo}.git\n`, stderr: "", exitCode: 0 };
      if (bin === "git") return { stdout: "check/branch\n", stderr: "", exitCode: 0 };
      if (args[0] === "api") return { stdout: "kljajic-luka\n", stderr: "", exitCode: 0 };
      if (args[0] === "auth") return { stdout: "", stderr: "", exitCode: 0 };
      return {
        stdout: JSON.stringify({ number: 9, url: `https://github.com/kljajic-luka/${repo}/pull/9`, title: "t", state: prState, headRefOid: "h1", statusCheckRollup: [] }),
        stderr: "", exitCode: 0
      };
    };
    const claude = new ScriptedAdapter();
    const { app, db, runs } = createAppServer({
      adapters: [claude], hubDir: path.join(root, "hub"), brainDir: path.join(root, "brain"), projectsRoot: path.join(root, "projects"),
      getRemoteAddress: () => "127.0.0.1", personalGitName: "Test Luka", personalGitEmail: "test@example.invalid",
      expectedGithubUser: "kljajic-luka", prRunner
    });
    cleanups.push(() => db.close());
    const ws = db.upsertWorkspace({ id: "ws_app", name: "Luka Hub", path: repoDir, kind: "repo", defaultAgent: "claude" });
    const retroThread = db.createThread({ workspaceId: ws.id, title: "Squash day" });
    const item = db.addReviewItem({
      workspaceId: ws.id, threadId: retroThread.id, kind: "lesson", origin: "distill", title: "Reset onto a moved main",
      payload: {
        source: "retro", rung: "check", whatWentWrong: "Reset onto a moved main", mistake: "When squashing", rule: "Use merge-base",
        whyNotDesign: "The hub does not run git.",
        check: { kind: "hook", surface: "ops/hooks/bashGuard.mjs", surfaceKind: "hook", surfacePath: "ops/hooks/bashGuard.mjs", rule: "deny", message: "Reset to the merge-base.", plantedBug: { input: "git reset --soft main", expect: "denied" } },
        receipts: [{ id: "s1", kind: "correction", messageId: "m", summary: "Luka: no" }]
      },
      proposedBy: "retro"
    });
    const req = (pathname: string, init?: RequestInit) =>
      app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, { ...init, headers: { host: "127.0.0.1:3001", "content-type": "application/json", ...(init?.headers ?? {}) } }));
    const waitForRun = async (threadId: string) => {
      const busy = () => db.listMessages(threadId).filter((m) => m.role === "assistant").length === 0 || Boolean(runs.activeForThread(threadId));
      for (let i = 0; i < 250 && busy(); i += 1) await new Promise((r) => setTimeout(r, 20));
    };
    return { db, ws, item, req, claude, prCalls, setPrState: (s: string) => (prState = s), waitForRun };
  }

  it.each(["luka-hub", "founder-gated", "unknown"])("builds once in %s without granting merge, even when every workspace has the Hub display name", async (repo) => {
    const s = await setup(repo);
    const res = await s.req(`/api/lesson-checks/${s.item.id}/build`, { method: "POST", body: "{}" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { item: { status: string; payload: Record<string, unknown> }; thread: { id: string; workspaceId: string; title: string } };
    expect(body.item.status).toBe("approved");
    expect(body.thread).toMatchObject({ workspaceId: s.ws.id, title: "Check · Reset onto a moved main" });
    await s.waitForRun(body.thread.id);

    const turn = s.claude.calls.at(-1)!;
    expect(turn.prompt).toContain('Message the agent will see: "Reset to the merge-base."');
    expect(turn.executionMode).toBe("edit");
    expect(turn.prompt).toContain("Leave the PR open for review");
    expect(turn.prompt).not.toMatch(/gh pr merge|turn on squash auto-merge/i);
    const thread = s.db.getThread(body.thread.id)!;
    expect(thread.worktreePath).toContain(path.join(".hub", "worktrees"));
    expect(turn.cwd).toBe(thread.worktreePath);

    // A second tap, from this device or another, starts nothing new.
    const again = (await (await s.req(`/api/lesson-checks/${s.item.id}/build`, { method: "POST", body: "{}" })).json()) as { duplicate: boolean };
    expect(again.duplicate).toBe(true);
    expect(s.db.listThreads(s.ws.id).filter((t) => t.title.startsWith("Check ·"))).toHaveLength(1);

    const open = (await (await s.req(`/api/lesson-checks/${s.item.id}`)).json()) as { build: CheckBuildState };
    expect(open.build).toMatchObject({ status: "owner-review", landing: "pr-only", prNumber: 9 });
    expect(s.prCalls.filter(([, a, b]) => a === "pr" && b === "merge")).toEqual([]);
    // Outside this build, the owner or a separately authorized Hub workflow can land it.
    // The chip only observes GitHub's confirmed outcome, it never initiates that operation.
    s.setPrState("MERGED");
    const merged = (await (await s.req(`/api/lesson-checks/${s.item.id}`)).json()) as { build: CheckBuildState };
    expect(merged.build.status).toBe("merged");
    const calls = s.prCalls.length;
    await s.req(`/api/lesson-checks/${s.item.id}`);
    expect(s.prCalls.length).toBe(calls); // Merged is final: no more GitHub calls.
  });

  it("refuses prose, a missing item and a workspace that is not a repo", async () => {
    const s = await setup();
    expect((await s.req("/api/lesson-checks/nope/build", { method: "POST", body: "{}" })).status).toBe(404);
    const prose = s.db.addReviewItem({ workspaceId: s.ws.id, threadId: null, kind: "lesson", origin: "distill", title: "x", payload: { source: "retro", rung: "prose", mistake: "When x", rule: "y" }, proposedBy: null });
    expect((await s.req(`/api/lesson-checks/${prose.id}/build`, { method: "POST", body: "{}" })).status).toBe(400);
    const global = s.db.addReviewItem({ workspaceId: "global", threadId: null, kind: "lesson", origin: "distill", title: "x", payload: { ...s.item.payload }, proposedBy: null });
    expect((await s.req(`/api/lesson-checks/${global.id}/build`, { method: "POST", body: "{}" })).status).toBe(400);
    expect(s.claude.calls).toHaveLength(0);
  });
});
