import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ThreadStatusView } from "../src/api.ts";
import { WorkspaceSidebar, type WorkspaceSidebarProps } from "../src/components/WorkspaceSidebar.tsx";
import type { ThreadRecord, WorkspaceWithMeta } from "../src/types.ts";
import {
  clampSidebarWidth,
  readSidebarWidth,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  writeSidebarWidth
} from "../src/utils/sidebarRail.ts";

function memoryStorage(seed?: string) {
  const map = new Map<string, string>(seed === undefined ? [] : [["luka_hub_sidebar_width", seed]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
}

// ADR 0079 decision 8: a 350 px dock that resizes between 270 and 460 px, remembered.
describe("dock width", () => {
  it("starts at 350 and stays between 270 and 460", () => {
    expect([SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MAX]).toEqual([270, 350, 460]);
    expect(clampSidebarWidth(100)).toBe(270);
    expect(clampSidebarWidth(270)).toBe(270);
    expect(clampSidebarWidth(333.6)).toBe(334);
    expect(clampSidebarWidth(460)).toBe(460);
    expect(clampSidebarWidth(900)).toBe(460);
    expect(clampSidebarWidth(Number.NaN)).toBe(350);
  });

  it("reads a saved width, an old narrow one at the new floor, and junk as the default", () => {
    expect(readSidebarWidth(memoryStorage())).toBe(350);
    expect(readSidebarWidth(memoryStorage("400"))).toBe(400);
    // The old range was 220 to 360 with 264 to start: an old saved width lands inside the new one.
    expect(readSidebarWidth(memoryStorage("264"))).toBe(270);
    expect(readSidebarWidth(memoryStorage("9999"))).toBe(460);
    for (const junk of ["", "wide", "NaN", "Infinity"]) expect(readSidebarWidth(memoryStorage(junk)), junk).toBe(350);
    expect(readSidebarWidth(null)).toBe(350);
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => undefined };
    expect(readSidebarWidth(broken)).toBe(350);
  });

  it("saves the width clamped", () => {
    const store = memoryStorage();
    writeSidebarWidth(500, store);
    expect(store.getItem("luka_hub_sidebar_width")).toBe("460");
    writeSidebarWidth(301.4, store);
    expect(readSidebarWidth(store)).toBe(301);
  });
});

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function thread(id: string, title: string, workspaceId = "rhythm"): ThreadRecord {
  return { id, title, workspaceId, mode: "edit", activeAgent: "claude", worktreePath: null, worktreeBranch: null, createdAt: ago(600), updatedAt: ago(60) } as ThreadRecord;
}

const project = (id: string) =>
  ({ id, name: id[0]!.toUpperCase() + id.slice(1), path: `/tmp/${id}`, kind: "repo", pendingGrokCount: 0, gitChangedCount: 0 }) as WorkspaceWithMeta;

const asks = (threadId: string, min: number): [string, ThreadStatusView] => [threadId, { threadId, status: "needs-you", reason: "question", since: ago(min) }];

// ADR 0079 decision 8: collapsed, the strip keeps New and Reply.
describe("the collapsed strip", () => {
  const strip = (statuses: Array<[string, ThreadStatusView]>, extra: Partial<WorkspaceSidebarProps> = {}) =>
    renderToStaticMarkup(createElement(WorkspaceSidebar, {
      workspaces: [project("rhythm"), project("studio")],
      threads: [thread("streaks", "Practice streaks"), thread("click", "Click sound"), thread("notes", "Session notes", "studio")],
      threadStatuses: new Map(statuses),
      activeWorkspaceId: "studio",
      activeThreadId: "notes",
      viewMode: "thread",
      identity: { authenticated: true, user: "u", authMethod: "cli" } as WorkspaceSidebarProps["identity"],
      theme: "dark",
      calm: true,
      collapsed: true,
      onToggleCollapse: () => undefined,
      onGoHome: () => undefined,
      onSelectWorkspace: () => undefined,
      onSelectThread: () => undefined,
      onNewThread: () => undefined,
      onDeleteThread: () => undefined,
      onToggleTheme: () => undefined,
      onOpenCommandPalette: () => undefined,
      onReply: () => undefined,
      ...extra
    }));

  it("is 48 px wide and keeps New", () => {
    const html = strip([]);
    expect(html).toContain("w-[48px]");
    expect(html).toContain('aria-label="New thread"');
    expect(html).not.toContain("data-rail-reply");
  });

  it("shows the arrow alone for one waiting question, named with its project", () => {
    const html = strip([asks("streaks", 3)]);
    expect(html.split("data-rail-reply").length - 1).toBe(1);
    expect(html).toContain('aria-label="Reply to Practice streaks in Rhythm"');
    expect(html).not.toContain("data-reply-count");
  });

  it("shows the count for two, never a silent pick", () => {
    const html = strip([asks("streaks", 3), asks("notes", 9)]);
    expect(html).toContain('data-reply-count="2"');
    expect(html).toContain('aria-label="Reply: 2 questions waiting"');
    expect(html).toMatch(/data-reply-count="2"[^>]*>(<[^>]+>)*2</);
    expect(html).not.toContain("Reply to Practice streaks");
  });

  it("keeps no Reply without a handler", () => {
    expect(strip([asks("streaks", 3)], { onReply: undefined })).not.toContain("data-rail-reply");
  });
});
