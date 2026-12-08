import {
  Check,
  ChevronsLeft,
  ChevronsRight,
  GitMerge,
  Home,
  Loader2,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
  Trash2
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
  AuthIdentity,
  MascotState,
  PendingReviewSummary,
  RunSnapshot,
  ThreadRecord,
  WorkspaceWithMeta
} from "../types.ts";
import { formatRelativeTime } from "../utils/format.ts";
import { deriveMascotMood } from "../utils/mascot.ts";
import { usePullToRefresh } from "../utils/pullToRefresh.ts";
import { formatPendingReviewHeadline } from "../utils/resumableThreads.ts";
import { MascotSprite } from "./MascotSprite.tsx";

interface WorkspaceSidebarProps {
  workspaces: WorkspaceWithMeta[];
  threads: ThreadRecord[];
  activeRuns?: RunSnapshot[];
  unreadDoneThreadIds?: ReadonlySet<string>;
  needsYouThreadIds?: ReadonlySet<string>;
  unseenUpdates?: ReadonlyArray<{ threadId: string; kind: "review" | "stopped"; headline: string }>;
  pendingReviewItems?: ReadonlyArray<PendingReviewSummary>;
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

function SidebarElapsed({ startedAt }: { startedAt: string }) {
  const [sec, setSec] = useState(() => {
    const t = Date.parse(startedAt);
    return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 1000)) : 0;
  });
  useEffect(() => {
    const base = Date.parse(startedAt);
    if (!Number.isFinite(base)) return;
    const tick = () => setSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const label = sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return (
    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-subtle)]">
      {label}
    </span>
  );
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
  onToggleTheme,
  onOpenCommandPalette,
  onRefresh
}: WorkspaceSidebarProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const listRef = useRef<HTMLDivElement>(null);
  const pull = usePullToRefresh(listRef, collapsed ? undefined : onRefresh);
  const workspaceThreads =
    viewMode === "hub"
      ? threads.slice(0, 12)
      : threads.filter((t) => t.workspaceId === activeWorkspaceId);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);
  const defaultNewThreadWsId =
    viewMode === "hub"
      ? (workspaces.find((w) => w.kind === "repo")?.id ?? activeWorkspaceId)
      : activeWorkspaceId;
  const runningByThreadId = new Map<string, RunSnapshot>();
  const runningWorkspaceIds = new Set<string>();
  const unseenByThreadId = new Map<string, { kind: "review" | "stopped"; headline: string }>();
  for (const update of unseenUpdates ?? []) unseenByThreadId.set(update.threadId, update);
  const reviewCountByWorkspace = new Map<string, number>();
  const reviewItemsByThread = new Map<string, PendingReviewSummary[]>();
  for (const item of pendingReviewItems ?? []) {
    reviewCountByWorkspace.set(item.workspaceId, (reviewCountByWorkspace.get(item.workspaceId) ?? 0) + 1);
    if (item.threadId) {
      const list = reviewItemsByThread.get(item.threadId) ?? [];
      list.push(item);
      reviewItemsByThread.set(item.threadId, list);
    }
  }
  for (const run of activeRuns) {
    if (run.status !== "running") continue;
    if (run.workspaceId) runningWorkspaceIds.add(run.workspaceId);
    if (run.threadId) runningByThreadId.set(run.threadId, run);
  }

  if (collapsed) {
    const runningThreads = threads.filter((t) => runningByThreadId.has(t.id));
    const needsYouThreads = threads.filter((t) => !runningByThreadId.has(t.id) && needsYouThreadIds?.has(t.id));
    const finishedUnreadThreads = threads.filter(
      (t) => !runningByThreadId.has(t.id) && !needsYouThreadIds?.has(t.id) && (
        unreadDoneThreadIds?.has(t.id) || unseenByThreadId.has(t.id)
      )
    );
    const reviewThreads = threads.filter(
      (t) =>
        !runningByThreadId.has(t.id) &&
        !needsYouThreadIds?.has(t.id) &&
        !unreadDoneThreadIds?.has(t.id) &&
        !unseenByThreadId.has(t.id) &&
        reviewItemsByThread.has(t.id)
    );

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

          {needsYouThreads.map((t) => {
            const active = t.id === activeThreadId && viewMode === "thread";
            return (
              <div key={`need-${t.id}`} className="group/rail relative">
                <button
                  type="button"
                  onClick={() => onSelectThread(t)}
                  aria-label={`${t.title} (Needs you)`}
                  title={`${t.title} · Needs you`}
                  className={`relative flex h-9 w-9 items-center justify-center rounded-[10px] text-[13px] font-semibold text-[var(--status-warn)] transition-colors ${
                    active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  ?
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--status-warn)] ring-2 ring-[var(--bg-sidebar)]" />
                </button>
                <RailTooltip label={`${t.title} (Needs you)`} />
              </div>
            );
          })}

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

          {(runningThreads.length > 0 || finishedUnreadThreads.length > 0 || reviewThreads.length > 0) && (
            <>
              <div className="my-1 h-px w-6 bg-[var(--border-hairline)]" />
              {runningThreads.map((t) => {
                const active = t.id === activeThreadId && viewMode === "thread";
                const run = runningByThreadId.get(t.id);
                const info = run ? describeSidebarRun(run) : { mood: "thinking" as MascotState, line: "Working" };
                return (
                  <div key={t.id} className="group/rail relative">
                    <button
                      type="button"
                      onClick={() => onSelectThread(t)}
                      aria-label={`${t.title}: ${info.line}`}
                      title={`${t.title} · ${info.line}`}
                      className={`relative flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                        active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <MascotSprite
                        state={info.mood}
                        size={24}
                        mode={active ? "still" : "mini"}
                        disableBoop
                      />
                      <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-sidebar)]" />
                    </button>
                    <RailTooltip label={`${t.title}: ${info.line}`} />
                  </div>
                );
              })}

              {reviewThreads.map((t) => {
                const active = t.id === activeThreadId && viewMode === "thread";
                const items = reviewItemsByThread.get(t.id) ?? [];
                const label = `${t.title}: ${formatPendingReviewHeadline(items)}`;
                return (
                  <div key={`rev-${t.id}`} className="group/rail relative">
                    <button
                      type="button"
                      onClick={() => onSelectThread(t)}
                      aria-label={label}
                      title={label}
                      className={`relative flex h-9 w-9 items-center justify-center rounded-[10px] text-[var(--accent-fg)] transition-colors ${
                        active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <Sparkles className="h-4 w-4" />
                      <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-sidebar)]" />
                    </button>
                    <RailTooltip label={label} />
                  </div>
                );
              })}

              {finishedUnreadThreads.map((t) => {
                const active = t.id === activeThreadId && viewMode === "thread";
                const unseen = unseenByThreadId.get(t.id);
                const stopped = unseen?.kind === "stopped";
                const label = unseen?.headline
                  ? `${t.title}: ${unseen.headline}`
                  : `${t.title} (finished)`;
                return (
                  <div key={t.id} className="group/rail relative">
                    <button
                      type="button"
                      onClick={() => onSelectThread(t)}
                      aria-label={label}
                      title={label}
                      className={`relative flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                        active
                          ? "bg-[var(--bg-hover)] text-[var(--status-ok)]"
                          : stopped
                            ? "text-[var(--status-err)] hover:bg-[var(--bg-hover)]"
                            : "text-[var(--status-ok)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {stopped ? "!" : <Check className="h-4 w-4" />}
                      <span className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-sidebar)] ${
                        stopped ? "bg-[var(--status-err)]" : "bg-[var(--status-ok)]"
                      }`} />
                    </button>
                    <RailTooltip label={label} />
                  </div>
                );
              })}
            </>
          )}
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

        {/* Threads in active project or recent across all projects */}
        <section>
          <div className="flex items-center justify-between pb-1.5 pl-2.5 pr-1">
            <span className="eyebrow truncate">
              {viewMode === "hub"
                ? "Recent threads"
                : activeWorkspace
                  ? `${activeWorkspace.name} threads`
                  : "Threads"}
            </span>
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

          {workspaceThreads.length === 0 ? (
            <button
              type="button"
              onClick={() => onNewThread(defaultNewThreadWsId)}
              className="min-h-[44px] w-full rounded-[10px] px-2.5 py-2 text-left text-[13px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] lg:min-h-0"
            >
              Start the first thread
            </button>
          ) : (
            <div className="space-y-0.5">
              {workspaceThreads.map((t) => {
                const active = t.id === activeThreadId && viewMode === "thread";
                const running = runningByThreadId.get(t.id);
                const runInfo = running ? describeSidebarRun(running) : null;
                const needsYou = !running && Boolean(needsYouThreadIds?.has(t.id));
                const unseen = !running && !needsYou ? unseenByThreadId.get(t.id) : undefined;
                const unreadDone = !running && !needsYou && !unseen && unreadDoneThreadIds?.has(t.id);
                const threadReviews = !running && !needsYou ? reviewItemsByThread.get(t.id) : undefined;
                const reviewHeadline =
                  !unseen && !unreadDone && threadReviews?.length
                    ? formatPendingReviewHeadline(threadReviews)
                    : "";
                return (
                  <div
                    key={t.id}
                    className={`group flex items-center rounded-[10px] transition-colors ${
                      active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectThread(t)}
                      className="min-h-[44px] min-w-0 flex-1 py-2 pl-2.5 pr-1 text-left lg:min-h-0"
                    >
                      <div className="flex items-center gap-1.5">
                        {running && runInfo && (
                          <span className="shrink-0" title={runInfo.line}>
                            <MascotSprite
                              state={runInfo.mood}
                              size={22}
                              mode={active ? "still" : "mini"}
                              disableBoop
                            />
                          </span>
                        )}
                        {unreadDone && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                        )}
                        {unseen?.kind === "review" && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                        )}
                        <span
                          className={`min-w-0 flex-1 truncate text-[13.5px] ${
                            active ? "font-medium text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
                          }`}
                        >
                          {t.title}
                        </span>
                        {needsYou && (
                          <span className="shrink-0 rounded-full bg-[var(--status-warn)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-warn)]">
                            Needs you
                          </span>
                        )}
                        {unseen?.kind === "stopped" && (
                          <span className="shrink-0 rounded-full bg-[var(--status-err)]/12 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-err)]">
                            Stopped
                          </span>
                        )}
                        {(unreadDone || unseen?.kind === "review") && (
                          <span className="dot shrink-0 bg-[var(--status-ok)]" title="Finished" />
                        )}
                        {threadReviews && threadReviews.length > 0 && (
                          <span
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-fg)]"
                            title={`${threadReviews.length} to review`}
                          >
                            <Sparkles className="h-2.5 w-2.5" aria-hidden />
                            {threadReviews.length}
                          </span>
                        )}
                      </div>
                      {running && runInfo ? (
                        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-muted)]">
                          <span className="min-w-0 flex-1 truncate" title={runInfo.line}>
                            {runInfo.line}
                          </span>
                          <SidebarElapsed startedAt={running.startedAt} />
                        </div>
                      ) : unseen ? (
                        <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-secondary)]" title={unseen.headline}>
                          {unseen.headline}
                        </div>
                      ) : reviewHeadline ? (
                        <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-secondary)]" title={reviewHeadline}>
                          {reviewHeadline}
                        </div>
                      ) : (
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[var(--text-subtle)]">
                          {t.mode === "edit" && <span className="text-[var(--accent-fg)]">Edit</span>}
                          {t.mode === "edit" && <span>·</span>}
                          <span>{formatRelativeTime(t.updatedAt)}</span>
                        </div>
                      )}
                    </button>
                    {confirmDeleteId === t.id ? (
                      <div className="mr-1 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteThread(t.id);
                          }}
                          aria-label={`Confirm delete thread ${t.title}`}
                          className="min-h-[32px] rounded-md bg-[var(--diff-del-bg)] px-2 text-[11px] font-medium text-[var(--status-err)] hover:opacity-90"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          aria-label="Cancel delete"
                          className="min-h-[32px] rounded-md px-1.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-active)]"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(t.id)}
                        aria-label={`Delete thread ${t.title}`}
                        className="btn-icon btn-icon-sm mr-1 opacity-0 hover:!text-[var(--status-err)] focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-60"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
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
