import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertSafePrRepoAndBranch,
  getBranchPrStatus,
  isPersonalGithubRemote,
  mergeBranchPr,
  publishBranchPr,
  summarizeCheckRollup,
  verifyPersonalGithubUser,
  type PrCommandRunner
} from "../src/gitPr.js";
import { createAppServer } from "../src/server.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

describe("gitPr helpers", () => {
  it("validates personal GitHub remote URLs", () => {
    expect(isPersonalGithubRemote("https://github.com/kljajic-luka/luka-hub.git", "kljajic-luka")).toBe(true);
    expect(isPersonalGithubRemote("git@github.com:kljajic-luka/luka-hub.git", "kljajic-luka")).toBe(true);
    expect(isPersonalGithubRemote("https://github.com/hireai/private.git", "kljajic-luka")).toBe(false);
  });

  it("summarizes GitHub check rollup states accurately", () => {
    expect(summarizeCheckRollup([])).toEqual({
      checkStatus: "none",
      failingChecks: [],
      totalChecks: 0,
      passedChecks: 0
    });
    expect(
      summarizeCheckRollup([
        { name: "typecheck", status: "COMPLETED", conclusion: "SUCCESS" },
        { name: "lint", status: "COMPLETED", conclusion: "SUCCESS" }
      ])
    ).toEqual({
      checkStatus: "passing",
      failingChecks: [],
      totalChecks: 2,
      passedChecks: 2
    });
    expect(
      summarizeCheckRollup([
        { name: "typecheck", status: "COMPLETED", conclusion: "SUCCESS" },
        { name: "test", status: "IN_PROGRESS", conclusion: "" }
      ]).checkStatus
    ).toBe("pending");
    expect(
      summarizeCheckRollup([
        { name: "typecheck", status: "COMPLETED", conclusion: "SUCCESS" },
        { name: "build", status: "COMPLETED", conclusion: "FAILURE" }
      ])
    ).toEqual({
      checkStatus: "failing",
      failingChecks: ["build"],
      totalChecks: 2,
      passedChecks: 1
    });
  });

  it("refuses wrong GitHub account and direct main branch operations", async () => {
    const wrongUser: PrCommandRunner = async (bin, args) => {
      if (bin === "gh" && args[0] === "api") {
        return { stdout: "hireai-bot\n", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "", exitCode: 0 };
    };
    await expect(verifyPersonalGithubUser("kljajic-luka", wrongUser)).rejects.toThrow(/hireai-bot/);

    const onMain: PrCommandRunner = async (bin, args) => {
      if (bin === "git" && args[0] === "rev-parse") return { stdout: "main\n", stderr: "", exitCode: 0 };
      return { stdout: "https://github.com/kljajic-luka/luka-hub.git\n", stderr: "", exitCode: 0 };
    };
    await expect(assertSafePrRepoAndBranch("/tmp", "kljajic-luka", onMain)).rejects.toThrow(/main/);
  });

  it("publishes a feature branch PR and squash-merges when checks pass", async () => {
    const calls: string[] = [];
    let prCreated = false;
    let checkStatus: "passing" | "pending" | "failing" = "passing";
    const runner: PrCommandRunner = async (bin, args) => {
      calls.push(`${bin} ${args.join(" ")}`);
      if (bin === "gh" && args[0] === "api") return { stdout: "kljajic-luka\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "rev-parse") return { stdout: "feat/iphone-ux\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "remote") {
        return { stdout: "https://github.com/kljajic-luka/luka-hub.git\n", stderr: "", exitCode: 0 };
      }
      if (bin === "git" && args[0] === "push") return { stdout: "ok\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "log") return { stdout: "feat(web): iphone ux\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "fetch") return { stdout: "", stderr: "", exitCode: 0 };
      if (bin === "gh" && args[0] === "pr" && args[1] === "view") {
        if (!prCreated) return { stdout: "", stderr: "no pull requests found for branch", exitCode: 1 };
        return {
          stdout: JSON.stringify({
            number: 81,
            url: "https://github.com/kljajic-luka/luka-hub/pull/81",
            title: "feat(web): iphone ux",
            state: "OPEN",
            isDraft: false,
            mergeable: "MERGEABLE",
            headRefName: "feat/iphone-ux",
            headRefOid: "a".repeat(40),
            baseRefName: "main",
            statusCheckRollup:
              checkStatus === "passing"
                ? [{ name: "verify", status: "COMPLETED", conclusion: "SUCCESS" }]
                : checkStatus === "failing"
                  ? [{ name: "verify", status: "COMPLETED", conclusion: "FAILURE" }]
                  : [{ name: "verify", status: "IN_PROGRESS", conclusion: "" }]
          }),
          stderr: "",
          exitCode: 0
        };
      }
      if (bin === "gh" && args[0] === "pr" && args[1] === "create") {
        prCreated = true;
        return { stdout: "https://github.com/kljajic-luka/luka-hub/pull/81\n", stderr: "", exitCode: 0 };
      }
      if (bin === "gh" && args[0] === "pr" && args[1] === "merge") {
        if (args.includes("--auto")) {
          return { stdout: "auto merge enabled\n", stderr: "", exitCode: 0 };
        }
        return { stdout: "merged\n", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "", exitCode: 1 };
    };

    const initial = await getBranchPrStatus("/tmp", "kljajic-luka", runner);
    expect(initial).toEqual({ branch: "feat/iphone-ux", pr: null });

    const published = await publishBranchPr("/tmp", { expectedUser: "kljajic-luka", runCmd: runner });
    expect(published.created).toBe(true);
    expect(published.pr.number).toBe(81);

    // P20. A stale confirmation must not merge the new head or silently enable auto-merge.
    const reviewed = { head: "a".repeat(40), base: "main", checks: "passing" };
    const mergeReviewed = (expected: typeof reviewed) => mergeBranchPr("/tmp", {
      expectedUser: "kljajic-luka", prNumber:81, runCmd:runner, reviewed:expected
    });
    await expect(mergeReviewed({...reviewed,head:"b".repeat(40)})).rejects.toThrow(/changed/);
    await expect(mergeReviewed({...reviewed,base:"other"})).rejects.toThrow(/changed/);
    checkStatus = "pending";
    await expect(mergeReviewed(reviewed)).rejects.toThrow(/changed/);
    expect(calls.some(c=>c.includes("gh pr merge"))).toBe(false);
    checkStatus = "passing";
    await mergeReviewed(reviewed);
    expect(calls.some(c=>c.includes("--match-head-commit "+reviewed.head))).toBe(true);
    checkStatus = "failing";
    await expect(mergeBranchPr("/tmp", { expectedUser: "kljajic-luka", runCmd: runner })).rejects.toThrow(/verify/);

    checkStatus = "pending";
    const pendingRes = await mergeBranchPr("/tmp", { expectedUser: "kljajic-luka", runCmd: runner });
    expect(pendingRes.status).toBe("auto_merge_enabled");

    checkStatus = "passing";
    const mergedRes = await mergeBranchPr("/tmp", { expectedUser: "kljajic-luka", runCmd: runner });
    expect(mergedRes.status).toBe("merged");
    expect(calls.some((c) => c.includes("gh pr merge 81 --squash --delete-branch"))).toBe(true);
  });

  it("hands a PR whose checks haven't registered yet to auto-merge (docs PR #115, 2026-12-11)", async () => {
    // GitHub's answer when a required check blocks a direct merge.
    const policy = "X Pull request kljajic-luka/luka-hub#115 is not mergeable: the base branch policy prohibits the merge.";
    const merges: string[][] = [];
    const run = (opts: { autoAllowed: boolean; rollup: unknown[] }): PrCommandRunner => async (bin, args) => {
      if (bin === "gh" && args[0] === "api") return { stdout: "kljajic-luka\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "fetch") return { stdout: "", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "rev-parse") return { stdout: "docs/research-x\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "remote") {
        return { stdout: "https://github.com/kljajic-luka/luka-hub.git\n", stderr: "", exitCode: 0 };
      }
      if (bin === "gh" && args[0] === "pr" && args[1] === "view") {
        return {
          stdout: JSON.stringify({
            number: 115,
            url: "https://github.com/kljajic-luka/luka-hub/pull/115",
            title: "docs(research): report",
            state: "OPEN",
            isDraft: false,
            mergeable: "MERGEABLE",
            headRefName: "docs/research-x",
            baseRefName: "main",
            statusCheckRollup: opts.rollup
          }),
          stderr: "",
          exitCode: 0
        };
      }
      if (bin === "gh" && args[0] === "pr" && args[1] === "merge") {
        merges.push(args);
        if (args.includes("--auto")) {
          return opts.autoAllowed
            ? { stdout: "auto merge enabled\n", stderr: "", exitCode: 0 }
            : { stdout: "", stderr: "Pull request is in clean status", exitCode: 1 };
        }
        return opts.autoAllowed ? { stdout: "", stderr: policy, exitCode: 1 } : { stdout: "merged\n", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "", exitCode: 1 };
    };

    // No checks registered yet, branch protection on: auto-merge, never a refused direct merge.
    const fresh = await mergeBranchPr("/tmp", { expectedUser: "kljajic-luka", prNumber: 115, runCmd: run({ autoAllowed: true, rollup: [] }) });
    expect(fresh.status).toBe("auto_merge_enabled");
    expect(merges).toHaveLength(1);
    expect(merges[0]).toContain("--auto");

    // No checks and no protection (auto-merge refused because the PR is clean): merged now.
    merges.length = 0;
    const clean = await mergeBranchPr("/tmp", { expectedUser: "kljajic-luka", prNumber: 115, runCmd: run({ autoAllowed: false, rollup: [] }) });
    expect(clean.status).toBe("merged");

    // Checks reported passing but the policy still refuses (e.g. a check not in the rollup yet): auto-merge.
    merges.length = 0;
    const passing = await mergeBranchPr("/tmp", {
      expectedUser: "kljajic-luka",
      prNumber: 115,
      runCmd: run({ autoAllowed: true, rollup: [{ name: "GitGuardian", status: "COMPLETED", conclusion: "SUCCESS" }] })
    });
    expect(passing.status).toBe("auto_merge_enabled");
    expect(merges.map((m) => m.includes("--auto"))).toEqual([false, true]);
  });

  it("exposes /api/git/pr, /publish, and /merge routes and pushes PR notifications", async () => {
    const root = await makeTempDir("luka-pr-srv-");
    const repo = path.join(root, "projects", "demo");
    await fs.mkdir(repo, { recursive: true });
    execFileSync("git", ["init", "-b", "feat/demo"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Luka"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "luka@example.com"], { cwd: repo });
    await fs.writeFile(path.join(repo, "README.md"), "# demo\n");
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo });

    const pushed: Array<{ title: string; body: string }> = [];
    let hasPr = false;
    const prRunner: PrCommandRunner = async (bin, args) => {
      if (bin === "gh" && args[0] === "api") return { stdout: "kljajic-luka\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "rev-parse") return { stdout: "feat/demo\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "remote") {
        return { stdout: "https://github.com/kljajic-luka/demo.git\n", stderr: "", exitCode: 0 };
      }
      if (bin === "git" && args[0] === "push") return { stdout: "", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "log") return { stdout: "feat: demo\n", stderr: "", exitCode: 0 };
      if (bin === "git" && args[0] === "fetch") return { stdout: "", stderr: "", exitCode: 0 };
      if (bin === "gh" && args[0] === "pr" && args[1] === "view") {
        if (!hasPr) return { stdout: "", stderr: "no pull requests found", exitCode: 1 };
        return {
          stdout: JSON.stringify({
            number: 5,
            url: "https://github.com/kljajic-luka/demo/pull/5",
            title: "feat: demo",
            state: "OPEN",
            headRefName: "feat/demo",
            baseRefName: "main",
            statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }]
          }),
          stderr: "",
          exitCode: 0
        };
      }
      if (bin === "gh" && args[0] === "pr" && args[1] === "create") {
        hasPr = true;
        return { stdout: "https://github.com/kljajic-luka/demo/pull/5\n", stderr: "", exitCode: 0 };
      }
      if (bin === "gh" && args[0] === "pr" && args[1] === "merge") {
        return { stdout: "", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "", exitCode: 0 };
    };

    const { server, db, workspaces } = createAppServer({
      adapters: [],
      hubDir: root,
      brainDir: path.join(root, "brain"),
      projectsRoot: path.join(root, "projects"),
      expectedGithubUser: "kljajic-luka",
      prRunner,
      publicUrl: "https://hub.example.ts.net",
      push: {
        name: "ntfy",
        send: async (msg) => {
          pushed.push({ title: msg.title, body: msg.body });
        }
      }
    });
    const ws = workspaces.registerWorkspace({ path: repo, name: "demo" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Unexpected addr");
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    });
    const base = `http://127.0.0.1:${addr.port}`;

    const pub = await fetch(`${base}/api/git/pr/publish`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id })
    });
    expect(pub.status).toBe(200);
    const pubData = (await pub.json()) as { created: boolean; pr: { number: number } };
    expect(pubData.created).toBe(true);
    expect(pubData.pr.number).toBe(5);

    const merge = await fetch(`${base}/api/git/pr/merge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id })
    });
    expect(merge.status).toBe(200);
    const mergeData = (await merge.json()) as { status: string };
    expect(mergeData.status).toBe("merged");

    await new Promise((r) => setTimeout(r, 20));
    expect(pushed.some((m) => m.title.includes("PR #5 ready"))).toBe(true);
    expect(pushed.some((m) => m.title.includes("PR #5 merged"))).toBe(true);
  });
});
