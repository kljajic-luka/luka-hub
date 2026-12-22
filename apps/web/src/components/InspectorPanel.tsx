import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { Bell, ChevronLeft, ChevronRight, Moon, Plus, RefreshCw, Sparkles, Sun, UploadCloud, X, Zap } from "lucide-react";
import { engineName, plainEngineReason, sanitizeDetail } from "../utils/plainReason.ts";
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
  getAgentVisual,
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
import { runAlertBridge } from "../utils/runPermission.ts";
import { hasNativeSettingsBridge, openNativeSettings } from "../utils/nativeVoice.ts";
import { toggleCalmUi, useCalmUi, useCalmUiSwitchable } from "../utils/calmUi.ts";
import { CompanionSetting } from "./CompanionSetting.tsx";
import { groupOutputsByRun } from "../utils/contextBreakdown.ts";
import { isUnread } from "../utils/reviewRows.ts";
import type { ChangesSummary, ContextSummary, HealthSummary } from "../utils/inspectorOverview.ts";
import type { InspectorDetailView, InspectorView } from "../utils/inspectorPrefs.ts";
import { SessionOverview } from "./inspector/SessionOverview.tsx";
import { Markdown } from "./Markdown.tsx";
import { Collection } from "./RunOutputs.tsx";
import { presentRun } from "../utils/outputCollections.ts";
import { OutputCard } from "./OutputCard.tsx";
import { useHubReach } from "../hooks/useHubReach.ts";

export type InspectorTab = InspectorDetailView;

const VIEW_TITLES: Record<InspectorDetailView, string> = {
  changes: "Changes",
  files: "Files",
  context: "Context",
  health: "Health"
};

interface InspectorPanelProps {
  view: InspectorView;
  onViewChange: (view: InspectorView) => void;
  /** The Session overview's headlines (ADR 0048 D2). */
  overview: {
    changes: ChangesSummary | null;
    context: ContextSummary;
    health: HealthSummary;
    /** Runs going in this project, for Health: agent, thread and start time. */
    running: { id: string; agent: string; title: string; startedAt: string }[];
  };
  onStopRun?: (runId: string) => void;
  /** The Changes drill-in's review pane (ADR 0048 D3), built by the app around the thread. */
  changesReview?: ReactNode;
  /** Context drill-in head (ADR 0048 D5): meter by category, loaded memory, learned this session. */
  contextDetail?: ReactNode;
  /** Files drill-in (ADR 0048 D5): the prompt that started a run, for its group title. */
  runTitleFor?: (output: RunOutputRecord) => string | null;
  onSendFeedback?: (output: RunOutputRecord) => void;
  contextData: ContextPayload | null;
  decisions: DecisionRecord[];
  lessons: LessonRecord[];
  /** Where decisions/lessons live when the workspace maps them to one Markdown file. */
  decisionsSource?: RoleSourceView | null;
  lessonsSource?: RoleSourceView | null;
  outputs: RunOutputRecord[];
  /** How many files the running turn has made, when `outputs` names only the first ones. */
  pendingTotals?: OutputTotals;
  /** No thread is open (Home): Files has nothing of its own to list (ADR 0075 F40). */
  noThread?: boolean;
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
  onClose: (pointer: boolean) => void;
  /** Optional inline preview for a reply's file or report inside the Mac pane (ADR 0075, U16). */
  itemPreview?: ReactNode;
  /** Overrides Escape/Back when returning from a reply-opened drill-in or item. */
  onBack?: () => boolean;
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-meta font-semibold text-fg">{title}</h3>
        {aside && <div className="text-meta text-fg-3">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

function Row({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  const cls =
    "flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-ui border-t border-hairline first:border-t-0";
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} min-h-[44px] transition-colors hover:bg-surface-hover lg:min-h-0`}>
      {children}
    </button>
  ) : (
    <div className={cls}>{children}</div>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-lg bg-surface-raised">{children}</div>;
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
  return <span className="font-mono text-caption text-fg-3">{path}</span>;
}

export function InspectorPanel({
  view,
  onViewChange,
  overview,
  onStopRun,
  changesReview,
  contextDetail,
  runTitleFor,
  onSendFeedback,
  contextData,
  decisions,
  lessons,
  decisionsSource = null,
  lessonsSource = null,
  outputs,
  pendingTotals,
  noThread = false,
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
  onClose,
  itemPreview,
  onBack
}: InspectorPanelProps) {
  const calmUi = useCalmUi();
  const calmSwitchable = useCalmUiSwitchable();
  // F44: the connection is its own row, apart from the engines below it.
  const reachKind = useHubReach().kind;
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

  const runAlerts = Boolean(runAlertBridge());
  useEffect(() => {
    if (!runAlerts) return;
    const refresh = () => setNotifPerm(getNotificationPermission());
    refresh();
    window.addEventListener("luka:runPermission", refresh);
    return () => window.removeEventListener("luka:runPermission", refresh);
  }, [runAlerts]);
  const locked = runAlerts && notifPerm !== "granted";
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

  if (itemPreview) return <>{itemPreview}</>;

  const handleBack = () => {
    if (onBack?.()) return;
    onViewChange("overview");
  };

  return (
    <div
      data-craft="inspector"
      data-view={view}
      className="flex h-full flex-col bg-surface-sidebar"
      onKeyDown={(e) => {
        // Esc in a drill-in backs out one level (restoring reply focus if opened from a reply),
        // and never reaches the thread's Esc-to-stop.
        if (e.key !== "Escape" || e.defaultPrevented) return;
        const t = e.target as HTMLElement;
        if (t.closest("input, textarea, select, [contenteditable=true]")) return;
        if (view === "overview") return;
        e.preventDefault();
        e.stopPropagation();
        handleBack();
      }}
    >
      {/* Header: "Session" on the overview, "‹ Session  Changes" in a drill-in (Esc goes back). */}
      <div className="inspector-titlebar flex h-[var(--titlebar-h)] shrink-0 items-center gap-1 px-3">
        {view === "overview" ? (
          <h2 className="min-w-0 flex-1 truncate px-1 text-ui font-semibold text-fg">Session</h2>
        ) : (
          <>
            <button
              type="button"
              onClick={handleBack}
              aria-keyshortcuts="Escape"
              className="btn btn-ghost btn-sm min-h-[44px] !px-1.5 text-fg-3 lg:min-h-0"
            >
              <ChevronLeft className="h-4 w-4" />
              Session
            </button>
            <h2 className="min-w-0 flex-1 truncate text-ui font-semibold text-fg">{VIEW_TITLES[view]}</h2>
          </>
        )}
        <button
          type="button"
          onClick={(event) => onClose(event.detail > 0)}
          aria-label="Close inspector"
          title="Close inspector"
          className="btn-icon"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>

      <div className="safe-pb flex-1 space-y-6 overflow-y-auto thin-scroll px-4 pt-3">
        {view === "overview" && (
          <SessionOverview
            changes={overview.changes}
            isRepo={Boolean(changesReview)}
            outputs={outputs}
            context={overview.context}
            health={overview.health}
            onOpen={onViewChange}
          />
        )}

        {view === "context" && (
          <>
            {contextDetail}
            <button
              type="button"
              onClick={onOpenDistillReview}
              className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-3.5 py-2.5 text-left text-ui font-medium transition-colors lg:min-h-0 ${
                pendingReviewCount > 0
                  ? "bg-accent-tint text-fg hover:opacity-90"
                  : "bg-surface-raised text-fg-2 hover:bg-surface-hover hover:text-fg"
              }`}
            >
              <span className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent-fg" />
                {pendingReviewCount > 0
                  ? `${pendingReviewCount} proposal${pendingReviewCount === 1 ? "" : "s"} to review`
                  : "Distill thread & review"}
              </span>
              <ChevronRight className="h-4 w-4 text-fg-3" />
            </button>

            <Section
              title="STATE.md"
              aside={formatRelativeTime(contextData?.summary.lastUpdated)}
            >
              <div className="max-h-[42vh] overflow-y-auto thin-scroll rounded-lg bg-surface-raised px-3.5 py-3">
                {contextData?.state ? (
                  <Markdown size="sm">{contextData.state}</Markdown>
                ) : (
                  <p className="text-ui text-fg-3">No STATE.md yet.</p>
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
                <p className="text-ui leading-relaxed text-fg-3">
                  Ideas are notes worth keeping. Save one with New idea above, or from a reply's ⋯ menu.
                </p>
              ) : (
                <Group>
                  {(showAllIdeas ? (contextData?.ideas ?? []) : (contextData?.ideas ?? []).slice(0, 8)).map((idea) => (
                    <Row key={idea.path}>
                      <span className="min-w-0 truncate text-fg">{idea.title}</span>
                      <span className="shrink-0 text-caption text-fg-3">{idea.date}</span>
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
                        className="btn btn-ghost btn-sm !h-6 !px-1.5 text-caption"
                      >
                        Open
                      </button>
                    )}
                  </div>
                }
              >
                {!decisionsFile.exists ? (
                  <p className="text-ui text-fg-3">
                    No {decisionsFile.path} in this repo yet.
                  </p>
                ) : decisionHeadings.length === 0 ? (
                  <div className="max-h-[32vh] overflow-y-auto thin-scroll rounded-lg bg-surface-raised px-3.5 py-3">
                    <Markdown size="sm">{decisionsFile.markdown}</Markdown>
                  </div>
                ) : (
                  <Group>
                    {decisionHeadings.slice(-14).reverse().map((heading, idx) => (
                      <Row key={`${idx}-${heading}`} onClick={() => onOpenDecisionHistory(null)}>
                        <span className="min-w-0 flex-1 truncate text-fg">{heading}</span>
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
                      className="btn btn-ghost btn-sm !h-6 !px-1.5 text-caption"
                    >
                      <Plus className="h-3 w-3" />
                      New
                    </button>
                  </div>
                }
              >
                {decisions.length === 0 ? (
                  <p className="text-ui text-fg-3">No decisions recorded yet.</p>
                ) : (
                  <Group>
                    {(showAllDecisions ? decisions : decisions.slice(0, 14)).map((d) => (
                      <Row key={d.id} onClick={() => onOpenDecisionHistory(d.topicSlug)}>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-fg">
                            {d.topic}
                          </span>
                          <span className="block truncate text-meta text-fg-3">
                            {d.decision}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-caption text-fg-3">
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
                  <div className="max-h-[32vh] overflow-y-auto thin-scroll rounded-lg bg-surface-raised px-3.5 py-3">
                    <Markdown size="sm">{lessonsFile.markdown}</Markdown>
                  </div>
                ) : (
                  <p className="text-ui text-fg-3">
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
                        <span className="block truncate font-medium text-fg">
                          {l.title}
                        </span>
                        <span className="block truncate text-meta text-fg-3">
                          {l.lesson}
                        </span>
                      </span>
                      <span className="shrink-0 text-caption text-fg-3">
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
              <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-raised py-1.5 pl-3.5 pr-1.5">
                <span className="min-w-0 truncate text-meta text-fg-3">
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

        {view === "files" && (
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
                  className={`hit-44 rounded-full px-2.5 py-1 text-meta font-medium transition-colors ${
                    outputFilter === chip.id
                      ? "bg-fg text-surface-canvas"
                      : "bg-surface-raised text-fg-3 hover:text-fg"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {filteredOutputs.length === 0 ? (
              <p className="rounded-lg bg-surface-raised p-4 text-ui leading-relaxed text-fg-3">
                {noThread
                  ? "Open a thread to see the files its runs saved."
                  : "No outputs recorded yet. Screenshots, HTML mockups, and reports saved by agents during runs appear here."}
              </p>
            ) : (
              <div className="space-y-5">
                {groupOutputsByRun(filteredOutputs, (o) => runTitleFor?.(o) ?? null).map((group) => (
                  <section key={group.runId} data-craft="files-run">
                    <div className="mb-2 flex items-baseline gap-2">
                      <h3 className="min-w-0 flex-1 truncate text-meta font-semibold text-fg">{group.title}</h3>
                      <span className="shrink-0 text-caption text-fg-3">
                        {formatRelativeTime(group.at)}
                        {group.agent ? ` · ${getAgentVisual(group.agent).shortName}` : ""}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {group.outputs.some(o => o.generating) ? <Collection group={presentRun(group.outputs, [], pendingTotals)} /> : group.outputs.map((out) => (
                        <div key={out.relPath}>
                          <OutputCard compact={group.outputs.length > 3} output={out} onOpen={onOpenOutput} />
                          {onSendFeedback && (
                            <button
                              type="button"
                              data-craft="send-feedback"
                              disabled={out.generating || out.missing}
                              aria-hidden={out.generating || out.missing}
                              onClick={() => onSendFeedback(out)}
                              className="btn btn-ghost btn-sm mt-1 min-h-[44px] px-2 disabled:invisible lg:min-h-0"
                            >
                              Send feedback on this
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </>
        )}

        {view === "changes" && (
          <>
            {changesReview ? (
              changesReview
            ) : contextData?.workspace.kind !== "repo" ? (
              <p className="rounded-lg bg-surface-raised p-4 text-ui leading-relaxed text-fg-3">
                The Global Brain is Markdown only. Open a repository to review code changes and worktrees.
              </p>
            ) : (
              <>
                <Section title="Working tree">
                  <div className="rounded-lg bg-surface-raised p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-mono text-meta text-fg">
                        {gitStatus?.worktreeBranch || gitStatus?.branch || "—"}
                      </span>
                      <span className="shrink-0 text-meta text-fg-3">
                        {!gitStatus ? "Unavailable" : changedCount > 0
                          ? `${changedCount} changed`
                          : (gitStatus?.aheadCommits ?? 0) > 0
                            ? `${gitStatus?.aheadCommits} to merge`
                            : "clean"}
                      </span>
                    </div>
                    <p className="mt-1.5 text-meta leading-relaxed text-fg-3">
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
                          <span className="flex min-w-0 items-center gap-2.5 font-mono text-meta">
                            <span className="w-3 shrink-0 text-fg-3">{f.status}</span>
                            <span className="truncate text-fg-2">{f.path}</span>
                          </span>
                          <span className="shrink-0 font-mono text-caption">
                            {isUnread(f) ? <span className="font-sans text-fg-3">{f.label}</span> : <>
                              <span className="text-diff-add-fg">+{f.additions}</span>{" "}
                              <span className="text-diff-del-fg">−{f.deletions}</span>
                            </>}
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

        {view === "health" && (
          <>
            <Section title="Connection">
              <Group>
                <Row>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className={`dot ${reachKind === "lost" ? "bg-danger" : "bg-fg-3"}`} />
                    <span className="text-fg">Hub</span>
                  </span>
                  <span className={`shrink-0 text-meta ${reachKind === "lost" ? "text-danger-fg" : "text-fg-3"}`} data-hub-connection={reachKind}>
                    {reachKind === "lost" ? "Not answering" : reachKind === "back" ? "Reconnected · checking" : "Connected"}
                  </span>
                </Row>
              </Group>
            </Section>

            {overview.health.problems.length > 0 && (
              <Section title="Problems">
                <Group>
                  {overview.health.problems.map((p) => (
                    <Row key={p.text}>
                      <span className="flex min-w-0 items-start gap-2.5">
                        <span className={`dot mt-[7px] ${p.tone === "error" ? "bg-danger" : "bg-fg"}`} />
                        <span className={`min-w-0 [overflow-wrap:anywhere] ${p.tone === "error" ? "text-danger-fg" : "text-fg-2"}`}>{p.text}</span>
                      </span>
                    </Row>
                  ))}
                </Group>
              </Section>
            )}

            {overview.running.length > 0 && (
              <Section title="Running" aside={overview.running.length}>
                <Group>
                  {overview.running.map((r) => (
                    <Row key={r.id}>
                      <span className="min-w-0">
                        <span className="block truncate text-fg">{r.title}</span>
                        <span className="block text-meta text-fg-3">
                          {r.agent} · started {formatRelativeTime(r.startedAt)}
                        </span>
                      </span>
                      {onStopRun && (
                        <button type="button" onClick={() => onStopRun(r.id)} className="btn btn-ghost btn-sm min-h-[44px] shrink-0 lg:min-h-0">
                          Stop
                        </button>
                      )}
                    </Row>
                  ))}
                </Group>
              </Section>
            )}

            <Section title="Agents" aside={reachKind === "lost" ? "Last known" : undefined}>
              <Group>
                {(telemetry?.agents ?? []).map((a) => (
                  <Row key={a.id}>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className={`dot ${getHonestDotClass(a.statusLabel, a.available)}`} />
                        <span className="font-medium text-fg">{a.displayName}</span>
                      </span>
                      {/* Plain words first; the hub's own text, sanitized, behind Details (F43). */}
                      {!a.available && (
                        <span className="mt-0.5 block pl-[15px] text-meta text-attention">
                          {plainEngineReason(a.id, a.unavailableReason, a.displayName)}
                        </span>
                      )}
                      {a.available && a.readinessError && (
                        <span className="mt-0.5 block pl-[15px] text-meta text-attention">
                          {engineName(a.id, a.displayName)} is not ready on the Mac.
                        </span>
                      )}
                      {((!a.available && a.unavailableReason) || (a.available && a.readinessError)) && (
                        <details data-engine-details="" className="mt-0.5 pl-[15px] text-caption text-fg-3">
                          <summary className="inline-flex min-h-11 items-center sm:min-h-0">Details</summary>
                          <span className="block whitespace-pre-wrap font-mono [overflow-wrap:anywhere]">
                            {sanitizeDetail(a.available ? a.readinessError : a.unavailableReason)}
                          </span>
                        </details>
                      )}
                    </span>
                    <span className="shrink-0 text-right text-meta text-fg-3">
                      {a.statusLabel}
                      <span className="block text-caption text-fg-3">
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
                      <span className="min-w-0 truncate text-fg-2">
                        {src.label}
                        <span className="text-fg-3"> · {src.layer}</span>
                      </span>
                      <span className="shrink-0 font-mono text-caption text-fg-3">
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
                    className="hit-44 text-meta text-fg-3 hover:text-fg"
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
                          <span className="block text-fg">{tool.name}</span>
                          <span
                            className="mt-0.5 block text-meta leading-snug text-fg-3 [overflow-wrap:anywhere]"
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
                  <span className="text-fg">Appearance</span>
                  <span className="flex items-center gap-1.5 text-meta text-fg-3">
                    {theme === "dark" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                    {theme === "dark" ? "Dark" : "Light"}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </Row>
                {/* A wide window has only the Calm layout (slice 20b): the switch is for the iPhone and a narrow window. */}
                {calmSwitchable && <button
                  type="button"
                  role="switch"
                  aria-checked={calmUi}
                  aria-label="Calm UI"
                  onClick={toggleCalmUi}
                  className="flex min-h-[44px] w-full items-center justify-between gap-3 border-t border-hairline px-3 py-2.5 text-left text-ui text-fg hover:bg-surface-hover"
                >
                  <span>Calm UI</span>
                  <span aria-hidden className="text-meta text-fg-2">{calmUi ? "On" : "Off"}</span>
                </button>}
                <CompanionSetting />
                <Row onClick={locked ? undefined : () => void handleToggleNotifications()}>
                  <span className="text-fg">{runAlerts ? "Run notifications" : "Desktop notifications"}</span>
                  <span className="flex items-center gap-1.5 text-meta text-fg-3">
                    <Bell className="h-3.5 w-3.5" />
                    {locked && notifPerm === "default" ? "Enable during a run" : notifStatusLabel}
                    {!locked && <ChevronRight className="h-3.5 w-3.5" />}
                  </span>
                </Row>
                {alwaysEdit && (
                  <Row>
                    <span className="text-fg">Edit permissions</span>
                    <span className="inline-flex items-center gap-1 text-meta font-medium text-accent-fg">
                      <Zap className="h-3.5 w-3.5" />
                      {contextData?.workspace.kind === "brain"
                        ? "Full access · in place"
                        : "Full access · worktree"}
                    </span>
                  </Row>
                )}
                {hasNativeSettingsBridge() && (
                  <Row onClick={() => void openNativeSettings()}>
                    <span className="text-fg">iPhone app settings</span>
                    <span className="flex items-center gap-1.5 text-meta text-fg-3">
                      Open
                      <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                  </Row>
                )}
              </Group>

              {pushState && (
                <div className="mt-3 rounded-lg bg-surface-raised p-3 hairline">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-ui font-medium text-fg">
                        iPhone push notifications
                      </div>
                      <div className="text-caption text-fg-3">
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
                    <div className="mt-2.5 space-y-2 border-t border-hairline pt-2.5">
                      <div className="grid grid-cols-2 gap-1.5 text-meta">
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
                          <label key={key} className="flex min-h-[36px] items-center gap-2 text-fg-2">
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

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2 text-meta">
                        <label className="flex min-h-[36px] items-center gap-2 text-fg-2">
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
                          <label className="flex items-center gap-1.5 text-caption text-fg-3">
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
                          <span className="text-caption text-fg-3">{pushNote}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <details className="group mt-3">
                <summary className="flex list-none items-center gap-1.5 text-meta text-fg-3 hover:text-fg">
                  <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
                  Access token
                  <span className="ml-auto font-mono text-caption text-fg-3">
                    {identity ? `${identity.authMethod}${identity.user ? `: ${identity.user}` : ""}` : "checking"}
                  </span>
                </summary>
                <div className="mt-2.5 space-y-2">
                  <p className="text-meta leading-relaxed text-fg-3">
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
