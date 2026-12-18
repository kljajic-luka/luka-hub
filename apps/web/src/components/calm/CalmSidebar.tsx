import { ArrowUpRight, ChevronRight, Inbox, ListFilter, MoreHorizontal, PanelLeft, Plus, SquarePen, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { PROJECT_COLORS, type PendingReviewSummary, type ProjectColor, type RunSnapshot } from "../../types.ts";
import { showNativeMenu, showNativeMenuFrom, type MenuEntry } from "../../commands/nativeMenus.ts";
import { calmProjectStates, calmProjects, CALM_STATE_WORD, listedCalmProjects, visibleCalmRows } from "../../utils/calmSidebar.ts";
import { THREAD_CUE } from "../../utils/firstRun.ts";
import { readOpenProjects, writeOpenProjects } from "../../utils/sidebarFold.ts";
import { classifySidebarRow, formatShortAge, type SidebarGroup, type SidebarRow, type SidebarSignals } from "../../utils/sidebarGroups.ts";
import { filterThreads } from "../../utils/sidebarSections.ts";
import { SidebarThreadList, StateGlyph } from "../SidebarThreadList.tsx";
import type { WorkspaceSidebarProps } from "../WorkspaceSidebar.tsx";
import { Menu, MenuItem, MenuSeparator } from "./Menu.tsx";
import { useRevealProject } from "../../hooks/useRevealProject.ts";
import { ProjectHistory } from "./ProjectHistory.tsx";

/** Reply on a folded project's row, just before its + (ADR 0079 decision 3). */
const REPLY_CHIP =
  "mr-[4px] flex h-[24px] shrink-0 items-center gap-[3px] rounded-md bg-[color-mix(in_oklab,var(--color-attention)_14%,var(--color-surface-canvas))] pl-[8px] pr-[6px] text-caption font-semibold text-attention hover:shadow-[inset_0_0_0_1px_var(--color-attention)] [@media(hover:none)]:h-11 [@media(hover:none)]:px-3";

/** Newest threads under an open project before "Show N older…". Urgent rows never fold. */
const PROJECT_ROW_LIMIT = 8;

// The mock's values in px (calm-and-fun-02.html, `.mac aside`): a rem is 13 px here, so a
// spacing step such as `gap-2` would come out at 81% of the mock.
const ROW =
  "relative my-px flex h-[var(--tap-min)] w-full items-center gap-[10px] rounded-sm px-[9px] text-left text-ui dock-type transition-colors lg:h-[var(--row-h)]";

const colourName = (color: ProjectColor) => color[0]!.toUpperCase() + color.slice(1);
const DOT: Record<ProjectColor, string> = {
  iris: "bg-project-iris",
  blue: "bg-project-blue",
  teal: "bg-project-teal",
  green: "bg-project-green",
  rose: "bg-project-rose",
  slate: "bg-project-slate"
};

function projectNotes(ws: WorkspaceSidebarProps["workspaces"][number], reviewCount: number): string[] {
  const notes: string[] = [];
  if (ws.gitChangedCount > 0) notes.push(`${ws.gitChangedCount} uncommitted ${ws.gitChangedCount === 1 ? "change" : "changes"}`);
  const branches = ws.unmergedWorktreeCount ?? 0;
  if (branches > 0) notes.push(`${branches} ${branches === 1 ? "branch" : "branches"} ready to merge`);
  if (reviewCount > 0) notes.push(`${reviewCount} ${reviewCount === 1 ? "proposal" : "proposals"} to review`);
  if (ws.pendingGrokCount > 0) notes.push(`${ws.pendingGrokCount} Grok ${ws.pendingGrokCount === 1 ? "reply" : "replies"} pending`);
  return notes;
}

/**
 * The calm sidebar (ADR 0066 decisions 1, 3, 7 and 8; Board 1 Sidebar B, Board 2 Mac).
 *
 * At rest: Collapse, New thread, Inbox, then one row per project and one per thread. Search is
 * ⌘K and the menus; the theme follows the menus too. Every thread shows once, under its
 * project, with its age and a still mini Soot when something is going on. A project
 * command never needs a mouse: ⋯ takes the focus by Tab, and ← → fold and open a project.
 */
export function CalmSidebar({
  workspaces,
  threads,
  activeRuns = [],
  threadStatuses,
  pendingReviewItems,
  threadQuestions,
  worktreesByThread,
  activeWorkspaceId,
  activeThreadId,
  viewMode,
  identity,
  onToggleCollapse,
  onGoHome, onProjectTools,
  onSelectThread,
  onNewThread,
  onDeleteThread,
  onRenameThread,
  onSetProjectColor,
  onPinThread,
  onArchiveThread,
  onMoveThread,
  onTrySample,
  revealProject,
  draftDestination,
  newDraftIn,
  onFocusDraft,
  onReply
}: WorkspaceSidebarProps) {
  const root = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [replyMenuFor, setReplyMenuFor] = useState<string | null>(null);
  // ADR 0079 decision 7: one project's history in the dock; the list under it keeps its folds and scroll.
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  // The list hides while the history is open; its scroll is put back on the way out.
  const scroller = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  // ADR 0079 decision 1: the paused-on row's full title, state and detail, at the dock's edge.
  const [peek, setPeek] = useState<{ row: SidebarRow; atTop: boolean; projectName?: string } | null>(null);
  const showPeek = (projectName?: string) => (row: SidebarRow | null, anchor: HTMLElement | null) => {
    if (!row || !anchor || !root.current) {
      setPeek(null);
      return;
    }
    const box = root.current.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    setPeek({ row, atTop: at.top + at.height / 2 > box.top + box.height / 2, ...(projectName ? { projectName } : {}) });
  };

  const signals = useMemo<SidebarSignals>(() => {
    const running = new Map<string, RunSnapshot>();
    for (const run of activeRuns) if (run.status === "running" && run.threadId) running.set(run.threadId, run);
    const reviews = new Map<string, PendingReviewSummary[]>();
    for (const item of pendingReviewItems ?? []) {
      if (!item.threadId) continue;
      reviews.set(item.threadId, [...(reviews.get(item.threadId) ?? []), item]);
    }
    return {
      running,
      ...(threadStatuses ? { statuses: threadStatuses } : {}),
      questions: threadQuestions,
      reviews,
      worktrees: new Map(Object.entries(worktreesByThread ?? {}))
    };
  }, [activeRuns, pendingReviewItems, threadStatuses, threadQuestions, worktreesByThread]);

  const projects = useMemo(() => calmProjects(workspaces, threads, signals), [workspaces, threads, signals]);
  const moveTargets = useMemo(() => projects.map((p) => ({ id: p.workspace.id, name: p.workspace.name })), [projects]);
  const listed = useMemo(
    () => listedCalmProjects(projects, viewMode === "thread" ? activeWorkspaceId : null),
    [projects, viewMode, activeWorkspaceId]
  );
  const reviewCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of pendingReviewItems ?? []) counts.set(item.workspaceId, (counts.get(item.workspaceId) ?? 0) + 1);
    return counts;
  }, [pendingReviewItems]);

  // The filter finds archived threads too (ADR 0048 B4). It replaces the tree, so a hit shows once.
  const filterGroup = useMemo<SidebarGroup | null>(() => {
    if (!filter.trim()) return null;
    return { id: "filter", label: "Matching threads", rows: filterThreads(threads, filter).map((t) => classifySidebarRow(t, signals)) };
  }, [threads, filter, signals]);

  // Open projects: Luka's choice once he opens or closes one; until then only the project in view.
  // Each project keeps its own state (ADR 0079 decision 6): a question or a run elsewhere never
  // opens a project, its folded row says so instead.
  const [chosenOpen, setChosenOpen] = useState<Set<string> | null>(() => readOpenProjects());
  const autoOpen = useMemo(() => {
    const out = new Set<string>();
    if (viewMode === "thread" && activeWorkspaceId) out.add(activeWorkspaceId);
    return out;
  }, [viewMode, activeWorkspaceId]);
  const openProjects = chosenOpen ?? autoOpen;
  // The project just opened by hand: only its rows fold in, never every list on load or on the
  // way back from a project's history (a hidden list replays its animation when shown again).
  const [foldingIn, setFoldingIn] = useState<string | null>(null);
  const toggleProject = (id: string, open?: boolean) => {
    const next = new Set(openProjects);
    if (open ?? !next.has(id)) {
      if (!next.has(id)) setFoldingIn(id);
      next.add(id);
    } else next.delete(id);
    writeOpenProjects(next);
    setChosenOpen(next);
  };
  useRevealProject(revealProject, autoOpen, setChosenOpen, (id) => root.current?.querySelector(`[data-calm-project="${CSS.escape(id)}"]`));

  // Moving to another project's thread opens that project, so the selected row is visible, and
  // every project open before stays open: a new draft, Home or another thread never folds one.
  const lastAutoOpen = useRef(autoOpen);
  useEffect(() => {
    const before = lastAutoOpen.current;
    lastAutoOpen.current = autoOpen;
    setChosenOpen((prev) => {
      if (prev === null) return [...before].some((id) => !autoOpen.has(id)) ? new Set([...before, ...autoOpen]) : null;
      if (viewMode !== "thread" || !activeThreadId || !activeWorkspaceId || prev.has(activeWorkspaceId)) return prev;
      return new Set([...prev, activeWorkspaceId]);
    });
  }, [autoOpen, activeThreadId]);

  // A preview belongs to a row in place: once the rows move or its row goes, it goes too.
  useEffect(() => {
    setPeek(null);
  }, [openProjects, activeThreadId, newDraftIn, viewMode]);

  const newThreadIn =
    viewMode === "hub" ? (workspaces.find((w) => w.kind === "repo")?.id ?? activeWorkspaceId) : activeWorkspaceId;
  const closeFilter = () => {
    setFilter("");
    setFilterOpen(false);
  };

  // ↑ ↓ Home End walk the rows; → opens a project, ← closes it or goes from a thread to its project.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-nav-row]");
    if (!from || !root.current || (e.target as HTMLElement).closest("input, textarea")) return;
    const rows = [...root.current.querySelectorAll<HTMLElement>("[data-nav-row]")].filter((el) => el.getClientRects().length > 0);
    const at = rows.indexOf(from);
    const projectId = from.dataset.projectToggle;
    let to: HTMLElement | undefined;
    if (e.key === "ArrowDown") to = rows[at + 1];
    else if (e.key === "ArrowUp") to = rows[at - 1];
    else if (e.key === "Home") to = rows[0];
    else if (e.key === "End") to = rows[rows.length - 1];
    else if (e.key === "ArrowRight" && projectId) {
      if (openProjects.has(projectId)) to = rows[at + 1];
      else toggleProject(projectId, true);
    } else if (e.key === "ArrowLeft") {
      if (projectId) {
        if (openProjects.has(projectId)) toggleProject(projectId, false);
      } else {
        to = from.closest("[data-calm-project]")?.querySelector<HTMLElement>("[data-project-toggle]") ?? undefined;
      }
    } else return;
    e.preventDefault();
    to?.focus();
  };

  const rowActions = { onPinThread, onArchiveThread, onMoveThread, moveTargets };
  /** The threads a project's dock list leaves out: older idle ones, and its archived ones. */
  const olderOf = (wsId: string, rows: SidebarRow[]) => {
    const { visible } = visibleCalmRows(rows, PROJECT_ROW_LIMIT, viewMode === "thread" ? activeThreadId : null);
    const shown = new Set(visible.map((r) => r.thread.id));
    const archived = threads.filter((t) => t.workspaceId === wsId && t.archivedAt && !t.autoRunId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return [...rows.filter((r) => !shown.has(r.thread.id)).map((r) => r.thread), ...archived];
  };
  /** Back to the list at its old scroll; Esc also puts the focus back on Find older. */
  const leaveHistory = (focusBack: boolean) => {
    const id = historyFor;
    setHistoryFor(null);
    requestAnimationFrame(() => {
      if (scroller.current) scroller.current.scrollTop = listScroll.current;
      if (focusBack) root.current?.querySelector<HTMLElement>(`[data-calm-project="${CSS.escape(id ?? "")}"] [data-find-older]`)?.focus({ preventScroll: true });
    });
  };
  // A project that leaves while its history is open (deleted, moved away) gives the list back.
  const historyProject = historyFor ? projects.find((p) => p.workspace.id === historyFor) : undefined;
  const threadList = (group: SidebarGroup, limit?: number, projectName?: string, findOlder?: { count: number; open: (trigger: HTMLElement) => void }) => (
    <SidebarThreadList
      findOlder={findOlder}
      calm
      groups={[group]}
      headerless
      limit={limit}
      projectName={projectName}
      onPeek={showPeek(projectName)}
      activeThreadId={activeThreadId}
      isThreadView={viewMode === "thread"}
      onSelectThread={onSelectThread}
      onDeleteThread={onDeleteThread}
      onRenameThread={onRenameThread}
      onReply={onReply}
      {...rowActions}
    />
  );

  return (
    <div ref={root} data-craft="sidebar" data-calm-sidebar="" onKeyDown={onKeyDown} className="relative flex h-full flex-col bg-surface-sidebar">
      <div className="sidebar-top px-[10px]">
        {/* In the Mac app the window's own button does this, beside the traffic lights. */}
        {onToggleCollapse && (
          <div className="mac-native-toggle flex h-[var(--titlebar-h)] items-center justify-end pr-[6px]">
            <button type="button" onClick={onToggleCollapse} aria-label="Collapse sidebar (⌘B)" title="Collapse sidebar (⌘B)" className="btn-icon btn-icon-sm !text-fg-2 hover:!text-fg">
              <PanelLeft size={17} strokeWidth={1.8} />
            </button>
          </div>
        )}
        <nav aria-label="Start" className="flex flex-col pt-[7px]">
          <button
            type="button"
            data-craft="sidebar-row"
            data-nav-row=""
            onClick={() => onNewThread(newThreadIn)}
            aria-keyshortcuts="Meta+N"
            className={`${ROW} font-[450] text-fg hover:bg-surface-hover`}
          >
            <SquarePen aria-hidden size={17} strokeWidth={1.8} className="shrink-0" />
            New thread
          </button>

          <button
            type="button"
            data-craft="sidebar-row"
            data-nav-row=""
            aria-keyshortcuts="Meta+1"
            onClick={onGoHome}
            aria-current={viewMode === "hub" ? "page" : undefined}
            className={`${ROW} ${viewMode === "hub" ? "bg-surface-selected font-medium text-fg" : "font-[450] text-fg-2 hover:bg-surface-hover hover:text-fg"}`}
          >
            <Inbox aria-hidden size={17} strokeWidth={1.8} className="shrink-0" />
            Inbox
          </button>
        </nav>
      </div>

      {historyProject && (
        <div className="flex min-h-0 flex-1 flex-col px-[10px] pb-2 pt-[14px]">
          <ProjectHistory
            projectId={historyProject.workspace.id}
            projectName={historyProject.workspace.name}
            threads={threads.filter((t) => t.workspaceId === historyProject.workspace.id)}
            older={olderOf(historyProject.workspace.id, historyProject.rows)}
            activeThreadId={viewMode === "thread" ? activeThreadId : null}
            onSelect={(t) => {
              leaveHistory(false);
              onSelectThread(t);
            }}
            onClose={() => leaveHistory(true)}
          />
        </div>
      )}
      <div ref={scroller} hidden={Boolean(historyProject)} className="thin-scroll flex-1 overflow-y-auto px-[10px] pb-4 pt-[30px]" onScroll={() => peek && setPeek(null)}>
        <section aria-label="Projects">
          <div className="group relative mb-[4px] flex h-[16.5px] items-center pl-[10px]">
            <h2 className="text-caption font-[550] text-fg-3">Projects</h2>
            {/* Shown on hover or focus (CU17): the filter stays one Tab away. */}
            <button
              type="button"
              onClick={() => {
                if (filterOpen) closeFilter();
                else {
                  setFilterOpen(true);
                  requestAnimationFrame(() => filterRef.current?.focus());
                }
              }}
              title="Filter threads"
              aria-label="Filter threads"
              aria-pressed={filterOpen}
              data-force={filterOpen ? "true" : undefined}
              className="reveal-on-hover btn-icon btn-icon-sm absolute right-1 top-1/2 !h-6 !w-6 -translate-y-1/2 focus-visible:opacity-100 [@media(hover:none)]:opacity-70"
            >
              <ListFilter className="h-3.5 w-3.5" />
            </button>
          </div>
          {filterOpen && (
            <div className="relative mb-1.5 mt-1 px-1">
              <input
                ref={filterRef}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    closeFilter();
                  }
                }}
                data-escape-local
                type="search"
                aria-label="Filter threads by title, archived ones included"
                placeholder="Filter threads"
                className="field !h-7 !min-h-0 w-full !py-0 !pl-2 !pr-7 text-ui"
              />
              {filter && (
                <button type="button" onClick={closeFilter} aria-label="Clear filter" className="btn-icon btn-icon-sm absolute right-2 top-1/2 !h-5 !w-5 -translate-y-1/2">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {filterGroup ? (
            filterGroup.rows.length === 0 ? (
              <p className="px-2 py-1 text-ui text-fg-3">No thread matches “{filter.trim()}”.</p>
            ) : (
              threadList(filterGroup)
            )
          ) : (
            <div>
              {listed.map(({ workspace: ws, rows, state, failed }) => {
                const isOpen = openProjects.has(ws.id);
                // A folded project shows its most urgent pose, and a failure's beside it.
                const states = isOpen ? [] : calmProjectStates(state, failed);
                const notes = projectNotes(ws, reviewCount.get(ws.id) ?? 0);
                const describedBy = `${baseId}-${ws.id}`;
                // ADR 0079 decision 3: a folded project carries Reply beside +, in Inbox order.
                const waiting = !isOpen && onReply
                  ? rows.filter((r) => r.reply).sort((a, b) => a.since.localeCompare(b.since) || a.thread.id.localeCompare(b.thread.id))
                  : [];
                const replyLabel = (r: SidebarRow) => `${r.thread.title}${r.line ? `, ${r.line}` : ""}`;
                const tools = onProjectTools ? [
                  {label: "Browse threads", run: () => onProjectTools(ws.id,"project")},
                  ...(ws.kind === "repo" ? [
                    {label: "File map", run: () => onProjectTools(ws.id,"files")},
                    {label: "Proposals", run: () => onProjectTools(ws.id,"proposals")}
                  ] : [])
                ] : [];
                const entries: MenuEntry[] = [
                  ...tools,
                  { label: "New Thread", run: () => onNewThread(ws.id) },
                  { label: isOpen ? "Close Project" : "Open Project", run: () => toggleProject(ws.id) },
                  ...(onSetProjectColor
                    ? [
                        "separator" as const,
                        {
                          label: "Colour",
                          items: [
                            ...PROJECT_COLORS.map((color) => ({ label: colourName(color), checked: ws.color === color, run: () => onSetProjectColor(ws.id, color) })),
                            "separator" as const,
                            { label: "None", checked: !ws.color, run: () => onSetProjectColor(ws.id, null) }
                          ]
                        }
                      ]
                    : [])
                ];
                return (
                  <div key={ws.id} data-calm-project={ws.id} className="[&:not(:first-child)]:mt-[12px]">
                    <div
                      data-craft="sidebar-row"
                      data-project-row={ws.kind === "repo" ? ws.id : undefined}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (!showNativeMenu({ x: e.clientX, y: e.clientY }, entries)) setMenuFor(ws.id);
                      }}
                      className="group relative mb-px flex h-[var(--tap-min)] items-center rounded-md transition-colors hover:bg-surface-hover lg:h-[var(--row-h)]"
                    >
                      <button
                        type="button"
                        data-nav-row=""
                        data-project-toggle={ws.id}
                        data-draft-destination={draftDestination === ws.id || undefined}
                        onClick={() => toggleProject(ws.id)}
                        aria-expanded={isOpen}
                        aria-label={[isOpen ? `Close ${ws.name}` : `Open ${ws.name}`, ...(draftDestination === ws.id ? ["the draft goes here"] : []), ...states.map((s) => CALM_STATE_WORD[s])].join(", ")}
                        aria-describedby={describedBy}
                        title={[ws.name, ...notes].join("\n")}
                        className="flex h-full min-w-0 flex-1 items-center gap-[6px] rounded-md pl-[9px] pr-[4px] text-left text-ui dock-type"
                      >
                        <ChevronRight
                          aria-hidden
                          size={13}
                          strokeWidth={1.8}
                          className={`shrink-0 text-fg transition-transform duration-[var(--dur-fold)] ${isOpen ? "rotate-90" : ""}`}
                        />
                        <span className="min-w-0 flex-1 truncate font-[550] text-fg">{ws.name}</span>
                        {ws.color && (
                          <span aria-hidden data-craft-allow-color="project" className={`project-dot ${DOT[ws.color]}`} />
                        )}
                        {states.length > 0 && (
                          <span className="flex shrink-0 items-center gap-[6px] transition-opacity [@media(hover:hover)]:group-focus-within:opacity-0 [@media(hover:hover)]:group-hover:opacity-0">
                            {states.map((s) => <StateGlyph key={s} state={s} calm />)}
                          </span>
                        )}
                      </button>
                      <span id={describedBy} className="sr-only">
                        {notes.join(". ")}
                      </span>
                      <Menu
                        open={menuFor === ws.id}
                        onOpenChange={(open) => setMenuFor(open ? ws.id : null)}
                        label={`Actions for project ${ws.name}`}
                        align="start"
                        trigger={
                          <button
                            type="button"
                            aria-label={`Actions for project ${ws.name}`}
                            title="Project actions"
                            onClick={(e) => {
                              // In the Mac app ⋯ opens the native menu; preventDefault keeps the popover closed.
                              if (showNativeMenuFrom(e.currentTarget, entries)) e.preventDefault();
                            }}
                            className={`btn-icon btn-icon-sm absolute ${waiting.length > 1 ? "right-[104px]" : waiting.length ? "right-[92px]" : "right-[34px]"} top-1/2 !h-6 !w-6 -translate-y-1/2 transition-opacity focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:!h-11 [@media(hover:none)]:!w-9 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-70 ${
                              menuFor === ws.id ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
                            }`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        }
                      >
                        <MenuItem data-menu-item="new-thread" onSelect={() => onNewThread(ws.id)}>New thread</MenuItem>
                        {tools.map(tool => <MenuItem key={tool.label} onSelect={tool.run}>{tool.label}</MenuItem>)}
                        <MenuItem data-menu-item="fold" onSelect={() => toggleProject(ws.id)}>{isOpen ? "Close project" : "Open project"}</MenuItem>
                        {onSetProjectColor && (
                          <>
                            <MenuSeparator />
                            {PROJECT_COLORS.map((color) => (
                              <MenuItem key={color} data-menu-item={`colour-${color}`} checked={ws.color === color} onSelect={() => onSetProjectColor(ws.id, color)}>
                                {colourName(color)}
                              </MenuItem>
                            ))}
                            <MenuItem data-menu-item="colour-none" checked={!ws.color} onSelect={() => onSetProjectColor(ws.id, null)}>
                              No colour
                            </MenuItem>
                          </>
                        )}
                      </Menu>
                      {waiting.length === 1 && (
                        <button
                          type="button"
                          data-project-reply={ws.id}
                          aria-label={`Reply to ${waiting[0]!.thread.title} in ${ws.name}`}
                          aria-haspopup="dialog"
                          title={replyLabel(waiting[0]!)}
                          onClick={(e) => onReply?.(waiting[0]!.thread, e.currentTarget)}
                          className={REPLY_CHIP}
                        >
                          Reply
                          <ArrowUpRight aria-hidden size={12} strokeWidth={2.2} />
                        </button>
                      )}
                      {waiting.length > 1 && (
                        <Menu
                          open={replyMenuFor === ws.id}
                          onOpenChange={(open) => setReplyMenuFor(open ? ws.id : null)}
                          label={`${waiting.length} questions waiting in ${ws.name}`}
                          align="end"
                          width="w-[280px]"
                          trigger={
                            <button
                              type="button"
                              data-project-reply={ws.id}
                              data-reply-count={waiting.length}
                              aria-label={`Reply: ${waiting.length} questions waiting in ${ws.name}`}
                              title={`${waiting.length} questions waiting`}
                              onClick={(e) => {
                                const trigger = e.currentTarget;
                                const native = waiting.map((r) => ({ label: r.thread.title, run: () => onReply?.(r.thread, trigger) }));
                                if (showNativeMenuFrom(trigger, [{ label: "Reply to", disabled: true }, ...native])) e.preventDefault();
                              }}
                              className={REPLY_CHIP}
                            >
                              Reply <span className="tabular-nums">{waiting.length}</span>
                            </button>
                          }
                        >
                          {waiting.map((r) => (
                            <MenuItem key={r.thread.id} data-reply-thread={r.thread.id} aria-label={`Reply to ${replyLabel(r)}`}
                              onSelect={() => {
                                const trigger = root.current?.querySelector<HTMLElement>(`[data-project-reply="${CSS.escape(ws.id)}"]`);
                                if (trigger) onReply?.(r.thread, trigger);
                              }}>
                              <span className="block min-w-0 truncate">{r.thread.title}</span>
                            </MenuItem>
                          ))}
                        </Menu>
                      )}
                      {/* ADR 0079 decision 2: + stays at the far right, folded or not, hovered or not. */}
                      <button
                        type="button"
                        data-project-new={ws.id}
                        onClick={(e) => onNewThread(ws.id, e.currentTarget)}
                        aria-label={`New thread in ${ws.name}`}
                        title={`New thread in ${ws.name}`}
                        className="btn-icon btn-icon-sm mr-[2px] !h-[30px] !w-[30px] shrink-0 rounded-md !text-fg-2 hover:!text-fg [@media(hover:none)]:!h-11 [@media(hover:none)]:!w-11"
                      >
                        <Plus aria-hidden size={16} strokeWidth={1.8} />
                      </button>
                    </div>
                    {newDraftIn === ws.id && (
                      <button
                        type="button"
                        data-craft="sidebar-row"
                        data-draft-row={ws.id}
                        data-selected=""
                        aria-current="page"
                        onClick={() => onFocusDraft?.()}
                        className={`relative my-px flex h-[var(--tap-min)] w-full items-center gap-[8px] rounded-md bg-surface-selected pl-[9px] pr-[9px] text-left text-ui dock-type font-medium text-fg lg:h-[var(--row-h)]`}
                      >
                        <span aria-hidden className="status-slot status-slot-mini -mr-[5px] flex items-center justify-center text-fg-2">
                          <SquarePen size={14} strokeWidth={1.8} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">New thread in {ws.name}</span>
                      </button>
                    )}
                    {isOpen &&
                      (rows.length === 0 ? (
                        // First run (report 5.2, NN/g): a learning cue, one primary action, a sample task.
                        <div data-craft="empty-project" className="pb-2 pl-[28px] pr-[9px] pt-1">
                          <p className="text-meta leading-snug text-fg-3">{THREAD_CUE}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <button type="button" onClick={() => onNewThread(ws.id)} className="btn btn-primary btn-sm min-h-[44px] lg:min-h-0">
                              Start a thread
                            </button>
                            {onTrySample && (
                              <button
                                type="button"
                                onClick={() => onTrySample(ws.id)}
                                className="min-h-[44px] text-meta text-fg-2 underline decoration-hairline-strong underline-offset-2 hover:text-fg lg:min-h-0"
                              >
                                Try a sample task
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className={foldingIn === ws.id ? "dock-fold-in" : undefined} onAnimationEnd={(e) => e.target === e.currentTarget && setFoldingIn(null)}>{threadList({ id: `project:${ws.id}`, label: `${ws.name} threads`, rows }, PROJECT_ROW_LIMIT, ws.name, {
                          count: olderOf(ws.id, rows).length,
                          open: () => {
                            setPeek(null);
                            listScroll.current = scroller.current?.scrollTop ?? 0;
                            setHistoryFor(ws.id);
                          }
                        })}</div>
                      ))}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {peek && <ThreadPeek {...peek} />}

      {/* Silence means signed in. A lost sign-in stays in view (ADR 0066: degraded states persist). */}
      {identity && !identity.authenticated && (
        <div role="status" className="safe-pb flex items-center gap-2 px-4 pb-3 pt-2 text-meta text-fg-2">
          <span aria-hidden className="dot bg-attention" />
          <span className="truncate">Not signed in</span>
        </div>
      )}
    </div>
  );
}

/**
 * The preview (ADR 0079 decision 1): the full title, what the thread is doing and its detail,
 * at the dock's far edge from the row so it never covers the pointer. It takes no clicks and is
 * not read twice: the row's accessible name already holds the same words.
 */
function ThreadPeek({ row, atTop, projectName }: { row: SidebarRow; atTop: boolean; projectName?: string }) {
  const status = row.state === "idle" ? null : CALM_STATE_WORD[row.state];
  const when = row.state === "working" ? null : formatShortAge(row.since, Date.now());
  return (
    <div
      aria-hidden
      data-thread-peek={row.thread.id}
      className={`dock-settle pointer-events-none absolute inset-x-[12px] z-20 rounded-lg border border-hairline bg-surface-raised px-[13px] py-[11px] text-ui leading-snug shadow-soft ${atTop ? "top-[12px]" : "bottom-[12px]"}`}
    >
      <div className="flex items-center gap-[6px] text-caption text-fg-3">
        {status && <span className={row.state === "needs-you" ? "font-medium text-attention" : "font-medium text-fg-2"}>{status}</span>}
        {status && (projectName || when) && <span aria-hidden>·</span>}
        {projectName && <span className="truncate">{projectName}</span>}
        {projectName && when && <span aria-hidden>·</span>}
        {when && <span className="shrink-0 tabular-nums">{when}</span>}
      </div>
      <div className="mt-[4px] font-medium text-fg [overflow-wrap:anywhere]">{row.thread.title}</div>
      {row.line && <p className="mt-[4px] line-clamp-3 text-meta text-fg-2 [overflow-wrap:anywhere]">{row.line}</p>}
    </div>
  );
}
