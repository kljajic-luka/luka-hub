import { describe, expect, it } from "vitest";
import { listNeedsYou } from "../src/needsYou.js";
import type { ThreadStatusView } from "../src/threadStatusStore.js";

describe("Needs-you list for the Mac Dock badge and menu bar (ADR 0048 B2)", () => {
  const view = (threadId: string, status: ThreadStatusView["status"], reason: string | null, since: string): ThreadStatusView => ({ threadId, status, reason, since });
  const threads: Record<string, { id: string; title: string; workspaceId: string; autoRunId?: string | null }> = {
    a: { id: "a", title: "Metronome click sound", workspaceId: "rhythm" },
    b: { id: "b", title: "Lesson plan", workspaceId: "rhythm" },
    c: { id: "c", title: "Failing sync", workspaceId: "rhythm" },
    d: { id: "d", title: "Auto-run", workspaceId: "rhythm", autoRunId: "x" }
  };

  it("lists question and plan waits oldest first, with the project and one line each", () => {
    const items = listNeedsYou({
      statuses: [
        view("a", "needs-you", "question", "2026-12-11T10:05:00.000Z"),
        view("b", "needs-you", "plan", "2026-12-11T10:00:00.000Z"),
        view("c", "error", "boom", "2026-12-11T09:00:00.000Z"),
        view("d", "needs-you", "question", "2026-12-11T08:00:00.000Z"),
        view("gone", "needs-you", "question", "2026-12-11T08:00:00.000Z")
      ],
      thread: (id) => threads[id] ?? null,
      workspaceName: (id) => (id === "rhythm" ? "Rhythm" : undefined),
      questions: new Map([["a", "Woodblock or rimshot?"]])
    });
    expect(items).toEqual([
      { threadId: "b", title: "Lesson plan", workspaceId: "rhythm", workspaceName: "Rhythm", wait: "plan", line: "Plan waiting for your approval", since: "2026-12-11T10:00:00.000Z" },
      { threadId: "a", title: "Metronome click sound", workspaceId: "rhythm", workspaceName: "Rhythm", wait: "question", line: "Asks: Woodblock or rimshot?", since: "2026-12-11T10:05:00.000Z" }
    ]);
  });
});
