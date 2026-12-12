import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { GitHubClient, type FetchLike } from "../src/watch/github.js";
import { VERIFY, type CandidateObservation, type CheckEvidence, type RepositoryObservation } from "../src/integration/model.js";
import { planObservation } from "../src/integration/policy.js";
import { ObservationStore } from "../src/integration/store.js";
import { observeRepository } from "../src/integration/observer.js";

const repo = "kljajic-luka/luka-hub";
const base = "a".repeat(40);
const nextBase = "b".repeat(40);
const checkedAt = "2026-12-12T20:00:00.000Z";
const observedAt = "2026-12-12T20:01:00.000Z";
const mergedAt = "2026-12-12T20:03:00.000Z";

function check(sha: string, event = "pull_request", status: CheckEvidence["status"] = "passed"): CheckEvidence {
  return { name: VERIFY.name, appId: VERIFY.appId, workflow: VERIFY.workflow, sha, event, status,
    url: null, startedAt: checkedAt, completedAt: checkedAt };
}

function pr(number = 1): CandidateObservation {
  const headSha = number.toString(16).padStart(40, "0");
  const candidate = { sha: number.toString(16).padEnd(40, "0"), headSha, baseSha: base };
  return {
    number, state: "open", headSha, baseSha: base, branch: `feat/example-${number}`, author: "owner",
    createdAt: checkedAt, updatedAt: checkedAt, mergedAt: null, mergeSha: null, mergeBaseSha: null,
    draft: false, mergeability: "mergeable", githubReady: true, autoRun: false, risk: "routine",
    candidate, checks: [check(candidate.sha)],
    context: {
      goal: "Example", owner: "owner", threadId: "thread", agent: "agent", worktree: "/test/worktree",
      modules: [`app-${number}`], contracts: [], dependencies: [], risk: "routine",
      repairCount: 0, repairing: false, recovery: false, confirmedBrokenBase: null, targetedVerification: candidate, approval: null
    }
  };
}

function snapshot(prs: CandidateObservation[], overrides: Partial<RepositoryObservation> = {}) {
  return { repo, branch: "main", baseSha: base, mainChecks: [check(base, "push")], checkProfileVerified: true, observedAt, errors: [], prs, ...overrides };
}

const plan = (prs: CandidateObservation[], overrides?: Partial<RepositoryObservation>) =>
  planObservation(snapshot(prs, overrides), [VERIFY]);

describe("observation scheduling", () => {
  it("checks four candidates together and proposes one deterministic integration", () => {
    const values = [pr(4), pr(3), pr(2), pr(1)];
    const report = plan(values);
    expect(report.selected).toBe(1);
    expect(report.entries.map((item) => item.queueState)).toEqual(["integrating", "ready", "ready", "ready"]);
    expect(plan([...values].reverse())).toEqual(report);
  });

  it("lets independent PRs pass a conflict and leaves real repair counts intact", () => {
    const conflicted = { ...pr(), mergeability: "conflicting" as const };
    const report = plan([conflicted, pr(2), pr(3)]);
    expect(report.selected).toBe(2);
    expect(report.entries[0]).toMatchObject({ decision: "would-repair", context: { repairCount: 0 } });
    conflicted.context!.repairCount = 2;
    expect(plan([conflicted, pr(2)]).entries[0]).toMatchObject({ queueState: "blocked", decision: "ask-luka" });
  });

  it("waits for explicit dependencies and blocks competing contracts while warning on module overlap", () => {
    const dependent = pr(1);
    dependent.context!.dependencies = [2];
    expect(plan([dependent, pr(3)]).selected).toBe(3);
    expect(plan([dependent, pr(2), pr(3)]).selected).toBe(2);
    expect(plan([dependent, { ...pr(2), state: "merged" }, pr(3)]).selected).toBe(1);
    const first = pr(1);
    const second = pr(2);
    first.context!.contracts = second.context!.contracts = ["thread"];
    first.context!.modules = second.context!.modules = ["web"];
    const report = plan([second, first, pr(3)]);
    expect(report.selected).toBe(3);
    expect(report.entries[0]).toMatchObject({ queueState: "blocked", warnings: ["Module overlap with #2."] });
  });

  it("invalidates a successful check on head change or base advancement", () => {
    expect(plan([{ ...pr(), headSha: nextBase }]).entries[0].queueState).toBe("checking");
    expect(plan([pr()], { baseSha: nextBase, mainChecks: [check(nextBase, "push")] }).selected).toBeNull();
  });

  it("requires completed exact-commit checks from the configured check source", () => {
    const item = pr();
    const sha = item.candidate!.sha;
    for (const checks of [
      [], [check(item.headSha!)], [check(sha, "push")], [{ ...check(sha), appId: 1 }],
      [{ ...check(sha), workflow: null }], [{ ...check(sha), completedAt: null }],
      [check(sha), check(sha, "pull_request", "pending")]
    ]) {
      expect(plan([{ ...item, checks }]).entries[0].queueState).toBe("checking");
    }
  });

  it("keeps incomplete external PRs waiting and requires tuple-bound approval for sensitive work", () => {
    expect(plan([{ ...pr(), context: null, risk: "unknown" }]).entries[0].queueState).toBe("waiting");
    const sensitive = { ...pr(), risk: "credentials" as const };
    expect(plan([sensitive]).entries[0]).toMatchObject({ queueState: "awaiting-approval", decision: "ask-luka" });
    sensitive.context!.approval = { ...sensitive.candidate!, baseSha: nextBase };
    expect(plan([sensitive]).selected).toBeNull();
    sensitive.context!.approval = sensitive.candidate;
    expect(plan([sensitive]).selected).toBe(1);
    expect(plan([{ ...pr(), autoRun: true }]).entries[0].queueState).toBe("waiting");
  });

  it("pauses on broken main while requiring approval for recovery", () => {
    const recovery = pr(2);
    recovery.context!.recovery = true;
    const mainChecks = [check(base, "push", "failed")];
    expect(plan([recovery], { mainChecks }).entries[0].decision).toBe("confirm-main-failure");
    recovery.context!.confirmedBrokenBase = base;
    const red = plan([pr(), recovery], { mainChecks });
    expect(red).toMatchObject({ mainAction: "confirm-main-failure", selected: null });
    expect(red.entries.map((item) => item.queueState)).toEqual(["blocked", "awaiting-approval"]);
    recovery.context!.approval = recovery.candidate;
    expect(plan([pr(), recovery], { mainChecks }).selected).toBe(2);
    expect(plan([pr()], { mainChecks: [check(nextBase, "push", "failed")] }).mainAction).toBeNull();
  });
});

function withDb(run: (file: string) => void | Promise<void>) {
  return async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hub-observer-"));
    try {
      await run(path.join(dir, "observer.sqlite"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

describe("durable reconciliation", () => {
  it("deduplicates repeated reports and fences out-of-order polls across two instances and restart", withDb((file) => {
    const first = new ObservationStore(file);
    const second = new ObservationStore(file);
    const old = first.beginPoll(repo, "main");
    const current = second.beginPoll(repo, "main");
    const report = plan([pr()]);
    try {
      expect(second.publish(current, report)).toBe(true);
      expect(first.publish(old, plan([pr(2)]))).toBe(false);
      expect(first.publish(current, report)).toBe(false);
      const duplicate = first.beginPoll(repo, "main");
      expect(first.publish(duplicate, report)).toBe(true);
      const reader = new DatabaseSync(file);
      expect(reader.prepare("SELECT count(*) AS count FROM observer_decisions").get()).toEqual({ count: 1 });
      reader.close();
      first.beginPoll(repo, "main"); // A process died with a fetch in flight.
    } finally {
      first.close();
      second.close();
    }
    const restarted = new ObservationStore(file);
    try {
      expect(restarted.latest(repo, "main")).toEqual(report);
      expect(restarted.trackedOpen(repo, "main")).toEqual([1]);
      const fresh = restarted.beginPoll(repo, "main");
      expect(restarted.publish(fresh, plan([pr(2)]))).toBe(true);
      expect(restarted.latest(repo, "main")?.selected).toBe(2);
    } finally {
      restarted.close();
    }
  }));

  it("compares actual merged PRs with a decision only for the same head and squash parent before the merge", withDb((file) => {
    const store = new ObservationStore(file);
    try {
      store.publish(store.beginPoll(repo, "main"), plan([pr(), pr(2), pr(3)]));
      const merge = { state: "merged" as const, mergedAt, mergeBaseSha: base, mergeSha: nextBase,
        checks: [check(nextBase, "push")] };
      const actual = plan([{ ...pr(), ...merge }, { ...pr(2), ...merge, mergeBaseSha: nextBase },
        { ...pr(3), ...merge, headSha: "c".repeat(40) }]);
      expect(store.compare(actual).map((comparison) => comparison.observedDecision)).toEqual(["would-integrate", null, null]);
      expect(actual.entries[0].queueState).toBe("verified");
    } finally {
      store.close();
    }
  }));

  it("reads an external PR through only GET, binds checks to candidate parents, and fails closed if the base moves", withDb(async (file) => {
    const item = pr();
    const integration = item.candidate!.sha;
    const pull = {
      number: 1, state: "open", draft: false, head: { sha: item.headSha, ref: item.branch },
      base: { sha: base, ref: "main" }, created_at: checkedAt, updated_at: checkedAt,
      user: { login: "external" }, changed_files: 1, mergeable: true, mergeable_state: "clean",
      merge_commit_sha: integration, labels: []
    };
    let baseReads = 0;
    let moved = false;
    let listFailed = false;
    let leftOpenList = false;
    let extraCheck = false;
    let requests = 0;
    const fetcher: FetchLike = async (url, init) => {
      requests += 1;
      expect(init).not.toHaveProperty("method");
      expect(init).not.toHaveProperty("body");
      const endpoint = new URL(url).pathname.replace(`/repos/${repo}`, "");
      let body: unknown;
      if (endpoint === "/branches/main") {
        baseReads += 1;
        body = { commit: { sha: moved && baseReads % 2 === 0 ? nextBase : base } };
      } else if (endpoint === "/rules/branches/main") {
        body = [{ type: "required_status_checks", parameters: {
          required_status_checks: extraCheck ? [{ context: "verify" }, { context: "another-gate" }] : [{ context: "verify" }]
        } }];
      } else if (endpoint === "/pulls") {
        body = url.includes("state=open") && !leftOpenList ? [pull] : [];
        if (listFailed && url.includes("state=open")) return {
          status: 503, headers: new Headers(), json: async () => ({}), text: async () => ""
        };
      } else if (endpoint === "/pulls/1") {
        body = leftOpenList ? { ...pull, state: "closed", merged_at: mergedAt, merge_commit_sha: nextBase } : pull;
      } else if (endpoint === "/pulls/1/files") {
        body = [{ filename: "README.md" }];
      } else if (endpoint === `/git/commits/${integration}`) {
        body = { sha: integration, parents: [{ sha: base }, { sha: item.headSha }] };
      } else if (endpoint.endsWith("/check-runs")) {
        const sha = endpoint.split("/")[2];
        body = { total_count: 1, check_runs: [{ name: "verify", head_sha: sha, app: { id: 15368 },
          check_suite: { id: 1 }, status: "completed", conclusion: "success", completed_at: checkedAt }] };
      } else if (endpoint === "/actions/workflows/ci.yml/runs") {
        const sha = new URL(url).searchParams.get("head_sha");
        body = { total_count: 1, workflow_runs: [{ head_sha: sha, path: VERIFY.workflow,
          check_suite_id: 1, event: sha === base ? "push" : "pull_request" }] };
      } else {
        throw new Error(`Unexpected request: ${endpoint}`);
      }
      return { status: 200, headers: new Headers(), json: async () => body, text: async () => "" };
    };
    const client = new GitHubClient({ token: "fixture", fetch: fetcher,
      store: { getHttpCache: () => null, putHttpCache: () => undefined } });
    const store = new ObservationStore(file);
    try {
      const options = { now: () => new Date(observedAt) };
      const external = await observeRepository(client, store, repo, "main", options);
      expect(external.report?.entries[0]).toMatchObject({ author: "external", queueState: "waiting", context: null });
      const mapped = { ...options, context: () => item.context };
      expect((await observeRepository(client, store, repo, "main", mapped)).report?.selected).toBe(1);
      extraCheck = true;
      expect((await observeRepository(client, store, repo, "main", mapped)).report)
        .toMatchObject({ selected: null, checkProfileVerified: false });
      extraCheck = false;
      moved = true;
      const changing = await observeRepository(client, store, repo, "main", mapped);
      expect(changing.report).toMatchObject({ baseSha: null, selected: null });
      listFailed = true;
      expect((await observeRepository(client, store, repo, "main", mapped)).report).toMatchObject({
        baseSha: null, selected: null, errors: ["Repository reconciliation failed. No previous decision can be reused."]
      });
      listFailed = false;
      leftOpenList = true;
      const recovered = await observeRepository(client, store, repo, "main", mapped);
      expect(recovered.report?.entries[0]).toMatchObject({ state: "merged", mergeSha: nextBase });
      expect(store.trackedOpen(repo, "main")).toEqual([]);
      expect(requests).toBeGreaterThan(20);
    } finally {
      store.close();
    }
  }));
});
