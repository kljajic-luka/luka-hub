import { describe, expect, it } from "vitest";
import { searchThreads } from "../src/utils/threadSearch.ts";

describe("searchThreads", () => {
  const workspaces = new Map([["hub", "Luka Hub"], ["ritam", "Mali Ritam"]]);
  const threads = [
    { id: "1", title: "Šetnja i uspavljivanje", workspaceId: "ritam", worktreeBranch: "feat/naps", updatedAt: "2026-12-01" },
    { id: "2", title: "Šetnja", workspaceId: "hub", worktreeBranch: null, updatedAt: "2026-12-02" },
    { id: "3", title: "Audio za šetnju", workspaceId: "hub", worktreeBranch: "fix/walk", updatedAt: "2026-12-03" },
    { id: "4", title: "Šetnja", workspaceId: "ritam", worktreeBranch: null, updatedAt: "2026-12-04" }
  ];

  it("prefers exact titles, then prefixes, and uses recency for ties", () => {
    expect(searchThreads(threads, workspaces, "  setnja  ").map((item) => item.id)).toEqual(["4", "2", "1"]);
  });

  it("matches terms across the title, workspace and branch", () => {
    expect(searchThreads(threads, workspaces, "mali setnja naps").map((item) => item.id)).toEqual(["1"]);
    expect(searchThreads(threads, workspaces, "hub fix/walk").map((item) => item.id)).toEqual(["3"]);
    expect(searchThreads(threads, workspaces, "  ")).toEqual([]);
  });
});
