import { describe, expect, it } from "vitest";
import {
  GitHubClient,
  collectCi,
  collectPullRequests,
  latestRunsPerWorkflow,
  prObservation,
  runLevel,
  summarizeChecks,
  type FetchLike
} from "../src/watch/github.js";
import { WatchStore } from "../src/watch/store.js";

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** A fake GitHub: routes by path, answers 304 when If-None-Match matches the route's ETag. */
export function fakeGitHub(routes: Record<string, { body: unknown; etag?: string; status?: number }>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const headers = init?.headers ?? {};
    calls.push({ url, headers });
    const pathAndQuery = url.replace("https://api.github.com", "");
    const route = routes[pathAndQuery];
    const respond = (status: number, body: unknown, etag?: string) => ({
      status,
      headers: { get: (n: string) => (n.toLowerCase() === "etag" ? (etag ?? null) : n.toLowerCase() === "x-ratelimit-remaining" ? "4999" : null) },
      json: async () => body,
      text: async () => JSON.stringify(body)
    });
    if (!route) return respond(404, { message: "Not Found" });
    if (route.etag && headers["If-None-Match"] === route.etag) return respond(304, null, route.etag);
    return respond(route.status ?? 200, route.body, route.etag);
  };
  return { fetch, calls };
}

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

  it("collects main's runs through the client", async () => {
    const store = new WatchStore(":memory:");
    const gh = fakeGitHub({
      "/repos/a/b/actions/runs?branch=main&exclude_pull_requests=true&per_page=20": {
        body: { workflow_runs: [run(9, "CI", "completed", "success")] },
        etag: '"r"'
      }
    });
    const ci = await collectCi(new GitHubClient({ token: "t", store, fetch: gh.fetch }), "a/b");
    expect(ci).toHaveLength(1);
    expect(ci[0]).toMatchObject({ repo: "a/b", branch: "main", runId: 9, level: "ok" });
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
