import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock3,
  FolderCog,
  GitBranch,
  GitMerge,
  Plus,
  RefreshCw,
  Sparkles,
  UploadCloud
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  AccountSnapshot,
  AgentTelemetry,
  AutoRunState,
  BrainSyncResult,
  BrainSyncStatus,
  DiscoveredRepo,
  PendingReviewSummary,
  ThreadRecord,
  WorkspaceRolePaths,
  WorkspaceWithMeta
} from "../types.ts";
import { formatRelativeTime } from "../utils/format.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { ProjectCards } from "./ProjectCards.tsx";
import { HubUpdateCard } from "./HubUpdateCard.tsx";
import { MorningBriefCard } from "./MorningBriefCard.tsx";
import { StartProjectCard } from "./StartProjectCard.tsx";
import type { ResumableThread, ResumeReason } from "../utils/resumableThreads.ts";

interface CompanyHubProps {
  workspaces: WorkspaceWithMeta[];
  discovered: DiscoveredRepo[];
  threads: ThreadRecord[];
  resumableThreads: ResumableThread[];
  pendingReviewItems?: PendingReviewSummary[];
  openedBriefDate: string | null;
  onBriefVerdictSaved: (message: string) => void;
  onResumeThread: (thread: ThreadRecord, reason: ResumeReason, focusConversation: boolean) => void;
  onReviewWorktree?: (thread: ThreadRecord) => void;
  onReviewProposals?: (scope: { workspaceId: string; threadId?: string | null }) => void;
  brainSyncStatus: BrainSyncStatus | null;
  brainSyncBusy: boolean;
  lastBrainSyncResult: BrainSyncResult | null;
  onSyncBrain: (action: "pull" | "push" | "sync", confirmPush?: boolean) => Promise<void>;
  onOpenWorkspace: (workspaceId: string) => void;
  onNewThread: (workspaceId: string) => void;
  onRegisterRepo: (repo: DiscoveredRepo) => Promise<void>;
  /** Day one: creates a project from an intention and opens its kickoff thread. Rejects with a readable message. */
  onStartProject: (intention: string, name?: string, defaultAgent?: string) => Promise<void>;
  agents?: AgentTelemetry[];
  accounts?: AccountSnapshot[] | null;
  /** Saves a repo's file map (ADR 0014); null resets it to the preset or hub conventions. */
  onSaveRoles: (workspaceId: string, roles: WorkspaceRolePaths | null) => Promise<void>;
  onOpenBrainTab: () => void;
  autoRunState?: AutoRunState | null;
  onOpenAutoRuns?: () => void;
}

const VISIBLE_RESUMABLE_THREADS = 4;

const ROLE_FIELDS: Array<{ key: keyof WorkspaceRolePaths; label: string; placeholder: string }> = [
  { key: "state", label: "State", placeholder: "STATE.md" },
  { key: "handoff", label: "Handoff", placeholder: "Not set" },
  { key: "decisions", label: "Decisions", placeholder: "docs/decisions" },
  { key: "lessons", label: "Lessons", placeholder: "docs/lessons" }
];

const ROLES_SOURCE_LABEL: Record<string, string> = {
  saved: "Saved",
  preset: "Preset",
  default: "Hub defaults"
};

/** Inline editor for where a repo keeps its state, handoff, decisions and lessons. */
function RoleMapForm({
  workspace,
  onSave,
  onClose
}: {
  workspace: WorkspaceWithMeta;
  onSave: (roles: WorkspaceRolePaths | null) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Record<keyof WorkspaceRolePaths, string>>({
    state: workspace.roles?.state ?? "",
    handoff: workspace.roles?.handoff ?? "",
    decisions: workspace.roles?.decisions ?? "",
    lessons: workspace.roles?.lessons ?? ""
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(roles: WorkspaceRolePaths | null) {
    setSaving(true);
    setError(null);
    try {
      await onSave(roles);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save file map");
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void run({
      state: draft.state.trim(),
      handoff: draft.handoff.trim() || null,
      decisions: draft.decisions.trim(),
      lessons: draft.lessons.trim()
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-2.5 border-t border-[var(--border-hairline)] px-4 py-3.5 anim-rise"
    >
      <p className="text-[12.5px] text-[var(--text-muted)]">
        Where this repo keeps its loop, relative to the repo root. A file (<span className="font-mono">.md</span>)
        or a folder of records. {ROLES_SOURCE_LABEL[workspace.rolesSource ?? "default"]}.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {ROLE_FIELDS.map((field) => (
          <label key={field.key} className="block text-[12px] text-[var(--text-secondary)]">
            {field.label}
            <FieldWithCopy value={draft[field.key]} label={field.label} className="mt-1">
              <input
                value={draft[field.key]}
                onChange={(e) => setDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                placeholder={field.placeholder}
                className="field pr-9 font-mono text-[12.5px]"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </FieldWithCopy>
          </label>
        ))}
      </div>
      {error && <p className="text-[12.5px] text-[var(--status-err)]">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {workspace.rolesSource === "saved" && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void run(null)}
            className="btn btn-ghost btn-sm mr-auto min-h-[44px] sm:min-h-0"
          >
            Reset
          </button>
        )}
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0">
          Cancel
        </button>
        <button type="submit" disabled={saving} className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Good night";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export function CompanyHub({
  workspaces,
  discovered,
  threads,
  resumableThreads,
  pendingReviewItems = [],
  onResumeThread,
  onReviewWorktree,
  onReviewProposals,
  openedBriefDate,
  onBriefVerdictSaved,
  brainSyncStatus,
  brainSyncBusy,
  lastBrainSyncResult,
  onSyncBrain,
  onOpenWorkspace,
  onNewThread,
  onRegisterRepo,
  onStartProject,
  agents = [],
  accounts = null,
  onSaveRoles,
  onOpenBrainTab,
  autoRunState,
  onOpenAutoRuns
}: CompanyHubProps) {
  const [showAllResumable, setShowAllResumable] = useState(false);
  const [inboxFilter, setInboxFilter] = useState<"all" | "needs-you" | "reviews" | "auto-runs">("all");
  const [selectedInboxIdx, setSelectedInboxIdx] = useState(0);
  const [registeringPath, setRegisteringPath] = useState<string | null>(null);
  const [confirmingPush, setConfirmingPush] = useState(false);
  const [showDiscovered, setShowDiscovered] = useState(false);
  const [startingProject, setStartingProject] = useState(false);
  const [editingRolesId, setEditingRolesId] = useState<string | null>(null);

  const globalWs = workspaces.find((w) => w.id === "global");
  const repoWorkspaces = workspaces.filter((w) => w.kind === "repo");
  const unregistered = discovered.filter((d) => !d.registered);
  const reviewCountByWorkspace = new Map<string, number>();
  for (const item of pendingReviewItems) {
    reviewCountByWorkspace.set(item.workspaceId, (reviewCountByWorkspace.get(item.workspaceId) ?? 0) + 1);
  }
  const autoRunAttentionRuns = useMemo(
    () => (autoRunState?.runs ?? []).filter((r) => r.needsYou || r.status === "running"),
    [autoRunState]
  );

  const filteredResumable = useMemo(() => {
    if (inboxFilter === "all") return resumableThreads;
    if (inboxFilter === "needs-you") {
      return resumableThreads.filter((r) => r.reason === "Needs reply" || r.reason === "Stopped" || r.reason === "Ready to merge");
    }
    if (inboxFilter === "reviews") {
      return resumableThreads.filter((r) => r.reason === "Needs review" || (r.reviewCount ?? 0) > 0 || r.reason === "Uncommitted");
    }
    return [];
  }, [inboxFilter, resumableThreads]);

  useEffect(() => {
    setSelectedInboxIdx(0);
  }, [inboxFilter]);

  useEffect(() => {
    const visibleItems = showAllResumable ? filteredResumable : filteredResumable.slice(0, VISIBLE_RESUMABLE_THREADS);
    if (visibleItems.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        setSelectedInboxIdx((idx) => Math.min(visibleItems.length - 1, idx + 1));
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        setSelectedInboxIdx((idx) => Math.max(0, idx - 1));
      } else if (e.key === "1") {
        const picked = visibleItems[selectedInboxIdx];
        if (!picked) return;
        e.preventDefault();
        onResumeThread(picked.thread, picked.reason, true);
      } else if (e.key === "2") {
        const picked = visibleItems[selectedInboxIdx];
        if (!picked) return;
        if (picked.worktree && onReviewWorktree) {
          e.preventDefault();
          onReviewWorktree(picked.thread);
        } else if ((picked.reviewCount ?? 0) > 0 && onReviewProposals) {
          e.preventDefault();
          onReviewProposals({ workspaceId: picked.thread.workspaceId, threadId: picked.thread.id });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredResumable, onResumeThread, onReviewProposals, onReviewWorktree, selectedInboxIdx, showAllResumable]);

  const latestThreadFor = (wsId: string) =>
    threads.find((t) => t.workspaceId === wsId) ?? null;

  const canPush =
    Boolean(brainSyncStatus?.remoteConfigured) &&
    Boolean(brainSyncStatus?.remoteOwnerAllowed) &&
    ((brainSyncStatus?.ahead ?? 0) > 0 ||
      Boolean(lastBrainSyncResult?.pushSkippedReason?.includes("confirmPush")));

  const showSyncStrip =
    canPush || Boolean(lastBrainSyncResult) || (brainSyncStatus?.blockedNonMarkdown.length ?? 0) > 0;

  const brainMeta = [
    `${globalWs?.summary.decisionsCount ?? 0} decisions`,
    `${globalWs?.summary.lessonsCount ?? 0} lessons`,
    `${globalWs?.summary.ideasCount ?? 0} ideas`,
    `${globalWs?.summary.openQuestionsCount ?? 0} open questions`
  ];
  if (brainSyncStatus) {
    brainMeta.push(
      brainSyncStatus.isGitRepo
        ? brainSyncStatus.markdownChanges.length > 0
          ? `${brainSyncStatus.markdownChanges.length} unsynced`
          : "synced"
        : "not a git repo"
    );
  }

  return (
    <div className="flex-1 overflow-y-auto thin-scroll">
      <div className="mx-auto max-w-3xl space-y-10 px-5 pb-16 pt-8 sm:px-8 sm:pt-14 anim-rise">
        <header>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[var(--text-primary)] sm:text-[30px]">
            {greeting()}, Luka
          </h1>
          <p className="mt-1.5 text-[14px] text-[var(--text-muted)]">
            {repoWorkspaces.length} {repoWorkspaces.length === 1 ? "project" : "projects"} · {threads.length}{" "}
            {threads.length === 1 ? "thread" : "threads"}
          </p>
        </header>

        {/* Day one: nothing to resume yet, so the first thing offered is turning an intention into work. */}
        {repoWorkspaces.length === 0 && (
          <StartProjectCard prominent agents={agents} accounts={accounts} onStart={onStartProject} />
        )}

        {/* ADR 0024: the 07:15 morning brief, while it waits for a verdict. */}
        <MorningBriefCard className="" openedDate={openedBriefDate} onVerdictSaved={onBriefVerdictSaved} />

        {/* ADR 0045: each project's proposals, waiting for Go, Later or Never. */}
        <ProjectCards />

        {/* ADR 0028: what auto-runs merged since this version, live in one tap. */}
        <HubUpdateCard />

        {(resumableThreads.length > 0 || autoRunAttentionRuns.length > 0) && (
          <section aria-labelledby="resume-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
              <h2 id="resume-heading" className="text-[13px] font-semibold text-[var(--text-primary)]">
                Inbox
              </h2>
              <div role="tablist" aria-label="Filter inbox" className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: "all", label: "All", count: resumableThreads.length },
                    {
                      id: "needs-you",
                      label: "Needs you",
                      count: resumableThreads.filter((r) => r.reason === "Needs reply" || r.reason === "Stopped" || r.reason === "Ready to merge").length
                    },
                    {
                      id: "reviews",
                      label: "Reviews",
                      count: resumableThreads.filter((r) => r.reason === "Needs review" || (r.reviewCount ?? 0) > 0 || r.reason === "Uncommitted").length
                    },
                    { id: "auto-runs", label: "Auto-runs", count: autoRunAttentionRuns.length }
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={inboxFilter === f.id}
                    onClick={() => setInboxFilter(f.id)}
                    className={`min-h-[30px] rounded-full px-2.5 text-[12px] font-medium transition-colors ${
                      inboxFilter === f.id
                        ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                        : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {f.label}
                    {f.count > 0 ? ` · ${f.count}` : ""}
                  </button>
                ))}
              </div>
            </div>
            {inboxFilter === "auto-runs" ? (
              autoRunAttentionRuns.length === 0 ? (
                <p className="rounded-2xl bg-[var(--bg-surface)] px-4 py-5 text-[13px] text-[var(--text-muted)] hairline">
                  No active or pending auto-runs right now.
                </p>
              ) : (
                <ul className="rounded-2xl bg-[var(--bg-surface)] hairline divide-y divide-[var(--border-hairline)]">
                  {autoRunAttentionRuns.map((run) => (
                    <li key={run.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                          A{run.slot} · {run.title || run.finding?.title || run.claim?.topic || run.id}
                        </div>
                        <div className="truncate text-[12px] text-[var(--text-muted)]">
                          {run.now?.text || run.notice || run.status}
                        </div>
                      </div>
                      {onOpenAutoRuns && (
                        <button type="button" onClick={onOpenAutoRuns} className="btn btn-sm shrink-0">
                          Inspect
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )
            ) : filteredResumable.length === 0 ? (
              <p className="rounded-2xl bg-[var(--bg-surface)] px-4 py-5 text-[13px] text-[var(--text-muted)] hairline">
                Nothing in this filter.
              </p>
            ) : (
              <>
                <ul className="rounded-2xl bg-[var(--bg-surface)] hairline divide-y divide-[var(--border-hairline)]">
                  {(showAllResumable ? filteredResumable : filteredResumable.slice(0, VISIBLE_RESUMABLE_THREADS)).map(({ thread, reason, headline, worktree, reviewCount, reviewHeadline }, idx) => (
                    <li
                      key={thread.id}
                      className={`flex items-center gap-1 pr-1.5 first:rounded-t-2xl last:rounded-b-2xl sm:pr-2 ${
                        idx === selectedInboxIdx && filteredResumable.length > 1 ? "ring-1 ring-inset ring-[var(--accent)]/40" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(event) => onResumeThread(thread, reason, event.detail === 0)}
                        aria-label={[thread.title, reason, headline].filter(Boolean).join(". ")}
                        className="flex min-h-[52px] min-w-0 flex-1 items-center gap-2 rounded-[inherit] py-2.5 pl-3 pr-1.5 text-left outline-offset-[-2px] transition-colors hover:bg-[var(--bg-hover)] sm:gap-3 sm:pl-4 sm:pr-2"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium text-[var(--text-primary)]">
                            {thread.title}
                          </span>
                          <span className="block truncate text-[12px] text-[var(--text-muted)]">
                            {workspaces.find((ws) => ws.id === thread.workspaceId)?.name ?? thread.workspaceId}
                            {reason === "Needs review" && worktree
                              ? worktree.changedCount > 0
                                ? ` · ${worktree.changedCount} changed`
                                : ` · ${worktree.aheadCommits} to merge`
                              : reason !== "Needs review" && worktree && (reviewCount ?? 0) > 0
                                ? ` · ${reviewCount} to review`
                                : ""}
                          </span>
                          {headline && (
                            <span className="mt-0.5 block truncate text-[12.5px] text-[var(--text-secondary)]" title={headline}>
                              {headline}
                            </span>
                          )}
                        </span>
                        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
                          reason === "Needs reply" || reason === "Needs review"
                            ? "bg-[var(--accent-soft)] text-[var(--accent-fg)]"
                            : reason === "Stopped"
                              ? "bg-[var(--status-err)]/12 text-[var(--status-err)]"
                              : reason === "Ready to merge"
                                ? "bg-[var(--diff-add-bg)] text-[var(--status-ok)]"
                                : reason === "Uncommitted"
                                  ? "bg-[var(--bg-card)] text-[var(--text-primary)]"
                                  : "bg-[var(--bg-card)] text-[var(--text-secondary)]"
                        }`}>
                          {reason === "Running" && <Clock3 aria-hidden className="h-3 w-3" />}
                          {reason === "Stopped" && <AlertTriangle aria-hidden className="h-3 w-3" />}
                          {reason === "Needs review" && <Sparkles aria-hidden className="h-3 w-3" />}
                          {reason === "Uncommitted" && <GitBranch aria-hidden className="h-3 w-3" />}
                          {reason === "Ready to merge" && <GitMerge aria-hidden className="h-3 w-3" />}
                          {reason}
                        </span>
                        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-[var(--text-subtle)]" />
                      </button>
                      {reason !== "Needs review" && worktree && onReviewWorktree ? (
                        <button
                          type="button"
                          onClick={() => onReviewWorktree(thread)}
                          title={worktree.changedCount > 0 ? "Review uncommitted worktree changes" : "Review branch diff and merge into main"}
                          aria-label={worktree.changedCount > 0 ? `Review changes for ${thread.title}` : `Review and merge ${thread.title}`}
                          className="btn-icon hit-44 sm:w-auto sm:px-2.5 sm:gap-1.5 sm:text-[12px] sm:font-medium"
                        >
                          {worktree.changedCount > 0 ? (
                            <GitBranch aria-hidden className="h-4 w-4 shrink-0" />
                          ) : (
                            <GitMerge aria-hidden className="h-4 w-4 shrink-0 text-[var(--status-ok)]" />
                          )}
                          <span className="hidden sm:inline">
                            {worktree.changedCount > 0 ? "Review" : "Merge"}
                          </span>
                        </button>
                      ) : (reviewCount ?? 0) > 0 && onReviewProposals ? (
                        <button
                          type="button"
                          onClick={() => onReviewProposals({ workspaceId: thread.workspaceId, threadId: thread.id })}
                          title={reviewHeadline || "Review pending proposals"}
                          aria-label={`Review ${reviewCount} ${reviewCount === 1 ? "proposal" : "proposals"} for ${thread.title}`}
                          className="btn-icon hit-44 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:w-auto sm:px-2.5 sm:gap-1.5 sm:text-[12px] sm:font-medium"
                        >
                          <Sparkles aria-hidden className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                          <span className="hidden sm:inline">Review</span>
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {filteredResumable.length > VISIBLE_RESUMABLE_THREADS && (
                  <button
                    type="button"
                    className="btn btn-ghost mt-1 min-h-[44px] px-2"
                    aria-expanded={showAllResumable}
                    onClick={() => setShowAllResumable((visible) => !visible)}
                  >
                    {showAllResumable ? "Show fewer" : `Show ${filteredResumable.length - VISIBLE_RESUMABLE_THREADS} more`}
                  </button>
                )}
              </>
            )}
          </section>
        )}

        {/* Projects */}
        {(repoWorkspaces.length > 0 || unregistered.length > 0) && (
        <section>
          <div className="mb-3 flex items-center justify-between gap-2 px-1">
            <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">Projects</h2>
            {repoWorkspaces.length > 0 && !startingProject && (
              <button
                type="button"
                onClick={() => setStartingProject(true)}
                className="btn btn-ghost btn-sm -mr-2 min-h-[44px] sm:min-h-0"
              >
                <Plus aria-hidden className="h-3.5 w-3.5" />
                Start a project
              </button>
            )}
          </div>
          {repoWorkspaces.length > 0 && startingProject && (
            <div className="mb-3">
              <StartProjectCard
                prominent={false}
                agents={agents}
                accounts={accounts}
                onStart={onStartProject}
                onCancel={() => setStartingProject(false)}
              />
            </div>
          )}

          {repoWorkspaces.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-surface)] px-6 py-8 text-center hairline">
              <p className="text-[14px] text-[var(--text-secondary)]">No projects registered yet</p>
              <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                Register one of the repositories found in your projects folder below.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl bg-[var(--bg-surface)] hairline">
              {repoWorkspaces.map((ws, idx) => {
                const latest = latestThreadFor(ws.id);
                const editingRoles = editingRolesId === ws.id;
                const wsReviewCount = reviewCountByWorkspace.get(ws.id) ?? 0;
                return (
                  <div key={ws.id} className={idx > 0 ? "border-t border-[var(--border-hairline)]" : ""}>
                    <div className="group flex items-center gap-2 pr-2 transition-colors hover:bg-[var(--bg-hover)]">
                      <button
                        type="button"
                        onClick={() => onOpenWorkspace(ws.id)}
                        className="flex min-w-0 flex-1 items-center gap-3.5 py-3.5 pl-4 text-left"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[var(--bg-card)] text-[13px] font-semibold text-[var(--text-secondary)]">
                          {ws.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-[14.5px] font-medium text-[var(--text-primary)]">
                              {ws.name}
                            </span>
                            {ws.pendingGrokCount > 0 && (
                              <span className="dot bg-[var(--status-warn)]" title={`${ws.pendingGrokCount} Grok waiting`} />
                            )}
                          </span>
                          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
                            <span className="min-w-0 truncate">{ws.summary.stateHeadline || ws.path}</span>
                            {ws.summary.openQuestionsCount > 0 && (
                              <span
                                className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--accent-fg)]"
                                title="Listed under Open questions in STATE.md"
                              >
                                {ws.summary.openQuestionsCount} to decide
                              </span>
                            )}
                            {ws.gitChangedCount > 0 && (
                              <span className="shrink-0 rounded-full bg-[var(--bg-card)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)] sm:hidden">
                                {ws.gitChangedCount} changed
                              </span>
                            )}
                            {ws.gitChangedCount === 0 && (ws.unmergedWorktreeCount ?? 0) > 0 && (
                              <span className="shrink-0 rounded-full bg-[var(--diff-add-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--status-ok)] sm:hidden">
                                {ws.unmergedWorktreeCount} to merge
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="hidden shrink-0 text-right text-[12px] text-[var(--text-subtle)] sm:block">
                          {ws.gitChangedCount > 0 ? (
                            <span className="block font-mono">{ws.gitChangedCount} changed</span>
                          ) : (ws.unmergedWorktreeCount ?? 0) > 0 ? (
                            <span className="block font-mono text-[var(--status-ok)]">
                              {ws.unmergedWorktreeCount} to merge
                            </span>
                          ) : null}
                          {latest && <span className="block">{formatRelativeTime(latest.updatedAt)}</span>}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-subtle)]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingRolesId(editingRoles ? null : ws.id)}
                        title="Repo files (state, handoff, decisions, lessons)"
                        aria-label={`Edit file map for ${ws.name}`}
                        aria-expanded={editingRoles}
                        className="btn-icon"
                      >
                        <FolderCog className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onNewThread(ws.id)}
                        title="New thread"
                        aria-label={`New thread in ${ws.name}`}
                        className="btn-icon"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                    {wsReviewCount > 0 && onReviewProposals && (
                      <div className="px-4 pb-3 sm:pl-[62px]">
                        <button
                          type="button"
                          onClick={() => onReviewProposals({ workspaceId: ws.id })}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[12px] font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-90 sm:min-h-[28px]"
                        >
                          <Sparkles aria-hidden className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {wsReviewCount} {wsReviewCount === 1 ? "proposal" : "proposals"} to review
                          </span>
                          <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0" />
                        </button>
                      </div>
                    )}
                    {editingRoles && (
                      <RoleMapForm
                        workspace={ws}
                        onSave={(roles) => onSaveRoles(ws.id, roles)}
                        onClose={() => setEditingRolesId(null)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
        )}

        {/* Discovered repos, collapsed by default */}
        {unregistered.length > 0 && (
          <section>
            <button
              type="button"
              onClick={() => setShowDiscovered((v) => !v)}
              aria-expanded={showDiscovered}
              className="flex min-h-[44px] items-center gap-1.5 px-1 text-[13px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] sm:min-h-0"
            >
              {showDiscovered ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              Found in projects folder ({unregistered.length})
            </button>
            {showDiscovered && (
              <div className="mt-3 overflow-hidden rounded-2xl bg-[var(--bg-surface)] hairline anim-rise">
                {unregistered.map((repo, idx) => {
                  const isBusy = registeringPath === repo.path;
                  return (
                    <div
                      key={repo.path}
                      className={`flex items-center justify-between gap-3 px-4 py-3 ${
                        idx > 0 ? "border-t border-[var(--border-hairline)]" : ""
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[14px] text-[var(--text-primary)]">{repo.name}</div>
                        <div className="truncate font-mono text-[11.5px] text-[var(--text-subtle)]">{repo.path}</div>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setRegisteringPath(repo.path);
                          try {
                            await onRegisterRepo(repo);
                          } finally {
                            setRegisteringPath(null);
                          }
                        }}
                        className="btn btn-sm min-h-[44px] shrink-0 sm:min-h-0"
                      >
                        {isBusy ? "Adding…" : "Register"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
        {/* Quiet Global Brain footer */}
        {globalWs && (
          <section className="rounded-xl bg-[var(--bg-surface)] px-4 py-3 hairline">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <div className="min-w-0">
                <span className="font-medium text-[var(--text-primary)]">{globalWs.name}</span>
                <span className="ml-2 text-[var(--text-muted)]">{brainMeta.join(" · ")}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={brainSyncBusy}
                  onClick={() => void onSyncBrain("sync", false)}
                  className="btn btn-ghost btn-sm min-h-[36px]"
                  title="Pull and commit Markdown"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${brainSyncBusy ? "animate-spin" : ""}`} />
                  Sync
                </button>
                <button type="button" onClick={onOpenBrainTab} className="btn btn-ghost btn-sm min-h-[36px]">
                  Inspect
                </button>
                <button type="button" onClick={() => onOpenWorkspace(globalWs.id)} className="btn btn-sm min-h-[36px]">
                  Open
                </button>
              </div>
            </div>
            {showSyncStrip && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[12.5px]">
                <span className="text-[var(--text-muted)]">
                  {lastBrainSyncResult?.pushed
                    ? "Pushed Markdown to personal brain repo."
                    : brainSyncStatus?.blockedNonMarkdown.length
                      ? `Skipped ${brainSyncStatus.blockedNonMarkdown.length} non-Markdown file(s).`
                      : lastBrainSyncResult?.committed
                        ? `Committed locally (${lastBrainSyncResult.commitSha}).`
                        : brainSyncStatus?.remoteConfigured
                          ? `${brainSyncStatus.ahead} ahead · ${brainSyncStatus.behind} behind`
                          : "Local only."}
                </span>
                {canPush && !confirmingPush && (
                  <button type="button" disabled={brainSyncBusy} onClick={() => setConfirmingPush(true)} className="btn btn-sm">
                    <UploadCloud className="h-3.5 w-3.5" />
                    Push Markdown…
                  </button>
                )}
                {confirmingPush && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={brainSyncBusy}
                      onClick={async () => {
                        await onSyncBrain("push", true);
                        setConfirmingPush(false);
                      }}
                      className="btn btn-primary btn-sm"
                    >
                      Confirm push
                    </button>
                    <button type="button" onClick={() => setConfirmingPush(false)} className="btn btn-ghost btn-sm">
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
