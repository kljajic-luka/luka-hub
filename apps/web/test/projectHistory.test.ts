import { describe, expect, it } from "vitest";
import { mergeHistory, recencyGroup } from "../src/components/calm/ProjectHistory.tsx";
import type { MessageSearchHit } from "../src/shared/api/search.ts";
import type { ThreadRecord } from "../src/types.ts";

const NOW = Date.parse("2026-12-18T12:00:00");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function thread(id: string, title: string, extra: Partial<ThreadRecord> = {}): ThreadRecord {
  return { id, title, workspaceId: "rhythm", mode: "edit", activeAgent: "claude", worktreePath: null, worktreeBranch: null, createdAt: ago(900), updatedAt: ago(60), ...extra } as ThreadRecord;
}

function hit(threadId: string, snippet: string, word: string, extra: Partial<MessageSearchHit> = {}): MessageSearchHit {
  const at = snippet.indexOf(word);
  return { threadId, workspaceId: "rhythm", messageId: `${threadId}-m`, passage: 0, passageId: `${threadId}-p`, role: "assistant", snippet, ranges: [[at, at + word.length]], matches: 1, createdAt: ago(60), ...extra };
}

// ADR 0079 decision 7: Find older searches one project, titles and message text.
describe("project history (Find older)", () => {
  const threads = [
    thread("a", "Metronome click sound", { updatedAt: ago(30) }),
    thread("b", "Old tempo experiments", { updatedAt: ago(5000), archivedAt: ago(4000) }),
    thread("c", "Lesson plan", { updatedAt: ago(90) }),
    thread("d", "Tempo trainer", { updatedAt: ago(10) }),
    thread("run", "Tempo nightly", { autoRunId: "r1" } as Partial<ThreadRecord>)
  ];

  it("finds a thread by words only its messages hold, with the passage", () => {
    const r = mergeHistory(threads, "headphones", [hit("a", "…it sounds harsh in headphones.", "headphones")]);
    expect(r.map((x) => x.thread.id)).toEqual(["a"]);
    expect(r[0]!.hit?.snippet).toContain("headphones");
  });

  it("joins a title match and a body match of the same thread into one row", () => {
    const r = mergeHistory(threads, "tempo", [hit("d", "Set the tempo to 80.", "tempo"), hit("d", "A second tempo passage.", "tempo", { passage: 2 })]);
    expect(r.map((x) => x.thread.id)).toEqual(["d", "b"]);
    expect(r[0]!.hit?.snippet).toBe("Set the tempo to 80.");
  });

  it("lists archived threads after the others and leaves auto-run threads out", () => {
    const r = mergeHistory(threads, "tempo", [hit("run", "tempo", "tempo")]);
    expect(r.map((x) => x.thread.id)).toEqual(["d", "b"]);
  });

  it("finds nothing for words nowhere in the project", () => {
    expect(mergeHistory(threads, "zzqx", [])).toEqual([]);
  });

  it("ignores hits for threads it does not know", () => {
    expect(mergeHistory(threads, "gone", [hit("x", "gone thread", "gone")])).toEqual([]);
  });

  it("keeps many results in one stable order", () => {
    const many = Array.from({ length: 60 }, (_, i) => thread(`t${i}`, `Note ${i}`, { updatedAt: ago(i) }));
    const r = mergeHistory(many, "note", []);
    expect(r).toHaveLength(60);
    expect(r[0]!.thread.id).toBe("t0");
    expect(r.at(-1)!.thread.id).toBe("t59");
  });

  it("groups by recency the way the dock reads", () => {
    expect(recencyGroup(ago(30), NOW)).toBe("Today");
    expect(recencyGroup(ago(60 * 24 * 3), NOW)).toBe("This week");
    expect(recencyGroup(new Date("2026-12-02T10:00:00").toISOString(), NOW)).toBe("Earlier this month");
    expect(recencyGroup(new Date("2026-10-02T10:00:00").toISOString(), NOW)).toBe("October");
    expect(recencyGroup(new Date("2025-10-02T10:00:00").toISOString(), NOW)).toBe("October 2025");
  });
});
