import { describe, expect, it } from "vitest";
import { projectSheetRows } from "../src/components/ProjectThreadsSheet.tsx";
import type { ThreadRecord } from "../src/types.ts";
import type { StatusQueues } from "../src/utils/needsYou.ts";
import type { SidebarRow } from "../src/utils/sidebarGroups.ts";

const thread = (id: string, workspaceId: string, updatedAt: string, extra: Partial<ThreadRecord> = {}) =>
  ({ id, workspaceId, title: id, updatedAt, ...extra }) as ThreadRecord;
const row = (t: ThreadRecord, state: SidebarRow["state"], line?: string) => ({ thread: t, state, line }) as SidebarRow;

describe("the iPhone project sheet (ADR 0048 F5)", () => {
  const a = thread("a", "p1", "2026-12-10T10:00:00Z");
  const b = thread("b", "p1", "2026-12-11T10:00:00Z");
  const c = thread("c", "p1", "2026-12-09T10:00:00Z");
  const d = thread("d", "p1", "2026-12-12T10:00:00Z", { archivedAt: "2026-12-12T11:00:00Z" });
  const other = thread("x", "p2", "2026-12-12T10:00:00Z");
  const idle: StatusQueues = { needsYou: [], running: [] };

  it("lists the project's own live threads, newest first", () => {
    expect(projectSheetRows([a, b, c, d, other], "p1", idle).map((r) => r.thread.id)).toEqual(["b", "a", "c"]);
  });

  it("puts what needs Luka first, then what is running", () => {
    const queues: StatusQueues = { needsYou: [row(c, "needs-you", "Asks: woodblock?")], running: [row(a, "working")] };
    const rows = projectSheetRows([a, b, c], "p1", queues);
    expect(rows.map((r) => [r.thread.id, r.state])).toEqual([
      ["c", "needs-you"],
      ["a", "working"],
      ["b", "idle"]
    ]);
    expect(rows[0].line).toBe("Asks: woodblock?");
  });
});
