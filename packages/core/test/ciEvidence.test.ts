import { describe, expect, it } from "vitest";
import { isBackgroundWait, replyProgress } from "../src/activity.js";
import { parseClaudeNdjsonLine } from "../src/adapters/claudeCodeAdapter.js";
import { CodexTurnState } from "../src/adapters/codexAdapter.js";
import { acceptCi, type CiEvidence, ciLabel, ciPhrase, ciState, ciWait, combineCi, parseCi } from "../src/ciEvidence.js";

const evidence = (extra: Partial<CiEvidence> = {}): CiEvidence => ({ toolId: "t1", seq: 1, state: "running", checks: [], observedAt: 1, ...extra });

describe("ciWait", () => {
  it("knows the three ways an agent waits and what each one names", () => {
    expect(ciWait("gh pr checks 41 --watch")).toEqual({ pr: 41 });
    expect(ciWait("git push && gh pr checks --watch --fail-fast")).toEqual({});
    expect(ciWait("gh run watch 900 --exit-status -R me/hub")).toEqual({ repo: "me/hub", runId: 900 });
    expect(ciWait("GH_PAGER= gh event listen --resource https://github.com/me/hub/pull/7 --timeout 30m")).toEqual({ repo: "me/hub", pr: 7 });
    expect(ciWait("cd ../other && gh pr checks --watch")).toEqual({ elsewhere: true });
    expect(ciWait("cd ../other && gh pr checks 4 --watch -R me/hub")).toEqual({ repo: "me/hub", pr: 4 });
  });
  it("takes nothing else for a wait", () => {
    for (const command of [undefined, "", "gh pr checks 41", "npm test", "echo gh run watch 9", "gh run list", "gh event listen --resource https://github.com/me/hub"]) {
      expect(ciWait(command)).toBeUndefined();
    }
  });
});

describe("CI states", () => {
  it("never calls a skip, a cancel or an unknown word passed", () => {
    expect(ciState("completed", "success")).toBe("passed");
    expect(["skipped", "neutral"].map((c) => ciState("completed", c))).toEqual(["skipped", "skipped"]);
    expect(["cancelled", "stale", "timed_out", "failure", "new-word", null].map((c) => ciState("completed", c))).toEqual(["cancelled", "superseded", "failed", "failed", "unknown", "unknown"]);
    expect([ciState("queued", null), ciState("in_progress", null), ciState(undefined, "success")]).toEqual(["queued", "running", "unknown"]);
  });
  it("combines parallel runs with the worst news first", () => {
    expect(combineCi(["passed", "failed", "running"])).toBe("failed");
    expect(combineCi(["passed", "queued"])).toBe("running");
    expect(combineCi(["passed", "unknown"])).toBe("unknown");
    expect(combineCi(["passed", "cancelled"])).toBe("cancelled");
    expect(combineCi(["passed", "skipped"])).toBe("passed");
    expect(combineCi(["skipped"])).toBe("skipped");
    expect(combineCi([])).toBe("unknown");
  });
  it("drops a late read of the same wait and takes the next wait", () => {
    const now = evidence({ seq: 5 });
    expect(acceptCi(now, evidence({ seq: 4, state: "passed" }))).toBe(now);
    expect(acceptCi(now, evidence({ seq: 5 }))).toBe(now);
    expect(acceptCi(now, evidence({ seq: 6, state: "passed" })).state).toBe("passed");
    expect(acceptCi(now, evidence({ toolId: "t2" })).toolId).toBe("t2");
  });
  it("bounds labels and refuses malformed evidence", () => {
    expect(ciLabel(`  Test\n${String.fromCodePoint(0x202e)}shard  2 `)).toBe("Test shard 2");
    expect(ciLabel("x".repeat(90))).toHaveLength(40);
    expect(ciLabel(undefined)).toBe("Check");
    expect(parseCi({ ...evidence(), state: "great" })).toBeUndefined();
    expect(parseCi({ ...evidence(), checks: [{ id: "1", label: "a", state: "passed" }, { id: 2 }, null], token: "x" })).toEqual(evidence({ checks: [{ id: "1", label: "a", state: "passed" }] }));
    expect(parseCi({ ...evidence(), checks: Array.from({ length: 80 }, (_, i) => ({ id: `${i}`, label: "a", state: "passed" })) })!.checks).toHaveLength(24);
  });
  it("says what was seen and no total", () => {
    const checks = [{ id: "1", label: "Lint", state: "passed" as const }, { id: "2", label: "Docs", state: "skipped" as const }, { id: "3", label: "Test", state: "running" as const }];
    expect(ciPhrase(evidence({ checks }))).toEqual({ action: "CI · Test running", note: "1 passed · 1 skipped" });
    expect(ciPhrase(evidence({ checks, ended: true })).action).toBe("CI not finished");
    expect(ciPhrase(evidence({ state: "failed", checks: [{ id: "1", label: "Test", state: "failed" }] })).action).toBe("CI · Test failed");
    expect(ciPhrase(evidence({ state: "unknown" }))).toEqual({ action: "Waiting for CI", note: "No step details" });
    expect(ciPhrase(evidence({ state: "queued", checks: [{ id: "1", label: "Test", state: "queued" }] }))).toEqual({ action: "CI queued", note: "" });
  });
});

describe("engine evidence", () => {
  it("counts output bursts without the output, and only a counted wait is a wait", () => {
    let now = 0;
    const codex = new CodexTurnState("codex", undefined, () => now);
    const delta = (itemId: string) => codex.handle("item/commandExecution/outputDelta", { itemId, delta: "secret output" });
    expect(delta("a")).toEqual([{ type: "tool_output", agent: "codex", toolId: "a" }]);
    now = 1000;
    expect(delta("a")).toEqual([]);
    expect(delta("b")).toHaveLength(1);
    now = 1500;
    expect(delta("a")).toHaveLength(1);

    const first = replyProgress(undefined, "tool_output", { toolId: "a" }, 5, 0)!;
    expect(first).toMatchObject({ outputCount: 1, outputToolId: "a", lastModelEventAt: 5 });
    const waiting = replyProgress(first, "background", { waiting: 2 }, 6, 0)!;
    expect(waiting).toMatchObject({ backgroundJobs: 2, backgroundUpdates: 1 });
    expect(replyProgress(waiting, "delta", { text: "Ready" }, 7, 0)).toMatchObject({ backgroundJobs: 0, lastModelEvent: "text" });
    expect(replyProgress(first, "delta", { text: "Ready" }, 7, 0)).not.toHaveProperty("backgroundJobs");
  });
  it("reads Claude's list of background work and no description", () => {
    const line = (tasks: unknown) => parseClaudeNdjsonLine(JSON.stringify({ type: "system", subtype: "background_tasks_changed", session_id: "s", tasks }));
    expect(line([{ task_id: "b1", description: "private words" }])).toEqual([{ type: "background", agent: "claude", conversationId: "s", openTasks: 1 }]);
    expect(line([])[0]!.openTasks).toBe(0);
    expect(line("odd")).toEqual([]);
  });
  it("knows the tools that wait for a background job", () => {
    const tool = (title: string) => isBackgroundWait({ kind: "tool", title });
    expect(["TaskOutput", "BashOutput", "command_status"].every(tool)).toBe(true);
    expect(["Bash", "Read", "Task", "run_command"].some(tool)).toBe(false);
  });
});
