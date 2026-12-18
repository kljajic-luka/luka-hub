import {
  ArrowUpRight,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Home,
  Inbox,
  ListFilter,
  Loader2,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  SquarePen,
  Sun,
  X
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AuthIdentity,
  PendingReviewSummary,
  ProjectColor,
  RunSnapshot,
  ThreadRecord,
  ThreadWorktreeSummary,
  WorkspaceWithMeta
} from "../types.ts";
import type { ThreadStatusView } from "../api.ts";
import { usePullToRefresh } from "../utils/pullToRefresh.ts";
import { PROJECT_COLORS } from "../types.ts";
import { readOpenProjects, writeOpenProjects } from "../utils/sidebarFold.ts";
import { statusQueues } from "../utils/needsYou.ts";
import { filterThreads, orderProjects, pinnedThreads, sidebarThreads } from "../utils/sidebarSections.ts";
import { THREAD_CUE } from "../utils/firstRun.ts";
import {
  buildSidebarGroups,
  classifySidebarRow,
  SIDEBAR_GROUP_LABELS,
  sortByRecent,
  STATE_LABELS,
  STATE_URGENCY,
  threadStateOf,
  type SidebarGroup,
  type SidebarRow,
  type SidebarRowState
} from "../utils/sidebarGroups.ts";
import { showNativeMenu, showNativeMenuFrom } from "../commands/nativeMenus.ts";
import { SidebarThreadList, StateGlyph } from "./SidebarThreadList.tsx";
import { CalmSidebar } from "./calm/CalmSidebar.tsx";
import { Menu, MenuItem } from "./calm/Menu.tsx";
import { useRevealProject } from "../hooks/useRevealProject.ts";

export interface WorkspaceSidebarProps {
  workspaces: WorkspaceWithMeta[];
  threads: ThreadRecord[];
  activeRuns?: RunSnapshot[];
  /** The hub's five-state status per thread (ADR 0048 A5): the only source of row status. */
  threadStatuses?: ReadonlyMap<string, ThreadStatusView>;
  pendingReviewItems?: ReadonlyArray<PendingReviewSummary>;
  /** The first open question per thread waiting for Luka ("Asks: …"). */
  threadQuestions?: ReadonlyMap<string, { question: string; askedAt: string }>;
  /** Worktree changes per thread, for Done rows ("Ready to merge", "+120 −8"). */
  worktreesByThread?: Readonly<Record<string, ThreadWorktreeSummary>>;
  activeWorkspaceId: string;
  activeThreadId: string | null;
  viewMode: "hub" | "thread";
  identity: AuthIdentity | null;
  theme: "dark" | "light";
  collapsed?: boolean;
  /** Calm UI (ADR 0066 slice 11): New thread, Inbox and one row per thread; mini Soot for status. */
  calm?: boolean;
  onToggleCollapse?: () => void;
  onProjectTools?: (id: string, view: "files" | "proposals" | "project") => void;
  onGoHome: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  /** Calm 10b: show this project's threads (open its group, scroll to it). The time makes a repeat count. */
  revealProject?: { id: string; at: number } | null;
  /** Home B (Calm 10e): the project the draft on screen goes to. Only it gets the iris tint. */
  draftDestination?: string | null;
  /** ADR 0079: a new draft opened by New or a project's +. Its project shows a "New thread in" row. */
  newDraftIn?: string | null;
  /** Focuses the message box of the draft on screen. */
  onFocusDraft?: () => void;
  /** ADR 0079 decision 3: answer a waiting question beside the dock. `trigger` gets the focus back. */
  onReply?: (thread: ThreadRecord, trigger: HTMLElement) => void;
  onSelectThread: (thread: ThreadRecord) => void;
  /** `trigger` is the control that asked, so Esc can give it the focus back (ADR 0079). */
  onNewThread: (workspaceId: string, trigger?: HTMLElement | null) => void;
  onDeleteThread: (threadId: string) => void;
  /** Manual rename (ADR 0038): a typed name is never replaced by a model name. */
  onRenameThread?: (threadId: string, title: string) => void;
  /** The optional 6 px project dot (ADR 0048 B1); null clears it. */
  onSetProjectColor?: (workspaceId: string, color: ProjectColor | null) => void;
  /** ADR 0048 B4: pin, archive (or restore) and move a thread to another project. */
  onPinThread?: (threadId: string, pinned: boolean) => void;
  onArchiveThread?: (threadId: string, archived: boolean) => void;
  onMoveThread?: (threadId: string, workspaceId: string) => void;
  /** ADR 0048 B5: an empty project offers a sample task, ready to send. */
  onTrySample?: (workspaceId: string) => void;
  onToggleTheme: () => void;
  onOpenCommandPalette: () => void;
  /** Touch pull at the top of the list (phone). Resolves when the lists are fresh. */
  onRefresh?: () => Promise<unknown>;
}

/** Nav and project rows share the thread rows' 28 px (44 px on touch); selection never changes weight. */
function rowClass(active: boolean): string {
  return `relative flex w-full h-[var(--tap-min)] lg:h-[var(--row-h)] items-center gap-2 rounded-sm px-2 text-left text-ui transition-colors ${
    active ? "bg-surface-selected text-fg" : "text-fg-2 hover:bg-surface-hover hover:text-fg"
  }`;
}

const PROJECT_DOT_CLASS: Record<ProjectColor, string> = {
  iris: "bg-project-iris",
  blue: "bg-project-blue",
  teal: "bg-project-teal",
  green: "bg-project-green",
  rose: "bg-project-rose",
  slate: "bg-project-slate"
};

/** The optional project dot, set only when Luka picks a colour (report 5.2: no per-project icons). */
function ProjectDot({ color }: { color: ProjectColor | null | undefined }) {
  return (
    <span aria-hidden className="status-slot">
      {color && <span data-craft-allow-color="project" className={`project-dot ${PROJECT_DOT_CLASS[color]}`} />}
    </span>
  );
}

/** Newest threads shown under an open project before "Show N older…" (B4 adds aging). */
const PROJECT_ROW_LIMIT = 8;

/** What the project row's tooltip lists: neutral counts, never a colour (principle P1). */
function projectNotes(ws: WorkspaceWithMeta, reviewCount: number): string[] {
  const notes: string[] = [];
  if (ws.gitChangedCount > 0) notes.push(`${ws.gitChangedCount} uncommitted ${ws.gitChangedCount === 1 ? "change" : "changes"}`);
  const branches = ws.unmergedWorktreeCount ?? 0;
  if (branches > 0) notes.push(`${branches} ${branches === 1 ? "branch" : "branches"} ready to merge`);
  if (reviewCount > 0) notes.push(`${reviewCount} ${reviewCount === 1 ? "proposal" : "proposals"} to review`);
  if (ws.pendingGrokCount > 0) notes.push(`${ws.pendingGrokCount} Grok ${ws.pendingGrokCount === 1 ? "reply" : "replies"} pending`);
  return notes;
}

/** Most urgent state among a project's threads (idle when nothing is going on). */
function mostUrgent(states: readonly SidebarRowState[]): SidebarRowState {
  for (const s of STATE_URGENCY) if (states.includes(s)) return s;
  return "idle";
}

function RailTooltip({ label: _label }: { label: string }) {
  return null;
}

/** Reply on the collapsed strip (ADR 0079 decision 8): amber, the arrow alone or the count. */
const RAIL_REPLY = "flex h-9 w-9 items-center justify-center rounded-md bg-attention-tint text-attention transition-colors hover:bg-attention/20";

export function WorkspaceSidebar(props: WorkspaceSidebarProps) {
  if (props.calm && !props.collapsed) return <CalmSidebar {...props} />;
  return <LegacySidebar {...props} />;
}

function LegacySidebar({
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
  theme,
  collapsed = false,
  onToggleCollapse,
  onGoHome,
  onSelectWorkspace,
  revealProject,
  onSelectThread,
  onNewThread,
  onDeleteThread,
  onRenameThread,
  onSetProjectColor,
  onPinThread,
  onArchiveThread,
  onMoveThread,
  onTrySample,
  onToggleTheme,
  onOpenCommandPalette,
  onRefresh,
  onReply
}: WorkspaceSidebarProps) {
  const listRef = useRef<HTMLDivElement>(null);
  // Archived threads leave the sidebar; the filter still finds them (ADR 0048 B4).
  const allThreads = threads;
  threads = useMemo(() => sidebarThreads(allThreads), [allThreads]);
  const projects = useMemo(() => orderProjects(workspaces), [workspaces]);
  const moveTargets = useMemo(() => projects.map((w) => ({ id: w.id, name: w.name })), [projects]);
  const rowActions = { onPinThread, onArchiveThread, onMoveThread, moveTargets };
  const [filterOpen, setFilterOpen] = useState(false);
  const [railReplyOpen, setRailReplyOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const closeFilter = () => {
    setFilter("");
    setFilterOpen(false);
  };
  const [colorMenuFor, setColorMenuFor] = useState<string | null>(null);
  const pull = usePullToRefresh(listRef, collapsed ? undefined : onRefresh);
  const defaultNewThreadWsId =
    viewMode === "hub"
      ? (workspaces.find((w) => w.kind === "repo")?.id ?? activeWorkspaceId)
      : activeWorkspaceId;
  const reviewCountByWorkspace = new Map<string, number>();
  for (const item of pendingReviewItems ?? []) {
    reviewCountByWorkspace.set(item.workspaceId, (reviewCountByWorkspace.get(item.workspaceId) ?? 0) + 1);
  }

  const allGroups = useMemo(() => {
    const running = new Map<string, RunSnapshot>();
    for (const run of activeRuns) {
      if (run.status === "running" && run.threadId) running.set(run.threadId, run);
    }
    const reviews = new Map<string, PendingReviewSummary[]>();
    for (const item of pendingReviewItems ?? []) {
      if (!item.threadId) continue;
      const list = reviews.get(item.threadId) ?? [];
      list.push(item);
      reviews.set(item.threadId, list);
    }
    return {
      running,
      signals: {
        running,
        ...(threadStatuses ? { statuses: threadStatuses } : {}),
        questions: threadQuestions,
        reviews,
        worktrees: new Map(Object.entries(worktreesByThread ?? {}))
      }
    };
  }, [activeRuns, pendingReviewItems, threadStatuses, threadQuestions, worktreesByThread]);

  /** Each project's most urgent thread state, from the same status store as the rows. */
  const projectState = useMemo(() => {
    const byWs = new Map<string, SidebarRowState[]>();
    for (const t of threads) {
      if (t.autoRunId) continue;
      const list = byWs.get(t.workspaceId) ?? [];
      list.push(threadStateOf(t.id, allGroups.running, threadStatuses));
      byWs.set(t.workspaceId, list);
    }
    return new Map([...byWs].map(([id, states]) => [id, mostUrgent(states)]));
  }, [threads, allGroups.running, threadStatuses]);

  // Needs you and Running across every project, from the hub's status store (ADR 0048 B2).
  const topGroups = useMemo(() => {
    const q = statusQueues(threads, allGroups.signals);
    const out: SidebarGroup[] = [];
    if (q.needsYou.length) out.push({ id: "needs", label: SIDEBAR_GROUP_LABELS.needs, rows: q.needsYou });
    if (q.running.length) out.push({ id: "working", label: SIDEBAR_GROUP_LABELS.working, rows: q.running });
    return out;
  }, [threads, allGroups]);

  const pinnedGroup = useMemo<SidebarGroup | null>(() => {
    const rows = pinnedThreads(threads).map((t) => classifySidebarRow(t, allGroups.signals));
    return rows.length ? { id: "pinned", label: "Pinned", rows } : null;
  }, [threads, allGroups]);

  const filterGroup = useMemo<SidebarGroup | null>(() => {
    if (!filter.trim()) return null;
    const rows = filterThreads(allThreads, filter).map((t) => classifySidebarRow(t, allGroups.signals));
    return { id: "filter", label: "Matching threads", rows };
  }, [allThreads, filter, allGroups]);

  /** Each project's threads, newest first; pinned threads live in Pinned instead. */
  const projectRows = useMemo(() => {
    const byWs = new Map<string, SidebarRow[]>();
    for (const t of threads) {
      if (t.autoRunId || t.pinnedAt) continue;
      const list = byWs.get(t.workspaceId) ?? [];
      list.push(classifySidebarRow(t, allGroups.signals));
      byWs.set(t.workspaceId, list);
    }
    for (const rows of byWs.values()) sortByRecent(rows);
    return byWs;
  }, [threads, allGroups]);

  // Open projects: Luka's choice once he opens or closes one. Until then the tree opens the
  // active project and every project with something going on (any state but idle).
  const [chosenOpen, setChosenOpen] = useState<Set<string> | null>(() => readOpenProjects());
  const autoOpen = useMemo(() => {
    const out = new Set<string>();
    if (viewMode === "thread" && activeWorkspaceId) out.add(activeWorkspaceId);
    for (const [id, state] of projectState) if (state !== "idle") out.add(id);
    return out;
  }, [projectState, viewMode, activeWorkspaceId]);
  const openProjects = chosenOpen ?? autoOpen;
  const toggleProject = (id: string, open?: boolean) => {
    const next = new Set(openProjects);
    if (open ?? !next.has(id)) next.add(id);
    else next.delete(id);
    writeOpenProjects(next);
    setChosenOpen(next);
  };
  useRevealProject(revealProject, autoOpen, setChosenOpen, (id) => document.querySelector(`[data-project-id="${CSS.escape(id)}"]`));

  // Moving to another project's thread opens that project, so the selected row is visible.
  useEffect(() => {
    if (viewMode !== "thread" || !activeWorkspaceId) return;
    setChosenOpen((prev) => (prev === null || prev.has(activeWorkspaceId) ? prev : new Set([...prev, activeWorkspaceId])));
  }, [activeWorkspaceId, viewMode]);

  // The collapsed rail is only drawn on a wide window, which is always Calm (slice 20b): it lists
  // what the open sidebar lists (Global Brain and Scratch once they hold a thread).
  if (collapsed) {
    const railProjects = workspaces.filter((w) => w.kind === "repo" || (viewMode === "thread" && w.id === activeWorkspaceId) || threads.some((t) => t.workspaceId === w.id));
    // The rail shows what needs attention across every project, in the same groups.
    const railGroups = buildSidebarGroups(threads, allGroups.signals).filter((g) => g.id !== "earlier");
    const railLabel = (row: SidebarRow) => `${row.thread.title}: ${row.stateLabel}${row.line ? `. ${row.line}` : ""}`;
    // ADR 0079 decision 8: the strip keeps Reply, with how many questions wait, in Inbox order.
    const waiting = onReply
      ? railGroups.flatMap((g) => g.rows).filter((r) => r.reply)
          .sort((a, b) => a.since.localeCompare(b.since) || a.thread.id.localeCompare(b.thread.id))
      : [];
    const projectName = (id: string) => workspaces.find((w) => w.id === id)?.name ?? "";

    return (
      <div className="sidebar-rail flex h-full w-[48px] flex-col items-center bg-surface-sidebar py-3">
        {/* Expand + brand; the Mac app has its own sidebar button beside the traffic lights. */}
        <div className="mac-native-toggle group/rail relative flex flex-col items-center gap-1.5">
          {onToggleCollapse ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar (⌘B)"
              title="Expand sidebar (⌘B)"
              className="btn-icon h-9 w-9"
            >
              <ChevronsRight className="h-4 w-4" />
            </button>
          ) : (
            <img src="/icon.svg" alt="Luka Hub" className="h-6 w-6 rounded-sm" />
          )}
          <RailTooltip label="Expand sidebar (⌘B)" />
        </div>

        {/* Scrollable icons */}
        <div className="mt-2 flex flex-1 flex-col items-center gap-1.5 overflow-y-auto overflow-x-hidden no-scrollbar px-1.5 pb-3">
          <button
            type="button"
            onClick={() => onNewThread(defaultNewThreadWsId)}
            aria-label="New thread"
            title="New thread"
            className="flex h-9 w-9 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg"
          >
            <SquarePen className="h-4 w-4" />
          </button>
          {waiting.length === 1 && (
            <button type="button" data-rail-reply aria-haspopup="dialog"
              aria-label={`Reply to ${waiting[0]!.thread.title} in ${projectName(waiting[0]!.thread.workspaceId)}`}
              title={`Reply: ${waiting[0]!.thread.title}`}
              onClick={(e) => onReply?.(waiting[0]!.thread, e.currentTarget)}
              className={RAIL_REPLY}>
              <ArrowUpRight aria-hidden className="h-4 w-4" />
            </button>
          )}
          {waiting.length > 1 && (
            <Menu open={railReplyOpen} onOpenChange={setRailReplyOpen} label={`${waiting.length} questions waiting`} width="w-[280px]"
              trigger={
                <button type="button" data-rail-reply data-reply-count={waiting.length}
                  aria-label={`Reply: ${waiting.length} questions waiting`} title={`${waiting.length} questions waiting`}
                  onClick={(e) => {
                    const trigger = e.currentTarget;
                    const items = waiting.map((r) => ({ label: `${projectName(r.thread.workspaceId)} / ${r.thread.title}`, run: () => onReply?.(r.thread, trigger) }));
                    if (showNativeMenuFrom(trigger, [{ label: "Reply to", disabled: true }, ...items])) e.preventDefault();
                  }}
                  className={RAIL_REPLY}>
                  <span className="text-caption font-semibold tabular-nums">{waiting.length}</span>
                </button>
              }>
              {waiting.map((r) => (
                <MenuItem key={r.thread.id} data-reply-thread={r.thread.id} onSelect={() => {
                  const trigger = document.querySelector<HTMLElement>("[data-rail-reply]");
                  if (trigger) onReply?.(r.thread, trigger);
                }}>
                  <span className="block min-w-0 truncate">{projectName(r.thread.workspaceId)} / {r.thread.title}</span>
                </MenuItem>
              ))}
            </Menu>
          )}
          <div className="group/rail relative">
            <button
              type="button"
              onClick={onGoHome}
              aria-label="Inbox"
              title="Inbox"
              className={`flex h-9 w-9 items-center justify-center rounded-md transition-colors ${
                viewMode === "hub"
                  ? "bg-surface-hover text-fg"
                  : "text-fg-3 hover:bg-surface-hover hover:text-fg"
              }`}
            >
              <Inbox className="h-4 w-4" />
            </button>
            <RailTooltip label="Inbox" />
          </div>

          <div className="my-1 h-px w-6 bg-hairline" />

          {railProjects.map((ws) => {
            const active = ws.id === activeWorkspaceId && viewMode === "thread";
            // The poses below already show each active thread, so the letter stays clean.
            const wsReviewCount = reviewCountByWorkspace.get(ws.id) ?? 0;
            const wsLabel = wsReviewCount > 0 ? `${ws.name} (${wsReviewCount} to review)` : ws.name;
            return (
              <div key={ws.id} className="group/rail relative">
                <button
                  type="button"
                  onClick={() => onSelectWorkspace(ws.id)}
                  aria-label={wsLabel}
                  title={wsLabel}
                  className={`relative flex h-9 w-9 items-center justify-center rounded-md text-ui transition-colors ${
                    active ? "bg-surface-selected text-fg" : "text-fg-3 hover:bg-surface-hover"
                  }`}
                >
                  {/* A plain initial, no icon tile (report 5.2); the rail has no room for the name. */}
                  <span aria-hidden className="font-semibold">{ws.name.slice(0, 1).toUpperCase()}</span>
                  {ws.color && (
                    <span aria-hidden className="absolute bottom-1 left-1/2 -translate-x-1/2">
                      <ProjectDot color={ws.color} />
                    </span>
                  )}
                </button>
                <RailTooltip label={wsReviewCount > 0 ? `${ws.name} (${wsReviewCount} to review)` : ws.name} />
              </div>
            );
          })}

          {railGroups.map((group) => (
            <div key={group.id} role="group" aria-label={group.label} className="flex flex-col items-center gap-1.5">
              <div className="my-1 h-px w-6 bg-hairline" />
              {group.rows.map((row) => {
                const t = row.thread;
                const active = t.id === activeThreadId && viewMode === "thread";
                const label = railLabel(row);
                return (
                  <div key={t.id} className="group/rail relative">
                    <button
                      type="button"
                      onClick={() => onSelectThread(t)}
                      aria-label={label}
                      aria-current={active ? "page" : undefined}
                      title={label}
                      className={`relative flex h-9 w-9 items-center justify-center rounded-md transition-colors ${
                        active ? "bg-surface-hover" : "hover:bg-surface-hover"
                      }`}
                    >
                      <StateGlyph state={row.state} calm />
                      {row.progress && (
                        <span className="absolute -bottom-0.5 right-0 rounded-xs bg-surface-sidebar px-0.5 font-mono text-caption leading-[11px] tabular-nums text-fg-3">
                          {row.progress.done}/{row.progress.total}
                        </span>
                      )}
                    </button>
                    <RailTooltip label={label} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>

      </div>
    );
  }

  return (
    <div data-craft="sidebar" className="flex h-full flex-col bg-surface-sidebar">
      {/* Brand + search */}
      <div className="sidebar-top px-3 pb-2 pt-3">
        <div className="mac-native-toggle flex h-9 items-center gap-2.5 pl-1.5">
          <img src="/icon.svg" alt="" className="h-6 w-6 shrink-0 rounded-sm" />
          <span className="min-w-0 flex-1 truncate text-ui font-semibold tracking-[-0.01em] text-fg">
            Luka Hub
          </span>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar (⌘B)"
              title="Collapse sidebar (⌘B)"
              className="btn-icon btn-icon-sm shrink-0"
            >
              <ChevronsLeft className="h-4 w-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="mt-2 flex min-h-[44px] w-full items-center gap-2 rounded-md bg-surface-raised px-2.5 text-ui text-fg-3 transition-colors hover:bg-surface-hover lg:h-9 lg:min-h-0"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate text-left">Search or jump to…</span>
          <span className="kbd hidden lg:inline-flex !bg-transparent">⌘K</span>
        </button>
      </div>

      <div ref={listRef} className="flex-1 overflow-y-auto thin-scroll px-3 pb-4 pt-1">
        {(pull.offset > 0 || pull.refreshing) && (
          <div
            className="pull-indicator"
            style={{ height: pull.offset, transitionDuration: pull.dragging ? "0ms" : undefined }}
            aria-hidden
          >
            <Loader2
              className={`h-4 w-4 ${pull.refreshing ? "animate-spin" : ""}`}
              style={pull.refreshing ? undefined : { transform: `rotate(${pull.offset * 3.75}deg)`, opacity: Math.min(1, pull.offset / 64) }}
            />
          </div>
        )}
        <div className="space-y-5">
        <nav className="space-y-0.5">
          <button type="button" onClick={onGoHome} className={rowClass(viewMode === "hub")}>
            <Home aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
            Home
          </button>
        </nav>

        {/* What needs Luka and what is running, across every project (ADR 0048 B2); hidden when empty. */}
        {topGroups.length > 0 && (
          <SidebarThreadList
            groups={topGroups}
            activeThreadId={activeThreadId}
            isThreadView={viewMode === "thread"}
            onSelectThread={onSelectThread}
            onDeleteThread={onDeleteThread}
            onRenameThread={onRenameThread}
            {...rowActions}
          />
        )}

        {/* Pinned threads stay put (report 5.2, Arc's "Pinned persists"). */}
        {pinnedGroup && !filterGroup && (
          <section aria-label="Pinned">
            <h2 className="eyebrow pb-1.5 pl-2">Pinned</h2>
            <SidebarThreadList
              groups={[pinnedGroup]}
              headerless
              activeThreadId={activeThreadId}
              isThreadView={viewMode === "thread"}
              onSelectThread={onSelectThread}
              onDeleteThread={onDeleteThread}
              onRenameThread={onRenameThread}
              {...rowActions}
            />
          </section>
        )}

        {/* Projects → threads, two levels (report 5.2). A closed project shows its most urgent thread state. */}
        <section aria-label="Projects">
          <div className="flex items-center justify-between pb-1.5 pl-2 pr-1">
            <h2 className="eyebrow">Projects</h2>
            <div className="flex items-center gap-0.5">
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
                className="btn-icon btn-icon-sm !h-[24px] !w-[24px]"
              >
                <ListFilter className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNewThread(defaultNewThreadWsId)}
                title="New thread"
                aria-label="New thread"
                className="btn-icon btn-icon-sm !h-[24px] !w-[24px]"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
          {filterOpen && (
            <div className="relative mb-1.5 px-1">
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
                <button
                  type="button"
                  onClick={closeFilter}
                  aria-label="Clear filter"
                  className="btn-icon btn-icon-sm absolute right-2 top-1/2 !h-5 !w-5 -translate-y-1/2"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
          {filterGroup ? (
            filterGroup.rows.length === 0 ? (
              <p className="px-2 py-1 text-ui text-fg-3">No thread matches “{filter.trim()}”.</p>
            ) : (
              <SidebarThreadList
                groups={[filterGroup]}
                headerless
                activeThreadId={activeThreadId}
                isThreadView={viewMode === "thread"}
                onSelectThread={onSelectThread}
                onDeleteThread={onDeleteThread}
                onRenameThread={onRenameThread}
                {...rowActions}
              />
            )
          ) : (
          <div className="space-y-0.5">
            {projects.map((ws) => {
              const active = ws.id === activeWorkspaceId && viewMode === "thread";
              const wsState = projectState.get(ws.id) ?? "idle";
              const notes = projectNotes(ws, reviewCountByWorkspace.get(ws.id) ?? 0);
              const menuOpen = colorMenuFor === ws.id;
              const isOpen = openProjects.has(ws.id);
              const rows = projectRows.get(ws.id) ?? [];
              return (
                <div key={ws.id} data-project-id={ws.id}>
                <div
                  data-craft="sidebar-row"
                  data-project-row={ws.kind === "repo" ? ws.id : undefined}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    const native = showNativeMenu({ x: e.clientX, y: e.clientY }, [
                      { label: "New Thread", run: () => onNewThread(ws.id) },
                      { label: isOpen ? "Close Project" : "Open Project", run: () => toggleProject(ws.id) },
                      ...(onSetProjectColor
                        ? [
                            "separator" as const,
                            {
                              label: "Colour",
                              items: [
                                ...PROJECT_COLORS.map((color) => ({ label: color[0]!.toUpperCase() + color.slice(1), checked: ws.color === color, run: () => onSetProjectColor(ws.id, color) })),
                                "separator" as const,
                                { label: "None", checked: !ws.color, run: () => onSetProjectColor(ws.id, null) }
                              ]
                            }
                          ]
                        : [])
                    ]);
                    if (!native && onSetProjectColor) setColorMenuFor(ws.id);
                  }}
                  className={`group relative flex h-[var(--tap-min)] items-center rounded-sm transition-colors lg:h-[var(--row-h)] ${
                    active ? "bg-surface-selected" : "hover:bg-surface-hover"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleProject(ws.id)}
                    aria-expanded={isOpen}
                    aria-label={isOpen ? `Close ${ws.name}` : `Open ${ws.name}`}
                    className="flex h-full w-[24px] shrink-0 items-center justify-center rounded-sm pl-1 text-fg-3 hover:text-fg"
                  >
                    <ChevronRight aria-hidden className={`h-3 w-3 transition-transform duration-[var(--dur-hover)] ${isOpen ? "rotate-90" : ""}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      toggleProject(ws.id, true);
                      onSelectWorkspace(ws.id);
                    }}
                    aria-current={active ? "page" : undefined}
                    title={[ws.name, ...notes].join("\n")}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm pr-2 text-left text-ui"
                  >
                    {ws.color && <ProjectDot color={ws.color} />}
                    <span className={`min-w-0 flex-1 truncate font-semibold ${active ? "text-fg" : "text-fg-2"}`}>{ws.name}</span>
                    {notes.length > 0 && <span className="sr-only">. {notes.join(". ")}</span>}
                    {wsState !== "idle" && !isOpen && (
                      <span className="transition-opacity [@media(hover:hover)]:group-hover:opacity-0">
                        <span className="sr-only">, {STATE_LABELS[wsState]}</span>
                        <StateGlyph state={wsState} />
                      </span>
                    )}
                  </button>
                  {onSetProjectColor && !menuOpen && (
                    <button
                      type="button"
                      onClick={() => setColorMenuFor(ws.id)}
                      aria-label={`Colour for project ${ws.name}`}
                      title="Project colour"
                      className="btn-icon btn-icon-sm pointer-events-none absolute right-1 top-1/2 !h-6 !w-6 -translate-y-1/2 opacity-0 transition-opacity focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(hover:none)]:hidden"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  )}
                  {onSetProjectColor && menuOpen && (
                    <div
                      role="group"
                      aria-label={`Colour for project ${ws.name}`}
                      data-craft-allow-color="project"
                      className="absolute right-1 top-1/2 z-10 flex -translate-y-1/2 items-center gap-0.5 rounded-sm bg-surface-overlay p-0.5 shadow-[var(--shadow-elevated)]"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setColorMenuFor(null);
                      }}
                    >
                      {PROJECT_COLORS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          aria-label={color}
                          aria-pressed={ws.color === color}
                          title={color}
                          onClick={() => {
                            setColorMenuFor(null);
                            onSetProjectColor(ws.id, color);
                          }}
                          className={`flex h-6 w-6 items-center justify-center rounded-xs hover:bg-surface-selected ${ws.color === color ? "bg-surface-selected" : ""}`}
                        >
                          <span className={`project-dot ${PROJECT_DOT_CLASS[color]}`} />
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setColorMenuFor(null);
                          onSetProjectColor(ws.id, null);
                        }}
                        className="h-6 rounded-xs px-1.5 text-caption text-fg-3 hover:bg-surface-selected"
                      >
                        None
                      </button>
                    </div>
                  )}
                </div>
                {isOpen && (
                  <div className="pl-3">
                    {rows.length === 0 ? (
                      // First run (report 5.2, NN/g): a learning cue, one primary action, a sample task.
                      <div data-craft="empty-project" className="px-2 pb-2 pt-1">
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
                      <SidebarThreadList
                        groups={[{ id: `project:${ws.id}`, label: `${ws.name} threads`, rows }]}
                        headerless
                        limit={PROJECT_ROW_LIMIT}
                        activeThreadId={activeThreadId}
                        isThreadView={viewMode === "thread"}
                        onSelectThread={onSelectThread}
                        onDeleteThread={onDeleteThread}
                        onRenameThread={onRenameThread}
                        {...rowActions}
                      />
                    )}
                  </div>
                )}
                </div>
              );
            })}
          </div>
          )}
        </section>

        </div>
      </div>

      {/* Identity + theme */}
      <div className="safe-pb flex items-center justify-between gap-2 px-3 pt-2">
        <div className="flex min-w-0 items-center gap-2 px-1.5 text-meta text-fg-3">
          <span
            className={`dot ${identity?.authenticated ? "bg-fg-3" : "bg-attention"}`}
          />
          <span className="truncate">
            {identity?.authenticated ? identity.user || identity.authMethod : "Not signed in"}
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          title={theme === "dark" ? "Light theme" : "Dark theme"}
          className="btn-icon"
        >
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}
