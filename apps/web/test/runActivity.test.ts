import { describe, expect, it, vi } from "vitest";
import type { ThreadStatusView } from "../src/api.ts";
import type { RunSnapshot, ThreadRecord } from "../src/types.ts";
import { statusQueues } from "../src/utils/needsYou.ts";
import { EMPTY_RUN_ACTIVITY, lockScreenStep, nextRunActivity, postRunActivity, type RunActivityMemory } from "../src/utils/runActivity.ts";

const T0 = Date.parse("2026-12-12T01:00:00.000Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

function thread(id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id,
    title: `Title ${id}`,
    workspaceId: "ws",
    mode: "edit",
    activeAgent: "claude",
    worktreePath: null,
    worktreeBranch: null,
    createdAt: at(0),
    updatedAt: at(0),
    ...extra
  };
}
const run = (threadId: string, extra: Partial<RunSnapshot> = {}): RunSnapshot => ({ id: `r-${threadId}`, threadId, workspaceId: "ws", agent: "claude", status: "running", startedAt: at(0), lastSeq: 1, ...extra });

function tick(memory: RunActivityMemory, seconds: number, o: { runs?: RunSnapshot[]; statuses?: ThreadStatusView[]; threads?: ThreadRecord[]; questions?: Map<string, { question: string; askedAt: string }> }) {
  const runs = o.runs ?? [];
  const statuses = new Map((o.statuses ?? []).map((s) => [s.threadId, s]));
  const queues = statusQueues(o.threads ?? [thread("a"), thread("b")], { running: new Map(runs.map((r) => [r.threadId!, r])), statuses, questions: o.questions });
  return nextRunActivity(memory, { queues, runs, stateOf: (id) => statuses.get(id)?.status ?? "idle", projectName: () => "Rhythm", now: T0 + seconds * 1000 });
}
const waits = (threadId: string, s: number): ThreadStatusView => ({ threadId, status: "needs-you", reason: "question", since: at(s) });

describe("run Live Activity (ADR 0048 F6)", () => {
  it("follows a run from its steps to Needs you, back to work and to the end", () => {
    let m = tick(EMPTY_RUN_ACTIVITY, 5, { runs: [run("a", { latestStep: { kind: "tool", title: "Read src/streak.ts" } })] });
    expect(m.shown).toEqual({ threadId: "a", title: "Title a", project: "Rhythm", step: "Reading files", phase: "working", sinceMs: T0 });
    m = tick(m, 20, { statuses: [waits("a", 18)], questions: new Map([["a", { question: "Delete the beta table?", askedAt: at(18) }]]) });
    expect(m.shown).toMatchObject({ phase: "needs-you", step: "Waiting for you", sinceMs: T0 + 18_000 });
    expect(JSON.stringify(m.shown)).not.toContain("beta");
    m = tick(m, 40, { runs: [run("a", { startedAt: at(30) })] });
    expect(m.shown).toMatchObject({ phase: "working", sinceMs: T0 + 30_000 });
    m = tick(m, 90, {});
    expect(m.shown).toMatchObject({ phase: "done", step: "Finished", workedMs: 60_000 });
    expect(tick(m, 95, {}).shown).toBe(m.shown);
  });

  it("says when the run failed", () => {
    const m = tick(EMPTY_RUN_ACTIVITY, 5, { runs: [run("a")] });
    expect(tick(m, 9, { statuses: [{ threadId: "a", status: "error", reason: "npm ERR! secret", since: at(9) }] }).shown).toMatchObject({ phase: "failed", step: "Stopped with an error" });
  });

  it("stays on its thread, unless another one starts to wait", () => {
    const a = run("a", { startedAt: at(10) });
    const b = run("b", { startedAt: at(0) });
    let m = tick(EMPTY_RUN_ACTIVITY, 11, { runs: [a] });
    m = tick(m, 12, { runs: [a, b] });
    expect(m.shown?.threadId).toBe("a");
    m = tick(m, 20, { runs: [a], statuses: [waits("b", 19)] });
    expect(m.shown).toMatchObject({ threadId: "b", phase: "needs-you" });
  });

  it("does not start for a question from before the page loaded", () => {
    expect(tick(EMPTY_RUN_ACTIVITY, 5, { statuses: [waits("a", 1)] }).shown).toBeNull();
  });

  it("hides a title that is still the start of the prompt", () => {
    const m = tick(EMPTY_RUN_ACTIVITY, 5, { runs: [run("a")], threads: [thread("a", { title: "My password is hunter2, fix", titleSource: "prompt" })] });
    expect(m.shown?.title).toBe("New thread");
  });

  it("puts no code, commands, paths or the agent's sentences on the Lock Screen", () => {
    const todo = (content: string) => run("a", { todos: [{ id: "1", content, status: "in_progress" }] as RunSnapshot["todos"] });
    expect(lockScreenStep(todo("Add the streak card"))).toBe("Add the streak card");
    for (const code of ["Rename `useStreak`", "Run npm test --watch", "Fix src/streak.ts", "Call reset()", "Set user_id", "Edit streak.ts"]) expect(lockScreenStep(todo(code))).toBe("Working");
    expect(lockScreenStep(run("a", { latestNarration: { text: "You asked me to drop the table", at: "x" } as RunSnapshot["latestNarration"], latestStep: { kind: "tool", title: "Bash: rm -rf build && cat edit.log" } }))).toBe("Running a command");
    expect(lockScreenStep(run("a", { latestStep: { kind: "tool", title: "write_to_file" } }))).toBe("Editing files");
    expect(lockScreenStep(run("a", { latestStep: { kind: "thinking", title: "The user wants…" } }))).toBe("Thinking");
    expect(lockScreenStep(run("a", { latestStep: { kind: "tool", title: "mcp__x__y secret" } }))).toBe("Working");
  });

  it("goes to the iPhone app only", () => {
    const lukaApp = { postMessage: vi.fn() };
    const lukaMac = { postMessage: vi.fn() };
    postRunActivity(null, { webkit: { messageHandlers: { lukaApp, lukaMac } } });
    expect(lukaApp.postMessage).toHaveBeenCalledWith({ cmd: "runActivity", activity: null });
    expect(lukaMac.postMessage).not.toHaveBeenCalled();
    expect(() => postRunActivity(null, undefined)).not.toThrow();
  });
});
