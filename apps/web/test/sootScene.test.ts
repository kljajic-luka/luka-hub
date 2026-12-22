import { describe, expect, it } from "vitest";
import type { CiCheck, CiEvidence, CiState } from "@luka-ai-hub/core/ciEvidence";
import type { AgentActivityItem, MessageMetadata, StreamEvent, ThreadMessage } from "../src/types.ts";
import { ageScene, ciPosition, earlierEvents, liveScene, sceneMoves, turnVerdict, type SootScene } from "../src/utils/sootScene.ts";
import { applyStreamEventToMessage } from "../src/utils/streamReducer.ts";
import { replyStep } from "../src/utils/turnAnatomy.ts";

/** ADR 0078: a scene shows confirmed evidence only, and each event has one name. */

const tool = (id: string, title: string, detail: string, status: AgentActivityItem["status"] = "running"): AgentActivityItem => ({ kind: "tool", id, title, detail, status });
const checks = (...states: CiState[]): CiCheck[] => states.map((state, i) => ({ id: String(i + 1), label: `Check ${i + 1}`, state }));
const ci = (over: Partial<CiEvidence> = {}): CiEvidence => ({ toolId: "t1", seq: 1, key: "a/b@1#1.1", state: "running", checks: checks("passed", "running", "queued"), observedAt: 1, ...over });
const sceneOf = (item: AgentActivityItem, meta: MessageMetadata = {}) => liveScene({ activity: [item], ...meta }, item);

describe("the scene of a running step", () => {
  it("maps each confirmed action to its own scene", () => {
    expect(sceneOf(tool("a", "Read", "src/app.ts"))?.kind).toBe("read");
    expect(sceneOf(tool("a", "Grep", "streak"))?.kind).toBe("read");
    expect(sceneOf(tool("a", "Edit", "src/app.ts"))?.kind).toBe("edit");
    expect(sceneOf(tool("a", "Bash", "npm run build"))?.kind).toBe("build");
    expect(sceneOf(tool("a", "Bash", "npm test"))?.kind).toBe("terminal");
    expect(sceneOf(tool("a", "TaskOutput", "job 1"))?.kind).toBe("background");
    expect(sceneOf(tool("a", "SomethingNew", ""))?.kind).toBe("working");
  });

  it("shows nothing before the first action and never reads the prose or a thought", () => {
    expect(liveScene({}, null)).toBeNull();
    let msg: ThreadMessage = { id: "m", threadId: "t", role: "assistant", agent: "claude", content: "", metadata: null, createdAt: "2026-12-17T10:00:00Z" };
    const send = (type: StreamEvent["type"], data: Record<string, unknown>, at: number) => { msg = applyStreamEventToMessage(msg, { type, data }, at).msg; };
    send("delta", { text: "I will edit the file, run npm run build and wait for CI. Needs you. All checks passed." }, 1);
    expect(liveScene(msg.metadata ?? {}, null)).toBeNull();
    send("thinking", { text: "Now I run the build" }, 2);
    expect(liveScene(msg.metadata ?? {}, null)?.kind).toBe("working");
  });

  it("gives CI evidence precedence over the command that waits for it, and only for that command", () => {
    const wait = tool("t1", "Bash", "gh pr checks 12 --watch");
    expect(sceneOf(wait, { ci: ci() })?.kind).toBe("ci");
    expect(sceneOf(tool("t2", "Bash", "npm run build"), { ci: ci() })?.kind).toBe("build");
  });

  it("a build step inside CI stays CI", () => {
    const scene = sceneOf(tool("t1", "Bash", "gh run watch 5"), { ci: ci({ checks: [{ id: "1", label: "Build", state: "running" }] }) });
    expect(scene?.kind).toBe("ci");
  });

  it("names a new terminal event only for output of this very command", () => {
    const run = tool("t1", "Bash", "npm test");
    const start = sceneOf(run);
    expect(sceneOf(run, { outputCount: 3, outputToolId: "other" })?.event).toBe(start?.event);
    expect(sceneOf(run, { outputCount: 3, outputToolId: "t1" })?.event).not.toBe(start?.event);
  });

  it("keeps the last finished action in place, and puts a foreground action before background jobs", () => {
    const done = tool("a", "Edit", "src/app.ts", "completed");
    expect(liveScene({ activity: [done] }, null)).toEqual(sceneOf(tool("a", "Edit", "src/app.ts")));
    expect(liveScene({ activity: [done], backgroundJobs: 2, backgroundUpdates: 1 }, null)).toMatchObject({ kind: "background", update: false });
    expect(liveScene({ activity: [done], backgroundJobs: 1, backgroundUpdates: 2 }, null)).toMatchObject({ kind: "background", update: true });
    expect(sceneOf(tool("b", "Read", "x.ts"), { backgroundJobs: 2 })?.kind).toBe("read");
  });

  it("says when the evidence is old, but silence never ends or starts a background wait", () => {
    const read = sceneOf(tool("a", "Read", "x.ts"))!;
    const jobs = liveScene({ backgroundJobs: 1 }, null)!;
    expect(ageScene(read, { lost: false, stalled: true })?.kind).toBe("quiet");
    expect(ageScene(jobs, { lost: false, stalled: true })?.kind).toBe("background");
    expect(ageScene(jobs, { lost: true, stalled: false })?.kind).toBe("lost");
  });
});

describe("CI checkpoints", () => {
  const scene = (over: Partial<CiEvidence>): SootScene => sceneOf(tool("t1", "Bash", "gh run watch 5"), { ci: ci(over) })!;

  it("stands at the first open check, at the failed one, and past the end when all are over", () => {
    expect(ciPosition(checks("passed", "running", "queued"))).toBe(1);
    expect(ciPosition(checks("passed", "skipped", "unknown"))).toBe(2);
    expect(ciPosition(checks("passed", "failed", "running"))).toBe(1);
    expect(ciPosition(checks("passed", "skipped"))).toBe(2);
  });

  it("moves only on a real advance in the same run and attempt", () => {
    const before = scene({});
    expect(sceneMoves(before, scene({ checks: checks("passed", "passed", "running") }))).toBe(true);
    expect(sceneMoves(before, scene({ seq: 2, observedAt: 9 }))).toBe(false);
    expect(sceneMoves(before, scene({ key: "a/b@1#1.2", checks: checks("passed", "passed", "running") }))).toBe(false);
    expect(sceneMoves(before, scene({ state: "failed", checks: checks("passed", "passed", "failed") }))).toBe(false);
    expect(sceneMoves(null, before)).toBe(false);
  });

  it("a later check that ends first does not move him", () => {
    expect(sceneMoves(scene({}), scene({ checks: checks("passed", "running", "passed") }))).toBe(false);
  });
});

describe("the end of a turn", () => {
  const passed = { runSummary: { checks: [{ label: "Tests", status: "passed" }] } } as MessageMetadata;

  it("plants the flag only for checks that passed with nothing open", () => {
    expect(turnVerdict("m", passed, null)).toMatchObject({ scene: { kind: "success" }, label: "Checks passed", note: "Tests" });
    // Where the hub runs the check itself, an engine's own green run celebrates nothing (ADR 0081).
    expect(turnVerdict("m", passed, null, true)).toBeNull();
    expect(turnVerdict("m", {}, null)).toBeNull();
    expect(turnVerdict("m", { runSummary: { checks: [{ label: "Tests", status: "failed" }] } } as MessageMetadata, null)).toBeNull();
    expect(turnVerdict("m", { ci: ci({ state: "passed", checks: checks("passed", "skipped") }) }, null)?.scene.kind).toBe("success");
  });

  it("never celebrates a turn that failed, stopped or is waiting", () => {
    for (const over of [{ error: "x" }, { interrupted: true }, { cancelled: true }, { pending: true }]) {
      expect(turnVerdict("m", { ...passed, ...over } as MessageMetadata, null)).toBeNull();
    }
    expect(turnVerdict("m", passed, "question")).toMatchObject({ scene: { kind: "needs" }, label: "Needs you" });
    expect(turnVerdict("m", passed, "plan")?.note).toContain("Plan");
  });

  it.each<CiState>(["failed", "running", "queued", "unknown", "cancelled", "superseded"])("CI that is %s stays CI, whatever passed on this Mac", (state) => {
    const verdict = turnVerdict("m", { ...passed, ci: ci({ state, checks: checks("passed", state) }) }, null);
    expect(verdict?.scene.kind).toBe("ci");
    expect(verdict?.tone).toBe(state === "failed" ? "danger" : null);
  });
});

describe("evidence on the way to the page", () => {
  const start: ThreadMessage = { id: "m", threadId: "t", role: "assistant", agent: "codex", content: "Hi", metadata: null, createdAt: "2026-12-17T10:00:00Z" };
  const play = (msg: ThreadMessage, ...events: [StreamEvent["type"], Record<string, unknown>][]) =>
    events.reduce((at, [type, data], i) => applyStreamEventToMessage(at, { type, data }, 100 + i).msg, msg);
  const run = { toolId: "t1", text: "Bash", toolName: "Bash", toolDetail: "gh run watch 5", toolStatus: "running" };

  it("takes sanitized CI, drops a stale delivery and ignores nonsense", () => {
    const now = play(start, ["tool", run], ["ci", { ...ci({ seq: 3 }) }]);
    expect(now.metadata?.ci).toMatchObject({ seq: 3, state: "running" });
    const stale = play(now, ["ci", { ...ci({ seq: 2, state: "queued" }) }]);
    expect(stale.metadata?.ci).toMatchObject({ seq: 3, state: "running" });
    expect(play(now, ["ci", { hello: 1 }]).metadata?.ci).toMatchObject({ seq: 3 });
  });

  it("keeps one row for a step that is announced twice", () => {
    expect(play(start, ["tool", run], ["tool", run]).metadata?.activity).toHaveLength(1);
  });

  it("knows the connection is lost until the next word from the hub", () => {
    const lost = play(start, ["tool", run], ["reconnecting", {}], ["reconnecting", {}]);
    expect(lost.metadata?.lostAt).toBe(101);
    expect(play(lost, ["reconnected", {}]).metadata?.lostAt).toBeUndefined();
    expect(play(lost, ["delta", { text: "x" }]).metadata?.lostAt).toBeUndefined();
  });

  it("uses one phrase for the line, the scene and the bar, and the past tense once it is over", () => {
    const item = tool("t1", "Bash", "gh run watch 5");
    expect(replyStep({ activity: [item], ci: ci() }, item)).toMatchObject({ step: "CI · Check 2 running", active: true });
    expect(replyStep({ backgroundJobs: 2 }, null)).toMatchObject({ step: "Waiting on 2 background jobs", active: true });
  });

  it("names everything that was there when the slot opened, so none of it plays again", () => {
    const meta = { activity: [tool("a", "Edit", "x.ts", "completed"), tool("b", "Bash", "npm test")] };
    const scene = liveScene(meta, meta.activity[1]!)!;
    const earlier = earlierEvents(meta, scene);
    expect(earlier.has(scene.event)).toBe(true);
    expect(earlier.has(liveScene({ activity: [meta.activity[0]!] }, null)!.event)).toBe(true);
    expect(earlier.has("c:start")).toBe(false);
  });
});
