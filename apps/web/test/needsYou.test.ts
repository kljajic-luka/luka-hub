import { describe, expect, it } from "vitest";
import type { ThreadStatusView } from "../src/api.ts";
import type { RunSnapshot, ThreadRecord } from "../src/types.ts";
import { badgeLabel, needsYouCount, nextNeedsYou, postNeedsYouBadge, statusQueues } from "../src/utils/needsYou.ts";

function thread(id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id,
    title: id,
    workspaceId: "ws",
    mode: "edit",
    activeAgent: "claude",
    worktreePath: null,
    worktreeBranch: null,
    createdAt: "2026-12-10T08:00:00.000Z",
    updatedAt: "2026-12-10T11:00:00.000Z",
    ...extra
  };
}

const st = (threadId: string, status: ThreadStatusView["status"], since: string, reason: string | null = null): [string, ThreadStatusView] => [
  threadId,
  { threadId, status, reason, since }
];
const run = (threadId: string, startedAt: string): RunSnapshot => ({ id: `r-${threadId}`, threadId, workspaceId: "ws", agent: "claude", status: "running", startedAt, lastSeq: 1 });

describe("Needs you and Running queues (ADR 0048 B2)", () => {
  const threads = [thread("plan"), thread("q-old"), thread("q-new"), thread("err"), thread("done"), thread("run"), thread("auto", { autoRunId: "a" })];
  const statuses = new Map([
    st("q-new", "needs-you", "2026-12-10T11:50:00.000Z", "question"),
    st("plan", "needs-you", "2026-12-10T11:40:00.000Z", "plan"),
    st("q-old", "needs-you", "2026-12-10T11:10:00.000Z", "question"),
    st("err", "error", "2026-12-10T11:00:00.000Z", "boom"),
    st("done", "done-unreviewed", "2026-12-10T11:00:00.000Z"),
    st("auto", "needs-you", "2026-12-10T10:00:00.000Z")
  ]);
  const running = new Map([["run", run("run", "2026-12-10T11:58:00.000Z")]]);

  it("lists waits oldest first, plan waits included, errors and auto-runs left out", () => {
    const q = statusQueues(threads, { running, statuses });
    expect(q.needsYou.map((r) => r.thread.id)).toEqual(["q-old", "plan", "q-new"]);
    expect(q.needsYou.find((r) => r.thread.id === "plan")?.line).toBe("Plan waiting for your approval");
    expect(q.running.map((r) => r.thread.id)).toEqual(["run"]);
    expect(needsYouCount(threads, running, statuses)).toBe(3);
  });

  it("a live run beats a stored wait (the thread is running again)", () => {
    const q = statusQueues(threads, { running: new Map([["plan", run("plan", "2026-12-10T11:59:00.000Z")]]), statuses });
    expect(q.needsYou.map((r) => r.thread.id)).toEqual(["q-old", "q-new"]);
    expect(q.running.map((r) => r.thread.id)).toEqual(["plan"]);
  });

  it("⌘⌥A visits waits oldest first after the current thread, wrapping", () => {
    const { needsYou } = statusQueues(threads, { running, statuses });
    expect(nextNeedsYou(needsYou, null)?.id).toBe("q-old");
    expect(nextNeedsYou(needsYou, "done")?.id).toBe("q-old");
    expect(nextNeedsYou(needsYou, "q-old")?.id).toBe("plan");
    expect(nextNeedsYou(needsYou, "plan")?.id).toBe("q-new");
    expect(nextNeedsYou(needsYou, "q-new")?.id).toBe("q-old");
    expect(nextNeedsYou(needsYou.slice(0, 1), "q-old")).toBeNull();
    expect(nextNeedsYou([], null)).toBeNull();
  });

  it("badges show the count only, and the bridge gets it on the Mac and the iPhone", () => {
    expect(badgeLabel(0)).toBe("");
    expect(badgeLabel(3)).toBe("3");
    expect(badgeLabel(120)).toBe("99+");
    const sent: Array<[string, unknown]> = [];
    const handler = (name: string) => ({ postMessage: (m: unknown) => sent.push([name, m]) });
    postNeedsYouBadge(2, { webkit: { messageHandlers: { lukaMac: handler("mac"), lukaApp: handler("app") } } } as unknown as Window);
    expect(sent).toEqual([
      ["mac", { cmd: "needsYou", count: 2 }],
      ["app", { cmd: "needsYou", count: 2 }]
    ]);
    expect(() => postNeedsYouBadge(1, {} as Window)).not.toThrow();
  });
});
