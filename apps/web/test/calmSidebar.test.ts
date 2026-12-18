import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ThreadStatusView } from "../src/api.ts";
import { WorkspaceSidebar, type WorkspaceSidebarProps } from "../src/components/WorkspaceSidebar.tsx";
import type { RunSnapshot, ThreadRecord, WorkspaceWithMeta } from "../src/types.ts";
import { calmProjects, calmProjectStates, calmRowMeta, listedCalmProjects, visibleCalmRows } from "../src/utils/calmSidebar.ts";
import { MINI_SOOT, miniSootPaths } from "../src/utils/miniSoot.ts";
import { classifySidebarRow, type SidebarSignals } from "../src/utils/sidebarGroups.ts";

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function thread(id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id,
    title: id,
    workspaceId: "rhythm",
    mode: "edit",
    activeAgent: "claude",
    worktreePath: null,
    worktreeBranch: null,
    createdAt: ago(600),
    updatedAt: ago(60),
    ...extra
  } as ThreadRecord;
}

function project(id: string, extra: Partial<WorkspaceWithMeta> = {}): WorkspaceWithMeta {
  return { id, name: id[0]!.toUpperCase() + id.slice(1), path: `/tmp/${id}`, kind: "repo", pendingGrokCount: 0, gitChangedCount: 0, ...extra } as WorkspaceWithMeta;
}

const status = (threadId: string, value: ThreadStatusView["status"], min: number, reason: string | null = null): [string, ThreadStatusView] => [
  threadId,
  { threadId, status: value, reason, since: ago(min) }
];

function signals(statuses: Array<[string, ThreadStatusView]> = [], running: RunSnapshot[] = []): SidebarSignals {
  return { running: new Map(running.map((r) => [r.threadId!, r])), statuses: new Map(statuses), now: NOW };
}

const THREADS = [
  thread("old-idle", { updatedAt: ago(300) }),
  thread("new-idle", { updatedAt: ago(5) }),
  thread("pinned", { pinnedAt: ago(100), updatedAt: ago(500) }),
  thread("asks", { updatedAt: ago(200) }),
  thread("failed", { updatedAt: ago(400) }),
  thread("finished", { updatedAt: ago(30) }),
  thread("studio-note", { workspaceId: "studio" }),
  thread("archived", { archivedAt: ago(10) }),
  thread("auto", { autoRunId: "run-1" })
];
const STATUSES = [
  status("asks", "needs-you", 3, "question"),
  status("failed", "error", 14, "The model rate-limited the run"),
  status("finished", "done-unreviewed", 6)
];

describe("calm sidebar rules (ADR 0066 slice 11)", () => {
  it("shows every thread once, under its project", () => {
    const projects = calmProjects([project("rhythm"), project("studio")], [...THREADS, thread("asks", { title: "sent twice" })], signals(STATUSES));
    const ids = projects.flatMap((p) => p.rows.map((r) => r.thread.id));
    expect(ids).toEqual(["pinned", "asks", "failed", "finished", "new-idle", "old-idle", "studio-note"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(projects.map((p) => p.state)).toEqual(["needs-you", "idle"]);
  });

  it("keeps a pinned thread in its project even when it needs attention", () => {
    const [rhythm] = calmProjects([project("rhythm")], THREADS, signals([...STATUSES, status("pinned", "error", 1, "The run failed")]));
    expect(rhythm!.rows.filter((r) => r.thread.id === "pinned")).toHaveLength(1);
    expect(rhythm!.rows[0]!.thread.id).toBe("pinned");
    expect(rhythm!.rows[0]!.state).toBe("error");
  });

  it("puts Scratch last and leaves a project with no threads empty", () => {
    const projects = calmProjects([project("scratch", { kind: "scratch" }), project("rhythm")], [], signals());
    expect(projects.map((p) => p.workspace.id)).toEqual(["rhythm", "scratch"]);
    expect(projects.every((p) => p.rows.length === 0 && p.state === "idle")).toBe(true);
  });

  it("lists Global Brain and Scratch only while they hold a thread or are open", () => {
    const all = [project("global", { kind: "brain" }), project("rhythm"), project("empty"), project("scratch", { kind: "scratch" })];
    const ids = (threads: ThreadRecord[], open: string | null) => listedCalmProjects(calmProjects(all, threads, signals()), open).map((p) => p.workspace.id);
    expect(ids([], null)).toEqual(["rhythm", "empty"]);
    expect(ids([thread("a", { workspaceId: "scratch" })], null)).toEqual(["rhythm", "empty", "scratch"]);
    expect(ids([], "global")).toEqual(["global", "rhythm", "empty"]);
  });

  it("tells a closed project that a thread failed, even beside one that needs you", () => {
    const threads = [thread("asks"), thread("broke"), thread("fine", { workspaceId: "studio" })];
    const [rhythm, studio] = calmProjects([project("rhythm"), project("studio")], threads, signals([status("asks", "needs-you", 5), status("broke", "error", 9)]));
    expect([rhythm!.state, rhythm!.failed]).toEqual(["needs-you", true]);
    expect([studio!.state, studio!.failed]).toEqual(["idle", false]);
  });

  it("never folds a pinned, open or active row behind Show older", () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => thread(`idle-${i}`, { updatedAt: ago(i + 1) })),
      thread("late-failure", { updatedAt: ago(900) }),
      thread("late-open", { updatedAt: ago(901) }),
      thread("late-idle", { updatedAt: ago(902) })
    ].map((t) => classifySidebarRow(t, signals([status("late-failure", "error", 900, "The run failed")])));
    const { visible, hidden } = visibleCalmRows(rows, 8, "late-open");
    expect(visible.map((r) => r.thread.id)).toEqual([...Array.from({ length: 8 }, (_, i) => `idle-${i}`), "late-failure", "late-open"]);
    expect(hidden).toBe(3);
    expect(visibleCalmRows(rows.slice(0, 5), 8, null).hidden).toBe(0);
  });

  it("shows only an age, or a clock while working, whatever the state", () => {
    const run = { id: "r", threadId: "busy", workspaceId: "rhythm", agent: "claude", status: "running", startedAt: ago(2), lastSeq: 1 } as RunSnapshot;
    const s = signals(STATUSES, [run]);
    const meta = (id: string) => calmRowMeta(classifySidebarRow(thread(id), s), NOW);
    expect(["asks", "failed", "finished", "busy", "resting"].map(meta)).toEqual(["3m", "14m", "6m", "2m 0s", "1h"]);
  });

  it("keeps a failure's pose on a folded project beside a more urgent one", () => {
    expect(calmProjectStates("needs-you", true)).toEqual(["needs-you", "error"]);
    expect(calmProjectStates("error", true)).toEqual(["error"]);
    expect(calmProjectStates("working", false)).toEqual(["working"]);
    expect(calmProjectStates("idle", false)).toEqual([]);
  });
});

describe("mini Soot (ADR 0066 decision 3)", () => {
  it("draws each pose on the 16 grid, with amber eyes for Needs you alone", () => {
    for (const [state, pose] of Object.entries(MINI_SOOT)) {
      expect(pose.grid, state).toHaveLength(16);
      expect(pose.grid.every((row) => row.length === 16), state).toBe(true);
      expect(pose.grid.join("")).toContain("E");
      expect(pose.eye === "amber", state).toBe(state === "needs-you");
    }
    expect(MINI_SOOT.error.eye).toBe("dim");
  });

  it("paints whole pixels only", () => {
    const paths = miniSootPaths("needs-you");
    expect(paths.some((p) => p.fill === "#fdbe45")).toBe(true);
    expect(miniSootPaths("needs-you", true)).toEqual(paths.map((p) => p.fill === "#fdbe45" ? { ...p, fill: "#ffae85" } : p));
    for (const state of ["working", "done-unreviewed", "error"] as const) expect(miniSootPaths(state, true)).toEqual(miniSootPaths(state));
    expect(paths.length).toBeGreaterThan(2);
    for (const { d } of paths) expect(d).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/);
    // The poses differ, so a state is never a recolour of another.
    const drawn = Object.keys(MINI_SOOT).map((state) => JSON.stringify(miniSootPaths(state as keyof typeof MINI_SOOT)));
    expect(new Set(drawn).size).toBe(drawn.length);
  });
});

describe("the sidebar with Calm UI on", () => {
  const props = (calm: boolean, extra: Partial<WorkspaceSidebarProps> = {}): WorkspaceSidebarProps => ({
    workspaces: [project("rhythm"), project("studio")],
    threads: THREADS,
    threadStatuses: new Map(STATUSES),
    activeWorkspaceId: "rhythm",
    activeThreadId: "new-idle",
    viewMode: "thread",
    identity: { authenticated: true, user: "luka", authMethod: "cli" } as WorkspaceSidebarProps["identity"],
    theme: "dark",
    calm,
    onToggleCollapse: () => undefined,
    onGoHome: () => undefined,
    onSelectWorkspace: () => undefined,
    onSelectThread: () => undefined,
    onNewThread: () => undefined,
    onDeleteThread: () => undefined,
    onToggleTheme: () => undefined,
    onOpenCommandPalette: () => undefined,
    ...extra
  });
  const html = (calm: boolean, extra?: Partial<WorkspaceSidebarProps>) => renderToStaticMarkup(createElement(WorkspaceSidebar, props(calm, extra)));
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it("keeps New thread, Inbox and Collapse and drops the search box, Home and the theme button", () => {
    const calm = html(true);
    expect(calm).toContain("New thread");
    expect(calm).toContain("Inbox");
    expect(calm).toContain('aria-label="Collapse sidebar (⌘B)"');
    expect(calm).not.toContain("Search or jump to");
    expect(calm).not.toContain("theme");
    expect(calm).not.toContain(">Home<");
    // No lists of their own for Needs you, Running or Pinned.
    expect(calm).not.toMatch(/<h[23][^>]*>(Pinned|Needs you|Running)/);
  });

  it("renders one row per thread, where the old layout repeats waiting threads", () => {
    const calm = html(true);
    const legacy = html(false);
    for (const id of ["pinned", "asks", "failed", "finished", "new-idle", "old-idle"]) {
      expect(count(calm, `data-full-title="${id}"`), id).toBe(1);
    }
    expect(count(legacy, 'title="asks\n')).toBe(2);
  });

  it("carries the state as a pose and in the accessible name, and marks the pinned row", () => {
    const calm = html(true);
    expect(calm).toMatch(/data-mini-soot="error"/);
    for (const word of ["Needs you", "Failed", "Done"]) {
      expect(count(calm, `<span class="sr-only">${word}: </span>`), word).toBe(1);
      expect(calm, word).not.toMatch(new RegExp(`data-row-meta="[^"]*"[^>]*>[^<]*${word}`));
    }
    expect(calm).not.toContain("font-semibold");
    expect(calm).toContain("The model rate-limited the run");
    expect(calm).toContain("Pinned");
    expect(calm).not.toContain("status-spinner");
    // An idle row has an empty slot: no pose at rest.
    expect(count(calm, "data-mini-soot=")).toBe(3);
  });

  it("never opens another project because a thread in it needs attention (ADR 0079 decision 6)", () => {
    const elsewhere = html(true, { activeWorkspaceId: "studio", activeThreadId: "studio-note", threadStatuses: new Map([status("failed", "error", 14, "The run failed"), status("asks", "needs-you", 3)]) });
    expect(elsewhere).toContain('aria-label="Open Rhythm, Needs you, Failed"');
    expect(elsewhere).not.toMatch(/data-row-meta="error"/);
    expect(elsewhere).toContain('aria-label="Close Studio"');
  });

  it("keeps + at the right of every project, open or folded, with a separate menu (ADR 0079 decision 2)", () => {
    const calm = html(true, { activeWorkspaceId: "studio", activeThreadId: "studio-note" });
    for (const name of ["Rhythm", "Studio"]) {
      expect(count(calm, `aria-label="New thread in ${name}"`), name).toBe(1);
      expect(count(calm, `aria-label="Actions for project ${name}"`), name).toBe(1);
    }
    // The + comes after the menu in each project row, so it is the row's last control.
    const row = calm.slice(calm.indexOf('data-project-row="rhythm"'), calm.indexOf('data-project-row="studio"'));
    expect(row.indexOf("Actions for project Rhythm")).toBeLessThan(row.indexOf("New thread in Rhythm"));
  });

  it("puts Reply where the age was on a waiting question, and on a folded project before + (ADR 0079 decision 3)", () => {
    const onReply = () => undefined;
    const waits = (statuses: Array<[string, ThreadStatusView]>, extra?: Partial<WorkspaceSidebarProps>) =>
      html(true, { activeWorkspaceId: "studio", activeThreadId: "studio-note", threadStatuses: new Map(statuses), onReply, ...extra });
    // Folded with one question: Reply goes straight to it, just before +.
    const one = waits([status("asks", "needs-you", 3, "question")]);
    expect(count(one, 'data-project-reply="rhythm"')).toBe(1);
    expect(one).toContain('aria-label="Reply to asks in Rhythm"');
    const row = one.slice(one.indexOf('data-project-row="rhythm"'), one.indexOf('data-project-row="studio"'));
    expect(row.indexOf("data-project-reply")).toBeLessThan(row.indexOf("New thread in Rhythm"));
    // Two: a count and a chooser, never a silent pick.
    const two = waits([status("asks", "needs-you", 3, "question"), status("old-idle", "needs-you", 9, "question")]);
    expect(two).toContain('data-reply-count="2"');
    expect(two).toContain('aria-label="Reply: 2 questions waiting in Rhythm"');
    // A plan to approve is not a question: no Reply. Nor without a handler.
    expect(waits([status("asks", "needs-you", 3, "plan")])).not.toContain("data-project-reply");
    expect(waits([status("asks", "needs-you", 3, "question")], { onReply: undefined })).not.toContain("data-project-reply");
    // Open project: Reply sits on the row itself, in place of its age.
    const open = waits([status("asks", "needs-you", 3, "question")], { activeWorkspaceId: "rhythm", activeThreadId: "new-idle" });
    expect(open).not.toContain("data-project-reply");
    expect(open).toContain('data-row-reply="asks"');
    expect(open).toContain('aria-label="Reply to asks"');
  });

  it("marks a new draft's project with a New thread in row, even when the project is folded", () => {
    const storage = { getItem: (key: string) => (key === "luka_hub_sidebar_open_projects" ? "[]" : null), setItem: () => undefined };
    vi.stubGlobal("window", { localStorage: storage });
    vi.stubGlobal("localStorage", storage);
    const drafting = html(true, { activeThreadId: null, newDraftIn: "studio", activeWorkspaceId: "studio" });
    vi.unstubAllGlobals();
    expect(count(drafting, 'data-draft-row="studio"')).toBe(1);
    expect(drafting).toContain("New thread in Studio</span>");
    expect(drafting).toContain('aria-label="Open Studio"');
    expect(html(true)).not.toContain("data-draft-row");
  });

  it("shows a compact name and keeps the full title as the row's accessible name", () => {
    const calm = html(true, { threads: [...THREADS, thread("long", { title: "Can you plan the Rhythm practice log export?", titleSource: "prompt", updatedAt: ago(5) })] });
    expect(calm).toContain('<span class="sr-only">Can you plan the Rhythm practice log export?</span>');
    expect(calm).toMatch(/aria-hidden="true" data-row-label=""[^>]*>Plan the practice log export</);
    expect(calm).not.toMatch(/ title="Can you plan/);
  });

  it("names a folded project's states and shows no words for them", () => {
    const storage = { getItem: (key: string) => (key === "luka_hub_sidebar_open_projects" ? "[]" : null), setItem: () => undefined };
    vi.stubGlobal("window", { localStorage: storage });
    vi.stubGlobal("localStorage", storage);
    const folded = html(true);
    vi.unstubAllGlobals();
    expect(folded).toContain('aria-label="Open Rhythm, Needs you, Failed"');
    expect(folded).toContain('aria-label="Open Studio"');
    expect(folded).not.toMatch(/>[^<]*(Needs you|Failed)[^<]*</);
    expect(count(folded, "data-mini-soot=")).toBe(2);
  });

  it("warns only when the sign-in is lost", () => {
    expect(html(true)).not.toContain("Not signed in");
    expect(html(true, { identity: { authenticated: false } as WorkspaceSidebarProps["identity"] })).toContain("Not signed in");
  });

  it("leaves the old sidebar as it was with Calm UI off", () => {
    const legacy = html(false);
    expect(legacy).toContain("Search or jump to");
    expect(legacy).toContain("status-dot-needs");
    expect(legacy).not.toContain("data-mini-soot");
    expect(legacy).not.toContain("data-calm-sidebar");
  });
});
