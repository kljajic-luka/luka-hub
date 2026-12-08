import { describe, expect, it } from "vitest";
import {
  GitHubClient,
  collectCi,
  collectPullRequests,
  getRepoTextFile,
  latestRunsPerWorkflow,
  prObservation,
  runLevel,
  summarizeChecks
} from "../src/watch/github.js";
import { WatchStore } from "../src/watch/store.js";
import { fakeGitHub } from "./helpers/fakeGitHub.js";

const run = (id: number, name: string, status: string, conclusion: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  status,
  conclusion,
  run_number: id,
  html_url: `https://github.com/a/b/actions/runs/${id}`,
  head_sha: "abc",
  updated_at: "2026-12-09T05:00:00Z",
  ...extra
});

describe("GitHubClient", () => {
  it("sends the read token and If-None-Match, and reuses the cached body on 304", async () => {
    const store = new WatchStore(":memory:");
    const gh = fakeGitHub({ "/repos/a/b/pulls?x=1": { body: [{ number: 1 }], etag: 'W/"e1"' } });
    const client = new GitHubClient({ token: "ro-token", store, fetch: gh.fetch });

    const first = await client.get<Array<{ number: number }>>("/repos/a/b/pulls?x=1");
    expect(first).toEqual({ data: [{ number: 1 }], notModified: false });
    expect(gh.calls[0].headers.Authorization).toBe("Bearer ro-token");
    expect(gh.calls[0].headers["If-None-Match"]).toBeUndefined();

    const second = await client.get<Array<{ number: number }>>("/repos/a/b/pulls?x=1");
    expect(second).toEqual({ data: [{ number: 1 }], notModified: true });
    expect(gh.calls[1].headers["If-None-Match"]).toBe('W/"e1"');
    expect(client.stats).toMatchObject({ requests: 2, notModified: 1, rateLimitRemaining: 4999 });
  });

  it("refuses to call GitHub without a token and reports API errors", async () => {
    const store = new WatchStore(":memory:");
    const gh = fakeGitHub({ "/repos/a/b/pulls": { body: { message: "Bad credentials" }, status: 401 } });
    await expect(new GitHubClient({ store, fetch: gh.fetch }).get("/x")).rejects.toThrow(/HUB_GITHUB_READ_TOKEN/);
    expect(gh.calls).toHaveLength(0);
    await expect(new GitHubClient({ token: "t", store, fetch: gh.fetch }).get("/repos/a/b/pulls")).rejects.toThrow(
      /401.*Bad credentials/
    );
  });
});

describe("CI collector", () => {
  it("maps run states to levels", () => {
    expect(runLevel("completed", "success")).toBe("ok");
    expect(runLevel("completed", "failure")).toBe("fail");
    expect(runLevel("completed", "cancelled")).toBe("warn");
    expect(runLevel("in_progress", null)).toBe("info");
  });

  it("keeps the newest run per workflow", () => {
    const runs = latestRunsPerWorkflow("a/b", "main", [
      run(3, "CI", "completed", "failure"),
      run(2, "CI", "completed", "success"),
      run(1, "CodeQL", "in_progress", null)
    ]);
    expect(runs.map((r) => [r.workflow, r.runId, r.level])).toEqual([
      ["CI", 3, "fail"],
      ["CodeQL", 1, "info"]
    ]);
  });

  it("skips GitHub's dynamic runs (Dependabot updates, Copilot review), in CI and PR checks", () => {
    const runs = [
      run(5, "npm_and_yarn in / for typescript - Update #1761552846", "completed", "failure", { event: "dynamic" }),
      run(4, "Running Copilot Code Review", "completed", "failure", { event: "dynamic" }),
      run(3, "CI", "completed", "success", { event: "push" })
    ];
    expect(latestRunsPerWorkflow("a/b", "main", runs).map((r) => r.workflow)).toEqual(["CI"]);
    expect(summarizeChecks("a/b", runs)).toEqual({ checks: "passing", failedChecks: [] });
  });

  it("collects the default branch's runs through the client", async () => {
    const store = new WatchStore(":memory:");
    const gh = fakeGitHub({
      "/repos/a/b": { body: { default_branch: "main" }, etag: '"repo"' },
      "/repos/a/b/actions/runs?branch=main&exclude_pull_requests=true&per_page=20": {
        body: { workflow_runs: [run(9, "CI", "completed", "success")] },
        etag: '"r"'
      },
      "/repos/a/old": { body: { default_branch: "master" }, etag: '"old"' },
      "/repos/a/old/actions/runs?branch=master&exclude_pull_requests=true&per_page=20": {
        body: { workflow_runs: [run(4, "CI", "completed", "failure")] }
      }
    });
    const client = new GitHubClient({ token: "t", store, fetch: gh.fetch });
    const ci = await collectCi(client, "a/b");
    expect(ci).toHaveLength(1);
    expect(ci[0]).toMatchObject({ repo: "a/b", branch: "main", runId: 9, level: "ok" });
    expect(await collectCi(client, "a/old")).toEqual([expect.objectContaining({ branch: "master", level: "fail" })]);
  });

  it("reads a text file from the default branch, and refuses anything else", async () => {
    const store = new WatchStore(":memory:");
    const gh = fakeGitHub({
      "/repos/a/b/contents/STATE.md": {
        body: { type: "file", encoding: "base64", content: Buffer.from("## In flight\n- PR #3 ✓\n").toString("base64") },
        etag: '"s"'
      },
      "/repos/a/b/contents/docs": { body: [{ type: "file", name: "x.md" }] }
    });
    const client = new GitHubClient({ token: "t", store, fetch: gh.fetch });
    expect(await getRepoTextFile(client, "a/b", "STATE.md")).toBe("## In flight\n- PR #3 ✓\n");
    expect(await getRepoTextFile(client, "a/b", "STATE.md")).toBe("## In flight\n- PR #3 ✓\n");
    expect(gh.calls[1].headers["If-None-Match"]).toBe('"s"');
    await expect(getRepoTextFile(client, "a/b", "docs")).rejects.toThrow("not a readable file");
    await expect(getRepoTextFile(client, "a/b", "missing.md")).rejects.toThrow("GitHub 404");
  });
});

describe("PR collector", () => {
  it("summarizes a PR head's checks", () => {
    expect(summarizeChecks("a/b", [])).toEqual({ checks: "none", failedChecks: [] });
    expect(summarizeChecks("a/b", [run(1, "CI", "completed", "success")]).checks).toBe("passing");
    expect(summarizeChecks("a/b", [run(1, "CI", "queued", null), run(2, "Lint", "completed", "success")]).checks).toBe("running");
    expect(summarizeChecks("a/b", [run(2, "CI", "completed", "failure"), run(1, "CI", "completed", "success")])).toEqual({
      checks: "failing",
      failedChecks: ["CI"]
    });
  });

  it("returns open PRs with checks and merged PRs, and gives each state its own key", async () => {
    const store = new WatchStore(":memory:");
    const gh = fakeGitHub({
      "/repos/a/b/pulls?state=open&sort=updated&direction=desc&per_page=50": {
        body: [
          { number: 7, title: "feat(web): card", draft: true, head: { ref: "feat/card", sha: "s7" }, base: { ref: "main" } },
          { number: 5, title: "fix: bug", draft: false, head: { ref: "fix/bug", sha: "s5" }, base: { ref: "main" } }
        ]
      },
      "/repos/a/b/actions/runs?head_sha=s7&per_page=20": { body: { workflow_runs: [run(1, "CI", "completed", "failure")] } },
      "/repos/a/b/actions/runs?head_sha=s5&per_page=20": { body: { workflow_runs: [run(2, "CI", "completed", "success")] } },
      "/repos/a/b/pulls?state=closed&sort=updated&direction=desc&per_page=30": {
        body: [
          { number: 4, title: "closed, not merged", merged_at: null, head: { ref: "x/y" } },
          { number: 3, title: "merged", merged_at: "2026-12-09T01:00:00Z", head: { ref: "feat/old" } }
        ]
      }
    });
    const { open, merged } = await collectPullRequests(new GitHubClient({ token: "t", store, fetch: gh.fetch }), "a/b");
    expect(open.map((p) => [p.number, p.checks, p.draft])).toEqual([
      [5, "passing", false],
      [7, "failing", true]
    ]);
    expect(merged.map((p) => p.number)).toEqual([3]);
    expect(prObservation(open[0]).idempotencyKey).toBe("pr:a/b#5:s5:passing:ready");
    expect(prObservation(merged[0]).idempotencyKey).toBe("pr:a/b#3:merged");
    expect(prObservation(open[1]).status).toBe("fail");
  });
});
