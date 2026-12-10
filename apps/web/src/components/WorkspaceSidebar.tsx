import {
  ChevronsLeft,
  ChevronsRight,
  GitMerge,
  Home,
  Loader2,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun
} from "lucide-react";
import { useMemo, useRef } from "react";
import type {
  AuthIdentity,
  MascotState,
  PendingReviewSummary,
  RunSnapshot,
  ThreadRecord,
  ThreadWorktreeSummary,
  WorkspaceWithMeta
} from "../types.ts";
import { deriveMascotMood } from "../utils/mascot.ts";
import { usePullToRefresh } from "../utils/pullToRefresh.ts";
import { buildSidebarGroups, type SidebarRow } from "../utils/sidebarGroups.ts";
import { MascotSprite } from "./MascotSprite.tsx";
import { SidebarThreadList, StateGlyph } from "./SidebarThreadList.tsx";

interface WorkspaceSidebarProps {
  workspaces: WorkspaceWithMeta[];
  threads: ThreadRecord[];
  activeRuns?: RunSnapshot[];
  unreadDoneThreadIds?: ReadonlySet<string>;
  needsYouThreadIds?: ReadonlySet<string>;
  unseenUpdates?: ReadonlyArray<{ threadId: string; kind: "review" | "stopped"; headline: string; finishedAt?: string }>;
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
  onToggleCollapse?: () => void;
  onGoHome: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectThread: (thread: ThreadRecord) => void;
  onNewThread: (workspaceId: string) => void;
  onDeleteThread: (threadId: string) => void;
  /** Manual rename (ADR 0038): a typed name is never replaced by a model name. */
  onRenameThread?: (threadId: string, title: string) => void;
  onToggleTheme: () => void;
  onOpenCommandPalette: () => void;
  /** Touch pull at the top of the list (phone). Resolves when the lists are fresh. */
  onRefresh?: () => Promise<unknown>;
}

function rowClass(active: boolean): string {
  return `relative flex w-full min-h-[44px] lg:min-h-[36px] items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] transition-colors ${
    active
      ? "bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium"
      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
  }`;
}

function RailTooltip({ label: _label }: { label: string }) {
  return null;
}

function describeSidebarRun(run: RunSnapshot): { mood: MascotState; line: string } {
  const activity = run.latestStep
    ? [{ kind: run.latestStep.kind, title: run.latestStep.title, detail: run.latestStep.detail }]
    : [];
  const derived = deriveMascotMood({
    streaming: run.status === "running",
    activity,
    elapsedSec: Math.max(0, Math.floor((Date.now() - Date.parse(run.startedAt)) / 1000)),
    todos: run.todos
  });
  return {
    mood: derived.state,
    line: run.latestNarration?.text || derived.narration
  };
}

export function WorkspaceSidebar({
  workspaces,
  threads,
  activeRuns = [],
  unreadDoneThreadIds,
  needsYouThreadIds,
  unseenUpdates,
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
  onSelectThread,
  onNewThread,
  onDeleteThread,
  onRenameThread,
  onToggleTheme,
  onOpenCommandPalette,
  onRefresh
}: WorkspaceSidebarProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const pull = usePullToRefresh(listRef, collapsed ? undefined : onRefresh);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);
  const threadsHeading =
    viewMode === "hub" ? "Threads" : activeWorkspace ? `${activeWorkspace.name} threads` : "Threads";
  const defaultNewThreadWsId =
    viewMode === "hub"
      ? (workspaces.find((w) => w.kind === "repo")?.id ?? activeWorkspaceId)
      : activeWorkspaceId;
  const runningWorkspaceIds = new Set<string>();
  const reviewCountByWorkspace = new Map<string, number>();
  for (const item of pendingReviewItems ?? []) {
    reviewCountByWorkspace.set(item.workspaceId, (reviewCountByWorkspace.get(item.workspaceId) ?? 0) + 1);
  }
  for (const run of activeRuns) {
    if (run.status === "running" && run.workspaceId) runningWorkspaceIds.add(run.workspaceId);
  }

  const allGroups = useMemo(() => {
    const running = new Map<string, RunSnapshot>();
    for (const run of activeRuns) {
      if (run.status === "running" && run.threadId) running.set(run.threadId, run);
    }
    const unseen = new Map<string, { kind: "review" | "stopped"; headline: string; finishedAt?: string }>();
    for (const update of unseenUpdates ?? []) unseen.set(update.threadId, update);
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
        needsYou: needsYouThreadIds ?? new Set<string>(),
        questions: threadQuestions,
        unseen,
        unreadDone: unreadDoneThreadIds,
        reviews,
        worktrees: new Map(Object.entries(worktreesByThread ?? {}))
      }
    };
  }, [activeRuns, unseenUpdates, pendingReviewItems, needsYouThreadIds, threadQuestions, unreadDoneThreadIds, worktreesByThread]);

  const groups = useMemo(() => {
    const scoped = viewMode === "hub" ? threads : threads.filter((t) => t.workspaceId === activeWorkspaceId);
    return buildSidebarGroups(scoped, { ...allGroups.signals, ...(viewMode === "hub" ? { earlierLimit: 8 } : {}) });
  }, [threads, viewMode, activeWorkspaceId, allGroups]);

  if (collapsed) {
    // The rail shows what needs attention across every project, in the same groups.
    const railGroups = buildSidebarGroups(threads, allGroups.signals).filter((g) => g.id !== "earlier");
    const railLabel = (row: SidebarRow) =>
      `${row.thread.title}: ${row.stateLabel}${row.line ? `. ${row.line}` : ""}`;

    return (
      <div className="flex h-full w-[56px] flex-col items-center bg-[var(--bg-sidebar)] py-3">
        {/* Expand + brand */}
        <div className="group/rail relative flex flex-col items-center gap-1.5">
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
            <img src="/icon.svg" alt="Luka Hub" className="h-6 w-6 rounded-[7px]" />
          )}
          <RailTooltip label="Expand sidebar (⌘B)" />
        </div>

        {/* Scrollable icons */}
        <div className="mt-2 flex flex-1 flex-col items-center gap-1.5 overflow-y-auto overflow-x-hidden no-scrollbar px-1.5 pb-3">
          <div className="group/rail relative">
            <button
              type="button"
              onClick={onGoHome}
              aria-label="Home"
              title="Home"
              className={`flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                viewMode === "hub"
                  ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Home className="h-4 w-4" />
            </button>
            <RailTooltip label="Home" />
          </div>

          <div className="my-1 h-px w-6 bg-[var(--border-hairline)]" />

          {workspaces.map((ws) => {
            const active = ws.id === activeWorkspaceId && viewMode === "thread";
            const isRunning = runningWorkspaceIds.has(ws.id);
            const wsReviewCount = reviewCountByWorkspace.get(ws.id) ?? 0;
            return (
              <div key={ws.id} className="group/rail relative">
                <button
                  type="button"
                  onClick={() => onSelectWorkspace(ws.id)}
                  aria-label={wsReviewCount > 0 ? `${ws.name} (${wsReviewCount} to review)` : ws.name}
                  title={wsReviewCount > 0 ? `${ws.name} · ${wsReviewCount} to review` : ws.name}
                  className={`relative flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                    active
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      : "hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-semibold ${
                      active
                        ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                        : "bg-[var(--bg-card)] text-[var(--text-muted)]"
                    }`}
                  >
                    {ws.name.slice(0, 1).toUpperCase()}
                  </span>
                  {isRunning ? (
                    <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-sidebar)]" />
                  ) : wsReviewCount > 0 ? (
                    <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-sidebar)]" />
                  ) : null}
                </button>
                <RailTooltip label={wsReviewCount > 0 ? `${ws.name} (${wsReviewCount} to review)` : ws.name} />
              </div>
            );
          })}

          {railGroups.map((group) => (
            <div key={group.id} role="group" aria-label={group.label} className="flex flex-col items-center gap-1.5">
              <div className="my-1 h-px w-6 bg-[var(--border-hairline)]" />
              {group.rows.map((row) => {
                const t = row.thread;
                const active = t.id === activeThreadId && viewMode === "thread";
                const label = railLabel(row);
                const run = allGroups.running.get(t.id);
                return (
                  <div key={t.id} className="group/rail relative">
                    <button
                      type="button"
                      onClick={() => onSelectThread(t)}
                      aria-label={label}
                      aria-current={active ? "page" : undefined}
                      title={label}
                      className={`relative flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                        active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {run ? (
                        <MascotSprite
                          state={describeSidebarRun(run).mood}
                          size={24}
                          mode={active ? "still" : "mini"}
                          disableBoop
                        />
                      ) : row.state === "asks" ? (
                        <>
                          <span aria-hidden className="text-[13px] font-semibold text-[var(--status-warn)]">?</span>
                          <span aria-hidden className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--status-warn)] ring-2 ring-[var(--bg-sidebar)]" />
                        </>
                      ) : (
                        <StateGlyph row={row} size={16} />
                      )}
                      {row.progress && (
                        <span className="absolute -bottom-0.5 right-0 rounded-[4px] bg-[var(--bg-sidebar)] px-0.5 font-mono text-[9px] leading-[11px] tabular-nums text-[var(--text-muted)]">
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

        {/* Bottom controls: Search (⌘K) + Theme */}
        <div className="safe-pb flex flex-col items-center gap-1 pt-2">
          <div className="group/rail relative">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="Search or jump to (⌘K)"
              title="Search or jump to (⌘K)"
              className="btn-icon h-9 w-9"
            >
              <Search className="h-4 w-4" />
            </button>
            <RailTooltip label="Search or jump to (⌘K)" />
          </div>
          <div className="group/rail relative">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              title={theme === "dark" ? "Light theme" : "Dark theme"}
              className="btn-icon h-9 w-9"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <RailTooltip label={theme === "dark" ? "Light theme" : "Dark theme"} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[var(--bg-sidebar)]">
      {/* Brand + search */}
      <div className="px-3 pb-2 pt-3">
        <div className="flex h-9 items-center gap-2.5 pl-1.5">
          <img src="/icon.svg" alt="" className="h-6 w-6 shrink-0 rounded-[7px]" />
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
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
          className="mt-2 flex min-h-[44px] w-full items-center gap-2 rounded-[10px] bg-[var(--bg-card)] px-2.5 text-[13px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] lg:h-9 lg:min-h-0"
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
            <Home className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            Home
          </button>
        </nav>

        {/* Projects */}
        <section>
          <div className="eyebrow px-2.5 pb-1.5">Projects</div>
          <div className="space-y-0.5">
            {workspaces.map((ws) => {
              const active = ws.id === activeWorkspaceId && viewMode === "thread";
              const wsReviewCount = reviewCountByWorkspace.get(ws.id) ?? 0;
              return (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => onSelectWorkspace(ws.id)}
                  className={rowClass(active)}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10.5px] font-semibold ${
                      active
                        ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                        : "bg-[var(--bg-card)] text-[var(--text-muted)]"
                    }`}
                  >
                    {ws.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{ws.name}</span>
                  {runningWorkspaceIds.has(ws.id) && (
                    <span
                      className="dot animate-pulse bg-[var(--accent)]"
                      title="Agent actively running in this workspace"
                    />
                  )}
                  {ws.pendingGrokCount > 0 && (
                    <span className="dot bg-[var(--status-warn)]" title={`${ws.pendingGrokCount} Grok replies pending`} />
                  )}
                  {wsReviewCount > 0 && (
                    <span
                      className="inline-flex items-center gap-0.5 font-mono text-[11px] text-[var(--accent-fg)]"
                      title={`${wsReviewCount} ${wsReviewCount === 1 ? "proposal" : "proposals"} to review`}
                    >
                      <Sparkles className="h-3 w-3" aria-hidden />
                      {wsReviewCount}
                    </span>
                  )}
                  {ws.gitChangedCount > 0 ? (
                    <span className="font-mono text-[11px] text-[var(--text-subtle)]" title="Uncommitted changes">
                      {ws.gitChangedCount}
                    </span>
                  ) : (ws.unmergedWorktreeCount ?? 0) > 0 ? (
                    <span
                      className="inline-flex items-center gap-0.5 font-mono text-[11px] text-[var(--status-ok)]"
                      title={`${ws.unmergedWorktreeCount} branch ready to merge`}
                    >
                      <GitMerge className="h-3 w-3" />
                      {ws.unmergedWorktreeCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>

        {/* Threads, status first (ADR 0038): Needs you, Working, Done, Earlier */}
        <section aria-label={threadsHeading}>
          <div className="flex items-center justify-between pb-1.5 pl-2.5 pr-1">
            <h2 className="eyebrow truncate">{threadsHeading}</h2>
            <button
              type="button"
              onClick={() => onNewThread(defaultNewThreadWsId)}
              title="New thread"
              aria-label="New thread"
              className="btn-icon btn-icon-sm !h-7 !w-7"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {groups.length === 0 ? (
            <button
              type="button"
              onClick={() => onNewThread(defaultNewThreadWsId)}
              className="min-h-[44px] w-full rounded-[10px] px-2.5 py-2 text-left text-[13px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] lg:min-h-0"
            >
              Start the first thread
            </button>
          ) : (
            <SidebarThreadList
              groups={groups}
              activeThreadId={activeThreadId}
              isThreadView={viewMode === "thread"}
              onSelectThread={onSelectThread}
              onDeleteThread={onDeleteThread}
              onRenameThread={onRenameThread}
            />
          )}
        </section>
        </div>
      </div>

      {/* Identity + theme */}
      <div className="safe-pb flex items-center justify-between gap-2 px-3 pt-2">
        <div className="flex min-w-0 items-center gap-2 px-1.5 text-[12px] text-[var(--text-muted)]">
          <span
            className={`dot ${identity?.authenticated ? "bg-[var(--status-ok)]" : "bg-[var(--status-warn)]"}`}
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
