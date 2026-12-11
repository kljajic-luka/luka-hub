import { describe, expect, it } from "vitest";
import type { ThreadRecord } from "../src/types.ts";
import { filterThreads, orderProjects, pinnedThreads, sidebarThreads } from "../src/utils/sidebarSections.ts";

const thread = (id: string, title: string, extra: Partial<ThreadRecord> = {}): ThreadRecord =>
  ({ id, workspaceId: "w", title, activeAgent: "claude", mode: "ask", createdAt: "2026-12-01T00:00:00Z", updatedAt: `2026-12-0${id.length}T00:00:00Z`, ...extra }) as ThreadRecord;

describe("sidebar behaviours (ADR 0048 B4)", () => {
  it("hides archived and auto-run threads and keeps pins in pin order", () => {
    const list = [
      thread("a", "A", { pinnedAt: "2026-12-11T10:05:00Z" }),
      thread("b", "B", { pinnedAt: "2026-12-11T10:00:00Z" }),
      thread("c", "C", { archivedAt: "2026-12-11T09:00:00Z" }),
      thread("d", "D", { autoRunId: "r" })
    ];
    expect(sidebarThreads(list).map((t) => t.id)).toEqual(["a", "b"]);
    expect(pinnedThreads(list).map((t) => t.id)).toEqual(["b", "a"]);
  });

  it("puts Scratch last among projects", () => {
    expect(orderProjects([{ kind: "scratch", id: "s" }, { kind: "brain", id: "g" }, { kind: "repo", id: "r" }] as never[]).map((w: { id: string }) => w.id))
      .toEqual(["g", "r", "s"]);
  });

  it("filters by every word, ignoring case and accents, archived last", () => {
    const list = [
      thread("aa", "Metronome click sound"),
      thread("bbb", "Old metronome idea", { archivedAt: "2026-12-10T00:00:00Z" }),
      thread("c", "Café menu copy"),
      thread("dddd", "Auto click", { autoRunId: "r" })
    ];
    expect(filterThreads(list, "  ").map((t) => t.id)).toEqual([]);
    expect(filterThreads(list, "METRONOME").map((t) => t.id)).toEqual(["aa", "bbb"]);
    expect(filterThreads(list, "click metro").map((t) => t.id)).toEqual(["aa"]);
    expect(filterThreads(list, "cafe").map((t) => t.id)).toEqual(["c"]);
  });

  it("narrows 200 threads well inside a frame per keystroke", () => {
    const many = Array.from({ length: 200 }, (_, i) => thread(`t${i}`, `Thread number ${i} about drums and practice`));
    const start = performance.now();
    for (const q of ["d", "dr", "dru", "drum", "drums 1", "drums 19"]) filterThreads(many, q);
    expect((performance.now() - start) / 6).toBeLessThan(16);
  });
});
