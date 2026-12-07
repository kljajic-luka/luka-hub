import { describe, expect, it } from "vitest";
import type { RunSnapshot } from "../src/types.ts";
import { deriveTabPresence } from "../src/utils/tabPresence.ts";

function makeRun(id: string, threadId: string): RunSnapshot {
  return {
    id,
    threadId,
    workspaceId: "ws-1",
    agent: "antigravity",
    status: "running",
    startedAt: "2026-12-07T12:00:00.000Z",
    lastSeq: 1
  };
}

describe("deriveTabPresence", () => {
  const titles = new Map([
    ["t1", "Rhythm"],
    ["t2", "Sidebar"],
    ["t3", "Build"],
    ["t4", "Auth"]
  ]);

  it("prioritizes needs_you > error > working > done > idle", () => {
    const needsYou = deriveTabPresence({
      activeRuns: [makeRun("r1", "t1")],
      needsYouThreadIds: new Set(["t2"]),
      errorThreadIds: new Set(["t3"]),
      unreadDoneThreadIds: new Set(["t4"]),
      threadTitles: titles
    });
    expect(needsYou.kind).toBe("needs_you");
    expect(needsYou.title).toBe("? Needs you · Sidebar");

    const err = deriveTabPresence({
      activeRuns: [makeRun("r1", "t1")],
      errorThreadIds: new Set(["t3"]),
      unreadDoneThreadIds: new Set(["t4"]),
      threadTitles: titles
    });
    expect(err.kind).toBe("error");
    expect(err.title).toBe("! Needs attention · Build");

    const working = deriveTabPresence({
      activeRuns: [makeRun("r1", "t1")],
      unreadDoneThreadIds: new Set(["t4"]),
      threadTitles: titles
    });
    expect(working.kind).toBe("working");
    expect(working.title).toBe("● Working · Rhythm");

    const done = deriveTabPresence({
      activeRuns: [],
      unreadDoneThreadIds: new Set(["t4"]),
      threadTitles: titles
    });
    expect(done.kind).toBe("done");
    expect(done.title).toBe("✓ Done · Auth");

    const idle = deriveTabPresence({
      activeRuns: [],
      threadTitles: titles
    });
    expect(idle.kind).toBe("idle");
    expect(idle.title).toBe("Luka AI Hub");
    expect(idle.dotColor).toBeNull();
  });
});
