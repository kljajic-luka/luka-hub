import { Bell, ChevronRight, Moon, Plus, RefreshCw, Sparkles, Sun, UploadCloud, X, Zap } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  fetchNotificationSettings,
  saveNotificationSettings,
  sendTestNotification,
  type NotificationSettings
} from "../api.ts";
import type {
  AuthIdentity,
  BrainSyncResult,
  BrainSyncStatus,
  ContextPayload,
  DecisionRecord,
  GitStatusResult,
  LessonRecord,
  RoleSourceView,
  RunOutputKind,
  RunOutputRecord,
  TelemetryPayload
} from "../types.ts";
import {
  formatChars,
  formatRelativeTime,
  getHonestDotClass,
  getToolDotClass
} from "../utils/format.ts";
import {
  getNotificationPermission,
  isDesktopNotificationSupported,
  readNotificationsEnabled,
  requestNotificationPermission,
  writeNotificationsEnabled
} from "../utils/notifications.ts";
import { hasNativeSettingsBridge, openNativeSettings } from "../utils/nativeVoice.ts";
import { Markdown } from "./Markdown.tsx";
import { OutputCard } from "./OutputCard.tsx";

export type InspectorTab = "brain" | "outputs" | "diff" | "usage";

interface InspectorPanelProps {
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  contextData: ContextPayload | null;
  decisions: DecisionRecord[];
  lessons: LessonRecord[];
  /** Where decisions/lessons live when the workspace maps them to one Markdown file. */
  decisionsSource?: RoleSourceView | null;
  lessonsSource?: RoleSourceView | null;
  outputs: RunOutputRecord[];
  pendingReviewCount: number;
  telemetry: TelemetryPayload | null;
  gitStatus: GitStatusResult | null;
  brainSyncStatus: BrainSyncStatus | null;
  brainSyncBusy: boolean;
  lastBrainSyncResult: BrainSyncResult | null;
  identity: AuthIdentity | null;
  theme: "dark" | "light";
  alwaysEdit?: boolean;
  savedToken: string;
  onSyncBrain: (action: "pull" | "push" | "sync", confirmPush?: boolean) => Promise<void>;
  onOpenDiffDrawer: (filePath?: string | null) => void;
  onOpenCapture: (kind: "idea" | "adr" | "state") => void;
  onOpenDecisionHistory: (topic: string | null) => void;
  onOpenDistillReview: () => void;
  onOpenOutput: (output: RunOutputRecord) => void;
  onToggleTheme: () => void;
  onSaveToken: (token: string) => void;
  onRefreshTools: () => Promise<void>;
  onClose?: () => void;
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[12.5px] font-semibold text-[var(--text-primary)]">{title}</h3>
        {aside && <div className="text-[12px] text-[var(--text-muted)]">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

function Row({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  const cls =
    "flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-[13px] border-t border-[var(--border-hairline)] first:border-t-0";
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} min-h-[44px] transition-colors hover:bg-[var(--bg-hover)] lg:min-h-0`}>
      {children}
    </button>
  ) : (
    <div className={cls}>{children}</div>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-xl bg-[var(--bg-card)]">{children}</div>;
}

/** Section headings of a Markdown file (`##` / `###`), used to list a decisions file. */
function markdownHeadings(markdown: string): string[] {
  const headings: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^#{2,3}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) headings.push(match[1]);
  }
  return headings;
}

function FilePath({ path }: { path: string }) {
  return <span className="font-mono text-[11px] text-[var(--text-subtle)]">{path}</span>;
}

export function InspectorPanel({
  tab,
  onTabChange,
  contextData,
  decisions,
  lessons,
  decisionsSource = null,
  lessonsSource = null,
  outputs,
  pendingReviewCount,
  telemetry,
  gitStatus,
  brainSyncStatus,
  brainSyncBusy,
  lastBrainSyncResult,
  identity,
  theme,
  alwaysEdit = false,
  savedToken,
  onSyncBrain,
  onOpenDiffDrawer,
  onOpenCapture,
  onOpenDecisionHistory,
  onOpenDistillReview,
  onOpenOutput,
  onToggleTheme,
  onSaveToken,
  onRefreshTools,
  onClose
}: InspectorPanelProps) {
  const [tokenDraft, setTokenDraft] = useState(savedToken);
  const [showAllIdeas, setShowAllIdeas] = useState(false);
  const [showAllDecisions, setShowAllDecisions] = useState(false);
  const [showAllLessons, setShowAllLessons] = useState(false);
  const [confirmPush, setConfirmPush] = useState(false);
  const [outputFilter, setOutputFilter] = useState<RunOutputKind | "all">("all");
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());
  const [notifEnabled, setNotifEnabled] = useState(() => readNotificationsEnabled());
  const [pushState, setPushState] = useState<{
    settings: NotificationSettings;
    configured: boolean;
    provider: string;
  } | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNote, setPushNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchNotificationSettings()
      .then((res) => {
        if (!cancelled) setPushState(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function updatePush(patch: Parameters<typeof saveNotificationSettings>[0]) {
    setPushBusy(true);
    setPushNote(null);
    try {
      const next = await saveNotificationSettings(patch);
      setPushState(next);
    } catch (err) {
      setPushNote(err instanceof Error ? err.message : "Could not save push settings");
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPush() {
    setPushBusy(true);
    setPushNote(null);
    try {
      await sendTestNotification();
      setPushNote("Test notification sent to iPhone.");
    } catch (err) {
      setPushNote(err instanceof Error ? err.message : "Could not send test notification");
    } finally {
      setPushBusy(false);
    }
  }

  const notifStatusLabel = !isDesktopNotificationSupported()
    ? "Unavailable"
    : notifPerm === "denied"
      ? "Blocked"
      : notifPerm === "granted" && notifEnabled
        ? "On"
        : "Off";

  async function handleToggleNotifications() {
    if (!isDesktopNotificationSupported()) return;
    if (notifPerm !== "granted") {
      const next = await requestNotificationPermission();
      setNotifPerm(next);
      setNotifEnabled(next === "granted");
      return;
    }
    const nextEnabled = !notifEnabled;
    writeNotificationsEnabled(nextEnabled);
    setNotifEnabled(nextEnabled);
  }

  const canPushBrain =
    Boolean(brainSyncStatus?.remoteConfigured) &&
    Boolean(brainSyncStatus?.remoteOwnerAllowed) &&
    ((brainSyncStatus?.ahead ?? 0) > 0 ||
      Boolean(lastBrainSyncResult?.pushSkippedReason?.includes("confirmPush")));

  const decisionsFile = decisionsSource?.kind === "file" ? decisionsSource : null;
  const lessonsFile = lessonsSource?.kind === "file" ? lessonsSource : null;
  const decisionHeadings = decisionsFile ? markdownHeadings(decisionsFile.markdown) : [];

  const changedCount = gitStatus?.changedCount ?? 0;
  const filteredOutputs =
    outputFilter === "all" ? outputs : outputs.filter((o) => o.kind === outputFilter);

  return (
    <div className="flex h-full flex-col bg-[var(--bg-sidebar)]">
      {/* Tabs */}
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <div className="segmented flex-1" role="tablist" aria-label="Inspector">
          {(
            [
              { id: "brain", label: "Brain", count: 0 },
              { id: "outputs", label: "Outputs", count: outputs.length },
              { id: "diff", label: "Changes", count: changedCount },
              { id: "usage", label: "Status", count: 0 }
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              data-active={tab === item.id ? "true" : undefined}
              onClick={() => onTabChange(item.id)}
              className="min-w-0 flex-1 justify-center whitespace-nowrap !px-1.5"
            >
              {item.label}
              {item.count > 0 && (
                <span className="text-[11px] tabular-nums text-[var(--text-subtle)]">{item.count}</span>
              )}
            </button>
          ))}
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close inspector" className="btn-icon btn-icon-sm">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="safe-pb flex-1 space-y-6 overflow-y-auto thin-scroll px-4 pt-3">
        {tab === "brain" && (
          <>
            <button
              type="button"
              onClick={onOpenDistillReview}
              className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-[13px] font-medium transition-colors lg:min-h-0 ${
                pendingReviewCount > 0
                  ? "bg-[var(--accent-soft)] text-[var(--text-primary)] hover:opacity-90"
                  : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                {pendingReviewCount > 0
                  ? `${pendingReviewCount} proposal${pendingReviewCount === 1 ? "" : "s"} to review`
                  : "Distill thread & review"}
              </span>
              <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
            </button>

            <Section
              title="STATE.md"
              aside={formatRelativeTime(contextData?.summary.lastUpdated)}
            >
              <div className="max-h-[42vh] overflow-y-auto thin-scroll rounded-xl bg-[var(--bg-card)] px-3.5 py-3">
                {contextData?.state ? (
                  <Markdown size="sm">{contextData.state}</Markdown>
                ) : (
                  <p className="text-[13px] text-[var(--text-muted)]">No STATE.md yet.</p>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                <button type="button" onClick={() => onOpenCapture("state")} className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0">
                  Update state
                </button>
                <button type="button" onClick={() => onOpenCapture("idea")} className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0">
                  New idea
                </button>
                <button type="button" onClick={() => onOpenCapture("adr")} className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0">
                  New ADR
                </button>
              </div>
            </Section>

            <Section title="Ideas" aside={contextData?.ideas.length ?? 0}>
              {(contextData?.ideas.length ?? 0) === 0 ? (
                <p className="text-[13px] text-[var(--text-muted)]">Nothing captured yet.</p>
              ) : (
                <Group>
                  {(showAllIdeas ? (contextData?.ideas ?? []) : (contextData?.ideas ?? []).slice(0, 8)).map((idea) => (
                    <Row key={idea.path}>
                      <span className="min-w-0 truncate text-[var(--text-primary)]">{idea.title}</span>
                      <span className="shrink-0 text-[11.5px] text-[var(--text-subtle)]">{idea.date}</span>
                    </Row>
                  ))}
                </Group>
              )}
              {(contextData?.ideas.length ?? 0) > 8 && (
                <button
                  type="button"
                  onClick={() => setShowAllIdeas((v) => !v)}
                  className="btn btn-ghost btn-sm mt-1 min-h-[44px] px-2 lg:min-h-0"
                >
                  {showAllIdeas ? "Show fewer" : `Show all (${contextData!.ideas.length})`}
                </button>
              )}
            </Section>

            {decisionsFile ? (
              <Section
                title="Decisions"
                aside={
                  <div className="flex items-center gap-1.5">
                    <FilePath path={decisionsFile.path} />
                    {decisionsFile.exists && (
                      <button
                        type="button"
                        onClick={() => onOpenDecisionHistory(null)}
                        className="btn btn-ghost btn-sm !h-6 !px-1.5 text-[11.5px]"
                      >
                        Open
                      </button>
                    )}
                  </div>
                }
              >
                {!decisionsFile.exists ? (
                  <p className="text-[13px] text-[var(--text-muted)]">
                    No {decisionsFile.path} in this repo yet.
                  </p>
                ) : decisionHeadings.length === 0 ? (
                  <div className="max-h-[32vh] overflow-y-auto thin-scroll rounded-xl bg-[var(--bg-card)] px-3.5 py-3">
                    <Markdown size="sm">{decisionsFile.markdown}</Markdown>
                  </div>
                ) : (
                  <Group>
                    {decisionHeadings.slice(-14).reverse().map((heading, idx) => (
                      <Row key={`${idx}-${heading}`} onClick={() => onOpenDecisionHistory(null)}>
                        <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">{heading}</span>
                      </Row>
                    ))}
                  </Group>
                )}
              </Section>
            ) : (
              <Section
                title="Decisions"
                aside={
                  <div className="flex items-center gap-1.5">
                    <span>{decisions.length}</span>
                    <button
                      type="button"
                      onClick={() => onOpenDecisionHistory(null)}
                      className="btn btn-ghost btn-sm !h-6 !px-1.5 text-[11.5px]"
                    >
                      <Plus className="h-3 w-3" />
                      New
                    </button>
                  </div>
                }
              >
                {decisions.length === 0 ? (
                  <p className="text-[13px] text-[var(--text-muted)]">No decisions recorded yet.</p>
                ) : (
                  <Group>
                    {(showAllDecisions ? decisions : decisions.slice(0, 14)).map((d) => (
                      <Row key={d.id} onClick={() => onOpenDecisionHistory(d.topicSlug)}>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-[var(--text-primary)]">
                            {d.topic}
                          </span>
                          <span className="block truncate text-[12px] text-[var(--text-muted)]">
                            {d.decision}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-[var(--text-subtle)]">
                          {(d.historyCount ?? 1) > 1 ? `${d.historyCount} rev` : d.date.slice(5)}
                        </span>
                      </Row>
                    ))}
                  </Group>
                )}
                {decisions.length > 14 && (
                  <button
                    type="button"
                    onClick={() => setShowAllDecisions((v) => !v)}
                    className="btn btn-ghost btn-sm mt-1 min-h-[44px] px-2 lg:min-h-0"
                  >
                    {showAllDecisions ? "Show fewer" : `Show all (${decisions.length})`}
                  </button>
                )}
              </Section>
            )}

            <Section
              title="Lessons"
              aside={
                lessonsFile ? (
                  <span className="flex items-center gap-1.5">
                    <span>{lessons.length}</span>
                    <FilePath path={lessonsFile.path} />
                  </span>
                ) : (
                  lessons.length
                )
              }
            >
              {lessons.length === 0 ? (
                lessonsFile?.markdown.trim() ? (
                  <div className="max-h-[32vh] overflow-y-auto thin-scroll rounded-xl bg-[var(--bg-card)] px-3.5 py-3">
                    <Markdown size="sm">{lessonsFile.markdown}</Markdown>
                  </div>
                ) : (
                  <p className="text-[13px] text-[var(--text-muted)]">
                    {lessonsFile
                      ? `No lessons in ${lessonsFile.path} yet. Distill a thread to draft one.`
                      : "No lessons captured yet."}
                  </p>
                )
              ) : (
                <Group>
                  {(showAllLessons ? lessons : lessons.slice(0, 8)).map((l) => (
                    <Row key={l.id}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-[var(--text-primary)]">
                          {l.title}
                        </span>
                        <span className="block truncate text-[12px] text-[var(--text-muted)]">
                          {l.lesson}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-[var(--text-subtle)]">
                        {l.date.slice(5)}
                      </span>
                    </Row>
                  ))}
                </Group>
              )}
              {lessons.length > 8 && (
                <button
                  type="button"
                  onClick={() => setShowAllLessons((v) => !v)}
                  className="btn btn-ghost btn-sm mt-1 min-h-[44px] px-2 lg:min-h-0"
                >
                  {showAllLessons ? "Show fewer" : `Show all (${lessons.length})`}
                </button>
              )}
            </Section>

            <Section title="Global Brain sync">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-card)] py-1.5 pl-3.5 pr-1.5">
                <span className="min-w-0 truncate text-[12.5px] text-[var(--text-muted)]">
                  {brainSyncStatus?.isGitRepo
                    ? `${brainSyncStatus.branch} · ${
                        brainSyncStatus.markdownChanges.length > 0
                          ? `${brainSyncStatus.markdownChanges.length} unsynced`
                          : "up to date"
                      }`
                    : "Not a git repo yet"}
                </span>
                <button
                  type="button"
                  disabled={brainSyncBusy}
                  onClick={() => void onSyncBrain("sync", false)}
                  className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${brainSyncBusy ? "animate-spin" : ""}`} />
                  Sync
                </button>
              </div>
              {canPushBrain && !confirmPush && (
                <button type="button" onClick={() => setConfirmPush(true)} className="btn btn-sm mt-2 min-h-[44px] w-full lg:min-h-0">
                  <UploadCloud className="h-3.5 w-3.5" />
                  Push to GitHub…
                </button>
              )}
              {confirmPush && (
                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={brainSyncBusy}
                    onClick={async () => {
                      await onSyncBrain("push", true);
                      setConfirmPush(false);
                    }}
                    className="btn btn-primary btn-sm min-h-[44px] flex-1 lg:min-h-0"
                  >
                    Confirm push
                  </button>
                  <button type="button" onClick={() => setConfirmPush(false)} className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0">
                    Cancel
                  </button>
                </div>
              )}
            </Section>
          </>
        )}

        {tab === "outputs" && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "image", label: "Images" },
                  { id: "mockup", label: "Mockups" },
                  { id: "report", label: "Reports" }
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setOutputFilter(chip.id)}
                  className={`hit-44 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    outputFilter === chip.id
                      ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                      : "bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {filteredOutputs.length === 0 ? (
              <p className="rounded-xl bg-[var(--bg-card)] p-4 text-[13px] leading-relaxed text-[var(--text-muted)]">
                No outputs recorded yet. Screenshots, HTML mockups, and reports saved by agents during runs appear here.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredOutputs.map((out) => (
                  <OutputCard key={out.id} output={out} onOpen={onOpenOutput} />
                ))}
              </div>
            )}
          </>
        )}

        {tab === "diff" && (
          <>
            {contextData?.workspace.kind !== "repo" ? (
              <p className="rounded-xl bg-[var(--bg-card)] p-4 text-[13px] leading-relaxed text-[var(--text-muted)]">
                The Global Brain is Markdown only. Open a repository to review code changes and worktrees.
              </p>
            ) : (
              <>
                <Section title="Working tree">
                  <div className="rounded-xl bg-[var(--bg-card)] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-mono text-[12.5px] text-[var(--text-primary)]">
                        {gitStatus?.worktreeBranch || gitStatus?.branch || "—"}
                      </span>
                      <span className="shrink-0 text-[12px] text-[var(--text-muted)]">
                        {changedCount > 0
                          ? `${changedCount} changed`
                          : (gitStatus?.aheadCommits ?? 0) > 0
                            ? `${gitStatus?.aheadCommits} to merge`
                            : "clean"}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                      {gitStatus?.isWorktree
                        ? "Isolated thread worktree. Main stays untouched until you merge."
                        : "Switch the composer to Edit to give this thread its own worktree."}
                    </p>
                    <button type="button" onClick={() => onOpenDiffDrawer(null)} className="btn btn-primary btn-sm mt-3 min-h-[44px] w-full lg:min-h-0">
                      Review changes
                    </button>
                  </div>
                </Section>

                {(gitStatus?.files ?? []).length > 0 && (
                  <Section title="Files">
                    <Group>
                      {gitStatus?.files.map((f) => (
                        <Row key={f.path} onClick={() => onOpenDiffDrawer(f.path)}>
                          <span className="flex min-w-0 items-center gap-2.5 font-mono text-[12px]">
                            <span className="w-3 shrink-0 text-[var(--text-subtle)]">{f.status}</span>
                            <span className="truncate text-[var(--text-secondary)]">{f.path}</span>
                          </span>
                          <span className="shrink-0 font-mono text-[11px]">
                            <span className="text-[var(--diff-add-fg)]">+{f.additions}</span>{" "}
                            <span className="text-[var(--diff-del-fg)]">−{f.deletions}</span>
                          </span>
                        </Row>
                      ))}
                    </Group>
                  </Section>
                )}
              </>
            )}
          </>
        )}

        {tab === "usage" && (
          <>
            <Section title="Agents">
              <Group>
                {(telemetry?.agents ?? []).map((a) => (
                  <Row key={a.id}>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className={`dot ${getHonestDotClass(a.statusLabel, a.available)}`} />
                        <span className="font-medium text-[var(--text-primary)]">{a.displayName}</span>
                      </span>
                      {!a.available && a.unavailableReason && (
                        <span className="mt-0.5 block pl-[15px] text-[12px] text-[var(--status-warn)]">
                          {a.unavailableReason}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-right text-[12px] text-[var(--text-muted)]">
                      {a.statusLabel}
                      <span className="block text-[11px] text-[var(--text-subtle)]">
                        {a.turns} turns{a.rateLimitedCount > 0 ? ` · ${a.rateLimitedCount} limits` : ""}
                      </span>
                    </span>
                  </Row>
                ))}
              </Group>
            </Section>

            {telemetry?.contextBudget && (
              <Section
                title="Context bundle"
                aside={`${formatChars(telemetry.contextBudget.usedChars)} of ${formatChars(
                  telemetry.contextBudget.maxChars
                )}`}
              >
                <Group>
                  {telemetry.contextBudget.sources.map((src, i) => (
                    <Row key={`${src.label}-${i}`}>
                      <span className="min-w-0 truncate text-[var(--text-secondary)]">
                        {src.label}
                        <span className="text-[var(--text-subtle)]"> · {src.layer}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                        {formatChars(src.chars)}
                        {src.truncated ? " trimmed" : ""}
                      </span>
                    </Row>
                  ))}
                </Group>
              </Section>
            )}

            {telemetry?.tools && (
              <Section
                title="Host tools"
                aside={
                  <button
                    type="button"
                    onClick={() => void onRefreshTools()}
                    className="hit-44 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Refresh
                  </button>
                }
              >
                <Group>
                  {[telemetry.tools.gh, telemetry.tools.cloudflare, telemetry.tools.git].map((tool) => (
                    <Row key={tool.id}>
                      <span className="flex min-w-0 flex-1 items-start gap-2.5">
                        <span className={`dot mt-[7px] ${getToolDotClass(tool.status)}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[var(--text-primary)]">{tool.name}</span>
                          <span
                            className="mt-0.5 block text-[12px] leading-snug text-[var(--text-muted)] [overflow-wrap:anywhere]"
                            title={tool.detail}
                          >
                            {tool.detail || tool.status}
                          </span>
                        </span>
                      </span>
                    </Row>
                  ))}
                </Group>
              </Section>
            )}

            <Section title="Preferences">
              <Group>
                <Row onClick={onToggleTheme}>
                  <span className="text-[var(--text-primary)]">Appearance</span>
                  <span className="flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
                    {theme === "dark" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                    {theme === "dark" ? "Dark" : "Light"}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </Row>
                <Row onClick={() => void handleToggleNotifications()}>
                  <span className="text-[var(--text-primary)]">Desktop notifications</span>
                  <span className="flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
                    <Bell className="h-3.5 w-3.5" />
                    {notifStatusLabel}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </Row>
                {alwaysEdit && (
                  <Row>
                    <span className="text-[var(--text-primary)]">Edit permissions</span>
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent-fg)]">
                      <Zap className="h-3.5 w-3.5" />
                      {contextData?.workspace.kind === "brain"
                        ? "Full access · in place"
                        : "Full access · worktree"}
                    </span>
                  </Row>
                )}
                {hasNativeSettingsBridge() && (
                  <Row onClick={() => void openNativeSettings()}>
                    <span className="text-[var(--text-primary)]">iPhone app settings</span>
                    <span className="flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
                      Open
                      <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                  </Row>
                )}
              </Group>

              {pushState && (
                <div className="mt-3 rounded-xl bg-[var(--bg-card)] p-3 hairline">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        iPhone push notifications
                      </div>
                      <div className="text-[11.5px] text-[var(--text-muted)]">
                        {pushState.configured ? `Via ${pushState.provider}` : "Not configured (HUB_PUSH_NTFY_URL)"}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={() => void updatePush({ enabled: !pushState.settings.enabled })}
                      className={`btn btn-sm min-h-[44px] lg:min-h-0 ${
                        pushState.settings.enabled ? "btn-primary" : "btn-ghost"
                      }`}
                    >
                      {pushState.settings.enabled ? "On" : "Off"}
                    </button>
                  </div>

                  {pushState.settings.enabled && (
                    <div className="mt-2.5 space-y-2 border-t border-[var(--border-hairline)] pt-2.5">
                      <div className="grid grid-cols-2 gap-1.5 text-[12px]">
                        {(
                          [
                            ["needsYou", "Needs you"],
                            ["done", "Session done"],
                            ["error", "Run failed"],
                            ["stalled", "Run stalled"],
                            ["quota", "Quota limit"],
                            ["pr", "PR & CI"]
                          ] as const
                        ).map(([key, label]) => (
                          <label key={key} className="flex min-h-[36px] cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                            <input
                              type="checkbox"
                              disabled={pushBusy}
                              checked={pushState.settings.events[key]}
                              onChange={(e) =>
                                void updatePush({ events: { [key]: e.target.checked } })
                              }
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[12px]">
                        <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                          <input
                            type="checkbox"
                            disabled={pushBusy}
                            checked={pushState.settings.quietHours.enabled}
                            onChange={(e) =>
                              void updatePush({ quietHours: { enabled: e.target.checked } })
                            }
                          />
                          <span>
                            Quiet hours ({pushState.settings.quietHours.start}–{pushState.settings.quietHours.end})
                          </span>
                        </label>
                        {pushState.settings.quietHours.enabled && (
                          <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                            <input
                              type="checkbox"
                              disabled={pushBusy}
                              checked={pushState.settings.quietHours.allowUrgent}
                              onChange={(e) =>
                                void updatePush({ quietHours: { allowUrgent: e.target.checked } })
                              }
                            />
                            <span>Urgent bypasses</span>
                          </label>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          disabled={pushBusy || !pushState.configured}
                          onClick={() => void handleTestPush()}
                          className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0"
                        >
                          <Bell className="h-3.5 w-3.5" />
                          Send test push
                        </button>
                        {pushNote && (
                          <span className="text-[11.5px] text-[var(--text-muted)]">{pushNote}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <details className="group mt-3">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                  <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
                  Access token
                  <span className="ml-auto font-mono text-[11px] text-[var(--text-subtle)]">
                    {identity ? `${identity.authMethod}${identity.user ? `: ${identity.user}` : ""}` : "checking"}
                  </span>
                </summary>
                <div className="mt-2.5 space-y-2">
                  <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                    Not needed over Tailscale Serve. Only set HUB_TOKEN for non-Tailscale access.
                  </p>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="password"
                      placeholder="HUB_TOKEN"
                      value={tokenDraft}
                      onChange={(e) => setTokenDraft(e.target.value)}
                      className="field min-w-0 flex-1"
                    />
                    <button type="button" onClick={() => onSaveToken(tokenDraft.trim())} className="btn min-h-[44px] lg:min-h-0">
                      Save
                    </button>
                  </div>
                </div>
              </details>
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
