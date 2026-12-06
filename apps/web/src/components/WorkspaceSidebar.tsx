import { Home, Moon, Plus, Search, Sun, Trash2 } from "lucide-react";
import type {
  AuthIdentity,
  RunSnapshot,
  ThreadRecord,
  WorkspaceWithMeta
} from "../types.ts";
import { formatRelativeTime, getAgentVisual } from "../utils/format.ts";

interface WorkspaceSidebarProps {
  workspaces: WorkspaceWithMeta[];
  threads: ThreadRecord[];
  activeRuns?: RunSnapshot[];
  activeWorkspaceId: string;
  activeThreadId: string | null;
  viewMode: "hub" | "thread";
  identity: AuthIdentity | null;
  theme: "dark" | "light";
  onGoHome: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectThread: (thread: ThreadRecord) => void;
  onNewThread: (workspaceId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onToggleTheme: () => void;
  onOpenCommandPalette: () => void;
}

function rowClass(active: boolean): string {
  return `relative flex w-full min-h-[36px] items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] transition-colors ${
    active
      ? "bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium"
      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
  }`;
}

export function WorkspaceSidebar({
  workspaces,
  threads,
  activeRuns = [],
  activeWorkspaceId,
  activeThreadId,
  viewMode,
  identity,
  theme,
  onGoHome,
  onSelectWorkspace,
  onSelectThread,
  onNewThread,
  onDeleteThread,
  onToggleTheme,
  onOpenCommandPalette
}: WorkspaceSidebarProps) {
  const workspaceThreads = threads.filter((t) => t.workspaceId === activeWorkspaceId);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);
  const runningByThreadId = new Map<string, RunSnapshot>();
  const runningWorkspaceIds = new Set<string>();
  for (const run of activeRuns) {
    if (run.status !== "running") continue;
    if (run.workspaceId) runningWorkspaceIds.add(run.workspaceId);
    if (run.threadId) runningByThreadId.set(run.threadId, run);
  }

  return (
    <div className="flex h-full flex-col bg-[var(--bg-sidebar)]">
      {/* Brand + search */}
      <div className="px-3 pb-2 pt-3">
        <div className="flex h-9 items-center gap-2.5 px-1.5">
          <img src="/icon.svg" alt="" className="h-6 w-6 rounded-[7px]" />
          <span className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            Luka Hub
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="mt-2 flex h-9 w-full items-center gap-2 rounded-[10px] bg-[var(--bg-card)] px-2.5 text-[13px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)]"
        >
          <Search className="h-4 w-4" />
          <span className="flex-1 text-left">Search or jump to…</span>
          <span className="kbd hidden lg:inline-flex !bg-transparent">⌘K</span>
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto thin-scroll px-3 pb-4 pt-1">
        <nav className="space-y-0.5">
          <button type="button" onClick={onGoHome} className={rowClass(viewMode === "hub")}>
            <Home className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            Home
          </button>
        </nav>

        {/* Companies */}
        <section>
          <div className="eyebrow px-2.5 pb-1.5">Companies</div>
          <div className="space-y-0.5">
            {workspaces.map((ws) => {
              const active = ws.id === activeWorkspaceId && viewMode === "thread";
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
                  {ws.gitChangedCount > 0 && (
                    <span className="font-mono text-[11px] text-[var(--text-subtle)]" title="Uncommitted changes">
                      {ws.gitChangedCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Threads in active company */}
        <section>
          <div className="flex items-center justify-between pb-1.5 pl-2.5 pr-1">
            <span className="eyebrow truncate">
              {activeWorkspace ? `${activeWorkspace.name} threads` : "Threads"}
            </span>
            <button
              type="button"
              onClick={() => onNewThread(activeWorkspaceId)}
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
              onClick={() => onNewThread(activeWorkspaceId)}
              className="w-full rounded-[10px] px-2.5 py-2 text-left text-[13px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              Start the first thread
            </button>
          ) : (
            <div className="space-y-0.5">
              {workspaceThreads.map((t) => {
                const active = t.id === activeThreadId && viewMode === "thread";
                const running = runningByThreadId.get(t.id);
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
                      className="min-w-0 flex-1 py-2 pl-2.5 pr-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        {running && (
                          <span
                            className="dot shrink-0 animate-pulse bg-[var(--accent)]"
                            title={`${getAgentVisual(running.agent).shortName} is running`}
                          />
                        )}
                        <span
                          className={`min-w-0 flex-1 truncate text-[13.5px] ${
                            active ? "font-medium text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
                          }`}
                        >
                          {t.title}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[var(--text-subtle)]">
                        {running && (
                          <>
                            <span className="font-medium text-[var(--accent-fg)]">
                              {getAgentVisual(running.agent).shortName} running
                            </span>
                            <span>·</span>
                          </>
                        )}
                        {t.mode === "edit" && <span className="text-[var(--accent-fg)]">Edit</span>}
                        {t.mode === "edit" && <span>·</span>}
                        <span>{formatRelativeTime(t.updatedAt)}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteThread(t.id)}
                      aria-label={`Delete thread ${t.title}`}
                      className="btn-icon btn-icon-sm mr-1 opacity-0 hover:!text-[var(--status-err)] focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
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
