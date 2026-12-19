import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ThreadStatusView } from "../src/api.ts";
import { ProjectHistory } from "../src/components/calm/ProjectHistory.tsx";
import { WorkspaceSidebar, type WorkspaceSidebarProps } from "../src/components/WorkspaceSidebar.tsx";
import type { ThreadRecord, WorkspaceWithMeta } from "../src/types.ts";

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

function thread(id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord {
  return { id, title: id, workspaceId: "rhythm", mode: "edit", activeAgent: "claude", worktreePath: null, worktreeBranch: null, createdAt: ago(9000), updatedAt: ago(60), ...extra } as ThreadRecord;
}

const project = (id: string) =>
  ({ id, name: id[0]!.toUpperCase() + id.slice(1), path: `/tmp/${id}`, kind: "repo", pendingGrokCount: 0, gitChangedCount: 0 }) as WorkspaceWithMeta;

const asks = (threadId: string): [string, ThreadStatusView] => [threadId, { threadId, status: "needs-you", reason: "question", since: ago(3) }];

function sidebar(threads: ThreadRecord[], extra: Partial<WorkspaceSidebarProps> = {}) {
  const props: WorkspaceSidebarProps = {
    workspaces: [project("rhythm")],
    threads,
    threadStatuses: new Map(),
    activeWorkspaceId: "rhythm",
    activeThreadId: threads[0]?.id ?? null,
    viewMode: "thread",
    identity: { authenticated: true, user: "u", authMethod: "cli" } as WorkspaceSidebarProps["identity"],
    theme: "dark",
    calm: true,
    onToggleCollapse: () => undefined,
    onGoHome: () => undefined,
    onSelectWorkspace: () => undefined,
    onSelectThread: () => undefined,
    onNewThread: () => undefined,
    onDeleteThread: () => undefined,
    onToggleTheme: () => undefined,
    onOpenCommandPalette: () => undefined,
    onPinThread: () => undefined,
    onArchiveThread: () => undefined,
    ...extra
  };
  return renderToStaticMarkup(createElement(WorkspaceSidebar, props));
}

/** The markup of one row, from its wrapper to the next row. */
const rowOf = (html: string, id: string) => {
  const at = html.lastIndexOf('data-craft="sidebar-row"', html.indexOf(`data-full-title="${id}"`));
  const next = html.indexOf('data-craft="sidebar-row"', at + 1);
  return html.slice(at, next === -1 ? undefined : next);
};

// ADR 0079 decision 5: Pin, Archive and More on hover or focus; Reply stays reachable.
describe("row actions in the calm dock", () => {
  it("offers Pin (or Unpin), Archive and More, in that order", () => {
    const html = sidebar([thread("idle"), thread("kept", { pinnedAt: ago(100) })]);
    const idle = rowOf(html, "idle");
    expect(idle).toContain("data-row-actions");
    const order = ["Pin idle", "Archive idle", "Actions for thread idle"].map((l) => idle.indexOf(`aria-label="${l}"`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(rowOf(html, "kept")).toContain('aria-label="Unpin kept"');
  });

  it("keeps the actions clear of Reply on a waiting row, with mouse and on touch", () => {
    const html = sidebar([thread("asks"), thread("idle")], { threadStatuses: new Map([asks("asks")]), onReply: () => undefined });
    const waiting = rowOf(html, "asks");
    expect(waiting).toContain('data-row-reply="asks"');
    // Reply is about 60 px wide from 4 px in (70 px on touch): the actions start past it.
    expect(waiting).toMatch(/data-row-actions="" class="absolute right-\[66px\] \[@media\(hover:none\)\]:right-\[78px\]/);
    expect(rowOf(html, "idle")).toMatch(/data-row-actions="" class="absolute right-\[4px\]/);
  });

  it("says Find older with the count of left-out and archived threads, in place of Show older", () => {
    const many = Array.from({ length: 10 }, (_, i) => thread(`t${i}`, { updatedAt: ago(10 + i) }));
    const html = sidebar([...many, thread("gone", { archivedAt: ago(5) }), thread("nightly", { archivedAt: ago(5), autoRunId: "r1" } as Partial<ThreadRecord>)]);
    // Eight rows show; two older ones and one archived thread wait in the history. Auto-runs never.
    expect(html).toContain('aria-label="Find older · 3 in Rhythm"');
    expect(html).not.toMatch(/Show \d+ older/);
  });

  it("keeps Find older's words one flex item, so the row's gap never widens the space after ·", () => {
    const many = Array.from({ length: 10 }, (_, i) => thread(`t${i}`, { updatedAt: ago(10 + i) }));
    const html = sidebar(many);
    const button = html.slice(html.indexOf("data-find-older"), html.indexOf("</button>", html.indexOf("data-find-older")));
    // Only elements under the button: a bare text node there would be a flex item of its own.
    expect(button).toMatch(/<span aria-hidden="true" class="status-slot status-slot-mini"><\/span><span data-find-older-label="">Find older · <span class="tabular-nums">2<\/span><\/span>$/);
  });

  it("shows no Find older when every thread is in the dock", () => {
    expect(sidebar([thread("a"), thread("b")])).not.toContain("data-find-older");
  });
});

// ADR 0079 decision 7: one project's history, opened from Find older.
describe("project history before anything is typed", () => {
  const render = (older: ThreadRecord[]) =>
    renderToStaticMarkup(createElement(ProjectHistory, {
      projectId: "rhythm", projectName: "Rhythm", threads: older, older, activeThreadId: "today",
      onSelect: () => undefined, onClose: () => undefined
    }));

  it("lists the left-out threads by recency, archived last, as plain buttons in labelled groups", () => {
    const html = render([thread("today", { updatedAt: ago(5) }), thread("gone", { archivedAt: ago(5), updatedAt: ago(20) })]);
    expect(html).toContain("Rhythm · History");
    expect(html).toContain('aria-label="Search Rhythm: titles and messages, archived threads too"');
    expect(html.indexOf('data-history-result="today"')).toBeLessThan(html.indexOf('data-history-result="gone"'));
    expect(html).toMatch(/role="group" aria-labelledby="rhythm-history-0"><p id="rhythm-history-0"[^>]*>Today</);
    expect(html).toMatch(/<p id="rhythm-history-1"[^>]*>Archived</);
    expect(html).toMatch(/data-history-result="today" aria-current="page"/);
    // A result is a button, not a list item that hides its role.
    expect(html).not.toContain('role="listitem"');
    expect(html).not.toContain('role="list"');
  });

  it("says so when every thread is already in the dock", () => {
    expect(render([])).toContain("Every thread of Rhythm is already in the dock.");
  });
});
